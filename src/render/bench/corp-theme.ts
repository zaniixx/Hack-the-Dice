/**
 * Visual themes for each corporation in the world (src/engine/world.ts).
 *
 * Each server tier belongs to a corp; WorldScene uses these accents to tint
 * the bench rim light, status LEDs, and hardware bay accents so migrating to
 * a new corporate network subtly shifts the mood of the workbench.
 */
import { CORPS } from '../../engine/world';

export interface CorpVisualTheme {
  readonly id: string;
  readonly name: string;
  /** Primary UI/hardware highlight colour. */
  readonly accent: string;
  /** Complementary secondary telemetry colour. */
  readonly secondary: string;
  /** Bench rim directional/fill light tint. */
  readonly rimColor: string;
  /** Bench & bay status LED tint. */
  readonly ledColor: string;
  /** Short corporate motto shown on terminal/banners. */
  readonly tagline: string;
}

const THEMES: Record<string, CorpVisualTheme> = {
  omnidyne: {
    id: 'omnidyne',
    name: 'OMNIDYNE',
    accent: '#47a8ff',
    secondary: '#7fd3ff',
    rimColor: '#7cc4ff',
    ledColor: '#47e5ff',
    tagline: 'SYNERGY THROUGH COMPLIANCE',
  },
  kairos: {
    id: 'kairos',
    name: 'KAIROS BIOTECH',
    accent: '#3be88c',
    secondary: '#a6ff4d',
    rimColor: '#66f2a8',
    ledColor: '#4dff9e',
    tagline: 'NEXT-GEN WETWARE SYSTEMS',
  },
  helix: {
    id: 'helix',
    name: 'HELIX CAPITAL',
    accent: '#ffb63d',
    secondary: '#ffe28a',
    rimColor: '#ffcb6b',
    ledColor: '#ffb63d',
    tagline: 'LIQUIDITY ABOVE ALL',
  },
  zentra: {
    id: 'zentra',
    name: 'ZENTRA DEFENSE',
    accent: '#ff4d5e',
    secondary: '#ff8c42',
    rimColor: '#ff6e7c',
    ledColor: '#ff4d5e',
    tagline: 'AUTONOMOUS DETERRENCE GRID',
  },
  nullsec: {
    id: 'nullsec',
    name: 'NULLSEC ORBITAL',
    accent: '#2ee6d6',
    secondary: '#ffd27a',
    rimColor: '#66f0e4',
    ledColor: '#2ee6d6',
    tagline: 'HIGH-ORBIT TELEMETRY & LINK',
  },
  archon: {
    id: 'archon',
    name: 'ARCHON AI',
    accent: '#a46eff',
    secondary: '#ff4fa3',
    rimColor: '#b78aff',
    ledColor: '#c27dff',
    tagline: 'ALIGNMENT IS CONVERGENCE',
  },
};

export const CORP_THEMES: Readonly<Record<string, CorpVisualTheme>> = THEMES;

const DEFAULT_THEME: CorpVisualTheme = THEMES[CORPS[0]?.id ?? 'omnidyne'];

/** Look up the visual theme for a corporation id (safe fallback to OMNIDYNE). */
export function corpThemeFor(corpId: string): CorpVisualTheme {
  return THEMES[corpId.toLowerCase()] ?? DEFAULT_THEME;
}
