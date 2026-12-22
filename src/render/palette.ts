/**
 * The v2 palette (see docs/DESIGN.md, Art bible). Signal colours carry
 * meaning: cyan is Bits, magenta is Mult, amber is damage, lime is locked.
 */
export const PAL = {
  void: '#0b0a12',
  gun1: '#16151f',
  gun2: '#24222f',
  gun3: '#3a3747',
  gun4: '#55516a',
  bone: '#e8e2d0',
  boneDim: '#b9b2a0',
  dust: '#8f8aa0',
  cyan: '#47e5ff',
  magenta: '#ff4fa3',
  amber: '#ffb63d',
  lime: '#a6ff4d',
  red: '#ff4d5e',
  violet: '#9b7bff',
  ink: '#1c1a26',
} as const;

export type PaletteKey = keyof typeof PAL;

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Mix two hex colours, t in [0,1]. */
export function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const c = (x: number, y: number) => Math.round(x + (y - x) * t).toString(16).padStart(2, '0');
  return `#${c(r1, r2)}${c(g1, g2)}${c(b1, b2)}`;
}
