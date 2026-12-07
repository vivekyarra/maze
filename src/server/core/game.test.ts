import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LIVES_PER_DAY,
  correctAction,
  survives,
  TRAP_EMOJI,
  TRAP_TYPES,
  type Action,
  type TrapType,
} from '../../shared/rules';
import type { MazeFull, Trap } from '../../shared/maze/types';
import { minPossibleMs } from '../../shared/maze/validate';
import { GameError } from './errors';
import { verdictFor } from './game';
import { K } from './keys';
import { parseStoredResult } from './parse';
import {
  makeEnv,
  player,
  rightAction,
  shortestPath,
  testMaze,
  trapAt,
  wrongAction,
  type Env,
} from './testkit';

const rejects = async (p: Promise<unknown>, status: number): Promise<void> => {
  await assert.rejects(
    p,
    (err: unknown) => err instanceof GameError && err.status === status
  );
};

/** Starts an attempt and waits long enough that every timing check passes. */
const start = async (env: Env, maze: MazeFull, name: string) => {
  const res = await env.game.startAttempt(maze, player(name));
  env.advance(90_000);
  return res;
};

/** Plays the shortest path perfectly (resolves every trap on it correctly) and finishes. */
const escape = async (env: Env, maze: MazeFull, name: string, extraMs = 0) => {
  const p = player(name);
  const { attemptId } = await env.game.startAttempt(maze, p);
  env.advance(90_000 + extraMs);
  const path = shortestPath(maze);
  for (const cell of path) {
    const t = trapAt(maze, cell);
    if (t !== undefined)
      await env.game.resolveTrap(attemptId, p, {
        trapId: t.id,
        action: rightAction(t),
      });
  }
  return { attemptId, finish: await env.game.finish(attemptId, p, { path }) };
};

const trapWith = (maze: MazeFull, pred: (t: Trap) => boolean): Trap => {
  const t = maze.traps.find(pred);
  if (t === undefined) throw new Error('no suitable trap in test maze');
  return t;
};

describe('trap resolution table', () => {
  it('matches correctAction for every trap x action', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    let n = 0;
    for (const trap of maze.traps) {
      for (const action of ['jump', 'roll', 'none'] as Action[]) {
        const name = `p${n++}`;
        const { attemptId } = await start(env, maze, name);
        const res = await env.game.resolveTrap(attemptId, player(name), {
          trapId: trap.id,
          action,
        });
        assert.equal(res.survived, survives(trap.real, action));
        assert.equal(res.survived, action === correctAction(trap.real));
        assert.equal(res.trueType, trap.real);
        assert.equal(
          res.summary === null,
          res.survived,
          'death ends the attempt with a summary'
        );
      }
    }
  });

  it('rejects unknown traps, bad owners and finished attempts', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const { attemptId } = await start(env, maze, 'alice');
    await rejects(
      env.game.resolveTrap(attemptId, player('alice'), {
        trapId: 999,
        action: 'jump',
      }),
      404
    );
    await rejects(
      env.game.resolveTrap(attemptId, player('mallory'), {
        trapId: 0,
        action: 'jump',
      }),
      403
    );
    await rejects(
      env.game.resolveTrap(attemptId, null, { trapId: 0, action: 'jump' }),
      401
    );
    await rejects(
      env.game.resolveTrap('nope', player('alice'), {
        trapId: 0,
        action: 'jump',
      }),
      404
    );
    const t0 = maze.traps[0];
    assert.ok(t0);
    await env.game.resolveTrap(attemptId, player('alice'), {
      trapId: t0.id,
      action: wrongAction(t0),
    });
    await rejects(
      env.game.resolveTrap(attemptId, player('alice'), {
        trapId: 1,
        action: 'jump',
      }),
      409
    );
  });

  it('refuses trap calls that are faster than running there', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const { attemptId } = await env.game.startAttempt(maze, player('speedy'));
    const far = maze.traps[maze.traps.length - 1];
    assert.ok(far);
    await rejects(
      env.game.resolveTrap(attemptId, player('speedy'), {
        trapId: far.id,
        action: rightAction(far),
      }),
      400
    );
  });

  it('allows re-crossing a trap but it must still be crossed correctly; replays a lost death response', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const trap = maze.traps[0];
    assert.ok(trap);
    const p = player('rex');
    const { attemptId } = await start(env, maze, 'rex');
    const first = await env.game.resolveTrap(attemptId, p, {
      trapId: trap.id,
      action: rightAction(trap),
    });
    assert.equal(first.survived, true);
    const again = await env.game.resolveTrap(attemptId, p, {
      trapId: trap.id,
      action: rightAction(trap),
    });
    assert.equal(again.survived, true);
    const bad = await env.game.resolveTrap(attemptId, p, {
      trapId: trap.id,
      action: wrongAction(trap),
    });
    assert.equal(bad.survived, false);
    assert.ok(bad.summary);
    const replay = await env.game.resolveTrap(attemptId, p, {
      trapId: trap.id,
      action: wrongAction(trap),
    });
    assert.equal(replay.survived, false);
    assert.ok(replay.summary);
    const stats = await env.game.progress.stats(maze.id);
    assert.equal(stats.deaths, 1, 'replay must not double count');
  });
});

