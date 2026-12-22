/**
 * The player's name, finished run results, and the client for the score
 * service (server/).
 *
 * There is deliberately no local leaderboard: when the service cannot be
 * reached, reads return null so the UI can honestly display "BOARD OFFLINE".
 * A finished run is never lost to that, though: it waits in an outbox on this
 * device and is sent the next time the board answers.
 */
import { runScore } from '../engine/score';
import type { RunState } from '../engine/types';
import { BOARD_ID } from './board';
import {
  decodeTournament,
  forgetTournament,
  knownTournamentIds,
  rememberTournament,
  type Tournament,
} from './tournaments';

/**
 * Where the score service is. By default next to the game itself (`api/` beside
 * the page), which is how the Docker setup and the dev server serve it. A build
 * hosted somewhere else can point at one with VITE_API_BASE.
 */
export const DEFAULT_API_BASE = String(import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '') || '.';
export const API_BASE_OVERRIDE_KEY = 'htd_api_base';
export const API_TIMEOUT_MS = 6000;
export const PROFILE_STORAGE_KEY = 'htd.v2.profile';
export const PLAYER_KEY = 'htd.v2.player';
export const OUTBOX_KEY = 'htd.v2.outbox';
const MAX_OUTBOX = 20;
const HOST_SECRETS_KEY = 'htd_host_secrets_v1';

export interface Profile {
  handle: string;
}

export type RunEndReason = 'traced' | 'abandoned';

/** A leaderboard row, as sent and returned by the score service. */
export interface LeaderboardEntry {
  id: string;
  handle: string;
  score: number;
  difficulty: string;
  server: number;
  node: number;
  nodes: number;
  biggest: number;
  damage: number;
  scrap: number;
  tournament: string | null;
  reason: RunEndReason;
  at: number;
  /** Set by the service on this player's own rows. */
  mine?: boolean;
}

/** Where a posted run landed. */
export interface Placement {
  /** This player's place on the board, with their best run. */
  rank: number | null;
  best: number;
  /** Whether this run is the one on the board, rather than an earlier, better one. */
  banked: boolean;
}

/** `later`: the board could not be reached; the run is in the outbox. `refused`: it will never be accepted. */
export type SubmitResult = Placement | 'later' | 'refused';

/** Finished run result with an explicit sandboxed/dev flag for submission guards. */
export interface RunResult extends LeaderboardEntry {
  /** True when sandbox URL flags or dev cheats were used; never post to global board. */
  sandboxed: boolean;
}

export type RunResultSource =
  | Pick<RunState, 'difficulty' | 'server' | 'node' | 'stats'>
  | { state: Pick<RunState, 'difficulty' | 'server' | 'node' | 'stats'> };

export interface BuildRunResultOptions {
  reason: RunEndReason;
  handle?: string;
  tournament?: string | Pick<Tournament, 'id'> | null;
  sandboxed?: boolean;
  cheated?: boolean;
}

export interface ListScoresOptions {
  difficulty?: string | null;
  limit?: number;
  offset?: number;
}

interface TournamentRow {
  id: string;
  name?: string;
  host?: string;
  code?: string;
  difficulty?: string;
  seed?: string;
  created?: number;
}

/** Current service base URL, honoring `localStorage.getItem('htd_api_base')`. */
export function getApiBase(): string {
  try {
    const override = localStorage.getItem(API_BASE_OVERRIDE_KEY);
    if (override) return override.replace(/\/+$/, '');
  } catch {
    // Storage unavailable; use configured default.
  }
  return DEFAULT_API_BASE;
}

// ---- Player: a name to show, and a private key that owns the scores ----------

export function normaliseHandle(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9 _-]/g, '')
    .slice(0, 16)
    .trim();
}

export function getProfile(): Profile {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return { handle: '' };
    const parsed = JSON.parse(raw) as Partial<Profile>;
    return { handle: typeof parsed?.handle === 'string' ? normaliseHandle(parsed.handle) : '' };
  } catch {
    return { handle: '' };
  }
}

