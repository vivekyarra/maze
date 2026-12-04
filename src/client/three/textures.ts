// Small procedural canvas textures. No external images, everything drawn in code.
import { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, Texture } from 'three';
import type { Grid } from '../engine/grid';
import { dirOf, makeRng } from './constants';

export type Canvas2D = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };

export const createCanvas = (w: number, h: number): Canvas2D => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return { canvas, ctx };
};

const toTexture = (canvas: HTMLCanvasElement, repeat: boolean, srgb = true): CanvasTexture => {
  const tex = new CanvasTexture(canvas);
  if (srgb) tex.colorSpace = SRGBColorSpace;
  if (repeat) {
    tex.wrapS = RepeatWrapping;
    tex.wrapT = RepeatWrapping;
  }
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
};

/** Adds per-pixel grain (tileable because it is per-pixel). */
const grain = (c: Canvas2D, amount: number, rnd: () => number): void => {
  const { canvas, ctx } = c;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() - 0.5) * amount;
    d[i] = (d[i] ?? 0) + n;
    d[i + 1] = (d[i + 1] ?? 0) + n;
    d[i + 2] = (d[i + 2] ?? 0) + n * 0.9;
  }
  ctx.putImageData(img, 0, 0);
};

/** Soft blob drawn with wrap-around so the texture tiles. */
const blob = (
  c: Canvas2D,
  x: number,
  y: number,
  r: number,
  color: string,
  wrap: boolean,
): void => {
  const { canvas, ctx } = c;
  const offs = wrap ? [-1, 0, 1] : [0];
  for (const ox of offs) {
    for (const oy of offs) {
      const cx = x + ox * canvas.width;
      const cy = y + oy * canvas.height;
      if (cx + r < 0 || cy + r < 0 || cx - r > canvas.width || cy - r > canvas.height) continue;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
  }
};

export type PbrSet = { map: CanvasTexture; normalMap: CanvasTexture; roughnessMap: CanvasTexture };

/** Builds a tangent-space normal map from a grayscale height canvas (Sobel). */
const normalFromHeight = (h: Canvas2D, strength: number, wrap: boolean): HTMLCanvasElement => {
  const { canvas } = h;
  const W = canvas.width;
  const H = canvas.height;
  const src = h.ctx.getImageData(0, 0, W, H).data;
  const out = createCanvas(W, H);
  const img = out.ctx.createImageData(W, H);
  const d = img.data;
  const at = (x: number, y: number): number => {
    const xx = wrap ? (x + W) % W : Math.min(W - 1, Math.max(0, x));
    const yy = wrap ? (y + H) % H : Math.min(H - 1, Math.max(0, y));
    return (src[(yy * W + xx) * 4] ?? 0) / 255;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const gx =
        at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy =
        at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      let nx = -gx * strength;
      let ny = gy * strength;
      let nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l;
      ny /= l;
      nz /= l;
      const i = (y * W + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * 0.5 + 0.5) * 255;
      d[i + 2] = (nz * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  out.ctx.putImageData(img, 0, 0);
  return out.canvas;
};

/** Paint the same feature into albedo + height canvases. */
type Pair = { al: Canvas2D; ht: Canvas2D };

/**
 * Tall grey cast-concrete wall panel (PBR): aggregate speckle, formwork seams & tie holes,
 * water streaks from the top, cracks, a dirty band and moss at the base.
 * 512x2048 maps onto one wall slab face (~1.3 x 5.2).
 */
export const concreteSet = (seed: number, W = 512, H = 2048, panels = 4): PbrSet => {
  const p: Pair = { al: createCanvas(W, H), ht: createCanvas(W, H) };
  const { al, ht } = p;
  const rough = createCanvas(W / 2, H / 2);
  const rnd = makeRng(seed);
  // cool grey with green-brown weathering
  const tone = al.ctx.createLinearGradient(0, 0, 0, H);
  tone.addColorStop(0, '#9c9d97');
  tone.addColorStop(0.5, '#a19f97');
  tone.addColorStop(1, '#8a8a7f');
  al.ctx.fillStyle = tone;
  al.ctx.fillRect(0, 0, W, H);
  ht.ctx.fillStyle = '#808080';
  ht.ctx.fillRect(0, 0, W, H);
  rough.ctx.fillStyle = '#d8d8d8';
  rough.ctx.fillRect(0, 0, W / 2, H / 2);
  // cloudy tone variation
  for (let i = 0; i < 40; i++) {
    const light = rnd() < 0.5;
    blob(al, rnd() * W, rnd() * H, 50 + rnd() * 140, light ? 'rgba(228,224,216,0.2)' : 'rgba(112,108,102,0.16)', true);
    blob(ht, rnd() * W, rnd() * H, 60 + rnd() * 120, light ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)', true);
  }
  // heavy vertical grime / water streaks from the top (darker + slightly smoother)
  // dark weathered crown band
  const crown = al.ctx.createLinearGradient(0, 0, 0, H * 0.25);
  crown.addColorStop(0, 'rgba(46,48,42,0.55)');
  crown.addColorStop(1, 'rgba(46,48,42,0)');
  al.ctx.fillStyle = crown;
  al.ctx.fillRect(0, 0, W, H * 0.25);
  for (let i = 0; i < 44; i++) {
    const x = rnd() * W;
    const w = 2 + rnd() * (rnd() < 0.3 ? 60 : 22);
    const len = H * (0.15 + rnd() * 0.8);
    const g = al.ctx.createLinearGradient(0, 0, 0, len);
    const a0 = 0.22 + rnd() * 0.45;
    const col = rnd() < 0.35 ? '50,64,36' : rnd() < 0.5 ? '40,40,38' : '62,60,56';
    g.addColorStop(0, `rgba(${col},${a0})`);
    g.addColorStop(0.6, `rgba(${col},${a0 * 0.5})`);
    g.addColorStop(1, `rgba(${col},0)`);
    al.ctx.fillStyle = g;
    al.ctx.fillRect(x, 0, w, len);
    const gr = rough.ctx.createLinearGradient(0, 0, 0, len / 2);
    gr.addColorStop(0, 'rgba(120,120,120,0.5)');
    gr.addColorStop(1, 'rgba(120,120,120,0)');
    rough.ctx.fillStyle = gr;
    rough.ctx.fillRect(x / 2, 0, w / 2, len / 2);
  }
  // formwork seams (grooves) + tie holes (deep pits)
  for (let k = 1; k < panels; k++) {
    const y = Math.round((k * H) / panels);
    al.ctx.fillStyle = 'rgba(70,68,64,0.45)';
    al.ctx.fillRect(0, y - 1, W, 3);
    al.ctx.fillStyle = 'rgba(255,255,255,0.15)';
    al.ctx.fillRect(0, y + 2, W, 2);
    ht.ctx.fillStyle = '#2a2a2a';
    ht.ctx.fillRect(0, y - 2, W, 5);
    for (let m = 0; m < 6; m++) blob(al, rnd() * W, y + 2, 8 + rnd() * 22, 'rgba(70,96,44,0.35)', false);
    // streak running down from each joint
    for (let m = 0; m < 4; m++) {
      const sx = rnd() * W;
      const g2 = al.ctx.createLinearGradient(0, y, 0, y + 160);
      g2.addColorStop(0, 'rgba(50,50,46,0.25)');
      g2.addColorStop(1, 'rgba(50,50,46,0)');
      al.ctx.fillStyle = g2;
      al.ctx.fillRect(sx, y + 2, 4 + rnd() * 14, 160);
    }
  }
  // vertical seam at panel edges
  for (const x of [1, W - 3]) {
    al.ctx.fillStyle = 'rgba(70,68,64,0.35)';
    al.ctx.fillRect(x, 0, 2, H);
    ht.ctx.fillStyle = '#3a3a3a';
    ht.ctx.fillRect(x, 0, 3, H);
  }
  for (let k = 0; k < panels; k++) {
    const y = ((k + 0.5) * H) / panels;
    for (const x of [W * 0.18, W * 0.82]) {
      al.ctx.fillStyle = 'rgba(58,55,50,0.75)';
      al.ctx.beginPath();
      al.ctx.arc(x, y, 6, 0, Math.PI * 2);
      al.ctx.fill();
      const hg = ht.ctx.createRadialGradient(x, y, 0, x, y, 9);
      hg.addColorStop(0, '#000');
      hg.addColorStop(0.65, '#202020');
      hg.addColorStop(1, 'rgba(128,128,128,0)');
      ht.ctx.fillStyle = hg;
      ht.ctx.beginPath();
      ht.ctx.arc(x, y, 9, 0, Math.PI * 2);
      ht.ctx.fill();
      // rust tear below the tie
      const rg = al.ctx.createLinearGradient(0, y, 0, y + 70);
      rg.addColorStop(0, 'rgba(120,80,50,0.25)');
      rg.addColorStop(1, 'rgba(120,80,50,0)');
      al.ctx.fillStyle = rg;
      al.ctx.fillRect(x - 3, y + 4, 6, 70);
    }
  }
  // aggregate: small pores (pits) and pebbles
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const r = rnd() < 0.85 ? 0.6 + rnd() * 1.2 : 1.6 + rnd() * 1.8;
    const pit = rnd() < 0.6;
    al.ctx.fillStyle = pit ? 'rgba(70,66,60,0.55)' : rnd() < 0.5 ? 'rgba(205,200,192,0.6)' : 'rgba(140,134,126,0.5)';
    al.ctx.beginPath();
    al.ctx.arc(x, y, r, 0, Math.PI * 2);
    al.ctx.fill();
    ht.ctx.fillStyle = pit ? 'rgba(0,0,0,0.7)' : 'rgba(255,255,255,0.35)';
    ht.ctx.beginPath();
    ht.ctx.arc(x, y, r, 0, Math.PI * 2);
    ht.ctx.fill();
  }
  // cracks
  const cracks = 1 + Math.floor(rnd() * 3);
  for (let i = 0; i < cracks; i++) {
    let x = rnd() * W;
    let y = H * (0.1 + rnd() * 0.65);
    let a = Math.PI / 2 + (rnd() - 0.5) * 1.2;
    const pts: [number, number][] = [[x, y]];
    const n = 10 + Math.floor(rnd() * 14);
    for (let k = 0; k < n; k++) {
      a += (rnd() - 0.5) * 0.9;
      const step = 8 + rnd() * 14;
      x += Math.cos(a) * step;
      y += Math.sin(a) * step;
      pts.push([x, y]);
    }
    const stroke = (c: Canvas2D, color: string, width: number, dx: number, dy: number): void => {
      c.ctx.strokeStyle = color;
      c.ctx.lineWidth = width;
      c.ctx.lineJoin = 'round';
      c.ctx.beginPath();
      pts.forEach(([px, py], j) => (j === 0 ? c.ctx.moveTo(px + dx, py + dy) : c.ctx.lineTo(px + dx, py + dy)));
      c.ctx.stroke();
    };
    stroke(al, 'rgba(255,255,255,0.18)', 2.4, 1, 1.5);
    stroke(al, 'rgba(48,45,42,0.75)', 1.6, 0, 0);
    stroke(ht, '#101010', 2.2, 0, 0);
  }
  // dirty base band + moss
  const base = al.ctx.createLinearGradient(0, H * 0.82, 0, H);
  base.addColorStop(0, 'rgba(70,74,52,0)');
  base.addColorStop(0.6, 'rgba(70,74,52,0.25)');
  base.addColorStop(1, 'rgba(48,52,36,0.6)');
  al.ctx.fillStyle = base;
  al.ctx.fillRect(0, H * 0.82, W, H * 0.18);
  for (let i = 0; i < 30; i++) {
    const x = rnd() * W;
    const y = H - rnd() * 110;
    const r = 14 + rnd() * 50;
    blob(al, x, y, r, 'rgba(64,96,40,0.42)', false);
    blob(ht, x, y, r * 0.8, 'rgba(255,255,255,0.12)', false);
  }
  // splash dots near the bottom
  for (let i = 0; i < 160; i++) {
    al.ctx.fillStyle = 'rgba(120,98,70,0.35)';
    al.ctx.beginPath();
    al.ctx.arc(rnd() * W, H - Math.pow(rnd(), 2) * 120, 0.8 + rnd() * 1.6, 0, Math.PI * 2);
    al.ctx.fill();
  }
  // crisp top arris
  al.ctx.fillStyle = 'rgba(255,255,255,0.22)';
  al.ctx.fillRect(0, 0, W, 4);
  grain(al, 16, rnd);
  grain(ht, 26, rnd);
  const map = toTexture(al.canvas, false);
  const normalMap = toTexture(normalFromHeight(ht, 2.4, false), false, false);
  const roughnessMap = toTexture(rough.canvas, false, false);
  return { map, normalMap, roughnessMap };
};

/** Slightly darker pillar concrete. */
export const postTexture = (): CanvasTexture => {
  const c = createCanvas(64, 256);
  const { ctx } = c;
  const rnd = makeRng(77);
  ctx.fillStyle = '#a6a29b';
  ctx.fillRect(0, 0, 64, 256);
  for (let i = 0; i < 10; i++) blob(c, rnd() * 64, rnd() * 256, 20 + rnd() * 30, 'rgba(130,126,120,0.18)', false);
  const base = ctx.createLinearGradient(0, 190, 0, 256);
  base.addColorStop(0, 'rgba(90,80,60,0)');
  base.addColorStop(1, 'rgba(70,60,44,0.5)');
  ctx.fillStyle = base;
  ctx.fillRect(0, 190, 64, 66);
  ctx.fillStyle = 'rgba(255,255,255,0.3)';
  ctx.fillRect(0, 0, 64, 4);
  grain(c, 16, rnd);
  return toTexture(c.canvas, false);
};

/** Lush turf ground (PBR, tileable): mottled greens, blade strokes, a few dirt specks. */
export const grassSet = (): PbrSet => {
  const S = 512;
  const al = createCanvas(S, S);
  const ht = createCanvas(S, S);
  const rnd = makeRng(4242);
  al.ctx.fillStyle = '#4f7a2e';
  al.ctx.fillRect(0, 0, S, S);
  ht.ctx.fillStyle = '#808080';
  ht.ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 40; i++) {
    const t = rnd();
    blob(al, rnd() * S, rnd() * S, 40 + rnd() * 120, t < 0.4 ? 'rgba(120,160,70,0.3)' : t < 0.8 ? 'rgba(40,70,24,0.3)' : 'rgba(110,96,50,0.2)', true);
  }
  // blades
  for (let i = 0; i < 9000; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const len = 3 + rnd() * 7;
    const a = -Math.PI / 2 + (rnd() - 0.5) * 1.4;
    const t = rnd();
    al.ctx.strokeStyle = t < 0.4 ? 'rgba(140,180,80,0.55)' : t < 0.8 ? 'rgba(52,90,30,0.55)' : 'rgba(170,190,100,0.5)';
    al.ctx.lineWidth = 1 + rnd() * 0.8;
    al.ctx.beginPath();
    al.ctx.moveTo(x, y);
    al.ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    al.ctx.stroke();
    ht.ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ht.ctx.lineWidth = 1.2;
    ht.ctx.beginPath();
    ht.ctx.moveTo(x, y);
    ht.ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ht.ctx.stroke();
  }
  for (let i = 0; i < 60; i++) {
    al.ctx.fillStyle = 'rgba(96,76,46,0.45)';
    al.ctx.beginPath();
    al.ctx.arc(rnd() * S, rnd() * S, 1 + rnd() * 2.5, 0, Math.PI * 2);
    al.ctx.fill();
  }
  grain(al, 10, rnd);
  const map = toTexture(al.canvas, true);
  const normalMap = toTexture(normalFromHeight(ht, 1.4, true), true, false);
  const r = createCanvas(4, 4);
  r.ctx.fillStyle = '#e8e8e8';
  r.ctx.fillRect(0, 0, 4, 4);
  const roughnessMap = toTexture(r.canvas, true, false);
  return { map, normalMap, roughnessMap };
};

/** A single ivy leaf drawn at (x, y). */
const ivyLeaf = (ctx: CanvasRenderingContext2D, x: number, y: number, s: number, rot: number, col: string): void => {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(s, s);
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.quadraticCurveTo(5, -7, 9, -8);
  ctx.quadraticCurveTo(7, -2, 10, 2);
  ctx.quadraticCurveTo(4, 3, 0, 10);
  ctx.quadraticCurveTo(-4, 3, -10, 2);
  ctx.quadraticCurveTo(-7, -2, -9, -8);
  ctx.quadraticCurveTo(-5, -7, 0, -10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(200,230,160,0.35)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.lineTo(0, 8);
  ctx.stroke();
  ctx.restore();
};

/** Ivy curtain card (alpha): dense at the top, ragged strands thinning out at the bottom. */
export const ivyTexture = (): CanvasTexture => {
  const W = 256;
  const H = 512;
  const { canvas, ctx } = createCanvas(W, H);
  const rnd = makeRng(808);
  const greens = ['#24461c', '#2f5a22', '#3b6b2a', '#1d3a17', '#4a7a32'];
  const strands = 9;
  for (let k = 0; k < strands; k++) {
    const x0 = (k + 0.5) * (W / strands) + (rnd() - 0.5) * 16;
    const len = H * (0.35 + rnd() * 0.62);
    ctx.strokeStyle = 'rgba(70,52,30,0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, 0);
    let x = x0;
    for (let y = 0; y < len; y += 12) {
      x += (rnd() - 0.5) * 6;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
    let lx = x0;
    for (let y = 0; y < len; y += 5 + rnd() * 5) {
      lx += (rnd() - 0.5) * 4;
      const spread = 26 * (1 - (y / len) * 0.6);
      ivyLeaf(ctx, lx + (rnd() - 0.5) * spread, y, 0.9 + rnd() * 0.7, (rnd() - 0.5) * 1.6, greens[Math.floor(rnd() * greens.length)] ?? '#2f5a22');
    }
  }
  // dense mat at the very top
  for (let i = 0; i < 160; i++) {
    ivyLeaf(ctx, rnd() * W, rnd() * 50, 1 + rnd() * 0.6, rnd() * 6, greens[Math.floor(rnd() * greens.length)] ?? '#2f5a22');
  }
  const t = toTexture(canvas, false);
  return t;
};

/**
 * Maze-wide ambient-occlusion map for the floor: darkens sand where it meets
 * walls and in corners. Used as aoMap with repeat 1 (covers the whole floor).
 */
export const floorAoTexture = (grid: Grid): CanvasTexture => {
  const P = 32;
  const n = grid.size;
  const c = createCanvas(n * P, n * P);
  const { ctx } = c;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, n * P, n * P);
  const edge = 9;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const ox = x * P;
      const oy = y * P;
      for (let d = 0; d < 4; d++) {
        if (grid.open(x, y, dirOf(d))) continue;
        let g: CanvasGradient;
        if (d === 0) g = ctx.createLinearGradient(0, oy, 0, oy + edge);
        else if (d === 2) g = ctx.createLinearGradient(0, oy + P, 0, oy + P - edge);
        else if (d === 3) g = ctx.createLinearGradient(ox, 0, ox + edge, 0);
        else g = ctx.createLinearGradient(ox + P, 0, ox + P - edge, 0);
        g.addColorStop(0, 'rgba(0,0,0,0.55)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(ox, oy, P, P);
      }
      // posts in every corner
      for (const [cx, cy] of [
        [ox, oy],
        [ox + P, oy],
        [ox, oy + P],
        [ox + P, oy + P],
      ] as const) {
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, edge * 1.1);
        g.addColorStop(0, 'rgba(0,0,0,0.35)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - edge * 1.2, cy - edge * 1.2, edge * 2.4, edge * 2.4);
      }
    }
  }
  const tex = toTexture(c.canvas, false, false);
  return tex;
};

/** Generic radial gradient texture (for blob shadows, glows, pits). */
export const radialTexture = (stops: readonly (readonly [number, string])[], size = 128): CanvasTexture => {
  const c = createCanvas(size, size);
  const g = c.ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  c.ctx.fillStyle = g;
  c.ctx.fillRect(0, 0, size, size);
  return toTexture(c.canvas, false);
};

export const disposeTexture = (t: Texture | null): void => {
  if (t) t.dispose();
};
