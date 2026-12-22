/**
 * The dialogue director: decides who says what, when, and how it looks.
 *
 * The app reports what happens on the board through `observe(event)` (a node
 * loads, dice settle, a die is locked, an execute lands, a boss rule fires).
 * The director turns that into two things:
 *
 * 1. **The shell session.** Every action is logged in the terminal as the
 *    command a hacker would type and the output it would get (shell.ts).
 * 2. **The boss.** Depending on its temperament it comments on your board
 *    (aware), reacts to damage and its own rule (reactive), or carries on a
 *    story across turns (storyteller), which damage interrupts and it picks
 *    back up. One line per ~4 s at most, never the same line twice in a
 *    fight, higher-priority beats can queue for a moment. Each line pulls an
 *    expression on the machine's face and is voiced: the ElevenLabs clip if
 *    there is one (the typing is paced to it), synth blips if not.
 *
 * Intro and outro are short **scenes**: they block input, enlarge the
 * terminal, show the name and rule cards and the face, play the lines one at
 * a time (Space/click advances, Escape skips) and offer replies. Everything
 * else never blocks.
 */
import { BOSS_VOICES, type Beat, type BossVoice, type Reply, type ReplyMoment } from '../../content/boss-voices';
import { CORP_VOICES, pickCorpLine, type CorpEvent } from '../../content/corp-voices';
import { GHOST, type GhostKey } from '../../content/ghost';
import { playVoiceLine, speakBlip, stopVoice, type BlipVoice } from '../../audio/voice';
import { ARTIFACTS } from '../../engine/artifacts';
import { DICE } from '../../engine/dice';
import { FaceActor, SCREEN_H, SCREEN_W, drawMachineFace, faceAccent, faceCanvas, type Expression } from '../../render/portraits/faces';
import { PAL, mix } from '../../render/palette';
import { drawText, measure, wrap } from '../pixel-font';
import { fmt, panel, type Rect } from '../kit';
import { Terminal, TERM_COLORS } from './terminal';
import { termText } from './term-font';
import { bossMemory } from './memory';
import * as shell from './shell';

// ---- Board events -----------------------------------------------------------

/** A die as the director needs to see it. `dice` lists are left to right (payout order). */
export interface DieView { id: number; type: string; value: number; locked: boolean }

/** A boss rule visibly firing (the engine's Notice, or its shape). */
export interface RuleNotice { rule: string; fired: boolean; dieIds?: number[]; amount?: number }

export type BoardEvent =
  /** A node loaded. Sets the boss (or none) and runs recon. */
  | { kind: 'node'; name: string; corp: string; server: number; node: number; boss: string | null }
  /** The player threw (ROLL). */
  | { kind: 'roll'; count: number }
  /** The player rerolled these dice; how many rerolls used / left this execute. */
  | { kind: 'reroll'; dieIds: number[]; rerollsUsed: number; rerollsLeft: number }
  /** Dice came to rest. `first`: the first throw on this node. Pass the boss notices drained after the roll. */
  | { kind: 'settle'; dice: DieView[]; first: boolean; notices?: readonly RuleNotice[] }
  | { kind: 'lock'; die: DieView; locked: boolean }
  /** The live preview changed (call after settle and after locks). */
  | { kind: 'preview'; total: number; hp: number; max: number }
  /** EXECUTE pressed: the payload. */
  | { kind: 'execute'; bits: number; mult: number; rerollsUsed: number }
  /** The hit landed. `moments` are the engine's (weak, big, half, critical, lastExecute, restored...). */
  | { kind: 'hit'; damage: number; hp: number; max: number; moments: readonly string[]; executesLeft: number }
  /** A boss rule fired outside a settle (execute fees, regen, sandbox at node start, restore). */
  | { kind: 'notice'; notice: RuleNotice }
  | { kind: 'ability'; id: string; refused?: boolean }
  /** The artifact row was reordered (ids left to right). */
  | { kind: 'artifacts'; order: string[] }
  | { kind: 'breach'; reward: number }
  | { kind: 'traced' }
  /** No input for a while. */
  | { kind: 'idle' };

// ---- Tuning -----------------------------------------------------------------

const COOLDOWN = 4;
/** A queued beat waits at most this long for a gap. */
const QUEUE_LIFE = 3;

type Said = Beat | 'story';

const PRIORITY: Record<Said, number> = {
  idle: 0, story: 0, resume: 0,
  firstRoll: 1, rerollSpam: 1, tinyPreview: 1, lockHigh: 1, lockLow: 1, specialDie: 1, executeNoReroll: 1, rerollMany: 1,
  weak: 2, abilityUsed: 2, badArtifactOrder: 2, bigPreview: 2, lastExecute: 2,
  big: 3, half: 3, rule: 3, ruleUnpaid: 3,
  critical: 4, restored: 5,
  intro: 6, rematch: 6, grudge: 6, defeat: 6, victory: 6,
};

