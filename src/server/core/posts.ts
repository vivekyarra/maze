// Daily/demo post creation, post <-> maze resolution and the stickied "titles" comment.
import type { Titles } from '../../shared/api';
import type { MazeFull } from '../../shared/maze/types';
import { fail } from './errors';
import type { Game } from './game';
import { K } from './keys';
import { dayLabel, previousDay, utcDay } from './time';
import type { Store } from './store';

/** The Reddit side effects the game needs. Ids are plain strings; the Devvit adapter validates them. */
export type RedditPort = {
  submitPost(opts: {
    title: string;
    mazeId: string;
    fallbackText: string;
  }): Promise<{ id: string; url: string }>;
  /** Posts an app comment and stickies it (best-effort distinguish). */
  submitStickyComment(postId: string, text: string): Promise<{ id: string }>;
  editComment(commentId: string, text: string): Promise<void>;
  submitUserComment(postId: string, text: string): Promise<void>;
  subscribe(): Promise<void>;
};

export type PostResult = {
  mazeId: string;
  postId: string;
  url: string;
  created: boolean;
};

export type Posts = {
  /** Idempotent: creates today's maze + post once; later calls return the existing post. */
  ensureDailyPost(day?: string): Promise<PostResult>;
  createDemoPost(): Promise<PostResult>;
  /** Maze for a post id (falls back to the post's postData hint, then today's maze). */
  resolveMaze(
    postId: string | undefined,
    mazeIdHint?: string
  ): Promise<MazeFull>;
  /** Best-effort, throttled refresh of the stickied titles comment (`force` skips the throttle). */
  refreshSticky(mazeId: string, force?: boolean): Promise<void>;
  /** Final, unthrottled sticky update for yesterday's daily maze (run by the daily scheduler). */
  refreshPreviousDaySticky(): Promise<void>;
};

const STICKY_THROTTLE_MS = 30_000;
const LOCK_SECONDS = 120;
const LOCK_POLLS = 8;
const LOCK_POLL_MS = 500;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export const postUrl = (postId: string): string =>
  `https://www.reddit.com/comments/${postId.replace(/^t3_/, '')}`;

export const stickyText = (titles: Titles): string => {
  const lines = ['Who conned you today? Tell the maze 👇', ''];
  const safe = (n: string): string =>
    /^[A-Za-z0-9_-]{1,32}$/.test(n) ? `u/${n}` : 'a mysterious ghost';
  if (titles.saviour === null && titles.conArtist === null) {
    lines.push(
      'No ghost has saved or conned anyone yet. Be the first to walk in and trust a stranger.'
    );
  } else {
    if (titles.saviour !== null)
      lines.push(
        `😇 Today's Saviour: ${safe(titles.saviour.username)} (${titles.saviour.count} saved)`,
        ''
      );
    if (titles.conArtist !== null)
      lines.push(
        `😈 Today's Con Artist: ${safe(titles.conArtist.username)} (${titles.conArtist.count} conned)`
      );
  }
  return lines.join('\n').trim();
};

export const postTitle = (maze: MazeFull): string =>
  maze.day === undefined
    ? `🧱 Trust Me — Demo Maze: ${maze.name}`
    : `🧱 Trust Me — Maze of ${dayLabel(maze.day)}: ${maze.name}`;

