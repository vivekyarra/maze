// /internal/triggers/* — app lifecycle triggers (devvit.json "triggers").
import { Hono } from 'hono';
import type { SimpleOk } from '../../shared/api';
import type { Posts } from '../core/posts';
import { errorResponse, route } from './http';

export const createTriggersRouter = (posts: Posts): Hono => {
  const app = new Hono();

  app.post(
    '/on-app-install',
    route(async (): Promise<SimpleOk> => {
      await posts.ensureDailyPost();
      return { status: 'ok' };
    })
  );

  app.onError((err, c) => errorResponse(c, err));
  return app;
};
