/**
 * Concept B — Rogue CRT Phosphor / Terminal Hijack title logo for HACK THE DICE.
 *
 * Unboxed, razor-sharp native 1× pixel art drawn via an integer ImageData
 * buffer (no scaled-up HUD font, no anti-aliased canvas text, no faceplate).
 * Blits transparently over the live 3D workbench with soft phosphor bloom.
 *
 * Features:
 *   - Amber corner brackets framing `>_ HACK_THE` in hacker cyan with a live
 *     blinking block cursor.
 *   - Bold geometric ice-white → cyan phosphor `DICE` wordmark (iconic stencil
 *     cut on `D`), horizontal CRT scanlines, crisp bloom aura, and subtle
 *     animated horizontal signal-tear slice on the upper-right of `E`.
 *   - Crisp 2:1 dimetric wireframe-and-solid pixel die on the right with glowing
 *     pips and gently drifting amber/magenta data-spark pixels.
 *   - Minimal dark-backing subtitle line below for effortless readability.
 */
import { PAL, hexToRgb, mix } from '../render/palette';
import { drawText, measure } from './pixel-font';
import { getSettings } from '../app/settings';

type RGB = readonly [number, number, number];

const C = {
  ice: hexToRgb('#f4ffff'),
  whiteCyan: hexToRgb('#d7fdff'),
  cyanBright: hexToRgb('#6df6ff'),
  cyan: hexToRgb(PAL.cyan),          // #4ef2ff
  cyanMid: hexToRgb('#24b6cf'),
  cyanDark: hexToRgb('#116a82'),
  cyanDeep: hexToRgb('#093242'),
  cyanCore: hexToRgb('#0a1b26'),
  amber: hexToRgb(PAL.amber),        // #ffb63d
  amberHi: hexToRgb('#ffe08c'),
  magenta: hexToRgb(PAL.magenta),    // #ff4fa3
  void: hexToRgb(PAL.void),
  bone: hexToRgb(PAL.bone),
  dust: hexToRgb(PAL.dust),
} as const;

// ---- Integer pixel buffer ---------------------------------------------------

class PixelBuf {
  readonly data: Uint8ClampedArray;

  constructor(readonly w: number, readonly h: number) {
    this.data = new Uint8ClampedArray(w * h * 4);
  }

  set(x: number, y: number, rgb: RGB, alpha = 255): void {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || iy < 0 || ix >= this.w || iy >= this.h || alpha <= 0) return;
    const i = (iy * this.w + ix) * 4;
    if (alpha >= 255 || this.data[i + 3] === 0) {
      this.data[i] = rgb[0];
      this.data[i + 1] = rgb[1];
      this.data[i + 2] = rgb[2];
      this.data[i + 3] = alpha;
      return;
    }
    const a = alpha / 255;
    const inv = 1 - a;
    this.data[i] = Math.round(rgb[0] * a + this.data[i] * inv);
    this.data[i + 1] = Math.round(rgb[1] * a + this.data[i + 1] * inv);
    this.data[i + 2] = Math.round(rgb[2] * a + this.data[i + 2] * inv);
    this.data[i + 3] = Math.min(255, Math.round(alpha + this.data[i + 3] * inv));
  }

  rect(x: number, y: number, w: number, h: number, rgb: RGB, alpha = 255): void {
    for (let py = y; py < y + h; py++) {
      for (let px = x; px < x + w; px++) this.set(px, py, rgb, alpha);
    }
  }

  toCanvas(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = this.w;
    c.height = this.h;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(this.data), this.w, this.h), 0, 0);
    return c;
  }
}

// ---- `>_ HACK_THE` custom pixel prompt glyphs -------------------------------

