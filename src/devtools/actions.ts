/**
 * Dev-tool mutations: small, pure helpers over a Run and its state.
 *
 * Every helper changes the engine only (no DOM, no three.js, no audio), so
 * they are unit-tested against a real Run in tests/devtools.test.ts. The dev
 * menu calls one of these, then asks the host to re-present what changed.
 *
 * They bend rules on purpose (a tester wants a ninth artifact, or HP 1), but
 * they keep the state self-consistent: scoring values resolved, charges for
 * every owned ability, editions only for installed artifacts.
 *
 * Each returns a short readable line for the dev log, or throws a DevError
 * with the reason it refused.
 */
import { ABILITIES } from '../engine/abilities';
import { ARTIFACTS, EDITIONS } from '../engine/artifacts';
import { BOSSES, onNodeStart } from '../engine/bosses';
import { DICE, applyScoringValues, faceCap } from '../engine/dice';
import { BOSS_NODE, DIFFICULTIES, NODES_PER_SERVER, curveFor, nodeHP } from '../engine/difficulty';
import { artifactSlots, catalogOf, generateOffers, priceOf } from '../engine/market';
import { MAX_ABILITIES, MAX_DICE, MIN_DICE } from '../engine/rules';
import { Run, type SavedRun } from '../engine/run';
import type { Notice, Offer, OfferKind, RunState } from '../engine/types';
import { BOSS_IDS, BOSS_NAMES } from '../engine/world';

export class DevError extends Error {}

const fail = (msg: string): never => { throw new DevError(msg); };

/** Hard ceiling on the pool, past the rules' MAX_DICE (the table lays out about 14). */
export const DEV_MAX_DICE = 12;

export const DIE_IDS = Object.keys(DICE);
export const ARTIFACT_IDS = Object.keys(ARTIFACTS);
export const ABILITY_IDS = Object.keys(ABILITIES);
export const EDITION_IDS = Object.keys(EDITIONS);
export const THREAT_IDS = Object.keys(DIFFICULTIES);
export const BOSS_LIST: readonly string[] = BOSS_IDS;

// ---- Id resolution ------------------------------------------------------------

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Find a catalog id from what a tester typed: the id, the display name (any
 * case, spaces and punctuation ignored), or an unambiguous prefix of either.
 * Returns null when nothing (or more than one thing) matches.
 */
export function resolveId(ids: readonly string[], token: string, names: Record<string, { name: string }> | Record<string, string> = {}): string | null {
  const t = squash(token);
  if (!t) return null;
  const nameOf = (id: string): string => {
    const n = (names as Record<string, unknown>)[id];
    return squash(typeof n === 'string' ? n : (n as { name?: string } | undefined)?.name ?? '');
  };
  const exact = ids.find(id => squash(id) === t || nameOf(id) === t);
  if (exact) return exact;
  const prefixed = ids.filter(id => squash(id).startsWith(t) || nameOf(id).startsWith(t));
  return prefixed.length === 1 ? prefixed[0] : null;
}

export const resolveDie = (t: string) => resolveId(DIE_IDS, t, DICE);
export const resolveArtifact = (t: string) => resolveId(ARTIFACT_IDS, t, ARTIFACTS);
export const resolveAbility = (t: string) => resolveId(ABILITY_IDS, t, ABILITIES);
export const resolveEdition = (t: string) => resolveId(EDITION_IDS, t, EDITIONS);
export const resolveThreat = (t: string) => resolveId(THREAT_IDS, t, DIFFICULTIES);
export const resolveBoss = (t: string) => resolveId(BOSS_LIST, t, BOSS_NAMES);

// ---- Run ----------------------------------------------------------------------

/** Add (or with a negative n, take) scrap. Never below zero. */
export function giveScrap(s: RunState, n: number): string {
  const before = s.scrap;
  s.scrap = Math.max(0, Math.floor(s.scrap + n));
  return `SCRAP ${before} → ${s.scrap}`;
}

export function setScrap(s: RunState, n: number): string {
  const before = s.scrap;
  s.scrap = Math.max(0, Math.floor(n));
  return `SCRAP ${before} → ${s.scrap}`;
}

/** Firewall HP: 'one' (next hit is lethal), a fraction of max (0..1), or an absolute number. */
export function setFirewall(s: RunState, to: 'one' | { fraction: number } | { hp: number }): string {
  const e = s.enemy;
  const before = e.hp;
  const hp = to === 'one' ? 1 : 'fraction' in to ? Math.round(e.max * to.fraction) : Math.round(to.hp);
  e.hp = Math.max(1, Math.min(e.max, hp));
  return `FIREWALL ${before} → ${e.hp} / ${e.max}`;
}