/** The face a beat pulls. */
const EXPR: Record<Said, Expression> = {
  intro: 'smug', rematch: 'smug', grudge: 'angry', firstRoll: 'smug', rule: 'smug', ruleUnpaid: 'smug', weak: 'smug', big: 'hurt',
  half: 'angry', critical: 'hurt', lastExecute: 'smug', rerollSpam: 'smug', idle: 'neutral', restored: 'angry',
  defeat: 'dying', victory: 'smug', lockHigh: 'neutral', lockLow: 'smug', executeNoReroll: 'smug', rerollMany: 'smug',
  abilityUsed: 'angry', badArtifactOrder: 'smug', bigPreview: 'hurt', tinyPreview: 'smug', specialDie: 'neutral',
  resume: 'neutral', story: 'neutral',
};

/** Beats that break into a story (it will be resumed). */
const INTERRUPTS = new Set<Said>(['big', 'half', 'critical', 'rule', 'ruleUnpaid', 'restored', 'weak']);
/** Board-reading beats said at most once per fight. */
const ONCE = new Set<Said>(['specialDie', 'badArtifactOrder', 'executeNoReroll']);
const SPECIAL_DICE = new Set(['mirror', 'chrono', 'coin', 'lego']);

/** Terminal handle, colour, and synth-blip voice fallback for each corporation. */
interface CorpChannel { handle: string; color: string; voice: BlipVoice }

const CORP_CHANNELS: Record<string, CorpChannel> = {
  omnidyne: { handle: '[omnidyne]', color: '#47a8ff', voice: { wave: 'sine', pitch: 380, jitter: 0.03, rate: 16 } },
  kairos:   { handle: '[kairos]',   color: '#3be88c', voice: { wave: 'triangle', pitch: 440, jitter: 0.04, rate: 19 } },
  helix:    { handle: '[helix]',    color: '#ffb63d', voice: { wave: 'sawtooth', pitch: 240, jitter: 0.04, rate: 17 } },
  zentra:   { handle: '[zentra]',   color: '#ff4d5e', voice: { wave: 'square', pitch: 210, jitter: 0.06, rate: 22 } },
  nullsec:  { handle: '[nullsec]',  color: '#2ee6d6', voice: { wave: 'triangle', pitch: 185, jitter: 0.08, rate: 13 } },
  archon:   { handle: '[archon]',   color: '#a46eff', voice: { wave: 'sine', pitch: 510, jitter: 0.02, rate: 24 } },
};

type Vars = Partial<Record<'high' | 'low' | 'die' | 'total' | 'n', string | number>>;

function fill(text: string, vars: Vars): string | null {
  let ok = true;
  const out = text.replace(/\{(\w+)\}/g, (_m, k: string) => {
    const v = vars[k as keyof Vars];
    if (v === undefined) { ok = false; return ''; }
    return String(v);
  });
  return ok ? out : null;
}

/** +Mult artifacts should sit left of ×Mult ones (they resolve left to right). */
export function artifactOrderIsBad(order: readonly string[]): boolean {
  const kind = (id: string) => {
    const d = ARTIFACTS[id]?.desc ?? '';
    if (/^x[\d.]/i.test(d)) return 'x';
    if (/^\+[\d.]+x? Mult/i.test(d)) return '+';
    return '';
  };
  let seenX = false;
  for (const id of order) {
    const k = kind(id);
    if (k === 'x') seenX = true;
    else if (k === '+' && seenX) return true;
  }
  return false;
}

// ---- Scenes -------------------------------------------------------------------

type SceneKind = 'intro' | 'defeat' | 'victory';

interface Scene {
  kind: SceneKind;
  t: number;
  skipping: boolean;
  showFace: boolean;
  /** Resolves the current "press to continue" wait. */
  advance: (() => void) | null;
  autoLeft: number;
  /** Resolves the current reply choice (null: said nothing). */
  pick: ((r: Reply | null) => void) | null;
  /** Fading out; input no longer blocked. */
  closing: number;
}

export interface DialogueLayout {
  /** Where the docked terminal sits during play (game pixels). */
  terminal?: Rect;
}

/**
 * The terminal's default dock: left edge, under the HUD face monitor
 * (x 8, y 46, 104 × 89) and above the ability chips (which start ~74 px
 * from the bottom).
 */
export function defaultTerminalRect(_vw: number, vh: number): Rect {
  const y = 140;
  return { x: 8, y, w: 190, h: Math.max(48, vh - y - 80) };
}

// ---- The director ---------------------------------------------------------------

export class Dialogue {
  readonly terminal = new Terminal();
  /** The face the boss wears. Bind the HUD monitor's (or the machine's) actor with bindFace. */
  face = new FaceActor();
  private faceExternal = false;
  boss: BossVoice | null = null;
  /** Dev: ignore temperament odds (every aware/reactive/story chance succeeds). */
  debugAlways = false;
  private nodeInfo: shell.NodeInfo | null = null;
  private clock = 0;
  private lastSpoke = -99;
  private lastBlip = 0;
  private used = new Set<string>();
  private once = new Set<Said>();
  private lastRule = '';
  private ruleFires = 0;
  private unpaidSaid = false;
  private restoredSaid = false;
  private pending: { beat: Said; vars: Vars; until: number }[] = [];
  private connected = false;
  private ghostConnected = false;
  private ghostUsed = new Set<string>();
  private corpLast = new Map<string, string>();
  private speaker: 'boss' | 'ghost' | 'corp' | null = null;
  private dice: DieView[] = [];
  private previewSaid = false;
  private replyExpires = 0;
  private story = { arc: -1, pos: 0, interrupted: false, rest: 0, told: new Set<number>() };
  private scene: Scene | null = null;
  private sceneFaceBuf: HTMLCanvasElement | null = null;
  private time = 0;

