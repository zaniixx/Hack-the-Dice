/**
 * Native 1x pixel-art title crest for HACK THE DICE.
 *
 * Rasterized onto exact integer pixels via an ImageData buffer and cached into
 * offscreen canvases (desktop + compact/portrait), then blitted on integer
 * coordinates with imageSmoothingEnabled = false.
 *
 * Per-frame overlays add:
 * - Diagonal metallic specular glint masked strictly to DICE front-face pixels
 * - Live cyan & amber data pulses traveling along recessed PCB traces
 * - Breathing cyan/magenta die rim shimmer + live lime/cyan status LEDs
 * - Occasional brief 1-2px CRT scanline slice (only when settings.flashes is on)
 */
import { PAL, hexToRgb, mix } from '../render/palette';
import { drawText, measure } from './pixel-font';
import { getSettings } from '../app/settings';

type RGB = readonly [number, number, number];

// ---- Palette ramps (derived strictly from PAL) ------------------------------

const C = {
  void: hexToRgb(PAL.void),
  gunDeep: hexToRgb('#100f18'),
  gunBay: hexToRgb('#14131f'),
  gunBayStripe: hexToRgb('#171624'),
  gun1: hexToRgb(PAL.gun1),
  gun2: hexToRgb(PAL.gun2),
  gun3: hexToRgb(PAL.gun3),
  gun4: hexToRgb(PAL.gun4),
  gunSpec: hexToRgb('#7a7594'),

  traceShadow: hexToRgb('#0c0b13'),
  traceLine: hexToRgb('#28263b'),
  traceHi: hexToRgb('#35324c'),
  padRing: hexToRgb('#44405c'),

  ivorySpec: hexToRgb('#fffcf2'),
  ivorySheen: hexToRgb('#fbf6e8'),
  ivoryHi: hexToRgb('#f6f0de'),
  ivoryMid: hexToRgb('#e6dec8'),
  ivoryLow: hexToRgb('#cfc5ae'),
  ivoryShade: hexToRgb('#b6ab94'),
  ivoryLip: hexToRgb('#998e78'),

  rimCyanStrong: hexToRgb(mix('#f6f0de', PAL.cyan, 0.58)),
  rimCyanSoft: hexToRgb(mix('#e6dec8', PAL.cyan, 0.30)),
  rimCyanTop: hexToRgb('#ccf9ff'),
  rimMagStrong: hexToRgb(mix('#f6f0de', PAL.magenta, 0.54)),
  rimMagSoft: hexToRgb(mix('#e6dec8', PAL.magenta, 0.28)),
  rimMagTop: hexToRgb('#ffd8ec'),

  extHi: hexToRgb('#4f4473'),
  extMid: hexToRgb('#352d52'),
  extLow: hexToRgb('#241e3b'),
  extDeep: hexToRgb('#181429'),
  extCyan: hexToRgb('#245d78'),
  extMag: hexToRgb('#6b244e'),

  engraveDark: hexToRgb('#151320'),
  engraveMid: hexToRgb('#242034'),
  engraveGroove: hexToRgb('#9d937e'),

  hdrTop: hexToRgb('#fffcf2'),
  hdrHi: hexToRgb('#ebe5d8'),
  hdrMid: hexToRgb('#c9c3d4'),
  hdrLow: hexToRgb('#9790aa'),

  dieTopHi: hexToRgb('#fffcf2'),
  dieTop: hexToRgb('#f4eedb'),
  dieTopShade: hexToRgb('#e4dcc6'),
  dieLeftHi: hexToRgb('#dad3c0'),
  dieLeft: hexToRgb('#c7c0ae'),
  dieLeftShade: hexToRgb('#b0a896'),
  dieLeftCyan: hexToRgb(mix('#c7c0ae', PAL.cyan, 0.52)),
  dieRightHi: hexToRgb('#a69e8e'),
  dieRight: hexToRgb('#948b7d'),
  dieRightShade: hexToRgb('#7d7468'),
  dieRightMag: hexToRgb(mix('#948b7d', PAL.magenta, 0.48)),
  dieCreaseDark: hexToRgb('#6a6258'),
  diePip: hexToRgb('#181624'),
  diePipHi: hexToRgb('#d8d0bc'),

  cyan: hexToRgb(PAL.cyan),
  cyanDim: hexToRgb(mix(PAL.cyan, PAL.gun1, 0.58)),
  magenta: hexToRgb(PAL.magenta),
  magentaDim: hexToRgb(mix(PAL.magenta, PAL.gun1, 0.58)),
  amber: hexToRgb(PAL.amber),
  amberDim: hexToRgb(mix(PAL.amber, PAL.gun1, 0.55)),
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
    const x1 = x + w;
    const y1 = y + h;
    for (let py = y; py < y1; py++) {
      for (let px = x; px < x1; px++) this.set(px, py, rgb, alpha);
    }
  }

  hline(x0: number, x1: number, y: number, rgb: RGB, alpha = 255): void {
    const a = Math.min(x0, x1);
    const b = Math.max(x0, x1);
    for (let px = a; px <= b; px++) this.set(px, y, rgb, alpha);
  }

  vline(x: number, y0: number, y1: number, rgb: RGB, alpha = 255): void {
    const a = Math.min(y0, y1);
    const b = Math.max(y0, y1);
    for (let py = a; py <= b; py++) this.set(x, py, rgb, alpha);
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

/** True if (x, y) is inside a 45-degree chamfered rectangle. */
function inChamfer(x: number, y: number, rx: number, ry: number, rw: number, rh: number, cut: number): boolean {
  const lx = x - rx;
  const ly = y - ry;
  if (lx < 0 || ly < 0 || lx >= rw || ly >= rh) return false;
  const dx = Math.min(lx, rw - 1 - lx);
  const dy = Math.min(ly, rh - 1 - ly);
  return dx + dy >= cut;
}

// ---- Custom native pixel display glyphs for "HACK THE" ----------------------

const HEADER_GLYPHS_DESKTOP: Record<string, readonly string[]> = {
  H: [
    '##.....##',
    '##.....##',
    '##.....##',
    '##.....##',
    '#########',
    '#########',
    '##.....##',
    '##.....##',
    '##.....##',
    '##.....##',
  ],
  A: [
    '..#####..',
    '.#######.',
    '##.....##',
    '##.....##',
    '##.....##',
    '#########',
    '#########',
    '##.....##',
    '##.....##',
    '##.....##',
  ],
  C: [
    '.#######.',
    '#########',
    '##.....##',
    '##.......',
    '##.......',
    '##.......',
    '##.......',
    '##.....##',
    '#########',
    '.#######.',
  ],
  K: [
    '##.....##',
    '##....##.',
    '##...##..',
    '##..##...',
    '#####....',
    '#####....',
    '##..##...',
    '##...##..',
    '##....##.',
    '##.....##',
  ],
  T: [
    '#########',
    '#########',
    '...###...',
    '...###...',
    '...###...',
    '...###...',
    '...###...',
    '...###...',
    '...###...',
    '...###...',
  ],
  E: [
    '#########',
    '#########',
    '##.......',
    '##.......',
    '#######..',
    '#######..',
    '##.......',
    '##.......',
    '#########',
    '#########',
  ],
};

const HEADER_GLYPHS_COMPACT: Record<string, readonly string[]> = {
  H: [
    '##...##',
    '##...##',
    '##...##',
    '##...##',
    '#######',
    '#######',
    '##...##',
    '##...##',
    '##...##',
    '##...##',
  ],
  A: [
    '.#####.',
    '#######',
    '##...##',
    '##...##',
    '##...##',
    '#######',
    '#######',
    '##...##',
    '##...##',
    '##...##',
  ],
  C: [
    '.#####.',
    '#######',
    '##...##',
    '##.....',
    '##.....',
    '##.....',
    '##.....',
    '##...##',
    '#######',
    '.#####.',
  ],
  K: [
    '##...##',
    '##..##.',
    '##.##..',
    '####...',
    '####...',
    '####...',
    '##.##..',
    '##..##.',
    '##...##',
    '##...##',
  ],
  T: [
    '#######',
    '#######',
    '..###..',
    '..###..',
    '..###..',
    '..###..',
    '..###..',
    '..###..',
    '..###..',
    '..###..',
  ],
  E: [
    '#######',
    '#######',
    '##.....',
    '##.....',
    '#####..',
    '#####..',
    '##.....',
    '##.....',
    '#######',
    '#######',
  ],
};

// ---- Bespoke DICE wordmark mask & engrave generator -------------------------

interface WordmarkSpec {
  faceH: number;
  extrude: number;
  gap: number;
  dW: number;
  iW: number;
  cW: number;
  eW: number;
  stem: number;
  bar: number;
  dRightWall: number;
  dRightCut: number;
  cLeftCut: number;
  innerCut: number;
  capH: number;
  iShaft: number;
  eMidH: number;
  eMidShort: number;
  cLip: number;
  pipSize: number;
}

const WORDMARK_DESKTOP: WordmarkSpec = {
  faceH: 38,
  extrude: 5,
  gap: 10,
  dW: 58,
  iW: 30,
  cW: 56,
  eW: 54,
  stem: 14,
  bar: 10,
  dRightWall: 13,
  dRightCut: 12,
  cLeftCut: 11,
  innerCut: 5,
  capH: 9,
  iShaft: 14,
  eMidH: 8,
  eMidShort: 8,
  cLip: 3,
  pipSize: 3,
};

const WORDMARK_COMPACT: WordmarkSpec = {
  faceH: 30,
  extrude: 4,
  gap: 8,
  dW: 46,
  iW: 24,
  cW: 44,
  eW: 42,
  stem: 11,
  bar: 8,
  dRightWall: 10,
  dRightCut: 10,
  cLeftCut: 9,
  innerCut: 4,
  capH: 7,
  iShaft: 10,
  eMidH: 6,
  eMidShort: 6,
  cLip: 2,
  pipSize: 2,
};

interface WordmarkData {
  totalW: number;
  glintX: Int16Array;
  glintY: Int16Array;
  glintBucketStart: Int32Array;
  glintBucketCount: number;
}

function paintWordmark(buf: PixelBuf, ox: number, oy: number, s: WordmarkSpec): WordmarkData {
  const totalW = s.dW + s.gap + s.iW + s.gap + s.cW + s.gap + s.eW;
  const pad = 2;
  const mw = totalW + pad * 2;
  const mh = s.faceH + s.extrude + pad * 2;

  const face = new Uint8Array(mw * mh);
  const letterId = new Uint8Array(mw * mh); // 1=D, 2=I, 3=C, 4=E
  // 1 = recessed pip core, 2 = bright catchlight lip, 3 = hairline recessed groove
  const engrave = new Uint8Array(mw * mh);

  const idx = (x: number, y: number) => (y + pad) * mw + (x + pad);
  const setFace = (x: number, y: number, id: number) => {
    if (x < 0 || y < 0 || x >= totalW || y >= s.faceH) return;
    const k = idx(x, y);
    face[k] = 1;
    letterId[k] = id;
  };
  const stampPip = (px: number, py: number, size: number) => {
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        engrave[idx(px + dx, py + dy)] = 1;
      }
    }
    // 1px bottom-right catchlight rim for engraved depth
    for (let dx = 0; dx < size; dx++) {
      const k = idx(px + dx, py + size);
      if (face[k] && engrave[k] === 0) engrave[k] = 2;
    }
    for (let dy = 0; dy <= size; dy++) {
      const k = idx(px + size, py + dy);
      if (face[k] && engrave[k] === 0) engrave[k] = 2;
    }
  };
  const stampGroove = (gx: number, gy: number) => {
    const k = idx(gx, gy);
    if (face[k] && engrave[k] === 0) engrave[k] = 3;
  };

  // --- Letter D (id = 1) ---
  let lx = 0;
  for (let y = 0; y < s.faceH; y++) {
    for (let x = 0; x < s.dW; x++) {
      if (x + y < 2 || x + (s.faceH - 1 - y) < 2) continue;
      if ((s.dW - 1 - x) + y < s.dRightCut || (s.dW - 1 - x) + (s.faceH - 1 - y) < s.dRightCut) continue;
      const inHollowX = x >= s.stem && x <= s.dW - 1 - s.dRightWall;
      const inHollowY = y >= s.bar && y <= s.faceH - 1 - s.bar;
      if (inHollowX && inHollowY) {
        const rx = s.dW - 1 - s.dRightWall - x;
        const ty = y - s.bar;
        const by = s.faceH - 1 - s.bar - y;
        if (rx + ty >= s.innerCut && rx + by >= s.innerCut) continue;
      }
      setFace(lx + x, y, 1);
    }
  }
  {
    const px = Math.floor((s.stem - s.pipSize) / 2);
    const py1 = s.bar + 1;
    const py2 = s.faceH - s.bar - 1 - s.pipSize;
    stampPip(lx + px, py1, s.pipSize);
    stampPip(lx + px, py2, s.pipSize);
    const gx = lx + Math.floor(s.stem / 2);
    for (let y = py1 + s.pipSize + 2; y <= py2 - 2; y++) stampGroove(gx, y);
  }

  // --- Letter I (id = 2) ---
  lx += s.dW + s.gap;
  const shaftX0 = Math.floor((s.iW - s.iShaft) / 2);
  const shaftX1 = shaftX0 + s.iShaft - 1;
  const serifStep = 3;
  for (let y = 0; y < s.faceH; y++) {
    for (let x = 0; x < s.iW; x++) {
      const inShaft = x >= shaftX0 && x <= shaftX1;
      const inTopCap = y < s.capH && x + y >= 2 && (s.iW - 1 - x) + y >= 2;
      const inBotCap = y >= s.faceH - s.capH && x + (s.faceH - 1 - y) >= 2 && (s.iW - 1 - x) + (s.faceH - 1 - y) >= 2;
      let inBevel = false;
      if (y >= s.capH && y < s.capH + serifStep) {
        const inset = (y - s.capH + 1) * 2;
        if (x >= shaftX0 - serifStep * 2 + inset && x <= shaftX1 + serifStep * 2 - inset) inBevel = true;
      }
      if (y < s.faceH - s.capH && y >= s.faceH - s.capH - serifStep) {
        const inset = (s.faceH - s.capH - y) * 2;
        if (x >= shaftX0 - serifStep * 2 + inset && x <= shaftX1 + serifStep * 2 - inset) inBevel = true;
      }
      if (inShaft || inTopCap || inBotCap || inBevel) setFace(lx + x, y, 2);
    }
  }
  {
    const midSize = s.pipSize === 3 ? 4 : 2;
    const px = lx + Math.floor((s.iW - midSize) / 2);
    const py = Math.floor((s.faceH - midSize) / 2);
    stampPip(px, py, midSize);
    const cx = lx + Math.floor(s.iW / 2);
    stampGroove(cx, py - 3);
    stampGroove(cx, py - 4);
    stampGroove(cx, py + midSize + 2);
    stampGroove(cx, py + midSize + 3);
  }

  // --- Letter C (id = 3) ---
  lx += s.iW + s.gap;
  const cRightCut = s.pipSize === 3 ? 3 : 2;
  for (let y = 0; y < s.faceH; y++) {
    for (let x = 0; x < s.cW; x++) {
      if (x + y < s.cLeftCut || x + (s.faceH - 1 - y) < s.cLeftCut) continue;
      if ((s.cW - 1 - x) + y < cRightCut || (s.cW - 1 - x) + (s.faceH - 1 - y) < cRightCut) continue;
      if (x >= s.stem && y >= s.bar && y <= s.faceH - 1 - s.bar) {
        const ix = x - s.stem;
        const ty = y - s.bar;
        const by = s.faceH - 1 - s.bar - y;
        const inLeftCorner = ix + ty < s.innerCut || ix + by < s.innerCut;
        const rx = s.cW - 1 - x;
        const lipZone = rx < s.stem - 2;
        const inTopLip = lipZone && ty < s.cLip && rx < (s.stem - 2) - ty;
        const inBotLip = lipZone && by < s.cLip && rx < (s.stem - 2) - by;
        if (!inLeftCorner && !inTopLip && !inBotLip) continue;
      }
      setFace(lx + x, y, 3);
    }
  }
  {
    const px = lx + s.cW - s.pipSize - (s.pipSize === 3 ? 5 : 4);
    const topY = Math.floor((s.bar - s.pipSize) / 2);
    const botY = s.faceH - s.bar + Math.floor((s.bar - s.pipSize) / 2);
    stampPip(px, topY, s.pipSize);
    stampPip(px, botY, s.pipSize);
    const gx = lx + Math.floor(s.stem / 2);
    for (let y = s.bar + 2; y <= s.faceH - s.bar - 3; y++) stampGroove(gx, y);
  }

  // --- Letter E (id = 4) ---
  lx += s.cW + s.gap;
  const eMidY0 = Math.floor((s.faceH - s.eMidH) / 2);
  const eMidY1 = eMidY0 + s.eMidH - 1;
  const eMidW = s.eW - s.eMidShort;
  const eCut = s.pipSize === 3 ? 3 : 2;
  for (let y = 0; y < s.faceH; y++) {
    for (let x = 0; x < s.eW; x++) {
      const inSpine = x < s.stem && x + y >= eCut && x + (s.faceH - 1 - y) >= eCut;
      const inTop = y < s.bar && (s.eW - 1 - x) + y >= eCut && x + y >= eCut;
      const inBot = y >= s.faceH - s.bar && (s.eW - 1 - x) + (s.faceH - 1 - y) >= eCut && x + (s.faceH - 1 - y) >= eCut;
      const inMid = y >= eMidY0 && y <= eMidY1 && x < eMidW && (eMidW - 1 - x) + (eMidY1 - y) >= eCut;
      if (inSpine || inTop || inBot || inMid) setFace(lx + x, y, 4);
    }
  }
  {
    const px = lx + s.eW - s.pipSize - (s.pipSize === 3 ? 5 : 4);
    const topY = Math.floor((s.bar - s.pipSize) / 2);
    const botY = s.faceH - s.bar + Math.floor((s.bar - s.pipSize) / 2);
    stampPip(px, topY, s.pipSize);
    stampPip(px, botY, s.pipSize);
    const gx = lx + Math.floor(s.stem / 2);
    for (let y = s.bar + 2; y <= s.faceH - s.bar - 3; y++) stampGroove(gx, y);
  }

  // Build 3D downward extrusion map (depth 1..s.extrude below face pixels)
  const extrude = new Uint8Array(mw * mh);
  const extrudeId = new Uint8Array(mw * mh);
  for (let my = 0; my < mh; my++) {
    for (let mx = 0; mx < mw; mx++) {
      const k = my * mw + mx;
      if (face[k]) continue;
      for (let d = 1; d <= s.extrude; d++) {
        if (my - d >= 0 && face[(my - d) * mw + mx]) {
          extrude[k] = d;
          extrudeId[k] = letterId[(my - d) * mw + mx];
          break;
        }
      }
    }
  }

  const hasSolid = (mx: number, my: number) => {
    if (mx < 0 || my < 0 || mx >= mw || my >= mh) return false;
    const k = my * mw + mx;
    return face[k] !== 0 || extrude[k] !== 0;
  };
  const hasFace = (mx: number, my: number) => {
    if (mx < 0 || my < 0 || mx >= mw || my >= mh) return false;
    return face[my * mw + mx] !== 0;
  };

  // Subtle 2px cast drop shadow onto the recessed PCB bay below the letters
  for (let my = 0; my < mh; my++) {
    for (let mx = 0; mx < mw; mx++) {
      if (hasSolid(mx, my)) {
        buf.set(ox + mx - pad + 1, oy + my - pad + 2, C.void, 150);
      }
    }
  }

  // Pass 1: 8-connected crisp 1px PAL.void ink silhouette
  for (let my = 0; my < mh; my++) {
    for (let mx = 0; mx < mw; mx++) {
      if (hasSolid(mx, my)) continue;
      let touch = false;
      for (let dy = -1; dy <= 1 && !touch; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (hasSolid(mx + dx, my + dy)) { touch = true; break; }
        }
      }
      if (touch) buf.set(ox + mx - pad, oy + my - pad, C.void);
    }
  }

  // Pass 2: 3D extruded metallic violet-indigo lower walls
  for (let my = 0; my < mh; my++) {
    for (let mx = 0; mx < mw; mx++) {
      const k = my * mw + mx;
      const d = extrude[k];
      if (d === 0) continue;
      const px = ox + mx - pad;
      const py = oy + my - pad;
      const leftExposed = !hasSolid(mx - 1, my);
      const rightExposed = !hasSolid(mx + 1, my);
      const id = extrudeId[k];

      let col: RGB;
      if (d === 1) col = C.extHi;
      else if (d === 2) col = C.extMid;
      else if (d <= s.extrude - 1) col = C.extLow;
      else col = C.extDeep;

      if (leftExposed && id <= 2 && d <= s.extrude - 1) col = C.extCyan;
      else if (rightExposed && id >= 3 && d <= s.extrude - 1) col = C.extMag;

      buf.set(px, py, col);
    }
  }

  // Pass 3: Banded metallic bone-ivory front face + bevels + rim bounce + engraving
  const maxDiag = totalW + Math.round(s.faceH * 0.7) + 2;
  const diagCounts = new Int32Array(maxDiag);
  const facePixelsX: number[] = [];
  const facePixelsY: number[] = [];
  const facePixelsD: number[] = [];

  for (let my = pad; my < pad + s.faceH; my++) {
    const localY = my - pad;
    const v = localY / (s.faceH - 1);
    for (let mx = pad; mx < pad + totalW; mx++) {
      const k = my * mw + mx;
      if (!face[k]) continue;

      const localX = mx - pad;
      const px = ox + localX;
      const py = oy + localY;
      const id = letterId[k];

      const up = hasFace(mx, my - 1);
      const up2 = hasFace(mx, my - 2);
      const dn = hasFace(mx, my + 1);
      const lt = hasFace(mx - 1, my);
      const rt = hasFace(mx + 1, my);

      // Base metallic bone-ivory gradient band
      let col: RGB;
      if (v < 0.22) col = C.ivoryHi;
      else if (v < 0.30) col = C.ivorySheen;
      else if (v < 0.62) col = C.ivoryMid;
      else if (v < 0.84) col = C.ivoryLow;
      else col = C.ivoryShade;

      // Crisp 1px geometric edge bevels & subtle studio bounce light
      if (!up) {
        if (!lt && id <= 2) col = C.rimCyanTop;
        else if (!rt && id >= 3) col = C.rimMagTop;
        else col = C.ivorySpec;
      } else if (!up2 && lt && rt) {
        col = C.ivoryHi;
      } else if (!dn) {
        col = C.ivoryLip;
      } else if (!lt) {
        col = id === 1 && localX <= 1 ? C.rimCyanStrong : C.rimCyanSoft;
      } else if (!rt) {
        col = id === 4 && localX >= totalW - 2 ? C.rimMagStrong : C.rimMagSoft;
      } else if (!hasFace(mx - 1, my - 1)) {
        col = id <= 2 ? C.rimCyanTop : C.ivorySpec;
      } else if (!hasFace(mx + 1, my - 1)) {
        col = id >= 3 ? C.rimMagTop : C.ivorySpec;
      }

      // Recessed hardware engraving inside strokes
      const eg = engrave[k];
      if (eg === 1) {
        const pipTopLeft = engrave[(my - 1) * mw + mx] !== 1 || engrave[my * mw + (mx - 1)] !== 1;
        col = pipTopLeft ? C.engraveDark : C.engraveMid;
      } else if (eg === 2) {
        col = C.ivorySpec;
      } else if (eg === 3) {
        col = C.engraveGroove;
      }

      buf.set(px, py, col);

      // Register non-engraved bone face pixels for the masked metallic glint sweep
      if (eg === 0) {
        const d = localX + Math.round(localY * 0.65);
        if (d >= 0 && d < maxDiag) {
          diagCounts[d]++;
          facePixelsX.push(px);
          facePixelsY.push(py);
          facePixelsD.push(d);
        }
      }
    }
  }

  const glintBucketStart = new Int32Array(maxDiag + 1);
  for (let d = 0; d < maxDiag; d++) glintBucketStart[d + 1] = glintBucketStart[d] + diagCounts[d];
  const totalGlint = glintBucketStart[maxDiag];
  const glintX = new Int16Array(totalGlint);
  const glintY = new Int16Array(totalGlint);
  const cursor = new Int32Array(glintBucketStart);
  for (let i = 0; i < facePixelsX.length; i++) {
    const d = facePixelsD[i];
    const slot = cursor[d]++;
    glintX[slot] = facePixelsX[i];
    glintY[slot] = facePixelsY[i];
  }

  return { totalW, glintX, glintY, glintBucketStart, glintBucketCount: maxDiag };
}

