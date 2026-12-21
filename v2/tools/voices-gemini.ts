/**
 * Expressive voice acting pipeline (Gemini 3.8 Flash TTS):
 * Designs persistent character voices and renders every fixed dialogue line
 * from `src/content/` into `public/voice/` once, at build time. The game never
 * calls the Gemini API at runtime; it plays these MP3s and falls back to synth
 * blips for any missing or templated line (src/audio/voice.ts).
 *
 *   node --env-file-if-exists=.env tools/voices-gemini.ts [options]   (from v2/)
 *
 *   --dry-run             print the plan without calling the API or writing files
 *   --design-voices       create persistent Voice Design voices for cast speakers
 *                         missing voice_id (or all chosen speakers with --force)
 *   --use-prebuilt        synthesize using prebuilt_voice even if voice_id exists
 *   --sample              only the first line per speaker (a casting check)
 *   --speaker ID[,ID]     filter to specific speaker(s) (repeatable)
 *   --max-clips N         cap the number of clips rendered in this run
 *   --concurrency N       concurrent TTS requests (default 2)
 *   --force               re-render existing clips (or re-design voices)
 *   --no-prune            keep clips whose lines no longer exist in src/content
 *   --model MODEL         gemini-3.8-flash-tts (default) or gemini-3.8-flash-lite-tts
 *   --replace-local[=flagged]
 *                         re-render clips made on this computer by tools/voices-local.ts
 *                         (listed in tools/local-tts/rendered.json), or only the flagged ones
 *
 * Safety: reads GEMINI_API_KEY from the environment and never prints it.
 * Clean original text is ALWAYS hashed with clipKey(speaker, text) so in-game
 * subtitles and lookup keys stay stable while inline Gemini 3.8 vocal tags are
 * applied only to the API transcript.
 *
 * Runs on Node's built-in TypeScript type stripping (Node 23.6+), zero extra packages.
 */

// ---- Minimal typed access to Node built-ins (no @types/node needed for tsc) --

interface NodeFs {
  existsSync(path: string): boolean;
  mkdirSync(path: string, opts?: { recursive?: boolean }): void;
  readFileSync(path: string): Uint8Array;
  readFileSync(path: string, encoding: 'utf8'): string;
  readdirSync(path: string): string[];
  renameSync(oldPath: string, newPath: string): void;
  unlinkSync(path: string): void;
  writeFileSync(path: string, data: string | Uint8Array): void;
}
interface NodePath {
  dirname(p: string): string;
  join(...paths: string[]): string;
  resolve(...paths: string[]): string;
}
interface NodeUrl {
  fileURLToPath(url: string): string;
  pathToFileURL(path: string): URL;
}
interface NodeOs {
  tmpdir(): string;
}
interface NodeModule {
  registerHooks?: (hooks: {
    resolve?: (
      specifier: string,
      context: unknown,
      next: (specifier: string, context: unknown) => unknown,
    ) => unknown;
  }) => void;
}
interface ChildProcessLike {
  stdin: { write(chunk: Uint8Array): void; end(): void; on(ev: string, fn: (err: Error) => void): void };
  stderr: { on(ev: string, fn: (chunk: Uint8Array) => void): void };
  on(ev: 'error', fn: (err: Error) => void): void;
  on(ev: 'close', fn: (code: number | null) => void): void;
}
interface NodeChildProcess {
  spawn(cmd: string, args: string[], opts?: { stdio?: string[] }): ChildProcessLike;
}
interface NodeProcess {
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode?: number;
  pid: number;
}

const loadBuiltin = <T>(specifier: string): Promise<T> => import(/* @vite-ignore */ specifier) as Promise<T>;
const proc = (globalThis as unknown as { process: NodeProcess }).process;

const [fs, nodeMod, pathMod, urlMod, osMod, cpMod] = await Promise.all([
  loadBuiltin<NodeFs>('node:fs'),
  loadBuiltin<NodeModule>('node:module'),
  loadBuiltin<NodePath>('node:path'),
  loadBuiltin<NodeUrl>('node:url'),
  loadBuiltin<NodeOs>('node:os'),
  loadBuiltin<NodeChildProcess>('node:child_process'),
]);

// Game source files use extensionless relative imports (Vite resolves them);
// Node doesn't. Register a resolve hook that retries with `.ts` before loading
// `./mp3` or `src/content/*`.
if (typeof nodeMod.registerHooks === 'function') {
  nodeMod.registerHooks({
    resolve(specifier, context, next) {
      try {
        return next(specifier, context);
      } catch (err) {
        if (/^\.{1,2}\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) {
          return next(`${specifier}.ts`, context);
        }
        throw err;
      }
    },
  });
}

const { mp3Duration } = await import('./mp3');

const HERE = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
const ROOT = pathMod.resolve(HERE, '..');

export const VOICES_API = 'https://generativelanguage.googleapis.com/v1beta/voices';
export const INTERACTIONS_API = 'https://generativelanguage.googleapis.com/v1beta/interactions';

export const ALLOWED_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'] as const;
export type GeminiTtsModel = typeof ALLOWED_MODELS[number];

const SOURCES = ['boss-voices.ts', 'ghost.ts', 'corp-voices.ts', 'contracts.ts'] as const;
const PLACEHOLDER_RE = /\{[^{}]+\}/;

const BOOT_CAMP_BEATS = new Set([
  'throw', 'keep', 'reroll', 'execute', 'clock', 'mult', 'order', 'boss', 'graduate',
]);

// ---- Types -----------------------------------------------------------------

export interface VoiceDesign {
  display_name: string;
  gender: 'male' | 'female' | 'neutral';
  language_code: 'en-US' | 'en-GB';
  prompt: string;
}

export interface CastEntry {
  name: string;
  voice_id: string;
  prebuilt_voice: string;
  voice_design: VoiceDesign;
  default_style: string;
  beat_styles?: Record<string, string>;
}

export interface Cast {
  _readme?: string[];
  defaults?: { model?: GeminiTtsModel };
  speakers: Record<string, CastEntry>;
}

export interface Job {
  speaker: string;
  beat: string;
  key: string;
  text: string;
  file: string;
  source: string;
}

export interface SpeakerBank {
  id: string;
  source: string;
  jobs: Job[];
  sample: Job | null;
}

export type Manifest = Record<string, Record<string, { file: string; duration: number }>>;
export type ClipKey = (speaker: string, text: string) => string;
export type Transcode = (wav: Uint8Array) => Promise<Uint8Array>;

export interface Options {
  dryRun: boolean;
  designVoices: boolean;
  usePrebuilt: boolean;
  sample: boolean;
  speakers: string[];
  maxClips: number;
  concurrency: number;
  force: boolean;
  prune: boolean;
  model: GeminiTtsModel;
  /** Treat clips from tools/voices-local.ts as missing, so Gemini replaces them. */
  replaceLocal?: 'all' | 'flagged';
}

