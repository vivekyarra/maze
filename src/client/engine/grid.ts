// Grid queries used by movement, camera collision and line-of-sight.
import type { Dir } from '../../shared/maze/types';
import { CELL, WALL_T, dirOf } from '../three/constants';

export type Grid = {
  size: number;
  /** True if you can walk from (x, y) towards d (bounds-checked: the outer boundary is always closed). */
  open: (x: number, y: number, d: Dir) => boolean;
  inside: (x: number, y: number) => boolean;
  /** Number of open sides. */
  degree: (x: number, y: number) => number;
  /** True if a world-space point (x, z) is at least `margin` away from any wall/post. */
  pointFree: (px: number, pz: number, margin: number) => boolean;
  /** Grid line of sight between two world points (walls block). */
  lineOfSight: (ax: number, az: number, bx: number, bz: number) => boolean;
};

const DXS = [0, 1, 0, -1];
const DYS = [-1, 0, 1, 0];

export const createGrid = (size: number, openMask: readonly number[]): Grid => {
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < size && y < size;
  const open = (x: number, y: number, d: Dir): boolean => {
    if (!inside(x, y)) return false;
    const nx = x + (DXS[d] ?? 0);
    const ny = y + (DYS[d] ?? 0);
    if (!inside(nx, ny)) return false;
    return ((openMask[y * size + x] ?? 0) & (1 << d)) !== 0;
  };
  const degree = (x: number, y: number): number => {
    let n = 0;
    for (let d = 0; d < 4; d++) if (open(x, y, dirOf(d))) n++;
    return n;
  };
  const half = WALL_T / 2;
  const pointFree = (px: number, pz: number, margin: number): boolean => {
    const gx = px / CELL + 0.5;
    const gy = pz / CELL + 0.5;
    const x = Math.floor(gx);
    const y = Math.floor(gy);
    if (!inside(x, y)) return false;
    const u = (gx - x) * CELL; // 0..CELL from west edge
    const v = (gy - y) * CELL; // 0..CELL from north edge
    const lim = half + margin;
    const nearW = u < lim;
    const nearE = u > CELL - lim;
    const nearN = v < lim;
    const nearS = v > CELL - lim;
    if (nearW && !open(x, y, 3)) return false;
    if (nearE && !open(x, y, 1)) return false;
    if (nearN && !open(x, y, 0)) return false;
    if (nearS && !open(x, y, 2)) return false;
    // corner posts
    if ((nearW || nearE) && (nearN || nearS)) return false;
    return true;
  };
  const lineOfSight = (ax: number, az: number, bx: number, bz: number): boolean => {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(len / 0.15));
    let pcx = Math.floor(ax / CELL + 0.5);
    let pcy = Math.floor(az / CELL + 0.5);
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      const cx = Math.floor((ax + dx * f) / CELL + 0.5);
      const cy = Math.floor((az + dz * f) / CELL + 0.5);
      if (cx !== pcx || cy !== pcy) {
        // moved into a new cell: each axis change must pass an open edge
        if (cx !== pcx) {
          const d: Dir = cx > pcx ? 1 : 3;
          if (!open(pcx, pcy, d)) return false;
          pcx = cx;
        }
        if (cy !== pcy) {
          const d: Dir = cy > pcy ? 2 : 0;
          if (!open(pcx, pcy, d)) return false;
          pcy = cy;
        }
      }
    }
    return true;
  };
  return { size, open, inside, degree, pointFree, lineOfSight };
};