// ---- Bespoke 2:1 dimetric sharp-edged isometric die emblem ------------------

interface DieRimData {
  cyanPts: Int16Array;
  magPts: Int16Array;
}

/**
 * Renders a razor-sharp 2:1 dimetric isometric cube centered at `cx` with top
 * outline at `topY`. Faces show 5 (top), 3 (left), 6 (right) — an authentic
 * standard Western die corner.
 */
function paintIsometricDie(buf: PixelBuf, cx: number, topY: number, halfW: number): DieRimData {
  const halfH = halfW >> 1;
  const sideH = halfW;
  const ty = topY + 1;
  const cy = ty + halfH * 2;
  const by = cy + sideH;

  // Region codes: 1 = top face, 2 = left face (+ lit center spine), 3 = right face
  const w = halfW * 2 + 5;
  const h = sideH + halfH * 2 + 5;
  const ox = cx - halfW - 2;
  const oy = topY - 1;
  const region = new Uint8Array(w * h);

  const setReg = (px: number, py: number, code: number) => {
    const lx = px - ox;
    const ly = py - oy;
    if (lx >= 0 && ly >= 0 && lx < w && ly < h) region[ly * w + lx] = code;
  };
  const getReg = (px: number, py: number) => {
    const lx = px - ox;
    const ly = py - oy;
    if (lx < 0 || ly < 0 || lx >= w || ly >= h) return 0;
    return region[ly * w + lx];
  };

  // Exact 2:1 dimetric scanlines with crisp 1px top/bottom apices & left-right symmetry
  for (let dx = -halfW; dx <= halfW; dx++) {
    const adx = Math.abs(dx);
    const step = (adx + 1) >> 1;
    const topEdge = ty + step;
    const midEdge = cy - step;
    const botEdge = by - step;

    for (let y = topEdge; y <= midEdge; y++) setReg(cx + dx, y, 1);
    if (dx <= 0) {
      for (let y = midEdge + 1; y <= botEdge; y++) setReg(cx + dx, y, 2);
    } else {
      for (let y = midEdge + 1; y <= botEdge; y++) setReg(cx + dx, y, 3);
    }
  }

  // Outer 1px PAL.void ink silhouette
  for (let ly = 0; ly < h; ly++) {
    for (let lx = 0; lx < w; lx++) {
      if (region[ly * w + lx] !== 0) continue;
      let touch = false;
      for (let dy = -1; dy <= 1 && !touch; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = lx + dx;
          const ny = ly + dy;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h && region[ny * w + nx] !== 0) {
            touch = true;
            break;
          }
        }
      }
      if (touch) buf.set(ox + lx, oy + ly, C.void);
    }
  }

  const cyanList: number[] = [];
  const magList: number[] = [];

  for (let ly = 0; ly < h; ly++) {
    for (let lx = 0; lx < w; lx++) {
      const code = region[ly * w + lx];
      if (code === 0) continue;
      const px = ox + lx;
      const py = oy + ly;
      const dx = px - cx;

      const regUp = getReg(px, py - 1);
      const regDn = getReg(px, py + 1);
      const regLt = getReg(px - 1, py);
      const regRt = getReg(px + 1, py);

      if (code === 1) {
        let col: RGB = py - ty < halfH ? C.dieTop : C.dieTopShade;
        if (regUp === 0 || regDn === 2 || regDn === 3) col = C.dieTopHi;
        buf.set(px, py, col);
      } else if (code === 2) {
        const isLeftRim = regLt === 0 || (regDn === 0 && dx < -halfW + 4);
        const isCenterRidge = dx === 0;
        let col: RGB = py < ty + halfH + sideH / 2 ? C.dieLeft : C.dieLeftShade;
        if (isCenterRidge) col = C.dieLeftHi;
        else if (isLeftRim) {
          col = C.dieLeftCyan;
          cyanList.push(px, py);
        }
        buf.set(px, py, col);
      } else {
        const isRightRim = regRt === 0 || (regDn === 0 && dx > halfW - 4);
        const isCenterRidge = dx === 1;
        let col: RGB = py < ty + halfH + sideH / 2 ? C.dieRight : C.dieRightShade;
        if (isCenterRidge) col = C.dieCreaseDark;
        else if (isRightRim) {
          col = C.dieRightMag;
          magList.push(px, py);
        }
        buf.set(px, py, col);
      }
    }
  }

  const stampDiePip = (px: number, py: number, pw: number, ph: number, faceCode: number) => {
    for (let dy = 0; dy < ph; dy++) {
      for (let dx = 0; dx < pw; dx++) {
        if (getReg(px + dx, py + dy) === faceCode) buf.set(px + dx, py + dy, C.diePip);
      }
    }
    if (faceCode === 1 && getReg(px + (pw >> 1), py + ph) === 1) {
      buf.set(px + (pw >> 1), py + ph, C.dieTopHi);
    } else if (faceCode === 2 && getReg(px + pw, py + ph - 1) === 2) {
      buf.set(px + pw, py + ph - 1, C.diePipHi);
    }
  };

  // Top face: 5 symmetric foreshortened pips
  const topCy = ty + halfH;
  const topOffY = halfW >= 14 ? 4 : 3;
  const topOffX = halfW >= 14 ? 7 : 6;
  stampDiePip(cx - 1, topCy, 3, 1, 1);
  stampDiePip(cx - 1, topCy - topOffY, 3, 1, 1);
  stampDiePip(cx - 1, topCy + topOffY, 3, 1, 1);
  stampDiePip(cx - topOffX - 1, topCy, 3, 1, 1);
  stampDiePip(cx + topOffX - 1, topCy, 3, 1, 1);

  // Left face: 3 diagonal pips
  const sidePipW = halfW >= 14 ? 2 : 1;
  const sidePipH = 2;
  for (const t of [0.24, 0.5, 0.76]) {
    const px = Math.round(cx - halfW + (halfW - 1) * t) - (sidePipW > 1 ? 1 : 0);
    const py = Math.round(ty + halfH + halfH * t + sideH * t) - 1;
    stampDiePip(px, py, sidePipW, sidePipH, 2);
  }

  // Right face: 6 pips (two columns of 3)
  for (const u of [0.28, 0.72]) {
    for (const v of [0.22, 0.5, 0.78]) {
      const px = Math.round(cx + halfW * u) - (sidePipW > 1 ? 1 : 0);
      const py = Math.round(cy - halfH * u + sideH * v) - 1;
      stampDiePip(px, py, sidePipW, sidePipH, 3);
    }
  }

  return {
    cyanPts: new Int16Array(cyanList),
    magPts: new Int16Array(magList),
  };
}

