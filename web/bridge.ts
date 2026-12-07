// Web demo bridge (GitHub Pages build only — never shipped to Reddit).
// Runs the real game server (same Hono /api router + game services) inside the browser on an
// in-memory store persisted to localStorage, and routes the client's fetch('/api/...') calls to it.
import { Hono } from 'hono';
import { createMemoryStore, type MemorySnapshot } from '../src/server/core/memoryStore';
import type { RedditPort } from '../src/server/core/posts';
import { createServices } from '../src/server/core/services';
import { createApiRouter } from '../src/server/routes/api';
import { Rng } from '../src/shared/maze/rng';
import { isMeaningfulDisguise, TRAP_TYPES } from '../src/shared/rules';

// Bump the version whenever the maze generator changes: the store holds the generated daily maze,
// so returning visitors would otherwise keep yesterday's layout rules. The username lives under its
// own key and survives the bump.
const STORE_KEY = 'trustme-web-store-v4';
const LEGACY_STORE_KEYS = ['trustme-web-store-v1', 'trustme-web-store-v2'];
const USER_KEY = 'trustme-web-user';
const SUBREDDIT = 'TrustMeMaze';
const FAKE_GHOSTS = [
  'meera_k',
  'rahul_builds',
  'pixel_nomad',
  'grumpy_gnome',
  'quiet_otter',
  'concrete_cat',
  'hedge_witch',
  'maze_runner_99',
  'fern_gully',
  'dune_runner',
];

const safeGet = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const safeSet = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage full or disabled: the demo still works for this session
  }
};

const isSnapshot = (v: unknown): v is MemorySnapshot =>
  typeof v === 'object' && v !== null && 'v' in v && v.v === 1 && 'entries' in v && Array.isArray(v.entries);

for (const k of LEGACY_STORE_KEYS) {
  try {
    localStorage.removeItem(k);
  } catch {
    // ignore
  }
}

if (new URLSearchParams(location.search).has('reset')) {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    // ignore
  }
}

const store = createMemoryStore();
try {
  const raw = safeGet(STORE_KEY);
  const parsed: unknown = raw === null ? null : JSON.parse(raw);
  if (isSnapshot(parsed)) store.restore(parsed);
} catch {
  // corrupted storage: start fresh
}
const save = (): void => safeSet(STORE_KEY, JSON.stringify(store.snapshot()));

const username = ((): string => {
  const existing = safeGet(USER_KEY);
  if (existing !== null && /^[A-Za-z0-9_-]{3,20}$/.test(existing)) return existing;
  const name = `player_${Math.floor(1000 + Math.random() * 9000)}`;
  safeSet(USER_KEY, name);
  return name;
})();

const day = new Date().toISOString().slice(0, 10);
const postId = `t3_web${day.replaceAll('-', '')}`;
// Date-stamped so the ready banner shows today's date, like the real daily post.
const MAZE_ID = `webday-${day}`;

const reddit: RedditPort = {
  submitPost: async () => ({ id: postId, url: location.href }),
  submitStickyComment: async () => ({ id: 't1_websticky' }),
  editComment: async () => undefined,
  submitUserComment: async () => undefined,
  subscribe: async () => undefined,
};

const { game, posts } = createServices(store, reddit);

const ready = (async (): Promise<void> => {
  const flag = `web:seeded3:${day}`;
  if ((await store.get(flag)) !== undefined) return;
  const maze = await game.mazes.createDemoMaze({ id: MAZE_ID, seed: `trust-me-web-${day}`, day });
  await game.mazes.linkPost(maze.id, postId);
  // A handful of pretend ghosts so bubbles exist on day one (about half of them lie).
  const rng = new Rng(`web-ghosts-${day}`);
  for (const trap of maze.traps) {
    const n = 1 + (trap.id % 2);
    for (let i = 0; i < n; i++) {
      const name = FAKE_GHOSTS[(trap.id * 3 + i) % FAKE_GHOSTS.length] ?? 'meera_k';
      const lies = TRAP_TYPES.filter((t) => isMeaningfulDisguise(trap.real, t));
      const claim = rng.chance(0.5) ? trap.real : rng.pick(lies);
      await game.seedComment(maze, { uid: name, name }, trap.id, claim);
    }
  }
  await store.set(flag, '1');
  save();
})();

const app = new Hono();
app.route(
  '/api',
  createApiRouter({
    game,
    posts,
    reddit,
    request: () => ({
      postId,
      mazeIdHint: MAZE_ID,
      username,
      userId: undefined,
      subredditName: SUBREDDIT,
    }),
  })
);

const nativeFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(raw, location.href);
  const at = url.pathname.indexOf('/api/');
  if (at === -1) return nativeFetch(input, init);
  await ready;
  const target = new URL(url.pathname.slice(at) + url.search, 'https://trust-me.local');
  const request = input instanceof Request ? new Request(target, input) : new Request(target, init);
  // Small, realistic latency so the client's suspense beats behave like on Reddit.
  await new Promise((r) => setTimeout(r, 40));
  const response = await app.fetch(request);
  if (request.method !== 'GET') save();
  return response;
};
