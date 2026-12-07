// Renderer, post stack, sky, lights, shadows, environment and fog.
// Shadows: PCF (soft radius) on a 1024 map with a tight frustum that follows the player.
// Post: RenderPass -> UnrealBloom (half res) -> OutputPass (ACES tone map + sRGB)
//       -> colour grade (lift/gamma/gain, split-tone, saturation, vignette, grain) -> FXAA.
//       (tone map + sRGB + grade are one full-screen pass.)
// Quality is adaptive: tier 2 = full, 1 = no bloom, 0 = no post + lower pixel ratio.
import {
  NeutralToneMapping,
  BackSide,
  Color,
  DirectionalLight,
  Fog,
  HalfFloatType,
  HemisphereLight,
  LessEqualDepth,
  Mesh,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  PointLight,
  RawShaderMaterial,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { lerp } from './constants';

export type Palette = {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  sunGlow: string;
  fog: string;
  hemiSky: string;
  hemiGround: string;
  sun: string;
};

/** Clear daylight: blue sky with soft cumulus, white-warm sun, grass bounce. */
export const CONCRETE_GARDEN: Palette = {
  skyTop: '#3f7fd6',
  skyMid: '#7fb2ea',
  skyHorizon: '#d4e4f2',
  sunGlow: '#fff3da',
  fog: '#c9d8e4',
  hemiSky: '#bcd6f5',
  hemiGround: '#6f805a',
  sun: '#fff1dc',
};

export const GHOST: Palette = {
  skyTop: '#5c78c0',
  skyMid: '#a6bbea',
  skyHorizon: '#d8e3fb',
  sunGlow: '#e6efff',
  fog: '#c4d3f0',
  hemiSky: '#dfeaff',
  hemiGround: '#7f93bb',
  sun: '#e2ecff',
};

/**
 * Distance haze of the full-quality view: a trap 12 cells (36 units) down a straight corridor is still
 * clearly in view, the far end of the longest corridor fades into the sky. (Per tier: engine/quality.)
 */
export const FOG_NEAR = 30;
export const FOG_FAR = 96;
/** Half-width of the sun shadow frustum (world units) until the engine sets one. */
const SHADOW_SPAN = 23;
/** The sun light sits this far from the middle of its shadow frustum. */
const SUN_BACK = 34;
/** Direction the sun light comes from (normalised in code). */
const SUN_DIR = new Vector3(-0.27, 0.925, 0.27).normalize();
const SUN_INTENSITY = 3.3;
const HEMI_INTENSITY = 1.0;

export type SceneKit = {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  fog: Fog;
  sun: DirectionalLight;
  /** One warm flickering light parked on the nearest visible fire (intensity 0 = off). */
  fireLight: PointLight;
  /** Warm spill from the exit arch. */
  exitLight: PointLight;
  /** 0 = normal palette, 1 = ghost palette. */
  setTint: (t: number) => void;
  setFogRange: (near: number, far: number) => void;
  /** Keep the shadow frustum centred on (x, z): the middle of what the camera sees along the corridor. */
  followShadow: (x: number, z: number, casterMoved?: boolean) => void;
  /** Half-width of the shadow frustum in world units (follows the sight distance of the quality tier). */
  setShadowSpan: (half: number) => void;
  /** Far clip plane (the ghost overview of a big maze hangs higher than a small one's). */
  setViewDistance: (far: number) => void;
  setSize: (w: number, h: number, pixelRatio: number) => void;
  /** 2 = bloom + FXAA + grade, 1 = FXAA + grade, 0 = direct render. */
  setQuality: (q: number) => void;
  quality: () => number;
  /** Sun shadow map edge in texels (re-allocated on change). */
  setShadowMapSize: (size: number) => void;
  render: () => void;
  /**
   * Compile every material of the scene for the target it will really be drawn into, without
   * blocking where the browser can compile in parallel. (Compiling for the canvas while the frame
   * goes through the post stack builds every program twice, the used half synchronously.)
   */
  compileAsync: () => Promise<void>;
  dispose: () => void;
};

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uSunGlow;
uniform vec3 uSunDir;
varying vec3 vDir;
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + 1.7; a *= 0.5; }
  return v;
}
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.32, h));
  c = mix(c, uTop, smoothstep(0.28, 0.9, h));
  float s = max(dot(d, uSunDir), 0.0);
  c += uSunGlow * (pow(s, 6.0) * 0.35 + pow(s, 64.0) * 0.6);
  // soft cumulus: fbm on a plane projection of the upper hemisphere
  vec2 p = d.xz / (d.y + 0.12) * 1.6;
  float n = fbm(p + vec2(0.0, 0.4));
  float cov = smoothstep(0.48, 0.78, n) * smoothstep(0.02, 0.18, d.y);
  float shade = fbm(p * 1.7 + 3.1);
  vec3 cloud = mix(vec3(0.78, 0.82, 0.88), vec3(1.0, 0.99, 0.97), smoothstep(0.3, 0.8, shade));
  c = mix(c, cloud, cov * 0.92);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

