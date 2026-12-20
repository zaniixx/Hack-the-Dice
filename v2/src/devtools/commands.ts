/**
 * The dev console's language: one line in, one Command out. Pure (no host,
 * no DOM), so every command is unit-tested. The dev menu executes them.
 *
 * Ids are forgiving: the catalog id, the display name with any spacing, or
 * an unambiguous prefix ("quan" → quantum, "pri" → prismatic). Dice indexes
 * are 1-based, left to right on the table, like the 1-9 lock keys.
 */
import { MOODS, type Mood } from '../audio/music-plan';
import { BOSS_VOICES } from '../content/boss-voices';
import type { OfferKind } from '../engine/types';
import {
  DEV_MAX_DICE, OFFER_KINDS, ROLL_PRESETS, STORAGE_KEYS, resolveAbility, resolveArtifact, resolveBoss, resolveDie, resolveEdition,
  resolveThreat, type RollPreset,
} from './actions';

export type Command =
  | { t: 'help'; topic?: string }
  | { t: 'scrap'; mode: 'set' | 'add'; n: number }
  | { t: 'hp'; to: 'one' | { fraction: number } | { hp: number } }
  | { t: 'artifact'; op: 'give' | 'take'; id: string; edition: string | null }
  | { t: 'ability'; op: 'give' | 'take'; id: string }
  | { t: 'die-add'; type: string; count: number }
  | { t: 'die-rm'; index: number }
  | { t: 'die-set'; index: number; value: number }
  | { t: 'roll'; values: number[] | null; preset: RollPreset | null }
  | { t: 'boss'; id: string }
  | { t: 'goto'; server: number | null; node: number | null }
  | { t: 'new-run'; threat: string | null; seed: string | null }
  | { t: 'flow'; what: 'breach' | 'trace' | 'market' | 'refill' | 'title' | 'charges' | 'lock' | 'unlock' | 'throw' | 'export' | 'import' | 'free' | 'regen' | 'stop' | 'copy-seed' }
  | { t: 'god'; on: boolean | null }
  | { t: 'time'; scale: number }
  | { t: 'offer'; kind: OfferKind; id: string; edition: string | null }
  | { t: 'mood'; mood: Mood; variant: string }
  | { t: 'sting'; kind: 'breach' | 'traced' | 'bossIntro' }
  | { t: 'sfx'; name: string }
  | { t: 'beat'; beat: string }
  | { t: 'ghost'; key: string }
  | { t: 'face'; expr: string }
  | { t: 'clear'; key: string | 'all' };

export type Parsed = { ok: true; cmd: Command } | { ok: false; error: string };

/** One line per command, for `help` and the LOG tab. */
export const HELP: readonly string[] = [
  'SCRAP 999 · SCRAP +50 · HP 1 · HP 50% · HP MAX · HP 1200',
  'GIVE ARTIFACT QUANTUM PRISMATIC · TAKE ARTIFACT BOTNET',
  'GIVE ABILITY SUDO · TAKE ABILITY SUDO · CHARGES',
  'DIE ADD D20 [N] · DIE RM 3 · DIE SET 2 6 · LOCK · UNLOCK · THROW',
  'ROLL 6 6 6 6 6 · ROLL MAX|SIX|ONE|STRAIGHT|PAIRS|KIND',
  'BOSS LAZARUS · GOTO 3 5 · SEED ABC123 · RUN BLACK-HAT [SEED]',
  'BREACH · TRACE · MARKET · REFILL · GOD [ON|OFF] · TITLE',
  'OFFER ARTIFACT BOTNET [ED] · FREE · REGEN · TIME 0.25',
  'MOOD BOSS WRAITH · STING BREACH · SFX GLITCH · STOP',
  'BEAT HALF · GHOST BREACH · FACE ANGRY',
  'EXPORT · IMPORT · COPY · CLEAR RUN|BOSSES|...|ALL',
];

const ok = (cmd: Command): Parsed => ({ ok: true, cmd });
const err = (error: string): Parsed => ({ ok: false, error });

const int = (s: string | undefined): number | null => (s !== undefined && /^[+-]?\d+$/.test(s) ? Number(s) : null);
const num = (s: string | undefined): number | null => (s !== undefined && s !== '' && isFinite(Number(s)) ? Number(s) : null);

export interface ParseOptions {
  /** Extra boss aliases: lowercase word → boss id (merged over the persona names). */
  bossAliases?: Record<string, string>;
}

/**
 * Boss tokens also accept the persona's names: LAZARUS for REVENANT, LENNY
 * for RANSOMWARE VAULT, MOTHER for SANDBOX...
 */
