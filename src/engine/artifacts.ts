/**
 * Cyberartifacts. Ported from v1 (src/data/artifacts.js, src/data/editions.js)
 * with the same numbers.
 *
 *   perDie(ctx, die)  as each die scores, in payout order
 *   bonus(ctx)        flat Bits/Mult once every die has scored
 *   multiplier(ctx)   ×Mult, after this slot's flat bonuses
 *
 * Slots resolve completely, left to right, so a +Mult artifact is only
 * multiplied by ×Mult artifacts to its right.
 *
 * Artifacts marked `passive` have no scoring hook: they change a rule
 * elsewhere, and the comment says where (all in run.ts or scoring.ts).
 */
import { countPairs, longestStraight } from './combos';
import { COFFEE_START, ENERGY_DRINK_NODES } from './rules';
import { bits, mult, xMult, type Die, type Effect, type RunState } from './types';

export interface ScoreContext {
  scored: Die[];
  firstExecute: boolean;
  run: RunState;
}

export interface ArtifactDef {
  name: string;
  tier: number;
  cost: number;
  desc: string;
  perDie?: (ctx: ScoreContext, die: Die) => Effect[];
  bonus?: (ctx: ScoreContext) => Effect[];
  multiplier?: (ctx: ScoreContext) => Effect[];
  /** Ceiling on Bits (FLOPPY DISK). */
  capsBits?: number;
  /** No scoring hook: the rule it bends lives elsewhere. */
  passive?: boolean;
  /** Grows its stack on every breach or every migration. */
  stacksOn?: 'breach' | 'migration';
  /** Its stack restarts at 0 when bought (v1's `stack` display marker). */
  countsFromPurchase?: boolean;
  /** Short readout of its current stack, for the cartridge label. */
  stackLabel?: (run: RunState) => string;
  /** How much is left of one that runs out, 1 (new) to 0 (spent). It sells for that share. */
  life?: (run: RunState) => number;
  /** Junk: found on a desk rather than bought from a fence. */
  junk?: boolean;
}

const BLOCKCHAIN_GROWTH = 1.15;   // per node breached after purchase
const SINGULARITY_GROWTH = 1.6;   // per server tier past the first
const MOORE_GROWTH = 2;           // per migration after purchase

const values = (ctx: ScoreContext) => ctx.scored.map(d => d.scoringValue);
const stack = (run: RunState, id: string) => run.stacks[id] ?? 0;
/** ×Mult readout: at most two decimals, no trailing zeros. */
const xLabel = (n: number) => '×' + String(Math.round(n * 100) / 100);

