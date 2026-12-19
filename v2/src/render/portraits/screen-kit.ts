/**
 * The screen kit: what every boss machine's display is drawn with.
 *
 * Each boss lives on a machine across the table, and its face is whatever
 * that machine's screen can show: a phosphor CRT, a stark LCD, an LED dot
 * matrix, a night-vision camera feed. Faces are drawn every frame into a
 * small buffer (96 × 72 game pixels) with flat shapes on whole pixels, then
 * finished with the display's own artefacts (bloom, scanlines, LCD ghosting,
 * row tearing) and blitted to wherever the world wants them.
 */
import { termText } from '../../ui/dialogue/term-font';
import { drawText } from '../../ui/pixel-font';

/** The expressions every machine face can pull. The dialogue director picks one per beat. */
export type Expression = 'neutral' | 'smug' | 'angry' | 'hurt' | 'dying';
export const EXPRESSIONS: readonly Expression[] = ['neutral', 'smug', 'angry', 'hurt', 'dying'];

/** 0 closed, 1 half open, 2 open: the talking frames. */
export type MouthFrame = 0 | 1 | 2;

/** Everything a face painter needs to know this frame. */
export interface FaceState {
  expr: Expression;
  /** Seconds, for animation. */
  t: number;
  talking: boolean;
  mouth: MouthFrame;
  blink: boolean;
  /** Firewall integrity 0..1 for the screen's own readout, or null to hide it. */
  hp: number | null;
}

export const SCREEN_W = 96;
export const SCREEN_H = 72;

export type Pt = readonly [number, number];

/** Deterministic noise in [0,1) from integers. */
export const hash = (x: number, y: number, s = 0): number => {
  let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/**
 * Flat pixel drawing on a 2D context, always on whole pixels. `ink` (when
 * set) overrides every colour: used to draw a whole face again as an LCD's
 * ghost layer or a phosphor's afterglow.
 */
export class Gfx {
  ink: string | null = null;
  dx = 0;
  dy = 0;

  constructor(readonly ctx: CanvasRenderingContext2D, readonly w = SCREEN_W, readonly h = SCREEN_H) {}

  private c(c: string) { return this.ink ?? c; }

  rect(x: number, y: number, w: number, h: number, c: string): void {
    this.ctx.fillStyle = this.c(c);
    this.ctx.fillRect(Math.round(x + this.dx), Math.round(y + this.dy), Math.round(w), Math.round(h));
  }

  px(x: number, y: number, c: string): void { this.rect(x, y, 1, 1, c); }

  /** Filled ellipse sampled at pixel centres (symmetric about cx). Drawn as row spans. */
  ellipse(cx: number, cy: number, rx: number, ry: number, c: string, keep?: (x: number, y: number) => boolean): void {
    this.ctx.fillStyle = this.c(c);
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      const ny = (y + 0.5 - cy) / ry;
      if (Math.abs(ny) > 1) continue;
      const half = rx * Math.sqrt(1 - ny * ny);
      const x0 = Math.ceil(cx - half - 0.5), x1 = Math.floor(cx + half - 0.5);
      if (x1 < x0) continue;
      if (!keep) { this.ctx.fillRect(x0 + this.dx, y + this.dy, x1 - x0 + 1, 1); continue; }
      for (let x = x0; x <= x1; x++) if (keep(x, y)) this.ctx.fillRect(x + this.dx, y + this.dy, 1, 1);
    }
  }

  /** An ellipse outline `t` pixels thick. */
  ring(cx: number, cy: number, rx: number, ry: number, c: string, t = 1, keep?: (x: number, y: number) => boolean): void {
    this.ctx.fillStyle = this.c(c);
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const o = ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2;
        const i = ((x + 0.5 - cx) / (rx - t)) ** 2 + ((y + 0.5 - cy) / (ry - t)) ** 2;
        if (o <= 1 && i > 1 && (!keep || keep(x, y))) this.ctx.fillRect(x + this.dx, y + this.dy, 1, 1);
      }
    }
  }

  /** Even-odd polygon fill on pixel centres, as row spans. */
  poly(pts: readonly Pt[], c: string): void {
    this.ctx.fillStyle = this.c(c);
    const ys = pts.map(p => p[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) {
      const py = y + 0.5;
      const xs: number[] = [];
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i];
        const [xj, yj] = pts[j];
        if ((yi > py) !== (yj > py)) xs.push(((xj - xi) * (py - yi)) / (yj - yi) + xi);
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        // Pixel x is inside when its centre x+0.5 lies in [xs[k], xs[k+1]).
        const x0 = Math.ceil(xs[k] - 0.5), x1 = Math.ceil(xs[k + 1] - 0.5) - 1;
        if (x1 >= x0) this.ctx.fillRect(x0 + this.dx, y + this.dy, x1 - x0 + 1, 1);
      }
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, c: string): void {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.px(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  path(pts: readonly Pt[], c: string): void {
    for (let i = 1; i < pts.length; i++) this.line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], c);
  }

  /** A thick line: `t` parallel one-pixel lines stacked downward. */
  thick(x0: number, y0: number, x1: number, y1: number, c: string, t = 2): void {
    for (let i = 0; i < t; i++) this.line(x0, y0 + i, x1, y1 + i, c);
  }

  /** Stamp a hand-drawn grid; '.' and ' ' skip, unmapped characters skip. */
  stamp(x: number, y: number, rows: readonly string[], map: Record<string, string>, flip = false): void {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        const ch = row[flip ? row.length - 1 - i : i];
        const c = map[ch];
        if (c) this.px(x + i, y + j, c);
      }
    });
  }

  /** Small 3×5 monospaced text (the terminal font). */
  text(s: string, x: number, y: number, c: string): number {
    return termText(this.ctx, s, x + this.dx, y + this.dy, this.c(c));
  }

  /** The big 5×7 HUD face, no shadow. */
  big(s: string, x: number, y: number, c: string, scale = 1, align: 'left' | 'center' | 'right' = 'left'): void {
    drawText(this.ctx, s, x + this.dx, y + this.dy, { color: this.c(c), scale, align, shadow: null });
  }

  /** A segmented readout bar: `n` cells, `frac` of them lit. */
  bar(x: number, y: number, n: number, frac: number, on: string, off: string, cw = 3, ch = 3): void {
    const lit = Math.ceil(Math.max(0, Math.min(1, frac)) * n);
    for (let i = 0; i < n; i++) this.rect(x + i * (cw + 1), y, cw, ch, i < lit ? on : off);
  }
}