describe('lives', () => {
  it('never exceed 3, even with concurrent starts', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        env.game.startAttempt(maze, player('greedy'))
      )
    );
    assert.equal(
      results.filter((r) => r.status === 'fulfilled').length,
      LIVES_PER_DAY
    );
    assert.equal(
      await env.game.progress.livesUsed(maze.id, player('greedy').uid),
      LIVES_PER_DAY
    );
    await rejects(env.game.startAttempt(maze, player('greedy')), 403);
    assert.equal(
      await env.game.progress.livesUsed(maze.id, player('greedy').uid),
      LIVES_PER_DAY
    );
  });

  it('are per maze and per player', async () => {
    const env = makeEnv();
    const a = await testMaze(env, 'maze-a', 'seed-a');
    const b = await testMaze(env, 'maze-b', 'seed-b');
    for (let i = 0; i < 3; i++) await env.game.startAttempt(a, player('p'));
    await env.game.startAttempt(b, player('p'));
    await env.game.startAttempt(a, player('q'));
  });

  it('require a logged-in player', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    await rejects(env.game.startAttempt(maze, null), 401);
  });

  it('are refunded on abort when no trap was resolved, once', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const p = player('flaky');
    const { attemptId } = await env.game.startAttempt(maze, p);
    assert.equal(await env.game.progress.livesUsed(maze.id, p.uid), 1);
    await env.game.abort(attemptId, p);
    await env.game.abort(attemptId, p);
    assert.equal(await env.game.progress.livesUsed(maze.id, p.uid), 0);
    await rejects(
      env.game.resolveTrap(attemptId, p, { trapId: 0, action: 'jump' }),
      409
    );
  });

  it('are not refunded once a trap was resolved', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const p = player('flaky2');
    const { attemptId } = await start(env, maze, 'flaky2');
    const t = maze.traps[0];
    assert.ok(t);
    await env.game.resolveTrap(attemptId, p, {
      trapId: t.id,
      action: rightAction(t),
    });
    await env.game.abort(attemptId, p);
    assert.equal(await env.game.progress.livesUsed(maze.id, p.uid), 1);
  });

  it('cannot be abused to refund someone else, or after death', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const { attemptId } = await start(env, maze, 'victim');
    await rejects(env.game.abort(attemptId, player('thief')), 403);
    const t = maze.traps[0];
    assert.ok(t);
    await env.game.resolveTrap(attemptId, player('victim'), {
      trapId: t.id,
      action: wrongAction(t),
    });
    await env.game.abort(attemptId, player('victim'));
    assert.equal(
      await env.game.progress.livesUsed(maze.id, player('victim').uid),
      1
    );
  });
});

