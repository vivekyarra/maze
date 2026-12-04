// Per-player progress: lives, stats, streaks, names, leaderboard rows.
import { LIVES_PER_DAY } from '../../shared/rules';
import type { LeaderRow, MazeStats } from '../../shared/api';
import { fail } from './errors';
import { K } from './keys';
import { toInt } from './parse';
import { previousDay } from './time';
import type { Store } from './store';

export type Progress = {
  livesUsed(mazeId: string, uid: string): Promise<number>;
  /** Atomically takes a life, or throws 403 when none are left. Returns lives used (incl. this one). */
  consumeLife(mazeId: string, uid: string): Promise<number>;
  /**
   * Gives a life back. Refused (false) once the player has entered ghost mode on this maze: they have
   * seen the true trap types, so they must never get to run again.
   */
  refundLife(mazeId: string, uid: string): Promise<boolean>;
  /** Marks that the player is entering ghost mode (see refundLife). */
  markGhost(mazeId: string, uid: string): Promise<void>;
  unmarkGhost(mazeId: string, uid: string): Promise<void>;
  rememberName(uid: string, name: string): Promise<void>;
  nameOf(uid: string): Promise<string>;
  stats(mazeId: string): Promise<MazeStats>;
  noteEntered(mazeId: string, uid: string): Promise<void>;
  noteEscaped(mazeId: string, uid: string): Promise<void>;
  noteDeath(mazeId: string): Promise<void>;
  /** Called when a player starts an attempt on a maze of `maze day === today`. Returns the new streak. */
  touchStreak(uid: string, today: string): Promise<number>;
  currentStreak(uid: string, today: string): Promise<number>;
  bestScore(mazeId: string, uid: string): Promise<number | undefined>;
  /** Records a finish; returns whether it is a new personal best. */
  recordFinish(
    mazeId: string,
    uid: string,
    ms: number,
    livesUsed: number
  ): Promise<{ newBest: boolean; score: number }>;
  rankOf(mazeId: string, uid: string): Promise<number | null>;
  topRows(mazeId: string, n: number): Promise<LeaderRow[]>;
  rowFor(mazeId: string, uid: string): Promise<LeaderRow | null>;
};

export const msOfScore = (score: number): number => Math.floor(score / 10);
export const livesOfScore = (score: number): number =>
  score - msOfScore(score) * 10;

export const createProgress = (store: Store): Progress => {
  const livesUsed = async (mazeId: string, uid: string): Promise<number> =>
    Math.min(
      LIVES_PER_DAY,
      Math.max(0, toInt(await store.get(K.lives(mazeId, uid))))
    );

  // Ordering matters (see game.requireGhost): decrement first, then look for the ghost mark.
  const refundLife = async (mazeId: string, uid: string): Promise<boolean> => {
    const key = K.lives(mazeId, uid);
    const n = await store.incrBy(key, -1);
    if (n < 0) {
      await store.incrBy(key, 1);
      return false;
    }
    if ((await store.get(K.ghostMark(mazeId, uid))) !== undefined) {
      await store.incrBy(key, 1);
      return false;
    }
    return true;
  };

  const nameOf = async (uid: string): Promise<string> =>
    (await store.hGet(K.user(uid), 'name')) ?? uid;

  const rank = async (mazeId: string, uid: string): Promise<number | null> => {
    const r = await store.zRank(K.lb(mazeId), uid);
    return r === undefined ? null : r + 1;
  };

  const toRow = async (
    position: number,
    uid: string,
    score: number
  ): Promise<LeaderRow> => ({
    rank: position,
    username: await nameOf(uid),
    ms: msOfScore(score),
    livesUsed: livesOfScore(score),
  });

  return {
    livesUsed,
    consumeLife: async (mazeId, uid) => {
      const n = await store.incrBy(K.lives(mazeId, uid), 1);
      if (n > LIVES_PER_DAY) {
        await store.incrBy(K.lives(mazeId, uid), -1);
        return fail(403, 'No lives left on this maze');
      }
      return n;
    },
    refundLife,
    markGhost: async (mazeId, uid) => {
      await store.set(K.ghostMark(mazeId, uid), '1');
    },
    unmarkGhost: async (mazeId, uid) => {
      await store.del(K.ghostMark(mazeId, uid));
    },
    rememberName: async (uid, name) => {
      await store.hSet(K.user(uid), { name });
    },
    nameOf,
    stats: async (mazeId) => {
      const h = await store.hGetAll(K.stats(mazeId));
      return {
        entered: toInt(h['entered']),
        escaped: toInt(h['escaped']),
        deaths: toInt(h['deaths']),
      };
    },
    noteEntered: async (mazeId, uid) => {
      if ((await store.hSetNX(K.played(mazeId), uid, '1')) === 1)
        await store.hIncrBy(K.stats(mazeId), 'entered', 1);
    },
    noteEscaped: async (mazeId, uid) => {
      if ((await store.hSetNX(K.escaped(mazeId), uid, '1')) === 1)
        await store.hIncrBy(K.stats(mazeId), 'escaped', 1);
    },
    noteDeath: async (mazeId) => {
      await store.hIncrBy(K.stats(mazeId), 'deaths', 1);
    },
    touchStreak: async (uid, today) => {
      const h = await store.hGetAll(K.user(uid));
      const last = h['lastDay'];
      const streak = toInt(h['streak']);
      if (last === today) return Math.max(1, streak);
      const next = last === previousDay(today) ? streak + 1 : 1;
      await store.hSet(K.user(uid), {
        streak: String(next),
        lastDay: today,
        bestStreak: String(Math.max(next, toInt(h['bestStreak']))),
      });
      return next;
    },
    currentStreak: async (uid, today) => {
      const h = await store.hGetAll(K.user(uid));
      const last = h['lastDay'];
      return last === today || last === previousDay(today)
        ? toInt(h['streak'])
        : 0;
    },
    bestScore: (mazeId, uid) => store.zScore(K.lb(mazeId), uid),
    recordFinish: async (mazeId, uid, ms, lives) => {
      const score = ms * 10 + lives;
      const prev = await store.zScore(K.lb(mazeId), uid);
      const newBest = prev === undefined || score < prev;
      if (newBest) await store.zAdd(K.lb(mazeId), { member: uid, score });
      return { newBest, score: newBest ? score : (prev ?? score) };
    },
    rankOf: rank,
    topRows: async (mazeId, n) => {
      const rows = await store.zRange(K.lb(mazeId), 0, n - 1, { by: 'rank' });
      return Promise.all(rows.map((r, i) => toRow(i + 1, r.member, r.score)));
    },
    rowFor: async (mazeId, uid) => {
      const score = await store.zScore(K.lb(mazeId), uid);
      const position = await rank(mazeId, uid);
      return score === undefined || position === null
        ? null
        : toRow(position, uid, score);
    },
  };
};
