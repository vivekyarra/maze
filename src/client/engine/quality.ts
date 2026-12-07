// Adaptive render quality. Pure logic (no three.js / DOM) so it can be unit-tested:
//   - a ladder of tiers (what each one costs: resolution, shadows, post, grass, shader detail, particles),
//   - a starting tier guessed from the device,
//   - a governor that watches frame times after warm-up and steps down (fast) or back up (slowly, once).

export type QualityTier = {
  name: 'minimal' | 'low' | 'medium' | 'high';
  /** Device-pixel-ratio cap (the hard cap is 2 everywhere). */
  maxPixelRatio: number;
  /** The governor may lower the resolution to this before it gives up the tier. */
  minPixelRatio: number;
  /** Drawing-buffer budget in pixels: big screens render at a lower ratio instead of melting. */
  pixelBudget: number;
  /** Sun shadow map edge in texels. */
  shadowMap: number;
  /** 2 = bloom + FXAA + grade, 1 = FXAA + grade, 0 = straight to the canvas. */
  post: 0 | 1 | 2;
  /** Fraction of the grass clumps drawn. */
  grass: number;
  /** Blades drawn per grass clump (of GRASS_BLADES): slow tiers thin every clump, not only fewer clumps. */
  grassBlades: number;
  /** 1 = four noise taps in the wall weathering shader, 0 = two. */
  wallDetail: 0 | 1;
  /** Multiplier on particle bursts / ember rate. */
  particles: number;
  /**
   * Sight down a corridor, in world units: where the distance haze starts and where it is solid. Every
   * tier keeps a trap 12 cells (36 units) ahead readable; the slow tiers close the view in sooner behind it.
   */
  fogNear: number;
  fogFar: number;
  /** Grass blades are drawn out to this distance (the turf texture carries the rest). */
  grassFar: number;
  /** Half-width of the sun shadow frustum (world units): it reaches about as far as the haze lets you see detail. */
  shadowSpan: number;
};

const HIGH: QualityTier = { name: 'high', maxPixelRatio: 2, minPixelRatio: 1, pixelBudget: 4.2e6, shadowMap: 1024, post: 2, grass: 1, grassBlades: 16, wallDetail: 1, particles: 1, fogNear: 30, fogFar: 96, grassFar: 58, shadowSpan: 23 };
export const TIERS: readonly QualityTier[] = [
  { name: 'minimal', maxPixelRatio: 1, minPixelRatio: 0.7, pixelBudget: 0.9e6, shadowMap: 512, post: 0, grass: 0.3, grassBlades: 12, wallDetail: 0, particles: 0.4, fogNear: 21, fogFar: 60, grassFar: 26, shadowSpan: 15 },
  { name: 'low', maxPixelRatio: 1.25, minPixelRatio: 0.85, pixelBudget: 1.4e6, shadowMap: 512, post: 1, grass: 0.5, grassBlades: 13, wallDetail: 0, particles: 0.6, fogNear: 24, fogFar: 70, grassFar: 34, shadowSpan: 17 },
  { name: 'medium', maxPixelRatio: 1.5, minPixelRatio: 1, pixelBudget: 2.3e6, shadowMap: 1024, post: 1, grass: 0.75, grassBlades: 16, wallDetail: 1, particles: 1, fogNear: 27, fogFar: 84, grassFar: 46, shadowSpan: 21 },
  HIGH,
];
export const TOP_TIER = TIERS.length - 1;
/** Never render above this device pixel ratio, whatever the screen says. */
export const MAX_DPR = 2;

export const tierAt = (i: number): QualityTier => TIERS[Math.max(0, Math.min(TOP_TIER, Math.round(i)))] ?? HIGH;

/** Blades in one full grass clump. */
export const GRASS_BLADES = 16;
/** Blades per clump for a tier known only by its grass fraction (callers that pass just `grass`). */
export const grassBladesFor = (grass: number): number => TIERS.find((t) => t.grass === grass)?.grassBlades ?? GRASS_BLADES;


export type DeviceHints = {
  devicePixelRatio: number;
  /** CSS pixels of the shorter / longer screen edge. */
  screenMin: number;
  screenMax: number;
  /** navigator.hardwareConcurrency (0 = unknown). */
  cores: number;
  /** navigator.deviceMemory in GB (0 = unknown). */
  memoryGb: number;
  /** Touch-first device (phone / tablet). */
  coarsePointer: boolean;
};

/** A sensible first tier before a single frame has been timed. */
export const initialTier = (d: DeviceHints): number => {
  const cores = d.cores > 0 ? d.cores : 4;
  const mem = d.memoryGb > 0 ? d.memoryGb : 8;
  if (cores <= 2 || mem <= 2) return 0;
  if (cores <= 4 || mem <= 3) return 1;
  const phone = d.coarsePointer && d.screenMin <= 520;
  // mid-range phones: plenty of pixels to fill (dpr 2.5 - 3.5) on a small GPU
  if (phone && (cores < 8 || mem < 6)) return 1;
  if (d.coarsePointer && (cores < 8 || mem < 6)) return 2;
  if (phone && d.devicePixelRatio >= 3 && d.screenMax >= 900) return 2;
  if (cores < 8 && d.screenMax * d.screenMin * Math.min(MAX_DPR, d.devicePixelRatio) ** 2 > 3e6) return 2;
  return TOP_TIER;
};

/** Pixel ratio for a view of w x h CSS pixels: device ratio, tier cap, hard cap and pixel budget. */
export const pixelRatioFor = (tier: QualityTier, dpr: number, w: number, h: number, scale = 1): number => {
  const cap = Math.min(MAX_DPR, tier.maxPixelRatio, Math.max(0.5, dpr));
  const budget = Math.sqrt(tier.pixelBudget / Math.max(1, w * h));
  const pr = Math.min(cap, budget) * scale;
  return Math.max(0.5, Math.min(MAX_DPR, Math.round(pr * 20) / 20));
};

