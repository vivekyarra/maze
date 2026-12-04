// Race conditions, input hardening, idempotency and round-trip budgets (senior review pass).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LIVES_PER_DAY } from '../../shared/rules';
import type { MazeFull } from '../../shared/maze/types';
import { GameError } from './errors';
import { K } from './keys';
import { createMemoryStore } from './memoryStore';
import { createServices } from './services';
import type { Store } from './store';
import {
  START_TIME,
  createFakeReddit,
  makeEnv,
  player,
  rightAction,
  shortestPath,
  testMaze,
  trapAt,
  wrongAction,
  type Env,
} from './testkit';
import { createMenuRouter } from '../routes/menu';
import { createSchedulerRouter } from '../routes/scheduler';

const rejects = async (p: Promise<unknown>, status: number): Promise<void> => {
  await assert.rejects(
    p,
    (err: unknown) => err instanceof GameError && err.status === status
  );
};

/** Burns `n` lives with deaths on the first trap. */
const die = async (env: Env, maze: MazeFull, name: string, n: number) => {
  for (let i = 0; i < n; i++) {
    const { attemptId } = await env.game.startAttempt(maze, player(name));
    env.advance(90_000);
    const t = maze.traps[0];
    assert.ok(t);
    await env.game.resolveTrap(attemptId, player(name), {
      trapId: t.id,
      action: wrongAction(t),
    });
  }
};

describe('lives under concurrency', () => {
  it('never exceed 3 with many concurrent starts', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        env.game.startAttempt(maze, player('rush'))
      )
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
    assert.equal(
      await env.game.progress.livesUsed(maze.id, 'uid_rush'),
      LIVES_PER_DAY
    );
    assert.equal(await env.store.get(K.lives(maze.id, 'uid_rush')), '3');
  });

  it('abort reports the refund and the lives now used', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const p = player('abby');
    const { attemptId } = await env.game.startAttempt(maze, p);
    const r = await env.game.abort(attemptId, p);
    assert.deepEqual(r, { status: 'ok', refunded: true, livesUsed: 0 });
    const again = await env.game.abort(attemptId, p);
    assert.deepEqual(again, { status: 'ok', refunded: false, livesUsed: 0 });
  });

  it('a player who has seen the true types can never get a life back (abort racing ghost mode)', async () => {
    for (const order of ['ghost-first', 'abort-first', 'together']) {
      const env = makeEnv();
      const maze = await testMaze(env);
      const p = player('sly');
      await die(env, maze, 'sly', 2);
      // Third life: start, resolve nothing, then try to peek at the truth and get the life back.
      const { attemptId } = await env.game.startAttempt(maze, p);
      let sawTruth = false;
      const ghost = async (): Promise<void> => {
        try {
          await env.game.ghostMaze(maze, p);
          sawTruth = true;
        } catch (err) {
          assert.ok(err instanceof GameError && err.status === 403);
        }
      };
      if (order === 'ghost-first') {
        await ghost();
        await env.game.abort(attemptId, p);
      } else if (order === 'abort-first') {
        await env.game.abort(attemptId, p);
        await ghost();
      } else {
        await Promise.all([ghost(), env.game.abort(attemptId, p)]);
      }
      const used = await env.game.progress.livesUsed(maze.id, p.uid);
      if (sawTruth) assert.equal(used, LIVES_PER_DAY, order);
      if (order === 'ghost-first') assert.ok(sawTruth);
      if (order === 'abort-first') {
        assert.equal(sawTruth, false);
        assert.equal(used, 2);
        // The failed ghost probe did not cost them their future refunds.
        const next = await env.game.startAttempt(maze, p);
        const r = await env.game.abort(next.attemptId, p);
        assert.equal(r.refunded, true);
      }
    }
  });
});

