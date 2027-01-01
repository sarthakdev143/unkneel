# AGENTS.md: working on UNKNEEL

Read this before touching the code. It is the guide for every coding agent (OpenCode, Grok, Antigravity/Gemini, Claude) working on this repo.

## What this is

**UNKNEEL** (formerly BREACHLINE: some storage keys, comments and data-file names still say so) is a browser multiplayer tactical FPS. Modes are TDM and FFA, up to 12 players, with bots.

- **Client:** three.js r187 with a vanilla DOM UI, built by Vite.
- **Server:** an authoritative Node WebSocket server (`ws`).
- **Shared:** a deterministic 60 Hz simulation in `shared/`, run by both the server and the client (for prediction).
- **Accounts:** guests plus Google sign-in, with progression, unlocks and camos. Stored in node:sqlite in `data/`.
- **The owner's goal:** become the #1 browser shooter (think Krunker or Shell Shockers, then beyond), a masterpiece that earns ~$1,000/month (owner directive, 2026-12-20; restated so sessions don't drift). The game must run well on weak laptops; the baseline is an Intel HD 4000.
- **Budget constraint (owner directive, 2026-12-20):** $0 spend. Everything — hosting, tools, models, assets — must be free-tier/open-source. Never propose a paid service, paid asset, or paid API key. Production stays the free Node tunnel host; `fps-server/` (free-tier Workers) gets cheap drift fixes only, no expansion until the Node host ships.

## Map of the repo

| Path | What lives there |
|---|---|
| `shared/` | The sim (`shared/sim/*`), constants, weapons, maps (built by code in `shared/maps/*.js`), protocol, events, progression, types |
| `server/` | Rooms, matches, bots, combat, accounts (`server/accounts/*`), static file serving, rate limits |
| `fps-server/` | Alternative Cloudflare Workers + Durable Objects host (not the production path): one `GameRoom` DO per `?room=` (default `main`) runs `server/` + `shared/` unchanged and serves `../dist` from Static Assets; copies `server/static.js`'s security headers onto HTML and the web manifest only (`src/index.js`, drift-tested); `PVS_CULL = "1"` via `[vars]`; `process.env` in the DO needs the `nodejs_compat_populate_process_env` flag (keep the flag; bump the date only if wrangler rejects it); accounts-less by design (`/api` 404, degraded guests); deploy = `npm run build` then `npm run deploy` in `fps-server/` (`deploy.mjs` passes the built dist entry as `--var CLIENT_BUILD`, so `welcome.client` is sent; a bare `wrangler deploy` sends none) (assets are a deploy-time snapshot, so redeploy after every client ship) |
| `client/src/` | The app shell (`app.js`) and its parts: game (prediction, camera rig, stage), render (engine, post chain, scope lens), entities (soldiers), view (first-person viewmodel), audio, fx, ui (`ui/hud` = in-match HUD, `ui/shell` = menus, lobby and post-match) |
| `client/dev/viewer.html` | The asset and UI viewer. Use `?asset=ui:lobby`, `ui:postmatch` and so on, or the HUD scenes, to see screens without a server |
| `docs/CONTRACT.md` | **The spec, and it is authoritative.** Behaviour, the wire format, events and budgets all live here |
| `docs/SPEC.md`, `docs/MUSIC.md` | Background |
| `tests/` | `node --test`: about 4,000 test call sites across ~380 files, each named for its area |
| `tools/` | Dev server, bot client, load test, screenshot helpers |

## Commands (Windows: PowerShell and Git Bash both work)

```
npm test                  # the full suite (~2 min). Run it once before you call a branch done.
node --test tests/<file>.test.js   # focused tests while you work
npx vite build            # must pass
npm run play              # build + serve on http://localhost:3000 (PORT=xxxx to change)
npm run dev               # Vite dev + server
```

## Compute rules (owner directive, 2026-12-18 — the dev laptop is a 2-core i5; do not cook it)

- **Heavy compute runs on GitHub Actions, not this laptop.** The full suite (`npm test`), the
  coverage ratchet, `npx vite build`, `npm run typecheck`, knip, and the browser legs
  (`tools/*-check.mjs` matrix in `.github/workflows/ci.yml`) are CI jobs on push. Push the branch
  early and often (`git push sarthakdev fix/m15-acceptance-tests`) and read failures with
  `gh run view <id> --log-failed`. Local runs are for ONE focused test file at a time
  (`node --test tests/<file>.test.js`, seconds each) while iterating — never the full suite,
  never a second full build, and never a gang of headless Chromes.