const NO_TEX: Texture | null = null;

/**
 * The final display pass: tone map + sRGB encode (exactly what three's OutputPass does) and then the
 * display-space colour grade, vignette and grain, in ONE full-screen pass instead of two.
 */
const makeFinalMaterial = (): RawShaderMaterial =>
  new RawShaderMaterial({
    name: 'TrustMeFinal',
    defines: { NEUTRAL_TONE_MAPPING: '', SRGB_TRANSFER: '' },
    uniforms: {
      tDiffuse: { value: NO_TEX },
      toneMappingExposure: { value: 1 },
      uTime: { value: 0 },
      uLift: { value: new Vector3(0.01, 0.012, 0.022) },
      uGamma: { value: new Vector3(1.0, 1.0, 1.0) },
      uGain: { value: new Vector3(1.02, 1.0, 0.97) },
      uSat: { value: 1.06 },
      uVignette: { value: 0.3 },
      uGrain: { value: 0.02 },
      uShadowTint: { value: new Vector3(-0.012, 0.0, 0.02) },
      uHighTint: { value: new Vector3(0.018, 0.01, -0.01) },
    },
    vertexShader: /* glsl */ `
      precision highp float;
      uniform mat4 modelViewMatrix;
      uniform mat4 projectionMatrix;
      attribute vec3 position;
      attribute vec2 uv;
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D tDiffuse;
      #include <tonemapping_pars_fragment>
      #include <colorspace_pars_fragment>
      uniform float uTime;
      uniform vec3 uLift;
      uniform vec3 uGamma;
      uniform vec3 uGain;
      uniform float uSat;
      uniform float uVignette;
      uniform float uGrain;
      uniform vec3 uShadowTint;
      uniform vec3 uHighTint;
      varying vec2 vUv;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main() {
        vec4 tex = texture2D(tDiffuse, vUv);
        tex.rgb = NeutralToneMapping(tex.rgb);
        tex = sRGBTransferOETF(tex);
        vec3 c = tex.rgb;
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c += uShadowTint * (1.0 - smoothstep(0.0, 0.5, l)) + uHighTint * smoothstep(0.45, 1.0, l);
        c = uGain * (c + uLift * (1.0 - c));
        c = pow(max(c, 0.0), 1.0 / uGamma);
        float l2 = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l2), c, uSat);
        vec2 q = vUv - 0.5;
        float v = 1.0 - dot(q, q) * uVignette * 2.2;
        c *= v;
        c += (hash(vUv * 731.0 + uTime) - 0.5) * uGrain;
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), tex.a);
      }`,
  });