export function saveProfile(profile: Profile): Profile {
  const next: Profile = { handle: normaliseHandle(profile.handle) };
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Private mode or full storage.
  }
  return next;
}

/**
 * The key this browser's scores belong to: random, made on first use, sent only
 * to the score service. It is what lets a name change follow old scores, and
 * keeps two people with the same name apart.
 */
export function playerKey(): string {
  try {
    const known = localStorage.getItem(PLAYER_KEY);
    if (known && /^[a-f0-9]{32}$/.test(known)) return known;
  } catch {
    // Storage unavailable: a key for this page only.
  }
  // Not crypto.randomUUID: a home server is often plain http, where that does not exist.
  const key = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem(PLAYER_KEY, key); } catch { /* as above */ }
  return key;
}

const NAME_FIRST = ['NULL', 'NEON', 'ROGUE', 'STATIC', 'ZERO', 'VECTOR', 'CHROME', 'PIXEL', 'COLD', 'HEX', 'LOUD', 'LUCKY', 'RUSTY', 'SILENT'];
const NAME_LAST = ['FOX', 'MOTH', 'CROW', 'WOLF', 'VIPER', 'CIPHER', 'RAVEN', 'SPIDER', 'HOUND', 'GECKO', 'MAGPIE', 'JACKAL', 'OTTER', 'PIKE'];

/** Something to be called for anyone who would rather just play. */
export function suggestHandle(random: () => number = Math.random): string {
  const pick = (from: string[]) => from[Math.floor(random() * from.length)];
  return `${pick(NAME_FIRST)} ${pick(NAME_LAST)}`;
}

// ---- Run result builder -----------------------------------------------------

const newEntryId = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const unwrapState = (source: RunResultSource): Pick<RunState, 'difficulty' | 'server' | 'node' | 'stats'> =>
  'state' in source ? source.state : source;

/** Build a run result, preserving the sandboxed/dev guard flag. */
export function buildRunResult(source: RunResultSource, opts: BuildRunResultOptions): RunResult {
  const state = unwrapState(source);
  const handle = normaliseHandle(opts.handle ?? getProfile().handle) || 'ANON';
  const tournament = typeof opts.tournament === 'string'
    ? opts.tournament.trim().toUpperCase() || null
    : opts.tournament?.id ?? null;

  return {
    id: newEntryId(),
    handle,
    score: runScore(state),
    difficulty: state.difficulty,
    server: state.server,
    node: state.node,
    nodes: state.stats.nodes,
    biggest: Math.max(0, Math.floor(state.stats.biggest)),
    damage: Math.max(0, Math.floor(state.stats.damage)),
    scrap: Math.max(0, Math.floor(state.stats.scrap)),
    tournament,
    reason: opts.reason === 'abandoned' ? 'abandoned' : 'traced',
    at: Date.now(),
    sandboxed: Boolean(opts.sandboxed || opts.cheated),
  };
}

/** Strip client-only fields. */
export function toWireEntry(entry: LeaderboardEntry | RunResult): LeaderboardEntry {
  return {
    id: entry.id,
    handle: normaliseHandle(entry.handle) || 'ANON',
    score: Math.max(0, Math.floor(entry.score)),
    difficulty: entry.difficulty,
    server: Math.max(0, Math.floor(entry.server)),
    node: Math.max(0, Math.floor(entry.node)),
    nodes: Math.max(0, Math.floor(entry.nodes)),
    biggest: Math.max(0, Math.floor(entry.biggest)),
    damage: Math.max(0, Math.floor(entry.damage)),
    scrap: Math.max(0, Math.floor(entry.scrap)),
    tournament: entry.tournament ?? null,
    reason: entry.reason === 'abandoned' ? 'abandoned' : 'traced',
    at: Math.max(0, Math.floor(entry.at)) || Date.now(),
  };
}

