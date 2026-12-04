// UI sandbox build (NOT shipped): plain Vite, mock devvit client, mock server, fake engine.
import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../src/client/ui-sandbox');

export default defineConfig({
  root,
  base: './',
  resolve: {
    alias: { '@devvit/web/client': resolve(root, 'devvit-client-mock.ts') },
  },
  build: {
    outDir: resolve(import.meta.dirname, '../dist-ui'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        splash: resolve(root, 'splash.html'),
        game: resolve(root, 'game.html'),
      },
    },
  },
});
