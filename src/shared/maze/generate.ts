// Seeded daily maze generator. Pure + deterministic: generateMaze(seed) always returns the same maze.
import { GRID_SIZE, type TrapType } from '../rules';
import {
  DX,
  DY,
  opposite,
  type Cell,
  type Dir,
  type MazeFull,
  type Trap,
} from './types';
import { Rng } from './rng';
import {
  firstTurnIndex,
  openingCells,
  qualityLimits,
  scoreMaze,
  straightApproach,
  straightRun,
  type QualityLimits,
} from './quality';

export type GenerateOptions = {
  size?: number;
  id?: string;
  day?: string;
  name?: string;
  createdAt?: number;
};

const DIRS: readonly Dir[] = [0, 1, 2, 3];

/** Share of traps that must sit on the shortest start -> exit route. */
const PATH_TRAP_SHARE = 0.7;
/** No trap in the first cells (BFS distance from the entrance). */
const MIN_TRAP_DIST = 3;
/** Consecutive traps are at least this many walking steps apart (2 free cells between them). */
const MIN_TRAP_GAP = 3;
/** Length (cells ahead of the entrance) of the carved opening corridor; 4 preferred, never under 3. */
const OPENING_RUNS: readonly number[] = [3, 4, 4, 4, 5, 5];
/** Probability the backtracker keeps carving straight when it can (longer, readable corridors). */
export const STRAIGHT_BIAS = 0.8;

const ADJECTIVES: readonly string[] = [
  'Crooked',
  "Liar's",
  'Whispering',
  'Sunburnt',
  'Suspicious',
  'Mossy',
  'Forgetful',
  'Slippery',
  'Sulking',
  'Windy',
  'Chalky',
  'Wobbly',
  'Dusty',
  'Gossiping',
  'Sneaky',
  'Grumpy',
  'Hollow',
  'Overgrown',
  "Pebble's",
  'Midnight',
];

const NOUNS: readonly string[] = [
  'Mile',
  'Walk',
  'Shortcut',
  'Promenade',
  'Detour',
  'Corridor',
  'Stroll',
  'Passage',
  'Gauntlet',
  'Ramble',
  'Yard',
  'Labyrinth',
  'Errand',
  'Crawl',
  'Trail',
  'Garden',
  'Commute',
  'Rumour',
  'Maze',
  'Dare',
];

export const mazeName = (rng: Rng): string =>
  `The ${rng.pick(ADJECTIVES)} ${rng.pick(NOUNS)}`;

const idx = (size: number, x: number, y: number): number => y * size + x;

const link = (
  open: number[],
  size: number,
  x: number,
  y: number,
  d: Dir
): void => {
  const nx = x + (DX[d] ?? 0);
  const ny = y + (DY[d] ?? 0);
  const a = idx(size, x, y);
  const b = idx(size, nx, ny);
  open[a] = (open[a] ?? 0) | (1 << d);
  open[b] = (open[b] ?? 0) | (1 << opposite(d));
};

const unlink = (
  open: number[],
  size: number,
  x: number,
  y: number,
  d: Dir
): void => {
  const nx = x + (DX[d] ?? 0);
  const ny = y + (DY[d] ?? 0);
  const a = idx(size, x, y);
  const b = idx(size, nx, ny);
  open[a] = (open[a] ?? 0) & ~(1 << d);
  open[b] = (open[b] ?? 0) & ~(1 << opposite(d));
};

const hasBit = (open: readonly number[], i: number, d: Dir): boolean =>
  ((open[i] ?? 0) & (1 << d)) !== 0;

/**
 * Iterative seeded recursive backtracker => perfect maze. Biased to keep going straight: when the
 * straight-ahead neighbour is unvisited it is taken with probability `straightBias`, otherwise a random
 * turn. Longer corridors read better in the third-person 3D view (tall walls) and give traps a clean,
 * straight approach.
 */
