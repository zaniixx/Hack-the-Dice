/**
 * Turn a pile of bot runs into the numbers the curve is tuned against, and
 * say where they sit relative to the sweet spot.
 *
 * The sweet spot (docs/DESIGN.md, Balance): on the default threat level a
 * decent player usually beats the first server's boss, often dies on the
 * second server, rarely sees the third server's boss; almost nobody dies in
 * the first two nodes; a node usually takes two or three of its executes;
 * one-shots happen, but are not the norm. Other threat levels shift it.
 */
import type { RunRecord } from './bot';

export interface Summary {
  runs: number;
  /** Share of runs that breached each node, [server-1][node-1]. */
  clear: number[][];
  /** Share of runs that beat each server's boss. */
  boss: number[];
  /** Share of runs traced on server 1, nodes 1-2. */
  earlyDeath: number;
  /** Mean executes spent per breached node. */
  execPerClear: number;
  /** Share of breached nodes that fell to their first execute. */
  oneShot: number;
  /** Median nodes breached per run. */
  medianNodes: number;
  /** Where runs ended (traced), by "S.N". */
  deaths: Record<string, number>;
  /** Share of executes landed with each pattern. */
  patterns: Record<string, number>;
}

export function summarize(records: RunRecord[], servers = 3): Summary {
  const runs = records.length || 1;
  const clear = Array.from({ length: servers }, () => Array(5).fill(0) as number[]);
  const deaths: Record<string, number> = {};
  let early = 0, execs = 0, cleared = 0, oneShots = 0;
  const nodeCounts: number[] = [];
  const hits: Record<string, number> = {};
  for (const r of records) {
    for (const [k, v] of Object.entries(r.patternHits ?? {})) hits[k] = (hits[k] ?? 0) + v;
    let n = 0;
    for (const node of r.nodes) {
      if (!node.breached) continue;
      n++;
      cleared++;
      execs += node.executes;
      if (node.executes <= 1) oneShots++;
      if (node.server <= servers) clear[node.server - 1][node.node - 1]++;
    }
    nodeCounts.push(n);
    if (r.end.traced) {
      const key = `${r.end.server}.${r.end.node}`;
      deaths[key] = (deaths[key] ?? 0) + 1;
      if (r.end.server === 1 && r.end.node <= 2) early++;
    }
  }
  nodeCounts.sort((a, b) => a - b);
  return {
    runs: records.length,
    clear: clear.map(row => row.map(c => c / runs)),
    boss: clear.map(row => row[4] / runs),
    earlyDeath: early / runs,
    execPerClear: cleared ? execs / cleared : 0,
    oneShot: cleared ? oneShots / cleared : 0,
    medianNodes: nodeCounts[Math.floor(nodeCounts.length / 2)] ?? 0,
    deaths,
    patterns: (() => {
      const total = Object.values(hits).reduce((a, b) => a + b, 0) || 1;
      return Object.fromEntries(Object.entries(hits).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v / total]));
    })(),
  };
}

export interface Band { min: number; max: number }

/** Sweet-spot bands per threat level (boss win rates by server, early deaths, pacing). */
export const SWEET_SPOT: Record<string, { boss: Band[]; earlyDeath: Band; execPerClear: Band; oneShot: Band }> = {
  'script-kiddie': { boss: [{ min: 0.8, max: 0.95 }, { min: 0.4, max: 0.65 }, { min: 0.15, max: 0.35 }], earlyDeath: { min: 0, max: 0.03 }, execPerClear: { min: 1.6, max: 2.8 }, oneShot: { min: 0.1, max: 0.45 } },
  'pen-tester': { boss: [{ min: 0.6, max: 0.78 }, { min: 0.22, max: 0.4 }, { min: 0.06, max: 0.18 }], earlyDeath: { min: 0, max: 0.06 }, execPerClear: { min: 1.8, max: 2.8 }, oneShot: { min: 0.08, max: 0.35 } },
  'black-hat': { boss: [{ min: 0.4, max: 0.6 }, { min: 0.1, max: 0.25 }, { min: 0.02, max: 0.1 }], earlyDeath: { min: 0, max: 0.1 }, execPerClear: { min: 2, max: 3 }, oneShot: { min: 0.05, max: 0.3 } },
  'nation-state': { boss: [{ min: 0.2, max: 0.4 }, { min: 0.03, max: 0.12 }, { min: 0, max: 0.05 }], earlyDeath: { min: 0, max: 0.15 }, execPerClear: { min: 1.8, max: 2.6 }, oneShot: { min: 0.03, max: 0.3 } },
};

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const mark = (x: number, b: Band) => (x < b.min ? '▼' : x > b.max ? '▲' : '✓');

/** A markdown block for one threat level / ruleset. */
export function formatSummary(title: string, difficulty: string, s: Summary): string {
  const spot = SWEET_SPOT[difficulty];
  const lines = [`### ${title}`, '', `${s.runs} runs. Median nodes breached: ${s.medianNodes}.`, ''];
  lines.push('| | N1 | N2 | N3 | N4 | BOSS | target |', '|---|---|---|---|---|---|---|');
  s.clear.forEach((row, i) => {
    const b = spot?.boss[i];
    lines.push(`| Server ${i + 1} | ${row.map(pct).join(' | ')} | ${b ? `${pct(b.min)}–${pct(b.max)} ${mark(s.boss[i], b)}` : ''} |`);
  });
  lines.push('');
  if (spot) {
    lines.push(`- Dead in the first two nodes: ${pct(s.earlyDeath)} (target ≤ ${pct(spot.earlyDeath.max)}) ${mark(s.earlyDeath, spot.earlyDeath)}`);
    lines.push(`- Executes per breached node: ${s.execPerClear.toFixed(2)} (target ${spot.execPerClear.min}–${spot.execPerClear.max}) ${mark(s.execPerClear, spot.execPerClear)}`);
    lines.push(`- One-shot nodes: ${pct(s.oneShot)} (target ${pct(spot.oneShot.min)}–${pct(spot.oneShot.max)}) ${mark(s.oneShot, spot.oneShot)}`);
  }
  const top = Object.entries(s.deaths).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} ${pct(v / Math.max(1, s.runs))}`);
  lines.push(`- Most common deaths (server.node): ${top.join(', ') || 'none'}`);
  const pats = Object.entries(s.patterns).map(([k, v]) => `${k} ${pct(v)}`);
  if (pats.length) lines.push(`- Executes landed with: ${pats.join(', ')}`);
  lines.push('');
  return lines.join('\n');
}

/** How far a summary is from its sweet spot (0 is inside every band). */
export function distance(difficulty: string, s: Summary): number {
  const spot = SWEET_SPOT[difficulty];
  if (!spot) return 0;
  const off = (x: number, b: Band) => (x < b.min ? b.min - x : x > b.max ? x - b.max : 0);
  return spot.boss.reduce((d, b, i) => d + off(s.boss[i] ?? 0, b) * 2, 0)
    + off(s.earlyDeath, spot.earlyDeath) * 2 + off(s.execPerClear, spot.execPerClear) * 0.3 + off(s.oneShot, spot.oneShot);
}