describe('attempt hardening', () => {
  it('rejects malformed attempt ids before touching redis keys', async () => {
    const env = makeEnv();
    const p = player('mallory');
    for (const id of ['lock:x', '../a', '', 'a'.repeat(80), 'nope', 'a1-xyz']) {
      await rejects(
        env.game.resolveTrap(id, p, { trapId: 0, action: 'jump' }),
        404
      );
      await rejects(env.game.finish(id, p, { path: [] }), 404);
      await rejects(env.game.abort(id, p), 404);
    }
    assert.ok(
      env.store.keys().every((k) => !k.startsWith('attempt:lock:')),
      'no lock keys created'
    );
  });

  it('serialises concurrent trap requests: saved is counted exactly once', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const ghost = player('ghosty');
    const path = shortestPath(maze);
    const trap = path.map((c) => trapAt(maze, c)).find((t) => t !== undefined);
    assert.ok(trap);
    await env.game.seedComment(maze, ghost, trap.id, trap.real);
    const p = player('runner');
    const { attemptId } = await env.game.startAttempt(maze, p);
    env.advance(90_000);
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () =>
        env.game.resolveTrap(attemptId, p, {
          trapId: trap.id,
          action: rightAction(trap),
        })
      )
    );
    assert.ok(results.some((r) => r.status === 'fulfilled'));
    for (const r of results)
      if (r.status === 'rejected')
        assert.ok(r.reason instanceof GameError && r.reason.status === 409);
    assert.equal(await env.store.zScore(K.saved(maze.id), ghost.uid), 1);
    // The lock is released afterwards.
    const again = await env.game.resolveTrap(attemptId, p, {
      trapId: trap.id,
      action: rightAction(trap),
    });
    assert.equal(again.survived, true);
    assert.equal(await env.store.zScore(K.saved(maze.id), ghost.uid), 1);
  });

  it('attempt records expire after an hour', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const p = player('slow');
    const { attemptId } = await env.game.startAttempt(maze, p);
    env.advance(3_600_001);
    await rejects(
      env.game.finish(attemptId, p, { path: shortestPath(maze) }),
      404
    );
  });
});

describe('daily posts and sticky', () => {
  it('concurrent creators (scheduler twice + install trigger) all get the one post', async () => {
    const env = makeEnv();
    const slow = env.reddit.submitPost;
    env.reddit.submitPost = async (opts) => {
      await new Promise((r) => setTimeout(r, 60));
      return slow(opts);
    };
    const results = await Promise.all([
      env.posts.ensureDailyPost(),
      env.posts.ensureDailyPost(),
      env.posts.ensureDailyPost(),
    ]);
    assert.equal(env.reddit.posts.length, 1);
    assert.equal(new Set(results.map((r) => r.postId)).size, 1);
    assert.equal(results.filter((r) => r.created).length, 1);
  });

  it("the daily scheduler gives yesterday's sticky a final unthrottled update", async () => {
    const env = makeEnv();
    const day1 = await env.posts.ensureDailyPost();
    const maze = await env.posts.resolveMaze(day1.postId);
    // A saved outcome right after the sticky was written: the throttle swallows the live refresh.
    const ghost = player('kind');
    const trap = shortestPath(maze)
      .map((c) => trapAt(maze, c))
      .find((t) => t !== undefined);
    assert.ok(trap);
    await env.game.seedComment(maze, ghost, trap.id, trap.real);
    const p = player('walker');
    const { attemptId } = await env.game.startAttempt(maze, p);
    env.advance(20_000);
    await env.game.resolveTrap(attemptId, p, {
      trapId: trap.id,
      action: rightAction(trap),
    });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(env.reddit.edits.length, 0, 'throttled');
    env.setTime(START_TIME + 86_400_000);
    const res = await createSchedulerRouter(env.posts).request('/daily-maze', {
      method: 'POST',
    });
    assert.equal(res.status, 200);
    assert.equal(env.reddit.posts.length, 2);
    assert.equal(env.reddit.edits.length, 1);
    assert.match(env.reddit.edits[0]?.text ?? '', /Saviour: u\/kind/);
  });

  it('menu failures come back as a toast (HTTP 200 UiResponse)', async () => {
    const env = makeEnv();
    env.reddit.submitPost = async () => {
      throw new Error('reddit is down');
    };
    const res = await createMenuRouter(env.posts).request('/today', {
      method: 'POST',
    });
    assert.equal(res.status, 200);
    const body: unknown = await res.json();
    assert.deepEqual(body, {
      showToast: {
        text: 'Trust Me: something went wrong, please try again',
        appearance: 'neutral',
      },
    });
  });
});

