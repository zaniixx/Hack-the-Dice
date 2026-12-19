/**
 * What the music plays, as data. No audio context anywhere in this file.
 *
 * audio/music.ts turns these plans into sound; keeping the decisions pure and
 * separate means the arrangement can be tested in Node (that a phrase really
 * runs eight bars, that the layers come in in order, that a fill lands every
 * fourth bar) without a sound card. It is the same split v1 made, and the same
 * lessons carried over:
 *
 * - **Length.** A mood is an eight-bar chord progression with seven melodic
 *   motifs stepping against it. Seven and eight are coprime, so a bar (its
 *   chord and the phrase over it together) does not come back for fifty-six
 *   bars: two minutes or more, rather than the two seconds a one-bar loop gives.
 * - **Intensity.** The arrangement is a stack of layers that each switch in at
 *   their own threshold, so the same progression plays sparse while a node is
 *   going well and full while it is not.
 * - **Tension, not location.** The moods are named for how the player feels:
 *   `lastExecute` is its own mood even inside a boss fight.
 *
 * Everything is written in semitones above the key's tonic, so a boss variant
 * is a transposition and a new patch rather than a new piece of music.
 */

export type Mood = 'title' | 'node' | 'boss' | 'lastExecute' | 'market' | 'breach' | 'traced';
export const MOODS: readonly Mood[] = ['title', 'node', 'boss', 'lastExecute', 'market', 'breach', 'traced'];

export const STEPS_PER_BAR = 16;
export const PHRASE_BARS = 8;

/** Chord qualities as intervals above the chord root. */
const QUALITY = {
  m: [0, 3, 7],
  M: [0, 4, 7],
  dim: [0, 3, 6],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  m7: [0, 3, 7, 10],
  M7: [0, 4, 7, 11],
  m9: [0, 3, 7, 10, 14],
} as const;
export type Quality = keyof typeof QUALITY;

/** A chord: root in semitones above the key tonic, and a quality. */
export interface Chord { root: number; q: Quality }
const c = (root: number, q: Quality): Chord => ({ root, q });

/** A synth patch for the lead line. */
export interface LeadPatch {
  wave: OscillatorType;
  /** Cents between the two detuned oscillators. */
  detune: number;
  /** Filter cutoff in Hz at intensity 1 (it opens with intensity). */
  cutoff: number;
  q: number;
  /** Seconds the note takes to fall away. Short = pluck, long = singing lead. */
  decay: number;
  /** Octaves above the chord tones (0 = the C4 region). */
  octave: number;
  /** How much of the lead goes to the echo, 0..1. */
  delay: number;
  /** Vibrato depth in cents (0 = none). */
  vibrato: number;
}

export type DrumStyle = 'none' | 'half' | 'four' | 'break';

export interface Arrangement {
  mood: Mood;
  /** Which boss this is, for `boss`; empty otherwise. */
  variant: string;
  bpm: number;
  /** MIDI note of the key's tonic in the bass register (45 = A2). */
  tonic: number;
  /** Eight bars of harmony. */
  progression: Chord[];
  /** The intensity the mood sits at when nobody has asked for another. */
  base: number;
  /** Delay on the off-beat 16ths, as a fraction of a step. */
  swing: number;
  drums: DrumStyle;
  lead: LeadPatch;
  /** Pad filter cutoff in Hz at intensity 1. Low = dark and distant. */
  padCutoff: number;
  /** The bass arpeggio, as offsets above the chord root (one per 8th; 16ths repeat it). */
  bassArp: number[];
  /** Whether bar 0 of every phrase gets a crash. */
  crash: boolean;
}

// ---- Patches ----------------------------------------------------------------

const PATCH = {
  glass: { wave: 'triangle', detune: 6, cutoff: 5200, q: 1, decay: 0.5, octave: 1, delay: 0.45, vibrato: 0 },
  pulse: { wave: 'square', detune: 10, cutoff: 3200, q: 3, decay: 0.28, octave: 0, delay: 0.35, vibrato: 0 },
  saw: { wave: 'sawtooth', detune: 14, cutoff: 2600, q: 5, decay: 0.35, octave: 0, delay: 0.3, vibrato: 6 },
  bell: { wave: 'sine', detune: 4, cutoff: 7000, q: 0.7, decay: 0.9, octave: 1, delay: 0.5, vibrato: 0 },
  scream: { wave: 'sawtooth', detune: 25, cutoff: 3800, q: 9, decay: 0.22, octave: 1, delay: 0.25, vibrato: 18 },
} satisfies Record<string, LeadPatch>;

// ---- The moods --------------------------------------------------------------

