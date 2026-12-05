// Overlay layers (trays, dialogs, free layouts) that sit above the 3D canvas.
import { celebrate } from './celebrate';
import { dismiss, h, iconBtn, shield, type Child } from './dom';

export type Overlay = { el: HTMLElement; panel: HTMLElement; close: () => Promise<void> };

/** sheet = cream tray from the bottom · dialog = centred cream card · free = full-bleed layout, no card. */
export const openOverlay = (
  host: HTMLElement,
  kind: 'sheet' | 'dialog' | 'free',
  cls: string,
  children: Child[],
  onBackdrop?: () => void,
  label?: string
): Overlay => {
  const attrs: Record<string, string> = { role: 'dialog', 'aria-modal': 'true' };
  if (label) attrs['aria-label'] = label;
  const panel = h('div', { class: `panel-${kind}${kind === 'free' ? '' : ' card'} ${cls}`, attrs }, children);
  const el = h('div', { class: `overlay overlay-${kind} ov-${cls.split(' ')[0] ?? ''}` }, [panel]);
  shield(el);
  if (onBackdrop) {
    const fn = onBackdrop;
    el.addEventListener('click', (e) => {
      if (e.target === el) fn();
    });
    // Escape dismisses it too (only the topmost overlay, and only while it is on screen)
    const onKey = (e: KeyboardEvent): void => {
      if (!el.isConnected) {
        window.removeEventListener('keydown', onKey, true);
        return;
      }
      if (e.key !== 'Escape' || [...host.querySelectorAll(':scope > .overlay')].at(-1) !== el) return;
      e.stopPropagation();
      window.removeEventListener('keydown', onKey, true);
      fn();
    };
    window.addEventListener('keydown', onKey, true);
  }
  host.append(el);
  // an escape is paid off the moment its layer opens: light, cannons, streamers (pictures only)
  if (kind === 'free' && cls.split(' ').includes('win')) celebrate(el);
  return { el, panel, close: () => dismiss(el) };
};

export const closeBtn = (onClose: () => void, label = 'Close'): HTMLButtonElement =>
  iconBtn('close', label, 'rb sm x-btn', () => onClose());
