import { describe, expect, it, vi } from 'vitest';
import { isSandboxed, readSandbox } from '../src/app/sandbox';
import { Run } from '../src/engine/run';
import {
  DEV_MAX_DICE, DevError, addDie, addOffer, adoptRun, clearScripted, diffSnapshots, enforceGod,
  forceBoss, freeMarket, giveAbility, giveArtifact, giveScrap, jumpTo, lockAll,
  nudgeArtifact, parseSave, presetRoll, refillCharges, refillTurn, regenerateOffers,
  removeAbility, removeArtifact, removeDie, resolveAbility, resolveArtifact,
  resolveBoss, resolveDie, resolveEdition, resolveThreat, sandboxQuery, scriptedCount,
  setDieValue, setFirewall, setScrap, snapshotOf,
} from '../src/devtools/actions';
import { PERSONA_ALIASES, parseCommand, tokenize } from '../src/devtools/commands';
import { DevMenu } from '../src/devtools/dev-menu';
import type { DevHost, DevRunOptions } from '../src/devtools/host';
import { TAB_IDS, buildTabRows } from '../src/devtools/tabs';

describe('app/sandbox', () => {
  it('supports ?dev without flipping isSandboxed() when no run overrides are set', () => {
    const devOnly = readSandbox('?dev');
    expect(devOnly.dev).toBe(true);
    expect(devOnly.play).toBe(false);
    expect(isSandboxed(devOnly)).toBe(false);

    const devPlayThreat = readSandbox('?play&dev&threat=black-hat');
    expect(devPlayThreat.play).toBe(true);
    expect(devPlayThreat.dev).toBe(true);
    expect(devPlayThreat.threat).toBe('black-hat');
    expect(isSandboxed(devPlayThreat)).toBe(false);

    const devWithOverride = readSandbox('?dev&scrap=50');
    expect(devWithOverride.dev).toBe(true);
    expect(devWithOverride.scrap).toBe(50);
    expect(isSandboxed(devWithOverride)).toBe(true);

    expect(isSandboxed(readSandbox('?seed=ABC123'))).toBe(true);
    expect(isSandboxed(readSandbox('?dice=d6,d20'))).toBe(true);
    expect(isSandboxed(readSandbox('?artifacts=botnet'))).toBe(true);
    expect(isSandboxed(readSandbox('?abilities=sudo'))).toBe(true);
    expect(isSandboxed(readSandbox('?server=2'))).toBe(true);
    expect(isSandboxed(readSandbox('?node=5'))).toBe(true);
  });

  it('round-trips sandboxQuery through readSandbox', () => {
    const run = new Run({
      seed: 'LINK42',
      difficulty: 'black-hat',
      dice: ['d6', 'virus', 'd20'],
      artifacts: ['botnet', 'quantum'],
      abilities: ['bitshift', 'sudo'],
    });
    run.state.server = 3;
    run.state.node = 5;
    run.state.scrap = 88;

    const cfg = readSandbox(sandboxQuery(run.state));
    expect(cfg.play).toBe(true);
    expect(cfg.dev).toBe(false);
    expect(cfg.seed).toBe('LINK42');
    expect(cfg.threat).toBe('black-hat');
    expect(cfg.dice).toEqual(['d6', 'virus', 'd20']);
    expect(cfg.artifacts).toEqual(['botnet', 'quantum']);
    expect(cfg.abilities).toEqual(['bitshift', 'sudo']);
    expect(cfg.server).toBe(3);
    expect(cfg.node).toBe(5);
    expect(cfg.scrap).toBe(88);
    expect(isSandboxed(cfg)).toBe(true);
  });
});

