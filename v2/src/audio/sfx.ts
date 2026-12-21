/**
 * Sound effects, synthesized live. No audio files.
 *
 * Dice clacks are driven by real impact speeds from the physics recording, so
 * a hard throw sounds hard. Everything else is a short envelope on one or two
 * oscillators, or filtered noise.
 *
 * All of it plays on the SFX bus of the shared mixer (audio/core.ts), so the
 * player's SFX volume and the master compressor apply. `unlockAudio` lives in
 * the core now and is re-exported here, unchanged, for the callers that
 * already import it from this file.
 */
import { getGraph, unlockAudio, SILENT } from './core';

export { unlockAudio };

/** The SFX level under the bus volume: the old private master was 0.55. */
const SFX_TRIM = 0.55;
let out: GainNode | null = null;

/** This module's input on the SFX bus, made on first use. */
function bus(): { ctx: BaseAudioContext; out: GainNode; noise: AudioBuffer } | null {
  const g = getGraph();
  if (!g) return null;
  if (!out || out.context !== g.ctx) {
    out = g.ctx.createGain();
    out.gain.value = SFX_TRIM;
    out.connect(g.sfx);
  }
  return { ctx: g.ctx, out, noise: g.noise };
}

/**
 * Rate-limit a sound that can fire many times in one frame (five dice landing
 * at once). Returns false when the caller should skip this one.
 */
const lastPlayed = new Map<string, number>();
function throttled(key: string, ms: number): boolean {
  const now = performance.now();
  const last = lastPlayed.get(key) ?? -1e9;
  if (now - last < ms) return false;
  lastPlayed.set(key, now);
  return true;
}

function env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
  g.gain.setValueAtTime(SILENT, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(SILENT, t + attack + decay);
}

interface ToneOpts { type?: OscillatorType; vol?: number; slide?: number; delay?: number; detune?: number; pan?: number }

function tone(freq: number, dur: number, opts: ToneOpts = {}) {
  const b = bus();
  if (!b) return;
  const { ctx } = b;
  const t = ctx.currentTime + (opts.delay ?? 0);
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = opts.type ?? 'square';
  o.frequency.setValueAtTime(freq, t);
  if (opts.detune) o.detune.value = opts.detune;
  if (opts.slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * opts.slide), t + dur);
  env(g, t, opts.vol ?? 0.2, 0.004, dur);
  o.connect(g);
  connectOut(ctx, g, b.out, opts.pan);
  o.start(t);
  o.stop(t + dur + 0.05);
}

interface NoiseOpts { freq?: number; q?: number; vol?: number; delay?: number; type?: BiquadFilterType; sweep?: number; pan?: number }

function noise(dur: number, opts: NoiseOpts = {}) {
  const b = bus();
  if (!b) return;
  const { ctx } = b;
  const t = ctx.currentTime + (opts.delay ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = b.noise;
  const f = ctx.createBiquadFilter();
  f.type = opts.type ?? 'bandpass';
  f.frequency.setValueAtTime(opts.freq ?? 2000, t);
  if (opts.sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, (opts.freq ?? 2000) * opts.sweep), t + dur);
  f.Q.value = opts.q ?? 1;
  const g = ctx.createGain();
  env(g, t, opts.vol ?? 0.3, 0.002, dur);
  src.connect(f).connect(g);
  connectOut(ctx, g, b.out, opts.pan);
  src.start(t, Math.random() * 1.5);
  src.stop(t + dur + 0.05);
}

/** Straight to the bus, or through a panner when the sound has a place on screen. */
function connectOut(ctx: BaseAudioContext, node: AudioNode, dest: AudioNode, pan?: number) {
  if (pan === undefined || pan === 0) { node.connect(dest); return; }
  const p = ctx.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan));
  node.connect(p).connect(dest);
}

