/**
 * The black market between nodes: what is offered, and what it costs.
 * Ported from v1 (src/game/shop.js, src/game/difficulty.js) with the same
 * numbers. Buying and selling live on Run, which owns the state.
 *
 * A visit offers artifacts (two, three from server 2), one die and one ability,
 * weighted towards the highest tier unlocked, so climbing servers feels like
 * better hardware rather than only bigger firewalls.
 *
 * Seeding: v1 drew offers off the one game stream, so buying anything shifted
 * every later dice roll. Here each visit draws from its own stream named by
 * where it is (server, node, refresh), so offers replay from the seed and the
 * market can never move the dice.
 */
import { ABILITIES } from './abilities';
import { ARTIFACTS, EDITIONS, editionChance, slotsFrom } from './artifacts';
import { DICE, faceCap } from './dice';
import { difficultyOf } from './difficulty';
import { Rng } from './rng';
import { MAX_TIER, SHOP_REFRESH_BASE_COST } from './rules';
import type { Die, Offer, OfferKind, RunState } from './types';

interface Priced { name: string; tier: number; cost: number }

/** The catalog behind an offer kind. */
export function catalogOf(kind: OfferKind): Record<string, Priced> {
  return kind === 'artifact' ? ARTIFACTS : kind === 'die' ? DICE : ABILITIES;
}

/** What the market charges, edition and threat level included (v1 priceOf). */
export function priceOf(run: Pick<RunState, 'difficulty'>, kind: OfferKind, id: string, edition: string | null = null): number {
  const def = catalogOf(kind)[id];
  if (!def) return 0;
  const stamp = edition ? EDITIONS[edition] : undefined;
  const cost = def.cost * (stamp ? stamp.priceScale : 1);
  return Math.max(1, Math.round(cost * difficultyOf(run.difficulty).priceScale));
}

/** What selling returns: half the price here, rounded down. */
export const sellValueOf = (run: Pick<RunState, 'difficulty'>, kind: OfferKind, id: string, edition: string | null = null, left = 1): number =>
  Math.max(left < 1 ? 1 : 0, Math.floor((priceOf(run, kind, id, edition) / 2) * left));

/** How much is left of an owned item that runs out (1 for everything that does not): it sells for that share. */
export const artifactLife = (run: RunState, id: string): number => ARTIFACTS[id]?.life?.(run) ?? 1;
export const dieLife = (die: Pick<Die, 'type' | 'wear'>): number =>
  DICE[die.type]?.wearsOut ? faceCap(die) / DICE[die.type].faces : 1;

/** Artifact slots: the threat level's, plus one per NEGATIVE installed. */
export function artifactSlots(run: Pick<RunState, 'difficulty' | 'artifacts' | 'editions'>): number {
  return run.artifacts.reduce((n, id) => n + slotsFrom(run.editions[id]), difficultyOf(run.difficulty).artifactSlots);
}

/** Each refresh this visit costs one more. */
export const refreshCost = (run: Pick<RunState, 'shopRefreshes'>): number => SHOP_REFRESH_BASE_COST + run.shopRefreshes;

/** Highest tier stocked on this server. */
export const topTier = (server: number): number => Math.min(MAX_TIER, server);

/** Artifacts offered per visit. */
export const artifactOffers = (server: number): number => (server >= 2 ? 3 : 2);

/** The seeded stream for one visit (and one refresh of it). */
export const marketStream = (run: Pick<RunState, 'seed' | 'server' | 'node' | 'shopRefreshes'>): Rng =>
  Rng.stream(run.seed, `market:${run.server}:${run.node}:${run.shopRefreshes}`);

/** Weighted pick, top-tier items twice as likely. */
function pickWeighted(rng: Rng, kind: OfferKind, ids: string[], tier: number): string | null {
  if (!ids.length) return null;
  const catalog = catalogOf(kind);
  const pool = ids.map(id => ({ id, weight: catalog[id].tier === tier ? 2 : 1 }));
  let roll = rng.next() * pool.reduce((n, e) => n + e.weight, 0);
  for (const e of pool) {
    roll -= e.weight;
    if (roll < 0) return e.id;
  }
  return pool[pool.length - 1].id;
}

/** The stamp an artifact offer wears, or null: rolled per offer. */
function rollEdition(rng: Rng, server: number): string | null {
  if (rng.next() >= editionChance(server)) return null;
  const ids = Object.keys(EDITIONS);
  let roll = rng.next() * ids.reduce((n, id) => n + EDITIONS[id].weight, 0);
  for (const id of ids) {
    roll -= EDITIONS[id].weight;
    if (roll < 0) return id;
  }
  return ids[ids.length - 1];
}

/** Roll a fresh set of offers for where the run is now. */
export function generateOffers(run: RunState, rng: Rng = marketStream(run)): Offer[] {
  const tier = topTier(run.server);
  const unlocked = (kind: OfferKind) => Object.keys(catalogOf(kind)).filter(id => catalogOf(kind)[id].tier <= tier);
  const artifactIds = unlocked('artifact').filter(id => !run.artifacts.includes(id));
  const dieIds = unlocked('die');
  const abilityIds = unlocked('ability').filter(id => !run.abilities.includes(id));

  const offer = (kind: OfferKind, id: string, edition: string | null = null): Offer =>
    ({ kind, id, edition, price: priceOf(run, kind, id, edition), sold: false });

  const items: Offer[] = [];
  const offered: string[] = [];
  for (let slot = 0; slot < artifactOffers(run.server); slot++) {
    const id = pickWeighted(rng, 'artifact', artifactIds.filter(a => !offered.includes(a)), tier);
    if (!id) continue; // everything available is already owned
    offered.push(id);
    items.push(offer('artifact', id, rollEdition(rng, run.server)));
  }

  const dieId = pickWeighted(rng, 'die', dieIds, tier);
  if (dieId) items.push(offer('die', dieId));

  // Once every ability is owned, the slot becomes a second die.
  const abilityId = pickWeighted(rng, 'ability', abilityIds, tier);
  if (abilityId) items.push(offer('ability', abilityId));
  else {
    const fallback = pickWeighted(rng, 'die', dieIds, tier);
    if (fallback) items.push(offer('die', fallback));
  }
  return items;
}
