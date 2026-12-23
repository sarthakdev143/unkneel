# UNKNEEL engineering playbook — whole-game quality, then Graveyard

**Start at M0. Finish M1–M7 on the four existing modes before starting Graveyard.** M8–M14 add co-op; M15 gates release. This is a design and execution order, not a list of shipped features. Baseline inspected: `9b456183` (`fix/unkneel-foundation`). Paths are relative to this checkout. **New** identifies proposed files, fields, commands or APIs. All numbers in a target or recipe are design decisions unless explicitly marked current.

| Milestones | Deliverable | Exit evidence |
|---|---|---|
| M0–M2 | Reproducible baseline, stable visibility, fair maps and teams, scalable rendering | Corner traces, deterministic rotation tests, pass budgets and frame captures |
| M3–M5 | Distinct weapons, input, surfaces, crawling, objectives, radial HUD and vocals | Prediction and hitbox parity, two-client channel tests, sound and pixel checks |
| M6–M7 | Tactical pings, Killcam, Play of the Match, supply drops and mastery | Private delivery, replay timing, durable rewards, four-mode regression pass |
| M8–M11 | Graveyard contracts, map, room rules, wave director, AI and combat | Join → play → wipe → results on an authoritative server, bounded replication |
| M12–M14 | Vending, perks, Hydra, Nuke, characters, horror presentation and mobile | Negative purchase tests, six readable rigs, complete co-op loop on all presets |
| M15 | Release candidate | Exact SHA, tests, build, file count, artifacts, real-device frame data |

## M0 · Establish the baseline and change discipline

1. Read `AGENTS.md` and `docs/CONTRACT.md` first. The latter describes the running game. Apply the changes below **with** each behavior change, never publish a future wire format ahead of its readers. This playbook alone changes no runtime contract. If HEAD moved, recheck the symbols and indices in the relevant milestone before editing.
2. Use a work branch. Do not run load, browser, build or full-suite jobs on the host serving the game. Use the existing `.github/workflows/ci.yml`, Node 24 and repository dependencies. No spend, new tools, hosted services, model APIs or asset subscriptions. Discuss any new external tool or service with the owner first. Keep the live checkout, port 3000, account database, backups and secrets out of the work.
3. Get the **base SHA's** test and build outcome. Record failed test names, error text, browser jobs actually run and artifact links. A cancelled job, skipped browser matrix or earlier branch's failure count is not this baseline. `gh run view 49108110668 --repo sarthakdev143/unkneel` identifies the run for the inspected SHA. For a different base use `gh run list --branch <branch> --limit 3`. Resolve failures in a touched subsystem before building on it; isolate CPU-sensitive failures on the runner. Do not edit assertions to manufacture green.
4. Every milestone below ends with an exact **runner** command from the repo root. The named test files already exist: add the cases described in that milestone to them. For focused runs use the command in a temporary work-branch Actions step after `npm ci`; `workflow_dispatch`'s `checks` selects browser legs only. Run the behavior test red, implement, run green, mutate the decisive line, confirm red, restore, rerun. Record changed paths, command, SHA, exit code and artifact per milestone. Never ship the mutation.
5. All inputs are intents. The server owns timing, movement bounds, sight relevance, collisions, damage, inventory, AI, purchases, results and persistent grants. Clients predict only deterministic local state, interpolate published rows and present confirmed effects. No `Date.now`, `Math.random`, DOM, Three.js or nondeterministic iteration in `shared/sim/`. Simulate at `TICK_RATE = 60`, `DT = 1/60`; `SNAPSHOT_RATE = 30`. All deadlines are **server milliseconds**, animation deltas **seconds**, map distances **metres**, angles **radians** except builder yaw in degrees.

### Contract procedure for every milestone

- Actual constants in `shared/constants.js`: `PROTOCOL_VERSION = 38`, `SIM_REVISION = 8` at baseline. Increment the former for **each independently shipped** wire change, the latter for deterministic sim changes. For one coordinated release the first new values are 39 and 9. Never reuse a published version. `shared/build.js` includes plain constant exports, weapon lists, `PLAYER_STATE_FIELDS`, `EVENT_WIRE` and other rule tables in `RULES_HASH` → `BUILD_ID`; add any separately housed gameplay tables to that hash. Geometry uses `MatchInfo.mapHash`. Test stale `hello` rejection.
- `tests/shared-contract.test.js` compares the **entire first JS fence** of CONTRACT §3 to `shared/types.js` (trailing whitespace at EOF ignored). The exact deltas below are **one source for both**, not alternate schemas. Apply only the current milestone's edits to `shared/types.js`. Replace the fence body with that whole file, LF, no Markdown line numbers. Use this Node script from the repo root on the implementation branch or as an Actions step; it refuses missing or ambiguous boundaries:

