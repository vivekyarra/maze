// Multi-pointer input on the canvas: every pointer is tracked on its own.
// A pointer is either a SWIPE (>= 40 px within 350 ms, dominant axis wins) or a
// HOLD (stationary > 150 ms, or still down after 350 ms without swiping) — never both.
// One finger can hold-to-walk while another swipes.
// TURN BACK: a U-turn stroke, a left/right swipe that hooks back the way it came within
// BACK_MAX_MS, adds a 'back' after its 'left'/'right'.

export type SwipeDir = 'left' | 'right' | 'up' | 'down' | 'back';

export type PointerHandlers = {
  onSwipe: (dir: SwipeDir) => void;
  onHoldChange: (holding: boolean) => void;
};

export type PointerInput = {
  setEnabled: (on: boolean) => void;
  releaseAll: () => void;
  isHolding: () => boolean;
  dispose: () => void;
};

export const SWIPE_MIN_PX = 40;
export const SWIPE_MAX_MS = 350;
export const HOLD_MS = 150;
const STILL_PX = 12;
export const BACK_MAX_MS = 700;
/** A U-turn stroke: out at least BACK_HOOK_OUT_PX, then back by at least BACK_HOOK_BACK of that. */
export const BACK_HOOK_OUT_PX = 60;
export const BACK_HOOK_BACK = 0.6;

/**
 * Does a horizontal swipe stroke ask to turn back (a U-turn)? `along` = signed travel along the
 * swipe's own direction now, `peak` = the furthest it got. A long straight swipe is just a turn.
 */
export const isTurnBackStroke = (along: number, peak: number): boolean =>
  peak >= BACK_HOOK_OUT_PX &&
  peak - along >= Math.max(BACK_HOOK_OUT_PX * 0.8, peak * BACK_HOOK_BACK);

type Track = {
  id: number;
  x0: number;
  y0: number;
  t0: number;
  x: number;
  y: number;
  state: 'pending' | 'hold' | 'swiped';
  /** This track is one of the `holdCount` holds (a hold that began while input was off is not). */
  counted: boolean;
  /** For a left/right swipe: +1 right, -1 left (0 otherwise), the furthest travel, and 'back' sent. */
  side: number;
  peak: number;
  back: boolean;
  timer: number;
};

export const createPointerInput = (
  el: HTMLElement,
  h: PointerHandlers
): PointerInput => {
  const tracks = new Map<number, Track>();
  let enabled = true;
  let holdCount = 0;

  const setHoldCount = (n: number): void => {
    const was = holdCount > 0;
    holdCount = n;
    const now = holdCount > 0;
    if (was !== now) h.onHoldChange(now);
  };

  const becomeHold = (t: Track): void => {
    if (t.state !== 'pending') return;
    t.state = 'hold';
    t.counted = true;
    setHoldCount(holdCount + 1);
  };

  const checkSwipe = (t: Track, now: number): boolean => {
    // A janky frame can hand us a flick's moves only after the hold timer already fired on stale
    // coordinates: a "hold" that still travelled a swipe's distance within the swipe time IS a swipe.
    if (
      t.state === 'hold' &&
      now - t.t0 <= SWIPE_MAX_MS &&
      Math.hypot(t.x - t.x0, t.y - t.y0) >= SWIPE_MIN_PX
    ) {
      t.state = 'pending';
      if (t.counted) {
        t.counted = false;
        setHoldCount(Math.max(0, holdCount - 1));
      }
    }
    if (t.state !== 'pending') return false;
    const dx = t.x - t.x0;
    const dy = t.y - t.y0;
    const dist = Math.hypot(dx, dy);
    if (dist < SWIPE_MIN_PX) return false;
    if (now - t.t0 > SWIPE_MAX_MS) return false;
    t.state = 'swiped';
    window.clearTimeout(t.timer);
    let dir: SwipeDir;
    if (Math.abs(dx) >= Math.abs(dy)) dir = dx > 0 ? 'right' : 'left';
    else dir = dy > 0 ? 'down' : 'up';
    t.side = dir === 'right' ? 1 : dir === 'left' ? -1 : 0;
    t.peak = t.side * dx;
    if (enabled) h.onSwipe(dir);
    checkBack(t, now);
    return true;
  };

  /** After a left/right swipe: keep watching the same stroke for a U-turn hook. */
  const checkBack = (t: Track, now: number): void => {
    if (
      t.state !== 'swiped' ||
      t.side === 0 ||
      t.back ||
      now - t.t0 > BACK_MAX_MS
    )
      return;
    const along = t.side * (t.x - t.x0);
    t.peak = Math.max(t.peak, along);
    if (!isTurnBackStroke(along, t.peak)) return;
    t.back = true;
    if (enabled) h.onSwipe('back');
  };

  const onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // ignore (synthetic events)
    }
    const t: Track = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      // event timestamps, not handler time: a janky frame that delays the moves must not turn a
      // quick flick into a hold
      t0: e.timeStamp,
      x: e.clientX,
      y: e.clientY,
      state: 'pending',
      counted: false,
      side: 0,
      peak: 0,
      back: false,
      timer: 0,
    };
    const tick = (): void => {
      if (t.state !== 'pending' || !tracks.has(t.id)) return;
      const age = performance.now() - t.t0;
      const moved = Math.hypot(t.x - t.x0, t.y - t.y0);
      if (moved < STILL_PX || age >= SWIPE_MAX_MS) {
        if (enabled) becomeHold(t);
        else t.state = 'hold';
        return;
      }
      t.timer = window.setTimeout(tick, Math.max(16, SWIPE_MAX_MS - age + 1));
    };
    t.timer = window.setTimeout(tick, HOLD_MS);
    tracks.set(e.pointerId, t);
  };

  const onMove = (e: PointerEvent): void => {
    const t = tracks.get(e.pointerId);
    if (!t) return;
    e.preventDefault();
    t.x = e.clientX;
    t.y = e.clientY;
    if (!checkSwipe(t, e.timeStamp)) checkBack(t, e.timeStamp);
  };

  const end = (e: PointerEvent): void => {
    const t = tracks.get(e.pointerId);
    if (!t) return;
    t.x = e.clientX;
    t.y = e.clientY;
    if (e.type === 'pointerup' && !checkSwipe(t, e.timeStamp))
      checkBack(t, e.timeStamp);
    window.clearTimeout(t.timer);
    tracks.delete(e.pointerId);
    if (t.state === 'hold' && t.counted)
      setHoldCount(Math.max(0, holdCount - 1));
  };

  const prevent = (e: Event): void => e.preventDefault();

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', end);
  el.addEventListener('contextmenu', prevent);
  el.addEventListener('touchstart', prevent, { passive: false });

  const releaseAll = (): void => {
    for (const t of tracks.values()) {
      window.clearTimeout(t.timer);
      t.counted = false;
    }
    tracks.clear();
    setHoldCount(0);
  };

  return {
    setEnabled: (on) => {
      enabled = on;
      if (!on) releaseAll();
    },
    releaseAll,
    isHolding: () => holdCount > 0,
    dispose: () => {
      releaseAll();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      el.removeEventListener('lostpointercapture', end);
      el.removeEventListener('contextmenu', prevent);
      el.removeEventListener('touchstart', prevent);
    },
  };
};
