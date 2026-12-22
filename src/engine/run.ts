/**
 * A run: the rules for moving through it, with no presentation attached.
 *
 * The app calls these in response to input and animates whatever comes back.
 * Every outcome-changing draw comes from seeded streams, one per concern, so
 * nothing the player does in one place (buying, using a boss-free ability)
 * can shift what happens in another. Tutorials inject exact rolls with
 * `scriptRolls`.
 *
 * Phase flow (v1 src/game/session.js, turn.js, execute.js, shop.js):
 *
 *   ready ─roll→ manip ─(lock · reroll · useAbility)→ execute ┬→ ready      executes left
 *                                                             ├→ breached   firewall down
 *                                                             ├→ leaking    out of executes, MEMORY LEAK draining
 *                                                             └→ traced     run over
 *   leaking ─drainLeak / resolveLeak→ breached | traced
 *   breached ─advance (banks scrap, stacks, wear, migrates after node 5)→ shop
 *   shop ─(buy · sell · refreshShop · moveArtifact)→ leaveShop → ready (next node)
 *   (moveArtifact also works on a node before its first roll; see canReorder)
 *
 * Boss rules that visibly fire are queued as Notices; the app drains them with
 * `takeNotices()` after any call and hands them to the dialogue director.
 */
import { ABILITIES, type AbilityEffect } from './abilities';
import { ARTIFACTS, artifactsStackingOn, EDITIONS } from './artifacts';
import { BOSSES, onNodeStart, onSettled, afterHit, refusalsFor, survivesBreach, type BossDef } from './bosses';
import { comboTags } from './combos';
import { MAX_PATTERN_LEVEL, type PatternPick } from './patterns';
import { DICE, STARTING_DICE, applyScoringValues, faceCap, paysBits } from './dice';
import { BOSS_NODE, DEFAULT_DIFFICULTY, NODES_PER_SERVER, curveFor, difficultyOf, nodeHP } from './difficulty';
import { artifactLife, artifactSlots, dieLife, generateOffers, refreshCost, sellValueOf } from './market';
import { Rng, randomSeed } from './rng';
import {
  CACHE_SCRAP_BONUS, COFFEE_START, ENERGY_DRINK_NODES, INTEREST_PER_SCRAP, MAX_ABILITIES, MAX_DICE, MAX_INTEREST,
  MEMORY_LEAK_RATE, MEMORY_LEAK_SECONDS, MIN_DICE, STICKY_NOTE_SCALE,
} from './rules';
import { runScore } from './score';
import { computeExecute } from './scoring';
import { BOSS_NAMES, CANONICAL_CORPS, bossFor, corpFor, corpOrder } from './world';
import type { Die, ExecuteResult, Notice, Offer, Phase, RefusalReason, RunState } from './types';

/** Moments worth reacting to (boss barks, music, hints). */
export type Moment =
  | 'weak' | 'big' | 'half' | 'critical' | 'lastExecute'
  | 'breach' | 'traced'
  /** REVENANT refused the killing blow and came back at 40%. */
  | 'restored'
  /** Out of executes, but MEMORY LEAK may still finish the job. */
  | 'leaking';

export interface ExecuteOutcome {
  result: ExecuteResult;
  /** HP the hit itself took off (before PROXY WRAITH rebuilds). */
  damage: number;
  outcome: 'continue' | 'breached' | 'traced' | 'leaking';
  moments: Moment[];
  /** MEMORY LEAK started by this hit, if any: feed it time with drainLeak(). */
  leak: { perSecond: number; seconds: number } | null;
  /** HP PROXY WRAITH rebuilt after the hit (0 for none). */
  regen: number;
  /** REVENANT's HP after its restore, or null if it did not restore. */
  restoredTo: number | null;
  /** Artifacts this execute used up (COLD COFFEE): already off the rig. */
  expired: string[];
  /** The pattern that landed the breach levelled up to this. */
  levelUp: { id: string; level: number } | null;
}

export interface Preview {
  /** Bits after the whole pipeline (so bits × mult = total). */
  bits: number;
  /** Just the dice faces that will pay Bits, for a "dice say" readout. */
  diceBits: number;
  mult: number;
  total: number;
  tags: string[];
  /** Dice that will not score, and why: grey them out on the table. */
  refused: { dieId: number; reason: RefusalReason }[];
  /** RANSOMWARE fee this execute would take. */
  fee: number;
  /** The pattern that would pay. */
  pattern: PatternPick | null;
}

export type AbilityRefusal = 'unknown' | 'not-owned' | 'phase' | 'no-charges' | 'contained' | 'bad-target' | 'cancelled';

