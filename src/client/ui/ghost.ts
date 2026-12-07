// Ghost mode (spec 6.2): glide trap to trap, see each one live as what it really is, leave ONE whisper
// (truth or lie) on the trap of your choice: the arrow moves on to the next trap, the first whisper ends
// the tour. The box at the side holds a heading and the three names, nothing else.
import type { GhostMazeResponse } from '../../shared/api';
import type { Trap } from '../../shared/maze/types';
import { correctAction, TRAP_LABEL, TRAP_TYPES, type TrapType } from '../../shared/rules';
import type { Engine } from '../engine/contract';
import { dismiss, h, ico, iconBtn, refuse, setIcon, shield, wait } from './dom';
import { fx } from './fx';
import { openOverlay } from './overlay';
import { pebbleSvg } from './pebble';

export type GhostDeps = {
  host: HTMLElement;
  engine: Engine;
  load: () => Promise<GhostMazeResponse>;
  comment: (trapId: number, claim: TrapType) => Promise<void>;
  onShare: (e: MouseEvent, whispers: number) => Promise<boolean>;
  onSfx: (s: 'ghost' | 'bubble') => void;
  /** Ghost flow finished or was exited. */
  onDone: () => void;
};

/** How a whisper reads against the real trap (the end summary counts truths and lies). */
const tagFor = (claim: TrapType, real: TrapType): 'truth' | 'lie' | 'fib' =>
  claim === real ? 'truth' : correctAction(claim) !== correctAction(real) ? 'lie' : 'fib';

const count = (icon: 'bubble' | 'halo' | 'horns', n: number, label: string): HTMLElement =>
  h('span', { class: `chip g-count ${icon}`, attrs: { 'aria-label': `${n} ${label}` } }, [ico(icon), String(n)]);

export const runGhost = async (d: GhostDeps): Promise<void> => {
  const hud = h('div', { class: 'ghost-hud' });
  const mapFrame = h('div', { class: 'minimap' });
  const dots = h('div', { class: 'ghost-dots', attrs: { role: 'img', 'aria-label': 'Ghost mode' } });
  let quit = false;
  let resolveChoice: ((c: TrapType | null) => void) | null = null;
  const exitBtn = iconBtn('check', 'Done', 'rb sm ok ghost-exit', () => {
    quit = true;
    resolveChoice?.(null);
  });
  hud.append(h('div', { class: 'ghost-top' }, [mapFrame, dots, exitBtn]));
  shield(hud);
  d.host.append(hud);
  const leave = (): void => {
    hud.remove();
  };

  let data: GhostMazeResponse;
  try {
    data = await d.load();
  } catch {
    leave();
    const ov = openOverlay(
      d.host,
      'dialog',
      'lost',
      [
        h('div', { class: 'dlg-pebble', svg: pebbleSvg('ghost') }),
        h('div', { class: 'dlg-ico' }, [ico('wifi')]),
        iconBtn('check', 'OK', 'rb xl primary', () => {
          void ov.close();
          d.onDone();
        }),
      ],
      undefined,
      'Could not open ghost mode'
    );
    return;
  }

  d.engine.enterGhostMode(data.traps);
  d.onSfx('ghost');
  try {
    const mm = d.engine.getMiniMap();
    mm.classList.add('minimap-canvas');
    mapFrame.append(mm);
  } catch {
    mapFrame.remove();
  }

  const done = new Set(data.done);
  // One whisper per ghost per maze: once it is placed there is nothing left to do but the summary.
  const todo: Trap[] = done.size > 0 ? [] : data.traps;
  const total = data.traps.length;
  let truths = 0;
  let lies = 0;
  let whispers = 0;
  const visited = new Set<number>();
  const paintDots = (current: number): void => {
    dots.setAttribute('aria-label', current >= 0 ? `Trap ${current + 1} of ${total}` : 'Ghost mode');
    dots.replaceChildren(
      ...data.traps.map((t, i) => h('i', { class: `${done.has(t.id) || visited.has(t.id) ? 'done' : ''}${i === current ? ' now' : ''}` }))
    );
  };
  paintDots(-1);

  for (const trap of todo) {
    if (quit) break;
    const idx = data.traps.findIndex((t) => t.id === trap.id);
    paintDots(idx);
    await d.engine.ghostFocusTrap(trap.id);
    if (quit) break;

    const title = h('div', { class: 'gb-title', attrs: { id: 'gb-title' }, text: 'Name it as' });
    const choices = h(
      'div',
      { class: 'claim-grid' },
      TRAP_TYPES.map((t) =>
        h('button', { class: 'claim', attrs: { type: 'button', 'aria-label': `Name it as ${TRAP_LABEL[t]}` }, onClick: () => resolveChoice?.(t) }, [
          ico('bubble', 'claim-bg'),
          ico(t, 'claim-pic'),
        ])
      )
    );
    const panel = h('div', { class: 'ghost-panel card', attrs: { role: 'group', 'aria-labelledby': 'gb-title' } }, [
      title,
      choices,
      iconBtn('next', 'Next trap', 'rb sm skip', () => resolveChoice?.(null)),
    ]);
    shield(panel);
    d.host.append(panel);

    const claim = await new Promise<TrapType | null>((r) => {
      resolveChoice = r;
    });
    resolveChoice = null;
    visited.add(trap.id);
    if (claim) {
      const tag = tagFor(claim, trap.real);
      if (tag === 'truth') truths++;
      else lies++;
      whispers++;
      d.onSfx('bubble');
      panel.classList.add('placed');
      panel.append(h('div', { class: 'placed-pop' }, [ico('bubble', 'pp-bg'), ico(claim, 'pp-pic'), ico('check', 'pp-ok')]));
      d.comment(trap.id, claim).catch(() => {
        whispers--;
      });
      await wait(560);
    }
    await dismiss(panel, 180);
    if (claim) break;
  }

  paintDots(-1);
  if (!quit) await d.engine.ghostOverview();

  const shareBtn = iconBtn('share', 'Share to the comments', 'rb', (e) => {
    shareBtn.disabled = true;
    shareBtn.classList.add('busy');
    void d.onShare(e, whispers).then((ok) => {
      shareBtn.classList.remove('busy');
      shareBtn.disabled = ok;
      if (ok) {
        setIcon(shareBtn, 'check');
        shareBtn.classList.add('ok');
        fx('pop');
      } else refuse(shareBtn);
    });
  });
  const end = openOverlay(
    d.host,
    'dialog',
    'ghost-end',
    [
      h('div', { class: 'ghost-end-pebble', svg: pebbleSvg('ghost') }),
      h('div', { class: 'ghost-sum' }, [
        count('bubble', whispers, 'whispers left in the maze'),
        whispers > 0 ? count('halo', truths, 'truths') : null,
        whispers > 0 ? count('horns', lies, 'lies') : null,
      ]),
      h('div', { class: 'dlg-actions' }, [
        whispers > 0 ? shareBtn : null,
        iconBtn('check', 'Done', 'rb xl ghosty', () => {
          void end.close();
          leave();
          d.engine.exitGhostMode();
          d.onDone();
        }),
      ]),
    ],
    undefined,
    'Your whispers are in the maze'
  );
};
