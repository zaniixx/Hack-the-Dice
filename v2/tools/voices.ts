/**
 * Voice acting pipeline: renders the boss (and GHOST) line banks with
 * ElevenLabs into public/voice, once, at build time. The game never calls
 * ElevenLabs; it plays these files and falls back to synth blips for any line
 * without one (src/audio/voice.ts).
 *
 *   node --env-file=.env tools/voices.ts [options]          (from v2/)
 *
 *   --dry-run         print the plan and cost; send nothing (the default with no key)
 *   --sample          only the first intro line of each speaker (a casting check)
 *   --max-chars N     refuse to send more than N characters in this run
 *                     (default 1000 with --sample, unlimited otherwise)
 *   --speaker ID      only this speaker (repeatable, or comma-separated)
 *   --force           re-render lines that already have a clip
 *   --no-prune        keep clips whose lines no longer exist
 *
 * How it decides what to render: each line's file is
 * `public/voice/<speaker>/<clipKey(speaker, text)>.mp3`, the same hash the game
 * looks up. A line whose file exists is never paid for again; an edited line
 * has a new key, so only it is rendered, and its old clip is pruned. The
 * manifest (`public/voice/manifest.json`) is rebuilt from the files on disk,
 * with each clip's duration read from its MP3 frame headers (tools/mp3.ts).
 *
 * The API (checked against the ElevenLabs API reference, 2026-12):
 *   POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128
 *   header xi-api-key; JSON { text, model_id, voice_settings, seed }; response = the audio file.
 *
 * Safety: the key is read from ELEVENLABS_API_KEY (v2/.env, gitignored) and is
 * never printed. No request is sent without it, or in a dry run, or when the
 * planned characters exceed --max-chars.
 *
 * Runs on Node's built-in TypeScript type stripping (Node 23.6+), no packages.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mp3Duration } from './mp3.ts';

// The game's source uses extensionless imports (Vite resolves them); Node
// doesn't. Retry a failed relative import with `.ts` so content files that
// import each other still load here.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (err) {
      if (/^\.{1,2}\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const API = 'https://api.elevenlabs.io/v1/text-to-speech';

/** Content files that may hold voice banks: any export shaped `{ id, lines }` (or a record of them). */
const SOURCES = ['boss-voices.ts', 'ghost.ts', 'corp-voices.ts'];

// ---- Types -----------------------------------------------------------------

interface VoiceSettings { stability?: number; similarity_boost?: number; style?: number; speed?: number; use_speaker_boost?: boolean }
interface CastEntry { name?: string; voice_id: string; model_id?: string; output_format?: string; voice_settings?: VoiceSettings; direction?: string }
interface Cast {
  defaults: { model_id: string; output_format: string; credits_per_char?: number; voice_settings: VoiceSettings };
  speakers: Record<string, CastEntry>;
}
interface Speaker { id: string; source: string; lines: string[]; first: string | null }
type Manifest = Record<string, Record<string, { file: string; duration: number }>>;
interface Job { speaker: string; key: string; text: string; file: string }

export interface Options {
  dryRun: boolean;
  sample: boolean;
  maxChars: number;
  speakers: string[];
  force: boolean;
  prune: boolean;
}

/** Everything the run touches, overridable so the pipeline can be tested without the network or the real folders. */
export interface Env {
  apiKey: string | undefined;
  contentDir: string;
  outDir: string;
  castPath: string;
  fetch: typeof fetch;
  log: (s: string) => void;
}

// ---- Arguments -------------------------------------------------------------

export function parseArgs(argv: string[]): Options {
  const o: Options = { dryRun: false, sample: false, maxChars: NaN, speakers: [], force: false, prune: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--sample') o.sample = true;
    else if (a === '--force') o.force = true;
    else if (a === '--no-prune') o.prune = false;
    else if (a === '--speaker') o.speakers.push(...(argv[++i] ?? '').split(',').filter(Boolean));
    else if (a.startsWith('--speaker=')) o.speakers.push(...a.slice(10).split(',').filter(Boolean));
    else if (a === '--max-chars') o.maxChars = Number(argv[++i]);
    else if (a.startsWith('--max-chars=')) o.maxChars = Number(a.slice(12));
    else throw new Error(`Unknown option ${a}. See the comment at the top of tools/voices.ts.`);
  }
  if (Number.isNaN(o.maxChars)) o.maxChars = o.sample ? 1000 : Infinity;
  if (!(o.maxChars >= 0)) throw new Error('--max-chars needs a number');
  return o;
}

