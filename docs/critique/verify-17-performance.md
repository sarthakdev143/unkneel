## Verification of §17 (performance)

*Adversarial check of CRITIQUE.md §17 (`docs/critique/17-performance.md`),
branch `fix/m15-acceptance-tests`, 2026-12-16. Method: census of shipped `dist/`
(reproduced byte-identically by a fresh `npx vite build` to a temp outDir),
reads of `tests/build-size.test.js`, `tests/server-perf.test.js`,
`tests/environment-budget.test.js`, `server/precompress.js`,
`client/src/audio/samples.js`, `tools/bench-gpu.mjs`,
`tools/firstmin-check.mjs`, plus one isolated `server-perf` rerun (5.0 s wall,
exit 0). §6 numbers are treated as claims — the tick and build figures do not
survive re-measurement. Verdict: §17's census arithmetic is exact, but three of
its four structural mechanisms are wrong, and its headline numbers (52 MB first
load, 69 ms bot tick) describe measurements no client or server actually makes.*

### Verified as stated (exact matches)

- Dist census: **1,444 files, 52,090,106 B**; largest `art/flyover/railyard.mp4`
8,014,420 B, `drydock.mp4` 7,741,889 B (15,756,309 B together).
- three chunk `three-*.js` **657,759 B** (fresh build identical). Total dist JS:
87 files / 2,956,045 B. Dist CSS: 19 chunks / 349,185 B.
- Per-map examples exact: `world-sandhaven-mesh-*.gzbin` **938,412 B**,
`cordon-color0-*.webp` **670,884 B**. (Whole sets: `.gzbin` 10,662,852 B,
`.webp` 8,373,156 B — all maps/presets, one map's share far less.)
- Music: 6 `.ogg`, largest `final.ogg` **473,695 B**, total 1,923,936 B.
`sampleFiles.js` is 46,147 B on disk.
- Shadows off on low: `renderer.shadowMap.enabled = presetName !== 'low'` at
`client/src/render/index.js:366` — exact (see M8 qualification).
- Four `[INEFFECTIVE_DYNAMIC_IMPORT]` warnings reproduced verbatim: `frag.js`
(static via `flash.js`/`smoke.js`), `mooring_bollard.js` (via `ammo_crate.js`),
`fence_chainlink.js` (via `hesco.js`), `hesco.js` (via `hesco_row.js`).
- `--test-concurrency=2` hardcoded in `package.json` test script (§17.10 ok).
`bench-gpu.mjs` has no non-zero exit path; failures `continue` (:428-430).
- `server-perf` computes p99/max, asserts only median < 2 ms / mean < 4 ms
(`tests/server-perf.test.js:99,115-116`).
- Scale context §17 omits: `client/src` 520 `.js` / 117,365 lines, `shared/` 55
/ 21,752, `server/` 86 / 21,007; `tests/` 308 files / ~100,105 lines.

### Corrections to §17

**C1 (§17.1/§17.8 — headline wrong). "First load is 52 MB" confuses deploy
census with a client download.** The census holds every map at every preset ray
count, both flyovers, both audio formats, and 86 precompress siblings nobody
downloads with their originals. `tests/build-size.test.js` budgets: first-load
JS+CSS gzip 783,007 B +10% (cap 861,307 B, :89,219-225); total reachable JS+CSS
966,526 B +10% (:90); one map mesh+light (one preset) 1,375,000 B, per map 2.6
MB, all world 10.9 MB (:101-103,611-648); kit+photo first match 1.0 MB low / 3.2
MB high (:656-689); each flyover ≤8 MiB (:412-419), lazy, one map (:438-451);
fonts ≤240,000 B. A realistic first match is ~≤861 KB gz JS+CSS + ≤1.375 MB
world + ~1 MB kit/photo (low) + soldier preload (M1) + 90 KB font + critical
audio subset (M5): order 5-7 MB, plus an optional one-map flyover. §17.1 rightly
calls the JS/CSS closure a proxy, not a cold-load measurement; as player cost it
overstates ~10×.

**C2 (§17.1/§17.7, from §14.1) Audio census wrong.** Measured in
`client/public/audio/` and `dist/audio/`: **517 cues × 2 = 1,034 files,
7,274,304 B** (`.mp3` 4,238,708 + `.webm` 3,035,596), +1 `LICENSES.md` = 1,035
files / 7,373,748 B. Claimed 1,040 / 8,796,240 B overstates by 6 files, ~1.52
MB. Duplication finding survives (~3.0-4.2 MB of the unfetched format); numbers
don't.

**C3 (§17.7) "Decode load is doubled" is false.** `pickFormat`
(`samples.js:110-117,181-182`) picks one format per browser (other is failure
fallback only); `decodeAudioData` decodes off the main thread (`samples.js:3`)
at concurrency 3 (:28), with loadout guns and match foley promoted critical
during match load (`matchFoleyIds`, :77-94); synth plays until recordings land.
The "first-shot = decode + graph + shader compile = the 933 ms gap" mechanism is
asserted, partly mitigated by design. Real residual: fetch volume on slow links
(M5).

**C4 (§17.2) The 69 ms tick causation is impossible; §6 magnitude is a load
artifact.** (a) `server-perf`'s "11 bots" are `busyBots()`
(`server-perf.test.js:17-44`), a stub re-aiming every 300-1,200 ms — "without
any bot AI cost" (:17). The §6.6 spike cannot be bot pathfinding or nav
penalties. (b) Planning *is* per-tick budgeted: `PLAN_UNITS_PER_TICK=480`,
`PER_CALL=160` (`server/bots/nav/cache.js:21-22`), enforced in `pumpNav`
(:95-112) "so the cost of planning does not grow with the number of bots"
(:17-19); nav builds slice at 0.7 ms (:11). Stuck penalties (§12.5) lengthen
routes-to-a-plan, not per-tick CPU past the cap. (c) Isolated rerun here: 1
human+11 stub-bots p99 **3.238 ms**, max **24.42 ms**, mean 0.390; 12 humans p99
**4.285 ms**, max **29.89 ms** — vs §6's 10.027/69.32 under the parallel suite
(AGENTS rule 7 flake class). Tail still breaches CONTRACT 6.3 (`Match.step ≤2
ms`, `docs/CONTRACT.md:3635`) and is still unasserted — that core stands.
"3-minute test" is wrong: 2×30 s simulated, 5.0 s wall alone.

**C5 (§17.4) "Draw-call/triangle budgets asserted nowhere" is false as stated.**
`tests/environment-budget.test.js:17-19,31-48` asserts per map: ≤450,000 budget
triangles, ≤60 static-world draws, ≤110 dressing draws (CONTRACT 9.7 split),
plus over-budget reporting (:50-64). Sub-budgets: weapons ≤14,000 tris/≤10
meshes LOD0 (`weaponmodels-models.test.js:146-149`), viewmodel ≤12 calls
(`viewmodel-rig.test.js:200,598`), fx ≤8 particle + ≤2 decal
(`fx-events.test.js:144-145`). Defensible claim (§2.6): CONTRACT 9.4 *runtime*
totals (high: ≤250 calls, ≤700k tris; shadow ≤150/≤350k; post ≤4 ms,
`docs/CONTRACT.md:6574-6580`) have no runtime assertion —
`engine-render.test.js:500` pins `getStats()` keys only, `bench-gpu` exits 0.
Caveat opposite direction: the static assertion is conditional — skipped on
`simStatus().world=false` (:16), slice twin self-skips/best-of-5 (§6.5: 28.4
ms). Correct form: "static budgets asserted (conditionally); runtime totals
advisory."

**C6 (§17.5) CSS count/mechanism overstated.** 17,286 = `split('\n').length`
summed — one phantom trailing line per file (+45 exactly). True: **17,241**
newline-terminated lines / 45 files (gentle 1,389 not 1,390; loadout 1,388;
shell 776). Delivery: 19 bundled chunks / 349,185 B; `dist/index.html` links
only shared+main CSS (4,419 B raw); rest ride JS chunks, several lazily.
`backdrop-filter`: real blur decls are `buy.css:6` (in-match buy dialog over a
*moving* scene — genuinely per-frame backdrop cost, the one real rule-4 case)
and `progress.css:186-187,359-360` (shell panels, static art). Other
`client/src/ui` matches are `none` resets/comments; none in `hud/`. "14 times,
some per-frame" counts comments as cost and misses the buy-dialog case. HUD
layout discipline is also partly write-count-tested (§2.16).

**C7 (§17.8) 31 MB arithmetic incoherent.** Own components (8.77→7.27 corrected,
C2 + music 1.9 + mp4s 15.7 = ~25.9 MB) plus "per-map blobs" (`.gzbin` alone
10.66 MB) exceed 31 MB before counting. By its own census: non-JS/non-CSS =
52,090,106 − 2,956,045 − 349,185 = **48,784,876 B** incl. 2,454,202 B
`.br`/`.gz` siblings (excl. siblings census = 49,635,904 B). §17.8 understates
its census ~18 MB while §17.1 overstates player cost ~10× (C1) — opposite
errors, same section.

**C8 (§17.8/§6) Precompress: cost real (measured), scope wrong, §6's 8.33 s
excludes it.** Not "everything": `COMPRESSIBLE_EXTENSIONS`
(`server/static.js:98`) =
js/mjs/css/json/map/svg/txt/xml/wasm/bin(+html/webmanifest skipped), ≥8 KiB
(`precompress.js:16,39`), ≤16 MiB, gzip-magic `.gzbin` skipped (:42);
audio/video never. Fresh build here: **[precompress] 43 files** → 86 siblings /
2,454,202 B (+4.9% census); `closeBundle` callback **25.6 s** sequential sync
brotli-11+gzip-9 (`precompress.js:43-47`, blocks loop) vs 11.6 s bundling; wall
58.7 s to temp outDir (incl. npx/first-prepare). §6's 8.33 s is the inner bundle
figure, callbacks excluded. §17 misses magnitude (~2-7× bundling) and that the
suite already quarantines it: `build-size.test.js:11-12,44` disables precompress
because brotli-11 "blows the CPU budgets" in parallel runs. `npm run
build`/`play` pay it in full.

**C9 (§17.12/§6.8) three.js gzip/ratio don't check out.** gzip-9 = **186,042 B**
(identical to `.gz` sibling; brotli 157,314 B). "187.64 KB" matches neither KiB
(181.7) nor KB (186.0). "2.4× the entire game-code delta" is undefined: three is
657,759 of 2,956,045 JS bytes (22%); rest = 2,298,286 B. "Quarter-megabyte of
library" contradicts §17's own 657,759 B. No-bundle-audit may hold; arithmetic
doesn't.

**C10 (§17.9) Suite-cost attribution wrong.** `npm test` = `node --test
tests/*.test.js` only (`package.json`); §6's browser tools (ux-audit 4m7s etc.)
are separate commands, contribute 0 to 12m28s. In-suite drivers §17 never names:
`build-size`'s full vite build in `before()` (:61-67; ~1 min cold world-asset
cache, :65-66), `environment-budget` building every map, weapon/character
builds. "3,601 `test()` calls" unverified here (§6 executed 3,575); "~20 min in
CI" unmeasured. Concurrency-2-as-policy (§17.10) is the sound half.

