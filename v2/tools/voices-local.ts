/**
 * Local voice pipeline: renders the game's dialogue on this computer's GPU
 * instead of the Gemini API. Each speaker is cloned from its Gemini-rendered
 * reference clip, so local lines sound like the same cast. Lines, clip keys,
 * styles and the manifest are shared with tools/voices-gemini.ts, so the game
 * cannot tell which tool made a clip, and either tool can fill in the other's
 * gaps.
 *
 *   npm run voices:local -- [options]          (from v2/, after tools/local-tts/setup.ps1)
 *
 *   --review              render into tools/local-tts/review/<engine>/ and write review.html
 *                         (Gemini reference next to each local take). The game is untouched.
 *   --sample [N]          only the first N lines per speaker (default 1)
 *   --speaker ID[,ID]     filter to specific speaker(s) (repeatable)
 *   --max-clips N         cap the number of clips rendered in this run
 *   --engine NAME         chatterbox (default) or turbo
 *   --takes N             takes per line; the best is kept (default 2)
 *   --force               re-render clips this tool made before (Gemini clips are never touched)
 *   --redo-flagged        re-render only the clips that failed the intelligibility check
 *   --intensity X         shift every line's emotion dial by X (e.g. 0.1 or -0.1)
 *   --remove              undo: delete every clip this tool made (with --speaker, only
 *                         those speakers) and drop them from the manifest; the game falls
 *                         back to Gemini clips and synth blips
 *   --dry-run             print the plan, start nothing
 *
 * Every clip this tool writes is recorded in tools/local-tts/rendered.json with
 * its scores. `npm run voices:gemini -- --replace-local` re-renders exactly
 * those clips through Gemini later, if credits allow.
 */

// ---- Minimal typed access to Node built-ins (no @types/node needed for tsc) --

interface NodeFs {
  existsSync(path: string): boolean;
  mkdirSync(path: string, opts?: { recursive?: boolean }): void;
  readFileSync(path: string): Uint8Array;
  readFileSync(path: string, encoding: 'utf8'): string;
  writeFileSync(path: string, data: string | Uint8Array): void;
  unlinkSync(path: string): void;
}
interface NodePath {
  dirname(p: string): string;
  join(...paths: string[]): string;
  resolve(...paths: string[]): string;
  relative(from: string, to: string): string;
}
interface NodeUrl { fileURLToPath(url: string): string }
interface Readable { on(ev: 'data', fn: (chunk: Uint8Array) => void): void; setEncoding?(e: string): void }
interface Child {
  stdin: { write(s: string): void; end(): void };
  stdout: Readable;
  stderr: Readable;
  on(ev: 'exit', fn: (code: number | null) => void): void;
  on(ev: 'error', fn: (err: Error) => void): void;
  kill(): void;
}
interface NodeChildProcess {
  spawn(cmd: string, args: string[], opts?: { stdio?: string[]; env?: Record<string, string | undefined>; cwd?: string }): Child;
  spawnSync(cmd: string, args: string[], opts?: { stdio?: string[] }): { status: number | null; stderr?: Uint8Array };
}
interface NodeProcess {
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode?: number;
  platform: string;
  on(ev: 'SIGINT', fn: () => void): void;
}

const load = <T>(s: string): Promise<T> => import(/* @vite-ignore */ s) as Promise<T>;
const proc = (globalThis as unknown as { process: NodeProcess }).process;
const [fs, pathMod, urlMod, cp] = await Promise.all([
  load<NodeFs>('node:fs'),
  load<NodePath>('node:path'),
  load<NodeUrl>('node:url'),
  load<NodeChildProcess>('node:child_process'),
]);

// Absolute URLs: Node needs the .ts extension, tsc refuses it in a literal path.
const gem = (await import(/* @vite-ignore */ new URL('./voices-gemini.ts', import.meta.url).href)) as typeof import('./voices-gemini');
const { mp3Duration } = (await import(/* @vite-ignore */ new URL('./mp3.ts', import.meta.url).href)) as typeof import('./mp3');
type Job = import('./voices-gemini').Job;
type Cast = import('./voices-gemini').Cast;

