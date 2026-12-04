// Typed fetch wrapper for every /api endpoint. Relative URLs only (Devvit proxies them).
import type {
  AbortResponse,
  FinishRequest,
  FinishResponse,
  GhostCommentRequest,
  GhostCommentResponse,
  GhostMazeResponse,
  InitResponse,
  LeaderboardResponse,
  ShareRequest,
  SimpleOk,
  StartAttemptResponse,
  TrapRequest,
  TrapResponse,
} from '../../shared/api';

export type ApiErrorKind = 'network' | 'timeout' | 'http' | 'shape';

export class ApiRequestError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number;
  constructor(kind: ApiErrorKind, message: string, status = 0) {
    super(message);
    this.name = 'ApiRequestError';
    this.kind = kind;
    this.status = status;
  }
  /** Worth retrying: the request may not have reached the server or the server hiccupped. */
  get retryable(): boolean {
    return this.kind === 'network' || this.kind === 'timeout' || this.status >= 500;
  }
}

type Guard<T> = (v: unknown) => v is T;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isOk = (v: unknown): v is Record<string, unknown> & { status: 'ok' } =>
  isRecord(v) && v.status === 'ok';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const isInit: Guard<InitResponse> = (v): v is InitResponse =>
  isOk(v) &&
  typeof v.username === 'string' &&
  typeof v.mazeId === 'string' &&
  isRecord(v.maze) &&
  Array.isArray(v.maze.open) &&
  isNum(v.livesUsed) &&
  isNum(v.livesTotal) &&
  isRecord(v.stats) &&
  isRecord(v.titles);

const isStart: Guard<StartAttemptResponse> = (v): v is StartAttemptResponse =>
  isOk(v) && typeof v.attemptId === 'string' && Array.isArray(v.bubbles) && isNum(v.livesUsed);

const isTrap: Guard<TrapResponse> = (v): v is TrapResponse =>
  isOk(v) &&
  typeof v.survived === 'boolean' &&
  (v.trueType === 'fire' || v.trueType === 'hole' || v.trueType === 'thorns');

const isFinish: Guard<FinishResponse> = (v): v is FinishResponse =>
  isOk(v) && isNum(v.ms) && isNum(v.livesUsed) && Array.isArray(v.verdicts);

const isBoard: Guard<LeaderboardResponse> = (v): v is LeaderboardResponse =>
  isOk(v) && Array.isArray(v.top) && isRecord(v.titles);

const isGhostMaze: Guard<GhostMazeResponse> = (v): v is GhostMazeResponse =>
  isOk(v) && Array.isArray(v.traps) && Array.isArray(v.done);

const isGhostComment: Guard<GhostCommentResponse> = (v): v is GhostCommentResponse =>
  isOk(v) && isNum(v.trapId);

const isSimple: Guard<SimpleOk> = (v): v is SimpleOk => isOk(v);

const isAbort: Guard<AbortResponse> = (v): v is AbortResponse =>
  isOk(v) && typeof v.refunded === 'boolean' && isNum(v.livesUsed);

const DEFAULT_TIMEOUT = 8000;

const request = async <T>(
  method: 'GET' | 'POST',
  path: string,
  guard: Guard<T>,
  body?: unknown,
  timeoutMs = DEFAULT_TIMEOUT
): Promise<T> => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    const init: RequestInit = { method, signal: ctrl.signal, headers: { Accept: 'application/json' } };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
    }
    res = await fetch(path, init);
  } catch (e) {
    clearTimeout(timer);
    if (ctrl.signal.aborted) throw new ApiRequestError('timeout', `Timed out: ${path}`);
    throw new ApiRequestError('network', e instanceof Error ? e.message : 'Network error');
  }
  clearTimeout(timer);
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg = isRecord(data) && typeof data.message === 'string' ? data.message : `HTTP ${res.status}`;
    throw new ApiRequestError('http', msg, res.status);
  }
  if (!guard(data)) throw new ApiRequestError('shape', `Unexpected response from ${path}`, res.status);
  return data;
};

/** Run once, and once more if the failure looks transient. */
const withRetry = async <T>(fn: () => Promise<T>, delayMs = 350): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApiRequestError && !e.retryable) throw e;
    await new Promise((r) => setTimeout(r, delayMs));
    return fn();
  }
};

const enc = encodeURIComponent;

export const api = {
  init: (): Promise<InitResponse> => withRetry(() => request('GET', '/api/init', isInit)),
  startAttempt: (): Promise<StartAttemptResponse> =>
    request('POST', '/api/attempt/start', isStart, {}),
  /** Trap resolution is retried once; a second failure rejects (UI shows "lost connection"). */
  trap: (attemptId: string, req: TrapRequest): Promise<TrapResponse> =>
    withRetry(() => request('POST', `/api/attempt/${enc(attemptId)}/trap`, isTrap, req, 5000)),
  finish: (attemptId: string, req: FinishRequest): Promise<FinishResponse> =>
    withRetry(() => request('POST', `/api/attempt/${enc(attemptId)}/finish`, isFinish, req)),
  /** Tells the server the run is dead; it answers whether the life was refunded. Retried once (we are offline-ish). */
  abort: (attemptId: string): Promise<AbortResponse> =>
    withRetry(() => request('POST', `/api/attempt/${enc(attemptId)}/abort`, isAbort, {}, 5000), 600),
  leaderboard: (): Promise<LeaderboardResponse> =>
    withRetry(() => request('GET', '/api/leaderboard', isBoard)),
  ghostMaze: (): Promise<GhostMazeResponse> =>
    withRetry(() => request('GET', '/api/ghost/maze', isGhostMaze)),
  ghostComment: (req: GhostCommentRequest): Promise<GhostCommentResponse> =>
    withRetry(() => request('POST', '/api/ghost/comment', isGhostComment, req)),
  share: (req: ShareRequest): Promise<SimpleOk> => request('POST', '/api/share', isSimple, req),
  subscribe: (): Promise<SimpleOk> => request('POST', '/api/subscribe', isSimple, {}),
};

export type Api = typeof api;