  // ---- Setup -----------------------------------------------------------------

  /**
   * Drive someone else's FaceActor (the HUD monitor's, or the 3D machine's
   * screen). With `external`, the owner keeps calling its update().
   */
  bindFace(actor: FaceActor, external = true): void {
    this.face = actor;
    this.faceExternal = external;
  }

  /** Who guards this node (null for an ordinary node). Resets the fight's memory of what was said. */
  setBoss(id: string | null): void {
    this.boss = id ? BOSS_VOICES[id] ?? null : null;
    this.used.clear();
    this.once.clear();
    this.pending = [];
    this.connected = false;
    this.lastRule = '';
    this.ruleFires = 0;
    this.unpaidSaid = false;
    this.restoredSaid = false;
    this.previewSaid = false;
    this.story = { arc: -1, pos: 0, interrupted: false, rest: 0, told: new Set() };
    this.terminal.hijack = null;
    this.terminal.clearOptions();
    this.face.reset('smug');
  }

  /** True while a boss line is being spoken (drive the face's mouth). */
  get talking(): boolean { return this.terminal.speaking && this.speaker === 'boss'; }
  /** True during intro/outro scenes: route all input here. */
  /** An intro or outro scene is on screen (including its fade-out). */
  get inScene(): boolean { return !!this.scene; }

  get blocking(): boolean { return !!this.scene && this.scene.closing <= 0; }

  // ---- Speaking --------------------------------------------------------------

  private accent(): string { return this.boss ? faceAccent(this.boss.id) : PAL.red; }

  /** Print the boss's takeover banner the first time it speaks this fight. */
  private connect(): void {
    const v = this.boss;
    if (!v || this.connected) return;
    this.connected = true;
    this.terminal.note(v.channel.header, this.accent());
    this.terminal.hijack = { handle: v.channel.handle, color: this.accent() };
  }

  /** Voice a line: the clip if one exists (returns its length), else blips as it types. */
  private voice(speakerId: string, text: string): number | null {
    try {
      const clip = playVoiceLine(speakerId, text);
      return clip ? clip.duration : null;
    } catch {
      return null;
    }
  }

  private blip(voice: BlipVoice, ch: string, clip: boolean): void {
    if (clip || !/[a-z0-9]/i.test(ch)) return;
    if (this.clock - this.lastBlip < 1 / voice.rate) return;
    this.lastBlip = this.clock;
    try { speakBlip(voice); } catch { /* audio not unlocked */ }
  }

  /** The boss says a line now (no cooldown check). */
  private speak(text: string, expr: Expression, o: { onDone?: () => void; hold?: number } = {}): void {
    const v = this.boss;
    if (!v) { o.onDone?.(); return; }
    this.connect();
    const accent = this.accent();
    let clip = false;
    this.lastSpoke = this.clock;
    this.terminal.say(v.channel.prefix, accent, text, mix(accent, PAL.bone, 0.6), {
      hold: o.hold ?? 0.6,
      onStart: () => {
        this.speaker = 'boss';
        this.lastSpoke = this.clock;
        const d = this.voice(v.id, text);
        clip = d !== null;
        this.face.show(expr, (d ?? text.length / 38) + 1.6);
        return d;
      },
      onChar: ch => this.blip(v.voice, ch, clip),
      onDone: o.onDone,
    });
  }

  /** Pick an unused line for a beat (with its variables filled), or null. */
  private line(beat: Said, vars: Vars): string | null {
    const v = this.boss;
    if (!v || beat === 'story') return null;
    let pool = v.lines[beat] ?? [];
    if (!pool.length && beat === 'ruleUnpaid') pool = v.lines.rule ?? [];
    if (!pool.length && beat === 'rule') pool = v.lines.restored ?? [];
    if (!pool.length && beat === 'restored') pool = v.lines.rule ?? [];
    const filled = pool.map(l => fill(l, vars)).filter((l): l is string => !!l);
    let fresh = filled.filter(l => !this.used.has(l));
    // Rules fire often: let their lines come round again, just not back to back.
    if (!fresh.length && (beat === 'rule' || beat === 'ruleUnpaid' || beat === 'restored')) fresh = filled.filter(l => l !== this.lastRule);
    if (!fresh.length) return null;
    const text = fresh[Math.floor(Math.random() * fresh.length)];
    this.used.add(text);
    if (beat === 'rule' || beat === 'ruleUnpaid' || beat === 'restored') this.lastRule = text;
    return text;
  }

  /**
   * Ask the boss to say something for a beat. Respects the cooldown and
   * priority unless forced; high-priority beats that lose the race wait a
   * moment in a short queue. Returns true if a line was spoken.
   */
  beat(beat: Beat, opts: { force?: boolean; vars?: Vars; expr?: Expression } = {}): boolean {
    if (!this.boss || (this.scene && this.scene.closing <= 0)) return false;
    return this.tryBeat(beat, opts.vars ?? {}, !!opts.force, opts.expr);
  }

