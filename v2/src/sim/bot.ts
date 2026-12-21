/**
 * The balance bot: plays whole runs through the real engine the way a decent
 * player would, so the curve can be measured instead of guessed
 * (tools/balance.ts runs it over many seeds).
 *
 * Dice: at every decision it weighs a handful of targets (each N of a kind,
 * a full house, each straight window, keep the high dice, stop here) by
 * rolling each one out a few times through the real scoring (artifacts,
 * patterns, signatures, boss rules included), and scores an outcome as damage
 * capped at what the firewall has left: overkill is worth nothing, a kill is
 * worth everything. It follows the best target, or executes.
 *
 * Shop: buys the strongest affordable artifact while a bay is free (swapping
 * out a much weaker one when the dock is full), a non-standard die when the
 * pool has room, refreshes once when it has scrap to burn, and orders the
 * rig +Mult first, ×Mult last. It never uses abilities, so it plays a little
 * below a good human: read its numbers as a floor.
 *
 * Pure engine code, no DOM, no Node: tests and tools can both run it.
 */
import { ARTIFACTS } from '../engine/artifacts';
import { faceCap } from '../engine/dice';
import { Run, type RunOptions } from '../engine/run';
import { Rng } from '../engine/rng';
import { MIN_DICE } from '../engine/rules';
import { computeExecute } from '../engine/scoring';
import type { Die, RunState } from '../engine/types';

export interface BotOptions {
  /** Rollouts per target per decision. */
  samples?: number;
  /** Stop once the run reaches this server (it counts as alive). */
  maxServer?: number;
  /** Safety valve against a stuck loop. */
  maxSteps?: number;
}

export interface NodeRecord {
  server: number;
  node: number;
  boss: string | null;
  hp: number;
  /** Executes spent on it. */
  executes: number;
  maxExecutes: number;
  breached: boolean;
  /** Biggest single hit as a share of the firewall. */
  bestShare: number;
}

export interface RunRecord {
  seed: string;
  difficulty: string;
  patterns: boolean;
  nodes: NodeRecord[];
  /** Where it ended: traced at, or alive at (maxServer reached). */
  end: { server: number; node: number; traced: boolean };
  artifacts: string[];
  dice: string[];
  patternLevels: Record<string, number>;
  /** Executes landed with each pattern ('none' when no pattern paid). */
  patternHits: Record<string, number>;
  steps: number;
}

type Target = (values: number[], dice: Die[]) => boolean[];

const countBy = (vals: number[]) => {
  const m = new Map<number, number>();
  for (const v of vals) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
};

/** Targets for the dice on the table right now. Each maps current values to a keep mask. */
function targetsFor(values: number[], dice: Die[]): Target[] {
  const out: Target[] = [];
  const distinct = [...new Set(values)];
  // N of a kind, on each value showing (re-read after every throw: chase that value).
  for (const v of distinct) out.push(vals => vals.map(x => x === v));
  // Full house / two pair: the top two groups.
  out.push(vals => {
    const c = countBy(vals);
    const a = c[0]?.[0], b = c[1]?.[0];
    let na = 0, nb = 0;
    return vals.map(x => (x === a && na++ < 3) || (x === b && nb++ < 2));
  });
  // Straights: one die of each value in a window.
  const cap = Math.max(6, ...dice.map(d => faceCap(d)));
  for (const L of [4, 5]) {
    for (let lo = 1; lo + L - 1 <= Math.min(cap, 12); lo++) {
      if (!distinct.some(v => v >= lo && v < lo + L)) continue;
      out.push(vals => {
        const seen = new Set<number>();
        return vals.map(x => (x >= lo && x < lo + L && !seen.has(x) ? (seen.add(x), true) : false));
      });
    }
  }
  // Keep the high ones.
  for (const t of [4, 5]) out.push((vals, ds) => vals.map((x, i) => x >= Math.ceil(t * faceCap(ds[i]) / 6)));
  return out;
}

export class Bot {
  private rng: Rng;
  private samples: number;

  constructor(seed: string, opts: BotOptions = {}) {
    this.rng = new Rng(`bot:${seed}`);
    this.samples = opts.samples ?? 10;
  }

  /** Damage this exact set of values would deal now, capped at the firewall left (plus a hair for size). */
  private utility(s: RunState, values: number[]): number {
    const dice = s.dice.map((d, i) => ({ ...d, value: values[i], scoringValue: values[i] }));
    const total = computeExecute({ ...s, dice }, dice.map(d => d.id)).total;
    return Math.min(total, s.enemy.hp) + total * 1e-6;
  }

  private throwLoose(values: number[], keep: boolean[], dice: Die[]): number[] {
    return values.map((v, i) => (keep[i] ? v : this.rng.int(1, Math.max(1, faceCap(dice[i])))));
  }

