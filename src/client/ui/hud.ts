// In-run HUD: hearts · timer · sound · pause, frosted Walk/Run buttons, animated gesture hints (no words).
import type { HintKind, MoveMode } from '../engine/contract';
import { h, ico, iconBtn, setIcon, shield } from './dom';
import { formatMs, heartsEl } from './format';
import { gestureEl } from './gestures';
import { markHintUsed, usedHints } from './store';

export type Hud = {
  el: HTMLElement;
  setLives: (left: number, total: number, popIndex?: number) => void;
  /** Start the run clock (optionally backdated to a performance.now() timestamp). */
  startTimer: (since?: number) => void;
  stopTimer: () => number;
  resetTimer: () => void;
  setTimerPaused: (paused: boolean) => void;
  setMode: (mode: MoveMode, holding: boolean) => void;
  showHint: (hint: HintKind) => void;
  pulseControls: () => void;
  setMuted: (m: boolean) => void;
  /** Haptics-like hit feedback: red vignette flash + shake. */
  hit: () => void;
  setVisible: (v: boolean) => void;
  /** CSS px from the top of the HUD covered by the top bar (and the gesture hint while shown). */
  topInset: () => number;
};

type HudOpts = {
  onMode: (mode: MoveMode) => void;
  onTurnBack: () => void;
  onPause: () => void;
  onGesture: () => void;
  onToggleSound: () => boolean;
  muted: boolean;
};

const hintContent = (kind: Exclude<HintKind, null>): HTMLElement[] => {
  switch (kind) {
    case 'move':
      return [gestureEl('move')];
    case 'turn':
      return [gestureEl('turn')];
    case 'trap':
      return [gestureEl('jump'), gestureEl('roll')];
  }
};

