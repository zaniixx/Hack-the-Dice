/**
 * Worker API client, local runner profile, and leaderboard run result builder.
 *
 * Ported cleanly from v1 (services/config.js, services/remote-store.js,
 * game/score.js). There is deliberately no local leaderboard fallback: when
 * the shared Worker is unreachable, reads return null so the UI can honestly
 * display "BOARD OFFLINE".
 */
import { runScore } from '../engine/score';
import type { RunState } from '../engine/types';
import {
  decodeTournament,
  forgetTournament,
  knownTournamentIds,
  rememberTournament,
  type Tournament,
} from './tournaments';

export const DEFAULT_API_BASE = 'https://hack-the-dice-api.abdulla-mmiv.workers.dev';
export const API_BASE_OVERRIDE_KEY = 'htd_api_base';
export const API_TIMEOUT_MS = 6000;
export const PROFILE_STORAGE_KEY = 'htd.v2.profile';
const HOST_SECRETS_KEY = 'htd_host_secrets_v1';

export interface Profile {
  handle: string;
}

export type RunEndReason = 'traced' | 'abandoned';

/** Exact leaderboard row payload accepted and returned by the live Worker. */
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
}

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

interface WorkerTournamentRow {
  id: string;
  name?: string;
  host?: string;
  code?: string;
  difficulty?: string;
  seed?: string;
  created?: number;
}

/** Current Worker base URL, honoring `localStorage.getItem('htd_api_base')`. */
export function getApiBase(): string {
  try {
    const override = localStorage.getItem(API_BASE_OVERRIDE_KEY);
    if (override) return override.replace(/\/+$/, '');
  } catch {
    // Storage unavailable; use configured default.
  }
  return DEFAULT_API_BASE;
}

export function hasRemoteBoard(): boolean {
  return Boolean(getApiBase());
}

/** Arcade ranking: score, then server/node depth, then biggest single hit. */
export function compareEntries(a: LeaderboardEntry, b: LeaderboardEntry): number {
  return b.score - a.score
    || b.server - a.server
    || b.node - a.node
    || b.biggest - a.biggest;
}

// ---- Profile (device-local, never blocks starting a run) --------------------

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

// ---- Run result builder -----------------------------------------------------

const newEntryId = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const unwrapState = (source: RunResultSource): Pick<RunState, 'difficulty' | 'server' | 'node' | 'stats'> =>
  'state' in source ? source.state : source;

/** Build a Worker-compatible run result, preserving the sandboxed/dev guard flag. */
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

/** Strip client-only fields so the JSON body matches v1's exact 13-key Worker schema. */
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

async function call<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T | null> {
  const base = getApiBase();
  if (!base) return null;

  const { method = 'GET', body } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/api${path}`, {
      method,
      signal: controller.signal,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Reconstruct a full Tournament (with unpacked bans) from a Worker row. */
function wholeTournament(row: WorkerTournamentRow | null): Tournament | null {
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

/** List global scores, optionally filtered by threat level. Returns null when offline. */
export async function apiListScores(opts: ListScoresOptions = {}): Promise<LeaderboardEntry[] | null> {
  const { difficulty = null, limit = 100, offset = 0 } = opts;
  const query = new URLSearchParams();
  if (difficulty) query.set('difficulty', difficulty);
  query.set('limit', String(limit));
  if (offset) query.set('offset', String(offset));
  return call<LeaderboardEntry[]>(`/scores?${query.toString()}`);
}

/**
 * Post a run score to the global board.
 * Refuses sandboxed/dev-cheated entries (returns null without making a request).
 */
export async function apiSubmitScore(entry: LeaderboardEntry | RunResult): Promise<LeaderboardEntry | null> {
  if ('sandboxed' in entry && entry.sandboxed) return null;
  const wire = toWireEntry(entry);
  const banked = await call<LeaderboardEntry>('/scores', { method: 'POST', body: wire });
  return banked ? wire : null;
}

/** List tournaments this device hosted or joined. Returns null when offline. */
export async function apiListTournaments(): Promise<Tournament[] | null> {
  const board = await call<WorkerTournamentRow[]>('/tournaments');
  if (!board) return null;

  const known = new Set(knownTournamentIds());
  return board
    .filter(row => known.has(String(row.id ?? '').toUpperCase()))
    .map(wholeTournament)
    .filter((t): t is Tournament => t !== null)
    .sort((a, b) => (b.created || 0) - (a.created || 0));
}

/** Fetch one tournament by op code (knowing the code is permission to view). */
export async function apiGetTournament(id: string): Promise<Tournament | null> {
  const norm = String(id ?? '').trim().toUpperCase();
  if (!norm) return null;
  return wholeTournament(await call<WorkerTournamentRow>(`/tournaments/${encodeURIComponent(norm)}`));
}

/** Save a hosted/joined tournament to the shared board and remember it locally. */
export async function apiSaveTournament(tournament: Tournament): Promise<Tournament | null> {
  const id = tournament.id.toUpperCase();
  rememberTournament(id);
  const saved = await call<WorkerTournamentRow>(`/tournaments/${encodeURIComponent(id)}`, {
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
  const secret = encodeURIComponent(hostSecretFor(norm));
  const res = await call<{ ok: boolean }>(`/tournaments/${encodeURIComponent(norm)}?secret=${secret}`, {
    method: 'DELETE',
  });
  return Boolean(res?.ok);
}

/** Fetch standings for a tournament. Returns null when offline. */
export async function apiListTournamentScores(id: string): Promise<LeaderboardEntry[] | null> {
  const norm = String(id ?? '').trim().toUpperCase();
  if (!norm) return null;
  return call<LeaderboardEntry[]>(`/tournaments/${encodeURIComponent(norm)}/scores`);
}

/**
 * Post a run result to a tournament's standings.
 * Refuses sandboxed/dev-cheated entries. Returns true if newly added.
 */
export async function apiAddTournamentScore(
  id: string,
  entry: LeaderboardEntry | RunResult,
): Promise<boolean> {
  if ('sandboxed' in entry && entry.sandboxed) return false;
  const norm = String(id ?? '').trim().toUpperCase();
  if (!norm) return false;
  rememberTournament(norm);
  const wire = toWireEntry({ ...entry, tournament: norm });
  const result = await call<{ entry: LeaderboardEntry; isNew: boolean }>(
    `/tournaments/${encodeURIComponent(norm)}/scores`,
    { method: 'POST', body: wire },
  );
  return Boolean(result?.isNew);
}