const carvePerfectMaze = (
  size: number,
  rng: Rng,
  straightBias: number,
  openingRun: number
): number[] => {
  const open = new Array<number>(size * size).fill(0);
  const visited = new Array<boolean>(size * size).fill(false);
  const first = idx(size, 0, size - 1);
  const stack: { cell: number; dir: Dir | null }[] = [
    { cell: first, dir: null },
  ];
  visited[first] = true;
  let openingDone = openingRun <= 0;
  while (stack.length > 0) {
    const top = stack[stack.length - 1];
    if (top === undefined) break;
    const x = top.cell % size;
    const y = Math.floor(top.cell / size);
    const options = DIRS.filter((d) => {
      const nx = x + (DX[d] ?? 0);
      const ny = y + (DY[d] ?? 0);
      return (
        nx >= 0 &&
        ny >= 0 &&
        nx < size &&
        ny < size &&
        !visited[idx(size, nx, ny)]
      );
    });
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const turns = options.filter((d) => d !== top.dir);
    const canGoStraight = top.dir !== null && options.includes(top.dir);
    // The carve opens with a straight corridor of exactly `openingRun` cells and then turns, so every
    // maze starts on a readable corridor with its first turn (and, after it, its first trap) close by.
    const depth = stack.length - 1;
    const opening = !openingDone && depth <= openingRun;
    if (depth > openingRun) openingDone = true;
    const keepStraight =
      opening && depth > 0
        ? depth < openingRun || turns.length === 0
        : turns.length === 0 || rng.chance(straightBias);
    const d: Dir =
      canGoStraight && top.dir !== null && keepStraight
        ? top.dir
        : rng.pick(turns);
    link(open, size, x, y, d);
    const next = idx(size, x + (DX[d] ?? 0), y + (DY[d] ?? 0));
    visited[next] = true;
    stack.push({ cell: next, dir: d });
  }
  return open;
};

/** Is the 2x2 block with top-left (x, y) fully open internally? */
const blockOpen = (
  open: readonly number[],
  size: number,
  x: number,
  y: number
): boolean => {
  if (x < 0 || y < 0 || x + 1 >= size || y + 1 >= size) return false;
  return (
    hasBit(open, idx(size, x, y), 1) &&
    hasBit(open, idx(size, x, y), 2) &&
    hasBit(open, idx(size, x + 1, y), 2) &&
    hasBit(open, idx(size, x, y + 1), 1)
  );
};

const makesOpenBlock = (
  open: readonly number[],
  size: number,
  x: number,
  y: number
): boolean => {
  for (let by = y - 1; by <= y; by++) {
    for (let bx = x - 1; bx <= x + 1; bx++) {
      if (blockOpen(open, size, bx, by)) return true;
    }
  }
  return false;
};

/** Remove 2-4 extra walls (daily size) so the maze has loops, never creating an open 2x2 plaza. */
const addLoops = (open: number[], size: number, rng: Rng): void => {
  const walls: { x: number; y: number; d: Dir }[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (x < size - 1 && !hasBit(open, idx(size, x, y), 1))
        walls.push({ x, y, d: 1 });
      if (y < size - 1 && !hasBit(open, idx(size, x, y), 2))
        walls.push({ x, y, d: 2 });
    }
  }
  // 2-4 loops on the daily size; a little more on bigger grids.
  const extra = Math.max(0, Math.round((size - GRID_SIZE) / 4));
  const target = rng.range(2 + extra, 4 + extra);
  let added = 0;
  for (const w of rng.shuffle(walls)) {
    if (added >= target) break;
    link(open, size, w.x, w.y, w.d);
    if (
      makesOpenBlock(open, size, w.x, w.y) ||
      makesOpenBlock(open, size, w.x + (DX[w.d] ?? 0), w.y + (DY[w.d] ?? 0))
    ) {
      unlink(open, size, w.x, w.y, w.d);
      continue;
    }
    added++;
  }
};

type Bfs = { dist: number[]; prev: number[] };

