import type { TrapType } from '../rules';

/**
 * Directions. Grid y grows "south". In 3D: x -> +X, y -> +Z, so N is -Z.
 * Open-side bitmask per cell uses (1 << dir).
 */
export type Dir = 0 | 1 | 2 | 3; // 0=N, 1=E, 2=S, 3=W
export const DX: readonly number[] = [0, 1, 0, -1];
export const DY: readonly number[] = [-1, 0, 1, 0];
export const opposite = (d: Dir): Dir => ((d + 2) % 4) as Dir;
export const turnLeft = (d: Dir): Dir => ((d + 3) % 4) as Dir;
export const turnRight = (d: Dir): Dir => ((d + 1) % 4) as Dir;

export type Cell = { x: number; y: number };

/** Full trap, server only. */
export type Trap = {
  id: number;
  x: number;
  y: number;
  looks: TrapType;
  real: TrapType;
};
/** What a runner client may know about a trap. */
export type RunnerTrap = { id: number; x: number; y: number; looks: TrapType };

export type ThemeId = 'concrete-garden';

/** Full maze including secret true trap types. Never send to a runner. */
export type MazeFull = {
  id: string;
  name: string;
  size: number;
  /** size*size entries, index = y*size + x, value = open-side bitmask (1<<Dir). */
  open: number[];
  start: Cell;
  /** Direction the player faces at the start. */
  startDir: Dir;
  /** Side of the start cell where the entrance arch is drawn (outer wall). */
  entranceDir: Dir;
  exit: Cell;
  /** Side of the exit cell where the glowing exit arch is (outer wall). */
  exitDir: Dir;
  traps: Trap[];
  theme: ThemeId;
  /** YYYY-MM-DD for daily mazes, undefined for demo mazes. */
  day?: string;
  createdAt: number;
};

export type RunnerMaze = Omit<MazeFull, 'traps'> & { traps: RunnerTrap[] };

export const toRunnerMaze = (m: MazeFull): RunnerMaze => ({
  ...m,
  traps: m.traps.map(({ id, x, y, looks }) => ({ id, x, y, looks })),
});

export const isOpen = (
  m: { size: number; open: number[] },
  c: Cell,
  d: Dir
): boolean => ((m.open[c.y * m.size + c.x] ?? 0) & (1 << d)) !== 0;
