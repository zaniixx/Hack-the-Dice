/**
 * The UI kit: panels, buttons, flying numbers and pixel particles, all drawn
 * on the virtual pixel grid. No DOM. Everything here is in game pixels.
 */
import { PAL, mix } from '../render/palette';
import { drawText, measure } from './pixel-font';

export interface Rect { x: number; y: number; w: number; h: number; }

export const inRect = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

/** A panel with cut corners, a lit top edge and a hard drop shadow. */
export function panel(ctx: CanvasRenderingContext2D, r: Rect, opts: { fill?: string; edge?: string; shadow?: boolean; alpha?: number } = {}) {
  const { fill = PAL.gun1, edge = PAL.gun3, shadow = true, alpha = 1 } = opts;
  const { x, y, w, h } = r;
  ctx.save();
  ctx.globalAlpha *= alpha;
  if (shadow) {
    ctx.fillStyle = 'rgba(5,4,10,0.75)';
    ctx.fillRect(x + 1, y + h, w - 1, 2);
    ctx.fillRect(x + w, y + 2, 1, h - 1);
  }
  ctx.fillStyle = edge;
  ctx.fillRect(x + 1, y, w - 2, h);
  ctx.fillRect(x, y + 1, w, h - 2);
  ctx.fillStyle = fill;
  ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
  ctx.fillStyle = mix(fill, '#ffffff', 0.08);
  ctx.fillRect(x + 2, y + 1, w - 4, 1);
  ctx.restore();
}

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export class Button {
  rect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  visible = true;
  enabled = true;
  hover = false;
  pressed = false;
  /** Brief pulse to draw the eye to it (tutorial, newly available). */
  pulse = 0;

  constructor(
    public label: string,
    public onPress: () => void,
    public variant: ButtonVariant = 'secondary',
    public hint = '',
    public color: string = PAL.cyan,
  ) {}

  layout(x: number, y: number, w: number, h: number): this {
    this.rect = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    return this;
  }

  draw(ctx: CanvasRenderingContext2D, time: number): void {
    if (!this.visible) return;
    const { x, w, h } = this.rect;
    const down = this.pressed && this.enabled ? 2 : 0;
    const y = this.rect.y + down;
    const face = !this.enabled ? PAL.gun2
      : this.variant === 'primary' ? this.color
        : this.variant === 'danger' ? PAL.red
          : this.variant === 'ghost' ? PAL.gun1 : PAL.gun3;
    const faceLit = this.enabled && this.hover ? mix(face, '#ffffff', 0.18) : face;
    const ink = !this.enabled ? PAL.gun4 : this.variant === 'primary' || this.variant === 'danger' ? PAL.void : this.color;
    // Depth: a darker slab under the face that disappears as it is pressed.
    ctx.fillStyle = PAL.void;
    ctx.fillRect(x + 1, this.rect.y + h, w - 2, 3);
    ctx.fillStyle = mix(face, PAL.void, 0.55);
    ctx.fillRect(x, y + 2, w, h - 2 + (2 - down));
    ctx.fillStyle = faceLit;
    ctx.fillRect(x + 1, y, w - 2, h);
    ctx.fillRect(x, y + 1, w, h - 2);
    ctx.fillStyle = mix(faceLit, '#ffffff', 0.3);
    ctx.fillRect(x + 2, y + 1, w - 4, 1);
    if (this.pulse > 0 && this.enabled) {
      const a = 0.5 + 0.5 * Math.sin(time * 8);
      ctx.strokeStyle = `rgba(255,255,255,${(a * this.pulse).toFixed(2)})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(x - 2.5, y - 2.5, w + 5, h + 5);
    }
    const scale = h >= 26 && measure(this.label, 2) < w - 8 ? 2 : 1;
    const textY = y + Math.floor((h - 7 * scale) / 2) - (this.hint && scale === 2 ? 3 : 0);
    drawText(ctx, this.label, x + w / 2, textY, { color: ink, scale, align: 'center', shadow: this.variant === 'primary' ? null : PAL.void });
    if (this.hint && scale === 2) {
      drawText(ctx, this.hint, x + w / 2, y + h - 9, { color: mix(ink, faceLit, 0.4), align: 'center', shadow: null });
    }
  }
}

// ---- Flying numbers ---------------------------------------------------------

interface Flyer {
  text: string;
  color: string;
  scale: number;
  fx: number; fy: number; tx: number; ty: number;
  t: number; dur: number; arc: number;
  onArrive?: () => void;
}

interface Floater { text: string; color: string; scale: number; x: number; y: number; t: number; dur: number; rise: number; }

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number; }

export class Fx {
  private flyers: Flyer[] = [];
  private floaters: Floater[] = [];
  private particles: Particle[] = [];
  trauma = 0;

  get busy(): boolean { return this.flyers.length > 0; }

  fly(text: string, color: string, from: { x: number; y: number }, to: { x: number; y: number }, opts: { dur?: number; scale?: number; arc?: number; onArrive?: () => void } = {}): Promise<void> {
    return new Promise(resolve => {
      this.flyers.push({
        text, color, scale: opts.scale ?? 1, fx: from.x, fy: from.y, tx: to.x, ty: to.y, t: 0,
        dur: opts.dur ?? 0.45, arc: opts.arc ?? 24,
        onArrive: () => { opts.onArrive?.(); resolve(); },
      });
    });
  }

  float(text: string, color: string, x: number, y: number, opts: { scale?: number; dur?: number; rise?: number } = {}): void {
    this.floaters.push({ text, color, x, y, scale: opts.scale ?? 1, t: 0, dur: opts.dur ?? 0.9, rise: opts.rise ?? 18 });
  }

  burst(x: number, y: number, color: string, count = 16, speed = 90): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random());
      this.particles.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - speed * 0.4,
        life: 0, max: 0.4 + Math.random() * 0.5, color, size: Math.random() < 0.3 ? 2 : 1,
      });
    }
  }

  shake(amount: number): void { this.trauma = Math.min(1, this.trauma + amount); }

  update(dt: number): void {
    this.trauma = Math.max(0, this.trauma - dt * 1.8);
    for (const f of this.flyers) {
      f.t += dt;
      if (f.t >= f.dur && f.onArrive) { const cb = f.onArrive; f.onArrive = undefined; cb(); }
    }
    this.flyers = this.flyers.filter(f => f.t < f.dur);
    for (const f of this.floaters) f.t += dt;
    this.floaters = this.floaters.filter(f => f.t < f.dur);
    for (const p of this.particles) {
      p.life += dt;
      p.vy += 220 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.particles = this.particles.filter(p => p.life < p.max);
  }

  shakeOffset(): [number, number] {
    const t = this.trauma * this.trauma;
    if (t < 0.01) return [0, 0];
    return [Math.round((Math.random() * 2 - 1) * 5 * t), Math.round((Math.random() * 2 - 1) * 4 * t)];
  }

  draw(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      ctx.globalAlpha = 1 - p.life / p.max;
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
    }
    ctx.globalAlpha = 1;
    for (const f of this.floaters) {
      const k = f.t / f.dur;
      const y = f.y - f.rise * (1 - Math.pow(1 - k, 3));
      drawText(ctx, f.text, f.x, y, { color: f.color, scale: f.scale, align: 'center', alpha: k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1 });
    }
    for (const f of this.flyers) {
      const k = Math.min(1, f.t / f.dur);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const x = f.fx + (f.tx - f.fx) * e;
      const y = f.fy + (f.ty - f.fy) * e - Math.sin(k * Math.PI) * f.arc;
      drawText(ctx, f.text, x, y, { color: f.color, scale: f.scale, align: 'center' });
    }
  }
}

/** A displayed number that eases toward its target and bumps when it changes. */
export class Counter {
  shown = 0;
  target = 0;
  bump = 0;
  set(v: number, instant = false) {
    if (v !== this.target) this.bump = 1;
    this.target = v;
    if (instant) this.shown = v;
  }
  update(dt: number) {
    this.bump = Math.max(0, this.bump - dt * 5);
    const d = this.target - this.shown;
    this.shown = Math.abs(d) < 0.01 * Math.max(1, Math.abs(this.target)) ? this.target : this.shown + d * Math.min(1, dt * 14);
  }
}

/** Compact number formatting for the HUD. */
export function fmt(n: number): string {
  if (!isFinite(n)) return '∞';
  const a = Math.abs(n);
  if (a < 10000) return String(Math.round(n));
  const units = ['K', 'M', 'B', 'T', 'Q'];
  let u = -1;
  let v = a;
  while (v >= 1000 && u < units.length - 1) { v /= 1000; u++; }
  return `${n < 0 ? '-' : ''}${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)}${units[u]}`;
}

export function fmtMult(n: number): string {
  if (n >= 10000) return fmt(n);
  return Number.isInteger(n) ? String(n) : n.toFixed(n < 10 ? 2 : 1).replace(/0+$/, '').replace(/\.$/, '');
}