  private tryBeat(beat: Said, vars: Vars, force: boolean, expr?: Expression): boolean {
    const pri = PRIORITY[beat];
    if (ONCE.has(beat) && this.once.has(beat)) return false;
    const cooling = this.clock - this.lastSpoke < COOLDOWN;
    const busy = this.terminal.speaking;
    if (!force && (busy || (cooling && pri < 4))) {
      if (pri >= 2 && !this.pending.some(p => p.beat === beat)) this.pending.push({ beat, vars, until: this.clock + QUEUE_LIFE });
      return false;
    }
    const text = this.line(beat, vars);
    if (!text) return false;
    if (ONCE.has(beat)) this.once.add(beat);
    const st = this.story;
    if (INTERRUPTS.has(beat) && st.arc >= 0 && st.pos > 0) st.interrupted = true;
    this.speak(text, expr ?? EXPR[beat]);
    if (beat === 'half') this.offerMidFight('half');
    return true;
  }

  /** Board-reading beats only fire as often as the boss pays attention. */
  private aware(beat: Beat, vars: Vars = {}): boolean {
    const v = this.boss;
    if (!v || (!this.debugAlways && Math.random() > v.temperament.aware)) return false;
    return this.tryBeat(beat, vars, false);
  }

  /** Damage beats: reactive bosses always try; the others only sometimes, except the big moments. */
  private react(beat: Beat, vars: Vars = {}): boolean {
    const v = this.boss;
    if (!v) return false;
    const pri = PRIORITY[beat];
    if (pri < 3 && !this.debugAlways && Math.random() > v.temperament.reactive) return false;
    return this.tryBeat(beat, vars, false);
  }

  /** A quiet moment: storytellers carry on with their story. */
  private storyTurn(): boolean {
    const v = this.boss;
    if (!v || !v.stories.length || this.scene) return false;
    if (this.terminal.speaking || this.clock - this.lastSpoke < COOLDOWN) return false;
    if (!this.debugAlways && Math.random() > v.temperament.story) return false;
    const st = this.story;
    if (st.arc < 0) {
      if (st.rest > 0) { st.rest--; return false; }
      const next = v.stories.findIndex((_s, i) => !st.told.has(i));
      if (next < 0) return false;
      st.arc = next;
      st.pos = 0;
      st.interrupted = false;
    }
    const arc = v.stories[st.arc];
    if (st.interrupted) {
      st.interrupted = false;
      const resume = this.line('resume', {});
      if (resume) this.speak(resume, 'neutral', { hold: 0.3 });
    }
    this.speak(arc.lines[st.pos], st.pos === arc.lines.length - 1 ? 'smug' : 'neutral');
    st.pos++;
    if (st.pos >= arc.lines.length) { st.told.add(st.arc); st.arc = -1; st.rest = 2; }
    return true;
  }

  /** Mid-fight replies (non-blocking): offered after the line, gone after a while or the next execute. */
  private offerMidFight(moment: ReplyMoment): void {
    const rs = this.boss?.replies[moment];
    if (!rs?.length) return;
    this.replyExpires = this.clock + 14;
    this.terminal.offer(rs.map(r => ({
      label: r.cmd,
      pick: () => {
        this.terminal.cmd(r.cmd);
        this.speak(r.answer, 'angry');
      },
    })), 'reply? (click):');
  }

  /** GHOST on the secure channel. Step keys play every line in order; others pick one. */
  ghost(key: GhostKey | string): boolean {
    const lines = GHOST.lines[key as GhostKey];
    if (!lines?.length) return false;
    if (!this.ghostConnected) {
      this.ghostConnected = true;
      this.terminal.note(GHOST.channel.header, mix(TERM_COLORS.ghost, PAL.gun4, 0.3));
    }
    const general = !/^(throw|keep|reroll|execute|clock|mult|order|market|boss|graduate)(\.|$)/.test(key) || key.startsWith('boss.');
    let say = lines;
    if (general && lines.length > 1) {
      const fresh = lines.filter(l => !this.ghostUsed.has(l));
      const pool = fresh.length ? fresh : lines;
      say = [pool[Math.floor(Math.random() * pool.length)]];
    }
    for (const text of say) {
      this.ghostUsed.add(text);
      let clip = false;
      this.terminal.say(GHOST.channel.prefix, TERM_COLORS.ghost, text, mix(TERM_COLORS.ghost, PAL.bone, 0.55), {
        hold: 0.4,
        onStart: () => {
          this.speaker = 'ghost';
          const d = this.voice('ghost', text);
          clip = d !== null;
          return d;
        },
        onChar: ch => this.blip(GHOST.voice, ch, clip),
      });
    }
    return true;
  }

  /**
   * Mirror a GHOST line directly into the terminal scrollback without playing
   * audio or raising a duplicate caption (used to mirror Boot Camp's HUD).
   */
  logGhost(text: string): void {
    if (!this.ghostConnected) {
      this.ghostConnected = true;
      this.terminal.note(GHOST.channel.header, mix(TERM_COLORS.ghost, PAL.gun4, 0.3));
    }
    this.terminal.note(`${GHOST.channel.prefix} ${text}`, mix(TERM_COLORS.ghost, PAL.bone, 0.55));
  }

