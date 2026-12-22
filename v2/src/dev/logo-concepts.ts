/**
 * Title logo concepts (dev only; the shipped logo is ui/logo.ts). Five
 * directions, each drawn as native 1x pixel art like the rest of the game,
 * cached per size, with small live touches per frame.
 *
 *   ?logo=1..5 on the dev server swaps one onto the real title screen;
 *   dev/logos.html shows all of them side by side.
 *
 * Never imported by production code: game.ts loads it with a dynamic import
 * behind import.meta.env.DEV, so a build does not contain it.
 */
import { PAL } from '../render/palette';
import { drawText, measure } from '../ui/pixel-font';
import { Buf, at, mask, rgb, stamp } from '../ui/logo-kit';
import { buildTilesLogo, drawTilesLive } from '../ui/logo';

const SUBTITLE = 'A DICE ROGUELIKE OF CORPORATE INTRUSION';

interface Built { canvas: HTMLCanvasElement; w: number; h: number; glow?: HTMLCanvasElement; anchors: Record<string, { x: number; y: number }> }

export interface LogoConcept {
  id: string;
  name: string;
  pitch: string;
  build(compact: boolean): Built;
  /** Per-frame extras on top of the cached art (ox, oy: where the art sits). */
  live?(ctx: CanvasRenderingContext2D, b: Built, ox: number, oy: number, t: number): void;
  subtitle: string;
}

// ---- 1. Dice tiles ------------------------------------------------------------

const BONE = rgb('#e8e2d0'), BONE_HI = rgb('#fbf7ea'), BONE_LO = rgb('#b9b2a0'), INK = rgb('#1c1a26'), VOID = rgb('#0b0a12');
const AMBER = rgb(PAL.amber), CYAN = rgb(PAL.cyan), MAGENTA = rgb(PAL.magenta), RED = rgb(PAL.red);

const tiles: LogoConcept = {
  id: 'tiles', name: 'DICE TILES (shipped)',
  pitch: 'Each letter of DICE is stamped into its own bone die, thrown slightly out of line; the I is the die you locked (lime brackets, like in play). This is the title logo now (ui/logo.ts).',
  subtitle: PAL.bone,
  build: compact => buildTilesLogo(compact),
  live: (ctx, b, ox, oy, t) => drawTilesLive(ctx, b, ox, oy, t),
};

// ---- 2. Breach ------------------------------------------------------------------

