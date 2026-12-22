/**
 * Boot Camp: the tutorial as a rigged first run (docs/DESIGN.md section 7).
 *
 * Every idea is taught by putting the player in a situation where they do it,
 * not by explaining a button. The script rigs the dice (Run.scriptRolls), sets
 * each training node's firewall so the lesson lands (the first execute nearly
 * breaches; the wrongly ordered rig falls short and the right order does not),
 * and gates actions so the step in front of the player is the only thing that
 * can happen. GHOST talks them through it, one line at a time.
 *
 * Steps finish on the player's action, never on a timer.
 *
 * The game calls:
 *   allows(action)   before doing something; false means "not yet" (a nudge plays)
 *   event(e)         after something happened, so the script can advance
 *   rollScript()     before each throw, for the values to rig (or null)
 * and the script calls back through BootCampHooks for anything it changes.
 */
import { GHOST, type BootCampStep, type GhostKey } from '../content/ghost';
import type { Run } from '../engine/run';
import type { Offer } from '../engine/types';
import { priceOf } from '../engine/market';
import { playVoiceLine, speakBlip, stopVoice } from '../audio/voice';
import { PAL, mix } from '../render/palette';
import { drawText, wrap } from '../ui/pixel-font';
import { panel } from '../ui/kit';
import type { Dialogue } from '../ui/dialogue/director';

export type BootAction = 'roll' | 'reroll' | 'execute' | 'lock' | 'ability' | 'reorder' | 'buy' | 'leave' | 'sell' | 'refresh';

export type BootEvent =
  | { t: 'node' }
  | { t: 'settled' }
  | { t: 'locked' }
  | { t: 'executed'; outcome: string }
  | { t: 'reordered' }
  | { t: 'market' }
  | { t: 'bought' }
  | { t: 'breach-continue' };

export interface BootCampHooks {
  /** The firewall changed under the player (training values): repaint it. */
  firewallChanged(): void;
  /** The pool changed (a die was handed over): resync the table. */
  poolChanged(): void;
  /** Leave the market at once (steps that are not about the market). */
  skipMarket(): void;
  /** Boot Camp is over: back to the title. */
  finish(): void;
  /** Point at something on screen ('roll', 'reroll', 'execute', 'pips', 'rig', 'market'). */
  point(target: string | null): void;
  /** Mirror a spoken GHOST line into another surface (e.g. the terminal secure channel). */
  onGhostLine?: (text: string) => void;
  /** Optional Dialogue instance to mirror Boot Camp lines into the terminal log. */
  dialogue?: Dialogue;
}

export interface BootHudBox {
  x: number;
  y: number;
  w: number;
  h: number;
  labelY: number;
  maxLines: number;
  narrow: boolean;
}

/**
 * Compute GHOST's HUD box geometry for Boot Camp, keeping it clear of the
 * skip button, market cards and the rig dock window under them (in the
 * market, `top` is the bottom of that window), the bottom HUD (y >= vh - 86),
 * and bottom market buttons (y >= vh - 44) across desktop, narrow, and
 * portrait screens.
 */
export function bootHudLayout(opts: {
  vw: number;
  vh: number;
  top: number;
  inMarket: boolean;
  lineCount: number;
}): BootHudBox {
  const { vw, vh, top, inMarket } = opts;
  const margin = 8;
  const narrow = vw < vh || vw < 500;
  // Width: centered full-bleed on narrow/portrait screens so text wraps compactly;
  // right-aligned on wide screens, staying clear of the centered skip button (100 px wide).
  const w = narrow
    ? Math.max(120, Math.min(vw - margin * 2, 340))
    : inMarket
      ? Math.max(140, Math.min(250, vw - 140))
      : Math.max(140, Math.min(250, Math.floor(vw / 2) - 64));
  const x = narrow ? Math.round((vw - w) / 2) : vw - w - margin;

  // Vertical safe band: never collide with market cards and the dock window
  // (above `top` in the market) or the centered skip button (y = 44..58 in
  // combat) at the top, nor the bottom HUD or market action bar below.
  const minTop = inMarket ? Math.max(168, top) : narrow ? Math.max(top, 60) : Math.max(top, 46);
  const maxBottom = inMarket ? Math.max(minTop + 40, vh - 44) : Math.max(minTop + 40, vh - 86);
  const availH = Math.max(30, maxBottom - (minTop + 10));
  const maxLines = Math.max(1, Math.floor((availH - 22) / 9));
  const visibleLines = Math.min(Math.max(0, opts.lineCount), maxLines);
  const h = visibleLines > 0 ? 18 + visibleLines * 9 + 4 : 0;

  let labelY = Math.max(minTop, top);
  let y = labelY + 10;
  if (h > 0 && y + h > maxBottom) {
    y = Math.max(minTop + 10, maxBottom - h);
    labelY = y - 10;
  }
  return { x, y, w, h, labelY, maxLines, narrow };
}

