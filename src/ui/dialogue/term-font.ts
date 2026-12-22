/**
 * The terminal's typeface: a 3×5 monospaced pixel font with real lowercase,
 * authored here as data. The main 5×7 face (ui/pixel-font) is all caps and
 * proportional, which is right for the HUD and wrong for a shell: `nmap -sV`
 * has to look like `nmap -sV`.
 *
 * Every glyph sits in a 4×7 cell: 3 columns of ink, 1 of spacing; rows 0–4
 * are cap height, row 5 is the descender, row 6 is leading. Columns line up,
 * so port tables and hex dumps align like they would in a real terminal.
 */

/** Glyph rows (top to bottom), '#' is ink. Six rows: five above the baseline, one descender. */
const G: Record<string, string> = {
  A: '.#.|#.#|###|#.#|#.#', B: '##.|#.#|##.|#.#|##.', C: '.##|#..|#..|#..|.##', D: '##.|#.#|#.#|#.#|##.',
  E: '###|#..|###|#..|###', F: '###|#..|###|#..|#..', G: '.##|#..|#.#|#.#|.##', H: '#.#|#.#|###|#.#|#.#',
  I: '###|.#.|.#.|.#.|###', J: '..#|..#|..#|#.#|.#.', K: '#.#|#.#|##.|#.#|#.#', L: '#..|#..|#..|#..|###',
  M: '#.#|###|###|#.#|#.#', N: '#.#|###|###|###|#.#', O: '.#.|#.#|#.#|#.#|.#.', P: '##.|#.#|##.|#..|#..',
  Q: '.#.|#.#|#.#|###|.##', R: '##.|#.#|##.|#.#|#.#', S: '.##|#..|.#.|..#|##.', T: '###|.#.|.#.|.#.|.#.',
  U: '#.#|#.#|#.#|#.#|.##', V: '#.#|#.#|#.#|.#.|.#.', W: '#.#|#.#|###|###|#.#', X: '#.#|#.#|.#.|#.#|#.#',
  Y: '#.#|#.#|.#.|.#.|.#.', Z: '###|..#|.#.|#..|###',
  a: '...|##.|..#|###|###', b: '#..|##.|#.#|#.#|##.', c: '...|.##|#..|#..|.##', d: '..#|.##|#.#|#.#|.##',
  e: '...|.#.|###|#..|.##', f: '.##|#..|###|#..|#..', g: '...|.##|#.#|.##|..#|##.', h: '#..|##.|#.#|#.#|#.#',
  i: '.#.|...|##.|.#.|###', j: '..#|...|..#|..#|#.#|.#.', k: '#..|#.#|##.|##.|#.#', l: '##.|.#.|.#.|.#.|###',
  m: '...|###|###|#.#|#.#', n: '...|##.|#.#|#.#|#.#', o: '...|.#.|#.#|#.#|.#.', p: '...|##.|#.#|#.#|##.|#..',
  q: '...|.##|#.#|#.#|.##|..#', r: '...|.##|#..|#..|#..', s: '...|.##|##.|..#|##.', t: '.#.|###|.#.|.#.|.##',
  u: '...|#.#|#.#|#.#|.##', v: '...|#.#|#.#|###|.#.', w: '...|#.#|###|###|#.#', x: '...|#.#|.#.|.#.|#.#',
  y: '...|#.#|#.#|.##|..#|##.', z: '...|###|.##|#..|###',
  0: '###|#.#|#.#|#.#|###', 1: '.#.|##.|.#.|.#.|###', 2: '##.|..#|.#.|#..|###', 3: '##.|..#|.#.|..#|##.',
  4: '#.#|#.#|###|..#|..#', 5: '###|#..|##.|..#|##.', 6: '.##|#..|###|#.#|###', 7: '###|..#|.#.|#..|#..',
  8: '###|#.#|###|#.#|###', 9: '###|#.#|###|..#|##.',
  '.': '...|...|...|...|.#.', ',': '...|...|...|.#.|.#.|#..', ':': '...|.#.|...|.#.|...', ';': '...|.#.|...|.#.|.#.|#..',
  '!': '.#.|.#.|.#.|...|.#.', '?': '##.|..#|.#.|...|.#.', "'": '.#.|.#.|...|...|...', '"': '#.#|#.#|...|...|...',
  '-': '...|...|###|...|...', _: '...|...|...|...|###', '+': '...|.#.|###|.#.|...', '=': '...|###|...|###|...',
  '/': '..#|..#|.#.|#..|#..', '\\': '#..|#..|.#.|..#|..#', '|': '.#.|.#.|.#.|.#.|.#.', '*': '#.#|.#.|#.#|...|...',
  '(': '.#.|#..|#..|#..|.#.', ')': '.#.|..#|..#|..#|.#.', '[': '##.|#..|#..|#..|##.', ']': '.##|..#|..#|..#|.##',
  '{': '.##|.#.|#..|.#.|.##', '}': '##.|.#.|..#|.#.|##.', '<': '..#|.#.|#..|.#.|..#', '>': '#..|.#.|..#|.#.|#..',
  '#': '#.#|###|#.#|###|#.#', '$': '.##|##.|.#.|.##|##.', '%': '#.#|..#|.#.|#..|#.#', '@': '.#.|#.#|###|#..|.##',
  '&': '.#.|#.#|.#.|#.#|.##', '^': '.#.|#.#|...|...|...', '~': '...|.##|##.|...|...', '`': '#..|.#.|...|...|...',
  '×': '...|#.#|.#.|#.#|...', '·': '...|...|.#.|...|...', '♥': '...|#.#|###|.#.|...', '●': '...|.#.|###|.#.|...',
  '▶': '#..|##.|###|##.|#..', '◆': '.#.|###|###|.#.|...', '░': '#.#|...|#.#|...|#.#|...', '▓': '###|#.#|###|#.#|###|#.#',
  '█': '###|###|###|###|###|###', '→': '...|..#|###|..#|...', '✓': '...|..#|..#|#.#|.#.',
};

