// Local dev server: serves the built client (dist/client) and mounts the real /api router on an
// in-memory store with a fake Reddit context. No Devvit runtime needed.
//
//   npx vite build && npx tsx tools/local-server.ts      (PORT=5173 by default)
//
// Who am I?  `x-user` header, else `?user=name` (also stored in a cookie), else the `user` cookie,
// else "local_player". Open /?user=alice and /?user=bob in two browsers/profiles to test ghost flows.
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import {
  correctAction,
  isMeaningfulDisguise,
  TRAP_TYPES,
} from '../src/shared/rules';
import { shortestRoute } from '../src/shared/maze/quality';
import { Rng } from '../src/shared/maze/rng';
import { createMemoryStore } from '../src/server/core/memoryStore';
import type { RedditPort } from '../src/server/core/posts';
import { createServices } from '../src/server/core/services';
import { createApiRouter } from '../src/server/routes/api';
import type { RequestInfo } from '../src/server/routes/http';
import { createMenuRouter } from '../src/server/routes/menu';
import { createSchedulerRouter } from '../src/server/routes/scheduler';
import { createTriggersRouter } from '../src/server/routes/triggers';

const PORT = Number(process.env['PORT'] ?? 5173);
const DIST_CLIENT = path.resolve(import.meta.dirname, '..', 'dist', 'client');
const LOCAL_POST_ID = 't3_localdemo';
const LOCAL_SUBREDDIT = 'TrustMeMaze';
const USERNAME_RE = /^[A-Za-z0-9_-]{3,20}$/;

const reddit: RedditPort = {
  submitPost: async ({ title, mazeId }) => {
    console.log(`[fake reddit] post "${title}" (${mazeId})`);
    return { id: LOCAL_POST_ID, url: `http://localhost:${PORT}/` };
  },
  submitStickyComment: async (postId, text) => {
    console.log(`[fake reddit] sticky on ${postId}:\n${text}`);
    return { id: 't1_localsticky' };
  },
  editComment: async (commentId, text) => {
    console.log(`[fake reddit] edit ${commentId}:\n${text}`);
  },
  submitUserComment: async (postId, text) => {
    console.log(`[fake reddit] user comment on ${postId}: ${text}`);
  },
  subscribe: async () => {
    console.log('[fake reddit] subscribed');
  },
};

const store = createMemoryStore();
const { game, posts } = createServices(store, reddit);

const FAKE_GHOSTS = [
  'meera_k',
  'rahul_builds',
  'pixel_nomad',
  'grumpy_gnome',
  'sandy_toes',
  'concrete_cat',
  'hedge_witch',
  'maze_runner_99',
  'quiet_otter',
  'fern_gully',
];

const seedDemoMaze = async (): Promise<void> => {
  const maze = await game.mazes.createDemoMaze({
    id: 'demo-local',
    seed: 'trust-me-local-demo',
  });
  await game.mazes.linkPost(maze.id, LOCAL_POST_ID);
  const rng = new Rng('local-ghosts');
  let count = 0;
  for (const trap of maze.traps) {
    // ~1.5 whispers per trap, about half honest
    const n = trap.id % 2 === 0 ? 2 : 1;
    for (let i = 0; i < n && count < 18; i++) {
      const name =
        FAKE_GHOSTS[(trap.id * 3 + i) % FAKE_GHOSTS.length] ?? 'meera_k';
      const lies = TRAP_TYPES.filter((t) => isMeaningfulDisguise(trap.real, t));
      const claim = rng.chance(0.5) ? trap.real : rng.pick(lies);
      await game.seedComment(maze, { uid: name, name }, trap.id, claim);
      count++;
    }
  }
  console.log(
    `Seeded ${count} ghost comments on "${maze.name}" (${maze.traps.length} traps)`
  );
};

const userFrom = (c: Context): string => {
  const candidates = [
    c.req.header('x-user'),
    c.req.query('user'),
    getCookie(c, 'user'),
  ];
  for (const name of candidates)
    if (name !== undefined && USERNAME_RE.test(name)) return name;
  return 'local_player';
};

const requestInfo = (c: Context): RequestInfo => {
  const username = userFrom(c);
  return {
    postId: LOCAL_POST_ID,
    mazeIdHint: undefined,
    username,
    userId: undefined,
    subredditName: LOCAL_SUBREDDIT,
  };
};

const app = new Hono();

// Remember ?user=name in a cookie so the page's fetch('/api/...') calls keep the identity.
app.use('*', async (c, next) => {
  const q = c.req.query('user');
  if (q !== undefined && USERNAME_RE.test(q))
    setCookie(c, 'user', q, { path: '/', sameSite: 'Lax' });
  await next();
});

const internal = new Hono();
internal.route('/menu', createMenuRouter(posts));
internal.route('/scheduler', createSchedulerRouter(posts));
internal.route('/triggers', createTriggersRouter(posts));

app.route(
  '/api',
  createApiRouter({ game, posts, reddit, request: requestInfo })
);
app.route('/internal', internal);

// DEBUG ONLY (this file is never bundled into the Devvit server): the local demo maze's shortest route
// and the action that survives each trap on it, for end-to-end smoke tests with curl.
app.get('/__debug/solution', async (c) => {
  const maze = await posts.resolveMaze(LOCAL_POST_ID);
  const route = shortestRoute(maze).map((i) => ({
    x: i % maze.size,
    y: Math.floor(i / maze.size),
  }));
  const traps = route.flatMap((cell) =>
    maze.traps
      .filter((t) => t.x === cell.x && t.y === cell.y)
      .map((t) => ({ trapId: t.id, action: correctAction(t.real) }))
  );
  return c.json({ mazeId: maze.id, path: route, traps });
});

if (!existsSync(DIST_CLIENT)) {
  console.warn(
    `dist/client not found - run "npx vite build" first. Only /api is available.`
  );
}
app.get('/', (c) => c.redirect(`/splash.html${new URL(c.req.url).search}`));
app.use(
  '*',
  serveStatic({ root: path.relative(process.cwd(), DIST_CLIENT) || '.' })
);

await seedDemoMaze();
serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(
    `Trust Me local server: http://localhost:${info.port}/  (as ${'local_player'}; add ?user=name to switch)`
  );
});
