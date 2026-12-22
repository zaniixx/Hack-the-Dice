/**
 * Dice patterns, after Yacht (the public-domain dice game that rolls, keeps
 * and rerolls exactly the way this one does). The scoring dice are read for
 * the patterns below, and ONLY THE BEST ONE PAYS: +Mult, added before the rig
 * resolves, so the artifacts' ×Mult multiplies it.
 *
 * Two twists keep it this game's own:
 *
 *   Exploits mature.  A pattern that lands the breaching hit levels up
 *                     (to MAX_LEVEL), paying more for the rest of the run.
 *                     You level what you actually win with; nothing is bought.
 *   Signatures.       The firewall learns. Each time a pattern already hit
 *                     this node, it pays half as much again ("SEEN"). The
 *                     node's memory clears when the next node loads.
 *
 * "Best" means worth the most Mult right now, after levels and signatures:
 * four of a kind also contains three of a kind and a pair, so when FOUR OF A
 * KIND has been seen, a fresh THREE OF A KIND may be the one that counts.
 *
 * Odds with five d6 and two rerolls, aiming for it (Monte Carlo, 200k runs):
 * pair 100%, two pair 97%, three 84%, small straight 62%, full house 44%,
 * four of a kind 29%, large straight 25%, yacht 4.6%. Rewards climb with
 * rarity, with the straights paid a little extra for carrying fewer Bits than
 * a stack of sixes does.
 */

export interface PatternDef {
  id: string;
  name: string;
  /** +Mult at level 1. */
  base: number;
  /** +Mult per level past 1. */
  perLevel: number;
  /** counts: how many dice show each value, most first; run: longest straight. */
  test(counts: readonly number[], run: number): boolean;
}

export const MAX_PATTERN_LEVEL = 5;
/** What a seen pattern keeps of its Mult, per time it was already hit this node. */
export const SIGNATURE_DECAY = 0.5;

/** Weakest to strongest. */
export const PATTERNS: readonly PatternDef[] = [
  { id: 'pair', name: 'PAIR', base: 1, perLevel: 1, test: c => c[0] >= 2 },
  { id: 'twopair', name: 'TWO PAIR', base: 2, perLevel: 1, test: c => c[0] >= 2 && (c[1] ?? 0) >= 2 },
  { id: 'three', name: 'THREE OF A KIND', base: 3, perLevel: 1, test: c => c[0] >= 3 },
  { id: 'small', name: 'SMALL STRAIGHT', base: 4, perLevel: 2, test: (_c, run) => run >= 4 },
  { id: 'full', name: 'FULL HOUSE', base: 5, perLevel: 2, test: c => c[0] >= 3 && (c[1] ?? 0) >= 2 },
  { id: 'large', name: 'LARGE STRAIGHT', base: 7, perLevel: 3, test: (_c, run) => run >= 5 },
  { id: 'four', name: 'FOUR OF A KIND', base: 8, perLevel: 3, test: c => c[0] >= 4 },
  { id: 'yacht', name: 'YACHT', base: 15, perLevel: 5, test: c => c[0] >= 5 },
];

export const PATTERN_BY_ID: Readonly<Record<string, PatternDef>> = Object.fromEntries(PATTERNS.map(p => [p.id, p]));

/** Every pattern the values make (values below 1, a spent coin or gum, do not count). */
export function patternsIn(values: readonly number[]): string[] {
  const real = values.filter(v => v >= 1);
  const tally = new Map<number, number>();
  for (const v of real) tally.set(v, (tally.get(v) ?? 0) + 1);
  const counts = [...tally.values()].sort((a, b) => b - a);
  const distinct = [...tally.keys()].sort((a, b) => a - b);
  let run = distinct.length ? 1 : 0;
  for (let i = 1, cur = 1; i < distinct.length; i++) {
    cur = distinct[i] === distinct[i - 1] + 1 ? cur + 1 : 1;
    run = Math.max(run, cur);
  }
  if (!counts.length) return [];
  return PATTERNS.filter(p => p.test(counts, run)).map(p => p.id);
}

/** +Mult a pattern pays at a level, already hit `seen` times this node. */
export function patternMult(id: string, level: number, seen: number): number {
  const p = PATTERN_BY_ID[id];
  if (!p) return 0;
  const lv = Math.max(1, Math.min(MAX_PATTERN_LEVEL, level));
  const raw = p.base + p.perLevel * (lv - 1);
  return Math.round(raw * Math.pow(SIGNATURE_DECAY, Math.max(0, seen)) * 100) / 100;
}

export interface PatternPick {
  id: string;
  name: string;
  /** +Mult it pays now. */
  mult: number;
  level: number;
  /** Times it was already hit this node (0: fresh). */
  seen: number;
}

/** The one pattern that pays: worth the most Mult now; ties go to the rarer pattern. */
export function bestPattern(
  values: readonly number[], levels: Readonly<Record<string, number>>, used: readonly string[],
): PatternPick | null {
  let best: PatternPick | null = null;
  for (const id of patternsIn(values)) {
    const level = levels[id] ?? 1;
    const seen = used.filter(u => u === id).length;
    const mult = patternMult(id, level, seen);
    if (!best || mult >= best.mult) best = { id, name: PATTERN_BY_ID[id].name, mult, level, seen };
  }
  return best;
}
