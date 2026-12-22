/**
 * The soundtrack: an adaptive synth sequencer. No audio files.
 *
 * audio/music-plan.ts decides *what* plays (moods, chords, layers, fills);
 * this file makes it sound like music rather than beeps: detuned oscillator
 * pairs, filters with envelopes, a pad that breathes with the kick
 * (sidechain-style pump), a tempo-synced echo and a generated convolution
 * reverb.
 *
 * Timing: a 25 ms timer writes steps a little ahead of the audio clock
 * (look-ahead scheduling), so nothing depends on how busy the frame loop is,
 * and a late timer skips steps rather than stacking them (see `resyncSlot`).
 *
 * Changes are musical: a new mood waits for the next bar line, and intensity
 * changes which layers play only at bar lines too (eased, so a firewall that
 * moves several times a second never toggles a layer mid-phrase). Filter
 * brightness follows intensity continuously, so the music still reacts the
 * moment the fight turns.
 *
 * Usage from the game: see the `music` object at the bottom.
 */
import { buildGraph, getGraph, makeImpulse, midiToHz, onAudioReady, SILENT, type AudioGraph } from './core';
import {
  arrangementFor, barSeconds, planBar, resyncSlot, stepSeconds, STEPS_PER_BAR,
  type Arrangement, type BarPlan, type Mood, type NoteEvent,
} from './music-plan';

export type { Mood } from './music-plan';
export type Stinger = 'breach' | 'traced' | 'bossIntro';

/** What the engine reports at every bar line (the dev page and tests read it). */
export interface BarInfo {
  /** Audio-clock time the bar starts at. */
  time: number;
  bar: number;
  mood: Mood;
  variant: string;
  bpm: number;
  /** The layer intensity this bar was planned at. */
  intensity: number;
  chord: string;
  fill: boolean;
}

/** How far ahead of the clock steps are written, and how often we look. */
const AHEAD = 0.16;
const TICK_MS = 25;

export class MusicEngine {
  readonly ctx: BaseAudioContext;
  private g: AudioGraph;

  // ---- Nodes
  /** Everything this engine plays ends here; it fades on stop. */
  private input: GainNode;
  /** The sequenced part (not the stingers), so a stinger can push it down. */
  private seq: GainNode;
  /** The pad's own bus, pumped by the kick. */
  private padBus: GainNode;
  private delayIn: GainNode;
  private delay: DelayNode;
  private reverbIn: GainNode;

  // ---- Sequencer state
  private running = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private arr: Arrangement = arrangementFor('title');
  private pending: { mood: Mood; variant: string } | null = null;
  private bar = 0;
  private step = 0;
  private nextStepTime = 0;
  private plan: BarPlan | null = null;
  /** The intensity layers are chosen from: moves only at bar lines. */
  private layerLevel = this.arr.base;
  /** The intensity timbre follows: eases every step. */
  private toneLevel = this.arr.base;
  /** What the game asked for; null = the mood's own resting level. */
  private target: number | null = null;
  private barListeners: ((b: BarInfo) => void)[] = [];

  /**
   * @param g the mixer to play into.
   * @param useTimer false for offline renders, which call `tick()` themselves.
   */
  constructor(g: AudioGraph, private useTimer = true) {
    this.g = g;
    const ctx = (this.ctx = g.ctx);

    this.input = ctx.createGain();
    this.input.connect(g.music);
    this.seq = ctx.createGain();
    this.seq.connect(this.input);
    this.padBus = ctx.createGain();
    this.padBus.connect(this.seq);

    // Echo: a dotted-8th delay with a darkening feedback loop.
    this.delayIn = ctx.createGain();
    this.delay = ctx.createDelay(2);
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    const dark = ctx.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = Math.min(2600, ctx.sampleRate * 0.45);
    const delayOut = ctx.createGain();
    delayOut.gain.value = 0.45;
    this.delayIn.connect(this.delay).connect(dark);
    dark.connect(fb).connect(this.delay);
    dark.connect(delayOut).connect(this.seq);

    // Space: a generated impulse, so there are still no audio files.
    this.reverbIn = ctx.createGain();
    const verb = ctx.createConvolver();
    verb.buffer = makeImpulse(ctx, 2.8, 2.6);
    const verbOut = ctx.createGain();
    verbOut.gain.value = 0.32;
    this.reverbIn.connect(verb).connect(verbOut).connect(this.input);
    delayOut.connect(this.reverbIn);
    this.padBus.connect(this.reverbIn);

    this.retimeDelay(0);
  }