// ---- PCB trace builder ------------------------------------------------------

interface TracePath {
  pts: Int16Array;
  color: string;
  coreColor: string;
  speed: number;
  phase: number;
}

function addTracePolyline(
  buf: PixelBuf,
  waypoints: readonly (readonly [number, number])[],
  color: string,
  coreColor: string,
  speed: number,
  phase: number,
): TracePath {
  const pts: number[] = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    let [x, y] = waypoints[i];
    const [tx, ty] = waypoints[i + 1];
    if (i === 0) pts.push(x, y);
    while (x !== tx || y !== ty) {
      if (x < tx) x++;
      else if (x > tx) x--;
      if (y < ty) y++;
      else if (y > ty) y--;
      pts.push(x, y);
    }
  }

  for (let i = 0; i < pts.length; i += 2) {
    buf.set(pts[i], pts[i + 1] + 1, C.traceShadow);
  }
  for (let i = 0; i < pts.length; i += 2) {
    buf.set(pts[i], pts[i + 1], C.traceLine);
  }

  const ex = pts[pts.length - 2];
  const ey = pts[pts.length - 1];
  buf.rect(ex - 1, ey - 1, 3, 3, C.padRing);
  buf.set(ex, ey, C.void);

  return { pts: new Int16Array(pts), color, coreColor, speed, phase };
}

