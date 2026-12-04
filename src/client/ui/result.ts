// ONE result layer after every attempt (escape or death) — a big emblem + Pebble, pictogram story, whisper chips.
import type { Titles, TrapVerdict } from '../../shared/api';
import { correctAction, TRAP_LABEL, type TrapType } from '../../shared/rules';
import { whoChip } from './avatar';
import { h, ico, iconBtn, prefersReducedMotion, refuse, setIcon } from './dom';
import { formatMs, heartsEl } from './format';
import { buzz, fx } from './fx';
import { openOverlay, type Overlay } from './overlay';
import { pebbleSvg } from './pebble';
import { titlesRow } from './titles';

export type ResultData = {
  escaped: boolean;
  ms: number | null;
  rank: number | null;
  newBest: boolean;
  bestMs: number | null;
  livesUsed: number;
  livesTotal: number;
  verdicts: TrapVerdict[];
  titles: Titles;
  streak: number;
  death: { trapId: number; trueType: TrapType; trapNo: number } | null;
  subredditName: string;
  isSubscribed: boolean;
  trapNo: (trapId: number) => number;
};

export type ResultActions = {
  onRetry: (e: MouseEvent) => void;
  onGhost: (e: MouseEvent) => void;
  onLeaderboard: () => void;
  /** Resolves true on success. */
  onShare: (e: MouseEvent) => Promise<boolean>;
  onSubscribe: () => Promise<boolean>;
};

const verdictLabel = (v: TrapVerdict): string => {
  const who = v.isHouse ? v.username : `u/${v.username}`;
  const what = v.outcome === 'saved' ? 'saved you' : v.outcome === 'conned' ? 'conned you' : v.honest ? 'told the truth' : 'lied';
  return `${who} ${what} (${TRAP_LABEL[v.claim]})`;
};

/** Avatar + halo/horns + u/name + the trap they claimed. */
const whisperChip = (v: TrapVerdict): HTMLElement =>
  h('li', { class: `wh ${v.outcome}` }, [
    whoChip(v.username, {
      badge: v.honest ? 'halo' : 'horns',
      house: v.isHouse,
      col: true,
      label: verdictLabel(v),
      extra: h('span', { class: 'wh-claim' }, [ico(v.claim)]),
    }),
  ]);

/** A speech bubble holding a trap pictogram, struck out (lie) or ticked (truth). */
const claimBubble = (claim: TrapType, honest: boolean): HTMLElement =>
  h('span', { class: `say ${honest ? 'true' : 'lie'}` }, [ico('bubble', 'say-bg'), ico(claim, 'say-pic'), h('span', { class: 'say-mark' }, [ico(honest ? 'check' : 'bolt')])]);

/** The real trap, with the move it needed. */
const truthTile = (real: TrapType): HTMLElement =>
  h('span', { class: 'real-tile', attrs: { role: 'img', 'aria-label': `It was ${TRAP_LABEL[real]}: ${correctAction(real)}` } }, [
    ico(real, 'real-pic'),
    h('span', { class: `real-move ${correctAction(real)}` }, [ico(correctAction(real) === 'jump' ? 'up' : 'down')]),
  ]);

const story = (d: ResultData): HTMLElement => {
  const real = d.death?.trueType ?? 'thorns';
  const v = d.verdicts.find((x) => x.trapId === d.death?.trapId);
  return h('div', { class: 'story' }, [
    v ? whoChip(v.username, { badge: v.honest ? 'halo' : 'horns', house: v.isHouse, col: true, label: verdictLabel(v) }) : null,
    v ? claimBubble(v.claim, v.honest) : null,
    v ? ico('next', 'story-to') : null,
    truthTile(real),
  ]);
};