  // ---- Public controls ------------------------------------------------------

  /** Begin playing the current mood, from its first bar. Safe to call twice. */
  start(now = this.ctx.currentTime): void {
    if (this.running) return;
    this.running = true;
    this.input.gain.cancelScheduledValues(now);
    this.input.gain.setValueAtTime(1, now);
    this.step = 0;
    this.bar = 0;
    this.nextStepTime = 0;
    if (this.useTimer && !this.timer) this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  /** Fade out and stop sequencing. */
  stop(fade = 0.8, now = this.ctx.currentTime): void {
    if (!this.running) return;
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.input.gain.cancelScheduledValues(now);
    this.input.gain.setValueAtTime(this.input.gain.value, now);
    this.input.gain.setTargetAtTime(0, now, Math.max(0.01, fade / 4));
  }

  /**
   * Ask for a mood (and, for `boss`, which boss). Lands on the next bar line;
   * asking for what is already playing cancels any pending change.
   */
  setMood(mood: Mood, variant = ''): void {
    const v = mood === 'boss' ? variant : '';
    if (!this.running) {
      // Not playing yet: take it now, so `start()` opens on it.
      this.arr = arrangementFor(mood, v);
      this.pending = null;
      if (this.target === null) this.layerLevel = this.toneLevel = this.arr.base;
      this.retimeDelay(this.ctx.currentTime);
      return;
    }
    if (mood === this.arr.mood && v === this.arr.variant) { this.pending = null; return; }
    this.pending = { mood, variant: v };
  }

  /** How hard the arrangement should work, 0..1; null hands back to the mood's resting level. */
  setIntensity(level: number | null): void {
    this.target = level === null ? null : Math.max(0, Math.min(1, level));
  }

  /** Listen to bar lines. Returns an unsubscribe function. */
  onBar(fn: (b: BarInfo) => void): () => void {
    this.barListeners.push(fn);
    return () => { this.barListeners = this.barListeners.filter(f => f !== fn); };
  }

  get state() {
    return {
      running: this.running,
      mood: this.arr.mood,
      variant: this.arr.variant,
      pending: this.pending,
      bar: this.bar,
      step: this.step,
      bpm: this.arr.bpm,
      layerLevel: this.layerLevel,
      toneLevel: this.toneLevel,
      target: this.target,
    };
  }

  // ---- The sequencer --------------------------------------------------------

  /**
   * Write every step that falls inside the look-ahead window. The timer calls
   * this every 25 ms; offline renders call it with their own clock.
   */
  tick(now = this.ctx.currentTime): void {
    if (!this.running) return;
    if (!this.nextStepTime) this.nextStepTime = now + 0.06;
    let { at } = resyncSlot(this.nextStepTime, now);
    while (at < now + AHEAD) {
      if (this.step === 0) this.beginBar(at);
      this.playStep(this.step, at);
      at += stepSeconds(this.arr.bpm);
      if (++this.step >= STEPS_PER_BAR) { this.step = 0; this.bar++; }
    }
    this.nextStepTime = at;
  }

  /** Cross a bar line: take a pending mood, ease the layers, plan the bar. */
  private beginBar(at: number) {
    if (this.pending) {
      this.arr = arrangementFor(this.pending.mood, this.pending.variant);
      this.pending = null;
      this.bar = 0; // a new mood starts at the top of its progression
      if (this.target === null) this.layerLevel = this.arr.base;
      this.retimeDelay(at);
    }
    const goal = this.target ?? this.arr.base;
    this.layerLevel += (goal - this.layerLevel) * 0.5;
    if (Math.abs(goal - this.layerLevel) < 0.03) this.layerLevel = goal;

    this.plan = planBar(this.arr, this.bar, this.layerLevel);
    const info: BarInfo = {
      time: at, bar: this.bar, mood: this.arr.mood, variant: this.arr.variant, bpm: this.arr.bpm,
      intensity: this.layerLevel, chord: `${this.plan.chord.root}${this.plan.chord.q}`, fill: this.plan.fill,
    };
    for (const fn of this.barListeners) fn(info);
  }

  private playStep(step: number, at: number) {
    const goal = this.target ?? this.arr.base;
    this.toneLevel += (goal - this.toneLevel) * 0.08;
    // Swing: the off-beat 16ths lean late.
    const t = step % 2 === 1 ? at + this.arr.swing * stepSeconds(this.arr.bpm) : at;
    for (const ev of this.plan!.events) if (ev.step === step) this.play(ev, t);
  }

  /** The echo is a dotted 8th at the current tempo. */
  private retimeDelay(at: number) {
    this.delay.delayTime.setValueAtTime(stepSeconds(this.arr.bpm) * 3, at);
  }

  // ---- The instruments ------------------------------------------------------

  private play(ev: NoteEvent, t: number) {
    const st = stepSeconds(this.arr.bpm);
    const n = ev.notes ?? [];
    /*
     * Intensity is in the levels as well as in which layers play (the v1
     * lesson: layers alone measured within a decibel of each other, because
     * the pad and bass carry most of the energy). Each family leans on it by a
     * different amount, drums hardest and the pad least, so a calm passage
     * thins out rather than simply getting quieter.
     */
    const i = this.toneLevel;
    const drums = 0.55 + 0.55 * i;
    const body = 0.6 + 0.5 * i;
    const bed = 0.8 + 0.3 * i;
    switch (ev.voice) {
      case 'pad': return this.pad(n, t, (ev.len ?? 16) * st, ev.vel * bed);
      case 'bass': return this.bass(n[0], t, (ev.len ?? 2) * st, ev.vel * body);
      case 'lead': return this.lead(n[0], t, (ev.len ?? 2) * st, ev.vel * body);
      case 'shimmer': return this.pluck(n[0], t, 0.18, 0.022 * ev.vel * body, 'triangle', 0.6);
      case 'kick': return this.kick(t, ev.vel * drums);
      case 'snare': return this.snare(t, ev.vel * drums);
      case 'hat': return this.hat(t, ev.vel * drums, 0.035);
      case 'ohat': return this.hat(t, ev.vel * drums, 0.22);
      case 'tom': return this.tom(n[0], t, ev.vel * drums);
      case 'crash': return this.crash(t, ev.vel * drums);
      case 'riser': return this.riser(t, (ev.len ?? 8) * st, ev.vel);
    }
  }

  private osc(type: OscillatorType, freq: number, t: number, detune = 0): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.detune.value = detune;
    return o;
  }

