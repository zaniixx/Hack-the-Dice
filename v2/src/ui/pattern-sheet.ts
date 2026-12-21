/**
 * The pattern sheet: every dice pattern, what it pays at its level now, how
 * far it has matured, and whether this node's firewall has already seen it.
 * Opened with P, or by hovering the pattern call-out over the score plate.
 */
import { MAX_PATTERN_LEVEL, PATTERNS, patternMult, type PatternPick } from '../engine/patterns';
import type { RunState } from '../engine/types';
import { PAL, mix } from '../render/palette';
import { drawText } from './pixel-font';
import { fmtMult, panel, type Rect } from './kit';

/** Example faces per pattern, for the mini dice. */
const EXAMPLES: Record<string, number[]> = {
  pair: [2, 2], twopair: [2, 2, 5, 5], three: [4, 4, 4], small: [1, 2, 3, 4],
  full: [3, 3, 3, 6, 6], large: [2, 3, 4, 5, 6], four: [5, 5, 5, 5], yacht: [6, 6, 6, 6, 6],
};

/** The call-out over the score plate: "FULL HOUSE LV2 +7", "· SEEN" once the node has seen it. */
export function patternLabel(p: PatternPick): string {
  return `${p.name}${p.level > 1 ? ` LV${p.level}` : ''} +${fmtMult(p.mult)}${p.seen ? ' · SEEN' : ''}`;
}

export const patternColor = (p: PatternPick): string => (p.seen ? PAL.amber : PAL.lime);

export const SHEET_W = 256;

/** Pip spots on a 7×7 die, by face. */
const PIPS: Record<number, [number, number][]> = {
  1: [[3, 3]], 2: [[1, 1], [5, 5]], 3: [[1, 1], [3, 3], [5, 5]], 4: [[1, 1], [5, 1], [1, 5], [5, 5]],
  5: [[1, 1], [5, 1], [3, 3], [1, 5], [5, 5]], 6: [[1, 1], [5, 1], [1, 3], [5, 3], [1, 5], [5, 5]],
};

function miniDie(ctx: CanvasRenderingContext2D, x: number, y: number, face: number, on: boolean): void {
  ctx.fillStyle = PAL.void;
  ctx.fillRect(x, y + 1, 7, 7);
  ctx.fillStyle = on ? PAL.bone : PAL.boneDim;
  ctx.fillRect(x, y, 7, 7);
  ctx.fillStyle = PAL.ink;
  for (const [px, py] of PIPS[face] ?? []) ctx.fillRect(x + px, y + py, 1, 1);
}
const ROW = 11;
export const sheetHeight = () => 18 + PATTERNS.length * ROW + 12;

/** Draw the sheet with its top-left at (x, y). `best` highlights the pattern on the table now. */
export function drawPatternSheet(ctx: CanvasRenderingContext2D, x: number, y: number, s: RunState, best: string | null): Rect {
  const h = sheetHeight();
  const r = { x: Math.round(x), y: Math.round(y), w: SHEET_W, h };
  panel(ctx, r, { fill: PAL.void, edge: PAL.lime, alpha: 0.95 });
  drawText(ctx, 'PATTERNS', r.x + 6, r.y + 5, { color: PAL.lime });
  drawText(ctx, 'ONLY THE BEST ONE PAYS', r.x + r.w - 6, r.y + 5, { color: PAL.gun4, align: 'right', shadow: null });
  [...PATTERNS].reverse().forEach((p, i) => {
    const ry = r.y + 18 + i * ROW;
    const level = s.patternLevels?.[p.id] ?? 1;
    const seen = (s.patternsUsed ?? []).filter(u => u === p.id).length;
    const now = patternMult(p.id, level, seen);
    const on = p.id === best;
    if (on) { ctx.fillStyle = mix(PAL.void, PAL.lime, 0.18); ctx.fillRect(r.x + 2, ry - 2, r.w - 4, ROW); }
    // Mini dice with real pips: the shape of the pattern.
    (EXAMPLES[p.id] ?? []).forEach((v, k) => miniDie(ctx, r.x + 6 + k * 9, ry - 1, v, on));
    drawText(ctx, p.name, r.x + 54, ry, { color: on ? PAL.lime : PAL.bone, shadow: null });
    // Level pips.
    for (let k = 0; k < MAX_PATTERN_LEVEL; k++) {
      ctx.fillStyle = k < level ? PAL.cyan : PAL.gun3;
      ctx.fillRect(r.x + 162 + k * 4, ry + 1, 3, 5);
    }
    const pay = `+${fmtMult(now)}`;
    drawText(ctx, pay, r.x + r.w - 6, ry, { color: seen ? PAL.amber : PAL.magenta, align: 'right', shadow: null });
  });
  drawText(ctx, 'SEEN THIS NODE: HALF · BREACH WITH IT: +LV', r.x + r.w / 2, r.y + h - 10, { color: PAL.gun4, align: 'center', shadow: null });
  return r;
}
