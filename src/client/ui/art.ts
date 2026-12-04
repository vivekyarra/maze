// The feed-card hero: Pebble on lush grass before a monumental, weathered, ivy-hung concrete maze gate.
// Pure SVG, themeable (light/dark) through CSS variables. Layered gradients + grain for a painterly-crisp look.
import { pebbleSvg, type Mood } from './pebble';

const rng = (seed: number) => (): number => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

/** Formwork seams + tie holes of cast concrete. */
const seams = (y0: number, y1: number, x0: number, x1: number): string => {
  let d = '';
  let holes = '';
  let row = 0;
  for (let y = y0; y < y1; y += 27, row++) {
    d += `M${x0} ${y}H${x1}`;
    const off = row % 2 ? 0 : 29;
    for (let x = x0 + off; x < x1; x += 58) {
      d += `M${x} ${y}v27`;
      holes += `<circle cx="${x + 9}" cy="${y + 8}" r="1.300"/><circle cx="${x + 49}" cy="${y + 8}" r="1.300"/>`;
    }
  }
  return `<path d="${d}" stroke="var(--seam)" stroke-width="1.400" fill="none"/><g fill="var(--seam)">${holes}</g>`;
};

/** A hanging ivy strand: a wobbly vine with overlapping leaves in three greens. */
const ivy = (x: number, y: number, len: number, seed: number, spread = 7): string => {
  const r = rng(seed);
  let out = '';
  let vine = `M${x} ${y}`;
  let cx = x;
  const n = Math.max(3, Math.round(len / 5.500));
  for (let i = 0; i < n; i++) {
    const cy = y + (i / n) * len;
    cx += (r() - 0.5) * 5;
    vine += `L${cx.toFixed(1)} ${cy.toFixed(1)}`;
    const k = i / n;
    const lx = cx + (r() - 0.5) * spread * 2 * (1 - k * 0.5);
    const s = (1.15 - k * 0.5) * (0.8 + r() * 0.5);
    const tone = r() < 0.3 ? 'var(--ivy-c)' : r() < 0.6 ? 'var(--ivy-b)' : 'var(--ivy-a)';
    out += `<use href="#lf" fill="${tone}" transform="translate(${lx.toFixed(1)} ${cy.toFixed(1)}) rotate(${Math.round(r() * 360)}) scale(${s.toFixed(2)})"/>`;
  }
  return `<path d="${vine}" stroke="var(--ivy-a)" stroke-width="1.200" fill="none"/>${out}`;
};

const curtain = (x0: number, x1: number, y: number, seed: number, min: number, max: number): string => {
  const r = rng(seed);
  let out = '';
  for (let x = x0; x < x1; x += 5 + r() * 5) out += ivy(x, y - 3, min + r() * (max - min), Math.floor(r() * 1e6));
  return out;
};

const blades = (x: number, y: number, s: number, c: string): string =>
  `<path transform="translate(${x} ${y}) scale(${s})" d="M0 0q-2-9-7-13q6 3 8 9q0-10 4-15q-1 9 1 16q3-7 9-9q-5 5-6 12z" fill="${c}"/>`;

const meadow = (seed: number): string => {
  const r = rng(seed);
  let out = '';
  for (let i = 0; i < 46; i++) {
    const y = 214 + r() * r() * 84;
    const x = -160 + r() * 680;
    if (x > 150 && x < 210 && y < 250) continue;
    out += blades(Math.round(x), Math.round(y), +(0.5 + ((y - 212) / 88) * 0.9).toFixed(2), r() < 0.5 ? 'var(--grass-hi)' : 'var(--grass-lo)');
  }
  for (let i = 0; i < 14; i++) {
    const x = Math.round(-120 + r() * 600);
    const y = Math.round(224 + r() * 70);
    if (x > 140 && x < 220) continue;
    out += `<circle cx="${x}" cy="${y}" r="2.200" fill="${r() < 0.5 ? '#fff' : '#FFD23F'}" stroke="var(--grass-lo)" stroke-width=".8"/>`;
  }
  return out;
};