/** Multi-source BFS through open sides. */
const bfs = (
  open: readonly number[],
  size: number,
  sources: readonly number[]
): Bfs => {
  const dist = new Array<number>(size * size).fill(-1);
  const prev = new Array<number>(size * size).fill(-1);
  const queue: number[] = [];
  for (const s of sources) {
    dist[s] = 0;
    queue.push(s);
  }
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    if (cur === undefined) break;
    const x = cur % size;
    const y = Math.floor(cur / size);
    for (const d of DIRS) {
      if (!hasBit(open, cur, d)) continue;
      const next = idx(size, x + (DX[d] ?? 0), y + (DY[d] ?? 0));
      if ((dist[next] ?? -1) !== -1) continue;
      dist[next] = (dist[cur] ?? 0) + 1;
      prev[next] = cur;
      queue.push(next);
    }
  }
  return { dist, prev };
};

/**
 * 0 = two straight approach cells on both sides (ideal), 1 = one on both sides (acceptable),
 * null = not a valid trap cell (junction, corner, dead end, or a side opening right next to it).
 */
const tierOf = (
  open: readonly number[],
  size: number,
  i: number
): Tier | null => {
  const [a, b] = straightApproach({ size, open }, i);
  if (a >= 2 && b >= 2) return 0;
  if (a >= 1 && b >= 1) return 1;
  return null;
};

type Tier = 0 | 1;

/** Score cost of an acceptable-but-not-ideal (1-cell) approach, in squared path steps. */
const TIER1_COST = 6;

type RouteRules = {
  /** consecutive on-route traps are minGap..maxGap steps apart (last trap -> exit <= maxGap too) */
  minGap: number;
  maxGap: number;
  /** the first trap's route index lies in firstMin..firstMax */
  firstMin: number;
  firstMax: number;
  /** ideal first index and how many steps before the exit the last trap ideally sits */
  firstIdeal: number;
  endSlack: number;
};

/**
 * Picks `k` trap cells on the route (cell list, start first) as evenly spread as possible, honouring
 * the pacing rules as hard constraints. Exact DP over the candidate positions minimising the squared
 * distance to evenly spread ideal positions (plus a cost for 1-cell approaches).
 */
const placeOnRoute = (
  route: readonly number[],
  tiers: ReadonlyMap<number, Tier>,
  k: number,
  rules: RouteRules
): number[] | null => {
  const { minGap, maxGap, firstMin, firstMax, firstIdeal, endSlack } = rules;
  if (k <= 0) return [];
  const pos: { at: number; cell: number; tier: Tier }[] = [];
  route.forEach((cell, at) => {
    const tier = tiers.get(cell);
    if (tier !== undefined && at >= MIN_TRAP_DIST) pos.push({ at, cell, tier });
  });
  if (pos.length < k) return null;
  const last = route.length - 1;
  const lastIdeal = Math.max(firstIdeal, last - endSlack);
  const ideal = (j: number): number =>
    k === 1
      ? firstIdeal
      : firstIdeal + (j * (lastIdeal - firstIdeal)) / (k - 1);

  const n = pos.length;
  const cost: number[][] = [];
  const from: number[][] = [];
  for (let j = 0; j < k; j++) {
    const row = new Array<number>(n).fill(Infinity);
    const back = new Array<number>(n).fill(-1);
    for (let p = 0; p < n; p++) {
      const here = pos[p];
      if (here === undefined) continue;
      const own =
        (here.at - ideal(j)) ** 2 + (here.tier === 1 ? TIER1_COST : 0);
      if (j === 0) {
        if (here.at >= firstMin && here.at <= firstMax) row[p] = own;
        continue;
      }
      const prevRow = cost[j - 1] ?? [];
      for (let q = 0; q < p; q++) {
        const there = pos[q];
        if (there === undefined) continue;
        const gap = here.at - there.at;
        if (gap < minGap || gap > maxGap) continue;
        const c = (prevRow[q] ?? Infinity) + own;
        if (c < (row[p] ?? Infinity)) {
          row[p] = c;
          back[p] = q;
        }
      }
    }
    cost.push(row);
    from.push(back);
  }
  const lastRow = cost[k - 1] ?? [];
  let best = -1;
  for (let p = 0; p < n; p++)
    if (
      last - (pos[p]?.at ?? 0) <= maxGap &&
      (lastRow[p] ?? Infinity) <
        (best === -1 ? Infinity : (lastRow[best] ?? Infinity))
    )
      best = p;
  if (best === -1 || !Number.isFinite(lastRow[best] ?? Infinity)) return null;
  const chosen: number[] = [];
  for (let j = k - 1, p = best; j >= 0 && p !== -1; j--) {
    const here = pos[p];
    if (here === undefined) return null;
    chosen.push(here.cell);
    p = from[j]?.[p] ?? -1;
  }
  return chosen.length === k ? chosen.reverse() : null;
};

