// Desktop keys: W/↑ hold = walk (with Shift = run), A/D/←/→ turn, Q/Backspace turn back,
// Space jump, S/↓ roll, Esc pause.

export type KeyHandlers = {
  onHoldChange: (holding: boolean, run: boolean) => void;
  onTurn: (dir: 'left' | 'right') => void;
  onTurnBack: () => void;
  onJump: () => void;
  onRoll: () => void;
  onPause: () => void;
};

export type KeyboardInput = {
  setEnabled: (on: boolean) => void;
  releaseAll: () => void;
  dispose: () => void;
};

const isTyping = (e: KeyboardEvent): boolean => {
  const t = e.target;
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT';
};

export const createKeyboardInput = (h: KeyHandlers): KeyboardInput => {
  let enabled = true;
  const held = new Set<string>();
  let shift = false;
  let lastHold = false;
  let lastRun = false;

  const emitHold = (): void => {
    const holding = enabled && (held.has('KeyW') || held.has('ArrowUp'));
    const run = holding && shift;
    if (holding !== lastHold || run !== lastRun) {
      lastHold = holding;
      lastRun = run;
      h.onHoldChange(holding, run);
    }
  };

  const onDown = (e: KeyboardEvent): void => {
    if (isTyping(e)) return;
    shift = e.shiftKey;
    const code = e.code;
    if (code === 'Escape') {
      if (!e.repeat) h.onPause();
      return;
    }
    if (!enabled) return;
    switch (code) {
      case 'KeyW':
      case 'ArrowUp':
        e.preventDefault();
        held.add(code);
        break;
      case 'KeyA':
      case 'ArrowLeft':
        e.preventDefault();
        if (!e.repeat) h.onTurn('left');
        break;
      case 'KeyD':
      case 'ArrowRight':
        e.preventDefault();
        if (!e.repeat) h.onTurn('right');
        break;
      case 'KeyQ':
      case 'Backspace':
        e.preventDefault();
        if (!e.repeat) h.onTurnBack();
        break;
      case 'Space':
        e.preventDefault();
        if (!e.repeat) h.onJump();
        break;
      case 'KeyS':
      case 'ArrowDown':
        e.preventDefault();
        if (!e.repeat) h.onRoll();
        break;
      default:
        break;
    }
    emitHold();
  };

  const onUp = (e: KeyboardEvent): void => {
    shift = e.shiftKey;
    held.delete(e.code);
    emitHold();
  };

  const releaseAll = (): void => {
    held.clear();
    shift = false;
    emitHold();
  };

  window.addEventListener('keydown', onDown);
  window.addEventListener('keyup', onUp);
  window.addEventListener('blur', releaseAll);

  return {
    setEnabled: (on) => {
      enabled = on;
      if (!on) releaseAll();
    },
    releaseAll,
    dispose: () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', releaseAll);
    },
  };
};