**C11 (§17.6) Gap mechanism misread; real sources nameable.** `firstmin` gaps
are screencast frame intervals (`tools/firstmin-check.mjs:239-255`), frames
JPEG-captured and written per frame (:258) under headless software rendering.
No-frame-presented ≠ main-thread-frozen; waiting on network/fonts/imports gives
the same signature. Extrapolating to "HD 4000 … 'crashed'" measures hardware it
cannot see. Unnamed code mechanisms: boot awaits fonts (3 s race) + two
stylesheet globs before `app.boot()` (`client/src/main.js:27-34,46-54`), then
`import()`s subsystems; match-load world build yields in ≤12 ms slices
(`environment-budget.test.js:97-124`) — prime blockers are sky irradiance
readback (5× sync `readRenderTargetPixels` ×2 per `apply()`,
`render/sky.js:172,321,325`; §7.8, uncross-referenced) and gzbin decode +
precompile churn. Gate verdict correct: timings "stay reported only"
(:20,272-275). `keyArt.width: 0` is a loading-state fact, not a perf finding.

**C12 Cross-references rot.** As printed in CRITIQUE.md: build-size is §2.19 not
§2.12 (server-perf p99); 9.4 budgets §2.6 not §2.14 (best-of-N); server-perf
thresholds §2.12 not §2.15 (timeouts); firstmin strictness §2.9 not §2.19. Four
dangling citations. (§7.2/7.3, §6.6-6.8 resolve correctly.)

