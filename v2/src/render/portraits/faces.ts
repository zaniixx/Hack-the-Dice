/**
 * Boss faces on their machines' screens.
 *
 * The world gives each boss machine a screen canvas; every frame the app asks
 * for the current face to be drawn into it:
 *
 *   drawMachineFace(screenCtx, w, h, 'watchdog', 'angry', time, talking, { hp: 0.4 })
 *
 * Faces are drawn at a fixed 96 × 72 resolution and blitted at the largest
 * whole-number scale that fits (nearest-neighbour), so they stay crisp at any
 * screen size. Glitching (hurt, dying, random interference) tears the image
 * row by row the way a bad signal would.
 */
import { AV98, CAMFEED, HSM, LOADBAL } from './faces-a';
import { BOOT, MOTHEROS, RANSOM, RELAY } from './faces-b';
import { Gfx, SCREEN_H, SCREEN_W, blinkAt, hash, mouthAt, scanlines, staticNoise, type Expression, type FaceState, type MouthFrame, type ScreenStyle } from './screen-kit';

export { EXPRESSIONS, SCREEN_W, SCREEN_H, type Expression, type MouthFrame } from './screen-kit';

const STYLES: Record<string, ScreenStyle> = {
  antivirus: AV98,
  encryption: HSM,
  watchdog: CAMFEED,
  ratelimiter: LOADBAL,
  wraith: RELAY,
  ransomware: RANSOM,
  sandbox: MOTHEROS,
  revenant: BOOT,
};

/** Boss ids that have a machine face. */
export const FACE_IDS = Object.keys(STYLES);

/** A boss's signature colour (terminal prefix, frames). */
export const faceAccent = (id: string): string => STYLES[id]?.accent ?? '#ff4d5e';

export interface FaceOpts {
  /** Firewall integrity 0..1 for the screen's own readout. Omit or null to hide it. */
  hp?: number | null;
  /** Extra signal damage 0..1 on top of the expression's own. */
  glitch?: number;
  /** Force the talking frame or the blink (otherwise derived from time). */
  mouth?: MouthFrame;
  blink?: boolean;
}

let buf: HTMLCanvasElement | null = null;
let tmp: HTMLCanvasElement | null = null;

/**
 * Face buffers are tiny and redrawn every frame with many small fills, so
 * they live on the CPU (`willReadFrequently`): no GPU round trip per frame.
 */
export function faceCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = SCREEN_W;
  c.height = SCREEN_H;
  c.getContext('2d', { willReadFrequently: true });
  return c;
}
const canvas = faceCanvas;

/** Tear the image: shift bands of rows sideways, flash a few. */
function tear(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, amount: number, t: number) {
  if (amount <= 0.01) return;
  tmp ??= canvas();
  const tc = tmp.getContext('2d')!;
  tc.clearRect(0, 0, SCREEN_W, SCREEN_H);
  tc.drawImage(src, 0, 0);
  const seed = Math.floor(t * 18);
  let y = 0;
  let band = 0;
  while (y < SCREEN_H) {
    const h = 1 + Math.floor(hash(band, seed, 1) * 6);
    const r = hash(band, seed, 2);
    if (r < amount * 0.7) {
      const dx = Math.round((hash(band, seed, 3) * 2 - 1) * (2 + amount * 10));
      ctx.clearRect(0, y, SCREEN_W, h);
      ctx.drawImage(tmp, 0, y, SCREEN_W, h, dx, y, SCREEN_W, h);
      if (r < amount * 0.15) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.35;
        ctx.drawImage(tmp, 0, y, SCREEN_W, h, dx + 2, y, SCREEN_W, h);
        ctx.restore();
      }
    }
    y += h;
    band++;
  }
}

