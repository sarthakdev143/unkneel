# Frame time on the baseline GPU (Intel HD 4000)

Measured 2026-11-19 on the owner's laptop: Intel Core i5-3320M (2 cores, 4 threads), Intel HD
Graphics 4000, Windows 10, system Chrome headless through ANGLE / Direct3D 11, 1366 x 768. Other
agents' jobs shared the machine at times (other Chromes, Vite servers, test runs): every number
below is a median of runs made back to back, and runs that coincided with visible contention were
repeated.

## How it is measured

`tools/bench-gpu.mjs` (committed) drives the system Chrome headless on the real GPU against a
running build. Per run it loads an offline practice match with 7 dummies (8 players), stands on
fixed spots (team spawns) and looks along fixed headings (the first at the map's centre), giving
every heading the same number of frames. It reports per heading and per run:

- **GPU time per pass**, from `EXT_disjoint_timer_query_webgl2` (`client/src/render/gpuTimer.js`,
  `engine.gpu on`): shadow map, world colour pass, first-person layer, scope lens, post chain.
  Queries live in a ring of 32 frames and are read only when available, so nothing waits on the
  GPU; a disjoint event drops the frames in flight. It does not see the browser's compositor
  (drawing the canvas and the DOM layers to the screen), so a frame needs its GPU time plus about
  1-2 ms.
- frame intervals (median, worst heading, 1% low = 1000 / the 99th percentile interval),
  `engine.render`'s CPU time (it includes any wait on the GPU queue), draw calls, triangles, the
  longest frame and any program compiled inside the window.
- `--exp=` switches one thing in the page (`EXPERIMENTS`, `engine.tune <key> <value>`) so its cost
  is the difference against `base` on the same spots; `--builds=before=<url>,after=<url>` runs the
  same list against two builds, interleaved; `--mode=match` is a live bot match, `--mode=menu` the
  home screen; `--quality=auto` waits for the governor to settle and records the ratio it holds.

Two measurement traps, found on the way:

- **Headless Chrome paces frames at 40 Hz here** (25 ms), whatever the load: a menu that draws
  nothing also runs at 39.8 fps. In that mode every frame's timer queries resolve, so GPU ms per
  pass are exact; "39.8 fps" means "the frame fit in 25 ms".
- **`--uncapped`** (vsync and the frame-rate limit off) lets frames queue up to 30+ ahead of the
  GPU: short windows swing between 2 ms and 90 ms intervals and per-heading medians of 23-98 fps
  came from the same 17-18 ms of GPU work. Only the mean over a long window (frames / time) is
  throughput there. The first harness draft used medians of a sweeping view in this mode; its
  numbers were not comparable and were thrown away.

So costs are ranked by the timer's milliseconds per pass, and frame rates are reported as GPU
time per frame (the bound on this GPU-bound machine) plus the uncapped mean.

## Where the time went (before)

Low preset (what auto picks for an HD 4000), full resolution, GPU ms per frame:

| Map | total | shadow (avg) | world | first-person | post | engine.render CPU | draw calls (median / max) |
|---|---:|---:|---:|---:|---:|---:|---:|
| drydock | 17.8-18.4 | 1.0 | 11.4-12.1 | 1.65 | 3.8 | 6-7 ms | 86 / 182 (+147 shadow every 3rd frame) |
| sandhaven | 19.0-19.5 | 0.9-1.3 | 12.4-13.0 | 1.65 | 3.95 | 7 ms | 117 / 168 |
| railyard | 21.9-23.2 | 0.95 | 15.4-16.0 | 1.65 | 3.9 | 5-6 ms | 70 / 143 |
| testrange | 14.9-15.2 | 0.6 | 8.7 | 1.7 | 4.1 | 5.7 ms | 52 / 101 |
| home menu (drydock behind it) | 25.0 | 1.6 | 19.5 | 0 | 4.0 | 9 ms | 145 |

The game is GPU-bound on this machine at low: 15-23 ms of GPU against 5-10 ms of CPU in
`engine.render` once frames are paced. (Uncapped, `engine.render` read 15-40 ms: that was the
main thread blocked on a full GPU command queue, not JavaScript.)

## Findings: one thing switched off at a time

GPU ms saved per frame on low, drydock / railyard (same build, the switch flipped in the page):

| Feature | drydock | railyard | Notes |
|---|---:|---:|---|
| Render scale 0.9 / 0.8 / 0.75 | 2.2 / 2.4 / 5.4 | 3.9 / 6.8 / - | world and post scale with pixels; about 4 ms of the world is fixed (vertex work) |
| Backdrop (terrain, structures, cards, plumes) hidden | 2.1 | 2.4 | terrain 1.1, structures 0.45, cards and plumes ~0 |
| ... drawn after the world instead (early depth) | 1.4 | 1.5 | **kept**: no pixel changes |
| Image-based light (PMREM) off | 2.2-2.3 | 4.3 | |
| ... replaced by the sky's spherical harmonics (LightProbe) | 0 | 1.6 | dropped: mixed, and a look risk |
| Static lamps 2 -> 1 / 2 -> 0 | 0.7 / 1.2 | 1.1 / 2.4 | **kept 1 on low** |
| Lamps without the GGX highlight | 0 | - | dropped |
| First-person layer on the lite path (viewLite) | 0.4-0.5 | 0.5 | **kept on low** |
| Opaque objects nearest first (frontToBack) | 0 (-0.6 to +0.3 over runs) | 2.6 | **kept on low**; costs 1-4 ms more CPU; testrange +0.35 (noise) |
| FXAA off | 1.0 | 1.1 | kept on: jaggies. Its corner taps were made cheaper (same result, scalar luma): -0.26 ms in one A/B, not confirmed by the interleaved final runs |
| R11F_G11F_B10F scene target | 0.4 | 0.15 | dropped: within noise |
| Sun shadow map off | 1.0-1.3 (avg) | - | kept: refresh every 3rd frame, 3-4 ms when it runs |
| Fog off | 0.2 | - | kept |
| Everything transparent hidden | 0.6 | - | kept |
| Soldiers hidden | 0.3 | - | kept |
| HUD hidden (DOM) | ~0 GPU | - | no measured HUD cost |
| The world behind an opaque menu screen | 25.0 | - | **removed**: the world is not drawn there any more |

These do not add up: each is measured alone against the same base, and the world pass is limited
by per-pixel shading, so removing one cost lets others show (drydock's kept switches sum to about
3.4 ms alone; together they saved 1.6). Single-run differences under about 0.5 ms are noise on
this shared machine.

Not measured in this pass (from the brief's list): shadow map size and cascades (the engine has
one 1024 map on low and no cascades; the shadow pass is 1 ms on average, so they were not
chased), water and the sky dome on their own (the sky already draws last), the minimap bake (a
one-off at load), soldier skinning and LOD on their own (all soldiers hidden: 0.3 ms GPU,
`characters.update` 0.3-0.5 ms CPU), particle and decal overdraw in a fight (everything
transparent hidden at rest: 0.6 ms).

## What changed

See the commits on `perf-pass` for each change with its numbers:

1. `tools/bench-gpu.mjs`, `gpuTimer.js`, `engine.gpu`, `engine.scale`, `engine.tune`.
2. **No world behind opaque shell screens** (`engine.setWorldVisible`, `shared/screens.js`): the
   menu, lobby, loading and post-match screens cover the canvas, so the engine skips every world
   pass under them (two warm-up frames after hiding, a world load or a preset change keep uploads
   behind the loading screen). Menu: 25 ms of GPU per frame -> 0; 30 -> 227 fps uncapped.
3. **Backdrop after the world** (render order 1000): -1.4 / -1.5 ms, every preset, no pixel changes.
4. **Low preset**: one static lamp, the lite first-person layer, nearest-first opaque order,
   cheaper FXAA taps. Medium and up are untouched (their DETAIL keeps every switch off).
5. **Auto quality** that targets 60 fps (`governor.js`): see below.
6. **No program churn** for instanced props (CPU): see below.

## Result (low, full resolution)

**Live 7-bot TDM** (`--mode=match`: the local player driven by the bot, 4 windows of 5 s per run,
3 runs per build, interleaved; the final build), GPU ms per frame, medians:

| Map | GPU total | world | first-person | post | shadow (avg) | 1% low at 40 Hz pacing | draws (median / max) | `engine.render` CPU |
|---|---|---|---|---|---|---|---|---|
| drydock | 18.27 -> **16.91** (-7%) | 11.63 -> 10.58 | 1.77 -> 1.49 | 3.80 -> 3.75 | 1.19 -> 1.05 | 37.9 -> 37.0 | 113 / 144 -> 107 / 123 | 7.6 -> 7.9 ms |
| railyard | 20.77 -> **18.05** (-13%) | 14.42 -> 11.79 | 1.77 -> 1.44 | 3.88 -> 3.67 | 0.89 -> 0.94 | 19.3 -> 37.7 | 81 / 104 -> 78 / 102 | 5.7 -> 5.8 ms |

**Offline practice** (fixed spots and headings: the same frames every run), the baseline build
(`main` plus the timer) against this branch before `2d31c69` (which only changes which material
object instanced props use), interleaved, 2 repeats x 2 spots x 6 headings each, GPU ms per frame
(median over repeats):

| Map | before: total | after: total | change | world | first-person | post | shadow (avg) | 1% low at 40 Hz pacing (before -> after) |
|---|---:|---:|---:|---|---|---|---|---|
| drydock | 17.88 | 16.27 | -1.61 (-9%) | 11.56 -> 9.95 | 1.64 -> 1.36 | 3.78 -> 3.93 | 0.99 -> 1.09 | 38.6 -> 38.8 |
| sandhaven | 18.88 | 17.30 | -1.58 (-8%) | 12.34 -> 11.08 | 1.64 -> 1.25 | 3.96 -> 3.80 | 0.94 -> 0.96 | 38.9 -> 38.6 |
| railyard | 22.69 | 17.41 | -5.28 (-23%) | 15.82 -> 11.43 | 1.65 -> 1.25 | 3.90 -> 3.88 | 0.97 -> 0.89 | 19.6 -> 38.7 |
| testrange | 15.36 | 15.97 | +0.61 | 8.89 -> 9.50 | 1.81 -> 1.59 | 4.28 -> 4.55 | 0.56 -> 0.61 | 38.8 -> 37.2 |
| menu (drydock) | 25.0 | 0 | -25.0 | | | | | 10 -> 36.7 |

Draw calls and triangles are unchanged (the changes are per pixel, not per draw):
drydock 86 / 182 draws, sandhaven 117 / 168, railyard 70 / 143, testrange 52 / 101, and
111-147 shadow draws every third frame. `engine.render` CPU rose 0.7-2.8 ms (nearest-first
order costs state changes), within the 16.7 ms frame: 6.5-10.3 ms.

Testrange, the smallest map (no lamps in range at the spawns, little backdrop in view), gained
nothing and read 0.3-0.6 ms worse, inside its run-to-run spread (15.5-16.1 ms over four runs of
the same build); nearest-first order measured +0.35 ms there and -0.3 ms on drydock (both within
noise), -2.6 ms on railyard, so it stays. Railyard's large win is its lamps (20-30 m ranges, about
1 ms each) and its backdrop.

