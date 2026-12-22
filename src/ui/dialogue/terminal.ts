/**
 * The terminal session: how the player talks to the machines they are
 * hacking, and how the machines talk back.
 *
 * A CRT terminal window docked at the edge of the HUD, drawn in screen space
 * in the 3×5 terminal font. Everything prints through one queue so it reads
 * like a real session: the player's commands are typed a key at a time (with
 * key clicks), tool output arrives a line at a time, and when a boss speaks
 * it hijacks the session like a `wall` message and types at the speed of its
 * voice. GHOST talks on a separate encrypted channel in the same window.
 *
 * At a few moments the terminal offers replies: two or three commands the
 * player can send back (click, or 1–3 when the terminal has focus or a scene
 * is playing). Nothing here blocks play; scenes block, and they are the
 * director's business.
 *
 * Keys: ` (backquote) collapses/expands. Mouse wheel scrolls back.
 */
import { PAL, mix } from '../../render/palette';
import { sfx } from '../../audio/sfx';
import { TERM_CW, TERM_LH, termNorm, termText } from './term-font';
import type { ShellLine, Tone } from './shell';
import type { Rect } from '../kit';

interface Seg { text: string; color: string }
type Row = Seg[];

export const TERM_COLORS = {
  bg: '#07080c',
  prompt: '#8fe36a',
  cmd: PAL.bone,
  out: '#b4aec4',
  dim: PAL.dust,
  ok: PAL.lime,
  warn: PAL.amber,
  err: PAL.red,
  sys: '#6f6a82',
  ghost: '#7fe0c4',
} as const;

const toneColor = (t: Tone | undefined): string => (t ? TERM_COLORS[t === 'cmd' ? 'cmd' : t] : TERM_COLORS.out);

export const PROMPT = 'rig:~$ ';
const TITLE_H = 11;
const PAD = 4;
const MAX_ROWS = 400;

export interface SayHooks {
  /** Called as the line starts printing. Return a clip duration (s) to time the typing to it, or null. */
  onStart?: () => number | null;
  /** Called per revealed character (speech blips). */
  onChar?: (ch: string) => void;
  /** Called when the whole line has printed. */
  onDone?: () => void;
  /** Seconds to wait after the line before the next one prints. */
  hold?: number;
  /** Characters per second when there is no clip. */
  cps?: number;
}

interface Job {
  kind: 'cmd' | 'out' | 'say' | 'note';
  build: (cols: number) => Row[];
  /** Characters at the start shown immediately (the prompt, the speaker tag). */
  instant: (rows: Row[]) => number;
  cps: number;
  hold: number;
  hooks?: SayHooks;
  /** For 'say' lines: who and what, so the line can also be shown as a caption. */
  speech?: { tag: string; tagColor: string; text: string; color: string };
}

/** The line being spoken right now (or just spoken), for on-screen captions. */
export interface Caption {
  tag: string;
  tagColor: string;
  /** The text revealed so far (typed in step with the voice). */
  typed: string;
  text: string;
  color: string;
  done: boolean;
  /** Seconds since it finished printing (0 while still printing). */
  age: number;
}

interface Active {
  job: Job;
  rows: Row[];
  /** Cumulative character counts per row (end index). */
  ends: number[];
  total: number;
  shown: number;
  /** Fractional reveal clock. */
  acc: number;
  /** Punctuation pause still to wait out. */
  pause: number;
  done: boolean;
  holdLeft: number;
}

export interface TermOption {
  label: string;
  pick: () => void;
}

const rowLen = (r: Row) => r.reduce((n, s) => n + s.text.length, 0);

