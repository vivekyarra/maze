// Floating cream speech bubbles above traps ("u/meera_k: it's thorns!").
import { Group, PerspectiveCamera, Vector3 } from 'three';
import type { Bubble, TrapVerdict } from '../../shared/api';
import type { TrapType } from '../../shared/rules';
import { BUBBLE_RANGE } from '../../shared/rules';
import type { Grid } from '../engine/grid';
import { BUBBLE_Y, CELL, clamp, damp, easeOutBack, smoothstep } from './constants';
import {
  createCanvasSprite,
  drawAvatar,
  drawCandle,
  drawHalo,
  drawHorns,
  drawTrapIcon,
  FONT,
  roundRect,
  unitsPerPixel,
  type CanvasSprite,
} from './sprites';
import { createCanvas } from './textures';

const KEEPER = 'Old Keeper';

type Badge = 'none' | 'halo' | 'horns';
type Look = {
  name: string;
  house: boolean;
  claim: TrapType;
  bg: string;
  border: string;
  glow: string | null;
  badge: Badge;
  dim: boolean;
};

const measureCtx = createCanvas(4, 4).ctx;
const NAME_FONT = `800 15px ${FONT}`;
const PAD = 8;
const TAIL = 9;
const TOP = 16; // room for halo / horns
const AV = 9; // avatar radius
const ICON = 28;
const ROW_H = 38;
/** Minimum gap (CSS px) between a bubble and the screen edge. */
const EDGE = 8;

const layout = (look: Look): { w: number; h: number } => {
  measureCtx.font = NAME_FONT;
  const nw = measureCtx.measureText(look.name).width;
  const w = Math.ceil(PAD + AV * 2 + 6 + nw + 10 + ICON + PAD + 8);
  const h = TOP + ROW_H + TAIL + 6;
  return { w, h };
};

