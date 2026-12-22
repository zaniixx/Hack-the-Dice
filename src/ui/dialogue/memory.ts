/**
 * Boss memory: who you have met, beaten, and been traced by. Stored locally
 * (`htd.v2.bosses`) and read at every intro, so a boss that traced you last
 * time opens with its `rematch` line, and one you beat opens with a `grudge`.
 */

export interface BossRecord {
  met: number;
  /** Times the player beat this boss. */
  beaten: number;
  /** Times this boss traced the player. */
  won: number;
  /** How the last fight ended, which picks the opening line. */
  last: 'beaten' | 'won' | null;
}

const KEY = 'htd.v2.bosses';
type Store = Record<string, BossRecord>;

const empty = (): BossRecord => ({ met: 0, beaten: 0, won: 0, last: null });

function load(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Store) : {};
  } catch {
    return {};
  }
}

function save(s: Store): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: memory is per session */ }
}

export const bossMemory = {
  get(id: string): BossRecord {
    return { ...empty(), ...load()[id] };
  },
  /** The player has seen this boss's intro. */
  met(id: string): void {
    const s = load();
    const r = { ...empty(), ...s[id] };
    r.met++;
    s[id] = r;
    save(s);
  },
  /** A fight ended: 'beaten' if the player won, 'won' if the boss traced them. */
  record(id: string, outcome: 'beaten' | 'won'): void {
    const s = load();
    const r = { ...empty(), ...s[id] };
    if (outcome === 'beaten') r.beaten++; else r.won++;
    r.last = outcome;
    s[id] = r;
    save(s);
  },
  /** Overwrite one record (dev gallery, tests). */
  set(id: string, r: Partial<BossRecord>): void {
    const s = load();
    s[id] = { ...empty(), ...s[id], ...r };
    save(s);
  },
  clear(id?: string): void {
    if (!id) { save({}); return; }
    const s = load();
    delete s[id];
    save(s);
  },
};
