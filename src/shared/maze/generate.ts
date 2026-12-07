// Seeded daily maze generator. Pure + deterministic: generateMaze(seed) always returns the same maze.
//
// Built "runner style": the solution route is laid out first as a few long straight runs, each trap
// on it sitting 6+ cells down a straight it is seen from (decide while running, like Subway Surfers),
// then the rest of the grid is grown as straight-biased branches and dead ends hanging off the route,
// a few loops are added where they cannot shortcut the route, and off-route traps go into long
// straight branches with the same approach rule.
import {
  DISGUISED_TRAPS,
  GRID_SIZE,
  TEACHING_TRAPS,
  type TrapType,
} from '../rules';
import {
  DX,
  DY,
  opposite,
  turnLeft,
  turnRight,
  type Cell,
  type Dir,
  type MazeFull,
  type Trap,
} from './types';
import { Rng } from './rng';
import {
  longestRun,
  openingCells,
  qualityLimits,
  sameStraightGap,
  scoreMaze,
  trapApproach,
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

/** No trap in the first cells (BFS distance from the entrance). */
const MIN_TRAP_DIST = 3;
/** Length (cells ahead of the entrance) of the opening corridor; 4 preferred, never under 3. */
const OPENING_RUNS: readonly number[] = [3, 4, 4, 4, 5, 5];
/** Probability a branch keeps carving straight when it can (long, readable corridors). */
export const STRAIGHT_BIAS = 0.95;
/** Probability the branch grower extends its newest cell (else a random one: more side branches). */
const NEWEST_SHARE = 0.8;
/** Route layouts (entrance direction + opening length) tried per candidate. */
const ROUTE_TRIES = 4;
/** Search steps (runs tried) per candidate route, all layouts together: bounds generation time. */
const ROUTE_NODES = 600;
/**
 * Search order: random, nudged towards short trap runs (route length budget) and connectors of ~2
 * cells (the row between two lanes becomes a straight side branch). Small nudges keep routes varied.
 */
const TRAP_RUN_KEY = 0.05;
const CONNECTOR_KEY = 0.1;
/** Draws of the trap types tried to get look variety along the route. */
const LOOK_TRIES = 64;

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

/** Neighbour of cell `i` towards `d`, or -1 off the grid. */
const step = (size: number, i: number, d: Dir): number => {
  const x = (i % size) + (DX[d] ?? 0);
  const y = Math.floor(i / size) + (DY[d] ?? 0);
  return x < 0 || y < 0 || x >= size || y >= size ? -1 : idx(size, x, y);
};

/** Direction from cell `a` to its neighbour `b`. */
const dirTo = (size: number, a: number, b: number): Dir | undefined =>
  DIRS.find((d) => step(size, a, d) === b);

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
    for (const d of DIRS) {
      if (!hasBit(open, cur, d)) continue;
      const next = step(size, cur, d);
      if (next < 0 || (dist[next] ?? -1) !== -1) continue;
      dist[next] = (dist[cur] ?? 0) + 1;
      prev[next] = cur;
      queue.push(next);
    }
  }
  return { dist, prev };
};

/** Shortest path (cells, `from` first) through cells not in `blocked`, or null. */
const freePath = (
  size: number,
  blocked: readonly boolean[],
  from: number,
  to: number
): number[] | null => {
  const prev = new Array<number>(size * size).fill(-2);
  prev[from] = -1;
  const queue = [from];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    if (cur === undefined) break;
    if (cur === to) {
      const path: number[] = [];
      for (let c = to; c !== -1; c = prev[c] ?? -1) path.push(c);
      return path.reverse();
    }
    for (const d of DIRS) {
      const next = step(size, cur, d);
      if (next < 0 || blocked[next] === true || (prev[next] ?? -2) !== -2)
        continue;
      prev[next] = cur;
      queue.push(next);
    }
  }
  return null;
};

/** The planned solution route: its cells (entrance first) and the route indices of its traps. */
type RoutePlan = { cells: number[]; startDir: Dir; trapAt: number[] };

/**
 * Lays out the solution route as long straight runs: an opening corridor of 3-5 cells from the
 * entrance, then "trap runs" (a turn, then a straight of >= approach + 2 cells with the trap at least
 * `approach` cells after the turn and a straight cell after it) linked directly or by one connector
 * run (usually ~2 cells, turning the route round), and finally the shortest way to the exit. A randomised depth-first
 * search over the runs with a bounded node budget; null when no layout fits the length / pacing budget.
 */
