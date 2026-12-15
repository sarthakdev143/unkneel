## Verification of §22 (tests)

Scope: `CRITIQUE.md` §22 (lines 2562–2715) and Appendix B (lines 4375–4690)
against `docs/critique/22-tests-census.md`, read alongside `AGENTS.md`
(rule 5: tests-first + mutation check; rule 7: five named flake classes).
One test file was executed (`tests/characters-hitbox-sync.test.js`); the full
suite was not run. Every other number below is a recount over `tests/` by
the stated method, or a hand read of the named file.

Verdict key: **CONFIRMED** = reproduces as claimed; **METHOD-ARTIFACT** =
the number is exact under the census's own (unstated) counting rule but
measures something else; **WRONG** = does not reproduce under any
defensible method I tried.

### 1. Recount

The census's unstated methods were reverse-engineered first, because all
four headline numbers reproduce *exactly* under a specific set of rules —
which is also the problem. Appendix B's per-file rows match, file for
file (308/308), these formulas:

- lines = `content.split('\n').length`
- test() = `/\btest\(/g`
- readFileSync = the substring `readFileSync`, anywhere
- skip markers = `/\.skip|\bskip\s*:|\btodo\b/g`

| claim (§22) | exact reproduction | corrected meaning |
|---|---|---|
| 308 files | 308 `.js` files under `tests/` recursive | 306 `tests/*.test.js` (the `npm test` glob, package.json:17) + 2 support helpers (`support/v3dom.js`, `support/cssCascade.js`) that contain zero tests but are classified "B" in Appendix B. The 2 golden JSON files in `support/` are excluded from the 308. |
| 100,411 lines | sum of `split('\n').length` = 100,411 exactly | Conventional counts differ: 100,103 newline characters (`wc -l` method), 100,105 logical lines (2 files lack a trailing newline). The split method invents one phantom empty line per file (+308). §22's other line counts (types.js 1,608; CONTRACT.md 10,020; fake DOMs 474/260/489) use the newline method, so the document mixes both. |
| 3,601 `test()` calls | `/\btest\(/g` = 3,601 exactly | **Method-artifact.** `\btest\(` counts every RegExp `.test(` call (223 occurrences in 75 files), because `.` is a word boundary. True bare call sites `/(?<![\w$.])test\(/` = 3,378, of which 1 is a comment (`server-hardening.test.js:50`, backtick-quoted `` `test(msg)` ``) → **3,377 real call sites**. Examples: `build-size.test.js` is "60 tests" in Appendix B but has 26 bare `test(` calls and ~34 regex `.test(` calls; `hud-widgets` 131 vs 124 bare. And call sites ≠ runtime tests anyway: loops expand them (hitbox-sync: 8 call sites → 72 registered tests, executed §3 below). The honest statement is "3,377 static call sites; runtime count not measured this audit". |
| 234 `readFileSync` calls, 77 files | substring count 234 in 77 files, exact | **Method-artifact (overcount).** Decomposition: 156 actual calls `readFileSync(` in 76 files + 78 import mentions (73 static import lines, 4 dynamic `await import('node:fs')` destructures, 1 aliased import in `uishell-arsenal-model.test.js:256` — the one file with a mention but zero `readFileSync(` calls; it calls the alias `read(`). So "234 calls" is really 156 calls. Conversely the substring misses the async form: `readFile(` from `node:fs/promises` occurs 56 times in 5 files and is invisible to the census (see `uishell-review-css`, §2). |
| 77 files / 219 skip-or-todo markers | `/\.skip\|\bskip\s*:\|\btodo\b/` = 219 in 77 files, all 308 rows match | Decomposition: `skip:` 190 + `todo` word 12 + `.skip` 17. Semantically wrong in both directions (below). |

The skip-marker formula deserves its own paragraph, because §22 finding 2
("a quarter of the suite's files contain tests that may not run") rests on
it. What the 219 actually contains:

- `.skip` ×17: only 5 are real node:test skips (`t.skip(...)` in
  `environment-budget.test.js` ×2 and `environment-toolkit.test.js` ×3).
  The other 12 are false positives on method/property names that merely
  start with "skip": `g.skipAll()`/`onb.skipTips()` in `hud-guide` (×3),
  the fake clock's `w.skip(ms)` advance method in `server-match-flow` (×6),
  `a.skips` in `hud-killcam`, `timer.read().skipped` in `render-gputimer`,
  and `onb.skipRequested()` in `uishell-onboarding`. There is no
  `test.skip`, `describe.skip` or `it.skip` anywhere in `tests/`
  (count 0).
