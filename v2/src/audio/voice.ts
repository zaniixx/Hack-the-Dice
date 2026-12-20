/**
 * Voices: pre-rendered voice acting when there is a clip, RPG text blips when
 * there isn't.
 *
 * Clips come from tools/voices-gemini.ts (Gemini 3.8 Flash TTS) or
 * tools/voices.ts (ElevenLabs), rendered at build time, never live, and are
 * listed in `voice/manifest.json` next to the page:
 *
 *   { "<speaker>": { "<key>": { "file": "<speaker>/<key>.mp3", "duration": 2.41 } } }
 *
 * `file` is relative to the `voice/` folder. The key is `clipKey(speaker, text)`
 * from content/boss-voices.ts, a hash of the exact line, so an edited line
 * simply has no clip until the tool renders it, and falls back to blips.
 *
 * `playVoiceLine` is synchronous because the dialogue director needs to know
 * *now* how long the line will speak for (to pace the typing and the next
 * line). The duration comes from the manifest, so it is known even while the
 * clip is still being fetched and decoded; a clip that arrives a moment late
 * still plays, one that arrives too late to match the text is skipped.
 *
 * Every voice sound goes through the voice bus, and a clip ducks the music for
 * as long as it speaks. Clips are coloured at playback by their speaker's
 * machine (VOICE_FX: a CRT speaker, a radio collar, a tape library).
 */
import { clipKey } from '../content/boss-voices';
import { getGraph, holdDuck, makeImpulse, onAudioReady, SILENT, type AudioGraph } from './core';

export interface BlipVoice { wave: OscillatorType; pitch: number; jitter: number; rate: number }

export interface ClipEntry { file: string; duration: number }
export type VoiceManifest = Record<string, Record<string, ClipEntry>>;

/** How late (seconds) a clip may start after it was asked for and still play. */
const MAX_LATE = 0.35;

let manifest: VoiceManifest = {};
let manifestLoad: Promise<VoiceManifest> | null = null;
/** Decoded clips by file, and the in-flight loads. */
const buffers = new Map<string, AudioBuffer>();
const loading = new Map<string, Promise<AudioBuffer | null>>();
/** Encoded bytes, fetchable before the audio context exists (decoding needs one). */
const fetched = new Map<string, Promise<ArrayBuffer | null>>();

// ---- The manifest -----------------------------------------------------------

/**
 * Fetch the manifest. Runs once at startup (on import, in a browser); pass
 * `force` to refresh after rendering new clips during development.
 */
export function loadVoiceManifest(force = false): Promise<VoiceManifest> {
  if (manifestLoad && !force) return manifestLoad;
  if (typeof fetch === 'undefined' || typeof document === 'undefined') return Promise.resolve(manifest);
  manifestLoad = fetch(voiceUrl('manifest.json'), { cache: force ? 'reload' : 'default' })
    .then(r => (r.ok ? r.json() : {}))
    .then((m: unknown) => {
      manifest = m && typeof m === 'object' && !Array.isArray(m) ? (m as VoiceManifest) : {};
      return manifest;
    })
    .catch(() => manifest);
  return manifestLoad;
}

/** URLs relative to the page, so the build works from any sub-path (/v2/ on Pages). */
function voiceUrl(rel: string): string {
  return new URL(`voice/${rel}`, document.baseURI).href;
}

/** The clip for a line, if the manifest has one. */
export function clipFor(speaker: string, text: string): ClipEntry | null {
  return manifest[speaker]?.[clipKey(speaker, text)] ?? null;
}

/** How many clips each speaker has (dev page readout). */
export function voiceCoverage(): Record<string, number> {
  return Object.fromEntries(Object.entries(manifest).map(([k, v]) => [k, Object.keys(v).length]));
}

// ---- Loading clips ----------------------------------------------------------

