// The Trust Me game service. Pure logic against the Store interface; routes only translate HTTP.
//
// Identity: every player is { uid, name }. `uid` is the stable key used in redis (the Reddit user id,
// e.g. "t2_abc", when available; the username otherwise). `name` is the display username without "u/".
import {
  LIVES_PER_DAY,
  isMeaningfulDisguise,
  survives,
  TRAP_EMOJI,
  type TrapType,
} from '../../shared/rules';
import { toRunnerMaze, type MazeFull } from '../../shared/maze/types';
import {
  distancesFrom,
  minPossibleMs,
  validatePath,
} from '../../shared/maze/validate';
import type {
  AbortResponse,
  AttemptSummary,
  Bubble,
  FinishRequest,
  FinishResponse,
  GhostCommentRequest,
  GhostCommentResponse,
  GhostMazeResponse,
  ActiveRun,
  InitResponse,
  LeaderboardResponse,
  SimpleOk,
  StartAttemptResponse,
  Titles,
  TrapRequest,
  TrapResponse,
  TrapVerdict,
} from '../../shared/api';
import { createBubbles, type Bubbles } from './bubbles';
import { fail } from './errors';
import { K } from './keys';
import { createMazeRepo, type MazeRepo } from './mazes';
import {
  parseAttemptMeta,
  parseBubbles,
  parseJson,
  parseStoredResult,
  parseTrapRecord,
  toInt,
  USERNAME_RE,
  type AssignedBubble,
  type AttemptMeta,
  type StoredDeath,
  type StoredResult,
  type TrapRecord,
} from './parse';
import { randomHex } from './random';
import { createProgress, msOfScore, type Progress } from './progress';
import type { Store } from './store';
import { dayLabel, formatMs, utcDay } from './time';
import { getTitles } from './titles';

export type Player = { uid: string; name: string };

export type GameOptions = {
  clock?: () => number;
  /** Called (fire-and-forget) after a saved/conned outcome was recorded; used to refresh the sticky comment. */
  onOutcome?: (mazeId: string) => Promise<void>;
};

type AttemptStatus = 'active' | 'dead' | 'finished' | 'aborted' | 'abandoned';

type AttemptState = {
  meta: AttemptMeta;
  status: AttemptStatus;
  deathTrap: number | null;
  traps: Map<number, TrapRecord>;
  finishMs: number | null;
  finishNew: boolean;
};

export type Game = {
  mazes: MazeRepo;
  bubbles: Bubbles;
  progress: Progress;
  init(
    maze: MazeFull,
    player: Player | null,
    extras: { subredditName: string }
  ): Promise<InitResponse>;
  startAttempt(
    maze: MazeFull,
    player: Player | null
  ): Promise<StartAttemptResponse>;
  resolveTrap(
    attemptId: string,
    player: Player | null,
    req: TrapRequest
  ): Promise<TrapResponse>;
  finish(
    attemptId: string,
    player: Player | null,
    req: FinishRequest
  ): Promise<FinishResponse>;
  abort(attemptId: string, player: Player | null): Promise<AbortResponse>;
  leaderboard(
    maze: MazeFull,
    player: Player | null
  ): Promise<LeaderboardResponse>;
  ghostMaze(maze: MazeFull, player: Player | null): Promise<GhostMazeResponse>;
  ghostComment(
    maze: MazeFull,
    player: Player | null,
    req: GhostCommentRequest
  ): Promise<GhostCommentResponse>;
  /**
   * Builds the spoiler-free share text from the player's real result and hands it to `post`.
   * Limited to a few distinct shares per maze; rolled back when `post` throws.
   */
  share(
    maze: MazeFull,
    player: Player | null,
    post: (text: string) => Promise<void>
  ): Promise<SimpleOk>;
  titles(mazeId: string): Promise<Titles>;
  isSubscribed(uid: string): Promise<boolean>;
  markSubscribed(uid: string): Promise<void>;
  /** Dev/demo helper: add a ghost comment without the lives requirement. */
  seedComment(
    maze: MazeFull,
    ghost: Player,
    trapId: number,
    claim: TrapType
  ): Promise<void>;
};

