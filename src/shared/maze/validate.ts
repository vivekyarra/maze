// Server-side validation helpers (also usable by tests / client for sanity checks).
import {
  RUN_SPEED,
  TEACHING_TRAPS,
  TRAP_TYPES,
  isMeaningfulDisguise,
  type TrapType,
} from '../rules';
import { shortestRoute, type QualityMaze } from './quality';
import { DX, DY, isOpen, type Cell, type Dir, type Trap } from './types';
import { Rng } from './rng';

export type PathMaze = {
  size: number;
  open: number[];
  start: Cell;
  exit: Cell;
  traps: readonly { id: number; x: number; y: number }[];
};

export type PathCheck = {
  ok: boolean;
  reason?: string;
  trapIdsOnPath: number[];
};

const DIRS: readonly Dir[] = [0, 1, 2, 3];

const fail = (reason: string): PathCheck => ({
  ok: false,
  reason,
  trapIdsOnPath: [],
});

/**
 * A path is the list of cells visited, start..exit. It must start on the start cell, end on the exit
 * cell, and every consecutive pair must be 4-adjacent with an open side between them.
 */
export const validatePath = (
  maze: PathMaze,
  path: readonly Cell[]
): PathCheck => {
  const first = path[0];
  const last = path[path.length - 1];
  if (first === undefined || last === undefined) return fail('Empty path');
  if (first.x !== maze.start.x || first.y !== maze.start.y)
    return fail('Path does not start at the entrance');
  if (last.x !== maze.exit.x || last.y !== maze.exit.y)
    return fail('Path does not end at the exit');

  const trapAt = new Map<number, number>();
  for (const t of maze.traps) trapAt.set(t.y * maze.size + t.x, t.id);
  const seen = new Set<number>();
  const trapIds: number[] = [];

  for (let i = 0; i < path.length; i++) {
    const c = path[i];
    if (c === undefined) return fail('Bad path');
    if (!Number.isInteger(c.x) || !Number.isInteger(c.y))
      return fail('Non-integer cell');
    if (c.x < 0 || c.y < 0 || c.x >= maze.size || c.y >= maze.size)
      return fail('Cell out of bounds');
    if (i > 0) {
      const p = path[i - 1];
      if (p === undefined) return fail('Bad path');
      const dir = DIRS.find(
        (d) => p.x + (DX[d] ?? 0) === c.x && p.y + (DY[d] ?? 0) === c.y
      );
      if (dir === undefined)
        return fail('Path steps must be between adjacent cells');
      if (!isOpen(maze, p, dir)) return fail('Path goes through a wall');
    }
    const trapId = trapAt.get(c.y * maze.size + c.x);
    if (trapId !== undefined && !seen.has(trapId)) {
      seen.add(trapId);
      trapIds.push(trapId);
    }
  }
  return { ok: true, trapIdsOnPath: trapIds };
};

/** Allowed measurement slack (clients may be marginally faster than nominal run speed). */
const SLACK = 0.85;

/**
 * Fastest physically possible time (ms) to walk `steps` cells (= path.length - 1) at RUN_SPEED,
 * with ~15% slack.
 */
export const minPossibleMs = (steps: number): number =>
  Math.floor((Math.max(0, steps) / RUN_SPEED) * 1000 * SLACK);

/**
 * The house spirit's claim for a trap: 50% truthful (seeded by seed + trap id). A lie is always a
 * meaningful lie (it flips the required action).
 */
/** Ids of the first `TEACHING_TRAPS` traps along the shortest route, in walking order. */
export const teachingTrapIds = (maze: QualityMaze): Set<number> => {
  const route = shortestRoute(maze);
  const at = new Map(route.map((c, i) => [c, i]));
  const onRoute = maze.traps
    .filter((t) => at.has(t.y * maze.size + t.x))
    .sort(
      (a, b) =>
        (at.get(a.y * maze.size + a.x) ?? 0) -
        (at.get(b.y * maze.size + b.x) ?? 0)
    );
  return new Set(onRoute.slice(0, TEACHING_TRAPS).map((t) => t.id));
};

/**
 * The house spirit's claim when a trap has no real whispers. It tells the truth on the teaching traps
 * and on a disguised trap (so the one trap whose look lies is where trusting a ghost pays off); on the
 * other traps it is seeded 50/50 truth or a meaningful lie.
 */
export const houseClaim = (
  seed: string,
  maze: QualityMaze,
  trap: Trap
): TrapType => {
  if (trap.looks !== trap.real || teachingTrapIds(maze).has(trap.id))
    return trap.real;
  const rng = new Rng(`${seed}|house|${trap.id}`);
  if (rng.chance(0.5)) return trap.real;
  const lies = TRAP_TYPES.filter((t) => isMeaningfulDisguise(trap.real, t));
  return rng.pick(lies);
};

/** BFS step distances (through open sides) from `from` to every cell; -1 = unreachable. */
export const distancesFrom = (maze: PathMaze, from: Cell): number[] => {
  const dist = new Array<number>(maze.size * maze.size).fill(-1);
  dist[from.y * maze.size + from.x] = 0;
  const queue: Cell[] = [from];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    if (cur === undefined) break;
    const here = dist[cur.y * maze.size + cur.x] ?? 0;
    for (const d of DIRS) {
      if (!isOpen(maze, cur, d)) continue;
      const next = { x: cur.x + (DX[d] ?? 0), y: cur.y + (DY[d] ?? 0) };
      const i = next.y * maze.size + next.x;
      if (
        next.x < 0 ||
        next.y < 0 ||
        next.x >= maze.size ||
        next.y >= maze.size
      )
        continue;
      if ((dist[i] ?? -1) !== -1) continue;
      dist[i] = here + 1;
      queue.push(next);
    }
  }
  return dist;
};
