// Tiny fixed-capacity particle system (one draw call, one shader). Instances: additive (embers,
// sparkles) and normal (smoke, dust, leaves, confetti). Every particle has a shape drawn in the
// fragment shader (soft dot, tumbling paper, four-point star, smoke puff, clod, leaf) and a rotation.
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
  /** How the sprite is drawn. Default: the look registered for the colour (see PALETTE_LOOK), else a soft dot. */
  shape?: ParticleShape;
  /** Rotation speed in rad/s (default: random for the tumbling shapes). */
  spin?: number;
};

export const SHAPE_SOFT = 0;
export const SHAPE_CONFETTI = 1;
export const SHAPE_STAR = 2;
export const SHAPE_SMOKE = 3;
export const SHAPE_CHUNK = 4;
export const SHAPE_LEAF = 5;
export type ParticleShape = 0 | 1 | 2 | 3 | 4 | 5;

/**
 * Looks by palette: callers that only pass a colour (the engine's bursts) still get the right sprite.
 * Keys are lower-case CSS colours; sparkle whites only become stars in the additive system.
 */
const PALETTE_LOOK: Record<string, ParticleShape> = {
  // celebration paper
  '#ff6b6b': 1, '#ffd93d': 1, '#6bcb77': 1, '#4d96ff': 1, '#c77dff': 1, '#ff9f43': 1,
  // smoke
  '#4a4440': 3, '#6b6560': 3, '#2f2a27': 3,
  // soil
  '#6b5238': 4, '#8a6c48': 4, '#5d8a34': 4,
  // leaves
  '#7fae45': 5, '#5c8f2e': 5, '#a8d066': 5,
};
const GLITTER: Record<string, true> = { '#fff4c2': true, '#ffe08a': true, '#ffffff': true };
/** Sprite size multiplier per shape (paper and leaves cover less of their quad than a soft dot). */
const SHAPE_SIZE: readonly number[] = [1, 2.1, 2.6, 1.25, 1.35, 2.0];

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
attribute vec2 aLook;
uniform float uScale;
varying float vAlpha;
varying vec3 vColor;
varying float vShape;
varying vec2 vRot;
varying float vFlip;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uScale / max(0.05, -mv.z);
  vAlpha = aAlpha;
  vColor = aColor;
  vShape = aLook.x;
  vRot = vec2(cos(aLook.y), sin(aLook.y));
  vFlip = cos(aLook.y * 1.83 + 1.0);
}`;

const FRAG = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
varying float vShape;
varying vec2 vRot;
varying float vFlip;
void main() {
  vec2 q = gl_PointCoord - vec2(0.5);
  vec2 p = vec2(vRot.x * q.x - vRot.y * q.y, vRot.y * q.x + vRot.x * q.y);
  float d = length(q);
  float a;
  vec3 col = vColor;
  if (vShape < 0.5) {
    // soft dot with a hotter heart
    a = smoothstep(0.5, 0.22, d);
    col *= 1.0 + 0.6 * smoothstep(0.2, 0.0, d);
  } else if (vShape < 1.5) {
    // paper: a rectangle tumbling about its long axis, bright on one face, darker on the other
    float w = 0.05 + 0.2 * abs(vFlip);
    a = step(abs(p.x), 0.34) * step(abs(p.y), w);
    col *= vFlip > 0.0 ? 1.0 + 0.35 * vFlip : 0.62 - 0.12 * vFlip;
    col += vec3(0.55) * smoothstep(0.9, 1.0, abs(vFlip)) * step(0.0, vFlip);
  } else if (vShape < 2.5) {
    // four-point sparkle
    float cross = 0.004 / (abs(p.x) * abs(p.y) + 0.004);
    a = clamp(cross * smoothstep(0.5, 0.1, d) + smoothstep(0.16, 0.0, d), 0.0, 1.0);
  } else if (vShape < 3.5) {
    // smoke: lumpy, very soft
    float ang = atan(p.y, p.x);
    float r = 0.42 + 0.06 * sin(ang * 3.0) + 0.03 * sin(ang * 7.0 + 1.7);
    a = smoothstep(r, r * 0.25, d) * 0.85;
    col *= 0.8 + 0.5 * smoothstep(0.1, -0.3, q.y);
  } else if (vShape < 4.5) {
    // clod: hard-edged, irregular, lit from above
    float ang = atan(p.y, p.x);
    float r = 0.33 + 0.07 * sin(ang * 3.0 + 0.6) + 0.04 * sin(ang * 5.0);
    a = smoothstep(r, r - 0.05, d);
    col *= 0.72 + 0.6 * smoothstep(0.25, -0.3, q.y);
  } else {
    // leaf: pointed oval with a midrib, flipping
    float w = (0.06 + 0.16 * abs(vFlip)) * (1.0 - pow(abs(p.x) / 0.42, 2.0));
    a = step(abs(p.x), 0.42) * smoothstep(w, w - 0.03, abs(p.y));
    col *= (vFlip > 0.0 ? 1.1 : 0.7) * (1.0 - 0.3 * smoothstep(0.025, 0.0, abs(p.y)));
  }
  a *= vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(col, a);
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
  /** x = shape, y = rotation (rad) */
  const look = new Float32Array(capacity * 2);
  const spin = new Float32Array(capacity);
  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(pos, 3);
  const colAttr = new BufferAttribute(col, 3);
  const sizeAttr = new BufferAttribute(size, 1);
  const alphaAttr = new BufferAttribute(alpha, 1);
  const lookAttr = new BufferAttribute(look, 2);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aColor', colAttr);
  geo.setAttribute('aSize', sizeAttr);
  geo.setAttribute('aAlpha', alphaAttr);
  geo.setAttribute('aLook', lookAttr);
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
  const looks = new Map<string, ParticleShape>();
  const colorOf = (css: string): Color => {
    let c = parsed.get(css);
    if (!c) {
      c = new Color(css);
      parsed.set(css, c);
      const key = css.toLowerCase();
      looks.set(css, PALETTE_LOOK[key] ?? (additive && GLITTER[key] ? SHAPE_STAR : SHAPE_SOFT));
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
    const c = colorOf(p.color);
    const shape = p.shape ?? looks.get(p.color) ?? SHAPE_SOFT;
    baseSize[i] = p.size * (SHAPE_SIZE[shape] ?? 1);
    look[i * 2] = shape;
    look[i * 2 + 1] = Math.random() * 6.283;
    // paper, clods and leaves tumble; stars turn slowly; dots and smoke barely
    spin[i] = p.spin ?? (Math.random() - 0.5) * (shape === SHAPE_SOFT ? 0 : shape === SHAPE_SMOKE ? 1.2 : shape === SHAPE_STAR ? 3 : 16);
    baseAlpha[i] = p.alpha ?? 1;
    grav[i] = p.gravity ?? 0;
    drag[i] = p.drag ?? 0;
    grow[i] = p.grow ?? 1;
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
      if (look[i * 2] === SHAPE_CONFETTI || look[i * 2] === SHAPE_LEAF) {
        // paper and leaves do not drop like stones: they reach a slow terminal fall and side-slip as they flip
        if ((vel[i * 3 + 1] ?? 0) < -1.1) vel[i * 3 + 1] = -1.1;
        const r = look[i * 2 + 1] ?? 0;
        vel[i * 3] = (vel[i * 3] ?? 0) + Math.cos(r * 0.6) * 1.6 * dt;
        vel[i * 3 + 2] = (vel[i * 3 + 2] ?? 0) + Math.sin(r * 0.45) * 1.6 * dt;
      }
      pos[i * 3] = (pos[i * 3] ?? 0) + (vel[i * 3] ?? 0) * dt;
      pos[i * 3 + 1] = (pos[i * 3 + 1] ?? 0) + (vel[i * 3 + 1] ?? 0) * dt;
      pos[i * 3 + 2] = (pos[i * 3 + 2] ?? 0) + (vel[i * 3 + 2] ?? 0) * dt;
      const t = 1 - Math.max(0, nl) / (maxLife[i] || 1);
      // fade in quickly, out smoothly
      const fade = Math.min(1, t * 8) * (1 - t * t);
      alpha[i] = (baseAlpha[i] ?? 1) * fade;
      size[i] = (baseSize[i] ?? 0) * (1 + ((grow[i] ?? 1) - 1) * t);
      look[i * 2 + 1] = (look[i * 2 + 1] ?? 0) + (spin[i] ?? 0) * dt;
    }
    points.visible = count > 0;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
    lookAttr.needsUpdate = true;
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
