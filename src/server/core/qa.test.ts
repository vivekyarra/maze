// QA pass: reload-resume, refund abuse, re-crossing deaths, subscribe idempotence, UTC rollover.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { MazeFull } from '../../shared/maze/types';
import { createApiRouter } from '../routes/api';
import { K } from './keys';
import { utcDay } from './time';
import {
  makeEnv,
  player,
  rightAction,
  testMaze,
  wrongAction,
  type Env,
} from './testkit';

/** Seeds two whispers on every trap so start/abort cycling would see different bubbles. */
const seedTwo = async (env: Env, maze: MazeFull): Promise<void> => {
  for (const t of maze.traps) {
    await env.game.seedComment(maze, player('g1'), t.id, t.real);
    await env.game.seedComment(maze, player('g2'), t.id, t.real);
  }
};

const firstTrap = (maze: MazeFull) => {
  const t = maze.traps[0];
  assert.ok(t);
  return t;
};

describe('refunds', () => {
  it('start + abort cycling serves the same bubbles again (no free whisper shuffle)', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    await seedTwo(env, maze);
    const p = player('cycler');
    const first = await env.game.startAttempt(maze, p);
    const r = await env.game.abort(first.attemptId, p);
    assert.equal(r.refunded, true);
    const second = await env.game.startAttempt(maze, p);
    assert.deepEqual(
      second.bubbles.map((b) => b.commentId),
      first.bubbles.map((b) => b.commentId)
    );
    // the reserve is used once: a run that ends normally does not pin the bubbles
    assert.equal(await env.store.get(K.reserve(maze.id, p.uid)), undefined);
  });

  it('caps life refunds per maze', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const p = player('quitter');
    const outcomes: boolean[] = [];
    for (let i = 0; i < 5; i++) {
      const { attemptId } = await env.game.startAttempt(maze, p);
      outcomes.push((await env.game.abort(attemptId, p)).refunded);
    }
    assert.deepEqual(outcomes, [true, true, true, false, false]);
    assert.equal(await env.game.progress.livesUsed(maze.id, p.uid), 2);
  });
});

describe('resume after reload', () => {
  it('init offers the open run with the server-measured elapsed time', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const p = player('reloader');
    const start = await env.game.startAttempt(maze, p);
    env.advance(12_345);
    const init = await env.game.init(maze, p, { subredditName: 's' });
    assert.ok(init.active);
    assert.equal(init.active.attemptId, start.attemptId);
    assert.equal(init.active.elapsedMs, 12_345);
    assert.deepEqual(init.active.bubbles, start.bubbles);
    assert.equal(init.livesUsed, 1);
    // nobody else sees it
    const other = await env.game.init(maze, player('other'), {
      subredditName: 's',
    });
    assert.equal(other.active, undefined);
    const anon = await env.game.init(maze, null, { subredditName: 's' });
    assert.equal(anon.active, undefined);
  });

  it('a dead, finished, aborted or stale run is never offered', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const t = firstTrap(maze);
    const p = player('done');
    const a = await env.game.startAttempt(maze, p);
    env.advance(120_000);
    await env.game.resolveTrap(a.attemptId, p, {
      trapId: t.id,
      action: wrongAction(t),
    });
    assert.equal(
      (await env.game.init(maze, p, { subredditName: 's' })).active,
      undefined
    );

    const b = await env.game.startAttempt(maze, p);
    await env.game.abort(b.attemptId, p);
    assert.equal(
      (await env.game.init(maze, p, { subredditName: 's' })).active,
      undefined
    );

    await env.game.startAttempt(maze, p);
    env.advance(59 * 60_000);
    assert.equal(
      (await env.game.init(maze, p, { subredditName: 's' })).active,
      undefined
    );
  });

  it('the resumed run still works: re-crossing a resolved trap needs the right move again', async () => {
    const env = makeEnv();
    const maze = await testMaze(env);
    const t = firstTrap(maze);
    const p = player('again');
    const { attemptId } = await env.game.startAttempt(maze, p);
    env.advance(120_000);
    const ok = await env.game.resolveTrap(attemptId, p, {
      trapId: t.id,
      action: rightAction(t),
    });
    assert.equal(ok.survived, true);
    // "reload": back at the entrance, same attempt, the trap again — wrong this time
    const again = await env.game.resolveTrap(attemptId, p, {
      trapId: t.id,
      action: wrongAction(t),
    });
    assert.equal(again.survived, false);
    assert.ok(again.summary);
    // the death is recorded like any other: stats + a shareable result
    assert.equal((await env.game.progress.stats(maze.id)).deaths, 1);
    let posted = '';
    await env.game.share(maze, p, async (text) => {
      posted = text;
    });
    assert.match(posted, /^🧱 Trust Me · Demo — (🔥|🕳️|🌿) got me · (❤️)+ left/);
  });
});

describe('subscribe', () => {
  it('calls Reddit once, however often the button is pressed', async () => {
    const env = makeEnv();
    const app = createApiRouter({
      game: env.game,
      posts: env.posts,
      reddit: env.reddit,
      request: () => ({
        postId: undefined,
        mazeIdHint: undefined,
        username: 'joiner',
        userId: undefined,
        subredditName: 's',
      }),
    });
    for (let i = 0; i < 4; i++) {
      const res = await app.request('/subscribe', { method: 'POST' });
      assert.equal(res.status, 200);
    }
    assert.equal(env.reddit.subscribed, 1);
  });
});

describe('UTC day rollover', () => {
  it('a run started before midnight finishes on the same maze; the streak follows the UTC day', async () => {
    const env = makeEnv();
    env.setTime(Date.UTC(2026, 11, 9, 23, 59, 30));
    const today = await env.game.mazes.ensureDailyMaze(utcDay(env.now()));
    assert.equal(today.day, '2026-12-09');
    const p = player('owl');
    await env.game.startAttempt(today, p);
    assert.equal(await env.game.progress.currentStreak(p.uid, '2026-12-09'), 1);
    env.setTime(Date.UTC(2026, 11, 10, 0, 0, 30));
    // after midnight the fallback maze is the new day's, the old one keeps its own lives
    const resolved = await env.posts.resolveMaze(undefined);
    assert.equal(resolved.day, '2026-12-10');
    assert.notEqual(resolved.id, today.id);
    assert.equal(await env.game.progress.livesUsed(resolved.id, p.uid), 0);
    assert.equal(await env.game.progress.livesUsed(today.id, p.uid), 1);
    // yesterday's play keeps the streak alive today; playing yesterday's maze today does not extend it
    assert.equal(await env.game.progress.currentStreak(p.uid, '2026-12-10'), 1);
    await env.game.startAttempt(today, p);
    assert.equal(await env.game.progress.currentStreak(p.uid, '2026-12-10'), 1);
    await env.game.startAttempt(resolved, p);
    assert.equal(await env.game.progress.currentStreak(p.uid, '2026-12-10'), 2);
  });
});
