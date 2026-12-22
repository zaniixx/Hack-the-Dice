/**
 * Texture painters. Every surface in the game is painted here, pixel by pixel,
 * into small canvases that are sampled with nearest filtering. Nothing is
 * loaded from disk.
 */
import * as THREE from 'three';
import { drawText, measure } from '../ui/pixel-font';
import { PAL, mix } from './palette';
import type { DieStyle } from './die-styles';

export const FACE_PX = 20;

export function canvasTexture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

/** Deterministic per-pixel noise for dithering. */
const hash = (x: number, y: number, s = 0) => {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Pip centres on a 3×3 grid, by value. */
const PIPS: Record<number, [number, number][]> = {
  1: [[1, 1]],
  2: [[0, 0], [2, 2]],
  3: [[0, 0], [1, 1], [2, 2]],
  4: [[0, 0], [2, 0], [0, 2], [2, 2]],
  5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]],
  6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]],
};

function paintBody(ctx: CanvasRenderingContext2D, s: DieStyle, seed: number) {
  const N = FACE_PX;
  ctx.fillStyle = s.body;
  ctx.fillRect(0, 0, N, N);
  // Soft dither toward the edge colour near the border, so faces read as bevelled.
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const edge = Math.min(x, y, N - 1 - x, N - 1 - y);
      if (edge === 0) { ctx.fillStyle = s.edge; ctx.fillRect(x, y, 1, 1); continue; }
      if (edge === 1 && (x === 1 || y === 1)) { ctx.fillStyle = mix(s.body, '#ffffff', 0.35); ctx.fillRect(x, y, 1, 1); continue; }
      if (edge <= 2 && hash(x, y, seed) < 0.25) { ctx.fillStyle = mix(s.body, s.edge, 0.5); ctx.fillRect(x, y, 1, 1); }
    }
  }
  // Markings: the second thing that tells dice apart.
  ctx.fillStyle = mix(s.body, s.ink, 0.35);
  switch (s.marking) {
    case 'glitch':
      for (let i = 0; i < 5; i++) {
        const y = 3 + Math.floor(hash(i, seed, 7) * 14);
        const x = 3 + Math.floor(hash(seed, i, 9) * 10);
        ctx.fillRect(x, y, 2 + Math.floor(hash(i, i, seed) * 4), 1);
      }
      break;
    case 'stripes':
      for (let x = 3; x < N - 3; x += 4) ctx.fillRect(x, 2, 1, 1), ctx.fillRect(x, N - 3, 1, 1);
      break;
    case 'hazard':
      for (let i = 2; i < N - 2; i += 3) ctx.fillRect(i, 2, 2, 1), ctx.fillRect(i, N - 3, 2, 1);
      break;
    case 'ring':
      ctx.fillRect(3, 3, 1, 1); ctx.fillRect(N - 4, 3, 1, 1); ctx.fillRect(3, N - 4, 1, 1); ctx.fillRect(N - 4, N - 4, 1, 1);
      break;
    case 'stars':
      for (let i = 0; i < 4; i++) ctx.fillRect(3 + Math.floor(hash(i, seed, 3) * 14), 3 + Math.floor(hash(seed, i, 4) * 14), 1, 1);
      break;
    case 'bolt':
      ctx.fillRect(N - 5, 2, 2, 1); ctx.fillRect(N - 6, 3, 2, 1); ctx.fillRect(N - 5, 4, 2, 1);
      break;
    case 'clock': {
      // Twelve ticks on a ring; the quarter hours longer and darker.
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const r = i % 3 === 0 ? 7.6 : 8;
        ctx.fillStyle = i % 3 === 0 ? mix(s.body, s.ink, 0.7) : mix(s.body, s.ink, 0.35);
        ctx.fillRect(Math.round(N / 2 - 0.5 + Math.cos(a) * r), Math.round(N / 2 - 0.5 + Math.sin(a) * r), 1, 1);
      }
      break;
    }
    case 'tesseract':
      // An inner square joined to the face's corners: a cube seen inside a cube.
      ctx.fillStyle = mix(s.body, s.ink, 0.3);
      for (let i = 5; i < N - 5; i++) {
        ctx.fillRect(i, 5, 1, 1); ctx.fillRect(i, N - 6, 1, 1); ctx.fillRect(5, i, 1, 1); ctx.fillRect(N - 6, i, 1, 1);
      }
      for (let i = 2; i < 5; i++) {
        ctx.fillRect(i, i, 1, 1); ctx.fillRect(N - 1 - i, i, 1, 1); ctx.fillRect(i, N - 1 - i, 1, 1); ctx.fillRect(N - 1 - i, N - 1 - i, 1, 1);
      }
      break;
    case 'chrome':
      // Polished: two hard diagonal streaks and a dark sky band.
      for (let y = 1; y < N - 1; y++) {
        for (let x = 1; x < N - 1; x++) {
          const d = x + y;
          if (d > 8 && d < 12) ctx.fillStyle = '#ffffff';
          else if (d > 14 && d < 16) ctx.fillStyle = mix(s.body, '#ffffff', 0.6);
          else if (d > 24 && d < 31) ctx.fillStyle = mix(s.body, s.edge, 0.55);
          else continue;
          ctx.fillRect(x, y, 1, 1);
        }
      }
      break;
    case 'fur':
      // Plush: heavy two-tone noise right to the edge, no bevel.
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const h = hash(x, y, seed + 31);
          if (h < 0.28) { ctx.fillStyle = mix(s.body, s.edge, 0.6); ctx.fillRect(x, y, 1, 1); }
          else if (h > 0.86) { ctx.fillStyle = mix(s.body, '#ffffff', 0.35); ctx.fillRect(x, y, 1, 1); }
        }
      }
      break;
    case 'weight':
      // Lead plugs: a dark slug in each corner, the tell of a doctored die.
      ctx.fillStyle = '#4a4658';
      for (const [x, y] of [[2, 2], [N - 4, 2], [2, N - 4], [N - 4, N - 4]]) {
        ctx.fillRect(x, y, 2, 2);
      }
      ctx.fillStyle = '#8f8aa0';
      for (const [x, y] of [[2, 2], [N - 4, 2], [2, N - 4], [N - 4, N - 4]]) ctx.fillRect(x, y, 1, 1);
      break;
    default:
      break;
  }
}