const PROMPT_GLYPHS: Record<string, readonly string[]> = {
  '>': [
    '##...',
    '.##..',
    '..##.',
    '...##',
    '..##.',
    '.##..',
    '##...',
  ],
  '_': [
    '.....',
    '.....',
    '.....',
    '.....',
    '.....',
    '.....',
    '#####',
  ],
  H: [
    '##...##',
    '##...##',
    '##...##',
    '#######',
    '##...##',
    '##...##',
    '##...##',
  ],
  A: [
    '.#####.',
    '##...##',
    '##...##',
    '#######',
    '##...##',
    '##...##',
    '##...##',
  ],
  C: [
    '.######',
    '##.....',
    '##.....',
    '##.....',
    '##.....',
    '##.....',
    '.######',
  ],
  K: [
    '##...##',
    '##..##.',
    '##.##..',
    '####...',
    '##.##..',
    '##..##.',
    '##...##',
  ],
  T: [
    '#######',
    '...#...',
    '...#...',
    '...#...',
    '...#...',
    '...#...',
    '...#...',
  ],
  E: [
    '#######',
    '##.....',
    '##.....',
    '######.',
    '##.....',
    '##.....',
    '#######',
  ],
};

function measurePrompt(text: string, track: number, scale: number): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ') { w += 4 * scale; continue; }
    const g = PROMPT_GLYPHS[ch];
    if (!g) continue;
    w += g[0].length * scale + (i < text.length - 1 ? track : 0);
  }
  return w;
}

function paintPrompt(
  buf: PixelBuf,
  text: string,
  ox: number,
  oy: number,
  track: number,
  scale: number,
  mask: Uint8Array,
): { endX: number; h: number } {
  const h = 7 * scale;
  let x = ox;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ') { x += 4 * scale; continue; }
    const g = PROMPT_GLYPHS[ch];
    if (!g) continue;
    const gw = g[0].length;
    for (let gy = 0; gy < g.length; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        if (g[gy][gx] !== '#') continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = x + gx * scale + sx;
            const py = oy + gy * scale + sy;
            if (px >= 0 && py >= 0 && px < buf.w && py < buf.h) {
              mask[py * buf.w + px] = 1;
            }
            const col = gy * scale + sy <= 1 ? C.whiteCyan : (gy * scale + sy) % 2 === 1 ? C.cyan : C.cyanBright;
            buf.set(px, py, col);
          }
        }
      }
    }
    x += gw * scale + track;
  }
  return { endX: x, h };
}

function paintAmberBracket(buf: PixelBuf, x: number, y: number, h: number, side: 'left' | 'right', arm: number, thick: number): void {
  const top = y;
  const bot = y + h - thick;
  if (side === 'left') {
    buf.rect(x, top, thick, h, C.amber);
    buf.rect(x, top, arm, thick, C.amberHi);
    buf.rect(x, bot, arm, thick, C.amber);
    // Tiny inner shadow dot for crisp pixel contrast
    buf.rect(x - 1, top + 1, 1, h - 1, C.void, 170);
  } else {
    buf.rect(x, top, thick, h, C.amber);
    buf.rect(x - arm + thick, top, arm, thick, C.amberHi);
    buf.rect(x - arm + thick, bot, arm, thick, C.amber);
    buf.rect(x + thick, top + 1, 1, h - 1, C.void, 170);
  }
}

// ---- `DICE` geometric phosphor pixel wordmark -------------------------------

interface WordmarkSpec {
  h: number;
  dW: number;
  iW: number;
  cW: number;
  eW: number;
  gap: number;
  stem: number;
  bar: number;
  dCut: number;
  cCut: number;
  splitH: number;
  midBarH: number;
  eMidShort: number;
}

const WM_DESKTOP: WordmarkSpec = {
  h: 40,
  dW: 54,
  iW: 26,
  cW: 52,
  eW: 48,
  gap: 10,
  stem: 13,
  bar: 9,
  dCut: 10,
  cCut: 10,
  splitH: 4,
  midBarH: 8,
  eMidShort: 7,
};

