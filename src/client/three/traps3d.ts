// Trap visuals. Disguised traps render exactly like honest ones: only `looks` is used
// until a death reveal (true type from the server) or ghost x-ray.
import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  BackSide,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  IcosahedronGeometry,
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
  SRGBColorSpace,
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
import { CELL, PROP_K, WALL_H, WALL_T, clamp, damp, easeOutBack, makeRng, smoothstep } from './constants';
import { createParticles, SHAPE_CHUNK, SHAPE_LEAF, SHAPE_SMOKE, SHAPE_SOFT, SHAPE_STAR, type Particles, type ParticleShape, type ParticleSpec } from './particles';
import { createTrapSticker, unitsPerPixel, type CanvasSprite } from './sprites';
import { PIT_R } from './maze3d';
import { createCanvas, grassSet, pitLipTexture, pitWallTexture, radialTexture } from './textures';

export type TrapsView = {
  group: Group;
  /** `far`: where the distance haze is solid (traps beyond it are not drawn). */
  update: (dt: number, time: number, camera: PerspectiveCamera, viewportH: number, far: number) => void;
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
  coals: BufferGeometry;
  coalMat: MeshBasicMaterial;
  wallGlow: BufferGeometry;
  wallGlowMat: MeshBasicMaterial;
  pitLip: BufferGeometry;
  pitRubble: BufferGeometry;
  pitBlades: BufferGeometry;
  soilMat: Material;
  bladeMat: Material;
  pitWall: BufferGeometry;
  pitWallMat: Material;
  pitFloor: BufferGeometry;
  pitFloorMat: Material;
  pitEdge: BufferGeometry;
  pitEdgeMat: Material;
  pitMound: BufferGeometry;
  pitMoundMat: Material;
  cap: BufferGeometry;
  capMat: Material;
  /** turf texture clones owned by the cap (their images are shared and must not be disposed) */
  capMaps: Texture[];
  scorch: BufferGeometry;
  scorchMat: Material;
  fireGlowMat: MeshBasicMaterial;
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
  float hgt = mix(0.45, 1.0, tongue * tongue) * (1.0 - 0.5 * x * x);
  float yy = y / max(hgt, 0.05);
  float side = 1.0 - smoothstep(0.42, 0.92, abs(x) + y * 0.18);
  float f = (1.0 - yy) * 1.12 * side * (1.0 - 0.35 * x * x);
  // erode the upper part into licking, detaching tips
  f += (n2 - 0.56) * 1.25 * smoothstep(0.05, 0.8, yy) * side;
  f *= smoothstep(0.0, 0.05, y);
  f = clamp(f, 0.0, 1.0);
  // heat: bright filaments with darker veins between them, hottest low in the body
  float heat = f * (0.62 + 0.75 * n2) * (1.08 - 0.3 * y);
  // black-body ramp (linear, HDR core feeds the bloom): dull red -> red-orange -> orange -> yellow -> white
  vec3 col = mix(vec3(0.45, 0.03, 0.0), vec3(1.0, 0.22, 0.01), smoothstep(0.02, 0.16, heat));
  col = mix(col, vec3(1.1, 0.5, 0.04), smoothstep(0.14, 0.32, heat));
  col = mix(col, vec3(1.25, 0.88, 0.2), smoothstep(0.3, 0.52, heat));
  col = mix(col, vec3(1.7, 1.5, 0.95), smoothstep(0.58, 0.88, heat));
  float glow = smoothstep(0.0, 0.3, f);
  if (glow < 0.01) discard;
  // premultiplied: flame is glowing gas, only its dense body hides what is behind it
  float cover = glow * mix(0.35, 0.92, smoothstep(0.1, 0.6, f));
  gl_FragColor = vec4(col * glow * uIntensity, cover);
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
        premultipliedAlpha: true,
        depthWrite: false,
        side: DoubleSide,
      }),
    ),
  );
  // charred logs laid across each other over a bed of live coals
  const logParts: BufferGeometry[] = [];
  const lrnd = makeRng(17);
  for (let i = 0; i < 5; i++) {
    const len = 0.8 + lrnd() * 0.35;
    const g = new CylinderGeometry(0.06 + lrnd() * 0.025, 0.075 + lrnd() * 0.025, len, 8, 3);
    // knotty, slightly bent
    const lp = g.getAttribute('position');
    for (let k = 0; k < lp.count; k++) lp.setX(k, lp.getX(k) + Math.sin(lp.getY(k) * 5 + i) * 0.02);
    g.rotateZ(Math.PI / 2 + (lrnd() - 0.5) * 0.5);
    g.rotateY((i / 5) * Math.PI + lrnd() * 0.5);
    g.translate((lrnd() - 0.5) * 0.3, 0.09 + (i % 3) * 0.07, (lrnd() - 0.5) * 0.3);
    // charcoal, with ash-grey and a glowing underside
    const ash = lrnd() < 0.25;
    colorize(g, (y) => a.set('#ff5a14').lerp(b.set(ash ? '#3a3531' : '#120d0a'), smoothstep(0.0, 0.07, y)).clone());
    logParts.push(g);
  }
  const logs = keep(mergeGeometries(logParts));
  for (const g of logParts) g.dispose();
  const logMat = keepM(new MeshStandardMaterial({ vertexColors: true, roughness: 1, emissive: '#ff3c0a', emissiveIntensity: 0.06 }));
  const coalParts: BufferGeometry[] = [];
  for (let i = 0; i < 30; i++) {
    const ang = lrnd() * Math.PI * 2;
    const r = Math.sqrt(lrnd()) * 0.5;
    const g = new IcosahedronGeometry(0.022 + lrnd() * 0.03, 1);
    g.scale(1.2, 0.7, 1);
    g.rotateY(lrnd() * 3);
    g.translate(Math.cos(ang) * r, 0.03, Math.sin(ang) * r);
    // each coal its own heat: crusted black, deep red, orange, a few yellow-white
    const k = lrnd() * 0.75 + (1 - r * 1.3) * 0.35;
    const heat = k < 0.16 ? '#3a1408' : k < 0.5 ? '#c8300a' : k < 0.85 ? '#ff6a12' : '#ffc65a';
    colorize(g, (y) => a.set(heat).multiplyScalar(0.7 + clamp(y / 0.06, 0, 1) * 0.5).clone());
    coalParts.push(g);
  }
  const coals = keep(mergeGeometries(coalParts));
  for (const g of coalParts) g.dispose();
  const coalMat = keepM(new MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
  const scorch = keep(new CircleGeometry(0.86, 28));
  scorch.rotateX(-Math.PI / 2);
  // burnt ground: charcoal heart, ash ring, singed turf fading out
  const scorchTex = radialTexture([
    [0, 'rgba(14,10,8,0.96)'],
    [0.42, 'rgba(24,17,12,0.92)'],
    [0.6, 'rgba(38,30,24,0.8)'],
    [0.72, 'rgba(44,32,18,0.6)'],
    [0.88, 'rgba(84,70,26,0.3)'],
    [1, 'rgba(90,80,30,0)'],
  ]);
  const scorchMat = keepM(
    new MeshBasicMaterial({ map: scorchTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  const fireGlowTex = radialTexture([
    [0, 'rgba(255,150,50,0.42)'],
    [0.3, 'rgba(255,110,30,0.2)'],
    [0.65, 'rgba(255,90,20,0.06)'],
    [1, 'rgba(255,80,20,0)'],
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
  // firelight on the corridor walls: a half disc of warm light rising from the foot of the wall
  // (shares the ground glow's texture, which is disposed with that material)
  const wallGlow = keep(new PlaneGeometry(1, 1));
  wallGlow.translate(0, 0.5, 0);
  {
    const uv = wallGlow.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, 0.5 + uv.getY(i) * 0.5);
  }
  const wallGlowMat = new MeshBasicMaterial({
    map: fireGlowTex,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  // hole
  const pit = keep(new CircleGeometry(0.74 * PROP_K, 36));
  pit.rotateX(-Math.PI / 2);
  const pitTex = radialTexture(
    [
      [0, '#000000'],
      [0.62, '#020101'],
      [0.82, '#140d08'],
      [0.92, 'rgba(52,36,22,0.9)'],
      [1, 'rgba(90,66,40,0)'],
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
  const pitWall = keep(new CylinderGeometry(PIT_R, PIT_R * 0.86, PIT_DEPTH, 40, 1, true));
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
  const mound = new TorusGeometry(PIT_R + 0.15, 0.12, 7, 44);
  mound.rotateX(-Math.PI / 2);
  {
    const mp = mound.getAttribute('position');
    const mr = makeRng(41);
    const bumps = Array.from({ length: 14 }, () => (mr() < 0.3 ? 0.05 : 0.3 + mr() * 0.8));
    for (let i = 0; i < mp.count; i++) {
      const x = mp.getX(i);
      const z = mp.getZ(i);
      const ang = Math.atan2(z, x);
      const f = ((ang / (Math.PI * 2) + 1) % 1) * bumps.length;
      const i0 = Math.floor(f) % bumps.length;
      const k = lerpN(bumps[i0] ?? 1, bumps[(i0 + 1) % bumps.length] ?? 1, f - Math.floor(f));
      mp.setY(i, Math.max(-0.02, mp.getY(i) * 0.5 * k));
    }
    mound.computeVertexNormals();
  }
  colorize(mound, (y) => a.set('#21170d').lerp(b.set('#4d3d2a'), clamp(y / 0.07, 0, 1)).clone());
  const stoneParts: BufferGeometry[] = [];
  const srnd = makeRng(23);
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2 + srnd() * 0.6;
    const r = PIT_R + 0.05 + srnd() * 0.22;
    const g = new IcosahedronGeometry(0.04 + srnd() * 0.05, 1);
    g.scale(1.2 + srnd() * 0.5, 0.62, 1);
    g.rotateY(srnd() * 3);
    g.translate(Math.cos(ang) * r, 0.015, Math.sin(ang) * r);
    stoneParts.push(g);
  }
  // --- the broken mouth: a ragged lip of turf and topsoil overhanging the shaft, clods, roots, grass ---
  const lipN = 72;
  const lrn = makeRng(301);
  const bite = Array.from({ length: 9 }, () => lrn());
  const lipR: number[] = [];
  const lipDrop: number[] = [];
  for (let i = 0; i < lipN; i++) {
    const ang = (i / lipN) * Math.PI * 2;
    const f = (i / lipN) * bite.length;
    const i0 = Math.floor(f) % bite.length;
    const big = lerpN(bite[i0] ?? 0, bite[(i0 + 1) % bite.length] ?? 0, smoothstep(0, 1, f - Math.floor(f)));
    // overhangs up to ~17% of the radius, bitten back to the cut where a slab has fallen in
    lipR.push(PIT_R * (0.83 + 0.15 * big + 0.03 * Math.sin(ang * 13 + 1) + 0.025 * (lrn() - 0.5)));
    lipDrop.push(0.07 + 0.16 * lrn() * (1.2 - big));
  }
  const lipPos: number[] = [];
  const lipCol: number[] = [];
  const pushV = (r: number, y: number, ang: number, c: Color): void => {
    lipPos.push(Math.cos(ang) * r, y, Math.sin(ang) * r);
    lipCol.push(c.r, c.g, c.b);
  };
  const cTop = new Color();
  const cIn = new Color();
  const cLow = new Color();
  for (let i = 0; i < lipN; i++) {
    const j = (i + 1) % lipN;
    const a0 = (i / lipN) * Math.PI * 2;
    const a1 = ((i + 1) / lipN) * Math.PI * 2;
    const r0 = lipR[i] ?? PIT_R;
    const r1 = lipR[j] ?? PIT_R;
    const d0 = lipDrop[i] ?? 0.1;
    const d1 = lipDrop[j] ?? 0.1;
    const out = PIT_R + 0.07;
    const tone = 0.8 + lrn() * 0.4;
    cTop.set('#3d2d1c').multiplyScalar(tone);
    cIn.set('#2b1e10').multiplyScalar(tone);
    cLow.set('#0a0604');
    // top face (just above the turf, sagging towards the edge); wound so it faces up
    pushV(out, 0.016, a0, cTop);
    pushV(out, 0.016, a1, cTop);
    pushV(r0, -0.012, a0, cIn);
    pushV(out, 0.016, a1, cTop);
    pushV(r1, -0.012, a1, cIn);
    pushV(r0, -0.012, a0, cIn);
    // broken face hanging into the shaft (faces the centre)
    pushV(r0, -0.012, a0, cIn);
    pushV(r1, -0.012, a1, cIn);
    pushV(r0 + 0.05, -d0, a0, cLow);
    pushV(r1, -0.012, a1, cIn);
    pushV(r1 + 0.05, -d1, a1, cLow);
    pushV(r0 + 0.05, -d0, a0, cLow);
  }
  const lipGeo = new BufferGeometry();
  lipGeo.setAttribute('position', new Float32BufferAttribute(lipPos, 3));
  lipGeo.setAttribute('color', new Float32BufferAttribute(lipCol, 3));
  lipGeo.computeVertexNormals();
  const pitLip = keep(lipGeo);
  // clods on and around the lip, a few pale stones, roots torn out of the wall
  const rubbleParts: BufferGeometry[] = [];
  const bake = (g: BufferGeometry): void => {
    const n = g.index ? g.toNonIndexed() : g.clone();
    n.deleteAttribute('uv');
    rubbleParts.push(n);
    g.dispose();
  };
  for (let i = 0; i < 26; i++) {
    const ang = lrn() * Math.PI * 2;
    const onLip = i < 9;
    const r = onLip ? PIT_R * (0.9 + lrn() * 0.1) : PIT_R + 0.06 + lrn() * lrn() * 0.42;
    const g = new IcosahedronGeometry((onLip ? 0.03 : 0.022) + lrn() * 0.05, 0);
    g.scale(1 + lrn() * 0.6, 0.6 + lrn() * 0.3, 1);
    g.rotateY(lrn() * 3);
    g.translate(Math.cos(ang) * r, onLip ? 0.0 : 0.012, Math.sin(ang) * r);
    const tone = 0.75 + lrn() * 0.5;
    colorize(g, (y) => a.set('#2a1b0e').lerp(b.set('#5a4127'), clamp(y / 0.04, 0, 1)).multiplyScalar(tone).clone());
    bake(g);
  }
  for (const g of stoneParts) {
    const tone = 0.7 + lrn() * 0.4;
    colorize(g, (y) => a.set('#3d3a35').lerp(b.set('#6f6a60'), clamp(y / 0.04, 0, 1)).multiplyScalar(tone).clone());
    bake(g);
  }
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + lrn() * 0.5;
    const r = (lipR[Math.floor((ang / (Math.PI * 2)) * lipN) % lipN] ?? PIT_R) + 0.03;
    const from = new Vector3(Math.cos(ang) * r, -0.05 - lrn() * 0.08, Math.sin(ang) * r);
    const inw = 0.12 + lrn() * 0.22;
    const down = 0.14 + lrn() * 0.3;
    const sway = (lrn() - 0.5) * 0.25;
    const curve = new CatmullRomCurve3([
      from,
      new Vector3(Math.cos(ang + sway * 0.5) * (r - inw * 0.7), from.y - down * 0.3, Math.sin(ang + sway * 0.5) * (r - inw * 0.7)),
      new Vector3(Math.cos(ang + sway) * (r - inw), from.y - down, Math.sin(ang + sway) * (r - inw)),
    ]);
    const thick = 0.012 + lrn() * 0.004;
    const g = taperedTube(curve, 5, 4, (u) => thick * (1 - u * 0.75));
    colorize(g, (y) => a.set('#3b2a1a').lerp(b.set('#8c7150'), clamp((y + 0.4) / 0.4, 0, 1)).clone());
    bake(g);
  }
  const pitRubble = keep(mergeGeometries(rubbleParts));
  for (const g of rubbleParts) g.dispose();
  const soilMat = keepM(new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true }));
  // long grass flopping over the edge and into the dark
  const bladePos: number[] = [];
  const bladeCol: number[] = [];
  const bladeNor: number[] = [];
  const gBase = new Color('#243d15');
  const gMid = new Color('#44702a');
  const gTip = new Color('#93b556');
  for (let i = 0; i < 170; i++) {
    const ang = lrn() * Math.PI * 2;
    const idx = Math.floor((ang / (Math.PI * 2)) * lipN) % lipN;
    // tufts growing back over the spoil further out; at the edge: thick where the turf still
    // overhangs, sparse where it has broken away
    const far = i >= 110;
    if (!far && (lipR[idx] ?? PIT_R) > PIT_R * 0.93 && lrn() < 0.6) continue;
    const r = far ? PIT_R + 0.14 + lrn() * 0.24 : PIT_R + 0.02 + lrn() * 0.16;
    const inward = !far && lrn() < 0.75;
    const reach = (inward ? -1 : lrn() - 0.4) * (0.12 + lrn() * 0.2);
    const h = (far ? 0.16 : 0.1) + lrn() * 0.16;
    const w = 0.014 + lrn() * 0.012;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const skew = (lrn() - 0.5) * 0.12;
    const tipY = inward ? h * (0.5 - lrn() * 1.1) : h;
    const P = (rr: number, y: number, side: number, sk: number): number[] => [ca * rr - sa * (side + sk), y, sa * rr + ca * (side + sk)];
    const v0 = P(r, 0.01, -w, 0);
    const v1 = P(r, 0.01, w, 0);
    const v2 = P(r + reach * 0.45, h, w * 0.6, skew * 0.4);
    const v3 = P(r + reach * 0.45, h, -w * 0.6, skew * 0.4);
    const v4 = P(r + reach, tipY, 0, skew);
    for (const v of [v0, v1, v2, v0, v2, v3, v3, v2, v4]) {
      bladePos.push(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
      bladeNor.push(0, 1, 0);
    }
    for (const c of [gBase, gBase, gMid, gBase, gMid, gMid, gMid, gMid, gTip]) bladeCol.push(c.r, c.g, c.b);
  }
  const bladeGeo = new BufferGeometry();
  bladeGeo.setAttribute('position', new Float32BufferAttribute(bladePos, 3));
  bladeGeo.setAttribute('color', new Float32BufferAttribute(bladeCol, 3));
  bladeGeo.setAttribute('normal', new Float32BufferAttribute(bladeNor, 3));
  const pitBlades = keep(bladeGeo);
  const bladeMat = keepM(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }));
  const pitMound = keep(mound);
  const pitMoundMat = keepM(new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }));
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
  const addThorn = (p: Vector3, dir: Vector3, len: number, base: number): void => {
    const cone = new ConeGeometry(base, len, 5);
    cone.translate(0, len / 2, 0);
    // pale tip, dark root
    colorize(cone, (y) => a.set('#4a2014').lerp(b.set('#d2b07c'), clamp(y / len, 0, 1) ** 1.8).clone());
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
    // canes in front of and behind the main arch: the thicket has depth, not just a silhouette
    { apex: 1.12, z: 0.32, twist: 0.12, phase: 3.3, r: 0.05, turns: 5 },
    { apex: 1.27, z: -0.32, twist: 0.1, phase: 0.6, r: 0.055, turns: 6 },
  ];
  // bramble foliage: sprays of three serrated-looking leaflets, plus clusters of dark berries
  const leafPos: number[] = [];
  const leafCol: number[] = [];
  const LEAF_TONES = ['#2c5a1e', '#3c7026', '#55872f', '#6f9a3a', '#7a6a28', '#7d4a22'];
  const lq = new Object3D();
  const lv = new Vector3();
  const addLeaflet = (at: Vector3, yaw: number, pitch: number, roll: number, len: number, tone: Color): void => {
    const w = len * 0.3;
    // base, left, right, tip, creased midrib
    const P = [
      [0, 0, 0],
      [len * 0.45, 0.02 * len, -w],
      [len * 0.45, 0.02 * len, w],
      [len, -0.1 * len, 0],
      [len * 0.5, -0.08 * len, 0],
    ];
    lq.position.copy(at);
    lq.rotation.set(roll, yaw, pitch, 'YZX');
    lq.updateMatrix();
    for (const k of [0, 1, 4, 0, 4, 2, 1, 3, 4, 4, 3, 2]) {
      const v = P[k] ?? [0, 0, 0];
      lv.set(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0).applyMatrix4(lq.matrix);
      leafPos.push(lv.x, lv.y, lv.z);
      // darker along the midrib, lighter at the edges
      const sh = k === 4 || k === 0 ? 0.72 : 1.08;
      leafCol.push(tone.r * sh, tone.g * sh, tone.b * sh);
    }
  };
  const addSpray = (at: Vector3, size: number): void => {
    const tone = new Color(LEAF_TONES[Math.floor(Math.pow(trnd(), 1.6) * LEAF_TONES.length)] ?? '#3c7026').multiplyScalar(0.85 + trnd() * 0.3);
    const yaw = trnd() * 6.28;
    const pitch = (trnd() - 0.35) * 0.9;
    addLeaflet(at, yaw, pitch, (trnd() - 0.5) * 0.8, size, tone);
    addLeaflet(at, yaw + 1.0 + trnd() * 0.3, pitch * 0.6, (trnd() - 0.5) * 0.8, size * 0.8, tone);
    addLeaflet(at, yaw - 1.0 - trnd() * 0.3, pitch * 0.6, (trnd() - 0.5) * 0.8, size * 0.8, tone);
  };
  const berryParts: BufferGeometry[] = [];
  const addBerries = (at: Vector3): void => {
    const n = 2 + Math.floor(trnd() * 3);
    for (let i = 0; i < n; i++) {
      const g = new IcosahedronGeometry(0.03 + trnd() * 0.014, 1);
      g.translate(at.x + (trnd() - 0.5) * 0.08, at.y - 0.03 - trnd() * 0.06, at.z + (trnd() - 0.5) * 0.08);
      // ripe black, a few still red
      const ripe = trnd() < 0.7;
      colorize(g, (y) => a.set(ripe ? '#1b1024' : '#8e1b23').multiplyScalar(0.8 + clamp((y - at.y + 0.1) * 6, 0, 1) * 0.9).clone());
      g.deleteAttribute('uv');
      berryParts.push(g);
    }
  };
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
    for (let i = 0; i < 9; i++) {
      const t = 0.06 + trnd() * 0.88;
      const p = curve.getPointAt(t);
      p.add(new Vector3((trnd() - 0.5) * 0.14, 0.03 + trnd() * 0.08, (trnd() - 0.5) * 0.14));
      addSpray(p, 0.13 + trnd() * 0.08);
      if (trnd() < 0.3) addBerries(p);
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
    // wild canes climbing the wall from each foot and arching back over the path
    for (let i = 0; i < 4; i++) {
      const z0 = (i / 3 - 0.5) * 0.7 + (trnd() - 0.5) * 0.15;
      const hgt = (1.15 + trnd() * 0.75) * PROP_K;
      const inw = 0.3 + trnd() * 0.35;
      const dz = (trnd() - 0.5) * 0.7;
      const sx = sideK * (span - 0.04);
      const curve = new CatmullRomCurve3([
        new Vector3(sx, 0, z0),
        new Vector3(sx - sideK * 0.04, hgt * 0.55, z0 + dz * 0.35),
        new Vector3(sx - sideK * inw * 0.45, hgt, z0 + dz * 0.75),
        new Vector3(sx - sideK * inw, hgt * (0.72 + trnd() * 0.14), z0 + dz),
      ]);
      const r0 = 0.032 + trnd() * 0.018;
      vineParts.push(taperedTube(curve, 14, 5, (u) => r0 * (1 - u * 0.7)));
      for (let k = 0; k < 9; k++) {
        const t = 0.12 + (k / 9) * 0.86;
        const p = curve.getPointAt(t);
        curve.getTangentAt(t, tmpT);
        const outward = new Vector3(trnd() - 0.5, trnd() - 0.5, trnd() - 0.5).cross(tmpT).normalize();
        addThorn(p.clone().addScaledVector(outward, r0 * 0.5), outward, 0.09 + trnd() * 0.08, 0.02 + r0 * 0.2);
        if (k % 2 === 1) addSpray(p.add(new Vector3((trnd() - 0.5) * 0.1, 0.02, (trnd() - 0.5) * 0.1)), 0.12 + trnd() * 0.08);
      }
      if (trnd() < 0.6) addBerries(curve.getPointAt(1));
    }
  }
  const vine = keep(
    colorize(mergeGeometries(vineParts.map((g) => (g.index ? g.toNonIndexed() : g))), (y) =>
      // woody brown at the root, green higher up, with the purple-red blush of old bramble cane
      a.set('#35220f').lerp(b.set('#4e6427'), smoothstep(0.1, 1.1, y)).lerp(b.set('#5e2630'), (0.3 + 0.3 * Math.sin(y * 9)) * smoothstep(0.15, 0.6, y)).clone(),
    ),
  );
  for (const g of vineParts) g.dispose();
  const thorns = keep(mergeGeometries(thornParts.map((g) => (g.index ? g.toNonIndexed() : g))));
  for (const g of thornParts) g.dispose();
  const leafGeo = new BufferGeometry();
  leafGeo.setAttribute('position', new Float32BufferAttribute(leafPos, 3));
  leafGeo.setAttribute('color', new Float32BufferAttribute(leafCol, 3));
  leafGeo.computeVertexNormals();
  leafParts.push(leafGeo, ...berryParts);
  const leaves = keep(mergeGeometries(leafParts));
  for (const g of leafParts) g.dispose();
  const vineMat = keepM(new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 }));
  const thornMat = keepM(new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0 }));
  const leafMat = keepM(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }));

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
    coals,
    coalMat,
    wallGlow,
    wallGlowMat,
    pitLip,
    pitRubble,
    pitBlades,
    soilMat,
    bladeMat,
    pitWall,
    pitWallMat,
    pitFloor,
    pitFloorMat,
    pitEdge,
    pitEdgeMat,
    pitMound,
    pitMoundMat,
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
type Built = {
  obj: Group;
  flames: Flame[];
  fade: Material[];
  /** Second-rank flame sheets: hidden on the lower quality tiers (overdraw). */
  extras: Object3D[];
  /** The blaze itself (scaled for the flare-up when a fire is revealed). */
  blaze: Group | null;
};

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
  // thin tall licks above the heart (dropped first on slow devices)
  [0.16, -0.06, 0.7, 2.45, 2],
  [-0.2, 0.1, 0.62, 2.2, 0],
];
const CORE_SHEETS = 5;
/** Walls on the local +X / -X side of a trap cell (firelight is painted on them). */
type Walls = readonly [boolean, boolean];
const NO_WALLS: Walls = [false, false];

