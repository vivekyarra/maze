// Tiny bridge so UI modules can trigger interface sounds / haptics without owning the synth.
export type UiFx = 'tap' | 'pop' | 'stamp' | 'tick' | 'deny' | 'win' | 'whoosh';

let sink: (k: UiFx) => void = () => undefined;
export const setFxSink = (fn: (k: UiFx) => void): void => {
  sink = fn;
};
export const fx = (k: UiFx): void => sink(k);

export const buzz = (pattern: number | number[]): void => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* ignore */
  }
};
