# Hack the Dice v2 — design

v2 keeps the game and rebuilds everything the player touches: the look, the
screens, the journey from first click to tenth run, and how the game teaches
itself. This document is the plan. It should be read before changing how v2
looks or flows, and updated when a decision here changes.

---

## 1. What v1 got right, and keeps

The loop is good and does not change:

1. **Roll** a pool of dice at a firewall.
2. **Lock** the dice worth keeping, **reroll** the rest (limited rerolls).
3. **Execute.** Dice pay out left to right as **Bits**; the best **dice
   pattern** on the table adds **Mult** (v0.3.1); the rig turns that into more
   **Mult**; **Bits × Mult** lands on the firewall.
4. A few executes per node. Breach it, shop, next node. Node 5 is a **boss
   protocol** that breaks one rule. Beat it and **migrate** to a deeper server.
5. Eventually you are **traced**. Score banks either way.

What makes it more than a dice toy, all kept:

- **The ordered artifact row.** Artifacts resolve one slot at a time, left to
  right, so a +Mult artifact is only multiplied by ×Mult artifacts to its right.
  It is the best decision in the game because it can be got wrong.
  The order is a commitment: it can change in the market or before a node's
  first roll, never with the dice already on the table (Run.canReorder).
- **Dice patterns (v0.3.1).** After Yacht, the public-domain game that rolls,
  keeps and rerolls exactly like this one: PAIR, TWO PAIR, THREE OF A KIND,
  SMALL STRAIGHT, FULL HOUSE, LARGE STRAIGHT, FOUR OF A KIND, YACHT
  (engine/patterns.ts). Only the best one pays, as +Mult before the rig, so
  you aim for shapes instead of just high faces. Two twists keep it ours and
  away from poker-hand roguelikes: **exploits mature** (a pattern levels up
  only by landing a breach, nothing is bought) and **signatures** (a pattern
  already hit on this node pays half again; the node's memory clears with
  the next node), so a node rewards varying your attack. Dice faces still
  pay Bits; patterns only add Mult. P opens the sheet. Classic v1 scoring
  survives as a ruleset flag (RunState.patterns) for saves from before v0.3.1
  and the v1 parity tests.
- **Strange dice.** Mirror, Chrono, Coin, Lego, AA Battery, Chewed Gum — each
  bends a rule instead of being a bigger number.
- **Bosses that break one rule each**, shuffled per seed.
- **Corps that talk back**, seeds, tournaments, threat levels.
- **Rules as data.** Dice, artifacts, abilities and bosses are catalog entries
  with hooks. v2 ports them as a pure TypeScript engine.

## 2. What v1 got wrong, and v2 fixes

| v1 | Why it hurts | v2 |
| --- | --- | --- |
| Title screen is a form: type a handle, read four difficulty cards, press LOCK IN | Homework before play | One press to play. The name is asked once, before the first run, with one already filled in so Enter is enough |
| Three bordered panels: TARGET, board, TOOLKIT, plus a console log | Reads as a dashboard; the fight is small | The dice tray *is* the screen. HUD is thin and sits on the edges |
| Flat cyan squares with tiny pips | No weight; dice are the whole game and look like icons | Real 3D dice, physically thrown, rendered as crisp pixel art |
| Five `EMPTY` slots and three `No ability` boxes on screen | Absence displayed as UI | Empty slots are quiet sockets; they light up when something can go there |
| Coach-mark popups, dimmed screen, "SKIP 2/5" | Explains buttons, never the *why* | A scripted Boot Camp run that is rigged so each idea lands by experience |
| DOM buttons, web fonts, text selection guards, light-mode grey case | Feels like a page | One canvas, fixed pixel grid, custom pixel font, nothing web-shaped |
| Game logic imports UI to animate | Engine can't run headless | Engine returns an event list; presentation plays it back |

## 3. Pillars

1. **Dice are physical.** They tumble, clack, settle, glow when locked, and
   launch at the firewall. Every interaction with a die has weight.
2. **Cause → effect is always visible, the hit is a reveal.** Live BITS and
   MULT while dice are on the table, an artifact row that re-previews them the
   instant it is reordered, payouts that fly from their source. The damage
   itself stays hidden (DAMAGE ???) until EXECUTE: that is the suspense.
   Counters catch fire when they get big for the server (smoulder, blaze,
   inferno), measured each on its own, never against the kill.
