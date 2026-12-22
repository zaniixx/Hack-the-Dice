/**
 * The dice catalog: rules only. How each die looks lives in render/die-styles.
 *
 * Ported from v1 (src/data/dice.js) with the same numbers. The scoring pipeline
 * never checks a die's id; it asks the definition for hooks.
 */
import { mult, type Die, type Effect } from './types';

export interface DieDef {
  name: string;
  /** Highest value it can roll. */
  faces: number;
  cost: number;
  tier: number;
  desc: string;
  /** Effects applied the moment it scores. Must be a pure function of the die. */
  onScore?: (die: Die) => Effect[];
  /** ×Mult applied after the artifact row, or null for none. */
  lateMultiplier?: (die: Die) => number | null;
  /** Scores the highest value among the other dice instead of its own. */
  mirrors?: boolean;
  /** Scores a second time, paying every perDie artifact twice. */
  retriggers?: boolean;
  /** What it lands on, when 1..cap is not the answer. */
  roll?: (die: Die, cap: number, int: (min: number, max: number) => number) => number;
  /** Pays no Bits: always, or depending on what it rolled. */
  noBits?: boolean | ((die: Die) => boolean);
  /** Loses a face per node; gone at zero. */
  wearsOut?: boolean;
  /** Keeps its last value as a floor for the next throw, until a new node unsticks it (CHEWED GUM). */
  sticks?: boolean;
  /** The face shown in the market for dice that cannot roll every value. */
  iconFace?: number;
}

export const DICE: Record<string, DieDef> = {
  d6: { name: 'D6 STANDARD', faces: 6, cost: 4, tier: 1, desc: 'Rolls 1-6. Reliable.' },
  d8: { name: 'D8 OCTA', faces: 8, cost: 7, tier: 1, desc: 'Rolls 1-8.' },
  amp: {
    name: 'AMP DIE', faces: 6, cost: 9, tier: 1,
    desc: 'Rolls 1-6. A scoring 6 grants x2 Mult.',
    lateMultiplier: die => (die.scoringValue === 6 ? 2 : null),
  },
  virus: {
    name: 'VIRUS DIE', faces: 6, cost: 8, tier: 1,
    desc: 'Rolls 1-6. Adds +3 Mult when it scores.',
    onScore: () => [mult(3)],
  },
  d12: { name: 'D12 DODECA', faces: 12, cost: 13, tier: 2, desc: 'Rolls 1-12.' },
  mirror: {
    name: 'MIRROR DIE', faces: 6, cost: 12, tier: 2,
    desc: 'Rolls blank. Scores the highest value among your other dice.',
    mirrors: true,
  },
  d20: { name: 'D20 ICOSA', faces: 20, cost: 22, tier: 3, desc: 'Rolls 1-20.' },
  qubit: {
    name: 'QUBIT DIE', faces: 6, cost: 20, tier: 3,
    desc: 'Rolls 1-6. Grants x1.25 Mult when it scores.',
    lateMultiplier: () => 1.25,
  },
  tesseract: {
    name: 'TESSERACT DIE', faces: 6, cost: 20, tier: 3,
    desc: 'Rolls 1-6. Adds +4 Mult when it scores.',
    onScore: () => [mult(4)],
  },
  daemon: {
    name: 'DAEMON DIE', faces: 8, cost: 26, tier: 3,
    desc: 'Rolls 1-8. A scoring 7 or 8 grants x2.5 Mult.',
    lateMultiplier: die => (die.scoringValue >= 7 ? 2.5 : null),
  },
  chrono: {
    name: 'CHRONO DIE', faces: 6, cost: 54, tier: 4,
    desc: 'Rolls 1-6. Scores twice.',
    retriggers: true,
  },
  nova: {
    name: 'NOVA DIE', faces: 6, cost: 45, tier: 4,
    desc: 'Rolls 1-6. Grants x1.5 Mult when it scores.',
    lateMultiplier: () => 1.5,
  },
  d50: { name: 'D50 PENTACONTA', faces: 50, cost: 48, tier: 4, desc: 'Rolls 1-50. Huge, and wildly unreliable.' },

  // ---- Found junk ----
  coin: {
    name: 'TOSSED COIN', faces: 6, cost: 6, tier: 1,
    desc: 'Lands on 1 or 6. Nothing in between.',
    roll: (_die, _cap, int) => (int(1, 2) === 1 ? 1 : 6),
    iconFace: 6,
  },
  lego: {
    name: 'LEGO BRICK', faces: 4, cost: 4, tier: 1,
    desc: 'Rolls 1-4. Studs up on a 4: its Bits and +6 Mult. Any other face is dead.',
    noBits: die => die.scoringValue !== 4,
    onScore: die => (die.scoringValue === 4 ? [mult(6)] : []),
  },
  battery: {
    name: 'AA BATTERY', faces: 10, cost: 7, tier: 1,
    desc: 'Rolls 1-10, and loses a face every node. At zero it is binned: sell it before then.',
    wearsOut: true,
  },
  gum: {
    name: 'CHEWED GUM', faces: 6, cost: 10, tier: 2,
    desc: 'Rolls 1-6, and sticks: a throw can only raise it. Comes loose on every new node.',
    sticks: true,
    roll: (die, cap, int) => Math.max(die.value || 0, int(1, cap)),
  },
  loaded: {
    name: 'LOADED DIE', faces: 6, cost: 12, tier: 2,
    desc: 'Rolls 4, 5 or 6. Never anything else.',
    roll: (_die, _cap, int) => int(4, 6),
  },
  fuzzy: {
    name: 'FUZZY DICE', faces: 6, cost: 22, tier: 3,
    desc: 'Rolls 1-6 and scores no Bits. Adds +6 Mult when it scores.',
    noBits: true,
    onScore: () => [mult(6)],
  },
};

export const STARTING_DICE = ['d6', 'd6', 'd6', 'd6', 'd6'];

/** Highest face a die can currently show (worn dice shrink). */
export function faceCap(die: Pick<Die, 'type' | 'wear'>): number {
  const def = DICE[die.type];
  if (!def) return 0;
  return def.wearsOut ? Math.max(0, def.faces - die.wear) : def.faces;
}

/** The die a MIRROR copies: the highest of the dice with a face of their own. */
export function mirrorSource(dice: readonly Die[]): Die | null {
  let best: Die | null = null;
  for (const die of dice) {
    if (DICE[die.type].mirrors) continue;
    if (!best || die.value > best.value) best = die;
  }
  return best;
}

/** Resolve scoringValue for every die (mirrors copy the best ordinary die). */
export function applyScoringValues(dice: Die[]): void {
  const source = mirrorSource(dice);
  for (const die of dice) {
    die.scoringValue = DICE[die.type].mirrors ? (source ? source.value : die.value) : die.value;
  }
}

/** Whether a die pays its face into the Bits on this roll. */
export function paysBits(die: Die): boolean {
  const { noBits } = DICE[die.type];
  return !(typeof noBits === 'function' ? noBits(die) : noBits);
}

/** Whether a die puts anything into the tally at all (gates perDie artifacts). */
export function contributes(die: Die): boolean {
  const def = DICE[die.type];
  if (paysBits(die)) return true;
  if (def.onScore?.(die).length) return true;
  return !!def.lateMultiplier?.(die);
}