const WM_COMPACT: WordmarkSpec = {
  h: 32,
  dW: 44,
  iW: 20,
  cW: 42,
  eW: 38,
  gap: 8,
  stem: 10,
  bar: 7,
  dCut: 8,
  cCut: 8,
  splitH: 3,
  midBarH: 6,
  eMidShort: 5,
};

function wordmarkWidth(s: WordmarkSpec): number {
  return s.dW + s.gap + s.iW + s.gap + s.cW + s.gap + s.eW;
}

function buildWordmarkMask(w: number, h: number, ox: number, oy: number, s: WordmarkSpec): { mask: Uint8Array; eRightX: number; eTopY: number } {
  const mask = new Uint8Array(w * h);
  const put = (x: number, y: number) => {
    const px = ox + x;
    const py = oy + y;
    if (px >= 0 && py >= 0 && px < w && py < h) mask[py * w + px] = 1;
  };

  // --- D (iconic horizontal stencil cut on the left stem, echoing Concept B) ---
  let lx = 0;
  const splitY0 = Math.floor(s.h * 0.42);
  const splitY1 = splitY0 + s.splitH - 1;
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.dW; x++) {
      // Clean chamfer on right corners
      if ((s.dW - 1 - x) + y < s.dCut || (s.dW - 1 - x) + (s.h - 1 - y) < s.dCut) continue;
      // Cut out interior hollow
      const inHollowX = x >= s.stem && x <= s.dW - 1 - s.stem;
      const inHollowY = y >= s.bar && y <= s.h - 1 - s.bar;
      if (inHollowX && inHollowY) {
        const rx = s.dW - 1 - s.stem - x;
        const ty = y - s.bar;
        const by = s.h - 1 - s.bar - y;
        if (rx + ty >= 3 && rx + by >= 3) continue;
      }
      // Horizontal hacker stencil notch cutting through the left vertical stem
      if (x < s.stem + 2 && y >= splitY0 && y <= splitY1) continue;
      put(lx + x, y);
    }
  }

  // --- I (crisp solid cyber serif block) ---
  lx += s.dW + s.gap;
  const iShaftW = Math.max(8, Math.round(s.iW * 0.56));
  const iSX0 = Math.floor((s.iW - iShaftW) / 2);
  const iSX1 = iSX0 + iShaftW - 1;
  const iCapH = s.bar - 1;
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.iW; x++) {
      const inShaft = x >= iSX0 && x <= iSX1;
      const inTop = y < iCapH;
      const inBot = y >= s.h - iCapH;
      if (inShaft || inTop || inBot) put(lx + x, y);
    }
  }

  // --- C (bold chamfered left wall, clean open right aperture) ---
  lx += s.iW + s.gap;
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.cW; x++) {
      if (x + y < s.cCut || x + (s.h - 1 - y) < s.cCut) continue;
      const inHollow = x >= s.stem && y >= s.bar && y <= s.h - 1 - s.bar;
      if (inHollow) {
        const ix = x - s.stem;
        const ty = y - s.bar;
        const by = s.h - 1 - s.bar - y;
        if (ix + ty >= 3 && ix + by >= 3) continue;
      }
      put(lx + x, y);
    }
  }

  // --- E (crisp terminal bars with slightly shorter middle arm) ---
  lx += s.cW + s.gap;
  const eRightX = ox + lx + s.eW;
  const eTopY = oy;
  const midY0 = Math.floor((s.h - s.midBarH) / 2);
  const midY1 = midY0 + s.midBarH - 1;
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.eW; x++) {
      const inSpine = x < s.stem;
      const inTop = y < s.bar;
      const inBot = y >= s.h - s.bar;
      const inMid = y >= midY0 && y <= midY1 && x < s.eW - s.eMidShort;
      if (inSpine || inTop || inBot || inMid) put(lx + x, y);
    }
  }

  return { mask, eRightX, eTopY };
}