const planRoute = (
  size: number,
  rng: Rng,
  limits: QualityLimits,
  targetOn: number
): RoutePlan | null => {
  const approach = limits.minTrapApproach;
  const minTrapRun = approach + 2;
  const start = idx(size, 0, size - 1);
  const exit = idx(size, size - 1, 0);
  const blocked = new Array<boolean>(size * size).fill(false);
  const cells: number[] = [];
  const trapAt: number[] = [];
  let nodes = ROUTE_NODES;
  const tail = (): number => cells[cells.length - 1] ?? start;
  const freeRun = (from: number, d: Dir): number => {
    let n = 0;
    for (let c = step(size, from, d); c >= 0 && blocked[c] !== true;) {
      n++;
      c = step(size, c, d);
    }
    return n;
  };
  const extend = (d: Dir, len: number): void => {
    for (let k = 0; k < len; k++) {
      const next = step(size, tail(), d);
      cells.push(next);
      blocked[next] = true;
    }
  };
  const retract = (len: number): void => {
    for (let k = 0; k < len; k++) blocked[cells.pop() ?? start] = false;
  };
  const lastTrap = (): number => trapAt[trapAt.length - 1] ?? 0;

  /** Extends the route from its tail heading `dir`; true once it reached the exit within the rules. */
  const search = (dir: Dir, mustTrap: boolean): boolean => {
    if (--nodes < 0) return false;
    const here = tail();
    if (here === exit) return false;
    const toExit = freePath(size, blocked, here, exit);
    if (toExit === null) return false;
    const steps = cells.length - 1;
    const left = targetOn - trapAt.length;
    if (left === 0) {
      const total = steps + toExit.length - 1;
      if (total - lastTrap() > limits.maxTrapGap) return false;
      if (total > limits.maxPathLength) return false;
      if (total >= limits.minPathLength) {
        for (const c of toExit.slice(1)) {
          cells.push(c);
          blocked[c] = true;
        }
        return true;
      }
      // Too short: one more trap-free run before heading for the exit.
    } else {
      if (
        steps + Math.max(toExit.length - 1, left * minTrapRun) >
        limits.maxPathLength
      )
        return false;
      // The next trap is at least `approach` cells past the next turn.
      if (
        trapAt.length > 0 &&
        steps + approach - lastTrap() > limits.maxTrapGap
      )
        return false;
    }
    const options: { d: Dir; len: number; trap: boolean; key: number }[] = [];
    for (const d of [turnLeft(dir), turnRight(dir)]) {
      const free = freeRun(here, d);
      for (
        let len = minTrapRun;
        left > 0 && len <= free && len <= minTrapRun + 3;
        len++
      )
        options.push({
          d,
          len,
          trap: true,
          key: rng.next() + (len - minTrapRun) * TRAP_RUN_KEY,
        });
      if (!mustTrap || left === 0)
        for (let len = 1; len <= free; len++)
          options.push({
            d,
            len,
            trap: false,
            key: rng.next() + CONNECTOR_KEY * Math.abs(len - 2),
          });
    }
    options.sort((a, b) => a.key - b.key);
    for (const o of options) {
      if (o.trap) {
        // The first trap comes as soon as its approach is complete (pacing); later ones may sit deeper.
        const offset =
          trapAt.length === 0
            ? Math.min(
                o.len - 2,
                limits.maxFirstTrapAfterTurn,
                approach + rng.int(2)
              )
            : approach + rng.int(o.len - 2 - approach + 1);
        trapAt.push(steps + offset);
        extend(o.d, o.len);
        if (search(o.d, false)) return true;
        retract(o.len);
        trapAt.pop();
      } else {
        extend(o.d, o.len);
        if (search(o.d, true)) return true;
        retract(o.len);
      }
      if (nodes < 0) return false;
    }
    return false;
  };

  for (let attempt = 0; attempt < ROUTE_TRIES && nodes > 0; attempt++) {
    blocked.fill(false);
    cells.length = 0;
    trapAt.length = 0;
    cells.push(start);
    blocked[start] = true;
    const startDir: Dir = rng.chance(0.5) ? 0 : 1;
    const opening = Math.min(rng.pick(OPENING_RUNS), size - 2);
    extend(startDir, opening);
    // The first run after the opening (its first turn) always holds the first trap.
    if (search(startDir, true))
      return { cells: [...cells], startDir, trapAt: [...trapAt] };
  }
  return null;
};

