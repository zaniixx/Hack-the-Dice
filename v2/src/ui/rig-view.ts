/**
 * The rig: artifact cartridges in their slots, and ability chips.
 *
 * The cartridge row is the game's best decision, so it is physical: drag a
 * cartridge along the rail to reorder it, and the damage preview re-runs the
 * moment it drops. Slots resolve left to right, so a +Mult cartridge is only
 * multiplied by the ×Mult cartridges to its right.
 *
 * Empty slots are quiet sockets, not "EMPTY" labels.
 */
import type { Run } from '../engine/run';
import { EDITIONS } from '../engine/artifacts';
import { ABILITIES } from '../engine/abilities';
import { PAL, mix } from '../render/palette';
import { drawText } from './pixel-font';
import { inRect, panel, type Rect } from './kit';
import { detailLines, editionColor, infoFor } from './catalog-info';
import type { OfferKind } from '../engine/types';

export const CART_W = 30;
export const CART_H = 22;
const GAP = 4;
const CHIP_W = 30;
const CHIP_H = 22;
const ABILITY_KEYS = ['Q', 'W', 'E'];

export interface Hover {
  kind: OfferKind;
  id: string;
  rect: Rect;
  /** Sell value, shown in sell mode. */
  sell?: number;
}

export interface RigHooks {
  /** The row was reordered: re-preview. */
  onReorder(): void;
  /** An ability chip was pressed. */
  onAbility(id: string): void;
  /** In sell mode, an owned item was clicked. */
  onSell?(kind: OfferKind, id: string): void;
}

interface Drag { from: number; startX: number; x: number; moved: boolean; }

export class RigView {
  /** Where the rail starts (left edge) and the chips start. Set by layout. */
  rail = { x: 0, y: 0 };
  chips = { x: 0, y: 0 };
  sellMode = false;
  /** The "RIG → RESOLVES LEFT TO RIGHT" caption (a hint; settings can hide it). */
  showLabels = true;
  /** Disable interaction (during a payout). */
  locked = false;
  hover: Hover | null = null;
  private drag: Drag | null = null;
  private pulse = new Map<string, number>();

  constructor(private run: () => Run | null, private hooks: RigHooks) {}

  get railWidth(): number {
    const run = this.run();
    const slots = run ? Math.max(run.artifactSlots, run.state.artifacts.length) : 0;
    return slots * (CART_W + GAP) - GAP;
  }

  /** Light up a cartridge as it pays out. */
  flash(id: string): void { this.pulse.set(id, 1); }

  private cartRect(i: number): Rect {
    return { x: this.rail.x + i * (CART_W + GAP), y: this.rail.y, w: CART_W, h: CART_H };
  }

  private chipRect(i: number): Rect {
    return { x: this.chips.x + i * (CHIP_W + GAP), y: this.chips.y, w: CHIP_W, h: CHIP_H };
  }

  /** Screen centre of an artifact's cartridge (payout flights start here). */
  cartridgeCenter(id: string): { x: number; y: number } | null {
    const run = this.run();
    const i = run?.state.artifacts.indexOf(id) ?? -1;
    if (i < 0) return null;
    const r = this.cartRect(i);
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  }

  update(dt: number): void {
    for (const [k, v] of this.pulse) {
      if (v - dt * 3 <= 0) this.pulse.delete(k);
      else this.pulse.set(k, v - dt * 3);
    }
  }

  draw(ctx: CanvasRenderingContext2D, time: number, opts: { abilities?: boolean } = {}): void {
    const run = this.run();
    if (!run) return;
    const s = run.state;
    const slots = Math.max(run.artifactSlots, s.artifacts.length);
    if (slots > 0 && this.showLabels) {
      drawText(ctx, 'RIG', this.rail.x, this.rail.y - 9, { color: PAL.gun4, shadow: null });
      drawText(ctx, '→ RESOLVES LEFT TO RIGHT', this.rail.x + this.railWidth, this.rail.y - 9, { color: PAL.gun4, align: 'right', shadow: null });
    }
    for (let i = 0; i < slots; i++) {
      const r = this.cartRect(i);
      ctx.fillStyle = 'rgba(11,10,18,0.7)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = PAL.gun2;
      ctx.fillRect(r.x, r.y + r.h - 2, r.w, 2);
      ctx.fillRect(r.x + 4, r.y + 3, r.w - 8, 1);
    }
    s.artifacts.forEach((id, i) => {
      if (this.drag?.from === i && this.drag.moved) return;
      this.drawCart(ctx, id, this.cartRect(i), time);
    });
    if (this.drag?.moved) {
      const id = s.artifacts[this.drag.from];
      const r = { ...this.cartRect(this.drag.from), x: Math.round(this.drag.x - CART_W / 2), y: this.rail.y - 4 };
      const to = this.dropIndex();
      const slot = this.cartRect(to);
      ctx.fillStyle = PAL.lime;
      ctx.fillRect(slot.x - 3, slot.y - 2, 1, slot.h + 4);
      this.drawCart(ctx, id, r, time);
    }

    if (opts.abilities !== false && s.abilities.length) {
      s.abilities.forEach((id, i) => this.drawChip(ctx, id, this.chipRect(i), i, time));
    }
  }