- `skip:` ×190: mostly genuine `{skip: ...}` test options, but includes
  non-test uses — a game-API option `skip: ['reload']` passed to
  `createGuide` (`hud-guide.test.js:200`) and a comment
  `// A skip: the replay ends…` (`hud-killcam.test.js:200`) — and, more
  importantly, one-line `opts` *definitions* that each gate dozens of
  tests (see below).
- `todo` (word) ×12: all in one file, `characters-hitbox-sync.test.js`
  (destructuring, options shorthand, comments). One call site, six
  runtime todo tests (§3).

And what the formula misses entirely:

- `{skip}` shorthand (a variable defined from `simStatus()` and passed
  as the test-options object): **238 occurrences in 21 files**. In
  `sim-movement` (51 of 53 call sites), `sim-weapons` (35/35),
  `sim-world` (17/17) and `viewmodel-rig` (35/36) *every* test is gated
  this way, yet Appendix B records skip=0 and class B for all of them.
- `, opts,` passes (the CSS-stub gate): ~370 occurrences in 29 files.
  E.g. `uishell-settings-v3-panels` passes `opts` to all 30 tests and
  `hud-widgets` to ~110 of 124, but the marker count sees only the single
  `skip:` inside the shared `opts` definition (skip=1, class B).
- 93 files use at least one of `{skip}`, `, opts,` or `t.skip(` —
  versus the census's 77 "files with markers". The two sets overlap
  only partly; neither is a subset of the other.

Corrected finding-2 statement: skip-*gating* is more widespread than
219 markers suggest (shorthand and opts-passes are invisible to the
formula), while the marker total itself is inflated by ~12 false `.skip`
hits and by counting variable mentions in the hitbox file. §22's
qualitative worry (conditionally-running tests, silent by default) is
directionally right; its arithmetic is not evidence for it.

### 2. Hand classification of a sample

Method: the 15 largest files (§22's god-file table plus `sim-world`,
the 15th) and 10 small files chosen deterministically (every 4th file
from the smallest 40 by newline count, starting at index 1:
sim-throw-preview, server-anticheat, uishell-preset-state, bots-roles,
uishell-review-css, prop-hold, server-priority, render-thermal,
server-pvs, bots-match). For the large files I read the header/harness
and every test title, then spot-read assertion bodies (start, middle,
end, and every `readFileSync` site); for the small files I read all of
them. Primary class = plurality of test blocks by assertion type;
`X/Y` = primary X with a substantial Y minority (pins ≥~10% of blocks,
or ≥15% gated). Appendix labels are B/P/S-P only — the appendix
*never emits T or a bare S for any of the 308 files* (B 219, P 70,
S/P 19), although §22's key defines both.

