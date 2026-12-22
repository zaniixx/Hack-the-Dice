/**
 * Hack the Dice: the score service.
 *
 *   npm run api        for development (the Vite server passes /api on to it)
 *   docker compose up  for real (see compose.yaml)
 *
 * Settings, all optional:
 *   PORT                    8787
 *   HTD_DB                  the database file (server/data/board.sqlite)
 *   HTD_WRITES_PER_MINUTE   writes allowed per address (60)
 *   HTD_TRUST_PROXY         1 when only a proxy that sets X-Real-IP can reach this
 *   HTD_ALLOW_ORIGIN        a site on another address that may use this board
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoardStore } from './board.mjs';
import { createBoardServer } from './http.mjs';

const { env } = process;
const file = env.HTD_DB || resolve(dirname(fileURLToPath(import.meta.url)), 'data/board.sqlite');
const port = Number(env.PORT) || 8787;

mkdirSync(dirname(file), { recursive: true });
const store = new BoardStore(file);
const server = createBoardServer(store, {
  writesPerMinute: Number(env.HTD_WRITES_PER_MINUTE) || 60,
  trustProxy: env.HTD_TRUST_PROXY === '1',
  allowOrigin: env.HTD_ALLOW_ORIGIN || '',
});
server.listen(port, () => console.log(`score service on port ${port}, scores in ${file}`));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => { store.close(); process.exit(0); });
    server.closeAllConnections();
  });
}
