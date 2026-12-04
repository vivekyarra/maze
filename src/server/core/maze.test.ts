import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_GENERATION_TRIES,
  buildCandidate,
  candidateSeed,
  generateMaze,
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
  validatePath,
} from '../../shared/maze/validate';
import {
  GRID_SIZE,
  MAX_TRAPS,
  MIN_TRAPS,
  RUN_SPEED,
  WALK_SPEED,
  isMeaningfulDisguise,
} from '../../shared/rules';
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

  it('has 2-4 loops and never an open 2x2 block', () => {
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
      assert.ok(loops >= 2 && loops <= 4, `loops=${loops} (${seed})`);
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
      assert.ok(first >= 4 && first <= 12, `first trap at step ${first}`);
      // ids are in walking order (by distance from the start)
      const ds = m.traps.map((t) => dist[t.y * m.size + t.x] ?? 0);
      assert.deepEqual(
        ds,
        [...ds].sort((x, y) => x - y)
      );
    }
    assert.ok(both2 / total > 0.15, `2-cell approach share ${both2 / total}`);
  });

  it('disguises exactly half of the traps, only meaningfully, with no information in the look', () => {
    let looksThorns = 0;
    let looksThornsReal = 0;
    let looksJump = 0;
    let looksJumpRealThorns = 0;
    for (const seed of SEEDS) {
      const m = generateMaze(seed);
      const disguised = m.traps.filter((t) => t.looks !== t.real);
      assert.equal(disguised.length * 2, m.traps.length);
      for (const t of disguised)
        assert.ok(isMeaningfulDisguise(t.real, t.looks));
      // fire <-> hole swaps never appear
      assert.ok(
        m.traps.every(
          (t) => t.looks === t.real || isMeaningfulDisguise(t.real, t.looks)
        )
      );
      for (const t of m.traps) {
        if (t.looks === 'thorns') {
          looksThorns++;
          if (t.real === 'thorns') looksThornsReal++;
        } else {
          looksJump++;
          if (t.real === 'thorns') looksJumpRealThorns++;
        }
      }
    }
    assert.equal(looksThornsReal / looksThorns, 0.5);
    assert.equal(looksJumpRealThorns / looksJump, 0.5);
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

  it('house spirit is seeded, ~50% truthful, and its lies are meaningful', () => {
    let truthful = 0;
    let n = 0;
    for (const seed of SEEDS) {
      for (const t of generateMaze(seed).traps) {
        const claim = houseClaim(seed, t);
        assert.equal(claim, houseClaim(seed, t));
        n++;
        if (claim === t.real) truthful++;
        else assert.ok(isMeaningfulDisguise(t.real, claim));
      }
    }
    assert.ok(truthful / n > 0.45 && truthful / n < 0.55, `${truthful / n}`);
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
    // 10 traps is the typical case, 8 when 10 does not fit nicely.
    assert.ok(
      (counts.get(MAX_TRAPS) ?? 0) > SEEDS.length * 0.4,
      String([...counts])
    );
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
      // The first trap on the route is reached within ~6 s of walking (2.2 cells/s) and never
      // sits inside the opening cells.
      assert.ok(
        metrics.firstTrapIndex >= 3 && metrics.firstTrapIndex / WALK_SPEED <= 6,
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
      // The metrics agree, and the first trap follows the turn within a few steps.
      const metrics = measureMaze(m);
      assert.equal(metrics.firstTurnIndex, turnAt, seed);
      assert.equal(metrics.firstTurnIndex, firstTurnIndex(shortestRoute(m)));
      assert.equal(metrics.openingTraps, 0, seed);
      assert.ok(openingCells(m).has(at(m.start)));
      assert.ok(metrics.firstTrapIndex > turnAt, seed);
      assert.ok(
        metrics.firstTrapAfterTurn >= 1 &&
          metrics.firstTrapAfterTurn <= limits.maxFirstTrapAfterTurn,
        `${seed}: first trap ${metrics.firstTrapAfterTurn} steps after the turn`
      );
      afterTurn.set(
        metrics.firstTrapAfterTurn,
        (afterTurn.get(metrics.firstTrapAfterTurn) ?? 0) + 1
      );
      // Still 8-10 traps, half of them meaningfully disguised.
      assert.ok(m.traps.length >= MIN_TRAPS && m.traps.length <= MAX_TRAPS);
      assert.equal(
        m.traps.filter((t) => isMeaningfulDisguise(t.real, t.looks)).length * 2,
        m.traps.length
      );
    }
    // "Reasonably soon": most first traps sit within 4 steps of the turn.
    const soon = [1, 2, 3, 4].reduce((n, k) => n + (afterTurn.get(k) ?? 0), 0);
    assert.ok(soon > seeds.length * 0.7, String([...afterTurn]));
  });

  it('never returns a raw candidate with a trap in the opening corridor (hard generation rule)', () => {
    let built = 0;
    for (let i = 0; i < 3000; i++) {
      const c = buildCandidate(`raw-${i}`);
      if (c === null) continue;
      built++;
      const q = measureMaze(c);
      assert.equal(q.openingTraps, 0, `raw-${i}`);
      assert.ok(q.firstTrapIndex > q.firstTurnIndex, `raw-${i}`);
      assert.ok(q.startRun >= 3, `raw-${i}`);
    }
    assert.ok(built > 100, String(built));
    // Relaxed fallback sizes obey it too.
    for (const size of [7, 9, 15]) {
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

  it('measures route, turns and dead ends', () => {
    const m = generateMaze('measure-me');
    const metrics = measureMaze(m);
    assert.equal(metrics.pathLength, shortestPath(m).length - 1);
    assert.ok(metrics.pathTurns > 0 && metrics.pathTurns < metrics.pathLength);
    assert.ok(metrics.deadEnds > 0);
    assert.equal(metrics.trapsStraight1, m.traps.length);
  });

  it('other sizes still generate (relaxed fallback) and stay deterministic', () => {
    for (const size of [7, 9, 15]) {
      const a = generateMaze('size-check', { size });
      assert.equal(a.size, size);
      assert.ok(a.traps.length >= 2);
      assert.deepEqual(a, generateMaze('size-check', { size }));
    }
  });
});