// ---- Cached crest builder ---------------------------------------------------

interface LedSpec {
  x: number;
  y: number;
  color: string;
  dimColor: string;
  halo: string;
  rate: number;
  phase: number;
}

interface CrestVariant {
  w: number;
  h: number;
  chassisBottom: number;
  canvas: HTMLCanvasElement;
  wordmark: WordmarkData;
  dieRim: DieRimData;
  traces: TracePath[];
  leds: LedSpec[];
}

interface VariantLayout {
  w: number;
  h: number;
  chassisX: number;
  chassisY: number;
  chassisW: number;
  chassisH: number;
  chamfer: number;
  lugW: number;
  lugY: number;
  lugH: number;
  dieHalfW: number;
  headerY: number;
  headerTrack: number;
  headerSpace: number;
  headerGlyphs: Record<string, readonly string[]>;
  wordmarkY: number;
  wordmarkSpec: WordmarkSpec;
}

const DESKTOP_LAYOUT: VariantLayout = {
  w: 320,
  h: 103,
  chassisX: 8,
  chassisY: 16,
  chassisW: 304,
  chassisH: 85,
  chamfer: 8,
  lugW: 4,
  lugY: 44,
  lugH: 26,
  dieHalfW: 14,
  headerY: 33,
  headerTrack: 5,
  headerSpace: 14,
  headerGlyphs: HEADER_GLYPHS_DESKTOP,
  wordmarkY: 47,
  wordmarkSpec: WORDMARK_DESKTOP,
};

