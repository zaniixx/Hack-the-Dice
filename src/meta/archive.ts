/**
 * The device-local Archive (Codex & career telemetry).
 *
 * Persisted under `htd.v2.archive`. Tracks every die, cyberartifact, ability,
 * edition and boss protocol the player has encountered, plus career highs.
 */
import { ABILITIES } from '../engine/abilities';
import { ARTIFACTS, EDITIONS } from '../engine/artifacts';
import { BOSSES } from '../engine/bosses';
import { DICE } from '../engine/dice';
import { runScore } from '../engine/score';
import type { Offer, OfferKind, RunState } from '../engine/types';

export const ARCHIVE_STORAGE_KEY = 'htd.v2.archive';

export type ArchiveItemKind = OfferKind | 'edition' | 'boss' | 'bossBeaten';

export interface ArchiveData {
  dice: string[];
  artifacts: string[];
  abilities: string[];
  editions: string[];
  bossesMet: string[];
  bossesBeaten: string[];
  bestScore: number;
  highestServer: number;
  biggestHit: number;
  totalRuns: number;
  totalBreaches: number;
}

export type ArchiveRunSource = RunState | { state: RunState };

export interface ArchiveCounts {
  dice: { seen: number; total: number };
  artifacts: { seen: number; total: number };
  abilities: { seen: number; total: number };
  editions: { seen: number; total: number };
  bosses: { met: number; beaten: number; total: number };
}

function emptyArchive(): ArchiveData {
  return {
    dice: [],
    artifacts: [],
    abilities: [],
    editions: [],
    bossesMet: [],
    bossesBeaten: [],
    bestScore: 0,
    highestServer: 0,
    biggestHit: 0,
    totalRuns: 0,
    totalBreaches: 0,
  };
}

