// The escape pay-off drawn behind the result card's content: a flash of light, two confetti cannons firing in
// from the lower corners, paper streamers, a second shower from above and glints around the emblem.
// One 2D canvas, typed arrays, no allocation per frame; it removes itself when the last piece lands.
// Pictures only: no text is ever drawn here.

const PAPER = ['#FFD23F', '#F58A1F', '#A9D8F5', '#7CC68D', '#FFF6E3', '#FF4D5E', '#C9A7FF'];
const INK = 'rgba(42,30,20,0.85)';
const TAU = Math.PI * 2;
/** Seconds: cannons at 0, shower at SHOWER_AT, everything gone by END. */
const SHOWER_AT = 0.45;
const END = 4.2;

// piece kinds
const RECT = 0;
const DISC = 1;
const RIBBON = 2;

const reducedMotion = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

/** Fewer pieces on small / slow devices (the 3D scene is still on screen underneath). */
const budget = (): number => {
  const cores = navigator.hardwareConcurrency || 4;
  return cores <= 4 ? 70 : cores < 8 ? 110 : 150;
};

const star = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void => {
  const q = r * 0.16;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + q, y - q, x + r, y);
  ctx.quadraticCurveTo(x + q, y + q, x, y + r);
  ctx.quadraticCurveTo(x - q, y + q, x - r, y);
  ctx.quadraticCurveTo(x - q, y - q, x, y - r);
  ctx.fill();
};

