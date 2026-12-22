import { defineConfig } from 'vite';

// Relative base so the build can be served from any sub-path (e.g. /v2/ on Pages).
export default defineConfig({
  base: './',
  // three.js alone is ~150 kB gzipped; one chunk is fine for a game that needs all of it at boot.
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
  // The score service (npm run api) answers under /api, as nginx has it in the Docker setup.
  server: { port: 5173, proxy: { '/api': { target: process.env.HTD_API ?? 'http://localhost:8787' } } },
});
