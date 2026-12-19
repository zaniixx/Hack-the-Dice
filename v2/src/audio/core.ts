/**
 * The audio core: one AudioContext, one mixer, saved volumes.
 *
 * Everything that makes a sound plugs into one of three buses, and the buses
 * meet at a master with a compressor on it:
 *
 *   music ──► duck ──┐
 *   sfx ─────────────┼──► master ──► compressor ──► analyser ──► speakers
 *   voice ───────────┘
 *
 * `duck` sits after the music volume so a voice line can push the music down
 * without touching the level the player chose, and lets it back up when the
 * line ends.
 *
 * The graph is built by `buildGraph`, which takes any BaseAudioContext. The game
 * gets the live one from `unlockAudio()` on the first gesture; tests and the
 * dev page build the same graph on an OfflineAudioContext to render music
 * without a sound card.
 *
 * Nothing here touches `window` or `localStorage` at import time, so the pure
 * parts of the audio folder stay importable from Vitest in Node.
 */

export interface AudioGraph {
  ctx: BaseAudioContext;
  /** Master volume (and mute). */
  master: GainNode;
  /** Music volume. Feeds `duck`. */
  music: GainNode;
  /** Voice ducking on the music, 1 = untouched. */
  duck: GainNode;
  sfx: GainNode;
  voice: GainNode;
  /** After the compressor, for meters and scopes. */
  analyser: AnalyserNode;
  /** Two seconds of white noise, shared by every percussive sound. */
  noise: AudioBuffer;
}

export interface AudioSettings {
  master: number; // 0..1 slider positions, mapped to gain by `toGain`
  music: number;
  sfx: number;
  voice: number;
  muted: boolean;
}

const STORAGE_KEY = 'htd.v2.audio';
const DEFAULTS: AudioSettings = { master: 0.8, music: 0.6, sfx: 0.8, voice: 0.9, muted: false };

/**
 * Fixed trims under the sliders: the music sits under the game, never over it,
 * and the voice sits on top of both.
 */
const TRIM = { master: 0.9, music: 0.5, sfx: 1.0, voice: 1.15 };

/** Sliders are linear; ears are not. A squared curve feels even across the travel. */
const toGain = (v: number) => Math.max(0, Math.min(1, v)) ** 2;

let settings: AudioSettings | null = null;
let live: AudioGraph | null = null;
const readyListeners: ((g: AudioGraph) => void)[] = [];

// ---- Settings ---------------------------------------------------------------

/** The saved volumes. Read from localStorage once, on first use. */
export function getAudioSettings(): AudioSettings {
  if (!settings) {
    settings = { ...DEFAULTS };
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
      if (raw) {
        const saved = JSON.parse(raw) as Partial<AudioSettings>;
        for (const k of ['master', 'music', 'sfx', 'voice'] as const) {
          if (typeof saved[k] === 'number' && Number.isFinite(saved[k])) settings[k] = Math.max(0, Math.min(1, saved[k]));
        }
        if (typeof saved.muted === 'boolean') settings.muted = saved.muted;
      }
    } catch { /* private mode or junk in storage: defaults */ }
  }
  return settings;
}

/** Change one or more volumes; applied at once and saved. */
export function setAudioSettings(patch: Partial<AudioSettings>): AudioSettings {
  const s = getAudioSettings();
  Object.assign(s, patch);
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* full or blocked */ }
  if (live) applySettings(live);
  return s;
}

/** Put the saved volumes on a graph's buses, with a short ramp so slider drags don't zipper. */
function applySettings(g: AudioGraph, immediate = false) {
  const s = getAudioSettings();
  const set = (node: GainNode, v: number) => {
    if (immediate) node.gain.value = v;
    else node.gain.setTargetAtTime(v, g.ctx.currentTime, 0.02);
  };
  set(g.master, s.muted ? 0 : toGain(s.master) * TRIM.master);
  set(g.music, toGain(s.music) * TRIM.music);
  set(g.sfx, toGain(s.sfx) * TRIM.sfx);
  set(g.voice, toGain(s.voice) * TRIM.voice);
}

