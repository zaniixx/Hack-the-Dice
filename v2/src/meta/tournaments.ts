/**
 * Tournaments: a fixed rule set several runners play under, and a join code
 * that packs the entire rule set into base32 (format version 3).
 *
 * Bit-for-bit interoperable with v1 (src/game/tournament.js) and the live
 * Cloudflare Worker:
 *   4   format version (3)
 *   2   threat level, indexed into DIFFICULTY_ORDER
 *   25  the five-character op code (5 bits per READABLE_ALPHABET symbol)
 *   ..  one ban bit per boss (8), die (19), cyberartifact (27), ability (15)
 *   1   seed present, then 6 bits length and 6 bits per character (max 12)
 *   ..  name (5 bits length, max 20) and host (4 bits length, max 12)
 */
import { ABILITIES } from '../engine/abilities';
import { ARTIFACTS } from '../engine/artifacts';
import { BOSSES } from '../engine/bosses';
import { DICE } from '../engine/dice';
import { DEFAULT_DIFFICULTY, difficultyOf } from '../engine/difficulty';
import { Rng } from '../engine/rng';
import { BOSS_IDS, bossFor } from '../engine/world';

/** Crockford-style base32: no I, L, O or U, so codes cannot be misread. */
export const READABLE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_PREFIX = 'HTD-';
export const CODE_VERSION = 3;
export const OP_CODE_LENGTH = 5;
export const MAX_TOURNAMENT_SEED = 12;

/** 38 symbols for names and seeds: 6 bits each, all QR-alphanumeric safe. */
const TEXT_CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -';
const MAX_NAME = 20;
const MAX_HOST = 12;

export const DIFFICULTY_ORDER = [
  'script-kiddie',
  'pen-tester',
  'black-hat',
  'nation-state',
] as const;

export const KNOWN_TOURNAMENTS_KEY = 'htd.v2.known_tournaments';
const MAX_KNOWN_TOURNAMENTS = 200;

export interface TournamentBans {
  bosses: string[];
  dice: string[];
  artifacts: string[];
  abilities: string[];
}

export interface Tournament {
  id: string;
  name: string;
  host: string;
  difficulty: string;
  seed: string;
  bans: TournamentBans;
  created: number;
  code: string;
}

export interface CreateTournamentOptions {
  name?: string;
  host?: string;
  difficulty?: string;
  seed?: string;
  bans?: Partial<TournamentBans>;
}

// ---- Bit-level codec (ported from v1 src/core/bits.js) ----------------------

export class BitWriter {
  readonly bits: number[] = [];

  /** Append `count` bits of `value`, most significant first. */
  write(value: number, count: number): this {
    for (let i = count - 1; i >= 0; i--) this.bits.push((value >> i) & 1);
    return this;
  }

  /** Append a string in `charset`, with a length prefix of `lengthBits`. */
  writeText(text: string, charset: string, lengthBits: number, maxLength: number): this {
    const symbolBits = Math.ceil(Math.log2(charset.length));
    const clipped = [...String(text).slice(0, maxLength)]
      .map(ch => Math.max(0, charset.indexOf(ch)));

    this.write(clipped.length, lengthBits);
    for (const index of clipped) this.write(index, symbolBits);
    return this;
  }

  /** Pad to a whole base32 symbol and encode in READABLE_ALPHABET. */
  toBase32(): string {
    const bits = [...this.bits];
    while (bits.length % 5) bits.push(0);

    let out = '';
    for (let i = 0; i < bits.length; i += 5) {
      let value = 0;
      for (let j = 0; j < 5; j++) value = (value << 1) | bits[i + j];
      out += READABLE_ALPHABET[value];
    }
    return out;
  }
}

export class BitReader {
  private at = 0;

  constructor(private readonly bits: readonly number[]) {}

  /** Decode base32 back into a reader. Throws on an unknown symbol. */
  static fromBase32(text: string): BitReader {
    const bits: number[] = [];
    for (const ch of text.toUpperCase()) {
      const value = READABLE_ALPHABET.indexOf(ch);
      if (value < 0) throw new Error(`bad symbol: ${ch}`);
      for (let i = 4; i >= 0; i--) bits.push((value >> i) & 1);
    }
    return new BitReader(bits);
  }

  read(count: number): number {
    if (this.at + count > this.bits.length) throw new Error('code ended early');
    let value = 0;
    for (let i = 0; i < count; i++) value = (value << 1) | this.bits[this.at++];
    return value;
  }

  readText(charset: string, lengthBits: number): string {
    const symbolBits = Math.ceil(Math.log2(charset.length));
    const length = this.read(lengthBits);
    let text = '';
    for (let i = 0; i < length; i++) {
      const index = this.read(symbolBits);
      if (index >= charset.length) throw new Error('bad text symbol');
      text += charset[index];
    }
    return text;
  }
}

