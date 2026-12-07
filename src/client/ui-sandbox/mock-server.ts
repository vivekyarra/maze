// In-page fake of the /api server for the UI sandbox. Installs a window.fetch override.
import type {
  Bubble,
  FinishResponse,
  GhostMazeResponse,
  InitResponse,
  LeaderboardResponse,
  StartAttemptResponse,
  Titles,
  TrapResponse,
  TrapVerdict,
} from '../../shared/api';
import { toRunnerMaze } from '../../shared/maze/types';
import { correctAction, survives, type Action, type TrapType } from '../../shared/rules';
import { mockMaze } from './mock-maze';

export const params = new URLSearchParams(window.location.search);
const num = (k: string, d: number): number => {
  const v = params.get(k);
  return v === null ? d : Number(v);
};

const full = mockMaze();
const NAMES = ['meera_k', 'rahul', 'quietfox', 'TheRealDanBot', 'saltandsand', 'pixelmonk', 'oolong_tea', 'nightjar'];

type MockState = {
  livesUsed: number;
  bestMs: number | null;
  subscribed: boolean;
  attempt: number;
  bubbles: Map<number, Bubble>;
  verdicts: TrapVerdict[];
  ghostDone: number[];
};
const state: MockState = {
  livesUsed: num('lives', 0),
  bestMs: params.get('best') === null ? null : num('best', 161300),
  subscribed: params.get('sub') === '1',
  attempt: 0,
  bubbles: new Map<number, Bubble>(),
  verdicts: [],
  ghostDone: [],
};

const titles = (): Titles =>
  params.get('titles') === '0'
    ? { saviour: null, conArtist: null }
    : { saviour: { username: 'rahul', count: 14 }, conArtist: { username: 'meera_k', count: 9 } };

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const verdictFor = (trapId: number, action: Action, real: TrapType): TrapVerdict | null => {
  const b = state.bubbles.get(trapId);
  if (!b) return null;
  const honest = b.claim === real;
  const ok = survives(real, action);
  const outcome: TrapVerdict['outcome'] = honest && ok ? 'saved' : !honest && !ok ? 'conned' : 'neutral';
  return { trapId, username: b.username, isHouse: b.isHouse, claim: b.claim, honest, outcome };
};

