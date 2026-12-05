// /api/* — the client-facing JSON API (see src/shared/api.ts for the contract).
import { Hono, type Context } from 'hono';
import type { SimpleOk } from '../../shared/api';
import { fail } from '../core/errors';
import type { RedditPort, Posts } from '../core/posts';
import type { Game } from '../core/game';
import {
  playerOf,
  readJson,
  route,
  errorResponse,
  type RequestInfoProvider,
} from './http';
import {
  parseFinishRequest,
  parseGhostCommentRequest,
  parseTrapRequest,
} from './requests';

export type ApiDeps = {
  game: Game;
  posts: Posts;
  reddit: RedditPort;
  request: RequestInfoProvider;
};

const attemptId = (c: Context): string =>
  c.req.param('id') ?? fail(400, 'Missing attempt id');

export const createApiRouter = (deps: ApiDeps): Hono => {
  const { game, posts, reddit, request } = deps;
  const app = new Hono();

  const mazeFor = async (info: ReturnType<RequestInfoProvider>) =>
    posts.resolveMaze(info.postId, info.mazeIdHint);

  app.get(
    '/init',
    route(async (c) => {
      const info = request(c);
      return game.init(await mazeFor(info), playerOf(info), {
        subredditName: info.subredditName,
      });
    })
  );

  app.post(
    '/attempt/start',
    route(async (c) => {
      const info = request(c);
      return game.startAttempt(await mazeFor(info), playerOf(info));
    })
  );

  app.post(
    '/attempt/:id/trap',
    route(async (c) => {
      const req = parseTrapRequest(await readJson(c));
      return game.resolveTrap(attemptId(c), playerOf(request(c)), req);
    })
  );

  app.post(
    '/attempt/:id/finish',
    route(async (c) => {
      const req = parseFinishRequest(await readJson(c));
      return game.finish(attemptId(c), playerOf(request(c)), req);
    })
  );

  app.post(
    '/attempt/:id/abort',
    route(async (c) => game.abort(attemptId(c), playerOf(request(c))))
  );

  app.get(
    '/leaderboard',
    route(async (c) => {
      const info = request(c);
      return game.leaderboard(await mazeFor(info), playerOf(info));
    })
  );

  app.get(
    '/ghost/maze',
    route(async (c) => {
      const info = request(c);
      return game.ghostMaze(await mazeFor(info), playerOf(info));
    })
  );

  app.post(
    '/ghost/comment',
    route(async (c) => {
      const info = request(c);
      const req = parseGhostCommentRequest(await readJson(c));
      return game.ghostComment(await mazeFor(info), playerOf(info), req);
    })
  );

  // The client's ShareRequest.text is ignored on purpose: the text is built from the player's real,
  // server-side result so nobody can post arbitrary content as another app-mediated comment.
  app.post(
    '/share',
    route(async (c): Promise<SimpleOk> => {
      const info = request(c);
      const postId = info.postId ?? fail(400, 'Open a maze post to share');
      return game.share(await mazeFor(info), playerOf(info), (text) =>
        reddit.submitUserComment(postId, text)
      );
    })
  );

  app.post(
    '/subscribe',
    route(async (c): Promise<SimpleOk> => {
      const player =
        playerOf(request(c)) ?? fail(401, 'Log in to Reddit to join');
      // Repeated taps / scripted calls must not hammer the Reddit API: once is enough.
      if (await game.isSubscribed(player.uid)) return { status: 'ok' };
      await reddit.subscribe();
      await game.markSubscribed(player.uid);
      return { status: 'ok' };
    })
  );

  app.notFound((c) => c.json({ status: 'error', message: 'Not found' }, 404));
  app.onError((err, c) => errorResponse(c, err));
  return app;
};
