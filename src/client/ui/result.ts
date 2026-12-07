// ONE result layer after every attempt (escape or death) — a big emblem + Pebble, then either
//  - escape: the time, rank, hearts; the ghosts who whispered this run; today's titles (if any), or
//  - death: ONE pictogram story: who whispered -> what they claimed -> what it really was.
// Every name is the same tappable pill (opens the Reddit profile); Follow / Message sit beside ONE name only.
import { navigateTo } from '@devvit/web/client';
import type { Title, Titles, TrapVerdict } from '../../shared/api';
import { correctAction, TRAP_LABEL, type TrapType } from '../../shared/rules';
import { profileUrl, whoChip } from './avatar';
import { h, ico, iconBtn, prefersReducedMotion, refuse, setIcon } from './dom';
import { formatMs, heartsEl } from './format';
import { buzz, fx } from './fx';
import { openOverlay, type Overlay } from './overlay';
import { pebbleSvg } from './pebble';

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

/** A speech bubble holding a trap pictogram, struck out (lie) or ticked (truth). */
const claimBubble = (claim: TrapType, honest: boolean): HTMLElement =>
  h('span', { class: `say ${honest ? 'true' : 'lie'}` }, [ico('bubble', 'say-bg'), ico(claim, 'say-pic'), h('span', { class: 'say-mark' }, [ico(honest ? 'check' : 'bolt')])]);

/** The real trap, with the move it needed. */
const truthTile = (real: TrapType): HTMLElement =>
  h('span', { class: 'real-tile', attrs: { role: 'img', 'aria-label': `It was ${TRAP_LABEL[real]}: ${correctAction(real)}` } }, [
    ico(real, 'real-pic'),
    h('span', { class: `real-move ${correctAction(real)}` }, [ico(correctAction(real) === 'jump' ? 'up' : 'down')]),
  ]);

const messageUrl = (name: string): string => `https://www.reddit.com/message/compose/?to=${encodeURIComponent(name)}`;

/** Round icon button that opens a Reddit page (profile / compose) for a whisperer. */
const redditLink = (icon: 'follow' | 'mail', label: string, url: string): HTMLButtonElement =>
  iconBtn(icon, label, `rb story-act ${icon}`, (e) => {
    e.stopPropagation();
    navigateTo(url);
  });

/** The one name pill used everywhere on this card: avatar + halo/horns + underlined u/name -> profile. */
const namePill = (name: string, o: { badge: 'halo' | 'horns'; house?: boolean; label: string; cls?: string }): HTMLElement => {
  const chip = whoChip(name, {
    badge: o.badge,
    house: o.house ?? false,
    label: o.house ? o.label : `${o.label}. Open u/${name}'s profile`,
  });
  chip.classList.add('who-link');
  if (o.badge === 'horns') chip.classList.add('lied');
  if (o.cls) chip.classList.add(o.cls);
  return chip;
};

/** A name pill with Follow + Message beside it (real players only). */
const whoRow = (cls: string, v: TrapVerdict): HTMLElement =>
  h('div', { class: cls }, [
    namePill(v.username, { badge: v.honest ? 'halo' : 'horns', house: v.isHouse, label: verdictLabel(v) }),
    v.isHouse ? null : redditLink('follow', `Follow u/${v.username}`, profileUrl(v.username)),
    v.isHouse ? null : redditLink('mail', `Message u/${v.username}`, messageUrl(v.username)),
  ]);

/**
 * The death, told once: [who whispered (tappable profile) + follow + message] over
 * [what they claimed (tick / cross)] -> [what it really was]. A trap nobody whispered over shows only the truth.
 */
const story = (d: ResultData, v: TrapVerdict | undefined): HTMLElement => {
  const real = d.death?.trueType ?? 'thorns';
  if (!v) return h('div', { class: 'story bare' }, [truthTile(real)]);
  return h('div', { class: `story ${v.honest ? 'told-true' : 'told-lie'}` }, [
    whoRow('story-who', v),
    h('div', { class: 'story-what' }, [claimBubble(v.claim, v.honest), ico('next', 'story-to'), truthTile(real)]),
  ]);
};

