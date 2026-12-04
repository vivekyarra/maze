// Maze storage: secret seed, daily mazes, demo mazes, post <-> maze links.
import { generateMaze } from '../../shared/maze/generate';
import type { MazeFull } from '../../shared/maze/types';
import { fail } from './errors';
import { K } from './keys';
import { parseJson, parseMazeFull } from './parse';
import { randomHex } from './random';
import { isDayString } from './time';
import type { Store } from './store';

export type MazeRepo = {
  /** Server-only secret that makes daily mazes unguessable ahead of time. Created once. */
  secret(): Promise<string>;
  getMaze(mazeId: string): Promise<MazeFull | null>;
  /** The maze for a UTC day (YYYY-MM-DD); generated and stored on first use. */
  ensureDailyMaze(day: string): Promise<MazeFull>;
  /**
   * A permanent maze with a random seed and its own id. No day by default; pass `day` (YYYY-MM-DD)
   * to date-stamp it (the web demo shows today's date instead of "Demo").
   */
  createDemoMaze(opts?: {
    id?: string;
    seed?: string;
    day?: string;
  }): Promise<MazeFull>;
  linkPost(mazeId: string, postId: string): Promise<void>;
  mazeIdForPost(postId: string): Promise<string | undefined>;
  postIdForMaze(mazeId: string): Promise<string | undefined>;
};

const CACHE_LIMIT = 64;

export const createMazeRepo = (store: Store, clock: () => number): MazeRepo => {
  const secret = async (): Promise<string> => {
    const existing = await store.get(K.secret);
    if (existing !== undefined && existing !== '') return existing;
    await store.set(K.secret, randomHex(24), { nx: true });
    const stored = await store.get(K.secret);
    if (stored === undefined || stored === '')
      return fail(500, 'Could not initialise the maze secret');
    return stored;
  };

  // Stored mazes and post links never change once written, so parsed copies are cached per server
  // instance (saves a redis round trip + JSON parse on every request). Bounded; oldest evicted first.
  const mazeCache = new Map<string, MazeFull>();
  const postCache = new Map<string, string>();
  const remember = <V>(cache: Map<string, V>, key: string, value: V): V => {
    cache.delete(key);
    cache.set(key, value);
    if (cache.size > CACHE_LIMIT) {
      const oldest = cache.keys().next();
      if (oldest.done !== true) cache.delete(oldest.value);
    }
    return value;
  };

  const getMaze = async (mazeId: string): Promise<MazeFull | null> => {
    const cached = mazeCache.get(mazeId);
    if (cached !== undefined) return cached;
    const maze = parseMazeFull(parseJson(await store.get(K.maze(mazeId))));
    return maze === null ? null : remember(mazeCache, mazeId, maze);
  };

  /** Store (first writer wins) and read back so concurrent creators agree. */
  const persist = async (maze: MazeFull): Promise<MazeFull> => {
    await store.set(K.maze(maze.id), JSON.stringify(maze), { nx: true });
    return (await getMaze(maze.id)) ?? maze;
  };

  const ensureDailyMaze = async (day: string): Promise<MazeFull> => {
    if (!isDayString(day)) return fail(400, 'Bad day');
    const id = `day-${day}`;
    const existing = await getMaze(id);
    if (existing !== null) return existing;
    const seed = `${await secret()}|${id}`;
    const maze = await persist({
      ...generateMaze(seed, { id, day }),
      createdAt: clock(),
    });
    await store.set(K.mazeDay(day), id);
    return maze;
  };

  const createDemoMaze = async (
    opts: { id?: string; seed?: string; day?: string } = {}
  ): Promise<MazeFull> => {
    if (opts.day !== undefined && !isDayString(opts.day))
      return fail(400, 'Bad day');
    const id = opts.id ?? `demo-${randomHex(5)}`;
    const existing = await getMaze(id);
    if (existing !== null) return existing;
    const seed = opts.seed ?? `${await secret()}|${id}`;
    const gen = opts.day === undefined ? { id } : { id, day: opts.day };
    return persist({ ...generateMaze(seed, gen), createdAt: clock() });
  };

  return {
    secret,
    getMaze,
    ensureDailyMaze,
    createDemoMaze,
    linkPost: async (mazeId, postId) => {
      await Promise.all([
        store.set(K.postOfMaze(mazeId), postId),
        store.set(K.mazeOfPost(postId), mazeId),
      ]);
      remember(postCache, postId, mazeId);
    },
    mazeIdForPost: async (postId) => {
      const cached = postCache.get(postId);
      if (cached !== undefined) return cached;
      const mazeId = await store.get(K.mazeOfPost(postId));
      return mazeId === undefined
        ? undefined
        : remember(postCache, postId, mazeId);
    },
    postIdForMaze: (mazeId) => store.get(K.postOfMaze(mazeId)),
  };
};