### Missed findings (major, not in §17)

**M1. Boot soldier preload = real first-load cost §17 never mentions.**
`index.html` inline script preloads `soldier.bin` (504,280 B) + LOD0
colour/normal/ORM (449,609+249,274+11,067 B) = **1,214,230 B raw every boot**
(unless `saveData`/`classicsoldier`), pinned URL-exact minus LOD1 in
`build-size.test.js:543-554`, outside all JS/CSS budgets. LOD1 (+205,952 B) is
on-demand.

**M2. Real bot CPU unmeasured — the true gap behind §17.2's wrong evidence.**
`think()` runs per tick per bot (`brain.js:274,306`): senses/`update` every
tick, focus LOS every tick, others staggered (`senses.js:221`), retarget ≤160 ms
(`brain.js:309-312`). Planner slices are capped (C4); senses/fight/roam have no
budget and no 12-real-brain p99 test (`bots-brain` asserts means, §2.14 — tails
amortized away).

**M3. Sky readback as load-seam blocker** (C11) — §7.8's 10 sync flushes per
`apply()`, never connected to §17.6's gaps.

**M4. Flyover-decoder vs Home world-build contention already known in code.**
`livingPlate.js:36-41`: starting a flyover during Home's world build "made
Home's longest frames" → `FLYOVER_HOLD_MAX_MS` gate. §17 counts mp4 bytes only,
omitting mitigations (one map/visit, still-first, pause under panels/hidden tab,
≤8 MiB budget-tested) that falsify "video backdrop before the first match."