const HERE = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
const ROOT = pathMod.resolve(HERE, '..');
const LOCAL = pathMod.join(HERE, 'local-tts');
const OUT = pathMod.join(ROOT, 'public', 'voice');
const REFS_PATH = pathMod.join(LOCAL, 'refs.json');
const RENDERED_PATH = pathMod.join(LOCAL, 'rendered.json');
const CONFIG_PATH = pathMod.join(LOCAL, 'local.json'); // written by setup.ps1, gitignored

// ---- Options ---------------------------------------------------------------

export interface LocalOptions {
  review: boolean;
  sample: number;
  speakers: string[];
  maxClips: number;
  engine: 'chatterbox' | 'turbo';
  takes: number;
  force: boolean;
  redoFlagged: boolean;
  intensity: number;
  remove: boolean;
  dryRun: boolean;
}

export function parseLocalArgs(argv: string[]): LocalOptions {
  const o: LocalOptions = {
    review: false, sample: 0, speakers: [], maxClips: Infinity, engine: 'chatterbox',
    takes: 2, force: false, redoFlagged: false, intensity: 0, remove: false, dryRun: false,
  };
  const num = (v: string | undefined, flag: string): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`${flag} needs a number`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [flag, inline] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
    const next = () => inline ?? argv[++i];
    if (flag === '--review') o.review = true;
    else if (flag === '--dry-run') o.dryRun = true;
    else if (flag === '--force') o.force = true;
    else if (flag === '--redo-flagged') o.redoFlagged = true;
    else if (flag === '--remove') o.remove = true;
    else if (flag === '--sample') {
      const peek = inline ?? argv[i + 1];
      if (peek !== undefined && /^\d+$/.test(peek)) { o.sample = Number(peek); if (inline === undefined) i++; }
      else o.sample = 1;
    } else if (flag === '--speaker') o.speakers.push(...(next() ?? '').split(',').filter(Boolean));
    else if (flag === '--max-clips') o.maxClips = num(next(), flag);
    else if (flag === '--takes') o.takes = Math.max(1, Math.round(num(next(), flag)));
    else if (flag === '--intensity') o.intensity = num(next(), flag);
    else if (flag === '--engine') {
      const e = next();
      if (e !== 'chatterbox' && e !== 'turbo') throw new Error('--engine must be chatterbox or turbo');
      o.engine = e;
    } else throw new Error(`Unknown option ${a}. See the header comment in tools/voices-local.ts.`);
  }
  return o;
}

// ---- Style -> delivery settings --------------------------------------------

const HOT = /panic|frantic|shrill|screech|hysteri|manic|outrage|cackl|shriek|scream|explosi|furious|rage|gleeful|delirious|triumph|sputter|unhinged|yell|roar|bark|excit|snap|hyper|giddy|wild|seeth|venom|ecstat|howl|bright fake|salesman|booming|thunder|zealous|rabid|disgust|revolt|sneer|scold|indignan|accus|alarm|horror|horrif|shout|rant|spite|petty|cruel|smug|gloat|taunt|mock|frenz|bouncy|eager|hype|loud|fierce|intense|urgent|desperat|crack|panick|startl|shock|incredul|exasperat|appall|vicious|feral|snarl|growl|greedy|giggl|squeal|cheer|pitch|bragg|boast/g;
const COOL = /languid|dry|bored|weary|measured|cool|icy|calm|soft|whisper|fading|flat|slow|quiet|aloof|deadpan|detached|mild|velvet|unhurried|patient|gentle|hushed|wistful|tired|drawl|sleepy|steady|matter-of-fact|serene|still|relaxed/g;