// Wide, short cards crop the sky, never the grass: Pebble keeps clear of the bottom play dock.
export const entranceArt = (mood: Mood = 'wave'): string => `
<svg class="scene" viewBox="0 0 360 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--sky-a)"/><stop offset="1" stop-color="var(--sky-b)"/></linearGradient>
    <linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--wall-a)"/><stop offset=".7" stop-color="var(--wall-b)"/><stop offset="1" stop-color="var(--wall-c)"/></linearGradient>
    <linearGradient id="moss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--ivy-b)" stop-opacity="0"/><stop offset="1" stop-color="var(--ivy-b)" stop-opacity=".55"/></linearGradient>
    <linearGradient id="grass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--grass-a)"/><stop offset="1" stop-color="var(--grass-b)"/></linearGradient>
    <linearGradient id="drip" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--stain)" stop-opacity=".5"/><stop offset="1" stop-color="var(--stain)" stop-opacity="0"/></linearGradient>
    <radialGradient id="glow" cx=".5" cy=".6" r=".5"><stop offset="0" stop-color="#FFF3B8" stop-opacity=".9"/><stop offset=".5" stop-color="#FFE58A" stop-opacity=".35"/><stop offset="1" stop-color="#FFE58A" stop-opacity="0"/></radialGradient>
    <linearGradient id="inside" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3d42"/><stop offset="1" stop-color="#1f2124"/></linearGradient>
    <linearGradient id="spill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF6B8" stop-opacity=".75"/><stop offset="1" stop-color="#FFF6B8" stop-opacity="0"/></linearGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .5 -.18"/><feComposite in2="SourceGraphic" operator="in"/></filter>
    <path id="lf" d="M0-4.200C2.600-4.200 4.400-1.800 3.800.8 3.300 2.900 1.500 3.900 0 4.600-1.500 3.900-3.300 2.900-3.800.8-4.400-1.800-2.600-4.200 0-4.200z"/>
  </defs>
  <rect x="-200" width="760" height="300" fill="url(#sky)"/>
  <g class="stars" fill="#fff"><circle cx="40" cy="14" r="1.200"/><circle cx="96" cy="30" r=".9"/><circle cx="150" cy="10" r="1.100"/><circle cx="232" cy="22" r=".8"/><circle cx="318" cy="34" r="1.200"/><circle cx="-40" cy="24" r="1"/><circle cx="420" cy="18" r="1"/></g>
  <circle cx="268" cy="20" r="13" fill="var(--sun)"/>
  <g fill="var(--cloud)"><ellipse cx="56" cy="27" rx="34" ry="9"/><ellipse cx="76" cy="19" rx="20" ry="10"/><ellipse cx="44" cy="20" rx="14" ry="7"/><ellipse cx="236" cy="38" rx="26" ry="6"/><ellipse cx="250" cy="33" rx="13" ry="6"/><ellipse cx="430" cy="24" rx="30" ry="8"/><ellipse cx="-70" cy="34" rx="30" ry="8"/></g>
  <!-- distant, even taller walls (atmospheric) -->
  <path d="M-200 30h150v-12h70v12h44V8h60v30h130V20h76v18h60V12h90v26h80v40h-560z" fill="var(--wall-far)"/>
  <!-- the towering wall -->
  <path d="M-200 300V52h118v-9h36v9h150v-7h28v7h96v-7h28v7h150v-9h36v9h118v248z" fill="url(#wall)"/>
  <path d="M-200 52h118v-9h36v9h150v-7h28v7h96v-7h28v7h150v-9h36v9h118v6h-560z" fill="var(--wall-cap)"/>
  ${seams(64, 212, -200, 560)}
  <g fill="url(#drip)"><rect x="14" y="56" width="16" height="96"/><rect x="66" y="56" width="7" height="60"/><rect x="92" y="56" width="12" height="120"/><rect x="262" y="56" width="10" height="70"/><rect x="284" y="56" width="18" height="128"/><rect x="330" y="56" width="8" height="66"/><rect x="-70" y="56" width="16" height="110"/><rect x="-130" y="56" width="9" height="70"/><rect x="410" y="56" width="18" height="120"/><rect x="470" y="56" width="9" height="80"/></g>
  <path d="M-116 58v154M-2 58v154M110 58v154M250 58v154M362 58v154M476 58v154" stroke="var(--crack)" stroke-width="2.200" opacity=".5"/>
  <path d="M38 150l7 12-4 9M312 120l-6 12 6 9M92 186l9 7M-70 130l-5 11 5 8M452 160l6 10-4 8" stroke="var(--crack)" stroke-width="1.400" fill="none" stroke-linecap="round"/>
  <rect x="-200" y="150" width="760" height="62" fill="url(#moss)"/>
  <rect x="-200" y="42" width="760" height="170" filter="url(#grain)" opacity=".5"/>
  <!-- the gate -->
  <ellipse class="arch-glow" cx="180" cy="160" rx="92" ry="92" fill="url(#glow)"/>
  <path d="M126 212V138a54 54 0 0 1 108 0v74z" fill="var(--pillar)"/>
  <path d="M126 212V138a54 54 0 0 1 108 0v74" fill="none" stroke="var(--pillar-edge)" stroke-width="2.400"/>
  <path d="M140 212V138a40 40 0 0 1 80 0v74z" fill="url(#inside)"/>
  <path d="M140 212l26-44v-34l-26-10zM220 212l-26-44v-34l26-10z" fill="#2e3035"/>
  <path d="M140 212l26-44h28l26 44z" fill="var(--grass-b)"/>
  <path class="arch-light" d="M166 168v-30a14 14 0 0 1 28 0v30z" fill="#FFF9D6"/>
  <path d="M140 212V138a40 40 0 0 1 80 0v74" fill="none" stroke="#17181a" stroke-width="3" opacity=".55"/>
  <path d="M171 86h18l3 16h-24z" fill="var(--wall-cap)" stroke="var(--pillar-edge)" stroke-width="1.600"/>
  <path d="M129 150h9M222 150h9M129 180h9M222 180h9M139 110l7 5M221 110l-7 5M158 91l4 8M202 91l-4 8" stroke="var(--pillar-edge)" stroke-width="1.600"/>
  <rect x="120" y="204" width="24" height="9" rx="2" fill="var(--wall-cap)"/><rect x="216" y="204" width="24" height="9" rx="2" fill="var(--wall-cap)"/>
  <!-- ivy -->
  ${curtain(-190, 108, 54, 11, 16, 74)}${curtain(250, 550, 54, 23, 16, 82)}${curtain(108, 250, 54, 37, 6, 22)}
  ${ivy(123, 96, 84, 5, 5)}${ivy(238, 92, 96, 9, 5)}${ivy(131, 90, 40, 14, 4)}${ivy(230, 88, 34, 17, 4)}
  <!-- grass -->
  <rect x="-200" y="212" width="760" height="90" fill="url(#grass)"/>
  <path d="M-200 212h760v7h-760z" fill="var(--grass-lo)" opacity=".55"/>
  <path d="M146 212h68l64 90H82z" fill="url(#spill)"/>
  <path d="M-200 252q190-12 380 0t380 0v50h-760z" fill="var(--grass-b)" opacity=".5"/>
  ${meadow(71)}
  <g fill="var(--grass-lo)">${Array.from({ length: 40 }, (_, i) => `<path d="M${-196 + i * 19} 214l4-9 3 9z"/>`).join('')}</g>
  <ellipse cx="180" cy="222" rx="30" ry="5" fill="#12300f" opacity=".3"/>
  <g transform="translate(134 128)"><g class="hero">${pebbleSvg(mood, 'pebble-art').replace('<svg class="pebble-art"', '<svg class="pebble-art" width="92" height="95" overflow="visible"')}</g></g>
</svg>`;
