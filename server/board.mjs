/**
 * The leaderboard's store: one SQLite file, through Node's own driver.
 *
 * Boards are per version of the scoring rules (`board`, e.g. '0.3.1'): a score
 * only means something next to scores made under the same rules. Within a board
 * a runner has one row per threat level, their best.
 *
 * A runner is a random key their browser made up, never shown to anyone else.
 * The name is only a label on it, so changing it renames every row they own,
 * and two people who picked the same name still have separate rows.
 */
import { DatabaseSync } from 'node:sqlite';

export const DIFFICULTIES = ['script-kiddie', 'pen-tester', 'black-hat', 'nation-state'];
/** Rows kept per board and threat level, best first. */
const MAX_ROWS = 1000;
/** A tournament nobody has touched for this long is swept up. */
const TOURNAMENT_TTL_MS = 90 * 24 * 60 * 60 * 1000;

const BETTER = 'score DESC, server DESC, node DESC, biggest DESC, at ASC';
const NUMBERS = ['score', 'server', 'node', 'nodes', 'biggest', 'damage', 'scrap', 'at'];

export class BadRequest extends Error {}
export class Forbidden extends Error {}

const str = (value, max) => String(value ?? '').slice(0, max);
/** Whole, never negative, and small enough for SQLite to hand back as a plain number. */
const num = value => {
  const n = Math.floor(Number(value));
  return n > 0 ? Math.min(n, Number.MAX_SAFE_INTEGER) : 0;
};

/** The same rule the game applies while typing (src/meta/api.ts, normaliseHandle). */
const cleanHandle = raw => String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9 _-]/g, '').slice(0, 16).trim();

export const isPlayerKey = key => /^[a-f0-9]{32}$/.test(String(key ?? ''));
const isBoard = board => /^\d{1,3}(\.\d{1,3}){1,2}$/.test(String(board ?? ''));
const isOp = id => /^[A-Z0-9]{4,8}$/.test(id);

const need = (ok, message) => { if (!ok) throw new BadRequest(message); };