const ATTEMPT_TTL_SECONDS = 3600;
/** An open run older than this is not offered for resuming (it expires a little later anyway). */
const RESUME_MAX_MS = (ATTEMPT_TTL_SECONDS - 120) * 1000;
/** Life refunds (abort before any trap) per player per maze. */
const MAX_REFUNDS_PER_MAZE = 3;
const RESERVE_TTL_SECONDS = 86_400;
const LOCK_SECONDS = 10;
const MAX_PATH_CELLS = 5000;
const MAX_SHARES_PER_MAZE = 5;
const TOP_N = 10;

/** Pure verdict logic, exported for tests. */
export const verdictFor = (
  bubble: AssignedBubble,
  real: TrapType,
  survived: boolean
): TrapVerdict => {
  const honest = bubble.claim === real;
  // A lie only "cons" when it would have flipped the action; a fire<->hole mix-up is harmless.
  const misleading = !honest && isMeaningfulDisguise(real, bubble.claim);
  const outcome =
    honest && survived
      ? 'saved'
      : misleading && !survived
        ? 'conned'
        : 'neutral';
  return {
    trapId: bubble.trapId,
    username: bubble.username,
    isHouse: bubble.isHouse,
    claim: bubble.claim,
    honest,
    outcome,
  };
};

const toClientBubble = (b: AssignedBubble): Bubble => ({
  trapId: b.trapId,
  commentId: b.commentId,
  username: b.username,
  claim: b.claim,
  isHouse: b.isHouse,
});

/** Attempt ids we hand out: "a" + base36 time + "-" + hex. Anything else never reaches redis. */
const ATTEMPT_ID_RE = /^a[0-9a-z]{1,12}-[0-9a-f]{6,32}$/;
/** How long finish waits for the sticky-comment refresh before answering anyway. */
const STICKY_WAIT_MS = 1500;

