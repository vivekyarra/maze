import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import { createApiRouter } from './api';
import type { RequestInfo } from './http';
import { createMenuRouter } from './menu';
import { createSchedulerRouter } from './scheduler';
import { createTriggersRouter } from './triggers';
import {
  makeEnv,
  shortestPath,
  trapAt,
  rightAction,
  type Env,
} from '../core/testkit';

type Who = { username: string | undefined };

const setup = (env: Env, who: Who) => {
  const info: RequestInfo = {
    postId: undefined,
    mazeIdHint: undefined,
    username: who.username,
    userId: undefined,
    subredditName: 'trustmemaze',
  };
  const app: Hono = createApiRouter({
    game: env.game,
    posts: env.posts,
    reddit: env.reddit,
    request: () => ({ ...info, username: who.username }),
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json: unknown = await res.json();
    return { status: res.status, json };
  };
  return { call, who };
};

const field = (json: unknown, key: string): unknown =>
  typeof json === 'object' && json !== null && key in json
    ? Object.entries(json).find(([k]) => k === key)?.[1]
    : undefined;

describe('api routes', () => {
  it('serves init without leaking real trap types, falling back to today for unknown posts', async () => {
    const env = makeEnv();
    const { call } = setup(env, { username: 'alice' });
    const res = await call('GET', '/init');
    assert.equal(res.status, 200);
    assert.equal(field(res.json, 'username'), 'alice');
    assert.equal(field(res.json, 'dateLabel'), 'Dec 9');
    assert.ok(!JSON.stringify(res.json).includes('"real"'));
    const anon = await setup(env, { username: undefined }).call('GET', '/init');
    assert.equal(field(anon.json, 'loggedIn'), false);
    assert.equal(field(anon.json, 'username'), 'anonymous');
  });

  it('maps errors to ApiError JSON with proper statuses', async () => {
    const env = makeEnv();
    const { call } = setup(env, { username: 'alice' });
    const anon = setup(env, { username: undefined });
    const a = await anon.call('POST', '/attempt/start');
    assert.equal(a.status, 401);
    assert.deepEqual(a.json, {
      status: 'error',
      message: 'Log in to Reddit to play',
    });
    assert.equal(
      (await call('POST', '/attempt/nope/trap', { trapId: 1, action: 'jump' }))
        .status,
      404
    );
    assert.equal(
      (
        await call('POST', '/attempt/nope/trap', {
          trapId: 'x',
          action: 'jump',
        })
      ).status,
      400
    );
    assert.equal(
      (await call('POST', '/attempt/nope/trap', { trapId: 1, action: 'fly' }))
        .status,
      400
    );
    assert.equal(
      (await call('POST', '/attempt/nope/finish', { path: 'nope' })).status,
      400
    );
    assert.equal(
      (await call('POST', '/attempt/nope/finish', { path: [{ x: 'a', y: 1 }] }))
        .status,
      400
    );
    assert.equal(
      (await call('POST', '/ghost/comment', { trapId: 1, claim: 'lava' }))
        .status,
      400
    );
    assert.equal((await call('GET', '/ghost/maze')).status, 403);
    assert.equal((await call('GET', '/missing')).status, 404);
    assert.equal((await call('POST', '/share')).status, 400);
  });

  it('plays a full round over HTTP: start, trap, finish, leaderboard, share, subscribe', async () => {
    const env = makeEnv();
    const { call } = setup(env, { username: 'alice' });
    const start = await call('POST', '/attempt/start');
    assert.equal(start.status, 200);
    const id = String(field(start.json, 'attemptId'));
    assert.ok(!JSON.stringify(start.json).includes('"real"'));
    env.advance(90_000);
    const maze = await env.posts.resolveMaze(undefined);
    const path = shortestPath(maze);
    for (const c of path) {
      const t = trapAt(maze, c);
      if (t === undefined) continue;
      const r = await call('POST', `/attempt/${id}/trap`, {
        trapId: t.id,
        action: rightAction(t),
      });
      assert.equal(r.status, 200);
      assert.equal(field(r.json, 'survived'), true);
      assert.equal(field(r.json, 'trueType'), t.real);
    }
    const bad = await call('POST', `/attempt/${id}/finish`, {
      path: path.slice(1),
    });
    assert.equal(bad.status, 400);
    const fin = await call('POST', `/attempt/${id}/finish`, { path });
    assert.equal(fin.status, 200);
    assert.equal(field(fin.json, 'rank'), 1);
    const lb = await call('GET', '/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(field(field(lb.json, 'me'), 'username'), 'alice');
    // share needs a postId; the fake request has none
    assert.equal(
      (await call('POST', '/share', { text: 'ignored' })).status,
      400
    );
    const sub = await call('POST', '/subscribe');
    assert.equal(sub.status, 200);
    assert.equal(env.reddit.subscribed, 1);
    const init = await call('GET', '/init');
    assert.equal(field(init.json, 'isSubscribed'), true);
    assert.equal(field(init.json, 'bestMs'), field(fin.json, 'ms'));
  });
});

describe('internal routes', () => {
  it('menu, scheduler and trigger create the daily post idempotently and return UiResponse / ok', async () => {
    const env = makeEnv();
    const menu = createMenuRouter(env.posts);
    const sched = createSchedulerRouter(env.posts);
    const trig = createTriggersRouter(env.posts);
    const a = await menu.request('/today', { method: 'POST' });
    assert.equal(a.status, 200);
    const body: unknown = await a.json();
    assert.match(
      String(field(body, 'navigateTo')),
      /^https:\/\/www\.reddit\.com\/comments\//
    );
    assert.equal(field(field(body, 'showToast'), 'appearance'), 'success');
    assert.equal(
      (await sched.request('/daily-maze', { method: 'POST' })).status,
      200
    );
    assert.equal(
      (await trig.request('/on-app-install', { method: 'POST' })).status,
      200
    );
    assert.equal(env.reddit.posts.length, 1);
    const demo = await menu.request('/demo', { method: 'POST' });
    assert.equal(demo.status, 200);
    assert.equal(env.reddit.posts.length, 2);
  });

  it('report failures as ApiError 500 without throwing', async () => {
    const env = makeEnv();
    env.reddit.submitPost = async () => {
      throw new Error('reddit is down');
    };
    const res = await createSchedulerRouter(env.posts).request('/daily-maze', {
      method: 'POST',
    });
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), {
      status: 'error',
      message: 'Something went wrong on the server',
    });
  });
});
