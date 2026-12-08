// The 3D engine: wires scene, maze, mascot, traps, bubbles, camera, input and the
// runner logic together behind the `Engine` contract.
import { Vector3 } from 'three';
import type { Cell, Dir, RunnerMaze, Trap } from '../../shared/maze/types';
import { opposite, turnLeft, turnRight } from '../../shared/maze/types';
import type { TrapType } from '../../shared/rules';
import { RUN_SPEED, WALK_SPEED } from '../../shared/rules';
import { createBubbles } from '../three/bubbles';
import { BACK, CAM_HEIGHT, createCameraRig, overviewHeight, type FollowInput } from '../three/camera';
import {
  CELL,
  RUN_SIGHT_CELLS,
  WALL_H,
  clamp,
  damp,
  dirOf,
  dirX,
  dirZ,
  easeInOut,
  lerp,
  wrapAngle,
  yawOfDir,
  yawOfVec,
} from '../three/constants';
import { buildMaze3D, type Maze3D } from '../three/maze3d';
import { createMascot, type MascotPose } from '../three/mascot';
import { createMiniMap } from '../three/minimap';
import {
  createParticles,
  SHAPE_CHUNK,
  SHAPE_CONFETTI,
  SHAPE_LEAF,
  SHAPE_SMOKE,
  SHAPE_SOFT,
  SHAPE_STAR,
  type ParticleShape,
  type ParticleSpec,
} from '../three/particles';
import { createSceneKit, FOG_FAR, FOG_NEAR } from '../three/scene';
import { createTraps, type TrapsView } from '../three/traps3d';
import { createKeyboardInput } from '../input/keyboard';
import { createPointerInput } from '../input/touch';
import type { CreateEngine, Engine, HintKind, MoveMode } from './contract';
import { settle, type Ease } from './ease';
import { createGrid, type Grid } from './grid';
import { createGovernor, initialTier, pixelRatioFor, tierAt, TIERS, type DeviceHints } from './quality';
import { createRunner, type Runner } from './runner';

/** Dev/test-only hooks (sandbox, automated checks). Not part of the UI contract. */
export type EngineDebug = {
  teleport: (c: Cell, d: Dir) => void;
  turn: (side: 'left' | 'right') => void;
  act: (kind: 'jump' | 'roll') => void;
  /** U-turn (the U-shaped swipe). */
  turnBack: () => void;
  /** Walk / run / stop, as the HUD buttons do. */
  mode: (m: MoveMode) => void;
  /** Motion probe: Pebble's world position and yaw, the camera's world position and the yaw / pitch it looks along. */
  probe: () => { x: number; z: number; yaw: number; camX: number; camY: number; camZ: number; camYaw: number; camPitch: number };
  /** The loaded maze's walls (per-cell open bit mask), start cell and heading. */
  maze: () => { size: number; open: number[]; start: Cell; startDir: Dir; traps: Cell[] } | null;
  state: () => {
    cell: Cell;
    dir: Dir;
    /** Visual position in cell units. */
    pos: { x: number; y: number };
    speed: number;
    mode: MoveMode;
    dead: boolean;
    escaped: boolean;
    fps: number;
    pixelRatio: number;
    /** Simulated seconds since the run started. */
    simTime: number;
  };
  /** renderer.info for the last frame (all passes, shadow pass included). */
  info: () => { calls: number; triangles: number; geometries: number; textures: number; programs: number };
  /** Adaptive quality state. */
  quality: () => { tier: number; name: string; scale: number; locked: boolean; pixelRatio: number };
  /** Pin a quality tier (0..3), or null for adaptive. */
  lockQuality: (tier: number | null) => void;
  /** true: the frame loop stops advancing on its own; drive it with step(). */
  setManual: (on: boolean) => void;
  /** Advance the whole engine by n fixed steps of dt seconds and draw the last one. */
  step: (dt: number, n?: number) => void;
  /** Follow camera: distance behind Pebble, downward pitch (rad), height, world position. */
  camera: () => { dist: number; pitch: number; height: number; x: number; y: number; z: number };
  /** Pin the camera at [x, y, z] looking at [lx, ly, lz] (A/B stills); null releases it. */
  pose: (p: readonly number[] | null) => void;
  /** Gait probe: world position of each foot (x, y, z) and whether it is planted. */
  feet: () => { x: number; y: number; z: number; planted: boolean }[];
};
export const engineDebug = new WeakMap<Engine, EngineDebug>();

/** The shadow frustum reaches this far behind Pebble (the camera sits 4 to 5 units back). */
const SHADOW_BEHIND = 9;
const DEATH_TOTAL = 1.5;
const CELEBRATION = 2.9;
const CELEBRATION_REDUCED = 1.6;
/**
 * Turns are eased springs (rate 1/s; within 5 % after 4.74 / rate seconds), never a snap:
 * a quarter turn on the spot or a late swipe takes about 0.18 s, turning right round about 0.3 s,
 * and the heading of a corner arc is followed closely.
 */
const TURN_W = 26;
const TURN_BACK_W = 16;
const TURN_TRACK_W = 34;
/** The same for where he is drawn: he carries his momentum through a pivot / turn-round and eases onto the new line. */
const SLIDE_W = 12;
/** ...but the eased offset never carries him further than this (cells) from a cell centre towards a wall. */
const SLIDE_WALL = 0.25;

type Glide = {
  fromX: number;
  fromZ: number;
  fromYaw: number;
  toX: number;
  toZ: number;
  toYaw: number;
  t: number;
  dur: number;
  resolve: () => void;
  cell: Cell;
  dir: Dir;
};

