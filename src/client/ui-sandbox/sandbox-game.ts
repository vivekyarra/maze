import { setIntent } from '../ui/store';
import { startGame } from '../ui/app';
import { createFakeEngine } from './fake-engine';
import { installMockServer, params } from './mock-server';

installMockServer();
try {
  window.localStorage.clear();
} catch {
  /* ignore */
}
if (params.get('intent') === 'ghost') setIntent('ghost');
const root = document.getElementById('app');
if (root) void startGame(root, createFakeEngine);