/** Map the cast's style words (shared with Gemini) to Chatterbox's emotion dial. */
export function deliveryFor(style: string, text: string, shift = 0): { exaggeration: number; cfg: number; temperature: number } {
  const s = style.toLowerCase();
  const hot = (s.match(HOT) ?? []).length;
  const cool = (s.match(COOL) ?? []).length;
  const letters = text.replace(/[^A-Za-z]/g, '');
  const caps = letters.length ? letters.replace(/[^A-Z]/g, '').length / letters.length : 0;
  const bangs = (text.match(/!/g) ?? []).length;
  let ex = 0.52 + 0.1 * Math.min(hot, 4) - 0.05 * Math.min(cool, 3);
  if (caps > 0.5) ex += 0.08;
  if (bangs >= 2) ex += 0.05;
  ex = Math.min(0.95, Math.max(0.32, ex + shift));
  // High exaggeration speeds speech up; lower CFG lets it breathe (Chatterbox's own advice).
  const cfg = ex >= 0.75 ? 0.3 : ex >= 0.6 ? 0.4 : 0.5;
  return { exaggeration: round2(ex), cfg, temperature: 0.8 };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Real acronyms the cast should spell out. Every other ALL-CAPS word is shouting or a name. */
const ACRONYMS = new Set([
  'AI', 'AES', 'API', 'BIOS', 'CEO', 'CPU', 'CVE', 'DDOS', 'DES', 'DM', 'DNS', 'EXE', 'GG', 'GPU', 'HR', 'HSM',
  'HTTP', 'HTTPS', 'ICMP', 'ID', 'IP', 'ISP', 'IV', 'LAN', 'MFA', 'NPC', 'OK', 'OS', 'PC', 'PID', 'RAM', 'RSA',
  'SHA', 'SIEM', 'SOC', 'SQL', 'SSH', 'SSL', 'SYN', 'TCP', 'TLS', 'TTL', 'UDP', 'URL', 'USB', 'VBA', 'VIP', 'VM',
  'VPN', 'XSS',
]);

/**
 * Chatterbox spells out some ALL-CAPS words letter by letter (O-M-N-I-D-Y-N-E,
 * Y-O-U). Give it normal capitals instead; the shouting survives because
 * deliveryFor() reads the original caps and turns the emotion dial up.
 */
export function uncap(text: string): string {
  return text.replace(/\bDR\.\s+/g, 'Doctor ').replace(/\b[A-Z][A-Z']+\b/g, w => {
    if (ACRONYMS.has(w)) return w;
    return w[0] + w.slice(1).toLowerCase();
  });
}

/** Text the model reads. Stage cues and Gemini tags are not spoken. */
export function spokenText(engine: LocalOptions['engine'], speaker: string, beat: string, text: string): string {
  text = uncap(text);
  if (engine === 'turbo') {
    const staged = gem.stageLine(speaker, beat, text);
    const map: Record<string, string> = {
      '<laugh>': '[laugh]', '<cackle>': '[laugh]', '<snicker>': '[chuckle]', '<chuckle>': '[chuckle]',
      '<sigh>': '[sigh]', '<exhales>': '[sigh]', '<gasp>': '[gasp]', '<groan>': '[groan]',
      '<throat-clearing>': '[clear throat]', '<short pause>': ',', '<long pause>': '...',
    };
    return staged.replace(/<[a-z -]+>/gi, t => map[t.toLowerCase()] ?? '').replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim();
  }
  return text.replace(/\*[^*]+\*/g, ' ').replace(/\s+/g, ' ').trim();
}

const hasWords = (t: string) => /[A-Za-z]{2,}/.test(t.replace(/\*[^*]+\*/g, ''));

function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// ---- Bookkeeping files ----------------------------------------------------

interface RefEntry { key: string; text: string }
type Refs = Record<string, RefEntry>;
interface RenderedEntry { engine: string; wer: number; sim: number; flagged: boolean; heard: string; exaggeration: number }
type Rendered = Record<string, Record<string, RenderedEntry>>;

const readJson = <T>(p: string, fallback: T): T => {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) as T; } catch { return fallback; }
};
const writeJson = (p: string, v: unknown) => gem.writeAtomic(p, JSON.stringify(v, null, 2) + '\n');

/**
 * The reference clip per speaker: the Gemini-rendered line it was cast from.
 * Picked once (the longest clip on disk that this tool did not make) and pinned
 * in refs.json so later runs, and other machines, clone the same take.
 */