export class BoardStore {
  constructor(path, { now = Date.now } = {}) {
    this.now = now;
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;
      PRAGMA temp_store = MEMORY;
      CREATE TABLE IF NOT EXISTS players (
        key TEXT PRIMARY KEY,
        handle TEXT NOT NULL
      ) STRICT;
      -- op is '' for the open board, or a tournament's code.
      CREATE TABLE IF NOT EXISTS scores (
        board TEXT NOT NULL, op TEXT NOT NULL, difficulty TEXT NOT NULL,
        player TEXT NOT NULL REFERENCES players(key),
        id TEXT NOT NULL, reason TEXT NOT NULL,
        score INTEGER NOT NULL, server INTEGER NOT NULL, node INTEGER NOT NULL, nodes INTEGER NOT NULL,
        biggest INTEGER NOT NULL, damage INTEGER NOT NULL, scrap INTEGER NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY (board, op, difficulty, player)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS scores_ranked ON scores (board, op, difficulty, score DESC);
      CREATE TABLE IF NOT EXISTS tournaments (
        board TEXT NOT NULL, id TEXT NOT NULL,
        name TEXT NOT NULL, host TEXT NOT NULL, code TEXT NOT NULL, difficulty TEXT NOT NULL,
        seed TEXT NOT NULL, created INTEGER NOT NULL, touched INTEGER NOT NULL, secret TEXT NOT NULL,
        PRIMARY KEY (board, id)
      ) STRICT;
    `);
  }

  close() { this.db.close(); }

  /** Answers only if the database does. */
  ping() { return this.db.prepare('SELECT 1 AS ok').get().ok === 1; }

  #tx(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  // ---- Scores ---------------------------------------------------------------

  /** Best first. `mine` marks the caller's own rows; nobody's key is ever returned. */
  list({ board, op = '', difficulty = null, limit = 100, offset = 0, viewer = '' }) {
    need(isBoard(board), 'which board? (board=0.3.1)');
    need(!difficulty || DIFFICULTIES.includes(difficulty), 'no such threat level');
    const rows = this.db.prepare(`
      SELECT s.*, p.handle FROM scores s JOIN players p ON p.key = s.player
      WHERE s.board = ? AND s.op = ? AND (? = '' OR s.difficulty = ?)
      ORDER BY ${BETTER} LIMIT ? OFFSET ?
    `).all(board, op, difficulty ?? '', difficulty ?? '', Math.min(MAX_ROWS, num(limit) || 100), num(offset));
    return rows.map(row => this.#published(row, viewer));
  }

  #published({ player, op, board, ...row }, viewer) {
    return { ...row, tournament: op || null, ...(viewer && player === viewer ? { mine: true } : {}) };
  }

  /**
   * Bank one finished run. Only a better run than the one standing replaces it,
   * so sending the same result twice (or a worse one) changes nothing.
   */
  submit(player, body, op = '') {
    const handle = cleanHandle(body.handle);
    const id = str(body.id, 40);
    need(isPlayerKey(player), 'a result needs a player key');
    need(id && handle, 'a result needs an id and a name');
    need(isBoard(body.board), 'a result needs a board');
    need(DIFFICULTIES.includes(body.difficulty), 'no such threat level');
    need(!op || isOp(op), 'no such op code');
    const n = Object.fromEntries(NUMBERS.map(key => [key, num(body[key])]));
    n.at ||= this.now();
    const { board, difficulty } = body;
    const reason = body.reason === 'abandoned' ? 'abandoned' : 'traced';

    return this.#tx(() => {
      this.db.prepare('INSERT INTO players (key, handle) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET handle = excluded.handle').run(player, handle);
      const standing = this.db.prepare('SELECT id, score, server, node, biggest FROM scores WHERE board = ? AND op = ? AND difficulty = ? AND player = ?')
        .get(board, op, difficulty, player);
      const gain = standing && (n.score - standing.score || n.server - standing.server || n.node - standing.node || n.biggest - standing.biggest);
      const improved = !standing || gain > 0;
      if (improved) {
        this.db.prepare(`
          INSERT OR REPLACE INTO scores (board, op, difficulty, player, id, reason, ${NUMBERS.join(', ')})
          VALUES (?, ?, ?, ?, ?, ?, ${NUMBERS.map(() => '?').join(', ')})
        `).run(board, op, difficulty, player, id, reason, ...NUMBERS.map(key => n[key]));
        this.db.prepare(`
          DELETE FROM scores WHERE rowid IN (
            SELECT rowid FROM scores WHERE board = ? AND op = ? AND difficulty = ? ORDER BY ${BETTER} LIMIT -1 OFFSET ${MAX_ROWS})
        `).run(board, op, difficulty);
        if (op) this.db.prepare('UPDATE tournaments SET touched = ? WHERE board = ? AND id = ?').run(this.now(), board, op);
      }
      const placed = this.db.prepare(`
        SELECT place, score FROM (
          SELECT player, score, ROW_NUMBER() OVER (ORDER BY ${BETTER}) AS place
          FROM scores WHERE board = ? AND op = ? AND difficulty = ?)
        WHERE player = ?
      `).get(board, op, difficulty, player);
      // `banked`: this very run is the one on the board (also when it is sent twice).
      return { rank: placed?.place ?? null, best: placed?.score ?? n.score, banked: improved || standing.id === id };
    });
  }

  /** Rename a runner everywhere. Someone with no scores yet has nothing to rename. */
  rename(player, rawHandle) {
    const handle = cleanHandle(rawHandle);
    need(isPlayerKey(player), 'whose name?');
    need(handle, 'a name needs at least one letter or number');
    this.db.prepare('UPDATE players SET handle = ? WHERE key = ?').run(handle, player);
    return { handle };
  }

  // ---- Tournaments ----------------------------------------------------------

  #sweep() {
    const old = this.now() - TOURNAMENT_TTL_MS;
    this.db.prepare(`DELETE FROM scores WHERE (board, op) IN (SELECT board, id FROM tournaments WHERE touched < ?)`).run(old);
    this.db.prepare('DELETE FROM tournaments WHERE touched < ?').run(old);
  }

  #op(board, id) {
    need(isBoard(board), 'which board?');
    return this.db.prepare('SELECT * FROM tournaments WHERE board = ? AND id = ?').get(board, id);
  }

  /** Everything except whatever proves you are the host. */
  #open({ secret, touched, board, ...op }) { return op; }

  /** Knowing a code is the permission to see it, so only the codes asked for are answered. */
  tournaments(board, ids) {
    return ids.slice(0, 200).map(id => this.#op(board, id)).filter(Boolean).map(op => this.#open(op));
  }

  tournament(board, id) {
    const op = this.#op(board, id);
    return op ? this.#open(op) : null;
  }

  saveTournament(board, id, body) {
    need(isBoard(board), 'which board?');
    need(isOp(id) && body.code, 'a tournament needs an op code and its rules');
    need(DIFFICULTIES.includes(body.difficulty), 'no such threat level');
    this.#sweep();
    const standing = this.#op(board, id);
    const secret = str(body.secret, 64);
    // Everyone who joins sends the op along; only its host's copy may change it.
    if (standing && standing.secret !== secret) return this.#open(standing);
    const op = {
      board, id, name: str(body.name, 40).toUpperCase(), host: cleanHandle(body.host) || 'ANON', code: str(body.code, 200),
      difficulty: body.difficulty, seed: str(body.seed, 12).toUpperCase(), created: num(body.created) || this.now(),
      touched: this.now(), secret,
    };
    const keys = Object.keys(op);
    this.db.prepare(`INSERT OR REPLACE INTO tournaments (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
      .run(...Object.values(op));
    return this.#open(op);
  }

  deleteTournament(board, id, secret) {
    const standing = this.#op(board, id);
    if (!standing) return { ok: true };
    if (!standing.secret || standing.secret !== secret) throw new Forbidden('not your tournament');
    return this.#tx(() => {
      this.db.prepare('DELETE FROM scores WHERE board = ? AND op = ?').run(board, id);
      this.db.prepare('DELETE FROM tournaments WHERE board = ? AND id = ?').run(board, id);
      return { ok: true };
    });
  }
}
