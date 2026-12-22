# Hack the Dice

The rebuild: same game loop, new everything else. Pixel-rendered 3D dice,
a native-feeling single-canvas UI, and bosses with something to say.

Read [docs/DESIGN.md](docs/DESIGN.md) first: it is the plan, the art bible
and the roadmap.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # engine tests (headless, no browser)
npm run build      # static bundle in dist/
npm run api        # the score service, for a working leaderboard in dev
```

Without `npm run api` the game plays the same; the leaderboard says it is
offline and finished runs wait on the device until a board answers.

Controls: **Space** rolls / executes, **R** rerolls, **click a die** or press
**1–9** (left to right) to lock it, **Q W E** fire abilities, drag artifact
cartridges to reorder them, **Tab** opens the full terminal session, **M** opens
the node map, **Esc** pauses. In the market: **1–5** buy, **R** refresh, **S**
sell mode, **Space** jack in. On the title: **← →** picks the threat level,
**B** Boot Camp, **S** Story Mode, **C** continue saved run, **L** Ranks,
**A** Archive, **D** Seed, **U** Updates, **O** Settings, **N** your name. In dev builds (or with
`?dev`), **F1** or **`** toggles the in-game Dev Tools drawer.

## Host it yourself (Docker)

Two containers: `web` (the built game behind nginx) and `api` (the score
service, reachable only through `web` at `/api/`).

```sh
docker compose up -d --build            # http://<your server>:8080, or HTD_PORT=80 in front
docker compose logs -f                  # what they are doing
docker compose down                     # stop; scores are kept
```

After pulling new code, run the first line again to update. For a server that
updates itself from GitHub, backs the scores up and sits behind a Cloudflare
tunnel, see [deploy/README.md](deploy/README.md).

- **Scores** are one SQLite file in the `scores` volume. They survive rebuilds
  and restarts; only `docker compose down -v` deletes them. To back them up:
  `docker compose stop api`, `docker compose cp api:/data/board.sqlite .`,
  `docker compose start api`.
- **One board per version.** `BOARD_ID` in `src/meta/board.ts` names the board a
  build plays for. Change it when a release changes the rules (scoring, dice,
  artifacts, enemies, difficulty); old boards stay in the database.
- **Names** are labels, not accounts. Each browser makes up a private key that
  owns its scores, so renaming follows them, and two people may share a name.
  Playing on another device, or clearing the browser's data, starts a new entry.
- **No cheat protection.** The service checks the shape of a score, not that the
  run happened, and limits each address to 60 writes a minute. Fine among people
  you know; think twice before opening it to the internet.
- **A build hosted elsewhere** (such as GitHub Pages) has no board unless it is
  built with `VITE_API_BASE=https://your-server` and the server runs with
  `HTD_ALLOW_ORIGIN=https://that-site`.

The service is `server/`: plain Node, no dependencies. Its routes are listed at
the top of `server/http.mjs`.

## Testing

**Automated**

```sh
npm test       # engine rules and the score service, headless (Vitest)
npm run e2e    # plays the real game in headless Chrome: throws, breach, boss,
               # trace, phone layout; fails on any page error. Screenshots go
               # to tests/e2e/out/. Set CHROME_PATH if Chrome isn't found.
npm run e2e -- 6h 6i   # only some parts (numbered in smoke.mjs)
```

The most important e2e check: after every throw, the face showing on each die
is the value the seeded engine decided.

**Balance** (a bot plays thousands of whole runs through the real engine)

```sh
npm run balance                                   # every threat level, 400 runs each
npm run balance -- --runs 1000 --classic --out docs/balance.md   # vs v1 scoring, saved
npm run balance -- --tune --difficulty pen-tester # search the v0.3.1 firewall curve
npm run balance -- --tune-threat                  # fit each threat level's firewall scale
```

It reports, per threat level, how often runs clear each node and beat each
boss, executes spent per node, one-shots, early deaths and which patterns
land, against the sweet spot in `src/sim/report.ts`. Same seeds every time, so
only a code change moves the numbers. The latest report is `docs/balance.md`.

**Sandbox: jump straight to any situation** (works on the dev server and in builds)

| URL | What you get |
| --- | --- |
| `/?play` | Skip the title, start a run |
| `/?play&node=5` | Straight to the boss (bark + intro) |
| `/?play&dice=d6,virus,amp,mirror,chrono,d20` | A custom starting pool |
| `/?play&artifacts=botnet,quantum` | Artifacts installed, in row order |
| `/?play&abilities=bitshift,exploit` | Abilities owned (Q / W / E to fire) |
| `/?play&threat=nation-state&seed=ABC123&scrap=99&server=3` | Any combination |
| `/?dev` | Enable the in-game Dev Tools menu even in production builds |

