// Builds the static maze: monolithic weathered concrete walls (instanced rounded slabs,
// PBR), ivy curtains, a lush grass meadow floor (textured turf + instanced swaying
// blades, chunked per row for culling), wildflowers, tree canopies peeking over the
// outer walls, and the entrance / glowing exit archways.
import {
  AdditiveBlending,
  BufferGeometry,
  type Camera,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Object3D,
  Path,
  PlaneGeometry,
  Quaternion,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
  Vector4,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Dir, RunnerMaze } from '../../shared/maze/types';
import type { Grid } from '../engine/grid';
import { GRASS_BLADES, grassBladesFor } from '../engine/quality';
import { CELL, PROP_K, WALL_H, WALL_T, dirOf, dirX, dirZ, hashString, makeRng, yawOfDir } from './constants';
import { visibleCells } from './sight';
import { createCanvas, floorAoTexture, grassSet, isSharedTexture, ivyTexture, radialTexture, wallSets } from './textures';

export type Maze3D = {
  group: Group;
  /**
   * flare 0..1 brightens the exit arch (escape celebration). (camX, camZ) drives the grass level of
   * detail; grass thins out towards `far` (the tier's grass draw distance) and is not drawn beyond it.
   */
  update: (time: number, flare: number, camX: number, camZ: number, far: number) => void;
  /**
   * Could the camera see into cell (x, y) at the last update()? (Portal flood through the doorways,
   * see three/sight.ts; conservative: true when in doubt, and always from above the walls.)
   */
  sees: (x: number, y: number) => boolean;
  /**
   * Adaptive quality: fraction of grass clumps drawn (0..1), detail (0 | 1: wall weathering noise
   * taps and canopy mesh density) and blades per clump (default: the tier with this grass fraction).
   */
  setDetail: (grass: number, wallDetail: number, grassBlades?: number) => void;
  exitWorld: () => { x: number; z: number };
  /**
   * Dissolve one wall slab (centre x, z; running along X or Z) by k = 0..1, ivy and all: the camera
   * is looking through it. k = 0 puts every wall back.
   */
  ghostWall: (x: number, z: number, alongX: boolean, k: number) => void;
  dispose: () => void;
};

type GhostUniform = { value: Vector4 };
/**
 * Fragment test for the dissolving slab: inside its box (half length `a`, half thickness `p`) a
 * screen-door pattern drops more and more pixels as uGhost.w goes to 1 (no blending, no sorting).
 */
const ghostGlsl = (pos: string, a: number, p: number): string => `
  if (uGhost.w > 0.0) {
    vec2 gq = abs(${pos} - uGhost.xy);
    if (uGhost.z < 0.5) gq = gq.yx;
    if (gq.x < ${a.toFixed(3)} && gq.y < ${p.toFixed(3)} && uGhost.w > fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
  }`;

/** World-based floor UVs: (0,0)-(1,1) spans the whole maze (map repeat = size, aoMap repeat = 1). */
export const setFloorUv = (g: BufferGeometry, n: number): void => {
  const pos = g.getAttribute('position');
  const uv: number[] = [];
  const span = n * CELL;
  for (let i = 0; i < pos.count; i++) {
    uv.push((pos.getX(i) + CELL / 2) / span, 1 - (pos.getZ(i) + CELL / 2) / span);
  }
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
};

export const PIT_R = 0.8 * PROP_K;

/** Floor tile (CELL x CELL, centred) with a circular cut for a pit. */
const holedTileGeometry = (): BufferGeometry => {
  const sh = new Shape();
  const h = CELL / 2;
  sh.moveTo(-h, -h);
  sh.lineTo(h, -h);
  sh.lineTo(h, h);
  sh.lineTo(-h, h);
  sh.lineTo(-h, -h);
  const hole = new Path();
  hole.absarc(0, 0, PIT_R, 0, Math.PI * 2, true);
  sh.holes.push(hole);
  const g = new ShapeGeometry(sh, 40);
  g.rotateX(-Math.PI / 2);
  return g;
};

const tmpM = new Matrix4();
const tmpQ = new Quaternion();
const tmpP = new Vector3();
const tmpS = new Vector3();
const UP = new Vector3(0, 1, 0);

const setInstance = (
  mesh: InstancedMesh,
  i: number,
  x: number,
  y: number,
  z: number,
  yaw: number,
  sx: number,
  sy: number,
  sz: number,
): void => {
  tmpQ.setFromAxisAngle(UP, yaw);
  tmpP.set(x, y, z);
  tmpS.set(sx, sy, sz);
  tmpM.compose(tmpP, tmpQ, tmpS);
  mesh.setMatrixAt(i, tmpM);
};

