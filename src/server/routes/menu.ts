// /internal/menu/* — moderator menu items (devvit.json "menu").
import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { GameError } from '../core/errors';
import type { PostResult, Posts } from '../core/posts';

/**
 * Menu handlers always answer 200 with a UiResponse: on failure the moderator gets a readable toast
 * instead of a generic client error.
 */
const menuAction =
  (run: () => Promise<PostResult>, ok: (r: PostResult) => string) =>
  async (): Promise<Response> => {
    let body: UiResponse;
    try {
      const result = await run();
      body = {
        showToast: { text: ok(result), appearance: 'success' },
        navigateTo: result.url,
      };
    } catch (err) {
      console.error('Menu action failed', err);
      body = {
        showToast: {
          text:
            err instanceof GameError
              ? `Trust Me: ${err.message}`
              : 'Trust Me: something went wrong, please try again',
          appearance: 'neutral',
        },
      };
    }
    return Response.json(body);
  };

export const createMenuRouter = (posts: Posts): Hono => {
  const app = new Hono();
  app.post(
    '/today',
    menuAction(
      () => posts.ensureDailyPost(),
      (r) =>
        r.created
          ? "Today's maze post is live"
          : "Today's maze post already exists"
    )
  );
  app.post(
    '/demo',
    menuAction(
      () => posts.createDemoPost(),
      () => 'Demo maze post created'
    )
  );
  return app;
};
