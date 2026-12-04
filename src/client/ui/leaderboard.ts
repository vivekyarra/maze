// Leaderboard: podium for the top 3, compact rows below, your row highlighted. No copy, only pictograms.
import type { LeaderboardResponse, LeaderRow } from '../../shared/api';
import { whoChip } from './avatar';
import { h, ico, iconBtn } from './dom';
import { compact, formatMs } from './format';
import { closeBtn, openOverlay, type Overlay } from './overlay';
import { pebbleSvg } from './pebble';
import { titlesRow } from './titles';

const row = (r: LeaderRow, me: boolean): HTMLElement =>
  h('li', { class: `lb-row${me ? ' me' : ''}` }, [
    h('span', { class: 'lb-rank', text: String(r.rank) }),
    whoChip(r.username),
    h('span', { class: 'lb-time', text: formatMs(r.ms) }),
  ]);

const step = (r: LeaderRow | undefined, place: 1 | 2 | 3, me: string): HTMLElement =>
  h('div', { class: `pod p${place}${r && r.username === me ? ' me' : ''}` }, [
    place === 1 ? ico('crown', 'pod-crown') : null,
    r ? whoChip(r.username, { col: true, label: `Rank ${place}: u/${r.username}, ${formatMs(r.ms)}` }) : h('span', { class: 'pod-empty' }),
    h('span', { class: 'pod-time', text: r ? formatMs(r.ms) : '' }),
    h('div', { class: 'pod-block' }, [h('span', { class: 'pod-n', text: String(place) })]),
  ]);

const stat = (icon: 'runner' | 'flag' | 'heartbreak', n: number, label: string): HTMLElement =>
  h('span', { class: 'chip', attrs: { 'aria-label': `${n} ${label}` } }, [ico(icon), compact(n)]);

export const showLeaderboard = (
  host: HTMLElement,
  load: () => Promise<LeaderboardResponse>,
  me: string,
  onClose: () => void
): Overlay => {
  const body = h('div', { class: 'lb-body' }, [
    h('div', { class: 'podium' }, [1, 2, 3].map((i) => h('span', { class: `sk pod-sk s${i}` }))),
    h('ul', { class: 'lb-list' }, Array.from({ length: 4 }, () => h('li', { class: 'lb-row' }, [h('span', { class: 'sk', attrs: { style: 'width:100%;height:26px' } })]))),
  ]);
  const ov = openOverlay(
    host,
    'sheet',
    'leaderboard',
    [h('div', { class: 'lb-peek', svg: pebbleSvg('wave') }), h('div', { class: 'lb-crest' }, [ico('trophy')]), closeBtn(() => close()), body],
    () => close(),
    'Leaderboard'
  );
  const close = (): void => {
    void ov.close();
    onClose();
  };

  const fill = async (): Promise<void> => {
    try {
      const d = await load();
      const mine = d.me;
      const inTop = mine !== null && d.top.some((r) => r.rank === mine.rank);
      const rest = d.top.slice(3);
      const parts: (HTMLElement | null)[] = [
        h('div', { class: 'podium' }, [
          step(d.top[1], 2, me),
          step(d.top[0], 1, me),
          step(d.top[2], 3, me),
        ]),
        rest.length ? h('ul', { class: 'lb-list' }, rest.map((r) => row(r, r.username === me))) : null,
        mine && !inTop ? h('ul', { class: 'lb-list lb-me' }, [row(mine, true)]) : null,
        h('div', { class: 'lb-foot' }, [
          titlesRow(d.titles),
          h('div', { class: 'lb-stats' }, [
            stat('runner', d.stats.entered, 'entered'),
            stat('flag', d.stats.escaped, 'escaped'),
            stat('heartbreak', d.stats.deaths, 'falls'),
          ]),
        ]),
      ];
      body.replaceChildren(...parts.filter((x): x is HTMLElement => x !== null));
    } catch {
      body.replaceChildren(
        h('div', { class: 'lb-fail' }, [h('div', { class: 'dlg-pebble', svg: pebbleSvg('dazed') }), ico('wifi', 'huge'), iconBtn('retry', 'Retry', 'rb primary', () => void fill())])
      );
    }
  };
  void fill();
  return ov;
};
