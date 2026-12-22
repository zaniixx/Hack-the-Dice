import { describe, expect, it } from 'vitest';
import { Run } from '../src/engine/run';
import { BOSS_NODE, NODES_PER_SERVER, curveFor, nodeHP } from '../src/engine/difficulty';
import { BOSS_NAMES, bossFor, corpFor, corpName, corpOrder } from '../src/engine/world';
import { BOSS_VOICES } from '../src/content/boss-voices';
import { NodeMapView, buildServerTopology } from '../src/ui/node-map';

function runAt(server: number, node: number, seed = 'MAPTST', difficulty = 'pen-tester'): Run {
  const run = new Run({ seed, difficulty });
  run.state.server = server;
  run.state.node = node;
  run.beginNode();
  return run;
}

describe('buildServerTopology', () => {
  it('derives corp, boss, and 5 node HPs accurately across servers 1..4', () => {
    // The run meets the corps in its seed's shuffled order.
    const order = corpOrder('TOPO42');
    const expectedCorps = [1, 2, 3, 4].map(server => corpFor(server, order));

    for (let server = 1; server <= 4; server++) {
      const run = runAt(server, 1, 'TOPO42', 'black-hat');
      const topo = buildServerTopology(run);
      const expectedBoss = bossFor(server, 'TOPO42');

      expect(topo.server).toBe(server);
      expect(topo.corpId).toBe(expectedCorps[server - 1].id);
      expect(topo.corpName).toBe(expectedCorps[server - 1].name);
      expect(topo.bossId).toBe(expectedBoss);
      expect(topo.bossName).toBe(BOSS_NAMES[expectedBoss]);
      expect(topo.bossPersona).toBe(BOSS_VOICES[expectedBoss].persona);
      expect(topo.nodes).toHaveLength(NODES_PER_SERVER);

      topo.nodes.forEach((n, idx) => {
        const nodeIndex = idx + 1;
        expect(n.index).toBe(nodeIndex);
        expect(n.isBoss).toBe(nodeIndex === BOSS_NODE);
        expect(n.hp).toBe(nodeHP(server, nodeIndex, 'black-hat', curveFor(run.state)));
        expect(n.name.length).toBeGreaterThan(0);
      });

      // Non-boss names come from the corp's node list and are distinct
      const regularNames = topo.nodes.slice(0, 4).map(n => n.name);
      expect(new Set(regularNames).size).toBe(4);
      for (const name of regularNames) {
        expect(corpFor(server, order).nodes).toContain(name);
      }
      expect(topo.nodes[4].name).toBe(BOSS_NAMES[expectedBoss]);
    }
  });

  it('uses MK2+ suffix past the sixth corporation', () => {
    const run = runAt(7, 1, 'MKTEST');
    const topo = buildServerTopology(run);
    const order = corpOrder('MKTEST');
    expect(topo.corpId).toBe(order[0]);
    expect(topo.corpName).toBe(corpName(7, order));
    expect(topo.corpName).toBe(`${corpFor(1, order).name} MK2`);
  });

  it('marks node states correctly on node 1, node 3, and node 5 boss', () => {
    const atNode1 = runAt(1, 1);
    const topo1 = buildServerTopology(atNode1);
    expect(topo1.nodes.map(n => n.status)).toEqual(['current', 'locked', 'locked', 'locked', 'locked']);
    expect(topo1.nodes[0].name).toBe(atNode1.state.enemy.name);

    const atNode3 = runAt(2, 3);
    const topo3 = buildServerTopology(atNode3);
    expect(topo3.nodes.map(n => n.status)).toEqual(['breached', 'breached', 'current', 'locked', 'locked']);
    expect(topo3.nodes[2].name).toBe(atNode3.state.enemy.name);

    const atNode5 = runAt(3, 5);
    const topo5 = buildServerTopology(atNode5);
    expect(topo5.nodes.map(n => n.status)).toEqual(['breached', 'breached', 'breached', 'breached', 'current']);
    expect(topo5.nodes[4].isBoss).toBe(true);
    expect(topo5.bossId).toBe(atNode5.state.enemy.boss);
    expect(topo5.nodes[4].name).toBe(BOSS_NAMES[atNode5.state.enemy.boss!]);
  });

  it('prefers run.state.enemy.boss on node 5 when explicitly overridden', () => {
    const run = runAt(1, 5, 'OVERRIDE');
    run.state.enemy.boss = 'revenant';
    run.state.enemy.name = BOSS_NAMES.revenant;

    const topo = buildServerTopology(run);
    expect(topo.bossId).toBe('revenant');
    expect(topo.bossName).toBe('REVENANT');
    expect(topo.bossPersona).toBe('LAZARUS.EXE');
    expect(topo.nodes[4].name).toBe('REVENANT');
  });

  it('marks the active node as breached when phase is breached', () => {
    const run = runAt(1, 2);
    run.state.phase = 'breached';
    const topo = buildServerTopology(run);
    expect(topo.nodes.map(n => n.status)).toEqual(['breached', 'breached', 'locked', 'locked', 'locked']);
  });

  it('is pure and does not alter run state or dice RNG', () => {
    const a = new Run({ seed: 'PURE1' });
    const b = new Run({ seed: 'PURE1' });

    buildServerTopology(a);
    buildServerTopology(a);
    a.roll();
    b.roll();

    expect(a.state.dice.map(d => d.value)).toEqual(b.state.dice.map(d => d.value));
  });
});