const COMPACT_LAYOUT: VariantLayout = {
  w: 264,
  h: 90,
  chassisX: 7,
  chassisY: 13,
  chassisW: 250,
  chassisH: 75,
  chamfer: 6,
  lugW: 3,
  lugY: 38,
  lugH: 22,
  dieHalfW: 12,
  headerY: 29,
  headerTrack: 4,
  headerSpace: 11,
  headerGlyphs: HEADER_GLYPHS_COMPACT,
  wordmarkY: 42,
  wordmarkSpec: WORDMARK_COMPACT,
};

function drawRivet(buf: PixelBuf, x: number, y: number): void {
  buf.rect(x - 1, y - 1, 3, 3, C.void);
  buf.set(x - 1, y - 1, C.gun4);
  buf.set(x, y - 1, C.gun3);
  buf.set(x - 1, y, C.gun3);
  buf.set(x, y, C.gun2);
  buf.set(x + 1, y + 1, C.gun1);
}

function buildCrest(L: VariantLayout): CrestVariant {
  const buf = new PixelBuf(L.w, L.h);
  const cx = L.w >> 1;
  const rx = L.chassisX;
  const ry = L.chassisY;
  const rw = L.chassisW;
  const rh = L.chassisH;
  const cut = L.chamfer;

  // 1. Hard contact drop shadow beneath the chamfered chassis
  for (let y = ry + 2; y < ry + rh + 2; y++) {
    for (let x = rx + 1; x < rx + rw + 1; x++) {
      if (inChamfer(x - 1, y - 2, rx, ry, rw, rh, cut)) {
        buf.set(x, y, C.void, 195);
      }
    }
  }

  // 2. Side mounting lugs (left & right machined cheek tabs)
  const paintLug = (lx: number, isLeft: boolean) => {
    for (let y = L.lugY; y < L.lugY + L.lugH; y++) {
      const ly = y - L.lugY;
      const trim = ly === 0 || ly === L.lugH - 1 ? 1 : 0;
      for (let x = lx + (isLeft ? trim : 0); x < lx + L.lugW - (isLeft ? 0 : trim); x++) {
        const edgeY = ly === 0 || ly === L.lugH - 1;
        const edgeX = isLeft ? x === lx + trim : x === lx + L.lugW - 1 - trim;
        if (edgeY || edgeX) buf.set(x, y, C.void);
        else if (ly === 1) buf.set(x, y, C.gun4);
        else if (ly === L.lugH - 2) buf.set(x, y, C.gun1);
        else buf.set(x, y, C.gun2);
      }
    }
    const sx = isLeft ? lx + L.lugW - 2 : lx + 1;
    buf.vline(sx, L.lugY + 5, L.lugY + L.lugH - 6, isLeft ? C.cyanDim : C.magentaDim);
  };
  paintLug(rx - L.lugW, true);
  paintLug(rx + rw, false);

  // 3. Outer chamfered gunmetal chassis body + bevel rim + recessed PCB bay
  const frameThick = 5;
  const inX = rx + frameThick;
  const inY = ry + frameThick;
  const inW = rw - frameThick * 2;
  const inH = rh - frameThick * 2;
  const inCut = Math.max(3, cut - 2);

  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      if (!inChamfer(x, y, rx, ry, rw, rh, cut)) continue;

      const isOuter =
        !inChamfer(x - 1, y, rx, ry, rw, rh, cut) ||
        !inChamfer(x + 1, y, rx, ry, rw, rh, cut) ||
        !inChamfer(x, y - 1, rx, ry, rw, rh, cut) ||
        !inChamfer(x, y + 1, rx, ry, rw, rh, cut);

      if (isOuter) {
        buf.set(x, y, C.void);
        continue;
      }

      if (inChamfer(x, y, inX, inY, inW, inH, inCut)) {
        const isInnerRim =
          !inChamfer(x - 1, y, inX, inY, inW, inH, inCut) ||
          !inChamfer(x + 1, y, inX, inY, inW, inH, inCut) ||
          !inChamfer(x, y - 1, inX, inY, inW, inH, inCut) ||
          !inChamfer(x, y + 1, inX, inY, inW, inH, inCut);
        if (isInnerRim) {
          const isBottomLip = !inChamfer(x, y + 1, inX, inY, inW, inH, inCut);
          buf.set(x, y, isBottomLip ? C.gun3 : C.void);
        } else {
          const isTopShadow = !inChamfer(x, y - 2, inX, inY, inW, inH, inCut);
          if (isTopShadow) buf.set(x, y, C.gunDeep);
          else buf.set(x, y, (y & 1) === 0 ? C.gunBay : C.gunBayStripe);
        }
      } else {
        const isTopRim = !inChamfer(x, y - 2, rx, ry, rw, rh, cut);
        const isBotRim = !inChamfer(x, y + 2, rx, ry, rw, rh, cut);
        const isSideRim = !inChamfer(x - 2, y, rx, ry, rw, rh, cut) || !inChamfer(x + 2, y, rx, ry, rw, rh, cut);
        if (isTopRim) buf.set(x, y, y === ry + 1 ? C.gunSpec : C.gun4);
        else if (isBotRim) buf.set(x, y, C.gun1);
        else if (isSideRim) buf.set(x, y, C.gun3);
        else buf.set(x, y, y < ry + rh * 0.45 ? C.gun3 : C.gun2);
      }
    }
  }

  // 4. Stepped top mounting collar cradling the isometric die emblem
  const collarW = L.dieHalfW * 2 + 18;
  const collarX = cx - (collarW >> 1);
  const collarY = ry - 3;
  const collarH = 12;
  for (let y = collarY; y < collarY + collarH; y++) {
    for (let x = collarX; x < collarX + collarW; x++) {
      const lx = x - collarX;
      const ly = y - collarY;
      const dx = Math.min(lx, collarW - 1 - lx);
      if (dx + ly < 4) continue;
      if (y >= ry + 5 && dx + (collarH - 1 - ly) < 3) continue;
      const edgeTop = y === collarY || dx + ly === 4;
      const edgeSide = lx === 0 || lx === collarW - 1;
      const edgeBot = y === collarY + collarH - 1 || (y >= ry + 5 && dx + (collarH - 1 - ly) === 3);
      if (edgeTop || edgeSide || edgeBot) {
        buf.set(x, y, C.void);
      } else if (y === collarY + 1 || dx + ly === 5) {
        buf.set(x, y, C.gunSpec);
      } else {
        buf.set(x, y, y < ry + 2 ? C.gun3 : C.gun2);
      }
    }
  }

  // 5. Corner rivets/hex screws inside the 4 chamfered flanges
  const rivetInsetX = cut + 2;
  const rivetInsetY = 3;
  drawRivet(buf, rx + rivetInsetX, ry + rivetInsetY);
  drawRivet(buf, rx + rw - 1 - rivetInsetX, ry + rivetInsetY);
  drawRivet(buf, rx + rivetInsetX, ry + rh - 1 - rivetInsetY);
  drawRivet(buf, rx + rw - 1 - rivetInsetX, ry + rh - 1 - rivetInsetY);

  // Subtle downward alignment tabs on bottom edge above the subtitle pill
  buf.rect(cx - 26, ry + rh - 1, 5, 2, C.gun3);
  buf.rect(cx + 21, ry + rh - 1, 5, 2, C.gun3);
  buf.hline(cx - 25, cx - 22, ry + rh - 1, C.cyanDim);
  buf.hline(cx + 22, cx + 25, ry + rh - 1, C.magentaDim);

  // 6. Symmetrical recessed PCB traces emerging cleanly from die socket & wordmark
  const bayL = inX + 5;
  const bayR = inX + inW - 6;
  const midY = L.wordmarkY + (L.wordmarkSpec.faceH >> 1);
  const upY = inY + 5;
  const lowY = inY + inH - 4;
  const upStartOff = L.dieHalfW - 3;

  const traces: TracePath[] = [
    addTracePolyline(
      buf,
      [
        [cx - upStartOff, upY],
        [bayL + 22, upY],
        [bayL + 13, upY + 9],
        [bayL + 3, upY + 9],
      ],
      PAL.cyan,
      '#d8fbff',
      26,
      0.0,
    ),
    addTracePolyline(
      buf,
      [
        [cx + upStartOff, upY],
        [bayR - 22, upY],
        [bayR - 13, upY + 9],
        [bayR - 3, upY + 9],
      ],
      PAL.amber,
      '#fff1c7',
      24,
      1.35,
    ),
    addTracePolyline(
      buf,
      [
        [cx - 34, lowY],
        [bayL + 20, lowY],
        [bayL + 11, lowY - 9],
        [bayL + 3, lowY - 9],
      ],
      PAL.cyan,
      '#d8fbff',
      22,
      2.1,
    ),
    addTracePolyline(
      buf,
      [
        [cx + 34, lowY],
        [bayR - 20, lowY],
        [bayR - 11, lowY - 9],
        [bayR - 3, lowY - 9],
      ],
      PAL.amber,
      '#fff1c7',
      25,
      0.7,
    ),
  ];

  // Subtle vertical telemetry bus bars in the left and right recessed wings
  const busOffset = L.w >= 300 ? 11 : 9;
  buf.vline(bayL + busOffset, midY - 12, midY + 12, C.traceLine);
  buf.vline(bayR - busOffset, midY - 12, midY + 12, C.traceLine);
  for (let i = -2; i <= 2; i++) {
    const ty = midY + i * 5;
    buf.hline(bayL + 2, bayL + 5, ty, i === 0 ? C.cyanDim : C.traceHi);
    buf.hline(bayR - 5, bayR - 2, ty, i === 0 ? C.magentaDim : C.traceHi);
  }

  // 7. Custom native pixel display header: "HACK THE" + flanking brackets
  const headerStr = 'HACK THE';
  const glyphW = L.headerGlyphs.H[0].length;
  const glyphH = L.headerGlyphs.H.length;
  let hdrTotalW = 0;
  for (let i = 0; i < headerStr.length; i++) {
    hdrTotalW += headerStr[i] === ' ' ? L.headerSpace : glyphW;
    if (i < headerStr.length - 1 && headerStr[i] !== ' ' && headerStr[i + 1] !== ' ') {
      hdrTotalW += L.headerTrack;
    }
  }
  const hdrX0 = cx - (hdrTotalW >> 1);
  let hx = hdrX0;
  for (let i = 0; i < headerStr.length; i++) {
    const ch = headerStr[i];
    if (ch === ' ') {
      hx += L.headerSpace;
      continue;
    }
    const rows = L.headerGlyphs[ch];
    for (let gy = 0; gy < glyphH; gy++) {
      const row = rows[gy];
      for (let gx = 0; gx < glyphW; gx++) {
        if (row[gx] === '#') buf.set(hx + gx + 1, L.headerY + gy + 1, C.void);
      }
    }
    for (let gy = 0; gy < glyphH; gy++) {
      const row = rows[gy];
      for (let gx = 0; gx < glyphW; gx++) {
        if (row[gx] !== '#') continue;
        const topEdge = gy === 0 || rows[gy - 1][gx] !== '#';
        const col = topEdge ? C.hdrTop : gy <= 3 ? C.hdrHi : gy <= 6 ? C.hdrMid : C.hdrLow;
        buf.set(hx + gx, L.headerY + gy, col);
      }
    }
    hx += glyphW;
    if (i < headerStr.length - 1 && headerStr[i + 1] !== ' ') hx += L.headerTrack;
  }

  // Flanking cyan (left) & amber/magenta (right) terminal brackets aligned to DICE
  const wmTotalW =
    L.wordmarkSpec.dW + L.wordmarkSpec.gap + L.wordmarkSpec.iW +
    L.wordmarkSpec.gap + L.wordmarkSpec.cW + L.wordmarkSpec.gap + L.wordmarkSpec.eW;
  const wmX = cx - (wmTotalW >> 1);
  const brkMidY = L.headerY + (glyphH >> 1);
  const leftBrkX = wmX;
  const rightBrkX = wmX + wmTotalW - 1;
  const leftRailEnd = hdrX0 - 7;
  const rightRailStart = hdrX0 + hdrTotalW + 6;

  buf.vline(leftBrkX, L.headerY + 1, L.headerY + glyphH - 2, C.cyan);
  buf.hline(leftBrkX, leftBrkX + 3, L.headerY + 1, C.cyan);
  buf.hline(leftBrkX, leftBrkX + 3, L.headerY + glyphH - 2, C.cyan);
  if (leftRailEnd > leftBrkX + 8) {
    buf.hline(leftBrkX + 6, leftRailEnd - 4, brkMidY, C.cyanDim);
    buf.rect(leftBrkX + 6, brkMidY - 1, 2, 3, C.cyan);
    buf.set(leftRailEnd - 2, brkMidY - 2, C.cyan);
    buf.set(leftRailEnd - 1, brkMidY - 1, C.cyan);
    buf.set(leftRailEnd, brkMidY, C.ivorySpec);
    buf.set(leftRailEnd - 1, brkMidY + 1, C.cyan);
    buf.set(leftRailEnd - 2, brkMidY + 2, C.cyan);
  }

  buf.vline(rightBrkX, L.headerY + 1, L.headerY + glyphH - 2, C.magenta);
  buf.hline(rightBrkX - 3, rightBrkX, L.headerY + 1, C.magenta);
  buf.hline(rightBrkX - 3, rightBrkX, L.headerY + glyphH - 2, C.magenta);
  if (rightBrkX - 8 > rightRailStart) {
    buf.hline(rightRailStart + 4, rightBrkX - 6, brkMidY, C.amberDim);
    buf.rect(rightBrkX - 7, brkMidY - 1, 2, 3, C.amber);
    buf.set(rightRailStart + 2, brkMidY - 2, C.amber);
    buf.set(rightRailStart + 1, brkMidY - 1, C.amber);
    buf.set(rightRailStart, brkMidY, C.ivorySpec);
    buf.set(rightRailStart + 1, brkMidY + 1, C.amber);
    buf.set(rightRailStart + 2, brkMidY + 2, C.amber);
  }

  // 8. Hero "DICE" wordmark (3D extruded, banded bone-ivory, rim bounce, engraved pips)
  const wordmark = paintWordmark(buf, wmX, L.wordmarkY, L.wordmarkSpec);

  // 9. Bespoke sharp-edged 2:1 dimetric isometric die emblem centered at top crest
  const dieRim = paintIsometricDie(buf, cx, 0, L.dieHalfW);

  // 10. Embedded LED sockets on the upper shoulder bezels beside the die collar
  const ledLeftX = collarX - 9;
  const ledRightX = collarX + collarW + 7;
  const ledY = ry + 2;
  for (const lx of [ledLeftX, ledRightX]) {
    buf.rect(lx - 1, ledY - 1, 4, 4, C.void);
    buf.rect(lx, ledY, 2, 2, C.gun1);
  }

  const leds: LedSpec[] = [
    {
      x: ledLeftX,
      y: ledY,
      color: PAL.lime,
      dimColor: mix(PAL.lime, PAL.gun1, 0.72),
      halo: 'rgba(166,255,77,0.32)',
      rate: 2.4,
      phase: 0,
    },
    {
      x: ledRightX,
      y: ledY,
      color: PAL.cyan,
      dimColor: mix(PAL.cyan, PAL.gun1, 0.72),
      halo: 'rgba(71,229,255,0.32)',
      rate: 3.7,
      phase: 1.4,
    },
  ];

  return {
    w: L.w,
    h: L.h,
    chassisBottom: ry + rh,
    canvas: buf.toCanvas(),
    wordmark,
    dieRim,
    traces,
    leds,
  };
}

