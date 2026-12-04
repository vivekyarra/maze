// Maze quality metrics + the gate every generated daily maze must pass ("every daily maze must be a good
// one"). Pure and deterministic; used by the generator (retry loop), tests and the stats tooling.
import { GRID_SIZE, MAX_TRAPS, MIN_TRAPS } from '../rules';
import { DX, DY, type Dir } from './types';

/** The structural subset of a maze the analysis needs (MazeFull and RunnerMaze both fit). */
export type QualityMaze = {
  size: number;
  open: readonly number[];
  start: { x: number; y: number };
  /** Facing at the entrance (optional: layouts without it skip the opening-corridor rule). */
  startDir?: Dir;
  exit: { x: number; y: number };
  traps: readonly { id: number; x: number; y: number }[];
};

export type MazeMetrics = {
  /** Steps on the shortest start -> exit route. */
  pathLength: number;
  /** Direction changes along that route. */
  pathTurns: number;
  /** Cells with exactly one opening. */
  deadEnds: number;
  trapCount: number;
  /** Traps on (some) shortest route. */
  trapsOnPath: number;
  /** Path index of each on-path trap, ascending. */
  pathTrapIndices: number[];
  /** Path index of the first on-path trap (-1 if none). */
  firstTrapIndex: number;
  /** Smallest path-step gap between consecutive on-path traps (Infinity with < 2). */
  minTrapGap: number;
  /** Largest gap between consecutive on-path traps, also counting last trap -> exit. */
  maxTrapGap: number;
  /** Smallest walking distance between any two traps (Infinity with < 2). */
  minTrapDistance: number;
  /** Smallest BFS distance from the start to any trap. */
  minStartDistance: number;
  /** Traps with >= 1 straight same-axis approach cell on both sides (the action window is straight). */
  trapsStraight1: number;
  /** Traps with >= 2 straight same-axis approach cells on both sides. */
  trapsStraight2: number;
  /** Traps not sitting in a straight corridor cell (must be 0). */
  trapsNotInCorridor: number;
  /**
   * Cells you can walk in a straight line from the entrance in `startDir` before a wall (the first
   * thing a player sees is this corridor). Infinity when the maze carries no `startDir`.
   */
  startRun: number;
  /**
   * Route index of the cell where the shortest route first changes direction (= pathLength when it
   * never turns). Everything up to and including this cell is the opening straight run.
   */
  firstTurnIndex: number;
  /** Steps from that first turn to the first on-path trap (firstTrapIndex - firstTurnIndex). */
  firstTrapAfterTurn: number;
  /**
   * Traps inside the opening corridor: any cell in a straight line from the entrance (every open
   * direction, all the way to the wall). Must be 0: no trap is met or seen before the first turn.
   */
  openingTraps: number;
};

export type QualityLimits = {
  minTraps: number;
  maxTraps: number;
  minPathLength: number;
  maxPathLength: number;
  /** Share of traps that must sit on the shortest route. */
  minOnPathShare: number;
  minFirstTrapIndex: number;
  maxFirstTrapIndex: number;
  /** The first on-path trap comes at most this many steps after the route's first turn. */
  maxFirstTrapAfterTurn: number;
  /** Consecutive on-path traps must be at least this many steps apart. */
  minTrapGap: number;
  maxTrapGap: number;
  /** Walking distance between any two traps. */
  minTrapDistance: number;
  /** No trap in the first cells. */
  minStartDistance: number;
  /** The opening corridor (straight run from the entrance in `startDir`) is at least this long. */
  minStartRun: number;
};

export type MazeQuality = {
  ok: boolean;
  /** Human-readable reasons the gate failed (empty when ok). */
  issues: string[];
  /** Lower is better; 0 = ideal. Used to pick the best candidate when none passes. */
  penalty: number;
  metrics: MazeMetrics;
};

const DIRS: readonly Dir[] = [0, 1, 2, 3];
const NS = (1 << 0) | (1 << 2);
const EW = (1 << 1) | (1 << 3);

/**
 * Tuned for the daily GRID_SIZE maze: one first-timer attempt ~60-90 s walking at 2.2 cells/s, i.e. a
 * route of ~30-50 steps plus a wrong turn or two and a short stop at each trap.
 */
const DAILY = {
  minPathLength: 28,
  maxPathLength: 56,
  minFirstTrapIndex: 4,
  // Absolute cap; the binding rule is "after the first turn, within maxFirstTrapAfterTurn steps".
  maxFirstTrapIndex: 12,
  maxFirstTrapAfterTurn: 6,
  maxTrapGap: 12,
} as const;

