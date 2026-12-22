/**
 * The boss's face: rendered once per frame into a canvas that the 3D
 * machine's screen samples (WorldScene.setMachineScreen), and optionally drawn
 * as a HUD monitor in screen space.
 *
 * Bosses are machines; their face is whatever their screen shows (painted in
 * render/portraits). Until the 3D machines across the table land, this CRT
 * widget carries the face in the HUD. It reacts to hits, mouths along while
 * the boss talks, and dies when the protocol goes down. When the machines
 * arrive, the same FaceActor drives their in-world screen instead.
 */
import { drawMachineFace, FaceActor, SCREEN_H, SCREEN_W, type Expression } from '../render/portraits/faces';
import { PAL, mix } from '../render/palette';
import { drawText } from './pixel-font';

const BEZEL = 4;

export class FaceMonitor {
  readonly actor = new FaceActor();
  private boss: string | null = null;
  private buf: HTMLCanvasElement;
  private bctx: CanvasRenderingContext2D;
  private t = 0;
  private power = 0;

  constructor() {
    this.buf = document.createElement('canvas');
    this.buf.width = SCREEN_W;
    this.buf.height = SCREEN_H;
    this.bctx = this.buf.getContext('2d')!;
    this.bctx.imageSmoothingEnabled = false;
  }

  /** The face as a canvas, repainted by render(): the machine's screen samples it. */
  get canvas(): HTMLCanvasElement { return this.buf; }

  /** Paint this frame's face into the canvas (call once per frame). */
  render(hp: number | null = null): void {
    if (!this.boss) return;
    drawMachineFace(this.bctx, SCREEN_W, SCREEN_H, this.boss, this.actor.expr, this.t, this.actor.talking, { glitch: this.actor.glitch, hp });
  }

  get width(): number { return SCREEN_W + BEZEL * 2; }
  get height(): number { return SCREEN_H + BEZEL * 2 + 9; }
  get active(): boolean { return !!this.boss; }

  setBoss(id: string | null): void {
    this.boss = id;
    this.actor.reset('smug');
    this.power = 0;
  }

  /** React to a hit; share of max HP, 0..1. */
  hit(share: number): void { this.actor.hit(share); }
  show(expr: Expression, seconds = 2.5): void { this.actor.show(expr, seconds); }
  die(): void { this.actor.reset('dying'); this.actor.glitch = 1; }

  update(dt: number, talking: boolean): void {
    this.t += dt;
    this.power = Math.min(1, this.power + dt * 2.5);
    this.actor.talking = talking;
    this.actor.update(dt);
  }

  draw(ctx: CanvasRenderingContext2D, x: number, y: number, label: string, hp: number | null = null): void {
    if (!this.boss) return;
    const w = this.width;
    const h = SCREEN_H + BEZEL * 2;
    // Bezel: chunky plastic, a lit top edge, a status LED.
    ctx.fillStyle = PAL.void;
    ctx.fillRect(x + 1, y + 1, w, h);
    ctx.fillStyle = PAL.gun3;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = PAL.gun4;
    ctx.fillRect(x + 1, y, w - 2, 1);
    ctx.fillStyle = Math.sin(this.t * 6) > -0.2 ? PAL.red : mix(PAL.red, PAL.void, 0.6);
    ctx.fillRect(x + w - 5, y + h - 3, 2, 1);
    // The screen, drawn 1:1 so every face pixel is a game pixel.
    this.render(hp);
    const sy = y + BEZEL;
    const open = Math.round(SCREEN_H * Math.min(1, this.power * 1.4));
    ctx.fillStyle = '#000';
    ctx.fillRect(x + BEZEL, sy, SCREEN_W, SCREEN_H);
    // CRT power-on: the picture opens from a line in the middle.
    ctx.drawImage(this.buf, 0, (SCREEN_H - open) / 2, SCREEN_W, open, x + BEZEL, sy + (SCREEN_H - open) / 2, SCREEN_W, open);
    drawText(ctx, label, x + w / 2, y + h + 2, { color: PAL.red, align: 'center' });
  }
}
