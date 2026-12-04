import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createServer, getServerPort } from '@devvit/web/server';

const app = new Hono();
app.get('/api/health', (c) => c.json({ status: 'ok' }));

serve({ fetch: app.fetch, createServer, port: getServerPort() });
