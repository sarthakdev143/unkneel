## 22. The test suite, file by file

Census measured this audit by walking `tests/`: **308 files, 100,411
lines, 3,601 `test()` calls**. 77 files use `readFileSync` (234 calls
total); 77 files contain skip/todo markers (219 total). Full per-file
table (lines / test calls / readFileSync / skip markers) is generated as
**Appendix B** — every file is listed there; this section is the
adjudication. §2 already established the class-level findings (pin-tests,
fake-green tools, sim gate off by default); this section names the files
and the patterns per file. Classification key: **B** behaviour (calls real
code, asserts output), **P** pin (asserts source text/literals),
**T** tautology (asserts a constant/helper against itself),
**S** skip-gated (conditionally doesn't run).

### The god-files (largest first)

| lines | test() | file |
|---:|---:|---|
| 3,605 | 131 | `hud-widgets.test.js` |
| 2,401 | 61 | `characters-animator.test.js` |
| 1,986 | 86 | `core-input.test.js` |
| 1,924 | 53 | `sim-movement.test.js` |
| 1,789 | 35 | `sim-weapons.test.js` |
| 1,425 | 65 | `core-app.test.js` |
| 1,367 | 33 | `uishell-home-lobby-v3.test.js` |
| 1,343 | 40 | `viewmodel-choreo.test.js` |
| 1,309 | 31 | `audio-engine.test.js` |
| 1,303 | 31 | `uishell-settings-v3-panels.test.js` |
| 1,242 | 37 | `viewmodel-rig.test.js` |
| 1,239 | 35 | `netplay-camera.test.js` |
| 1,228 | 37 | `engine-render.test.js` |
| 1,047 | 30 | `platform-portal.test.js` |

### Blocker

1. **`hud-widgets.test.js` (3,605 lines, 131 tests) tests the HUD against
   a mock game that reimplements ~30 `ctx.game` getters inline
   (`:60-120`) over a hand-written fake DOM.** §4.10/§4.15 named this
   file; the census adds the arithmetic: the single largest test file in
   a 308-file suite tests the largest client subsystem against *doubles
   of both its DOM and its game*. When fake DOM and real DOM disagree
   the suite is green and the browser is broken (§4.10). 131 tests of
   *assertions about the mock's behaviour* is not coverage; it is a
   second implementation with its own test suite, maintained in
   lockstep by hope.

2. **77 files / 219 skip-or-todo markers — a quarter of the suite's files
   contain tests that may not run.** §2.2 verified the mechanism (the
   `simStatus` probe + `BL_REQUIRE_SIM` opt-in gate; §6 measured
   `BL_REQUIRE_SIM=1 npm test` *failing* on the longbow budget while
   default `npm test` passes). The census adds scale: 219 markers is not
   a handful of known-flaky tests; it is a parallel suite of tests that
   exist only when an env var is set, a platform cooperates
   (SIGTERM-on-Windows skip, §6.9), or a feature probe says the code is
   finished. The default green run therefore certifies a *subset* whose
   membership is not printed anywhere (§2.2: output does not say what
   was skipped or why).

3. **Six `{ todo }` hitbox tests fail by 18.5–21.8 cm and are hidden**
   (§6.2, executed): `characters-hitbox-sync.test.js` down-from-run
   scenarios at 30/60/144 fps exceed the ≤8 cm bound by 2.3–2.7×, marked
   todo so `npm test` exits 0. The player-facing meaning (§9.1, §20.1)
   is that a player who strafes and drops gets shot through a head the
   server placed 20 cm from the rendered one. A todo that *fails* is a
   bug with a label; the label is doing the work the fix should do.

### Major

4. **234 `readFileSync` calls in 77 files — a quarter of all test files
   assert on source text.** §4.3's exemplars (`uishell-warm` pinning a
   private variable name `pauseWarm`; `ux-pause` pinning CSS
   declarations; `world-asset-preload` pinning `vite.config.js` lines;
   `uishell-ux-b` pinning a literal `onclick` string) are representative,
   not extreme. Census consequence: any rename of a local variable in
   those 77 files' subjects breaks the build, while a behaviour change
   that preserves the text passes. The suite defends *spellings* at
   industrial scale.