/** Start the celebration inside `host` (a positioned, full-bleed layer). Safe to call more than once. */
export const celebrate = (host: HTMLElement): void => {
  if (reducedMotion()) return;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.className = 'celebrate';
  // behind the card's content (Pebble, the time, hearts, the tray) and above the layer's own backdrop:
  // the paper falls around the numbers, never across them
  host.style.isolation = 'isolate';
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:-1';
  host.prepend(canvas);

  const N = budget();
  const GLINTS = 14;
  const px = new Float32Array(N);
  const py = new Float32Array(N);
  const vx = new Float32Array(N);
  const vy = new Float32Array(N);
  const rot = new Float32Array(N);
  const spin = new Float32Array(N);
  const flip = new Float32Array(N);
  const flipV = new Float32Array(N);
  const size = new Float32Array(N);
  const born = new Float32Array(N);
  const kind = new Uint8Array(N);
  const tint = new Uint8Array(N);
  const gx = new Float32Array(GLINTS);
  const gy = new Float32Array(GLINTS);
  const gt = new Float32Array(GLINTS);
  const gs = new Float32Array(GLINTS);

  let w = 0;
  let h = 0;
  let dpr = 1;
  const fit = (): void => {
    const r = host.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = Math.max(1, r.width);
    h = Math.max(1, r.height);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  };
  fit();
  /** Everything scales with the shorter side so phones and wide desktop cards feel the same. */
  const u = Math.min(w, h) / 390;

  const cannons = Math.round(N * 0.68);
  for (let i = 0; i < N; i++) {
    const k = Math.random();
    kind[i] = k < 0.14 ? RIBBON : k < 0.34 ? DISC : RECT;
    tint[i] = Math.floor(Math.random() * PAPER.length);
    size[i] = (kind[i] === RIBBON ? 18 + Math.random() * 14 : 9 + Math.random() * 8) * u;
    rot[i] = Math.random() * TAU;
    spin[i] = (Math.random() - 0.5) * 9;
    flip[i] = Math.random() * TAU;
    flipV[i] = 5 + Math.random() * 9;
    if (i < cannons) {
      // two cannons in the lower corners, aimed up and across the card
      const left = i % 2 === 0;
      const ang = (left ? -1 : 1) * (0.25 + Math.random() * 0.75);
      const sp = h * (1.0 + Math.random() * 1.25);
      px[i] = left ? -8 : w + 8;
      py[i] = h * (0.6 + Math.random() * 0.06);
      vx[i] = Math.sin(ang) * sp * -1 * (w / h) * 1.5;
      vy[i] = -Math.cos(ang) * sp;
      born[i] = Math.random() * 0.12;
    } else {
      // slower shower from above, a beat later
      px[i] = Math.random() * w;
      py[i] = -20 - Math.random() * h * 0.25;
      vx[i] = (Math.random() - 0.5) * 60 * u;
      vy[i] = (60 + Math.random() * 120) * u;
      born[i] = SHOWER_AT + Math.random() * 0.9;
    }
  }
  for (let i = 0; i < GLINTS; i++) {
    const a = Math.random() * TAU;
    const r = (0.16 + Math.random() * 0.3) * Math.min(w, h);
    gx[i] = w * 0.5 + Math.cos(a) * r * 1.15;
    gy[i] = h * 0.27 + Math.sin(a) * r * 0.8;
    gt[i] = 0.1 + Math.random() * 1.9;
    gs[i] = (6 + Math.random() * 12) * u;
  }

  let t = 0;
  let last = 0;
  let raf = 0;
  const stop = (): void => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    canvas.remove();
  };

  const frame = (now: number): void => {
    raf = 0;
    if (!canvas.isConnected) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    t += dt;
    if (t > END) {
      stop();
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // a burst of light behind everything, gone in half a second
    if (t < 0.6) {
      const k = 1 - t / 0.6;
      const g = ctx.createRadialGradient(w * 0.5, h * 0.27, 0, w * 0.5, h * 0.27, Math.max(w, h) * (0.35 + 0.5 * (1 - k)));
      g.addColorStop(0, `rgba(255,252,230,${0.95 * k})`);
      g.addColorStop(0.5, `rgba(255,232,150,${0.45 * k})`);
      g.addColorStop(1, 'rgba(255,232,150,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    // glints twinkling around Pebble and the emblem
    ctx.fillStyle = '#FFFDF0';
    ctx.shadowColor = 'rgba(255,214,90,0.9)';
    ctx.shadowBlur = 8 * u;
    for (let i = 0; i < GLINTS; i++) {
      const a = (t - (gt[i] ?? 0)) / 0.55;
      if (a <= 0 || a >= 1) continue;
      const s = Math.sin(a * Math.PI);
      ctx.globalAlpha = s;
      star(ctx, gx[i] ?? 0, gy[i] ?? 0, (gs[i] ?? 0) * (0.4 + 0.6 * s));
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;

    // paper
    const gravity = 900 * u;
    const fadeFrom = END - 0.7;
    const fade = t > fadeFrom ? 1 - (t - fadeFrom) / 0.7 : 1;
    ctx.lineWidth = 1.4 * u;
    ctx.strokeStyle = INK;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (let i = 0; i < N; i++) {
      if (t < (born[i] ?? 0)) continue;
      let y = py[i] ?? 0;
      if (y > h + 40) continue;
      // air: strong drag while flying fast, then a slow fluttering fall
      const f = flip[i] ?? 0;
      const drag = Math.exp(-dt * (kind[i] === RIBBON ? 2.6 : 2.0));
      let velX = (vx[i] ?? 0) * drag + Math.cos(f * 0.5) * 34 * u * dt;
      let velY = (vy[i] ?? 0) * drag + gravity * dt * (0.34 + 0.12 * Math.sin(f));
      const x = (px[i] ?? 0) + velX * dt;
      y += velY * dt;
      if (velY > 260 * u) velY = 260 * u;
      if (velX > 900 * u) velX = 900 * u;
      px[i] = x;
      py[i] = y;
      vx[i] = velX;
      vy[i] = velY;
      rot[i] = (rot[i] ?? 0) + (spin[i] ?? 0) * dt;
      flip[i] = f + (flipV[i] ?? 0) * dt;
      const s = size[i] ?? 8;
      const face = Math.cos(f);
      ctx.globalAlpha = fade;
      ctx.fillStyle = PAPER[tint[i] ?? 0] ?? '#FFD23F';
      if (kind[i] === RIBBON) {
        // a streamer: a wavy strip trailing along its velocity
        const sp = Math.hypot(velX, velY) || 1;
        const dx = -velX / sp;
        const dy = -velY / sp;
        ctx.beginPath();
        for (let k = 0; k <= 6; k++) {
          const d = (k / 6) * s * 2.2;
          const wob = Math.sin(f * 1.4 + k * 1.1) * s * 0.22 * (k / 6);
          const sx = x + dx * d - dy * wob;
          const sy = y + dy * d + dx * wob;
          if (k === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.lineWidth = 6.6 * u;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.lineWidth = 4.2 * u;
        ctx.strokeStyle = PAPER[tint[i] ?? 0] ?? '#FFD23F';
        ctx.stroke();
        ctx.lineWidth = 1.4 * u;
        ctx.strokeStyle = INK;
        continue;
      }
      const c = Math.cos(rot[i] ?? 0);
      const sn = Math.sin(rot[i] ?? 0);
      // tumbling: the piece is squashed across one axis as it flips
      const sq = 0.18 + 0.82 * Math.abs(face);
      ctx.setTransform(dpr * c, dpr * sn, -dpr * sn * sq, dpr * c * sq, dpr * x, dpr * y);
      ctx.beginPath();
      if (kind[i] === DISC) ctx.arc(0, 0, s * 0.42, 0, TAU);
      else ctx.rect(-s * 0.5, -s * 0.34, s, s * 0.68);
      ctx.fill();
      if (face < 0) {
        // the back of the paper is in shade
        ctx.fillStyle = 'rgba(42,30,20,0.22)';
        ctx.fill();
      }
      ctx.stroke();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame((now) => {
    // this layer replaces the simple CSS confetti of the result card
    host.querySelector(':scope > .confetti')?.remove();
    frame(now);
  });
};
