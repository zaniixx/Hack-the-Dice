/**
 * The title logo: DICE TILES. "HACK THE" in amber over the four letters of
 * DICE, each stamped into its own bone die and thrown slightly out of line;
 * the I is the die you locked, wearing the same lime brackets a locked die
 * wears in play. Native 1x pixel art (ui/logo-kit.ts) over the live bench,
 * with a soft bloom, cached per size (landscape / compact).
 *
 * Other directions that were tried live in src/dev/logo-concepts.ts
 * (dev/logos.html, or ?logo=N on the dev server).
 */
import { PAL } from '../render/palette';
import { drawText, measure } from './pixel-font';
import { Buf, mask, rgb, stamp } from './logo-kit';

const BONE = rgb('#e8e2d0'), BONE_HI = rgb('#fbf7ea'), BONE_LO = rgb('#b9b2a0');
const INK = rgb('#1c1a26'), INK_HI = rgb('#3a3747'), VOID = rgb('#0b0a12'), AMBER = rgb(PAL.amber);

export const SUBTITLE = 'A DICE ROGUELIKE OF CORPORATE INTRUSION';

export interface BuiltLogo {
  canvas: HTMLCanvasElement;
  w: number;
  h: number;
  /** Named points in the art (tile corners, tile size) for the live layer. */
  anchors: Record<string, { x: number; y: number }>;
}

/** Build the art once per size. */
export function buildTilesLogo(compact: boolean): BuiltLogo {
  const k = compact ? 3 : 5;
  const tile = 11 * k + 4;
  const top = mask('HACK THE', compact ? 2 : 3, compact ? 2 : 3, 1);
  // Thrown, not set: each tile lands a little high or low.
  const stagger = [0, -5, 3, -2].map(v => Math.round((v * k) / 4));
  const word = 'DICE';
  const gap = Math.round(tile * 0.18);
  const w = Math.max(top.w + 4, word.length * tile + (word.length - 1) * gap + 6);
  const tileY = top.h + 10;
  const h = tileY + tile + 12;
  const b = new Buf(w, h);
  stamp(b, top, Math.round((w - top.w) / 2), 1, () => AMBER, { outline: VOID, shadow: { dx: 1, dy: 1, c: VOID } });
  const anchors: BuiltLogo['anchors'] = { tile: { x: tile, y: 0 } };
  [...word].forEach((ch, i) => {
    const tx = 3 + i * (tile + gap), ty = tileY + stagger[i];
    const r = Math.round(tile * 0.16);
    const inside = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= tile || y >= tile) return false;
      const cx = x < r ? r - x : x >= tile - r ? x - (tile - r - 1) : 0;
      const cy = y < r ? r - y : y >= tile - r ? y - (tile - r - 1) : 0;
      return cx * cx + cy * cy <= r * r;
    };
    // Drop shadow first, only where nothing is drawn yet; then the tile over it.
    for (let y = 0; y < tile; y++) for (let x = 0; x < tile; x++) {
      if (inside(x, y) && b.alpha(tx + x + 3, ty + y + 4) === 0) b.set(tx + x + 3, ty + y + 4, VOID, 150);
    }
    for (let y = 0; y < tile; y++) for (let x = 0; x < tile; x++) {
      if (inside(x, y)) b.set(tx + x, ty + y, y < 3 || x < 2 ? BONE_HI : y > tile - 5 || x > tile - 3 ? BONE_LO : BONE);
    }
    for (let y = -1; y <= tile; y++) for (let x = -1; x <= tile; x++) {
      if (inside(x, y)) continue;
      if (inside(x + 1, y) || inside(x - 1, y) || inside(x, y + 1) || inside(x, y - 1)) b.set(tx + x, ty + y, INK);
    }
    const g = mask(ch, k, k, 0);
    stamp(b, g, tx + Math.round((tile - g.w) / 2), ty + Math.round((tile - g.h) / 2), (_x, y) => (y < 2 ? INK_HI : INK));
    // Corner pips: every tile shows a two.
    const p = Math.max(2, Math.round(k * 0.7));
    b.rect(tx + 3, ty + 3, p, p, INK);
    b.rect(tx + tile - 3 - p, ty + tile - 3 - p, p, p, INK);
    anchors[`t${i}`] = { x: tx, y: ty };
  });
  return { canvas: b.canvas(), w, h, anchors };
}

/** The live layer: the locked I's lime brackets, pulsing like the in-game lock marker. */
export function drawTilesLive(ctx: CanvasRenderingContext2D, b: BuiltLogo, ox: number, oy: number, t: number): void {
  const a = b.anchors.t1, size = b.anchors.tile.x;
  const L = Math.max(4, Math.round(size / 5));
  ctx.save();
  ctx.globalAlpha = 0.75 + 0.25 * Math.sin(t * 4);
  ctx.fillStyle = PAL.lime;
  const x0 = ox + a.x - 4, y0 = oy + a.y - 4, x1 = ox + a.x + size + 3, y1 = oy + a.y + size + 3;
  for (const [x, y, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) {
    ctx.fillRect(dx > 0 ? x : x - L + 2, y, L, 2);
    ctx.fillRect(x, dy > 0 ? y : y - L + 2, 2, L);
  }
  ctx.restore();
}

const cache: { desktop?: BuiltLogo; compact?: BuiltLogo } = {};
const logoFor = (compact: boolean) => (compact ? (cache.compact ??= buildTilesLogo(true)) : (cache.desktop ??= buildTilesLogo(false)));

export function drawTitleLogo(ctx: CanvasRenderingContext2D, w: number, h: number, time: number): void {
  const portrait = w < h;
  const compact = portrait || w < 380;
  const logo = logoFor(compact);
  const ox = Math.round((w - logo.w) / 2);
  const oy = portrait ? Math.round(Math.max(42, h * 0.08)) : Math.round(Math.max(24, h * 0.095));
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  // Soft bloom from the art itself, then the crisp art.
  ctx.globalAlpha = 0.3;
  ctx.filter = 'blur(4px)';
  ctx.drawImage(logo.canvas, ox, oy);
  ctx.filter = 'none';
  ctx.globalAlpha = 1;
  ctx.drawImage(logo.canvas, ox, oy);
  drawTilesLive(ctx, logo, ox, oy, time);
  // Subtitle on a dark strip so it reads over the bench.
  const sw = measure(SUBTITLE);
  const sy = oy + logo.h + 6;
  ctx.fillStyle = 'rgba(11,10,18,0.7)';
  ctx.fillRect(Math.round(w / 2 - sw / 2) - 4, sy - 2, sw + 8, 11);
  drawText(ctx, SUBTITLE, w / 2, sy, { color: PAL.bone, align: 'center', shadow: null });
  ctx.restore();
}
