// Saviour / Con Artist of the day as two trophy medallions (halo / horns over the avatar).
import type { Title, Titles } from '../../shared/api';
import { whoChip } from './avatar';
import { h } from './dom';
import { iconSvg } from './icons';

export const medallion = (kind: 'saint' | 'con', t: Title | null): HTMLElement => {
  const badge = kind === 'saint' ? 'halo' : 'horns';
  const what = kind === 'saint' ? 'Saviour of the day' : 'Con artist of the day';
  if (!t)
    return h('div', { class: `medal none${kind === 'con' ? ' con' : ''}`, attrs: { role: 'img', 'aria-label': `${what}: nobody yet` } }, [
      h('span', { class: 'ghosted' }, [h('span', { class: `badge ${badge}`, svg: iconSvg(badge) })]),
    ]);
  return h('div', { class: `medal${kind === 'con' ? ' con' : ''}` }, [
    whoChip(t.username, { badge, label: `${what}: u/${t.username}, ${t.count}` }),
    h('span', { class: 'n', text: String(t.count) }),
  ]);
};

export const titlesRow = (t: Titles): HTMLElement =>
  h('div', { class: 'medals' }, [medallion('saint', t.saviour), medallion('con', t.conArtist)]);