/**
 * Off-route traps: in the branches a player may wrongly wander into, preferring cells a few steps off
 * the route, at least `minDist` walking steps from every other trap.
 */
const placeOffRoute = (
  open: readonly number[],
  size: number,
  rng: Rng,
  candidates: readonly { cell: number; tier: Tier; offset: number }[],
  taken: readonly number[],
  k: number,
  minDist: number
): number[] | null => {
  if (k <= 0) return [];
  const near = new Array<number>(size * size).fill(Infinity);
  const block = (cell: number): void => {
    const { dist } = bfs(open, size, [cell]);
    dist.forEach((d, i) => {
      if (d >= 0 && d < (near[i] ?? Infinity)) near[i] = d;
    });
  };
  for (const c of taken) block(c);
  const ranked = candidates
    .map((c) => ({
      ...c,
      score:
        Math.min(c.offset, 6) +
        (c.offset > 6 ? (c.offset - 6) * 2 : 0) +
        c.tier * 2 +
        rng.next() * 3,
    }))
    .sort((a, b) => a.score - b.score || a.cell - b.cell);
  const chosen: number[] = [];
  for (const c of ranked) {
    if (chosen.length >= k) break;
    if ((near[c.cell] ?? Infinity) < minDist) continue;
    chosen.push(c.cell);
    block(c.cell);
  }
  return chosen.length === k ? chosen : null;
};

type Category =
  'honestThorns' | 'honestJump' | 'thornsLooksJump' | 'jumpLooksThorns';

/**
 * Honest thorns (a) = disguised jump-type that looks thorns (d); honest jump-type (b) = disguised thorns
 * that looks jump-type (c). That makes P(real = thorns | looks) exactly 1/2 for both apparent kinds, and
 * exactly half of all traps disguised.
 */
const buildCategories = (n: number, rng: Rng): Category[] => {
  const half = n / 2;
  const a = rng.chance(0.5) ? Math.floor(half / 2) : Math.ceil(half / 2);
  const b = half - a;
  const cats: Category[] = [];
  for (let i = 0; i < a; i++) cats.push('honestThorns', 'jumpLooksThorns');
  for (let i = 0; i < b; i++) cats.push('honestJump', 'thornsLooksJump');
  return rng.shuffle(cats);
};

const jumpType = (rng: Rng): TrapType => (rng.chance(0.5) ? 'fire' : 'hole');

const typesFor = (
  cat: Category,
  rng: Rng
): { looks: TrapType; real: TrapType } => {
  switch (cat) {
    case 'honestThorns':
      return { looks: 'thorns', real: 'thorns' };
    case 'honestJump': {
      const t = jumpType(rng);
      return { looks: t, real: t };
    }
    case 'thornsLooksJump':
      return { looks: jumpType(rng), real: 'thorns' };
    case 'jumpLooksThorns':
      return { looks: 'thorns', real: jumpType(rng) };
  }
};

/** A generated layout before it gets an id/name (what the quality gate judges). */
export type MazeLayout = Omit<MazeFull, 'id' | 'name' | 'day' | 'createdAt'>;

