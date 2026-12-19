/**
 * Boss protocols: the rule each one breaks. Ported from v1 (src/data/bosses.js,
 * src/game/boss-rules.js, src/game/scoring.js) with the same numbers.
 *
 * v1's hooks called the log and the sound directly. Here every hook is either a
 * pure question about the board (refusals, the end-of-payout effects) or a
 * small state change that hands back a Notice, so the dialogue director can
 * play the boss's `rule` line at the exact moment the rule visibly fires.
 *
 * Ids match world.ts BOSS_IDS and content/boss-voices. v1 called RATE LIMITER
 * `throttle`; v2 calls it `ratelimiter`.
 */
import { countPairs } from './combos';
import {
  CIPHER_DAMAGE_MULTIPLIER, RANSOM_COST, RANSOM_UNPAID_MULTIPLIER, RATE_LIMIT_DICE,
  REVENANT_RESTORE, WATCHDOG_ABSORB_MAX, WRAITH_REGEN,
} from './rules';
import { xMult, type Die, type Effect, type Notice, type RefusalReason, type RunState } from './types';

export interface BossDef {
  name: string;
  /** The rule card, verbatim from v1. */
  rule: string;
}

export const BOSSES: Record<string, BossDef> = {
  antivirus: { name: 'ANTIVIRUS', rule: 'Quarantine: after every roll, one random die is quarantined and scores nothing.' },
  encryption: { name: 'ENCRYPTION KEY', rule: 'Cipher shield: an Execute without at least one pair deals only 10% damage.' },
  watchdog: { name: 'AI WATCHDOG', rule: `Absorption: dice showing ${WATCHDOG_ABSORB_MAX} or less are absorbed and score nothing.` },
  ratelimiter: { name: 'RATE LIMITER', rule: `Rate limit: only your ${RATE_LIMIT_DICE} highest dice are allowed to score.` },
  wraith: { name: 'PROXY WRAITH', rule: `Regeneration: restores ${Math.round(WRAITH_REGEN * 100)}% of its firewall after every Execute.` },
  ransomware: { name: 'RANSOMWARE VAULT', rule: `Extortion: every Execute costs ${RANSOM_COST} Data Scrap. Cannot pay, and it absorbs half.` },
  sandbox: { name: 'SANDBOX', rule: 'Containment: your abilities have no charges on this node.' },
  revenant: { name: 'REVENANT', rule: `Restore point: the first time its firewall falls, it comes back at ${Math.round(REVENANT_RESTORE * 100)}%.` },
};

const notice = (boss: string, rule: Notice['rule'], at: Notice['at'], detail: string, extra: Partial<Notice> = {}): Notice =>
  ({ kind: 'rule', boss, rule, at, fired: true, detail, ...extra });

/**
 * The dice RATE LIMITER lets through: the three highest scoring values over the
 * whole pool, ties to the earlier die in the pool (v1 sorted the board array).
 */
function rateLimited(dice: readonly Die[]): Set<number> {
  const allowed = [...dice].sort((a, b) => b.scoringValue - a.scoringValue).slice(0, RATE_LIMIT_DICE);
  return new Set(dice.filter(d => !allowed.includes(d)).map(d => d.id));
}

/**
 * Why each die may not score, if it may not: quarantine first, then the
 * watchdog, then the rate limit (v1 game/execute.js refusalFor). Both the
 * preview and the execute ask this, so the number shown is the number dealt.
 * Expects scoring values to be resolved.
 */
export function refusalsFor(run: RunState): Map<number, RefusalReason> {
  const out = new Map<number, RefusalReason>();
  const boss = run.enemy.boss;
  const limited = boss === 'ratelimiter' ? rateLimited(run.dice) : null;
  for (const die of run.dice) {
    if (die.quarantined) out.set(die.id, 'quarantined');
    else if (boss === 'watchdog' && die.scoringValue <= WATCHDOG_ABSORB_MAX) out.set(die.id, 'absorbed');
    else if (limited?.has(die.id)) out.set(die.id, 'rate-limited');
  }
  return out;
}

/**
 * The dice came to rest. ANTIVIRUS quarantines one (picked by `pick`, a seeded
 * stream); WATCHDOG and RATE LIMITER announce which dice they will refuse.
 * Expects quarantine already cleared by the caller where v1 cleared it.
 */
