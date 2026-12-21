/**
 * The rig: the installed artifacts, standing in the rig dock's bays on the
 * desk (render/bench/rig-dock.ts), and the ability chips.
 *
 * The artifact row is the game's best decision, so it is physical: drag an
 * artifact along the dock to reorder it, and the damage preview re-runs the
 * moment it drops. Bays resolve left to right, so a +Mult artifact is only
 * multiplied by the ×Mult artifacts to its right.
 *
 * The 3D world draws the artifacts, and the dock itself says how many slots
 * there are and which way it resolves (no text: Boot Camp teaches both). This
 * view is their input: hover brackets, drag, sell. It gets their screen
 * geometry from a RigGeometry, so it never knows a camera.
 */
import type { Run } from '../engine/run';
import { ABILITIES } from '../engine/abilities';
import { PAL, mix } from '../render/palette';
import { drawText } from './pixel-font';
import { inRect, panel, type Rect } from './kit';
import { detailLines, infoFor } from './catalog-info';
import type { OfferKind } from '../engine/types';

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
  /** Tried to drag an artifact while the rig is locked (the dice are out). */
  onLocked?(): void;
}

/** Where the dock's artifacts are on screen (virtual px), as the world projects them. */
export interface RigGeometry {
  /** Each installed artifact, in rig order. */
  items(): (Rect & { id: string })[];
  /** Every bay centre's x, left to right. */
  bays(): number[];
  /** The dock, with room for its artifacts. */
  dock(): Rect;
}

interface Drag { from: number; startX: number; x: number; moved: boolean; locked: boolean; denied: boolean }

export class RigView {
  /** Where the ability chips start. Set by layout. */
  chips = { x: 0, y: 0 };
  sellMode = false;
  /** Disable interaction (during a payout). */
  locked = false;
  hover: Hover | null = null;
  private drag: Drag | null = null;

  constructor(private run: () => Run | null, private hooks: RigHooks, private geo: RigGeometry) {}

  private chipRect(i: number): Rect {
    return { x: this.chips.x + i * (CHIP_W + GAP), y: this.chips.y, w: CHIP_W, h: CHIP_H };
  }

  /** The drag in progress, for the world to preview: which artifact, where, and where it would land. */
  get dragPreview(): { from: number; screenX: number; to: number } | null {
    return this.drag?.moved ? { from: this.drag.from, screenX: this.drag.x, to: this.dropIndex() } : null;
  }

  /** The artifact under the cursor (not while dragging). */
  get hoveredArtifact(): string | null {
    return this.hover?.kind === 'artifact' && !this.drag?.moved ? this.hover.id : null;
  }

  update(_dt: number): void { /* the dock animates itself */ }