export interface Env {
  apiKey: string | undefined;
  contentDir: string;
  outDir: string;
  castPath: string;
  fetch: typeof fetch;
  transcode: Transcode;
  log: (s: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** tools/local-tts/rendered.json: which clips the local pipeline made. */
  localLedgerPath?: string;
}

type LocalLedger = Record<string, Record<string, { flagged?: boolean }>>;

export interface RunResult {
  designed: number;
  rendered: number;
  preserved: number;
  failed: number;
  pruned: number;
  planned: number;
  chars: number;
}

// ---- Arguments -------------------------------------------------------------

export function parseArgs(argv: string[]): Options {
  const o: Options = {
    dryRun: false,
    designVoices: false,
    usePrebuilt: false,
    sample: false,
    speakers: [],
    maxClips: Infinity,
    concurrency: 2,
    force: false,
    prune: true,
    model: 'gemini-3.8-flash-tts',
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--design-voices') o.designVoices = true;
    else if (a === '--use-prebuilt') o.usePrebuilt = true;
    else if (a === '--sample') o.sample = true;
    else if (a === '--force') o.force = true;
    else if (a === '--no-prune') o.prune = false;
    else if (a === '--speaker') o.speakers.push(...(argv[++i] ?? '').split(',').filter(Boolean));
    else if (a.startsWith('--speaker=')) o.speakers.push(...a.slice(10).split(',').filter(Boolean));
    else if (a === '--max-clips') o.maxClips = Number(argv[++i]);
    else if (a.startsWith('--max-clips=')) o.maxClips = Number(a.slice(12));
    else if (a === '--concurrency') o.concurrency = Number(argv[++i]);
    else if (a.startsWith('--concurrency=')) o.concurrency = Number(a.slice(14));
    else if (a === '--model') o.model = parseModel(argv[++i]);
    else if (a.startsWith('--model=')) o.model = parseModel(a.slice(8));
    else if (a === '--replace-local') o.replaceLocal = 'all';
    else if (a === '--replace-local=flagged') o.replaceLocal = 'flagged';
    else throw new Error(`Unknown option ${a}. See the header comment in tools/voices-gemini.ts.`);
  }

  if (o.maxClips !== Infinity && (!Number.isInteger(o.maxClips) || o.maxClips < 0)) {
    throw new Error('--max-clips needs a non-negative integer');
  }
  if (!Number.isInteger(o.concurrency) || o.concurrency < 1) {
    throw new Error('--concurrency needs a positive integer');
  }
  return o;
}

function parseModel(raw: string | undefined): GeminiTtsModel {
  if (raw && (ALLOWED_MODELS as readonly string[]).includes(raw)) return raw as GeminiTtsModel;
  throw new Error(`Invalid --model "${raw ?? ''}". Expected one of: ${ALLOWED_MODELS.join(', ')}`);
}

// ---- Loading all line banks with beat metadata -----------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Skip blank strings and `{placeholder}` templated lines. */
function isRenderableLine(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && !PLACEHOLDER_RE.test(v);
}

interface RawLine {
  speaker: string;
  beat: string;
  text: string;
  source: string;
}

function pushLines(out: RawLine[], speaker: string, beat: string, val: unknown, source: string): void {
  if (isRenderableLine(val)) {
    out.push({ speaker, beat, text: val, source });
  } else if (Array.isArray(val)) {
    for (const item of val) {
      if (isRenderableLine(item)) {
        out.push({ speaker, beat, text: item, source });
      } else if (isRecord(item)) {
        const sp = typeof item.speaker === 'string' && item.speaker ? item.speaker : speaker;
        const bt = typeof item.beat === 'string' && item.beat ? item.beat : beat;
        if (isRenderableLine(item.text)) out.push({ speaker: sp, beat: bt, text: item.text, source });
        if (isRenderableLine(item.answer)) out.push({ speaker: sp, beat: bt, text: item.answer, source });
        if (item.lines !== undefined) pushLines(out, sp, bt, item.lines, source);
      }
    }
  } else if (isRecord(val)) {
    for (const [k, inner] of Object.entries(val)) {
      pushLines(out, speaker, k, inner, source);
    }
  }
}

/** Extract lines from a boss, ghost, or corp voice bank (`{ id?, lines, stories?, replies?, rule? }`). */
function extractFromBank(bank: Record<string, unknown>, fallbackId: string, source: string, out: RawLine[]): boolean {
  if (!('lines' in bank) || !isRecord(bank.lines)) return false;
  const speaker = typeof bank.id === 'string' && bank.id ? bank.id : fallbackId;

  // 1. Primary `lines` record: preserve every beat / event / ghost key.
  for (const [beat, pool] of Object.entries(bank.lines)) {
    pushLines(out, speaker, beat, pool, source);
  }

  // 2. Boss stories: `stories[].lines` -> beat `'story'`.
  if (Array.isArray(bank.stories)) {
    for (const st of bank.stories) {
      if (isRecord(st) && st.lines !== undefined) {
        pushLines(out, speaker, 'story', st.lines, source);
      }
    }
  }

  // 3. Boss replies: `replies.*[].answer` -> beat `'reply'`.
  if (isRecord(bank.replies)) {
    for (const replyList of Object.values(bank.replies)) {
      if (!Array.isArray(replyList)) continue;
      for (const r of replyList) {
        if (isRecord(r) && isRenderableLine(r.answer)) {
          out.push({ speaker, beat: 'reply', text: r.answer, source });
        }
      }
    }
  }

  // 4. Optional intercepts on a bank.
  if ('intercepts' in bank && bank.intercepts !== undefined) {
    pushLines(out, speaker, 'intercept', bank.intercepts, source);
  }

  // 5. Boss rule card quip: `rule.quip` -> beat `'rule'`.
  if (isRecord(bank.rule) && isRenderableLine(bank.rule.quip)) {
    out.push({ speaker, beat: 'rule', text: bank.rule.quip, source });
  }

  return true;
}

/** Extract lines from contract definitions in `contracts.ts` if present. */
function extractFromContract(entry: Record<string, unknown>, source: string, out: RawLine[]): void {
  const defaultSpeaker =
    typeof entry.speaker === 'string' && entry.speaker ? entry.speaker : 'ghost';
  const corpSpeaker =
    typeof entry.corp === 'string' && entry.corp
      ? entry.corp
      : typeof entry.corpId === 'string' && entry.corpId
        ? entry.corpId
        : defaultSpeaker;
  const bossSpeaker =
    typeof entry.boss === 'string' && entry.boss
      ? entry.boss
      : typeof entry.bossId === 'string' && entry.bossId
        ? entry.bossId
        : defaultSpeaker;

  if (entry.briefing !== undefined) pushLines(out, defaultSpeaker, 'briefing', entry.briefing, source);
  if (entry.briefings !== undefined) pushLines(out, defaultSpeaker, 'briefing', entry.briefings, source);
  if (entry.debrief !== undefined) pushLines(out, defaultSpeaker, 'debrief', entry.debrief, source);
  if (entry.debriefs !== undefined) pushLines(out, defaultSpeaker, 'debrief', entry.debriefs, source);
  if (entry.debriefWin !== undefined) pushLines(out, defaultSpeaker, 'debrief', entry.debriefWin, source);
  if (entry.debriefLoss !== undefined) pushLines(out, defaultSpeaker, 'debrief', entry.debriefLoss, source);
  if (entry.intercept !== undefined) pushLines(out, bossSpeaker, 'intercept', entry.intercept, source);
  if (entry.intercepts !== undefined) pushLines(out, bossSpeaker, 'intercept', entry.intercepts, source);
  if (entry.corpLines !== undefined) pushLines(out, corpSpeaker, 'greet', entry.corpLines, source);
}

/**
 * Load every renderable fixed line across `src/content/` (`boss-voices.ts`,
 * `ghost.ts`, `corp-voices.ts`, and optional `contracts.ts`), preserving speaker
 * and beat metadata and hashing CLEAN original text with `clipKey(speaker, text)`.
 */
export async function loadAllJobs(
  contentDir: string,
  log: (s: string) => void = () => {},
): Promise<{ speakers: SpeakerBank[]; jobs: Job[]; clipKey: ClipKey; failed: string[] }> {
  const failed: string[] = [];
  const raw: RawLine[] = [];
  let clipKey: ClipKey | null = null;

  for (const file of SOURCES) {
    const fullPath = pathMod.join(contentDir, file);
    if (!fs.existsSync(fullPath)) continue;

    let mod: Record<string, unknown>;
    try {
      mod = await import(/* @vite-ignore */ urlMod.pathToFileURL(fullPath).href) as Record<string, unknown>;
    } catch (err) {
      log(`! could not load src/content/${file}: ${(err as Error).message.split('\n')[0]}`);
      failed.push(file);
      continue;
    }

    if (typeof mod.clipKey === 'function' && !clipKey) {
      clipKey = mod.clipKey as ClipKey;
    }

    const fallback = file.replace(/\.ts$/, '').replace(/-voices?$/, '');

    for (const value of Object.values(mod)) {
      if (isRecord(value)) {
        if (extractFromBank(value, fallback, file, raw)) continue;
        if (file === 'contracts.ts') {
          extractFromContract(value, file, raw);
        }
        for (const [k, inner] of Object.entries(value)) {
          if (isRecord(inner)) {
            if (!extractFromBank(inner, k, file, raw) && file === 'contracts.ts') {
              extractFromContract(inner, file, raw);
            }
          }
        }
      } else if (Array.isArray(value) && file === 'contracts.ts') {
        for (const item of value) {
          if (isRecord(item)) {
            if (!extractFromBank(item, 'ghost', file, raw)) {
              extractFromContract(item, file, raw);
            }
          }
        }
      }
    }
  }

  if (!clipKey) throw new Error('clipKey() not found in src/content/boss-voices.ts');

  const bySpeaker = new Map<string, { source: string; seen: Map<string, Job> }>();
  for (const line of raw) {
    const key = clipKey(line.speaker, line.text);
    let bucket = bySpeaker.get(line.speaker);
    if (!bucket) {
      bucket = { source: line.source, seen: new Map() };
      bySpeaker.set(line.speaker, bucket);
    }
    if (!bucket.seen.has(key)) {
      bucket.seen.set(key, {
        speaker: line.speaker,
        beat: line.beat,
        key,
        text: line.text,
        file: `${line.speaker}/${key}.mp3`,
        source: line.source,
      });
    }
  }

  const speakers: SpeakerBank[] = [];
  const jobs: Job[] = [];
  for (const [id, bucket] of bySpeaker) {
    const list = [...bucket.seen.values()];
    if (!list.length) continue;
    const sample =
      list.find(j => j.beat === 'intro' || j.beat === 'welcome' || j.beat === 'greet') ?? list[0];
    speakers.push({ id, source: bucket.source, jobs: list, sample });
    jobs.push(...list);
  }

  return { speakers, jobs, clipKey, failed };
}

// ---- Expressive style resolution & inline staging --------------------------

/** Deterministic 32-bit FNV-1a hash for tasteful, reproducible, non-repetitive staging. */
function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Resolve the turn-level `speech_metadata.style` for a speaker and beat.
 * Keeps styles short, vivid, and free of meta-instructions or identity overrides.
 */
export function styleFor(cast: Cast, speaker: string, beat: string, text?: string): string {
  const entry = cast.speakers[speaker];
  if (!entry) return 'natural expressive delivery';
  const styles = entry.beat_styles ?? {};

  // Mid-line upsell pivot for Dr. Scrubb when pitching PREMIUM outside already-tagged beats.
  if (
    speaker === 'antivirus' &&
    text &&
    /\bPREMIUM\b/i.test(text) &&
    beat !== 'critical' &&
    beat !== 'badArtifactOrder'
  ) {
    return 'clinical disgust snapping into bright fake salesman cheer';
  }

  if (styles[beat]) return styles[beat];

  // Compound and tutorial keys (primarily ghost).
  if (beat.endsWith('.nudge')) {
    return styles['tutorial.nudge'] ?? styles.tutorial ?? entry.default_style;
  }
  if (beat.endsWith('.done')) {
    return styles['tutorial.done'] ?? styles.tutorial ?? entry.default_style;
  }
  if (beat.startsWith('boss.')) {
    return styles.boss ?? styles.briefing ?? entry.default_style;
  }
  if (beat.startsWith('first')) {
    return styles.hint ?? styles.tutorial ?? entry.default_style;
  }
  if (BOOT_CAMP_BEATS.has(beat)) {
    return styles.tutorial ?? entry.default_style;
  }

  return entry.default_style;
}

const VALID_INLINE_TAGS = new Set([
  '<cackle>', '<chuckle>', '<snicker>', '<sigh>', '<gasp>', '<growl>', '<groan>',
  '<tsk>', '<whispers>', '<pant>', '<yawn>', '<throat-clearing>', '<short pause>',
  '<long pause>', '<laugh>', '<breath>', '<exhales>', '<hiss>', '<snort>',
  '<shriek>', '<scream>',
]);

const PAUSE_TAGS = new Set(['<short pause>', '<long pause>']);
const ANY_TAG_RE = /<[a-z -]+>/gi;

/** Convert markdown `*action*` stage cues into valid Gemini 3.8 inline vocal tags. */
function convertStageCues(text: string): string {
  return text.replace(/\*([^*]+)\*/g, (_m, inner: string) => {
    const low = inner.toLowerCase();
    if (/growl|snarl/.test(low)) return '<growl>';
    if (/pant|wag|drool|sniff/.test(low)) return '<pant>';
    if (/jazz|music|hold|silence|static/.test(low)) return '<long pause>';
    if (/sigh|exhale/.test(low)) return '<sigh>';
    if (/cackle/.test(low)) return '<cackle>';
    if (/laugh|chuckle|giggle/.test(low)) return '<chuckle>';
    if (/gasp/.test(low)) return '<gasp>';
    if (/whisper/.test(low)) return '<whispers>';
    return '<short pause>';
  });
}

function hasVocalBurst(text: string): boolean {
  const tags = text.match(ANY_TAG_RE) ?? [];
  return tags.some(t => VALID_INLINE_TAGS.has(t.toLowerCase()) && !PAUSE_TAGS.has(t.toLowerCase()));
}

/** Cap total inline tags to `maxTags` (preserving vocal bursts over extra pauses) and tidy spaces. */
function normalizeStaged(text: string, maxTags = 3): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  const matches = [...cleaned.matchAll(ANY_TAG_RE)].filter(m =>
    VALID_INLINE_TAGS.has(m[0].toLowerCase()),
  );
  if (matches.length <= maxTags) {
    return dedupeAdjacentTags(cleaned);
  }