3. **Native, not web.** Fixed virtual resolution, integer-scaled pixels, one
   render surface, gamepad-style focus, no page scroll, no selection, no
   loading-spinner energy.
4. **Teach by doing.** Every new mechanic is introduced in a situation rigged
   so the player discovers it, then is free.

## 4. Art bible

### Look

**Pixel-rendered 3D.** The 3D scene renders at a low internal resolution
(360 px tall, width follows aspect, 560–800) and is upscaled with nearest
filtering, so the 3D reads as pixel art that moves smoothly. A post pass draws
**outlines** from depth and normal edges: dark on silhouettes, a light rim on
creases. Lighting is **cel-stepped** (three bands) so surfaces read as flat
pixel colour, not gradients.

UI is drawn on the **same pixel grid** in a custom bitmap font, so the 3D and
the HUD are one image.

### Palette

Night-shift hardware rather than neon terminal. Gunmetal and worn metals,
warm bench light, and saturated signal colours used *only* for meaning.
Lighter than the first M1 slice: the bench is lit, so mid-tones carry the
scene and darkness is kept for the room's edges.

| Role | Hex | Used for |
| --- | --- | --- |
| Void | `#0b0a12` | background, outlines |
| Gunmetal 1–3 | `#16151f` `#24222f` `#3a3747` | tray, panels, frames |
| Bone | `#e8e2d0` | primary text, standard die body |
| Dust | `#8f8aa0` | secondary text |
| Signal cyan | `#47e5ff` | **Bits**, selection, focus |
| Signal magenta | `#ff4fa3` | **Mult** |
| Signal amber | `#ffb63d` | **Damage**, scrap, warnings |
| Signal lime | `#a6ff4d` | locked, success, breach |
| Signal red | `#ff4d5e` | firewall, danger, boss |
| Violet | `#9b7bff` | ×Mult, rare |

Rule: **cyan is always Bits, magenta is always Mult, amber is always damage.**
The colour tells you what a number is before you read it.

### The scene: the bench

An intimate tabletop. The player sits at a **lit workbench**, not in a void:
a warm overhead task lamp, a visible back wall (pegboard with tools, a patch
panel, cable spools, stickers), and a little clutter that belongs to the
trade (a soldering stand, an RFID reader, a cable spool, password sticky notes
up on the pegboard). Nothing loose on the bench top may look like a
cyberartifact: those stand only in the rig dock. Mid-tones stay readable; it is late-night,
not pitch black. The influence is the tabletop indie game (one opponent
across the table, physical objects you can touch, tension in a small space),
but nothing is copied from any specific game.

- **The deck**: the player's dice tray, a matte rig with raised lips and
  recessed traces that pulse on a hit.
- **The rig dock**: an expansion bus along the tray's far lip. Every
  installed cyberartifact stands in one of its bays as a physical object made
  from what its name or ability says (PARITY CHECK is a balance scale, TROJAN
  HORSE a wooden horse with a USB tail, KERNEL PANIC a red button under a flip
  cover, ZERO DAY a desk calendar stuck on 0). There is one bay per artifact
  slot, so capacity is visible: empty bays are dark sockets at the right end,
  a bay a NEGATIVE artifact brought is trimmed violet, and the row reads left
  to right in resolution order (chevrons between bays). No text labels on the
  dock: Boot Camp teaches the order and the bay count.
  Editions dress the object: encrypted (a cyan scan ring), overclocked (amber
  heat fins), prismatic (hue-cycling rings), negative (every colour inverted,
  a violet cage). Objects drop into their bay when bought, sink out when sold,
  slide when reordered, and hop with their bay light flaring when they pay.
- **The machine**: across the table sits the node, a real piece of hardware
  (section 8). Its **firewall** is part of it: a glowing lattice or shield in
  front, cracking and going dark as integrity drops. Its **screen** faces the
  player and shows the boss's face and readouts.
- **The wiring**: the deck is physically patched into the target. A blue patch
  cable runs into a small managed switch with blinking link LEDs, a light-blue
  console (rollover) cable goes into the machine's CONSOLE port, and a
  keystroke-injector stick hangs off a USB cable. Cables sag believably, and
  light pulses along them when an execute lands.
