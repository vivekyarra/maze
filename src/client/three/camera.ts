// Third-person follow camera with wall clamping, eased yaw (side views in turns),
// action side-angles, ghost glides and a top-down overview blend.
import { PerspectiveCamera, Vector3 } from 'three';
import type { Dir } from '../../shared/maze/types';
import { limitSwing, settle, type Ease } from '../engine/ease';
import type { Grid } from '../engine/grid';
import { CELL, WALL_H, WALL_T, clamp, damp, dirX, dirZ, easeInOut, lerp, smoothstep, wrapAngle } from './constants';

export type FollowInput = {
  x: number;
  z: number;
  yaw: number;
  hop: number;
  /** 0..1: how much of the quick side angle to apply (jump/roll/death). */
  side: number;
  /** Ghost glides ignore walls and arc up. */
  noClip: boolean;
  lift: number;
  /** Desired distance behind (units) and look-ahead (units) — defaults BACK / LOOK_AHEAD. */
  back?: number | undefined;
  lookAhead?: number | undefined;
  /** 0..1: hero shot — the camera orbits round to Pebble's front (ready screen), 0 = follow cam. */
  hero?: number;
  /**
   * Yaw that puts the camera where Pebble has just been (a point a few units back along his trail).
   * Round a corner the camera then stays in the corridor he came from and swings in behind him,
   * instead of being squashed against the corner wall. Undefined = sit behind his heading.
   */
  trailYaw?: number | undefined;
  /** Scripted shot (escape celebration): no wall-avoidance tilt. */
  cine?: boolean;
  /** 0..1: a trap is coming up — lift and tip the camera so it shows over Pebble's head. */
  peek?: number;
  /** Pebble is on the move (a squeezed camera then arcs over him instead of settling in close). */
  moving?: boolean;
  /** Yaw of the heading he is turning to (the eased `yaw` is still on its way there). Default: yaw. */
  heading?: number;
  /**
   * 0..1: running down a long straight. The camera drops back and the lens tightens by the same
   * factor (Pebble keeps his size on screen, the far end of the corridor comes closer) and it rides
   * a little higher, so the floor far ahead (a pit, a fire) reads earlier.
   */
  sight?: number;
};

/**
 * The one wall slab the camera is looking through (Pebble has his back to it): its centre, its
 * direction and how far it has dissolved (0 = solid, 1 = gone).
 */
export type GhostWall = { x: number; z: number; alongX: boolean; k: number };
/** May the camera pass the wall on side d of cell (cx, cy)? (never past arches or into a trap) */
export type Passable = (cx: number, cy: number, d: Dir) => boolean;

export type CameraRig = {
  update: (dt: number, input: FollowInput, grid: Grid | null, reduced: boolean) => void;
  /** Snap instantly behind the target (start of a run). */
  snap: (input: FollowInput, grid: Grid | null) => void;
  shake: (amount: number) => void;
  /** Blend to a top-down overview of the maze; resolves when arrived. */
  overview: (size: number, aspect: number) => Promise<void>;
  clearOverview: () => void;
  isOverview: () => boolean;
  overviewWeight: () => number;
  /** The lens for open corridors (vertical field of view, degrees); the rig widens it a little when squeezed. */
  setLens: (fov: number) => void;
  /** Current distance behind the target and downward pitch (radians) of the follow shot (tests). */
  debug: () => { dist: number; pitch: number; height: number; fov: number; ghost: number; gx: number; gz: number; gax: boolean };
  /** Which wall slabs may dissolve to let the camera back off through them (null = none). */
  setPassable: (fn: Passable | null) => void;
  /** The slab to dissolve this frame (one shared object; k = 0 when none). */
  ghost: () => GhostWall;
  /** How far back (up to `want`) a camera at this yaw can sit from (x, z) before a wall (planning scripted shots). */
  room: (x: number, z: number, yaw: number, want: number, grid: Grid | null) => number;
};