// Confetti: one pooled layer of CSS-animated bits, re-armed per escape.
let confettiLayer: HTMLElement | null = null;
const confetti = (host: HTMLElement): void => {
  if (prefersReducedMotion()) return;
  if (!confettiLayer) {
    confettiLayer = h('div', { class: 'confetti', attrs: { 'aria-hidden': 'true' } });
    const colors = ['#FFD23F', '#F58A1F', '#A9D8F5', '#7CC68D', '#FFF6E3', '#FF4D5E'];
    for (let i = 0; i < 40; i++) {
      const p = h('i');
      p.style.background = colors[i % colors.length] ?? '#fff';
      if (i % 3 === 0) p.style.borderRadius = '50%';
      confettiLayer.append(p);
    }
  }
  const layer = confettiLayer;
  for (const p of Array.from(layer.children)) {
    if (!(p instanceof HTMLElement)) continue;
    p.style.setProperty('--x', `${Math.round(Math.random() * 100)}%`);
    p.style.setProperty('--dx', `${Math.round((Math.random() - 0.5) * 160)}px`);
    p.style.setProperty('--r', `${Math.round(Math.random() * 720 - 360)}deg`);
    p.style.setProperty('--d', `${(Math.random() * 0.5).toFixed(2)}s`);
    p.style.setProperty('--t', `${(1.6 + Math.random() * 1.2).toFixed(2)}s`);
  }
  layer.remove();
  void layer.offsetWidth;
  host.append(layer);
  setTimeout(() => layer.remove(), 3400);
};

/** Count a time display up to its final value (with soft ticks). */
const countUp = (el: HTMLElement, ms: number): void => {
  if (prefersReducedMotion()) {
    el.textContent = formatMs(ms);
    return;
  }
  const t0 = performance.now();
  const dur = 900;
  let lastTick = 0;
  const step = (now: number): void => {
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = formatMs(ms * e);
    if (now - lastTick > 70 && k < 1) {
      lastTick = now;
      fx('tick');
    }
    if (k < 1) requestAnimationFrame(step);
    else {
      el.classList.add('landed');
      fx('pop');
    }
  };
  requestAnimationFrame(step);
};

/** Final escape numbers (may arrive after the card is already on screen). */
export type EscapeFill = {
  ms: number;
  rank: number | null;
  newBest: boolean;
  bestMs: number;
  verdicts: TrapVerdict[];
  titles: Titles;
  streak: number;
};

export type ResultCard = Overlay & { fill: (f: EscapeFill) => void };

const RAYS = `<svg viewBox="-50 -50 100 100" aria-hidden="true">${Array.from({ length: 12 }, (_, i) => `<path d="M0 0L-7 -50H7z" transform="rotate(${i * 30})"/>`).join('')}</svg>`;