export function onSettled(run: RunState, pick: (dice: Die[]) => Die): Notice[] {
  const boss = run.enemy.boss;
  if (!boss || !run.dice.length) return [];
  if (boss === 'antivirus') {
    const victim = pick(run.dice);
    victim.quarantined = true;
    return [notice(boss, 'quarantine', 'settle', `antivirus quarantined a die showing ${victim.value}`, { dieIds: [victim.id] })];
  }
  if (boss === 'watchdog' || boss === 'ratelimiter') {
    const reason: RefusalReason = boss === 'watchdog' ? 'absorbed' : 'rate-limited';
    const ids = [...refusalsFor(run)].filter(([, r]) => r === reason).map(([id]) => id);
    if (!ids.length) return [];
    const rule = boss === 'watchdog' ? 'absorb' : 'rate-limit';
    return [notice(boss, rule, 'settle', `${ids.length} dice will be ${reason}`, { dieIds: ids })];
  }
  return [];
}

/** The node loaded: SANDBOX takes every charge. */
export function onNodeStart(run: RunState): Notice[] {
  if (run.enemy.boss !== 'sandbox') return [];
  for (const id of Object.keys(run.charges)) run.charges[id] = 0;
  if (!run.abilities.length) return [];
  return [notice('sandbox', 'contain', 'node', 'sandbox contained your abilities')];
}

/**
 * What the boss does to a finished payout, after every artifact and OVERDRIVE.
 * Pure: the RANSOMWARE fee is reported, and Run.execute takes it.
 */
export function bossPayout(run: RunState, scored: readonly Die[]): { effects: Effect[]; fee: number; notices: Notice[] } {
  const boss = run.enemy.boss;
  if (boss === 'encryption') {
    if (countPairs(scored.map(d => d.scoringValue))) {
      return { effects: [], fee: 0, notices: [notice(boss, 'cipher-bypassed', 'execute', 'pair detected: cipher shield bypassed', { fired: false })] };
    }
    return {
      effects: [xMult(CIPHER_DAMAGE_MULTIPLIER, `CIPHER ×${CIPHER_DAMAGE_MULTIPLIER}`)], fee: 0,
      notices: [notice(boss, 'cipher', 'execute', 'no pair: cipher shield absorbs 90%')],
    };
  }
  if (boss === 'ransomware') {
    if (run.scrap >= RANSOM_COST) {
      return { effects: [], fee: RANSOM_COST, notices: [notice(boss, 'ransom', 'execute', `ransomware took ${RANSOM_COST} data scrap`, { amount: RANSOM_COST })] };
    }
    return {
      effects: [xMult(RANSOM_UNPAID_MULTIPLIER, `UNPAID ×${RANSOM_UNPAID_MULTIPLIER}`)], fee: 0,
      notices: [notice(boss, 'ransom-unpaid', 'execute', 'nothing left to extort: the vault hardens')],
    };
  }
  return { effects: [], fee: 0, notices: [] };
}

/** The hit has landed: PROXY WRAITH rebuilds, if it is still standing. */
export function afterHit(run: RunState): Notice[] {
  const enemy = run.enemy;
  if (enemy.boss !== 'wraith' || enemy.hp <= 0) return [];
  const healed = Math.min(Math.ceil(enemy.max * WRAITH_REGEN), enemy.max - enemy.hp);
  if (healed <= 0) return [];
  enemy.hp += healed;
  return [notice('wraith', 'regen', 'execute', `proxy wraith rebuilt ${healed} firewall`, { amount: healed })];
}

/** A killing blow: REVENANT refuses the first one. Returns the notice if it did. */
export function survivesBreach(run: RunState, at: Notice['at']): Notice | null {
  const enemy = run.enemy;
  if (enemy.hp > 0 || enemy.boss !== 'revenant' || enemy.restored) return null;
  enemy.restored = true;
  enemy.hp = Math.max(1, Math.round(enemy.max * REVENANT_RESTORE));
  return notice('revenant', 'restore', at, 'revenant rolled back to a restore point', { amount: enemy.hp });
}