- **Subagent lanes:** NO local browser QA at all (owner directive, 2026-12-18: headless Chrome
  gangs cook the dev laptop). Browser verification runs only as CI legs (`tools/*-check.mjs` in
  the `browser` job matrix, or the dispatch-only `job.yml` on a GitHub runner). A lane that wants
  a browser flow adds or extends that tool + its matrix row and lets the push prove it; if it
  cannot, it reports the gap instead of running Chrome locally. Every lane server still gets its
  own port (never 3000) with a temp `DATA_DIR`, stopped by PID when done.
- **Lane-count discipline (owner directive, 2026-12-18; revised same day to 10):** the main
  session owns a target of **10 active lanes, 0 ghost sessions** (every idle/completed/errored
  child is interrupted as soon as it is harvested — ghosts are quota-lifetime debt under the free
  tier). Count them from the session store (`session_v2` in the OpenCode DB: children of
  this session with `time_busy` set, no `idle_outcome`, and `time_updated` within 10 min),
  never from UI pane counts — ghost panes are interrupted history, not workers. Count over the
  **full window with no row limit** (a `LIMIT 60` count silently drops older still-running lanes
  and undercounts — this is how the count decayed to 2 unnoticed). The 10-minute `time_updated`
  freshness is not a recency filter on rows: busy rows older than that are shutdown/quota
  orphans whose `time_updated` froze at spawn (the projector writes no idle row for them and
  interrupt is a no-op on them) — the counter labels them STALE and excludes them; a live
  lane's `time_updated` keeps advancing. An automation (`Baseline agents check (10)`,
  every 10 minutes) re-counts, clears ghosts and tops back up to 10 in the main session. When a
  lane reports done: review + commit its slice,
  interrupt that session, and **launch a replacement the same turn** so the count holds. Never let
  the army silently decay to zero between user messages; check the count at the start of every
  turn that follows a completion.
- **Worktree lanes (adopted 2026-12-18, owner decision — stay on OpenCode, no T3):** writer lanes
  touching hot shared files (`.github/workflows/ci.yml`, `docs/CONTRACT.md`, `shared/*`) run in
  their own git worktree off the integration tip (`git worktree add ../unkneel-lanes/<name> -b
  lane/<name> HEAD`); main reviews the diff in that worktree, commits there, merges the lane
  branch back the same turn and removes the worktree. Single-file tool lanes stay in the shared
  tree (salvage-first `git diff` briefs still apply). Never migrate a lane mid-flight.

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
8. **Look at your change.** For anything visual, build it and take a screenshot. The repo's `playwright-core` with the system Chrome, run headless with `--use-angle=d3d11 --enable-gpu`, works. Judge the picture yourself before you call it done. A shot waits for the shell to settle (a picture taken the moment a panel appears is a picture of the cross-fade, the screen behind still showing through it) and parks the pointer out of the way. (This is the owner/main session judging visuals; subagent lanes do not run local headless browsers — per the Compute rules above, lanes prove browser flows as CI legs and report any gap instead.)

## Gameplay release gate

- Load `gravitas` for engineering work and `gravitas-highstakes` for production work. Record acceptance criteria and fresh evidence for the exact release candidate.
- Before fixing a player-facing issue, reproduce it via the normal player path. Study relevant public game implementations and shipped references before redesigning a system; record the source and what applies to UNKNEEL.
- Before giving the owner a build or publishing it, personally play the affected flow on the candidate: enter from the normal menu, use normal player inputs, finish the relevant loop, and return to the menu. Check movement, gun feedback, visuals, sound, HUD and mode readability together. For co-op or multiplayer changes, use two independent clients and exercise the player-to-player interactions. A passing test, bot run, menu screenshot or WebSocket handshake alone does not clear this gate.
- Review captures against the intended experience and record the build, mode, hardware, quality setting, and gaps. If a core feature is hard to discover, unreadable, broken, or unverified, keep the candidate out of production.

## Current state (2026-12-17)

