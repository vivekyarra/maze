// Tiny persisted prefs. Storage can throw (sandboxed iframes, private mode) — always try/catch.

const PREFIX = 'trustme:';

export const load = (key: string): string | null => {
  try {
    return window.localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
};

export const save = (key: string, value: string | null): void => {
  try {
    if (value === null) window.localStorage.removeItem(PREFIX + key);
    else window.localStorage.setItem(PREFIX + key, value);
  } catch {
    /* ignore */
  }
};

export const isMuted = (): boolean => load('muted') === '1';
export const setMutedPref = (m: boolean): void => save('muted', m ? '1' : '0');

export const usedHints = (): Set<string> => new Set((load('hints') ?? '').split(',').filter(Boolean));
export const markHintUsed = (hint: string): void => {
  const s = usedHints();
  s.add(hint);
  save('hints', [...s].join(','));
};

export const isFirstVisit = (): boolean => load('visited') !== '1';
export const markVisited = (): void => save('visited', '1');

/** Splash → game hand-off ("ghost" when the user tapped BECOME A GHOST). */
export type Intent = 'play' | 'ghost';
export const setIntent = (i: Intent): void => {
  save('intent', i);
  try {
    window.sessionStorage.setItem(PREFIX + 'intent', i);
  } catch {
    /* ignore */
  }
};
export const takeIntent = (): Intent | null => {
  let v: string | null = null;
  try {
    v = window.sessionStorage.getItem(PREFIX + 'intent');
    window.sessionStorage.removeItem(PREFIX + 'intent');
  } catch {
    /* ignore */
  }
  v ??= load('intent');
  save('intent', null);
  return v === 'ghost' || v === 'play' ? v : null;
};
