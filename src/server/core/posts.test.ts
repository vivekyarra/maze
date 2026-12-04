import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GameError } from './errors';
import { postTitle, stickyText } from './posts';
import { makeEnv, player, rightAction, wrongAction } from './testkit';

describe('posts', () => {
  it('creates the daily post once (idempotent, even concurrently) with the spec title and a sticky comment', async () => {
    const env = makeEnv();
    const results = await Promise.allSettled([
      env.posts.ensureDailyPost(),
      env.posts.ensureDailyPost(),
    ]);
    assert.ok(results.some((r) => r.status === 'fulfilled'));
    const again = await env.posts.ensureDailyPost();
    assert.equal(again.created, false);
    assert.equal(env.reddit.posts.length, 1);
    const post = env.reddit.posts[0];
    assert.ok(post);
    assert.match(post.title, /^🧱 Trust Me — Maze of Dec 9: The \S+ \S+$/);
    assert.equal(env.reddit.comments.length, 1);
    assert.equal(env.reddit.comments[0]?.runAs, 'APP');
    assert.match(
      env.reddit.comments[0]?.text ?? '',
      /^Who conned you today\? Tell the maze 👇/
    );
    // link both ways
    assert.equal(
      await env.game.mazes.mazeIdForPost(again.postId),
      again.mazeId
    );
    assert.equal(
      await env.game.mazes.postIdForMaze(again.mazeId),
      again.postId
    );
    const maze = await env.posts.resolveMaze(again.postId);
    assert.equal(maze.id, again.mazeId);
    assert.equal(maze.day, '2026-12-09');
  });

  it('creates demo posts with their own maze, and falls back to today for unknown posts', async () => {
    const env = makeEnv();
    const a = await env.posts.createDemoPost();
    const b = await env.posts.createDemoPost();
    assert.notEqual(a.mazeId, b.mazeId);
    const demo = await env.game.mazes.getMaze(a.mazeId);
    assert.equal(demo?.day, undefined);
    assert.match(
      postTitle(demo ?? (await env.game.mazes.createDemoMaze())),
      /Demo Maze/
    );
    const unknown = await env.posts.resolveMaze('t3_unknown');
    assert.equal(unknown.day, '2026-12-09');
    const hinted = await env.posts.resolveMaze('t3_unknown', a.mazeId);
    assert.equal(hinted.id, a.mazeId);
  });

  it('keeps the same secret across daily mazes and differs per day', async () => {
    const env = makeEnv();
    const d1 = await env.game.mazes.ensureDailyMaze('2026-12-09');
    const d2 = await env.game.mazes.ensureDailyMaze('2026-12-10');
    assert.deepEqual(await env.game.mazes.ensureDailyMaze('2026-12-09'), d1);
    assert.notDeepEqual(d1.open, d2.open);
    await assert.rejects(
      env.game.mazes.ensureDailyMaze('nope'),
      (e: unknown) => e instanceof GameError && e.status === 400
    );
  });

  it('edits the sticky comment when the titles change (throttled)', async () => {
    const env = makeEnv();
    const post = await env.posts.ensureDailyPost();
    const maze = await env.posts.resolveMaze(post.postId);
    const trap = maze.traps[0];
    assert.ok(trap);
    await env.game.seedComment(maze, player('angel'), trap.id, trap.real);
    env.advance(60_000);
    const p = player('runner');
    const { attemptId } = await env.game.startAttempt(maze, p);
    env.advance(90_000);
    await env.game.resolveTrap(attemptId, p, {
      trapId: trap.id,
      action: rightAction(trap),
    });
    await new Promise((r) => setTimeout(r, 20)); // fire-and-forget hook
    assert.equal(env.reddit.edits.length, 1);
    assert.match(
      env.reddit.edits[0]?.text ?? '',
      /Today's Saviour: u\/angel \(1 saved\)/
    );
    // a second change right away is throttled
    await env.game.seedComment(
      maze,
      player('devil'),
      trap.id,
      trap.real === 'thorns' ? 'fire' : 'thorns'
    );
    const q = player('runner2');
    const second = await env.game.startAttempt(maze, q);
    env.advance(8_000);
    // runner2 gets the unused comment (devil's lie) and follows it into death
    await env.game.resolveTrap(second.attemptId, q, {
      trapId: trap.id,
      action: wrongAction(trap),
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(env.reddit.edits.length, 1, 'throttled');
    env.advance(31_000);
    await env.posts.refreshSticky(maze.id);
    assert.equal(env.reddit.edits.length, 2);
    assert.match(env.reddit.edits[1]?.text ?? '', /Con Artist: u\/devil/);
  });

  it('formats sticky text safely', () => {
    assert.match(
      stickyText({ saviour: null, conArtist: null }),
      /Be the first/
    );
    assert.match(
      stickyText({
        saviour: { username: 'bad name!', count: 2 },
        conArtist: null,
      }),
      /mysterious ghost/
    );
  });
});