/** Store wrapper that delays every call, so elapsed time / delay = sequential round trips. */
const slowStore = (inner: Store, delayMs: number): Store => {
  const wait = (): Promise<void> => new Promise((r) => setTimeout(r, delayMs));
  return {
    get: async (k) => (await wait(), inner.get(k)),
    mGet: async (k) => (await wait(), inner.mGet(k)),
    set: async (k, v, o) => (await wait(), inner.set(k, v, o)),
    del: async (...k) => (await wait(), inner.del(...k)),
    incrBy: async (k, v) => (await wait(), inner.incrBy(k, v)),
    expire: async (k, s) => (await wait(), inner.expire(k, s)),
    hGet: async (k, f) => (await wait(), inner.hGet(k, f)),
    hGetAll: async (k) => (await wait(), inner.hGetAll(k)),
    hMGet: async (k, f) => (await wait(), inner.hMGet(k, f)),
    hSet: async (k, f) => (await wait(), inner.hSet(k, f)),
    hSetNX: async (k, f, v) => (await wait(), inner.hSetNX(k, f, v)),
    hIncrBy: async (k, f, v) => (await wait(), inner.hIncrBy(k, f, v)),
    hDel: async (k, f) => (await wait(), inner.hDel(k, f)),
    zAdd: async (k, ...m) => (await wait(), inner.zAdd(k, ...m)),
    zRange: async (k, a, b, o) => (await wait(), inner.zRange(k, a, b, o)),
    zScore: async (k, m) => (await wait(), inner.zScore(k, m)),
    zRank: async (k, m) => (await wait(), inner.zRank(k, m)),
    zIncrBy: async (k, m, v) => (await wait(), inner.zIncrBy(k, m, v)),
    zCard: async (k) => (await wait(), inner.zCard(k)),
    zRem: async (k, m) => (await wait(), inner.zRem(k, m)),
  };
};

describe('round-trip budget (critical path to "walking within 5 s")', () => {
  it('init, start and trap stay within a few sequential redis round trips', async () => {
    const DELAY = 25;
    let t = START_TIME;
    const store = createMemoryStore(() => t);
    const { game, posts } = createServices(
      slowStore(store, DELAY),
      createFakeReddit(),
      () => t
    );
    const post = await posts.ensureDailyPost();
    const maze = await posts.resolveMaze(post.postId); // warms the maze cache
    const ghost = player('g');
    for (const trap of maze.traps)
      await game.seedComment(maze, ghost, trap.id, trap.real);
    const p = player('timed');
    const depth = async (fn: () => Promise<unknown>): Promise<number> => {
      const t0 = performance.now();
      await fn();
      return Math.round((performance.now() - t0) / DELAY);
    };
    const initDepth = await depth(async () => {
      const m = await posts.resolveMaze(post.postId);
      await game.init(m, p, { subredditName: 's' });
    });
    let attemptId = '';
    const startDepth = await depth(async () => {
      const m = await posts.resolveMaze(post.postId);
      attemptId = (await game.startAttempt(m, p)).attemptId;
    });
    t += 90_000;
    const trap = shortestPath(maze)
      .map((c) => trapAt(maze, c))
      .find((x) => x !== undefined);
    assert.ok(trap);
    const trapDepth = await depth(() =>
      game.resolveTrap(attemptId, p, {
        trapId: trap.id,
        action: rightAction(trap),
      })
    );
    assert.ok(initDepth <= 3, `init depth ${initDepth}`);
    assert.ok(startDepth <= 8, `start depth ${startDepth}`);
    assert.ok(trapDepth <= 5, `trap depth ${trapDepth}`);
  });
});
