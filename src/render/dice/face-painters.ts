/**
 * Painters for die faces that are not plain cube faces: numbered polygons
 * (d8, d12, d20, d50, coin, gum), the battery's wrapper and charge window,
 * the brick's sides. Same rules as render/painters: small canvases, whole
 * pixels, nearest filtering, nothing loaded from disk.
 *
 * Every painter works in a *cell* of the die's atlas: a rectangle at (x, y)
 * with an optional polygon (the face's outline, in cell pixels). Pixels
 * outside the polygon are filled with the edge colour so nearest sampling at
 * a face's border never picks up a neighbour cell.
 */
import { drawText, measure, GLYPH_H } from '../../ui/pixel-font';
import { mix } from '../palette';
import type { DieStyle } from '../die-styles';

export interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Face outline in cell pixels, if the cell holds one polygon face. */
  poly?: [number, number][];
}

export const hash = (x: number, y: number, s = 0) => {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function inside(poly: [number, number][], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function edgeDist(poly: [number, number][], x: number, y: number): number {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return d;
}

/** Fill a polygon face: body colour, a 1 px edge, a lit upper rim, light dither. */
export function paintPolyBody(ctx: CanvasRenderingContext2D, c: Cell, s: DieStyle, seed: number): void {
  const poly = c.poly ?? [[0, 0], [c.w, 0], [c.w, c.h], [0, c.h]];
  const light = mix(s.body, '#ffffff', 0.3);
  const dith = mix(s.body, s.edge, 0.45);
  for (let y = 0; y < c.h; y++) {
    for (let x = 0; x < c.w; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      let col = s.edge;
      if (inside(poly, px, py)) {
        const d = edgeDist(poly, px, py);
        if (d < 1) col = s.edge;
        else if (d < 2 && py < c.h * 0.5) col = light;
        else if (d < 2.6 && hash(x, y, seed) < 0.3) col = dith;
        else col = s.body;
        if (s.marking === 'hazard' && d >= 1 && d < 3.2 && ((x + y) >> 1) % 2 === 0) col = mix(s.body, s.ink, 0.55);
      }
      ctx.fillStyle = col;
      ctx.fillRect(c.x + x, c.y + y, 1, 1);
    }
  }
}

/**
 * Draw `text` centred on a cell point, rotated by `rot` quarter turns
 * counter-clockwise, pixel-exact (rotation is done per pixel, never by the
 * canvas transform, so nothing is resampled).
 */
export function drawRotatedText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, scale: number, rot: number, color: string, shadow: string | null): { w: number; h: number } {
  const w = measure(text, scale) + (shadow ? scale : 0);
  const h = GLYPH_H * scale + (shadow ? scale : 0);
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const t = tmp.getContext('2d')!;
  drawText(t, text, 0, 0, { color, scale, shadow });
  const img = t.getImageData(0, 0, w, h).data;
  const r = ((rot % 4) + 4) % 4;
  const rw = r % 2 ? h : w;
  const rh = r % 2 ? w : h;
  const ox = Math.round(cx - rw / 2);
  const oy = Math.round(cy - rh / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (img[i + 3] < 128) continue;
      // Quarter turns CCW as seen on the texture (canvas y points down).
      const [X, Y] = r === 0 ? [x, y] : r === 1 ? [y, w - 1 - x] : r === 2 ? [w - 1 - x, h - 1 - y] : [h - 1 - y, x];
      ctx.fillStyle = `rgb(${img[i]},${img[i + 1]},${img[i + 2]})`;
      ctx.fillRect(ox + X, oy + Y, 1, 1);
    }
  }
  return { w: rw, h: rh };
}

/** Largest numeral scale and offset that fit inside the face polygon. */
function fitNumeral(c: Cell, text: string, rot: number, underline: boolean): { scale: number; dx: number; dy: number } {
  const poly = c.poly ?? [[0, 0], [c.w, 0], [c.w, c.h], [0, c.h]];
  for (const scale of [2, 1]) {
    const w = measure(text, scale) + 2;
    const h = GLYPH_H * scale + (underline ? 2 : 0) + 2;
    const [bw, bh] = rot % 2 ? [h, w] : [w, h];
    for (const off of [0, 1, -1, 2, -2, 3, -3]) {
      const [dx, dy] = rot % 2 ? [off, 0] : [0, off];
      const x0 = c.w / 2 - bw / 2 + dx;
      const y0 = c.h / 2 - bh / 2 + dy;
      const corners: [number, number][] = [[x0, y0], [x0 + bw, y0], [x0, y0 + bh], [x0 + bw, y0 + bh]];
      if (corners.every(([x, y]) => inside(poly, x, y) && edgeDist(poly, x, y) >= 0.5)) return { scale, dx, dy };
    }
  }
  return { scale: 1, dx: 0, dy: 0 };
}

