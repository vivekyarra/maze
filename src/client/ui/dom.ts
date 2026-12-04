// Minimal DOM builder. User-supplied text always goes through textContent (never innerHTML).
import { iconSvg, type IconName } from './icons';

export type Child = Node | string | null | false | undefined;

export type ElOpts = {
  class?: string;
  text?: string;
  attrs?: Record<string, string>;
  /** Trusted, static markup only (SVG art). */
  svg?: string;
  onClick?: (e: MouseEvent) => void;
};

export const h = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts: ElOpts = {},
  children: Child[] = []
): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (opts.class) el.className = opts.class;
  if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) el.setAttribute(k, v);
  if (opts.svg !== undefined) el.innerHTML = opts.svg;
  if (opts.text !== undefined) el.textContent = opts.text;
  if (opts.onClick) {
    const fn = opts.onClick;
    el.addEventListener('click', (e) => {
      if (e instanceof MouseEvent) fn(e);
    });
  }
  for (const c of children) {
    if (c === null || c === false || c === undefined) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
};

/** Inline icon element. */
export const ico = (name: IconName, cls = ''): HTMLElement => h('span', { class: `i ${cls}`.trim(), svg: iconSvg(name) });

/** Icon-only button; the aria-label is its (invisible) name. */
export const iconBtn = (
  icon: IconName,
  label: string,
  cls: string,
  onClick: (e: MouseEvent) => void,
  extra: Child[] = []
): HTMLButtonElement =>
  h('button', { class: cls, attrs: { type: 'button', 'aria-label': label }, onClick }, [ico(icon), ...extra]);

/** Swap the icon inside an iconBtn. */
export const setIcon = (b: HTMLElement, icon: IconName): void => {
  const i = b.querySelector('.i');
  if (i) i.innerHTML = iconSvg(icon);
};

/** Wordless "that didn't work": the button shakes. */
export const refuse = (b: HTMLElement): void => {
  b.classList.remove('no');
  void b.offsetWidth;
  b.classList.add('no');
  try {
    navigator.vibrate?.(30);
  } catch {
    /* ignore */
  }
};

/** Stop pointer/touch events from reaching the 3D canvas or window-level gesture handlers. */
export const shield = (el: HTMLElement): void => {
  const stop = (e: Event): void => e.stopPropagation();
  for (const t of ['pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'touchstart', 'touchend', 'touchmove', 'mousedown', 'wheel']) {
    el.addEventListener(t, stop, { passive: true });
  }
};

export const prefersReducedMotion = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Remove an overlay with its exit animation. */
export const dismiss = async (el: HTMLElement, ms = 220): Promise<void> => {
  el.classList.add('leaving');
  await wait(prefersReducedMotion() ? 0 : ms);
  el.remove();
};