  /** Decide: a keep mask to reroll with, or null to execute now. */
  decide(s: RunState): boolean[] | null {
    const dice = s.dice;
    const values = dice.map(d => d.value);
    const now = this.utility(s, values);
    if (s.rerolls <= 0 || now >= s.enemy.hp) return null;
    let best: { keep: boolean[]; score: number } | null = null;
    for (const target of targetsFor(values, dice)) {
      const keep = target(values, dice);
      if (keep.every(Boolean)) continue;
      let sum = 0;
      for (let k = 0; k < this.samples; k++) {
        let v = this.throwLoose(values, keep, dice);
        let u = this.utility(s, v);
        // A second reroll, following the same target, unless that already did it.
        if (s.rerolls >= 2 && u < s.enemy.hp) {
          const k2 = target(v, dice);
          if (!k2.every(Boolean)) {
            v = this.throwLoose(v, k2, dice);
            u = Math.max(u * 0.85, this.utility(s, v));
          }
        }
        sum += u;
      }
      const score = sum / this.samples;
      if (!best || score > best.score) best = { keep, score };
    }
    return best && best.score > now * 1.02 ? best.keep : null;
  }

  /** Market: buy, swap, refresh, order. Leaves the shop. */
  shop(run: Run): void {
    const s = run.state;
    const artValue = (id: string) => (ARTIFACTS[id]?.cost ?? 0) + (ARTIFACTS[id]?.tier ?? 1) * 4;
    for (let pass = 0; pass < 2; pass++) {
      let bought = false;
      const offers = s.shop.map((o, i) => ({ o, i })).filter(x => !x.o.sold);
      // Artifacts, strongest first.
      for (const { o, i } of offers.filter(x => x.o.kind === 'artifact').sort((a, b) => artValue(b.o.id) - artValue(a.o.id))) {
        if (o.id === 'floppy' && s.server > 1) continue; // its Bits cap only bites later
        if (run.buyCheck(i) === 'artifact-slots') {
          const weakest = [...s.artifacts].sort((a, b) => artValue(a) - artValue(b))[0];
          if (weakest && artValue(o.id) > artValue(weakest) * 1.6) run.sellArtifact(weakest);
        }
        if (run.buyCheck(i) === null && run.buy(i).ok) bought = true;
      }
      // Dice: anything but a plain d6, while the pool has room and scrap stays for artifacts.
      for (const { o, i } of offers.filter(x => x.o.kind === 'die')) {
        if (o.id === 'd6' || s.dice.length >= 7 || o.price > s.scrap * 0.6) continue;
        if (run.buyCheck(i) === null && run.buy(i).ok) bought = true;
      }
      if (!bought && pass === 0 && s.scrap >= run.refreshCost + 12) run.refreshShop();
      else break;
    }
    // +Mult and Bits first, ×Mult last.
    const order = [...s.artifacts].sort((a, b) => Number(!!ARTIFACTS[a]?.multiplier) - Number(!!ARTIFACTS[b]?.multiplier));
    run.reorderArtifacts(order);
    if (s.dice.length < MIN_DICE) return;
    run.leaveShop();
  }
}

/** Play one whole run with the bot. */
export function playRun(opts: RunOptions & { seed: string }, bot: BotOptions = {}): RunRecord {
  const run = new Run(opts);
  const b = new Bot(opts.seed, bot);
  const maxServer = bot.maxServer ?? 4;
  const maxSteps = bot.maxSteps ?? 20000;
  const nodes: NodeRecord[] = [];
  let steps = 0;
  const patternHits: Record<string, number> = {};
  const open = (): NodeRecord => {
    const s = run.state;
    const rec = { server: s.server, node: s.node, boss: s.enemy.boss, hp: s.enemy.max, executes: 0, maxExecutes: s.maxExecutes, breached: false, bestShare: 0 };
    nodes.push(rec);
    return rec;
  };
  let cur = open();
  while (run.state.phase !== 'traced' && run.state.server < maxServer && steps++ < maxSteps) {
    const s = run.state;
    switch (s.phase) {
      case 'ready':
        if (cur.server !== s.server || cur.node !== s.node) cur = open();
        run.roll();
        break;
      case 'manip': {
        const keep = b.decide(s);
        if (keep) {
          s.dice.forEach((d, i) => { if (d.locked !== keep[i]) run.toggleLock(d.id); });
          if (run.reroll()) break;
        }
        const max = s.enemy.max;
        const out = run.execute(s.dice.map(d => d.id));
        if (out) {
          const pid = out.result.pattern?.id ?? 'none';
          patternHits[pid] = (patternHits[pid] ?? 0) + 1;
          cur.executes++;
          cur.bestShare = Math.max(cur.bestShare, out.result.total / max);
          if (out.outcome === 'breached') cur.breached = true;
        }
        break;
      }
      case 'leaking': {
        run.resolveLeak();
        if (run.state.phase === 'breached') cur.breached = true;
        break;
      }
      case 'breached':
        run.advance();
        break;
      case 'shop':
        b.shop(run);
        if (run.state.phase === 'shop') run.leaveShop();
        break;
      default:
        steps = maxSteps;
    }
  }
  const s = run.state;
  return {
    seed: opts.seed, difficulty: s.difficulty, patterns: s.patterns, nodes,
    end: { server: s.server, node: s.node, traced: s.phase === 'traced' },
    artifacts: [...s.artifacts], dice: s.dice.map(d => d.type), patternLevels: { ...s.patternLevels }, patternHits, steps,
  };
}