/** A numeral on a polygon face; 6 and 9 underlined. `value` 0 leaves it blank. */
export function paintPolyNumeral(ctx: CanvasRenderingContext2D, c: Cell, s: DieStyle, value: number, rot: number): void {
  if (value <= 0) return;
  const text = String(value);
  const under = value === 6 || value === 9;
  const { scale, dx, dy } = fitNumeral(c, text, rot, under);
  const shadow = mix(s.body, '#ffffff', 0.4);
  const cx = c.x + c.w / 2 + dx;
  const cy = c.y + c.h / 2 + dy;
  if (!under) { drawRotatedText(ctx, text, cx, cy, scale, rot, s.ink, shadow); return; }
  // Underline: draw text plus bar as one block, then rotate the block.
  const w = measure(text, scale);
  const h = GLYPH_H * scale + 2;
  const tmp = document.createElement('canvas');
  tmp.width = w + scale;
  tmp.height = h + scale;
  const t = tmp.getContext('2d')!;
  drawText(t, text, 0, 0, { color: s.ink, scale, shadow });
  t.fillStyle = s.ink;
  t.fillRect(0, GLYPH_H * scale + 1, w, 1);
  blitRotated(ctx, tmp, cx, cy, rot);
}

/** Copy a small canvas onto `ctx` centred at (cx, cy), quarter-turned, pixel-exact. */
export function blitRotated(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, cx: number, cy: number, rot: number): void {
  const w = src.width;
  const h = src.height;
  const img = src.getContext('2d')!.getImageData(0, 0, w, h).data;
  const r = ((rot % 4) + 4) % 4;
  const rw = r % 2 ? h : w;
  const rh = r % 2 ? w : h;
  const ox = Math.round(cx - rw / 2);
  const oy = Math.round(cy - rh / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (img[i + 3] < 128) continue;
      const [X, Y] = r === 0 ? [x, y] : r === 1 ? [y, w - 1 - x] : r === 2 ? [w - 1 - x, h - 1 - y] : [h - 1 - y, x];
      ctx.fillStyle = `rgb(${img[i]},${img[i + 1]},${img[i + 2]})`;
      ctx.fillRect(ox + X, oy + Y, 1, 1);
    }
  }
}

/** Pips laid out on any square-ish cell (the coin's faces). */
export function paintCellPips(ctx: CanvasRenderingContext2D, c: Cell, s: DieStyle, value: number): void {
  const grid: Record<number, [number, number][]> = {
    1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]], 4: [[0, 0], [2, 0], [0, 2], [2, 2]],
    5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]], 6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]],
  };
  const step = Math.floor(Math.min(c.w, c.h) / 4);
  const ox = c.x + Math.floor(c.w / 2) - step - 1;
  const oy = c.y + Math.floor(c.h / 2) - step - 1;
  const big = value === 1;
  for (const [gx, gy] of grid[value] ?? []) {
    const x = ox + gx * step;
    const y = oy + gy * step;
    ctx.fillStyle = s.ink;
    if (big) {
      ctx.fillRect(x - 1, y - 2, 4, 6); ctx.fillRect(x - 2, y - 1, 6, 4);
      ctx.fillStyle = mix(s.ink, s.body, 0.45); ctx.fillRect(x - 1, y + 3, 4, 1);
    } else {
      ctx.fillRect(x, y - 1, 2, 4); ctx.fillRect(x - 1, y, 4, 2);
      ctx.fillStyle = mix(s.ink, s.body, 0.45); ctx.fillRect(x, y + 2, 2, 1);
    }
  }
}

/** Solid fill with sparse dither; for bevels, rims, gum sides. */
export function paintFill(ctx: CanvasRenderingContext2D, c: Cell, base: string, alt: string, density: number, seed: number): void {
  for (let y = 0; y < c.h; y++) {
    for (let x = 0; x < c.w; x++) {
      ctx.fillStyle = hash(x, y, seed) < density ? alt : base;
      ctx.fillRect(c.x + x, c.y + y, 1, 1);
    }
  }
}

/** The coin's reeded rim: vertical ridges. */
export function paintReeding(ctx: CanvasRenderingContext2D, c: Cell, s: DieStyle): void {
  for (let x = 0; x < c.w; x++) {
    ctx.fillStyle = x % 2 ? s.edge : mix(s.body, s.edge, 0.3);
    ctx.fillRect(c.x + x, c.y, 1, c.h);
  }
}

/**
 * The AA battery's wrapper, unrolled: x along the cell is along the battery
 * (− end at the left), y around it, `band` px per facet. The charge window
 * straddles facet `win` and its two neighbours and shows the charge both as a
 * bar of `value` cells and as a numeral, rotated by `rot` quarter turns so it
 * reads upright from the camera whether the battery lies sideways or end-on.
 */