/** One entry per ghost who whispered this run: saviours first, then the liars you saw through. */
const runGhosts = (list: readonly TrapVerdict[]): TrapVerdict[] => {
  const rank = (v: TrapVerdict): number => (v.outcome === 'saved' ? 0 : v.honest ? 1 : 2);
  const seen = new Set<string>();
  return [...list]
    .sort((x, y) => rank(x) - rank(y))
    .filter((v) => {
      const k = v.username.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
};

/** Escape: the ghosts of this run. The lead (your saviour, else the first) gets Follow + Message; the rest are pills. */
const ghostsRow = (host: HTMLElement, list: readonly TrapVerdict[]): void => {
  const vs = runGhosts(list);
  const [lead, ...rest] = vs;
  host.replaceChildren(
    ...(lead ? [whoRow('ghosts-lead', lead)] : []),
    ...(rest.length
      ? [
          h(
            'div',
            { class: 'ghosts-more' },
            rest.map((v) => namePill(v.username, { badge: v.honest ? 'halo' : 'horns', house: v.isHouse, label: verdictLabel(v), cls: 'sm' }))
          ),
        ]
      : [])
  );
  host.classList.toggle('none', vs.length === 0);
};

/** Today's title: a crown (saviour) or horns (con artist) medal with the count, then the holder's name pill. */
const titleTile = (kind: 'saint' | 'con', t: Title): HTMLElement => {
  const what = kind === 'saint' ? 'Saviour of the day' : 'Con artist of the day';
  return h('div', { class: `ttl ${kind}` }, [
    h('span', { class: 'ttl-medal', attrs: { role: 'img', 'aria-label': `${what}, ${t.count}` } }, [
      ico(kind === 'saint' ? 'crown' : 'horns'),
      h('span', { class: 'ttl-n', text: String(t.count) }),
    ]),
    namePill(t.username, { badge: kind === 'saint' ? 'halo' : 'horns', label: `${what}: u/${t.username}, ${t.count}`, cls: 'sm' }),
  ]);
};

const renderDaily = (host: HTMLElement, t: Titles): void => {
  host.replaceChildren(...(t.saviour ? [titleTile('saint', t.saviour)] : []), ...(t.conArtist ? [titleTile('con', t.conArtist)] : []));
  host.classList.toggle('none', !t.saviour && !t.conArtist);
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
      : story(d, deathV),
    h('div', { class: 'res-meta' }, [rankSlot, h('span', { class: 'res-hearts' }, [hearts]), bestChip, streakSlot]),
    h('div', { class: 'res-pebble', svg: pebbleSvg(d.escaped ? 'cheer' : 'dazed') }),
  ]);

  const ghosts = h('div', { class: 'run-ghosts', attrs: { role: 'group', 'aria-label': 'Ghosts who whispered to you' } });
  ghostsRow(ghosts, d.verdicts);
  const daily = h('div', { class: 'daily', attrs: { role: 'group', 'aria-label': 'Titles of the day' } });
  renderDaily(daily, d.titles);

  const mini = (n: number): HTMLElement => h('span', { class: 'hearts' }, Array.from({ length: n }, () => h('span', { class: 'heart' })));
  const retryLabel = `Try again, ${left} lives left`;
  // Death: the big button plays again (or turns you into a ghost). Escape: the big button is the leaderboard,
  // and playing again for a better time is the small round button beside it.
  const primary = d.escaped
    ? iconBtn('trophy', 'Leaderboard', 'pb gold primary-cta', () => a.onLeaderboard())
    : left > 0
      ? iconBtn('retry', retryLabel, 'pb primary-cta', (e) => a.onRetry(e), [mini(left)])
      : iconBtn('ghost', 'Become a ghost', 'pb ghosty primary-cta', (e) => a.onGhost(e), [ico('next', 'go')]);
  const second = !d.escaped
    ? iconBtn('trophy', 'Leaderboard', 'rb board', () => a.onLeaderboard())
    : left > 0
      ? iconBtn('retry', retryLabel, 'rb again', (e) => a.onRetry(e), [h('span', { class: 'rb-n', text: String(left) })])
      : iconBtn('ghost', 'Become a ghost', 'rb ghosty again', (e) => a.onGhost(e));

  // Post this card as a comment on the game post (server-built text; after a death it names the whisperer).
  const shareBtn = iconBtn('post', 'Post on Reddit', 'rb post', (e) => {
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
  // Join the subreddit: escape card only (on a death card it read as "follow this person").
  const joinBtn =
    d.isSubscribed || !d.escaped
      ? null
      : h('button', { class: 'rb sm join', attrs: { type: 'button', 'aria-label': `Join r/${d.subredditName}` } }, [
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
  // Death: the story above already names the whisperer, so the tray is just the actions.
  // Escape: this run's ghosts, today's titles, then at most three actions (join sits in the card's corner).
  const tray = h('div', { class: 'res-tray card' }, [
    d.escaped ? joinBtn : null,
    d.escaped ? ghosts : null,
    d.escaped ? daily : null,
    h('div', { class: 'res-actions' }, [shareBtn, primary, second]),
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
    ghostsRow(ghosts, f.verdicts);
    renderDaily(daily, f.titles);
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