  private drawCart(ctx: CanvasRenderingContext2D, id: string, r: Rect, time: number): void {
    const run = this.run()!;
    const info = infoFor('artifact', id);
    const p = this.pulse.get(id) ?? 0;
    const hovered = this.hover?.kind === 'artifact' && this.hover.id === id;
    const body = mix(PAL.gun3, info.color, 0.25 + p * 0.5);
    const y = r.y - Math.round(p * 3);
    // A cartridge: label window, grip ridges, contact pins along the bottom.
    ctx.fillStyle = PAL.void;
    ctx.fillRect(r.x, y + 1, r.w, r.h);
    ctx.fillStyle = hovered ? mix(body, '#ffffff', 0.15) : body;
    ctx.fillRect(r.x, y, r.w, r.h - 2);
    ctx.fillStyle = mix(body, '#ffffff', 0.25);
    ctx.fillRect(r.x + 1, y, r.w - 2, 1);
    ctx.fillStyle = mix(PAL.void, info.color, 0.2);
    ctx.fillRect(r.x + 3, y + 3, r.w - 6, 11);
    drawText(ctx, info.label, r.x + r.w / 2, y + 5, { color: info.color, align: 'center', shadow: null });
    ctx.fillStyle = PAL.amber;
    for (let px = r.x + 4; px < r.x + r.w - 3; px += 3) ctx.fillRect(px, y + r.h - 4, 2, 2);
    const ed = run.state.editions[id];
    if (ed && EDITIONS[ed]) {
      ctx.fillStyle = editionColor(ed);
      ctx.fillRect(r.x, y, 3, r.h - 2);
      if (ed === 'prismatic') {
        ctx.fillStyle = ['#ff4fa3', '#ffb63d', '#a6ff4d', '#47e5ff'][Math.floor(time * 6) % 4];
        ctx.fillRect(r.x, y + Math.floor(time * 20) % (r.h - 2), 3, 2);
      }
    }
    if (this.sellMode && hovered) {
      ctx.strokeStyle = PAL.red;
      ctx.strokeRect(r.x - 1.5, y - 1.5, r.w + 3, r.h + 1);
    }
  }

  private drawChip(ctx: CanvasRenderingContext2D, id: string, r: Rect, i: number, time: number): void {
    const run = this.run()!;
    const info = infoFor('ability', id);
    const charges = run.state.charges[id] ?? 0;
    const usable = charges > 0 && run.state.phase === 'manip' && !this.locked;
    const hovered = this.hover?.kind === 'ability' && this.hover.id === id;
    panel(ctx, r, { fill: usable ? mix(PAL.void, info.color, hovered ? 0.35 : 0.2) : PAL.gun1, edge: usable ? info.color : PAL.gun3 });
    drawText(ctx, info.label, r.x + r.w / 2, r.y + 4, { color: usable ? info.color : PAL.gun4, align: 'center', shadow: null });
    drawText(ctx, ABILITY_KEYS[i] ?? '', r.x + 3, r.y + r.h - 9, { color: PAL.gun4, shadow: null });
    const max = ABILITIES[id]?.charges ?? 1;
    for (let c = 0; c < max; c++) {
      ctx.fillStyle = c < charges ? PAL.amber : PAL.gun3;
      ctx.fillRect(r.x + r.w - 5 - c * 4, r.y + r.h - 6, 3, 3);
    }
    if (usable && hovered) {
      const a = 0.5 + 0.5 * Math.sin(time * 8);
      ctx.strokeStyle = `rgba(71,229,255,${a.toFixed(2)})`;
      ctx.strokeRect(r.x - 1.5, r.y - 1.5, r.w + 3, r.h + 3);
    }
  }

