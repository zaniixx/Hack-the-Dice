import { describe, expect, it } from 'vitest';
import { Run } from '../src/engine/run';
import { computeExecute } from '../src/engine/scoring';
import { Rng } from '../src/engine/rng';
import { countPairs, longestStraight } from '../src/engine/combos';
import { baseNodeHP, nodeHP } from '../src/engine/difficulty';
import { bossFor, BOSS_IDS } from '../src/engine/world';

/**
 * These suites pin v1's numbers, so they play the classic ruleset: no dice
 * patterns (v0.3.1 adds those; tests/patterns.test.ts covers them).
 */
class ClassicRun extends Run {
  constructor(opts: ConstructorParameters<typeof Run>[0] = {}) { super({ patterns: false, ...opts }); }
}

const ids = (run: Run) => run.state.dice.map(d => d.id);

describe('rng', () => {
  it('replays a seed exactly', () => {
    const a = new Rng('ABC123');
    const b = new Rng('ABC123');
    for (let i = 0; i < 50; i++) expect(a.int(1, 6)).toBe(b.int(1, 6));
  });
  it('stays in range', () => {
    const r = new Rng(7);
    for (let i = 0; i < 1000; i++) {
      const v = r.int(1, 6);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(6);
    }
  });
});

describe('combos', () => {
  it('counts pairs and straights like v1', () => {
    expect(countPairs([6, 6, 6, 2, 2])).toBe(2);
    expect(countPairs([1, 2, 3])).toBe(0);
    expect(longestStraight([3, 1, 2, 2, 5, 4])).toBe(5);
  });
});

describe('firewall curve', () => {
  it('matches v1 numbers', () => {
    expect(baseNodeHP(1, 1)).toBe(40);
    expect(nodeHP(1, 1, 'pen-tester')).toBe(40);
    expect(nodeHP(1, 1, 'script-kiddie')).toBe(30);
    expect(baseNodeHP(1, 5)).toBe(Math.round(40 * Math.pow(1.55, 4) * 2.2));
  });
});

describe('scoring', () => {
  it('artifact order matters: BOTNET before QUANTUM CORE deals 240, after deals 140', () => {
    const run = new ClassicRun({ seed: 'T', artifacts: ['botnet', 'quantum'] });
    run.scriptRolls([4, 4, 4, 4, 4]);
    run.roll();
    expect(computeExecute(run.state, ids(run)).total).toBe(240);
    run.state.artifacts.reverse();
    expect(computeExecute(run.state, ids(run)).total).toBe(140);
  });

  it('emits events in payout order and ends with land', () => {
    const run = new ClassicRun({ seed: 'T', dice: ['d6', 'virus', 'amp'] });
    run.scriptRolls([2, 3, 6]);
    run.roll();
    const res = computeExecute(run.state, ids(run));
    // bits 2+3+6 = 11; mult (1 + 3) then ×2 from AMP's six = 8
    expect(res.bits).toBe(11);
    expect(res.mult).toBe(8);
    expect(res.total).toBe(88);
    expect(res.events.at(-1)).toEqual({ t: 'land', bits: 11, mult: 8, total: 88 });
    expect(res.events.filter(e => e.t === 'die').map(e => (e as { dieId: number }).dieId)).toEqual(ids(run));
  });

  it('mirror copies the highest ordinary die; chrono scores twice', () => {
    const run = new ClassicRun({ seed: 'T', dice: ['d6', 'mirror', 'chrono'] });
    run.scriptRolls([5, 1, 2]);
    run.roll();
    expect(computeExecute(run.state, ids(run)).bits).toBe(5 + 5 + 2 + 2);
  });

  it('a dead lego brick pays nothing and triggers no perDie artifacts', () => {
    const run = new ClassicRun({ seed: 'T', dice: ['lego'], artifacts: ['brute', 'sniffer'] });
    run.scriptRolls([3]);
    run.roll();
    const res = computeExecute(run.state, ids(run));
    // brute still counts it as scored (+5), sniffer is perDie and skips it
    expect(res.bits).toBe(5);
  });
});

describe('run flow', () => {
  it('roll → lock → reroll keeps locked dice', () => {
    const run = new ClassicRun({ seed: 'FLOW' });
    run.scriptRolls([6, 6, 2, 1, 5], [6, 3, 6]);
    run.roll();
    const [a, b] = run.state.dice;
    run.toggleLock(a.id);
    run.toggleLock(b.id);
    const thrown = run.reroll();
    expect(thrown).toHaveLength(3);
    expect(run.state.dice.map(d => d.value)).toEqual([6, 6, 6, 3, 6]);
    expect(run.state.rerolls).toBe(1);
  });

  it('breaches, pays scrap, advances into the market', () => {
    const run = new ClassicRun({ seed: 'FLOW', artifacts: ['quantum'] });
    run.scriptRolls([6, 6, 6, 6, 6]);
    run.roll();
    const out = run.execute(ids(run))!;
    expect(out.outcome).toBe('breached');
    const before = run.state.scrap;
    const { scrap } = run.advance();
    expect(run.state.node).toBe(2);
    expect(run.state.scrap).toBe(before + scrap);
    // M2: a breach opens the market; leaving it loads the next node.
    expect(run.state.phase).toBe('shop');
    expect(run.leaveShop()).toBe(true);
    expect(run.state.phase).toBe('ready');
  });

  it('traces when executes run out', () => {
    const run = new ClassicRun({ seed: 'FLOW', dice: ['d6', 'd6', 'd6'] });
    let out;
    for (let i = 0; i < 4; i++) {
      run.scriptRolls([1, 1, 1]);
      run.roll();
      out = run.execute(ids(run))!;
    }
    expect(out!.outcome).toBe('traced');
    expect(run.state.phase).toBe('traced');
  });

  it('same seed, same dice', () => {
    const a = new ClassicRun({ seed: 'SAME' });
    const b = new ClassicRun({ seed: 'SAME' });
    a.roll(); b.roll();
    expect(a.state.dice.map(d => d.value)).toEqual(b.state.dice.map(d => d.value));
    expect(a.state.enemy.name).toBe(b.state.enemy.name);
  });

  it('meets all eight bosses before any repeats', () => {
    const seen = new Set(Array.from({ length: 8 }, (_, i) => bossFor(i + 1, 'XYZ')));
    expect(seen.size).toBe(BOSS_IDS.length);
  });
});