/** Limits for a maze of `size` (daily-size values are the tuned ones; other sizes scale by area). */
export const qualityLimits = (size: number = GRID_SIZE): QualityLimits => {
  const area = (size * size) / (GRID_SIZE * GRID_SIZE);
  const side = size / GRID_SIZE;
  const even = (n: number): number => Math.max(2, 2 * Math.round(n / 2));
  return {
    minTraps: size === GRID_SIZE ? MIN_TRAPS : even(MIN_TRAPS * area),
    maxTraps: size === GRID_SIZE ? MAX_TRAPS : even(MAX_TRAPS * area),
    minPathLength: Math.max(
      2 * (size - 1),
      Math.round(DAILY.minPathLength * area)
    ),
    maxPathLength:
      Math.round(DAILY.maxPathLength * area) + (size === GRID_SIZE ? 0 : 10),
    minOnPathShare: 0.7,
    minFirstTrapIndex: DAILY.minFirstTrapIndex,
    maxFirstTrapIndex: Math.max(6, Math.round(DAILY.maxFirstTrapIndex * side)),
    maxFirstTrapAfterTurn: DAILY.maxFirstTrapAfterTurn,
    minTrapGap: 3,
    maxTrapGap: Math.max(8, Math.round(DAILY.maxTrapGap * side)),
    minTrapDistance: 3,
    minStartDistance: 3,
    minStartRun: Math.min(3, size - 1),
  };
};

const idxOf = (size: number, x: number, y: number): number => y * size + x;

const bfsFrom = (
  m: QualityMaze,
  from: number
): { dist: number[]; prev: number[] } => {
  const n = m.size * m.size;
  const dist = new Array<number>(n).fill(-1);
  const prev = new Array<number>(n).fill(-1);
  dist[from] = 0;
  const queue: number[] = [from];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    if (cur === undefined) break;
    const x = cur % m.size;
    const y = Math.floor(cur / m.size);
    const mask = m.open[cur] ?? 0;
    for (const d of DIRS) {
      if ((mask & (1 << d)) === 0) continue;
      const nx = x + (DX[d] ?? 0);
      const ny = y + (DY[d] ?? 0);
      if (nx < 0 || ny < 0 || nx >= m.size || ny >= m.size) continue;
      const next = idxOf(m.size, nx, ny);
      if ((dist[next] ?? -1) !== -1) continue;
      dist[next] = (dist[cur] ?? 0) + 1;
      prev[next] = cur;
      queue.push(next);
    }
  }
  return { dist, prev };
};

/** The axis of a straight corridor cell, or null for corners / junctions / dead ends. */
export const corridorMask = (mask: number): number | null =>
  mask === NS || mask === EW ? mask : null;

/**
 * Straight approach cells on each side of corridor cell `i` (capped at `cap`): consecutive neighbours
 * along the corridor axis whose open mask equals the cell's own (no side openings, so the approach is
 * a straight line whichever way the player comes from). Returns [0, 0] for non-corridor cells.
 */
export const straightApproach = (
  m: { size: number; open: readonly number[] },
  i: number,
  cap = 2
): [number, number] => {
  const mask = corridorMask(m.open[i] ?? 0);
  if (mask === null) return [0, 0];
  const dirs: [Dir, Dir] = mask === NS ? [0, 2] : [1, 3];
  const run = (d: Dir): number => {
    let x = i % m.size;
    let y = Math.floor(i / m.size);
    let n = 0;
    while (n < cap) {
      x += DX[d] ?? 0;
      y += DY[d] ?? 0;
      if (x < 0 || y < 0 || x >= m.size || y >= m.size) break;
      if ((m.open[idxOf(m.size, x, y)] ?? 0) !== mask) break;
      n++;
    }
    return n;
  };
  return [run(dirs[0]), run(dirs[1])];
};

/** Open cells in a straight line from (x, y) towards `d` before the first wall. */
export const straightRun = (
  m: { size: number; open: readonly number[] },
  x: number,
  y: number,
  d: Dir
): number => {
  let n = 0;
  let cx = x;
  let cy = y;
  while (
    n < m.size &&
    ((m.open[idxOf(m.size, cx, cy)] ?? 0) & (1 << d)) !== 0
  ) {
    cx += DX[d] ?? 0;
    cy += DY[d] ?? 0;
    if (cx < 0 || cy < 0 || cx >= m.size || cy >= m.size) break;
    n++;
  }
  return n;
};

/**
 * The opening corridor: the entrance cell plus every cell in a straight line from it (each open
 * direction, up to the first wall). It contains the route's whole opening straight run including the
 * cell of its first turn, and everything a player can see or reach before turning. Always trap-free.
 */