/** cut = the floor of this cell has a pit cut (looks === 'hole'). */
const buildType = (A: Assets, type: TrapType, holo: boolean, seed: number, cut: boolean, walls: Walls = NO_WALLS): Built => {
  const obj = new Group();
  const flames: Flame[] = [];
  const fade: Material[] = [];
  const extras: Object3D[] = [];
  let blaze: Group | null = null;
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
      glow.scale.set(1.75, 1, 2.3);
      glow.position.y = 0.03;
      glow.renderOrder = 2;
      obj.add(glow);
    }
    if (!holo) {
      add(A.coals, A.coalMat);
      add(A.logs, A.logMat).castShadow = true;
      for (let si = 0; si < SHEETS.length; si++) {
        const [x, z, w, h, mi] = SHEETS[si] ?? [0, 0, 1, 1, 0];
        const mat = A.flameMats[mi];
        if (!mat) continue;
        const sheet = new Mesh(A.flameSheet, mat);
        sheet.position.set(x, 0.02, z);
        sheet.scale.set(w, h, 1);
        sheet.frustumCulled = false;
        sheet.renderOrder = 4;
        obj.add(sheet);
        if (si >= CORE_SHEETS) extras.push(sheet);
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
    blaze = inner;
    if (!holo) {
      const wx = (CELL - WALL_T) / 2 - 0.006;
      for (const sideK of [1, -1]) {
        if (!walls[sideK > 0 ? 0 : 1]) continue;
        const g = new Mesh(A.wallGlow, A.wallGlowMat);
        g.position.set(sideK * wx, 0, 0);
        g.rotation.y = -sideK * (Math.PI / 2);
        g.scale.set(4.4, 2.5, 1);
        g.renderOrder = 2;
        obj.add(g);
      }
    }
  } else if (type === 'hole') {
    if (cut && !holo) {
      add(A.pitWall, A.pitWallMat);
      add(A.pitFloor, A.pitFloorMat);
      const e = add(A.pitEdge, A.pitEdgeMat);
      e.position.y = 0.01;
      add(A.pitMound, A.pitMoundMat).receiveShadow = true;
      add(A.pitLip, A.soilMat).receiveShadow = true;
      add(A.pitRubble, A.soilMat).castShadow = true;
      add(A.pitBlades, A.bladeMat);
    } else if (!holo) {
      // a pit revealed where the floor has no cut: dark mouth painted on the turf, same broken lip on top
      const p = add(A.pit, A.pitMat);
      p.position.y = 0.012;
      p.scale.setScalar(PIT_R / (0.74 * PROP_K));
      const lift = new Group();
      lift.position.y = 0.03;
      lift.add(new Mesh(A.pitLip, A.soilMat), new Mesh(A.pitRubble, A.soilMat), new Mesh(A.pitBlades, A.bladeMat));
      obj.add(lift);
    } else {
      const p = add(A.pit, A.pitMat);
      p.position.y = 0.012;
      const r = add(A.rim, A.rimMat);
      r.position.y = 0.01;
      add(A.crumbs, A.crumbMat);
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
  return { obj, flames, fade, extras, blaze };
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
  smokeAcc: number;
  revealIsFire: boolean;
  walls: Walls;
  /** Far stand-in for a pit (see FAR_PIT): null for the other looks. */
  farPit: Mesh | null;
};

/**
 * Seen from far down a corridor a pit is edge-on: a hair-thin dark line in the turf. From FAR_FROM
 * units on, a dark mouth with its soil rim stands up over it, facing the camera, growing to FAR_PIT_H
 * tall at FAR_FULL: the hole reads as a hole from 12 cells away and melts back into the real pit as
 * Pebble closes in. A fire burns taller over the same range; brambles grow a little.
 */
const FAR_FROM = 9;
const FAR_FULL = 26;
const FAR_PIT_H = 1.15;
const FAR_FIRE = 0.45;
const FAR_THORNS = 0.14;

const farPitTexture = (): CanvasTexture => {
  const { canvas, ctx } = createCanvas(128, 64);
  const ell = (rx: number, ry: number, fill: string): void => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(64, 34, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  // trampled soil, broken rim, the dark mouth, a darker throat low in it
  ell(62, 28, '#5d4a30');
  ell(56, 24, '#8a6c48');
  ell(49, 19.5, '#2a1c10');
  ell(46, 17, '#0d0907');
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  return t;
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
  // own normal-blended particles (smoke over the fires, debris when a trap is sprung): drawn only while alive
  const soft = createParticles(56, false);
  group.add(soft.points);
  // shock ring that rolls out over the turf when a trap is revealed
  const ringMat = new MeshBasicMaterial({
    map: windowTex,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
    opacity: 0,
  });
  const ring = new Mesh(A.windowGeo, ringMat);
  ring.renderOrder = 3;
  ring.visible = false;
  group.add(ring);
  let ringT = -1;

  const farPitTex = farPitTexture();
  const farPitMat = new MeshBasicMaterial({ map: farPitTex, transparent: true, depthWrite: false });
  const farPitGeo = new PlaneGeometry(1, 1);
  farPitGeo.translate(0, 0.5, 0);
  const farPitW = 2 * PIT_R + 0.5;

  for (const t of traps) {
    const root = new Group();
    root.position.set(t.x * CELL, 0, t.y * CELL);
    // orient so local X spans across the corridor
    const alongZ = grid.open(t.x, t.y, 0) || grid.open(t.x, t.y, 2);
    root.rotation.y = alongZ ? 0 : Math.PI / 2;
    const walls: Walls = [!grid.open(t.x, t.y, alongZ ? 1 : 0), !grid.open(t.x, t.y, alongZ ? 3 : 2)];
    const looks = buildType(A, t.looks, false, t.id * 7 + 1, t.looks === 'hole', walls);
    root.add(looks.obj);
    let farPit: Mesh | null = null;
    if (t.looks === 'hole') {
      farPit = new Mesh(farPitGeo, farPitMat);
      farPit.position.y = 0.03;
      farPit.renderOrder = 3;
      farPit.visible = false;
      root.add(farPit);
    }
    group.add(root);
    entries.set(t.id, {
      trap: t,
      root,
      walls,
      looks,
      reveal: null,
      revealT: 0,
      label: null,
      xray: null,
      xrayLabel: null,
      emberAcc: 0,
      smokeAcc: 0,
      revealIsFire: false,
      farPit,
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
  let lean = false;
  // one scratch spec for every emission (nothing is allocated per particle)
  const ember: ParticleSpec = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, size: 0, color: '#ffb347', drag: 0.6, gravity: 0, grow: 1, alpha: 1, shape: SHAPE_SOFT };
  const EMBER_COLORS = ['#ffb347', '#ff7a2a', '#ffd98a', '#ff5a1c'] as const;
  const SMOKE_COLORS = ['#7d7873', '#96918b', '#5f5a56'] as const;
  type Debris = { colors: readonly string[]; shape: ParticleShape; n: number; y: number; speed: number; up: number; life: number; size: number; gravity: number; grow: number; alpha: number };
  const DEBRIS: Record<TrapType, readonly Debris[]> = {
    fire: [
      { colors: SMOKE_COLORS, shape: SHAPE_SMOKE, n: 7, y: 0.9, speed: 0.9, up: 1.5, life: 1.5, size: 0.42, gravity: -0.5, grow: 2.6, alpha: 0.55 },
    ],
    hole: [
      { colors: ['#4a3520', '#6b5238', '#33230f'], shape: SHAPE_CHUNK, n: 14, y: 0.1, speed: 1.7, up: 2.4, life: 0.9, size: 0.1, gravity: 6, grow: 1, alpha: 1 },
      { colors: ['#9c8463', '#b6a283'], shape: SHAPE_SMOKE, n: 7, y: 0.15, speed: 1.3, up: 0.5, life: 1.1, size: 0.4, gravity: -0.1, grow: 2.4, alpha: 0.4 },
    ],
    thorns: [
      { colors: ['#3c7026', '#55872f', '#2c5a1e', '#7a6a28'], shape: SHAPE_LEAF, n: 14, y: 0.8, speed: 1.6, up: 1.4, life: 1.3, size: 0.1, gravity: 2.2, grow: 1, alpha: 1 },
      { colors: ['#4a2014', '#6a4526'], shape: SHAPE_CHUNK, n: 6, y: 0.8, speed: 2.0, up: 1.2, life: 0.7, size: 0.05, gravity: 5, grow: 1, alpha: 1 },
    ],
  };
  const RING_TINT: Record<TrapType, string> = { fire: '#ff9a3c', hole: '#e9d6b4', thorns: '#b9d98a' };
  /** Trap sprung: debris of the real trap thrown out of the cell, sparks for a fire, and the ground ring. */
  const springFx = (x: number, z: number, type: TrapType): void => {
    for (const d of DEBRIS[type]) {
      const n = Math.max(2, Math.round(d.n * emberK));
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = d.speed * (0.35 + Math.random() * 0.65);
        ember.x = x + Math.cos(ang) * 0.35;
        ember.y = d.y + Math.random() * 0.25;
        ember.z = z + Math.sin(ang) * 0.35;
        ember.vx = Math.cos(ang) * sp;
        ember.vy = d.up * (0.5 + Math.random() * 0.7);
        ember.vz = Math.sin(ang) * sp;
        ember.life = d.life * (0.7 + Math.random() * 0.5);
        ember.size = d.size * (0.7 + Math.random() * 0.6);
        ember.color = d.colors[Math.floor(Math.random() * d.colors.length)] ?? '#ffffff';
        ember.shape = d.shape;
        ember.gravity = d.gravity;
        ember.drag = 1.3;
        ember.grow = d.grow;
        ember.alpha = d.alpha;
        soft.emit(ember);
      }
    }
    if (type === 'fire') {
      const n = Math.round(16 * emberK);
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = 0.6 + Math.random() * 1.8;
        ember.x = x + Math.cos(ang) * 0.3;
        ember.y = 0.4 + Math.random() * 0.6;
        ember.z = z + Math.sin(ang) * 0.3;
        ember.vx = Math.cos(ang) * sp;
        ember.vy = 1.6 + Math.random() * 2.4;
        ember.vz = Math.sin(ang) * sp;
        ember.life = 0.6 + Math.random() * 0.7;
        ember.size = 0.05 + Math.random() * 0.05;
        ember.color = EMBER_COLORS[i % EMBER_COLORS.length] ?? '#ffb347';
        ember.shape = i % 4 === 0 ? SHAPE_STAR : SHAPE_SOFT;
        ember.gravity = 1.5;
        ember.drag = 0.9;
        ember.grow = 0.4;
        ember.alpha = 1;
        additive.emit(ember);
      }
    }
    // (no ring over a pit: it would read as a lid)
    if (type === 'hole') return;
    ring.position.set(x, 0.03, z);
    ringMat.color.set(RING_TINT[type]);
    ringT = 0;
  };
  const fadeBuilt = (e: TrapEntry, b: Built | null, clear: number): void => {
    if (!b || b.fade.length === 0) return;
    setFade(b, clear);
    b.obj.visible = clear > 0.02 && (b !== e.looks || b.obj.scale.x > 0.01);
  };
  const update = (dt: number, time: number, camera: PerspectiveCamera, viewportH: number, far: number): void => {
    camera.getWorldPosition(camPos);
    A.fireTime.value = time;
    // firelight breathes: the ground pool and the wash on the walls flicker together
    const flick = 0.8 + Math.sin(time * 17.3) * 0.08 + Math.sin(time * 29.1 + 1.3) * 0.06 + Math.sin(time * 7.7) * 0.06;
    A.fireGlowMat.opacity = flick;
    A.wallGlowMat.opacity = flick * flick;
    A.coalMat.color.setScalar(0.85 + (flick - 0.8) * 1.5);
    if (ringT >= 0) {
      ringT += dt;
      const k = ringT / 0.55;
      ring.visible = k < 1;
      if (k < 1) {
        const e = 1 - (1 - k) * (1 - k);
        ring.scale.setScalar(0.35 + e * 1.25);
        ringMat.opacity = (1 - k) * 0.9;
      } else ringT = -1;
    }
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e) continue;
      const camD = camPos.distanceTo(e.root.position);
      const near = camD < 14;
      e.root.visible = camD < far;
      if (!e.root.visible) continue;
      // far level of detail (not in the top-down overview, not once the trap is sprung or x-rayed)
      const intact = e.reveal === null && e.xray === null && e.looks.obj.visible;
      const farK = intact && camPos.y < WALL_H ? smoothstep(FAR_FROM, FAR_FULL, camD) : 0;
      if (e.farPit) {
        e.farPit.visible = farK > 0.02;
        if (e.farPit.visible) {
          e.farPit.scale.set(farPitW, FAR_PIT_H * farK, 1);
          e.farPit.rotation.y = Math.atan2(camPos.x - e.root.position.x, camPos.z - e.root.position.z) - e.root.rotation.y;
        }
      } else if (e.reveal === null) {
        if (e.looks.blaze) e.looks.blaze.scale.y = 1.06 * (1 + FAR_FIRE * farK);
        else e.looks.obj.scale.y = 1 + FAR_THORNS * farK;
      }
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
        const fx = e.root.position.x;
        const fz = e.root.position.z;
        e.emberAcc += dt * 9 * emberK;
        while (e.emberAcc > 1) {
          e.emberAcc -= 1;
          // sparks torn off the flames: they swirl up past the wall tops, cooling as they go
          ember.x = fx + (Math.random() - 0.5) * 1.2;
          ember.y = 0.35 + Math.random() * 0.9;
          ember.z = fz + (Math.random() - 0.5) * 1.2;
          ember.vx = (Math.random() - 0.5) * 0.9;
          ember.vy = 1.1 + Math.random() * 1.6;
          ember.vz = (Math.random() - 0.5) * 0.9;
          ember.life = 0.9 + Math.random() * 1.1;
          ember.size = 0.03 + Math.random() * 0.045;
          ember.color = EMBER_COLORS[Math.floor(Math.random() * EMBER_COLORS.length)] ?? '#ffb347';
          ember.shape = SHAPE_SOFT;
          ember.gravity = -0.5;
          ember.drag = 0.7;
          ember.grow = 0.3;
          ember.alpha = 1;
          additive.emit(ember);
        }
        if (!lean) {
          e.smokeAcc += dt * 2.6;
          while (e.smokeAcc > 1) {
            e.smokeAcc -= 1;
            ember.x = fx + (Math.random() - 0.5) * 0.9;
            ember.y = 0.95 + Math.random() * 0.5;
            ember.z = fz + (Math.random() - 0.5) * 0.9;
            ember.vx = (Math.random() - 0.5) * 0.25;
            ember.vy = 0.75 + Math.random() * 0.4;
            ember.vz = (Math.random() - 0.5) * 0.25;
            ember.life = 1.9 + Math.random() * 0.9;
            ember.size = 0.4 + Math.random() * 0.25;
            ember.color = SMOKE_COLORS[Math.floor(Math.random() * SMOKE_COLORS.length)] ?? '#2f2a27';
            ember.shape = SHAPE_SMOKE;
            ember.gravity = -0.12;
            ember.drag = 0.25;
            ember.grow = 2.8;
            ember.alpha = 0.34;
            soft.emit(ember);
          }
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
        // a sprung fire roars up, then settles
        const blaze = e.revealIsFire ? e.reveal.blaze : null;
        if (blaze && e.revealT < 1.4) blaze.scale.y = 1.06 * (1 + 0.55 * Math.exp(-e.revealT * 3.2) * smoothstep(0, 0.12, e.revealT));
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
    soft.update(dt);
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
      const r = buildType(A, trueType, false, trapId * 7 + 3, e.trap.looks === 'hole', e.walls);
      for (const x of r.extras) x.visible = !lean;
      r.obj.scale.setScalar(0.001);
      e.root.add(r.obj);
      e.reveal = r;
    }
    e.revealIsFire = trueType === 'fire';
    e.revealT = 0;
    springFx(e.root.position.x, e.root.position.z, trueType);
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
    if (e.looks.blaze) e.looks.blaze.scale.y = 1.06;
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
      soft.clear();
      ringT = -1;
      ring.visible = false;
    },
    position: (id) => entries.get(id)?.root.position.clone() ?? null,
    setDetail: (k) => {
      emberK = clamp(k, 0.2, 1);
      // below full detail: no smoke column, no second-rank flame sheets (both are pure overdraw)
      lean = k < 0.99;
      for (const e of list) {
        for (const x of e.looks.extras) x.visible = !lean;
        if (e.reveal) for (const x of e.reveal.extras) x.visible = !lean;
      }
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
      farPitTex.dispose();
      farPitMat.dispose();
      farPitGeo.dispose();
      ringMat.dispose();
      A.wallGlowMat.dispose();
      soft.dispose();
      for (const m of A.capMaps) m.dispose();
      windowMat.dispose();
    },
  };
};