export const PERSONA_ALIASES: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  const skip = new Set(['the', 'dr', 'ms', 'phd', 'big', 'good', 'exe']);
  for (const v of Object.values(BOSS_VOICES)) {
    const words = v.persona.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1 && !skip.has(w));
    for (const w of words) out[w] ??= v.id;
    out[v.persona.toLowerCase().replace(/[^a-z0-9]/g, '')] = v.id;
  }
  return out;
})();

function bossOf(token: string, o: ParseOptions): string | null {
  const t = token.toLowerCase();
  return resolveBoss(token) ?? o.bossAliases?.[t] ?? PERSONA_ALIASES[t] ?? PERSONA_ALIASES[t.replace(/[^a-z0-9]/g, '')] ?? null;
}

function hpOf(token: string | undefined): Command | null {
  if (!token) return null;
  const t = token.toLowerCase();
  if (t === 'max' || t === 'full') return { t: 'hp', to: { fraction: 1 } };
  if (t === 'half') return { t: 'hp', to: { fraction: 0.5 } };
  if (t === '1' || t === 'one' || t === 'lethal') return { t: 'hp', to: 'one' };
  const pct = /^(\d+(?:\.\d+)?)%$/.exec(t);
  if (pct) return { t: 'hp', to: { fraction: Math.min(1, Number(pct[1]) / 100) } };
  const n = int(t);
  return n !== null && n > 0 ? { t: 'hp', to: { hp: n } } : null;
}

function artifactCmd(op: 'give' | 'take', args: string[]): Parsed {
  if (!args[0]) return err(`${op.toUpperCase()} ARTIFACT WHAT?`);
  const id = resolveArtifact(args[0]);
  if (!id) return err(`NO ARTIFACT "${args[0]}"`);
  let edition: string | null = null;
  if (args[1] && op === 'give') {
    if (/^(none|plain|-)$/i.test(args[1])) edition = null;
    else {
      edition = resolveEdition(args[1]);
      if (!edition) return err(`NO EDITION "${args[1]}"`);
    }
  }
  return ok({ t: 'artifact', op, id, edition });
}

function abilityCmd(op: 'give' | 'take', args: string[]): Parsed {
  if (!args[0]) return err(`${op.toUpperCase()} ABILITY WHAT?`);
  const id = resolveAbility(args.join(''));
  return id ? ok({ t: 'ability', op, id }) : err(`NO ABILITY "${args.join(' ')}"`);
}

function giveOrTake(op: 'give' | 'take', args: string[]): Parsed {
  const [what, ...rest] = args;
  const w = (what ?? '').toLowerCase();
  if (w === 'artifact' || w === 'art' || w === 'a') return artifactCmd(op, rest);
  if (w === 'ability' || w === 'ab' || w === 'skill') return abilityCmd(op, rest);
  if (w === 'die' || w === 'dice' || w === 'd') {
    if (op === 'take') return err('USE DIE RM <N>');
    return dieAdd(rest);
  }
  if (w === 'scrap' && op === 'give') { const n = int(rest[0]); return n === null ? err('GIVE SCRAP <N>') : ok({ t: 'scrap', mode: 'add', n }); }
  // "give quantum": guess the catalog.
  if (what) {
    if (resolveArtifact(what)) return artifactCmd(op, args);
    if (resolveAbility(what)) return abilityCmd(op, args);
    if (op === 'give' && resolveDie(what)) return dieAdd(args);
  }
  return err(`${op.toUpperCase()} WHAT? (ARTIFACT, ABILITY, DIE)`);
}

function dieAdd(args: string[]): Parsed {
  if (!args[0]) return err('DIE ADD <TYPE>');
  const type = resolveDie(args[0]);
  if (!type) return err(`NO DIE "${args[0]}"`);
  const count = args[1] === undefined ? 1 : int(args[1]);
  if (count === null || count < 1 || count > DEV_MAX_DICE) return err(`COUNT 1-${DEV_MAX_DICE}`);
  return ok({ t: 'die-add', type, count });
}

function dieCmd(args: string[]): Parsed {
  const [sub, ...rest] = args;
  const s = (sub ?? '').toLowerCase();
  if (s === 'add' || s === '+') return dieAdd(rest);
  if (s === 'rm' || s === 'remove' || s === 'del' || s === '-') {
    const i = int(rest[0]);
    return i !== null && i >= 1 ? ok({ t: 'die-rm', index: i }) : err('DIE RM <N> (1 = LEFTMOST)');
  }
  if (s === 'set' || s === '=') {
    const i = int(rest[0]);
    const v = int(rest[1]);
    return i !== null && v !== null && i >= 1 ? ok({ t: 'die-set', index: i, value: v }) : err('DIE SET <N> <VALUE>');
  }
  // "die d20" adds one.
  if (sub && resolveDie(sub)) return dieAdd(args);
  return err('DIE ADD|RM|SET ...');
}

