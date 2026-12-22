/**
 * The score service's HTTP face. Everything is JSON under /api:
 *
 *   GET    /api/health
 *   GET    /api/scores?board=0.3.1&difficulty=black-hat&limit=100&offset=0
 *   POST   /api/scores                        one finished run → { rank, best, banked }
 *   PUT    /api/players/me                    { handle }: rename every row of this player
 *   GET    /api/tournaments?board=&ids=A,B
 *   GET    /api/tournaments/:id?board=
 *   PUT    /api/tournaments/:id?board=        create, or update (host only)
 *   DELETE /api/tournaments/:id?board=&secret=
 *   GET    /api/tournaments/:id/scores?board=
 *   POST   /api/tournaments/:id/scores
 *
 * The caller's player key travels in the X-Player header, never in a URL, so it
 * stays out of access logs.
 *
 * There are no accounts and no proof that a run happened: this is an arcade
 * cabinet for people you know, size-capped and rate-limited so that nobody can
 * fill the disk by accident.
 */
import { createServer } from 'node:http';
import { BadRequest, Forbidden } from './board.mjs';

const MAX_BODY_BYTES = 4096;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'body too large');
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* reported below */ }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'malformed body');
  return value;
}

/** Writes allowed per address per minute. A speed bump, not a security boundary. */
function writeLimiter(limit, now) {
  let minute = 0;
  let used = new Map();
  return address => {
    const current = Math.floor(now() / 60000);
    if (current !== minute) { minute = current; used = new Map(); }
    const n = (used.get(address) ?? 0) + 1;
    used.set(address, n);
    return n <= limit;
  };
}

/**
 * @param {import('./board.mjs').BoardStore} store
 * @param {{ writesPerMinute?: number, trustProxy?: boolean, allowOrigin?: string, now?: () => number, log?: (e: unknown) => void }} [options]
 *   trustProxy: believe X-Real-IP. Only when nothing but the proxy can reach this port.
 *   allowOrigin: a site on another address that may use this board (CORS), or '*'.
 */
export function createBoardServer(store, { writesPerMinute = 60, trustProxy = false, allowOrigin = '', now = Date.now, log = console.error } = {}) {
  const mayWrite = writeLimiter(writesPerMinute, now);

  async function route(req, url) {
    const q = url.searchParams;
    const board = q.get('board');
    const player = String(req.headers['x-player'] ?? '');
    const path = url.pathname.replace(/\/+$/, '');
    const { method } = req;

    if (path === '/api/health' && method === 'GET') return { ok: store.ping() };
    if (path === '/api/scores') {
      if (method === 'GET') return store.list({ board, difficulty: q.get('difficulty'), limit: q.get('limit'), offset: q.get('offset'), viewer: player });
      if (method === 'POST') return store.submit(player, await readBody(req));
    }
    if (path === '/api/players/me' && method === 'PUT') return store.rename(player, (await readBody(req)).handle);
    if (path === '/api/tournaments' && method === 'GET') {
      return store.tournaments(board, String(q.get('ids') ?? '').toUpperCase().split(',').filter(Boolean));
    }
    const match = /^\/api\/tournaments\/([A-Za-z0-9]{4,8})(\/scores)?$/.exec(path);
    if (match) {
      const id = match[1].toUpperCase();
      if (match[2]) {
        if (method === 'GET') return store.list({ board, op: id, limit: q.get('limit'), viewer: player });
        if (method === 'POST') return store.submit(player, await readBody(req), id);
      } else {
        if (method === 'GET') {
          const op = store.tournament(board, id);
          if (!op) throw new HttpError(404, 'no such op');
          return op;
        }
        if (method === 'PUT') return store.saveTournament(board, id, await readBody(req));
        if (method === 'DELETE') return store.deleteTournament(board, id, q.get('secret') ?? '');
      }
    }
    throw new HttpError(404, 'nothing here');
  }

  return createServer(async (req, res) => {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (allowOrigin) {
      Object.assign(headers, {
        'Access-Control-Allow-Origin': allowOrigin,
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE',
        'Access-Control-Allow-Headers': 'Content-Type, X-Player',
        'Access-Control-Max-Age': '86400',
      });
    }
    let status = 200;
    let body;
    try {
      if (req.method === 'OPTIONS') { res.writeHead(204, headers).end(); return; }
      const address = (trustProxy && String(req.headers['x-real-ip'] ?? '')) || req.socket.remoteAddress || '';
      if (req.method !== 'GET' && !mayWrite(address)) throw new HttpError(429, 'slow down');
      body = await route(req, new URL(req.url ?? '/', 'http://board'));
    } catch (error) {
      status = error instanceof HttpError ? error.status : error instanceof BadRequest ? 400 : error instanceof Forbidden ? 403 : 500;
      if (status === 500) log(error);
      body = { error: status === 500 ? 'the board broke' : error.message };
      // An oversized body is not read to its end, so this connection cannot be reused.
      if (status === 413) headers.Connection = 'close';
    }
    res.writeHead(status, headers).end(JSON.stringify(body));
  });
}