// ---- Loading the line banks ------------------------------------------------

type ClipKey = (speaker: string, text: string) => string;

/** Pull every string out of a `lines` object, in order, without duplicates. */
function collectStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') { if (v.trim() && !out.includes(v)) out.push(v); }
  else if (Array.isArray(v)) for (const x of v) collectStrings(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) collectStrings(x, out);
  return out;
}

function asBank(v: unknown, fallbackId: string): { id: string; lines: unknown } | null {
  if (!v || typeof v !== 'object' || !('lines' in v)) return null;
  const id = 'id' in v && typeof v.id === 'string' ? v.id : fallbackId;
  return { id, lines: (v as { lines: unknown }).lines };
}

export async function loadSpeakers(contentDir: string, log: (s: string) => void): Promise<{ speakers: Speaker[]; clipKey: ClipKey; failed: string[] }> {
  const failed: string[] = [];
  const speakers = new Map<string, Speaker>();
  let clipKey: ClipKey | null = null;

  for (const file of SOURCES) {
    const path = join(contentDir, file);
    if (!existsSync(path)) continue;
    let mod: Record<string, unknown>;
    try {
      mod = await import(pathToFileURL(path).href);
    } catch (err) {
      log(`! could not load src/content/${file}: ${(err as Error).message.split('\n')[0]}`);
      failed.push(file);
      continue;
    }
    if (typeof mod.clipKey === 'function' && !clipKey) clipKey = mod.clipKey as ClipKey;
    const fallback = file.replace(/\.ts$/, '').replace(/-voices?$/, '');
    for (const value of Object.values(mod)) {
      const banks: { id: string; lines: unknown }[] = [];
      const single = asBank(value, fallback);
      if (single) banks.push(single);
      else if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [k, inner] of Object.entries(value)) { const b = asBank(inner, k); if (b) banks.push(b); }
      }
      for (const b of banks) {
        const lines = collectStrings(b.lines);
        if (!lines.length || speakers.has(b.id)) continue;
        // The casting sample is the first intro line, the one a player hears first.
        const intro = (b.lines as Record<string, unknown>)?.intro;
        const first = Array.isArray(intro) && typeof intro[0] === 'string' ? intro[0] : lines[0];
        speakers.set(b.id, { id: b.id, source: file, lines, first });
      }
    }
  }
  if (!clipKey) throw new Error('clipKey() not found in src/content/boss-voices.ts');
  return { speakers: [...speakers.values()], clipKey, failed };
}

// ---- Manifest ----------------------------------------------------------------

function readManifest(outDir: string): Manifest {
  try {
    const m = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8'));
    return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  } catch {
    return {};
  }
}

/** Sorted keys so the manifest diffs cleanly in git. */
function writeManifest(outDir: string, m: Manifest) {
  const sorted: Manifest = {};
  for (const s of Object.keys(m).sort()) {
    const keys = Object.keys(m[s]).sort();
    if (!keys.length) continue;
    sorted[s] = Object.fromEntries(keys.map(k => [k, m[s][k]]));
  }
  mkdirSync(outDir, { recursive: true });
  const tmp = join(outDir, 'manifest.json.tmp');
  writeFileSync(tmp, JSON.stringify(sorted, null, 2) + '\n');
  renameSync(tmp, join(outDir, 'manifest.json'));
}

const round = (n: number) => Math.round(n * 1000) / 1000;

// ---- The API -----------------------------------------------------------------

class Fatal extends Error {}

/** A short, safe description of an API error: status and the API's message, never headers. */
async function describeError(res: Response): Promise<{ status: string; message: string }> {
  let body = '';
  try { body = await res.text(); } catch { /* no body */ }
  try {
    const j = JSON.parse(body);
    const d = j?.detail;
    if (Array.isArray(d)) return { status: 'validation', message: d.map((x: { msg?: string; loc?: unknown[] }) => `${x.loc?.join('.') ?? ''}: ${x.msg ?? ''}`).join('; ') };
    if (d && typeof d === 'object') return { status: String(d.status ?? d.code ?? res.status), message: String(d.message ?? '') };
    if (typeof d === 'string') return { status: String(res.status), message: d };
  } catch { /* not JSON */ }
  return { status: String(res.status), message: body.slice(0, 200) };
}