export const BOOTCAMP_DONE_KEY = 'htd.v2.bootcamp';
export const bootCampDone = () => { try { return localStorage.getItem(BOOTCAMP_DONE_KEY) === 'done'; } catch { return false; } };

interface Line { text: string; t: number; cps: number; hold: number; clip: boolean; }

const CPS = 40;

export class BootCamp {
  step: BootCampStep = 'throw';
  private queue: string[] = [];
  private line: Line | null = null;
  private idle = 0;
  private lastNudge = -99;
  private clock = 0;
  private blipAt = 0;
  private done = false;
  private dialogue: Dialogue | null;

  constructor(private run: Run, private hooks: BootCampHooks, dialogue?: Dialogue) {
    this.dialogue = dialogue ?? hooks.dialogue ?? null;
    // Node 1: five plain dice. Patterns pay (v0.3.1): THREE OF A KIND deals 92 and leaves it standing. The
    // second roll is THREE OF A KIND again (seen: half pay); breaking it for the
    // LARGE STRAIGHT deals 160 and breaches, and the straight matures.
    this.setFirewall(150);
    this.say('welcome');
    this.enter('throw');
  }

  // ---- talking -------------------------------------------------------------

  private say(key: GhostKey): void {
    const lines = GHOST.lines[key];
    if (lines) this.queue.push(...lines);
  }

  private nudge(): void {
    if (this.clock - this.lastNudge < 4) return;
    this.lastNudge = this.clock;
    const lines = GHOST.lines[`${this.step}.nudge` as GhostKey];
    if (!lines?.length) return;
    this.queue = [lines[Math.floor(Math.random() * lines.length)]];
    this.line = null;
  }

  private enter(step: BootCampStep): void {
    this.step = step;
    this.idle = 0;
    this.say(step);
    this.hooks.point(({ throw: 'roll', keep: 'dice', reroll: 'reroll', execute: 'execute', clock: 'pips', chase: 'dice', mult: 'roll', order: 'rig', market: 'market', boss: 'roll', graduate: null } as Record<BootCampStep, string | null>)[step]);
  }

  private complete(next: BootCampStep | null): void {
    // They did it: whatever GHOST was still explaining or nagging about is moot.
    this.queue = [];
    this.line = null;
    stopVoice();
    this.say(`${this.step}.done` as GhostKey);
    if (next) this.enter(next);
  }

  private setFirewall(hp: number): void {
    const e = this.run.state.enemy;
    e.hp = e.max = hp;
    this.hooks.firewallChanged();
  }

  /** Exactly one 4, the 5 and the 6 locked: the straight draw. */
  private chaseReady(): boolean {
    const locked = this.run.state.dice.filter(d => d.locked).map(d => d.value).sort((a, b) => a - b);
    return locked.join() === '4,5,6';
  }

  // ---- gating --------------------------------------------------------------

  /** May the player do this right now? If not, GHOST nudges them. */
  allows(action: BootAction): boolean {
    this.idle = 0;
    const s = this.run.state;
    let ok: boolean;
    switch (this.step) {
      case 'throw': ok = action === 'roll'; break;
      case 'keep': ok = action === 'lock'; break;
      case 'reroll': ok = action === 'reroll' || action === 'lock'; break;
      case 'execute': ok = action === 'execute' || action === 'lock'; break;
      case 'clock': ok = action === 'roll'; break;
      // Break the seen THREE OF A KIND: one 4, the 5, the 6 locked, then reroll for the straight.
      case 'chase': ok = action === 'lock' || (action === 'reroll' && this.chaseReady()) || (action === 'execute' && s.rerollsSpent > 0); break;
      // The rig locks at the first roll, so the order has to be fixed before rolling.
      case 'order': ok = action === 'reorder' || (s.artifacts[0] === 'botnet' && action !== 'sell' && action !== 'refresh'); break;
      case 'market': ok = action === 'buy' || (action === 'leave' && s.shop.some(o => o.sold)); break;
      case 'graduate': ok = false; break;
      default: ok = action !== 'sell' && action !== 'refresh'; break;
    }
    if (!ok) this.nudge();
    return ok;
  }