export const createEngine: CreateEngine = (container, callbacks) => {
  const kit = createSceneKit(container);
  const { renderer, scene, camera } = kit;
  // (room for three overlapping confetti volleys: the paper of the first is still falling when the last goes off)
  const additive = createParticles(120, true);
  const soft = createParticles(150, false);
  scene.add(additive.points, soft.points);
  const mascot = createMascot();
  scene.add(mascot.root);
  const rig = createCameraRig(camera);
  const bubbles = createBubbles();
  scene.add(bubbles.group);
  const minimap = createMiniMap();

  let maze: RunnerMaze | null = null;
  let grid: Grid | null = null;
  let maze3d: Maze3D | null = null;
  let traps: TrapsView | null = null;
  let runner: Runner | null = null;

  let paused = false;
  let hidden = document.visibilityState === 'hidden';
  let disposed = false;
  let inputEnabled = true;
  let reduced = false;
  let raf = 0;
  let last = 0;
  let simTime = 0;
  let runToken = 0;
  let loadToken = 0;
  let compiled = false;
  let ready: Promise<void> = Promise.resolve();
  let running = false; // a run is active (startRun called, not finished)

  // visual state
  let yawS = 0;
  let yawRate = 0;
  /** yawS minus the heading he is turning to, easing to 0 */
  const yawOff: Ease = { x: 0, v: 0 };
  let yawW = TURN_TRACK_W;
  /** a pivot / turn-round happened since the last frame */
  let yawKick: 'pivot' | 'reverse' | null = null;
  /** drawn position minus the runner's (cells), easing to 0 */
  const offX: Ease = { x: 0, v: 0 };
  const offZ: Ease = { x: 0, v: 0 };
  let lastX = 0;
  let lastZ = 0;
  const mpos = new Vector3();

  // death / escape sequences
  let death: { t: number; trapId: number; trueType: TrapType; done: boolean } | null = null;
  /** volley = confetti volleys fired so far; orbit = where the celebration shot ends (rad off the exit axis, signed). */
  let escape: { t: number; arrived: boolean; done: boolean; flare: number; volley: number; from: number; orbit: number; lift: number; planned: boolean; cut: boolean } | null = null;

  // hints
  const usedHints = new Set<Exclude<HintKind, null>>();
  let hint: HintKind = null;
  let hintT = 0;
  const showHint = (h: HintKind): void => {
    if (h === hint) return;
    if (h) usedHints.add(h);
    hint = h;
    hintT = 0;
    callbacks.onHint(h);
  };

  // ghost
  let ghost = false;
  /** out of lives: the hero-shot Pebble is a ghost too */
  let spirit = false;
  /** CSS px at the top of the view covered by the HUD (bubbles stay below it) */
  let topInset = 0;
  let topInsetS = 0;
  let tint = 0;
  let truth: Map<number, TrapType> | null = null;
  let glide: Glide | null = null;
  let focusTrap: number | null = null;
  // hero shot: before a run the camera faces Pebble (he waves); it swings behind him on start
  let hero = 1;
  let peek = 0;
  // breadcrumbs of where Pebble has just been: the follow camera sits back along this trail
  // (fixed ring buffer: no per-frame garbage)
  const TRAIL_N = 40;
  const trailX = new Float32Array(TRAIL_N);
  const trailZ = new Float32Array(TRAIL_N);
  let trailHead = 0; // next write slot
  let trailLen = 0;
  const TRAIL_BACK = 3.5;
  const NO_YAW = Number.NaN;
  /** True when the camera could sit anywhere on the straight line from Pebble to (bx, bz). */
  const rayFree = (bx: number, bz: number, margin: number): boolean => {
    if (!grid) return true;
    const dx = bx - mpos.x;
    const dz = bz - mpos.z;
    const len = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(len / 0.14));
    for (let i = 2; i <= steps; i++) {
      const f = i / steps;
      if (!grid.pointFree(mpos.x + dx * f, mpos.z + dz * f, margin)) return false;
    }
    return true;
  };
  /**
   * Yaw towards the furthest point (up to TRAIL_BACK units) back along the trail that the camera
   * can reach in a straight line: round a corner it stays in the corridor Pebble came from only
   * while the inner corner post is not in the way, then swings in behind him. NaN = no usable trail.
   */
  const trailYaw = (): number => {
    const fat = trailReach(0.4);
    if (!Number.isNaN(fat)) return fat;
    // between two turns in a row: a tighter line past the corner post (one that still shows his arms)...
    const slim = trailReach(0.32);
    if (!Number.isNaN(slim)) return slim;
    // ...or, failing that, one that only just clears the post
    return trailReach(0.24);
  };
  const trailReach = (margin: number): number => {
    let px = mpos.x;
    let pz = mpos.z;
    let acc = 0;
    let bestX = 0;
    let bestZ = 0;
    let bestAcc = 0;
    // the first hidden point after the best one: the edge of what the camera can reach lies between them
    let edgeX = 0;
    let edgeZ = 0;
    let edge = false;
    for (let k = 1; k <= trailLen; k++) {
      const i = (trailHead - k + TRAIL_N * 2) % TRAIL_N;
      let qx = trailX[i] ?? 0;
      let qz = trailZ[i] ?? 0;
      const seg = Math.hypot(qx - px, qz - pz);
      const last = acc + seg >= TRAIL_BACK && seg > 1e-6;
      if (last) {
        const f = (TRAIL_BACK - acc) / seg;
        qx = px + (qx - px) * f;
        qz = pz + (qz - pz) * f;
      }
      acc = last ? TRAIL_BACK : acc + seg;
      if (acc > 0.5) {
        if (rayFree(qx, qz, margin)) {
          bestX = qx;
          bestZ = qz;
          bestAcc = acc;
          edge = false;
        } else if (bestAcc > 0 && !edge) {
          edgeX = qx;
          edgeZ = qz;
          edge = true;
        }
      }
      if (last) break;
      px = qx;
      pz = qz;
    }
    // short trail (start of a run, just turned on the spot): only trust it once it has some length
    if (bestAcc <= 1.2) return NO_YAW;
    if (edge) {
      // crumbs are 0.18 apart: home in on the edge, so the yaw glides instead of stepping crumb by crumb
      for (let n = 0; n < 4; n++) {
        const mx = (bestX + edgeX) / 2;
        const mz = (bestZ + edgeZ) / 2;
        if (rayFree(mx, mz, margin)) {
          bestX = mx;
          bestZ = mz;
        } else {
          edgeX = mx;
          edgeZ = mz;
        }
      }
    }
    return Math.atan2(bestX - mpos.x, bestZ - mpos.z);
  };
  const dropTrail = (): void => {
    trailLen = 0;
    trailHead = 0;
  };
  const pushTrail = (x: number, z: number): void => {
    if (trailLen > 0) {
      const i = (trailHead - 1 + TRAIL_N) % TRAIL_N;
      if (Math.hypot((trailX[i] ?? 0) - x, (trailZ[i] ?? 0) - z) <= 0.18) return;
    }
    trailX[trailHead] = x;
    trailZ[trailHead] = z;
    trailHead = (trailHead + 1) % TRAIL_N;
    if (trailLen < TRAIL_N) trailLen++;
  };

  // input sources
  let pointerHold = false;
  let keyHold = false;
  let keyRun = false;
  const pushHold = (): void => {
    if (!runner) return;
    runner.setHold(pointerHold || keyHold, keyRun);
    callbacks.onMoveModeChange(runner.getMode(), runner.isHolding());
  };
  const canAct = (): boolean => inputEnabled && !ghost && running && !!runner;

  let strokeFrom: Dir | null = null;
  const pointer = createPointerInput(renderer.domElement, {
    onSwipe: (d) => {
      if (!canAct() || !runner) return;
      if (d === 'left' || d === 'right') {
        // a 'back' from the same stroke (long or U-shaped swipe) turns round from this heading
        strokeFrom = runner.dir();
        runner.swipeTurn(d);
      } else if (d === 'back') {
        runner.turnBack(strokeFrom ?? undefined);
        strokeFrom = null;
      } else runner.doAction(d === 'up' ? 'jump' : 'roll');
    },
    onHoldChange: (h) => {
      pointerHold = h;
      pushHold();
    },
  });
  const keyboard = createKeyboardInput({
    onHoldChange: (h, run) => {
      keyHold = h;
      keyRun = run;
      pushHold();
    },
    onTurn: (d) => {
      if (canAct()) runner?.swipeTurn(d);
    },
    onTurnBack: () => {
      if (canAct()) runner?.turnBack();
    },
    onJump: () => {
      if (canAct()) runner?.doAction('jump');
    },
    onRoll: () => {
      if (canAct()) runner?.doAction('roll');
    },
    onPause: () => callbacks.onPauseRequest(),
  });

  // ---------- particles helpers ----------
  type BurstOpts = { speed: number; up: number; life: number; size: number; gravity: number; drag?: number; grow?: number; shape?: ParticleShape };
  const spec: ParticleSpec = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, size: 0, color: '#ffffff', gravity: 0, drag: 0, grow: 1, shape: SHAPE_SOFT };
  /** adaptive quality: fewer particles per burst on slow devices */
  let particleK = 1;
  /** (bx, bz): a push added to every particle (a cannon aimed that way); 0 = an even ring. */
  const burst = (count: number, x: number, y: number, z: number, colors: readonly string[], opts: BurstOpts, sys = soft, bx = 0, bz = 0): void => {
    const n = Math.max(1, Math.round(count * particleK));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = opts.speed * (0.4 + Math.random() * 0.6);
      spec.x = x + (Math.random() - 0.5) * 0.2;
      spec.y = y + Math.random() * 0.1;
      spec.z = z + (Math.random() - 0.5) * 0.2;
      spec.vx = Math.cos(a) * sp + bx;
      spec.vy = opts.up * (0.5 + Math.random() * 0.7);
      spec.vz = Math.sin(a) * sp + bz;
      spec.life = opts.life * (0.7 + Math.random() * 0.5);
      spec.size = opts.size * (0.7 + Math.random() * 0.6);
      spec.color = colors[Math.floor(Math.random() * colors.length)] ?? '#ffffff';
      spec.gravity = opts.gravity;
      spec.drag = opts.drag ?? 1.5;
      spec.grow = opts.grow ?? 1;
      spec.shape = opts.shape ?? SHAPE_SOFT;
      sys.emit(spec);
    }
  };
  // colour sets and burst shapes live here once (nothing is allocated when a foot lands)
  const C_GRASS = ['#8fb85a', '#6e9a3e', '#b7d27e'];
  const C_LAND = ['#8fb85a', '#a9c873', '#7a6a4a'];
  const C_SMOKE = ['#4a4440', '#6b6560', '#2f2a27'];
  const C_SPARK = ['#ffb347', '#ff7a2a', '#ffd166'];
  const C_DIRT = ['#6b5238', '#8a6c48', '#5d8a34'];
  const C_LEAF = ['#7fae45', '#5c8f2e', '#a8d066'];
  const C_DUST = ['#cfcac2', '#e0dbd2'];
  const B_STEP: BurstOpts = { speed: 0.4, up: 0.4, life: 0.45, size: 0.09, gravity: 0.6, grow: 2 };
  const B_LAND: BurstOpts = { speed: 1.1, up: 0.5, life: 0.5, size: 0.12, gravity: 0.8, grow: 2.2 };
  const B_SMOKE: BurstOpts = { speed: 0.8, up: 1.3, life: 1.3, size: 0.32, gravity: -0.4, drag: 1.4, grow: 2.4, shape: SHAPE_SMOKE };
  const B_SPARK: BurstOpts = { speed: 1.6, up: 2, life: 0.7, size: 0.07, gravity: 2 };
  const B_DIRT: BurstOpts = { speed: 1.4, up: 1.6, life: 0.7, size: 0.13, gravity: 4, grow: 1.6, shape: SHAPE_CHUNK };
  const B_LEAF: BurstOpts = { speed: 1.6, up: 1.6, life: 1.0, size: 0.1, gravity: 2.5, shape: SHAPE_LEAF };
  const B_DUST: BurstOpts = { speed: 0.6, up: 0.6, life: 0.5, size: 0.1, gravity: 1.5, grow: 1.8 };

  mascot.onEvent((e, i) => {
    const { x, z } = mpos;
    if (e === 'step') {
      callbacks.onSfx('step', i);
      if (i > 0.7 && Math.random() < 0.5) {
        burst(2, x, 0.05, z, C_GRASS, B_STEP);
      }
    } else if (e === 'land' || e === 'dance-land') {
      burst(6, x, 0.05, z, C_LAND, B_LAND);
      if (e === 'dance-land') callbacks.onSfx('step', 1);
    } else if (e === 'puff') {
      burst(16, x, 0.6, z, C_SMOKE, B_SMOKE);
      burst(12, x, 0.5, z, C_SPARK, B_SPARK, additive);
    } else if (e === 'plop') {
      burst(14, x, 0.05, z, C_DIRT, B_DIRT);
    } else if (e === 'snag') {
      burst(12, x, 0.7, z, C_LEAF, B_LEAF);
    }
  });

  // ---------- sizing & adaptive quality ----------
  const deviceHints = (): DeviceHints => {
    const sw = window.screen?.width || window.innerWidth || 0;
    const sh = window.screen?.height || window.innerHeight || 0;
    const mem: unknown = Reflect.get(navigator, 'deviceMemory');
    let coarse = false;
    try {
      coarse = window.matchMedia('(pointer: coarse)').matches;
    } catch {
      /* ignore */
    }
    return {
      devicePixelRatio: window.devicePixelRatio || 1,
      screenMin: Math.min(sw, sh),
      screenMax: Math.max(sw, sh),
      cores: navigator.hardwareConcurrency || 0,
      memoryGb: typeof mem === 'number' ? mem : 0,
      coarsePointer: coarse,
    };
  };
  const governor = createGovernor(initialTier(deviceHints()));
  let viewH = 1;
  let pixelRatio = 1;
  // sight of the current quality tier (world units), and of the ghost overview of this maze
  let fogNear = FOG_NEAR;
  let fogFar = FOG_FAR;
  let grassFar = FOG_FAR;
  let shadowSpan = 0;
  let ovFogNear = 120;
  let ovFogFar = 200;
  /** Wide views get a longer lens: vertical field of view in degrees for an aspect ratio. */
  const fovFor = (aspect: number): number =>
    aspect <= 1 ? lerp(80, 73, clamp((aspect - 0.5) / 0.5, 0, 1)) : lerp(73, 67, clamp((aspect - 1) / 0.9, 0, 1));
  const resize = (): void => {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    viewH = h;
    pixelRatio = pixelRatioFor(tierAt(governor.tier()), window.devicePixelRatio || 1, w, h, governor.scale());
    kit.setSize(w, h, pixelRatio);
    camera.aspect = w / h;
    // tall phone screens get a wider lens so the corridor does not feel like a slot
    const fov = fovFor(w / h);
    camera.fov = fov;
    rig.setLens(fov);
    camera.updateProjectionMatrix();
    const s = (h * pixelRatio) / (2 * Math.tan((fov * Math.PI) / 360));
    additive.setScale(s);
    soft.setScale(s);
  };
  /** Push the current tier into every system that has a quality knob. */
  const applyQuality = (): void => {
    const t = tierAt(governor.tier());
    kit.setQuality(t.post);
    kit.setShadowMapSize(t.shadowMap);
    kit.setShadowSpan(t.shadowSpan);
    shadowSpan = t.shadowSpan;
    fogNear = t.fogNear;
    fogFar = t.fogFar;
    grassFar = t.grassFar;
    maze3d?.setDetail(t.grass, t.wallDetail, t.grassBlades);
    traps?.setDetail(t.particles);
    particleK = t.particles;
    resize();
  };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
  ro?.observe(container);
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  applyQuality();

  // ---------- runner events ----------
  const makeRunner = (m: RunnerMaze, g: Grid): Runner =>
    createRunner(g, m.traps, m.exit, {
      firstMove: () => {
        callbacks.onFirstMove();
        if (hint === 'move') showHint(null);
      },
      turned: (kind) => {
        // turning on the spot / doubling back: the camera should swing in behind the new heading
        if (kind === 'reverse' || (runner?.speed() ?? 0) < 0.4) dropTrail();
        if (kind !== 'arc') yawKick = kind === 'reverse' || yawKick === 'reverse' ? 'reverse' : 'pivot';
        callbacks.onSfx('turn', kind === 'arc' ? 0.5 : 0.7);
        if (hint === 'turn') showHint(null);
      },
      bump: () => {
        callbacks.onSfx('bump');
        mascot.bump();
        rig.shake(0.7);
        const fx = mpos.x - Math.sin(yawS) * 0.35;
        const fz = mpos.z - Math.cos(yawS) * 0.35;
        burst(5, fx, 0.4, fz, C_DUST, B_DUST);
        callbacks.onMoveModeChange(runner?.getMode() ?? 'stop', false);
      },
      nope: () => {
        callbacks.onSfx('nope');
        mascot.nope();
      },
      action: (kind, armedTrapId) => {
        callbacks.onSfx(kind);
        // an armed jump/roll can't change or turn away: ask for the verdict now, not at the trap
        if (armedTrapId !== null) callbacks.prefetchTrap?.(armedTrapId, kind);
      },
      queued: () => {
        callbacks.onSfx('turn', 0.4);
        mascot.brace();
      },
      enterCell: () => undefined,
      enterTrap: (id, action) => {
        if (hint === 'trap') showHint(null);
        const token = runToken;
        callbacks
          .resolveTrap(id, action)
          .then((r) => {
            if (token === runToken) runner?.resolveTrap(id, r);
          })
          .catch(() => {
            if (token === runToken) runner?.failTrap(id);
          });
      },
      die: (trapId, trueType) => {
        mascot.die(trueType);
        traps?.reveal(trapId, trueType);
        traps?.setWindow(null);
        callbacks.onSfx(trueType === 'fire' ? 'death-fire' : trueType === 'hole' ? 'death-hole' : 'death-thorns');
        callbacks.onSfx('reveal');
        if (!reduced) rig.shake(0.5);
        death = { t: 0, trapId, trueType, done: false };
        if (hint) showHint(null);
      },
      survive: () => undefined,
      escape: (path) => {
        callbacks.onEscape(path);
        escape = { t: 0, arrived: false, done: false, flare: 0, volley: 0, from: 0, orbit: 0, lift: 0, planned: false, cut: false };
        traps?.setWindow(null);
        if (hint) showHint(null);
      },
      escapeArrived: () => {
        if (escape) escape.arrived = true;
      },
      freeze: () => undefined,
      modeChange: (mode) => callbacks.onMoveModeChange(mode, runner?.isHolding() ?? false),
    });

  // ---------- public API ----------
  const disposeMaze = (): void => {
    if (maze3d) {
      scene.remove(maze3d.group);
      maze3d.dispose();
      maze3d = null;
    }
    rig.setPassable(null);
    if (traps) {
      scene.remove(traps.group);
      traps.dispose();
      traps = null;
    }
    bubbles.clear();
  };

  const load = (m: RunnerMaze): void => {
    disposeMaze();
    maze = m;
    grid = createGrid(m.size, m.open);
    maze3d = buildMaze3D(m, grid);
    // the ghost overview hangs higher over a bigger maze: haze and far plane stay clear of it
    // (the narrowest view the UI is ever given: a tall phone)
    const reach = overviewHeight(m.size, 0.3, 80) * 1.1;
    ovFogNear = Math.max(120, reach * 1.25);
    ovFogFar = ovFogNear + 80;
    kit.setViewDistance(reach * 1.5);
    scene.add(maze3d.group);
    traps = createTraps(m.traps, grid, additive);
    scene.add(traps.group);
    applyQuality();
    runner = makeRunner(m, grid);
    runner.reset(m.start, m.startDir);
    minimap.setMaze(m, grid);
    // Walls the camera may look through when Pebble has his back to them (an outer wall too: there
    // is only meadow behind it): never by the arches, never into (or out of) a trap cell.
    const g = grid;
    const keep = new Set(m.traps.map((t) => t.y * m.size + t.x));
    keep.add(m.start.y * m.size + m.start.x);
    keep.add(m.exit.y * m.size + m.exit.x);
    rig.setPassable((cx, cy, d) => {
      const nx = cx + dirX(d);
      const ny = cy + dirZ(d);
      if (!g.inside(cx, cy) || keep.has(cy * m.size + cx)) return false;
      return !g.inside(nx, ny) || !keep.has(ny * m.size + nx);
    });
    placeMascotAtRunner(true);
    // Compile every shader without freezing the page (KHR_parallel_shader_compile where available),
    // then draw the first frame. The frame loop idles until then.
    compiled = false;
    const token = ++loadToken;
    const done = (): void => {
      if (token !== loadToken || disposed) return;
      compiled = true;
      renderOnce();
    };
    ready = kit.compileAsync().then(done, done);
  };

  const placeMascotAtRunner = (snapCam: boolean): void => {
    if (!runner) return;
    const v = runner.visual();
    runner.takeSnap();
    offX.x = offX.v = offZ.x = offZ.v = 0;
    yawOff.x = yawOff.v = 0;
    yawKick = null;
    yawW = TURN_TRACK_W;
    dropTrail();
    mpos.set(v.x * CELL, 0, v.y * CELL);
    lastX = mpos.x;
    lastZ = mpos.z;
    yawS = yawOfDir(runner.dir());
    mascot.root.position.copy(mpos);
    mascot.root.rotation.y = yawS;
    if (snapCam) rig.snap(followInput(), grid);
  };

  const fi: FollowInput = {
    x: 0,
    z: 0,
    yaw: 0,
    hop: 0,
    side: 0,
    noClip: false,
    lift: 0,
    back: undefined,
    lookAhead: undefined,
    hero: 0,
    trailYaw: undefined,
    cine: false,
    peek: 0,
    moving: false,
    heading: 0,
  };
  /** Fills the shared follow-camera input for this frame (one object, reused). */
  const followInput = (): FollowInput => {
    fi.x = mpos.x;
    fi.z = mpos.z;
    fi.yaw = yawS;
    fi.hop = mascot.height();
    fi.hero = hero;
    fi.peek = peek;
    const ty = runner && running && !ghost && runner.speed() > 0.3 ? trailYaw() : NO_YAW;
    fi.trailYaw = Number.isNaN(ty) ? undefined : ty;
    fi.moving = !!runner && running && !ghost && runner.speed() > 0.3;
    fi.heading = runner ? yawOfDir(runner.dir()) : yawS;
    fi.sight = sightAhead();
    fi.side = 0;
    fi.noClip = false;
    fi.lift = 0;
    fi.cine = false;
    fi.back = undefined;
    fi.lookAhead = undefined;
    return fi;
  };

  /**
   * 0..1: Pebble is running down a long straight (so many open cells ahead of him on his heading).
   * The camera then looks further down the corridor; it lets go well before the next corner.
   */
  const sightAhead = (): number => {
    if (!runner || !grid || !running || ghost || death || escape) return 0;
    const spd = runner.speed();
    if (spd < WALK_SPEED * 0.6) return 0;
    const d = runner.dir();
    const c = runner.cell();
    let x = c.x;
    let y = c.y;
    let free = 0;
    while (free < RUN_SIGHT_CELLS + 1 && grid.open(x, y, d)) {
      x += dirX(d);
      y += dirZ(d);
      free++;
    }
    // (cells are counted from the one he is in: half a cell of slack either way)
    return clamp((free - 3.5) / (RUN_SIGHT_CELLS - 3.5), 0, 1) * clamp((spd - WALK_SPEED * 0.6) / (RUN_SPEED - WALK_SPEED * 0.6), 0.45, 1);
  };

  const startRun = (bs: readonly import('../../shared/api').Bubble[]): void => {
    if (!maze || !runner || !traps) return;
    runToken++;
    running = true;
    death = null;
    escape = null;
    simTime = 0;
    if (spirit) {
      spirit = false;
      mascot.setGhost(false);
    }
    runner.reset(maze.start, maze.startDir);
    runner.setHold(pointerHold || keyHold, keyRun);
    mascot.reset();
    traps.resetAll();
    bubbles.set(bs, (id) => traps?.position(id) ?? null);
    soft.clear();
    placeMascotAtRunner(hero <= 0);
    if (!usedHints.has('move')) showHint('move');
    callbacks.onMoveModeChange('stop', runner.isHolding());
  };

  // ---------- frame ----------
  const pose: MascotPose = { speed: 0, yawRate: 0, action: 'none', actionU: 0, hold: false, greet: false };

  const stepRun = (dt: number): void => {
    if (!runner || !maze || !grid) return;
    if (!escape || !escape.arrived) runner.update(dt);
    const v = runner.visual();
    // A pivot / turn-round moves the runner's line at once. The drawn Pebble carries on from where
    // he was, as fast as he was going, and eases onto the new line: no jump in place or in speed.
    const sn = runner.takeSnap();
    offX.x += sn.x;
    offX.v += sn.vx;
    offZ.x += sn.y;
    offZ.v += sn.vy;
    settle(offX, SLIDE_W, dt);
    settle(offZ, SLIDE_W, dt);
    if (offX.x !== 0 || offZ.x !== 0) {
      // (the carried momentum never takes him into a wall)
      const cx = Math.round(v.x + offX.x);
      const cy = Math.round(v.y + offZ.x);
      const fx = v.x + offX.x - cx;
      const fz = v.y + offZ.x - cy;
      if (Math.abs(fx) > SLIDE_WALL && fx * offX.x > 0 && !grid.open(cx, cy, fx > 0 ? 1 : 3)) {
        const cut = Math.min(Math.abs(offX.x), Math.abs(fx) - SLIDE_WALL) * Math.sign(fx);
        offX.x -= cut;
        if (offX.v * fx > 0) offX.v = 0;
      }
      if (Math.abs(fz) > SLIDE_WALL && fz * offZ.x > 0 && !grid.open(cx, cy, fz > 0 ? 2 : 0)) {
        const cut = Math.min(Math.abs(offZ.x), Math.abs(fz) - SLIDE_WALL) * Math.sign(fz);
        offZ.x -= cut;
        if (offZ.v * fz > 0) offZ.v = 0;
      }
    }
    const tx = (v.x + offX.x) * CELL;
    const tz = (v.y + offZ.x) * CELL;
    // ground actually covered this frame (cells/s): his feet keep step with it
    const gx = dt > 0 ? (tx - lastX) / (CELL * dt) : 0;
    const gz = dt > 0 ? (tz - lastZ) / (CELL * dt) : 0;
    const ground = Math.hypot(gx, gz);
    lastX = tx;
    lastZ = tz;
    mpos.set(tx, 0, tz);
    pushTrail(tx, tz);
    const spd = runner.speed();
    const targetYaw = spd > 0.05 || runner.action().kind !== 'none' ? yawOfVec(v.tx, v.ty) : yawOfDir(runner.dir());
    const prev = yawS;
    if (!runner.isDead() && !escape?.arrived) {
      // His facing is the heading plus an eased offset: round a corner arc it follows the curve; a
      // pivot or a turn-round (the heading jumps) becomes one quick, smooth spin.
      let e = wrapAngle(yawS - targetYaw);
      if (yawKick) {
        yawW = yawKick === 'reverse' ? TURN_BACK_W : TURN_W;
        if (Math.abs(e) > Math.PI - 0.05 && Math.abs(yawOff.v) < 1) {
          // right round: the side he spins to is chosen, not left to rounding (towards an opening
          // beside him, else over his left shoulder)
          const d = runner.dir();
          const c = runner.cell();
          const toRight = grid.open(c.x, c.y, turnLeft(d)) && !grid.open(c.x, c.y, turnRight(d));
          e = toRight ? Math.abs(e) : -Math.abs(e);
        }
        yawKick = null;
      } else if (yawW !== TURN_TRACK_W && Math.abs(e) < 0.03 && Math.abs(yawOff.v) < 0.5) yawW = TURN_TRACK_W;
      yawOff.x = e;
      settle(yawOff, yawW, dt);
      yawS = targetYaw + yawOff.x;
    }
    yawRate = lerp(yawRate, dt > 0 ? wrapAngle(yawS - prev) / dt : 0, damp(10, dt));
    const a = runner.action();
    // (standing but still easing back onto his line: he steps, never glides on planted feet)
    pose.speed = Math.max(spd, Math.min(ground, WALK_SPEED) * (spd < 0.4 ? 1 : 0));
    // (along the way he faces: turning round he back-pedals for a moment, then runs on)
    pose.ground = spd < 0.4 ? pose.speed : -(gx * Math.sin(yawS) + gz * Math.cos(yawS));
    pose.yawRate = yawRate;
    pose.action = a.kind;
    pose.actionU = a.u;
    pose.hold = runner.waiting();

    const near = running && !death && !escape ? runner.nextTrapAhead(2.4) : null;
    peek = near ? clamp(1.25 - near.dist / 2.4, 0, 1) : runner.waiting() ? 1 : 0;

    // hints
    if (running && !death && !escape) {
      hintT += dt;
      const ahead = runner.nextTrapAhead(2.6);
      if (ahead && !usedHints.has('trap') && hint !== 'move') showHint('trap');
      else if (!hint && !usedHints.has('turn') && usedHints.has('move') && runner.speed() > 0.1) {
        const dec = runner.nextDecisionAhead(1.4);
        if (dec !== null) showHint('turn');
      } else if (hint === 'turn' && hintT > 4) showHint(null);
      traps?.setWindow(runner.windowTrap());
    }
  };

  const stepDeath = (dtReal: number): number => {
    if (!death) return 1;
    death.t += dtReal;
    let scale = 1;
    const slow = reduced ? 0.7 : 0.28;
    if (death.t < 0.55) scale = slow;
    else if (death.t < 0.95) scale = lerp(slow, 1, (death.t - 0.55) / 0.4);
    if (!death.done && death.t >= DEATH_TOTAL) {
      death.done = true;
      running = false;
      callbacks.onDeathDone(death.trapId, death.trueType);
    }
    return scale;
  };

  /**
   * Escape celebration: Pebble runs to the glowing arch, turns to the camera and dances while paper
   * cannons either side of the arch fire three volleys. The camera drops in low for his turn, then
   * cranes up and round him to the side with the most room. Reduced motion: one cut to a still shot.
   */
  type EscapeShot = { yaw: number | null; back: number; look: number; lift: number; cut: boolean };
  const escapeShot: EscapeShot = { yaw: null, back: BACK, look: 3.6, lift: 0, cut: false };
  const CONFETTI = ['#ff6b6b', '#ffd93d', '#6bcb77', '#4d96ff', '#c77dff', '#ff9f43'];
  const C_GLITTER = ['#fff4c2', '#ffe08a', '#ffffff'];
  const B_CONFETTI: BurstOpts = { speed: 1.5, up: 6.2, life: 2.3, size: 0.1, gravity: 4.6, drag: 1.2, shape: SHAPE_CONFETTI };
  const B_SHOWER: BurstOpts = { speed: 1.9, up: 1.2, life: 2.4, size: 0.1, gravity: 2.2, drag: 1.4, shape: SHAPE_CONFETTI };
  const B_GLITTER: BurstOpts = { speed: 1.8, up: 3.4, life: 1.1, size: 0.08, gravity: 0.8, drag: 1.3, shape: SHAPE_STAR };
  /** Seconds after arriving at which each volley goes off (reduced motion: just the first). */
  const VOLLEYS: readonly number[] = [0.45, 1.1, 1.8];
  /** How far towards the arch Pebble runs from the centre of the exit cell (cells). */
  const ESCAPE_REACH = 0.22;
  const SHOT_BACK = 3.3;
  /** The shot looks for its sweep within this many radians either side of straight-on to the arch. */
  const SHOT_SPAN = 1.3;
  const SHOT_STEP = 0.1;
  const SHOT_N = 27;
  /** Widest sweep the camera travels, and the narrowest worth calling one. */
  const SHOT_SWEEP = 0.9;
  const SHOT_ROOMS: readonly number[] = [3.1, 2.6, 2.1, 1.7, 0];
  const shotRoom = new Float32Array(SHOT_N);
  let planFrom = 0;
  let planTo = 0;
  let planRoom = 0;
  /**
   * Pick the sweep: the arc round Pebble, as near straight-on to the arch as possible, along which
   * the camera can stay furthest back the whole way. A dead-end exit is shot from the open side.
   */
  const planEscape = (px: number, pz: number, exitYaw: number): void => {
    for (let i = 0; i < SHOT_N; i++) shotRoom[i] = rig.room(px, pz, exitYaw - SHOT_SPAN + i * SHOT_STEP, SHOT_BACK, grid);
    const mid = (SHOT_N - 1) / 2;
    const need = Math.round(0.4 / SHOT_STEP);
    const most = Math.round(SHOT_SWEEP / SHOT_STEP);
    planFrom = 0;
    planTo = 0;
    planRoom = shotRoom[mid] ?? 0;
    for (let r = 0; r < SHOT_ROOMS.length; r++) {
      const min = SHOT_ROOMS[r] ?? 0;
      let best = -99;
      let bestLo = 0;
      let bestHi = 0;
      let lo = -1;
      for (let i = 0; i <= SHOT_N; i++) {
        const ok = i < SHOT_N && (shotRoom[i] ?? 0) >= min;
        if (ok && lo < 0) lo = i;
        if (!ok && lo >= 0) {
          let a = lo;
          let b = i - 1;
          lo = -1;
          if (b - a < need) continue;
          // stay a step clear of the walls that bound the arc: no lens scraping along concrete
          if (b - a >= need + 2) {
            a++;
            b--;
          }
          // trim to the widest sweep, keeping the part nearest straight-on
          while (b - a > most) {
            if (Math.abs(a - mid) > Math.abs(b - mid)) a++;
            else b--;
          }
          const score = -Math.abs((a + b) / 2 - mid);
          if (score > best) {
            best = score;
            bestLo = a;
            bestHi = b;
          }
        }
      }
      if (best === -99) continue;
      // end on the side nearer straight-on, so the arch is behind him for the last look
      const endHi = Math.abs(bestHi - mid) <= Math.abs(bestLo - mid);
      planFrom = ((endHi ? bestLo : bestHi) - mid) * SHOT_STEP;
      planTo = ((endHi ? bestHi : bestLo) - mid) * SHOT_STEP;
      planRoom = SHOT_BACK;
      for (let i = bestLo; i <= bestHi; i++) planRoom = Math.min(planRoom, shotRoom[i] ?? 0);
      return;
    }
  };
  const stepEscape = (dt: number): EscapeShot => {
    const res = escapeShot;
    res.yaw = null;
    res.back = BACK;
    res.look = 3.6;
    res.lift = 0;
    res.cut = false;
    if (!escape || !maze || !maze3d) return res;
    if (!escape.arrived) return res;
    escape.t += dt;
    const t = escape.t;
    const total = reduced ? CELEBRATION_REDUCED : CELEBRATION;
    const exitYaw = yawOfDir(maze.exitDir);
    const fx = dirX(maze.exitDir);
    const fz = dirZ(maze.exitDir);
    if (!escape.planned) {
      escape.planned = true;
      planEscape((maze.exit.x + fx * ESCAPE_REACH) * CELL, (maze.exit.y + fz * ESCAPE_REACH) * CELL, exitYaw);
      escape.from = planFrom;
      escape.orbit = planTo;
      // crane height at the end: as high as keeps his face readable from that far back (the rig
      // itself already raises a squeezed camera by 2 x the fraction of distance lost)
      const lost = (2 * (SHOT_BACK - planRoom)) / SHOT_BACK;
      escape.lift = clamp(0.9 + 0.4 * planRoom, 1.7, 2.3) - CAM_HEIGHT - lost;
    }
    // camera: behind him for the run-in, down low and close as he turns round, then a crane up and round
    const k1 = easeInOut(clamp((t - 0.3) / 0.75, 0, 1));
    const k2 = easeInOut(clamp((t - 1.05) / (total - 1.05), 0, 1));
    let orbit = lerp(escape.from, escape.orbit, k2);
    res.back = lerp(lerp(BACK, Math.min(2.9, planRoom), k1), SHOT_BACK, k2);
    res.lift = lerp(lerp(0, -0.2, k1), escape.lift, k2);
    if (reduced) {
      // no travelling shot: the follow camera holds until he has turned round, then one cut
      const cut = t >= 0.5;
      orbit = (escape.from + escape.orbit) / 2;
      res.back = cut ? 3.3 : BACK;
      res.lift = cut ? escape.lift * 0.6 : 0;
      if (cut && !escape.cut) {
        escape.cut = true;
        res.cut = true;
      }
    }
    res.yaw = reduced && !escape.cut ? null : exitYaw + orbit;
    res.look = 0;
    // run toward the arch
    const runK = easeInOut(clamp(t / 0.5, 0, 1));
    mpos.x += fx * ESCAPE_REACH * runK * CELL;
    mpos.z += fz * ESCAPE_REACH * runK * CELL;
    if (t < 0.5) {
      yawS += wrapAngle(exitYaw - yawS) * damp(14, dt);
      pose.speed = t < 0.42 ? RUN_SPEED * 0.8 : 0;
    } else {
      pose.speed = 0;
      // turn round and keep facing the camera as it travels: the dance is played to the lens
      yawS += wrapAngle(exitYaw + orbit + Math.PI - yawS) * damp(10, dt);
    }
    pose.action = 'none';
    // the arch flares with every volley
    let flare = 0;
    for (let i = 0; i < escape.volley; i++) flare = Math.max(flare, 1 - (t - (VOLLEYS[i] ?? 0)) * 1.3);
    escape.flare = Math.max(t < 0.3 ? 0 : 0.35, clamp(flare, 0, 1));
    const volleys = reduced ? 1 : VOLLEYS.length;
    if (escape.volley < volleys && t > (VOLLEYS[escape.volley] ?? 99)) {
      const v = escape.volley++;
      if (v === 0) callbacks.onSfx('escape');
      const ex = maze3d.exitWorld();
      // (px, pz): unit vector along the wall; the cannons stand either side of the arch, inside the maze
      const px = -fz;
      const pz = fx;
      const inX = ex.x - fx * 0.5;
      const inZ = ex.z - fz * 0.5;
      if (v < 2) {
        // crossed streams: each cannon fires up and over the arch towards the other
        const n = v === 0 ? 20 : 26;
        const push = v === 0 ? 1.5 : 2.1;
        burst(n, inX + px * 1.05, 0.5, inZ + pz * 1.05, CONFETTI, B_CONFETTI, soft, -px * push - fx * 0.7, -pz * push - fz * 0.7);
        burst(n, inX - px * 1.05, 0.5, inZ - pz * 1.05, CONFETTI, B_CONFETTI, soft, px * push - fx * 0.7, pz * push - fz * 0.7);
        burst(v === 0 ? 14 : 20, ex.x - fx * 0.3, 1.3, ex.z - fz * 0.3, C_GLITTER, B_GLITTER, additive);
      } else {
        // the last one bursts high over the arch and rains down on him
        burst(34, inX - fx * 0.4, 3.5, inZ - fz * 0.4, CONFETTI, B_SHOWER, soft, -fx * 0.5, -fz * 0.5);
        burst(22, inX, 2.9, inZ, C_GLITTER, B_GLITTER, additive);
      }
    }
    if (t > 0.72 && t - dt <= 0.72) mascot.celebrate(reduced);
    if (!escape.done && t >= total) {
      escape.done = true;
      running = false;
      callbacks.onEscapeCelebrationDone();
    }
    return res;
  };

  const stepTint = (dt: number): void => {
    // the cool ghost palette belongs to the overview: a trap the ghost is looking at keeps its true colours
    const target = ghost && focusTrap === null ? 1 : 0;
    if (tint === target) return;
    tint += (target - tint) * damp(4, dt);
    if (Math.abs(tint - target) < 0.002) tint = target;
    kit.setTint(tint);
  };

  const stepGhost = (dt: number): void => {
    if (glide) {
      glide.t += dt;
      const u = easeInOut(clamp(glide.t / glide.dur, 0, 1));
      mpos.set(lerp(glide.fromX, glide.toX, u), 0, lerp(glide.fromZ, glide.toZ, u));
      yawS = glide.fromYaw + wrapAngle(glide.toYaw - glide.fromYaw) * u;
      if (glide.t >= glide.dur) {
        const g = glide;
        glide = null;
        runner?.place(g.cell, g.dir);
        offX.x = offX.v = offZ.x = offZ.v = 0;
        yawOff.x = yawOff.v = 0;
        g.resolve();
      }
    }
    pose.speed = 0;
    pose.action = 'none';
    pose.yawRate = 0;
  };

  // one flickering point light parked on the nearest fire-looking trap, one warm spill at the exit
  const stepLights = (time: number): void => {
    let found = false;
    let bestX = 0;
    let bestZ = 0;
    let bestD = 7.5;
    const list = maze?.traps;
    for (let i = 0; list && i < list.length; i++) {
      const t = list[i];
      // ghost mode draws every trap as what it really is: the light follows the real fires
      if (!t || (ghost ? (truth?.get(t.id) ?? t.looks) : t.looks) !== 'fire') continue;
      if (truth && truth.get(t.id) !== undefined && death?.trapId === t.id && death.trueType !== 'fire') continue;
      const x = t.x * CELL;
      const z = t.y * CELL;
      const d = Math.hypot(x - mpos.x, z - mpos.z);
      if (d < bestD) {
        bestD = d;
        bestX = x;
        bestZ = z;
        found = true;
      }
    }
    const fl = kit.fireLight;
    if (found) {
      fl.position.set(bestX, 0.9, bestZ);
      const flick = 0.82 + Math.sin(time * 17.3) * 0.08 + Math.sin(time * 29.1 + 1.3) * 0.06 + Math.sin(time * 7.7) * 0.05;
      fl.intensity = 3.5 * flick * clamp((7.5 - bestD) / 2, 0, 1);
    } else {
      fl.intensity = 0;
    }
    if (maze3d) {
      const ex = maze3d.exitWorld();
      kit.exitLight.position.set(ex.x, 1.4, ex.z);
      const near = clamp((10 - Math.hypot(ex.x - mpos.x, ex.z - mpos.z)) / 4, 0, 1);
      kit.exitLight.intensity = near * (1.5 + (escape?.flare ?? 0) * 2.5);
    }
  };

  let mapAcc = 0;
  let debugPose: readonly number[] | null = null;
  /** test hook: the rAF loop idles and frames are advanced by hand (deterministic stills) */
  let manual = false;
  const frame = (now: number): void => {
    raf = 0;
    if (disposed || paused || hidden) return;
    raf = requestAnimationFrame(frame);
    if (!compiled || manual) return;
    const gap = last ? (now - last) / 1000 : 1 / 60;
    last = now;
    // the governor sees the true frame time; the simulation never steps more than 50 ms
    // long frames go to the governor too: it ignores lone stalls but steps down on a run of them,
    // so a phone under 4 fps is still governed (tab switches reset it via visibilitychange)
    if (governor.frame(gap)) applyQuality();
    tick(Math.min(0.05, gap));
  };

  const tick = (dtReal: number, draw = true): void => {
    fpsTick(dtReal);
    const scale = stepDeath(dtReal);
    const dt = dtReal * scale;
    simTime += dt;

    let side = 0;
    let lift = 0;
    let noClip = false;
    let camYaw: number | null = null;
    let back = -1;
    let look = -1;
    stepTint(dtReal);
    const heroTarget = !running && !ghost && !glide && !death && !escape ? 1 : 0;
    // reduced motion: no half-circle orbit round Pebble, the view cuts between the two shots
    const heroCut = reduced && hero !== heroTarget;
    if (heroCut) hero = heroTarget;
    else hero = heroTarget > hero ? Math.min(1, hero + dtReal / 0.9) : Math.max(0, hero - dtReal / 0.8);
    pose.greet = heroTarget === 1;
    if (ghost || glide) {
      stepGhost(dtReal);
      // standing at a trap: the camera lifts and tips so the live trap shows over Pebble's head
      peek = ghost && !glide && focusTrap !== null ? 1 : 0;
      if (glide) {
        noClip = true;
        const d = Math.hypot(glide.toX - glide.fromX, glide.toZ - glide.fromZ);
        // rise fast (the eased glide has barely left the corridor by then), cruise clear of the wall
        // tops, drop back into the target corridor at the end: the camera never cuts through concrete
        const arc = Math.min(1, Math.sin(clamp(glide.t / glide.dur, 0, 1) * Math.PI) * 1.8);
        lift = arc * Math.min(WALL_H + 1.4 - CAM_HEIGHT, d * 0.4);
      }
    } else {
      stepRun(dt);
      const e = stepEscape(dtReal);
      camYaw = e.yaw;
      if (escape?.arrived && e.yaw !== null) {
        back = e.back;
        look = e.look;
        lift = e.lift;
      }
      // a quick side angle for jumps and rolls; a death is watched from straight behind, a step back
      side = death ? 0.3 : pose.action !== 'none' ? 1 : 0;
      if (death) back = BACK + 0.9;
    }
    mascot.root.position.copy(mpos);
    mascot.root.rotation.y = yawS;
    // (scripted moves, the celebration and ghost glides, are not the runner's: plain step cycle)
    if (ghost || glide || escape?.arrived) pose.ground = pose.speed;
    mascot.update(dt, simTime, pose);

    const f = followInput();
    f.side = side * (1 - hero);
    f.noClip = noClip;
    f.lift = lift;
    if (camYaw !== null) {
      f.yaw = camYaw;
      f.heading = camYaw;
    }
    if (back >= 0) f.back = back;
    if (look >= 0) f.lookAhead = look;
    let escapeCut = false;
    if (escape?.arrived && escapeShot.yaw !== null) {
      // the celebration shot turns about Pebble himself (walls only ever shorten it) and aims at him
      f.cine = true;
      f.peek = 0;
      f.hop = 0;
      f.trailYaw = undefined;
      f.moving = false;
      escapeCut = escapeShot.cut;
    }
    if (heroCut || escapeCut) rig.snap(f, grid);
    else rig.update(dtReal, f, grid, reduced);
    const gw = rig.ghost();
    maze3d?.ghostWall(gw.x, gw.z, gw.alongX, gw.k);
    if (debugPose) {
      camera.position.set(debugPose[0] ?? 0, debugPose[1] ?? 0, debugPose[2] ?? 0);
      camera.lookAt(debugPose[3] ?? 0, debugPose[4] ?? 0, debugPose[5] ?? 0);
    }
    const ow = rig.overviewWeight();
    const hazeFar = lerp(fogFar, ovFogFar, ow);
    kit.setFogRange(lerp(fogNear, ovFogNear, ow), hazeFar);

    traps?.update(dt, simTime, camera, viewH, hazeFar);
    // (before the bubbles: they ask it which cells the camera can see into)
    maze3d?.update(simTime, escape?.flare ?? 0, camera.position.x, camera.position.z, lerp(grassFar, ovFogFar, ow));
    if (grid) {
      topInsetS += (topInset - topInsetS) * damp(8, dtReal);
      const pops = bubbles.update(dt, camera, viewH, mpos, grid, reduced, topInsetS, maze3d?.sees);
      if (pops > 0) callbacks.onSfx('bubble');
    }
    additive.update(dt);
    soft.update(dt);

    stepLights(simTime);
    // a standing Pebble (waiting mid-run, ghost at a trap) only breathes: his shadow can skip frames
    const still = pose.speed < 0.01 && pose.action === 'none' && !death && !escape && !glide && hero <= 0;
    followShadow(!still);

    mapAcc += dtReal;
    if (mapAcc > 0.1) {
      mapAcc = 0;
      // the mini-map is only on screen in ghost mode
      if (ghost) drawMap();
    }
    if (draw) kit.render();
  };

  const mapState: Parameters<typeof minimap.draw>[0] = { px: 0, py: 0, yaw: 0, truth: null, focusTrap: null, ghost: false };
  const drawMap = (): void => {
    mapState.px = mpos.x / CELL;
    mapState.py = mpos.z / CELL;
    mapState.yaw = yawS;
    mapState.truth = ghost ? truth : null;
    mapState.focusTrap = focusTrap;
    mapState.ghost = ghost;
    minimap.draw(mapState);
  };

  /**
   * The sun shadow frustum sits where the camera is looking: it reaches a little behind Pebble and
   * as far down the corridor as it can (straight over him in the top-down overview).
   */
  const camDir = new Vector3();
  const followShadow = (casterMoved: boolean): void => {
    camera.getWorldDirection(camDir);
    // (the flat part of the view direction: the lead shrinks to nothing as the camera tips down)
    const lead = Math.max(0, shadowSpan - SHADOW_BEHIND);
    kit.followShadow(mpos.x + camDir.x * lead, mpos.z + camDir.z * lead, casterMoved);
  };

  const renderOnce = (): void => {
    followShadow(true);
    kit.render();
  };

  const kick = (): void => {
    if (raf || disposed || paused || hidden) return;
    last = 0;
    raf = requestAnimationFrame(frame);
  };

  const onVisibility = (): void => {
    hidden = document.visibilityState === 'hidden';
    governor.hiccup();
    if (hidden) {
      pointer.releaseAll();
      keyboard.releaseAll();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    } else kick();
  };
  document.addEventListener('visibilitychange', onVisibility);

  // ---------- ghost mode ----------
  /** The cell from which the shortest route from the start enters `target`, and the facing dir. */
  const approach = (target: Cell): { cell: Cell; dir: Dir } => {
    if (!maze || !grid) return { cell: target, dir: 0 };
    const n = maze.size;
    const prev = new Int32Array(n * n).fill(-1);
    const q: number[] = [maze.start.y * n + maze.start.x];
    prev[maze.start.y * n + maze.start.x] = maze.start.y * n + maze.start.x;
    const ti = target.y * n + target.x;
    while (q.length) {
      const c = q.shift() ?? 0;
      if (c === ti) break;
      const x = c % n;
      const y = Math.floor(c / n);
      for (let d = 0; d < 4; d++) {
        const dd = dirOf(d);
        if (!grid.open(x, y, dd)) continue;
        const ni = (y + (dd === 2 ? 1 : dd === 0 ? -1 : 0)) * n + x + (dd === 1 ? 1 : dd === 3 ? -1 : 0);
        if ((prev[ni] ?? 0) !== -1) continue;
        prev[ni] = c;
        q.push(ni);
      }
    }
    const p = prev[ti] ?? -1;
    if (p < 0 || p === ti) {
      for (let d = 0; d < 4; d++) {
        const dd = dirOf(d);
        if (grid.open(target.x, target.y, dd)) {
          return { cell: { x: target.x + dirX(dd), y: target.y + dirZ(dd) }, dir: opposite(dd) };
        }
      }
      return { cell: target, dir: 0 };
    }
    const px = p % n;
    const py = Math.floor(p / n);
    const dx = target.x - px;
    const dy = target.y - py;
    const dir: Dir = dx === 1 ? 1 : dx === -1 ? 3 : dy === 1 ? 2 : 0;
    return { cell: { x: px, y: py }, dir };
  };

  const engine: Engine = {
    load,
    whenReady: () => ready,
    startRun: (b) => {
      startRun(b);
      kick();
    },
    showVerdict: (v) => bubbles.verdict(v),
    setMoveMode: (m: MoveMode) => {
      if (!runner) return;
      runner.setMode(m);
      // tell the HUD: its buttons toggle on the mode it was last told about (tap Run again = stop)
      callbacks.onMoveModeChange(m, runner.isHolding());
    },
    getMoveMode: () => runner?.getMode() ?? 'stop',
    setPaused: (p) => {
      paused = p;
      if (p) {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        pointer.releaseAll();
        keyboard.releaseAll();
      } else kick();
    },
    setInputEnabled: (on) => {
      inputEnabled = on;
      pointer.setEnabled(on);
      keyboard.setEnabled(on);
    },
    setReducedMotion: (r) => {
      reduced = r;
    },
    enterGhostMode: (ts: Trap[]) => {
      ghost = true;
      running = false;
      death = null;
      escape = null;
      truth = new Map(ts.map((t) => [t.id, t.real]));
      traps?.resetAll();
      traps?.setTruth(truth);
      mascot.reset();
      mascot.setGhost(true);
      bubbles.setVisible(false);
      callbacks.onSfx('ghost');
      drawMap();
      kick();
    },
    ghostFocusTrap: (trapId) => {
      const t = maze?.traps.find((x) => x.id === trapId);
      if (!t) return Promise.resolve();
      rig.clearOverview();
      focusTrap = trapId;
      const a = approach({ x: t.x, y: t.y });
      const toX = a.cell.x * CELL;
      const toZ = a.cell.y * CELL;
      const dist = Math.hypot(toX - mpos.x, toZ - mpos.z);
      kick();
      return new Promise<void>((resolve) => {
        glide?.resolve();
        glide = {
          fromX: mpos.x,
          fromZ: mpos.z,
          fromYaw: yawS,
          toX,
          toZ,
          toYaw: yawOfDir(a.dir),
          t: 0,
          dur: dist < 0.01 ? 0.3 : reduced ? 0.45 : 0.6,
          resolve,
          cell: a.cell,
          dir: a.dir,
        };
      });
    },
    ghostOverview: () => {
      if (!maze) return Promise.resolve();
      focusTrap = null;
      kick();
      return rig.overview(maze.size, camera.aspect);
    },
    exitGhostMode: () => {
      ghost = false;
      truth = null;
      focusTrap = null;
      glide?.resolve();
      glide = null;
      traps?.setTruth(null);
      mascot.setGhost(spirit);
      mascot.reset();
      bubbles.setVisible(true);
      rig.clearOverview();
      if (maze && runner) {
        runner.reset(maze.start, maze.startDir);
        placeMascotAtRunner(true);
      }
      drawMap();
      kick();
    },
    setTopInset: (px) => {
      topInset = Math.max(0, px);
    },
    setSpirit: (on) => {
      if (spirit === on) return;
      spirit = on;
      if (!ghost) mascot.setGhost(on);
      kick();
    },
    getMiniMap: () => {
      drawMap();
      return minimap.canvas;
    },
    resize,
    dispose: () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      pointer.dispose();
      keyboard.dispose();
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('orientationchange', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      disposeMaze();
      mascot.dispose();
      additive.dispose();
      soft.dispose();
      kit.dispose();
    },
  };
  let fpsEst = 60;
  engineDebug.set(engine, {
    teleport: (c, d) => {
      runner?.place(c, d);
      placeMascotAtRunner(true);
    },
    turn: (side) => runner?.swipeTurn(side),
    act: (kind) => runner?.doAction(kind),
    turnBack: () => runner?.turnBack(),
    mode: (m) => engine.setMoveMode(m),
    probe: () => {
      camera.getWorldDirection(camDir);
      return {
        x: mpos.x,
        z: mpos.z,
        yaw: yawS,
        camX: camera.position.x,
        camY: camera.position.y,
        camZ: camera.position.z,
        camYaw: Math.atan2(camDir.x, camDir.z),
        camPitch: Math.asin(clamp(camDir.y, -1, 1)),
      };
    },
    maze: () => (maze ? { size: maze.size, open: [...maze.open], start: maze.start, startDir: maze.startDir, traps: maze.traps.map((t) => ({ x: t.x, y: t.y })) } : null),
    state: () => ({
      cell: runner?.cell() ?? { x: 0, y: 0 },
      dir: runner?.dir() ?? 0,
      pos: { x: mpos.x / CELL, y: mpos.z / CELL },
      simTime,
      speed: runner?.speed() ?? 0,
      mode: runner?.getMode() ?? 'stop',
      dead: runner?.isDead() ?? false,
      escaped: runner?.isEscaped() ?? false,
      fps: fpsEst,
      pixelRatio,
    }),
    quality: () => {
      const t = tierAt(governor.tier());
      return { tier: governor.tier(), name: t.name, scale: governor.scale(), locked: governor.locked(), pixelRatio };
    },
    lockQuality: (t) => {
      governor.lock(t === null ? null : clamp(t, 0, TIERS.length - 1));
      applyQuality();
    },
    setManual: (on) => {
      manual = on;
      last = 0;
    },
    step: (dt, n = 1) => {
      if (!compiled || disposed) return;
      for (let i = 0; i < n; i++) tick(dt, i === n - 1);
    },
    camera: () => ({ ...rig.debug(), x: camera.position.x, y: camera.position.y, z: camera.position.z }),
    pose: (p) => {
      debugPose = p;
    },
    feet: () => mascot.feetWorld(),
    info: () => ({
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      programs: renderer.info.programs?.length ?? 0,
    }),
  });
  const fpsTick = (dt: number): void => {
    if (dt > 0) fpsEst = lerp(fpsEst, 1 / dt, 0.05);
  };
  kick();
  return engine;
};