export function paintBatteryWrapper(ctx: CanvasRenderingContext2D, c: Cell, s: DieStyle, band: number, win: number, value: number, rot: number): void {
  const facets = Math.round(c.h / band);
  for (let y = 0; y < c.h; y++) {
    for (let x = 0; x < c.w; x++) {
      let col = s.body;
      if (x < 4) col = '#24222f';
      else if (x === 4) col = '#3a3747';
      else if (x >= c.w - 2) col = '#cfd6ea';
      else if (y % (band * 3) === 0) col = mix(s.body, s.edge, 0.35);
      ctx.fillStyle = col;
      ctx.fillRect(c.x + x, c.y + y, 1, 1);
    }
  }
  // A printed chevron band near the + end, away from the window.
  const opp = ((win + facets / 2) % facets) * band;
  ctx.fillStyle = s.edge;
  for (let x = 8; x < c.w - 6; x += 3) ctx.fillRect(c.x + x, c.y + opp + 1, 2, band - 2);
  // The charge window: an LCD inset across three facets, laid out in landscape
  // (0°/180°, rot 0/2) or portrait (90°/270°, rot 1/3) so the numeral always
  // reads upright toward the camera regardless of cylinder axis direction.
  const top = (win - 1) * band;
  const wy = ((top % c.h) + c.h) % c.h;
  const ww = c.w - 10;
  const wh = band * 3;
  const r = ((rot % 4) + 4) % 4;
  const vertical = r % 2 === 1;
  const tmp = document.createElement('canvas');
  tmp.width = vertical ? wh : ww;
  tmp.height = vertical ? ww : wh;
  const t = tmp.getContext('2d')!;
  t.fillStyle = '#1c1a26';
  t.fillRect(0, 0, tmp.width, tmp.height);
  t.fillStyle = '#0b0a12';
  t.fillRect(0, 0, tmp.width, 1);
  t.fillRect(0, tmp.height - 1, tmp.width, 1);
  const lcd = '#c8ff7a';
  const text = String(value);
  const tw = measure(text, 1);
  const bars = Math.max(0, Math.min(10, value));
  const barColor = bars <= 2 ? '#ff4d5e' : lcd;
  if (vertical) {
    // Portrait LCD (12×20): numeral centred on top, 10 charge bars beneath.
    drawText(t, text, Math.floor((tmp.width - tw) / 2), 2, { color: lcd, shadow: null });
    for (let i = 0; i < 10; i++) {
      t.fillStyle = i < bars ? barColor : '#2c3a24';
      t.fillRect(1 + i, 11, 1, 6);
    }
  } else if (tw + 14 <= ww) {
    // Landscape LCD (20×12), single digit + 10 charge bars to the right.
    drawText(t, text, 2, Math.floor((wh - GLYPH_H) / 2), { color: lcd, shadow: null });
    for (let i = 0; i < 10; i++) {
      t.fillStyle = i < bars ? barColor : '#2c3a24';
      t.fillRect(tw + 4 + i, 2, 1, wh - 4);
    }
  } else {
    // Landscape LCD (20×12), two digits (10) + scaled charge bars fitting cleanly.
    drawText(t, text, 1, Math.floor((wh - GLYPH_H) / 2), { color: lcd, shadow: null });
    const segs = Math.max(1, ww - tw - 3);
    const lit = Math.round((bars / 10) * segs);
    for (let i = 0; i < segs; i++) {
      t.fillStyle = i < lit ? barColor : '#2c3a24';
      t.fillRect(tw + 2 + i, 2, 1, wh - 4);
    }
  }
  blitRotated(ctx, tmp, c.x + 6 + ww / 2, c.y + wy + wh / 2, r);
}

/** One face of the brick: `dots` embossed marks so every way it lies reads as a count. */
export function paintBrickFace(ctx: CanvasRenderingContext2D, c: Cell, s: DieStyle, kind: 'top' | 'bottom' | 'side' | 'end', seed: number): void {
  paintPolyBody(ctx, { ...c, poly: undefined }, s, seed);
  const dark = mix(s.body, s.ink, 0.55);
  const cy = c.y + Math.floor(c.h / 2);
  if (kind === 'bottom') {
    // Hollow underside: a dark recess with three tubes.
    ctx.fillStyle = mix(s.ink, s.body, 0.25);
    ctx.fillRect(c.x + 1, c.y + 1, c.w - 2, c.h - 2);
    for (let i = 1; i <= 3; i++) {
      const x = c.x + Math.round((i * c.w) / 4);
      ctx.fillStyle = s.body;
      ctx.fillRect(x - 2, cy - 2, 4, 4);
      ctx.fillStyle = mix(s.ink, s.body, 0.25);
      ctx.fillRect(x - 1, cy - 1, 2, 2);
    }
  } else if (kind === 'side') {
    ctx.fillStyle = dark;
    for (const f of [1 / 3, 2 / 3]) ctx.fillRect(c.x + Math.round(c.w * f) - 1, cy - 1, 2, 2);
  } else if (kind === 'end') {
    ctx.fillStyle = dark;
    ctx.fillRect(c.x + Math.floor(c.w / 2) - 1, cy - 1, 2, 2);
  }
}