const chooseTraps = (
  open: readonly number[],
  size: number,
  rng: Rng,
  route: readonly number[],
  startDist: readonly number[],
  exitDist: readonly number[],
  opening: ReadonlySet<number>,
  limits: QualityLimits
): number[] | null => {
  const onRoute = new Set(route);
  const total = route.length - 1;
  const tiers = new Map<number, Tier>();
  const offCandidates: { cell: number; tier: Tier; offset: number }[] = [];
  const offset = bfs(open, size, route).dist;
  for (let i = 0; i < size * size; i++) {
    const tier = tierOf(open, size, i);
    if (tier === null || (startDist[i] ?? 0) < MIN_TRAP_DIST) continue;
    // Hard rule: the opening corridor (every cell straight ahead of the entrance, which includes the
    // route's opening run and its first turn) never holds a trap, on or off the route.
    if (opening.has(i)) continue;
    if (onRoute.has(i)) tiers.set(i, tier);
    // Cells on an equally short alternative route count as "on the path": keep them trap-free here so
    // the on-route spacing holds whichever of the shortest routes a player takes.
    else if ((startDist[i] ?? 0) + (exitDist[i] ?? 0) !== total)
      offCandidates.push({ cell: i, tier, offset: offset[i] ?? 0 });
  }
  // The first trap comes only after the route's first turn, and soon after it.
  const turnAt = firstTurnIndex(route);
  const firstMin = Math.max(
    MIN_TRAP_DIST,
    limits.minFirstTrapIndex,
    turnAt + 1
  );
  const firstMax = Math.min(
    limits.maxFirstTrapIndex,
    turnAt + limits.maxFirstTrapAfterTurn
  );
  if (firstMin > firstMax) return null;
  const firstIdeal = Math.min(
    firstMax,
    Math.max(firstMin, turnAt + 2) + rng.int(3)
  );
  const endSlack = 2 + rng.int(3);
  const rules = (minGap: number): RouteRules => ({
    minGap,
    maxGap: limits.maxTrapGap,
    firstMin,
    firstMax,
    firstIdeal,
    endSlack,
  });
  // As many traps as fit nicely (the maximum when possible), spacing preferred over count.
  for (let k = limits.maxTraps; k >= limits.minTraps; k -= 2) {
    const minOn = Math.ceil(k * PATH_TRAP_SHARE);
    const preferredOn = k - Math.floor(k * (1 - PATH_TRAP_SHARE));
    for (let kOn = Math.max(minOn, preferredOn); kOn <= k; kOn++) {
      for (const gap of [4, MIN_TRAP_GAP]) {
        const on = placeOnRoute(route, tiers, kOn, rules(gap));
        if (on === null) continue;
        const off = placeOffRoute(
          open,
          size,
          rng,
          offCandidates,
          on,
          k - kOn,
          gap
        );
        if (off !== null) return [...on, ...off];
      }
    }
  }
  return null;
};

const buildOnce = (
  size: number,
  rng: Rng,
  limits: QualityLimits
): MazeLayout | null => {
  const open = carvePerfectMaze(
    size,
    rng,
    STRAIGHT_BIAS,
    Math.min(rng.pick(OPENING_RUNS), size - 2)
  );
  addLoops(open, size, rng);

  const start: Cell = { x: 0, y: size - 1 };
  const exit: Cell = { x: size - 1, y: 0 };
  const startIdx = idx(size, start.x, start.y);
  const exitIdx = idx(size, exit.x, exit.y);
  const { dist, prev } = bfs(open, size, [startIdx]);
  const route: number[] = [];
  for (let cur = exitIdx; cur !== -1; cur = prev[cur] ?? -1) route.push(cur);
  route.reverse();

  const steps = route.length - 1;
  if (steps < limits.minPathLength || steps > limits.maxPathLength) return null;
  // Pebble faces down the route's opening corridor, which must be long enough (a wall two cells ahead
  // is a poor first impression) and stays trap-free up to and including the first turn.
  const second = route[1];
  const startDir = DIRS.find(
    (d) => second === idx(size, start.x + (DX[d] ?? 0), start.y + (DY[d] ?? 0))
  );
  if (startDir === undefined) return null;
  if (
    straightRun({ size, open }, start.x, start.y, startDir) < limits.minStartRun
  )
    return null;
  const exitDist = bfs(open, size, [exitIdx]).dist;
  const opening = openingCells({ size, open, start });
  const placed = chooseTraps(
    open,
    size,
    rng,
    route,
    dist,
    exitDist,
    opening,
    limits
  );
  if (placed === null) return null;

  placed.sort((a, b) => (dist[a] ?? 0) - (dist[b] ?? 0) || a - b);
  const cats = buildCategories(placed.length, rng);
  const traps: Trap[] = placed.map((cell, id) => {
    const cat = cats[id];
    if (cat === undefined) throw new Error('category/trap count mismatch');
    return {
      id,
      x: cell % size,
      y: Math.floor(cell / size),
      ...typesFor(cat, rng),
    };
  });

  return {
    size,
    open,
    start,
    startDir,
    entranceDir: 2,
    exit,
    exitDir: 0,
    traps,
    theme: 'concrete-garden',
  };
};

