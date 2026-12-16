## 26. Fix order: what to do about all of the above

This section converts §§1–25 into an ordered work list. Order is by
*player harm prevented per hour of work*, not by section number. Each
item names its findings, the smallest correct change, and the evidence
that closes it. Effort: S = hours, M = days, L = weeks. Items marked
**OWNER** need a product decision only the owner can make; everything
else is engineering.

### Phase 0 — stop lying and stop losing players today (days)

| # | Fix | Findings | Effort |
|---|---|---|---|
| 0.1 | **Fix the grenade tooltip or the state machine.** Either change `weapons.js:840` to describe release-to-cook/press-to-throw, or (better) make hold-to-cook/release-to-throw the mechanic with a cancel. Evidence: `weaponSim` test reproducing the tooltip's own instructions without detonation. | §8.1, §19.1 | S |
| 0.2 | **Make the anti-cheat kick actually kick**: store the `Room` instance (not `roomPlayer`), log, `removePlayer`, close with `WS_CLOSE.ABUSE` (4008) + `gateway.strike()`. Evidence: test spawning a flagged player and asserting removal + no 1 s reconnect. | §11.1, §15.1 | S |
| 0.3 | **Bound `cmd.rt` by measured RTT** (`rtt + jitter`, not a flat 300 ms) in `matchPlayers.js:385-388`. Evidence: unit test with a 10 ms-RTT socket sending rt−300 rejected/clamped. | §11.2, §15.2, §20.1 | S |
| 0.4 | **Turn the sim gate on by default**: `BL_REQUIRE_SIM=1` in the `test` script (or delete `simStatus` — see 2.1, but the gate first). Evidence: `npm test` output prints skipped-suite count; required run green. | §2.1, §4.2, §22.2 | S |
| 0.5 | **Un-todo the 6 hitbox-sync tests or fix the desync** (18.5–21.8 cm vs 8 cm, §6.2). If the bound is wrong, change the bound *with the measurement attached*; do not leave failing tests labelled todo. | §6.2, §9.1, §22.3 | M |
| 0.6 | **Make `scope-check`, `ux-audit --strict`, `bench-gpu`, `firstmin-check` exit non-zero on their measured failures.** Each already prints the failure; only the exit code is missing. Evidence: deliberately-break-one-reference run exits 1. | §2.19, §6.1/6.3/6.4 | S |
| 0.7 | **Wire haptime/graveyard visibility decision** — see 1.1. Until decided, add the one-line `ENABLE_GRAVEYARD` note to the Home mode strip so the mode is at least *findable* on enabled servers. | §3.1 | S |
| 0.8 | **Pointer-lock/fullscreen portal check**: `fullscreen.js` `:75-85` must consult `portalOwns(ctx)` like `:70` does. Evidence: portal-qa leg on CrazyGames profile clicks Play without a fullscreen attempt or contradictory toast. | §13.1 | S |

### Phase 1 — the player-visible game (weeks)