// ---- Lazy offscreen cache ---------------------------------------------------

let desktopCache: CrestVariant | null = null;
let compactCache: CrestVariant | null = null;

function getVariant(compact: boolean): CrestVariant {
  if (compact) return (compactCache ??= buildCrest(COMPACT_LAYOUT));
  return (desktopCache ??= buildCrest(DESKTOP_LAYOUT));
}

// ---- Subtitle ribbon pill ---------------------------------------------------

function drawSubtitlePill(ctx: CanvasRenderingContext2D, cx: number, y: number, text: string): void {
  const tw = measure(text, 1);
  const pw = tw + 24;
  const ph = 15;
  const px = Math.round(cx - pw / 2);
  const py = Math.round(y);

  // Hard pixel drop shadow
  ctx.fillStyle = 'rgba(5,4,10,0.75)';
  ctx.fillRect(px + 2, py + ph, pw - 4, 2);

  // Outer 1px void outline (chamfered 2px corners)
  ctx.fillStyle = PAL.void;
  ctx.fillRect(px + 2, py, pw - 4, ph);
  ctx.fillRect(px + 1, py + 1, pw - 2, ph - 2);
  ctx.fillRect(px, py + 2, pw, ph - 4);

  // Metallic gun3 border
  ctx.fillStyle = PAL.gun3;
  ctx.fillRect(px + 2, py + 1, pw - 4, ph - 2);
  ctx.fillRect(px + 1, py + 2, pw - 2, ph - 4);

  // Dark recessed pill interior + 1px inner top bevel
  ctx.fillStyle = '#11101a';
  ctx.fillRect(px + 2, py + 2, pw - 4, ph - 4);
  ctx.fillStyle = '#262336';
  ctx.fillRect(px + 3, py + 2, pw - 6, 1);

  // Cyan left & magenta right endcap signal bars
  ctx.fillStyle = PAL.cyan;
  ctx.fillRect(px + 4, py + 5, 2, 5);
  ctx.fillStyle = PAL.magenta;
  ctx.fillRect(px + pw - 6, py + 5, 2, 5);

  drawText(ctx, text, cx, py + 4, { color: mix(PAL.bone, PAL.dust, 0.3), align: 'center', shadow: PAL.void });
}