export const openingCells = (m: {
  size: number;
  open: readonly number[];
  start: { x: number; y: number };
}): Set<number> => {
  const cells = new Set<number>([idxOf(m.size, m.start.x, m.start.y)]);
  for (const d of DIRS) {
    const run = straightRun(m, m.start.x, m.start.y, d);
    for (let k = 1; k <= run; k++)
      cells.add(
        idxOf(
          m.size,
          m.start.x + k * (DX[d] ?? 0),
          m.start.y + k * (DY[d] ?? 0)
        )
      );
  }
  return cells;
};

/** Index (in `route`) of the cell where the route first changes direction; the last index if never. */
export const firstTurnIndex = (route: readonly number[]): number => {
  for (let i = 2; i < route.length; i++) {
    const a = route[i - 2] ?? 0;
    const b = route[i - 1] ?? 0;
    const c = route[i] ?? 0;
    if (b - a !== c - b) return i - 1;
  }
  return Math.max(0, route.length - 1);
};

/** The cells (indices) of one shortest start -> exit route, start first. */
export const shortestRoute = (m: QualityMaze): number[] => {
  const startIdx = idxOf(m.size, m.start.x, m.start.y);
  const exitIdx = idxOf(m.size, m.exit.x, m.exit.y);
  const { dist, prev } = bfsFrom(m, startIdx);
  if ((dist[exitIdx] ?? -1) < 0) return [];
  const route: number[] = [];
  for (let cur = exitIdx; cur !== -1; cur = prev[cur] ?? -1) route.push(cur);
  return route.reverse();
};

export const measureMaze = (m: QualityMaze): MazeMetrics => {
  const size = m.size;
  const startIdx = idxOf(size, m.start.x, m.start.y);
  const exitIdx = idxOf(size, m.exit.x, m.exit.y);
  const fromStart = bfsFrom(m, startIdx).dist;
  const fromExit = bfsFrom(m, exitIdx).dist;
  const route = shortestRoute(m);
  const pathLength = Math.max(0, route.length - 1);
  const total = fromStart[exitIdx] ?? -1;

  let pathTurns = 0;
  for (let i = 2; i < route.length; i++) {
    const a = route[i - 2] ?? 0;
    const b = route[i - 1] ?? 0;
    const c = route[i] ?? 0;
    if (b - a !== c - b) pathTurns++;
  }

  let deadEnds = 0;
  for (const mask of m.open) {
    let k = 0;
    for (const d of DIRS) if ((mask & (1 << d)) !== 0) k++;
    if (k === 1) deadEnds++;
  }

  const trapCells = m.traps.map((t) => idxOf(size, t.x, t.y));
  // A trap is "on the path" when it lies on some shortest route; its index is its distance from start.
  const pathTrapIndices = trapCells
    .filter(
      (c) => total >= 0 && (fromStart[c] ?? -1) + (fromExit[c] ?? -1) === total
    )
    .map((c) => fromStart[c] ?? 0)
    .sort((a, b) => a - b);

  let minTrapGap = Infinity;
  let maxTrapGap = 0;
  for (let i = 1; i < pathTrapIndices.length; i++) {
    const gap = (pathTrapIndices[i] ?? 0) - (pathTrapIndices[i - 1] ?? 0);
    minTrapGap = Math.min(minTrapGap, gap);
    maxTrapGap = Math.max(maxTrapGap, gap);
  }
  const lastOnPath = pathTrapIndices[pathTrapIndices.length - 1];
  if (lastOnPath !== undefined)
    maxTrapGap = Math.max(maxTrapGap, pathLength - lastOnPath);

  let minTrapDistance = Infinity;
  for (let i = 0; i < trapCells.length; i++) {
    const dist = bfsFrom(m, trapCells[i] ?? 0).dist;
    for (let j = i + 1; j < trapCells.length; j++) {
      const d = dist[trapCells[j] ?? 0] ?? -1;
      if (d >= 0) minTrapDistance = Math.min(minTrapDistance, d);
    }
  }

  let trapsStraight1 = 0;
  let trapsStraight2 = 0;
  let trapsNotInCorridor = 0;
  let minStartDistance = Infinity;
  for (const c of trapCells) {
    if (corridorMask(m.open[c] ?? 0) === null) trapsNotInCorridor++;
    const [a, b] = straightApproach(m, c);
    if (a >= 1 && b >= 1) trapsStraight1++;
    if (a >= 2 && b >= 2) trapsStraight2++;
    minStartDistance = Math.min(minStartDistance, fromStart[c] ?? 0);
  }

  const opening = openingCells(m);
  const turnAt = firstTurnIndex(route);
  const firstTrapIndex = pathTrapIndices[0] ?? -1;

  return {
    pathLength,
    pathTurns,
    deadEnds,
    trapCount: m.traps.length,
    trapsOnPath: pathTrapIndices.length,
    pathTrapIndices,
    firstTrapIndex,
    minTrapGap,
    maxTrapGap,
    minTrapDistance,
    minStartDistance,
    trapsStraight1,
    trapsStraight2,
    trapsNotInCorridor,
    startRun:
      m.startDir === undefined
        ? Infinity
        : straightRun(m, m.start.x, m.start.y, m.startDir),
    firstTurnIndex: turnAt,
    firstTrapAfterTurn: firstTrapIndex < 0 ? -1 : firstTrapIndex - turnAt,
    openingTraps: trapCells.filter((c) => opening.has(c)).length,
  };
};