  /**
   * Corporation chatter on the terminal (`greet`, `weak`, `hurt`, `breach`,
   * `owned`, `traced`). Rationed by `pickCorpLine`, avoids back-to-back repeats,
   * plays a pre-rendered clip when available, and falls back to distinct per-corp
   * synth blips.
   */
  corpSay(corpId: string, event: CorpEvent): boolean {
    const id = corpId.toLowerCase();
    const ch = CORP_CHANNELS[id];
    if (!ch || !CORP_VOICES[id]) return false;
    const key = `${id}:${event}`;
    const last = this.corpLast.get(key) ?? null;
    const rng = this.debugAlways ? () => Math.random() * 0.5 : Math.random;
    const text = pickCorpLine(id, event, rng, last);
    if (!text) return false;
    this.corpLast.set(key, text);
    let clip = false;
    this.terminal.say(ch.handle, ch.color, text, mix(ch.color, PAL.bone, 0.55), {
      hold: 0.45,
      onStart: () => {
        this.speaker = 'corp';
        const d = this.voice(id, text);
        clip = d !== null;
        return d;
      },
      onChar: c => this.blip(ch.voice, c, clip),
    });
    return true;
  }

  // ---- Board events -----------------------------------------------------------

  private indexOf(id: number): number {
    const i = this.dice.findIndex(d => d.id === id);
    return i < 0 ? 0 : i;
  }

  private ruleNotice(n: RuleNotice): void {
    const labels = (n.dieIds ?? []).map(id => shell.dieLabel(this.indexOf(id)));
    this.terminal.lines(shell.ruleLine(n.rule, n.fired, labels, n.amount));
    if (!n.fired || !this.boss) return;
    this.ruleFires++;
    if (n.rule === 'restore') { this.face.show('angry', 4); this.face.glitch = 1; this.restoredSaid = this.tryBeat('restored', {}, true); return; }
    const beat: Beat = n.rule === 'ransom-unpaid' && this.boss.lines.ruleUnpaid?.length ? 'ruleUnpaid' : 'rule';
    // First time the rule fires (or first unpaid ransom) the boss always calls it out; after that, now and then.
    if (beat === 'ruleUnpaid' && !this.unpaidSaid) { this.unpaidSaid = this.tryBeat('ruleUnpaid', {}, true); return; }
    if (this.ruleFires === 1) this.tryBeat(beat, {}, true);
    else if (this.debugAlways || Math.random() < 0.45) this.react(beat);
  }

  /** Report something that happened on the board. */
  observe(e: BoardEvent): void {
    const t = this.terminal;
    switch (e.kind) {
      case 'node': {
        this.nodeInfo = { name: e.name, corp: e.corp, server: e.server, node: e.node, boss: e.boss };
        // A new target: whatever was still printing from the last one lands now.
        t.flush();
        t.clearOptions();
        this.setBoss(e.boss);
        this.dice = [];
        t.lines(shell.recon(this.nodeInfo));
        return;
      }
      case 'roll':
        t.lines(shell.rollCmd(e.count));
        this.previewSaid = false;
        return;
      case 'reroll': {
        t.lines(shell.rerollCmd(e.dieIds.map(id => this.indexOf(id))));
        if (e.rerollsLeft === 0) this.react('rerollSpam');
        else if (e.rerollsUsed >= 3) this.aware('rerollMany', { n: e.rerollsUsed });
        return;
      }
      case 'settle': {
        this.dice = [...e.dice];
        t.lines(shell.settled(e.dice));
        let spoke = false;
        for (const n of e.notices ?? []) { const before = this.lastSpoke; this.ruleNotice(n); spoke ||= this.lastSpoke !== before; }
        if (!this.boss) return;
        if (e.first && !spoke) spoke = this.tryBeat('firstRoll', {}, false);
        const odd = e.dice.find(d => SPECIAL_DICE.has(d.type));
        if (!spoke && odd) spoke = this.aware('specialDie', { die: DICE[odd.type]?.name ?? odd.type.toUpperCase() });
        if (!spoke) this.storyTurn();
        return;
      }
      case 'lock': {
        const i = this.dice.findIndex(d => d.id === e.die.id);
        if (i >= 0) this.dice[i] = { ...this.dice[i], locked: e.locked };
        t.lines(shell.lockCmd(i < 0 ? 0 : i, e.locked));
        if (!e.locked) return;
        if (e.die.value >= 5) this.aware('lockHigh', { high: e.die.value });
        else if (e.die.value <= 2) this.aware('lockLow', { low: e.die.value });
        return;
      }
      case 'preview': {
        if (this.previewSaid || !this.boss) return;
        if (e.total >= Math.min(e.hp, e.max * 0.4)) { this.previewSaid = this.aware('bigPreview', { total: fmt(e.total) }); }
        else if (e.total < e.max * 0.05 && e.total > 0) { this.previewSaid = this.aware('tinyPreview', { total: fmt(e.total) }); }
        return;
      }
      case 'execute': {
        if (this.nodeInfo) t.lines(shell.exploitCmd(this.nodeInfo, e.bits, e.mult));
        t.clearOptions();
        if (e.rerollsUsed === 0) this.aware('executeNoReroll');
        return;
      }
      case 'hit': {
        t.lines(shell.hitResult(e.damage, e.hp, e.max));
        if (!this.boss) return;
        this.face.hit(Math.min(1, e.damage / Math.max(1, e.max)));
        const m = new Set(e.moments);
        let spoke = false;
        if (m.has('restored') && !this.restoredSaid) spoke = this.restoredSaid = this.tryBeat('restored', {}, true);
        for (const b of ['critical', 'half', 'big', 'weak'] as const) {
          if (spoke) break;
          if (m.has(b)) spoke = this.react(b);
        }
        if (!spoke && m.has('lastExecute')) spoke = this.react('lastExecute');
        if (!spoke) this.storyTurn();
        this.previewSaid = false;
        return;
      }
      case 'notice':
        this.ruleNotice(e.notice);
        return;
      case 'ability': {
        t.lines(shell.abilityCmd(e.id, !!e.refused));
        if (e.refused && this.boss?.id === 'sandbox') this.tryBeat('abilityUsed', {}, true);
        else this.aware('abilityUsed');
        return;
      }
      case 'artifacts': {
        t.lines(shell.artifactOrder(e.order));
        if (artifactOrderIsBad(e.order)) this.aware('badArtifactOrder');
        return;
      }
      case 'breach':
        t.clearOptions();
        t.lines(shell.breach(e.reward));
        return;
      case 'traced':
        t.clearOptions();
        if (this.nodeInfo) t.lines(shell.traced(this.nodeInfo));
        return;
      case 'idle':
        if (!this.storyTurn()) this.react('idle');
        return;
    }
  }