// ---- The graph --------------------------------------------------------------

/**
 * Build the mixer on a context. Pass `applyVolumes: false` to leave every bus
 * at unity, which is what an offline test render wants (it measures the music,
 * not the player's settings).
 */
export function buildGraph(ctx: BaseAudioContext, applyVolumes = true): AudioGraph {
  const master = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  // Gentle glue rather than squash: catches the payout pile-ups and boss stingers.
  comp.threshold.value = -14;
  comp.knee.value = 10;
  comp.ratio.value = 4;
  comp.attack.value = 0.004;
  comp.release.value = 0.2;
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  master.connect(comp).connect(analyser).connect(ctx.destination);

  const music = ctx.createGain();
  const duck = ctx.createGain();
  music.connect(duck).connect(master);
  const sfx = ctx.createGain();
  sfx.connect(master);
  const voice = ctx.createGain();
  voice.connect(master);

  // Two seconds so the random start offsets never make the loop audible.
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

  const g: AudioGraph = { ctx, master, music, duck, sfx, voice, analyser, noise };
  if (applyVolumes) applySettings(g, true);
  return g;
}

/** The live graph, or null before the first gesture. */
export function getGraph(): AudioGraph | null {
  return live;
}

/** Run `fn` with the live graph as soon as it exists (now, if it already does). */
export function onAudioReady(fn: (g: AudioGraph) => void): void {
  if (live) fn(live);
  else readyListeners.push(fn);
}

/**
 * Start audio on the first user gesture (browsers require one). Safe to call
 * on every gesture: later calls only resume a suspended context.
 */
export function unlockAudio(): void {
  if (live) {
    const c = live.ctx as AudioContext;
    if (c.state === 'suspended' && !document.hidden) void c.resume();
    return;
  }
  if (typeof AudioContext === 'undefined') return; // no Web Audio here: stay silent
  let ctx: AudioContext;
  try {
    ctx = new AudioContext({ latencyHint: 'interactive' });
  } catch {
    return;
  }
  live = buildGraph(ctx);
  // Some browsers create the context suspended even inside a gesture.
  if (ctx.state === 'suspended') void ctx.resume();

  // A hidden tab makes no sound and burns no CPU: suspend, and pick up where we
  // left off when it comes back. The audio clock stops while suspended, so the
  // music's look-ahead scheduler simply waits rather than piling up steps.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void ctx.suspend();
    else void ctx.resume();
  });

  for (const fn of readyListeners.splice(0)) fn(live);
}

// ---- Ducking ----------------------------------------------------------------

let duckHolders = 0;

/**
 * Push the music down while something important talks. Calls nest: the music
 * comes back up only when every holder has released.
 *
 * @returns a release function; call it once when the line ends.
 */
export function holdDuck(depth = 0.3, attack = 0.08, release = 0.45): () => void {
  const g = live;
  if (!g) return () => {};
  duckHolders++;
  g.duck.gain.cancelScheduledValues(g.ctx.currentTime);
  g.duck.gain.setTargetAtTime(depth, g.ctx.currentTime, attack / 3);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    duckHolders = Math.max(0, duckHolders - 1);
    if (duckHolders === 0) {
      g.duck.gain.cancelScheduledValues(g.ctx.currentTime);
      g.duck.gain.setTargetAtTime(1, g.ctx.currentTime, release / 3);
    }
  };
}

// ---- Small shared helpers ---------------------------------------------------

/** Near-silence: exponential ramps must stay above zero. */
export const SILENT = 0.0001;

/** MIDI note number to Hz (69 = A4 = 440). */
export const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/**
 * A generated reverb impulse: stereo noise under an exponential decay, a
 * little darker as it fades. No impulse files, like everything else.
 */
export function makeImpulse(ctx: BaseAudioContext, seconds = 2.6, decay = 3): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      // One-pole lowpass whose coefficient falls with time: the tail loses its top end.
      const k = 0.9 - 0.75 * t;
      lp = lp + k * ((Math.random() * 2 - 1) - lp);
      d[i] = lp * Math.pow(1 - t, decay);
    }
  }
  return buf;
}
