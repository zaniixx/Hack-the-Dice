import type { PatternPick } from './patterns';
/** Shared engine types. Nothing in engine/ imports from outside engine/. */

export type EffectType = 'bits' | 'mult' | 'xmult';

export interface Effect {
  type: EffectType;
  value: number;
  label?: string;
}

export const bits = (value: number, label?: string): Effect => ({ type: 'bits', value, label });
export const mult = (value: number, label?: string): Effect => ({ type: 'mult', value, label });
export const xMult = (value: number, label?: string): Effect => ({ type: 'xmult', value, label });

/** A die on the table: an instance of a catalog type. */
export interface Die {
  /** Stable for the whole run: presentation keys meshes by it. */
  id: number;
  type: string;
  value: number;
  locked: boolean;
  /** What it scores with: its value, or what a MIRROR DIE is copying. */
  scoringValue: number;
  /** Faces lost, for dice that wear out. Each die has its own: a new battery is full. */
  wear: number;
  quarantined: boolean;
}

export type Phase =
  | 'ready'      // waiting for the first throw of an execute
  | 'manip'      // dice on the table: lock, reroll, use abilities, execute
  | 'leaking'    // out of executes, MEMORY LEAK still draining (see Run.drainLeak)
  | 'breached'   // firewall is down; advance() banks the reward
  | 'shop'       // the market between nodes; leaveShop() loads the next node
  | 'traced';    // out of executes; run over

export interface Enemy {
  name: string;
  hp: number;
  max: number;
  boss: string | null;
  /** REVENANT has used its one restore point. */
  restored?: boolean;
}

export interface RunStats {
  damage: number;
  biggest: number;
  nodes: number;
  scrap: number;
}

export type OfferKind = 'artifact' | 'die' | 'ability';

/** One card in the market. */
export interface Offer {
  kind: OfferKind;
  id: string;
  /** Artifacts only: the stamp it comes wearing, or null. */
  edition: string | null;
  /** What it costs here, edition and threat level included. */
  price: number;
  sold: boolean;
}

/** MEMORY LEAK in progress. The engine has no clock: the app feeds it time. */
export interface LeakState {
  perSecond: number;
  secondsLeft: number;
  /** Fractional damage carried between ticks, so slow leaks still land. */
  carry: number;
}

export interface RunState {
  seed: string;
  difficulty: string;
  server: number;
  /** Corporation ids in the order this run meets them (server 1 first), from the seed. */
  corps: string[];
  node: number;
  scrap: number;
  dice: Die[];
  /** Artifact ids, left to right: the order they resolve in. */
  artifacts: string[];
  /** The edition each artifact was bought wearing, keyed by artifact id. */
  editions: Record<string, string>;
  abilities: string[];
  /** Ability charges left on this node, keyed by ability id. */
  charges: Record<string, number>;
  /** Per-artifact counters (BLOCKCHAIN nodes, MOORE migrations, coffee, wear...). */
  stacks: Record<string, number>;
  phase: Phase;
  enemy: Enemy;
  executes: number;
  maxExecutes: number;
  rerolls: number;
  rerollsSpent: number;
  firstExecute: boolean;
  rolledOnce: boolean;
  /** v0.3.1 rules: the best dice pattern pays +Mult. False for runs saved before them (classic v1 scoring). */
  patterns: boolean;
  /** Pattern levels, by pattern id (missing is level 1): a pattern levels up when it lands the breach. */
  patternLevels: Record<string, number>;
  /** Patterns already hit on this node, in order: the firewall's signature memory. */
  patternsUsed: string[];
  /** ×Mult armed for the coming execute by OVERDRIVE / SUDO; 1 is none. */
  overdrive: number;
  overdriveLabel: string;
  shop: Offer[];
  shopRefreshes: number;
  leak: LeakState | null;
  stats: RunStats;
}

/** Where a scoring effect came from, so presentation can animate it from there. */
export type Source =
  | { kind: 'die'; dieId: number }
  | { kind: 'artifact'; id: string; slot: number }
  | { kind: 'boss'; boss?: string }
  | { kind: 'ability'; id?: string }
  /** The best dice pattern on the table (engine/patterns.ts). */
  | { kind: 'pattern'; id: string };

export type RefusalReason = 'quarantined' | 'absorbed' | 'rate-limited';

/**
 * One step of an execute, in the order it happened. Presentation replays these
 * with timing; nothing in them is computed by the view.
 */
export type ScoreEvent =
  | { t: 'die'; dieId: number; pass: 'normal' | 'again' | 'loop' }
  | { t: 'refuse'; dieId: number; reason: RefusalReason }
  | { t: 'effect'; effect: Effect; source: Source; bits: number; mult: number }
  /** RANSOMWARE VAULT took its cover charge (scrap, not damage). */
  | { t: 'fee'; boss: string; amount: number }
  | { t: 'cap'; from: number; to: number }
  | { t: 'land'; bits: number; mult: number; total: number };

/** What a boss protocol did, by name, for dialogue and VFX. */
export type BossRuleKind =
  | 'quarantine'       // ANTIVIRUS picked a die (dieIds)
  | 'cipher'           // ENCRYPTION KEY: no pair, ×0.1
  | 'cipher-bypassed'  // ENCRYPTION KEY: a pair got through (fired: false)
  | 'absorb'           // AI WATCHDOG: dice ≤3 (dieIds)
  | 'rate-limit'       // RATE LIMITER: dice beyond the top three (dieIds)
  | 'regen'            // PROXY WRAITH rebuilt `amount` HP
  | 'ransom'           // RANSOMWARE VAULT took `amount` scrap
  | 'ransom-unpaid'    // RANSOMWARE VAULT: could not pay, ×0.5
  | 'contain'          // SANDBOX zeroed the ability charges
  | 'restore';         // REVENANT came back at `amount` HP

/**
 * A beat the presentation should react to: right now, every one is a boss rule
 * visibly firing, which is when the dialogue director plays the boss's `rule`
 * line (REVENANT's `restore` maps to its `restored` beat).
 *
 *   at  'node'     the node loaded (SANDBOX)
 *       'settle'   dice came to rest after a roll / reroll / rethrow
 *       'ability'  an ability was refused by the boss
 *       'execute'  during or straight after an execute's payout
 *       'leak'     MEMORY LEAK finished the firewall and the boss reacted
 */
export interface Notice {
  kind: 'rule';
  boss: string;
  rule: BossRuleKind;
  at: 'node' | 'settle' | 'ability' | 'execute' | 'leak';
  /** False when the rule was checked and the player got past it. */
  fired: boolean;
  dieIds?: number[];
  amount?: number;
  /** One readable line, for logs and debug overlays (not dialogue). */
  detail: string;
}

export interface ExecuteResult {
  events: ScoreEvent[];
  bits: number;
  mult: number;
  total: number;
  /** The pattern that paid, if any. */
  pattern: PatternPick | null;
  /** Scoring dice in payout order. */
  scored: number[];
  /** Dice the boss (or quarantine) refused, in payout order. */
  refused: { dieId: number; reason: RefusalReason }[];
  /** RANSOMWARE VAULT's fee, taken from scrap when this is committed. */
  fee: number;
  /** What the boss did during this payout (computed, not yet committed). */
  notices: Notice[];
}