The 40 Hz pacing hides what this means for 60 Hz: a frame needs its GPU time plus about 1-2 ms of
compositing, so at full resolution low now sits at 17-20 ms (before: 17-25 ms). The auto governor
below closes the rest with the render scale.

Look: fixed views on every map at low and medium, before and after (`.shots/looks`, not
committed), compared with a pixel diff: at medium 0.01-0.07% of pixels differ by more than 8/255
(idle animation, the same between two runs of one build); at low 0.2-0.3% (the second lamp's
pool and the lamp light on the gun in hand). No shader errors on any map at either preset; the
only console message is the existing `isnan()` warning of the final pass. With the world hidden
the menu reports 0 draw calls and looks as before.

An enemy under a second lamp, on low (review check). Low now has one static lamp slot: the lamp
nearest the camera (by distance minus half its range). Railyard's engine house, with an enemy dummy
1.5 m off a lamp that ranks second from the camera, so the old two slots lit it and the new single
slot does not (confirmed from the light pool's live slots in each build). Mean luminance of the
enemy's own pixels, and of the floor around it:

| Scene | enemy before | enemy after | floor before | floor after |
|---|---:|---:|---:|---:|
| enemy 15 m away, facing the camera | 55.5 | 55.2 | 18.2 | 18.0 |
| enemy 20 m away, across the shed | 46.9 | 46.9 | 26.3 | 22.4 |

The enemy reads the same: the enemy highlight (an emissive edge glow with a little fill,
`models/character/kitMaterial.js`) carries it, not the lamp. What low loses is the second lamp's pool on the floor around it
(15% darker there), which is scenery. So no rim or second lamp was added back. (Screenshots:
`railyard-low-lamp2-enemy*.png` in the report's before/after folders.)

## Auto quality

What it does now (`client/src/render/governor.js` and `autoQuality.js`, CONTRACT 9.4; revised
after review):

- **Target 60 fps.** The render scale steps down after 1.5 s with the smoothed frame time
  above 17 ms (was 20 ms: the old governor accepted 50 fps), 5% when only just over (18 ms or less),
  10% above, to a floor of 60% of the preset's cap (was 50%). Every step is an experiment: kept if
  frames got 6% faster, *on time* (17 ms or less), or rid of a quarter of their excess over 16.7 ms
  (vsync compresses a step's gain), else undone and blocked for 90 s, doubling with each further
  undone step (a 50 Hz panel: 10 changes in 30 minutes, was 40).
- **Hysteresis on the way up.** Probes are kept only at or under 16.9 ms, clearly under the 17 ms
  that steps down; a kept probe is a success once it has held 15 s, and one undone, or followed by
  a step down before then, failed: the back-off doubles and its ratio becomes a ceiling that no
  probe reaches for 12 s, doubling while failures repeat near it, and for 5 minutes or more where a
  steady load (no heavy frame for a minute) is only just over budget. The last step to full scale is
  always tried (a preset climb needs full scale), and a clearly lighter load clears any ceiling. An
  undone probe's frames are not counted against the ratio it returns to. No probe while over budget
  (more pixels can only cost more) unless a step down just bought nothing there, and that block holds
  only while the load stays within 10% of where it was proven. The exception is the floor, where no
  step down can test whether pixels are free: under a frame cap a probe up has to. In the browser,
  low taken at the death came back from 0.64 to full scale in 50 s under headless Chrome's 40 Hz cap.
  A lighter load clears a ceiling only once it has lasted 4 s, since a swinging fight dips only for a
  moment.
- **What that gives (60 Hz models in the tests):**
  - **The knee:** with 17-20 ms of work at full scale, 0-2 scale changes in 5 minutes and 5 in 30.
    The first version of this branch made 43-47 in 5 minutes.
  - **Strictly double-buffered vsync at the knee:** 11 changes in 5 minutes (main: 68).
  - **After a fight** (21-35 ms of work for 40 s, then 12 ms): back at full scale in 27-75 s on a
    pipelined display (before the re-review: 230-355 s or never), and 0-70 s on the other models.
  - **From 0.975-0.99:** 9 s.
  - **Under a 40 Hz cap with a fight swinging the load 25%:** the ratio no longer creeps up while
    stuck. It sat at 0.69 at most (was 0.76). In the browser from medium it held 0.64 (was
    0.64 -> 0.81, with frames going from 26 to 46 ms).
- **Preset ladder.** When the scale cannot help (at its floor, or a step down bought nothing) the
  preset steps down after 3 s, also as an experiment judged at one scale: the new preset starts at
  the scale the old one had and the governor holds it while the step is judged; kept only if frames
  got faster or on time, else undone to the exact preset and ratio it left, and no step down for
  five minutes (doubling). A 50 Hz panel, a browser frame cap or a CPU-bound machine therefore keeps
  its preset (tested), but since the undo waits for a safe point too, each try holds the lower
  preset until the next one (a death a minute: about three minutes in the first half hour). It climbs back one preset, never above the one auto started from, only
  on 20 s of proven headroom (full scale, frames on time, GPU under 9 ms by the timer queries,
  `render()` under 8 ms), never within a minute of a step down; a climb that is over budget within
  30 s is taken back after 2 s (to the exact preset and ratio) and doubles the wait.
- **No compile in live play.** A preset step compiles shaders (its light counts, and what other
  modules make in answer to `QUALITY_CHANGED`), so steps and the compiles of the neighbour presets
  happen only at safe points: the world hidden or loading, preround, post-match, or the local
  player dead (the death card). In live play only the scale moves. In the browser, stuck over budget
  from medium: no step while alive; killed at 30 s, the step to low came on the death card with one
  130 ms frame there, and no program was compiled after the respawn.
- **Settings -> Video** keeps `auto` as the default (the shell's existing control; `shell/` was
  out of bounds for this pass, so there is no new UI).

Uncapped runs (`--quality=auto --uncapped`; the old governor against the 18 ms draft of this one; the
ratio is what each settled on, the GPU time is at that ratio):

| Map | before: ratio | before: mean fps | before: GPU ms | after: ratio | after: mean fps | after: GPU ms | longest frame before -> after |
|---|---:|---:|---:|---:|---:|---:|---|
| drydock | 0.78 | 66.2 | 12.3 | 0.66 | 76.2 | 8.8 | 1569 -> 474 ms |
| sandhaven | 0.68 | 60.2 | 11.9 | 1.00 | 54.3 | 16.6 | 1230 -> 54 ms |
| railyard | 0.79 | 52.5 | 15.2 | 0.60 | 85.2 | 9.5 | 2131 -> 596 ms |
| testrange | 0.71 | 75.8 | 9.8 | 0.87 | 85.9 | 11.1 | 870 -> 118 ms |

**This table is not before/after evidence for the governor**: uncapped, both governors read the
command queue's noise, not a display. It is listed for what it did show: on sandhaven the 18 ms
draft's smoothed interval hovered around 18 ms and never stayed above it, so the scale never
moved (the next commit's 17 ms budget and on-time rule answer that; they are covered by unit
tests, not by a browser run). The longest frames are the governors' own steps: every ratio change
resizes the canvas and the targets, 1-2 s uncapped, 50-100 ms paced.

Headless Chrome cannot show the governor at a real 60 Hz: paced it runs at 40 Hz (every frame
reads 25 ms, so any governor walks to its floor), and uncapped the intervals swing with the
command queue (so it reads over budget at high throughput and settles low: 0.6-0.66 here). The
unit tests model a vsync display instead (`tests/engine-render.test.js`, "auto quality on a 60 Hz
display"). From the paced GPU times: at full scale low needs 16.0-17.4 ms of GPU plus about
1.5 ms of compositing, so on this laptop's 60 Hz panel auto should settle near 0.85-0.9 scale
(GPU about 13-14 ms) and hold 60 fps, where the old governor sat at full scale and 49 fps.

## CPU

Live 7-bot TDM on drydock, low, an unminified build, 8 s of CPU profile (Chrome DevTools protocol,
0.25 ms sampling) plus sampled allocations and `Performance.getMetrics`, per frame:

| | before the fix | after |
|---|---:|---:|
| script time | 16.3 ms | 13.5 ms |
| `WebGLRenderer.render` | 11.6 ms | 9.8 ms |
| `getProgram` (inclusive) | 2.69 ms | 0.59 ms |
| `getParameters` (self) | 1.39 ms | 0.32 ms |
| allocated in `getParameters` | 91 KB | 20 KB |
| layouts / style recalcs | 0.6 / 0.7 (0.27 / 0.16 ms) | 0.9 / 0.6 (0.35 / 0.15 ms) |

- **Program churn (fixed).** The static world, merged props and instanced props drew with the
  same material objects; three keys programs on instancing, so each switch between a plain and an
  instanced mesh of one material re-derived its program (`getProgram -> getParameters ->
  getProgramCacheKey`), every frame. Instanced props now get their own clone per material
  (`materialAccess.instanced`); the compiled program is shared. What remains of `getParameters`
  comes from two finishes (`polymer`, `paint`) shared by the viewmodel and the soldiers' guns
  across the world and first-person scenes (fog and light state differ).
- **Draw calls** were not the limit once frames are paced: 52-182 in the colour pass and 71-147
  in the shadow pass every third frame cost 5-10 ms of `engine.render`. Uncapped, the same call
  read 15-40 ms: the main thread waiting on a full GPU queue.
- **HUD.** Less than one layout and one style recalculation a frame, 0.3-0.5 ms together; hiding
  the HUD changed GPU time by ~0. No HUD change was made (no measured cost).
- Largest remaining per-frame allocations: three's uniform setters (`setValueV3f`, `setValueM4`:
  about 33 KB), `createPlayerState` / `copyPlayerState` in the client's prediction (about 9 KB),
  foot IK (`cycleFoot`, 6 KB).

## Server

`tools/loadtest.mjs` (the real server in-process, one bot client) on this laptop:

| Room | sim per tick p50 / p99 / max | server CPU | to the player |
|---|---|---:|---:|
| drydock, 1 + 7 bots | 0.58 / 1.97 / 4.38 ms | 2.2% of a core | 144 kbit/s |
| railyard, 1 + 11 bots | 0.78 / 2.78 / 8.20 ms | 2.5% of a core | 181 kbit/s |

A tick uses under 5% of its 16.7 ms budget even with 11 bots: no server change was needed. (The
event-loop delay p99 of about 31 ms is Windows timer granularity; snapshots still go out every
33 ms at the median.)

## What is left

- **The shadow refresh is a spike.** Every third frame on low draws 110-150 casters into the sun's
  map: about 3-4 ms of GPU and its draw calls on that frame. On a 60 Hz display that is the frame
  most likely to miss. A static map for the world (redrawn only when the box moves far) with the
  soldiers drawn over a copy, or spreading the refresh over frames, would flatten it.
- **A governor step resizes the canvas.** Every ratio change reallocates the drawing buffer and
  the post targets (50-100 ms paced, 1-2 s with uncapped queues). Rendering into a fixed-size
  target through a viewport and upscaling in the final pass would make steps free.
- **A preset step still hitches, at a safe point.** On the death card or behind a screen it is
  out of play, but it is still a compile (130 ms on the death card in the browser test, 450 ms
  measured earlier for medium -> low). A player who never dies keeps an over-budget preset until
  the next round or screen; the scale covers what it can meanwhile. The other way round, a step
  that bought nothing (a 50 Hz panel, a frame cap) holds the lower preset until the next safe point
  before its undo: with a death a minute, about three minutes in the first half hour (tested).
- **Confirm auto on a real 60 Hz display.** Headless cannot (40 Hz pacing, or uncapped queues). A
  headed run on the laptop's own screen would show where it settles; from the GPU times it should
  be about 0.85-0.9 scale at 60 fps.
- **Lamps could be baked.** They are static: the per-vertex light bake that already stores sky
  visibility could store their light too, and free the remaining 0.6-1.1 ms of the one lamp low
  keeps.
- **The backdrop terrain** still costs about 1.1 ms with the full world shader; a cheap material
  for it on low would not show past the fog.
- Switching the preset by hand at run time on the HD 4000 compiles every world program in one go
  (a 23-26 s freeze to medium in the browser test): a quality change could compile through
  `compileAsync` behind a veil.
