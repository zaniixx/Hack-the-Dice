import { describe, expect, it } from 'vitest';
import { Run } from '../src/engine/run';
import { CANONICAL_CORPS, corpOrder } from '../src/engine/world';

describe('seeded corporation order', () => {
  it('is a shuffle of every corp, the same for the same seed', () => {
    const a = corpOrder('ABC123');
    expect([...a].sort()).toEqual([...CANONICAL_CORPS].sort());
    expect(corpOrder('ABC123')).toEqual(a);
    expect(new Run({ seed: 'ABC123' }).state.corps).toEqual(a);
  });

  it('does not open every run on the same corp', () => {
    const firsts = new Set(Array.from({ length: 200 }, (_, i) => corpOrder(`SEED${i}`)[0]));
    expect(firsts.size).toBe(CANONICAL_CORPS.length);
  });

  it('walks the order server by server, and a save keeps it', () => {
    const run = new Run({ seed: 'WALKER' });
    const order = run.state.corps;
    for (let server = 1; server <= order.length; server++) {
      run.state.server = server;
      expect(run.corp.id).toBe(order[server - 1]);
    }
    expect(Run.restore(run.serialize()).state.corps).toEqual(order);
  });

  it('keeps a save from before the shuffle on the catalog order it was playing', () => {
    const saved = new Run({ seed: 'OLDSAVE' }).serialize();
    delete (saved.state as Partial<typeof saved.state>).corps;
    const run = Run.restore(saved);
    expect(run.state.corps).toEqual([...CANONICAL_CORPS]);
    expect(run.corp.id).toBe(CANONICAL_CORPS[0]);
  });
});

describe('artifact order lock', () => {
  const fresh = () => {
    const run = new Run({ seed: 'LOCKED', artifacts: ['botnet', 'quantum', 'overclock'] });
    run.beginNode();
    return run;
  };

  it('can be rearranged on a node before its first roll', () => {
    const run = fresh();
    expect(run.state.phase).toBe('ready');
    expect(run.canReorder).toBe(true);
    expect(run.moveArtifact(2, 0)).toBe(true);
    expect(run.state.artifacts).toEqual(['overclock', 'botnet', 'quantum']);
  });

  it('locks once the dice are out, and stays locked between executes on that node', () => {
    const run = fresh();
    run.roll();
    expect(run.canReorder).toBe(false);
    expect(run.moveArtifact(0, 2)).toBe(false);
    expect(run.state.artifacts).toEqual(['botnet', 'quantum', 'overclock']);
    run.state.phase = 'ready'; // back between executes, same node
    expect(run.canReorder).toBe(false);
  });

  it('opens again in the market and on the next node', () => {
    const run = fresh();
    run.roll();
    run.state.phase = 'shop';
    expect(run.canReorder).toBe(true);
    run.state.phase = 'ready';
    run.state.node += 1;
    run.beginNode();
    expect(run.canReorder).toBe(true);
  });
});
