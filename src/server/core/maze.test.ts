import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_GENERATION_TRIES,
  buildCandidate,
  candidateSeed,
  generateMaze,
  loopRange,
} from '../../shared/maze/generate';
import {
  firstTurnIndex,
  measureMaze,
  openingCells,
  qualityLimits,
  scoreMaze,
  shortestRoute,
  straightApproach,
} from '../../shared/maze/quality';
import { Rng, hashString } from '../../shared/maze/rng';
import { DX, DY, isOpen, type Dir } from '../../shared/maze/types';
import {
  distancesFrom,
  houseClaim,
  minPossibleMs,
  teachingTrapIds,
  validatePath,
} from '../../shared/maze/validate';
import {
  BUBBLE_RANGE,
  DISGUISED_TRAPS,
  GRID_SIZE,
  MAX_TRAPS,
  MIN_TRAPS,
  RUN_SPEED,
  TEACHING_TRAPS,
  WALK_SPEED,
  isMeaningfulDisguise,
} from '../../shared/rules';
import { parseMazeFull } from './parse';
import { shortestPath } from './testkit';

const SEEDS = Array.from({ length: 200 }, (_, i) => `seed-${i}`);
const DIRS: Dir[] = [0, 1, 2, 3];
const NS = 5;
const EW = 10;

describe('rng', () => {
  it('is deterministic per seed and differs across seeds', () => {
    const a = new Rng('x');
    const b = new Rng('x');
    const c = new Rng('y');
    const sa = Array.from({ length: 10 }, () => a.next());
    assert.deepEqual(
      sa,
      Array.from({ length: 10 }, () => b.next())
    );
    assert.notDeepEqual(
      sa,
      Array.from({ length: 10 }, () => c.next())
    );
    assert.equal(hashString('abc'), hashString('abc'));
    assert.ok(sa.every((v) => v >= 0 && v < 1));
  });

  it('shuffle keeps elements, int stays in range', () => {
    const rng = new Rng(7);
    const items = [1, 2, 3, 4, 5, 6];
    assert.deepEqual(rng.shuffle(items).sort(), items);
    for (let i = 0; i < 200; i++) assert.ok(rng.int(5) < 5);
  });
});

