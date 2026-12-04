// Wires the game service and the posts service together (they reference each other).
import { createGame, type Game } from './game';
import { createPosts, type Posts, type RedditPort } from './posts';
import type { Store } from './store';

export type Services = { game: Game; posts: Posts };

export const createServices = (
  store: Store,
  reddit: RedditPort,
  clock: () => number = Date.now
): Services => {
  const late: { posts?: Posts } = {};
  const game = createGame(store, {
    clock,
    onOutcome: async (mazeId) => {
      await late.posts?.refreshSticky(mazeId);
    },
  });
  const posts = createPosts(store, game, reddit, clock);
  late.posts = posts;
  return { game, posts };
};