function paintPhosphorWordmark(buf: PixelBuf, mask: Uint8Array, oy: number, wmH: number): void {
  const { w, h: bh } = buf;
  const has = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < bh && mask[y * w + x] !== 0;

  // 1px deep void outline around the glowing letters so they stay razor-sharp over lit wood
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < w; x++) {
      if (has(x, y)) continue;
      let touch = false;
      for (let dy = -1; dy <= 1 && !touch; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (has(x + dx, y + dy)) { touch = true; break; }
        }
      }
      if (touch) buf.set(x, y, C.cyanDeep, 235);
    }
  }

  // 2px crisp dark anchor shadow downward for punchy separation over workbench
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < w; x++) {
      if (has(x, y - 2) && !has(x, y) && !has(x, y - 1)) buf.set(x, y, C.void, 210);
    }
  }

  // Front phosphor fill: bright ice-white center, vivid cyan edge halo, subtle CRT scanlines
  for (let y = 0; y < bh; y++) {
    const v = Math.max(0, Math.min(1, (y - oy) / Math.max(1, wmH - 1)));
    const scanDark = y % 2 === 1;
    for (let x = 0; x < w; x++) {
      if (!has(x, y)) continue;
      const onEdge = !has(x - 1, y) || !has(x + 1, y) || !has(x, y - 1) || !has(x, y + 1);
      const nearEdge = !has(x - 2, y) || !has(x + 2, y) || !has(x, y - 2) || !has(x, y + 2);

      let col: RGB;
      if (onEdge) {
        col = v < 0.25 ? C.cyanBright : C.cyan;
      } else if (nearEdge) {
        col = v < 0.65 ? C.whiteCyan : C.cyanBright;
      } else {
        col = v < 0.18 || v > 0.86 ? C.whiteCyan : C.ice;
      }

      if (scanDark && !onEdge) {
        col = [Math.round(col[0] * 0.91), Math.round(col[1] * 0.94), Math.round(col[2] * 0.96)];
      }
      buf.set(x, y, col);
    }
  }
}

/** Soft layered cyan phosphor glow drawn strictly outside a combined solid mask. */
function paintGlow(buf: PixelBuf, mask: Uint8Array, radius: number, maxAlpha: number): void {
  const { w, h } = buf;
  const dist = new Float32Array(w * h).fill(999);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) dist[y * w + x] = 0;
    }
  }
  // Cheap two-pass Manhattan/approx Euclidean distance transform
  const INF = 999;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let d = dist[i];
      if (x > 0) d = Math.min(d, dist[i - 1] + 1);
      if (y > 0) d = Math.min(d, dist[i - w] + 1);
      if (x > 0 && y > 0) d = Math.min(d, dist[i - w - 1] + 1.414);
      if (x + 1 < w && y > 0) d = Math.min(d, dist[i - w + 1] + 1.414);
      dist[i] = d;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let d = dist[i];
      if (x + 1 < w) d = Math.min(d, dist[i + 1] + 1);
      if (y + 1 < h) d = Math.min(d, dist[i + w] + 1);
      if (x + 1 < w && y + 1 < h) d = Math.min(d, dist[i + w + 1] + 1.414);
      if (x > 0 && y + 1 < h) d = Math.min(d, dist[i + w - 1] + 1.414);
      dist[i] = d;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = dist[y * w + x];
      if (d <= 0 || d > radius || d >= INF) continue;
      const t = 1 - d / radius;
      const a = Math.round(maxAlpha * t * t);
      if (a > 0) buf.set(x, y, d < 2.2 ? C.cyan : C.cyanMid, a);
    }
  }
}

// ---- Wireframe + translucent-solid 2:1 dimetric isometric pixel die ---------

interface DieAnchor { x: number; y: number; size: number }