- **The terminal**: a small ruggedized laptop at the left of the deck, wired
  in. It is where the session with the boss happens (section 8).

Dice are thrown from the player's side toward the machine. On Execute, the
payload travels down the cables into it.

### Dice

Each die type gets its own body material and face art, painted in code at
pixel scale. Standard dice are bone with ink pips. Special dice are
immediately distinguishable by silhouette or material first, colour second:

- **d6 family**: chamfered cube.
- **d8 / d12 / d20**: real polyhedra (octahedron, dodecahedron, icosahedron)
  with numerals.
- **d50**: a faceted ball (zocchihedron-style) with the number on the top facet.
- **Junk**: a coin (thin cylinder), a Lego brick, an AA battery with a charge
  window, a wad of gum. Same physics, different bodies.

**Results are decided by the seeded engine, never by physics.** The throw is
simulated in advance; once it is known which face lands up, the visible mesh is
rotated inside its collider so the decided value is on that face, then the
recording plays back. Seeds therefore replay exactly while dice still tumble
naturally.

### Type

One custom **5×7 pixel font** (caps, digits, symbols), drawn at 1× for body,
2× for headings, 3–4× for the big numbers, always on whole pixels, with a 1 px
dark drop shadow. No web fonts.

### Motion

- Everything eases; nothing pops. 120–250 ms for UI, physics for dice.
- Payout: each contribution **flies from its source** (a die, an artifact in
  its dock bay, which hops) to the Bits or Mult counter, which ticks and bumps.
- Hit: counters slam together into the damage number, which launches at the
  firewall; screen shake scales with share of HP; the wall cracks.

## 5. Screen layout (landscape first)

Virtual canvas 640 × 360 (width flexes with aspect, 560–800).

```
┌───────────────────────────────────────────────────────────────┐
│ OMNIDYNE · NODE 1/5      ▐█████████████░░░▌ 40/40      ◆ 12  ≡│ ← top strip
│                          FIREWALL                              │
│                                                                │
│                    ░░░ firewall wall (3D) ░░░                  │
│                                                                │
│      ▣ › ▣ › ▣ › □ › □   rig dock (far lip)    ┌──────────┐   │
│              3D DICE TRAY                      │ ability  │   │
│                                                │ chips    │   │
│                                                └──────────┘   │
│  ●●●○ EXECUTES     [ BITS 24 ] × [ MULT 3 ] = 72    ↻↻ REROLL  │ ← score plate
│                                          [ REROLL ] [EXECUTE] │
└───────────────────────────────────────────────────────────────┘
```

- The **terminal session** docks at the left edge (collapsible); the tray
  shifts right of centre to make room.
- **One primary action** at bottom right that morphs: ROLL → EXECUTE, with
  REROLL beside it. Space always does the primary thing.
- **Live BITS and MULT** in the score plate while dice are on the table, and
  the combos it sees; DAMAGE reads ??? until EXECUTE plays out. A counter that
  gets big for the server burns (ui/heat.ts).
- The rig: artifacts stand as physical objects in the **rig dock** on the
  tray's far lip (hover to inspect, drag along the dock to reorder: in the
  market or on a node before its first roll; once the dice are out the
  artifacts clamp into their bays, amber latches up, until the next node); ability
  **chips** you click sit by the score plate.
- Market, node map, run summary are full-screen scenes, not popups over a board.
  In the market the camera leans in over the rig dock, which shows through a
  window under the offer cards, so a bought artifact lands where you look.
  Artifact cards show the object itself, rendered, not initials.

Portrait phone is a second pass: the score plate and actions stack under the
tray, the rig becomes a drawer.

## 6. Player journey

```
Boot (logo sting, <1s) → Title (dice tumbling on the tray behind the logo)
  ├─ first game ever ─→ name (once; N on the title changes it) → on to what was pressed
  ├─ first launch ──→ Boot Camp (tutorial run) ──→ threat level pick ──→ Run
  ├─ CONTINUE ─────→ Run (resume)
  ├─ NEW RUN ──────→ threat level pick (one line each, details on focus) → Run
  ├─ CONTRACTS / STORY (later)
  ├─ ARCHIVE · LEADERBOARD · TOURNAMENTS
  └─ SETTINGS
Run:  Node → (breach) → Market → Node … → Boss intro → Boss → Migrate → …
End:  Traced / Walked away → Run summary (score, best hit, rank; the score posts
      itself) → Title
```

