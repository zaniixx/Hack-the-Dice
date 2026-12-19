import { describe, expect, it } from 'vitest';
import { Run } from '../src/engine/run';
import {
  DevError, addDie, addOffer, adoptRun, clearScripted, diffSnapshots, enforceGod,
  forceBoss, freeMarket, giveAbility, giveArtifact, giveScrap, jumpTo, lockAll,
  nudgeArtifact, parseSave, presetRoll, refillCharges, refillTurn, regenerateOffers,
  removeAbility, removeArtifact, removeDie, resolveAbility, resolveArtifact,
  resolveBoss, resolveDie, resolveEdition, resolveThreat, sandboxQuery, scriptedCount,
  setDieValue, setFirewall, setScrap, snapshotOf,
} from '../src/devtools/actions';
import { PERSONA_ALIASES, parseCommand, tokenize } from '../src/devtools/commands';

describe('devtools/actions', () => {
  it('resolves catalog ids by exact id, display name, or unambiguous prefix', () => {
    expect(resolveArtifact('quantum')).toBe('quantum');
    expect(resolveArtifact('Quantum Core')).toBe('quantum');
    expect(resolveArtifact('quan')).toBe('quantum');
    expect(resolveDie('d20')).toBe('d20');
    expect(resolveDie('mir')).toBe('mirror');
    expect(resolveEdition('pri')).toBe('prismatic');
    expect(resolveAbility('bitshift')).toBe('bitshift');
    expect(resolveThreat('black-hat')).toBe('black-hat');
    expect(resolveBoss('revenant')).toBe('revenant');
    expect(resolveArtifact('nope-xyz')).toBeNull();
  });

  it('mutates scrap, firewall HP, turn resources, and god mode safely', () => {
    const run = new Run({ seed: 'DEVACT1' });
    const s = run.state;
    expect(setScrap(s, 100)).toContain('100');
    expect(s.scrap).toBe(100);
    expect(giveScrap(s, -250)).toContain('0');
    expect(s.scrap).toBe(0);

    const max = s.enemy.max;
    setFirewall(s, { fraction: 0.5 });
    expect(s.enemy.hp).toBe(Math.max(1, Math.round(max * 0.5)));
    setFirewall(s, 'one');
    expect(s.enemy.hp).toBe(1);
    setFirewall(s, { hp: max * 10 });
    expect(s.enemy.hp).toBe(max);

    s.executes = 0;
    s.rerolls = 0;
    s.phase = 'traced';
    refillTurn(run);
    expect(s.executes).toBe(s.maxExecutes);
    expect(s.rerolls).toBe(run.difficulty.rerolls);
    expect(s.phase).toBe('ready');

    s.executes = 1;
    expect(enforceGod(s)).toBe(true);
    expect(s.executes).toBeGreaterThanOrEqual(2);
    expect(enforceGod(s)).toBe(false);
  });

  it('jumps nodes and forces specific bosses including SANDBOX containment notices', () => {
    const run = new Run({ seed: 'DEVBOSS', abilities: ['bitshift'] });
    jumpTo(run, 3, 2);
    expect(run.state.server).toBe(3);
    expect(run.state.node).toBe(2);

    const { line, notices } = forceBoss(run, 'sandbox');
    expect(line).toContain('SANDBOX');
    expect(run.state.enemy.boss).toBe('sandbox');
    expect(run.state.node).toBe(5);
    expect(notices.some(n => n.rule === 'contain' && n.fired)).toBe(true);

    expect(() => forceBoss(run, 'not-a-boss')).toThrow(DevError);
  });

  it('adds, removes, modifies dice, re-resolves mirror, and scripts presets', () => {
    const run = new Run({ seed: 'DEVDICE', dice: ['d6', 'mirror'] });
    run.roll();
    const d0 = run.state.dice[0];
    const m0 = run.state.dice[1];

    setDieValue(run.state, d0.id, 6);
    expect(d0.value).toBe(6);
    expect(m0.scoringValue).toBe(6);

    const added = addDie(run, 'd20');
    expect(run.state.dice).toHaveLength(3);
    setDieValue(run.state, added.id, 99);
    expect(run.state.dice.find(d => d.id === added.id)!.value).toBe(20);

    lockAll(run.state, true);
    expect(run.state.dice.every(d => d.locked)).toBe(true);
    lockAll(run.state, false);
    expect(run.state.dice.every(d => !d.locked)).toBe(true);

    const maxVals = presetRoll(run.state, 'max');
    expect(maxVals).toEqual([6, 6, 20]);
    run.scriptRolls(maxVals);
    expect(scriptedCount(run)).toBe(1);
    clearScripted(run);
    expect(scriptedCount(run)).toBe(0);

    removeDie(run.state, added.id);
    removeDie(run.state, m0.id);
    expect(() => removeDie(run.state, d0.id)).toThrow(DevError);
  });

  it('manages artifacts, editions, ordering, abilities, and market offers', () => {
    const run = new Run({ seed: 'DEVRIG' });
    const s = run.state;
    giveArtifact(s, 'quantum', 'prismatic');
    giveArtifact(s, 'botnet');
    expect(s.artifacts).toEqual(['quantum', 'botnet']);
    expect(s.editions.quantum).toBe('prismatic');

    expect(nudgeArtifact(run, 'botnet', -1)).toBe(true);
    expect(s.artifacts).toEqual(['botnet', 'quantum']);

    removeArtifact(s, 'quantum');
    expect(s.artifacts).toEqual(['botnet']);
    expect(s.editions.quantum).toBeUndefined();

    giveAbility(s, 'bitshift');
    s.charges.bitshift = 0;
    refillCharges(s);
    expect(s.charges.bitshift).toBeGreaterThan(0);
    removeAbility(s, 'bitshift');
    expect(s.abilities).toEqual([]);

    regenerateOffers(s);
    expect(s.shop.length).toBeGreaterThan(0);
    const added = addOffer(s, 'artifact', 'botnet', 'encrypted');
    expect(added.edition).toBe('encrypted');
    const changed = freeMarket(s);
    expect(changed).toBeGreaterThan(0);
    expect(s.shop.every(o => o.price === 0)).toBe(true);
  });

  it('round-trips saves, adopts runs in place, diffs snapshots, and builds sandbox links', () => {
    const a = new Run({ seed: 'SAVEA', difficulty: 'black-hat', artifacts: ['botnet'], abilities: ['bitshift'] });
    a.state.scrap = 77;
    const json = JSON.stringify(a.serialize());
    const restored = parseSave(json);
    expect(restored.state.seed).toBe('SAVEA');
    expect(restored.state.scrap).toBe(77);
    expect(() => parseSave('{not json')).toThrow(DevError);

    const b = new Run({ seed: 'OTHER' });
    adoptRun(b, restored);
    expect(b.state.seed).toBe('SAVEA');
    expect(b.state.scrap).toBe(77);

    const snap1 = snapshotOf(b.state);
    b.state.scrap = 99;
    b.state.enemy.hp = 1;
    const diff = diffSnapshots(snap1, snapshotOf(b.state));
    expect(diff.some(l => l.includes('SCRAP 77 → 99'))).toBe(true);
    expect(diff.some(l => l.includes('HP'))).toBe(true);

    const q = sandboxQuery(b.state);
    expect(q).toContain('play');
    expect(q).toContain('seed=SAVEA');
    expect(q).toContain('artifacts=botnet');
    expect(q).toContain('abilities=bitshift');
    expect(q).toContain('scrap=99');
  });
});