  /** The values the next throw should land on, or null for a fair throw. */
  rollScript(kind: 'roll' | 'reroll'): number[] | null {
    const n = this.run.state.dice.filter(d => !d.locked).length;
    const pad = (v: number[]) => Array.from({ length: n }, (_, i) => v[i] ?? 6);
    switch (this.step) {
      case 'throw': return kind === 'roll' ? [6, 6, 2, 1, 5] : null;
      case 'reroll': return kind === 'reroll' ? pad([6, 3, 2]) : null;
      // THREE OF A KIND again (seen: half pay); the 4-5-6 inside it chases a straight.
      case 'clock': return kind === 'roll' ? [4, 4, 4, 5, 6] : null;
      case 'chase': return kind === 'reroll' ? pad([3, 2]) : null;
      case 'mult': return kind === 'roll' ? pad([2, 3, 1, 4, 2, 6]) : null;
      case 'order': return kind === 'roll' ? pad([4, 4, 4, 5, 5, 2]) : null;
      case 'boss': return kind === 'roll' ? pad([6, 2, 5, 3, 6, 1, 5]) : null;
      default: return null;
    }
  }

  // ---- progress ------------------------------------------------------------

  event(e: BootEvent): void {
    const s = this.run.state;
    switch (this.step) {
      case 'throw':
        if (e.t === 'settled') this.complete('keep');
        break;
      case 'keep': {
        const locked = s.dice.filter(d => d.locked);
        if (e.t === 'locked' && locked.length >= 2 && locked.every(d => d.value === 6)) this.complete('reroll');
        break;
      }
      case 'reroll':
        if (e.t === 'settled') this.complete('execute');
        break;
      case 'execute':
        if (e.t === 'executed') this.complete('clock');
        break;
      case 'clock':
        if (e.t === 'settled') this.complete('chase');
        break;
      case 'chase':
        if (e.t === 'executed' && e.outcome === 'breached') this.complete(null);
        if (e.t === 'market') this.hooks.skipMarket();
        if (e.t === 'node') {
          // Node 2: one VIRUS die. Its +3 Mult, on a SMALL STRAIGHT, turns 18 Bits into 144.
          this.run.addDie('virus');
          this.hooks.poolChanged();
          this.setFirewall(120);
          this.enter('mult');
        }
        break;
      case 'mult':
        if (e.t === 'executed' && e.outcome === 'breached') this.complete(null);
        if (e.t === 'market') this.hooks.skipMarket();
        if (e.t === 'node') {
          // Node 3: the rig, installed wrong on purpose. A FULL HOUSE and the
          // VIRUS: QUANTUM then BOTNET deals 576, BOTNET then QUANTUM deals 720.
          s.artifacts = ['quantum', 'botnet'];
          this.setFirewall(650);
          this.enter('order');
        }
        break;
      case 'order':
        if (e.t === 'reordered' && s.artifacts[0] === 'botnet') this.complete(null);
        if (e.t === 'executed' && e.outcome === 'breached') this.hooks.point(null);
        if (e.t === 'market') {
          // A curated market: one of each kind, all affordable.
          s.scrap = Math.max(s.scrap, 20);
          const offer = (kind: Offer['kind'], id: string): Offer => ({ kind, id, edition: null, price: priceOf(s, kind, id), sold: false });
          s.shop = [offer('die', 'amp'), offer('ability', 'bitshift'), offer('artifact', 'overclock')];
          this.enter('market');
        }
        break;
      case 'market':
        if (e.t === 'bought' && this.queue.length < 3) this.say('market.done');
        if (e.t === 'node') {
          // The boss: a training WATCHDOG. Low dice get eaten.
          s.node = 5;
          this.run.beginNode();
          s.enemy.boss = 'watchdog';
          s.enemy.name = 'AI WATCHDOG';
          this.setFirewall(180);
          this.enter('boss');
        }
        break;
      case 'boss':
        if (e.t === 'executed' && e.outcome === 'breached') this.complete('graduate');
        if (e.t === 'breach-continue' || e.t === 'market') this.finish();
        break;
      case 'graduate':
        if (e.t === 'breach-continue' || e.t === 'market') this.finish();
        break;
    }
  }

