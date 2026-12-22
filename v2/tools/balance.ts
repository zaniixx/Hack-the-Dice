/**
 * Balance simulator: the bot (src/sim/bot.ts) plays many whole runs through
 * the real engine, per threat level and ruleset, in parallel worker threads,
 * and reports where runs die against the sweet spot (src/sim/report.ts).
 *
 *   npm run balance                      every threat level, 400 runs each, v0.3.1 rules
 *   npm run balance -- --runs 1000       more runs, tighter numbers
 *   npm run balance -- --difficulty pen-tester --classic   compare with v1 scoring
 *   npm run balance -- --out docs/balance.md               also write the report
 *   npm run balance -- --tune --runs 300                   search the v0.3.1 firewall curve
 *   npm run balance -- --tune-threat --runs 400            fit each threat level's firewall scale
 *
 * --tune walks the v0.3.1 curve (engine/difficulty.ts PATTERN_CURVE) one knob at
 * a time, keeping a change only when the summed distance from the sweet spot
 * over the tuned threat levels drops, and prints the best curve to paste in.
 *
 * Same seeds every time (BAL-<difficulty>-<i>), so two runs of the tool on
 * the same code give the same numbers, and a change to the curve is the only
 * thing that moves them.
 */
interface NodeWorker {
  Worker: new (url: URL, opts: { workerData: unknown }) => {
    on(ev: 'message', fn: (msg: unknown) => void): void;
    on(ev: 'error', fn: (err: Error) => void): void;
  };
  isMainThread: boolean;
  parentPort: { postMessage(msg: unknown): void } | null;
  workerData: unknown;
}
interface NodeModule {
  registerHooks?: (hooks: { resolve?: (specifier: string, context: unknown, next: (s: string, c: unknown) => unknown) => unknown }) => void;
}
interface NodeOs { availableParallelism?: () => number; cpus(): unknown[] }
interface NodeFs { writeFileSync(path: string, data: string): void }
interface NodeProcess { argv: string[]; exitCode?: number }

const load = <T>(s: string): Promise<T> => import(/* @vite-ignore */ s) as Promise<T>;
const [wt, nodeMod, os, fs] = await Promise.all([
  load<NodeWorker>('node:worker_threads'), load<NodeModule>('node:module'), load<NodeOs>('node:os'), load<NodeFs>('node:fs'),
]);
const proc = (globalThis as unknown as { process: NodeProcess }).process;

