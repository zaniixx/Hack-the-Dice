/**
 * Dev page (dev/logos.html): every title logo concept side by side, live, at
 * the game's virtual resolution, scaled up crisp. Links open each one on the
 * real title screen (?logo=N).
 */
import { LOGO_CONCEPTS, drawConcept } from './logo-concepts';

const grid = document.getElementById('grid')!;
const W = 640, H = 170;
const views = LOGO_CONCEPTS.map((c, i) => {
  const fig = document.createElement('figure');
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const cap = document.createElement('figcaption');
  cap.innerHTML = `<b>${i + 1}. ${c.name}</b> · <a href="/?logo=${i + 1}">see it on the title screen</a><br>${c.pitch}`;
  fig.append(canvas, cap);
  grid.append(fig);
  return { c, ctx: canvas.getContext('2d')! };
});

const t0 = performance.now();
const frame = (now: number) => {
  const t = (now - t0) / 1000;
  for (const v of views) {
    v.ctx.clearRect(0, 0, W, H);
    drawConcept(v.c, v.ctx, W, 360, t, undefined);
  }
  requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
