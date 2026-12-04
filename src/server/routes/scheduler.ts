// /internal/scheduler/* — cron tasks (devvit.json "scheduler").
import { Hono } from 'hono';
import type { SimpleOk } from '../../shared/api';
import type { Posts } from '../core/posts';
import { errorResponse, route } from './http';

export const createSchedulerRouter = (posts: Posts): Hono => {
  const app = new Hono();

  // 00:01 UTC: today's maze + post. Idempotent (a duplicated / retried run waits for and reuses the
  // first run's post), then a final unthrottled refresh of yesterday's stickied titles comment.
  app.post(
    '/daily-maze',
    route(async (): Promise<SimpleOk> => {
      await posts.ensureDailyPost();
      try {
        await posts.refreshPreviousDaySticky();
      } catch (err) {
        console.error("Could not refresh yesterday's sticky comment", err);
      }
      return { status: 'ok' };
    })
  );

  app.onError((err, c) => errorResponse(c, err));
  return app;
};
