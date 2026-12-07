// One hand-drawn icon set: 32-unit grid, 2.6 ink outline, flat fills, round joins ("sticker" look).
// Static trusted markup only. Every icon is decorative; buttons carry the aria-label.
import type { TrapType } from '../../shared/rules';

const K = '#1E1B18';
const S = `stroke="${K}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"`;

/** An outlined line: fat ink stroke under a coloured one. */
const ln = (d: string, c = '#fff', w = 3): string =>
  `<path d="${d}" fill="none" stroke="${K}" stroke-width="${w + 4.4}" stroke-linecap="round" stroke-linejoin="round"/>` +
  `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;

const FIRE =
  `<path d="M16.5 2.5c.6 5.2 8 8.200 8 16.500a8.500 8.500 0 0 1-17 0c0-4 2-6.300 3.600-8.300.500 2.200 1.400 3.300 2.600 3.800C13.200 10 14 5.800 16.500 2.500z" fill="#FF7A2E" ${S}/>` +
  `<path d="M16 26.500a4.200 4.200 0 0 1-4.200-4.200c0-2.600 2.200-3.700 4.200-7.300 2 3.600 4.200 4.700 4.200 7.300a4.200 4.200 0 0 1-4.200 4.200z" fill="#FFD34D"/>`;
const HOLE =
  `<ellipse cx="16" cy="18" rx="13" ry="8.500" fill="#C9B48B" ${S}/>` +
  `<ellipse cx="16" cy="18.600" rx="9.300" ry="5.300" fill="#17130f"/>` +
  `<path d="M8.500 17.500c1.500-2.600 4.300-4 7.500-4" fill="none" stroke="#5b4f40" stroke-width="1.800" stroke-linecap="round"/>`;
const THORNS =
  `<path d="M5 27C5 9 27 9 27 27" fill="none" stroke="${K}" stroke-width="8.400" stroke-linecap="round"/>` +
  `<path d="M7.500 11.500l-4-3.500 1 5.500zM16 8.500l0-5.500-3 5zM24.500 11.500l4-3.500-1 5.500zM3.800 19l-2.300 4.500 4.300-1.500zM28.200 19l2.300 4.500-4.300-1.500z" fill="#3F8A3A" ${S}/>` +
  `<path d="M5 27C5 9 27 9 27 27" fill="none" stroke="#5DAA4F" stroke-width="4" stroke-linecap="round"/>` +
  `<path d="M11 19.500l3.500 1-2.500 3zM21 19.500l-3.500 1 2.500 3z" fill="#3F8A3A" stroke="${K}" stroke-width="2" stroke-linejoin="round"/>`;

const HALO =
  `<ellipse cx="16" cy="16" rx="11.500" ry="5.500" fill="none" stroke="${K}" stroke-width="7.400"/>` +
  `<ellipse cx="16" cy="16" rx="11.500" ry="5.500" fill="none" stroke="#F6C544" stroke-width="3.400"/>` +
  `<path d="M8 13.200c2-1.300 4.500-2 7-2.100" fill="none" stroke="#FFF1B8" stroke-width="1.600" stroke-linecap="round"/>`;
const HORNS =
  `<path d="M13 19C6.500 18.500 2.500 13 3.500 5c2.500 4.500 6 6.500 10.500 7.500z" fill="#9C6ADE" ${S}/>` +
  `<path d="M19 19c6.500-.5 10.500-6 9.500-14-2.500 4.500-6 6.500-10.500 7.500z" fill="#9C6ADE" ${S}/>`;

const SPEAKER = `<path d="M4.500 12.500h5l7-6.500v20l-7-6.500h-5z" fill="#fff" ${S}/>`;

const ICONS = {
  play: `<path d="M10 6.800v18.400a1.800 1.800 0 0 0 2.800 1.500l14.200-9.200a1.800 1.800 0 0 0 0-3L12.800 5.300A1.800 1.800 0 0 0 10 6.800z" fill="#fff" ${S}/>`,
  pause: `<rect x="7" y="6" width="7" height="20" rx="2.200" fill="#fff" ${S}/><rect x="18" y="6" width="7" height="20" rx="2.200" fill="#fff" ${S}/>`,
  retry: ln('M25 16a9 9 0 1 1-3.200-6.900') + `<path d="M26.500 3.800l-.3 8.200-8-1.800z" fill="#fff" ${S}/>`,
  close: ln('M9 9l14 14M23 9L9 23', K, 1.6),
  check: ln('M7 17l6 6L25.500 9.500'),
  plus: ln('M16 7v18M7 16h18'),
  next: ln('M6 16h18M16.500 8.500L24 16l-7.500 7.500'),
  up: ln('M16 26V7M8.500 14.500L16 7l7.500 7.500'),
  down: ln('M16 6v19M8.500 17.500L16 25l7.500-7.500'),
  left: ln('M26 16H7M14.500 8.500L7 16l7.500 7.500'),
  right: ln('M6 16h19M17.500 8.500L25 16l-7.500 7.500'),
  exit:
    `<path d="M6 27V6.500A1.500 1.500 0 0 1 7.500 5h10A1.500 1.500 0 0 1 19 6.500V27z" fill="#C98A5A" ${S}/><circle cx="15" cy="16.500" r="1.500" fill="${K}"/>` +
    ln('M21 16h8M25.500 12l4 4-4 4', '#fff', 2.4),
  sound: SPEAKER + ln('M21 12a6 6 0 0 1 0 8', '#fff', 2) + ln('M24.500 8.500a11 11 0 0 1 0 15', '#fff', 2),
  mute: SPEAKER + ln('M21.500 12.500l7 7M28.500 12.500l-7 7', '#F0562E', 2.2),
  trophy:
    ln('M9.500 8H5.500c0 4.500 2 7 5.500 7M22.500 8h4c0 4.500-2 7-5.500 7', '#F6C544', 2) +
    `<path d="M11.500 27.500h9v-3.500h-9z" fill="#D99A1C" ${S}/><path d="M16 19v5" ${S}/>` +
    `<path d="M9 4.500h14v8.500a7 7 0 0 1-14 0z" fill="#F6C544" ${S}/><path d="M12.500 8v4.500" stroke="#FFF1B8" stroke-width="2" stroke-linecap="round"/>`,
  share:
    `<path d="M4.500 8.500a3.500 3.500 0 0 1 3.500-3.500h16a3.500 3.500 0 0 1 3.500 3.500v9.500a3.500 3.500 0 0 1-3.500 3.500h-8.500l-6.500 6v-6H8a3.500 3.500 0 0 1-3.500-3.500z" fill="#fff" ${S}/>` +
    `<circle cx="11" cy="13.300" r="1.700" fill="${K}"/><circle cx="16" cy="13.300" r="1.700" fill="${K}"/><circle cx="21" cy="13.300" r="1.700" fill="${K}"/>`,
  // A comment bubble with an orange "up" arrow: post this card as a comment.
  post:
    `<path d="M4.500 8.500a3.500 3.500 0 0 1 3.500-3.500h16a3.500 3.500 0 0 1 3.500 3.500v9.500a3.500 3.500 0 0 1-3.500 3.500h-8.500l-6.500 6v-6H8a3.500 3.500 0 0 1-3.500-3.500z" fill="#fff" ${S}/>` +
    ln('M16 17.500V9.500M12.200 13L16 9.200l3.800 3.800', '#F58A1F', 2.4),
  // A person with a plus badge: follow this user.
  follow:
    `<circle cx="12.500" cy="10" r="5.300" fill="#fff" ${S}/><path d="M3 27.500a9.500 9.500 0 0 1 19 0z" fill="#fff" ${S}/>` +
    `<circle cx="24" cy="20.500" r="6.300" fill="#F58A1F" ${S}/><path d="M24 17.300v6.400M20.800 20.500h6.400" stroke="#fff" stroke-width="2.600" stroke-linecap="round"/>`,
  // An envelope: message this user.
  mail: `<rect x="3.500" y="7.500" width="25" height="18" rx="3" fill="#fff" ${S}/><path d="M4.500 9.500l11.500 8.500 11.500-8.500" fill="none" ${S}/>`,
  bubble: `<path d="M4.500 8.500a3.500 3.500 0 0 1 3.500-3.500h16a3.500 3.500 0 0 1 3.500 3.500v9.500a3.500 3.500 0 0 1-3.500 3.500h-8.500l-6.500 6v-6H8a3.500 3.500 0 0 1-3.500-3.500z" fill="#FFF6E3" ${S}/>`,
  ghost:
    `<path d="M5.500 27.500V15a10.500 10.500 0 0 1 21 0v12.500l-3.500-2.800-3.500 2.800-3.500-2.800-3.500 2.800-3.500-2.800z" fill="#EAF6FF" ${S}/>` +
    `<ellipse cx="12.300" cy="15" rx="1.900" ry="2.600" fill="${K}"/><ellipse cx="19.700" cy="15" rx="1.900" ry="2.600" fill="${K}"/>`,
  runner:
    `<circle cx="16" cy="16.500" r="11.500" fill="#FFD23F" ${S}/>` +
    `<ellipse cx="11.800" cy="15" rx="1.900" ry="2.500" fill="#3A2416"/><ellipse cx="20.200" cy="15" rx="1.900" ry="2.500" fill="#3A2416"/>` +
    `<path d="M13 20q3 2.600 6 0" fill="none" stroke="#3A2416" stroke-width="2" stroke-linecap="round"/>`,
  flag:
    `<path d="M9 5.500h17l-3.500 5.500 3.500 5.500H9z" fill="#fff" ${S}/><path d="M9 5.500h5.500V11H9zM14.500 11H20v5.500h-5.500z" fill="${K}"/><path d="M20 5.500h6l-3.500 5.500H20z" fill="${K}"/>` +
    ln('M8 4v24', '#C98A5A', 2),
  clock: `<circle cx="16" cy="17" r="10.500" fill="#fff" ${S}/><path d="M16 11v6.500l4 2.500" fill="none" ${S}/><path d="M13 3.500h6" ${S}/>`,
  fire: FIRE,
  hole: HOLE,
  thorns: THORNS,
  halo: HALO,
  horns: HORNS,
  meh: `<circle cx="16" cy="16" r="9" fill="#D8D2C4" ${S}/><path d="M11.500 16h9" ${S}/>`,
  eye:
    `<path d="M2.500 16s5-8.500 13.500-8.500S29.500 16 29.500 16s-5 8.500-13.500 8.500S2.500 16 2.500 16z" fill="#fff" ${S}/>` +
    `<circle cx="16" cy="16" r="5.200" fill="#3F8CC4" stroke="${K}" stroke-width="2.200"/><circle cx="16" cy="16" r="2" fill="${K}"/><circle cx="17.800" cy="14.200" r="1.100" fill="#fff"/>`,
  wifi:
    ln('M4.500 13a16.500 16.500 0 0 1 23 0', '#fff', 2.4) +
    ln('M9.500 18.500a9.500 9.500 0 0 1 13 0', '#fff', 2.4) +
    `<circle cx="16" cy="24.500" r="2.600" fill="#fff" ${S}/>` +
    ln('M6.500 4.500l19 24', '#F0562E', 2.6),
  candle:
    `<rect x="11" y="14" width="10" height="14" rx="2" fill="#FFF6E3" ${S}/><path d="M16 14v-2" ${S}/>` +
    `<path d="M16 2.500c2.500 3 4 4.500 4 6.500a4 4 0 0 1-8 0c0-2 1.500-3.500 4-6.500z" fill="#FFD34D" ${S}/>`,
  hand: `<path d="M12.500 17V6.200a3.200 3.200 0 0 1 6.400 0V14h3.300a4.300 4.300 0 0 1 4.300 4.300V21a8.500 8.500 0 0 1-8.500 8.500h-1.500a8.500 8.500 0 0 1-7.800-5.200l-2.400-5.600a2.500 2.500 0 0 1 4.500-2.200z" fill="#fff" ${S}/>`,
  uturn: ln('M10 27V14a6.500 6.500 0 0 1 13 0v5') + `<path d="M17 18h12l-6 8z" fill="#fff" ${S}/>`,
  walk:
    ln('M17 11l-1 8M16 19l-4 3.500-2 5.500M16 19l3.500 4.500 1 5M17 13l-4.500 3.500M17 13l4 3.200 2-1.200') +
    `<circle cx="17.500" cy="6" r="3.600" fill="#fff" ${S}/>`,
  run:
    ln('M3 8.500h4.500M2 13.500h3.500', '#fff', 1.4) +
    ln('M19.500 11.500L15 18.500l6 3-.5 6M15 18.500l-4.500 4.500-6 0M19 13.500l5.500 2M19 13.500l-6.500 .5') +
    `<circle cx="21.500" cy="6.500" r="3.600" fill="#fff" ${S}/>`,
  heartbreak:
    `<path d="M16 27.500S3.500 20 3.500 11.500c0-3.900 3-7 6.700-7 2.400 0 4.500 1.300 5.800 3.300 1.300-2 3.400-3.300 5.800-3.300 3.700 0 6.700 3.100 6.700 7C28.500 20 16 27.500 16 27.500z" fill="#B9B1A4" ${S}/>` +
    `<path d="M16 8l-3 5 5 3-3 5" fill="none" ${S}/>`,
  crown: `<path d="M5 24.500L3.500 9.500l7 5.500L16 5.500l5.500 9.500 7-5.500L27 24.500z" fill="#F6C544" ${S}/>`,
  cube:
    `<path d="M16 4l11 6v12l-11 6-11-6V10z" fill="#D8D2C4" ${S}/><path d="M5 10l11 6 11-6M16 16v12" fill="none" ${S}/>` +
    ln('M6 4.500l20 23', '#F0562E', 2.6),
  bolt: ln('M9 9l14 14M23 9L9 23', '#F0562E', 3.4),
} as const;

export type IconName = keyof typeof ICONS;

export const iconSvg = (name: IconName): string =>
  `<svg class="ic" viewBox="0 0 32 32" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;

export const trapIcon = (t: TrapType): IconName => t;