function paintWireframeDie(buf: PixelBuf, mask: Uint8Array, cx: number, topY: number, halfW: number): DieAnchor {
  const halfH = halfW >> 1;
  const sideH = halfW;
  const ty = topY;
  const cy = ty + halfH * 2;
  const by = cy + sideH;

  const setDie = (px: number, py: number, rgb: RGB, alpha = 255, markMask = true) => {
    buf.set(px, py, rgb, alpha);
    if (markMask && px >= 0 && py >= 0 && px < buf.w && py < buf.h) {
      mask[py * buf.w + px] = 1;
    }
  };

  // Fill faces with translucent dark-CRT phosphor tint
  for (let dx = -halfW; dx <= halfW; dx++) {
    const adx = Math.abs(dx);
    const step = (adx + 1) >> 1;
    const topEdge = ty + step;
    const midEdge = cy - step;
    const botEdge = by - step;

    for (let y = topEdge; y <= midEdge; y++) {
      // Top face (brightest glass tint)
      const isEdge = adx === halfW || y === topEdge || y === midEdge;
      setDie(cx + dx, y, isEdge ? C.cyanBright : C.cyanDeep, isEdge ? 255 : 210, isEdge);
      if (isEdge && y === topEdge) setDie(cx + dx, y, C.whiteCyan, 255, true);
    }
    if (dx <= 0) {
      for (let y = midEdge + 1; y <= botEdge; y++) {
        const isEdge = dx === -halfW || dx === 0 || y === botEdge || y === midEdge + 1;
        setDie(cx + dx, y, isEdge ? (dx === 0 ? C.whiteCyan : C.cyan) : C.cyanCore, isEdge ? 255 : 220, isEdge);
      }
    } else {
      for (let y = midEdge + 1; y <= botEdge; y++) {
        const isEdge = dx === halfW || y === botEdge || y === midEdge + 1;
        setDie(cx + dx, y, isEdge ? C.cyanMid : C.cyanCore, isEdge ? 255 : 230, isEdge);
      }
    }
  }

  // Crisp glowing inner bevel corners (pixel die read)
  for (let dx = -halfW; dx <= halfW; dx++) {
    const adx = Math.abs(dx);
    const step = (adx + 1) >> 1;
    setDie(cx + dx, cy - step, dx === 0 ? C.ice : C.cyanBright, 255, true);
    setDie(cx + dx, ty + step, C.whiteCyan, 255, true);
    if (dx < 0) setDie(cx + dx, by - step, C.cyan, 255, true);
    else setDie(cx + dx, by - step, C.cyanMid, 255, true);
  }
  for (let y = cy; y <= by; y++) setDie(cx, y, C.whiteCyan, 255, true);

  // Subtle internal wireframe back-edges (dashed faint cyan — reads as holographic!)
  for (let y = ty; y < cy; y++) {
    if (y % 3 === 0) buf.set(cx, y, C.cyanDark, 140);
  }
  const backBotY = ty + sideH;
  for (let dx = 1; dx < halfW; dx++) {
    if (dx % 3 !== 0) continue;
    const step = (dx + 1) >> 1;
    buf.set(cx - dx, backBotY + step, C.cyanDark, 100);
    buf.set(cx + dx, backBotY + step, C.cyanDark, 100);
  }

  // Helper to stamp a bright pixel pip (2×2 on desktop, 2×2 or 1×1 on compact)
  const p = halfW >= 20 ? 3 : 2;
  const pip = (px: number, py: number, bright = true) => {
    const col = bright ? C.ice : C.cyanBright;
    for (let dy = 0; dy < p; dy++) {
      for (let dx = 0; dx < p; dx++) {
        // Chamfer corners on 3×3 pips so they read rounded/crisp
        if (p === 3 && ((dx === 0 || dx === 2) && (dy === 0 || dy === 2))) continue;
        setDie(px + dx, py + dy, dy === 0 ? C.ice : col, 255, true);
      }
    }
  };

  // Top face: 5 pips
  const topCy = ty + halfH;
  const tOffX = Math.round(halfW * 0.42);
  const tOffY = Math.round(halfH * 0.45);
  const pc = Math.floor(p / 2);
  pip(cx - pc, topCy - pc, true);
  pip(cx - tOffX - pc, topCy - pc, true);
  pip(cx + tOffX - pc, topCy - pc, true);
  pip(cx - pc, topCy - tOffY - pc, true);
  pip(cx - pc, topCy + tOffY - pc, true);

  // Left face: 4 pips (projected onto the skewed left quad)
  const lCx = cx - Math.round(halfW * 0.52);
  const lCy = cy + Math.round(sideH * 0.25);
  const lx = Math.round(halfW * 0.24);
  const ly = Math.round(sideH * 0.22);
  const lSkew = Math.round(lx * 0.5);
  pip(lCx - lx - pc, lCy - ly - lSkew - pc, false);
  pip(lCx + lx - pc, lCy - ly + lSkew - pc, false);
  pip(lCx - lx - pc, lCy + ly - lSkew - pc, false);
  pip(lCx + lx - pc, lCy + ly + lSkew - pc, false);

  // Right face: 3 diagonal pips
  const rCx = cx + Math.round(halfW * 0.52);
  const rCy = cy + Math.round(sideH * 0.25);
  const rx = Math.round(halfW * 0.22);
  const ry = Math.round(sideH * 0.22);
  const rSkew = Math.round(rx * 0.5);
  pip(rCx - pc, rCy - pc, false);
  pip(rCx - rx - pc, rCy - ry + rSkew - pc, false);
  pip(rCx + rx - pc, rCy + ry - rSkew - pc, false);

  return { x: cx, y: topCy + Math.round(sideH * 0.35), size: halfW * 2 };
}