- **`main`:** everything below is merged after review (usually 2–4 review rounds) and is live on the owner's PC at :3000 and at **https://unkneel.pages.dev** (also unkneel.sarthak-fathom.workers.dev).
  - Gameplay: movement, stamina, lean, scopes, crosshairs, the knife, per-gun reloads, camos, accounts and progression.
  - Modes: **Classic, Deathmatch, Demolition, Stronghold and Graveyard** (co-op zombies, `server/modes/*`; the wire ids `tdm`, `ffa`, `bomb`, `sitehold`, `zombies`; PROTOCOL 45).
  - Maps: Drydock, Sandhaven, **Railyard** (a dusk freight yard), Cordon, Bluestone, Foundry, Beacon Point, Graveyard (zombies only) and Test Range (Proving Ground, dev-only).
  - **Touch controls and gamepad** (`client/src/input/*`). The last-used device decides pointer lock.
  - **Load speed:**
    - precompressed brotli and gzip siblings at build (`server/precompress.js`);
    - immutable caching for hashed assets;
    - a build-size budget test with two budgets (`tests/build-size.test.js`, 2026-11-22): the first load (what boot loads: the entry, its modulepreloads and stylesheets, everything the entry names, static or `import()`, and their static imports) and the total (every chunk the page can reach). Code only some players need (Training's offline authority and knife lab) goes in a chunk a subsystem `import()`s when it is wanted, never statically; the build modulepreloads only the entry's own `import()`s.
  - **Portals:** the CrazyGames and Poki adapter (`client/src/platform/portal.js`, off unless `?portal=`; checklist in `docs/PORTALS.md`).
  - **Hosting:** `npm run public` (fixed Cloudflare addresses in front of a named tunnel + Workers VPC service to the PC; no rotating quick-tunnel hostname).
    - Pages come through the Worker, and so does the WebSocket: the client connects to its own pages.dev/workers.dev host at `/ws`; pages.dev's `_worker.js` proxies to the workers.dev Worker, which forwards through its VPC binding (`env.GUEST`, pinned to `127.0.0.1:3000` via the named tunnel), overwriting `X-Forwarded-For` with `CF-Connecting-IP`. No `<meta name="unkneel-server">` is injected (that meta is portal-only naming in `client/src/net/endpoint.js`), and no tunnel hostname exists to publish: the named tunnel's address never changes, so a restart owes no redeploy.
    - A watchdog redeploys the path when the public address stops answering while the local server is healthy; the tunnel connector itself is a Windows service (`cloudflared service install`).
    - The server runs with `TRUST_PROXY=1 PROXY_HOPS=2`.
    - **The public server on port 3000 runs from its own worktree, `../unkneel-live`, pinned to `main`**, with `DATA_DIR` pointing at this checkout's `data/`. Never use port 3000 yourself, never kill node processes you did not start (stop yours by PID), and never restart the public server from your branch.
    - **Canonical loop script:** `tools/server-run.cmd` is the repo copy of the live `../unkneel-server-run.cmd` (same loop; rotates `logs\server.log` at loop top, keep 5 × 10 MiB, and builds with `--logLevel warn`) — apply it by stopping the loop, copying it over the sibling file and starting it again, never by editing the running batch file. After a restart, verify with `node tools/welcome-probe.mjs ws://127.0.0.1:3000/ws` (optionally `wss://unkneel.pages.dev/ws`): expect exit 0 `OK`, `graveyard=true` and matching build (`welcome.maps` omits graveyard by design; the flag is the signal).
    - **Deploy checklist (ordered, every ship):**
      1. **Fresh backup first** (`npm run backup`): migrations (migration 7 included) run on the shared DB at startup.
      2. **Clean `../unkneel-live`:** `git -C ../unkneel-live status --porcelain` — copy any dirty tracked file (e.g. `tools/public-link.mjs`) aside first, restore the worktree (`git -C ../unkneel-live restore <file>`), never commit or discard unread.
      3. **Check lanes:** `git worktree list` — lane worktrees (`../unkneel-lanes/*`) are merged back and removed before the ff.
      4. **ff-only to `main`, push, update live:** `main` is checked out in `../unkneel-live`, so updating it from this worktree is refused — merge in the live worktree instead: `git -C ../unkneel-live merge --ff-only fix/m15-acceptance-tests`, then `git push sarthakdev main`. Re-read the branch ref immediately before merging (it moves while lanes run).
      5. **Stop only the confirmed `:3000` PID** (and its parent `../unkneel-server-run.cmd` loop; verify via `Get-CimInstance Win32_Process`); never kill node processes you did not start. Only with the loop stopped, copy `tools/server-run.cmd` over `../unkneel-server-run.cmd`.
      6. **Restart the loop and verify:** new `:3000` PID; log shows `saving to …data`; `http://127.0.0.1:3000/healthz` and `https://unkneel.pages.dev/healthz` both 200; from `../unkneel-live` post-merge, `node tools/welcome-probe.mjs ws://127.0.0.1:3000/ws` (optionally `wss://unkneel.pages.dev/ws`) exits 0 `OK`, `graveyard=true`, matching build (the probe imports `BUILD_ID` from the checkout it runs in, so run it in the live checkout, not this branch; see the canonical loop script bullet above).
    - `fps-server/` (Workers + Durable Objects, repo map) is a separate alternative host and is not wired into this named-tunnel deployment: the live path is still the Node server on the PC.
- **UI direction, chosen by the owner:** **cinematic minimal** (concept 2 in `../unkneel-art/ui-concepts/direction-2/`).
  - Full-bleed AI key-art plates (`client/public/art/*`, `client/public/keyart/*`).
  - Type: the Archivo system (2026-11-20, CONTRACT 10.2): condensed 600 capitals for titles, items and labels, sentences at the normal width, four sizes a screen; only PAUSED stays thin.
  - Small tracked caps labels, hairline rules, an accent chevron for the selected item.
  - No glass panels, no `backdrop-filter`, no filled CTA slabs.
- **Branch `ui-cinematic`:** merged to `main` long ago (the ref is the old pre-merge tip; safe to delete).
- **Branch `fix/m15-acceptance-tests`:** the working branch for the CRITIQUE.md fix waves (Tier 0–7): Graveyard rebuild + Quick Play entry, FK cascades (migration 6) with account deletion/export, shared/ JSDoc at zero `tsc` errors wired into CI (`npm run typecheck`), source-pin tests converted to behavioural tests, the audio manifest scanner, and the `fps-server` Workers/Durable Objects alternative host (not production-wired).
- **Branch `ui-lobby`:** superseded by the cinematic direction. Do not merge it.
- **Owner config, not set yet:**
  - `GOOGLE_CLIENT_ID`; `SESSION_SECRET` (optional: empty generates one into `DATA_DIR/session-secret` with a production warning);
  - `BMC_PAGE_URL` and `BMC_WEBHOOK_SECRET` (the Buy Me a Coffee page + webhook secret; the support link shows only when all three of those plus Google are set);
  - optional `GA_ID` (GA4 `G-…` or GTM `GTM-…`) and `CLARITY_ID`, off unless configured, never loaded inside portal iframes; `DEV_LOGIN` (local test accounts only, needs `NODE_ENV=development`, never on a public server);
  - Cloudflare credentials are in `.env`. Never print or commit them.
- **Line endings:** the repo is LF. Never write files through Python's text mode on Windows, which converts to CRLF and breaks the contract tests. Use Node or your edit tools.

## Backlog, by priority

1. **Ship `fix/m15-acceptance-tests`** (CRITIQUE waves) via the release gate: exact-SHA CI run green (test job + browser legs), browser playtest of affected flows, merge to `main`, deploy per the ordered checklist under Hosting.
   - Key-art provenance settled: `keyart/railyard.webp` is an engine still (1600x900, 77,406 B; commits `c17bb13b` + `245d2cd0`; CONTRACT 8216 pins `keyart/*` as in-engine stills); `art/loadout.webp` is a Flow AI plate (1376x768, 85,198 B; `61421d59`, concept 2). No action unless the owner wants Flow finals for key-art.
   - Owner eyeball still owed: whether the railyard engine still matches the current dressing, and the loadout Flow plate is the intended final.
2. **Submit to the web game portals** (CrazyGames, Poki): `docs/PORTALS.md`.
   - Store covers: generated in Flow (`../unkneel-art/store/`); download the 2K versions.
   - A 15–20 s gameplay preview video (record on the owner's PC; headless capture is too choppy).
   - Portal QA with `?portal=`.
3. **Production hardening** of the self-hosted server: monitoring, rate limits under real load (backups of `data/` landed: `npm run backup`).
4. **More content:** Domination; more maps; weekly challenges and leaderboards (the weekly XP board landed). CRITIQUE.md warns against a fifth mode (sixth, now) or tenth map before Tier 1 finishes.
5. **Bugs and polish:**
   - the Bravo olive webbing tint needs a fabric mask.