describe('bubble queue', () => {
  const claim = (maze: MazeFull, trapId: number): TrapType => {
    const t = maze.traps[trapId];
    assert.ok(t);
    return t.real;
  };

  it('serves comments first-come, counts seeing as using, then reuses the fewest-viewed', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    for (const g of ['g1', 'g2', 'g3'])
      await env.game.seedComment(maze, player(g), 0, claim(maze, 0));
    const seen: string[] = [];
    for (const r of ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7']) {
      const { bubbles, attemptId } = await env.game.startAttempt(
        maze,
        player(r)
      );
      const b = bubbles.find((x) => x.trapId === 0);
      assert.ok(b);
      seen.push(b.username);
      assert.equal(b.isHouse, false);
      await env.game.abort(attemptId, player(r)); // refund does not "un-see" the bubble
    }
    // 3 unused served in creation order, then everyone has 1 view -> oldest first, then 2 views each...
    assert.deepEqual(seen, ['g1', 'g2', 'g3', 'g1', 'g2', 'g3', 'g1']);
  });

  it('never shows a runner their own comment', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    await env.game.seedComment(maze, player('g1'), 0, claim(maze, 0));
    await env.game.seedComment(maze, player('g2'), 0, claim(maze, 0));
    const a = await env.game.startAttempt(maze, player('g1'));
    assert.equal(a.bubbles.find((b) => b.trapId === 0)?.username, 'g2');
    const b = await env.game.startAttempt(maze, player('g2'));
    assert.equal(b.bubbles.find((x) => x.trapId === 0)?.username, 'g1');
    // Only own comments on a trap: no bubble at all (not the house spirit; real comments exist).
    await env.game.seedComment(maze, player('solo'), 1, claim(maze, 1));
    const c = await env.game.startAttempt(maze, player('solo'));
    assert.equal(
      c.bubbles.find((x) => x.trapId === 1),
      undefined
    );
  });

  it('shows bubbles only from real whispers: no comments on a trap means no bubble', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const first = await env.game.startAttempt(maze, player('r1'));
    assert.deepEqual(first.bubbles, []);
    await env.game.seedComment(maze, player('ghost'), 2, claim(maze, 2));
    const second = await env.game.startAttempt(maze, player('r2'));
    assert.equal(second.bubbles.length, 1);
    const b2 = second.bubbles[0];
    assert.equal(b2?.trapId, 2);
    assert.equal(b2?.isHouse, false);
    assert.equal(b2?.username, 'ghost');
  });

  it('never sends real trap types to a runner', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const init = await env.game.init(maze, player('r'), {
      subredditName: 'test',
    });
    const started = await env.game.startAttempt(maze, player('r'));
    for (const body of [JSON.stringify(init), JSON.stringify(started)]) {
      assert.ok(!body.includes('"real"'), 'real type leaked');
    }
    for (const t of init.maze.traps)
      assert.deepEqual(Object.keys(t).sort(), ['id', 'looks', 'x', 'y']);
    await rejects(env.game.ghostMaze(maze, player('r')), 403);
  });
});

