/**
 * A pixel menu: a titled panel of rows, driven by keyboard (arrows, Enter,
 * Esc) or mouse (hover, click, drag sliders). Used for pause and settings.
 *
 * Rows read their value through get() every frame, so a menu never holds
 * stale state: change a setting anywhere and the menu shows it.
 */
import { PAL, mix } from '../render/palette';
import { drawText } from './pixel-font';
import { inRect, panel, type Rect } from './kit';

export type MenuRow =
  | { kind: 'header'; label: string }
  | { kind: 'slider'; label: string; get: () => number; set: (v: number) => void; step?: number }
  | { kind: 'toggle'; label: string; get: () => boolean; set: (v: boolean) => void; hint?: string }
  | { kind: 'choice'; label: string; options: { label: string; value: unknown }[]; get: () => unknown; set: (v: unknown) => void }
  | { kind: 'action'; label: string; run: () => void; color?: string; hint?: string };

const ROW_H = 14;
/** Rows close up this far when the window is short. */
const MIN_ROW_H = 10;

export class Menu {
  index = 0;
  private rects: Rect[] = [];
  private dragging = -1;
  private panelRect: Rect = { x: 0, y: 0, w: 0, h: 0 };

  constructor(
    public title: string,
    public rows: MenuRow[],
    public onBack: () => void,
    private feedback: (kind: 'move' | 'change' | 'select' | 'back') => void = () => {},
  ) {
    this.index = rows.findIndex(r => r.kind !== 'header');
  }

  private selectable(i: number): boolean { return !!this.rows[i] && this.rows[i].kind !== 'header'; }

  private move(d: number): void {
    let i = this.index;
    for (let n = 0; n < this.rows.length; n++) {
      i = (i + d + this.rows.length) % this.rows.length;
      if (this.selectable(i)) break;
    }
    if (i !== this.index) { this.index = i; this.feedback('move'); }
  }

  private adjust(d: number): void {
    const r = this.rows[this.index];
    if (!r) return;
    if (r.kind === 'slider') {
      const step = r.step ?? 0.1;
      r.set(Math.round(Math.max(0, Math.min(1, r.get() + d * step)) * 100) / 100);
      this.feedback('change');
    } else if (r.kind === 'toggle') {
      r.set(!r.get());
      this.feedback('change');
    } else if (r.kind === 'choice') {
      const at = Math.max(0, r.options.findIndex(o => o.value === r.get()));
      r.set(r.options[(at + d + r.options.length) % r.options.length].value);
      this.feedback('change');
    }
  }

  private activate(): void {
    const r = this.rows[this.index];
    if (!r) return;
    if (r.kind === 'action') { this.feedback('select'); r.run(); } else this.adjust(1);
  }

  key(k: string): boolean {
    if (k === 'ArrowUp' || k === 'w' || k === 'W') this.move(-1);
    else if (k === 'ArrowDown' || k === 's' || k === 'S') this.move(1);
    else if (k === 'ArrowLeft' || k === 'a' || k === 'A') this.adjust(-1);
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') this.adjust(1);
    else if (k === 'Enter' || k === ' ') this.activate();
    else if (k === 'Escape' || k === 'Backspace') { this.feedback('back'); this.onBack(); }
    else return false;
    return true;
  }

  pointerMove(x: number, y: number): void {
    if (this.dragging >= 0) { this.setSliderFrom(this.dragging, x); return; }
    const i = this.rects.findIndex((r, k) => this.selectable(k) && inRect(r, x, y));
    if (i >= 0 && i !== this.index) { this.index = i; this.feedback('move'); }
  }

  pointerDown(x: number, y: number): boolean {
    const i = this.rects.findIndex((r, k) => this.selectable(k) && inRect(r, x, y));
    // A click outside the box backs out, like Esc.
    if (i < 0 && this.panelRect.w > 0 && !inRect(this.panelRect, x, y)) { this.feedback('back'); this.onBack(); return true; }
    if (i < 0) return true;
    this.index = i;
    const r = this.rows[i];
    if (r.kind === 'slider') { this.dragging = i; this.setSliderFrom(i, x); } else this.activate();
    return true;
  }

