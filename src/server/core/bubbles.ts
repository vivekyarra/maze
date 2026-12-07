// Ghost comments + the per-trap bubble queue (docs/SPEC.md 6.3).
//
// Queue = zset `cviews:{maze}:{trap}`: member = comment id (zero-padded sequence => creation order),
// score = number of runners it has been shown to. Reading the zset by ascending score therefore yields
// exactly the serving order: unused comments first-come-first-served, then fewest views (oldest first).
import type { TrapType } from '../../shared/rules';
import type { MazeFull, Trap } from '../../shared/maze/types';
import { houseClaim } from '../../shared/maze/validate';
import { K } from './keys';
import {
  parseComment,
  parseJson,
  type AssignedBubble,
  type StoredComment,
} from './parse';
import type { Store } from './store';

export const HOUSE_NAME = 'The Old Keeper';
const PAGE = 10;
const MAX_SCORE = 1_000_000_000;

export type Ghost = { uid: string; name: string };

export type Bubbles = {
  addComment(
    maze: MazeFull,
    ghost: Ghost,
    trapId: number,
    claim: TrapType,
    now: number
  ): Promise<StoredComment>;
  getComment(mazeId: string, commentId: string): Promise<StoredComment | null>;
  /** One bubble per trap for `runnerUid` (never their own). Marks every returned comment as seen. */
  assign(maze: MazeFull, runnerUid: string): Promise<AssignedBubble[]>;
  /** Number of real comments on a trap. */
  count(mazeId: string, trapId: number): Promise<number>;
};

export const createBubbles = (store: Store): Bubbles => {
  const getComment = async (
    mazeId: string,
    commentId: string
  ): Promise<StoredComment | null> =>
    parseComment(parseJson(await store.get(K.comment(mazeId, commentId))));

  const count = (mazeId: string, trapId: number): Promise<number> =>
    store.zCard(K.cviews(mazeId, trapId));

  const houseBubble = (maze: MazeFull, trap: Trap): AssignedBubble => ({
    trapId: trap.id,
    commentId: `house:${trap.id}`,
    ghostUid: null,
    username: HOUSE_NAME,
    claim: houseClaim(maze.id, maze, trap),
    isHouse: true,
  });

  // Round trips per trap: 1 zRange page + 1 mGet of its comments + 1 zIncrBy (traps run in parallel).
  const pickForTrap = async (
    maze: MazeFull,
    trap: Trap,
    runnerUid: string
  ): Promise<AssignedBubble | null> => {
    const key = K.cviews(maze.id, trap.id);
    for (let offset = 0; ; offset += PAGE) {
      const page = await store.zRange(key, 0, MAX_SCORE, {
        by: 'score',
        limit: { offset, count: PAGE },
      });
      // No real whispers at all => the house spirit (it vanishes as soon as real comments exist).
      if (page.length === 0)
        return offset === 0 ? houseBubble(maze, trap) : null;
      const raw = await store.mGet(
        page.map((entry) => K.comment(maze.id, entry.member))
      );
      for (const value of raw) {
        const comment = parseComment(parseJson(value ?? undefined));
        if (comment === null || comment.uid === runnerUid) continue;
        // assigned = seen
        await store.zIncrBy(key, comment.id, 1);
        return {
          trapId: trap.id,
          commentId: comment.id,
          ghostUid: comment.uid,
          username: comment.name,
          claim: comment.claim,
          isHouse: false,
        };
      }
      // Only the runner's own whispers: no bubble (in practice unreachable: ghosts have no lives left).
      if (page.length < PAGE) return null;
    }
  };

  return {
    getComment,
    count,
    addComment: async (maze, ghost, trapId, claim, now) => {
      const trap = maze.traps.find((t) => t.id === trapId);
      if (trap === undefined) throw new Error(`Unknown trap ${trapId}`);
      const seq = await store.incrBy(K.commentSeq(maze.id), 1);
      const id = `c${String(seq).padStart(6, '0')}`;
      const comment: StoredComment = {
        id,
        uid: ghost.uid,
        name: ghost.name,
        mazeId: maze.id,
        trapId,
        claim,
        isTrue: claim === trap.real,
        createdAt: now,
      };
      await store.set(K.comment(maze.id, id), JSON.stringify(comment));
      await store.zAdd(K.cviews(maze.id, trapId), { member: id, score: 0 });
      return comment;
    },
    assign: async (maze, runnerUid) => {
      const picked = await Promise.all(
        maze.traps.map((t) => pickForTrap(maze, t, runnerUid))
      );
      return picked.filter((b): b is AssignedBubble => b !== null);
    },
  };
};