describe('generateMaze', () => {
  it('is deterministic', () => {
    assert.deepEqual(generateMaze('daily-1'), generateMaze('daily-1'));
    assert.notDeepEqual(
      generateMaze('daily-1').open,
      generateMaze('daily-2').open
    );
  });

  it('builds a GRID_SIZE solvable maze with an outer-wall entrance and exit', () => {
    for (const seed of SEEDS) {
      const m = generateMaze(seed);
      assert.equal(m.size, GRID_SIZE);
      assert.equal(m.open.length, GRID_SIZE * GRID_SIZE);
      assert.deepEqual(m.start, { x: 0, y: GRID_SIZE - 1 });
      assert.deepEqual(m.exit, { x: GRID_SIZE - 1, y: 0 });
      assert.equal(m.entranceDir, 2);
      assert.equal(m.exitDir, 0);
      assert.ok(m.startDir === 0 || m.startDir === 1);
      assert.ok(isOpen(m, m.start, m.startDir));
      const dist = distancesFrom(m, m.start);
      assert.ok(
        dist.every((d) => d >= 0),
        'every cell reachable'
      );
      assert.ok((dist[m.exit.y * m.size + m.exit.x] ?? -1) > 0);
      // Outer walls stay closed: no bit points outside the grid.
      for (let y = 0; y < m.size; y++) {
        for (let x = 0; x < m.size; x++) {
          for (const d of DIRS) {
            if (!isOpen(m, { x, y }, d)) continue;
            const nx = x + (DX[d] ?? 0);
            const ny = y + (DY[d] ?? 0);
            assert.ok(nx >= 0 && ny >= 0 && nx < m.size && ny < m.size);
          }
        }
      }
    }
  });

  it('has 3-5 loops and never an open 2x2 block', () => {
    assert.deepEqual(loopRange(GRID_SIZE), [3, 5]);
    assert.deepEqual(loopRange(11), [2, 4]);
    for (const seed of SEEDS) {
      const m = generateMaze(seed);
      let edges = 0;
      for (let y = 0; y < m.size; y++) {
        for (let x = 0; x < m.size; x++) {
          if (isOpen(m, { x, y }, 1)) edges++;
          if (isOpen(m, { x, y }, 2)) edges++;
          if (x + 1 < m.size && y + 1 < m.size) {
            const open2x2 =
              isOpen(m, { x, y }, 1) &&
              isOpen(m, { x, y }, 2) &&
              isOpen(m, { x: x + 1, y }, 2) &&
              isOpen(m, { x, y: y + 1 }, 1);
            assert.ok(!open2x2, `open 2x2 at ${x},${y} (${seed})`);
          }
        }
      }
      const loops = edges - (m.size * m.size - 1);
      assert.ok(loops >= 3 && loops <= 5, `loops=${loops} (${seed})`);
    }
  });

  it('places traps by the rules', () => {
    let both2 = 0;
    let total = 0;
    for (const seed of SEEDS) {
      const m = generateMaze(seed);
      const n = m.traps.length;
      assert.ok(
        n % 2 === 0 && n >= MIN_TRAPS && n <= MAX_TRAPS,
        `trap count ${n}`
      );
      const dist = distancesFrom(m, m.start);
      const distExit = distancesFrom(m, m.exit);
      const total0 = dist[m.exit.y * m.size + m.exit.x] ?? 0;
      const onPathAt: number[] = [];
      m.traps.forEach((t, i) => {
        assert.equal(t.id, i);
        const cell = t.y * m.size + t.x;
        const mask = m.open[cell];
        assert.ok(mask === NS || mask === EW, 'straight corridor only');
        assert.ok(
          !(t.x === m.start.x && t.y === m.start.y) &&
            !(t.x === m.exit.x && t.y === m.exit.y)
        );
        assert.ok((dist[cell] ?? 0) >= 3, 'BFS distance >= 3');
        if ((dist[cell] ?? 0) + (distExit[cell] ?? 0) === total0)
          onPathAt.push(dist[cell] ?? 0);
        // Walking distance to every other trap >= 3 (never adjacent, 2 free cells between).
        const from = distancesFrom(m, t);
        for (const o of m.traps) {
          if (o.id !== t.id)
            assert.ok((from[o.y * m.size + o.x] ?? 0) >= 3, 'traps spaced');
        }
        // Both axis neighbours straight on the same axis: the 0.8-cell action window is a straight
        // line whichever way the player approaches.
        const [a, b] = straightApproach(m, cell);
        assert.ok(
          a >= 1 && b >= 1,
          `trap ${t.id} approach ${a}/${b} (${seed})`
        );
        total++;
        if (a >= 2 && b >= 2) both2++;
      });
      assert.ok(
        onPathAt.length >= Math.ceil(n * 0.7),
        `${onPathAt.length}/${n} on the shortest path`
      );
      onPathAt.sort((x, y) => x - y);
      const first = onPathAt[0] ?? -1;
      // Opening corridor (3-5) + a full 12-cell approach after the first turn, at most 13.
      assert.ok(first >= 15 && first <= 18, `first trap at step ${first}`);
      // ids are in walking order (by distance from the start)
      const ds = m.traps.map((t) => dist[t.y * m.size + t.x] ?? 0);
      assert.deepEqual(
        ds,
        [...ds].sort((x, y) => x - y)
      );
    }
    assert.ok(both2 / total > 0.15, `2-cell approach share ${both2 / total}`);
  });

  it('disguises exactly one route trap, meaningfully, after honest teaching traps (fire, then thorns)', () => {
    let disguisedLooksThorns = 0;
    for (const seed of SEEDS) {
      const m = generateMaze(seed);
      const disguised = m.traps.filter((t) => t.looks !== t.real);
      assert.equal(disguised.length, DISGUISED_TRAPS, seed);
      assert.ok(disguised.every((t) => isMeaningfulDisguise(t.real, t.looks)));
      // fire <-> hole swaps never appear
      assert.ok(
        m.traps.every(
          (t) => t.looks === t.real || isMeaningfulDisguise(t.real, t.looks)
        )
      );
      const route = shortestPath(m);
      const at = new Map(route.map((c, i) => [`${c.x},${c.y}`, i]));
      const onRoute = m.traps
        .filter((t) => at.has(`${t.x},${t.y}`))
        .sort(
          (a, b) =>
            (at.get(`${a.x},${a.y}`) ?? 0) - (at.get(`${b.x},${b.y}`) ?? 0)
        );
      assert.equal(onRoute[0]?.looks, 'fire', seed);
      assert.equal(onRoute[0]?.real, 'fire', seed);
      assert.equal(onRoute[1]?.looks, 'thorns', seed);
      assert.equal(onRoute[1]?.real, 'thorns', seed);
      for (const t of onRoute.slice(0, TEACHING_TRAPS))
        assert.equal(t.looks, t.real, seed);
      for (const t of disguised) {
        assert.ok(onRoute.indexOf(t) >= TEACHING_TRAPS, seed);
        if (t.looks === 'thorns') disguisedLooksThorns++;
      }
    }
    // Both kinds of disguise happen.
    const share = disguisedLooksThorns / SEEDS.length;
    assert.ok(share > 0.3 && share < 0.7, String(share));
  });

  it('uses both fire and hole and gives each maze a name', () => {
    const types = new Set(
      SEEDS.flatMap((s) => generateMaze(s).traps.map((t) => t.real))
    );
    assert.deepEqual([...types].sort(), ['fire', 'hole', 'thorns']);
    const m = generateMaze('named', { id: 'x', day: '2026-12-09' });
    assert.match(m.name, /^The \S+ \S+$/);
    assert.equal(m.day, '2026-12-09');
    assert.equal(m.id, 'x');
    assert.equal(m.theme, 'concrete-garden');
  });
});

describe('validatePath / minPossibleMs / houseClaim', () => {
  const maze = generateMaze('validate-me');
  const path = shortestPath(maze);

  it('accepts the shortest path and reports its traps', () => {
    const r = validatePath(maze, path);
    assert.equal(r.ok, true);
    const expected = path.flatMap((c) =>
      maze.traps.filter((t) => t.x === c.x && t.y === c.y).map((t) => t.id)
    );
    assert.deepEqual(r.trapIdsOnPath, expected);
  });

  it('rejects bad paths', () => {
    assert.equal(validatePath(maze, []).ok, false);
    assert.equal(
      validatePath(maze, path.slice(1)).ok,
      false,
      'must start at the entrance'
    );
    assert.equal(
      validatePath(maze, path.slice(0, -1)).ok,
      false,
      'must end at the exit'
    );
    const jump = [path[0] ?? maze.start, ...path.slice(2)];
    assert.equal(validatePath(maze, jump).ok, false, 'skipping a cell');
    const dup = [
      path[0] ?? maze.start,
      path[0] ?? maze.start,
      ...path.slice(1),
    ];
    assert.equal(
      validatePath(maze, dup).ok,
      false,
      'standing still is not a step'
    );
    assert.equal(
      validatePath(maze, [{ x: 0.5, y: maze.start.y }, ...path.slice(1)]).ok,
      false
    );
    // through a wall: find a closed side of the start region
    for (let y = 0; y < maze.size; y++) {
      for (let x = 0; x < maze.size - 1; x++) {
        if (!isOpen(maze, { x, y }, 1)) {
          const bad = [
            ...path.slice(0, -1),
            { x: maze.exit.x, y: maze.exit.y },
          ];
          assert.equal(
            validatePath(maze, [
              { x, y },
              { x: x + 1, y },
            ]).ok,
            false
          );
          assert.ok(bad.length > 0);
          return;
        }
      }
    }
  });

  it('minPossibleMs follows run speed with ~15% slack', () => {
    assert.equal(minPossibleMs(0), 0);
    const ms = minPossibleMs(40);
    assert.ok(ms < (40 / RUN_SPEED) * 1000);
    assert.ok(ms > (40 / RUN_SPEED) * 1000 * 0.8);
  });

  it('house spirit is seeded, truthful on teaching and disguised traps, ~50% elsewhere, lies meaningful', () => {
    let truthful = 0;
    let n = 0;
    for (const seed of SEEDS) {
      const m = generateMaze(seed);
      const teaching = teachingTrapIds(m);
      assert.equal(teaching.size, TEACHING_TRAPS);
      for (const t of m.traps) {
        const claim = houseClaim(seed, m, t);
        assert.equal(claim, houseClaim(seed, m, t));
        if (teaching.has(t.id) || t.looks !== t.real) {
          assert.equal(claim, t.real, seed);
          continue;
        }
        n++;
        if (claim === t.real) truthful++;
        else assert.ok(isMeaningfulDisguise(t.real, claim));
      }
    }
    assert.ok(truthful / n > 0.43 && truthful / n < 0.57, `${truthful / n}`);
  });
});

