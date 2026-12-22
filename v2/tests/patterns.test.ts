import { describe, expect, it } from 'vitest';
import { Run } from '../src/engine/run';
import { computeExecute } from '../src/engine/scoring';
import { MAX_PATTERN_LEVEL, PATTERNS, bestPattern, patternMult, patternsIn } from '../src/engine/patterns';

const ids = (run: Run) => run.state.dice.map(d => d.id);
const rolled = (faces: number[], opts: ConstructorParameters<typeof Run>[0] = {}) => {
  const run = new Run({ seed: 'PATTERNS', dice: faces.map(() => 'd6'), ...opts });
  run.beginNode();
  run.state.enemy.hp = run.state.enemy.max = 1e9;
  run.scriptRolls(faces);
  run.roll();
  return run;
};

describe('dice patterns', () => {
  it('reads every Yacht pattern, and the patterns each one contains', () => {
    expect(patternsIn([2, 2, 5, 1, 3])).toEqual(['pair']);
    expect(patternsIn([2, 2, 5, 5, 3])).toEqual(['pair', 'twopair']);
    expect(patternsIn([4, 4, 4, 1, 2])).toEqual(['pair', 'three']);
    expect(patternsIn([1, 2, 3, 4, 6])).toEqual(['small']);
    expect(patternsIn([3, 3, 3, 6, 6])).toEqual(['pair', 'twopair', 'three', 'full']);
    expect(patternsIn([2, 3, 4, 5, 6])).toEqual(['small', 'large']);
    expect(patternsIn([5, 5, 5, 5, 2])).toEqual(['pair', 'three', 'four']);
    expect(patternsIn([6, 6, 6, 6, 6])).toEqual(['pair', 'three', 'four', 'yacht']);
    expect(patternsIn([1, 3, 5, 2, 6])).toEqual([]);
    // Bigger pools and odd dice: a d20's 9-10-11-12 is a straight; spent coins and gum (0) never count.
    expect(patternsIn([9, 10, 11, 12, 1])).toEqual(['small']);
    expect(patternsIn([0, 0, 0, 1, 2])).toEqual([]);
  });

  it('pays more for rarer patterns', () => {
    for (let i = 1; i < PATTERNS.length; i++) expect(PATTERNS[i].base).toBeGreaterThan(PATTERNS[i - 1].base);
  });

  it('only the best pattern counts', () => {
    expect(bestPattern([3, 3, 3, 6, 6], {}, [])?.id).toBe('full');
    expect(bestPattern([6, 6, 6, 6, 6], {}, [])).toMatchObject({ id: 'yacht', mult: 15 });
  });

  it('a pattern already hit this node pays half as much again (its signature)', () => {
    expect(patternMult('full', 1, 0)).toBe(5);
    expect(patternMult('full', 1, 1)).toBe(2.5);
    expect(patternMult('full', 1, 2)).toBe(1.25);
    // Seen FOUR OF A KIND (8 → 4) still beats a fresh THREE OF A KIND (3)...
    expect(bestPattern([5, 5, 5, 5, 2], {}, ['four'])).toMatchObject({ id: 'four', mult: 4, seen: 1 });
    // ...seen twice (2) it does not.
    expect(bestPattern([5, 5, 5, 5, 2], {}, ['four', 'four'])).toMatchObject({ id: 'three', mult: 3, seen: 0 });
  });

  it('levels raise a pattern and stop at the cap', () => {
    expect(patternMult('small', 2, 0)).toBe(6);
    expect(patternMult('small', 99, 0)).toBe(patternMult('small', MAX_PATTERN_LEVEL, 0));
  });
});

describe('patterns in a run', () => {
  it('the pattern pays +Mult before the rig, so ×Mult artifacts multiply it', () => {
    const run = rolled([3, 3, 3, 6, 6], { artifacts: ['quantum'] });
    const res = computeExecute(run.state, ids(run));
    expect(res.pattern?.id).toBe('full');
    expect(res.bits).toBe(21);
    expect(res.mult).toBe((1 + 5) * 2);
    expect(res.total).toBe(21 * 12);
  });

  it('classic runs (and saves from before v0.3.1) score without patterns', () => {
    const run = rolled([3, 3, 3, 6, 6], { patterns: false });
    expect(computeExecute(run.state, ids(run)).mult).toBe(1);
    const old = new Run({ seed: 'OLD' }).serialize();
    delete (old.state as Partial<typeof old.state>).patterns;
    expect(Run.restore(old).state.patterns).toBe(false);
  });

  it('remembers patterns for the node, and forgets them on the next', () => {
    const run = rolled([3, 3, 3, 6, 6]);
    run.execute(ids(run));
    expect(run.state.patternsUsed).toEqual(['full']);
    run.scriptRolls([3, 3, 3, 6, 6]);
    run.roll();
    // FULL HOUSE is seen (5 → 2.5), so the fresh THREE OF A KIND inside it (3) is now the best.
    expect(run.preview(ids(run)).pattern).toMatchObject({ id: 'three', mult: 3, seen: 0 });
    run.beginNode();
    expect(run.state.patternsUsed).toEqual([]);
  });

  it('the pattern that lands the breach levels up', () => {
    const run = rolled([2, 3, 4, 5, 6]);
    run.state.enemy.hp = 1;
    const out = run.execute(ids(run))!;
    expect(out.outcome).toBe('breached');
    expect(out.levelUp).toEqual({ id: 'large', level: 2 });
    expect(run.state.patternLevels.large).toBe(2);
    expect(Run.restore(run.serialize()).state.patternLevels.large).toBe(2);
  });
});