// ---- Display artefacts --------------------------------------------------------

/** Darken every other row: CRT scanlines. */
export function scanlines(ctx: CanvasRenderingContext2D, w: number, h: number, alpha = 0.25, phase = 0): void {
  ctx.fillStyle = `rgba(0,0,0,${alpha})`;
  for (let y = phase & 1; y < h; y += 2) ctx.fillRect(0, y, w, 1);
}

/** Phosphor bloom: add the image to itself, nudged a pixel each way. */
export function bloom(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, alpha = 0.22): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = alpha;
  ctx.drawImage(src, -1, 0);
  ctx.drawImage(src, 1, 0);
  ctx.globalAlpha = alpha * 0.6;
  ctx.drawImage(src, 0, -1);
  ctx.drawImage(src, 0, 1);
  ctx.restore();
}

/** Darken the corners: tube curvature. The overlay is built once per size and strength. */
const vignettes = new Map<string, HTMLCanvasElement>();
export function vignette(ctx: CanvasRenderingContext2D, w: number, h: number, strength = 0.5): void {
  const key = `${w}x${h}@${strength}`;
  let v = vignettes.get(key);
  if (!v) {
    v = document.createElement('canvas');
    v.width = w; v.height = h;
    const vc = v.getContext('2d')!;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const nx = (x + 0.5) / w * 2 - 1, ny = (y + 0.5) / h * 2 - 1;
        const d = nx * nx * nx * nx + ny * ny * ny * ny;
        if (d < 0.35) continue;
        vc.fillStyle = `rgba(0,0,0,${Math.min(1, (d - 0.35) * strength * 1.6).toFixed(2)})`;
        vc.fillRect(x, y, 1, 1);
      }
    }
    vignettes.set(key, v);
  }
  ctx.drawImage(v, 0, 0);
}