export type Governor = {
  /** Feed one frame's real duration (seconds). Returns true when tier or scale changed. */
  frame: (dt: number) => boolean;
  tier: () => number;
  /** Resolution scale inside the tier (1 = the tier's own cap). */
  scale: () => number;
  /** Pin a tier (debug / screenshots / tests); null = adaptive again. */
  lock: (tier: number | null) => void;
  locked: () => boolean;
  /** Forget the current measurement window (tab was hidden, shaders were compiling...). */
  hiccup: () => void;
};

export type GovernorOptions = {
  /** Seconds ignored after start / every change (shader compiles, texture uploads, GC). */
  warmup?: number;
  /** Seconds per measurement window. */
  window?: number;
  /** Average frame time above this is over budget (seconds). */
  slow?: number;
  /** Average frame time above this drops straight away (seconds). */
  awful?: number;
  /** Average frame time below this counts as comfortable (seconds). */
  fast?: number;
  /** Comfortable seconds needed before trying one step back up. */
  recover?: number;
  /** A frame longer than this (seconds) is a stall: alone it is noise, a run of them is a verdict. */
  stall?: number;
  /** This many stalls in a row = the device cannot keep up at all: drop a whole tier. */
  stallRun?: number;
};

/**
 * Frame-time governor. Over budget for two windows in a row (or one terrible window): first shave
 * the resolution inside the tier, then drop a tier. After a long comfortable stretch it tries one
 * step back up; if that step has to be undone it never tries again (no see-sawing mid-run).
 */
export const createGovernor = (startTier: number, opts: GovernorOptions = {}): Governor => {
  const warmup = opts.warmup ?? 2.5;
  const win = opts.window ?? 1.5;
  const slow = opts.slow ?? 1 / 45;
  const awful = opts.awful ?? 1 / 28;
  const fast = opts.fast ?? 1 / 57;
  const recover = opts.recover ?? 20;
  const stall = opts.stall ?? 0.25;
  const stallRun = opts.stallRun ?? 4;

  let tier = Math.max(0, Math.min(TOP_TIER, Math.round(startTier)));
  let scale = 1;
  let pinned = false;
  let skip = warmup;
  let acc = 0;
  let frames = 0;
  let worst = 0;
  let slowWindows = 0;
  let calm = 0;
  /** seconds since the last step up (Infinity = none yet) */
  let sinceUp = Infinity;
  let upBanned = false;
  let stalls = 0;

  const settle = (): void => {
    skip = warmup;
    acc = 0;
    frames = 0;
    worst = 0;
    slowWindows = 0;
    calm = 0;
    stalls = 0;
  };

  /**
   * One step down. Normally the resolution is shaved inside the tier first (cheap, no shader change);
   * `hard` (frames far over budget) gives up the whole tier at once: a phone at 12 fps should not
   * sit through four resolution steps of warm-up before it gets real relief.
   */
  const down = (hard = false): boolean => {
    const t = tierAt(tier);
    const floor = t.minPixelRatio / t.maxPixelRatio;
    if (sinceUp < 12) upBanned = true;
    if (!hard && scale > floor + 0.01) {
      scale = Math.max(floor, scale - 0.15);
    } else if (tier > 0) {
      tier--;
      scale = 1;
    } else if (scale > floor + 0.01) {
      scale = floor; // the bottom tier: resolution is all that is left
    } else return false;
    settle();
    return true;
  };

  const up = (): boolean => {
    if (upBanned) return false;
    if (scale < 0.999) scale = Math.min(1, scale + 0.15);
    else if (tier < TOP_TIER) tier++;
    else return false;
    sinceUp = 0;
    settle();
    return true;
  };

  return {
    frame: (dt) => {
      if (pinned || !(dt > 0)) return false;
      sinceUp += dt;
      if (skip > 0) {
        skip -= dt;
        return false;
      }
      if (dt > stall) {
        // one stall (GC, a texture upload) is not a trend: forget the window; a run of them is
        if (++stalls < stallRun) {
          acc = 0;
          frames = 0;
          worst = 0;
          return false;
        }
        return down(true);
      }
      stalls = 0;
      // a single long frame (tab switch, GC pause) is not a trend: clamp its weight
      const d = Math.min(dt, 0.1);
      acc += d;
      frames++;
      if (d > worst) worst = d;
      if (acc < win) return false;
      // drop the single worst frame of the window from the average
      const avg = frames > 1 ? (acc - worst) / (frames - 1) : acc;
      acc = 0;
      frames = 0;
      worst = 0;
      // clearly over budget: give up the tier at once; merely slow: shave the resolution first
      if (avg > awful) return down(true);
      if (avg > slow) {
        calm = 0;
        if (++slowWindows >= 2) return down();
        return false;
      }
      slowWindows = 0;
      if (avg < fast) {
        calm += win;
        if (calm >= recover) {
          calm = 0;
          return up();
        }
      } else calm = 0;
      return false;
    },
    tier: () => tier,
    scale: () => scale,
    lock: (t) => {
      pinned = t !== null;
      if (t !== null) {
        tier = Math.max(0, Math.min(TOP_TIER, Math.round(t)));
        scale = 1;
      }
      settle();
    },
    locked: () => pinned,
    hiccup: () => {
      acc = 0;
      frames = 0;
      worst = 0;
      stalls = 0;
      if (skip < 0.5) skip = 0.5;
    },
  };
};