// ---- Cached variants --------------------------------------------------------

interface LogoCache {
  canvas: HTMLCanvasElement;
  glowCanvas: HTMLCanvasElement;
  w: number;
  h: number;
  /** Blinking block cursor position in logo coordinates. */
  cursorX: number;
  cursorY: number;
  cursorW: number;
  cursorH: number;
  /** Top-right of the `E` for the subtle CRT signal-tear slice. */
  tearX: number;
  tearY: number;
  /** Anchor for drifting amber/magenta data sparks next to the die. */
  sparkX: number;
  sparkY: number;
  /** Subtitle text & pill layout offset. */
  subtitle: string;
}

const cache: { desktop?: LogoCache; compact?: LogoCache } = {};

function buildLogo(compact: boolean): LogoCache {
  const wm = compact ? WM_COMPACT : WM_DESKTOP;
  const promptScale = compact ? 1 : 2;
  const promptTrack = compact ? 2 : 2;
  const promptText = '>_ HACK_THE';
  const dieHalfW = compact ? 16 : 22;
  const dieGap = compact ? 8 : 12;
  const padX = compact ? 12 : 16;
  const padTop = compact ? 8 : 10;
  const padBot = compact ? 8 : 10;
  const promptH = 7 * promptScale;
  const promptGap = compact ? 7 : 10;
  const cursorW = compact ? 5 : 8;
  const cursorGap = compact ? 3 : 4;
  const bracketGap = compact ? 5 : 8;
  const bracketArm = compact ? 4 : 6;
  const bracketThick = compact ? 1 : 2;

  const wmW = wordmarkWidth(wm);
  const dieTotalW = dieHalfW * 2 + 1;
  const contentW = wmW + dieGap + dieTotalW;
  const w = contentW + padX * 2 + (compact ? 14 : 20); // extra room right for sparks
  const dieTotalH = dieHalfW * 2 + 1;
  const bodyH = Math.max(wm.h, dieTotalH);
  const h = padTop + promptH + promptGap + bodyH + padBot;

  const buf = new PixelBuf(w, h);
  const glowBuf = new PixelBuf(w, h);
  const solidMask = new Uint8Array(w * h);

  // Subtle dark atmospheric plate behind the wordmark (unboxed, soft feathered)
  const wmOX = padX;
  const wmOY = padTop + promptH + promptGap + Math.floor((bodyH - wm.h) / 2);

  // Prompt row centered over the `DICE` wordmark
  const promptW = measurePrompt(promptText, promptTrack, promptScale);
  const promptRowW = promptW + cursorGap + cursorW;
  const promptOX = wmOX + Math.round((wmW - promptRowW) / 2);
  const promptOY = padTop;

  const promptInfo = paintPrompt(buf, promptText, promptOX, promptOY, promptTrack, promptScale, solidMask);
  const cursorX = promptInfo.endX - promptTrack + cursorGap;
  const cursorY = promptOY;

  // Amber corner brackets around `>_ HACK_THE []`
  const bPadY = compact ? 2 : 3;
  paintAmberBracket(buf, promptOX - bracketGap - bracketThick, promptOY - bPadY, promptH + bPadY * 2, 'left', bracketArm, bracketThick);
  paintAmberBracket(buf, cursorX + cursorW + bracketGap, promptOY - bPadY, promptH + bPadY * 2, 'right', bracketArm, bracketThick);

  // Hero `DICE` wordmark
  const { mask: wmMask, eRightX, eTopY } = buildWordmarkMask(w, h, wmOX, wmOY, wm);
  for (let i = 0; i < solidMask.length; i++) if (wmMask[i]) solidMask[i] = 1;
  paintPhosphorWordmark(buf, wmMask, wmOY, wm.h);

  // Wireframe + translucent-solid pixel die on the right
  const dieCX = wmOX + wmW + dieGap + dieHalfW;
  const dieTopY = padTop + promptH + promptGap + Math.floor((bodyH - dieTotalH) / 2);
  const dieAnchor = paintWireframeDie(buf, solidMask, dieCX, dieTopY, dieHalfW);

  // Soft outer cyan phosphor glow on a separate layer
  paintGlow(glowBuf, solidMask, compact ? 7 : 10, compact ? 95 : 115);

  return {
    canvas: buf.toCanvas(),
    glowCanvas: glowBuf.toCanvas(),
    w,
    h,
    cursorX,
    cursorY,
    cursorW,
    cursorH: promptH,
    tearX: eRightX - 18,
    tearY: eTopY + (compact ? 2 : 3),
    sparkX: dieAnchor.x + dieHalfW - 1,
    sparkY: dieAnchor.y,
    subtitle: compact ? 'A DICE ROGUELIKE' : 'A DICE ROGUELIKE OF CORPORATE INTRUSION',
  };
}