describe('verdicts, saved/conned and titles', () => {
  it('verdict table', () => {
    const b = (claim: TrapType) => ({
      trapId: 0,
      commentId: 'c1',
      ghostUid: 'g',
      username: 'g',
      claim,
      isHouse: false,
    });
    assert.equal(verdictFor(b('thorns'), 'thorns', true).outcome, 'saved');
    assert.equal(verdictFor(b('thorns'), 'thorns', false).outcome, 'neutral');
    assert.equal(verdictFor(b('fire'), 'thorns', false).outcome, 'conned');
    assert.equal(verdictFor(b('fire'), 'thorns', true).outcome, 'neutral');
    assert.equal(verdictFor(b('thorns'), 'hole', false).outcome, 'conned');
    assert.equal(
      verdictFor(b('fire'), 'hole', false).outcome,
      'neutral',
      'fire/hole mix-up is harmless'
    );
    assert.equal(verdictFor(b('fire'), 'hole', true).outcome, 'neutral');
    for (const real of TRAP_TYPES)
      assert.equal(verdictFor(b(real), real, true).honest, true);
  });

  it('records saved once per trap per attempt, even when re-crossing', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const trap = maze.traps[0];
    assert.ok(trap);
    await env.game.seedComment(maze, player('angel'), trap.id, trap.real);
    const p = player('runner');
    const { attemptId } = await start(env, maze, 'runner');
    const r1 = await env.game.resolveTrap(attemptId, p, {
      trapId: trap.id,
      action: rightAction(trap),
    });
    assert.equal(r1.verdict?.outcome, 'saved');
    const r2 = await env.game.resolveTrap(attemptId, p, {
      trapId: trap.id,
      action: rightAction(trap),
    });
    assert.equal(
      r2.verdict?.outcome,
      'saved',
      'same verdict replayed to the client'
    );
    await env.game.resolveTrap(attemptId, p, {
      trapId: trap.id,
      action: rightAction(trap),
    });
    assert.deepEqual((await env.game.titles(maze.id)).saviour, {
      username: 'angel',
      count: 1,
    });
    // A second attempt meets the same ghost again (only comment, reused) -> a second save.
    await env.game.abort(attemptId, p);
    const second = await start(env, maze, 'runner');
    await env.game.resolveTrap(second.attemptId, p, {
      trapId: trap.id,
      action: rightAction(trap),
    });
    assert.deepEqual((await env.game.titles(maze.id)).saviour, {
      username: 'angel',
      count: 2,
    });
  });

  it('records conned only on a death caused by a meaningful lie, and picks the top titles', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const thorns = trapWith(maze, (t) => t.real === 'thorns');
    const jumpy = trapWith(maze, (t) => t.real !== 'thorns');
    const lieFor = (t: Trap): TrapType =>
      t.real === 'thorns' ? 'fire' : 'thorns';
    await env.game.seedComment(maze, player('liar'), thorns.id, lieFor(thorns));
    await env.game.seedComment(maze, player('liar'), jumpy.id, lieFor(jumpy));
    await env.game.seedComment(maze, player('honest'), jumpy.id, jumpy.real);

    // runner 1 follows the lie at the thorns trap and dies
    const r1 = player('r1');
    const a1 = await start(env, maze, 'r1');
    const d1 = await env.game.resolveTrap(a1.attemptId, r1, {
      trapId: thorns.id,
      action: wrongAction(thorns),
    });
    assert.equal(d1.verdict?.outcome, 'conned');
    assert.equal(d1.verdict?.honest, false);
    assert.ok(d1.summary?.verdicts.some((v) => v.outcome === 'conned'));
    let titles = await env.game.titles(maze.id);
    assert.deepEqual(titles.conArtist, { username: 'liar', count: 1 });
    assert.equal(titles.saviour, null);

    // runner 2 is served the honest comment on the jumpy trap (the liar's was already seen) and is saved
    const r2 = player('r2');
    const a2 = await start(env, maze, 'r2');
    assert.equal(
      a2.bubbles.find((b) => b.trapId === jumpy.id)?.username,
      'honest'
    );
    const s2 = await env.game.resolveTrap(a2.attemptId, r2, {
      trapId: jumpy.id,
      action: rightAction(jumpy),
    });
    assert.equal(s2.verdict?.outcome, 'saved');
    // runner 3: both comments have 1 view -> the oldest (liar) is reused; following it kills
    const r3 = player('r3');
    const a3 = await start(env, maze, 'r3');
    assert.equal(
      a3.bubbles.find((b) => b.trapId === jumpy.id)?.username,
      'liar'
    );
    const d3 = await env.game.resolveTrap(a3.attemptId, r3, {
      trapId: jumpy.id,
      action: wrongAction(jumpy),
    });
    assert.equal(d3.verdict?.outcome, 'conned');
    titles = await env.game.titles(maze.id);
    assert.deepEqual(titles.conArtist, { username: 'liar', count: 2 });
    assert.deepEqual(titles.saviour, { username: 'honest', count: 1 });
  });

  it('a trap with no whisper gives no verdict and no titles', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const trap = maze.traps[0];
    assert.ok(trap);
    const { attemptId } = await start(env, maze, 'solo');
    const res = await env.game.resolveTrap(attemptId, player('solo'), {
      trapId: trap.id,
      action: rightAction(trap),
    });
    assert.equal(res.verdict ?? null, null);
    assert.deepEqual(await env.game.titles(maze.id), {
      saviour: null,
      conArtist: null,
    });
  });
});