/** Wrap `text` after a coloured prefix; continuation lines indent by `indent`. */
function wrapSegs(prefix: Seg[], text: string, color: string, cols: number, indent = 2): Row[] {
  const plen = prefix.reduce((n, s) => n + s.text.length, 0);
  const words = termNorm(text).split(' ');
  const rows: Row[] = [];
  let line = '';
  let width = Math.max(8, cols - plen);
  let first = true;
  const push = () => {
    rows.push(first ? [...prefix, { text: line, color }] : [{ text: ' '.repeat(indent), color }, { text: line, color }]);
    first = false;
    width = Math.max(8, cols - indent);
    line = '';
  };
  for (let w of words) {
    while (w.length > width) {
      if (line) push();
      line = w.slice(0, width);
      w = w.slice(width);
      push();
    }
    const next = line ? `${line} ${w}` : w;
    if (next.length > width) { push(); line = w; } else line = next;
  }
  if (line || first) push();
  return rows;
}

export class Terminal {
  /** Scrollback (committed rows plus the one being printed). */
  private rows: Row[] = [];
  private queue: Job[] = [];
  private active: Active | null = null;
  /** Index in `rows` where the active job's rows start. */
  private activeAt = 0;
  private scroll = 0;
  private unseen = false;
  private options: TermOption[] | null = null;
  private optionTitle = '';
  private optionRects: Rect[] = [];
  private hoverOption = -1;
  private rect: Rect = { x: 8, y: 150, w: 190, h: 130 };
  private titleRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private time = 0;
  /** The last spoken line and when it finished, for captions. */
  private spoken: Active | null = null;
  private spokenDoneAt = -1;
  /** Columns at the current width. */
  cols = 44;
  collapsed = false;
  /** Number keys pick replies while focused (the player clicked in here). */
  focused = false;
  /** When a boss has taken over the session, the title bar says so. */
  hijack: { handle: string; color: string } | null = null;
  /** Scenes set this: number keys always pick replies, the window is bigger. */
  sceneMode = false;
  /** Mute key clicks (dev pages, fast-forward). */
  quiet = false;

  // ---- Writing ---------------------------------------------------------------

  /** The player types a command. */
  cmd(text: string): void {
    this.enqueue({
      kind: 'cmd', cps: 42, hold: 0.12,
      build: cols => wrapSegs([{ text: PROMPT, color: TERM_COLORS.prompt }], text, TERM_COLORS.cmd, cols),
      instant: () => PROMPT.length,
    });
  }

  /** Tool output, one line at a time. */
  out(text: string, tone: Tone = 'out'): void {
    this.enqueue({
      kind: 'out', cps: 0, hold: 0.035,
      build: cols => wrapSegs([], text, toneColor(tone), cols, 0),
      instant: rows => rows.reduce((n, r) => n + rowLen(r), 0),
    });
  }

  /** A block of shell lines (see shell.ts). */
  lines(ls: readonly ShellLine[]): void {
    for (const l of ls) if (l.kind === 'cmd') this.cmd(l.text); else this.out(l.text, l.tone);
  }

  /** A system notice, printed at once (headers, session banners). */
  note(text: string, color: string = TERM_COLORS.sys): void {
    this.enqueue({
      kind: 'note', cps: 0, hold: 0.05,
      build: cols => wrapSegs([], text, color, cols, 0),
      instant: rows => rows.reduce((n, r) => n + rowLen(r), 0),
    });
  }

  /** Someone speaks into the session: a tag in their colour, then their line, typed. */
  say(tag: string, tagColor: string, text: string, color: string, hooks: SayHooks = {}): void {
    this.enqueue({
      kind: 'say', cps: hooks.cps ?? 40, hold: hooks.hold ?? 0.5, hooks,
      speech: { tag, tagColor, text, color },
      build: cols => wrapSegs([{ text: `${tag} `, color: tagColor }], text, color, cols, 2),
      instant: () => tag.length + 1,
    });
  }

  /** Offer replies. Picking one clears the menu and runs its handler. */
  offer(options: TermOption[], title = 'reply:'): void {
    this.options = options;
    this.optionTitle = title;
    this.hoverOption = -1;
    this.scroll = 0;
  }