function getCache(compact: boolean): LogoCache {
  if (compact) return (cache.compact ??= buildLogo(true));
  return (cache.desktop ??= buildLogo(false));
}

// ---- Drifting spark descriptors ---------------------------------------------

const SPARKS: readonly { dx: number; dy: number; size: number; color: string; speed: number; phase: number }[] = [
  { dx: 6, dy: -16, size: 2, color: PAL.amber, speed: 1.4, phase: 0.2 },
  { dx: 12, dy: -7, size: 2, color: PAL.magenta, speed: 1.1, phase: 1.7 },
  { dx: 15, dy: -2, size: 1, color: PAL.amber, speed: 1.8, phase: 2.9 },
  { dx: 9, dy: 5, size: 2, color: PAL.cyan, speed: 1.3, phase: 4.1 },
  { dx: 17, dy: 11, size: 1, color: PAL.magenta, speed: 1.6, phase: 0.9 },
  { dx: 4, dy: -22, size: 1, color: PAL.cyan, speed: 1.0, phase: 3.3 },
];

// ---- Public draw entry point ------------------------------------------------

export const LOGO_METRICS = {
  get desktop() {
    const c = getCache(false);
    return { w: c.w, h: c.h + 18 };
  },
  get compact() {
    const c = getCache(true);
    return { w: c.w, h: c.h + 16 };
  },
};