/** A clump of tapered grass blades (3 tris each) with a dark-to-light vertex gradient. */
const grassClumpGeometry = (blades: number, seed: number): BufferGeometry => {
  const rnd = makeRng(seed);
  const pos: number[] = [];
  const col: number[] = [];
  const nor: number[] = [];
  const base = new Color('#2c4a1a');
  const mid = new Color('#4f7d2c');
  const tip = new Color('#a3c260');
  for (let i = 0; i < blades; i++) {
    const a = rnd() * Math.PI * 2;
    const r = rnd() * 0.16;
    const bx = Math.cos(a) * r;
    const bz = Math.sin(a) * r;
    const h = 0.12 + rnd() * 0.2;
    const face = rnd() * Math.PI * 2;
    const lean = 0.03 + rnd() * 0.08;
    const w = 0.012 + rnd() * 0.01;
    const px = Math.cos(face) * w;
    const pz = Math.sin(face) * w;
    const lx = -Math.sin(face) * lean;
    const lz = Math.cos(face) * lean;
    const m = 0.55;
    const v0 = [bx - px, 0, bz - pz];
    const v1 = [bx + px, 0, bz + pz];
    const v2 = [bx + px * 0.6 + lx * m * m, h * m, bz + pz * 0.6 + lz * m * m];
    const v3 = [bx - px * 0.6 + lx * m * m, h * m, bz - pz * 0.6 + lz * m * m];
    const v4 = [bx + lx, h, bz + lz];
    for (const v of [v0, v1, v2, v0, v2, v3, v3, v2, v4]) pos.push(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
    for (const c of [base, base, mid, base, mid, mid, mid, mid, tip]) col.push(c.r, c.g, c.b);
    for (let k = 0; k < 9; k++) nor.push(0, 1, 0);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  return g;
};

/** Lumpy foliage blob: displaced icosphere with smooth normals and a dark underside. */
const canopyGeometry = (detail: number): BufferGeometry => {
  const g = mergeVertices(new IcosahedronGeometry(1.5, detail));
  const pos = g.getAttribute('position');
  const col: number[] = [];
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const n =
      Math.sin(v.x * 7.1 + v.y * 3.3) * Math.sin(v.z * 6.7 - v.y * 4.1) * 0.12 +
      Math.sin(v.x * 17 + v.z * 13) * Math.sin(v.y * 15) * 0.05;
    const r = 1.5 * (1 + n);
    pos.setXYZ(i, v.x * r, v.y * r * 0.85, v.z * r);
    const k = 0.45 + 0.55 * Math.min(1, Math.max(0, v.y * 0.6 + 0.5 + n * 2));
    col.push(k, k, k);
  }
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
};

/** Vertex wind sway for instanced vegetation (height-weighted). */
const addWind = (
  m: MeshLambertMaterial | MeshStandardMaterial,
  wind: { value: number },
  amount: number,
  key: string,
  heightScale = 1,
  ghost?: GhostUniform,
): void => {
  m.onBeforeCompile = (p: WebGLProgramParametersWithUniforms) => {
    p.uniforms['uWind'] = wind;
    if (ghost) {
      // (ivy hangs on the slabs: it goes with the one the camera looks through)
      p.uniforms['uGhost'] = ghost;
      p.vertexShader = p.vertexShader
        .replace('void main() {', 'varying vec2 vGPos;\nvoid main() {')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvGPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xz;');
      p.fragmentShader = p.fragmentShader.replace(
        'void main() {',
        `varying vec2 vGPos;\nuniform vec4 uGhost;\nvoid main() {${ghostGlsl('vGPos', CELL / 2, WALL_T / 2 + 0.04)}`,
      );
    }
    p.vertexShader = p.vertexShader
      .replace('void main() {', 'uniform float uWind;\nvoid main() {')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n' +
          'vec3 ip = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);\n' +
          `float hw = max(0.0, position.y * ${heightScale.toFixed(3)});\n` +
          'float sway = sin(uWind * 1.7 + ip.x * 0.9 + ip.z * 1.3) + 0.5 * sin(uWind * 3.3 + ip.z * 2.1 + ip.x);\n' +
          `transformed.x += sway * hw * ${amount.toFixed(3)};\n` +
          `transformed.z += cos(uWind * 1.3 + ip.x * 1.1) * hw * ${(amount * 0.6).toFixed(3)};`,
      );
  };
  m.customProgramCacheKey = () => key;
};

/** Grass level of detail: full density up to NEAR, 40% of the clumps from FAR on (world units from the camera). */
const GRASS_LOD_NEAR = 8;
const GRASS_LOD_FAR = 28;
/** From above the walls (the ghost overview) every block is in view: grass for at most this many cells' worth is drawn. */
const GRASS_OVERVIEW_CELLS = 121;

/** Length of a wall slab (it runs a little way into the posts at its ends). */
const SEG_L = CELL - WALL_T + 0.02;

/** RoundedBoxGeometry face order: +x, -x, +y, -y, +z, -z. */
const FACE_PX = 0;
const FACE_NX = 1;
const FACE_NY = 3;

/**
 * A rounded box (one bevel segment: the flat faces are exactly those of a finer RoundedBoxGeometry,
 * only the 3-4 cm round-over is a single strip), without the faces nobody can ever see, indexed.
 * Faces are dropped whole: the box is built non-indexed, face after face, all the same size.
 */
const roundedSlab = (w: number, h: number, d: number, radius: number, drop: readonly number[]): BufferGeometry => {
  const box = new RoundedBoxGeometry(w, h, d, 1, radius);
  const perFace = box.getAttribute('position').count / 6;
  const out = new BufferGeometry();
  for (const name of ['position', 'normal', 'uv'] as const) {
    const src = box.getAttribute(name);
    const items: number[] = [];
    for (let face = 0; face < 6; face++) {
      if (drop.includes(face)) continue;
      for (let v = face * perFace; v < (face + 1) * perFace; v++) {
        for (let c = 0; c < src.itemSize; c++) items.push(src.array[v * src.itemSize + c] ?? 0);
      }
    }
    out.setAttribute(name, new Float32BufferAttribute(items, src.itemSize));
  }
  box.dispose();
  // shared corners: 16 vertices a face instead of 54 (the wall shader is not cheap)
  return mergeVertices(out);
};

const NOISE_GLSL = /* glsl */ `
float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`;

/**
 * World-space weathering on top of the slab texture, so no two slabs look alike (ref: monumental
 * stained concrete): big blotchy tone shifts, dark rain streaks bleeding down from the crown,
 * a damp dark band at the foot and moss creeping up from the grass and out of the joints.
 */