export const createHud = (opts: HudOpts): Hud => {
  const hearts = h('div', { class: 'chip bare hud-hearts' });
  const timerTx = h('span', { class: 'time', text: '0:00.0' });
  const timer = h('div', { class: 'chip hud-timer', attrs: { role: 'timer', 'aria-label': 'Run time' } }, [ico('clock'), timerTx]);
  const sound = iconBtn(opts.muted ? 'mute' : 'sound', 'Sound', 'rb sm hud-sound', () => {
    setIcon(sound, opts.onToggleSound() ? 'mute' : 'sound');
  });
  const pause = iconBtn('pause', 'Pause', 'rb sm hud-pause', () => opts.onPause());

  let mode: MoveMode = 'stop';
  const mk = (m: Exclude<MoveMode, 'stop'>, label: string): HTMLButtonElement => {
    const b = h('button', { class: `glass move-btn ${m}`, attrs: { type: 'button', 'aria-label': label, 'aria-pressed': 'false' } }, [
      ico(m),
      h('span', { class: 'ring' }),
    ]);
    let viaPointer = false;
    const toggle = (): void => {
      opts.onGesture();
      opts.onMode(mode === m ? 'stop' : m);
      b.classList.remove('tap');
      void b.offsetWidth;
      b.classList.add('tap');
    };
    b.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      viaPointer = true;
      toggle();
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (viaPointer) {
        viaPointer = false;
        return;
      }
      toggle(); // keyboard activation
    });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  };
  const runBtn = mk('run', 'Run');
  const walkBtn = mk('walk', 'Walk');
  const controls = h('div', { class: 'move-controls' }, [runBtn, walkBtn]);
  shield(controls);
  // Turn back, any time (bottom-left: the other thumb on a phone).
  const backBtn = h('button', { class: 'glass move-btn back-btn', attrs: { type: 'button', 'aria-label': 'Turn back' } }, [ico('uturn')]);
  let backViaPointer = false;
  const back = (): void => {
    opts.onGesture();
    opts.onTurnBack();
    backBtn.classList.remove('tap');
    void backBtn.offsetWidth;
    backBtn.classList.add('tap');
  };
  backBtn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    backViaPointer = true;
    back();
  });
  backBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (backViaPointer) {
      backViaPointer = false;
      return;
    }
    back(); // keyboard activation
  });
  backBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  const backDock = h('div', { class: 'back-dock' }, [backBtn]);
  shield(backDock);

  const hint = h('div', { class: 'hint' });
  let hintKind: HintKind = null;
  const used = usedHints();

  const top = h('div', { class: 'hud-top' }, [hearts, timer, h('div', { class: 'hud-tools' }, [sound, pause])]);
  shield(top);
  const flash = h('div', { class: 'hit-flash', attrs: { 'aria-hidden': 'true' } });
  const el = h('div', { class: 'hud' }, [flash, top, hint, controls, backDock]);

  // ---------- timer ----------
  let t0 = 0;
  let acc = 0;
  let running = false;
  let paused = false;
  let raf = 0;
  const elapsed = (): number => acc + (running && !paused ? performance.now() - t0 : 0);
  const tick = (): void => {
    timerTx.textContent = formatMs(elapsed());
    if (running && !paused) raf = requestAnimationFrame(tick);
  };

  return {
    el,
    setLives: (left, total, popIndex = -1) => hearts.replaceChildren(heartsEl(left, total, popIndex)),
    startTimer: (since) => {
      if (running) return;
      running = true;
      paused = false;
      t0 = since ?? performance.now();
      timer.classList.add('on');
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    },
    stopTimer: () => {
      const ms = elapsed();
      acc = ms;
      running = false;
      cancelAnimationFrame(raf);
      timerTx.textContent = formatMs(ms);
      timer.classList.remove('on');
      return ms;
    },
    resetTimer: () => {
      running = false;
      paused = false;
      acc = 0;
      cancelAnimationFrame(raf);
      timerTx.textContent = formatMs(0);
      timer.classList.remove('on');
    },
    setTimerPaused: (p) => {
      if (!running || p === paused) return;
      if (p) {
        acc += performance.now() - t0;
        paused = true;
        cancelAnimationFrame(raf);
      } else {
        t0 = performance.now();
        paused = false;
        raf = requestAnimationFrame(tick);
      }
    },
    setMode: (m, holding) => {
      mode = m;
      runBtn.classList.toggle('active', m === 'run');
      walkBtn.classList.toggle('active', m === 'walk' && !holding);
      walkBtn.classList.toggle('holding', m === 'walk' && holding);
      runBtn.setAttribute('aria-pressed', String(m === 'run'));
      walkBtn.setAttribute('aria-pressed', String(m === 'walk'));
    },
    showHint: (k) => {
      if (k === hintKind) return;
      if (hintKind) {
        markHintUsed(hintKind);
        used.add(hintKind);
      }
      hintKind = k && !used.has(k) ? k : null;
      if (!hintKind) {
        hint.classList.remove('show');
        return;
      }
      hint.replaceChildren(...hintContent(hintKind));
      hint.classList.remove('show');
      void hint.offsetWidth;
      hint.classList.add('show');
    },
    pulseControls: () => {
      controls.classList.add('pulse-ctl');
      setTimeout(() => controls.classList.remove('pulse-ctl'), 2600);
    },
    setMuted: (m) => setIcon(sound, m ? 'mute' : 'sound'),
    hit: () => {
      flash.classList.remove('go');
      void flash.offsetWidth;
      flash.classList.add('go');
      try {
        navigator.vibrate?.([40, 30, 60]);
      } catch {
        /* ignore */
      }
    },
    setVisible: (v) => el.classList.toggle('hidden', !v),
    topInset: () => {
      const y0 = el.getBoundingClientRect().top;
      let b = top.getBoundingClientRect().bottom;
      // the hint strip scales in from its top edge: use its settled size, not a mid-animation one
      if (hint.classList.contains('show')) b = Math.max(b, el.getBoundingClientRect().top + hint.offsetTop + hint.offsetHeight * 0.74);
      return Math.max(0, b - y0);
    },
  };
};
