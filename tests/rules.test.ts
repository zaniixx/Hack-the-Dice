/**
 * M2 rules: artifacts, editions, bosses, abilities, the market, save/restore
 * and the run score. Expected numbers are worked by hand from the v1 source
 * cited on each block (repo root src/), so these are parity tests.
 */
import { describe, expect, it, vi } from 'vitest';
import { Run, type RunOptions } from '../src/engine/run';
import { computeExecute } from '../src/engine/scoring';
import { ARTIFACTS, EDITIONS, editionChance } from '../src/engine/artifacts';
import { ABILITIES } from '../src/engine/abilities';
import { BOSSES } from '../src/engine/bosses';
import { DICE, faceCap } from '../src/engine/dice';
import { BOSS_NODE } from '../src/engine/difficulty';
import { artifactSlots, generateOffers, priceOf, sellValueOf } from '../src/engine/market';
import { runScore } from '../src/engine/score';
import { BOSS_IDS, bossFor, CORPS, corpName } from '../src/engine/world';
import { BOSS_VOICES } from '../src/content/boss-voices';
import { CORP_VOICES, pickCorpLine } from '../src/content/corp-voices';
import { Dialogue } from '../src/ui/dialogue/director';
import { HINT_STORAGE_KEY, HintTracker } from '../src/app/hints';
import { BootCamp, bootHudLayout } from '../src/app/bootcamp';
import type { ScoreEvent } from '../src/engine/types';

/**
 * These suites pin v1's numbers, so they play the classic ruleset: no dice
 * patterns (v0.3.1 adds those; tests/patterns.test.ts covers them).
 */
class ClassicRun extends Run {
  constructor(opts: ConstructorParameters<typeof Run>[0] = {}) { super({ patterns: false, ...opts }); }
}

const ids = (run: Run) => run.state.dice.map(d => d.id);
const values = (run: Run) => run.state.dice.map(d => d.value);
const total = (run: Run) => computeExecute(run.state, ids(run)).total;

/** A run of d6s (unless opts.dice says otherwise) that has just rolled `faces`. */
function rolled(faces: number[], opts: RunOptions = {}): Run {
  const run = new ClassicRun({ seed: 'T', dice: faces.map(() => 'd6'), ...opts });
  run.scriptRolls(faces);
  run.roll();
  return run;
}

/** Give the firewall enough HP that executes never breach it. */
function tough(run: Run, hp = 100000): Run {
  run.state.enemy.hp = run.state.enemy.max = hp;
  return run;
}

/** A run standing at the boss node guarded by `boss`. */
function onBoss(boss: string, opts: RunOptions = {}): Run {
  const seed = opts.seed ?? 'BOSS';
  const server = BOSS_IDS.map((_, i) => i + 1).find(s => bossFor(s, seed) === boss)!;
  const run = new ClassicRun({ ...opts, seed });
  run.state.server = server;
  run.state.node = BOSS_NODE;
  run.beginNode();
  return run;
}

/** Breach the current node in one throw and advance into the market. */
function toShop(opts: RunOptions = {}): Run {
  const run = new ClassicRun({ seed: 'MKT', ...opts });
  run.roll();
  run.state.enemy.hp = 1;
  run.execute(ids(run));
  run.advance();
  return run;
}

// ---- Artifacts: v1 src/data/artifacts.js ----------------------------------------

