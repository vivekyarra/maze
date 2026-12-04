// Trap visuals. Disguised traps render exactly like honest ones: only `looks` is used
// until a death reveal (true type from the server) or ghost x-ray.
import {
  AdditiveBlending,
  BufferGeometry,
  CatmullRomCurve3,
  BackSide,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  Texture,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RunnerTrap } from '../../shared/maze/types';
import type { TrapType } from '../../shared/rules';
import type { Grid } from '../engine/grid';
import { CELL, PROP_K, WALL_T, clamp, damp, easeOutBack, makeRng, smoothstep } from './constants';
import type { Particles, ParticleSpec } from './particles';
import { createTrapSticker, unitsPerPixel, type CanvasSprite } from './sprites';
import { PIT_R } from './maze3d';
import { grassSet, pitLipTexture, pitWallTexture, radialTexture } from './textures';

export type TrapsView = {
  group: Group;
  update: (dt: number, time: number, camera: PerspectiveCamera, viewportH: number) => void;
  /** 0..1 glow for the trap whose action window the mascot is in (null = none). */
  setWindow: (trapId: number | null) => void;
  /** Death reveal: morph to the true type and pop the "IT WAS ..." label. */
  reveal: (trapId: number, trueType: TrapType) => void;
  /** Ghost x-ray of true types (pass null to remove). */
  setXray: (truth: Map<number, TrapType> | null) => void;
  resetAll: () => void;
  position: (trapId: number) => Vector3 | null;
  /** Adaptive quality: multiplier on the ember rate (0..1). */
  setDetail: (particles: number) => void;
  dispose: () => void;
};

type Assets = {
  geos: BufferGeometry[];
  mats: Material[];
  flameOuter: BufferGeometry;
  flameInner: BufferGeometry;
  flameOuterMat: Material;
  flameInnerMat: Material;
  /** Camera-facing shader flame sheet (base at y = 0, 1 x 1). */
  flameSheet: BufferGeometry;
  flameMats: ShaderMaterial[];
  fireTime: { value: number };
  logs: BufferGeometry;
  logMat: Material;
  pitWall: BufferGeometry;
  pitWallMat: Material;
  pitFloor: BufferGeometry;
  pitFloorMat: Material;
  pitEdge: BufferGeometry;
  pitEdgeMat: Material;
  pitMound: BufferGeometry;
  pitMoundMat: Material;
  stones: BufferGeometry;
  stoneMat: Material;
  cap: BufferGeometry;
  capMat: Material;
  /** turf texture clones owned by the cap (their images are shared and must not be disposed) */
  capMaps: Texture[];
  scorch: BufferGeometry;
  scorchMat: Material;
  fireGlowMat: Material;
  pit: BufferGeometry;
  pitMat: Material;
  rim: BufferGeometry;
  rimMat: Material;
  crumbs: BufferGeometry;
  crumbMat: Material;
  vine: BufferGeometry;
  vineMat: Material;
  thorns: BufferGeometry;
  thornMat: Material;
  leaves: BufferGeometry;
  leafMat: Material;
  holoMat: Material;
  holoWireMat: Material;
  windowGeo: BufferGeometry;
};

const colorize = (g: BufferGeometry, fn: (y: number, i: number) => Color): BufferGeometry => {
  const pos = g.getAttribute('position');
  const cols: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const c = fn(pos.getY(i), i);
    cols.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new Float32BufferAttribute(cols, 3));
  return g;
};

const flameLathe = (scale: number): BufferGeometry => {
  const pts = [
    [0, 0],
    [0.12, 0.04],
    [0.17, 0.14],
    [0.15, 0.28],
    [0.09, 0.44],
    [0.03, 0.58],
    [0, 0.66],
  ].map(([x, y]) => new Vector2((x ?? 0) * scale, (y ?? 0) * scale));
  return new LatheGeometry(pts, 7);
};