5. **Test god-files mirror prod god-files 1:1 (§4.15, census-confirmed).**
   `core-input.test.js` 1,986 lines ↔ `createInput` 1,220 lines;
   `engine-render.test.js` 1,228 ↔ `createEngine` 1,129; `hud-widgets`
   3,605 ↔ the HUD factory complex. A failure in a 3,605-line file says
   "the HUD broke" and nothing more localisable; a merge conflict in it
   touches everyone's work. The suite inherited the production
   architecture's worst property: one file per god object.

6. **Strata files defend deleted generations.** The `uishell-*` family
   (45 files) includes `polish-1/3/4/5` (no 2), `-v3` and `-v4` variants
   (§4.12). Each generation's pin-tests (finding 4) make its CSS/JS layer
   undeletable: deleting `v3.css` fails `uishell-*-v3` tests that assert
   `v3.css` *text*. The archaeology is self-preserving — the tests are
   the reason the strata exist, and the strata are the reason the tests
   exist. `gen-critique` appendices list all 45; none can be removed
   without a test-deletion decision nobody has scheduled.

7. **Environment-dependent skips cluster exactly where bugs live.**
   AGENTS.md rule 7 names five flake classes (materials CPU budget,
   weaponmodels build time, server-static byte ranges, slicer env
   budget, sim time-budgets). §6.1 measured the weaponmodels budget
   failing under `BL_REQUIRE_SIM=1` (longbow 3.60 ms vs 2 ms budget) —
   i.e. the budget tests fail *because the machine is loaded*, which is
   the condition production players also face. Skipping under load
   selects for tests that only pass on idle machines: the opposite of
   the floor hardware (HD 4000) the game targets.

8. **`simStatus`'s own test tests the probe (§4.2).**
   `tests/shared-simstatus.test.js:5-17`: asserts the probe returns
   booleans and caches identity. A test whose subject is the test
   harness's skip-mechanism, while the probe it guards can silently
   skip physics suites (§2.2) — the suite spends assertions policing
   its own blinders.

9. **The contract test pins documents against each other, not behaviour
   against reality (§2.4/§4.4).** `shared-contract.test.js:33-37`
   verifies CONTRACT.md's typedef section equals `shared/types.js` —
   1,608 lines of JSDoc mirrored into 10,020 lines of markdown, pinned
   so the copies cannot drift, while §20's wire layout drifted in two
   places the pin *can't* see (§2). The suite's most elaborate pin
   guards the least behavioural artifact in the repo.

10. **Portal tests (1,047 lines, 30 tests) test a platform layer whose
    live behaviour §13 shows is broken** (fullscreen hijack, ad-cooldown
    burn, missing `happytime()`). Tests pass; CrazyGames behaviour is
    wrong. This is finding 1's shape in another subsystem: the test
    doubles the platform, the platform differs from the double.

### Minor (compounding)

11. **Suite runtime 12m28s at concurrency 2 (§6.9)** — 3,601 tests whose
    median value is concentrated in a few hundred behavioural ones; the
    long tail is Chrome launches and file reads. The suite is slow
    *because* it is wide, and wide *because* pin-tests are cheap to add.

12. **Naming by milestone, not behaviour**: `*-v3`, `*-v4`, `polish-*`,
    `ux-b` — file names that require knowing the redesign history to
    interpret, which is §4.12's strata at the filesystem level.

13. **Fake-DOM count is three** (§4.10: `tests/support/v3dom.js` 474
    lines, `ui/hud/dev/fakeDom.js` 260, `ui/shell/dev/fixtures.js` 489)
    plus two mock games — five doubles for a suite whose purpose is to
    avoid shipping bugs to a *real* DOM.

14. **Coverage holes are unlisted anywhere.** No file in the sampled
    tree enumerates "modules with no test" — Appendix B's census is the
    first such list, and it is a critique appendix rather than a suite
    artifact. The known hole (§2.18: Graveyard has no validity/
    reachability test) was found by reading maps, not by a coverage
    report.

*Audit gaps (honest): classification of all 308 files into B/P/T/S was
done by metrics (readFileSync, skip markers, size) plus §2's sampled
reads — a hand classification of every file would take days and is §26
work; Appendix B gives the raw metrics so the owner can reclassify.
No suite execution this audit beyond §6's already-executed runs.*

---