// ---- Live per-frame animated overlays ---------------------------------------

function drawTracePulses(ctx: CanvasRenderingContext2D, ox: number, oy: number, v: CrestVariant, time: number): void {
  for (const tr of v.traces) {
    const count = tr.pts.length >> 1;
    if (count < 4) continue;
    const cycle = count + 42;
    const head = Math.floor((time * tr.speed + tr.phase * 19) % cycle);
    for (let t = 0; t < 5; t++) {
      const p = head - t;
      if (p < 0 || p >= count) continue;
      const x = ox + tr.pts[p * 2];
      const y = oy + tr.pts[p * 2 + 1];
      if (t === 0) {
        ctx.fillStyle = tr.coreColor;
        ctx.fillRect(x, y, 1, 1);
      } else {
        ctx.globalAlpha = t === 1 ? 0.95 : t === 2 ? 0.65 : t === 3 ? 0.35 : 0.16;
        ctx.fillStyle = tr.color;
        ctx.fillRect(x, y, 1, 1);
      }
    }
    ctx.globalAlpha = 1;
  }
}

function drawMetallicGlint(ctx: CanvasRenderingContext2D, ox: number, oy: number, v: CrestVariant, time: number): void {
  const period = 4.6;
  const dur = 0.9;
  const localT = (time + 1.2) % period;
  if (localT >= dur) return;

  const p = localT / dur;
  const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
  const wm = v.wordmark;
  const center = Math.round(-8 + eased * (wm.glintBucketCount + 16));

  // Strictly masked to non-engraved DICE front-face pixels
  const offsets: readonly (readonly [number, number, string])[] = [
    [-2, 0.20, '#f6f0de'],
    [-1, 0.42, '#fffcf2'],
    [0, 0.62, '#ffffff'],
    [1, 0.42, '#fffcf2'],
    [2, 0.20, '#f6f0de'],
    [-6, 0.26, '#fffcf2'],
    [-5, 0.16, '#f6f0de'],
  ];

  for (const [delta, alpha, color] of offsets) {
    const b = center + delta;
    if (b < 0 || b >= wm.glintBucketCount) continue;
    const start = wm.glintBucketStart[b];
    const end = wm.glintBucketStart[b + 1];
    if (start >= end) continue;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    for (let i = start; i < end; i++) {
      ctx.fillRect(ox + wm.glintX[i], oy + wm.glintY[i], 1, 1);
    }
  }
  ctx.globalAlpha = 1;
}

