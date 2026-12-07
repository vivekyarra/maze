// Ghost mode (spec 6.2): glide trap to trap, see the truth, leave ONE whisper (truth or lie) on the trap
// of your choice: skip traps to look around, the first whisper ends the tour. All pictograms.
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

type Tag = { cls: 'truth' | 'lie' | 'fib'; icon: 'halo' | 'horns' | 'meh'; say: string };
const tagFor = (claim: TrapType, real: TrapType): Tag =>
  claim === real
    ? { cls: 'truth', icon: 'halo', say: 'truth' }
    : correctAction(claim) !== correctAction(real)
      ? { cls: 'lie', icon: 'horns', say: 'lie' }
      : { cls: 'fib', icon: 'meh', say: 'harmless fib' };

const count = (icon: 'bubble' | 'halo' | 'horns' | 'ghost', n: number, label: string): HTMLElement =>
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
  document.body.classList.add('ghosting');
  const leave = (): void => {
    hud.remove();
    document.body.classList.remove('ghosting');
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

    const others = data.whispers[trap.id] ?? 0;
    const choices = h(
      'div',
      { class: 'claim-grid' },
      TRAP_TYPES.map((t) => {
        const tag = tagFor(t, trap.real);
        return h(
          'button',
          { class: `claim ${tag.cls}`, attrs: { type: 'button', 'aria-label': `Whisper ${TRAP_LABEL[t]} (${tag.say})` }, onClick: () => resolveChoice?.(t) },
          [ico('bubble', 'claim-bg'), ico(t, 'claim-pic'), h('span', { class: `ctag ${tag.cls}` }, [ico(tag.icon)])]
        );
      })
    );
    const panel = h('div', { class: 'ghost-panel card' }, [
      h('div', { class: 'ghost-pebble', svg: pebbleSvg('ghost') }),
      h('div', { class: 'xray', attrs: { role: 'img', 'aria-label': `Looks like ${TRAP_LABEL[trap.looks]}, really ${TRAP_LABEL[trap.real]}` } }, [
        h('span', { class: 'xr looks' }, [ico(trap.looks)]),
        h('span', { class: 'xr-eye' }, [ico('eye')]),
        h('span', { class: 'xr real' }, [ico(trap.real)]),
        others > 0 ? count('ghost', others, 'ghosts whispered here') : null,
      ]),
      h('div', { class: 'claim-row' }, [choices, iconBtn('next', 'Skip this trap', 'rb sm skip', () => resolveChoice?.(null))]),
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
      if (tag.cls === 'truth') truths++;
      else lies++;
      whispers++;
      d.onSfx('bubble');
      panel.classList.add('placed');
      panel.append(h('div', { class: `placed-pop ${tag.cls}` }, [ico('bubble', 'pp-bg'), ico(claim, 'pp-pic'), ico('check', 'pp-ok')]));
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