const addWeathering = (m: MeshStandardMaterial, detail: { value: number }, ghost: GhostUniform): void => {
  m.onBeforeCompile = (p: WebGLProgramParametersWithUniforms) => {
    p.uniforms['uWallDetail'] = detail;
    p.uniforms['uGhost'] = ghost;
    p.vertexShader = p.vertexShader
      .replace('void main() {', 'varying vec3 vWPos;\nvoid main() {')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\n' +
          '#ifdef USE_INSTANCING\nvWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n' +
          '#else\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#endif',
      );
    p.fragmentShader = p.fragmentShader
      .replace(
        'void main() {',
        `varying vec3 vWPos;\nuniform float uWallDetail;\nuniform vec4 uGhost;\n${NOISE_GLSL}\nvoid main() {${ghostGlsl('vWPos.xz', SEG_L / 2 + 0.01, WALL_T / 2 + 0.01)}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          float along = vWPos.x + vWPos.z;
          float h = vWPos.y;
          // four noise taps at full detail, two on slow GPUs (walls fill most of the screen on a phone)
          float blotch = wNoise(vec2(along * 0.42, h * 0.35));
          float fine = wNoise(vec2(along * 5.5, h * 0.24 + 3.0));
          float grit = fine;
          float mossN = blotch;
          if (uWallDetail > 0.5) {
            grit = wNoise(vec2(along * 13.0 + 4.0, h * 0.7));
            mossN = wNoise(vec2(along * 1.7 + 20.0, h * 1.1));
          }
          diffuseColor.rgb *= mix(0.74, 1.12, blotch * 0.7 + grit * 0.3);
          // rain streaks: thin columns of noise stretched vertically, strongest under the crown
          float crown = smoothstep(1.2, 4.5, h);
          float streak = smoothstep(0.52, 0.86, fine * 0.7 + grit * 0.3) * (0.25 + 0.75 * crown);
          diffuseColor.rgb *= 1.0 - streak * 0.5;
          diffuseColor.rgb *= 1.0 - smoothstep(3.7, 4.6, h) * 0.3;
          // damp foot + moss creeping up from the grass
          float foot = 1.0 - smoothstep(0.0, 0.9, h);
          float moss = smoothstep(0.42, 0.7, mossN * 0.6 + fine * 0.4 + foot * 0.45 - smoothstep(0.6, 3.4, h) * 0.34);
          diffuseColor.rgb *= 1.0 - foot * 0.28;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.3, 0.11) * (0.6 + blotch * 0.7), moss * 0.62);
        }`,
      );
  };
  m.customProgramCacheKey = () => 'wall-weather';
};

/** A chunky round-topped door frame (outer half-width `ho`, opening half-width `hi`) in the XY plane, base at y = 0. */
const archShape = (ho: number, hi: number, legH: number): Shape => {
  const s = new Shape();
  s.moveTo(-ho, 0);
  s.lineTo(-hi, 0);
  s.lineTo(-hi, legH);
  s.absarc(0, legH, hi, Math.PI, 0, true);
  s.lineTo(hi, 0);
  s.lineTo(ho, 0);
  s.lineTo(ho, legH);
  s.absarc(0, legH, ho, 0, Math.PI, false);
  s.lineTo(-ho, 0);
  return s;
};

const openingShape = (hw: number, legH: number): Shape => {
  const s = new Shape();
  s.moveTo(-hw, 0);
  s.lineTo(hw, 0);
  s.lineTo(hw, legH);
  s.absarc(0, legH, hw, 0, Math.PI, false);
  s.lineTo(-hw, 0);
  return s;
};

const gradientTexture = (stops: readonly (readonly [number, string])[], w = 64, h = 128): CanvasTexture => {
  const { canvas, ctx } = createCanvas(w, h);
  const g = ctx.createLinearGradient(0, h, 0, 0);
  for (const [o, c] of stops) g.addColorStop(o, c);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  return t;
};