export const sfx = {
  /**
   * A die hitting something; speed is the physics impact velocity. `pan` is
   * optional (-1 left .. 1 right) for callers that know where the die is.
   * Throttled so five dice landing in one frame read as a clatter, not a spike.
   */
  clack(speed: number, pan?: number) {
    if (!throttled('clack', 18)) return;
    const v = Math.min(1, speed / 10);
    noise(0.03 + v * 0.03, { freq: 2600 + Math.random() * 1800, q: 4, vol: 0.08 + v * 0.35, pan });
    tone(900 + Math.random() * 500, 0.03, { type: 'triangle', vol: 0.04 + v * 0.1, pan });
  },
  throw() { noise(0.18, { freq: 800, q: 0.7, vol: 0.12, type: 'lowpass' }); },
  lock(on: boolean) { tone(on ? 660 : 440, 0.06, { vol: 0.12, slide: on ? 1.5 : 0.7 }); },
  hover() { if (throttled('hover', 40)) tone(1200, 0.02, { type: 'triangle', vol: 0.04 }); },
  click() { tone(520, 0.04, { vol: 0.1 }); tone(1040, 0.03, { vol: 0.05, delay: 0.02 }); },
  deny() { tone(150, 0.12, { type: 'sawtooth', vol: 0.12 }); },
  /** A payout tick; pitch climbs with step so a long payout builds. */
  tick(step: number, kind: 'bits' | 'mult' | 'xmult') {
    const base = kind === 'bits' ? 440 : kind === 'mult' ? 554 : 659;
    tone(base * Math.pow(1.059, Math.min(step, 24)), 0.07, { vol: 0.1 });
    if (kind === 'xmult') tone(base * 2 * Math.pow(1.059, Math.min(step, 24)), 0.1, { type: 'triangle', vol: 0.06, delay: 0.03 });
  },
  /** A score counter catches fire (level 1..3): a low whoosh and a crackle, bigger each level. */
  ignite(level: number) {
    if (!throttled('ignite', 120)) return;
    const l = Math.max(1, Math.min(3, level));
    noise(0.35 + l * 0.12, { freq: 300, sweep: 4 + l * 2, q: 0.7, vol: 0.1 + l * 0.05, type: 'lowpass' });
    noise(0.18, { freq: 3500, q: 2, vol: 0.04 + l * 0.02, delay: 0.08 });
    noise(0.12, { freq: 5200, q: 3, vol: 0.03 + l * 0.015, delay: 0.2 });
  },
  slam() {
    tone(110, 0.25, { type: 'square', vol: 0.25, slide: 0.5 });
    noise(0.2, { freq: 400, q: 0.8, vol: 0.3, type: 'lowpass' });
  },
  hit(strength: number) {
    tone(70, 0.35 + strength * 0.2, { type: 'sine', vol: 0.4, slide: 0.4 });
    noise(0.25 + strength * 0.2, { freq: 1200, q: 0.6, vol: 0.2 + strength * 0.2 });
  },
  breach() {
    [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.35, { vol: 0.12, delay: i * 0.07 }));
    noise(0.6, { freq: 3000, q: 0.5, vol: 0.15, delay: 0.05 });
  },
  traced() {
    [392, 330, 262, 196].forEach((f, i) => tone(f, 0.4, { type: 'sawtooth', vol: 0.1, delay: i * 0.12 }));
  },

  // ---- Added in M6, for the screens still to come -------------------------

  /** Reroll: a quick upward whoosh, lighter than a full throw. */
  reroll() {
    noise(0.14, { freq: 600, q: 1.2, vol: 0.1, sweep: 4 });
    tone(330, 0.08, { type: 'triangle', vol: 0.06, slide: 1.8 });
  },
  /** Scrap or bits landing in the wallet. */
  coin() {
    tone(1318, 0.05, { type: 'square', vol: 0.07 });
    tone(1760, 0.12, { type: 'square', vol: 0.06, delay: 0.05 });
  },
  /** An ability firing: a charged zap. */
  ability() {
    tone(220, 0.22, { type: 'sawtooth', vol: 0.1, slide: 4, detune: 8 });
    tone(222, 0.22, { type: 'sawtooth', vol: 0.08, slide: 4, detune: -8 });
    noise(0.2, { freq: 3000, q: 2, vol: 0.08, sweep: 0.3 });
  },
  /** A boss rule firing (die eaten, fee taken): a nasty digital glitch. */
  glitch() {
    for (let i = 0; i < 5; i++) {
      const f = 180 + Math.random() * 900;
      tone(f, 0.03, { type: 'square', vol: 0.09, delay: i * 0.035, slide: Math.random() < 0.5 ? 0.5 : 2 });
    }
    noise(0.18, { freq: 900, q: 6, vol: 0.12, sweep: 3 });
  },
  /** A menu or panel opening. */
  open() { tone(392, 0.06, { type: 'triangle', vol: 0.08, slide: 1.5 }); noise(0.08, { freq: 2400, q: 1, vol: 0.04 }); },
  /** A menu or panel closing. */
  close() { tone(587, 0.06, { type: 'triangle', vol: 0.08, slide: 0.66 }); },

  // ---- The bench: terminal, cables and the machines across the table -------

  /**
   * One terminal key press. Call per typed character; varied every time (a
   * mechanical keyboard never repeats itself) and throttled so a fast typer
   * doesn't machine-gun. `heavy` for space/enter.
   */
  key(heavy = false) {
    if (!throttled('key', 28)) return;
    const pan = (Math.random() - 0.5) * 0.3;
    noise(heavy ? 0.035 : 0.018, { freq: (heavy ? 1800 : 3200) + Math.random() * 1600, q: 3, vol: heavy ? 0.12 : 0.07 + Math.random() * 0.04, pan });
    tone((heavy ? 180 : 260) + Math.random() * 120, 0.02, { type: 'triangle', vol: heavy ? 0.07 : 0.035, pan });
  },
  /** A line of terminal output arriving: a tiny two-note chirp. */
  termOut() {
    if (!throttled('termOut', 60)) return;
    tone(1568, 0.025, { type: 'square', vol: 0.035 });
    tone(2093, 0.03, { type: 'square', vol: 0.03, delay: 0.03 });
  },
  /**
   * Connecting to a node: a compressed dial-up handshake. Answer tone, a
   * warble of FSK carriers, a hiss of scrambled data, then lock.
   */
  modem() {
    tone(2100, 0.35, { type: 'sine', vol: 0.06 });                           // answer tone
    for (let i = 0; i < 8; i++) {                                            // V.21-ish FSK warble
      tone(i % 2 ? 1180 : 980, 0.045, { type: 'sine', vol: 0.05, delay: 0.38 + i * 0.045 });
      tone(i % 2 ? 1850 : 1650, 0.045, { type: 'sine', vol: 0.04, delay: 0.38 + i * 0.045 });
    }
    noise(0.45, { freq: 1800, q: 0.6, vol: 0.08, delay: 0.75 });             // scrambled training
    noise(0.3, { freq: 3400, q: 4, vol: 0.05, delay: 0.85, sweep: 0.5 });
    tone(1200, 0.04, { type: 'square', vol: 0.05, delay: 1.22 });            // carrier lock
    tone(2400, 0.06, { type: 'square', vol: 0.04, delay: 1.27 });
  },
  /** A CRT warming up: the degauss thunk, a rising flyback whine, a crackle of static. */
  crtOn() {
    tone(60, 0.25, { type: 'sine', vol: 0.18, slide: 0.6 });
    noise(0.12, { freq: 300, q: 0.7, vol: 0.12, type: 'lowpass' });
    tone(9000, 0.7, { type: 'sine', vol: 0.012, slide: 1.7, delay: 0.05 });  // flyback, faint
    noise(0.4, { freq: 5000, q: 0.5, vol: 0.05, delay: 0.1, type: 'highpass' });
  },
  /** A CRT switching off: the picture collapsing to a dot, with a falling whine and a pop. */
  crtOff() {
    tone(15000, 0.35, { type: 'sine', vol: 0.015, slide: 0.3 });
    tone(900, 0.18, { type: 'triangle', vol: 0.06, slide: 0.2 });
    noise(0.05, { freq: 1200, q: 1, vol: 0.12, delay: 0.16 });
  },
  /**
   * A machine taking damage: an inharmonic metal clank (the chassis) and an
   * electrical zap. `strength` 0..1.
   */
  machineHit(strength = 0.5) {
    const s = Math.max(0, Math.min(1, strength));
    // Inharmonic partials are what makes it sound like sheet metal rather than a note.
    for (const [ratio, v] of [[1, 0.16], [2.76, 0.09], [5.4, 0.06], [8.93, 0.04]] as const) {
      tone(220 * ratio * (0.95 + Math.random() * 0.1), 0.18 + s * 0.25, { type: 'sine', vol: v * (0.6 + s) });
    }
    noise(0.06, { freq: 2500, q: 1.5, vol: 0.2 + s * 0.2 });
    // The zap: a buzzy saw that sputters down.
    tone(120, 0.12 + s * 0.15, { type: 'sawtooth', vol: 0.08 + s * 0.08, slide: 0.5, delay: 0.02 });
    noise(0.12 + s * 0.15, { freq: 4000, q: 8, vol: 0.06 + s * 0.08, sweep: 0.4, delay: 0.02 });
  },
  /** A shower of sparks: scattered bright crackles. */
  sparks(count = 7) {
    for (let i = 0; i < count; i++) {
      const d = Math.random() * 0.35;
      noise(0.008 + Math.random() * 0.02, { freq: 4000 + Math.random() * 5000, q: 6, vol: 0.05 + Math.random() * 0.08, delay: d, pan: (Math.random() - 0.5) * 0.8 });
    }
  },
  /** Breach: the machine loses power. Relay clunk, fans spinning down, the hum dying. */
  powerDown() {
    noise(0.05, { freq: 400, q: 1, vol: 0.25, type: 'lowpass' });            // relay clunk
    tone(55, 0.08, { type: 'square', vol: 0.12 });
    tone(120, 1.8, { type: 'sawtooth', vol: 0.05, slide: 0.15, delay: 0.05 });// mains hum sagging
    noise(1.9, { freq: 1400, q: 2, vol: 0.09, sweep: 0.12, delay: 0.05 });    // fan blades slowing
    tone(3200, 1.2, { type: 'sine', vol: 0.012, slide: 0.2, delay: 0.1 });    // capacitor whine
  },
  /** A ticket printer: a short burst of dot-matrix chatter and the tear. */
  printer(lines = 3) {
    for (let l = 0; l < lines; l++) {
      for (let i = 0; i < 9; i++) {
        noise(0.012, { freq: 2200 + Math.random() * 600, q: 5, vol: 0.06, delay: l * 0.16 + i * 0.014 });
      }
      tone(140, 0.04, { type: 'square', vol: 0.04, delay: l * 0.16 + 0.13 });  // line feed motor
    }
    noise(0.12, { freq: 1500, q: 0.8, vol: 0.08, delay: lines * 0.16 + 0.05, sweep: 2 }); // the tear
  },
  /** Tape reels rewinding: a rising motor whine with flutter and tape hiss, a clunk at the end. */
  tape(seconds = 1.2) {
    const d = Math.max(0.3, seconds);
    tone(180, d, { type: 'sawtooth', vol: 0.04, slide: 3 });
    tone(183, d, { type: 'sawtooth', vol: 0.03, slide: 3.05 });
    noise(d, { freq: 6000, q: 0.5, vol: 0.04, type: 'highpass' });
    noise(0.06, { freq: 500, q: 1, vol: 0.18, delay: d, type: 'lowpass' });  // reels stop
  },
  /** An execute running down the patch cable: a charged whoosh toward the machine. */
  cablePulse(strength = 0.5) {
    const s = Math.max(0, Math.min(1, strength));
    noise(0.28, { freq: 500, q: 2.5, vol: 0.1 + s * 0.1, sweep: 8 });
    tone(80, 0.25, { type: 'sawtooth', vol: 0.05 + s * 0.05, slide: 6 });
    tone(2400, 0.06, { type: 'square', vol: 0.03, delay: 0.24 });           // arrival tick
  },
};

/** Every SFX name, for the dev page. */
export type SfxName = keyof typeof sfx;