describe('devtools/actions', () => {
  it('resolves catalog ids by exact id, display name, or unambiguous prefix and rejects ambiguous/missing tokens', () => {
    expect(resolveDie('d20')).toBe('d20');
    expect(resolveDie('D20 ICOSA')).toBe('d20');
    expect(resolveDie('mir')).toBe('mirror');
    expect(resolveDie('d')).toBeNull(); // ambiguous across d6/d8/d12/d20/d50/daemon

    expect(resolveArtifact('quantum')).toBe('quantum');
    expect(resolveArtifact('Quantum Core')).toBe('quantum');
    expect(resolveArtifact('quan')).toBe('quantum');
    expect(resolveArtifact("Moore's Law")).toBe('moore');
    expect(resolveArtifact('c')).toBeNull(); // ambiguous across cache/cables/coffee
    expect(resolveArtifact('nope-xyz')).toBeNull();

    expect(resolveAbility('bitshift')).toBe('bitshift');
    expect(resolveAbility('Bit Shift')).toBe('bitshift');
    expect(resolveAbility('sud')).toBe('sudo');
    expect(resolveAbility('unknown')).toBeNull();

    expect(resolveEdition('prismatic')).toBe('prismatic');
    expect(resolveEdition('pri')).toBe('prismatic');
    expect(resolveEdition('enc')).toBe('encrypted');
    expect(resolveEdition('neg')).toBe('negative');
    expect(resolveEdition('bogus')).toBeNull();

    expect(resolveThreat('black-hat')).toBe('black-hat');
    expect(resolveThreat('nation')).toBe('nation-state');

    expect(resolveBoss('revenant')).toBe('revenant');
    expect(resolveBoss('Encryption Key')).toBe('encryption');
    expect(resolveBoss('wra')).toBe('wraith');
    expect(resolveBoss('')).toBeNull();
  });

  it('mutates scrap, firewall HP, turn resources, and god mode safely', () => {
    const run = new Run({ seed: 'DEVACT1', abilities: ['bitshift'] });
    const s = run.state;

    expect(setScrap(s, 100.9)).toContain('100');
    expect(s.scrap).toBe(100);
    expect(giveScrap(s, 25)).toBe('SCRAP 100 → 125');
    expect(s.scrap).toBe(125);
    expect(giveScrap(s, -250)).toBe('SCRAP 125 → 0');
    expect(s.scrap).toBe(0);
    setScrap(s, -10);
    expect(s.scrap).toBe(0);

    const max = s.enemy.max;
    setFirewall(s, { fraction: 0.5 });
    expect(s.enemy.hp).toBe(Math.max(1, Math.round(max * 0.5)));
    setFirewall(s, { fraction: 0 });
    expect(s.enemy.hp).toBe(1);
    setFirewall(s, 'one');
    expect(s.enemy.hp).toBe(1);
    setFirewall(s, { hp: max * 10 });
    expect(s.enemy.hp).toBe(max);
    setFirewall(s, { hp: -5 });
    expect(s.enemy.hp).toBe(1);

    s.executes = 0;
    s.rerolls = 0;
    s.charges.bitshift = 0;
    s.phase = 'leaking';
    s.leak = { perSecond: 10, secondsLeft: 5, carry: 0 };
    refillTurn(run);
    expect(s.executes).toBe(s.maxExecutes);
    expect(s.rerolls).toBe(run.difficulty.rerolls);
    expect(s.charges.bitshift).toBeGreaterThan(0);
    expect(s.phase).toBe('ready');
    expect(s.leak).toBeNull();

    s.phase = 'traced';
    refillTurn(run);
    expect(s.phase).toBe('ready');

    s.executes = 1;
    expect(enforceGod(s)).toBe(true);
    expect(s.executes).toBeGreaterThanOrEqual(2);
    expect(enforceGod(s)).toBe(false);
  });

  it('jumps nodes and forces specific bosses including SANDBOX containment and charge recovery', () => {
    const run = new Run({ seed: 'DEVBOSS', abilities: ['bitshift'] });
    const jumpLine = jumpTo(run, 3, 2);
    expect(jumpLine).toContain('S3 N2');
    expect(run.state.server).toBe(3);
    expect(run.state.node).toBe(2);
    expect(run.state.enemy.boss).toBeNull();

    // Clamps out-of-range server/node
    jumpTo(run, 0, 99);
    expect(run.state.server).toBe(1);
    expect(run.state.node).toBe(5);
    expect(run.state.enemy.boss).not.toBeNull();

    const { line, notices } = forceBoss(run, 'sandbox');
    expect(line).toContain('SANDBOX');
    expect(run.state.enemy.boss).toBe('sandbox');
    expect(run.state.node).toBe(5);
    expect(run.state.charges.bitshift).toBe(0);
    expect(notices.some(n => n.rule === 'contain' && n.fired)).toBe(true);

    // Switching away from sandbox restores ability charges
    const wraithRes = forceBoss(run, 'wraith');
    expect(wraithRes.line).toContain('PROXY WRAITH');
    expect(run.state.enemy.boss).toBe('wraith');
    expect(run.state.charges.bitshift).toBe(1);

    expect(() => forceBoss(run, 'not-a-boss')).toThrow(DevError);
  });

  it('adds, removes, modifies dice, re-resolves mirror, and computes all roll presets', () => {
    const run = new Run({ seed: 'DEVDICE', dice: ['d6', 'mirror'] });
    run.roll();
    const d0 = run.state.dice[0];
    const m0 = run.state.dice[1];

    setDieValue(run.state, d0.id, 6);
    expect(d0.value).toBe(6);
    expect(m0.scoringValue).toBe(6);

    const added = addDie(run, 'd20');
    expect(run.state.dice).toHaveLength(3);
    expect(run.state.dice.find(d => d.id === added.id)!.value).toBe(20); // mid-turn manip gets top face
    expect(m0.scoringValue).toBe(20);

    setDieValue(run.state, added.id, 99);
    expect(run.state.dice.find(d => d.id === added.id)!.value).toBe(20);
    setDieValue(run.state, added.id, 0);
    expect(run.state.dice.find(d => d.id === added.id)!.value).toBe(1);
    expect(() => setDieValue(run.state, 99999, 3)).toThrow(DevError);
    expect(() => addDie(run, 'bogus')).toThrow(DevError);

    lockAll(run.state, true);
    expect(run.state.dice.every(d => d.locked)).toBe(true);
    lockAll(run.state, false);
    expect(run.state.dice.every(d => !d.locked)).toBe(true);

    // Presets with mixed face caps (d6, mirror[6], d20, lego[4])
    const lego = addDie(run, 'lego');
    expect(presetRoll(run.state, 'max')).toEqual([6, 6, 20, 4]);
    expect(presetRoll(run.state, 'six')).toEqual([6, 6, 6, 4]);
    expect(presetRoll(run.state, 'one')).toEqual([1, 1, 1, 1]);
    expect(presetRoll(run.state, 'straight')).toEqual([1, 2, 3, 4]);
    expect(presetRoll(run.state, 'pairs')).toEqual([1, 1, 2, 2]);
    expect(presetRoll(run.state, 'kind')).toEqual([5, 5, 5, 4]);

    run.scriptRolls(presetRoll(run.state, 'max'));
    expect(scriptedCount(run)).toBe(1);
    clearScripted(run);
    expect(scriptedCount(run)).toBe(0);

    // Enforce DEV_MAX_DICE cap
    while (run.state.dice.length < DEV_MAX_DICE) addDie(run, 'd6');
    expect(() => addDie(run, 'd6')).toThrow(DevError);

    // Remove down to last die
    while (run.state.dice.length > 1) removeDie(run.state, run.state.dice[run.state.dice.length - 1].id);
    expect(run.state.dice).toHaveLength(1);
    expect(() => removeDie(run.state, run.state.dice[0].id)).toThrow(DevError);
    expect(() => removeDie(run.state, lego.id)).toThrow(DevError);
  });

  it('manages artifacts, editions, ordering, abilities, charges, and market offers', () => {
    const run = new Run({ seed: 'DEVRIG' });
    const s = run.state;

    giveArtifact(s, 'quantum', 'prismatic');
    giveArtifact(s, 'blockchain');
    expect(s.artifacts).toEqual(['quantum', 'blockchain']);
    expect(s.editions.quantum).toBe('prismatic');
    expect(s.stacks.blockchain).toBe(0);

    // Updating edition on an installed artifact replaces or strips edition
    giveArtifact(s, 'quantum', 'encrypted');
    expect(s.editions.quantum).toBe('encrypted');
    giveArtifact(s, 'quantum', null);
    expect(s.editions.quantum).toBeUndefined();
    expect(() => giveArtifact(s, 'nope')).toThrow(DevError);
    expect(() => giveArtifact(s, 'quantum', 'nope')).toThrow(DevError);

    expect(nudgeArtifact(run, 'blockchain', -1)).toBe(true);
    expect(s.artifacts).toEqual(['blockchain', 'quantum']);
    expect(nudgeArtifact(run, 'blockchain', -1)).toBe(false); // already leftmost
    expect(nudgeArtifact(run, 'blockchain', 1)).toBe(true);
    expect(s.artifacts).toEqual(['quantum', 'blockchain']);
    expect(nudgeArtifact(run, 'missing', 1)).toBe(false);

    removeArtifact(s, 'blockchain');
    expect(s.artifacts).toEqual(['quantum']);
    expect(s.stacks.blockchain).toBeUndefined();
    expect(() => removeArtifact(s, 'blockchain')).toThrow(DevError);

    // Abilities
    giveAbility(s, 'bitshift');
    expect(s.abilities).toEqual(['bitshift']);
    expect(s.charges.bitshift).toBe(1);
    expect(() => giveAbility(s, 'bitshift')).toThrow(DevError); // duplicate
    expect(() => giveAbility(s, 'nope')).toThrow(DevError);

    // Under SANDBOX, newly given ability starts at 0 charges, refillCharges overrides it
    s.enemy.boss = 'sandbox';
    giveAbility(s, 'sudo');
    expect(s.charges.sudo).toBe(0);
    refillCharges(s);
    expect(s.charges.sudo).toBe(1);

    giveAbility(s, 'exploit');
    expect(() => giveAbility(s, 'ddos')).toThrow(DevError); // MAX_ABILITIES (3) full

    removeAbility(s, 'sudo');
    expect(s.abilities).toEqual(['bitshift', 'exploit']);
    expect(s.charges.sudo).toBeUndefined();
    expect(() => removeAbility(s, 'sudo')).toThrow(DevError);

    // Market
    regenerateOffers(s);
    expect(s.shop.length).toBeGreaterThan(0);
    const artOffer = addOffer(s, 'artifact', 'botnet', 'encrypted');
    expect(artOffer.edition).toBe('encrypted');
    expect(artOffer.price).toBeGreaterThan(0);
    const dieOffer = addOffer(s, 'die', 'd20', 'encrypted');
    expect(dieOffer.edition).toBeNull(); // non-artifact ignores edition
    expect(() => addOffer(s, 'die', 'bogus')).toThrow(DevError);
    expect(() => addOffer(s, 'artifact', 'botnet', 'bogus')).toThrow(DevError);

    const changed = freeMarket(s);
    expect(changed).toBeGreaterThan(0);
    expect(s.shop.every(o => o.price === 0)).toBe(true);
    expect(freeMarket(s)).toBe(0);
  });

  it('round-trips saves, adopts runs in place, diffs snapshots, and builds sandbox links', () => {
    const a = new Run({ seed: 'SAVEA', difficulty: 'black-hat', artifacts: ['botnet'], abilities: ['bitshift'] });
    a.state.scrap = 77;
    a.scriptRolls([6, 6, 6, 6, 6]);
    const json = JSON.stringify(a.serialize());
    const restored = parseSave(json);
    expect(restored.state.seed).toBe('SAVEA');
    expect(restored.state.scrap).toBe(77);
    expect(scriptedCount(restored)).toBe(1);
    expect(() => parseSave('{not json')).toThrow(DevError);
    expect(() => parseSave('{"v":1}')).toThrow(DevError);

    const b = new Run({ seed: 'OTHER' });
    const ref = b;
    adoptRun(b, restored);
    expect(b).toBe(ref);
    expect(b.state.seed).toBe('SAVEA');
    expect(b.state.scrap).toBe(77);

    const snap1 = snapshotOf(b.state);
    expect(diffSnapshots(null, snap1)[0]).toContain('RUN S1 N1');
    expect(diffSnapshots(snap1, snapshotOf(b.state))).toEqual([]);

    b.state.scrap = 99;
    b.state.enemy.hp = 1;
    b.state.executes = 1;
    b.state.phase = 'manip';
    addDie(b, 'd20');
    giveArtifact(b.state, 'quantum');
    const diff = diffSnapshots(snap1, snapshotOf(b.state));
    expect(diff.some(l => l.includes('PHASE READY → MANIP'))).toBe(true);
    expect(diff.some(l => l.includes('HP'))).toBe(true);
    expect(diff.some(l => l.includes('SCRAP 77 → 99'))).toBe(true);
    expect(diff.some(l => l.includes('EXEC'))).toBe(true);
    expect(diff.some(l => l.includes('DICE 5 → 6'))).toBe(true);
    expect(diff.some(l => l.includes('ROW botnet,quantum'))).toBe(true);

    const q = sandboxQuery(b.state);
    expect(q).toContain('play');
    expect(q).toContain('seed=SAVEA');
    expect(q).toContain('threat=black-hat');
    expect(q).toContain('artifacts=botnet,quantum');
    expect(q).toContain('abilities=bitshift');
    expect(q).toContain('scrap=99');
  });
});