/** Executes, rerolls and ability charges back to full. A traced or leaking run comes back to 'ready'. */
export function refillTurn(run: Run): string {
  const s = run.state;
  s.executes = Math.max(s.executes, s.maxExecutes);
  s.rerolls = Math.max(s.rerolls, run.difficulty.rerolls);
  refillCharges(s);
  if (s.phase === 'traced' || s.phase === 'leaking') { s.phase = 'ready'; s.leak = null; }
  return `REFILLED: ${s.executes} EXEC · ${s.rerolls} RR`;
}

/** God mode, applied every frame: an execute can never take the last one. */
export function enforceGod(s: RunState): boolean {
  if (s.executes >= 2 && s.executes >= s.maxExecutes) return false;
  s.executes = Math.max(2, s.maxExecutes);
  return true;
}

/** Move the run to a server and node and load it (the boss, on node 5). */
export function jumpTo(run: Run, server: number, node: number): string {
  const s = run.state;
  s.server = Math.max(1, Math.floor(server));
  s.node = Math.min(NODES_PER_SERVER, Math.max(1, Math.floor(node)));
  run.beginNode();
  return `JUMP S${s.server} N${s.node}: ${s.enemy.name}${s.enemy.boss ? ` (${s.enemy.boss})` : ''}`;
}

/**
 * Fight a particular boss on this server: node 5 is loaded as usual, then the
 * protocol on it is swapped. Returns the notices the new boss's node-start
 * rule produced (SANDBOX), for the dialogue to show.
 */
export function forceBoss(run: Run, bossId: string): { line: string; notices: Notice[] } {
  if (!BOSSES[bossId]) fail(`NO SUCH BOSS ${bossId}`);
  const s = run.state;
  s.node = BOSS_NODE;
  run.beginNode();
  run.takeNotices(); // the seeded boss's (dropped: it is not the one fighting)
  s.enemy.boss = bossId;
  s.enemy.name = BOSS_NAMES[bossId];
  s.enemy.restored = false;
  s.enemy.max = s.enemy.hp = Math.max(1, nodeHP(s.server, s.node, s.difficulty, curveFor(s)));
  s.charges = Object.fromEntries(s.abilities.filter(id => ABILITIES[id]).map(id => [id, ABILITIES[id].charges]));
  const notices = onNodeStart(s);
  return { line: `BOSS ${BOSS_NAMES[bossId]} ON S${s.server}`, notices };
}

// ---- Dice ---------------------------------------------------------------------

export function addDie(run: Run, type: string): { line: string; id: number } {
  if (!DICE[type]) fail(`NO SUCH DIE ${type}`);
  const s = run.state;
  if (s.dice.length >= DEV_MAX_DICE) fail(`POOL AT DEV CAP ${DEV_MAX_DICE}`);
  const die = run.addDie(type);
  // On the table mid-turn it needs a face: its top face, worn batteries included.
  die.value = Math.max(1, Math.min(faceCap(die), s.phase === 'manip' ? faceCap(die) : 1));
  applyScoringValues(s.dice);
  const over = s.dice.length > MAX_DICE ? ` (OVER MAX ${MAX_DICE})` : '';
  return { line: `+ DIE ${DICE[type].name} #${die.id}${over}`, id: die.id };
}

export function removeDie(s: RunState, id: number): string {
  const i = s.dice.findIndex(d => d.id === id);
  if (i < 0) fail(`NO DIE #${id}`);
  if (s.dice.length <= 1) fail('LAST DIE: KEEP ONE');
  const [d] = s.dice.splice(i, 1);
  applyScoringValues(s.dice);
  const under = s.dice.length < MIN_DICE ? ` (UNDER MIN ${MIN_DICE})` : '';
  return `- DIE ${DICE[d.type]?.name ?? d.type} #${d.id}${under}`;
}

/** Set a die's face, clamped to what it can show. Mirrors re-resolve. Returns the value set. */
export function setDieValue(s: RunState, id: number, value: number): { line: string; value: number } {
  const d = s.dice.find(x => x.id === id);
  if (!d) return fail(`NO DIE #${id}`);
  const cap = Math.max(1, faceCap(d));
  const v = Math.max(1, Math.min(cap, Math.round(value)));
  const before = d.value;
  d.value = v;
  applyScoringValues(s.dice);
  return { line: `DIE #${id} ${before} → ${v}`, value: v };
}