/**
 * Grows the rest of the maze as a tree of branches hanging off the route (growing tree: mostly the
 * newest cell, sometimes a random one, so there are side branches and dead ends), keeping straight
 * with probability `straightBias`. Branches never start at `noBranch` cells (a trap and its straight
 * neighbours stay plain corridor). False when some cell could not be reached.
 */
const growBranches = (
  open: number[],
  size: number,
  rng: Rng,
  carved: readonly number[],
  noBranch: ReadonlySet<number>,
  straightBias: number
): boolean => {
  const visited = new Array<boolean>(size * size).fill(false);
  for (const c of carved) visited[c] = true;
  const active: { cell: number; dir: Dir | null }[] = rng
    .shuffle(carved.filter((c) => !noBranch.has(c)))
    .map((cell) => ({ cell, dir: null }));
  let left = size * size - carved.length;
  while (active.length > 0 && left > 0) {
    const at = rng.chance(NEWEST_SHARE)
      ? active.length - 1
      : rng.int(active.length);
    const top = active[at];
    if (top === undefined) break;
    const options = DIRS.filter((d) => {
      const next = step(size, top.cell, d);
      return next >= 0 && visited[next] !== true;
    });
    if (options.length === 0) {
      active.splice(at, 1);
      continue;
    }
    const turns = options.filter((d) => d !== top.dir);
    const straight = top.dir !== null && options.includes(top.dir);
    const d: Dir =
      straight &&
      top.dir !== null &&
      (turns.length === 0 || rng.chance(straightBias))
        ? top.dir
        : rng.pick(turns);
    link(open, size, top.cell % size, Math.floor(top.cell / size), d);
    const next = step(size, top.cell, d);
    visited[next] = true;
    left--;
    active.push({ cell: next, dir: d });
  }
  return left === 0;
};

/** Loops added to a maze of `size`: 2-4 on 11x11, one more per 6 cells of side (3-5 on 17x17). */
export const loopRange = (size: number): [number, number] => {
  const extra = Math.max(0, Math.round((size - 11) / 6));
  return [2 + extra, 4 + extra];
};

/**
 * Adds `loopRange(size)` loops (3-5 on the daily 17x17 grid) by removing walls that touch no `keep`
 * cell, never creating an open 2x2 plaza and never changing the solution: the route stays the one
 * shortest way out, so its traps keep their approaches. False when fewer than the minimum fit.
 */
const addLoops = (
  open: number[],
  size: number,
  rng: Rng,
  route: readonly number[],
  keep: ReadonlySet<number>
): boolean => {
  const start = route[0] ?? 0;
  const exit = route[route.length - 1] ?? 0;
  const total = route.length - 1;
  const walls: { x: number; y: number; d: Dir }[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (x < size - 1 && !hasBit(open, idx(size, x, y), 1))
        walls.push({ x, y, d: 1 });
      if (y < size - 1 && !hasBit(open, idx(size, x, y), 2))
        walls.push({ x, y, d: 2 });
    }
  }
  const [minLoops, maxLoops] = loopRange(size);
  const target = rng.range(minLoops, maxLoops);
  let added = 0;
  for (const w of rng.shuffle(walls)) {
    if (added >= target) break;
    const a = idx(size, w.x, w.y);
    const b = step(size, a, w.d);
    if (keep.has(a) || keep.has(b)) continue;
    link(open, size, w.x, w.y, w.d);
    const bx = w.x + (DX[w.d] ?? 0);
    const by = w.y + (DY[w.d] ?? 0);
    let fine =
      !makesOpenBlock(open, size, w.x, w.y) &&
      !makesOpenBlock(open, size, bx, by);
    if (fine) {
      const ds = bfs(open, size, [start]).dist;
      const de = bfs(open, size, [exit]).dist;
      let onShortest = 0;
      for (let i = 0; i < size * size; i++)
        if ((ds[i] ?? -1) + (de[i] ?? -1) === total) onShortest++;
      fine = (ds[exit] ?? -1) === total && onShortest === route.length;
    }
    if (!fine) {
      unlink(open, size, w.x, w.y, w.d);
      continue;
    }
    added++;
  }
  return added >= minLoops;
};

const jumpType = (rng: Rng): TrapType => (rng.chance(0.5) ? 'fire' : 'hole');

