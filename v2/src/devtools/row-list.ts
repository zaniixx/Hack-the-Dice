/**
 * A dense, scrollable list of rows for the dev panel: the pixel menu's look
 * (ui/menu.ts) at a tool's density. Keyboard (up/down select, left/right
 * change, Enter run) and mouse (hover selects, click runs, click the < >
 * arrows to step, wheel scrolls).
 *
 * Rows are rebuilt by the owner every frame from live state, so they never go
 * stale; the list keeps the selection and scroll position across rebuilds.
 */
import { PAL, mix } from '../render/palette';
import { inRect, type Rect } from '../ui/kit';
import { drawText, measure } from '../ui/pixel-font';

type Text = string | (() => string);

export type Row =
  | { k: 'header'; label: string }
  /** A read-only line: label left, value right. */
  | { k: 'info'; label: Text; value?: Text; color?: string }
  /** A line of text you can move through (log entries). */
  | { k: 'text'; label: string; color?: string }
  | { k: 'action'; label: Text; run: () => void; hint?: Text; color?: Text }
  | { k: 'toggle'; label: string; get: () => boolean; set: (v: boolean) => void; hint?: string }
  /** Left/right steps through values; Enter runs `run` (or steps forward). */
  | { k: 'step'; label: Text; value: Text; step: (d: -1 | 1) => void; run?: () => void; color?: Text }
  | { k: 'custom'; h: number; draw: (ctx: CanvasRenderingContext2D, r: Rect) => void };

export const ROW_H = 10;
const HEADER_H = 13;
const ARROW_W = 26;

const txt = (t: Text | undefined): string => (t === undefined ? '' : typeof t === 'function' ? t() : t);
const heightOf = (r: Row) => (r.k === 'header' ? HEADER_H : r.k === 'custom' ? r.h : ROW_H);
export const selectable = (r: Row | undefined): boolean => !!r && r.k !== 'header' && r.k !== 'info' && r.k !== 'custom';

/** Cut a string to fit `max` pixels, with a trailing '..'. */
export function clip(text: string, max: number): string {
  if (measure(text) <= max) return text;
  let s = text;
  while (s.length > 1 && measure(`${s}..`) > max) s = s.slice(0, -1);
  return `${s}..`;
}

export class RowList {
  rows: Row[] = [];
  sel = -1;
  scroll = 0;
  /** Keep the view pinned to the last row as rows are appended (the log). */
  follow = false;
  private tops: number[] = [];
  private total = 0;
  private area: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private wantVisible = false;

  constructor(private feedback: (kind: 'move' | 'change' | 'select') => void = () => {}) {}

  setRows(rows: Row[]): void {
    const atEnd = this.follow && (this.sel < 0 || this.sel >= this.rows.length - 1);
    this.rows = rows;
    let y = 0;
    this.tops = rows.map(r => { const t = y; y += heightOf(r); return t; });
    this.total = y;
    if (atEnd && rows.length) { this.sel = rows.length - 1; this.wantVisible = true; }
    if (!selectable(rows[this.sel])) this.sel = this.nearest(Math.max(0, Math.min(this.sel, rows.length - 1)));
  }

  private nearest(i: number): number {
    for (let d = 0; d < this.rows.length; d++) {
      if (selectable(this.rows[i + d])) return i + d;
      if (selectable(this.rows[i - d])) return i - d;
    }
    return -1;
  }

  get current(): Row | undefined { return this.rows[this.sel]; }

  move(d: number): void {
    if (!this.rows.length) return;
    let i = this.sel;
    for (let n = 0; n < this.rows.length; n++) {
      i += d;
      if (i < 0 || i >= this.rows.length) break;
      if (selectable(this.rows[i])) { this.sel = i; this.wantVisible = true; this.feedback('move'); return; }
    }
    // Nothing selectable that way: scroll instead, so headers and info at the ends can be seen.
    this.scrollBy(d * ROW_H * 3);
  }

  home(end: boolean): void {
    const order = this.rows.map((_r, i) => i);
    const i = (end ? order.reverse() : order).find(k => selectable(this.rows[k]));
    if (i !== undefined) { this.sel = i; this.wantVisible = true; }
    this.scroll = end ? this.maxScroll : 0;
  }

  page(d: number): void {
    const rows = Math.max(1, Math.floor(this.area.h / ROW_H) - 2);
    for (let n = 0; n < rows; n++) this.move(d);
  }

  adjust(d: -1 | 1): void {
    const r = this.current;
    if (!r) return;
    if (r.k === 'step') { r.step(d); this.feedback('change'); }
    else if (r.k === 'toggle') { r.set(!r.get()); this.feedback('change'); }
  }

  activate(): void {
    const r = this.current;
    if (!r) return;
    if (r.k === 'action') { this.feedback('select'); r.run(); }
    else if (r.k === 'toggle') { r.set(!r.get()); this.feedback('change'); }
    else if (r.k === 'step') { this.feedback('select'); if (r.run) r.run(); else r.step(1); }
  }

  get maxScroll(): number { return Math.max(0, this.total - this.area.h); }

  scrollBy(px: number): void {
    this.scroll = Math.max(0, Math.min(this.maxScroll, this.scroll + px));
  }

