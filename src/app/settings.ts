/**
 * Player settings that are not audio (audio volumes live in audio/core.ts).
 * Saved on this device; read once, written on every change.
 */

export interface GameSettings {
  /** Screen shake strength, 0 (off) to 1. */
  shake: number;
  /** Full-screen flashes on breach / trace. Off for photosensitive players. */
  flashes: boolean;
  /** Vignette darkening at the screen edges, 0 to 1. */
  vignette: number;
  /** Payout and throw-result animation speed. */
  animSpeed: 1 | 1.5 | 2 | 3;
  /** How fast talk types out. */
  textSpeed: 'normal' | 'fast' | 'instant';
  /** Show speech as captions over the table. */
  captions: boolean;
  /** Quiet first-time hints ("click dice to keep them", the rig label). */
  hints: boolean;
  /** Hover a die to see what it is. */
  dieTooltips: boolean;
  /** Last threat level picked on the title. */
  threat: string;
  /** The newest changelog entry the player has opened. */
  seenVersion: string;
}

const KEY = 'htd.v2.settings';

export const DEFAULT_SETTINGS: GameSettings = {
  shake: 1,
  flashes: true,
  vignette: 0.9,
  animSpeed: 1,
  textSpeed: 'normal',
  captions: true,
  hints: true,
  dieTooltips: true,
  threat: 'pen-tester',
  seenVersion: '',
};

let current: GameSettings | null = null;

export function getSettings(): GameSettings {
  if (!current) {
    current = { ...DEFAULT_SETTINGS };
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<GameSettings>;
        for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof GameSettings)[]) {
          if (saved[k] !== undefined && typeof saved[k] === typeof DEFAULT_SETTINGS[k]) {
            (current as unknown as Record<string, unknown>)[k] = saved[k];
          }
        }
      }
    } catch { /* private mode or junk: defaults */ }
  }
  return current;
}

export function setSettings(patch: Partial<GameSettings>): GameSettings {
  const s = getSettings();
  Object.assign(s, patch);
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* full or blocked */ }
  return s;
}

/** Talk speed as a time multiplier on the terminal. */
export const textScale = (s: GameSettings) => (s.textSpeed === 'instant' ? 25 : s.textSpeed === 'fast' ? 2 : 1);
