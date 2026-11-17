# AGENTS.md: working on UNKNEEL

Read this before touching the code. It is the guide for every coding agent (OpenCode, Grok, Antigravity/Gemini, Claude) working on this repo.

## What this is

**UNKNEEL** (formerly BREACHLINE: some package names, storage keys and comments still say so) is a browser multiplayer tactical FPS. Modes are TDM and FFA, up to 12 players, with bots.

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
| `tests/` | `node --test`: about 1,300 tests, each file named for its area |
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
8. **Look at your change.** For anything visual, build it and take a screenshot. The repo's `playwright-core` with the system Chrome, run headless with `--use-angle=d3d11 --enable-gpu`, works. Judge the picture yourself before you call it done.

## Current state (2026-11-18)

- **`main`:** all gameplay batches are merged:
  - movement, stamina, lean, scopes and crosshairs;
  - knife, per-gun reloads, camos;
  - accounts and progression;
  - the HUD and shell from the earlier passes.
  - It is live on the owner's PC at :3000.
- **Branch `ui-lobby`:** NOT merged, on purpose.
  - What it holds: an in-world lobby and post-match stage (`client/src/game/stage.js`), rewritten lobby and post-match screens, and a redesigned HUD. It is reviewed and passes its tests.
  - Why not: the owner rejected the look. The bar is a big-studio or AAA feel, and in-engine close-ups of the one soldier model read as cheap.
  - Do not merge it without the owner's explicit yes.
- **Owner config, not set yet:**
  - `GOOGLE_CLIENT_ID` and `SESSION_SECRET`;
  - the Buy Me a Coffee URL and `BMC_WEBHOOK_SECRET`;
  - an ad network.
  - Cloudflare credentials are in `.env`. Never print or commit them.

## Backlog, by priority

1. **Launch for free:** host publicly (Cloudflare Tunnel from the owner's PC, a stable link) and harden for production.
2. **Web game portals (CrazyGames, Poki):** an SDK adapter (ad breaks, gameplay start and stop, loading progress, invite links), off unless `?portal=` is set. Plus a submission checklist and the store art.
3. **More content for retention:** new modes (Gun Game, Kill Confirmed, Domination) and more maps.
4. **Mobile and touch controls, and gamepad support:** portals get a lot of mobile traffic.
5. **Bugs:**
   - a death-fall knee flips in one frame after the blend (leg IK in `client/src/models/character/death.js`);
   - the Bravo olive webbing tint needs a fabric mask;
   - a corpse can lie near the podium;
   - the stage focus and light fade bleeds into the preround (ui-lobby branch);
   - a camo costs about +2 ms on low.
6. **The UI and art direction:** the owner wants a AAA feel across every screen. Key art prompts for Google Flow and Imagen are in `../unkneel-art/ART-PROMPTS.md`.