```js
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const path = 'docs/CONTRACT.md';
const doc = readFileSync(path, 'utf8');
const types = readFileSync('shared/types.js', 'utf8').trimEnd();
const start = doc.indexOf('## 3. Data shapes');
const end = doc.indexOf('## 4. Protocol', start);
const open = doc.indexOf('```js\n', start);
const close = doc.indexOf('\n```', open + 6);
assert(start >= 0 && start < open && open + 6 < close && close < end);
assert(!types.includes('\r') && !types.includes('\n```'));
assert.equal(doc.slice(start, end).match(/^```js$/gm)?.length, 1);
const next = doc.slice(0, open + 6) + types + doc.slice(close);
assert.equal(next.slice(open + 6, open + 6 + types.length), types);
writeFileSync(path, next);
```

- Also update §4.2 cold messages, §4.5 binary layout, self indices, total length and event rows **in definition order**, §5 sim, §6 rules, §7 replay, §8 `shared/events.js` names/strings, §9 affected APIs, §13.1 constants digest and §13.2 weapon catalogue. §10.2 mirrors `shared/ui/tokens.css` from `:root {` onward. A type edit alone does not implement serialization. Update offline/dev fixtures, create/reset/copy, replay, predictions and tests in the same change. No unsolicited edits to the baseline `Settings` definition: `fpsCap` already exists.

**Gate M0**

```sh
node --test tests/shared-contract.test.js tests/shared-protocol.test.js tests/shared-snapshot-wire.test.js tests/core-settings.test.js tests/type-system.test.js
```

## M1 · Stop disappearing players and remove matchmaking bias

### Visibility at cover

Current: `server/index.js` defaults `PVS_CULL` to `'1'` in `main()`. `server/snapshot.js:sendSnapshots(match)` filters other players per recipient when `match.pvsCull` or that environment switch is active. `server/pvs.js:canSeePlayer(match, viewer, target)` currently casts one eye-to-eye ray, normalized using **feet** distance, with a `0.15` endpoint allowance. A corner miss is a plausible cause, not proof of every disappearance. Log gated debug counters for omitted rows, interpolator gaps and actually drawn bodies for the same viewer/target/tick before tuning.

1. Preserve missing-entity rejection, self, same-team in team modes, `wanted`, `match.time < target.firingUntil`, absent viewer entity/world fallback and `PVS_HEARING_RADIUS_M = 18`. These are explicit disclosure rules. Do not refresh geometric visibility time on an exception. FFA team zero never implies friendship.
2. Reuse `getEyePos(out, state)` from `shared/pose.js` and a `createRayHit()` scratch record from `shared/sim/world.js`. From viewer eye A to target eye B, form horizontal right `R = (-dz,0,dx)/hypot(dx,dz)`; use `(1,0,0)` when horizontal length is zero. Test B, both shoulders `B ± 0.30 R − (0,0.20,0)` and feet `(x,y+0.10,z)` in order. Use the M4 posture for downed targets. A ray to any visible sample passes. Normalize **each** full 3D segment by its own length. For length ≤0.05 treat as clear; else call `match.world.raycast(ax,ay,az,dx/d,dy/d,dz/d,d-0.05,RAY.BULLET,hit)`; a truthy return blocks.
3. **+1.2 m bounding padding**: on four misses only, sample both shoulder endpoints another 1.2 m outward along ±R. Count a padded sample only if both viewer→sample and sample→actual shoulder are clear. This is an edge allowance, never a 1.2 m reduction in wall thickness. Stop on first success. No new vectors/arrays or closures per pair.
4. **180 ms linger**: retain last real/padded success per ordered pair per match. Use a viewer-owned table keyed by target ID with target identity/life generation, `-Infinity` for unseen. On miss return `match.time - lastSeen < 180`; never move the stamp on a retained miss. Clear both directions on spawn, leave, team change, connection replacement and match disposal. Sampled at 30 Hz: visible at +179 ms, hidden at first snapshot ≥180 ms. Keep distinct recipient `visTables`, `skip` and acknowledged history. `client/src/game/interp.js:createInterpolation` must discard an omitted row at its render time, interpolate re-entry from the new sample, never draw a trail across a gap. No client-side second linger.
5. Exercise a real `CollisionWorld`: tall solid wall, head-only, each shoulder, feet, low cover, thin wall, leaning, vertical separation, crawl, closed door, peek/re-peek, blind first sight, ID reuse and two viewers with different baselines. Include omission/re-entry through binary delta and lost ACK. Check default-on and explicit-off behavior and a 12-player load trace. The independent Graveyard 22 m cap in M10 always wins for AI.

### Seven-map shuffle and teams

- `shared/maps/index.js:selectableMaps()` gives `drydock`, `sandhaven`, `railyard`, `cordon`, `bluestone`, `foundry`, `beacon` when healthy. `testrange` is dev-only. Preserve `defaultMapId()` for explicit host defaults and asset preload. Do not randomize a shared registry or reshuffle once per draw.
- Replace the `_mapTurn` start and indexed traversal in `server/roomManager.js` with a **new shuffle bag** of available competitive IDs. Fisher–Yates from `i=n-1` down to `1`, `j=floor(random()*(i+1))`, swap i/j using the manager's injected `random`. Fill on boot after registry init. `_quickPlayMap(avoid)` takes the next unused ID; swap a forbidden next ID with a uniformly selected allowed unconsumed ID. At refill exclude the prior draw on the first pick when possible. No discarding a turn. If only the forbidden ID remains, put it first in the next cycle after drawing an allowed ID from that cycle in exchange; track the borrowed turn so frequencies stay balanced. One available map may repeat. Zero competitive maps: return `ERR.MAP_UNAVAILABLE` before seating; never fall through to Training or Graveyard. On availability change rebuild from healthy IDs.
- `_openQuickRoom` currently bypasses rotation for `guided || recruit`; route **all** new Quick Play rooms through the bag, keeping first-match Classic, recruit limits and squad placement. Joining an existing match consumes no draw. `server/room.js:_rotateQuickPlayMap()` currently steps in catalogue order; use a room-local bag for rematches, seeded with the opener's map already spent, avoiding immediate repeats. Roll back the reserved draw if `_begin()` fails. A room the host configured keeps its map. Test all seven once per unconstrained cycle, two interleaved rooms, avoided final draw, reconnect, unavailable maps and guided-room limits.
- `server/modes/classic.js`, `server/modes/demolition.js`, `server/modes/stronghold.js` duplicate `assignTeam(room, player)`. Extract the shared rule once into **new** `server/modes/assignTeam.js`. Exclude self and `onSummary`; prefer smaller side, then trailing live score, then fewer humans for a human. Only the fully tied human case uses `room.manager.random() < 0.5 ? TEAM.ALPHA : TEAM.BRAVO` (CROWN / UNBOWED). Keep bot balancing in `server/roomBots.js`. `Room._reassignTeams()` must also toss once for the first human then alternate in stable ID order, distributing bots last. Honor manual choices. `server/modes/deathmatch.js` stays `TEAM.NONE`; Graveyard always ALPHA. Test `0`, `0.499999`, `0.5`, `0.999999` with injected random, not flaky statistical assertions.

**Gate M1**

```sh
node --test tests/server-pvs.test.js tests/server-snapshot.test.js tests/shared-snapshot-wire.test.js tests/netplay-interp.test.js tests/server-rooms.test.js tests/server-onboarding.test.js tests/server-quickplay-modes.test.js tests/server-quickplay-squad.test.js tests/server-perf.test.js
```

## M2 · Establish performance headroom before adding effects

**The floor is a release gate, not an estimate.** `docs/performance-2026-12-12.md` reports one historical Drydock match, HD 4000, Low, 1366×768, ratio 1: **35.9 mean, 19.6 FPS 1%-low**, world 11.62 ms, post 7.42 ms, longest frame 74 ms. Low bloom has since been reduced. Re-measure; the old build does not establish a pass or a current failure. See M15 for sampling.

### Frame loop and quality

1. `client/src/render/quality.js` already has `QUALITY` and `DETAIL` for `low`, `medium`, `high`, `ultra`. `client/src/app.js` invokes `createThermalGovernor().shouldRender`; `client/src/render/thermalGovernor.js` also has `recordFrame(frameMs)` and `getRenderScale()` with a fourth 0.55 rung. `client/src/render/index.js` independently drives `client/src/render/governor.js:createGovernor()` with evidence-based trials. **One writer per preset**: Low/mobile uses the thermal ladder only, others use existing adaptive governor only. On switch/resize reset trials; scale the result of `pixelRatioCap(...)` once. Keep CSS pixels, pointer sensitivity, HUD scale and crosshair positions invariant.
2. Pace only presentation. Keep input, fixed-step accumulator, net sends, ACKs and audio clocks current on skipped draws; preserve elapsed sim time across skips. `fpsCap` 0 = uncapped, 60 or 30 explicit ceiling, menu ≤30, hidden tab no draw. Low/mobile auto targets 60 unless explicitly limited to 30. Supply thermal samples **once per rendered frame**, excluding intentional cap waits, loading, hidden time and tab-resume gaps. Prefer actual GPU cost via `client/src/render/gpuTimer.js:createGpuTimer` when available plus CPU work (max, not sum); otherwise compare uncapped render opportunities and missed presentation deadlines. Never treat a scheduled 33.33 ms wait as a hot GPU.
3. Low ladder **1.00 → 0.85 → 0.70**, no 0.55. New thresholds: 20 consecutive samples >1.05× target budget step down once, 90 consecutive <0.80× step up once; neutral resets both, 2 s cooldown. At 0.70 still over 16.67 ms for 3 s, cap auto presentation at 30 and trim optional FX; when work stays <13 ms for 10 s, probe 60 if allowed. Never exceed a user cap. If 30 misses, remove bloom/grain, ambient dust and distant cosmetic animation first. Keep measuring simulation, stalls and shader builds: reducing resolution alone won't fix CPU hitches. Test 30/60/0, transitions, reset, cap drift, slow RAF and an unchanged command sequence.
4. **Low**: replace the current 1024 sun shadow pass with baked visibility/contact shading; disable the pass in the renderer and its warm-up variant, not just a zero-sized texture. Use the existing build-time `tools/worldAssets.mjs` → `client/src/world/lightBake.js:createBaker` / `bakeSamples` → `client/src/world/worldAsset.js` baked light attributes as the lightmap. Preserve 512 textures, normal/roughness detail, FXAA, no AO, eight bake samples, current quarter-resolution bloom only if budgeted. No live rebakes. Medium keeps 2048, 12 samples and intermediate FX. Switch `textureSize` and `aoBakeSamples` only on next world load.
5. **High/Ultra**: 2048/4096 directional shadows, 16/24 bake samples, 1024 materials. Requested `PCFSoftShadowMap` means the **soft PCF result**: the installed target is Three r187 (`package.json`); `client/src/render/index.js` explicitly selects `THREE.PCFShadowMap` because soft filtering was folded into PCF. Tune `client/src/render/shadowRig.js:createShadowRig()` and `DETAIL.shadowSoftness`, do not introduce an obsolete enum. `THREE.ACESFilmicToneMapping` and the `client/src/render/post.js` final ACES path already exist. Keep a single display transform, no second filmic pass. Verify white detail, contact edges, moving shadows and scope exposure in paired captures.
6. `client/src/materials/library.js`, `client/src/materials/shader.js`, `client/src/materials/detail.js` and `client/src/materials/surfaces/` own world response. Target exposed steel metalness 0.85–1 / roughness 0.28–0.48, paint 0 / 0.55–0.75, dry concrete 0 / 0.78–0.92, wet patches 0 / 0.25–0.42. Darken wet albedo 15–25%, break reflections with seeded mask and fine normals. Only base color uses sRGB. Bake masks once; keep grazing highlights and silhouettes readable on Low. Compare the same camera in light and shade.
7. `client/src/render/lightPool.js:createLightPool(scene, viewScene)` already uses fixed shadowless `SpotLight` slots, including point-style flashes. `client/src/fx/index.js:spawnMuzzleFlash` already calls `peers.flashLight` with tuning from `client/src/fx/muzzle.js`. Reserve one active dynamic slot for M13's steady weapon beam, prioritize own flash then nearest remote flash in the others. Low has one dynamic light: use its beam and sprite-only flashes. Preserve first-person mirrors and constant shader light counts. Prewarm scene/view/shadow/lens variants through `ctx.engine.precompile` during loading; no compilation on first effect, spawn or inspection. Reset reservations, intensities, fog and grade on exit.

### Hard budgets

| Resource | Limit and action |
|---|---|
| CONTRACT §9.4 High main passes | `ctx.engine.getStats()` scene + view ≤250 calls / 700k triangles; environment 170 (60 static + 110 props, ≤450k triangles), characters 50, view 12 (≤30k triangles), FX 10, engine 6, spare 2. Count scope separately. Sun ≤150 calls / 350k triangles; post ≤4 ms. Hold Ultra to these ceilings too. |
| FX §9.10 | ≤8 particle calls + 2 decal calls; ≤0.6 ms at 2,000 live particles. Existing `PARTICLE_BUDGET=2000`, `PARTICLE_CAPACITY=2600`, `SHELL_BUDGET=40`, `SHELL_CAPACITY=52`. `applyQuality` → `P.setLimit`, `shells.setLimit`, `decals.setLimit`. Low ≤800 particles, 16 shell budget, 64 decals; Medium 1400/28/128; High 2000/40/256; Ultra 2600/52/512. Share rather than add pools. Prioritize gameplay tells over ornamental debris. |
| HUD | Zero `backdrop-filter` including prefixed form. Zero per-frame DOM creation, transient heap objects/strings or layout reads in `update()` and helpers. Build SVG/text nodes, materials, matrices, arrays and bounded text/transform lookup tables once. Populate variable text at snapshot/event time. Only changed values invoke setters. Motion via transform/opacity. Profile warm idle **and changing** values; a flat heap after GC is insufficient. |
| Server | Fixed 60 Hz; 16.67 ms tick maximum under the agreed runner scenario. Count AI path work, PVS rays, per-recipient bytes and long ticks. Report p50/p95/p99/max and worst room count tested. |
| Delivery | **≤1,500 regular files in production `dist/` including `.br`/`.gz` siblings**. Independent of the JS/CSS, map, worker, font and sound gates in `tests/build-size.test.js`. Gate recipe in M15. |

**Gate M2**

```sh
node --test tests/render-thermal.test.js tests/engine-render.test.js tests/render-gputimer.test.js tests/render-presetswitch.test.js tests/render-warmdraw.test.js tests/environment-budget.test.js tests/environment-worldasset.test.js tests/materials-preset.test.js tests/core-app.test.js tests/core-settings.test.js
```

## M3 · Gun handling, input, impacts and foley

### Tune existing signatures, don't stack a second recoil system

`shared/weapons.js:RAW` already defines eleven distinct guns. `shared/sim/weaponSim.js:fireShot` stamps `shot.seed`, `burstIndex`, `subTick` and `fireCooldown`; `shared/ballistics.js:recoilKick(out, def, burstIndex, seed, adsProgress, crouched)` clamps the climb index, wraps the signed pattern, applies seeded jitter and ADS/crouch multipliers. Retain that function, `shotSeed`, `computeSpread` and existing firing modes. The following are **target overrides** in the existing definitions, degrees multiplied by the file's `D` once. V/H are `recoil.vertical/horizontal`; punch is `recoil.punch`. Keep other parameters including damage, RPM and reset times unless explicitly specified.

| IDs in order | V / H / punch per ID | Climb and presentation |
|---|---|---|
| `vesper`, `mantis` | 0.32 / 0.25 / 0.28; 0.55 / 0.35 / 0.48 | `[1.15,1.05,1,0.95,0.9]`; quick alternating pattern `[-0.5,0.65,-0.35,0.55,-0.65,0.3]`, mirror signs for Mantis. ADS 0.17 s. Mantis remains an automatic **secondary pistol**, with SMG-like snap. |
| `kr7`, `warden` | 0.42 / 0.16 / 0.35; 1.15 / 0.30 / 0.70 | `[1,1.16,1.32,1.05,0.98,0.95]`; retain each signed drift pattern. This is a three-shot climb, not a new burst-fire trigger. |
| `hammer`, `cinder` | 3.4 / 0.8 / 1.8; 2.9 / 0.7 / 1.6 | `[1]`; ADS spread 0.60° / 0.45°. One kick and casing per shot, never per pellet. Preserve shell insert and interruption timing. |
| `longbow`, `meridian` | 4.2 / 0.50 / 2.2; 2.1 / 0.32 / 1.1 | Keep their own actions (Meridian is a DMR), Longbow bolt pulse only on its cycle. Standing full ADS sight drift ≤0.06° at 0.22 Hz, half crouched; ease out over 120 ms. Cosmetic rig sway cannot move the reticle away from the actual ray. |
| `bulwark` | 0.46 / 0.22 / 0.42 | `[1,1.08,1.16,1.24,1.32,1.4,1.12,1.05]`; settles after round six. Keep long signed pattern. |

Leave `p9` and `judge` as controls. `client/src/game/aim.js:createAim`, `client/src/game/cameraFeel.js:createCameraFeel`, `client/src/view/recoil.js:createRecoil` and `boltPulse` separate aim, camera punch and model springs. Apply kick once to the predicted aim path; effects never write command angles twice. Compare fixed-seed shots 1/2/3/6/7/12, burst reset, moving/ADS/crouch, prediction replay and 30 vs 120 Hz presentation. Check both `classic` and `steady` aim feel.

### First-person and bindings

- `client/src/core/bindings.js:DEFAULT_BINDINGS` currently has inspect `KeyI`, team chat `KeyY`, ping `KeyT`, lean right `KeyE`, tactical `KeyF`, voice `KeyB`; `MAX_KEYS_PER_ACTION = 2`. **New defaults:** `inspect: ['KeyI','KeyY']`, `chat_team: ['KeyU']`, `ping: ['Mouse1','KeyZ']`; **new** `interact: ['KeyH']` for vending and `flashlight: ['KeyJ']` for the PvP light. Register new actions in the binding catalogue and `client/src/core/input.js` UI actions, not in the full 16-bit `BUTTON_MASK`. `E` remains lean. All prompts use the actual binding via `boundKey(ctx, action, fallback)`.
- Migrate `client/src/core/settings.js` from `SETTINGS_VERSION = 9` once. Detect old exact defaults before `cleanBindings`; move untouched team chat first only when U is free, assign Y only if unused, then replace untouched ping if both new codes are free. On conflict preserve the user's mapping including intentional empty lists; retain old T if necessary. Test versioned load twice, reset, conflict UI, chat focus, pointer lock, touch and pad. Update the explicit old `KeyT` expectation in `tests/context-ping.test.js` **with** old-settings coverage. No middle-button autoscroll while playing.
- Reuse `client/src/view/index.js` inspect and `ctx.viewmodel.isInspecting()` / `cancelInspect()`; test cancellation by ADS, reload, switch, down, death and replay. `client/src/core/input.js` already consumes the fire press that cancels inspect until release. Preserve that behavior. In `client/src/view/layers.js` blend normalized local strafe toward ±2° roll and sprint toward 3° inward roll (90 ms half-life), 20% strength at ADS. Reuse `landingDip(speed)` in `client/src/game/cameraFeel.js`; clamp additional model compression to 0.045 m, recover in 180 ms. Do not double camera landing, clipping, or recoil. Use the existing configurable enemy rim in `client/src/entities/remotePlayers.js`, depth-tested only; respect `off` and color choices.

### Surface truth and pools

`shared/materials.js` already supplies `getSurface(id)`, `getSurfaceByIndex(index)`, `SURFACE_LIST`, footstep and impact classes. Read the crossed surface index, not mesh color or a second material taxonomy. `client/src/audio/mix.js:footstepClass`, `impactClassByIndex`, `groundKind` and `client/src/audio/wiring.js` map movement, hits and delayed casing contacts. Use the same floor query (`world.groundAt(x,y,z,6,hit)`) for local/remote steps; explicit fallback concrete. Fix mis-tagged map surfaces at authoring time.

| Surface examples | Step / impact / casing | High/Ultra burst before quality scaling |
|---|---|---|
| `concrete`, `concrete_dark` | concrete / stone / hard | 8 chips, 3 dust puffs |
| `metal_plate`, `steel_plate` | metal / metal / metal | 10 short directional sparks, 2 flecks |
| `gravel`, `quarry_gravel` | gravel / dirt / soft | 7 small aggregate pieces, 3 low dust puffs |
| `wood_planks`, `wood_crate` | wood / wood / wood | 7 elongated splinters, 2 pale puffs |

`client/src/fx/events.js:wireEvents` already routes shots, including delayed ejection. `client/src/fx/index.js:spawnImpact(impact, weaponId)` / `spawnShell(x,y,z,dx,dy,dz,shellType)` feed `client/src/fx/decals.js`, `client/src/fx/emitters.js` and `client/src/fx/shells.js:createShells(ctx, capacity)` (instanced brass/hulls). Respect `shell`, `ejectOn`, `cycleDelay`, `none`, distance, `particleScale` and shell sound limits. A server echo never doubles a predicted casing. `client/src/audio/recordedOnly.js` explicitly cuts soft casing sounds: use the quiet existing fallback policy or add a licensed approved soft recording before removing the cut; never substitute a hard metal clank. Check visible gravel scatter versus concrete and remote impacts behind the listener.

**Gate M3**

```sh
node --test tests/shared-weapons.test.js tests/sim-weapons.test.js tests/sim-determinism.test.js tests/netplay-aim.test.js tests/netplay-gunfeel.test.js tests/netplay-camera.test.js tests/core-input.test.js tests/core-settings.test.js tests/input-devices.test.js tests/context-ping.test.js tests/viewmodel-rig.test.js tests/fx-events.test.js tests/audio-foley.test.js tests/audio-world.test.js
```

## M4 · One downed state, from simulation to replay

Applies to Classic, Demolition, Stronghold and later Graveyard; no down state in Deathmatch. Preserve `server/combat.js:applyDamage` → `server/revive.js:dropsOnLethal(match,victim,cause,zone)` → `dropPlayer(match,victim,byId,cause,sx,sy,sz)`. Further damage uses `finishDowned`, departure uses `bleedOutOnLeave`. Death credit belongs to the finisher or original dropper. Preserve PvP instant elimination on a lethal headshot, knife, fall, world or bomb; any headshot finishes a downed player. PvP remains once per life.

1. `shared/constants.js`: change `DOWNED_BLEED_MS` **12000 → 15000** in every revive mode. Keep `DOWNED_HEALTH=30`, `REVIVED_HEALTH=40`, `REVIVE_MS=3500`, `REVIVE_RADIUS_M=2` and `server/bomb.js:SAME_FLOOR_TOLERANCE=2`. Add **new** `DOWNED_SPEED=1.2`, `DOWNED_EYE=0.55`, `DOWNED_HULL=0.72`. `shared/playerState.js:downPlayerState` already stops sprint, slide, mantle and lean and draws slot 1. Also clear horizontal carry and buffered traversal, keep vertical velocity/gravity. `undownPlayerState` returns to slot 0 with no invulnerability.
2. Extend `shared/sim/playerSim.js:DOWNED_BUTTONS` with `BUTTON.FORWARD | BUTTON.BACK | BUTTON.LEFT | BUTTON.RIGHT` alongside FIRE, ADS and RELOAD. Keep the existing scratch cmd, forced CROUCH and slot 1; ignore jump, sprint, lean, melee, equipment and swaps. In `shared/sim/movement.js:stepMovement`, override normal weapon/ADS/speed bonuses after choosing movement target; normalize diagonals and clamp commanded horizontal velocity to 1.2 before `world.moveBox`. Keep collision, steps and falling; suppress automatic vault/mantle. At speed, 60 unobstructed ticks move 1.20 m ±0.01, straight or diagonal. No regeneration (`server/matchPlayers.js:stepRegenAndRespawn`).
3. `shared/pose.js`: add optional `downed=false` to `eyeHeight(crouchT, downed)`, `hullHeight(crouched, downed)` and `hitboxLayout(out,crouchT,downed)`. Pass state through `getEyePos`, `headHeight`, `chestHeight`, `zoneCenter`, movement sweep, PVS, shot and melee origins. Use a **new** prone layout, `legsTop=0.20, torsoTop=0.42, headY=0.55` with `HITBOX.HEAD_RADIUS=0.16`. Align body with yaw: prone torso along the ground extending 0.45 m behind the eyes, legs another 0.45 m back. Implement oriented prone torso/leg capsules in `shared/sim/hitboxes.js:rayVsPlayer` via a trailing optional downed flag; broaden `rayNearPlayer` accordingly. Keep the head anchored to the collision centre, tuck limbs at walls. Reuse the same extents for visible pose and queries. No fake standing head above a prone player.
4. Keep `PFLAG.DOWNED` on public rows and `PlayerState.downed` on self. In `server/history.js:History.record/sample` add a parallel per-slot down bit, sample at/before the rewind time without interpolating across the transition. Carry it through `server/combat.js:gatherTargets`, ballistic/melee queries, `shared/sim/posture.js`, bot sight/aim and offline hits. At revive require clearance for the **crouched** hull above the prone hull via `world.overlapBox`; if blocked pause the final tick and indicate “CRAWL CLEAR”. Resume crouched until `canStand` succeeds. No popping through ceilings.
5. Fix eye consumers `client/src/game/localPlayer.js`, `client/src/game/cameraRig.js`, `client/src/game/replay.js`. Remote state is flags in `client/src/game/interp.js`; `client/src/entities/remotePlayers.js` passes `view` to `client/src/models/character/animator.js:createAnimator(soldier)` → `setPose(view)` / `update(dt)`. Detect the bit in live and replay; lower pelvis, rotate chest toward ground, elbows support a raised sidearm, alternating knee/elbow crawl phase by horizontal travel, still when stopped. Keep muzzle, head model and hit proxies coincident within 0.08 m at rest and moving. Reset on revive, death, pool reuse and seek.
6. `server/revive.js:stepRevives(match)` already runs after players and projectiles. It auto-channels on proximity, no use command. Preserve lowest eligible ID, sticky owner, paused progress outside range, transfer on incapacitation/leave, no progress after bleed expiry, `revivePlayer(match,victim,reviver)` clearing damage logs and granting one revive. **Do not fake progress** by adding `S.dt` in `client/src/ui/hud/revive.js`. Replicate below. At 2.5 m show the touch assist; 2.0 m is the channel, tested at 1.99/2.00/2.01. Never prompt for an unbound E.

**Exact M4 type edits** (`shared/types.js` and CONTRACT §3). Replace the `PlayerState.downed` line; add the following typedef before `Snapshot`'s comment and the last property to `Snapshot`, respectively:

```js
 * @property {boolean} downed         prone with slot 1; only the server drops, revives or finishes
```

```js
/** @typedef {{id:number, by:number, bleedEndsAt:number, reviveBy:number, reviveMs:number, blocked:boolean}} ReviveChannel */
```

```js
 * @property {ReviveChannel[]} revives  own team only, empty when nobody is down
```

**New §4.5 extension** `SNAP_REVIVES=16`. After optional `bomb`, before event bytes, write only when nonempty: `uv(count)` then ascending victim ID rows of six unsigned varints `[id,downBy,round(bleedAt),reviveBy,floor(reviveMs),blocked?1:0]`. Use `p.state.team` of the recipient and target; absent flag means `[]`, not “keep previous”. Max `MAX_PLAYERS`, IDs unique, 0 for absent owner, progress 0..3500. No spatial information on enemies. Feed `client/src/game/serverEvents.js` → `game.getDownState(id)` after applying snapshot events; the full list heals a missed `down` or late join. Keep `down` (33) / `revived` (34) for edges and credit.

**All extension flags M4/M5/M8 use this checklist:** `server/snapshot.js:sendSnapshots` must set or clear each `_cur` field for **every** socket. In `shared/protocol.js` implement `writeSnapshot`, `createSnapshotReader`'s `readFrame` and `last` byte counts, `encodeSnapshot` for full/test frames and `decodeSnapshot` together. Existing decoded array ends `scores` [14], `bomb` [15]; append `revives` [16], `control` [17], `zombies` [18] in that order as implemented. On the **binary wire** all three blocks follow bomb and precede `w.bytes(events)`. They are complete, not baseline deltas; never retain a recipient's extension in the next recipient's frame. Keep `PUBLIC_ROW=10`, `SCORE_ROW=7`, `BOMB_ROW=12`, existing table order/ACK semantics. Reject unknown flags, invalid lengths/enums, non-finite values, truncation and trailing bytes before committing a frame. Test full, delta, missing baseline, repeated ACK, socket replacement, two recipients and absence following presence. Apply §3 sync after each milestone.

**Gate M4**

```sh
node --test tests/shared-contract.test.js tests/shared-state.test.js tests/shared-snapshot-wire.test.js tests/server-snapshot.test.js tests/server-revive.test.js tests/server-demolition.test.js tests/server-stronghold.test.js tests/sim-movement.test.js tests/sim-traversal.test.js tests/sim-hitboxes.test.js tests/sim-weapons.test.js tests/netplay-prediction.test.js tests/netplay-hitbox-pose.test.js tests/characters-hitbox-sync.test.js tests/characters-animator.test.js
```

## M5 · Objectives, radial actions and team vocals

### Fix the data before animating

**Demolition.** `server/bomb.js:stepBomb` and `bombInfo(match)` own pickup, plant, pause, kit-adjusted defuse and explosion. `client/src/entities/bombMarker.js:createBombMarker(ctx,getMapDef)` already has a base, spire, three fins, energy ring, site walls/pylons, blast dome, pillar and ring. `plantedAt` only returns a planted point. Add an independent planting pose at the visible carrier's floor position while `state==='carried' && plantMs>0`; if the carrier isn't replicated use the site cue, not an inferred enemy point. Clamp `p=plantMs/plantMaxMs`; ease fins outward 0→55° over p=0..0.6, spire height 0.25→1 over 0.35..1. Pause with the progress and fold on cancellation/drop. Snap the armed base to authoritative `x,y,z`. Align a static hazard-chevron decal to `mapDef.sites[0]`. Keep the letter A visible from the approach.

While planted and `defuseBy>0` **and** `defuseMs` advances, pulse the ring and emit 3–5 scaled sparks at most every 100 ms, pausing on stalled progress. On `bombexplode` once per stamped event: core flash 0–70 ms, existing dome/ring 0–450 ms, pillar and scaled rising embers 80–1000 ms, distance-attenuated camera trauma 180 ms. Suppress duplicate predicted/replay effects. No FX can affect blast radius or score.

**Stronghold.** `server/modes/stronghold.js:step` computes local `holder`, `alpha`, `bravo` but `siteInfo(match)` and `client/src/game/serverEvents.js` currently send rotation only. `client/src/entities/siteMarker.js` already reads `site.holder` and `site.contested`; supply them. Save holder and `alpha>0 && bravo>0` **before** the no-holder return; reset on switch. Preserve floor checks, standing-only scoring, `HARDPOINT_MS=60000`, `HARDPOINT_WARN_MS=10000`, active site scoring throughout warning, `sitechange` (32) for rotation.

Exact M5 §3 edits: append these two lines to `SiteInfo`, the third to `Snapshot`:

```js
 * @property {TeamId} holder        0 when empty or contested
 * @property {boolean} contested    both teams standing inside on this floor
```

```js
 * @property {{holder:TeamId, contested:boolean}|null} control  Stronghold only
```

**New** `SNAP_CONTROL=32`, one `u8` in M4 order: 0 empty, 1 ALPHA, 2 BRAVO, 3 contested (decode holder 0), absent → `null`. Merge after `sitechange`, seed from `MatchInfo.site`, reset on exit. Use `game.getSiteState()` in `client/src/ui/hud/site.js` and `siteMarkerPlan(site)` in `client/src/entities/siteMarker.js`. Keep existing neutral amber / friendly cyan / hostile red / contested pulse, smoothly blend over 160 ms; pair with text/pattern, not color alone. While `inRelocation`, point three pooled ground chevrons toward centre of `nextMin,nextMax` from active centre, phase sweep every 1.2 s, hide on switch. Check occlusion and stepped floors, losing the site, both sides' color mapping and warning at exactly 10 s.

### One radial widget and no hot-path churn

- **New** `createActionGauge(parent)` in `client/src/ui/hud/objective.js` beside `createBearing`. Return `set(action,progress,remainingTenths,paused)` and `reset()`. Use `h`, `svg`, `textCell`, `styleCell`, `flag`, `opacityCell` from `client/src/ui/hud/util.js`. Build a 64×64 SVG, centre (32,32), r=26, stroke 4, dark track, 12 fixed ticks, two clipped half-rings rotating 0..180° each. Use precomputed degree transforms at 201 progress steps; no per-frame rewriting path/dash strings. Add segmented tactical plate, key or **AUTO** and tenths text below crosshair. `role="progressbar"` with accessible name and changed-only `aria-valuenow`; announce transitions, not every tenth. Reduced motion freezes decorative scans/pulses, not timing.
- `client/src/ui/hud/bomb.js:bombBars(bomb,_localId,serverNow)` currently returns fresh objects: give it a reusable output in the frame path. `p=clamp01(elapsed/max)` using plant or kit-aware defuse max; tenths `ceil(max(0,max-elapsed)/100)`. `client/src/ui/hud/revive.js` uses M4 rows: reviving `reviveMs/REVIVE_MS`, bleedout remaining `clamp01((bleedEndsAt-game.getServerTime())/DOWNED_BLEED_MS)`. Show only one primary channel: self bleedout > own revive > defuse > plant. Keep planted fuse separate. `DEFUSING · 2.4s`, `REVIVING KIRA · 1.8s`, `BLEEDOUT · 11.2s`. Show paused progress without counting down; only server events signal completion. Style in `client/src/ui/hud/hudBomb.css` and the shared HUD sheet `client/src/ui/hud/hud.css`.
- Preallocate one `+ REVIVE · 9M` pin per possible ally. Use `Vector3.project(camera)` on reused vectors, not `camera.project`; reject nonpositive forward dot/out-of-frustum, clamp to safe HUD bounds, update distance by whole metre. Only downed teammates can show through fog. Build/clear on match, viewport and spectator changes. `client/src/ui/hud/index.js:hasRevive` needs the new mode at M8.

**Exact token patterns** for existing and new sheets. `tests/type-system.test.js` examines HUD, shell and `client/src/ui/styles`. HUD sizes are `hud-l`, `hud-m`, `text`, `label`; shell `title`, `item`, `text`, `label`. Inherit tabular figures, use `font-stretch` for Archivo widths. No raw font size, shorthand, family, weight, tracking or leading. Do not redefine root scales. `44px` is a touch minimum, not a font size.

```css
.hud-action__label {
  font-family: var(--bl-font-display);
  font-size: var(--bl-size-label);
  font-stretch: var(--bl-width-item);
  font-weight: var(--bl-weight-label);
  letter-spacing: var(--bl-track-label);
  line-height: var(--bl-leading-line);
  color: var(--bl-color-text);
}
.hud-action__time {
  font-family: var(--bl-font-display);
  font-size: var(--bl-size-hud-m);
  font-stretch: var(--bl-width-num);
  font-weight: var(--bl-weight-num);
  letter-spacing: var(--bl-track-text);
  line-height: var(--bl-leading-title);
  font-variant-numeric: tabular-nums;
}
.sh-vending__item {
  font-family: var(--bl-font-display);
  font-size: var(--bl-size-item);
  font-stretch: var(--bl-width-item);
  font-weight: var(--bl-weight-item);
  letter-spacing: var(--bl-track-item);
  line-height: var(--bl-leading-line);
  text-transform: uppercase;
  min-height: 44px;
}
.sh-vending__description {
  font-family: var(--bl-font-body);
  font-size: var(--bl-size-text);
  font-stretch: var(--bl-width-text);
  font-weight: var(--bl-weight-text);
  letter-spacing: var(--bl-track-text);
  line-height: var(--bl-leading-text);
}
```

### Audio contract, every mode where the action occurs

`client/src/audio/wiring.js` already has `VOICE_STREAKS`, `VOICE_ANNOUNCES`, `STREAK_SOUNDS`. Extend `client/src/audio/recordedOnly.js:VOICE_IDS`, `client/src/audio/bank.js` and the existing playback graph. `client/src/audio/sampleFiles.js:SAMPLE_FILES` is **generated**: use `tools/sfx/recipes.mjs` and `tools/sfx/build.mjs`, never hand-edit hashes. Reuse licensed sounds or project-owned recordings (Opus WebM and MP3 in `client/public/audio/`, register every file, keep source/license evidence). Missing approved clip → same caption and an existing UI cue, no crash in headless/muted/locked audio; caption-only is not a completed voice deliverable. Never use a remote speech service or open the microphone.

| Confirmed transition | Exact callouts and audience |
|---|---|
| `down`, first positive owned revive progress, `revived` | “I'm down! Need a hand!”, “Got you—stay in the fight!”, “Back on my feet!” to subject/team, positional at speaker |
| `bombplanted`, first advancing defender channel, `bombdefused` | “Spike planted!”, “They're defusing!” (attackers), “Defuse complete!” |
| Holder acquired, contested rising edge, `sitechange.warn` | “Zone secured!” to holder's side, “Zone contested—push in!”, “New hardpoint in 10!” |
| Confirmed rapid kills 2 / 3 / 4 / 5+ | “Double kill!”, “Triple kill!”, “Quad kill!”, “Rampage!” local, one stinger per threshold, ceiling once per chain |

Use **new** `ACTION_CUE: 'audio:action',` in `shared/events.js` and CONTRACT §8 row ``| `ACTION_CUE` | `audio:action` | `{id,by,x,y,z}` | game | audio, hud | SRV |``. Emit from `client/src/game/serverEvents.js` on edges, never by polling visible UI. Suppress initial-state catchup, old snapshots and live callouts during replay. Dedupe by match/tick/type/actor, repeat contested at most once per 3 s, one spoken line at a time; danger > revive > objective > streak. Obey mute, effects volume, subtitles and reduced motion. Check left/right positioning, cancellation on map changes and no repeated line at 30 snapshots/s.

**Gate M5**

```sh
node --test tests/shared-contract.test.js tests/shared-events.test.js tests/shared-snapshot-wire.test.js tests/server-demolition.test.js tests/server-hardpoint.test.js tests/server-stronghold.test.js tests/objective-markers.test.js tests/bomb-legibility.test.js tests/hud-objectives.test.js tests/hud-widgets.test.js tests/type-system.test.js tests/audio-voice.test.js tests/audio-recorded-only.test.js tests/audio-samples.test.js tests/audio-streak-ladder.test.js
```

## M6 · Tactical pings, Killcam and Play of the Match

**Ping path exists.** M3 bindings, pad D-pad right and touch → `EV.INPUT_ACTION` → `client/src/game/index.js:getPingPoint(out)` → `client/src/game/session.js` → `C2S.CONTEXT_PING` (`contextPing`, `{x,y,z}` rounded to centimetre precision in metres). `C2S.PING` is the hot RTT probe and must keep `clientTime`. Retain `shared/protocol.js:validateClientMessage`, `server/validate.js:validateMessage`, `server/gateway.js` and `server/connection.js:PING_LIMIT` (burst 2, one per 2 s). Server does not accept `kind`, labels or target IDs from clients.

- `server/roomManager.js:handle` → `server/room.js:contextPing` → `server/matchPlayers.js:resolveContextPing`. Require a live entity; keep `shared/ping.js:clampPingPoint` (80 m, map bounds). Clip to first solid along the server eye→request segment; classify within `PING_ENEMY_M=3` using server positions and unobstructed sight, deterministic priority `revive` (downed teammate), `enemy` (hostile player or visible AI), `defend` (active site), `loot` (ammo or vendor), else existing `point`. Never reveal a culled enemy, unrevealed Phantom or unobserved spawn. Return static coordinates, never tracking a moving player. Relay `S2C.CONTEXT_PING {by,name,x,y,z,kind}` to same side including sender. In FFA `TEAM.NONE` currently matches everyone: make pings self-only. Offline Training stays local only.
- Update `session.js`'s current enemy/point narrowing, `shared/ping.js:pingLabel/pingLine`, `client/src/entities/pingMarker.js:createPingMarker`, `client/src/ui/hud/ping.js` and `client/src/ui/hud/minimap.js`. Keep 6 s world, 4 s minimap, 3 s text, existing reduced through-wall opacity and one radio chirp. Show glyph and distance `18M`; prewarm 16 entries, cache digit sprites/labels at receipt, remove `find` closure and object creation from marker update. Test input remaps, expiry, wall clamp, FFA isolation, hostile information and marker cleanup after leaving.

**Replay path exists.** `client/src/game/replayClip.js` currently has `KILLCAM.WINDOW=2.3`, `SLOW_SPAN=0.35`, `SLOW=0.45`. Change `chooseClip`, `buildTimeline` and `sampleTimeline` together. Target **3.5 wall seconds of playback at 0.65×** = 2,275 ms source ending on the decisive moment. Use `WINDOW=2.275`, `SLOW_SPAN=2.275`, `SLOW=0.65`, `LEAD=0.30`, `CUT=0.10`. For regular deaths omit the extra freeze on a full window (last frame may hold in remaining respawn slack). `RESPAWN_DELAY=4` s is authoritative: interrupt on spawn, skip, leave, disabled Killcam or input to the loadout board. Trim missing history at spawn; clips <0.6 source seconds get the existing card. Keep the longer frag throw context at 1× before the slowed portion only when wall time permits. Preserve world/self fallback.

`client/src/game/potm.js:createPotmTracker`, `scoreChain`, `better`, `momentWords` already select highlights. Keep the winning chain and earlier necessary lead at 1×, end with the same 2,275 ms slowed segment; if no eligible chain use last eligible elimination with recorded POV. Respect `POTM_SHOW.MAX_WALL=12` including hold/title/outro, shorten lead first. Extend `client/src/ui/hud/killcam.js`'s existing `POTM_TITLE` card: **PLAY OF THE MATCH · KIRA · TRIPLE KILL** with name from the captured roster and accurate chain label. Escape user text via text nodes. No invented replay when the subject was culled. Preserve `client/src/game/killcam.js`, `client/src/game/replayRecorder.js`, `client/src/game/replay.js`, `client/src/audio/killcam.js` and `client/src/fx/events.js` event alignment on the timeline, one dispatch per crossing. `client/src/game/slowmo.js` is the separate outcome beat; never multiply the replay rate twice. Test held skip vs fresh press, seek/low FPS, spectator, resuming audio, privacy and post-match handoff. M14 extends replay for co-op.

**Gate M6**

```sh
node --test tests/context-ping.test.js tests/server-abuse.test.js tests/netplay-net.test.js tests/netplay-killcam-clip.test.js tests/netplay-killcam-recorder.test.js tests/netplay-killcam-replay.test.js tests/netplay-killcam.test.js tests/netplay-potm.test.js tests/netplay-potm-play.test.js tests/integration-potm-botmatch.test.js tests/hud-killcam.test.js tests/slowmo.test.js tests/game-spectator-cams.test.js
```

## M7 · Persistent rewards without duplicate grants

`server/matchReport.js:buildMatchReport(match,wallMs)` currently requires a body, connected final participant and ≥`COUNTED_MATCH_MIN_MS` (120,000 ms) of live presence. Keep this rule for every online mode, including co-op. No credit for Training, idle spectators without a body, early leave or reconnecting tabs as extra people. Use `server/accounts/index.js:recordMatch(report)`'s per-person grouping, best tally, transaction, `recordOne` savepoint and post-commit `S2C.PROGRESS` + profile push; never use browser `matchCount()` as entitlement.

1. Append **new migration 4** to `server/accounts/migrations.js:MIGRATIONS` (recheck latest at merge). Use the actual `profiles.id`. A process-local `matchId` restarts: **new** `match.recordKey` from Node `randomUUID()` once on match creation, copied into every report/retry, server-only. Add prepared operations in `server/accounts/store.js` for these tables:

```sql
CREATE TABLE match_receipts (
  profile_id INTEGER NOT NULL REFERENCES profiles(id),
  record_key TEXT NOT NULL,
  PRIMARY KEY (profile_id, record_key)
);
CREATE TABLE supply_unlocks (
  profile_id INTEGER NOT NULL REFERENCES profiles(id),
  unlock_id TEXT NOT NULL,
  PRIMARY KEY (profile_id, unlock_id)
);
```

2. After resolving a persistent profile, before changing totals, insert receipt `ON CONFLICT DO NOTHING`; no change means skip all duplicate credit and notifications. Same savepoint as XP, matches, `store.addWeaponKills` and grants. No writes on dry-run or degraded database. On account merge union receipts and unlocks before retiring guest, use the existing kill merge once. Merging itself never rolls a drop. Test rollback after receipt insertion, duplicate reports, concurrent tabs, guest upgrade, restart, profile deletion and no store.
3. Every **third counted match**, `tally.counted && (row.matches+1)%3===0`, choose uniformly with server `randomInt(pool.length)` among `shared/progression.js:UNLOCKS` of kind `camo`, `card` or `title` above **post-award level**, not already owned. No equipment, slots, XP advantage or paid rerolls. Persist before revealing. If exhausted, reveal “Collection complete” without a fake grant. `ProfileView.owned` is level grants ∪ stored grants. Use this same entitlement in equipped-item sanitation, explicit equip checks, loadout and profile screens. Leveling into a supply item never duplicates a reveal. Show next drop as `3 - matches % 3` after commit.
4. `store.weaponKills(id)` already reads `weapon_kills`. For each gun derive highest tier from committed totals **50 bronze, 150 silver, 500 gold**; 0 below 50. Ignore knife, frag, world and other non-gun causes. Crossing many tiers in one report reveals the highest once. Make a weapon-specific badge and title line (`KR-7 · Gold`), distinct from account level badges. Never allow arbitrary `equip` strings. Confirm the new title line is displayed from the derived tier; it does not grant an unrelated catalogue title.
5. `client/src/ui/shell/panelProfile.js:createProfilePanel`, `client/src/ui/shell/screenPostmatch.js:createPostmatchScreen`, `client/src/ui/shell/rewardTimeline.js` and `client/src/ui/shell/unlockReveal.js`: show a 0.25 s lid lift, 0.35 s reveal, persistent result; one Skip dismisses animation, never the reward. Reduced motion shows the final item immediately. Restore focus, avoid blocking Play Again and handle either arrival order of `PROGRESS` and profile.

**Exact M7 §3 edits.** Replace `ProfileView.owned` and insert the following property there:

```js
 * @property {string[]} owned   usable level and supply unlock ids
 * @property {Array<{weapon:WeaponId, kills:number, tier:0|1|2|3}>} mastery
```

Append to `MatchProgress` (send `null` or `[]` as appropriate):

```js
 * @property {{unlockId:string, exhausted:boolean}|null} supplyDrop
 * @property {Array<{weapon:WeaponId, tier:1|2|3}>} masteryGained
```

**Gate M7** — also run M15's build, full suite and existing four-mode browser checks here. Fix regressions before moving to the co-op track. Record the measured hardware status separately.

```sh
node --test tests/shared-contract.test.js tests/shared-progression.test.js tests/server-accounts-store.test.js tests/server-accounts-record.test.js tests/server-accounts-service.test.js tests/server-accounts-wire.test.js tests/server-accounts-rules.test.js tests/server-progression.test.js tests/uishell-profile-panel.test.js tests/uishell-rewards.test.js tests/uishell-postmatch-xp.test.js tests/uishell-frame-fit.test.js
```

## M8 · Graveyard contracts and integration boundary

**One mode, one map, one to four survivors, endless waves until wipe.** Mode ID `zombies`, display name `Graveyard`, map ID `graveyard`. Private room only, solo start allowed. No fifth Quick Play pool. Humans are `TEAM.ALPHA`. AI have logical faction BRAVO but are **not** connections, room records, PvP bots, `MatchPlayer`s or score rows. Current `MAX_PLAYERS=12`, `server/history.js` reserves `MAX_PLAYERS+4` slots and `client/src/game/replayRecorder.js` has `MAX_ROWS=13`. Do not inflate those shared budgets to fit 18 enemies.

Define/round-trip the protocol here; keep the mode inaccessible until M9–M14 all pass. Introduce the mode behind a **new** server enable switch `ENABLE_GRAVEYARD=1` (off by default during development). Advertise a boolean `graveyard` on the existing `S2C.WELCOME` cold object, default false if missing. Check the switch at creation, lobby mode change and start. Accept no dangling fallback to Classic for an unavailable mode. Keep `C2S.QUICK_PLAY` restricted to `QUICK_PLAY_MODES`. Never replace competitive rosters, AI budgets or weapons to make a prototype run.

### Exact new/replacement constants in `shared/constants.js`

Replace existing mode lists in place. Add the new plain-data exports. The integer **order** of kinds, cue names and item IDs is a wire contract; append only after first release.

```js
export const MODE = Object.freeze({ CLASSIC: 'tdm', DEATHMATCH: 'ffa', DEMOLITION: 'bomb', STRONGHOLD: 'sitehold', ZOMBIES: 'zombies' });
export const MODE_IDS = Object.freeze(['tdm', 'ffa', 'bomb', 'sitehold', 'zombies']);
export const MODE_NAMES = Object.freeze({ tdm: 'Classic', ffa: 'Deathmatch', bomb: 'Demolition', sitehold: 'Stronghold', zombies: 'Graveyard' });
export const MODE_TEAM_SIZE = Object.freeze({ tdm: 6, ffa: 0, bomb: 5, sitehold: 5, zombies: 4 });
export const ZOMBIE_KIND = Object.freeze({
  SHAMBLER: 'shambler', SPRINTER: 'sprinter', BLOATER: 'bloater',
  PHANTOM: 'phantom', SCREAMER: 'screamer', UNDERTAKER: 'undertaker',
});
export const ZOMBIE_KINDS = Object.freeze(Object.values(ZOMBIE_KIND));
export const ZOMBIE_CAP = 18;
export const ZOMBIE_CUES = Object.freeze([
  'sprinter_shriek', 'screamer_sonic', 'slam_warn', 'slam', 'cryo', 'hydra_hit',
  'nuke_siren', 'nuke', 'zkill', 'zhit', 'claw', 'purchase', 'grave_warn',
]);
export const PERK_BIT = Object.freeze({
  UV_LIGHT: 1, OVERKILL: 2, TITAN_TONIC: 4, OVERCLOCK: 8,
  PHANTOM_SODA: 16, HELLFIRE: 32, CRYO_SURGE: 64,
});
```

`maxPlayersFor(mode)` must return **4**, not `size*2`, for zombies; `isTeamMode` returns true. Extend `SCORE_LIMITS` with `zombies: [0]` (freeze like adjacent lists), `DEFAULT_SCORE_LIMIT` and `DEFAULT_TIME_LIMIT_BY_MODE` with `zombies: 0`. `applyRoomSettings` handles these sentinels in a dedicated branch; do not admit 0 to ordinary `TIME_LIMITS`. Keep `rounds` at `DEFAULT_DEMOLITION_ROUNDS` as an unused settings field, live round 0. `QUICK_PLAY_MODES` and `client/src/core/homeMode.js:HOME_MODES` keep their original four IDs.

### Exact shared typedef blocks — apply with their readers and writers

Replace `ModeId`, `WeaponId`, `CauseId` respectively. Implement the Hydra catalogue append in M12 in the same coordinated protocol release. `zombie` is the damage cause; the kind belongs to the independent entity row. There is no `PlayerSnapshot` typedef.

```js
/** @typedef {'tdm'|'ffa'|'bomb'|'sitehold'|'zombies'} ModeId */
/** @typedef {'kr7'|'warden'|'vesper'|'hammer'|'longbow'|'bulwark'|'p9'|'judge'|'meridian'|'cinder'|'mantis'|'hydra'} WeaponId */
/** @typedef {WeaponId|'knife'|'frag'|'fall'|'world'|'prop'|'bomb'|'zombie'} CauseId  what dealt damage / killed */
```

Insert before `MatchInfo`'s comment in `shared/types.js`, mirror into §3 via M0. These are **decoded** shapes, not trusted request bodies:

```js
/** @typedef {'shambler'|'sprinter'|'bloater'|'phantom'|'screamer'|'undertaker'} ZombieKind */
/** @typedef {'vending_perks'|'vending_arsenal'|'vending_utility'|'vending_nuke'} MachineId */
/** @typedef {'uv_light'|'overkill'|'titan_tonic'|'overclock'|'phantom_soda'|'hellfire'|'cryo_surge'|'hydra'|'ammo'|'mystery_crate'|'tactical_nuke'} VendingItemId */
/** @typedef {{t:'vendingBuy', matchId:number, requestId:number, machineId:MachineId, itemId:VendingItemId}} VendingBuyMsg */
/** @typedef {{t:'vendingResult', matchId:number, requestId:number, code:'ok'|'state'|'range'|'funds'|'owned'|'busy'|'invalid'|'stale', granted:string, scrap:number}} VendingResultMsg */
/** @typedef {{id:number, zombieKind:ZombieKind, x:number, y:number, z:number, yaw:number, hp:number, flags:number, actionUntil:number}} ZombieView */
/** @typedef {{id:number, perks:number, scrap:number, kills:number, headshots:number, revives:number}} SurvivorRow */
/** @typedef {{id:number, x:number, y:number, z:number, until:number}} SporeView */
/** @typedef {{id:number, owner:number, x:number, y:number, z:number}} RocketView */
/** @typedef {{id:number, tick:number, code:number, entity:number, by:number, x:number, y:number, z:number, value:number}} ZombieCue */
/** @typedef {{wave:number, intermissionMs:number, remaining:number, nukeAt:number, bossHp:number, bossMaxHp:number}} WaveInfo */
/**
 * @typedef {Object} ZombiesState
 * @property {WaveInfo} waveInfo
 * @property {number} viewId  survivor whose viewpoint determines relevance, 0 if none
 * @property {SurvivorRow[]} survivors
 * @property {ZombieView[]} enemies
 * @property {SporeView[]} clouds
 * @property {RocketView[]} rockets
 * @property {ZombieCue[]} cues
 */
/** @typedef {{waveReached:number, survivalMs:number, eliminated:number, revives:number, survivors:SurvivorRow[]}} SurvivalResult */
```

Exact edits inside existing typedefs. Each comment below is an **instruction outside the type**, not text to insert. Keep all unrelated properties in place.

```js
// MatchInfo: append after site (match.getInfo() is shared by all recipients)
 * @property {WaveInfo|null} zombies  public header only, never unfiltered actors
// Snapshot: append after control
 * @property {ZombiesState|null} zombies  per-recipient, null outside Graveyard
// PlayerState: replace health, weapons and slot; append perks immediately after downed
 * @property {number} health          0..100, up to 150 with Titan Tonic; float during regen
 * @property {[WeaponId, WeaponId]} weapons  slot 0 primary, 1 sidearm or Overkill primary while standing
 * @property {0|1|2} slot             active gun slot or KNIFE_SLOT (2)
 * @property {number} perks           server-issued PERK_BIT mask, zero outside Graveyard
// PublicPlayerState: replace health
 * @property {number} health  integer 0..150
// MatchResult: replace reason; append zombies
 * @property {'score'|'time'|'forfeit'|'wipe'} reason
 * @property {SurvivalResult|null} zombies  final co-op totals, null in PvP
// MatchTally: append
 * @property {number} [wavesCleared]  completed Graveyard waves witnessed alive or spectating after elimination
// XpLine: replace key
 * @property {'kills'|'assists'|'win'|'complete'|'firstOfDay'|'streak'|'challenge'|'dailySet'|'confirms'|'denies'|'bounty'|'revive'|'waves'} key
```

Append `['perks', 'n', 0]` after `['downed', 'b', false]` in `shared/playerState.js:PLAYER_STATE_FIELDS`. `packPlayerState`/`unpackPlayerState` handle scalars already. Add this literal §4.5 row and replace the total:

```text
| 74 | `perks` | `n` |
Total wire length: 75 elements.
```

Test creation, clone/copy, spawn reset and reconcile each bit including mask 127. Survivor score rows carry public perks and scrap; `self.perks` is prediction truth, local scrap is `survivors` by local ID. Never copy a private wallet into shared `Match.getInfo()`. `shared/playerState.js:resetForSpawn` overwrites defaults; restore from the match ledger at the M10 spawn hook **before** `emitSpawn`. A saved loadout, hello, room setting or input cannot set perks.

### Exact §4.5 extension: new `SNAP_ZOMBIES=64`

Use the M4 writer/reader order. Encode the complete bounded block, even with no visible actors; no baseline inheritance. `shared/wire.js` has `uv` for counts/nonnegative integers and `num` for signed numbers. Use `qPos`/`uPos` and `qAng`/`uAng` from inside `shared/protocol.js`, metres↔centimetres and radians↔milliradians. All positions and yaw below are signed `num`; other fields `uv`, integer, nonnegative. Round deadlines and health up; never pack `Infinity`, absolute wall-clock timestamps or an unbounded array.

| Order | New section | Exact wire words in order |
|---|---|---|
| 1 | `waveInfo` then `viewId` (no count) | `wave,intermissionMs,remaining,nukeAt,bossHp,bossMaxHp,viewId` |
| 2 | `survivors` ≤4 | `count`, then `id,perks,scrap,kills,headshots,revives` |
| 3 | `enemies` ≤18 | `count`, then `id,kindIndex,x,y,z,yaw,hp,flags,actionUntil` |
| 4 | `clouds` ≤18 | `count`, then `id,x,y,z,until` |
| 5 | `rockets` ≤8 | `count`, then `id,owner,x,y,z` |
| 6 | `cues` ≤64 | `count`, then `id,tick,code,entity,by,x,y,z,value` |

`kindIndex` is 0..5 in `ZOMBIE_KINDS`; flags `1 running, 2 attacking, 4 burning, 8 slowed, 16 sonic wind-up, 32 slam wind-up, 64 revealed`. `actionUntil` = end of current animation, 0 idle. `remaining` counts reserves **plus all active**, never just visible. 0 for inactive boss values/deadlines. IDs positive, monotone per entity family per match, not pool indices. Stable ascending ID order. Cues use `ZOMBIE_CUES` index; `entity` is zombie/rocket ID or 0, `by` human player ID or 0, `value` integer (damage for hits, headshot 0/1 for kills, item index for purchase, affected human ID for sonic, otherwise 0). Send only since last snapshot, ordered by tick then cue ID. Under pressure coalesce repeated hits per source/target first; never drop the state transition or an imminent danger cue. Late join receives full current state, never earlier one-shots. `ZombieCue` is **not** an `EVENT_DEFS` entry, so no fake §4.5 event codes.

Add new rows to the §8 table and matching `EV` keys in `shared/events.js`:

```text
| `UI_VENDING_BUY` | `ui:vendingbuy` | `{machineId,itemId}` | shell | game → `vendingBuy` | UI |
| `VENDING_RESULT` | `game:vendingresult` | `VendingResultMsg` | game | shell | FLOW |
| `ZOMBIE_CUE` | `game:zombiecue` | `ZombieCue` | game | characters, fx, audio, hud | SRV |
```

In `client/src/game/session.js` handle the cold result and forward intents using the existing `send` pattern. Apply the snapshot block in `client/src/game/serverEvents.js` before emitting deduplicated cues. **New** `game.getZombiesState()` in `client/src/game/index.js` returns a read-only latest block or `null`; clear on `resetMatchState`, disconnect and map change. Test mismatched mode/flag, duplicate IDs, unknown bits, each count maximum +1, mixed PvP/co-op connections and interpolation after a culled frame. Measure bytes for 0/1/18 actors; if the M15 budget fails, delta-compress the enemy table using existing `writeTable/readTable` and **per-recipient** retained rows only, with a fresh protocol bump and tests before ship.

**Gate M8**

```sh
node --test tests/shared-contract.test.js tests/shared-protocol.test.js tests/shared-state.test.js tests/shared-events.test.js tests/shared-snapshot-wire.test.js tests/server-protocol.test.js tests/server-snapshot.test.js tests/netplay-net.test.js tests/netplay-prediction.test.js
```

## M9 · Build a validated, playable cemetery

**New** `shared/maps/graveyard.js` exports `build()`. Use `shared/maps/testrange.js` as the small builder example. Register `{id:'graveyard', name:'Graveyard', blurb:'Survive the night together.', devOnly:false}` in `shared/maps/index.js:CATALOGUE` before `testrange` **and** add `'./graveyard.js'` to the literal `import.meta.glob`. Add a **new** optional `mode` filter to `selectableMaps(mode='tdm')`: zombies returns only available Graveyard; everything else excludes Graveyard including the dev fallback. Keep `listMaps()` honest about all eight non-dev maps, `availableMapIds()` includes dev maps for explicit requests and `tools/worldAssets.mjs`. Enforce the mode/map pair in M10 too. Update `tests/shared-builder.test.js`'s exact catalogue, literal glob and list assertions; prove seven competitive, one co-op and Training excluded from both. `vite.config.js:isMapFile` recognizes the new lazy map without a hand-written chunk.

**Construction recipe** (`shared/maps/builder.js:MapBuilder` and `shared/maps/shapes.js:buildWall/buildSteps`). There are no builder calls named `solid`, `door` or `window`. `box` corners are XYZ, `floor` and `wall` endpoints XZ, wall `at` is distance from the first endpoint and `head` is height above wall base. This fragment shows the exact call shapes; add the rest of the geometry and spawns below before `return b.finish()`.

```js
import { MapBuilder } from './builder.js';
const b = new MapBuilder({ id: 'graveyard', name: 'Graveyard', blurb: 'Survive the night together.' });
b.bounds([-32,-0.5,-32], [32,14,32]);
b.ground('gravel');
b.perimeter({ height: 4, thickness: 0.6, surface: 'granite_block' });
b.lighting({ timeOfDay: 'midnight', sunDir: [-0.36,0.65,-0.67], sunColor: 0x8098b8,
  sunIntensity: 0.32, ambientIntensity: 0.22, interiorAmbient: 0,
  fogColor: 0x030508, fogDensity: 0.085, exposure: 1, dust: 0.08 });
b.wall([-8,6], [8,6], { height: 3.6, surface: 'granite_block',
  openings: [{ at: 8, width: 2.8, head: 2.6, kind: 'door' }] });
b.ramp({ at: [0,0,-13], dir: '-z', rise: 2, run: 7, width: 3.2, surface: 'granite' });
b.floor([-6,-27], [6,-20], 2, 'granite_block');
b.zone('court', 'COURTYARD', [-10,8], [10,22]);
b.siteOf('court');
b.cinematic([{ pos: [-7,3,17], look: [0,1,5] }, { pos: [5,4,-22], look: [0,1,-10] }]);
```

| Zone, x / z | Authoring and traversal requirements |
|---|---|
| Chapel −8..8 / −10..6 | 3.6 m walls, dark wood roof, rear exit 2.8×2.6, front arch as above, wooden pews 3×0.95×0.45 centred `(±4,−5)` and `(±4,1)` in XZ. One open window on each side at z=−2, width 2.4, sill 1.0. `tryVault` is internal to `shared/sim/movement.js`: clearance at feet + `MOVE.MANTLE_MAX_AIR + 0.1 + MOVE.HULL_STAND` already needs 2.9 m at ground height. Use open-to-eaves bays, `head:3.6`, with clear landing, no low frame. A 1.4 m opening over the sill would block this path. Verify actual double-Space in both directions. |
| Courtyard −10..10 / 8..22 | Inlaid cobbles and central fountain `(0,15)`, radius 2.2, height 1.0. `b.cylinder(a,b,radius,surface,opts)` supplies round art only; use stepped collision boxes within it. Clear walking loop, no spawn inside the fountain or vending cabinets. |
| Tombstones −28..−10 / −18..20 | 16 stones centred at `x=-26+4*column`, `z=-14+9*row+2*(column%2)`, row/column 0..3. Width 0.90, depth 0.35, height 0.95 for traversal; weathered crown may reach 1.05 only outside the vault sweep. Two mausoleum pillars at `(−26,18)`, `(−14,18)`. |
| Crypts 10..28 / −18..18 | Stone slab roofs with zero indoor fill, 2.8 m **clear** aisles, 3.2 m headroom for the boss; two connected loops with entrances facing courtyard and north. Put pillars outside nav lanes and leave the utility frontage accessible. |
| Bell ruins −10..10 / −28..−12 | Ramp in fragment meets platform at y=2. Add a crate climb from the east using `box` with `wood_crate` surface; rises ≤1.0. Keep ramp and machine access clear of the drop. No dark dead end. |

Add named `zone` calls for chapel, yard, crypts and bell; `hardpointOf` for three non-overlapping walkable zones and the required `siteOf` keep validation/tooling intact even though the mode uses neither. Use `b.spawn('alpha',x,0,z,yawDeg)` for eight human starts at x=−6,−2,2,6 crossed with z=9,21 facing the courtyard (yaw 180,0). Ten **BRAVO spawn anchors** at `(±29,−22)`, `(±29,0)`, `(±29,22)`, `(±16,−29)`, `(±16,29)`. `spawns.bravo` is the director's source, not an extra coordinate file. Provide 16 `ffa` spawns by reusing the eight alpha and first eight perimeter starts. `perimeter()` seals sides and ceiling. `finish()` without lowered validation options; `shared/maps/validate.js` requires 8/side, 16 FFA, a site and sealed bounds. Check `spawnReachability(mapDef,opts)` in `shared/maps/reach.js`, all starts → all vendor faces, every anchor → courtyard, both exits and ramp, no buried feet or out-of-map probes. Exercise on real movement, not just nav nodes.

**New** `VENDING_MACHINES` in `shared/constants.js`: freeze the table and each record; positions are **interaction anchors** on the floor, not cabinet centres. Place 1.1×2.1×0.65 m metal cabinet solids 0.8 m behind the anchor away from the aisle. Draw faces from this same table; never duplicate coordinates in UI/server.

| Machine ID | Anchor `[x,y,z]` | Cabinet offset `[dx,dz]` |
|---|---|---|
| `vending_perks` | `[7.5,0,10.5]` | `[0.8,0]` |
| `vending_arsenal` | `[-7.5,0,19.5]` | `[-0.8,0]` |
| `vending_utility` | `[20,0,0]` | `[0.8,0]` |
| `vending_nuke` | `[0,2,-24]` | `[0,-0.8]` |

**Gate M9**

```sh
node --test tests/shared-builder.test.js tests/shared-reach.test.js tests/map-sites-validate.test.js tests/map-spawn-facing.test.js tests/sim-traversal.test.js tests/bots-nav.test.js tests/environment-build.test.js tests/environment-budget.test.js tests/environment-worldasset.test.js
```

## M10 · Private room lifecycle, wave director and relevance

1. `shared/protocol.js:applyRoomSettings(base,patch,allowedMapIds)`: validate the **effective pair** after applying mode. Entering zombies with no map selects available `graveyard`; reject explicit incompatible map, public, positive bot count, round/score/time override. Normalize omitted settings to `isPublic:false, botCount:0, scoreLimit:0, timeLimit:0`. Leaving zombies requires a valid competitive map and restored defaults. `server/validate.js:checkSettings` checks shape; business checks belong in `applyRoomSettings`. In `RoomManager.create`, `Room.updateSettings` and `Room._begin`, reject unavailable/disabled co-op, >4 humans including summary reservations or wrong state **before mutation**. Remove bots through `syncBots`; `Room.setTeam` refuses sides, `_reassignTeams` and `addHuman` choose ALPHA. No auto-fill, PvP economy, public seating or spawn swaps. Allow loadout edits in lobby only.
2. **New** `server/modes/zombies.js` exports `zombies`; import and insert `zombies` in both local `MODES` maps in `server/room.js` and `server/match.js` (there is no modes index). Implement `id: MODE.ZOMBIES`, `hasTeams:true`, `revive:true`, `rounds:false`, `assignTeam` → ALPHA, `spawnList(mapDef)` → `mapDef.spawns.alpha`, `isEnemy` false between survivors. `onLive(match)` sets `liveStartedAt=match.time`, `matchEndsAt=phaseEndsAt=0`, initializes the director. `step(match)` runs M11 only in `PHASE.LIVE`. `onDeath(match,killer,victim)` sets `victim.eliminated=true`; `onKill` must not score survivors killing each other. `getWinner(match)` returns `{done,reason:'wipe',draw:false,winnerTeam:TEAM.BRAVO,winnerId:0}` when the run wipes. In `server/matchFlow.js:stepPhase`, bypass one-minute, lead, near-victory and opposed-team forfeit logic for zombies, **keep** presence sampling and idle handling. Use `enterPost`/`buildResult`, final forced snapshot and `Room.onMatchResult` as normal.
3. `Match.step(time)` order today: `stepPhase` → players → projectiles → `stepRevives` → `mode.step` → bomb/ammo/expiry → regen/respawn → posture/history → snapshots. Use that slot, not a timer or second loop. Freeze outcome at end of mode step, consumed next `stepPhase`. No damage/spawns after wipe. Empty room disposes immediately. Wait for at least one loaded body before testing wipe. A run wipes when no standing connected survivor remains; all-down is terminal including solo, **before** wave-clear respawns. Dead players spectate allies until a clear. Join during combat waits as observer until next intermission: guard `Match.addPlayer` and `onLoaded`'s `createEntity` paths. Use `p.hasEntity=false` for waiting seats, never count them as survivors. Rejoining cannot respawn into combat or collect duplicate rewards.
4. Keep a **new** `match.zombies` record for this mode only: wave/header, `started`, `wiped`, `intermissionUntil`, `reserves`, `spawned`, `nextSpawnAt`, `nukeAt`, buyer ID, pooled actors/rockets/clouds/cues, match-wide kill/revive counters and seeded random stream via `match.random()`. Per human, store a **new** match-local `p.survival` ledger (starting scrap 0, perks 0, original sidearm, two gun inventories, kills/headshots/revives and waves cleared). Keep through death/wave transition, discard on leave/end. Never restore by display name. On clear auto-recover still downed survivors without player revive credit; respawn eliminated humans via `server/matchPlayers.js:spawnPlayer`, pending seats via `createEntity`. `match.mode.armSpawn(p)` runs after sanitized loadout reset, before `emitSpawn`; restore ledger there. Clear `p.eliminated` and keep `openSwap` disabled in co-op. Restore HP to current max and ordinary ammo to spawn capacity; Hydra ammunition persists, no free rockets.
5. `server/revive.js`: change `dropsOnLethal` to ignore `revivedThisLife` only for zombies; still reject `s.downed`, world/fall and existing instant-finish cases. In `revivePlayer` set `revivedThisLife` false only here. Repeated channels still require the M4 radius, owner, 3.5 s and 15 s deadline. No self-revive. Update co-op counter on actual completion, not an auto-stand. Preserve `reviver.revives`, prevent infinite repeat XP in M14.

### Exact director rules

- Open a 12,000 ms intermission **before** wave 1 and after every clear. `wave` names the incoming or active wave; on entry set `remaining=reserves=6+4*wave`, `spawned=0`, `intermissionMs=max(0,intermissionUntil-now)`. One church bell and “Wave X incoming” at entry. Movement, vending and revives stay live. After intermission, spawn at most one every 400 ms while `reserves>0 && active<18`. An accepted spawn moves one reserve to active. Death reduces active once. Do not clear while reserves exist. At zero clear hostile clouds, rockets and queued attacks before opening the next intermission. Wave 1 = 10; wave 5 = 26 including exactly one boss; at cap 18 active + 8 queued. No loss of overflow.
- First accepted slot of wave `w%5===0` is The Undertaker. Other slots roll `floor(100*match.random())`: 0–44 Shambler, 45–64 Sprinter from w2, 65–79 Bloater from w3, 80–89 Phantom from w4, 90–99 Screamer from w5. Locked kind → Shambler. Roll only after a legal spawn has been found. Retire a boss reservation on successful spawn only.
- Candidate must have navigable clearance and a route to a standing player; horizontal distance **≥18 m from every living player**, and either **>22 m** or occluded from every eye. Draw uniformly from eligible anchors, excluding the last one if another exists. If none, retry in 250 ms without decrement. After 2 s also test walkable perimeter points at 2 m spacing on `|x|=29` or `|z|=29` with the same rules. If all blocked for 5 s, telegraph a sealed grave with a 2 s ground disturbance at the farthest ≥18 m candidate and recheck distance/clearance on emergence; never pop into a visible lane. Keep a pending reservation rather than spawning on a player. Test adversarial four-way camping on the final geometry and move/add occluding grave covers if a legal spawn cannot be guaranteed.
- **Separate relevance function, new** `canSeeZombie(match,viewer,z)` in `server/pvs.js`. Use actual spectator follow target or no rows until a valid view exists. Hard test `dx²+dy²+dz² <= 484` from viewer feet to enemy feet before all exceptions, regardless of `PVS_CULL`, sound, attacks, UV, history or boss. Within range use the M1 geometry rule with actor-specific head/shoulder offsets and a separate cache; allow nearby audible threats ≤6 m. Linger never crosses 22 m. For each viewer filter actors and spatial cues **before** encoding; never put enemy coordinates into shared `match.events`, starts, pings, replay or debug packets. Global state (wave, boss HP, siren) carries no culled position. Keep legitimate in-range damage feedback. Cull on removal; absence is not proof of death. Expire records on despawn and observer switch.

**Gate M10**

```sh
node --test tests/server-rooms.test.js tests/server-quickplay-modes.test.js tests/server-flow.test.js tests/server-match-flow.test.js tests/server-match.test.js tests/server-revive.test.js tests/server-respawn-hold.test.js tests/server-pvs.test.js tests/server-snapshot.test.js tests/server-stall-burst.test.js
```

## M11 · Make the six enemies playable on the server

**New** `server/zombies.js` owns actor slots and AI. `server/modes/zombies.js` owns the director, economy and outcomes. Keep the shared combat entry points in `server/combat.js`. Expose **new** `createHorde(match)`, `stepHorde(match)` and `damageZombie(match,z,by,amount,zone,cause)` from `server/zombies.js`. Have `stepHorde` collect pending survivor hits in a fixed buffer; the mode drains these through `applyDamage` to avoid a combat ↔ AI import cycle. Allocate actors, move results, routes, aim vectors, attack records and hit accumulators **once per match**. Reset every field when assigning a new monotone actor ID to a slot.

### Movement and attack contract

1. Request navigation during loading: `server/bots/nav/cache.js:ensureNav(match.world,match.mapDef)` returns an entry; `pumpNav(entry,match.tick)` advances slices. `entry.planner` can still be null. Hold the first intermission at its last tick until ready. Do not call `buildNavNow` on the live loop. Reuse one `new Route(entry)` per slot from `server/bots/nav/route.js`. For a reachable goal `entry.grid.nodeAt(x,y,z,0.9,3,true)`, call `route.request(me,goalNode,{seed})`; `route.follow(me,DT)` sets `dirX,dirZ,wantJump,wantCrouch`. Supply a server-side navigation state with the player fields Route reads; do not insert it into `match.players`. `route.clear()` on release; never clear the global cache on room close.
2. Stagger decisions by `(match.tick + slot) % 3 === 0` (**20 Hz**); movement, collisions, cooldown resolution, hazards and history are **60 Hz**. Choose nearest connected standing survivor by squared distance, ties by ID. Keep that target unless invalid or another is ≥2 m closer. Replan on target change, 2 m goal movement or 0.5 s without progress, no more than two new requests per tick. While planning follow a valid old path or steer directly only with full hull clearance. After 3 s stuck, replan to a different reachable approach; after 8 s, retire **only out of every viewer's relevance** and return that exact kind, HP and ID to a pending spawn. No credit, heal, duplicate boss or change to `remaining`.
3. Normalize local steering plus separation from neighbours within 0.85 m, cap by kind speed × status. Resolve with `CollisionWorld.moveBox(x,y,z,halfWidth,height,dx,dy,dz,stepUp,out)` from `shared/sim/world.js`, gravity and `MOVE.STEP_UP`. Default half-width 0.35, height 1.8; Bloater 0.50 / 1.8; boss 0.51 / 2.61. Check clearance for the actual hull before committing to a route. Large actors cannot squeeze through windows; use the open doors. Give the boss a clear route through each major area (M9). Do not teleport to keep up.
4. A basic attack starts within 1.45 m (boss 2.0), same floor within 1 m, clear `world.lineOfSight(ax,ay,az,bx,by,bz)`. Lock victim ID, show `attacking` for 300 ms (boss 500), recheck range, life, standing status and line at impact. Apply once or miss; cooldown measured **start to start**. No repeated damage from overlap, no ordinary attack during special wind-up. A dead actor cannot resolve a queued attack. New strikes target standing survivors; area effects can finish the downed.

`w` is the active integer wave, starting at 1. Cooldowns in seconds; special clocks start at spawn. All attacks use the server's current position and facing.

| Kind | Max HP | m/s | Basic hit / cooldown | Extra state and transitions |
|---|---:|---:|---:|---|
| Shambler | `90+12*w` | 3.1 | 18 / 1.1 | Aim for a flank offset ±1.2 m perpendicular to approach, sign from ID parity. Collapse to direct pursuit inside 2 m. |
| Sprinter | `75+8*w` | 2.8 → 6.2 | 15 / 0.8 | Stalk until any standing survivor's beam is within 18° and distance <16 m with clear sight. Latch `running` until death, one `sprinter_shriek` on transition. No client activation message. |
| Bloater | `200+25*w` | 2.5 | 25 / 1.4 | Death leaves a 3.5 m spore cloud for 4 s. Every 250 ms through the last deadline apply 2 damage to exposed survivors → 32 total for full exposure. Overlaps do not stack; one global 4 Hz hazard clock. At 18 clouds recycle the earliest expiry, then lowest ID. |
| Phantom | `110+15*w` | 4.9 | 22 / 1.0 | Approach a point 2 m behind the target, `dot(targetForward,toPhantom)<0`, then close. M13's reveal is viewer-specific. Concealment never prevents a valid hit. |
| Screamer | `140+16*w` | 3.3 | 12 / 1.2 | Every 8 s telegraph 600 ms then emit `screamer_sonic` per affected survivor within 14 m and clear sight. `value` is victim ID; refresh a 1.8 s vignette and model sway, never force command angles. Nearby actors within 14 m retarget the closest affected survivor for 2 s. |
| The Undertaker | `1600+320*w` | 3.7 | 40 / 1.5 | Every 7 s lock feet and telegraph `slam_warn` for 900 ms. `slam` deals 30 once within 4.5 m, vertical difference ≤1.5 m and clear sight. For a surviving target set `vy=max(vy,4)` and `onGround=false` on server; reconcile normally. Camera trauma lasts 180 ms. Wave 5 boss starts at **3,200 HP**. |

### Combat, history and credit

- `server/matchPlayers.js:runCmd` already calls `stepPlayer`, records a shot once, computes `rewind=clamp(cmd.rt,time-LAG_COMP_MAX_MS,time)` for a positive human render time, and routes `resolveShot`, `resolveMelee`, reload and thrown events. Keep that input path. Capture 18 independent actor poses per tick in a co-op-only ring of `ceil(HISTORY_MS/TICK_MS)+4` frames like `server/history.js:History.record/sample`. Sample by actor ID at the same rewind time, interpolate only across matching IDs, reject before spawn, after death or pool reuse. Use current pose for a new actor only when the requested time is at/after its creation. No client-supplied hit lists.
- For `resolveShot(match,shooter,shot,rewindTime)` reuse the spread, map `traceBullet`, prop and nearest-target logic. Give the actor branch separate scratch for 18 targets; `gatherTargets` currently walks players and is player-sized. Use `shared/sim/hitboxes.js:rayVsPlayer` in actor-local space, scaling a boss uniformly by 1.45 and a Bloater horizontally by `0.50/0.35`; divide origin offsets and direction by the same scales, renormalize, scale the maximum distance by that direction length, divide the hit distance back. Align head offsets with M13's poses. Damage uses `shared/ballistics.js:damageAtDistance(def,d)` × `traceDamageMul(trace,d)` × (`2.2` for head, otherwise `zoneMultiplier(def,zone)`). **Replace**, never compound, the gun's head factor. Sum pellets then round once per victim; largest damaging pellet determines the zone, first wins ties. Count one hit for accuracy if anything was damaged. Body hits work from wave 1.
- Extend `resolveMelee`, `fragDamage` and `blowProp` to the actor pool. Reuse the existing reach/arc, blast exposure and world occlusion rules. No automatic boss execution. Exclude other survivors from friendly fire including area damage, keep owner splash. For AI damage on humans call `applyDamage(match,victim,0,amount,'zombie',ZONE.TORSO,px,py,pz,sx,sy,sz)`; `0` is no human attacker. Use victim position for the shared source coordinates and a filtered `claw` cue for true direction. `server/revive.js` and `server/scoring.js:killPlayer` handle **human** down/elimination only.
- `damageZombie` checks live, active, finite positive amount; clamp applied damage to remaining HP, mark death before effects, then settle once. Emit `zhit` for impact, `zkill` for death. Increment run total even if the human source left. A present credited survivor earns **+25 scrap** body or **+40 total** head, one kill and optional headshot, plus matching per-gun tally only for a real gun cause. Store co-op counters separately, no PvP streak reward, bounty, rating or extra human score row. Zombie deaths also roll tiered ammo boxes through `server/ammoDrops.js` (CONTRACT 6.4a/6.12): shamblers and sprinters can leave one magazine, bloater/phantom/screamer two, and the Undertaker a guaranteed full top-up; nuke-settled kills roll nothing. Refresh boss header on damage/death. M12's Nuke overrides scrap and suppresses death hazards. Never award a second kill when burn, splash and direct damage coincide.
- **Relevance is per socket.** `server/snapshot.js` currently calls `encodeEvents(match.events,tick)` **once** outside the recipient loop. Never encode AI hit coordinates there. For co-op build a safe per-view copy of any human `fire` payload whose `ends` terminate on AI: a hidden contact becomes the world-only endpoint and kind from the original trace. No `hit`, `kill` or `melee` event identifying a zombie as a player. Send `zkill` only to viewers eligible at death; credit still arrives via totals. A global cue carries zeros for position and entity. Scope `grave_warn` to observers within 22 m of the warned site. The server sets `viewId` to self while alive, else lowest-ID standing ally or 0. Bind co-op spectator camera to that ID and clear interpolation/cache on a change. No spectator free camera or client-selected relevance origin.

**Gate M11** — add seeded cases to the files below: exact wave/kind HP, spawn cap, every timer at −1/0/+1 tick, interrupted wind-up, stacked clouds, rewind on slot reuse, one kill for simultaneous effects, wall and doorway, late observer, all-down vs final kill and no culled coordinates after decoding all event lists.

```sh
node --test tests/bots-nav.test.js tests/sim-world.test.js tests/sim-hitboxes.test.js tests/server-match.test.js tests/server-combat.test.js tests/server-combat-propfix.test.js tests/server-melee.test.js tests/server-revive.test.js tests/server-ammodrops.test.js tests/server-killcam-lag.test.js tests/server-pvs.test.js tests/server-snapshot.test.js tests/server-perf.test.js
```

## M12 · Vending, loadout, perk limits and special effects authority

### One shop, four locations

**New** `VENDING_CATALOG` in `shared/constants.js` is a frozen array of frozen `{id,machineId,cost,bit}` records in this order. `bit` is the `PERK_BIT` value, 0 for consumables or equipment. Use the same array for the panel and `purchase.value`. The original fixed Nuke price is retained; other prices and grants below are explicit starting balance.

| Index | `id` | `machineId` | Scrap | `bit` | Grant |
|---:|---|---|---:|---:|---|
| 0 | `uv_light` | `vending_utility` | 250 | 1 | UV Floodlight for buyer |
| 1 | `overkill` | `vending_arsenal` | 600 | 2 | Stow sidearm, equip a second primary: Vesper unless already held, then KR-7 |
| 2 | `titan_tonic` | `vending_perks` | 400 | 4 | Maximum HP 150; add 50 HP immediately, clamp to 150 |
| 3 | `overclock` | `vending_perks` | 650 | 8 | Fire interval ×0.68, reload time ×0.50 |
| 4 | `phantom_soda` | `vending_perks` | 450 | 16 | Standing movement speed ×1.25 |
| 5 | `hellfire` | `vending_perks` | 750 | 32 | Burning gun hits |
| 6 | `cryo_surge` | `vending_perks` | 550 | 64 | Reload-start slow |
| 7 | `hydra` | `vending_arsenal` | 1000 | 0 | Replace primary A with Hydra; refuse a second copy |
| 8 | `ammo` | `vending_utility` | 150 | 0 | Refill carried weapon reserves to definition limits, not magazines or stowed sidearm; refuse if full |
| 9 | `mystery_crate` | `vending_arsenal` | 350 | 0 | Uniform random ordinary `PRIMARY_IDS` excluding carried guns. Replace B with Overkill, A otherwise. Never silently replace Hydra: refuse if the selected slot holds it |
| 10 | `tactical_nuke` | `vending_nuke` | 2500 | 0 | One shared 3 s countdown, usable only during combat with active enemies |

**Exact additions** in `shared/protocol.js`: `VENDING_BUY: 'vendingBuy',` inside `C2S`, `VENDING_RESULT: 'vendingResult',` inside `S2C`. Insert these rows in CONTRACT §§4.2 and 4.3 respectively; append `graveyard: boolean` to §4.3 `welcome` fields. Use M8's typedefs exactly.

```text
| `vendingBuy` (`C2S.VENDING_BUY`) | `matchId`, `requestId`, `machineId`, `itemId` (`VendingBuyMsg`) | In a live Graveyard match, including intermission, from a standing survivor at the machine. Rate class `other`. | `vendingResult` to requester; malformed messages follow `BAD_MESSAGE` |
| `vendingResult` (`S2C.VENDING_RESULT`) | `matchId`, `requestId`, `code`, `granted`, `scrap` (`VendingResultMsg`) | Private acknowledgement. `granted` is the actual gun or item id on success, empty on refusal. Snapshots own gameplay state. |
```

1. `shared/protocol.js:CLIENT_CHECKS` checks exactly the five keys including `t`; positive safe integer `matchId`, integer `requestId` in 1..2,147,483,647, nonempty string IDs ≤24 characters. `server/validate.js:CHECKS` enforces membership in the fixed machine and item sets. Unknown fields (including cost, player, balance, perks or XYZ) or invalid shape fail `validateMessage`. Keep the gateway's existing `other` rate class. No HTTP endpoint or economy `BUY` overload.
2. Add a case beside `C2S.BUY` in `server/roomManager.js:handle`, after room lookup. Identify the buyer by `conn.playerId` and current connection. **New** `buyVending(match,p,msg)` in `server/modes/zombies.js` validates and returns result fields; `conn.sendMsg(S2C.VENDING_RESULT,fields)` targets that buyer. Wrong match → `stale`; no active co-op player → `state` with zero balance. Cache last request ID, machine, item and outcome per connection/match. Exact repeat resends that outcome **without applying twice**; older ID or same ID/different payload → `stale`. Client increments per match, one outstanding request, retry with the same ID, discard older/mismatched replies. A stale reply cannot overwrite a newer snapshot.
3. Resolve atomically on the server thread: check live, not wiped, loaded body, alive, not down, matching item/machine, squared 3D feet distance ≤`3.2²`, vertical difference ≤1 m and clear eye→anchor at y+1.2. Return `range` on failure, `invalid` for wrong machine. Check owned bit or redundant equipment (`owned`), in-progress hand actions when changing guns, or active Nuke (`busy`), then funds (`funds`). Only then draw a crate result using `match.random()`, subtract cost once, commit grant, cache `ok`, emit `purchase` and send the receipt. No negative balance, deduction, RNG advance or jingle on refusal. Scrap and perks reach allies in the next snapshot.

### Keep two gun slots and the knife

- Slot 0 = A, 1 = sidearm or B, 2 = `KNIFE_SLOT`. The authoritative `PlayerState.weapons/ammo/reserve` arrays are the **only live inventory**. The survival ledger stores equipped IDs for rebirth, stowed sidearm/primary triples `{id,ammo,reserve}` and persisted Hydra ammo. On Overkill stash the actual sidearm triple and insert B with its spawn ammo. Before `downPlayerState`, save B, restore the sidearm, and ensure its draw time runs even if slot 1 held B. Before `undownPlayerState` save used sidearm ammunition and restore B; it draws A normally. On elimination while downed restore the right standing kit at the next spawn. Never synthesize ammo during a revive. Capture Hydra counts before a reset. Test down → reload → revive twice and death while downed after firing the final rocket.
- For equipment grants, reject while reloading, switching, firing on cooldown, cooking, cycling or mid-melee. Change only the destination slot and saved identity. When held, restart `switchTimer` with the new draw time and clear weapon-specific bloom/burst; do not call `resetForSpawn`, grant protection or refill the other slot. Confirm using self snapshot, active public weapon index and remote draw. Do not treat a purchase as a new life.
- `server/matchPlayers.js:stepRegenAndRespawn` currently compares to `HEALTH_MAX`. Use a **new** shared `maxHealth(perks)` returning 150 only with Titan, else `HEALTH_MAX`. Use for spawn, regen and health UI. Still down at 30 HP and stand at 40 HP. Reset mask and cap when entering any other mode.

### Deterministic modifiers and verification

- **New** `fireIntervalFor(def,perks)` and `speedScaleFor(perks,downed)` in `shared/ballistics.js` return `def.fireInterval * (overclock ? 0.68 : 1)` and `!downed && soda ? 1.25 : 1`. Test the bits, never a cumulative multiplier. In `shared/sim/weaponSim.js:fireShot`, add the effective interval to the signed `fireCooldown`; `stepWeapons` also uses that interval for `heldDone`. Keep cycle locks and `shot.subTick`. For every reload phase pass `dt * (overclock ? 2 : 1)` to `advanceReload` only. `reloadTimer` is now in base animation seconds, so `reloadProgress` and ammo insertion stay synchronized. Never scale the whole tick, switch, mantle, bleed or projectile clock.
- In `shared/sim/movement.js:stepMovement` apply the speed scale once after ordinary sprint, strafe, lean and backward multipliers. Air steering cannot accelerate above the same effective target. Keep slide, mantle, gravity and external impulse rules and M4's absolute 1.2 cap. `PERK_BIT` bits come only from the server ledger; correct the self mask before each command, zero it in PvP. Use the same helpers on prediction and replay of pending commands.
- `server/anticheat.js` currently exposes `createAntiCheat`, `onAimStep`, `onShotOutcome`, `shouldKick`; there are **no existing perk-aware rate or speed thresholds to edit**. Enforce limits in the simulation before actions occur. Add a diagnostic check in `runCmd` comparing accepted fire intervals in simulated seconds (including `shot.subTick`) and commanded movement targets to those same helpers. Allow `1/0.68 = 1.470588…×` cadence, not rounded `1.47` as an upper bound; use simulated command steps, not packet spacing. Reset comparisons on life/slot changes; preserve cooldown already in progress at purchase. Ignore forced motion, collisions and catch-up bursts for movement diagnostics. Reconcile/log a mismatch, do not add a kick on a single timing sample. Keep input sequencing and aim checks. Never feed AI accuracy/chain totals into the PvP statistical model.
- `server/matchPlayers.js:runCmd` already captures `out.reloadStart` before combat and emits `reload`. On that single edge with Cryo, set `slowUntil=max(old,now+3000)` for actors within 4 m; movement ×0.45, no stacking; emit `cryo` at the survivor. Shell inserts, dry clicks and duplicate commands do not retrigger it. Hellfire on a damaging non-explosive gun hit refreshes one 180-tick burn, 15 HP/s = 0.25 per simulated tick, last applier and gun own a body kill. Do not round each tick to zero or recursively ignite. Expire on death, no idle catch-up damage after wipe. Tests: 45 HP removed, no double burn, slow ends on time, 127 mask, compromised requests confer nothing.

### Hydra and Tactical Nuke

**Hydra is an in-game projectile, not a hitscan skin.** Append a twelfth `RAW` record in `shared/weapons.js`. Use a new `WeaponDef.class` literal `launcher` and `slotType:'special'` so `PRIMARY_IDS`, `SECONDARY_IDS`, `shared/loadouts.js:validateLoadout/sanitizeLoadout`, `shared/economy.js`, bots and PvP pickers cannot sell or accept it. Replace these two §3 lines in `WeaponDef` only:

```js
 * @property {'ar'|'br'|'smg'|'shotgun'|'sniper'|'dmr'|'lmg'|'pistol'|'revolver'|'launcher'} class
 * @property {'primary'|'secondary'|'special'} slotType
```

Exact target record, inheriting `BASE` like its neighbours. These numbers are game tuning values. Keep `WEAPON_LIST`'s derived `index`, `anchors`, `fireInterval` and `fireModeLabel`.

```js
{
  id: 'hydra', name: 'Hydra RPG', class: 'launcher', classLabel: 'LAUNCHER', slotType: 'special',
  desc: 'A Graveyard-only explosive pickup.', caliber: 'Hydra', fireMode: 'semi',
  magSize: 1, reserve: 4, rpm: 60, dmgNear: 260, dmgFar: 60, rangeNear: 0, rangeFar: 5.5,
  maxRange: 102, headMult: 1, limbMult: 1, penPower: 0, adsTime: 0.35, adsZoom: 1.15,
  adsMoveMult: 0.65, optic: 'irons', mobility: 0.84, sprintOutTime: 0.3, drawTime: 0.55,
  holsterTime: 0.3, reloadTime: 2.1, reloadAmmoAt: 1.7, reloadEmptyTime: 2.1,
  reloadEmptyAmmoAt: 1.7, hipSpread: 0, adsSpread: 0, moveSpread: 0, adsMoveSpread: 0,
  airSpread: 0, bloomPerShot: 0, bloomMax: 0, bloomDecay: 0, adsBloomMult: 0,
  recoil: { vertical: 2*D, horizontal: 0.2*D, climb: [1], pattern: [0], adsMult: 1,
    crouchMult: 0.9, recovery: 7*D, resetTime: 0.4, punch: 1.2*D },
  tracerEvery: 0, shell: 'none', ejectOn: 'none', soundClass: 'shotgun', loudness: 80,
  holdPose: 'rifle', reloadStyle: 'mag_rifle', action: 'bolt', parts: ['mag','bolt','trigger'],
  length: 1.05, weight: 5, ui: { damage: 100, range: 55, fireRate: 8, mobility: 35, control: 30 },
},
```

§13.2 row and **replacement tail** of §13.3 kill causes (`CAUSE_IDS` in `shared/weapons.js`, append `zombie` after `bomb`, add `zombie:'Infected'` to `CAUSE_NAMES`). Index 0..10 stays fixed; `KNIFE_WIRE_INDEX = WEAPON_IDS.length` becomes 12. Update all index fixtures, the other §13.2 tables and gun-count prose, `causeName`, HUD icons and killcam fallbacks together.

```text
| 11 | `hydra` | Hydra RPG | launcher | special | semi | 1 | 4 | 60 | 1 | 260→60 | 0 / 5.5 / 102 | 1 | 1 | 0 |

| 11 | `hydra` | Hydra RPG |
| 12 | `knife` | Combat Knife |
| 13 | `frag` | Frag Grenade |
| 14 | `fall` | Fall |
| 15 | `world` | Out of Bounds |
| 16 | `prop` | Explosion |
| 17 | `bomb` | Bomb |
| 18 | `zombie` | Infected |
```

- Add **new** `client/src/models/weapons/hydra.js` exporting `model = {id:'hydra',kind:'weapon',build(kit){…}}` following `client/src/models/weapons/kr7.js`. Supply the declared animated parts and all `WEAPON_ANCHORS` (`muzzle,ejection,sight,gripR,gripL`), inspect, reload and held views. `client/src/models/weapons/index.js:modelLoaders()` uses a glob and Node fallback. Check the `WEAPON_LIST` loops in `client/src/audio/player.js`, `client/src/audio/wiring.js` and `client/src/audio/synth/catalogue.js` for missing keys. Preload the actual model and approved sound while loading co-op. Never substitute a fallback rifle in play.
- Dispatch accepted Hydra shots in `runCmd` before `resolveShot`; only when the mode and ledger agree. Maintain ≤2 in flight per survivor, ≤8 per room; enforce the limit before consuming a shot, including Overclock. Launch at `shot.ox,oy,oz` along simulated direction, 34 game m/s, no gravity. Sweep each `DT` segment against map and live actor hulls, select nearest, expire harmlessly after 3 s. One impact → `hydra_hit` and one exposed-area evaluation: inside `d≤5.5`, `round((260-200*d/5.5)*factor)`, factor 1 for AI, 0.5 for owner, 0 for allies. At centre/edge: 260/60 AI, 130/30 owner; cover blocks. Resolve self through `applyDamage`, no promise of immunity. One accuracy hit per projectile, no head bonus. Do not overload `shared/sim/projectiles.js:stepProjectile` or `ProjectileState`'s grenade kind. Publish `RocketView`. For launch sound/recoil keep `fire` with empty `ends`; branch Hydra before ray reconstruction in `shared/simEvents.js:fillLocalShot/fillRemoteShot` (zero pellet traces), dedupe by player + sequence. Never predict splash.
- Nuke purchase sets `nukeAt=match.time+3000`, records buyer identity for this run, emits `nuke_siren`. At the first live step ≥deadline, **before spawning replacements**, clear the pending flag and settle all currently active actors once, including boss. Apply `max(9999,currentHp)` so late bosses also die. Leave reserves untouched, suppress Bloater clouds, ordinary per-kill scrap, gun mastery and hit chains. Count actual eliminations, grant **+500 scrap once total** to the original still-present buyer, emit one global `nuke`. Never credit a recycled ID. If the wave clears early hold the transition until detonation; on wipe cancel. Check double buys, departure, natural clear during countdown and simultaneous lethal hits.

**Gate M12**

```sh
node --test tests/shared-contract.test.js tests/shared-protocol.test.js tests/shared-weapons.test.js tests/shared-state.test.js tests/sim-weapons.test.js tests/sim-movement.test.js tests/sim-determinism.test.js tests/netplay-prediction.test.js tests/server-input.test.js tests/server-anticheat.test.js tests/server-abuse.test.js tests/server-protocol.test.js tests/server-economy.test.js tests/server-combat.test.js tests/server-revive.test.js tests/server-spawn-swap.test.js tests/weaponmodels-models.test.js tests/audio-samples.test.js
```

## M13 · Readable darkness, six anatomical rigs and spatial horror

Build this on the live M11 simulation. A posed still is useful for art review but does not prove that a charging actor, a revealed Phantom, a moving hand light or a late observer works.

### Lighting and beam

`client/src/render/index.js:createEngine` already constructs `scene.fog` as `THREE.FogExp2`. `setLighting(preset,later)` sets fog colour/density, sun, ground bounce, grade and sky. Use M9's preset. In `client/src/render/sky.js:createSky` add a map-scoped night path for **both** the stand-in and captured sky: `#030508` horizon, no daytime disc, dim `0x101828` sky fill at 0.22, no extra additive hemisphere on top of the environment. Keep the crypt interior nearly black with local light picking up stone grain. At density 0.085 direct transmittance `exp(-(0.085*d)^2)` is about 9.6% at 18 m, 3.0% at 22 m. Fog is presentation, not the relevance test. On boss HP changing 0→positive after initial sync, thunder once, pulse the existing directional light to 1.8 for 90 ms and return to **the preset's base** over 220 ms. Reset on interruption, seek or map exit. Reduced flashes: audio + static warning.

**New** `client/src/render/flashlight.js:createFlashlight(lights)` operates on M2's reserved slot. Add `setBeam(enabled,x,y,z,dx,dy,dz,uv,intensityScale)` to the returned `createLightPool` object. Exclude that slot from flash allocation and lifetime decay while owned, including the one-slot Low case. Set light and target positions in world coordinates and update the target matrix; mirror only as the existing view budget permits. Restore cone, penumbra, decay, target and intensity when released. Never change the light count or set `castShadow=true`. Do not light through walls: clamp visible beam mesh and proxy position to the nearest world obstruction.

| Preset | Ordinary | With UV |
|---|---|---|
| Medium / High / Ultra | Shadowless `THREE.SpotLight` from weapon toward camera aim, `0xfff4dc`, intensity 3.2, range 22, angle `Math.PI/6.5`, penumbra 0.45, decay 1.4 | `0xd8ecff`, 5.2, 34, `Math.PI/4.2`, same penumbra/decay |
| Low/mobile | Pool's point-style spot at `eye+forward*min(3.5,clearDistance)`, intensity 2, range 14, decay 1.5. One soft additive tapered cone, opacity 0.08, `depthWrite:false`, depth tested, fogged | Cooler and wider cone, use the same reveal predicate as High. No additional lamp or volumetric pass |

Graveyard beam is always active for living survivors, even when downed. PvP uses M3's optional toggle, default off, no game effects. `t` below is seconds on the sampled game/replay clock; `minDist` is nearest replicated living enemy in metres, `Infinity` for none. Update once with squared distances and one square root. Flicker is visual only; never blink the AI trigger or UV visibility.

```js
const threat = minDist < 6 ? 1 - minDist / 6 : 0;
const flicker = threat > 0 && Math.sin(t * 47) * Math.sin(t * 23) > 0.65 - threat * 0.55 ? 0.25 : 1;
```

Phantom reveal: on the **server**, for each M10-eligible row compute normalized eye→chest dot with the viewer's authoritative aim, unobstructed, `UV_LIGHT && dot > cos(24°) && dist < 30`, **or** an accepted shot origin within 2.5 m with clear line during the last 120 ms. Flag 64 is per viewer. The hard 22 m cutoff still applies; 34 m describes light on architecture. A fogged charcoal material uses 0.12 coverage concealed, 0.95 revealed. Use stable screen-door coverage with depth, no shared material mutation between instances, glowing outline, enemy tags or globally revealing minimap. Outside UV the Phantom is still faintly visible. Reduced motion/flash sensitivity disables stutter and limits whiteout, never changes gameplay.

### Procedural PBR and skeletal animation

**New** `client/src/entities/zombies.js:createZombieScene(ctx)` and `client/src/models/character/zombie.js` load only for Graveyard via `client/src/entities/index.js:createCharacters`. Follow `onMatchStart`, `update(dt)`, `onMatchEnd`, `dispose` and the existing lazy marker pattern. Invalidate outstanding loads by match ID. Interpolate only adjacent samples of the same actor ID on the game interpolation clock, shortest yaw arc; no future kind/action before its sample, no extrapolation across omissions. Return slots to a pool on confirmed absence. A `zkill` may play a brief collapse only while a slot is available; do not create another body pool. No weapon rack, team uniform, player name or human `RemotePlayerView` for AI.

1. **Geometry.** `client/src/models/character/soldier.js:createSoldier(env,opts)` binds a `THREE.SkinnedMesh` using `BONE_COUNT=24`, `BONE_NAMES`, `BONE_PARENT`, `REST`, `BIND` from `client/src/models/character/rig.js`. Reuse this skeleton construction and the single-stream approach of `client/src/models/character/soldierMesh.js:soldierGeometry(lod,team)`. Its attribute list has **no UV**. Build separate original indexed anatomical templates with actual `uv`, normals, skin indices/weights, seam duplicates, valid bounds for extended arms and distinct head/hand silhouettes. Do not paint a soldier mesh one colour. Use two-joint blends at elbow, knee and shoulder, normalize weights. Bind rags to the underlying limb with split hems cut into the silhouette. Merge accessories into the same stream; a jaw can use a lower-face morph, not a new bone in the shared human rig.
2. **Bake once at load.** Use `client/src/materials/texkit/rng.js:makeRng(hashString('graveyard:v1'))`. Paint a shared canvas atlas, 1024² on High/Ultra, 512² otherwise. Six padded islands in a 3×2 grid, each split face/skin, cloth, wound and detail; dilate seams by 4 texels before mipmaps. Seed variations by kind/island; use vertex tint for actor variation. For each skin patch layer desaturated grey-green/ochre dermis, broad low-frequency mottling, fine pores, broken blue-purple subcutaneous veins, darker extremities and grime in creases. Ragged dried blood edges ring a darker recessed cut with irregular raised scab lip and small damp fresh centres. Match albedo, height and wet mask **pixel for pixel**. Cloth gets woven fibre, frayed pale edges, sweat darkening and exposed underlayers. Avoid repeating the same wound across every face.
3. Convert height to tangent normals by normalized central differences with samples clamped to the island. Pack AO in R, roughness G and metalness B of one linear texture; reuse the same UV channel. Use sRGB for base colour only. Skin metalness 0, dry roughness 0.62–0.78, dried wound 0.80, wet tissue 0.22–0.35, cloth 0.82–0.96, leather 0.46–0.66. For the boss vary oxidized and exposed iron, not uniformly shiny plates. Use `THREE.MeshStandardMaterial` with mapped responses. No emission on skin, eyes, toxic tissue or blood. Release scratch canvases after upload when safe for context restoration. Never allocate an atlas per actor. With RGBA8 and mipmaps the three 1024² maps cost about 16 MiB total, 512² about 4 MiB. No texture export per seed to `dist/`.
4. **Pose.** Drive walk phase by actual horizontal distance, blend stop/start over 100 ms. Animate `B.PELVIS`, `B.SPINE1..3`, clavicles, opposite arms, knees and neck; plant the supporting foot and orient feet to the floor. Use the authoritative action window for contact and reset on seek/slot reuse. Keep gameplay head/chest anchors in a **shared numeric pose table** also read by M11; carry sampled offsets in rewind history. Camera-facing impostors, flat silhouettes, neon eyes and cartoon auras fail art review even on Low.

| Kind | Anatomy and material | Motion and recognizable tell |
|---|---|---|
| Shambler | Sunken cheeks, pale necrosis, dried rust-brown blood, torn workwear, one sleeve hanging | Head canted 22°, uneven 60:40 limp, low trailing foot, reaching forearms |
| Sprinter | Lean rib cage, dark veining under stretched skin, ragged clothes, pin-sized wet eye reflection | Low stalk snaps into 28° forward lean on shriek, long alternating strides and fast opposing elbows |
| Bloater | Off-centre distended belly, split shirt, mottled lesions at 0.25 roughness, heavy shoulders | Wide planted gait, delayed side-to-side belly sway; collapse into billowing spore mist, no neon green shell |
| Phantom | Gaunt torso inside a tattered charcoal hood, frayed strips and dark worn seams | Quiet lateral cross-steps circling behind, low shoulder lead, fabric catches UV before face |
| Screamer | Emaciated throat and lifted sternum, hollow sockets, dirty layered rags | Draw shoulders inward during wind-up, snap head back and open jaw on sonic, then fold forward |
| The Undertaker | 1.45× gravekeeper, weathered iron pauldrons, stained leather coat, rusted shovel and dim warm oil lantern | Slow weight transfer, two-handed overhead slam, rooted recovery, lagging lantern swing; warm wick via material, no extra light |

**LOD budget:** one skinned draw per actor. Near ≤6,000 triangles (boss ≤9,000), far ≤1,400. Nearest 4/6/8/10 actors may use near geometry on Low/Medium/High/Ultra, boss included first. Transition at 9 m with 1 m hysteresis, keep teeth/eyes in atlas at distance. Far pose evaluation 15 Hz with smooth root interpolation; attacks and reveal edges update immediately. Reuse 18 rigs and immutable kind/LOD geometries, precompile all variants before live. Review side-by-side at 2/6/12/18 m, normal and UV, walking, attacking and falling. Validate joint alignment, face detail, texture seams, lighting response, no phantom outline through walls, no idle drift or sliding at 30/60 Hz.

### Effects — exact existing API and new ownership

`client/src/fx/index.js:createFx` owns `P`, `env`, `getScale` and `blasts`. `client/src/fx/blasts.js:createBlasts(P,env,getScale)` returns **only** `frag(x,y,z)`, `prop(x,y,z)`, `flash(x,y,z)`, `smokePop(x,y,z)`. `client/src/fx/particles.js:createParticles(batch,capacity)` returns a pool with `setLimit(n)`, `registerKinds(table)`, `setEnv(sun,sky,ground,lamp)`, `emit(kind,x,y,z,vx,vy,vz,size,grow,life,r,g,b,alpha,heat)`, `update(dt,time,eye,fwd,windX,windZ)`, `clear()`. Size is starting diameter in metres, grow is end/start ratio, life seconds, RGB linear. It steals when full. Use existing `KIND` records from `client/src/fx/kinds.js`, registered at init. No `spawnRing` or `emitBurst` API.

**New** `client/src/fx/zombiesFx.js:createZombiesFx(P,env,getScale,blasts)` handles M8 cues via the existing FX owner. Sample lighting at the emission origin and set `P.setEnv` before particles, like `spawnImpact`. Call the shared particle update once only. Prebuild ring, sphere and pillar geometries; instance simultaneous rings and batch with M5 where possible. Count every draw against M2. Priority: hazard boundary, strike warning, contact, then decoration.

| Trigger | Presentation and lifetime |
|---|---|
| `grave_warn`, `slam_warn`, `slam` | 2 s disturbed dirt; 4.5 m contracting dusty warning for 900 ms; impact chips and trauma only for affected viewers. Drive sustained warnings from state, not repeated cue dispatch |
| `cryo`, burning flag | Expanding desaturated ice-blue floor ring to 4 m over 400 ms; `KIND.EMBER` at ≤6/s per burning actor, no point lights |
| Bloater cloud | One `blasts.smokePop` on first observed start, seeded ochre/olive `KIND.HAZE` and a visible 3.5 m hazard edge until `until`; late joins render remaining cloud, not the initial burst |
| `hydra_hit`, `zhit`, `zkill` | One scaled `blasts.frag` per impact, hit marker for attacker, distinct headshot sound for confirmed head kill. Cull debris first, never change damage |
| `nuke_siren`, `nuke` | Countdown from `nukeAt`. One prebuilt `THREE.SphereGeometry` shock front from courtyard centre through the perimeter in 1.2 s and a vertical pillar fading by 1.5 s. HUD white overlay 0→peak in 60 ms, hold 90 ms, fade 750 ms (**900 ms**). Reduced flashes substitutes a dim edge pulse + text. No 18 simultaneous explosion bursts |

### Spatial sound

**New** `client/src/audio/zombieAudio.js` plugs into `client/src/audio/wiring.js` and `client/src/audio/index.js:createAudio`. Add the map to `client/src/audio/scene.js:AMBIENCE`, reuse `amb:wind`, `amb:crow` and `amb:creak` in `recordedOnly.js`. Low wind loop, one occasional crow or twig every 9–23 s at a seeded side position. Use `client/src/audio/player.js:createPlayer`'s `at(rec,x,y,z,gain,rate,delay,group,reach,occ)` for world sound and `flat(rec,...)` for radio. Budget four nearest rasp emitters, stagger at 2–5 s, prioritize shriek, sonic, slam, church bell, thunder and Nuke. No positional sounds for absent actors. Resolve clips through M5's bank and licensing path. Stop loops and clear pending cues on leave, mute, seek and replay transition.

`client/src/audio/vitals.js:createVitals` already plays `bank.get('heartbeat')` using `client/src/audio/mix.js:heartbeat(hp,out)`. Extend `update(dt,hp,stamina,winded)` with an optional Graveyard interval override, passed at the existing call in `audio/index.js`. Keep PvP's curve. Co-op with `0<hp<35`: **0.900 s**; if an alive Sprinter or Undertaker is <5 m, **0.420 s** even above 35. Clamp pending wait when danger rises and use a minimum audible gain when only proximity triggers it. Dead, muted and suspended states make no pulse. One clock and one playing beat, no `setInterval` or new oscillator per frame.

M5 cue priorities apply. Lines: “Wave X incoming” (caption with number + bell), “The Undertaker is here—watch the fog!”, “Tactical Nuke incoming!”, “Overclocked!”, “Jackpot!” (last two buyer only). Opening the panel never triggers a purchase voice. Test lateral movement, occluded mix, 34/35 HP, 4.99/5.00 m, replay seek and no lingering sound after joining a daytime map.

**Gate M13**

```sh
node --test tests/engine-render.test.js tests/render-warmdraw.test.js tests/render-presetswitch.test.js tests/materials-preset.test.js tests/materials-detail.test.js tests/characters-manager.test.js tests/characters-animator.test.js tests/characters-gait.test.js tests/characters-hitbox-sync.test.js tests/fx-events.test.js tests/fx-smoke.test.js tests/audio-engine.test.js tests/audio-mix.test.js tests/audio-world.test.js tests/audio-voice.test.js tests/audio-recorded-only.test.js tests/audio-samples.test.js
```

## M14 · Entry, vending panel, scoreboard, touch and results

### How a player reaches Graveyard

1. `HOME_MODES` in `client/src/core/homeMode.js` and `QUICK_PLAY_MODES` in `shared/constants.js` **do not change**. Quick Play never seats strangers into a four-person co-op run. `readHomeMode`/`writeHomeMode` keep validating against `HOME_MODES`, so picking Graveyard in a room never becomes the persisted Home mode.
2. `createModeChooser({value,onChange,cls,label,rule})` in `client/src/ui/shell/modeChooser.js` hard-walks `HOME_MODES`. Add an optional `modes` parameter defaulting to `HOME_MODES` and validate `chosen` against the passed list. `client/src/ui/shell/panelRoom.js:createRoomPanel` and `client/src/ui/shell/screenLobby.js` pass `[...HOME_MODES,'zombies']` **only** when `ctx.net.getWelcome()?.graveyard` is true (M8's welcome flag); otherwise the list is unchanged. No welcome yet → competitive list.
3. `panelRoom.js` currently picks a random map from `ctx.game.getSelectableMaps()` and sends `{mode,mapId}`. For `zombies` send `{mode:'zombies'}` with **no** `mapId`: `applyRoomSettings` (M10) fills available `graveyard`. Sending a competitive map with the mode is rejected server-side, never silently swapped. Leaving the mode in the lobby restores a valid competitive map the same way.
4. `getSelectableMaps()` (`client/src/game/index.js`, from welcome `maps` or the offline registry) stays competitive-only. The gateway welcome `maps` field must be `selectableMaps('tdm')` after M9's mode filter exists — Graveyard must never appear in a PvP map picker because it is `devOnly:false`.

### The vending panel

**New** `client/src/ui/shell/panelVending.js:createVendingPanel(ctx,shell)` follows `client/src/ui/shell/panelBuy.js:createBuyPanel(ctx,shell)`: rows built once with `h`/`armClick` from `client/src/ui/shell/dom.js` and `menuNav.js`, one press asks the server (`EV.UI_VENDING_BUY` → `session.js` → `C2S.VENDING_BUY`, M12), the balance shown is the snapshot's, never a locally decremented one. Register it lazily in `LAZY_PANELS` in `client/src/ui/shell/index.js` (`vending: () => import('./panelVending.js').then((m) => m.createVendingPanel)`) and add `vending: ['live']` to `PANEL_STATES`. It is not in first load: Graveyard code loads only when a Graveyard player first opens a machine.

- Open path: M3's `interact` action (default `KeyH`) via the existing `EV.INPUT_ACTION` routing in `client/src/ui/shell/index.js`, and the touch button below. The client opens the panel only as a hint when the local survivor is within 3.2 m of a machine anchor from `VENDING_MACHINES` (M9); the server re-checks distance, floor and sight on every buy (M12) and answers `range`/`invalid` — the panel shows that message and stays open.
- Rows come from the shared `VENDING_CATALOG` (M12) filtered to the machine the player is hinted at: name, cost, owned/disabled state from `getZombiesState().survivors` for the local ID plus the live `PlayerState.perks`. One outstanding request (M12): rows disable while pending; a `VENDING_RESULT` with `ok` re-enables from the next snapshot's scrap, a refusal shows its code text (`funds`, `owned`, `busy`, `range`, `state`, `stale`, `invalid`) verbatim-mapped, no retry loop.
- Opening the panel follows the buy board's pointer-unlock path; no new pause exemption is needed — `openPause` in `client/src/ui/shell/index.js` already returns while the panel stack is non-empty, which is how the buy board coexists with pointer-lock loss. Closing (Esc, close press, walking out of range past 4 m, death, down, match end) discards pending UI state, never the server request: a late `VENDING_RESULT` for a closed panel is dropped by match/request check.
- CSS in **new** `client/src/ui/shell/vending.css`, imported by the panel only. Tokens exactly as the M5 patterns (`.sh-vending__item`, `.sh-vending__description`); touch rows `min-height:44px`; no `backdrop-filter`; motion by `transform`/`opacity` only. The panel never pauses the wave: the simulation continues while it is open, and the caption says so once.

### HUD, scoreboard and touch

1. **New** `client/src/ui/hud/zombies.js:createZombies(hud)`, registered beside the other widgets in `client/src/ui/hud/index.js:createHud`. It reads only `game.getZombiesState()` (M8) and M5's gauge. Top-left plate: `WAVE 04 · 14 REMAINING` from `waveInfo.wave/remaining`, `$ 1,450 SCRAP` from the local survivor row; boss line `UNDERTAKER 1,842 / 3,200` only while `bossMaxHp>0`. Perk strip: one prebuilt SVG badge per `PERK_BIT`, shown by flag, no per-frame DOM creation. Downed/reviving uses M5's `createActionGauge` with M4 rows — `hasRevive(mode)` in `hud/index.js` gains `MODE.ZOMBIES` so `client/src/ui/hud/revive.js` loads in co-op. All text via `textCell`/`intCell` from `client/src/ui/hud/util.js`, changed values only.
2. **Scoreboard.** `client/src/ui/hud/scoreboard.js:createScoreboard(hud)` branches on `match.mode==='zombies'`: one table headed `SURVIVORS`, columns Kills · Headshots · Revives · Scrap, sourced from the snapshot's `survivors` rows joined to roster names; the second (BRAVO) table is hidden and no AI row ever appears. The existing 100 ms refresh and fixed row pool stay. Outside Graveyard the board is byte-identical to today.
3. **Touch.** `client/src/input/touchControls.js:createTouchControls` gains one contextual button (new `TOUCH_GLYPHS.interact` entry, ≥44 px): visible within 3.2 m of a machine anchor, labelled from its `TOUCH_GLYPHS.interact` entry, emits the same `interact` action as `KeyH`. There is deliberately **no touch revive button**: reviving is automatic proximity channel (M4), so a downed ally within 2.5 m shows the passive `+ REVIVE` pin and hint text only. Gamepad: `client/src/input/math.js` maps the free discrete action — add `interact` beside `ping` (button 15) using an unassigned standard-mapping button, never D-pad up/down (grenades) or left (spectate); document the chosen index in CONTRACT §9.1 when implemented. `UI_ACTIONS` in `client/src/core/input.js` gains `'interact'` and `'flashlight'`.

### Killcam, Play of the Match and results in co-op

- A death whose cause is `zombie` shows the existing death card naming `Infected` (`CAUSE_NAMES`, M12): add `'zombie'` to the no-hand set beside `fall`/`world` in `client/src/game/replayClip.js:chooseClip`’s path. There is no zombie POV to replay — `createPotmTracker` in `client/src/game/potm.js` only follows human `kill` events, and AI kills arrive as M8 cues, never `kill` events, so POTM naturally ignores them. Do not fabricate a killer rig. The wipe itself uses M6's outcome slow-motion, not a POTM replay. Survivor-versus-survivor kills cannot occur (M11 friendly fire is off), so no co-op killcam case exists.
- **Post-match.** `MatchResult.zombies` (M8) reaches `client/src/ui/shell/screenPostmatch.js:createPostmatchScreen`: when `result.mode==='zombies'` show `WAVE REACHED`, `SURVIVAL TIME` (from `survivalMs`), `ZOMBIES ELIMINATED`, `REVIVES`, and the survivors table; hide MVP/team-score furniture. `won` is false on a wipe (winnerTeam BRAVO) so no Victory line is claimed.
- **XP.** Add `WAVE: 100` to `XP` in `server/accounts/rules.js`. In `playLines(t,factor)` append the waves line only when `(t.wavesCleared||0)>0`: value `t.wavesCleared`, XP `scale(t.wavesCleared * XP.WAVE)` — live and record stay mirrored through the shared function. `server/matchReport.js:buildMatchReport` fills the co-op tally from the survival ledger: `kills`/`headshots` are ledger zombie kills, `killsBy` only real gun causes (M11 credit rule), `wavesCleared`, `won:false`, `counted` by the unchanged 120 s rule. Add `'waves'` to the `XpLine` key union exactly as M8's type edit specifies. Bots-only factor applies through `scale` as everywhere else; no win bonus for surviving to a wipe.

**Gate M14** — extend the named files with Graveyard cases (chooser list with/without the welcome flag, no-mapId create, panel refusal text, one-table board, touch hint radius, zombie death card, waves XP line):

```sh
node --test tests/shared-contract.test.js tests/shared-events.test.js tests/uishell-modes.test.js tests/uishell-frame-fit.test.js tests/type-system.test.js tests/hud-widgets.test.js tests/hud-objectives.test.js tests/hud-killcam.test.js tests/input-devices.test.js tests/netplay-potm-play.test.js tests/server-accounts-rules.test.js tests/uishell-postmatch-xp.test.js
```

## M15 · Release candidate gates

Ship nothing from M8–M14 until every gate below passes on the **same SHA**. The four competitive modes are the regression surface for every earlier milestone; Graveyard is additive or it does not ship.

1. **Enable switch.** `ENABLE_GRAVEYARD` (M8) stays off in code defaults. Release sets it in the deployment environment only, after gates 2–5 pass; verify a fresh `welcome` carries `graveyard:true` with it set and `false`/absent without. Removing the env var must make the mode unreachable again with no other change.
2. **Remote test evidence.** Push the work branch and take the result from `.github/workflows/ci.yml` (`npx vite build`, then `node --test --test-concurrency=2 tests/*.test.js`) — never from the PC hosting the live game. Record run URL, head SHA and per-job conclusion. The inspected base run `49108110668` for `9b456183` ended **cancelled** with its build passed; that is neither a pass nor a failure of the base, and the implementer establishes a fresh base outcome per M0 before building on it. Add a Graveyard scenario to `tools/mode-switch-check.mjs` (private room → zombies → wave 1 → wipe) so the existing `modes` browser leg covers entry, and keep `bodies-low`/`bodies-high` and the `killcam`/`potm` legs green unchanged.
3. **Frame-rate floor — rendered frames only.** `tools/bench-gpu.mjs` currently measures `requestAnimationFrame` intervals inside the page; the app skips presentation via `thermal.shouldRender` (`client/src/app.js`), so skipped callbacks must not count as rendered frames. The tool already wraps `engine.render`; extend it to timestamp actual render calls and report `renderFpsLow1 = 1000 / p99(render intervals)`. Acceptance, on a real Intel HD 4000 at 1366×768, Low preset, uncapped `--uncapped`: Drydock **and** Graveyard both ≥30 FPS render 1%-low over a ≥60 s mixed-action run. SwiftShader numbers from CI are correctness evidence only and never certify this floor.
4. **Delivery size.** After `npx vite build`, count **every regular file** under `dist/` including `.br`/`.gz` siblings: `find dist -type f | wc -l` must be **≤1,500** (PowerShell: `(Get-ChildItem dist -Recurse -File).Count`). The gzip budgets in `tests/build-size.test.js` (`FIRST_LOAD_GZIP`, `TOTAL_GZIP`, `WORLD_FIRST_MATCH_BYTES`/`WORLD_MAP_BYTES`/`WORLD_TOTAL_BYTES`, `TEXTURE_WORKER_GZIP`, `SHEET_WORKER_GZIP`) must pass unmodified, except that `WORLD_TOTAL_BYTES` may be re-baselined exactly once for the measured Graveyard world asset — new measured bytes +10%, written into the constant's comment with the measured figure, in the same commit. No other budget moves.
5. **Whole-loop acceptance (two clients, server-authoritative build).** Private room create → second survivor joins → wave 1 at 10, spawn ≥18 m from both and never visible on emergence → down → crawl 1.2 m/s → revive at 2.0 m for 3.5 s → purchases at all four machines including refusals (range/funds/owned/busy) → Overkill down/revive inventory round-trip → Hydra self-splash 130 centre → Screamer/Phantom/Bloater/Undertaker appearances → wave clear respawns and auto-stand → wave 5 boss 3,200 HP → Nuke kills actives only, +500 once → all-down wipe → post-match wave/survival/XP → lobby again. Repeat the purchase and revive steps from a compromised client that sends forged cost/perks/position fields: every grant is refused or corrected server-side.
6. **Protocol bookkeeping.** If M4–M14 ship as one release the first new values are `PROTOCOL_VERSION 39` and `SIM_REVISION 9` (M0); if any wire milestone ships separately, increment at that ship and never reuse a published pair. Test stale-`hello` rejection at the final version, `BUILD_ID` change, and a mixed old/new client refused cleanly.

**Gate M15** — remote, on the release SHA:

```sh
gh run watch <run-id> --repo sarthakdev143/unkneel --exit-status
node --test tests/build-size.test.js tests/shared-contract.test.js
```

```text
find dist -type f | wc -l   # ≤ 1500, including .br/.gz siblings
```

Record with the release: SHA, CI run URL and conclusions, `dist/` file count, the four gzip budget outcomes, HD 4000 bench output (render 1%-low per map), and the two-client acceptance checklist with pass/fail per item. Anything not run is recorded as not run — never as passed.