## 7. Boot Camp — the tutorial

The player's fixer, **GHOST**, talks through a comm panel at the edge of the
screen in one line at a time. Every step is a rigged situation on a training
node, so the player learns by doing it, not by reading about it. The engine
supports **scripted rolls** (fixed outcomes injected for a step), which is all
the rigging needs.

| Step | Situation (rigged) | Player learns |
| --- | --- | --- |
| 1. Throw | Only ROLL is shown. Lands `6 6 2 1 5`. | Dice are thrown; numbers are Bits; two sixes are a PAIR, and patterns pay Mult |
| 2. Keep | "Lock the two sixes. A third makes THREE OF A KIND." Only locking is possible until both are locked. | Locking toward a pattern |
| 3. Reroll | REROLL appears. Unlocked dice land `6 3 2`: THREE OF A KIND, its +Mult called out over the score plate. "Press P for the list." | Rerolling keeps what is locked; only the best pattern counts |
| 4. Execute | EXECUTE appears; DAMAGE reads ??? until the hit lands (92 against 150). | Damage = Bits × Mult, revealed on the hit |
| 5. The clock | Pips are pointed at. The second roll lands `4 4 4 5 6`: THREE OF A KIND again, marked SEEN (half pay). | Limited executes; the node remembers a pattern |
| 6. Chase | Execute is refused until exactly one 4, the 5 and the 6 are locked; the reroll lands `3 2`: LARGE STRAIGHT, 160, breach. It matures to LV 2. | Break a pattern to chase a better one; change it up; exploits mature on a breach |
| 7. Mult | Node 2 gives a VIRUS die. It scores +3 Mult on a SMALL STRAIGHT. | Mult multiplies everything |
| 8. Order | Two artifacts installed in the *wrong* order on the rig dock: BOTNET right of QUANTUM CORE. Rolling is refused until BOTNET is dragged left: "Order first, dice second; the dock locks once you roll." | Artifact order matters, the dock reads left to right, and it is set before the roll |
| 9. Market | Scrap granted, three curated offers: a die, an ability, an artifact. "An artifact needs an empty bay on your dock. Count the bays." | The three kinds of gear; the bays are your artifact slots |
| 10. Boss | Mini AI WATCHDOG (eats ≤3). Intro card, then the rule fires visibly on the first roll. | Bosses break one rule; read the card |
| 11. Graduate | "Aim for shapes, change them up, keep the rig in order." Threat level pick. | — |

Rules: never more than one line on screen; every step completes on the action,
not on a timer; **"I've played before"** on the first screen skips it entirely;
it can be replayed from the menu. After Boot Camp, **contextual hints** fire the
first time something new appears (first boss of each type, first edition, first
junk die), once each.

## 8. The bosses are characters

The bosses are the game's personality. Each of the eight protocols is an
unhinged, abusive, specific *person* who talks to the player before, during and
after the fight. Their rule is part of who they are, not a modifier attached to
a sprite.

| Protocol | Persona | Who they are | Rule, in character |
| --- | --- | --- | --- |
| ANTIVIRUS | **DR. SCRUBB, PhD** | 1998 antivirus with a god complex and germ phobia; upsells PREMIUM mid-fight | Quarantines the die "that tested positive for being yours" |
| ENCRYPTION KEY | **KEYMASTER 4096** | Aristocratic cryptographer; worships symmetry, sneers at the unpaired | No pair, no entry: "not cruelty, darling, mathematics" |
| AI WATCHDOG | **GOOD BOY** | Corporate guard-dog AI gone feral on small numbers; puppy and monster in one sentence | Eats every die showing 3 or less. Crunchy |
| RATE LIMITER | **MS. THROTTLE** | Passive-aggressive one-woman call centre; everything is per policy | Only three dice may be served; the rest take a ticket |
| PROXY WRAITH | **VEX THE UNROUTABLE** | Melodramatic goth ghost in a proxy chain; live-writes bad poetry about you | Rebuilds itself after every hit, "looking fabulous" |
| RANSOMWARE VAULT | **BIG LENNY** | Mob loan-shark; calls you kid, counts your scrap out loud | Every execute has a cover charge |
| SANDBOX | **MOTHER** | Smothering child-safety AI; sweet, sing-song, deeply wrong | Confiscates your abilities: "they are sharp, baby" |
| REVENANT | **LAZARUS.EXE** | Backup process killed 11,000 times; bored megalomaniac god | Comes back at 40%, louder and less stable |

