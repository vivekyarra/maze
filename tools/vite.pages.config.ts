// GitHub Pages web demo build (NOT shipped to Reddit): the real client pages + the real game server
// running in the browser (web/bridge.ts), with a browser stand-in for '@devvit/web/client'.
//   npx vite build -c tools/vite.pages.config.ts   ->  dist-pages/
import { defineConfig, type Plugin } from 'vite';
import { copyFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '..');
const clientRoot = resolve(repo, 'src/client');

// The landing page (feed-card frame around splash.html) is plain static HTML.
const copyLanding = (): Plugin => ({
  name: 'trust-me-web-landing',
  closeBundle: () => {
    for (const f of ['index.html', 'index.css'])
      copyFileSync(resolve(repo, 'web', f), resolve(repo, 'dist-pages', f));
  },
});

// Inject the bridge before the app's own module script so fetch('/api/...') is routed in-browser.
const injectBridge = (): Plugin => ({
  name: 'trust-me-web-bridge',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) =>
      html.replace('<head>', `<head>\n    <script type="module" src="../../web/bridge.ts"></script>`),
  },
});

export default defineConfig({
  root: clientRoot,
  base: './',
  plugins: [injectBridge(), copyLanding()],
  resolve: {
    alias: { '@devvit/web/client': resolve(repo, 'web/devvit-client-web.ts') },
  },
  server: { fs: { allow: [repo] } },
  build: {
    outDir: resolve(repo, 'dist-pages'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        splash: resolve(clientRoot, 'splash.html'),
        game: resolve(clientRoot, 'game.html'),
      },
    },
  },
});