describe('maze quality gate', () => {
  const limits = qualityLimits();

  it('every generated daily maze passes the gate', () => {
    const counts = new Map<number, number>();
    for (const seed of SEEDS) {
      const q = scoreMaze(generateMaze(seed));
      assert.deepEqual(q.issues, [], seed);
      assert.ok(q.ok);
      const m = q.metrics;
      assert.ok(m.pathLength >= limits.minPathLength);
      assert.ok(m.pathLength <= limits.maxPathLength);
      assert.ok(m.maxTrapGap <= limits.maxTrapGap);
      counts.set(m.trapCount, (counts.get(m.trapCount) ?? 0) + 1);
    }
    // 8-10 traps, even. With every trap 12+ cells down its own straight, the 17x17 route holds 7 trap
    // lanes; 3 decoy branches usually fit around it (10 traps), otherwise 1 (8 traps).
    for (const n of counts.keys())
      assert.ok(n >= MIN_TRAPS && n <= MAX_TRAPS && n % 2 === 0, String(n));
  });

  it('opens on a long straight corridor with the first trap seconds away', () => {
    let roomy = 0;
    for (const seed of SEEDS) {
      const m = generateMaze(seed);
      const metrics = measureMaze(m);
      // At least 3 cells of open corridor straight ahead of the entrance (never a wall in your face).
      assert.ok(
        metrics.startRun >= limits.minStartRun,
        `${seed}: ${metrics.startRun}`
      );
      assert.ok(limits.minStartRun >= 3);
      let x = m.start.x;
      let y = m.start.y;
      for (let k = 0; k < metrics.startRun; k++) {
        assert.ok(isOpen(m, { x, y }, m.startDir), seed);
        x += m.startDir === 1 ? 1 : 0;
        y -= m.startDir === 0 ? 1 : 0;
      }
      if (metrics.startRun >= 4) roomy++;
      // The first trap on the route is reached within ~8.5 s of walking (2.2 cells/s), ~4.5 s running,
      // and never sits inside the opening cells.
      assert.ok(
        metrics.firstTrapIndex > metrics.firstTurnIndex &&
          metrics.firstTrapIndex / WALK_SPEED <= 8.5 &&
          metrics.firstTrapIndex / RUN_SPEED <= 4.5,
        seed
      );
    }
    // The carved opening corridor prefers 4 cells, so most mazes get 4+.
    assert.ok(roomy > SEEDS.length * 0.5, String(roomy));
    // A maze facing a wall two cells in fails the gate with a readable reason.
    const m = generateMaze('gate-check');
    const open = [...m.open];
    const at = (x: number, y: number): number => y * m.size + x;
    const ax = m.start.x + (m.startDir === 1 ? 2 : 0);
    const ay = m.start.y - (m.startDir === 0 ? 2 : 0);
    open[at(ax, ay)] = (open[at(ax, ay)] ?? 0) & ~(1 << m.startDir);
    const q = scoreMaze({ ...m, open });
    assert.ok(
      q.issues.some((i) => i.startsWith('opening corridor')),
      String(q.issues)
    );
  });

  it('keeps the opening corridor trap-free: no trap until after the first turn', () => {
    const seeds = [
      ...SEEDS,
      'trust-me-local-demo',
      ...Array.from(
        { length: 60 },
        (_, i) =>
          `trust-me-web-2026-12-${String((i % 28) + 1).padStart(2, '0')}`
      ),
      ...Array.from(
        { length: 60 },
        (_, i) =>
          `0123456789abcdef0123456789abcdef0123456789abcdef|day-2027-01-${String((i % 28) + 1).padStart(2, '0')}`
      ),
    ];
    const afterTurn = new Map<number, number>();
    for (const seed of seeds) {
      const m = generateMaze(seed);
      const at = (c: { x: number; y: number }): number => c.y * m.size + c.x;
      const trapCells = new Set(m.traps.map(at));
      // Pebble faces the first step of the route, down a corridor of >= 3 cells.
      const route = shortestPath(m);
      const second = route[1];
      assert.ok(second !== undefined);
      assert.deepEqual(
        second,
        {
          x: m.start.x + (DX[m.startDir] ?? 0),
          y: m.start.y + (DY[m.startDir] ?? 0),
        },
        seed
      );
      // Walk the route up to and including the cell where it first changes direction: no trap.
      let turnAt = route.length - 1;
      for (let i = 2; i < route.length; i++) {
        const a = route[i - 2];
        const b = route[i - 1];
        const c = route[i];
        if (a === undefined || b === undefined || c === undefined) break;
        if (b.x - a.x !== c.x - b.x || b.y - a.y !== c.y - b.y) {
          turnAt = i - 1;
          break;
        }
      }
      for (const c of route.slice(0, turnAt + 1))
        assert.ok(!trapCells.has(at(c)), `${seed}: trap before the first turn`);
      // Nothing in a straight line from the entrance holds a trap either (seen from the corridor,
      // or reached without turning), in every open direction and all the way to the wall.
      for (const d of DIRS) {
        let c = m.start;
        while (isOpen(m, c, d)) {
          c = { x: c.x + (DX[d] ?? 0), y: c.y + (DY[d] ?? 0) };
          assert.ok(
            !trapCells.has(at(c)),
            `${seed}: trap in the opening corridor`
          );
        }
      }
      // The metrics agree, and the first trap follows the turn with its full 12-cell approach (seen
      // from the turn), right where that approach is complete (no more than 13 cells after it).
      const metrics = measureMaze(m);
      assert.equal(metrics.firstTurnIndex, turnAt, seed);
      assert.equal(metrics.firstTurnIndex, firstTurnIndex(shortestRoute(m)));
      assert.equal(metrics.openingTraps, 0, seed);
      assert.ok(openingCells(m).has(at(m.start)));
      assert.ok(metrics.firstTrapIndex > turnAt, seed);
      assert.equal(limits.minTrapApproach, 12);
      assert.ok(
        metrics.firstTrapAfterTurn >= 12 &&
          metrics.firstTrapAfterTurn <= limits.maxFirstTrapAfterTurn &&
          limits.maxFirstTrapAfterTurn <= 13,
        `${seed}: first trap ${metrics.firstTrapAfterTurn} steps after the turn`
      );
      // The turn-to-trap stretch is one straight line on the route.
      const turnCell = route[turnAt];
      const trapCell = route[metrics.firstTrapIndex];
      assert.ok(turnCell !== undefined && trapCell !== undefined);
      assert.ok(
        turnCell.x === trapCell.x || turnCell.y === trapCell.y,
        `${seed}: first trap not straight ahead after the turn`
      );
      afterTurn.set(
        metrics.firstTrapAfterTurn,
        (afterTurn.get(metrics.firstTrapAfterTurn) ?? 0) + 1
      );
      // Still 8-10 traps, one of them meaningfully disguised.
      assert.ok(m.traps.length >= MIN_TRAPS && m.traps.length <= MAX_TRAPS);
      assert.equal(
        m.traps.filter((t) => isMeaningfulDisguise(t.real, t.looks)).length,
        DISGUISED_TRAPS
      );
    }
    // "Right after": every first trap sits where its approach is complete (12-13 cells).
    const soon = [12, 13].reduce((n, k) => n + (afterTurn.get(k) ?? 0), 0);
    assert.equal(soon, seeds.length, String([...afterTurn]));
  });

  it('never returns a raw candidate with a trap in the opening corridor (hard generation rule)', () => {
    let built = 0;
    for (let i = 0; i < 1500; i++) {
      const c = buildCandidate(`raw-${i}`);
      if (c === null) continue;
      built++;
      const q = measureMaze(c);
      assert.equal(q.openingTraps, 0, `raw-${i}`);
      assert.ok(q.firstTrapIndex > q.firstTurnIndex, `raw-${i}`);
      assert.ok(q.startRun >= 3, `raw-${i}`);
      // The approach rules are hard generation rules too, not only gate filters.
      assert.ok(q.firstTrapAfterTurn >= 12, `raw-${i}`);
      assert.ok(Math.min(...q.trapApproaches) >= 12, `raw-${i}`);
      assert.ok(q.minSameStraightCells >= 6, `raw-${i}`);
      assert.ok(q.maxSameLookRun <= 2 && new Set(q.pathLooks).size === 3);
    }
    assert.ok(built > 100, String(built));
    // Other (fallback) sizes obey it too, the old 11x11 daily size included.
    for (const size of [7, 9, 11, 15]) {
      for (let i = 0; i < 20; i++) {
        const m = generateMaze(`size-${i}`, { size });
        assert.equal(measureMaze(m).openingTraps, 0, `size ${size} #${i}`);
      }
    }
  });

  it('the gate rejects a trap before the first turn, on or off the route', () => {
    const m = generateMaze('gate-check');
    assert.equal(scoreMaze(m).ok, true);
    const route = shortestRoute(m);
    const turnAt = firstTurnIndex(route);
    const cell = (i: number): { x: number; y: number } => ({
      x: i % m.size,
      y: Math.floor(i / m.size),
    });
    // Move the first trap into the opening run (also onto the turn cell itself).
    for (const at of new Set([Math.min(3, turnAt), turnAt])) {
      const moved = m.traps.map((t) =>
        t.id === 0 ? { ...t, ...cell(route[at] ?? 0) } : t
      );
      const q = scoreMaze({ ...m, traps: moved });
      assert.equal(q.ok, false);
      assert.ok(
        q.issues.some((i) => i.includes('in the opening corridor')),
        String(q.issues)
      );
    }
    // A late first trap (long after the turn) fails with its own reason.
    const dist = distancesFrom(m, m.start);
    const late = scoreMaze({
      ...m,
      traps: m.traps.filter(
        (t) =>
          (dist[t.y * m.size + t.x] ?? 0) >
          turnAt + limits.maxFirstTrapAfterTurn
      ),
    });
    assert.ok(
      late.issues.some((i) => i.includes('after the first turn')),
      String(late.issues)
    );
    // Every opening cell is rejected as a trap cell, including ones past the route's turn.
    for (const i of openingCells(m)) {
      const q = scoreMaze({
        ...m,
        traps: [...m.traps.slice(1), { id: 0, ...cell(i) }],
      });
      assert.ok(q.metrics.openingTraps === 1 && !q.ok);
    }
  });

  it('retries deterministically with seed:n until a candidate passes', () => {
    assert.equal(candidateSeed('abc', 0), 'abc');
    assert.equal(candidateSeed('abc', 3), 'abc:3');
    let retried = 0;
    for (const seed of SEEDS.slice(0, 60)) {
      const m = generateMaze(seed);
      // The first passing candidate is exactly the one generateMaze returns.
      for (let n = 0; n < MAX_GENERATION_TRIES; n++) {
        const c = buildCandidate(candidateSeed(seed, n));
        if (c === null || !scoreMaze(c).ok) continue;
        assert.deepEqual(c.open, m.open);
        assert.deepEqual(c.traps, m.traps);
        if (n > 0) retried++;
        break;
      }
    }
    assert.ok(retried > 0, 'some seeds need a retry (the gate is not a no-op)');
  });

  it('rejects weak mazes with readable reasons', () => {
    const m = generateMaze('gate-check');
    const fewer = scoreMaze({ ...m, traps: m.traps.slice(0, 4) });
    assert.equal(fewer.ok, false);
    assert.ok(fewer.issues.some((i) => i.startsWith('trap count')));
    // Two traps in a row on the route => spacing failure.
    const route = shortestPath(m);
    const crowded = route.slice(4, 6).map((c, id) => ({ id, x: c.x, y: c.y }));
    const q = scoreMaze({ ...m, traps: crowded });
    assert.equal(q.ok, false);
    assert.ok(q.issues.some((i) => i.includes('apart')));
    // Trap-free maze: no first trap, nothing to do.
    assert.equal(scoreMaze({ ...m, traps: [] }).ok, false);
  });

  it('rejects short approaches, crowded straights and samey looks', () => {
    const m = generateMaze('gate-check');
    const route = shortestPath(m);
    const metrics = measureMaze(m);
    const routeAt = (c: { x: number; y: number }): number =>
      route.findIndex((r) => r.x === c.x && r.y === c.y);
    const onRoute = m.traps.filter((t) => routeAt(t) >= 0);
    const last = onRoute[onRoute.length - 1];
    assert.ok(last !== undefined);
    // Pull the last on-route trap back to 2 cells after the turn before it: too short an approach.
    let turn = routeAt(last) - 1;
    const dirAt = (i: number): string => {
      const a = route[i - 1];
      const b = route[i];
      return a === undefined || b === undefined
        ? ''
        : `${b.x - a.x},${b.y - a.y}`;
    };
    while (turn > 0 && dirAt(turn) === dirAt(routeAt(last))) turn--;
    const early = route[turn + 2];
    assert.ok(early !== undefined);
    const short = scoreMaze({
      ...m,
      traps: m.traps.map((t) => (t.id === last.id ? { ...t, ...early } : t)),
    });
    assert.ok(
      short.issues.some((i) => i.includes('on-path trap has only a')),
      String(short.issues)
    );
    // A second trap 6 cells before it on the same straight: too close (needs 6 cells between).
    const first = onRoute[0];
    assert.ok(first !== undefined);
    const further = route[routeAt(first) - 6];
    assert.ok(further !== undefined);
    const crowded = scoreMaze({
      ...m,
      traps: [...m.traps, { ...first, id: 99, ...further }],
    });
    assert.equal(crowded.metrics.minSameStraightCells, 5);
    assert.ok(
      crowded.issues.some((i) => i.includes('on one straight')),
      String(crowded.issues)
    );
    // Off-route traps follow the approach rule too: one moved next to its branch's junction fails.
    const off = m.traps.find((t) => routeAt(t) < 0);
    assert.ok(off !== undefined && metrics.minOffPathTrapApproach >= 12);
    const dist = distancesFrom(m, m.start);
    const near = DIRS.map((d) => ({
      x: off.x + (DX[d] ?? 0),
      y: off.y + (DY[d] ?? 0),
    })).find(
      (c) =>
        (dist[c.y * m.size + c.x] ?? -1) ===
        (dist[off.y * m.size + off.x] ?? 0) - 1
    );
    assert.ok(near !== undefined);
    let moved = { ...off, ...near };
    for (let k = 0; k < 12 && routeAt(moved) < 0; k++) {
      const back = DIRS.map((d) => ({
        x: moved.x + (DX[d] ?? 0),
        y: moved.y + (DY[d] ?? 0),
      })).find(
        (c) =>
          (dist[c.y * m.size + c.x] ?? -1) ===
          (dist[moved.y * m.size + moved.x] ?? 0) - 1
      );
      if (back === undefined || routeAt(back) >= 0) break;
      moved = { ...moved, ...back };
    }
    const offShort = scoreMaze({
      ...m,
      traps: m.traps.map((t) => (t.id === off.id ? moved : t)),
    });
    assert.ok(
      offShort.issues.some((i) => i.includes('off-path trap has only a')),
      String(offShort.issues)
    );
    // Same look everywhere on the route => no variety.
    const samey = scoreMaze({
      ...m,
      traps: m.traps.map((t) => ({ ...t, looks: 'fire' as const })),
    });
    assert.ok(
      samey.issues.some((i) => i.includes('lack variety')),
      String(samey.issues)
    );
  });

  it('measures route, turns and dead ends', () => {
    const m = generateMaze('measure-me');
    const metrics = measureMaze(m);
    assert.equal(metrics.pathLength, shortestPath(m).length - 1);
    assert.ok(metrics.pathTurns > 0 && metrics.pathTurns < metrics.pathLength);
    assert.ok(metrics.deadEnds > 0);
    assert.equal(metrics.trapsStraight1, m.traps.length);
  });

  it('other sizes still generate (relaxed fallback) and stay deterministic', () => {
    for (const size of [7, 9, 11, 15]) {
      const a = generateMaze('size-check', { size });
      assert.equal(a.size, size);
      assert.ok(a.traps.length >= 2);
      assert.deepEqual(a, generateMaze('size-check', { size }));
    }
  });
});