// Game sources use extensionless imports (Vite resolves them); teach Node the same.
nodeMod.registerHooks?.({
  resolve(specifier, context, next) {
    try { return next(specifier, context); } catch (err) {
      if (/^\.{1,2}\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const botMod = (await import(/* @vite-ignore */ new URL('../src/sim/bot.ts', import.meta.url).href)) as typeof import('../src/sim/bot');
const reportMod = (await import(/* @vite-ignore */ new URL('../src/sim/report.ts', import.meta.url).href)) as typeof import('../src/sim/report');
const diffMod = (await import(/* @vite-ignore */ new URL('../src/engine/difficulty.ts', import.meta.url).href)) as typeof import('../src/engine/difficulty');
type RunRecord = import('../src/sim/bot').RunRecord;
type Curve = import('../src/engine/difficulty').Curve;

interface Job { difficulty: string; patterns: boolean; seeds: string[]; samples: number; maxServer: number; curve?: Curve }

if (!wt.isMainThread) {
  const job = wt.workerData as Job;
  if (job.curve) Object.assign(diffMod.PATTERN_CURVE, job.curve);
  const out: RunRecord[] = [];
  for (const seed of job.seeds) {
    out.push(botMod.playRun({ seed, difficulty: job.difficulty, patterns: job.patterns }, { samples: job.samples, maxServer: job.maxServer }));
  }
  wt.parentPort!.postMessage(out);
} else {
  const args = proc.argv.slice(2);
  const opt = (name: string, fallback: string) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
  const runs = Number(opt('runs', '400'));
  const samples = Number(opt('samples', '10'));
  const maxServer = Number(opt('servers', '3')) + 1;
  const only = opt('difficulty', 'all');
  const outPath = opt('out', '');
  const classic = args.includes('--classic');
  const difficulties = only === 'all' ? ['script-kiddie', 'pen-tester', 'black-hat', 'nation-state'] : only.split(',');
  const threads = Math.max(1, Math.min(Number(opt('threads', '0')) || ((os.availableParallelism?.() ?? os.cpus().length) - 1), 32));

  const playAll = (difficulty: string, patterns: boolean, curve?: Curve): Promise<RunRecord[]> => {
    const seeds = Array.from({ length: runs }, (_, i) => `BAL-${difficulty}-${i}`);
    const chunks = Array.from({ length: threads }, (_, t) => seeds.filter((_, i) => i % threads === t)).filter(c => c.length);
    return Promise.all(chunks.map(chunk => new Promise<RunRecord[]>((resolve, reject) => {
      const w = new wt.Worker(new URL(import.meta.url), { workerData: { difficulty, patterns, seeds: chunk, samples, maxServer, curve } satisfies Job });
      w.on('message', m => resolve(m as RunRecord[]));
      w.on('error', reject);
    }))).then(parts => parts.flat());
  };

  if (args.includes('--tune-threat')) {
    // One knob per threat level: its firewall scale on the v0.3.1 curve, scanned then refined.
    const result: Record<string, number> = { ...(diffMod.PATTERN_CURVE.threat ?? {}) };
    for (const difficulty of difficulties) {
      const at = async (scale: number) => {
        const c = { ...diffMod.PATTERN_CURVE, threat: { ...result, [difficulty]: scale } };
        const sum = reportMod.summarize(await playAll(difficulty, true, c), maxServer - 1);
        const d = reportMod.distance(difficulty, sum);
        console.log(`  ${difficulty} x${scale.toFixed(3)}: ${d.toFixed(3)}  boss ${sum.boss.map(b => (b * 100).toFixed(0)).join('/')}% ex ${sum.execPerClear.toFixed(2)} 1shot ${(sum.oneShot * 100).toFixed(0)}% early ${(sum.earlyDeath * 100).toFixed(0)}%`);
        return d;
      };
      let best = result[difficulty] ?? 1;
      let bestD = await at(best);
      for (const step of [0.2, 0.08, 0.03]) {
        for (const dir of [1, -1]) {
          for (;;) {
            const cand = Math.round(Math.max(0.2, best * (1 + dir * step)) * 1000) / 1000;
            const d = await at(cand);
            if (d < bestD - 1e-4) { best = cand; bestD = d; } else break;
          }
        }
      }
      result[difficulty] = best;
      console.log(`${difficulty}: x${best} (distance ${bestD.toFixed(3)})`);
    }
    console.log(`\nBEST THREAT SCALES:\n${JSON.stringify(result)}`);
  } else if (args.includes('--tune')) {
    // Coordinate search on the v0.3.1 curve; same seeds every evaluation.
    const knobs: { key: keyof Curve; min: number; max: number; step: number }[] = [
      { key: 'base', min: 20, max: 400, step: 0.25 },
      { key: 'nodeRamp', min: 1.2, max: 2.2, step: 0.06 },
      { key: 'bossBonus', min: 1.5, max: 5, step: 0.15 },
      { key: 'serverStep', min: 3, max: 16, step: 0.15 },
      { key: 'serverAccel', min: 1, max: 1.3, step: 0.03 },
    ];
    const cache = new Map<string, number>();
    const score = async (c: Curve) => {
      const key = JSON.stringify(c);
      if (cache.has(key)) return cache.get(key)!;
      let d = 0;
      const parts: string[] = [];
      for (const difficulty of difficulties) {
        const sum = reportMod.summarize(await playAll(difficulty, true, c), maxServer - 1);
        d += reportMod.distance(difficulty, sum);
        parts.push(`${difficulty}: boss ${sum.boss.map(b => (b * 100).toFixed(0)).join('/')}% ex ${sum.execPerClear.toFixed(2)} 1shot ${(sum.oneShot * 100).toFixed(0)}% early ${(sum.earlyDeath * 100).toFixed(0)}%`);
      }
      cache.set(key, d);
      console.log(`  ${d.toFixed(3)}  ${JSON.stringify(c)}\n      ${parts.join('\n      ')}`);
      return d;
    };
    const round = (k: keyof Curve, v: number) => (k === 'base' ? Math.round(v) : Math.round(v * 1000) / 1000);
    let best: Curve = { ...diffMod.PATTERN_CURVE };
    let bestD = await score(best);
    for (let sweep = 0; sweep < Number(opt('sweeps', '4')); sweep++) {
      const shrink = Math.pow(0.6, sweep);
      for (const k of knobs) {
        for (const dir of [1, -1]) {
          let moved = true;
          while (moved) {
            moved = false;
            const v = k.key === 'base' ? best[k.key] * (1 + dir * k.step * shrink) : best[k.key] + dir * k.step * shrink;
            const cand = { ...best, [k.key]: round(k.key, Math.max(k.min, Math.min(k.max, v))) };
            if (cand[k.key] === best[k.key]) break;
            const d = await score(cand);
            if (d < bestD - 1e-4) { best = cand; bestD = d; moved = true; }
          }
        }
      }
      console.log(`sweep ${sweep + 1}: ${bestD.toFixed(3)} ${JSON.stringify(best)}`);
    }
    console.log(`\nBEST CURVE (distance ${bestD.toFixed(3)}):\n${JSON.stringify(best)}`);
    proc.exitCode = 0;
  } else {
  const started = Date.now();
  const blocks: string[] = [`# Balance report`, '', `${runs} runs per row, bot samples ${samples}, servers 1–${maxServer - 1}, ${threads} threads.`, ''];
  const rulesets = classic ? [true, false] : [true];
  for (const difficulty of difficulties) {
    for (const patterns of rulesets) {
      const t0 = Date.now();
      const records = await playAll(difficulty, patterns);
      const summary = reportMod.summarize(records, maxServer - 1);
      const title = `${difficulty}${patterns ? '' : ' (classic v1 scoring)'}`;
      const block = reportMod.formatSummary(title, difficulty, summary);
      blocks.push(block);
      console.log(block);
      console.log(`  distance from the sweet spot: ${reportMod.distance(difficulty, summary).toFixed(3)}  (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`);
    }
  }
  console.log(`done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (outPath) fs.writeFileSync(outPath, blocks.join('\n'));
  }
}