function paintPips(ctx: CanvasRenderingContext2D, s: DieStyle, value: number) {
  const cells = PIPS[value] ?? [];
  const grid = [3, 8, 13]; // top-left of 4×4 pips on a 20 px face, 1 px apart
  for (const [cx, cy] of cells) {
    const x = grid[cx];
    const y = grid[cy];
    ctx.fillStyle = s.ink;
    // 4×4 with the corners cut: reads round at this size.
    ctx.fillRect(x + 1, y, 2, 4);
    ctx.fillRect(x, y + 1, 4, 2);
    // A lighter lower lip on each pip sells the recess.
    ctx.fillStyle = mix(s.ink, s.body, 0.45);
    ctx.fillRect(x + 1, y + 3, 2, 1);
  }
}

function paintNumeral(ctx: CanvasRenderingContext2D, s: DieStyle, value: number) {
  const text = String(value);
  const scale = measure(text, 2) <= FACE_PX - 6 ? 2 : 1;
  const w = measure(text, scale);
  drawText(ctx, text, Math.floor((FACE_PX - w) / 2), Math.floor((FACE_PX - 7 * scale) / 2), {
    color: s.ink, scale, shadow: mix(s.body, '#ffffff', 0.4),
  });
  // Underline 6 and 9 so they cannot be confused.
  if (value === 6 || value === 9) {
    ctx.fillStyle = s.ink;
    ctx.fillRect(Math.floor((FACE_PX - w) / 2), Math.floor((FACE_PX + 7 * scale) / 2) + 1, w, 1);
  }
}

/** Paint one die face. `value` 0 paints a blank face. */
export function paintFace(s: DieStyle, value: number, seed = 0, forceNumeral = false): HTMLCanvasElement {
  const [c, ctx] = canvas(FACE_PX, FACE_PX);
  paintBody(ctx, s, seed);
  if (value > 0) {
    if (s.pips && value <= 6 && !forceNumeral) paintPips(ctx, s, value);
    else paintNumeral(ctx, s, value);
  }
  return c;
}

/** The tray's floor: matte gunmetal with recessed circuit traces. */
export function paintTrayFloor(w: number, h: number): HTMLCanvasElement {
  const [c, ctx] = canvas(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = hash(x, y, 11);
      ctx.fillStyle = n < 0.06 ? PAL.gun1 : n > 0.97 ? mix(PAL.gun2, PAL.gun3, 0.6) : PAL.gun2;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  // A faint grid every 16 px.
  ctx.fillStyle = mix(PAL.gun2, PAL.gun3, 0.35);
  for (let x = 8; x < w; x += 16) for (let y = 0; y < h; y += 2) ctx.fillRect(x, y, 1, 1);
  for (let y = 8; y < h; y += 16) for (let x = 0; x < w; x += 2) ctx.fillRect(x, y, 1, 1);
  // Circuit traces: random right-angle walks that end in a pad.
  const traceCol = mix(PAL.gun3, PAL.cyan, 0.12);
  const padCol = mix(PAL.gun3, PAL.cyan, 0.3);
  for (let i = 0; i < 26; i++) {
    let x = Math.floor(hash(i, 1, 5) * w);
    let y = Math.floor(hash(i, 2, 5) * h);
    let dir = Math.floor(hash(i, 3, 5) * 4);
    const len = 20 + Math.floor(hash(i, 4, 5) * 60);
    ctx.fillStyle = padCol;
    ctx.fillRect(x - 1, y - 1, 3, 3);
    ctx.fillStyle = traceCol;
    for (let s = 0; s < len; s++) {
      if (hash(i, s, 6) < 0.06) dir = (dir + (hash(s, i, 8) < 0.5 ? 1 : 3)) % 4;
      x += [1, 0, -1, 0][dir];
      y += [0, 1, 0, -1][dir];
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) break;
      ctx.fillRect(x, y, 1, 1);
    }
    ctx.fillStyle = padCol;
    ctx.fillRect(x - 1, y - 1, 2, 2);
  }
  return c;
}

/** The desk the tray sits on: dark worn metal with scuffs. */
export function paintDesk(w: number, h: number): HTMLCanvasElement {
  const [c, ctx] = canvas(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = hash(x >> 1, y >> 1, 21);
      ctx.fillStyle = n < 0.1 ? '#0e0d15' : n > 0.95 ? '#1c1a26' : '#13121b';
      ctx.fillRect(x, y, 1, 1);
    }
  }
  return c;
}

/** The tray's raised lip: bevelled metal with a lit top edge. */
export function paintRim(w: number, h: number): HTMLCanvasElement {
  const [c, ctx] = canvas(w, h);
  ctx.fillStyle = PAL.gun3;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = PAL.gun4;
  ctx.fillRect(0, 0, w, 1);
  for (let x = 2; x < w; x += 6) {
    ctx.fillStyle = PAL.gun2;
    ctx.fillRect(x, Math.floor(h / 2), 2, 1);
  }
  return c;
}