  /** Row index under a point, or -1. */
  hit(x: number, y: number): number {
    if (!inRect(this.area, x, y)) return -1;
    const yy = y - this.area.y + this.scroll;
    for (let i = 0; i < this.rows.length; i++) if (yy >= this.tops[i] && yy < this.tops[i] + heightOf(this.rows[i])) return i;
    return -1;
  }

  pointerMove(x: number, y: number): void {
    const i = this.hit(x, y);
    if (i >= 0 && selectable(this.rows[i]) && i !== this.sel) { this.sel = i; this.feedback('move'); }
  }

  /** True when the click landed on the list (consumed). */
  pointerDown(x: number, y: number): boolean {
    if (!inRect(this.area, x, y)) return false;
    const i = this.hit(x, y);
    const r = this.rows[i];
    if (!r || !selectable(r)) return true;
    this.sel = i;
    if (r.k === 'step' && x >= this.area.x + this.area.w - ARROW_W - 3) {
      this.adjust(x < this.area.x + this.area.w - ARROW_W / 2 - 3 ? -1 : 1);
    } else this.activate();
    return true;
  }

  draw(ctx: CanvasRenderingContext2D, area: Rect, time: number): void {
    this.area = area;
    this.scroll = Math.max(0, Math.min(this.maxScroll, this.scroll));
    if (this.wantVisible && this.sel >= 0) {
      this.wantVisible = false;
      const top = this.tops[this.sel];
      const bottom = top + heightOf(this.rows[this.sel]);
      // Keep the header above the selection in view when there is one.
      const lead = this.rows[this.sel - 1]?.k === 'header' ? HEADER_H : 0;
      if (top - lead < this.scroll) this.scroll = Math.max(0, top - lead);
      else if (bottom > this.scroll + area.h) this.scroll = bottom - area.h;
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(area.x, area.y, area.w, area.h);
    ctx.clip();
    for (let i = 0; i < this.rows.length; i++) {
      const h = heightOf(this.rows[i]);
      const y = area.y + this.tops[i] - Math.round(this.scroll);
      if (y + h < area.y || y > area.y + area.h) continue;
      this.drawRow(ctx, this.rows[i], { x: area.x, y, w: area.w, h }, i === this.sel, time);
    }
    ctx.restore();
    // Scrollbar.
    if (this.maxScroll > 0) {
      const th = Math.max(8, Math.round(area.h * (area.h / this.total)));
      const ty = area.y + Math.round((area.h - th) * (this.scroll / this.maxScroll));
      ctx.fillStyle = PAL.gun2;
      ctx.fillRect(area.x + area.w + 1, area.y, 1, area.h);
      ctx.fillStyle = PAL.violet;
      ctx.fillRect(area.x + area.w, ty, 2, th);
    }
  }

  private drawRow(ctx: CanvasRenderingContext2D, row: Row, r: Rect, sel: boolean, time: number): void {
    const ty = r.y + 2;
    const right = r.x + r.w - 3;
    if (row.k === 'header') {
      drawText(ctx, row.label, r.x + 2, r.y + 4, { color: PAL.violet, shadow: null });
      const lw = measure(row.label) + 6;
      ctx.fillStyle = mix(PAL.void, PAL.violet, 0.35);
      ctx.fillRect(r.x + 2 + lw, r.y + 7, Math.max(0, r.w - lw - 4), 1);
      return;
    }
    if (row.k === 'custom') { row.draw(ctx, r); return; }
    if (sel) {
      ctx.fillStyle = mix(PAL.void, PAL.violet, 0.3);
      ctx.fillRect(r.x, r.y, r.w, r.h);
      if (Math.sin(time * 8) > -0.3) { ctx.fillStyle = PAL.violet; ctx.fillRect(r.x, r.y, 1, r.h); }
    }
    let value = '';
    let valueColor: string = PAL.dust;
    let labelColor: string = sel ? PAL.bone : PAL.boneDim;
    if (row.k === 'info') {
      value = txt(row.value);
      valueColor = PAL.bone;
      labelColor = row.color ?? PAL.dust;
    } else if (row.k === 'text') {
      labelColor = row.color ?? PAL.boneDim;
    } else if (row.k === 'action') {
      value = txt(row.hint);
      valueColor = PAL.gun4;
      labelColor = txt(row.color) || labelColor;
    } else if (row.k === 'toggle') {
      const on = row.get();
      value = on ? 'ON' : 'OFF';
      valueColor = on ? PAL.lime : PAL.gun4;
    } else if (row.k === 'step') {
      value = `< ${txt(row.value)} >`;
      valueColor = sel ? PAL.cyan : PAL.dust;
      labelColor = txt(row.color) || labelColor;
    }
    const vw = value ? measure(value) : 0;
    const label = clip(txt(row.label), r.w - 8 - (vw ? vw + 6 : 0));
    drawText(ctx, label, r.x + 4, ty, { color: labelColor, shadow: null });
    if (value) drawText(ctx, clip(value, r.w - 12 - measure(label)), right, ty, { color: valueColor, align: 'right', shadow: null });
  }
}
