// Daily titles: Saviour (most "saved") and Con Artist (most "conned") per maze.
import type { Title, Titles } from '../../shared/api';
import { K } from './keys';
import type { Store } from './store';

/** Ties are broken deterministically by the zset order (member id), never by randomness. */
export const getTitles = async (
  store: Store,
  mazeId: string
): Promise<Titles> => {
  const top = async (key: string): Promise<Title | null> => {
    const best = (
      await store.zRange(key, 0, 0, { by: 'rank', reverse: true })
    )[0];
    if (best === undefined || best.score < 1) return null;
    const name = await store.hGet(K.user(best.member), 'name');
    return { username: name ?? best.member, count: best.score };
  };
  const [saviour, conArtist] = await Promise.all([
    top(K.saved(mazeId)),
    top(K.conned(mazeId)),
  ]);
  return { saviour, conArtist };
};
