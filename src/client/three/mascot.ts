// "Pebble": an original round sunshine-yellow ball critter. The ball IS the body (no
// separate head): a big cute face on the front, two little arms with round hands, two
// legs with rounded shoe-like feet. Procedural rig:
//   root(yaw) -> rig(death/dance transforms) -> hips -> torso -> head (the ball + face)
//                                                             -> arms (shoulder -> elbow -> hand)
//                                            -> legs (two-bone IK hip -> knee -> ankle), feet (planted)
// The player watches Pebble from behind almost all the time, so the gait is built to read from the
// rear camera: hips set apart, feet that kick up behind him (soles flash on a run), arms that swing
// beside the ball rather than into it. Gait is distance-driven (stride matches speed, stance feet
// never slide) and idle/walk/run blend continuously by speed. Springs give secondary motion.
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
import { CELL, clamp, damp, lerp, wrapAngle } from './constants';
import { createCanvas, radialTexture } from './textures';

export type MascotAction = 'none' | 'jump' | 'roll';

export type MascotPose = {
  /** Current ground speed in cells/s. */
  speed: number;
  /**
   * Ground he really covers along his facing (cells/s, signed): his step cycle follows it, so his
   * feet keep step when the drawn path differs from his nominal speed (the inside of a corner, the
   * moment he turns round and back-pedals). Default: `speed`.
   */
  ground?: number;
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
const HIP_Y = 0.34; // hip joints / body pivot height
const TORSO_Y = -0.08; // ball bottom relative to hips
const HEAD_Y = BALL_R * BALL_SQ; // ball centre above the torso origin
const HIP_X = 0.18; // hips set apart: both legs show under the ball from behind
const STANCE_X = 0.2; // feet land a touch wider than the hips
const FOOT_Y = 0.06;
const THIGH = 0.15; // hip -> knee
const SHIN = 0.15; // knee -> ankle
const ARM_REST = 0.38; // arms hang this far outward (rad) so the hands clear the silhouette from behind
const UPPER_ARM = 0.125; // shoulder -> elbow
const FOREARM = 0.15; // elbow -> hand centre
const ELBOW_REST = 0.3; // relaxed bend (rad)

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

  // arms: chunky, pivot at the sides of the ball, hanging outward with a soft elbow so the round
  // hands read beside the body from behind
  const armGeo = new CapsuleGeometry(0.064, UPPER_ARM - 0.03, 6, 14);
  armGeo.translate(0, -UPPER_ARM / 2, 0);
  const foreGeo = new CapsuleGeometry(0.062, FOREARM - 0.07, 6, 14);
  foreGeo.translate(0, -(FOREARM - 0.04) / 2, 0);
  const handGeo = new SphereGeometry(0.104, 18, 14);
  const arms: Group[] = [];
  const elbows: Group[] = [];
  for (const side of [-1, 1]) {
    const pivot = new Group();
    pivot.position.set(side * BALL_R * 0.92, HEAD_Y - 0.035, 0.0);
    const limb = new Group();
    limb.rotation.z = side * ARM_REST;
    const arm = ink(new Mesh(armGeo, limbMat));
    const elbow = new Group();
    elbow.position.y = -UPPER_ARM;
    const fore = ink(new Mesh(foreGeo, limbMat));
    const hand = ink(new Mesh(handGeo, limbMat));
    hand.position.y = -FOREARM;
    hand.scale.set(1, 1.04, 1.08);
    elbow.add(fore, hand);
    limb.add(arm, elbow);
    pivot.add(limb);
    torso.add(pivot);
    arms.push(pivot);
    elbows.push(elbow);
  }
  // legs (hip -> knee -> ankle, solved every frame) + big rounded shoe-like feet, planted in rig space
  const thighGeo = new CylinderGeometry(0.096, 0.088, 1, 14);
  const shinGeo = new CylinderGeometry(0.088, 0.078, 1, 14);
  const kneeGeo = new SphereGeometry(0.089, 14, 10);
  const footGeo = new SphereGeometry(0.118, 20, 14);
  footGeo.scale(1.0, 0.6, 1.4);
  footGeo.translate(0, 0.0, -0.045);
  const thighs: Mesh[] = [];
  const shins: Mesh[] = [];
  const knees: Mesh[] = [];
  const feet: Group[] = [];
  for (let i = 0; i < 2; i++) {
    const thigh = ink(new Mesh(thighGeo, legMat));
    const shin = ink(new Mesh(shinGeo, legMat));
    const knee = ink(new Mesh(kneeGeo, legMat));
    rig.add(thigh, shin, knee);
    thighs.push(thigh);
    shins.push(shin);
    knees.push(knee);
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

  const geos = [ballGeo, eyeGeo, shineGeo, cheekGeo, mouthGeo, armGeo, foreGeo, handGeo, thighGeo, shinGeo, kneeGeo, footGeo, shadowGeo];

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
  let rollGoal = 0;
  let rollU = 0;
  let leanT = 0;
  let leanS = 0;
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
  const tmpD = new Vector3();
  const tmpE = new Vector3();
  const tmpF = new Vector3();
  const UP = new Vector3(0, 1, 0);
  const XAXIS = new Vector3(1, 0, 0);
  let listener: ((e: MascotEvent, intensity: number) => void) | null = null;
  const emit = (e: MascotEvent, i: number): void => listener?.(e, i);

  /** Feet targets in rig space: [x, y, z] per foot. */
  const footPos: [Vector3, Vector3] = [new Vector3(-STANCE_X, FOOT_Y, 0), new Vector3(STANCE_X, FOOT_Y, 0)];
  /** Foot pitch (toe up > 0) per foot: toe-off / heel-strike roll. */
  const footPitch: [number, number] = [0, 0];
  const footDown: [boolean, boolean] = [true, true];
  // limb pose at the end of a jump / roll: blended back into the gait so nothing pops on landing
  const heldFoot: [Vector3, Vector3] = [new Vector3(), new Vector3()];
  const heldPitch: [number, number] = [0, 0];
  const heldArm: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  let heldK = 0;
  let heldDur = 0.14;

  /** Stretches a unit cylinder from a (top) to b (bottom). */
  const segment = (m: Mesh, a: Vector3, b: Vector3): void => {
    const len = a.distanceTo(b);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    if (len > 1e-4) m.quaternion.setFromUnitVectors(UP, tmpE.copy(a).sub(b).divideScalar(len));
    m.scale.set(1, Math.max(0.01, len), 1);
  };

  const placeLegs = (): void => {
    // two-bone IK in rig space: hip (follows the hips group) -> knee (bends forward and a little
    // outward) -> ankle. Past full reach the leg stretches like rubber hose instead of popping.
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const foot = feet[i];
      const thigh = thighs[i];
      const shin = shins[i];
      const knee = knees[i];
      const fp = footPos[i];
      if (!foot || !thigh || !shin || !knee || !fp) continue;
      foot.position.copy(fp);
      foot.rotation.set(footPitch[i] ?? 0, -side * 0.16, 0);
      tmpA.set(side * HIP_X, 0.0, 0.02).applyEuler(hips.rotation).add(hips.position);
      tmpB.set(fp.x, fp.y + 0.03, fp.z + 0.015);
      tmpC.copy(tmpB).sub(tmpA);
      const d = tmpC.length();
      tmpD.copy(tmpA).add(tmpB).multiplyScalar(0.5);
      if (d > 1e-4 && d < (THIGH + SHIN) * 0.995) {
        tmpC.divideScalar(d);
        tmpF.set(side * 0.3, 0.1, -1).applyEuler(hips.rotation);
        tmpF.addScaledVector(tmpC, -tmpF.dot(tmpC));
        if (tmpF.lengthSq() > 1e-6) tmpD.addScaledVector(tmpF.normalize(), Math.sqrt(Math.max(0, THIGH * THIGH - (d * d) / 4)));
      }
      knee.position.copy(tmpD);
      segment(thigh, tmpA, tmpD);
      segment(shin, tmpD, tmpB);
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
    for (const e of elbows) e.rotation.set(ELBOW_REST, 0, 0);
    mouth.scale.set(1, 1, 1);
    footPos[0].set(-STANCE_X, FOOT_Y, 0);
    footPos[1].set(STANCE_X, FOOT_Y, 0);
    for (const f of feet) f.scale.set(1, 1, 1);
    footPitch[0] = 0;
    footPitch[1] = 0;
  };

  const hermite = (p0: number, m0: number, p1: number, m1: number, t: number): number => {
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * m1;
  };

  const gait = (dt: number, time: number, pose: MascotPose): void => {
    const v = pose.speed; // cells/s
    moveAmt = lerp(moveAmt, clamp(v / 0.9, 0, 1), damp(12, dt));
    runAmt = lerp(runAmt, clamp((v - WALK_SPEED) / (RUN_SPEED - WALK_SPEED), 0, 1), damp(7, dt));
    const m = moveAmt;
    const r = runAmt * moveAmt;
    // a springy jog (6 footfalls/s) that opens into a bounding run with long flights (6.7/s).
    // Pebble covers ground fast for his size, so each foot is planted only as long as his short
    // legs can reach (L); the rest of the cycle the foot is in the air, kicked up behind him.
    const stride = lerp(2.2, 3.6, runAmt); // units per full cycle (2 steps)
    const L = lerp(0.46, 0.52, runAmt); // ground covered by a planted foot
    const beta = L / stride; // stance fraction per foot
    const front = L * 0.45;
    const back = L * 0.55;
    const prevPhase = phase;
    const gu = (pose.ground ?? v) * CELL; // units/s
    phase = (((phase + (gu * dt) / stride) % 1) + 1) % 1;
    // footfalls at phase 0 and 0.5
    const crossed = (a: number, b: number, mark: number): boolean => (a <= b ? a < mark && b >= mark : a < mark || b >= mark);
    if (v > 0.25 && gu > 0 && pose.action === 'none' && (crossed(prevPhase, phase, 0.5) || crossed(prevPhase, phase, 0.999))) {
      emit('step', clamp(v / RUN_SPEED, 0.3, 1));
    }
    const lift = lerp(0.115, 0.25, runAmt);
    const kickBack = lerp(0.5, 0.95, runAmt);
    const soleFlash = lerp(0.85, 1.45, runAmt);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const p = (phase + i * 0.5) % 1;
      let f: number;
      let y = 0;
      let pitch: number;
      let x = lerp(STANCE_X, STANCE_X * 0.94, runAmt);
      footDown[i] = p < beta && m > 0.5;
      if (p < beta) {
        // planted: heel strike, flat, heel peels off as the body passes over
        const k = p / beta;
        f = front - k * L;
        pitch = k < 0.25 ? 0.3 * (1 - k / 0.25) : k > 0.55 ? -0.55 * ((k - 0.55) / 0.45) ** 2 : 0;
      } else {
        // swing: the foot keeps going back and up (heel towards his bottom, sole at the camera),
        // then tucks through under the ball and reaches down for the next step
        const s = (p - beta) / (1 - beta);
        // (it lingers behind him while the other foot is planted, then whips through)
        f = hermite(-back, -kickBack, front, -0.45, Math.pow(s, lerp(1.25, 1.7, runAmt)));
        // (held up for most of the flight: from behind both feet show under the ball, not one long leg)
        y = Math.pow(Math.sin(Math.pow(s, 0.8) * Math.PI), lerp(0.8, 0.5, runAmt)) * lift;
        const k = s < 0.25 ? s / 0.25 : (s - 0.25) / 0.75;
        const e = k * k * (3 - 2 * k);
        pitch = s < 0.25 ? lerp(-0.55, -soleFlash, e) : lerp(-soleFlash, 0.3, e);
        x += 0.04 * Math.sin(s * Math.PI);
      }
      footPitch[i] = pitch * m;
      const fp = footPos[i];
      if (fp) fp.set(side * x, FOOT_Y + y * m, -f * m);
    }
    // body: one arc per step, lowest as the planted foot passes under him (he loads the leg),
    // highest in the middle of the flight between footfalls
    const u = phase - beta / 2; // 0 = the left foot is right under him
    const stepC = Math.cos(u * Math.PI * 4); // +1 mid-stance, -1 mid-flight
    const bob = (0.5 - 0.5 * stepC) * lerp(0.05, 0.075, runAmt) * m;
    const accel = dt > 0 ? (v - prevSpeed) / dt : 0;
    prevSpeed = v;
    const idle = 1 - m;
    idleTime = m < 0.05 ? idleTime + dt : 0;
    const settle = Math.min(1, idleTime);
    hips.position.y = HIP_Y + bob - (0.03 + 0.025 * runAmt) * m; // he sits into his stride: bent knees, no stilts
    // waddle: his weight shifts over the planted foot and he tips towards it; shoulders counter-rotate
    const sway = Math.cos(u * Math.PI * 2); // +1 on the left foot
    hips.position.x = -sway * lerp(0.034, 0.02, runAmt) * m + Math.sin(idleTime * 0.7) * 0.012 * idle * settle;
    hips.rotation.z = sway * lerp(0.075, 0.045, runAmt) * m + clamp(pose.yawRate * 0.05, -0.27, 0.27);
    hips.rotation.y = Math.sin(u * Math.PI * 2) * 0.12 * m;
    leanT = -(0.05 * m + 0.27 * r) - clamp(accel * 0.012, -0.14, 0.14);
    torso.rotation.y = -hips.rotation.y * 0.6;
    // arms swing opposite to the legs (left arm back as the left foot lands in front), about his
    // sideways axis so the hands stay beside the ball, flaring out a little on the back swing and
    // folding at the elbow on the way forward. A stiff spring adds follow-through when he stops.
    const sw = spring(armLag, Math.cos((phase - 0.03) * Math.PI * 2) * m, 1500, 46, dt);
    const amp = lerp(0.8, 1.12, runAmt);
    const breath = Math.sin(time * 2.4) * 0.022 * idle;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const arm = arms[i];
      const elbow = elbows[i];
      if (!arm || !elbow) continue;
      const fwd = side * sw; // +1 = this arm is forward
      arm.rotation.x = fwd * amp + 0.12 * r + Math.sin(time * 2.4 + i * 1.3) * 0.035 * idle;
      arm.rotation.z = side * (lerp(0.06, 0.2, runAmt) * m + (lerp(0.3, 0.4, runAmt) * Math.max(0, -fwd) - 0.1 * Math.max(0, fwd)) * m + breath * 2.2);
      elbow.rotation.x = ELBOW_REST + lerp(0.22, 0.95, runAmt) * m + 0.7 * Math.max(0, fwd) * m;
    }
    // idle: breathing + an occasional look around (he turns far enough to show his cheek from behind)
    torso.scale.set(1 - breath * 0.5, 1 + breath, 1 - breath * 0.5);
    const gt = idleTime - 2.2;
    let glance = 0;
    if (gt > 0) {
      const g = Math.sin(gt * 1.15);
      const a = clamp((Math.abs(g) - 0.15) / 0.55, 0, 1);
      glance = Math.sign(g) * a * a * (3 - 2 * a) * Math.min(1, gt * 1.5) * (1 - greetK);
    }
    head.rotation.y = glance * 0.8;
    torso.rotation.y += glance * 0.55;
    hips.rotation.z += glance * 0.05;
    // secondary: head lags behind accelerations, the ball squashes on each footfall and
    // stretches in flight, and wobbles when he sets off or stops
    const hp = spring(headPitch, clamp(accel * 0.02, -0.25, 0.25) + 0.06 * r, 170, 13, dt);
    head.rotation.x = hp + stepC * 0.025 * m;
    head.rotation.z = spring(headRoll, -hips.rotation.z * 0.6, 150, 12, dt);
    const j = spring(jiggle, clamp(accel * 0.003, -0.07, 0.07), 260, 9, dt) - stepC * lerp(0.028, 0.065, runAmt) * m;
    torso.scale.y *= 1 + j;
    torso.scale.x *= 1 - j * 0.5;
    torso.scale.z *= 1 - j * 0.5;
  };

  const smooth01 = (t: number): number => {
    const k = clamp(t, 0, 1);
    return k * k * (3 - 2 * k);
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
    let spinX = 0;
    if (pose.action === 'jump') {
      const u = pose.actionU;
      let air = 1;
      if (u < 0.1) {
        // anticipation: squat, arms thrown back
        const k = Math.sin((u / 0.1) * Math.PI * 0.5);
        air = k;
        hips.position.y -= 0.09 * k;
        torso.scale.set(torso.scale.x * (1 + 0.1 * k), torso.scale.y * (1 - 0.1 * k), torso.scale.z * (1 + 0.1 * k));
        for (let i = 0; i < 2; i++) {
          const side = i === 0 ? -1 : 1;
          const arm = arms[i];
          const elbow = elbows[i];
          if (!arm || !elbow) continue;
          arm.rotation.x = lerp(arm.rotation.x, -0.95, k);
          arm.rotation.z = lerp(arm.rotation.z, side * 0.3, k);
          elbow.rotation.x = lerp(elbow.rotation.x, 0.45, k);
        }
        head.rotation.x += 0.12 * k;
      } else {
        const a = clamp((u - 0.1) / 0.84, 0, 1);
        hopY = 4 * 0.9 * a * (1 - a);
        const st = a < 0.45 ? lerp(1.14, 1.0, a / 0.45) : lerp(1.0, 1.05, (a - 0.45) / 0.55);
        torso.scale.set(1 / Math.sqrt(st), st, 1 / Math.sqrt(st));
        if (pose.hold) hopY += Math.sin(time * 5) * 0.03;
        // arms fly up in a V on the way up and float back down to his sides for the landing
        const up = 1 - smooth01((a - 0.3) / 0.65);
        const flutter = pose.hold ? Math.sin(time * 15) * 0.22 : 0;
        // knees up: feet tuck up behind him (soles to the camera), then reach for the ground
        const tuck = Math.pow(Math.sin(a * Math.PI), 0.8);
        const reach = smooth01((a - 0.72) / 0.28);
        for (let i = 0; i < 2; i++) {
          const side = i === 0 ? -1 : 1;
          const arm = arms[i];
          const elbow = elbows[i];
          if (arm && elbow) {
            arm.rotation.z = side * (lerp(0.85, 2.2, up) + flutter);
            arm.rotation.x = lerp(0.1, -0.12, up);
            elbow.rotation.x = lerp(0.55, 0.2, up);
          }
          footPos[i]?.set(side * STANCE_X * (1 + 0.1 * tuck), FOOT_Y + (i === 0 ? 0.17 : 0.13) * tuck, (i === 0 ? 0.1 : 0.17) * tuck - 0.05 * reach);
          footPitch[i] = -1.05 * tuck + 0.3 * reach;
        }
        head.rotation.x = lerp(-0.2, 0.15, a);
      }
      leanT = lerp(leanT, -0.12, air);
      hips.rotation.z *= 1 - air;
      hips.rotation.y *= 1 - air;
      hips.position.x *= 1 - air;
      if (pose.hold) hips.rotation.z += Math.sin(time * 9) * 0.06;
    } else if (pose.action === 'roll') {
      const u = pose.actionU;
      const curl = smooth01(u < 0.15 ? u / 0.15 : u > 0.86 ? (1 - u) / 0.14 : 1);
      // he rolls forward a whole number of turns, so he comes out of the ball the right way up
      if (prevAction !== 'roll') {
        rollSpin = 0;
        rollGoal = Math.PI * 4;
        rollU = u;
      }
      if (pose.hold) {
        rollSpin += dt * 10;
        rollGoal = Math.ceil((rollSpin + Math.PI) / (Math.PI * 2)) * Math.PI * 2;
      } else if (u >= 0.88) rollSpin = rollGoal;
      else rollSpin += (rollGoal - rollSpin) * Math.min(1, Math.max(0, u - rollU) / (0.88 - u));
      rollU = u;
      spinX = -rollSpin;
      leanT = 0;
      const ballR = BALL_R + 0.02;
      hips.position.set(hips.position.x * (1 - curl), lerp(hips.position.y, ballR, curl), 0);
      hips.rotation.y *= 1 - curl;
      hips.rotation.z *= 1 - curl;
      // centre the ball on the hips so it rolls about its own centre
      torso.position.y = lerp(TORSO_Y, -HEAD_Y, curl);
      torso.rotation.y *= 1 - curl;
      torso.scale.set(1 + 0.04 * curl, 1 - 0.06 * curl, 1 + 0.04 * curl);
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        const arm = arms[i];
        const elbow = elbows[i];
        if (arm && elbow) {
          // arms hug the ball
          arm.rotation.x = lerp(arm.rotation.x, 1.3, curl);
          arm.rotation.z = lerp(arm.rotation.z, -side * 0.38, curl);
          elbow.rotation.x = lerp(elbow.rotation.x, 1.5, curl);
        }
        // popping out of the ball he lands on both feet (not mid-stride on one long leg)
        if (u > 0.5) {
          footPos[i]?.set(side * STANCE_X, FOOT_Y, i === 0 ? 0.05 : -0.04);
          footPitch[i] = 0;
        }
        // feet tuck against the ball and spin with it
        tmpA.set(side * 0.15, -0.26, -0.13).applyAxisAngle(XAXIS, spinX);
        tmpA.y += ballR;
        footPos[i]?.lerp(tmpA, curl);
        footPitch[i] = lerp(footPitch[i] ?? 0, wrapAngle(spinX), curl);
      }
    }
    leanS = lerp(leanS, leanT, damp(22, dt));
    hips.rotation.x = leanS + spinX;
    // landing: carry the limbs from where the jump / roll left them back into the gait
    if (pose.action !== 'none') {
      heldK = 1;
      heldDur = pose.action === 'roll' ? 0.2 : 0.14;
      for (let i = 0; i < 2; i++) {
        const fp = footPos[i];
        if (fp) heldFoot[i]?.copy(fp);
        heldPitch[i] = footPitch[i] ?? 0;
        heldArm[i * 3] = arms[i]?.rotation.x ?? 0;
        heldArm[i * 3 + 1] = arms[i]?.rotation.z ?? 0;
        heldArm[i * 3 + 2] = elbows[i]?.rotation.x ?? 0;
      }
    } else if (heldK > 0) {
      heldK = Math.max(0, heldK - dt / heldDur);
      const w = smooth01(heldK);
      for (let i = 0; i < 2; i++) {
        const hf = heldFoot[i];
        const arm = arms[i];
        const elbow = elbows[i];
        if (hf) footPos[i]?.lerp(hf, w);
        footPitch[i] = lerp(footPitch[i] ?? 0, heldPitch[i] ?? 0, w);
        if (arm) {
          arm.rotation.x = lerp(arm.rotation.x, heldArm[i * 3] ?? 0, w);
          arm.rotation.z = lerp(arm.rotation.z, heldArm[i * 3 + 1] ?? 0, w);
        }
        if (elbow) elbow.rotation.x = lerp(elbow.rotation.x, heldArm[i * 3 + 2] ?? 0, w);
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
      torso.scale.set(torso.scale.x * (1 + 0.08 * k), torso.scale.y * (1 - 0.12 * k), torso.scale.z * (1 + 0.08 * k));
      head.rotation.x += 0.15 * k;
      // arms pop out for balance
      for (let i = 0; i < 2; i++) {
        const arm = arms[i];
        if (arm) arm.rotation.z += (i === 0 ? -1 : 1) * 0.35 * k;
      }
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
    heldK = 0;
    leanS = 0;
    leanT = 0;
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