describe('NodeMapView', () => {
  it('starts closed and ignores input while closed', () => {
    const view = new NodeMapView();
    expect(view.open).toBe(false);
    expect(view.key('Escape')).toBe(false);
    expect(view.key('m')).toBe(false);
    expect(view.key(' ')).toBe(false);
    expect(view.pointerDown(100, 100)).toBe(false);
  });

  it('opens in inspect mode and closes on Escape or M, ignoring Space/Enter', () => {
    const run = runAt(1, 2);
    const view = new NodeMapView();

    view.show('inspect', run);
    expect(view.open).toBe(true);
    expect(view.mode).toBe('inspect');

    // Non-closing keys in inspect mode
    expect(view.key(' ')).toBe(false);
    expect(view.key('Enter')).toBe(false);
    expect(view.key('r')).toBe(false);
    expect(view.open).toBe(true);

    // Lowercase m closes inspect
    expect(view.key('m')).toBe(true);
    expect(view.open).toBe(false);

    // Uppercase M closes inspect
    view.show('inspect', run);
    expect(view.key('M')).toBe(true);
    expect(view.open).toBe(false);

    // Escape closes inspect
    view.show('inspect', run);
    expect(view.key('Escape')).toBe(true);
    expect(view.open).toBe(false);
  });

  it('opens in migrate mode and closes on Space, Enter, or Escape, ignoring M', () => {
    const run = runAt(2, 1);
    const view = new NodeMapView();

    view.show('migrate', run, 'OMNIDYNE');
    expect(view.open).toBe(true);
    expect(view.mode).toBe('migrate');

    // M does not close migrate mode
    expect(view.key('m')).toBe(false);
    expect(view.key('M')).toBe(false);
    expect(view.open).toBe(true);

    // Space closes migrate
    expect(view.key(' ')).toBe(true);
    expect(view.open).toBe(false);

    // Enter closes migrate
    view.show('migrate', run, 'OMNIDYNE');
    expect(view.key('Enter')).toBe(true);
    expect(view.open).toBe(false);

    // Escape closes migrate
    view.show('migrate', run, 'OMNIDYNE');
    expect(view.key('Escape')).toBe(true);
    expect(view.open).toBe(false);
  });

  it('supports close(), update(), and consumes pointerDown when open', () => {
    const run = runAt(3, 4);
    const view = new NodeMapView();

    view.show('inspect', run);
    view.update(0.25);
    expect(view.pointerDown(200, 150)).toBe(true);

    view.close();
    expect(view.open).toBe(false);
    expect(view.pointerDown(200, 150)).toBe(false);
  });
});