// ---- HTTP transport ---------------------------------------------------------

interface CallOptions { method?: string; body?: unknown }

/** Status 0: nothing answered. */
async function request(path: string, { method = 'GET', body }: CallOptions = {}): Promise<{ status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  let status = 0;
  try {
    const response = await fetch(`${getApiBase()}/api${path}`, {
      method,
      signal: controller.signal,
      headers: { 'X-Player': playerKey(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    status = response.status;
    return { status, data: await response.json() };
  } catch {
    // Unreachable, or something that is not the score service answered (no JSON).
    return { status: status >= 400 ? status : 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function call<T>(path: string, opts?: CallOptions): Promise<T | null> {
  const { status, data } = await request(path, opts);
  return status >= 200 && status < 300 ? (data as T) : null;
}

const onBoard = (query: Record<string, string> = {}): string => new URLSearchParams({ board: BOARD_ID, ...query }).toString();

/** Reconstruct a full Tournament (with unpacked bans) from a stored row. */
function wholeTournament(row: TournamentRow | null): Tournament | null {
  if (!row) return null;
  if (row.code) {
    const decoded = decodeTournament(row.code);
    if (decoded) return { ...decoded, created: row.created ?? decoded.created };
  }
  return {
    id: String(row.id ?? '').toUpperCase(),
    name: String(row.name ?? 'UNNAMED OP').toUpperCase(),
    host: String(row.host ?? 'ANON').toUpperCase(),
    difficulty: row.difficulty ?? 'pen-tester',
    seed: String(row.seed ?? '').toUpperCase(),
    created: row.created ?? Date.now(),
    code: row.code ?? '',
    bans: { bosses: [], dice: [], artifacts: [], abilities: [] },
  };
}

function hostSecretFor(id: string): string {
  const norm = id.toUpperCase();
  let secrets: Record<string, string> = {};
  try {
    secrets = JSON.parse(localStorage.getItem(HOST_SECRETS_KEY) || '{}') as Record<string, string>;
  } catch {
    secrets = {};
  }
  if (!secrets[norm]) {
    secrets[norm] = Math.random().toString(36).slice(2) + Date.now().toString(36);
    try {
      localStorage.setItem(HOST_SECRETS_KEY, JSON.stringify(secrets));
    } catch {
      // Storage blocked; host token stays ephemeral.
    }
  }
  return secrets[norm];
}

// ---- Public API -------------------------------------------------------------

/** List this version's scores, best first, optionally for one threat level. Returns null when offline. */
export async function apiListScores(opts: ListScoresOptions = {}): Promise<LeaderboardEntry[] | null> {
  const { difficulty = null, limit = 100, offset = 0 } = opts;
  const rows = await call<LeaderboardEntry[]>(`/scores?${onBoard({
    ...(difficulty ? { difficulty } : {}),
    limit: String(limit),
    ...(offset ? { offset: String(offset) } : {}),
  })}`);
  return Array.isArray(rows) ? rows : null;
}

/** A finished run on its way to the board, with the board it was played for. */
type Parcel = LeaderboardEntry & { board: string };

function readOutbox(): Parcel[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]') as Parcel[];
    return Array.isArray(parsed) ? parsed.filter(p => p && typeof p.id === 'string') : [];
  } catch {
    return [];
  }
}

function writeOutbox(parcels: Parcel[]): void {
  try {
    if (parcels.length) localStorage.setItem(OUTBOX_KEY, JSON.stringify(parcels.slice(-MAX_OUTBOX)));
    else localStorage.removeItem(OUTBOX_KEY);
  } catch {
    // Private mode or full storage.
  }
}

async function send(parcel: Parcel): Promise<SubmitResult> {
  // Whatever the player is called now, not when the run ended.
  const body = { ...parcel, handle: getProfile().handle || parcel.handle };
  const path = parcel.tournament ? `/tournaments/${encodeURIComponent(parcel.tournament)}/scores` : '/scores';
  const { status, data } = await request(path, { method: 'POST', body });
  if (status === 200 && data) return data as Placement;
  // Only a service that understood the run and turned it down ends its journey.
  return status === 400 || status === 413 ? 'refused' : 'later';
}

/**
 * Post a finished run: to its tournament's standings if it has one, otherwise to
 * this version's board. It goes into the outbox first, so closing the tab or a
 * server that is down does not lose it. Sandboxed runs are refused unsent.
 */
export async function apiSubmitRun(run: RunResult): Promise<SubmitResult> {
  if (run.sandboxed) return 'refused';
  const parcel: Parcel = { ...toWireEntry(run), board: BOARD_ID };
  writeOutbox([...readOutbox().filter(p => p.id !== parcel.id), parcel]);
  const result = await send(parcel);
  if (result !== 'later') writeOutbox(readOutbox().filter(p => p.id !== parcel.id));
  return result;
}

/** Send whatever is still waiting, oldest first. Returns how many runs the board took. */
export async function flushOutbox(): Promise<number> {
  let sent = 0;
  for (const parcel of readOutbox()) {
    const result = await send(parcel);
    if (result === 'later') break;
    writeOutbox(readOutbox().filter(p => p.id !== parcel.id));
    if (result !== 'refused') sent++;
  }
  return sent;
}

/** Put the current name on every score this player already has. */
export async function apiSyncName(): Promise<void> {
  const { handle } = getProfile();
  if (handle) await call('/players/me', { method: 'PUT', body: { handle } });
}

/** List tournaments this device hosted or joined. Returns null when offline. */
export async function apiListTournaments(): Promise<Tournament[] | null> {
  const rows = await call<TournamentRow[]>(`/tournaments?${onBoard({ ids: knownTournamentIds().join(',') })}`);
  if (!Array.isArray(rows)) return null;
  return rows
    .map(wholeTournament)
    .filter((t): t is Tournament => t !== null)
    .sort((a, b) => (b.created || 0) - (a.created || 0));
}

/** Fetch one tournament by op code (knowing the code is permission to view). */
export async function apiGetTournament(id: string): Promise<Tournament | null> {
  const norm = String(id ?? '').trim().toUpperCase();
  if (!norm) return null;
  return wholeTournament(await call<TournamentRow>(`/tournaments/${encodeURIComponent(norm)}?${onBoard()}`));
}

/** Save a hosted/joined tournament to the shared board and remember it locally. */
export async function apiSaveTournament(tournament: Tournament): Promise<Tournament | null> {
  const id = tournament.id.toUpperCase();
  rememberTournament(id);
  const saved = await call<TournamentRow>(`/tournaments/${encodeURIComponent(id)}?${onBoard()}`, {
    method: 'PUT',
    body: { ...tournament, id, secret: hostSecretFor(id) },
  });
  return saved ? tournament : null;
}

/** Delete a tournament hosted by this device and forget it locally. */
export async function apiDeleteTournament(id: string): Promise<boolean> {
  const norm = String(id ?? '').trim().toUpperCase();
  if (!norm) return false;
  forgetTournament(norm);
  const res = await call<{ ok: boolean }>(`/tournaments/${encodeURIComponent(norm)}?${onBoard({ secret: hostSecretFor(norm) })}`, {
    method: 'DELETE',
  });
  return Boolean(res?.ok);
}

/** Fetch standings for a tournament. Returns null when offline. */
export async function apiListTournamentScores(id: string): Promise<LeaderboardEntry[] | null> {
  const norm = String(id ?? '').trim().toUpperCase();
  if (!norm) return null;
  const rows = await call<LeaderboardEntry[]>(`/tournaments/${encodeURIComponent(norm)}/scores?${onBoard()}`);
  return Array.isArray(rows) ? rows : null;
}