  pointerUp(): void { this.dragging = -1; }

  private sliderTrack(r: Rect): Rect { return { x: r.x + r.w - 128, y: r.y + Math.floor((r.h - 4) / 2), w: 100, h: 5 }; }

  private setSliderFrom(i: number, x: number): void {
    const r = this.rows[i];
    if (r.kind !== 'slider') return;
    const t = this.sliderTrack(this.rects[i]);
    r.set(Math.round(Math.max(0, Math.min(1, (x - t.x) / t.w)) * 20) / 20);
  }

  draw(ctx: CanvasRenderingContext2D, vw: number, vh: number, time: number): void {
    const w = Math.min(380, vw - 40);
    const rowH = Math.max(MIN_ROW_H, Math.min(ROW_H, Math.floor((vh - 16 - 48) / this.rows.length)));
    /** Text sits in the middle of its row at any row height. */
    const ty = Math.floor((rowH - 7) / 2);
    const h = 30 + this.rows.length * rowH + 18;
    const x = Math.round((vw - w) / 2);
    const y = Math.round(Math.max(8, (vh - h) / 2));
    this.panelRect = { x, y, w, h };
    panel(ctx, this.panelRect, { fill: PAL.gun1, edge: PAL.gun3 });
    drawText(ctx, this.title, x + w / 2, y + 8, { color: PAL.amber, scale: 2, align: 'center' });
    this.rects = [];
    this.rows.forEach((row, i) => {
      const r = { x: x + 10, y: y + 30 + i * rowH, w: w - 20, h: rowH - 2 };
      this.rects.push(r);
      const sel = i === this.index;
      if (row.kind === 'header') {
        drawText(ctx, row.label, r.x, r.y + ty, { color: PAL.gun4, shadow: null });
        ctx.fillStyle = PAL.gun2;
        ctx.fillRect(r.x + 4 + row.label.length * 6, r.y + ty + 3, r.w - row.label.length * 6 - 4, 1);
        return;
      }
      if (sel) {
        ctx.fillStyle = mix(PAL.gun1, PAL.cyan, 0.15);
        ctx.fillRect(r.x - 4, r.y, r.w + 8, r.h);
        const pulse = Math.sin(time * 8) > 0 ? '▶' : ' ';
        drawText(ctx, pulse, r.x - 2, r.y + ty, { color: PAL.cyan, shadow: null });
      }
      const labelColor = row.kind === 'action' ? row.color ?? PAL.bone : sel ? PAL.bone : PAL.boneDim;
      drawText(ctx, row.label, r.x + 8, r.y + ty, { color: labelColor });
      const right = r.x + r.w - 4;
      if (row.kind === 'slider') {
        const t = this.sliderTrack(r);
        const v = row.get();
        ctx.fillStyle = PAL.void; ctx.fillRect(t.x, t.y, t.w, t.h);
        ctx.fillStyle = sel ? PAL.cyan : PAL.dust; ctx.fillRect(t.x, t.y, Math.round(t.w * v), t.h);
        ctx.fillStyle = PAL.bone; ctx.fillRect(t.x + Math.round(t.w * v) - 1, t.y - 2, 3, t.h + 4);
        drawText(ctx, `${Math.round(v * 100)}`, right, r.y + ty, { color: PAL.dust, align: 'right' });
      } else if (row.kind === 'toggle') {
        const on = row.get();
        drawText(ctx, on ? 'ON' : 'OFF', right, r.y + ty, { color: on ? PAL.lime : PAL.gun4, align: 'right' });
      } else if (row.kind === 'choice') {
        const o = row.options.find(op => op.value === row.get()) ?? row.options[0];
        drawText(ctx, `< ${o.label} >`, right, r.y + ty, { color: sel ? PAL.cyan : PAL.dust, align: 'right' });
      } else if (row.kind === 'action' && row.hint) {
        drawText(ctx, row.hint, right, r.y + ty, { color: PAL.gun4, align: 'right' });
      }
    });
    drawText(ctx, 'ARROWS SELECT AND CHANGE · ENTER · ESC BACK', x + w / 2, y + h - 11, { color: PAL.gun4, align: 'center', shadow: null });
  }
}
