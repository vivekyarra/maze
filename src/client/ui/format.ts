import type { TrapVerdict } from '../../shared/api';
import type { RunnerTrap } from '../../shared/maze/types';
import { h } from './dom';

/** 161300 -> "2:41.3" */
export const formatMs = (ms: number): string => {
  const t = Math.max(0, Math.floor(ms / 100));
  const tenths = t % 10;
  const s = Math.floor(t / 10);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${tenths}`;
};

/** 161300 -> "2:41" (share text) */
export const formatShort = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export const compact = (n: number): string =>
  n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Row of drawn hearts. `left` full, rest empty. `pop` index animates a just-lost heart. */
export const heartsEl = (left: number, total: number, pop = -1): HTMLElement => {
  const row = h('span', { class: 'hearts', attrs: { role: 'img', 'aria-label': `${left} of ${total} lives left` } });
  for (let i = 0; i < total; i++) {
    const full = i < left;
    row.append(h('span', { class: `heart${full ? '' : ' empty'}${i === pop ? ' pop' : ''}` }));
  }
  return row;
};

/** 1-based trap number in maze order (stable, human-friendly). */
export const trapNumber = (traps: readonly RunnerTrap[], trapId: number): number => {
  const i = traps.findIndex((t) => t.id === trapId);
  return i >= 0 ? i + 1 : trapId + 1;
};

const realOnly = (vs: readonly TrapVerdict[], outcome: TrapVerdict['outcome']): string | undefined =>
  vs.find((v) => v.outcome === outcome && !v.isHouse)?.username;

/** Spoiler-free share text (spec §8). Never names trap types. */
export const shareText = (o: {
  dateLabel: string;
  escaped: boolean;
  ms: number | null;
  livesLeft: number;
  verdicts: readonly TrapVerdict[];
  trapNo: number | null;
}): string => {
  const parts: string[] = [];
  const hearts = o.livesLeft > 0 ? '❤️'.repeat(o.livesLeft) : '🖤';
  if (o.escaped && o.ms !== null) parts.push(`escaped in ${formatShort(o.ms)} with ${hearts}`);
  else parts.push(`fell at trap ${o.trapNo ?? '?'} · ${hearts} left`);
  const conned = realOnly(o.verdicts, 'conned');
  const saved = realOnly(o.verdicts, 'saved');
  if (conned) parts.push(`conned by u/${conned} 😈`);
  if (saved) parts.push(`saved by u/${saved} 😇`);
  return `🧱 Trust Me · ${o.dateLabel} — ${parts.join(' · ')}`;
};

export const ghostShareText = (dateLabel: string, whispers: number): string =>
  `🧱 Trust Me · ${dateLabel} — I'm a ghost now 👻 I left ${plural(whispers, 'whisper')} in the maze. Will you trust me?`;