**In-game Dev Tools** (always on in `npm run dev`, or pass `?dev` in builds):
press **F1** or **`** (or click the **DEV** button) to open the right-hand
drawer without blocking the table. Nine tabs: **RUN** (breach/trace/market, HP,
scrap, god mode, time scale, jump server/node), **DICE** (live face edits, lock
all, scripted roll presets, add/remove any die), **RIG** (add/remove/reorder
artifacts + editions, abilities + charges), **BOSS** (jump straight to any boss,
force beats/scenes/faces/memory/GHOST), **SHOP** (free market, regenerate,
inject custom offers), **WORLD** (HUD/terminal toggles, cycle 3D machines, cable
pulse, hit/breach VFX, refusal markers), **AUDIO** (moods, boss variants,
intensity, stingers, ambience, SFX), **SAVE** (3 RAM snapshot slots, export/import
JSON, copy sandbox link, clear storage), and **LOG** (live engine-change watcher).
Press **/** inside the drawer to type console commands (`scrap 999`, `hp 1`,
`give quantum prismatic`, `boss lazarus`, `roll straight`, `time 0.25`, `help`).

**Quick dev keys**: **F2** next execute is lethal, **F3** +50 scrap, **F4** jump
to this server's boss, **F8** debug readout.

**Dev pages** (dev server): `/dev/dice.html` every die shape with a face
check, `/dev/bosses.html` every boss's face, terminal beats, stories, replies,
intro/outro scenes and rematch memory, `/dev/audio.html` music moods, SFX,
ambience and voice lines, `/dev/artifacts.html` all 27 artifacts as desk
objects in the rig dock, with every edition, bay count, payout pulse and the
market camera.

**The terminal** runs live on the laptop on your bench; speech appears as
captions over the table. Press **Tab** (or click **TERMINAL**) to open the full
session, scroll with the wheel, and pick replies with **1–3**. **Esc** opens
the pause menu (or skips a boss intro). **O** opens Settings, **U** opens
Updates & Dev Notes, **F** toggles fullscreen.

## Boss voices (ElevenLabs)

Put your key in `.env` (gitignored) as `ELEVENLABS_API_KEY=...`. Casting is
in `tools/voice-cast.json`. Clips render once, at build time, into
`public/voice/`; the game plays them and falls back to synth blips for any
line without a clip. Only new or edited lines are ever sent.

```sh
npm run voices -- --dry-run            # what would render, and its character cost
npm run voices -- --sample             # first intro line per boss (~600 chars)
npm run voices -- --speaker wraith     # one whole character
```

## Voices on your own GPU (free, local)

`tools/voices-local.ts` renders the same lines on this computer with
[Chatterbox](https://github.com/resemble-ai/chatterbox) (MIT). Each speaker is
cloned from the Gemini clip pinned in `tools/local-tts/refs.json`, and the
cast's Gemini style words drive Chatterbox's emotion dial. Every line is
rendered as several takes. Whisper transcribes each take, and the clearest take
that sounds most like the reference is kept. Lines the check still doubts are
flagged.

One-time setup (about 12 GB; picks the PyTorch build for your GPU; tested on an
RX 6800 with AMD's ROCm preview for Windows):

```powershell
powershell -ExecutionPolicy Bypass -File tools\local-tts\setup.ps1
```

```sh
npm run voices:local -- --review --sample 2   # A/B page next to Gemini; game untouched
npm run voices:local -- --speaker wraith      # one character into public/voice/
npm run voices:local                          # every missing line (~2 h on an RX 6800)
npm run voices:local -- --redo-flagged        # re-roll the clips the check flagged
npm run voices:gemini -- --replace-local=flagged   # or send just those to Gemini
npm run voices:local -- --remove              # undo: drop every local clip from the game
```

Gemini clips are never overwritten. Every local clip is listed with its scores
in `tools/local-tts/rendered.json`, so `--replace-local` can hand any of them
to Gemini later.

## Layout

| Folder | What lives there |
| --- | --- |
| `src/engine` | The rules, pure TypeScript, seeded. No DOM, no three.js. |
| `src/content` | Writing: boss characters and their lines. |
| `src/physics` | Throws simulated ahead of time, played back, faces remapped to the engine's result. |
| `src/render` | three.js scene, the pixel pipeline (low-res + outlines), procedural textures. |
| `src/ui` | Pixel font, UI kit, boss barks. |
| `src/audio` | Synthesized SFX. |
| `src/devtools` | In-game dev menu drawer, console parser, and state mutations. |
| `src/app` | The controller: screens, input, execute playback. |

## Branches

| Branch | What it is |
| --- | --- |
| `development` | Where the work happens. |
| `deploy` | What is live. A push here is tested and released to the server; see [deploy/README.md](deploy/README.md). |
| `legacy` | The first version of the game (0.2.x), kept as it was. Shares no files with this one. |
