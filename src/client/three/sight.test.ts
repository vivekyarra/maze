// The grass occlusion flood must never hide a cell the camera can really see: brute-force sight
// lines through random mazes (walls and posts as solid boxes) against visibleCells.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Dir } from '../../shared/maze/types';
import { CELL, WALL_T } from './constants';
import { visibleCells } from './sight';

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

const rng = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 4294967296);
};

/** Random open masks (symmetric), denser or sparser than a real maze. */
const randomMaze = (n: number, r: () => number, pOpen: number): number[] => {
  const m = new Array<number>(n * n).fill(0);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      for (const d of [1, 2]) {
        const nx = x + (DX[d] ?? 0);
        const ny = y + (DY[d] ?? 0);
        if (nx >= n || ny >= n || r() > pOpen) continue;
        m[y * n + x] = (m[y * n + x] ?? 0) | (1 << d);
        m[ny * n + nx] = (m[ny * n + nx] ?? 0) | (1 << ((d + 2) % 4));
      }
    }
  }
  return m;
};

type Box = { x0: number; x1: number; z0: number; z1: number };

/** Every slab of a closed boundary and every post touching one, as world-space boxes. */
const solids = (n: number, open: (x: number, y: number, d: number) => boolean): Box[] => {
  const boxes: Box[] = [];
  const t = WALL_T / 2;
  const h = CELL / 2;
  const hClosed = (x: number, y: number): boolean => x >= 0 && x < n && y >= 0 && y <= n && (y === 0 || y === n || !open(x, y, 0));
  const vClosed = (x: number, y: number): boolean => y >= 0 && y < n && x >= 0 && x <= n && (x === 0 || x === n || !open(x, y, 3));
  for (let y = 0; y <= n; y++) for (let x = 0; x < n; x++) if (hClosed(x, y)) boxes.push({ x0: x * CELL - h, x1: x * CELL + h, z0: (y - 0.5) * CELL - t, z1: (y - 0.5) * CELL + t });
  for (let x = 0; x <= n; x++) for (let y = 0; y < n; y++) if (vClosed(x, y)) boxes.push({ x0: (x - 0.5) * CELL - t, x1: (x - 0.5) * CELL + t, z0: y * CELL - h, z1: y * CELL + h });
  const p = (WALL_T + 0.04) / 2;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      if (!(hClosed(i - 1, j) || hClosed(i, j) || vClosed(i, j - 1) || vClosed(i, j))) continue;
      boxes.push({ x0: (i - 0.5) * CELL - p, x1: (i - 0.5) * CELL + p, z0: (j - 0.5) * CELL - p, z1: (j - 0.5) * CELL + p });
    }
  }
  return boxes;
};

const blocked = (boxes: readonly Box[], ax: number, az: number, bx: number, bz: number): boolean => {
  const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.01);
  for (let s = 0; s <= steps; s++) {
    const x = ax + ((bx - ax) * s) / steps;
    const z = az + ((bz - az) * s) / steps;
    for (const b of boxes) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return true;
  }
  return false;
};

describe('visibleCells', () => {
  it('never hides a cell that a clear sight line reaches', () => {
    const r = rng(7);
    let checked = 0;
    for (let trial = 0; trial < 24; trial++) {
      const n = 6 + (trial % 4);
      const mask = randomMaze(n, r, 0.35 + (trial % 3) * 0.2);
      const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < n && y < n;
      const open = (x: number, y: number, d: number): boolean => inside(x, y) && inside(x + (DX[d] ?? 0), y + (DY[d] ?? 0)) && ((mask[y * n + x] ?? 0) & (1 << d)) !== 0;
      const boxes = solids(n, open);
      const out = new Uint8Array(n * n);
      for (let k = 0; k < 30; k++) {
        // anywhere over the maze, wall bands and doorways included (the camera clips into walls)
        const px = (r() * n - 0.5) * CELL;
        const pz = (r() * n - 0.5) * CELL;
        if (boxes.some((b) => px > b.x0 && px < b.x1 && pz > b.z0 && pz < b.z1)) continue;
        assert.ok(visibleCells({ size: n, inside }, px, pz, (x, y, d: Dir) => open(x, y, d), out));
        for (let q = 0; q < 60; q++) {
          const cx = Math.floor(r() * n);
          const cy = Math.floor(r() * n);
          if (out[cy * n + cx]) continue;
          const qx = (cx + (r() - 0.5)) * CELL;
          const qz = (cy + (r() - 0.5)) * CELL;
          checked++;
          assert.ok(blocked(boxes, px, pz, qx, qz), `cell ${cx},${cy} hidden but seen from ${px.toFixed(2)},${pz.toFixed(2)} (trial ${trial})`);
        }
      }
    }
    assert.ok(checked > 1000, `only ${checked} hidden samples checked`);
  });

  it('hides what is round a corner and keeps a straight corridor', () => {
    // 3x3: a corridor down column 0, turning east along the bottom row; the rest walled off
    const n = 3;
    const mask = [4, 0, 0, 5, 0, 0, 3, 10, 8];
    const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < n && y < n;
    const open = (x: number, y: number, d: number): boolean => inside(x, y) && inside(x + (DX[d] ?? 0), y + (DY[d] ?? 0)) && ((mask[y * n + x] ?? 0) & (1 << d)) !== 0;
    const out = new Uint8Array(n * n);
    assert.ok(visibleCells({ size: n, inside }, 0, 0, (x, y, d: Dir) => open(x, y, d), out));
    assert.equal(out[0 * n + 0], 1);
    assert.equal(out[1 * n + 0], 1);
    assert.equal(out[2 * n + 0], 1);
    assert.equal(out[2 * n + 2], 0, 'far end of the bottom row is round the corner');
    assert.equal(out[0 * n + 1], 0, 'walled-off cell');
    // off the maze entirely: no answer
    assert.equal(visibleCells({ size: n, inside }, -10, -10, () => true, out), false);
  });
});
