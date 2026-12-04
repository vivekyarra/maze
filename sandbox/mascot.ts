// Mascot turntable: renders Pebble from several angles at a given pose (for rig checks).
import { Mesh, MeshLambertMaterial, PlaneGeometry } from 'three';
import { createMascot, type MascotAction } from '../src/client/three/mascot';
import { createSceneKit } from '../src/client/three/scene';

const stage = document.getElementById('stage');
if (!stage) throw new Error('stage');
const kit = createSceneKit(stage);
kit.setFogRange(50, 80);
const floor = new Mesh(new PlaneGeometry(20, 20).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: '#e8cd9f' }));
kit.scene.add(floor);
const m = createMascot();
kit.scene.add(m.root);
const resize = (): void => {
  kit.renderer.setSize(stage.clientWidth, stage.clientHeight, false);
  kit.camera.aspect = stage.clientWidth / stage.clientHeight;
  kit.camera.updateProjectionMatrix();
};
resize();

type Shot = { yaw: number; dist: number; h: number; speed: number; t: number; action?: MascotAction; u?: number };
/** Simulate `t` seconds at `speed` then render from an orbit angle (yaw 0 = behind). */
const render = (s: Shot): void => {
  m.reset();
  const steps = Math.round(s.t * 60);
  for (let i = 0; i < steps; i++) {
    m.update(1 / 60, i / 60, { speed: s.speed, yawRate: 0, action: s.action ?? 'none', actionU: s.u ?? 0, hold: false });
  }
  kit.camera.position.set(Math.sin(s.yaw) * s.dist, s.h, Math.cos(s.yaw) * s.dist);
  kit.camera.lookAt(0, 0.5, 0);
  kit.renderer.render(kit.scene, kit.camera);
};
Object.assign(window, { render });
render({ yaw: 0.6, dist: 2.4, h: 1.2, speed: 0, t: 1 });
