/**
 * The execute pipeline, as pure computation.
 *
 * Same order as v1 (src/game/execute.js), but instead of animating as it goes
 * it records every step as a ScoreEvent. Presentation replays the events.
 *
 *   1. each die scores Bits, plus whatever its type adds (refused dice skip)
 *   2. perDie artifacts fire alongside each die
 *   2b. a die that scores twice (CHRONO) goes round again
 *   3. RECURSIVE LOOP retriggers the best die
 *   3b. the best dice pattern pays +Mult (v0.3.1 rules; engine/patterns.ts)
 *   4. every artifact pays out in full, one slot at a time, left to right
 *   5. late ×Mult from dice (AMP, QUBIT, NOVA, DAEMON)
 *   6. OVERDRIVE / SUDO, then the boss's payout rule (cipher, ransom)
 *   7. Bits ceiling, then Bits × Mult
 */
import { ARTIFACTS, EDITIONS, type ScoreContext } from './artifacts';
import { refusalsFor, bossPayout } from './bosses';
import { applyScoringValues, contributes, DICE, paysBits } from './dice';
import { bestPattern } from './patterns';
import { bits, mult, xMult, type Die, type Effect, type ExecuteResult, type RunState, type ScoreEvent, type Source } from './types';

interface Tally {
  bits: number;
  mult: number;
  events: ScoreEvent[];
}

function apply(t: Tally, effect: Effect, source: Source): void {
  if (effect.type === 'bits') t.bits += effect.value;
  else if (effect.type === 'mult') t.mult += effect.value;
  else t.mult *= effect.value;
  t.events.push({ t: 'effect', effect, source, bits: t.bits, mult: t.mult });
}

/** ×Mult readout for labels: at most two decimals. */
const fmtX = (n: number) => String(Math.round(n * 100) / 100);

/**
 * Compute what an execute deals with the dice in `order` (die ids, payout
 * order: presentation passes them left to right as they lie on the table).
 * Does not mutate the run beyond resolving scoring values: the RANSOMWARE fee
 * and the notices are reported for Run.execute to commit.
 */
export function computeExecute(run: RunState, order: readonly number[]): ExecuteResult {
  applyScoringValues(run.dice);
  const byId = new Map(run.dice.map(d => [d.id, d]));
  const dice = order.map(id => byId.get(id)).filter((d): d is Die => !!d);
  const refusals = refusalsFor(run);
  const t: Tally = { bits: 0, mult: 1, events: [] };
  const scored: Die[] = [];
  const refused: ExecuteResult['refused'] = [];
  const late: { die: Die; value: number }[] = [];
  const ctx: ScoreContext = { scored, firstExecute: run.firstExecute, run };

  const scoreDie = (die: Die, pass: 'normal' | 'again' | 'loop') => {
    const def = DICE[die.type];
    t.events.push({ t: 'die', dieId: die.id, pass });
    if (paysBits(die)) apply(t, bits(die.scoringValue), { kind: 'die', dieId: die.id });
    for (const e of def.onScore?.(die) ?? []) apply(t, e, { kind: 'die', dieId: die.id });
    const lm = def.lateMultiplier?.(die);
    if (lm) late.push({ die, value: lm });
    if (!contributes(die)) return;
    run.artifacts.forEach((id, slot) => {
      for (const e of ARTIFACTS[id]?.perDie?.(ctx, die) ?? []) apply(t, e, { kind: 'artifact', id, slot });
    });
  };

  for (const die of dice) {
    const reason = refusals.get(die.id);
    if (reason) {
      t.events.push({ t: 'refuse', dieId: die.id, reason });
      refused.push({ dieId: die.id, reason });
      continue;
    }
    scored.push(die);
    scoreDie(die, 'normal');
    // The second pass is not added to `scored`, so it cannot invent a pair.
    if (DICE[die.type].retriggers) scoreDie(die, 'again');
  }

  if (run.artifacts.includes('recursive') && scored.length) {
    const best = scored.reduce((a, b) => (b.scoringValue > a.scoringValue ? b : a));
    scoreDie(best, 'loop');
  }

  // The best pattern among the dice that scored, before the rig: ×Mult artifacts multiply it.
  const pattern = run.patterns
    ? bestPattern(scored.map(d => d.scoringValue), run.patternLevels ?? {}, run.patternsUsed ?? [])
    : null;
  if (pattern) apply(t, mult(pattern.mult, pattern.name), { kind: 'pattern', id: pattern.id });

  run.artifacts.forEach((id, slot) => {
    const a = ARTIFACTS[id];
    if (!a) return;
    const ed = EDITIONS[run.editions[id]];
    const src: Source = { kind: 'artifact', id, slot };
    for (const e of [...(a.bonus?.(ctx) ?? []), ...(ed?.flat?.() ?? []), ...(a.multiplier?.(ctx) ?? []), ...(ed?.late?.() ?? [])]) {
      apply(t, e, src);
    }
  });

  // The dice have the last word on ×Mult, after the rig, however it is arranged.
  for (const { die, value } of late) apply(t, xMult(value), { kind: 'die', dieId: die.id });

  if (run.overdrive > 1) {
    apply(t, xMult(run.overdrive, `${run.overdriveLabel} ×${fmtX(run.overdrive)}`), { kind: 'ability', id: run.overdriveLabel.toLowerCase() });
  }

  const bossId = run.enemy.boss;
  const boss = bossId ? bossPayout(run, scored) : { effects: [], fee: 0, notices: [] };
  for (const e of boss.effects) apply(t, e, { kind: 'boss', boss: bossId ?? undefined });
  if (bossId && boss.fee) t.events.push({ t: 'fee', boss: bossId, amount: boss.fee });

  // Dice the boss refused during the payout, for the dialogue director.
  const notices = [...boss.notices];
  for (const [reason, rule] of [['absorbed', 'absorb'], ['rate-limited', 'rate-limit']] as const) {
    const ids = refused.filter(r => r.reason === reason).map(r => r.dieId);
    if (bossId && ids.length) {
      notices.unshift({ kind: 'rule', boss: bossId, rule, at: 'execute', fired: true, dieIds: ids, detail: `${ids.length} dice ${reason}` });
    }
  }

  // FLOPPY DISK clamps after the climb, so the player watches it get cut.
  const cap = run.artifacts.reduce((low, id) => Math.min(low, ARTIFACTS[id]?.capsBits ?? Infinity), Infinity);
  if (t.bits > cap) {
    t.events.push({ t: 'cap', from: t.bits, to: cap });
    t.bits = cap;
  }

  const total = Math.floor(t.bits * t.mult);
  t.events.push({ t: 'land', bits: t.bits, mult: t.mult, total });
  return { events: t.events, bits: t.bits, mult: t.mult, total, pattern, scored: scored.map(d => d.id), refused, fee: boss.fee, notices };
}
