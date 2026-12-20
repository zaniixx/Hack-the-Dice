/**
 * Contracts (achievements): all 18 achievements ported from v1
 * (src/data/achievements.js & src/game/achievements.js).
 *
 * Persisted locally under `htd.v2.achievements` as `{ [id]: epochMs }`.
 * Sandboxed or dev-cheated runs never earn achievements.
 */
import { EDITIONS } from '../engine/artifacts';
import { difficultyOf } from '../engine/difficulty';
import { artifactSlots } from '../engine/market';
import { MAX_DICE, MIN_DICE } from '../engine/rules';
import type { Enemy, RunState } from '../engine/types';
import type { RunEndReason } from './api';

export const ACHIEVEMENTS_STORAGE_KEY = 'htd.v2.achievements';

export type AchievementMoment = 'execute' | 'breach' | 'server' | 'run';

export const Moment: Record<'EXECUTE' | 'BREACH' | 'SERVER' | 'RUN', AchievementMoment> = {
  EXECUTE: 'execute',
  BREACH: 'breach',
  SERVER: 'server',
  RUN: 'run',
};

export interface AchievementContext {
  run: RunState;
  /** Final execute hacking power (at 'execute'). */
  total?: number;
  /** Enemy targeted (defaults to run.enemy). */
  enemy?: Enemy;
  /** True when this execute breached the firewall. */
  killed?: boolean;
  /** True when this was the first execute on the node (defaults to run.firstExecute). */
  firstExecute?: boolean;
  /** True when the breached node was a boss protocol (defaults to Boolean(enemy.boss)). */
  wasBoss?: boolean;
  /** Rerolls remaining on this execute (defaults to run.rerolls). */
  rerollsLeft?: number;
  /** Rerolls granted per execute by threat level (defaults to difficultyOf(run.difficulty).rerolls). */
  rerollsAllowed?: number;
  /** Total artifact slots available including NEGATIVE editions (defaults to artifactSlots(run)). */
  slots?: number;
  /** Why the run ended (at 'run'). */
  reason?: RunEndReason;
  /** Sandboxed or dev-cheated runs earn nothing. */
  sandboxed?: boolean;
  cheated?: boolean;
}

interface NormalizedContext {
  run: RunState;
  total: number;
  enemy: Enemy;
  killed: boolean;
  firstExecute: boolean;
  wasBoss: boolean;
  rerollsLeft: number;
  rerollsAllowed: number;
  slots: number;
  reason?: RunEndReason;
}

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  at: AchievementMoment;
  secret?: boolean;
  test: (ctx: NormalizedContext) => boolean;
}

const EDITION_COUNT = Object.keys(EDITIONS).length;

const editionsWorn = (run: RunState): number =>
  new Set(Object.values(run.editions ?? {}).filter(Boolean)).size;

export const ACHIEVEMENTS: Record<string, AchievementDef> = {
  // ---- Getting going -------------------------------------------------------
  firstblood: {
    id: 'firstblood',
    name: 'FIRST BLOOD',
    desc: 'Breach a node.',
    at: 'breach',
    test: () => true,
  },
  protocol: {
    id: 'protocol',
    name: 'PROTOCOL BROKEN',
    desc: 'Beat a boss protocol.',
    at: 'breach',
    test: ({ wasBoss }) => wasBoss,
  },

  // ---- Numbers -------------------------------------------------------------
  seven: {
    id: 'seven',
    name: 'SEVEN FIGURES',
    desc: 'Land 1,000,000 hacking power in one Execute.',
    at: 'execute',
    test: ({ total }) => total >= 1e6,
  },
  ten: {
    id: 'ten',
    name: 'TEN DIGITS',
    desc: 'Land 1,000,000,000 in one Execute.',
    at: 'execute',
    test: ({ total }) => total >= 1e9,
  },
  overkill: {
    id: 'overkill',
    name: 'OVERKILL',
    desc: 'Hit a firewall for ten times everything it had.',
    at: 'execute',
    secret: true,
    test: ({ total, enemy }) => Boolean(enemy && enemy.max > 0 && total >= enemy.max * 10),
  },

  // ---- Playing it differently ----------------------------------------------
  oneshot: {
    id: 'oneshot',
    name: 'ONE AND DONE',
    desc: 'Destroy a boss protocol with a single Execute.',
    at: 'execute',
    test: ({ killed, firstExecute, enemy }) => Boolean(killed && firstExecute && enemy?.boss),
  },
  nonotes: {
    id: 'nonotes',
    name: 'NO NOTES',
    desc: 'Breach a node without spending a reroll.',
    at: 'breach',
    test: ({ rerollsLeft, rerollsAllowed }) => rerollsAllowed > 0 && rerollsLeft >= rerollsAllowed,
  },
  lastgasp: {
    id: 'lastgasp',
    name: 'LAST GASP',
    desc: 'Breach a node on your final Execute.',
    at: 'breach',
    test: ({ run }) => run.executes <= 0,
  },
  baremetal: {
    id: 'baremetal',
    name: 'BARE METAL',
    desc: 'Clear a whole server with no cyberartifacts installed.',
    at: 'server',
    test: ({ run }) => run.artifacts.length === 0,
  },
  threedice: {
    id: 'threedice',
    name: 'THREE IS ENOUGH',
    desc: `Reach server 3 carrying only ${MIN_DICE} dice.`,
    at: 'server',
    test: ({ run }) => run.server >= 3 && run.dice.length <= MIN_DICE,
  },

  // ---- Collecting ----------------------------------------------------------
  fullrig: {
    id: 'fullrig',
    name: 'EVERY SLOT',
    desc: 'Fill every cyberartifact slot you have.',
    at: 'breach',
    test: ({ run, slots }) => slots > 0 && run.artifacts.length >= slots,
  },
  fullset: {
    id: 'fullset',
    name: 'FULL SET',
    desc: 'Carry all four editions at once.',
    at: 'breach',
    test: ({ run }) => editionsWorn(run) >= EDITION_COUNT,
  },
  bigpool: {
    id: 'bigpool',
    name: 'MAXED OUT',
    desc: `Carry the largest pool the rig takes - ${MAX_DICE} dice.`,
    at: 'breach',
    test: ({ run }) => run.dice.length >= MAX_DICE,
  },
  liquidity: {
    id: 'liquidity',
    name: 'LIQUIDITY',
    desc: 'Hold 1,000 data scrap at once.',
    at: 'breach',
    test: ({ run }) => run.scrap >= 1000,
  },

  // ---- Knowing when to stop ------------------------------------------------
  cashedout: {
    id: 'cashedout',
    name: 'CASHED OUT',
    desc: 'Walk away from a run with ten nodes breached, instead of being traced.',
    at: 'run',
    test: ({ run, reason }) => reason === 'abandoned' && run.stats.nodes >= 10,
  },

  // ---- Going deep ----------------------------------------------------------
  nomargin: {
    id: 'nomargin',
    name: 'NO MARGIN',
    desc: 'Reach server 5 as a NATION STATE.',
    at: 'server',
    test: ({ run }) => run.server >= 5 && run.difficulty === 'nation-state',
  },
  deeprun: {
    id: 'deeprun',
    name: 'DEEP RUN',
    desc: 'Reach server 10.',
    at: 'server',
    test: ({ run }) => run.server >= 10,
  },
  fullsweep: {
    id: 'fullsweep',
    name: 'FULL SWEEP',
    desc: 'Beat all eight boss protocols in a single run.',
    at: 'server',
    test: ({ run }) => run.server > 8,
  },
};

