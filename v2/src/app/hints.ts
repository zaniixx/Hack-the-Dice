/**
 * Contextual GHOST hints: one-time tactical callouts triggered as the player
 * encounters bosses, editions, junk gear, special dice, market stalls, or a
 * final execute.
 *
 * Seen hint keys persist in localStorage under `htd.v2.hints` (with graceful
 * fallback when storage is unavailable). Per-run and per-market-visit cues
 * (`lastExecute`, `marketIdle`) are tracked in memory instead of locked out
 * forever. All hints stay quiet when `getSettings().hints === false`.
 */
import { ARTIFACTS } from '../engine/artifacts';
import type { Run } from '../engine/run';
import { getSettings } from './settings';

export const HINT_STORAGE_KEY = 'htd.v2.hints';

const SPECIAL_DICE = new Set(['mirror', 'chrono', 'qubit', 'tesseract', 'daemon', 'nova']);
const JUNK_DICE = new Set(['coin', 'lego', 'battery', 'gum', 'loaded', 'fuzzy']);
const MARKET_IDLE_SECONDS = 12;

export interface HintSink {
  ghost(key: string): boolean;
}

export interface HintTrackerOptions {
  /** Override whether hints are enabled (defaults to `getSettings().hints`). */
  enabled?: () => boolean;
  /** Return true while Boot Camp is active so contextual hints stay quiet during the tutorial. */
  isBootCamp?: () => boolean;
}

function loadSeen(): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set();
    const raw = localStorage.getItem(HINT_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string'));
  } catch {
    return new Set();
  }
}

function saveSeen(seen: ReadonlySet<string>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(HINT_STORAGE_KEY, JSON.stringify([...seen]));
  } catch {
    /* private mode or storage unavailable */
  }
}

function clearStoredSeen(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(HINT_STORAGE_KEY);
  } catch {
    /* private mode or storage unavailable */
  }
}

export class HintTracker {
  private seen: Set<string>;
  private readonly isEnabled: () => boolean;
  private readonly isBootCamp: () => boolean;
  private lastExecuteFired = false;
  private marketIdle = 0;
  private marketIdleFired = false;

  constructor(opts: HintTrackerOptions = {}) {
    this.isEnabled = opts.enabled ?? (() => getSettings().hints);
    this.isBootCamp = opts.isBootCamp ?? (() => false);
    this.seen = loadSeen();
  }

  private canFire(bootActive = false): boolean {
    return !bootActive && !this.isBootCamp() && this.isEnabled();
  }

  /** Whether a persisted hint key has already been recorded. */
  hasSeen(key: string): boolean {
    return this.seen.has(key);
  }

  /** Fire a one-time persisted hint if enabled, not in Boot Camp, and not yet seen. */
  trigger(key: string, sink: HintSink, bootActive = false): boolean {
    if (!this.canFire(bootActive) || this.seen.has(key)) return false;
    if (!sink.ghost(key)) return false;
    this.seen.add(key);
    saveSeen(this.seen);
    return true;
  }

  /**
   * Check a newly loaded node (or after a boss intro) for one-time hints:
   * on boss nodes fires `firstBoss` and `boss.<bossId>` once each; otherwise
   * checks owned rig/pool for `firstEdition`, `firstJunk`, `firstSpecial`.
   */
  checkNode(run: Run, dialogue: HintSink, bootActive = false): string[] {
    if (!this.canFire(bootActive)) return [];
    const s = run.state;
    const fired: string[] = [];

    if (s.enemy.boss) {
      if (this.trigger('firstBoss', dialogue, bootActive)) fired.push('firstBoss');
      if (this.trigger(`boss.${s.enemy.boss}`, dialogue, bootActive)) fired.push(`boss.${s.enemy.boss}`);
      if (fired.length) return fired;
    }

    const candidates: string[] = [];
    if (Object.keys(s.editions).length > 0) candidates.push('firstEdition');
    if (s.dice.some(d => JUNK_DICE.has(d.type)) || s.artifacts.some(id => Boolean(ARTIFACTS[id]?.junk))) {
      candidates.push('firstJunk');
    }
    if (s.dice.some(d => SPECIAL_DICE.has(d.type))) candidates.push('firstSpecial');

    for (const key of candidates) {
      if (this.trigger(key, dialogue, bootActive)) return [key];
    }
    return [];
  }

  /**
   * Check market offers on entry (or refresh) for one-time hints
   * (`firstEdition` > `firstJunk` > `firstSpecial`) and reset the visit idle timer.
   */
  checkShop(run: Run, dialogue: HintSink, bootActive = false): string[] {
    this.marketIdle = 0;
    this.marketIdleFired = false;
    if (!this.canFire(bootActive)) return [];

    const offers = run.state.shop;
    const candidates: string[] = [];
    if (offers.some(o => Boolean(o.edition))) candidates.push('firstEdition');
    if (offers.some(o => (o.kind === 'die' && JUNK_DICE.has(o.id)) || (o.kind === 'artifact' && Boolean(ARTIFACTS[o.id]?.junk)))) {
      candidates.push('firstJunk');
    }
    if (offers.some(o => o.kind === 'die' && SPECIAL_DICE.has(o.id))) {
      candidates.push('firstSpecial');
    }

    for (const key of candidates) {
      if (this.trigger(key, dialogue, bootActive)) return [key];
    }
    return [];
  }

