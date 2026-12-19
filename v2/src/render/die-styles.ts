/**
 * How each die looks. Rules live in engine/dice; this is only paint.
 *
 * A die reads by material first and colour second: standard dice are bone with
 * ink pips, special dice get their own body, pip colour and a marking.
 */
import { PAL } from './palette';

export type Marking =
  | 'none' | 'glitch' | 'bolt' | 'ring' | 'stripes' | 'hazard' | 'stars' | 'blank'
  // M4: the d6 family reads apart by more than colour.
  | 'clock'      // CHRONO: twelve ticks round the face
  | 'tesseract'  // TESSERACT: a cube inside a cube, corners joined
  | 'chrome'     // MIRROR: polished streaks, no pips until it copies
  | 'fur'        // FUZZY: plush noise right to the edge
  | 'weight';    // LOADED: lead plugs in the corners

export interface DieStyle {
  body: string;
  ink: string;
  edge: string;
  marking: Marking;
  /** Pips for values up to 6; numerals otherwise. */
  pips: boolean;
  /** Cube dice only: how much the edges are chamfered (0.5 would be a sphere). Kept small: standard dice have crisp edges. */
  chamfer?: number;
  /** Self-glow: NOVA pulses, AMP pips burn. 0 for none. */
  glow?: number;
}

const style = (body: string, ink: string, edge: string, marking: Marking = 'none', pips = true, chamfer = 0.045, glow = 0): DieStyle =>
  ({ body, ink, edge, marking, pips, chamfer, glow });

export const DIE_STYLES: Record<string, DieStyle> = {
  d6: style(PAL.bone, PAL.ink, '#9c9483'),
  d8: style('#c9f2d8', PAL.ink, '#7aa58a', 'none', false),
  amp: style('#ff6fb5', '#2a0b1c', '#a3366c', 'bolt', true, 0.035, 0.12),
  virus: style('#b9f55a', '#1a2a06', '#6e9a2a', 'glitch', true, 0.06),
  d12: style('#ffd27a', PAL.ink, '#b38a3a', 'none', false),
  mirror: style('#cfd6ea', '#2a3044', '#7c86a3', 'chrome', true, 0.03),
  d20: style('#ff9a7a', PAL.ink, '#b0543a', 'none', false),
  qubit: style('#a990ff', '#130b2e', '#6650b8', 'ring'),
  tesseract: style('#ff4fa3', '#22061a', '#9a2462', 'tesseract', true, 0.025),
  daemon: style('#ff5a6e', '#22060c', '#9a2432', 'hazard', false),
  chrono: style('#8affc0', '#062214', '#3a9a6a', 'clock', true, 0.055),
  nova: style('#ffe45c', '#2a2004', '#b39a1a', 'stars', true, 0.06, 0.35),
  d50: style('#5fe6ff', PAL.ink, '#2a8aa6', 'none', false),
  coin: style('#ffc94a', '#4a3006', '#a37a16'),
  lego: style('#ff4d5e', '#4a0a12', '#a3242f', 'none', false),
  battery: style('#a6ff4d', PAL.ink, '#5a9a1a', 'stripes', false),
  gum: style('#ff8fc8', '#4a1030', '#b0507a', 'glitch', false),
  loaded: style('#ffe08a', '#2a1e04', '#b0962a', 'weight', true, 0.03),
  fuzzy: style('#b08cff', '#1a0c36', '#6a4ab0', 'fur', true, 0),
};

export const styleFor = (type: string): DieStyle => DIE_STYLES[type] ?? DIE_STYLES.d6;
