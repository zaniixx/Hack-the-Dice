/**
 * Abilities: one-shot tools fired between the roll and the execute. Ported
 * from v1 (src/data/abilities.js, src/game/turn.js useAbility) with the same
 * numbers.
 *
 * v1's `use` poked the board and the log directly, and two junk abilities left
 * notes on the run (`hitIt`, `rebooted`) for turn.js to rebuild the board. Here
 * `use` changes the run and returns a description of what changed, or a
 * string to cancel (a cancelled ability costs no charge). Anything that needs
 * the dice re-thrown is reported as data (`rethrow`), and Run does the throw,
 * so the app only has to animate it.
 */
import { DICE, faceCap } from './dice';
import { MIN_DICE } from './rules';
import type { Die, RunState } from './types';

export interface AbilityContext {
  run: RunState;
  /** The die the player aimed it at, for abilities with `target: 'die'`. */
  target: Die | null;
  /** Seeded integer in [min, max] (the dice stream). */
  int: (min: number, max: number) => number;
  /** What `die` lands on if thrown now, its own roll rule included (dice stream). */
  rollOf: (die: Die) => number;
}

/** What an ability did; every field optional, Run fills in the rest. */
export interface AbilityEffect {
  /** Dice whose values were rewritten, in pool order. */
  changes?: { dieId: number; from: number; to: number }[];
  /** Re-throw the whole pool, locks and all, after removing this die. */
  breakAndRethrow?: Die;
  /** Firewall, executes and rerolls back to full (TURN IT OFF AND ON AGAIN). */
  reboot?: boolean;
  /** One readable line for the log. */
  message: string;
}

export interface AbilityDef {
  name: string;
  tier: number;
  cost: number;
  /** Uses per node. */
  charges: number;
  desc: string;
  /**
   * Whether the player must point it at a die. Every v1 ability picks its own
   * die ('none'); the field exists so the UI can ask, and new ones can aim.
   */
  target: 'none' | 'die';
  junk?: boolean;
  /** Change the run; return what changed, or a string to cancel with that message. */
  use: (ctx: AbilityContext) => AbilityEffect | string;
}

/** Highest face a die can show right now (worn AA BATTERY included). */
const maxFace = (die: Die) => faceCap(die);

/** The die with the lowest value; ties go to the earlier die in the pool. */
const lowest = (candidates: Die[]) => candidates.reduce((a, b) => (b.value < a.value ? b : a));

/** Rewrite die values and record the change. */
function rewrite(dice: Die[], to: (die: Die) => number): AbilityEffect['changes'] {
  return dice.map(die => {
    const from = die.value;
    die.value = to(die);
    return { dieId: die.id, from, to: die.value };
  });
}

/** OVERDRIVE and SUDO: the same move at two prices. A bigger arm wins. */
function arm(run: RunState, multiplier: number, name: string): AbilityEffect | string {
  if (run.overdrive >= multiplier) return `${run.overdriveLabel} ALREADY ARMED`;
  run.overdrive = multiplier;
  run.overdriveLabel = name;
  return { message: `${name.toLowerCase()} armed: ×${multiplier} on execute` };
}

/** +n to every unlocked die below its max face (BIT SHIFT, DEFRAG). */
function shift(run: RunState, n: number, empty: string, name: string): AbilityEffect | string {
  const dice = run.dice.filter(d => !d.locked && d.value < maxFace(d));
  if (!dice.length) return empty;
  return { changes: rewrite(dice, d => Math.min(maxFace(d), d.value + n)), message: `${name}: +${n} on ${dice.length} dice` };
}