export function lockAll(s: RunState, locked: boolean): string {
  for (const d of s.dice) d.locked = locked;
  return locked ? 'LOCKED ALL' : 'UNLOCKED ALL';
}

/** Named roll presets for the next throw, sized to the pool. */
export const ROLL_PRESETS = ['max', 'six', 'one', 'straight', 'pairs', 'kind'] as const;
export type RollPreset = typeof ROLL_PRESETS[number];

export function presetRoll(s: RunState, preset: RollPreset): number[] {
  return s.dice.map((d, i) => {
    const cap = Math.max(1, faceCap(d));
    const want = preset === 'max' ? cap
      : preset === 'six' ? 6
        : preset === 'one' ? 1
          : preset === 'straight' ? 1 + (i % 6)
            : preset === 'pairs' ? 1 + Math.floor(i / 2) % 6
              : 5;
    return Math.max(1, Math.min(cap, want));
  });
}

/** Throws queued by scriptRolls and not yet used (reads Run's private queue). */
export function scriptedCount(run: Run): number {
  return (run as unknown as { scripted: number[][] }).scripted.length;
}

export function clearScripted(run: Run): string {
  (run as unknown as { scripted: number[][] }).scripted.length = 0;
  return 'SCRIPTED ROLLS CLEARED';
}

// ---- Rig ----------------------------------------------------------------------

/** Install an artifact (at the end of the row), or change its edition if installed. Ignores the slot cap. */
export function giveArtifact(s: RunState, id: string, edition: string | null = null): string {
  if (!ARTIFACTS[id]) fail(`NO SUCH ARTIFACT ${id}`);
  if (edition && !EDITIONS[edition]) fail(`NO SUCH EDITION ${edition}`);
  const had = s.artifacts.includes(id);
  if (!had) {
    s.artifacts.push(id);
    if (ARTIFACTS[id].countsFromPurchase) s.stacks[id] = 0;
  }
  if (edition) s.editions[id] = edition; else delete s.editions[id];
  const slots = artifactSlots(s);
  const over = s.artifacts.length > slots ? ` (OVER ${slots} SLOTS)` : '';
  return `${had ? '~' : '+'} ARTIFACT ${ARTIFACTS[id].name}${edition ? ` ${EDITIONS[edition].tag}` : ''}${over}`;
}

export function removeArtifact(s: RunState, id: string): string {
  const i = s.artifacts.indexOf(id);
  if (i < 0) fail(`${id} NOT INSTALLED`);
  s.artifacts.splice(i, 1);
  delete s.stacks[id];
  delete s.editions[id];
  return `- ARTIFACT ${ARTIFACTS[id]?.name ?? id}`;
}

/** Move an installed artifact one slot left (-1) or right (+1). */
export function nudgeArtifact(run: Run, id: string, dir: -1 | 1): boolean {
  const i = run.state.artifacts.indexOf(id);
  return i >= 0 && run.moveArtifact(i, i + dir);
}

export function giveAbility(s: RunState, id: string): string {
  const def = ABILITIES[id];
  if (!def) return fail(`NO SUCH ABILITY ${id}`);
  if (s.abilities.includes(id)) fail(`${def.name} ALREADY OWNED`);
  if (s.abilities.length >= MAX_ABILITIES) fail(`ABILITY SLOTS FULL (${MAX_ABILITIES})`);
  s.abilities.push(id);
  s.charges[id] = s.enemy.boss === 'sandbox' ? 0 : def.charges;
  return `+ ABILITY ${def.name}`;
}

export function removeAbility(s: RunState, id: string): string {
  const i = s.abilities.indexOf(id);
  if (i < 0) fail(`${id} NOT OWNED`);
  s.abilities.splice(i, 1);
  delete s.charges[id];
  return `- ABILITY ${ABILITIES[id]?.name ?? id}`;
}

/** Every owned ability back to its full charges (SANDBOX notwithstanding). */
export function refillCharges(s: RunState): string {
  s.charges = Object.fromEntries(s.abilities.filter(id => ABILITIES[id]).map(id => [id, ABILITIES[id].charges]));
  return 'CHARGES REFILLED';
}

// ---- Market -------------------------------------------------------------------

export const OFFER_KINDS: readonly OfferKind[] = ['artifact', 'die', 'ability'];

export function regenerateOffers(s: RunState): string {
  s.shop = generateOffers(s);
  return `OFFERS: ${s.shop.map(o => o.id).join(' ') || 'NONE'}`;
}