export const ACHIEVEMENT_IDS = Object.keys(ACHIEVEMENTS);
export const ACHIEVEMENT_LIST: AchievementDef[] = ACHIEVEMENT_IDS.map(id => ACHIEVEMENTS[id]);

function loadUnlocked(): Record<string, number> {
  try {
    const raw = localStorage.getItem(ACHIEVEMENTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [id, at] of Object.entries(parsed as Record<string, unknown>)) {
      if (Object.prototype.hasOwnProperty.call(ACHIEVEMENTS, id) && typeof at === 'number' && Number.isFinite(at)) {
        out[id] = at;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveUnlocked(unlocked: Record<string, number>): void {
  try {
    localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify(unlocked));
  } catch {
    // Storage disabled or full.
  }
}

export function getUnlockedAchievements(): Record<string, number> {
  return loadUnlocked();
}

export function isAchievementUnlocked(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(loadUnlocked(), id);
}

export function unlockedCount(): number {
  return Object.keys(loadUnlocked()).length;
}

export function clearAchievements(): void {
  saveUnlocked({});
}

export function grantAllAchievements(): void {
  const unlocked = loadUnlocked();
  const now = Date.now();
  for (const id of ACHIEVEMENT_IDS) unlocked[id] = unlocked[id] || now;
  saveUnlocked(unlocked);
}

function normalizeContext(ctx: AchievementContext): NormalizedContext {
  const enemy = ctx.enemy ?? ctx.run.enemy;
  return {
    run: ctx.run,
    total: ctx.total ?? 0,
    enemy,
    killed: Boolean(ctx.killed),
    firstExecute: ctx.firstExecute ?? ctx.run.firstExecute,
    wasBoss: ctx.wasBoss ?? Boolean(enemy?.boss),
    rerollsLeft: ctx.rerollsLeft ?? ctx.run.rerolls,
    rerollsAllowed: ctx.rerollsAllowed ?? difficultyOf(ctx.run.difficulty).rerolls,
    slots: ctx.slots ?? artifactSlots(ctx.run),
    reason: ctx.reason,
  };
}

/**
 * Evaluate all achievements scheduled for `moment`, persist any newly unlocked
 * ones, and return their definitions for toast notifications.
 */
export function checkAchievements(moment: AchievementMoment, ctx: AchievementContext): AchievementDef[] {
  if (!ctx?.run || ctx.sandboxed || ctx.cheated) return [];

  const unlocked = loadUnlocked();
  const normalized = normalizeContext(ctx);
  const newlyUnlocked: AchievementDef[] = [];
  let changed = false;

  for (const def of ACHIEVEMENT_LIST) {
    if (def.at !== moment || Object.prototype.hasOwnProperty.call(unlocked, def.id)) continue;
    let passed = false;
    try {
      passed = Boolean(def.test(normalized));
    } catch {
      passed = false;
    }
    if (passed) {
      unlocked[def.id] = Date.now();
      newlyUnlocked.push(def);
      changed = true;
    }
  }

  if (changed) saveUnlocked(unlocked);
  return newlyUnlocked;
}