// ---------------------------------------------------------------------------------------------------
// Runner-style mazes on the 17x17 grid: long straight lanes, every trap seen 12+ cells (3 s at a run)
// ahead, so the decision is made while running.
// These checks are written independently of quality.ts (plain walks over the grid).

const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);
const TODAY = new Date().toISOString().slice(0, 10);
/** The web demo's daily seed (web/bridge.ts) for the next 30 days, from today and from a fixed day. */
const WEB_SEEDS = [
  ...Array.from({ length: 30 }, (_, i) => `trust-me-web-${addDays(TODAY, i)}`),
  ...Array.from(
    { length: 30 },
    (_, i) => `trust-me-web-${addDays('2026-12-07', i)}`
  ),
];
/** The server's daily seed format (`${secret}|day-${day}`, secret = 48 hex chars), 3 secrets x 30 days. */
const DAILY_SEEDS = [
  '0123456789abcdef0123456789abcdef0123456789abcdef',
  'f00dfacecafe1234deadbeef5678abcd9876543210fedcba',
  'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718',
].flatMap((secret) =>
  Array.from({ length: 30 }, (_, i) => `${secret}|day-${addDays(TODAY, i)}`)
);
const MANY_SEEDS = Array.from({ length: 500 }, (_, i) => `long-${i}`);

