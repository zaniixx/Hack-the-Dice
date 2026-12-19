/** Corporations and boss protocols: who owns each server, who guards node 5. */
import { Rng } from './rng';

export interface Corp {
  id: string;
  name: string;
  nodes: string[];
}

export const CORPS: Corp[] = [
  { id: 'omnidyne', name: 'OMNIDYNE', nodes: ['PAYROLL DB', 'HR PORTAL', 'BADGE SERVER', 'SYNERGY MESH', 'COMPLIANCE VAULT', 'EXEC MAILBOX'] },
  { id: 'kairos', name: 'KAIROS BIOTECH', nodes: ['GENE VAULT', 'TRIAL DATA', 'CRYO INDEX', 'CONSENT ARCHIVE', 'WETWARE LAB', 'BIOMETRIC GATE'] },
  { id: 'helix', name: 'HELIX CAPITAL', nodes: ['DARK POOL', 'LEDGER CORE', 'AUDIT TRAIL', 'RISK ENGINE', 'BONUS POOL', 'SHELL REGISTRY'] },
  { id: 'zentra', name: 'ZENTRA DEFENSE', nodes: ['AMMO LEDGER', 'DRONE RELAY', 'BLACK SITE DNS', 'PATROL GRID', 'MUNITIONS DB', 'COMMS BUNKER'] },
  { id: 'nullsec', name: 'NULLSEC ORBITAL', nodes: ['UPLINK 7', 'DEBRIS TRACKER', 'BILLING API', 'SOLAR ARRAY LOG', 'CREW ROSTER', 'AIRLOCK PLC'] },
  { id: 'archon', name: 'ARCHON AI', nodes: ['MODEL WEIGHTS', 'TRAINING SHARD', 'INFERENCE POOL', 'ALIGNMENT LOG', 'PROMPT ARCHIVE', 'SELF BACKUP'] },
];

/** Boss protocol ids, matching content/boss-voices. Rules live in bosses.ts. */
export const BOSS_IDS = ['antivirus', 'encryption', 'watchdog', 'ratelimiter', 'wraith', 'ransomware', 'sandbox', 'revenant'] as const;

export const BOSS_NAMES: Record<string, string> = {
  antivirus: 'ANTIVIRUS', encryption: 'ENCRYPTION KEY', watchdog: 'AI WATCHDOG', ratelimiter: 'RATE LIMITER',
  wraith: 'PROXY WRAITH', ransomware: 'RANSOMWARE VAULT', sandbox: 'SANDBOX', revenant: 'REVENANT',
};

export const corpFor = (server: number): Corp => CORPS[(server - 1) % CORPS.length];

/** Past the last corp the list repeats with an MK2, MK3... suffix (v1 corpName). */
export function corpName(server: number): string {
  const cycle = Math.floor((server - 1) / CORPS.length);
  const base = corpFor(server).name;
  return cycle ? `${base} MK${cycle + 1}` : base;
}

/**
 * Which boss guards a server: a fresh shuffle of all eight per block of eight
 * servers, drawn from the seed, so you meet each before any twice.
 */
export function bossFor(server: number, seed: string): string {
  const block = Math.floor((server - 1) / BOSS_IDS.length);
  const order = Rng.stream(seed, `bosses:${block}`).shuffle([...BOSS_IDS]);
  return order[(server - 1) % BOSS_IDS.length];
}