const cleanList = (value: unknown, catalog: Record<string, unknown>): string[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && Object.prototype.hasOwnProperty.call(catalog, item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
};

const cleanNum = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

function loadArchive(): ArchiveData {
  try {
    const raw = localStorage.getItem(ARCHIVE_STORAGE_KEY);
    if (!raw) return emptyArchive();
    const parsed = JSON.parse(raw) as Partial<ArchiveData>;
    if (!parsed || typeof parsed !== 'object') return emptyArchive();
    const bossesBeaten = cleanList(parsed.bossesBeaten, BOSSES);
    const bossesMet = cleanList([...(Array.isArray(parsed.bossesMet) ? parsed.bossesMet : []), ...bossesBeaten], BOSSES);
    return {
      dice: cleanList(parsed.dice, DICE),
      artifacts: cleanList(parsed.artifacts, ARTIFACTS),
      abilities: cleanList(parsed.abilities, ABILITIES),
      editions: cleanList(parsed.editions, EDITIONS),
      bossesMet,
      bossesBeaten,
      bestScore: cleanNum(parsed.bestScore),
      highestServer: cleanNum(parsed.highestServer),
      biggestHit: cleanNum(parsed.biggestHit),
      totalRuns: cleanNum(parsed.totalRuns),
      totalBreaches: cleanNum(parsed.totalBreaches),
    };
  } catch {
    return emptyArchive();
  }
}

function saveArchive(data: ArchiveData): void {
  try {
    localStorage.setItem(ARCHIVE_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Storage unavailable or quota exceeded.
  }
}

const unwrap = (source: ArchiveRunSource): RunState => ('state' in source ? source.state : source);

function addUnique(list: string[], id: string | null | undefined, catalog: Record<string, unknown>): boolean {
  if (!id || !Object.prototype.hasOwnProperty.call(catalog, id) || list.includes(id)) return false;
  list.push(id);
  return true;
}

function absorbRig(archive: ArchiveData, state: RunState): boolean {
  let changed = false;
  for (const die of state.dice) {
    if (addUnique(archive.dice, die.type, DICE)) changed = true;
  }
  for (const id of state.artifacts) {
    if (addUnique(archive.artifacts, id, ARTIFACTS)) changed = true;
    if (addUnique(archive.editions, state.editions[id], EDITIONS)) changed = true;
  }
  for (const id of state.abilities) {
    if (addUnique(archive.abilities, id, ABILITIES)) changed = true;
  }
  return changed;
}

function absorbOffers(archive: ArchiveData, offers: readonly Offer[]): boolean {
  let changed = false;
  for (const offer of offers) {
    if (offer.kind === 'die' && addUnique(archive.dice, offer.id, DICE)) changed = true;
    else if (offer.kind === 'artifact' && addUnique(archive.artifacts, offer.id, ARTIFACTS)) changed = true;
    else if (offer.kind === 'ability' && addUnique(archive.abilities, offer.id, ABILITIES)) changed = true;
    if (offer.edition && addUnique(archive.editions, offer.edition, EDITIONS)) changed = true;
  }
  return changed;
}

/** Read a fresh copy of the device archive. */
export function getArchive(): ArchiveData {
  return loadArchive();
}

/** Reset the entire archive to empty. */
export function clearArchive(): void {
  saveArchive(emptyArchive());
}

/** Record discovery of a single item (die, artifact, ability, edition, or boss). */
export function recordItem(kind: ArchiveItemKind, id: string | null | undefined): boolean {
  if (!id) return false;
  const archive = loadArchive();
  let added = false;
  if (kind === 'die') added = addUnique(archive.dice, id, DICE);
  else if (kind === 'artifact') added = addUnique(archive.artifacts, id, ARTIFACTS);
  else if (kind === 'ability') added = addUnique(archive.abilities, id, ABILITIES);
  else if (kind === 'edition') added = addUnique(archive.editions, id, EDITIONS);
  else if (kind === 'boss') added = addUnique(archive.bossesMet, id, BOSSES);
  else if (kind === 'bossBeaten') {
    const met = addUnique(archive.bossesMet, id, BOSSES);
    const beat = addUnique(archive.bossesBeaten, id, BOSSES);
    added = met || beat;
  }
  if (added) saveArchive(archive);
  return added;
}

/** Record all offers seen in a black market visit (including any edition stamps). */
export function recordOffers(offers: readonly Offer[]): ArchiveData {
  const archive = loadArchive();
  if (absorbOffers(archive, offers)) saveArchive(archive);
  return archive;
}

/** Call when a new run begins. */
export function recordRunStart(source: ArchiveRunSource): ArchiveData {
  const state = unwrap(source);
  const archive = loadArchive();
  archive.totalRuns += 1;
  archive.highestServer = Math.max(archive.highestServer, state.server);
  absorbRig(archive, state);
  if (state.enemy.boss) addUnique(archive.bossesMet, state.enemy.boss, BOSSES);
  saveArchive(archive);
  return archive;
}

/** Call when entering a node or market to record seen bosses, server depth, and items. */
export function recordNodeSeen(source: ArchiveRunSource): ArchiveData {
  const state = unwrap(source);
  const archive = loadArchive();
  let changed = false;
  if (state.server > archive.highestServer) {
    archive.highestServer = state.server;
    changed = true;
  }
  if (state.enemy.boss && addUnique(archive.bossesMet, state.enemy.boss, BOSSES)) changed = true;
  if (absorbRig(archive, state)) changed = true;
  if (state.shop.length && absorbOffers(archive, state.shop)) changed = true;
  if (changed) saveArchive(archive);
  return archive;
}

/** Call when a node is breached (before or after advancing). */
export function recordBreach(
  source: ArchiveRunSource,
  info: { wasBoss?: boolean; bossId?: string | null; hit?: number } = {},
): ArchiveData {
  const state = unwrap(source);
  const archive = loadArchive();
  archive.totalBreaches += 1;
  archive.highestServer = Math.max(archive.highestServer, state.server);
  archive.biggestHit = Math.max(
    archive.biggestHit,
    Math.floor(state.stats.biggest),
    Math.floor(info.hit ?? 0),
  );
  const bossId = info.bossId ?? state.enemy.boss;
  if ((info.wasBoss || bossId) && bossId) {
    addUnique(archive.bossesMet, bossId, BOSSES);
    addUnique(archive.bossesBeaten, bossId, BOSSES);
  }
  absorbRig(archive, state);
  if (state.shop.length) absorbOffers(archive, state.shop);
  saveArchive(archive);
  return archive;
}

/** Call when a run ends (traced or abandoned) to bank best score and career highs. */
export function recordRunEnd(source: ArchiveRunSource, opts: { score?: number } = {}): ArchiveData {
  const state = unwrap(source);
  const archive = loadArchive();
  const score = Math.max(0, Math.floor(opts.score ?? runScore(state)));
  archive.bestScore = Math.max(archive.bestScore, score);
  archive.highestServer = Math.max(archive.highestServer, state.server);
  archive.biggestHit = Math.max(archive.biggestHit, Math.floor(state.stats.biggest));
  absorbRig(archive, state);
  saveArchive(archive);
  return archive;
}

/** Discovery counts against each v2 catalog for the Codex headers. */
export function archiveCounts(archive: ArchiveData = getArchive()): ArchiveCounts {
  return {
    dice: { seen: archive.dice.length, total: Object.keys(DICE).length },
    artifacts: { seen: archive.artifacts.length, total: Object.keys(ARTIFACTS).length },
    abilities: { seen: archive.abilities.length, total: Object.keys(ABILITIES).length },
    editions: { seen: archive.editions.length, total: Object.keys(EDITIONS).length },
    bosses: {
      met: archive.bossesMet.length,
      beaten: archive.bossesBeaten.length,
      total: Object.keys(BOSSES).length,
    },
  };
}
