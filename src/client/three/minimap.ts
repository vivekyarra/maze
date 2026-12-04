// Top-down mini-map canvas (drawn at 2x). The UI places it; we keep it updated.
import type { Cell, RunnerMaze } from '../../shared/maze/types';
import type { TrapType } from '../../shared/rules';
import type { Grid } from '../engine/grid';
import { dirOf } from './constants';
import { roundRect } from './sprites';

export type MiniMapState = {
  /** Player position in cell units (fractional) and facing yaw. */
  px: number;
  py: number;
  yaw: number;
  /** True types (ghost mode) or null to colour by looks. */
  truth: Map<number, TrapType> | null;
  focusTrap: number | null;
  ghost: boolean;
};

export type MiniMap = {
  canvas: HTMLCanvasElement;
  draw: (s: MiniMapState) => void;
  setMaze: (maze: RunnerMaze, grid: Grid) => void;
};

const TRAP_DOT: Record<TrapType, string> = { fire: '#ff7a2a', hole: '#1b1b22', thorns: '#4f9a2c' };
const SCALE = 2;
const CELL_PX = 10;
const PAD = 6;

export const createMiniMap = (): MiniMap => {
  const canvas = document.createElement('canvas');
  canvas.className = 'tm-minimap';
  const ctx = canvas.getContext('2d');
  let maze: RunnerMaze | null = null;
  let grid: Grid | null = null;
  let base: HTMLCanvasElement | null = null;

  const setMaze = (m: RunnerMaze, g: Grid): void => {
    maze = m;
    grid = g;
    const n = m.size;
    const size = (n * CELL_PX + PAD * 2) * SCALE;
    canvas.width = size;
    canvas.height = size;
    canvas.style.width = `${size / SCALE}px`;
    canvas.style.height = `${size / SCALE}px`;
    // pre-render the static walls
    base = document.createElement('canvas');
    base.width = size;
    base.height = size;
    const b = base.getContext('2d');
    if (!b) return;
    b.scale(SCALE, SCALE);
    const W = n * CELL_PX + PAD * 2;
    b.fillStyle = 'rgba(28,24,22,0.72)';
    roundRect(b, 0, 0, W, W, 10);
    b.fill();
    b.fillStyle = 'rgba(240,222,190,0.92)';
    b.fillRect(PAD, PAD, n * CELL_PX, n * CELL_PX);
    b.strokeStyle = '#6b625a';
    b.lineWidth = 1.6;
    b.lineCap = 'round';
    b.beginPath();
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const ox = PAD + x * CELL_PX;
        const oy = PAD + y * CELL_PX;
        if (!g.open(x, y, 0)) {
          b.moveTo(ox, oy);
          b.lineTo(ox + CELL_PX, oy);
        }
        if (!g.open(x, y, 3)) {
          b.moveTo(ox, oy);
          b.lineTo(ox, oy + CELL_PX);
        }
        if (y === n - 1 && !g.open(x, y, 2)) {
          b.moveTo(ox, oy + CELL_PX);
          b.lineTo(ox + CELL_PX, oy + CELL_PX);
        }
        if (x === n - 1 && !g.open(x, y, 1)) {
          b.moveTo(ox + CELL_PX, oy);
          b.lineTo(ox + CELL_PX, oy + CELL_PX);
        }
      }
    }
    b.stroke();
    const mark = (c: Cell, color: string): void => {
      b.fillStyle = color;
      b.fillRect(PAD + c.x * CELL_PX + 2, PAD + c.y * CELL_PX + 2, CELL_PX - 4, CELL_PX - 4);
    };
    mark(m.start, 'rgba(90,110,130,0.6)');
    mark(m.exit, '#ffc94d');
    void dirOf;
  };

  const draw = (s: MiniMapState): void => {
    if (!ctx || !maze || !grid || !base) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0);
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    if (s.ghost) {
      ctx.fillStyle = 'rgba(140,180,255,0.18)';
      ctx.fillRect(PAD, PAD, maze.size * CELL_PX, maze.size * CELL_PX);
    }
    for (const t of maze.traps) {
      const type = s.truth?.get(t.id) ?? t.looks;
      const cx = PAD + (t.x + 0.5) * CELL_PX;
      const cy = PAD + (t.y + 0.5) * CELL_PX;
      if (s.focusTrap === t.id) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, 4.6, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = TRAP_DOT[type];
      ctx.beginPath();
      ctx.arc(cx, cy, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    // player
    const px = PAD + (s.px + 0.5) * CELL_PX;
    const py = PAD + (s.py + 0.5) * CELL_PX;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-s.yaw);
    ctx.fillStyle = s.ghost ? '#a9c8ff' : '#e0694d';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -4.5);
    ctx.lineTo(3.4, 3.2);
    ctx.lineTo(0, 1.8);
    ctx.lineTo(-3.4, 3.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };

  return { canvas, draw, setMaze };
};