  /** Log raw lines (anything the app wants in the session). */
  log(cmd: string | null, out: string[] = [], tone: shell.Tone = 'out'): void {
    if (cmd) this.terminal.cmd(cmd);
    for (const o of out) this.terminal.out(o, tone);
  }

  // ---- Scenes ---------------------------------------------------------------------

  private openScene(kind: SceneKind, showFace: boolean): Scene {
    const sc: Scene = { kind, t: 0, skipping: false, showFace, advance: null, autoLeft: 0, pick: null, closing: 0 };
    this.scene = sc;
    this.pending = [];
    this.terminal.sceneMode = true;
    this.terminal.clearOptions();
    return sc;
  }

  private pause(sc: Scene, seconds: number): Promise<void> {
    if (sc.skipping) return Promise.resolve();
    return new Promise(res => { sc.advance = res; sc.autoLeft = seconds; });
  }

  /** A line, then wait for the player (or a generous timeout). */
  private async sceneSay(sc: Scene, text: string, expr: Expression): Promise<void> {
    if (sc.skipping) return;
    await new Promise<void>(res => this.speak(text, expr, { onDone: res, hold: 0.05 }));
    if (sc.skipping) return;
    await this.pause(sc, Math.max(3.5, text.length / 11));
  }

  private async sceneReplies(sc: Scene, moment: ReplyMoment, expr: Expression): Promise<void> {
    const rs = this.boss?.replies[moment];
    if (sc.skipping || !rs?.length) return;
    const r = await new Promise<Reply | null>(res => {
      sc.pick = res;
      this.terminal.offer(rs.map(x => ({ label: x.cmd, pick: () => res(x) })), 'reply:  (space: say nothing)');
    });
    sc.pick = null;
    if (!r || sc.skipping) return;
    this.terminal.cmd(r.cmd);
    await this.sceneSay(sc, r.answer, expr);
  }

  private async closeScene(sc: Scene): Promise<void> {
    this.terminal.flush();
    this.terminal.clearOptions();
    sc.closing = 0.001;
    sc.skipping = true;
    await new Promise(res => setTimeout(res, 300));
    if (this.scene === sc) this.scene = null;
    this.terminal.sceneMode = false;
  }

  /**
   * The pre-fight scene: name card, the face powering on, the rule card,
   * the intro lines (a `rematch` or `grudge` opener if they have met), then a
   * chance to reply. Resolves when it is over or skipped.
   */
  async intro(opts: { showFace?: boolean; ghostTip?: boolean } = {}): Promise<void> {
    const v = this.boss;
    if (!v) return;
    const rec = bossMemory.get(v.id);
    bossMemory.met(v.id);
    const sc = this.openScene('intro', opts.showFace ?? true);
    this.face.reset('smug');
    this.terminal.collapsed = false;
    await this.pause(sc, 1.1);
    const lines = [...(v.lines.intro ?? [])];
    let openExpr: Expression = 'neutral';
    if (rec.last === 'won' && v.lines.rematch?.length) { lines[0] = v.lines.rematch[0]; openExpr = 'smug'; }
    else if (rec.last === 'beaten' && v.lines.grudge?.length) { lines[0] = v.lines.grudge[0]; openExpr = 'angry'; }
    for (const [i, l] of lines.entries()) await this.sceneSay(sc, l, i === 0 ? openExpr : 'smug');
    await this.sceneReplies(sc, 'intro', 'smug');
    await this.closeScene(sc);
    this.lastSpoke = this.clock;
    if (opts.ghostTip) this.ghost(`boss.${v.id}`);
  }