export const createGame = (store: Store, options: GameOptions = {}): Game => {
  const clock = options.clock ?? Date.now;
  const mazes = createMazeRepo(store, clock);
  const bubbles = createBubbles(store);
  const progress = createProgress(store);

  const requirePlayer = (
    player: Player | null,
    message = 'Log in to Reddit to play'
  ): Player => player ?? fail(401, message);

  const refreshStickySoon = async (mazeId: string): Promise<void> => {
    const hook = options.onOutcome;
    if (hook === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, STICKY_WAIT_MS);
    });
    await Promise.race([
      hook(mazeId).catch((err: unknown) =>
        console.error('sticky refresh failed', err)
      ),
      timeout,
    ]);
    clearTimeout(timer);
  };

  const notifyOutcome = (mazeId: string): void => {
    const hook = options.onOutcome;
    if (hook === undefined) return;
    hook(mazeId).catch((err: unknown) =>
      console.error('onOutcome failed', err)
    );
  };

  // ---------------------------------------------------------------- attempt storage

  const readAttempt = async (
    attemptId: string
  ): Promise<AttemptState | null> => {
    const raw = await store.hGetAll(K.attempt(attemptId));
    const meta = parseAttemptMeta(parseJson(raw['meta']));
    if (meta === null) return null;
    const status = raw['status'];
    const traps = new Map<number, TrapRecord>();
    for (const [field, value] of Object.entries(raw)) {
      if (!field.startsWith('t')) continue;
      const record = parseTrapRecord(parseJson(value));
      if (record !== null) traps.set(toInt(field.slice(1)), record);
    }
    return {
      meta,
      status:
        status === 'dead' ||
        status === 'finished' ||
        status === 'aborted' ||
        status === 'abandoned'
          ? status
          : 'active',
      deathTrap: raw['death'] === undefined ? null : toInt(raw['death']),
      traps,
      finishMs: raw['finishMs'] === undefined ? null : toInt(raw['finishMs']),
      finishNew: raw['finishNew'] === '1',
    };
  };

  /**
   * Runs `fn` on an attempt while holding its lock: at most one trap/finish/abort request per attempt is
   * processed at a time (a concurrent one gets 409), and `fn` always sees the latest state.
   * Round trips: incr lock -> (expire lock || read attempt) -> fn -> del lock.
   */
  const withAttempt = async <T>(
    attemptId: string,
    player: Player | null,
    fn: (state: AttemptState) => Promise<T>
  ): Promise<T> => {
    const me = requirePlayer(player);
    if (!ATTEMPT_ID_RE.test(attemptId)) return fail(404, 'Attempt not found');
    const key = K.attemptLock(attemptId);
    const n = await store.incrBy(key, 1);
    if (n !== 1) {
      // Also heals a lock whose holder died between incr and expire.
      await store.expire(key, LOCK_SECONDS);
      return fail(409, 'Another request for this attempt is still in progress');
    }
    try {
      const [, state] = await Promise.all([
        store.expire(key, LOCK_SECONDS),
        readAttempt(attemptId),
      ]);
      if (state === null) return fail(404, 'Attempt not found or expired');
      if (state.meta.uid !== me.uid)
        return fail(403, 'This attempt belongs to another player');
      return await fn(state);
    } finally {
      await store.del(key);
    }
  };

  const requireMaze = async (mazeId: string): Promise<MazeFull> =>
    (await mazes.getMaze(mazeId)) ?? fail(404, 'Maze not found');

  const endAttempt = async (
    state: AttemptState,
    status: AttemptStatus
  ): Promise<void> => {
    await Promise.all([
      store.hSet(K.attempt(state.meta.id), { status }),
      store.zRem(K.active(state.meta.mazeId, state.meta.uid), [state.meta.id]),
    ]);
  };

  const sortedVerdicts = (state: AttemptState): TrapVerdict[] =>
    [...state.traps.values()]
      .sort((a, b) => a.at - b.at)
      .flatMap((r) => (r.verdict === null ? [] : [r.verdict]));

  const summaryFor = async (
    state: AttemptState,
    maze: MazeFull
  ): Promise<AttemptSummary> => {
    const [livesUsed, titles, streak] = await Promise.all([
      progress.livesUsed(maze.id, state.meta.uid),
      getTitles(store, maze.id),
      progress.currentStreak(state.meta.uid, utcDay(clock())),
    ]);
    return { verdicts: sortedVerdicts(state), livesUsed, titles, streak };
  };

  /** What the share text is built from; updated on escape (best) and on deaths while never escaped. */
  const saveResult = async (
    state: AttemptState,
    escapedMs: number | null,
    livesUsedNow: number,
    onlyIfBetter: boolean,
    /** the trap that just killed the runner (deaths only) */
    killer: { trapId: number; real: TrapType } | null = null
  ): Promise<void> => {
    const key = K.result(state.meta.mazeId, state.meta.uid);
    const previous = parseStoredResult(parseJson(await store.get(key)));
    if (
      onlyIfBetter &&
      previous?.escapedMs != null &&
      (escapedMs === null || escapedMs >= previous.escapedMs)
    )
      return;
    const verdicts = sortedVerdicts(state).filter(
      (v) => !v.isHouse && USERNAME_RE.test(v.username)
    );
    const names = (outcome: 'conned' | 'saved'): string[] => [
      ...new Set(
        verdicts.filter((v) => v.outcome === outcome).map((v) => v.username)
      ),
    ];
    // Only a real player's whisper over the killing trap is ever mentioned (an u/ mention pings them).
    const kv =
      killer === null
        ? null
        : (state.traps.get(killer.trapId)?.verdict ?? null);
    const death: StoredDeath | null =
      escapedMs !== null || killer === null
        ? null
        : {
            real: killer.real,
            ghost:
              kv !== null && !kv.isHouse && USERNAME_RE.test(kv.username)
                ? { name: kv.username, claim: kv.claim, honest: kv.honest }
                : null,
          };
    const result: StoredResult = {
      escapedMs,
      livesUsedAtFinish: livesUsedNow,
      conned: names('conned'),
      saved: names('saved'),
      ...(death === null ? {} : { death }),
    };
    await store.set(key, JSON.stringify(result));
  };

  // ---------------------------------------------------------------- init / leaderboard

  // All reads in parallel: one round trip (+1 for title names) after the maze is known.
  const init: Game['init'] = async (maze, player, extras) => {
    const today = utcDay(clock());
    const uid = player?.uid;
    const [used, best, ghostDoneRaw, stats, titles, streak, subscribed, active] =
      await Promise.all([
        uid === undefined ? 0 : progress.livesUsed(maze.id, uid),
        uid === undefined ? undefined : progress.bestScore(maze.id, uid),
        uid === undefined ? {} : store.hGetAll(K.ghostDone(maze.id, uid)),
        progress.stats(maze.id),
        getTitles(store, maze.id),
        uid === undefined ? 0 : progress.currentStreak(uid, today),
        uid === undefined ? false : isSubscribed(uid),
        uid === undefined ? null : activeRun(maze.id, uid),
      ]);
    const canGhost = player !== null && used >= LIVES_PER_DAY;
    const done = canGhost ? Object.keys(ghostDoneRaw).map(toInt) : [];
    return {
      ...(active === null ? {} : { active }),
      status: 'ok',
      username: player?.name ?? 'anonymous',
      loggedIn: player !== null,
      mazeId: maze.id,
      maze: toRunnerMaze(maze),
      livesUsed: used,
      livesTotal: LIVES_PER_DAY,
      bestMs: best === undefined ? null : msOfScore(best),
      stats,
      titles,
      streak,
      isSubscribed: subscribed,
      subredditName: extras.subredditName,
      dateLabel: maze.day === undefined ? 'Demo' : dayLabel(maze.day),
      canGhost,
      ghostDone: done.sort((a, b) => a - b),
    };
  };

  const leaderboard: Game['leaderboard'] = async (maze, player) => {
    const [top, me, titles, stats] = await Promise.all([
      progress.topRows(maze.id, TOP_N),
      player === null ? null : progress.rowFor(maze.id, player.uid),
      getTitles(store, maze.id),
      progress.stats(maze.id),
    ]);
    return { status: 'ok', top, me, titles, stats };
  };

  /** The newest still-open attempt of a player on a maze (reload mid-run), if any. */
  const activeRun = async (
    mazeId: string,
    uid: string
  ): Promise<ActiveRun | null> => {
    const open = await store.zRange(K.active(mazeId, uid), 0, -1, {
      by: 'rank',
    });
    const now = clock();
    for (const { member } of [...open].reverse()) {
      if (!ATTEMPT_ID_RE.test(member)) continue;
      const state = await readAttempt(member);
      if (state === null || state.status !== 'active') continue;
      if (state.meta.uid !== uid || state.meta.mazeId !== mazeId) continue;
      const elapsedMs = Math.max(0, now - state.meta.startedAt);
      if (elapsedMs > RESUME_MAX_MS) continue;
      return {
        attemptId: state.meta.id,
        bubbles: state.meta.bubbles.map(toClientBubble),
        elapsedMs,
      };
    }
    return null;
  };

  const isSubscribed = async (uid: string): Promise<boolean> =>
    (await store.get(K.subscribed(uid))) === '1';

  // ---------------------------------------------------------------- attempts

  // Critical path ("walking within 5 s"). Round trips: consume life -> (bookkeeping || bubble
  // assignment, ~3 deep) -> (write attempt || index it) -> (expire both).
  const startAttempt: Game['startAttempt'] = async (maze, player) => {
    const me = requirePlayer(player);
    const livesUsed = await progress.consumeLife(maze.id, me.uid);
    let reserved: AssignedBubble[] | null = null;
    try {
      const today = utcDay(clock());
      reserved = await takeReserve(maze, me.uid);
      const [assigned] = await Promise.all([
        reserved ?? bubbles.assign(maze, me.uid),
        progress.rememberName(me.uid, me.name),
        progress.noteEntered(maze.id, me.uid),
        maze.day === today ? progress.touchStreak(me.uid, today) : 0,
      ]);
      const startedAt = clock();
      const id = `a${startedAt.toString(36)}-${randomHex(8)}`;
      const meta: AttemptMeta = {
        id,
        mazeId: maze.id,
        uid: me.uid,
        name: me.name,
        startedAt,
        bubbles: assigned,
      };
      const activeKey = K.active(maze.id, me.uid);
      await Promise.all([
        store.hSet(K.attempt(id), {
          meta: JSON.stringify(meta),
          status: 'active',
        }),
        store.zAdd(activeKey, { member: id, score: startedAt }),
      ]);
      await Promise.all([
        store.expire(K.attempt(id), ATTEMPT_TTL_SECONDS),
        store.expire(activeKey, ATTEMPT_TTL_SECONDS),
      ]);
      return {
        status: 'ok',
        attemptId: id,
        bubbles: assigned.map(toClientBubble),
        livesUsed,
        startedAt,
      };
    } catch (err) {
      await progress.refundLife(maze.id, me.uid);
      if (reserved !== null) await putReserve(maze.id, me.uid, reserved);
      throw err;
    }
  };

  /**
   * Bubbles of a refunded attempt, served again by the next start. Without this, start + abort (a
   * refund) would be a free way to page through every ghost's whisper on every trap.
   */
  const putReserve = async (
    mazeId: string,
    uid: string,
    list: AssignedBubble[]
  ): Promise<void> => {
    await store.set(K.reserve(mazeId, uid), JSON.stringify(list), {
      expiration: new Date(clock() + RESERVE_TTL_SECONDS * 1000),
    });
  };
  const takeReserve = async (
    maze: MazeFull,
    uid: string
  ): Promise<AssignedBubble[] | null> => {
    const key = K.reserve(maze.id, uid);
    const raw = await store.get(key);
    if (raw === undefined) return null;
    await store.del(key);
    const list = parseBubbles(parseJson(raw));
    return list !== null &&
      list.every((b) => maze.traps.some((t) => t.id === b.trapId))
      ? list
      : null;
  };

  const killAttempt = async (
    state: AttemptState,
    trapId: number
  ): Promise<void> => {
    await Promise.all([
      store.hSet(K.attempt(state.meta.id), {
        status: 'dead',
        death: String(trapId),
      }),
      store.zRem(K.active(state.meta.mazeId, state.meta.uid), [state.meta.id]),
      progress.noteDeath(state.meta.mazeId),
    ]);
  };

  // Critical path (the client holds a mid-air pose until this answers). Round trips on survival:
  // lock -> read -> (record || saved/conned) -> unlock. The maze itself comes from the repo cache.
  const resolveTrap: Game['resolveTrap'] = (attemptId, player, req) =>
    withAttempt(attemptId, player, async (fresh) => {
      const maze = await requireMaze(fresh.meta.mazeId);
      const trap = maze.traps.find((t) => t.id === req.trapId);
      if (trap === undefined) return fail(404, 'Unknown trap');
      const existing = fresh.traps.get(trap.id);

      if (fresh.status === 'dead') {
        // Idempotent replay for a client retry after a lost response.
        if (fresh.deathTrap === trap.id) {
          return {
            status: 'ok',
            survived: false,
            trueType: trap.real,
            verdict: existing?.verdict ?? null,
            summary: await summaryFor(fresh, maze),
          };
        }
        return fail(409, 'This attempt is over');
      }
      if (fresh.status !== 'active') return fail(409, 'This attempt is over');

      // Anti-teleport: the trap cell cannot be reached faster than running there.
      const dist =
        distancesFrom(maze, maze.start)[trap.y * maze.size + trap.x] ?? 0;
      if (
        clock() - fresh.meta.startedAt <
        minPossibleMs(Math.max(0, dist - 1))
      ) {
        return fail(400, 'Too fast to be real');
      }

      const survived = survives(trap.real, req.action);

      if (existing !== undefined) {
        // Re-crossing a trap later in the same attempt: must still act correctly, nothing is re-counted.
        if (!survived) {
          const dead: AttemptState = { ...fresh, status: 'dead' };
          const [, used] = await Promise.all([
            killAttempt(fresh, trap.id),
            progress.livesUsed(maze.id, fresh.meta.uid),
          ]);
          // Same bookkeeping as a first-encounter death (the share text needs a stored result).
          const [, summary] = await Promise.all([
            saveResult(dead, null, used, true, {
              trapId: trap.id,
              real: trap.real,
            }),
            summaryFor(dead, maze),
          ]);
          return {
            status: 'ok',
            survived,
            trueType: trap.real,
            verdict: existing.verdict,
            summary,
          };
        }
        return {
          status: 'ok',
          survived,
          trueType: trap.real,
          verdict: existing.verdict,
          summary: null,
        };
      }

      const bubble = fresh.meta.bubbles.find((b) => b.trapId === trap.id);
      const verdict =
        bubble === undefined ? null : verdictFor(bubble, trap.real, survived);
      const record: TrapRecord = { survived, verdict, at: clock() };
      const traps = new Map(fresh.traps).set(trap.id, record);

      // Saved / conned are only ever counted on the first encounter of a trap in an attempt (the lock
      // + this record make that exactly-once even under client retries).
      const ghostUid =
        bubble !== undefined && verdict !== null ? bubble.ghostUid : null;
      const outcomeKey =
        ghostUid === null || verdict === null
          ? null
          : verdict.outcome === 'saved'
            ? K.saved(maze.id)
            : verdict.outcome === 'conned'
              ? K.conned(maze.id)
              : null;
      await Promise.all([
        store.hSet(K.attempt(fresh.meta.id), {
          [`t${trap.id}`]: JSON.stringify(record),
        }),
        outcomeKey === null || ghostUid === null
          ? null
          : store.zIncrBy(outcomeKey, ghostUid, 1),
      ]);
      if (outcomeKey !== null) notifyOutcome(maze.id);

      if (survived)
        return {
          status: 'ok',
          survived,
          trueType: trap.real,
          verdict,
          summary: null,
        };

      const dead: AttemptState = { ...fresh, status: 'dead', traps };
      const [, used] = await Promise.all([
        killAttempt(fresh, trap.id),
        progress.livesUsed(maze.id, fresh.meta.uid),
      ]);
      const [, summary] = await Promise.all([
        saveResult(dead, null, used, true, {
          trapId: trap.id,
          real: trap.real,
        }),
        summaryFor(dead, maze),
      ]);
      return {
        status: 'ok',
        survived,
        trueType: trap.real,
        verdict,
        summary,
      };
    });

  const finish: Game['finish'] = (attemptId, player, req) =>
    withAttempt(attemptId, player, async (fresh) => {
      const maze = await requireMaze(fresh.meta.mazeId);
      const uid = fresh.meta.uid;
      const buildResponse = async (
        ms: number,
        newBest: boolean
      ): Promise<FinishResponse> => {
        const [best, rank, livesUsed, titles, streak] = await Promise.all([
          progress.bestScore(maze.id, uid),
          progress.rankOf(maze.id, uid),
          progress.livesUsed(maze.id, uid),
          getTitles(store, maze.id),
          progress.currentStreak(uid, utcDay(clock())),
        ]);
        return {
          status: 'ok',
          ms,
          rank,
          newBest,
          bestMs: msOfScore(best ?? ms * 10),
          livesUsed,
          verdicts: sortedVerdicts(fresh),
          titles,
          streak,
        };
      };

      if (fresh.status === 'finished' && fresh.finishMs !== null) {
        return buildResponse(fresh.finishMs, fresh.finishNew); // idempotent replay
      }
      if (fresh.status !== 'active') return fail(409, 'This attempt is over');

      // Anti-cheat: a real walk from the entrance to the exit through open sides only, every trap cell
      // on it resolved (and survived) via /trap, and no faster than running the whole walk.
      if (req.path.length < 2 || req.path.length > MAX_PATH_CELLS)
        return fail(400, 'Invalid path length');
      const check = validatePath(maze, req.path);
      if (!check.ok) return fail(400, check.reason ?? 'Invalid path');
      for (const trapId of check.trapIdsOnPath) {
        if (fresh.traps.get(trapId)?.survived !== true)
          return fail(400, 'Path crosses a trap that was never resolved');
      }
      const ms = Math.max(1, Math.round(clock() - fresh.meta.startedAt));
      if (ms < minPossibleMs(req.path.length - 1))
        return fail(400, 'Too fast to be real');

      const used = await progress.livesUsed(maze.id, uid);
      const [{ newBest }] = await Promise.all([
        progress.recordFinish(maze.id, uid, ms, used),
        progress.noteEscaped(maze.id, uid),
        saveResult(fresh, ms, used, true),
      ]);
      await Promise.all([
        store.hSet(K.attempt(fresh.meta.id), {
          finishMs: String(ms),
          finishNew: newBest ? '1' : '0',
        }),
        endAttempt(fresh, 'finished'),
      ]);
      // The end of a run is the natural moment to bring the sticky titles comment up to date (the
      // fire-and-forget refresh after each outcome may be throttled or cut short). Bounded wait.
      await refreshStickySoon(maze.id);
      return buildResponse(ms, newBest);
    });

  const abort: Game['abort'] = (attemptId, player) =>
    withAttempt(attemptId, player, async (state) => {
      const livesNow = (): Promise<number> =>
        progress.livesUsed(state.meta.mazeId, state.meta.uid);
      if (state.status !== 'active')
        return { status: 'ok', refunded: false, livesUsed: await livesNow() };
      await endAttempt(state, 'aborted');
      // Refund only if no trap was resolved; the atomic counter guards against double refunds.
      let refunded = false;
      if (
        state.traps.size === 0 &&
        (await store.incrBy(K.attemptRefund(state.meta.id), 1)) === 1
      ) {
        await store.expire(K.attemptRefund(state.meta.id), ATTEMPT_TTL_SECONDS);
        const { mazeId, uid } = state.meta;
        const n = await store.incrBy(K.refunds(mazeId, uid), 1);
        if (n <= MAX_REFUNDS_PER_MAZE)
          refunded = await progress.refundLife(mazeId, uid);
        if (refunded) await putReserve(mazeId, uid, state.meta.bubbles);
        else await store.incrBy(K.refunds(mazeId, uid), -1);
      }
      return { status: 'ok', refunded, livesUsed: await livesNow() };
    });

  // ---------------------------------------------------------------- ghosts

  const requireGhost = async (
    maze: MazeFull,
    player: Player | null
  ): Promise<Player> => {
    const me = requirePlayer(player, 'Log in to become a ghost');
    // Mark "has seen the truth" BEFORE checking lives. A refund (abort / failed start) decrements
    // first and checks this mark after, undoing itself if set. Redis runs commands one at a time, so
    // whatever the interleaving, nobody holds a life after true types were served.
    await progress.markGhost(maze.id, me.uid);
    if ((await progress.livesUsed(maze.id, me.uid)) < LIVES_PER_DAY) {
      await progress.unmarkGhost(maze.id, me.uid);
      return fail(403, 'Use all your lives before becoming a ghost');
    }
    // Entering ghost mode gives up any attempt still open (it could otherwise exploit the true types).
    const open = await store.zRange(K.active(maze.id, me.uid), 0, -1, {
      by: 'rank',
    });
    await Promise.all(
      open.map(async ({ member }) => {
        const state = await readAttempt(member);
        if (state?.status === 'active') await endAttempt(state, 'abandoned');
        else await store.zRem(K.active(maze.id, me.uid), [member]);
      })
    );
    return me;
  };

  const doneTraps = async (mazeId: string, uid: string): Promise<number[]> =>
    Object.keys(await store.hGetAll(K.ghostDone(mazeId, uid)))
      .map(toInt)
      .sort((a, b) => a - b);

  const ghostMaze: Game['ghostMaze'] = async (maze, player) => {
    const me = await requireGhost(maze, player);
    const [counts, done] = await Promise.all([
      Promise.all(maze.traps.map((t) => bubbles.count(maze.id, t.id))),
      doneTraps(maze.id, me.uid),
    ]);
    const whispers: Record<number, number> = {};
    maze.traps.forEach((t, i) => {
      whispers[t.id] = counts[i] ?? 0;
    });
    return {
      status: 'ok',
      traps: maze.traps,
      done,
      whispers,
    };
  };

  const ghostComment: Game['ghostComment'] = async (maze, player, req) => {
    const me = await requireGhost(maze, player);
    if (!maze.traps.some((t) => t.id === req.trapId))
      return fail(404, 'Unknown trap');
    // One whisper per ghost per maze, on the trap of their choice (atomic claim of the slot).
    if (
      (await store.hSetNX(
        K.ghostOnce(maze.id),
        me.uid,
        String(req.trapId)
      )) !== 1
    ) {
      return fail(409, 'You already left your whisper in this maze');
    }
    try {
      await store.hSetNX(K.ghostDone(maze.id, me.uid), String(req.trapId), '1');
      await progress.rememberName(me.uid, me.name);
      await bubbles.addComment(maze, me, req.trapId, req.claim, clock());
    } catch (err) {
      await store.hDel(K.ghostDone(maze.id, me.uid), [String(req.trapId)]);
      await store.hDel(K.ghostOnce(maze.id), [me.uid]);
      throw err;
    }
    return {
      status: 'ok',
      trapId: req.trapId,
      done: await doneTraps(maze.id, me.uid),
    };
  };

  // ---------------------------------------------------------------- share

  /** "conned by u/x 😈" / "should have trusted u/x 😇" for the whisperer over the trap that killed them. */
  const deathMention = (d: StoredDeath): string | null => {
    const g = d.ghost;
    if (g === null || !USERNAME_RE.test(g.name)) return null;
    if (g.honest) return `should have trusted u/${g.name} 😇`;
    if (isMeaningfulDisguise(d.real, g.claim))
      return `conned by u/${g.name} 😈`;
    // A harmless lie (fire <-> hole need the same jump): their whisper was wrong, the fall was mine.
    return `u/${g.name} fibbed, I fell anyway 🤥`;
  };

  const buildShareText = (maze: MazeFull, result: StoredResult): string => {
    const label = maze.day === undefined ? 'Demo' : dayLabel(maze.day);
    const head = `🧱 Trust Me · ${label}`;
    const lives = Math.max(0, LIVES_PER_DAY - result.livesUsedAtFinish);
    const people = (names: string[]): string =>
      names
        .slice(0, 3)
        .map((n) => `u/${n}`)
        .join(', ');
    const d = result.escapedMs === null ? result.death : undefined;
    if (d !== undefined) {
      // Death card: what got me, hearts left, then who whispered over that trap.
      const killerName = d.ghost?.name ?? null;
      const others = (names: string[]): string[] =>
        names.filter((n) => n !== killerName && USERNAME_RE.test(n));
      const parts = [
        `${head} — ${TRAP_EMOJI[d.real]} got me`,
        lives > 0 ? `${'❤️'.repeat(lives)} left` : 'out of lives 🖤',
      ];
      const mention = deathMention(d);
      if (mention !== null) parts.push(mention);
      const conned = others(result.conned);
      const saved = others(result.saved);
      if (conned.length > 0) parts.push(`conned by ${people(conned)} 😈`);
      if (saved.length > 0) parts.push(`saved by ${people(saved)} 😇`);
      return parts.join(' · ');
    }
    const outcome =
      result.escapedMs === null
        ? 'have not escaped yet'
        : lives > 0
          ? `escaped in ${formatMs(result.escapedMs)} with ${'❤️'.repeat(lives)}`
          : `escaped in ${formatMs(result.escapedMs)} on my last life`;
    const parts = [`${head} — ${outcome}`];
    if (result.conned.length > 0)
      parts.push(`conned by ${people(result.conned)} 😈`);
    if (result.saved.length > 0)
      parts.push(`saved by ${people(result.saved)} 😇`);
    return parts.join(' · ');
  };

  const share: Game['share'] = async (maze, player, post) => {
    const me = requirePlayer(player);
    const result = parseStoredResult(
      parseJson(await store.get(K.result(maze.id, me.uid)))
    );
    if (result === null)
      return fail(400, 'Play the maze before sharing your result');
    const text = buildShareText(maze, result);
    if ((await store.get(K.share(maze.id, me.uid))) === text)
      return fail(409, 'You already shared this result');
    const n = await store.incrBy(K.shareCount(maze.id, me.uid), 1);
    if (n > MAX_SHARES_PER_MAZE) {
      await store.incrBy(K.shareCount(maze.id, me.uid), -1);
      return fail(429, 'Share limit reached for this maze');
    }
    try {
      await post(text);
    } catch (err) {
      await store.incrBy(K.shareCount(maze.id, me.uid), -1);
      throw err;
    }
    await store.set(K.share(maze.id, me.uid), text);
    return { status: 'ok' };
  };

  return {
    mazes,
    bubbles,
    progress,
    init,
    startAttempt,
    resolveTrap,
    finish,
    abort,
    leaderboard,
    ghostMaze,
    ghostComment,
    share,
    titles: (mazeId) => getTitles(store, mazeId),
    isSubscribed,
    markSubscribed: async (uid) => {
      await store.set(K.subscribed(uid), '1');
    },
    seedComment: async (maze, ghost, trapId, claim) => {
      await progress.rememberName(ghost.uid, ghost.name);
      await bubbles.addComment(maze, ghost, trapId, claim, clock());
    },
  };
};