  clearOptions(): void { this.options = null; }

  /** The reply options on offer, if any (for inline buttons outside the window). */
  get offered(): readonly TermOption[] { return this.options ?? []; }

  /**
   * The current (or last) spoken line, as a caption. Stays available for
   * `linger` seconds after it finishes, then returns null.
   */
  caption(linger = 2.5): Caption | null {
    const a = this.spoken;
    const sp = a?.job.speech;
    if (!a || !sp) return null;
    const age = this.spokenDoneAt < 0 ? 0 : this.time - this.spokenDoneAt;
    if (a.done && age > linger) return null;
    const prefix = a.job.instant(a.rows);
    const frac = a.total > prefix ? (a.shown - prefix) / (a.total - prefix) : 1;
    const typed = a.done ? sp.text : sp.text.slice(0, Math.max(0, Math.round(sp.text.length * Math.min(1, frac))));
    return { tag: sp.tag, tagColor: sp.tagColor, typed, text: sp.text, color: sp.color, done: a.done, age };
  }
  get hasOptions(): boolean { return !!this.options?.length; }

  /** Pick a reply by index (0-based). */
  pick(i: number): boolean {
    const o = this.options?.[i];
    if (!o) return false;
    this.options = null;
    try { if (!this.quiet) sfx.key(true); } catch { /* audio locked */ }
    o.pick();
    return true;
  }

  /** Print everything still queued, instantly and silently (onDone still fires; voices do not start). */
  flush(): void {
    let guard = 0;
    while ((this.active || this.queue.length) && guard++ < 500) {
      if (!this.active) this.start(true);
      const a = this.active;
      if (!a) break;
      a.shown = a.total;
      this.finish(a);
      this.active = null;
    }
  }

  /** Finish the line being printed right now (a click on a speaking line). */
  skipLine(): boolean {
    const a = this.active;
    if (!a || a.done) return false;
    a.shown = a.total;
    this.finish(a);
    a.holdLeft = Math.min(a.holdLeft, 0.25);
    return true;
  }

  clear(): void {
    this.rows = [];
    this.queue = [];
    this.active = null;
    this.options = null;
    this.scroll = 0;
  }

  /** Something is still printing or queued. */
  get busy(): boolean { return !!this.active || this.queue.length > 0; }
  /** A spoken line is printing right now (drives the face's mouth). */
  get speaking(): boolean { return !!this.active && this.active.job.kind === 'say' && !this.active.done; }

  /** Height the window takes at this rect (collapsed is just the title bar). */
  heightFor(r: Rect): number { return this.collapsed ? TITLE_H + 9 : r.h; }

  private enqueue(job: Job): void {
    this.queue.push(job);
  }

  private start(silent = false): void {
    const job = this.queue.shift();
    if (!job) return;
    const rows = job.build(this.cols);
    const ends: number[] = [];
    let n = 0;
    for (const r of rows) { n += rowLen(r); ends.push(n); }
    this.activeAt = this.rows.length;
    this.rows.push(...rows);
    if (this.rows.length > MAX_ROWS) {
      const cut = this.rows.length - MAX_ROWS;
      this.rows.splice(0, cut);
      this.activeAt -= cut;
    }
    if (this.scroll > 0) { this.scroll += rows.length; this.unseen = true; }
    const a: Active = { job, rows, ends, total: n, shown: Math.min(n, job.instant(rows)), acc: 0, pause: 0, done: false, holdLeft: job.hold };
    this.active = a;
    if (job.speech) { this.spoken = a; this.spokenDoneAt = -1; }
    if (job.kind === 'say' && !silent) {
      const d = job.hooks?.onStart?.() ?? null;
      if (d && d > 0) job.cps = Math.max(8, (a.total - a.shown) / (d * 0.9));
    }
    if (job.kind === 'out' || job.kind === 'note') {
      try { if (!this.quiet && !silent && job.kind === 'out') sfx.termOut(); } catch { /* audio locked */ }
    }
    if (a.shown >= a.total) this.finish(a);
  }

