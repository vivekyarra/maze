import { createEngine, engineDebug } from './engine';
import type { CreateEngine } from './engine/contract';
import { prewarmTextures } from './three/textures';
import { startGame } from './ui/app';

// ?tmdebug exposes the engine's test hooks for automated play-throughs (the server stays authoritative).
// &tmq=0..3 additionally pins the render quality tier (screenshots on slow test machines).
const params = new URLSearchParams(location.search);
const make: CreateEngine = params.has('tmdebug')
  ? (host, callbacks) => {
      const engine = createEngine(host, callbacks);
      const debug = engineDebug.get(engine);
      const tier = params.get('tmq');
      if (debug && tier !== null && tier !== '' && Number.isFinite(Number(tier))) debug.lockQuality(Number(tier));
      Object.assign(window, { __tm: debug });
      return engine;
    }
  : createEngine;

const root = document.getElementById('app');
if (root) {
  void startGame(root, make);
  // While the server is being asked for today's maze, paint the loading Pebble, then build the big
  // procedural textures: the wait for the network is not wasted and the first frame lands sooner.
  requestAnimationFrame(() => setTimeout(prewarmTextures, 0));
}
