/**
 * The black market: a full scene between nodes, not a popup over the board.
 *
 * Offers are cards (click or 1–5 to buy). The camera leans in over the rig
 * dock, which shows through a window under the cards: a bought artifact drops
 * into its bay right there, the row can be dragged into a new order, and in
 * SELL mode anything you own can be clicked away. Your dice and abilities sit
 * in the bottom bar. Leaving is one press: JACK IN (Space).
 */
import type { Run } from '../engine/run';
import { DICE } from '../engine/dice';
import { artifactLife, dieLife, sellValueOf } from '../engine/market';
import type { Offer, OfferKind } from '../engine/types';
import { EDITIONS } from '../engine/artifacts';
import { PAL, mix } from '../render/palette';
import { styleFor } from '../render/die-styles';
import { drawText, wrap } from './pixel-font';
import { Button, inRect, panel, type Rect } from './kit';
import { KIND_COLORS, KIND_NAMES, detailLines, dieLines, editionColor, infoFor } from './catalog-info';
import { drawTooltip, RigView, type RigGeometry } from './rig-view';

export interface MarketHooks {
  onBuy(index: number): void;
  onRefresh(): void;
  onSell(kind: OfferKind, id: string): void;
  onLeave(): void;
  onReorder(): void;
}

const CARD_W = 100;
const CARD_H = 124;

export class MarketView {
  readonly rig: RigView;
  private cards: Rect[] = [];
  private diceRects: { id: number; rect: Rect }[] = [];
  private hoverCard = -1;
  private hoverDie = -1;
  private message: { text: string; color: string; t: number } | null = null;
  private t = 0;
  readonly bRefresh: Button;
  readonly bSell: Button;
  readonly bLeave: Button;

  /** `geo`: the dock now; `settled`: the dock once the market camera has arrived (layout uses it, so nothing jumps while the camera moves). */
  constructor(
    private run: () => Run | null, private hooks: MarketHooks, private geo: RigGeometry, private settled: () => Rect,
    /** A rendered picture of an artifact's desk object, for its card. */
    private icon?: (id: string, edition: string | null) => CanvasImageSource,
  ) {
    this.rig = new RigView(run, {
      onReorder: () => hooks.onReorder(),
      onAbility: () => { /* abilities are not used in the market */ },
      onSell: (kind, id) => hooks.onSell(kind, id),
    }, geo);
    this.bRefresh = new Button('REFRESH', () => hooks.onRefresh(), 'secondary', 'R', PAL.amber);
    this.bSell = new Button('SELL', () => this.toggleSell(), 'secondary', 'S', PAL.red);
    this.bLeave = new Button('JACK IN', () => hooks.onLeave(), 'primary', 'SPACE', PAL.lime);
  }

  get buttons(): Button[] { return [this.bRefresh, this.bSell, this.bLeave]; }

  open(): void {
    this.t = 0;
    this.message = null;
    this.rig.sellMode = false;
  }

  toggleSell(): void {
    this.rig.sellMode = !this.rig.sellMode;
    this.say(this.rig.sellMode ? 'SELL MODE: CLICK ANYTHING YOU OWN' : 'SELL MODE OFF', this.rig.sellMode ? PAL.red : PAL.dust);
  }

  say(text: string, color: string = PAL.bone): void {
    this.message = { text, color, t: 0 };
  }

  update(dt: number): void {
    this.t += dt;
    if (this.message) this.message.t += dt;
    this.rig.update(dt);
  }