const breach: LogoConcept = {
  id: 'breach', name: 'BREACH',
  pitch: 'Tall condensed type in chromatic split (cyan / magenta / white core), cut through by a red breach line that keeps glitching. The angriest, most "hacker" read.',
  subtitle: PAL.cyan,
  build(compact) {
    const big = mask('DICE', compact ? 5 : 9, compact ? 6 : 8, 1);
    const top = mask('HACK THE', compact ? 2 : 3, compact ? 2 : 3, 1);
    const w = Math.max(big.w, top.w) + 10, h = top.h + 8 + big.h + 6;
    const b = new Buf(w, h);
    const bx = Math.round((w - big.w) / 2), by = top.h + 8;
    const tx = Math.round((w - top.w) / 2);
    for (const [m, x, y] of [[top, tx, 1], [big, bx, by]] as const) {
      stamp(b, m, x - 2, y, () => MAGENTA);
      stamp(b, m, x + 2, y, () => CYAN);
      stamp(b, m, x, y, (_x, yy) => (yy % 3 === 2 ? rgb('#c9f7ff') : rgb('#f4ffff')));
    }
    // The breach: a band of DICE pushed sideways along a red cut.
    const cutY = by + Math.round(big.h * 0.56), band = compact ? 3 : 4;
    const copy = new Uint8ClampedArray(b.data);
    for (let y = cutY; y < cutY + band; y++) for (let x = w - 1; x >= 0; x--) {
      const src = x - 6;
      const i = (y * w + x) * 4, j = (y * w + src) * 4;
      for (let c = 0; c < 4; c++) b.data[i + c] = src >= 0 ? copy[j + c] : 0;
    }
    for (let x = bx - 8; x < bx + big.w + 12; x++) { b.set(x, cutY - 1, RED); b.set(x, cutY + band, RED, 150); }
    return { canvas: b.canvas(), w, h, anchors: { cut: { x: bx, y: cutY }, big: { x: big.w, y: big.h } } };
  },
  live(ctx, b, ox, oy, t) {
    // Every few seconds the signal tears: a random band jumps.
    const cyc = t % 2.6;
    if (cyc < 0.16) {
      const y = Math.floor((Math.sin(t * 91) * 0.5 + 0.5) * (b.h - 8));
      const shift = Math.sin(t * 57) > 0 ? 5 : -4;
      ctx.drawImage(b.canvas, 0, y, b.w, 3, ox + shift, oy + y, b.w, 3);
      ctx.fillStyle = PAL.magenta;
      ctx.globalAlpha = 0.6;
      ctx.fillRect(ox + 4, oy + y + 3, b.w - 8, 1);
      ctx.globalAlpha = 1;
    }
    // Sparks off the cut.
    const c = b.anchors.cut;
    for (let i = 0; i < 4; i++) {
      const p = (t * 1.7 + i * 0.27) % 1;
      ctx.fillStyle = i % 2 ? PAL.red : PAL.amber;
      ctx.globalAlpha = 1 - p;
      ctx.fillRect(ox + c.x + b.anchors.big.x + 4 + p * 12, oy + c.y - 1 - p * 8 + i, 1, 1);
    }
    ctx.globalAlpha = 1;
  },
};

// ---- 3. Keyhole emblem ----------------------------------------------------------