export const ARTIFACTS: Record<string, ArtifactDef> = {
  // ---- Tier 1 ---------------------------------------------------------------
  overclock: {
    name: 'OVERCLOCKER', tier: 1, cost: 6,
    desc: '+2 Mult for every 6 that scores.',
    perDie: (_c, die) => (die.scoringValue === 6 ? [mult(2)] : []),
  },
  sniffer: {
    name: 'PACKET SNIFFER', tier: 1, cost: 5,
    desc: '+4 Bits for every odd die that scores.',
    perDie: (_c, die) => (die.scoringValue % 2 === 1 ? [bits(4)] : []),
  },
  parity: {
    name: 'PARITY CHECK', tier: 1, cost: 5,
    desc: '+1 Mult for every even die that scores.',
    perDie: (_c, die) => (die.scoringValue % 2 === 0 ? [mult(1)] : []),
  },
  brute: {
    name: 'BRUTE FORCER', tier: 1, cost: 5,
    desc: '+5 Bits for every scoring die.',
    bonus: ctx => (ctx.scored.length ? [bits(5 * ctx.scored.length)] : []),
  },
  trojan: {
    name: 'TROJAN HORSE', tier: 1, cost: 7,
    desc: 'The first Execute on every node deals x2.',
    multiplier: ctx => (ctx.firstExecute ? [xMult(2)] : []),
  },
  memleak: {
    name: 'MEMORY LEAK', tier: 1, cost: 6,
    desc: 'After each Execute, drains 5% of that Hacking Power per second for 10s.',
    passive: true, // Run.execute starts it, Run.drainLeak applies it
  },
  cache: {
    name: 'CACHE OVERFLOW', tier: 1, cost: 6,
    desc: '+50% Data Scrap from every breach.',
    passive: true, // Run.breachReward
  },
  hash: {
    name: 'HASH COLLISION', tier: 1, cost: 9,
    desc: 'x1.5 Mult for each pair of matching values.',
    multiplier: ctx => {
      const pairs = countPairs(values(ctx));
      return pairs ? [xMult(Math.pow(1.5, pairs))] : [];
    },
  },

  // ---- Tier 2 ---------------------------------------------------------------
  miner: {
    name: 'CRYPTO MINER', tier: 2, cost: 8,
    desc: '+1 Mult for every 5 Data Scrap you hold.',
    bonus: ctx => {
      const n = Math.floor(ctx.run.scrap / 5);
      return n ? [mult(n)] : [];
    },
  },
  botnet: {
    name: 'BOTNET', tier: 2, cost: 9,
    desc: '+1 Mult for every die in your pool.',
    bonus: ctx => [mult(ctx.run.dice.length)],
  },
  sequence: {
    name: 'SEQUENCE BREAKER', tier: 2, cost: 10,
    desc: 'x3 Mult if scoring dice contain a straight of 4+.',
    multiplier: ctx => (longestStraight(values(ctx)) >= 4 ? [xMult(3)] : []),
  },
  zeroday: {
    name: 'ZERO DAY', tier: 2, cost: 10,
    desc: '+0.5x Mult for each reroll you did not use.',
    multiplier: ctx => (ctx.run.rerolls > 0 ? [xMult(1 + 0.5 * ctx.run.rerolls)] : []),
  },
  recursive: {
    name: 'RECURSIVE LOOP', tier: 2, cost: 11,
    desc: 'Retriggers your highest scoring die.',
    passive: true, // scoring.ts, after the dice have scored
  },
  ghost: {
    name: 'GHOST PROTOCOL', tier: 2, cost: 12,
    desc: '+1 Execute on every node.',
    passive: true, // Run.beginNode
  },
  blockchain: {
    name: 'BLOCKCHAIN', tier: 2, cost: 12,
    desc: 'x1.15 Mult, compounding for every node breached after purchase.',
    stacksOn: 'breach', countsFromPurchase: true,
    multiplier: ctx => {
      const n = stack(ctx.run, 'blockchain');
      return n ? [xMult(Math.pow(BLOCKCHAIN_GROWTH, n))] : [];
    },
    stackLabel: run => xLabel(Math.pow(BLOCKCHAIN_GROWTH, stack(run, 'blockchain'))),
  },

  // ---- Tier 3 ---------------------------------------------------------------
  quantum: {
    name: 'QUANTUM CORE', tier: 3, cost: 18,
    desc: 'x2 Mult. Always.',
    multiplier: () => [xMult(2)],
  },
  kernel: {
    name: 'KERNEL PANIC', tier: 3, cost: 16,
    desc: 'x4 Mult if every scoring die shows 4 or higher.',
    multiplier: ctx => (ctx.scored.length && ctx.scored.every(d => d.scoringValue >= 4) ? [xMult(4)] : []),
  },
  singularity: {
    name: 'SINGULARITY', tier: 3, cost: 20,
    desc: 'x1.6 Mult, compounding for every server tier past the first.',
    multiplier: ctx => (ctx.run.server > 1 ? [xMult(Math.pow(SINGULARITY_GROWTH, ctx.run.server - 1))] : []),
  },
  moore: {
    name: "MOORE'S LAW", tier: 3, cost: 22,
    desc: 'x2 Mult. Doubles with every server migration after purchase.',
    stacksOn: 'migration', countsFromPurchase: true,
    multiplier: ctx => [xMult(2 * Math.pow(MOORE_GROWTH, stack(ctx.run, 'moore')))],
    stackLabel: run => xLabel(2 * Math.pow(MOORE_GROWTH, stack(run, 'moore'))),
  },

  // ---- Found junk -----------------------------------------------------------
  // Things off a desk. Priced as junk because most of them are, and the ones
  // that are not all charge you something the others do not.
  paperclip: {
    name: 'PAPERCLIP', tier: 1, cost: 1, junk: true,
    // The slot it takes is worth more than the +1. Everybody buys it once.
    desc: '+1 Mult. That is the whole artifact.',
    bonus: () => [mult(1)],
  },
  duck: {
    name: 'RUBBER DUCK', tier: 1, cost: 7, junk: true,
    // The only thing that pays for rerolling: the exact opposite of ZERO DAY.
    desc: '+2 Mult for every reroll you have spent this Execute.',
    bonus: ctx => (ctx.run.rerollsSpent ? [mult(2 * ctx.run.rerollsSpent)] : []),
  },
  stickynote: {
    name: 'STICKY NOTE', tier: 1, cost: 7, junk: true,
    desc: 'The first node of every server starts at half firewall.',
    passive: true, // Run.beginNode
  },
  coffee: {
    name: 'COLD COFFEE', tier: 2, cost: 10, junk: true,
    // Strong now, worthless soon: the question is when to sell it.
    desc: '+10 Mult, losing 1 every Execute. Empty, it bins itself: sell it before then.',
    countsFromPurchase: true,
    bonus: ctx => {
      const left = Math.max(0, COFFEE_START - stack(ctx.run, 'coffee'));
      return left ? [mult(left)] : [];
    },
    stackLabel: run => '+' + Math.max(0, COFFEE_START - stack(run, 'coffee')),
    life: run => Math.max(0, 1 - stack(run, 'coffee') / COFFEE_START),
  },
  cables: {
    name: 'TANGLED CABLES', tier: 2, cost: 11, junk: true,
    // Worth nothing on the node you buy it and most on the one with the boss.
    desc: '+4 Mult for every node past the first on this server.',
    bonus: ctx => {
      const untangled = Math.max(0, ctx.run.node - 1);
      return untangled ? [mult(4 * untangled)] : [];
    },
  },
  keyboard: {
    name: 'MECHANICAL KEYBOARD', tier: 2, cost: 12, junk: true,
    // Blues, in an open-plan office. They hear you coming (-1 execute in Run.beginNode).
    desc: '+2 Mult for every scoring die. -1 Execute on every node.',
    perDie: () => [mult(2)],
  },
  energydrink: {
    name: 'ENERGY DRINK', tier: 2, cost: 13, junk: true,
    // Three nodes of being the best thing in the rig, then the crash for the rest of the server (Run.beginNode / Run.advance).
    desc: 'x3 Mult for three nodes. Then -1 Execute for the rest of the server, and the can is binned.',
    stacksOn: 'breach', countsFromPurchase: true,
    multiplier: ctx => {
      const n = stack(ctx.run, 'energydrink');
      return n >= 0 && n < ENERGY_DRINK_NODES ? [xMult(3)] : [];
    },
    stackLabel: run => {
      const n = stack(run, 'energydrink');
      return n >= 0 && n < ENERGY_DRINK_NODES ? `${ENERGY_DRINK_NODES - n} left` : 'crashed';
    },
    life: run => {
      const n = stack(run, 'energydrink');
      return n < 0 ? 0 : Math.max(0, 1 - n / ENERGY_DRINK_NODES);
    },
  },
  floppy: {
    name: 'FLOPPY DISK', tier: 3, cost: 14, junk: true,
    // The trap, and the one artifact meant to be sold: better than QUANTUM
    // CORE for about two servers, until pools start clipping the ceiling.
    desc: 'x3 Mult. A 1.44MB disk holds what it holds: your Bits cannot exceed 144.',
    multiplier: () => [xMult(3)],
    capsBits: 144,
  },
};