export type AbilityResult =
  | {
    ok: true;
    id: string;
    message: string;
    /** Dice whose faces were rewritten in place: pop them to the new value. */
    changes: { dieId: number; from: number; to: number }[];
    /** Dice to physically re-throw; their new values are already decided (in state). */
    rethrown: number[] | null;
    /** A die that left the pool for good (PERCUSSIVE MAINTENANCE). */
    removed: Die | null;
    /** OVERDRIVE / SUDO now armed on the coming execute. */
    armed: { mult: number; label: string } | null;
    /** Changes, as deltas. */
    executes: number;
    rerolls: number;
    scrap: number;
    /** Firewall HP change (TURN IT OFF AND ON AGAIN), or null. */
    firewall: { from: number; to: number } | null;
    /** The node started over: executes, rerolls, firewall and first-execute reset. */
    rebooted: boolean;
  }
  | { ok: false; id: string; reason: AbilityRefusal; message: string };

export interface LeakTick {
  /** HP drained this tick. */
  damage: number;
  hp: number;
  secondsLeft: number;
  /** 'restored': REVENANT came back (a notice is queued); 'traced': the leak ran dry with no executes left. */
  outcome: 'continue' | 'breached' | 'traced' | 'restored';
}

export interface AdvanceResult {
  /** Reward + interest banked. */
  scrap: number;
  reward: number;
  interest: number;
  migrated: boolean;
  /** Dice that wore out and left the pool (AA BATTERY). */
  spent: Die[];
  /** Standard dice added because wear took the pool under MIN_DICE. */
  added: Die[];
  /** Artifacts that ran out with this breach (a crashed ENERGY DRINK, on migration): already off the rig. */
  expired: string[];
}

export type BuyRefusal = 'phase' | 'missing' | 'sold' | 'scrap' | 'artifact-slots' | 'dice-full' | 'abilities-full';
export type BuyResult =
  | { ok: true; offer: Offer; price: number; die: Die | null }
  | { ok: false; reason: BuyRefusal; message: string };

export type SellRefusal = 'phase' | 'missing' | 'min-dice';
export type SellResult = { ok: true; value: number } | { ok: false; reason: SellRefusal; message: string };

export interface RunOptions {
  seed?: string;
  difficulty?: string;
  dice?: string[];
  artifacts?: string[];
  abilities?: string[];
  scrap?: number;
  /** v0.3.1 dice patterns (default true); false plays classic v1 scoring. */
  patterns?: boolean;
}

/** What `serialize()` produces: plain JSON, nothing else. */
export interface SavedRun {
  v: 2;
  state: RunState;
  rng: Record<'dice' | 'names' | 'boss' | 'tools', number[]>;
  scripted: number[][];
  nextDieId: number;
  notices: Notice[];
}

export const SAVE_VERSION = 2;

