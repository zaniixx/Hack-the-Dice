/**
 * The game's own typeface: a 5×7 pixel font, authored here as data.
 *
 * All caps by design (lowercase maps to caps). Glyphs are variable width;
 * digits are all five wide so counters do not jitter as they tick. Text is
 * drawn from a tinted glyph atlas onto the UI canvas, always on whole pixels.
 */

const G: Record<string, string> = {
  A: '.###.|#...#|#...#|#####|#...#|#...#|#...#',
  B: '####.|#...#|#...#|####.|#...#|#...#|####.',
  C: '.###.|#...#|#....|#....|#....|#...#|.###.',
  D: '####.|#...#|#...#|#...#|#...#|#...#|####.',
  E: '#####|#....|#....|####.|#....|#....|#####',
  F: '#####|#....|#....|####.|#....|#....|#....',
  G: '.###.|#...#|#....|#.###|#...#|#...#|.####',
  H: '#...#|#...#|#...#|#####|#...#|#...#|#...#',
  I: '###|.#.|.#.|.#.|.#.|.#.|###',
  J: '..###|...#.|...#.|...#.|#..#.|#..#.|.##..',
  K: '#...#|#..#.|#.#..|##...|#.#..|#..#.|#...#',
  L: '#....|#....|#....|#....|#....|#....|#####',
  M: '#...#|##.##|#.#.#|#.#.#|#...#|#...#|#...#',
  N: '#...#|#...#|##..#|#.#.#|#..##|#...#|#...#',
  O: '.###.|#...#|#...#|#...#|#...#|#...#|.###.',
  P: '####.|#...#|#...#|####.|#....|#....|#....',
  Q: '.###.|#...#|#...#|#...#|#.#.#|#..#.|.##.#',
  R: '####.|#...#|#...#|####.|#.#..|#..#.|#...#',
  S: '.####|#....|#....|.###.|....#|....#|####.',
  T: '#####|..#..|..#..|..#..|..#..|..#..|..#..',
  U: '#...#|#...#|#...#|#...#|#...#|#...#|.###.',
  V: '#...#|#...#|#...#|#...#|#...#|.#.#.|..#..',
  W: '#...#|#...#|#...#|#.#.#|#.#.#|#.#.#|.#.#.',
  X: '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#',
  Y: '#...#|#...#|.#.#.|..#..|..#..|..#..|..#..',
  Z: '#####|....#|...#.|..#..|.#...|#....|#####',
  0: '.###.|#...#|#..##|#.#.#|##..#|#...#|.###.',
  1: '..#..|.##..|..#..|..#..|..#..|..#..|.###.',
  2: '.###.|#...#|....#|...#.|..#..|.#...|#####',
  3: '####.|....#|....#|.###.|....#|....#|####.',
  4: '...#.|..##.|.#.#.|#..#.|#####|...#.|...#.',
  5: '#####|#....|####.|....#|....#|#...#|.###.',
  6: '.###.|#....|#....|####.|#...#|#...#|.###.',
  7: '#####|....#|...#.|..#..|..#..|..#..|..#..',
  8: '.###.|#...#|#...#|.###.|#...#|#...#|.###.',
  9: '.###.|#...#|#...#|.####|....#|....#|.###.',
  '.': '.|.|.|.|.|.|#',
  ',': '..|..|..|..|..|.#|#.',
  ':': '.|#|.|.|.|#|.',
  ';': '..|.#|..|..|..|.#|#.',
  '!': '#|#|#|#|#|.|#',
  '?': '.###.|#...#|....#|...#.|..#..|.....|..#..',
  "'": '#|#|.|.|.|.|.',
  '"': '#.#|#.#|...|...|...|...|...',
  '-': '...|...|...|###|...|...|...',
  '+': '.....|..#..|..#..|#####|..#..|..#..|.....',
  '×': '.....|#...#|.#.#.|..#..|.#.#.|#...#|.....',
  '=': '.....|.....|#####|.....|#####|.....|.....',
  '/': '....#|....#|...#.|..#..|.#...|#....|#....',
  '%': '##..#|##..#|...#.|..#..|.#...|#..##|#..##',
  '#': '.#.#.|.#.#.|#####|.#.#.|#####|.#.#.|.#.#.',
  '(': '.#|#.|#.|#.|#.|#.|.#',
  ')': '#.|.#|.#|.#|.#|.#|#.',
  '[': '##|#.|#.|#.|#.|#.|##',
  ']': '##|.#|.#|.#|.#|.#|##',
  '<': '...#|..#.|.#..|#...|.#..|..#.|...#',
  '>': '#...|.#..|..#.|...#|..#.|.#..|#...',
  _: '.....|.....|.....|.....|.....|.....|#####',
  '*': '.....|#.#.#|.###.|#####|.###.|#.#.#|.....',
  '&': '.##..|#..#.|.##..|.#...|#.#.#|#..#.|.##.#',
  '·': '.|.|.|#|.|.|.',
  '◆': '.....|..#..|.###.|#####|.###.|..#..|.....',
  '→': '.....|..#..|...#.|#####|...#.|..#..|.....',
  '▶': '#...|##..|###.|####|###.|##..|#...',
  '♥': '.....|.#.#.|#####|#####|.###.|..#..|.....',
};