/** Ids that grow with `event`. */
export const artifactsStackingOn = (event: 'breach' | 'migration'): string[] =>
  Object.keys(ARTIFACTS).filter(id => ARTIFACTS[id].stacksOn === event);

// ---- Editions -----------------------------------------------------------------

/**
 * The stamp an artifact can come out of the market wearing. An edition never
 * changes what the artifact does: it is a rider paid for once at purchase.
 *
 *   flat   Bits / +Mult in the slot's flat phase
 *   late   ×Mult in the slot's multiplier phase
 *   slots  widens the rig instead (NEGATIVE)
 */
export interface EditionDef {
  name: string;
  tag: string;
  desc: string;
  /** What the stamp does to the market price. */
  priceScale: number;
  /** How often the market reaches for this one. */
  weight: number;
  flat?: () => Effect[];
  late?: () => Effect[];
  slots?: number;
}

export const EDITIONS: Record<string, EditionDef> = {
  encrypted: { name: 'ENCRYPTED', tag: 'ENC', desc: '+30 Bits on every Execute.', priceScale: 1.6, weight: 38, flat: () => [bits(30)] },
  overclocked: { name: 'OVERCLOCKED', tag: 'OVR', desc: '+4 Mult on every Execute.', priceScale: 2.1, weight: 27, flat: () => [mult(4)] },
  prismatic: { name: 'PRISMATIC', tag: 'PRI', desc: 'x1.5 Mult on every Execute.', priceScale: 2.8, weight: 20, late: () => [xMult(1.5)] },
  negative: { name: 'NEGATIVE', tag: 'NEG', desc: '+1 artifact slot while installed.', priceScale: 3.4, weight: 15, slots: 1 },
};

/** Artifact slots an edition adds: 0 for the ones that pay in numbers. */
export const slotsFrom = (edition: string | null | undefined): number =>
  (edition && EDITIONS[edition]?.slots) || 0;

/** Chance a market artifact is stamped: climbs with the server, capped. */
export const EDITION_CHANCE_BASE = 0.12;
export const EDITION_CHANCE_PER_SERVER = 0.05;
export const EDITION_CHANCE_MAX = 0.42;
export const editionChance = (server: number): number =>
  Math.min(EDITION_CHANCE_MAX, EDITION_CHANCE_BASE + EDITION_CHANCE_PER_SERVER * (server - 1));