/** Render a face into the 96 × 72 buffer and return it (for the gallery or a texture). */
export function renderFace(bossId: string, expr: Expression, t: number, talking: boolean, opts: FaceOpts = {}): HTMLCanvasElement {
  buf ??= canvas();
  const ctx = buf.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const style = STYLES[bossId];
  if (!style) { renderNoSignal(ctx, t); return buf; }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = style.bg;
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  const salt = bossId.length * 13;
  const s: FaceState = {
    expr, t, talking,
    mouth: opts.mouth ?? mouthAt(t, talking, salt),
    blink: opts.blink ?? (expr !== 'dying' && blinkAt(t, style.blinkPeriod, salt)),
    hp: opts.hp ?? null,
  };
  style.paint(new Gfx(ctx), s);
  style.finish?.(ctx, buf, s);
  // Signal damage: the expression's own, plus occasional interference.
  const spike = hash(Math.floor(t * 3), salt, 11) > 0.94 ? 0.25 : 0;
  const base = expr === 'dying' ? 0.55 : expr === 'hurt' ? 0.22 : 0;
  tear(ctx, buf, Math.min(1, base + spike + (opts.glitch ?? 0)), t);
  return buf;
}

/** A dead channel: what a screen shows with nobody home. */
function renderNoSignal(ctx: CanvasRenderingContext2D, t: number) {
  ctx.fillStyle = '#0b0a12';
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  staticNoise(ctx, SCREEN_W, SCREEN_H, t, 0.25, '#3a3747');
  staticNoise(ctx, SCREEN_W, SCREEN_H, t + 0.5, 0.06, '#8f8aa0');
  const g = new Gfx(ctx);
  g.rect(26, 31, 44, 9, '#0b0a12');
  g.text('NO SIGNAL', 30, 33, '#8f8aa0');
  scanlines(ctx, SCREEN_W, SCREEN_H, 0.3, Math.floor(t * 20));
}

/** Blit the 96 × 72 buffer into a target, at the largest whole scale that fits. */
function blit(ctx: CanvasRenderingContext2D, w: number, h: number, src: HTMLCanvasElement, bg: string) {
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  const k = Math.min(w / SCREEN_W, h / SCREEN_H);
  const s = k >= 1 ? Math.floor(k) : k;
  const dw = Math.round(SCREEN_W * s), dh = Math.round(SCREEN_H * s);
  if (dw !== w || dh !== h) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
  ctx.drawImage(src, Math.floor((w - dw) / 2), Math.floor((h - dh) / 2), dw, dh);
  ctx.restore();
}

/**
 * Draw a boss's face as its machine's screen shows it.
 * `w × h` is the target area (the screen canvas), any size.
 */
export function drawMachineFace(ctx: CanvasRenderingContext2D, w: number, h: number, bossId: string, expression: Expression, t: number, talking: boolean, opts: FaceOpts = {}): void {
  const src = renderFace(bossId, expression, t, talking, opts);
  blit(ctx, w, h, src, STYLES[bossId]?.bg ?? '#0b0a12');
}

/** Draw the dead-channel screen (between fights, or a machine with no boss). */
export function drawNoSignal(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
  buf ??= canvas();
  renderNoSignal(buf.getContext('2d')!, t);
  blit(ctx, w, h, buf, '#0b0a12');
}

// ---- Expression state ------------------------------------------------------------

/**
 * Who is wearing which face right now: a base expression, temporary
 * reactions that wear off (a flinch on a big hit), and a glitch burst that
 * decays. The dialogue director owns one of these per fight.
 */
export class FaceActor {
  /** The resting expression (smug by default: they are all smug). */
  base: Expression = 'smug';
  private temp: Expression | null = null;
  private tempLeft = 0;
  /** Extra signal damage, decaying. */
  glitch = 0;
  talking = false;

  get expr(): Expression { return this.temp ?? this.base; }

  /** Pull a face for a while, then go back to the base. */
  show(expr: Expression, seconds = 2.5): void {
    if (this.base === 'dying') return;
    this.temp = expr;
    this.tempLeft = seconds;
  }

  /** Take a hit: flinch and glitch, scaled by how hard (0..1). */
  hit(share: number): void {
    this.glitch = Math.min(1, this.glitch + 0.25 + share);
    if (share >= 0.2) this.show('hurt', 1 + share * 2);
  }

  update(dt: number): void {
    this.glitch = Math.max(0, this.glitch - dt * 1.4);
    if (this.temp) {
      this.tempLeft -= dt;
      if (this.tempLeft <= 0) this.temp = null;
    }
  }

  reset(base: Expression = 'smug'): void {
    this.base = base;
    this.temp = null;
    this.glitch = 0;
    this.talking = false;
  }
}
