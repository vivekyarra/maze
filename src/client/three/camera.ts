// Third-person follow camera with wall clamping, eased yaw (side views in turns),
// action side-angles, ghost glides and a top-down overview blend.
import { PerspectiveCamera, Vector3 } from 'three';
import type { Grid } from '../engine/grid';
import { CELL, clamp, damp, easeInOut, lerp, wrapAngle } from './constants';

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
  back?: number;
  lookAhead?: number;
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
};

export const BACK = 3.9;
const HEIGHT = 2.05;
const LOOK_AHEAD = 3.6;
const LOOK_Y = 0.85;
/** Over-the-shoulder lateral offset (units, to the right). */
const SHOULDER = 0.3;

export const createCameraRig = (camera: PerspectiveCamera): CameraRig => {
  let yaw = 0;
  let dist = BACK;
  let sideK = 0;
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

  const clampDist = (x: number, z: number, bx: number, bz: number, grid: Grid | null, want: number): number => {
    if (!grid) return want;
    const step = 0.06;
    for (let d = 0.3; d <= want; d += step) {
      if (!grid.pointFree(x + bx * d, z + bz * d, 0.18)) return Math.max(0.35, d - step);
    }
    return want;
  };

  const compute = (dt: number, inp: FollowInput, grid: Grid | null, reduced: boolean, instant: boolean): void => {
    const sideTarget = inp.side * (reduced ? 0.12 : 0.42);
    sideK = instant ? sideTarget : sideK + (sideTarget - sideK) * damp(5, dt);
    const yawTarget = inp.yaw + sideK;
    yaw = instant ? yawTarget : yaw + wrapAngle(yawTarget - yaw) * damp(5.5, dt);
    const bx = Math.sin(yaw);
    const bz = Math.cos(yaw);
    const want = inp.back ?? BACK;
    const ahead = inp.lookAhead ?? LOOK_AHEAD;
    const maxD = inp.noClip ? want : clampDist(inp.x, inp.z, bx, bz, grid, want);
    if (instant) dist = maxD;
    else if (maxD < dist) dist += (maxD - dist) * damp(22, dt);
    else dist += (maxD - dist) * damp(3.5, dt);
    const close = clamp((want - dist) / want, 0, 1);
    // crane up when the walls push the camera in, so Pebble stays small and the path stays visible
    const raise = close * 3.0;
    // over-the-shoulder: shift right (fades out when cramped / in side views)
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    let sh = SHOULDER * (1 - close) * (1 - Math.abs(sideK) * 1.5);
    if (grid && !inp.noClip && sh > 0) {
      while (sh > 0.02 && !grid.pointFree(inp.x + bx * dist + rx * sh, inp.z + bz * dist + rz * sh, 0.18)) sh -= 0.04;
    }
    sh = Math.max(0, sh);
    pos.set(inp.x + bx * dist + rx * sh, HEIGHT + inp.hop * 0.35 + raise + inp.lift, inp.z + bz * dist + rz * sh);
    const ahead2 = ahead * (1 - close * 0.6);
    // look ahead mostly along the mascot's own heading (leads into turns)
    look.set(
      inp.x - (bx * 0.4 + Math.sin(inp.yaw) * 0.6) * ahead2 + rx * sh * 0.5,
      LOOK_Y + inp.hop * 0.5 - close * 0.4,
      inp.z - (bz * 0.4 + Math.cos(inp.yaw) * 0.6) * ahead2 + rz * sh * 0.5,
    );
    if (instant) lookS.copy(look);
    else lookS.lerp(look, damp(14, dt));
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
      const t = Math.tan((camera.fov * Math.PI) / 360);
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
  };
};