  private finish(a: Active): void {
    if (a.done) return;
    a.done = true;
    if (a === this.spoken) this.spokenDoneAt = this.time;
    if (a.job.kind === 'cmd') { try { if (!this.quiet) sfx.key(true); } catch { /* audio locked */ } }
    a.job.hooks?.onDone?.();
  }

  // ---- Frame -------------------------------------------------------------------

  update(dt: number): void {
    this.time += dt;
    let budget = 8;
    while (budget-- > 0) {
      if (!this.active) { if (!this.queue.length) return; this.start(); }
      const a = this.active!;
      if (!a.done) {
        if (a.pause > 0) { a.pause -= dt; return; }
        a.acc += dt * a.job.cps;
        const text = a.rows.flatMap(r => r.map(s => s.text)).join('');
        while (a.acc >= 1 && a.shown < a.total) {
          a.acc -= 1;
          const ch = text[a.shown++];
          if (a.job.kind === 'cmd') { try { if (!this.quiet) sfx.key(ch === ' '); } catch { /* audio locked */ } }
          else a.job.hooks?.onChar?.(ch);
          if (a.job.kind === 'say') {
            if ('.!?'.includes(ch) && text[a.shown] === ' ') { a.pause = 0.22; break; }
            if (ch === ',' || ch === ';') { a.pause = 0.09; break; }
          }
        }
        if (a.shown >= a.total) this.finish(a);
        return;
      }
      a.holdLeft -= dt;
      if (a.holdLeft > 0) return;
      this.active = null;
      dt = 0;
    }
  }