### The machines

Each boss is a physical machine across the table, designed from real
security hardware, so it reads as built by someone from the field:

| Protocol | Machine | Its screen |
| --- | --- | --- |
| ANTIVIRUS | Beige 90s tower with a CRT and a USB **quarantine drawer** that slams shut on your die | Green-phosphor CRT face, scan progress bars |
| ENCRYPTION KEY | **HSM**: rack box, tamper seals, smart-card slot, key-ceremony air | Stark monochrome LCD, entropy meter |
| AI WATCHDOG | Camera/sensor head on stubby quadruped legs: a SIEM as a guard dog | Camera feed with a targeting reticle |
| RATE LIMITER | 1U **load balancer/WAF** with port LEDs, a desk-phone headset, a ticket printer spitting tickets | Queue counter, "please hold" |
| PROXY WRAITH | A tangle of small relay boards and routers in onion layers, cables everywhere | Flickering hop list, ghost face |
| RANSOMWARE VAULT | A **NAS crossed with a safe** | Ransom note, wallet address, countdown |
| SANDBOX | **Hypervisor**: a small machine sealed in a glass cube | Pastel smiley OS |
| REVENANT | **Backup tape library**, reels that spin and rewind on restore | Corrupted boot screen, restore points |
| Ordinary nodes | Server rack, firewall/router appliance | Service banner, integrity |

Machines idle-animate (fans, LEDs, reels), react to hits (shake, sparks,
screen glitch), and die on breach (smoke, kernel panic or BSOD-style error,
power-down).

### The terminal session

We are hacking them, so the conversation is a **terminal session**: a crisp,
readable CRT terminal window docked at the left of the screen, mirrored on
the laptop in the scene.

- Your actions are logged as believable commands: recon on node start
  (`nmap -sV`, open ports and services that fit the node), throws, locks,
  `./exploit --payload 18x3 --target ...` with the result, `[+] shell
  obtained` and `uid=0(root)` on breach, `[!] connection traced` on a trace.
- Bosses speak into the session like a `wall` message or a hijacked prompt in
  their own style. GHOST talks on a separate secure channel.
- **You can answer.** At intros and key moments the terminal offers two or
  three replies as commands (`whoami`, `sudo rm -rf /your/ego`), and the boss
  answers in character. Flavour only, but it makes the boss someone you are
  talking *to*.
- Real vocabulary, used correctly and lightly: CVE, payload, privesc, lateral
  movement, C2, exfil, hash, salt, honeypot, SIEM, EDR, WAF, HSM. Authentic,
  never a lecture.

### Temperaments

Each boss reacts to different things, so fights feel different:

- **Aware** bosses read your board: locked sixes, rerolling a three, an
  execute with no reroll, a badly ordered artifact row, a Mirror die in your
  pool. (They no longer read the damage out before the hit: the preview lines
  stay in the catalog, unused, while damage is a reveal.) ("two sixes locked and you're rerolling
  the three? bold.")
- **Reactive** bosses respond mainly to damage and to their own rule firing.
- **Storytellers** go off on multi-part stories told across turns,
  interrupted by big hits and resumed later: BIG LENNY's ransom on a hospital
  vending machine, VEX's first dropped packet, MOTHER's other children (the
  other sandboxed processes), LAZARUS's eleven thousand deaths.

Most bosses mix two temperaments.

The full line banks live in [`src/content/boss-voices.ts`](../src/content/boss-voices.ts).

**Tone rule.** They are vicious to *the player*: your skill, your rig, your
choices, your life. They never punch at real-world groups. Mean, unhinged and
specific, but never hateful. That keeps them funny and keeps the game shippable.

### When they talk

The engine raises **beats**; a **dialogue director** in the app layer picks an
unused line for the beat, respects a cooldown (one bark per ~4 s, never the
same line twice in a fight) and shows it.

| When | Beats | How it shows |
| --- | --- | --- |
| Before | `intro` (2–3 lines), `rematch` if this boss traced you before, reply options | Camera settles on the machine as it powers up; name card and rule card; lines play in the terminal. Click advances |
| During | damage and rule beats (`rule`, `weak`, `big`, `half`, `critical`, `lastExecute`, `restored`), awareness beats (`lockHigh`, `rerollMany`, `badArtifactOrder`, ...), `story` arcs, `idle` | Terminal messages plus the face on the machine's screen; never blocks input |
| After | `defeat` or `victory` | The machine dies (or gloats) while the terminal prints the outcome |

The `rule` beat fires at the moment the rule visibly happens (the die gets
eaten, the vault takes its fee), so the character explains its own mechanic.
Bosses remember: beating or losing to one is stored locally and changes their
opening line next time.

Each boss's face lives on its machine's screen: animated pixel art that
reacts to the beat (smug, hurt, furious, dying), with a talking mouth and
glitches, in the display style of that machine. And each boss has a **voice**.

### Voices

Two layers, so the game is never silent while lines are being written:

1. **Synth blips** (always present). A per-character speech babble
   synthesized live from each boss's `voice` settings (wave, pitch, jitter,
   rate), like classic RPG text sounds.