/*
 * Progressions in a minor key, by scale position: i = 0, ii° = 2, III = 3,
 * iv = 5, v/V = 7, VI = 8, VII = 10, and the Neapolitan bII = 1 for the moods
 * that want to feel wrong. Each mood uses a different order so they are told
 * apart by harmony as well as tempo.
 */
const BASE: Record<Mood, Omit<Arrangement, 'mood' | 'variant'>> = {
  /** The title: slow, wide, a promise of trouble. */
  title: {
    bpm: 84, tonic: 45, base: 0.32, swing: 0, drums: 'half', crash: false,
    progression: [c(0, 'm9'), c(8, 'M7'), c(3, 'M7'), c(10, 'sus2'), c(5, 'm7'), c(8, 'M7'), c(7, 'm7'), c(7, 'sus4')],
    lead: PATCH.glass, padCutoff: 1800, bassArp: [0, 12, 7, 12],
  },
  /** An ordinary node: driving, steady, not in the way. */
  node: {
    bpm: 112, tonic: 45, base: 0.5, swing: 0, drums: 'four', crash: true,
    progression: [c(0, 'm'), c(8, 'M'), c(3, 'M'), c(10, 'M'), c(5, 'm'), c(7, 'm'), c(2, 'dim'), c(7, 'M')],
    lead: PATCH.pulse, padCutoff: 2400, bassArp: [0, 12, 0, 7, 0, 12, 10, 7],
  },
  /** A boss: heavier, a cadence that keeps reopening, and a bII that feels wrong. */
  boss: {
    bpm: 126, tonic: 45, base: 0.72, swing: 0, drums: 'break', crash: true,
    progression: [c(0, 'm'), c(10, 'M'), c(8, 'M'), c(7, 'M'), c(5, 'm'), c(2, 'dim'), c(1, 'M'), c(7, 'M')],
    lead: PATCH.saw, padCutoff: 2000, bassArp: [0, 0, 12, 0, 7, 0, 12, 3],
  },
  /** One execute left: all pulse, a Phrygian grind between i and bII. */
  lastExecute: {
    bpm: 140, tonic: 40, base: 0.92, swing: 0, drums: 'four', crash: true,
    progression: [c(0, 'm'), c(1, 'M'), c(0, 'm'), c(1, 'M'), c(8, 'M'), c(7, 'M'), c(5, 'm'), c(1, 'M')],
    lead: PATCH.scream, padCutoff: 1600, bassArp: [0, 0, 12, 0, 0, 12, 1, 0],
  },
  /** The market: warmer, slower, swung; nothing is chasing you. Relative major. */
  market: {
    bpm: 96, tonic: 48, base: 0.4, swing: 0.18, drums: 'half', crash: false,
    progression: [c(0, 'M7'), c(9, 'm7'), c(5, 'M7'), c(7, 'sus4'), c(0, 'M7'), c(4, 'm7'), c(5, 'M7'), c(7, 'M')],
    lead: PATCH.bell, padCutoff: 2800, bassArp: [0, 7, 12, 7],
  },
  /** Breached: the firewall is down, the loot is yours. Bright, major, open. */
  breach: {
    bpm: 120, tonic: 48, base: 0.62, swing: 0, drums: 'four', crash: true,
    progression: [c(0, 'M'), c(7, 'M'), c(9, 'm'), c(5, 'M'), c(0, 'M'), c(7, 'M'), c(5, 'M7'), c(7, 'sus4')],
    lead: PATCH.glass, padCutoff: 4200, bassArp: [0, 12, 7, 12],
  },
  /** Traced: they found you. A slow dark drone, no drums. */
  traced: {
    bpm: 66, tonic: 45, base: 0.18, swing: 0, drums: 'none', crash: false,
    progression: [c(0, 'm'), c(8, 'M'), c(5, 'm'), c(1, 'M'), c(0, 'm'), c(8, 'M'), c(5, 'm'), c(7, 'M')],
    lead: PATCH.bell, padCutoff: 900, bassArp: [0, 0, 0, 0],
  },
};

/**
 * One identity per boss for the `boss` mood: a key, a tempo, a lead patch and
 * sometimes its own harmony. The ids match content/boss-voices.ts.
 */
