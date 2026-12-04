// "Pebble": an original round sunshine-yellow ball critter. The ball IS the body (no
// separate head): a big cute face on the front, two little arms with round hands, two
// legs with rounded shoe-like feet. Procedural rig:
//   root(yaw) -> rig(death/dance transforms) -> hips -> torso -> head (the ball + face) / arms
//                                            -> legs (capsules hip->foot), feet (planted)
// Gait is distance-driven (stride matches speed, stance feet never slide) and
// idle/walk/run blend continuously by speed. Springs give secondary motion.
import {
  BackSide,
  CanvasTexture,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import type { TrapType } from '../../shared/rules';
import { RUN_SPEED, WALK_SPEED } from '../../shared/rules';
import { CELL, clamp, damp, lerp } from './constants';
import { createCanvas, radialTexture } from './textures';

export type MascotAction = 'none' | 'jump' | 'roll';

export type MascotPose = {
  /** Current ground speed in cells/s. */
  speed: number;
  /** Signed yaw rate (rad/s) for leaning into turns. */
  yawRate: number;
  action: MascotAction;
  /** 0..1 progress of the action. */
  actionU: number;
  /** True while waiting at a trap for the verdict (hover / keep curled). */
  hold: boolean;
  /** Ready screen: a friendly wave at the camera. */
  greet?: boolean;
};

export type MascotEvent = 'step' | 'land' | 'puff' | 'plop' | 'snag' | 'dance-land';

export type Mascot = {
  root: Group;
  update: (dt: number, time: number, pose: MascotPose) => void;
  bump: () => void;
  nope: () => void;
  /** Little anticipation squash: a buffered jump/roll is coming. */
  brace: () => void;
  /** Victory dance (~1.6 s, shorter when reduced). */
  celebrate: (reduced: boolean) => void;
  die: (kind: TrapType) => void;
  reset: () => void;
  setGhost: (on: boolean) => void;
  /** Current visual hop height (for camera). */
  height: () => number;
  onEvent: (cb: (e: MascotEvent, intensity: number) => void) => void;
  /** Test probe: world position of each foot and whether it is in its stance (planted) phase. */
  feetWorld: () => { x: number; y: number; z: number; planted: boolean }[];
  dispose: () => void;
};

// ---- proportions (world units) ----
const BALL_R = 0.37; // the round body
const BALL_SQ = 0.97; // very slight vertical squash
const HIP_Y = 0.33; // hip joints / body pivot height
const TORSO_Y = -0.08; // ball bottom relative to hips
const HEAD_Y = BALL_R * BALL_SQ; // ball centre above the torso origin
const HIP_X = 0.15;
const FOOT_Y = 0.06;
const ARM_REST = 0.46; // arms hang this far outward (rad) so the hands clear the silhouette from behind

// palette — identical to the 2D Pebble (src/client/ui/pebble.ts)
const C_BODY = '#ffd23f';
const C_LEG = '#f6ad1c';
const C_FOOT = '#f58a1f';
const C_INK = '#4a2a10';
const BODY_E = 0.34; // emissive lift: keeps him sunny in wall shadow (no green bounce mud)
const LIMB_E = 0.32;

const HOPS: readonly number[] = [0, 0.42, 0.84, 1.2];
const HOPS_REDUCED: readonly number[] = [0, 0.5];

type Spring = { x: number; v: number };
const spring = (s: Spring, target: number, k: number, c: number, dt: number): number => {
  const h = Math.min(dt, 1 / 30);
  const a = (target - s.x) * k - s.v * c;
  s.v += a * h;
  s.x += s.v * h;
  return s.x;
};

/** Sunny yellow, lighter crown, warm orange underside (the 2D "under" shade). v = 1 is the top of the ball. */
const bodyTexture = (): CanvasTexture => {
  const W = 8;
  const H = 128;
  const { canvas, ctx } = createCanvas(W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#ffe168');
  g.addColorStop(0.3, '#ffd640');
  g.addColorStop(0.62, '#ffcb30');
  g.addColorStop(0.84, '#fcbb24');
  g.addColorStop(1, '#f5a61c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  return t;
};

type Rim = { color: { value: Color }; strength: { value: number } };
/** Fresnel rim light so Pebble reads against grey walls. */
const addRim = (m: MeshStandardMaterial, color: string, strength: number): Rim => {
  const rim: Rim = { color: { value: new Color(color) }, strength: { value: strength } };
  m.onBeforeCompile = (p: WebGLProgramParametersWithUniforms) => {
    p.uniforms['uRimColor'] = rim.color;
    p.uniforms['uRimStrength'] = rim.strength;
    p.fragmentShader = p.fragmentShader
      .replace('void main() {', 'uniform vec3 uRimColor;\nuniform float uRimStrength;\nvoid main() {')
      .replace(
        '#include <opaque_fragment>',
        'float rimF = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.6);\n' +
          'outgoingLight += uRimColor * rimF * uRimStrength;\n#include <opaque_fragment>',
      );
  };
  m.customProgramCacheKey = () => 'pebble-rim';
  return rim;
};

/** Inverted-hull ink outline (like the 2D sticker): back faces pushed out along the normal. */
const outlineMaterial = (width: number): MeshBasicMaterial => {
  const m = new MeshBasicMaterial({ color: C_INK, side: BackSide });
  m.onBeforeCompile = (p: WebGLProgramParametersWithUniforms) => {
    p.vertexShader = p.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>\ntransformed += normalize(normal) * ${width.toFixed(4)};`,
    );
  };
  m.customProgramCacheKey = () => `pebble-ink-${width}`;
  return m;
};

export const createMascot = (): Mascot => {
  const root = new Group();
  const rig = new Group();
  const hips = new Group();
  const torso = new Group(); // squash/stretch pivot at the bottom of the ball
  const head = new Group(); // the ball itself (centre), carries the face
  root.add(rig);
  rig.add(hips);
  hips.add(torso);
  torso.add(head);
  torso.position.y = TORSO_Y;
  head.position.y = HEAD_Y;

  const bodyTex = bodyTexture();
  // glossy toy plastic: clear-coat highlight + warm fresnel rim + emissive lift
  const gloss = { roughness: 0.5, metalness: 0, clearcoat: 0.45, clearcoatRoughness: 0.3, envMapIntensity: 0.3 };
  const skin = new MeshPhysicalMaterial({ map: bodyTex, ...gloss });
  const limbMat = new MeshPhysicalMaterial({ color: C_BODY, ...gloss }); // arms + hands
  const legMat = new MeshPhysicalMaterial({ color: C_LEG, ...gloss });
  const footMat = new MeshPhysicalMaterial({ color: C_FOOT, ...gloss, roughness: 0.42 });
  const eyeMat = new MeshPhysicalMaterial({ color: '#3a2416', roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 });
  const shineMat = new MeshBasicMaterial({ color: '#ffffff' });
  const cheekMat = new MeshBasicMaterial({ color: '#ff8f84', transparent: true, opacity: 0.85, depthWrite: false });
  const mouthMat = new MeshBasicMaterial({ color: '#3a2416' });
  const inkMat = outlineMaterial(0.014);
  const rims = [addRim(skin, '#fff1b8', 0.2), addRim(limbMat, '#fff1b8', 0.18), addRim(legMat, '#ffe9b0', 0.25), addRim(footMat, '#ffd9b0', 0.3)];
  const allMats = [skin, limbMat, legMat, footMat, eyeMat, shineMat, cheekMat, mouthMat, inkMat];
  const warmMats: [MeshPhysicalMaterial, string, number][] = [
    [skin, '#ffc01a', BODY_E],
    [limbMat, '#ffc01a', LIMB_E],
    [legMat, '#f79a10', LIMB_E],
    [footMat, '#f57a10', LIMB_E],
  ];
  for (const [m, c, k] of warmMats) {
    m.emissive.set(c);
    m.emissiveIntensity = k;
  }
  const inks: Mesh[] = [];
  /** Adds the ink hull as a child so it follows every squash/stretch. */
  const ink = <T extends Mesh>(m: T): T => {
    m.castShadow = true; // a crisp sun shadow on the grass (the soft blob below is the contact shadow)
    const o = new Mesh(m.geometry, inkMat);
    m.add(o);
    inks.push(o);
    return m;
  };

  const ballGeo = new SphereGeometry(BALL_R, 48, 32);
  ballGeo.scale(1, BALL_SQ, 1);
  const ball = ink(new Mesh(ballGeo, skin));
  head.add(ball);

  // face: big glossy eyes with two highlights, blush, small smile (proportions of the 2D Pebble, a touch bigger)
  const eyeGeo = new SphereGeometry(0.094, 24, 16);
  const shineGeo = new SphereGeometry(0.03, 10, 8);
  const cheekGeo = new SphereGeometry(0.072, 14, 10);
  const eyes: Mesh[] = [];
  const shines: Mesh[] = [];
  const EYE_SX = 0.86;
  const EYE_SY = 1.1;
  const EYE_SZ = 0.42;
  const onHead = (az: number, el: number, r: number): Vector3 =>
    new Vector3(Math.sin(az) * Math.cos(el) * r, Math.sin(el) * r * BALL_SQ, -Math.cos(az) * Math.cos(el) * r);
  for (const side of [-1, 1]) {
    const p = onHead(side * 0.4, 0.1, BALL_R * 0.955);
    const eye = new Mesh(eyeGeo, eyeMat);
    eye.position.copy(p);
    eye.scale.set(EYE_SX, EYE_SY, EYE_SZ);
    eye.lookAt(p.clone().multiplyScalar(2));
    head.add(eye);
    eyes.push(eye);
    const s1 = new Mesh(shineGeo, shineMat);
    s1.position.copy(onHead(side * 0.4 + 0.075, 0.2, BALL_R * 1.045));
    head.add(s1);
    const s2 = new Mesh(shineGeo, shineMat);
    s2.scale.setScalar(0.5);
    s2.position.copy(onHead(side * 0.4 - 0.06, 0.02, BALL_R * 1.05));
    head.add(s2);
    shines.push(s1, s2);
    const cp = onHead(side * 0.78, -0.2, BALL_R * 0.975);
    const cheek = new Mesh(cheekGeo, cheekMat);
    cheek.position.copy(cp);
    cheek.scale.set(1.05, 0.66, 0.22);
    cheek.lookAt(cp.clone().multiplyScalar(2));
    head.add(cheek);
  }
  const mouthGeo = new TorusGeometry(0.056, 0.0135, 8, 20, Math.PI);
  mouthGeo.rotateZ(Math.PI); // U-shaped smile
  const mouth = new Mesh(mouthGeo, mouthMat);
  const mp = onHead(0, -0.13, BALL_R * 1.0);
  mouth.position.copy(mp);
  mouth.lookAt(mp.clone().multiplyScalar(2));
  head.add(mouth);

  // arms: chunky, pivot at the sides of the ball, hanging outward so the round hands read from behind
  const armGeo = new CapsuleGeometry(0.058, 0.13, 6, 14);
  armGeo.translate(0, -0.115, 0);
  const handGeo = new SphereGeometry(0.098, 18, 14);
  const arms: Group[] = [];
  for (const side of [-1, 1]) {
    const pivot = new Group();
    pivot.position.set(side * BALL_R * 0.93, HEAD_Y - 0.04, 0.0);
    const limb = new Group();
    limb.rotation.z = side * ARM_REST;
    const arm = ink(new Mesh(armGeo, limbMat));
    const hand = ink(new Mesh(handGeo, limbMat));
    hand.position.y = -0.26;
    limb.add(arm, hand);
    pivot.add(limb);
    torso.add(pivot);
    arms.push(pivot);
  }
  // legs (hip->ankle) + big rounded shoe-like feet, planted in rig space
  const legGeo = new CylinderGeometry(0.068, 0.062, 1, 14);
  const footGeo = new SphereGeometry(0.112, 20, 14);
  footGeo.scale(1.0, 0.6, 1.4);
  footGeo.translate(0, 0.0, -0.045);
  const legs: Mesh[] = [];
  const feet: Group[] = [];
  for (let i = 0; i < 2; i++) {
    const leg = ink(new Mesh(legGeo, legMat));
    rig.add(leg);
    legs.push(leg);
    const foot = new Group();
    foot.add(ink(new Mesh(footGeo, footMat)));
    rig.add(foot);
    feet.push(foot);
  }

  // blob shadow
  const shadowTex = radialTexture([
    [0, 'rgba(60,40,20,0.45)'],
    [0.6, 'rgba(60,40,20,0.2)'],
    [1, 'rgba(60,40,20,0)'],
  ]);
  const shadowMat = new MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false });
  const shadowGeo = new PlaneGeometry(1, 1);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadow = new Mesh(shadowGeo, shadowMat);
  shadow.position.y = 0.012;
  shadow.renderOrder = 1;
  root.add(shadow);

  const geos = [ballGeo, eyeGeo, shineGeo, cheekGeo, mouthGeo, armGeo, handGeo, legGeo, footGeo, shadowGeo];

  // ---------- animation state ----------
  let phase = 0; // gait cycle 0..1 (two steps)
  let moveAmt = 0;
  let runAmt = 0;
  let prevSpeed = 0;
  let idleTime = 0;
  let bumpT = -1;
  let nopeT = -1;
  let danceT = -1;
  let danceReduced = false;
  let danceLands = 0;
  let landT = -1;
  let death: TrapType | null = null;
  let deathT = 0;
  let deathStartY = 0;
  let deathEvents = 0;
  let prevAction: MascotAction = 'none';
  let rollSpin = 0;
  let blinkT = 2;
  let ghost = false;
  let greetK = 0;
  const headPitch: Spring = { x: 0, v: 0 };
  const headRoll: Spring = { x: 0, v: 0 };
  const jiggle: Spring = { x: 0, v: 0 };
  const armLag: Spring = { x: 0, v: 0 };
  const soot = new Color('#3b302c');
  const white = new Color('#ffffff');
  const tmpA = new Vector3();
  const tmpB = new Vector3();
  const tmpC = new Vector3();
  const UP = new Vector3(0, 1, 0);
  const XAXIS = new Vector3(1, 0, 0);
  let listener: ((e: MascotEvent, intensity: number) => void) | null = null;
  const emit = (e: MascotEvent, i: number): void => listener?.(e, i);

  /** Feet targets in rig space: [x, y, z] per foot. */
  const footPos: [Vector3, Vector3] = [new Vector3(-HIP_X, FOOT_Y, 0), new Vector3(HIP_X, FOOT_Y, 0)];
  /** Foot pitch (toe up > 0) per foot: toe-off / heel-strike roll. */
  const footPitch: [number, number] = [0, 0];
  const footDown: [boolean, boolean] = [true, true];

  const placeLegs = (): void => {
    // hip joints in rig space (approximate hips rotation by its position + roll)
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const foot = feet[i];
      const leg = legs[i];
      const fp = footPos[i];
      if (!foot || !leg || !fp) continue;
      foot.position.copy(fp);
      foot.rotation.x = footPitch[i] ?? 0;
      tmpA.set(side * HIP_X, 0.0, 0.02).applyEuler(hips.rotation).add(hips.position);
      tmpB.copy(fp).setY(fp.y + 0.025);
      const len = tmpA.distanceTo(tmpB);
      leg.position.copy(tmpA).add(tmpB).multiplyScalar(0.5);
      leg.quaternion.setFromUnitVectors(UP, tmpC.copy(tmpA).sub(tmpB).normalize());
      leg.scale.set(1, Math.max(0.01, len), 1);
      leg.visible = len > 0.04;
    }
  };

  const resetPose = (): void => {
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
    rig.scale.set(1, 1, 1);
    hips.position.set(0, HIP_Y, 0);
    hips.rotation.set(0, 0, 0);
    torso.position.set(0, TORSO_Y, 0);
    torso.rotation.set(0, 0, 0);
    torso.scale.set(1, 1, 1);
    head.position.set(0, HEAD_Y, 0);
    head.rotation.set(0, 0, 0);
    head.scale.set(1, 1, 1);
    for (const a of arms) a.rotation.set(0, 0, 0);
    mouth.scale.set(1, 1, 1);
    footPos[0].set(-HIP_X, FOOT_Y, 0);
    footPos[1].set(HIP_X, FOOT_Y, 0);
    for (const f of feet) f.scale.set(1, 1, 1);
    footPitch[0] = 0;
    footPitch[1] = 0;
  };

  const gait = (dt: number, time: number, pose: MascotPose): void => {
    const v = pose.speed; // cells/s
    const vu = v * CELL; // units/s
    moveAmt = lerp(moveAmt, clamp(v / 0.9, 0, 1), damp(14, dt));
    runAmt = lerp(runAmt, clamp((v - WALK_SPEED) / (RUN_SPEED - WALK_SPEED), 0, 1), damp(8, dt));
    // a springy jog (6.8 footfalls/s) that opens into a bounding run with real air time (7.6/s):
    // long strides keep the cadence readable at Pebble's ground speed instead of a blur of feet
    const stride = lerp(2.2, 3.6, runAmt); // units per full cycle (2 steps)
    const beta = lerp(0.36, 0.25, runAmt); // stance fraction per foot (< 0.5: both feet leave the ground)
    const prevPhase = phase;
    phase = (phase + (vu * dt) / stride) % 1;
    // footfalls at phase 0 and 0.5
    const crossed = (a: number, b: number, mark: number): boolean => (a <= b ? a < mark && b >= mark : a < mark || b >= mark);
    if (v > 0.25 && pose.action === 'none' && (crossed(prevPhase, phase, 0.5) || crossed(prevPhase, phase, 0.999))) {
      emit('step', clamp(v / RUN_SPEED, 0.3, 1));
    }
    const L = beta * stride;
    const lift = lerp(0.11, 0.19, runAmt);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const p = (phase + i * 0.5) % 1;
      let f: number;
      let y: number;
      footDown[i] = p < beta && moveAmt > 0.5;
      if (p < beta) {
        f = L / 2 - (p / beta) * L;
        y = 0;
      } else {
        const s = (p - beta) / (1 - beta);
        const e = s * s * (3 - 2 * s);
        f = -L / 2 + e * L;
        // lift with an extra back-kick early in the swing (the sole flashes at the camera when running)
        y = Math.sin(s * Math.PI) * (lift + 0.1 * runAmt * (1 - s));
        footPitch[i] = (-1.15 * (1 - s) + 0.55 * s) * Math.sin(s * Math.PI) * moveAmt * (0.55 + 0.6 * runAmt);
      }
      const fp = footPos[i];
      if (fp) fp.set(side * HIP_X * lerp(1, 0.85, runAmt), FOOT_Y + y * moveAmt, -f * moveAmt);
    }
    // body: one arc per step, lowest as the planted foot passes under him (he loads the leg),
    // highest in the middle of the flight between footfalls
    const bobA = lerp(0.055, 0.12, runAmt) * moveAmt;
    const stepU = phase - beta / 2;
    const bob = (0.5 - 0.5 * Math.cos(stepU * Math.PI * 4)) * bobA;
    const accel = dt > 0 ? (v - prevSpeed) / dt : 0;
    prevSpeed = v;
    hips.position.y = HIP_Y + bob - 0.02 * runAmt * moveAmt;
    // weight shifts over the planted foot (left foot = phase 0), shoulders counter-rotate
    const sway = Math.cos(stepU * Math.PI * 2);
    hips.rotation.z = -sway * 0.07 * moveAmt * (1 - 0.5 * runAmt) + clamp(pose.yawRate * 0.045, -0.24, 0.24);
    hips.rotation.y = Math.sin(stepU * Math.PI * 2) * 0.1 * moveAmt;
    hips.rotation.x = -(0.06 * moveAmt + 0.22 * runAmt * moveAmt) - clamp(accel * 0.012, -0.14, 0.14);
    torso.rotation.y = -hips.rotation.y * 0.6;
    // arms swing opposite to the legs: the left arm is furthest back as the left foot lands in
    // front. A stiff spring keeps the swing crisp at this cadence (a soft one lags half a step behind).
    const swing = -Math.sin(stepU * Math.PI * 2) * lerp(0.75, 1.1, runAmt) * moveAmt;
    const lagged = spring(armLag, swing, 1500, 46, dt);
    const al = arms[0];
    const ar = arms[1];
    if (al && ar) {
      al.rotation.x = -lagged + 0.35 * runAmt * moveAmt;
      ar.rotation.x = lagged + 0.35 * runAmt * moveAmt;
      // wings also lift outward on each step so the swing reads from behind
      const stepLift = moveAmt * (1 - runAmt) * (0.12 + 0.12 * (0.5 - 0.5 * Math.cos(stepU * Math.PI * 4)));
      const flap = runAmt * moveAmt * (0.3 + 0.12 * Math.sin(stepU * Math.PI * 4)) + stepLift;
      al.rotation.z = -flap;
      ar.rotation.z = flap;
    }
    // idle: breathing + occasional glance around
    const idle = 1 - moveAmt;
    idleTime = moveAmt < 0.05 ? idleTime + dt : 0;
    const breath = Math.sin(time * 2.4) * 0.022 * idle;
    torso.scale.set(1 - breath * 0.5, 1 + breath, 1 - breath * 0.5);
    const glance = idleTime > 2.5 ? Math.sin((idleTime - 2.5) * 0.9) * 0.45 * Math.min(1, (idleTime - 2.5) * 0.7) : 0;
    head.rotation.y = glance;
    // secondary: head lags behind accelerations, body jiggles on footfalls
    const hp = spring(headPitch, clamp(accel * 0.02, -0.25, 0.25) + 0.08 * runAmt * moveAmt, 170, 13, dt);
    head.rotation.x = hp;
    head.rotation.z = spring(headRoll, -hips.rotation.z * 0.8, 150, 12, dt);
    const j = spring(jiggle, -bob * 1.6, 320, 10, dt);
    torso.scale.y *= 1 + j;
    torso.scale.x *= 1 - j * 0.5;
    torso.scale.z *= 1 - j * 0.5;
  };

  const update = (dt: number, time: number, pose: MascotPose): void => {
    resetPose();
    root.visible = true;
    blinkT -= dt;
    let eyeOpen = 1;
    if (blinkT < 0) {
      eyeOpen = blinkT > -0.12 ? 0.12 : 1;
      if (blinkT < -0.12) blinkT = 2 + Math.random() * 3;
    }
    if (death) {
      deathT += dt;
      animateDeath(time);
      placeLegs();
      return;
    }
    for (const e of eyes) e.scale.y = EYE_SY * eyeOpen;
    for (const s of shines) s.visible = eyeOpen > 0.5;
    gait(dt, time, pose);

    let hopY = 0;
    if (pose.action === 'jump') {
      const u = pose.actionU;
      if (u < 0.1) {
        // anticipation crouch
        const k = Math.sin((u / 0.1) * Math.PI * 0.5);
        hips.position.y -= 0.08 * k;
        torso.scale.set(1 + 0.1 * k, 1 - 0.14 * k, 1 + 0.1 * k);
        for (const a of arms) a.rotation.x = 0.8 * k;
        head.rotation.x = 0.15 * k;
      } else {
        const a = clamp((u - 0.1) / 0.84, 0, 1);
        hopY = 4 * 0.9 * a * (1 - a);
        const st = a < 0.45 ? lerp(1.14, 1.0, a / 0.45) : lerp(1.0, 1.05, (a - 0.45) / 0.55);
        torso.scale.set(1 / Math.sqrt(st), st, 1 / Math.sqrt(st));
        if (pose.hold) {
          hips.rotation.z += Math.sin(time * 9) * 0.06;
          hopY += Math.sin(time * 5) * 0.03;
        }
        for (let i = 0; i < arms.length; i++) {
          const arm = arms[i];
          if (!arm) continue;
          arm.rotation.z = (i === 0 ? -1 : 1) * (lerp(1.3, 0.8, a) + Math.sin(time * 28) * 0.45);
          arm.rotation.x = -0.2;
        }
        // tuck legs, then reach for the ground
        const tuck = Math.sin(a * Math.PI);
        footPos[0].set(-HIP_X, FOOT_Y + 0.12 * tuck, -0.08 * tuck);
        footPos[1].set(HIP_X, FOOT_Y + 0.08 * tuck, 0.06 * tuck);
        head.rotation.x = lerp(-0.2, 0.15, a);
      }
      hips.rotation.x = -0.12;
      hips.rotation.z = 0;
    } else if (pose.action === 'roll') {
      const u = pose.actionU;
      const curl = u < 0.15 ? u / 0.15 : u > 0.86 ? (1 - u) / 0.14 : 1;
      rollSpin = pose.hold ? rollSpin + dt * 9 : u * Math.PI * 4;
      const ballR = BALL_R + 0.02;
      hips.position.y = lerp(HIP_Y, ballR, curl);
      hips.rotation.set(-rollSpin * curl, 0, 0);
      // centre the ball on the hips so it rolls about its own centre
      torso.position.y = lerp(TORSO_Y, -HEAD_Y, curl);
      torso.scale.set(1 + 0.04 * curl, 1 - 0.06 * curl, 1 + 0.04 * curl);
      for (let i = 0; i < arms.length; i++) {
          const a = arms[i];
          if (!a) continue;
        a.rotation.x = 1.4 * curl;
        a.rotation.z = (i === 0 ? 1 : -1) * 0.5 * curl;
      }
      // feet tuck against the ball and spin with it
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        tmpA.set(side * 0.1, -0.2, -0.12).applyAxisAngle(XAXIS, -rollSpin * curl);
        const tucked = tmpA.add(hips.position);
        const fp = footPos[i];
        if (fp) fp.lerp(tucked, curl);
      }
    }
    if (prevAction !== 'none' && pose.action === 'none') {
      landT = 0;
      emit('land', 1);
    }
    prevAction = pose.action;
    if (landT >= 0) {
      landT += dt;
      const k = Math.sin(clamp(landT / 0.22, 0, 1) * Math.PI);
      hips.position.y -= 0.06 * k;
      torso.scale.set(torso.scale.x * (1 + 0.1 * k), torso.scale.y * (1 - 0.15 * k), torso.scale.z * (1 + 0.1 * k));
      head.rotation.x += 0.15 * k;
      if (landT > 0.22) landT = -1;
    }
    rig.position.y += hopY;

    if (bumpT >= 0) {
      bumpT += dt;
      const t = bumpT;
      if (t < 0.12) {
        const k = Math.sin((t / 0.12) * Math.PI);
        torso.scale.set(1 + 0.14 * k, 1 + 0.04 * k, 1 - 0.22 * k);
        rig.rotation.x = 0.2 * k;
        head.rotation.x = 0.3 * k;
      } else {
        const k = Math.max(0, 1 - (t - 0.12) / 0.5);
        head.rotation.y = Math.sin((t - 0.12) * 28) * 0.45 * k;
        rig.rotation.x = 0.06 * k;
        for (let i = 0; i < arms.length; i++) {
        const a = arms[i];
        if (a) a.rotation.z = (i === 0 ? -1 : 1) * 0.5 * k;
      }
      }
      if (t > 0.65) bumpT = -1;
    }
    if (nopeT >= 0) {
      nopeT += dt;
      const k = Math.max(0, 1 - nopeT / 0.45);
      head.rotation.y = Math.sin(nopeT * 26) * 0.42 * k;
      torso.rotation.y = Math.sin(nopeT * 26) * 0.1 * k;
      for (let i = 0; i < arms.length; i++) {
        const a = arms[i];
        if (a) a.rotation.z = (i === 0 ? -1 : 1) * 0.7 * k;
      }
      if (nopeT > 0.45) nopeT = -1;
    }
    greetK = lerp(greetK, pose.greet && moveAmt < 0.05 ? 1 : 0, damp(7, dt));
    if (greetK > 0.01) {
      // friendly wave: right arm up and waggling, a happy little bounce and head tilt
      const ar = arms[1];
      if (ar) {
        ar.rotation.z = lerp(ar.rotation.z, 2.0 + Math.sin(time * 9) * 0.38, greetK);
        ar.rotation.x = lerp(ar.rotation.x, -0.15, greetK);
      }
      head.rotation.z += 0.1 * greetK + Math.sin(time * 4.5) * 0.03 * greetK;
      head.rotation.y *= 1 - greetK;
      hips.position.y += Math.abs(Math.sin(time * 4.5)) * 0.022 * greetK;
      mouth.scale.set(1 + 0.25 * greetK, 1 + 0.5 * greetK, 1);
    }
    if (danceT >= 0) {
      danceT += dt;
      animateDance(time);
    }
    placeLegs();
    const sh = rig.position.y;
    shadow.scale.setScalar(0.9 * (1 - clamp(sh / 1.4, 0, 0.55)));
    shadowMat.opacity = 1 - clamp(sh / 1.6, 0, 0.6);
  };

  /** Victory dance: hop, spin, arms up, squash-stretch landings. */
  const animateDance = (time: number): void => {
    const t = danceT;
    const hops = danceReduced ? HOPS_REDUCED : HOPS;
    const hopLen = 0.36;
    let y = 0;
    let st = 1;
    for (let i = 0; i < hops.length; i++) {
      const a = (t - (hops[i] ?? 0)) / hopLen;
      if (a >= 0 && a <= 1) {
        const big = i === hops.length - 1 ? 1.35 : 1;
        y = 4 * 0.42 * big * a * (1 - a);
        st = a < 0.15 ? 1 - 0.2 * Math.sin((a / 0.15) * Math.PI) : 1 + 0.12 * Math.sin(a * Math.PI);
        if (i >= danceLands && a > 0.97) {
          danceLands = i + 1;
          emit('dance-land', 1);
        }
      } else if (a > 1 && a < 1.25) {
        st = 1 - 0.18 * Math.sin(((a - 1) / 0.25) * Math.PI);
      }
    }
    rig.position.y = y;
    torso.scale.set(torso.scale.x / Math.sqrt(st), torso.scale.y * st, torso.scale.z / Math.sqrt(st));
    // spin on the second hop
    if (!danceReduced) {
      const s = clamp((t - 0.42) / 0.36, 0, 1);
      rig.rotation.y = s * s * (3 - 2 * s) * Math.PI * 2;
    }
    const wave = Math.sin(time * 16);
    for (let i = 0; i < arms.length; i++) {
          const a = arms[i];
          if (!a) continue;
      const side = i === 0 ? -1 : 1;
      a.rotation.z = side * (2.5 + wave * 0.35 * side);
      a.rotation.x = -0.2;
    }
    head.rotation.z = Math.sin(time * 8) * 0.18;
    head.rotation.x = -0.25;
    hips.rotation.z = Math.sin(time * 8) * 0.12;
    // feet kick
    const kick = Math.max(0, Math.sin(time * 16));
    footPos[0].y += kick * 0.05 * (y > 0.05 ? 1 : 0);
    footPos[1].y += (1 - kick) * 0.05 * (y > 0.05 ? 1 : 0);
    for (const e of eyes) e.scale.y = EYE_SY * 0.55; // happy squint
    mouth.scale.set(1.35, 1.8, 1); // big open smile
    if (t > (danceReduced ? 1.0 : 1.7)) {
      // settle into a happy bounce
      rig.position.y = Math.abs(Math.sin(time * 6)) * 0.05;
    }
  };

  const animateDeath = (time: number): void => {
    const t = deathT;
    if (death === 'fire') {
      const up = t < 0.3 ? Math.sin((t / 0.3) * Math.PI) * 0.45 : 0;
      rig.position.y = up + Math.max(0, deathStartY * (1 - t / 0.2));
      const k = clamp(t / 0.25, 0, 1);
      skin.color.copy(white).lerp(soot, k);
      limbMat.color.set(C_BODY).lerp(soot, k);
      legMat.color.set(C_LEG).lerp(soot, k);
      footMat.color.set(C_FOOT).lerp(soot, k);
      for (const [mm, , e0] of warmMats) mm.emissiveIntensity = ghost ? 0.45 : e0 * (1 - k);
      if (t < 0.3) {
        const st = 1 + Math.sin((t / 0.3) * Math.PI) * 0.25;
        torso.scale.set(1 / Math.sqrt(st), st, 1 / Math.sqrt(st));
        head.position.y = HEAD_Y + 0.08 * Math.sin((t / 0.3) * Math.PI);
        for (const e of eyes) e.scale.set(EYE_SX * 1.15, EYE_SY * 1.22, EYE_SZ);
      } else {
        const s2 = 1 - Math.min(0.12, (t - 0.3) * 0.4);
        torso.scale.set(1 + (1 - s2) * 0.6, s2, 1 + (1 - s2) * 0.6);
        hips.position.y = HIP_Y - 0.06;
        rig.rotation.z = Math.sin(time * 3) * 0.05;
        head.rotation.z = Math.sin(time * 2.2) * 0.12;
        for (const e of eyes) e.scale.set(EYE_SX, Math.sin(time * 5) > 0.8 ? 0.15 : EYE_SY, EYE_SZ);
      }
      for (let i = 0; i < arms.length; i++) {
        const a = arms[i];
        if (a) a.rotation.z = (i === 0 ? -1 : 1) * (t < 0.3 ? 2.4 : 0.25);
      }
      if (deathEvents === 0 && t > 0.08) {
        deathEvents = 1;
        emit('puff', 1);
      }
    } else if (death === 'hole') {
      const hang = 0.32;
      if (t < hang) {
        rig.position.y = deathStartY;
        head.rotation.x = 0.5 * clamp(t / 0.12, 0, 1);
        for (let i = 0; i < arms.length; i++) {
        const a = arms[i];
        if (a) a.rotation.z = (i === 0 ? -1 : 1) * (1.6 + Math.sin(time * 30 + i) * 0.5);
      }
        for (const e of eyes) e.scale.set(EYE_SX * 1.15, EYE_SY * 1.22, EYE_SZ);
        footPos[0].y += Math.max(0, Math.sin(time * 30)) * 0.06;
        footPos[1].y += Math.max(0, -Math.sin(time * 30)) * 0.06;
      } else {
        const ft = t - hang;
        rig.position.y = deathStartY - 9 * ft * ft;
        const st = 1 + Math.min(0.25, ft);
        torso.scale.set(1 / Math.sqrt(st), st, 1 / Math.sqrt(st));
        for (let i = 0; i < arms.length; i++) {
        const a = arms[i];
        if (a) a.rotation.z = (i === 0 ? -1 : 1) * 2.8;
      }
        if (deathEvents === 0 && rig.position.y < -0.9) {
          deathEvents = 1;
          emit('plop', 1);
        }
        if (rig.position.y < -1.8) root.visible = false;
      }
      shadow.visible = false;
    } else if (death === 'thorns') {
      const snag = 0.12;
      if (t < snag) {
        rig.position.z = -0.15 * (t / snag);
        rig.position.y = deathStartY * (1 - t / snag);
        torso.scale.set(1.12, 0.95, 0.8);
      } else {
        const a = clamp((t - snag) / 0.7, 0, 1);
        const e = 1 - Math.pow(1 - a, 2);
        rig.position.z = -0.15 + e * 0.42;
        rig.rotation.x = e * (Math.PI * 2 + Math.PI / 2);
        rig.position.y = Math.sin(a * Math.PI) * 0.5 + e * 0.32;
        for (let i = 0; i < arms.length; i++) {
        const arm = arms[i];
        if (arm) arm.rotation.z = (i === 0 ? -1 : 1) * 1.4;
      }
        if (a >= 1) {
          const wig = Math.sin(time * 10);
          footPos[0].y += wig * 0.04;
          footPos[1].y -= wig * 0.04;
          for (const e2 of eyes) e2.scale.set(EYE_SX, 0.2, EYE_SZ);
        }
        if (deathEvents === 0) {
          deathEvents = 1;
          emit('snag', 1);
        }
      }
    }
  };

  const reset = (): void => {
    death = null;
    deathT = 0;
    deathEvents = 0;
    bumpT = -1;
    nopeT = -1;
    danceT = -1;
    danceLands = 0;
    landT = -1;
    prevAction = 'none';
    skin.color.set('#ffffff');
    limbMat.color.set(C_BODY);
    legMat.color.set(C_LEG);
    footMat.color.set(C_FOOT);
    for (const [mm, , e0] of warmMats) mm.emissiveIntensity = ghost ? 0.45 : e0;
    for (const e of eyes) e.scale.set(EYE_SX, EYE_SY, EYE_SZ);
    shadow.visible = !ghost;
    root.visible = true;
    root.scale.set(1, 1, 1);
    resetPose();
    placeLegs();
  };

  const setGhost = (on: boolean): void => {
    ghost = on;
    for (const [m, c, e0] of warmMats) {
      m.emissive.set(on ? '#7fa8ff' : c);
      m.emissiveIntensity = on ? 0.45 : e0;
    }
    for (const m of [skin, limbMat, legMat, footMat, eyeMat, mouthMat]) {
      m.transparent = on;
      m.opacity = on ? 0.5 : 1;
      m.depthWrite = !on;
      m.needsUpdate = true;
    }
    for (const o of inks) o.visible = !on;
    for (const r of rims) r.color.value.set(on ? '#cfe0ff' : '#fff1b8');
    shineMat.transparent = on;
    shineMat.opacity = on ? 0.5 : 1;
    cheekMat.opacity = on ? 0.25 : 0.85;
    shadow.visible = !on;
  };

  reset();

  return {
    root,
    update,
    bump: () => {
      bumpT = 0;
    },
    nope: () => {
      if (nopeT < 0) nopeT = 0;
    },
    brace: () => {
      if (landT < 0) landT = 0;
    },
    celebrate: (reduced) => {
      danceT = 0;
      danceLands = 0;
      danceReduced = reduced;
    },
    die: (kind) => {
      deathStartY = rig.position.y;
      death = kind;
      deathT = 0;
      deathEvents = 0;
    },
    reset,
    setGhost,
    height: () => rig.position.y,
    onEvent: (cb) => {
      listener = cb;
    },
    feetWorld: () => {
      root.updateMatrixWorld(true);
      return feet.map((f, i) => {
        const p = f.getWorldPosition(new Vector3());
        return { x: p.x, y: p.y, z: p.z, planted: footDown[i] ?? false };
      });
    },
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of allMats) m.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      bodyTex.dispose();
    },
  };
};