/** Sparse static: a few random pixels per frame. */
export function staticNoise(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, amount: number, color: string): void {
  const n = Math.round(w * h * amount);
  const seed = Math.floor(t * 30);
  ctx.fillStyle = color;
  for (let i = 0; i < n; i++) {
    ctx.fillRect(Math.floor(hash(i, seed, 1) * w), Math.floor(hash(i, seed, 2) * h), 1, 1);
  }
}

/** Mouth frame for talking: a little random babble at ~12 fps. */
export function mouthAt(t: number, talking: boolean, salt = 0): MouthFrame {
  if (!talking) return 0;
  const step = Math.floor(t * 12);
  const r = hash(step, salt, 7);
  return (r < 0.25 ? 0 : r < 0.6 ? 1 : 2) as MouthFrame;
}

/** Blink for ~0.13 s every few seconds, at a per-character rhythm. */
export function blinkAt(t: number, period: number, salt = 0): boolean {
  const cycle = Math.floor(t / period);
  const offset = hash(cycle, salt, 3) * (period - 0.3);
  const k = t - cycle * period - offset;
  return k >= 0 && k < 0.13;
}

// ---- Faces ------------------------------------------------------------------

export interface EyeOpts {
  cx: number; cy: number; rx: number; ry: number;
  white: string;
  pupil: string;
  iris?: string;
  /** Lid colour over the covered part, and the lid's edge line. */
  lid: string;
  lash: string;
  look?: [number, number];
  pupilR?: number;
  irisR?: number;
  /** Upper lid coverage 0 open … 1 shut; lower lid from below. */
  top?: number;
  bottom?: number;
  /** + lowers the inner corner (angry), - lowers the outer (sad). */
  tilt?: number;
  /** +1 if the nose is toward +x. */
  inner: 1 | -1;
}

/** A lidded eye drawn per pixel: every expression comes from the lid dials. */
export function eye(g: Gfx, o: EyeOpts): void {
  const { cx, cy, rx, ry } = o;
  const top = o.top ?? 0, bottom = o.bottom ?? 0, tilt = o.tilt ?? 0;
  const [lx, ly] = o.look ?? [0, 0];
  const pr = o.pupilR ?? 1, ir = o.irisR ?? pr + 1;
  const lidY = (x: number) => cy - ry + top * 2 * ry + tilt * ry * ((x + 0.5 - cx) / rx) * o.inner;
  const lowY = (_x: number) => cy + ry - bottom * 2 * ry;
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const nx = (x + 0.5 - cx) / rx, ny = (y + 0.5 - cy) / ry;
      if (nx * nx + ny * ny > 1) continue;
      const py = y + 0.5;
      const d = Math.hypot(x + 0.5 - (cx + lx), py - (cy + ly));
      let c = o.white;
      if (o.iris && d <= ir) c = o.iris;
      if (d <= pr) c = o.pupil;
      if (py < lidY(x)) c = o.lid;
      else if (py < lidY(x) + 1) c = o.lash;
      if (py > lowY(x)) c = o.lid;
      g.px(x, y, c);
    }
  }
}

/** The usual lid dials per expression, for faces that have lids. */
export function dials(expr: Expression, blink: boolean): { top: number; bottom: number; tilt: number; look: [number, number] } {
  const d = (() => {
    switch (expr) {
      case 'smug': return { top: 0.5, bottom: 0.1, tilt: -0.15, look: [1, 0] as [number, number] };
      case 'angry': return { top: 0.3, bottom: 0.15, tilt: 0.6, look: [0, 0] as [number, number] };
      case 'hurt': return { top: 0.3, bottom: 0.25, tilt: -0.55, look: [0, 1] as [number, number] };
      case 'dying': return { top: 0.65, bottom: 0.05, tilt: -0.3, look: [0, 1] as [number, number] };
      default: return { top: 0.1, bottom: 0, tilt: 0, look: [0, 0] as [number, number] };
    }
  })();
  if (blink) { d.top = 1; d.bottom = 0; }
  return d;
}

/** Display style of one machine: its colours, painter and finish. */
export interface ScreenStyle {
  bg: string;
  /** Signature colour, used by the terminal and frames. */
  accent: string;
  blinkPeriod: number;
  paint(g: Gfx, s: FaceState): void;
  /** Display artefacts over the painted buffer. */
  finish?(ctx: CanvasRenderingContext2D, buf: HTMLCanvasElement, s: FaceState): void;
}