const FLAME_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  // cylindrical billboard: rotate around world Y to face the camera
  vec3 origin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 toCam = cameraPosition - origin;
  toCam.y = 0.0;
  toCam = normalize(toCam + vec3(1e-4, 0.0, 0.0));
  vec3 right = vec3(toCam.z, 0.0, -toCam.x);
  float sx = length(modelMatrix[0].xyz);
  float sy = length(modelMatrix[1].xyz);
  vec3 wp = origin + right * position.x * sx + vec3(0.0, position.y * sy, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;

const FLAME_FRAG = /* glsl */ `
uniform float uTime;
uniform float uSeed;
uniform float uIntensity;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.02 + 3.1; a *= 0.5; }
  return v;
}
void main() {
  float x = vUv.x * 2.0 - 1.0;
  float y = vUv.y;
  float t = uTime + uSeed * 7.0;
  // turbulence scrolling upward: slow billows + fast licks
  float n1 = fbm(vec2(x * 1.7 + uSeed * 3.0, y * 2.0 - t * 2.1));
  float n2 = fbm(vec2(x * 4.2 - uSeed * 5.0, y * 3.6 - t * 3.7));
  x += (n1 - 0.5) * 0.6 * (0.15 + y);
  // separate tongues: the flame height varies across the sheet and wanders over time
  float tongue = 0.5 + 0.5 * sin(x * 5.6 + uSeed * 6.0 + sin(t * 2.1 + x * 2.7) * 0.9);
  float hgt = mix(0.5, 1.0, tongue * tongue) * (1.0 - 0.5 * x * x);
  float yy = y / max(hgt, 0.05);
  float side = 1.0 - smoothstep(0.42, 0.92, abs(x) + y * 0.18);
  float f = (1.0 - yy) * 1.12 * side * (1.0 - 0.35 * x * x);
  // erode the upper part into licking tips
  f += (n2 - 0.56) * 1.05 * smoothstep(0.08, 0.85, yy) * side;
  f *= smoothstep(0.0, 0.06, y);
  f = clamp(f, 0.0, 1.0);
  // deep red tips -> red-orange -> orange -> yellow -> small hot core (the only part that blooms)
  vec3 col = mix(vec3(0.55, 0.03, 0.0), vec3(0.98, 0.2, 0.02), smoothstep(0.04, 0.26, f));
  col = mix(col, vec3(1.0, 0.5, 0.04), smoothstep(0.24, 0.5, f));
  col = mix(col, vec3(1.0, 0.8, 0.2), smoothstep(0.5, 0.78, f));
  col = mix(col, vec3(1.0, 0.95, 0.62) * 1.25, smoothstep(0.86, 1.0, f));
  float alpha = smoothstep(0.02, 0.24, f);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col * uIntensity, alpha);
}`;

const buildAssets = (): Assets => {
  const geos: BufferGeometry[] = [];
  const mats: Material[] = [];
  const keep = <T extends BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const keepM = <T extends Material>(m: T): T => {
    mats.push(m);
    return m;
  };
  const a = new Color();
  const b = new Color();
  // fire
  const flameOuter = keep(
    colorize(flameLathe(1), (y) => a.set('#ff4f1f').lerp(b.set('#ffb03a'), 1 - clamp(y / 0.66, 0, 1)).clone()),
  );
  const flameInner = keep(
    colorize(flameLathe(0.62), (y) => a.set('#ffe36e').lerp(b.set('#fff6c8'), 1 - clamp(y / 0.4, 0, 1)).clone()),
  );
  const flameOuterMat = keepM(
    new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92, toneMapped: false }),
  );
  const flameInnerMat = keepM(new MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
  const flameSheet = keep(new PlaneGeometry(1, 1));
  flameSheet.translate(0, 0.5, 0);
  const fireTime = { value: 0 };
  const flameMats = [0.13, 0.57, 0.91].map((seed, i) =>
    keepM(
      new ShaderMaterial({
        uniforms: { uTime: fireTime, uSeed: { value: seed }, uIntensity: { value: i === 0 ? 1.0 : 0.92 } },
        vertexShader: FLAME_VERT,
        fragmentShader: FLAME_FRAG,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      }),
    ),
  );
  // charred logs / ember bed
  const logParts: BufferGeometry[] = [];
  const lrnd = makeRng(17);
  for (let i = 0; i < 6; i++) {
    const g = new CylinderGeometry(0.045, 0.05, 0.75 + lrnd() * 0.3, 6);
    g.rotateZ(Math.PI / 2);
    g.rotateY((i / 6) * Math.PI + lrnd() * 0.4);
    g.translate((lrnd() - 0.5) * 0.3, 0.05 + (i % 2) * 0.05, (lrnd() - 0.5) * 0.3);
    logParts.push(g);
  }
  const logs = keep(mergeGeometries(logParts));
  for (const g of logParts) g.dispose();
  const logMat = keepM(
    new MeshStandardMaterial({ color: '#2b1d16', roughness: 0.9, emissive: '#ff4a12', emissiveIntensity: 0.7 }),
  );
  const scorch = keep(new CircleGeometry(0.82, 28));
  scorch.rotateX(-Math.PI / 2);
  const scorchTex = radialTexture([
    [0, 'rgba(70,30,12,0.85)'],
    [0.55, 'rgba(110,52,20,0.55)'],
    [1, 'rgba(120,70,30,0)'],
  ]);
  const scorchMat = keepM(
    new MeshBasicMaterial({ map: scorchTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  const fireGlowTex = radialTexture([
    [0, 'rgba(255,170,60,0.4)'],
    [0.5, 'rgba(255,120,40,0.25)'],
    [1, 'rgba(255,100,30,0)'],
  ]);
  const fireGlowMat = keepM(
    new MeshBasicMaterial({
      map: fireGlowTex,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
    }),
  );
  // hole
  const pit = keep(new CircleGeometry(0.74 * PROP_K, 36));
  pit.rotateX(-Math.PI / 2);
  const pitTex = radialTexture(
    [
      [0, '#000000'],
      [0.55, '#050302'],
      [0.78, '#1d140d'],
      [0.9, 'rgba(70,48,30,0.85)'],
      [1, 'rgba(120,90,60,0)'],
    ],
    256,
  );
  const pitMat = keepM(
    new MeshBasicMaterial({ map: pitTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  const rim = keep(new TorusGeometry(0.66 * PROP_K, 0.045, 5, 36));
  rim.rotateX(-Math.PI / 2);
  rim.scale(1, 0.45, 1);
  const rimMat = keepM(new MeshStandardMaterial({ color: '#6b5238', roughness: 1, flatShading: true }));
  // real pit (floor is cut under hole-looking traps): dark shaft + soft dirt edge + stones
  const PIT_DEPTH = 2.6;
  const pitWall = keep(new CylinderGeometry(PIT_R, PIT_R * 0.78, PIT_DEPTH, 40, 1, true));
  pitWall.translate(0, -PIT_DEPTH / 2, 0);
  const pitWallTex = pitWallTexture();
  const pitWallMat = keepM(new MeshBasicMaterial({ map: pitWallTex, side: BackSide }));
  const pitFloor = keep(new CircleGeometry(PIT_R, 24));
  pitFloor.rotateX(-Math.PI / 2);
  pitFloor.translate(0, -PIT_DEPTH + 0.01, 0);
  const pitFloorMat = keepM(new MeshBasicMaterial({ color: '#000000' }));
  const LIP_OUT = PIT_R + 0.36;
  const pitEdge = keep(new RingGeometry(PIT_R - 0.045, LIP_OUT, 48, 1));
  pitEdge.rotateX(-Math.PI / 2);
  const edgeTex = pitLipTexture(PIT_R / LIP_OUT, 0.9);
  const pitEdgeMat = keepM(
    new MeshLambertMaterial({ map: edgeTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  // heaped spoil around the mouth: gives the pit a silhouette from down the corridor
  const mound = new TorusGeometry(PIT_R + 0.17, 0.15, 7, 44);
  mound.rotateX(-Math.PI / 2);
  {
    const mp = mound.getAttribute('position');
    const mr = makeRng(41);
    const bumps = Array.from({ length: 12 }, () => 0.55 + mr() * 0.75);
    for (let i = 0; i < mp.count; i++) {
      const x = mp.getX(i);
      const z = mp.getZ(i);
      const ang = Math.atan2(z, x);
      const f = ((ang / (Math.PI * 2) + 1) % 1) * bumps.length;
      const i0 = Math.floor(f) % bumps.length;
      const k = lerpN(bumps[i0] ?? 1, bumps[(i0 + 1) % bumps.length] ?? 1, f - Math.floor(f));
      mp.setY(i, Math.max(-0.02, mp.getY(i) * 0.62 * k));
    }
    mound.computeVertexNormals();
  }
  colorize(mound, (y) => a.set('#4a3320').lerp(b.set('#8a6a44'), clamp(y / 0.1, 0, 1)).clone());
  const stoneParts: BufferGeometry[] = [];
  const srnd = makeRng(23);
  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2 + srnd() * 0.3;
    const r = PIT_R + 0.03 + srnd() * 0.2;
    const g = new SphereGeometry(0.035 + srnd() * 0.075, 6, 5);
    g.scale(1.2 + srnd() * 0.5, 0.62, 1);
    g.rotateY(srnd() * 3);
    g.translate(Math.cos(ang) * r, 0.01, Math.sin(ang) * r);
    stoneParts.push(g);
  }
  const pitMound = keep(mound);
  const pitMoundMat = keepM(new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }));
  const stones = keep(mergeGeometries(stoneParts));
  for (const g of stoneParts) g.dispose();
  const stoneMat = keepM(new MeshStandardMaterial({ color: '#9a948a', roughness: 0.9 }));
  const cap = keep(new CircleGeometry(PIT_R + 0.03, 32));
  cap.rotateX(-Math.PI / 2);
  // same turf as the floor (shared images, own repeat: one texture tile per maze cell)
  const turf = grassSet();
  const capRep = (2 * (PIT_R + 0.03)) / CELL;
  const capMaps = [turf.map.clone(), turf.normalMap.clone()];
  for (const m of capMaps) {
    m.repeat.set(capRep, capRep);
    m.offset.set(0.5 - capRep / 2, 0.5 - capRep / 2);
  }
  const capMat = keepM(
    new MeshStandardMaterial({ map: capMaps[0] ?? null, normalMap: capMaps[1] ?? null, roughness: 0.95, metalness: 0 }),
  );
  const crumbParts: BufferGeometry[] = [];
  const rnd = makeRng(5);
  for (let i = 0; i < 9; i++) {
    const ang = (i / 9) * Math.PI * 2 + rnd() * 0.4;
    const r = (0.7 + rnd() * 0.1) * PROP_K;
    const g = new SphereGeometry(0.035 + rnd() * 0.03, 5, 3);
    g.scale(1.3, 0.55, 1);
    g.translate(Math.cos(ang) * r, 0.01, Math.sin(ang) * r);
    crumbParts.push(g);
  }
  const crumbs = keep(mergeGeometries(crumbParts));
  for (const g of crumbParts) g.dispose();
  const crumbMat = keepM(new MeshLambertMaterial({ color: '#b39066', flatShading: true }));

  // thorns: a bramble thicket arching across the corridor (local x across). Thick woody vines,
  // rooted at both walls, tapering towards the crown, twisted round each other and bristling.
  const span = (CELL - WALL_T) / 2 - 0.02;
  const vineParts: BufferGeometry[] = [];
  const thornParts: BufferGeometry[] = [];
  const leafParts: BufferGeometry[] = [];
  const trnd = makeRng(99);
  /** Tube along a curve whose radius follows `rad(t)` (TubeGeometry rings rescaled about the centreline). */
  const taperedTube = (curve: CatmullRomCurve3, segs: number, sides: number, rad: (t: number) => number): BufferGeometry => {
    const g = new TubeGeometry(curve, segs, 1, sides, false);
    const pos = g.getAttribute('position');
    const c = new Vector3();
    const v = new Vector3();
    for (let i = 0; i <= segs; i++) {
      curve.getPointAt(i / segs, c);
      const r = rad(i / segs);
      for (let j = 0; j <= sides; j++) {
        const k = i * (sides + 1) + j;
        v.fromBufferAttribute(pos, k).sub(c).multiplyScalar(r).add(c);
        pos.setXYZ(k, v.x, v.y, v.z);
      }
    }
    g.computeVertexNormals();
    return g;
  };
  const addThorn = (p: Vector3, dir: Vector3, len: number, base: number): void => {
    const cone = new ConeGeometry(base, len, 5);
    cone.translate(0, len / 2, 0);
    // pale tip, dark root
    colorize(cone, (y) => a.set('#5a2c1a').lerp(b.set('#e9d2a0'), clamp(y / len, 0, 1) ** 1.6).clone());
    const q = new Object3D();
    q.position.copy(p);
    q.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir);
    q.updateMatrix();
    cone.applyMatrix4(q.matrix);
    thornParts.push(cone);
  };
  type Strand = { apex: number; z: number; twist: number; phase: number; r: number; turns: number };
  const strands: Strand[] = [
    { apex: 1.16, z: 0, twist: 0.1, phase: 0, r: 0.085, turns: 5 },
    { apex: 1.3, z: -0.16, twist: 0.12, phase: 2.1, r: 0.07, turns: 4 },
    { apex: 1.02, z: 0.15, twist: 0.09, phase: 4.2, r: 0.065, turns: 6 },
    { apex: 1.22, z: 0.06, twist: 0.16, phase: 1.1, r: 0.045, turns: 7 },
    { apex: 1.08, z: -0.08, twist: 0.15, phase: 5.0, r: 0.04, turns: 8 },
  ];
  const tmpT = new Vector3();
  for (const st of strands) {
    const pts: Vector3[] = [];
    for (let i = 0; i <= 28; i++) {
      const t = i / 28;
      const ang = Math.PI * t;
      const grip = Math.sin(ang); // no twist where the vine enters the ground
      const w = Math.sin(t * Math.PI * st.turns + st.phase) * st.twist * grip;
      const w2 = Math.cos(t * Math.PI * st.turns + st.phase) * st.twist * grip;
      pts.push(new Vector3(-Math.cos(ang) * (span - 0.05) * (1 + w * 0.3), Math.sin(ang) * st.apex * PROP_K + w * 0.8 - 0.04, st.z * grip + w2 * 1.2));
    }
    const curve = new CatmullRomCurve3(pts);
    // thick at the roots, thinner over the crown
    vineParts.push(taperedTube(curve, 56, 7, (t) => st.r * (0.72 + 0.75 * Math.pow(Math.abs(t - 0.5) * 2, 1.6))));
    const nTh = Math.round(18 + st.r * 120);
    for (let i = 0; i < nTh; i++) {
      const t = 0.05 + (i / nTh) * 0.9 + trnd() * 0.02;
      const p = curve.getPointAt(t);
      curve.getTangentAt(t, tmpT);
      const outward = new Vector3(trnd() - 0.5, trnd() - 0.5, trnd() - 0.5).cross(tmpT).normalize();
      // bias thorns downward/outward into the path so the danger reads from the corridor
      outward.y -= 0.25;
      outward.normalize();
      addThorn(p.addScaledVector(outward, st.r * 0.6), outward, 0.13 + trnd() * 0.12, 0.028 + st.r * 0.22);
    }
    for (let i = 0; i < 5; i++) {
      const t = 0.1 + trnd() * 0.8;
      const p = curve.getPointAt(t);
      const leaf = new SphereGeometry(0.085, 6, 4);
      leaf.scale(1, 0.18, 0.55);
      const q = new Object3D();
      q.position.copy(p).add(new Vector3((trnd() - 0.5) * 0.12, 0.06 + trnd() * 0.06, (trnd() - 0.5) * 0.12));
      q.rotation.set(trnd() * 1.2 - 0.6, trnd() * 6.3, trnd() * 1.2 - 0.6);
      q.updateMatrix();
      leaf.applyMatrix4(q.matrix);
      leafParts.push(leaf);
    }
  }
  // hanging thorny tendrils under the crown so you clearly cannot walk beneath it
  for (let i = 0; i < 9; i++) {
    const t = 0.2 + (i / 8) * 0.6;
    const ang = Math.PI * t;
    const top = new Vector3(-Math.cos(ang) * (span - 0.1), Math.sin(ang) * 1.1 * PROP_K - 0.06, (trnd() - 0.5) * 0.3);
    const len = 0.14 + Math.sin(ang) * 0.16 + trnd() * 0.06;
    const curve = new CatmullRomCurve3([
      top.clone(),
      top.clone().add(new Vector3((trnd() - 0.5) * 0.1, -len * 0.5, (trnd() - 0.5) * 0.1)),
      top.clone().add(new Vector3((trnd() - 0.5) * 0.14, -len, (trnd() - 0.5) * 0.14)),
    ]);
    vineParts.push(taperedTube(curve, 6, 5, (u) => 0.03 * (1 - u * 0.65)));
    const end = curve.getPointAt(1);
    addThorn(end, new Vector3((trnd() - 0.5) * 0.5, -1, (trnd() - 0.5) * 0.5).normalize(), 0.13, 0.03);
    addThorn(curve.getPointAt(0.5), new Vector3(trnd() - 0.5, -0.2, trnd() - 0.5).normalize(), 0.1, 0.024);
  }
  // roots clawing into the turf at both feet
  for (const sideK of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const ang = (i / 4 - 0.5) * 2.6;
      const len = 0.3 + trnd() * 0.25;
      const from = new Vector3(sideK * (span - 0.06), 0.16, 0);
      const dir = new Vector3(-sideK * Math.cos(ang) * 0.8, 0, Math.sin(ang));
      const curve = new CatmullRomCurve3([
        from,
        from.clone().addScaledVector(dir, len * 0.5).setY(0.07),
        from.clone().addScaledVector(dir, len).setY(-0.02),
      ]);
      vineParts.push(taperedTube(curve, 6, 6, (u) => 0.075 * (1 - u * 0.8)));
    }
    const m = new SphereGeometry(0.17, 8, 6);
    m.scale(1, 0.7, 1.3);
    m.translate(sideK * (span - 0.05), 0.04, 0);
    vineParts.push(m);
  }
  const vine = keep(
    colorize(mergeGeometries(vineParts.map((g) => (g.index ? g.toNonIndexed() : g))), (y) =>
      a.set('#3a2a18').lerp(b.set('#4f6126'), smoothstep(0.1, 1.0, y)).clone(),
    ),
  );
  for (const g of vineParts) g.dispose();
  const thorns = keep(mergeGeometries(thornParts.map((g) => (g.index ? g.toNonIndexed() : g))));
  for (const g of thornParts) g.dispose();
  const leaves = keep(mergeGeometries(leafParts));
  for (const g of leafParts) g.dispose();
  const vineMat = keepM(new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 }));
  const thornMat = keepM(new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0 }));
  const leafMat = keepM(new MeshLambertMaterial({ color: '#6fa23c', side: DoubleSide }));

  const holoMat = keepM(
    new MeshBasicMaterial({
      color: '#8fe6ff',
      transparent: true,
      opacity: 0.28,
      depthTest: false,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
    }),
  );
  const holoWireMat = keepM(
    new MeshBasicMaterial({
      color: '#d4f6ff',
      wireframe: true,
      transparent: true,
      opacity: 0.55,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const windowGeo = keep(new CircleGeometry(0.95 * PROP_K, 32));
  windowGeo.rotateX(-Math.PI / 2);
  return {
    geos,
    mats,
    flameOuter,
    flameInner,
    flameOuterMat,
    flameInnerMat,
    flameSheet,
    flameMats,
    fireTime,
    logs,
    logMat,
    pitWall,
    pitWallMat,
    pitFloor,
    pitFloorMat,
    pitEdge,
    pitEdgeMat,
    pitMound,
    pitMoundMat,
    stones,
    stoneMat,
    cap,
    capMat,
    capMaps,
    scorch,
    scorchMat,
    fireGlowMat,
    pit,
    pitMat,
    rim,
    rimMat,
    crumbs,
    crumbMat,
    vine,
    vineMat,
    thorns,
    thornMat,
    leaves,
    leafMat,
    holoMat,
    holoWireMat,
    windowGeo,
  };
};

const lerpN = (x: number, y: number, t: number): number => x + (y - x) * t;

/** Fire layouts were authored for a 1.94-wide corridor. */
const FIRE_K = (CELL - WALL_T) / 1.94;

type Flame = { mesh: Mesh; base: number; phase: number; speed: number };

/** `fade`: this trap's own copies of its materials, faded out while the camera is inside it (thorns). */
type Built = { obj: Group; flames: Flame[]; fade: Material[] };

const FLAME_LAYOUT: readonly (readonly [number, number, number])[] = [
  [0, 0, 1.25],
  [-0.38, 0.22, 0.85],
  [0.36, 0.26, 0.9],
  [-0.3, -0.34, 0.8],
  [0.34, -0.3, 0.85],
  [0.02, 0.5, 0.7],
  [0.0, -0.52, 0.72],
];

/** Flame sheets: [x across, z along, width, height, material index]. */
const SHEETS: readonly (readonly [number, number, number, number, number])[] = [
  [0, 0, 1.55, 2.0, 0],
  [-0.4, -0.3, 1.1, 1.4, 1],
  [0.4, 0.3, 1.15, 1.5, 2],
  [0.08, 0.42, 0.95, 1.0, 1],
  [-0.1, -0.44, 1.0, 1.05, 2],
];

/** cut = the floor of this cell has a pit cut (looks === 'hole'). */
const buildType = (A: Assets, type: TrapType, holo: boolean, seed: number, cut: boolean): Built => {
  const obj = new Group();
  const flames: Flame[] = [];
  const fade: Material[] = [];
  const rnd = makeRng(seed);
  const add = (geo: BufferGeometry, mat: Material): Mesh => {
    if (holo) {
      const m = new Mesh(geo, A.holoMat);
      m.renderOrder = 20;
      m.add(new Mesh(geo, A.holoWireMat));
      obj.add(m);
      return m;
    }
    const m = new Mesh(geo, mat);
    obj.add(m);
    return m;
  };
  if (type === 'fire') {
    const sc = add(A.scorch, A.scorchMat);
    sc.position.y = 0.012;
    if (!holo) {
      const glow = new Mesh(A.pit, A.fireGlowMat);
      glow.scale.setScalar(1.5);
      glow.position.y = 0.03;
      glow.renderOrder = 2;
      obj.add(glow);
    }
    if (!holo) {
      add(A.logs, A.logMat);
      for (const [x, z, w, h, mi] of SHEETS) {
        const mat = A.flameMats[mi];
        if (!mat) continue;
        const sheet = new Mesh(A.flameSheet, mat);
        sheet.position.set(x, 0.02, z);
        sheet.scale.set(w, h, 1);
        sheet.frustumCulled = false;
        sheet.renderOrder = 4;
        obj.add(sheet);
      }
    }
    for (const [x, z, s] of holo ? FLAME_LAYOUT : []) {
      const outer = add(A.flameOuter, A.flameOuterMat);
      outer.position.set(x, 0, z);
      outer.scale.setScalar(s);
      flames.push({ mesh: outer, base: s, phase: rnd() * 10, speed: 9 + rnd() * 6 });
      if (!holo) {
        const inner = new Mesh(A.flameInner, A.flameInnerMat);
        inner.position.set(x, 0.01, z);
        inner.scale.setScalar(s);
        obj.add(inner);
        flames.push({ mesh: inner, base: s, phase: rnd() * 10, speed: 12 + rnd() * 6 });
      }
    }
    // the blaze fills the corridor wall to wall (inner group: `obj.scale` belongs to the reveal morph)
    const inner = new Group();
    inner.scale.set(FIRE_K, 1.06, FIRE_K);
    for (const c of [...obj.children]) inner.add(c);
    obj.add(inner);
  } else if (type === 'hole') {
    if (cut && !holo) {
      add(A.pitWall, A.pitWallMat);
      add(A.pitFloor, A.pitFloorMat);
      const e = add(A.pitEdge, A.pitEdgeMat);
      e.position.y = 0.01;
      add(A.stones, A.stoneMat);
      add(A.pitMound, A.pitMoundMat).receiveShadow = true;
    } else {
      const p = add(A.pit, A.pitMat);
      p.position.y = 0.012;
      const r = add(A.rim, A.rimMat);
      r.position.y = 0.01;
      if (!holo) add(A.crumbs, A.crumbMat);
    }
  } else {
    // own material copies (same shader programs): the bramble arches over the corridor, so the
    // follow camera passes through it just after Pebble does — it fades out instead of filling the view
    const own = (m: Material): Material => {
      if (holo) return m;
      const c = m.clone();
      fade.push(c);
      return c;
    };
    const vm = add(A.vine, own(A.vineMat));
    const tm = add(A.thorns, own(A.thornMat));
    vm.castShadow = !holo;
    tm.castShadow = !holo;
    if (!holo) add(A.leaves, own(A.leafMat));
  }
  if (cut && type !== 'hole' && !holo) {
    // turf cap over the cut so a revealed non-hole does not float over a pit
    const c = new Mesh(A.cap, A.capMat);
    c.position.y = 0.004;
    obj.add(c);
  }
  return { obj, flames, fade };
};

/** Opacity for a trap's fade materials (1 = solid; below 1 they go transparent and stop writing depth). */
const setFade = (b: Built, a: number): void => {
  const on = a < 0.999;
  for (const m of b.fade) {
    if (m.transparent !== on) {
      m.transparent = on;
      m.depthWrite = !on;
      m.needsUpdate = true;
    }
    m.opacity = a;
  }
};

type TrapEntry = {
  trap: RunnerTrap;
  root: Group;
  looks: Built;
  reveal: Built | null;
  revealT: number;
  label: CanvasSprite | null;
  xray: Built | null;
  xrayLabel: CanvasSprite | null;
  emberAcc: number;
  revealIsFire: boolean;
};

const LABEL_BG: Record<TrapType, string> = { fire: '#ff9a4d', hole: '#8a7a6a', thorns: '#7cbf4a' };

export const createTraps = (traps: readonly RunnerTrap[], grid: Grid, additive: Particles): TrapsView => {
  const A = buildAssets();
  const group = new Group();
  const entries = new Map<number, TrapEntry>();
  const windowTex = radialTexture([
    [0, 'rgba(255,255,255,0)'],
    [0.6, 'rgba(255,250,220,0.05)'],
    [0.85, 'rgba(255,245,200,0.55)'],
    [1, 'rgba(255,245,200,0)'],
  ]);
  const windowMat = new MeshBasicMaterial({
    map: windowTex,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
    opacity: 0,
  });
  const windowMesh = new Mesh(A.windowGeo, windowMat);
  windowMesh.position.y = 0.025;
  windowMesh.renderOrder = 3;
  windowMesh.visible = false;
  group.add(windowMesh);
  let windowTarget: number | null = null;
  let windowAlpha = 0;

  for (const t of traps) {
    const root = new Group();
    root.position.set(t.x * CELL, 0, t.y * CELL);
    // orient so local X spans across the corridor
    const alongZ = grid.open(t.x, t.y, 0) || grid.open(t.x, t.y, 2);
    root.rotation.y = alongZ ? 0 : Math.PI / 2;
    const looks = buildType(A, t.looks, false, t.id * 7 + 1, t.looks === 'hole');
    root.add(looks.obj);
    group.add(root);
    entries.set(t.id, {
      trap: t,
      root,
      looks,
      reveal: null,
      revealT: 0,
      label: null,
      xray: null,
      xrayLabel: null,
      emberAcc: 0,
      revealIsFire: false,
    });
  }

  const animateFlames = (flames: Flame[], time: number): void => {
    for (const f of flames) {
      const k = 1 + Math.sin(time * f.speed + f.phase) * 0.16 + Math.sin(time * f.speed * 2.3 + f.phase * 1.7) * 0.08;
      f.mesh.scale.set(f.base * (1.05 - (k - 1) * 0.5), f.base * k, f.base * (1.05 - (k - 1) * 0.5));
      f.mesh.rotation.y = time * 1.5 + f.phase;
      f.mesh.rotation.z = Math.sin(time * 3.1 + f.phase) * 0.08;
    }
  };

  const camPos = new Vector3();
  const tmp = new Vector3();
  const list = [...entries.values()];
  let emberK = 1;
  const ember: ParticleSpec = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, size: 0, color: '#ffb347', drag: 0.6 };
  const fadeBuilt = (e: TrapEntry, b: Built | null, clear: number): void => {
    if (!b || b.fade.length === 0) return;
    setFade(b, clear);
    b.obj.visible = clear > 0.02 && (b !== e.looks || b.obj.scale.x > 0.01);
  };
  const update = (dt: number, time: number, camera: PerspectiveCamera, viewportH: number): void => {
    camera.getWorldPosition(camPos);
    A.fireTime.value = time;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e) continue;
      const camD = camPos.distanceTo(e.root.position);
      const near = camD < 14;
      e.root.visible = camD < 40;
      if (!near) continue;
      // a bramble right in front of the lens (Pebble has just gone through, the camera trails
      // behind him) melts away so it never fills the screen
      const dx = camPos.x - e.root.position.x;
      const dz = camPos.z - e.root.position.z;
      const turned = Math.abs(Math.sin(e.root.rotation.y)) > 0.5;
      const along = Math.abs(turned ? dx : dz);
      const across = Math.abs(turned ? dz : dx);
      const clear = across < CELL / 2 ? smoothstep(0.55, 2.1, along) : 1;
      fadeBuilt(e, e.looks, clear);
      fadeBuilt(e, e.reveal, clear);
      animateFlames(e.looks.flames, time);
      if (e.reveal) animateFlames(e.reveal.flames, time);
      if (e.xray) animateFlames(e.xray.flames, time);
      const looksFire = e.looks.obj.visible && e.trap.looks === 'fire' && e.looks.obj.scale.x > 0.5;
      const fireShown = looksFire || (e.reveal !== null && e.revealIsFire);
      if (fireShown) {
        e.emberAcc += dt * 7 * emberK;
        while (e.emberAcc > 1) {
          e.emberAcc -= 1;
          ember.x = e.root.position.x + (Math.random() - 0.5) * 1.0;
          ember.y = 0.3 + Math.random() * 0.3;
          ember.z = e.root.position.z + (Math.random() - 0.5) * 1.0;
          ember.vx = (Math.random() - 0.5) * 0.3;
          ember.vy = 0.9 + Math.random() * 0.8;
          ember.vz = (Math.random() - 0.5) * 0.3;
          ember.life = 0.7 + Math.random() * 0.6;
          ember.size = 0.05 + Math.random() * 0.04;
          ember.color = Math.random() < 0.5 ? '#ffb347' : '#ff7a2a';
          additive.emit(ember);
        }
      }
      // reveal morph
      if (e.reveal) {
        e.revealT += dt;
        const out = clamp(e.revealT / 0.25, 0, 1);
        const inn = clamp((e.revealT - 0.15) / 0.45, 0, 1);
        if (e.reveal !== e.looks) {
          const s = 1 - out;
          e.looks.obj.scale.setScalar(Math.max(0.001, s));
          e.looks.obj.visible = s > 0.01;
          e.reveal.obj.scale.setScalar(Math.max(0.001, easeOutBack(inn)));
        } else {
          const pulse = 1 + Math.sin(clamp(e.revealT / 0.4, 0, 1) * Math.PI) * 0.15;
          e.looks.obj.scale.setScalar(pulse);
        }
        if (e.label) {
          const a = clamp((e.revealT - 0.1) / 0.35, 0, 1);
          const k = easeOutBack(a) * (1 + 0.5 * Math.sin(a * Math.PI)) * (1 + 0.04 * Math.sin(time * 6));
          e.label.material.rotation = (1 - a) * 0.6;
          const upp = unitsPerPixel(camera, viewportH, e.label.sprite.getWorldPosition(tmp));
          e.label.sprite.scale.set(e.label.width * upp * k, e.label.height * upp * k, 1);
        }
      }
      if (e.xrayLabel) {
        const upp = unitsPerPixel(camera, viewportH, e.xrayLabel.sprite.getWorldPosition(tmp));
        e.xrayLabel.sprite.scale.set(e.xrayLabel.width * upp, e.xrayLabel.height * upp, 1);
      }
    }
    // action window glow
    const target = windowTarget !== null ? 1 : 0;
    windowAlpha += (target - windowAlpha) * damp(10, dt);
    if (windowTarget !== null) {
      const e = entries.get(windowTarget);
      if (e) windowMesh.position.set(e.root.position.x, 0.025, e.root.position.z);
    }
    windowMesh.visible = windowAlpha > 0.01;
    windowMat.opacity = windowAlpha * (0.75 + Math.sin(time * 8) * 0.25);
  };

  const removeBuilt = (b: Built | null, parent: Object3D): void => {
    if (!b) return;
    parent.remove(b.obj);
    for (const m of b.fade) m.dispose();
  };

  const reveal = (trapId: number, trueType: TrapType): void => {
    const e = entries.get(trapId);
    if (!e) return;
    removeBuilt(e.reveal !== e.looks ? e.reveal : null, e.root);
    if (trueType === e.trap.looks) {
      e.reveal = e.looks;
    } else {
      const r = buildType(A, trueType, false, trapId * 7 + 3, e.trap.looks === 'hole');
      r.obj.scale.setScalar(0.001);
      e.root.add(r.obj);
      e.reveal = r;
    }
    e.revealIsFire = trueType === 'fire';
    e.revealT = 0;
    e.label?.dispose();
    if (e.label) group.remove(e.label.sprite);
    const label = createTrapSticker(trueType, LABEL_BG[trueType], '#fff8e8', 104);
    label.sprite.position.set(e.root.position.x, 1.5, e.root.position.z);
    label.sprite.scale.set(0.001, 0.001, 1);
    label.sprite.renderOrder = 30;
    label.material.depthTest = false;
    group.add(label.sprite);
    e.label = label;
  };

  const clearReveal = (e: TrapEntry): void => {
    removeBuilt(e.reveal !== e.looks ? e.reveal : null, e.root);
    e.reveal = null;
    e.revealIsFire = false;
    e.looks.obj.visible = true;
    e.looks.obj.scale.setScalar(1);
    if (e.label) {
      group.remove(e.label.sprite);
      e.label.dispose();
      e.label = null;
    }
  };

  const setXray = (truth: Map<number, TrapType> | null): void => {
    for (const e of entries.values()) {
      if (e.xray) {
        e.root.remove(e.xray.obj);
        e.xray = null;
      }
      if (e.xrayLabel) {
        group.remove(e.xrayLabel.sprite);
        e.xrayLabel.dispose();
        e.xrayLabel = null;
      }
      const real = truth?.get(e.trap.id);
      if (!real) continue;
      const x = buildType(A, real, true, e.trap.id * 7 + 5, false);
      x.obj.position.y = 0.02;
      e.root.add(x.obj);
      e.xray = x;
      const lbl = createTrapSticker(real, '#8fd8ff', '#eef9ff', 64);
      lbl.sprite.position.set(e.root.position.x, 1.3, e.root.position.z);
      lbl.material.depthTest = false;
      lbl.sprite.renderOrder = 31;
      group.add(lbl.sprite);
      e.xrayLabel = lbl;
    }
  };

  return {
    group,
    update,
    setWindow: (id) => {
      windowTarget = id;
    },
    reveal,
    setXray,
    resetAll: () => {
      for (const e of entries.values()) clearReveal(e);
      windowTarget = null;
    },
    position: (id) => entries.get(id)?.root.position.clone() ?? null,
    setDetail: (k) => {
      emberK = clamp(k, 0.2, 1);
    },
    dispose: () => {
      for (const e of entries.values()) {
        e.label?.dispose();
        e.xrayLabel?.dispose();
        for (const m of e.looks.fade) m.dispose();
        if (e.reveal && e.reveal !== e.looks) for (const m of e.reveal.fade) m.dispose();
      }
      for (const g of A.geos) g.dispose();
      for (const m of A.mats) {
        if (m instanceof MeshBasicMaterial) m.map?.dispose();
        m.dispose();
      }
      windowTex.dispose();
      for (const m of A.capMaps) m.dispose();
      windowMat.dispose();
    },
  };
};