const routes = async (method: string, path: string, body: unknown): Promise<Response> => {
  const fail = params.get('fail') ?? '';
  if (path === '/api/init') {
    await sleep(num('delay', 250));
    if (fail === 'init') return json({ status: 'error', message: 'boom' }, 503);
    const r: InitResponse = {
      status: 'ok',
      username: 'you_there',
      loggedIn: true,
      mazeId: full.id,
      maze: toRunnerMaze(full),
      livesUsed: state.livesUsed,
      livesTotal: 3,
      bestMs: state.bestMs,
      stats: { entered: num('entered', 318), escaped: num('escaped', 41), deaths: 702 },
      titles: titles(),
      streak: num('streak', 4),
      isSubscribed: state.subscribed,
      subredditName: 'TrustMeMaze',
      dateLabel: 'Dec 9',
      canGhost: state.livesUsed >= 3,
      ghostDone: state.ghostDone,
    };
    return json(r);
  }
  if (path === '/api/attempt/start' && method === 'POST') {
    await sleep(120);
    if (state.livesUsed >= 3) return json({ status: 'error', message: 'No lives left' }, 403);
    state.livesUsed++;
    state.attempt++;
    state.verdicts = [];
    state.bubbles.clear();
    // ?bare=1,3 leaves those trap ids without a whisper (an empty-trap death).
    const bare = new Set((params.get('bare') ?? '').split(',').filter(Boolean).map(Number));
    full.traps.forEach((t, i) => {
      if (bare.has(t.id)) return;
      const house = i === 4;
      const lie = i % 3 === 1;
      const claim: TrapType = lie ? (correctAction(t.real) === 'jump' ? 'thorns' : 'fire') : t.real;
      state.bubbles.set(t.id, {
        trapId: t.id,
        commentId: house ? `house:${t.id}` : `c${i}`,
        username: house ? 'The Old Keeper' : (NAMES[i % NAMES.length] ?? 'x'),
        claim,
        isHouse: house,
      });
    });
    const r: StartAttemptResponse = {
      status: 'ok',
      attemptId: `att${state.attempt}`,
      bubbles: [...state.bubbles.values()],
      livesUsed: state.livesUsed,
      startedAt: Date.now(),
    };
    return json(r);
  }
  const trapM = /^\/api\/attempt\/([^/]+)\/trap$/.exec(path);
  if (trapM) {
    await sleep(num('lat', 120));
    if (fail === 'trap') throw new TypeError('Failed to fetch');
    const req = typeof body === 'object' && body !== null ? body : {};
    const trapId = 'trapId' in req && typeof req.trapId === 'number' ? req.trapId : 0;
    const action: Action = 'action' in req && (req.action === 'jump' || req.action === 'roll') ? req.action : 'none';
    const trap = full.traps.find((t) => t.id === trapId);
    if (!trap) return json({ status: 'error', message: 'no trap' }, 400);
    const ok = survives(trap.real, action);
    const v = verdictFor(trapId, action, trap.real);
    if (v) state.verdicts.push(v);
    const r: TrapResponse = {
      status: 'ok',
      survived: ok,
      trueType: trap.real,
      verdict: v,
      summary: ok ? null : { verdicts: state.verdicts, livesUsed: state.livesUsed, titles: titles(), streak: 4 },
    };
    return json(r);
  }
  if (/^\/api\/attempt\/[^/]+\/finish$/.test(path)) {
    await sleep(num('finlat', 200));
    if (fail === 'finish') return json({ status: 'error', message: 'nope' }, 500);
    const ms = num('ms', 161300);
    const newBest = state.bestMs === null || ms < state.bestMs;
    if (newBest) state.bestMs = ms;
    const r: FinishResponse = {
      status: 'ok',
      ms,
      rank: num('rank', 4),
      newBest,
      bestMs: state.bestMs ?? ms,
      livesUsed: state.livesUsed,
      verdicts: state.verdicts,
      titles: titles(),
      streak: 5,
    };
    return json(r);
  }
  if (/^\/api\/attempt\/[^/]+\/abort$/.test(path)) {
    const refunded = state.verdicts.length === 0 && params.get('refund') !== '0';
    if (refunded) state.livesUsed = Math.max(0, state.livesUsed - 1);
    return json({ status: 'ok', refunded, livesUsed: state.livesUsed });
  }
  if (path === '/api/leaderboard') {
    await sleep(300);
    const n = num('lbsize', 10);
    const r: LeaderboardResponse = {
      status: 'ok',
      top: Array.from({ length: n }, (_, i) => ({
        rank: i + 1,
        username: i === 2 ? 'a_really_long_username_here' : `${NAMES[i % NAMES.length] ?? 'x'}${i > 7 ? i : ''}`,
        ms: 98000 + i * 7311 + i * i * 900,
        livesUsed: 1 + (i % 3),
      })),
      me: params.get('me') === '0' ? null : { rank: 23, username: 'you_there', ms: 191200, livesUsed: 2 },
      titles: titles(),
      stats: { entered: 318, escaped: 41, deaths: 702 },
    };
    return json(r);
  }
  if (path === '/api/ghost/maze') {
    await sleep(200);
    const r: GhostMazeResponse = {
      status: 'ok',
      traps: full.traps,
      done: state.ghostDone,
      whispers: Object.fromEntries(full.traps.map((t, i) => [t.id, (i * 3) % 7])),
    };
    return json(r);
  }
  if (path === '/api/ghost/comment') {
    await sleep(80);
    const req = typeof body === 'object' && body !== null ? body : {};
    const trapId = 'trapId' in req && typeof req.trapId === 'number' ? req.trapId : -1;
    if (state.ghostDone.length > 0) return json({ status: 'error', message: 'You already left your whisper in this maze' }, 409);
    state.ghostDone.push(trapId);
    return json({ status: 'ok', trapId, done: state.ghostDone });
  }
  if (path === '/api/share' || path === '/api/subscribe') {
    await sleep(250);
    if (path === '/api/subscribe') state.subscribed = true;
    return json({ status: 'ok' });
  }
  return json({ status: 'error', message: `no route ${path}` }, 404);
};

export const installMockServer = (): void => {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, window.location.href).pathname;
    if (!path.startsWith('/api/')) return realFetch(input, init);
    let body: unknown = undefined;
    if (typeof init?.body === 'string') body = JSON.parse(init.body);
    return routes(init?.method ?? 'GET', path, body);
  };
};

export const mockFullMaze = full;
