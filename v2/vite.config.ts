import { defineConfig } from 'vite';

// Relative base so the build can be served from any sub-path (e.g. /v2/ on Pages).
export default defineConfig({
  base: './',
  // three.js alone is ~150 kB gzipped; one chunk is fine for a game that needs all of it at boot.
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
  server: { port: 5173 },
});