  private noiseSrc(t: number, rate = 1): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = this.g.noise;
    s.playbackRate.value = rate;
    s.start(t, Math.random() * 1.5);
    return s;
  }

  /** Keep filter frequencies under Nyquist (offline renders run at low sample rates). */
  private cap(hz: number): number {
    return Math.min(hz, this.ctx.sampleRate * 0.45);
  }

  private filter(type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = this.cap(freq);
    f.Q.value = q;
    return f;
  }

  /** A gain node with a percussive envelope: instant attack, exponential fall. */
  private perc(t: number, peak: number, decay: number, attack = 0.003): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(SILENT, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(SILENT, t + attack + decay);
    return g;
  }

  /** Route a voice: dry into the mix, plus echo and reverb sends. */
  private route(node: AudioNode, opts: { dry?: number; delay?: number; reverb?: number; dest?: AudioNode } = {}) {
    const dest = opts.dest ?? this.seq;
    const send = (to: AudioNode, amount: number) => {
      if (amount <= 0) return;
      const s = this.ctx.createGain();
      s.gain.value = amount;
      node.connect(s).connect(to);
    };
    if ((opts.dry ?? 1) === 1) node.connect(dest);
    else send(dest, opts.dry ?? 1);
    send(this.delayIn, opts.delay ?? 0);
    send(this.reverbIn, opts.reverb ?? 0);
  }

  /** The bed: detuned saw pairs through a slowly opening lowpass, swelling in and out. */
  private pad(notes: number[], t: number, dur: number, vel: number) {
    const cutoff = 250 + this.arr.padCutoff * (0.35 + 0.65 * this.toneLevel);
    const f = this.filter('lowpass', cutoff * 0.55, 0.9);
    f.frequency.setValueAtTime(this.cap(cutoff * 0.55), t);
    f.frequency.linearRampToValueAtTime(this.cap(cutoff), t + dur * 0.5);
    f.frequency.linearRampToValueAtTime(this.cap(cutoff * 0.7), t + dur);
    const g = this.ctx.createGain();
    const peak = 0.03 * vel;
    g.gain.setValueAtTime(SILENT, t);
    g.gain.linearRampToValueAtTime(peak, t + Math.min(0.4, dur * 0.3));
    g.gain.setValueAtTime(peak, t + dur);
    g.gain.exponentialRampToValueAtTime(SILENT, t + dur + 0.9);
    f.connect(g).connect(this.padBus);
    for (const m of notes) {
      for (const d of [-9, 9]) {
        const o = this.osc('sawtooth', midiToHz(m), t, d);
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 1);
      }
    }
  }

  /** Arpeggiated bass: saw + sine sub, a resonant filter that plucks open on every note. */
  private bass(m: number, t: number, len: number, vel: number) {
    const hz = midiToHz(m);
    const open = 180 + (400 + 2200 * this.toneLevel) * vel;
    const f = this.filter('lowpass', open, 7);
    f.frequency.setValueAtTime(this.cap(open), t);
    f.frequency.exponentialRampToValueAtTime(this.cap(160), t + 0.16);
    const g = this.ctx.createGain();
    const peak = 0.2 * vel;
    g.gain.setValueAtTime(SILENT, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.setValueAtTime(peak * 0.8, t + len);
    g.gain.exponentialRampToValueAtTime(SILENT, t + len + 0.07);
    const saw = this.osc('sawtooth', hz, t, 4);
    const sub = this.osc('sine', hz / 2, t);
    const subG = this.ctx.createGain();
    subG.gain.value = 0.6;
    saw.connect(f).connect(g);
    sub.connect(subG).connect(g);
    this.route(g, { reverb: 0.04 });
    for (const o of [saw, sub]) { o.start(t); o.stop(t + len + 0.1); }
  }

  /** The lead: two detuned oscillators of the arrangement's patch, filtered, with vibrato and echo. */
  private lead(m: number, t: number, len: number, vel: number) {
    const p = this.arr.lead;
    const hz = midiToHz(m);
    const cutoff = p.cutoff * (0.35 + 0.65 * this.toneLevel);
    const f = this.filter('lowpass', cutoff * 1.6, p.q);
    f.frequency.setValueAtTime(this.cap(cutoff * 1.6), t);
    f.frequency.exponentialRampToValueAtTime(this.cap(Math.max(200, cutoff)), t + 0.12);
    const decay = Math.max(len, p.decay);
    const g = this.perc(t, 0.05 * vel, decay, 0.008);
    f.connect(g);
    let vib: GainNode | null = null;
    if (p.vibrato > 0) {
      // Vibrato that arrives late, like a singer's.
      const lfo = this.osc('sine', 5.5, t);
      vib = this.ctx.createGain();
      vib.gain.setValueAtTime(0, t);
      vib.gain.linearRampToValueAtTime(p.vibrato, t + Math.min(0.3, decay));
      lfo.connect(vib);
      lfo.start(t);
      lfo.stop(t + decay + 0.1);
    }
    for (const d of [-p.detune / 2, p.detune / 2]) {
      const o = this.osc(p.wave, hz, t, d);
      if (vib) vib.connect(o.detune);
      o.connect(f);
      o.start(t);
      o.stop(t + decay + 0.1);
    }
    this.route(g, { delay: p.delay, reverb: 0.3 });
  }

  /** A short plucked note (shimmer arps, stinger arpeggios). */
  private pluck(m: number, t: number, decay: number, vol: number, wave: OscillatorType, delay = 0.4, dest?: AudioNode) {
    const o = this.osc(wave, midiToHz(m), t);
    const g = this.perc(t, vol, decay);
    o.connect(g);
    this.route(g, { delay, reverb: 0.25, dest });
    o.start(t);
    o.stop(t + decay + 0.05);
  }

  private kick(t: number, vel: number) {
    const o = this.osc('sine', 155, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.11);
    const g = this.perc(t, 0.75 * vel, 0.38, 0.002);
    o.connect(g);
    this.route(g);
    o.start(t);
    o.stop(t + 0.45);
    // The beater: a click of noise on top.
    const click = this.noiseSrc(t, 1);
    const hp = this.filter('highpass', 3000);
    const cg = this.perc(t, 0.12 * vel, 0.012, 0.001);
    click.connect(hp).connect(cg);
    this.route(cg);
    click.stop(t + 0.05);
    // Pump the pad: it ducks on every kick and breathes back.
    const p = this.padBus.gain;
    p.setTargetAtTime(0.3, t, 0.004);
    p.setTargetAtTime(1, t + 0.03, 0.09);
  }

  private snare(t: number, vel: number) {
    const n = this.noiseSrc(t, 1);
    const bp = this.filter('bandpass', 1900, 0.8);
    const g = this.perc(t, 0.28 * vel, 0.17, 0.002);
    n.connect(bp).connect(g);
    this.route(g, { reverb: 0.28 });
    n.stop(t + 0.25);
    const body = this.osc('triangle', 210, t);
    body.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    const bg = this.perc(t, 0.2 * vel, 0.09, 0.002);
    body.connect(bg);
    this.route(bg, { reverb: 0.15 });
    body.start(t);
    body.stop(t + 0.15);
  }

  private hat(t: number, vel: number, decay: number) {
    const n = this.noiseSrc(t, 1.2);
    const hp = this.filter('highpass', 7200, 0.6);
    const g = this.perc(t, 0.1 * vel, decay, 0.001);
    n.connect(hp).connect(g);
    this.route(g, { reverb: 0.05 });
    n.stop(t + decay + 0.05);
  }

  private tom(m: number, t: number, vel: number) {
    const o = this.osc('sine', midiToHz(m), t);
    o.frequency.exponentialRampToValueAtTime(midiToHz(m) * 0.6, t + 0.22);
    const g = this.perc(t, 0.4 * vel, 0.26, 0.002);
    o.connect(g);
    this.route(g, { reverb: 0.22 });
    o.start(t);
    o.stop(t + 0.32);
  }

  private crash(t: number, vel: number, dest?: AudioNode) {
    const n = this.noiseSrc(t, 0.9);
    const hp = this.filter('highpass', 3800, 0.5);
    const g = this.perc(t, 0.14 * vel, 1.5, 0.002);
    n.connect(hp).connect(g);
    this.route(g, { reverb: 0.45, dest });
    n.stop(t + 1.6);
  }

  /** A filtered-noise swell into the next downbeat, for fills in sparse moods. */
  private riser(t: number, dur: number, vel: number) {
    const n = this.noiseSrc(t, 1);
    const bp = this.filter('bandpass', 400, 2);
    bp.frequency.setValueAtTime(this.cap(400), t);
    bp.frequency.exponentialRampToValueAtTime(this.cap(6000), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(SILENT, t);
    g.gain.exponentialRampToValueAtTime(0.09 * vel, t + dur * 0.95);
    g.gain.exponentialRampToValueAtTime(SILENT, t + dur + 0.04);
    n.connect(bp).connect(g);
    this.route(g, { reverb: 0.4 });
    n.stop(t + dur + 0.1);
  }

  // ---- Stingers -------------------------------------------------------------

  /**
   * A one-shot over the music, fired now (not on the bar line: a stinger is a
   * reaction). The sequenced part dips under it and comes back.
   */
  sting(kind: Stinger, now = this.ctx.currentTime): void {
    const t = now + 0.02;
    const dest = this.input; // stingers skip the sequencer's bus, so the dip doesn't touch them
    const dip = (depth: number, hold: number) => {
      const s = this.seq.gain;
      s.cancelScheduledValues(t);
      s.setTargetAtTime(depth, t, 0.03);
      s.setTargetAtTime(1, t + hold, 0.5);
    };

    if (kind === 'bossIntro') {
      // A tonic for this boss's key, even if the boss mood hasn't landed yet.
      const key = (this.pending?.mood === 'boss' ? arrangementFor('boss', this.pending.variant) : this.arr).tonic;
      dip(0.15, 1.6);
      // The impact: a long sub drop.
      const boom = this.osc('sine', 95, t);
      boom.frequency.exponentialRampToValueAtTime(28, t + 0.9);
      const bg = this.perc(t, 0.9, 1.6, 0.003);
      boom.connect(bg);
      this.route(bg, { reverb: 0.3, dest });
      boom.start(t);
      boom.stop(t + 1.7);
      // A dissonant stab (root, minor second, fifth, octave) whose filter slams shut.
      const f = this.filter('lowpass', 5000, 4);
      f.frequency.setValueAtTime(this.cap(5000), t);
      f.frequency.exponentialRampToValueAtTime(this.cap(250), t + 1.3);
      const sg = this.perc(t, 0.06, 1.8, 0.004);
      f.connect(sg);
      this.route(sg, { reverb: 0.6, delay: 0.2, dest });
      for (const iv of [12, 13, 19, 24]) {
        for (const d of [-14, 14]) {
          const o = this.osc('sawtooth', midiToHz(key + iv), t, d);
          o.connect(f);
          o.start(t);
          o.stop(t + 2);
        }
      }
      // A wash of falling noise.
      const n = this.noiseSrc(t, 0.8);
      const lp = this.filter('lowpass', 2500, 1);
      lp.frequency.exponentialRampToValueAtTime(this.cap(180), t + 1.4);
      const ng = this.perc(t, 0.22, 1.4, 0.005);
      n.connect(lp).connect(ng);
      this.route(ng, { reverb: 0.5, dest });
      n.stop(t + 1.6);
      return;
    }

    if (kind === 'breach') {
      dip(0.35, 1.2);
      // A fast rising major-7th arpeggio into a held chord.
      const root = 60;
      [0, 4, 7, 11, 12, 16, 19, 23, 24].forEach((iv, i) => {
        this.pluck(root + iv, t + i * 0.055, 0.5, 0.06, 'square', 0.4, dest);
        this.pluck(root + iv + 12, t + i * 0.055, 0.35, 0.025, 'triangle', 0.4, dest);
      });
      const held = this.ctx.createGain();
      held.gain.setValueAtTime(SILENT, t);
      held.gain.linearRampToValueAtTime(0.035, t + 0.5);
      held.gain.exponentialRampToValueAtTime(SILENT, t + 2.4);
      this.route(held, { reverb: 0.6, dest });
      for (const iv of [0, 4, 7, 11, 14]) {
        for (const d of [-8, 8]) {
          const o = this.osc('sawtooth', midiToHz(root + iv), t, d);
          const lp = this.filter('lowpass', 3500, 0.7);
          o.connect(lp).connect(held);
          o.start(t);
          o.stop(t + 2.5);
        }
      }
      this.crash(t + 0.45, 1, dest);
      return;
    }

    // traced: the system powers down on you. A detuned glide falling two
    // octaves, a filter closing, a low thud and a burst of static.
    dip(0.1, 2.2);
    const f = this.filter('lowpass', 2400, 6);
    f.frequency.setValueAtTime(this.cap(2400), t);
    f.frequency.exponentialRampToValueAtTime(this.cap(120), t + 1.6);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.09, t);
    g.gain.setValueAtTime(0.09, t + 1.1);
    g.gain.exponentialRampToValueAtTime(SILENT, t + 1.8);
    f.connect(g);
    this.route(g, { reverb: 0.4, dest });
    for (const [base, d] of [[220, -20], [220, 20], [110, 0]] as const) {
      const o = this.osc('sawtooth', base, t, d);
      o.frequency.exponentialRampToValueAtTime(base / 4, t + 1.6);
      o.connect(f);
      o.start(t);
      o.stop(t + 1.9);
    }
    const thud = this.osc('sine', 70, t + 0.05);
    thud.frequency.exponentialRampToValueAtTime(30, t + 0.6);
    const tg = this.perc(t + 0.05, 0.7, 0.8);
    thud.connect(tg);
    this.route(tg, { dest });
    thud.start(t + 0.05);
    thud.stop(t + 1);
    const n = this.noiseSrc(t, 0.6);
    const bp = this.filter('bandpass', 1200, 3);
    const ng = this.perc(t, 0.08, 0.5);
    n.connect(bp).connect(ng);
    this.route(ng, { reverb: 0.3, dest });
    n.stop(t + 0.6);
  }

  /** Disconnect everything (used by offline renders and hot reload). */
  dispose(): void {
    this.stop(0.01);
    this.input.disconnect();
  }
}