/** Typographic characters that writers type, mapped onto what we have. */
const ALIAS: Record<string, string> = { '’': "'", '‘': "'", '“': '"', '”': '"', '—': '-', '–': '-', '…': '...' };

export const TERM_CW = 4;
export const TERM_LH = 7;

let atlas: HTMLCanvasElement | null = null;
const index = new Map<string, number>();

function build(): HTMLCanvasElement {
  const keys = Object.keys(G);
  const c = document.createElement('canvas');
  c.width = keys.length * 3;
  c.height = 6;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  keys.forEach((k, i) => {
    index.set(k, i);
    G[k].split('|').forEach((row, y) => {
      for (let x = 0; x < 3; x++) if (row[x] === '#') ctx.fillRect(i * 3 + x, y, 1, 1);
    });
  });
  return c;
}

const tinted = new Map<string, HTMLCanvasElement>();
function atlasFor(color: string): HTMLCanvasElement {
  atlas ??= build();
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

/** Normalise a string to glyphs this font has (unknown characters become '?'). */
export function termNorm(text: string): string {
  let out = '';
  for (const raw of text) {
    for (const a of ALIAS[raw] ?? raw) {
      out += a === ' ' || a === '\n' || a in G ? a : (a.toUpperCase() in G ? a.toUpperCase() : '?');
    }
  }
  return out;
}

/** Width of `n` characters in pixels (monospaced). */
export const termWidth = (text: string, scale = 1) => Math.max(0, termNorm(text).length * TERM_CW - 1) * scale;

/** Draw a run of text at whole pixels; returns the width drawn. */
export function termText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, opts: { scale?: number; alpha?: number } = {}): number {
  const scale = opts.scale ?? 1;
  const src = atlasFor(color);
  const prev = ctx.globalAlpha;
  if (opts.alpha !== undefined) ctx.globalAlpha = prev * opts.alpha;
  const s = termNorm(text);
  let cx = Math.round(x);
  const cy = Math.round(y);
  for (const ch of s) {
    if (ch !== ' ') {
      const i = index.get(ch);
      if (i !== undefined) ctx.drawImage(src, i * 3, 0, 3, 6, cx, cy, 3 * scale, 6 * scale);
    }
    cx += TERM_CW * scale;
  }
  ctx.globalAlpha = prev;
  return s.length * TERM_CW * scale;
}

/** Hard-wrap to a column count, breaking on spaces where possible. */
export function termWrap(text: string, cols: number): string[] {
  const s = termNorm(text);
  const out: string[] = [];
  for (const para of s.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      let w = word;
      while (w.length > cols) {
        // A word longer than a line (a hash, a path): split it hard.
        if (line) { out.push(line); line = ''; }
        out.push(w.slice(0, cols));
        w = w.slice(cols);
      }
      const next = line ? `${line} ${w}` : w;
      if (next.length > cols) { out.push(line); line = w; } else line = next;
    }
    out.push(line);
  }
  return out;
}