  private dropIndex(): number {
    const run = this.run();
    if (!run || !this.drag) return 0;
    const n = run.state.artifacts.length;
    const i = Math.round((this.drag.x - this.rail.x - CART_W / 2) / (CART_W + GAP));
    return Math.max(0, Math.min(n - 1, i));
  }

  /** Update hover (and drag). */
  pointerMove(x: number, y: number): void {
    const run = this.run();
    this.hover = null;
    if (!run) return;
    if (this.drag) {
      this.drag.x = x;
      if (Math.abs(x - this.drag.startX) > 3) this.drag.moved = true;
      return;
    }
    run.state.artifacts.forEach((id, i) => {
      const r = this.cartRect(i);
      if (inRect(r, x, y)) this.hover = { kind: 'artifact', id, rect: r };
    });
    run.state.abilities.forEach((id, i) => {
      const r = this.chipRect(i);
      if (inRect(r, x, y)) this.hover = { kind: 'ability', id, rect: r };
    });
  }

  /** Returns true if the rig took the press. */
  pointerDown(x: number, y: number): boolean {
    const run = this.run();
    if (!run || this.locked) return false;
    const i = run.state.artifacts.findIndex((_, k) => inRect(this.cartRect(k), x, y));
    if (i >= 0) {
      this.drag = { from: i, startX: x, x, moved: false };
      return true;
    }
    const a = run.state.abilities.findIndex((_, k) => inRect(this.chipRect(k), x, y));
    if (a >= 0) {
      const id = run.state.abilities[a];
      if (this.sellMode) this.hooks.onSell?.('ability', id);
      else this.hooks.onAbility(id);
      return true;
    }
    return false;
  }

  pointerUp(): boolean {
    const run = this.run();
    const d = this.drag;
    this.drag = null;
    if (!run || !d) return false;
    if (!d.moved) {
      if (this.sellMode) this.hooks.onSell?.('artifact', run.state.artifacts[d.from]);
      return true;
    }
    const to = this.dropIndex();
    if (to !== d.from && run.moveArtifact(d.from, to)) this.hooks.onReorder();
    return true;
  }

  get dragging(): boolean { return !!this.drag?.moved; }

  /** Keyboard: Q/W/E fire abilities. */
  key(k: string): boolean {
    const run = this.run();
    if (!run || this.locked) return false;
    const i = ABILITY_KEYS.indexOf(k.toUpperCase());
    if (i < 0 || !run.state.abilities[i]) return false;
    this.hooks.onAbility(run.state.abilities[i]);
    return true;
  }

  tooltipLines(): { title: string; color: string; lines: { text: string; color: string }[] } | null {
    const run = this.run();
    if (!this.hover || !run || this.drag?.moved) return null;
    const info = infoFor(this.hover.kind, this.hover.id);
    const lines = [{ text: info.desc, color: PAL.bone }, ...detailLines(this.hover.kind, this.hover.id, run.state)];
    if (this.hover.kind === 'artifact' && !this.sellMode) lines.push({ text: 'DRAG TO REORDER', color: PAL.gun4 });
    if (this.hover.kind === 'ability' && !this.sellMode) lines.push({ text: `CLICK OR ${ABILITY_KEYS[run.state.abilities.indexOf(this.hover.id)]} TO USE`, color: PAL.gun4 });
    return { title: info.name, color: info.color, lines };
  }
}

/** A tooltip panel near a rect, kept on screen. Shared by rig and market. */
export function drawTooltip(
  ctx: CanvasRenderingContext2D, anchor: Rect, vw: number, vh: number,
  tip: { title: string; color: string; lines: { text: string; color: string }[] },
  wrapFn: (text: string, width: number) => string[],
): void {
  const w = 170;
  const body = tip.lines.flatMap(l => wrapFn(l.text, w - 10).map(t => ({ text: t, color: l.color })));
  const h = 16 + body.length * 9 + 4;
  let x = Math.round(anchor.x + anchor.w / 2 - w / 2);
  let y = anchor.y - h - 6;
  if (y < 4) y = anchor.y + anchor.h + 6;
  x = Math.max(4, Math.min(vw - w - 4, x));
  y = Math.max(4, Math.min(vh - h - 4, y));
  panel(ctx, { x, y, w, h }, { fill: PAL.void, edge: tip.color });
  drawText(ctx, tip.title, x + 5, y + 4, { color: tip.color });
  body.forEach((l, i) => drawText(ctx, l.text, x + 5, y + 16 + i * 9, { color: l.color }));
}