describe('devtools/commands', () => {
  it('tokenizes quotes and strips leading slashes', () => {
    expect(tokenize('give "quantum core" prismatic')).toEqual(['give', 'quantum core', 'prismatic']);
    expect(parseCommand('/scrap +50')).toEqual({ ok: true, cmd: { t: 'scrap', mode: 'add', n: 50 } });
  });

  it('parses every command type, aliases, prefixes, persona names, and bare shortcuts', () => {
    // help
    expect(parseCommand('help')).toEqual({ ok: true, cmd: { t: 'help', topic: undefined } });
    expect(parseCommand('? scrap')).toEqual({ ok: true, cmd: { t: 'help', topic: 'scrap' } });

    // scrap
    expect(parseCommand('scrap 500')).toEqual({ ok: true, cmd: { t: 'scrap', mode: 'set', n: 500 } });
    expect(parseCommand('scrap -25')).toEqual({ ok: true, cmd: { t: 'scrap', mode: 'add', n: -25 } });
    expect(parseCommand('give scrap 40')).toEqual({ ok: true, cmd: { t: 'scrap', mode: 'add', n: 40 } });

    // hp
    expect(parseCommand('hp 1')).toEqual({ ok: true, cmd: { t: 'hp', to: 'one' } });
    expect(parseCommand('hp lethal')).toEqual({ ok: true, cmd: { t: 'hp', to: 'one' } });
    expect(parseCommand('hp 50%')).toEqual({ ok: true, cmd: { t: 'hp', to: { fraction: 0.5 } } });
    expect(parseCommand('hp max')).toEqual({ ok: true, cmd: { t: 'hp', to: { fraction: 1 } } });
    expect(parseCommand('hp 1200')).toEqual({ ok: true, cmd: { t: 'hp', to: { hp: 1200 } } });

    // artifact & ability
    expect(parseCommand('give art quan pri')).toEqual({ ok: true, cmd: { t: 'artifact', op: 'give', id: 'quantum', edition: 'prismatic' } });
    expect(parseCommand('give artifact quantum none')).toEqual({ ok: true, cmd: { t: 'artifact', op: 'give', id: 'quantum', edition: null } });
    expect(parseCommand('take botnet')).toEqual({ ok: true, cmd: { t: 'artifact', op: 'take', id: 'botnet', edition: null } });
    expect(parseCommand('art rm botnet')).toEqual({ ok: true, cmd: { t: 'artifact', op: 'take', id: 'botnet', edition: null } });
    expect(parseCommand('give ab bit shift')).toEqual({ ok: true, cmd: { t: 'ability', op: 'give', id: 'bitshift' } });
    expect(parseCommand('take ability sudo')).toEqual({ ok: true, cmd: { t: 'ability', op: 'take', id: 'sudo' } });
    expect(parseCommand('ab rm bitshift')).toEqual({ ok: true, cmd: { t: 'ability', op: 'take', id: 'bitshift' } });

    // dice
    expect(parseCommand('die add d20 2')).toEqual({ ok: true, cmd: { t: 'die-add', type: 'd20', count: 2 } });
    expect(parseCommand('die d20')).toEqual({ ok: true, cmd: { t: 'die-add', type: 'd20', count: 1 } });
    expect(parseCommand('die set 2 6')).toEqual({ ok: true, cmd: { t: 'die-set', index: 2, value: 6 } });
    expect(parseCommand('die rm 3')).toEqual({ ok: true, cmd: { t: 'die-rm', index: 3 } });

    // roll
    expect(parseCommand('roll straight')).toEqual({ ok: true, cmd: { t: 'roll', values: null, preset: 'straight' } });
    expect(parseCommand('roll max')).toEqual({ ok: true, cmd: { t: 'roll', values: null, preset: 'max' } });
    expect(parseCommand('roll 6 6 6 6 6')).toEqual({ ok: true, cmd: { t: 'roll', values: [6, 6, 6, 6, 6], preset: null } });
    expect(parseCommand('roll 1,2,3')).toEqual({ ok: true, cmd: { t: 'roll', values: [1, 2, 3], preset: null } });

    // boss & persona aliases
    expect(parseCommand('boss lazarus')).toEqual({ ok: true, cmd: { t: 'boss', id: 'revenant' } });
    expect(parseCommand('boss lenny')).toEqual({ ok: true, cmd: { t: 'boss', id: 'ransomware' } });
    expect(parseCommand('boss mother')).toEqual({ ok: true, cmd: { t: 'boss', id: 'sandbox' } });
    expect(parseCommand('boss big lenny')).toEqual({ ok: true, cmd: { t: 'boss', id: 'ransomware' } });
    expect(parseCommand('boss scrubb')).toEqual({ ok: true, cmd: { t: 'boss', id: 'antivirus' } });
    expect(parseCommand('boss vex')).toEqual({ ok: true, cmd: { t: 'boss', id: 'wraith' } });
    expect(parseCommand('boss dog', { bossAliases: { dog: 'watchdog' } })).toEqual({ ok: true, cmd: { t: 'boss', id: 'watchdog' } });
    expect(PERSONA_ALIASES.lazarus).toBe('revenant');
    expect(PERSONA_ALIASES.lenny).toBe('ransomware');
    expect(PERSONA_ALIASES.mother).toBe('sandbox');

    // goto / server / node / new-run
    expect(parseCommand('goto 3 5')).toEqual({ ok: true, cmd: { t: 'goto', server: 3, node: 5 } });
    expect(parseCommand('goto 2')).toEqual({ ok: true, cmd: { t: 'goto', server: 2, node: null } });
    expect(parseCommand('server 4')).toEqual({ ok: true, cmd: { t: 'goto', server: 4, node: null } });
    expect(parseCommand('node 5')).toEqual({ ok: true, cmd: { t: 'goto', server: null, node: 5 } });
    expect(parseCommand('seed abc123')).toEqual({ ok: true, cmd: { t: 'new-run', threat: null, seed: 'ABC123' } });
    expect(parseCommand('seed')).toEqual({ ok: true, cmd: { t: 'flow', what: 'copy-seed' } });
    expect(parseCommand('run black-hat deadbeef')).toEqual({ ok: true, cmd: { t: 'new-run', threat: 'black-hat', seed: 'DEADBEEF' } });

    // flow commands
    for (const [input, what] of [
      ['breach', 'breach'], ['trace', 'trace'], ['market', 'market'], ['refill', 'refill'],
      ['charges', 'charges'], ['title', 'title'], ['lock', 'lock'], ['unlock', 'unlock'],
      ['throw', 'throw'], ['export', 'export'], ['import', 'import'], ['free', 'free'],
      ['regen', 'regen'], ['stop', 'stop'], ['copy', 'copy-seed'],
    ] as const) {
      expect(parseCommand(input)).toEqual({ ok: true, cmd: { t: 'flow', what } });
    }

    // god & time & offer
    expect(parseCommand('god')).toEqual({ ok: true, cmd: { t: 'god', on: null } });
    expect(parseCommand('god on')).toEqual({ ok: true, cmd: { t: 'god', on: true } });
    expect(parseCommand('god off')).toEqual({ ok: true, cmd: { t: 'god', on: false } });
    expect(parseCommand('time 0.25')).toEqual({ ok: true, cmd: { t: 'time', scale: 0.25 } });
    expect(parseCommand('offer artifact botnet pri')).toEqual({ ok: true, cmd: { t: 'offer', kind: 'artifact', id: 'botnet', edition: 'prismatic' } });
    expect(parseCommand('offer die d20')).toEqual({ ok: true, cmd: { t: 'offer', kind: 'die', id: 'd20', edition: null } });
    expect(parseCommand('offer ab sudo')).toEqual({ ok: true, cmd: { t: 'offer', kind: 'ability', id: 'sudo', edition: null } });

    // audio, dialogue, face, clear
    expect(parseCommand('mood boss wraith')).toEqual({ ok: true, cmd: { t: 'mood', mood: 'boss', variant: 'wraith' } });
    expect(parseCommand('mood market')).toEqual({ ok: true, cmd: { t: 'mood', mood: 'market', variant: '' } });
    expect(parseCommand('sting breach')).toEqual({ ok: true, cmd: { t: 'sting', kind: 'breach' } });
    expect(parseCommand('sting boss')).toEqual({ ok: true, cmd: { t: 'sting', kind: 'bossIntro' } });
    expect(parseCommand('sfx glitch')).toEqual({ ok: true, cmd: { t: 'sfx', name: 'glitch' } });
    expect(parseCommand('beat half')).toEqual({ ok: true, cmd: { t: 'beat', beat: 'half' } });
    expect(parseCommand('ghost breach')).toEqual({ ok: true, cmd: { t: 'ghost', key: 'breach' } });
    expect(parseCommand('face ANGRY')).toEqual({ ok: true, cmd: { t: 'face', expr: 'angry' } });
    expect(parseCommand('clear bosses')).toEqual({ ok: true, cmd: { t: 'clear', key: 'htd.v2.bosses' } });
    expect(parseCommand('clear all')).toEqual({ ok: true, cmd: { t: 'clear', key: 'all' } });

    // Bare shortcuts
    expect(parseCommand('quantum')).toEqual({ ok: true, cmd: { t: 'artifact', op: 'give', id: 'quantum', edition: null } });
    expect(parseCommand('quantum encrypted')).toEqual({ ok: true, cmd: { t: 'artifact', op: 'give', id: 'quantum', edition: 'encrypted' } });
    expect(parseCommand('d20')).toEqual({ ok: true, cmd: { t: 'die-add', type: 'd20', count: 1 } });
    expect(parseCommand('d20 3')).toEqual({ ok: true, cmd: { t: 'die-add', type: 'd20', count: 3 } });
    expect(parseCommand('sudo')).toEqual({ ok: true, cmd: { t: 'ability', op: 'give', id: 'sudo' } });
  });

  it('rejects invalid commands with descriptive errors', () => {
    const bad = [
      '',
      '   ',
      'unknownxyz',
      'scrap nope',
      'hp 0',
      'hp nope',
      'give art missing',
      'give art quantum bogusEd',
      'give ab missing',
      'take die d6',
      'die add bogus',
      'die add d20 0',
      'die add d20 99',
      'die add d20 nope',
      'die rm 0',
      'die set 1',
      'roll',
      'roll ,,,',
      'roll 0 5',
      'roll nope',
      'boss nobody',
      'goto 0 1',
      'goto 1 9',
      'node 6',
      'god maybe',
      'time 0',
      'time 99',
      'offer bogus id',
      'offer artifact botnet bogus',
      'mood invalid',
      'mood boss nobody',
      'sting invalid',
      'sfx',
      'beat',
      'ghost',
      'face',
      'clear',
      'clear nonexistent',
    ];
    for (const line of bad) {
      const res = parseCommand(line);
      expect(res.ok, `expected "${line}" to fail`).toBe(false);
    }
  });
});