const emblem: LogoConcept = {
  id: 'emblem', name: 'KEYHOLE EMBLEM',
  pitch: 'A badge first: an isometric bone die with a glowing keyhole on its top face, and the name set beside it. Works as an app icon, a favicon and a title.',
  subtitle: PAL.amber,
  build(compact) {
    const s = compact ? 20 : 34; // cube half-width
    const top = mask('HACK THE', compact ? 2 : 3, compact ? 2 : 3, 1);
    const big = mask('DICE', compact ? 4 : 6, compact ? 4 : 6, 1);
    const cubeW = s * 2 + 2, cubeH = s * 2 + 2;
    const textW = Math.max(top.w, big.w);
    const w = cubeW + 12 + textW + 4, h = Math.max(cubeH + 4, top.h + 6 + big.h + 4);
    const b = new Buf(w, h);
    // Isometric cube: top rhombus, left and right faces.
    const cx = s + 1, cy = Math.round(s / 2) + 2;
    const topFace = (x: number, y: number) => Math.abs(x - cx) / s + Math.abs(y - cy) / (s / 2) <= 1;
    for (let y = 0; y < h; y++) for (let x = 0; x < cubeW; x++) {
      if (topFace(x, y)) b.set(x, y, Math.abs(x - cx) / s + Math.abs(y - cy) / (s / 2) > 0.9 ? INK : y < cy - s / 4 ? BONE_HI : BONE);
      const below = y - cy, lx = x - cx;
      // Left face: x in [cx-s, cx], y between top edge line and that line + s.
      const edgeY = cy + (s / 2) * (1 - Math.abs(lx) / s);
      if (lx <= 0 && lx >= -s && below >= 0 && y >= edgeY && y <= edgeY + s) b.set(x, y, lx === -s || y >= edgeY + s - 1 ? INK : BONE_LO);
      if (lx >= 0 && lx <= s && below >= 0 && y >= edgeY && y <= edgeY + s) b.set(x, y, lx === s || y >= edgeY + s - 1 ? INK : rgb('#8f8a7c'));
    }
    for (let y = 0; y < s; y++) b.set(cx, cy + s / 2 + y, INK);
    // Pips: three on the left face, two on the right.
    const pip = (x: number, y: number) => b.rect(Math.round(x), Math.round(y), compact ? 2 : 3, compact ? 2 : 3, INK);
    for (let i = 0; i < 3; i++) pip(cx - s * 0.78 + i * s * 0.28, cy + s * 0.55 + i * s * 0.3);
    pip(cx + s * 0.25, cy + s * 0.95); pip(cx + s * 0.65, cy + s * 0.75);
    // Text.
    const x0 = cubeW + 12, ty = Math.round((h - (top.h + 6 + big.h)) / 2);
    stamp(b, top, x0, ty, () => AMBER, { outline: VOID });
    stamp(b, big, x0, ty + top.h + 6, (_x, y) => (y < big.h / 3 ? BONE_HI : y < (big.h * 2) / 3 ? BONE : BONE_LO), { outline: VOID, shadow: { dx: 2, dy: 2, c: rgb('#5a3a10') } });
    return { canvas: b.canvas(), w, h, anchors: { key: { x: cx, y: cy }, size: { x: s, y: s } } };
  },
  live(ctx, b, ox, oy, t) {
    // The keyhole glows amber, breathing.
    const k = b.anchors.key, s = b.anchors.size.x;
    const r = Math.max(2, Math.round(s / 9));
    ctx.save();
    ctx.globalAlpha = 0.25 + 0.2 * Math.sin(t * 2.2);
    ctx.fillStyle = PAL.amber;
    ctx.fillRect(ox + k.x - r * 3, oy + k.y - r * 2, r * 6, r * 4);
    ctx.globalAlpha = 1;
    ctx.fillStyle = PAL.ink;
    ctx.fillRect(ox + k.x - r, oy + k.y - r - 1, r * 2, r * 2);
    ctx.fillRect(ox + k.x - Math.ceil(r / 2), oy + k.y, Math.max(2, r), r * 2);
    ctx.fillStyle = PAL.amber;
    ctx.globalAlpha = 0.6 + 0.4 * Math.sin(t * 2.2);
    ctx.fillRect(ox + k.x - Math.floor(r / 2), oy + k.y - Math.floor(r / 2) - 1, Math.max(1, r), Math.max(1, r));
    ctx.restore();
  },
};

// ---- 4. Arcade marquee ------------------------------------------------------------

const BANDS = ['#fff6c8', '#ffe066', '#ffc23d', '#ff9a2e', '#ff6a3a', '#ff4d5e', '#d8347a'].map(rgb);
const marquee: LogoConcept = {
  id: 'marquee', name: 'ARCADE MARQUEE',
  pitch: 'A slanted 80s cabinet marquee: sunset gradient bands, a hard purple drop shadow, chrome HACK THE. Loud and friendly; sells "game" before "hacker".',
  subtitle: PAL.amber,
  build(compact) {
    const big = mask('DICE', compact ? 5 : 8, compact ? 5 : 8, 1);
    const top = mask('HACK THE', compact ? 2 : 3, compact ? 2 : 3, 1);
    const shear = 0.22;
    const w = Math.max(big.w + Math.ceil(big.h * shear), top.w) + 14, h = top.h + 6 + big.h + 10;
    const b = new Buf(w, h);
    const tx = Math.round((w - top.w) / 2) + 6;
    stamp(b, top, tx, 1, (_x, y) => (y < top.h / 2 ? rgb('#e6fbff') : rgb('#7fd3ff')), { outline: rgb('#1c0a2a'), shear: 0.22 });
    const bx = Math.round((w - big.w - big.h * shear) / 2), by = top.h + 6;
    stamp(b, big, bx, by, (_x, y) => {
      if (y === 0) return rgb('#ffffff');
      return BANDS[Math.min(BANDS.length - 1, Math.floor((y / big.h) * BANDS.length))];
    }, { outline: rgb('#1c0a2a'), shadow: { dx: 4, dy: 4, c: rgb('#3b1a5e') }, shear });
    return { canvas: b.canvas(), w, h, anchors: { big: { x: bx, y: by }, size: { x: big.w, y: big.h } } };
  },
  live(ctx, b, ox, oy, t) {
    // Twinkles on the letters' corners, and a shine sweeping across.
    const g = b.anchors.big, sz = b.anchors.size;
    const pts = [[0.05, 0.05], [0.33, 0.9], [0.62, 0.1], [0.97, 0.55]];
    pts.forEach(([px, py], i) => {
      const a = Math.max(0, Math.sin(t * 3 + i * 1.7));
      if (a < 0.4) return;
      const x = ox + g.x + px * sz.x + 6, y = oy + g.y + py * sz.y;
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = a;
      ctx.fillRect(x - 2, y, 5, 1);
      ctx.fillRect(x, y - 2, 1, 5);
    });
    ctx.globalAlpha = 1;
    const sweep = ((t * 0.35) % 1.6) - 0.3;
    if (sweep > 0 && sweep < 1) {
      const sx = ox + g.x + sweep * (sz.x + 20);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      for (let y = 0; y < sz.y; y++) ctx.fillRect(Math.round(sx - y * 0.22), oy + g.y + y, 3, 1);
    }
  },
};

