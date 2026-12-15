## 17. Performance: CPU, GPU, memory and load

Budgets are rule 4 of AGENTS.md and CONTRACT 9.x. Measured: `dist/` is
**1,444 files, 52,090,106 bytes**; the two largest files are map backdrop
videos (`railyard.mp4` 8,014,420 B, `drydock.mp4` 7,741,889 B); three.js
chunk 657,759 B (gzip 187.64 KB, §6). §6 measured server tick p99 10.027 ms
/ max 69.32 ms in an 11-bot match, boot gap 1,029 ms, match-load gap
933 ms, `npm test` 12m28s, build 8.33 s with 4 ineffective-dynamic-import
warnings. This section is the mechanism underneath those numbers.

### Blocker

1. **First load is 52 MB of files, and the budget test counts the wrong
   thing.** §2.12 already established that `tests/build-size.test.js`
   budgets by *enumerating what the entry names* (static + import()
   closure) rather than measuring a cold load. The dist census makes the
   consequence concrete: 1,444 files including 1,040 audio files (§14 —
   every cue in two formats), two 8 MB mp4s, per-map mesh/geo/colour/
   normal/light blobs (e.g. `world-sandhaven-mesh` 938,412 B gzbin,
   `cordon-color0` 670,884 B webp), music (6 ogg, up to 473,695 B).
   A first-time player on a portal connection downloads code, both audio
   formats for every cue they trigger, and video backdrop — before the
   "first load vs total" budget distinction means anything to them,
   because the *total* is what a slow connection actually waits for
   across the first match.

2. **The 69 ms server tick (§6.6) is a symptom with a structural cause:
   nothing budgets server work per tick.** 60 Hz sim, 12 players, 11 bots
   pathfinding over grids of 1,200–1,800 solids (§23). The bot nav cache
   is process-wide and its stuck penalties persist (§12.5), so a warm
   server accumulates penalties that lengthen routes over time — the
   69 ms spike is not an outlier, it is the tail of a distribution the
   3-minute `server-perf` test (§2.15, thresholds set below stated
   targets) was never wired to fail on. There is no per-tick CPU budget
   in the server; there is a hope.

3. **Shadows are off on the preset that defines the hardware floor
   (§7.2/§7.3), which makes the floor *look* broken rather than merely
   cheap.** `renderer.shadowMap.enabled = presetName !== 'low'`
   (`render/index.js:366`). The HD 4000 player — the stated baseline —
   gets no dynamic shadows at all, and no blob/contact fallback (§7.3),
   so characters float. Performance-wise this is the correct call;
   presentation-wise it means the baseline experience is the one
   screenshots and portal reviewers judge (§7 post chain then spends
   passes on FXAA-lite shimmer). The budget was met by deleting the
   feature the budget existed to afford.

### Major

4. **Draw-call and triangle budgets (CONTRACT 9.x) are asserted
   nowhere.** §2.14: `bench-gpu` prints numbers and exits 0. What can be
   counted from data: Sandhaven has 1,844 solids / 358 props / 444
   decals (§23); Cordon 612 props on 92×72 m; Drydock 347 props. If props
   instance well this is survivable; the point is *nobody knows*, because
   the one tool that could say so is advisory. A game whose Rule 4 is
   "must run at low on an Intel HD 4000" has no automated answer to
   "how many draw calls does Drydock make at low" — the single most
   important performance number in the project is unmeasured by design.

5. **CSS is 17,286 lines across 45 files shipped to every player**
   (§18 census). Stylesheets block first paint; 45 files at ~380 lines
   average (gentle.css 1,390, loadout.css 1,389, shell.css 777…) are
   parsed and style-matched on every HUD frame that changes a class.
   The HUD rule (no per-frame layout thrash, transform/opacity only) is
   stated in AGENTS.md rule 4 and, per §18's census, `backdrop-filter`
   appears 14 times in `client/src/ui` — some of those are on panels
   updated per frame, which the rule explicitly forbids. Performance
   budgets that exist as prose in AGENTS.md and nowhere in a test.

6. **The boot and match-load seams each freeze for ~1 second (§6.7:
   boot worst gap 1,029 ms at 1,383 ms; match-load 933 ms), and key art
   reports `width: 0` while loading.** On the measurement machine that
   is a hitch; on the HD 4000 floor it is the difference between
   "loading…" and "crashed." The firstmin tool measures it and exits 0
   regardless (§2.19) — the number exists, the gate doesn't.

7. **Audio decode load is doubled by the format duplication (§14.1)**
   and never budgeted: 520 cues × 2 formats on disk, decoded on demand
   into a graph whose `sampleFiles.js` table alone is 46 KB of JS parsed
   at boot. First-shot-of-match hitches (decode + graph node creation +
   shader compile for the gun, §7/§8) all land in the same frame — the
   933 ms match-load gap.

8. **31 MB of the 52 MB build is not code at all.** Audio 8.77 MB +
   music ~1.9 MB + the two mp4s 15.7 MB + per-map blobs. The JS proper
   (three 657 KB chunk + game chunks) is a minority of what a cold
   client pulls. Any "load speed" work that optimises JS while shipping
   16 MB of backdrop video is optimising the small end of the problem,
   and §25 shows the precompress pass (brotli+gzip siblings for
   everything) multiplies build output and inverts the problem at
   deploy time instead.

9. **Test suite wall-clock (12m28s at concurrency 2, 3,601 `test()`
   calls — §22 census) is itself a performance liability:** at ~20 min
   in CI it gates every push behind a coffee break, which is how
   "run the full suite once before done" becomes aspirational. The
   suite's own cost is dominated by the browser-launching tools (§2)
   — performance debt in the *verification* layer, compounding §2's
   honesty findings.

### Minor (compounding)

10. **`--test-concurrency=2` is hardcoded in the `test` script**
    (`package.json`), so a 16-core dev box runs the suite at 2-wide —
    the 12 minutes is partly policy, not physics.

11. **Four ineffective dynamic imports (§6.8)** pull lazily-intended
    chunks into earlier loads: `frag.js` (via `flash.js`/`smoke.js`),
    `mooring_bollard.js` (via `ammo_crate.js`), `fence_chainlink.js`
    (via `hesco.js`), `hesco.js` (via `hesco_row.js`). Each is a
    first-load cost the size budget believes was deferred.

12. **The three.js chunk (657,759 B) is 2.4× the entire game-code delta
    it enables** and is accepted without a bundle audit (§25): no
    `ANALYZE`, no per-module budget. On the floor GPU the download is
    parse+compile of a quarter-megabyte of library before a frame.

13. **Nav-grid penalties accrete in a process-global cache (§12.5)** —
    a slow leak of pathfinding quality across the server's lifetime,
    paid in route length (CPU) forever after one bad match.

14. **No heap-growth test exists for match-after-match.** §24 details
    absent disposal symmetry; the performance face of it is that a
    1,444-file build served by a long-lived local server (§25) with
    geometries/materials retained per map handle (`world/index.js`
    owned-set disposal at `:213-222` is the *good* example — most
    subsystems have no equivalent enumeration) will degrade over a
    session in ways no tool measures.

*Audit gaps (honest): no live GPU profiling (headless software rendering
is correctness-only per AGENTS.md); frame-cost figures are §6's executed
measurements plus static counts. Draw-call claims are framed as "unmeasured
by the project," which is itself the finding, not a measurement of mine.*

---