export function drawTitleLogo(ctx: CanvasRenderingContext2D, w: number, h: number, time: number): void {
  const portrait = w < h;
  const compact = portrait || w < 380;
  const logo = getCache(compact);

  const ox = Math.round((w - logo.w) / 2);
  const oy = portrait ? Math.round(Math.max(42, h * 0.08)) : Math.round(Math.max(24, h * 0.095));

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Breathing phosphor bloom behind the letters and wireframe die
  const pulse = 0.78 + 0.22 * Math.sin(time * 2.2);
  ctx.globalAlpha = pulse;
  ctx.drawImage(logo.glowCanvas, ox, oy);
  ctx.globalAlpha = 1;

  // Crisp base pixel logo
  ctx.drawImage(logo.canvas, ox, oy);

  // Subtle horizontal CRT signal-tear slice on upper-right of `E` (respects flashes setting)
  if (getSettings().flashes) {
    const tearCycle = time % 4.8;
    const activeTear = tearCycle > 4.45 && tearCycle < 4.66;
    if (activeTear) {
      const shift = tearCycle < 4.55 ? 3 : -2;
      const sy = logo.tearY;
      ctx.drawImage(logo.canvas, logo.tearX, sy, 32, 3, ox + logo.tearX + shift, oy + sy, 32, 3);
      ctx.fillStyle = PAL.cyan;
      ctx.globalAlpha = 0.65;
      ctx.fillRect(ox + logo.tearX - 4 + shift, oy + sy + 1, 10, 1);
      ctx.globalAlpha = 1;
    }
  }

  // Live blinking shell cursor next to `>_ HACK_THE`
  const cursorOn = Math.floor(time * 2.4) % 2 === 0;
  if (cursorOn) {
    ctx.fillStyle = mix(PAL.cyan, PAL.void, 0.25);
    ctx.fillRect(ox + logo.cursorX - 1, oy + logo.cursorY - 1, logo.cursorW + 2, logo.cursorH + 2);
    ctx.fillStyle = PAL.cyan;
    ctx.fillRect(ox + logo.cursorX, oy + logo.cursorY, logo.cursorW, logo.cursorH);
    ctx.fillStyle = '#e6ffff';
    ctx.fillRect(ox + logo.cursorX, oy + logo.cursorY, logo.cursorW, 1);
  }

  // Drifting amber/magenta/cyan data-spark pixels off the wireframe die
  for (const sp of SPARKS) {
    const cyc = (time * sp.speed * 0.45 + sp.phase) % 2;
    const drift = cyc < 1 ? cyc * 6 : (2 - cyc) * 6;
    const alpha = Math.max(0.2, Math.sin(cyc * Math.PI) * 0.95);
    const sx = Math.round(ox + logo.sparkX + sp.dx + (drift * 0.5) - (compact ? 3 : 0));
    const sy = Math.round(oy + logo.sparkY + sp.dy - drift * 0.35);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = sp.color;
    ctx.fillRect(sx, sy, sp.size, sp.size);
  }
  ctx.globalAlpha = 1;

  // Minimal dark-backed subtitle line (unboxed CRT aesthetic)
  const subW = measure(logo.subtitle) + 18;
  const subX = Math.round((w - subW) / 2);
  const subY = oy + logo.h + (compact ? 4 : 2);
  ctx.fillStyle = 'rgba(11,10,18,0.8)';
  ctx.fillRect(subX, subY, subW, 13);
  ctx.fillStyle = mix(PAL.void, PAL.cyan, 0.4);
  ctx.fillRect(subX, subY + 12, subW, 1);
  ctx.fillStyle = PAL.amber;
  ctx.fillRect(subX + 2, subY + 4, 2, 5);
  ctx.fillRect(subX + subW - 4, subY + 4, 2, 5);
  drawText(ctx, logo.subtitle, Math.round(w / 2), subY + 3, { color: PAL.bone, align: 'center', shadow: PAL.void });

  ctx.restore();
}
