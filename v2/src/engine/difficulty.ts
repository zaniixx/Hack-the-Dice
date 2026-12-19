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

const HP_BASE = 40;
const NODE_RAMP = 1.55;
const BOSS_BONUS = 2.2;
const SERVER_STEP = 7.2;
const SERVER_ACCEL = 1.09;

export function serverScale(server: number): number {
  let scale = 1;
  for (let s = 2; s <= server; s++) scale *= SERVER_STEP * Math.pow(SERVER_ACCEL, s - 2);
  return scale;
}

/** Firewall HP before the threat level adjusts it. */
export function baseNodeHP(server: number, node: number): number {
  const boss = node === BOSS_NODE ? BOSS_BONUS : 1;
  return Math.round(HP_BASE * Math.pow(NODE_RAMP, node - 1) * boss * serverScale(server));
}

/** Firewall HP on a threat level: scaled, and ramped harder per server. */
export function nodeHP(server: number, node: number, difficulty: string): number {
  const d = difficultyOf(difficulty);
  return Math.max(1, Math.round(baseNodeHP(server, node) * d.firewallScale * Math.pow(d.firewallRamp, server - 1)));
}
