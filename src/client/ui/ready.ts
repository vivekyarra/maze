// "Ready" layer over the live 3D scene: maze banner, hearts and ONE big round play button.
import type { InitResponse } from '../../shared/api';
import { h, ico, iconBtn, setIcon } from './dom';
import { formatMs, heartsEl } from './format';
import { openOverlay, type Overlay } from './overlay';
import { pebbleSvg } from './pebble';

export type ReadyActions = {
  onStart: (e: MouseEvent) => void;
  onGhost: (e: MouseEvent) => void;
  onLeaderboard: () => void;
  onToggleSound: () => boolean;
  muted: boolean;
};

export const showReady = (host: HTMLElement, d: InitResponse, a: ReadyActions): Overlay => {
  const left = Math.max(0, d.livesTotal - d.livesUsed);
  const out = left === 0;
  const sound = iconBtn(a.muted ? 'mute' : 'sound', 'Sound', 'rb sm', () => {
    setIcon(sound, a.onToggleSound() ? 'mute' : 'sound');
  });
  const board = iconBtn('trophy', 'Leaderboard', 'rb sm', () => a.onLeaderboard());

  const cta = out
    ? iconBtn('ghost', 'Become a ghost', 'rb xl ghosty pulse cta', (e) => a.onGhost(e))
    : iconBtn('play', 'Play', 'rb xl primary pulse cta start', (e) => a.onStart(e));

  const banner = h('div', { class: 'banner' }, [
    // the real 3D Pebble waves from the maze behind this card; only the ghost needs a stand-in
    out ? h('span', { class: 'banner-pebble', svg: pebbleSvg('ghost') }) : null,
    h('span', { class: 'banner-name', text: d.maze.name }),
    h('span', { class: 'banner-date', text: d.dateLabel }),
  ]);

  const chips = h('div', { class: 'ready-chips' }, [
    d.bestMs !== null ? h('span', { class: 'chip', attrs: { 'aria-label': `Best time ${formatMs(d.bestMs)}` } }, [ico('clock'), formatMs(d.bestMs)]) : null,
    d.streak > 1 ? h('span', { class: 'chip', attrs: { 'aria-label': `${d.streak} day streak` } }, [ico('fire'), String(d.streak)]) : null,
  ]);

  return openOverlay(
    host,
    'free',
    `ready${out ? ' out' : ''}`,
    [
      h('div', { class: 'ready-top' }, [board, banner, sound]),
      h('div', { class: 'ready-bottom' }, [chips, h('div', { class: 'ready-lives' }, [heartsEl(left, d.livesTotal)]), cta]),
    ],
    undefined,
    d.maze.name
  );
};