export const showResult = (host: HTMLElement, d: ResultData, a: ResultActions): ResultCard => {
  const left = Math.max(0, d.livesTotal - d.livesUsed);
  const deathV = d.verdicts.find((x) => x.trapId === d.death?.trapId);
  const tone = d.escaped ? 'win' : deathV && deathV.outcome === 'conned' ? 'conned' : 'ouch';
  const word = tone === 'win' ? 'Escaped!' : tone === 'conned' ? 'Conned!' : 'Ouch!';

  const timeVal = h('span', { class: 'res-time-v' }, [h('span', { class: 'dots' }, [h('i'), h('i'), h('i')])]);
  const rankSlot = h('span', { class: 'rank-slot' });
  const ribbonSlot = h('span', { class: 'ribbon-slot' });
  const hearts = heartsEl(left, d.livesTotal, d.escaped ? -1 : left);
  const bestChip =
    !d.escaped && d.bestMs !== null
      ? h('span', { class: 'chip', attrs: { 'aria-label': `Best time ${formatMs(d.bestMs)}` } }, [ico('clock'), formatMs(d.bestMs)])
      : null;
  const streakSlot = h('span', { class: 'streak-slot' });
  const setStreak = (n: number): void => {
    streakSlot.replaceChildren(n > 1 ? h('span', { class: 'chip', attrs: { 'aria-label': `${n} day streak` } }, [ico('fire'), String(n)]) : '');
  };
  setStreak(d.streak);

  const top = h('div', { class: 'res-top' }, [
    h('div', { class: 'res-burst', svg: RAYS }),
    h('div', { class: 'res-emblem', attrs: { role: 'heading', 'aria-level': '2', 'aria-label': word } }, [
      ico(tone === 'win' ? 'flag' : tone === 'conned' ? 'horns' : 'heartbreak'),
    ]),
    d.escaped
      ? h('div', { class: 'res-time', attrs: { role: 'img', 'aria-label': 'Your time' } }, [timeVal, ribbonSlot])
      : story(d),
    h('div', { class: 'res-meta' }, [rankSlot, h('span', { class: 'res-hearts' }, [hearts]), bestChip, streakSlot]),
    h('div', { class: 'res-pebble', svg: pebbleSvg(d.escaped ? 'cheer' : 'dazed') }),
  ]);

  const order: Record<TrapVerdict['outcome'], number> = { conned: 0, saved: 1, neutral: 2 };
  const whispers = h('ul', { class: 'whispers', attrs: { 'aria-label': 'Who you trusted' } });
  const renderWhispers = (list: readonly TrapVerdict[]): void => {
    const vs = [...list].sort((x, y) => order[x.outcome] - order[y.outcome]);
    whispers.replaceChildren(...vs.map(whisperChip));
    whispers.classList.toggle('none', vs.length === 0);
  };
  renderWhispers(d.verdicts);

  const titles = h('div', { class: 'res-titles' }, [titlesRow(d.titles)]);

  const mini = (n: number): HTMLElement => h('span', { class: 'hearts' }, Array.from({ length: n }, () => h('span', { class: 'heart' })));
  const primary =
    left > 0
      ? iconBtn('retry', `Try again, ${left} lives left`, 'pb primary-cta', (e) => a.onRetry(e), [mini(left)])
      : iconBtn('ghost', 'Become a ghost', 'pb ghosty primary-cta', (e) => a.onGhost(e), [ico('next', 'go')]);

  const shareBtn = iconBtn('share', 'Share to the comments', 'rb share', (e) => {
    shareBtn.disabled = true;
    shareBtn.classList.add('busy');
    void a.onShare(e).then((ok) => {
      shareBtn.classList.remove('busy');
      shareBtn.disabled = ok;
      if (ok) {
        setIcon(shareBtn, 'check');
        shareBtn.classList.add('ok');
        fx('pop');
      } else refuse(shareBtn);
    });
  });
  if (d.escaped && d.ms === null) shareBtn.disabled = true; // enabled once the time is known
  const joinBtn = d.isSubscribed
    ? null
    : h('button', { class: 'rb join', attrs: { type: 'button', 'aria-label': `Join r/${d.subredditName}` } }, [
        h('span', { class: 'join-r', text: 'r/' }),
        ico('plus', 'join-plus'),
      ]);
  joinBtn?.addEventListener('click', () => {
    joinBtn.disabled = true;
    void a.onSubscribe().then((ok) => {
      joinBtn.disabled = ok;
      if (ok) {
        joinBtn.replaceChildren(ico('check'));
        joinBtn.classList.add('ok');
        fx('pop');
      } else refuse(joinBtn);
    });
  });
  const boardBtn = iconBtn('trophy', 'Leaderboard', 'rb board', () => a.onLeaderboard());

  const tray = h('div', { class: 'res-tray card' }, [
    whispers,
    titles,
    h('div', { class: 'res-actions' }, [shareBtn, primary, boardBtn, joinBtn]),
  ]);

  const ov = openOverlay(host, 'free', `result ${tone}`, [top, tray], undefined, word);

  const fill = (f: EscapeFill): void => {
    if (!d.escaped) return;
    timeVal.replaceChildren();
    countUp(timeVal, f.ms);
    rankSlot.replaceChildren(
      f.rank !== null
        ? h('span', { class: 'rank-medal', attrs: { 'aria-label': `Rank ${f.rank} today` } }, [h('span', { class: 'rank-n', text: `#${f.rank}` })])
        : ''
    );
    ribbonSlot.replaceChildren(f.newBest ? h('span', { class: 'ribbon', attrs: { role: 'img', 'aria-label': 'New best time' } }, [ico('crown')]) : '');
    renderWhispers(f.verdicts);
    titles.replaceChildren(titlesRow(f.titles));
    setStreak(f.streak);
    shareBtn.disabled = false;
  };

  if (d.escaped) {
    confetti(ov.el);
    fx('win');
    if (d.ms !== null) {
      fill({ ms: d.ms, rank: d.rank, newBest: d.newBest, bestMs: d.bestMs ?? d.ms, verdicts: d.verdicts, titles: d.titles, streak: d.streak });
    }
  } else {
    fx('stamp');
    buzz([30, 40, 80]);
  }
  return { ...ov, fill };
};