  /**
   * Check a settled roll for one-time hints on the player's active pool and rig
   * (`firstSpecial` > `firstJunk` > `firstEdition`).
   */
  checkRoll(run: Run, dialogue: HintSink, bootActive = false): string[] {
    if (!this.canFire(bootActive)) return [];
    const s = run.state;
    const candidates: string[] = [];

    if (s.dice.some(d => SPECIAL_DICE.has(d.type))) candidates.push('firstSpecial');
    if (s.dice.some(d => JUNK_DICE.has(d.type)) || s.artifacts.some(id => Boolean(ARTIFACTS[id]?.junk))) {
      candidates.push('firstJunk');
    }
    if (Object.keys(s.editions).length > 0) candidates.push('firstEdition');

    for (const key of candidates) {
      if (this.trigger(key, dialogue, bootActive)) return [key];
    }
    return [];
  }

  /**
   * Inspect a newly entered node and fire at most one contextual hint in
   * priority order: `firstBoss` > `firstEdition` > `firstJunk` > `firstSpecial`.
   */
  observeNode(run: Run, sink: HintSink): string[] {
    if (!this.canFire()) return [];
    const s = run.state;
    const candidates: string[] = [];

    if (s.enemy.boss) candidates.push('firstBoss');
    if (Object.keys(s.editions).length > 0) candidates.push('firstEdition');
    if (s.dice.some(d => JUNK_DICE.has(d.type)) || s.artifacts.some(id => Boolean(ARTIFACTS[id]?.junk))) {
      candidates.push('firstJunk');
    }
    if (s.dice.some(d => SPECIAL_DICE.has(d.type))) candidates.push('firstSpecial');

    for (const key of candidates) {
      if (this.trigger(key, sink)) return [key];
    }
    return [];
  }

  /** Fire GHOST's tactical intel for a specific boss once ever after its intro. */
  observeBossIntroDone(bossId: string, sink: HintSink): boolean {
    if (!bossId) return false;
    return this.trigger(`boss.${bossId}`, sink);
  }

  /**
   * Inspect market offers on entry and reset the per-visit idle timer.
   * Fires at most one hint (`firstEdition` > `firstJunk`).
   */
  observeMarket(run: Run, sink: HintSink): string[] {
    this.marketIdle = 0;
    this.marketIdleFired = false;
    if (!this.canFire()) return [];

    const offers = run.state.shop;
    const candidates: string[] = [];
    if (offers.some(o => Boolean(o.edition))) candidates.push('firstEdition');
    if (offers.some(o => (o.kind === 'die' && JUNK_DICE.has(o.id)) || (o.kind === 'artifact' && Boolean(ARTIFACTS[o.id]?.junk)))) {
      candidates.push('firstJunk');
    }

    for (const key of candidates) {
      if (this.trigger(key, sink)) return [key];
    }
    return [];
  }

  /**
   * Advance the market idle timer. After 12s while the player can afford at
   * least one unsold offer, nudges via `marketIdle` once per market visit.
   */
  tickMarket(dt: number, run: Run, sink: HintSink): boolean {
    if (!this.canFire() || this.marketIdleFired) return false;
    if (run.state.phase !== 'shop') return false;
    const canAfford = run.state.shop.some(o => !o.sold && run.state.scrap >= o.price);
    if (!canAfford) return false;
    this.marketIdle += Math.max(0, dt);
    if (this.marketIdle < MARKET_IDLE_SECONDS) return false;
    if (!sink.ghost('marketIdle')) return false;
    this.marketIdleFired = true;
    return true;
  }

  /** Fire `lastExecute` once per run when entering the final execute in `ready`. */
  observeTurn(run: Run, sink: HintSink): boolean {
    if (!this.canFire() || this.lastExecuteFired) return false;
    if (run.state.executes !== 1 || run.state.phase !== 'ready') return false;
    if (!sink.ghost('lastExecute')) return false;
    this.lastExecuteFired = true;
    return true;
  }

  /** Clear per-run and per-visit in-memory flags (for starting a new run). */
  resetRun(): void {
    this.lastExecuteFired = false;
    this.marketIdle = 0;
    this.marketIdleFired = false;
  }

  /** Clear all persisted hints from memory and localStorage. */
  clearAll(): void {
    this.seen.clear();
    this.resetRun();
    clearStoredSeen();
  }
}
