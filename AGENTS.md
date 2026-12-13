# AGENTS.md: working on UNKNEEL

Read this before touching the code. It is the guide for every coding agent (OpenCode, Grok, Antigravity/Gemini, Claude) working on this repo.

## What this is

**UNKNEEL** (formerly BREACHLINE: some package names, storage keys and comments still say so) is a browser multiplayer tactical FPS. Modes are Classic, Deathmatch, Demolition and Stronghold, up to 12 players, with bots.

- **Client:** three.js r187 with a vanilla DOM UI, built by Vite.
- **Server:** an authoritative Node WebSocket server (`ws`).
- **Shared:** a deterministic 60 Hz simulation in `shared/`, run by both the server and the client (for prediction).
- **Accounts:** guests plus Google sign-in, with progression, unlocks and camos. Stored in node:sqlite in `data/`.
- **The owner's goal:** become the #1 browser shooter (think Krunker or Shell Shockers, then beyond). The game must run well on weak laptops; the baseline is an Intel HD 4000.

## Map of the repo

| Path | What lives there |
|---|---|
| `shared/` | The sim (`shared/sim/*`), constants, weapons, maps (built by code in `shared/maps/*.js`), protocol, events, progression, types |
| `server/` | Rooms, matches, bots, combat, accounts (`server/accounts/*`), static file serving, rate limits |
| `client/src/` | The app shell (`app.js`) and its parts: game (prediction, camera rig, stage), render (engine, post chain, scope lens), entities (soldiers), view (first-person viewmodel), audio, fx, ui (`ui/hud` = in-match HUD, `ui/shell` = menus, lobby and post-match) |
| `client/dev/viewer.html` | The asset and UI viewer. Use `?asset=ui:lobby`, `ui:postmatch` and so on, or the HUD scenes, to see screens without a server |
| `docs/CONTRACT.md` | **The spec, and it is authoritative.** Behaviour, the wire format, events and budgets all live here |
| `docs/SPEC.md`, `docs/MUSIC.md` | Background |
| `tests/` | `node --test`: 300 files, about 3,300 tests, each file named for its area |
| `tools/` | Dev server, bot client, load test, screenshot helpers |

## Commands (Windows: PowerShell and Git Bash both work)

```
npm test                  # the full suite (~2 min). Run it once before you call a branch done.
node --test tests/<file>.test.js   # focused tests while you work
npx vite build            # must pass
npm run play              # build + serve on http://localhost:3000 (PORT=xxxx to change)
npm run dev               # Vite dev + server
```

Useful URLs on a running build:
- `/?offline=1&map=drydock&dummies=4`: a solo practice match with no server room.
- `/?autoplay=1&botplay=1&map=testrange&bots=5`: an online match against bots, with the local player auto-driven.
- `/?quality=low|medium|high`.
- `/?stage=lobby|podium`: the lobby stage preview, only on the ui-lobby branch.

## Rules (breaking these breaks the game)

1. **CONTRACT.md is the spec.** A change in behaviour updates CONTRACT.md in the same commit. `tests/shared-contract.test.js` pins:
   - section 3: the typedefs, which must equal `shared/types.js`;
   - section 8: the events;
   - section 4.5: the wire tables;
   - section 13.1: the digest;
   - section 10.2: the design tokens.
2. **The shared sim is deterministic.**
   - No `Math.random`, `Date.now` or float order tricks in `shared/sim`.
   - The server and client must agree tick for tick.
   - A wire change bumps `PROTOCOL` in shared/constants.js.
   - `BUILD_ID` hashes the constants and weapons on its own; client and server must ship together.
3. **The server is authoritative.** The client never decides hits, damage, XP or unlocks.
4. **Performance budgets are real.**
   - It must run at low quality on an Intel HD 4000.
   - No shader compiles mid-frame: precompile through `engine.precompile`.
   - Respect the draw-call budgets in CONTRACT 9.x.
   - In the HUD and shell: no per-frame layout thrash, motion via transform and opacity only, and no backdrop-filter on anything updated every frame.
5. **Tests first.**
   - Write the failing test, see it fail, implement, see it pass.
   - Then break the key line, watch the test fail, and restore it (a mutation check).
6. **Git:**
   - Work on your own branch or worktree. Never commit to `main` and never force-push. The owner (or Claude) reviews and merges.
   - Never commit `.env` or anything in `data/`.
   - On Windows, write commit messages to a file and use `git commit -F <file>`; inline quotes break in PowerShell.
7. **Tests that flake when the CPU is loaded** (they must pass when run alone):
   - materials-toolkit (the CPU budget);
   - weaponmodels-models (build time);
   - server-static byte ranges;
   - the slicer environment budget;
   - the sim time-budget tests.
8. **Look at your change.** For anything visual, build it and take a screenshot. The repo's `playwright-core` with the system Chrome, run headless with `--use-angle=d3d11 --enable-gpu`, works. Judge the picture yourself before you call it done. A shot waits for the shell to settle (a picture taken the moment a panel appears is a picture of the cross-fade, the screen behind still showing through it) and parks the pointer out of the way.

## Current state (2026-12-13)