  private finish(): void {
    if (this.done) return;
    this.done = true;
    try { localStorage.setItem(BOOTCAMP_DONE_KEY, 'done'); } catch { /* private mode */ }
    stopVoice();
    this.hooks.finish();
  }

  /** "I've played before." */
  skip(): void {
    this.queue = [];
    this.finish();
  }

  // ---- frame ---------------------------------------------------------------

  update(dt: number): void {
    this.clock += dt;
    this.idle += dt;
    if (this.idle > 12 && this.step !== 'graduate') { this.idle = 0; this.nudge(); }
    const l = this.line;
    if (!l) {
      const next = this.queue.shift();
      if (next) {
        let clip: { duration: number } | null = null;
        try { clip = playVoiceLine('ghost', next); } catch { clip = null; }
        const cps = clip ? Math.max(8, next.length / Math.max(0.5, clip.duration * 0.92)) : CPS;
        this.line = { text: next, t: 0, cps, hold: clip ? Math.max(0.6, clip.duration - next.length / cps) + 1.5 : 1.8 + next.length / 35, clip: !!clip };
        this.dialogue?.logGhost(next);
        this.hooks.onGhostLine?.(next);
      }
      return;
    }
    l.t += dt;
    const chars = Math.floor(l.t * l.cps);
    if (!l.clip && chars < l.text.length && chars > this.blipAt) {
      this.blipAt = chars + 2;
      try { speakBlip(GHOST.voice); } catch { /* audio locked */ }
    }
    if (l.t > l.text.length / l.cps + l.hold) { this.line = null; this.blipAt = 0; }
  }

  /** Click to hurry GHOST along. */
  advance(): boolean {
    const l = this.line;
    if (!l) return false;
    if (l.t * l.cps < l.text.length) l.t = l.text.length / l.cps;
    else { this.line = null; stopVoice(); }
    return true;
  }

  /** GHOST's channel: adapts width, height, and y to stay clear of the rig and market cards. */
  draw(ctx: CanvasRenderingContext2D, vw: number, top: number, vh?: number, inMarket?: boolean): void {
    const l = this.line;
    const screenH = vh ?? ctx.canvas?.height ?? 360;
    const market = inMarket ?? this.run.state.phase === 'shop';
    const probe = bootHudLayout({ vw, vh: screenH, top, inMarket: market, lineCount: 0 });
    const lines = l ? wrap(l.text, Math.max(60, probe.w - 12)) : [];
    const box = bootHudLayout({ vw, vh: screenH, top, inMarket: market, lineCount: lines.length });
    drawText(ctx, `BOOT CAMP · ${this.step.toUpperCase()}`, box.x + box.w, box.labelY - 1, { color: mix(PAL.lime, PAL.void, 0.3), align: 'right' });
    if (!l) return;
    const { x, y, w, h, maxLines } = box;
    panel(ctx, { x, y, w, h }, { fill: mix(PAL.void, PAL.lime, 0.06), edge: PAL.lime });
    drawText(ctx, GHOST.channel.prefix.toUpperCase(), x + 6, y + 5, { color: PAL.lime });
    if (l.clip) drawText(ctx, '◆ VOICE', x + w - 6, y + 5, { color: mix(PAL.lime, PAL.void, 0.4), align: 'right', shadow: null });
    const typed = l.text.slice(0, Math.floor(l.t * l.cps));
    let shown = 0;
    lines.slice(0, maxLines).forEach((ln, i) => {
      drawText(ctx, typed.slice(shown, shown + ln.length), x + 6, y + 17 + i * 9, { color: PAL.bone });
      shown += ln.length + 1;
    });
  }
}