export const BOSS_VARIANTS: Record<string, Partial<Omit<Arrangement, 'mood' | 'variant'>>> = {
  /** DR. SCRUBB: clinical square-wave pulse, fast and fussy. */
  antivirus: { tonic: 46, bpm: 132, lead: { ...PATCH.pulse, cutoff: 4200, decay: 0.16, octave: 1 }, bassArp: [0, 12, 0, 12, 7, 12, 0, 12] },
  /** KEYMASTER: a harpsichord pluck, strict four-on-the-floor, symmetrical harmony. */
  encryption: {
    tonic: 38, bpm: 120, drums: 'four',
    lead: { wave: 'sawtooth', detune: 3, cutoff: 6000, q: 2, decay: 0.12, octave: 1, delay: 0.3, vibrato: 0 },
    progression: [c(0, 'm'), c(7, 'M'), c(0, 'm'), c(7, 'M'), c(8, 'M'), c(2, 'dim'), c(8, 'M'), c(7, 'M')],
  },
  /** GOOD BOY: feral, fast, growling saw lead. */
  watchdog: { tonic: 40, bpm: 144, lead: { ...PATCH.scream, octave: 0, cutoff: 2400 }, bassArp: [0, 0, 12, 0, 0, 7, 0, 12] },
  /** MS. THROTTLE: evil hold music. Swung, polite, never-ending. */
  ratelimiter: {
    tonic: 41, bpm: 108, swing: 0.2, drums: 'half', lead: { ...PATCH.bell, vibrato: 12 },
    progression: [c(0, 'm7'), c(5, 'm7'), c(10, 'M'), c(3, 'M7'), c(8, 'M7'), c(2, 'dim'), c(7, 'M'), c(7, 'M')],
  },
  /** VEX: a slow goth waltz-feel, drenched in echo. */
  wraith: { tonic: 47, bpm: 100, drums: 'half', lead: { ...PATCH.glass, wave: 'sine', decay: 1.2, delay: 0.75, vibrato: 14 }, padCutoff: 1500 },
  /** BIG LENNY: heavy, swung, a gangster strut on a fat saw. */
  ransomware: { tonic: 43, bpm: 96, swing: 0.16, drums: 'half', lead: { ...PATCH.saw, octave: 0, cutoff: 1800, detune: 20 }, bassArp: [0, 7, 12, 7, 0, 7, 10, 7] },
  /** MOTHER: a music-box lullaby with a minor iv where it should not be. */
  sandbox: {
    tonic: 42, bpm: 104, drums: 'four',
    lead: { ...PATCH.bell, octave: 2, decay: 0.6, vibrato: 4 },
    progression: [c(0, 'M'), c(9, 'm'), c(5, 'm'), c(0, 'M'), c(0, 'M'), c(4, 'M'), c(5, 'm'), c(7, 'M')],
  },
  /** LAZARUS.EXE: low, huge, detuned to the point of being unwell. */
  revenant: { tonic: 44, bpm: 134, lead: { ...PATCH.scream, detune: 40, cutoff: 3000 }, padCutoff: 1700 },
};

/** The full arrangement for a mood (and, for `boss`, which boss). */
export function arrangementFor(mood: Mood, variant = ''): Arrangement {
  const base = BASE[mood] ?? BASE.node;
  const over = mood === 'boss' ? BOSS_VARIANTS[variant] ?? {} : {};
  return { ...base, ...over, mood, variant: mood === 'boss' ? variant : '' };
}

/** Seconds per 16th step at a tempo. */
export const stepSeconds = (bpm: number) => 60 / bpm / 4;
/** Seconds per bar at a tempo. */
export const barSeconds = (bpm: number) => stepSeconds(bpm) * STEPS_PER_BAR;

// ---- Layers -----------------------------------------------------------------

/**
 * What each layer costs in intensity to switch on. These are the whole
 * dynamic system: a node going well sits around 0.5 (pad, kick, the bass
 * arpeggio in 8ths, hats); one execute from failing pushes past 0.85 and
 * everything is playing.
 */
export const LAYERS = {
  pad: 0,
  kick: 0.16,
  bass: 0.28,
  hat: 0.4,
  snare: 0.5,
  lead: 0.58,
  bass16: 0.68,
  shimmer: 0.8,
  hat16: 0.88,
} as const;
export type Layer = keyof typeof LAYERS;

export const layerOn = (intensity: number, layer: Layer) => intensity >= LAYERS[layer];

/** Which layers are audible at an intensity, in the order they switch on. */
export const layersAt = (intensity: number): Layer[] =>
  (Object.keys(LAYERS) as Layer[]).filter(l => layerOn(intensity, l));

// ---- Melody -----------------------------------------------------------------

/**
 * Melodic motifs as [step, degree, length-in-steps] against the bar's chord.
 * Degree indexes the chord's tones spread over two octaves, so one set of
 * motifs lands in key over any chord, any mood, any boss.
 *
 * Seven of them against eight bars of harmony: coprime, so no repeat of a
 * (chord, phrase) pair for fifty-six bars.
 */