const drawBubble = (look: Look) => (ctx: CanvasRenderingContext2D, w: number, _h: number): void => {
  const bx = 4;
  const by = TOP;
  const bw = w - 8;
  const bh = ROW_H;
  const r = bh / 2;
  if (look.glow) {
    ctx.save();
    ctx.shadowColor = look.glow;
    ctx.shadowBlur = 10;
    ctx.fillStyle = look.glow;
    roundRect(ctx, bx, by, bw, bh, r);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = 'rgba(40,25,15,0.18)';
  roundRect(ctx, bx + 1, by + 3, bw, bh, r);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(bx + r, by);
  ctx.lineTo(bx + bw - r, by);
  ctx.arc(bx + bw - r, by + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(w / 2 + 8, by + bh);
  ctx.lineTo(w / 2, by + bh + TAIL);
  ctx.lineTo(w / 2 - 8, by + bh);
  ctx.lineTo(bx + r, by + bh);
  ctx.arc(bx + r, by + r, r, Math.PI / 2, (Math.PI * 3) / 2);
  ctx.closePath();
  ctx.fillStyle = look.bg;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = look.border;
  ctx.stroke();
  const cy = by + bh / 2;
  const ax = bx + PAD + AV + 2;
  if (look.house) drawCandle(ctx, ax, cy, 22);
  else drawAvatar(ctx, look.name, ax, cy, AV);
  ctx.font = NAME_FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = look.house ? '#6b4b8a' : '#2b2320';
  ctx.fillText(look.name, ax + AV + 6, cy + 1);
  // claim pictogram in its own little slot
  const ix = bx + bw - PAD - ICON / 2 - 2;
  ctx.strokeStyle = 'rgba(43,35,32,0.25)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(ix - ICON / 2 - 6, by + 7);
  ctx.lineTo(ix - ICON / 2 - 6, by + bh - 7);
  ctx.stroke();
  drawTrapIcon(ctx, look.claim, ix, cy, ICON - 2);
  if (look.badge === 'halo') drawHalo(ctx, ax, by - 5, 26);
  if (look.badge === 'horns') drawHorns(ctx, ax, by + 2, 7, 12);
  if (look.dim) {
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    roundRect(ctx, bx, by, bw, bh, r);
    ctx.fill();
  }
};

const baseLook = (b: Bubble): Look => ({
  name: b.isHouse ? KEEPER : `u/${b.username}`,
  house: b.isHouse,
  claim: b.claim,
  bg: '#fff8e8',
  border: '#2b2320',
  glow: null,
  badge: 'none',
  dim: false,
});

const verdictLook = (b: Bubble, v: TrapVerdict): Look => {
  const base = { ...baseLook(b), claim: v.claim };
  if (v.outcome === 'conned') return { ...base, bg: '#ffe0d8', border: '#9c2f22', glow: 'rgba(255,80,60,0.75)', badge: 'horns' };
  if (v.outcome === 'saved') return { ...base, bg: '#f0fbe6', border: '#2c7a37', glow: 'rgba(255,214,80,0.85)', badge: 'halo' };
  return { ...base, dim: true };
};

type Entry = {
  bubble: Bubble;
  sprite: CanvasSprite;
  pos: Vector3;
  alpha: number;
  popped: boolean;
  popT: number;
  flipT: number;
  pendingLook: Look | null;
  verdict: boolean;
};

export type BubblesView = {
  group: Group;
  set: (bubbles: readonly Bubble[], trapPos: (id: number) => Vector3 | null) => void;
  verdict: (v: TrapVerdict) => void;
  /** Returns how many bubbles popped in this frame (for the 'bubble' sfx). */
  update: (
    dt: number,
    camera: PerspectiveCamera,
    viewportH: number,
    mascot: Vector3,
    grid: Grid,
    reducedMotion: boolean,
    /** Screen pixels at the top covered by the HUD: bubbles slide down below this line. */
    topInset?: number,
    /** Can the camera see into this maze cell? (three/sight.ts flood, via the maze) Default: yes. */
    sees?: (x: number, y: number) => boolean,
  ) => number;
  setVisible: (on: boolean) => void;
  clear: () => void;
  dispose: () => void;
};

export const createBubbles = (): BubblesView => {
  const group = new Group();
  const entries = new Map<number, Entry>();
  const tmp = new Vector3();

  const clear = (): void => {
    for (const e of entries.values()) {
      group.remove(e.sprite.sprite);
      e.sprite.dispose();
    }
    entries.clear();
  };

  const set = (bubbles: readonly Bubble[], trapPos: (id: number) => Vector3 | null): void => {
    clear();
    for (const b of bubbles) {
      const p = trapPos(b.trapId);
      if (!p || entries.has(b.trapId)) continue;
      const look = baseLook(b);
      const { w, h } = layout(look);
      const sprite = createCanvasSprite(drawBubble(look), w, h);
      sprite.sprite.center.set(0.5, 0);
      sprite.sprite.renderOrder = 40;
      sprite.material.opacity = 0;
      // drawn over the walls (a wide bubble would otherwise be sliced by the corridor); line of sight gates it
      sprite.material.depthTest = false;
      const pos = new Vector3(p.x, BUBBLE_Y, p.z);
      sprite.sprite.position.copy(pos);
      group.add(sprite.sprite);
      entries.set(b.trapId, {
        bubble: b,
        sprite,
        pos,
        alpha: 0,
        popped: false,
        popT: 1,
        flipT: -1,
        pendingLook: null,
        verdict: false,
      });
    }
  };

  const verdict = (v: TrapVerdict): void => {
    const e = entries.get(v.trapId);
    if (!e) return;
    e.pendingLook = verdictLook(e.bubble, v);
    e.flipT = 0;
    e.verdict = true;
  };

  const update = (
    dt: number,
    camera: PerspectiveCamera,
    viewportH: number,
    mascot: Vector3,
    grid: Grid,
    reducedMotion: boolean,
    topInset = 0,
    sees?: (x: number, y: number) => boolean,
  ): number => {
    // in sight = a straight line from Pebble to the trap through open doorways, and the camera (it
    // can still be back round a corner) sees into the trap's cell: no bubble ever floats over a wall
    const inSight = (e: Entry): boolean =>
      grid.lineOfSight(mascot.x, mascot.z, e.pos.x, e.pos.z) && (!sees || sees(Math.round(e.pos.x / CELL), Math.round(e.pos.z / CELL)));
    let pops = 0;
    // one whisper at a time: only the nearest unresolved bubble in sight is shown, and none while
    // Pebble is at a trap whose verdict is flipping (bubbles in a row would pile on top of each other)
    let nearest: Entry | null = null;
    let nearestD = Infinity;
    let atVerdict = false;
    for (const e of entries.values()) {
      const d = Math.hypot(e.pos.x - mascot.x, e.pos.z - mascot.z) / CELL;
      if (e.verdict) {
        if (d < 1.1) atVerdict = true;
        continue;
      }
      if (d < nearestD && d <= BUBBLE_RANGE + 0.8 && inSight(e)) {
        nearest = e;
        nearestD = d;
      }
    }
    for (const e of entries.values()) {
      const dCells = Math.hypot(e.pos.x - mascot.x, e.pos.z - mascot.z) / CELL;
      const range = e.verdict ? BUBBLE_RANGE + 2 : BUBBLE_RANGE;
      let target = smoothstep(range + 0.8, range, dCells);
      if (target > 0 && !inSight(e)) target = 0;
      if (!e.verdict && (e !== nearest || atVerdict)) target = 0;
      e.alpha += (target - e.alpha) * damp(8, dt);
      if (!e.popped && target > 0.5) {
        e.popped = true;
        e.popT = 0;
        pops++;
      }
      let scaleK = 1;
      if (e.popT < 1) {
        e.popT = Math.min(1, e.popT + dt / 0.35);
        scaleK = reducedMotion ? 1 : easeOutBack(e.popT);
      }
      let flipX = 1;
      if (e.flipT >= 0) {
        e.flipT += dt / 0.4;
        if (e.flipT >= 0.5 && e.pendingLook) {
          const look = e.pendingLook;
          const { w, h } = layout(look);
          e.sprite.redraw(drawBubble(look), w, h);
          e.pendingLook = null;
        }
        flipX = reducedMotion ? 1 : Math.abs(Math.cos(Math.min(1, e.flipT) * Math.PI));
        if (e.flipT >= 1) e.flipT = -1;
      }
      e.sprite.material.opacity = clamp(e.alpha, 0, 1);
      e.sprite.sprite.visible = e.alpha > 0.01;
      if (!e.sprite.sprite.visible) continue;
      const upp = unitsPerPixel(camera, viewportH, e.sprite.sprite.getWorldPosition(tmp));
      // constant-ish screen size: 1x at long range, up to 1.3x up close
      const camD = camera.position.distanceTo(e.pos);
      const grow = clamp(1 + (7 - camD) / 7 * 0.3, 1, 1.3);
      const k = grow * scaleK;
      // keep the whole bubble on screen: shrink if it is wider than the view, then slide it sideways
      // (the tail stays as close to the trap as the edge allows)
      const vw = viewportH * camera.aspect;
      const fit = Math.min(1, (vw - 2 * EDGE) / (e.sprite.width * k));
      const wpx = e.sprite.width * k * fit;
      tmp.copy(e.pos).project(camera);
      let cx = 0.5;
      let cy = 0;
      if (tmp.z < 1 && wpx > 1) {
        const px = (tmp.x * 0.5 + 0.5) * vw;
        const want = clamp(px, wpx / 2 + EDGE, vw - wpx / 2 - EDGE);
        cx = clamp(0.5 - (want - px) / wpx, -0.5, 1.5);
        // ...and never under the HUD bar: slide down (anchor moves up the bubble) below the top inset
        const hpx = e.sprite.height * k * fit;
        const top = (0.5 - tmp.y * 0.5) * viewportH - hpx;
        const minTop = topInset + EDGE;
        if (top < minTop && hpx > 1) cy = Math.min(40, (minTop - top) / hpx);
      }
      e.sprite.sprite.center.set(cx, cy);
      e.sprite.sprite.scale.set(e.sprite.width * upp * k * fit * Math.max(0.02, flipX), e.sprite.height * upp * k * fit, 1);
    }
    return pops;
  };

  return {
    group,
    set,
    verdict,
    update,
    setVisible: (on) => {
      group.visible = on;
    },
    clear,
    dispose: clear,
  };
};