/** Pack a list of ids into one bit per id, in `order`. */
export function packFlags(writer: BitWriter, order: readonly string[], selected: readonly string[]): BitWriter {
  for (const id of order) writer.write(selected.includes(id) ? 1 : 0, 1);
  return writer;
}

/** Read flags back into the ids that were set. */
export function unpackFlags(reader: BitReader, order: readonly string[]): string[] {
  return order.filter(() => reader.read(1) === 1);
}

// ---- Catalog order & normalisation ------------------------------------------

/** v1 called RATE LIMITER `throttle`; both share bit index 3 with v2 `ratelimiter`. */
const canonicalBossId = (id: string): string => (id === 'throttle' ? 'ratelimiter' : id);

function banOrders(): Record<keyof TournamentBans, readonly string[]> {
  return {
    bosses: BOSS_IDS,
    dice: Object.keys(DICE),
    artifacts: Object.keys(ARTIFACTS),
    abilities: Object.keys(ABILITIES),
  };
}

/** Text as the code can carry it: upper case, known symbols only. */
const codeText = (text: string | undefined, max: number): string =>
  String(text ?? '').toUpperCase().replace(/[^A-Z0-9 -]/g, ' ').trim().slice(0, max);

/** Normalise a seed into characters safe for tournament codes and runs. */
export function normaliseSeed(text: string | undefined, maxLength = MAX_TOURNAMENT_SEED): string {
  return String(text ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, maxLength);
}

// ---- Op codes & codec -------------------------------------------------------

const OP_CODE_RE = new RegExp(`^[${READABLE_ALPHABET}]{${OP_CODE_LENGTH}}$`);

/** A five-character op code: short to say, unambiguous to type. */
export function newOpCode(): string {
  let code = '';
  for (let i = 0; i < OP_CODE_LENGTH; i++) {
    code += READABLE_ALPHABET[Math.floor(Math.random() * READABLE_ALPHABET.length)];
  }
  return code;
}

export function isOpCode(text: string): boolean {
  return OP_CODE_RE.test(String(text ?? '').trim().toUpperCase());
}

/** Pack a tournament rule set into an `HTD-` base32 version 3 join code. */
export function encodeTournament(
  tournament: Pick<Tournament, 'id' | 'name' | 'host' | 'difficulty' | 'seed' | 'bans'>,
): string {
  const writer = new BitWriter();
  writer.write(CODE_VERSION, 4);
  const diffIdx = DIFFICULTY_ORDER.indexOf(tournament.difficulty as (typeof DIFFICULTY_ORDER)[number]);
  writer.write(Math.max(0, diffIdx), 2);

  const id = String(tournament.id ?? '').toUpperCase().padEnd(OP_CODE_LENGTH, '0').slice(0, OP_CODE_LENGTH);
  for (const ch of id) {
    writer.write(Math.max(0, READABLE_ALPHABET.indexOf(ch)), 5);
  }

  const orders = banOrders();
  const bans = tournament.bans ?? { bosses: [], dice: [], artifacts: [], abilities: [] };
  packFlags(writer, orders.bosses, (bans.bosses ?? []).map(canonicalBossId));
  packFlags(writer, orders.dice, bans.dice ?? []);
  packFlags(writer, orders.artifacts, bans.artifacts ?? []);
  packFlags(writer, orders.abilities, bans.abilities ?? []);

  const seed = normaliseSeed(tournament.seed, MAX_TOURNAMENT_SEED);
  writer.write(seed ? 1 : 0, 1);
  if (seed) writer.writeText(seed, TEXT_CHARSET, 6, MAX_TOURNAMENT_SEED);

  writer.writeText(codeText(tournament.name, MAX_NAME), TEXT_CHARSET, 5, MAX_NAME);
  writer.writeText(codeText(tournament.host, MAX_HOST), TEXT_CHARSET, 4, MAX_HOST);

  return CODE_PREFIX + writer.toBase32();
}

