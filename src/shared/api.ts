// Request / response contracts for /api/*. Client and server both import these.
import type { Action, TrapType } from './rules';
import type { RunnerMaze, Trap } from './maze/types';

export type ApiError = { status: 'error'; message: string };

export type Title = { username: string; count: number };
export type Titles = { saviour: Title | null; conArtist: Title | null };
export type MazeStats = { entered: number; escaped: number; deaths: number };

export type LeaderRow = {
  rank: number;
  username: string;
  ms: number;
  livesUsed: number;
};

export type InitResponse = {
  status: 'ok';
  username: string; // 'anonymous' if logged out
  loggedIn: boolean;
  mazeId: string;
  maze: RunnerMaze;
  livesUsed: number;
  livesTotal: number;
  bestMs: number | null;
  stats: MazeStats;
  titles: Titles;
  streak: number;
  isSubscribed: boolean;
  subredditName: string;
  /** Day label like "Dec 9" for daily mazes, or "Demo" */
  dateLabel: string;
  /** true once the player may enter ghost mode (0 lives left) */
  canGhost: boolean;
  /** trap ids this user already whispered on */
  ghostDone: number[];
  /**
   * The player's run that is still open on the server (the page was reloaded or closed mid-run). The
   * client resumes it from the entrance; the server clock never stopped. Absent when there is none.
   */
  active?: ActiveRun;
};

export type ActiveRun = {
  attemptId: string;
  bubbles: Bubble[];
  /** Server-measured ms since the attempt started. */
  elapsedMs: number;
};

/** A bubble shown over a trap during an attempt. */
export type Bubble = {
  trapId: number;
  /** comment id; 'house:<trapId>' for the house spirit */
  commentId: string;
  username: string; // without u/
  claim: TrapType;
  isHouse: boolean;
};

export type StartAttemptResponse = {
  status: 'ok';
  attemptId: string;
  bubbles: Bubble[];
  livesUsed: number;
  startedAt: number;
};

export type TrapRequest = { trapId: number; action: Action };
export type TrapResponse = {
  status: 'ok';
  survived: boolean;
  trueType: TrapType;
  /** The bubble shown on this trap, with its verdict, if any. */
  verdict: TrapVerdict | null;
  /** Present when the runner died (attempt is over). */
  summary: AttemptSummary | null;
};

export type TrapVerdict = {
  trapId: number;
  username: string;
  isHouse: boolean;
  claim: TrapType;
  /** was the bubble truthful? */
  honest: boolean;
  /** saved = honest & survived, conned = lied & died, otherwise neutral */
  outcome: 'saved' | 'conned' | 'neutral';
};

export type FinishRequest = { path: { x: number; y: number }[] };
export type FinishResponse = {
  status: 'ok';
  ms: number;
  rank: number | null;
  newBest: boolean;
  bestMs: number;
  livesUsed: number;
  verdicts: TrapVerdict[];
  titles: Titles;
  streak: number;
};

export type AttemptSummary = {
  /** for death summaries: the verdicts collected this attempt */
  verdicts: TrapVerdict[];
  livesUsed: number;
  titles: Titles;
  streak: number;
};

export type LeaderboardResponse = {
  status: 'ok';
  top: LeaderRow[];
  me: LeaderRow | null;
  titles: Titles;
  stats: MazeStats;
};

export type GhostMazeResponse = {
  status: 'ok';
  traps: Trap[]; // includes real types
  done: number[];
  /** existing whisper counts per trap (for flavour) */
  whispers: Record<number, number>;
};

export type GhostCommentRequest = { trapId: number; claim: TrapType };
export type GhostCommentResponse = {
  status: 'ok';
  trapId: number;
  done: number[];
};

export type ShareRequest = { text: string };
export type SimpleOk = { status: 'ok' };
/** Additive superset of SimpleOk returned by /abort. */
export type AbortResponse = SimpleOk & {
  /** true when the life of this attempt was given back (no trap had been resolved yet) */
  refunded: boolean;
  livesUsed: number;
};

/**
 * Endpoints (all JSON; the maze is resolved from context.postId on the server):
 *   GET  /api/init                      -> InitResponse
 *   POST /api/attempt/start             -> StartAttemptResponse  (consumes a life)
 *   POST /api/attempt/:id/trap          TrapRequest -> TrapResponse
 *   POST /api/attempt/:id/finish        FinishRequest -> FinishResponse
 *   POST /api/attempt/:id/abort         -> AbortResponse (a SimpleOk; network failure: refund if no trap resolved yet)
 *   GET  /api/leaderboard               -> LeaderboardResponse
 *   GET  /api/ghost/maze                -> GhostMazeResponse (0 lives left only)
 *   POST /api/ghost/comment             GhostCommentRequest -> GhostCommentResponse
 *   POST /api/share                     ShareRequest -> SimpleOk (comment as the user)
 *   POST /api/subscribe                 -> SimpleOk
 * Errors: HTTP 4xx/5xx with ApiError body.
 */
