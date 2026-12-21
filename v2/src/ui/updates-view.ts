/**
 * UPDATES: the changelog and the developer's notes, from the title screen.
 * A scrolling panel; wheel, arrows or drag-free keyboard. Esc closes.
 */
import { CHANGELOG, DEV_NOTES } from '../content/changelog';
import { PAL } from '../render/palette';
import { drawText, wrap } from './pixel-font';
import { inRect, panel, type Rect } from './kit';

interface Line { text: string; color: string; scale?: number; indent?: number; gap?: number; }

export class UpdatesView {
  private scroll = 0;
  private maxScroll = 0;
  private panelRect: Rect = { x: 0, y: 0, w: 0, h: 0 };

  constructor(public onBack: () => void) {}

  open(): void { this.scroll = 0; }

  private lines(width: number): Line[] {
    const out: Line[] = [];
    const para = (text: string, color: string, indent = 0) => {
      wrap(text, width - indent).forEach((t, i) => out.push({ text: t, color, indent: i ? indent + 8 : indent }));
    };
    for (const e of CHANGELOG) {
      out.push({ text: `${e.title}`, color: PAL.amber, gap: 6 });
      out.push({ text: `V${e.version} · ${e.date}`, color: PAL.gun4 });
      for (const c of e.changes) para(`· ${c}`, PAL.bone, 0);
      if (e.note) { out.push({ text: '', color: PAL.dust }); para(`"${e.note}"`, PAL.dust, 0); }
    }
    out.push({ text: 'DEV NOTES', color: PAL.amber, gap: 10 });
    out.push({ text: 'WORKING ON NEXT', color: PAL.lime });
    for (const n of DEV_NOTES.next) para(`· ${n}`, PAL.bone, 0);
    out.push({ text: 'KNOWN ROUGH EDGES', color: PAL.red, gap: 4 });
    for (const n of DEV_NOTES.known) para(`· ${n}`, PAL.bone, 0);
    return out;
  }

  draw(ctx: CanvasRenderingContext2D, vw: number, vh: number): void {
    ctx.fillStyle = 'rgba(11,10,18,0.8)';
    ctx.fillRect(0, 0, vw, vh);
    const w = Math.min(440, vw - 30);
    const x = Math.round((vw - w) / 2);
    const y = 10;
    const h = vh - 20;
    this.panelRect = { x, y, w, h };
    panel(ctx, this.panelRect, { fill: PAL.gun1, edge: PAL.gun3 });
    drawText(ctx, 'UPDATES & DEV NOTES', x + w / 2, y + 8, { color: PAL.amber, scale: 2, align: 'center' });
    const body = { x: x + 12, y: y + 30, w: w - 24, h: h - 52 };
    const lines = this.lines(body.w);
    let total = 0;
    for (const l of lines) total += 9 + (l.gap ?? 0);
    this.maxScroll = Math.max(0, total - body.h);
    this.scroll = Math.max(0, Math.min(this.maxScroll, this.scroll));
    ctx.save();
    ctx.beginPath();
    ctx.rect(body.x - 2, body.y, body.w + 4, body.h);
    ctx.clip();
    let ly = body.y - this.scroll;
    for (const l of lines) {
      ly += l.gap ?? 0;
      if (ly > body.y - 10 && ly < body.y + body.h) drawText(ctx, l.text, body.x + (l.indent ?? 0), ly, { color: l.color });
      ly += 9;
    }
    ctx.restore();
    if (this.maxScroll > 0) {
      const t = this.scroll / this.maxScroll;
      ctx.fillStyle = PAL.gun3;
      ctx.fillRect(x + w - 6, body.y, 2, body.h);
      ctx.fillStyle = PAL.dust;
      ctx.fillRect(x + w - 6, body.y + Math.round(t * (body.h - 16)), 2, 16);
    }
    drawText(ctx, 'WHEEL OR ARROWS SCROLL · ESC OR CLICK OUTSIDE TO CLOSE', x + w / 2, y + h - 12, { color: PAL.gun4, align: 'center', shadow: null });
  }

  wheel(dy: number): void { this.scroll -= dy * 0.5; }

  /** A click outside the panel backs out, like Esc. */
  pointerDown(x: number, y: number): boolean {
    if (this.panelRect.w > 0 && !inRect(this.panelRect, x, y)) { this.onBack(); return true; }
    return true;
  }

  key(k: string): boolean {
    if (k === 'ArrowDown' || k === 's') this.scroll += 18;
    else if (k === 'ArrowUp' || k === 'w') this.scroll -= 18;
    else if (k === 'PageDown') this.scroll += 120;
    else if (k === 'PageUp') this.scroll -= 120;
    else if (k === 'Escape' || k === 'Backspace' || k === 'Enter') this.onBack();
    else return false;
    return true;
  }
}
