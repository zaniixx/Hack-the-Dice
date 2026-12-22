/**
 * The contract between the game and the dev tools.
 *
 * The game (src/app/game.ts) implements DevHost and hands it to the dev menu.
 * The dev menu may read and mutate `run.state` directly (it is a testing tool:
 * that is the point), then call `refresh()` so the HUD and the table catch up.
 * Anything that needs the game's own flow (starting a run, presenting a node,
 * opening the market) goes through a method here, never around it.
 */
import type { Run, RunOptions } from '../engine/run';
import type { WorldScene } from '../render/world-scene';
import type { Dialogue } from '../ui/dialogue';

export interface DevRunOptions extends RunOptions {
  server?: number;
  node?: number;
  scrap?: number;
  abilities?: string[];
}

export interface DevHost {
  /** The live run, or null on the title. Mutable. */
  readonly run: Run | null;
  readonly world: WorldScene;
  readonly dialogue: Dialogue;
  /** Virtual (game-pixel) screen size. */
  readonly vp: { w: number; h: number };
  /** True while dice are flying or a payout is playing (most edits should wait). */
  readonly busy: boolean;

  /** Re-sync everything shown from run.state: dice on the table, HP bar, preview, rig, face. */
  refresh(): void;
  /** Start a fresh run with these options (skips the title). */
  startRun(opts?: DevRunOptions): void;
  /** Re-present the current node from run.state (after changing node, boss, HP...). Calls run.beginNode() first when `reset` is true. */
  presentNode(reset?: boolean): void;
  /** Breach the current node now, through the normal breach flow. */
  breachNow(): void;
  /** Trace the player now, through the normal trace flow. */
  traceNow(): void;
  /** Open the black market now (from a breached node, or forced). */
  openMarket(): void;
  toTitle(): void;
  /** Global animation time scale (1 normal; 0.25 slow-mo; 4 fast). */
  setTimeScale(scale: number): void;
  readonly timeScale: number;
  /** A short on-screen message. */
  toast(text: string): void;

  // ---- Optional (added by the dev tools; the menu degrades without them) ----

  /**
   * Replace the live run with this one (SAVE tab → IMPORT, snapshots) and
   * present it: the market if `run.state.phase` is 'shop', the node otherwise.
   * Without it the menu copies the imported run into the live Run object in
   * place (devtools/actions adoptRun) and calls presentNode / openMarket.
   */
  loadRun?(run: Run): void;
  /** Draw the HUD (counters, buttons, rig). WORLD tab toggle; hidden when false. */
  showHud?: boolean;
  /** Show the terminal (caption / laptop session). WORLD tab toggle. */
  showTerminal?: boolean;
  /** The F8 debug readout. WORLD tab toggle. */
  debugOverlay?: boolean;
}