  private layout(w: number, h: number, offers: Offer[]): void {
    const portrait = w < 540;
    const gap = portrait ? 6 : 8;
    const dock = this.settled();
    // Cards fill the space above the dock window, leaving a line for the RIG label.
    const cardsBottom = Math.max(40 + 60, dock.y - 24);
    if (portrait && offers.length > 3) {
      // Two compact rows on narrow portrait screens so cards never clip off-edge.
      const cols = Math.ceil(offers.length / 2);
      const cw = Math.min(CARD_W, Math.floor((w - 20 - gap * (cols - 1)) / cols));
      const ch = Math.max(70, Math.min(108, Math.floor((cardsBottom - 40 - gap) / 2)));
      this.cards = offers.map((_, i) => {
        const row = i < cols ? 0 : 1;
        const col = row === 0 ? i : i - cols;
        const inRow = row === 0 ? cols : offers.length - cols;
        const rowW = inRow * cw + (inRow - 1) * gap;
        const rx0 = Math.round((w - rowW) / 2);
        return { x: rx0 + col * (cw + gap), y: 40 + row * (ch + gap), w: cw, h: ch };
      });
    } else {
      const cw = offers.length ? Math.min(CARD_W, Math.floor((w - 20 - gap * (offers.length - 1)) / offers.length)) : CARD_W;
      const ch = Math.max(80, Math.min(CARD_H, cardsBottom - 40));
      const total = offers.length * cw + Math.max(0, offers.length - 1) * gap;
      const x0 = Math.round((w - total) / 2);
      this.cards = offers.map((_, i) => ({ x: x0 + i * (cw + gap), y: 40, w: cw, h: ch }));
    }

    const by = h - 40;
    const leaveW = portrait ? 96 : 120;
    const refW = portrait ? 84 : 96;
    const sellW = portrait ? 58 : 72;
    this.bLeave.layout(w - 12 - leaveW, by, leaveW, 30);
    this.bRefresh.layout(12, by, refW, 30);
    this.bSell.layout(12 + refW + 6, by, sellW, 30);

    // Your dice and abilities: in the bottom bar between the buttons when they fit, else under the dock.
    const run = this.run();
    const dice = run?.state.dice ?? [];
    const diceW = dice.length * 16 - 2;
    const abilitiesW = (run?.state.abilities.length ?? 0) * 34;
    const rowW = diceW + (abilitiesW ? abilitiesW + 20 : 0);
    const barL = 12 + refW + 6 + sellW + 12;
    const barR = w - 12 - leaveW - 12;
    if (rowW <= barR - barL) {
      const rowX = Math.round((barL + barR - rowW) / 2);
      this.diceRects = dice.map((d, i) => ({ id: d.id, rect: { x: rowX + i * 16, y: by + 10, w: 14, h: 14 } }));
      this.rig.chips = { x: rowX + diceW + 20, y: by + 6 };
    } else {
      const dieY = dock.y + dock.h + 26;
      if (abilitiesW && diceW + abilitiesW + 20 > w - 24) {
        this.diceRects = dice.map((d, i) => ({ id: d.id, rect: { x: Math.round((w - diceW) / 2) + i * 16, y: dieY + 4, w: 14, h: 14 } }));
        this.rig.chips = { x: Math.round((w - abilitiesW) / 2), y: dieY + 32 };
      } else {
        const rowX = Math.round((w - rowW) / 2);
        this.diceRects = dice.map((d, i) => ({ id: d.id, rect: { x: rowX + i * 16, y: dieY + 4, w: 14, h: 14 } }));
        this.rig.chips = { x: rowX + diceW + 20, y: dieY };
      }
    }
  }

