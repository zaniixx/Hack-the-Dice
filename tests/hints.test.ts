import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BootCamp } from '../src/app/bootcamp';
import { HINT_STORAGE_KEY, HintTracker, type HintSink } from '../src/app/hints';
import { Run } from '../src/engine/run';
import type { Offer } from '../src/engine/types';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() { return store.size; },
    clear() { store.clear(); },
    getItem(key: string) { return store.has(key) ? store.get(key)! : null; },
    key(index: number) { return [...store.keys()][index] ?? null; },
    removeItem(key: string) { store.delete(key); },
    setItem(key: string, value: string) { store.set(key, String(value)); },
  };
}

function makeSink(accept = true): { sink: HintSink; keys: string[]; ghost: ReturnType<typeof vi.fn> } {
  const keys: string[] = [];
  const ghost = vi.fn((key: string) => {
    if (!accept) return false;
    keys.push(key);
    return true;
  });
  return { sink: { ghost }, keys, ghost };
}

function makeShopRun(offers: Offer[], scrap = 20): Run {
  const run = new Run({ seed: 'HINTS' });
  run.state.phase = 'shop';
  run.state.scrap = scrap;
  run.state.shop = offers;
  return run;
}

describe('HintTracker', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fires each persisted hint once and persists across HintTracker instances', () => {
    const { sink, keys } = makeSink();
    const first = new HintTracker({ enabled: () => true });

    expect(first.trigger('firstBoss', sink)).toBe(true);
    expect(first.trigger('firstBoss', sink)).toBe(false);
    expect(keys).toEqual(['firstBoss']);

    const stored = JSON.parse(localStorage.getItem(HINT_STORAGE_KEY) ?? '[]');
    expect(stored).toEqual(['firstBoss']);

    // A fresh instance reads the persisted key and suppresses duplicates.
    const second = new HintTracker({ enabled: () => true });
    expect(second.trigger('firstBoss', sink)).toBe(false);
    expect(second.trigger('firstJunk', sink)).toBe(true);
    expect(keys).toEqual(['firstBoss', 'firstJunk']);

    const storedAfter = JSON.parse(localStorage.getItem(HINT_STORAGE_KEY) ?? '[]');
    expect(new Set(storedAfter)).toEqual(new Set(['firstBoss', 'firstJunk']));
  });

  it('clears persisted hints on clearAll()', () => {
    const { sink } = makeSink();
    const tracker = new HintTracker({ enabled: () => true });

    expect(tracker.trigger('firstSpecial', sink)).toBe(true);
    expect(localStorage.getItem(HINT_STORAGE_KEY)).not.toBeNull();

    tracker.clearAll();
    expect(localStorage.getItem(HINT_STORAGE_KEY)).toBeNull();

    const reloaded = new HintTracker({ enabled: () => true });
    expect(reloaded.trigger('firstSpecial', sink)).toBe(true);
  });

  it('falls back gracefully when localStorage is unavailable or throws', () => {
    vi.stubGlobal('localStorage', undefined);
    const { sink } = makeSink();
    const noStorage = new HintTracker({ enabled: () => true });

    expect(noStorage.trigger('firstBoss', sink)).toBe(true);
    expect(noStorage.trigger('firstBoss', sink)).toBe(false);

    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    });
    const throwing = new HintTracker({ enabled: () => true });
    expect(throwing.trigger('firstEdition', sink)).toBe(true);
    expect(() => throwing.clearAll()).not.toThrow();
  });

  it('never fires any hint when enabled() returns false', () => {
    const { sink, ghost } = makeSink();
    const tracker = new HintTracker({ enabled: () => false });

    const run = new Run({
      seed: 'OFF',
      dice: ['d6', 'd6', 'coin', 'mirror', 'd6'],
      artifacts: ['paperclip', 'quantum'],
    });
    run.state.enemy.boss = 'watchdog';
    run.state.editions.quantum = 'prismatic';
    run.state.executes = 1;
    run.state.phase = 'ready';

    expect(tracker.trigger('firstBoss', sink)).toBe(false);
    expect(tracker.observeNode(run, sink)).toEqual([]);
    expect(tracker.observeBossIntroDone('watchdog', sink)).toBe(false);
    expect(tracker.observeTurn(run, sink)).toBe(false);

    const shopRun = makeShopRun([
      { kind: 'artifact', id: 'paperclip', edition: 'encrypted', price: 5, sold: false },
    ], 50);
    expect(tracker.observeMarket(shopRun, sink)).toEqual([]);
    expect(tracker.tickMarket(20, shopRun, sink)).toBe(false);

    expect(ghost).not.toHaveBeenCalled();
  });

  it('enforces priority ordering and fires at most one hint per observeNode call', () => {
    const { sink, keys } = makeSink();
    const tracker = new HintTracker({ enabled: () => true });

    const run = new Run({
      seed: 'PRIO',
      dice: ['d6', 'd6', 'd6', 'coin', 'mirror'],
      artifacts: ['quantum'],
    });
    run.state.enemy.boss = 'antivirus';
    run.state.editions.quantum = 'overclocked';

    // Priority: firstBoss > firstEdition > firstJunk > firstSpecial
    expect(tracker.observeNode(run, sink)).toEqual(['firstBoss']);
    expect(tracker.observeNode(run, sink)).toEqual(['firstEdition']);
    expect(tracker.observeNode(run, sink)).toEqual(['firstJunk']);
    expect(tracker.observeNode(run, sink)).toEqual(['firstSpecial']);
    expect(tracker.observeNode(run, sink)).toEqual([]);
    expect(keys).toEqual(['firstBoss', 'firstEdition', 'firstJunk', 'firstSpecial']);
  });

  it('detects junk artifacts and all configured special and junk dice in observeNode', () => {
    const { sink } = makeSink();

    // Junk artifact without junk dice
    const junkArtRun = new Run({ seed: 'JA', artifacts: ['duck'] });
    const t1 = new HintTracker({ enabled: () => true });
    expect(t1.observeNode(junkArtRun, sink)).toEqual(['firstJunk']);

    // Each special die triggers firstSpecial
    for (const die of ['mirror', 'chrono', 'qubit', 'tesseract', 'daemon', 'nova']) {
      localStorage.clear();
      const t = new HintTracker({ enabled: () => true });
      const r = new Run({ seed: 'SP', dice: ['d6', 'd6', 'd6', 'd6', die] });
      expect(t.observeNode(r, sink)).toEqual(['firstSpecial']);
    }

    // Each junk die triggers firstJunk
    for (const die of ['coin', 'lego', 'battery', 'gum']) {
      localStorage.clear();
      const t = new HintTracker({ enabled: () => true });
      const r = new Run({ seed: 'JK', dice: ['d6', 'd6', 'd6', 'd6', die] });
      expect(t.observeNode(r, sink)).toEqual(['firstJunk']);
    }
  });

  it('triggers boss.<id> once ever via observeBossIntroDone', () => {
    const { sink, keys } = makeSink();
    const tracker = new HintTracker({ enabled: () => true });

    expect(tracker.observeBossIntroDone('watchdog', sink)).toBe(true);
    expect(tracker.observeBossIntroDone('watchdog', sink)).toBe(false);

    // Persists across instances, while other bosses still trigger once.
    const next = new HintTracker({ enabled: () => true });
    expect(next.observeBossIntroDone('watchdog', sink)).toBe(false);
    expect(next.observeBossIntroDone('wraith', sink)).toBe(true);
    expect(keys).toEqual(['boss.watchdog', 'boss.wraith']);
  });

  it('detects edition and junk offers in observeMarket', () => {
    const { sink, keys } = makeSink();
    const tracker = new HintTracker({ enabled: () => true });

    const shopRun = makeShopRun([
      { kind: 'artifact', id: 'quantum', edition: 'negative', price: 30, sold: false },
      { kind: 'die', id: 'gum', edition: null, price: 10, sold: false },
    ]);

    expect(tracker.observeMarket(shopRun, sink)).toEqual(['firstEdition']);
    expect(tracker.observeMarket(shopRun, sink)).toEqual(['firstJunk']);
    expect(tracker.observeMarket(shopRun, sink)).toEqual([]);
    expect(keys).toEqual(['firstEdition', 'firstJunk']);
  });

  it('triggers marketIdle after 12s only when affordable and once per market visit', () => {
    const { sink, keys } = makeSink();
    const tracker = new HintTracker({ enabled: () => true });

    const offers: Offer[] = [
      { kind: 'die', id: 'amp', edition: null, price: 10, sold: false },
      { kind: 'artifact', id: 'overclock', edition: null, price: 15, sold: false },
    ];

    // Cannot afford any offer: does not trigger even after 20s.
    const brokeRun = makeShopRun(offers.map(o => ({ ...o })), 5);
    tracker.observeMarket(brokeRun, sink);
    expect(tracker.tickMarket(20, brokeRun, sink)).toBe(false);

    // All affordable offers are sold: does not trigger.
    const soldRun = makeShopRun([
      { kind: 'die', id: 'amp', edition: null, price: 10, sold: true },
      { kind: 'artifact', id: 'overclock', edition: null, price: 30, sold: false },
    ], 15);
    tracker.observeMarket(soldRun, sink);
    expect(tracker.tickMarket(15, soldRun, sink)).toBe(false);

    // Affordable unsold offer: fires at >= 12s, and only once this visit.
    const shopRun = makeShopRun(offers.map(o => ({ ...o })), 12);
    tracker.observeMarket(shopRun, sink);
    expect(tracker.tickMarket(6, shopRun, sink)).toBe(false);
    expect(tracker.tickMarket(5.9, shopRun, sink)).toBe(false);
    expect(tracker.tickMarket(0.2, shopRun, sink)).toBe(true);
    expect(tracker.tickMarket(20, shopRun, sink)).toBe(false);
    expect(keys).toEqual(['marketIdle']);

    // Entering a new market resets the per-visit timer and allows marketIdle again.
    tracker.observeMarket(shopRun, sink);
    expect(tracker.tickMarket(11.9, shopRun, sink)).toBe(false);
    expect(tracker.tickMarket(0.1, shopRun, sink)).toBe(true);
    expect(keys).toEqual(['marketIdle', 'marketIdle']);
  });

  it('triggers lastExecute once per run in ready phase and resets on resetRun()', () => {
    const { sink, keys } = makeSink();
    const tracker = new HintTracker({ enabled: () => true });
    const run = new Run({ seed: 'LAST' });

    // Not on last execute
    run.state.executes = 2;
    run.state.phase = 'ready';
    expect(tracker.observeTurn(run, sink)).toBe(false);

    // Wrong phase
    run.state.executes = 1;
    run.state.phase = 'manip';
    expect(tracker.observeTurn(run, sink)).toBe(false);

    // Executes === 1 in ready phase: fires once
    run.state.phase = 'ready';
    expect(tracker.observeTurn(run, sink)).toBe(true);
    expect(tracker.observeTurn(run, sink)).toBe(false);
    expect(keys).toEqual(['lastExecute']);

    // Not persisted to localStorage
    expect(localStorage.getItem(HINT_STORAGE_KEY)).toBeNull();

    // Resets for a new run
    tracker.resetRun();
    expect(tracker.observeTurn(run, sink)).toBe(true);
    expect(keys).toEqual(['lastExecute', 'lastExecute']);
  });
});

describe('BootCamp onGhostLine hook', () => {
  it('invokes onGhostLine whenever BootCamp begins speaking a GHOST line', () => {
    const run = new Run({ difficulty: 'pen-tester', seed: 'BOOTCAMP' });
    const spoken: string[] = [];
    const boot = new BootCamp(run, {
      firewallChanged: () => {},
      poolChanged: () => {},
      skipMarket: () => {},
      finish: () => {},
      point: () => {},
      onGhostLine: text => spoken.push(text),
    });

    expect(spoken).toEqual([]);
    boot.update(0.016);
    expect(spoken.length).toBe(1);
    expect(spoken[0]).toContain('GHOST');

    // Advancing finishes typing, then clears the line so the next update speaks line 2.
    boot.advance();
    boot.advance();
    boot.update(0.016);
    expect(spoken.length).toBe(2);
  });
});