// ---- Offline rendering (tests and the dev page) ----------------------------

export interface OfflineRenderOptions {
  mood: Mood;
  variant?: string;
  intensity?: number | null;
  seconds: number;
  sampleRate?: number;
  /** Called on every simulated timer tick with the engine and the clock. */
  script?: (engine: MusicEngine, now: number) => void;
}

/**
 * Render the music into a buffer on an OfflineAudioContext, driving the same
 * sequencer with a simulated 25 ms timer. Browser only (needs Web Audio).
 */
export async function renderMusicOffline(o: OfflineRenderOptions): Promise<{ buffer: AudioBuffer; bars: BarInfo[] }> {
  const sr = o.sampleRate ?? 22050;
  const ctx = new OfflineAudioContext(2, Math.ceil(o.seconds * sr), sr);
  const graph = buildGraph(ctx, false);
  // Measure the music itself: skip the master compressor, whose automatic
  // makeup gain would level every mood and intensity to the same loudness.
  graph.duck.disconnect();
  graph.duck.connect(ctx.destination);
  const engine = new MusicEngine(graph, false);
  const bars: BarInfo[] = [];
  engine.onBar(b => bars.push(b));
  engine.setMood(o.mood, o.variant);
  engine.setIntensity(o.intensity ?? null);
  engine.start(0);
  for (let now = 0; now < o.seconds; now += TICK_MS / 1000) {
    o.script?.(engine, now);
    engine.tick(now);
  }
  const buffer = await ctx.startRendering();
  return { buffer, bars };
}