  /** The bottom of the dock window: GHOST's Boot Camp box stays below it. */
  get dockBottom(): number { const d = this.settled(); return d.y + d.h; }

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, time: number): void {
    const run = this.run();
    if (!run) return;
    const s = run.state;
    const enter = Math.min(1, this.t * 4);
    this.layout(w, h, s.shop);

    // Dim the room, but leave a window over the rig dock: the artifacts are the point.
    const live = this.geo.dock();
    const pad = 8;
    const win = { x: Math.max(0, live.x - pad), y: Math.max(0, live.y - pad), w: Math.min(w, live.w + pad * 2), h: live.h + pad * 2 + 10 };
    ctx.fillStyle = `rgba(11,10,18,${(0.86 * enter).toFixed(2)})`;
    ctx.fillRect(0, 0, w, win.y);
    ctx.fillRect(0, win.y + win.h, w, h - win.y - win.h);
    ctx.fillRect(0, win.y, win.x, win.h);
    ctx.fillRect(win.x + win.w, win.y, w - win.x - win.w, win.h);
    ctx.fillStyle = `rgba(11,10,18,${(0.18 * enter).toFixed(2)})`;
    ctx.fillRect(win.x, win.y, win.w, win.h);
    ctx.globalAlpha = enter;
    ctx.fillStyle = PAL.gun2;
    ctx.fillRect(win.x, win.y, win.w, 1);
    ctx.fillRect(win.x, win.y + win.h - 1, win.w, 1);
    drawText(ctx, 'BLACK MARKET', 12, 10, { color: PAL.amber, scale: 2 });
    drawText(ctx, `${run.corp.name} · AFTER NODE ${s.node}`, 12, 27, { color: PAL.dust });
    drawText(ctx, `◆ ${s.scrap}`, w - 12, 10, { color: PAL.amber, scale: 2, align: 'right' });
    drawText(ctx, 'DATA SCRAP', w - 12, 27, { color: PAL.dust, align: 'right' });

    s.shop.forEach((offer, i) => this.drawCard(ctx, offer, this.cards[i], i, run));
    if (!s.shop.length) drawText(ctx, 'NOTHING LEFT TO SELL YOU.', w / 2, 90, { color: PAL.dust, align: 'center' });

    // Your rig: the dock shows through the window.
    this.rig.draw(ctx, time);
    this.diceRects.forEach(({ id, rect }, i) => {
      const die = s.dice.find(d => d.id === id);
      if (!die) return;
      const st = styleFor(die.type);
      const hov = i === this.hoverDie;
      ctx.fillStyle = PAL.void;
      ctx.fillRect(rect.x + 1, rect.y + 1, rect.w, rect.h);
      ctx.fillStyle = hov ? mix(st.body, '#ffffff', 0.2) : st.body;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.fillStyle = st.ink;
      ctx.fillRect(rect.x + 6, rect.y + 6, 2, 2);
      if (this.rig.sellMode && hov) { ctx.strokeStyle = PAL.red; ctx.strokeRect(rect.x - 1.5, rect.y - 1.5, rect.w + 3, rect.h + 3); }
    });
    if (this.diceRects.length) {
      const first = this.diceRects[0].rect;
      drawText(ctx, `DICE ${s.dice.length}/8`, first.x, first.y - 12, { color: PAL.gun4, shadow: null });
    }
    if (s.abilities.length) drawText(ctx, `ABILITIES ${s.abilities.length}/3`, this.rig.chips.x, this.rig.chips.y - 8, { color: PAL.gun4, shadow: null });

    this.bRefresh.label = `REFRESH ${run.refreshCost}`;
    this.bRefresh.enabled = s.scrap >= run.refreshCost;
    this.bSell.variant = this.rig.sellMode ? 'danger' : 'secondary';
    this.bLeave.pulse = 1;
    for (const b of this.buttons) b.draw(ctx, time);

    if (this.message && this.message.t < 2.5) {
      const a = this.message.t > 2 ? 1 - (this.message.t - 2) / 0.5 : 1;
      // Just under the dock.
      const d = this.geo.dock();
      drawText(ctx, this.message.text, d.x + d.w / 2, d.y + d.h + 2, { color: this.message.color, align: 'center', alpha: a });
    }
    ctx.globalAlpha = 1;

    // Tooltips last, on top of everything.
    const wrapFn = (t: string, width: number) => wrap(t, width);
    const rigTip = this.rig.tooltipLines();
    if (rigTip && this.rig.hover) {
      const extra = this.rig.sellMode && this.rig.hover.kind !== 'die'
        ? [{ text: `SELL FOR ◆ ${sellValueOf(s, this.rig.hover.kind, this.rig.hover.id, this.rig.hover.kind === 'artifact' ? s.editions[this.rig.hover.id] ?? null : null, this.rig.hover.kind === 'artifact' ? artifactLife(s, this.rig.hover.id) : 1)}`, color: PAL.red }] : [];
      drawTooltip(ctx, this.rig.hover.rect, w, h, { ...rigTip, lines: [...rigTip.lines, ...extra] }, wrapFn);
    } else if (this.hoverDie >= 0) {
      const { id, rect } = this.diceRects[this.hoverDie];
      const die = s.dice.find(d => d.id === id);
      if (die) {
        const info = infoFor('die', die.type);
        const lines: { text: string; color: string }[] = [{ text: info.desc, color: PAL.bone }, ...dieLines(die)];
        if (this.rig.sellMode) lines.push({ text: `SELL FOR ◆ ${sellValueOf(s, 'die', die.type, null, dieLife(die))}`, color: PAL.red });
        drawTooltip(ctx, rect, w, h, { title: info.name, color: info.color, lines }, wrapFn);
      }
    }
  }

  private drawCard(ctx: CanvasRenderingContext2D, offer: Offer, r: Rect, i: number, run: Run): void {
    const info = infoFor(offer.kind, offer.id);
    const hov = i === this.hoverCard && !offer.sold;
    const y = r.y - (hov ? 3 : 0);
    const afford = run.state.scrap >= offer.price;
    const refusal = offer.sold ? null : run.buyCheck(i);
    panel(ctx, { x: r.x, y, w: r.w, h: r.h }, {
      fill: offer.sold ? PAL.gun1 : mix(PAL.gun1, KIND_COLORS[offer.kind], 0.06),
      edge: offer.sold ? PAL.gun2 : hov ? KIND_COLORS[offer.kind] : mix(PAL.gun3, info.color, 0.4),
    });
    drawText(ctx, KIND_NAMES[offer.kind], r.x + 5, y + 5, { color: KIND_COLORS[offer.kind], shadow: null });
    drawText(ctx, String(i + 1), r.x + r.w - 5, y + 5, { color: PAL.gun4, align: 'right', shadow: null });
    // Icon: the artifact's desk object, a die swatch, or a chip.
    const ix = r.x + 5;
    const iy = y + 16;
    const pic = offer.kind === 'artifact' ? this.icon?.(offer.id, offer.edition ?? null) : undefined;
    let nameX = r.x + 27;
    if (pic) {
      ctx.fillStyle = mix(PAL.void, info.color, 0.12);
      ctx.fillRect(ix - 1, iy - 3, 28, 28);
      ctx.drawImage(pic, ix, iy - 2, 26, 26);
      nameX = r.x + 35;
    } else if (offer.kind === 'die') {
      const st = styleFor(offer.id);
      ctx.fillStyle = st.edge; ctx.fillRect(ix, iy, 18, 18);
      ctx.fillStyle = st.body; ctx.fillRect(ix + 1, iy + 1, 16, 16);
      drawText(ctx, String(DICE[offer.id]?.iconFace ?? DICE[offer.id]?.faces ?? 6), ix + 9, iy + 6, { color: st.ink, align: 'center', shadow: null });
    } else {
      ctx.fillStyle = mix(PAL.gun3, info.color, 0.35); ctx.fillRect(ix, iy, 18, 18);
      ctx.fillStyle = PAL.void; ctx.fillRect(ix + 2, iy + 3, 14, 9);
      drawText(ctx, info.label, ix + 9, iy + 4, { color: info.color, align: 'center', shadow: null });
    }
    const nameLines = wrap(info.name, r.x + r.w - 4 - nameX);
    nameLines.slice(0, 2).forEach((l, k) => drawText(ctx, l, nameX, iy + 1 + k * 9, { color: info.color }));
    let ty = iy + (pic ? 28 : 24);
    if (offer.edition && EDITIONS[offer.edition]) {
      const ec = editionColor(offer.edition);
      panel(ctx, { x: r.x + 5, y: ty - 2, w: r.w - 10, h: 11 }, { fill: mix(PAL.void, ec, 0.2), edge: ec, shadow: false });
      drawText(ctx, EDITIONS[offer.edition].name, r.x + r.w / 2, ty, { color: ec, align: 'center', shadow: null });
      ty += 13;
    }
    // As many lines as fit above the price (the tooltip has the rest).
    const room = Math.max(1, Math.floor((y + r.h - 18 - ty) / 9));
    const desc = wrap(info.desc, r.w - 10);
    const lines = desc.length > room ? [...desc.slice(0, room - 1), desc[room - 1].replace(/\W*\w*$/, '') + '..'] : desc;
    lines.forEach((l, k) => drawText(ctx, l, r.x + 5, ty + k * 9, { color: PAL.dust, shadow: null }));
    const priceColor = offer.sold ? PAL.gun4 : !afford ? PAL.red : PAL.amber;
    drawText(ctx, offer.sold ? 'SOLD' : `◆ ${offer.price}`, r.x + 5, y + r.h - 14, { color: priceColor, scale: 1 });
    if (!offer.sold && refusal && refusal !== 'scrap') {
      drawText(ctx, refusal === 'artifact-slots' ? 'NO SLOT' : refusal === 'dice-full' ? 'POOL FULL' : refusal === 'abilities-full' ? 'NO ROOM' : '', r.x + r.w - 5, y + r.h - 14, { color: PAL.red, align: 'right', shadow: null });
    }
    if (offer.sold) {
      ctx.save();
      ctx.globalAlpha *= 0.5;
      ctx.fillStyle = PAL.void;
      ctx.fillRect(r.x + 1, y + 1, r.w - 2, r.h - 2);
      ctx.restore();
    }
  }

  // ---- input ----

  pointerMove(x: number, y: number): void {
    const run = this.run();
    this.hoverCard = this.cards.findIndex((r, i) => inRect(r, x, y) && !run?.state.shop[i]?.sold);
    this.hoverDie = this.diceRects.findIndex(d => inRect(d.rect, x, y));
    this.rig.pointerMove(x, y);
  }

  pointerDown(x: number, y: number): boolean {
    if (this.rig.pointerDown(x, y)) return true;
    const card = this.cards.findIndex(r => inRect(r, x, y));
    if (card >= 0) { this.hooks.onBuy(card); return true; }
    const die = this.diceRects.find(d => inRect(d.rect, x, y));
    if (die) {
      if (this.rig.sellMode) this.hooks.onSell('die', String(die.id));
      else this.say('TURN ON SELL MODE TO SELL A DIE', PAL.dust);
      return true;
    }
    return false;
  }

  pointerUp(): boolean { return this.rig.pointerUp(); }

  key(k: string): boolean {
    if (/^[1-5]$/.test(k)) { this.hooks.onBuy(Number(k) - 1); return true; }
    if (k === 'r' || k === 'R') { this.hooks.onRefresh(); return true; }
    if (k === 's' || k === 'S') { this.toggleSell(); return true; }
    if (k === ' ' || k === 'Enter') { this.hooks.onLeave(); return true; }
    if (k === 'Escape' && this.rig.sellMode) { this.toggleSell(); return true; }
    return false;
  }

  /** Detail tooltip for a hovered offer card (drawn by draw()). */
  drawOfferTooltip(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const run = this.run();
    if (!run || this.hoverCard < 0 || this.rig.hover) return;
    const offer = run.state.shop[this.hoverCard];
    if (!offer) return;
    const info = infoFor(offer.kind, offer.id);
    const lines = detailLines(offer.kind, offer.id, run.state, offer.edition);
    if (!lines.length) return;
    drawTooltip(ctx, this.cards[this.hoverCard], w, h, { title: info.name, color: info.color, lines }, (t, width) => wrap(t, width));
  }
}