**M5. Match-load audio fetch volume unbudgeted.** Critical ids (loadout
`shot:`s, handling/foley, map footsteps) fetch during match load with 8 s / 30
s-critical patience (`samples.js:28-40,77-94`): on slow links this is
loading-screen wall-clock with no byte budget (build-size asserts only that
index.html names no audio, :405-410). Mitigated by concurrency-3 + synth
fallback — §17.7's doubled-decode claim (C3) misses this instead.

**M6. Per-frame allocations: hunted in named hot paths, none found.** Convention
is module scratch reuse (`_v/_q/_m` in `entities/remotePlayers.js:22`,
`view/weaponRig.js:13-14`, `fx/shells.js:64-68`, `render/index.js:261-262`);
`.clone()` is build/init-time (`weaponRig.js:104,234`, `arms.js:59`). Fresh
vectors only in dev `_dev.inspect` (`view/index.js:1212-1213`) and a console
command (`render/commands.js:75`). Checked negative, not a heap profile.
Unmeasured per-frame CPU §17 also misses: HUD canvas repaint (write-count-tested
§2.16, never pixel-costed) and the scope lens's second world pass (`lensCalls`
in `getStats()`) doubling world draw cost while scoped — the concrete form of
§17.3's vague "shimmer."

**M7. Second-simulator + snapshot costs absent.** Client re-runs shared sim for
prediction (+replay) — bounded only by loosened sim-bench assertions (§2.11).
Snapshots 30 Hz × humans (`SNAPSHOT_EVERY=2`); bytes/s diagnostic printed, never
asserted (isolated: 14,625 B/s/client). Receive queue unbounded while rAF paused
(§11.6) → return-frame backlog spike. All are §17.6-relevant mechanisms, none
mentioned.

**M8. §17.3 needs one qualification.** Line exact, low=off real; but code
documents baked-light contact shading as the low-preset intent (:364-365) and
`auto` can promote off low — "the HD 4000 player gets no shadows" is
preset-true, device-conditional. Floating characters/no blob fallback (§7.3)
stands; "budget met by deleting the feature" is rhetoric over a documented
trade.

### §6 numbers, sanity-checked

Tick p99/max: isolated p99 3.238/4.285 ms, max 24.42/29.89 ms (C4) — §6
magnitudes are suite-loaded observations, not isolated cost; direction (tail >2
ms, unasserted) holds. Build: 11.6 s bundling + 25.6 s precompress callback,
58.7 s wall here vs claimed 8.33 s (C8); warnings/chunk confirmed, gzip 186,042
B (C9). Gaps 1,029/933 ms: not re-measured; C11 caveats apply regardless. Suite
12m28s: not re-run (out of scope); attribution corrected (C10). The 52,090,106 B
census §17 builds on: exact, reproduced twice.

*Gaps (honest): no GPU profiling possible here — headless software rendering is
correctness-only (AGENTS.md rule 8), so no frame-cost, draw-call, post-ms, or HD
4000 claim is made or refuted; §17's "runtime GPU budgets unmeasured by the
project" stands untested by me. Firstmin gaps and the 12m28s suite were not
re-executed; isolated server-perf numbers are this machine under unknown
background load — they refute §6 magnitudes as isolated-cost claims, not as
suite-loaded observations. Allocation hunt was grep+read of named paths, not a
heap profile; HUD-canvas and prediction-replay costs flagged unmeasured, not
measured. §22-25 citations inside §17 not independently re-verified.*
