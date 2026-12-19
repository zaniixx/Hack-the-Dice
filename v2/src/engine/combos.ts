/** Pattern detection over scoring values, shared by artifacts and the preview. */

/** Number of pairs: three of a kind is one pair, four is two. */
export function countPairs(values: readonly number[]): number {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let total = 0;
  for (const n of counts.values()) total += Math.floor(n / 2);
  return total;
}

/** Length of the longest run of consecutive values, duplicates ignored. */
export function longestStraight(values: readonly number[]): number {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  let best = 1;
  let current = 1;
  for (let i = 1; i < sorted.length; i++) {
    current = sorted[i] === sorted[i - 1] + 1 ? current + 1 : 1;
    best = Math.max(best, current);
  }
  return best;
}

/** Readable combo labels for the preview. */
export function comboTags(values: readonly number[]): string[] {
  const tags: string[] = [];
  const pairs = countPairs(values);
  if (pairs) tags.push(pairs === 1 ? 'PAIR' : `${pairs} PAIRS`);
  const straight = longestStraight(values);
  if (straight >= 3) tags.push(`RUN OF ${straight}`);
  if (values.length && values.every(v => v >= 4)) tags.push('ALL 4+');
  return tags;
}
