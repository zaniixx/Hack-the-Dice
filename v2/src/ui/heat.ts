/**
 * Counter fire: when BITS or MULT gets big for this stage of the run, its
 * counter catches fire. Smouldering embers, then flames over the top edge,
 * then an inferno with a white-hot core in the counter's own colour.
 *
 * Heat is about the number, not the kill. Each counter is measured on its own
 * against the server's mid-node firewall (whatever the threat level, whichever
 * node you are on), so a blazing MULT says "this is big", never "this is
 * lethal". Damage itself stays hidden until EXECUTE.
 */
import { PATTERN_CURVE, baseNodeHP } from '../engine/difficulty';
import type { Rect } from './kit';

export type CounterKind = 'bits' | 'mult';

/** What a counter has to reach to count as big on this server. */
export function heatReference(kind: CounterKind, server: number): number {
  const root = Math.sqrt(baseNodeHP(Math.max(1, Math.floor(server)), 3, PATTERN_CURVE));
  // Calibrated on the v0.3.1 curve, where a node takes about two executes: on
  // server 1 BITS starts to burn around 40 and MULT around 15.
  return root * (kind === 'bits' ? 1.4 : 0.5);
}

/** The value/reference ratios where a counter smoulders (1), blazes (2), roars (3). */
export const HEAT_STEPS = [1.3, 2.5, 5] as const;

/** Continuous heat 0..3 for a counter value: 0 is cold, each whole number a level. */
export function heatOf(kind: CounterKind, value: number, server: number): number {
  const r = value / heatReference(kind, server);
  const [a, b, c] = HEAT_STEPS;
  if (!(r >= a)) return 0;
  if (r < b) return 1 + (r - a) / (b - a);
  if (r < c) return 2 + (r - b) / (c - b);
  return 3;
}

/** Fire palette, dark to white-hot. Index 0 is empty; low indices are translucent smoke-red. */
const PALETTE = [
  '#000000', '#2a0b0a', '#4a0f0b', '#6b140c', '#8c1b0e', '#ad240f', '#c9330f', '#e04512',
  '#f05e17', '#f77a1d', '#fb9726', '#fdb232', '#fdc943', '#fedd66', '#ffee96', '#fff8cf', '#ffffff',
];
const TOP = PALETTE.length - 1;
const ROWS = 26;

interface Ember { x: number; y: number; vx: number; vy: number; age: number; life: number }

const hex = (c: string): [number, number, number] => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
const PALETTE_RGB = PALETTE.map(hex);
const mixRgb = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] =>
  [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * t)) as [number, number, number];

/**
 * The flames: a heat grid above the counter, seeded along its top edge and
 * spread upward with random decay and drift (the classic pixel fire), drawn
 * 1:1 in game pixels. Embers are separate sparks that fly higher.
 */
export class CounterFire {
  /** Smoothed heat, 0..3. */
  heat = 0;
  private cols = 0;
  private grid = new Uint8Array(0);
  private canvas: HTMLCanvasElement | null = null;
  private img: ImageData | null = null;
  private embers: Ember[] = [];
  private acc = 0;
  private emberAcc = 0;
  private t = 0;
  private lastLevel = 0;
  private rect = { x: 0, y: 0, w: 0, h: 0 };
  private lit = false;
  private hotRgb: [number, number, number];

  /** The counter's colour: the inferno's core burns in it. */
  constructor(hot: string) { this.hotRgb = hex(hot); }

  /**
   * Advance. `target` is heatOf(...) for what the counter shows now; returns
   * the new whole level when it just went up (for a sound), else 0.
   */
  update(dt: number, rect: Rect, target: number): number {
    this.t += dt;
    this.rect = { ...rect };
    const rise = target > this.heat ? 6 : 1.2;
    this.heat += (target - this.heat) * Math.min(1, dt * rise);
    if (this.heat < 0.02) this.heat = 0;
    const level = this.heat >= 0.95 ? Math.floor(this.heat + 0.05) : 0;
    const up = level > this.lastLevel ? level : 0;
    this.lastLevel = level;

    const cols = Math.max(4, Math.round(rect.w));
    if (cols !== this.cols) { this.cols = cols; this.grid = new Uint8Array(cols * ROWS); this.canvas = null; }
    this.acc += dt;
    while (this.acc >= 1 / 30) { this.acc -= 1 / 30; this.step(); }

    const h = this.heat;
    if (h > 0.3) {
      this.emberAcc += dt * (2 + h * 6);
      while (this.emberAcc >= 1) {
        this.emberAcc -= 1;
        this.embers.push({
          x: rect.x + 2 + Math.random() * (rect.w - 4), y: rect.y - 4 - Math.random() * 4 * h,
          vx: (Math.random() - 0.5) * 10, vy: -(20 + Math.random() * 18 + h * 8), age: 0, life: 0.5 + Math.random() * 0.7,
        });
      }
    }
    for (const e of this.embers) {
      e.age += dt;
      e.x += (e.vx + Math.sin(this.t * 7 + e.y * 0.3) * 6) * dt;
      e.y += e.vy * dt;
    }
    this.embers = this.embers.filter(e => e.age < e.life);
    return up;
  }