// ---- 5. Circuit trace -------------------------------------------------------------

const circuit: LogoConcept = {
  id: 'circuit', name: 'CIRCUIT TRACE',
  pitch: 'The name etched as live PCB traces, like the tray floor: hollow letters with vias, a bus running into a little die chip, and electrons racing along it.',
  subtitle: PAL.cyan,
  build(compact) {
    const big = mask('DICE', compact ? 5 : 8, compact ? 5 : 8, 1);
    const w = big.w + 60, h = 16 + big.h + 16;
    const b = new Buf(w, h);
    const bx = 6, by = 14;
    const TRACE = rgb('#6df6ff'), TRACE_LO = rgb('#2aa6c0'), BOARD = rgb('#1d5a46'), COPPER = rgb('#d9a74a');
    // Board fill inside the letters, bright trace on their edges.
    for (let y = 0; y < big.h; y++) for (let x = 0; x < big.w; x++) {
      if (!at(big, x, y)) continue;
      const edge = !at(big, x - 1, y) || !at(big, x + 1, y) || !at(big, x, y - 1) || !at(big, x, y + 1);
      const edge2 = !at(big, x - 2, y) || !at(big, x + 2, y) || !at(big, x, y - 2) || !at(big, x, y + 2);
      // Solder-mask green inside, a bright trace round the edge, and a faint grid etched in.
      const grid = (x % 6 === 3 && y % 2 === 0) || (y % 6 === 3 && x % 2 === 0);
      b.set(bx + x, by + y, edge ? TRACE : edge2 ? TRACE_LO : grid ? rgb('#2f7a5e') : BOARD);
    }
    // Vias on each letter's top-left corner and a bus under the word into a die chip.
    const via = (x: number, y: number) => {
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
        const d = i * i + j * j;
        if (d <= 5) b.set(x + i, y + j, d <= 1 ? VOID : COPPER);
      }
    };
    big.letters.forEach(l => { via(bx + l.x + 2, by - 5); for (let y = by - 3; y < by; y++) b.set(bx + l.x + 2, y, TRACE_LO); });
    const busY = by + big.h + 6;
    for (let x = bx; x < bx + big.w + 26; x++) b.set(x, busY, TRACE);
    big.letters.forEach(l => { for (let y = by + big.h; y < busY; y++) b.set(bx + l.x + 1, y, TRACE_LO); });
    // The die chip at the end of the bus.
    const chipX = bx + big.w + 26, chipY = busY - 12, cs = 22;
    b.rect(chipX, chipY, cs, cs, rgb('#24222f'));
    b.rect(chipX + 2, chipY + 2, cs - 4, cs - 4, BONE);
    for (const [px, py] of [[5, 5], [15, 5], [10, 10], [5, 15], [15, 15]]) b.rect(chipX + px, chipY + py, 3, 3, INK);
    for (let i = 0; i < 4; i++) { b.rect(chipX - 3, chipY + 3 + i * 5, 3, 2, COPPER); b.rect(chipX + cs, chipY + 3 + i * 5, 3, 2, COPPER); }
    // Silkscreen: HACK THE over the board, small.
    return { canvas: b.canvas(), w, h, anchors: { bus: { x: bx, y: busY }, busEnd: { x: chipX, y: busY }, word: { x: bx, y: by } } };
  },
  live(ctx, b, ox, oy, t) {
    drawText(ctx, 'HACK-THE', ox + b.anchors.word.x + 14, oy - 1, { color: PAL.bone, shadow: null });
    drawText(ctx, 'REV 0.3.1', ox + b.w - 2, oy - 1, { color: '#8f8aa0', align: 'right', shadow: null });
    // Electrons along the bus.
    const a = b.anchors.bus, e = b.anchors.busEnd;
    for (let i = 0; i < 3; i++) {
      const p = (t * 0.6 + i / 3) % 1;
      const x = a.x + p * (e.x - a.x);
      ctx.fillStyle = '#e6ffff';
      ctx.fillRect(ox + Math.round(x) - 1, oy + a.y, 3, 1);
      ctx.fillStyle = PAL.cyan;
      ctx.globalAlpha = 0.5;
      ctx.fillRect(ox + Math.round(x) - 4, oy + a.y, 3, 1);
      ctx.globalAlpha = 1;
    }
  },
};