type Pt = { x: number; y: number };
const same = (a: Pt, b: Pt): boolean => a.x === b.x && a.y === b.y;

/** Route indices where the route changes direction (index 0 = the entrance counts as the first). */
const turnIndices = (route: readonly Pt[]): number[] => {
  const out = [0];
  for (let i = 2; i < route.length; i++) {
    const a = route[i - 2];
    const b = route[i - 1];
    const c = route[i];
    if (a === undefined || b === undefined || c === undefined) continue;
    if (b.x - a.x !== c.x - b.x || b.y - a.y !== c.y - b.y) out.push(i - 1);
  }
  return out;
};

/** Steps of each straight segment of the route. */
const segmentsOf = (route: readonly Pt[]): number[] => {
  const turns = [...turnIndices(route), route.length - 1];
  return turns.slice(1).map((t, i) => t - (turns[i] ?? 0));
};

/**
 * Straight approach of an off-route trap, walked back from the trap towards the entrance: cells in a
 * straight line, each one step closer (BFS), until a cell that can also be entered from the side on a
 * shortest walk from the entrance (or the entrance itself), that cell included.
 */
const offApproach = (
  m: ReturnType<typeof generateMaze>,
  dist: readonly number[],
  t: Pt
): number => {
  const d = (c: Pt): number => dist[c.y * m.size + c.x] ?? -1;
  const preds = (c: Pt): Dir[] =>
    DIRS.filter(
      (dir) =>
        isOpen(m, c, dir) &&
        d({ x: c.x + (DX[dir] ?? 0), y: c.y + (DY[dir] ?? 0) }) === d(c) - 1 &&
        d(c) > 0
    );
  const first = preds(t);
  const back = first[0];
  if (first.length !== 1 || back === undefined) return 0;
  let n = 0;
  let c = t;
  for (;;) {
    c = { x: c.x + (DX[back] ?? 0), y: c.y + (DY[back] ?? 0) };
    n++;
    const p = preds(c);
    if (p.length !== 1 || p[0] !== back) return n;
  }
};