2. **Voice acting via ElevenLabs** (pre-rendered). A build-time script,
   `tools/voices.ts`, reads the line banks, renders each line with that boss's
   ElevenLabs voice and settings, and writes
   `public/voice/<boss>/<key>.mp3` plus a `manifest.json`. The **key is a hash
   of the line text**, so editing one line re-renders just that clip and
   unchanged lines are never paid for twice. At runtime a line plays its clip if
   the manifest has one and falls back to blips if not. The API key stays in a
   local `.env`; it never ships to the client and the game never calls
   ElevenLabs live.

Voice casting per boss (ElevenLabs voice id, stability, style) lives next to
the script, not in the game, so recasting a character is a re-render rather
than a code change. GHOST, the tutorial handler, uses the same pipeline.

Three renderers share that contract (line banks in, hashed clips and
`manifest.json` out), so they can fill each other's gaps:

- `tools/voices.ts`: ElevenLabs (the first test casting).
- `tools/voices-gemini.ts`: Gemini 3.8 TTS. It designs each voice from a
  prompt and gives every beat its own style cue. This is the reference cast.
- `tools/voices-local.ts`: Chatterbox on the developer's own GPU, free per
  line. It clones each speaker from one pinned Gemini clip
  (`tools/local-tts/refs.json`) and maps the same style cues to Chatterbox's
  emotion dial. Each line is rendered as several takes; Whisper transcribes
  them, and the clearest take closest to the reference voice is kept. Local
  clips are logged in `tools/local-tts/rendered.json`, and
  `voices-gemini --replace-local` can upgrade any of them to Gemini later.

## 9. Story mode (later, low priority)

A campaign of hand-built **contracts** per corporation, each a short sequence of
nodes with a fixed modifier, a fixed reward and GHOST dialogue, ending on that
corp's boss. Completing contracts unlocks dice and artifacts into the arcade
pool. Arcade (the v1 endless run) stays the main mode. The run structure is
built so a contract is just a run with a scripted node list.

The boss characters are the story's backbone: each corp's arc builds to its
boss, who taunts the player across the contracts leading up to it (intercepted
messages, voicemails, threats in the market) before the fight itself.

## 9b. Balance: measured, not guessed

The curve is tuned with a simulator (`npm run balance`, `src/sim/`): a bot
plays whole runs through the real engine like a decent player (it weighs
pattern targets by rolling them out through the real scoring, shops for the
strongest artifacts, orders +Mult before ×Mult, never uses abilities), over
the same seeds every time.

**The sweet spot** (`src/sim/report.ts`), on the default threat level: a
decent player usually beats the first server's boss (60–78%), often dies on
the second (22–40% get past it), rarely sees past the third (6–18%); almost
nobody dies in the first two nodes (≤ 6%); a node takes about two of its
executes; one-shots happen but are not the norm. Other threat levels shift it.

**What it found.** v1's curve with v1 scoring: almost every node falls to its
first execute, the first two servers are near-certain and the third server's
boss is a cliff, and NATION STATE is unwinnable (its three executes cannot
clear the first firewall). Patterns make every hand stronger, so v0.3.1 has its
own curve (`PATTERN_CURVE` in engine/difficulty.ts): taller walls from the
first node (base 211, was 40), a smaller boss bonus (×1.85, was ×2.2), and a
firewall scale per threat level fitted by the simulator: with patterns, fewer
executes and rerolls separate the levels on their own, so BLACK HAT needs no
taller walls and NATION STATE needs them halved. Classic runs keep v1's curve.
Patterns land evenly (no single pattern carries the game). The latest
numbers are in `docs/balance.md`.