export const ABILITIES: Record<string, AbilityDef> = {
  bitshift: {
    name: 'BIT SHIFT', tier: 1, cost: 6, charges: 1, target: 'none',
    desc: '+1 to every unlocked die (up to its max face).',
    use: ({ run }) => shift(run, 1, 'NO DICE TO SHIFT', 'bit shift'),
  },
  ddos: {
    name: 'DDOS FLOOD', tier: 1, cost: 5, charges: 1, target: 'none',
    desc: '+2 rerolls for this Execute.',
    use: ({ run }) => {
      run.rerolls += 2;
      return { message: 'ddos flood: +2 rerolls' };
    },
  },
  exploit: {
    name: 'EXPLOIT', tier: 1, cost: 7, charges: 1, target: 'none',
    desc: 'Set your lowest die to its max face.',
    use: ({ run }) => {
      const candidates = run.dice.filter(d => d.value < maxFace(d));
      if (!candidates.length) return 'ALL DICE ARE MAXED';
      const die = lowest(candidates);
      return { changes: rewrite([die], maxFace), message: `exploit: die forced to ${maxFace(die)}` };
    },
  },
  clone: {
    name: 'CLONE', tier: 2, cost: 9, charges: 1, target: 'none',
    desc: 'Your lowest die copies your highest value (capped at its max).',
    use: ({ run }) => {
      if (run.dice.length < 2) return 'NOTHING TO CLONE';
      const highest = Math.max(...run.dice.map(d => d.value));
      const gainFor = (d: Die) => Math.min(highest, maxFace(d));
      const candidates = run.dice.filter(d => gainFor(d) > d.value);
      if (!candidates.length) return 'NOTHING TO CLONE';
      const die = lowest(candidates);
      return { changes: rewrite([die], gainFor), message: `clone: die copied to ${gainFor(die)}` };
    },
  },
  overdrive: {
    name: 'OVERDRIVE', tier: 2, cost: 11, charges: 1, target: 'none',
    desc: 'This Execute deals x2 Hacking Power.',
    use: ({ run }) => arm(run, 2, 'OVERDRIVE'),
  },
  rootkit: {
    name: 'ROOTKIT', tier: 2, cost: 12, charges: 1, target: 'none',
    desc: '+1 Execute on this node.',
    use: ({ run }) => {
      run.executes++;
      run.maxExecutes = Math.max(run.maxExecutes, run.executes);
      return { message: 'rootkit installed: +1 execute' };
    },
  },

  // ---- Tier 3 ---------------------------------------------------------------
  defrag: {
    name: 'DEFRAG', tier: 3, cost: 18, charges: 1, target: 'none',
    desc: '+3 to every unlocked die (up to its max face).',
    use: ({ run }) => shift(run, 3, 'NO DICE TO DEFRAG', 'defrag'),
  },
  forkbomb: {
    name: 'FORK BOMB', tier: 3, cost: 22, charges: 1, target: 'none',
    desc: '+2 Executes on this node.',
    use: ({ run }) => {
      run.executes += 2;
      run.maxExecutes = Math.max(run.maxExecutes, run.executes);
      return { message: 'fork bomb: +2 executes' };
    },
  },
  polymorph: {
    name: 'POLYMORPH', tier: 3, cost: 24, charges: 1, target: 'none',
    desc: 'Every die copies the highest value on the board.',
    use: ({ run }) => {
      if (!run.dice.length) return 'NOTHING TO POLYMORPH';
      const highest = Math.max(...run.dice.map(d => d.value));
      // Each die is still bound by its own faces: a d6 cannot show a 12.
      const changed = run.dice.filter(d => Math.min(highest, maxFace(d)) > d.value);
      if (!changed.length) return 'NOTHING TO POLYMORPH';
      return { changes: rewrite(changed, d => Math.min(highest, maxFace(d))), message: `polymorph: ${changed.length} dice rewritten to ${highest}` };
    },
  },

  // ---- Tier 4 ---------------------------------------------------------------
  sudo: {
    name: 'SUDO', tier: 4, cost: 36, charges: 1, target: 'none',
    desc: 'This Execute deals x4 Hacking Power.',
    use: ({ run }) => arm(run, 4, 'SUDO'),
  },
  kexploit: {
    name: 'KERNEL EXPLOIT', tier: 4, cost: 42, charges: 1, target: 'none',
    desc: 'Every die shows its max face.',
    use: ({ run }) => {
      const changed = run.dice.filter(d => d.value < maxFace(d));
      if (!changed.length) return 'ALL DICE ARE MAXED';
      return { changes: rewrite(changed, maxFace), message: `kernel exploit: ${changed.length} dice forced to max` };
    },
  },

  // ---- Found junk -----------------------------------------------------------
  cartridge: {
    name: 'BLOW ON THE CARTRIDGE', tier: 1, cost: 4, charges: 1, target: 'none', junk: true,
    desc: 'Reroll your lowest die. It works.',
    use: ({ run, rollOf }) => {
      const candidates = run.dice.filter(d => d.value < maxFace(d));
      if (!candidates.length) return 'NOTHING TO BLOW ON';
      const die = lowest(candidates);
      const changes = rewrite([die], rollOf);
      return { changes, message: `blew on it: die is now ${die.value}` };
    },
  },
  dumpster: {
    name: 'DUMPSTER DIVE', tier: 1, cost: 7, charges: 1, target: 'none', junk: true,
    desc: 'Gain Data Scrap equal to the node you are on.',
    use: ({ run }) => {
      const found = Math.max(1, run.node);
      run.scrap += found;
      return { message: `dumpster dive: ${found} data scrap, and a sandwich` };
    },
  },
  percussive: {
    name: 'PERCUSSIVE MAINTENANCE', tier: 2, cost: 8, charges: 1, target: 'none', junk: true,
    desc: 'Reroll every die, locks and all. One of them breaks for good.',
    use: ({ run, int }) => {
      if (run.dice.length <= MIN_DICE) return 'POOL TOO SMALL TO BREAK ONE';
      const goner = run.dice[int(0, run.dice.length - 1)];
      return { breakAndRethrow: goner, message: `you hit it. it helped. the ${DICE[goner.type].name.toLowerCase()} fell off` };
    },
  },
  reboot: {
    name: 'TURN IT OFF AND ON AGAIN', tier: 2, cost: 12, charges: 1, target: 'none', junk: true,
    desc: 'Restores the firewall to full - and refills every Execute and reroll.',
    use: () => ({ reboot: true, message: 'have you tried turning it off and on again' }),
  },
};
