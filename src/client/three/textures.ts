// Small procedural canvas textures. No external images, everything drawn in code.
import { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, Texture } from 'three';
import type { Grid } from '../engine/grid';
import { dirOf, makeRng } from './constants';

export type Canvas2D = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };

/** `readback`: the pixels will be read with getImageData (keeps the canvas on the CPU: no GPU stalls). */
export const createCanvas = (w: number, h: number, readback = false): Canvas2D => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', readback ? { willReadFrequently: true } : undefined);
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

let noiseTile: HTMLCanvasElement | null = null;
/** One shared 256x256 tile of grey per-pixel noise (mid-grey = neutral). */
const noise = (): HTMLCanvasElement => {
  if (noiseTile) return noiseTile;
  const S = 256;
  const { canvas, ctx } = createCanvas(S, S);
  const img = ctx.createImageData(S, S);
  const d = new Uint32Array(img.data.buffer);
  const rnd = makeRng(90210);
  for (let i = 0; i < d.length; i++) {
    const v = Math.floor(rnd() * 256);
    d[i] = 0xff000000 | (v << 16) | (v << 8) | v;
  }
  ctx.putImageData(img, 0, 0);
  noiseTile = canvas;
  return canvas;
};

/**
 * Adds per-pixel grain by compositing the shared noise tile in overlay mode (native, ~50x faster
 * than a getImageData loop; `amount` is roughly the +/- range in 8-bit levels).
 */
const grain = (c: Canvas2D, amount: number, rnd: () => number): void => {
  const { canvas, ctx } = c;
  const pat = ctx.createPattern(noise(), 'repeat');
  if (!pat) return;
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = Math.min(1, amount / 44);
  ctx.translate(-Math.floor(rnd() * 256), -Math.floor(rnd() * 256));
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, canvas.width + 256, canvas.height + 256);
  ctx.restore();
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

// The big maze-independent textures are generated once per page and shared: `prewarmTextures()` can
// build them while the network request for today's maze is still in flight.
const shared = new Map<string, PbrSet | CanvasTexture>();
const markShared = (t: Texture): void => {
  t.userData['shared'] = true;
};
/** True for cached textures that outlive a maze (never dispose these with the maze). */
export const isSharedTexture = (t: Texture): boolean => t.userData['shared'] === true;
const sharedSet = (key: string, make: () => PbrSet): PbrSet => {
  const hit = shared.get(key);
  if (hit && !(hit instanceof Texture)) return hit;
  const set = make();
  for (const t of [set.map, set.normalMap, set.roughnessMap]) markShared(t);
  shared.set(key, set);
  return set;
};
const sharedTex = (key: string, make: () => CanvasTexture): CanvasTexture => {
  const hit = shared.get(key);
  if (hit instanceof CanvasTexture) return hit;
  const t = make();
  markShared(t);
  shared.set(key, t);
  return t;
};

/**
 * Builds a tangent-space normal map from a grayscale height canvas (Sobel), optionally at 1/`down`
 * resolution (normal detail survives halving; the map is the single most expensive thing we generate).
 */