export const GLYPH_H = 7;
export const LINE_H = 9;
const SPACE_W = 3;
const TRACK = 1;

interface Glyph { x: number; w: number; }

const glyphs = new Map<string, Glyph>();
let atlas: HTMLCanvasElement | null = null;

function buildAtlas(): HTMLCanvasElement {
  const entries = Object.entries(G);
  const total = entries.reduce((n, [, g]) => n + g.split('|')[0].length + 1, 0);
  const c = document.createElement('canvas');
  c.width = total;
  c.height = GLYPH_H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  let x = 0;
  for (const [ch, g] of entries) {
    const rows = g.split('|');
    const w = rows[0].length;
    rows.forEach((row, y) => {
      for (let i = 0; i < w; i++) if (row[i] === '#') ctx.fillRect(x + i, y, 1, 1);
    });
    glyphs.set(ch, { x, w });
    x += w + 1;
  }
  return c;
}

const tinted = new Map<string, HTMLCanvasElement>();

function atlasFor(color: string): HTMLCanvasElement {
  atlas ??= buildAtlas();
  let c = tinted.get(color);
  if (!c) {
    c = document.createElement('canvas');
    c.width = atlas.width;
    c.height = atlas.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(atlas, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, c.width, c.height);
    tinted.set(color, c);
  }
  return c;
}

const norm = (ch: string) => (ch >= 'a' && ch <= 'z' ? ch.toUpperCase() : ch);

/** Width of a string in virtual pixels at a scale. */
export function measure(text: string, scale = 1): number {
  atlas ??= buildAtlas();
  let w = 0;
  for (const raw of text) {
    const ch = norm(raw);
    w += (ch === ' ' ? SPACE_W : glyphs.get(ch)?.w ?? 4) + TRACK;
  }
  return Math.max(0, w - TRACK) * scale;
}

export interface TextStyle {
  color?: string;
  scale?: number;
  align?: 'left' | 'center' | 'right';
  /** Drop shadow colour, or null for none. */
  shadow?: string | null;
  alpha?: number;
}

/** Draw text with its top-left (or top-centre/right) at x, y. */
export function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, style: TextStyle = {}): number {
  const { color = '#e8e2d0', scale = 1, align = 'left', shadow = '#0b0a12', alpha = 1 } = style;
  const w = measure(text, scale);
  let cx = Math.round(align === 'center' ? x - w / 2 : align === 'right' ? x - w : x);
  const cy = Math.round(y);
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;
  if (shadow) drawRun(ctx, text, cx + scale, cy + scale, scale, atlasFor(shadow));
  drawRun(ctx, text, cx, cy, scale, atlasFor(color));
  ctx.globalAlpha = prev;
  return w;
}

function drawRun(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, scale: number, src: HTMLCanvasElement) {
  for (const raw of text) {
    const ch = norm(raw);
    if (ch === ' ') { x += (SPACE_W + TRACK) * scale; continue; }
    const g = glyphs.get(ch) ?? glyphs.get('?')!;
    ctx.drawImage(src, g.x, 0, g.w, GLYPH_H, x, y, g.w * scale, GLYPH_H * scale);
    x += (g.w + TRACK) * scale;
  }
}

/** Break text into lines that fit `maxWidth` at a scale. */
export function wrap(text: string, maxWidth: number, scale = 1): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next, scale) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}
