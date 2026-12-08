// Grid-constrained continuous movement for the runner: speeds & ramps, buffered
// turns with smooth corner arcs, wall bumps, action windows and trap crossing.
// Pure logic (no three.js) so it can be reasoned about / tested in isolation.
import type { Cell, Dir, RunnerTrap } from '../../shared/maze/types';
import { opposite, turnLeft, turnRight } from '../../shared/maze/types';
import type { Action, TrapType } from '../../shared/rules';
import { ACTION_WINDOW, RUN_SPEED, WALK_SPEED } from '../../shared/rules';
import type { MoveMode } from './contract';
import type { Grid } from './grid';

export type ActionKind = Exclude<Action, 'none'>;

export type RunnerEvents = {
  firstMove: () => void;
  turned: (kind: 'arc' | 'pivot' | 'reverse') => void;
  bump: () => void;
  nope: () => void;
  action: (kind: ActionKind, armedTrapId: number | null) => void;
  /** A jump/roll pressed a little early was buffered for the trap ahead (it fires in the window). */
  queued: (kind: ActionKind) => void;
  enterCell: (c: Cell) => void;
  enterTrap: (trapId: number, action: Action) => void;
  die: (trapId: number, trueType: TrapType) => void;
  survive: (trapId: number) => void;
  escape: (path: Cell[]) => void;
  escapeArrived: () => void;
  freeze: () => void;
  modeChange: (mode: MoveMode) => void;
};

export type ActiveAction = {
  kind: ActionKind;
  armed: number | null;
  /** distance-based (armed) or time-based (free) progress */
  start: number;
  end: number;
  timeBased: boolean;
};

type Lock = { x: number; y: number; from: Dir; to: Dir; r: number };
type Pending = { x: number; y: number; to: Dir };
type TrapState = {
  id: number;
  x: number;
  y: number;
  action: Action;
  enteredAt: number;
  result: { survived: boolean; trueType: TrapType } | null;
  failed: boolean;
};

export type Runner = {
  reset: (start: Cell, dir: Dir) => void;
  update: (dt: number) => void;
  setMode: (m: MoveMode) => void;
  getMode: () => MoveMode;
  setHold: (holding: boolean, run: boolean) => void;
  isHolding: () => boolean;
  swipeTurn: (side: 'left' | 'right') => void;
  /**
   * Turn round on the spot, anywhere (mid-corridor too); refused only while crossing a trap.
   * `from` = the heading when the gesture began: a left/right turn the same stroke already made is
   * folded in (the result always faces opposite(from)).
   */
  turnBack: (from?: Dir) => void;
  doAction: (kind: ActionKind) => void;
  resolveTrap: (trapId: number, r: { survived: boolean; trueType: TrapType }) => void;
  failTrap: (trapId: number) => void;
  /** Visual position in cell units + facing yaw (radians, forward = -Z at 0). */
  visual: () => { x: number; y: number; tx: number; ty: number };
  /**
   * NOTE: `visual`, `takeSnap`, `action` and `nextTrapAhead` return shared scratch objects that the
   * next call overwrites (they are polled every frame: no garbage). Read them at once, never keep them.
   */
  /**
   * Consume the accumulated snap the renderer should smooth out: the jump in position (cell units)
   * and in velocity (cells/s) that pivots and turn-rounds made since the last call. Adding both to
   * an eased offset keeps the drawn Pebble continuous in place AND in speed (he carries his momentum
   * through the turn) while the logic turns at once.
   */
  takeSnap: () => { x: number; y: number; vx: number; vy: number };
  speed: () => number;
  runFrac: () => number;
  action: () => { kind: ActionKind | 'none'; u: number };
  waiting: () => boolean;
  nextTrapAhead: (maxDist: number) => { id: number; dist: number } | null;
  nextDecisionAhead: (maxDist: number) => number | null;
  windowTrap: () => number | null;
  cell: () => Cell;
  dir: () => Dir;
  place: (c: Cell, d: Dir) => void;
  isDead: () => boolean;
  isEscaped: () => boolean;
  path: () => Cell[];
};