function fetchBytes(file: string): Promise<ArrayBuffer | null> {
  let p = fetched.get(file);
  if (!p) {
    p = fetch(voiceUrl(file)).then(r => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
    fetched.set(file, p);
  }
  return p;
}

/** Fetch and decode a clip once; later calls share the same promise. */
function loadClip(file: string): Promise<AudioBuffer | null> {
  const have = buffers.get(file);
  if (have) return Promise.resolve(have);
  const inFlight = loading.get(file);
  if (inFlight) return inFlight;
  const g = getGraph();
  if (!g) return fetchBytes(file).then(() => null); // warm the bytes; decode once audio exists
  const p = fetchBytes(file)
    // decodeAudioData detaches its input, so decode a copy and keep the bytes reusable.
    .then(bytes => (bytes ? g.ctx.decodeAudioData(bytes.slice(0)) : null))
    .then(buf => {
      if (buf) buffers.set(file, buf);
      else loading.delete(file); // let a later call retry
      return buf;
    })
    .catch(() => { loading.delete(file); return null; });
  loading.set(file, p);
  return p;
}

/**
 * Warm every clip a speaker has. Call it when their fight is coming (the node
 * map, the intro cutscene) so the first line plays on time. Cheap to repeat.
 */
export function preloadVoice(speaker: string): void {
  void loadVoiceManifest().then(m => {
    const clips = m[speaker];
    if (!clips) return;
    const decodeAll = () => { for (const c of Object.values(clips)) void loadClip(c.file); };
    if (getGraph()) decodeAll();
    else {
      for (const c of Object.values(clips)) void fetchBytes(c.file);
      onAudioReady(decodeAll);
    }
  });
}

// ---- Per-speaker voice FX ----------------------------------------------------

/**
 * How a speaker's clips are coloured at playback: the machine they speak
 * through. The clips on disk stay clean (so recasting or re-mixing never needs
 * a re-render); this chain is built per line, in Web Audio.
 */
export interface VoiceFx {
  /** Band limits in Hz: the size of the speaker they talk through. */
  highpass?: number;
  lowpass?: number;
  /** A resonant bump (the cone, the plastic housing). gain in dB. */
  peak?: { freq: number; gain: number; q: number };
  /** Saturation 0..1: a small, overdriven speaker. */
  drive?: number;
  /** Radio static and pops, 0..1. */
  crackle?: number;
  /** Tape wow (slow) and flutter (fast) as pitch wobble in cents. */
  wow?: { rate: number; depth: number; flutter?: number };
  /** An echo: seconds, feedback 0..1, wet 0..1. */
  delay?: { time: number; feedback: number; mix: number };
  /** Room/space wet level 0..1. */
  reverb?: number;
  /** Output trim (linear), to level the presets against each other. */
  gain?: number;
}

/** The presets, by speaker id. Change them live with `setVoiceFx` (the dev page does). */
export const VOICE_FX: Record<string, VoiceFx> = {
  /** DR. SCRUBB: a tinny beige-tower CRT speaker, honky and a little overdriven. */
  antivirus: { highpass: 480, lowpass: 4200, peak: { freq: 1800, gain: 7, q: 1.6 }, drive: 0.3, gain: 0.95 },
  /** KEYMASTER: a clean, expensive HSM. Barely touched: a little low cut and a cold room. */
  encryption: { highpass: 90, reverb: 0.12, peak: { freq: 5000, gain: 1.5, q: 0.7 } },
  /** GOOD BOY: the radio collar. Narrow band, crunchy, crackling. */
  watchdog: { highpass: 650, lowpass: 3300, drive: 0.55, crackle: 0.5, peak: { freq: 1400, gain: 4, q: 1.2 }, gain: 0.9 },
  /** MS. THROTTLE: on hold. A light telephone EQ, never quite all the way. */
  ratelimiter: { highpass: 320, lowpass: 3600, peak: { freq: 1500, gain: 3, q: 1 }, drive: 0.12 },
  /** VEX: through a chain of proxies. Airy, echoing, far away. */
  wraith: { highpass: 140, delay: { time: 0.31, feedback: 0.38, mix: 0.32 }, reverb: 0.38, peak: { freq: 7000, gain: 3, q: 0.7 } },
  /** BIG LENNY: in the vault. A bit of warmth and a small metal room. */
  ransomware: { lowpass: 7500, drive: 0.18, reverb: 0.1, peak: { freq: 220, gain: 2, q: 0.8 } },
  /** MOTHER: a baby monitor, soft and close, slightly band-limited. */
  sandbox: { highpass: 220, lowpass: 6200, peak: { freq: 2800, gain: 2.5, q: 1 }, reverb: 0.14 },
  /** LAZARUS.EXE: lives on a tape library. Wow, flutter, hiss and saturation. */
  revenant: { lowpass: 6500, drive: 0.25, wow: { rate: 0.6, depth: 16, flutter: 4 }, crackle: 0.12, reverb: 0.22 },
  /** GHOST: the headset comm line. Clear, a little boxed in. */
  ghost: { highpass: 260, lowpass: 5200, peak: { freq: 2500, gain: 2, q: 1 }, drive: 0.08 },
  /** OMNIDYNE: corporate lobby PA & IVR ceiling speaker. Bright, polite, faintly cavernous. */
  omnidyne: { highpass: 340, lowpass: 4800, peak: { freq: 2200, gain: 3, q: 1.1 }, reverb: 0.16, gain: 0.92 },
  /** KAIROS BIOTECH: glass clean-room intercom. Airy, sterile, clinical sheen. */
  kairos: { highpass: 240, lowpass: 6400, peak: { freq: 3800, gain: 2.5, q: 0.9 }, reverb: 0.2, gain: 0.92 },
  /** HELIX CAPITAL: expensive boardroom speakerphone. Warm low-mid weight, crisp polish. */
  helix: { highpass: 140, lowpass: 6800, peak: { freq: 280, gain: 1.8, q: 0.8 }, drive: 0.06, reverb: 0.08, gain: 0.94 },
  /** ZENTRA DEFENSE: encrypted tactical UHF radio. Narrow, punchy, light static. */
  zentra: { highpass: 520, lowpass: 3400, peak: { freq: 1900, gain: 4, q: 1.3 }, drive: 0.28, crackle: 0.22, gain: 0.9 },
  /** NULLSEC ORBITAL: cheap low-orbit satellite downlink. Thin, distant, faint relay echo. */
  nullsec: { highpass: 380, lowpass: 3900, drive: 0.15, crackle: 0.18, delay: { time: 0.19, feedback: 0.18, mix: 0.14 }, gain: 0.9 },
  /** ARCHON AI: vast cold mainframe chamber. Pristine top end, subtle metallic reflection. */
  archon: { highpass: 120, peak: { freq: 6200, gain: 2.5, q: 0.8 }, delay: { time: 0.11, feedback: 0.22, mix: 0.16 }, reverb: 0.26, gain: 0.94 },
};

/** Replace (or clear, with null) a speaker's playback FX. */
export function setVoiceFx(speaker: string, fx: VoiceFx | null): void {
  if (fx) VOICE_FX[speaker] = fx;
  else delete VOICE_FX[speaker];
}

/** A soft-clip curve; `amount` 0..1. Cached per amount. */
const curves = new Map<number, Float32Array<ArrayBuffer>>();
function driveCurve(amount: number): Float32Array<ArrayBuffer> {
  const key = Math.round(amount * 100);
  let c = curves.get(key);
  if (!c) {
    const k = 1 + amount * 12;
    c = new Float32Array(1024);
    for (let i = 0; i < c.length; i++) {
      const x = (i / (c.length - 1)) * 2 - 1;
      c[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    curves.set(key, c);
  }
  return c;
}

/** Sparse pops over a faint hiss: two seconds of radio static, built once per context. */
let crackleBuf: AudioBuffer | null = null;
function crackleBuffer(ctx: BaseAudioContext): AudioBuffer {
  if (crackleBuf && crackleBuf.sampleRate === ctx.sampleRate) return crackleBuf;
  const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) {
    d[i] = (Math.random() * 2 - 1) * 0.08;
    if (Math.random() < 0.0009) { // a pop: a short decaying burst
      const amp = 0.4 + Math.random() * 0.6;
      for (let j = 0; j < 60 && i + j < d.length; j++) d[i + j] += (Math.random() * 2 - 1) * amp * (1 - j / 60);
    }
  }
  return (crackleBuf = b);
}

let fxImpulse: AudioBuffer | null = null;

/**
 * Build a speaker's chain into the voice bus. Returns the node to feed and the
 * extra sources it started (LFOs, static), so a stopped line can stop them.
 */
function buildFx(g: AudioGraph, src: AudioBufferSourceNode, fx: VoiceFx | undefined, seconds: number): { input: AudioNode; extras: AudioScheduledSourceNode[] } {
  const ctx = g.ctx;
  const extras: AudioScheduledSourceNode[] = [];
  if (!fx) return { input: g.voice, extras };
  const t = ctx.currentTime;
  const out = ctx.createGain();
  out.gain.value = fx.gain ?? 1;
  out.connect(g.voice);

  // Series: highpass -> lowpass -> peak -> drive -> out
  let head: AudioNode = out;
  const chain: AudioNode[] = [];
  const biquad = (type: BiquadFilterType, f: number, q = 0.707, gain = 0) => {
    const b = ctx.createBiquadFilter();
    b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = gain;
    chain.push(b);
  };
  if (fx.highpass) biquad('highpass', fx.highpass, 0.8);
  if (fx.lowpass) biquad('lowpass', fx.lowpass, 0.8);
  if (fx.peak) biquad('peaking', fx.peak.freq, fx.peak.q, fx.peak.gain);
  if (fx.drive) {
    const pre = ctx.createGain();
    pre.gain.value = 1 + fx.drive * 2;
    const ws = ctx.createWaveShaper();
    ws.curve = driveCurve(fx.drive);
    ws.oversample = '2x';
    const post = ctx.createGain();
    post.gain.value = 1 / (1 + fx.drive * 1.2);
    chain.push(pre, ws, post);
  }
  for (let i = chain.length - 1; i >= 0; i--) { chain[i].connect(head); head = chain[i]; }

  // Parallel sends off the processed signal: echo and room.
  const last = chain.length ? chain[chain.length - 1] : null;
  const tap = last ?? head;
  if (fx.delay) {
    const d = ctx.createDelay(2);
    d.delayTime.value = fx.delay.time;
    const fb = ctx.createGain();
    fb.gain.value = fx.delay.feedback;
    const wet = ctx.createGain();
    wet.gain.value = fx.delay.mix;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 3000;
    tap.connect(d).connect(tone).connect(fb).connect(d);
    tone.connect(wet).connect(g.voice);
  }
  if (fx.reverb) {
    if (!fxImpulse || fxImpulse.sampleRate !== ctx.sampleRate) fxImpulse = makeImpulse(ctx, 1.6, 3);
    const conv = ctx.createConvolver();
    conv.buffer = fxImpulse;
    const wet = ctx.createGain();
    wet.gain.value = fx.reverb;
    tap.connect(conv).connect(wet).connect(g.voice);
  }

  // Tape: modulate the clip's own pitch.
  if (fx.wow) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = fx.wow.rate;
    const depth = ctx.createGain();
    depth.gain.value = fx.wow.depth;
    lfo.connect(depth).connect(src.detune);
    lfo.start(t);
    extras.push(lfo);
    if (fx.wow.flutter) {
      const fl = ctx.createOscillator();
      fl.frequency.value = 7.5;
      const fd = ctx.createGain();
      fd.gain.value = fx.wow.flutter;
      fl.connect(fd).connect(src.detune);
      fl.start(t);
      extras.push(fl);
    }
  }

  // Static under the line, band-limited like the voice, fading with it.
  if (fx.crackle) {
    const n = ctx.createBufferSource();
    n.buffer = crackleBuffer(ctx);
    n.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2200;
    bp.Q.value = 0.6;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(SILENT, t);
    ng.gain.linearRampToValueAtTime(0.12 * fx.crackle, t + 0.05);
    ng.gain.setValueAtTime(0.12 * fx.crackle, t + seconds);
    ng.gain.linearRampToValueAtTime(SILENT, t + seconds + 0.15);
    n.connect(bp).connect(ng).connect(out);
    n.start(t, Math.random() * 1.5);
    extras.push(n);
  }

  // Stop the extras when the line is over (stopVoice stops them sooner).
  for (const e of extras) e.stop(t + seconds + 0.3);
  return { input: head, extras };
}

// ---- Playing lines ----------------------------------------------------------

let current: { src: AudioBufferSourceNode | null; extras: AudioScheduledSourceNode[]; release: () => void; token: number } | null = null;
let token = 0;

/**
 * Plays the pre-rendered clip for this line if one exists. Returns its
 * duration in seconds, or null if there is no clip (then the caller uses blips).
 */
export function playVoiceLine(speaker: string, text: string): { duration: number } | null {
  const clip = clipFor(speaker, text);
  const g = getGraph();
  if (!clip || !g) return null;
  stopVoice();

  const my = ++token;
  const asked = g.ctx.currentTime;
  current = { src: null, extras: [], release: holdDuck(0.3), token: my };

  const start = (buf: AudioBuffer) => {
    if (!current || current.token !== my) return; // superseded or stopped meanwhile
    if (g.ctx.currentTime - asked > MAX_LATE) { stopVoice(); return; } // too late to match the text
    const src = g.ctx.createBufferSource();
    src.buffer = buf;
    const fx = buildFx(g, src, VOICE_FX[speaker], buf.duration);
    src.connect(fx.input);
    current.extras = fx.extras;
    src.onended = () => {
      if (current?.token !== my) return;
      current.release();
      current = null;
    };
    src.start();
    current.src = src;
  };

  const ready = buffers.get(clip.file);
  if (ready) start(ready);
  else void loadClip(clip.file).then(buf => {
    if (buf) start(buf);
    else if (current?.token === my) stopVoice();
  });

  return { duration: clip.duration };
}

/** Stops any playing voice clip. */
export function stopVoice(): void {
  if (!current) return;
  const c = current;
  current = null;
  for (const n of [c.src, ...c.extras]) {
    try { n?.stop(); } catch { /* already ended */ }
  }
  c.release();
}

// ---- Blips ------------------------------------------------------------------

let lastBlip = 0;

/**
 * One speech blip in this voice (the RPG text-sound fallback). Call it per
 * typed character, or every other one; `voice.rate` is the character's
 * speaking speed in characters per second. A blip is a short pitched syllable
 * through a formant-ish bandpass with the voice's jitter on its pitch, so a
 * run of them babbles rather than beeps.
 */
export function speakBlip(voice: BlipVoice): void {
  const g = getGraph();
  if (!g) return;
  const ctx = g.ctx;
  const t = ctx.currentTime;
  // Never stack: a burst of calls in one frame is still one syllable.
  if (t - lastBlip < 0.03) return;
  lastBlip = t;

  const jitter = 1 + (Math.random() * 2 - 1) * voice.jitter;
  const hz = Math.max(40, voice.pitch * jitter);
  const len = Math.max(0.035, Math.min(0.09, 0.9 / Math.max(1, voice.rate)));

  const o = ctx.createOscillator();
  o.type = voice.wave;
  o.frequency.setValueAtTime(hz, t);
  // A small fall at the end of each syllable, like speech.
  o.frequency.exponentialRampToValueAtTime(hz * 0.88, t + len);

  // A formant: an open vowel band a couple of octaves above the pitch, moving per syllable.
  const formant = ctx.createBiquadFilter();
  formant.type = 'bandpass';
  formant.frequency.value = Math.min(3200, hz * (2.2 + Math.random() * 1.4));
  formant.Q.value = 1.4;

  // The dry fundamental, so low voices keep their weight.
  const body = ctx.createGain();
  body.gain.value = 0.45;

  const env = ctx.createGain();
  env.gain.setValueAtTime(SILENT, t);
  env.gain.exponentialRampToValueAtTime(0.16, t + 0.006);
  env.gain.setValueAtTime(0.16, t + len * 0.6);
  env.gain.exponentialRampToValueAtTime(SILENT, t + len);

  o.connect(formant).connect(env);
  o.connect(body).connect(env);
  env.connect(g.voice);
  o.start(t);
  o.stop(t + len + 0.02);
}

// Fetch the manifest as soon as the game loads, so the first line can use it.
if (typeof window !== 'undefined') void loadVoiceManifest();