export const BACK = 4.0;
export const CAM_HEIGHT = 2.0;
const LOOK_AHEAD = 4.5;
/** Long straight at a run: the view leads this much further down the corridor... */
const SIGHT_LOOK = 3.5;
/** ...the camera drops back by this fraction of its distance while the lens tightens to match... */
const SIGHT_BACK = 0.3;
const SIGHT_BACK_WIDE = 0.22;
/** ...and it rides this much higher (tall / wide screens: the wide one already rides high). */
const SIGHT_RAISE = 0.4;
const SIGHT_RAISE_WIDE = 0.2;
const LOOK_Y = 1.0;
const DEG = Math.PI / 180;
/** Downward tilt of the open-corridor follow shot. */
const PITCH_OPEN = 7 * DEG;
/** Never tilt further down than this... */
const PITCH_MAX = 37 * DEG;
/** ...and always keep the horizon this far inside the top of the frame (never a shot of the grass). */
const HORIZON_MARGIN = 6 * DEG;
/** Pebble's body centre sits at most this fraction of the half-frame below the middle. */
const FRAME_K = 0.55;
/** ...a little lower on wide screens and when the camera is squeezed in close. */
const FRAME_K_WIDE = 0.64;
const FRAME_K_CLOSE = 0.8;
const FRAME_K_CLOSE_WIDE = 0.74;
/** Wide (landscape) views ride higher, so the corridor opens up and the sky shows over the walls. */
const CAM_HEIGHT_WIDE = 3.1;
/** Squeezed against a wall (dead end, corner): crane up by up to this much and widen the lens. */
const CLOSE_RAISE = 2.3;
const CLOSE_RAISE_WIDE = 1.7;
const CLOSE_FOV = 20;
const CLOSE_FOV_WIDE = 16;
/** Orbiting to / from the hero shot past a side wall: arc up and over Pebble instead of brushing past him. */
const HERO_ARC = 2.4;
/** The camera never comes closer to Pebble than this (it would be inside his head). */
const MIN_DIST = 0.95;
/** Swinging round a corner the line of sight keeps this far off the corner post (Pebble's whole body stays in view). */
const SWING_CLEAR = 0.4;
/** ...and never comes closer to it than this. */
const SWING_MIN = 0.34;
const FRONT_MAX = 6.4;
const HERO_BACK = 2.5;
const HERO_H = 1.0;
/** Over-the-shoulder lateral offset (units, to the right). */
const SHOULDER = 0.3;
/**
 * Pebble has a wall this close behind him (and the cell beyond is clear): the slab dissolves and the
 * camera backs off through it, instead of squeezing in on him.
 */
const GHOST_ENGAGE = 2.3;
/** Seconds for the slab to dissolve / to come back. */
const GHOST_OUT = 0.14;
const GHOST_IN = 0.3;
/** Margin the camera keeps to walls (the same as clampDist far from Pebble). */
const CAM_CLEAR = 0.21;
/** How far outside an outer wall the camera may back off (tall / wide screens). */
const OUT_MAX = 1.3;
const OUT_MAX_WIDE = 2.6;
/**
 * Swinging past a side wall (turning round in a dead end): the camera rides up the wall and over
 * Pebble, keeping about this far from him in 3D (tall / wide screens), so he stays the same size.
 */
const ARC_DIST = 3.8;
const ARC_DIST_WIDE = 4.1;
/** ...but never higher than this (it stays below the wall tops: no peeking over the maze). */
const ARC_TOP = WALL_H - 0.55;
/** The arc only takes over when the camera has less room than this (more than any running corner leaves it). */
const ARC_FRAME_K = 0.4;
const ARC_FROM = 3.0;
const ARC_FULL = 2.2;

/**
 * The swing round Pebble never goes faster than this (rad/s: right round him in about a third of a
 * second) and only gathers speed this fast (rad/s²): a turn-round is one sweep, never a whip or a cut.
 */
const SWING_MAX = 12.6;
const SWING_ACC = 250;
/**
 * Swinging round him on the spot the wall beside him is about to take the camera's room: it starts
 * to close in at once (as far as the room this far round the swing, rad, at this rate, 1/s) instead
 * of being shoved in by the wall a moment later.
 */
const SWING_LEAD = 0.5;
const SWING_DOLLY = 16;
/** The rise onto the up-and-over arc (and the way back down) is eased (spring rate, 1/s), never a hop. */
const ARC_LIFT_W = 24;

/** Seconds for the follow shot to glide into the escape shot. */
const CINE_IN = 0.55;

/** Pebble's half-width, arms out. */
const BODY_R = 0.45;

/** Height of the top-down overview camera that frames a whole size x size maze (vertical lens `fov`, degrees). */
export const overviewHeight = (size: number, aspect: number, fov: number): number => {
  const half = (size * CELL) / 2 + 0.8;
  const t = Math.tan((fov * Math.PI) / 360);
  return Math.max(half / t, half / (t * Math.max(0.3, aspect))) + 3.4;
};