async function render(job: Job, cast: Cast, env: Env): Promise<Uint8Array> {
  const c = cast.speakers[job.speaker];
  const model = c.model_id ?? cast.defaults.model_id;
  const format = c.output_format ?? cast.defaults.output_format;
  const voice_settings = { ...cast.defaults.voice_settings, ...c.voice_settings };
  // A seed from the key: re-rendering the same line with the same settings gives (nearly) the same take.
  const seed = parseInt(job.key, 36) % 4294967295;
  const url = `${API}/${encodeURIComponent(c.voice_id)}?output_format=${encodeURIComponent(format)}`;

  for (let attempt = 0; ; attempt++) {
    const res = await env.fetch(url, {
      method: 'POST',
      headers: { 'xi-api-key': env.apiKey!, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({ text: job.text, model_id: model, voice_settings, seed }),
    });
    if (res.ok) return new Uint8Array(await res.arrayBuffer());

    const err = await describeError(res);
    const what = `${res.status} ${err.status}${err.message ? ` - ${err.message}` : ''}`;
    if (err.status === 'quota_exceeded' || res.status === 402) throw new Fatal(`Out of credits (${what}). Clips rendered so far are kept.`);
    if (res.status === 401 || res.status === 403) throw new Fatal(`The API refused the key (${what}). Check ELEVENLABS_API_KEY in v2/.env.`);
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      const wait = 2000 * 2 ** attempt;
      env.log(`  ~ ${res.status}, retrying in ${wait / 1000}s`);
      await new Promise(r => setTimeout(r, wait));
      continue;
    }
    // 422 (bad voice id / model / setting) and anything else: skip this line, keep going.
    throw new Error(what);
  }
}

// ---- The run -----------------------------------------------------------------