- **`main`:** everything below is merged after review (usually 2–4 review rounds) and is live on the owner's PC at :3000 and at **https://unkneel.pages.dev** (also unkneel.sarthak-fathom.workers.dev).
  - Gameplay: movement, stamina, lean, scopes, crosshairs, the knife, per-gun reloads, camos, accounts and progression.
  - Modes: **Classic, Deathmatch, Demolition and Stronghold** (`server/modes/*`; the wire ids `tdm`, `ffa`, `bomb` and `sitehold`; PROTOCOL 38).
  - Maps: Drydock, Sandhaven, Railyard, Cordon, Bluestone, Foundry, Beacon Point, plus the dev-only Test Range (`shared/maps/index.js`).
  - Liveops that already shipped (do not re-backlog them): daily + weekly challenges, streaks, public leaderboards, hidden Elo/Glicko rating with visible tiers, spectator cameras.
  - **Touch controls and gamepad** (`client/src/input/*`). The last-used device decides pointer lock.
  - **Load speed:**
    - precompressed brotli and gzip siblings at build (`server/precompress.js`);
    - immutable caching for hashed assets;
    - a build-size budget test with two budgets (`tests/build-size.test.js`, 2026-11-22): the first load (what boot loads: the entry, its modulepreloads and stylesheets, everything the entry names, static or `import()`, and their static imports) and the total (every chunk the page can reach). Code only some players need (Training's offline authority and knife lab) goes in a chunk a subsystem `import()`s when it is wanted, never statically; the build modulepreloads only the entry's own `import()`s.
  - **Portals:** the CrazyGames and Poki adapter (`client/src/platform/portal.js`, off unless `?portal=`; checklist in `docs/PORTALS.md`).
  - **Hosting:** `npm run public` (a Cloudflare Worker at a fixed address, plus a quick tunnel to the PC).
    - Pages come through the Worker, and so does the WebSocket: the client connects to its own pages.dev/workers.dev host at `/ws` and the Worker proxies the upgrade to the tunnel, overwriting `X-Forwarded-For` with `CF-Connecting-IP`. No `<meta name="unkneel-server">` is injected (that meta is portal-only naming in `client/src/net/endpoint.js`), so the tunnel hostname is never published; it rotates when the link loop restarts.
    - A watchdog restarts a tunnel that stops answering.
    - The server runs with `TRUST_PROXY=1 PROXY_HOPS=2` (which also binds the origin to loopback: a trusted proxy means the tunnel is the only caller). Its `.env` is loaded from the working folder, else beside `DATA_DIR` — the live loop's `DATA_DIR` is the codebase checkout's `data/`, and that is where the live `.env` must live.
    - Two remotes exist for this one repo: `sarthakdev` (current, == local `main`) and `origin` (`sarthakdev143-lite`, ~226 commits stale at the 2026-12-13 audit). Until the owner prunes one, treat `sarthakdev` as the backup of record and never push `main` to `origin` expecting it to be current.
    - **The public server on port 3000 runs from its own worktree, `../unkneel-live`, pinned to `main`**, with `DATA_DIR` pointing at this checkout's `data/`. Never use port 3000 yourself, never kill node processes you did not start (stop yours by PID), and never restart the public server from your branch.
- **UI direction, chosen by the owner:** **cinematic minimal** (concept 2 in `../unkneel-art/ui-concepts/direction-2/`).
  - Full-bleed AI key-art plates (`client/public/art/*`, `client/public/keyart/*`).
  - Type: the Archivo system (2026-11-20, CONTRACT 10.2): condensed 600 capitals for titles, items and labels, sentences at the normal width, four sizes a screen; only PAUSED stays thin.
  - Small tracked caps labels, hairline rules, an accent chevron for the selected item.
  - No glass panels, no `backdrop-filter`, no filled CTA slabs.
- **Branch `ui-cinematic`: merged.** Every screen rebuilt in that direction (home, loading, settings, controls, profile, loadout, the dialogs, lobby, post-match and HUD) is on `main` (verified ancestor of main at the 2026-12-13 audit: 950 behind, 0 ahead — do not re-ship it; audit what is live instead). The old :3100 preview note is history.
- **Branch `ui-lobby`:** superseded by the cinematic direction. Do not merge it.
- **Owner config, not set yet:**
  - `GOOGLE_CLIENT_ID` and `SESSION_SECRET`;
  - the Buy Me a Coffee URL and `BMC_WEBHOOK_SECRET`;
  - Cloudflare credentials are in `.env`. Never print or commit them.
- **Line endings:** the repo is LF. Never write files through Python's text mode on Windows, which converts to CRLF and breaks the contract tests. Use Node or your edit tools.

## Backlog, by priority

(Resquenced 2026-12-13 after the CTO audit. `ui-cinematic` shipped; weekly challenges and
leaderboards shipped; Domination was cut — Stronghold already owns point-hold.)

1. **Production hardening, continued:** scheduled daily `npm run backup` including
   `session-secret` (never run by schedule before the audit — the DB's rows lived only in its
   WAL), a proven restore drill, and moving live hosting off the owner's PC when budget allows
   (free VPS-tier or not at all: the tunnel stays a dev convenience).
2. **Submit to CrazyGames first** (`docs/PORTALS.md`): relative-path portal build, store covers
   (`../unkneel-art/store/`), a 15–20 s gameplay preview video, portal QA with `?portal=`.
   Poki only after written answers on chat/Google/external-backend policy — its variant needs
   chat and Google sign-in off.
3. **Retention instrumentation:** time-to-first-kill and first→second match conversion in the
   funnel; tune the first three matches from data. Weapon balance (Mantis vs Vesper in
   Demolition, Cinder vs Hammer, the flat 0.25–0.33 s auto TTK band) only with telemetry or a
   playtest — not blind.
4. **Release discipline:** one canonical remote (`sarthakdev` today), prune the 157-worktree /
   474-branch sprawl (merged + clean only; archive the rest cold), CI gates `main`.
5. **Bugs and polish:**
   - the Bravo olive webbing tint needs a fabric mask.

Explicitly not backlog: Domination, new maps/weapons (until the 7-map rotation has telemetry),
battle pass, ranked below the human-density gate (median ≥4 humans per Quick Play match).