function resolveRefs(jobsBySpeaker: Map<string, Job[]>, rendered: Rendered, log: (s: string) => void): Refs {
  const refs = readJson<Refs>(REFS_PATH, {});
  const manifest = gem.readManifest(OUT);
  let changed = false;
  for (const [speaker, jobs] of jobsBySpeaker) {
    const pinned = refs[speaker];
    if (pinned && fs.existsSync(pathMod.join(OUT, speaker, `${pinned.key}.mp3`))) continue;
    const local = rendered[speaker] ?? {};
    let best: { job: Job; dur: number } | null = null;
    for (const job of jobs) {
      if (local[job.key]) continue;
      const entry = manifest[speaker]?.[job.key];
      if (!entry || !fs.existsSync(pathMod.join(OUT, job.file))) continue;
      if (!best || entry.duration > best.dur) best = { job, dur: entry.duration };
    }
    if (best) {
      refs[speaker] = { key: best.job.key, text: best.job.text };
      changed = true;
      log(`  reference for ${speaker}: ${best.job.file} (${best.dur.toFixed(1)}s)`);
    }
  }
  if (changed) writeJson(REFS_PATH, refs);
  return refs;
}

function mp3ToWav(mp3Path: string, wavPath: string): void {
  fs.mkdirSync(pathMod.dirname(wavPath), { recursive: true });
  const r = cp.spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp3Path, '-ac', '1', '-ar', '24000', wavPath], { stdio: ['ignore', 'ignore', 'pipe'] });
  if (r.status !== 0) throw new Error(`ffmpeg could not decode ${mp3Path}`);
}

// ---- Worker process --------------------------------------------------------

interface WorkerReply {
  id?: number; ready?: boolean; ok?: boolean; error?: string; device?: string; torch?: string;
  out?: string; secs?: number; wer?: number; sim?: number; heard?: string; takes?: number; flagged?: boolean; elapsed?: number;
}

class Worker {
  private child: Child;
  private buf = '';
  private waiting: ((r: WorkerReply) => void)[] = [];
  private exited: string | null = null;
  private seq = 0;

  constructor(python: string, engine: string, env: Record<string, string | undefined>, log: (s: string) => void) {
    this.child = cp.spawn(python, [pathMod.join(LOCAL, 'worker.py'), '--engine', engine], { stdio: ['pipe', 'pipe', 'pipe'], env, cwd: LOCAL });
    this.child.stdout.setEncoding?.('utf8');
    this.child.stdout.on('data', c => this.onData(String(c)));
    this.child.stderr.setEncoding?.('utf8');
    this.child.stderr.on('data', c => {
      for (const line of String(c).split(/\r?\n/)) {
        // Model loading and warnings, minus progress-bar noise.
        if (line.trim() && !/\d+%\|/.test(line) && !/it\/s]$/.test(line)) log(`    ${line.trimEnd()}`);
      }
    });
    this.child.on('error', e => this.fail(`could not start ${python}: ${e.message}`));
    this.child.on('exit', code => this.fail(`worker exited (code ${code})`));
  }

  private onData(chunk: string) {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (!line) continue;
      let msg: WorkerReply;
      try { msg = JSON.parse(line) as WorkerReply; } catch { continue; }
      this.waiting.shift()?.(msg);
    }
  }

  private fail(why: string) {
    if (this.exited) return;
    this.exited = why;
    for (const w of this.waiting.splice(0)) w({ ok: false, ready: false, error: why });
  }

  next(): Promise<WorkerReply> {
    if (this.exited) return Promise.resolve({ ok: false, ready: false, error: this.exited });
    return new Promise(res => this.waiting.push(res));
  }

  request(req: Record<string, unknown>): Promise<WorkerReply> {
    const p = this.next();
    if (!this.exited) this.child.stdin.write(JSON.stringify({ id: ++this.seq, ...req }) + '\n');
    return p;
  }

  close() {
    if (this.exited) return;
    try { this.child.stdin.write('{"cmd":"quit"}\n'); this.child.stdin.end(); } catch { /* already gone */ }
  }
}