export const buildMaze3D = (maze: RunnerMaze, grid: Grid): Maze3D => {
  const n = maze.size;
  const group = new Group();
  const geos: BufferGeometry[] = [];
  const mats: Material[] = [];
  const texs: Texture[] = [];
  const rnd = makeRng(hashString(maze.id) ^ 0x9e3779b9);
  const trapAt = new Map(maze.traps.map((t) => [t.y * n + t.x, t]));
  const wind = { value: 0 };
  const wallDetail = { value: 1 };
  const keepG = <T extends BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const keepM = <T extends Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  // ---------- walls: slabs between square columns ----------
  type Seg = { x: number; z: number; yaw: number };
  const segs: Seg[] = [];
  for (let y = 0; y <= n; y++) {
    for (let x = 0; x < n; x++) {
      if (y === 0 || y === n || !grid.open(x, y, 0)) segs.push({ x: x * CELL, z: (y - 0.5) * CELL, yaw: 0 });
    }
  }
  for (let x = 0; x <= n; x++) {
    for (let y = 0; y < n; y++) {
      if (x === 0 || x === n || !grid.open(x, y, 3)) segs.push({ x: (x - 0.5) * CELL, z: y * CELL, yaw: Math.PI / 2 });
    }
  }
  // A slab's ends are buried in the posts and its foot in the turf: only its two faces and its
  // crown are ever seen. (The sun pass draws back faces: the far face still casts the shadow, the
  // posts cover the ends.)
  const wallGeo = keepG(roundedSlab(SEG_L, WALL_H, WALL_T, 0.035, [FACE_PX, FACE_NX, FACE_NY]));
  wallGeo.translate(0, WALL_H / 2, 0);
  const slabSets = wallSets();
  // the slab the camera looks through (x, z, along X ? 1 : 0, how far gone); the posts never go
  const ghost: GhostUniform = { value: new Vector4(0, 0, 1, 0) };
  const noGhost: GhostUniform = { value: new Vector4(0, 0, 1, 0) };
  const wallMat = (set: (typeof slabSets)[number], gu: GhostUniform): MeshStandardMaterial => {
    const wm = keepM(
      new MeshStandardMaterial({
        map: set.map,
        normalMap: set.normalMap,
        normalScale: new Vector2(1.2, 1.2),
        roughnessMap: set.roughnessMap,
        roughness: 1,
        metalness: 0,
      }),
    );
    addWeathering(wm, wallDetail, gu);
    return wm;
  };
  const wallMats = slabSets.map((set) => {
    texs.push(set.map, set.normalMap, set.roughnessMap);
    return wallMat(set, ghost);
  });
  const buckets: Seg[][] = [[], []];
  for (const sg of segs) buckets[Math.floor(rnd() * slabSets.length)]?.push(sg);
  buckets.forEach((list, vi) => {
    const mat = wallMats[vi];
    if (list.length === 0 || !mat) return;
    const mesh = new InstancedMesh(wallGeo, mat, list.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    list.forEach((sg, i) => setInstance(mesh, i, sg.x, 0, sg.z, sg.yaw, 1, 1, 1));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  });

  // square columns at lattice points; some become thicker buttresses
  const hClosed = (x: number, y: number): boolean => x >= 0 && x < n && (y === 0 || y === n || !grid.open(x, y, 0));
  const vClosed = (x: number, y: number): boolean => y >= 0 && y < n && (x === 0 || x === n || !grid.open(x, y, 3));
  const posts: { x: number; z: number; s: number }[] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const h0 = hClosed(i - 1, j);
      const h1 = hClosed(i, j);
      const v0 = vClosed(i, j - 1);
      const v1 = vClosed(i, j);
      const touching = [h0, h1, v0, v1].filter(Boolean).length;
      if (touching === 0) continue;
      // Buttresses only stand along straight runs of wall. At a wall end or a corner (the posts
      // Pebble turns round) the extra width would cut across his side as the camera swings past.
      const straight = touching === 2 && (h0 === h1 || v0 === v1);
      const big = touching <= 2 && rnd() < 0.24 && straight;
      posts.push({ x: (i - 0.5) * CELL, z: (j - 0.5) * CELL, s: big ? 1.25 : 1 });
    }
  }
  const postGeo = keepG(roundedSlab(WALL_T + 0.04, WALL_H + 0.03, WALL_T + 0.04, 0.04, [FACE_NY]));
  postGeo.translate(0, (WALL_H + 0.03) / 2, 0);
  const postSet = slabSets[1] ?? slabSets[0];
  if (postSet) {
    const postMat = wallMat(postSet, noGhost);
    const postMesh = new InstancedMesh(postGeo, postMat, posts.length);
    postMesh.castShadow = true;
    postMesh.receiveShadow = true;
    posts.forEach((p, k) => setInstance(postMesh, k, p.x, 0, p.z, 0, p.s, 1, p.s));
    postMesh.instanceMatrix.needsUpdate = true;
    postMesh.computeBoundingSphere();
    group.add(postMesh);
  }

  // ---------- floor: turf tiles (pits cut out under hole-looking traps) ----------
  const holeCells = new Set(maze.traps.filter((t) => t.looks === 'hole').map((t) => t.y * n + t.x));
  const tiles: BufferGeometry[] = [];
  const plain = new PlaneGeometry(CELL, CELL);
  plain.rotateX(-Math.PI / 2);
  const holed = holedTileGeometry();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const g = (holeCells.has(y * n + x) ? holed : plain).clone();
      g.translate(x * CELL, 0, y * CELL);
      setFloorUv(g, n);
      tiles.push(g);
    }
  }
  const floorGeo = keepG(mergeGeometries(tiles));
  for (const t of tiles) t.dispose();
  plain.dispose();
  holed.dispose();
  const turf = grassSet();
  for (const t of [turf.map, turf.normalMap, turf.roughnessMap]) t.repeat.set(n, n);
  const ao = floorAoTexture(grid);
  texs.push(turf.map, turf.normalMap, turf.roughnessMap, ao);
  const floorMat = keepM(
    new MeshStandardMaterial({
      map: turf.map,
      normalMap: turf.normalMap,
      roughness: 0.95,
      metalness: 0,
      aoMap: ao,
      aoMapIntensity: 1.3,
    }),
  );
  const floor = new Mesh(floorGeo, floorMat);
  // the view camera, for its height (update() is only handed x and z): grass occlusion needs it
  let viewCam: Camera | null = null;
  floor.onBeforeRender = (_r, _s, camera) => {
    viewCam = camera;
  };
  floor.receiveShadow = true;
  group.add(floor);
  // surrounding meadow, with the maze footprint cut out so pits stay open below the turf
  const outerShape = new Shape();
  const lo = -CELL / 2;
  const hi = (n - 0.5) * CELL;
  // shape space (x, -z): rotateX(-PI/2) maps shape y to world -z and keeps the normal up
  outerShape.moveTo(-100, 100);
  outerShape.lineTo(100 + hi, 100);
  outerShape.lineTo(100 + hi, -100 - hi);
  outerShape.lineTo(-100, -100 - hi);
  outerShape.lineTo(-100, 100);
  const cutout = new Path();
  cutout.moveTo(lo, -lo);
  cutout.lineTo(hi, -lo);
  cutout.lineTo(hi, -hi);
  cutout.lineTo(lo, -hi);
  cutout.lineTo(lo, -lo);
  outerShape.holes.push(cutout);
  const outerGeo = keepG(new ShapeGeometry(outerShape));
  outerGeo.rotateX(-Math.PI / 2);
  outerGeo.translate(0, -0.02, 0);
  const outerMat = keepM(new MeshLambertMaterial({ color: '#4f7a30' }));
  group.add(new Mesh(outerGeo, outerMat));

  // ---------- dense grass blades: one instanced mesh per block of cells (frustum culling + LOD) ----------
  // Instances are shuffled inside a block, so drawing only the first k of them thins the grass
  // evenly: far blocks and slow devices draw fewer clumps (the turf texture carries the rest).
  // (blades are scattered at random inside a clump: drawing only the first k of them thins it evenly)
  const clumpGeo = keepG(grassClumpGeometry(GRASS_BLADES, 31));
  const grassMat = keepM(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }));
  addWind(grassMat, wind, 0.5, 'grass-wind', 1);
  const half = CELL / 2 - WALL_T / 2;
  const tint = new Color();
  const PER_CELL = 62;
  const BLOCK = 3;
  type Spot = { x: number; z: number; s: number; yaw: number; c: number };
  type GrassChunk = { mesh: InstancedMesh; total: number; cx: number; cz: number; r: number; cells: number[] };
  const grassChunks: GrassChunk[] = [];
  for (let by = 0; by < n; by += BLOCK) {
    for (let bx = 0; bx < n; bx += BLOCK) {
      const spots: Spot[] = [];
      const x1 = Math.min(n, bx + BLOCK);
      const y1 = Math.min(n, by + BLOCK);
      for (let y = by; y < y1; y++) {
        for (let x = bx; x < x1; x++) {
          const trap = trapAt.get(y * n + x);
          const clearR = trap && trap.looks !== 'thorns' ? PIT_R + 0.12 : 0;
          for (let k = 0; k < PER_CELL; k++) {
            const u = (rnd() - 0.5) * CELL;
            const v = (rnd() - 0.5) * CELL;
            const inCore = Math.abs(u) < half && Math.abs(v) < half;
            const inArm =
              (Math.abs(u) < half && ((v < 0 && grid.open(x, y, 0)) || (v > 0 && grid.open(x, y, 2)))) ||
              (Math.abs(v) < half && ((u < 0 && grid.open(x, y, 3)) || (u > 0 && grid.open(x, y, 1))));
            if (!inCore && !inArm) continue;
            if (clearR > 0 && Math.hypot(u, v) < clearR) continue;
            const edge = Math.max(Math.abs(u), Math.abs(v)) / half;
            spots.push({
              x: x * CELL + u,
              z: y * CELL + v,
              s: 0.75 + rnd() * 0.5 + (edge > 0.8 ? 0.35 : 0),
              yaw: rnd() * 6.28,
              c: rnd(),
            });
          }
        }
      }
      if (spots.length === 0) continue;
      for (let i = spots.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const a = spots[i];
        const b = spots[j];
        if (a && b) {
          spots[i] = b;
          spots[j] = a;
        }
      }
      const mesh = new InstancedMesh(clumpGeo, grassMat, spots.length);
      spots.forEach((p, i) => {
        setInstance(mesh, i, p.x, 0, p.z, p.yaw, p.s, p.s * (0.8 + p.c * 0.5), p.s);
        const patch = 0.5 + 0.5 * Math.sin(p.x * 0.9 + Math.cos(p.z * 0.7) * 2);
        tint.setHSL(0.24 + p.c * 0.04 - patch * 0.02, 0.45, 0.78 + patch * 0.25);
        mesh.setColorAt(i, tint);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.receiveShadow = true;
      group.add(mesh);
      const w = (x1 - bx) * CELL;
      const d = (y1 - by) * CELL;
      const cells: number[] = [];
      for (let y = by; y < y1; y++) for (let x = bx; x < x1; x++) cells.push(y * n + x);
      // blades rooted at a doorway on the block's edge lean into the cell across it: draw the block
      // whenever that neighbour is seen too, so no tip pops in beside a post
      for (let y = by; y < y1; y++) {
        for (let x = bx; x < x1; x++) {
          if (y === by && y > 0 && grid.open(x, y, 0)) cells.push((y - 1) * n + x);
          if (y === y1 - 1 && y1 < n && grid.open(x, y, 2)) cells.push((y + 1) * n + x);
          if (x === bx && x > 0 && grid.open(x, y, 3)) cells.push(y * n + x - 1);
          if (x === x1 - 1 && x1 < n && grid.open(x, y, 1)) cells.push(y * n + x + 1);
        }
      }
      grassChunks.push({
        mesh,
        total: spots.length,
        cx: (bx - 0.5) * CELL + w / 2,
        cz: (by - 0.5) * CELL + d / 2,
        r: Math.hypot(w, d) / 2,
        cells,
      });
    }
  }
  let grassDensity = 1;
  let occluding = false;
  // Grass blocks hidden behind walls are not drawn at all (a corridor sees a few cells; the walls
  // are taller than the camera). Sight passes open doorways and the slab being dissolved.
  const seen = new Uint8Array(n * n);
  const sightGrid = { size: n, inside: grid.inside };
  const seeThrough = (x: number, y: number, d: Dir): boolean => {
    if (grid.open(x, y, d)) return true;
    const g = ghost.value;
    if (g.w <= 0) return false;
    const alongX = d === 0 || d === 2;
    return (
      (g.z > 0.5) === alongX &&
      Math.abs(g.x - (x * CELL + dirX(d) * (CELL / 2))) < 0.05 &&
      Math.abs(g.y - (y * CELL + dirZ(d) * (CELL / 2))) < 0.05
    );
  };

  // wildflowers & weeds at wall bases
  const flowers: { x: number; z: number; s: number }[] = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (trapAt.has(y * n + x)) continue;
      for (let di = 0; di < 4; di++) {
        const d = dirOf(di);
        if (grid.open(x, y, d) || rnd() > 0.3) continue;
        const along = (rnd() - 0.5) * (CELL - WALL_T - 0.3);
        const off = half - 0.08;
        const m = 1 + Math.floor(rnd() * 3);
        for (let f = 0; f < m; f++) {
          flowers.push({
            x: x * CELL + dirX(d) * off - dirZ(d) * along + (rnd() - 0.5) * 0.15,
            z: y * CELL + dirZ(d) * off + dirX(d) * along + (rnd() - 0.5) * 0.15,
            s: 0.8 + rnd() * 0.5,
          });
        }
      }
    }
  }
  // open-ended: the top cap is inside the flower head, the bottom one under the turf
  const stemGeo = keepG(new CylinderGeometry(0.007, 0.009, 0.3, 4, 1, true));
  stemGeo.translate(0, 0.15, 0);
  const headGeo = keepG(new SphereGeometry(0.035, 8, 6));
  headGeo.scale(1, 0.6, 1);
  headGeo.translate(0, 0.3, 0);
  const stemMat = keepM(new MeshLambertMaterial({ color: '#4a7a2a' }));
  const headMat = keepM(new MeshLambertMaterial({ color: '#ffffff' }));
  addWind(stemMat, wind, 0.25, 'stem-wind', 1);
  addWind(headMat, wind, 0.25, 'head-wind', 1);
  if (flowers.length > 0) {
    const stemMesh = new InstancedMesh(stemGeo, stemMat, flowers.length);
    const headMesh = new InstancedMesh(headGeo, headMat, flowers.length);
    const petals = ['#ffffff', '#fff1a8', '#f7c6e0', '#cdd8ff', '#ffd27a'];
    flowers.forEach((f, i) => {
      setInstance(stemMesh, i, f.x, 0, f.z, 0, 1, f.s, 1);
      setInstance(headMesh, i, f.x, 0, f.z, 0, 1, f.s, 1);
      tint.set(petals[Math.floor(rnd() * petals.length)] ?? '#ffffff');
      headMesh.setColorAt(i, tint);
    });
    for (const m of [stemMesh, headMesh]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
      group.add(m);
    }
  }

  // ---------- ivy curtains hanging from wall tops (and a few creeping up) ----------
  const ivyTex = ivyTexture();
  texs.push(ivyTex);
  const ivyMat = keepM(
    new MeshStandardMaterial({ map: ivyTex, alphaTest: 0.45, side: DoubleSide, roughness: 0.8, metalness: 0 }),
  );
  addWind(ivyMat, wind, 0.06, 'ivy-wind', -0.4, ghost);
  const ivyGeo = keepG(new PlaneGeometry(1, 1));
  ivyGeo.translate(0, -0.5, 0); // hang from the top edge
  type Ivy = { x: number; y: number; z: number; yaw: number; w: number; h: number; flip: boolean };
  const ivies: Ivy[] = [];
  for (const sg of segs) {
    for (const side of [-1, 1]) {
      if (rnd() > 0.4) continue;
      const nx = sg.yaw === 0 ? 0 : side;
      const nz = sg.yaw === 0 ? side : 0;
      const px = sg.x + nx * (WALL_T / 2 + 0.012);
      const pz = sg.z + nz * (WALL_T / 2 + 0.012);
      if (px < -CELL / 2 || pz < -CELL / 2 || px > (n - 0.5) * CELL || pz > (n - 0.5) * CELL) continue;
      const along = (rnd() - 0.5) * (CELL - 2.2);
      const w = 0.95 + rnd() * 1.1;
      const creep = rnd() < 0.25;
      const h = creep ? 0.8 + rnd() * 1.2 : 1.7 + rnd() * 2.6;
      ivies.push({
        x: px + (sg.yaw === 0 ? along : 0),
        y: creep ? 0 : WALL_H + 0.05,
        z: pz + (sg.yaw === 0 ? 0 : along),
        yaw: Math.atan2(nx, nz),
        w,
        h,
        flip: creep,
      });
    }
  }
  if (ivies.length > 0) {
    const ivyMesh = new InstancedMesh(ivyGeo, ivyMat, ivies.length);
    ivies.forEach((v, i) => setInstance(ivyMesh, i, v.x, v.y, v.z, v.yaw, v.w, v.flip ? -v.h : v.h, 1));
    ivyMesh.instanceMatrix.needsUpdate = true;
    ivyMesh.computeBoundingSphere();
    ivyMesh.receiveShadow = true;
    group.add(ivyMesh);
  }

  // ---------- tree canopies peeking over the outer walls ----------
  // detail 3 at full quality; the slow tiers get detail 2 (lumps a little more angular, 180 tris not 320)
  const canopyGeo = keepG(canopyGeometry(3));
  const canopyGeoLite = keepG(canopyGeometry(2));
  const canopyMat = keepM(new MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.95, metalness: 0 }));
  const canopies: { x: number; y: number; z: number; s: number; side: number }[] = [];
  const span = n * CELL;
  const c0 = -CELL / 2;
  // (as many per unit of outer wall as the 11 x 11 maze these were tuned on: the ring never thins out)
  const canopyCount = Math.round((34 * n) / 11);
  for (let i = 0; i < canopyCount; i++) {
    const sideK = Math.floor(rnd() * 4);
    const t = rnd() * (span + 6) - 3;
    const out = 2.5 + rnd() * 5;
    const x = sideK === 0 ? c0 + t : sideK === 1 ? c0 + span + out : sideK === 2 ? c0 + t : c0 - out;
    const z = sideK === 0 ? c0 - out : sideK === 1 ? c0 + t : sideK === 2 ? c0 + span + out : c0 + t;
    const s = 1 + rnd() * 0.9;
    for (let k = 0; k < 3; k++) {
      const c = {
        x: x + (rnd() - 0.5) * 2,
        y: WALL_H + 0.8 + rnd() * 2.2 + k * 0.6,
        z: z + (rnd() - 0.5) * 2,
        s: s * (0.7 + rnd() * 0.5),
        side: sideK,
      };
      // no foliage hangs lower than the wall tops, give or take: the camera can back off through
      // an outer wall (Pebble with his back to it) without ending up inside a tree
      c.y = Math.max(c.y, WALL_H - 0.4 + 1.3 * c.s);
      canopies.push(c);
    }
  }
  // One instanced mesh per side of the maze: frustum culling then skips the trees behind the camera
  // (one mesh for all of them always drew every tree). Same random draws in the same order as before.
  const canopySides = [0, 1, 2, 3].map((side) => {
    const count = canopies.filter((c) => c.side === side).length;
    return count > 0 ? new InstancedMesh(canopyGeo, canopyMat, count) : null;
  });
  const canopyFill = [0, 0, 0, 0];
  for (const c of canopies) {
    const mesh = canopySides[c.side];
    const i = canopyFill[c.side] ?? 0;
    canopyFill[c.side] = i + 1;
    const yaw = rnd() * 6;
    tint.setHSL(0.25 + rnd() * 0.07, 0.42, 0.2 + rnd() * 0.08);
    if (!mesh) continue;
    setInstance(mesh, i, c.x, c.y, c.z, yaw, c.s, c.s * 0.85, c.s);
    mesh.setColorAt(i, tint);
  }
  for (const mesh of canopySides) {
    if (!mesh) continue;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }

  // ---------- arches ----------
  const HW = 0.56 * PROP_K;
  const HO = 0.86 * PROP_K;
  const LEG = 1.2 * PROP_K;
  const archGeo = keepG(
    new ExtrudeGeometry(archShape(HO, HW, LEG), {
      depth: 0.3,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.03,
      bevelSegments: 2,
      curveSegments: 20,
    }),
  );
  const archMat = keepM(new MeshStandardMaterial({ color: '#d2cdc0', roughness: 0.9 }));
  const openGeo = keepG(new ShapeGeometry(openingShape(HW, LEG), 20));
  const placeOnWall = (obj: Object3D, x: number, y: number, d: Dir, inset: number): void => {
    const off = CELL / 2 - WALL_T / 2 - inset;
    obj.position.set(x * CELL + dirX(d) * off, 0, y * CELL + dirZ(d) * off);
    obj.rotation.y = yawOfDir(d);
  };

  const portalTex = gradientTexture([
    [0, '#fffbe8'],
    [0.5, '#ffeeb8'],
    [1, '#ffd88a'],
  ]);
  texs.push(portalTex);
  const portalMat = keepM(new MeshBasicMaterial({ map: portalTex, toneMapped: false, fog: false }));
  const exitGroup = new Group();
  const exitArch = new Mesh(archGeo, archMat);
  exitArch.castShadow = true;
  const portal = new Mesh(openGeo, portalMat);
  portal.position.z = 0.02;
  exitGroup.add(exitArch, portal);
  placeOnWall(exitGroup, maze.exit.x, maze.exit.y, maze.exitDir, 0.03);
  group.add(exitGroup);

  const haloTex = radialTexture([
    [0, 'rgba(255,236,170,0.9)'],
    [0.4, 'rgba(255,214,130,0.35)'],
    [1, 'rgba(255,200,120,0)'],
  ]);
  texs.push(haloTex);
  const haloMat = keepM(
    new MeshBasicMaterial({ map: haloTex, transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false }),
  );
  const floorGlowGeo = keepG(new CircleGeometry(1.0, 24));
  floorGlowGeo.rotateX(-Math.PI / 2);
  const floorGlow = new Mesh(floorGlowGeo, haloMat);
  floorGlow.position.set(maze.exit.x * CELL + dirX(maze.exitDir) * 0.3, 0.2, maze.exit.y * CELL + dirZ(maze.exitDir) * 0.3);
  group.add(floorGlow);
  // god-ray-ish glow in front of the portal
  const rayGeo = keepG(new PlaneGeometry(2.2, 3.2));
  rayGeo.translate(0, 1.2, 0);
  const rayMat = keepM(
    new MeshBasicMaterial({
      map: haloTex,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
      opacity: 0.6,
    }),
  );
  const ray = new Mesh(rayGeo, rayMat);
  ray.position.z = 0.3;
  exitGroup.add(ray);

  const beamGeo = keepG(new CylinderGeometry(0.22, 0.42, 24, 16, 1, true));
  beamGeo.translate(0, 12, 0);
  const beamTex = gradientTexture(
    [
      [0, 'rgba(255,240,200,0)'],
      [0.12, 'rgba(255,240,200,0.55)'],
      [0.35, 'rgba(255,230,160,0.3)'],
      [1, 'rgba(255,230,160,0)'],
    ],
    4,
    128,
  );
  texs.push(beamTex);
  const beamMat = keepM(
    new MeshBasicMaterial({
      map: beamTex,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      fog: false,
      toneMapped: false,
    }),
  );
  const beam = new Mesh(beamGeo, beamMat);
  beam.position.set(maze.exit.x * CELL, WALL_H + 0.3, maze.exit.y * CELL);
  group.add(beam);

  // entrance: closed door behind the start
  const doorTex = gradientTexture([
    [0, '#4a3220'],
    [0.5, '#6b4a2c'],
    [1, '#5a3d24'],
  ]);
  texs.push(doorTex);
  const doorMat = keepM(new MeshStandardMaterial({ map: doorTex, roughness: 0.7 }));
  const entGroup = new Group();
  const entArch = new Mesh(archGeo, archMat);
  const door = new Mesh(openGeo, doorMat);
  door.position.z = 0.02;
  entGroup.add(entArch, door);
  // the door Pebble came in by sits right behind him, face-on to the ready-screen hero shot (the
  // nominal entrance wall can run alongside the opening corridor, where the arch would read side-on)
  const behind = dirOf(maze.startDir + 2);
  const entDir = grid.open(maze.start.x, maze.start.y, behind) ? maze.entranceDir : behind;
  placeOnWall(entGroup, maze.start.x, maze.start.y, entDir, 0.03);
  group.add(entGroup);

  // the maze is static: compose every matrix once, never again
  group.traverse((o) => {
    o.updateMatrix();
    o.matrixAutoUpdate = false;
  });
  let lastFlare = 0;

  const update = (time: number, flare: number, camX: number, camZ: number, far: number): void => {
    wind.value = time;
    // a camera above the wall tops (the ghost overview) sees over everything
    const cam = viewCam as Camera | null;
    const occlude = cam !== null && cam.position.y < WALL_H - 0.05 && visibleCells(sightGrid, camX, camZ, seeThrough, seen);
    occluding = occlude;
    // the blades thin out over the last stretch before the draw distance: no block ever pops in
    const thinFrom = Math.min(GRASS_LOD_FAR, far * 0.62);
    const above = cam !== null && cam.position.y >= WALL_H ? Math.min(1, GRASS_OVERVIEW_CELLS / (n * n)) : 1;
    for (let i = 0; i < grassChunks.length; i++) {
      const c = grassChunks[i];
      if (!c) continue;
      // distance from the camera to the nearest edge of the block
      const d = Math.max(0, Math.hypot(c.cx - camX, c.cz - camZ) - c.r);
      const show = d < far && (!occlude || c.cells.some((k) => seen[k] === 1));
      c.mesh.visible = show;
      if (!show) continue;
      const t = Math.min(1, Math.max(0, (d - GRASS_LOD_NEAR) / (GRASS_LOD_FAR - GRASS_LOD_NEAR)));
      const u = Math.min(1, Math.max(0, (d - thinFrom) / Math.max(1, far - thinFrom)));
      const lod = (1 - 0.6 * t * t * (3 - 2 * t)) * (1 - 0.8 * u * u * (3 - 2 * u));
      c.mesh.count = Math.max(1, Math.min(c.total, Math.ceil(c.total * grassDensity * lod * above)));
    }
    const p = 0.85 + Math.sin(time * 2.2) * 0.15;
    haloMat.opacity = Math.min(1, p + flare);
    rayMat.opacity = Math.min(1, 0.22 + Math.sin(time * 1.7) * 0.05 + flare * 0.22);
    if (flare !== lastFlare) {
      // the only maze objects that ever move: everything else keeps a frozen matrix
      lastFlare = flare;
      ray.scale.set(1 + flare * 0.3, 1 + flare * 0.2, 1);
      floorGlow.scale.setScalar(1 + flare * 0.6);
      beam.scale.set(1 + flare * 0.5, 1, 1 + flare * 0.5);
      ray.updateMatrix();
      floorGlow.updateMatrix();
      beam.updateMatrix();
    }
    beamMat.opacity = Math.min(1, 0.32 + Math.sin(time * 1.3) * 0.08 + flare * 0.25);
    portalMat.color.setScalar(0.9 + Math.sin(time * 3) * 0.06 + flare * 0.3);
  };

  const exitPoint = {
    x: maze.exit.x * CELL + dirX(maze.exitDir) * (CELL / 2 - WALL_T / 2 - 0.2),
    z: maze.exit.y * CELL + dirZ(maze.exitDir) * (CELL / 2 - WALL_T / 2 - 0.2),
  };
  const exitWorld = (): { x: number; z: number } => exitPoint;

  const dispose = (): void => {
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    for (const t of texs) if (!isSharedTexture(t)) t.dispose();
    group.traverse((o) => {
      if (o instanceof InstancedMesh) o.dispose();
    });
  };

  /** `blades` per clump defaults to the tier that has this grass fraction (callers passing two arguments). */
  const setDetail = (grass: number, detail: number, blades = grassBladesFor(grass)): void => {
    grassDensity = Math.min(1, Math.max(0.1, grass));
    clumpGeo.setDrawRange(0, Math.max(1, Math.min(GRASS_BLADES, Math.round(blades))) * 9);
    wallDetail.value = detail > 0.5 ? 1 : 0;
    for (const m of canopySides) if (m) m.geometry = detail > 0.5 ? canopyGeo : canopyGeoLite;
  };

  const ghostWall = (x: number, z: number, alongX: boolean, k: number): void => {
    ghost.value.set(x, z, alongX ? 1 : 0, k);
  };

  const sees = (x: number, y: number): boolean => !occluding || !grid.inside(x, y) || seen[y * n + x] === 1;

  return { group, update, sees, setDetail, exitWorld, ghostWall, dispose };
};
