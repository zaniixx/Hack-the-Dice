/**
 * Pixel-logo kit: a chunky 6x9 block alphabet (just the letters the name
 * needs), an integer RGBA buffer, text masks at any cell size, and a stamp
 * with outline / hard shadow / shear. Native 1x pixel art, no smoothing.
 * Used by the title logo (ui/logo.ts) and the dev logo concepts.
 */
import { hexToRgb } from '../render/palette';

export type RGB = readonly [number, number, number];
export const rgb = (h: string): RGB => hexToRgb(h);

// ---- A chunky 6x9 block alphabet (only the letters the name needs) ------------

export const GLYPHS: Record<string, string[]> = {
  H: ['##..##', '##..##', '##..##', '######', '######', '##..##', '##..##', '##..##', '##..##'],
  A: ['.####.', '######', '##..##', '##..##', '######', '######', '##..##', '##..##', '##..##'],
  C: ['.#####', '######', '##....', '##....', '##....', '##....', '##....', '######', '.#####'],
  K: ['##..##', '##..##', '##.##.', '####..', '###...', '####..', '##.##.', '##..##', '##..##'],
  T: ['######', '######', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..'],
  E: ['######', '######', '##....', '##....', '#####.', '#####.', '##....', '######', '######'],
  D: ['#####.', '######', '##..##', '##..##', '##..##', '##..##', '##..##', '######', '#####.'],
  I: ['##', '##', '##', '##', '##', '##', '##', '##', '##'],
  ' ': ['...', '...', '...', '...', '...', '...', '...', '...', '...'],
};

export class Buf {
  readonly data: Uint8ClampedArray<ArrayBuffer>;
  constructor(readonly w: number, readonly h: number) { this.data = new Uint8ClampedArray(w * h * 4); }
  set(x: number, y: number, c: RGB, a = 255): void {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const i = (y * this.w + x) * 4;
    if (a >= 255 || this.data[i + 3] === 0) { this.data[i] = c[0]; this.data[i + 1] = c[1]; this.data[i + 2] = c[2]; this.data[i + 3] = a; return; }
    const t = a / 255;
    this.data[i] += (c[0] - this.data[i]) * t; this.data[i + 1] += (c[1] - this.data[i + 1]) * t; this.data[i + 2] += (c[2] - this.data[i + 2]) * t;
    this.data[i + 3] = Math.max(this.data[i + 3], a);
  }
  rect(x: number, y: number, w: number, h: number, c: RGB, a = 255): void {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c, a);
  }
  alpha(x: number, y: number): number { return x < 0 || y < 0 || x >= this.w || y >= this.h ? 0 : this.data[(y * this.w + x) * 4 + 3]; }
  canvas(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = this.w; c.height = this.h;
    c.getContext('2d')!.putImageData(new ImageData(this.data, this.w, this.h), 0, 0);
    return c;
  }
}

/** A text mask in pixels: cw x ch per glyph cell, `gap` cells between letters. */
export interface Mask { w: number; h: number; on: Uint8Array; letters: { ch: string; x: number; w: number }[] }
export function mask(text: string, cw: number, ch: number, gap = 1): Mask {
  const cols = [...text].reduce((n, c, i) => n + (GLYPHS[c]?.[0].length ?? 3) + (i ? gap : 0), 0);
  const w = cols * cw, h = 9 * ch;
  const on = new Uint8Array(w * h);
  const letters: Mask['letters'] = [];
  let cx = 0;
  [...text].forEach((c, i) => {
    if (i) cx += gap;
    const g = GLYPHS[c] ?? GLYPHS[' '];
    letters.push({ ch: c, x: cx * cw, w: g[0].length * cw });
    g.forEach((row, ry) => [...row].forEach((v, rx) => {
      if (v !== '#') return;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) on[(ry * ch + y) * w + (cx + rx) * cw + x] = 1;
    }));
    cx += g[0].length;
  });
  return { w, h, on, letters };
}
export const at = (m: Mask, x: number, y: number) => x >= 0 && y >= 0 && x < m.w && y < m.h && m.on[y * m.w + x] === 1;

/** Stamp a mask into a buffer with a colour function, plus an optional outline and hard shadow. */
export function stamp(b: Buf, m: Mask, ox: number, oy: number, fill: (x: number, y: number) => RGB, opts: { outline?: RGB; shadow?: { dx: number; dy: number; c: RGB }; shear?: number } = {}): void {
  const sx = (y: number) => (opts.shear ? Math.floor((m.h - y) * opts.shear) : 0);
  if (opts.shadow) for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (at(m, x, y)) b.set(ox + x + sx(y) + opts.shadow.dx, oy + y + opts.shadow.dy, opts.shadow.c);
  if (opts.outline) for (let y = -1; y <= m.h; y++) for (let x = -1; x <= m.w; x++) {
    if (at(m, x, y)) continue;
    if (at(m, x - 1, y) || at(m, x + 1, y) || at(m, x, y - 1) || at(m, x, y + 1)) b.set(ox + x + sx(y), oy + y, opts.outline);
  }
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (at(m, x, y)) b.set(ox + x + sx(y), oy + y, fill(x, y));
}

