// Tiny fixed-capacity particle system (one draw call). Two instances are used:
// additive (embers, sparkles) and normal (smoke, dust, leaves). Total <= 150.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  NormalBlending,
  Points,
  ShaderMaterial,
} from 'three';

export type ParticleSpec = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  size: number;
  color: string;
  /** Downward acceleration (negative = rises). */
  gravity?: number;
  /** Velocity damping per second. */
  drag?: number;
  /** Size multiplier reached at end of life. */
  grow?: number;
  alpha?: number;
};

export type Particles = {
  points: Points;
  emit: (p: ParticleSpec) => void;
  update: (dt: number) => void;
  setScale: (scale: number) => void;
  alive: () => number;
  clear: () => void;
  dispose: () => void;
};

const VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
uniform float uScale;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uScale / max(0.05, -mv.z);
  vAlpha = aAlpha;
  vColor = aColor;
}`;

const FRAG = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  float a = smoothstep(0.5, 0.25, d) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor, a);
  #include <colorspace_fragment>
}`;

export const createParticles = (capacity: number, additive: boolean): Particles => {
  const pos = new Float32Array(capacity * 3);
  const col = new Float32Array(capacity * 3);
  const size = new Float32Array(capacity);
  const alpha = new Float32Array(capacity);
  const vel = new Float32Array(capacity * 3);
  const life = new Float32Array(capacity);
  const maxLife = new Float32Array(capacity);
  const baseSize = new Float32Array(capacity);
  const baseAlpha = new Float32Array(capacity);
  const grav = new Float32Array(capacity);
  const drag = new Float32Array(capacity);
  const grow = new Float32Array(capacity);
  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(pos, 3);
  const colAttr = new BufferAttribute(col, 3);
  const sizeAttr = new BufferAttribute(size, 1);
  const alphaAttr = new BufferAttribute(alpha, 1);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aColor', colAttr);
  geo.setAttribute('aSize', sizeAttr);
  geo.setAttribute('aAlpha', alphaAttr);
  const mat = new ShaderMaterial({
    uniforms: { uScale: { value: 400 } },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: additive ? AdditiveBlending : NormalBlending,
  });
  const points = new Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 5;
  points.visible = false;
  let cursor = 0;
  let count = 0;
  let dirty = false;
  // parsed colours, keyed by the CSS string (a handful of fixed palettes: no parsing per particle)
  const parsed = new Map<string, Color>();
  const colorOf = (css: string): Color => {
    let c = parsed.get(css);
    if (!c) {
      c = new Color(css);
      parsed.set(css, c);
    }
    return c;
  };

  const emit = (p: ParticleSpec): void => {
    // find a dead slot, else overwrite the oldest-ish (round robin)
    let i = -1;
    for (let k = 0; k < capacity; k++) {
      const j = (cursor + k) % capacity;
      if ((life[j] ?? 0) <= 0) {
        i = j;
        break;
      }
    }
    if (i < 0) i = cursor;
    cursor = (i + 1) % capacity;
    pos[i * 3] = p.x;
    pos[i * 3 + 1] = p.y;
    pos[i * 3 + 2] = p.z;
    vel[i * 3] = p.vx;
    vel[i * 3 + 1] = p.vy;
    vel[i * 3 + 2] = p.vz;
    life[i] = p.life;
    maxLife[i] = p.life;
    baseSize[i] = p.size;
    baseAlpha[i] = p.alpha ?? 1;
    grav[i] = p.gravity ?? 0;
    drag[i] = p.drag ?? 0;
    grow[i] = p.grow ?? 1;
    const c = colorOf(p.color);
    dirty = true;
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  };

  const update = (dt: number): void => {
    // nothing alive and nothing new: skip the loop and the four buffer uploads
    if (count === 0 && !dirty) return;
    dirty = false;
    count = 0;
    for (let i = 0; i < capacity; i++) {
      const l = life[i] ?? 0;
      if (l <= 0) {
        alpha[i] = 0;
        size[i] = 0;
        continue;
      }
      count++;
      const nl = l - dt;
      life[i] = nl;
      const k = Math.max(0, 1 - (drag[i] ?? 0) * dt);
      vel[i * 3] = (vel[i * 3] ?? 0) * k;
      vel[i * 3 + 1] = ((vel[i * 3 + 1] ?? 0) - (grav[i] ?? 0) * dt) * k;
      vel[i * 3 + 2] = (vel[i * 3 + 2] ?? 0) * k;
      pos[i * 3] = (pos[i * 3] ?? 0) + (vel[i * 3] ?? 0) * dt;
      pos[i * 3 + 1] = (pos[i * 3 + 1] ?? 0) + (vel[i * 3 + 1] ?? 0) * dt;
      pos[i * 3 + 2] = (pos[i * 3 + 2] ?? 0) + (vel[i * 3 + 2] ?? 0) * dt;
      const t = 1 - Math.max(0, nl) / (maxLife[i] || 1);
      // fade in quickly, out smoothly
      const fade = Math.min(1, t * 8) * (1 - t * t);
      alpha[i] = (baseAlpha[i] ?? 1) * fade;
      size[i] = (baseSize[i] ?? 0) * (1 + ((grow[i] ?? 1) - 1) * t);
    }
    points.visible = count > 0;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
  };

  const clear = (): void => {
    life.fill(0);
    alpha.fill(0);
    size.fill(0);
    count = 0;
    dirty = false;
    points.visible = false;
    alphaAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
  };

  return {
    points,
    emit,
    update,
    setScale: (s) => {
      const u = mat.uniforms['uScale'];
      if (u) u.value = s;
    },
    alive: () => count,
    clear,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
};