export const ARC_R = 0.34;
const START_T = 0.42;
const BUMP_T = 0.19;
const ACC_UP = RUN_SPEED / 0.12;
const ACC_DOWN = RUN_SPEED / 0.1;
/**
 * A trap's verdict comes from the server. Pebble never stops at the trap's centre for it: he carries
 * on through the cell, easing off only if it is still out, and waits at this point past the centre
 * (cell units) only when it is very late. A death that lands past the centre eases him back onto it.
 */
const TRAP_WAIT_T = 0.4;
const LATE_TURN = 0.16;
const BUFFER = 1.3;
/** A jump/roll pressed up to this many cells before a trap's near edge is buffered, not wasted. */
export const ACTION_BUFFER = 2.2;

const DXS = [0, 1, 0, -1];
const DYS = [-1, 0, 1, 0];
const dx = (d: Dir): number => DXS[d] ?? 0;
const dy = (d: Dir): number => DYS[d] ?? 0;

export const createRunner = (
  grid: Grid,
  traps: readonly RunnerTrap[],
  exit: Cell,
  ev: RunnerEvents,
): Runner => {
  const trapByCell = new Map<number, RunnerTrap>();
  for (const t of traps) trapByCell.set(t.y * grid.size + t.x, t);
  const trapAt = (x: number, y: number): RunnerTrap | undefined => trapByCell.get(y * grid.size + x);

  let cx = 0;
  let cy = 0;
  let dir: Dir = 0;
  let t = 0;
  let spd = 0;
  let odo = 0;
  let time = 0;
  let mode: MoveMode = 'stop';
  let holding = false;
  let holdRun = false;
  let holdBlocked = false;
  /** Walked into a wall: stand still (the chosen walk/run mode is kept) until the player turns. */
  let blocked = false;
  let queued: { kind: ActionKind; id: number } | null = null;
  let lock: Lock | null = null;
  let pending: Pending | null = null;
  let act: ActiveAction | null = null;
  let trap: TrapState | null = null;
  let holdAtCenter = false;
  let dead = false;
  let escaped = false;
  let escapeArrived = false;
  let frozen = false;
  let moved = false;
  let recoil = false;
  let lastRun = 0;
  let path: Cell[] = [];
  const snap = { x: 0, y: 0, vx: 0, vy: 0 };

  const open = (x: number, y: number, d: Dir): boolean => grid.open(x, y, d);
  const deadEnd = (x: number, y: number, d: Dir): boolean =>
    !open(x, y, d) && !open(x, y, turnLeft(d)) && !open(x, y, turnRight(d)) && open(x, y, opposite(d));

  const holdingEff = (): boolean => holding && !holdBlocked && !blocked;

  const modeSpeed = (): number => {
    if (blocked) return 0;
    if (mode === 'run' || (holdingEff() && holdRun)) return RUN_SPEED;
    if (mode === 'walk' || holdingEff()) return WALK_SPEED;
    return 0;
  };

  type Vis = { x: number; y: number; tx: number; ty: number };
  const visOut: Vis = { x: 0, y: 0, tx: 0, ty: 0 };
  const snapOut = { x: 0, y: 0, vx: 0, vy: 0 };
  const actOut: { kind: ActionKind | 'none'; u: number } = { kind: 'none', u: 0 };
  const aheadOut = { id: 0, dist: 0 };
  const visualRaw = (out: Vis = { x: 0, y: 0, tx: 0, ty: 0 }): Vis => {
    if (lock && lock.x === cx && lock.y === cy) {
      let u = -1;
      if (dir === lock.from && t < 0 && -t <= lock.r + 1e-6) u = (t + lock.r) / (2 * lock.r);
      else if (dir === lock.to && t >= 0 && t <= lock.r) u = (t + lock.r) / (2 * lock.r);
      if (u >= 0 && lock.r > 1e-4) {
        const p0x = cx - dx(lock.from) * lock.r;
        const p0y = cy - dy(lock.from) * lock.r;
        const p2x = cx + dx(lock.to) * lock.r;
        const p2y = cy + dy(lock.to) * lock.r;
        const a = (1 - u) * (1 - u);
        const b = 2 * u * (1 - u);
        const c = u * u;
        out.x = a * p0x + b * cx + c * p2x;
        out.y = a * p0y + b * cy + c * p2y;
        out.tx = 2 * (1 - u) * (cx - p0x) + 2 * u * (p2x - cx);
        out.ty = 2 * (1 - u) * (cy - p0y) + 2 * u * (p2y - cy);
        return out;
      }
    }
    out.x = cx + dx(dir) * t;
    out.y = cy + dy(dir) * t;
    out.tx = dx(dir);
    out.ty = dy(dir);
    return out;
  };

  const addSnap = (before: Vis): void => {
    // (`before` is its own object: the tangent of an arc is not unit length, hence the hypot)
    const bl = Math.hypot(before.tx, before.ty) || 1;
    const bvx = (before.tx / bl) * spd;
    const bvy = (before.ty / bl) * spd;
    const after = visualRaw();
    const al = Math.hypot(after.tx, after.ty) || 1;
    snap.x += before.x - after.x;
    snap.y += before.y - after.y;
    snap.vx += bvx - (after.tx / al) * spd;
    snap.vy += bvy - (after.ty / al) * spd;
  };

  const setModeInternal = (m: MoveMode): void => {
    if (mode === m) return;
    mode = m;
    ev.modeChange(m);
  };

  const reset = (start: Cell, d: Dir): void => {
    cx = start.x;
    cy = start.y;
    dir = d;
    // start a little forward of the centre so the camera has room in front of the entrance wall
    t = grid.open(cx, cy, d) ? START_T : 0;
    spd = 0;
    odo = 0;
    time = 0;
    mode = 'stop';
    holdBlocked = holding;
    blocked = false;
    queued = null;
    lock = null;
    pending = null;
    act = null;
    trap = null;
    holdAtCenter = false;
    dead = false;
    escaped = false;
    escapeArrived = false;
    frozen = false;
    moved = false;
    recoil = false;
    path = [{ x: cx, y: cy }];
    snap.x = 0;
    snap.y = 0;
    snap.vx = 0;
    snap.vy = 0;
  };

  const nextTrapAhead = (maxDist: number): { id: number; dist: number } | null => {
    let x = cx;
    let y = cy;
    let d = dir;
    let t0 = t;
    let acc = 0;
    const turnAt: Pending | null = lock ? { x: lock.x, y: lock.y, to: lock.to } : pending;
    for (let i = 0; i < 8; i++) {
      if (turnAt && turnAt.x === x && turnAt.y === y && t0 <= 0 && d !== turnAt.to) {
        acc += -t0;
        t0 = 0;
        d = turnAt.to;
      }
      if (!open(x, y, d)) return null;
      acc += 0.5 - t0;
      if (acc > maxDist) return null;
      x += dx(d);
      y += dy(d);
      t0 = -0.5;
      const tr = trapAt(x, y);
      if (tr) {
        aheadOut.id = tr.id;
        aheadOut.dist = acc;
        return aheadOut;
      }
    }
    return null;
  };

  /** Distance to the centre of the next junction/corner ahead (where a swipe matters). */
  const nextDecisionAhead = (maxDist: number): number | null => {
    let x = cx;
    let y = cy;
    let acc = t < 0 ? -t : 1 - t;
    if (t >= 0) {
      if (!open(x, y, dir)) return null;
      x += dx(dir);
      y += dy(dir);
    }
    for (let i = 0; i < 4 && acc <= maxDist; i++) {
      const side = open(x, y, turnLeft(dir)) || open(x, y, turnRight(dir));
      if (side) return acc;
      if (!open(x, y, dir)) return null;
      x += dx(dir);
      y += dy(dir);
      acc += 1;
    }
    return null;
  };

  const startAction = (kind: ActionKind): void => {
    if (dead || escaped || frozen || holdAtCenter) return;
    const ahead = trap ? null : nextTrapAhead(ACTION_WINDOW);
    // a touch early? remember it and fire the moment the trap comes into range
    const early = ahead || trap || spd <= 0.4 ? null : nextTrapAhead(ACTION_BUFFER);
    if (act) {
      // an armed action can't be interrupted; a free hop can be upgraded to an armed one
      if (act.armed !== null || !ahead) return;
    }
    if (ahead) {
      queued = null;
      act = { kind, armed: ahead.id, start: odo, end: odo + ahead.dist + 1.0, timeBased: false };
      if (!moved) {
        moved = true;
        ev.firstMove();
      }
    } else if (early) {
      queued = { kind, id: early.id };
      ev.queued(kind);
      return;
    } else {
      act = { kind, armed: null, start: time, end: time + (kind === 'jump' ? 0.55 : 0.62), timeBased: true };
    }
    ev.action(kind, act.armed);
  };

  const actionU = (): number => {
    if (!act) return 0;
    const span = act.end - act.start;
    const cur = act.timeBased ? time : odo;
    return span > 0 ? Math.min(1, Math.max(0, (cur - act.start) / span)) : 1;
  };

  const pivot = (to: Dir, kind: 'pivot' | 'reverse'): void => {
    const before = visualRaw();
    dir = to;
    t = 0;
    lock = null;
    pending = null;
    recoil = false;
    blocked = false;
    holdBlocked = false;
    addSnap(before);
    ev.turned(kind);
  };

  const setPending = (x: number, y: number, to: Dir): void => {
    pending = { x, y, to };
    tryLock();
  };

  const tryLock = (): void => {
    if (!pending || pending.x !== cx || pending.y !== cy) return;
    if (pending.to === opposite(dir)) return; // reversals happen at the centre
    if (t < 0 && -t <= ARC_R + 1e-6) {
      lock = { x: cx, y: cy, from: dir, to: pending.to, r: Math.max(-t, 0.0001) };
      pending = null;
    }
  };

  const swipeTurn = (side: 'left' | 'right'): void => {
    if (dead || escaped || frozen || holdAtCenter) return;
    const want = side === 'left' ? turnLeft(dir) : turnRight(dir);
    const standing = spd < 0.4 && !(act && act.armed !== null);
    // already turning here: re-target
    if (lock && lock.x === cx && lock.y === cy && t < 0) {
      if (open(cx, cy, want)) lock.to = want;
      return;
    }
    if (standing) {
      if (open(cx, cy, want)) {
        pivot(want, 'pivot');
        return;
      }
      if (deadEnd(cx, cy, dir)) {
        pivot(opposite(dir), 'reverse');
        return;
      }
    } else {
      if (t < -0.02) {
        if (open(cx, cy, want)) {
          setPending(cx, cy, want);
          return;
        }
        if (deadEnd(cx, cy, dir)) {
          setPending(cx, cy, opposite(dir));
          return;
        }
      } else {
        if (t <= LATE_TURN && open(cx, cy, want)) {
          pivot(want, 'pivot');
          return;
        }
        if (deadEnd(cx, cy, dir)) {
          const before = visualRaw();
          dir = opposite(dir);
          t = -t;
          lock = null;
          pending = null;
          blocked = false;
          holdBlocked = false;
          addSnap(before);
          ev.turned('reverse');
          return;
        }
      }
    }
    // buffer for the next cell
    if (open(cx, cy, dir)) {
      const nx = cx + dx(dir);
      const ny = cy + dy(dir);
      if (1 - t <= BUFFER) {
        if (open(nx, ny, want)) {
          setPending(nx, ny, want);
          return;
        }
        if (deadEnd(nx, ny, dir)) {
          setPending(nx, ny, opposite(dir));
          return;
        }
      }
    }
    ev.nope();
  };

  const turnBack = (from?: Dir): void => {
    // Not while a trap is being crossed (its cell, or an armed jump/roll about to land on it).
    if (dead || escaped || frozen || holdAtCenter || trap || (act && act.armed !== null)) {
      ev.nope();
      return;
    }
    const target = opposite(from ?? dir);
    if (dir === target && lock === null && (pending === null || pending.to === dir)) {
      // already turned round by the same stroke (a dead end does that itself)
      pending = null;
      return;
    }
    const before = visualRaw();
    if (dir === opposite(target)) {
      // Same position, opposite heading: x = c + d * t is unchanged when both d and t flip.
      dir = target;
      t = -t;
    } else {
      // The stroke's left/right already pivoted (or is mid-corner): finish facing back from here.
      dir = target;
      t = 0;
    }
    lock = null;
    pending = null;
    queued = null;
    recoil = false;
    blocked = false;
    holdBlocked = false;
    addSnap(before);
    ev.turned('reverse');
  };

  const onCenter = (): boolean => {
    // returns false to stop the step loop
    if (lock && lock.x === cx && lock.y === cy && dir === lock.from) {
      dir = lock.to;
      ev.turned('arc');
    } else if (pending && pending.x === cx && pending.y === cy) {
      const before = visualRaw();
      const rev = pending.to === opposite(dir);
      dir = pending.to;
      pending = null;
      addSnap(before);
      ev.turned(rev ? 'reverse' : 'pivot');
    }
    if (escaped) {
      escapeArrived = true;
      spd = 0;
      ev.escapeArrived();
      return false;
    }
    if (trap && trap.x === cx && trap.y === cy) {
      // verdict already here: play it now; otherwise keep going, it catches up inside the cell
      return trap.result ? settleTrap() : true;
    }
    return true;
  };

  /** In the trap's own cell, past its centre, still waiting for the verdict. */
  const awaitingPastCenter = (): boolean =>
    trap !== null && trap.result === null && trap.x === cx && trap.y === cy && t >= 0;

  const settleTrap = (): boolean => {
    if (!trap || !trap.result) return true;
    const { survived, trueType } = trap.result;
    const id = trap.id;
    holdAtCenter = false;
    trap = null;
    if (survived) {
      ev.survive(id);
      return true;
    }
    if (t > 0) {
      // the verdict landed after he passed the centre: the death plays on the trap itself
      const before = visualRaw();
      t = 0;
      addSnap(before);
    }
    dead = true;
    spd = 0;
    act = null;
    setModeInternal('stop');
    ev.die(id, trueType);
    return false;
  };

  const enterNext = (): void => {
    cx += dx(dir);
    cy += dy(dir);
    t = -0.5;
    lock = null;
    if (pending && pending.x === cx && pending.y === cy && !open(cx - dx(dir), cy - dy(dir), dir)) pending = null;
    path.push({ x: cx, y: cy });
    ev.enterCell({ x: cx, y: cy });
    const tr = trapAt(cx, cy);
    if (tr) {
      const a: Action = act && act.armed === tr.id ? act.kind : 'none';
      trap = { id: tr.id, x: cx, y: cy, action: a, enteredAt: time, result: null, failed: false };
      ev.enterTrap(tr.id, a);
    }
    if (cx === exit.x && cy === exit.y && !escaped) {
      escaped = true;
      setModeInternal('stop');
      ev.escape(path.map((c) => ({ x: c.x, y: c.y })));
    }
    tryLock();
  };

  const update = (dt: number): void => {
    time += dt;
    if (frozen || dead) {
      spd = 0;
      return;
    }
    if (holdAtCenter && trap) {
      if (trap.failed) {
        frozen = true;
        ev.freeze();
        return;
      }
      if (trap.result) {
        if (!settleTrap()) return;
      } else {
        return;
      }
    } else if (trap && trap.result && trap.x === cx && trap.y === cy && t >= 0) {
      // the verdict caught up with him after the centre, on the move
      if (!settleTrap()) return;
    }
    // target speed
    let target = modeSpeed();
    if (act && act.armed !== null) target = Math.max(target, WALK_SPEED);
    // Inside a trap cell Pebble is committed: he always carries on to its centre, where the verdict
    // plays. (Releasing a hold — or the UI disabling input the moment the server says "dead" — must
    // never leave him parked halfway in, waiting for a death that only plays at the centre.)
    if (trap) target = Math.max(target, WALK_SPEED);
    // verdict still out past the centre: ease off towards the wait point rather than stop dead there
    if (awaitingPastCenter()) target = Math.min(target, 0.8 + 8 * Math.max(0, TRAP_WAIT_T - t));
    if (escaped) target = escapeArrived ? 0 : WALK_SPEED;
    if (target > spd) spd = Math.min(target, spd + ACC_UP * dt);
    else spd = Math.max(target, spd - ACC_DOWN * dt);
    if (spd > 0.05 && !moved) {
      moved = true;
      ev.firstMove();
    }
    if (target > 0) lastRun = target >= RUN_SPEED ? 1 : 0;

    // bump recoil back to the centre
    if (recoil) {
      if (target > 0) recoil = false;
      else if (t > 0) t = Math.max(0, t - dt * 1.4);
      else recoil = false;
    }

    let remaining = spd * dt;
    for (let guard = 0; guard < 6 && remaining > 1e-7; guard++) {
      tryLock();
      let dEvent: number;
      let kind: 'lock' | 'center' | 'edge' | 'bump' | 'wait';
      if (t < 0) {
        const pend = pending && pending.x === cx && pending.y === cy && pending.to !== opposite(dir);
        if (pend && t < -ARC_R) {
          dEvent = -ARC_R - t;
          kind = 'lock';
        } else {
          dEvent = -t;
          kind = 'center';
        }
      } else if (awaitingPastCenter()) {
        dEvent = TRAP_WAIT_T - t;
        kind = 'wait';
      } else if (open(cx, cy, dir) && !escaped) {
        dEvent = 0.5 - t;
        kind = 'edge';
      } else {
        dEvent = BUMP_T - t;
        kind = 'bump';
      }
      if (dEvent < 0) dEvent = 0;
      const step = Math.min(remaining, dEvent);
      t += step;
      odo += step;
      remaining -= step;
      if (step < dEvent - 1e-9) break;
      if (kind === 'lock') {
        t = -ARC_R;
        tryLock();
      } else if (kind === 'center') {
        t = 0;
        if (!onCenter()) break;
      } else if (kind === 'wait') {
        // a very late verdict: wait here (the action holds its pose) until it lands
        t = TRAP_WAIT_T;
        holdAtCenter = true;
        break;
      } else if (kind === 'edge') {
        enterNext();
      } else {
        t = BUMP_T;
        remaining = 0;
        if (spd > 0.2 && !escaped) {
          spd = 0;
          recoil = true;
          blocked = true;
          ev.bump();
        } else {
          spd = 0;
        }
      }
    }
    if (act && actionU() >= 1) act = null;
    // buffered jump/roll: fire as soon as its trap is in range, forget it if the trap is no longer ahead
    if (queued && !act && !trap) {
      const q = queued;
      const near = nextTrapAhead(ACTION_BUFFER + 0.5);
      if (!near || near.id !== q.id) queued = null;
      else if (near.dist <= ACTION_WINDOW) {
        queued = null;
        startAction(q.kind);
      }
    } else if (queued && (trap || dead)) queued = null;
  };

  return {
    reset,
    update,
    setMode: (m) => {
      mode = m;
      blocked = false;
      if (m !== 'stop') recoil = false;
    },
    getMode: () => mode,
    setHold: (h, run) => {
      const wasHolding = holding;
      holding = h;
      holdRun = run;
      if (!h) holdBlocked = false;
      else if (!wasHolding) blocked = false;
    },
    isHolding: () => holdingEff(),
    swipeTurn,
    turnBack,
    doAction: startAction,
    resolveTrap: (id, r) => {
      if (trap && trap.id === id) trap.result = r;
    },
    failTrap: (id) => {
      if (trap && trap.id === id) trap.failed = true;
    },
    visual: () => visualRaw(visOut),
    takeSnap: () => {
      snapOut.x = snap.x;
      snapOut.y = snap.y;
      snapOut.vx = snap.vx;
      snapOut.vy = snap.vy;
      snap.x = 0;
      snap.y = 0;
      snap.vx = 0;
      snap.vy = 0;
      return snapOut;
    },
    speed: () => spd,
    runFrac: () => (spd > WALK_SPEED ? Math.min(1, (spd - WALK_SPEED) / (RUN_SPEED - WALK_SPEED)) : lastRun * 0),
    action: () => {
      actOut.kind = act ? act.kind : 'none';
      actOut.u = actionU();
      return actOut;
    },
    waiting: () => holdAtCenter,
    nextTrapAhead,
    nextDecisionAhead,
    windowTrap: () => {
      if (dead || escaped || trap) return null;
      const a = nextTrapAhead(ACTION_WINDOW);
      return a ? a.id : null;
    },
    cell: () => ({ x: cx, y: cy }),
    dir: () => dir,
    place: (c, d) => {
      cx = c.x;
      cy = c.y;
      dir = d;
      t = 0;
      spd = 0;
      lock = null;
      pending = null;
      act = null;
      trap = null;
      holdAtCenter = false;
    },
    isDead: () => dead,
    isEscaped: () => escaped,
    path: () => path.map((c) => ({ x: c.x, y: c.y })),
  };
};
