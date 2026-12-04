// Shared HTTP helpers: error mapping + request identity.
import type { Context } from 'hono';
import type { ApiError } from '../../shared/api';
import { GameError } from '../core/errors';
import type { Player } from '../core/game';

/** What the platform tells us about the current request (Devvit `context`, or a fake locally). */
export type RequestInfo = {
  postId: string | undefined;
  /** postData.mazeId of the current post, if any. */
  mazeIdHint: string | undefined;
  username: string | undefined;
  /** Stable user id (t2_...), when available. */
  userId: string | undefined;
  subredditName: string;
};

/** Reads the request identity. Takes the Hono context so a local server can use headers/cookies. */
export type RequestInfoProvider = (c: Context) => RequestInfo;

/** Identity used in redis: the Reddit user id when we have it, else the username. */
export const playerOf = (info: RequestInfo): Player | null =>
  info.username === undefined
    ? null
    : { uid: info.userId ?? info.username, name: info.username };

export const errorResponse = (c: Context, err: unknown): Response => {
  if (err instanceof GameError) {
    const body: ApiError = { status: 'error', message: err.message };
    return c.json(body, err.status);
  }
  console.error('Unhandled error', err);
  const body: ApiError = {
    status: 'error',
    message: 'Something went wrong on the server',
  };
  return c.json(body, 500);
};

/** Wraps a handler: JSON body on success, ApiError + status on failure. Never throws. */
export const route =
  <T extends object>(fn: (c: Context) => Promise<T>) =>
  async (c: Context): Promise<Response> => {
    try {
      return c.json(await fn(c));
    } catch (err) {
      return errorResponse(c, err);
    }
  };

export const readJson = async (c: Context): Promise<unknown> => {
  try {
    const body: unknown = await c.req.json();
    return body;
  } catch {
    return undefined;
  }
};
