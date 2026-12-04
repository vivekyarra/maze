// Canvas-texture sprites for labels and speech bubbles (drawn at 2x for crispness).
import {
  CanvasTexture,
  LinearFilter,
  PerspectiveCamera,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three';
import type { TrapType } from '../../shared/rules';
import { createCanvas } from './textures';

export const FONT = `ui-rounded, "SF Pro Rounded", "Nunito", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
export const SPRITE_DPR = 2;

export const roundRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void => {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
};

const INK = '#2b2320';

/**
 * Trap pictograms in a consistent ink-outline sticker style (no emoji, no words).
 * Drawn centred at (cx, cy) fitting a box of size s.
 */
export const drawTrapIcon = (ctx: CanvasRenderingContext2D, t: TrapType, cx: number, cy: number, s: number): void => {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s / 24, s / 24);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  if (t === 'fire') {
    ctx.fillStyle = '#ff6a1f';
    ctx.beginPath();
    ctx.moveTo(0, -11.5);
    ctx.bezierCurveTo(6, -6, 10, -1, 9.5, 4);
    ctx.bezierCurveTo(9, 9.5, 4, 11.5, 0, 11.5);
    ctx.bezierCurveTo(-4, 11.5, -9, 9.5, -9.5, 4);
    ctx.bezierCurveTo(-10, -1.5, -6, -3, -5, -8.5);
    ctx.bezierCurveTo(-2.5, -5.5, -1, -7.5, 0, -11.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.bezierCurveTo(4, 2, 5.2, 5, 4.4, 7.4);
    ctx.bezierCurveTo(3.4, 10, -3.4, 10, -4.4, 7.4);
    ctx.bezierCurveTo(-5.2, 4.5, -2.4, 2.2, 0, -2);
    ctx.closePath();
    ctx.fill();
  } else if (t === 'hole') {
    ctx.fillStyle = '#c9a272';
    ctx.beginPath();
    ctx.ellipse(0, 3, 11.5, 7.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#16100c';
    ctx.beginPath();
    ctx.ellipse(0, 3.6, 8.6, 5.0, 0, 0, Math.PI * 2);
    ctx.fill();
    // motion lines: something falls in
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(0, -5);
    ctx.moveTo(-4.5, -9);
    ctx.lineTo(-4.5, -5.5);
    ctx.moveTo(4.5, -9);
    ctx.lineTo(4.5, -5.5);
    ctx.stroke();
  } else {
    // thorn arch
    ctx.lineWidth = 6.5;
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.arc(0, 10, 10, Math.PI, 0);
    ctx.stroke();
    ctx.lineWidth = 3.6;
    ctx.strokeStyle = '#5c8f2e';
    ctx.beginPath();
    ctx.arc(0, 10, 10, Math.PI, 0);
    ctx.stroke();
    ctx.fillStyle = '#a0522d';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.3;
    for (let i = 0; i < 6; i++) {
      const a = Math.PI + (i + 0.5) * (Math.PI / 6);
      const out = i % 2 === 0 ? 1 : -1;
      const bx = Math.cos(a) * 10;
      const by = 10 + Math.sin(a) * 10;
      const tx = Math.cos(a) * (10 + out * 5.5);
      const ty = 10 + Math.sin(a) * (10 + out * 5.5);
      const px = -Math.sin(a) * 2;
      const py = Math.cos(a) * 2;
      ctx.beginPath();
      ctx.moveTo(bx + px, by + py);
      ctx.lineTo(tx, ty);
      ctx.lineTo(bx - px, by - py);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = '#8cc152';
    ctx.beginPath();
    ctx.ellipse(-7, 1.5, 3, 1.6, -0.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
};

/** Little candle for the house spirit. */
export const drawCandle = (ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number): void => {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s / 24, s / 24);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.8;
  ctx.fillStyle = '#f4ead2';
  roundRect(ctx, -4.5, -2, 9, 13, 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffb02e';
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.quadraticCurveTo(4.5, -6, 0, -3.5);
  ctx.quadraticCurveTo(-4.5, -6, 0, -11);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
};

/** Round avatar dot with a tiny face, coloured from the username. */
export const drawAvatar = (ctx: CanvasRenderingContext2D, name: string, cx: number, cy: number, r: number): void => {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  ctx.save();
  ctx.fillStyle = `hsl(${hue} 62% 62%)`;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(cx - r * 0.33, cy - r * 0.1, r * 0.13, 0, Math.PI * 2);
  ctx.arc(cx + r * 0.33, cy - r * 0.1, r * 0.13, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(cx, cy + r * 0.12, r * 0.3, 0.2 * Math.PI, 0.8 * Math.PI);
  ctx.stroke();
  ctx.restore();
};

/** Golden halo (saved) drawn as a tilted ring. */
export const drawHalo = (ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number): void => {
  ctx.save();
  ctx.lineWidth = 6;
  ctx.strokeStyle = INK;
  ctx.beginPath();
  ctx.ellipse(cx, cy, w / 2, w / 7, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 3.4;
  ctx.strokeStyle = '#ffd34d';
  ctx.stroke();
  ctx.restore();
};

/** Little devil horns (conned) sitting on a line at y. */
export const drawHorns = (ctx: CanvasRenderingContext2D, cx: number, y: number, spread: number, size: number): void => {
  ctx.save();
  ctx.fillStyle = '#e2412f';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  for (const side of [-1, 1]) {
    const x = cx + side * spread;
    ctx.beginPath();
    ctx.moveTo(x - size * 0.45, y);
    ctx.quadraticCurveTo(x - side * size * 0.1, y - size * 0.7, x + side * size * 0.35, y - size * 1.05);
    ctx.quadraticCurveTo(x + side * size * 0.15, y - size * 0.4, x + size * 0.45, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
};

export type CanvasSprite = {
  sprite: Sprite;
  material: SpriteMaterial;
  texture: CanvasTexture;
  /** Logical (CSS px) size of the drawing. */
  width: number;
  height: number;
  redraw: (draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, w: number, h: number) => void;
  dispose: () => void;
};

export const createCanvasSprite = (
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  w: number,
  h: number,
): CanvasSprite => {
  const c = createCanvas(Math.ceil(w * SPRITE_DPR), Math.ceil(h * SPRITE_DPR));
  const texture = new CanvasTexture(c.canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  const material = new SpriteMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false, fog: false });
  const sprite = new Sprite(material);
  const self: CanvasSprite = {
    sprite,
    material,
    texture,
    width: w,
    height: h,
    redraw: (d, nw, nh) => {
      const cw = Math.ceil(nw * SPRITE_DPR);
      const ch = Math.ceil(nh * SPRITE_DPR);
      if (c.canvas.width !== cw || c.canvas.height !== ch) {
        c.canvas.width = cw;
        c.canvas.height = ch;
        texture.dispose();
      }
      c.ctx.setTransform(SPRITE_DPR, 0, 0, SPRITE_DPR, 0, 0);
      c.ctx.clearRect(0, 0, nw, nh);
      d(c.ctx, nw, nh);
      self.width = nw;
      self.height = nh;
      texture.needsUpdate = true;
    },
    dispose: () => {
      texture.dispose();
      material.dispose();
    },
  };
  self.redraw(draw, w, h);
  return self;
};

/** World units per CSS pixel at the given world position. */
const tmp = new Vector3();
export const unitsPerPixel = (camera: PerspectiveCamera, viewportH: number, pos: Vector3): number => {
  tmp.copy(pos).applyMatrix4(camera.matrixWorldInverse);
  const d = Math.max(0.1, -tmp.z);
  return (2 * d * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, viewportH);
};

/**
 * Round pictogram sticker (ink outline, coloured ring) showing a trap type.
 * Used for the death reveal burst and the ghost x-ray tag — no words.
 */
export const createTrapSticker = (t: TrapType, ring: string, fill: string, px: number): CanvasSprite =>
  createCanvasSprite(
    (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      const r = Math.min(w, h) / 2 - 4;
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.arc(cx + 1, cy + 3, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ring;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.stroke();
      drawTrapIcon(ctx, t, cx, cy + 1, r * 1.15);
    },
    px,
    px,
  );