describe('devtools/commands', () => {
  it('tokenizes quotes and strips leading slashes', () => {
    expect(tokenize('give "quantum core" prismatic')).toEqual(['give', 'quantum core', 'prismatic']);
    const p = parseCommand('/scrap +50');
    expect(p).toEqual({ ok: true, cmd: { t: 'scrap', mode: 'add', n: 50 } });
  });

  it('parses resource, rig, dice, boss, flow, and audio commands', () => {
    expect(parseCommand('scrap 500')).toEqual({ ok: true, cmd: { t: 'scrap', mode: 'set', n: 500 } });
    expect(parseCommand('hp 1')).toEqual({ ok: true, cmd: { t: 'hp', to: 'one' } });
    expect(parseCommand('hp 50%')).toEqual({ ok: true, cmd: { t: 'hp', to: { fraction: 0.5 } } });
    expect(parseCommand('give art quan pri')).toEqual({ ok: true, cmd: { t: 'artifact', op: 'give', id: 'quantum', edition: 'prismatic' } });
    expect(parseCommand('take botnet')).toEqual({ ok: true, cmd: { t: 'artifact', op: 'take', id: 'botnet', edition: null } });
    expect(parseCommand('die add d20 2')).toEqual({ ok: true, cmd: { t: 'die-add', type: 'd20', count: 2 } });
    expect(parseCommand('die set 2 6')).toEqual({ ok: true, cmd: { t: 'die-set', index: 2, value: 6 } });
    expect(parseCommand('die rm 3')).toEqual({ ok: true, cmd: { t: 'die-rm', index: 3 } });
    expect(parseCommand('roll straight')).toEqual({ ok: true, cmd: { t: 'roll', values: null, preset: 'straight' } });
    expect(parseCommand('roll 6 6 6 6 6')).toEqual({ ok: true, cmd: { t: 'roll', values: [6, 6, 6, 6, 6], preset: null } });
    expect(parseCommand('boss lazarus')).toEqual({ ok: true, cmd: { t: 'boss', id: 'revenant' } });
    expect(parseCommand('boss lenny')).toEqual({ ok: true, cmd: { t: 'boss', id: 'ransomware' } });
    expect(PERSONA_ALIASES.mother).toBe('sandbox');
    expect(parseCommand('goto 3 5')).toEqual({ ok: true, cmd: { t: 'goto', server: 3, node: 5 } });
    expect(parseCommand('time 0.25')).toEqual({ ok: true, cmd: { t: 'time', scale: 0.25 } });
    expect(parseCommand('mood boss wraith')).toEqual({ ok: true, cmd: { t: 'mood', mood: 'boss', variant: 'wraith' } });
    expect(parseCommand('god on')).toEqual({ ok: true, cmd: { t: 'god', on: true } });
    expect(parseCommand('clear bosses')).toEqual({ ok: true, cmd: { t: 'clear', key: 'htd.v2.bosses' } });
    // Bare shortcuts
    expect(parseCommand('quantum encrypted')).toEqual({ ok: true, cmd: { t: 'artifact', op: 'give', id: 'quantum', edition: 'encrypted' } });
    expect(parseCommand('d20')).toEqual({ ok: true, cmd: { t: 'die-add', type: 'd20', count: 1 } });
  });

  it('rejects bad commands with clear error messages', () => {
    expect(parseCommand('').ok).toBe(false);
    expect(parseCommand('boss nobody').ok).toBe(false);
    expect(parseCommand('goto 1 9').ok).toBe(false);
    expect(parseCommand('time 99').ok).toBe(false);
    expect(parseCommand('unknownxyz').ok).toBe(false);
  });
});
