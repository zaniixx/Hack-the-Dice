/**
 * Updates and dev notes, shown from the title screen (UPDATES). Newest first.
 * Add an entry here with every release; the title shows a NEW badge until the
 * player has opened the newest one.
 *
 * Written for players: what changed and why it matters, in plain words.
 *
 * Versions carry on from the original game on main (0.2.1): this rebuild is
 * 0.3.x. "v1" and "v2" elsewhere in the code name the two codebases, not releases.
 */

export interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  /** What changed, one line each. */
  changes: string[];
  /** A note from the developer, optional. */
  note?: string;
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '0.3.1',
    date: '2026-12-21',
    title: 'Rebalanced, and a new Boot Camp',
    changes: [
      'Every threat level was rebalanced with a simulator that plays thousands of runs: nodes usually take two executes now instead of one, the first server\'s boss is beatable most of the time on PEN TESTER, and each server after that is a real step up.',
      'Firewalls start taller and bosses are less of a cliff. NATION STATE is finally winnable: fewer executes and rerolls already make it hard, so its firewalls are lower.',
      'Boot Camp teaches the new loop: aim for a pattern, see the node remember it, break it to chase a straight, and watch the pattern that took the node down mature.',
      'BITS and MULT catch fire at the right size for the new numbers.',
      'COLD COFFEE is an open mug you can watch going down: it starts at +10 Mult and loses 1 every execute. The AA BATTERY runs flat for good too. Both leave your rig when they hit zero, and sell for what is left in them, so cash them in while they are worth something.',
      'CHEWED GUM comes loose on every new node instead of sitting on a 6 for the rest of the run. A crashed ENERGY DRINK bins itself at the next server.',
      'You have a name now: the game asks once, before your first run. Change it whenever you like from the title (N) or in Settings, and the scores you already have change with it.',
      'The leaderboard starts fresh, and every version of the rules gets its own. Scores post themselves when a run ends; if the board is down they wait and are sent later. Tournament runs count again.',
      'A new title logo: the letters of DICE stamped into four thrown dice, the I locked like in play.',
      'Pause, Settings and Updates now close when you click outside them.',
      'Fixed flickering surfaces: the network switch, the rig dock, several artifacts and machines, and the stripes and shimmering edges on dice.',
    ],
  },
  {
    version: '0.3.1-alpha.1',
    date: '2026-12-21',
    title: 'Dice patterns',
    changes: [
      'Your dice now make patterns, after the classic dice game Yacht: PAIR, TWO PAIR, THREE OF A KIND, SMALL STRAIGHT, FULL HOUSE, LARGE STRAIGHT, FOUR OF A KIND and YACHT (five of a kind).',
      'Only your best pattern counts. It adds Mult before your artifacts fire, so ×Mult artifacts multiply it. Rarer patterns pay more: a PAIR +1, a FULL HOUSE +5, a YACHT +15.',
      'Exploits mature: the pattern that lands the breach levels up, up to level 5, and pays more for the rest of the run.',
      'Signatures: hit the same pattern twice on one node and the firewall has seen it. It pays half, then half again. The next node forgets.',
      'Press P (or hover the pattern over the score plate) for the pattern sheet: what each pays, its level, and what this node has seen.',
      'Runs saved before this update finish on the old scoring.',
    ],
    note: 'Patterns give you something to aim for besides high numbers. Lock the three fours and chase the full house, or break the pair for the straight.',
  },
  {
    version: '0.3.0-alpha.6',
    date: '2026-12-21',
    title: 'Your artifacts, on the desk',
    changes: [
      'Every cyberartifact is now a real object standing in the rig dock along the far edge of the tray: a balance scale for PARITY CHECK, a wooden horse for TROJAN HORSE, a big red button for KERNEL PANIC, a calendar stuck on day 0 for ZERO DAY, and 23 more.',
      'The dock has one bay per artifact slot, so you can see how many you can still install; a bay from a NEGATIVE artifact is trimmed violet.',
      'Damage is a reveal now: BITS and MULT stay live while you roll, but DAMAGE reads ??? until you EXECUTE. No more LETHAL spoiler.',
      'BITS and MULT catch fire when they get big for the server you are on: embers, then flames, then an inferno.',
      'Editions show on the object: cyan scan rings, amber heat fins, cycling prismatic rings, and NEGATIVE inverts every colour.',
      'Drag an object along the dock to reorder; hover it for details. It hops when it pays out.',
      'In the black market the camera leans in over your rig: what you buy drops into its bay, and artifact cards show the object instead of initials.',
      'The bench was cleared of cans, notes and gadgets that could be mistaken for artifacts.',
      'Every run meets the corporations in an order drawn from its seed, so runs no longer all open on OMNIDYNE. Share a seed and the order is the same.',
      'Artifact order is a commitment now: rearrange the dock in the market or before a node\'s first roll. Once the dice are out, the artifacts clamp into their bays until the next node.',
    ],
  },
  {
    version: '0.3.0-alpha.5',
    date: '2026-12-20',
    title: 'Fixes from a full review',
    changes: [
      'Newly recorded voice lines now reach players who have played before (the offline cache kept an old list forever).',
      'Going offline on a page that was never cached now says so, instead of failing silently.',
      'A run changed with the dev tools can no longer reach the leaderboard by saving and pressing CONTINUE.',
      'The dev tools are no longer downloaded unless you open them.',
    ],
  },
  {
    version: '0.3.0-alpha.4',
    date: '2026-12-20',
    title: 'Desk artifacts, meta, story mode and Gemini voices',
    changes: [
      'Installed artifacts now appear as 3D objects on your bench, tinted by edition.',
      'Each corporation shifts the bench lighting, wall sign and switch accents.',
      'Portrait phones now play cleanly upright with responsive HUD and camera framing.',
      'Global leaderboards, v1-compatible tournaments, custom seeds, Archive Codex and 18 medals.',
      'Story Mode: 6 corporate contracts with GHOST briefings and intercepted boss taunts.',
      'One-time contextual GHOST hints, corp terminal chatter, and BIG LENNY unpaid-fee lines.',
      'ENERGY DRINK crash now clears on server migration instead of lasting forever.',
      'In-game Dev Tools drawer (F1 or backquote) and Gemini 3.8 expressive TTS voice pipeline.',
      'Installable as a PWA with offline shell caching and pixel-art icons.',
    ],
    note: 'v2 is now feature-complete ahead of final voice rendering and cutover from v1.',
  },
  {
    version: '0.3.0-alpha.3',
    date: '2026-12-20',
    title: 'Settings, captions and a cleaner table',
    changes: [
      'New SETTINGS menu: volumes, screen shake, flashes, vignette, animation and text speed, captions, hints.',
      'Esc pauses a run: resume, settings, copy seed, abandon.',
      'The terminal moved onto the laptop on your bench. Bosses now talk in captions; press Tab for the full session.',
      'Hold Space (or the mouse) to fast-forward a payout.',
      'Hover a die to see what it is and what it does.',
      'F toggles fullscreen.',
      'The game remembers your last threat level.',
    ],
    note: 'The docked terminal made the table feel cramped. The table is the game, so it gets the whole screen back.',
  },
  {
    version: '0.3.0-alpha.2',
    date: '2026-12-20',
    title: 'The bench, the machines, the voices',
    changes: [
      'Every boss is now a machine across the table, with its face on its own screen.',
      'Your deck is wired in: patch and console cables, a managed switch, a laptop. Payloads pulse down the cables.',
      'Bosses talk to you in a terminal session, react to what you do on the table, and tell stories mid-fight.',
      'Boss intros and outros, with replies you can pick. They remember if they beat you.',
      'First voice-acted lines for every boss and for GHOST.',
      'Sharper dice, and throws that settle in under two seconds.',
    ],
  },
  {
    version: '0.3.0-alpha.1',
    date: '2026-12-19',
    title: 'v2: a new game around the same loop',
    changes: [
      'Rebuilt from scratch: real 3D dice rendered as pixel art, a native-feeling single-screen UI.',
      'Every die, artifact, ability and boss rule from v1, rebuilt and tested.',
      'The black market between nodes. Drag artifact cartridges to reorder your rig; the preview updates live.',
      'Boot Camp: a rigged first run that teaches by doing, with GHOST on comms.',
      'Runs save on this device. CONTINUE picks up where you left off.',
      'Adaptive synth music that follows the tension of the fight.',
    ],
    note: 'v1 proved the loop. v2 is about making it feel like a game you would find on a shelf, not a tab.',
  },
];

/** Dev notes: what is being worked on, and what is known to be rough. */
export const DEV_NOTES = {
  next: [
    'Artifacts as real objects on the bench',
    'A node map between servers',
    'Portrait layout for phones',
    'Leaderboards and tournaments (from v1)',
    'Story mode: contracts for each corporation',
  ],
  known: [
    'The firewall lattice can cover part of the screen on the widest machines.',
    'The battery die\'s number can read sideways.',
    'Music and sound mix still need a careful listen.',
    'Most boss lines use synth voices until the full cast is recorded.',
  ],
};

export const LATEST_VERSION = CHANGELOG[0].version;
