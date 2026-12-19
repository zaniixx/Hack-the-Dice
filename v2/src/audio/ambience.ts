/**
 * The bench: the sound of the room the player is hacking from. A low server
 * fan hum, mains hum, and faint room tone, looping under everything.
 *
 * It lives outside the music on purpose. The room doesn't change key when a
 * boss shows up, and it should keep going when the music stops (the traced
 * screen is scarier with just the fans). It plays on the SFX bus, so it
 * follows the SFX volume.
 *
 * All of it is continuous sources (no step sequencing): noise through
 * filters with slow LFOs on them, so it drifts rather than loops.
 */
import { getGraph, onAudioReady, SILENT, type AudioGraph } from './core';

interface Rig {
  out: GainNode;
  /** Everything fan-like, with its full-speed value, so it can wind down and back up. */
  fan: { param: AudioParam; base: number }[];
  stops: AudioScheduledSourceNode[];
}

let rig: Rig | null = null;
let wantOn = false;
let level = 0.6;
let hooked = false;

function build(g: AudioGraph): Rig {
  const ctx = g.ctx;
  const out = ctx.createGain();
  out.gain.value = SILENT;
  out.connect(g.sfx);
  const stops: AudioScheduledSourceNode[] = [];
  const fan: { param: AudioParam; base: number }[] = [];

  const loopNoise = (rate: number) => {
    const s = ctx.createBufferSource();
    s.buffer = g.noise;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(0, Math.random() * 1.5);
    stops.push(s);
    return s;
  };
  const lfo = (hz: number, depth: number, param: AudioParam) => {
    const o = ctx.createOscillator();
    o.frequency.value = hz;
    const d = ctx.createGain();
    d.gain.value = depth;
    o.connect(d).connect(param);
    o.start();
    stops.push(o);
  };

  // Room tone: very low, dark noise. The air in the room.
  {
    const n = loopNoise(0.5);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    const gn = ctx.createGain();
    gn.gain.value = 0.05;
    n.connect(lp).connect(gn).connect(out);
  }

  // Server fan: band-limited air with a slow wobble, plus the blade tone.
  {
    const n = loopNoise(1);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 0.8;
    const gn = ctx.createGain();
    gn.gain.value = 0.035;
    n.connect(bp).connect(gn).connect(out);
    lfo(0.13, 120, bp.frequency);
    fan.push({ param: n.playbackRate, base: 1 });

    // Blade-pass tone: a faint whine at blades × rpm. Slightly beating pair.
    for (const [hz, v] of [[296, 0.006], [299.5, 0.005]] as const) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = hz;
      const og = ctx.createGain();
      og.gain.value = v;
      o.connect(og).connect(out);
      o.start();
      stops.push(o);
      fan.push({ param: o.frequency, base: hz });
    }
  }

  // Mains hum: 50 Hz and its harmonics, filtered so it's felt more than heard.
  {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    const gn = ctx.createGain();
    gn.gain.value = 0.02;
    lp.connect(gn).connect(out);
    for (const [hz, v] of [[50, 1], [100, 0.6], [150, 0.25]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = hz;
      const og = ctx.createGain();
      og.gain.value = v;
      o.connect(og).connect(lp);
      o.start();
      stops.push(o);
    }
    lfo(0.07, 0.006, gn.gain);
  }

  return { out, fan, stops };
}

function apply() {
  const g = getGraph();
  if (!g) return;
  if (!rig && wantOn) rig = build(g);
  if (!rig) return;
  const t = g.ctx.currentTime;
  rig.out.gain.cancelScheduledValues(t);
  rig.out.gain.setTargetAtTime(wantOn ? Math.max(SILENT, level) : SILENT, t, wantOn ? 0.6 : 0.3);
}

export const ambience = {
  /** Start the bench loop (fades in). Safe before the first gesture. */
  start(): void {
    wantOn = true;
    if (!hooked) { hooked = true; onAudioReady(() => apply()); }
    ambience.spinUp();
    apply();
  },
  /** Fade it out. */
  stop(): void {
    wantOn = false;
    apply();
  },
  /** 0..1 loudness of the room (e.g. lower it during cutscenes). */
  setLevel(v: number): void {
    level = Math.max(0, Math.min(1, v));
    apply();
  },
  /** The fans wind down (breach, power loss). Pairs with `sfx.powerDown()`. */
  spinDown(seconds = 2): void {
    const g = getGraph();
    if (!g || !rig) return;
    const t = g.ctx.currentTime;
    for (const { param, base } of rig.fan) {
      param.cancelScheduledValues(t);
      param.setValueAtTime(Math.max(0.01, param.value), t);
      param.exponentialRampToValueAtTime(base * 0.12, t + seconds);
    }
  },
  /** The fans come back to speed (next node). */
  spinUp(seconds = 1.5): void {
    const g = getGraph();
    if (!g || !rig) return;
    const t = g.ctx.currentTime;
    for (const { param, base } of rig.fan) {
      param.cancelScheduledValues(t);
      param.setValueAtTime(Math.max(0.01, param.value), t);
      param.exponentialRampToValueAtTime(base, t + seconds);
    }
  },
};