  draw(ctx: CanvasRenderingContext2D, r: Rect): void {
    this.rect = r;
    this.cols = Math.max(16, Math.floor((r.w - PAD * 2 - 4) / TERM_CW));
    const { x, y, w } = r;
    const h = this.heightFor(r);
    const accent = this.hijack?.color ?? PAL.gun4;

    // Case: a chunky bezel with a drop shadow.
    ctx.fillStyle = 'rgba(5,4,10,0.75)';
    ctx.fillRect(x + 2, y + h, w - 1, 2);
    ctx.fillRect(x + w, y + 2, 2, h - 1);
    ctx.fillStyle = PAL.void;
    ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = PAL.gun2;
    ctx.fillRect(x, y, w, h);

    // Title bar.
    this.titleRect = { x, y, w, h: TITLE_H };
    ctx.fillStyle = this.focused || this.sceneMode ? PAL.gun3 : mix(PAL.gun2, PAL.gun3, 0.5);
    ctx.fillRect(x, y, w, TITLE_H);
    ctx.fillStyle = mix(PAL.gun3, '#ffffff', 0.12);
    ctx.fillRect(x + 1, y, w - 2, 1);
    const dots = [PAL.red, PAL.amber, PAL.lime];
    dots.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(x + 4 + i * 5, y + 4, 3, 3); });
    const hj = this.hijack;
    const blinkHj = hj && Math.floor(this.time * 2) % 2 === 0;
    const title = hj ? `pts/0 <- ${hj.handle}` : 'root@rig: ~/ops  pts/0';
    termText(ctx, title.slice(0, Math.floor((w - 34) / TERM_CW)), x + 21, y + 3, hj ? (blinkHj ? hj.color : mix(hj.color, PAL.gun3, 0.4)) : PAL.dust);
    termText(ctx, this.collapsed ? '+' : '_', x + w - 8, y + 3, PAL.dust);

    const bx = x + 2, by = y + TITLE_H, bw = w - 4, bh = h - TITLE_H - 2;
    ctx.fillStyle = TERM_COLORS.bg;
    ctx.fillRect(bx, by, bw, bh);

    if (this.collapsed) {
      // One-line ticker: the last thing printed.
      const last = this.rows[this.rows.length - 1];
      if (last) this.drawRow(ctx, last, this.rows.length - 1, bx + 2, by + 1, Math.floor((bw - 4) / TERM_CW));
      this.crt(ctx, bx, by, bw, bh, accent);
      return;
    }

    // Body: scrollback, then the reply menu (if any) pinned at the bottom.
    const opts = this.options ?? [];
    const menuRows = opts.length ? opts.length + 1 : 0;
    const visible = Math.max(1, Math.floor((bh - PAD) / TERM_LH) - menuRows);
    const idle = !this.busy;
    const all = this.rows.length + (idle && !opts.length ? 1 : 0);
    this.scroll = Math.max(0, Math.min(this.scroll, Math.max(0, all - visible)));
    if (this.scroll === 0) this.unseen = false;
    const startRow = Math.max(0, all - visible - this.scroll);
    let ty = by + 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(bx, by, bw, bh);
    ctx.clip();
    for (let i = startRow; i < Math.min(all, startRow + visible); i++) {
      if (i >= this.rows.length) {
        // The idle prompt with a blinking block cursor.
        termText(ctx, PROMPT, bx + PAD - 2, ty, TERM_COLORS.prompt);
        if (Math.floor(this.time * 2.2) % 2 === 0) { ctx.fillStyle = TERM_COLORS.cmd; ctx.fillRect(bx + PAD - 2 + PROMPT.length * TERM_CW, ty, 3, 6); }
      } else this.drawRow(ctx, this.rows[i], i, bx + PAD - 2, ty, this.cols);
      ty += TERM_LH;
    }

    // Reply menu.
    this.optionRects = [];
    if (opts.length) {
      let my = by + bh - menuRows * TERM_LH - 2;
      ctx.fillStyle = mix(TERM_COLORS.bg, PAL.gun3, 0.6);
      ctx.fillRect(bx, my - 2, bw, menuRows * TERM_LH + 4);
      ctx.fillStyle = PAL.gun4;
      ctx.fillRect(bx, my - 2, bw, 1);
      termText(ctx, this.optionTitle, bx + PAD - 2, my, TERM_COLORS.sys);
      if (this.sceneMode || this.focused) termText(ctx, 'press 1-' + opts.length, bx + bw - 4 - 11 * TERM_CW, my, TERM_COLORS.sys);
      else termText(ctx, 'click', bx + bw - 4 - 5 * TERM_CW, my, TERM_COLORS.sys);
      my += TERM_LH;
      opts.forEach((o, i) => {
        const rr = { x: bx, y: my - 1, w: bw, h: TERM_LH };
        this.optionRects.push(rr);
        const hot = i === this.hoverOption;
        if (hot) { ctx.fillStyle = mix(TERM_COLORS.bg, TERM_COLORS.prompt, 0.18); ctx.fillRect(rr.x, rr.y, rr.w, rr.h); }
        const label = `[${i + 1}] ${o.label}`;
        const max = this.cols;
        termText(ctx, label.length > max ? label.slice(0, max - 2) + '..' : label, bx + PAD - 2, my, hot ? TERM_COLORS.prompt : TERM_COLORS.cmd);
        my += TERM_LH;
      });
    }
    ctx.restore();

    // Scrollbar and the "new output below" marker.
    if (all > visible) {
      const track = bh - menuRows * TERM_LH - 4;
      const th = Math.max(6, Math.round(track * visible / all));
      const pos = Math.round((track - th) * (1 - this.scroll / Math.max(1, all - visible)));
      ctx.fillStyle = PAL.gun3;
      ctx.fillRect(bx + bw - 3, by + 2, 2, track);
      ctx.fillStyle = PAL.gun4;
      ctx.fillRect(bx + bw - 3, by + 2 + pos, 2, th);
    }
    if (this.unseen && this.scroll > 0) {
      termText(ctx, 'v new', bx + bw - 26, by + bh - menuRows * TERM_LH - 9, PAL.amber);
    }
    this.crt(ctx, bx, by, bw, bh, accent);
  }

  /** CRT finish over the glass: scanlines and a faint top glare. */
  private crt(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, accent: string) {
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    for (let yy = y + 1; yy < y + h; yy += 2) ctx.fillRect(x, yy, w, 1);
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.fillRect(x, y, w, 2);
    if (this.hijack) {
      ctx.globalAlpha = 0.5 + 0.3 * Math.sin(this.time * 4);
      ctx.fillStyle = accent;
      ctx.fillRect(x, y + h - 1, w, 1);
      ctx.globalAlpha = 1;
    }
  }

  /** One scrollback row; the row being typed is cut at the reveal point. */
  private drawRow(ctx: CanvasRenderingContext2D, row: Row, index: number, x: number, y: number, maxCols: number) {
    let limit = Infinity;
    const a = this.active;
    let cursorAfter = false;
    if (a && index >= this.activeAt && index < this.activeAt + a.rows.length) {
      const k = index - this.activeAt;
      const start = k === 0 ? 0 : a.ends[k - 1];
      limit = Math.max(0, a.shown - start);
      cursorAfter = !a.done && limit < rowLen(row) && (k === 0 || a.shown > start);
      if (!a.done && limit >= rowLen(row) && k === a.rows.length - 1) cursorAfter = true;
    }
    let cx = x;
    let used = 0;
    for (const s of row) {
      if (used >= limit || used >= maxCols) break;
      const part = s.text.slice(0, Math.min(limit - used, maxCols - used));
      termText(ctx, part, cx, y, s.color);
      cx += part.length * TERM_CW;
      used += part.length;
    }
    if (cursorAfter && Math.floor(this.time * 6) % 2 === 0) {
      ctx.fillStyle = TERM_COLORS.cmd;
      ctx.fillRect(cx, y, 3, 6);
    }
  }

  // ---- Input -------------------------------------------------------------------

  /** A click in virtual pixels. Returns true if the terminal used it. */
  pointer(x: number, y: number): boolean {
    const r = this.rect;
    const h = this.heightFor(r);
    const inside = x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + h;
    if (!inside) { this.focused = false; return false; }
    this.focused = true;
    const t = this.titleRect;
    if (y < t.y + t.h) { this.collapsed = !this.collapsed; return true; }
    const i = this.optionRects.findIndex(o => x >= o.x && y >= o.y && x < o.x + o.w && y < o.y + o.h);
    if (i >= 0) return this.pick(i);
    if (this.active && this.active.job.kind === 'say') this.skipLine();
    return true;
  }

  /** Pointer movement, for hovering replies. */
  move(x: number, y: number): boolean {
    this.hoverOption = this.optionRects.findIndex(o => x >= o.x && y >= o.y && x < o.x + o.w && y < o.y + o.h);
    const r = this.rect;
    return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + this.heightFor(r);
  }

  /** Mouse wheel over the window scrolls back (dy > 0 scrolls toward older lines). */
  wheel(x: number, y: number, dy: number): boolean {
    const r = this.rect;
    if (x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + this.heightFor(r)) return false;
    this.scroll = Math.max(0, this.scroll + (dy > 0 ? 3 : -3));
    return true;
  }

  /** A key. Returns true if the terminal used it. */
  key(k: string): boolean {
    if (k === '`') { this.collapsed = !this.collapsed; return true; }
    if (this.options && (this.sceneMode || this.focused) && /^[1-9]$/.test(k)) return this.pick(Number(k) - 1);
    if (k === 'Escape' && this.focused) { this.focused = false; return true; }
    if (k === 'PageUp') { this.scroll += 8; return true; }
    if (k === 'PageDown') { this.scroll = Math.max(0, this.scroll - 8); return true; }
    return false;
  }
}
