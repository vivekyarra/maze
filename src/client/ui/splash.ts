// Inline feed card. No three.js — keep this module graph tiny. Pictograms only: logo, numbers, usernames.
import { requestExpandedMode } from '@devvit/web/client';
import type { InitResponse } from '../../shared/api';
import { api } from '../net/api';
import { entranceArt } from './art';
import { h, ico, iconBtn } from './dom';
import { compact, formatMs, heartsEl } from './format';
import { medallion } from './titles';
import { setIntent } from './store';

const open = (e: MouseEvent, intent: 'play' | 'ghost'): void => {
  setIntent(intent);
  requestExpandedMode(e, 'game');
};

const logo = (): HTMLElement =>
  h('h1', { class: 'logo', attrs: { 'aria-label': 'Trust Me' } }, [
    h('span', { class: 'w1', text: 'TRUST' }),
    h('span', { class: 'w2', text: 'ME' }),
  ]);

const plaque = (icon: 'runner' | 'flag', n: number | null, label: string, side: string): HTMLElement =>
  h('div', { class: `plaque ${side}`, attrs: { role: 'img', 'aria-label': n === null ? label : `${n} ${label}` } }, [
    ico(icon),
    n === null ? h('span', { class: 'sk', attrs: { style: 'width:30px;height:14px' } }) : h('span', { class: 'plaque-n', text: compact(n) }),
  ]);

export const mountSplash = (root: HTMLElement): void => {
  root.className = 'splash';
  const scene = h('div', { class: 'scene-wrap' });
  let sceneMood = '';

  const render = (d: InitResponse | null, failed: boolean): void => {
    const left = d ? Math.max(0, d.livesTotal - d.livesUsed) : 0;
    const out = d !== null && left === 0;
    const mood = failed ? 'dazed' : out ? 'ghost' : 'wave';
    if (mood !== sceneMood) {
      sceneMood = mood;
      scene.innerHTML = entranceArt(mood);
    }
    const cta = failed
      ? iconBtn('retry', 'Try again', 'rb xl primary cta', () => void loadData())
      : !d
        ? h('span', { class: 'rb xl cta wait' }, [h('span', { class: 'dots' }, [h('i'), h('i'), h('i')])])
        : out
          ? iconBtn('ghost', 'Become a ghost', 'rb xl ghosty pulse cta', (e) => open(e, 'ghost'))
          : iconBtn('play', 'Play', 'rb xl primary pulse cta enter', (e) => open(e, 'play'));

    const parts: (HTMLElement | null)[] = [
      scene,
      h('header', { class: 'top' }, [
        h('div', { class: 'bar' }, [
          d ? h('span', { class: 'chip bare' }, [heartsEl(left, d.livesTotal)]) : h('span', { class: 'sk', attrs: { style: 'width:96px;height:34px' } }),
          d ? h('span', { class: 'chip bare date', text: d.dateLabel }) : null,
          d && d.streak > 1 ? h('span', { class: 'chip', attrs: { 'aria-label': `${d.streak} day streak` } }, [ico('fire'), String(d.streak)]) : h('span', { class: 'bar-pad' }),
        ]),
        logo(),
        d
          ? h('div', { class: 'name-row' }, [
              h('span', { class: 'maze-name', text: d.maze.name }),
              d.bestMs !== null ? h('span', { class: 'chip best', attrs: { 'aria-label': `Best time ${formatMs(d.bestMs)}` } }, [ico('clock'), formatMs(d.bestMs)]) : null,
            ])
          : null,
      ]),
      failed ? h('div', { class: 'fail', attrs: { role: 'img', 'aria-label': 'Could not reach the server' } }, [ico('wifi')]) : null,
      plaque('runner', d ? d.stats.entered : null, 'entered', 'l'),
      plaque('flag', d ? d.stats.escaped : null, 'escaped', 'r'),
      h('footer', { class: 'dock' }, [
        d ? medallion('saint', d.titles.saviour) : h('span', { class: 'dock-pad' }),
        cta,
        d ? medallion('con', d.titles.conArtist) : h('span', { class: 'dock-pad' }),
      ]),
    ];
    root.replaceChildren(...parts.filter((x): x is HTMLElement => x !== null));
    root.classList.toggle('ready', d !== null);
    root.classList.toggle('out', out);
    root.classList.toggle('failed', failed);
  };

  const loadData = async (): Promise<void> => {
    render(null, false);
    try {
      const d = await api.init();
      render(d, false);
    } catch {
      render(null, true);
    }
  };

  void loadData();
};