// ---- Review page -----------------------------------------------------------

interface ReviewRow { speaker: string; name: string; beat: string; text: string; ref: string; local: string; r: WorkerReply; exaggeration: number }

function esc(s: string): string {
  return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
}

function writeReview(rows: ReviewRow[], engine: string, REVIEW: string): string {
  const body = rows.map(row => `
    <tr class="${row.r.flagged ? 'flag' : ''}">
      <td><b>${esc(row.name)}</b><br><span class="dim">${esc(row.speaker)} / ${esc(row.beat)}</span></td>
      <td>${esc(row.text)}${row.r.flagged ? `<br><span class="warn">heard: ${esc(row.r.heard ?? '')}</span>` : ''}</td>
      <td><audio controls preload="none" src="${esc(row.ref)}"></audio></td>
      <td><audio controls preload="none" src="${esc(row.local)}"></audio></td>
      <td class="num">${row.r.wer ?? ''}<br>${row.r.sim ?? ''}<br>${row.exaggeration}</td>
    </tr>`).join('');
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Local voices: review</title>
<style>
  body{font:14px/1.45 system-ui,sans-serif;background:#111418;color:#e6e6e6;margin:24px}
  h1{font-size:18px;margin:0 0 4px} p{color:#9aa4ad;margin:0 0 16px;max-width:70ch}
  table{border-collapse:collapse;width:100%} td,th{padding:8px 10px;border-bottom:1px solid #262b31;vertical-align:top;text-align:left}
  th{color:#9aa4ad;font-weight:600;position:sticky;top:0;background:#111418}
  audio{width:230px;height:32px} .dim{color:#7c8791;font-size:12px} .num{font-variant-numeric:tabular-nums;color:#9aa4ad;font-size:12px}
  tr.flag td{background:#2a1d16} .warn{color:#f0a060;font-size:12px}
</style></head><body>
<h1>Local voices (${esc(engine)}) next to the Gemini reference</h1>
<p>The left player is the Gemini clip each voice is cloned from; the right one is this computer's take on a different line.
Scores: WER is how much Whisper misheard (0 is perfect), SIM is likeness to the reference voice (higher is closer), EX is the emotion dial. Orange rows failed the intelligibility check.</p>
<table><thead><tr><th>Speaker</th><th>Line</th><th>Gemini reference</th><th>Local</th><th>WER<br>SIM<br>EX</th></tr></thead>
<tbody>${body}</tbody></table></body></html>
`;
  const out = pathMod.join(REVIEW, 'review.html');
  gem.writeAtomic(out, html);
  return out;
}

// ---- Run -------------------------------------------------------------------

export async function runLocal(opts: LocalOptions, log: (s: string) => void): Promise<void> {
  const cast = JSON.parse(fs.readFileSync(pathMod.join(HERE, 'gemini-cast.json'), 'utf8')) as Cast;
  const { speakers } = await gem.loadAllJobs(pathMod.join(ROOT, 'src', 'content'), log);
  const known = speakers.map(s => s.id);
  const unknown = opts.speakers.filter(s => !known.includes(s));
  if (unknown.length) throw new Error(`Unknown speaker(s): ${unknown.join(', ')}. Known: ${known.join(', ')}`);

  const REVIEW = pathMod.join(LOCAL, 'review', opts.engine);
  const rendered = readJson<Rendered>(RENDERED_PATH, {});
  const bySpeaker = new Map(speakers.map(s => [s.id, s.jobs] as [string, Job[]]));
  log(`Hack the Dice local voice pipeline [engine=${opts.engine}, takes=${opts.takes}]${opts.review ? ' (review)' : ''}${opts.dryRun ? ' (dry run)' : ''}`);
  if (opts.remove) {
    const manifest = gem.readManifest(OUT);
    let removed = 0;
    for (const speaker of Object.keys(rendered)) {
      if (opts.speakers.length && !opts.speakers.includes(speaker)) continue;
      for (const key of Object.keys(rendered[speaker])) {
        removed++;
        if (opts.dryRun) continue;
        try { fs.unlinkSync(pathMod.join(OUT, speaker, `${key}.mp3`)); } catch { /* already gone */ }
        if (manifest[speaker]) delete manifest[speaker][key];
        delete rendered[speaker][key];
      }
      if (!opts.dryRun && !Object.keys(rendered[speaker]).length) delete rendered[speaker];
    }
    if (!opts.dryRun) { gem.writeManifest(OUT, manifest); writeJson(RENDERED_PATH, rendered); }
    log(`${opts.dryRun ? 'Would remove' : 'Removed'} ${removed} locally rendered clip(s). Gemini clips are untouched.`);
    return;
  }
  const refs = resolveRefs(bySpeaker, rendered, log);

  // ---- Plan ----
  const plan: Job[] = [];
  let skippedNoWords = 0;
  for (const sp of speakers) {
    if (opts.speakers.length && !opts.speakers.includes(sp.id)) continue;
    const ref = refs[sp.id];
    if (!ref) { log(`- ${sp.id.padEnd(13)} no reference clip yet: render one line with Gemini first (npm run voices:gemini -- --sample --speaker ${sp.id})`); continue; }
    const mine = rendered[sp.id] ?? {};
    let todo = sp.jobs.filter(j => j.key !== ref.key);
    if (!opts.review) {
      todo = todo.filter(j => {
        const onDisk = fs.existsSync(pathMod.join(OUT, j.file));
        if (opts.redoFlagged) return Boolean(mine[j.key]?.flagged);
        if (!onDisk) return true;
        return opts.force && Boolean(mine[j.key]); // never overwrite Gemini clips
      });
    }
    const speakable = todo.filter(j => hasWords(j.text));
    skippedNoWords += todo.length - speakable.length;
    todo = opts.sample ? speakable.slice(0, opts.sample) : speakable;
    const name = cast.speakers[sp.id]?.name ?? '';
    log(`  ${sp.id.padEnd(13)} ${name.padEnd(20)} ${String(todo.length).padStart(3)} to render of ${sp.jobs.length}`);
    plan.push(...todo);
  }
  const jobs = plan.slice(0, opts.maxClips);
  log('');
  log(`Total: ${jobs.length} clip(s)${jobs.length < plan.length ? ` (capped from ${plan.length})` : ''}` +
    `${skippedNoWords ? `; ${skippedNoWords} wordless line(s) like "..." stay on synth blips` : ''}.`);
  if (opts.dryRun || !jobs.length) return;

  // ---- Worker ----
  const config = readJson<{ python?: string; hfHome?: string }>(CONFIG_PATH, {});
  const python = proc.env.HTD_TTS_PYTHON || config.python;
  if (!python || !fs.existsSync(python)) {
    throw new Error('Local TTS is not set up. Run tools/local-tts/setup.ps1 once (see the README section "Voices on your own GPU").');
  }
  const refDir = pathMod.join(LOCAL, '.cache', 'refs');
  const refWav = (speaker: string) => {
    const r = refs[speaker];
    const wav = pathMod.join(refDir, `${speaker}-${r.key}.wav`);
    if (!fs.existsSync(wav)) mp3ToWav(pathMod.join(OUT, speaker, `${r.key}.mp3`), wav);
    return wav;
  };

  log('');
  log('Starting the GPU worker (the first run downloads the models, about 3 GB)...');
  const env = { ...proc.env, HF_HOME: config.hfHome ?? proc.env.HF_HOME, PYTHONUNBUFFERED: '1', TQDM_DISABLE: '1' };
  const worker = new Worker(python, opts.engine, env, log);
  const hello = await worker.next();
  if (!hello.ready) throw new Error(`worker failed to start: ${hello.error ?? 'unknown error'}`);
  log(`  ready: ${hello.device} (torch ${hello.torch})`);
  log('');

  let stopping = false;
  proc.on('SIGINT', () => { if (stopping) return; stopping = true; log('\nStopping after this clip...'); });

  const manifest = gem.readManifest(OUT);
  const rows: ReviewRow[] = [];
  const tmpDir = pathMod.join(LOCAL, '.cache', 'tmp');
  let done = 0, flagged = 0, failed = 0;
  const t0 = Date.now();

  for (const job of jobs) {
    if (stopping) break;
    const style = gem.styleFor(cast, job.speaker, job.beat, job.text);
    const d = deliveryFor(style, job.text, opts.intensity);
    const wavOut = pathMod.join(tmpDir, `${job.speaker}-${job.key}.wav`);
    let res: WorkerReply;
    try {
      res = await worker.request({
        text: job.text,
        say: spokenText(opts.engine, job.speaker, job.beat, job.text),
        ref: refWav(job.speaker),
        out: wavOut,
        takes: opts.takes,
        seed: hash32(job.key) % 1_000_000,
        ...d,
      });
    } catch (err) {
      res = { ok: false, error: (err as Error).message };
    }
    if (!res.ok) {
      failed++;
      log(`  x ${job.file}  ${res.error ?? 'failed'}`);
      if (/worker exited|could not start/.test(res.error ?? '')) break;
      continue;
    }

    const mp3 = await gem.transcodeWavToMp3(fs.readFileSync(wavOut));
    try { fs.unlinkSync(wavOut); } catch { /* temp */ }
    const duration = mp3Duration(mp3);
    if (!duration) { failed++; log(`  x ${job.file}  transcode produced no audio`); continue; }

    const target = opts.review ? pathMod.join(REVIEW, job.file) : pathMod.join(OUT, job.file);
    gem.writeAtomic(target, mp3);
    done++;
    if (res.flagged) flagged++;
    const rate = (Date.now() - t0) / 1000 / done;
    const eta = Math.round((jobs.length - done) * rate / 60);
    log(`  ${res.flagged ? '!' : '+'} ${job.file}  ${duration.toFixed(2)}s  wer ${res.wer} sim ${res.sim} ex ${d.exaggeration}  ` +
      `[${job.beat}] ${res.takes} take(s), ${res.elapsed}s  (${done}/${jobs.length}, ~${eta} min left)`);

    if (opts.review) {
      const ref = refs[job.speaker];
      rows.push({
        speaker: job.speaker, name: cast.speakers[job.speaker]?.name ?? job.speaker, beat: job.beat, text: job.text,
        ref: pathMod.relative(REVIEW, pathMod.join(OUT, job.speaker, `${ref.key}.mp3`)).replace(/\\/g, '/'),
        local: job.file, r: res, exaggeration: d.exaggeration,
      });
    } else {
      (manifest[job.speaker] ??= {})[job.key] = { file: job.file, duration: Math.round(duration * 1000) / 1000 };
      gem.writeManifest(OUT, manifest);
      (rendered[job.speaker] ??= {})[job.key] = {
        engine: opts.engine, wer: res.wer ?? 0, sim: res.sim ?? 0, flagged: Boolean(res.flagged),
        heard: res.heard ?? '', exaggeration: d.exaggeration,
      };
      writeJson(RENDERED_PATH, rendered);
    }
  }
  worker.close();

  log('');
  log(`Done: ${done} rendered (${flagged} flagged for a listen), ${failed} failed, ${Math.round((Date.now() - t0) / 60000)} min.`);
  if (opts.review && rows.length) log(`Review page: ${writeReview(rows, opts.engine, REVIEW)}`);
  else if (flagged) log('Flagged clips are listed in tools/local-tts/rendered.json. Re-roll them with --redo-flagged, or send them to Gemini.');
  if (failed) proc.exitCode = 1;
}

const isMain = Boolean((import.meta as unknown as { main?: boolean }).main);
if (isMain) {
  try {
    await runLocal(parseLocalArgs(proc.argv.slice(2)), s => console.log(s));
  } catch (err) {
    console.error(`voices-local: ${(err as Error).message}`);
    proc.exitCode = 1;
  }
}