export function addOffer(s: RunState, kind: OfferKind, id: string, edition: string | null = null): Offer {
  if (!catalogOf(kind)[id]) fail(`NO SUCH ${kind.toUpperCase()} ${id}`);
  if (kind === 'artifact' && edition && !EDITIONS[edition]) fail(`NO SUCH EDITION ${edition}`);
  const ed = kind === 'artifact' && edition ? edition : null;
  const offer: Offer = { kind, id, edition: ed, price: priceOf(s, kind, id, ed), sold: false };
  s.shop.push(offer);
  return offer;
}

/** Every offer costs nothing. Returns how many changed. */
export function freeMarket(s: RunState): number {
  let n = 0;
  for (const o of s.shop) if (o.price !== 0) { o.price = 0; n++; }
  return n;
}

// ---- Save / state ---------------------------------------------------------------

export const STORAGE_KEYS = ['htd.v2.run', 'htd.v2.bootcamp', 'htd.v2.bosses', 'htd.v2.settings', 'htd.v2.audio'] as const;

/** Parse a pasted save (the JSON from serialize()) into a Run. Throws a DevError on anything else. */
export function parseSave(text: string): Run {
  let saved: SavedRun;
  try { saved = JSON.parse(text) as SavedRun; } catch { return fail('NOT JSON'); }
  try { return Run.restore(saved); } catch (e) { return fail(`BAD SAVE: ${(e as Error).message}`); }
}

/**
 * Make `target` become `source` in place: state, RNG positions, queues. For a
 * host that cannot swap its Run object, so every reference to it stays valid.
 */
export function adoptRun(target: Run, source: Run): void {
  Object.assign(target, source);
}

// ---- Watching -------------------------------------------------------------------

export interface Snapshot {
  phase: string; server: number; node: number; hp: number; max: number;
  scrap: number; executes: number; rerolls: number; boss: string | null; dice: number; artifacts: string;
}

export function snapshotOf(s: RunState): Snapshot {
  return {
    phase: s.phase, server: s.server, node: s.node, hp: s.enemy.hp, max: s.enemy.max,
    scrap: s.scrap, executes: s.executes, rerolls: s.rerolls, boss: s.enemy.boss,
    dice: s.dice.length, artifacts: s.artifacts.join(','),
  };
}

/** What changed between two snapshots, as log lines (the LOG tab's engine watch). */
export function diffSnapshots(a: Snapshot | null, b: Snapshot): string[] {
  if (!a) return [`RUN S${b.server} N${b.node} ${b.phase.toUpperCase()}`];
  const out: string[] = [];
  if (a.server !== b.server || a.node !== b.node) out.push(`NODE S${a.server}N${a.node} → S${b.server}N${b.node}${b.boss ? ` BOSS ${b.boss.toUpperCase()}` : ''}`);
  if (a.phase !== b.phase) out.push(`PHASE ${a.phase.toUpperCase()} → ${b.phase.toUpperCase()}`);
  if (a.hp !== b.hp || a.max !== b.max) out.push(`HP ${a.hp} → ${b.hp} / ${b.max}`);
  if (a.scrap !== b.scrap) out.push(`SCRAP ${a.scrap} → ${b.scrap}`);
  if (a.executes !== b.executes) out.push(`EXEC ${a.executes} → ${b.executes}`);
  if (a.dice !== b.dice) out.push(`DICE ${a.dice} → ${b.dice}`);
  if (a.artifacts !== b.artifacts) out.push(`ROW ${b.artifacts || '-'}`);
  return out;
}

/**
 * A sandbox link (app/sandbox.ts) that sets up a run like this one: same seed,
 * threat, pool, row, abilities, place and scrap. Editions, stacks and HP are
 * not in the sandbox language, so they are not carried.
 */
export function sandboxQuery(s: RunState): string {
  const parts = [
    'play',
    `seed=${encodeURIComponent(s.seed)}`,
    `threat=${s.difficulty}`,
    `dice=${s.dice.map(d => d.type).join(',')}`,
  ];
  if (s.artifacts.length) parts.push(`artifacts=${s.artifacts.join(',')}`);
  if (s.abilities.length) parts.push(`abilities=${s.abilities.join(',')}`);
  if (s.server > 1) parts.push(`server=${s.server}`);
  if (s.node > 1) parts.push(`node=${s.node}`);
  parts.push(`scrap=${s.scrap}`);
  return `?${parts.join('&')}`;
}