  draw(ctx: CanvasRenderingContext2D, time: number, opts: { abilities?: boolean } = {}): void {
    const run = this.run();
    if (!run) return;
    const s = run.state;
    // Brackets on the artifact under the cursor: cyan to inspect, red to sell.
    const h = this.hoveredArtifact ? this.geo.items().find(r => r.id === this.hoveredArtifact) : null;
    if (h) brackets(ctx, h, this.sellMode ? PAL.red : PAL.cyan, 0.8 + 0.2 * Math.sin(time * 6));
    if (this.drag?.moved) {
      const xs = this.geo.bays();
      const to = this.dropIndex();
      const items = this.geo.items();
      const ref = items[0];
      if (ref && xs[to] !== undefined) {
        ctx.fillStyle = PAL.lime;
        ctx.fillRect(Math.round(xs[to]) - 6, ref.y + ref.h + 2, 12, 2);
      }
    }

    if (opts.abilities !== false && s.abilities.length) {
      s.abilities.forEach((id, i) => this.drawChip(ctx, id, this.chipRect(i), i, time));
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

  /** The filled bay nearest screen x: where a dragged artifact would land. */
  private dropIndex(px = this.drag?.x ?? 0): number {
    const n = this.run()?.state.artifacts.length ?? 0;
    const xs = this.geo.bays().slice(0, n);
    let best = 0;
    xs.forEach((x, i) => { if (Math.abs(x - px) < Math.abs(xs[best] - px)) best = i; });
    return Math.max(0, Math.min(n - 1, best));
  }

  /** Update hover (and drag). */
  pointerMove(x: number, y: number): void {
    const run = this.run();
    this.hover = null;
    if (!run) return;
    if (this.drag) {
      this.drag.x = x;
      if (Math.abs(x - this.drag.startX) > 3) {
        if (!this.drag.locked) this.drag.moved = true;
        else if (!this.drag.denied) { this.drag.denied = true; this.hooks.onLocked?.(); }
      }
      return;
    }
    for (const r of this.geo.items()) if (inRect(r, x, y)) this.hover = { kind: 'artifact', id: r.id, rect: r };
    run.state.abilities.forEach((id, i) => {
      const r = this.chipRect(i);
      if (inRect(r, x, y)) this.hover = { kind: 'ability', id, rect: r };
    });
  }

  /** Returns true if the rig took the press. */
  pointerDown(x: number, y: number): boolean {
    const run = this.run();
    if (!run || this.locked) return false;
    const hit = this.geo.items().find(r => inRect(r, x, y));
    const i = hit ? run.state.artifacts.indexOf(hit.id) : -1;
    if (i >= 0) {
      this.drag = { from: i, startX: x, x, moved: false, locked: !this.sellMode && !run.canReorder, denied: false };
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
    const to = this.dropIndex(d.x);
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
    if (this.hover.kind === 'artifact' && !this.sellMode) {
      const i = run.state.artifacts.indexOf(this.hover.id);
      lines.push(run.canReorder
        ? { text: `BAY ${i + 1} · DRAG TO REORDER`, color: PAL.gun4 }
        : { text: `BAY ${i + 1} · LOCKED TILL NEXT NODE`, color: PAL.amber });
    }
    if (this.hover.kind === 'ability' && !this.sellMode) lines.push({ text: `CLICK OR ${ABILITY_KEYS[run.state.abilities.indexOf(this.hover.id)]} TO USE`, color: PAL.gun4 });
    return { title: info.name, color: info.color, lines };
  }
}

/** Corner brackets around a rect, like the dice's hover marker. */
export function brackets(ctx: CanvasRenderingContext2D, r: Rect, color: string, alpha = 1): void {
  const L = Math.max(3, Math.min(7, Math.round(Math.min(r.w, r.h) / 4)));
  const x0 = Math.round(r.x) - 2, y0 = Math.round(r.y) - 2, x1 = Math.round(r.x + r.w) + 1, y1 = Math.round(r.y + r.h) + 1;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = color;
  for (const [x, y, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) {
    ctx.fillRect(dx > 0 ? x : x - L + 1, y, L, 1);
    ctx.fillRect(x, dy > 0 ? y : y - L + 1, 1, L);
  }
  ctx.restore();
}

/** A tooltip panel near a rect, kept on screen. Shared by rig and market. */
export function drawTooltip(
  ctx: CanvasRenderingContext2D, anchor: Rect, vw: number, vh: number,
  tip: { title: string; color: string; lines: { text: string; color: string }[] },
  wrapFn: (text: string, width: number) => string[],
  /** Open downward (for things near the top of the play area, like the rig dock). */
  below = false,
): void {
  const w = 170;
  const body = tip.lines.flatMap(l => wrapFn(l.text, w - 10).map(t => ({ text: t, color: l.color })));
  const h = 16 + body.length * 9 + 4;
  let x = Math.round(anchor.x + anchor.w / 2 - w / 2);
  let y = below ? anchor.y + anchor.h + 12 : anchor.y - h - 6;
  if (!below && y < 4) y = anchor.y + anchor.h + 6;
  if (below && y + h > vh - 4) y = anchor.y - h - 6;
  x = Math.max(4, Math.min(vw - w - 4, x));
  y = Math.max(4, Math.min(vh - h - 4, y));
  panel(ctx, { x, y, w, h }, { fill: PAL.void, edge: tip.color });
  drawText(ctx, tip.title, x + 5, y + 4, { color: tip.color });
  body.forEach((l, i) => drawText(ctx, l.text, x + 5, y + 16 + i * 9, { color: l.color }));
}
