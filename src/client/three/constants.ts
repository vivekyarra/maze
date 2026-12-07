// World-space constants shared by the 3D modules.
import type { Dir } from '../../shared/maze/types';

/** World units per grid cell. Cell (x, y) is centred at (x * CELL, 0, y * CELL). */
export const CELL = 3.0;
/** Wall thickness / height (walls are taller than the camera so you only see the corridor ahead). */
export const WALL_T = 0.46;
export const WALL_H = 5.0;
/**
 * Trap / prop scale relative to the corridor the props were first modelled for (2.24 units wall to
 * wall): halfway between 1 and the full width ratio, so traps grow with the corridor without
 * looking inflated.
 */
export const PROP_K = 1 + ((CELL - WALL_T) / 2.24 - 1) * 0.5;
/** A straight with this many open cells ahead of a running Pebble gets the full long-sight camera. */
export const RUN_SIGHT_CELLS = 8;
/** Height at which bubbles float above traps. */
export const BUBBLE_Y = 2.15;

export const DIRS: readonly Dir[] = [0, 1, 2, 3];
/** Normalises any integer to a Dir without type casts. */
export const dirOf = (n: number): Dir => DIRS[((n % 4) + 4) % 4] ?? 0;

/** World-space unit vector (x, z) for a grid direction. */
export const DIR_X: readonly number[] = [0, 1, 0, -1];
export const DIR_Z: readonly number[] = [-1, 0, 1, 0];
export const dirX = (d: Dir): number => DIR_X[d] ?? 0;
export const dirZ = (d: Dir): number => DIR_Z[d] ?? 0;

/**
 * Yaw (rotation.y) of an object whose local forward is -Z when facing direction d.
 * forward = (-sin(yaw), -cos(yaw)).
 */
export const yawOfDir = (d: Dir): number => (-d * Math.PI) / 2;
export const yawOfVec = (x: number, z: number): number => Math.atan2(-x, -z);

/** Wrap an angle to [-PI, PI]. */
export const wrapAngle = (a: number): number => {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
};

/** Frame-rate independent exponential smoothing factor. */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeInOut = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
export const easeOutBack = (t: number): number => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** Small deterministic PRNG for procedural decoration (mulberry32). */
export const makeRng = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const hashString = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};
