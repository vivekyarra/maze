// A plain-canvas stand-in for the real 3D engine, implementing the Engine contract.
// Draws a pseudo-3D corridor so HUD screenshots look realistic. Scriptable via window.__sim.
import type { Bubble, TrapVerdict } from '../../shared/api';
import type { RunnerMaze, Trap } from '../../shared/maze/types';
import type { Action } from '../../shared/rules';
import type { CreateEngine, Engine, HintKind, MoveMode } from '../engine/contract';

export type Sim = {
  trap: (trapId: number, action: Action) => Promise<void>;
  escape: () => void;
  hint: (k: HintKind) => void;
  mode: (m: MoveMode, holding?: boolean) => void;
  firstMove: () => void;
};

export const createFakeEngine: CreateEngine = (container, cb) => {
  const canvas = document.createElement('canvas');
  container.append(canvas);
  const g = canvas.getContext('2d');
  let maze: RunnerMaze | null = null;
  let bubbles: Bubble[] = [];
  let verdict: TrapVerdict | null = null;
  let mode: MoveMode = 'stop';
  let ghost = false;
  let input = false;
  let t = 0;
  let raf = 0;
  let ghostTraps: Trap[] = [];
  let focus = -1;
  const celebrationMs = Number(new URLSearchParams(window.location.search).get('celebrate') ?? '300');

  const resize = (): void => {
    const r = container.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
  };

  const draw = (): void => {
    if (!g) return;
    const W = canvas.width;
    const H = canvas.height;
    const vx = W / 2;
    const vy = H * 0.42;
    const sky = g.createLinearGradient(0, 0, 0, vy);
    sky.addColorStop(0, '#4fa8ea');
    sky.addColorStop(1, '#c4e7fb');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);
    // floor
    const fl = g.createLinearGradient(0, vy, 0, H);
    fl.addColorStop(0, '#4f9e35');
    fl.addColorStop(1, '#7ccb4a');
    g.fillStyle = fl;
    g.fillRect(0, vy, W, H - vy);
    // walls (left/right quads)
    const near = W * 0.02;
    const far = W * 0.36;
    const top = (x: number): number => vy - (H * 0.9) * (1 - Math.abs(x - vx) / (vx - 0));
    g.fillStyle = '#8d928c';
    g.beginPath();
    g.moveTo(-near, H);
    g.lineTo(far, vy + H * 0.06);
    g.lineTo(far, vy - H * 0.22);
    g.lineTo(-near, top(-near) - H * 0.4);
    g.closePath();
    g.fill();
    g.fillStyle = '#7c827c';
    g.beginPath();
    g.moveTo(W + near, H);
    g.lineTo(W - far, vy + H * 0.06);
    g.lineTo(W - far, vy - H * 0.22);
    g.lineTo(W + near, top(W + near) - H * 0.4);
    g.closePath();
    g.fill();
    // far wall
    g.fillStyle = '#9da19b';
    g.fillRect(far, vy - H * 0.22, W - 2 * far, H * 0.28);
    g.strokeStyle = 'rgba(40,40,46,.25)';
    g.lineWidth = 2;
    for (let i = 1; i < 5; i++) {
      const y = vy - H * 0.22 + (H * 0.28 * i) / 5;
      g.beginPath();
      g.moveTo(far, y);
      g.lineTo(W - far, y);
      g.stroke();
    }
    // trap ahead (fire flicker)
    const ty = vy + H * 0.2;
    const fw = W * 0.18;
    for (let i = 0; i < 6; i++) {
      const fx = vx - fw / 2 + (fw * i) / 5;
      const fh = H * (0.03 + 0.02 * Math.abs(Math.sin(t * 6 + i)));
      g.fillStyle = i % 2 ? '#ff9b3d' : '#ffcf4a';
      g.beginPath();
      g.moveTo(fx - fw * 0.08, ty);
      g.quadraticCurveTo(fx, ty - fh * 2, fx + fw * 0.08, ty);
      g.fill();
    }
    // bubble
    const b = bubbles[0];
    if (b && !ghost) {
      const label = verdict ? `${verdict.outcome === 'conned' ? '😈' : '😇'} u/${verdict.username} ${verdict.outcome === 'conned' ? 'conned you' : 'saved you'}` : `${b.isHouse ? '🕯 ' : 'u/'}${b.username}: ${b.claim}!`;
      g.font = `800 ${Math.round(W * 0.04)}px system-ui`;
      const tw = g.measureText(label).width + W * 0.05;
      const bx = vx - tw / 2;
      const by = ty - H * 0.16;
      g.fillStyle = '#fff6e3';
      g.strokeStyle = '#1e1b18';
      g.lineWidth = Math.max(3, W * 0.006);
      g.beginPath();
      g.roundRect(bx, by, tw, H * 0.05, 12);
      g.fill();
      g.stroke();
      g.fillStyle = '#1e1b18';
      g.textBaseline = 'middle';
      g.fillText(label, bx + W * 0.025, by + H * 0.025);
    }
    // mascot from behind
    const mx = vx;
    const my = H * 0.8 + (mode !== 'stop' ? Math.sin(t * (mode === 'run' ? 18 : 10)) * H * 0.006 : 0);
    const r = W * 0.085;
    g.fillStyle = 'rgba(0,0,0,.18)';
    g.beginPath();
    g.ellipse(mx, my + r * 1.05, r * 0.95, r * 0.22, 0, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = ghost ? 0.55 : 1;
    g.fillStyle = ghost ? '#cfe9fb' : '#ffd23f';
    g.strokeStyle = '#1e1b18';
    g.lineWidth = W * 0.008;
    g.beginPath();
    g.ellipse(mx, my, r, r * 1.02, 0, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.globalAlpha = 1;
    if (ghost) {
      g.fillStyle = 'rgba(120, 190, 240, 0.28)';
      g.fillRect(0, 0, W, H);
    }
    t += 1 / 60;
    raf = requestAnimationFrame(draw);
  };

  const minimap = document.createElement('canvas');
  const drawMini = (): void => {
    const m = maze;
    const mg = minimap.getContext('2d');
    if (!m || !mg) return;
    const s = 10;
    minimap.width = m.size * s;
    minimap.height = m.size * s;
    mg.fillStyle = '#bfe3a4';
    mg.fillRect(0, 0, minimap.width, minimap.height);
    mg.strokeStyle = '#3c3e42';
    mg.lineWidth = 2;
    for (let y = 0; y < m.size; y++)
      for (let x = 0; x < m.size; x++) {
        const o = m.open[y * m.size + x] ?? 0;
        const px = x * s;
        const py = y * s;
        mg.beginPath();
        if (!(o & 1)) {
          mg.moveTo(px, py);
          mg.lineTo(px + s, py);
        }
        if (!(o & 2)) {
          mg.moveTo(px + s, py);
          mg.lineTo(px + s, py + s);
        }
        if (!(o & 4)) {
          mg.moveTo(px, py + s);
          mg.lineTo(px + s, py + s);
        }
        if (!(o & 8)) {
          mg.moveTo(px, py);
          mg.lineTo(px, py + s);
        }
        mg.stroke();
      }
    for (const tr of ghostTraps) {
      mg.fillStyle = tr.id === focus ? '#ffffff' : tr.real === 'thorns' ? '#3f8a3a' : tr.real === 'fire' ? '#ff7a2e' : '#111';
      mg.beginPath();
      mg.arc(tr.x * s + s / 2, tr.y * s + s / 2, tr.id === focus ? 4 : 3, 0, Math.PI * 2);
      mg.fill();
    }
  };

  const sim: Sim = {
    trap: async (trapId, action) => {
      try {
        const r = await cb.resolveTrap(trapId, action);
        if (!r.survived) {
          cb.onSfx(`death-${r.trueType}`);
          setTimeout(() => cb.onDeathDone(trapId, r.trueType), 600);
        }
      } catch {
        /* UI handles */
      }
    },
    escape: () => {
      const m = maze;
      if (!m) return;
      cb.onEscape([m.start, m.exit]);
      cb.onSfx('escape');
      setTimeout(() => cb.onEscapeCelebrationDone(), celebrationMs);
    },
    hint: (k) => cb.onHint(k),
    mode: (m, holding = false) => {
      mode = m;
      cb.onMoveModeChange(m, holding);
    },
    firstMove: () => cb.onFirstMove(),
  };
  Object.assign(window, { __sim: sim });

  const engine: Engine = {
    load: (m) => {
      maze = m;
      resize();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    },
    startRun: (b) => {
      bubbles = b;
      verdict = null;
      mode = 'stop';
      setTimeout(() => cb.onHint('move'), 400);
    },
    showVerdict: (v) => {
      verdict = v;
    },
    setMoveMode: (m) => {
      if (!input) return;
      if (mode === 'stop' && m !== 'stop') cb.onFirstMove();
      mode = m;
      cb.onMoveModeChange(m, false);
      if (m !== 'stop') cb.onHint(null);
    },
    turnBack: () => undefined,
    getMoveMode: () => mode,
    setPaused: () => undefined,
    setInputEnabled: (e) => {
      input = e;
    },
    setReducedMotion: () => undefined,
    enterGhostMode: (traps) => {
      ghost = true;
      ghostTraps = traps;
      drawMini();
    },
    ghostFocusTrap: (id) =>
      new Promise((r) => {
        focus = id;
        drawMini();
        setTimeout(r, 250);
      }),
    ghostOverview: () => new Promise((r) => setTimeout(r, 200)),
    exitGhostMode: () => {
      ghost = false;
    },
    getMiniMap: () => minimap,
    resize,
    dispose: () => cancelAnimationFrame(raf),
  };
  return engine;
};