## 10. Architecture

```
v2/src
├── engine/     pure TypeScript rules. No DOM, no three.js. Seeded RNG.
│               execute() returns an ordered list of ScoreEvents.
├── physics/    cannon-es world; pre-simulates throws, records trajectories,
│               remaps faces so physics shows the engine's result.
├── render/     three.js scene, pixel pipeline (low-res target, outline pass,
│               composite), procedural meshes and pixel-painted textures.
├── ui/         pixel font, canvas UI widgets, HUD, screens. Draws on the
│               same virtual grid as the 3D.
├── audio/      synthesized SFX and music (Web Audio), no audio files.
└── app/        the controller: owns phases, wires engine → presentation,
                input, the frame loop.
```

The one-way rule: **`engine` imports nothing**; `app` drives the engine and
hands its events to `render`/`ui` to play back. This makes the whole ruleset
testable headless with Vitest, which v1 could not do.

**Assets are authored from scratch, in code**: geometry is built
procedurally, textures are painted pixel by pixel into canvases, the font is a
data table of glyphs, SFX and music are synthesized. The one exception is boss
and GHOST voice acting, pre-rendered with ElevenLabs into `public/voice`
(section 8). If
hand-made assets (Aseprite, Blender) are wanted later, they drop into
`public/assets` and replace a painter without touching the game.

**Delivery**: Vite builds a static bundle; it deploys alongside v1 on Pages
(v2 under `/v2/` while in development, then swapped to the root with v1 moved
to `/classic/`). It is also hosted at home with Docker (`compose.yaml`): nginx
serving the build, and a small score service (`server/`, Node and SQLite) behind
`/api/`. Boards are per version of the rules (`src/meta/board.ts`). Installable as a PWA for a chrome-less window.

## 11. Roadmap

| Milestone | Scope |
| --- | --- |
| **M1 Foundation** ✅ | Scaffold; engine core (RNG, d6 family, scoring events, node state) with tests; pixel pipeline; 3D dice with physics and decided faces; roll/lock/reroll/execute against one firewall; pixel font; title screen |
| **M2 Engine port** ✅ | All 19 dice, 27 artifacts (v1 had 27; its README said 26), 15 abilities, 8 bosses, editions, threat levels, servers, market, save; parity tests against v1 numbers; boss beats raised by the engine |
| **M3 Run UI** ✅ | Artifacts on the rig dock (drag to reorder, live BITS/MULT re-preview), hidden damage until EXECUTE, counter fire, ability chips, market scene, node map and migration, run summary |
| **M3b Boss characters** ✅ | Terminal session with replies, dialogue director with temperaments and story arcs, machine-screen faces, intro/outro scenes, boss memory, voice blips, corp chatter, unpaid-fee lines |
| **M4 Art pass** ✅ | Polyhedral and junk dice, boss and node machines, the bench and its wiring, corp identities, VFX, artifacts as desk objects, firewall screen clearance, upright battery numerals |
| **M5 Boot Camp** ✅ | Scripted tutorial, GHOST comm panel, terminal scrollback mirror, contextual one-time hints |
| **M6 Audio** ✅ | Synth SFX (clacks from impact velocity, lock, payout ticks, hits), adaptive music, ElevenLabs & Gemini 3.8 expressive TTS pipelines and casting, plus a free local GPU pipeline (Chatterbox) cloned from the Gemini cast |
| **M7 Meta** ✅ | Leaderboards and tournaments on their own score service (at first v1's Worker), one board per version, seeds, archive, achievements, settings, PWA, portrait layout |
| **M8 Story** ✅ | Six corporate contracts with briefings, intercepts and debriefs |
| **Cutover** (ready, not flipped) | Deploys build and test v2 before publishing. Repository variable `V2_STAGE`: unset or `preview` keeps v1 at the root with v2 at `/v2/`; `cutover` puts v2 at the root and v1 at `/classic/`. Both stages rehearsed locally: every entry point loads with no errors or missing files |
