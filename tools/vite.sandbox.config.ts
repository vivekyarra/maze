// Dev sandbox for the 3D engine (no devvit plugin): `npx vite --config tools/vite.sandbox.config.ts`
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../sandbox', import.meta.url));

export default defineConfig({
  root,
  base: './',
  build: {
    outDir: fileURLToPath(new URL('../dist-sandbox', import.meta.url)),
    emptyOutDir: true,
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('../sandbox/index.html', import.meta.url)),
        mascot: fileURLToPath(new URL('../sandbox/mascot.html', import.meta.url)),
      },
    },
  },
  server: { fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
});