  private step(): void {
    const h = this.heat;
    const { cols, grid } = this;
    // Hotter: a hotter seed and a slower fall-off per row, so taller, brighter
    // flames (about 8 rows smouldering, 14 blazing, 22 roaring).
    const seed = h <= 0 ? 0 : h < 1 ? Math.round(6 + 6 * h) : Math.round(12 + 2 * Math.min(2, h - 1));
    const rate = h < 1 ? 2.2 : 1.5 - 0.39 * Math.min(2, h - 1);
    const base = (ROWS - 1) * cols;
    for (let x = 0; x < cols; x++) {
      // A ragged seed: flames come in tongues, not a flat sheet.
      const tongue = 0.5 + 0.5 * Math.sin(x * 0.45 + this.t * 3.1) * Math.sin(x * 0.17 - this.t * 1.7);
      grid[base + x] = h <= 0 ? 0 : Math.max(0, Math.round(seed - (1 - tongue) * 2 - (Math.random() < 0.25 ? 1 : 0)));
    }
    let any = false;
    for (let y = 0; y < ROWS - 1; y++) {
      for (let x = 0; x < cols; x++) {
        const src = grid[(y + 1) * cols + x];
        const drift = Math.floor(Math.random() * 3) - 1;
        const dx = Math.max(0, Math.min(cols - 1, x + drift));
        const dec = Math.round(rate * (0.4 + Math.random() * 1.2));
        const v = Math.max(0, src - dec);
        grid[y * cols + dx] = v;
        if (v) any = true;
      }
    }
    this.lit = any || h > 0;
  }

  /** How much the counter's frame should glow and flicker, 0..1. */
  get glow(): number {
    return this.heat <= 0 ? 0 : Math.min(1, this.heat / 2.2) * (0.75 + 0.25 * Math.sin(this.t * 23) * Math.sin(this.t * 7));
  }

  /** A warm tint for the frame (amber, then red, then the white-hot core). */
  get edge(): string {
    return this.heat > 2.6 ? '#fff6c8' : this.heat > 1.6 ? '#ff7a2e' : '#ffb63d';
  }

  reset(): void { this.grid.fill(0); this.embers = []; this.heat = 0; this.lastLevel = 0; }

  draw(ctx: CanvasRenderingContext2D): void {
    if (this.lit && this.cols) {
      if (!this.canvas) {
        this.canvas = document.createElement('canvas');
        this.canvas.width = this.cols;
        this.canvas.height = ROWS;
        this.img = this.canvas.getContext('2d')!.createImageData(this.cols, ROWS);
      }
      const d = this.img!.data;
      // Past ~2.6 the white-hot core takes on the counter's own colour.
      const core = Math.max(0, Math.min(1, (this.heat - 2.4) / 0.6));
      for (let i = 0; i < this.grid.length; i++) {
        const v = this.grid[i];
        const o = i * 4;
        if (!v) { d[o + 3] = 0; continue; }
        // Brightened: most of a flame's body reads orange-yellow, not ember-red.
        const idx = Math.min(TOP, Math.round(TOP * Math.pow(v / TOP, 0.65)));
        let rgb = PALETTE_RGB[idx];
        if (core > 0 && idx >= TOP - 3) rgb = mixRgb(rgb, mixRgb(this.hotRgb, [255, 255, 255], 0.35), core * (idx - (TOP - 4)) / 4);
        d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2];
        d[o + 3] = v < 2 ? 120 : 255;
      }
      const c2 = this.canvas.getContext('2d')!;
      c2.putImageData(this.img!, 0, 0);
      ctx.drawImage(this.canvas, Math.round(this.rect.x), Math.round(this.rect.y) - ROWS + 1);
    }
    if (this.embers.length) {
      ctx.save();
      for (const e of this.embers) {
        const k = e.age / e.life;
        ctx.globalAlpha = 1 - k * 0.7;
        ctx.fillStyle = k < 0.4 ? '#ffe066' : '#ff7a2e';
        ctx.fillRect(Math.round(e.x), Math.round(e.y), 1, 1);
      }
      ctx.restore();
    }
  }
}