/** Free cells between two traps on one open straight line (Infinity when not on one). */
const straightGap = (
  m: ReturnType<typeof generateMaze>,
  a: Pt,
  b: Pt
): number => {
  if (a.x !== b.x && a.y !== b.y) return Infinity;
  const dir = DIRS.find(
    (d) =>
      Math.sign(b.x - a.x) === (DX[d] ?? 0) &&
      Math.sign(b.y - a.y) === (DY[d] ?? 0)
  );
  if (dir === undefined) return Infinity;
  let c = a;
  let between = 0;
  for (;;) {
    if (!isOpen(m, c, dir)) return Infinity;
    c = { x: c.x + (DX[dir] ?? 0), y: c.y + (DY[dir] ?? 0) };
    if (same(c, b)) return between;
    between++;
  }
};

/** Does cell `c` have an opening to the side of `axis` (the axis a trap's corridor runs along)? */
const sideOpen = (
  m: ReturnType<typeof generateMaze>,
  c: Pt,
  horizontal: boolean
): boolean =>
  horizontal
    ? isOpen(m, c, 0) || isOpen(m, c, 2)
    : isOpen(m, c, 1) || isOpen(m, c, 3);

describe('runner-style mazes: long lanes, traps seen 3 s ahead', () => {
  const limits = qualityLimits();
  const all = [...MANY_SEEDS, ...WEB_SEEDS, ...DAILY_SEEDS];
  const mazes = new Map<string, ReturnType<typeof generateMaze>>();
  let genMs = 0;
  for (const seed of all) {
    const t0 = performance.now();
    mazes.set(seed, generateMaze(seed));
    genMs += performance.now() - t0;
  }
  const each = (
    fn: (m: ReturnType<typeof generateMaze>, seed: string) => void
  ): void => {
    for (const [seed, m] of mazes) fn(m, seed);
  };

  it('uses the 17x17 grid with a 12-cell approach (3 s at a run)', () => {
    assert.equal(GRID_SIZE, 17);
    assert.equal(limits.minTrapApproach, 12);
    assert.ok(limits.minTrapApproach / RUN_SPEED >= 3);
    assert.equal(limits.minSameStraightCells, 6);
    // A trap lane (approach + trap + a straight cell after it) fits a row with 2 cells to spare.
    assert.ok(limits.minTrapApproach + 2 <= GRID_SIZE - 1 - 2);
  });

  it('generates every seed (many, web demo, server daily) through the quality gate, fast', () => {
    each((m, seed) => {
      assert.equal(m.size, GRID_SIZE, seed);
      assert.equal(m.open.length, GRID_SIZE * GRID_SIZE, seed);
      assert.deepEqual(scoreMaze(m).issues, [], seed);
      assert.deepEqual(m, generateMaze(seed), `${seed}: deterministic`);
      assert.ok(
        m.traps.length >= MIN_TRAPS &&
          m.traps.length <= MAX_TRAPS &&
          m.traps.length % 2 === 0,
        `${seed}: ${m.traps.length} traps`
      );
    });
    // Bounded retries keep generation cheap (~2 ms a maze on a laptop); a loose cap against regressions.
    assert.ok(genMs / mazes.size < 50, `${(genMs / mazes.size).toFixed(1)} ms`);
  });

  it('every on-route trap has a straight, turn-free approach of >= 12 cells with line of sight', () => {
    each((m, seed) => {
      const route = shortestPath(m);
      const turns = turnIndices(route);
      const onRoute = m.traps
        .map((t) => route.findIndex((c) => same(c, t)))
        .filter((i) => i >= 0)
        .sort((a, b) => a - b);
      assert.ok(onRoute.length >= Math.ceil(m.traps.length * 0.7), seed);
      for (const i of onRoute) {
        const turn = Math.max(...turns.filter((t) => t < i));
        assert.ok(i - turn >= 12, `${seed}: trap at ${i}, turn at ${turn}`);
        // Line of sight: every cell from the turn to the trap is on one open straight line.
        const a = route[turn];
        const b = route[i];
        assert.ok(a !== undefined && b !== undefined);
        assert.equal(straightGap(m, a, b), i - turn - 1, seed);
        // The route goes straight on through the trap (no turn on or right after it).
        assert.ok(!turns.includes(i) && !turns.includes(i + 1), seed);
      }
    });
  });

  it('no side openings on a trap, the cell before it or the cell after it', () => {
    each((m, seed) => {
      for (const t of m.traps) {
        const horizontal = isOpen(m, t, 1) && isOpen(m, t, 3);
        const vertical = isOpen(m, t, 0) && isOpen(m, t, 2);
        assert.ok(
          horizontal !== vertical,
          `${seed}: trap ${t.id} not in a corridor`
        );
        const along: Dir[] = horizontal ? [1, 3] : [0, 2];
        for (const d of along) {
          const n = { x: t.x + (DX[d] ?? 0), y: t.y + (DY[d] ?? 0) };
          assert.ok(!sideOpen(m, t, horizontal), `${seed}: trap ${t.id}`);
          assert.ok(
            !sideOpen(m, n, horizontal) && isOpen(m, n, d),
            `${seed}: side opening next to trap ${t.id}`
          );
        }
      }
    });
  });

  it('off-route traps follow the same approach rule; traps on one straight keep 6+ cells apart', () => {
    let off = 0;
    each((m, seed) => {
      const route = shortestPath(m);
      const dist = distancesFrom(m, m.start);
      for (const t of m.traps) {
        if (!route.some((c) => same(c, t))) {
          off++;
          assert.ok(offApproach(m, dist, t) >= 12, `${seed}: off trap ${t.id}`);
        }
        for (const o of m.traps)
          if (o.id !== t.id)
            assert.ok(straightGap(m, t, o) >= 6, `${seed}: ${t.id}/${o.id}`);
      }
      const metrics = measureMaze(m);
      assert.ok(Math.min(...metrics.trapApproaches) >= 12, seed);
      assert.ok(metrics.minSameStraightCells >= 6, seed);
    });
    assert.ok(off > 0, 'some traps sit off the route');
  });

  it('no trap before the first turn; the first one comes right after its 12-cell approach', () => {
    each((m, seed) => {
      const route = shortestPath(m);
      const turn = turnIndices(route)[1] ?? route.length - 1;
      const trapAt = m.traps
        .map((t) => route.findIndex((c) => same(c, t)))
        .filter((i) => i >= 0);
      const first = Math.min(...trapAt);
      assert.ok(
        first - turn >= 12 && first - turn <= 13,
        `${seed}: ${first}/${turn}`
      );
      assert.equal(measureMaze(m).openingTraps, 0, seed);
      // The whole opening straight (entrance to first turn, both included) is trap-free, and so is
      // every cell in a straight line from the entrance.
      for (const c of route.slice(0, turn + 1))
        assert.ok(!m.traps.some((t) => same(t, c)), seed);
      for (const d of DIRS) {
        let c: Pt = m.start;
        while (isOpen(m, c, d)) {
          c = { x: c.x + (DX[d] ?? 0), y: c.y + (DY[d] ?? 0) };
          assert.ok(!m.traps.some((t) => same(t, c)), seed);
        }
      }
      // The opening corridor is 3-5 cells, then the route turns.
      assert.ok(turn >= 3 && turn <= 5, `${seed}: first turn at ${turn}`);
    });
  });

  it('on-route traps show every look and never the same look three times in a row', () => {
    each((m, seed) => {
      const route = shortestPath(m);
      const looks = m.traps
        .map((t) => ({ t, i: route.findIndex((c) => same(c, t)) }))
        .filter((x) => x.i >= 0)
        .sort((a, b) => a.i - b.i)
        .map((x) => x.t.looks);
      assert.deepEqual(
        [...new Set(looks)].sort(),
        ['fire', 'hole', 'thorns'],
        seed
      );
      for (let i = 2; i < looks.length; i++)
        assert.ok(
          !(looks[i] === looks[i - 1] && looks[i] === looks[i - 2]),
          `${seed}: ${looks.join(',')}`
        );
      // The disguise count is untouched: exactly one, meaningful.
      const disguised = m.traps.filter((t) => t.looks !== t.real);
      assert.equal(disguised.length, DISGUISED_TRAPS, seed);
      assert.ok(disguised.every((t) => isMeaningfulDisguise(t.real, t.looks)));
    });
  });

  it('long lanes, still a real maze (branches, dead ends, loops), 30-45 s running / 55-80 s walking', () => {
    const segs: number[] = [];
    let routeSteps = 0;
    let lanesSteps = 0;
    each((m, seed) => {
      const route = shortestPath(m);
      const s = segmentsOf(route);
      segs.push(...s);
      routeSteps += route.length - 1;
      lanesSteps += s.filter((n) => n >= 8).reduce((a, b) => a + b, 0);
      // A serpentine of long lanes: every on-route trap has its own lane of 14+ cells.
      const onRoute = m.traps.filter((t) => route.some((c) => same(c, t)));
      assert.ok(
        s.filter((n) => n >= 14).length >= onRoute.length,
        `${seed}: ${s.join(',')}`
      );
      const metrics = measureMaze(m);
      // Not a single snake: side branches off the route, dead ends, and 3-5 loops.
      assert.ok(
        metrics.deadEnds >= 8,
        `${seed}: ${metrics.deadEnds} dead ends`
      );
      const junctionsOnRoute = route.filter((c) => {
        const mask = m.open[c.y * m.size + c.x] ?? 0;
        return [0, 1, 2, 3].filter((d) => (mask & (1 << d)) !== 0).length >= 3;
      }).length;
      assert.ok(
        junctionsOnRoute >= 5,
        `${seed}: ${junctionsOnRoute} junctions`
      );
      let edges = 0;
      for (let y = 0; y < m.size; y++)
        for (let x = 0; x < m.size; x++) {
          if (isOpen(m, { x, y }, 1)) edges++;
          if (isOpen(m, { x, y }, 2)) edges++;
        }
      const loops = edges - (m.size * m.size - 1);
      assert.ok(loops >= 3 && loops <= 5, `${seed}: ${loops} loops`);
      // Loops never shortcut the route: it stays the one shortest way out.
      const dist = distancesFrom(m, m.start);
      const back = distancesFrom(m, m.exit);
      const steps = route.length - 1;
      const onShortest = dist.filter(
        (d, i) => d + (back[i] ?? 0) === steps
      ).length;
      assert.equal(onShortest, route.length, `${seed}: shortcut`);
      // A clean run of the route: 30-45 s at a run, 55-80 s at a walk.
      assert.ok(steps >= limits.minPathLength && steps <= limits.maxPathLength);
      assert.ok(
        steps / RUN_SPEED >= 30 && steps / RUN_SPEED <= 45,
        `${seed}: ${steps} steps`
      );
      assert.ok(
        steps / WALK_SPEED >= 55 && steps / WALK_SPEED <= 80,
        `${seed}: ${steps} steps`
      );
    });
    const mean = segs.reduce((a, b) => a + b, 0) / segs.length;
    // 11x11: mean route segment 5.9 steps, 81% of route steps in runs of 8+; 17x17: ~7.4 and ~82%.
    assert.ok(mean >= 6.5, `mean route segment ${mean.toFixed(2)}`);
    assert.ok(lanesSteps / routeSteps >= 0.75, `${lanesSteps}/${routeSteps}`);
  });

  it('routes stay varied from day to day', () => {
    const counts = new Map<string, number>();
    for (const seed of MANY_SEEDS) {
      const m = mazes.get(seed);
      assert.ok(m !== undefined);
      const key = shortestPath(m)
        .map((c) => `${c.x},${c.y}`)
        .join(' ');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    // ~985 distinct routes per 1000 seeds, the most common one ~0.3%; the whole maze always differs.
    assert.ok(counts.size >= MANY_SEEDS.length * 0.9, String(counts.size));
    assert.ok(Math.max(...counts.values()) <= MANY_SEEDS.length * 0.02);
    const opens = new Set(MANY_SEEDS.map((s) => mazes.get(s)?.open.join('')));
    assert.equal(opens.size, MANY_SEEDS.length);
  });

  it('bubbles are readable along the whole approach', () => {
    assert.equal(BUBBLE_RANGE, 12);
    assert.ok(BUBBLE_RANGE >= limits.minTrapApproach);
    assert.ok(BUBBLE_RANGE / RUN_SPEED >= 3);
  });
});

describe('stored maze parsing across grid sizes', () => {
  it('accepts stored mazes of the daily size and of the old 11x11 size, rejects bad sizes', () => {
    for (const size of [GRID_SIZE, 11]) {
      const m = generateMaze('parse-me', { size });
      assert.deepEqual(parseMazeFull(JSON.parse(JSON.stringify(m))), m);
    }
    const m = generateMaze('parse-me');
    assert.equal(parseMazeFull({ ...m, size: 99 }), null);
    assert.equal(
      parseMazeFull({ ...m, size: 11 }),
      null,
      'open length must match'
    );
    assert.equal(
      parseMazeFull({ ...m, exit: { x: GRID_SIZE, y: 0 } }),
      null,
      'exit outside the grid'
    );
    assert.equal(
      parseMazeFull({
        ...m,
        traps: [
          ...m.traps,
          { id: 99, x: 0, y: GRID_SIZE, looks: 'fire', real: 'fire' },
        ],
      }),
      null,
      'trap outside the grid'
    );
    // The serialized daily maze stays small for redis (~1-2 KB).
    assert.ok(
      JSON.stringify(m).length < 4096,
      String(JSON.stringify(m).length)
    );
  });
});
