// Third-person follow camera with wall clamping, eased yaw (side views in turns),
// action side-angles, ghost glides and a top-down overview blend.
import { PerspectiveCamera, Vector3 } from 'three';
import type { Grid } from '../engine/grid';
import { CELL, clamp, damp, easeInOut, lerp, smoothstep, wrapAngle } from './constants';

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
};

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
  debug: () => { dist: number; pitch: number; height: number; fov: number };
};

export const BACK = 4.0;
export const CAM_HEIGHT = 2.0;
const LOOK_AHEAD = 4.5;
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
const SWING_MIN = 0.3;
const FRONT_MAX = 6.4;
const HERO_BACK = 2.5;
const HERO_H = 1.0;
/** Over-the-shoulder lateral offset (units, to the right). */
const SHOULDER = 0.3;

export const createCameraRig = (camera: PerspectiveCamera): CameraRig => {
  let yaw = 0;
  let dist = BACK;
  let sideK = 0;
  let wallK = 0;
  let peekK = 0;
  let pitchS = PITCH_OPEN;
  let heightS = CAM_HEIGHT;
  let aimS = 0;
  let closeS = 0;
  let pushS = 0;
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

  const clampDist = (x: number, z: number, bx: number, bz: number, grid: Grid | null, want: number, far = 0.21): number => {
    if (!grid) return want;
    const step = 0.06;
    for (let d = 0.3; d <= want; d += step) {
      // near Pebble the ray only has to clear the wall; further out it must leave room for his body
      // (so a corner post never slices him in half)
      if (!grid.pointFree(x + bx * d, z + bz * d, d < 0.9 ? 0.18 : far)) return Math.max(0.35, d - step);
    }
    return want;
  };

  /**
   * The yaw to sit at: the wanted one, or (when a wall or corner post squeezes that ray to almost
   * nothing) the nearest direction that leaves room for the camera behind Pebble.
   */
  const roomyYaw = (x: number, z: number, want: number, grid: Grid | null, need: number): number => {
    if (!grid) return want;
    let best = want;
    let bestD = clampDist(x, z, Math.sin(want), Math.cos(want), grid, need);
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
    const sideTarget = inp.side * (reduced ? 0.12 : 0.42);
    sideK = instant ? sideTarget : sideK + (sideTarget - sideK) * damp(5, dt);
    const he = easeInOut(clamp(inp.hero ?? 0, 0, 1));
    const follow = inp.trailYaw ?? inp.yaw;
    const scripted = inp.noClip || inp.cine === true;
    let yawTarget = (he > 0 ? inp.yaw : follow) + sideK + Math.PI * he;
    if (!scripted && he <= 0) yawTarget = roomyYaw(inp.x, inp.z, yawTarget, grid, MIN_DIST + 0.12);
    const want = lerp(inp.back ?? BACK, HERO_BACK, he);
    let there = want;
    if (instant || he > 0) yaw = yawTarget;
    else {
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
    }
    const bx = Math.sin(yaw);
    const bz = Math.cos(yaw);
    const ahead = inp.lookAhead ?? LOOK_AHEAD;
    const maxD = inp.noClip ? want : clampDist(inp.x, inp.z, bx, bz, grid, want);
    if (instant) dist = maxD;
    else if (maxD < dist) dist = maxD; // a wall: never eased (the camera would be behind it for a few frames)
    else dist += (maxD - dist) * damp(4.5, dt);
    const close = clamp((want - dist) / want, 0, 1);
    // squeezed in close: widen the lens a little so Pebble does not balloon (eased, never in the hero shot)
    // (also when the place it is swinging round to is squeezed: it cranes up before it gets there)
    const closeT = scripted ? 0 : (inp.trailYaw === undefined ? Math.max(close, 1 - there / want) : close) * (1 - he);
    closeS = instant ? closeT : closeS + (closeT - closeS) * damp(closeT > closeS ? 16 : 4, dt);
    const wide = clamp((camera.aspect - 1) / 0.6, 0, 1);
    // (only when really squeezed: a little less room than usual, as at the start gate, changes nothing)
    const closeE = smoothstep(0.42, 0.85, closeS);
    const fov = baseFov + lerp(CLOSE_FOV, CLOSE_FOV_WIDE, wide) * closeE;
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
      if (instant) lookS.copy(look);
      else lookS.lerp(look, damp(14, dt));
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
      lerp(CLOSE_RAISE, CLOSE_RAISE_WIDE, wide) * closeE;
    // tilt wanted by the situation: a wall / a trap ahead tips the view down a little
    let pitch = PITCH_OPEN + Math.max(wallK * 9 * DEG, peekK * 9 * DEG);
    // tilt needed to keep Pebble in frame from this close
    const need = Math.atan2(hc - bodyY, d) - halfFov * frameK;
    if (need > pitch) pitch = need;
    if (pitch > cap) {
      pitch = cap;
      // too steep: come down instead (never below his head)
      hc = Math.max(1.25 + hop, Math.min(hc, bodyY + d * Math.tan(cap + halfFov * frameK)));
    }
    if (instant) {
      pitchS = pitch;
      heightS = hc;
    } else {
      // tip down / come down quickly when the walls close in (Pebble must not slip out of frame), relax slowly
      pitchS += (pitch - pitchS) * damp(pitch > pitchS ? 28 : 6, dt);
      heightS += (hc - heightS) * damp(hc < heightS ? 18 : lerp(6, 24, closeE), dt);
    }
    const camY = lerp(heightS, HERO_H + hop, he) + inp.lift + HERO_ARC * Math.sin(Math.PI * he) * close;
    pos.set(inp.x + bx * d + rx * sh, camY, inp.z + bz * d + rz * sh);
    // aim at a point a little ahead of Pebble on his own heading: he stays in frame through
    // corners (the camera is still back in the corridor he came from) and the view leads into turns
    const lead = Math.min(ahead * (1 - close) * (1 - close) * 0.6 + 0.5, Math.max(0.5, front - 0.4));
    const ax = inp.x - Math.sin(inp.yaw) * lead + rx * sh * 0.5 - pos.x;
    const az = inp.z - Math.cos(inp.yaw) * lead + rz * sh * 0.5 - pos.z;
    const aim = Math.atan2(ax, az);
    // (a hurried swing takes the aim with it, or he would slide out of the picture)
    aimS = instant ? aim : aimS + wrapAngle(aim - aimS) * damp(lerp(12, 32, pushS), dt);
    const reach = 6;
    const lx = pos.x + Math.sin(aimS) * reach * Math.cos(pitchS);
    const ly = pos.y - Math.sin(pitchS) * reach;
    const lz = pos.z + Math.cos(aimS) * reach * Math.cos(pitchS);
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
      const half = (size * CELL) / 2 + 0.8;
      const t = Math.tan((baseFov * Math.PI) / 360);
      const h = Math.max(half / t, half / (t * Math.max(0.3, aspect))) + 3.4;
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
    debug: () => ({ dist, pitch: pitchS, height: heightS, fov: camera.fov }),
  };
};
