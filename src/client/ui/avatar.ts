// Procedural sticker avatars: a username always maps to the same little face (colour + eyes + mouth + topper).
import { navigateTo } from '@devvit/web/client';
import { h } from './dom';
import { iconSvg, type IconName } from './icons';

const K = '#1E1B18';
const HUES = ['#F7A6B4', '#A9D8F5', '#8FD6A0', '#C8B1F2', '#FFB56B', '#7FD4C8', '#E9D8B4', '#F4E06D', '#F29A8A', '#B7C4D6'];

const hash = (s: string): number => {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) {
    x ^= s.charCodeAt(i);
    x = Math.imul(x, 16777619);
  }
  return x >>> 0;
};

const EYES = [
  `<circle cx="14.500" cy="20" r="2.300" fill="${K}"/><circle cx="25.500" cy="20" r="2.300" fill="${K}"/>`,
  `<ellipse cx="14.500" cy="19.500" rx="2.100" ry="3.200" fill="${K}"/><ellipse cx="25.500" cy="19.500" rx="2.100" ry="3.200" fill="${K}"/>`,
  `<path d="M11.500 21q3-4 6 0M22.500 21q3-4 6 0" fill="none" stroke="${K}" stroke-width="2.200" stroke-linecap="round"/>`,
  `<circle cx="14.500" cy="20" r="3.600" fill="#fff" stroke="${K}" stroke-width="1.800"/><circle cx="25.500" cy="20" r="3.600" fill="#fff" stroke="${K}" stroke-width="1.800"/><circle cx="15.300" cy="20.300" r="1.500" fill="${K}"/><circle cx="26.300" cy="20.300" r="1.500" fill="${K}"/>`,
];
const MOUTHS = [
  `<path d="M16.500 26.500q3.500 3 7 0" fill="none" stroke="${K}" stroke-width="2.200" stroke-linecap="round"/>`,
  `<path d="M16 26h8q-1 4.500-4 4.500T16 26z" fill="${K}"/>`,
  `<path d="M17.500 27.500h5" stroke="${K}" stroke-width="2.200" stroke-linecap="round"/>`,
  `<circle cx="20" cy="27.500" r="2" fill="${K}"/>`,
];
const TOPS = [
  '',
  `<path d="M20 5.500c-2-3 0-5 2-5.500 0 2 1 2.500 2.500 2.500-1 2-2.500 3-4.500 3z" fill="#5DAA4F" stroke="${K}" stroke-width="1.800" stroke-linejoin="round"/>`,
  `<path d="M9 9L7.500 2.500 14 6zM31 9l1.500-6.500L26 6z" fill="var(--avc)" stroke="${K}" stroke-width="2.200" stroke-linejoin="round"/>`,
  `<circle cx="8" cy="8" r="4" fill="var(--avc)" stroke="${K}" stroke-width="2.200"/><circle cx="32" cy="8" r="4" fill="var(--avc)" stroke="${K}" stroke-width="2.200"/>`,
];

export const avatarSvg = (name: string): string => {
  const x = hash(name.toLowerCase());
  const c = HUES[x % HUES.length] ?? '#E9D8B4';
  const e = EYES[(x >>> 4) % EYES.length] ?? '';
  const m = MOUTHS[(x >>> 8) % MOUTHS.length] ?? '';
  const t = TOPS[(x >>> 12) % TOPS.length] ?? '';
  return `<svg viewBox="0 0 40 40" style="--avc:${c};overflow:visible" aria-hidden="true" focusable="false">${t}<circle cx="20" cy="21" r="16.500" fill="${c}" stroke="${K}" stroke-width="2.800"/><path d="M9.500 15q3-6 9-7.500" fill="none" stroke="#fff" stroke-width="2.200" stroke-linecap="round" opacity=".7"/>${e}${m}<ellipse cx="11" cy="25" rx="2.400" ry="1.500" fill="#fff" opacity=".45"/><ellipse cx="29" cy="25" rx="2.400" ry="1.500" fill="#fff" opacity=".45"/></svg>`;
};

const keeperSvg = (): string =>
  `<svg viewBox="0 0 40 40" style="overflow:visible" aria-hidden="true" focusable="false"><circle cx="20" cy="21" r="16.500" fill="#4A4238" stroke="${K}" stroke-width="2.800"/><g transform="translate(7 6) scale(.82)">${iconSvg('candle').replace(/<\/?svg[^>]*>/g, '')}</g></svg>`;

export type Badge = 'halo' | 'horns' | 'meh' | null;

/** Avatar disc with an optional halo / horns topper. */
export const avatarEl = (name: string, badge: Badge = null, house = false): HTMLElement => {
  const el = h('span', { class: 'av', svg: house ? keeperSvg() : avatarSvg(name) });
  if (badge === 'halo' || badge === 'horns') el.append(h('span', { class: `badge ${badge}`, svg: iconSvg(badge as IconName) }));
  return el;
};

export const profileUrl = (name: string): string => `https://www.reddit.com/user/${encodeURIComponent(name)}`;

/** Tappable avatar + u/name chip that opens the Reddit profile (the house spirit is not tappable). */
export const whoChip = (
  name: string,
  o: { badge?: Badge; house?: boolean; col?: boolean; label?: string; extra?: Node | null } = {}
): HTMLElement => {
  const kids = [
    avatarEl(name, o.badge ?? null, o.house ?? false),
    h('span', { class: 'nm', text: o.house ? name : `u/${name}` }),
    o.extra ?? null,
  ];
  const cls = `who${o.col ? ' col' : ''}`;
  if (o.house) return h('span', { class: cls, attrs: { 'aria-label': o.label ?? name } }, kids);
  const b = h('button', { class: cls, attrs: { type: 'button', 'aria-label': o.label ?? `u/${name}` } }, kids);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    navigateTo(profileUrl(name));
  });
  return b;
};