export const LOGO_CONCEPTS: readonly LogoConcept[] = [tiles, breach, emblem, marquee, circuit];

const cache = new Map<string, Built>();
function built(c: LogoConcept, compact: boolean): Built {
  const key = `${c.id}:${compact}`;
  let v = cache.get(key);
  if (!v) { v = c.build(compact); cache.set(key, v); }
  return v;
}

/** Draw a concept where the title logo goes (same anchor as ui/logo.ts). */
export function drawConcept(c: LogoConcept, ctx: CanvasRenderingContext2D, w: number, h: number, t: number, at?: { x: number; y: number }): { w: number; h: number } {
  const portrait = w < h;
  const compact = portrait || w < 380;
  const b = built(c, compact);
  const ox = at ? at.x : Math.round((w - b.w) / 2);
  const oy = at ? at.y : portrait ? Math.round(Math.max(42, h * 0.08)) : Math.round(Math.max(24, h * 0.095));
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  // Soft bloom from the art itself, then the crisp art.
  ctx.globalAlpha = 0.35;
  ctx.filter = 'blur(4px)';
  ctx.drawImage(b.canvas, ox, oy);
  ctx.filter = 'none';
  ctx.globalAlpha = 1;
  ctx.drawImage(b.canvas, ox, oy);
  c.live?.(ctx, b, ox, oy, t);
  const sw = measure(SUBTITLE);
  const sy = oy + b.h + 6;
  ctx.fillStyle = 'rgba(11,10,18,0.7)';
  ctx.fillRect(Math.round(ox + b.w / 2 - sw / 2) - 4, sy - 2, sw + 8, 11);
  drawText(ctx, SUBTITLE, ox + b.w / 2, sy, { color: c.subtitle, align: 'center', shadow: null });
  ctx.restore();
  return { w: b.w, h: b.h + 18 };
}

/** For game.ts's ?logo=N preview (1-based, or by id). */
export function conceptDrawer(which: string): ((ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void) | null {
  const c = LOGO_CONCEPTS[Number(which) - 1] ?? LOGO_CONCEPTS.find(x => x.id === which);
  return c ? (ctx, w, h, t) => { drawConcept(c, ctx, w, h, t); } : null;
}
