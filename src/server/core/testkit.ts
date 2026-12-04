// Shared helpers for the unit tests (not a test file itself).
import { correctAction, type Action } from '../../shared/rules';
import type { Cell, MazeFull, Trap } from '../../shared/maze/types';
import { DX, DY, isOpen } from '../../shared/maze/types';
import { createMemoryStore, type MemoryStore } from './memoryStore';
import type { Game, Player } from './game';
import type { Posts, RedditPort } from './posts';
import { createServices } from './services';

export type FakeReddit = RedditPort & {
  posts: { title: string; mazeId: string }[];
  comments: { postId: string; text: string; runAs: 'APP' | 'USER' }[];
  edits: { commentId: string; text: string }[];
  subscribed: number;
  failComments: boolean;
};

export const createFakeReddit = (): FakeReddit => {
  const fake: FakeReddit = {
    posts: [],
    comments: [],
    edits: [],
    subscribed: 0,
    failComments: false,
    submitPost: async ({ title, mazeId }) => {
      fake.posts.push({ title, mazeId });
      const id = `t3_fake${fake.posts.length}`;
      return {
        id,
        url: `https://www.reddit.com/comments/fake${fake.posts.length}`,
      };
    },
    submitStickyComment: async (postId, text) => {
      fake.comments.push({ postId, text, runAs: 'APP' });
      return { id: `t1_sticky${fake.comments.length}` };
    },
    editComment: async (commentId, text) => {
      fake.edits.push({ commentId, text });
    },
    submitUserComment: async (postId, text) => {
      if (fake.failComments) throw new Error('reddit down');
      fake.comments.push({ postId, text, runAs: 'USER' });
    },
    subscribe: async () => {
      fake.subscribed++;
    },
  };
  return fake;
};

export type Env = {
  store: MemoryStore;
  game: Game;
  posts: Posts;
  reddit: FakeReddit;
  now: () => number;
  advance: (ms: number) => void;
  setTime: (ms: number) => void;
};

export const START_TIME = Date.UTC(2026, 11, 9, 12, 0, 0);

export const makeEnv = (): Env => {
  let t = START_TIME;
  const now = (): number => t;
  const store = createMemoryStore(now);
  const reddit = createFakeReddit();
  const { game, posts } = createServices(store, reddit, now);
  return {
    store,
    game,
    posts,
    reddit,
    now,
    advance: (ms) => void (t += ms),
    setTime: (ms) => void (t = ms),
  };
};

export const player = (name: string): Player => ({ uid: `uid_${name}`, name });

/** Shortest start -> exit path (list of cells). */
export const shortestPath = (maze: MazeFull): Cell[] => {
  const prev = new Map<number, number>();
  const idx = (c: Cell): number => c.y * maze.size + c.x;
  const queue: Cell[] = [maze.start];
  prev.set(idx(maze.start), -1);
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    if (cur === undefined) break;
    for (const d of [0, 1, 2, 3] as const) {
      if (!isOpen(maze, cur, d)) continue;
      const next = { x: cur.x + (DX[d] ?? 0), y: cur.y + (DY[d] ?? 0) };
      if (prev.has(idx(next))) continue;
      prev.set(idx(next), idx(cur));
      queue.push(next);
    }
  }
  const path: Cell[] = [];
  for (let i = idx(maze.exit); i !== -1; i = prev.get(i) ?? -1) {
    path.push({ x: i % maze.size, y: Math.floor(i / maze.size) });
  }
  return path.reverse();
};

export const trapAt = (maze: MazeFull, c: Cell): Trap | undefined =>
  maze.traps.find((t) => t.x === c.x && t.y === c.y);

export const rightAction = (t: Trap): Action => correctAction(t.real);

export const wrongAction = (t: Trap): Action =>
  correctAction(t.real) === 'jump' ? 'roll' : 'jump';

export const FIXED_SEED = 'unit-test-seed-1';

export const testMaze = (
  env: Env,
  id = 'test-maze',
  seed = FIXED_SEED
): Promise<MazeFull> => env.game.mazes.createDemoMaze({ id, seed });
