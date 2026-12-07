// Which maze cells can the camera possibly see? 2D portal flood from the camera point: a cell is
// visible when some straight line from the camera reaches it through open doorways only. The walls
// are taller than the camera, so nothing behind a wall can show. Conservative by construction: every
// doorway is taken a little wider than the real gap between the posts, and every cell the camera
// stands in (or next to) counts as fully seen. Used to skip grass blocks hidden behind walls.
import type { Dir } from '../../shared/maze/types';
import { CELL, dirOf, dirX, dirZ } from './constants';

export type SightGrid = {
  size: number;
  inside: (x: number, y: number) => boolean;
};

/** A post (0.5 square) narrows a doorway end by 0.25: the flood takes 0.2. */
const POST_IN = 0.2;
/** A doorway end with no post (an open lattice point) is taken a touch wider than it is. */
const OPEN_OUT = 0.05;
/** A camera this close to a cell (wall band, doorway) counts as standing in it. */
const START_PAD = 0.3;
/** Flood budget per maze cell: beyond it the answer is "everything" (never expected in a real maze). */
const BUDGET_PER_CELL = 50;

/**
 * Fills `out` (size * size, 1 = maybe visible) for a camera at world (px, pz). `see(x, y, d)` says
 * whether sight passes from cell (x, y) towards d (an open doorway, or a slab being looked through).
 * Returns false when the camera is not over the maze: the caller must treat every cell as visible.
 */
export const visibleCells = (
  g: SightGrid,
  px: number,
  pz: number,
  see: (x: number, y: number, d: Dir) => boolean,
  out: Uint8Array,
): boolean => {
  const n = g.size;
  out.fill(0);
  let budget = BUDGET_PER_CELL * n * n;
  let starts = 0;
  const h = CELL / 2;

  // a post stands on a lattice point wherever a wall meets it (a slab being looked through keeps its posts,
  // but the flood sees it as open here: that only ever widens a doorway)
  const closedH = (x: number, y: number): boolean => x >= 0 && x < n && (y === 0 || y === n || (y > 0 && y < n && !see(x, y, 0)));
  const closedV = (x: number, y: number): boolean => y >= 0 && y < n && (x === 0 || x === n || (x > 0 && x < n && !see(x, y, 3)));
  /** How far along a doorway half (from its centre) sight can pass at the end at world (wx, wz). */
  const reach = (wx: number, wz: number): number => {
    const i = Math.round(wx / CELL + 0.5);
    const j = Math.round(wz / CELL + 0.5);
    const post = closedH(i - 1, j) || closedH(i, j) || closedV(i, j - 1) || closedV(i, j);
    return post ? h - POST_IN : h + OPEN_OUT;
  };

  /** Sight from (x, y) leaves through side d: wedge from the camera to the doorway, clockwise bound first. */
  const door = (x: number, y: number, d: Dir): [number, number, number, number] | null => {
    const ox = dirX(d);
    const oz = dirZ(d);
    const cx = x * CELL + ox * h;
    const cz = y * CELL + oz * h;
    // the camera must be strictly on this cell's side of the doorway line
    if ((px - cx) * ox + (pz - cz) * oz > -0.01) return null;
    const ra = reach(cx - oz * h, cz + ox * h);
    const rb = reach(cx + oz * h, cz - ox * h);
    const ax = cx - oz * ra - px;
    const az = cz + ox * ra - pz;
    const bx = cx + oz * rb - px;
    const bz = cz - ox * rb - pz;
    return ax * bz - az * bx >= 0 ? [ax, az, bx, bz] : [bx, bz, ax, az];
  };

  const flood = (x: number, y: number, from: number, rx: number, rz: number, lx: number, lz: number, depth: number): boolean => {
    out[y * n + x] = 1;
    if (--budget <= 0) return false;
    if (depth > 2 * n + 2) return true;
    for (let k = 0; k < 4; k++) {
      if (k === from) continue;
      const d = dirOf(k);
      const nx = x + dirX(d);
      const ny = y + dirZ(d);
      if (!g.inside(nx, ny) || !see(x, y, d)) continue;
      const w = door(x, y, d);
      if (!w) continue;
      const [ax, az, bx, bz] = w;
      // narrow the wedge: the more counter-clockwise of the right bounds, the more clockwise of the left
      const [nrx, nrz] = rx * az - rz * ax > 0 ? [ax, az] : [rx, rz];
      const [nlx, nlz] = bx * lz - bz * lx > 0 ? [bx, bz] : [lx, lz];
      // (a hair of tolerance: a ray grazing a doorway corner counts as passing)
      if (nrx * nlz - nrz * nlx < -1e-6 * Math.hypot(nrx, nrz) * Math.hypot(nlx, nlz)) continue;
      if (!flood(nx, ny, (k + 2) % 4, nrx, nrz, nlx, nlz, depth + 1)) return false;
    }
    return true;
  };

  const gx = px / CELL;
  const gz = pz / CELL;
  const pad = 0.5 + START_PAD / CELL;
  for (let y = Math.floor(gz - pad); y <= Math.ceil(gz + pad); y++) {
    for (let x = Math.floor(gx - pad); x <= Math.ceil(gx + pad); x++) {
      if (!g.inside(x, y) || Math.abs(gx - x) > pad || Math.abs(gz - y) > pad) continue;
      starts++;
      out[y * n + x] = 1;
      for (let k = 0; k < 4; k++) {
        const d = dirOf(k);
        const nx = x + dirX(d);
        const ny = y + dirZ(d);
        if (!g.inside(nx, ny) || !see(x, y, d)) continue;
        const w = door(x, y, d);
        if (!w) continue;
        if (!flood(nx, ny, (k + 2) % 4, w[0], w[1], w[2], w[3], 1)) return false;
      }
    }
  }
  return starts > 0;
};