const MOTIFS: [number, number, number][][] = [
  [[0, 0, 3], [3, 2, 3], [6, 4, 2], [10, 3, 2], [13, 2, 3]],
  [[2, 4, 2], [5, 3, 3], [8, 2, 2], [11, 4, 2], [14, 5, 2]],
  [[0, 2, 4], [4, 4, 3], [7, 5, 5], [12, 3, 4]],
  [[1, 3, 2], [6, 2, 3], [9, 4, 2], [11, 5, 2], [15, 4, 1]],
  [[0, 4, 2], [2, 3, 2], [5, 4, 3], [8, 5, 2], [10, 4, 2], [13, 2, 3]],
  [[3, 1, 4], [7, 3, 4], [11, 2, 4], [15, 0, 1]],
  [[0, 5, 4], [4, 3, 2], [6, 2, 3], [9, 3, 3], [12, 4, 2], [14, 5, 2]],
];

/** The chord's tones over two octaves, as MIDI notes around the C4 region. */
export function chordTones(arr: Arrangement, chord: Chord): number[] {
  const root = arr.tonic + 12 + chord.root; // one octave above the bass register
  const iv = QUALITY[chord.q].slice(0, 3);   // triad tones keep the melody singable
  return [...iv.map(i => root + i), ...iv.map(i => root + 12 + i)];
}

/** The pad voicing: the full chord (with extensions) in a close mid-register spread. */
export function padVoicing(arr: Arrangement, chord: Chord): number[] {
  const root = arr.tonic + 12 + chord.root;
  // Fold voicings that climb too high back down an octave so the pad stays a bed.
  return QUALITY[chord.q].map(i => root + i).map(n => (n > arr.tonic + 31 ? n - 12 : n));
}

// ---- Planning a bar ---------------------------------------------------------

/** Fold a melody note down by octaves until it sits at or below C7: above that it's shrill, not bright. */
const fold = (n: number) => { while (n > 96) n -= 12; return n; };

export type Voice =
  | 'pad' | 'bass' | 'lead' | 'shimmer'
  | 'kick' | 'snare' | 'hat' | 'ohat' | 'tom' | 'crash' | 'riser';

export interface NoteEvent {
  step: number;
  voice: Voice;
  /** MIDI notes (one for most voices, several for the pad). */
  notes?: number[];
  /** 0..1 */
  vel: number;
  /** Length in steps (pad, bass, lead). */
  len?: number;
}

export interface BarPlan {
  bar: number;
  chord: Chord;
  /** True on the bars that end with a fill (every fourth). */
  fill: boolean;
  events: NoteEvent[];
}

const DRUMS: Record<Exclude<DrumStyle, 'none'>, { kick: number[]; snare: number[] }> = {
  half: { kick: [0, 10], snare: [8] },
  four: { kick: [0, 4, 8, 12], snare: [4, 12] },
  break: { kick: [0, 7, 10], snare: [4, 12] },
};

/**
 * Everything that happens in one bar. Pure: same arrangement, bar and
 * intensity in, same events out.
 */