describe('finish', () => {
  it('accepts a valid run and ranks it; only improvements replace the best', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const slow = await escape(env, maze, 'slowpoke', 60_000);
    assert.equal(slow.finish.rank, 1);
    assert.equal(slow.finish.newBest, true);
    assert.equal(slow.finish.livesUsed, 1);
    const fast = await escape(env, maze, 'speedster');
    assert.equal(fast.finish.rank, 1);
    assert.equal(
      (await env.game.leaderboard(maze, player('slowpoke'))).me?.rank,
      2
    );
    // slowpoke tries again, slower: no new best
    const again = await escape(env, maze, 'slowpoke', 120_000);
    assert.equal(again.finish.newBest, false);
    assert.equal(again.finish.bestMs, slow.finish.ms);
    // speedster improves
    const better = await escape(env, maze, 'speedster', -30_000);
    assert.equal(better.finish.newBest, true);
    assert.ok(better.finish.ms < fast.finish.ms);
    const lb = await env.game.leaderboard(maze, null);
    assert.deepEqual(
      lb.top.map((r) => r.username),
      ['speedster', 'slowpoke']
    );
    assert.equal(lb.me, null);
    const stats = await env.game.progress.stats(maze.id);
    assert.deepEqual(stats, { entered: 2, escaped: 2, deaths: 0 });
  });

  it('breaks time ties by fewer lives used', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const a = await escape(env, maze, 'a1'); // 1 life, 90s
    // b burns a life first, then finishes in exactly the same time
    const b = player('b1');
    const dead = await env.game.startAttempt(maze, b);
    env.advance(90_000);
    const t0 = maze.traps[0];
    assert.ok(t0);
    await env.game.resolveTrap(dead.attemptId, b, {
      trapId: t0.id,
      action: wrongAction(t0),
    });
    const res = await escape(env, maze, 'b1');
    assert.equal(res.finish.ms, a.finish.ms);
    assert.equal(res.finish.livesUsed, 2);
    assert.equal(res.finish.rank, 2);
  });

  it('rejects wrong paths, too-fast runs and unresolved traps', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const p = player('cheat');
    const path = shortestPath(maze);

    const a1 = await env.game.startAttempt(maze, p);
    env.advance(90_000);
    await rejects(
      env.game.finish(a1.attemptId, p, { path: path.slice(1) }),
      400
    ); // wrong start
    await rejects(
      env.game.finish(a1.attemptId, p, { path: [maze.start, maze.exit] }),
      400
    ); // teleport
    await rejects(env.game.finish(a1.attemptId, p, { path: [] }), 400);
    // unresolved traps
    assert.ok(
      path.some((c) => trapAt(maze, c)),
      'test maze path should cross traps'
    );
    await rejects(env.game.finish(a1.attemptId, p, { path }), 400);

    // too fast: resolve everything instantly... the trap calls themselves are refused as too fast
    const a2 = await env.game.startAttempt(maze, p);
    const firstTrap = path
      .map((c) => trapAt(maze, c))
      .find((t) => t !== undefined);
    assert.ok(firstTrap);
    env.advance(100);
    await rejects(
      env.game.resolveTrap(a2.attemptId, p, {
        trapId: firstTrap.id,
        action: rightAction(firstTrap),
      }),
      400
    );
    env.advance(90_000);
    for (const cell of path) {
      const t = trapAt(maze, cell);
      if (t !== undefined)
        await env.game.resolveTrap(a2.attemptId, p, {
          trapId: t.id,
          action: rightAction(t),
        });
    }
    // Now rewind the apparent start: a fresh attempt where traps are resolved late but finish is early is
    // impossible, so check the finish time gate with a trap-free path via a tiny maze-independent check.
    const done = await env.game.finish(a2.attemptId, p, { path });
    assert.ok(done.ms >= 90_000);
    await rejects(
      env.game.finish(a1.attemptId, player('other'), { path }),
      403
    );
  });

  it('refuses a finish that is physically impossible (too fast) but accepts it once enough time passed', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const p = player('flash');
    const path = shortestPath(maze);
    const trapCells = path.filter((c) => trapAt(maze, c) !== undefined);
    const lastTrapStep = path.findIndex(
      (c) => c === trapCells[trapCells.length - 1]
    );
    const { attemptId } = await env.game.startAttempt(maze, p);
    // Just enough time to legitimately reach the last trap, but not the exit.
    env.advance(minPossibleMs(lastTrapStep - 1) + 1);
    for (const cell of path) {
      const t = trapAt(maze, cell);
      if (t !== undefined)
        await env.game.resolveTrap(attemptId, p, {
          trapId: t.id,
          action: rightAction(t),
        });
    }
    assert.ok(
      minPossibleMs(path.length - 1) > minPossibleMs(lastTrapStep - 1) + 1,
      'test precondition'
    );
    await rejects(env.game.finish(attemptId, p, { path }), 400);
    env.advance(minPossibleMs(path.length - 1));
    const done = await env.game.finish(attemptId, p, { path });
    assert.equal(done.rank, 1);
  });

  it('is idempotent for a retried finish', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const { attemptId, finish } = await escape(env, maze, 'retry');
    const again = await env.game.finish(attemptId, player('retry'), {
      path: shortestPath(maze),
    });
    assert.equal(again.ms, finish.ms);
    assert.equal(again.rank, finish.rank);
    assert.equal((await env.game.progress.stats(maze.id)).escaped, 1);
  });

  it('cannot finish a dead attempt', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const p = player('ghosty');
    const { attemptId } = await start(env, maze, 'ghosty');
    const t = maze.traps[0];
    assert.ok(t);
    await env.game.resolveTrap(attemptId, p, {
      trapId: t.id,
      action: wrongAction(t),
    });
    await rejects(
      env.game.finish(attemptId, p, { path: shortestPath(maze) }),
      409
    );
  });
});

