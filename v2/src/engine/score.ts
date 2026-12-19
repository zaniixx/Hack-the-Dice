/**
 * Run score, for the leaderboards. Ported from v1 (src/game/score.js).
 *
 * Hacking power grows exponentially, so it makes a terrible score: the score
 * is built from things that grow linearly instead (nodes, servers, scrap
 * harvested), so a deeper run always beats a shallower one.
 */
import { difficultyOf } from './difficulty';
import type { RunState } from './types';

export const POINTS_PER_NODE = 500;
export const POINTS_PER_SERVER = 2500;
export const POINTS_PER_SCRAP = 10;

/** The final score, with the threat level's multiplier applied. */
export function runScore(run: Pick<RunState, 'stats' | 'server' | 'difficulty'>): number {
  const base = run.stats.nodes * POINTS_PER_NODE
    + (run.server - 1) * POINTS_PER_SERVER
    + run.stats.scrap * POINTS_PER_SCRAP;
  return Math.round(base * difficultyOf(run.difficulty).scoreMultiplier);
}