function drawDieAndLeds(ctx: CanvasRenderingContext2D, ox: number, oy: number, v: CrestVariant, time: number): void {
  const breath = 0.5 + 0.5 * Math.sin(time * 2.2);
  const rimAlpha = 0.08 + breath * 0.26;
  ctx.globalAlpha = rimAlpha;
  ctx.fillStyle = PAL.cyan;
  for (let i = 0; i < v.dieRim.cyanPts.length; i += 2) {
    ctx.fillRect(ox + v.dieRim.cyanPts[i], oy + v.dieRim.cyanPts[i + 1], 1, 1);
  }
  ctx.fillStyle = PAL.magenta;
  for (let i = 0; i < v.dieRim.magPts.length; i += 2) {
    ctx.fillRect(ox + v.dieRim.magPts[i], oy + v.dieRim.magPts[i + 1], 1, 1);
  }
  ctx.globalAlpha = 1;

  for (const led of v.leds) {
    const lx = ox + led.x;
    const ly = oy + led.y;
    const pulse = 0.5 + 0.5 * Math.sin(time * led.rate + led.phase);
    const blinkOff = Math.sin(time * (led.rate * 2.9) + led.phase) > 0.94;
    if (blinkOff) {
      ctx.fillStyle = led.dimColor;
      ctx.fillRect(lx, ly, 2, 2);
      continue;
    }
    if (pulse > 0.35) {
      ctx.fillStyle = led.halo;
      ctx.fillRect(lx - 1, ly, 4, 2);
      ctx.fillRect(lx, ly - 1, 2, 4);
    }
    ctx.fillStyle = led.color;
    ctx.fillRect(lx, ly, 2, 2);
    if (pulse > 0.55) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(lx, ly, 1, 1);
    }
  }
}

/**
 * Draws the cached crest bitmap, optionally applying a brief 1-2px horizontal
 * CRT scanline shift slice every ~6.4s when flashes are enabled.
 */
function blitCrestWithOptionalGlitch(
  ctx: CanvasRenderingContext2D,
  v: CrestVariant,
  ox: number,
  oy: number,
  time: number,
): void {
  if (!getSettings().flashes) {
    ctx.drawImage(v.canvas, ox, oy);
    return;
  }

  const slot = Math.floor(time / 6.4);
  const localT = time - slot * 6.4;
  if (localT > 0.11 || time < 1.5) {
    ctx.drawImage(v.canvas, ox, oy);
    return;
  }

  const hash = Math.abs(Math.sin(slot * 12.9898) * 43758.5453) % 1;
  const sliceH = 3;
  const minY = Math.round(v.h * 0.44);
  const maxY = Math.round(v.h * 0.80) - sliceH;
  const sliceY = minY + Math.floor(hash * Math.max(1, maxY - minY));
  const shift = localT < 0.055 ? (slot % 2 === 0 ? 2 : -2) : (slot % 2 === 0 ? -1 : 1);

  ctx.drawImage(v.canvas, 0, 0, v.w, sliceY, ox, oy, v.w, sliceY);
  ctx.drawImage(v.canvas, 0, sliceY, v.w, sliceH, ox + shift, oy + sliceY, v.w, sliceH);
  const remY = sliceY + sliceH;
  const remH = v.h - remY;
  if (remH > 0) ctx.drawImage(v.canvas, 0, remY, v.w, remH, ox, oy + remY, v.w, remH);

  ctx.globalAlpha = 0.45;
  ctx.fillStyle = shift > 0 ? PAL.cyan : PAL.magenta;
  ctx.fillRect(ox + (shift > 0 ? 12 : v.w - 14), oy + sliceY + 1, 2, 1);
  ctx.globalAlpha = 1;
}

// ---- Public API -------------------------------------------------------------

/** Exact total bounding dimensions of each logo lockup (crest + subtitle pill). */
export const LOGO_METRICS = {
  desktop: { w: DESKTOP_LAYOUT.w, h: DESKTOP_LAYOUT.chassisY + DESKTOP_LAYOUT.chassisH + 4 + 15 },
  portrait: { w: COMPACT_LAYOUT.w, h: COMPACT_LAYOUT.chassisY + COMPACT_LAYOUT.chassisH + 4 + 15 },
} as const;

export function drawTitleLogo(ctx: CanvasRenderingContext2D, w: number, h: number, time: number): void {
  const portrait = w < h;
  const compact = portrait || w < 380;
  const v = getVariant(compact);

  const cx = Math.round(w / 2);
  const ox = Math.round(cx - v.w / 2);
  const oy = portrait
    ? Math.max(36, Math.min(82, Math.round(h * 0.095)))
    : Math.max(25, Math.min(34, Math.round(h * 0.072)));

  const prevSmooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;

  blitCrestWithOptionalGlitch(ctx, v, ox, oy, time);
  drawTracePulses(ctx, ox, oy, v, time);
  drawMetallicGlint(ctx, ox, oy, v, time);
  drawDieAndLeds(ctx, ox, oy, v, time);

  const subtitle = portrait ? 'A DICE ROGUELIKE' : 'A DICE ROGUELIKE OF CORPORATE INTRUSION';
  drawSubtitlePill(ctx, cx, oy + v.chassisBottom + 4, subtitle);

  ctx.imageSmoothingEnabled = prevSmooth;
}