| file | Appendix B | mine | evidence |
|---|---|---|---|
| hud-widgets (3604 NL) | P | **B/S** | Real `createHud()` driven frame-by-frame over a fake DOM; ~110/124 tests opts-gated (CSS stub). Pin blocks (direct `readFileSync` tests) = 12/124 (~10%, mostly the CSS block from line 2413 on). Double-heavy (§4.10) but behaviour, not pins. |
| characters-animator | S/P | **B** | 0 readFileSync, seeded death/locomotion behaviour throughout; only 4/61 gated (the real-LOD reload tests at :2234+). Both appendix tokens wrong. |
| core-input | B | B ✓ | Real `createInput` vs fake window/pointer-lock; 1 pin block/85 (`fullscreen.js` holds no hardcoded key). |
| sim-movement | B | B/S | All behaviour vs real sim; 51/53 call sites `{skip}`-gated by one `simStatus()` definition (:23). Gate invisible to appendix. |
| sim-weapons | B | B/S | As above: 35/35 `{skip}`-gated. |
| core-app | P | **B** | Boot/match-flow behaviour vs fake subsystems; only 2/62 tests are source pins (the two coldstart regex tests at :1367 and :1416). |
| uishell-home-lobby-v3 | P | **B/S** | Interactive behaviour over v3dom; 1 pin block/32 (clean-language CSS); ~30/32 opts-gated. |
| viewmodel-choreo | S/P | **B** | Plan/sampler behaviour; 6/40 sim-gated, 1 pin block. S/P overstates both. |
| audio-engine | B | B ✓ | Real bank/player/wiring vs fake AudioContext. (But §22's god-table says 31 tests; bare and appendix both say 39 — the §22 table cell is simply wrong.) |
| uishell-settings-v3-panels | B | B/S | Behaviour over fake DOM; all 30 tests opts-gated, appendix sees skip=1. |
| viewmodel-rig | B | B/S | Behaviour; 35/36 `{skip}`-gated. |
| netplay-camera | S/P | **B** | Camera-feel maths behaviour; 6/35 gated (sim world). |
| engine-render | B | B ✓ | Fake recording renderer, real engine logic; 1 pin/35 (three.js shader-text test :471). |
| platform-portal | B | B ✓ | Real adapter logic vs fake SDK — behaviour against a double (§22 finding 10's point), still B by the key. |
| sim-world | B | B/S | Exemplary: grid vs independent brute-force reference; 17/17 `{skip}`-gated. |
| sim-throw-preview | B | B ✓ | Real sim/world arc; assertions loose (≥10 points, >5 m) but behavioural. |
| server-anticheat | B | B ✓ | Real scoring state machine driven with synthetic aim streams. |
| uishell-preset-state | P | **B/P** | 2 behaviour tests on `createPresetState`; 1 of 3 tests is a pure source pin (panelSettings.js + gentle.css regexes, :33-41). Borderline strict miss. |
| bots-roles | B | **T** | Catalogue tautology: `getRole(id) === ROLES[id]` identity lookup (:14), row-wholeness checks, one exact-literal pin (:35). No behaviour exercised. |
| uishell-review-css | B | **P** | 4/4 tests are CSS-text regex pins. Uses `readFile` (promises), so the readFileSync heuristic sees nothing. Worst miss in the sample. |
| prop-hold | B ✓ (appendix) | B ✓ | Builds every prop model, measures collision-vs-geometry hold. |
| server-priority | B | B ✓ | Real `applyPriority` vs recorder; one T-flavoured deepEqual against `node:os` constants (:31). |
| render-thermal | B | B ✓ | One long behaviour test over the governor state machine. |
| server-pvs | B | B ✓ | Real `canSeePlayer` against synthetic worlds. |
| bots-match | B | B/S | Real 2-minute bot matches via dev harness; all 4 tests `{skip}`-gated (:21, also try/import gate :14-19). |

Error rates:

- **Strict primary-class errors: 9/25 (36%).** Large files 6/15
  (hud-widgets, characters-animator, core-app, home-lobby-v3,
  viewmodel-choreo, netplay-camera); small files 3/10
  (uishell-preset-state borderline, bots-roles, uishell-review-css).
- **Token-level incompleteness: 15/25 (60%).** Adding the 6 files whose
  primary class is right but whose skip-gate the appendix cannot see
  (sim-movement, sim-weapons, settings-v3-panels, viewmodel-rig,
  sim-world, bots-match).

Worst misclassifications, in order:

1. `uishell-review-css`: B → P. A pure CSS pin file classed behaviour
   because the heuristic only looks for the substring `readFileSync`
   and this file uses `readFile` from promises. Any pin file using the
   async API is invisible to the census.
2. `characters-animator`: S/P → B. Zero pins and 4/61 gated, yet
   labelled with both wrong tokens (skip=4 crosses the appendix's
   S/P threshold regardless of proportion).
3. `hud-widgets` and `core-app`: P → B. The heuristic keys on raw
   `readFileSync` counts (17 calls; 2 dynamic-import tests) with no
   proportion to test count, so a handful of pin tests in a large
   behaviour file flips the whole file's label.
4. `bots-roles`: B → T. The appendix has no T rule at all, so pure
   catalogue-consistency files (assert a constant table against
   itself or a lookup helper against its own table) are
   systematically labelled B. §22's key promises a T class the
   appendix never assigns.
5. The five sim-gated files above: B → B/S. The `{skip}` shorthand —
   the single most common gate form (238×) — is not in the marker
   regex, so the files where *every* test is conditional look
   ungated.

Inferred appendix rule (from the 308 rows): S/P iff skip-markers ≥ 4
(perfect separation: all 19 S/P rows have ≥4, no B/P row does);
otherwise P iff readFileSync-substring/test roughly ≥ 0.1 (with
exceptions: core-app 4/65, uishell-model 3/51 and
uishell-arsenal-model 1/14 are P below that ratio, unexplained by
any threshold I tried); otherwise B. The two `support/*.js` helpers
fall through to B by absence of everything.

### 3. Specific claims

**`simStatus` gate (§22 findings 2, 8).** Mechanism **CONFIRMED** by
reading `shared/simStatus.js`: it probes four subsystems behaviourally
(`createWorld` raycast hits a wall at 5 m; `rayVsPlayer` scores TORSO;
sprint beats walk speed; holding FIRE fires), caches a frozen result,
and lists placeholder files. Consumers pattern:
`const skip = simStatus().world ? false : '…placeholder'` then
`test(name, {skip}, …)` or `{skip: simStatus().x ? …}` inline.
**55 files import it** (top-level import lines; 70 `simStatus()` calls,
183 substring mentions including strings). The inversion is exactly
as §22/§2.2 describe: the gate test in `shared-simstatus.test.js:14`
is itself skipped unless `BL_REQUIRE_SIM` is set, and `npm test`
(package.json:17) does not set it — so if a sim file regressed to
placeholder behaviour, the default run would turn affected tests
*skipped-green*, not failed. Caveat §22 misses: today the probe
returns all-true (the sim is real), so these gates are open on any
healthy machine; the risk is silent-green-under-regression, not
tests-not-running-now. Finding 8's description of
`shared-simstatus.test.js:5-17` is accurate (booleans + cached
identity + placeholder-name shape, then the env-gated deepEqual).

**hud-widgets inline mock (§22 finding 1).** **CONFIRMED with counts
tightened.** `mockGame()` spans lines 60–122 (not :60-120); the
`Object.assign` getter block at :92-121 defines **27** getters
(getRoom…getMostWanted), over ~15 plain data fields — "~30 getters"
is fair. §22 omits that the file *also* imports the real dev mock
(`createMockGame` from `client/dev/mockGame.js`, :19) and uses it in
one test (:14 title) — so there are two mock games in this one file,
plus the fake DOM. Test count is 124 bare `test(` calls, not 131
(the +7 are `.test(` regex calls). The "assertions about the mock"
charge is overstated for most tests (they drive real `createHud()`
and read back DOM writes — see §2), but the double-of-DOM plus
double-of-game structure is real.

**Six todo hitbox tests (§22 finding 3).** **CONFIRMED by execution.**
`node --test tests/characters-hitbox-sync.test.js` → 72 tests,
66 pass, 0 fail, **6 todo**, exit green. The todo tests are one call
site (:211, `{todo}` option) inside double loops: 2 scenarios
("down from a 2.4 run", "down from a 4.6 run", :58-59) × 3 fps
(30/60/144). Executed worst head-to-sphere distances: 18.5, 19.0,
18.7 cm (2.4 m/s) and 20.8, 21.4, 21.8 cm (4.6 m/s) against the
≤8 cm bound — §22's "18.5–21.8 cm, 2.3–2.7×" is exact. One
inaccuracy by omission: the `FROM_RUN_TODO` prose baked into the
file (:50-55) quotes older settled numbers (10.4–12.1 cm);
the executed worst-frame numbers §22 cites are the current ones.
§22's player-facing gloss stands.

**fps-server has zero tests.** **CONFIRMED.** `tests/*fps-server*`
glob: no files. The string `fps-server` occurs nowhere under
`tests/` (grep, 0 hits). The module is real code:
`fps-server/src/index.js` (51 NL) + `fps-server/src/GameRoom.js`
(255 NL), with its own `package.json`/`wrangler.toml` — and outside
the `npm test` glob (`tests/*.test.js`) in any case. §26 item 3.4's
"gate fps-server/ at >0 coverage first" is well-founded.

**uishell-* count (§22 finding 6).** **CONFIRMED: exactly 45**
`tests/uishell-*.test.js` files. `polish-1/3/4/5` (no 2) also exact.

**Spot checks that pass.** §22 finding 5's production spans:
`createInput` :61→1281 ≈ 1,220 lines and `createEngine` :99→1228 ≈
1,129 lines — both correct. Finding 9's contract-test citation
(`shared-contract.test.js:33-37`, section-3-verbatim test at :33-38)
and its NL counts (types.js 1,608; CONTRACT.md 10,020) are correct.
Finding 13's three fake DOMs exist at NL 474/260/489 as stated
(plus two mock games — hud-widgets' inline one and
`client/dev/mockGame.js`, so "five doubles" is right, arguably six
counting hud-widgets' second use of the dev mock). Finding 7's flake
list matches AGENTS.md rule 7 verbatim. Finding 11's 12m28s runtime
and finding 2's "output does not say what was skipped" are
**unverified here** (full suite not run, per instructions); the
todo reasons *are* printed by the spec reporter in the one run I
did, which at least shows the harness can surface gate reasons.

### 4. Major gaps §22 missed (or understated)

Beyond fps-server (above) and `tools/` (excluded by the task; note
only that ~120 `tools/*-check.mjs` scripts are the de-facto visual/
GPU verification and none of them run under `npm test` — §22's
`tests/`-only census boundary hides that entire layer):

1. **`client/src/ui/shell/blueprint.js` (202 NL) is never executed.**
   `drawBlueprint` is exported; grep finds no importer in
   `client/src`, `client/dev`, or any test — the only test mention
   is a source-text pin in `type-system.test.js:246`. Either dead
   code shipping in the tree or a wiring break nobody's test can
   see, because the census only walks `tests/`, never prod→test.
2. **`client/src/main.js` (61 NL) boot entry is never executed.**
   Tests only read it as text (`audio-early-context.test.js:57`)
   or assert its script tag (`boot-splash.test.js:50`). The font
   timeout, `bootStep(0)`, optional-stylesheet reporting and the
   `__bootFail` fatal path have no behavioural coverage; `core-app`
   tests `createApp()` below it, not the entry glue players hit
   first.
3. **Graveyard's validity bundle (§22 finding 14) is narrower than
   claimed, but real.** §22 says "no validity/reachability test";
   in fact `shared-builder.test.js:612-617` runs `validateMap(def)`
   over every available map including graveyard, `map-spawn-facing`
   has two graveyard-specific tests, and `shared-reach`'s gap-jump
   loop includes it via `MAP_IDS`. What *is* missing is the
   `map-*-validity` bundle the other six maps get (foundry checked
   as the exemplar): all-pairs `spawnReachability`, budgets,
   zones-tile, z-fighting, prop interpenetration/floating, interior
   lights, double-build determinism. So: validity yes, the
   per-map hard-gate bundle no.
4. **Dev/preview surface (~15 files) is test-unreached by design
   but unlisted anywhere:** `client/src/*/preview.js`,
   `*/dev/harness.js` scenes, `client/src/audio/offline.js`
   (273 NL; only importers are the viewer preview, the audio dev
   harness and two `tools/` scripts). A static import graph from
   the 306 test roots reaches 529 of 661 prod `.js` files; the
   132 unreached are almost all exactly this dev/preview set plus
   glob-loaded data files (materials surfaces, world props/kits,
   per-gun models — loaded via `import.meta.glob`/template imports,
   and exercised through their loaders in environment/materials/
   weaponmodels tests, so *not* gaps). §22's census method cannot
   distinguish these categories; items 1–2 above are the ones that
   are actually player-facing.
5. **The sim-gate caveat cuts the other way in one place §22
   doesn't mention:** because `{skip}` shorthand is the dominant
   gate form and the marker regex misses it, §22 *understates*
   conditional-test surface in exactly the deterministic-sim files
   it elsewhere praises — 68 files have ≥30% of bare `test(` call
   sites gated by `{skip}`/`{skip:`/opts patterns (occurrence
   count; includes non-test `, opts,` calls, so an upper bound).

*Gaps (honest): runtime test count and the 12m28s suite time were not measured (full suite banned; static call sites ≠ registered tests under loops); the §2/§6 executions §22 cites (BL_REQUIRE_SIM longbow failure, fps behaviour) were taken as given, not re-run; classification of the 283 unsampled files still rests on the appendix heuristic, whose inferred rule has 3 unexplained rows; the import-graph reachability pass misses double-quoted and template-literal imports, so its unreached list was only trusted where grep confirmed zero importers (blueprint.js, main.js, audio/offline.js).*