/** Split a line into tokens; "quoted words" stay together. */
export function tokenize(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1] ?? m[2]);
  return out;
}

export function parseCommand(line: string, o: ParseOptions = {}): Parsed {
  const tokens = tokenize(line.trim().replace(/^\//, ''));
  if (!tokens.length) return err('EMPTY');
  const [head, ...args] = tokens;
  const h = head.toLowerCase();
  const a0 = args[0]?.toLowerCase();
  switch (h) {
    case 'help': case '?': case 'h':
      return ok({ t: 'help', topic: a0 });
    case 'scrap': case 'money': case '$': {
      const raw = args[0];
      const n = int(raw);
      if (n === null) return err('SCRAP <N> OR SCRAP +N');
      return ok({ t: 'scrap', mode: /^[+-]/.test(raw!) ? 'add' : 'set', n });
    }
    case 'hp': case 'firewall': case 'fw': {
      const c = hpOf(args[0]);
      return c ? ok(c) : err('HP 1 | HP 50% | HP MAX | HP <N>');
    }
    case 'give': case 'add': return giveOrTake('give', args);
    case 'take': case 'remove': case 'rm': return giveOrTake('take', args);
    case 'artifact': case 'art':
      if (a0 === 'rm' || a0 === 'remove' || a0 === 'take') return artifactCmd('take', args.slice(1));
      return artifactCmd('give', a0 === 'add' || a0 === 'give' ? args.slice(1) : args);
    case 'ability': case 'ab':
      if (a0 === 'rm' || a0 === 'remove' || a0 === 'take') return abilityCmd('take', args.slice(1));
      return abilityCmd('give', a0 === 'add' || a0 === 'give' ? args.slice(1) : args);
    case 'die': case 'dice': return dieCmd(args);
    case 'roll': case 'script': case 'next': {
      if (!args.length) return err('ROLL <V V V...> OR ROLL <PRESET>');
      const preset = ROLL_PRESETS.find(p => p === a0) ?? null;
      if (preset) return ok({ t: 'roll', values: null, preset });
      const values = args.flatMap(x => x.split(',')).filter(Boolean).map(x => int(x));
      if (!values.length || values.some(v => v === null || v < 1)) return err(`ROLL VALUES ARE NUMBERS ≥ 1, OR ${ROLL_PRESETS.join('|').toUpperCase()}`);
      return ok({ t: 'roll', values: values as number[], preset: null });
    }
    case 'boss': case 'fight': {
      if (!args[0]) return err('BOSS <ID>');
      const id = bossOf(args[0], o) ?? (args.length > 1 ? bossOf(args.join(' '), o) : null);
      return id ? ok({ t: 'boss', id }) : err(`NO BOSS "${args.join(' ')}"`);
    }
    case 'goto': case 'jump': case 'go': {
      const server = int(args[0]);
      const node = int(args[1]);
      if (server === null || server < 1) return err('GOTO <SERVER> [NODE]');
      if (args[1] !== undefined && (node === null || node < 1 || node > 5)) return err('NODE IS 1-5');
      return ok({ t: 'goto', server, node });
    }
    case 'server': { const n = int(args[0]); return n !== null && n >= 1 ? ok({ t: 'goto', server: n, node: null }) : err('SERVER <N>'); }
    case 'node': { const n = int(args[0]); return n !== null && n >= 1 && n <= 5 ? ok({ t: 'goto', server: null, node: n }) : err('NODE 1-5'); }
    case 'seed':
      if (!args[0]) return ok({ t: 'flow', what: 'copy-seed' });
      return ok({ t: 'new-run', threat: null, seed: args[0].toUpperCase() });
    case 'run': case 'new': case 'restart': {
      let threat: string | null = null;
      let seed: string | null = null;
      for (const x of args) {
        const th = resolveThreat(x);
        if (th && !threat) threat = th; else seed = x.toUpperCase();
      }
      return ok({ t: 'new-run', threat, seed });
    }
    case 'breach': case 'win': return ok({ t: 'flow', what: 'breach' });
    case 'trace': case 'lose': return ok({ t: 'flow', what: 'trace' });
    case 'market': case 'shop': return ok({ t: 'flow', what: 'market' });
    case 'refill': return ok({ t: 'flow', what: 'refill' });
    case 'charges': return ok({ t: 'flow', what: 'charges' });
    case 'title': case 'quit': return ok({ t: 'flow', what: 'title' });
    case 'lock': return ok({ t: 'flow', what: 'lock' });
    case 'unlock': return ok({ t: 'flow', what: 'unlock' });
    case 'throw': case 'rethrow': return ok({ t: 'flow', what: 'throw' });
    case 'export': case 'save': return ok({ t: 'flow', what: 'export' });
    case 'import': case 'load': return ok({ t: 'flow', what: 'import' });
    case 'free': return ok({ t: 'flow', what: 'free' });
    case 'regen': case 'reroll-offers': return ok({ t: 'flow', what: 'regen' });
    case 'stop': return ok({ t: 'flow', what: 'stop' });
    case 'copy': return ok({ t: 'flow', what: 'copy-seed' });
    case 'god': {
      if (!a0) return ok({ t: 'god', on: null });
      if (a0 === 'on' || a0 === '1') return ok({ t: 'god', on: true });
      if (a0 === 'off' || a0 === '0') return ok({ t: 'god', on: false });
      return err('GOD [ON|OFF]');
    }
    case 'time': case 'speed': case 'ts': {
      const n = num(args[0]);
      return n !== null && n > 0 && n <= 16 ? ok({ t: 'time', scale: n }) : err('TIME <0.1-16>');
    }
    case 'offer': {
      const kind = OFFER_KINDS.find(k => k === a0 || (a0 === 'art' && k === 'artifact') || (a0 === 'dice' && k === 'die') || (a0 === 'ab' && k === 'ability'));
      if (!kind) return err('OFFER ARTIFACT|DIE|ABILITY <ID> [EDITION]');
      const id = kind === 'artifact' ? resolveArtifact(args[1] ?? '') : kind === 'die' ? resolveDie(args[1] ?? '') : resolveAbility(args[1] ?? '');
      if (!id) return err(`NO ${kind.toUpperCase()} "${args[1] ?? ''}"`);
      const edition = kind === 'artifact' && args[2] ? resolveEdition(args[2]) : null;
      if (kind === 'artifact' && args[2] && !edition) return err(`NO EDITION "${args[2]}"`);
      return ok({ t: 'offer', kind, id, edition });
    }
    case 'mood': case 'music': {
      const mood = MOODS.find(m => m.toLowerCase() === a0);
      if (!mood) return err(`MOOD ${MOODS.join('|').toUpperCase()}`);
      let variant = '';
      if (mood === 'boss' && args[1]) {
        const b = bossOf(args[1], o) ?? (args.length > 2 ? bossOf(args.slice(1).join(' '), o) : null);
        if (!b) return err(`NO BOSS "${args.slice(1).join(' ')}"`);
        variant = b;
      }
      return ok({ t: 'mood', mood, variant });
    }
    case 'sting': case 'stinger': {
      const kind = (['breach', 'traced', 'bossIntro'] as const).find(k => k.toLowerCase() === a0 || (a0 === 'boss' && k === 'bossIntro') || (a0 === 'trace' && k === 'traced'));
      return kind ? ok({ t: 'sting', kind }) : err('STING BREACH|TRACED|BOSSINTRO');
    }
    case 'sfx': case 'sound': return args[0] ? ok({ t: 'sfx', name: args[0] }) : err('SFX <NAME>');
    case 'beat': case 'say': return args[0] ? ok({ t: 'beat', beat: args[0] }) : err('BEAT <NAME>');
    case 'ghost': return args[0] ? ok({ t: 'ghost', key: args[0] }) : err('GHOST <KEY>');
    case 'face': case 'expr': return args[0] ? ok({ t: 'face', expr: args[0].toLowerCase() }) : err('FACE NEUTRAL|SMUG|ANGRY|HURT|DYING');
    case 'clear': {
      if (!a0) return err('CLEAR RUN|BOOTCAMP|BOSSES|SETTINGS|AUDIO|ALL');
      if (a0 === 'all') return ok({ t: 'clear', key: 'all' });
      const key = STORAGE_KEYS.find(k => k === a0 || k.endsWith(`.${a0}`));
      return key ? ok({ t: 'clear', key }) : err(`NO KEY "${args[0]}"`);
    }
    default: {
      // Bare catalog ids are a shortcut for give: "quantum", "d20", "sudo".
      if (resolveArtifact(head)) return artifactCmd('give', tokens);
      if (resolveAbility(head)) return abilityCmd('give', tokens);
      if (resolveDie(head)) return dieAdd(tokens);
      return err(`UNKNOWN "${head.toUpperCase()}" (TRY HELP)`);
    }
  }
}