describe('devtools/menu & tabs safety', () => {
  function makeStubHost(initialRun: Run | null = null) {
    let run = initialRun;
    let timeScale = 1;
    const calls = {
      refresh: vi.fn(),
      startRun: vi.fn((opts?: DevRunOptions) => {
        run = new Run({ seed: opts?.seed ?? 'STUB01', difficulty: opts?.difficulty, dice: opts?.dice, artifacts: opts?.artifacts, abilities: opts?.abilities });
        if (opts?.server) run.state.server = opts.server;
        if (opts?.node) run.state.node = opts.node;
        if (opts?.scrap !== undefined) run.state.scrap = opts.scrap;
        if (opts?.server || opts?.node) run.beginNode();
      }),
      presentNode: vi.fn(),
      breachNow: vi.fn(),
      traceNow: vi.fn(),
      openMarket: vi.fn(),
      toTitle: vi.fn(() => { run = null; }),
      toast: vi.fn(),
      observe: vi.fn(),
      beat: vi.fn(() => true),
      ghost: vi.fn(() => true),
      setDieValue: vi.fn(),
      payoutOrder: vi.fn(() => run ? run.state.dice.map(d => d.id) : []),
    };
    const host: DevHost = {
      get run() { return run; },
      world: {
        payoutOrder: calls.payoutOrder,
        setDieValue: calls.setDieValue,
        resetNode: vi.fn(),
        pulseCables: vi.fn(),
        hitFirewall: vi.fn(),
        breach: vi.fn(),
        setIntegrity: vi.fn(),
        setRefused: vi.fn(),
        throwDice: vi.fn(),
      } as unknown as DevHost['world'],
      dialogue: {
        debugAlways: false,
        intro: vi.fn(),
        outro: vi.fn(),
        beat: calls.beat,
        ghost: calls.ghost,
        observe: calls.observe,
        face: { show: vi.fn() },
      } as unknown as DevHost['dialogue'],
      vp: { w: 480, h: 270 },
      busy: false,
      get timeScale() { return timeScale; },
      setTimeScale(scale: number) { timeScale = scale; },
      refresh: calls.refresh,
      startRun: calls.startRun,
      presentNode: calls.presentNode,
      breachNow: calls.breachNow,
      traceNow: calls.traceNow,
      openMarket: calls.openMarket,
      toTitle: calls.toTitle,
      toast: calls.toast,
    };
    return { host, calls };
  }

  it('guards empty-run commands and builds every tab safely without an active run', () => {
    const { host, calls } = makeStubHost(null);
    const menu = new DevMenu(host);

    // Every tab builds without throwing when host.run is null
    const api = (menu as unknown as { api: Parameters<typeof buildTabRows>[1] }).api;
    for (const tab of TAB_IDS) {
      expect(() => buildTabRows(tab, api)).not.toThrow();
    }

    // Run-dependent flow commands refuse cleanly on title screen
    expect(menu.exec('breach')).toMatch(/^ERR:/);
    expect(menu.exec('trace')).toMatch(/^ERR:/);
    expect(menu.exec('market')).toMatch(/^ERR:/);
    expect(menu.exec('scrap 50')).toMatch(/^ERR:/);
    expect(menu.exec('throw')).toMatch(/^ERR:/);
    expect(menu.exec('export')).toMatch(/^ERR:/);
    expect(calls.breachNow).not.toHaveBeenCalled();
    expect(calls.traceNow).not.toHaveBeenCalled();
    expect(calls.openMarket).not.toHaveBeenCalled();

    // boss from title starts cleanly on node 1 (no spurious random-boss node 5 start) and forces requested boss
    const out = menu.exec('boss lazarus');
    expect(out).toContain('REVENANT');
    expect(calls.startRun).toHaveBeenCalledWith();
    expect(host.run?.state.enemy.boss).toBe('revenant');
    expect(host.run?.state.node).toBe(5);
  });

  it('builds rig/shop tabs safely and uses addOffer for SHOP tab injection', () => {
    const run = new Run({ seed: 'TABRUN' });
    const { host } = makeStubHost(run);
    const menu = new DevMenu(host);
    const api = (menu as unknown as { api: Parameters<typeof buildTabRows>[1] }).api;

    // RIG tab renders numeric ArtifactDef.tier as T1/T2/T3
    const rig = buildTabRows('rig', api);
    const giveArtRows = rig.filter(r => r.k === 'action' && typeof r.hint === 'string' && /^T\d+$/.test(r.hint));
    expect(giveArtRows.length).toBeGreaterThan(0);

    // SHOP tab ADD OFFER uses addOffer with real market pricing
    const shop = buildTabRows('shop', api);
    const addRow = shop.find(r => r.k === 'action' && typeof r.label === 'string' && r.label.startsWith('ADD OFFER:'));
    expect(addRow).toBeDefined();
    if (addRow && addRow.k === 'action') addRow.run();
    expect(run.state.shop).toHaveLength(1);
    expect(run.state.shop[0].price).toBeGreaterThan(0);

    // God mode keeps executes topped up in update()
    expect(menu.exec('god on')).toBe('GOD ON');
    run.state.executes = 1;
    menu.update(0.016);
    expect(run.state.executes).toBeGreaterThanOrEqual(2);
  });
});