export async function run(opts: Options, env: Env): Promise<{ rendered: number; failed: number; planned: number; chars: number }> {
  const log = env.log;
  const cast: Cast = JSON.parse(readFileSync(env.castPath, 'utf8'));
  const { speakers: all, clipKey, failed: loadFailed } = await loadSpeakers(env.contentDir, log);
  const dryRun = opts.dryRun || !env.apiKey;

  const unknown = opts.speakers.filter(s => !all.some(x => x.id === s));
  if (unknown.length) throw new Error(`No line bank for speaker(s): ${unknown.join(', ')}. Known: ${all.map(s => s.id).join(', ')}`);
  const chosen = opts.speakers.length ? all.filter(s => opts.speakers.includes(s.id)) : all;

  const manifest = readManifest(env.outDir);
  const jobs: Job[] = [];
  const prunes: string[] = [];

  log(`Hack the Dice voice pipeline${dryRun ? ' (dry run)' : ''}${opts.sample ? ', sample: first intro line per speaker' : ''}`);
  if (!env.apiKey && !opts.dryRun) log('  No ELEVENLABS_API_KEY set: dry run. Put the key in v2/.env and run with --env-file=.env.');
  log('');

  for (const sp of chosen) {
    const c = cast.speakers[sp.id];
    const cast_ok = !!c?.voice_id && !c.voice_id.startsWith('REPLACE_');
    const dir = join(env.outDir, sp.id);
    const onDisk = new Set(existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.mp3')).map(f => f.slice(0, -4)) : []);
    const wantedLines = opts.sample ? (sp.first ? [sp.first] : []) : sp.lines;
    const wanted = new Map(wantedLines.map(t => [clipKey(sp.id, t), t]));
    const entries = (manifest[sp.id] ??= {});

    // Bring the manifest in line with the files: every clip on disk that a line still wants gets an entry.
    for (const [key] of wanted) {
      if (onDisk.has(key) && !(opts.force && cast_ok)) {
        const file = `${sp.id}/${key}.mp3`;
        if (!entries[key]) entries[key] = { file, duration: round(mp3Duration(readFileSync(join(env.outDir, file)))) };
      }
    }

    // Stale clips: only judged on a full pass over a speaker whose source loaded.
    if (!opts.sample && opts.prune) {
      const allKeys = new Set(sp.lines.map(t => clipKey(sp.id, t)));
      for (const key of new Set([...onDisk, ...Object.keys(entries)])) if (!allKeys.has(key)) prunes.push(`${sp.id}/${key}`);
    }

    const todo = [...wanted].filter(([key]) => opts.force || !onDisk.has(key));
    const chars = todo.reduce((n, [, t]) => n + t.length, 0);
    const label = `${sp.id.padEnd(12)} ${(c?.name ?? '').padEnd(20)}`;
    if (!c) { log(`- ${label} not in voice-cast.json, skipped (${sp.lines.length} lines, ${sp.source})`); continue; }
    if (!cast_ok) { log(`- ${label} no voice_id yet, skipped (${todo.length} lines would render)`); continue; }
    log(`  ${label} ${wanted.size - todo.length}/${wanted.size} done, ${todo.length} to render (${chars} chars)`);
    for (const [key, text] of todo) {
      jobs.push({ speaker: sp.id, key, text, file: `${sp.id}/${key}.mp3` });
      log(`      ${key}  ${String(text.length).padStart(3)}  "${text.length > 90 ? text.slice(0, 87) + '...' : text}"`);
    }
  }

  // Speakers in the manifest with no line bank at all (renamed or removed): prune too,
  // but only on a full, unfiltered run where every source loaded.
  if (!opts.sample && opts.prune && !opts.speakers.length && !loadFailed.length) {
    for (const s of Object.keys(manifest)) {
      if (!all.some(x => x.id === s)) for (const key of Object.keys(manifest[s])) prunes.push(`${s}/${key}`);
    }
  }

  const chars = jobs.reduce((n, j) => n + j.text.length, 0);
  const rate = cast.defaults.credits_per_char ?? 1;
  log('');
  log(`Total: ${jobs.length} clips, ${chars} characters, about ${Math.ceil(chars * rate)} credits (at ${rate} credit/char).`);
  if (prunes.length) log(`Stale clips ${dryRun ? 'that would be pruned' : 'to prune'}: ${prunes.length}`);
  if (loadFailed.length) log(`Note: ${loadFailed.join(', ')} failed to load, so nothing of theirs is pruned.`);

  if (chars > opts.maxChars) {
    log(`\nABORTED: ${chars} characters exceeds --max-chars ${opts.maxChars}. Nothing was sent.`);
    process.exitCode = 2;
    return { rendered: 0, failed: 0, planned: jobs.length, chars };
  }

  if (dryRun) {
    // A dry run writes nothing, not even the manifest.
    log(env.apiKey ? '\nDry run: nothing sent, nothing written.' : '\nDry run: nothing sent. Add the key to v2/.env to render.');
    return { rendered: 0, failed: 0, planned: jobs.length, chars };
  }

  // ---- Render, one at a time (the free tier allows little concurrency), saving as we go.
  let rendered = 0;
  let failed = 0;
  log('');
  for (const job of jobs) {
    try {
      const bytes = await render(job, cast, env);
      const duration = mp3Duration(bytes);
      if (!duration) throw new Error('response was not MP3 audio');
      const path = join(env.outDir, job.file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path + '.tmp', bytes);
      renameSync(path + '.tmp', path);
      (manifest[job.speaker] ??= {})[job.key] = { file: job.file, duration: round(duration) };
      writeManifest(env.outDir, manifest); // after every clip, so a crash loses nothing paid for
      rendered++;
      log(`  + ${job.file}  ${duration.toFixed(2)}s`);
    } catch (err) {
      if (err instanceof Fatal) {
        log(`\nSTOPPED: ${err.message}`);
        process.exitCode = 1;
        writeManifest(env.outDir, manifest);
        return { rendered, failed: failed + 1, planned: jobs.length, chars };
      }
      failed++;
      log(`  x ${job.file}  ${(err as Error).message}`);
    }
  }

  for (const p of prunes) {
    const [s, key] = p.split('/');
    try { unlinkSync(join(env.outDir, s, `${key}.mp3`)); } catch { /* manifest-only entry */ }
    if (manifest[s]) delete manifest[s][key];
  }
  writeManifest(env.outDir, manifest);
  log(`\nDone: ${rendered} rendered, ${failed} failed, ${prunes.length} pruned.`);
  if (failed) process.exitCode = 1;
  return { rendered, failed, planned: jobs.length, chars };
}

// ---- Entry point -------------------------------------------------------------

if (import.meta.main) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const key = process.env.ELEVENLABS_API_KEY?.trim() || undefined;
    await run(opts, {
      apiKey: key,
      contentDir: join(ROOT, 'src', 'content'),
      outDir: join(ROOT, 'public', 'voice'),
      castPath: join(HERE, 'voice-cast.json'),
      fetch: globalThis.fetch,
      log: s => console.log(s),
    });
  } catch (err) {
    console.error(`voices: ${(err as Error).message}`);
    process.exitCode = 1;
  }
}