/** A disguise that flips the action: thorns that look like fire/hole, or fire/hole that look like thorns. */
const disguised = (rng: Rng): { looks: TrapType; real: TrapType } =>
  rng.chance(0.5)
    ? { looks: jumpType(rng), real: 'thorns' }
    : { looks: 'thorns', real: jumpType(rng) };

const honest = (rng: Rng): { looks: TrapType; real: TrapType } => {
  const t: TrapType = rng.chance(0.5) ? 'thorns' : jumpType(rng);
  return { looks: t, real: t };
};

/**
 * Trap types for traps in walking order (`onRoute[i]`: is trap i on the route). Most traps are honest:
 * the first two on the route teach the moves (fire = jump, then thorns = roll), the first
 * TEACHING_TRAPS on the route are never disguised, and exactly DISGUISED_TRAPS route traps after them
 * are. Re-drawn (bounded) until the route shows every look and never the same look three times in a row.
 */
const assignTypes = (
  onRoute: readonly boolean[],
  rng: Rng,
  maxSameLookRun: number
): { looks: TrapType; real: TrapType }[] | null => {
  const routeIdx = onRoute.flatMap((on, i) => (on ? [i] : []));
  // Small (non-daily) grids may have too few route traps: the disguise then takes the last one(s).
  const candidates = routeIdx.slice(
    Math.max(0, Math.min(TEACHING_TRAPS, routeIdx.length - DISGUISED_TRAPS))
  );
  if (candidates.length < DISGUISED_TRAPS) return null;
  for (let t = 0; t < LOOK_TRIES; t++) {
    const pick = new Set(rng.shuffle(candidates).slice(0, DISGUISED_TRAPS));
    const types = onRoute.map((_, i) => {
      if (pick.has(i)) return disguised(rng);
      if (i === routeIdx[0])
        return { looks: 'fire' as TrapType, real: 'fire' as TrapType };
      if (i === routeIdx[1])
        return { looks: 'thorns' as TrapType, real: 'thorns' as TrapType };
      return honest(rng);
    });
    const looks = types
      .filter((_, i) => onRoute[i] === true)
      .map((x) => x.looks);
    if (new Set(looks).size === 3 && longestRun(looks) <= maxSameLookRun)
      return types;
  }
  return null;
};

/**
 * Off-route traps: each sits in a "decoy" branch carved straight off the route (a side opening a player
 * may wrongly take) with the same approach rule as on the route: the branch leaves a route cell, runs
 * straight for >= approach + 2 cells, and its trap is `approach`+ cells in with a straight cell after
 * it. Never from the opening corridor or a trap's plain-corridor cells, never on one straight with
 * another trap closer than `minStraightCells` free cells. Returns the decoys (cells, trap cell) or null.
 */
const carveDecoys = (
  open: number[],
  size: number,
  rng: Rng,
  route: readonly number[],
  noBranch: ReadonlySet<number>,
  traps: readonly number[],
  k: number,
  limits: QualityLimits
): { cells: number[]; trap: number }[] | null => {
  if (k <= 0) return [];
  const approach = limits.minTrapApproach;
  const used = new Array<boolean>(size * size).fill(false);
  for (const c of route) used[c] = true;
  const opening = openingCells({ size, open, start: { x: 0, y: size - 1 } });
  const trapSet = new Set(traps);
  const decoys: { cells: number[]; trap: number; root: number; d: Dir }[] = [];
  const roots = rng.shuffle(
    route.filter((c, i) => i > 0 && !noBranch.has(c) && !opening.has(c))
  );
  for (const root of roots) {
    if (decoys.length >= k) break;
    for (const d of rng.shuffle(DIRS)) {
      let free = 0;
      for (
        let c = step(size, root, d);
        c >= 0 && used[c] !== true;
        c = step(size, c, d)
      )
        free++;
      if (free < approach + 2) continue;
      const len = Math.min(free, approach + 2 + rng.int(3));
      const offset = approach + rng.int(len - 2 - approach + 1);
      const cells: number[] = [];
      for (let c = root, n = 0; n < len; n++) {
        link(open, size, c % size, Math.floor(c / size), d);
        c = step(size, c, d);
        cells.push(c);
      }
      const trap = cells[offset - 1] ?? -1;
      if (
        sameStraightGap({ size, open }, trap, trapSet) <
        limits.minSameStraightCells
      ) {
        for (let n = len - 1; n >= 0; n--) {
          const c = n === 0 ? root : (cells[n - 1] ?? root);
          unlink(open, size, c % size, Math.floor(c / size), d);
        }
        continue;
      }
      for (const c of cells) used[c] = true;
      trapSet.add(trap);
      decoys.push({ cells, trap, root, d });
      break;
    }
  }
  if (decoys.length === k)
    return decoys.map(({ cells, trap }) => ({ cells, trap }));
  // Not enough room: take back the branches carved so far (the caller may retry with fewer traps).
  for (const { cells, root, d } of decoys)
    for (let n = cells.length - 1; n >= 0; n--) {
      const c = n === 0 ? root : (cells[n - 1] ?? root);
      unlink(open, size, c % size, Math.floor(c / size), d);
    }
  return null;
};