describe('ghosts', () => {
  const burnLives = async (
    env: Env,
    maze: MazeFull,
    name: string
  ): Promise<void> => {
    for (let i = 0; i < LIVES_PER_DAY; i++) {
      const { attemptId } = await start(env, maze, name);
      const t = maze.traps[0];
      assert.ok(t);
      await env.game.resolveTrap(attemptId, player(name), {
        trapId: t.id,
        action: wrongAction(t),
      });
    }
  };

  it('are only available at 0 lives left', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const p = player('late');
    await rejects(env.game.ghostMaze(maze, p), 403);
    await rejects(
      env.game.ghostComment(maze, p, { trapId: 0, claim: 'fire' }),
      403
    );
    await rejects(env.game.ghostMaze(maze, null), 401);
    await start(env, maze, 'late');
    await rejects(env.game.ghostMaze(maze, p), 403);
    assert.equal(
      (await env.game.init(maze, p, { subredditName: 's' })).canGhost,
      false
    );
  });

  it('reveal true types once lives are gone, allow one whisper per maze, compute isTrue server side', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const g = player('ghost1');
    await burnLives(env, maze, 'ghost1');
    const init = await env.game.init(maze, g, { subredditName: 's' });
    assert.equal(init.canGhost, true);
    assert.equal(init.livesUsed, 3);
    const view = await env.game.ghostMaze(maze, g);
    assert.deepEqual(view.traps, maze.traps);
    assert.deepEqual(view.done, []);

    const t = maze.traps[0];
    assert.ok(t);
    const lie: TrapType = t.real === 'thorns' ? 'fire' : 'thorns';
    const res = await env.game.ghostComment(maze, g, {
      trapId: t.id,
      claim: lie,
    });
    assert.deepEqual(res.done, [t.id]);
    await rejects(
      env.game.ghostComment(maze, g, { trapId: t.id, claim: t.real }),
      409
    );
    // One whisper per ghost per maze: another trap is refused too.
    const t2 = maze.traps[1];
    assert.ok(t2);
    await rejects(
      env.game.ghostComment(maze, g, { trapId: t2.id, claim: t2.real }),
      409
    );
    assert.equal((await env.game.ghostMaze(maze, g)).whispers[t2.id], 0);
    await rejects(
      env.game.ghostComment(maze, g, { trapId: 999, claim: 'fire' }),
      404
    );
    assert.deepEqual((await env.game.ghostMaze(maze, g)).whispers[t.id], 1);
    assert.deepEqual(
      (await env.game.init(maze, g, { subredditName: 's' })).ghostDone,
      [t.id]
    );

    const comment = await env.game.bubbles.getComment(maze.id, 'c000001');
    assert.equal(comment?.isTrue, false);
    assert.equal(comment?.claim, lie);

    // Ghost comments reach the next runner.
    const next = await env.game.startAttempt(maze, player('newbie'));
    assert.equal(
      next.bubbles.find((b) => b.trapId === t.id)?.username,
      'ghost1'
    );
  });

  it('entering ghost mode gives up a still-open attempt', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const g = player('sneaky');
    await env.game.startAttempt(maze, g);
    await env.game.startAttempt(maze, g);
    const last = await start(env, maze, 'sneaky');
    await env.game.ghostMaze(maze, g);
    const t = maze.traps[0];
    assert.ok(t);
    await rejects(
      env.game.resolveTrap(last.attemptId, g, {
        trapId: t.id,
        action: rightAction(t),
      }),
      409
    );
  });
});