// ---- The game-facing singleton ---------------------------------------------

/*
 * The game talks to `music` and never to an engine: calls made before the
 * first gesture are remembered and applied when the audio context appears.
 */
let engine: MusicEngine | null = null;
const wanted = { playing: false, mood: 'title' as Mood, variant: '', intensity: null as number | null };
const pendingBarListeners: ((b: BarInfo) => void)[] = [];
let hooked = false;

function hook() {
  if (hooked) return;
  hooked = true;
  onAudioReady(g => {
    engine = new MusicEngine(g);
    for (const fn of pendingBarListeners) engine.onBar(fn);
    engine.setMood(wanted.mood, wanted.variant);
    engine.setIntensity(wanted.intensity);
    if (wanted.playing) engine.start();
  });
}

export const music = {
  /** Start the soundtrack (on the current mood). Safe before the first gesture: it starts once audio unlocks. */
  start(): void {
    hook();
    wanted.playing = true;
    engine?.start();
  },
  /** Fade the soundtrack out. */
  stop(fade = 0.8): void {
    wanted.playing = false;
    engine?.stop(fade);
  },
  /**
   * Switch mood on the next bar line. `bossId` picks the boss's own key, tempo
   * and lead for `boss` (ids as in content/boss-voices.ts). Starts the music if
   * it isn't playing.
   */
  setMood(mood: Mood, bossId = ''): void {
    hook();
    wanted.mood = mood;
    wanted.variant = mood === 'boss' ? bossId : '';
    wanted.playing = true;
    if (engine) {
      engine.setMood(mood, bossId);
      engine.start();
    }
  },
  /** 0..1, how much is going on (firewall pressure). null = the mood's default. */
  setIntensity(level: number | null): void {
    wanted.intensity = level === null ? null : Math.max(0, Math.min(1, level));
    engine?.setIntensity(wanted.intensity);
  },
  /** Fire a stinger over the music, right now. */
  sting(kind: Stinger): void {
    engine?.sting(kind);
  },
  /** Bar-line notifications (dev page readout). */
  onBar(fn: (b: BarInfo) => void): void {
    hook();
    if (engine) engine.onBar(fn);
    else pendingBarListeners.push(fn);
  },
  /** What is playing right now, or null before audio has unlocked. */
  state() {
    return engine?.state ?? null;
  },
  /** Seconds per bar of the current mood (for timing a cutscene to the music). */
  barLength(): number {
    return barSeconds(arrangementFor(wanted.mood, wanted.variant).bpm);
  },
};

/** The live graph, re-exported for the dev page meters. */
export { getGraph };
