/**
 * A bot plays whole runs: rolls, locks, rerolls, fires abilities, executes,
 * shops, reorders, and saves/restores along the way. It proves the phase flow
 * never gets stuck (every step changes the state, every run ends), that the
 * rig never breaks its capacity rules, and that a save at any point resumes
 * the exact same run.
 */
import { describe, expect, it } from 'vitest';
import { Run, type RunOptions } from '../src/engine/run';
import { Rng } from '../src/engine/rng';
import { faceCap } from '../src/engine/dice';
import { BOSS_NODE } from '../src/engine/difficulty';
import { MAX_ABILITIES, MAX_DICE, MIN_DICE } from '../src/engine/rules';
import { BOSS_IDS, bossFor } from '../src/engine/world';
import type { Phase } from '../src/engine/types';

const MAX_STEPS = 3000;
/** Servers the bot plays past where it started, to keep the suite fast. */
const SERVERS = 3;

function checkInvariants(run: Run): void {
  const s = run.state;
  expect(s.dice.length).toBeGreaterThanOrEqual(MIN_DICE);
  expect(s.dice.length).toBeLessThanOrEqual(MAX_DICE);
  expect(new Set(s.dice.map(d => d.id)).size).toBe(s.dice.length);
  expect(s.artifacts.length).toBeLessThanOrEqual(run.artifactSlots);
  expect(new Set(s.artifacts).size).toBe(s.artifacts.length);
  expect(s.abilities.length).toBeLessThanOrEqual(MAX_ABILITIES);
  expect(s.scrap).toBeGreaterThanOrEqual(0);
  expect(s.enemy.hp).toBeGreaterThanOrEqual(0);
  expect(s.enemy.hp).toBeLessThanOrEqual(s.enemy.max);
  expect(s.executes).toBeGreaterThanOrEqual(0);
  if (s.phase === 'manip') {
    for (const d of s.dice) {
      expect(d.value).toBeGreaterThanOrEqual(1);
      expect(d.value).toBeLessThanOrEqual(faceCap(d));
    }
  }
}

interface BotResult { run: Run; steps: number; phases: Set<Phase>; rules: Set<string>; trace: string[] }

/**
 * Play until traced, past LAST_SERVER, or MAX_STEPS (which counts as stuck).
 * `saveEvery` round-trips the run through JSON every that many steps.
 */
function playBot(opts: RunOptions, saveEvery = 0, setup?: (run: Run) => void): BotResult {
  let run = new Run(opts);
  setup?.(run);
  const pick = new Rng(`bot:${opts.seed}`);
  const phases = new Set<Phase>();
  const rules = new Set<string>();
  const trace: string[] = [];
  let steps = 0;
  const lastServer = run.state.server + SERVERS - 1;

  while (run.state.phase !== 'traced' && run.state.server <= lastServer && steps < MAX_STEPS) {
    steps++;
    const s = run.state;
    phases.add(s.phase);
    checkInvariants(run);
    const before = JSON.stringify(s);

    switch (s.phase) {
      case 'ready':
        expect(run.roll().length).toBe(s.dice.length);
        break;
      case 'manip': {
        const owned = s.abilities.filter(id => (s.charges[id] ?? 0) > 0);
        if (owned.length && pick.next() < 0.35) {
          // A cancelled ability changes nothing and costs nothing: carry on.
          if (run.useAbility(pick.pick(owned)).ok) break;
        }
        // Keep the high ones, throw the rest while rerolls last.
        const loose = s.dice.filter(d => !d.locked && d.value >= 4);
        if (loose.length && pick.next() < 0.8) { run.toggleLock(loose[0].id); break; }
        if (s.rerolls > 0 && s.dice.some(d => !d.locked && d.value < 4) && pick.next() < 0.75) {
          expect(run.reroll()).not.toBeNull();
          break;
        }
        const order = pick.shuffle(s.dice.map(d => d.id));
        const preview = run.preview(order);
        const out = run.execute(order)!;
        expect(out).not.toBeNull();
        // The preview is the payout, minus nothing.
        expect(out.result.total).toBe(preview.total);
        break;
      }
      case 'leaking':
        expect(run.resolveLeak()).not.toBeNull();
        break;
      case 'breached':
        expect(run.advance().scrap).toBeGreaterThan(0);
        break;
      case 'shop': {
        for (let i = 0; i < s.shop.length; i++) if (run.buyCheck(i) === null && pick.next() < 0.7) expect(run.buy(i).ok).toBe(true);
        if (s.artifacts.length >= run.artifactSlots && pick.next() < 0.3) run.sellArtifact(s.artifacts[0]);
        if (s.dice.length > MIN_DICE && pick.next() < 0.1) run.sellDie(s.dice[0].id);
        if (s.artifacts.length > 1) run.moveArtifact(pick.int(0, s.artifacts.length - 1), pick.int(0, s.artifacts.length - 1));
        if (s.scrap >= run.refreshCost + 10 && pick.next() < 0.3) { expect(run.refreshShop()).toBe(true); break; }
        expect(run.leaveShop()).toBe(true);
        break;
      }
      default:
        throw new Error(`unexpected phase ${s.phase}`);
    }

    for (const n of run.takeNotices()) {
      expect(n.kind).toBe('rule');
      expect(BOSS_IDS).toContain(n.boss as (typeof BOSS_IDS)[number]);
      rules.add(`${n.boss}:${n.rule}`);
    }
    // Never stuck: every step moved something.
    expect(JSON.stringify(run.state)).not.toBe(before);
    trace.push(`${s.server}.${s.node}:${run.state.phase}:${run.state.enemy.hp}:${run.state.scrap}`);
    if (saveEvery && steps % saveEvery === 0) run = Run.restore(JSON.parse(JSON.stringify(run.serialize())));
  }
  return { run, steps, phases, rules, trace };
}