export function planBar(arr: Arrangement, bar: number, intensity: number): BarPlan {
  const chord = arr.progression[bar % arr.progression.length];
  const events: NoteEvent[] = [];
  const on = (l: Layer) => layerOn(intensity, l);
  const fill = bar % 4 === 3;
  const phraseEnd = bar % PHRASE_BARS === PHRASE_BARS - 1;
  const rootBass = arr.tonic + chord.root - (chord.root > 6 ? 12 : 0); // keep the bass low

  // The bed, held over the whole bar.
  events.push({ step: 0, voice: 'pad', notes: padVoicing(arr, chord), vel: 0.6 + 0.4 * intensity, len: STEPS_PER_BAR });

  // ---- Drums
  const drums = arr.drums === 'none' ? null : DRUMS[arr.drums];
  // Fill bars hand their last beat to the fill, so the turnaround is heard as one.
  const drumEnd = fill && on('snare') ? 12 : STEPS_PER_BAR;
  if (drums && on('kick')) {
    for (const s of drums.kick) if (s < drumEnd) events.push({ step: s, voice: 'kick', vel: s === 0 ? 1 : 0.85 });
  }
  if (drums && on('snare')) {
    for (const s of drums.snare) if (s < drumEnd) events.push({ step: s, voice: 'snare', vel: 0.9 });
  }
  if (drums && on('hat')) {
    const sixteenths = on('hat16');
    for (let s = sixteenths ? 0 : 2; s < drumEnd; s += sixteenths ? 1 : 4) {
      // Off-beat 8ths accented, the rest ghosted.
      const vel = s % 4 === 2 ? 0.9 : s % 2 === 0 ? 0.45 : 0.3;
      events.push({ step: s, voice: s === 14 && !sixteenths && bar % 2 === 1 ? 'ohat' : 'hat', vel });
    }
  }
  if (drums && arr.crash && on('kick') && bar % PHRASE_BARS === 0 && bar > 0) {
    events.push({ step: 0, voice: 'crash', vel: 0.8 });
  }

  // ---- The fill, every fourth bar: a tom run (bigger at the phrase end), or a
  // noise riser when the drums are too sparse for a roll to make sense.
  if (fill) {
    if (drums && on('snare')) {
      const steps = phraseEnd ? [12, 13, 14, 15] : [12, 14, 15];
      steps.forEach((s, i) => {
        events.push({ step: s, voice: 'tom', notes: [arr.tonic + 19 - i * 4], vel: 0.6 + 0.12 * i });
        if (phraseEnd) events.push({ step: s, voice: 'snare', vel: 0.35 + 0.15 * i });
      });
      events.push({ step: 12, voice: 'kick', vel: 0.8 });
    } else {
      events.push({ step: 8, voice: 'riser', vel: 0.5 + 0.4 * intensity, len: 8 });
    }
  }

  // ---- Bass: an arpeggio over the chord root, 8ths, then 16ths when it heats up.
  if (on('bass')) {
    const sixteenths = on('bass16');
    const stride = sixteenths ? 1 : 2;
    for (let s = 0, i = 0; s < STEPS_PER_BAR; s += stride, i++) {
      const off = arr.bassArp[i % arr.bassArp.length];
      events.push({ step: s, voice: 'bass', notes: [rootBass + off], vel: s % 4 === 0 ? 1 : 0.7, len: stride * 0.9 });
    }
  } else {
    // Below the bass layer the root still lands, held, so the chord change is audible.
    events.push({ step: 0, voice: 'bass', notes: [rootBass], vel: 0.5, len: 8 });
    events.push({ step: 8, voice: 'bass', notes: [rootBass], vel: 0.35, len: 8 });
  }

  // ---- Lead: the motif for this bar.
  if (on('lead')) {
    const tones = chordTones(arr, chord);
    const up = arr.lead.octave * 12 + (on('hat16') ? 12 : 0);
    for (const [s, degree, len] of MOTIFS[bar % MOTIFS.length]) {
      const n = fold(tones[Math.min(tones.length - 1, degree)] + up);
      events.push({ step: s, voice: 'lead', notes: [n], vel: 0.8, len });
    }
  }

  // ---- Shimmer: a quiet high 16th arpeggio over the top, for the hottest moments.
  if (on('shimmer')) {
    const tones = chordTones(arr, chord).map(n => fold(n + 24));
    const order = [0, 1, 2, 3, 4, 3, 2, 1];
    for (let s = 0; s < STEPS_PER_BAR; s += 1) {
      events.push({ step: s, voice: 'shimmer', notes: [tones[order[s % order.length]]], vel: s % 4 === 0 ? 0.7 : 0.4, len: 1 });
    }
  }

  return { bar, chord, fill, events };
}

// ---- Scheduling arithmetic --------------------------------------------------

/** How far past the clock a resync lands, when one is needed. */
export const RESYNC = 0.03;

/**
 * Where the next step goes, given when it was due and what time it is now.
 *
 * The v1 lesson (scheduleWindow): the sequencer runs on a timer and writes a
 * little ahead of the audio clock. When the main thread stalls, the timer
 * comes back late and the steps it owed are already in the past. Catching up
 * would fire all of them at the same instant: a pad, two bass notes, a kick
 * and half a melody stacked into one cluster, which sounds exactly like two
 * pieces of music colliding. So a sequencer that has fallen behind *skips*:
 * the missed steps are gone, and what comes out is a gap nobody hears.
 *
 * Returns the time to schedule at, and whether steps were dropped.
 */
export function resyncSlot(due: number, now: number): { at: number; skipped: boolean } {
  return due < now ? { at: now + RESYNC, skipped: true } : { at: due, skipped: false };
}

/**
 * The step times that fall inside the look-ahead window, for a fixed step
 * length. The live sequencer walks step by step (the tempo may change at a bar
 * line inside a window), but this is the same arithmetic, kept for tests.
 */
export function scheduleWindow(due: number, now: number, stepLength: number, ahead: number): { times: number[]; next: number } {
  let { at } = resyncSlot(due, now);
  const times: number[] = [];
  while (at < now + ahead) {
    times.push(at);
    at += stepLength;
  }
  return { times, next: at };
}