/** Pacing rules loosened as far as the hard trap rules allow (fallback for unusual sizes only). */
const relaxedLimits = (size: number): QualityLimits => ({
  ...qualityLimits(size),
  minTraps: 2,
  minPathLength: 0,
  maxPathLength: Infinity,
  maxFirstTrapIndex: Infinity,
  maxFirstTrapAfterTurn: Infinity,
  maxTrapGap: Infinity,
  minStartRun: 0,
});

/** One raw candidate for `seed` (no quality gate / retry); null when traps could not be placed. */
export const buildCandidate = (
  seed: string,
  size: number = GRID_SIZE
): MazeLayout | null => buildOnce(size, new Rng(seed), qualityLimits(size));

/** Candidate seeds tried before settling for the best non-passing candidate (never happens in practice). */
export const MAX_GENERATION_TRIES = 256;

/** The seed of the n-th candidate: the seed itself, then `${seed}:1`, `${seed}:2`, ... */
export const candidateSeed = (seed: string, n: number): string =>
  n === 0 ? seed : `${seed}:${n}`;

/**
 * Deterministic: the first candidate (seed, seed:1, seed:2, ...) that passes the quality gate
 * (`scoreMaze`), or the lowest-penalty candidate if none does within MAX_GENERATION_TRIES.
 */
export const generateMaze = (
  seed: string,
  opts: GenerateOptions = {}
): MazeFull => {
  const size = opts.size ?? GRID_SIZE;
  if (!Number.isInteger(size) || size < 5 || size > 31)
    throw new Error(`generateMaze: bad size ${size}`);
  let best: { built: MazeLayout; penalty: number } | null = null;
  for (let n = 0; n < MAX_GENERATION_TRIES; n++) {
    const built = buildCandidate(candidateSeed(seed, n), size);
    if (built === null) continue;
    const quality = scoreMaze(built);
    if (quality.ok) {
      best = { built, penalty: quality.penalty };
      break;
    }
    if (best === null || quality.penalty < best.penalty)
      best = { built, penalty: quality.penalty };
  }
  // Unreachable for the daily size (p99 ~60 candidates, max ~100 seen); unusual sizes fall back to relaxed pacing.
  for (let n = 0; best === null && n < MAX_GENERATION_TRIES; n++) {
    const built = buildOnce(
      size,
      new Rng(candidateSeed(seed, n)),
      relaxedLimits(size)
    );
    if (built !== null) best = { built, penalty: Infinity };
  }
  if (best === null) throw new Error('generateMaze: could not place traps');
  const base: MazeFull = {
    ...best.built,
    id: opts.id ?? `maze-${seed}`,
    name: opts.name ?? mazeName(new Rng(`${seed}|name`)),
    createdAt: opts.createdAt ?? 0,
  };
  return opts.day === undefined ? base : { ...base, day: opts.day };
};
