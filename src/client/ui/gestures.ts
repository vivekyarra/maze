// Wordless controls teaching: an animated ghost hand (touch) or keycaps (desktop) → the action → the trap.
import { h, ico } from './dom';
import type { IconName } from './icons';

export type GestureKind = 'move' | 'turn' | 'jump' | 'roll';

export const finePointer = (): boolean => {
  try {
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  } catch {
    return false;
  }
};

const hand = (anim: string): HTMLElement =>
  h('span', { class: `g-pad ${anim}` }, [
    h('span', { class: 'g-trail' }),
    h('span', { class: 'g-hand' }, [h('span', { class: 'g-ripple' }), ico('hand')]),
    anim === 'swipe-up' ? ico('up', 'g-dir') : anim === 'swipe-down' ? ico('down', 'g-dir') : null,
  ]);

const key = (label: string | IconName, o: { wide?: boolean; icon?: boolean } = {}): HTMLElement =>
  h('span', { class: `key${o.wide ? ' wide' : ''}` }, [o.icon ? ico(label as IconName) : label]);

const to = (): HTMLElement => ico('next', 'g-to');
const pics = (...names: IconName[]): HTMLElement => h('span', { class: 'g-pics' }, names.map((n) => ico(n, 'g-pic')));

const LABEL: Record<GestureKind, [touch: string, desk: string]> = {
  move: ['Hold to walk', 'Hold W or up arrow to walk'],
  turn: ['Swipe left or right to turn, swipe out and back to turn round', 'A and D to turn, Q to turn round'],
  jump: ['Swipe up to jump over fire and holes', 'Space to jump over fire and holes'],
  roll: ['Swipe down to roll under thorns', 'S to roll under thorns'],
};

export const gestureEl = (kind: GestureKind, desk = finePointer()): HTMLElement => {
  let kids: HTMLElement[];
  switch (kind) {
    case 'move':
      kids = desk ? [key('W'), key('up', { icon: true }), to(), pics('walk')] : [hand('hold'), to(), pics('walk')];
      break;
    case 'turn':
      kids = desk
        ? [ico('left', 'g-side'), key('A'), key('D'), ico('right', 'g-side'), h('span', { class: 'g-gap' }), key('Q'), to(), ico('uturn', 'g-side')]
        : [ico('left', 'g-side'), hand('swipe-x'), ico('right', 'g-side'), h('span', { class: 'g-gap' }), hand('swipe-u'), to(), ico('uturn', 'g-side')];
      break;
    case 'jump':
      kids = desk ? [key('', { wide: true }), to(), pics('fire', 'hole')] : [hand('swipe-up'), to(), pics('fire', 'hole')];
      break;
    case 'roll':
      kids = desk ? [key('S'), to(), pics('thorns')] : [hand('swipe-down'), to(), pics('thorns')];
      break;
  }
  return h('div', { class: `gs gs-${kind}`, attrs: { role: 'img', 'aria-label': LABEL[kind][desk ? 1 : 0] } }, kids);
};