const BUY_MESSAGES: Record<BuyRefusal, string> = {
  phase: 'THE MARKET IS CLOSED', missing: 'NO SUCH OFFER', sold: 'ALREADY SOLD',
  scrap: 'NOT ENOUGH DATA SCRAP', 'artifact-slots': 'ARTIFACT SLOTS FULL: SELL ONE FIRST',
  'dice-full': 'DICE POOL FULL: SELL ONE FIRST', 'abilities-full': 'ABILITY SLOTS FULL: SELL ONE FIRST',
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export class Run {
  readonly state: RunState;
  /** Dice faces, CARTRIDGE rerolls. */
  private rolls: Rng;
  /** Node names. */
  private names: Rng;
  /** ANTIVIRUS's pick: its own stream, so a boss never moves the dice. */
  private bossRng: Rng;
  /** Ability picks that are not dice faces (PERCUSSIVE MAINTENANCE's casualty). */
  private tools: Rng;
  private scripted: number[][] = [];
  private nextDieId = 1;
  private notices: Notice[] = [];

  constructor(opts: RunOptions = {}) {
    const seed = (opts.seed || randomSeed()).toUpperCase();
    const difficulty = opts.difficulty ?? DEFAULT_DIFFICULTY;
    const diff = difficultyOf(difficulty);
    this.rolls = Rng.stream(seed, 'dice');
    this.names = Rng.stream(seed, 'names');
    this.bossRng = Rng.stream(seed, 'boss');
    this.tools = Rng.stream(seed, 'tools');
    this.state = {
      seed, difficulty,
      server: 1, corps: corpOrder(seed), node: 1,
      scrap: opts.scrap ?? diff.startingScrap,
      dice: [],
      artifacts: [...(opts.artifacts ?? [])].filter(id => ARTIFACTS[id]),
      editions: {},
      abilities: [...(opts.abilities ?? [])].filter(id => ABILITIES[id]),
      charges: {},
      stacks: {},
      phase: 'ready',
      enemy: { name: '', hp: 1, max: 1, boss: null },
      executes: 0, maxExecutes: 0,
      rerolls: 0, rerollsSpent: 0,
      firstExecute: true, rolledOnce: false,
      patterns: opts.patterns ?? true, patternLevels: {}, patternsUsed: [],
      overdrive: 1, overdriveLabel: '',
      shop: [], shopRefreshes: 0,
      leak: null,
      stats: { damage: 0, biggest: 0, nodes: 0, scrap: 0 },
    };
    for (const type of opts.dice ?? STARTING_DICE) this.addDie(type);
    this.beginNode();
  }

  get difficulty() { return difficultyOf(this.state.difficulty); }
  get corp() { return corpFor(this.state.server, this.state.corps); }
  /** The protocol guarding this node, or null. */
  get boss(): (BossDef & { id: string }) | null {
    const id = this.state.enemy.boss;
    return id ? { id, ...BOSSES[id] } : null;
  }
  get artifactSlots(): number { return artifactSlots(this.state); }
  get refreshCost(): number { return refreshCost(this.state); }
  /** Leaderboard score as things stand (v1 runScore). */
  score(): number { return runScore(this.state); }

  /** Everything boss rules did since the last call, oldest first. */
  takeNotices(): Notice[] {
    return this.notices.splice(0);
  }

  addDie(type: string): Die {
    const die: Die = { id: this.nextDieId++, type, value: 1, locked: false, scoringValue: 1, wear: 0, quarantined: false };
    this.state.dice.push(die);
    return die;
  }

  /** Queue exact outcomes: each array is consumed by one throw (roll, reroll, rethrow), in throw order. */
  scriptRolls(...throws: number[][]): void {
    this.scripted.push(...throws);
  }

  private has(id: string): boolean {
    return this.state.artifacts.includes(id);
  }

  /** Load the current node (v1 session.js beginNode / createEnemy). Called by leaveShop. */
  beginNode(): void {
    const s = this.state;
    const boss = s.node === BOSS_NODE ? bossFor(s.server, s.seed) : null;
    // Somebody left the password on the monitor. Only works on the way in.
    const shortcut = this.has('stickynote') && s.node === 1 ? STICKY_NOTE_SCALE : 1;
    const max = Math.max(1, Math.round(nodeHP(s.server, s.node, s.difficulty, curveFor(s)) * shortcut));
    s.enemy = { name: boss ? BOSS_NAMES[boss] : this.names.pick(this.corp.nodes), hp: max, max, boss, restored: false };
    // GHOST PROTOCOL adds one, a MECHANICAL KEYBOARD takes one, a crashed ENERGY DRINK takes one
    // (until the server is done and the can is binned). Never below one.
    const drink = s.stacks.energydrink ?? 0;
    const crashed = this.has('energydrink') && drink >= ENERGY_DRINK_NODES;
    s.executes = s.maxExecutes = Math.max(1, this.difficulty.executes
      + (this.has('ghost') ? 1 : 0) - (this.has('keyboard') ? 1 : 0) - (crashed ? 1 : 0));
    s.rerolls = 0;
    s.rerollsSpent = 0;
    s.charges = Object.fromEntries(s.abilities.map(id => [id, ABILITIES[id].charges]));
    s.firstExecute = true;
    s.overdrive = 1;
    s.overdriveLabel = '';
    s.rolledOnce = false;
    s.patternsUsed = [];
    s.shop = [];
    s.leak = null;
    s.phase = 'ready';
    for (const d of s.dice) {
      d.locked = false;
      d.quarantined = false;
      // CHEWED GUM comes loose. Its floor only ever rose before, so after a few nodes it was a 6 for good.
      if (DICE[d.type].sticks) d.value = d.scoringValue = 1;
    }
    this.notices.push(...onNodeStart(s));
  }

  private throwDice(dice: Die[]): void {
    const script = this.scripted.shift();
    dice.forEach((die, i) => {
      const fixed = script?.[i];
      die.value = fixed ?? this.rollOf(die);
    });
    applyScoringValues(this.state.dice);
  }

  /** What a die lands on if thrown now, by its own rule (dice stream). */
  private rollOf(die: Die): number {
    const cap = faceCap(die);
    const def = DICE[die.type];
    return def.roll ? def.roll(die, cap, (a, b) => this.rolls.int(a, b)) : this.rolls.int(1, cap);
  }

  /** The dice came to rest: the boss gets its say (v1 turn.js onDiceSettled). */
  private settle(): void {
    applyScoringValues(this.state.dice);
    this.notices.push(...onSettled(this.state, dice => this.bossRng.pick(dice)));
  }

  /** Throw the whole pool. Returns the ids thrown. */
  roll(): number[] {
    const s = this.state;
    if (s.phase !== 'ready') return [];
    for (const d of s.dice) { d.locked = false; d.quarantined = false; }
    s.rerolls = this.difficulty.rerolls;
    s.rerollsSpent = 0; // RUBBER DUCK counts per execute
    s.overdrive = 1;
    s.overdriveLabel = '';
    s.rolledOnce = true;
    this.throwDice(s.dice);
    s.phase = 'manip';
    this.settle();
    return s.dice.map(d => d.id);
  }

  /** Throw everything unlocked. Returns the ids thrown, or null when not allowed. */
  reroll(): number[] | null {
    const s = this.state;
    if (s.phase !== 'manip' || s.rerolls <= 0) return null;
    const loose = s.dice.filter(d => !d.locked);
    if (!loose.length) return null;
    s.rerolls--;
    s.rerollsSpent++;
    // A reroll clears quarantine; ANTIVIRUS picks a new victim on landing.
    for (const d of s.dice) d.quarantined = false;
    this.throwDice(loose);
    this.settle();
    return loose.map(d => d.id);
  }

  toggleLock(id: number): boolean | null {
    if (this.state.phase !== 'manip') return null;
    const die = this.state.dice.find(d => d.id === id);
    if (!die) return null;
    die.locked = !die.locked;
    return die.locked;
  }

  /** Dice that would not score right now, and why (for greying them out). */
  refusals(): { dieId: number; reason: RefusalReason }[] {
    applyScoringValues(this.state.dice);
    return [...refusalsFor(this.state)].map(([dieId, reason]) => ({ dieId, reason }));
  }

  /** What an execute would deal right now, without committing it. */
  preview(order: readonly number[]): Preview {
    const s = this.state;
    const result = computeExecute(s, order);
    const refused = this.refusals();
    const out = new Set(refused.map(r => r.dieId));
    const eligible = s.dice.filter(d => !out.has(d.id));
    const diceBits = eligible.filter(paysBits).reduce((n, d) => n + d.scoringValue, 0);
    return {
      bits: result.bits, diceBits, mult: result.mult, total: result.total,
      tags: s.patterns ? [] : comboTags(eligible.map(d => d.scoringValue)), refused, fee: result.fee, pattern: result.pattern,
    };
  }

  execute(order: readonly number[]): ExecuteOutcome | null {
    const s = this.state;
    if (s.phase !== 'manip') return null;
    const result = computeExecute(s, order);
    const enemy = s.enemy;
    const before = enemy.hp;
    enemy.hp = Math.max(0, enemy.hp - result.total);
    const damage = before - enemy.hp;
    s.stats.damage += damage;
    s.stats.biggest = Math.max(s.stats.biggest, result.total);
    s.scrap -= result.fee;
    this.notices.push(...result.notices);

    // A boss gets the last word on its own firewall.
    const regen = afterHit(s);
    this.notices.push(...regen);
    const restore = survivesBreach(s, 'execute');
    if (restore) this.notices.push(restore);

    // The coffee goes down whether or not it did anything. The last drop still paid; then the cup goes.
    const expired: string[] = [];
    if (this.has('coffee')) {
      s.stacks.coffee = (s.stacks.coffee ?? 0) + 1;
      if (s.stacks.coffee >= COFFEE_START) { this.uninstall('coffee'); expired.push('coffee'); }
    }
    s.firstExecute = false;
    s.overdrive = 1;
    s.overdriveLabel = '';
    // MEMORY LEAK: a new hit replaces the old leak (v1 startLeak).
    let leak: ExecuteOutcome['leak'] = null;
    if (this.has('memleak') && result.total > 0) {
      s.leak = { perSecond: result.total * MEMORY_LEAK_RATE, secondsLeft: MEMORY_LEAK_SECONDS, carry: 0 };
      leak = { perSecond: s.leak.perSecond, seconds: MEMORY_LEAK_SECONDS };
    }
    s.executes--;
    for (const d of s.dice) d.locked = false;

    const moments: Moment[] = [];
    const share = result.total / enemy.max;
    if (share < 0.05) moments.push('weak');
    if (share >= 0.35) moments.push('big');
    if (before > enemy.max * 0.5 && enemy.hp <= enemy.max * 0.5 && enemy.hp > 0) moments.push('half');
    if (before > enemy.max * 0.2 && enemy.hp <= enemy.max * 0.2 && enemy.hp > 0) moments.push('critical');
    if (restore) moments.push('restored');

    // The firewall remembers this pattern for the rest of the node.
    if (result.pattern) s.patternsUsed.push(result.pattern.id);

    let outcome: ExecuteOutcome['outcome'] = 'continue';
    let levelUp: ExecuteOutcome['levelUp'] = null;
    if (enemy.hp <= 0) {
      outcome = 'breached';
      // The exploit that took the node down matures.
      const p = result.pattern;
      if (p && (s.patternLevels[p.id] ?? 1) < MAX_PATTERN_LEVEL) {
        s.patternLevels[p.id] = (s.patternLevels[p.id] ?? 1) + 1;
        levelUp = { id: p.id, level: s.patternLevels[p.id] };
      }
      s.phase = 'breached';
      s.leak = null;
      moments.push('breach');
    } else if (s.executes <= 0) {
      if (s.leak) {
        outcome = 'leaking';
        s.phase = 'leaking';
        moments.push('leaking');
      } else {
        outcome = 'traced';
        s.phase = 'traced';
        moments.push('traced');
      }
    } else {
      s.phase = 'ready';
      if (s.executes === 1) moments.push('lastExecute');
    }
    return {
      result, damage, outcome, moments, leak,
      regen: regen[0]?.amount ?? 0,
      restoredTo: restore ? enemy.hp : null,
      expired,
      levelUp,
    };
  }

  // ---- Abilities --------------------------------------------------------------

  /** Whether an ability must be pointed at a die. */
  abilityTarget(id: string): 'none' | 'die' {
    return ABILITIES[id]?.target ?? 'none';
  }

  /**
   * Fire an ability (v1 turn.js useAbility). A cancelled one costs no charge.
   * Anything it re-throws is decided here; the app animates `rethrown`.
   */
  useAbility(id: string, targetDieId?: number): AbilityResult {
    const s = this.state;
    const def = ABILITIES[id];
    const fail = (reason: AbilityRefusal, message: string): AbilityResult => ({ ok: false, id, reason, message });
    if (!def) return fail('unknown', 'NO SUCH ABILITY');
    if (!s.abilities.includes(id)) return fail('not-owned', 'NOT INSTALLED');
    if (s.phase !== 'manip') return fail('phase', 'ROLL FIRST, THEN USE ABILITIES');
    if (!((s.charges[id] ?? 0) > 0)) {
      if (s.enemy.boss === 'sandbox') {
        this.notices.push({ kind: 'rule', boss: 'sandbox', rule: 'contain', at: 'ability', fired: true, detail: `sandbox refused ${def.name}` });
        return fail('contained', 'CONTAINED BY THE SANDBOX');
      }
      return fail('no-charges', 'NO CHARGES LEFT THIS NODE');
    }
    const target = targetDieId === undefined ? null : s.dice.find(d => d.id === targetDieId) ?? null;
    if (def.target === 'die' && !target) return fail('bad-target', 'PICK A DIE');

    const before = { executes: s.executes, rerolls: s.rerolls, scrap: s.scrap, hp: s.enemy.hp };
    const effect: AbilityEffect | string = def.use({
      run: s, target,
      int: (a, b) => this.tools.int(a, b),
      rollOf: die => this.rollOf(die),
    });
    if (typeof effect === 'string') return fail('cancelled', effect);

    let rethrown: number[] | null = null;
    let removed: Die | null = null;
    if (effect.breakAndRethrow) {
      // PERCUSSIVE MAINTENANCE: one falls off, the rest go flying, locks and all.
      removed = effect.breakAndRethrow;
      s.dice.splice(s.dice.indexOf(removed), 1);
      for (const d of s.dice) { d.locked = false; d.quarantined = false; }
      this.throwDice(s.dice);
      this.settle();
      rethrown = s.dice.map(d => d.id);
    }
    if (effect.reboot) {
      // The node genuinely starts over, minus the dice on the table.
      s.enemy.hp = s.enemy.max;
      s.executes = s.maxExecutes;
      s.rerolls = this.difficulty.rerolls;
      s.firstExecute = true;
    }
    s.charges[id]--;
    applyScoringValues(s.dice);
    return {
      ok: true, id, message: effect.message,
      changes: effect.changes ?? [],
      rethrown, removed,
      armed: s.overdrive > 1 && (id === 'overdrive' || id === 'sudo') ? { mult: s.overdrive, label: s.overdriveLabel } : null,
      executes: s.executes - before.executes,
      rerolls: s.rerolls - before.rerolls,
      scrap: s.scrap - before.scrap,
      firewall: s.enemy.hp !== before.hp ? { from: before.hp, to: s.enemy.hp } : null,
      rebooted: !!effect.reboot,
    };
  }

  // ---- MEMORY LEAK --------------------------------------------------------------

  /**
   * Feed the leak `seconds` of real time (v1 memory-leak.js tickMemoryLeak).
   * The engine has no clock, so the app calls this from its frame loop while
   * nothing is animating: only in 'ready', 'manip' and 'leaking', which is
   * v1's "may only land the killing blow while idle" rule. Returns null when
   * there is nothing to drain.
   */
  drainLeak(seconds: number): LeakTick | null {
    const s = this.state;
    const leak = s.leak;
    if (!leak || !(['ready', 'manip', 'leaking'] as Phase[]).includes(s.phase)) return null;
    const step = Math.min(Math.max(0, seconds), leak.secondsLeft);
    leak.secondsLeft -= step;
    leak.carry += leak.perSecond * step;
    const whole = Math.floor(leak.carry);
    leak.carry -= whole;
    const damage = Math.min(whole, s.enemy.hp);
    s.enemy.hp -= damage;
    s.stats.damage += damage;

    let outcome: LeakTick['outcome'] = 'continue';
    if (s.enemy.hp <= 0) {
      // v1 let a leak kill straight past REVENANT; v2 asks it, like any killing blow.
      const restore = survivesBreach(s, 'leak');
      if (restore) {
        this.notices.push(restore);
        outcome = 'restored';
      } else {
        s.phase = 'breached';
        s.leak = null;
        return { damage, hp: 0, secondsLeft: 0, outcome: 'breached' };
      }
    }
    if (leak.secondsLeft <= 0) {
      s.leak = null;
      if (s.phase === 'leaking') {
        s.phase = 'traced';
        outcome = 'traced';
      }
    }
    return { damage, hp: s.enemy.hp, secondsLeft: leak.secondsLeft, outcome };
  }

  /** Run the leak to its end at once (headless play, or a skip button). */
  resolveLeak(): LeakTick | null {
    let last: LeakTick | null = null;
    let damage = 0;
    let restored = false;
    // Small steps, so a REVENANT that restores mid-leak keeps draining as it would live.
    for (let i = 0; i < 1000 && this.state.leak; i++) {
      const tick = this.drainLeak(0.1);
      if (!tick) break;
      damage += tick.damage;
      restored ||= tick.outcome === 'restored';
      last = tick;
    }
    if (!last) return null;
    return { ...last, damage, outcome: last.outcome === 'continue' && restored ? 'restored' : last.outcome };
  }

  // ---- Between nodes ------------------------------------------------------------

  /** Scrap for the breach just made, before it is paid (v1 session.js breachReward). */
  breachReward(): { reward: number; interest: number } {
    const s = this.state;
    const wasBoss = !!s.enemy.boss;
    // Deeper nodes pay more, bosses a bounty, every unused execute 2.
    const base = 4 + s.node + (wasBoss ? 10 : 0) + s.executes * 2;
    let reward = Math.round(base * (1 + 0.5 * (s.server - 1)));
    if (this.has('cache')) reward = Math.round(reward * CACHE_SCRAP_BONUS);
    const interest = Math.min(MAX_INTEREST, Math.floor(s.scrap / INTEREST_PER_SCRAP));
    return { reward, interest };
  }

  private advanceStacks(event: 'breach' | 'migration'): void {
    for (const id of artifactsStackingOn(event)) {
      if (!this.has(id)) continue;
      this.state.stacks[id] = (this.state.stacks[id] ?? 0) + 1;
    }
  }

  /** An artifact leaves the rig (sold, or used up), and its stack and edition go with it. */
  private uninstall(id: string): void {
    const s = this.state;
    s.artifacts = s.artifacts.filter(a => a !== id);
    delete s.stacks[id]; // a re-bought artifact starts counting again
    delete s.editions[id];
  }

  /**
   * AA BATTERY wear: each battery loses a face per node and leaves the pool at
   * zero. (v1 counted wear once for the run, so a new battery could be sold to
   * you half flat.)
   */
  private wearDown(): { spent: Die[]; added: Die[] } {
    const s = this.state;
    for (const d of s.dice) if (DICE[d.type].wearsOut) d.wear++;
    const spent = s.dice.filter(d => faceCap(d) <= 0);
    s.dice = s.dice.filter(d => faceCap(d) > 0);
    // v1 could wear a pool under the floor; v2 tops it back up with standard dice.
    const added: Die[] = [];
    while (s.dice.length < MIN_DICE) added.push(this.addDie('d6'));
    return { spent, added };
  }

  /**
   * Bank the breach and open the market: stacks grow, batteries wear, and
   * after node 5 the run migrates to the next server (v1 breachNode,
   * migrateServer, openShop). Call leaveShop() to load the next node.
   */
  advance(): AdvanceResult {
    const s = this.state;
    if (s.phase !== 'breached') return { scrap: 0, reward: 0, interest: 0, migrated: false, spent: [], added: [], expired: [] };
    const { reward, interest } = this.breachReward();
    s.scrap += reward + interest;
    s.stats.scrap += reward + interest;
    s.stats.nodes++;
    this.advanceStacks('breach');
    const { spent, added } = this.wearDown();
    let migrated = false;
    const expired: string[] = [];
    if (s.node >= NODES_PER_SERVER) {
      s.server++;
      s.node = 1;
      migrated = true;
      this.advanceStacks('migration');
      // ENERGY DRINK's crash lasts the rest of its server; then the empty can is binned.
      if (this.has('energydrink') && (s.stacks.energydrink ?? 0) >= ENERGY_DRINK_NODES) {
        this.uninstall('energydrink');
        expired.push('energydrink');
      }
    } else {
      s.node++;
    }
    for (const d of s.dice) { d.locked = false; d.quarantined = false; }
    s.leak = null;
    s.phase = 'shop';
    s.shopRefreshes = 0;
    s.shop = generateOffers(s);
    return { scrap: reward + interest, reward, interest, migrated, spent, added, expired };
  }

  /** Why `buy(index)` would be refused, or null if it would go through. */
  buyCheck(index: number): BuyRefusal | null {
    const s = this.state;
    if (s.phase !== 'shop') return 'phase';
    const offer = s.shop[index];
    if (!offer) return 'missing';
    if (offer.sold) return 'sold';
    if (s.scrap < offer.price) return 'scrap';
    // NEGATIVE brings its own slot, so it is never the thing that will not fit.
    if (offer.kind === 'artifact' && !EDITIONS[offer.edition ?? '']?.slots && s.artifacts.length >= this.artifactSlots) return 'artifact-slots';
    if (offer.kind === 'die' && s.dice.length >= MAX_DICE) return 'dice-full';
    if (offer.kind === 'ability' && s.abilities.length >= MAX_ABILITIES) return 'abilities-full';
    return null;
  }

  buy(index: number): BuyResult {
    const refusal = this.buyCheck(index);
    if (refusal) return { ok: false, reason: refusal, message: BUY_MESSAGES[refusal] };
    const s = this.state;
    const offer = s.shop[index];
    let die: Die | null = null;
    if (offer.kind === 'artifact') {
      s.artifacts.push(offer.id);
      if (offer.edition) s.editions[offer.id] = offer.edition;
      if (ARTIFACTS[offer.id].countsFromPurchase) s.stacks[offer.id] = 0;
    } else if (offer.kind === 'die') {
      die = this.addDie(offer.id);
    } else {
      s.abilities.push(offer.id);
    }
    s.scrap -= offer.price;
    offer.sold = true;
    return { ok: true, offer, price: offer.price, die };
  }

  private sellRefusal(reason: SellRefusal): SellResult {
    const message = { phase: 'THE MARKET IS CLOSED', missing: 'NOTHING TO SELL', 'min-dice': `THE POOL NEEDS ${MIN_DICE} DICE` }[reason];
    return { ok: false, reason, message };
  }

  /** Sell a die from the pool for half its price here (a worn battery for what is left of that). */
  sellDie(dieId: number): SellResult {
    const s = this.state;
    if (s.phase !== 'shop') return this.sellRefusal('phase');
    const i = s.dice.findIndex(d => d.id === dieId);
    if (i < 0) return this.sellRefusal('missing');
    if (s.dice.length <= MIN_DICE) return this.sellRefusal('min-dice');
    const value = sellValueOf(s, 'die', s.dice[i].type, null, dieLife(s.dice[i]));
    s.dice.splice(i, 1);
    s.scrap += value;
    return { ok: true, value };
  }

  /** Sell an installed artifact (one that is running out, for what is left of its price). */
  sellArtifact(id: string): SellResult {
    const s = this.state;
    if (s.phase !== 'shop') return this.sellRefusal('phase');
    if (!this.has(id)) return this.sellRefusal('missing');
    const value = sellValueOf(s, 'artifact', id, s.editions[id] ?? null, artifactLife(s, id));
    this.uninstall(id);
    s.scrap += value;
    return { ok: true, value };
  }

  sellAbility(id: string): SellResult {
    const s = this.state;
    if (s.phase !== 'shop') return this.sellRefusal('phase');
    const i = s.abilities.indexOf(id);
    if (i < 0) return this.sellRefusal('missing');
    const value = sellValueOf(s, 'ability', id);
    s.abilities.splice(i, 1);
    delete s.charges[id];
    s.scrap += value;
    return { ok: true, value };
  }

  /** Pay to re-roll the offers; each refresh this visit costs one more. */
  refreshShop(): boolean {
    const s = this.state;
    const cost = this.refreshCost;
    if (s.phase !== 'shop' || s.scrap < cost) return false;
    s.scrap -= cost;
    s.shopRefreshes++;
    s.shop = generateOffers(s);
    return true;
  }

  /**
   * Move the artifact in slot `from` to slot `to`. Order is worth real damage,
   * so it is the player's to arrange at any time (the preview re-runs on it).
   */
  /**
   * The artifact row can be rearranged in the market, or on a node before its
   * first roll. Once the dice are out it is locked in until the next node: you
   * commit to an order before you see what you are working with.
   */
  get canReorder(): boolean {
    const s = this.state;
    return s.phase === 'shop' || (s.phase === 'ready' && !s.rolledOnce);
  }

  moveArtifact(from: number, to: number): boolean {
    if (!this.canReorder) return false;
    const a = this.state.artifacts;
    if (from < 0 || from >= a.length || to < 0 || to >= a.length || from === to) return false;
    const [id] = a.splice(from, 1);
    a.splice(to, 0, id);
    return true;
  }

  /** Put the row in this order; ids it does not mention keep their place after it (v1 reorderArtifacts). */
  reorderArtifacts(order: readonly string[]): void {
    const s = this.state;
    const moved = order.filter((id, i) => s.artifacts.includes(id) && order.indexOf(id) === i);
    s.artifacts = [...moved, ...s.artifacts.filter(id => !moved.includes(id))];
  }

  /** Leave the market and load the next node. */
  leaveShop(): boolean {
    if (this.state.phase !== 'shop') return false;
    this.beginNode();
    return true;
  }

  // ---- Save / restore -----------------------------------------------------------

  /** Everything needed to resume exactly, RNG positions included. JSON-safe. */
  serialize(): SavedRun {
    return clone({
      v: SAVE_VERSION,
      state: this.state,
      rng: { dice: this.rolls.snapshot(), names: this.names.snapshot(), boss: this.bossRng.snapshot(), tools: this.tools.snapshot() },
      scripted: this.scripted,
      nextDieId: this.nextDieId,
      notices: this.notices,
    });
  }

  /**
   * Resume a run from `serialize()`. Ids the catalogs no longer know are
   * dropped, like v1, so a save from an older build loads instead of breaking.
   * Throws on anything that is not a v2 save.
   */
  static restore(saved: SavedRun): Run {
    if (!saved || saved.v !== SAVE_VERSION || !saved.state || !Array.isArray(saved.state.dice)) {
      throw new Error('not a v2 run save');
    }
    const st = clone(saved.state);
    const run = new Run({ seed: st.seed, difficulty: st.difficulty, dice: [] });
    st.dice = st.dice.filter(d => DICE[d.type]);
    st.artifacts = st.artifacts.filter(id => ARTIFACTS[id]);
    st.abilities = (st.abilities ?? []).filter(id => ABILITIES[id]);
    st.editions = Object.fromEntries(Object.entries(st.editions ?? {}).filter(([id, ed]) => st.artifacts.includes(id) && EDITIONS[ed]));
    // Saves from before v0.3.1 keep the classic scoring they were playing.
    if (typeof st.patterns !== 'boolean') st.patterns = false;
    st.patternLevels = st.patternLevels ?? {};
    st.patternsUsed = st.patternsUsed ?? [];
    // Saves from before the shuffle keep the catalog order they were playing.
    if (!Array.isArray(st.corps) || !st.corps.length) st.corps = [...CANONICAL_CORPS];
    st.shop = (st.shop ?? []).filter(o => !!(o.kind === 'artifact' ? ARTIFACTS : o.kind === 'die' ? DICE : ABILITIES)[o.id]);
    Object.assign(run.state, st);
    run.rolls.restore(saved.rng.dice);
    run.names.restore(saved.rng.names);
    run.bossRng.restore(saved.rng.boss);
    run.tools.restore(saved.rng.tools);
    run.scripted = clone(saved.scripted ?? []);
    run.nextDieId = Math.max(saved.nextDieId ?? 1, ...st.dice.map(d => d.id + 1));
    run.notices = clone(saved.notices ?? []);
    while (run.state.dice.length < MIN_DICE) run.addDie('d6');
    // Older saves kept an empty ENERGY DRINK on the rig (stack -1), doing nothing: bin it.
    if ((run.state.stacks.energydrink ?? 0) < 0) run.uninstall('energydrink');
    return run;
  }
}