| # | Fix | Findings | Effort |
|---|---|---|---|
| 1.1 | **OWNER: Graveyard ships as a first-class Home mode or is cut.** If ships: `HOME_MODES` entry, Quick-Play pool inclusion, player-count scaling (`6+4*wave` → scaled), boss fits doors (§12.1: boss half/height vs 2.6 m heads), crawlspace fixed (§12.2), entombed lights moved (§12.3), props/decals authored to catalogue norms, validity test added. If cut: remove catalogue entry, mode code, and audio module — don't leave a fifth mode reachable only by env var. | §3.1, §3.15, §3.16, §12, §23.1 | L |
| 1.2 | **Windows get a visual language.** Clipped windows (§3.3: eight 3.0 m Drydock gallery panes etc.) get bars/glass/frosting distinct from passable windows; 1.1 m sill windows (§3.4) either raised above crouch height (1.2 m hull) or dressed as firing slits. Cordon's fake facade doors (§3.24) deleted or carved. Evidence: per-map screenshots + a test listing every clipped opening with its dressing type. | §3.3, §3.4, §3.24, §23 | M |
| 1.3 | **Real sites**: Demolition gets 2 authored sites per map (data already supports arrays; `sites: 1` is a catalogue choice, §23), plant/defuse gain the stillness gate their own header promises (§3.7), bomb blast gains LOS (§3.9). Stronghold zones shrink from 50×36 m rectangles to authored areas (§3.5); bots spread per-id (§3.10). | §3.5–3.10 | L |
| 1.4 | **Shadows on low, smaller**: reduced-size shadow map (512²) + tighter box on `low`, or an honest rename of the preset ("No shadows") so the baseline isn't sold as the same game. Blob shadows for characters as the floor fallback (§7.3). Evidence: HD 4000-class capture (owner's PC, GPU) of Drydock low with grounding visible. | §3.20, §7.2, §7.3, §17.3 | M |
| 1.5 | **Preview stage gets spotlights** (or the shader's `BL_LITE` threshold stops keying off `NUM_SPOT_LIGHTS < 4` for preview scenes): loadout weapons regain normal maps/edge wear (§7.1). One-line-ish fix, biggest visual-quality-per-line in the audit. | §7.1 | S |
| 1.6 | **Downed pose = prone hitbox**: align `locomotion.js` rendering with `hitboxes.js` prone model (or vice versa — pick one truth, pin it with the §6.2 tests from 0.5). No walking-while-kneeling slide (§9.1). | §9.1, §9.4 | M |
| 1.7 | **Zombie legs bend; death doesn't clip floor** (§9.2): rotate `SHIN_L/R` in `poseZombie()`, clamp pelvis drop. Box-geometry heads are a longer art item (§26 phase 4). | §9.2 | S |
| 1.8 | **Sensitivity is per-device**: stop multiplying gamepad/touch deltas by mouse sensitivity (§10.1); add the missing gamepad bindings (`loadout`, `tacSprint`, `chat`, `zoom`, §10.2) at non-Home buttons; honour them in HUD prompts (§10.9, §19.4). | §10.1–10.2, §10.9 | M |
| 1.9 | **Touch gets Buy and a skippable killcam** (§10.3, §10.6): in-match button parity + skip on any tap for regular cams. Dead emote wheel (§10.4) either wired or deleted with its CSS (§18.11). | §10.3, §10.4, §10.6 | M |
| 1.10 | **Bot perception honesty**: veteran `hurtError 0` → non-zero with delay (§21.1); recruit spotRange/notice scaled to map sightlines or recruits get a spotRange floor (§21.2). Bots lean/slide deferred (Phase 4), but at minimum crouch-fighting at range already parameterised (`crouch` §21) should occur *in* fights, not only at range. | §21.1–21.3, §3.12–13 | M |
| 1.11 | **Undertaker fits**: boss half 0.51/height 2.61 vs Graveyard 2.6 m door heads (§12.1) — shrink boss or raise heads; nav grid gets per-class hulls (§12.1's shared 0.69 m grid). | §12.1 | S |

### Phase 2 — the deletion pass (the audit's central recommendation)

| # | Fix | Findings | Effort |
|---|---|---|---|
| 2.1 | **Delete `shared/simStatus.js`** and every conditional skip it feeds (~55 files, §4.2); replace with hard failures. The placeholders it probed shipped long ago. | §4.2, §22.2 | M |
| 2.2 | **Delete `knifeOld.js` (353 lines)** and its pin-test justification; the Training-K workflow its header describes no longer exists (§4.8). | §4.8 | S |
| 2.3 | **Merge the two `previewStage.js`** into one shared stage (identical rig/constants documented at §4.6). | §4.6, §24.12 | M |
| 2.4 | **Merge the three fake DOMs** into one test double; delete the inline `mockGame()` reimplementation in `hud-widgets.test.js` in favour of the shared one. | §4.10, §22.1 | L |
| 2.5 | **Collapse CSS strata**: pick the current generation (`gentle`/`v4`-era), delete `v3` layer + superseded `shell/panels/brand` duplicates, remove the 14 `backdrop-filter`s or whitelist each with a per-frame-safety comment (§18.1). Re-run `ux-audit` after. | §4.12, §18.1, §18.6 | L |
| 2.6 | **One clamp/lerp/smoothstep home** (`shared/math.js`), delete 8 redefinitions + the third smoothstep signature (§4.5). Mechanical, grep-verifiable. | §4.5 | M |
| 2.7 | **One load-test tool, one Chrome launcher, one argv dialect** across `tools/` (§4.7); graduate the ~40 `*-check.mjs` snowflakes into the CI matrix legs they already mirror (`ci.yml` browser job) or delete the duplicates. Fix `botclient.mjs` spawnSwap staleness (§4.14) or delete it for the harness that works. | §4.7, §4.14, §25.5 | L |
| 2.8 | **Delete redesign-strata test files** (`uishell-polish-*`, `-v3`, `-v4` pins) as their layers die in 2.5; replace with behaviour tests for the surviving screens. This is the item that makes 2.5 possible. | §4.3, §4.12, §22.6 | L |
| 2.9 | **Root hygiene**: `suite*.log` ×5, `breachline-showcase.png` 1.6 MB, `knife-check/`, stale QA shot dirs (§4.22, §24.13) — gitignore + delete; add a pre-commit size check. | §4.22 | S |
| 2.10 | **Rename the product once**: `breachline` → `unkneel` in package name, `window.__unkneel` (604 refs) → `__unkneel` with a migration alias, `.bl-` CSS prefix. Do it before portal submission makes `__unkneel` permanent (§4.18). | §4.18 | M |

### Phase 3 — make verification able to fail (the suite honesty pass)

| # | Fix | Findings | Effort |
|---|---|---|---|
| 3.1 | **Assert CONTRACT 9.4 budgets measurably**: draw calls/triangles/shadow cost per map per preset, counted in a GPU leg (owner's PC scripted, or CI SwiftShader with *relative* thresholds). `bench-gpu` exits non-zero on breach. | §2.14, §17.4 | L |
| 3.2 | **`ux-audit --strict` must fail on clipped/overlap/tap findings**, not just horizontal/focus/crashed (`ux-audit.mjs:265-270` filter widened). The 42-clipped-Controls finding becomes a gate, then 1.2/Phase-1 work closes it. | §6.4, §18.3 | S |
| 3.3 | **Replace pin-tests with behaviour tests per §22 Appendix B classes**, starting with the 77 `readFileSync` files: each pin either becomes a DOM/actor-level assertion or is deleted with its layer (2.8). Rename-safety is the test: renaming `pauseWarm` must not break the suite. | §4.3, §22.4 | L |
| 3.4 | **Coverage**: add c8 (or node --experimental-test-coverage) and publish per-subsystem coverage in CI; gate `fps-server/` and `server/bots/nav/` (currently zero-coverage, §22.7) at >0 first. | §22.9 | M |
| 3.5 | **Mutation spot-checks on the money/authority paths** (economy purchase, `cmd.rt` clamp, kick path): scripted one-line breaks must fail tests, recorded in the PR. This is AGENTS.md rule 5 with tooling behind it. | §2.6-era, §16.9, §22.10 | M |
| 3.6 | **`npm audit` in CI** (two runtime deps; cheap) + lockfile to `npm ci` already present (`ci.yml:34`) — dependabot for the rest. | §15.14, §25.12 | S |
| 3.7 | **Flake-class tests measure budgets, not machines**: replace wall-clock budgets (materials CPU, longbow 2 ms) with operation counts or seeded deterministic work; keep the five AGENTS.md rule-7 classes but make them pass *loaded*. | §22.7, §17.10 | L |
| 3.8 | **Print what was skipped**: test runner output enumerates skipped suites + reasons, and the required-sim run is the CI default (0.4). A green run must state its own denominator. | §22.2, §22.8 | S |

### Phase 4 — audio, copy and content quality

| # | Fix | Findings | Effort |
|---|---|---|---|
| 4.1 | **One announcer, recorded lines for every objective transition** (plant/defuse/round/site/wave), three takes each; delete the five-speaker patchwork (§14.4, §1.5). | §1.5, §14.4 | M (voice session) |
| 4.2 | **De-duplicate audio formats**: one delivered format per cue (manifest chooses), halving `dist/` audio; re-encode `tinnitus` at sane bitrate (§14.10); music gets the missing fallback format (§14.8). | §14.1, §14.8, §14.10 | M |
| 4.3 | **Record or convincingly synth distinct beds/steps/impacts**; null-test across surfaces (§14.2, §14.3, §14.5). Gate: no two surfaces share a waveform hash. | §14.2, §14.3, §14.5 | L |
| 4.4 | **Currency has one name** (Scrap): fix `panelVending.js` `$` formatting (§19.2), write the vending copy as instructions not jokes (§19.10), surface prices/stats in the buy panel (§10.11) — including for touch/gamepad (device-aware prompts, §19.4). | §13.6, §19.2, §19.4, §19.10 | S |
| 4.5 | **Refresh `index.html` meta/JSON-LD and catalogue blurbs** to the shipped game (§19.3, §19.8): 4+1 modes, 9 maps, touch+gamepad. One afternoon; portal reviewers and search engines read only this. | §13.3, §19.3, §19.8 | S |
| 4.6 | **Hydra gets a recorded-distinct shot + a launcher silhouette/pose** (§8.3, §9.6) or is reskinned honestly as a rifle-variant. Pick one; the current reskin fools nobody. | §8.3, §9.6 | M |
| 4.7 | **Navmesh/cluster-penalty decay** (§12.5): penalties expire per match or per hour; per-map bot-usage report (Cordon alley 4% class, §3.14) becomes a CI artifact so content regressions are visible. | §12.5, §3.14 | M |
| 4.8 | **Character art pass by priority**: zombie shins bend (1.7), heads/hands leave box geometry (§9.2), team palettes un-inverted between soldier paths (§9.5). | §9.2, §9.5 | L |
| 4.9 | **XP curve reshape**: flatten the quadratic tail (e.g. cap `xpToNext` growth at L35+), or add prestige/reset at 100; either must make L100 reachable in ≲200 matches for an active player. Publish the curve in CONTRACT so it can be reviewed without computing (§16.15). | §16.1, §16.15 | S (design) + M (impl.) |

### Phase 5 — hosting and pipeline

| # | Fix | Findings | Effort |
|---|---|---|---|
| 5.1 | **One server implementation**: `fps-server` imports gateway constants/behaviour from `server/` (or is deleted as a demo). Kill the copy-paste constants (§4.11) and the RTT/heartbeat divergence (§11.4) in one move. | §4.11, §11.4, §15.9, §25.1 | L |
| 5.2 | **OWNER: pick the public host honestly.** Tunnel-to-PC (free, residential, one machine's uptime) vs Workers (metered: ~46 min/day/room at 60 Hz, §25.9) vs a cheap VPS. The current setup is two of three at once with neither's guarantees. | §25.9, §17.16 | OWNER |
| 5.3 | **CI on `main`** (or a merge-queue): remove `branches-ignore: [main]`, or gate merge on the branch's green run *of the merged tree*. | §25.4 | S |
| 5.4 | **Precompress only what compresses**: skip already-lossy audio/video/`.gzbin` in `precompressDist` (§25.7), and make the size test measure the *shipped* (precompressed) build. | §25.2, §25.7 | S |
| 5.5 | **Chunk warning limit to a real budget** (e.g. 400 KB) once 5.4 lands; ineffective-dynamic-import warnings (§25.5) become errors in CI. | §25.5, §25.6 | S |
| 5.6 | **Session/input lifecycle hardening**: `visibilitychange` handler clearing latches (§24.2), snapshot queue cap + `settle()` on return (§11.6), settings schema version + migration (§24.6), reconnect grace window (§11.3). | §24.2, §24.6, §11.3, §11.6 | M |
| 5.7 | **HSTS unconditional** on the public host; verify `PAGE_CSP` contains `frame-ancestors` naming the two portals; add the `/.env`, `/data/*` 404 deny-test (§15.5, §15.6, §15.12). | §15.5, §15.6, §15.12 | S |
| 5.8 | **Static-serve the deny list in production** to match the dev server's (`vite.config.js:275-281` already knows how). | §15.12, §25.10 | S |

### What "done" looks like (replacing §5's optimism with gates)

§5.5 in the synthesizer's verdict listed seven AAA-first moves. This
section is that list with teeth: each Phase 0 item is a *gate* (exit
code), each Phase 1 item names its screenshot/test, Phase 2 is planned
deletion (the only phase that makes the others cheaper forever), and
Phases 3–5 stop the regressions returning. The owner's original
complaint — "hide 90% under mercy" — is answered structurally, not
rhetorically: after Phase 0, the suite *can* fail; after Phase 3 it
*fails in CI*; after Phase 2 there is less surface left to hide things
in. Everything in §§1–25 that is not in this table is either covered
by a row above (search the finding numbers) or explicitly deferred in
its section's audit-gaps note.

*Remaining unaudited surface (honest close): §19's full
claim-vs-code verification for all ~2,000 strings (Appendix D is the
extraction; the checks are sampled); §22's hand classification of all
308 test files (Appendix B metrics are heuristic); §20's field-width
table for the binary snapshot; live-device passes (HD 4000 fps curves,
Safari audio, portal certification runs) require hardware this audit
does not have. Those are §26.1's backlog, not §26's omissions.*

---
