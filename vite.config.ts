import { defineConfig } from 'vite';
import { devvit } from '@devvit/start/vite';

// Source maps only help a developer with DevTools open; they are never loaded by players,
// so they are left out of the uploaded bundle (~10 MB smaller upload, no runtime change).
export default defineConfig({
  plugins: [
    devvit({
      client: { build: { sourcemap: false } },
      server: { build: { sourcemap: false } },
    }),
  ],
});
