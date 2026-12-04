import { createEngine, engineDebug } from './engine';
import type { CreateEngine } from './engine/contract';
import { prewarmTextures } from './three/textures';
import { startGame } from './ui/app';

// ?tmdebug exposes the engine's test hooks for automated play-throughs (the server stays authoritative).
const make: CreateEngine = new URLSearchParams(location.search).has('tmdebug')
  ? (host, callbacks) => {
      const engine = createEngine(host, callbacks);
      Object.assign(window, { __tm: engineDebug.get(engine) });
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