/** Decode an `HTD-` join code (or join link) back into a Tournament, or null if invalid. */
export function decodeTournament(code: string): Tournament | null {
  let body = String(code ?? '').trim().toUpperCase();

  // Accept a pasted join link as well as a bare code.
  const fromLink = body.match(/[#?&]JOIN=([^&\s]+)/);
  if (fromLink) body = fromLink[1];
  if (body.startsWith(CODE_PREFIX)) body = body.slice(CODE_PREFIX.length);
  if (!body) return null;

  try {
    const reader = BitReader.fromBase32(body);
    if (reader.read(4) !== CODE_VERSION) return null;

    const difficulty = DIFFICULTY_ORDER[reader.read(2)] ?? DEFAULT_DIFFICULTY;

    let id = '';
    for (let i = 0; i < OP_CODE_LENGTH; i++) id += READABLE_ALPHABET[reader.read(5)];

    const orders = banOrders();
    const bans: TournamentBans = {
      bosses: unpackFlags(reader, orders.bosses),
      dice: unpackFlags(reader, orders.dice),
      artifacts: unpackFlags(reader, orders.artifacts),
      abilities: unpackFlags(reader, orders.abilities),
    };

    const seed = reader.read(1) ? reader.readText(TEXT_CHARSET, 6) : '';
    const name = reader.readText(TEXT_CHARSET, 5).trim();
    const host = reader.readText(TEXT_CHARSET, 4).trim();
    if (!name) return null;

    return {
      id,
      name,
      host: host || 'ANON',
      difficulty,
      seed,
      bans,
      created: Date.now(),
      code: CODE_PREFIX + body,
    };
  } catch {
    return null;
  }
}

/** Build a new tournament with a fresh op code and encoded `HTD-` join code. */
export function createTournament(opts: CreateTournamentOptions = {}): Tournament {
  const difficulty = DIFFICULTY_ORDER.includes(opts.difficulty as (typeof DIFFICULTY_ORDER)[number])
    ? (opts.difficulty as string)
    : DEFAULT_DIFFICULTY;
  const bans: TournamentBans = {
    bosses: (opts.bans?.bosses ?? []).map(canonicalBossId),
    dice: [...(opts.bans?.dice ?? [])],
    artifacts: [...(opts.bans?.artifacts ?? [])],
    abilities: [...(opts.bans?.abilities ?? [])],
  };
  const draft = {
    id: newOpCode(),
    name: codeText(opts.name || 'UNNAMED OP', MAX_NAME) || 'UNNAMED OP',
    host: codeText(opts.host || 'ANON', MAX_HOST) || 'ANON',
    difficulty,
    seed: normaliseSeed(opts.seed, MAX_TOURNAMENT_SEED),
    created: Date.now(),
    bans,
  };
  return { ...draft, code: encodeTournament(draft) };
}

/** Human-readable rule summary lines (pixel-font safe). */
export function tournamentRules(tournament: Tournament): string[] {
  const lines = [difficultyOf(tournament.difficulty).name];
  if (tournament.seed) lines.push(`FIXED SEED: ${tournament.seed}`);
  const { bosses = [], dice = [], artifacts = [], abilities = [] } = tournament.bans ?? {};
  if (bosses.length) {
    lines.push(`BANNED BOSSES: ${bosses.map(id => BOSSES[canonicalBossId(id)]?.name ?? id).join(', ')}`);
  }
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const counts = [
    dice.length ? plural(dice.length, 'DIE', 'DICE') : '',
    artifacts.length ? plural(artifacts.length, 'ARTIFACT', 'ARTIFACTS') : '',
    abilities.length ? plural(abilities.length, 'ABILITY', 'ABILITIES') : '',
  ].filter(Boolean);
  lines.push(counts.length ? `MARKET BANS: ${counts.join(', ')}` : 'FULL BLACK MARKET');
  return lines;
}

/** Whether a catalog id is allowed under `tournament` (always true when null). */
export function isAllowedInTournament(
  tournament: Tournament | null,
  kind: 'boss' | 'die' | 'artifact' | 'ability',
  id: string,
): boolean {
  if (!tournament) return true;
  if (kind === 'boss') return !tournament.bans.bosses.includes(canonicalBossId(id));
  if (kind === 'die') return !tournament.bans.dice.includes(id);
  if (kind === 'artifact') return !tournament.bans.artifacts.includes(id);
  return !tournament.bans.abilities.includes(id);
}

/** Boss guarding node 5 of `server`, skipping any bosses banned by `tournament`. */
export function bossForTournament(tournament: Tournament | null, server: number, seed: string): string | null {
  const scheduled = bossFor(server, seed);
  if (isAllowedInTournament(tournament, 'boss', scheduled)) return scheduled;
  const block = Math.floor(Math.max(0, server - 1) / BOSS_IDS.length);
  const order: string[] = Rng.stream(seed, `bosses:${block}`).shuffle([...BOSS_IDS]);
  const start = order.indexOf(scheduled);
  for (let step = 1; step < order.length; step++) {
    const candidate = order[(start + step) % order.length];
    if (isAllowedInTournament(tournament, 'boss', candidate)) return candidate;
  }
  return null;
}

// ---- Device-local known tournament ids --------------------------------------

function readKnown(): string[] {
  try {
    const raw = localStorage.getItem(KNOWN_TOURNAMENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeKnown(ids: string[]): void {
  try {
    localStorage.setItem(KNOWN_TOURNAMENTS_KEY, JSON.stringify(ids));
  } catch {
    // Private mode or storage disabled.
  }
}

/** Op codes this device has hosted or joined. */
export function knownTournamentIds(): string[] {
  return readKnown();
}

export function rememberTournament(id: string): void {
  const norm = String(id ?? '').trim().toUpperCase();
  if (!norm) return;
  const ids = readKnown();
  if (!ids.includes(norm)) writeKnown([norm, ...ids].slice(0, MAX_KNOWN_TOURNAMENTS));
}

export function forgetTournament(id: string): void {
  const norm = String(id ?? '').trim().toUpperCase();
  writeKnown(readKnown().filter(known => known !== norm));
}
