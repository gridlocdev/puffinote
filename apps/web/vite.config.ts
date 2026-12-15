import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';

// Strict CSP for the built client only — the dev server's HMR needs inline scripts. Pictures in notes load
// from the NAS API ('self'), as blobs read through a store, or from the desktop app's pnfile: protocol
// (http://pnfile.localhost on Windows), and videos likewise. The page reaches the desktop app through ipc:.
const csp: Plugin = {
  name: 'puffinote-csp',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content:
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: pnfile: http://pnfile.localhost; media-src 'self' blob: pnfile: http://pnfile.localhost; connect-src 'self' ipc: http://ipc.localhost; object-src 'none'; base-uri 'none'",
      },
      injectTo: 'head-prepend',
    },
  ],
};

// `base: './'` keeps every asset URL relative, so one build serves from the NAS server, from a sub-path behind
// a reverse proxy, and from inside the desktop app.
export default defineConfig({
  base: './',
  plugins: [preact(), csp],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: true, target: 'es2023' },
  server: {
    // `just run-nas` sets PUFFINOTE_NAS_DEV so the dev client talks to the NAS server it starts. Without it
    // (`just run-web`) there's no proxy: /api/info isn't JSON, so the page runs as the plain web app.
    proxy: process.env.PUFFINOTE_NAS_DEV ? { '/api': 'http://localhost:8790' } : {},
  },
});
