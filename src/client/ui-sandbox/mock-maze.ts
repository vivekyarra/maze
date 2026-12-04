// Deterministic toy maze for the UI sandbox (not the real generator).
import type { Dir, MazeFull, Trap } from '../../shared/maze/types';
import type { TrapType } from '../../shared/rules';

const rng = (seed: number) => (): number => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

const DIRS: readonly Dir[] = [0, 1, 2, 3];
const DXS = [0, 1, 0, -1];
const DYS = [-1, 0, 1, 0];

export const mockMaze = (size = 13, seed = 7): MazeFull => {
  const r = rng(seed);
  const open: number[] = new Array<number>(size * size).fill(0);
  const seen = new Set<number>([0]);
  const stack: [number, number][] = [[0, 0]];
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (!top) break;
    const [x, y] = top;
    const opts = DIRS.filter((d) => {
      const nx = x + (DXS[d] ?? 0);
      const ny = y + (DYS[d] ?? 0);
      return nx >= 0 && ny >= 0 && nx < size && ny < size && !seen.has(ny * size + nx);
    });
    if (!opts.length) {
      stack.pop();
      continue;
    }
    const d = opts[Math.floor(r() * opts.length)] ?? 0;
    const nx = x + (DXS[d] ?? 0);
    const ny = y + (DYS[d] ?? 0);
    open[y * size + x] = (open[y * size + x] ?? 0) | (1 << d);
    open[ny * size + nx] = (open[ny * size + nx] ?? 0) | (1 << ((d + 2) % 4));
    seen.add(ny * size + nx);
    stack.push([nx, ny]);
  }
  const traps: Trap[] = [];
  const looksFor: TrapType[] = ['fire', 'thorns', 'hole', 'thorns', 'fire', 'hole', 'thorns', 'fire', 'thorns', 'hole', 'fire', 'thorns'];
  let id = 0;
  for (let i = 5; i < size * size && traps.length < 12; i += 13) {
    const looks = looksFor[traps.length] ?? 'fire';
    const disguised = traps.length % 2 === 1;
    const real: TrapType = disguised ? (looks === 'thorns' ? 'fire' : 'thorns') : looks;
    traps.push({ id: id++, x: i % size, y: Math.floor(i / size), looks, real });
  }
  return {
    id: 'mock-maze',
    name: 'The Crooked Mile',
    size,
    open,
    start: { x: 0, y: 0 },
    startDir: 2,
    entranceDir: 0,
    exit: { x: size - 1, y: size - 1 },
    exitDir: 2,
    traps,
    theme: 'concrete-garden',
    day: '2026-12-09',
    createdAt: 0,
  };
};
