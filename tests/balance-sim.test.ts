import { describe, expect, it } from 'vitest';
import { Bot, playRun } from '../src/sim/bot';
import { distance, formatSummary, summarize } from '../src/sim/report';
import { Run } from '../src/engine/run';

describe('balance bot', () => {
  it('plays whole runs to an end and records every node', () => {
    for (const seed of ['SIMA', 'SIMB']) {
      const r = playRun({ seed, difficulty: 'pen-tester' }, { maxServer: 2, samples: 4 });
      expect(r.nodes.length).toBeGreaterThan(0);
      expect(r.end.traced || r.end.server >= 2).toBe(true);
      // Nodes are recorded in play order, one record per node.
      const keys = r.nodes.map(n => `${n.server}.${n.node}`);
      expect(new Set(keys).size).toBe(keys.length);
      for (const n of r.nodes) expect(n.executes).toBeLessThanOrEqual(n.maxExecutes);
    }
  });

  it('takes a lethal hand instead of rerolling it', () => {
    const run = new Run({ seed: 'LETHAL' });
    run.scriptRolls([6, 6, 6, 6, 6]);
    run.roll();
    run.state.enemy.hp = 10;
    expect(new Bot('LETHAL').decide(run.state)).toBeNull();
  });

  it('breaks a junk hand to chase something', () => {
    const run = new Run({ seed: 'JUNK' });
    run.scriptRolls([1, 3, 5, 2, 6]);
    run.roll();
    run.state.enemy.hp = 1e6;
    const keep = new Bot('JUNK').decide(run.state);
    expect(keep).not.toBeNull();
    expect(keep!.some(k => !k)).toBe(true);
  });
});

describe('balance report', () => {
  it('summarises clear rates, pacing and deaths', () => {
    const records = ['R1', 'R2', 'R3'].map(seed => playRun({ seed, difficulty: 'script-kiddie' }, { maxServer: 2, samples: 4 }));
    const s = summarize(records, 1);
    expect(s.runs).toBe(3);
    expect(s.clear[0][0]).toBeGreaterThan(0);
    expect(s.execPerClear).toBeGreaterThanOrEqual(1);
    expect(formatSummary('test', 'script-kiddie', s)).toContain('Server 1');
    expect(distance('script-kiddie', s)).toBeGreaterThanOrEqual(0);
  });
});