export const createPosts = (
  store: Store,
  game: Game,
  reddit: RedditPort,
  clock: () => number = Date.now
): Posts => {
  const fallbackText = (maze: MazeFull): string =>
    `Trust Me: a daily maze where every trap may be lying. Today's maze: ${maze.name}. Open this post in the Reddit app or on the web to play.`;

  const addSticky = async (maze: MazeFull, postId: string): Promise<void> => {
    try {
      const text = stickyText(await game.titles(maze.id));
      const comment = await reddit.submitStickyComment(postId, text);
      await Promise.all([
        store.set(K.sticky(maze.id), comment.id),
        store.set(K.stickyText(maze.id), text),
        store.set(K.stickyLast(maze.id), String(clock())),
      ]);
    } catch (err) {
      console.error('sticky comment failed', err);
    }
  };

  /**
   * Runs `fn` (post creation) at most once at a time per key. A concurrent caller (the scheduler firing
   * twice, install trigger + scheduler, a moderator double-click) waits for the winner's result via
   * `waitFor` instead of failing.
   */
  const withLock = async <T>(
    key: string,
    fn: () => Promise<T>,
    waitFor: () => Promise<T | null>
  ): Promise<T> => {
    const lockKey = K.lockPost(key);
    const n = await store.incrBy(lockKey, 1);
    await store.expire(lockKey, LOCK_SECONDS);
    if (n !== 1) {
      for (let i = 0; i < LOCK_POLLS; i++) {
        await sleep(LOCK_POLL_MS);
        const done = await waitFor();
        if (done !== null) return done;
      }
      return fail(409, 'Post creation already in progress');
    }
    try {
      return await fn();
    } finally {
      await store.del(lockKey);
    }
  };

  const createFor = async (
    maze: MazeFull,
    dayKey: string | null
  ): Promise<PostResult> => {
    const post = await reddit.submitPost({
      title: postTitle(maze),
      mazeId: maze.id,
      fallbackText: fallbackText(maze),
    });
    await game.mazes.linkPost(maze.id, post.id);
    if (dayKey !== null) await store.set(K.postDay(dayKey), post.id);
    await addSticky(maze, post.id);
    return { mazeId: maze.id, postId: post.id, url: post.url, created: true };
  };

  const ensureDailyPost: Posts['ensureDailyPost'] = async (
    day = utcDay(clock())
  ) => {
    const maze = await game.mazes.ensureDailyMaze(day);
    const existingPost = async (): Promise<PostResult | null> => {
      const postId = await store.get(K.postDay(day));
      return postId === undefined
        ? null
        : { mazeId: maze.id, postId, url: postUrl(postId), created: false };
    };
    return (
      (await existingPost()) ??
      withLock(
        day,
        async () => (await existingPost()) ?? createFor(maze, day),
        existingPost
      )
    );
  };

  const refreshSticky: Posts['refreshSticky'] = async (
    mazeId,
    force = false
  ) => {
    const [[commentId, storedText, lastRaw], titles] = await Promise.all([
      store.mGet([
        K.sticky(mazeId),
        K.stickyText(mazeId),
        K.stickyLast(mazeId),
      ]),
      game.titles(mazeId),
    ]);
    if (commentId === null || commentId === undefined) return;
    const text = stickyText(titles);
    if (storedText === text) return;
    const last = Number(lastRaw ?? 0) || 0;
    if (!force && clock() - last < STICKY_THROTTLE_MS) return;
    await store.set(K.stickyLast(mazeId), String(clock()));
    await reddit.editComment(commentId, text);
    await store.set(K.stickyText(mazeId), text);
  };

  return {
    ensureDailyPost,
    createDemoPost: async () => {
      const maze = await game.mazes.createDemoMaze();
      return createFor(maze, null);
    },
    resolveMaze: async (postId, mazeIdHint) => {
      if (postId !== undefined) {
        const mapped = await game.mazes.mazeIdForPost(postId);
        const byPost =
          mapped === undefined ? null : await game.mazes.getMaze(mapped);
        if (byPost !== null) return byPost;
      }
      if (mazeIdHint !== undefined) {
        const byHint = await game.mazes.getMaze(mazeIdHint);
        if (byHint !== null) return byHint;
      }
      return game.mazes.ensureDailyMaze(utcDay(clock()));
    },
    refreshSticky,
    refreshPreviousDaySticky: async () => {
      const mazeId = await store.get(K.mazeDay(previousDay(utcDay(clock()))));
      if (mazeId !== undefined) await refreshSticky(mazeId, true);
    },
  };
};