export const createCameraRig = (camera: PerspectiveCamera): CameraRig => {
  let yaw = 0;
  let yawVel = 0;
  /** how far the camera still is from where the up-and-over arc wants it (units), easing to 0 */
  const liftE: Ease = { x: 0, v: 0 };
  let liftS = 0;
  let dist = BACK;
  let sideK = 0;
  let wallK = 0;
  let peekK = 0;
  let pitchS = PITCH_OPEN;
  let heightS = CAM_HEIGHT;
  let aimS = 0;
  let closeS = 0;
  let pushS = 0;
  let arcK = 0;
  let sightS = 0;
  let passable: Passable | null = null;
  // the slab the camera looks through
  const ghost: GhostWall = { x: 0, z: 0, alongX: true, k: 0 };
  let gSel = false;
  let gOn = false;
  let outMax = OUT_MAX;
  let baseFov = camera.fov;
  let wasScripted = false;
  let shakeAmt = 0;
  let shakeT = 0;
  const pos = new Vector3();
  const look = new Vector3();
  const lookS = new Vector3();
  let first = true;
  // overview blend
  let ovW = 0;
  let ovTarget = 0;
  let ovResolve: (() => void) | null = null;
  const ovPos = new Vector3();
  const ovLook = new Vector3();
  // easing into the escape shot from wherever the follow camera was
  const cineFrom = new Vector3();
  const cineLookFrom = new Vector3();
  let cineT = -1;

  /** Inside the dissolving slab (clear of the posts at its ends), or out on the meadow beyond an outer one? */
  const inGhost = (px: number, pz: number, margin: number, size: number): boolean => {
    const a = Math.abs(ghost.alongX ? px - ghost.x : pz - ghost.z);
    const p = Math.abs(ghost.alongX ? pz - ghost.z : px - ghost.x);
    const lim = WALL_T / 2 + margin;
    if (p <= lim + 0.001 && a < CELL / 2 - lim) return true;
    // (nothing stands outside the maze: clear once off the outer wall, as far out as the bare
    // meadow there stays below the bottom of the picture)
    const lo = -CELL / 2;
    const hi = (size - 0.5) * CELL;
    const out = Math.max(lo - px, px - hi, lo - pz, pz - hi);
    return out >= lim && out <= outMax;
  };

  /** `through`: the selected slab does not count as a wall. */
  const clampDist = (x: number, z: number, bx: number, bz: number, grid: Grid | null, want: number, far = CAM_CLEAR, through = false): number => {
    if (!grid) return want;
    const step = 0.06;
    for (let d = 0.3; d <= want; d += step) {
      // near Pebble the ray only has to clear the wall; further out it must leave room for his body
      // (so a corner post never slices him in half)
      const m = d < 0.9 ? 0.18 : far;
      const px = x + bx * d;
      const pz = z + bz * d;
      if (!grid.pointFree(px, pz, m) && !(through && inGhost(px, pz, m, grid.size))) return Math.max(0.35, d - step);
    }
    return want;
  };

  /** 1 when the ray crosses the selected slab through the middle of the opening, 0 at the posts. */
  const ghostFunnel = (x: number, z: number, bx: number, bz: number): number => {
    const bp = ghost.alongX ? bz : bx;
    const t = ((ghost.alongX ? ghost.z - z : ghost.x - x) || 0) / (Math.abs(bp) < 1e-4 ? 1e-4 : bp);
    if (t <= 0) return 0;
    const a = Math.abs(ghost.alongX ? x + bx * t - ghost.x : z + bz * t - ghost.z);
    return 1 - smoothstep(0.4, 1, a / (CELL / 2 - WALL_T / 2 - CAM_CLEAR));
  };

  /**
   * The yaw to sit at: the wanted one, or (when a wall or corner post squeezes that ray to almost
   * nothing) the nearest direction that leaves room for the camera behind Pebble.
   */
  const roomyYaw = (x: number, z: number, want: number, grid: Grid | null, need: number, through: boolean): number => {
    if (!grid) return want;
    let best = want;
    let bestD = clampDist(x, z, Math.sin(want), Math.cos(want), grid, need, CAM_CLEAR, through);
    if (bestD >= need - 0.07) return want;
    for (let i = 1; i <= 6; i++) {
      for (let sgn = -1; sgn <= 1; sgn += 2) {
        const y = want + sgn * i * 0.26;
        const d = clampDist(x, z, Math.sin(y), Math.cos(y), grid, need);
        if (d > bestD + 0.12) {
          bestD = d;
          best = y;
        }
      }
      if (bestD >= need - 0.07) break;
    }
    return best;
  };

  const compute = (dt: number, inp: FollowInput, grid: Grid | null, reduced: boolean, instant: boolean): void => {
    const wide = clamp((camera.aspect - 1) / 0.6, 0, 1);
    outMax = lerp(OUT_MAX, OUT_MAX_WIDE, wide);
    const sideTarget = inp.side * (reduced ? 0.12 : 0.42);
    sideK = instant ? sideTarget : sideK + (sideTarget - sideK) * damp(5, dt);
    const he = easeInOut(clamp(inp.hero ?? 0, 0, 1));
    const follow = inp.trailYaw ?? inp.yaw;
    const scripted = inp.noClip || inp.cine === true;
    let yawTarget = (he > 0 ? inp.yaw : follow) + sideK + Math.PI * he;
    // long-straight shot: eased in and out slowly (it is a change of lens, it must never pump)
    const sightT = scripted || he > 0 ? 0 : clamp(inp.sight ?? 0, 0, 1);
    sightS = instant ? sightT : sightS + (sightT - sightS) * damp(sightT > sightS ? 3 : 2.6, dt);
    const sightBack = 1 + lerp(SIGHT_BACK, SIGHT_BACK_WIDE, wide) * sightS;
    const base = lerp(inp.back ?? BACK, HERO_BACK, he);
    const want = base * sightBack;
    // ---- a wall right behind him (dead end, turned on the spot): look through it ----
    // The slab on that side of his cell dissolves and stops counting as a wall for the camera.
    let gWant = false;
    const heading = inp.heading ?? inp.yaw;
    // (not while the camera hangs back along his trail round a corner: it is not behind him then)
    if (!scripted && he <= 0 && grid && passable && (inp.trailYaw === undefined || Math.abs(wrapAngle(inp.trailYaw - heading)) < 0.5)) {
      const tx = Math.sin(heading);
      const tz = Math.cos(heading);
      const alongX = Math.abs(tz) >= Math.abs(tx);
      // (only square on to it)
      if (Math.max(Math.abs(tx), Math.abs(tz)) > 0.96) {
        const d: Dir = alongX ? (tz > 0 ? 2 : 0) : tx > 0 ? 1 : 3;
        const cx = Math.round(inp.x / CELL);
        const cy = Math.round(inp.z / CELL);
        if (!grid.open(cx, cy, d) && passable(cx, cy, d)) {
          const sx = (cx + dirX(d) / 2) * CELL;
          const sz = (cy + dirZ(d) / 2) * CELL;
          const same = gSel && Math.abs(ghost.x - sx) + Math.abs(ghost.z - sz) < 0.01;
          if (same || !gSel) {
            const room = clampDist(inp.x, inp.z, tx, tz, grid, want);
            if (room < GHOST_ENGAGE + (same ? 0.3 : 0)) {
              if (!same) {
                gSel = true;
                gOn = false;
                ghost.x = sx;
                ghost.z = sz;
                ghost.alongX = alongX;
                ghost.k = 0;
              }
              gWant = true;
            }
          }
        }
      }
    }
    if (!scripted && he <= 0) yawTarget = roomyYaw(inp.x, inp.z, yawTarget, grid, MIN_DIST + 0.12, gWant);
    let there = want;
    if (instant || he > 0) {
      yaw = yawTarget;
      yawVel = 0;
    } else {
      const yaw0 = yaw;
      let rate = inp.trailYaw === undefined ? 5.5 : 8;
      let room = want;
      if (!scripted && grid) {
        // the eased swing is about to drag the camera across a wall or corner post while the
        // place it is heading for has room: hurry up instead of squeezing in on Pebble. The nearer
        // the post comes to the line of sight the harder it pushes (so the swing speeds up smoothly).
        there = clampDist(inp.x, inp.z, Math.sin(yawTarget), Math.cos(yawTarget), grid, want, SWING_CLEAR);
        room = clampDist(inp.x, inp.z, Math.sin(yawTarget), Math.cos(yawTarget), grid, want, SWING_MIN) * 0.97;
        let push = 0;
        for (let m = 0; m < 4; m++) {
          if (clampDist(inp.x, inp.z, Math.sin(yaw), Math.cos(yaw), grid, want, SWING_MIN + 0.06 + m * 0.1) < room) push += 0.25;
        }
        pushS += (push - pushS) * damp(24, dt);
        // (turning on the spot there is no rush: he is not running off round a corner)
        rate += (inp.trailYaw === undefined ? 22 : 56) * pushS * (0.4 + 0.6 * pushS);
      }
      yaw += wrapAngle(yawTarget - yaw) * damp(rate, dt);
      if (!scripted && grid && inp.trailYaw !== undefined) {
        // Round a corner the place to be (back along his trail) sweeps round faster than an eased
        // swing can follow, and a lagging camera is pushed in on Pebble by the wall of the corridor
        // he has just entered. The hurry above keeps the swing clear of the corner post; this is
        // the backstop: the camera is never allowed to lag so far that the post takes its room.
        if (clampDist(inp.x, inp.z, Math.sin(yaw), Math.cos(yaw), grid, want, SWING_MIN) < room) {
          const delta = wrapAngle(yawTarget - yaw);
          let lo = 0;
          let hi = 1;
          for (let i = 0; i < 7; i++) {
            const mid = (lo + hi) / 2;
            const y = yaw + delta * mid;
            if (clampDist(inp.x, inp.z, Math.sin(y), Math.cos(y), grid, want, SWING_MIN) >= room) hi = mid;
            else lo = mid;
          }
          yaw += delta * hi;
        }
      }
      if (!scripted) {
        const step = limitSwing(wrapAngle(yaw - yaw0), yawVel, SWING_MAX, SWING_ACC, dt);
        yaw = yaw0 + step;
        yawVel = dt > 0 ? step / dt : 0;
      } else yawVel = 0;
    }
    const bx = Math.sin(yaw);
    const bz = Math.cos(yaw);
    const ahead = inp.lookAhead ?? LOOK_AHEAD + SIGHT_LOOK * sightS;
    let maxD = inp.noClip ? want : clampDist(inp.x, inp.z, bx, bz, grid, want);
    if (gSel) {
      const thr = scripted ? maxD : clampDist(inp.x, inp.z, bx, bz, grid, want, CAM_CLEAR, true);
      // the camera is on the far side of it: it stays away until the camera is back
      const beyond = thr > maxD + 0.02 && dist > maxD + 0.02 && !instant;
      // (it goes once the camera has swung round to its side: not while the camera still faces it)
      gOn = beyond || (gWant && (gOn || instant || Math.abs(wrapAngle(heading - yaw)) < 1.75));
      if (instant) ghost.k = gOn ? 1 : 0;
      else ghost.k = gOn ? Math.min(1, ghost.k + dt / GHOST_OUT) : Math.max(0, ghost.k - dt / GHOST_IN);
      if (gWant) there = clampDist(inp.x, inp.z, Math.sin(yawTarget), Math.cos(yawTarget), grid, want, SWING_CLEAR, true);
      // gone: back off through it (less and less the nearer the line of sight comes to its posts)
      if (ghost.k >= 1 && thr > maxD) maxD += (thr - maxD) * ghostFunnel(inp.x, inp.z, bx, bz);
      if (!gOn && ghost.k <= 0) gSel = false;
    }
    if (!instant && !scripted && grid) {
      const err = wrapAngle(yawTarget - yaw);
      // (not the swing round a corner he is running through: there the camera keeps its distance)
      if (Math.abs(err) > 0.12 && (inp.trailYaw === undefined || Math.abs(err) > 1.2)) {
        const la = yaw + clamp(err, -SWING_LEAD, SWING_LEAD);
        const soon = clampDist(inp.x, inp.z, Math.sin(la), Math.cos(la), grid, want, CAM_CLEAR, gSel && ghost.k >= 1);
        if (soon < dist) dist += (soon - dist) * damp(SWING_DOLLY, dt);
      }
    }
    if (instant) dist = maxD;
    else if (maxD < dist) dist = maxD; // a wall: never eased (the camera would be behind it for a few frames)
    // (coming down off the arc it is already at full distance in 3D: no need to dawdle)
    else dist += (maxD - dist) * damp(lerp(4.5, 8, arcK * smoothstep(ARC_FROM, ARC_FULL, dist)), dt);
    // (measured against the usual distance: the long-straight drop-back never counts as being squeezed)
    const close = clamp((base - dist) / base, 0, 1);
    // squeezed in close: widen the lens a little so Pebble does not balloon (eased, never in the hero shot)
    // (also when the place it is swinging round to is squeezed: it cranes up before it gets there)
    // On the move, or swinging round him, a squeezed camera arcs up and over instead (see ARC_DIST):
    // the crane-and-wide-lens shot is where it settles when he stands with a solid wall behind him.
    const swing = gWant || Math.abs(wrapAngle(yawTarget - yaw)) > 0.1;
    const arcT = !scripted && he <= 0 && (inp.moving === true || swing) ? 1 : 0;
    // (at once when the swing starts; gently when he just walks off from the settled shot)
    arcK = instant ? arcT : arcK + (arcT - arcK) * damp(arcT > arcK ? (swing ? 16 : 4) : 2.5, dt);
    const closeT = scripted ? 0 : (inp.trailYaw === undefined ? Math.max(close, 1 - Math.min(there, base) / base) : close) * (1 - he) * (1 - arcK);
    closeS = instant ? closeT : closeS + (closeT - closeS) * damp(closeT > closeS ? 16 : 4, dt);
    // (only when really squeezed: a little less room than usual, as at the start gate, changes nothing)
    const closeE = smoothstep(0.42, 0.85, closeS);
    // dropped back down a long straight: the lens tightens by exactly as much as the camera really is
    // further away than usual, so Pebble stays the size he was (a wall behind him: nothing changes)
    const tele = clamp(dist / Math.max(0.1, base), 1, sightBack);
    const lens = tele > 1.0005 ? (2 * Math.atan(Math.tan((baseFov * DEG) / 2) / tele)) / DEG : baseFov;
    const fov = lens + lerp(CLOSE_FOV, CLOSE_FOV_WIDE, wide) * closeE;
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    // free run ahead of Pebble along his own heading: when a wall is close in front, tip the
    // camera down a little onto the junction floor (side openings stay visible)
    let front = FRONT_MAX;
    if (grid && !inp.noClip) {
      const fx = -Math.sin(inp.yaw);
      const fz = -Math.cos(inp.yaw);
      for (let d = 0.3; d < FRONT_MAX; d += 0.15) {
        if (!grid.pointFree(inp.x + fx * d, inp.z + fz * d, 0.05)) {
          front = d;
          break;
        }
      }
    }
    const wallTarget = scripted ? 0 : clamp(1 - (front - 1.2) / 2.4, 0, 1);
    wallK = instant ? wallTarget : wallK + (wallTarget - wallK) * damp(4, dt);
    const peekTarget = clamp(inp.peek ?? 0, 0, 1);
    peekK = instant ? peekTarget : peekK + (peekTarget - peekK) * damp(3.2, dt);
    // over-the-shoulder: shift right (fades out when cramped / in side views)
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const behind = Math.max(0, Math.cos(wrapAngle(yaw - inp.yaw)));
    let sh = SHOULDER * (1 - close) * (1 - Math.abs(sideK) * 1.5) * (1 - he) * behind * behind;
    if (grid && !inp.noClip && sh > 0) {
      while (sh > 0.02 && !grid.pointFree(inp.x + bx * dist + rx * sh, inp.z + bz * dist + rz * sh, 0.18)) sh -= 0.04;
    }
    sh = Math.max(0, sh);

    if (scripted) {
      // ghost glides / escape celebration: the authored crane shot, aimed at a point ahead of the target
      if (inp.cine === true && !wasScripted && !instant) {
        cineFrom.copy(pos);
        cineLookFrom.copy(lookS);
        cineT = 0;
      }
      const raise = close * 2.0 * (1 - he);
      pos.set(inp.x + bx * dist + rx * sh, lerp(CAM_HEIGHT, HERO_H, he) + inp.hop * 0.35 + raise + inp.lift, inp.z + bz * dist + rz * sh);
      const open2 = (1 - close) * (1 - close);
      const ahead2 = Math.min(ahead * open2 + 0.3, ahead) * (1 - he);
      look.set(
        inp.x - (bx * 0.4 + Math.sin(inp.yaw) * 0.6) * ahead2 + rx * sh * 0.5,
        lerp(lerp(LOOK_Y, 0.7, close), 0.66, he) + inp.hop * 0.5,
        inp.z - (bz * 0.4 + Math.cos(inp.yaw) * 0.6) * ahead2 + rz * sh * 0.5,
      );
      heightS = pos.y;
      if (instant) {
        lookS.copy(look);
        cineT = -1;
      } else if (cineT >= 0 && inp.cine === true) {
        // the follow shot hands over to the scripted one in a glide, not a jump
        cineT += dt;
        const k = easeInOut(clamp(cineT / CINE_IN, 0, 1));
        pos.lerpVectors(cineFrom, pos, k);
        lookS.lerpVectors(cineLookFrom, look, k);
        if (k >= 1) cineT = -1;
      } else lookS.lerp(look, damp(14, dt));
      wasScripted = true;
      return;
    }
    if (wasScripted) {
      // back from a scripted shot: carry its aim over so the view does not jump
      wasScripted = false;
      if (!instant) {
        const hx = lookS.x - pos.x;
        const hz = lookS.z - pos.z;
        aimS = Math.atan2(hx, hz);
        pitchS = clamp(Math.atan2(pos.y - lookS.y, Math.hypot(hx, hz)), -0.2, 1.2);
        heightS = pos.y;
      }
    }

    // ---- follow shot ----
    // Height and tilt are solved together. Open corridor: a shallow look down the corridor over
    // Pebble's head. Walls close behind him (dead end, the start): the camera cannot back off, so
    // it comes down towards shoulder height and keeps looking ALONG his heading. The tilt is capped
    // so the horizon always stays in frame; Pebble's body stays in the lower part of the picture.
    const halfFov = (camera.fov * DEG) / 2;
    const cap = Math.min(PITCH_MAX, halfFov - HORIZON_MARGIN);
    const d = Math.max(MIN_DIST, dist);
    const bodyY = 0.5 + inp.hop * 0.5;
    const hop = inp.hop * 0.35;
    const frameK = lerp(lerp(FRAME_K, FRAME_K_WIDE, wide), lerp(FRAME_K_CLOSE, FRAME_K_CLOSE_WIDE, wide), closeE);
    // squeezed (a wall right behind him): crane up and look down over him instead of zooming in
    let hc =
      lerp(CAM_HEIGHT, CAM_HEIGHT_WIDE, wide * (1 - closeS)) +
      hop +
      Math.max(wallK * 0.55, peekK * 0.6) * (1 - close) +
      lerp(SIGHT_RAISE, SIGHT_RAISE_WIDE, wide) * sightS * (1 - close) +
      lerp(CLOSE_RAISE, CLOSE_RAISE_WIDE, wide) * closeE;
    // tilt wanted by the situation: a wall / a trap ahead tips the view down a little
    let pitch = PITCH_OPEN + Math.max(wallK * 9 * DEG, peekK * 9 * DEG);
    // tilt needed to keep Pebble in frame from this close
    const need = Math.atan2(hc - bodyY, d) - halfFov * frameK;
    if (need > pitch) pitch = need;
    if (pitch > cap) {
      pitch = cap;
      // too steep: come down instead (never below his head; not on the arc, which goes over him)
      hc = lerp(Math.max(1.25 + hop, Math.min(hc, bodyY + d * Math.tan(cap + halfFov * frameK))), hc, arcK);
    }
    if (instant) {
      pitchS = pitch;
      heightS = hc;
    } else {
      // tip down / come down quickly when the walls close in (Pebble must not slip out of frame), relax slowly
      pitchS += (pitch - pitchS) * damp(pitch > pitchS ? 28 : 6, dt);
      heightS += (hc - heightS) * damp(hc < heightS ? 18 : lerp(6, 24, closeE), dt);
    }
    let camY = lerp(heightS, HERO_H + hop, he) + inp.lift + HERO_ARC * Math.sin(Math.PI * he) * close;
    let pitchU = pitchS;
    const arcW = arcK * smoothstep(ARC_FROM, ARC_FULL, d);
    // up the wall and over him: the 3D distance stays put...
    let liftT = 0;
    if (arcK > 0) {
      const r = lerp(ARC_DIST, ARC_DIST_WIDE, wide);
      const top = Math.min(ARC_TOP, bodyY + Math.sqrt(Math.max(0, r * r - d * d)));
      if (top > camY) liftT = (top - camY) * arcW;
    }
    // (the walls take the camera's room in a frame or two: the rise is eased, so it never hops)
    if (instant) {
      liftS = liftT;
      liftE.v = 0;
    } else {
      liftE.x = liftS - liftT;
      settle(liftE, ARC_LIFT_W, dt);
      liftS = Math.max(0, liftT + liftE.x);
    }
    if (liftS > 0) {
      camY = Math.min(camY + liftS, Math.max(camY, ARC_TOP));
      // ...and the tilt follows at once (seen from above he sits nearer the middle of the picture)
      const needNow = Math.atan2(camY - bodyY, d) - halfFov * lerp(frameK, ARC_FRAME_K, arcW);
      if (needNow > pitchU) pitchU = lerp(pitchU, needNow, arcK);
    }
    pos.set(inp.x + bx * d + rx * sh, camY, inp.z + bz * d + rz * sh);
    // aim at a point a little ahead of Pebble on his own heading: he stays in frame through
    // corners (the camera is still back in the corridor he came from) and the view leads into turns
    // (no leading while the camera is still round at his front: he would slide out of the picture)
    const lead =
      Math.min(ahead * (1 - close) * (1 - close) * 0.6 + 0.5, Math.max(0.5, front - 0.4)) *
      clamp(1 + 2 * Math.cos(wrapAngle(yaw - inp.yaw)), 0, 1);
    const ax = inp.x - Math.sin(inp.yaw) * lead + rx * sh * 0.5 - pos.x;
    const az = inp.z - Math.cos(inp.yaw) * lead + rz * sh * 0.5 - pos.z;
    const aim = Math.atan2(ax, az);
    // (a hurried swing takes the aim with it, or he would slide out of the picture)
    aimS = instant ? aim : aimS + wrapAngle(aim - aimS) * damp(lerp(12, 32, Math.max(pushS, arcW)), dt);
    if (he <= 0) {
      // ...and never so far off him that the edge of a tall screen cuts into him
      const toP = Math.atan2(inp.x - pos.x, inp.z - pos.z);
      const halfH = Math.atan(Math.tan(halfFov) * camera.aspect);
      const lim = Math.max(0.04, halfH - Math.atan2(BODY_R + 0.14, Math.hypot(d, sh)) - 0.03);
      aimS = toP + clamp(wrapAngle(aimS - toP), -lim, lim);
    }
    const reach = 6;
    const lx = pos.x + Math.sin(aimS) * reach * Math.cos(pitchU);
    const ly = pos.y - Math.sin(pitchU) * reach;
    const lz = pos.z + Math.cos(aimS) * reach * Math.cos(pitchU);
    // hero shot: the camera has orbited round to his front and looks straight at him
    // (the aim stays on him for most of the orbit, so he never slides out of the picture on the way round)
    const hl = 1 - (1 - he) * (1 - he) * (1 - he);
    look.set(lerp(lx, inp.x, hl), lerp(ly, 0.66 + inp.hop * 0.5, hl), lerp(lz, inp.z, hl));
    lookS.copy(look);
  };

  const apply = (dt: number, reduced: boolean): void => {
    // overview blend
    if (ovW !== ovTarget) {
      const speed = 1 / 1.1;
      ovW = ovTarget > ovW ? Math.min(ovTarget, ovW + dt * speed) : Math.max(ovTarget, ovW - dt * speed);
      if (ovW === ovTarget && ovTarget === 1 && ovResolve) {
        ovResolve();
        ovResolve = null;
      }
    }
    const w = easeInOut(ovW);
    camera.position.copy(pos).lerp(ovPos, w);
    const lx = lerp(lookS.x, ovLook.x, w);
    const ly = lerp(lookS.y, ovLook.y, w);
    const lz = lerp(lookS.z, ovLook.z, w);
    if (shakeAmt > 0 && !reduced) {
      shakeT += dt;
      const k = shakeAmt * Math.max(0, 1 - shakeT / 0.3);
      camera.position.x += Math.sin(shakeT * 70) * k * 0.05;
      camera.position.y += Math.cos(shakeT * 55) * k * 0.03;
      if (shakeT > 0.3) shakeAmt = 0;
    }
    camera.lookAt(lx, ly, lz);
  };

  return {
    update: (dt, input, grid, reduced) => {
      compute(dt, input, grid, reduced, first);
      first = false;
      apply(dt, reduced);
    },
    snap: (input, grid) => {
      compute(0, input, grid, false, true);
      apply(0, false);
    },
    shake: (amount) => {
      shakeAmt = clamp(amount, 0, 1);
      shakeT = 0;
    },
    overview: (size, aspect) => {
      const c = ((size - 1) * CELL) / 2;
      const h = overviewHeight(size, aspect, baseFov);
      ovPos.set(c, h, c + h * 0.28);
      ovLook.set(c, 0, c);
      ovTarget = 1;
      if (ovW >= 1) return Promise.resolve();
      return new Promise<void>((res) => {
        ovResolve?.();
        ovResolve = res;
      });
    },
    clearOverview: () => {
      ovTarget = 0;
      ovResolve?.();
      ovResolve = null;
    },
    isOverview: () => ovW > 0.01,
    overviewWeight: () => easeInOut(ovW),
    setLens: (fov) => {
      baseFov = fov;
    },
    debug: () => ({ dist, pitch: pitchS, height: heightS, fov: camera.fov, ghost: ghost.k, gx: ghost.x, gz: ghost.z, gax: ghost.alongX }),
    setPassable: (fn) => {
      passable = fn;
      gSel = false;
      gOn = false;
      ghost.k = 0;
    },
    ghost: () => ghost,
    room: (x, z, y, want, grid) => clampDist(x, z, Math.sin(y), Math.cos(y), grid, want),
  };
};