  /**
   * The post-fight scene. 'defeat': the boss lost and dies on its screen.
   * 'victory': it traced you and gloats. Records the outcome for rematches.
   */
  async outro(kind: 'defeat' | 'victory', opts: { showFace?: boolean } = {}): Promise<void> {
    const v = this.boss;
    if (!v) return;
    bossMemory.record(v.id, kind === 'defeat' ? 'beaten' : 'won');
    const sc = this.openScene(kind, opts.showFace ?? true);
    this.terminal.flush();
    this.terminal.collapsed = false;
    if (kind === 'defeat') { this.face.reset('dying'); this.face.glitch = 1; } else this.face.reset('smug');
    this.terminal.hijack = { handle: v.channel.handle, color: this.accent() };
    await this.pause(sc, 0.8);
    const expr: Expression = kind === 'defeat' ? 'dying' : 'smug';
    for (const l of v.lines[kind] ?? []) await this.sceneSay(sc, l, expr);
    await this.sceneReplies(sc, kind, expr);
    if (kind === 'defeat') {
      this.terminal.out(`[+] ${v.channel.handle}: process exited (137)`, 'ok');
      this.terminal.hijack = null;
    } else this.terminal.out(`[!] session closed by ${v.channel.handle}`, 'err');
    await this.closeScene(sc);
  }

  /** Escape during a scene: skip everything that is left. */
  skip(): void {
    const sc = this.scene;
    if (!sc) return;
    sc.skipping = true;
    try { stopVoice(); } catch { /* nothing playing */ }
    this.terminal.clearOptions();
    sc.pick?.(null);
    this.terminal.flush();
    sc.advance?.();
  }

  /** Space / click during a scene: finish the line, or continue. */
  private advanceScene(): void {
    const sc = this.scene;
    if (!sc) return;
    if (this.terminal.speaking) { this.terminal.skipLine(); return; }
    if (sc.pick) { this.terminal.clearOptions(); sc.pick(null); return; }
    if (sc.advance) { const a = sc.advance; sc.advance = null; a(); }
  }

  // ---- Frame ----------------------------------------------------------------------

  update(dt: number): void {
    this.clock += dt;
    this.time += dt;
    this.terminal.update(dt);
    if (!this.terminal.speaking) this.speaker = this.terminal.busy ? this.speaker : null;
    this.face.talking = this.talking;
    if (!this.faceExternal) this.face.update(dt);
    const sc = this.scene;
    if (sc) {
      sc.t += dt;
      if (sc.closing > 0) sc.closing += dt;
      if (sc.advance && !this.terminal.busy && !sc.pick) {
        sc.autoLeft -= dt;
        if (sc.autoLeft <= 0) { const a = sc.advance; sc.advance = null; a(); }
      }
      return;
    }
    if (this.terminal.hasOptions && this.clock > this.replyExpires) this.terminal.clearOptions();
    // Let a queued beat through once there is a gap.
    this.pending = this.pending.filter(p => p.until > this.clock);
    if (this.pending.length && !this.terminal.speaking && this.clock - this.lastSpoke >= 1.5) {
      this.pending.sort((a, b) => PRIORITY[b.beat] - PRIORITY[a.beat]);
      const p = this.pending.shift()!;
      this.tryBeat(p.beat, p.vars, true);
    }
  }

  draw(ctx: CanvasRenderingContext2D, vw: number, vh: number, layout: DialogueLayout = {}): void {
    if (this.scene) { this.drawScene(ctx, vw, vh, this.scene); return; }
    this.terminal.draw(ctx, layout.terminal ?? defaultTerminalRect(vw, vh));
  }

