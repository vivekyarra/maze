// Devvit Web server entry: Hono app on the Devvit-provided HTTP server.
import { serve } from '@hono/node-server';
import { createServer, getServerPort, redis } from '@devvit/web/server';
import { Hono } from 'hono';
import { createServices } from './core/services';
import { devvitReddit, devvitRequestInfo } from './devvit';
import { createApiRouter } from './routes/api';
import { createMenuRouter } from './routes/menu';
import { createSchedulerRouter } from './routes/scheduler';
import { createTriggersRouter } from './routes/triggers';

const { game, posts } = createServices(redis, devvitReddit);

const internal = new Hono();
internal.route('/menu', createMenuRouter(posts));
internal.route('/scheduler', createSchedulerRouter(posts));
internal.route('/triggers', createTriggersRouter(posts));

const app = new Hono();
app.route(
  '/api',
  createApiRouter({
    game,
    posts,
    reddit: devvitReddit,
    request: devvitRequestInfo,
  })
);
app.route('/internal', internal);

serve({ fetch: app.fetch, createServer, port: getServerPort() });