/**
 * The quality gate. Hard rules (any failure => not ok): trap count/parity, straight corridor cells with a
 * straight approach on both sides, >= 70% on the shortest route, spacing, first-trap pacing, route length,
 * and a trap-free opening corridor (no trap before the route's first turn, the first one soon after it).
 * `penalty` also rewards 2-cell approaches and even spacing so the best candidate can be chosen.
 */
export const scoreMaze = (
  m: QualityMaze,
  limits: QualityLimits = qualityLimits(m.size)
): MazeQuality => {
  const metrics = measureMaze(m);
  const issues: string[] = [];
  const n = metrics.trapCount;
  let penalty = 0;
  const hard = (cond: boolean, issue: string, weight = 100): void => {
    if (cond) return;
    issues.push(issue);
    penalty += weight;
  };

  hard(
    n % 2 === 0 && n >= limits.minTraps && n <= limits.maxTraps,
    `trap count ${n} outside ${limits.minTraps}-${limits.maxTraps} (even)`
  );
  hard(
    metrics.trapsNotInCorridor === 0,
    `${metrics.trapsNotInCorridor} traps not in a straight corridor`
  );
  hard(
    metrics.trapsStraight1 === n,
    `${n - metrics.trapsStraight1} traps without a straight approach on both sides`
  );
  hard(
    metrics.trapsOnPath >= Math.ceil(n * limits.minOnPathShare),
    `only ${metrics.trapsOnPath}/${n} traps on the shortest route`
  );
  hard(
    metrics.pathLength >= limits.minPathLength &&
      metrics.pathLength <= limits.maxPathLength,
    `route length ${metrics.pathLength} outside ${limits.minPathLength}-${limits.maxPathLength}`
  );
  hard(
    metrics.firstTrapIndex >= limits.minFirstTrapIndex &&
      metrics.firstTrapIndex <= limits.maxFirstTrapIndex,
    `first trap at step ${metrics.firstTrapIndex}`
  );
  hard(
    metrics.openingTraps === 0,
    `${metrics.openingTraps} traps in the opening corridor (before the first turn)`
  );
  hard(
    metrics.firstTrapIndex > metrics.firstTurnIndex &&
      metrics.firstTrapAfterTurn <= limits.maxFirstTrapAfterTurn,
    `first trap at step ${metrics.firstTrapIndex} is not within ${limits.maxFirstTrapAfterTurn} steps after the first turn (step ${metrics.firstTurnIndex})`
  );
  hard(
    metrics.minTrapGap >= limits.minTrapGap,
    `on-route traps only ${metrics.minTrapGap} steps apart`
  );
  hard(
    metrics.maxTrapGap <= limits.maxTrapGap,
    `a ${metrics.maxTrapGap}-step stretch without traps`
  );
  hard(
    metrics.minTrapDistance >= limits.minTrapDistance,
    `traps only ${metrics.minTrapDistance} steps apart`
  );
  hard(
    metrics.minStartDistance >= limits.minStartDistance,
    `trap within ${metrics.minStartDistance} steps of the entrance`
  );

  hard(
    metrics.startRun >= limits.minStartRun,
    `opening corridor only ${metrics.startRun} cells long`
  );

  // Soft preferences (only steer the choice among candidates).
  if (metrics.startRun < limits.minStartRun + 1) penalty += 1;
  penalty += 2 * (n - metrics.trapsStraight2);
  penalty += (limits.maxTraps - n) / 2;
  if (metrics.trapsOnPath > 1) {
    const ideal = metrics.pathLength / (metrics.trapsOnPath + 1);
    penalty += Math.max(0, metrics.maxTrapGap - 1.6 * ideal);
  }
  return { ok: issues.length === 0, issues, penalty, metrics };
};