describe('artifacts (v1 data/artifacts.js)', () => {
  it('ports every v1 artifact', () => {
    expect(Object.keys(ARTIFACTS)).toHaveLength(27);
  });

  it.each([
    ['overclock', [6, 6, 1, 2, 3], 18 * 5],          // +2 Mult per 6
    ['sniffer', [1, 3, 5, 2, 4], 15 + 12],           // +4 Bits per odd
    ['parity', [1, 3, 5, 2, 4], 15 * 3],             // +1 Mult per even
    ['brute', [1, 1, 1, 1, 1], 5 + 25],              // +5 Bits per scoring die
    ['trojan', [2, 2, 2, 2, 2], 20],                 // first execute ×2
    ['hash', [3, 3, 5, 5, 1], 38],                   // 17 × 1.5² = 38.25
    ['sequence', [1, 2, 3, 4, 6], 48],               // straight of 4: ×3
    ['zeroday', [1, 1, 1, 1, 1], 10],                // 2 rerolls unused: ×2
    ['recursive', [6, 2, 2, 2, 2], 20],              // the 6 scores again
    ['quantum', [1, 1, 1, 1, 1], 10],
    ['kernel', [4, 5, 6, 4, 5], 96],                 // all ≥4: ×4
    ['kernel', [4, 5, 6, 4, 3], 22],                 // a 3 breaks it
    ['paperclip', [1, 1, 1, 1, 1], 10],              // +1 Mult
    ['keyboard', [1, 1, 1, 1, 1], 55],               // +2 Mult per scoring die
    ['energydrink', [1, 1, 1, 1, 1], 15],            // ×3 while fresh
    ['coffee', [1, 1, 1, 1, 1], 55],                 // +10 Mult while the mug is full
    ['cables', [1, 1, 1, 1, 1], 5],                  // node 1: nothing untangled
    ['moore', [1, 1, 1, 1, 1], 10],                  // ×2 before any migration
    ['blockchain', [2, 2, 2, 2, 2], 10],             // no nodes since purchase
    ['singularity', [2, 2, 2, 2, 2], 10],            // server 1: nothing
  ] as const)('%s on %j deals %i', (id, faces, expected) => {
    expect(total(rolled([...faces], { artifacts: [id] }))).toBe(expected);
  });

  it('stacked and positional ones read the run', () => {
    const miner = rolled([1, 1, 1, 1, 1], { artifacts: ['miner'], scrap: 23 });
    expect(total(miner)).toBe(5 * 5);                     // +floor(23/5) Mult
    const sing = rolled([2, 2, 2, 2, 2], { artifacts: ['singularity'] });
    sing.state.server = 3;
    expect(total(sing)).toBe(25);                         // 10 × 1.6² = 25.6
    const moore = rolled([1, 1, 1, 1, 1], { artifacts: ['moore'] });
    moore.state.stacks.moore = 2;
    expect(total(moore)).toBe(40);                        // ×2·2²
    const chain = rolled([2, 2, 2, 2, 2], { artifacts: ['blockchain'] });
    chain.state.stacks.blockchain = 2;
    expect(total(chain)).toBe(13);                        // 10 × 1.15² = 13.2
    const cables = rolled([1, 1, 1, 1, 1], { artifacts: ['cables'] });
    cables.state.node = 3;
    expect(total(cables)).toBe(45);                       // +4 × 2 nodes
    const drink = rolled([1, 1, 1, 1, 1], { artifacts: ['energydrink'] });
    drink.state.stacks.energydrink = 3;
    expect(total(drink)).toBe(5);                         // crashed
  });

  it('trojan only doubles the first execute of a node', () => {
    const run = tough(rolled([2, 2, 2, 2, 2], { artifacts: ['trojan'] }));
    expect(run.execute(ids(run))!.result.total).toBe(20);
    run.scriptRolls([2, 2, 2, 2, 2]);
    run.roll();
    expect(total(run)).toBe(10);
  });

  it('zero day pays for unused rerolls, rubber duck for spent ones', () => {
    const zd = rolled([1, 1, 1, 1, 1], { artifacts: ['zeroday'] });
    zd.scriptRolls([1, 1, 1, 1, 1]);
    zd.reroll();
    expect(total(zd)).toBe(7);                            // ×1.5 → 7.5
    const duck = rolled([1, 1, 1, 1, 1], { artifacts: ['duck'] });
    duck.scriptRolls([1, 1, 1, 1, 1], [1, 1, 1, 1, 1]);
    duck.reroll();
    duck.reroll();
    expect(total(duck)).toBe(25);                         // +2 × 2 spent
  });

  it('recursive loop retriggers the best die, perDie artifacts included', () => {
    const run = rolled([6, 1, 1, 1, 1], { artifacts: ['overclock', 'recursive'] });
    const res = computeExecute(run.state, ids(run));
    expect(res.total).toBe(16 * 5);                       // (10 + 6) × (1 + 2 + 2)
    const loop = res.events.find((e): e is Extract<ScoreEvent, { t: 'die' }> => e.t === 'die' && e.pass === 'loop');
    expect(loop?.dieId).toBe(run.state.dice[0].id);
  });

  it('cold coffee goes down per execute, is not refilled by shopping, and bins itself after the last drop', () => {
    const run = tough(rolled([1, 1, 1, 1, 1], { artifacts: ['coffee'], scrap: 100 }));
    run.execute(ids(run));
    run.scriptRolls([1, 1, 1, 1, 1]);
    run.roll();
    expect(total(run)).toBe(50);                          // +9 now
    run.state.phase = 'breached';
    run.advance();
    const i = run.state.shop.findIndex(o => o.price <= run.state.scrap && o.kind !== 'artifact');
    expect(run.buy(i).ok).toBe(true);
    expect(run.state.stacks.coffee).toBe(1);

    run.state.stacks.coffee = 9;                          // one mouthful left
    run.state.editions.coffee = 'encrypted';
    run.beginNode();
    tough(run);
    run.scriptRolls([1, 1, 1, 1, 1]);
    run.roll();
    const last = run.execute(ids(run))!;
    expect(last.result.mult).toBe(2);                     // the last +1 still pays
    expect(last.expired).toEqual(['coffee']);
    expect(run.state.artifacts).toEqual([]);
    expect(run.state.stacks.coffee).toBeUndefined();
    expect(run.state.editions.coffee).toBeUndefined();
  });

  it('things that run out sell for what is left of them, and never for nothing', () => {
    const run = new ClassicRun({ artifacts: ['coffee', 'energydrink', 'quantum'], dice: ['battery', 'd6', 'd6', 'd6'], scrap: 0 });
    const s = run.state;
    s.phase = 'shop';
    s.stacks.coffee = 5;                                  // half a mug: 10 / 2 × 0.5
    s.stacks.energydrink = 3;                             // crashed
    s.dice[0].wear = 8;                                   // 7 / 2 × 0.2
    expect(run.sellArtifact('coffee')).toEqual({ ok: true, value: 2 });
    expect(run.sellArtifact('energydrink')).toEqual({ ok: true, value: 1 });
    expect(run.sellArtifact('quantum')).toEqual({ ok: true, value: 9 });
    expect(run.sellDie(s.dice[0].id)).toEqual({ ok: true, value: 1 });
  });

  it('chewed gum sticks within a node and comes loose on the next', () => {
    const run = tough(new ClassicRun({ seed: 'GUM', dice: ['gum', 'd6', 'd6'] }));
    const gum = () => run.state.dice[0].value;
    let floor = 0;
    for (let i = 0; i < run.difficulty.executes - 1; i++) {
      run.roll();
      expect(gum()).toBeGreaterThanOrEqual(floor);
      run.reroll();
      expect(gum()).toBeGreaterThanOrEqual(floor);
      floor = gum();
      run.execute(ids(run));
    }
    // Over many nodes it still rolls low: before, it climbed to 6 and stayed for the whole run.
    const first = new Set<number>();
    for (let n = 0; n < 60; n++) {
      run.beginNode();
      run.roll();
      first.add(gum());
    }
    expect([...first].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('floppy disk caps Bits at 144 after the climb', () => {
    const run = rolled([20, 20, 20, 20, 20, 20, 20, 20], { dice: Array(8).fill('d20'), artifacts: ['floppy'] });
    const res = computeExecute(run.state, ids(run));
    expect(res.events).toContainEqual({ t: 'cap', from: 160, to: 144 });
    expect(res.total).toBe(144 * 3);
  });

  it('ghost, keyboard and a crashed energy drink set executes (v1 session.js beginNode)', () => {
    expect(new ClassicRun({ artifacts: ['ghost'] }).state.executes).toBe(5);
    expect(new ClassicRun({ artifacts: ['keyboard'] }).state.executes).toBe(3);
    expect(new ClassicRun({ artifacts: ['ghost', 'keyboard'] }).state.executes).toBe(4);
    const run = new ClassicRun({ difficulty: 'nation-state', artifacts: ['keyboard', 'energydrink'] });
    run.state.stacks.energydrink = 3;
    run.beginNode();
    expect(run.state.executes).toBe(1);                   // 3 - 1 - 1, floored at 1
  });

  it('energy drink gives x3 for 3 nodes, crashes for the rest of the server, then bins itself on migration', () => {
    // Pick a seed whose server-1 boss (sandbox) does not alter dice payout or survive breach.
    const seed = Array.from({ length: 32 }, (_, i) => `ED${i}`).find(s => bossFor(1, s) === 'sandbox')!;
    const run = new ClassicRun({ seed, artifacts: ['energydrink'] });
    const breachAndNext = () => {
      run.state.enemy.hp = 1;
      run.execute(ids(run));
      const adv = run.advance();
      run.leaveShop();
      return adv;
    };

    // Nodes 1..3: x3 Mult and full executes (4 on pen-tester).
    for (let i = 0; i < 3; i++) {
      expect(run.state.executes).toBe(4);
      expect(ARTIFACTS.energydrink.stackLabel!(run.state)).toBe(`${3 - i} left`);
      run.scriptRolls([1, 1, 1, 1, 1]);
      run.roll();
      expect(total(run)).toBe(15);                        // 5 × 3
      expect(breachAndNext().migrated).toBe(false);
    }

    // Node 4: crashed — -1 Execute, no x3 Mult.
    expect(run.state.node).toBe(4);
    expect(run.state.executes).toBe(3);
    expect(ARTIFACTS.energydrink.stackLabel!(run.state)).toBe('crashed');
    run.scriptRolls([1, 1, 1, 1, 1]);
    run.roll();
    expect(total(run)).toBe(5);                           // no ×3
    expect(breachAndNext().migrated).toBe(false);

    // Node 5: still crashed on same server.
    expect(run.state.node).toBe(5);
    expect(run.state.executes).toBe(3);
    run.scriptRolls([1, 1, 1, 1, 1]);
    run.roll();
    expect(total(run)).toBe(5);

    // Migrating to server 2 bins the empty can: no penalty, no x3, and the bay is free again.
    const adv = breachAndNext();
    expect(adv.migrated).toBe(true);
    expect(adv.expired).toEqual(['energydrink']);
    expect(run.state).toMatchObject({ server: 2, node: 1, artifacts: [], executes: 4 });
    expect(run.state.stacks.energydrink).toBeUndefined();
    run.scriptRolls([1, 1, 1, 1, 1]);
    run.roll();
    expect(total(run)).toBe(5);

    // An older save can still hold an empty one (stack -1): it is binned on load.
    const old = new ClassicRun({ artifacts: ['energydrink', 'quantum'] }).serialize();
    old.state.stacks.energydrink = -1;
    expect(Run.restore(old).state.artifacts).toEqual(['quantum']);
  });

  it('sticky note halves node 1 of every server only', () => {
    const run = new ClassicRun({ artifacts: ['stickynote'] });
    expect(run.state.enemy.max).toBe(20);
    run.state.node = 2;
    run.beginNode();
    expect(run.state.enemy.max).toBe(62);
  });

  it('cache overflow pays +50% on the breach reward (v1 session.js breachReward)', () => {
    const run = new ClassicRun({ artifacts: ['cache'] });
    run.roll();
    run.state.enemy.hp = 1;
    run.execute(ids(run));
    expect(run.breachReward()).toEqual({ reward: 17, interest: 0 }); // round(11 × 1.5)
  });

  it('memory leak drains 5% of the hit per second for 10s', () => {
    const run = tough(rolled([6, 6, 6, 6, 6], { artifacts: ['memleak'] }), 1000);
    const out = run.execute(ids(run))!;
    expect(out.leak).toEqual({ perSecond: 1.5, seconds: 10 });
    expect(run.drainLeak(1)!.damage).toBe(1);             // carry 0.5
    expect(run.drainLeak(1)!.damage).toBe(2);             // carry 2.0
    const rest = run.resolveLeak()!;
    expect(rest.damage).toBe(12);                         // 15 over 10s in all
    expect(run.state.enemy.hp).toBe(1000 - 30 - 15);
    expect(run.state.leak).toBeNull();
  });

  it('memory leak can finish a node after the executes run out, or let the trace land', () => {
    /** Four executes of 3 damage with the firewall at `lastHp` before the last one. */
    const lastStand = (lastHp: number) => {
      const run = new ClassicRun({ seed: 'L', dice: ['d6', 'd6', 'd6'], artifacts: ['memleak'] });
      let out;
      for (let i = 0; i < 4; i++) {
        run.scriptRolls([1, 1, 1]);
        run.roll();
        if (i === 3) run.state.enemy.hp = lastHp;
        out = run.execute(ids(run))!;
      }
      expect(out!.outcome).toBe('leaking');
      expect(out!.moments).toContain('leaking');
      expect(run.state.phase).toBe('leaking');
      expect(run.drainLeak(1)).toMatchObject({ damage: 0, outcome: 'continue' }); // 0.15 carried
      return run;
    };
    const finished = lastStand(4);                        // 1 HP left, the leak has 1.5 in it
    expect(finished.resolveLeak()).toMatchObject({ damage: 1, outcome: 'breached' });
    expect(finished.state.phase).toBe('breached');
    const traced = lastStand(10);                         // 7 HP left: not enough
    expect(traced.resolveLeak()).toMatchObject({ damage: 1, outcome: 'traced' });
    expect(traced.state.phase).toBe('traced');
  });
});

// ---- Editions: v1 src/data/editions.js, src/game/difficulty.js ---------------------

describe('editions (v1 data/editions.js)', () => {
  it('pay inside their slot: bonus, flat, multiplier, late', () => {
    const run = rolled([1, 1, 1, 1, 1], { artifacts: ['paperclip'] });
    run.state.editions.paperclip = 'prismatic';
    expect(total(run)).toBe(15);                          // 5 × (1 + 1) × 1.5
    run.state.editions.paperclip = 'overclocked';
    expect(total(run)).toBe(30);                          // 5 × (1 + 1 + 4)
    const q = rolled([1, 1, 1, 1, 1], { artifacts: ['quantum'] });
    q.state.editions.quantum = 'encrypted';
    expect(total(q)).toBe(70);                            // (5 + 30) × 2
  });

  it('a stamped +Mult is multiplied only by what sits to its right', () => {
    const run = rolled([1, 1, 1, 1, 1], { artifacts: ['paperclip', 'quantum'] });
    run.state.editions.paperclip = 'overclocked';
    expect(total(run)).toBe(60);                          // (1 + 1 + 4) × 2
    run.state.artifacts.reverse();
    expect(total(run)).toBe(35);                          // 1 × 2 + 1 + 4
  });

  it('price, sell value and slots', () => {
    const pen = new ClassicRun({ difficulty: 'pen-tester' }).state;
    const ns = new ClassicRun({ difficulty: 'nation-state' }).state;
    expect(priceOf(pen, 'artifact', 'quantum', 'prismatic')).toBe(50);   // 18 × 2.8
    expect(priceOf(ns, 'artifact', 'quantum', 'prismatic')).toBe(66);    // × 1.3
    expect(sellValueOf(pen, 'artifact', 'quantum', 'prismatic')).toBe(25);
    expect(priceOf(new ClassicRun({ difficulty: 'script-kiddie' }).state, 'artifact', 'paperclip')).toBe(1);
    expect(priceOf(new ClassicRun({ difficulty: 'black-hat' }).state, 'die', 'd6')).toBe(5); // 4.6
    expect(artifactSlots(ns)).toBe(4);
    ns.artifacts.push('paperclip');
    ns.editions.paperclip = 'negative';
    expect(artifactSlots(ns)).toBe(5);
    expect(EDITIONS.negative.slots).toBe(1);
  });

  it('edition chance climbs per server and caps at 42%', () => {
    expect(editionChance(1)).toBeCloseTo(0.12);
    expect(editionChance(3)).toBeCloseTo(0.22);
    expect(editionChance(7)).toBeCloseTo(0.42);
    expect(editionChance(12)).toBeCloseTo(0.42);
  });
});

// ---- Bosses: v1 src/data/bosses.js, src/game/execute.js -------------------------

describe('boss protocols (v1 data/bosses.js)', () => {
  it('has a rule for every boss id', () => {
    expect(Object.keys(BOSSES).sort()).toEqual([...BOSS_IDS].sort());
  });

  it('ANTIVIRUS quarantines one die after every roll and reroll, and it scores nothing', () => {
    const run = tough(onBoss('antivirus'));
    run.scriptRolls([1, 2, 3, 4, 5]);
    run.roll();
    const quarantined = run.state.dice.filter(d => d.quarantined);
    expect(quarantined).toHaveLength(1);
    const [n] = run.takeNotices();
    expect(n).toMatchObject({ kind: 'rule', boss: 'antivirus', rule: 'quarantine', at: 'settle', fired: true, dieIds: [quarantined[0].id] });
    const res = run.execute(ids(run))!.result;
    expect(res.refused).toEqual([{ dieId: quarantined[0].id, reason: 'quarantined' }]);
    expect(res.total).toBe(15 - quarantined[0].value);
    run.roll();
    run.reroll();
    expect(run.state.dice.filter(d => d.quarantined)).toHaveLength(1);
    expect(run.takeNotices().filter(x => x.rule === 'quarantine')).toHaveLength(2);
  });

  it('ANTIVIRUS picks from its own stream: same seed, same victim', () => {
    const victim = () => {
      const run = onBoss('antivirus', { seed: 'AV' });
      run.roll();
      return run.state.dice.findIndex(d => d.quarantined);
    };
    expect(victim()).toBe(victim());
  });

  it('ENCRYPTION KEY: no pair deals 10%, a pair bypasses', () => {
    const run = onBoss('encryption');
    run.scriptRolls([1, 2, 3, 4, 5]);
    run.roll();
    const res = computeExecute(run.state, ids(run));
    expect(res.total).toBe(1);                            // 15 × 0.1
    expect(res.events).toContainEqual(expect.objectContaining({ t: 'effect', source: { kind: 'boss', boss: 'encryption' } }));
    expect(res.notices[0]).toMatchObject({ rule: 'cipher', fired: true });
    run.state.dice[0].value = 2;
    const paired = computeExecute(run.state, ids(run));
    expect(paired.total).toBe(16);
    expect(paired.notices[0]).toMatchObject({ rule: 'cipher-bypassed', fired: false });
  });

  it('AI WATCHDOG absorbs dice showing 3 or less, and says so when they land', () => {
    const run = tough(onBoss('watchdog'));
    run.scriptRolls([1, 2, 3, 4, 5]);
    run.roll();
    const absorbed = ids(run).slice(0, 3);
    expect(run.takeNotices()).toEqual([expect.objectContaining({ rule: 'absorb', at: 'settle', dieIds: absorbed })]);
    expect(run.preview(ids(run)).refused.map(r => r.dieId)).toEqual(absorbed);
    const out = run.execute(ids(run))!;
    expect(out.result.total).toBe(9);
    expect(out.result.events.filter(e => e.t === 'refuse')).toHaveLength(3);
    expect(run.takeNotices()).toEqual([expect.objectContaining({ rule: 'absorb', at: 'execute', dieIds: absorbed })]);
  });

  it('RATE LIMITER lets only the three highest dice score', () => {
    const run = onBoss('ratelimiter');
    run.scriptRolls([2, 6, 3, 5, 4]);
    run.roll();
    const res = computeExecute(run.state, ids(run));
    expect(res.total).toBe(15);
    expect(res.refused.map(r => r.reason)).toEqual(['rate-limited', 'rate-limited']);
    expect(run.takeNotices()[0]).toMatchObject({ rule: 'rate-limit', dieIds: [ids(run)[0], ids(run)[2]] });
  });

  it('PROXY WRAITH rebuilds 12% after every hit it survives', () => {
    const run = onBoss('wraith');
    run.state.enemy.max = 1000;
    run.state.enemy.hp = 500;
    run.scriptRolls([6, 6, 6, 6, 6]);
    run.roll();
    const out = run.execute(ids(run))!;
    expect(out.damage).toBe(30);
    expect(out.regen).toBe(120);
    expect(run.state.enemy.hp).toBe(590);
    expect(run.takeNotices()).toContainEqual(expect.objectContaining({ rule: 'regen', amount: 120 }));
  });

  it('RANSOMWARE VAULT takes 3 scrap per execute, or halves an unpaid one', () => {
    const run = tough(onBoss('ransomware', { scrap: 4 }));
    run.scriptRolls([1, 1, 1, 1, 1], [1, 1, 1, 1, 1]);
    run.roll();
    const paid = run.execute(ids(run))!;
    expect(paid.result.total).toBe(5);
    expect(paid.result.events).toContainEqual({ t: 'fee', boss: 'ransomware', amount: 3 });
    expect(run.state.scrap).toBe(1);
    run.roll();
    const unpaid = run.execute(ids(run))!;
    expect(unpaid.result.total).toBe(2);                  // 5 × 0.5
    expect(run.takeNotices().map(n => n.rule)).toEqual(['ransom', 'ransom-unpaid']);
  });

  it('RANSOMWARE: crypto miner still sees the scrap before the fee (v1 order)', () => {
    const run = tough(onBoss('ransomware', { scrap: 5, artifacts: ['miner'] }));
    run.scriptRolls([1, 1, 1, 1, 1]);
    run.roll();
    expect(run.execute(ids(run))!.result.total).toBe(10);  // +1 Mult from 5 scrap
  });

  it('SANDBOX zeroes ability charges when the node loads', () => {
    const run = onBoss('sandbox', { abilities: ['ddos'] });
    expect(run.state.charges.ddos).toBe(0);
    expect(run.takeNotices()).toEqual([expect.objectContaining({ rule: 'contain', at: 'node' })]);
    run.roll();
    const used = run.useAbility('ddos');
    expect(used).toMatchObject({ ok: false, reason: 'contained' });
    expect(run.takeNotices()).toEqual([expect.objectContaining({ rule: 'contain', at: 'ability' })]);
  });

  it('REVENANT refuses the first killing blow and comes back at 40%', () => {
    const run = onBoss('revenant');
    run.state.enemy.max = 100;
    run.state.enemy.hp = 5;
    run.scriptRolls([6, 6, 6, 6, 6], [6, 6, 6, 6, 6]);
    run.roll();
    const first = run.execute(ids(run))!;
    expect(first.outcome).toBe('continue');
    expect(first.restoredTo).toBe(40);
    expect(first.moments).toContain('restored');
    expect(run.takeNotices()).toContainEqual(expect.objectContaining({ rule: 'restore', amount: 40 }));
    run.roll();
    run.state.enemy.hp = 20;                              // the restore point is spent now
    expect(run.execute(ids(run))!.outcome).toBe('breached');
  });
});

// ---- Abilities: v1 src/data/abilities.js, src/game/turn.js ------------------------

describe('abilities (v1 data/abilities.js)', () => {
  const withAbility = (faces: number[], id: string, opts: RunOptions = {}) =>
    rolled(faces, { abilities: [id], ...opts });

  it('ports all 15, none of which needs a target', () => {
    expect(Object.keys(ABILITIES)).toHaveLength(15);
    const run = new ClassicRun();
    for (const id of Object.keys(ABILITIES)) expect(run.abilityTarget(id)).toBe('none');
  });

  it('BIT SHIFT: +1 on every unlocked die below its max', () => {
    const run = withAbility([1, 6, 3, 2, 5], 'bitshift');
    run.toggleLock(run.state.dice[0].id);
    const res = run.useAbility('bitshift');
    expect(values(run)).toEqual([1, 6, 4, 3, 6]);
    expect(res.ok && res.changes.map(c => c.to)).toEqual([4, 3, 6]);
  });

  it('DEFRAG: +3, capped at the face', () => {
    const run = withAbility([1, 4, 6, 5, 2], 'defrag');
    run.useAbility('defrag');
    expect(values(run)).toEqual([4, 6, 6, 6, 5]);
  });

  it('EXPLOIT: the lowest die goes to its max', () => {
    const run = withAbility([3, 2, 6, 2, 5], 'exploit');
    run.useAbility('exploit');
    expect(values(run)).toEqual([3, 6, 6, 2, 5]);
  });

  it('CLONE: the lowest die that can gain copies the highest, capped at its faces', () => {
    const run = withAbility([2, 11, 5], 'clone', { dice: ['d6', 'd12', 'd6'] });
    run.useAbility('clone');
    expect(values(run)).toEqual([6, 11, 5]);
  });

  it('POLYMORPH and KERNEL EXPLOIT respect each die\'s faces', () => {
    const poly = withAbility([2, 11, 5], 'polymorph', { dice: ['d6', 'd12', 'd6'] });
    poly.useAbility('polymorph');
    expect(values(poly)).toEqual([6, 11, 6]);
    const kx = withAbility([1, 1, 1], 'kexploit', { dice: ['d6', 'd12', 'd8'] });
    kx.useAbility('kexploit');
    expect(values(kx)).toEqual([6, 12, 8]);
    const maxed = withAbility([6, 12, 8], 'kexploit', { dice: ['d6', 'd12', 'd8'] });
    expect(maxed.useAbility('kexploit')).toMatchObject({ ok: false, reason: 'cancelled', message: 'ALL DICE ARE MAXED' });
    expect(maxed.state.charges.kexploit).toBe(1);         // a cancel costs nothing
  });

  it('OVERDRIVE ×2 and SUDO ×4 arm the next execute; a smaller arm is refused', () => {
    const run = withAbility([1, 1, 1, 1, 1], 'sudo', { abilities: ['sudo', 'overdrive'] });
    expect(run.useAbility('sudo')).toMatchObject({ ok: true, armed: { mult: 4, label: 'SUDO' } });
    expect(run.useAbility('overdrive')).toMatchObject({ ok: false, reason: 'cancelled', message: 'SUDO ALREADY ARMED' });
    const res = computeExecute(run.state, ids(run));
    expect(res.total).toBe(20);
    expect(res.events).toContainEqual(expect.objectContaining({ t: 'effect', source: { kind: 'ability', id: 'sudo' } }));
    tough(run).execute(ids(run));
    expect(run.state.overdrive).toBe(1);                  // spent on that execute
  });

  it('DDOS, ROOTKIT, FORK BOMB, DUMPSTER DIVE change the counters', () => {
    const run = withAbility([1, 1, 1, 1, 1], 'ddos', { abilities: ['ddos', 'rootkit', 'forkbomb', 'dumpster'] });
    expect(run.useAbility('ddos')).toMatchObject({ ok: true, rerolls: 2 });
    expect(run.useAbility('rootkit')).toMatchObject({ ok: true, executes: 1 });
    expect(run.useAbility('forkbomb')).toMatchObject({ ok: true, executes: 2 });
    expect(run.state).toMatchObject({ rerolls: 4, executes: 7, maxExecutes: 7 });
    run.state.node = 3;
    expect(run.useAbility('dumpster')).toMatchObject({ ok: true, scrap: 3 });
  });

  it('BLOW ON THE CARTRIDGE rerolls the lowest die by its own rule', () => {
    const run = withAbility([3, 1, 6, 6, 6], 'cartridge');
    const res = run.useAbility('cartridge');
    expect(res.ok && res.changes).toEqual([{ dieId: run.state.dice[1].id, from: 1, to: run.state.dice[1].value }]);
    const loaded = withAbility([4, 6], 'cartridge', { dice: ['loaded', 'd6'] });
    loaded.useAbility('cartridge');
    expect(loaded.state.dice[0].value).toBeGreaterThanOrEqual(4);
  });

  it('PERCUSSIVE MAINTENANCE breaks one die and re-throws the rest, locks and all', () => {
    const run = withAbility([1, 2, 3, 4, 5], 'percussive');
    run.toggleLock(run.state.dice[0].id);
    run.scriptRolls([6, 6, 6, 6]);
    const res = run.useAbility('percussive');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(run.state.dice).toHaveLength(4);
    expect(res.removed).not.toBeNull();
    expect(res.rethrown).toEqual(ids(run));
    expect(values(run)).toEqual([6, 6, 6, 6]);
    expect(run.state.dice.every(d => !d.locked)).toBe(true);
    const small = withAbility([1, 2, 3], 'percussive');
    expect(small.useAbility('percussive')).toMatchObject({ ok: false, reason: 'cancelled' });
  });

  it('TURN IT OFF AND ON AGAIN restores the firewall, executes and rerolls', () => {
    const run = withAbility([1, 1, 1, 1, 1], 'reboot');
    run.execute(ids(run));
    run.scriptRolls([1, 1, 1, 1, 1], [1, 1, 1, 1, 1]);
    run.roll();
    run.reroll();
    const res = run.useAbility('reboot');
    expect(res).toMatchObject({ ok: true, rebooted: true, firewall: { from: 35, to: 40 }, executes: 1, rerolls: 1 });
    expect(run.state).toMatchObject({ executes: 4, rerolls: 2, firstExecute: true });
  });

  it('charges: one per node, refused out of phase or when not owned', () => {
    const run = new ClassicRun({ abilities: ['ddos'] });
    expect(run.useAbility('ddos')).toMatchObject({ ok: false, reason: 'phase' });
    expect(run.useAbility('rootkit')).toMatchObject({ ok: false, reason: 'not-owned' });
    run.roll();
    expect(run.useAbility('ddos').ok).toBe(true);
    expect(run.useAbility('ddos')).toMatchObject({ ok: false, reason: 'no-charges' });
    run.state.node = 2;
    run.beginNode();
    expect(run.state.charges.ddos).toBe(1);
  });
});

// ---- Market: v1 src/game/shop.js ----------------------------------------------

describe('market (v1 game/shop.js)', () => {
  it('opens after a breach with 2 tier-1 artifacts, a die and an ability on server 1', () => {
    const run = toShop();
    expect(run.state.phase).toBe('shop');
    expect(run.state.shop.map(o => o.kind)).toEqual(['artifact', 'artifact', 'die', 'ability']);
    for (const o of run.state.shop) {
      const cat = o.kind === 'artifact' ? ARTIFACTS : o.kind === 'die' ? DICE : ABILITIES;
      expect(cat[o.id].tier).toBe(1);
      expect(o.price).toBe(priceOf(run.state, o.kind, o.id, o.edition));
    }
    expect(new Set(run.state.shop.filter(o => o.kind === 'artifact').map(o => o.id)).size).toBe(2);
  });

  it('offers replay from the seed, however the dice went', () => {
    const a = toShop({ seed: 'SAME' });
    const b = new ClassicRun({ seed: 'SAME' });
    b.roll(); b.reroll(); b.reroll();
    b.state.enemy.hp = 1;
    b.execute(ids(b));
    b.advance();
    expect(b.state.shop).toEqual(a.state.shop);
  });

  it('buying never shifts the dice', () => {
    const shopper = toShop({ seed: 'DICE', scrap: 200 });
    const saver = toShop({ seed: 'DICE', scrap: 200 });
    const i = shopper.state.shop.findIndex(o => o.kind === 'artifact');
    expect(shopper.buy(i).ok).toBe(true);
    shopper.refreshShop();
    shopper.leaveShop(); saver.leaveShop();
    shopper.roll(); saver.roll();
    expect(values(shopper)).toEqual(values(saver));
  });

  it('refresh costs 3, then one more each time this visit', () => {
    const run = toShop({ scrap: 20 });
    const start = run.state.scrap;
    expect(run.refreshCost).toBe(3);
    expect(run.refreshShop()).toBe(true);
    expect(run.refreshCost).toBe(4);
    expect(run.refreshShop()).toBe(true);
    expect(run.state.scrap).toBe(start - 7);
    expect(run.state.shop).toEqual(generateOffers(run.state));
    run.state.scrap = 2;
    expect(run.refreshShop()).toBe(false);
  });

  it('buy and sell: capacity, refunds at half price, the pool floor', () => {
    const run = toShop({ scrap: 500, difficulty: 'nation-state', artifacts: ['paperclip', 'duck', 'cables', 'floppy'] });
    run.state.shop = [
      { kind: 'artifact', id: 'quantum', edition: null, price: 23, sold: false },
      { kind: 'artifact', id: 'hash', edition: 'negative', price: 40, sold: false },
      { kind: 'die', id: 'd8', edition: null, price: 9, sold: false },
    ];
    expect(run.buy(0)).toMatchObject({ ok: false, reason: 'artifact-slots' });
    expect(run.buy(1).ok).toBe(true);                     // NEGATIVE brings its own slot
    expect(run.artifactSlots).toBe(5);
    expect(run.buy(1)).toMatchObject({ ok: false, reason: 'sold' });
    const bought = run.buy(2);
    expect(bought.ok && bought.die?.type).toBe('d8');
    expect(run.sellArtifact('hash')).toEqual({ ok: true, value: 20 }); // floor(round(9 × 3.4 × 1.3) / 2)
    expect(run.state.editions.hash).toBeUndefined();
    while (run.state.dice.length > 3) expect(run.sellDie(run.state.dice[0].id).ok).toBe(true);
    expect(run.sellDie(run.state.dice[0].id)).toMatchObject({ ok: false, reason: 'min-dice' });
    run.state.scrap = 0;
    run.state.shop.push({ kind: 'ability', id: 'ddos', edition: null, price: 7, sold: false });
    expect(run.buy(3)).toMatchObject({ ok: false, reason: 'scrap' });
  });

  it('artifacts are bought with their stack at zero, and sold with it', () => {
    const run = toShop({ scrap: 100 });
    run.state.shop = [{ kind: 'artifact', id: 'blockchain', edition: null, price: 12, sold: false }];
    run.buy(0);
    expect(run.state.stacks.blockchain).toBe(0);
    run.sellArtifact('blockchain');
    expect(run.state.stacks.blockchain).toBeUndefined();
  });

  it('moves artifacts in the row', () => {
    const run = new ClassicRun({ artifacts: ['paperclip', 'quantum', 'botnet'] });
    expect(run.moveArtifact(2, 0)).toBe(true);
    expect(run.state.artifacts).toEqual(['botnet', 'paperclip', 'quantum']);
    expect(run.moveArtifact(0, 9)).toBe(false);
    run.reorderArtifacts(['quantum']);
    expect(run.state.artifacts).toEqual(['quantum', 'botnet', 'paperclip']);
  });

  it('breach reward and interest (v1 session.js breachReward)', () => {
    const run = new ClassicRun();
    run.roll();
    run.state.enemy.hp = 1;
    run.execute(ids(run));
    expect(run.breachReward()).toEqual({ reward: 11, interest: 0 }); // 4 + node 1 + 3 unused × 2
    run.state.scrap = 57;
    expect(run.breachReward().interest).toBe(5);
    Object.assign(run.state, { server: 2, node: 5, executes: 0 });
    run.state.enemy.boss = 'wraith';
    expect(run.breachReward().reward).toBe(29);           // (4 + 5 + 10) × 1.5 = 28.5
  });

  it('migrates after node 5, growing moore and blockchain', () => {
    const run = new ClassicRun({ artifacts: ['moore', 'blockchain', 'energydrink'] });
    run.state.node = 5;
    run.state.phase = 'breached';
    const res = run.advance();
    expect(res.migrated).toBe(true);
    expect(run.state).toMatchObject({ server: 2, node: 1, stacks: { moore: 1, blockchain: 1, energydrink: 1 } });
    expect(run.state.shop.filter(o => o.kind === 'artifact')).toHaveLength(3);
  });

  it('AA BATTERY loses a face per breach and is thrown away when spent', () => {
    const run = new ClassicRun({ dice: ['battery', 'd6', 'd6'] });
    for (let i = 1; i <= 10; i++) {
      run.state.phase = 'breached';
      const res = run.advance();
      run.leaveShop();
      if (i < 10) expect(faceCap(run.state.dice[0])).toBe(10 - i);
      else {
        expect(res.spent.map(d => d.type)).toEqual(['battery']);
        expect(res.added.map(d => d.type)).toEqual(['d6']);   // v2 keeps the pool at MIN_DICE
      }
    }
    // A new one is full, however many the run has been through.
    expect(faceCap(run.addDie('battery'))).toBe(10);
  });
});

// ---- Save / restore, score ----------------------------------------------------

describe('save and restore', () => {
  const play = (run: Run) => {
    run.reroll();
    run.useAbility('cartridge');
    tough(run, 5000).execute(ids(run));
    run.roll();
    run.execute(ids(run));
    run.roll();
    return JSON.stringify(run.state);
  };

  it('resumes a node mid-fight exactly, RNG included', () => {
    const run = new ClassicRun({ seed: 'SAVE', abilities: ['cartridge'], artifacts: ['memleak', 'coffee'] });
    run.roll();
    run.toggleLock(run.state.dice[0].id);
    const saved = JSON.parse(JSON.stringify(run.serialize()));
    const copy = Run.restore(saved);
    expect(JSON.stringify(copy.state)).toBe(JSON.stringify(run.state));
    expect(play(copy)).toBe(play(run));
  });

  it('resumes a boss fight with the boss stream where it was', () => {
    const run = onBoss('antivirus', { seed: 'AVSAVE' });
    run.roll();
    run.reroll();
    const copy = Run.restore(JSON.parse(JSON.stringify(run.serialize())));
    run.reroll(); copy.reroll();
    expect(copy.state.dice.map(d => d.quarantined)).toEqual(run.state.dice.map(d => d.quarantined));
  });

  it('resumes in the market with the same offers and refreshes', () => {
    const run = toShop({ seed: 'SHOPSAVE', scrap: 50 });
    const copy = Run.restore(JSON.parse(JSON.stringify(run.serialize())));
    expect(copy.state.shop).toEqual(run.state.shop);
    run.refreshShop(); copy.refreshShop();
    expect(copy.state.shop).toEqual(run.state.shop);
    run.leaveShop(); copy.leaveShop();
    run.roll(); copy.roll();
    expect(values(copy)).toEqual(values(run));
    expect(copy.state.enemy.name).toBe(run.state.enemy.name);
  });

  it('drops unknown ids and refuses non-saves', () => {
    const saved = new ClassicRun({ artifacts: ['quantum'] }).serialize();
    saved.state.artifacts.push('nonsense');
    saved.state.editions.nonsense = 'prismatic';
    expect(Run.restore(saved).state.artifacts).toEqual(['quantum']);
    expect(() => Run.restore({} as never)).toThrow();
  });
});

describe('run score (v1 game/score.js)', () => {
  it('500 a node, 2500 a server, 10 a scrap, times the threat level', () => {
    const s = { stats: { nodes: 7, scrap: 100, damage: 0, biggest: 0 }, server: 2 };
    expect(runScore({ ...s, difficulty: 'pen-tester' })).toBe(7000);
    expect(runScore({ ...s, difficulty: 'black-hat' })).toBe(14000);
    expect(runScore({ ...s, difficulty: 'script-kiddie' })).toBe(3500);
  });
});

describe('corp voices (v1 data/corps.js)', () => {
  it('has a voice for every corp and every event', () => {
    expect(Object.keys(CORP_VOICES)).toEqual(CORPS.map(c => c.id));
    for (const c of CORPS) {
      expect(CORP_VOICES[c.id].name).toBe(c.name);
      for (const lines of Object.values(CORP_VOICES[c.id].lines)) expect(lines.length).toBeGreaterThan(0);
    }
  });

  it('never repeats the last line, and rations banter', () => {
    const last = CORP_VOICES.helix.lines.weak[0];
    for (let i = 0; i < 20; i++) {
      const r = (i % 10) / 10;
      const line = pickCorpLine('helix', 'weak', () => r * 0.5, last);
      expect(line).not.toBe(last);
    }
    expect(pickCorpLine('helix', 'weak', () => 0.99)).toBeNull();
    expect(pickCorpLine('helix', 'greet', () => 0.99)).not.toBeNull();
    expect(corpName(7)).toBe('OMNIDYNE MK2');
  });
});

describe('narrative, dialogue, hints & bootcamp', () => {
  it('BIG LENNY has distinct paid vs unpaid ransom lines and Dialogue routes ransom-unpaid to ruleUnpaid', () => {
    const paid = BOSS_VOICES.ransomware.lines.rule ?? [];
    const unpaid = BOSS_VOICES.ransomware.lines.ruleUnpaid ?? [];
    expect(unpaid.length).toBeGreaterThanOrEqual(4);
    expect(unpaid.length).toBeLessThanOrEqual(5);
    for (const line of unpaid) expect(paid).not.toContain(line);

    const dlg = new Dialogue();
    dlg.terminal.quiet = true;
    dlg.setBoss('ransomware');
    dlg.observe({ kind: 'notice', notice: { rule: 'ransom-unpaid', fired: true } });
    dlg.terminal.flush();
    const unpaidCaption = dlg.terminal.caption(10);
    expect(unpaidCaption).not.toBeNull();
    expect(unpaid).toContain(unpaidCaption!.text);

    // Paid ransom still routes to rule lines.
    const dlg2 = new Dialogue();
    dlg2.terminal.quiet = true;
    dlg2.setBoss('ransomware');
    dlg2.observe({ kind: 'notice', notice: { rule: 'ransom', fired: true, amount: 3 } });
    dlg2.terminal.flush();
    const paidCaption = dlg2.terminal.caption(10);
    expect(paidCaption).not.toBeNull();
    expect(paid).toContain(paidCaption!.text);
  });

  it('Dialogue.corpSay prints with each corp handle and respects unknown ids', () => {
    const dlg = new Dialogue();
    dlg.terminal.quiet = true;
    expect(dlg.corpSay('not-a-corp', 'greet')).toBe(false);
    for (const corp of CORPS) {
      expect(dlg.corpSay(corp.id, 'greet')).toBe(true);
      dlg.terminal.flush();
      const cap = dlg.terminal.caption(10);
      expect(cap?.tag).toBe(`[${corp.id}]`);
      expect(CORP_VOICES[corp.id].lines.greet).toContain(cap!.text);
    }
  });

  it('HintTracker checkNode, checkShop and checkRoll fire once each, persist, and skip during Boot Camp', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      get length() { return store.size; },
      clear() { store.clear(); },
      getItem(k: string) { return store.has(k) ? store.get(k)! : null; },
      key(i: number) { return [...store.keys()][i] ?? null; },
      removeItem(k: string) { store.delete(k); },
      setItem(k: string, v: string) { store.set(k, String(v)); },
    });
    try {
      const seen: string[] = [];
      const sink = { ghost: (k: string) => { seen.push(k); return true; } };
      let bootActive = true;
      const hints = new HintTracker({ enabled: () => true, isBootCamp: () => bootActive });

      const bossRun = onBoss('watchdog', { dice: ['d6', 'd6', 'coin', 'mirror', 'd6'], artifacts: ['quantum'] });
      bossRun.state.editions.quantum = 'prismatic';

      // Skipped while Boot Camp is active (either via callback or arg).
      expect(hints.checkNode(bossRun, sink)).toEqual([]);
      expect(hints.checkRoll(bossRun, sink)).toEqual([]);
      bootActive = false;
      expect(hints.checkNode(bossRun, sink, true)).toEqual([]);
      expect(seen).toEqual([]);

      // Boss node fires firstBoss + boss.watchdog once each.
      expect(hints.checkNode(bossRun, sink)).toEqual(['firstBoss', 'boss.watchdog']);
      expect(hints.checkNode(bossRun, sink)).toEqual(['firstEdition']);
      expect(hints.hasSeen('firstBoss')).toBe(true);
      expect(hints.hasSeen('boss.watchdog')).toBe(true);
      expect(JSON.parse(store.get(HINT_STORAGE_KEY) ?? '[]')).toEqual(['firstBoss', 'boss.watchdog', 'firstEdition']);

      // Shop checks offers (firstEdition already seen, so firstJunk fires, then firstSpecial).
      const shopRun = toShop();
      shopRun.state.shop = [
        { kind: 'artifact', id: 'quantum', edition: 'encrypted', price: 20, sold: false },
        { kind: 'die', id: 'coin', edition: null, price: 6, sold: false },
        { kind: 'die', id: 'mirror', edition: null, price: 12, sold: false },
      ];
      expect(hints.checkShop(shopRun, sink)).toEqual(['firstJunk']);
      expect(hints.checkShop(shopRun, sink)).toEqual(['firstSpecial']);
      expect(hints.checkShop(shopRun, sink)).toEqual([]);

      // Roll checks settle state: everything already seen so nothing repeats.
      expect(hints.checkRoll(bossRun, sink)).toEqual([]);

      // Fresh instance reloads persisted flags; checkRoll fires firstSpecial on a fresh store.
      const reloaded = new HintTracker({ enabled: () => true });
      expect(reloaded.checkNode(bossRun, sink)).toEqual([]);
      reloaded.clearAll();
      expect(reloaded.checkRoll(bossRun, sink)).toEqual(['firstSpecial']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('BootCamp mirrors GHOST lines into Dialogue and adapts HUD box across narrow & portrait screens', () => {
    const dlg = new Dialogue();
    dlg.terminal.quiet = true;
    const run = new ClassicRun({ difficulty: 'pen-tester', seed: 'BOOTCAMP' });
    const boot = new BootCamp(run, {
      firewallChanged: () => {},
      poolChanged: () => {},
      skipMarket: () => {},
      finish: () => {},
      point: () => {},
    }, dlg);

    boot.update(0.016);
    // Log is queued in terminal (without stealing the bottom caption).
    expect(dlg.terminal.busy).toBe(true);
    dlg.terminal.flush();
    expect(dlg.terminal.caption(10)).toBeNull();

    // Responsive HUD box checks across desktop, narrow, short, and portrait viewports.
    const cases: { vw: number; vh: number; top: number; inMarket: boolean; lines: number }[] = [
      { vw: 640, vh: 360, top: 46, inMarket: false, lines: 3 },
      { vw: 640, vh: 360, top: 256, inMarket: true, lines: 4 },
      { vw: 640, vh: 300, top: 196, inMarket: true, lines: 4 },
      { vw: 440, vh: 360, top: 46, inMarket: false, lines: 3 },
      { vw: 440, vh: 360, top: 256, inMarket: true, lines: 3 },
      { vw: 300, vh: 533, top: 46, inMarket: false, lines: 4 },
      { vw: 300, vh: 533, top: 429, inMarket: true, lines: 4 },
      { vw: 240, vh: 420, top: 316, inMarket: true, lines: 5 },
    ];
    for (const c of cases) {
      const box = bootHudLayout({ vw: c.vw, vh: c.vh, top: c.top, inMarket: c.inMarket, lineCount: c.lines });
      expect(box.x).toBeGreaterThanOrEqual(8);
      expect(box.x + box.w).toBeLessThanOrEqual(c.vw - 8);
      if (c.inMarket) {
        expect(box.labelY).toBeGreaterThanOrEqual(168);      // below market cards (y <= 164)
        expect(box.y + box.h).toBeLessThanOrEqual(c.vh - 44); // above bottom market buttons (vh - 40)
      } else {
        if (box.narrow) expect(box.labelY).toBeGreaterThanOrEqual(60); // below skip button (y <= 58)
        expect(box.y + box.h).toBeLessThanOrEqual(c.vh - 86); // above bottom rig (RIG label at vh - 83)
      }
    }
  });

  it('save/restore mid-battle strictly preserves spent executes, rerolls, HP, breached, and leaking state', () => {
    const run = new ClassicRun({ seed: 'NOFREEEXEC', difficulty: 'pen-tester' });
    const startExecutes = run.state.executes;
    const startHp = run.state.enemy.hp;
    run.scriptRolls([2, 2, 3, 4, 5], [1, 1, 1]);
    run.roll();
    run.toggleLock(run.state.dice[0].id);
    run.toggleLock(run.state.dice[1].id);
    run.reroll();

    const midManip = Run.restore(run.serialize());
    expect(midManip.state.phase).toBe('manip');
    expect(midManip.state.executes).toBe(startExecutes);
    expect(midManip.state.rerolls).toBe(run.state.rerolls);
    expect(midManip.state.dice.map(d => [d.value, d.locked])).toEqual(run.state.dice.map(d => [d.value, d.locked]));

    // Simulate exiting immediately after run.execute() before playback completes.
    const out = midManip.execute(ids(midManip));
    expect(out).not.toBeNull();
    const afterExec = Run.restore(midManip.serialize());
    expect(afterExec.state.executes).toBe(startExecutes - 1);
    expect(afterExec.state.enemy.hp).toBe(midManip.state.enemy.hp);
    expect(afterExec.state.enemy.hp).toBeLessThan(startHp);
    expect(afterExec.state.phase).toBe('ready');

    // Leaking state persists without refunding executes.
    const leakRun = new ClassicRun({ seed: 'LEAKSAVE', difficulty: 'pen-tester', artifacts: ['memleak'] });
    leakRun.state.enemy.hp = 500;
    leakRun.state.enemy.max = 500;
    leakRun.state.executes = 1;
    leakRun.scriptRolls([1, 2, 3, 4, 5]);
    leakRun.roll();
    const leakOut = leakRun.execute(ids(leakRun));
    expect(leakOut?.outcome).toBe('leaking');
    const restoredLeak = Run.restore(leakRun.serialize());
    expect(restoredLeak.state.phase).toBe('leaking');
    expect(restoredLeak.state.executes).toBe(0);
    expect(restoredLeak.state.leak).not.toBeNull();

    // Breached state persists without resetting node.
    const breachRun = new ClassicRun({ seed: 'BREACHSAVE', difficulty: 'pen-tester' });
    breachRun.state.enemy.hp = 1;
    breachRun.scriptRolls([6, 6, 6, 6, 6]);
    breachRun.roll();
    const breachOut = breachRun.execute(ids(breachRun));
    expect(breachOut?.outcome).toBe('breached');
    const restoredBreach = Run.restore(breachRun.serialize());
    expect(restoredBreach.state.phase).toBe('breached');
    expect(restoredBreach.state.enemy.hp).toBe(0);
  });
});
