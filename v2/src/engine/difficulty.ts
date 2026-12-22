/** Threat levels and the firewall curve. Ported from v1 with the same numbers. */

export interface Difficulty {
  id: string;
  name: string;
  tagline: string;
  firewallScale: number;
  firewallRamp: number;
  artifactSlots: number;
  executes: number;
  rerolls: number;
  startingScrap: number;
  priceScale: number;
  scoreMultiplier: number;
}

export const DIFFICULTIES: Record<string, Difficulty> = {
  'script-kiddie': {
    id: 'script-kiddie', name: 'SCRIPT KIDDIE',
    tagline: 'Borrowed exploits. Loud, lucky, mostly harmless.',
    firewallScale: 0.75, firewallRamp: 0.94, artifactSlots: 5, executes: 5, rerolls: 3,
    startingScrap: 8, priceScale: 0.9, scoreMultiplier: 0.5,
  },
  'pen-tester': {
    id: 'pen-tester', name: 'PEN TESTER',
    tagline: 'Authorised, methodical, on the clock.',
    firewallScale: 1, firewallRamp: 1, artifactSlots: 5, executes: 4, rerolls: 2,
    startingScrap: 4, priceScale: 1, scoreMultiplier: 1,
  },
  'black-hat': {
    id: 'black-hat', name: 'BLACK HAT',
    tagline: 'No authorisation, no safety net.',
    firewallScale: 1.5, firewallRamp: 1.06, artifactSlots: 5, executes: 4, rerolls: 2,
    startingScrap: 3, priceScale: 1.15, scoreMultiplier: 2,
  },
  'nation-state': {
    id: 'nation-state', name: 'NATION STATE',
    tagline: 'Unlimited budget. Zero margin.',
    firewallScale: 2.2, firewallRamp: 1.12, artifactSlots: 4, executes: 3, rerolls: 1,
    startingScrap: 2, priceScale: 1.3, scoreMultiplier: 3.5,
  },
};

export const DEFAULT_DIFFICULTY = 'pen-tester';
export const difficultyOf = (id: string): Difficulty => DIFFICULTIES[id] ?? DIFFICULTIES[DEFAULT_DIFFICULTY];

export const NODES_PER_SERVER = 5;
export const BOSS_NODE = 5;

/**
 * The firewall curve: base HP, growth per node, the boss's bonus, growth per
 * server (and how that growth itself accelerates).
 *
 * CLASSIC is v1's curve, kept for runs on classic scoring (saves from before
 * v0.3.1) and the v1 parity tests. PATTERNS is v0.3.1's, tuned with the balance
 * simulator (npm run balance) against the sweet spot in src/sim/report.ts:
 * pattern Mult makes every hand stronger, so the walls stand taller.
 */
export interface Curve {
  base: number; nodeRamp: number; bossBonus: number; serverStep: number; serverAccel: number;
  /** Firewall scale per threat level on this curve (falls back to the threat level's own). */
  threat?: Record<string, number>;
}

export const CLASSIC_CURVE: Readonly<Curve> = { base: 40, nodeRamp: 1.55, bossBonus: 2.2, serverStep: 7.2, serverAccel: 1.09 };
/** Mutable only so the balance tuner can try candidates; the game never writes it. */
export const PATTERN_CURVE: Curve = {
  base: 211, nodeRamp: 1.55, bossBonus: 1.846, serverStep: 7.254, serverAccel: 1.107,
  // Fitted per threat level by the simulator (npm run balance -- --tune-threat): with patterns,
  // fewer executes and rerolls do most of the work, so the harder levels need no taller walls,
  // and NATION STATE's three executes and one reroll need them lower.
  threat: { 'script-kiddie': 0.987, 'pen-tester': 1, 'black-hat': 0.989, 'nation-state': 0.484 },
};

/** The curve a run plays on. */
export const curveFor = (run: { patterns?: boolean }): Readonly<Curve> => (run.patterns ? PATTERN_CURVE : CLASSIC_CURVE);

export function serverScale(server: number, c: Readonly<Curve> = CLASSIC_CURVE): number {
  let scale = 1;
  for (let s = 2; s <= server; s++) scale *= c.serverStep * Math.pow(c.serverAccel, s - 2);
  return scale;
}

/** Firewall HP before the threat level adjusts it. */
export function baseNodeHP(server: number, node: number, c: Readonly<Curve> = CLASSIC_CURVE): number {
  const boss = node === BOSS_NODE ? c.bossBonus : 1;
  return Math.round(c.base * Math.pow(c.nodeRamp, node - 1) * boss * serverScale(server, c));
}

/** Firewall HP on a threat level: scaled, and ramped harder per server. */
export function nodeHP(server: number, node: number, difficulty: string, c: Readonly<Curve> = CLASSIC_CURVE): number {
  const d = difficultyOf(difficulty);
  const scale = c.threat?.[difficulty] ?? d.firewallScale;
  return Math.max(1, Math.round(baseNodeHP(server, node, c) * scale * Math.pow(d.firewallRamp, server - 1)));
}