  private drawScene(ctx: CanvasRenderingContext2D, vw: number, vh: number, sc: Scene): void {
    const v = this.boss;
    const fadeIn = Math.min(1, sc.t * 4);
    const fadeOut = sc.closing > 0 ? Math.max(0, 1 - sc.closing / 0.3) : 1;
    const a = fadeIn * fadeOut;
    const accent = this.accent();
    const tint = sc.kind === 'victory' ? PAL.red : sc.kind === 'defeat' ? PAL.lime : accent;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(11,10,18,0.72)';
    ctx.fillRect(0, 0, vw, vh);
    // Letterbox bars.
    ctx.fillStyle = PAL.void;
    ctx.fillRect(0, 0, vw, 22);
    ctx.fillRect(0, vh - 22, vw, 22);
    ctx.fillStyle = tint;
    ctx.fillRect(0, 22, Math.round(vw * Math.min(1, sc.t * 2)), 1);
    ctx.fillRect(vw - Math.round(vw * Math.min(1, sc.t * 2)), vh - 23, Math.round(vw * Math.min(1, sc.t * 2)), 1);
    ctx.restore();

    // The terminal, enlarged, on the left.
    const tw = Math.min(300, Math.round(vw * 0.47));
    const term: Rect = { x: 12, y: 32, w: tw, h: vh - 64 };
    ctx.save();
    ctx.globalAlpha = a;
    this.terminal.draw(ctx, term);
    ctx.restore();
    if (!v) return;

    // Right column: name card, the face on its screen, the rule (or the verdict).
    const cx0 = term.x + term.w + 14;
    const cw = vw - cx0 - 12;
    const mid = cx0 + cw / 2;
    const slide = Math.round((1 - Math.min(1, sc.t * 3)) * 40);
    ctx.save();
    ctx.globalAlpha = a;
    const nameScale = measure(v.persona, 2) <= cw ? 2 : 1;
    drawText(ctx, sc.kind === 'intro' ? 'BOSS PROTOCOL' : sc.kind === 'defeat' ? 'PROTOCOL DOWN' : 'TRACED', mid + slide, 30, { color: tint, align: 'center' });
    drawText(ctx, v.persona, mid + slide, 41, { color: PAL.bone, scale: nameScale, align: 'center' });
    drawText(ctx, v.protocol, mid + slide, 43 + 7 * nameScale + 4, { color: PAL.dust, align: 'center' });
    const handleY = 43 + 7 * nameScale + 14;
    termText(ctx, v.channel.handle, Math.round(mid + slide - (v.channel.handle.length * 4 - 1) / 2), handleY, mix(accent, PAL.dust, 0.4));

    let y = handleY + 12;
    if (sc.showFace) {
      const k = cw >= SCREEN_W * 2 + 12 && vh >= 330 ? 2 : 1;
      const fw = SCREEN_W * k, fh = SCREEN_H * k;
      const fx = Math.round(mid - fw / 2), fy = y;
      // Bezel.
      ctx.fillStyle = PAL.void;
      ctx.fillRect(fx - 5, fy - 5, fw + 10, fh + 10);
      ctx.fillStyle = PAL.gun3;
      ctx.fillRect(fx - 4, fy - 4, fw + 8, fh + 8);
      ctx.fillStyle = PAL.gun4;
      ctx.fillRect(fx - 3, fy - 4, fw + 6, 1);
      this.sceneFaceBuf ??= faceCanvas();
      const bctx = this.sceneFaceBuf.getContext('2d')!;
      drawMachineFace(bctx, SCREEN_W, SCREEN_H, v.id, this.face.expr, this.time, this.face.talking, { glitch: this.face.glitch });
      // Power on: the picture opens from a line.
      const open = Math.round(fh * Math.min(1, Math.max(0, (sc.t - 0.25) * 2.2)));
      ctx.fillStyle = '#000';
      ctx.fillRect(fx, fy, fw, fh);
      ctx.imageSmoothingEnabled = false;
      if (open > 0) ctx.drawImage(this.sceneFaceBuf, 0, ((fh - open) / 2) / k, SCREEN_W, open / k, fx, fy + (fh - open) / 2, fw, open);
      y = fy + fh + 12;
    }

    // Rule card (intro) or verdict (outro).
    const cardIn = Math.min(1, Math.max(0, (sc.t - 0.6) * 4));
    if (cardIn > 0) {
      const lines = sc.kind === 'intro'
        ? wrap(v.rule.plain, cw - 16)
        : wrap(sc.kind === 'defeat' ? 'They will remember this. They all do.' : 'Score banked. They kept a copy of you.', cw - 16);
      const quip = sc.kind === 'intro' ? wrap(`"${v.rule.quip}"`, cw - 16) : [];
      const ch = 14 + lines.length * 9 + (quip.length ? 4 + quip.length * 9 : 0) + 4;
      const r: Rect = { x: cx0 + Math.round((1 - cardIn) * 30), y, w: cw, h: Math.min(ch, vh - 24 - y) };
      ctx.globalAlpha = a * cardIn;
      panel(ctx, r, { fill: mix(PAL.void, tint, 0.1), edge: tint });
      drawText(ctx, sc.kind === 'intro' ? `RULE: ${v.rule.name}` : sc.kind === 'defeat' ? 'BREACHED' : 'SESSION LOST', r.x + 6, r.y + 4, { color: tint });
      lines.forEach((l, i) => drawText(ctx, l, r.x + 6, r.y + 15 + i * 9, { color: PAL.bone }));
      quip.forEach((l, i) => drawText(ctx, l, r.x + 6, r.y + 19 + lines.length * 9 + i * 9, { color: PAL.dust }));
    }
    ctx.globalAlpha = a;
    const hint = this.terminal.hasOptions ? '1-3 REPLY · SPACE SAY NOTHING · ESC SKIP' : 'SPACE / CLICK CONTINUE · ESC SKIP';
    drawText(ctx, hint, vw / 2, vh - 15, { color: PAL.gun4, align: 'center', shadow: null });
    ctx.restore();
  }

  // ---- Input ------------------------------------------------------------------------

  /** A click (virtual pixels). True if consumed; during scenes everything is consumed. */
  pointer(x: number, y: number): boolean {
    if (this.blocking) {
      if (this.terminal.hasOptions && this.terminal.pointer(x, y)) return true;
      this.advanceScene();
      return true;
    }
    return this.terminal.pointer(x, y);
  }

  /** Pointer movement (reply hover). True if over the terminal. */
  move(x: number, y: number): boolean { return this.terminal.move(x, y); }

  /** Mouse wheel. True if it scrolled the terminal. */
  wheel(x: number, y: number, dy: number): boolean { return this.terminal.wheel(x, y, dy); }

  /** A key. True if consumed; during scenes everything is consumed. */
  key(k: string): boolean {
    if (this.blocking) {
      if (k === 'Escape') this.skip();
      else if (k === ' ' || k === 'Enter') this.advanceScene();
      else this.terminal.key(k);
      return true;
    }
    return this.terminal.key(k);
  }
}