export const createSceneKit = (container: HTMLElement): SceneKit => {
  const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  // re-rendered only when something that casts a shadow has moved (see followShadow)
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.touchAction = 'none';
  canvas.style.userSelect = 'none';
  canvas.style.setProperty('-webkit-user-select', 'none');
  canvas.style.setProperty('-webkit-touch-callout', 'none');
  canvas.style.setProperty('-webkit-tap-highlight-color', 'transparent');
  container.appendChild(canvas);

  const scene = new Scene();
  const fog = new Fog(CONCRETE_GARDEN.fog, FOG_NEAR, FOG_FAR);
  scene.fog = fog;
  scene.background = new Color(CONCRETE_GARDEN.skyHorizon);
  const camera = new PerspectiveCamera(72, 1, 0.05, 140);

  const skyUniforms = {
    uTop: { value: new Color(CONCRETE_GARDEN.skyTop) },
    uMid: { value: new Color(CONCRETE_GARDEN.skyMid) },
    uHorizon: { value: new Color(CONCRETE_GARDEN.skyHorizon) },
    uSunGlow: { value: new Color(CONCRETE_GARDEN.sunGlow) },
    uSunDir: { value: SUN_DIR.clone() },
  };
  const skyGeo = new SphereGeometry(100, 32, 16);
  const skyMat = new ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: BackSide,
    depthWrite: false,
    depthFunc: LessEqualDepth,
    fog: false,
  });
  const sky = new Mesh(skyGeo, skyMat);
  // Drawn after every other opaque object, at the far plane: only the pixels the maze leaves
  // uncovered run the cloud shader (it used to shade the whole screen first, then get painted over).
  sky.renderOrder = 1000;
  sky.frustumCulled = false;
  sky.onBeforeRender = () => {
    sky.position.copy(camera.position);
  };
  scene.add(sky);

  // image-based ambient/specular from the same gradient sky
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new Scene();
  const envSky = new Mesh(skyGeo, skyMat);
  envScene.add(envSky);
  const envRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.45;
  pmrem.dispose();

  const hemi = new HemisphereLight(CONCRETE_GARDEN.hemiSky, CONCRETE_GARDEN.hemiGround, HEMI_INTENSITY);
  scene.add(hemi);
  const sun = new DirectionalLight(CONCRETE_GARDEN.sun, SUN_INTENSITY);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3;
  const sc = sun.shadow.camera;
  let shadowSpan = SHADOW_SPAN;
  const applyShadowSpan = (): void => {
    sc.left = -shadowSpan;
    sc.right = shadowSpan;
    sc.top = shadowSpan;
    sc.bottom = -shadowSpan;
    sc.near = 1;
    // (deep enough for the ground at the far corner of the frustum, seen along the slanted sun)
    sc.far = SUN_BACK + shadowSpan * 1.45 * Math.hypot(SUN_DIR.x, SUN_DIR.z) + 4;
    sc.updateProjectionMatrix();
  };
  applyShadowSpan();
  scene.add(sun);
  scene.add(sun.target);

  const fireLight = new PointLight('#ff8a3a', 0, 6.5, 1.6);
  fireLight.position.set(0, 0.8, 0);
  scene.add(fireLight);
  const exitLight = new PointLight('#ffcf80', 0, 7, 1.5);
  scene.add(exitLight);

  // ---- post ----
  const size = new Vector2(1, 1);
  const rt = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 0 });
  const composer = new EffectComposer(renderer, rt);
  const renderPass = new RenderPass(scene, camera);
  const bloom = new UnrealBloomPass(new Vector2(256, 256), 0.3, 0.5, 1.15);
  const grade = new ShaderPass(makeFinalMaterial());
  const fxaa = new FXAAPass();
  composer.addPass(renderPass);
  composer.addPass(bloom);
  composer.addPass(grade);
  composer.addPass(fxaa);
  let quality = 2;
  let pr = 1;

  const applyQuality = (): void => {
    bloom.enabled = quality >= 2;
    fxaa.enabled = quality >= 1;
    grade.enabled = quality >= 1;
  };
  applyQuality();

  const setSize = (w: number, h: number, pixelRatio: number): void => {
    pr = pixelRatio;
    size.set(w, h);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    // bloom at half resolution
    bloom.setSize(Math.max(1, Math.round((w * pr) / 2)), Math.max(1, Math.round((h * pr) / 2)));
  };

  const a = new Color();
  const b = new Color();
  const mixInto = (target: Color, from: string, to: string, t: number): void => {
    a.set(from);
    b.set(to);
    target.copy(a).lerp(b, t);
  };
  const setTint = (t: number): void => {
    mixInto(skyUniforms.uTop.value, CONCRETE_GARDEN.skyTop, GHOST.skyTop, t);
    mixInto(skyUniforms.uMid.value, CONCRETE_GARDEN.skyMid, GHOST.skyMid, t);
    mixInto(skyUniforms.uHorizon.value, CONCRETE_GARDEN.skyHorizon, GHOST.skyHorizon, t);
    mixInto(skyUniforms.uSunGlow.value, CONCRETE_GARDEN.sunGlow, GHOST.sunGlow, t);
    mixInto(fog.color, CONCRETE_GARDEN.fog, GHOST.fog, t);
    mixInto(hemi.color, CONCRETE_GARDEN.hemiSky, GHOST.hemiSky, t);
    mixInto(hemi.groundColor, CONCRETE_GARDEN.hemiGround, GHOST.hemiGround, t);
    mixInto(sun.color, CONCRETE_GARDEN.sun, GHOST.sun, t);
    sun.intensity = lerp(SUN_INTENSITY, 1.4, t);
    hemi.intensity = lerp(HEMI_INTENSITY, 1.5, t);
    const sat = grade.uniforms['uSat'];
    if (sat) sat.value = lerp(1.06, 0.8, t);
    const hi = grade.uniforms['uHighTint'];
    if (hi && hi.value instanceof Vector3) hi.value.set(lerp(0.018, -0.01, t), lerp(0.01, 0.01, t), lerp(-0.01, 0.04, t));
    if (scene.background instanceof Color) scene.background.copy(fog.color);
  };

  let shadowSize = 1024;
  const setShadowMapSize = (px: number): void => {
    const next = Math.max(256, Math.min(2048, Math.round(px)));
    if (next === shadowSize) return;
    shadowSize = next;
    shadowX = Number.NaN;
    sun.shadow.mapSize.set(next, next);
    // three re-creates the depth target at the new size on the next shadow pass
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  };

  let shadowX = Number.NaN;
  let shadowZ = Number.NaN;
  let shadowAge = 0;
  const followShadow = (x: number, z: number, casterMoved = true): void => {
    // snap to shadow texels to avoid shimmering while moving
    const texel = (2 * shadowSpan) / shadowSize;
    const sx = Math.round(x / texel) * texel;
    const sz = Math.round(z / texel) * texel;
    // the walls never move: redraw the map when the frustum steps or a caster (Pebble, a trap
    // morph) is animating, otherwise only every 4th frame (idle breathing barely moves a shadow)
    const moved = sx !== shadowX || sz !== shadowZ;
    if (moved || casterMoved || ++shadowAge >= 4) {
      shadowAge = 0;
      renderer.shadowMap.needsUpdate = true;
    }
    if (!moved) return;
    shadowX = sx;
    shadowZ = sz;
    sun.target.position.set(sx, 0, sz);
    sun.position.set(sx + SUN_DIR.x * SUN_BACK, SUN_DIR.y * SUN_BACK, sz + SUN_DIR.z * SUN_BACK);
  };

  // count every pass of a frame (shadow map, scene, post) in renderer.info
  renderer.info.autoReset = false;
  const render = (): void => {
    renderer.info.reset();
    if (quality === 0) {
      renderer.render(scene, camera);
      return;
    }
    const ut = grade.uniforms['uTime'];
    if (ut) ut.value = (Number(ut.value) + 0.618) % 100;
    composer.render();
  };

  return {
    renderer,
    scene,
    camera,
    fog,
    sun,
    fireLight,
    exitLight,
    setTint,
    setFogRange: (near, far) => {
      fog.near = near;
      fog.far = far;
    },
    followShadow,
    setShadowSpan: (half) => {
      const next = Math.max(8, Math.min(40, half));
      if (next === shadowSpan) return;
      shadowSpan = next;
      shadowX = Number.NaN;
      applyShadowSpan();
    },
    setViewDistance: (far) => {
      const next = Math.max(140, far);
      if (next === camera.far) return;
      camera.far = next;
      camera.updateProjectionMatrix();
    },
    setSize,
    setQuality: (q) => {
      quality = Math.max(0, Math.min(2, Math.round(q)));
      applyQuality();
    },
    quality: () => quality,
    setShadowMapSize,
    render,
    compileAsync: () => {
      const prev = renderer.getRenderTarget();
      // the post stack renders the scene into a linear half-float target: different programs
      if (quality > 0) renderer.setRenderTarget(composer.renderTarget1);
      const done = renderer.compileAsync(scene, camera).then(() => undefined);
      renderer.setRenderTarget(prev);
      return done;
    },
    dispose: () => {
      skyGeo.dispose();
      skyMat.dispose();
      envRT.dispose();
      composer.dispose();
      rt.dispose();
      bloom.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
};