describe('streaks and share', () => {
  it('counts consecutive UTC days on the daily maze', async () => {
    const env = makeEnv();
    const day = async () =>
      env.game.mazes.ensureDailyMaze(
        new Date(env.now()).toISOString().slice(0, 10)
      );
    const p = player('streaky');
    await env.game.startAttempt(await day(), p);
    assert.equal(
      (await env.game.init(await day(), p, { subredditName: 's' })).streak,
      1
    );
    env.advance(3_600_000); // same day -> unchanged
    await env.game.startAttempt(await day(), p);
    assert.equal(
      (await env.game.init(await day(), p, { subredditName: 's' })).streak,
      1
    );
    env.advance(86_400_000);
    await env.game.startAttempt(await day(), p);
    assert.equal(
      (await env.game.init(await day(), p, { subredditName: 's' })).streak,
      2
    );
    env.advance(86_400_000);
    await env.game.startAttempt(await day(), p);
    assert.equal(
      (await env.game.init(await day(), p, { subredditName: 's' })).streak,
      3
    );
    env.advance(2 * 86_400_000); // missed a day: shows 0 until they play, then restarts at 1
    assert.equal(
      (await env.game.init(await day(), p, { subredditName: 's' })).streak,
      0
    );
    await env.game.startAttempt(await day(), p);
    assert.equal(
      (await env.game.init(await day(), p, { subredditName: 's' })).streak,
      1
    );
  });

  it('builds a spoiler-free share comment from the real result, rate limited and rolled back on failure', async () => {
    const env = makeEnv();
    const maze = await env.game.mazes.ensureDailyMaze('2026-12-09');
    const trap = maze.traps[0];
    assert.ok(trap);
    const lie: TrapType = trap.real === 'thorns' ? 'fire' : 'thorns';
    await env.game.seedComment(maze, player('meera_k'), trap.id, lie);
    const me = player('me');
    await rejects(
      env.game.share(maze, me, async () => undefined),
      400
    );
    const dead = await start(env, maze, 'me');
    await env.game.resolveTrap(dead.attemptId, me, {
      trapId: trap.id,
      action: wrongAction(trap),
    });
    const texts: string[] = [];
    await env.game.share(maze, me, async (t) => void texts.push(t));
    assert.equal(
      texts[0],
      `🧱 Trust Me · Dec 9 — ${TRAP_EMOJI[trap.real]} got me · ❤️❤️ left · conned by u/meera_k 😈`
    );
    await rejects(
      env.game.share(maze, me, async () => undefined),
      409
    );

    env.reddit.failComments = true;
    const fin = await escape(env, maze, 'me');
    await assert.rejects(
      env.game.share(maze, me, (t) => env.reddit.submitUserComment('t3_x', t))
    );
    env.reddit.failComments = false;
    await env.game.share(maze, me, (t) =>
      env.reddit.submitUserComment('t3_x', t)
    );
    const last = env.reddit.comments.at(-1);
    assert.ok(last);
    assert.equal(last.runAs, 'USER');
    assert.match(
      last.text,
      /^🧱 Trust Me · Dec 9 — escaped in \d+:\d\d with ❤️$/
    );
    assert.ok(!last.text.includes('\n'));
    assert.ok(fin.finish.ms > 0);
  });

  /** Dies at `trap` (with `claim` whispered over it by `ghost`, if given) and returns the share text. */
  const deathShare = async (
    claimFor: ((t: Trap) => TrapType) | null,
    ghost = 'meera_k'
  ) => {
    const env = makeEnv();
    const maze = await env.game.mazes.ensureDailyMaze('2026-12-09');
    const trap = maze.traps[0];
    assert.ok(trap);
    if (claimFor !== null)
      await env.game.seedComment(maze, player(ghost), trap.id, claimFor(trap));
    const me = player('me');
    const { attemptId } = await start(env, maze, 'me');
    await env.game.resolveTrap(attemptId, me, {
      trapId: trap.id,
      action: wrongAction(trap),
    });
    const texts: string[] = [];
    await env.game.share(maze, me, async (t) => void texts.push(t));
    return { env, maze, me, trap, text: texts[0] ?? '' };
  };

  it('a death by a liar mentions the con artist', async () => {
    const { trap, text } = await deathShare((t) =>
      correctAction(t.real) === 'jump' ? 'thorns' : 'fire'
    );
    assert.equal(
      text,
      `🧱 Trust Me · Dec 9 — ${TRAP_EMOJI[trap.real]} got me · ❤️❤️ left · conned by u/meera_k 😈`
    );
  });

  it('a death ignoring the truth mentions who should have been trusted', async () => {
    const { env, maze, me, trap, text } = await deathShare((t) => t.real);
    assert.equal(
      text,
      `🧱 Trust Me · Dec 9 — ${TRAP_EMOJI[trap.real]} got me · ❤️❤️ left · should have trusted u/meera_k 😇`
    );
    // Same text again: 409; a second death (fewer hearts) is new text and may be shared.
    await rejects(
      env.game.share(maze, me, async () => undefined),
      409
    );
    const again = await start(env, maze, 'me');
    await env.game.resolveTrap(again.attemptId, me, {
      trapId: trap.id,
      action: wrongAction(trap),
    });
    const texts: string[] = [];
    await env.game.share(maze, me, async (t) => void texts.push(t));
    assert.match(
      texts[0] ?? '',
      /· ❤️ left · should have trusted u\/meera_k 😇$/
    );
  });

  it('a death at a trap nobody whispered over mentions nobody', async () => {
    const { trap, text } = await deathShare(null);
    assert.equal(
      text,
      `🧱 Trust Me · Dec 9 — ${TRAP_EMOJI[trap.real]} got me · ❤️❤️ left`
    );
    assert.ok(!text.includes('u/'));
  });

  it('shares results stored before deaths were recorded, and never trusts a stored bad username', async () => {
    const env = makeEnv();
    const maze = await env.game.mazes.ensureDailyMaze('2026-12-09');
    const me = player('me');
    await env.store.set(
      K.result(maze.id, me.uid),
      JSON.stringify({
        escapedMs: null,
        livesUsedAtFinish: 1,
        conned: ['meera_k'],
        saved: [],
      })
    );
    const texts: string[] = [];
    await env.game.share(maze, me, async (t) => void texts.push(t));
    assert.equal(
      texts[0],
      '🧱 Trust Me · Dec 9 — have not escaped yet · conned by u/meera_k 😈'
    );

    const old = parseStoredResult({
      escapedMs: null,
      livesUsedAtFinish: 1,
      conned: [],
      saved: [],
    });
    assert.ok(old);
    assert.equal(old.death, undefined);
    const forged = parseStoredResult({
      escapedMs: null,
      livesUsedAtFinish: 1,
      conned: [],
      saved: [],
      death: {
        real: 'fire',
        ghost: {
          name: 'x y [link](http://evil)',
          claim: 'thorns',
          honest: false,
        },
      },
    });
    assert.deepEqual(forged?.death, { real: 'fire', ghost: null });
    const junk = parseStoredResult({
      escapedMs: null,
      livesUsedAtFinish: 1,
      conned: [],
      saved: [],
      death: { real: 'lava' },
    });
    assert.ok(junk);
    assert.equal(junk.death, undefined);
  });
});