/** A run that starts at node 5 of the server `boss` guards. */
const atBoss = (boss: string) => (run: Run) => {
  // Run upper-cases its seed, so ask with the one it actually uses.
  run.state.server = BOSS_IDS.map((_, i) => i + 1).find(s => bossFor(s, run.state.seed) === boss)!;
  run.state.node = BOSS_NODE;
  run.beginNode();
  // Keep the fight winnable for the bot, so the migration path is exercised too.
  run.state.enemy.hp = run.state.enemy.max = 60;
};

describe('simulated runs', () => {
  it.each([
    ['A1', 'script-kiddie'], ['B2', 'pen-tester'], ['C3', 'black-hat'], ['D4', 'nation-state'],
  ])('seed %s on %s plays to the end without getting stuck', (seed, difficulty) => {
    const { run, steps, phases } = playBot({ seed, difficulty });
    expect(steps).toBeLessThan(MAX_STEPS);
    expect(run.state.phase === 'traced' || run.state.server > SERVERS).toBe(true);
    expect(phases.has('manip')).toBe(true);
    expect(run.score()).toBeGreaterThanOrEqual(0);
  });

  it('a loaded rig exercises leaks, retriggers and the junk abilities', () => {
    const { steps, phases } = playBot({
      seed: 'RIG', difficulty: 'script-kiddie', scrap: 60,
      artifacts: ['memleak', 'recursive', 'coffee', 'cache'],
      abilities: ['percussive', 'reboot', 'cartridge'],
      dice: ['d6', 'd6', 'battery', 'gum', 'mirror', 'chrono'],
    });
    expect(steps).toBeLessThan(MAX_STEPS);
    expect(phases.has('shop')).toBe(true);
  });

  it.each(BOSS_IDS.map(b => [b]))('the bot can fight %s to a finish', boss => {
    const seed = `BOT-${boss}`;
    const { run, steps, rules } = playBot(
      // Classic scoring: with pattern Mult the bot can one-shot a boss before its rule ever fires.
      { seed, difficulty: 'script-kiddie', abilities: ['ddos', 'bitshift'], scrap: 9, patterns: false },
      0, atBoss(boss),
    );
    expect(steps).toBeLessThan(MAX_STEPS);
    expect([...rules].some(r => r.startsWith(`${boss}:`))).toBe(true);
    expect(run.state.stats.nodes + (run.state.phase === 'traced' ? 1 : 0)).toBeGreaterThan(0);
  });

  it('saving and restoring every few steps changes nothing', () => {
    const opts: RunOptions = { seed: 'ROUNDTRIP', difficulty: 'script-kiddie', artifacts: ['memleak'], abilities: ['percussive', 'cartridge'] };
    const straight = playBot(opts);
    const saved = playBot(opts, 3);
    expect(saved.trace).toEqual(straight.trace);
    expect(saved.run.serialize()).toEqual(straight.run.serialize());
  });

  it('the same seed plays the same run', () => {
    expect(playBot({ seed: 'TWIN' }).trace).toEqual(playBot({ seed: 'TWIN' }).trace);
  });
});