/** A generated layout before it gets an id/name (what the quality gate judges). */
export type MazeLayout = Omit<MazeFull, 'id' | 'name' | 'day' | 'createdAt'>;

const buildOnce = (
  size: number,
  rng: Rng,
  limits: QualityLimits
): MazeLayout | null => {
  const share = limits.minOnPathShare;
  // The on-route share of the largest trap count (7 of 10 on the daily grid: a serpentine of 7 trap
  // lanes fills the 17x17 route budget); at least 3 so the route can show every look.
  const targetOn = Math.max(3, Math.ceil(limits.maxTraps * share));
  const plan = planRoute(size, rng, limits, targetOn);
  if (plan === null) return null;
  const route = plan.cells;
  const open = new Array<number>(size * size).fill(0);
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1] ?? 0;
    const d = dirTo(size, a, route[i] ?? 0);
    if (d === undefined) return null;
    link(open, size, a % size, Math.floor(a / size), d);
  }
  // A trap and the cells straight before/after it stay plain corridor (no side openings).
  const keep = new Set<number>();
  for (const at of plan.trapAt)
    for (const k of [at - 1, at, at + 1]) keep.add(route[k] ?? -1);
  const onRouteTraps = plan.trapAt.map((at) => route[at] ?? -1);

  // As many traps as the 70% on-route share allows with decoy branches that fit.
  let decoys: { cells: number[]; trap: number }[] | null = null;
  for (
    let k = limits.maxTraps;
    k >= limits.minTraps && decoys === null;
    k -= 2
  ) {
    const kOn = onRouteTraps.length;
    if (kOn > k || kOn < Math.ceil(k * share)) continue;
    decoys = carveDecoys(
      open,
      size,
      rng,
      route,
      keep,
      onRouteTraps,
      k - kOn,
      limits
    );
  }
  if (decoys === null) return null;
  const carved = [...route];
  for (const decoy of decoys) {
    carved.push(...decoy.cells);
    const at = decoy.cells.indexOf(decoy.trap);
    for (const k of [at - 1, at, at + 1]) keep.add(decoy.cells[k] ?? -1);
  }
  if (!growBranches(open, size, rng, carved, keep, STRAIGHT_BIAS)) return null;
  if (!addLoops(open, size, rng, route, keep)) return null;

  const start: Cell = { x: 0, y: size - 1 };
  const exit: Cell = { x: size - 1, y: 0 };
  const dist = bfs(open, size, [idx(size, start.x, start.y)]).dist;
  const placed = [...onRouteTraps, ...decoys.map((d) => d.trap)];
  // Hard rules, re-checked on the finished maze (branches and loops must not have broken them).
  const opening = openingCells({ size, open, start });
  if (
    placed.some(
      (c) =>
        opening.has(c) ||
        (dist[c] ?? 0) < MIN_TRAP_DIST ||
        trapApproach({ size, open }, dist, c) < limits.minTrapApproach
    )
  )
    return null;

  placed.sort((a, b) => (dist[a] ?? 0) - (dist[b] ?? 0) || a - b);
  const onRoute = new Set(route);
  const types = assignTypes(
    placed.map((c) => onRoute.has(c)),
    rng,
    limits.maxSameLookRun
  );
  if (types === null) return null;
  const traps: Trap[] = placed.map((cell, id) => {
    const t = types[id];
    if (t === undefined) throw new Error('type/trap count mismatch');
    return { id, x: cell % size, y: Math.floor(cell / size), ...t };
  });

  return {
    size,
    open,
    start,
    startDir: plan.startDir,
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
  maxTrapGap: Infinity,
  minStartRun: 0,
  minRouteJunctions: 0,
  minDeadEnds: 0,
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
  // Unreachable for the daily size; unusual sizes fall back to relaxed pacing.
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
