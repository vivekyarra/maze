// Maze quality metrics + the gate every generated daily maze must pass ("every daily maze must be a good
// one"). Pure and deterministic; used by the generator (retry loop), tests and the stats tooling.
import { GRID_SIZE, MAX_TRAPS, MIN_TRAPS, type TrapType } from '../rules';
import { DX, DY, type Dir } from './types';

/** The structural subset of a maze the analysis needs (MazeFull and RunnerMaze both fit). */
export type QualityMaze = {
  size: number;
  open: readonly number[];
  start: { x: number; y: number };
  /** Facing at the entrance (optional: layouts without it skip the opening-corridor rule). */
  startDir?: Dir;
  exit: { x: number; y: number };
  /** `looks` is optional: without it the look-variety rule is skipped. */
  traps: readonly { id: number; x: number; y: number; looks?: TrapType }[];
};

export type MazeMetrics = {
  /** Steps on the shortest start -> exit route. */
  pathLength: number;
  /** Direction changes along that route. */
  pathTurns: number;
  /** Cells with exactly one opening. */
  deadEnds: number;
  /** Cells on the shortest route with 3+ openings: the choices a runner makes along the way. */
  routeJunctions: number;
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
  /** Straight, turn-free approach of each trap (`trapApproach`), in `traps` order. */
  trapApproaches: number[];
  /** Smallest approach of an on-path trap (Infinity with none). */
  minPathTrapApproach: number;
  /** Smallest approach of an off-path trap (Infinity with none). */
  minOffPathTrapApproach: number;
  /** Fewest free cells between two traps on the same open straight line (Infinity if no such pair). */
  minSameStraightCells: number;
  /** Lengths (steps) of the shortest route's straight segments, between turns, start first. */
  routeSegments: number[];
  /** Looks of the on-path traps in walking order (empty when the traps carry no looks). */
  pathLooks: TrapType[];
  /** Longest run of the same look in a row along `pathLooks`. */
  maxSameLookRun: number;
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
  /**
   * Every trap has a straight, turn-free approach of at least this many cells (`trapApproach`), so it
   * is seen and decided on well before (6 cells = 1.5 s at a run, 2.7 s at a walk).
   */
  minTrapApproach: number;
  /** Two traps on the same open straight line have at least this many free cells between them. */
  minSameStraightCells: number;
  /** On-path traps show every look at least once and never the same look more often in a row. */
  maxSameLookRun: number;
  /** Consecutive on-path traps must be at least this many steps apart. */
  minTrapGap: number;
  maxTrapGap: number;
  /** Walking distance between any two traps. */
  minTrapDistance: number;
  /** No trap in the first cells. */
  minStartDistance: number;
  /** The opening corridor (straight run from the entrance in `startDir`) is at least this long. */
  minStartRun: number;
  /** The route passes at least this many junctions (a real maze, not one long snake). */
  minRouteJunctions: number;
  /** At least this many dead ends (branches that go nowhere). */
  minDeadEnds: number;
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
 * Tuned for the daily GRID_SIZE (17x17) maze: a clean run of the route takes ~30-45 s at a run (4 cells/s)
 * and ~55-80 s at a walk (2.2 cells/s): a serpentine of long lanes where every trap is seen 12+ cells
 * (3 s at a run) ahead, plus side branches, dead ends and decoy lanes around it.
 */
const DAILY = {
  minPathLength: 140,
  maxPathLength: 172,
  // Opening corridor (3-5 cells) + the first turn + a full 12-cell approach (+1).
  minFirstTrapIndex: 15,
  maxFirstTrapIndex: 18,
  // The first trap comes right where its approach is complete: 12-13 steps after the first turn.
  maxFirstTrapAfterTurn: 13,
  maxTrapGap: 28,
  minTrapApproach: 12,
  minSameStraightCells: 6,
  minRouteJunctions: 5,
  minDeadEnds: 8,
} as const;

/**
 * Minimum straight approach for a maze of `size`: 12 from 17 cells up; smaller grids cannot fit a
 * 12-cell approach plus straight cells around the trap in one row, so they get less (fallback only).
 */
const approachFor = (size: number): number =>
  Math.max(2, Math.min(DAILY.minTrapApproach, size - 5));

/** Limits for a maze of `size` (daily-size values are the tuned ones; other sizes scale by area). */
export const qualityLimits = (size: number = GRID_SIZE): QualityLimits => {
  const approach = approachFor(size);
  const minStartRun = Math.min(3, size - 1);
  if (size === GRID_SIZE)
    return {
      minTraps: MIN_TRAPS,
      maxTraps: MAX_TRAPS,
      minPathLength: DAILY.minPathLength,
      maxPathLength: DAILY.maxPathLength,
      minOnPathShare: 0.7,
      minFirstTrapIndex: DAILY.minFirstTrapIndex,
      maxFirstTrapIndex: DAILY.maxFirstTrapIndex,
      maxFirstTrapAfterTurn: DAILY.maxFirstTrapAfterTurn,
      minTrapApproach: approach,
      minSameStraightCells: DAILY.minSameStraightCells,
      maxSameLookRun: 2,
      minTrapGap: 3,
      maxTrapGap: DAILY.maxTrapGap,
      minTrapDistance: 3,
      minStartDistance: 3,
      minStartRun,
      minRouteJunctions: DAILY.minRouteJunctions,
      minDeadEnds: DAILY.minDeadEnds,
    };
  const area = (size * size) / (GRID_SIZE * GRID_SIZE);
  const side = size / GRID_SIZE;
  const even = (n: number): number => Math.max(2, 2 * Math.round(n / 2));
  // At least 4 traps: 3 on the route (one of each look) and a decoy.
  const minTraps = Math.max(4, even(MIN_TRAPS * area));
  return {
    minTraps,
    maxTraps: Math.max(minTraps, even(MAX_TRAPS * area)),
    // A little below the area share: small grids hold fewer trap lanes per cell of route.
    minPathLength: Math.max(
      2 * (size - 1),
      Math.round(DAILY.minPathLength * area * 0.75)
    ),
    maxPathLength: Math.round(DAILY.maxPathLength * area) + 10,
    minOnPathShare: 0.7,
    minFirstTrapIndex: Math.min(DAILY.minFirstTrapIndex, approach + 3),
    maxFirstTrapIndex: Math.max(
      approach + 8,
      Math.round(DAILY.maxFirstTrapIndex * side)
    ),
    maxFirstTrapAfterTurn: approach + 2,
    minTrapApproach: approach,
    minSameStraightCells: Math.min(
      DAILY.minSameStraightCells,
      Math.max(2, Math.floor(approach / 2))
    ),
    maxSameLookRun: 2,
    minTrapGap: 3,
    maxTrapGap: Math.max(8, Math.round(DAILY.maxTrapGap * side)),
    minTrapDistance: 3,
    minStartDistance: 3,
    minStartRun,
    minRouteJunctions: 3,
    minDeadEnds: 4,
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

/**
 * The straight, turn-free approach to `cell`: how many cells a player walking towards it on a shortest
 * route from the entrance moves through in a straight line (with line of sight) before reaching it,
 * counted from the last cell where such a player could have turned (that cell included). `dist` holds
 * BFS distances from the entrance. Walking back from the cell, a cell continues the straight only when
 * its only way in on a shortest route is the cell straight behind it; a cell with another (side) way
 * in, or with no way in (the entrance), is where the approach starts. 0 when ambiguous.
 */
export const trapApproach = (
  m: { size: number; open: readonly number[] },
  dist: readonly number[],
  cell: number
): number => {
  const preds = (i: number): Dir[] => {
    const x = i % m.size;
    const y = Math.floor(i / m.size);
    const here = dist[i] ?? -1;
    return DIRS.filter((d) => {
      if (here <= 0 || ((m.open[i] ?? 0) & (1 << d)) === 0) return false;
      const nx = x + (DX[d] ?? 0);
      const ny = y + (DY[d] ?? 0);
      if (nx < 0 || ny < 0 || nx >= m.size || ny >= m.size) return false;
      return (dist[idxOf(m.size, nx, ny)] ?? -1) === here - 1;
    });
  };
  const first = preds(cell);
  const back = first[0];
  if (first.length !== 1 || back === undefined) return 0;
  const step = (DX[back] ?? 0) + (DY[back] ?? 0) * m.size;
  let n = 0;
  for (let cur = cell + step; ; cur += step) {
    n++;
    const p = preds(cur);
    if (p.length !== 1 || p[0] !== back) return n;
  }
};

/**
 * Free cells between `cell` and the nearest other trap cell on the same open straight line (either
 * way along either axis, through open sides only); Infinity when there is none.
 */
export const sameStraightGap = (
  m: { size: number; open: readonly number[] },
  cell: number,
  trapCells: ReadonlySet<number>
): number => {
  let best = Infinity;
  for (const d of DIRS) {
    let x = cell % m.size;
    let y = Math.floor(cell / m.size);
    for (let between = 0; ; between++) {
      if (((m.open[idxOf(m.size, x, y)] ?? 0) & (1 << d)) === 0) break;
      x += DX[d] ?? 0;
      y += DY[d] ?? 0;
      if (x < 0 || y < 0 || x >= m.size || y >= m.size) break;
      if (trapCells.has(idxOf(m.size, x, y))) {
        best = Math.min(best, between);
        break;
      }
    }
  }
  return best;
};

/** Lengths (steps) of the straight segments of a route (cell list) between its turns, start first. */
export const routeSegments = (route: readonly number[]): number[] => {
  const out: number[] = [];
  let len = 0;
  for (let i = 1; i < route.length; i++) {
    const turned =
      i >= 2 &&
      (route[i - 1] ?? 0) - (route[i - 2] ?? 0) !==
        (route[i] ?? 0) - (route[i - 1] ?? 0);
    if (turned) {
      out.push(len);
      len = 0;
    }
    len++;
  }
  if (len > 0) out.push(len);
  return out;
};

/** Longest run of equal consecutive items (0 for none). */
export const longestRun = <T>(items: readonly T[]): number => {
  let best = 0;
  let run = 0;
  items.forEach((v, i) => {
    run = i > 0 && items[i - 1] === v ? run + 1 : 1;
    best = Math.max(best, run);
  });
  return best;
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

  const openings = (mask: number): number =>
    DIRS.filter((d) => (mask & (1 << d)) !== 0).length;
  let deadEnds = 0;
  for (const mask of m.open) if (openings(mask) === 1) deadEnds++;
  const routeJunctions = route.filter(
    (c) => openings(m.open[c] ?? 0) >= 3
  ).length;

  const trapCells = m.traps.map((t) => idxOf(size, t.x, t.y));
  // A trap is "on the path" when it lies on some shortest route; its index is its distance from start.
  const onPath = (c: number): boolean =>
    total >= 0 && (fromStart[c] ?? -1) + (fromExit[c] ?? -1) === total;
  const pathTrapIndices = trapCells
    .filter(onPath)
    .map((c) => fromStart[c] ?? 0)
    .sort((a, b) => a - b);
  const trapApproaches = trapCells.map((c) => trapApproach(m, fromStart, c));
  let minPathTrapApproach = Infinity;
  let minOffPathTrapApproach = Infinity;
  trapCells.forEach((c, i) => {
    const a = trapApproaches[i] ?? 0;
    if (onPath(c)) minPathTrapApproach = Math.min(minPathTrapApproach, a);
    else minOffPathTrapApproach = Math.min(minOffPathTrapApproach, a);
  });
  const trapSet = new Set(trapCells);
  const minSameStraightCells = Math.min(
    Infinity,
    ...trapCells.map((c) => sameStraightGap(m, c, trapSet))
  );
  const pathLooks: TrapType[] = [];
  if (m.traps.every((t) => t.looks !== undefined))
    for (const t of [...m.traps]
      .filter((t) => onPath(idxOf(size, t.x, t.y)))
      .sort(
        (a, b) =>
          (fromStart[idxOf(size, a.x, a.y)] ?? 0) -
          (fromStart[idxOf(size, b.x, b.y)] ?? 0)
      ))
      if (t.looks !== undefined) pathLooks.push(t.looks);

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
    routeJunctions,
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
    trapApproaches,
    minPathTrapApproach,
    minOffPathTrapApproach,
    minSameStraightCells,
    routeSegments: routeSegments(route),
    pathLooks,
    maxSameLookRun: longestRun(pathLooks),
  };
};

/**
 * The quality gate. Hard rules (any failure => not ok): trap count/parity, straight corridor cells with a
 * straight approach on both sides, >= 70% on the shortest route, spacing, first-trap pacing, route length,
 * a trap-free opening corridor (no trap before the route's first turn, the first one with a full approach
 * soon after it), a >= 6-cell straight turn-free approach to every trap, >= 4 free cells between two
 * traps on one straight, and look variety on the route (every look, never three alike in a row).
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
      metrics.firstTrapAfterTurn >= limits.minTrapApproach &&
      metrics.firstTrapAfterTurn <= limits.maxFirstTrapAfterTurn,
    `first trap at step ${metrics.firstTrapIndex} is not ${limits.minTrapApproach}-${limits.maxFirstTrapAfterTurn} steps after the first turn (step ${metrics.firstTurnIndex})`
  );
  hard(
    metrics.minPathTrapApproach >= limits.minTrapApproach,
    `an on-path trap has only a ${metrics.minPathTrapApproach}-cell straight approach`
  );
  hard(
    metrics.minOffPathTrapApproach >= limits.minTrapApproach,
    `an off-path trap has only a ${metrics.minOffPathTrapApproach}-cell straight approach`
  );
  hard(
    metrics.minSameStraightCells >= limits.minSameStraightCells,
    `two traps on one straight with only ${metrics.minSameStraightCells} cells between them`
  );
  if (m.traps.every((t) => t.looks !== undefined))
    hard(
      new Set(metrics.pathLooks).size === 3 &&
        metrics.maxSameLookRun <= limits.maxSameLookRun,
      `on-path trap looks lack variety (${metrics.pathLooks.join(', ')})`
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
    metrics.deadEnds >= limits.minDeadEnds,
    `only ${metrics.deadEnds} dead ends`
  );
  hard(
    metrics.routeJunctions >= limits.minRouteJunctions,
    `the route passes only ${metrics.routeJunctions} junctions`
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