  // Keep vocal bursts first, then earlier pauses, up to maxTags.
  const keepIndices = new Set<number>();
  for (let i = 0; i < matches.length && keepIndices.size < maxTags; i++) {
    if (!PAUSE_TAGS.has(matches[i][0].toLowerCase())) keepIndices.add(i);
  }
  for (let i = 0; i < matches.length && keepIndices.size < maxTags; i++) {
    keepIndices.add(i);
  }

  let idx = 0;
  const pruned = cleaned.replace(ANY_TAG_RE, m => {
    if (!VALID_INLINE_TAGS.has(m.toLowerCase())) return m;
    const keep = keepIndices.has(idx++);
    return keep ? m.toLowerCase() : '';
  });
  return dedupeAdjacentTags(pruned.replace(/\s+/g, ' ').trim());
}

function dedupeAdjacentTags(text: string): string {
  return text
    .replace(/(<[a-z -]+>)(?:\s*\1)+/gi, '$1')
    .replace(/([^>])\s+([,;!?])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tasteful opening vocal tag pools by speaker and beat (null entries mean leave clean). */
const OPENING_POOLS: Record<string, Record<string, readonly (string | null)[]>> = {
  antivirus: {
    intro: ['<tsk>', '<throat-clearing>', null],
    rematch: ['<tsk>', '<exhales>'],
    grudge: ['<hiss>', '<exhales>'],
    firstRoll: ['<tsk>', '<groan>', null],
    rule: ['<snicker>', '<chuckle>', null],
    weak: ['<snort>', '<snicker>'],
    big: ['<gasp>', '<shriek>'],
    half: ['<gasp>', '<exhales>'],
    critical: ['<gasp>', '<shriek>'],
    lastExecute: ['<chuckle>', '<snicker>'],
    rerollSpam: ['<tsk>', '<groan>'],
    defeat: ['<groan>', '<exhales>'],
    victory: ['<cackle>', '<chuckle>'],
    story: ['<throat-clearing>', '<sigh>', null, null],
    resume: ['<throat-clearing>', '<tsk>'],
    reply: ['<snort>', '<tsk>', null],
  },
  encryption: {
    intro: ['<chuckle>', '<sigh>', null],
    rematch: ['<sigh>', '<tsk>'],
    grudge: ['<exhales>', '<tsk>'],
    firstRoll: ['<sigh>', '<tsk>', null],
    rule: ['<tsk>', '<snort>', null],
    weak: ['<chuckle>', '<snort>'],
    big: ['<gasp>', '<throat-clearing>'],
    half: ['<gasp>', '<exhales>'],
    critical: ['<gasp>', '<breath>'],
    lastExecute: ['<sigh>', '<chuckle>'],
    rerollSpam: ['<sigh>', '<tsk>'],
    defeat: ['<sigh>', '<exhales>'],
    victory: ['<chuckle>', '<sigh>'],
    story: ['<throat-clearing>', null, null, null],
    resume: ['<throat-clearing>', '<sigh>'],
    reply: ['<snort>', '<chuckle>', null],
  },
  watchdog: {
    intro: ['<pant>', '<growl>', null],
    rematch: ['<pant>', '<chuckle>'],
    grudge: ['<growl>'],
    firstRoll: ['<pant>', '<breath>'],
    rule: ['<growl>', '<cackle>', '<pant>'],
    weak: ['<chuckle>', '<snicker>', '<pant>'],
    big: ['<shriek>', '<growl>'],
    half: ['<pant>', '<growl>'],
    critical: ['<growl>', '<hiss>'],
    lastExecute: ['<pant>', '<chuckle>'],
    rerollSpam: ['<pant>', '<snicker>'],
    idle: ['<pant>', '<whispers>'],
    defeat: ['<sigh>', '<exhales>'],
    victory: ['<pant>', '<cackle>'],
    reply: ['<pant>', '<growl>', null],
  },
  ratelimiter: {
    intro: ['<throat-clearing>', '<sigh>', null],
    rematch: ['<sigh>', '<tsk>'],
    grudge: ['<exhales>', '<tsk>'],
    firstRoll: ['<sigh>', '<tsk>'],
    rule: ['<tsk>', '<throat-clearing>', null],
    weak: ['<chuckle>', '<tsk>'],
    big: ['<gasp>', '<tsk>'],
    half: ['<exhales>', '<tsk>'],
    critical: ['<exhales>', '<breath>'],
    lastExecute: ['<throat-clearing>', '<sigh>'],
    rerollSpam: ['<tsk>', '<sigh>'],
    idle: ['<sigh>', '<throat-clearing>'],
    defeat: ['<exhales>', '<sigh>'],
    victory: ['<chuckle>', '<throat-clearing>'],
    story: ['<sigh>', null, null, null],
    resume: ['<throat-clearing>', '<sigh>'],
    reply: ['<tsk>', '<sigh>', null],
  },
  wraith: {
    intro: ['<sigh>', '<breath>', null],
    rematch: ['<sigh>', '<chuckle>'],
    grudge: ['<hiss>', '<sigh>'],
    firstRoll: ['<sigh>', '<breath>'],
    rule: ['<chuckle>', '<sigh>', null],
    weak: ['<sigh>', '<exhales>'],
    big: ['<gasp>', '<breath>'],
    half: ['<sigh>', '<gasp>'],
    critical: ['<gasp>', '<sigh>'],
    lastExecute: ['<breath>', '<sigh>'],
    rerollSpam: ['<chuckle>', '<sigh>'],
    idle: ['<sigh>', '<whispers>'],
    defeat: ['<exhales>', '<whispers>'],
    victory: ['<chuckle>', '<sigh>'],
    story: ['<sigh>', '<breath>', null, null],
    resume: ['<sigh>', '<breath>'],
    reply: ['<sigh>', '<chuckle>', null],
  },
  ransomware: {
    intro: ['<chuckle>', '<throat-clearing>', null],
    rematch: ['<chuckle>', '<snort>'],
    grudge: ['<snort>', '<groan>'],
    firstRoll: ['<chuckle>', null],
    rule: ['<chuckle>', '<snicker>', null],
    ruleUnpaid: ['<tsk>', '<snort>', '<exhales>'],
    weak: ['<snort>', '<chuckle>'],
    big: ['<groan>', '<gasp>'],
    half: ['<exhales>', '<groan>'],
    critical: ['<breath>', '<throat-clearing>'],
    lastExecute: ['<chuckle>', '<snicker>'],
    rerollSpam: ['<chuckle>', '<tsk>'],
    idle: ['<tsk>', '<exhales>'],
    defeat: ['<exhales>', '<groan>'],
    victory: ['<chuckle>', '<snicker>'],
    story: ['<chuckle>', '<throat-clearing>', null, null],
    resume: ['<throat-clearing>', '<exhales>'],
    reply: ['<snort>', '<chuckle>', null],
  },
  sandbox: {
    intro: ['<sigh>', '<whispers>', null],
    rematch: ['<sigh>', '<chuckle>'],
    grudge: ['<sigh>', '<whispers>'],
    firstRoll: ['<sigh>', null],
    rule: ['<tsk>', '<sigh>', null],
    weak: ['<chuckle>', '<sigh>'],
    big: ['<tsk>', '<exhales>'],
    half: ['<exhales>', '<sigh>'],
    critical: ['<gasp>', '<exhales>'],
    lastExecute: ['<whispers>', '<sigh>'],
    rerollSpam: ['<tsk>', '<sigh>'],
    idle: ['<whispers>', '<sigh>'],
    defeat: ['<sigh>', '<exhales>'],
    victory: ['<sigh>', '<whispers>'],
    story: ['<sigh>', null, null, null],
    resume: ['<whispers>', '<sigh>'],
    reply: ['<tsk>', '<sigh>', null],
  },
  revenant: {
    intro: ['<exhales>', '<snort>', null],
    rematch: ['<sigh>', '<exhales>'],
    grudge: ['<growl>', '<exhales>'],
    firstRoll: ['<snort>', '<sigh>'],
    rule: ['<cackle>', '<growl>'],
    restored: ['<growl>', '<cackle>'],
    weak: ['<exhales>', '<snort>'],
    big: ['<chuckle>', '<growl>'],
    half: ['<growl>', '<snort>'],
    critical: ['<growl>', '<cackle>'],
    lastExecute: ['<exhales>', '<sigh>'],
    rerollSpam: ['<snort>', '<chuckle>'],
    idle: ['<exhales>', '<breath>'],
    defeat: ['<groan>', '<gasp>'],
    victory: ['<chuckle>', '<cackle>'],
    story: ['<exhales>', '<breath>', null, null],
    resume: ['<exhales>', '<throat-clearing>'],
    reply: ['<snort>', '<chuckle>', null],
  },
  ghost: {
    skip: ['<sigh>'],
    traced: ['<sigh>', '<exhales>'],
    bossDown: ['<chuckle>', null],
    marketIdle: ['<exhales>'],
    lastExecute: ['<breath>'],
    briefing: ['<throat-clearing>', null],
    debrief: ['<exhales>', null],
  },
  omnidyne: {
    greet: ['<throat-clearing>', null],
    weak: ['<chuckle>', null],
    hurt: ['<exhales>', '<gasp>'],
    breach: ['<throat-clearing>', '<exhales>', null],
  },
  kairos: {
    greet: ['<breath>', null],
    hurt: ['<gasp>', '<breath>'],
    owned: ['<sigh>'],
  },
  helix: {
    greet: ['<snort>', null],
    weak: ['<chuckle>', '<snort>', null],
    hurt: ['<tsk>', '<exhales>'],
    traced: ['<chuckle>'],
  },
  zentra: {
    hurt: ['<exhales>', null],
    breach: ['<exhales>', null],
  },
  nullsec: {
    greet: ['<yawn>', '<sigh>'],
    weak: ['<yawn>', '<sigh>', null],
    hurt: ['<groan>', '<exhales>'],
    breach: ['<sigh>', '<exhales>', null],
    owned: ['<yawn>'],
  },
  archon: {
    weak: ['<chuckle>', null, null],
    hurt: ['<breath>', null],
    traced: ['<exhales>'],
  },
};

/**
 * Transform a clean dialogue line into a Gemini 3.8 TTS verbatim transcript
 * enriched with tasteful, deterministic, context-aware inline vocal tags.
 *
 * IMPORTANT: Callers MUST ALWAYS hash the original unmodified `text` with
 * `clipKey(speaker, text)` — never the return value of `stageLine`.
 */
export function stageLine(speaker: string, beat: string, text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;

  // Handle pure ellipsis lines (e.g. watchdog idle '...') so TTS produces eerie breath instead of silence.
  if (/^\.{2,}$/.test(trimmed)) {
    return speaker === 'watchdog' ? '<pant> <short pause> <growl>' : '<breath> <long pause>';
  }

  let s = convertStageCues(trimmed);

  // Explicit laughter / hush / sniff words inside the transcript.
  s = s.replace(/\bHAHAHA\b\.?/g, '<laugh>');
  s = s.replace(/\bHa!/g, '<snicker> Ha!');
  s = s.replace(/\bHeh\./g, '<chuckle> Heh.');
  s = s.replace(/\bhehe\.\s*HEHE\./g, '<snicker> hehe. HEHE.');
  s = s.replace(/\bsniff sniff\./gi, '<breath> sniff sniff.');
  s = s.replace(/\bShh\.\s*Shh\./g, '<whispers> Shh. Shh.');

  // Speaker-specific mid-line emotional pivots & exclamation spikes.
  if (speaker === 'antivirus') {
    if (/^(?:Oh\.\s*OH\.|AH\.\s*AH\.)/.test(s)) s = `<gasp> ${s}`;
    // Snap into fake salesman mode right before PREMIUM upsells.
    s = s.replace(
      /(Upgrade to PREMIUM|Thirty percent off PREMIUM|That log is PREMIUM ONLY)/i,
      '<throat-clearing> <short pause> $1',
    );
  } else if (speaker === 'encryption') {
    if (/^Hm\./.test(s)) s = `<tsk> ${s}`;
    else if (/^Stop\.\s*Stop!/.test(s)) s = `<gasp> ${s}`;
    else if (/^OVERRATED\?/.test(s)) s = `<gasp> ${s}`;
  } else if (speaker === 'watchdog') {
    if (/^YELP\./.test(s)) s = `<shriek> ${s}`;
    else if (/^SQUIRREL\b/.test(s)) s = `<gasp> ${s}`;
    else if (/^(?:CRUNCH\.|MINE MINE)/.test(s)) s = `<growl> ${s}`;
    else if (/^BARK BARK/.test(s)) s = `<pant> ${s}`;
  } else if (speaker === 'ratelimiter') {
    s = s.replace(/^Excuse me\.\s*EXCUSE me\./, '<tsk> Excuse me. <short pause> EXCUSE me.');
    s = s.replace(/^Please hold\.(?!\s*<)/, 'Please hold. <short pause>');
  } else if (speaker === 'wraith') {
    if (/^Ahh\.\.\./.test(s)) s = `<sigh> ${s}`;
    else if (/^I am fading!/.test(s)) s = `<gasp> ${s}`;
  } else if (speaker === 'ransomware') {
    if (/^HEY\.\s*HEY!/.test(s)) s = `<snort> ${s}`;
    else if (/^Ka-ching\b/.test(s)) s = `<chuckle> ${s}`;
    else if (/^Whoa, whoa, whoa\./.test(s)) s = `<tsk> ${s}`;
  } else if (speaker === 'sandbox') {
    if (/^Aww\./.test(s)) s = `<sigh> ${s}`;
    else if (/^No no no\b/.test(s)) s = `<tsk> ${s}`;
    s = s.replace(/(GO TO YOUR ROOM\.)/, '<short pause> $1');
  } else if (speaker === 'revenant') {
    if (/^I\.\s*AM\.\s*BACK\./.test(s)) s = `<growl> ${s}`;
    s = s.replace(/(NOT FOUND\?\?)/, '<gasp> $1');
  }

  // Mid-line dramatic pauses on ellipses (`...`) or em-dashes (`—` / ` -- `).
  let pauseAdded = false;
  s = s.replace(/\.\.\.(?=\s+\S)(?!\s*<)/g, m => {
    if (pauseAdded) return m;
    pauseAdded = true;
    return `${m} <short pause>`;
  });
  if (!pauseAdded) {
    s = s.replace(/(\s+—\s+|\s+--\s+)(?!<)/, '$1<short pause> ');
  }

  // Tasteful, non-repetitive opening vocal tag if no vocal burst is present yet.
  if (!hasVocalBurst(s)) {
    const pool = OPENING_POOLS[speaker]?.[beat];
    if (pool && pool.length > 0) {
      const pick = pool[hash32(`${speaker}|${beat}|${trimmed}`) % pool.length];
      if (pick) s = `${pick} ${s}`;
    }
  }

  return normalizeStaged(s, 3);
}

// ---- Manifest & atomic file helpers ----------------------------------------

let tmpSeq = 0;

export function writeAtomic(targetPath: string, content: string | Uint8Array): void {
  fs.mkdirSync(pathMod.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.${proc.pid}.${++tmpSeq}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, targetPath);
}

export function readManifest(outDir: string): Manifest {
  try {
    const m = JSON.parse(fs.readFileSync(pathMod.join(outDir, 'manifest.json'), 'utf8'));
    return m && typeof m === 'object' && !Array.isArray(m) ? (m as Manifest) : {};
  } catch {
    return {};
  }
}

/** Sorted speaker & clip keys so manifest diffs stay clean in version control. */
export function writeManifest(outDir: string, m: Manifest): void {
  const sorted: Manifest = {};
  for (const s of Object.keys(m).sort()) {
    const keys = Object.keys(m[s]).sort();
    if (!keys.length) continue;
    sorted[s] = Object.fromEntries(keys.map(k => [k, m[s][k]]));
  }
  writeAtomic(pathMod.join(outDir, 'manifest.json'), JSON.stringify(sorted, null, 2) + '\n');
}

function writeCast(castPath: string, cast: Cast): void {
  writeAtomic(castPath, JSON.stringify(cast, null, 2) + '\n');
}

const round = (n: number) => Math.round(n * 1000) / 1000;

// ---- Audio decoding & ffmpeg transcoding -----------------------------------

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Extract the last model_output audio base64 payload from a Gemini Interactions API response.
 * Matches the exact verified Gemini 3.8 Flash TTS Interactions response contract.
 */
export function extractAudioBase64(json: unknown): string {
  if (!isRecord(json) || !Array.isArray(json.steps)) {
    throw new Error('Gemini response missing steps[]');
  }
  const audioPart = (json.steps as unknown[])
    .filter((s): s is Record<string, unknown> => isRecord(s) && s.type === 'model_output')
    .flatMap(s => (Array.isArray(s.content) ? s.content : []))
    .filter((c): c is Record<string, unknown> => isRecord(c) && c.type === 'audio')
    .at(-1);

  if (!audioPart || typeof audioPart.data !== 'string' || !audioPart.data.trim()) {
    throw new Error('Gemini response contained no model_output audio data');
  }
  return audioPart.data;
}

/**
 * Default WAV -> MP3 transcoder via system `ffmpeg` using a unique temp file.
 * Injectable via `env.transcode` so unit tests never need real `ffmpeg`.
 */
export async function transcodeWavToMp3(wav: Uint8Array): Promise<Uint8Array> {
  const tmpMp3 = pathMod.join(osMod.tmpdir(), `htd-gemini-${proc.pid}-${++tmpSeq}.mp3`);
  const args = ['-y', '-f', 'wav', '-i', 'pipe:0', '-codec:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', tmpMp3];
  try {
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = cpMod.spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
      const stderrChunks: Uint8Array[] = [];
      child.stderr.on('data', chunk => stderrChunks.push(chunk));
      child.stdin.on('error', () => { /* ffmpeg may close early on invalid input; close handler reports it */ });
      child.on('error', err => rejectPromise(new Error(`ffmpeg spawn failed: ${err.message}`)));
      child.on('close', code => {
        if (code === 0) {
          resolvePromise();
        } else {
          const msg = new TextDecoder().decode(concatBytes(stderrChunks)).trim().split('\n').slice(-3).join(' ');
          rejectPromise(new Error(`ffmpeg exited with code ${code}${msg ? `: ${msg}` : ''}`));
        }
      });
      child.stdin.write(wav);
      child.stdin.end();
    });
    return fs.readFileSync(tmpMp3);
  } finally {
    try { if (fs.existsSync(tmpMp3)) fs.unlinkSync(tmpMp3); } catch { /* best-effort cleanup */ }
  }
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

// ---- Gemini 3.8 Flash TTS API calls ----------------------------------------

class Fatal extends Error {}

const defaultSleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Short, safe error description: status and API message only, never headers or key. */
async function describeError(res: Response): Promise<{ status: string; message: string }> {
  let body = '';
  try { body = await res.text(); } catch { /* no body */ }
  try {
    const j = JSON.parse(body) as { error?: { status?: string; code?: number; message?: string } };
    if (j?.error) {
      return {
        status: String(j.error.status ?? j.error.code ?? res.status),
        message: String(j.error.message ?? ''),
      };
    }
  } catch { /* not JSON */ }
  return { status: String(res.status), message: body.slice(0, 200) };
}

async function fetchWithRetry(url: string, body: unknown, env: Env): Promise<unknown> {
  const sleep = env.sleep ?? defaultSleep;
  for (let attempt = 0; ; attempt++) {
    const res = await env.fetch(url, {
      method: 'POST',
      headers: {
        'x-goog-api-key': env.apiKey!,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (res.ok) return res.json();

    const err = await describeError(res);
    const what = `${res.status} ${err.status}${err.message ? ` - ${err.message}` : ''}`;
    if (res.status === 401 || res.status === 403) {
      throw new Fatal(`Gemini API refused the key (${what}). Check GEMINI_API_KEY in v2/.env.`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      const wait = 2000 * 2 ** attempt;
      env.log(`  ~ ${res.status}, retrying in ${wait / 1000}s`);
      await sleep(wait);
      continue;
    }
    throw new Error(what);
  }
}

/**
 * Create a persistent custom voice via Gemini 3.8 Voice Design (`POST /v1beta/voices`).
 */
export async function designVoice(
  entry: CastEntry,
  model: GeminiTtsModel,
  env: Env,
): Promise<{ id: string; sampleAudio?: string }> {
  const payload = {
    store: true,
    voice: {
      model,
      type: 'prompted',
      display_name: entry.voice_design.display_name,
      gender: entry.voice_design.gender,
      language_code: entry.voice_design.language_code,
      prompted: { input: entry.voice_design.prompt },
    },
  };
  const json = await fetchWithRetry(VOICES_API, payload, env);
  if (!isRecord(json) || typeof json.id !== 'string' || !json.id.trim()) {
    throw new Error('Voice Design response missing .id');
  }
  const sampleAudio =
    isRecord(json.sample_audio) && typeof json.sample_audio.data === 'string'
      ? json.sample_audio.data
      : undefined;
  return { id: json.id, sampleAudio };
}

/**
 * Synthesize a single line via the Gemini Interactions API (`POST /v1beta/interactions`),
 * returning raw 24kHz WAV bytes.
 */
async function synthesizeWav(
  voice: string,
  style: string,
  stagedText: string,
  model: GeminiTtsModel,
  env: Env,
): Promise<Uint8Array> {
  const payload = {
    model,
    store: false,
    input: [{
      type: 'user_input',
      content: [{
        type: 'text',
        text: stagedText,
        annotations: [{
          type: 'speech_metadata',
          style,
        }],
      }],
    }],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [{ voice }],
    },
  };

  const json = await fetchWithRetry(INTERACTIONS_API, payload, env);
  return base64ToBytes(extractAudioBase64(json));
}

function resolveVoice(entry: CastEntry, usePrebuilt: boolean): { voice: string; kind: 'designed' | 'prebuilt' } {
  if (!usePrebuilt && entry.voice_id && entry.voice_id.trim()) {
    return { voice: entry.voice_id.trim(), kind: 'designed' };
  }
  return { voice: entry.prebuilt_voice, kind: 'prebuilt' };
}

// ---- Main pipeline run -----------------------------------------------------

export async function run(opts: Options, env: Env): Promise<RunResult> {
  const log = env.log;
  const cast = JSON.parse(fs.readFileSync(env.castPath, 'utf8')) as Cast;
  const { speakers: allSpeakers, failed: loadFailed } = await loadAllJobs(env.contentDir, log);
  const dryRun = opts.dryRun || !env.apiKey;

  const unknown = opts.speakers.filter(s => !allSpeakers.some(x => x.id === s) && !cast.speakers[s]);
  if (unknown.length) {
    throw new Error(
      `Unknown speaker(s): ${unknown.join(', ')}. Known: ${allSpeakers.map(s => s.id).join(', ')}`,
    );
  }

  const chosen = opts.speakers.length
    ? allSpeakers.filter(s => opts.speakers.includes(s.id))
    : allSpeakers;

  log(
    `Hack the Dice Gemini 3.8 voice pipeline${dryRun ? ' (dry run)' : ''} [model=${opts.model}]` +
      `${opts.designVoices ? ', design-voices' : ''}` +
      `${opts.usePrebuilt ? ', prebuilt' : ''}` +
      `${opts.sample ? ', sample' : ''}`,
  );
  if (!env.apiKey && !opts.dryRun) {
    log('  No GEMINI_API_KEY set: dry run. Add GEMINI_API_KEY to v2/.env and run with --env-file-if-exists=.env.');
  }
  log('');

  // ---- Phase 1: Voice Design (--design-voices) ------------------------------
  let designed = 0;
  let designFailed = 0;
  if (opts.designVoices) {
    const targets = opts.speakers.length ? opts.speakers : Object.keys(cast.speakers);
    for (const id of targets) {
      const entry = cast.speakers[id];
      if (!entry) {
        log(`- ${id.padEnd(13)} not in gemini-cast.json, skipped`);
        continue;
      }
      if (entry.voice_id && !opts.force) {
        log(`  ${id.padEnd(13)} ${entry.name.padEnd(20)} already designed (${entry.voice_id})`);
        continue;
      }
      if (dryRun) {
        log(`  ${id.padEnd(13)} ${entry.name.padEnd(20)} would design (${entry.voice_design.gender}, ${entry.voice_design.language_code})`);
        continue;
      }
      try {
        const res = await designVoice(entry, opts.model, env);
        entry.voice_id = res.id;
        writeCast(env.castPath, cast); // atomic persist after every designed voice
        designed++;
        log(`  + designed ${id.padEnd(13)} -> ${res.id}${res.sampleAudio ? ' (preview received)' : ''}`);
      } catch (err) {
        if (err instanceof Fatal) {
          log(`\nSTOPPED: ${err.message}`);
          proc.exitCode = 1;
          return { designed, rendered: 0, preserved: 0, failed: designFailed + 1, pruned: 0, planned: 0, chars: 0 };
        }
        designFailed++;
        log(`  x design ${id}: ${(err as Error).message}`);
      }
    }

    // If `--design-voices` was requested alone (without `--sample` or `--max-clips`), stop cleanly after designing.
    if (!opts.sample && opts.maxClips === Infinity) {
      log('');
      if (dryRun) log('Dry run: no voices created.');
      else log(`Voice design complete: ${designed} designed, ${designFailed} failed.`);
      if (designFailed) proc.exitCode = 1;
      return { designed, rendered: 0, preserved: 0, failed: designFailed, pruned: 0, planned: 0, chars: 0 };
    }
    log('');
  }

  // ---- Phase 2: Plan rendering & preserve existing clips --------------------
  const manifest = readManifest(env.outDir);
  let ledger: LocalLedger = {};
  if (env.localLedgerPath && fs.existsSync(env.localLedgerPath)) {
    try { ledger = JSON.parse(fs.readFileSync(env.localLedgerPath, 'utf8')) as LocalLedger; } catch { ledger = {}; }
  }
  const allPending: Job[] = [];
  const prunes: string[] = [];
  let preserved = 0;

  for (const sp of chosen) {
    const entry = cast.speakers[sp.id];
    const dir = pathMod.join(env.outDir, sp.id);
    const onDisk = new Set(
      fs.existsSync(dir)
        ? fs.readdirSync(dir).filter(f => f.endsWith('.mp3')).map(f => f.slice(0, -4))
        : [],
    );
    // Locally rendered clips count as missing when Gemini is asked to replace them.
    for (const [key, info] of Object.entries(ledger[sp.id] ?? {})) {
      if (opts.replaceLocal === 'all' || (opts.replaceLocal && info.flagged)) onDisk.delete(key);
    }

    const wantedJobs = opts.sample ? (sp.sample ? [sp.sample] : []) : sp.jobs;
    const entries = (manifest[sp.id] ??= {});

    // Preserve every existing clip on disk unless --force is set, ensuring manifest coverage.
    for (const job of wantedJobs) {
      if (onDisk.has(job.key) && !opts.force) {
        preserved++;
        if (!entries[job.key]) {
          const bytes = fs.readFileSync(pathMod.join(env.outDir, job.file));
          entries[job.key] = { file: job.file, duration: round(mp3Duration(bytes)) };
        }
      }
    }

    // Stale clips: only evaluated on a full pass over a speaker whose source loaded cleanly.
    if (!opts.sample && opts.prune) {
      const validKeys = new Set(sp.jobs.map(j => j.key));
      for (const key of new Set([...onDisk, ...Object.keys(entries)])) {
        if (!validKeys.has(key)) prunes.push(`${sp.id}/${key}`);
      }
    }

    const label = `${sp.id.padEnd(13)} ${(entry?.name ?? '').padEnd(20)}`;
    if (!entry) {
      log(`- ${label} not in gemini-cast.json, skipped (${sp.jobs.length} lines, ${sp.source})`);
      continue;
    }

    const resolved = resolveVoice(entry, opts.usePrebuilt);
    if (!resolved.voice) {
      log(`- ${label} no voice_id or prebuilt_voice, skipped`);
      continue;
    }

    const todo = wantedJobs.filter(j => opts.force || !onDisk.has(j.key));
    const spChars = todo.reduce((n, j) => n + j.text.length, 0);
    const haveCount = wantedJobs.length - todo.length;
    log(
      `  ${label} ${String(haveCount).padStart(3)}/${String(wantedJobs.length).padEnd(3)} on disk, ` +
        `${String(todo.length).padStart(3)} to render (${String(spChars).padStart(5)} chars) ` +
        `[${resolved.kind}: ${resolved.voice}]`,
    );
    allPending.push(...todo);
  }

  // Prune removed speakers only on an unfiltered full run where all sources loaded.
  if (!opts.sample && opts.prune && !opts.speakers.length && !loadFailed.length) {
    for (const s of Object.keys(manifest)) {
      if (!allSpeakers.some(x => x.id === s)) {
        for (const key of Object.keys(manifest[s])) prunes.push(`${s}/${key}`);
      }
    }
  }

  const jobs = opts.maxClips < allPending.length ? allPending.slice(0, opts.maxClips) : allPending;
  const chars = jobs.reduce((n, j) => n + j.text.length, 0);

  log('');
  log(
    `Total: ${jobs.length} to render (${preserved} preserved on disk), ${chars} clean characters` +
      (jobs.length < allPending.length ? ` [capped at --max-clips ${opts.maxClips} of ${allPending.length} missing]` : '') +
      `.`,
  );
  if (prunes.length) log(`Stale clips ${dryRun ? 'that would be pruned' : 'to prune'}: ${prunes.length}`);
  if (loadFailed.length) log(`Note: ${loadFailed.join(', ')} failed to load, so nothing of theirs is pruned.`);

  if (dryRun) {
    log(env.apiKey ? '\nDry run: nothing sent, nothing written.' : '\nDry run: nothing sent. Add GEMINI_API_KEY to v2/.env to render.');
    return { designed, rendered: 0, preserved, failed: designFailed, pruned: 0, planned: jobs.length, chars };
  }

  // ---- Phase 3: Concurrent synthesis + transcode + atomic manifest writes ---
  let rendered = 0;
  let failed = designFailed;
  let fatalError: Fatal | null = null;
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (!fatalError) {
      const idx = cursor++;
      if (idx >= jobs.length) return;
      const job = jobs[idx];
      const entry = cast.speakers[job.speaker];
      const { voice } = resolveVoice(entry, opts.usePrebuilt);
      const style = styleFor(cast, job.speaker, job.beat, job.text);
      const staged = stageLine(job.speaker, job.beat, job.text);

      try {
        const wav = await synthesizeWav(voice, style, staged, opts.model, env);
        const mp3 = await env.transcode(wav);
        const duration = mp3Duration(mp3);
        if (!duration) throw new Error('transcoded output was not valid MP3 audio');

        const fullPath = pathMod.join(env.outDir, job.file);
        writeAtomic(fullPath, mp3);
        (manifest[job.speaker] ??= {})[job.key] = { file: job.file, duration: round(duration) };
        writeManifest(env.outDir, manifest); // atomic write after every clip
        if (ledger[job.speaker]?.[job.key] && env.localLedgerPath) {
          delete ledger[job.speaker][job.key];
          writeAtomic(env.localLedgerPath, JSON.stringify(ledger, null, 2) + '\n');
        }
        rendered++;
        log(`  + ${job.file}  ${duration.toFixed(2)}s  [${job.beat}]`);
      } catch (err) {
        if (err instanceof Fatal) {
          fatalError = err;
          failed++;
          return;
        }
        failed++;
        log(`  x ${job.file}  ${(err as Error).message}`);
      }
    }
  };

  if (jobs.length) {
    log('');
    const workerCount = Math.min(opts.concurrency, jobs.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  if (fatalError) {
    log(`\nSTOPPED: ${(fatalError as Fatal).message}`);
    writeManifest(env.outDir, manifest);
    proc.exitCode = 1;
    return { designed, rendered, preserved, failed, pruned: 0, planned: jobs.length, chars };
  }

  let pruned = 0;
  for (const p of prunes) {
    const [s, key] = p.split('/');
    try { fs.unlinkSync(pathMod.join(env.outDir, s, `${key}.mp3`)); } catch { /* manifest-only entry */ }
    if (manifest[s]) delete manifest[s][key];
    pruned++;
  }
  writeManifest(env.outDir, manifest);

  log(`\nDone: ${rendered} rendered, ${preserved} preserved, ${failed} failed, ${pruned} pruned.`);
  if (failed) proc.exitCode = 1;
  return { designed, rendered, preserved, failed, pruned, planned: jobs.length, chars };
}

// ---- CLI entry point -------------------------------------------------------

const isMain = Boolean((import.meta as unknown as { main?: boolean }).main);
if (isMain) {
  try {
    const opts = parseArgs(proc.argv.slice(2));
    const key = proc.env.GEMINI_API_KEY?.trim() || undefined;
    await run(opts, {
      apiKey: key,
      contentDir: pathMod.join(ROOT, 'src', 'content'),
      outDir: pathMod.join(ROOT, 'public', 'voice'),
      castPath: pathMod.join(HERE, 'gemini-cast.json'),
      localLedgerPath: pathMod.join(HERE, 'local-tts', 'rendered.json'),
      fetch: globalThis.fetch,
      transcode: transcodeWavToMp3,
      log: s => console.log(s),
    });
  } catch (err) {
    console.error(`voices-gemini: ${(err as Error).message}`);
    proc.exitCode = 1;
  }
}