const normalFromHeight = (h: Canvas2D, strength: number, wrap: boolean, down = 1): HTMLCanvasElement => {
  const W = Math.max(1, Math.floor(h.canvas.width / down));
  const H = Math.max(1, Math.floor(h.canvas.height / down));
  let srcCtx = h.ctx;
  if (down > 1) {
    const small = createCanvas(W, H, true);
    small.ctx.drawImage(h.canvas, 0, 0, W, H);
    srcCtx = small.ctx;
  }
  const src = srcCtx.getImageData(0, 0, W, H).data;
  const hgt = new Float32Array(W * H);
  for (let i = 0; i < hgt.length; i++) hgt[i] = (src[i * 4] ?? 0) / 255;
  const out = createCanvas(W, H);
  const img = out.ctx.createImageData(W, H);
  const d = new Uint32Array(img.data.buffer);
  const k = strength * down;
  for (let y = 0; y < H; y++) {
    const yu = (y > 0 ? y - 1 : wrap ? H - 1 : 0) * W;
    const yd = (y < H - 1 ? y + 1 : wrap ? 0 : H - 1) * W;
    const yc = y * W;
    for (let x = 0; x < W; x++) {
      const xl = x > 0 ? x - 1 : wrap ? W - 1 : 0;
      const xr = x < W - 1 ? x + 1 : wrap ? 0 : W - 1;
      const tl = hgt[yu + xl] ?? 0;
      const tr = hgt[yu + xr] ?? 0;
      const bl = hgt[yd + xl] ?? 0;
      const br = hgt[yd + xr] ?? 0;
      const gx = tr + 2 * (hgt[yc + xr] ?? 0) + br - tl - 2 * (hgt[yc + xl] ?? 0) - bl;
      const gy = bl + 2 * (hgt[yd + x] ?? 0) + br - tl - 2 * (hgt[yu + x] ?? 0) - tr;
      const nx = -gx * k;
      const ny = gy * k;
      const inv = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
      d[yc + x] = 0xff000000 | (Math.round(127.5 + inv) << 16) | (Math.round(127.5 + ny * inv) << 8) | Math.round(127.5 + nx * inv);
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
export const concreteSet = (seed: number, W = 512, H = 2048, panels = 4): PbrSet =>
  sharedSet(`concrete:${seed}:${W}:${H}:${panels}`, () => makeConcreteSet(seed, W, H, panels));

const makeConcreteSet = (seed: number, W: number, H: number, panels: number): PbrSet => {
  const p: Pair = { al: createCanvas(W, H), ht: createCanvas(W, H, true) };
  const { al, ht } = p;
  const rough = createCanvas(W / 2, H / 2);
  const rnd = makeRng(seed);
  // cool grey with green-brown weathering
  const tone = al.ctx.createLinearGradient(0, 0, 0, H);
  tone.addColorStop(0, '#b2b1a9');
  tone.addColorStop(0.5, '#bab7ae');
  tone.addColorStop(1, '#a5a397');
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
  crown.addColorStop(0, 'rgba(46,48,42,0.4)');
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
  const normalMap = toTexture(normalFromHeight(ht, 2.4, false, 2), false, false);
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
export const grassSet = (): PbrSet => sharedSet('grass', makeGrassSet);

const makeGrassSet = (): PbrSet => {
  const S = 512;
  const al = createCanvas(S, S);
  const ht = createCanvas(S, S, true);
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
  const normalMap = toTexture(normalFromHeight(ht, 1.4, true, 2), true, false);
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
export const ivyTexture = (): CanvasTexture => sharedTex('ivy', makeIvyTexture);

const makeIvyTexture = (): CanvasTexture => {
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

/** Earth strata for the inside of a pit shaft (wraps horizontally): turf lip, topsoil, stones, darkness. */
export const pitWallTexture = (): CanvasTexture => {
  const W = 512;
  const H = 256;
  const c = createCanvas(W, H, true);
  const { ctx } = c;
  const rnd = makeRng(611);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  // the shaft swallows the light fast: only the first hand-widths of soil are readable
  g.addColorStop(0, '#5e4127');
  g.addColorStop(0.05, '#4d3420');
  g.addColorStop(0.13, '#2e1e12');
  g.addColorStop(0.24, '#120b07');
  g.addColorStop(0.36, '#030201');
  g.addColorStop(0.45, '#000000');
  g.addColorStop(1, '#000000');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // wavy strata
  for (let k = 0; k < 6; k++) {
    const y0 = 8 + k * 9 + rnd() * 5;
    const fade = 1 - k / 6;
    ctx.strokeStyle = k % 2 ? `rgba(14,9,6,${0.4 * fade})` : `rgba(140,104,70,${0.14 * fade})`;
    ctx.lineWidth = 1.5 + rnd() * 3;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 16) {
      const y = y0 + Math.sin((x / W) * Math.PI * 2 * (2 + (k % 3)) + k) * 4;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // embedded stones with a shadow underneath
  for (let i = 0; i < 70; i++) {
    const x = rnd() * W;
    const y = 8 + Math.pow(rnd(), 1.5) * H * 0.3;
    const r = 2.5 + rnd() * 6;
    const fade = Math.max(0, 1 - y / (H * 0.3)) ** 1.5;
    ctx.fillStyle = `rgba(0,0,0,${0.45 * fade})`;
    ctx.beginPath();
    ctx.ellipse(x, y + r * 0.45, r * 1.1, r * 0.6, 0, 0, Math.PI * 2);
    ctx.fill();
    const v = 110 + rnd() * 60;
    ctx.fillStyle = `rgba(${v},${v * 0.92},${v * 0.8},${0.9 * fade})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.62, rnd() * 0.6 - 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  // pale roots dangling from the turf
  for (let i = 0; i < 46; i++) {
    let x = rnd() * W;
    let y = 0;
    ctx.strokeStyle = `rgba(${150 + rnd() * 40},${120 + rnd() * 30},84,${0.25 + rnd() * 0.3})`;
    ctx.lineWidth = 1 + rnd() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const n = 3 + Math.floor(rnd() * 6);
    for (let k = 0; k < n; k++) {
      x += (rnd() - 0.5) * 9;
      y += 3 + rnd() * 5;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // dark turf lip + grass overhang at the very top
  const lip = ctx.createLinearGradient(0, 0, 0, 12);
  lip.addColorStop(0, 'rgba(46,70,26,0.95)');
  lip.addColorStop(1, 'rgba(40,30,18,0)');
  ctx.fillStyle = lip;
  ctx.fillRect(0, 0, W, 12);
  // the sunward side of the shaft is in shadow, the far side catches light
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    const depth = y / H;
    for (let x = 0; x < W; x++) {
      const k = 0.62 + 0.38 * Math.cos((x / W) * Math.PI * 2) * (1 - depth);
      const i = (y * W + x) * 4;
      const n = (rnd() - 0.5) * 14 * (1 - depth);
      d[i] = ((d[i] ?? 0) + n) * k;
      d[i + 1] = ((d[i + 1] ?? 0) + n) * k;
      d[i + 2] = ((d[i + 2] ?? 0) + n) * k;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = toTexture(c.canvas, false);
  t.wrapS = RepeatWrapping;
  return t;
};

/** Ragged ring of bare, crumbling soil around a pit mouth. `inner`/`outer` are fractions of the half-size. */
export const pitLipTexture = (inner: number, outer: number): CanvasTexture => {
  const S = 256;
  const c = createCanvas(S, S);
  const { ctx } = c;
  const rnd = makeRng(733);
  const h = S / 2;
  const N = 96;
  const ring = (r0: (a: number) => number, r1: (a: number) => number, fill: string): void => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const r = r1(a) * h;
      if (i === 0) ctx.moveTo(h + Math.cos(a) * r, h + Math.sin(a) * r);
      else ctx.lineTo(h + Math.cos(a) * r, h + Math.sin(a) * r);
    }
    for (let i = N; i >= 0; i--) {
      const a = (i / N) * Math.PI * 2;
      const r = r0(a) * h;
      ctx.lineTo(h + Math.cos(a) * r, h + Math.sin(a) * r);
    }
    ctx.fill();
  };
  const ph = [rnd() * 6, rnd() * 6, rnd() * 6];
  const wob = (a: number, amp: number): number =>
    (Math.sin(a * 5 + (ph[0] ?? 0)) * 0.5 + Math.sin(a * 11 + (ph[1] ?? 0)) * 0.3 + Math.sin(a * 23 + (ph[2] ?? 0)) * 0.2) * amp;
  const span = outer - inner;
  ring((a) => inner - 0.02 + wob(a + 1, 0.012), (a) => outer + wob(a, span * 0.22), 'rgba(70,54,36,0.5)');
  ring((a) => inner - 0.02 + wob(a + 1, 0.012), (a) => inner + span * 0.62 + wob(a + 2, span * 0.2), 'rgba(58,42,27,0.92)');
  ring((a) => inner - 0.02 + wob(a + 1, 0.012), (a) => inner + span * 0.22 + wob(a + 3, span * 0.1), 'rgba(34,23,14,1)');
  // crumbs & pebbles
  for (let i = 0; i < 90; i++) {
    const a = rnd() * Math.PI * 2;
    const r = (inner + rnd() * span * 0.85) * h;
    const v = 90 + rnd() * 90;
    ctx.fillStyle = `rgba(${v},${v * 0.86},${v * 0.7},0.85)`;
    ctx.beginPath();
    ctx.ellipse(h + Math.cos(a) * r, h + Math.sin(a) * r, 1 + rnd() * 2.6, 0.8 + rnd() * 1.8, rnd() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  return toTexture(c.canvas, false);
};

/** The wall slab variants every maze uses (kept in one place so prewarming builds exactly these). */
export const wallSets = (): PbrSet[] => [concreteSet(1000, 512, 1024, 3), concreteSet(2017, 512, 1024, 3)];

let warm = false;
/** Generate the heavy shared textures ahead of the first maze load (idempotent, safe to skip). */
export const prewarmTextures = (): void => {
  if (warm) return;
  warm = true;
  try {
    wallSets();
    grassSet();
    ivyTexture();
  } catch {
    warm = false; // no 2D canvas yet: the engine reports the real error when it starts
  }
};
