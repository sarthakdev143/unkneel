# BREACHLINE — Engineering Contract

This file pins every cross-module API, data shape, event and catalogue. `docs/SPEC.md` says *what*
the game is; this file says *exactly how the pieces fit*. If the two disagree, this file wins for
API shape and SPEC.md wins for intent (the few deliberate deviations from SPEC wording are listed
in 1.4). If this file and the code in `shared/` disagree, **the code in `shared/` wins** (section
3, the wire tables in 4.5, the `EV` table in 8 and section 13 mirror it;
`tests/shared-contract.test.js` fails when they drift).

Reading guide: everyone needs 1 (including 1.4: **the tree already runs end to end**, and what
that means for you), 2, the determinism rule at the top of 5, 7.2–7.5 and the rules at the top of
8; then the sections that name your module (your API in 6 or 9, the events you emit or consume in
8, your recipe and the test rules in 12, your part in the walkthroughs of 14). Sections 3 and 13
are reference material.

Normative words: **MUST** / **MUST NOT** are hard requirements; **SHOULD** is the expected default.

Contents: 1 Ownership · 2 Conventions · 3 Data shapes · 4 Protocol · 5 Shared sim API ·
6 Server · 7 Client architecture · 8 Event bus · 9 Client module APIs · 10 UI contract ·
11 Dev and test hooks · 12 Verification recipes · 13 Catalogues · 14 Trace walkthroughs

---

## 1. Ownership map

Every file has exactly one owner. You MUST NOT create or edit files outside your paths. When you
need something from another module, use its public API from this contract; if the API is missing
something, work around it inside your own module and report the gap in your final output.

### 1.1 Global import rules

| # | Rule |
|---|---|
| I1 | `shared/**` JavaScript imports only `shared/**`. No DOM, no `three`, no Node built-ins. (`shared/ui/*.css` are static style sheets: imported by client entry points only, never by shared JavaScript or the server.) |
| I2 | `server/**` imports `shared/**`, Node built-ins and `ws`. Nothing from `client/`. |
| I3 | `server/*.js` and `server/modes/*` never statically import `server/bots/*`: `server/index.js` loads the module **once at boot** with `await import('./bots/index.js')` inside `try/catch` and keeps the result (the server MUST run without bots). `server/bots/**` imports only `shared/**` and its own files; it talks to the match only through the `BotMatchApi` object (6.6). |
| I4 | A client module imports only: files in its **own** paths, `shared/**` (this is where `EV` lives: `shared/events.js`), `three`, `three/addons/**`. UI owners additionally import the style sheets in `shared/ui/` and `client/src/ui/styles/`. |
| I5 | Client modules reach each other **only at runtime through `ctx`** (7.2), never by import, and always guard optional peers (`ctx.audio?.play(...)`). A missing or broken peer MUST NOT throw. |
| I6 | Only `client/src/app.js` imports module entry points, and only lazily, in `try/catch`. Only `client/dev/viewer.js` imports `preview.js` files, the same way. Both go through a lazy `import.meta.glob([...literal paths])`, not a literal `import('./x/index.js')`: the Vite dev server answers 500 for the *importing* file when a literal dynamic import names a file that does not exist, so one absent module would take the whole app (or every preview) down. A glob has no entry for a missing file; for an existing one it is the same lazy `() => import(path)`, one chunk per module. |
| I7 | Each client module's public surface is exactly: `index.js` exporting one factory `create<Name>()` (section 9; `render/index.js` also exports `QUALITY`), and `preview.js` exporting `previews` (11.3). Everything else is private: other files, and any member of the module object that section 9 does not list (peers MUST NOT call it). |
| I8 | Named exports only, no default exports, no top-level side effects other than constant tables (creating GPU / audio / DOM resources happens in `init`). |

### 1.2 Owners

`ctx` key = the name under which the module instance is published to every other module.

| Owner id | Paths | `ctx` key | Entry point (factory) |
|---|---|---|---|
| `core` | `client/index.html`, `client/public/*`, `client/src/main.js`, `client/src/app.js`, `client/src/core/*`, `client/dev/*`, `tools/dev.mjs`, `tools/simparity.mjs` (`tools/shot.mjs` exists; do not rewrite it) | `app`, `events`, `settings`, `input`, `debug`, `params`, `dom` | `client/src/app.js` → `createApp()` |
| `sim` | `shared/sim/*` (bodies; signatures are fixed by section 5; `grid.js` and `boxMove.js` are internal to `world.js`) | — | — |
| `server` | `server/*` except `server/bots`; `tools/botclient.mjs`; `README.md`, `Dockerfile`, `.dockerignore`; `tests/integration-botmatch.test.js` | — | `server/index.js` |
| `bots` | `server/bots/*` | — | `server/bots/index.js` |
| `netplay` | `client/src/net/*`, `client/src/game/*` | `net`, `game` | `net/index.js` → `createNet()`, `game/index.js` → `createGame()` |
| `engine` | `client/src/render/*` | `engine` | `render/index.js` → `createEngine()` |
| `materials` | `client/src/materials/*` | `materials` | `materials/index.js` → `createMaterials()` |
| `environment` | `client/src/world/*` | `environment` | `world/index.js` → `createEnvironment()` |
| `weaponmodels` | `client/src/models/weapons/*` | `weaponModels` | `models/weapons/index.js` → `createWeaponModels()` |
| `viewmodel` | `client/src/view/*` | `viewmodel` | `view/index.js` → `createViewmodel()` |
| `characters` | `client/src/models/character/*`, `client/src/entities/*` | `characters` | `entities/index.js` → `createCharacters()` |
| `fx` | `client/src/fx/*` | `fx` | `fx/index.js` → `createFx()` |
| `audio` | `client/src/audio/*` | `audio` | `audio/index.js` → `createAudio()` |
| `uishell` | `client/src/ui/shell/*`, `client/src/ui/styles/*` (`base.css`, `components.css`) | `shell` | `ui/shell/index.js` → `createShell()` |
| `hud` | `client/src/ui/hud/*` | `hud` | `ui/hud/index.js` → `createHud()` |
| `map-drydock` | `shared/maps/drydock.js` | — | `export function build()` |
| `map-sandhaven` | `shared/maps/sandhaven.js` | — | `export function build()` |
| `map-railyard` | `shared/maps/railyard.js` | — | `export function build()` |
| `map-foundry` | `shared/maps/foundry.js` | — | `export function build()` |
| architect | `docs/CONTRACT.md`, `vite.config.js`, `shared/**` except `shared/sim/*` bodies and the map files (`drydock.js`, `sandhaven.js`, `railyard.js`). This includes `shared/events.js` (`EV` + the bus), `shared/simEvents.js`, `shared/simStatus.js`, `shared/build.js`, `shared/cmdQueue.js`, `shared/simProbe.js`, `shared/maps/reach.js`, `shared/maps/plan.js`, `shared/ui/tokens.css`, `shared/ui/layers.css` and `tests/shared-*.test.js` | — | — |

Tests: every owner may add `tests/<owner>-*.test.js` (flat, no sub-folders; `npm test` runs
`node --test tests/*.test.js`; rules in section 12, block T). Screenshots go to `.shots/<owner>/`.
Any owner may add private dev harness pages under its own source folder in a `dev/` sub-folder
(e.g. `client/src/fx/dev/harness.html`); production code MUST NOT reference them.

### 1.3 Responsibilities and limits

**core** — Boot (including the static boot splash in `index.html`, and the identity slots of
`client/public/brand/` it shares with the shell and the favicon), the `App` state machine, the main loop and frame order, building `ctx`
(`ctx.events = createEventBus()` from `shared/events.js`), loading and supervising subsystems,
persisted settings, keyboard / mouse / pointer-lock input and its mapping to `BUTTON` bits, URL
params, `window.__bl`, the asset viewer, `mockGame` and dev harness pages, `tools/dev.mjs`. Loads
fonts and style sheets in `main.js` (10.3). MUST NOT: contain gameplay rules, touch three.js scene
content (one exception: the fallback camera of 7.6 when `ctx.game` is null), open sockets, render
UI other than the boot splash and the dev overlay (`#layer-dev`), or edit `shared/events.js`.

**sim** — Implements the bodies of `shared/sim/world.js`, `movement.js`, `weaponSim.js`,
`playerSim.js`, `hitboxes.js` to the semantics of section 5, and owns `shared/sim/projectiles.js`
(already a complete reference implementation of 5.8; keep its semantics). Order of work:
`world.js` and `hitboxes.js` first (every other owner's checks depend on real collision; see
`simStatus()` in 12), then movement and weapons. MUST NOT: change any exported
signature, add fields to `PlayerState` / `SimOut` (ask the architect file `shared/playerState.js`
to change instead and report it), allocate in step functions, use `Math.random`, `Date`, any
engine-dependent `Math` function (the determinism rule at the top of section 5), or any
state outside its arguments (module-level scratch objects are fine).

**server** — HTTP static hosting of `dist/`, the `/ws` endpoint, rooms, lobby rules, bots'
lifecycle (not their brains), the authoritative match loop, lag compensation, combat resolution,
projectiles (through `shared/sim/projectiles.js`), spawning, scoring, modes, snapshot building,
connection liveness. Also: `tools/botclient.mjs`, `tools/load-test.mjs` (the capacity test), `tools/stats.mjs` (the funnel counters), the bot-match integration test, and the hosting
deliverables of SPEC 13 (`README.md` covering LAN play, a VPS and tunnelling; `Dockerfile`;
`.dockerignore`). MUST NOT: implement movement, weapon or grenade rules itself (always through
`stepPlayer` / `stepProjectile`; the single exception is the movement-only idle step of 6.3),
trust any client-supplied position / health / ammo, import client code.

**bots** — Navigation grid + path-finding built from the `CollisionWorld`, perception, aiming,
tactics; produces `InputCmd` fields each tick. MUST NOT: read or write match internals outside
`BotMatchApi`, teleport, modify any `PlayerState`, see through walls, smoke or sight blockers, block the tick for
more than 0.3 ms per bot on average (path-finding is time-sliced).

**netplay** — `net`: the WebSocket, hello / welcome, ping / pong clock sync, send / receive queue.
`game`: room and match state mirror, local prediction and reconciliation, turning `SimOut` into
local-predicted events (through `shared/simEvents.js`, never a private copy of that mapping),
decoding server events into bus events, remote interpolation, the camera
rig (the ONLY writer of the world camera), view angles and recoil, near-miss detection, flash
computation, offline / dummy dev modes. MUST NOT: create meshes, sounds or DOM; let UI talk to the
socket directly.

**engine** — Renderer, scene, cameras (objects only), sky / sun / fog / IBL, the shadow rig, the
static and dynamic light pools, the post chain and screen-effect uniforms, quality presets and the
adaptive governor, resize, the preview viewport. MUST NOT: know about gameplay, subscribe to
gameplay events (only `SETTINGS_CHANGED`, `RESIZE`), move the world camera.

**materials** — Procedural PBR textures and the cached material library for world surfaces and
shared finishes; texel density; world-space macro variation; disposal. MUST NOT: build geometry,
depend on any module except `ctx.engine` (anisotropy, quality).

**environment** — Turns a `MapDef` into visuals: merged static world with baked vertex AO, ramps,
opening trim, every catalogue prop, static decals, cables, light fixtures, water, backdrop beyond
the walls. Owns the prop visual registry. MUST NOT: change collision, add gameplay-relevant
geometry that has no solid, create lights (it passes `mapDef.lights` handling to the engine via
`ctx.engine.setStaticLights`, which `app` already calls; environment only builds the fixtures).

**weaponmodels** — Procedural models for the 10 weapons at two LODs plus grenades and the knife,
with the anchors and animatable parts of 9.6. MUST NOT: animate (no per-frame code), add models to
any scene itself, own first-person arms.

**viewmodel** — The first-person rig: arms + weapon in `ctx.engine.viewScene`, all layered
procedural animation driven by the predicted `PlayerState` and local events; exposes muzzle and
ejection points; coordinates the scope overlay hide. MUST NOT: change gameplay state, write the
world camera, spawn particles itself (fx does, using the points it exposes).

**characters** — The soldier model and animator, the `RemotePlayers` manager fed by interpolated
views, corpses, name tags, thrown-grenade visuals; emits derived movement events for remote
players. MUST NOT: read snapshots directly (only `ctx.game` getters), render the local first-person
body.

**fx** — Pooled particles, tracers, muzzle flashes, impact effects and bullet-hole decals, blood,
shells, explosions, smoke clouds, dust; drives `ctx.engine.screenFx` and `flashLight` from events.
MUST NOT: play audio, allocate per event (pools only), exceed the budgets in 9.10.

**audio** — The Web Audio engine: recorded sounds (`client/public/audio/`, 9.11) and synthesised
ones, buses, 3D emitters, reverb, ambience, event-driven playback, volume settings. MUST NOT: depend
on an audio file being there (a recorded id keeps a synthesised fallback, except the recorded-only
foley, `synth: false`, which is silent without its files: never an error), fetch or decode while
a match is played when it can be done before, start before a user gesture, depend on any module
other than through `ctx` getters.

**uishell** — Menu, lobby, loadout, settings, controls, loading, post-match, pause, join prompt,
disconnected overlay, toasts; `base.css` and `components.css` (the tokens and the page skeleton
are the architect's `shared/ui/tokens.css` and `shared/ui/layers.css`). MUST NOT: touch the
socket, mutate settings directly, render anything in `#layer-hud`, style `html` / `body` / `#app`
/ `#gl` / `.bl-layer`.

**hud** — Everything in `#layer-hud` during a match: health, ammo, crosshair, hitmarkers, damage
arcs, minimap, compass, score header, killfeed, popups and medals, status line, hints, chat,
scoreboard, death card, scope overlay, the click-to-resume prompt. MUST NOT: open shell
panels itself (emit `UI_OPEN_PANEL`), write settings, compute gameplay values that a getter
already provides.

**map-drydock / map-sandhaven / map-railyard / map-foundry** — One file each, built only with `MapBuilder` (5.6), returning a
valid `MapDef` from `build()`. MUST NOT: bypass `finish()` validation options (`sealed`,
spawn minimums stay at their defaults), use props or surfaces that are not in section 13, place
visible geometry that is coplanar with another visible face.

### 1.4 What already exists, and deliberate deviations from SPEC

**The tree is a walking skeleton that already plays a match.** `npm test` and `vite build` are
green, and `/?autoplay=1&map=testrange&bots=5&botplay=1` runs menu → lobby → loading →
pre-round → live play against bots → death and respawn → post-match → lobby. Nobody starts from
an empty folder:

- **`shared/` is complete and real**, including the simulation (`simStatus().all` is `true`).
  Import it, never re-create or stub any of it: everything listed in 5.7, including
  `shared/events.js` (`EV` and `createEventBus`), `shared/simEvents.js`, `shared/cmdQueue.js`,
  `shared/simStatus.js`, `shared/simProbe.js`, `shared/build.js`, `shared/sim/*`,
  `shared/maps/reach.js`, `shared/maps/plan.js`, `shared/ui/tokens.css`, `shared/ui/layers.css`.
- **`core` is complete, not a skeleton**: `client/index.html`, `main.js`, `app.js`, `core/*`,
  the viewer in `client/dev/*` (`viewer.js`, the pinned `stage.js`, `mockGame.js`),
  `tools/dev.mjs`, `tools/simparity.mjs`.
- **Every other module of 1.2 exists at its final path as a skeleton**: a thin implementation
  whose files start with the line `// SKELETON: to be replaced by owner <id>`. A skeleton already
  exposes **every member of its API in section 6 or 9** (many are no-ops) and a `preview.js` for
  its viewer kinds, so every `ctx.<peer>` call and every recipe of section 12 works today.
- **If you own a skeleton, you replace it.** Its internals are not a specification and not a
  starting design: this contract is. Rewrite, split, rename or delete the files inside your
  paths freely; keep only the entry points (`index.js` with its factory, `preview.js`) and the
  public API. Remove the `SKELETON` header from every file you have made final. Read your
  skeleton once before you start: it shows the calls and events your peers already rely on.
- **Your peers are being rewritten while you work.** At any moment a peer is its skeleton, its
  owner's half-finished work, or broken. Guard exactly as rule I5 and section 12 say (`?.` on
  every peer, private harness for anything a peer cannot show yet), and never fix or stub a file
  you do not own: report it.

What the skeletons do **not** do yet (so you know what a peer can show you today):

| Module | Skeleton state |
|---|---|
| server | Complete protocol, rooms, match loop, lag compensation, combat, scoring and return to lobby. Missing: idle kick, lead / near-victory announcements, `README.md`, `Dockerfile`, `.dockerignore`, `tests/integration-botmatch.test.js`; `match.js` is over the 500-line target |
| bots | No navigation: wander, turn at walls, loosely aimed bursts while closing in or side-stepping. `prepareBots` does nothing; hearing and events are ignored |
| netplay | Prediction, reconciliation, interpolation, events and offline mode work. Missing: the predicted own grenade, tracer clipping on enemies, Catmull-Rom cinematic, camera shake / flinch / punch; `?offline=1` has no local grenades, damage or respawn |
| engine | A plain renderer with one sun: no sky, PMREM, shadows, post chain or pixel-ratio governor. `setStaticLights`, `flashLight`, `screenFx.*`, `setPreview`, `setViewLight` are accepted no-ops |
| materials | One flat untextured `MeshStandardMaterial` per surface or finish; `warmup` resolves at once |
| environment | Merged boxes per surface, props drawn as their collision boxes, ramp wedges. No AO bake or `bake` attribute (so it does not request `world: true`), no trim, decals, cables, fixtures, water, backdrop or instancing |
| weaponmodels | Box block-outs with every anchor and part of `WeaponDef` and `userData.grab`; both LODs identical |
| characters | Box soldier with the four anchors, shown by `view.alive`, pitch and crouch only. No walk cycle, corpses, name tags, derived `FOOTSTEP` / `JUMP` / `LAND` / `SLIDE` events; grenades are spheres |
| viewmodel | The weapon model at a hip / ADS offset with a small recoil kick. No arms, no choreography; `getSway` returns zeros |
| fx | Pooled tracer lines only; every other spawn function and the smoke calls are no-ops; `screenFx` is not driven |
| audio | API-complete and silent; creates no `AudioContext` |
| uishell | Functional menu, lobby, loading, post-match, disconnected, panels and toasts with minimal styling. No transitions, tips, stat bars, 3D weapon preview or UI sounds |
| hud | Plain text for health, ammo, score, timer, killfeed, death line, scoreboard, crosshair from the real spread, `CLICK TO RESUME`. No minimap, compass, hitmarkers, damage arcs, medals, scope overlay or chat field |
| maps | `drydock`, `sandhaven`, `railyard`, `cordon`, `bluestone` and `foundry` are playable; `testrange` stays the dev map. `selectableMaps()` offers the playable maps |

**Deviations from SPEC wording** (this file wins for these):

| SPEC | Contract | Why |
|---|---|---|
| 4: "repeat last movement for ≤ 6 ticks when starved" | 6.3: wait up to `CMD_STARVE_GRACE_TICKS` (6; a forgiven stall `CMD_STALL_GRACE_TICKS`, 18) stepping nothing, then coast with movement-only idle steps | A repeated step is one the client never predicted: every routine one-tick starve became a visible correction, cancelled held actions and forced later cmds to be dropped. |
| 4: cmd rate "implied by running the shared sim" | 6.3: explicit step credit (`CMD_CREDIT_PER_TICK`, `CMD_CREDIT_MAX`) | Sim time advances per cmd, so nothing bounded cmds per second. |
| 4: render at `serverTime − 100 ms` | 7.5: 100 ms is the minimum; the delay widens with measured downstream lag up to `INTERP_DELAY_MAX_MS` | With a fixed 100 ms a client above about 130 ms RTT never has two snapshots to interpolate between. |
| 1 / 8: `client/src/core/events.js` | `shared/events.js` | Every client module needs `EV` without depending on `core`'s files. |
| 1: `ui/styles/tokens.css` | `shared/ui/tokens.css` + `shared/ui/layers.css` | The canvas and layers must be laid out whatever state `uishell` is in. |
| 12: `tools/botclient.mjs` under tools | owned by `server` | Only the server owner needs it. |
| 3.1: jump apex ≈ 1.09 m | 5.2: 1.034 m | `vy −= g·dt` is applied before the move in each tick. It still clears 1.0 m cover from any take-off distance and never 1.3 m, which is what maps and `reach.js` (jump 1.0) rely on. |
| 3.2: `bloom` = sustained-fire spread (no rule given) | 5.3 rule 1: bloom holds for the whole burst and decays only after `recoil.resetTime` | With a decay between shots the catalogue numbers erase bloom before the next round on all 10 weapons. |
| 7: "PCF soft shadow map" | 9.4: `THREE.PCFShadowMap` | three r187 removed `PCFSoftShadowMap` (it warns and falls back); `PCFShadowMap` is the soft filter now. |
| 7: `Sky` addon + PMREM for image-based lighting | 9.4: the PMREM is captured from a desaturated, scaled copy of the sky | The raw addon is about eleven times too bright as a light source and so blue that every shadow turns navy. |
| 3: "Determinism: same state + cmd + world ⇒ same result" | 5 (top): additionally no engine-dependent `Math` function on the simulation path | `Math.sin` / `cos` / `atan2` / `hypot` / `exp` differ in the last bit between Node and Chrome, so "same result" was not true across machines. |

---

## 2. Conventions

### 2.1 Space, units, angles

- Metres, seconds, radians. Right-handed, **Y up** (three.js). Map "north" is **-Z**, "east" is **+X**.
- **Yaw 0 looks toward -Z; yaw increases turning LEFT** (counter-clockwise seen from above; equals
  `camera.rotation.y` with rotation order `'YXZ'`). **Pitch positive looks up**, clamped to
  ±`PITCH_LIMIT` (89°).
  `forward = (-sin(yaw)·cos(pitch), sin(pitch), -cos(yaw)·cos(pitch))`, `right = (cos(yaw), 0, -sin(yaw))`.
  Use `dirFromAngles`, `rightFromYaw`, `forwardFromYaw`, `yawFromDir`, `pitchFromDir` from
  `shared/math.js`; never re-derive. The first three are built on the engine-independent
  `detSinCos` (section 5, determinism), so the server, the prediction and the camera agree bit
  for bit on what "forward" is.
- Compass bearing (HUD) = `(-yaw in degrees) mod 360`: 0 = N (-Z), 90 = E (+X).
- A player's position is the **centre of the feet** (bottom centre of the hull). Eye =
  `y + eyeHeight(crouchT)` (`shared/pose.js`): 1.62 standing, 1.05 crouched.
- Vectors in code are `{x, y, z}` objects (THREE.Vector3 compatible). Map data uses `[x, y, z]`
  tuples; 2D map points are `[x, z]`.
- Colours in data are **sRGB `0xRRGGBB` integers**. Rendering is linear-workflow: convert with
  `new THREE.Color().setHex(hex)` (three converts sRGB → linear) before using as a material or
  vertex colour. Renderer output is sRGB with ACES filmic tone mapping.

### 2.2 Identity

- Teams: `TEAM.NONE = 0` (FFA, Gun Game, or unassigned), `TEAM.ALPHA = 1`, `TEAM.BRAVO = 2`.
  In the UI, ALPHA is olive / tan (`--bl-color-alpha`) and BRAVO dark navy / grey (`--bl-color-bravo`).
  3D models (third-person soldiers and first-person sleeves / gloves) take their kit colours from
  `TEAM_KIT[team]` in `shared/constants.js` (`fabric`, `gear`, `glove`, `armband`; `TEAM_KIT[0]`
  is the neutral FFA kit), never from private values. In 3D, ALPHA wears the woodland print (an
  olive kit) and BRAVO the same print shifted to desert tan (9.9); BRAVO's kit `fabric` is ALPHA's
  through that shift, so its first-person sleeves are the tan its soldiers wear, not the UI's navy.
  UI always colours by **relationship**: friendly `--bl-color-friendly` (`#4fa8ff`), hostile
  `--bl-color-hostile` (`#ff5a4e`) (in FFA and Gun Game everyone else is hostile). In the HUD's score header
  the side is shown by a short mark under each score and by its bar, never by coloured small type. Surfaces that paint a team with `--bl-color-alpha` / `--bl-color-bravo` (lobby
  roster, loading plan, pre-round splash, post-match) follow it too: the shell names the local
  player's team on the document root (`data-own-team="alpha|bravo"`, from `ROOM_STATE` and on every
  screen change; cleared on the menu and on `ROOM_LEFT`), and `ui/styles/base.css` remaps the two
  tokens to friendly / hostile. Without a team the identity colours stand.
- Player ids are integers 1..255, unique in a room, never reused within a room's lifetime. Id 0
  means "nobody / the world". Bots are ordinary players with `isBot`.
- Weapons, equipment, surfaces and kill causes have a string id and a numeric **wire index**
  (their position in `WEAPON_IDS`, `EQUIPMENT_IDS`, `SURFACE_IDS`, `CAUSE_IDS`). Code and bus
  events use string ids; only wire formats and `SimOut` / trace records use indices.

### 2.3 Time bases

| Clock | Unit | Source | Used for |
|---|---|---|---|
| **Server time** | integer ms, monotonic from process start | ONE process-wide clock: `serverNow()` in `server/clock.js` = `Math.round(performance.now())` (a tool may drive it instead through `setServerClock(fn)`, never the game: tools/killcam-check.mjs steps an in-process server and its page in lockstep). `pong.serverTime`, `welcome.serverTime`, `MatchInfo.serverTime` are `serverNow()`; `Match.time` (the `time` of every snapshot) is driven by the same clock and never lags it by more than 2 ticks (6.1) | `rt` in cmds, `until` / `phaseEndsAt` stamps, interpolation, event times |
| **Tick** | integer per match, +1 per simulated step (60 per second; a stalled server skips time, never ticks) | `Match.tick` | snapshot ordering, event `age` |
| **Client frame time** | `performance.now()` ms | `FrameInfo.now` | local timing only; never sent except in `ping` |
| **Estimated server time** | ms | `ctx.net.serverNow()` = `performance.now() + offset` (min-RTT filtered) | converting server stamps to "seconds from now", `renderTime` |
| **Animation time** | seconds | `FrameInfo.time` (pinned by `?time=`) | wind, water, idle sway, flicker |
| **Sim timers** | seconds (floats) inside `PlayerState` | `stepPlayer` with `dt = DT` | all weapon / movement timers |
| **Accounts wall clock** | ms since the Unix epoch | `wallNow()` of the accounts service (`Date.now` unless a test injects one), days are UTC (`utcDay(ms) = floor(ms / 86400000)`), weeks start Monday 00:00 UTC | everything an account stores: `createdAt`, streak and first-of-day days, challenge periods and `endsAt`. Never used for game timing (6.7) |

Rule: a stamp named `…At`, `until` or `time` is server ms; a field named `…Timer`, `…Time`,
`…Delay`, `duration`, `dt` is seconds; anything ending `_MS` / `Ms` is milliseconds.

### 2.4 Model authoring

- All procedural models are authored **facing -Z with +Y up**, in metres, at real-world scale.
- **Weapon model origin = the pistol grip** (where the web of the firing hand meets the back of
  the grip, directly under the receiver). Barrel points along -Z; +X is the shooter's right
  (ejection side).
- **Character model origin = the centre of the feet on the ground.** A standing soldier is 1.80 m
  to the top of the helmet; eyes at 1.62 m.
- **Prop origin = centre of the footprint at ground level.** Elongated static props run along
  local X; vehicles run along local Z with the front toward -Z (see `shared/props.js`).
- Anchors are empty `THREE.Object3D` children found with `getObjectByName(name)`. Their
  **orientation semantics are fixed**:

| Anchor | On | Position | Orientation |
|---|---|---|---|
| `muzzle` | weapon | muzzle crown, on the bore axis | local -Z = bullet direction, +Y up |
| `ejection` | weapon | centre of the ejection port | local +X = direction casings leave, +Y up |
| `sight` | weapon | the ADS eye point: 6–10 cm behind the rear sight / ocular, on the sight line | local -Z = line of sight, +Y up. The viewmodel aligns this to the view camera when aiming. |
| `gripR` | weapon | the origin | identity (right hand) |
| `gripL` | weapon | support-hand point under the handguard / fore-end (pistols: front of the trigger guard) | -Z along the barrel, +Y toward the bore axis |
| `port` | `hammer`, `cinder` | centre of the loading gate under the receiver | local -Z = the direction a shell is pushed in, +Y toward the bore axis |
| `load` | `judge` only | chamber mouth of the cylinder in its swung-out pose | local -Z = into the chambers |
| `handR` | character | right palm centre | -Z = direction a held weapon's barrel points, +Y = weapon up. A weapon model parented here with identity transform is held correctly. |
| `handL` | character | left palm centre | same axes as `handR` |
| `head` | character | centre of the skull | -Z = facing |
| `chest` | character | sternum | -Z = facing |

- The anchors a weapon must expose are `WeaponDef.anchors` (the five common ones, plus `port` /
  `load` where listed). Names of animatable weapon parts, their origins and grab points are in
  9.6. Never rename an anchor or part.

### 2.5 Code conventions

- ESM, JSDoc typedefs (import shapes from `shared/types.js`), 2-space indent, single quotes,
  semicolons, named exports, files under ~500 lines.
- Naming: files `camelCase.js`; factories `createX`; constants `UPPER_SNAKE`; events `EV.UPPER_SNAKE`
  with string values `'domain:name'`; CSS classes per 10.3; ids of game content `snake_case`.
- **No per-frame allocation** in: `stepPlayer` and everything under it, any `update(dt, frame)`,
  event handlers of hot events (`LOCAL_FIRE`, `REMOTE_FIRE`, `FOOTSTEP`, `HIT`). Reuse scratch
  objects. Two V8 facts worth knowing: an object filled through computed keys
  (`obj[name] = …` in a loop) stays in dictionary mode and boxes every float written to it
  (build hot objects as literals, or copy them once with `{ ...obj }` as `createPlayerState`
  does); and a function that *returns* a float boxes it unless the call is inlined (hot helpers
  write into a module-level `Float64Array` or an out-object instead, like `detSinCos`).
- **Determinism:** anything that runs on both the server and a client and must agree (the
  simulation, map files, catalogue tables) uses only `+ − × ÷`, `Math.sqrt` and the `det*`
  functions of `shared/math.js`; never `Math.sin` / `cos` / `tan` / `atan2` / `hypot` / `exp` /
  `pow` / `log` or `**` (section 5).
- **Pooled payloads:** objects handed to you by `ctx.game` getters or as the payload of a bus
  event may be reused by their producer after your handler returns. Copy the numbers you need;
  never keep the reference.
- Errors: a subsystem method that throws is caught by `app`, logged to `window.__bl.errors`, and
  the app keeps running. Do not swallow your own errors silently; do not `alert`.
- Player-visible text is English, upper-case for labels, no emoji, no placeholder copy.

---

## 3. Data shapes

The canonical copy is `shared/types.js` (typedefs only, no runtime exports), reproduced verbatim
below. Import a type with
`/** @typedef {import('../../shared/types.js').PlayerState} PlayerState */` (adjust the relative
path).

Runtime companions (all fully implemented, see 5.7):
`shared/playerState.js` (`PLAYER_STATE_FIELDS`, `createPlayerState`, `copyPlayerState`,
`clonePlayerState`, `playerStatesEqual`, `resetForSpawn`, `reequipInPlace` (the spawn swap, 4.2), `killPlayerState`, `playerFlags`,
`heldWeaponId`, `heldGunDef`, `slotWeaponId` (the held-weapon helpers that know the
knife; `activeWeaponId` / `activeWeapon` are their deprecated aliases), `createInputCmd`,
`copyInputCmd`, `createSimOut`, `resetSimOut`),
`shared/constants.js` (every enum and tuning constant; digest in 13.1).

```js
// BREACHLINE canonical data shapes. Typedefs only: this module has no runtime
// exports. Import a type with:
//   /** @typedef {import('../shared/types.js').PlayerState} PlayerState */
// docs/CONTRACT.md section 3 mirrors this file; if they ever differ, this file wins.

// ============================================================ primitives ===

/**
 * Any object with numeric x, y, z (plain object or THREE.Vector3).
 * @typedef {{x:number, y:number, z:number}} Vec3Like
 */
/** @typedef {[number, number, number]} Vec3Tuple  [x, y, z] metres (map data) */
/** @typedef {[number, number]} Vec2Tuple  [x, z] metres (map data) */
/** @typedef {0|1|2} TeamId  0 none / FFA, 1 ALPHA, 2 BRAVO */
/** @typedef {'tdm'|'ffa'|'gungame'|'killconfirmed'|'rise'} ModeId */
/** @typedef {'kr7'|'warden'|'vesper'|'hammer'|'longbow'|'bulwark'|'p9'|'judge'|'meridian'|'cinder'} WeaponId */
/** @typedef {'frag'|'flash'|'smoke'} EquipmentId */
/** @typedef {WeaponId|'knife'|'frag'|'fall'|'world'|'prop'} CauseId  what dealt damage / killed */

// ================================================================ loadout ===

/**
 * @typedef {Object} Loadout
 * @property {WeaponId} primary    one of PRIMARY_IDS
 * @property {WeaponId} secondary  one of SECONDARY_IDS
 * @property {'flash'|'smoke'} tactical
 */
/**
 * @typedef {Object} LoadoutPreset
 * @property {string} id   'assault'|'cqb'|'breacher'|'marksman'|'recon'|'precision'|'sweeper'|'support'
 * @property {string} name
 * @property {string} desc
 * @property {Loadout} loadout
 */

// ================================================================ weapons ===

/**
 * Client view recoil parameters (radians).
 * @typedef {Object} RecoilDef
 * @property {number} vertical    upward kick per shot
 * @property {number} horizontal  horizontal amplitude
 * @property {number[]} climb     vertical multiplier per burst index (last value repeats)
 * @property {number[]} pattern   horizontal bias per burst index, -1..1 (loops)
 * @property {number} adsMult     kick multiplier at full ADS
 * @property {number} crouchMult  kick multiplier while crouched
 * @property {number} recovery    rad/s the view returns toward the pre-burst aim
 * @property {number} resetTime   seconds without firing after which burstShots resets to 0
 * @property {number} punch       visual-only camera punch per shot (does not move the aim)
 */
/**
 * @typedef {Object} WeaponDef
 * @property {WeaponId} id
 * @property {number} index           wire index (position in WEAPON_IDS)
 * @property {string} name            display name
 * @property {'ar'|'br'|'smg'|'shotgun'|'sniper'|'dmr'|'lmg'|'pistol'|'revolver'} class
 * @property {string} classLabel      e.g. 'ASSAULT RIFLE'
 * @property {'primary'|'secondary'} slotType
 * @property {string} desc            one-line loadout description
 * @property {string} caliber         flavour label
 * @property {'auto'|'semi'|'bolt'|'pump'} fireMode
 * @property {string} fireModeLabel   'AUTO'|'SEMI'|'BOLT'|'PUMP'
 * @property {number} magSize
 * @property {number} reserve         reserve ammo at spawn
 * @property {number} rpm
 * @property {number} fireInterval    60 / rpm seconds
 * @property {number} pellets         projectiles per shot
 * @property {number} pelletSpread    extra cone half-angle for multi-pellet weapons (rad)
 * @property {number} dmgNear         damage per pellet up to rangeNear
 * @property {number} dmgFar          damage per pellet from rangeFar
 * @property {number} rangeNear       metres
 * @property {number} rangeFar        metres
 * @property {number} maxRange        metres; bullets vanish beyond
 * @property {number} headMult
 * @property {number} limbMult
 * @property {number} penPower        penetration power (see ballistics.penetrationCost)
 * @property {number} adsTime         seconds hip -> full ADS (same back)
 * @property {number} adsZoom         optical magnification at full ADS
 * @property {number[]} zoomSteps     lens zoom steps the player picks from while scoped (ascending, includes adsZoom); [] = fixed at adsZoom
 * @property {number} adsMoveMult     move speed multiplier at full ADS
 * @property {'irons'|'bead'|'reddot'|'holo'|'scope3x'|'scope4x'|'scope8x'} optic
 * @property {boolean} scopeOverlay   true: full-screen scope overlay replaces the model at full ADS
 * @property {number} mobility        move speed multiplier
 * @property {number} sprintOutTime   seconds after sprint before the weapon can fire
 * @property {number} drawTime        seconds to raise
 * @property {number} holsterTime     seconds to lower
 * @property {'mag'|'shell'} reloadType
 * @property {number} reloadTime          mag: total seconds with a round chambered
 * @property {number} reloadAmmoAt        mag: time the ammo is added (cancel before = nothing happens)
 * @property {number} reloadEmptyTime     mag: total seconds from empty
 * @property {number} reloadEmptyAmmoAt   mag: ammo-in time from empty
 * @property {number} reloadStartTime     shell: seconds before the first shell cycle
 * @property {number} shellTime           shell: seconds per shell cycle
 * @property {number} shellAmmoAt         shell: time within a cycle the shell is added
 * @property {number} reloadEndTime       shell: seconds to finish
 * @property {number} reloadEndEmptyTime  shell: finish time when the reload began empty (includes the action: the pump's stroke, or the bolt's cycle)
 * @property {number} cycleTime       bolt / pump: seconds of the manual cycle (0 for others)
 * @property {number} cycleDelay      bolt / pump: seconds between the shot and the cycle starting
 * @property {number} hipSpread       cone half-angle, hip, standing still (rad)
 * @property {number} adsSpread       at full ADS (rad)
 * @property {number} moveSpread      added at full walk speed, hip (rad)
 * @property {number} adsMoveSpread   added at full walk speed, ADS (rad)
 * @property {number} airSpread       added while airborne (rad)
 * @property {number} crouchSpreadMult multiplier on hipSpread while crouched
 * @property {number} bloomPerShot    added to PlayerState.bloom per shot (rad)
 * @property {number} bloomMax        (rad)
 * @property {number} bloomDecay      rad/s
 * @property {number} adsBloomMult    bloom multiplier at full ADS
 * @property {RecoilDef} recoil
 * @property {number} tracerEvery     draw a tracer every Nth shot (1 = all, 0 = never)
 * @property {'rifle'|'pistol'|'shotgun'|'none'} shell   ejected casing type
 * @property {'fire'|'cycle'|'none'} ejectOn             when the casing leaves
 * @property {'ar'|'br'|'smg'|'shotgun'|'sniper'|'dmr'|'lmg'|'pistol'|'revolver'} soundClass
 * @property {number} loudness        metres at which bots hear the shot
 * @property {'rifle'|'smg'|'shotgun'|'sniper'|'lmg'|'pistol'} holdPose  third-person hold
 * @property {'mag_rifle'|'mag_smg'|'shell'|'mag_bolt'|'belt_box'|'mag_pistol'|'cylinder'} reloadStyle  choreography id
 * @property {'bolt'|'slide'|'pump'|'bolt_manual'|'cylinder'} action  the part that cycles when firing
 * @property {string[]} parts         animatable named parts the weapon model must expose
 * @property {string[]} anchors       anchor nodes the weapon model must expose (the five common ones + 'port' / 'load' on hand-loaded weapons)
 * @property {number} length          overall model length in metres
 * @property {number} weight          kg (viewmodel inertia)
 * @property {{damage:number, range:number, fireRate:number, mobility:number, control:number}} ui  stat bars 0..100
 */
/**
 * @typedef {Object} EquipmentDef
 * @property {EquipmentId} id
 * @property {number} index           wire index (position in EQUIPMENT_IDS)
 * @property {string} name
 * @property {'lethal'|'tactical'} slot
 * @property {string} desc
 * @property {number} count           carried at spawn
 * @property {boolean} cookable
 * @property {number} fuse            seconds from release (frag: from cook start) to detonation
 * @property {number} radius          frag: damage radius; flash: max effect distance; smoke: cloud radius
 * @property {number} innerRadius     frag: full damage inside
 * @property {number} maxDamage
 * @property {number} minDamage       frag: damage at the edge of radius
 * @property {number} throwSpeed      m/s
 * @property {number} throwLoft       radians added to the aim pitch
 * @property {number} inheritVelocity fraction of the thrower's horizontal velocity added
 * @property {number} gravity         m/s^2
 * @property {number} restitution     bounce factor (multiplied with the surface bounce)
 * @property {number} rollFriction    1/s horizontal damping while rolling
 * @property {number} duration        smoke: cloud lifetime seconds
 * @property {number} growTime        smoke: seconds to reach full radius
 * @property {number} fadeTime        smoke: seconds of final fade
 * @property {number} fullRadius      flash: full effect inside this distance
 * @property {number} maxDuration     flash: seconds at intensity 1
 * @property {number} minDuration     flash: seconds at the weakest effect
 * @property {number} behindMult      flash: intensity multiplier when facing away
 * @property {number} loudness        metres at which bots hear the detonation
 */
/**
 * One knife attack (meleeParams(kind) in shared/weapons.js): QUICK (the V
 * melee, the top-level MeleeDef numbers), SLASH or STAB.
 * @typedef {Object} MeleeAttackDef
 * @property {number} damage
 * @property {number} reach        metres from the eye
 * @property {number} halfAngle    cone half-angle (rad)
 * @property {number} cooldown     seconds from this attack's start until any melee may start again
 * @property {number} swingTime    seconds the swing occupies the hands (no fire / ADS / reload / throw / switch)
 * @property {number} strikeDelay  seconds from the start to the hit test (meleeStrike)
 */
/**
 * The knife: the quick melee (V, from any weapon) and weapon 3 (KNIFE_SLOT).
 * @typedef {Object} MeleeDef
 * @property {'knife'} id
 * @property {string} name
 * @property {string} desc
 * @property {number} reach        quick melee: metres from the eye
 * @property {number} halfAngle    quick melee: cone half-angle (rad)
 * @property {number} damage       quick melee
 * @property {number} cooldown     quick melee: seconds between swings
 * @property {number} swingTime    quick melee: seconds the swing occupies the hands (no fire / ADS / reload / throw)
 * @property {number} strikeDelay  quick melee: seconds from swing start to the hit test
 * @property {number} loudness
 * @property {number} drawTime     seconds to bring the knife up as weapon 3
 * @property {number} holsterTime  seconds to put it away for a gun
 * @property {number} speedMult    movement speed factor while the knife is out (a gun's `mobility`)
 * @property {number} backstabCos  any knife hit is a back-stab (lethal) when the horizontal way from attacker to victim and the victim's facing have at least this dot (isBackstab)
 * @property {number} backstabMinDist  ... and the two are at least this far apart horizontally (metres)
 * @property {number} coneMax      the widest any attack's cone gets once widened toward the body by atan(body radius / distance): the torso's, over the head the head's (rad; meleeTarget)
 * @property {MeleeAttackDef} slash  fire with the knife out (repeated while held)
 * @property {MeleeAttackDef} stab   ADS with the knife out
 */

// ================================================================== world ===

/**
 * @typedef {Object} SurfaceDef
 * @property {string} id
 * @property {number} index     wire index (position in SURFACE_IDS)
 * @property {string} name
 * @property {'concrete'|'dirt'|'sand'|'gravel'|'metal'|'wood'|'tile'|'soft'} footstep
 * @property {'stone'|'plaster'|'dirt'|'sand'|'metal'|'wood'|'glass'|'rubber'|'soft'} impact
 * @property {number} penCost   penetration cost per metre (Infinity = impenetrable)
 * @property {number} bounce    grenade restitution 0..1
 * @property {number[]} tints   sRGB 0xRRGGBB palette, entry 0 is the default
 */
/**
 * @typedef {Object} PropBox  collision box in prop-local space
 * @property {Vec3Tuple} min
 * @property {Vec3Tuple} max
 * @property {string} surface  surface id
 * @property {number} pen      fixed penetration cost (Infinity = impenetrable)
 * @property {boolean} decals  the visible faces coincide with this box (within 2 cm): bullet-hole decals may be placed on it
 * @property {boolean} clip    player clip: stops movement only (bullets, sight and decals pass); may rise above the model
 */
/**
 * @typedef {Object} PropDef
 * @property {string} id
 * @property {number} index
 * @property {string} name
 * @property {'container'|'crate'|'barrier'|'vehicle'|'industrial'|'street'|'furniture'|'nature'} category
 * @property {Vec3Tuple} size        visual bounding size [x, y, z] in local space
 * @property {string} surface        default surface id of its collision boxes
 * @property {boolean} collide       false: purely decorative, no collision solids at all
 * @property {boolean} bulletPass    true: its solids block players but not bullets / sight
 * @property {boolean} penetrable    true: at least one box has a finite pen cost
 * @property {number} pen            default fixed penetration cost of its boxes (Infinity = impenetrable)
 * @property {PropBox[]} boxes       empty when collide is false
 * @property {Array<{min:Vec3Tuple, max:Vec3Tuple}>} sight  drawn parts no box covers that cannot be seen through (foliage, cloth, a sign panel): each becomes a SightBlocker; empty for most props
 * @property {string[]} variants     visual variants; ['default'] when there is only one
 * @property {boolean} anyYaw        true: may be placed at any yaw (only non-colliding props; their sight boxes are centred squares and do not turn)
 * @property {string|null} emitter   looping audio emitter id: 'generator'|'ac'|'fire'|null
 * @property {{offset:Vec3Tuple, color:number, intensity:number, range:number, flicker:number}|null} light  auto-added LightDef
 * @property {boolean} sway          has wind-animated parts
 * @property {boolean} decals        at least one box takes bullet-hole decals (see PropBox.decals)
 * @property {number} hp             hit points; 0: it cannot be destroyed (CONTRACT 6.4 "Destructible props")
 * @property {number} blast          the blast of the prop that goes up, as a multiple of PROP_BLAST
 * @property {string} desc           one-line visual description (the visual brief)
 * @property {string|null} kit       the map kit whose pack draws it (CONTRACT 9.7, Kit packs); null: a procedural builder in client/src/world/props/
 */
/** @typedef {'floor'|'wall'|'roof'|'block'|'step'|'trim'|'barrier'|'prop'} SolidKind */
/**
 * Axis-aligned box. ALL collision in the game is made of these.
 * @typedef {Object} Solid
 * @property {Vec3Tuple} min
 * @property {Vec3Tuple} max
 * @property {string} surface        surface id
 * @property {number} surfaceIndex   SURFACES[surface].index
 * @property {number} tint           resolved sRGB 0xRRGGBB
 * @property {number} flags          SOLID.* bits (NO_DECAL is set by the builder on ramp steps, barriers and prop boxes without `decals`)
 * @property {number} pen            -1: cost derived from surface and path length; >= 0: fixed cost (Infinity = never)
 * @property {SolidKind} kind
 * @property {number} prop           index into MapDef.props for kind 'prop', else -1
 * @property {number} [bevel]        drawn with its visible edges rounded off by this many metres (a cut block: 0.03-0.05;
 *                                   collision stays the box; client/src/world/staticWorld.js)
 */
/**
 * Axis-aligned box that stops the eye and nothing else: a bush, cloth, a sign panel, a canopy
 * (MapBuilder.finish: one per PropDef.sight box of each placed prop, and one per trim marked
 * `sight`). Never a solid: bullets, bodies, grenades and the camera pass it. Bots and spawns see
 * with CollisionWorld.sightLine; the client's crosshair target stops at it too.
 * @typedef {Object} SightBlocker
 * @property {Vec3Tuple} min
 * @property {Vec3Tuple} max
 * @property {number} prop   index into MapDef.props of the prop that draws it, or -1
 * @property {number} solid  index into MapDef.solids of the trim that draws it, or -1
 */
/**
 * @typedef {Object} PropInstance
 * @property {string} type     prop id
 * @property {number} x
 * @property {number} y        height of the prop origin (its bottom)
 * @property {number} z
 * @property {number} yaw      radians; a multiple of PI/2 unless PropDef.anyYaw
 * @property {string} variant  one of PropDef.variants
 * @property {string} text     lettering for sign-like props ('' if none)
 * @property {number} seed     uint32 for deterministic visual variation
 */
/**
 * A static decal. In-plane basis: v ("height", the up direction of lettering) is +Y
 * for the four wall normals and -Z (north) for normals +Y / -Y; u ("width") =
 * cross(v, normal), so text reads left to right when seen from the side the normal
 * points to (floor decal: u = +X; wall facing +Z: u = +X; wall facing +X: u = -Z).
 * `rot` turns the (u, v) frame counter-clockwise about the normal, seen from that side.
 * `arrow` points along +u; `tyre_marks`, `road_line` and `road_dash` run along u.
 * @typedef {Object} Decal
 * @property {string} kind     one of DECAL_KINDS
 * @property {Vec3Tuple} pos   centre, on the surface
 * @property {Vec3Tuple} normal axis-aligned unit normal of the surface it lies on
 * @property {[number, number]} size  [width along u, height along v] metres
 * @property {number} rot      radians about the normal (the builder takes degrees)
 * @property {number} color    sRGB 0xRRGGBB, or -1 for the kind's default
 * @property {string} text     for stencil_text / poster ('' otherwise)
 * @property {number} opacity  0..1
 * @property {number} seed     uint32
 */
/**
 * @typedef {Object} LightDef
 * @property {'point'|'spot'} kind
 * @property {Vec3Tuple} pos
 * @property {number} color      sRGB 0xRRGGBB
 * @property {number} intensity  three.js light intensity (candela, physically based units)
 * @property {number} range      metres (light distance cutoff)
 * @property {Vec3Tuple} dir     spot direction, unit (point lights: [0,-1,0])
 * @property {number} angle      spot cone half-angle (rad)
 * @property {number} flicker    0 steady .. 1 strong flicker
 * @property {'none'|'bulb'|'tube'|'flood'|'lantern'|'fire'} fixture  visible fitting the environment builds at pos
 *   (a tube runs along world X, or along Z when |dir.z| > |dir.x|)
 */
/**
 * @typedef {Object} Spawn
 * @property {number} x
 * @property {number} y   feet height
 * @property {number} z
 * @property {number} yaw radians
 */
/**
 * @typedef {Object} Zone  named area for callouts and the minimap
 * @property {string} id
 * @property {string} name  shown in the HUD, e.g. 'WAREHOUSE'
 * @property {Vec2Tuple} min [x, z]
 * @property {Vec2Tuple} max [x, z]
 */
/**
 * @typedef {Object} Opening  a door or window cut into a wall (visual trim hint)
 * @property {'door'|'window'} kind
 * @property {'x'|'z'} axis     axis the wall runs along
 * @property {number} x         centre of the hole
 * @property {number} y         centre height of the hole
 * @property {number} z
 * @property {number} width     along `axis`
 * @property {number} height
 * @property {number} thickness wall thickness
 * @property {string} surface   wall surface id
 * @property {string} frame     frame surface id ('' = no frame)
 */
/**
 * @typedef {Object} RampVisual  smooth wedge drawn instead of the hidden collision steps
 * @property {Vec3Tuple} min
 * @property {Vec3Tuple} max
 * @property {'+x'|'-x'|'+z'|'-z'} dir  uphill direction (rises from min.y to max.y)
 * @property {string} surface
 * @property {number} tint      resolved sRGB colour
 */
/**
 * @typedef {Object} Cable  hanging wire between two points (visual only)
 * @property {Vec3Tuple} a
 * @property {Vec3Tuple} b
 * @property {number} sag        metres at mid span
 * @property {number} thickness  metres
 */
/**
 * Visual cylinder. Not collision: the client meshes it into the surface batch.
 * `omit` radians, centred on world down, are left open (0 = a full tube).
 * @typedef {Object} Round
 * @property {Vec3Tuple} a       one end of the axis
 * @property {Vec3Tuple} b       the other end
 * @property {number} radius
 * @property {string} surface    surface id
 * @property {number} tint       resolved sRGB colour
 * @property {number} segs       quads around the visible arc, 4..24
 * @property {boolean} caps
 * @property {number} omit       radians centred on world down
 */
/**
 * @typedef {Object} CameraShot  one key of the menu / loading cinematic path
 * @property {Vec3Tuple} pos
 * @property {Vec3Tuple} look
 */
/**
 * @typedef {Object} LightingPreset
 * @property {string} timeOfDay      label, e.g. 'golden hour'
 * @property {Vec3Tuple} sunDir      unit vector pointing from the ground TOWARD the sun
 * @property {number} sunColor       sRGB 0xRRGGBB
 * @property {number} sunIntensity   DirectionalLight intensity
 * @property {number} skyTurbidity   three Sky addon
 * @property {number} skyRayleigh
 * @property {number} skyMie         mieCoefficient
 * @property {number} skyMieG        mieDirectionalG
 * @property {number} skyClouds      cloud cover of the visible sky, 0..1 (the Sky addon's cloudCoverage; 0 = clear)
 * @property {number} ambientIntensity  image-based lighting multiplier
 * @property {number} interiorAmbient  0..1 extra ambient the baker adds under roofs (0 = none)
 * @property {{color: number, intensity: number}} groundBounce  warm light off the ground and sunlit walls into the shade: a hemisphere light's ground half (sRGB colour; intensity 0 = none), occluded by the bake like the sky
 * @property {number} fogColor       sRGB 0xRRGGBB
 * @property {number} fogDensity     exponential fog density
 * @property {number} exposure       tone mapping exposure
 * @property {{temperature:number, tint:number, contrast:number, saturation:number, splitTone:number, vignette:number}} grade
 * @property {Vec2Tuple} windDir     unit horizontal [x, z]
 * @property {number} windStrength   0..1
 * @property {number} dust           0..1 airborne dust density
 * @property {'harbour'|'desert'|'range'} ambience  audio ambience bed
 * @property {'harbour'|'desert'|'range'} backdrop  what the environment builds beyond the walls
 */
/**
 * @typedef {Object} MapDef
 * @property {string} id
 * @property {string} name
 * @property {string} blurb                 one-line description for the lobby
 * @property {{min:Vec3Tuple, max:Vec3Tuple}} bounds  playable volume
 * @property {Solid[]} solids               authored solids first, then prop solids
 * @property {number} worldSolidCount       solids[0 .. worldSolidCount-1] are authored
 * @property {SightBlocker[]} sightBlockers what hides without stopping anything (marked trims first, then props); not in the hash
 * @property {PropInstance[]} props
 * @property {Decal[]} decals
 * @property {LightDef[]} lights            at most MAP_MAX_LIGHTS
 * @property {{alpha:Spawn[], bravo:Spawn[], ffa:Spawn[]}} spawns
 * @property {Zone[]} zones
 * @property {LightingPreset} lighting
 * @property {{minX:number, minZ:number, maxX:number, maxZ:number}} minimap
 * @property {Opening[]} openings
 * @property {RampVisual[]} ramps
 * @property {Cable[]} cables
 * @property {Round[]} rounds          visual cylinders (MapBuilder.cylinder); not collision
 * @property {{y:number, min:Vec2Tuple, max:Vec2Tuple}|null} water  water plane (level y) or null
 * @property {CameraShot[]} cinematic       at least 2 shots
 * @property {number} hash                  uint32 of the collision data and spawns; the server sends it as MatchInfo.mapHash and the client refuses to play on a mismatch
 */
/**
 * @typedef {Object} MapMeta  registry entry (see shared/maps/index.js)
 * @property {string} id
 * @property {string} name
 * @property {string} blurb
 * @property {boolean} devOnly    not offered in the lobby unless nothing else is available
 * @property {boolean} available  its file loaded and built without error
 */

// ============================================================= simulation ===

/**
 * One tick of player input. Sent as [seq, buttons, yaw, pitch, slot, rt].
 * @typedef {Object} InputCmd
 * @property {number} seq      strictly increasing per client, starts at 1
 * @property {number} buttons  BUTTON.* bits
 * @property {number} yaw      radians, rounded to ANGLE_DECIMALS, wrapped to (-PI, PI]
 * @property {number} pitch    radians, rounded, clamped to +-PITCH_LIMIT
 * @property {0|1|2} slot      weapon slot the player wants active (2 = KNIFE_SLOT)
 * @property {number} rt       server time (integer ms) remote players were rendered at
 */
/**
 * The complete simulated state of one player. Field list and order are
 * defined by PLAYER_STATE_FIELDS in shared/playerState.js. Timers are seconds.
 * @typedef {Object} PlayerState
 * @property {number} id
 * @property {TeamId} team
 * @property {boolean} alive
 * @property {number} health          0..100 (float while regenerating)
 * @property {number} spawnProt       seconds of spawn protection left
 * @property {number} x               feet centre
 * @property {number} y
 * @property {number} z
 * @property {number} vx
 * @property {number} vy
 * @property {number} vz
 * @property {number} yaw             copied from the last cmd
 * @property {number} pitch
 * @property {boolean} onGround
 * @property {boolean} crouched       hull is at crouch height (true while sliding)
 * @property {number} crouchT         0 standing .. 1 crouched, smoothed (eye height, hit zones)
 * @property {number} lean            −1 left .. 1 right: blend progress after the wall clamp; leanAmount() of it is the eased offset (CONTRACT 5.2 rule 14)
 * @property {boolean} sprinting       sprint is active; a ground state: cleared on the tick the player leaves the ground
 * @property {boolean} tacSprinting    tactical sprint is active (sprinting, or airborne out of one)
 * @property {number} stamina         0..1 sprint pool (CONTRACT 5.2 rule 13), full = 1
 * @property {number} staminaDelay    seconds until the pool starts to refill (STAMINA_DELAY after any spend)
 * @property {boolean} winded          spent to 0; no sprint or tactical sprint until stamina is back to STAMINA_RESUME
 * @property {boolean} sliding
 * @property {number} slideTimer      seconds left in the slide
 * @property {number} slideCooldown   seconds until another slide may start
 * @property {number} slideDirX       unit XZ slide direction
 * @property {number} slideDirZ
 * @property {number} mantleTimer     seconds left in a mantle (0 = not mantling)
 * @property {number} mantleTotal     length of the current mantle, seconds
 * @property {number} mantleX0        feet position where the mantle started
 * @property {number} mantleY0
 * @property {number} mantleZ0
 * @property {number} mantleX1        feet position on the ledge where it ends
 * @property {number} mantleY1
 * @property {number} mantleZ1
 * @property {number} fallPeakY       highest y since last on ground (fall damage)
 * @property {number} airTime         seconds airborne; kept through the landing tick, 0 from the next grounded tick
 * @property {number} stepDist        metres walked since the last footstep
 * @property {number} groundSurface   surface index under the feet, -1 airborne
 * @property {number} prevButtons     buttons of the previous cmd (edge detection)
 * @property {number} lastSeq         seq of the last cmd applied
 * @property {[WeaponId, WeaponId]} weapons  slot 0 primary, slot 1 secondary (the knife, slot 2, has no entry)
 * @property {'flash'|'smoke'} tactical
 * @property {0|1|2} slot             weapon currently in the hands: 0 primary, 1 secondary, 2 the knife (KNIFE_SLOT)
 * @property {-1|0|1|2} nextSlot      slot being switched to while holstering, else -1
 * @property {number} switchTimer     seconds left of the holster (nextSlot >= 0) or draw (nextSlot < 0)
 * @property {[number, number]} ammo      rounds in the magazine per gun slot
 * @property {[number, number]} reserve   reserve rounds per gun slot
 * @property {number} fireCooldown    seconds until the next shot is allowed, counted down at the START of each tick (may dip to -DT to keep the average rate exact)
 * @property {number} fireBuffer      seconds a buffered trigger press stays valid (any fire mode; frozen during sprint-out and SHELL_END)
 * @property {number} sprintOutTimer  seconds until firing is allowed after sprinting
 * @property {number} adsProgress     0 hip .. 1 aimed
 * @property {boolean} aiming         ADS was wanted on the last tick (adsProgress is moving toward 1); pairs adsIn / adsOut
 * @property {number} bloom           radians of accumulated spread: grows per shot, holds while burstTimer > 0, then decays
 * @property {number} burstShots      shots in the current burst (recoil pattern index)
 * @property {number} burstTimer      seconds until burstShots resets
 * @property {number} cycleTimer      seconds left of cycleDelay + cycleTime (bolt / pump)
 * @property {number} reloadPhase     RELOAD.*
 * @property {number} reloadTimer     seconds ELAPSED in the current reload phase
 * @property {boolean} reloadEmpty    the reload started with an empty magazine
 * @property {boolean} reloadInserted ammo already added in this phase / shell cycle
 * @property {number} lethalCount
 * @property {number} tacticalCount
 * @property {number} equipPhase      EQUIP_PHASE.*
 * @property {number} equipKind       EQUIP_KIND.* being cooked / thrown
 * @property {number} equipTimer      seconds ELAPSED in the current equip phase
 * @property {number} cookTimer       seconds the frag has been cooking
 * @property {number} meleeTimer      seconds left of the melee cooldown (swing in progress while > cooldown - swingTime of meleeKind)
 * @property {number} meleeKind       MELEE_KIND.* of the running (or last) melee: QUICK (V), SLASH (fire) or STAB (ADS) with the knife
 * @property {number} meleeBuffer     a melee press remembered during the cooldown, after the strike (5.3 rule 3): 0 none, else MELEE_KIND.* + 1
 * @property {boolean} downed         RISE: on the knees with the sidearm (set and cleared by the server only; the sim holds the kneel, 5.4 rule 2a)
 */
/**
 * @typedef {Object} ShotAction  one trigger pull (all pellets)
 * @property {WeaponId} weapon
 * @property {number} weaponIndex
 * @property {number} seq         cmd seq that fired
 * @property {number} seed        shotSeed(playerId, seq)
 * @property {number} ox          eye position at the shot
 * @property {number} oy
 * @property {number} oz
 * @property {number} yaw         cmd aim
 * @property {number} pitch
 * @property {number} spread      cone half-angle used for every pellet (rad)
 * @property {number} pellets
 * @property {number} burstIndex  burstShots before this shot
 * @property {number} subTick     seconds (0 .. DT) the weapon had already been ready before this tick: -fireCooldown at the moment of firing. Presenting the shot DT - subTick late puts a burst on the exact fireInterval grid.
 */
/**
 * @typedef {Object} ThrowAction
 * @property {EquipmentId} kind
 * @property {number} ox          launch point: throwOrigin(eye, yaw) clamped into the thrower's own hull (the eye itself for a frag cooked to the end)
 * @property {number} oy
 * @property {number} oz
 * @property {number} vx
 * @property {number} vy
 * @property {number} vz
 * @property {number} fuse  seconds left (frag: fuse minus cook time; <= 0 means it detonates in the hand)
 */
/**
 * Discrete actions produced by ONE stepPlayer call. Reset with resetSimOut
 * before each call. At most one shot / throw per tick.
 * @typedef {Object} SimOut
 * @property {boolean} jumped
 * @property {boolean} landed          airborne -> grounded this tick (never set by a ground snap down stairs)
 * @property {number} landSpeed       downward speed at touchdown (m/s)
 * @property {number} fallDamage      damage the server must apply (0 = none)
 * @property {boolean} slideStart
 * @property {boolean} slideEnd
 * @property {boolean} footstep
 * @property {number} footstepSurface surface index
 * @property {number} footstepKind    STEP_KIND.*
 * @property {number} stepY           signed metres the feet were snapped this tick without leaving the ground: + step-up, - step-down (camera smoothing)
 * @property {boolean} fired
 * @property {ShotAction} shot        valid when fired
 * @property {boolean} dryFire        FIRE press edge on an empty, idle weapon (hands free, not reloading)
 * @property {boolean} cycleStart     bolt / pump cycle begins this tick
 * @property {boolean} reloadStart
 * @property {boolean} reloadInsert   magazine ammo added, or one shell inserted
 * @property {boolean} reloadEnd      reload finished normally
 * @property {boolean} reloadCancel   reload aborted (switch, melee, throw, shell reload interrupted by fire)
 * @property {boolean} switchStart    holster began
 * @property {number} switchTo        slot being switched to (valid with switchStart)
 * @property {boolean} switchEnd      new weapon is up and ready
 * @property {boolean} adsIn          aiming began (state.aiming false -> true); always followed by exactly one adsOut
 * @property {boolean} adsOut         aiming ended (state.aiming true -> false), whatever adsProgress had reached
 * @property {boolean} meleeStart     swing began (which attack: state.meleeKind)
 * @property {boolean} meleeStrike    hit test moment (strikeDelay of state.meleeKind after the start)
 * @property {number} equipStart      EQUIP_KIND.* that began cooking / winding up this tick, else 0
 * @property {boolean} thrown
 * @property {ThrowAction} throwAction valid when thrown
 */
/**
 * @typedef {Object} MoveResult  written by CollisionWorld.moveBox
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {boolean} hitX       movement was blocked along X
 * @property {boolean} hitY       blocked along Y (floor or ceiling)
 * @property {boolean} hitZ
 * @property {boolean} onGround   standing on a solid after the move
 * @property {number} groundSolid index of the solid stood on, -1
 * @property {number} stepped     signed metres the box was snapped vertically by the step logic: + onto an obstacle, - down onto a lower surface (the snap only, not the ordinary fall of the same call)
 */
/**
 * @typedef {Object} RayHit  written by CollisionWorld.raycast
 * @property {number} t        distance along the ray
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} nx       axis-aligned unit normal of the face hit
 * @property {number} ny
 * @property {number} nz
 * @property {number} solid    index into the world's solids
 * @property {number} surface  surface index
 */
/**
 * @typedef {Object} BulletImpact
 * @property {number} t
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} nx       normal of the face (pointing out of the solid)
 * @property {number} ny
 * @property {number} nz
 * @property {number} solid
 * @property {number} surface  surface index
 * @property {boolean} exit    false: entry hole; true: exit hole after a penetration
 * @property {number} mul      damage multiplier of the bullet AFTER this impact
 */
/**
 * @typedef {Object} BulletTrace  written by CollisionWorld.traceBullet
 * @property {number} count          number of valid entries in impacts
 * @property {BulletImpact[]} impacts preallocated, entry and exit records in order of t
 * @property {number} endT           distance at which the bullet stopped (== maxDist if it never did)
 * @property {boolean} stopped       true: it ended inside a solid; false: flew to maxDist
 */
/**
 * A grenade in flight as simulated by shared/sim/projectiles.js (server, client prediction, viewer).
 * @typedef {Object} SimProjectile
 * @property {number} id        unique per match (negative for a not yet confirmed client prediction)
 * @property {EquipmentId} kind
 * @property {number} kindIndex equipment wire index
 * @property {number} owner     thrower player id
 * @property {number} x         centre
 * @property {number} y
 * @property {number} z
 * @property {number} vx
 * @property {number} vy
 * @property {number} vz
 * @property {number} fuse      seconds left
 * @property {boolean} resting  lying / rolling on a floor
 * @property {number} bounceCooldown seconds until the next bounce may be reported
 * @property {boolean} alive    false once it exploded or left the world
 */
/**
 * @typedef {Object} ProjectileStepOut  written by stepProjectile
 * @property {boolean} bounced  a bounce worth a sound happened this tick
 * @property {number} speed     speed before that impact (m/s)
 * @property {number} surface   surface index hit
 * @property {number} x         bounce contact point
 * @property {number} y
 * @property {number} z
 * @property {boolean} exploded the fuse ran out this tick (the explosion centre is the projectile's x, y, z)
 * @property {boolean} lost     it fell out of the world (no explosion)
 */
/**
 * @typedef {Object} PlayerHit  written by rayVsPlayer
 * @property {number} t
 * @property {number} zone  ZONE.*
 * @property {number} x
 * @property {number} y
 * @property {number} z
 */

// ============================================================== rooms/match ===

/**
 * @typedef {Object} RoomSettings
 * @property {string} mapId
 * @property {ModeId} mode
 * @property {number} scoreLimit     one of SCORE_LIMITS[mode]
 * @property {number} timeLimit      minutes, one of TIME_LIMITS
 * @property {number} botCount       0..MAX_BOTS bots wanted (capped so the room never exceeds MAX_PLAYERS)
 * @property {'recruit'|'regular'|'veteran'} botDifficulty
 * @property {boolean} isPublic      a public match: Quick Play seats players in its running match, and after a match each
 *                                   player moves on alone (no lobby, no BACK TO ROOM; CONTRACT 4.2)
 */
/**
 * @typedef {Object} LobbyPlayer
 * @property {number} id        1..255, unique in the room
 * @property {string} name
 * @property {TeamId} team      0 in FFA
 * @property {boolean} isBot
 * @property {boolean} isHost
 * @property {Loadout} loadout
 * @property {number} ping      ms (0 for bots)
 * @property {boolean} loaded   in a running match and finished loading the map
 * @property {number} level     the player's level (0 for bots, 1 for a human without an account record)
 * @property {string} title     the equipped title's display name, '' = none
 * @property {string} card      the equipped player-card id, 'card_basic' by default
 * @property {string} camo      the equipped camo id, 'stock' by default
 * @property {boolean} supporter supported the game (the Supporter badge)
 * @property {boolean} guest    a human playing without an account
 * @property {boolean} ready    ready for the next match (said in the lobby); cleared when a match starts
 * @property {boolean} onSummary still on the summary of a match they played: not back in the room yet (private:
 *                              BACK TO ROOM; public: PLAY AGAIN). Never put into a match by anybody else
 */
/**
 * @typedef {Object} RoomState  full lobby state, re-sent on every change
 * @property {string} code      5 character room code
 * @property {number} hostId
 * @property {'lobby'|'match'} phase
 * @property {RoomSettings} settings
 * @property {LobbyPlayer[]} players  humans and bots, ascending id
 * @property {number} maxPlayers
 */
/**
 * @typedef {Object} ScoreRow
 * @property {number} id
 * @property {number} kills
 * @property {number} deaths
 * @property {number} assists
 * @property {number} score
 * @property {number} ping    ms
 * @property {number} streak  current kill streak
 */
/**
 * @typedef {Object} SweepInfo  an active Recon Sweep
 * @property {TeamId} team  team that sees enemies (0 in FFA)
 * @property {number} id    player who earned it (the only viewer in FFA)
 * @property {number} until server ms
 */
/**
 * @typedef {Object} MatchInfo  sent with matchStart (also to a mid-match joiner)
 * @property {number} matchId
 * @property {string} mapId
 * @property {number} mapHash      MapDef.hash of the server's map; the client compares it with its own build of the map
 * @property {ModeId} mode
 * @property {number} scoreLimit
 * @property {number} timeLimitMs
 * @property {number} phase        PHASE.*
 * @property {number} phaseEndsAt  server ms the current phase ends (0 = open ended)
 * @property {number} serverTime   server ms when the message was built
 * @property {number} tick
 * @property {[number, number]} teamScores  [ALPHA, BRAVO]
 * @property {ScoreRow[]} scores
 * @property {SweepInfo[]} sweeps
 * @property {Array<{id:number, x:number, y:number, z:number, team:number}>} tags  dog tags on the ground when the message is sent; empty outside Kill Confirmed
 * @property {Array<{id:number, x:number, y:number, z:number}>} ammoDrops  ammo boxes on the ground when the message is sent; empty outside the modes that drop them (6.4a)
 * @property {boolean} guided      a newcomer's guided first match (6.1): recruit bots, nobody else seated; the client hides the room code and its Debrief says the ready line
 * @property {number} bounty      MOST WANTED: who holds the bounty when the message is built, 0 = nobody (6.4 "Bounty")
 */
/**
 * @typedef {Object} ResultRow  final scoreboard row (self-contained: survives players leaving)
 * @property {number} id
 * @property {string} name
 * @property {TeamId} team
 * @property {boolean} isBot
 * @property {number} kills
 * @property {number} deaths
 * @property {number} assists
 * @property {number} score
 * @property {number} headshots
 * @property {number} bestStreak
 * @property {number} shots     trigger pulls of the match (the server's count: a shotgun blast is one, the knife none)
 * @property {number} hits      of those, the shots that damaged anyone (accuracy = hits / shots; the Match report)
 * @property {number} rises     RISE: times the player rose from the knees (0 in every other mode)
 * @property {number} finishes  RISE: downed enemies the player finished by hand (a bleed-out credit is not one)
 * @property {number} damage       health the player removed from other players (a hit counts what the victim had at most)
 * @property {number} damageTaken  health the player lost, to anyone or anything (a fall, its own grenade)
 * @property {number} aliveMs      ms the player was alive in the live phase (never the pre-round)
 * @property {number} downs        RISE: times the player went down (0 in every other mode)
 * @property {number} drops        RISE: enemies the player dropped to their knees
 * @property {number} bleedOuts    RISE: times the player bled out on its knees
 * @property {WeaponStat[]} weapons  one per weapon used (a gun, `knife`, `frag`), most kills first, then the most damage
 * @property {Record<string, number>} medals  medal and streak step ids the player earned (MEDALS, STREAKS), each with its count; none = {}
 */
/**
 * @typedef {Object} WeaponStat  one weapon of a ResultRow (the server's own count, PROTOCOL 16)
 * @property {string} id         a CAUSE_IDS id: a weapon id, `knife`, `frag` or `prop` (a prop that went up)
 * @property {number} kills
 * @property {number} shots      trigger pulls (a shotgun shell is one; the knife and the frag none)
 * @property {number} hits       of those, the shots that damaged anyone (one however many pellets landed)
 * @property {number} headshots  kills by a headshot
 * @property {number} damage     health it removed from other players
 */
/**
 * @typedef {Object} MatchResult
 * @property {number} matchId
 * @property {ModeId} mode
 * @property {string} mapId
 * @property {'score'|'time'|'forfeit'} reason
 * @property {boolean} draw
 * @property {TeamId} winnerTeam   0 in FFA or on a draw
 * @property {number} winnerId     FFA winner id, else 0
 * @property {[number, number]} teamScores
 * @property {ResultRow[]} rows    sorted by score descending
 * @property {number} mvpId        highest score (0 if nobody scored)
 * @property {number} durationMs
 */

// =============================================================== snapshot ===

/**
 * What everyone else sees of a player. Wire: [id, flags, x, y, z, yaw, pitch, weapon, health]
 * with positions in cm and angles in mrad.
 * @typedef {Object} PublicPlayerState
 * @property {number} id
 * @property {number} flags   PFLAG.* bits: alive, crouched, sprinting, sliding, ads, reloading, firing, onGround, spawnProt, switching, equip, melee, stab, downed
 * @property {number} x       feet centre
 * @property {number} y
 * @property {number} z
 * @property {number} yaw
 * @property {number} pitch
 * @property {number} weapon  wire index of what is in the hands: a gun's WeaponDef.index, or KNIFE_WIRE_INDEX (heldWeaponFromWire)
 * @property {number} health  integer 0..100
 * @property {number} lean    −1 left .. 1 right, quantised to 1/100 on the wire (0 for a row without it)
 */
/**
 * @typedef {Object} ProjectileState  a grenade in flight
 * @property {number} id     unique per match
 * @property {number} kind   equipment wire index
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} owner  thrower player id
 */
/**
 * @typedef {Object} SmokeState  an active smoke cloud
 * @property {number} id     the projId that created it
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} radius full radius in metres
 * @property {number} until  server ms when it is gone (started at until - duration)
 */
/**
 * Decoded snapshot.
 * @typedef {Object} Snapshot
 * @property {number} tick
 * @property {number} time        server ms of this tick
 * @property {number} ack         last cmd seq applied for the recipient
 * @property {number} phase       PHASE.*
 * @property {number} timeLeft    ms left in the current phase (0 = open ended)
 * @property {[number, number]} teamScores
 * @property {PlayerState|null} self  the recipient's full state after `ack` (null until it has an entity)
 * @property {PublicPlayerState[]} players  every OTHER player that has an entity (alive or dead)
 * @property {ProjectileState[]} projectiles
 * @property {SmokeState[]} smokes
 * @property {GameEvent[]} events  everything that happened since the previous snapshot, in order
 * @property {ScoreRow[]|null} scores  present only when the scoreboard changed (and once a second for pings)
 */

// ================================================================= events ===
// Authoritative events carried in snapshots. `type` is the discriminator.
// Every event also carries an EventStamp: the server stamps `tick` in
// Match.emit, the wire carries it as an age relative to the snapshot, and
// unpackEvent restores `tick` and `time`.

/**
 * @typedef {Object} EventStamp
 * @property {number} tick  server tick the event happened on
 * @property {number} time  server ms of that tick (filled by unpackEvent; the server may leave it unset)
 */

/**
 * A weapon fired. `ends` holds one record per pellet: x, y, z of where the
 * pellet stopped (metres) followed by its HIT_KIND.
 * @typedef {Object} FireEvent
 * @property {'fire'} type
 * @property {number} id     shooter
 * @property {number} w      weapon wire index
 * @property {number} seq    cmd seq (lets the shooter match its prediction)
 * @property {number} ox     eye origin
 * @property {number} oy
 * @property {number} oz
 * @property {number[]} ends flat [x, y, z, kind] * pellets
 */
/**
 * @typedef {Object} HitEvent
 * @property {'hit'} type
 * @property {number} victim
 * @property {number} attacker  0 for fall / world damage
 * @property {number} dmg       integer damage applied (summed over the pellets of one shot)
 * @property {number} zone      ZONE.* of the most damaging pellet (ZONE.NONE for explosions, falls)
 * @property {number} x         hit point
 * @property {number} y
 * @property {number} z
 * @property {number} hp        victim health after the hit (integer)
 * @property {boolean} fatal
 * @property {number} cause     index into CAUSE_IDS
 * @property {number} sx        source position (attacker eye or explosion centre)
 * @property {number} sy
 * @property {number} sz
 */
/**
 * @typedef {Object} KillEvent
 * @property {'kill'} type
 * @property {number} killer    0 for fall / world; equals victim for suicide
 * @property {number} victim
 * @property {number} cause     index into CAUSE_IDS
 * @property {boolean} headshot
 * @property {number[]} assists player ids
 * @property {number} dist      metres between killer and victim
 * @property {number} medals    MEDAL.* bits earned by the killer
 * @property {number} streak    killer's streak after this kill
 * @property {number} score     points awarded to the killer (kill + bonuses)
 * @property {number} killerHp  killer health at that moment
 * @property {number} x         victim feet position at death
 * @property {number} y
 * @property {number} z
 * @property {number} dx        unit horizontal direction of the killing force
 * @property {number} dz
 */
/**
 * @typedef {Object} SpawnEvent
 * @property {'spawn'} type
 * @property {number} id
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} yaw
 * @property {number} w0   primary wire index
 * @property {number} w1   secondary wire index
 * @property {number} tac  tactical equipment wire index
 */
/**
 * A grenade left a hand. Carries the full launch state so a client can show or
 * simulate the flight (shared/sim/projectiles.js) without waiting for snapshots.
 * @typedef {Object} ThrowEvent
 * @property {'throw'} type
 * @property {number} id      thrower
 * @property {number} kind    equipment wire index
 * @property {number} projId
 * @property {number} x       launch position
 * @property {number} y
 * @property {number} z
 * @property {number} vx      launch velocity (m/s)
 * @property {number} vy
 * @property {number} vz
 * @property {number} fuse    seconds left at launch
 */
/**
 * A grenade went off. For smoke this is the pop; the cloud itself is in Snapshot.smokes.
 * @typedef {Object} ExplodeEvent
 * @property {'explode'} type
 * @property {number} kind    equipment wire index
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} owner
 * @property {number} projId
 */
/**
 * @typedef {Object} MeleeEvent
 * @property {'melee'} type
 * @property {number} id
 * @property {number} hit      HIT_KIND.*
 * @property {number} x        strike point (end of the attack's reach on a miss)
 * @property {number} y
 * @property {number} z
 * @property {number} surface  surface index for a world hit, else -1
 * @property {number} victim   player id for a player hit, else 0
 * @property {boolean} kill    the hit is fatal (the `hit` / `kill` events that follow say so too)
 * @property {number} kind     MELEE_KIND.* of the attack: QUICK, SLASH or STAB
 */
/**
 * @typedef {Object} ReloadEvent
 * @property {'reload'} type
 * @property {number} id
 * @property {number} w      weapon wire index
 * @property {boolean} empty
 */
/**
 * @typedef {Object} AnnounceEvent
 * @property {'announce'} type
 * @property {number} code  ANNOUNCE.*
 * @property {number} team  subject team or 0
 * @property {number} id    subject player or 0
 */
/**
 * A kill streak milestone (every SWEEP_EVERY_KILLS kills grants a Recon Sweep).
 * @typedef {Object} StreakEvent
 * @property {'streak'} type
 * @property {number} id
 * @property {number} count
 * @property {number} team
 * @property {number} sweepUntil  server ms the sweep lasts until, 0 if this milestone grants none
 */
/**
 * @typedef {Object} BounceEvent  a grenade bounced
 * @property {'bounce'} type
 * @property {number} projId
 * @property {number} kind
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} speed    impact speed m/s
 * @property {number} surface  surface index
 */
/**
 * Gun Game moved a player one rung. `up` is a promotion; false is a demotion.
 * The victim of a demotion is already dead: the lower weapon is equipped on respawn.
 * @typedef {Object} RungEvent
 * @property {'rung'} type
 * @property {number} id
 * @property {number} rung  1-based ladder rung after the change
 * @property {boolean} up
 */
/**
 * A Kill Confirmed dog tag dropped where a player died.
 * @typedef {Object} TagEvent
 * @property {'tag'} type
 * @property {number} id
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {TeamId} team  the victim's team
 */
/**
 * Somebody took a dog tag. `confirm` scores the killer's team; a deny does not.
 * @typedef {Object} TagTakeEvent
 * @property {'tagtake'} type
 * @property {number} id
 * @property {number} by  the player who took it
 * @property {boolean} confirm
 */
/**
 * A dog tag expired, or its owner left the match.
 * @typedef {Object} TagEndEvent
 * @property {'tagend'} type
 * @property {number} id
 */
/**
 * RISE: lethal damage dropped a player to its knees (after that damage's `hit`, which is not fatal).
 * @typedef {Object} DownEvent
 * @property {'down'} type
 * @property {number} id     the downed player
 * @property {number} by     who dropped it (its own id for its own grenade)
 * @property {number} cause  causeIndex of what dropped it
 * @property {number} ms     the down timer: it bleeds out this long after the event
 */
/**
 * RISE: a downed player is eliminated, just before its `kill` (one killfeed line: "by finished id").
 * @typedef {Object} FinishEvent
 * @property {'finish'} type
 * @property {number} id     the downed player
 * @property {number} by     who is credited: the finisher, or the dropper (a bleed-out, a fall); 0 = nobody, id = itself
 * @property {boolean} bleed the down timer ran out
 */
/**
 * RISE: a downed player dropped or eliminated an enemy and is back on its feet. The rise denies the kill.
 * @typedef {Object} RiseEvent
 * @property {'rise'} type
 * @property {number} id     who rose
 * @property {number} by     the enemy whose drop or elimination earned it
 * @property {number} hp     health after the rise
 */
/**
 * Ammo dropped where a player was killed by another.
 * @typedef {Object} AmmoEvent
 * @property {'ammo'} type
 * @property {number} id
 * @property {number} x
 * @property {number} y
 * @property {number} z
 */
/**
 * Somebody took an ammo box: one magazine of reserve for the gun in its hands.
 * @typedef {Object} AmmoTakeEvent
 * @property {'ammotake'} type
 * @property {number} id
 * @property {number} by    the player who took it
 * @property {number} slot  the gun slot topped up (0 or 1)
 * @property {number} rounds  reserve rounds added
 */
/**
 * An ammo box expired, or went when the cap made room for a newer one.
 * @typedef {Object} AmmoEndEvent
 * @property {'ammoend'} type
 * @property {number} id
 */
/**
 * MOST WANTED (6.4 "Bounty"): who holds the bounty changed. One holder at a time: the highest life streak of at
 * least BOUNTY.STREAK, the earliest to reach it on a tie. `prev`'s bounty ended: `by` eliminated it and was paid
 * `score` (SCORE.BOUNTY), or `by` is 0 (it died with nobody credited, left, was overtaken, or the match ended).
 * @typedef {Object} BountyEvent
 * @property {'bounty'} type
 * @property {number} id     the holder now, 0 = nobody
 * @property {number} prev   the holder before, 0 = nobody (a first holder)
 * @property {number} by     who ended prev's bounty by eliminating it (the kill's credit), 0 = nobody
 * @property {number} score  the bonus paid to `by` (0 when by is 0)
 */
/**
 * A prop went up (CONTRACT 6.4 "Destructible props"): the prop that burnt, where it burnt, and who
 * shot it there. Its solid no longer stops a bullet, and its blast is what it does to what is near it.
 * @typedef {Object} PropBlownEvent
 * @property {'propblown'} type
 * @property {number} prop  the map's prop index (MapDef.props)
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} by    the player whose shot blew it up (the last one to hit it), 0: nobody
 */
/** @typedef {(FireEvent|HitEvent|KillEvent|SpawnEvent|ThrowEvent|ExplodeEvent|MeleeEvent|ReloadEvent|AnnounceEvent|StreakEvent|BounceEvent|RungEvent|TagEvent|TagTakeEvent|TagEndEvent|DownEvent|FinishEvent|RiseEvent|AmmoEvent|AmmoTakeEvent|AmmoEndEvent|BountyEvent|PropBlownEvent) & EventStamp} GameEvent */

// ================================================================= client ===

/**
 * Persisted user settings (localStorage key 'unkneel.settings.v1'; read once from 'breachline.settings.v1' when empty).
 * @typedef {Object} Settings
 * @property {string} callsign          '' until the player enters one
 * @property {Loadout} loadout
 * @property {number} sensitivity       0.1..10, default 1 (1 = 0.0022 rad per mouse count)
 * @property {number} adsSensitivity    0.2..2 multiplier while aiming, default 1
 * @property {boolean} invertY          default false
 * @property {number} touchSensitivity  0.2..4 multiplier for touch drag look, default 1
 * @property {number} touchButtonOpacity 0.2..1, default 0.72
 * @property {number} touchButtonSize   48..88 px, default 64
 * @property {number} gamepadSensitivity 0.2..4 multiplier for right-stick look, default 1
 * @property {number} fov               70..110 horizontal degrees at 16:9, default 103
 * @property {number} volMaster         0..1, default 0.8
 * @property {number} volEffects        0..1, default 1
 * @property {number} volAmbience       0..1 ambience (wind, machinery, room tone), default 0.7
 * @property {number} volMusic          0..1 music only: the menu and the match's (reactive, 9.11); the stings follow volEffects; default 0.35
 * @property {number} volUi             0..1, default 0.8
 * @property {boolean} muted            default false
 * @property {'auto'|'low'|'medium'|'high'|'ultra'} quality  default 'auto'
 * @property {boolean} adsToggle        false = hold to aim (default)
 * @property {boolean} crouchToggle     false = hold to crouch (default)
 * @property {boolean} leanToggle       false = hold to lean (default); true = press to lean, the same key again comes back, the other key switches sides
 * @property {boolean} showFps          default false
 * @property {boolean} showPing         default false (off: the HUD shows the ping only while it is slow)
 * @property {boolean} killcam          default true (a death replays from the killer's eyes, 7.5 "Killcam")
 * @property {'small'|'medium'|'large'} hudSize  how large the HUD is drawn (shared/hudSize.js), default 'medium'
 * @property {boolean} sprintToggle     true = tap sprint once and keep sprinting while moving forward (default)
 * @property {'off'|'subtle'|'strong'} enemyHighlight  edge glow on enemy soldiers, default 'subtle'
 * @property {'red'|'yellow'|'magenta'} enemyColor  colour of that glow (colour-blind options), default 'red'
 * @property {'auto'|'dot'|'plus'|'plusdot'|'t'|'x'|'circle'|'circledot'|'chevron'|'brackets'} crosshairStyle  default 'auto' (the weapon's own)
 * @property {'white'|'green'|'yellow'|'cyan'|'pink'|'red' or '#rrggbb'} crosshairColor  default 'white'
 * @property {number} crosshairSize  1..20 arm length in px at HUD scale 1, default 9
 * @property {number} crosshairThickness  1..6, default 2
 * @property {number} crosshairGap  0..20 base gap, default 3
 * @property {boolean} crosshairOutline  default true
 * @property {number} crosshairOutlineOpacity  0..1 in steps of 0.05, default 0.7
 * @property {boolean} crosshairDot  centre dot, default false
 * @property {number} crosshairDotSize  1..8, default 2
 * @property {number} crosshairOpacity  0.1..1 in steps of 0.05, default 1
 * @property {boolean} crosshairDynamic  the gap grows with movement and fire, default true
 * @property {'white'|'green'|'yellow'|'cyan'|'pink'|'red' or '#rrggbb'} crosshairHitColor  colour on a hit, default 'white'
 * @property {number} scopeSurround  0..0.8 darkness of the veil around a scope lens, default 0.8
 * @property {'classic'|'steady'} aimFeel  how shots and the sniper scope are drawn (shared/aimFeel.js; display only), default 'steady'
 * @property {'heavy'} gunFeel  how the local player's own gun looks and sounds when it fires (shared/gunFeel.js; display and sound only): Heavy, the only feel (settings version 6)
 * @property {Record<string, string[]>} bindings  action -> up to two KeyboardEvent.code / 'Mouse0'..'Mouse4' / 'WheelUp' / 'WheelDown' (client/src/core/bindings.js)
 */
/** @typedef {'boot'|'menu'|'lobby'|'loading'|'preround'|'live'|'postmatch'|'disconnected'} AppState */
/**
 * Passed to every subsystem update.
 * @typedef {Object} FrameInfo
 * @property {number} now         performance.now() ms at the start of the frame
 * @property {number} dt          seconds since the previous frame, clamped to 0.1
 * @property {number} time        seconds since the app started
 * @property {number} frame       frame counter
 * @property {number} alpha       0..1 position inside the current fixed step (written by game)
 * @property {number} serverTime  estimated server ms now (written by game; 0 offline)
 * @property {number} renderTime  server ms remote entities are drawn at: serverTime - interpDelay, where interpDelay adapts between INTERP_DELAY_MS and INTERP_DELAY_MAX_MS (CONTRACT 7.5)
 * @property {number} scale       the world's time factor: 1, or less while the slow-motion beat bends it (written by game; the presentation steps take their time on it, the simulation never does)
 * @property {AppState} state
 */
/**
 * A remote player as rendered this frame (interpolated). Objects are reused
 * between frames: never keep a reference.
 * @typedef {Object} RemotePlayerView
 * @property {number} id
 * @property {string} name
 * @property {TeamId} team
 * @property {boolean} isBot
 * @property {boolean} enemy     relative to the local player (always true in FFA)
 * @property {boolean} alive     THE visibility flag for the soldier: false from the moment the kill event is drained until renderTime reaches the respawn (CONTRACT 7.5)
 * @property {number} x          feet centre
 * @property {number} y
 * @property {number} z
 * @property {number} vx         m/s, derived from the snapshots
 * @property {number} vy
 * @property {number} vz
 * @property {number} yaw
 * @property {number} pitch
 * @property {number} flags      PFLAG.* bits
 * @property {WeaponId|'knife'} weaponId what is in the hands ('knife' while the knife is out: heldWeaponFromWire)
 * @property {number} health
 * @property {number} lean       −1 left .. 1 right: interpolated between snapshots, held while coasting or starved, 0 in a fresh record
 * @property {number} [flagsAge] seconds the drawn moment is past the snapshot `flags` came from
 * @property {number} [flagsNext] the flags of the snapshot after it (= flags when there is none): with flagsAge, where the sim's stance ramp is (hitbox-sync)
 * @property {number} [poseAhead] hitbox-pose: the head's posture offset (shared/sim/posture.js), body frame, m: ahead
 * @property {number} [poseRight] ... right
 * @property {number} [poseUp] ... up
 */
/**
 * The local camera / player as rendered this frame.
 * @typedef {Object} LocalView
 * @property {boolean} active      a local player entity exists
 * @property {boolean} alive
 * @property {boolean} firstPerson true while the camera is in the player's eyes
 * @property {number} x            eye position (render interpolated, error smoothed)
 * @property {number} y
 * @property {number} z
 * @property {number} yaw          view yaw including recoil
 * @property {number} pitch
 * @property {number} fov          current vertical FOV in degrees
 * @property {number} scopeFov     vertical FOV in degrees of the picture a scope lens shows (the aim FOV with the cosmetic kicks); equals fov unless a scopeOverlay gun is aiming
 * @property {number} speed        horizontal speed m/s
 * @property {number} adsProgress
 * @property {number} crouchT
 * @property {boolean} onGround
 * @property {boolean} sprinting
 * @property {boolean} sliding
 * @property {WeaponId|'knife'} weaponId what is in the hands: heldWeaponId of the predicted state ('knife' while the knife is out)
 * @property {number} health
 * @property {number} lean         render-interpolated sim lean (−1 left .. 1 right)
 * @property {boolean} downed      RISE: alive and on the knees (PlayerState.downed): the camera drops, the world greys, the heartbeat
 */
/**
 * One pellet as traced on the client (prediction for local shots, re-traced
 * from the server end point for remote shots). Pooled: never keep a reference.
 * @typedef {Object} PelletTrace
 * @property {number} dx       unit direction
 * @property {number} dy
 * @property {number} dz
 * @property {number} ex       end point
 * @property {number} ey
 * @property {number} ez
 * @property {number} hit      HIT_KIND.* at the end point
 * @property {number} count    valid entries in impacts
 * @property {BulletImpact[]} impacts  world entry / exit impacts along the pellet
 */
/**
 * Payload of EV.LOCAL_FIRE and EV.REMOTE_FIRE.
 * @typedef {Object} ShotEvent
 * @property {boolean} local
 * @property {number} playerId
 * @property {WeaponId} weaponId
 * @property {number} seq
 * @property {number} burstIndex   0 for remote shots
 * @property {boolean} ads         shooter was aiming (local: adsProgress > 0.5; remote: PFLAG.ADS)
 * @property {number} delay        seconds (0 .. DT) audio should hold the shot back so bursts keep an even cadence (pass to ctx.audio.play as `delay`); visuals may ignore it
 * @property {number} ox           eye origin
 * @property {number} oy
 * @property {number} oz
 * @property {number} pelletCount
 * @property {PelletTrace[]} pellets  valid up to pelletCount
 */

/**
 * Parsed URL parameters (ctx.params; CONTRACT 11.1). Absent parameters are null / false / 0.
 * @typedef {Object} Params
 * @property {string|null} room      normalised room code from ?room= (cleared by core once that room was left)
 * @property {boolean} autoplay
 * @property {string|null} map       a MAP_IDS id
 * @property {ModeId|null} mode
 * @property {number|null} bots      0..11
 * @property {boolean} botplay
 * @property {{x:number, y:number, z:number, yaw:number, pitch:number}|null} cam  free camera pose, angles already converted to RADIANS
 * @property {'low'|'medium'|'high'|'ultra'|null} quality
 * @property {boolean} mute
 * @property {boolean} nohud
 * @property {number|null} time      seconds; pins FrameInfo.time
 * @property {boolean} offline
 * @property {number} dummies        0 when absent
 * @property {boolean} moving       offline: the enemy dummies strafe about their spot (practice)
 * @property {boolean} hostile      offline: every dummy is an enemy (the Practice range), not alternating teams
 * @property {boolean} knife        offline: the knife targets close in front of the spawn (Training; CONTRACT 9.3 "Knife targets")
 * @property {boolean} classicSoldier the procedural soldier instead of the scan (?classicsoldier=1)
 * @property {boolean} debug
 * @property {boolean|null} touch      ?touch=1 enables touch controls; ?touch=0 disables; absent uses coarse-pointer detection
 * @property {string|null} devlogin  ?devlogin=<name>: sign in as a local test account (servers with dev sign-in only)
 */
/**
 * Render quality parameters (the `params` of EV.QUALITY_CHANGED; table in CONTRACT 9.4).
 * textureSize and aoBakeSamples only take effect at the next world load; all others apply live.
 * @typedef {Object} QualityParams
 * @property {number} pixelRatioMax
 * @property {number} shadowMapSize
 * @property {boolean} ao
 * @property {boolean} bloom
 * @property {'fxaa'|'smaa'} aa
 * @property {boolean} grain
 * @property {number} textureSize     512 or 1024
 * @property {number} anisotropy
 * @property {number} particleScale   multiplier on particle counts
 * @property {number} decalMax        bullet-hole pool size
 * @property {number} staticLights    live map lights
 * @property {number} dynamicLights   live flash lights
 * @property {number} aoBakeSamples   rays per vertex for the world AO bake
 */

// ============================================================ server / bots ===

/**
 * What a bot brain returns every tick. The server builds the InputCmd from it.
 * @typedef {Object} BotInput
 * @property {number} buttons  BUTTON.* bits
 * @property {number} yaw      radians, any real (the server wraps and rounds)
 * @property {number} pitch    radians (the server clamps and rounds)
 * @property {0|1|2} slot      2 = KNIFE_SLOT; anything else is 0 (cmdSlot)
 */
/**
 * @typedef {Object} BotBrain
 * @property {(dt: number) => BotInput} think      called exactly once per tick, also while dead
 * @property {(ev: GameEvent) => void} onEvent     every match event, in emission order
 * @property {() => void} dispose
 */
/**
 * @typedef {Object} BotPlayerView  one entity as seen through BotMatchApi.players()
 * @property {number} id
 * @property {TeamId} team
 * @property {boolean} alive
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} vx
 * @property {number} vy
 * @property {number} vz
 * @property {number} yaw
 * @property {number} pitch
 * @property {number} crouchT
 * @property {number} lean     −1 left .. 1 right (PlayerState.lean): zoneCenter(…, yaw, lean) is where its head and chest are
 * @property {number} health
 * @property {WeaponId|'knife'} weaponId what is in the hands: heldWeaponId ('knife' while the knife is out)
 * @property {boolean} protected  spawn protection, or a downed player's grace (RISE), is active: immune to every damage except fall / world, and bullets pass through
 * @property {boolean} firing     fired within FIRING_FLAG_MS
 * @property {boolean} downed     RISE: on its knees (PlayerState.downed)
 * @property {boolean} newcomer   RISE: the human of a newcomer's guided match (MatchPlayer.newcomer), finished gently (6.6)
 * @property {boolean} wanted     MOST WANTED: it holds the bounty (6.4 "Bounty"); a bot fights it first when the choice is close (6.6)
 */
/**
 * @typedef {Object} HeardSound
 * @property {'gunfire'|'explosion'|'footstep'|'reload'|'bounce'} kind
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} sourceId  player id that made it (0 unknown)
 * @property {TeamId} team      team of the source
 * @property {number} time      server ms
 * @property {number} loudness  metres at which it can be heard
 */
/**
 * The only view of a match a bot brain may use (CONTRACT 6.6). Arrays returned
 * by players(), projectiles(), smokes(), heard(), tags() are reused: never retain them.
 * @typedef {Object} BotMatchApi
 * @property {import('./sim/world.js').CollisionWorld} world
 * @property {MapDef} mapDef
 * @property {ModeId} mode
 * @property {() => number} time            server ms
 * @property {() => number} tick
 * @property {() => number} phase           PHASE.*
 * @property {(id: number) => PlayerState} self   the bot's OWN full state, read-only
 * @property {() => BotPlayerView[]} players
 * @property {(idA: number, idB: number) => boolean} isEnemy
 * @property {(ax: number, ay: number, az: number, bx: number, by: number, bz: number) => boolean} lineOfSight   what an eye sees: world.sightLine (solids and sight blockers) and no smoke
 * @property {(ax: number, ay: number, az: number, bx: number, by: number, bz: number) => boolean} smokeBlocked  segmentBlockedBySmoke (shared/ballistics.js) with the live clouds
 * @property {(fromId: number, toId: number) => boolean} canSee   eye to head, chest or legs has lineOfSight; no FOV test
 * @property {(fromId: number, toId: number) => number} sightMask  which of them: a bit 1 << ZONE.* per zone centre (HEAD, TORSO, LIMB) in lineOfSight; 0 = unseen
 * @property {(id: number) => HeardSound[]} heard   drained on call
 * @property {() => Array<{id:number, kind:number, x:number, y:number, z:number, vx:number, vy:number, vz:number, owner:number, team:number, fuseLeft:number}>} projectiles
 * @property {() => SmokeState[]} smokes
 * @property {() => Array<{id:number, x:number, y:number, z:number, team:number, victim:number}>} tags  dog tags; empty outside Kill Confirmed
 * @property {(id: number) => number} flashedUntil  server ms
 * @property {(team: number) => Spawn[]} spawns     0 = FFA list
 * @property {() => number} random                  match-seeded [0, 1)
 */

// =============================================================== accounts ===

/**
 * What one match did for one human, from the server's own MatchPlayer tally (CONTRACT 6.7).
 * @typedef {Object} MatchTally
 * @property {number} kills
 * @property {number} deaths
 * @property {number} assists
 * @property {number} headshots
 * @property {number} bestStreak
 * @property {number} shots      trigger pulls
 * @property {number} hits       shots that damaged anyone (a shotgun blast is one)
 * @property {Record<CauseId, number>} killsBy  kills per cause
 * @property {Record<string, number>} medals  medal and streak step id -> times earned (ResultRow.medals; shared/medals.js medalXp prices each)
 * @property {number} confirms   Kill Confirmed tags taken from the enemy
 * @property {number} denies     Kill Confirmed tags denied for a teammate
 * @property {number} [rises]    RISE: times the player rose from its knees (the rise challenge)
 * @property {number} [killXp]   what its kills earned, each priced by xpForKill as it happened (server/accounts/rules.js); absent = XP.KILL a kill
 * @property {number} bounties   MOST WANTED bounties this player ended (6.4 "Bounty")
 * @property {boolean} won
 * @property {boolean} counted   had a body, is in the final rows, present >= COUNTED_MATCH_MIN_MS of live play
 * @property {boolean} botsOnly  other humans were present for less than half of the player's own live time (ruling A5): XP x0.25, no first-of-day or challenges, except in its first 3 counted matches (A4)
 */
/**
 * One line of the post-match XP breakdown.
 * @typedef {Object} XpLine
 * @property {'kills'|'assists'|'win'|'complete'|'firstOfDay'|'streak'|'challenge'|'dailySet'|'confirms'|'denies'|'bounty'} key
 * @property {string} label
 * @property {number} count
 * @property {number} xp
 * @property {boolean} held   held XP, banked at sign-in; false on every line since 2026-11-29 (a guest's challenge XP is paid as an account's)
 */
/**
 * @typedef {Object} ChallengeView
 * @property {string} id
 * @property {'daily'|'weekly'} period
 * @property {string} label
 * @property {number} progress
 * @property {number} target
 * @property {number} xp
 * @property {boolean} done
 * @property {number} endsAt   ms epoch: the end of its UTC day / week
 */
/**
 * @typedef {Object} CareerStats
 * @property {number} matches
 * @property {number} wins
 * @property {number} kills
 * @property {number} deaths
 * @property {number} assists
 * @property {number} headshots
 * @property {number} shots
 * @property {number} hits
 * @property {string} favWeapon  the cause with the most kills, '' = none
 */
/**
 * An account's invite link (it earns nothing: every bit of the game is free).
 * @typedef {Object} ReferralView
 * @property {string} code
 * @property {string} path       `/r/<code>`
 */
/**
 * Everything the client shows about the player outside a match.
 * @typedef {Object} ProfileView
 * @property {'guest'|'account'} kind
 * @property {string} name
 * @property {number} xp
 * @property {number} level
 * @property {number} into
 * @property {number} need
 * @property {number} heldXp
 * @property {{camo: string, card: string, title: string}} equipped
 * @property {string[]} owned   usable unlock ids: every unlock up to the level (accounts and guests alike)
 * @property {Loadout[]} loadouts
 * @property {number} loadoutSlots
 * @property {ChallengeView[]} challenges
 * @property {{days: number, bonusXp: number}} streak  bonusXp = what the next first-of-day match adds
 * @property {CareerStats} stats
 * @property {ReferralView|null} referral
 * @property {boolean} supporter donated to the game: the cosmetic Supporter badge, nothing else
 * @property {boolean} degraded  the server has no working store: nothing is saved
 */
/**
 * What the match just played earned (sent once per player after matchEnd).
 * @typedef {Object} MatchProgress
 * @property {number} matchId
 * @property {boolean} counted
 * @property {boolean} botsOnly   other humans were with the player for less than half of its live time (ruling A5)
 * @property {number} xpFactor     what every XP line was multiplied by: 0.25 for bots only, 1 otherwise (and for a player's first 3 counted matches, ruling A4)
 * @property {XpLine[]} lines
 * @property {number} xpBefore
 * @property {number} xpAfter
 * @property {number} levelBefore
 * @property {number} levelAfter
 * @property {string[]} unlocked  unlocksBetween(levelBefore, levelAfter)
 * @property {Array<{id: string, label: string, period: 'daily'|'weekly', before: number, after: number, target: number, done: boolean, xp: number}>} challenges
 * @property {boolean} held       the player is a guest (paid as an account is; its unlocks are its own, by level)
 * @property {number} heldXp      the guest's held XP after this match (only XP held before 2026-11-29; banked at sign-in)
 */
/**
 * A live challenge tick during a match.
 * @typedef {Object} ChallengeTick
 * @property {string} id
 * @property {string} label
 * @property {number} progress
 * @property {number} target
 * @property {boolean} done
 * @property {'daily'|'weekly'} [period] its period (optional, additive: the toast shows weeklies only when done)
 */
/**
 * What the server's accounts can do (in `welcome`).
 * @typedef {Object} AccountConfig
 * @property {string} google        the Google client id, '' = sign-in not set up
 * @property {boolean} dev          ?devlogin=<name> works (DEV_LOGIN=1, never in production)
 * @property {string} support       the Buy Me a Coffee page (an optional donation), '' = not offered: shown only
 *   when its Supporter badge can be granted (BMC_WEBHOOK_SECRET and GOOGLE_CLIENT_ID are set too)
 */

export {};
```

---

## 4. Protocol

One WebSocket per client at `ws(s)://<location.host>/ws`, reliable and ordered (no redundancy, no
sequence recovery). JSON text frames, except the snapshot, which is one binary frame (4.5). API:
`shared/protocol.js`.

A page may name another game server with `<meta name="unkneel-server" content="wss://host">`
(`client/src/net/endpoint.js`): the socket then goes to `wss://host/ws`. Only a bare origin is
taken (no path, query or credentials), an https page only ever connects with `wss`, and anything
else falls back to the page's own host. Used by a portal that hosts the client files on its own
domain, and by the public link's Worker (`tools/public-link.mjs`), which serves the page at a
fixed address and names the tunnel so play skips the Worker hop. The Worker sends requests to the tunnel and
nowhere else: the target is the tunnel's origin with the request's path and query set on it, and a
path starting `//` or holding a backslash (another host, to a URL parser) is answered `404` there.

**Static files from the edge.** The public link's Pages deployment (`unkneel.pages.dev`) also holds
the build's static files, so a player's first load does not wait on the host's uplink
(`tools/pages-assets.mjs`). Its `_worker.js` answers a GET or HEAD of a path that `edgeRoute(pathname)`
names from the deployment (`env.ASSETS`):
- `/assets/*` (hashed): `Cache-Control: public, max-age=31536000, immutable`;
- `/models/`, `/art/`, `/audio/`, `/brand/`, `/keyart/`, `/licenses/`, `/music/` and pictures at the top
  (favicon, icons, `keyart.webp`, `og-image.jpg`): `no-cache`, revalidated against the edge's ETag.

Each goes out with the game server's content type (`MIME_TYPES`, `server/static.js`),
`X-Content-Type-Options: nosniff` and `X-Unkneel-Edge: 1`, and without Pages' own CORS and referrer
headers. Never from the edge: any `.html` (`index.html` always comes from the game server, so a new
build is live the moment the server restarts), `site.webmanifest`, `robots.txt`, `sitemap.xml`, JSON
or XML outside `/assets/` (`music/manifest.json`), `.br` / `.gz` siblings, `/healthz`, `/lan.json`,
`/ws`, `/api/*`, `/r/*`, another method, an upgrade, an odd path (a dotfile, a dot-segment, a
percent-encoded byte, an upper-case extension), or a `Range` other than `bytes=0-` (ASSETS ignores
ranges and answers 200 with the whole file; the server answers the 206). Anything ASSETS does not
answer with 200, 206 or 304 and a non-HTML type, or a failure of ASSETS, goes through the tunnel
exactly like every other request. The workers.dev Worker, which has no ASSETS, forwards everything.

Version safety: the deployment holds only the files `edgeRoute` names, keyed by content, from the
`dist/` the live server serves. `public-link.mjs` looks at `dist/index.html` every 5 s
(`distAction`). As soon as the file stops matching the deployed build (a ship is building), it deploys
the plain forwarder (no files: everything through the tunnel). Once the new build has held still for
a poll and `localhost:PORT/healthz` answers, it uploads the files the project lacks (Pages'
check-missing; unchanged files are not sent again; each file is read again and re-keyed as it is
sent) outside the deployment queue (`prepareAssets`), then deploys them if `dist/` still holds that
build. A tunnel restart deploys at once and never waits on an upload: the files of an unchanged build
from their manifest (the plain forwarder if that deployment fails), otherwise the plain forwarder,
the files following from the polls. A door that restart could not move (its deployment failed) is
moved by the next polls, never behind an upload: Pages as the plain forwarder (the files following),
the Worker redeployed, backing off like any failure. An upload only runs while the plain forwarder is live, so a
failed one deploys nothing; after any failure the next try waits 1 min, doubling, at most 30 min
(`retryDelay`), and one build's upload is given up after 6 failures in a row, said in one log line,
until the build changes or public-link restarts. A deployment identical to the live one (same
tunnel, same files) is skipped. Deployments go through one queue (`createFrontDoor`) and name the
newest tunnel; `PAGES_BRANCH` (default `main`) sends the whole loop to a preview branch. `node tools/public-link.mjs
--deploy-pages --branch <name> --origin https://<x>.trycloudflare.com --dist <dir>` makes one
deployment (all three required: `--dist` is the build the server at `--origin` serves): a preview at
`https://<name>.<project>.pages.dev`, or production with `--branch main`. API errors name the
endpoint with the account left out (`/accounts/…/…`).

### 4.1 Framing and versioning

- **Cold messages** are objects `{"t": "<type>", ...fields}` — encode with `encode(type, fields)`.
- **Hot messages** are arrays whose first element is a numeric code: `HOT.INPUT = 1`,
  `HOT.PING = 2`, `HOT.PONG = 4` — encode with `encodeInput`, `encodePing`, `encodePong`. The
  snapshot, `HOT.SNAPSHOT = 3`, is a **binary frame** whose first byte is 3 (4.5; no JSON frame
  starts with that byte): the server writes it with `writeSnapshot`, `encodeSnapshot` makes a whole
  one (tests, the dev harness).
- `decode(raw, reader?)` accepts a string, a Buffer (text or binary), a Uint8Array or an ArrayBuffer
  and returns `{t, ...}` for every kind, or `null` for anything malformed (never throws). Hot
  messages decode to `{t:'input', cmds, ack}`, `{t:'ping', clientTime}`,
  `{t:'pong', clientTime, serverTime}`, `{t:'snapshot', snap}`. A snapshot frame is rebuilt by
  `reader`, the socket's `createSnapshotReader()` (without one only a whole frame decodes).
  **The four hot types exist only in their hot form**: an object frame whose `t` is `input`, `ping`,
  `pong` or `snapshot` decodes to `null`, and so does a JSON array with code 3, so every cmd the server ever sees has passed `readCmd`
  (finite numbers, wrapped / clamped angles, `slot` 0, 1 or `KNIFE_SLOT` (2) with anything else
  read as 0, `seq` an integer 1..`MAX_SEQ`) and no input message carries more than
  `MAX_CMDS_PER_MESSAGE` cmds.
- **Versioning.** `hello` carries `v: PROTOCOL_VERSION` (currently **25**: the Cinder-12, a semi-automatic 12 gauge and the eighth primary — the guns keep their wire indices, the knife’s moves to `KNIFE_WIRE_INDEX` 10 and the kill-cause table gains the Cinder-12 as row 9; 24 was the props that burn (6.4 "Destructible props"), the `propblown` event (code 23) names the prop that burnt, where it burnt and who set it off, and a burnt-out prop's solid no longer stops a bullet; 23 was the medal catalogue (6.4 "Medals"), the kill event's MEDAL bits name the medals the kill won, the life streak rides on the event's `streak` and every `ResultRow` carries its medals; 22 was the Meridian .300 marksman rifle, a seventh primary — the guns keep their wire indices, the knife’s moves to `KNIFE_WIRE_INDEX` 9 and the kill-cause table gains the Meridian as row 8; 21 was MOST WANTED, the `bounty` event (code 22, 4.5) and
  `bounty` on `MatchInfo` (6.4 "Bounty"); 20 is the killcam's `lag` at the end of `kill` and `down` (4.5), the ms
  the strike that made them was rewound (6.4), from which the victim's killcam draws everyone as the killer saw them (7.5
  "Killcam"); 19 was ammo drops from a kill (6.4a), the events `ammo` (19), `ammotake` (20) and `ammoend` (21), and the
  live boxes on `matchStart`; 18 was `spawnSwap` (4.3), the spawn swap window, in which a
  loadout change re-equips a living player at once (4.2 `setLoadout`); 17 was the snapshot as a binary frame, a delta
  against the newest frame the recipient acknowledged, and every `input` carries that acknowledgement
  (`[1, ack, cmd, ...]`, 4.5); 16 was the match report (9.12), i.e. every
  `ResultRow` carrying `damage`, `damageTaken`, `aliveMs`, RISE's `downs`, `drops` and `bleedOuts`, and `weapons` (a
  `WeaponStat` per weapon used: kills, shots, hits, headshots, damage; 6.3); 15 was RISE (6.4), i.e. `downed` at the end of
  `self`, `PFLAG.DOWNED` in `players` flags, the events `down` code 16 (`id`, `by`, `cause`, `ms`), `finish` code 17
  (`id`, `by`, `bleed`) and `rise` code 18 (`id`, `by`, `hp`), `rises` and `finishes` on every `ResultRow`, and
  `mode` on `quickPlay`; 14 was every `ResultRow` of `matchEnd` carrying
  `shots` and `hits`, the server's count, for the Debrief recap's accuracy (9.12); 13 was `idleWarning`, the idle
  kick announced `IDLE_WARN_MS` ahead and lifted by a move (4.3); 12 was `holdRespawn`, a dead
  player on the loadout board holding its respawn (9.12); 11 was the match flow, so
  `MatchResult` lost `returnAt` and `LobbyPlayer` swapped `sittingOut` for `onSummary` (nothing returns a
  room to its lobby or restarts it on a timer), `kicked` gained the reason `summary`, `backToRoom` is new and
  `playAgain` moves only its sender; 10 was every bit of gameplay
  free, so `roomState` lost its per-recipient `lean`, `ProfileView` its `access` block, `ReferralView`
  everything but `code` and `path`, and `AccountConfig` its `ads`, `adsNeeded` and `referralBlock`; 9 was
  Kill Confirmed dog tags, `tag` code 13 (`id`, `x`, `y`, `z`, `team`), `tagtake` code 14 (`id`, `by`, `confirm`), `tagend`
  code 15 (`id`); `matchStart` also carries `match.tags`, the tags still on the ground (`id`, `x`, `y`, `z`, `team`; an empty list outside Kill Confirmed); 8 was the Gun Game `rung` event,
  code 12, fields `id`, `rung`, `up`; 7 was lean (`lean` in `self`
  after `crouchT`, `BUTTON.LEAN_LEFT` / `LEAN_RIGHT`, and `round(lean × 100)` as the 10th element
  of each `players` row); 6 was accounts, i.e. `hello.guest`, `welcome.accounts` / `guestToken`,
  `profile`, `progress`, `challenge`, `equip`, `saveLoadout`, `setReady`, `playAgain`; 5 was the
  stamina pool (`stamina`, `staminaDelay`, `winded` in `self`, replacing `tacCharge`) and `airTime`
  (after `fallPeakY`, for the landing slow-down); 4 was the melee press buffer, `meleeBuffer` at the
  end of `self`; 3 was the knife, i.e. cmd `slot` 2, `KNIFE_WIRE_INDEX` in `players`, `meleeKind` in
  `self`, `kill` on `melee`) and
  `build: BUILD_ID` (`shared/build.js`: `GAME_VERSION` + a hash of every gameplay table, e.g.
  `1.0.0+3fa94c1d`). If either differs from the server's (a missing `build` counts as different)
  the server replies `error {code:'VERSION'}` and closes the socket with code 4001; the client
  shows "Game updated — reload the page" on the disconnected overlay and does not reconnect.
  Bump `PROTOCOL_VERSION` whenever any wire layout or `PLAYER_STATE_FIELDS` changes; `BUILD_ID`
  changes by itself whenever a constant, weapon, equipment, surface or prop value changes. The
  hash cannot see *code*, so a change to how the simulation behaves (anything in `shared/sim`,
  the `det*` functions, `ballistics.js`, `pose.js`) that leaves every table alone MUST bump
  `SIM_REVISION` in `shared/constants.js`: it is one of the hashed constants, which makes a
  client that still runs the older simulation reload instead of mispredicting. Map geometry is
  covered by `MatchInfo.mapHash` (7.1).
- The server calls `validateClientMessage(msg)` on every decoded message; a non-null result →
  `error {code:'BAD_MESSAGE'}` (message dropped). Unknown `t` is `BAD_MESSAGE` too. A frame that
  `decode` rejects is dropped the same way.
- Frame size: the server creates its `WebSocketServer` with
  `maxPayload: MAX_CLIENT_FRAME_BYTES` (4096); `ws` closes a socket that sends more.
- Rate limits (server): `input` ≤ 120 messages/s sustained with a burst of 720 at once, `chat` ≤ 4
  per 3 s, everything else ≤ 20/s. `input` is a token bucket (`INPUT_LIMIT` in `server/connection.js`:
  `rate` 120 per `windowMs` 1000, `burst` = `TICK_RATE` × 12 s), the others sliding windows. Why the
  burst: a client sends one input message per frame that stepped, at most `TICK_RATE` (60) a second
  at any refresh rate, and keeps sending through a stall of the link (the tunnel, the host's Wi-Fi)
  or of the server's own loop; when the stall ends everything it sent meanwhile reaches the limit at
  the same moment (3 s of stall: about 180 messages). It gives a silent socket up itself after at
  most 10 s (9.2) and a hidden tab sends at most 10 a second through the server's 30 s ping grace,
  so 12 s of input covers every burst a live socket can deliver, and an honest player is not
  refused (only a link that holds the client's frames for over 12 s while the server's still reach
  it, so the client does not give up, would outgrow it). The sustained rate is twice the client's, so the bucket is full in play and refills
  after a burst while play goes on. A flood is still cut: past the burst at once, or after
  `burst / (r − 120)` s at a sustained `r` above 120 a second (240/s: 6 s); a long silence buys no
  bigger burst. A burst costs only the decoding of its frames: its simulation is bounded by the cmd
  queue and the step credit (6.3) like any other input. Excess messages are dropped with
  `error {code:'RATE_LIMIT'}` (a refused input message's cmds are lost, so the next one is a
  sequence gap too); 5 violations within 10 s close the socket (code 4008). A sequence gap in
  `input` (4.5) counts as one violation. A counted address opens at most 60 new sockets a minute
  (`CONNECTS_PER_ADDRESS` in `server/gateway.js`, 6.7): the upgrade is refused with HTTP 429 beyond
  that.
- Close codes (`WS_CLOSE`): 4001 version, 4008 abuse, 4009 server shutting down, 1000 normal. The
  client never auto-reconnects after 4001 or 4008 (9.2).

### 4.2 Client → server

| `t` (constant) | Fields | When / rules | Replies |
|---|---|---|---|
| `hello` (`C2S.HELLO`) | `v: number`, `build: string`, `guest?: string` (the guest token the browser keeps, ≤ 200 chars), `portal?: 'crazygames'` (`HELLO_PORTALS`; 2026-11-24) | First message after the socket opens. The first `hello` binds the socket's identity (6.7): the account of the session cookie of its upgrade, else the guest of `guest` (a new guest when it is missing, forged or merged). **`portal`** says the page runs on a portal: the client sends `'crazygames'` from a `?portal=crazygames` page **that CrazyGames really frames** (`ctx.portal.framed`, `framedByCrazyGames` in `client/src/platform/portal.js`: the page is in a frame and an ancestor origin, else the referrer, is a CrazyGames host), and nothing anywhere else: Poki, the normal site, and the portal URL opened on its own (the owner, a friend, a test), so the CrazyGames split counts players who came through CrazyGames. The value is self-reported and unverifiable by the server; it is a signal for counting, nothing more. The server reads it at the first `hello` only, before the identity is bound, as `conn.portal` (`helloPortal(msg.portal)` in `server/validate.js`): exactly `'crazygames'` is CrazyGames, anything else, of any type, is none, and **a `hello` is never refused for it** (a counter never costs a match). It feeds the funnel counters' CrazyGames split (6.7 "Funnel counters") and nothing else: no rule, room, rating or reply depends on it. A repeated `hello` only gets its `welcome` again. | `welcome` then `profile`, or `error VERSION` + close 4001 |
| `createRoom` | `name: string`, `loadout?: Loadout`, `settings?: Partial<RoomSettings>` | Not in a room. Name is cleaned with `sanitizeName` (null → `error NAME_INVALID`). Loadout through `sanitizeLoadout`. Settings through `applyRoomSettings(defaultRoomSettings(defaultMapId()), settings, availableMapIds())`: **any available map is accepted, dev maps included** (`?autoplay=1&map=testrange` must keep working after the real maps land); only the lobby picker is limited to `selectableMaps()`. Sender becomes host. | `roomState`; errors `ALREADY_IN_ROOM`, `NAME_INVALID`, `BAD_SETTINGS`, `SERVER_FULL` |
| `joinRoom` | `code: string`, `name: string`, `loadout?: Loadout` | Code through `normalizeRoomCode`. Allowed in lobby and mid-match. If the room is full of bots, one bot leaves; full of humans → `ROOM_FULL`. Duplicate names get a ` 2`, ` 3` … suffix. | `roomState` to everyone; if a match is running in phase `LOADING`, `PREROUND` or `LIVE` also `matchStart` to the joiner. A private room is in its lobby the tick its match ends, so a joiner then lands in the lobby (it played nothing: no `onSummary`). **A finished public room** (`Room.finished`: its match is in `PHASE.POST` and no next match has started) takes nobody: `NOT_ALLOWED` "That match has ended. Press Play to find another." **A room playing a newcomer's guided match** (6.1) takes nobody by its code either: `NOT_ALLOWED` "That's a new player's first match. Press Play to find another." (its scoreboard shows no code, 9.13). Errors `ROOM_NOT_FOUND`, `ROOM_FULL`, `NAME_INVALID`, `ALREADY_IN_ROOM`, `NOT_ALLOWED` |
| `quickPlay` | `name: string`, `loadout?: Loadout`, `mode?: 'tdm'\|'ffa'\|'gungame'\|'killconfirmed'\|'rise'` (`QUICK_PLAY_MODES`; anything else is `BAD_MESSAGE`) | **Straight into a match, never a lobby.** **Five pools, one per mode** (2026-12-06; RISE first: RISE is the game's main mode): **no `mode` is Rise** (Home's PLAY before a mode is chosen, CrazyGames' straight-into-play, an out-of-room PLAY AGAIN, and any older client that sends none), and `mode: '<id>'` (any id of `QUICK_PLAY_MODES`: `tdm`, `ffa`, `gungame`, `killconfirmed`, `rise`) is that mode's pool. A pool seats nobody in another mode's match, and a room it opens plays that mode with that mode's default score limit (`DEFAULT_SCORE_LIMIT[id]`). The guided first match below is Rise's alone, so it plays **Rise**: a newcomer who presses any other mode gets an ordinary Quick Play in that mode. Within its pool it joins, among the public rooms whose match is `LOADING`, `PREROUND` or `LIVE` and that have a seat for this connection (join in progress), the one whose humans' average hidden skill rating (6.7 "Skill rating") is closest to this player's, counted in `RATING.BAND` (100) steps; within a step the one with the most humans playing (players still on a summary there do not count); then the oldest (`pickMatch` in `server/accounts/rating.js`). With no rating known (no accounts, a failing store) it is the most humans, as before. **Nobody waits for a closer match**: one joinable match is joined however far its rating. A room in its lobby (it waits for a host), on its summary (its match is over) or playing a guided match is never a candidate. **A profile the server knows is new** (`conn.skill.matches` 0: no counted match yet; never with `conn.skill` null) **gets the guided first match instead, while fewer than `MAX_GUIDED_ROOMS` (2) guided matches run on the server**: a fresh public Rise room as below, on `defaultMapId()` (the map turn is not used), whose first match is `guided` (`MatchInfo.guided`; recruit bots only, 6.5; Quick Play seats nobody else in it and `joinRoom` refuses its code); the room's next match is an ordinary matchmade one. A guided room's slot is free the moment its match ends (its players on the end screen hold none). **Guided rooms are counted apart:** they never count toward `MAX_ROOMS_PER_ADDRESS`, and opening one is not limited by it, so friends on one network are never refused because of them. **Never stranded:** past the cap, or when the guided room cannot be opened (the creation budget, a full server: `_mayCreate(conn, true)` sends nothing and reclaims no lobby), the newcomer gets the ordinary Quick Play above (a running match, or a new ordinary room as on main: a newcomer's low rating gives it recruit-leaning bots), and an error only if that fails too. Otherwise creates a public room (default settings, `botCount: 7`, the next map in `RoomManager`'s turn over `selectableMaps()`, starting at `defaultMapId()`, and not the map the player just played when PLAY AGAIN opened it) **and starts its match at once**: the creator's first `roomState` already says `phase: 'match'` (`Room.addHuman(..., {starting: true})` holds the roster until `startMatch` sends it). A new match that cannot start leaves nobody seated: the room closes again and the player gets the error, without ever having seen the room. | `roomState` (phase `match`) then `matchStart`; errors as `joinRoom` / `createRoom` |
| `leaveRoom` | — | Leaves the room (and its match). No reply: the client returns to the menu at once. | `roomState` to the others |
| `setTeam` | `team: 0\|1\|2` | Lobby only, TDM only (`0` = auto: smaller team). During a match → `NOT_ALLOWED`. | `roomState` |
| `setLoadout` | `loadout: Loadout` | Any time in a room, except Gun Game once the room has left the lobby (`NOT_ALLOWED`, "Gun Game chooses the weapon."). Sanitised. Takes effect at the sender's **next spawn**, with two exceptions: if the sender has a living entity and the match phase is `PREROUND`, the server re-equips it at once: `resetForSpawn(state, state.x, state.y, state.z, state.yaw, loadout)` in place plus a `spawn` event (SPEC: the loadout can be changed during the pre-round); and **the spawn swap** (2026-11-28): in `LIVE`, a living sender whose **spawn swap window** is open (`MatchPlayer.swapUntil`, `server/spawnSwap.js`: opened by every spawn for `SPAWN_SWAP_MS` (5 s) in the live round, and by a spawn before it (the pre-round, where any change applies at once anyway, and loading) only for its spawn protection (`SPAWN_PROTECTION`, 1.5 s), never for a bot, never in Gun Game; closed early and for good by the life's first shot, throw or knife swing (`out.fired`, `out.thrown`, `out.meleeStart` in `runCmd`) and by damage taken or dealt (`applyDamage`, either side)) is re-equipped at once where it stands: `reequipInPlace(state, loadout)` (`shared/playerState.js`: only the weapon side changes, the new guns with their spawn ammo, the tactical and both grenade counts as at a spawn, every weapon action stopped (a cook is put away), the gun in the held slot drawn; position, movement, health, the spawn protection and its clock (`spawnedAt`), the ADS blend and the slot in the hands stay, a switch under way lands on its target), **no** `spawn` event (others see the gun change in the `players` row), and the window's end is not moved: several changes in one window each apply, each to the new kit's spawn ammo, never more. The sender is answered with `spawnSwap` (4.3): the ms the window still has, or `0` when it is closed and the change waits for the next spawn. Gun Game ignores the stored loadout at spawn and equips the ladder weapon instead. | `roomState` (+ `spawn` in snapshots in the pre-round case; + `spawnSwap` to the sender in `LIVE`) |
| `updateSettings` | `settings: Partial<RoomSettings>` | Host only, lobby only. `applyRoomSettings(current, settings, availableMapIds())`. **`isPublic` cannot change while anyone is still on a summary** (`onSummary`): `NOT_ALLOWED` "Visibility can change once everyone is back from the results." (a public room has no BACK TO ROOM, so their way back stays the one their summary offers; the rest of the setup is free). Changing `mode` to one without teams (`ffa`, `gungame`) sets every team to 0; to `tdm` re-assigns teams alternately. Bot roster is re-synced. | `roomState`; errors `NOT_HOST`, `NOT_ALLOWED`, `BAD_SETTINGS`, `MAP_UNAVAILABLE` |
| `startMatch` | — | Host only, in the lobby only (a finished public room: `NOT_ALLOWED` "This match is over. Press Play again for the next one."). **The match takes every human who is back in the room** (no `onSummary`), ready or not: READY is only a word to the host. **A player still on their summary is never pulled in**: no `matchStart`, no seat, no snapshots, and not on the field for teams and bots; their summary stays until they press BACK TO ROOM (`backToRoom`), which then seats them in this match. The host plays the match it starts (their own `onSummary` is cleared). | `roomState`, then `matchStart` to every human back in the room; errors `NOT_HOST`, `NOT_ALLOWED`, `MAP_UNAVAILABLE` |
| `kick` | `id: number` | Host only, any phase, human or bot target (kicking a bot lowers `botCount` by one). | `kicked` to the target, `roomState`; errors `NOT_HOST`, `NOT_ALLOWED` |
| `chat` | `text: string`, `team?: boolean` | In a room. `sanitizeChat` (null → dropped). `team: true` reaches only the sender's team (ignored when the mode has no teams: FFA and Gun Game). | `chat` to the recipients |
| `loaded` | — | Sent once per match when the client has built the map and is ready to play. Until then the player has no entity. One from a player who is not in the match (still on their summary) or already loaded changes nothing and sends nothing. | spawn follows in snapshots |
| `input` (hot) | `[1, ack, cmd, cmd, ...]`, `ack` the newest snapshot frame the socket rebuilt (`ctx.net.snapshotAck()`, 0 = none), each cmd `[seq, buttons, yaw, pitch, slot, rt]` | While the client has an entity (alive or dead): at the end of every frame in which the fixed step produced at least one cmd, ONE message with all of them (1..`MAX_CMDS_PER_MESSAGE` = 8), oldest first. Never an empty message. While dead every cmd has `buttons = 0`. `slot` is `0`, except in Gun Game, where it is the rung's slot (7.5). | acknowledged by `ack` in snapshots; its own `ack` names the baseline of the next snapshot (4.5) |
| `ping` (hot) | `[2, clientTime]` | Every `PING_INTERVAL_MS` (1 s) while connected. `clientTime` = `performance.now()` rounded. | `pong` |
| `equip` (`C2S.EQUIP`) | `kind: 'camo'\|'card'\|'title'`, `id: string ≤ 64` | In a room or not. Accounts and guests alike: a guest's row is the server's, keyed by its signed guest token, and its level comes from the server's own XP, so it gets the same gates; a guest that has earned nothing yet has no row (level 1) and may put on only level-1 items, which it already wears: nothing is written. The id must be an unlock of that kind at or below the profile's level ("Not unlocked yet."); `id: ''` takes it off. Putting on what is already on writes and sends nothing. `equip` and `saveLoadout` share one budget per profile across all its sockets, `ACCOUNT_WRITES` (6 writes per 3 s); beyond it, `RATE_LIMIT` "Too many changes. Wait a moment." | at the next `setImmediate`, coalesced: one `profile` per socket of the account and one `roomState` per room it is in |
| `saveLoadout` (`C2S.SAVE_LOADOUT`) | `slot: 0..2`, `loadout: Loadout` | In a room or not. Accounts and guests alike (a guest with no row yet has one slot, the kit its browser keeps: nothing is written); `slot < loadoutSlotsFor(level)` ("That loadout slot unlocks at level 5 / 15."); the loadout goes through `sanitizeLoadout`; saving the same loadout writes nothing; the `equip` budget applies. | `profile` (coalesced as for `equip`) |
| `setReady` (`C2S.SET_READY`) | `ready: boolean` | The lobby's READY UP: in a room in its lobby, from a player who is back in it (no `onSummary`); cleared for everyone when the next match starts. Anywhere else (one that raced the start, m5; a summary, which has no READY; a public room) it is ignored quietly: no change, no `roomState`, no error. | `roomState` |
| `playAgain` (`C2S.PLAY_AGAIN`) | `name: string`, `loadout?: Loadout` | **A public summary's PLAY AGAIN: it moves only its sender**, never anybody else, and keeps rivals together where it can. Counted against the join budget (as `quickPlay`); a request it refuses leaves the player where they were, in the room, on their summary. From a player on their summary (`onSummary`) in a public room, in this order: (1) **the room's own next match while it is under way** (`LOADING`, `PREROUND`, `LIVE`: someone played again first): seated in it like a newcomer, `matchStart` to them; (2) else **another public match with a seat** (as `quickPlay`, in the pool of the room it leaves: a Rise summary finds another Rise match, a Gun Game summary another Gun Game match): the player leaves the room (`"NAME left"` to those who stay; the room closes with its last human) and joins that one (`roomState` of the new room, then `matchStart`); (3) else **the room's next match starts now** (`Room.playNext`): the finished match goes, a Quick Play room moves on to the next map, and the match takes this player and the bots, **never a player still on their summary**. A request from a player who is not on their summary (a repeated press) changes nothing. **A private room:** `NOT_ALLOWED` "Use Back to room: the host starts the next match from the room." (`backToRoom` is the private summary's action). **Out of any room:** a Quick Play in the chosen mode's pool (Rise to begin with). A `loadout` is applied first. | `matchStart` (+ `roomState`) |
| `backToRoom` (`C2S.BACK_TO_ROOM`) | — | **A private summary's BACK TO ROOM** (the player's own way back; nothing else takes a player off their summary). Clears the sender's `onSummary`: the room shows them back. **The room as it is now:** in its lobby, they are in the lobby (their client closes the summary on this `roomState`); while the room plays a match, they join that match like a newcomer (`matchStart` to them). A repeated one changes nothing. In a public room: `NOT_ALLOWED` "A public match has no room to go back to. Press Play again." | `roomState` (+ `matchStart`) |
| `holdRespawn` (`C2S.HOLD_RESPAWN`) | `on: boolean` | **A dead player on the loadout board** (9.12): `on: true` while the board is up and the local player dead, `false` when it closes. Honoured only while that player is dead in a match with loadouts (not Gun Game): its respawn waits past `respawnAt` until `on: false` (then it spawns on the next tick, with the loadout sent before it, or at `respawnAt` if that is still ahead) or until `lastDeathAt + RESPAWN_HOLD_MAX·1000` (10 s), whichever is first; cleared at the death and at the spawn, so a hold never outlives one death. Anything else (alive, no match, Gun Game, not in a room) is ignored without an error. Rate class `other`. | nothing (the spawn comes as usual) |

### 4.3 Server → client

| `t` (constant) | Fields | When |
|---|---|---|
| `welcome` (`S2C.WELCOME`) | `v`, `build` (the server's `BUILD_ID`), `serverTime` (`serverNow()`), `tickRate: 60`, `snapshotRate: 30`, `maxPlayers: 12`, `maps: Array<{id, name, blurb}>` (the lobby picker: `selectableMaps()`), `defaultMapId`, `accounts: AccountConfig` (all empty / false / 0 on a server without the accounts service), `guestToken?: string` (only when the server minted a new guest: the client stores it and sends it in every later `hello`), `client?: string` (the client bundle the server serves: the file name of the hashed entry script its `dist/index.html` loads, e.g. `main-CXNt22gP.js`, read when it starts, `server/clientBuild.js`; absent without a build. Optional and additive, so `PROTOCOL` is unchanged: `BUILD_ID` hashes the gameplay tables only, and a ship of the client alone leaves it as it was. A page that runs another bundle takes it as a trigger: it fetches its own `index.html` afresh (`cache: 'no-store'`, once per bundle named) and offers "Update available · Refresh" on Home and the Debrief, 9.12, only if that page names another entry (the page asks the same question once a minute, so a tab left open across a ship learns of it without a reconnect), so a copy hosted elsewhere or a dist rebuilt under a running server never shows a prompt a refresh cannot clear; `shared/clientBuild.js`, `updateLine.js`) | Reply to `hello`. |
| `profile` (`S2C.PROFILE`) | `profile: ProfileView` | Right after `welcome`, and on every change of 6.7 (sign-in rebind, a recorded match, an equip, a donation). Never sent by a server without the accounts service. |
| `progress` (`S2C.PROGRESS`) | `progress: MatchProgress` | Once per human per match, after `matchEnd`, when the server has recorded what the match earned (6.7); followed by a `profile`. |
| `challenge` (`S2C.CHALLENGE`) | `tick: ChallengeTick`, or `level: number`, or `setComplete: true` | During a match: `tick` when a kill, an assist or a rise moved one of the recipient's active challenges; `level` (progression, 2026-11-29) when the XP the match is sure to pay so far reaches a new level, once per level (6.7 "The live level"); `setComplete` (progression review) once, when the day's set is done and the record is sure to pay it (6.7). One of the three per message. Optional and additive, so `PROTOCOL` is unchanged: a client that reads only `tick` ignores a `level` message, and `ChallengeTick.period` is new and optional too. |
| `roomState` | `room: RoomState`, `you: number` (recipient's player id) | To every human in the room on EVERY lobby change: join, leave, team, loadout, settings, host change, bot roster, phase change (`lobby` ↔ `match`), `loaded` flags, `ready` flags, a lobby card that changed (sign-in, equip). Also sent during a match. Each `LobbyPlayer` carries its lobby card: `level`, `title`, `card`, `camo`, `supporter`, `guest` (the accounts cache it as `conn.cosmetics`, refreshed at bind, sign-in, every profile push and equip, so a broadcast reads no store) and `ready`. `LobbyPlayer.ping` is the server-measured `Connection.rtt` (6.1); pings are refreshed every 2 s without forcing a broadcast more often than that. |
| `matchStart` | `match: MatchInfo` (with `mapHash`) | To every human back in the room when a match starts (never to a player on their summary); to a joiner right after their `roomState` when a match is running and not yet in `PHASE.POST`; to a player who joins the running match from their summary (`backToRoom`, `playAgain`). |
| `snapshot` (hot) | see 4.5 | Every `SNAPSHOT_EVERY` (2) ticks to every human in the match, from `matchStart` until the match enters `PHASE.POST` (including while the recipient is still loading: `self` is then `0`). One extra snapshot is forced on the tick the match enters `PHASE.POST` (6.3); it is the last: a finished match is never stepped again. |
| `matchEnd` | `result: MatchResult` | Once, to the humans in the match (never to a player still on the summary of an earlier one), when the match enters `PHASE.POST`, **after** that tick's forced snapshot, so the deciding kill is always presented before the summary. With accounts, each human's `progress` follows after the tick (6.3, 6.7), never before. |
| `chat` | `from: number` (0 = system), `name: string`, `team: boolean`, `text: string`, `time: number` | Player chat and system lines (`"Rook joined"`, `"Rook left"`, `"Vik is now the host"`). |
| `pong` (hot) | `[4, clientTime, serverTime]` | Immediately on `ping` (in the socket handler, not on the next tick). `serverTime` = `serverNow()` (2.3). |
| `error` | `code: string` (one of `ERR`), `message: string` (plain English, shown in a toast) | Any rejected request. Never fatal by itself. |
| `idleWarning` (`S2C.IDLE_WARNING`) | `ms: number` | During `LIVE`, once per idle spell: the recipient's input (the buttons, yaw and pitch of its cmds; the Pause and the loadout board included) has not changed for `IDLE_KICK_MS − IDLE_WARN_MS` (180 − 15 s, `server/matchFlow.js`, checked once a second), and `ms` is the time left before the idle `kicked` (about 15 000). `ms: 0` lifts it: sent on the tick its input changes again (`matchPlayers.js`); a later idle spell is warned again. Never sent outside a match; a match that ends or a room left ends it unsaid. |
| `spawnSwap` (`S2C.SPAWN_SWAP`) | `ms: number` | **The spawn swap window** (4.2 `setLoadout`), to its player alone (never to a bot, never in Gun Game): `ms: SPAWN_SWAP_MS` at a spawn in `LIVE` (it opens), `ms: SPAWN_PROTECTION·1000` at a spawn before it (a pre-round or loading spawn's window ends with its protection, so none of it is left, unprotected, for the live round: a late loader's prompt shows at most what is left of its protection), `ms > 0` the time it still has in answer to a change that applied at once, `ms: 0` when it closes early (said once, on the tick of the shot, throw, swing or damage) and in answer to a change in `LIVE` that waits for the next spawn. Running out at `SPAWN_SWAP_MS` is not said: the client counts it down. The client only shows the window (`game.getSpawnSwap()`, 9.3); the server decides. |
| `kicked` | `reason: 'host'\|'idle'\|'server'\|'summary'` | The recipient was removed from its room (the socket stays open). Idle = no input change for 180 s during `LIVE` (warned 15 s ahead: `idleWarning`), or an abandoned lobby; server = a public match that kept failing (its players go Home: there is no lobby to fall back to); summary = **the summary's safety cap**: a player on a public summary (`onSummary`) for `SUMMARY_IDLE_MS` (10 min) since the match ended or their last request, whichever is later, is sent Home with a quiet notice (never to a lobby). The client handles it exactly like its own `leaveRoom` (8.6). |

**After a match (the summary; nothing moves anybody on a timer).** On the tick a match enters
`PHASE.POST` the server forces that tick's snapshot, sends `matchEnd` to the humans in the match
and calls `Room.onMatchFinished`: every one of them is **on their summary** (`LobbyPlayer.onSummary`,
in a `roomState` right after), and the match is never stepped or snapshotted again. No room returns
to a lobby, restarts, or moves a player by itself; a player leaves their summary only by their own
choice (or the summary cap, above).
- **A public room** (`settings.isPublic`) keeps the finished match (`Room.finished`, its phase stays
  `match`; only its result is kept: the bots' brains and the bodies go at once) until one of its
  players plays again (`playAgain`: their own next match, never anybody else's) or its last human
  leaves, and it is then destroyed. Each player: PLAY AGAIN or MAIN MENU (`leaveRoom`). A hosted
  room set to Public is a public room in this: after its first match it has no lobby to go back to.
- **A private room** is back in its lobby (`room.phase = 'lobby'`) the same tick, so its host can set
  up and start the next one from the lobby while the others still read their summaries. Each player,
  host and members alike: BACK TO ROOM (`backToRoom`) or LEAVE ROOM. A match the host starts takes
  only the players back in the room; those on their summary stay there (`startMatch`). The lobby idle
  limit (`LOBBY_IDLE_MS`) is what closes a private room nobody touches.
- **A match nobody plays any more stops** (`Room._stopIfDeserted`): when the last human in a running
  match leaves the room (or is removed) while others are still on their summaries, the match ends
  without a result and sends nothing to them; a public room is finished again, a private one is in
  its lobby. Bots never play on for nobody.
- A client keeps its summary while it holds a result and its own row says `onSummary`; it closes it
  (`EV.MATCH_CLOSED`) on the `roomState` that says it is back (BACK TO ROOM answered), and at once
  when the room is in its lobby with no result held (a match stopped by a server error).

Disconnects: socket close = `leaveRoom`. If the host left, the human who has been in the room longest
becomes host, preferring one who is back in it (not `onSummary`: a host still on a summary could not
start anything). A room is destroyed (match stopped, timers cleared) when its last human leaves. A
connection that stops answering the server's liveness pings (6.1) is terminated and treated the
same way, so a vanished client never lingers as a ghost.

### 4.4 Error codes (`ERR`)

| Code | Meaning (default `message`) |
|---|---|
| `VERSION` | Client and server builds differ. Reload the page. |
| `BAD_MESSAGE` | Malformed or unknown message. |
| `RATE_LIMIT` | Too many messages. |
| `NAME_INVALID` | Callsign must be 2–16 letters, digits or `_ - . [ ]`. |
| `NOT_IN_ROOM` | That needs a room. |
| `ALREADY_IN_ROOM` | Leave the current room first. |
| `ROOM_NOT_FOUND` | No room with that code. |
| `ROOM_FULL` | That room is full. |
| `NOT_HOST` | Only the host can do that. |
| `BAD_SETTINGS` | Invalid room settings (message names the field). |
| `MAP_UNAVAILABLE` | That map is not available on this server. |
| `NOT_ALLOWED` | Not possible right now (message says why). |
| `SERVER_FULL` | The server has reached its room limit (64 rooms). |

### 4.5 Hot message layouts

**Input** — `[1, ack, [seq, buttons, yaw, pitch, slot, rt], ...]`

- `ack`: an integer ≥ 0, the frame number (`seq` of the snapshot frame, below) of the newest snapshot
  the client's reader rebuilt (`reader.ack()`), 0 when it has none (or could not rebuild the last
  one). Anything else makes the message malformed. The server keeps the latest one it received per
  player (`MatchPlayer.snapAck`); it costs nothing else and is not a cmd (the 1..8 limit counts cmds).

- `seq`: integer 1..`MAX_SEQ`, **exactly +1 per cmd**, never reset during a connection. The
  server queues a cmd only when `seq === lastQueuedSeq + 1` (the first cmd it sees for a match
  entity may have any `seq`). A lower or equal `seq` is ignored. A larger one is a gap: the rest
  of that message is dropped, `lastQueuedSeq` is re-based to the offending `seq` (so an honest
  client recovers with its next message) and one rate-limit violation is counted (so a client
  that skips numbers to pick favourable spread seeds is disconnected). Implemented once, as
  `pushCmds` in `shared/cmdQueue.js`.
- `buttons`: `BUTTON` bits (16 bits, `BUTTON_MASK` = 65535).
- `yaw`, `pitch`: radians, **rounded to `ANGLE_DECIMALS` (5) decimals by the client before it
  predicts with them** (`roundTo(wrapAngle(yaw), 5)`, `roundTo(clamp(pitch, ±PITCH_LIMIT), 5)`), so
  both sides step with bit-identical numbers. The server re-wraps / clamps (`readCmd`), which
  leaves in-range values unchanged.
- `slot`: 0 (primary), 1 (sidearm) or `KNIFE_SLOT` (2, the knife). Any other finite value
  decodes as 0 (`cmdSlot`, the same rule the server applies to a bot's `slot` and prediction to
  its own cmds), so a cmd never names an index past the inventory. `rt`: integer server ms the
  client rendered remote players at (`FrameInfo.renderTime`); 0 or negative = unknown (no rewind).

**Snapshot** — what a frame stands for is this array of 14 elements (protocol 16 sent it as JSON;
`decodeSnapshot(arr)` builds every `Snapshot` from it, so a rebuilt frame gives exactly the objects
the JSON gave):

```
[ 3, tick, time, ack, phase, timeLeft, scoreAlpha, scoreBravo,
  self | 0,            // packPlayerState(state): full precision, PLAYER_STATE_FIELDS order
  players,             // [[id, flags, x, y, z, yaw, pitch, weapon, health, lean], ...]   every OTHER entity
  projectiles,         // [[id, kind, x, y, z, owner], ...]
  smokes,              // [[id, x, y, z, radius*10, until], ...]
  events,              // [[code, age, ...fields], ...] in emission order
  scores | 0 ]         // [[id, kills, deaths, assists, score, ping, streak], ...] when changed
```

On the wire it is **one binary frame per recipient, a delta against the newest frame that recipient
acknowledged** (`shared/protocol.js` `writeSnapshot` / `createSnapshotReader`; byte codec
`shared/wire.js`). Little-endian; `uv` = unsigned LEB128 varint, `sv` = zigzag varint, `num` = any
double exactly: one uv whose low 2 bits say what follows (0 an integer, 1 a whole number of
hundredths, 2 a whole number of 1e-5, each only when dividing back gives the very same double; 3 =
a raw float64 follows), so -0 travels as 0, as in JSON.

```
u8  3                     HOT.SNAPSHOT
uv  seq                   frame number on this socket: 1, 2, 3 ... (Connection.snapSeq)
uv  back                  seq − the baseline's seq; 0 = a whole frame (no baseline)
u8  flags                 1 self present · 2 scores fresh · 4 header as differences from the baseline's
num tick, time, ack, phase, timeLeft, scoreAlpha, scoreBravo        (or their differences: flag 4)
[self]                    with a baseline self: uv count, then per changed field uv (index − previous
                          index − 1) and num value; without one: all 74 values as num
table players             width 10 · the recipient's own row left out
table projectiles         width 6
table smokes              width 6
table scores              width 7 · the table as it stands; it is `scores` of the Snapshot only when fresh
events                    uv count; per event uv code, uv age, then its fields as packEvent quantised
                          them: b a byte, a / E uv length + num each, every other kind num
```

A **table** is a list of rows (id first) against the baseline's rows: `uv h`; `h = 0` the
baseline's rows unchanged; `h = 1` raw (some value is not an integer: uv rows, then every value as
num); else `h − 2 = rows × 2 + same` (`same` = 1 when the ids are the baseline's in the baseline's
order; otherwise the ids follow as sv), then per row a uv mask: bit k − 1 = column k changed and its
difference follows as sv, or the top bit alone (`1 << (width − 1)`) = a row the baseline lacks, every
column following as sv. Rows are in the order of the Snapshot's lists.

- **The baseline.** The server keeps, per human in the match (`MatchPlayer.snapHist`, a ring of
  `SNAPSHOT_HISTORY` = 32 frames by `seq`, about a second), the frames it sent to that socket, and
  `snapAck`, the `ack` of its latest input. A frame is a delta against the frame `snapAck` names
  only when that frame went to **this connection in this match** and is still in the ring
  (`0 < ack < seq`, `seq − ack ≤ SNAPSHOT_HISTORY`, the ring slot holds that very `seq`); anything
  else (no input yet: loading; 0; a number never sent, evicted, not an integer; an ack still in flight
  from an earlier match or socket: frame numbers count per socket and a new match starts an empty
  ring) gets a whole frame. A new socket starts at `seq` 1 with an empty ring. Nothing is ever
  delta'd against a guess: the cost of a late or lost ack is bytes, never state.
- **The reader** (`createSnapshotReader()`, one per socket: `ctx.net` makes one and empties it on
  every new socket) keeps the last `SNAPSHOT_KEEP` = 64 frames it rebuilt (more than the server can
  name, so a baseline it acknowledged is always still there), one per slot of `seq % SNAPSHOT_KEEP`: a frame
  that arrives after a newer one of its slot rebuilds but is not kept (the newer one may be acknowledged).
  `read(bytes)` returns the `Snapshot`,
  or `null` for a malformed frame or one whose baseline it does not hold: `ack()` is then 0 until
  the next whole frame, which the server sends as soon as that 0 arrives. `ack()` is the newest
  frame rebuilt; `last` holds the byte count of each section of the last frame (the load test).
  The transport loses and reorders nothing, so a rebuilt baseline is never missing in play; the codec
  does not depend on that (`tests/shared-snapshot-wire.test.js` drops, reorders and delays frames and
  acks; `tests/netplay-snapshot-rise.test.js` does it to a RISE match on the real server, with drops,
  rises, finishes, a weapon switch and a reconnect, and checks every rebuilt frame against the
  server's own state at the moment it was sent).
- **Shared work.** The public rows, projectiles, smokes (kept while `smokesDirty` is false), the
  score table (rebuilt when fresh) and the encoded events are made once per snapshot; per recipient
  only its own `packPlayerState` and the comparison against its baseline. Each recipient is sent a
  copy of its own (a socket may still hold the bytes it was given when the writer is reused), from
  Node's pooled slabs (`Buffer.allocUnsafe`). Nothing the history keeps is made per frame (a frame
  kept for a second would outlive the young generation and pile up as old garbage): each history slot
  is a reused record with its own `Float64Array` self, filled after the frame is written (the slot
  may hold its own baseline), and the shared player tables come from a per-match ring of
  `SNAPSHOT_HISTORY + 1` (`match.snapTables`), never written over while a history names one.
- Positions are integers in **centimetres**, angles integers in **milliradians** (except inside
  `self`, which is exact). `health` in `players` is `ceil(health)`.
- `lean` in `players` = `round(lean × 100)` (−100 .. 100; a dead player's row carries 0, since
  `killPlayerState` zeroes it). `unpackPublicPlayer` gives `lean = lean / 100`, and 0 for a row
  without the element. The client interpolates it into `RemotePlayerView.lean` (7.5).
- `ack` = `state.lastSeq` of the recipient (the last cmd applied). `self` is that state.
- `players` contains every other player that currently has an entity, alive or dead (dead = no
  `PFLAG.ALIVE`; position = where the body fell). A player with no entity (still loading) is absent.
- `weapon` in `players` is what is in the hands: a gun's `WeaponDef.index`, or
  `KNIFE_WIRE_INDEX` (= `WEAPON_IDS.length`, 10) while the knife is out. `heldWeaponWireIndex(id)`
  packs it, `heldWeaponFromWire(index)` gives back the `WeaponId` or `'knife'` (the first gun for
  anything unknown); `RemotePlayerView.weaponId` is that id.
- `timeLeft`: ms left in the current phase; 0 when open-ended (`LOADING`).
- In FFA `scoreAlpha` is the leader's kill count and `scoreBravo` is 0. Gun Game uses the same
  pair (leader kills, then 0). The rung is not a field of `self`: the held weapon is the rung, and
  each promotion or demotion is a `rung` event.
- `scores` is sent (flag 2, fresh) when any row changed since the last snapshot to that client and at
  least once per second (ping refresh); otherwise `0`. The score table itself travels as a delta in
  every frame (a byte while it stays as it was).
- Every event is delivered to every recipient exactly once (snapshots are reliable): events are never
  part of a delta, never repeated.
- MOST WANTED (6.4 "Bounty") costs the snapshot nothing per player: the holder travels only as a `bounty` event
  when it changes (a handful a match) and on `MatchInfo.bounty` for a joiner; no row, flag or header field.
- Every event starts with `[code, age]`: `age` = the snapshot's `tick` minus the tick the event
  happened on (0..`SNAPSHOT_EVERY` − 1). `Match.emit` stamps `ev.tick`; the server packs with
  `packEvent(ev, snapshotTick)`; `decodeSnapshot` restores `ev.tick` and
  `ev.time = round(snapshot.time − age · TICK_MS)`. Receivers use it to present events on the
  server timeline instead of at snapshot arrival (7.5 "Event timing").

`self` wire order (`PLAYER_STATE_FIELDS`; `b` = 0/1, `n2` = two numbers, `w2` = two weapon indices,
`e` = equipment index):

| # | field | kind | # | field | kind | # | field | kind |
|---|---|---|---|---|---|---|---|---|
| 0 | `id` | `n` | 24 | `slideCooldown` | `n` | 51 | `fireCooldown` | `n` |
| 1 | `team` | `n` | 25 | `slideDirX` | `n` | 52 | `fireBuffer` | `n` |
| 2 | `alive` | `b` | 26 | `slideDirZ` | `n` | 53 | `sprintOutTimer` | `n` |
| 3 | `health` | `n` | 27 | `mantleTimer` | `n` | 54 | `adsProgress` | `n` |
| 4 | `spawnProt` | `n` | 28 | `mantleTotal` | `n` | 55 | `aiming` | `b` |
| 5 | `x` | `n` | 29 | `mantleX0` | `n` | 56 | `bloom` | `n` |
| 6 | `y` | `n` | 30 | `mantleY0` | `n` | 57 | `burstShots` | `n` |
| 7 | `z` | `n` | 31 | `mantleZ0` | `n` | 58 | `burstTimer` | `n` |
| 8 | `vx` | `n` | 32 | `mantleX1` | `n` | 59 | `cycleTimer` | `n` |
| 9 | `vy` | `n` | 33 | `mantleY1` | `n` | 60 | `reloadPhase` | `n` |
| 10 | `vz` | `n` | 34 | `mantleZ1` | `n` | 61 | `reloadTimer` | `n` |
| 11 | `yaw` | `n` | 35 | `fallPeakY` | `n` | 62 | `reloadEmpty` | `b` |
| 12 | `pitch` | `n` | 36 | `airTime` | `n` | 63 | `reloadInserted` | `b` |
| 13 | `onGround` | `b` | 37 | `stepDist` | `n` | 64 | `lethalCount` | `n` |
| 14 | `crouched` | `b` | 38 | `groundSurface` | `n` | 65 | `tacticalCount` | `n` |
| 15 | `crouchT` | `n` | 39 | `prevButtons` | `n` | 66 | `equipPhase` | `n` |
| 16 | `lean` | `n` | 40 | `lastSeq` | `n` | 67 | `equipKind` | `n` |
| 17 | `sprinting` | `b` | 41–42 | `weapons` | `w2` | 68 | `equipTimer` | `n` |
| 18 | `tacSprinting` | `b` | 43 | `tactical` | `e` | 69 | `cookTimer` | `n` |
| 19 | `stamina` | `n` | 44 | `slot` | `n` | 70 | `meleeTimer` | `n` |
| 20 | `staminaDelay` | `n` | 45 | `nextSlot` | `n` | 71 | `meleeKind` | `n` |
| 21 | `winded` | `b` | 46 | `switchTimer` | `n` | 72 | `meleeBuffer` | `n` |
| 22 | `sliding` | `b` | 47–48 | `ammo` | `n2` | 73 | `downed` | `b` |
| 23 | `slideTimer` | `n` | 49–50 | `reserve` | `n2` |  |  |  |

Total wire length: 74 elements.

Event layouts (`[code, age, ...fields]`; kinds: `i` integer, `b` 0/1, `p` position in cm, `r`
angle in mrad, `d` value ×10, `u` value ×100, `a` integer array, `E` flat `[x, y, z, kind]` per
pellet with positions in cm). The table lists the fields after `age`:

| Event `type` | Code | Fields in order (`name:kind`) |
|---|---|---|
| `fire` | 1 | `id:i` `w:i` `seq:i` `ox:p` `oy:p` `oz:p` `ends:E` |
| `hit` | 2 | `victim:i` `attacker:i` `dmg:i` `zone:i` `x:p` `y:p` `z:p` `hp:i` `fatal:b` `cause:i` `sx:p` `sy:p` `sz:p` |
| `kill` | 3 | `killer:i` `victim:i` `cause:i` `headshot:b` `assists:a` `dist:d` `medals:i` `streak:i` `score:i` `killerHp:i` `x:p` `y:p` `z:p` `dx:u` `dz:u` `lag:i` |
| `spawn` | 4 | `id:i` `x:p` `y:p` `z:p` `yaw:r` `w0:i` `w1:i` `tac:i` |
| `throw` | 5 | `id:i` `kind:i` `projId:i` `x:p` `y:p` `z:p` `vx:u` `vy:u` `vz:u` `fuse:u` |
| `explode` | 6 | `kind:i` `x:p` `y:p` `z:p` `owner:i` `projId:i` |
| `melee` | 7 | `id:i` `hit:i` `x:p` `y:p` `z:p` `surface:i` `victim:i` `kill:b` `kind:i` |
| `reload` | 8 | `id:i` `w:i` `empty:b` |
| `announce` | 9 | `code:i` `team:i` `id:i` |
| `streak` | 10 | `id:i` `count:i` `team:i` `sweepUntil:i` |
| `bounce` | 11 | `projId:i` `kind:i` `x:p` `y:p` `z:p` `speed:d` `surface:i` |
| `rung` | 12 | `id:i` `rung:i` `up:b` |
| `tag` | 13 | `id:i` `x:p` `y:p` `z:p` `team:i` |
| `tagtake` | 14 | `id:i` `by:i` `confirm:b` |
| `tagend` | 15 | `id:i` |
| `down` | 16 | `id:i` `by:i` `cause:i` `ms:i` `lag:i` |
| `finish` | 17 | `id:i` `by:i` `bleed:b` |
| `rise` | 18 | `id:i` `by:i` `hp:i` |
| `ammo` | 19 | `id:i` `x:p` `y:p` `z:p` |
| `ammotake` | 20 | `id:i` `by:i` `slot:i` `rounds:i` |
| `ammoend` | 21 | `id:i` |
| `bounty` | 22 | `id:i` `prev:i` `by:i` `score:i` |
| `propblown` | 23 | `prop:i` `x:p` `y:p` `z:p` `by:i` |

### 4.6 `shared/protocol.js` API

```js
export const PROTOCOL_VERSION, C2S, S2C, HOT;
export function encode(type, fields?) -> string                      // cold messages
export function decode(raw, reader?) -> {t, ...} | null              // everything; a snapshot frame through the socket's reader
export function encodePing(clientTime) -> string
export function encodePong(clientTime, serverTime) -> string
export function encodeInput(cmds, count = cmds.length, ack = 0) -> string   // [1, ack, cmd, ...]
export function cmdSlot(v) -> 0 | 1 | 2                               // 1 and KNIFE_SLOT stay, anything else is 0
export function readCmd(arr, out: InputCmd) -> boolean                // validate + clamp one wire cmd (seq 1..MAX_SEQ, slot via cmdSlot)
export function packPlayerState(state) -> any[]                       // exact
export function unpackPlayerState(arr, out = createPlayerState()) -> PlayerState
export const PLAYER_STATE_WIRE_LENGTH
export function packPublicPlayer(pub) -> number[]                     // 10 elements: [..., health, round(lean × 100)]
export function packPublicFromState(state, flags) -> number[]         // flags = playerFlags(state, firing); weapon = heldWeaponWireIndex(heldWeaponId(state)); lean × 100
export function unpackPublicPlayer(arr, out = {}) -> PublicPlayerState  // lean = arr[9] / 100, 0 when absent (a 9-element row)
export function packProjectile(p) / unpackProjectile(arr)
export function packSmoke(s) / unpackSmoke(arr)
export function packScoreRow(r) / unpackScoreRow(arr)
export function packEvent(ev: GameEvent, snapTick = ev.tick) -> any[]  // [code, age, ...fields]; throws on unknown type
export function unpackEvent(arr, snapTick = 0, snapTime = 0) -> GameEvent   // fills ev.tick and ev.time; throws on unknown code
export const EVENT_TYPES, EVENT_CODES, EVENT_WIRE, EVENT_HEADER_LENGTH
export function encodeSnapshot(snap: Snapshot, seq = 1) -> Uint8Array  // a whole binary frame
export function writeSnapshot(w: ByteWriter, cur: SnapshotFrame, base: SnapshotFrame | null, events: Uint8Array)
export function encodeEvents(events: GameEvent[], snapTick) -> Uint8Array   // once per snapshot, for every recipient; a view the next call writes over
export function createSnapshotReader() -> { read(bytes) -> Snapshot | null, ack() -> number, reset(), last }
export const SNAPSHOT_HISTORY /* 32 */, SNAPSHOT_KEEP /* 64 */, PUBLIC_ROW, PROJECTILE_ROW, SMOKE_ROW, SCORE_ROW
export function decodeSnapshot(arr) -> Snapshot                       // the array form -> fresh objects
export function sanitizeName(raw) -> string | null
export function sanitizeChat(raw) -> string | null
export function normalizeRoomCode(raw) -> string | null
export function generateRoomCode(rng = Math.random) -> string
export function inviteUrl(origin, code) -> `${origin}/?room=${code}`
export function defaultRoomSettings(mapId) -> RoomSettings
export function applyRoomSettings(base, patch, allowedMapIds?) -> {ok:true, settings} | {ok:false, error}   // server passes availableMapIds()
export function validateClientMessage(msg) -> string | null           // null = valid
```

`SnapshotFrame` = `{ seq, tick, time, ack, phase, timeLeft, scoreA, scoreB, fresh, self (packPlayerState
output | null), players, skip (an id left out of `players`, -1 none), projectiles, smokes, scores }`, the
tables flat arrays of rows. Server snapshot tip (`server/snapshot.js`): build the tables and
`encodeEvents(match.events, match.tick)` once per snapshot, then per recipient one `SnapshotFrame`
(sharing the tables, `skip` = its id) written against its baseline. `shared/build.js` exports
`BUILD_ID` and `RULES_HASH`.

---

## 5. Shared simulation API

All gameplay state changes of a player happen in `stepPlayer`. It runs on the server (authority)
and on the client (prediction of the local player only) with the same `PlayerState`, `InputCmd`,
`CollisionWorld` and `dt = DT`, and MUST produce bit-identical results on both: no `Math.random`,
no clocks, no reads outside the arguments, no reliance on object key order.

The simulation is implemented and tested (`world.js` with its internal `grid.js` and
`boxMove.js`, `movement.js`, `weaponSim.js`, `playerSim.js`, `hitboxes.js`, `projectiles.js`); the
exported signatures below are final. `shared/simStatus.js` still exports
`simStatus() -> { world, hitboxes, movement, weapons, all, placeholders: string[] }` (probed by
behaviour; `all` is `true` today), and tests keep reading it as section 12 says, so a regression
to a placeholder can never make a suite pass trivially.

**Determinism across engines (hard rule).** "Bit-identical" has to hold between a Node server
and every browser, and the JavaScript `Math` library is not the same everywhere: `Math.sin`,
`cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `hypot`, `exp`, `pow`, `log*`, `cbrt` and the `**`
operator are implementation-defined in their last bit. Measured on this project: Node 24 (V8
13.6) and Chrome 151 return different `sin` / `cos` for about one angle in twenty, which made
every such tick of a walking player a prediction miss. Therefore:

- On the **simulation path** only `+ − × ÷ %`, `Math.sqrt`, `Math.abs / min / max / floor / ceil
  / round / trunc / sign / imul` and the functions below are allowed. The path is: `shared/sim/*`,
  `shared/pose.js`, `shared/playerState.js`, `shared/cmdQueue.js`, `shared/simEvents.js`,
  `shared/simProbe.js`, the catalogue tables (`constants.js`, `weapons.js`, `materials.js`,
  `props.js`, `loadouts.js`), the map builder (`shared/maps/builder.js`, `shapes.js`,
  `validate.js`) and **every map file** (their solids are simulated on both sides and hashed
  into `mapHash`), plus everything in `shared/ballistics.js`
  and `shared/math.js` except the helpers named in the last bullet.
- `shared/math.js` provides the engine-independent trigonometry (fdlibm kernels, built from
  basic arithmetic only, within 1 ulp of the true value for `|x| ≤ 1e5`):
  `detSinCos(x, out: Float64Array | number[]) -> out` writes `[sin, cos]` and allocates nothing
  (THE primitive for hot paths), and the scalar conveniences `detSin(x)`, `detCos(x)`,
  `detTan(x)`. `dirFromAngles`, `rightFromYaw`, `forwardFromYaw`, `spreadDirection`,
  `throwVelocity` and `throwOrigin` are built on it. `roundTo(v, decimals)` uses a table of exact
  powers of ten (`decimals` 0..12).
- Engine functions stay legal where the result never has to match another machine: client view
  and camera maths (`verticalFov`, `zoomedFov`, `zoomSensitivityScale`, `damp`, `dampAngle`, all
  of `client/`), and server-only code such as bot aiming (`yawFromDir`, `pitchFromDir` use
  `Math.atan2`; a bot's angles are rounded to `ANGLE_DECIMALS` before they become a cmd, like a
  human's).
- Enforced three ways: `tests/shared-determinism.test.js` scans the path for forbidden calls and
  pins the bit pattern of `detSinCos`; `shared/simProbe.js` exports
  `simProbe(mapDef, { ticks = 3000, seed }) -> { hash, ticks, shots, throws, map }`, a scripted
  two-player run (movement, every weapon action, pellet traces, grenade flights) folded into one
  uint32 that MUST be equal on every engine; and `node tools/simparity.mjs --url=<running client>`
  compares that hash between Node and a headless browser (the client exposes the probe as the
  dev command `core.simprobe`). Changing the `det*` algorithm changes what every client
  predicts: bump `PROTOCOL_VERSION` if you ever do.

### 5.1 `shared/sim/world.js`

```js
export class CollisionWorld {
  constructor(mapDef)                 // indexes mapDef.solids (uniform grid, 4 m cells suggested); never mutates them
  mapDef; solids; bounds;             // solids[i] is what every `solid` index in results refers to
  moveBox(x, y, z, halfWidth, height, dx, dy, dz, stepUp, out: MoveResult) -> MoveResult
  overlapBox(minX, minY, minZ, maxX, maxY, maxZ, mask = RAY.PLAYER) -> boolean
  raycast(ox, oy, oz, dx, dy, dz, maxDist, mask, out: RayHit) -> boolean
  traceBullet(ox, oy, oz, dx, dy, dz, maxDist, penPower, out: BulletTrace) -> BulletTrace
  lineOfSight(ax, ay, az, bx, by, bz, mask = RAY.BULLET) -> boolean
  sightBlockers;                      // mapDef.sightBlockers (an empty list when the map has none)
  sightBlocked(ax, ay, az, bx, by, bz) -> boolean   // the open segment crosses a sight blocker
  sightLine(ax, ay, az, bx, by, bz) -> boolean      // what an eye sees: lineOfSight(RAY.BULLET) && !sightBlocked
  groundAt(x, y, z, maxDrop, out: RayHit, mask = RAY.PLAYER) -> boolean
  isCovered(x, y, z, maxDist = 30) -> boolean
}
export function createWorld(mapDef) -> CollisionWorld
export function createMoveResult() -> MoveResult
export function createRayHit() -> RayHit
export function createBulletTrace() -> BulletTrace      // MAX_PENETRATIONS * 2 + 1 preallocated impacts
export function traceDamageMul(trace, t) -> number      // damage multiplier of the bullet at distance t
```

Semantics:

- **Masks.** A query skips every solid with `(solid.flags & mask) !== 0`. `RAY.PLAYER`
  (= `SOLID.PLAYER_PASS`) for the movement of players and bots, player clips included;
  `RAY.OBJECT` (= `PLAYER_PASS | CLIP`) for grenades, shell casings, bodies and camera collision,
  which pass player clips; `RAY.BULLET`
  (= `SOLID.BULLET_PASS`) for vision, explosions, AO, audio occlusion; `RAY.SHOT`
  (= `BULLET_PASS | HOLLOW`) for a bullet, which also goes through a burnt-out prop (6.4b);
  `RAY.ALL` (0) hits
  everything. `NO_RENDER` solids collide like any other.
- **Directions are unit vectors**; `t` and `maxDist` are metres. Rays starting inside a solid
  report that solid at `t = 0` with the normal opposing the ray.
- **`moveBox`** sweeps an upright box (square footprint `2·halfWidth`, height `height`, bottom
  centre at `x, y, z`) by `(dx, dy, dz)`, sliding along surfaces, axis by axis (horizontal axes
  first, then vertical). With `stepUp > 0`, a horizontal block by an obstacle whose top is within
  `stepUp` above the box bottom lifts the box onto it if the lifted box fits (`out.stepped` = the
  lift, positive). `out.onGround` is true when a solid lies within 0.02 m under the box after the
  move and the box is not moving up; `out.groundSolid` is that solid. **Ground snap:** with
  `stepUp > 0`, when the vertical displacement is not upward and no solid lies within 0.02 m under
  the box after the move, the box is swept straight down by up to `stepUp`; if it meets a solid
  it is lowered onto it (`out.onGround = true`, `out.groundSolid` set, `out.stepped` = the
  negative distance); if not, it stays where it was (airborne). Without this a player walking
  down stairs (0.2 m steps) or a ramp (hidden steps ≤ 0.12 m) would be airborne most of the way.
  Results MUST be free of tunnelling for displacements up to 1 m per call and never leave the box
  overlapping a solid. A skin of 0.001 m is kept from surfaces. Three details of the
  implementation that callers may rely on: a step-up is accepted only if the lifted move ends on
  something **higher than where the box stood** (one oversized move cannot hop over a thin low
  obstacle and land beyond it); `out.stepped` of a ground snap is the snap distance only, not the
  few millimetres of ordinary fall in the same call; and a box that starts touching, or up to
  0.1 m inside, a surface never sinks deeper but can always back out.
- **`overlapBox`**: strict overlap (touching faces do not count).
- **`raycast`**: nearest hit; fills `out` (point, axis-aligned face normal pointing against the
  ray, solid index, surface index) only when it returns true.
- **`traceBullet`** (mask `RAY.BULLET`): repeat from the current point: find the nearest solid on
  the ray; compute the path length inside it (entry to exit along the ray) and
  `cost = penetrationCost(getSurfaceByIndex(solid.surfaceIndex), pathLength, solid.pen)`
  (`shared/ballistics.js`). If `cost <= powerLeft` and fewer than `MAX_PENETRATIONS` (3) solids
  were pierced: record an **entry** impact (`exit: false`) and an **exit** impact (`exit: true`,
  at the far face, normal pointing out of the solid along the ray), set `powerLeft -= cost`, both
  impacts get `mul = penetrationDamageMul(powerLeft, penPower)`, continue from the exit point.
  Otherwise record the entry impact with `mul = 0`, set `out.stopped = true`,
  `out.endT = thatImpact.t` and stop. If nothing more is hit: `out.endT = maxDist`,
  `out.stopped = false`. Overlapping / nested solids: treat each solid independently in order of
  entry `t`. `penPower <= 0` never penetrates.
- **`traceDamageMul(trace, t)`**: the `mul` of the last impact with `impact.t <= t`, or 1.
- **`lineOfSight`**: true when no solid (per mask) intersects the open segment.
- **Sight blockers** (`MapDef.sightBlockers`, 5.6): boxes that stop the eye and nothing else —
  foliage, cloth, sign panels, canopies: drawn, so they hide what is behind them, but bullets,
  bodies, grenades, the camera, AO and audio pass them. They sit in a grid of their own; no other
  query and nothing in the simulation reads them, so they change neither the hash nor any tick.
  **`sightBlocked`** is true when the open segment crosses one (the same rule as `lineOfSight`:
  ending on a face is clear, starting or ending inside one is not, so an eye inside a bush sees
  nothing). **`sightLine`** = `lineOfSight(…, RAY.BULLET) && !sightBlocked(…)`: bot vision and
  aim (`BotMatchApi.lineOfSight`, `canSee`, `sightMask`, 6.6), spawn exposure (6.1) and the
  client's crosshair target (9.3) see with it. Bullets, frags and flashes do not.
- **`groundAt(x, y, z, maxDrop, out, mask = RAY.PLAYER)`**: ray straight down; `out.y` is the
  standing height. Effects and bodies pass `RAY.OBJECT` (they never rest on a player clip).
- **`isCovered`**: ray straight up with `RAY.BULLET`; true if something is within `maxDist`.

Cost targets: `raycast` ≤ 3 µs typical on a 1900-solid map, `moveBox` ≤ 8 µs.

### 5.2 `shared/sim/movement.js`

```js
export function stepMovement(state, cmd, world, dt, out) -> void
export function canStand(state, world) -> boolean      // head clearance for the standing hull here
```

Rules (constants are `MOVE.*`; `def` = the active weapon):

1. **Wish direction** from FORWARD/BACK/LEFT/RIGHT relative to `cmd.yaw`, normalised. Target
   speed = `moveSpeed(def, sprinting, crouched, adsProgress)` (`shared/ballistics.js`; `def =
   heldGunDef(state)`, `null` with the knife out, which moves at `MELEE.speedMult`), times
   `BACK_MULT` when moving backward (no forward component), times `STRAFE_MULT` for a pure strafe,
   times `LEAN_SPEED_MULT` on a ground tick (on the ground at the start of the tick) with a lean
   direction held (rule 14).
2. **Sprint** is active while: SPRINT and FORWARD held, BACK not held, on the ground (at the
   start of the tick), not crouched, not sliding, FIRE and ADS not held, no lean key held
   (`LEAN_BUTTONS`, rule 14: either key, both included; the same mask gates slide starts, rule 5), `fireBuffer <= 0` (a
   buffered trigger press keeps the player out of sprint until its shot has been released, 5.3
   rule 7), `reloadPhase === RELOAD.NONE`, `equipPhase === EQUIP_PHASE.NONE`, no melee swing
   (`isMeleeSwinging`), not winded (rule 13). Sprinting never blocks on `switchTimer`. **Sprint is a ground state:**
   `state.sprinting` is cleared at the end of the tick in which the player leaves the ground
   (jump or ledge), so the flag is never true while airborne (`PFLAG.SPRINTING`, the HUD and the
   viewmodel never see a "sprinting" jump); the acceleration of that tick still used sprint speed.
   **Tactical sprint**: a `TAC_SPRINT` press edge on a sprinting tick with `stamina >=
   STAMINA_TAC_MIN` starts one. It goes on while `TAC_SPRINT` stays held and the
   player sprints, or is airborne with FORWARD held (it carries through a jump and goes on after
   the landing; `sprinting` itself is off in the air); once it ends only a new press starts the
   next, so a held bit never pulses it back on. While it runs (the airborne carry included) it
   drains the stamina pool `STAMINA_TAC_DRAIN` times as fast as a sprint (rule 13), and it ends
   on the tick a spend (its drain, a jump, …) takes the pool to `STAMINA_TAC_END` (the one place
   the pool ends it: `stepStamina`; within
   1e-9), which is still a tactical tick: **it gives way to a plain sprint**, which goes on at sprint
   speed if SPRINT is held (from full: 140 tactical ticks, 2.33 s, then 60 plain ones, 1 s, and
   winded at 0 on the 200th; the weapon-out of that plain sprint is the plain one, no
   `TAC_SPRINT_OUT_MULT`); while sprinting the target speed is × `TAC_SPRINT_MULT` (8.94 m/s at
   most, never above `SLIDE_SPEED`; air control is unchanged). It also ends when the sprint ends
   on the ground, on a mantle, or when TAC_SPRINT is let go, and the weapon then comes up
   `TAC_SPRINT_OUT_MULT` times slower (5.3: `sprintOutTimer`).
   The client asks with a second sprint press during a sprint, or a held double tap in hold mode,
   and keeps the bit for that sprint; it reads the predicted state so that each request is a press
   on a sprinting tick: a press while one runs changes nothing, a request made off a sprinting
   tick (in the air) is pressed again (one cmd without the bit) once the predicted player
   sprints, a request refused on a sprinting tick (too little stamina) is dropped, a request made
   while the predicted player is winded (rule 13) is dropped at once (never fired by itself when
   the wind comes back), and once one has run its course the bit drops until the next request.
3. **Acceleration**: on the ground the velocity moves in a straight line toward the wish velocity
   by at most `ACCEL_GROUND·dt` (`DECEL_GROUND·dt` when there is no input or when the wish
   opposes the current velocity) and lands exactly on it when within reach (a stop ends at
   exactly 0). In the air the wish direction adds `ACCEL_AIR·dt` and the horizontal speed is then
   capped at `max(speed before, target speed)`: air control can turn or brake a jump but never
   adds speed. The wish direction comes from `detSinCos(cmd.yaw)` (determinism rule above).
4. **Crouch**: CROUCH held → `crouched = true` (hull `HULL_CROUCH`), also in the air. Released →
   stand only if `canStand`. `crouchT` moves toward `crouched ? 1 : 0` at `1 / CROUCH_TIME` per
   second.
5. **Slide**: on a CROUCH press edge while not crouched, `slideCooldown <= 0`, horizontal speed
   ≥ `SLIDE_MIN_SPEED`, and **this tick's sprint conditions hold** (everything in rule 2 except
   the stance and the stamina gate, judged on this tick's cmd, not on last tick's `sprinting` flag: the flag is down
   while airborne, so a slide pressed on the first grounded tick after a sprint-jump would
   otherwise silently become a crouch; on that tick, after more than `LAND_SLOW_AIRTIME` in the
   air, the minimum is `SLIDE_MIN_SPEED · LAND_SPEED_MULT`, so the landing slow-down of rule 9
   never turns the slowest gun's sprint-jump slide into a crouch): `sliding = true`,
   `slideTimer = SLIDE_TIME`, slide
   direction = current horizontal velocity direction, `crouched = true`, `sprinting = false`,
   `out.slideStart`. While sliding the velocity is the slide direction ×
   `lerp(SLIDE_END_SPEED, SLIDE_SPEED, slideTimer / SLIDE_TIME)` with no steering. The slide ends
   (`out.slideEnd`, `slideCooldown = SLIDE_COOLDOWN`) when the timer runs out, on a JUMP press
   (which jumps), when the player leaves the ground, or when blocked to under 1 m/s. Afterwards
   the player stays crouched while CROUCH is held, else stands if `canStand`. A slide is exactly
   45 ticks. A jump out of a slide carries the slide's velocity into the air unchanged (no
   acceleration step on that tick). The mantle (rule 12) is judged before a slide start: a CROUCH
   press that comes with a mantle on the same tick (CROUCH + JUMP at a ledge while sprinting) starts
   no slide at all: no `STAMINA_SLIDE`, no `slideStart` / `slideEnd`, no `slideCooldown`.
6. **Jump**: on a JUMP press edge while on the ground (and, if crouched, `canStand`):
   `vy = JUMP_VELOCITY`, `out.jumped`. There is **no coyote time and no jump buffer**: a press
   while airborne is lost (neither has a `PlayerState` field). A JUMP press with FORWARD held in
   front of a climbable ledge is a mantle instead (rule 12), and JUMP held in the air can start one.
7. **Gravity**: `vy -= GRAVITY·dt`, × `FALL_GRAVITY_MULT` while falling (`vy < 0` before this
   tick's gravity, i.e. after a jump's `vy = JUMP_VELOCITY`), clamped to `-TERMINAL_VELOCITY`,
   applied before the move of the same tick. The rise is plain gravity, so the apex is unchanged:
   a standing jump peaks at **1.034 m**: it clears 1.0 m cover from any take-off distance and
   never 1.3 m (a mantle, rule 12, climbs chest-high cover). On flat ground a jump is 37 ticks of
   flight (36 ending airborne) and lands at about 7.43 m/s; a sprint jump covers 4.26 m and a
   slide jump 5.55 m. A landing is **hard** (heavier FX: `LAND.hard`, the camera shake) when
   `isHardLanding(landSpeed)` (`shared/ballistics.js`, the one test of it, used by the sim's
   events, remote players and the camera): `landSpeed >= HARD_LANDING_SPEED − 1e-6`. The fall
   speeds come in steps of `GRAVITY·FALL_GRAVITY_MULT·dt` (0.43 m/s) and `HARD_LANDING_SPEED`
   (10.3 m/s) is one of them, so float residue never decides: every walk-off of about 1.98 to
   2.15 m lands on it and is hard (the old 9 m/s threshold was a 2.03 m walk-off before the fall
   gravity); a jump off 0.55 m (9.17 m/s) and off 1 m (10.03 m/s) is not.
8. **Collision**: `world.moveBox(..., MOVE.HULL_HALF, hullHeight(crouched), v·dt, stepUp, move)` with
   `stepUp = MOVE.STEP_UP` when the player was on the ground before this move **and did not jump
   this tick**, else 0 (so step-up and the ground snap of 5.1 only act on a walking player; an
   airborne player is stopped by a riser until it lands on a step; climbing is the mantle's, rule 12).
   Blocked axes zero that velocity component; a ground snap sets `vy = 0`.
   `out.stepY = move.stepped` (signed; the camera rig smooths it, 7.5).
9. **Landing**: only on a true airborne → grounded transition (the player was not on the ground
   before the move): `out.landed`, `out.landSpeed` = downward speed before impact,
   `out.fallDamage = fallDamage(fallPeakY - y)`, and, when `airTime > LAND_SLOW_AIRTIME` (more
   than 9 airborne ticks), the horizontal velocity is × `LAND_SPEED_MULT`, once; the ground
   acceleration takes over on the next tick. A player kept on the ground by step-up or the
   ground snap never lands, never loses `onGround` (so sprint, slide, jump, footsteps and hip
   spread keep working on stairs and ramps) and is never slowed: never on step-up, snap or
   mantle. `fallPeakY` tracks the highest `y` while airborne and equals `y` while grounded.
   `airTime` grows by `dt` on every tick that ends airborne, is kept through the landing tick,
   and is read (rule 5) and zeroed by the first tick that starts on the ground; a mantle zeroes
   it on every tick (a climb is not airtime).
10. **Footsteps**: while grounded, not sliding and moving faster than 1 m/s, `stepDist`
    accumulates horizontal distance; each time it passes the stride (`STRIDE_WALK`,
    `STRIDE_SPRINT`, `STRIDE_CROUCH`) emit `out.footstep` with `footstepSurface = groundSurface`
    and `footstepKind` (`STEP_KIND.*`).
11. `groundSurface` = surface index of the solid stood on, -1 airborne.
12. **Mantle**: FORWARD held (BACK not) and either a JUMP press on the ground or JUMP held in
    the air with `-MANTLE_CATCH_VY < vy < MANTLE_AIR_VY` (a faster fall is a fall). Looking along
    the cmd yaw: the hull moved `MANTLE_PROBE` ahead must meet a solid above the knees (`SOLID.STEP`
    solids do not count: a stair flight is walked); the hull `MANTLE_REACH` ahead is probed down
    from `MANTLE_PROBE_H` above `min(y + max, MANTLE_TOP)` to find the ledge top, which must be
    `MANTLE_MIN` above the feet on the ground (in the air `MANTLE_MIN_AIR`, or while still rising
    `vy²/2g + MANTLE_AIR_MARGIN` if that is more: a jump that clears the ledge by itself stays a
    jump) to `MANTLE_MAX` (`MANTLE_MAX_AIR` in the air) above the feet and at most `MANTLE_TOP`
    (+ `MANTLE_TOP_SLACK`, the probe's skin; stair steps are never a face, from the side of a
    flight either)
    (world y: low cover at ground level, never container tops or roofs; tests/shared-reach
    proves on every map, gap jumps from mantled cover included, that a mantle opens nothing as
    high as a container; from `MANTLE_TOP` the jump apex stays under 2.59 m). The standing hull
    must fit on the ledge, the column above the player must be free up to it, and so must the
    path across at ledge height. Then (instead of the jump; `out.jumped` on a ground start)
    `mantleTimer = mantleTotal = MANTLE_TIME + MANTLE_TIME_PER_M·rise + MANTLE_FORWARD_TIME`,
    start and end feet positions in `mantleX0..Z1`, and the mantle owns every tick until the
    timer runs out: the feet rise (smoothstep) for the first `mantleTotal − MANTLE_FORWARD_TIME`
    seconds, then move onto the ledge (smoothstep) for `MANTLE_FORWARD_TIME`, with no collision
    (the path was checked), velocity = displacement / dt (never above `JUMP_VELOCITY` up or
    `SLIDE_SPEED` across), `onGround = false`, standing, not sprinting, a running slide ended.
    The last tick settles on the ledge (`onGround`, `groundSurface`), sets the horizontal
    velocity to `MANTLE_EXIT_SPEED` along the climb if FORWARD is held, and emits `out.landed`
    with `landSpeed = 0`, no fall damage. While `mantleTimer > 0` the weapon is held as in a
    sprint (5.3: `sprintOutTimer = sprintOutTime`, no ADS), so it fires `sprintOutTime` after,
    and the hands are busy: no melee, throw, reload or shot starts mid-climb.
13. **Stamina**: one pool, `stamina` 0..1 (full = 1, a spawn starts full, not winded). **Costs**:
    a sprinting tick `dt / STAMINA_SPRINT_TIME` (full to empty in 8 s), a tactical sprint tick
    `STAMINA_TAC_DRAIN` times that (the airborne carry included; it ends at `STAMINA_TAC_END`,
    rule 2: 2.33 s from full, then 1 s of plain sprint to 0), a jump
    `STAMINA_JUMP`, a mantle start `STAMINA_MANTLE` (instead of the jump's cost), a slide start
    `STAMINA_SLIDE` (a CROUCH + JUMP press at a ledge while sprinting is a mantle and no slide at
    all, rule 5: it pays `STAMINA_MANTLE` once; a slide from an earlier tick that a mantle ends
    keeps its cost). The drain is judged on the tick's sprint flags before the end of the tick
    takes `sprinting` down in the air, so a jump off a sprint pays the jump and that tick's drain.
    The costs of one tick add up; the action always happens, and the pool clamps at 0. Any spend
    sets `staminaDelay = STAMINA_DELAY`; otherwise `staminaDelay` runs down by `dt`, and once it is
    0 the pool refills by `dt / STAMINA_REST_TIME` while crouched or at most 1 m/s horizontally
    (after this tick's move: "standing"), else by `dt / STAMINA_WALK_TIME`, to exactly 1. Spent to
    `STAMINA_TAC_END` a running tactical sprint ends (rule 2); spent to
    0 the player is **winded** (`winded = true`): no sprint (rule 2)
    and so no tactical sprint until the pool is back to `STAMINA_RESUME`; jumping, sliding (from
    speed already carried) and mantling still work and still cost. Stopping a sprint above 0 never
    winds: the player may sprint again at once. In ticks: a sprint from full lasts 480, a tactical
    sprint 140 (then 60 of plain sprint); after a spend the pool waits 54 ticks and refills from the 55th; 0 → 30% takes 81
    ticks standing and 117 walking, so a sprint held through exhaustion walks for 171 ticks and
    sprints again by itself on the 172nd. The pool lives in `stepMovement` (one step at the end of
    every path, the mantle's included), so the server's idle steps refill it too.
14. **Lean** (peek & fire): `BUTTON.LEAN_LEFT` / `LEAN_RIGHT` (`LEAN_BUTTONS` = both). The held
    side is `leanDir = (LEAN_RIGHT ? 1 : 0) − (LEAN_LEFT ? 1 : 0)`: both keys cancel (no lean, no
    slow-down, sprint still blocked). `state.lean` (−1 left .. 1 right) is the **linear blend
    progress**, stored after the wall clamp; the geometry is eased through `shared/pose.js`:
    - `leanAmount(lean)`: quadratic ease-in-out of `t = min(1, |lean|)` (`t < 0.5 ? 2t² : 1 −
      2(1−t)²`), with the sign of `lean`; 0 for 0, NaN or a missing value.
    - `leanOffset(out, yaw, lean)`: `a = leanAmount(lean)` along the right vector of yaw,
      `(cos yaw, 0, −sin yaw)` from `detSinCos`: `out = (cos·LEAN_DIST·a, −LEAN_DROP·|a|,
      −sin·LEAN_DIST·a)`; three exact zeros for `lean === 0`. A full right lean at yaw 0 is
      `(+0.38, −0.04, 0)`; facing +X (yaw −π/2) it is `(0, −0.04, +0.38)`.
    - `leanRoll(lean) = −(LEAN_ROLL_DEG·π/180)·(t/2 + leanAmount(t)/2)` with `t = min(1, |lean|)`
      and lean's sign, radians, in the camera rig's convention (positive raises the right side): a
      right lean rolls negative. Half the linear blend and half the eased one: the eased offset
      barely moves on the first ticks (2% after one), so the roll, which the eye reads as the lean,
      starts at once (6% after one) and is as quick out as in. Visual only (the camera, the scope
      reticle, the third-person head and gun); no hit test reads it.
    - `getEyePos(out, state)` adds `leanOffset(state.yaw, state.lean)` (a state without them reads 0),
      so the shot and throw origin (5.3), the camera (7.6) and every hit test agree.

    **Blend** (`stepLean`, after `blendCrouch` at every exit of `stepMovement`: both mantle
    returns and the normal end). The gate is judged **after this tick's move**: `dir = onGround &&
    !sliding && !sprinting ? leanDir : 0`; both mantle returns pass 0. Toward `dir` (from the
    centre, or already on that side) `|lean|` grows by `dt / LEAN_IN_TIME`, snapping to 1 within
    1e-9; otherwise a non-zero lean shrinks by `dt / LEAN_OUT_TIME` and stops at exactly 0. It
    never crosses 0 within a tick: a side switch sits at 0 for one tick, then grows on the other
    side. So no lean grows while sprinting, sliding, mantling or airborne, and each of them
    returns the lean to the centre at the out rate (a jump keeps the key's intent: the lean grows
    again from the landing tick). In ticks: held from the centre the lean is first 1 on the 10th
    tick; released from 1 it is first exactly 0 on the 9th.

    **Wall clamp** (`clampLean`, run by `stepLean` after the blend on **every tick with `lean ≠
    0`**, on every path, not only while blending in: turning, crouching, standing or walking into
    a wall shortens the lean on that very tick). The head box at a progress `p` is a cube of half
    `LEAN_HEAD_HALF − 1e-9`, centred on `(x, y + eyeHeight(crouchT), z) + leanOffset(yaw, p)`,
    tested with `world.overlapBox` and the default mask `RAY.PLAYER`. With `c` the blended lean:
    if the box enclosing the unleaned head box and the one at `c` is clear, `c` stands (open
    ground costs one `overlapBox`); if the unleaned head box overlaps, the lean is 0; otherwise
    `LEAN_SWEEP_STEPS` (8) samples `p = c·k/8` are tested in order, and at the first blocked one
    `LEAN_SWEEP_BISECT` (6) halvings between it and the last clear progress keep the clear side.
    The stored lean is the largest progress **tested clear**, bit for bit the eye `getEyePos`
    computes, so the head box at the stored lean never overlaps a solid (the guarantee; nothing
    stronger is claimed). Samples are at most 0.095 m of path apart (the eased slope is at most
    2): only an obstacle thinner than that, grazed edge-on, can be stepped past, and even then the
    stored head box is clear. It never crosses 0 and never grows the lean.

    **Speed and stamina.** Rule 1's `LEAN_SPEED_MULT`. Leaning spends no stamina and `winded`
    never blocks it; while a lean key blocks sprint the pool sees no sprint spend, so after
    `STAMINA_DELAY` it refills at the rest or walk rate by speed. A running tactical sprint ends
    on the tick a lean bit appears (it needs `sprinting`). Bots never press lean.

    The lean lives in `stepMovement`, so the server's idle steps (buttons 0) relax it to 0 too.
    `killPlayerState` zeroes it; a spawn starts at 0.

Dead players are never passed to `stepMovement`. The server also calls `stepMovement` **alone**
(no `stepWeapons`, `prevButtons` and `lastSeq` untouched) for the idle steps of a stalled player
(6.3); it therefore MUST NOT depend on `stepWeapons` running in the same tick. The stamina pool
(rule 13) and the lean (rule 14) are part of `stepMovement`, so a coasted body rests and refills
the pool and relaxes the lean like a predicted one.

**Exact tick counts.** Every timer in `movement.js` and `weaponSim.js` is compared with a
tolerance of 1e-9, so a duration is exactly `ceil(seconds × 60)` ticks whatever float residue
has accumulated: a 0.75 s slide is 45 ticks, a 0.3 s holster 18, the 0.14 s knife strike delay 9.
The viewmodel, audio and HUD may key choreography to those counts.

### 5.3 `shared/sim/weaponSim.js`

```js
export function stepWeapons(state, cmd, dt, out) -> void
export function currentSpread(state) -> number      // radians; exactly what the next shot would use
export function canFire(state) -> boolean           // a trigger pull this tick would fire
export function reloadProgress(state) -> number     // 0..1
export function isMeleeSwinging(state) -> boolean   // meleeTimer > p.cooldown - p.swingTime, p = meleeParams(meleeKind)
```

`def = heldGunDef(state)`: the gun in the hands, or `null` while the knife is out. **Three weapon
slots:** 0 and 1 are the guns of `weapons` / `ammo` / `reserve` (which stay two long); `KNIFE_SLOT`
(2) is the knife, with no entry in those arrays. With the knife out, fire is the **slash**, the ADS
button the **stab** (rule 3), there is no ADS (rule 5), no reload and no shot (rules 6 and 7 do
nothing), `currentSpread` is 0, `canFire` and `reloadProgress` are `false` / 0, and the player moves
at `MELEE.speedMult` (`moveSpeed(null, …)`, 5.2). Every reader of the held weapon goes through
`heldWeaponId` / `heldGunDef` (`shared/playerState.js`; the knife's speed rule lives in `moveSpeed` only). "Press edge" of button B means
`(cmd.buttons & B) && !(state.prevButtons & B)`. "Hands busy" = `switchTimer > 0` or
`equipPhase !== NONE` or melee swing or `mantleTimer > 0` (5.2 rule 12). Timings below are the contract the viewmodel, audio and HUD
animate against; the order of evaluation inside one tick is the order of this list.
`stepWeapons` runs after `stepMovement` of the same tick and needs no world.

`canFire(state)` and `reloadProgress(state)` read the state **as stored**, i.e. before the timers
of the next tick are counted down: `canFire` is conservative (`fireCooldown <= 0`, `switchTimer
<= 0`, …) and can still be `false` on the tick before a shot becomes possible. Use them for UI
hints and bot decisions, never to predict the cadence of fire. `currentSpread(state)` is exactly
what the next shot would use (speed fraction from `sqrt(vx² + vz²)`).

1. **Timers**: `fireCooldown = max(fireCooldown - dt, -dt)`; `cycleTimer`, `burstTimer`,
   `meleeTimer`, `switchTimer` count down to 0; when `burstTimer` reaches 0,
   `burstShots = 0`. **Bloom is the spread of sustained fire:** it holds its value while the
   burst is alive (`burstTimer > 0`, i.e. for `def.recoil.resetTime` after the last shot) and
   only then decays, `bloom = max(0, bloom - def.bloomDecay·dt)`. (A decay between the shots of a
   burst would erase it before the next round on every weapon: the KR-7 adds 0.22° per shot and
   would lose 0.5° per fire interval.) So the crosshair opens over a burst up to `bloomMax`,
   stays open for `resetTime` after the trigger is released, then closes in a fraction of a
   second.
   `sprintOutTimer = sprinting ? def.sprintOutTime : max(0, sprintOutTimer - dt)` (0 for the knife,
   which, like the quick melee, attacks straight out of a sprint).
   `fireBuffer` counts down to 0 **except while `sprintOutTimer > 0` or
   `reloadPhase === RELOAD.SHELL_END`**, when it keeps its value (those two delays always end in
   the buffered shot; every other delay only gets the plain `FIRE_BUFFER` window).
   `out.cycleStart` on the tick `cycleTimer` crosses from above `def.cycleTime` to at or below it.
2. **Weapon switch**. Request = `cmd.slot !== state.slot`, `cmd.slot` one of 0, 1, `KNIFE_SLOT`
   (anything else is ignored), while `nextSlot < 0`,
   `equipPhase === NONE`, no melee swing. On request: abort any reload (`out.reloadCancel`),
   `nextSlot = cmd.slot`, `switchTimer = def.holsterTime` (`MELEE.holsterTime` from the knife),
   `out.switchStart`, `out.switchTo = cmd.slot`. A holster cannot be cancelled. When a holster ends
   (`nextSlot >= 0`, timer 0): `slot = nextSlot`, `nextSlot = -1`,
   `switchTimer = newDef.drawTime` (`MELEE.drawTime` for the knife), and `fireCooldown`,
   `cycleTimer`, `bloom`, `burstShots`, `adsProgress`, `fireBuffer` reset to 0. When a draw ends:
   `out.switchEnd`. The weapon is usable only while `switchTimer <= 0`. (After a spawn the primary
   is being drawn, whatever was held at death: `resetForSpawn` sets `slot = 0`.) While a holster is
   under way (`nextSlot >= 0`, from the tick of the request) `meleeBuffer = 0`: a switch forgets a
   remembered melee press (rule 3).
3. **Melee**. The attack kind comes from a press edge: MELEE (V) is `MELEE_KIND.QUICK` from any
   slot, even during a draw; with the knife out and up (`slot === KNIFE_SLOT`, `switchTimer <= 0`),
   FIRE is `SLASH` and, without a FIRE press, ADS is `STAB` (V wins over both, FIRE over ADS).
   It starts when `meleeTimer <= 0`, `equipPhase === NONE`, `nextSlot < 0`, `mantleTimer <= 0`:
   `meleeKind = kind`, `meleeTimer = meleeParams(kind).cooldown`, `out.meleeStart`, abort any
   reload (`out.reloadCancel`).
   **Press buffer** (`meleeBuffer`: 0 = none, else the kind + 1). A press that cannot start because
   the running attack is still cooling down is remembered when it comes on a tick **after** that
   attack's strike tick (`meleeTimer` was already at or below `p.cooldown - p.strikeDelay` before
   this tick's countdown) and the cooldown has not ended on this tick (`meleeTimer > 0` after it),
   with no holster under way (`nextSlot < 0`): `meleeBuffer = kind + 1`, the latest press replacing
   an earlier one. A press during the wind-up, on the strike tick itself or during a holster is
   dropped. Equipment presses are never buffered. On the tick `meleeTimer` reaches 0 the buffer is
   consumed, whatever happens: its attack starts exactly as a fresh press of that kind would there
   (the same kind rule, the slash or stab only with the knife up, and the same start conditions);
   if it cannot (a grenade in the hands, a mantle) it is dropped, not kept. So a stab pressed 0.2 s
   after a slash starts on the very tick the slash's cooldown ends, and a V pressed during a stab's
   cooldown is the next attack. Also cleared by a switch (rule 2), `killPlayerState` and
   `resetForSpawn`.
   **Hold-to-repeat slash**: with the knife up, no V, FIRE or ADS press and nothing buffered, a FIRE
   that is held (`cmd.buttons & FIRE`) is `SLASH` again, so the next slash starts on the very tick
   `meleeTimer` reaches 0 (one slash cooldown apart, 0.6 s, for as long as it is held; held through
   the knife's draw, the first comes on the tick the draw ends, like the trigger of an automatic).
   **On the tick the cooldown ends** the attack is, in this order: a press on that tick (the latest
   press), then the buffered press, then the held FIRE's slash. So an ADS press made during a held
   chain of slashes is the next attack, the stab, and the held FIRE takes over after it. V and the
   stab never repeat: holding MELEE or ADS does nothing more.
   `out.meleeStrike` on the tick `meleeTimer` crosses
   `p.cooldown - p.strikeDelay` (`p = meleeParams(meleeKind)`); `meleeKind` keeps its value after
   the attack, so the strike and the server know which one it was. While swinging
   (`isMeleeSwinging`, the first `p.swingTime` of the attack): no fire, ADS, reload, throw or
   switch. One `meleeTimer` serves every kind: no melee starts until the last one's cooldown ends.
   (A chain of held slashes, like a buffered attack, reloads the timer on the tick it reaches 0, so
   `PFLAG.MELEE` never drops between two: others tell them apart by their `melee` events and by
   `PFLAG.STAB`, 9.9.)
4. **Equipment**.
   - LETHAL press edge, `lethalCount > 0`, hands not busy: `equipPhase = COOK`,
     `equipKind = LETHAL`, `equipTimer = 0`, `cookTimer = 0`, `out.equipStart = EQUIP_KIND.LETHAL`,
     abort any reload. While `COOK`: `cookTimer += dt`; when LETHAL is released →
     `equipPhase = WINDUP`, `equipTimer = 0`. If `cookTimer >= fuse` while still held: throw
     immediately with `fuse = 0` and zero velocity from the eye (it detonates in the hand).
   - TACTICAL press edge, `tacticalCount > 0`, hands not busy: `equipPhase = WINDUP`,
     `equipKind = TACTICAL`, `equipTimer = 0`, `out.equipStart = EQUIP_KIND.TACTICAL`, abort any
     reload.
   - `WINDUP`: `equipTimer += dt` (a cooking frag keeps cooking). At `THROW_WINDUP`: `out.thrown`,
     `out.throwAction = { kind, origin, velocity = throwVelocity(yaw, pitch, eq, vx, vz), fuse }`
     where `fuse = eq.fuse - cookTimer` for the frag (≥ 0) and `eq.fuse` otherwise; the count
     drops by one; `equipPhase = RECOVER`, `equipTimer = 0`. **`origin` is
     `throwOrigin(eye, yaw)` (`eye = getEyePos(state)`, the leaned eye) clamped into the thrower's own hull**: `x` and `z` to within
     `MOVE.HULL_HALF − (PROJECTILE_RADIUS + 0.01)` = 0.28 m of the feet axis, `y` to at most
     0.07 m under the hull top. Unclamped, the hand point is up to 0.39 m from the axis, and a
     grenade thrown while leaning on a wall would start inside the wall and be swallowed; the
     shift is at most 0.11 m. (The viewmodel animates the hand; the grenade model simply appears
     at the launch point.)
   - `RECOVER`: at `THROW_RECOVER` → `equipPhase = NONE`, `equipKind = NONE`, `cookTimer = 0`.
5. **ADS**. Wanted when ADS is held, a gun is in the hands (never with the knife: its ADS button is
   the stab of rule 3), hands not busy, not sprinting, `reloadPhase === NONE`.
   `out.adsIn = wanted && !state.aiming`; `out.adsOut = !wanted && state.aiming`; then
   `state.aiming = wanted`. `adsProgress` moves toward 1 (wanted) or 0 at `1 / def.adsTime` per
   second. Because the events follow the stored `aiming` flag, every `adsIn` is followed by
   exactly one `adsOut`, however short or interrupted the aim was (`killPlayerState` and
   `resetForSpawn` clear `aiming` without an event: consumers reset on `LOCAL_DIED` /
   `LOCAL_SPAWNED`).
6. **Reload**. May start when `reloadPhase === NONE`, hands not busy, `cycleTimer <= 0`,
   `ammo < magSize`, `reserve > 0`, and one of: RELOAD press edge; the magazine is empty and FIRE
   is not held; the magazine is empty and FIRE has a press edge; the magazine is empty and
   `fireCooldown <= max(0, fireInterval − AUTO_RELOAD_WAIT)` (**auto-reload**: emptied with the
   trigger held, the reload starts by itself once `min(fireInterval, AUTO_RELOAD_WAIT)` (0.2 s) has
   passed since the last round, on the fire clock that `fireCooldown` keeps (rule 7): an automatic
   on the tick its next round would have fired, e.g. 5 ticks after the KR-7's last round in a held
   burst (4 when that round was fired from rest, where the clock starts a tick early); a slower gun
   12 ticks after a round fired on time, 11 after one fired from rest (the Warden 9 and the P9 8,
   whose intervals are shorter); a release during that wait starts it at once; an empty gun drawn
   with FIRE held reloads on its `switchEnd` tick). Held on through the reload, the trigger obeys rule 7: an automatic fires
   again on the `reloadEnd` tick, every other mode needs a fresh press. `out.dryFire` is set on a FIRE
   press edge with an empty magazine **only when the weapon is idle** (hands not busy and
   `reloadPhase === NONE` at that moment), whether or not a reload can start; a press with an
   empty magazine during `SHELL_START` / `SHELL_LOOP` does nothing at all (no click, no
   interrupt, no buffer). Start:
   `reloadEmpty = (ammo === 0)`, `reloadTimer = 0`, `reloadInserted = false`,
   `reloadPhase = MAG` or `SHELL_START`, `out.reloadStart`.
   - `MAG`: at `reloadAmmoAt` (`reloadEmptyAmmoAt` if `reloadEmpty`) move
     `min(magSize - ammo, reserve)` rounds, `reloadInserted = true`, `out.reloadInsert`. At
     `reloadTime` (`reloadEmptyTime`) → `NONE`, `out.reloadEnd`. A FIRE press edge **after** the
     insert ends the reload at once (`out.reloadEnd`). Before the insert, aborting loses nothing.
   - `SHELL_START` (lasts `reloadStartTime`) → `SHELL_LOOP`. Each loop lasts `shellTime`; at
     `shellAmmoAt` one shell moves (`out.reloadInsert`). After a loop: another loop if
     `ammo < magSize` and `reserve > 0`, else `SHELL_END`. A FIRE press edge during
     `SHELL_START` / `SHELL_LOOP` with `ammo > 0` jumps to `SHELL_END` (`out.reloadCancel`).
     `SHELL_END` lasts `reloadEndTime` (`reloadEndEmptyTime` if `reloadEmpty`) → `NONE`,
     `out.reloadEnd`.
   - Aborted by switch, melee, equipment: `reloadPhase = NONE`, `out.reloadCancel`.
7. **Fire**. The trigger is active when: FIRE is held (`auto` only), or FIRE has a press edge, or
   a press is buffered (`fireBuffer > 0`) — the last two for **every** fire mode, so a tap is
   never lost on an automatic weapon either. A press edge that cannot fire on this tick for any
   reason except an empty magazine sets `fireBuffer = FIRE_BUFFER` (0.1 s; rule 1 freezes the
   countdown during sprint-out and `SHELL_END`). Consequences that MUST hold: one FIRE tap while
   sprinting with any weapon produces exactly one shot `def.sprintOutTime` later (the buffer keeps
   the player out of sprint meanwhile, 5.2 rule 2); one press that interrupts a shell reload
   produces exactly one shot when `SHELL_END` finishes. A shot happens when the trigger is
   active and: hands not busy, `reloadPhase === NONE`, not sprinting, `sprintOutTimer <= 0`,
   `fireCooldown <= 0`, `cycleTimer <= 0`, `ammo > 0`. Then, in this order:
   `out.fired = true`; `out.shot = { weapon, weaponIndex, seq: cmd.seq, seed: shotSeed(state.id, cmd.seq), ox/oy/oz = getEyePos(state) (after this tick's movement; the leaned eye, 5.2 rule 14), yaw: cmd.yaw, pitch: cmd.pitch, spread: currentSpread(state), pellets: def.pellets, burstIndex: burstShots, subTick: min(dt, max(0, -fireCooldown)) }`
   (`subTick` = how long the weapon had already been ready when this tick fired it. Presenting a
   shot `dt − subTick` after its tick puts every round of a burst on the exact `fireInterval`
   grid; the first shot after a pause has `subTick = dt`, i.e. no delay at all. In whole ticks
   the gaps of a burst are uneven and the first one can be a tick short: a KR-7 fires on ticks
   0, 4, 9, 14, … Only the presentation time `tick·dt + dt − subTick` is even, which is why
   `ShotEvent.delay` exists and audio MUST apply it);
   `ammo -= 1`; `fireCooldown += def.fireInterval`; `bloom = min(bloomMax, bloom + bloomPerShot)`;
   `burstShots += 1`; `burstTimer = def.recoil.resetTime`; `fireBuffer = 0`; if
   `def.cycleTime > 0` and `ammo > 0`: `cycleTimer = def.cycleDelay + def.cycleTime`.
   A FIRE press edge with an empty magazine never buffers; it clicks per rule 6.

At most one shot and one throw per tick. Recoil is **not** in the sim: the client kicks its view
angles with `recoilKick` after each predicted shot and the next cmds carry the kicked angles.

### 5.4 `shared/sim/playerSim.js`

```js
export function stepPlayer(state, cmd, world, dt, out) -> void
// re-exports from shared/playerState.js:
export { PLAYER_STATE_FIELDS, createPlayerState, copyPlayerState, clonePlayerState, playerStatesEqual,
         resetForSpawn, killPlayerState, activeWeapon, activeWeaponId, heldWeaponId, heldGunDef,
         slotWeaponId, playerFlags, downPlayerState, risePlayerState, createInputCmd, copyInputCmd,
         createSimOut, resetSimOut };
export const DOWNED_BUTTONS; // BUTTON.FIRE | ADS | RELOAD: what a downed player's buttons keep (rule 2a)
// re-exports from shared/pose.js, for callers that already import the sim:
export { getEyePos, eyeHeight };
```

`stepPlayer` order (fixed): (1) `state.yaw / pitch = cmd.yaw / pitch`; if `!state.alive` skip to
5; (2a) **downed** (`state.downed`, RISE, 6.4): steps 2 and 3 run on a copy of the cmd whose buttons
are `(cmd.buttons & DOWNED_BUTTONS) | CROUCH` and whose `slot` is 1: a downed player kneels (the crouch
hull, eye and hit zones), cannot move, jump, sprint, slide, mantle or lean, cannot knife, throw or switch,
and turns, aims (ADS), fires and reloads its sidearm; step 5 still records the cmd's own buttons, so
nothing held through the down is a fresh press after the rise; (2) `stepMovement`; (3) `stepWeapons`; (4) `spawnProt` counts down, and is set to 0 at once
when `out.fired`, `out.meleeStart` or `out.thrown`; (5) `state.prevButtons = cmd.buttons`,
`state.lastSeq = cmd.seq`. The caller calls `resetSimOut(out)` first.

Not in `stepPlayer`: health regeneration and all damage (server writes `state.health`), spawning
(`resetForSpawn`), death (`killPlayerState`), and RISE's drop and rise (`downPlayerState(s, health)`:
every running action stops as at a death, the crouch is set, the sidearm comes up with its own `drawTime` and
its magazine as it was (one already up stays up), `health` = the down health; `risePlayerState(s, health,
protection)`: `downed` false, the primary drawn in slot 0, `spawnProt = protection`). Only the server calls them. Phase gating: while the match phase is not
`PHASE.LIVE`, **both** server and client set `cmd.buttons = 0` before stepping (look stays free).

### 5.5 `shared/sim/hitboxes.js`

```js
export function rayVsPlayer(ox, oy, oz, dx, dy, dz, maxDist, px, py, pz, crouchT, out: PlayerHit, yaw = 0, lean = 0, hx = 0, hy = 0, hz = 0) -> boolean   // .length 12
export function rayNearPlayer(ox, oy, oz, dx, dy, dz, maxDist, px, py, pz, radius = 1.0) -> boolean
export function createPlayerHit() -> PlayerHit
```

Body model (`HITBOX` in `shared/constants.js`, heights interpolated by `crouchT` with
`hitboxLayout` from `shared/pose.js`), all centred on the vertical axis through the feet, **not
rotated by yaw**: legs = cylinder radius 0.24 from 0 to `legsTop` → `ZONE.LIMB`; torso = cylinder
radius 0.30 from `legsTop` to `torsoTop` → `ZONE.TORSO`; head = sphere radius 0.16 at `headY` →
`ZONE.HEAD`. The nearest entry point wins, except that a head entry within 0.05 m behind a torso
entry counts as the head. `rayNearPlayer` is a conservative broad phase (false = certain miss).

**A leaned body** (`lean ≠ 0`, 5.2 rule 14; `yaw` is the target's facing, only read with a
lean). With `(hx, hy, hz) = leanOffset(yaw, lean)` and `mid = (legsTop + torsoTop) / 2`: the
head sphere's centre is `(hx, headY + hy, hz)` in player space (it moves by the whole eye offset,
so a leaned head is hit where it is drawn and where its eye is); the torso splits at `mid` into a
lower part `[legsTop, mid]` on the axis and an upper part `[mid, torsoTop]` on the axis moved by
`(hx/2, hz/2)`, both `ZONE.TORSO`; the legs (and the pelvis) stay. The head priority is
unchanged. **Lean 0 is the old body**, on the old code path (one torso cylinder). The leaned head
is at most 0.54 m from the axis, so `rayNearPlayer`'s default radius (1.0) stays a sound broad
phase. `zoneCenter(out, x, y, z, crouchT, zone, yaw = 0, lean = 0)` (`shared/pose.js`) follows
the same body: `HEAD` adds `(hx, hy, hz)`, `TORSO` adds `(hx/2, 0, hz/2)` (its chest point lies
above `mid`), `LIMB` adds nothing.

**A posed head** (hitbox-pose, `shared/sim/posture.js`; `hx, hy, hz` = `postureOffset(ahead, right, up, yaw)` of the
body's posture). A crouch-walk carries the head ahead of the axis and over the crouched head height (17 to 30 cm
ahead, 8 to 11 cm up, sideways when strafing: the walk's own lean), a slide sits it 32 cm behind and 18 cm under:
the head sphere's centre moves by the whole offset (on top of a lean's), `zoneCenter(…, yaw, lean, hx, hy, hz)`
`HEAD` adds it, the legs and torso stay on the axis. The posture is one state per body (`createPosture`,
`stepPosture(p, tick, flags, qx, qz, qyaw, seed)`), stepped only on snapshot ticks from exactly what a snapshot row
carries (the PFLAG bits, the position in whole cm, the facing in mrad; the velocity the difference from the last
step): the server on the rows it sends (`Match.step`, `stepPostures`, every snapshot tick whoever listens), a client
on the rows it receives (`interp.js` push), so both reach the same numbers (the WebSocket delivers every row in
order); a client that starts watching mid-life seeds it from its first two rows. The offset moves toward its
target at `POSTURE_RATE_IN` 0.6 / `POSTURE_RATE_OUT` 0.3 m/s; into a slide's at 2 m/s; out of it (after holding the first
step, as the drawn body leaves the slide a snapshot later) at 5 m/s to the crouch a slide comes up into
(`POSTURE_SETTLE`, 22 cm ahead and 9 cm up, for `POSTURE_SLIDE_HOLD` 8 steps), then `POSTURE_RATE_AFTER` 0.5 m/s. Plain arithmetic, `Math.sqrt` and `detSinCos` only. The offset is at most 0.37 m,
so `rayNearPlayer`'s default radius stays sound. The legs and torso zones do not follow a posture: a shot from in
front (or diagonally) at a slider's head, sat back behind the axis, still meets the upright torso cylinder first and
scores TORSO (decided: no balance change to the torso), from the side or behind it scores HEAD. Recruit and regular
bots aim at and look for the head at today's point (no posture offset, `server/bots/fight.js`, `botApi.js`
`posedEye`): a newcomer facing them sees no change; veterans use the posed point. The knife (`meleeTarget`, `shared/ballistics.js`, 5.7 and 6.4) aims at the unleaned body axis: at its reach (2 m or
less) a lean round a corner is rare, and the stab and slash keep their simple axis rule.

### 5.6 `shared/maps/` — builder and registry

**Map file contract.** `shared/maps/<id>.js` exports `build()` which constructs a `MapBuilder`
with the catalogue id / name, authors the map and returns `b.finish()`. Nothing else is required;
the registry finds the file by id. `build()` MUST be deterministic and side-effect free.

**Registry** (`shared/maps/index.js`): known ids are `drydock`, `sandhaven`, `railyard`, `cordon`,
`bluestone`, `foundry`, `testrange` (dev-only), in that lobby order. Files are loaded lazily inside `try/catch`, so a missing or broken map file just
leaves that map unavailable. Under Vite the
loader is an `import.meta.glob` over the literal file names, one per catalogue id (one lazy chunk per map file
that exists, no request and no 404 for one that does not); the list must name every catalogue id.
The build keeps each map file in that chunk of its own (`vite.config.js`, `isMapFile`: every
`shared/maps/<id>.js` but the machinery, `builder`, `index`, `plan`, `reach`, `shapes`,
`validate`), never in the boot `shared` chunk: until 2026-11-30 the four map files shipped in the
first load (33 KB gzip). `tests/build-size` checks every map is a chunk of its own, in the total and
not in the first load. Under Node and esbuild it is a
variable dynamic import. `loadMap(id)` may be called at any time, also while `initMaps()` is
still running: concurrent callers share one import. A map file added while a Vite dev server is
running is picked up on the next page load (restart the dev server if it is not).

```js
export const MAP_IDS
export async function initMaps({ build = false } = {}) -> MapMeta[]   // import all; build:true also builds + validates (server boot)
export function listMaps({ includeDev = false } = {}) -> MapMeta[]
export function selectableMaps() -> MapMeta[]      // the lobby picker: available non-dev maps, or the dev maps if there are none
export function availableMapIds() -> string[]      // every map a room may run (dev maps included): what the server validates mapId against
export function defaultMapId() -> string
export function isMapId(id), isMapAvailable(id), getMapMeta(id), getMapError(id)
export async function loadMap(id) -> MapDef        // import if needed, build once, cache
export function getMap(id) -> MapDef               // sync; only after initMaps()/loadMap()
export function registerMap(meta, build)           // tests / dev tools
```

**MapBuilder** (`shared/maps/builder.js`). 2D points are `[x, z]`, 3D points `[x, y, z]`; **yaw
arguments are degrees** (0 faces -Z / north, +90 faces -X / west, 180 +Z, -90 +X). Tints are a
palette index 0..15 or a `0xRRGGBB` colour (13.4).

| Method | Purpose |
|---|---|
| `new MapBuilder({id, name, blurb})` | |
| `stretch({x: [[a, gap], ...], z: [...]})` | Optional, before `bounds()`: opens the map up along seam lines. Every coordinate beyond `+a` moves `+gap` (beyond `-a`, `-gap`), applied after `mirror()` to final positions, so a mirrored map stays fair. Boxes across a seam stretch (ground, long walls, roofs, slabs); props, lights, spawns, decals, cables, rounds and openings move whole. Throws when a seam would cross a flight of stairs, a ramp, a door or a window. `stretchCoord(seams, v)` / `unstretchCoord(seams, w)` map one coordinate between the authored plan and the built map; `world(fn)` runs `fn` with coordinates taken as already stretched (for what must fill a seam's new space). |
| `bounds(min3, max3)` | The sealed playable volume. Call first (after `stretch()`, if any). |
| `ground(surface, {y = 0, tint})` | Ground slab under the whole map (top at `y`, 1 m below the bounds, 2 m beyond them). |
| `seal()` | Invisible barriers just outside all four sides and above the bounds. |
| `perimeter({height = 5, thickness = 0.6, surface, tint, sides = 'nsew', y = 0})` | Visible boundary walls with inner faces on the bounds, plus `seal()`. |
| `box(min3, max3, surface, {tint, flags, kind = 'block', pen})` → index | One solid. |
| `floor(min2, max2, y, surface, {thickness = 0.3, tint, hole})` | Slab with its **top** at `y`. |
| `roof(min2, max2, y, surface, {thickness = 0.25, tint, hole})` | Slab with its **bottom** at `y`. |
| `wall(from2, to2, {y = 0, height = 3, thickness = 0.2, surface, tint, pen, openings, topClip})` | Axis-aligned wall centred on the line. Opening: `{at, width, sill = 0, head, kind, frame, clip}`; `at` = distance from `from` to the opening centre; default head 2.1 (door) or `sill + 1.1` (window); `clip: true` fills the hole with a player clip (shot through, never climbed through). `topClip` = height of a player clip over the whole top (nobody walks along it). Records an `Opening`. |
| `room(min2, max2, {y, height, thickness, wall, wallTint, sides, floor, floorTint, floorThickness = 0.08, ceiling, ceilingTint, ceilingThickness = 0.2, floorHole, ceilingHole, openings: {n, s, w, e}})` → `{floorY, topY}` | Four walls whose outer faces are the rectangle; n = -Z edge, s = +Z, w = -X, e = +X; `at` measured from the west end (n / s) or north end (w / e). |
| `building(min2, max2, {y, storeys = 2, storeyHeight = 3.2, thickness = 0.25, wall, wallTint, floor = 'concrete', floorTint, floorLift = 0.08, slab, slabTint, slabThickness = 0.25, roof, roofTint, parapet = 0.9, stairHole, roofHole, openings: [perStorey]})` → `{floors: number[], roofY}` | Stacked rooms sharing slabs. Storey `i` is walked on at `y + i·storeyHeight` (storey 0 at `y + floorLift`). |
| `stairs({at3, dir, rise, run, width = 1.2, steps, surface, tint, fill = true})` → `{topY, top: [x, z]}` | `at` = centre of the bottom edge; `dir` ∈ `'+x' '-x' '+z' '-z'` = direction of travel going up. Steps ≤ 0.2 m by default. |
| `ramp({...same})` | Hidden fine steps (≤ 0.12 m) for collision + a `RampVisual` wedge for rendering. |
| `barrier(min3, max3)` | Invisible, blocks players and grenades (not bullets or sight). |
| `clip(min3, max3)` | Player clip: invisible, only the movement of players and bots collides with it (`SOLID.CLIP`; kind `barrier`). |
| `trim(min3, max3, surface, {tint, sight})` | Visible detail nothing collides with. `sight: true` for one a player cannot see through (a canopy, a screen, a load): `finish()` adds a sight blocker of the same box. |
| `cylinder(a3, b3, radius, surface, {tint, segs = 8, caps, omit = 0})` | Visual cylinder from `a` to `b`. Not collision: stored on `MapDef.rounds` and meshed by the client. `segs` is the quad count around the visible arc (4..24). `omit` radians, centred on world down, are left open (0 = a full tube). `caps` defaults on for a full tube and off when a wedge is omitted. |
| `prop(type, x, y, z, yawDeg = 0, {variant, text, light})` → index | Catalogue prop. Colliding props rotate in 90° steps only. Default variant is a deterministic pick by position. Props with a `light` add a `LightDef` unless `light: false`. |
| `decal(kind, pos3, {normal = [0,1,0], size = [1,1], rot, color, text, opacity})` | Static decal (`DECAL_KINDS`). `rot` in **degrees** (stored in radians). In-plane basis, pinned by the `Decal` typedef: `v` (up of lettering) = +Y on walls, −Z (north) on floors and ceilings; `u` (width) = `cross(v, normal)`; `rot` turns counter-clockwise seen from the side the normal points to; `arrow` points along +u. |
| `light(pos3, {kind, color, intensity, range, dir, angle, flicker, fixture})` | Static fill light (≤ `MAP_MAX_LIGHTS` = 16 per map). |
| `cable(a3, b3, {sag = 0.5, thickness = 0.03})` | Hanging wire. |
| `water(y, min2, max2)` | Water plane (visual). |
| `spawn(team, x, y, z, yawDeg = 0, {ffa})` | `team` ∈ `'alpha' 'bravo' 'ffa'`. |
| `zone(id, name, min2, max2)` | Callout area. Zones SHOULD partition the map without overlap. |
| `lighting(partialPreset)` | Merged over `DEFAULT_LIGHTING`. |
| `minimap(minX, minZ, maxX, maxZ)` | Defaults to the bounds. |
| `cinematic([{pos, look}, ...])` | Menu / loading camera path (auto-generated if omitted). |
| `mirror(mode, fn(b, mirrored), {cx = 0, cz = 0, swapTeams = true})` | Runs `fn` twice, the second time reflected: `'point'` (180° rotation, exact for every prop — prefer it), `'x'`, `'z'`. alpha / bravo spawns swap in the mirrored pass. |
| `finish({minTeamSpawns, minFfaSpawns, sealed})` → `MapDef` | Expands prop collision (a prop's clip box is cut along the authored solids that reach into it, each piece ending under the ones over it and dropped when none fits: never a pillar in the room above, nor a thin clip under open sky beside a canopy), validates, throws an `Error` listing every problem. |

Also exported from `builder.js`: `validateMap(mapDef, opts) -> string[]`, `computeMapHash(mapDef)`,
`DEFAULT_LIGHTING`. (The implementation is split over `shapes.js` and `validate.js`; always import
from `builder.js`.)

`finish()` appends one solid per prop collision box after the authored ones
(`kind: 'prop'`, `flags: PROP | NO_RENDER | (BULLET_PASS if the prop is bulletPass or the box is a
clip) | (NO_DECAL unless the box has decals: true) | (CLIP if the box is a clip)`, `pen` = the box's
fixed cost, `prop` = instance index).
`SOLID.NO_DECAL` is also set on hidden ramp steps and barriers: it marks every solid whose faces
are not what the player sees (9.10). `validateMap` checks: ids, bounds, every
solid, prop ids / variants / yaw, sight blockers, decal kinds and normals, light count, zones, spawn counts
(≥ 8 per team, ≥ 16 FFA), every spawn inside the bounds, clear of solids and standing on
something, and **sealing**: every face of the bounds box (sampled every 0.5 m) must lie inside a
player-blocking solid.

**Sight blockers.** `finish()` also fills `MapDef.sightBlockers` (5.1): first one per trim marked
`sight` (its own box, `solid` = the trim's index), then one per `PropDef.sight` box of every placed
prop, turned with it (`prop` = instance index; `propSightBoxes(def, x, y, z, yaw)` in
`shared/props.js`). They are made from the same placements the client draws, so the two cannot
drift; they are never solids and not in `computeMapHash`. `validateMap` checks each is well formed
and on what draws it: exactly its trim's box, or within its prop's size of the prop's origin. And the other way: every placed prop whose `PropDef.sight` is not empty carries exactly one blocker per sight box ("prop N (type): have of need sight blockers" otherwise), so a map that lost its blockers cannot pass.
`tests/environment-sight` checks each prop's sight boxes against the drawn model, every shape.

Authoring rules for map owners:

- Call `bounds` → `ground` → `perimeter` or `seal` first. Put `bounds.min.y` inside the ground slab
  (e.g. -0.5) and `bounds.max.y` above the highest reachable point + 3 m.
- Never leave two **visible** faces coplanar and overlapping (z-fighting): raise overlays by 0.02 m.
- A spawn's `y` is the height of the surface it stands on.
- A spawn faces somewhere to go, never a wall at arm's length: from its eye (1.62 m up) the mean
  free distance over the central ±15° of its yaw is at least 5 m (`tests/map-spawn-facing`, polish 2: every
  map of the catalogue, so the public rotation, a private room's picker and the Training range, and a new
  map the day it lands). The yaw is the server's to send (`spawn`, 4.5); a position never moves for it.
- Nor does a spawn face a spawn a possible enemy may take: none within 10° of its yaw, 30 m and a clear
  eye-to-eye sight line (`tests/map-spawn-facing`, every map players meet on, so all but the dev map).
  Possible enemies: the other team's spawns and every FFA spawn (a team falls back to those, 6.1); for
  an FFA spawn, every other spawn. Copies of one spot are one spawn.
- Every interior needs at least one `light()`; stay within 16 lights.
- Target ≤ 1900 solids (including prop solids) and ≤ 450 prop instances per map. (The prop collision describes what is drawn, 13.5, and a prop with open spaces costs a few more solids than a solid block: Sandhaven, the largest map, holds 1847.)
- Every doorway, alley and gap a player is meant to pass is at least **1.0 m** wide (the hull is
  0.7 m; the reachability grid guarantees detection from 0.95 m).
- Map tests live in `tests/map-<id>-*.test.js` and MUST assert `validateMap(def)` is empty **and**
  `spawnReachability(def).ok` (below).
- **No engine-dependent maths in a map file** (determinism rule, top of this section): never
  `Math.sin` / `cos` / `tan` / `atan2` / `hypot` / `exp` / `pow` / `log`, `**`, `Math.random`
  or a clock. The browser and the server each build the map from this file, and a coordinate
  that differs in its last bit gives them different collision worlds (or, at a rounding
  boundary, different `mapHash` values and a client that refuses to play). Positions on a
  circle or along an angle use `detSinCos` from `shared/math.js`; `Math.sqrt`, `Math.PI` and
  plain arithmetic are fine. `tests/shared-determinism.test.js` scans every map file for this.

**Reachability** (`shared/maps/reach.js`, works straight from the solids, independent of
`shared/sim`): `spawnReachability(mapDef, opts?) -> { ok, nodes, spawns, unplaced: string[],
unreachable: Array<[from, to]> }` proves that every spawn can walk, step, jump (≤ 1.0 m) or drop
(≤ 6 m) to every other spawn and back; labels look like `alpha[3]`. `buildReachGrid(mapDef, opts?)`
exposes the underlying grid (`nodeAt`, `canMove`, `flood`, `nodePos`) for the bots owner to reuse
or to compare its nav grid against. What the grid models, precisely: columns of 0.25 m; a node
is a height where the **crouched** hull fits (so a node may require crouching); moves go to the
four neighbouring columns, up by at most 1.0 m (step or jump) or down by at most 6 m, and a
drop needs the whole shaft above the landing to be empty (it never passes through a roof or a
floor slab to a node underneath); jumps across gaps are not modelled. Its hull is 5 mm narrower
than `MOVE.HULL_HALF` (float-proof detection of 0.95 m gaps), so a node centre can lie up to
5 mm closer to a wall than the sim lets a player stand: consumers treat a node as reached within
a few centimetres, never by exact position.

**Plan view** (`shared/maps/plan.js`): `mapPlanSvg(mapDef, { y = 0, height = 3, scale = 14, grid
= 5, labels = true, title }) -> string` draws one storey as a standalone SVG (north up): floors
by tint, obstacles coloured by height above the storey floor (low ≤ 0.6 m, half cover ≤ 1.3 m,
full cover), steps and ramps, props with ids, bullet-pass solids, barriers, overhead slabs,
doors and windows, zones, lights, spawns with facing. It is the map author's view of lanes, cover
spacing and sight lines before any 3D exists (recipe P in section 12).

### 5.7 Other shared modules (fully implemented)

| Module | Exports |
|---|---|
| `shared/constants.js` | every constant and enum (digest in 13.1) + `medalIds(bits)` |
| `shared/medals.js` | `createKillFacts()`, `decideMedals(facts) -> MEDAL bits`, `multiKillBit(chain)`, `streakStep(n) -> STREAKS entry \| null`, `MEDAL_DESC`, `medalInfo(id)`, `medalTier(id)`, `medalVoiced(id)`, `medalXp(id)`, `bestMedal(ids, streak)`, `killMedals(bits, streak) -> {ids, best, tier, voice, unkneeled, streak}` (one kill's stamp, stinger and word; `streak` is the life streak it counted), `bestOf(ids)`, `streakLine(n) -> '5 KILLS WITHOUT DYING'` (what a life streak counts, in words), `MEDAL_GROUPS` (`in-a-row`, `without-dying`: the two streaks the game counts), `medalGroup(id) -> group id \| ''`, `reelPlan(medals)` (each entry carries its `group` and, for the two streaks, its `desc`), `REEL_SPAN`, `REEL_STEP` (6.4 Medals; never in the simulation, never in the first load) |
| `shared/events.js` | `EV`, `EVENT_NAMES`, `isEventName(name)`, `createEventBus({ onError? })` (section 8) |
| `shared/simEvents.js` | `createSimEventEmitter(emit) -> { emitStep(out, prev, state, world), shotEvent }`, `createShotEvent()`, `createPelletTrace()`, `fillLocalShot(ev, shot, state, world)`, `fillRemoteShot(ev, fireEvent, world, ads, delay)`, `MAX_PELLETS` — THE translation of a `SimOut` into the events of 8.4 and of a server `fire` into a `ShotEvent`; `game` and the viewer's `mockGame` MUST use it |
| `shared/simStatus.js` | `simStatus()` (see the top of this section) |
| `shared/simProbe.js` | `simProbe(mapDef, { ticks = 3000, seed }?) -> { hash, ticks, shots, throws, map }` — the cross-engine determinism probe (top of this section) |
| `shared/cmdQueue.js` | `createCmdQueue()`, `pushCmds(q, cmds) -> accepted \| -1`, `planTick(q) -> n \| TICK_WAIT \| TICK_IDLE`, `shiftCmd(q)`, `flushCmdQueue(q)`, `TICK_WAIT`, `TICK_IDLE`, `CMD_CREDIT_START` — THE server input-queue policy of 4.5 and 6.3 step 3 (sequence rule, catch-up, step credit, starve grace), unit-tested; `server/match.js` MUST use it for every human player |
| `shared/build.js` | `BUILD_ID`, `RULES_HASH` (4.1) |
| `shared/clientBuild.js` | `entryAssetName(src)`, `entryOfHtml(html)`, `updateAvailable(serverBuild, ownBuild)` (4.5 `welcome.client`) |
| `shared/progression.js` | `LEVEL_MAX` (100), `xpToNext(level)` (= 10·round((800 + 120(L−1) + 3(L−1)²) / 10), 0 at 100), `totalXpFor(level)`, `levelInfo(xp) -> { level, into, need }`, `LOADOUT_SLOT_LEVELS` ([1, 5, 15], the level each slot opens at; the validator and the service derive from it), `loadoutSlotsFor(level)` (1, +1 at 5, +1 at 15), `unlocksBetween(fromLevel, toLevel)` (ids with from < level <= to, by level, ties in table order), `UNLOCKS` (`{ id, kind: camo|card|title|badge|slot, level, name, tint?, pattern?, palette? }`: a camo names a `pattern` of `CAMO_PATTERN_KINDS` (`woodland`, `digital`, `tiger`, `splinter`, `metal`, the premium solid of the level 50+ camos) and a `palette` of 2–4 sRGB colours, `tint` = `camoMean(pattern, palette)`; stock's three are null), `UNLOCK_BY_ID`, `CAMO_PATTERNS` (kind -> `{ cover }`: the share of a gun each of 4 palette slots covers, a short palette's last colour taking the rest), `camoMean(pattern, palette)` (the cover-weighted mean in linear light, as sRGB 0xRRGGBB: what a camo averages to at range), `camoSpec(id)` (the camo Unlock when it draws a pattern; null for stock, unknown ids and other kinds), `CAMO_WARMUP` (one camo id per pattern kind: the camos `weaponModels.buildCamoWarmup` compiles, one program per pattern kind × mesh kind), `CAMO_COVER_SHADER` (the hash of the pattern source the cover was measured on), `CAMO_TINTS` (camo id -> its mean 0xRRGGBB, or null for stock), `CAMO_MAX_VALUE` (0.75: no painted palette colour is brighter) and `CAMO_METAL_MAX` (0.95, for `metal` palettes, which are reflectance) — the progression tables (6.7); `UNLOCKS` is part of `RULES_HASH` |
| `shared/maps/reach.js`, `shared/maps/plan.js` | `spawnReachability`, `buildReachGrid`, `mapPlanSvg` (5.6) |
| `shared/ui/tokens.css`, `shared/ui/layers.css` | design tokens and the page skeleton (10.2, 10.3) |
| `shared/math.js` | `clamp clamp01 lerp invLerp remap smoothstep damp approach sign roundTo detSinCos detSin detCos detTan wrapAngle angleDiff lerpAngle dampAngle deg dirFromAngles rightFromYaw forwardFromYaw yawFromDir pitchFromDir v3 v3set v3copy v3add v3sub v3scale v3addScaled v3dot v3cross v3lenSq v3len v3distSq v3dist v3normalize v3lerp dist3 distPointSegment mulberry32 hash32 hash2 hash3 hashToUnit hashString randRange randInt randPick` and `PI TAU DEG2RAD RAD2DEG EPS` |
| `shared/ballistics.js` | `shotSeed(playerId, seq)`, `computeSpread(def, adsProgress, speedFrac, onGround, crouched, bloom)`, `spreadDirection(out, yaw, pitch, spread, seed, pellet)`, `damageAtDistance(def, dist)`, `zoneMultiplier(def, zone)`, `computeDamage(def, dist, zone, penMul)`, `meleeAxisPoint(out, ex, ey, ez, dx, dy, dz, x, z, bottom, top)`, `meleeTarget(out, world, kind, ex, ey, ez, dx, dy, dz, xs, ys, zs, crouchTs, count)`, `isBackstab(ax, az, vx, vz, victimYaw)`, `meleeDamage(kind, ax, az, vx, vz, victimYaw)` (6.4), `penetrationCost(surface, pathLength, solidPen)`, `penetrationDamageMul(powerLeft, penPower)`, `recoilKick(out, def, burstIndex, seed, adsProgress, crouched)`, `verticalFov(hFovDeg)`, `zoomedFov(vFovDeg, zoom)`, `adsFov(vFovDeg, def, adsProgress, zoom = def.adsZoom)` (`zoom`: the lens step chosen on the client, 9.3 `getScopeZoom`), `nextZoomStep(def, zoom, dir)` (the step nearest `zoom`, a tie to the lower, moved by `sign(dir)` and held at the ends; `def.adsZoom` without steps), `zoomSensitivityScale(vFovDeg, currentFovDeg)`, `throwVelocity(out, yaw, pitch, eq, pvx, pvz)`, `throwOrigin(out, ex, ey, ez, yaw)`, `explosionDamage(eq, dist, exposure)`, `flashEffect(out, eq, dist, facing, lineOfSight)`, `smokeRadiusAt(eq, age)`, `smokeAge(smoke, serverTimeMs)`, `smokeRadiusNow(smoke, serverTimeMs)`, `segmentBlockedBySmoke(ax, ay, az, bx, by, bz, smokes, serverTimeMs)`, `moveSpeed(def, sprinting, crouched, adsProgress)`, `fallDamage(height)`, `isHardLanding(speed)` (5.2 rule 7) |
| `shared/pose.js` | `eyeHeight(crouchT)`, `hullHeight(crouched)`, `getEyePos(out, state)` (the leaned eye), `hitboxLayout(out, crouchT)`, `chestHeight(crouchT)`, `headHeight(crouchT)`, `zoneCenter(out, x, y, z, crouchT, zone, yaw = 0, lean = 0, hx = 0, hy = 0, hz = 0)`, `leanAmount(lean)`, `leanOffset(out, yaw, lean)`, `leanRoll(lean)` (5.2 rule 14, 5.5) |
| `shared/weapons.js` | `WEAPON_LIST WEAPON_IDS WEAPONS WEAPON_ANCHORS PRIMARY_IDS SECONDARY_IDS getWeapon getWeaponByIndex weaponIndex EQUIPMENT_LIST EQUIPMENT_IDS EQUIPMENT LETHAL_ID TACTICAL_IDS getEquipment getEquipmentByIndex equipmentIndex MELEE meleeParams meleeBaseParams setMeleeOverride KNIFE_WIRE_INDEX heldWeaponWireIndex heldWeaponFromWire CAUSE_IDS causeIndex causeName` |
| `shared/loadouts.js` | `LOADOUT_PRESETS DEFAULT_LOADOUT validateLoadout sanitizeLoadout loadoutsEqual matchPreset getPreset loadoutLabel botLoadout` |
| `shared/materials.js` | `SURFACE_LIST SURFACE_IDS SURFACES FOOTSTEP_CLASSES IMPACT_CLASSES getSurface getSurfaceByIndex surfaceIndex isSurfaceId resolveTint DEFAULT_SURFACE_ID` |
| `shared/props.js` | `PROP_LIST PROP_IDS PROPS PROP_CATEGORIES getProp isPropId rotateQuarter propWorldBoxes yawToQuarter` |
| `shared/playerState.js` | see section 3 intro + `equipmentForKind(state, kind)` |
| `shared/crosshair.js` | `CROSSHAIR_STYLES CROSSHAIR_COLORS CROSSHAIR_FIELDS CROSSHAIR_KEYS crosshairStepValue cleanCrosshairValue readCrosshair crosshairColorHex encodeCrosshair decodeCrosshair crosshairFigure crosshairVars crosshairGap crosshairRingRadius crosshairMarkPath` (9.1, 9.13) |
| `shared/hudSize.js` | `HUD_SIZES` (`['small', 'medium', 'large']`), `HUD_SIZE_DEFAULT` (`'medium'`), `HUD_SIZE_SCALE` (0.85 / 1 / 1.2, the HUD's `--hud-size`), `hudSizeScale(size)` (anything unknown is 1), `hudScaleFor(w, h)` (the canvas scale of 9.13, re-exported by `ui/hud`), `NAME_TAG_PX` (34) and `nameTagAngle(viewH, fovDeg, scale)` (the radians that make a name tag `NAME_TAG_PX × scale` CSS px tall through that FOV, 9.9): the `hudSize` setting (9.1), the HUD's scale (9.13) and the name tags' (9.9) |
| `shared/scope.js` | `SCOPE_SURROUND`; `SCOPE_LENS` (0.455: lens radius / canvas height); `SCOPE_IN_FROM` (0.7: the lens is up over the last 30% of the aim, before the rifle's dark eyepiece swells to fill the screen); `scopeOverlayAmount(def, adsProgress)` (`smoothstep(0.7, 1, adsProgress)` on `scopeOverlay` guns, else 0); `scopeZoomActive(def, adsProgress)` (`def.zoomSteps` not empty and `adsProgress > 0.7`) (9.3, 9.13) |
| `shared/aimFeel.js` | `AIM_FEELS` (`['classic', 'steady']`), `AIM_FEEL_DEFAULT` (`'steady'`), `AIM_FEEL_LABELS`, `aimFeel(id)` (anything but `'classic'` is Steady, the default), `aimFeelLabel(id)`, `scopeOverlayFor(def, adsProgress, feel)`, `scopeAlpha(overlay, feel)`, `scopeBlink(overlay, feel)`, `scopeZoomActiveFor(def, adsProgress, feel)`, `lensStepsFor(def, feel)`, `AIM_FEEL_PROFILES` (7.6 Aim feel). Client view only: no server, sim or wire file imports it (tests/netplay-aimfeel) |
| `shared/riseBeat.js` | `RISE_BEAT_MS` (700): the length of RISE's rise beat (firstmin-2, 9.13 Rise), the one figure the HUD's RISEN stamp, fx's flash, the camera's lift and FOV punch and audio's duck derive from; `RISE_LIFT` (0.7): where in it RISEN starts lifting away, where the medal stamp's UNKNEELED lands (streaks). Client presentation only: not in BUILD_ID's rules, no server, sim or wire file imports it |
| `shared/gunFeel.js` | `GUN_FEELS` (`['heavy']`: the only feel, polish 5), `GUN_FEEL_DEFAULT` (`'heavy'`), `isHeavy(id)` (only `'heavy'` is Heavy; anything else is the old Current branch, which the setting no longer reaches), `HEAVY_TRACER_PELLETS` (3), `HEAVY_STIFF` (7.6 Gun feel). Client only: no server, sim, wire or camera file imports it (tests/netplay-gunfeel) |

Engine-dependent by design (never on the simulation path): `damp`, `dampAngle`, `yawFromDir`,
`pitchFromDir` in `math.js`; `verticalFov`, `zoomedFov`, `zoomSensitivityScale` in
`ballistics.js`. Everything else in those two files is bit-identical on every engine.

**The one way to turn a shot into pellets** (client prediction, client re-trace, server truth):

```js
const seed = shot.seed;                               // = shotSeed(playerId, seq)
for (let i = 0; i < shot.pellets; i++) {
  spreadDirection(dir, shot.yaw, shot.pitch, shot.spread, seed, i);
  world.traceBullet(shot.ox, shot.oy, shot.oz, dir.x, dir.y, dir.z, def.maxRange, def.penPower, trace);
  // server: test players with rayVsPlayer up to trace.endT; damage uses traceDamageMul(trace, tHit)
}
```

(`fillLocalShot` in `shared/simEvents.js` is exactly this loop for the client.)

**The one smoke-vision test.** `segmentBlockedBySmoke(ax, ay, az, bx, by, bz, smokes,
serverTimeMs)`: a cloud is a sphere of its current radius (`smokeRadiusNow`) around the
`SmokeState` position; a sight line is blocked when it passes within `SMOKE_BLOCK_FRACTION` (0.85)
of that radius of the centre. The server (`BotMatchApi.smokeBlocked`, `lineOfSight`, `canSee`)
and the client (`ctx.game.getCrosshairTarget()`, hence the red crosshair and enemy name tags)
MUST both use it, and `fx` MUST draw the cloud dense enough to hide a soldier inside that 85%.

### 5.8 `shared/sim/projectiles.js` — grenade flight

```js
export function createProjectile() -> SimProjectile            // inactive pool entry
export function launchProjectile(p, id, ownerId, throwAction) -> p
export function createProjectileOut() -> ProjectileStepOut
export function stepProjectile(p, world, dt, out: ProjectileStepOut) -> out
export const BOUNCE_REPORT_INTERVAL                            // 0.1 s
```

THE one implementation of grenade physics. `server/combat.js stepProjectiles`, the client's own
predicted grenade, `?offline=1` and the viewer's `mockGame` all call `stepProjectile`; nobody
re-implements it. One tick, in order (`eq` = the equipment def):

1. `fuse <= 0` on entry (cooked to the end) → `out.exploded`, no movement.
2. Resting: horizontal velocity × `max(0, 1 − eq.rollFriction·dt)`, `vy = 0`; it stops resting
   when no ground lies within `PROJECTILE_RADIUS + 0.05` m below. Flying: `vy −= eq.gravity·dt`.
3. Move along the velocity. A `RAY.OBJECT` ray of length `|step| + PROJECTILE_RADIUS` finds the
   first surface; on a hit the projectile stops one radius short and the velocity is reflected:
   normal part reversed × `eq.restitution × surface.bounce`, tangential part ×
   `PROJECTILE_BOUNCE_FRICTION` (0.8). `out.bounced` (+ `speed` before the impact, `surface`
   index, contact point `x, y, z`) when the speed into the surface exceeds
   `PROJECTILE_BOUNCE_MIN_SPEED` (1.5 m/s), at most once per 100 ms. Touching a face with
   `normal.y > 0.7` with less than `PROJECTILE_REST_SPEED` (0.9 m/s) of vertical speed left →
   resting.
4. `fuse −= dt`; at ≤ 0 → `out.exploded`, `alive = false`; the explosion centre is the
   projectile's own `x, y, z`.
5. Below `bounds.min.y − KILL_PLANE_MARGIN` → `out.lost`, `alive = false` (no explosion).

Deterministic and allocation-free: the same `ThrowAction` in the same world gives the same flight
on the server and on every client.

---

## 6. Server architecture

Node ≥ 20, one process. `PORT` env (default 3000). `npm start` = `node server/index.js`.

### 6.1 Files and public surface

| File | Exports |
|---|---|
| `server/index.js` | `async function startServer({ port, distDir, quiet, accounts = null }) -> { port, close(): Promise<void>, rooms: RoomManager }` (`port: 0` picks a free port and returns it: tests MUST use that). `accounts` is the accounts service (6.7); `null` = none (no identities, no `/api` routes, `welcome.accounts` all empty): tests inject `testAccounts()`, and only `main()` builds it from the environment (`createAccountsFromEnv`, after reading a `.env` in the working folder when there is one), so no test ever touches the real data folder. With accounts, the account routes (`/api/*`, `/r/<code>`: 6.7) answer before the static handler, and `close()` closes the store. Runs `startServer` when executed directly. Serves `dist/` (correct MIME types, `index.html` fallback for `/` **with `Cache-Control: no-cache`**, long immutable cache for `/assets/*`). A compressible file (`.js`, `.mjs`, `.css`, `.json`, `.map`, `.svg`, `.txt`, `.xml`, `.wasm`, `.bin`) of at least 1024 bytes is sent with `Content-Encoding: br` or `gzip` and `Vary: Accept-Encoding` when `Accept-Encoding` asks. A build-time sibling (`name.br` at brotli quality 11, `name.gz` at gzip level 9, written by `server/precompress.js` at the end of `vite build`) that is not older than the file is that body; otherwise the server compresses on the fly. Requesting the sibling URL is a 404 while the plain file exists. `index.html` and `site.webmanifest` are still rendered per request and compressed on the fly, never from a sibling. The ETag is the uncompressed file, so `If-None-Match` still returns 304. `index.html` and `site.webmanifest` go out with the name tokens filled from `GAME_NAME_PARTS` (`GAME_NAME_TOKEN = '__GAME_NAME__'` the joined name, `GAME_NAME_HEAD_TOKEN = '__GAME_NAME_HEAD__'` and `GAME_NAME_TAIL_TOKEN = '__GAME_NAME_TAIL__'` the wordmark's halves, defined with `fillTokens(text, origin, gameName)` in `shared/siteTokens.js` (pure: the Docker build stage loads it with the Vite config) and re-exported by `server/static.js`; `createStaticHandler(distDir, { gameName })` takes another pair in tests; the manifest is served like the page: rendered, `no-cache`, ETag per origin; the build keeps the tokens and the Vite dev plugin fills them in dev), and `index.html` with every `__SITE_ORIGIN__` replaced by the request's origin (`requestOrigin` in `server/address.js`: `http://` + the `Host` header, or the `X-Forwarded-Proto` (`http` / `https`) and `X-Forwarded-Host` of a proxy `TRUST_PROXY` trusts, the same rule and list entry as `X-Forwarded-For`; without `TRUST_PROXY` a loopback peer (a local tunnel) may still set the scheme to `https` (last `X-Forwarded-Proto` entry), never the host; `''` unless the host is a plain `name[:port]`, so the links fall back to root-relative); its ETag includes the origin, it carries `Vary: Accept-Encoding, Host, X-Forwarded-Host, X-Forwarded-Proto`, and it is never served as a byte range. The query (`?room=`) never reaches the page: its canonical address is always `<origin>/`. `GET /robots.txt` and `GET /sitemap.xml` are generated per origin unless `dist/` holds the file (robots.txt keeps crawlers off `/ws`, `/lan.json`, `/healthz`, `/api/` and `/r/` and names the sitemap; the sitemap lists `<origin>/` only, `404` without a valid host). `GET /healthz` → `200 ok`, `GET /lan.json` → `{ lan: string[] }` (the `http://<address>:<port>` of each non-internal IPv4 interface; answered only when the peer is loopback, the `Host` is a loopback name and no `X-Forwarded-For` / `Forwarded` header is present, else `404`; empty in a container or when bound to one `HOST`), upgrades `/ws` with a `WebSocketServer` created with `maxPayload: MAX_CLIENT_FRAME_BYTES`. Before listening: `await initMaps({ build: true })`, then the one `await import('./bots/index.js')` in `try/catch` (rule I3); the module (or `null`) is handed to the `RoomManager`. |
| `server/clock.js` | `export function serverNow() -> number` = `Math.round(performance.now())`. THE server clock (2.3): nothing else on the server reads a clock for game purposes. |
| `server/priority.js` | `applyPriority(value, { pid = 0, setPriority = os.setPriority, platform = process.platform }) -> { level, applied, error }`, `SERVER_PRIORITIES` (`normal` / `above` / `high` → `os.constants.priority` NORMAL / ABOVE_NORMAL / HIGH), `defaultPriority(platform)` (`above` on Windows, `normal` elsewhere). The public server shares the owner's Windows laptop with a browser, builds and test runs; at normal priority its loop and socket handlers wait behind them. `main()` (never `startServer`, so tests do not touch their own process) first calls `raiseOwnPriority(process.env, log)` of `server/index.js`: `applyPriority(env.SERVER_PRIORITY)`, an empty or unknown value meaning the platform default, so a container or a Linux host running as a plain user is left at normal and never warns; a refusal of an explicit level logs one warning with the system's code (`err.info.code`, e.g. `EACCES`). `tools/public-link.mjs` gives the cloudflared process it spawns the same level through `raiseTunnelPriority(pid)` (every player's packets pass through it), warning once, not at every tunnel restart. Never throws. |
| `server/connection.js` | `class Connection { id, name, roomCode, playerId, rtt, identity, sessionProfileId, cosmetics; send(str); sendMsg(type, fields); error(code, message); close(code) }`. **Liveness and RTT:** every `WS_PING_INTERVAL_MS` (2 s) the server sends a protocol-level `ws.ping()`; the `pong` event gives the round trip, smoothed into `rtt` (`rtt += (sample − rtt) × 0.25`), which feeds `LobbyPlayer.ping` and `ScoreRow.ping`. Browsers answer these pings in the network stack even in a hidden tab. `WS_PING_MISSES` (5) unanswered pings in a row → `ws.terminate()` → handled as `leaveRoom`. (The client's own hot `ping` / `pong` stays client-only clock sync.) The rate limits of 4.1 live here too: `allow(kind, now) -> boolean` and `violation(now) -> boolean` (true = close with 4008). |
| `server/roomManager.js` | `class RoomManager { constructor({ now = serverNow, bots = null, accounts = null }), accounts, create(conn, msg), join(conn, msg), quickPlay(conn, msg) (4.2: only matches that are loading, in their pre-round or live), leave(conn), get(code), handle(conn, msg), refreshPlayer(conn) (re-send the room of a socket whose lobby card changed), size, loopTime, pump(now = this.now()), start(), stop() }` — owns the single loop that ticks every running match. `start()` arms a timer that calls `pump()` at least every 5 ms. **`pump(now)`:** `if (now − loopTime > 5·TICK_MS) loopTime = now − 5·TICK_MS` (a stall drops the backlog: **time is skipped, ticks are not**); then `while (now − loopTime >= TICK_MS) { loopTime += TICK_MS; for every running match: match.step(loopTime) }` (a finished match, `match.ended`, is skipped: nothing in it moves any more). Invariant after every `pump(now)`: `0 <= now − match.time < TICK_MS` for every running match, so snapshot times, `until` / `phaseEndsAt` stamps and `pong.serverTime` are one timeline and a stall (GC, another room building its world) can never leave a match clock behind. A match created at any moment starts with `startTime = loopTime`. Tests drive `pump(t)` with synthetic times. |
| `server/room.js` | `class Room { code, hostId, phase, settings, players, match; now(), addHuman(conn, name, loadout), removePlayer(id, reason), setTeam(id, team), setLoadout(id, loadout), updateSettings(id, patch), startMatch(id), kick(id, targetId), chat(id, text, team), syncBots(), getState(): RoomState, broadcast(str), broadcastState(), setReady(id, ready), backToRoom(id), playNext(id) (a public PLAY AGAIN once the RoomManager found no other match: 4.2), onMatchResult(match), onMatchFinished(match) (the POST tick: everyone who played is `onSummary`; a private room goes to its lobby, a public one keeps the finished match), finished (getter: a public room on its summary), tickSlow(now) (the lobby idle limit, the summary cap), destroy() }`. `players` is a `Map<id, record>` (`{ id, name, team, isBot, loadout, conn, loaded, ready, onSummary }`, plus `activeAt` and `summaryAt` for the summary cap; the host is `room.hostId`, bots have `conn: null`). **Return convention:** the request methods (`setTeam`, `setLoadout`, `updateSettings`, `startMatch`, `kick`, `chat`) return `null` on success or `{ code, message }` (an `ERR` code) for the caller to send as `error`; `addHuman` returns the new record or `null` when the room is full. `now()` is the `RoomManager`'s injectable clock. |
| `server/match.js` | `class Match` — 6.2 |
| `server/matchReport.js` | `buildMatchReport(match, wallMs) -> MatchReport` (`{ matchId, endedAt, wallMs, players: [{ id, conn, identity, team, tally: MatchTally }] }`): what each human did, frozen on the POST tick (6.3, 6.7) |
| `server/matchStats.js` | `weaponTally(p, id)`, `startLife(match, p)`, `endLife(match, p)`, `aliveMsOf(match, p)`, `weaponRows(p) -> WeaponStat[]`: the Match report's counters (time alive in the live phase; per weapon kills, shots, hits, headshots, damage), moved on events only (6.3, PROTOCOL 16) |
| `server/combat.js` | `resolveShot(match, shooter, shot, rewindTime)`, `resolveMelee(match, attacker, rewindTime)`, `spawnProjectile(match, thrower, throwAction)` (`launchProjectile`), `stepProjectiles(match, dt)` (`stepProjectile` of 5.8 for each, then the outcomes of 6.3 step 4), `applyDamage(match, victim, attackerId, amount, cause, zone, px, py, pz, sx, sy, sz)` |
| `server/deathDrop.js` | `deathDropHeight(match, state, lift) -> number`: where a server-owned drop rests after a death (the ledge-safe rule of 6.4a, shared by the dog tags and the ammo boxes) |
| `server/ammoDrops.js` | `ammoDropsFor(modeId) -> [] \| null`, `dropAmmo(match, victim)`, `stepAmmoDrops(match)`, `ammoDropsInfo(match) -> Array<{id, x, y, z}>`: the ammo boxes of 6.4a (drop list, walk-over pickup, expiry) |
| `server/history.js` | `class History { record(time, players), sample(playerId, time, out: {x, y, z, crouchT, yaw, lean, alive}) -> boolean }` — ring of `HISTORY_MS` (60 ticks); `yaw` is interpolated the short way round (`lerpAngle`), `lean` linearly |
| `server/spawns.js` | `pickSpawn(match, player) -> Spawn` — maximise distance to the nearest living enemy, reject spawns an enemy can see (`world.sightLine` from its eye to the spawn's eye or chest: a sight blocker hides a spawn as a wall does) or that are within 8 m of one, in TDM use the player's team list, never reuse a spawn used in the last 2 s, deterministic via `match.random()` |
| `server/modes/rise.js` | `export const rise` = `tdm` with `id: 'rise'` and `downs: true`: Team Deathmatch whose lethal damage may drop instead of kill (6.4 Rise). |
| `server/downs.js` | RISE's server half (6.4 Rise): `dropsOnLethal(state, cause, zone)`, `inGrace(match, player)`, `dropPlayer(match, victim, byId, cause, sx, sy, sz)`, `finishDowned(match, victim, attackerId, cause, headshot, sx, sy, sz, bleed)`, `risePlayer(match, player, victimId)`, `riseIfDowned(match, player, victimId)`, `stepDowns(match)` (6.3 downs step). Only a mode with `downs` reaches it. |
| `server/modes/tdm.js`, `server/modes/ffa.js`, `server/modes/gungame.js`, `server/modes/killconfirmed.js` | `export const tdm` / `export const ffa` / `export const gungame` / `export const killconfirmed` = `{ id, hasTeams, assignTeam(room, roomPlayer) -> TeamId, isEnemy(a, b) (two `PlayerState`s: uses `id` and `team`), spawnList(mapDef, team) -> Spawn[], onKill(match, killer, victim, cause) (two `MatchPlayer`s; updates `match.teamScores`; `cause` is the kill's cause id, which only Gun Game reads), getWinner(match) -> { done, reason, draw, winnerTeam, winnerId } }`. Gun Game's ladder is every gun the game has, in this order: `p9`, `judge`, `vesper`, `kr7`, `warden`, `meridian`, `hammer`, `cinder`, `bulwark`, `longbow`, and the knife last (`shared/gungame.js` `GUN_GAME_LADDER`, 11 rungs; the mode's score setting is the ladder's length). Gun Game adds `armSpawn(player)` (after `resetForSpawn`, both gun slots become the ladder weapon, reserve `GUN_GAME_RESERVE`, tactical count 0, lethal count 0; the knife rung draws `KNIFE_SLOT`) and `clampSlot(player)` (the only slot that rung allows; `runCmd` applies it before the sim). A kill promotes one rung and equips it at once, without a respawn. A `knife` cause also demotes the victim one rung, never below 1, and emits no demotion when they are already on 1; the lower gun is equipped on the next spawn. A `knife` kill while already on the last rung sets `gunWin` and does not promote; any other cause on that rung does neither. `getWinner` ends on that kill (`reason: 'score'`) or on time (`reason: 'time'`): highest rung, then kills; a shared rung and kill count, or nobody off rung 1, is a draw. The score limit does not end it. `teamScores[0]` stays the leader's kill count. The lobby loadout is stored but ignored, and `setLoadout` during the match returns `NOT_ALLOWED`. Kill Confirmed (`id: 'killconfirmed'`, `hasTeams: true`) scores confirms, not kills: `onKill` does nothing. `onDeath(match, killer, victim)` drops a server-owned dog tag at the death position, including a fall, a world kill, or a suicide, and emits `tag`. When the body is on the ground the tag sits `TAG_LIFT` (0.55 m) above the feet, so a death on the edge of a ledge stays on that ledge instead of falling through the gap under the body's centre. When the body is airborne, the height is the floor under that point (`world.groundAt`, the ray starting 0.3 m above the feet) plus `TAG_LIFT`; when the ray hits nothing, the height is the death height plus `TAG_LIFT`. `step(match)` runs only while `phase === LIVE`, after projectiles: a living player other than the victim within `TAG_RADIUS` (1.2 m) of the tag centre, measured in 3D from a body point 0.9 m above the feet, takes it. The lowest id in range wins, and one tag is taken once. An enemy confirms it: the killer's team (or the collector's team when the killer had no opposing team) scores +1, `confirms` += 1 and the personal score gains `SCORE.CONFIRM` (100). A teammate denies it: no team score, `denies` += 1 and `SCORE.DENY` (50). Either take emits `tagtake`. Tags older than `TAG_LIFE_MS` (30 s) emit `tagend` and go. `onRosterChange` does the same at once for a tag whose victim has left. `getWinner` is the TDM rule on those confirm scores: first to the score limit (25 / 50 / 75), or the higher score at the time limit; a tie at time is a draw. The deciding confirm is noticed on the next tick, because step 2 runs `getWinner` before `mode.step`. |

Room rules: max `MAX_PLAYERS` (12) including bots. Bot roster target =
`min(settings.botCount, MAX_PLAYERS - humans)`; `syncBots()` adds / removes bots to hit it after
every join, leave, settings change (also mid-match: a joining human evicts a bot, a leaving human
is back-filled). Bots take names from `BOT_NAMES` of the bots module loaded at boot (so lobby
bots have real callsigns from the first `roomState`; fallback `"Unit 7"` style only when the
module failed to load), a loadout from `botLoadout(id)`, and in a team mode (TDM or Kill Confirmed) always join the smaller team.
Human team default: the smaller team (ties → ALPHA), counting only the players on the field: those still on their summary (`onSummary`) do not count. The map id of a room is validated against
`availableMapIds()` (4.2).

**Matchmade matches** (2026-11-22, the skill curve). A Quick Play room's match (`room.quickPlay`, public) is
`matchmade`: the server chooses its bots from the humans' hidden rating (6.5), and that rating moves after it
(6.7). It is **one predicate for both**, so a room whose bots a host chose (a private room, or a public room made
with Create room) is never rated: a host cannot farm hand-picked recruits. `Room.humanRating()` is the mean
`conn.skill.rating` of the humans back in the room (not on a summary) whose rating is known, or null.
`room.guidedNext` is set by the RoomManager for a new profile's first Quick Play and taken by the next `_begin`
(`match.guided`, sent as `MatchInfo.guided`): one match only. `room.hostsGuided`: the room is playing, or is on the
end screen of, a guided match (not counted toward its address's rooms). `RoomManager._guidedRunning()` counts the
guided matches not over yet (at most `MAX_GUIDED_ROOMS`). `Match` takes `{ matchmade, guided }` with its options.

### 6.2 `Match`

```js
class Match {
  constructor(room, { mapDef, settings, seed, startTime, bots })   // bots = the preloaded bots module or null
  // state readable by other server files
  mapDef; world;            // CollisionWorld
  mode;                     // mode object
  time; tick; phase; phaseEndsAt;
  players;                  // Map<id, MatchPlayer>
  projectiles; smokes;      // arrays
  teamScores;               // [alpha, bravo]
  tags; nextTagId;          // dog tags in Kill Confirmed (else tags is null); ids start at 1
  ammoDrops; nextAmmoDropId; // ammo boxes from a kill (6.4a; null in Gun Game); ids start at 1
  // lifecycle
  step(time)                // one tick at server time `time` (order in 6.3); called only by RoomManager.pump
  addPlayer(roomPlayer)     // human or bot; humans get an entity only after onLoaded
  removePlayer(id)
  onInput(id, cmds) -> boolean   // pushCmds(player.cmdQueue, cmds); false = sequence gap (the caller counts a rate-limit violation)
  onLoaded(id) -> boolean   // gives the player its body; false = nothing changed (not in this match, e.g. still on their summary, or already loaded): the room re-sends roomState only on true
  getInfo() -> MatchInfo    // includes mapHash = mapDef.hash, serverTime = room.now() (the RoomManager clock: serverNow() unless a test injected one), and tags (a copy of the live dog tags as id, x, y, z, team; an empty list outside Kill Confirmed) and ammoDrops (a copy of the live ammo boxes as id, x, y, z; an empty list in Gun Game)
  emit(ev: GameEvent)       // stamp ev.tick = this.tick, append to this snapshot interval's event list, forward to bot brains
  random() -> number        // mulberry32(seed)
  dispose()
  // also used by other server files
  matchId; settings; sweeps; result; ended; history;        // History of 6.1
  api;                      // the BotMatchApi object handed to the bots module (6.6)
  hear(kind, x, y, z, sourceId, team, loudness)             // queue a HeardSound for every bot within earshot
  emitSpawn(matchPlayer)    // the `spawn` event for that player's current state (respawn, pre-round re-equip)
}
```

`MatchPlayer`: `{ id, room (the Room's player record: name, team, isBot, loadout, conn),
state: PlayerState, hasEntity, loaded, cmdQueue (a `CmdQueue` from `shared/cmdQueue.js`: waiting cmds,
`lastQueuedSeq`, `credit`, `starveTicks`, `stallBudget`, `forgiven`), lastCmd, brain, respawnAt, lastDamageAt,
damageLog: [{attacker, amount, time}], score: ScoreRow, headshots, confirms, denies, bestStreak, firingUntil,
lastKillAt, chainKills, lastKilledBy, flashedUntil, lastInputChangeAt, swapUntil (the spawn swap window's end, server ms, 0 closed: 4.2), joinedAt, shots, shotsHit,
killsBy, live, liveSent, liveMs, companyMs, rung, gunWin, downs, drops, finishes, rises, bleedOuts, damage, damageTaken,
aliveMs, lifeFrom, weapons, snapHist, snapAck, snapConn }`. `snapHist`, `snapAck` and `snapConn` are a
human's snapshot stream (4.5): the frames sent on its socket (a ring of `SNAPSHOT_HISTORY` by frame number; null
for a bot), the `ack` of its latest input, and the socket they belong to (a different one empties the ring). `rung` is the Gun Game ladder step (1 in every other mode). `gunWin` is set when that player got the winning knife kill on the knife rung; `match.gunWinnerId` remembers who did it first. The last eight before those two are the accounts tally (6.7): `joinedAt` = `Match.time` when the
player entered the match; `shots` += 1 for every round fired (`runCmd`, `out.fired`); `shotsHit` += 1
once per `resolveShot` that damaged anyone (a shotgun shell is one); `killsBy[cause]` += 1 per kill
(`killPlayer`); `live` = the human's active challenges (`accounts.liveChallenges` at `addPlayer`,
null for bots) and `liveSent` the progress last sent for each; `liveMs` / `companyMs` = the live
time this human had a body, and the part of it another person had a body too (`samplePresence`
in `server/matchReport.js`, once a second from the `LIVE` housekeeping of `matchFlow`). Nothing in
the tally allocates per tick. **The match report's counters** (`server/matchStats.js`, PROTOCOL 16; each moves on an
event, none per tick): `damage` / `damageTaken` in `applyDamage`, after its early returns, as the health the hit
removed (health before minus the health after, floored at 0, rounded: never more than the victim had, so an
overkill, the kill plane's 1000 or a drop's reset to the down health add nothing), dealt only to another player's
hand (not a fall, the kill plane or one's own grenade), taken from anything; `weapons[id]` (`weaponTally`, made the
first time a weapon is used: kills, shots, hits, headshots, damage) with `shots` beside `p.shots`, `hits` beside
`shotsHit` (once a shell), `kills` and `headshots` in `killPlayer` under the kill's cause, `damage` under the hit's;
`aliveMs` banked by `endLife` in `killPlayer` from `lifeFrom` (set by `spawnPlayer`), each life clamped to
`liveStartedAt` and counted only in `LIVE` (`aliveMsOf` adds the life still running when the result is built);
in RISE the time on the knees (downed: still alive, `state.alive`) is time alive: a drop and a rise neither end
nor start a life, the finish or the bleed-out ends it (`killPlayer`);
`bleedOuts` += 1 in `finishDowned` on a bleed-out. `buildResult` copies them into every `ResultRow` (`weapons` by
`weaponRows`: the weapons used, most kills first, then damage, shots, id). Bots are counted the same way.

### 6.3 Tick order

1. `this.time = time` (the argument; rounded when stamped into messages), `tick += 1`. Time
   normally advances by `TICK_MS` per tick and jumps forward after a server stall (6.1); every
   duration below is measured on `time`, never by counting ticks.
2. **Phase machine.** `LOADING` → `PREROUND` when every human has reported `loaded` or after
   `LOAD_WAIT_MS` (`QUICK_LOAD_WAIT_MS`, 20 s, in `server/matchFlow.js`, for the first match of a room Quick Play
   opened that is not a guided one, while the player who opened it is its only human: load-3, a returning
   CrazyGames player's Quick Play goes out during their page's boot, 7.1 step 4, 8-11 s before they load on a slow
   laptop; bots stay frozen meanwhile, as they have no entity. The moment a second human is seated, `LOAD_WAIT_MS`
   applies for good, so nobody else waits 20 s: `Match.sharedLoad`); entities are created and spawned at that moment (bots always count as loaded;
   a human who reports `loaded` later gets its entity then, in whatever phase the match is).
   `PREROUND` (`PREROUND_MS`; `QUICK_PREROUND_MS`, 2 s, in `server/matchFlow.js`, for the
   first match of a room Quick Play opened (`Match.quickStart`: PLAY's Rise pool and the Team
   Deathmatch pool, the guided one too) while the player who opened it is its only human and has
   loaded: decided on the tick the pre-round begins, so a second human loading with them keeps the
   full pre-round and one who joins the short pre-round gets what is left of it; private rooms and a
   room's next match keep `PREROUND_MS`. **The short pre-round is counted from the opener's `loaded`**
   (firstrun-1, 2026-11-26): one still loading when `LOAD_WAIT_MS` runs out starts a full pre-round
   without them, and their `loaded` restarts it at `QUICK_PREROUND_MS` from then, shorter or longer
   than what was left (`matchFlow.preroundOnLoad`; it had been cut to that only if sooner, which left a
   cold opener 1.2-1.5 s), so the room is held `QUICK_LOAD_WAIT_MS` + `PREROUND_MS` + `QUICK_PREROUND_MS` at
   most (a guided one `LOAD_WAIT_MS` + ...); never while another human is in the match) → `LIVE` (emit `announce MATCH_LIVE`). `LIVE` → `POST` when
   `mode.getWinner(match).done` (TDM, FFA and Kill Confirmed: score limit, or time limit: higher score wins, equal = draw.
   Kill Confirmed's score is confirms, not kills. Gun Game: a knife kill on the knife rung, or time: highest rung then kills; a tie, or nobody off rung 1, is a draw. The score limit does not end it).
   On the tick that enters `POST` the rest of the tick runs normally, step 9 is **forced** (a
   snapshot is built and sent whatever `SNAPSHOT_EVERY` says) and only then `matchEnd` is sent, so
   every client has drained the deciding kill before it sees the result. Right after `matchEnd`,
   `room.onMatchResult(match)` freezes the `MatchReport` (`server/matchReport.js`: every human still in
   the match, with its tally) and hands it to `accounts.recordMatch` in a `setImmediate`, after the
   tick, inside try/catch (6.7): `progress` never arrives before `matchEnd`, and a slow or failing
   store never delays the loop.
   `POST` is final: on the tick the match enters it (after the forced snapshot and `matchEnd` to the humans in the match, and `onMatchResult`) `room.onMatchFinished(match)` puts them on their summaries and the match is never stepped again (`phaseEndsAt` 0: nothing to count down to; 4.3, "After a match").
   Announcements during `LIVE`: `ONE_MINUTE` at 60 s left, `LEAD_TAKEN` / `LEAD_LOST` / `TIED` on
   lead changes (TDM, at most one per 5 s), `NEAR_VICTORY` at 90% of the limit.
3. **Players**, in ascending id order starting from a start index that rotates every tick:
   - Bot: `fields = brain.think(DT)` → cmd `{ seq: lastSeq + 1, buttons, yaw: roundTo(wrapAngle(yaw), 5), pitch: roundTo(clamp(pitch), 5), slot: cmdSlot(slot), rt: time }` (a `slot` other than 1 or `KNIFE_SLOT` is 0, as on the wire).
   - Human: the policy below is implemented and tested in `shared/cmdQueue.js`; the server keeps
     one `CmdQueue` per human (`MatchPlayer.cmdQueue`), feeds messages through `pushCmds` and
     calls `planTick(queue)` once per tick: a positive result = shift that many cmds and step
     each, `TICK_WAIT` = step nothing, `TICK_IDLE` = one idle step. In words:
     `stepCredit = min(stepCredit + CMD_CREDIT_PER_TICK, max(cap, stepCredit))` (1.05 per tick; it
     starts at 2 when the entity is created; credit above the cap is spent, never topped up), where
     `cap = CMD_CREDIT_STALL_MAX` (30) while `forgiven` and `CMD_CREDIT_MAX` (8) otherwise. A
     **stall budget** (`stallBudget`, full = `CMD_STALL_GRACE_TICKS − CMD_STARVE_GRACE_TICKS` = 12)
     refills from empty in `CMD_STALL_REFILL_TICKS` (600, 10 s). With `n` cmds waiting:
     - `n > 0`: `take = min(n, n > 2 ? CMD_CATCHUP_PER_TICK : 1, floor(stepCredit))`;
       `stepCredit −= take`; `starveTicks = 0`; `forgiven = false` once `n − take ≤ 2` (caught up);
       each taken cmd goes through the full path below. (One cmd per tick normally; up to 3 when
       more than 2 are waiting; never more steps than credit. Long-run a player is simulated at
       most 1.05 steps per tick, and a client that never stalls can be at most 8 steps (a 130 ms
       hitch) ahead, so flooding cmds cannot speed up movement, fire rate or reloads. The 5%
       headroom drains a backlog deeper than two cmds and absorbs clock drift; one waiting cmd may
       remain as a 17 ms jitter buffer.)
     - `n = 0` (starved): `starveTicks += 1`. For the first `CMD_STARVE_GRACE_TICKS` (6) ticks
       **nothing at all** is stepped for this player: state, `ack` and every timer stay as they
       are, credit keeps accruing, and the late cmds are simulated when they arrive. This keeps
       server steps and client cmds one-to-one, so ordinary arrival jitter and client frame
       hitches cause no misprediction, no cancelled cook / ADS and no phantom press edges.
     - **A forgiven stall.** On the tick a stall passes the base grace (`starveTicks = 7`), if the
       stall budget is full, it is spent whole and the stall is `forgiven`: it is waited out to
       `CMD_STALL_GRACE_TICKS` (18, 300 ms), banks up to `CMD_CREDIT_STALL_MAX` (the queue's own
       30) while it lasts and while its cmds are caught up, and if it outlasts even that grace its
       idle steps are not charged (they carry no buttons), so its cmds are caught up at 3 a tick
       whatever its length. Why: the public link (the host laptop on Wi-Fi behind a tunnel) stalls
       for 150-730 ms about once a minute (lag pass, 2026-11-20); at 6 ticks every such stall coasted
       the body, a snap back on the player's screen, and left a backlog the credit drained for
       seconds. **The abuse it opens, and its limit:** a lag switch (holding cmds, then releasing
       them) is forgiven too, so for up to 300 ms other players see the body stand still and then
       cover the hold at up to `CMD_CATCHUP_PER_TICK` steps a tick, its shots still rewound at most
       `LAG_COMP_MAX_MS`: a peek advantage, but once per 10 s at most. Every other stall in those
       10 s is coasted after the base grace, as before (a client holding 17 of every 24 ticks gets
       258 idle steps in 6000 ticks, the same as without the stall grace).
     - Starved beyond the grace (the client has stalled: hidden tab, long hitch, dying link) and
       alive: one **idle step** per tick, `stepCredit −= 1` (not in a forgiven stall): `idleCmd` = the last applied cmd
       with `buttons = 0` (same angles); `resetSimOut(out); stepMovement(state, idleCmd, world,
       DT, out)` **only**; apply `out.fallDamage`; `state.spawnProt = max(0, state.spawnProt −
       DT)`. An idle step never calls `stepWeapons` and never writes `prevButtons` or `lastSeq`,
       so the body decelerates, falls and loses its spawn protection instead of hanging in the
       air, and nothing looks like a button edge when real cmds resume.
     - The queue is capped at `CMD_QUEUE_MAX` (30): `onInput` discards the oldest cmds beyond it
       unsimulated (the next applied cmd's `seq` acknowledges past them; the client then simply
       reconciles).
   - If `phase !== LIVE`: `cmd.buttons = 0`.
   - `resetSimOut(out); stepPlayer(state, cmd, world, DT, out)` then apply `out`:
     `fired` → `resolveShot` (6.4) → `fire` event, `firingUntil = time + FIRING_FLAG_MS`;
     `reloadStart` → `reload` event; `meleeStrike` → `resolveMelee` (same rewind as a shot) →
     `melee` event; `thrown` → `spawnProjectile` → `throw` event (with the launch position,
     velocity and fuse of `out.throwAction`); `fallDamage > 0` → `applyDamage(cause 'fall')`.
     Feed bot hearing from `fired`, `footstep`, `landed`, `reloadStart`.
   - Below `bounds.min.y - KILL_PLANE_MARGIN` → killed by `'world'`.
4. **Projectiles**: `stepProjectile(p, world, DT, out)` (5.8) for each; `out.bounced` → `bounce`
   event; `out.lost` → drop it silently; `out.exploded` → `explode` event at the projectile's
   position, then: frag → `explosionDamage` through `applyDamage` to every living non-teammate
   and to the thrower (exposure = fraction of 3 `lineOfSight` rays to feet + 0.2 / chest / head, the chest and head being
   `zoneCenter(…, TORSO|HEAD, yaw, lean)` of the body as it is, leaned or not (5.5), and the distance
   measured to that chest point;
   spawn-protected players are immune, 6.4); smoke → add a `SmokeState`
   (`until = time + duration·1000`); flash → `flashEffect` per bot → `flashedUntil`.
   Then, in a mode with `downs` (RISE) and only while the phase is `LIVE`, the **downs step** (`stepDowns`, `server/downs.js`): for every downed
   living player the idle clock stands still (`lastInputChangeAt += TICK_MS`, capped at `time`), and one whose
   `bleedAt` has come bleeds out (`finish` with `bleed: true`, then `kill` credited to its dropper, 6.4).
   Then `mode.step(match)` when the mode defines one. Kill Confirmed uses it, and only while the phase is still `LIVE`: collect dog tags (a death earlier in this tick can be confirmed on the same tick), then drop any tag whose age is at least `TAG_LIFE_MS`. A confirm that reaches the score limit is noticed on the next tick, because step 2 already ran `getWinner`. Then the **ammo-drop step** (`stepAmmoDrops`, 6.4a), in every mode whose kills leave a box and only while the phase is still `LIVE`: walk-over pickups (a death earlier in this tick can be taken on the same tick), then the boxes past `AMMO_DROP_LIFE_MS`.
5. **Smokes** past `until` are removed.
6. **Regeneration**: living and not downed (RISE: nothing heals on the knees), `time - lastDamageAt ≥ REGEN_DELAY·1000` → `health += REGEN_RATE·DT`
   (cap `HEALTH_MAX`).
7. **Respawn**: dead, has entity, `time ≥ respawnAt`, not held (`holdRespawn` false, or `time ≥ lastDeathAt + RESPAWN_HOLD_MAX·1000`; the flag is cleared at the death and at the spawn), phase `PREROUND` or `LIVE` → `pickSpawn`,
   `resetForSpawn(state, x, y, z, yaw, sanitizeLoadout(room.loadout))`, `flushCmdQueue` (credit clamped to `CMD_CREDIT_MAX`: a body that comes back keeps no stall bank; queued
   cmds are dropped, `lastQueuedSeq` is kept), `spawn` event, and the spawn swap window opens (`openSwap`: `swapUntil = time + ms` and `spawnSwap {ms}` to a human outside Gun Game, `ms` = `SPAWN_SWAP_MS` in `LIVE`, else the spawn protection's length; 4.2, 4.3). The cmds applied around a respawn are harmless by
   construction: a client sends `buttons = 0` for as long as it believes it is dead, and a slot that is
   already what the respawn draws (`0` outside Gun Game, the rung's slot in Gun Game; 7.5), so they neither
   move the fresh body nor start a weapon switch.
8. `history.record(time, players)`.
9. Every `SNAPSHOT_EVERY` ticks (and on the tick that enters `POST`): build and send one snapshot
   frame per human, a delta against the frame its input last acknowledged (4.5; events packed once
   with `encodeEvents(events, tick)`), then clear the event list.

Budget: `Match.step` ≤ 2 ms for 12 players (bots included) on a mid-range CPU.

### 6.4 Combat rules

- **Lag compensation.** For a human shooter `rewind = clamp(cmd.rt, time - LAG_COMP_MAX_MS, time)`
  (`rt <= 0` = unknown → `time`); for a bot `rewind = time`. `cmd` is the cmd whose step produced
  the shot or the melee strike. Each candidate target is tested at
  `history.sample(target, rewind)` (linear interpolation between recorded ticks: position, stance,
  the facing the knife's back-stab reads, `yaw` the short way round, the `lean`, linearly, and the posture's head
  offset in the body frame, the tick between two snapshot ticks holding their mean: `History.patchPosture`), and
  `rayVsPlayer(…, out, yaw, lean, hx, hy, hz)` sees the body as it was, leaned or not, its head where its posture
  had it (5.5); a body not in the history is tested live, with its posture now. The shooter's own
  origin is the un-rewound `out.shot.o*` (its leaned eye, 5.3). Favour the shooter: no further
  validation. The killcam's `lag` (4.5, PROTOCOL 20): a `kill` or `down` made by that shot or strike carries
  `time - rewind` in ms (`match.hitLag`, set by `runCmd` around the strike and 0 outside one), so 0 for a bot, a blast,
  a fall and the world; a bleed-out's `kill` carries its `down`'s (`MatchPlayer.downLag`). Bot sight (`canSee`, `sightMask`: the head, chest and legs points) and bot aim (a
  zone in this tick's `sightMask` only)
  use `zoneCenter(…, zone, target.yaw, target.lean)`, so bots see and aim at a leaned head where
  it is. Frag exposure aims at the same leaned chest and head (6.3 step 4; `?offline=1` likewise). The
  knife's `meleeTarget` bodies keep the unleaned axis (5.5).
- **Targets** of a bullet / knife: living players with an entity, not the shooter, an enemy per
  `mode.isEnemy`, `spawnProt <= 0`, and not downed inside their grace (RISE). Teammates and protected
  players do not block bullets.
- **Spawn protection** is enforced in ONE place, `applyDamage`: it returns without any effect
  (no `hit` event) when `victim.state.spawnProt > 0` and the cause is not `fall` or `world`. A
  protected player therefore cannot be shot, knifed or killed by a grenade thrown into a spawn.
- **Per pellet**: direction and world trace per 5.7; nearest `rayVsPlayer` hit with
  `t < trace.endT` wins; `damage = computeDamage(def, t, zone, traceDamageMul(trace, t))`. Pellet
  end = the player hit point (`HIT_KIND.PLAYER`), else the trace end if `stopped`
  (`HIT_KIND.WORLD`), else `origin + dir·maxRange` (`HIT_KIND.NONE`).
- **Per shot**: sum pellet damage per victim, `Math.round`, `applyDamage` once per victim with the
  zone and point of the most damaging pellet. Then emit **`fire` first, then `hit` / `kill`**.
- **Melee** (`meleeStrike`): the attack is the one in `state.meleeKind`, set when the swing
  started (`MELEE_KIND.QUICK` = V from any slot, `SLASH` = fire with the knife out, repeated while
  held, `STAB` = ADS with the knife out), and `p = meleeParams(meleeKind)` gives its numbers (13.3;
  the stab tuned against V, ruling R9: as lethal, slower to land and narrower, the longer reach):

  | kind | damage | reach (m, eye to the axis point) | half-angle | strike delay (s) |
  |---|---|---|---|---|
  | `QUICK` | 150 | 2.0 | 28° | 0.14 |
  | `SLASH` | 55 (two hits kill) | 2.0 | 32° | 0.2 |
  | `STAB` | 150 | 2.4 | 20° | 0.24 |

  - **Target** (`meleeTarget`, shared by the server and offline mode): each candidate is taken at
    `history.sample(target, rewind)` exactly like a shot (a target strafing at 5 m/s moves a metre
    in the 150–200 ms between what the attacker saw and now). Its **axis point** is the point of
    its body axis nearest the aim ray (`meleeAxisPoint`): the vertical segment at its (x, z) from
    the top of the legs to the head centre (`hitboxLayout(crouchT).legsTop` → `.headY`, at the
    rewound `crouchT`), the ray from the eye along the aim, forwards only. The target is the
    nearest candidate whose axis point is within `p.reach` of the eye (`d`, the eye to the axis
    point), inside the attack's cone **widened toward it by the body**, with `lineOfSight` from
    the eye to it: the angle between the aim and the axis point is at most
    `min(p.halfAngle + atan(r / d), MELEE.coneMax)`, `MELEE.coneMax` 60°, `r` the body's radius
    at the axis point: `HITBOX.TORSO_RADIUS` (0.3 m), or `HITBOX.HEAD_RADIUS` (0.16 m) where the
    axis point is clamped at the head centre (`y >= headY`: the aim passes over the head, which is
    no wider than itself; the torso's radius there would reach about 0.14 m past the head's top,
    7.6° more cone at 1 m, 13° at 0.5 m). Computed without `atan` (determinism across engines, 5): accept when
    `dot >= max((d·cos h − r·sin h) / sqrt(d² + r²), detCos(MELEE.coneMax))`, `h = p.halfAngle`,
    `dot` the cosine between the aim and the way to the axis point, `sin h` / `cos h` from
    `detSinCos`; an axis point within 1e-4 m of the eye is always inside. The hit point (event,
    `hit`, blood) is that axis point; zone `TORSO`.
    - Why an axis and not the chest centre: the chest is 0.33 m below the eye, so a level aim at
      a body half a metre away (players do not collide) misses it by 33°. Aimed level, at the
      belt or at the head, from 0.4 m to the reach, every kind hits a standing body in front.
    - Why the body widens the cone: point-blank a body is wide (at 0.4 m the 0.3 m torso spans
      ±48.6°, `asin(r / d)`), so a crosshair on a shoulder must land: 0.4 m away, 0.25 m to the
      side at 1.4 m high, it is 29° off the axis point, and every kind hits (0.52 m to it: the
      cones open by `atan(r / d)` = 30°, the stab to 50°). Aimed level at eye height (above the
      1.5 m torso top, beside the head), 0.25 m from the axis at 0.4 m is 39° off it: the cones
      open by 37° (the stab to 57°, the others to the 60° cap), and every kind still hits. Far
      off a cone opens little (1.5 m: +11°: the quick melee reaches 39° off the aim, the slash
      43°, the stab 31°), so each kind keeps a cone of its own.
    - Over the head only the head counts: a level aim passes over a crouched body's head, so
      its axis point is the head centre and the cone opens by the head's radius. **Accepted
      consequence**: a level aim misses a crouched body up to about 0.6 m away (0.3 m: its head
      63° down; 0.6 m: 44° down, against the slash's 32° + 11°); the player looks down at it.
      From 1 m V and the slash reach it level, from 1.5 m every kind.
  - **Back-stab** (`isBackstab(ax, az, vx, vz, victimYaw)`): the horizontal way from the attacker
    (its position now) to the victim (its rewound position) is within 60° of the victim's own
    facing (`(-sin yaw, -cos yaw)` of its **rewound** yaw: the facing the attacker saw), i.e.
    `dot >= MELEE.backstabCos` (0.5), **and** the two are at least `MELEE.backstabMinDist`
    (0.2 m) apart horizontally. So the blade really meets the victim's back: where the attacker
    looks plays no part, overlapping bodies have no back, and pitch plays no part.
  - **Damage** `= meleeDamage(meleeKind, ax, az, vx, vz, victimYaw)`: `p.damage`, or for a
    back-stab `max(p.damage, MELEE.damage)` = 150, so every knife hit from behind kills.
  - Otherwise a world ray (`RAY.BULLET`) of `p.reach` decides `HIT_KIND.WORLD`, with the
    `surface` index of what it hit (the sound, 9.11), or `NONE`, whose point is `eye + dir · p.reach`.
  - Events: **`melee` first** (`kind` = `meleeKind`; `surface` -1 for a player or a miss;
    `victim` 0 unless a player was hit; `kill` true when `victim.health - damage <= 0`), then
    `applyDamage`'s `hit` / `kill`. While a stab is under way (`meleeTimer > 0`, `meleeKind`
    `STAB`) the attacker's public flags carry `PFLAG.STAB` besides `PFLAG.MELEE`, so others can
    show the stab from its first tick.
  - Offline mode (9.3) resolves the local player's knife against its dummies with the same
    `meleeTarget`, `meleeDamage` and event fields (no rewind: the dummies are where they are, and
    stand).
- **`applyDamage`**: (after the spawn-protection check above) `health -= amount`; `lastDamageAt = time`; log for assists; emit `hit`
  (`hp = ceil(max(health, 0))`, `fatal`). If `health <= 0`: `killPlayerState`, `respawnAt =
  time + RESPAWN_DELAY·1000`, emit `kill`.
- **Kill bookkeeping**: killer `kills + 1`, `score += SCORE.KILL (+ SCORE.HEADSHOT)`, streak + 1;
  victim `deaths + 1`, streak 0; assists = other attackers with ≥ `ASSIST_MIN_DAMAGE` within
  `ASSIST_WINDOW` → `assists + 1`, `score += SCORE.ASSIST`. Suicide / fall / world: no kill
  credit, `killer = 0` (suicide by own frag: `killer = victim`), team score unchanged. TDM team
  score = kills by that team. Medals: below.
- **Medals** (`MEDAL` bits in the `kill` event's `medals`; the catalogue and its tiers in 13.6). `server/scoring.js`
  `awardMedals` gathers the facts of the kill (`KillFacts` of `shared/medals.js`) and `decideMedals` turns them into bits; the
  offline authority (9.3) asks the same function for its dummies. The facts, all the server's own: killer and victim,
  `dist` (killer to victim, 3-D, feet), the cause, the head zone, the killer's `adsProgress`, the time since its last
  chosen draw (`MatchPlayer.drawnAt`: `runCmd` stamps the `switchEnd` of a switch whose `switchStart` it saw for that slot,
  so a spawn's, a drop's or a rise's forced draw never stamps it, nor does Gun Game's ladder), whether it is on its knees,
  the victim's life streak before this death, its look (`yaw`) against the way to the killer, whether a flash blinds it
  (`MatchPlayer.blindUntil`: `flashEffect` worked out on the server for every player; bots' AI keeps its own
  `flashedUntil`), whether it damaged a teammate of the killer in the last `SAVIOR_WINDOW` (the teammates' damage logs), the
  killer's deaths since its last kill, and the clock. `byHand` is false for a kill `killPlayer` credits for an earlier blow
  (a RISE bleed-out, a downed player's fall or own grenade): such a kill earns nothing judged on the blow (POINT BLANK,
  LONGSHOT, QUICK DRAW, NO-SCOPE, BOOM, HUMILIATION, BLINDSIDE, UNKNEELED).
  - Common: `HEADSHOT` the head zone; `POINT_BLANK` a gun, `dist < POINT_BLANK_DISTANCE`; `LONGSHOT` a gun, `dist >
    min(LONGSHOT_DISTANCE, rangeNear × LONGSHOT_RANGE_MUL)`; `QUICK_DRAW` a gun still in the hands that a chosen draw
    finished drawing at most `QUICK_DRAW_WINDOW` ago; `BOOM` a frag.
  - Skill: `FIRST_BLOOD` the match's first kill; `REVENGE` the victim was the killer's last killer, at most
    `REVENGE_WINDOW` after that death (taken once; in bot matches 20 s took it from 16 to 4 per 100 kills, 30 s left 7; the skill tier is held at about 4-6 each: `tools/medal-rate.mjs`, 27 matches, COMEBACK 4.0 at 4 deaths (8.6 at 3), BLINDSIDE 5.7 at 135° (9.2 at 120°), SAVIOR 4.1);
    `SAVIOR` (team modes); `BLINDSIDE` a gun or the knife on a victim that is blind or faces away (look · way to the
    killer `< BLINDSIDE_FACING`); `NO_SCOPE` a sniper with `adsProgress < NO_SCOPE_ADS`; `HUMILIATION` the knife;
    `COMEBACK` the killer's first kill after `COMEBACK_DEATHS` or more deaths in a row; `BUZZER_BEATER` a kill in the
    live phase at most `BUZZER_BEATER_WINDOW` before `phaseEndsAt` (only a timed ending can earn it).
  - Rare: `UNKNEELED` (RISE) an elimination by the killer's own hand while it is on its knees, the one that rises it (a
    drop from the knees rises too but is no kill, so it carries no medal; a bleed-out credited to a downed dropper rises
    nothing and earns nothing); `SHUTDOWN` the victim's life streak was `SHUTDOWN_STREAK` or more; the multi-kills: each kill
    within `MULTIKILL_WINDOW` of the killer's previous one extends its chain (`chainKills`), which only a gap or the
    killer's death restarts, never a medal: `DOUBLE_KILL` at 2, `TRIPLE_KILL` 3, `QUAD_KILL` 4, `MASSACRE` 5 and every
    kill after it.
  - Not awarded: COLLATERAL (two with one bullet): `resolveShot` stops each pellet at the nearest body.
  - **The life streak** (`score.streak`, the `kill` event's `streak`) is the progression: every kill of one life
    advances it and only the player's own death (or the match's end) ends it; a kill landed after the killer's death
    advances nothing (`streak` 0). Its named step is `streakStep(streak)` (`STREAKS`, 13.6: one at every kill from 2 to
    10, then every 5th; past the top step every 5th repeats it); the steps are not bits.
  - Every medal and step the killer earns is counted in `MatchPlayer.medals` (id → count), which goes out as
    `ResultRow.medals` and into the accounts' `MatchTally.medals`; `medalXp(id)` (`MEDAL_XP` by tier) prices one for the
    progression, which decides what to pay.
- **Recon Sweep**: when a killer's streak reaches a multiple of `SWEEP_EVERY_KILLS` emit `streak`
  with `sweepUntil = time + SWEEP_DURATION·1000` (FFA: `team = 0`, only that player benefits).
  Other streak milestones emit nothing.
- **Bounty (MOST WANTED; `server/bounty.js`, every mode).** A player whose life streak (`score.streak`, kills since its
  last death) reaches `match.bountyStreak` (`BOUNTY.STREAK`, 5; 0 turns it off, a tools-only Match option) **holds the
  bounty**: one player at a time, the highest streak among the living, a tie to whoever reached that streak first
  (`MatchPlayer.streakSeq`, the match's kill order of streaks: so the holder keeps it on a tie and only a strictly higher
  streak takes it). Every change is one `bounty` event (`id` the holder now, `prev` the one before, `by`, `score`),
  emitted in `killPlayer` after the kill's own `kill` (the killfeed's order); `MatchInfo.bounty` tells a joiner. It is
  checked only at a kill, a leave and the match's end (never per tick).
  - **Ending it.** The holder's elimination ends it and pays **whoever the kill credits** (an enemy of the holder: no
    teammate is ever credited with a kill, frags spare teammates, and the payout checks `mode.isEnemy` too) `SCORE.BOUNTY` (150) on its own
    `score.score` (never the team score: kills decide matches) and one `bounties` (`XP.BOUNTY`, 6.7): `by` = that
    player, `score` = 150. A death nobody is credited with (a fall, the kill plane, its own grenade) ends it unpaid
    (`by` 0), as do leaving the match (`Match.removePlayer`), being overtaken by a higher streak (`prev` → `id`, `by` 0)
    and the result (`enterPost`, after the result rows are fixed: `id` 0, nothing paid). The next highest streak at the
    threshold takes it in the same event (`id` ≠ 0).
  - **RISE (decided 2026-11-30, the fairness of a hunted kneel).** A drop is not a death: **a downed holder keeps the
    bounty** and its streak. Its marker over the head stays (9.9: the bounty is there to be finished), but **the enemies'
    minimap pings pause while it is on its knees** (9.13: the map never leads a hunt to a player who cannot move, so the
    comeback stays a fight in sight). **A finish by hand pays the finisher; a bleed-out pays the dropper** (the
    elimination's own credit, as above); a downed holder who leaves bleeds out first, so its dropper is paid. **A rise
    keeps the bounty**: a drop from the knees leaves the streak as it was, an elimination from the knees adds one;
    nobody is paid for a rise. (tests/server-bounty; tools/rise-rate.mjs counts the bounty and the holder's own downs.)
- **`kill.dx, dz`**: unit horizontal direction from the damage source to the victim (0, 0 for
  falls).
- **Rise** (`mode: 'rise'`, `server/modes/rise.js` + `server/downs.js`; Team Deathmatch otherwise: teams,
  spawns, the team score = kills by that team (a finish is a kill; a drop is none), first to `scoreLimit`). Numbers from `RISE` (13.1),
  tuned in bot-only matches to about 25–35% of downs ending in a rise (`tools/rise-rate.mjs`, first to 50, the three maps and tiers; since the grace ends at the downed player's own first shot, 12-match screens: 1.5 / 45 / 6 rose 19.3%, 1.5 / 70 / 6 21.4%, **1.5 / 70 / 9 25.3%** (recruit 19%, regular 24%, veteran 33%), 1.5 / 100 / 10 26.2%; before that rule, 45 matches of 1.5 / 45 / 6 rose 31.4%).
  - **Going down.** In `applyDamage`, damage that takes a standing player to `health <= 0` **drops** it
    instead of killing it when the cause is a gun's body or limb hit or a blast (`dropsOnLethal`: not a
    headshot, not `knife`, not `fall` or `world`). The `hit` goes out first with `fatal: false` and
    `hp = RISE.DOWN_HEALTH`, then `down` (`id`, `by` = the attacker, its own id for its own grenade,
    `cause`, `ms` = the down timer). `downPlayerState` (5.4): on the knees, the sidearm in hand with its
    magazine, `health = DOWN_HEALTH`; `downGraceUntil = time + GRACE·1000`, `bleedAt = time +
    BLEED_OUT·1000`. A lethal headshot, the knife, a fall and the kill plane eliminate at once (`kill`).
    A drop is not a death: no `kill`, no score, no streak, no rating or challenge tick, no respawn hold, no
    death card. The damage log is kept, so the dropper earns the assist on someone else's finish.
  - **On the knees** (`PlayerState.downed`, `PFLAG.DOWNED`): the sim's rule 2a (5.4). **Grace:** until
    `downGraceUntil` nothing but `fall` / `world` damage applies (no `hit`) and the body is not a target
    (bullets pass); **the downed player's own shot ends its grace at once** (`runCmd`: `downGraceUntil = time`, as
    a shot ends a protection). **Down health:** damage past it, or **any headshot** whatever its damage, **finishes**:
    `hit` (`fatal`), `finish` (`by` = the finisher, `bleed: false`), then `kill` credited to the finisher
    (its `finishes + 1`). **No regeneration** (6.3 step 6); the idle clock stands still (6.3 downs step).
  - **Bleed-out.** At `bleedAt` the downs step emits `finish` (`bleed: true`) and `kill` credited to the
    player who dropped it (`downBy`), cause the cause of the drop. A fall or the kill plane on a downed
    body, or its own grenade, credits the dropper the same way. A dropper who has left credits nobody
    (`killer` 0); a self-inflicted drop bleeds out as a suicide (`killer` = the victim). A bleed-out is not
    a finish by hand (`finishes` unchanged).
  - **Rise.** A downed living player who **drops or eliminates any enemy by its own hand on its knees** (a
    shot, a blast, a headshot, a finish) rises at once, after that event; a bleed-out (or a fall or the kill
    plane) credited to a downed dropper does not rise it, its drop having been made earlier: `rise` (`id`, `by`
    = the enemy it was earned on, `hp`), `risePlayerState(s, RISE_HEALTH, RISE_PROTECTION)`: the primary
    drawn, `RISE_PROTECTION` of spawn-style protection that its first shot ends (5.4 rule 4); **the primary comes back as it was** (firstrun-2: its magazine kept through the down and the rise, which is no reload; a magazine the drop left empty, an empty reload under way being cut by the drop's `stopHands`, reloads by itself the moment the draw ends, 5.3 rule 6, a full one `drawTime + reloadEmptyTime` after the rise; the HUD says RELOADING from the rise, never a bare `0`, 9.13; tests/server-rise, tests/hud-widgets), and the
    server's own clock ends it too (`spawnedAt` is set so that `SPAWN_PROTECTION_CAP_MS` falls
    `RISE_PROTECTION` + 250 ms ahead). Its damage log is cleared (`rises + 1`). The rise denies the kill:
    whoever dropped it gets nothing.
  - **Leaving.** A downed player taken out of a live match (a leave, a closed socket, a bot making room for a
    joining human: every path goes through `Match.removePlayer`) bleeds out on the spot first, so its dropper
    keeps the elimination. Not after the result (a summary's removals).
  - **Match end.** A player still downed when the result is decided stays as it is: no bleed-out,
    no credit (the downs step runs only while `LIVE`, so a timer that runs out on the deciding tick changes nothing).
  - `ResultRow.rises` / `finishes` carry the tallies, and since PROTOCOL 16 `downs` (times downed), `drops` (enemies
    dropped) and `bleedOuts` (times bled out) too (0 in every other mode); the Match report's SUMMARY shows the
    times downed, the finishes and the rises in Rise only (9.12).

#### 6.4a Ammo drops

**PROTOCOL 19.** A kill by another player leaves an ammo box where the body fell, and the first
living player in reach takes one magazine of reserve for the gun in its hands. Server-owned, like
the Kill Confirmed dog tags; the simulation never sees a box.

- **Which kills.** `killPlayer` (6.4) calls `dropAmmo` when it has a `killer` (another player: no
  suicide, no `fall`, no `world`, no grenade whose owner left the match) and the mode owns a box
  list (`match.ammoDrops`, set by `ammoDropsFor(mode.id)`): Team Deathmatch, FFA, Kill Confirmed and
  RISE. Gun Game has no list: its ladder already hands out full ammo at every rung.
- **Where.** The victim's death position, at `deathDropHeight(match, state, AMMO_DROP_LIFT)` (0.12 m
  above the surface; `server/deathDrop.js`, the ledge-safe height rule the dog tags use). A death
  beyond `AMMO_DROP_CAP` (16) live boxes drops the oldest first, with its `ammoend`.
- **Collecting.** Once a tick, after the mode's own step and only while `phase === LIVE` (as the dog
  tags): a living player with an entity within `AMMO_DROP_RADIUS` (1.2 m) of the box centre,
  measured in 3D from a body point 0.9 m above the feet, takes it. The lowest id in range wins, and
  one box is taken once. The gun in the hands is the slot; the knife tops up slot 0 (the primary).
  The payout is `min(magSize, 2 × weapon.reserve − reserve[slot])` **reserve rounds** (never into the
  magazine): a box may lift a gun to twice its spawn reserve, so a player who has just spawned (a
  full reserve) still gets the magazine. At that ceiling a box adds nothing and is left for someone
  else, so a box is consumed only when it adds rounds.
- **Expiry.** A box older than `AMMO_DROP_LIFE_MS` (30 s) is removed with `ammoend`. A mid-match
  joiner receives the live boxes in `matchStart.ammoDrops` (id, x, y, z).
- **Wire.** `ammo` (19) on the drop, `ammotake` (20) with the collector, gun slot and rounds, and
  `ammoend` (21) on expiry or when the cap makes room. The client's `AMMO_DROP` event carries the
  same three actions for the instanced can (9.9); `RESUPPLY` (8) reaches the local collector alone
  and drives the HUD's ammo pulse, the kit's foley and a `+N AMMO` row in the HUD's score popups
  (`SCORE_POPUP` with 0 points, as RISE's "Dropped ..." row).

#### 6.4b Destructible props

**PROTOCOL 24.** Some props can be shot until they go up: a car, an oil drum, a generator. This is
the owner's "cars exploding on some random x amount of hits", and the count is fixed and published,
not random: a prop's own hit points (`PropDef.hp`, 13.5) and the damage a bullet does to it.

- **What a bullet does.** A bullet that hits a prop does to it `PROP_DAMAGE_SCALE` (0.4) of what it
  would do to a player: a KR-7 round (30) takes 12 off a car, so a sedan (70) takes six rounds and
  a shotgun blast one. The damage is the bullet's own damage at that distance, after the
  penetrations it went through. One pellet counts a prop once (a car has several boxes); the pellets
  of a shotgun add up.
- **In Training.** The range is the client's own authority (9.3 "Offline sessions"), and it keeps the
  props' hit points the same way: a car on the range is shot until it goes up, its wreck stops a player and
  not a bullet, and its blast is heard.
- **When it goes up.** Its hit points are gone: the prop is hollowed (`SOLID.HOLLOW`, 5.1), it makes
  its blast (`PROP_BLAST`, scaled by the prop's own `blast`), everyone hears it, and the `propblown`
  event (23) says which prop burnt, where and who set it off (the player whose shot hit it last).
  The blast hurts what is near it as a frag does, by distance and by how much of the body it can
  reach (the hollow prop does not shield it: a wreck is a shell), and a kill it makes is credited to
  that player, with the cause `prop` ("Explosion").
- **The wreck.** The burnt-out prop's solid no longer stops a bullet: it still stops a player and the
  eye, so it is cover, but a round goes through it (the owner's "wallbang"). The model stays: what is
  left is a burnt-out shell, smoking.
- **Per match.** A match has its own collision world (built per match, about a millisecond, at the
  match's start), so a car one match burnt is whole in the next, and one match on a map never bleeds
  into another.
- **Check**: `tools/killcam-check.mjs --only props` (a car is shot until it goes up in the real game,
  in a browser: the blast and its smoke are the picture, the server marks the car as burnt, and the
  client's own world is hollow - a bullet goes through the wreck, a player does not; its CI leg `props`),
  and `tests/prop-damage.test.js` (the hit points, the hollow wreck, the blast and its credit, and that a
  prop without hit points cannot be destroyed) and `tests/netplay-training-inline.test.js` (the training
  range's own authority: a car there is shot until it goes up, and its wreck is hollow).

### 6.5 Bots: lifecycle on the server

The bots module was imported once at server boot (6.1; on failure it is `null` and bots stand
still: the `think` substitute returns zero input). Match creation is therefore synchronous: the
server calls `bots.prepareBots(api)` once, then for every bot player `brain =
bots.createBotBrain(api, id, match.botDifficultyFor(id))` (kept on the MatchPlayer as `botDifficulty`). **The tier
of a bot** (`Match.botDifficultyFor`, at the moment it is seated, so a bot that backfills mid-match follows the
humans then; a bot keeps its tier for its stay): a match that is not matchmade (6.1) uses the room's
`settings.botDifficulty` (a private room's choice, a host's public room); a guided match, `recruit`; any other
matchmade match, `botDifficulty(id, room.humanRating())` of `server/accounts/rating.js`: the humans' average less
`BOT_EDGE` (50) sits between two tier marks (`BOT_RATING` recruit 800, regular 1100, veteran 1400) and that share of
the bots gets the upper tier, the rest the lower, picked per bot by its id (`id × 0.618…` mod 1 < share), so the
skill varies inside one match and a handful of bots comes close to the share. Under the recruit mark every bot is a
recruit, over the veteran mark every bot a veteran. With no rating known, `settings.botDifficulty` (regular), as
before ratings existed. The tiers themselves (`SKILLS`) are unchanged. Each tick it calls `brain.think(DT)` exactly once per bot (also while
dead), forwards every emitted `GameEvent` through `brain.onEvent(ev)` in emission order, and calls
`brain.dispose()` when the bot leaves or the match ends. A brain that throws is replaced by the
idle substitute and the error is logged once.

### 6.6 Bot module contract (`server/bots/index.js`)

```js
export const BOT_NAMES: string[]                 // >= 32 fictional callsigns, 3-12 chars, no real people or games
export function prepareBots(api: BotMatchApi): void            // starts the warm-up (nav grid). MUST return within 2 ms
export function createBotBrain(api: BotMatchApi, playerId: number, difficulty: 'recruit'|'regular'|'veteran'): BotBrain

BotBrain = {
  think(dt: number): { buttons: number, yaw: number, pitch: number, slot: 0|1|2 },   // may return the same object every call
  onEvent(ev: GameEvent): void,
  dispose(): void,
}
```

`BotMatchApi` — the ONLY view of the match a brain may use (methods are allocation-free; arrays
are reused each tick, do not retain them):

| Member | Meaning |
|---|---|
| `world: CollisionWorld`, `mapDef: MapDef`, `mode: 'tdm'\|'ffa'\|'gungame'\|'killconfirmed'` | read-only |
| `time(): number`, `tick(): number`, `phase(): number` | server ms, tick, `PHASE.*` |
| `self(id): PlayerState` | the bot's OWN full state (read-only): ammo, timers, health, position |
| `players(): BotPlayerView[]` | every entity incl. the bot itself: `{ id, team, alive, x, y, z, vx, vy, vz, yaw, pitch, crouchT, health, weaponId, protected, firing }` |
| `isEnemy(idA, idB): boolean` | per mode |
| `lineOfSight(ax, ay, az, bx, by, bz): boolean` | what an eye sees: `world.sightLine` (solids that stop bullets, and sight blockers: a bush, cloth, a sign panel, 5.1) **and** not `smokeBlocked`. Brains use it for every sight check (cover, aim); grenade arcs use `world.lineOfSight` |
| `smokeBlocked(ax, ay, az, bx, by, bz): boolean` | `segmentBlockedBySmoke(..., match.smokes, match.time)` from `shared/ballistics.js` (5.7): the same test the client uses for the crosshair and name tags |
| `canSee(fromId, toId): boolean` | eye → head, eye → chest or eye → legs has `lineOfSight` (the `zoneCenter` points of `ZONE.HEAD`, `TORSO`, `LIMB`, leaned with the target's `yaw` / `lean`); no field-of-view test (the brain applies its own FOV cone). Partial cover hides only what it covers |
| `sightMask(fromId, toId): number` | the same three tests, all of them: bit `1 << ZONE.*` set per zone in sight (0 = unseen; `canSee` is `sightMask != 0`). A brain aims only at a zone in this tick's mask: the head or the chest by habit, whichever shows when the other is hidden, the legs when nothing else does |
| `heard(id): HeardSound[]` | drained on call: sounds within earshot since the last call: `{ kind: 'gunfire'\|'explosion'\|'footstep'\|'reload'\|'bounce', x, y, z, sourceId, team, time, loudness }` (audible when distance ≤ `loudness`; gunfire uses `WeaponDef.loudness`, sprint steps 14 m, walk steps 8 m, crouch steps 0, reload 6 m, bounce 12 m, explosions `EquipmentDef.loudness`) |
| `projectiles(): Array<{ id, kind, x, y, z, vx, vy, vz, owner, team, fuseLeft }>` | live grenades |
| `smokes(): SmokeState[]` | active clouds |
| `flashedUntil(id): number` | server ms until which that bot is blind |
| `spawns(team): Spawn[]` | map spawn list (`0` = FFA) |
| `tags(): Array<{ id, x, y, z, team, victim }>` | live dog tags; an empty reused list outside Kill Confirmed. Do not retain the array or its entries |
| `random(): number` | match-seeded `[0, 1)`; brains MUST NOT use `Math.random` |

Bots act through input only: aim by returning `yaw` / `pitch`, shoot with `BUTTON.FIRE`, etc. The
server applies `recoilKick`-free cmds; a brain SHOULD add its own aim error and recoil
compensation lag so it is never perfectly accurate.

The brains choose slot 0 or 1, never the knife: their knife is `BUTTON.MELEE` (the quick melee, from
any weapon). The gun in the hands is read through `heldGunDef(self)`, which is `null` while the knife
is out (until the gun is back up). On those ticks a brain presses neither `FIRE` (the slash), `ADS`
(the stab) nor `RELOAD`.

In Kill Confirmed, a brain that is not in a fight moves to the nearest dog tag within `TAG_SEEK`
(15 m). It skips its own tag (`victim` is its id) and any tag that does not resolve to a nav node
on the main component (a ledge a player can mantle and a bot cannot climb). A tag whose route
fails is skipped for the rest of that life. An enemy tag weighs twice a friendly one. It does not
seek outside that range, while fighting, while hurt (health under 72 within 6 s of being hit),
while holding, while on a cover errand, while a cover search is active, or while hunting. A
hurt-cover run that has already finished does not keep it off tags. An enemy that appears ends a
tag errand.

In Rise (6.4), on its knees (`self.downed`) a brain asks for the sidearm (slot 1: anything else reads as a switch that
never ends and the trigger never comes), fights from where it kneels (no cover, grenade, stance or route, no
knife) and taps its trigger `DOWNED_TAP` (0.6) times as far apart as standing; with nobody to shoot it faces
where its hurt came from and reloads. Standing, **one bot of a side finishes a downed enemy** (2026-11-27,
bots-2): `pickTarget` takes a downed enemy within `FINISH_REACH` (30 m) ahead of anyone up to `FINISH_PULL`
(25 m) nearer, the one hurting it included, only when it may finish it. It may when nobody else of its side
holds the claim on the side's board (`Side.mayFinish` in `team.js`: the chosen finisher claims it; a claim lapses
`FINISH_CLAIM_MS` (700) after its holder last picked the target, and a member `FINISH_STEAL` (5 m) nearer than the
holder takes it over), no enemy on its feet has hurt it within `FINISH_HURT_MS` (1.5 s), and it is fit to walk up
(health at least `FINISH_WALK_HEALTH`, 50) or within twice its tier's `finishFrom` (below) of the downed enemy.
**MOST WANTED** (6.4 "Bounty"): `BotPlayerView.wanted` marks the bounty's holder, and `pickTarget` counts it `WANTED_PULL`
(4 m) nearer, after the RISE rules: a close call between noticed enemies goes its way, never more than sticking with
the current target (7) or answering whoever shoots at the bot (9). One subtraction per candidate: nothing else costs.
Hurt by one, the bot takes no downed enemy at all, so it turns to whoever shot it. A downed enemy that another member is finishing is
no target either, unless it is the one hurting this bot or firing at it (`firingAt`: firing, its view within 0.35 rad
of the bot): the others keep fighting, and a fight that ends on a
downed enemy left be starts no hunt of it and no watch of it from cover (`_fightOver`; cover sought for a hurt
then hides from where the hurt came from, and waits until the bot has placed that hurt: `Senses.hurt` below), nor
is a downed enemy a lead to push toward or post against (`bestLead` in `team.js`). On its knees a brain claims nothing and pulls toward a downed enemy
as before (a kill from the knees is a rise). One still in its grace is `protected` (`BotPlayerView.protected`:
it cannot be hurt, so it is neither shot nor chosen while anyone else is there); a downed enemy in reach that is
not this bot's finish is not shot at unless it shoots at this bot. A bot gives a finish up when for `FINISH_STUCK_MS`
(1 s) it has neither been able to fire (fired, aiming, between taps, reloading, switching, or holding on purpose)
nor come 0.5 m nearer (`Senses.leaveFinish`: the claim is let go, and for `FINISH_LEAVE_MS` (4 s) that enemy is no
finish of this bot's, so a team-mate may take it). **The finisher closes in** (`fight.js`):
taking up a finish drops the errand in hand (not cover); farther than its tier's `finishFrom` (`skill.js`:
recruit 6 m, regular 20 m; a veteran's is `FINISH_REACH`, so it never holds) it holds its fire and advances on a
route, running where the way allows, until it is within `finishNear` (3.5 / 14 / 30 m). It walks up only fit and
not in cover or looking for it; it stops and fires at once when the downed enemy shoots at it (a hit lately, or
firing in view: a miss counts), and after `FINISH_CLOSE_MS` (3.5 s) of closing it finishes from where it is.
Whatever the walk-up says, a gun that cannot reach from where it stands (`Gun.outranged`, in sight: a shotgun
beyond its spread), the knife in the hands or nothing left to shoot means closing in on a route, as in any fight. It
finishes standing, in bursts of at most `FINISH_BURST` (3) rounds, and a kneeling body does not move, so the
part of the aim's unsteadiness that is a distance at the target (`slop`, aim.js) is `FINISH_SLOP` (0.35) of the
tier's on any downed target. While finishing a hurt bot does not turn its back on the downed enemy to run for
cover, nor start a cover search, nor throw (`finishing`, `runsForCover` in `fight.js`). **A newcomer's first downs** (firstmin-2: the
first down is the moment the game is about, and recruits finished it more often than not): in a guided match its
human (`MatchPlayer.newcomer`, `!isBot && match.guided`; `BotPlayerView.newcomer`) on its knees gets a fair chance,
not a long wait. Its finisher holds its fire `NEWCOMER_FINISH_WAIT_MS` (0.5 s) from taking the finish up (the grace,
`RISE.GRACE`, holds everyone's before that: 2 s from the drop in all), not if the kneeling one shoots first; then it
finishes as it would anyone, except that once the newcomer has shot back at it from its knees (shot at, or firing in
view, after its grace: a shot from the knees ends the grace at once, and a hit from before the drop has aged out of
`FINISH_HURT_MS` by then) its sights keep `NEWCOMER_FINISH_SLOP` (1.5) of its tier's slop on the body (not
`FINISH_SLOP`) and it taps `NEWCOMER_FINISH_BURST` (1) round at a time for the rest of that down: a duel it can
win (`Bot.foughtId`, which brain.js ends with the down). A newcomer who freezes is finished as anyone is. Anyone else is finished as before.
Measured with `tools/rise-rate.mjs --guided` (guided matches on Drydock; a recruit bot stands in for the newcomer,
each match stopped once its first down has ended; `--passive`: the stand-in does nothing once down, a lost
first-timer), main → this, seeds 1 / 2: a newcomer who fights back (100 matches) rose 36% / 20% → 44% / 46% (bled
out 10% / 14% → 19% / 22%: a duel takes longer); a passive one (60 matches) bled out 21.7% / 20.0% → 21.7% / 20.0%,
on its knees before dying a median 4.72 / 4.37 s → 4.73 / 4.37 s. (The first cut, a 2 s wait within `finishFrom` and
the gentle sights and taps on every newcomer, rose 53% / 52% but left a passive newcomer kneeling a median 9 s, 55% /
70% bleeding out: the review.) The overall rate (12 matches, seed 1, not guided) stays in its band: 31.9% → 32.8% (31.2% in another run).
Measured with `tools/bot-audit.mjs` (the audit's seeds) and `tools/rise-rate.mjs` (30 matches, seed 1), all of bots-2 in: in
recruit Rise matches a down that bled out while an enemy shot at it for 3 s or more went from 0.146 to 0.030 a
bot-minute (22.7% → 3.1% of downs; downs a bot-minute rose by 50%), a finish from 13 shots to 5, finishes with
three or more shooters from 28.6% to 4.4%, third-party drops while finishing from 0.068 to 0.025 a bot-minute;
downs rose 25.5% → 31.0% (recruit 17.5% → 30.4%, regular 27.7% → 29.3%, veteran 29.7% → 33.1%).

**Bot feel** (2026-11-27, bots-2: what a newcomer notices about recruit bots in matches 1–3):
- **A recruit misses low** (`aim.js`, `gun.js`): an excursion of the sights' vertical unsteadiness above the aim point
  is turned below it with the tier's `lowMiss` chance (recruit 0.75, regular and veteran 0), drawn once per excursion
  (when the drifting goal crosses the aim point going up), and goes `LOW_MISS_DEPTH` (1.6) times as deep there; and its
  trigger waits while the hand is more than `triggerHigh` (recruit 1, others 0 = never) target radii above the aim
  point (`Aim.errorUp`: sights coming down onto a man from eye level pass his head first). So a recruit's stray shot
  finds the legs or the ground rather than the head: a lethal headshot eliminates at once and skips the RISE down.
  Neither applies on a downed target (a head hit there only finishes; an excursion turned low is let go). Measured (`tools/bot-audit.mjs`,
  recruit Rise cells, all of bots-2 in): headshot eliminations 24% → 8% of lethal moments, the head 15% → 5% of
  recruit hits; recruit accuracy at standing targets 7.5% → 8.8% (all shots 7.6% → 10.0%, band 6–12%; in Team
  Deathmatch over five seed sets recruits still make 5.9 eliminations a minute to regulars' 7.8).
- **Footwork** (`fight.js`): a strafe is a leg in one direction of `STRAFE_MIN_MS` (800) plus up to `STRAFE_SPAN_MS`
  (800); a new leg turns back with `STRAFE_TURN` (0.4) chance and never within `STRAFE_GAP_MS` (600) of the last
  turn (`nextLeg`). A wall or a drop where it is going turns it back only after that gap; sooner, the side-step
  stops for the rest of the leg (`wallTurn`), so a bot never bounces between two walls. A flashed bot's stagger
  walks the same legs. A bot fighting from where it stands (the STAND stance, a scoped rifle's too, not on a
  finish) takes a side-step every `STEP_EVERY_MS` (1.2 s) plus up to `STEP_SPAN_MS` (1.6 s), starting on a tick
  without a trigger press, for `STEP_MS` (0.3 s) plus up to `STEP_RAND_MS` (0.25 s), probed for the whole walk it
  takes (`sideStep`: a random side, the other, then each at half the length; none if nothing fits a ledge or a
  wall): nobody fights like a statue.
  Each tier keeps its own share of fights strafed (`strafe`).
- **Shot from somewhere it did not see** (`Senses.hurt`): a bot feels a hit at once (`attackerId`, `hurtAt`: the
  pain, the flinch, the cover it wants when low), but knows where it came from only after its tier's `hurtDelay`
  plus up to `hurtDelayRand` (recruit 0.3 + 0.2 s, regular 0.12 + 0.1 s, veteran 0), and then as a direction off by
  up to `hurtError` either way about the bot (recruit 30°, regular 12°, veteran 0) at the right distance
  (`hurtX/Y/Z`, `hurtKnownAt`). A second hit before then is placed with the first. Everything that acts on where a
  hit came from uses that and waits for it: the damage alert (the head turn, the ambush cover of `heed`), a
  crossfire's cover in a fight, the cover a fight left on a downed enemy seeks, and the facing on the knees. Hit by
  someone already in view, the hit is placed at once and exactly, and the reaction is cut short (sight, not the
  hit, places it).
- **Grenades** (`dodgeGrenades`): a bot runs only from a frag it knows of: its own; one it has seen (in its view
  cone, within `NADE_SIGHT` (30 m), a clear `lineOfSight` from its eye, and noticed with its tier's `nadeSpot`
  chance: recruit 0.5, regular 0.8, veteran 1, looked at once per frag); or one it heard bounce (a `bounce` heard,
  through the `hearing` roll, within `BOUNCE_NEAR` (2 m) of the frag in the last `BOUNCE_FRESH_MS` (0.5 s)). Known
  once, known until it goes off.

Warm-up never blocks the shared loop: `prepareBots` only starts the work. The nav grid is built in
slices of at most 2 ms, driven from the brains' `think()` calls (or a `setTimeout` chain), cached
per `mapDef.hash` so a second match on the same map costs nothing, and until it is ready a brain
runs a degraded mode (steer straight at its goal, stop at walls) instead of standing still.

### 6.7 Accounts (`server/accounts/`)

Guests and Google accounts and their progression, all computed and stored by the server. Every bit
of gameplay is free for both (the owner's ruling of 2026-11-20): peek & fire (the lean) and every
other mechanic are never behind a clock, a match count, ads, invites or money. Support is an optional
donation whose only reward is the cosmetic Supporter badge. Rule I2 holds: `server/accounts/**` imports `shared/**`, Node built-ins and
its own files. No npm package: `node:sqlite`, `node:crypto` and the global `fetch`.

| File | Exports |
|---|---|
| `server/accounts/store.js` | `openStore({ file, log }) -> Promise<Store \| null>` (`file` a path, its folder created, or `':memory:'`; `null` after one `warn` when `node:sqlite` cannot load or the file cannot open or migrate, never a throw), `class Store` (synchronous, cached statements: profiles, weapon kills, challenges, referrals, webhook events, pending support, daily counts (`bumpDaily(day, metric, n)`, `raiseDaily(day, metric, value)`, `dailyCounts(from, to)`: the funnel counters); `transaction(fn)` = `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`, nested calls inline), `loadSqlite()`. Files use WAL with `synchronous = NORMAL` (a commit is no fsync on the shared loop; durable across a process crash, the last commits can be lost on a power cut) and `busy_timeout = 100`; `savepoint(fn)` undoes only its own writes inside a running transaction; `durable(fn)` is a transaction committed with `synchronous = FULL` (then back to NORMAL), used for the Buy Me a Coffee dedupe + badge and the sign-out epoch, so a donation acknowledged to BMC survives a power cut. The one `ExperimentalWarning` Node prints when `node:sqlite` loads is filtered by its name and text (it has no code); every other warning prints. |
| `server/accounts/migrations.js` | `MIGRATIONS: {version, sql}[]`, each applied once in its own transaction and recorded in `migrations`. Append, never edit. |
| `server/accounts/tokens.js` | `loadSecret`, `newGuestId`, `signGuest` / `verifyGuest` (`g.<32 hex>.<HMAC-SHA256 base64url>`), `signSession` / `verifySession` (`s.<profileId>.<epoch>.<iatSec>.<sig>`, 180 days, at most a day ahead), `parseCookies`, `sessionCookie`, `clearSessionCookie`, `refCookie` |
| `server/accounts/google.js` | `createGoogleVerifier({ clientId, fetch, now }) -> { verify(idToken) }`, `AuthError` (`reason`: `malformed alg kid signature aud iss exp email jwks`), `JWKS_URL` |
| `server/accounts/rating.js` | the hidden skill rating, pure: `RATING`, `BOT_RATING`, `BOT_EDGE`, `expectedScore`, `playerPerformance`, `rateMatch`, `inflateRd`, `mergeRatings`, `botMix`, `botDifficulty`, `meanRating`, `pickMatch` ("Skill rating" below) |
| `server/accounts/rules.js` | `XP`, `COUNTED_MATCH_MIN_MS`, `BOTS_ONLY_XP_FACTOR`, `utcDay`, `periods`, `touchStreak`, `streakBonus`, `CHALLENGES`, `drawChallenges`, `metricValue`, `scoreMatch`, `xpForKill` (the one place a kill is priced: the medal hook), `killsXp`, `liveXp`, `guaranteedFactor`, `drawFor`, `legacyDailyDraw`, `SET_ID` |
| `server/accounts/index.js` | `createAccounts(opts)`, `createAccountsFromEnv({ env, dataDir, log })`, the `Identity` typedef |
| `server/accounts/live.js` | `tickChallenges(match, matchPlayer)` (the live step after a kill, an assist or a rise: prices new kills, ticks challenges, says a new level), `creditedKillXp(matchPlayer)`, `hasHumanCompany(match, matchPlayer)`, `qualifiesNow(match, matchPlayer)` |
| `server/accounts/funnel.js` | `FUNNEL` (the metric names), `FUNNEL_METRICS`, `PORTAL_PREFIX` (`'cg:'`), `portalMetric(metric)`, `PORTAL_METRICS`, `fromPortal(conn)`, `createFunnel({ store, wallNow, log }) -> { bump(metric, day, n), started(conn), players(n, portal) }` ("Funnel counters" below) |
| `server/accounts/support.js` | `BMC` (`HEADERS`, `GRANT_TYPES`), `verifyBmcSignature(rawBody, headers, secret)`, `parseBmcEvent(json)`, `describeDelivery(headers, json)` |
| `server/accounts/referrals.js` | `REFERRAL_CODE_LENGTH` (6), `isReferralCode(s)`, `newReferralCode(random, taken)` |
| `server/accounts/http.js` | `createAccountRoutes(accounts, { proxyTrust, production, log }) -> (req, res) => Promise<boolean>` |
| `server/accounts/testkit.js` | tests only: `googleSigner()` (a local key pair standing in for Google's JWKS), `testAccounts(overrides)` |

**Identity.** `conn.identity = { kind: 'guest'|'account', profileId, guestId }`. `profileId` 0 is a guest
with no row yet (a fresh view: level 1, challenges drawn from its guest id) or,
when the store is missing or failing, a socket nothing is saved for (degraded). A missing identity
reads as a degraded guest.

**Guest rows (I1).** A hello never writes a row. A guest's row is made by its first match that
earned something (counted, or a kill or an assist), with streak day 1, inside the match-end
transaction; every live socket of that guest adopts it (`ensureProfile` does the same on demand).
A row-less guest whose match earned nothing still gets its (empty) `progress`; nothing is written.
A guest's challenge draw is seeded with its guest id, so it is the same before and after the row
exists. `maintain()` (at startup and once a day, `startServer` starts it) removes never-played,
never-merged guest rows older than `GUEST_PRUNE_DAYS` (7) and challenge rows of periods older than
`CHALLENGE_KEEP_DAYS` (14). The gateway lets a counted address open at most `CONNECTS_PER_ADDRESS`
(60) new sockets a minute (twelve players behind one NAT fit); more are refused with HTTP 429 and
the client's reconnect back-off retries.

**Binding a socket** (the choices, and why):
- The session is an **httpOnly** cookie (`bl_session`, `SameSite=Lax`, `Path=/`, 180 days, `Secure`
  when the page is https). Script never sees it; the browser sends it on the same-origin WebSocket
  **upgrade** by itself. `handleUpgrade` reads it only when `sameOrigin(req)` holds (no `Origin`
  header, or the Origin's host is ours: `server/address.js`), so a page of another site, even a
  same-site subdomain that SameSite would let through, never plays as the account. A mismatching
  Origin never refuses the socket: it plays as a guest.
- The guest token rides `hello.guest`; the browser keeps it in localStorage. `welcome.guestToken`
  hands out a new one when the hello had none, a forged one, or one whose guest was merged.
- Binding is a few synchronous keyed SQLite statements: no network, no `await`. A guest never waits.
- Sign-in happens over HTTP and **rebinds by guest id**: every live socket whose identity has that
  guest id becomes the account in place (it keeps its room and its player) and gets a `profile`.
- The first bind of a UTC day touches the login streak of a profile with a row (yesterday → +1,
  else 1): at most one write.

**Sign-in and merge.** A Google ID token is checked against Google's JWKS (RS256, `aud` = the
client id, issuer, expiry with 60 s of skew, a verified email). The JWKS is cached for its
`Cache-Control` max-age; an unknown `kid` forces one refetch per minute. The browser's guest is merged into the account **once**: XP plus held XP,
the career stats and the weapon kills add up, streak and day fields take the larger value, the
guest's challenges are dropped and the guest row is marked `merged_into`. A new account (no finish, card or title of its own, no loadouts) takes what its guest wore and the loadouts it kept; an account that has its own keeps those. One account absorbs at most
`GUEST_MERGE_CAP` (3) guests, ever: past that the player is still signed in and its sockets rebound,
but the guest stays as it was and the reply says `mergeCapped: true`. `?devlogin=<name>`
(`POST /api/auth/dev`) makes the local account `dev:<name>`; it works only with `DEV_LOGIN=1` and never with
`NODE_ENV=production` (ruling A6: opt-in), else 404.

**Routes.** Every `POST` under `/api/auth/` needs an `Origin` header that
`sameOrigin` accepts (403), `Content-Type: application/json` (415), a body of at most 16 KiB (413),
valid JSON (400), and at most 30 requests a minute per counted address (`clientAddress`; this
machine and everyone behind an untrusted local proxy share one bucket) (429). JSON answers carry
`Cache-Control: no-store`.

| Route | Body | Answer |
|---|---|---|
| `POST /api/auth/google` | `{ credential: string ≤ 4096, guest?: string }` | 200 `{ profile, merged, mergeCapped }` + `Set-Cookie: bl_session`; 401 `{ error: <AuthError reason> }`; 503 `{ error: 'jwks' }` when Google's keys cannot be fetched (5 s timeout; the last good keys keep serving for a day after their max-age); 503 without a client id or a store |
| `POST /api/auth/dev` | `{ name, guest? }` (`sanitizeName`) | 404 in production, else as above |
| `POST /api/auth/logout` | `{}` | 204 + the cleared cookie; the account's session epoch moves on, so every older session ends |
| `GET /r/<code>` | | 302 `Location: /`, plus `Set-Cookie: bl_ref=<code>` when the code is well-formed |
| any other `/api/*` | | 404 JSON |

**Recording a match.** On the POST tick `buildMatchReport(match, wallNow())` freezes, for every
human still in the match: the tally (`MatchTally`: kills, deaths, assists, headshots, confirms, denies, best streak,
shots, hits, kills by cause, RISE's rises, and `killXp`: what `xpForKill` priced each kill at as it happened), `won` (a team mode: not a draw and its team won; FFA and Gun Game: it is the winner),
`counted` (it had a body and `endTime − max(joinedAt, liveStartedAt) ≥ COUNTED_MATCH_MIN_MS`, 120 s
of live play) and `botsOnly` (other people had a body for less than half of this player's own
`liveMs`, ruling A5; two tabs of one guest are one person; with no sample yet, whether anyone else
has a body at POST). After the tick, `recordMatch` records the whole match end in **one** transaction
(one commit), each person in its own savepoint (a failure rolls back that person alone); one
person on several sockets in the match is recorded once, from its tally with the most kills, and
each of those sockets gets the same `progress`:
`scoreMatch` (`server/accounts/rules.js`) turns the tally into XP lines, then XP, held XP, career
stats, the day of the last counted match, weapon kills and challenge progress are written, and the
player gets `progress` (`MatchProgress`) and then its `profile`. A failure for one player is logged
and the next still records; with no store nothing is recorded (one log line). A player who left
before the end is not in the report and gets nothing.

| XP line | XP | When |
|---|---|---|
| `kills` / `assists` | `killXp` (`xpForKill` per kill: 100 today) / 40 each | always |
| `win` | 500 | counted and won |
| `complete` | 250 | counted |
| `firstOfDay` | 750 | counted, not bots-only, and the player's first such match of the UTC day of the **end** time |
| `streak` | `100 × min(streakDays − 1, 6)` | with `firstOfDay` |
| `challenge` | the challenge's XP | a challenge this match completed; a guest's is paid as an account's (2026-11-29: it was **held** until sign-in, and CrazyGames, which has no sign-in, and a server without `GOOGLE_CLIENT_ID` could never bank it; `heldXp` held before then is still banked at sign-in) |
| `dailySet` | `XP.DAILY_SET` (`DAILY_SET_XP`, 1000, `shared/progression.js`) | the match that finishes the last of the day's three challenges (every daily of the draw done, one of them in this match): once a day by construction, since a challenge completes once; nothing stored for it |
| `confirms` / `denies` | 100 / 50 each | a Kill Confirmed confirm or deny (`XP.CONFIRM`, `XP.DENY`); a zero count adds no line |
| `bounty` | 250 each | a MOST WANTED bounty this player ended (`XP.BOUNTY`, `MatchTally.bounties` from `MatchPlayer.bounties`, 6.4 "Bounty"); "Bounty" / "Bounties"; a zero count adds no line |

**Bots only (rulings A1, A4, A5).** A bots-only match (other people with the player for less than
half of its live time, A5) pays every line × 0.25 (`BOTS_ONLY_XP_FACTOR`, rounded;
`MatchProgress.xpFactor` says which) and never counts for first-of-day, the streak bonus,
challenges or `humanMatches` (counted matches with other people: a career count nothing reads). A player's first `BOTS_ONLY_EXEMPT_MATCHES`
(3) counted matches lift every one of those exclusions (A4, widened): full XP, first-of-day, the
streak bonus, challenges and `humanMatches`, so a new player's first Quick Play, lost with no kill,
still pays 250 + 750 and pops level 2. It always adds to the career stats and to `matches`.

**Skill rating** (2026-11-22; `server/accounts/rating.js`). A hidden number per profile, guest and account alike,
that makes the bots and Quick Play fit the player: a new player starts against recruit bots that are beatable and
meets better bots, and closer players, as they get better. **It is never sent to a client**: not in `ProfileView`,
`MatchProgress`, `roomState` or any other message, and nothing on screen says it. Progression stays XP and level.
- **Stored** on `profiles` (migration 2, columns added only, nothing dropped or rewritten): `rating` (REAL),
  `rating_rd` (its uncertainty), `rated_matches`, `rated_day` (UTC day of the last rated match, -1 none). A new row
  starts at `RATING.START` (700, under the recruit mark) with `START_RD` (300); the migration seeds rows that had 3+
  counted matches before ratings existed at `SEED_PLAYED` (1100, the regular bots they were facing) with `SEED_RD`
  (200: surer than one rated match, far from settled). A row-less guest reads as the start.
- **Cached on the socket**: `accounts.refresh(conn)` (bind, adopt, every profile push, so after every recorded
  match) sets `conn.skill = { rating, rd, matches }` with the lobby card, from one read; `accounts.skill(identity)`
  answers the same. It is null when the server cannot know (no store, a failing one, no identity): the rooms then
  behave as if ratings did not exist (no guided match, the room's bot setting, the most-humans rule).
- **The model**: Elo with a Glicko-style certainty. On the POST tick the report freezes `rated` (the match was
  matchmade, 6.1) and `lobby`: everyone with a body at the end, bots with their tier, with kills, deaths and assists.
  Inside the match-end transaction, before any record is written, each person whose tally `counted` is rated
  against every other lobby member (bots at their tier's mark, people at their rating before the match):
  performance `p = (kills + 0.5 assists + 1) / (deaths + 1)`; the actual score against one opponent `p / (p + q)`;
  the expected `1 / (1 + 10^((r_o − r) / 400))`; the step `rd × mean(actual − expected)`, at most `MAX_STEP` (150);
  then `rd × RD_DECAY` (0.9), never under `MIN_RD` (90); `rated_day` becomes the match's day. Days since the last
  **rated** match (`rated_day`, not `lastMatchDay`, which a bots-only match never moves) first widen rd
  (`√(rd² + 15² × days)`, at most `MAX_RD` 350).
- **What never moves it** (anti-farming): a private room's match and a host's public room (not matchmade); a
  match left before its end (the leaver is not in the report); a match not counted (under two minutes of play);
  kills of teammates (there is no team damage, a suicide is a death and no kill). One person on several sockets is
  rated once, from the tally recorded.
- **Guest merge**: `mergeRatings` keeps one of the two, never a blend: an unrated guest leaves the account as it
  was; an account with nothing behind its rating (never rated, never seeded: rd `START_RD`) takes the guest's;
  otherwise the lower rd, then more rated matches, then the account's (a migrated seed beats a one-match guest).
  `rated_day` takes the later.
- **The simulation** `node tools/rating-sim.mjs` plays a new guest through the real RoomManager, report and record:
  about ten strong matches take it from 700 and all-recruit bots to the 1300s and mostly veterans; weak ones bring
  it and the bots back down.
- **Onboarding research** (2026-11-22, recalled, not re-verified): Valorant hides an MMR from the first match with a
  wide uncertainty and teaches in a short Basic Training; COD (MW 2019 onward, COD Mobile) matches on recent
  performance and COD Mobile's first matches are against bots; Apex's "orientation matches" (Season 16) put new
  players with bots and other new players for their first matches. UNKNEEL takes the real-match-with-easy-bots first
  match, contextual one-line prompts instead of a tutorial level, and a hidden rating with uncertainty.

**Challenges.** Three daily and two weekly per player, drawn from `CHALLENGES` by a generator seeded
with `<profileId>|<periodKey>` (`d<YYYY-MM-DD>`, `w<Monday's date>`; a guest's guest id for its profile id), so nothing is stored before the
first progress. A day turns at 00:00 UTC and draws **two `core` and then one `style`** daily (2026-11-29: a day anyone's play
finishes, plus one that asks for a way of playing): core = 25 kills, 8 headshot kills, 2 wins, 8 assists, **play 3 matches**, **a 5-kill streak** (max): every one moves in
any match of the default PLAY mode (Rise); style = **rise 3 times** (RISE's UNKNEELED, metric `rises`: only Rise has them), 2 knife
kills, a weapon class (AR 15, SMG 15, BR 12, shotgun 10, sniper 6), 6 sidearm kills, 2 frag kills; each pays its XP, and all three
done pays `dailySet`, **once a person a day**: the record writes the day's `SET_ID` (`daily_set`) row with it in the challenges
table (no migration; no draw holds that id), a set is never paid on a day that has one, and the guest-to-account merge carries
the guest's row for today to the account. **A ship in the middle of a UTC day loses nothing** (`drawFor`): a profile whose day
already has progress stored under the rules before 2026-11-29 keeps that day's old draw (`legacyDailyDraw`: the old uniform
draw of twelve, id for id) until 00:00 UTC; with no progress, or progress in the new draw, the new draw. A draw seen on Home but
not played is not stored, so it may change at the ship (shipping just after 00:00 UTC changes nobody's). **The day turns for
everyone at once**: at each 00:00 UTC (two seconds past it) the service pushes every live socket its profile again
(`accounts.dayTurn`, scheduled by `startMaintenance`), and every match pushes each human its profile as it takes it
(`addPlayer`), so the client never holds a past day's draw for long. A
week draws two of its seven. `sum` challenges add each match's value, `max` ones keep the best single match;
progress stops at the target. During a match, a kill, an assist or a rise (`downs.js risePlayer`) that moves one of a human's
active challenges sends it `challenge { tick }` (`server/accounts/live.js`; display only, nothing is
stored before the end), but only while the match so far qualifies under A5 (`qualifiesNow`: other
humans had a body for at least half of the player's live time so far; before the first sample,
whether one has a body now), or, for a first-3 player (A4: its challenges move even with bots only, and the guided
first matches are bots only), once its match is sure to count (`COUNTED_MATCH_MIN_MS` of live play in; progression,
2026-11-29). Otherwise a match that is bots-only from the start shows no toast. Past 00:00 UTC (the wall clock read through the
match clock from `liveXp`'s `wallAt`), a running match ticks none of the draw it began with: the record credits the new day.

**The set beat** (progression review, 2026-11-29). The server alone says the daily set: `challenge { setComplete: true }`, once a
match, after the tick that finished it, when every daily of the draw the match began in is done (before it, or by this match),
no set was paid today (`liveXp.setPaid`), the record is sure to pay in full (`guaranteedFactor` 1, as the live level), and the
match is sure to end before the day does (the record credits the day of its end). The client never infers it from its profile,
whose draw may be a past day's.

**The live level** (progression, 2026-11-29; `live.js`). At its `addPlayer` a human's match player takes `accounts.liveXp(identity)`:
its row's XP, counted matches and level (a row-less guest: 0, 0, 1). After each kill, assist or rise of that human, the XP the
match is **sure** to pay so far is `liveXp(tally, guaranteedFactor(...))`: the kill, assist, confirm and deny lines exactly as
`scoreMatch` rounds them, at the factor the record cannot fall below: 1 once company already covers half of the player's
live time plus all the live time still to come (the time left plus one presence sample: everyone leaving now could not make
it bots-only, A5), or once a first-3 player's match is sure to count (120 s of live play in, A4); else 0.25. When base XP
plus that reaches a level above the highest told, the player gets `challenge { level }`, once per level. So a level told
mid-match is never above the record's `levelAfter` for a player who stays to the end (a leaver is not recorded); the end
adds the win, the completion, the first of the day and challenges on top. A socket whose identity changes mid-match (a
sign-in) is told no more levels that match. Display only: nothing is stored before the end.

**Peek & fire is free.** Every player leans in every match, guest or account, bot or human: nothing
asks the accounts, `runCmd` never masks `LEAN_BUTTONS`, and `roomState` carries no lean flag (6.3,
4.5). Rows saved before the ruling keep their `lean_until`, `ads_watched` and `friends_spent` and
the `grants` rows already written: nothing reads or writes them any more, and no migration touches
them.

**Invite links** (`server/accounts/referrals.js`). An invite earns nothing.
- Every account gets a code at creation: 6 characters of `ROOM_CODE_ALPHABET`, drawn again on a
  collision. Its invite link is `/r/<code>`.
- `GET /r/<code>` (the raw path, case-insensitive): a well-formed code is stored in the `bl_ref`
  cookie (`HttpOnly`, `SameSite=Lax`, `Path=/`, 30 days), then 302 to `/`; anything else is a 302
  with no cookie. Whether an account owns the code is checked at sign-up, not here.
- **Sign-up.** A **new** Google account (not a dev account, never an existing one) whose `bl_ref`
  names another account gets `referredBy` once and a `referrals` row: who invited it, nothing more.
- `ReferralView` (accounts only, `null` for guests): `code` and `path`. The `bl_ref` cookie gets
  `Secure` on an https page.

**Buy Me a Coffee** (`server/accounts/support.js`, `POST /api/webhooks/bmc`).
- No Origin / JSON checks (BMC's server calls it), a loose limit of its own (`WEBHOOK_RATE`, 120 a
  minute per address, else 429); the raw body (at most 64 KiB, else 413) is read
  before any parsing, because the signature is over those exact bytes.
- No `BMC_WEBHOOK_SECRET` (or no store): 503. The signature is the hex HMAC-SHA256 of the raw bytes
  under the first of `x-signature-sha256`, `x-bmc-signature` present (`timingSafeEqual`, a length
  mismatch is false): else 401. Not JSON: 400.
- Both payload shapes are read: `{ type, live_mode, event_id, data: { supporter_email, id } }`, and
  the flat legacy `{ supporter_email, support_id, … }` (a live `coffee_purchase`). The email is
  lower-cased. A type outside `donation.created`, `membership.started`, `coffee_purchase` is 200
  `{ ok, ignored }`; in production a `live_mode: false` event is 200 `{ ok, test }`.
- Events are keyed `bmc:<type>:<id>`: one seen before (`webhook_events`) is 200 `{ ok, duplicate }` and
  changes nothing.
- **Matched:** every account whose Google email equals the supporter email gets `supporter = 1`
  (the cosmetic Supporter badge) and nothing else: no days, no access, no gameplay. **Unmatched:**
  the event is held (`pending_support`, `days` 0) and gives the badge when that email first signs in
  with Google.
- **Unconfirmed:** BMC's public docs pin neither the header nor every field. Every rejected or
  unmatched delivery logs the header names and the keys it read, never the email (a refused or
  malformed delivery at most once a minute), so the owner can confirm them with the dashboard's
  "Send test".

**Levels and unlocks.** `shared/progression.js` (5.7): levels 1–100. An account owns every unlock
up to its level, and so does a guest (its row is the server's, keyed by its signed guest token, and so is its XP): the same gates for both. A guest with no row yet (it has earned nothing, I1) owns only what it wears until its first match that earns something.

**Degraded mode.** With no store (it could not open) or a store that throws, sockets still bind
(guests with signed tokens; a valid token keeps its id), `profile.degraded` is true, nothing is
saved, sign-in answers 503, and the game plays on. Every
store call goes through one guard that logs a failing call site at most once a minute
(`accounts: <site> failed (<error>)`).

**Funnel counters** (2026-11-22; `server/accounts/funnel.js`, migration 3). Anonymous daily numbers that tell the
owner whether new players stick, with no third-party analytics. One row per UTC day (of `wallNow()`) and metric in
`daily_counts (day, metric, value)`: a day, a name and a number. **Counted, never listed**: no profile id, guest
id, name or address is stored anywhere for them, nothing goes on the wire, and no route serves them; the owner
reads them on the host with `node tools/stats.mjs [--days=14] [--data=<folder> | --db=<file>] [--json]`, which opens
the database **read-only** (never migrated, never written, safe while the server runs) and says so when a database
has no table yet.

| Metric | +1 when |
|---|---|
| `first_started` | a human's `loaded` is accepted in a match (`RoomManager.handle` → `accounts.noteMatchStart(conn)`) while its profile has no counted match (`conn.skill.matches` 0), once per person per UTC day |
| `second_started` | the same with exactly one counted match |
| `first_finished` | a person's first counted match is recorded (its `matches` goes 0 → 1), inside the match-end transaction |
| `matches_finished` | a match reaches POST with at least one human in its report, inside the match-end transaction, on the day it ends |
| `returned` | a profile with a row binds on a later UTC day than its last bind (the first bind of the day, when `touchStreak` writes and the previous `lastLoginDay` ≥ 0): once per profile per day. (A returning CrazyGames browser says its `hello` about 1.8 s into its page's boot, load-3, 7.1 step 4, so this count and the login streak now come at the boot, also for a player who leaves before Home; `peak_players` counts them seated from their Quick Play on.) A guest with no row (it earned nothing yet, I1) cannot be recognised and never counts |
| `peak_players` | the RoomManager's slow tick (twice a second) passes `accounts.notePlayers(n)`, the humans seated in rooms (lobby, match or summary); the day's row is raised (SQL `MAX`) only when `n` beats the highest this process has seen that day |

- The started counts remember who was already counted today in the process only (a set of person keys, emptied at
  UTC midnight): a restart can count a person twice that day, so they are an upper bound. With no skill known (no
  store, a failing one) nothing is counted.
- **A counter never costs a match.** Each write is its own savepoint (inside the match-end transaction too); a failure
  is caught, logged at most once a minute, never goes through the store guard and never makes `accounts.degraded`
  true (guided matches, which need `conn.skill`, stay on). Migration 3 only creates the table.
- **The CrazyGames split** (2026-11-24, for the CrazyGames market test: the owner, friends and test runs that make
  fresh guests play on the normal site). A socket whose first `hello` said `portal: 'crazygames'` (`conn.portal`, 4.2;
  `fromPortal(conn)`) is counted twice: every metric above **also** under its twin `cg:<metric>`
  (`portalMetric`, the prefix `PORTAL_PREFIX` a server constant, never a string from the wire), in the same
  `daily_counts` table (`metric` is free text: no migration), by the same rule at the same moment, so a `cg:` count
  never exceeds its plain one: `cg:first_started` / `cg:second_started` for such a socket (the once-a-day memory keeps
  the twin apart), `cg:returned` for such a socket's bind, `cg:first_finished` for a first counted match of a person
  playing on such a socket, `cg:matches_finished` for a match with at least one such human in its report, and
  `cg:peak_players` from `accounts.notePlayers(n, portal)`, `portal` the humans in rooms on such sockets (its own
  in-process peak). Nothing else knows or stores the portal: no id, no address, no profile field.
- `tools/stats.mjs` prints the table above for every player, and when any `cg:` row is in the period a second one,
  **"CrazyGames only"**, of the `cg:` twins (`--json`: `cg`, one entry per day like `days`; empty without such rows).

**Wall clock.** Accounts use `wallNow()` (2.3), never `serverNow()`.

**Environment** (read by `createAccountsFromEnv`; `main()` first loads a `.env` from the working
folder when there is one, never overriding a variable already set; `.env.example` lists them):

| Variable | Default | Use |
|---|---|---|
| `DATA_DIR` | `<repo>/data` (`/app/data` in the Docker image, a volume) | the database `breachline.db` (+ `-wal`) and `session-secret` |
| `GOOGLE_CLIENT_ID` | `''` | Google sign-in; `''` = not set up (`welcome.accounts.google` is `''`, the route answers 503) |
| `SESSION_SECRET` | generated | ≥ 32 characters; otherwise 32 random bytes (hex) are written once to `DATA_DIR/session-secret` (mode 0600), with a `warn` in production; an unwritable folder gives an in-memory secret and a `warn` |
| `BMC_WEBHOOK_SECRET` | `''` | the Buy Me a Coffee webhook secret; `''` = the webhook answers 503 |
| `BMC_PAGE_URL` | `''` | `welcome.accounts.support` |
| `DEV_LOGIN` | off | `1` turns on dev sign-in (ruling A6); ignored in production (with a `warn`) |
| `NODE_ENV` | | `production` (any case, trimmed) keeps dev sign-in off whatever `DEV_LOGIN` says, and acknowledges BMC test events without giving the badge |

---

## 7. Client architecture

### 7.1 App state machine (`core`)

`AppState`: `'boot' | 'menu' | 'lobby' | 'loading' | 'preround' | 'live' | 'postmatch' | 'disconnected'`.
"Dead" is a **sub-state of `live`** (`!ctx.game.getLocalView().alive`), not an app state.

| From | Trigger | To | What `app` does after the state change |
|---|---|---|---|
| `boot` | all subsystems initialised (boot sequence below) | `menu` | start the backdrop world load, unawaited (below) |
| `menu` | `EV.ROOM_JOINED` | `lobby`, **unless the room's `phase` is `match`**: then it stays `menu` (a Quick Play or a code joined in progress: its `matchStart` follows at once and takes it to `loading`; **PLAY never shows a lobby**) | set the address bar to `/?room=CODE` (`history.replaceState`). The address bar is never rewritten while `params.autoplay` is set or the session is offline (`ctx.session.offline`, 7.2: a `?offline=1…` deep link and Training alike), so reloading a dev URL repeats the run and Training never shows its room (`LOCAL`) or any query; nor is the portal told of Training's room (`roomJoined`, `prepareInviteLink`: 9.14) |
| `postmatch` | `EV.ROOM_JOINED` (a public PLAY AGAIN moved the player to another room) | `postmatch` (the summary stays until that match's `MATCH_INCOMING`) | the portal and the address bar follow the new room |
| `lobby` | `EV.ROOM_LEFT` with reason `left` or `kicked` | `menu` | address bar back to `/`; `ctx.params.room = null` |
| `menu` | `EV.ROOM_LEFT` with reason `left` or `kicked` (Home's CANCEL after the Quick Play's room came; a match left) | `menu` | address bar back to `/`; `ctx.params.room = null` (`portal.roomLeft()` follows every `ROOM_LEFT`, whatever the state or reason, 9.14) |
| `menu` | `EV.UI_TRAINING` (Home's TRAINING) | `menu`, until Training's match is incoming (then `loading` by the `MATCH_INCOMING` row) | **Training opens in the page** (`startTraining`; no reload, the address bar untouched). Ignored unless the session is online (`ctx.session`, 7.2), the `game` subsystem exists and it has no room. `ctx.session.begin({training: true})` (Training's own options: the authority's chunk resolves them, `game/offline.js` `TRAINING`, so the first load carries none), then `ctx.game.startOffline()` (9.3: the authority's chunk, its room and its LIVE match; its world is built by the match load). From there it is a match like any other: the loading screen, `live`, and the portal's `loadingStart` / `loadingStop` and `gameplayStart` / `gameplayStop` (9.14: Training is gameplay) |
| `loading`, `preround`, `live` in an offline session; `menu` while Training opens | `EV.UI_LEAVE_ROOM` (LEAVE TRAINING; a CrazyGames invite, 9.14) | `menu` | **Training closes in the page** (`stopTraining`, no reload): `ctx.session.end()` first, so everything the leave announces sees an online page; then `ctx.game.stopOffline()` (9.3: the authority torn down, a start still on its way never lands, its room left: `MATCH_CLOSED` takes the app to `menu` by its row, with `onMatchEnd()`, and `ROOM_LEFT` follows); a page whose socket never opened (a `?offline=1` deep link) connects now (`ctx.net.connect()`). The range's world stays as Home's backdrop, as a match's does, until the next match builds its own; Home's flyover plays as after any match. `disconnect()` (the two rows below, and a world that cannot load, 7.4) ends an offline session the same way first |
| `lobby`, `menu`, `postmatch`, `loading` | `EV.MATCH_INCOMING` | `loading` | the match load sequence (below), which ends by emitting `EV.MATCH_READY`. Coming from `postmatch`, `onMatchEnd()` runs first. In `loading` it **restarts** the sequence for the newer match: the load in progress goes stale on its `matchId` check, so ignoring the event would strand the client on the loading screen |
| `loading` | `EV.MATCH_READY` | by `ctx.game.getPhase()` **at that moment**: `LOADING` / `PREROUND` → `preround`, `LIVE` → `live`, `POST` → `postmatch` | |
| `preround` | `EV.PHASE_CHANGED` to `LIVE` | `live` | |
| `preround`, `live` | `EV.MATCH_END` | `postmatch` | release pointer lock. With Play of the Match (7.5) `game` emits it when that replay is over (the app stays `live` until then, and the HUD draws it) |
| `loading`, `preround`, `live`, `postmatch` | `EV.MATCH_CLOSED` | `lobby` if `ctx.game.getRoom()` is non-null, else `menu` | `onMatchEnd()` on every subsystem in reverse init order (only if `onMatchStart` ran for this match); release pointer lock; the world stays loaded as the backdrop; when going to `menu`: address bar back to `/`, `ctx.params.room = null` |
| `lobby`, `loading`, `preround`, `live`, `postmatch` | `EV.NET_STATUS {status:'closed', intentional:false}` | `disconnected` | if a match was active: `onMatchEnd()` first; release pointer lock. (In `menu` a lost connection only changes the status line; `net` keeps retrying. **In an offline session it changes nothing**: Training plays on and `net` keeps retrying, 9.3.) |
| any | `EV.NET_ERROR {code:'VERSION'}` | `disconnected` | as above; the overlay shows the reload message |
| `disconnected` | `EV.UI_RETURN_TO_MENU` | `menu` | `ctx.net?.connect()` (the app is the ONLY caller of `connect`) |

Anything not in the table is ignored: in particular `EV.ROOM_LEFT` changes the state only in
`lobby` (on `menu` it only puts the portal and the address back; leaving or being kicked during a match arrives as
`MATCH_CLOSED` with `getRoom() === null`, see 8.6), `ROOM_LEFT {reason:'disconnected'}` is
always ignored (the `NET_STATUS` row owns that path), and `MATCH_CLOSED` / `MATCH_READY` are
ignored in `disconnected`.

**`APP_STATE` timing.** A transition first changes the state and emits `EV.APP_STATE {state,
prev}`, then does the work of the last column (asynchronously for `boot` → `menu` and for
`loading`). So the loading screen is up while the world builds, and the menu is interactive while
its backdrop builds.

**Boot sequence** (`main.js` then `createApp()`):

1. `main.js`: import the fonts and `shared/ui/tokens.css`, `shared/ui/layers.css` statically;
   load `ui/styles/base.css` and `ui/styles/components.css` with guarded dynamic imports;
   `await` the font faces of 10.3 (`document.fonts.load`, 3 s timeout) so every `init` can rasterise
   text to canvas safely (10.3); then create the app.
2. Parse `ctx.params`, build `ctx` (`events = createEventBus()` from `shared/events.js`),
   `await initMaps()` (imports the map modules only, so `selectableMaps()` / `isMapAvailable()`
   are meaningful on the client), then initialise the subsystems in the order of 7.3.
3. Emit `EV.RESIZE` once (a canvas read before layout is 300 × 150), call `ctx.net?.connect()`
   unless the session is offline (a `?offline=1` deep link: it connects when Training is left; on CrazyGames' launch, step 4, the socket is already open or opening: a no-op),
   enter `menu` (`APP_STATE`), and hand the splash over: `window.__bootLand(mark)`
   with Home's logo mark (`.sh-home__logo .sh-logo__mark`, or null), else (no controller) fade `#boot-splash` and remove it.
   **On CrazyGames' launch** (`portal.name === 'crazygames'`, neither `params.autoplay` nor an offline session;
   firstmin-1: Home showed for ~2.7 s with live buttons and "Connecting to the server…", then jumped into the
   match by itself, under a reviewer's click) **the splash holds over Home** instead (`holdSplash`): the boot
   filled `BOOT_LAUNCH_SHARE` (0.8) of its line (`bootStep` scales its share) and `__bootProgress(BOOT_LAUNCH_SHARE, 1,
   LAUNCH_HOLD_MS)` creeps the rest while the launch goes; Home's layer (`ctx.dom.shell`) is `inert` meanwhile
   (no press, no key). The first `APP_STATE` away from `menu` (the launch's match loading, an instant-multiplayer
   lobby, an invite's room, the disconnected overlay) fades the splash `LAUNCH_FADE_MS` (240) later, once that
   screen has faded in (`__bootLand(null)`: no glide, Home is not shown); a refusal (`NET_ERROR`), a lost socket
   (`NET_STATUS` `closed`, not intentional) or `LAUNCH_HOLD_MS` (15000) without either lands it on Home as
   elsewhere, its layer live again. A hold past `LAUNCH_SAY_MS` (5000) says what it waits on, one calm line in the
   splash's note (`window.__bootSay`): `LAUNCH_LINES` "Connecting to the server…" until the socket is open, then
   "Finding a match…" (review: a Quick Play with no answer held a silent splash for 15 s). The state machine is unchanged (the app is in `menu` throughout, and the SDK's
   `loadingStop` still comes at the end of the boot); `dispose` ends a hold.
4. Backdrop: unless `params.autoplay` is set or the session is offline (a match load follows at once), start
   `loadWorld` for `params.map` if `isMapAvailable(params.map)`, else `selectableMaps()[0]`, else
   nothing. It is not awaited: the menu sits on `--bl-color-bg` until `WORLD_LOADED`, and a failed
   build (reported, not thrown) leaves the menu fully usable.
   **On CrazyGames** (`portal.name === 'crazygames'`, neither `params.autoplay` nor an offline session) there
   is no backdrop. The launch goes straight into a Quick Play (9.14), and its own map is the one built early.
   Which map that is, is decided once, right after the `net` subsystem's `init`, by whether the browser
   keeps a guest token (`ctx.net.getGuestToken()`, 9.2):
   - **A first visit** (no token): the server makes a new guest, whose Quick Play is the guided first match,
     always on the default map (6.1). As soon as the `environment` subsystem's `init` has returned (step 2,
     the subsystems after it still to come), `loadWorld(selectableMaps()[0], undefined, {share:
     WORLD_LOAD_SHARE, announceAfter: <its match load asking for its world>})` starts, unawaited (load-2); the
     socket opens right after the `net` subsystem's `init`, as a returning browser's (coldstart, 2026-11-30: its connect, `hello` and `welcome`, about 0.7 s through the public tunnel, no longer follow the boot), and the Quick Play still goes out from Home (9.14), at once when the `welcome` is already in. The match's load takes the build
     over (7.4: the same map in flight is the same build); another map (no guided room free) supersedes it.
     Its match is created only when the boot is over, so the server's load clock (`LOAD_WAIT_MS`, 6.3: a guided
     match keeps 10 s) is never spent on the boot.
   - **A returning browser** (a token: the rotation's map, a match in progress, or the guided match of a
     profile that never finished one): the Quick Play goes out **during the boot** (load-3, 2026-11-26):
     - **The socket opens as soon as `net` is up**: `ctx.net.connect()` right after the `net` subsystem's
       `init` (step 2, every other subsystem still to come), not at step 3.
     - **The launch's Quick Play** (`launchQuickPlay`, app.js) goes out the moment all of these hold: the app
       is still booting and the `game` subsystem is not yet made (so its session adopts the request when it
       wires, 9.3 `getRoomRequestCount`); the status is `'open'` (the `welcome` is in); and
       `ctx.portal.plainLaunch()` (9.14) has resolved to a plain launch (no invite, not instant multiplayer).
       No `profile` is waited for: a guest's has no name (only a Google account's does, never on CrazyGames),
       and a server without accounts sends none (its `welcome.accounts` is still an object). It sends
       `quickPlay {name, loadout}` through `ctx.net.send`: `name` is the signed-in CrazyGames username, else
       the saved callsign, else a generated `Operator-NNNN` (`sanitizeName` each; the one used is saved as the
       callsign, as `claimCallsign` would, 9.12), `loadout` the saved one (`settings.get('loadout')`). Once per socket: a socket lost during the
       boot (`NET_STATUS closed`) takes its request with it (the server lets its room go, and `net` drops its
       queued frames, 9.2), so the next socket's welcome sends it again. Otherwise (the boot over, the `game`
       subsystem already made, an invite, instant multiplayer) the launch's room is entered from Home as
       before (9.14). An invite accepted while the boot's Quick Play is out (the SDK's join listener during
       the boot) is refused `ALREADY_IN_ROOM` (left as is: rare, and the player is in a match).
     - **The early world is the map the launch's `matchStart` names** (`net.watch(S2C.MATCH_START)`, the
       frame left queued for the normal drain): `loadWorld(<that map>, undefined, {share: WORLD_LOAD_SHARE,
       announceAfter: <its match load asking for its world>})` starts, unawaited, as soon as both the map is
       named and the `environment` subsystem's `init` has returned. Nothing is built before the map is named:
       a returning player's world is never a guessed default map (nor is one built for a returning browser's
       invite or instant multiplayer). The match's load, once Home's first frame drains `roomState` and
       `matchStart`, takes it over (7.4: the same map in flight is the same build).
   A build done sooner is held, unannounced,
   until a match load has asked for its world (`announceAfter`): every subsystem listens for `WORLD_LOADED` by
   then, a build of another map is cancelled by then (never announced), and the engine does not warm-draw it
   behind Home (9.4: a world loaded during a match load is drawn by prepareScenes). It never starts once a match
   load has asked for its world (its map module came late: it would cancel that build), and the app's `dispose`
   cancels it (held, it is disposed and never announced).
   Cold, guided, on the HD 4000 laptop: time to the first `gameplayStart` 16.3 / 15.3 / 15.1 s → 14.7 /
   14.4 / 14.3 s (load-2, the default map built during the boot). Load-3, cold, the same laptop, before and
   after taken in turns (`tools/portal-qa.mjs --timing --accounts [--returning --map <id>]`): a returning
   player on Sandhaven 17.0 / 17.3 / 17.2 s → 14.5 / 14.6 / 14.5 s; on Railyard 15.0 / 14.8 s → 12.7 / 12.8 s
   (and 12.8 / 12.2 / 12.7 s more); a first visit (Drydock, guided) 13.1 / 13.4 / 13.1 s → 13.4 / 13.1 / 13.5 s, the same
   path (the runs' own spread). Of seven returning Sandhaven runs after, six took 14.2–14.6 s and one 18.4 s (a slow
   boot past the server's 15 s hold of then: it joined live). With the 20 s wait below, in a slower hour: 16.3 / 15.2 / 15.7 s,
   and before / after in turns 18.5 / 16.2 s → 14.2 / 14.7 s. A returning player's Quick Play now reaches the server about 7 s sooner:
   its `matchStart` to `loaded` was 8.2–12.0 s on this laptop (5.1–5.5 s before). A fresh room's server
   therefore waits `QUICK_LOAD_WAIT_MS` (20 s, 6.3) for a lone opener, not `LOAD_WAIT_MS`: before, past 10 s the
   pre-round began without them and past 15 s the bots were live and could score before they arrived.

`client/index.html` carries a static, inline-styled `#boot-splash` so the page is never blank while
modules download and initialise (v4, 2026-11-21). **Frame 0 is the menu's picture** (an engine still of
Drydock since firstmin-1, 1600 x 900: the first frame of its flyover, so a first visit's Home crossfades
into the same shot; re-rendered by firstmin-2 in the world's new look at ultra, 2x supersampled, frame 0 of
`tools/flyover/render.mjs drydock --pilot 0:0.04`, about 84 KB; it was an AI image of a soldier squad, the stock look of a browser shooter): an inline
placeholder of `art/menu.webp` (a 48 x 27 JPEG data URL of at most 2 KB in the inline style, no
request), sharpened by the still itself (page-relative, low priority, faded in once loaded), under a
dark veil; **the logo mark** (72 px) **and the wordmark under it** (216 px wide; firstmin-1: the loading
screen named no game), centred, inlined at build and in dev from their slots (`<!--brand:logo-mark-->`,
`<!--brand:wordmark-->`, `tools/brandSlots.mjs`: no request, no font); and **one thin line** under
them (200 x 2 px, the warm accent): **no percentage and no words**. The line is driven by the boot's
real steps — `app.bootStep(done)` passes the share done, `done / (2 + subsystem count)` (fonts and
styles, which `main.js` reports, the map modules, then one per subsystem), never less than before,
and where the next step ends to `window.__bootProgress(done, next, ms)`, the splash's inline controller,
which sends the line, by **one eased CSS transition of `transform`** (`scaleX`) over `ms` (6000 by
default), past the share done and 85 % of the way on toward where the next step ends, never to it and never
backwards: the browser runs the transition off the main thread, so the line moves while the boot's long
tasks hold the page's frames (firstmin-1: a line written each frame stood still from ~4 s to ~13.5 s of a
cold load). **A glint** runs along the line all the while (`.boot-glint`: a CSS animation of `transform`,
1.8 s, infinite, from the first frame). Under reduced motion the line steps, with no transition and no
glint. Without the controller (tests) `bootStep` sets `#boot-fill` directly. **After 8 s** one honest line, "First
visit downloads the game. After this it starts from the cache." **On a failure** (a script or style
sheet of the game's own that cannot load (its address on the page's origin: a script, a style sheet or a module preload of another origin, a portal SDK, Google sign-in, a font sheet, which an ad blocker may stop, is never a failure, since the game boots without it), a `vite:preloadError`, `main()` rejecting, or no step for
45 s, where a file still arriving counts as a step: `performance.getEntriesByType('resource')`) `window.__bootFail()` shows "Couldn't load UNKNEEL" and RETRY (the page reloads), never an
endless line; a landing after it still clears the splash (a failure said too soon never strands a game that booted). **Ready** (`window.__bootLand(mark)`, 7.1 step 3): the line fills (300 ms), the splash's mark
glides onto Home's and its wordmark onto Home's wordmark (the `.sh-logo__word` beside Home's mark; where
Home shows none, on a phone held upright, the splash's fades) (their layout positions, the entrance
transform aside; `translate` and `scale`, 420 ms, ease-out) while the picture, the line and any note fade
(400 ms) and Home's blocks enter from the left; Home's own mark and wordmark wait hidden under the glide
and show when it lands (440 ms, then the splash is removed). Reduced motion, or no mark: a 220 ms fade. The controller also warms the two
brand files Home shows (low priority) and, once its still is in, the default map's key art (`keyart/drydock.webp`, low priority; firstmin-1: the first match's loading screen, a first visit's guided match and the rotation's first map, stood on a dark ground while it downloaded). Requests before the entry module: the still and the brand
files; no style sheet, no `backdrop-filter`; the one static preload is the UI face, which `main.js`
waits for (the splash itself needs none). Its head carries the search and link-preview
metadata (title, description, canonical address, Open Graph and X card with `og-image.jpg`, a
`VideoGame` JSON-LD block, the web app manifest); absolute addresses in it are written
`__SITE_ORIGIN__/...` with `vite-ignore`, filled in by the server per request (6.1) and left
root-relative by the Vite dev server. A `<noscript>` notice after `#app` covers the splash when
JavaScript is off.

**Match load sequence** (on `MATCH_INCOMING {match}`; tagged with `match.matchId`; after every
`await` it stops silently if the app state is no longer `loading` or `ctx.game.getMatch()?.matchId`
differs):

1. `mapDef = await loadMap(match.mapId)`. If it rejects, or `mapDef.hash !== match.mapHash` (this
   client was built from different map data than the server): emit
   `EV.NET_ERROR {code:'VERSION', message}` and stop; `loaded` is never sent.
2. `await ctx.app.loadWorld(mapDef, onProgress)` (7.4); stop if it resolved `false` (superseded).
3. `onMatchStart(ctx.game.getMatch(), mapDef)` on every subsystem in init order. Players spawn only after
   MATCH_READY, so two of them put what the first frames draw into the scenes for step 4: the
   viewmodel builds the guns of the player's loadout hidden in its rig (the spawn reuses them), and
   characters hides a soldier per team (0, 1, 2) and level of detail (0, 1), holding the player's
   primary, and a name tag in the world until MATCH_READY; the soldiers then go into the pool, so the
   players who spawn take them already built and drawn once.
4. First `await ctx.fx.whenReady(FX_WAIT_MAX_MS)` (8000; coldstart: fx sets itself up beside the boot, 9.10), so its
   batches are in the scene when the warm-up is planned. Then `await ctx.engine.prepareScenes(onProgress)` (9.4), at most `MATCH_WARM_MAX_MS` (8000): every
   program the match draws with is compiled, linked and drawn once behind the loading screen, so its
   first frame builds no shader (0.8-1.2 s of it on an Intel HD 4000 before). The world build of step 2
   fills `WORLD_LOAD_SHARE` (0.85) of the Deploying line (`loadWorld(mapDef, onProgress, {share})`,
   7.4: `LOAD_PROGRESS` reads `fraction × share`), the warm-up's real progress the rest, then 1.
   Alongside, inside the same `MATCH_WARM_MAX_MS`, the knife's choreography: `ctx.viewmodel.whenKnifeReady(KNIFE_WAIT_MAX_MS)`
   (3000) resolves once the New knife's chunk is in (9.8 "The knife's motion"), or after the cap,
   when the match draws the Old knife until it comes.
5. A match joined in progress (`ctx.game.getPhase()` is `LIVE`: no pre-round takes its first frames) waits for
   `ctx.engine.warmFrames(LIVE_WARM_FRAMES)` (2 frames of the world drawn behind the loading screen: their links,
   first-draw variants and uploads), at most `LIVE_WARM_MAX_MS` (3000) (load-2 review: the longest frame of the first
   2 s of live play 850-1177 ms → 251-428 ms on the HD 4000, for about 0.7 s more loading). A fresh room's pre-round
   takes those first frames instead.
6. Emit `EV.MATCH_READY {match: ctx.game.getMatch(), mapDef}`.

The `MatchInfo` handed out in steps 3 and 4 is the **live** object `ctx.game` keeps current from
the snapshots that arrived during loading (7.3), never the stale copy of `MATCH_INCOMING`; that is
why the next state is read from `ctx.game.getPhase()`. A client that needs longer than
`LOAD_WAIT_MS + PREROUND_MS` to load (`QUICK_LOAD_WAIT_MS` + `PREROUND_MS` + `QUICK_PREROUND_MS` for the lone opener of a fresh Quick Play room, `LOAD_WAIT_MS` + ... for a guided one, 6.3) therefore lands directly in `live` (or `postmatch`, where
the shell reads `ctx.game.getResult()`).

`ctx.app` API: `getState()`, `getPrevState()`, `isInMatch()` (`loading`…`postmatch`),
`loadWorld(mapDef, onProgress?) -> Promise<boolean>`, `getLoadedMapId() -> string | null`, `isLoadingWorld() -> boolean` (a build in flight, or held unannounced: load-2), `isBuildingWorld() -> boolean` (a build in progress; one built and only held unannounced is not: polish 5, what the flyovers wait for),
`launchQuickPlaySent() -> boolean` (CrazyGames: the launch's Quick Play went out during the boot, on a socket not lost since, step 4; `game`'s session counts it as a room request of this page when it wires, 9.3),
`version` (`GAME_VERSION`). The object also carries `ctx`, `boot()`, `dispose()` and
`frame(now, hidden)`, which belong to `main.js` and the core tests only.

**Closing the tab by accident.** Crouch + forward is Ctrl+W, which closes a browser tab and
cannot be cancelled from script. While the app state is `preround` or `live` (and neither
`params.autoplay` is set nor the session offline) `app` answers `beforeunload` with
`preventDefault()`, so the browser asks before the match is lost. `C` is the crouch key that
has no such conflict; the Controls screen lists both.

### 7.2 `ctx`

One object, created by `app` before any subsystem and passed to every `init`. Fields never get
reassigned after boot except `world` / `mapDef` (replaced on world load) and a subsystem slot that
is `null` because its module failed to load.

| Field | Type | Owner | Notes |
|---|---|---|---|
| `app` | `App` | core | 7.1 |
| `events` | `EventBus` | core (the implementation is `createEventBus` from `shared/events.js`) | `on(name, fn) -> off()`, `once(name, fn) -> off()`, `off(name, fn)`, `emit(name, payload)` — synchronous, in subscription order, handler errors are caught and reported to `ctx.debug`; an unknown name throws in `on`, `once` and `emit`. (`listenerCount(name)` and `clear()` exist for core and tests only.) |
| `settings` | `SettingsStore` | core | `get(key)`, `getAll()` (copy), `defaults`; writes only via `EV.UI_SET_SETTING` (core and netplay may call `set(key, value)` directly). (`flush()` and `dispose()` are core's.) |
| `input` | `Input` | core | 9.1 |
| `debug` | `Debug` | core | `errors`, `reportError(source, err)`, `stats()`, `registerCommand(name, fn)`, `log(...)`, `frame` (THE `FrameInfo` object of the current frame, the one every `update` receives; read-only for everyone but `core` and `game`). (`exec`, `beginFrame`, `endFrame`, `setReady`, `install`, `bl` are core's.) |
| `params` | `Params` | core | parsed URL, typed by the `Params` typedef (section 3): `{ room, autoplay, map, mode, bots, botplay, cam, quality, mute, nohud, time, offline, dummies, debug }`; `cam` angles are already radians (11.1). `offline` and the offline match's options (`map`, `dummies`, `moving`, `hostile`, `knife`) are read once, to seed `session`: nobody else reads them for "is this Training" |
| `session` | `{ kind, offline, options, begin(options), end() }` (core/sessionKind.js `createSessionKind`) | core | **The one source of truth for what kind of session the page runs now** (training-inline, 2026-11-27): `kind` `'online' | 'offline'`, `offline` (a boolean), `options` (the offline match's `{ map, dummies, moving, hostile, knife }`, null online). Read at use time, never latched at init: the page can go into Training and out of it any number of times. A `?offline=1…` deep link starts offline with the URL's options; Home's TRAINING makes it offline with `{training: true}`, which the authority's chunk resolves to `TRAINING` (`game/offline.js`: `testrange`, 5 targets, moving, hostile, the knife targets). Only the app changes it: `begin(options)` (7.1 `UI_TRAINING`) and `end()` (LEAVE TRAINING) |
| `dom` | `{ app, canvas, hud, shell, overlay, dev }` | core | the elements of 10.1 |
| `net` | `Net \| null` | netplay | 9.2 |
| `game` | `Game \| null` | netplay | 9.3 — all gameplay state getters |
| `engine` | `Engine \| null` | engine | 9.4 |
| `materials` | `Materials \| null` | materials | 9.5 |
| `weaponModels` | `WeaponModels \| null` | weaponmodels | 9.6 |
| `environment` | `Environment \| null` | environment | 9.7 |
| `characters` | `Characters \| null` | characters | 9.9 |
| `viewmodel` | `Viewmodel \| null` | viewmodel | 9.8 |
| `fx` | `Fx \| null` | fx | 9.10 |
| `audio` | `Audio \| null` | audio | 9.11 |
| `hud` | `Hud \| null` | hud | 9.13 |
| `shell` | `Shell \| null` | uishell | 9.12 |
| `world` | `CollisionWorld \| null` | core (set in `loadWorld`) | the collision world of the loaded map (backdrop or match) |
| `mapDef` | `MapDef \| null` | core (set in `loadWorld`) | |

### 7.3 Subsystem lifecycle

Every object returned by a `create<Name>()` factory implements (all optional except `init`):

```js
{
  init(ctx): void | Promise<void>,        // create resources; keep ctx. May only CALL peers that precede it in the init order.
  onMatchStart(matchInfo, mapDef): void,  // a match begins for this client (world already loaded). Reset match-scoped state (exception for `game`: below).
  update(dt, frame): void,                // every rendered frame, see 7.5. frame is a reused FrameInfo.
  onMatchEnd(): void,                     // the match is over or was left. Release match-scoped resources.
  dispose(): void,                        // app teardown (dev hot reload)
}
```

**Init order** (also the `onMatchStart` order; `onMatchEnd` runs in reverse):
`net, engine, materials, weaponModels, environment, characters, viewmodel, fx, audio, game, hud, shell`.

`app` starts every subsystem download together when the app is created (`entry.load()`, rule I6), so the chunks fetch during the font wait in `main.js`. It then initialises each, in the order above, inside `try/catch`: `ctx[key] = mod.create<Name>(); await ctx[key].init(ctx)`. Between one subsystem's `init` and the next it yields a task (a `MessageChannel` message; coldstart: inits that return at once ran back to back in one task, 2 s on the HD 4000 laptop, and the world build's slices, the world asset's download and the workers' answers waited behind it). On failure (the file is missing, the import throws, `init` throws or rejects) `ctx[key] = null`, the error goes to `ctx.debug.reportError` as `${key}.init`, and boot continues. After `init`, any module may use any peer through `ctx` at any time (guarded).

**`prepare(ctx)`** (optional, a module export beside the factory; coldstart, 2026-11-30): once the `engine`'s `init` has returned, `app` calls the `prepare` of every later subsystem's module as that module arrives and before that subsystem's own `init` begins (never once it has, never awaited, a throw only reported as `${key}.prepare`). It may only start work that needs `ctx.engine` and nothing of its own instance, so it runs beside the boot instead of when its `init` comes. Today: `viewmodel` asks for both knives' chunks (9.8; asked for at its init, mid-boot, their requests were held in the page 3-5 s and a match load could reach its warm-up first), and `game` asks for CrazyGames' chunk on a CrazyGames page (9.14: its init's `import()` is the same module, so the launch's Quick Play from Home never waits on that download).

World-scoped work (ambience, prop audio emitters, minimap bake, decal reset) keys off
`EV.WORLD_LOADED {mapDef}` / `EV.WORLD_UNLOADED`, which fire for the menu backdrop as well as for
matches and always **before** `onMatchStart`. `WORLD_LOADED` means: `ctx.world` and `ctx.mapDef`
are this map's, and the environment build has finished and was not superseded (7.4). It is
never emitted for a cancelled build; it IS emitted when `buildMap` threw (the error is
reported), so consumers rely on `ctx.world` / `ctx.mapDef`, not on any mesh being present.

**`game` and match state.** From the moment it receives `matchStart`, `game` keeps the object
returned by `getMatch()` current (phase, `phaseEndsAt`, `teamScores`, `scores`, `sweeps`) and
applies every snapshot to its state: scores, smokes, sweeps, the result of a `matchEnd`, the
roster. It MUST NOT clear any of that snapshot-derived state in its own `onMatchStart` (which
runs seconds later, after the world was built); it resets match-scoped state when the *next*
`matchStart` arrives and when the match closes. `matchInfo` passed to every `onMatchStart` is
that live object.

### 7.4 `app.loadWorld(mapDef, onProgress) -> Promise<boolean>`

World builds take seconds and are time-sliced, and normal flows start a second one while the
first is still running (the menu backdrop is building when `?autoplay`, a share-link join or
Quick Play delivers a match on another map). `loadWorld` is therefore **serialised, latest
wins**, and resolves `true` only when *this* map is the loaded world:

- `app` keeps one in-flight record `{ mapId, promise, cancelled }` and `loadedMapId` = the id of
  the last world for which `WORLD_LOADED` was emitted (`ctx.app.getLoadedMapId()`; `null` while
  none is, including during a build).
- A call for the id that is **in flight** returns that same promise. A call for the id that is
  **loaded** (and nothing is in flight) resolves `true` at once: the backdrop is reused.
- Any other call sets `cancelled` on the in-flight record (if any), awaits its promise (which
  resolves `false`), and then runs the steps. If several calls queue up meanwhile, only the most
  recent one runs; the others resolve `false`.
- `opts.share` (0..1, default 1): the part of the loading line the build's progress fills (a match load
  keeps the rest for its warm-up, 7.1). `opts.announceAfter` (a promise): a build finished sooner waits
  for it before step 5 (CrazyGames' early world waits for its match load, 7.1); cancelled meanwhile, it
  is disposed and never announced. A cancel (a newer call, `cancel()`) ends that wait at once, so the next
  build never waits for the promise of one superseded (load-3: another map named during the boot builds then,
  not at the match load); a build already cancelled is not held at all.

Steps of one load:

1. If a world is loaded: emit `EV.WORLD_UNLOADED`, `ctx.environment?.current?.dispose()`,
   `loadedMapId = null`.
2. `ctx.world = createWorld(mapDef)`, `ctx.mapDef = mapDef`.
3. `ctx.engine?.setLighting(mapDef.lighting)`; `ctx.engine?.setStaticLights(mapDef.lights)`.
4. `await ctx.environment?.buildMap(mapDef, { onProgress, isCancelled })` — progress is forwarded
   as `EV.LOAD_PROGRESS {progress: 0..1, label}`; `isCancelled()` is polled by the environment at
   every yield (9.7), which then disposes its partial output and resolves `null`.
5. If cancelled: resolve `false` (no `WORLD_LOADED`; the superseding load does its own step 1 –
   nothing of the cancelled build is left in the scene). Otherwise `loadedMapId = mapDef.id`,
   emit `EV.WORLD_LOADED {mapDef}`, resolve `true`.

**A failing environment does not strand a match.** If `buildMap` throws or rejects, `app`
reports the error and carries on with step 5 as if the build had finished: the collision world
exists, so the match is playable (without its visuals) instead of stuck on the loading screen.
A missing `ctx.environment` behaves the same way. `loadWorld` itself never rejects. **Except a
world nothing can draw:** a rejection with `code: 'WORLD_UNAVAILABLE'` (the mesher chunk could not
load, twice, and the build-time assets were missing: 9.7) is reported, emits
`EV.NET_ERROR {code: 'LOAD_FAILED', message}` and resolves `false` (no `WORLD_LOADED`; a later load
of the map tries again). In a match state the app then goes to `disconnected`, whose overlay says
the map could not load and offers Reload (the shell shows no toast for it); a failed menu backdrop
is only reported (PLAY loads again).

### 7.5 Frame order (`app`, on `requestAnimationFrame`)

```
 1. debug.beginFrame(now)            dt = min((now - last) / 1000, 0.1); fill FrameInfo (now, dt, time, frame, state)
 2. input.update(frame)              latch devices, emit INPUT_ACTION edges
 3. game.update(dt, frame)           a) frame.serverTime and frame.renderTime for this frame (interpDelay, below), then
                                        drain the net queue in arrival order: room / match messages, snapshots
                                        (buffer, reconcile, decode events -> bus events, server-confirmed)
                                     b) apply mouse look + recoil recovery to the view angles
                                     c) fixed steps: acc += dt; while (acc >= DT && n < MAX_STEPS_PER_FRAME) fixedStep()
                                        (build cmd, predict with stepPlayer, emit local-predicted events); send ONE input message
                                     d) frame.alpha = acc / DT
                                     e) interpolate the local render state and the remote views
                                     f) camera rig writes ctx.engine.camera (position, quaternion, fov)
 4. engine.update(dt, frame)         quality governor, shadow rig follow, sky, light pools, shared uniforms,
                                     copy the world camera pose into viewCamera (7.6)
 5. environment.update(dt, frame)
 6. characters.update(dt, frame)
 7. viewmodel.update(dt, frame)
 8. fx.update(dt, frame)
 9. audio.update(dt, frame)
10. hud.update(dt, frame)
11. shell.update(dt, frame)
12. engine.render(dt, frame)
13. debug.endFrame()
```

Each call is wrapped in `try/catch` (errors are reported at most once per second per hook; a
hook that has thrown on 240 consecutive rendered frames is switched off and reported once more,
so a module that never recovers cannot starve the rest of the frame).
While `document.hidden`, a 100 ms timer runs steps 1–3 only, so the connection, prediction and
match state stay alive. Browsers clamp timers of hidden pages to about one per second, so a
hidden client produces only a few cmds per second; that is fine, because the server coasts a
stalled body by itself (6.3 idle steps) and the client reconciles when it returns.

**Fixed step and interpolation.** `fixedStep` (only while a local entity exists and the app state
is `preround` or `live`): `prev ← cur`; build the cmd (`seq + 1`, quantised view angles,
`rt = round(frame.renderTime)`, and
`buttons` / `slot` = `input.getButtons()` / `cmdSlot(input.getDesiredSlot())` while the predicted state is
alive and the phase is `LIVE`; `buttons = 0` when the phase is not `LIVE`; **`buttons = 0` while the
predicted state is dead, and `slot = 0` except in Gun Game, where the dead slot is the rung's slot
`cmdSlot(gunGameSlot(rung))`** — look stays free). In Gun Game an alive slot is that same rung slot, from the rung the server has told this client (`GUN_RUNG` for the local player only), not from the predicted `cur.slot`: the rung starts at 1 on `MATCH_INCOMING` when the mode is Gun Game, and returns to "not Gun Game" (the devices choose the slot) on `MATCH_CLOSED` or a match that is not Gun Game. A rung change rewrites the slot of every cmd the server has not acknowledged, because those cmds already left carrying the old slot and the server clamps them to the new one. `resetSimOut(out)`;
`stepPlayer(cur, cmd, ctx.world, DT, out)`; remember the cmd (ring of 120); translate `out` into
events with the `emitStep(out, prev, cur, ctx.world)` of `shared/simEvents.js`. If more than `DT`
remains after `MAX_STEPS_PER_FRAME` (5) steps the backlog is dropped. Rendering uses
`lerp(prev, cur, frame.alpha)` plus the reconciliation error, which decays exponentially with a
100 ms time constant and is snapped away if larger than 2 m. Vertical snaps of the step logic
(`out.stepY`: positive for a step-up, negative for the ground snap down stairs and ramps) are
not part of that error: the camera rig adds `−stepY` to an eye-height offset that decays with a
90 ms time constant, so the view glides over steps in both directions.

Why dead cmds are neutral: the server respawns a player before the client knows (one-way latency
+ up to 33 ms + a frame). Every cmd sent in that window was built while the client still
believed it was dead; with `buttons = 0` and a slot that is already what the respawn draws (`0`
outside Gun Game, the rung's slot in Gun Game) those cmds cannot walk the fresh body along the
death-camera yaw or start a switch to the weapon the player died with (which would cost a second
of unarmed swapping inside the spawn protection; on the knife rung a dead `slot = 0` is that
switch, into the lobby primary). `game` also calls `input.resetSlots()`
when it drains the local player's `kill` event, and again on its `spawn`.

**Reconciliation.** On a snapshot with `self`: discard remembered cmds with `seq <= ack`; copy
`self` into a scratch state; re-run the remaining cmds with a scratch `SimOut` (**no events are
emitted during a replay**); first copy `health` and `team` from the result into `cur` (they are
the server's alone: damage and regeneration are never predicted, so they must not count as a
divergence); if the result then differs from `cur` (`playerStatesEqual`), `cur ← result` and the
positional difference is added to the render error. Because the simulation is bit-identical on
both sides (section 5), a correction on a healthy connection means something real: a death, a
respawn, or the server having coasted a starved player (6.3). `game` registers the dev command
`game.netstats` → `{ reconciles, corrections, fields: {name: count}, last, interpDelay, ping, corrSizes }`
(`fields` counts the `PlayerState` fields that differed, `last` is the latest difference as
`field predicted -> server`, `corrSizes` the corrections of a running prediction by how far they
moved the picture: `[< 1 cm, < 10 cm, < 50 cm, ≤ 2 m, > 2 m (a snap)]`); integration checks read it, so
the netplay owner keeps it.

**Remote interpolation.** `renderTime = serverTime − interpDelay`. Each remote player is
interpolated between the two snapshots around `renderTime` (position linear, angles shortest-arc,
`lean` linear, flags / weapon / health from the older one), extrapolated at most
`MAX_EXTRAPOLATE_MS` when starved, then held (the lean holds the older snapshot's value while
coasting or starved; a fresh record starts at 0). Velocity is the finite difference of the two
snapshots. Tracer clipping and the crosshair target test `rayVsPlayer(…, v.yaw, v.lean)`: the body
as drawn, leaned or not.

`interpDelay` adapts to the connection so that interpolation always has data:
`target = clamp(downLag + 2 × (1000 / SNAPSHOT_RATE), INTERP_DELAY_MS, INTERP_DELAY_MAX_MS)` where
`downLag` is an exponentially smoothed `ctx.net.serverNow() − snapshot.time` measured when each
snapshot arrives (time constant ≈ 1 s); `interpDelay` starts at `INTERP_DELAY_MS` and moves
toward `target` by at most 5% of real time (50 ms per second), so remote motion never jumps. On
a LAN it stays at 100 ms; at 200 ms RTT it settles near 170 ms. `cmd.rt` is always
`round(frame.renderTime)`, i.e. exactly what was drawn, so lag compensation needs no change
(the server still clamps the rewind to `LAG_COMP_MAX_MS`).

**Two timelines, reconciled.** Snapshot *events* are applied when a snapshot is drained (now);
remote *poses* are drawn `interpDelay` in the past. `game` MUST bridge them so no consumer sees a
contradiction:

- **Death.** The moment `game` drains a `kill` event it sets that player's
  `RemotePlayerView.alive = false` and clears `PFLAG.ALIVE` in `view.flags`, whatever the
  interpolated snapshots say, and freezes the view at its last rendered pose.
- **Respawn.** After a `spawn` event the view stays `alive = false` until `renderTime` reaches the
  time of the snapshot that carried the spawn; from then on it is `alive = true` at the spawn
  position and yaw, interpolating only between snapshots at or after the spawn (never a lerp
  across the teleport from the corpse).
- **Projectiles.** `getProjectiles()` drops a projectile the moment its `explode` event is
  drained (9.3), so no grenade model keeps flying after its own explosion.

**Event timing.** Every decoded event carries `tick` and `time` (4.5). `game` emits bus events
while draining, in order, and gives the ones whose rhythm is audible an explicit delay instead of
quantising them to snapshot arrival: `REMOTE_FIRE` carries
`delay = (SNAPSHOT_EVERY − 1 − age) × DT` seconds (`age = snapshot.tick − ev.tick`), which
restores the true spacing of automatic fire (without it a 720 rpm rifle is heard as alternating
66 / 100 ms gaps); `LOCAL_FIRE` carries `delay = DT − shot.subTick` (5.3 rule 7). `audio` passes
`delay` to `play()`; visual consumers may ignore it (≤ 17 ms).

**Killcam** (2026-11-29: see how you died, from your killer's eyes). `game/killcam.js`, a chunk `serverEvents.js`
loads with the first online match (`g.killcam`; never in Training), and the HUD's frame (`ui/hud/killcam.js`) and
characters' roster (`entities/replayRoster.js`) are chunks of their own too: nothing of it is on the first load but
optional-chained seams. It is presentation only: it never writes the local player's angles, `frame.renderTime` or a
cmd, never sends `holdRespawn`, and **never delays the respawn**.
- **The recorder** (`game/replayRecorder.js`): `session.onSnapshot` feeds it every snapshot before its events. A ring
  of typed arrays, `RING_FRAMES` 400 frames (13.3 s at 30 Hz), of every public row and the local player's own
  `self` packed like a row (`playerFlags`, the held weapon's wire index, the health ceiled), the projectile rows, and
  a ring of `RING_EVENTS` 4096 decoded events by reference (`fire hit kill reload melee throw explode bounce spawn down
  finish rise`; `decodeSnapshot` makes fresh objects): the frames' whole 13.3 s at a full room's worst, so a DROPPED or
  bleed-out shot from the ring's oldest frames still has its subject's fire. Nothing is allocated per snapshot. **The down bookmark**: the local
  player's own `down` (time, by, `lag`), cleared by its `rise` or a spawn: a bleed-out's down is up to
  `RISE.BLEED_OUT` (9 s) before its kill.
- **The clip** (`game/replayClip.js` `chooseClip`, at the local `kill`): a list of shots `{ subject, from, to, moment,
  lag, slow, freeze, label }`. A gun, knife or headshot kill: the killer's eyes, `[T − 2.3 s, T]`, slowed into the kill
  and held on it (`killed`). A frag kill: the thrower's, from 0.4 s before its `throw` (never more than 2.73 s before the
  kill, at 1x then). RISE, a finish whose down is more than `TWO_SHOT_GAP` (1.5 s) back (`finish` with `bleed` false
  in the same snapshot): **two shots**, DROPPED `[down − 0.8 s, down + 0.2 s]` from the dropper's eyes with the down's
  `lag`, a 0.12 s cut, then FINISHED `[T − 1.1 s, T]` from the finisher's (slowed and held), 2.90 s in all; a down
  closer to the kill is one shot (`finished`); dropped by its own grenade, the finish alone. A bleed-out: the down
  `[down − 2.0 s, down + 0.4 s]` from the dropper's eyes, slowed into the down (`bled`). **None** for a `fall` or
  `world` cause, killer 0, your own hand (the death card is the short card), a killer not alive on record at the
  moment (just joined, already dead), or a shot under 0.6 s; a subject that spawned inside its window starts at its
  spawn (never a lerp across the teleport). Setting `killcam` off: none. **A panel up at the death** (the spawn swap's
  board, the Pause: `shell.getPanel()`): none (`reason` `panel`), the player is in it and a replay would play unseen behind it.
- **The timeline** (wall seconds from the drained `kill`): 0 to `LEAD` 0.55 the death camera, unchanged (the
  killer's guns and two spare soldiers are made then: `REPLAY_STATE` `lead`); then the shots are frozen out of the
  ring (copied, so the ring may move on) and the camera cuts into the subject's eye under a soft flash, its first
  frame held `CUT` 0.12 s; then the clock: 1x, `SLOW` 0.45x over the last `SLOW_SPAN` 0.35 s, a `FREEZE` 0.25 s on the
  moment (a gun kill: 2.98 s). **The replay's clock is the wall clock's own** (the frame's own timestamp, one step
  bounded to 0.25 s so a tab in the background cannot jump it): 1x is one second of the recording per second of the
  wall, on a machine that draws five frames a second as much as on one that draws sixty - the picture judders, the
  timing does not drift. Then a hard cut back to the death camera (its `death` record kept: never an ease out of the
  killer's eye) until the spawn. It ends at once at the local `spawn` (the same frame), `MATCH_END`,
  `MATCH_CLOSED`, `ROOM_LEFT`, the loadout board opening (`UI_PANEL_CHANGED` `loadout`: [L] or the death card's
  button skips it and the board takes the screen; the respawn hold is the board's as ever), or **a fresh jump press**
  (the jump key as `localPlayer` read it this step, `g.buttonsNow`: released at least once since the replay began,
  never in its first `SKIP_GUARD` 0.3 s; fire is never a skip).
- **Drawing it** (`game/replay.js`): the subject's eye from its 30 Hz rows (linear, the yaw the short way round; never
  across a step over 2 m or a death), the eye height of its crouch eased from `CROUCHED` / `DOWNED` at
  `MOVE.CROUCH_TIME`, its lean's offset; ADS eased from its flag at the gun's `adsTime`. **The hold rule**: a human's
  rows carry its kick from the cmd after a shot, so from the row before one of its own `fire` events between two rows
  the aim is held on (along its turn, at most 12 rad/s) until the shot, then eased to the next row: the crosshair is
  where the bullet went, less its spread. **Everyone else at `t − lag`** (the shot's `kill.lag` / `down.lag`, 4.5): as
  the subject saw them when it fired, so the tracer meets the body; `enemy` as the subject saw them; the victim (from
  its own `self` rows) held in its last living pose through the freeze. The grenades from the projectile rows. **The
  ghost**: a `PlayerState` rebuilt each frame from the rows and the events (the held gun or knife, ADS, a reload from its
  `reload` event to its `RELOADING` flag's end, a shell gun's start, loop and end, the bolt or pump after its shot, the
  holster before a weapon change and the draw after it, a knife swing from its strike back by `strikeDelay`, a grenade's
  cook, wind-up and recover from its `throw`), so the viewmodel's `sampleState` draws it as the local player's.
  The events of the shot are emitted as `REPLAY_EVENT` when the replay shows them: the subject's own and its hits at
  their time, everyone else's `lag` later, blasts and bounces at theirs; never a live event. While the replay plays
  the live world's shots, hits, reloads, strikes, throws, bounces and blasts are not emitted (`serverEvents`: no live
  tracer crosses it, no live sound plays), nor RISE's downs and rises (`PLAYER_DOWNED`, `PLAYER_ROSE`, the drop's
  popup), nor the local player's own late hits (`HIT_DEALT`: its frag still in the air), a kill's `SCORE_POPUP` and
  `MEDAL`s; their state still applies, and the kill feed goes on (`KILL` is emitted: audio does not confirm a kill of the
  local player's while `getReplay()` is on).
- **Getters**: `getReplay()`, `getReplayViews()`, `getViewSubject()`; `getProjectiles()`, `getScopeOverlay()` and
  `getScopeZoom()` answer for the replay while it plays (9.3). Dev: `game.killcam` plays the last clip again (its
  frozen copy, alive too). Check: `tools/killcam-check.mjs` (12).
- **The deaths of the replay** (both kinds): a body it draws dies when the replay shows its `kill` (`shownAt`: the
  subject's own at its time, anyone else's `lag` later), never when its rows say so: `REPLAY_EVENT` `kill` makes it fall
  (characters' replay corpses, 9.9) and `otherViews` draws it dead from then until its next `spawn`. The held victim
  (the local player in a killcam, the moment's last victim in Play of the Match) never falls.

**Play of the Match** (2026-11-30: the match's best moment from its player's eyes, before the Debrief). The killcam's
player with `kind` `'potm'`; the choice is `game/potm.js` (pure), fed every snapshot right after the recorder
(`killcam.record`), in the killcam's chunk. Nothing new is sent: **every client chooses the same moment from the same
event stream** (the server packs every event once for every recipient, 4.5), with the points of `POTM` (13.1, hashed into
`BUILD_ID`, so two builds that play together score alike; `POTM.REVISION` is bumped when the scoring code changes alone).
- **A moment** is one player's **chain of takedowns**: a `kill` it is credited with (`killer` not 0, not the victim,
  `streak` over 0: never a kill scored after its killer died) or RISE's `down` it made (`by`), each within
  `MULTIKILL_WINDOW` (4 s) of the one before and `POTM.CHAIN_SPAN` (5 s) of the first; the player's own death ends it.
  Each enemy counts once (a drop and its finish by the same hand are one takedown); finishing an enemy someone else
  dropped is a cleanup (`CLEANUP`, no count); a bleed-out's credit (`finish` with `bleed`) is nothing.
- **Points** (integers): `TAKEDOWN` each, the multi bonus by the count (`DOUBLE`, `TRIPLE`, `QUAD`, `FIVE`, `MORE` per one
  past five), `HEADSHOT` (a kill's `headshot`, a drop's `hit` on the head), `LONGSHOT` (`LONGSHOT_DISTANCE` and over: a
  kill's `dist`, a drop's hit from its shooter), `KNIFE`, `RISE` per `rise` in the chain (a takedown made from the knees:
  RISE's comeback), `BOUNTY` per MOST WANTED bounty ended (a `bounty` event with `by` and `prev`, once that event exists:
  the scorer is a table by event type and the recorder keeps `bounty` already), `CLUTCH` once for a kill with
  `killerHp` at most `CLUTCH_HP`, `DECIDER` for the chain holding the match's last `kill` when it won the match on its
  score limit (`MatchResult.reason` `'score'`, the killer on the winning side; never in Kill Confirmed, whose score is its confirms), `REVENGE` per kill with that medal.
  **The best** is the highest score, then the earlier moment (its last takedown's `tick`), then the lower id: a total
  order. A chain is scored when it closes (by the stream's own time: a snapshot past its window, its player's death, or the
  match's end, which closes every open chain after giving the deciding kill its bonus).
- **Kept as it happens, in a fixed budget**: one saved slot. A chain that becomes the best has its window copied out of
  the recorder's ring at once (the ring's 13.3 s hold its `MAX_SPAN` + the largest `lag` + the 4 s close): its frames into
  a track of `POTM_FRAMES` (210 frames: 151.6 KB of typed arrays), at most `POTM_EVENTS` (2,600) of its decoded events
  by reference (the newest kept), and who was who then (name, team, camo: the star may have left by the end). A better
  moment overwrites it; nothing grows with the match. The replay plays from a second store of the same size
  (`createShotStore(POTM_FRAMES)`, made at the first Play of the Match): 303 KB in all, plus the events.
- **The window**: from the chain's first takedown less `LEAD_IN` (1.0 s), but at least `MIN_SPAN` (3.4 s) and at most
  `MAX_SPAN` (4.9 s) of server time before the moment (its last takedown), from where its player is on record alive
  (a spawn inside it starts it there); everyone else drawn `lag` behind (the last takedown's `lag`), as a killcam.
- **Only the whole match**: a client plays none (and `MATCH_END` comes at once, as before) unless it saw the match from
  before `LIVE` (its first snapshot in `LOADING` or `PREROUND`), every snapshot since (ticks never more than
  `SNAPSHOT_EVERY` apart), and its tally of kills, drops and rises per player equals `MatchResult.rows` (`reason`
  `incomplete` or `mismatch`): a late joiner, a reconnect or a chunk that came late plays none rather than another
  moment. Nor when the slot does not hold exactly the best moment from its window's start (`missing`: never a lesser one
  instead), nobody took anybody down (`none`), a panel is up at the end (`panel`), or in an offline session.
- **The timeline** (`POTM_SHOW`, client presentation; from `session.onMatchEnd` -> `killcam.matchEnd(result, emit)`):
  `BEAT` 0.4 s of the live world as it stands (the last kill lands); then **the title card** (the HUD's, black, in over
  `TITLE_IN` 0.15 s): the match's outcome in its big word (`VICTORY`, `DEFEAT` or `DRAW`, from `MATCH_RESULT`), the
  feature's title above it, the star's name and the moment's words below; `REPLAY_STATE` `lead` is emitted once it is
  opaque, and what the replay draws is made under it
  (the star's guns in its camo, its scope glass, the knife and frag, the spare soldiers: one a frame); the card holds
  `TITLE` (0.5 s) at least, until every promise the lead's consumers put in its `wait` list has settled and
  `WARM_FRAMES` (4) frames more are drawn (the warm draw's), but never past `WARM_MAX` (2 s); then the killcam's cut (the
  soft flash, its first frame held `CUT`), the replay at 1x, slowed into the moment (`SLOW` over `SLOW_SPAN`), and **held
  on it** `HOLD` (1.6 s) with the last victim standing, its last `OUTRO` (0.55 s) fading to black (`getReplay().outro`).
  Its wall length: 5.43 s (a 3.4 s window) to 6.93 s (4.9 s). Then `REPLAY_STATE` `end` and **`MATCH_END`, held back
  until now**: the app goes to `postmatch` (7.1) and the Debrief comes as ever (Play again, Main menu; nothing is
  started or queued).
- **It ends** at its end (`done`), a skip (`skip`: a fresh jump-key press as the killcam's, after `SKIP_GUARD` of the
  replay; with the pointer free the HUD's `UI_SKIP_REPLAY`: the jump key, Enter or a tap on its frame), a panel opened
  (`panel`, the Pause), a new match announced (`session.beginMatch` -> `flush`), or `MAX_WALL` (12 s) of the wall clock
  since the match's end (`late`: a machine that cannot keep up never holds the Debrief back longer; the most it takes
  where frames keep up is under 10 s): each emits `MATCH_END` once, at once. **The cap never cuts the held moment**: the
  kill the player came to see is always seen whole, and a replay that played out ends `done`, never `late`. A match or
  room that goes away under it (`MATCH_CLOSED`, `ROOM_LEFT`, no match) ends it with no `MATCH_END` (`abort`: there is no
  Debrief to go to). A killcam under way at the end gives way to it. The local player's loadout key does nothing during
  it (the HUD).
- **Audio**: the moment's own sounds start with it: at `MATCH_RESULT` (the result is known, before the replay) the
  outcome's music swells in (the victory / defeat track, 9.11) and the outcome's sting lands with it
  (`sting:victory` / `sting:defeat` / `sting:draw`, the hit at the win); then the live world under the beat and the
  card, and the replay's own recorded game audio as a killcam's (the world's muffle open). `MATCH_END` comes when the
  replay is over, and brings the Debrief.
- **Check**: `tools/killcam-check.mjs --only potm` (a bot's triple ends a TDM match on its score limit: the card, the
  replay from its eyes, the last victim's body drawn and the crosshair on it, no program linked on a frame of it, the app
  `live` until it is over, then the Debrief; its CI leg `potm`) and `--only potm-rise` (RISE's comeback: dropped, it drops
  its dropper from its knees, drops another, finishes the first); `--video` films either with the page's own audio.
  The server's rooms draw with a **seeded** dice (`--seed <n>`, the server's own dice without it): the room code, the
  bot names and the match's seed come from it, so the same match is staged every time, two builds are compared on the same
  clip, and a run can be repeated for the same pictures. The frame-cost check's control is the frames the **spectator
  camera** drew in the same fight (the same world, the same bots, the same moment), not the local player's first-person
  frames: fifty frames of one player standing still are not what a clip with more in it is measured against.

**The outcome moment** (2026-12-07: the end of the match, for every player). The killcam's player with `kind`
`'finale'`; the card's words are `game/outcomeMoment.js` (pure), the camera is the rig's `'finale'` mode. The Play
of the Match comes first (every client plays the same moment); **then the outcome moment, for every client**:
before, the match ended in a cut from the last frame to the Debrief's summary.
- **When**: the match's end (`session.onMatchEnd` -> `killcam.matchEnd(result, emit, outcome)`). A client with a Play
  of the Match plays it first, and the outcome moment follows it when the replay played out (`done`). A client with
  none (`none`, `missing`, `incomplete`, `mismatch`: a late joiner, a reconnect, a chunk that came late) goes
  straight to the outcome moment. A skip of the Play of the Match, a panel up at the end (`panel`) or an offline
  session plays none: the Debrief comes at once, as ever.
- **The card** (the HUD's, over the world, not a black screen): `MATCH COMPLETE` in the brass label capitals, the
  outcome's big word (`VICTORY`, `DEFEAT` or `DRAW`), a short brass rule, the match's score below it (the Debrief's
  own line: the teams' score in team modes, else your place in the field) and the match's best under that
  (`MVP`, the name, the kills). The score line is `debriefScore`'s own (the shell's), and a test holds the two
  against each other, so the card and the Debrief never disagree.
- **The camera**: the map's own flight (the one the menu flies, 7.6), cut to the shot nearest the player and
  drifting slowly over the frozen battlefield (`FINALE_DRIFT` 2.2 m/s, the cinematic FOV). The world is frozen: the
  server stopped the match, so this is a held frame, not a live one. The lens draws in while the time is bent
  (`FINALE_FOV` 42 against the cinematic 50) and opens as it comes back.
- **The slow-motion beat** (2026-12-07): the world bends time for the card, then runs on. `client/src/game/slowmo.js`
  is the shape of it (pure, no clock of its own): `SLOWMO` = `RATE` 0.32, `IN` 0.3 s, `HOLD` 1.2 s, `OUT` 0.65 s
  (`SLOWMO_LENGTH` 2.1 s: the world is back at its own speed before the card fades to black). `timeScaleAt(t)` is the factor the **presentation** runs on:
  the game publishes it on the frame (`frame.scale`, 1 outside the moment), and the app's presentation steps (the
  environment, the characters, the viewmodel, the effects) take their time on it, so the world's own animation, the
  last body's fall and the drifting smoke slow with the picture. The **simulation** never sees it: the server's clock
  is the real one and the shared sim is untouched. The camera drifts on the bent clock and its sway with it; the HUD's
  card dims the scene under it (`--hud-kc-slow`, the bend's amount); the audio's own sounds run at the world's own
  speed: the loop strips (the beds, the room tone, the props) glide to it and the drop-in track and the reactive
  music follow it on their elements, so the wind, the room and the music bend down in pitch with the picture.
- **Its clock**: `BEAT` (2.6 s) of card, the last `OUTRO` (0.5 s) of it fading to black; then `MATCH_END`, held back
  until now: the app goes to `postmatch` (7.1) and the Debrief comes as ever. A fresh jump-key press skips it
  (`skip`, the killcam's own gate); `MAX_WALL` (5 s) of the wall clock ends it (`late`). A new match announced
  (`session.beginMatch` -> `flush`) gives way. Each emits `MATCH_END` once, at once.
- **Audio**: the outcome's sting and its music came at `MATCH_RESULT` (the Play of the Match's), under the card:
  the moment is the picture they land on.
- **Check**: `tests/netplay-outcome-moment.test.js` (6: the card is up and the Debrief waits, the time bends and
  comes back, the score line is the Debrief's own, a jump press skips it, a panel and the training range play none),
  `tests/slowmo.test.js` (3: the shape of the bend).

### 7.6 Camera ownership

`ctx.engine` creates `engine.camera` (world, `PerspectiveCamera`, near 0.05, far 800) and
`engine.viewCamera` (first-person layer, near 0.01, far 10). **`game/cameraRig.js` is the only
writer of `engine.camera`** (position, quaternion with order `'YXZ'`, `fov`, then
`updateProjectionMatrix()`), in every app state. One fallback: when `ctx.game` is `null` (the
netplay module is missing or failed) `app` itself writes `engine.camera` once per frame from
`ctx.params.cam`, else from `ctx.mapDef.cinematic[0]`, so `/?map=<id>&cam=…` still shows a world
for the engine, environment and map owners.

**First-person layer frame.** `engine.viewScene` uses **world coordinates**. `engine` adds
`viewCamera` to `viewScene` in `init` and, in `engine.update` (frame step 4, after the camera rig
ran), copies `engine.camera`'s world position and quaternion into `viewCamera` (and updates its
world matrix); `viewCamera` keeps its own `fov`, `near` and `far`. The viewmodel rig is a child of
`viewCamera`, so it follows the view while the sun direction and any world-space light in
`viewScene` stay correct without per-frame counter-rotation; its studio environment is the one
thing turned with the camera (`viewScene.environmentRotation`, 9.4). Nobody else
writes `viewCamera`'s transform. Modes of the world camera:

| Mode (`ctx.game.getCameraMode()`) | When | Behaviour |
|---|---|---|
| `'cinematic'` | `menu`, `lobby`, `loading`, `postmatch`, or no world | slow drift along `mapDef.cinematic` (Catmull-Rom through the shots, ~40 s loop), gentle sway. For renders that must loop (`tools/flyover`), `game.flyover phase lapSeconds` pins it to that phase of its lap with a sway that closes over the lap (`cinematicSwayLoop`: each channel's pace rounded to whole noise cells per lap, so phase 1 is phase 0); `game.flyover off` hands it back to the clock |
| `'first'` | local player alive | eye position (the leaned sim eye: `leanOffset` of each state from its own yaw, lerped between the two, so at `alpha = 1` it is `getEyePos(cur)` plus the crouch easing and step smoothing) + view angles, roll += `leanRoll(view.lean)` (the viewmodel is head-locked and rolls with it, plus its own peek cant, 9.8) + step smoothing, head bob with a footfall impact on each local `FOOTSTEP` (by gait), landing dip (with the fall speed, at most 0.22 m), recoil punch, damage flinch, explosion shake, knife kick; `fov = adsFov(verticalFov(settings.fov), def, adsProgress, zoom)` with `zoom = game.getScopeZoom()` (the chosen lens step, else `def.adsZoom`), except on a `scopeOverlay` gun, whose world `fov` is the hip FOV `verticalFov(settings.fov)` (both × the cosmetic kicks): its zoom is the scope lens's alone. Every frame the scope is up the rig arms `engine.setScopeLens(scopeAlpha(getScopeOverlay(), feel), LocalView.scopeFov)` (9.4; the overlay itself in Classic, see Aim feel below); no other mode arms it, so death, a switch or the free camera ends the lens that frame |
| `'death'` | local player dead | **the first frame is already outside the body** (firstrun-2: the eye is inside the corpse that takes the player's place): `DEATH_START` (1.2 m, less where the reach is shorter) along the pull-back line chosen below, never in the eye; the view stops being first person on that same frame (`LocalView.firstPerson` false: no viewmodel). From there it eases over 0.6 s out to a third-person position 3 m behind and 1.5 m above the ground the body lies on (straight behind the way the player faced, else the nearest of eight directions with room, each pulled in until it has 0.2 m of air on every side, never closer than 0.4 m; firstrun-2: **a clear view first**, the nearest direction with room whose camera place also has `DEATH_CLEAR` (0.6 m) of open air all round and sees (`world.sightLine`) the ground `DEATH_FRAME` (1 m) either side of the body, so it never sits with half the frame a wall at grazing range, nor behind a wall end that cuts across the frame, when a side is open; else the nearest with room; else the longest reach), then turns to look at the killer **only while the killer is in sight** (`world.sightLine` from the camera to the killer's chest, and the killer more than 1.5 m from the lens across the ground, every 4th frame, the turn eased in and out at 3/s): a killer behind a wall leaves it on the body, never on the wall, and a killer who walks through it (not drawn there) does not whip it round; collision-checked with `world.raycast(RAY.OBJECT)` (player clips do not stop it). A soldier whose body comes within about 0.7 m of it is not drawn (9.9, `NEAR_LENS`) |
| `'replay'` | the killcam plays (7.5 "Killcam"), `preround` / `live`: a sub-mode of the death | the subject's eye (`g.killcam.cameraPose`): its position, yaw and pitch, its lean's roll, the FOV this player's own settings give its gun and ADS (`adsFov` at the zoom step chosen for the gun; the hip FOV for a scope gun, whose lens is armed as in play, `engine.setScopeLens`). Back to `'death'` the death record is not re-seeded: a hard cut |
| `'free'` | `?cam=` or `ctx.game.setFreeCamera(pose)` | fixed pose |

`engine` only updates `aspect` on resize (both cameras). The `viewmodel` is the only writer of
`engine.viewCamera.fov`. `game.init` applies `ctx.params.cam` through `setFreeCamera`.

**Knife camera** (2026-11-23). The New knife (9.8, what every match draws) never
kicks or nudges the camera: both are punches (a jump of the camera's speed), and the owner's "sudden
push" was partly them (tests/viewmodel-knife-arc: a hit adds nothing to the camera, nothing pitches,
at most 15°/s and 1 000°/s²). Each swing of the local player only turns the head slightly with the
blade's arc, from its `LOCAL_MELEE` `'start'` (`meleeFeel` `onStart`, `cameraFeel.arc(rollDeg,
yawDeg)`, `knifeArcCamera`): 0.35° of roll and 0.08° of yaw (a hair of yaw with the roll, though the
brief of 2026-11-23 named roll; well inside the aim rule's yaw bound) the way the blade crosses the view for a
slash or V with the knife in the hands (the chain's side, below), 0.15° of roll for the overhand stab,
no pitch ever; over the swing's own time on smootherstep curves (`knifeArcEnvelope`,
`KNIFE_ARC_CURVE` for the slash, from its timing: up from nothing as its drive begins, 0.12 s, the
most at 0.25 s, just after the contact, gone by 0.58 s, before the next held slash;
`KNIFE_ARC_CURVE_OTHER` for the stab and V, as before: from 0.02 s, the most at 0.15 s, gone by 0.48 s), a turn still showing handed over to the next one smoothly over
0.12 s. A strike and the server's answer move nothing; the strike's own guess (below) still feeds the
viewmodel's hit-stop and the sound. V from a gun (the left hand's quick melee) is a swing of the knife
too: under New it gets this turn with its arc (left to right) and the eased hit-stop (9.8), never a
kick; its first-person track is unchanged. The Old knife (the tests' and dev tools' only: 9.3 "Knife targets") keeps the kick and the nudge:

**Knife kick** (the Old knife). When the local player's knife strike lands (a body or the world, while in first
person), `game` kicks the camera (`cameraFeel.kick(pitchDeg, yawDeg)`): 1.2° up and 0.6° sideways
the way the blade travelled (`knifeKickYaw(kind, knifeInHands, side)`: left for the forehand slash
and for the quick melee with the knife in the hands on that side, right for the backhand and for
the quick melee from a gun, none for the stab), a critically damped spring that
peaks about 38 ms after the hit and is gone within the slash's swing. It comes from **the strike's
own guess** (`game/meleeFeel.js`): at the predicted strike `game` runs the server's rule
(`meleeTarget` against the interpolated enemies that are alive and not spawn-protected, else a
raycast of the world along the aim, within the attack's reach; nothing at all in `PHASE.POST`) and
kicks at once; the guess rides on `LOCAL_MELEE` `'strike'` as `hit` for
the viewmodel's hit-stop (9.8), and with the world's `surface` (`strikeSurface()`) for the sound of
the hit (9.11), which plays at once too. The authoritative `melee` event kicks only when the guess did not,
once per swing, about that swing (same `kind`, and only once that swing has struck: before its
`'strike'` an answer is an earlier swing's, e.g. slash N of a held chain answered after slash N + 1
began) and while it is still on; a later answer kicks nothing. A wrong guess costs one cosmetic kick, nothing else. It is the one cosmetic layer
besides a close blast that goes past the aim rule's pitch / yaw bounds: no shot can leave during
a swing, and it has settled before the knife can strike again. A miss kicks nothing.

**Knife swing nudge** (the Old knife) **and side.** Every strike of the local player's Old knife, hit or miss, also nudges
the camera the way the blade goes (`cameraFeel.swing(rollDeg, yawDeg, pitchDeg)` on the kick's
springs, from `meleeFeel.js` `knifeSwingNudge`): 0.7° of roll and 0.18° of yaw toward the blade's
travel for a cut, a 0.3° dip of pitch for a stab; never more than `SWING_NUDGE_MAX` = 0.8° on any
axis. Mostly roll, which leaves the crosshair where it is (the calm of Steady); a hit adds the kick
above. Which way a cut goes is the **chain**'s (`game/knifeChain.js`, latched by `meleeFeel` at
each `LOCAL_MELEE` `'start'` from that tick's cmd `seq`; `game.getKnifeSide()`): a slash, or the
quick melee with the knife in the hands, that starts within `CHAIN_WINDOW` (the slash's cooldown
+ 0.15 s, 0.75 s) of a forehand's start is a **backhand** (`KNIFE_BACKHAND` = 1, low left to high
right); anything else, a stab or the quick melee from a gun in between, or a longer pause, is a
**forehand** (`KNIFE_FOREHAND` = 0, high right to low left). Two starts closer than 0.3 s are
the same swing reported again. View and camera only: never sent, never in
`PlayerState`, never read by the sim, the server or the bots (`tests/netplay-knife-identity`:
for the same inputs the bytes sent, the aim, the prediction, the server's state and every
melee / hit / kill are those of main before this, 2120635, and the drawn camera is not).

**Reload nudge.** On the beats of the P9's and the Judge's first-person reloads (9.8), the drawn
camera gets a small nudge, `cameraFeel.reload(rollDeg, down)`: a roll on a spring of its own (clamped at
run time to `RELOAD_NUDGE_MAX`) and a
dip of the head of a few millimetres on the landing's, **never pitch or yaw** (a reload ends when the
trigger is pulled after the insert, 5.3, so a nudge may still be live when a shot leaves). P9: the
magazine dropping 0.22°, seating -0.45° and 5 mm, the slide going home (empty) 0.4°; Judge: the
cylinder out -0.22°, the ejector rod 0.3°, the loader's rounds in 0.25°, the cylinder shut -0.5°;
`RELOAD_NUDGE_MAX` = 0.6° of roll however they stack. `game/reloadFeel.js` reads the predicted
state after each fixed step (`onStep(prev, cur, weaponId)`) and nudges for every beat the reload's
timer crossed in it, so the seat lands on the sim's insert tick and a cut reload nudges no further;
first person only; the beats are a copy of the view's as shares of A and D (the game may not import
the view), held together with them by `tests/netplay-reload-feel`. Camera only: never written to
the state, never sent (`tests/netplay-reload-identity`: for the same inputs, the bytes sent, the
aim, the prediction with every ammo count and reload timer, the server's state and every event are
those of main before this, 7919bd8, and the drawn camera differs only from the first reload on).

**Aim feel** (`shared/aimFeel.js`, setting `aimFeel`, Settings > Mouse & Aim > Aim feel: Classic / Steady).
How a shot and the sniper scope are **drawn**, one choice per player,
read at use time, so a change applies at once, mid-match, with no reload. **Steady is the default**
(2026-11-22, after the owner's A/B: "heads and body shots are actually hitting"; settings version 4
sets it once for every older record, 9.1 `ctx.settings`). Classic is the game as it first shipped.
Steady is calmer while aiming. The F8 A/B key of the comparison is gone. **Display only**: the aim kick (`recoilKick`,
`aim.js`) and with it the view angles a cmd carries, the spread, ADS, the sim, the server, the wire,
`PROTOCOL` and `BUILD_ID` are the same in both, so the same inputs send the same bytes and the
bullets are identical (tests/netplay-aimfeel: input messages, view angles, prediction, server state
and every pellet compared bit for bit, aimed sprays, scoped shots, a feel flipped mid-burst). The
one thing the lens changes is how far the mouse turns the view while scoped: `lookScale` follows
the lens as drawn (its zoom step and `scopeAlpha`), exactly as Classic's own 4×/6×/8×/10× steps do,
so the picture under the crosshair moves at the same speed in both. Every Steady value is scaled
by the ADS progress, so at the hip the two are the same.

| | Classic | Steady |
|---|---|---|
| Longbow lens steps / default (`lensStepsFor`; `WeaponDef` untouched) | 4, 6, 8, 10× / 8× | **3.3, 7× / 3.3×** |
| Lens start (`scopeOverlayFor`: `smoothstep(from, 1, adsProgress)`) | from 0.7 (`SCOPE_IN_FROM`) | **from 0.5** |
| Lens, scope HUD body, top fade, mouse blend, name tags (`scopeAlpha`) | the overlay | **min(1, 2 × overlay)**: opaque before the rifle hides at overlay 0.5 |
| Full-screen black blink of the scope HUD (`scopeBlink`) | 0.9 × (1 − \|2 × overlay − 1\|), on scope-in and scope-out | **none** |
| Camera punch at full ADS (`cameraFeel`: `k = punch × lerp(1, punchAds, ads)`) | 0.5 | **0.25** |
| FOV jolt per round (`k × lerp(joltHip, joltAds, ads)`; it also pulses the lens) | 0.5 / 0.5 | **0.5 / 0** |
| Firing vibration ceiling at full ADS; drawn at full ADS | 0.5; all | **0; none** |
| Gun model recoil at full ADS (`view/recoil.js` shares: back, hop, rise, yaw, roll) | 0.72, 0.4, 0.36, 0.36, 0.55 | **0.72, 0.4, 0.2, 0.2, 0.3** (about 40% less bounce) |

One aimed Longbow round moves the view about 43% of the screen height in Classic (8×) and about
16% in Steady (3.3×): the camera's peak rise over the lens FOV at the default 103° (tests/netplay-aimfeel;
in a headed build at about 43 fps, `tools/aimfeel-capture.mjs --measure`, 39% and 16%, and the
blink's frames at half black or more 11 over four Classic scope cycles, 0 in Steady). The zoom step chosen is kept per gun **and per feel** (`scopeZoom.js`), so
flipping and flipping back finds each where it was.

**Gun feel** (`shared/gunFeel.js`, setting `gunFeel`; 2026-11-26). What the local player sees and hears of
**their own gun** when it fires, read at each `LOCAL_FIRE`. **Heavy is the only feel** (polish 5,
2026-11-26: the owner's A/B found Heavy and Current the same, so the choice went): `GUN_FEELS` is
`['heavy']`, the default, and every stored record is migrated to it (settings version 6, 9.1); there is
no Settings row, no Training key (9.3) and no status line for it. Heavy is what sets the two guns the
owner likes (Bulwark, Longbow) apart from the other six, given to all: a tracer on every round, low end
in the report, a softer gun model at the hip. The old Current branch stays in fx, audio and the view
behind `isHeavy` (the column below), which the setting no longer reaches; it can go once nothing tests it.
**Display and sound only**: where bullets go, damage, timing, ammo, the wire, `PROTOCOL`, `BUILD_ID`,
what other players see or hear of anyone's shots, and the camera (punch, firing vibration, FOV jolt:
the aim feel's, above) are the same with and without it. No server, sim, wire or camera file imports
it, and the same inputs send the same bytes and make the same prediction, server state and bullets in
Heavy and in the old branch, flipped mid-burst included (tests/netplay-gunfeel).

| | Current (the old branch, unreached) | Heavy (the only feel) |
|---|---|---|
| Tracers of the local player's shots (fx `LOCAL_FIRE`, 9.10) | every `tracerEvery`-th shot (KR-7, Vesper, P9 every 3rd; Warden, Judge every 2nd; Bulwark, Longbow every one; Hammer never) | **every shot**, to the ends of its first `HEAVY_TRACER_PELLETS` (3) pellets: each round of a one-pellet gun, 3 of the Hammer's 8 |
| Tracers of other players' shots (`REMOTE_FIRE`) | every `tracerEvery`-th shot of the per-weapon counter, which local shots count too | **the same**: local shots still count, so the same remote rounds draw one (no more information about enemies) |
| The local shot's sound (audio, 9.11) | the recorded shot | KR-7, Vesper, P9, Judge, Warden: **the shot through a body boost, plus a sub thump** (below); Bulwark, Longbow, Hammer as Current |
| Gun model spring `stiff` (`view/recoil.js`; it scales the impulse as it scales the spring, so a round's peak is the same (within 1% on fine steps; 1 to 4% higher at the springs' 240 Hz sub-steps) and the gun settles slower. **Hip only**: it eases back to the gun's own as aiming comes in (`lerp(heavy, own, ads)` at each round), so aimed, Heavy is Current: the calm sight picture of Steady (a 10-round aimed spray rides within 3% of Current, tests/netplay-gunfeel). Held fire from the hip rides higher, as on the soft-sprung Bulwark: a 10-round spray's peak rise Vesper ×1.32, KR-7 ×1.25, P9 ×1.23, Warden ×1.15, Judge ×1.01) | the `tuning.js` kick | **`HEAVY_STIFF`: KR-7 0.75 (1.0), P9 0.95 (1.3), Vesper 0.9 (1.25), Warden 0.7 (0.85), Judge 0.75 (0.85)**; the others as Current |

The low end is made at runtime (`audio/mix.js` `HEAVY_LOW`, `thumpSamples`; `player.shotLocal(id,
delay, heavy)`; `graph.start`'s `low`), never re-rendered into files, so the flip is instant and the
recorded files are untouched. On a Heavy local shot of one of the five, `graph.start` puts **one
peaking `BiquadFilter`** (`HEAVY_BODY_HZ` 190 Hz, Q `HEAVY_BODY_Q` 1.6: the 120 to 300 Hz body that
laptop speakers still play, little above it; the gun's `body` dB) between the shot's source and its
strip, plays the shot at its `trim` (dB, never above 0), and starts **one more buffer source** on the
same strip at the same instant and rate: the gun's thump, a sine at its `hz` (60 Hz for all five: the
low end loudness weighs least) that rises in `THUMP_ATTACK` (2 ms) to its first crest, at `amp` of the
shot's level (negative: the other polarity, chosen per gun so it adds least to the shot's own peaks),
and falls 40 dB in `THUMP_DECAY` (50 ms) (`thumpSamples`, built once per gun). On the strip it follows
the shot's level, jitter, bus volume, muffle and reverb send, and a steal stops it with the shot. No
oscillator node and no gain node; nothing for Current (its play still creates only its source:
tests/audio-graph), and Heavy draws nothing more from the random source (same variant, jitter, send).

| | `hz`, `amp`, `body`, `trim` | under 150 Hz, Current → Heavy (first 100 ms) | 150–300 Hz (its share) | momentary peak | sample peak |
|---|---|---|---|---|---|
| KR-7 | 60, −0.36, +5.5 dB, −0.2 dB | 1.5% → **17.7%** (1.2% → 21.0%) | **+3.35 dB** (10.0% → 16.0%) | **+0.57 dB** | +1.05 dB |
| Vesper | 60, −0.38, +8, 0 | 0.1% → **17.3%** (0.1% → 20.4%) | **+5.99 dB** (2.7% → 8.0%) | **+0.74 dB** | +0.96 dB |
| P9 | 60, 0.32, +8, 0 | 0.2% → **17.4%** (0.2% → 19.7%) | **+6.10 dB** (2.8% → 8.4%) | **+0.71 dB** | +2.96 dB |
| Judge | 60, −0.52, +5, −0.5 | 5.0% → **17.4%** (6.1% → 23.8%) | **+3.29 dB** (15.5% → 25.7%) | **+0.49 dB** | +0.95 dB |
| Warden | 60, 0.8, +12.75, −4.3 | 12.1% → **15.6%** (31.0% → 50.5%) | **+3.22 dB** (39.1% → 62.0%) | **+0.88 dB** | +0.59 dB |
| Bulwark, Longbow, Hammer | none | 43.0%, 49.6%, 64.1%: unchanged | unchanged | unchanged | unchanged |

Measured in the engine (`tools/gunfeel-audio.mjs`: an OfflineAudioContext in Chrome through the real
player, strip, reverb, compressor, limiter and safety curve; the recorded files; one local shot of each
of the three variants, Current then Heavy with the same seed; default volumes; the whole render with
its tail; the momentary peak is the loudest 400 ms, K-weighted, the worst variant). The bar: under
150 Hz at least 15%, the 150–300 Hz band up 3 dB or more, the momentary peak within +1 dB, and no
clipping (the output stays under 0.32, far below the safety curve's knee at 0.85, in both). The sample
peak is shown, not judged: a thump of a useful size adds to a light gun's own peaks (under that reading P9, +2.96 dB, and KR-7, +1.05 dB, would not pass). Vesper and P9 have almost nothing in 150–300 Hz, so their boost is the larger (+8 dB): what is left above 150 Hz, all a laptop plays, rises about 0.5 dB for each gun. The Warden already
holds 39% of its energy in 150–300 Hz, so doubling that band within the loudness bar takes a steep
tilt (+12.75 dB at 190 Hz, the shot 4.3 dB down). The laptop speakers the owner plays on drop most of
what is under about 150 Hz, so the body band is the part of Heavy they carry. Held fire through the
same shared compressor (`--sustained`: a 2 s KR-7 burst, 2 s of P9 taps every 150 ms, a footstep 3 m
away at 1.0 s): the gain reduction peaks at 5.0 dB in both feels, on average 1.09 against 1.01 dB (KR-7)
and 0.76 against 0.75 dB (P9); Heavy ducks the footstep 0.10 dB (KR-7) and 0.00 dB (P9) more than
Current (the bar: 1.5 dB); the loudest 400 ms rises 0.46 and 0.68 dB. A Heavy thump stops whenever
its shot does (stolen, released, cut below hearing, freed, disposed: tests/audio-graph).

### 7.7 Input modes and pointer lock (`core/input.js`)

`input.getMode()` is `'game'` only when app state is `preround` or `live`, no shell panel is
blocking (`EV.UI_PANEL_CHANGED {blocking}`) and chat is closed (`EV.UI_CHAT_OPEN`), and one of
pointer lock, `params.autoplay`, a dev override, or the last-used device being touch or a gamepad
is present. Otherwise it is `'ui'` (or `'chat'`), where `getButtons()` returns 0 and
`consumeLook` returns zeros.

**Last-used device.** Pointer lock follows whichever device was used last. A mouse movement, a
click, or a keyboard key makes keyboard and mouse active again: `UI_REQUEST_POINTER_LOCK` and a
canvas click then request the lock, and mouse look works once the lock is held. With the pointer
locked the browser eats Esc, so that hand-back is the mousedown and the mousemove. A mouse event
that belongs to a touch does not count: `sourceCapabilities.firesTouchEvents`, or any mouse event
within 800 ms of a touch or pen pointer. A finger on the shell's Resume therefore stays on touch,
and the phone does not ask for a lock it will refuse. A gamepad button, or either stick past 0.5
on the raw axes (before the move and look deadzones), makes the gamepad the last-used device; a
touch or a pen pointer anywhere on the page (a tap with no drag included) makes touch the
last-used device when touch is enabled (7.8) and input is not blocked. A stick inside that, including one resting at
0.15, does not take the device back. Either plays in `'game'` without a lock, so Resume does not
ask for the lock until the mouse or a key takes over. Connecting a pad does not switch the device
by itself. `setBlocked(true)` (an ad break) forces `'ui'` and drops held keys, look, gamepad
polling and touch sources — no look, no buttons, no menu click, no Escape or arrows, and Start
does not pause — without changing which device was last. Buttons still held when the block ends
stay quiet until they are released, so Start does not pause and A or the d-pad does not jump or
throw. While blocked, the touch setters do nothing.

**The device the player sees.** `input.getDevice()` is `'kbm'`, `'touch'` or `'gamepad'`: the
last-used device, except that a touch-enabled page nobody has used yet is presumed `'touch'` (a
key, a real mouse click or a mouse movement ends the presumption). The presumption decides only
what is shown; it does not start play (`getMode()` stays `'ui'` until the first real touch).
`core` writes the value to `<html data-input>` when it changes (and removes it on `dispose`), so
the stylesheets can drop key caps and key hints while touch drives (9.12, 9.13). The HUD shows
its click-to-play prompt only for `'kbm'` (9.13).

**Listeners.** `core/input` registers its key listeners on `window` in the **bubble** phase and
ignores every key event that (a) has `event.defaultPrevented`, or (b) targets an `input`,
`textarea`, `select` or `[contenteditable]` element: no button bits, no `INPUT_ACTION`, no mute
toggle, no `preventDefault`. A UI handler that consumes a key (Esc closing a panel, Enter
sending chat) MUST call `preventDefault()` and `stopPropagation()` on it; because UI layers sit
below `window` in the bubble order, the same key press can then never reach `core` as well.

**`INPUT_ACTION` by mode.** Down-edges of `scoreboard`, `chat_all`, `chat_team` and `loadout` are
emitted only while the mode is `'game'`; the release edge of `scoreboard` (`down: false`) is
always delivered so it can never stick. Pause is also emitted for gamepad Start so it can resume
an open pause panel. Keyboard input in `'ui'` and `'chat'` remains owned by the shell, with one
exception: Esc in a match with no panel open and chat closed emits pause even in `'ui'` (before
the first click), as the Esc rule below says.

**Pointer lock and pause.**

- Clicking the canvas in a match requests pointer lock when the last-used device is keyboard and
  mouse (a click itself makes it so, and that click is not also a shot). Nor is a mouse press within
  `LOCK_SETTLE_MS` (250 ms) after a lock that answered a press (a double click, a second click on
  RESUME's "Resuming…" as the lock lands): it is still the lock click. A mouse click on the touch
  layer (a zone or a button) counts as a canvas click: it covers the canvas. The click-to-resume
  prompt asks for the lock from its own click handler only, so one click sends one request. Shell buttons
  that resume play emit `EV.UI_REQUEST_POINTER_LOCK` from inside their click handler (a user gesture);
  `core` honours it only for keyboard and mouse, and not while `setBlocked` is set.
- `core` listens to `pointerlockchange` and `pointerlockerror` and emits
  `EV.POINTER_LOCK {locked}` **only when the lock state really changed**. A refused request (the
  pointer was not locked and still is not) emits nothing: it is not a lost lock. So
  `POINTER_LOCK {locked:false}` always means "a lock that was held is gone", and no consumer has
  to remember the previous state.
- Esc has exactly one handler per situation. Pointer locked: the browser consumes Esc and drops
  the lock → `POINTER_LOCK {locked:false}` → the shell opens `pause`. Not locked, in a match
  (`preround` / `live`), no blocking panel and chat closed: `core` emits
  `INPUT_ACTION {action:'pause', down:true}` → the shell opens `pause`. That holds in mode
  `'game'` without a lock (`?autoplay`, touch or a gamepad driving) and in mode `'ui'` before the
  first click, so a keyboard always reaches the menu; an auto-repeat (`event.repeat`) emits
  nothing, and the key makes keyboard and mouse the last-used device again. A panel is open (mode `'ui'`): the shell's own
  key handler closes the top panel and consumes Escape. Gamepad Start opens pause or closes it
  to resume.
- The shell opens `pause` on `POINTER_LOCK {locked:false}` only when the app state is `preround`
  or `live`, `getPanel() === null`, chat is closed, and neither `params.nohud` nor
  `params.autoplay` is set. The match keeps running.
- A blocking panel opening → `input` exits pointer lock.
- **One press, one request** (`input.requestPointerLock() -> Promise<boolean>`, true once the lock
  is held, false when it was refused or the press was dropped; `isLockPending()` while one waits).
  Chrome refuses a new lock for a fixed time after the player leaves one ("Pointer lock cannot be
  acquired immediately after the user has exited the lock.", a `SecurityError`; measured 1250 ms
  from the Esc, 9.12). A press inside `LOCK_COOLDOWN_MS` (1300) of the page seeing such a lock go
  sends **nothing** until that time is over, then exactly one request, which still carries the
  press's user activation (Chrome keeps it 5 s, and a refusal does not use it up). Only in
  Chromium (`navigator.userAgentData` brands naming Chromium, else a `Chrome/` or `Chromium/` UA
  token; Safari and iOS Chrome are not) answering `requestPointerLock` with a promise (learned on
  the first request, the click that first took the mouse): the one browser measured with the
  cooldown, and one that honours a request from a timer within the activation. Elsewhere (Firefox,
  Safari, even one answering with a promise: a lock only from inside the input handler) a press
  always asks at once. A second press
  while one waits or is unanswered sends nothing and shares its answer. A refused press is over:
  never retried. Only a lock the player left with Esc starts the wait: one the game released itself
  (`exitPointerLock`: a blocking panel opening) is asked for again at once, and so is one lost with
  the focus (the page unfocused or hidden as the lock goes, or a window `blur` within 100 ms after
  it: alt-tab, another window; measured headed 2026-11-22, Chrome granted a new lock 0.6-0.7 s
  after such a loss, 3 of 3). A waiting press is
  dropped (answered false, nothing sent) when the top panel changes from the one it was made over,
  chat opens, the app leaves `preround` / `live`, `setBlocked(true)` or a pad or touch takes
  over; a lock granted anyway over a blocking panel it was not asked over is let go at once.
  `core` asks for raw mouse input (`requestPointerLock({ unadjustedMovement: true })`); a platform
  without it refuses that form as `NotSupportedError`, which says nothing about the lock, so the
  plain form is then that press's one real request and the only form from then on. A browser whose
  `requestPointerLock` returns no promise answers through `pointerlockchange` /
  `pointerlockerror`; with a promise only the promise answers (the `pointerlockerror` Chrome also
  queues for the refused raw form must not end the plain request after it). No answer in
  `LOCK_ANSWER_MS` (1.5 s), promise or not, is a refusal: the press is over and RESUME ready again.
- Re-locking can still fail (a panel may close without a user gesture, e.g. the loadout board at
  the held respawn's cap, 9.12). No event is emitted for the refusal (above), so the pause menu
  the player just left does not reopen. RESUME on the pause never leaves the match unlocked and
  panel-less: with keyboard and mouse the pause stays up until the lock is held (9.12). A panel-less refusal (the board at the cap) leaves the
  app live and unlocked: the HUD shows `CLICK TO RESUME` (9.13; `CLICK TO PLAY` on entry, before
  anything was paused) and a click on the canvas locks again.

**Latches.** Toggle settings (`adsToggle`, `crouchToggle`, `leanToggle`) are resolved inside
`input`; the sim only ever sees held bits. `input` clears the toggle latches on `LOCAL_DIED`, on
`LOCAL_SPAWNED` and whenever its mode leaves `'game'`; a SPRINT press clears them too (so a
toggled aim, crouch or lean never blocks sprinting); a jump does not (a latched lean comes back
after the landing, 5.2 rule 14). **Lean keys** (`leanLeft` / `leanRight`): a press ends tap-sprint and a pending tactical request (as ADS and FIRE do: a lean
key blocks sprint in the sim); in toggle mode `leanLatch = leanLatch === bit ? 0 : bit` (the same
key again comes back to the centre, the other key switches sides) and the latched side replaces
the held lean bits. Toggle aim is for sights: while the desired slot is `KNIFE_SLOT` the ADS
button is momentary whatever `adsToggle` says (held follows the button, and every press is one
rising edge, i.e. one stab, 5.3 rule 3), and choosing the knife clears the aim latch, so the first
right-click after drawing it stabs and the gun after the knife comes up unaimed (gun to gun keeps
the latch). `getDesiredSlot()` (0, 1 or `KNIFE_SLOT`) reflects 1 / 2 / 3 / next /
previous / X (last weapon) and is reset to 0 by `game` when the local player dies and again on every
local spawn (`resetSlots()`, which also puts the sidearm behind X: a knife held at death never comes back on it).

### 7.8 Touch and gamepad input (`client/src/input/`)

Touch UI is enabled when `matchMedia('(pointer: coarse)').matches`, unless `?touch=1` forces it
on or `?touch=0` forces it off. The controls show during a match (`preround` or `live`) even
before the first touch, and they hide while the player is dead, while a blocking panel is open,
and while chat is open. The left floating joystick uses a 0.12 radial deadzone, clamps to a unit
vector and maps the four directions to existing movement bits; crossing 90% of its radius holds
sprint. Drag on the right half contributes look deltas; either Fire button can be dragged at the
same time. The mobile-FPS layout places a left Fire above the joystick, a large Fire with ADS /
jump / crouch / reload around it on the right, equipment and knife controls near the right edge,
lean pills below the compass, and scoreboard / pause beside the ping readout. The weapon cluster
sits at bottom centre and is the swap hit target: the hit area is that panel plus 12 px on every
side, and at least 48 px. `touchButtonSize` is 48..88 px, default 64. At 64, round controls range
from 36 to 84 CSS px and lean pills are 40 × 32 px; the setting scales them by size/64.
`touchSensitivity` multiplies touch deltas before the usual aim sensitivity, ADS scaling and
`invertY`. Button presses use the same input actions, toggle latches and `BUTTON` bits as keyboard
and mouse.

Buttons have faint icon rings, and each action has its own icon: Fire is a round and aim (ADS) the
sight, so the two never read as one crosshair; the left Fire draws the same round (it is the same
action) and is named "Fire (left hand)"; the tactical is a canister with its flash, the lethal a
frag. Every button has an `aria-label`. `touchControls.js` exports the icons (`touchGlyph`) for the
controls card (9.13), and writes `--touch-scale` on the HUD root as well, so the kill feed can
step around the top-right buttons. The remaining right-side space stays available for looking. Pointer
events support simultaneous move, look and button pointers; `touch-action: none` prevents page
gestures in the match. The layer handles `pointerType` `touch` and `pen` only. A mouse pointer is
not captured, and its `pointerdown` is not cancelled, so the click still reaches `core` (a mouse
click on a zone is a canvas click, 7.7). Fullscreen, and then the landscape orientation lock, are
requested on `pointerup` or `touchend` (those count as a user activation); `pointerdown` does not. A refused
request is retried on the next such gesture, and the requested flag is set only after the request
succeeds. The orientation lock runs only after `fullscreenchange`, once fullscreen is active.
Portrait mode covers the match while touch drives (`.hud-touch__rotate` under `<html data-input="touch">`,
inside the touch layer, so it is there while the controls are; a keyboard player on a tall touch
screen is not blocked): a dark full-screen field, a turn-the-phone icon in the accent and one line,
"Turn your phone sideways to play". It sits above every control and takes the touches meant for
the match under it; a tap on it is a `pointerup` like any other (fullscreen, then the landscape
lock), and its one control is a pause button where the HUD's own sits, the way out for a phone
whose rotation is locked. It goes the moment the phone is turned: an `orientation` media query,
no script.

Only a pad with `gamepad.mapping === 'standard'` is read, so a throttle or a pedal resting at -1
cannot spin the view. The list is indexed once per `input.update` (null slots are skipped, so a
pad in a later slot keeps working). A button, or either stick past 0.5 on the raw axes, makes the
gamepad the last-used device; connecting one does not. A stick inside 0.5 does not. Each stick
uses one radial deadzone and a squared curve (move 0.18, look 0.12) once the pad is already the
device, not a deadzone per axis. Left stick directions map to the existing movement bits;
right-stick axes are scaled by `gamepadSensitivity`. No aim assist is
applied. Buttons map as follows (no new wire bits or server behavior):

| Gamepad | Existing input |
|---|---|
| Left stick | `FORWARD`, `BACK`, `LEFT`, `RIGHT` |
| Right stick | look deltas |
| RT / LT | `FIRE` / `ADS` |
| A / B / X | `JUMP` / `CROUCH` / `RELOAD` |
| Y | last-weapon `swap` |
| L3 / R3 | `SPRINT` / `MELEE` (quick knife) |
| LB / RB | `LEAN_LEFT` / `LEAN_RIGHT` |
| D-pad up / down | `LETHAL` / `TACTICAL` |
| Start / Back | pause / held scoreboard |

In shell screens, the D-pad sends the existing arrow-key navigation, A clicks the focused button,
B sends Escape, LB / RB send PageUp / PageDown once a press (the post-match Match report's tabs, 9.12), and
Start resumes from the pause panel. A button that did one of those must be
released before it counts in the game, so the A that clicked Resume is not also a jump and the B
that closed the panel is not also a crouch. The gamepad and touch paths both reach the existing
`InputCmd` (`buttons`, `yaw`, `pitch`, `slot`, `rt`); the server protocol is unchanged.

---

## 8. Event bus

`ctx.events` is the only channel between client modules besides `ctx` getters. Names are exported
as `EV` from **`shared/events.js`**, which already exists (architect-owned; it also exports
`createEventBus()`, which `core` uses for `ctx.events`): `import { EV } from
'../../../shared/events.js'` (adjust the depth). Nobody creates, copies or stubs an event-name
file. Subscribing to or emitting a name that is not in `EV` throws a `TypeError` in every build,
so a typo can never become a subscription that silently never fires. The tables below document
that file; `tests/shared-contract.test.js` keeps the two identical.

Kinds: **SYS** app / system · **NET** connection and room (server-confirmed) · **FLOW** match flow
(server-confirmed) · **PRED** local-predicted, emitted inside the fixed step the instant the local
sim produces the action (never re-emitted on replay) · **SRV** server-confirmed, emitted while
snapshots are drained · **DER** derived on the client from interpolated remote motion ·
**UI** intent emitted by `uishell` / `hud`.

Rules: payloads may be pooled (2.5). `playerId` fields are player ids; `local: true` means the
subject is the local player. Weapon / equipment / surface / cause fields are **string ids** on the
bus. **Loading is silent:** while the app state is `loading`, `game` applies everything it
receives to its own state (7.3) but emits none of the FLOW, PRED, SRV events of 8.3–8.5, with
the single exception of `MATCH_CLOSED` (NET events of 8.2 are always emitted); it starts
emitting once the app has left `loading`
(`APP_STATE`), beginning with the events of the next snapshot it drains. Nothing is replayed:
modules read the current state from the getters in their `onMatchStart`.

### 8.1 System

| `EV.` | String | Payload | Emitter | Consumers | Kind |
|---|---|---|---|---|---|
| `APP_STATE` | `app:state` | `{ state: AppState, prev: AppState }` | core | all | SYS |
| `RESIZE` | `app:resize` | `{ width, height }` CSS px of the canvas; emitted once at the end of boot (after every `init`) and on every window resize | core | engine, viewmodel, hud, shell | SYS |
| `VISIBILITY` | `app:visibility` | `{ hidden: boolean }` | core | audio, game | SYS |
| `FIRST_GESTURE` | `input:gesture` | `{}` first key / pointer press of the session | core | audio (unlock) | SYS |
| `POINTER_LOCK` | `input:pointerlock` | `{ locked: boolean }` when the pointer-lock state really changed (never for a refused request, 7.7) | core | shell (opens pause on `locked: false` under the conditions of 7.7) | SYS |
| `INPUT_ACTION` | `input:action` | `{ action: 'scoreboard'\|'chat_all'\|'chat_team'\|'pause'\|'loadout', down: boolean }`; emitted only in input mode `'game'` (7.7) | core | hud (`scoreboard`, `chat_*`, `loadout`), shell (`pause` only) | SYS |
| `SETTINGS_CHANGED` | `settings:changed` | `{ key, value, prev }` | core | all | SYS |
| `QUALITY_CHANGED` | `quality:changed` | `{ preset: 'low'\|'medium'\|'high'\|'ultra', auto: boolean, params: QualityParams }`; which params apply live is pinned in 9.4 | engine | materials, environment, characters, fx, hud | SYS |
| `WORLD_LOADED` | `world:loaded` | `{ mapDef }` | core | game, audio, fx, hud, characters | SYS |
| `WORLD_UNLOADED` | `world:unloaded` | `{}` | core | game, audio, fx, hud, characters | SYS |
| `LOAD_PROGRESS` | `load:progress` | `{ progress: 0..1, label: string }` | core | shell (loading screen) | SYS |
| `TOAST` | `ui:toast` | `{ text, kind: 'info'\|'warn'\|'error', ms?: number }` | any | shell | SYS |
| `APP_ERROR` | `app:error` | `{ source: string, message: string }` | core (debug) | shell (only shown when `params.debug`) | SYS |

### 8.2 Connection and room

| `EV.` | String | Payload | Emitter | Consumers | Kind |
|---|---|---|---|---|---|
| `NET_STATUS` | `net:status` | `{ status: 'connecting'\|'open'\|'closed', attempt: number, intentional: boolean }`; `'open'` is emitted when `welcome` has arrived (not on socket open), so `getWelcome()` and the map list are valid in every handler | net | core (app), shell, hud | NET |
| `NET_ERROR` | `net:error` | `{ code, message }` (a server `error` message; `core` emits `VERSION` itself on a map hash mismatch, 7.1) | game, core | shell (toast), core | NET |
| `ROOM_JOINED` | `room:joined` | `{ room: RoomState, you: number }` the first `roomState` of a room (also of another room: a public PLAY AGAIN that moved this player) | game | core (app), shell | NET |
| `ROOM_STATE` | `room:state` | `{ room: RoomState, you: number }` every `roomState` | game | shell, hud | NET |
| `ROOM_LEFT` | `room:left` | `{ reason: 'left'\|'kicked'\|'disconnected', kick?: 'host'\|'idle'\|'server'\|'summary' }` (`kick`: the `kicked` message's reason); always emitted AFTER `MATCH_CLOSED` when a match was active (8.6) | game | core (app: `lobby` → `menu`; on `menu` the portal and the address follow), shell | NET |
| `PLAYER_JOINED` | `room:playerjoined` | `{ id, name, team, isBot }` | game (roster diff) | hud, shell | NET |
| `PLAYER_LEFT` | `room:playerleft` | `{ id, name, isBot }` | game (roster diff) | hud, shell, characters | NET |
| `HOST_CHANGED` | `room:host` | `{ id, name, isYou }` | game | shell (toast + host controls) | NET |
| `CHAT` | `chat:message` | `{ from, name, text, teamOnly: boolean, relation: 'self'\|'friendly'\|'hostile'\|'system' }` | game | hud (in match), shell (lobby) | NET |
| `LOADOUT_CHANGED` | `loadout:changed` | `{ loadout: Loadout, pending: boolean }` pending = takes effect at the next spawn (true only while the local player is alive in a `LIVE` match outside its spawn swap window, or dead). A change made in the window is `pending: false`; if the server answers it with `spawnSwap {ms: 0}` (the window had closed on its way), `game` emits it again with `pending: true` | game | shell, hud, viewmodel | NET |
| `PROFILE` | `account:profile` | `{ profile: ProfileView }` every `profile` message, and a sign-in answer; also while loading | game | shell (menu, profile, sign-in), hud | NET |
| `MATCH_PROGRESS` | `account:progress` | `{ progress: MatchProgress }` what the match just played earned (after `MATCH_END`); also while loading | game | shell (post-match) | NET |
| `CHALLENGE_TICK` | `account:challenge` | `{ tick: ChallengeTick }` a live challenge moved during a match; or `{ setComplete: true }` the day's set is done and sure to be paid (the server's `challenge { setComplete }`, 6.7: the toast's Daily set beat is never inferred on the client) | game | hud (challenge toast) | NET |
| `LEVEL_UP` | `account:levelup` | `{ level: number }` the XP the match is sure to pay so far reached a new level (`challenge { level }`, 6.7 "The live level") | game | hud (level stamp) | NET |
| `ACCOUNT_STATUS` | `account:status` | `{ status: 'offline'\|'guest'\|'account'\|'signing-in', error: string }` | game | shell (sign-in panel) | NET |

### 8.3 Match flow

| `EV.` | String | Payload | Emitter | Consumers | Kind |
|---|---|---|---|---|---|
| `MATCH_INCOMING` | `match:incoming` | `{ match: MatchInfo }` | game | core (app → loading) | FLOW |
| `MATCH_READY` | `match:ready` | `{ match: MatchInfo, mapDef }` world built, every `onMatchStart` done; `match` is the live object of `ctx.game.getMatch()` | core | game (sends `loaded`), shell, hud | FLOW |
| `MATCH_CLOSED` | `match:closed` | `{}` the match no longer exists for this client: left, kicked, the match was stopped (the room is in its lobby and no result is held), or BACK TO ROOM was answered (the room is in its lobby and this player's own `roomState` row no longer has `onSummary`). Never because a room went back to its lobby while this player is on their summary; never on a room switch (a public PLAY AGAIN: the new match's `MATCH_INCOMING` replaces the summary); `ctx.game.getRoom()` already tells whether a room remains | game | core (app) | FLOW |
| `PHASE_CHANGED` | `match:phase` | `{ phase, prev, endsAt }` (`PHASE.*`, server ms or 0) | game | core (app), hud, shell | FLOW |
| `COUNTDOWN` | `match:countdown` | `{ seconds: number, final: boolean }` 5…1 before `LIVE` (`final: false`); 10…1 before the time limit (`final: true`) | game | hud, audio | FLOW |
| `MATCH_RESULT` | `match:result` | `{ result: MatchResult, outcome: 'victory'\|'defeat'\|'draw' }` the match is over and the outcome is known: the end-of-match moment (7.5) starts here, under the replay that leads to the Debrief (its music swells in and its hit lands); `MATCH_END` still comes when that replay is over | game | audio (the outcome's music and hit), hud (the card) | FLOW |
| `MATCH_END` | `match:end` | `{ result: MatchResult, outcome: 'victory'\|'defeat'\|'draw' }` the Debrief's way in: the match's replay (Play of the Match) or the outcome moment (7.5) is over, or there was none. The outcome's sting and its music came at `MATCH_RESULT`, under that replay (the sting is the moment, a drop-in `victory` / `defeat` track the bed under the results) | game | core (app), shell (end screen), audio, hud | FLOW |
| `SCORE_CHANGED` | `match:score` | `{ teamScores: [a, b], scores: ScoreRow[] }` | game | hud | FLOW |
| `ANNOUNCE` | `match:announce` | `{ code (ANNOUNCE.*), team, id, relation: 'friendly'\|'hostile'\|'neutral' }` | game | hud (status line), audio | FLOW |
| `GUN_RUNG` | `match:rung` | `{ playerId, rung, up: boolean, weaponId }` a Gun Game promotion (`up: true`) or demotion. `weaponId` is the ladder weapon for `rung` | game | hud (the local player's rung line), viewmodel (prebuilds the next rung's rig) | FLOW |
| `DOG_TAG` | `world:dogtag` | `{ action: 'spawn'\|'take'\|'end', id, x?, y?, z?, team?, by?, confirm? }` a Kill Confirmed dog tag appeared, was taken, or expired. `team` is the victim's team on spawn | game | characters (the plates) | SRV |
| `AMMO_DROP` | `world:ammodrop` | `{ action: 'spawn'\|'take'\|'end', id, x?, y?, z? }` an ammo box dropped by a kill appeared, was taken, or expired (6.4a) | game | characters (the cans) | SRV |
| `SWEEP` | `match:sweep` | `{ playerId, team, until, friendly: boolean }` a Recon Sweep started | game | hud (minimap + banner), audio | FLOW |
| `IDLE_WARNING` | `match:idle` | `{ ms: number }` the server's `idleWarning` (4.3): the idle kick is `ms` away; `ms: 0` lifts it (the player moved). Only for the match this client is in | game | shell (the countdown over every panel) | FLOW |

### 8.4 Local player — predicted

| `EV.` | String | Payload | Emitter | Consumers | Kind |
|---|---|---|---|---|---|
| `LOCAL_FIRE` | `local:fire` | `ShotEvent` (`local: true`, predicted pellet rays and world impacts) | game | viewmodel, fx, audio, hud | PRED |
| `LOCAL_DRY_FIRE` | `local:dryfire` | `{ weaponId }` | game | audio, viewmodel, hud | PRED |
| `LOCAL_RELOAD` | `local:reload` | `{ stage: 'start'\|'insert'\|'end'\|'cancel', weaponId, empty: boolean, shell: boolean }` | game | viewmodel, audio, hud | PRED |
| `LOCAL_ADS` | `local:ads` | `{ on: boolean, weaponId }` | game | audio, viewmodel, hud | PRED |
| `LOCAL_SWITCH` | `local:switch` | `{ stage: 'holster'\|'draw'\|'ready', fromId, toId, slot }` | game | viewmodel, audio, hud | PRED |
| `LOCAL_CYCLE` | `local:cycle` | `{ weaponId, action: 'bolt_manual'\|'pump' }` | game | viewmodel, audio, fx (casing) | PRED |
| `LOCAL_MELEE` | `local:melee` | `{ stage: 'start'\|'strike', kind: MELEE_KIND.*, hit: HIT_KIND.*, surface: string }`; `hit` on `'strike'` is `game`'s own guess of what the strike meets (the server's rule against the interpolated enemies, else the world; 7.6), `NONE` on `'start'`; `surface` is the guessed world hit's `SurfaceId`, named as `MELEE` will name it (`getSurfaceByIndex(ray.surface).id`), `''` otherwise and on `'start'` | game | viewmodel (hit-stop), audio (the hit, at once) | PRED |
| `LOCAL_EQUIP` | `local:equip` | `{ stage: 'cook'\|'windup'\|'throw', kind: EquipmentId }` | game | viewmodel, audio, hud | PRED |
| `FOOTSTEP` | `move:footstep` | `{ playerId, local, x, y, z, surface: string, kind: 'walk'\|'sprint'\|'crouch' }` | game (local) / characters (remote) | audio, fx | PRED / DER |
| `JUMP` | `move:jump` | `{ playerId, local, x, y, z, mantle }` (`mantle`: the press started a mantle, 5.2 rule 12; derived remote jumps leave it out) | game / characters | audio, viewmodel (local) | PRED / DER |
| `LAND` | `move:land` | `{ playerId, local, x, y, z, speed, hard: boolean, surface: string }` | game / characters | audio, fx, viewmodel (local) | PRED / DER |
| `SLIDE` | `move:slide` | `{ playerId, local, stage: 'start'\|'end', x, y, z }` | game / characters | audio, fx, viewmodel (local) | PRED / DER |

`stage` mapping from `SimOut`: `reloadStart` → `start`; `reloadInsert` → `insert`; `reloadEnd` →
`end`; `reloadCancel` → `cancel`; `switchStart` → `holster`; the tick `state.slot` changes →
`draw`; `switchEnd` → `ready`; `equipStart LETHAL` → `cook`; `equipStart TACTICAL` or leaving
`COOK` for `WINDUP` → `windup`; `thrown` → `throw`; `adsIn` / `adsOut` → `on: true / false`
(always paired, 5.3 rule 5); `cycleStart` → `LOCAL_CYCLE`; `meleeStart` / `meleeStrike` → `start`
/ `strike`. This mapping is implemented once, in `shared/simEvents.js`
(`createSimEventEmitter(ctx.events.emit).emitStep(out, prev, state, world)`): `game` and the
viewer's `mockGame` MUST call it and MUST NOT re-implement it. Order within one tick: `JUMP`,
`LAND`, `SLIDE`, `FOOTSTEP`, then switch, melee, equipment, ADS, reload, fire, dry fire, cycle.
The knife (slot 2) is `'knife'` in `fromId` / `toId` / `weaponId`; it has no reload, dry fire or
cycle events. `LOCAL_CYCLE` names the gun held when the tick began (the timers rule runs before
the switch, so a bolt or pump can finish on the tick another weapon comes up). Which melee attack
a `LOCAL_MELEE` is: `state.meleeKind` (5.3 rule 3).

### 8.5 Combat — server-confirmed

| `EV.` | String | Payload | Emitter | Consumers | Kind |
|---|---|---|---|---|---|
| `REMOTE_FIRE` | `remote:fire` | `ShotEvent` (`local: false`; pellets re-traced from the server end points with `fillRemoteShot`; `delay` per 7.5) | game | fx, audio, characters, hud (minimap ping) | SRV |
| `REMOTE_RELOAD` | `remote:reload` | `{ playerId, weaponId, empty, x, y, z }` | game | characters, audio | SRV |
| `HIT` | `combat:hit` | `{ victimId, attackerId, damage, zone, x, y, z, fatal, cause, victimHp, sx, sy, sz, victimLocal, attackerLocal }` | game | fx (blood), characters (flinch) | SRV |
| `HIT_DEALT` | `combat:hitdealt` | `{ victimId, damage, zone, headshot, fatal, x, y, z }` the local player hit someone | game | hud (hitmarker), audio | SRV |
| `LOCAL_DAMAGED` | `combat:damaged` | `{ attackerId, damage, health, cause, zone, sx, sy, sz }` | game | hud (direction arc, health flash), fx (screen), audio | SRV |
| `KILL` | `combat:kill` | `{ killerId, victimId, cause, headshot, assists: number[], distance, medals: number, streak, killerName, victimName, killerRelation, victimRelation, finished, bleed }` relations: `'self'\|'friendly'\|'hostile'` (`killerId 0` → `killerName ''`); RISE: `finished` the victim was downed (a `finish` event came just before this `kill`), `bleed` its down timer ran out (6.4); one killfeed line either way | game | hud (killfeed), audio | SRV |
| `PLAYER_DOWNED` | `combat:downed` | `{ playerId, local, byId, cause, until, ms, name, byName, relation, byRelation, fromKnees, x, y, z }` RISE: lethal damage dropped `playerId` to its knees (wire `down`, 6.4); `until` = server ms of its bleed-out; `fromKnees`: the local player made this drop on its own knees (the drop that rises it, its `rise` right behind; false for anyone else's drop); `x, y, z` its feet (the local player's eye less 1 m) | game (`game/rise.js`, a chunk loaded with the first Rise match: `g.rise`, which also keeps the local down for `getDownInfo` and eases the camera's drop to the knees) | hud (killfeed "A dropped B", the one-time line, the drop confirm), audio (the knee, the drop confirm), shell | SRV |
| `PLAYER_ROSE` | `combat:rose` | `{ playerId, local, byId, hp, name, relation }` RISE: a downed player got a kill and is back on its feet (wire `rise`); `byId` the enemy it was earned on | game | hud (killfeed "B UNKNEELED", the RISEN stamp), audio (the rise stinger, the duck), fx (the rise's flash), game (the camera's beat) | SRV |
| `BOUNTY` | `combat:bounty` | `{ playerId, prevId, byId, score, local, name, prevName, byName, relation, prevRelation, byRelation }` MOST WANTED (wire `bounty`, 6.4 "Bounty"): the holder is now `playerId` (0 = nobody), `prevId`'s bounty ended (`byId` eliminated it and was paid `score`, else 0); `local`: the local player holds it now; relations as `KILL`'s ('' for id 0). `game.getMostWanted()` holds the holder (also while loading, and from `MatchInfo.bounty`); the local player's payout is a `SCORE_POPUP` `{ points: score, label: 'Bounty' }` | game | hud (killfeed, the holder's line, the minimap ping: `hud/bounty.js`), characters (the marker), audio (the reactive music's lift and duck) | SRV |
| `PLAYER_DIED` | `player:died` | `{ playerId, local, killerId, cause, headshot, x, y, z, dx, dz }`; the player's `RemotePlayerView.alive` is already `false` when this is emitted (7.5) | game | characters (corpse), audio, fx | SRV |
| `PLAYER_SPAWNED` | `player:spawned` | `{ playerId, local, x, y, z, yaw, primary, secondary, tactical }`; for a remote player the soldier becomes visible later, when its view turns `alive` (7.5) | game | characters, audio, fx | SRV |
| `LOCAL_DIED` | `local:died` | `{ killerId, killerName, cause, headshot, killerHp, respawnAt }` | game | hud (death card), viewmodel, audio, shell, core (input clears its toggle latches) | SRV |
| `LOCAL_SPAWNED` | `local:spawned` | `{ x, y, z, yaw, loadout: Loadout }`; also emitted for a pre-round re-equip of the living local player (4.2 `setLoadout`) | game | viewmodel (rebuilds the weapons), hud, audio, fx, shell (closes `loadout`), core (input clears its toggle latches) | SRV |
| `SCORE_POPUP` | `score:popup` | `{ points, label: 'KILL'\|'HEADSHOT'\|'ASSIST'\|'KILL CONFIRMED'\|'KILL DENIED'\|string, medals: string[] }` for the local player. RISE: a drop by the local player is `{ points: 0, label: 'Dropped NAME' }` (a drop never scores; the HUD shows a label it has no word for as it is); the elimination of a downed player is an ordinary `KILL`. A confirm carries `points: SCORE.CONFIRM` and a deny carries `points: SCORE.DENY`. The HUD reads those two labels as "Kill confirmed" and "Kill denied", the same case as "Kill" and "Assist", and shows the points | game | hud, audio | SRV |
| `MEDAL` | `score:medal` | `{ id, name }` **one per kill**: the kill's best medal, the one the HUD stamps and the one the stinger is played for (the owner, 2026-12-07: three medals on one kill were three sounds for one stamp). The medal stamp and the medal sounds read `KILL`, its `medals` and `streak`, for the kill's one stamp and one stinger; this stays for the dev tools | game | dev | SRV |
| `MELEE` | `combat:melee` | `{ playerId, local, hit (HIT_KIND.*), x, y, z, surface: string, victimId, kill: boolean, kind: MELEE_KIND.* }` the authoritative knife strike (wire `melee`, 6.4), the local player's own included (`local: true`); `kill`: the hit was fatal; `kind`: quick, slash or stab. A local one that hit is also the camera kick (7.6), emitted by `game` itself | game | characters, audio, fx, viewmodel (local: hit-stop, finisher) | SRV |
| `THROW` | `combat:throw` | `{ playerId, local, kind: EquipmentId, projId, x, y, z, vx, vy, vz, fuse }` (launch position, velocity, seconds of fuse left: the wire `throw` event) | game | characters, audio | SRV |
| `PROJECTILE_BOUNCE` | `proj:bounce` | `{ projId, kind, x, y, z, speed, surface: string }` | game | audio, fx | SRV |
| `EXPLOSION` | `combat:explosion` | `{ kind: EquipmentId, x, y, z, ownerId, projId, distance }` distance from the world camera | game | fx, audio | SRV |
| `FLASHED` | `local:flashed` | `{ intensity: 0..1, duration }` (seconds) the local player is blinded | game | fx (screen), audio, hud | SRV |
| `SMOKE_START` | `smoke:start` | `{ id, x, y, z, radius, until, age }` age = seconds already elapsed (late join) | game | fx | SRV |
| `SMOKE_END` | `smoke:end` | `{ id }` | game | fx | SRV |
| `NEAR_MISS` | `combat:nearmiss` | `{ x, y, z, distance, weaponId, shooterId, ix, iy, iz, impact: boolean }` an enemy pellet passed within 2.5 m of the camera; `x, y, z` = the closest point on its path, `ix, iy, iz` = where that pellet hit the world (valid when `impact`) | game | audio (crack), fx (dust kick at the impact) | SRV |
| `RESUPPLY` | `combat:resupply` | `{ local: true, slot, rounds }` the local player took an ammo box: `slot` is the gun topped up and `rounds` the reserve rounds it gained (6.4a) | game | hud (one ammo-cluster pulse), audio (the kit's foley) | SRV |
| `REPLAY_STATE` | `replay:state` | `{ active, phase: 'lead'|'play'|'end', kind: 'killcam'|'potm'|'finale', subjectId, victimId, label: 'killed'|'dropped'|'finished'|'bled'|'potm', shot, shots, reason, weapons: number[], camos: string[], team, spares, wait: Promise[] }` the killcam (7.5 "Killcam"), Play of the Match (`kind` `'potm'`, 7.5 "Play of the Match": its `lead` under the title card, its `end` before `MATCH_END`) and the outcome moment (`kind` `'finale'`, 7.5 "The outcome moment": its `end` before `MATCH_END`; `reason` also `panel`, `flush`, `late`, `finale`); `spares` the soldiers the replay may draw (the roster keeps that many in its pool), `wait` a list a consumer of `lead` may add the promise of what it is making to (Play of the Match's card waits for them): `lead` at the local death that has a clip (the death camera's beat; `weapons` the wire indices the subjects hold in it, `camos[i]` the camo of the subject holding `weapons[i]` (one entry per gun and camo: a two-shot's dropper and finisher can differ), `team` the last subject's: build them now), `play` (`active`) at the cut into it and at each shot after the first, `end` when it stops (`reason`: `done`, `skip`, `loadout`, `spawn`, `abort`, `missing`) | game (`game/killcam.js`) | characters (the replay roster borrows the soldiers), viewmodel (the subject's gun), fx (the grade, the cuts), audio (the duck), hud (the killcam frame) | SRV |
| `REPLAY_EVENT` | `replay:event` | `{ type: 'fire'|'hit'|'reload'|'melee'|'throw'|'explode'|'bounce'|'kill', subject: boolean, ... }` an event of the replay, at the time the replay shows it: `fire` `{ playerId, shot: ShotEvent, weaponId }`; `hit` `{ victimId, attackerId, damage, zone, x, y, z, fatal, cause, victimHp, sx, sy, sz, victimSubject }`; `reload` `{ playerId, weaponId, empty, x, y, z }`; `melee` `{ playerId, hit, x, y, z, victimId, kill, kind }`; `throw` `{ playerId, kind, projId, x, y, z, vx, vy, vz, fuse }`; `explode` `{ kind, x, y, z, ownerId, projId, distance }`; `bounce` `{ kind, projId, x, y, z, speed }`; `kill` `{ killerId, victimId, dx, dz, headshot, held }` (a body that falls; `held`: the victim held standing, which does not). `subject`: the subject's own (its shot, its hit, its kill). Never a live event: no live consumer sees it | game (`game/killcam.js`) | characters, viewmodel (the subject's recoil), fx, audio, hud | SRV |

World impacts are not separate events: they are `ShotEvent.pellets[i].impacts[0..count-1]` of
`LOCAL_FIRE` / `REMOTE_FIRE`; `fx` and `audio` iterate them. Remote weapon switches have no event:
`RemotePlayerView.weaponId` changes. The local player's own `fire` server event is swallowed by
`game` (already predicted); its `melee` and `throw` events are emitted with `local: true` so
consumers that predicted them can skip.

### 8.6 UI intents

| `EV.` | String | Payload | Emitter | Handler | Kind |
|---|---|---|---|---|---|
| `UI_CREATE_ROOM` | `ui:createroom` | `{ name, settings?: Partial<RoomSettings> }` | shell; core (`?autoplay`) | game → `createRoom` | UI |
| `UI_JOIN_ROOM` | `ui:joinroom` | `{ name, code }` | shell | game: save the `callsign` setting, → `joinRoom` (same for create / quick play) | UI |
| `UI_QUICK_PLAY` | `ui:quickplay` | `{ name, mode? }` | shell | game → `quickPlay` | UI |
| `UI_LEAVE_ROOM` | `ui:leaveroom` | `{}` | shell | game → `leaveRoom`, then the leave sequence below; in an offline session core closes Training first (7.1), and no `leaveRoom` goes out for its room | UI |
| `UI_SET_TEAM` | `ui:setteam` | `{ team: 0\|1\|2 }` | shell | game → `setTeam` | UI |
| `UI_SET_LOADOUT` | `ui:setloadout` | `{ loadout }` | shell | game: sanitise, save setting `loadout`, send `setLoadout` when in a room, emit `LOADOUT_CHANGED`. This is the ONLY way the loadout changes | UI |
| `UI_UPDATE_ROOM_SETTINGS` | `ui:roomsettings` | `{ settings: Partial<RoomSettings> }` | shell | game → `updateSettings` | UI |
| `UI_START_MATCH` | `ui:startmatch` | `{}` | shell; core (`?autoplay`) | game → `startMatch` | UI |
| `UI_KICK` | `ui:kick` | `{ id }` | shell | game → `kick` | UI |
| `UI_CHAT_SEND` | `ui:chatsend` | `{ text, team: boolean }` | hud, shell | game → `chat` | UI |
| `UI_CHAT_OPEN` | `ui:chatopen` | `{ open: boolean, team: boolean }` | hud | core (input mode) | UI |
| `UI_SET_SETTING` | `ui:setsetting` | `{ key: keyof Settings, value }` | shell, hud | core (settings) → `SETTINGS_CHANGED` | UI |
| `UI_RESET_SETTINGS` | `ui:resetsettings` | `{}` | shell | core: `settings.reset()` restores every key **except `callsign` and `loadout`** and emits one `SETTINGS_CHANGED` per key that changed | UI |
| `UI_OPEN_PANEL` | `ui:openpanel` | `{ panel: 'loadout'\|'settings'\|'controls'\|'pause'\|null }` | hud (`loadout`, from `INPUT_ACTION loadout` or the death card button), core | shell | UI |
| `UI_PANEL_CHANGED` | `ui:panelchanged` | `{ panel: string\|null, blocking: boolean }` | shell | core (input mode, pointer lock), hud | UI |
| `UI_SKIP_REPLAY` | `ui:skipreplay` | `{}` Play of the Match's skip (7.5) while the pointer is free (the jump key, Enter, or a tap on its frame): the jump key reaches the game's buttons only in game mode | hud (its Play of the Match frame) | game (`game/killcam.js`: the replay ends, the Debrief follows) | UI |
| `UI_REQUEST_POINTER_LOCK` | `ui:pointerlock` | `{}` (emit only inside a user-gesture handler) | shell, hud | core | UI |
| `UI_RETURN_TO_MENU` | `ui:returntomenu` | `{}` | shell | core (app: → `menu`, `ctx.net.connect()`) | UI |
| `UI_TRAINING` | `ui:training` | `{}` | shell (Home's TRAINING) | core (app: Training opens in the page, 7.1) | UI |
| `UI_SOUND` | `ui:sound` | `{ id: 'hover'\|'click'\|'back'\|'confirm'\|'error'\|'toggle'\|'tick'\|'xp'\|'levelup'\|'unlock'\|'complete'\|'equip', item? }` (`xp` to `complete`: the progression sounds of the post-match screen and the challenge toast; `equip`: a card equipped on the Arsenal Board, `item` its weapon or Tactical id, played as that item's own mechanism, `equipFoley`, at the interface volume, else as `confirm`) | shell, hud | audio | UI |
| `UI_SIGN_IN` | `ui:signin` | `{ credential }` a Google ID token from the sign-in button | shell | game → `POST /api/auth/google { credential, guest }`; a refusal emits `NET_ERROR { code: 'SIGN_IN', message }`; a reply with `mergeCapped` signs in all the same and toasts that this browser's guest progress stays separate | UI |
| `UI_SIGN_OUT` | `ui:signout` | `{}` | shell | game → `POST /api/auth/logout`, then reloads the page | UI |
| `UI_EQUIP` | `ui:equip` | `{ kind: UnlockKind, id }` (`id: ''` takes the kind off) | shell | game → `equip` | UI |
| `UI_SAVE_LOADOUT` | `ui:saveloadout` | `{ slot: 0\|1\|2, loadout }` an account's loadout slot | shell | game → `saveLoadout` | UI |
| `UI_SET_READY` | `ui:setready` | `{ ready: boolean }` | shell | game → `setReady` | UI |
| `UI_PLAY_AGAIN` | `ui:playagain` | `{ name }` | shell (a public summary's PLAY AGAIN) | game: save the `callsign` setting, → `playAgain { name, loadout: getLoadout() }` | UI |
| `UI_BACK_TO_ROOM` | `ui:backtoroom` | `{}` | shell (a private summary's BACK TO ROOM) | game → `backToRoom` (the summary closes on the `roomState` that says this player is back, or gives way to the room's `matchStart`) | UI |
| `UI_CANCEL_QUICK_PLAY` | `ui:cancelquickplay` | `{}` | shell (Home's CANCEL while a match is being found) | game → `leaveRoom`. **Per request**: `game` counts the room requests it sent (`createRoom`, `joinRoom`, `quickPlay`) and the answers, in order (a first `roomState`, or an `error` with a room refusal code); every request sent before the CANCEL is cancelled, one sent after it is not. A room the Quick Play already joined is left (`ROOM_LEFT {reason: 'left'}`); the answer to a cancelled request still on its way is dropped unseen when it comes (its `roomState`, and the `matchStart` behind it, which has no room). A `roomState` from the room just left with the same `you` is a broadcast still in flight, never a join (a new join gets a new id) | UI |

**Leaving a room** (the local player stops being in a room: `UI_LEAVE_ROOM`, or a `kicked`
message). `game` does, in this order: (1) clear its room and match state, so `getRoom()` and
`getMatch()` return `null`; (2) if a match was active (app state `loading` … `postmatch`) emit
`MATCH_CLOSED`; (3) emit `ROOM_LEFT {reason: 'left' | 'kicked', kick?}` (`kick`: the `kicked` message's
reason). The app then goes to `menu`
through the `MATCH_CLOSED` row of 7.1 (or the `lobby` + `ROOM_LEFT` row when no match was
active); the shell toasts a kick: "You were removed from the room." (a warning), for `summary` the quiet
"Back at the menu after ten minutes on the results.", for `server` "The server stopped that match. Press
Play for another." After its own `leaveRoom` the client ignores a `roomState` from that room still in
flight (it is not a join), and a `matchStart` that comes without a room. On a **lost connection** `game` clears the same state and emits
only `ROOM_LEFT {reason:'disconnected'}` (no `MATCH_CLOSED`): the `NET_STATUS` row of 7.1 owns
that transition.

How `game` derives the local-only SRV events while draining a snapshot (in event order):

- `fire`: shooter is local → drop. Otherwise build a `ShotEvent` with `fillRemoteShot`
  (`shared/simEvents.js`: re-trace every pellet from `(ox, oy, oz)` toward its end with
  `maxDist = |end - origin| + 0.05` and the weapon's `penPower`; `hit` = the pellet's wire kind;
  `delay` per 7.5) → `REMOTE_FIRE`; for enemies, every pellet whose segment passes within 2.5 m
  of the camera without ending there → one `NEAR_MISS` per shot (for the closest such pellet,
  with its world impact point when it ended on the world).
- `hit` → `HIT`; attacker local → `HIT_DEALT`; victim local → `LOCAL_DAMAGED`.
- `kill` → mark the victim's view dead (7.5), then `KILL`, `PLAYER_DIED`; victim local →
  `input.resetSlots()`, `LOCAL_DIED` (`respawnAt = ev.time + RESPAWN_DELAY·1000`); killer
  local → on a headshot `SCORE_POPUP {points: head, label: 'HEADSHOT', medals: []}` (`head` = `SCORE.HEADSHOT`), then
  `SCORE_POPUP {points: ev.score - head, label: 'KILL', medals: medalIds(ev.medals)}` (the popup stacks newest on top,
  streaks: the kill's line, named, over its bonus)
  and one `MEDAL` per id; local id in `assists` → `SCORE_POPUP {points: SCORE.ASSIST, label: 'ASSIST', medals: []}`.
- `spawn` → `PLAYER_SPAWNED`; local → adopt `snapshot.self`, `input.resetSlots()`,
  `LOCAL_SPAWNED`; if the local player was dead (a real respawn) also set the view yaw to the
  spawn yaw and the pitch to 0. A `spawn` for a player who is already alive is a pre-round
  re-equip (4.2 `setLoadout`): the view angles stay as they are.
- `throw` → `THROW`; `melee` → `MELEE`; `reload` (not local) → `REMOTE_RELOAD`; `bounce` →
  `PROJECTILE_BOUNCE`; `announce` → `ANNOUNCE`; `streak` with `sweepUntil > 0` → `SWEEP`;
  `rung` → `GUN_RUNG` `{ playerId: ev.id, rung: ev.rung, up: ev.up, weaponId }` where `weaponId`
  is the ladder id for that rung (`shared/gungame.js`).
- `tag` → `DOG_TAG` `{ action: 'spawn', id, x, y, z, team }` and the tag is recorded on
  `getMatch().tags`. `tagtake` → `DOG_TAG` `{ action: 'take', id, by, confirm }` and that id is
  dropped from the list, and when `by` is the local player also
  `SCORE_POPUP` `{ points: confirm ? SCORE.CONFIRM : SCORE.DENY, label: confirm ? 'KILL CONFIRMED' : 'KILL DENIED', medals: [] }`.
  `tagend` → `DOG_TAG` `{ action: 'end', id }` and that id is dropped from the list. The three tag
  events are applied even while the app is still loading, so a tag that dropped before the world
  was shown is still on the ground.
- `explode` → drop that projectile from `getProjectiles()`, then `EXPLOSION`; if
  `kind === 'flash'` and the local player is alive:
  `flashEffect(out, EQUIPMENT.flash, dist, dot(viewDir, dirToFlash), ctx.world.lineOfSight(eye, flash))`
  and, when `intensity > 0`, `FLASHED`.
- After the events: diff `snapshot.smokes` against the known set → `SMOKE_START` / `SMOKE_END`;
  `scores` or `teamScores` changed → `SCORE_CHANGED`; `phase` changed → `PHASE_CHANGED`.

---

## 9. Client module APIs

Every factory returns one object that implements the lifecycle of 7.3 **plus** the members listed
here. "Reads" lists the `ctx` members a module is expected to use; anything else it needs from a
peer is a contract gap to report. A module object may carry further members for its own files
(the shell's panels call back into the shell, for example); they are private, and a peer MUST
NOT call anything that is not listed in this section. Budgets are for the `high` preset on a
mid-range discrete GPU. Every skeleton in the tree already exposes every member listed here
(1.4), and the integration check compares the live `ctx` objects against these lists.

### 9.1 core — `ctx.input`, `ctx.settings`, `ctx.debug`

```js
// ctx.input
update(frame)
getMode() -> 'game' | 'ui' | 'chat'                       // 7.7
getDevice() -> 'kbm' | 'touch' | 'gamepad'                // 7.7: the device driving now; a touch page nobody has used yet is 'touch'
getButtons() -> number                                     // BUTTON bits held now OR pressed since the previous call (press latch, below); 0 unless mode is 'game'
consumeLook(out: {dx, dy}) -> out                          // device look counts since the last call (dy > 0 = moved down); zeros unless 'game'
isTouchEnabled() -> boolean
setTouchMove(x, y, autoSprint)                             // touch joystick; cardinal directions become existing movement bits
addTouchLook(dx, dy)                                       // touch drag delta, multiplied by touchSensitivity
setTouchButton(action, down, pointerId)                    // touch controls mapped to existing actions
getDesiredSlot() -> 0 | 1 | 2 ;  setDesiredSlot(slot)       // 2 = KNIFE_SLOT; setDesiredSlot takes cmdSlot(slot): anything else is 0
resetSlots()                                               // death / spawn (game): desired slot 0 and the sidearm (1) behind Q, as on a fresh spawn
isPointerLocked() -> boolean ;  exitPointerLock()
requestPointerLock() -> Promise<boolean>                  // 7.7: one press, one request (waits out the browser's exit cooldown); true once held
isLockPending() -> boolean                                 // 7.7: a press's lock is waiting for the cooldown or the browser's answer
setBlocked(boolean)                                          // suppresses input until false; clears held input on block
isDown(action) -> boolean                                  // 'scoreboard': held; any other action: held in 'game' mode (key, pad or touch), e.g. the HUD's first-move check
getBindings() -> Array<{ action, label, keys: string[] }>  // display order, for the Controls screen
setOverride(fn | null)                                     // dev: fn(frame) -> { buttons, dx, dy, slot } replaces the devices (botplay); slot through cmdSlot
```

Bindings (fixed): `W A S D` move · mouse look · `LMB` fire · `RMB` aim · `Shift` sprint ·
`C` crouch (slide while sprinting; Ctrl is deliberately not a default: Ctrl+W closes the tab) · `Space` jump · `R` reload · `1` primary · `2` sidearm ·
`3` knife (`KNIFE_SLOT`) · wheel down / up next / previous weapon (primary → sidearm → knife,
wrapping; every slot always holds something, so none is skipped); wheel up / down also zoom a
variable-zoom scope in / out while scoped (`zoomIn` / `zoomOut`; a zoom takes the press from weapon
switching on the same key, and the pair raises no duplicate warning) · `Q` / `E` lean left / right (hold, or toggle:
`leanToggle`; 5.2 rule 14) · `X` last weapon (the slot held before the current one) · `G` lethal (hold to cook) · `F` tactical · `V` melee · `Tab` scoreboard ·
`Enter` chat (all) · `Y` chat (team) · `L` loadout (while dead, before the match starts, or just after you spawn: the spawn swap window) · `Esc` pause ·
mute has **no key by default** (polish 3, 2026-11-26: many shooters use M for the map, and M had muted the owner's game for days; Settings > Sound keeps Mute, and a key bound to `mute` in Controls toggles it: core toggles the `muted` setting itself). In `'game'` mode `preventDefault` is applied to
every bound key. Listener phase, editable targets and which actions fire in which mode are pinned
in 7.7.

**Stored bindings and the defaults.** `cleanBindings` fills every action a stored value lacks with its
default, and a list the stored value does have is the player's own (shared keys and empty lists
included). Saved settings are migrated, never reset; for a profile saved before the knife (the zoom defaults reach every profile without zoom lists, so every older one):
- A stored `Wheel` (the old single wheel code) on `swap`, where the old defaults put it, is dropped.
  On any other action it was the player's own choice, and it never costs them a keyboard key: the
  action keeps its other keys first, in their stored order, and the wheel fills the slots left (two
  keys per action), `WheelDown` then `WheelUp` (the CS convention for a wheel jump). So
  `jump: ['Space', 'Wheel']` becomes `['Space', 'WheelDown']`, and `jump: ['Wheel']` becomes
  `['WheelDown', 'WheelUp']`.
- `weapon3` (`Digit3`), `nextWeapon` (`WheelDown`) and `prevWeapon` (`WheelUp`), which such a
  profile has no entry for, get their default key only when no other action already holds it after
  the step above; otherwise they are left unbound (the Controls row says "Not bound"). A key the
  player had put on another action is never also given to a switch, which would swallow that
  action on the same tick (5.3 rule 2 runs first).
- When any action of the profile had a custom `Wheel` (one not on `swap`), `nextWeapon` and
  `prevWeapon` get no wheel default at all, even for a direction left free: that player uses the
  wheel for something else. They stay unbound unless the profile stored them.
- `zoomIn` (`WheelUp`) and `zoomOut` (`WheelDown`), which such a profile has no entry for, follow the
  same two rules (a custom `Wheel` anywhere leaves them unbound; so does any action other than
  `nextWeapon` / `prevWeapon` holding their direction), except that `nextWeapon` and `prevWeapon`
  holding the same direction does not block them: while scoped the zoom takes the press, and
  otherwise the weapon switch gets it. A stored zoom list is always kept.

And for a profile saved before peek & fire (one with neither a `leanLeft` nor a `leanRight` list;
a stored lean list is the player's own, so this runs once):
- A `swap` that is exactly the old default `['KeyQ']` after cleaning (the older default
  `['KeyQ', 'Wheel']` included, whose `Wheel` the rule above drops) becomes `['KeyX']`, unless
  another action already holds `KeyX`. A customised `swap` is kept.
- `leanLeft` (`KeyQ`) and `leanRight` (`KeyE`) then join the new-default rule above (the `weapon3`
  rule): each gets its key only when no other action holds it; otherwise it is left unbound.

Cleaning a cleaned object changes nothing.

**Press latch.** `getButtons()` is read once per fixed step, and at low frame rates a whole click
can begin and end between two reads. `input` therefore latches every bit that goes down:
`getButtons()` returns the bits held now OR'ed with every bit pressed since the previous call,
then clears the latch. A tap shorter than a frame yields exactly one cmd with the bit set (the
next cmd has it clear, so the sim sees a clean press edge), and two fast clicks stay two. Outside
`'game'` mode it returns 0 and clears the latch.

```js
// ctx.settings  (keys and ranges: the Settings typedef)
get(key) -> value ;  getAll() -> Settings (copy) ;  defaults: Settings
set(key, value)            // core and netplay only; clamps / validates; persists (debounced); emits SETTINGS_CHANGED
reset()                    // every key back to its default EXCEPT callsign and loadout; one SETTINGS_CHANGED per key that changed
```

Storage key `unkneel.settings.v1` (`SETTINGS_KEY`); when it is empty, the settings saved under the former name (`LEGACY_SETTINGS_KEY = 'breachline.settings.v1'`) are read once and written to the new key at once. `loadout` is always stored sanitised; `callsign` is stored
through `sanitizeName` ('' if invalid). URL params `quality` and `mute` override without persisting;
`override(key, value)` sets such a session-only value from code before boot (announced to nobody; an explicit
set() of the key ends it, as it ends a URL override): a CrazyGames page's starting preset (9.14).
Touch and gamepad sensitivity, touch-button opacity and size are validated and persisted like the
other settings. So is the HUD size (`hudSize`: `'small' | 'medium' | 'large'`, default `'medium'`;
`shared/hudSize.js` `HUD_SIZES`, and `HUD_SIZE_SCALE` 0.85 / 1 / 1.2 for the HUD's `--hud-size`, 9.13);
anything else is Medium.
The record carries its version (`_v`, `SETTINGS_VERSION` 9: version 9 added the `fullscreen`
switch, on by default; a record without it is on). A record older than 2 whose `fov` is
still the old default 90 moves to 103; one older than 3 whose `scopeSurround` is still the old
default 0.55 moves to `SCOPE_SURROUND.def` (0.8). A newer record keeps those values as chosen.
A record older than 4 gets `aimFeel: 'steady'` whatever it held (the F8 A/B key saved whichever feel
was flipped last, so a stored Classic proves no choice); a Classic picked after that is kept. A record older than 5 whose `bindings.mute` is exactly the old default `['KeyM']` gets `[]` (mute unbound, the new default); any other mute list (two keys, another key, none) is the player's own and is kept, and so is an M bound after it. A record
older than 6 gets `gunFeel: 'heavy'` whatever it held (polish 5: Heavy is the only gun feel, 7.6), and
the setting takes no other value (anything set or stored reads Heavy). A record older than 7 whose `showPing` is `true` gets `false` (firstmin-1: the ping is off by default and the HUD shows it by itself only while it is slow, 9.13; a stored on was the old default, never a choice); one turned on after it is kept. A
record of an older version (or one found under the former name) is written back at once, migrated,
with its new `_v`, so each migration runs once; a fresh guest has nothing stored and gets the defaults.
Defaults are the ones in the `Settings` typedef (among them `showFps: false`, `showPing: false`,
`quality: 'auto'`, hold-to-aim and hold-to-crouch). Every value is validated on the way in,
whatever its source (UI, a peer, an old or hand-edited storage entry): numbers are clamped to
their range, anything else invalid becomes the default.

**Crosshair code.** `shared/crosshair.js` encodes the twelve `crosshair*` keys as `BL1-` + one token per field; a code that does not decode changes nothing.

```js
// ctx.debug
errors: Array<{ time, source, message, stack }>
reportError(source: string, err)
stats() -> { fps, frameMs, drawCalls, triangles, textures, geometries, ping, players, lensCalls }
     // lensCalls: engine.getStats().lensCalls (the scope lens's world pass, 0 without a lens); the dev overlay adds "+N lens" after the calls
registerCommand(name: string, fn: (...args) => any)        // callable as window.__bl.exec(name, ...args)
log(...args)                                               // console.debug unless params.debug
frame: FrameInfo                                           // the reused object of the current frame (7.2)
```

**Fullscreen** (`client/src/core/fullscreen.js`, `ctx.fullscreen`). The owner, 2026-12-07: "its
not doing full screen automatically or atleast suggesting full screen for better experience". The
browser grants fullscreen only from a user gesture, so the ask rides the click that starts a match
(`UI_QUICK_PLAY`, `UI_START_MATCH`); `F` on its own toggles it anywhere (never while a field has the
focus: in the chat F is a letter); the `fullscreen` setting (on by default) turns the automatic ask
off, and a page that is already fullscreen is never asked again. `canFullscreen(doc)`,
`isFullscreen(doc)`, `setFullscreen(on, doc)` (a refusal is not an error: the answer says what the
page ended up as), `isFullscreenKey(ev)`, `isTyping(el)`, `wireFullscreen(ctx)`. The HUD says the
key once, in the status line, when a match goes live and the page is not fullscreen.

### 9.2 netplay — `ctx.net`

```js
connect() ;  disconnect()                 // connect: no-op while connecting or open. disconnect is "intentional" (no overlay, no auto-reconnect)
getStatus() -> 'idle' | 'connecting' | 'open' | 'closed'
send(str: string) -> boolean              // false when not open
poll() -> ({t, ...} | null)               // next queued decoded message; game drains this in update
snapshotAck() -> number                   // the newest snapshot frame this socket rebuilt: the `ack` of every input (4.5)
getPing() -> number                       // ms, the median of the last PING_SAMPLES (5) round trips
serverNow() -> number                     // estimated server ms (0 before the first pong)
getWelcome() -> welcome payload | null
watch(type: string, fn: (msg) => void) -> unsubscribe   // fn sees each frame of that type as it arrives, before poll() hands it out (app only: 7.1 step 4)
```

**The guest token.** `createNet({ storage })` keeps the server-signed guest token
(`client/src/net/identity.js`, localStorage key `GUEST_KEY = 'unkneel.guest'`) in memory and in
storage; a storage that is missing or throws is ignored, so a browser that blocks storage still
holds a minted token for the page session. `hello` carries it as `guest` when there is one
(from the very first page load, so the server keeps one row per browser). A `welcome` with
`guestToken` stores it **before** `NET_STATUS open` is emitted. `getGuestToken() -> string | null`
is private to `game`, like `serverTimeAt` (sign-in posts it, so the guest merges), and the app reads it
once after `net`'s init on CrazyGames (7.1 step 4: a browser with none is a first visit).

`net` sends `hello {v: PROTOCOL_VERSION, build: BUILD_ID, guest?}` on open, handles `welcome`, `ping` /
`pong` (offset = server time at the lowest-RTT sample of the last 10) and auto-reconnects with
back-off 1, 2, 4, 8, 8… s after an unintentional close, emitting `NET_STATUS` each time.
**The status is `'open'` only once `welcome` has arrived** (between socket open and `welcome` it
is still `'connecting'`), so `getWelcome()` is non-null whenever the status is `'open'`, and
`send()` returns `false` until then.
Everything else is queued untouched for `game`, the snapshots rebuilt on arrival by the socket's
reader (the socket takes binary frames as ArrayBuffers, `binaryType = 'arraybuffer'`, so they are
read at once and in order; a new socket empties the reader). A frame that does not rebuild is not
queued. UI modules may read `getStatus()` and `getPing()` only. `watch(type, fn)` lets the app read a
frame during the boot without taking it (CrazyGames' launch, 7.1 step 4: the map its `matchStart` names); the
frame is still queued for `game`, and a `fn` that throws
is reported (`net.watch`), never the frame lost. **Frames of a lost socket go with it**: a close that is
not final (a reconnect follows) empties the queue, so nobody drains a `roomState` or `matchStart` of a
socket the server has let go (it leaves its room on the close) after the fact (load-3: during the boot
nobody drains the queue). A final close keeps it: the `error VERSION` before a 4001 is still read.

- **Who connects.** `net.init()` does not open a socket. `app` calls `ctx.net.connect()` once
  at the end of boot (unless the session is offline: a `?offline=1` deep link), when every `NET_STATUS` subscriber exists,
  again on `UI_RETURN_TO_MENU`, and when Training is left on a page whose socket never opened (that deep link, 7.1); on a returning browser's CrazyGames launch (7.1 step 4) it calls it right after
  `net`'s own `init` instead, so subscribers wired later read the status as it is (`getStatus()`,
  `getWelcome()`: `account.js` takes `welcome.accounts` when it wires if the status is already
  `'open'`). Nobody else calls it; `connect()` is idempotent anyway.
- **No reconnect loop.** After a close with code `WS_CLOSE.VERSION` (4001) or `WS_CLOSE.ABUSE`
  (4008), or after `disconnect()`, `net` emits `NET_STATUS {status:'closed'}` once and stays
  closed until an explicit `connect()` (a stale tab must not hammer the server with `hello`s).
- `getPing()` is the client's own RTT (HUD): the median of its last `PING_SAMPLES` (5) hot ping round
  trips (`client/src/net/clockSync.js`), so one pong that came back late (a busy page or machine)
  does not show as ping for the next ten seconds; `net.stats` keeps the smoothed `jitter`. **On `MATCH_READY`** the
  shown ping and its jitter start over (`clockSync.resetPing()`: the ping is the lowest round trip of the clock's
  window until fresh samples come, the jitter 0, the clock's own window kept) and the pings burst again (load-3:
  pongs a page busy loading handled late, a CrazyGames boot with its socket open, read 120-534 ms on localhost at
  the round's start; the HUD and grenade prediction, `game/grenades.js`, read this ping). The ping shown for other players comes
  from the server (`LobbyPlayer.ping`, `ScoreRow.ping`), which measures it itself (6.1).

### 9.3 netplay — `ctx.game`

Read-only getters; returned objects are owned by `game` (2.5). Before a room / match exists the
"nothing" value in brackets is returned.

```js
// room
getRoom() -> RoomState | null
getLocalId() -> number [0]
isHost() -> boolean
getPlayer(id) -> LobbyPlayer | null
getPlayerName(id) -> string ['' ; id 0 -> '']
getTeamOf(id) -> TeamId [0]
isEnemy(id) -> boolean                    // relative to the local player; FFA: everyone else
getSelectableMaps() -> Array<{ id, name, blurb }>   // from welcome (the lobby picker; offline: selectableMaps())
getLoadout() -> Loadout                   // the saved loadout (what the next spawn will use)

// match
getMatch() -> MatchInfo | null
getPhase() -> number [-1]                 // PHASE.*
getPhaseTimeLeft() -> number              // ms, advanced locally between snapshots (0 = open ended)
getTeamScores() -> [number, number]
getScores() -> ScoreRow[]                 // sorted by score desc, then id
getScore(id) -> ScoreRow | null
getResult() -> MatchResult | null
isSweepActive() -> boolean                // enemies currently revealed to the local player
getMostWanted() -> number                 // MOST WANTED: the bounty's holder (the local player's own id too), 0 = nobody (6.4 "Bounty")
getServerTime() -> number                 // same as ctx.net.serverNow()

// account (game/account.js; the server's progression, 6.7)
getProfile() -> ProfileView | null        // the latest `profile` (null before the server sent one, and offline)
getProgress() -> MatchProgress | null     // only the `progress` whose matchId equals getResult()?.matchId
getAccountConfig() -> AccountConfig | null   // welcome.accounts while connected
getRoomRequestCount() -> number   // room requests (create, join, Quick Play) this page has sent, CrazyGames' launch Quick Play sent during the boot included (ctx.app.launchQuickPlaySent() when the session wires, 7.1); never reset (9.14), but a closed socket takes the requests it left unanswered with it (NET_STATUS closed, with a room or not: the answer accounting starts over too, so PLAY, Cancel, PLAY on the next socket never drops the room it lands in)
getAccountStatus() -> { status: 'offline'|'guest'|'account'|'signing-in', error: string }

// offline sessions (the app's: 7.1 UI_TRAINING and LEAVE TRAINING; below)
startOffline()                            // the offline match of ctx.session.options begins; a no-op online or while one runs
stopOffline()                             // it ends: the authority torn down, a start on its way dropped, its room left (8.6)

// local player
getLocalState() -> PlayerState | null     // predicted, latest tick. READ-ONLY.
getLocalView() -> LocalView               // always an object (active:false when there is no entity)
getSpread() -> number                     // radians; currentSpread(local state), 0 without entity
getScopeOverlay() -> number               // 0..1: scopeOverlayFor(def, adsProgress, aim feel) (5.7, 7.6 Aim feel): scopeOverlay weapons only, and 0 outside the first-person camera (the free and death cameras arm no lens), smoothstep(SCOPE_IN_FROM = 0.7, 1, adsProgress) in Classic, from 0.5 in Steady
getScopeZoom() -> number [0]              // the zoom of the gun in the hands: the step chosen for it (kept per weapon and aim feel for the page session,
                                          // through deaths and switches), else the feel's default (lensStepsFor: its adsZoom; the Longbow 3.3 in Steady); 0 without an entity, while dead, or with the knife
getKnifeSide() -> 0 | 1                   // the local player's running (or last) knife swing: 0 the forehand, 1 the backhand (7.6 Knife swing nudge and side; view and camera only)
stepScopeZoom(dir) -> boolean             // dir 1 | -1: one lens step in / out. true = the press was taken: alive, a gun in the hands and
                                          // scopeZoomActiveFor(def, adsProgress, aim feel) (5.7); still true at an end stop. false = nothing changed.
                                          // Client view only: never on the wire, never in PlayerState, never read by the sim or the bots
getCrosshairTarget() -> { id, enemy, distance } | null   // first living player on the aim ray, not through walls, sight blockers (world.sightBlocked: a bush, a sign panel) or smoke
                                          // (segmentBlockedBySmoke with getSmokes() and getServerTime()), max 150 m
getAimRay(outOrigin, outDir) -> boolean   // eye position and view direction
getDeathInfo() -> { killerId, killerName, cause, causeName, headshot, killerHp, respawnAt, bleed } | null   // while dead; bleed: RISE, the death was a bleed-out (the `finish` before the `kill` said so; firstrun-2)
getDownInfo() -> { at, until, byId, byName } | null   // RISE: while the local player is on its knees (server ms; the `down` event)
getSpawnSwap() -> number   // ms left of the local player's spawn swap window (4.2, 4.3), 0 when closed or not alive. The server's word
                           // (`spawnSwap`; offline the authority's, opened at each spawn), shown here: game/spawnSwap.js closes it early on
                           // the player's own LOCAL_FIRE, LOCAL_MELEE 'start', LOCAL_EQUIP 'throw', LOCAL_DAMAGED and HIT_DEALT, forgets it
                           // at LOCAL_DIED, and never reopens or extends it in that life. A change made in it holds the trigger and the
                           // grenades (FIRE, LETHAL, TACTICAL cleared from the cmds, `heldButtons()`) until the first snapshot after the
                           // server's answer (its re-equip is then in the prediction), or at once on an answer of 0, at most 2 s: a press
                           // within that round trip would be predicted with the old gun and never happen on the server (a phantom shot)
getCameraMode() -> 'cinematic' | 'first' | 'death' | 'replay' | 'free'
getReplay() -> object | null              // the killcam while it plays (7.5), Play of the Match from its card on, the outcome moment: { active, kind: 'killcam'|'potm'|'finale', phase: 'title'|'cut'|'play'|'finale', shot, shots, label, subjectId, subjectName, killerId, killerName,
                                          // dropperId, dropperName, cause, weapon (in words), headshot, killerHp, medals: string[] (the kill's medals bits by name:
                                          // what the killer earned on you), progress 0..1, held, rate (the clock's: 0 held, 0.45 slowed), scoped, hits,
                                          // words: string[] (Play of the Match: what the moment was, potm.js momentWords), outro (its fade to black) }; null otherwise
getReplayViews() -> RemotePlayerView[]    // the killcam's views of everyone but its subject (characters' replay roster); empty when none plays
getViewSubject() -> { id, view, state, team, camo } | null   // whose hands the viewmodel draws while the killcam plays (its eye as a LocalView, its ghost PlayerState)

// remote entities (interpolated at frame.renderTime; `alive` reconciled with events per 7.5)
getRemotePlayers() -> RemotePlayerView[]  // every other entity, alive or dead; array and objects reused each frame
getRemotePlayer(id) -> RemotePlayerView | null
getProjectiles() -> Array<{ id, kind: EquipmentId, x, y, z, vx, vy, vz, owner }>   // every grenade to draw this frame (below)
getSmokes() -> Array<{ id, x, y, z, radius, until }>     // SmokeState list as the server sent it (radius = full radius; use smokeRadiusNow for the current one)
getInterpDelay() -> number                // ms, the current interpolation delay (7.5)

// dev
setFreeCamera(pose: { x, y, z, yaw, pitch } | null)       // radians
teleport(x, y, z, yaw, pitch)                             // offline mode: moves the local player; online: free camera
```

Behaviour summary (details in 7.5, 7.6, 8): owns view angles (mouse look:
`yaw -= dx·0.0022·sensitivity·k`, `pitch -= dy·0.0022·sensitivity·k·(invertY ? -1 : 1)` with
`k = lerp(1, zoomSensitivityScale(vfov, fovNow)·adsSensitivity, blend)`, where `blend` is `adsProgress`, or on a `scopeOverlay` gun `scopeAlpha(scopeOverlayFor(def, adsProgress, feel), feel)`, the lens as drawn (its world stays at the hip FOV until the lens fades in, so the mouse stays at hip speed until then; at full scope both are 1; 7.6 Aim feel), and `fovNow` is the
aim FOV `adsFov(vfov, def, adsProgress, getScopeZoom())`, taken afresh for every look so a zoom step
applies to the next mouse motion), applies
`recoilKick` to them on every predicted shot and recovers toward the pre-burst aim at
`def.recoil.recovery` rad/s while not firing (never beyond what the player has already pulled
down), builds cmds, predicts, reconciles, emits events, interpolates, runs the camera rig.
Cosmetic tracer clipping: for local shots it tests each pellet against the interpolated enemy
views with `rayVsPlayer` and, on a hit before `trace.endT`, ends the `PelletTrace` there with
`hit = HIT_KIND.PLAYER` (no blood, no hitmarker: those wait for the server).

**Grenades in `getProjectiles()`.**

- *Other players' grenades*: positions interpolated from `snapshot.projectiles` at `renderTime`,
  velocity from the finite difference; removed the moment their `explode` event is drained.
- *The local player's own grenades*: simulated on the client with `stepProjectile` (5.8) from the
  predicted `out.throwAction`, starting on the tick `LOCAL_EQUIP {stage:'throw'}` is emitted, so
  the grenade leaves the hand with the throw animation instead of `RTT/2 + interpDelay` later and
  metres behind. It carries a negative temporary id until the `throw` event with
  `local: true` arrives (matched by kind, oldest first), then the server's `projId`; the
  `snapshot.projectiles` entry with that id is ignored. When the local fuse ends the grenade is
  kept at its last position until the matching `explode` event is drained (at most 500 ms), then
  released. A predicted grenade that is not confirmed by a `throw` event within 500 ms is
  removed (the throw was rejected by the server).

Budget: `game.update` ≤ 1.0 ms per frame with 11 remote players (snapshot decode included).

Offline sessions (Training, and the `?offline=1` dev mode): while `ctx.session.offline` (7.2), `game` is its
own authority. A `?offline=1…` deep link starts so (no socket): on the first `APP_STATE` with state `menu`
`game` calls its own `startOffline()`; Home's TRAINING starts one in a running page (7.1 `UI_TRAINING`).
`startOffline()` fetches the authority's chunk (`game/offline.js`, once a page), makes **a new authority
for every session** (its targets, scores, spawn turn and first blood start afresh), and it
fabricates a room (`ROOM_JOINED`) and a `LIVE` match (`MATCH_INCOMING`, with `mapHash` taken
from its own `loadMap`) on `ctx.session.options.map` (default `defaultMapId()`), whose `matchId` is
negative and new each session (-1, -2, …: never a server's, never the last session's, so a load
superseded by a leave stays stale, 7.1), and when `MATCH_READY`
arrives spawns the local player at ALPHA spawn 0 and acts as its
own authority (shots become `LOCAL_FIRE` only; `G`/`F` grenades fly with `stepProjectile` and
explode locally via the same `THROW` / `PROJECTILE_BOUNCE` / `EXPLOSION` / `SMOKE_*` events).
`&dummies=n` adds `n` `RemotePlayerView`s standing on FFA spawns (alternating teams) that take
damage, die and respawn on their spot, so characters, name tags, tracers and hits can be seen
without a server; with `&moving=1` the enemy ones side-step about their spot through the world's
collision (velocity on the view), and with `&hostile=1` every dummy is an enemy (BRAVO) (the options are
`ctx.session.options`: the URL's for a deep link). Home's **TRAINING** is this mode for players, **in the
page** (training-inline, 2026-11-27: it was a reload to `?offline=1&map=testrange&dummies=5&moving=1&hostile=1&knife=1`,
about 2.8 s in and 2.7 s back on the owner's laptop, with a debug address and Home's still instead of its flyover after):
the options `TRAINING` (`game/offline.js`, out of the first load: the test range, 5 targets, moving, hostile, the knife targets), the
address bar untouched. Measured with `tools/training-check.mjs` (headless, `low`, on the 4-thread laptop, three
before / after pairs run back to back, the laptop more or less busy): the press to the range live went from 8.9-11.4 s
cold and 5.9-10.7 s warm to 4.0-6.4 s and 1.3-3.5 s (about half or less; 0.3-0.4 s when the range is still Home's
backdrop), LEAVE to Home interactive from 2.1-4.4 s to 0.04-0.14 s, and Home's flyover is on 1.3-1.8 s after the
leave instead of 6.2-10.5 s. `stopOffline()` (7.1 LEAVE TRAINING) ends it: the authority is disposed and dropped
(`g.authority` null: nothing of it reaches the next match: no targets among the remote players, `LOADED` sent
again, no local resolution), a start still on its way (the chunk, `loadMap`, the knife targets' chunk) never
fabricates its room, and the fabricated room is left (8.6: `MATCH_CLOSED`, `ROOM_LEFT`), with no `leaveRoom`
for it. **The network session is untouched**: an in-page Training keeps the socket (and the account) as it was;
the account's own messages (an equip, a saved loadout slot) still go on it, never a room's (`send` is closed to
the room and match intents while offline; PLAY AGAIN is never offered there).
While offline `game` still drains it every frame: account messages are handled as ever, the server's room and
match frames are not this client's (`matchStart`, snapshots, `matchEnd`, a room's chat, `kicked`, idle
warnings are dropped; a system chat line, `from` 0, is still heard; a `roomState` and a room refusal go the
usual way, where one answering a room request counts as its answer and its room is ignored as a left one's,
and nothing else is joined or said over the range), and a closed socket forgets the requests it left
unanswered (it never leaves Training's room). Starting cancels any room request still unanswered (one
`leaveRoom`, as Home's CANCEL does) before the room is fabricated. A start that fails (its chunk does not
come) ends the session again (`UI_LEAVE_ROOM`) and toasts `TRAINING_FAILED` (core/sessionKind.js, "Training
did not open. Try again.", the words Home's status line uses for it too).

**Knife targets** (Training; `game/knifeLab.js`, tests/netplay-knife-style). There is one knife
(2026-11-24): Training's **K** and its variants (New / Old, then A Diagonal / B Reverse / C Flat) are
gone, so no toast, hint or style in the tally; every match, Training included, draws the New knife
(9.8 "The knife's motion"), the Old one only as a match's fallback while the New one's chunk is not
in (9.8; `core/knifeStyle.js` `setKnifeStyle` is left for the tests and dev tools that check the Old
knife's own motion, and nothing a player does reaches it). The offline authority
(`game/offline.js`) and `knifeLab.js` are chunks of their own: `game/index.js` `import()`s the
authority only offline, the authority `import()`s the targets when the match starts, and neither is
modulepreloaded (the build preloads only the entry's own `import()`s, `vite.config.js`
bootPreloads), so no online player downloads either (tests/build-size). The practice tally counts
the knife's hits and kills. With `&knife=1` the knife targets (`KNIFE_PIT`, `knifePit`; put down by
`offline.js`) stand in front of ALPHA spawn 0, put down through `world.moveBox` on the first tick:
one 1.6 m ahead facing the spawn (inside the knife's 2 m), one turned away, one side on, and one
5.6 m ahead walking 1.4 m to and fro over 7 s (about 1.3 m/s at most); they never strafe with
`&moving`.

**Gun feel key**: gone (polish 5, 2026-11-26): Heavy is the only gun feel (7.6), so Training's F9 and
`game/gunFeelKey.js` went with the choice; F9 does nothing in Training (tests/netplay-gunfeel).

### 9.4 engine — `ctx.engine`

```js
renderer: THREE.WebGLRenderer      // created on ctx.dom.canvas (never appends its own canvas)
scene: THREE.Scene                 // the world. Modules add / remove their own Object3Ds directly.
camera: THREE.PerspectiveCamera    // world camera (written only by game/cameraRig; fallback in 7.6)
viewScene: THREE.Scene             // first-person layer in WORLD coordinates: drawn after the world with depth cleared, before post
viewCamera: THREE.PerspectiveCamera   // child of viewScene; engine.update copies the world camera's pose into it (7.6)
sun: THREE.DirectionalLight        // read-only
uniforms: { time: {value}, windDir: {value: THREE.Vector2}, windStrength: {value} }   // share these objects in sway shaders

setLighting(preset: LightingPreset)                 // sun, sky, PMREM environment, fog, exposure, grade, wind
setStaticLights(lights: LightDef[])                 // [] clears. The nearest MAP_ACTIVE_LIGHTS (6) to the camera are live, faded in / out
flashLight(x, y, z, colorHex, intensity, range, duration)   // pooled dynamic point light (<= 3 live; reuses the oldest)
setViewLight(sun: number, sky: number)              // 0..1 multipliers for the first-person layer's sun and image-based light (viewmodel calls each frame)
setScopeLens(amount: number, fovDeg: number)        // arms the scope lens for the NEXT render() only (every render() takes and clears it; the camera
     // rig calls it each frame the scope is up, 7.6): `amount` 0..1 fades it in (above 1 counts as 1), `fovDeg` is the vertical FOV it
     // shows (LocalView.scopeFov). An amount that is not a positive number, or a FOV that is not finite and within 0..180, means no lens.
     // Never throws, before init included. The lens is a circle of radius round(canvasHeight × SCOPE_LENS) CSS px at the canvas centre
     // (the HUD's own formula): a second render of `scene` alone (never viewScene) into a square target of the scene target's format,
     // from `camera`'s pose at the FOV that keeps fovDeg's focal on screen, composited after the first-person layer. The picture sits on
     // the buffer's pixel grid (an even span of buffer pixels around the pixel corner nearest the centre: at full resolution every pixel
     // samples one texel centre); its resolution is that span × the preset's lens scale (low and medium below 1, high and ultra 1).
     // While the lens is fully up (amount >= 1) the sun shadow map refreshes at half the preset's rate, back to full rate the frame
     // the amount drops below 1. Where the lens fill dominates, the lens draws its occluders depth-only first, so its picture pass
     // shades each pixel about once (the picture is unchanged). quality.js lensDepthFirst(preset, gpu, fillBound) decides: a
     // full-resolution preset (high, ultra: DETAIL.lensDepthFirst), never a tile-based GPU (Apple, Adreno, Mali, PowerVR: they
     // reject hidden fragments in hardware), and then any GPU classifyGpu does not rate 'high' (integrated, unknown), or a discrete
     // one once the engine has latched `fillBound`: auto quality, the governor holding the pixel ratio below its cap with nothing
     // on trial (provesFillBound); the latch resets on every preset change. Every mesh of `scene` that isLensOccluder() accepts
     // (scopeLens.js: one material that declares `userData.lensOccluder`, opaque, normal blending, no alpha test or hash, a less
     // or less-equal depth test, depth and colour writes on, no polygon offset pushing it back, no clipping planes or stencil
     // writes, not back-faced, no wireframe or displacement map, allowOverride; never a skinned mesh) and that the picture camera
     // sees, re-marked every lensed frame, is drawn with a depth-only material pushed back by a polygon offset (1, 4), sorted by
     // mesh kind and then front to back. Layer 31 is the engine's: it marks those meshes and the lights of `scene` the picture
     // camera sees, for that pass; no other module uses three.js layers. The depth pass's programs are compiled at init, on every
     // preset change (a preset sets the world's light count, which three keys programs on) and on a context restore, for every
     // preset and GPU that could use the pass whatever the latch says later (lensDepthFirstCandidate), never on a lost context,
     // so no scope-in compiles
screenFx: {
  pulseDamage(amount)            // 0..1 red vignette pulse, decays in ~0.6 s
  setDamage(level)               // 0..1 persistent vignette (low health)
  setDesaturation(level)         // 0..1
  flash(intensity, duration)     // white-out at `intensity`, fading out over `duration` seconds
  shock(strength, duration)      // 0..1 radial blur + chromatic split pulse
  setBlur(level)                 // 0..1 soft blur + dim (pause / end screen backdrop)
  reset()
}
setQuality(preset: 'auto'|'low'|'medium'|'high'|'ultra') ;  getQuality() -> { preset, auto, pixelRatio, params: QualityParams, pending: string | null, progress: number | null }
     // progress: how far the pending preset is, 0..0.99 (the share of the first pass's compile units run, a later pass from
     // 0.9; never goes back); null with nothing pending. Settings shows it on the Quality row (9.12).
     // A preset change never freezes the frame (presetSwitch.js, programQueue.js). A preset sets the light counts every lit
     // program is keyed on (and the camo shader on low, and SMAA's passes), so the first frame drawn under it used to link
     // every program the world draws with at once: about 30 s of one frame on an Intel HD 4000. setQuality returns at once;
     // the preset in force stays in force, and on screen, while the new one's programs compile behind it (getQuality().pending
     // names it): every object of scene and viewScene against stand-in scenes holding the light set the preset will show
     // (lights.visibilityFor; one dedup set per scene: a material both draw is two programs), each also drawn once, after it
     // links, into a 4 x 4 target of the frame's format under those lights (warmDraw: the GPU process builds more on a
     // program's first draw with a vertex layout and an output format, ANGLE's D3D11 variants; 0.6-1.7 s on the switch frame
     // with the main thread idle; drawAhead in warmDraw.js: in the same render a stand-in on a material three never draws
     // puts the object's vertex buffers, and an instanced mesh's instance attributes, on the GPU first, because a direct
     // draw uploads none and three keeps the vertex-array state it built without them for every later draw of that
     // geometry and program: bodiless soldiers, 2026-11-22), the shadow pass's depth programs
     // (a depth material dressed as WebGLShadowMap dresses its own, against the world's lights with no fog or environment, as
     // that pass draws),
     // the scope lens's depth-first pass and the post passes the preset adds (post.prepare), what it draws into allocated and
     // cleared (shadowRig.prepare: a shadow map of the next size, swapped in by setQuality; post.prepareTargets: GTAO, bloom,
     // SMAA targets and textures), each program's first use (its logs and uniform table) taken as soon as it links, each compile run under the
     // preset hooks (addPresetHook) and aside (programQueue.js compileAside): every material keeps the program, uniforms and
     // light values the frame draws with, as three would otherwise make the new, still-linking program current and an unlit
     // material is never re-checked (a 4.7 s frame in a match), and wire shared light uniforms to the stand-in (a shorter
     // light array threw in upload). A pass that still made programs is followed by another (at most 3, for objects that
     // came into the scenes meanwhile; a later pass plans only what an earlier one has not run: the job keeps a memo, so no
     // warm draw is done twice; at most 6). On WORLD_LOADED and when the app calls prepareScenes (the scenes changed: Home's
     // backdrop gave way to a match) a preparation drops its run and plans again from the scenes as they are, so it never
     // goes in on a world it did not compile for. During a match load it is held (WORLD_LOADED in the loading state,
     // prepareScenes) so its links never delay the match's warm-up or first frames, and taken up, replanned, when
     // prepareScenes is done; it then goes on in the match at one link at a time. A
     // preparation dropped (replaced, the preset in force picked back, dispose) frees what it made ahead (the shadow map,
     // post.trim: every post target and the SMAA pass the preset in force does not draw into), and so does a switch.
     // Then the preset goes in (applyQuality, QUALITY_CHANGED) on a frame that links nothing,
     // and the queue runs no unit for 30 steps (the warm-ups QUALITY_CHANGED queues wait out the switch's first frames).
     // Behind the loading screen (no link limit) those steps count down but run their units: nothing is on screen to
     // protect (load-2: boot's own preset hold, still counting down after Home, held the match's warm-up back 0.7 s).
     // A later request supersedes one still preparing (the superseded preset never goes in); the auto step-down goes the
     // same way, never while a change is preparing. At once instead (as before): the preset already in force, before the
     // first frame drawn with the world, on a lost context (a restore puts a pending preset in at once: everything
     // compiles again anyway), and without KHR_parallel_shader_compile (nothing can link behind the frame there).
     // Measured on the HD 4000 laptop (drydock, Home, low -> ultra): one 29.9 s frame before; after, Ultra is in force
     // 23-42 s after the pick and no frame of the change goes over 34 ms (one run of three had one 435 ms frame); in a bot
     // match the frames while it prepares stay at the match's own 36-54 ms (90 once). The frame a preset goes in links no
     // program but still takes 250-660 ms there (offline drydock: low -> high 664, high -> ultra 251 with nothing compiled,
     // ultra -> low 262), mostly outside script; the preset's new targets and texture uploads are the likely cost, not
     // yet split further.
prepareScenes(onProgress?: (fraction) => void) -> Promise<boolean>
     // Every program both scenes draw with under the preset in force, through the program queue with the same units as a
     // preset change (and its warm draws): the app awaits it behind the loading screen (7.1). false if the queue was reset.
     // The post passes' warm draws draw the final pass into the warm target only when SMAA follows it (then that is its
     // output); otherwise it goes to the canvas, whose program precompile() made at init, and drawn into a target it would be
     // another program no frame draws, linked in the warm-up (load-2: engine-final-f--- on low, 455 ms on the HD 4000).
addPresetHook(hook: { enter?(preset), exit?() }) -> () => void
     // enter(preset) runs before and exit() after each compile of a preset being prepared: a module whose materials the
     // preset changes shows them as that preset will (materials: the camo shader, 9.5). Returns the remover
resize(width, height)                               // engine subscribes to EV.RESIZE and calls this itself; public for the viewer
update(dt, frame) ;  render(dt, frame)
precompile(object3d) -> Promise<void>               // compile shaders off the critical path
     // Through the engine's program queue (programQueue.js), driven by update(): a few milliseconds of compile calls a frame
     // (COMPILE_BUDGET_MS 4; one call may run over) and one program linking at a time (LINKS_IN_FLIGHT 1; three's isReady
     // over KHR_parallel_shader_compile) while the game is on screen: thirty links at once starve a two-core laptop's frames
     // (100-500 ms each while they finish). Behind the loading screen, or with no frame for 1 s (a timer then steps it),
     // any number link at once, and compile calls and warm draws run within 12 ms a step (LOADING_BUDGET_MS). Before the first world is built (boot, until WORLD_LOADED) it
     // submits everything at once (three's compileAsync), as the warm-ups always did: the menu's world reuses what they make.
     // Resolves once every program is linked
getStats() -> { drawCalls, triangles, shadowCalls, shadowTriangles, textures, geometries, programs, pixelRatio, lensCalls, lensTriangles }
     // drawCalls / triangles = the main colour pass of scene + viewScene only; the sun shadow pass is reported separately, and so is
     // the scope lens's world passes (lensCalls / lensTriangles: its depth-first pass and its picture, 0 without a lens; its masks and
     // composite are not counted).
     // shadowCalls / shadowTriangles are 0 on a frame whose shadow refresh a fully raised lens held back
getMaxAnisotropy() -> number
project(x, y, z, out: {x, y, behind}) -> out        // world -> CSS pixels of the canvas
setPreview({ object, element, spin = 0.5, distance?, fov = 30 } | null)
     // draws `object` on a neutral lit stage into the screen rectangle of the DOM element (a
     // transparent hole in a page above the canvas), scissored on the main canvas; null turns it off.
     // The shell no longer uses it (its loadout plate is opaque: 9.12); the render harness does
warmFrames(n?: number) -> Promise<boolean>
     // draws n frames of the world (behind an opaque screen too) and resolves true once they are drawn; false at once without
     // a renderer or with the context lost: the match load's warm frames for a match joined in progress (7.1 step 5)
setWorldVisible(visible: boolean)
     // false while an opaque shell screen covers the canvas (shared/screens.js OPAQUE_SCREENS: menu, lobby, loading,
     // postmatch; the shell calls it whenever its root screen changes, 9.12). Hidden, render() draws no shadow map,
     // world, first-person layer, scope lens or post chain (the canvas keeps its last picture, under the screen), except
     // WORLD_WARM_FRAMES (2) frames after hiding, and after a WORLD_LOADED, a preset change or a context restore that
     // happens while hidden, so their textures and buffers upload behind the screen: the menu's backdrop world and a preset
     // chosen in Settings from the menu. Not (load-2) after hiding while a first world is being built and none has loaded
     // (`ctx.app.isLoadingWorld()`, CrazyGames' early world, 7.1: nothing to upload, and those frames drew only the sky, the
     // motes and the post chain, linking their programs in the frame, 660 ms on the HD 4000 at the CrazyGames menu; with no
     // world and none building, the site's Home before its backdrop, they draw as before, so those links never land when the
     // backdrop comes in under an interactive Home), nor after a WORLD_LOADED during a match load (the app state `loading`): prepareScenes
     // compiles and draws it behind the loading screen (7.1), and a warm frame first would link its programs in the frame
     // (`worldGate.loaded(matchLoading)`). Cold, guided: 14.7 / 14.4 / 14.3 s → 14.0 / 13.8 / 13.6 s to the first
     // `gameplayStart`. update() keeps running; the auto governor does not count
     // hidden frames and waits its grace period after the world shows again. Anything but `false` shows it (default).
     // getStats() reads 0 draws on a hidden frame
```

`QualityParams` per preset (`engine` exports `QUALITY`; `auto` picks one from the GPU string —
software renderers and unknown GPUs → `low`, integrated → `medium`, else `high` — then scales
`pixelRatio` between 0.6 and `pixelRatioMax` to hold the frame time under 16.7 ms: down 10% after
2 s above 20 ms, up 5% after 5 s under 12 ms):

| Param | low | medium | high | ultra |
|---|---|---|---|---|
| `pixelRatioMax` | 1.0 | 1.25 | 1.5 | 2.0 |
| `shadowMapSize` | 1024 | 2048 | 2048 | 4096 |
| `ao` (GTAO) | false | false | true | true |
| `bloom` | false | true | true | true |
| `aa` | `'fxaa'` | `'fxaa'` | `'smaa'` | `'smaa'` |
| `grain` + chromatic aberration | false | true | true | true |
| `textureSize` | 512 | 512 | 1024 | 1024 |
| `anisotropy` | 2 | 4 | 8 | 16 |
| `particleScale` | 0.4 | 0.7 | 1.0 | 1.3 |
| `decalMax` | 64 | 128 | 256 | 512 |
| `staticLights` | 1 | 4 | 6 | 6 |
| `dynamicLights` | 1 | 2 | 3 | 3 |
| `aoBakeSamples` | 8 | 12 | 16 | 24 |

Rendering contract: sRGB output, ACES filmic, `physicallyCorrectLights` semantics (three r187
default), one shadow-casting sun (`renderer.shadowMap.type = THREE.PCFShadowMap`: three r187
removed `PCFSoftShadowMap`, which now only warns and falls back; frustum ≈ 70 m, follows
`camera` with texel snapping), `scene.environment` = PMREM of the lighting sky below (so every
`MeshStandardMaterial` gets IBL for free), exponential fog. Post chain: world pass → first-person pass → scope lens (world only, composited as a circle) → GTAO → bloom → sun glare → grade
(+ screenFx, vignette, grain, CA) → AA → output. **The world's look** (firstmin-2: the low preset read as an asset-store
yard, flat light, no haze, no grade): every map's `LightingPreset` is a filmic grade in the final pass's own curve
(contrast ≥ 1.12, split tone ≥ 0.55, warm lights over cool shade, vignette ≥ 0.32, saturation ≤ 0.92), haze you can
see at fighting range (its `FogExp2` 7–16% of the fog's colour at 40 m) and shade that reads as shade (sky fill
`ambientIntensity` at most 0.36 of `sunIntensity`), pinned by tests/engine-render. Railyard is toned down at the
owner's word (the firstmin-2 review: too orange, and the distance lost in haze): a dusk haze, not an orange one (fog
`0xb4927a`, temperature at most 0.3; were `0xc4845c` and 0.42), and main's haze, at most 4% at 40 m (`fogDensity`
0.005; the first cut's 0.0082, +64%, lost the enemy at 40 m). By `tools/readability.mjs` (11 dummies at 15 and
40 m) the share of an enemy's pixels lost in its background was 0.195 on main, 0.219 with the first cut and is 0.202
now (four runs, 0.199 to 0.207; the orange tone read better, so the rest of the gap is the price of less orange).
Moody by its grade and shade. And **sun glare** on every
preset (no texture tap: arithmetic in the final pass): `look.placeSun` puts the sun on screen each frame (u, v,
strength `SUN_GLARE` 0.5, fading out over 0.3 of the frame past its edge, none behind the camera, and none
under a roof: × smoothstep of the baked sky visibility at the camera from 0.25 to 0.7, since indoors the eye
opens up and a brightness gate alone would light the wall you face) and the pass adds a two-lobe halo in the
sun's colour in scene light, on bright pixels only (smoothstep 0.3 to 0.95 of the exposed luma: a dark wall or a
body in front of the sun stays dark). The world holds 1 sun + a pool of 6 static + 3
dynamic spot lights; the light count changes only with the preset (`lights.setLimits` hides the
slots above `staticLights` + `dynamicLights`, unused visible ones sit at intensity 0), so shaders
never recompile mid-match. Low has 1 static + 1 dynamic = 2 spot lights, under the lite-path
threshold of 4 (`render/shaderPatches.js`: one shadow tap, and the finishes' lite path). The
first-person scene keeps its 5 mirrors on every preset but `low`, where it keeps only the
preset's counts (1 static mirror, 1 dynamic), so it
takes the lite path too. On `low` the engine also draws opaque objects nearest first
(`renderer.setOpaqueSort`: render order, then distance, before material), so the depth test
rejects hidden pixels before they are shaded; the environment draws the opaque backdrop at render
order 1000 (after every other opaque object, before the sky dome) on every preset. Emits `QUALITY_CHANGED`. Consumes `SETTINGS_CHANGED` (`quality`), `RESIZE`.

- **Canvas.** The renderer is created on `ctx.dom.canvas` (`#gl`, laid out by
  `shared/ui/layers.css`) and sized with `renderer.setSize(width, height, false)` (never writes
  CSS) from `RESIZE`, which `core` emits once at the end of boot and on every window resize.
- **The sky as a light source.** The three `Sky` addon is a picture of a sky, not a calibrated
  light: used raw as `scene.environment` it is about eleven times too bright at exposure 1 and
  its irradiance is 0.19 : 0.47 : 1 in linear RGB (real skylight is near 0.6 : 0.75 : 1), which
  blows everything out and turns every shadow navy. `setLighting(preset)` therefore builds two
  things from the preset's `skyTurbidity`, `skyRayleigh`, `skyMie`, `skyMieG` and `sunDir`:
  1. the **visible sky** (dome or background): the addon as it is, with `cloudCoverage` the preset's
     `skyClouds` (0 on every map but the overcast of Cordon and Bluestone, 2026-11-30: r187 draws clouds by default);
  2. the **lighting sky**, a second `Sky` instance captured into the PMREM, with
     `cloudCoverage = 0`, `showSunDisc = 0` (the `DirectionalLight` is the sun; the disc would
     count it twice) and its output desaturated to 30%:
     `mix(vec3(dot(colour, vec3(0.2126, 0.7152, 0.0722))), colour, 0.3)`, which moves the
     irradiance to 0.60 : 0.74 : 1 and leaves its luminance unchanged;
  3. `scene.environmentIntensity = preset.ambientIntensity × 0.19 × preset.sunIntensity / E`,
     where `E` is the luminance-weighted irradiance of that lighting sky on an upward surface,
     measured once per `setLighting` by rendering it into a small float target (8.834 for
     `DEFAULT_LIGHTING`; use that constant where float read-back is unavailable). With
     `ambientIntensity` 1 the sky then lights an upward surface with 19% of the sun's
     irradiance, a clear-day ratio.
  The same intensity serves `viewScene` (scaled by `setViewLight`), with its own studio texture
  (below, "First-person layer"). The reference
  implementation is `client/dev/stage.js` (`desaturateSky`, `measureSkyIrradiance`): the viewer
  stage of 11.3 is this recipe for `DEFAULT_LIGHTING`, so an asset tuned in the viewer looks the
  same in the game. The engine owner ports those functions (modules cannot import each other).
  Both captures, this sky's and the first-person studio's (below), go through one `PMREMGenerator` per renderer
  (`render/pmrem.js` `pmremFor`, coldstart), kept for the context's life: its GGX and integration programs link once,
  not twice per `setLighting`; a lost context drops it, the sky's `dispose` frees it.
  **The capture is put off** (coldstart): every `setLighting` (`init`'s `DEFAULT_LIGHTING`, a world's load, a context
  restored) does everything but the sky's capture, and until the first capture both scenes' environment is a stand-in (`sky.standIn`: a target the shared generator allocates
  as a capture does, same size, mip levels and mapping, never drawn into), so every program compiled before the
  first capture is the one the captured environment uses; meanwhile `sky.warmCapture` asks for every program a
  capture draws with (the lighting sky, the GGX and integration passes, the studio) without waiting for a link.
  The capture is made just before the world is first drawn: a frame that draws it, `prepareScenes`, `warmFrames`
  (`ensureCapture`). The boot's capture had the main thread wait about 1.2 s on those links on the HD 4000 laptop,
  before any later subsystem's `init`; a world's, at its build's start, held its downloads back (about 1 s at a
  warm boot, the links still running).
- **First-person layer.** `viewScene` is in world coordinates (7.6) and holds a non-shadow-casting
  directional light with the sun's direction and colour (re-set by `setLighting`). Its
  `environment` is its own **studio** (`render/viewProbe.js`), not the world's sky: the lighting
  sky lights a weapon a hand's width from the eye with a dim, nearly even dome and no ground, so a
  dark receiver shaded as one flat silhouette and no bevel caught a line of light. The studio is a
  sky of the lighting sky's own hue (its measured irradiance, `sky.irradianceRgb`), brighter at the
  zenith; a bright band just above the horizon (the line of light along every rounded edge, and the
  Fresnel rim of a silhouette); a ground falling from the horizon's level to a dark floor; and one
  soft key above the left shoulder, the band and the key leaning to the sun's colour, every hue
  muted to 30% of its saturation so a black gun stays black under a blue noon or an orange dusk
  (`viewProbeLevels`). Its levels are in the lighting sky's units, its sky levelled to the lighting sky's mean
  radiance (the band and the small key add more to reflections than to light), and it uses the sky's
  `environmentIntensity`: the arms are lit about as bright as the wall beside them, only with more shape. It is captured into a PMREM of the sky's size
  (so the same programs) by every `setLighting` (and again after a context restore), and authored
  in **camera space**: `engine.update` sets `viewScene.environmentRotation` to the camera's
  rotation every frame (`lockToCamera`), so the weapon wears the same light whichever way the
  player faces, while the view sun still lights it from the world's direction. Sun and studio are
  both scaled by `setViewLight`. `engine` adds `viewCamera` to `viewScene` and copies the world
  camera's position and quaternion into it every `update`.
- **Shadows** (who sets `castShadow` / `receiveShadow` for the one sun shadow map):

| Meshes | Owner | cast | receive |
|---|---|---|---|
| static world, ramps, opening trim | environment | yes | yes |
| props (except the two rows below) | environment | yes | yes |
| alpha-card foliage (bush, palm crowns, awnings / cloth with `sway`) and props whose largest size is under 0.5 m | environment | no | yes |
| static decals, water, backdrop, cables, light fixtures | environment | no | decals and water: yes; others: no |
| soldiers, their held weapons, corpses, grenades in flight | characters | yes | yes |
| viewmodel (arms, weapon), everything in `viewScene` | viewmodel, fx | no | no |
| particles, tracers, smoke, muzzle flashes, fx decals, name tags | fx, characters | no | no (fx decals: yes) |

- **Budgets** (preset `high`). Main colour pass of `scene` + `viewScene`: ≤ 250 draw calls,
  ≤ 700k triangles, split as environment 170 (static world 60 + props 110, including decals,
  water, cables, fixtures and backdrop), characters 50 (soldiers, held weapons, corpses, name
  tags, grenades), viewmodel 12, fx 10, engine 6 (sky dome and its own helpers; post passes are
  not counted), 2 spare. Kill Confirmed dog tags are at most 2 more draws, taken from that spare,
  and only while a tag is on the ground. Sun shadow pass: ≤ 150 draw calls, ≤ 350k triangles (only the casters of
  the table). Post chain ≤ 4 ms. `getStats()` reports the two passes separately (and the scope
  lens's world pass, when a scope is up), so the numbers can be checked against these budgets.
- **Quality changes at run time.** `QualityParams` that apply live, the moment
  `QUALITY_CHANGED` fires: `pixelRatioMax`, `shadowMapSize`, `ao`, `bloom`, `aa`, `grain`,
  `anisotropy`, `particleScale`, `decalMax`, `staticLights`, `dynamicLights`. **`textureSize` and
  `aoBakeSamples` are only read at the next world load** (`materials.warmup` / `buildMap`):
  nobody regenerates textures or re-bakes light while a world is loaded (it would freeze a
  running match for seconds). The settings panel says so next to the quality control.

### 9.5 materials — `ctx.materials`

```js
getMaterial(surfaceId, opts?) -> THREE.MeshStandardMaterial        // cached per (surfaceId, opts)
   // opts: { vertexColors = false, world = false, tint?: 0xRRGGBB, side?, sway = false }
getFinish(finishId, opts?) -> THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial   // cached
   // opts: { tint?: 0xRRGGBB, wear = 0.3 (0..1), roughness?, intensity? (emissive), sway = false, camo?: string }
   // camo: a camo id (shared/progression.js) draws that camo (client/src/materials/camo.js): its pattern
   // (CAMO_PATTERN_KINDS, drawn in the shader from object-space position) replaces the finish colour
   // before tone, cavity and edge wear, on the lite path too; `color` becomes the camo's mean (camoMean), which the
   // pattern fades to as a blotch nears two pixels; the `metal` kind also makes the finish metallic and polished.
   // 'stock' and unknown ids return the plain finish itself: no camo code, so a stock gun's programs are exactly
   // those of a gun before camos. On medium, high and ultra a camo compiles one program per pattern kind
   // (BL_CAMO_KIND), shared by every camo of the kind and every finish (palette, scale and seed are uniforms),
   // and three keeps a program per mesh kind (plain or skinned). The procedural pattern is not used on low:
   // each kind is baked once into a 64² texture (mix weights in RGB, a premium vein in A) and sampled triplanar,
   // and every kind shares that one program (`bl:finish:tkL`). The material object does not change with the preset:
   // QUALITY_CHANGED sets `camoLite` on it. A match that starts on low never compiles the procedural camo.
   // weaponModels.buildCamoWarmup builds every pattern kind × mesh kind from the finishes; the
   // view compiles it at its init and again when the preset crosses low (the first-person scene keeps its lights,
   // so a light-count change does not rebuild those programs), the characters at theirs and after every preset
   // change, so a camo equipped or seen mid-match compiles nothing.
getTileSize(surfaceId) -> number          // metres covered by one texture repeat
getImpactColor(surfaceId, tint?) -> number   // sRGB hex for dust / debris of that surface
warmup(ids: string[], onProgress?: (fraction) => void) -> Promise<void>   // generate ahead, time-sliced; ids are surface ids and 'finish:<id>'
listSurfaces() -> string[] ;  listFinishes() -> string[]
```

- **Surfaces**: all 20 ids of 13.4. Albedo + normal + roughness (metalness / AO where it matters),
  generated once on canvas at `QualityParams.textureSize` (detail maps may be half size),
  mip-mapped, anisotropic, `RepeatWrapping`.
- **Close-range detail** (`client/src/materials/detail.js`). A generated surface carries
  `textureSize` over its tile (128 px/m on medium, 256 on high) where a wall a metre away fills
  about 550 screen px/m. The surfaces a player stands next to (`SURFACE_DETAIL`: concrete,
  concrete_dark, brick, sandstone → `stone` (smooth plaster has none: its grit hid the cracks); asphalt, gravel → `granular`;
  metal_corrugated, metal_plate, painted_metal → `metal`) add a photographed micro surface: one
  RGB JPEG per class (R, G = tangent-space relief, OpenGL convention; B = albedo tone; 0.5 = none),
  made from a CC0 ambientCG set (Concrete040, Asphalt031, PaintedMetal004; the licence ships as
  `licenses/textures-CC0.txt`, 9.12), repeating every `DETAIL_TILE` (1 m: pores and pitting, not
  per-pixel grain), at full strength within 1.5 m of the eye and gone by 4 m. It adds a gentle
  relief to the surface's own normal map and scales its albedo and roughness a little by the tone
  (strengths about 0.5 relief, 0.2 tone, 0.1 to 0.2 roughness): the surface's own cracks, panel
  seams and stains stay on top (owner review, 2026-11-22). One texture fetch. Its code (`BL_DETAIL`, program
  key `d`) is in every surface program, a surface without a class binding the neutral texel at
  zero strength, so a detailed and a plain surface share one program: fewer programs to compile and
  stage, and none interleaved (three sorts opaque draws by material, not program, so a second
  program per surface shape would switch programs, re-uploading the camera and every light, between
  neighbouring materials). It is never on the lite path (low). **The files are lazy and per
  preset** (`DETAIL_SIZES`): none on low, 256 px on medium and high, 512 px on ultra; a class is
  fetched only when a `warmup()` lists a surface that uses it and the preset wants it, inside that
  awaited warm-up (behind the loading screen; the fetch counts as one more piece of the warm-up's
  progress), and uploaded there (`renderer.initTexture`), never in a frame; only where something
  can draw it (a renderer, or a test's `loadImage`). A warm-up waits at most 8 s for it
  (`DETAIL_TIMEOUT_MS`): then it reports the timeout once and the map loads without detail, and
  a file that arrives later still goes in (one upload). Until a file is in, a class samples one
  neutral texel. A preset change moves the classes in use (those a warm-up listed, on low too) to
  its size in the background, each uploaded when it arrives (one texture of 256 or 512 px), so a
  match that starts on low and moves up gets its detail without a map load; low keeps what is
  bound (its programs do not read it). Each is trilinear, `RepeatWrapping`, data (no colour
  space), at the preset's anisotropy capped by the GPU's; a loaded one is re-filtered by the sliced
  anisotropy job below with every other texture, never on the way to low. A file that fails is
  reported once and not retried.
- **Photo surfaces** (maps 2026-11-30): `city_brick`, `city_asphalt`, `city_pavement`, `city_concrete` (Cordon), `granite`, `granite_block`, `quarry_ground`, `steel_plate`, `steel_corrugated`, `quarry_gravel` (Bluestone)
  (13.4, appended) are photographed CC0 texture sets (Poly Haven or ambientCG, `client/src/world/kits/<kit>/LICENSE-CC0.txt`),
  not generated: their surface file's `meta.photo` names, per preset size (512, 1024), a colour WebP at that
  size, the normal map at half and occlusion / roughness at a quarter (`client/src/materials/photo/`, made by
  `tools/assets/kit`; the tile is the photo's own size). The colour is tint-ready: each channel divided by its
  own mean in linear light and scaled to 0.5, the gain is 2 and palette 0 is the photo's mean, so the default
  tint gives the photo back. `warmup()` loads the set for the preset on the main thread (fetch,
  `createImageBitmap`, read back), flips the rows (the library's row 0 is v = 0), keeps the channels of a
  generated surface (colour RGBA, normal and ORM RG), so both kinds share their programs, and swaps them in
  place like any regenerated surface; a photo surface never goes to the texture worker. Where the files
  cannot load (Node, a failed request: reported once) the surface file's flat `generate()` stands in.
  `tests/materials-photo`.
- **Identity and timing.** `getMaterial` / `getFinish` are synchronous and always return **the
  same cached object** for the same key for the life of the app. If its textures were not warmed
  up they are generated synchronously on that first call (a hitch of up to 120 ms per surface:
  callers on a hot path warm up first). `environment.buildMap` starts
  `ctx.materials?.warmup(<surfaces the map uses>)` as its first stage (the `'Generating
  materials'` progress label) and awaits it before its world goes into the scene (9.7);
  `weaponModels` and `characters` warm the finishes they use in their `init`.
- **Texture worker** (`genWorker.js`, `genClient.js`, 2026-11-23). Where module workers exist,
  `warmup()` hands every stale surface it lists to its workers at once (load-2: two where `navigator.hardwareConcurrency` is 4 or more, else one,
  `workerCount`; each request to the one with the fewest outstanding; one failing gives up both: on a four-thread HD 4000 laptop the
  textures were the long pole of a cold match load, 16 surfaces in 7.4 s of one worker beside a busy main thread) (finish packs are small and
  have no stand-ins, so they are made on the main thread, time-sliced, as before) and installs
  the answers in order (upload one texture per scheduler step, as before); the jobs are
  `generate.js`'s, the very ones the main thread runs, so the bytes are the same either way
  (`tests/materials-worker.test.js`, from a dirty scratch pool too). A worker that fails, stays
  silent for `ANSWER_MS` (8 s) while asked for something, or is missing leaves what it held, and every
  later request, to the main thread. An idle worker lets go of its scratch fields: as soon as its queue is empty, so once
  a world's textures are in the workers hold none (they stay, idle, for the next warm-up rather than being started again;
  peak scratch per worker on Drydock 15 MB at 512 px and 60 MB at 1024, against 19 and 77 MB for one worker alone).
  `warmup(ids, onProgress, {isCancelled})`: a warm-up whose build is gone makes nothing more on the main thread (a
  dropped request included); `dropQueued()` has the workers answer what they hold and have not started "dropped"
  (`{kind: 'drop'}`), unmade (load-2: a cancelled world build's, so the next map's textures are not behind them).
  While the worker has a surface in hand, a `getMaterial` for it returns its material with 1 × 1
  **stand-ins** of the same kinds (`map`, `normalMap`, `roughnessMap` / `aoMap`, `metalnessMap`
  on metal): the material is final, so its program can compile now, and the answer swaps the real
  textures in place without `needsUpdate` (same program). `buildMap` never draws one: its world
  goes into the scene after its warm-ups. Any other caller that asks for a surface while a warm-up's
  worker has it in hand (`buildProp` during a map build, say) draws the stand-in until the answer
  arrives, a fraction of a second; boot's warm-ups are finish packs, which never stand in. A cold
  `getMaterial` for a surface nobody sent to the worker, and a pack, generate on the spot. A changed `QualityParams.textureSize` is honoured by the next `warmup()` call,
  which regenerates the listed textures and swaps them **in place** on the existing material
  objects (`map`, `normalMap`, `roughnessMap`, …, `needsUpdate`), so meshes never hold a stale
  material; nothing is regenerated on the `QUALITY_CHANGED` event itself (9.4). `anisotropy`
  applies live: three sends a texture's anisotropy only with its pixels, so on `QUALITY_CHANGED` the
  textures whose anisotropy differs are uploaded again one per scheduler step (time-sliced, each
  through `renderer.initTexture` on the spot), never all in the frame after the change (120-350 ms of
  `texSubImage2D` on an Intel HD 4000). The list and the value are read when the job runs.
- **Preset hook.** `init` registers `ctx.engine.addPresetHook` (9.4): while the engine compiles a
  preset's programs ahead of the change, every cached camo material takes the camo shader that preset
  gives it (`low`: the bake, attached then; any other: the procedural pattern) for the length of each
  compile, then goes back. Only the program key moves (three reads the features when it builds a
  program): nothing is marked for update, so the frames in between draw exactly what they drew.
- **Lens occluders.** Every `LibraryMaterial` carries `userData.lensOccluder`: `true`
  unless it sways or was given a shader hook of the caller's (`onBeforeCompile` in its params:
  glass). A material without the flag (the library's `glass` special finish, a plain
  `MeshPhysicalMaterial`, and every material outside the library) is never an occluder. It promises that the material's vertices are where three puts them and that it never
  discards a fragment, so the scope lens may draw its meshes depth-first (9.4; the engine checks
  opacity, alpha test and the depth flags itself). Clones keep it; a module that patches a library
  material, or a clone of one, to move vertices or discard sets it `false` (characters' kit material
  replaces its `userData`, which drops it).
- **Tint**: albedo textures are authored *tint-ready* (neutral, average luminance ≈ 0.75) and are
  multiplied by a tint. `vertexColors: true` → the tint comes from the mesh's `color` attribute
  (linear RGB, the tint ONLY: the environment does not multiply light into it); otherwise
  `opts.tint` (default: the surface's palette entry 0) is set as `material.color`.
- **Texel density**: `getTileSize` is chosen so near surfaces have ≈ 256 px/m (e.g. a 1024 px
  concrete texture repeats every 4 m). World UVs (generated by the environment) are
  `position / tileSize`: faces with normal ±Y use `(x, z)`, ±X use `(z, y)`, ±Z use `(x, y)`.
- **`world: true`** adds world-space macro variation in the shader (low-frequency albedo /
  roughness noise, grime darkening near floors, edge wear) to break tiling, and applies the baked
  light. It may only be used on geometry that carries the **static-world attributes** below
  (a missing attribute reads as zeros in WebGL, i.e. a black, fully occluded surface):

| Attribute | Type | Written by | Meaning |
|---|---|---|---|
| `position`, `normal` | Float32 × 3 | environment | world space (the static world is not transformed) |
| `uv` | Float32 × 2 | environment | world UVs as defined above (`position / tileSize` per face axis) |
| `color` | Float32 × 3 | environment | linear RGB tint of the solid, nothing else |
| `bake` | Float32 × 2 | environment | `x` = baked sky visibility / ambient occlusion, 0 (sealed) .. 1 (open sky); `y` = metres above the nearest walkable surface below the vertex, clamped to 0..4 |

  The `world` material uses `bake.x` exactly like an `aoMap` sample (it scales indirect diffuse
  and indirect specular light; direct sun and the static lights are not darkened by it) and MAY
  additionally darken albedo by at most 25% for contact grounding; it derives edge wear from
  `bake.x` (occluded creases collect dirt, exposed edges wear) and grime from `bake.y < 0.6`.
- **`sway: true`** displaces vertices by the mesh attribute `sway` (float, 0 pinned … 1 free)
  using `ctx.engine.uniforms` (wind).
- **Finishes** (`finishId`): `gunmetal`, `steel_worn`, `steel_bright`, `anodized`, `polymer`,
  `rubber`, `brass`, `wood_stock`, `glass_lens`, `emissive`, `fabric`, `webbing`, `leather`,
  `skin`, `paint`, `plastic`, `foliage`. Tintable ones honour `opts.tint`. The finishes are
  shared, so the viewmodel pass (2026-11-22) restyled more than the gun in the hands: the satin
  `gunmetal`, `steel_worn`, `anodized`, `polymer` and the deeper `paint` relief also dress
  third-person guns and the props that use them (sedan, pickup, light fixtures, the town meshes,
  ammo crates), and the `fabric` weave is a ripstop grid (a heavier thread every 4 threads) on
  the classic soldier's kit, tarps, flags and hesco cloth too; checked before and after on those
  (the viewmodel proof set, `pairs2`).
- Peers MUST fall back to a plain `MeshStandardMaterial` of a sensible colour when
  `ctx.materials` is null.
- Budgets: ≤ 120 ms CPU per 1024² surface, never more than 12 ms without yielding; ≤ 120 MB of
  textures on `high`. `dispose()` frees every texture and material.

### 9.6 weaponmodels — `ctx.weaponModels`

```js
buildWeaponModel(id: WeaponId, opts?: { lod?: 0 | 1, camo?: string }) -> THREE.Group      // a fresh instance; geometry and materials are shared
                                          // camo: an equipped camo id; only the kit's `alloy` and `polymer` finishes change, to getFinish(…, { camo }) (9.5: the camo's
                                          // pattern; without ctx.materials the stand-in is its mean colour). A stock gun is exactly the plain finishes (no camo code);
                                          // a camo's programs, per pattern kind × mesh kind, are precompiled by the view and the characters (buildCamoWarmup): equal draw calls.
                                          // The stock template instanced with the two finishes swapped, cached per (id, lod, camo id) — at most one per camo of the
                                          // list — sharing the stock geometry (no build at a spawn); 'stock', an unknown id or another kind of unlock builds stock
buildEquipmentModel(id: 'frag' | 'flash' | 'smoke' | 'knife' | 'shell_12g' | 'speedloader_44', opts?: { lod?: 0 | 1 }) -> THREE.Group
listModels() -> string[]
```

- `lod 0` = first person (≤ 14k triangles, bevelled edges (a 1.5 mm chamfer by default, `EDGE`, clamped on small parts: wide
  enough at hip distance to catch a line of light from the first-person studio, 9.4; a chamfer adds no triangles), rails, pins, sights, wear); `lod 1` =
  third person / world (≤ 1.8k triangles, ≤ 2 draw calls).
  - **The `lod 1` reload split.** `lod 1` merges every part into its two meshes, so a magazine
    could not leave the gun. A model with a `mag` part also carries a hidden copy of itself, the
    **reload split** (`models/weapons/index.js`): the body without the magazine, and the magazine
    as one mesh on its `mag` node. `lod 1` draws the magazine in one finish, its first pen's (the
    magazine body), merged or not, so the split draws the same triangles in each material as the
    whole model and a swap changes no colour, stock or camo. Its meshes have
    `userData.reloadSplit` (hidden), the whole model's `userData.reloadWhole`; both are the same
    triangles in the same place, and the split draws one call more. Instances keep a template's
    hidden meshes hidden; a hidden mesh costs no draw call, and the budget counts what is drawn.
- Authoring per 2.4; the model's overall length matches `WeaponDef.length` (± 5%). Grenades are
  centred on their origin; the knife's origin is the grip, blade toward -Z. `shell_12g` (one 12
  gauge shell, brass toward +Z, 70 mm long) and `speedloader_44` (six .44 rounds in a ring,
  bullets toward -Z) are the loose props the viewmodel moves into the `port` / `load` anchor
  during the shotgun and revolver reloads; both are centred on their origin.
- Anchors (both LODs) = `WeaponDef.anchors`: `muzzle`, `ejection`, `sight`, `gripR`, `gripL` on
  every weapon, plus `port` on the `hammer` and on the `cinder` (the semi-automatic 12 gauge's loading gate) and `load` on the `judge` (2.4).
- Animatable parts = `WeaponDef.parts`, plus the model-only parts this table marks, each a named child `Object3D` whose **rest transform is
  its closed / inserted pose**. **The part's local origin is its attachment point on the weapon**
  (so the viewmodel can move, rotate and re-parent it predictably): `mag` — centre of the top of
  the magazine, inside the well; `bolt`, `slide`, `pump` — on the bore axis at their rest
  position; `cylinder` — on its rotation axis at the crane; `hammer`, `trigger` — on their pivot
  pin. Every part also carries **`userData.grab: [x, y, z]`**, the point in the part's own space
  where a hand holds it (charging-handle knob, bolt knob, rear slide serrations, underside of the
  pump, lower third of the magazine body, cylinder flutes); the viewmodel places the hand there
  and never guesses. `userData` also describes the motion:

| Part | On | Motion (in the part's parent frame) | `userData` |
|---|---|---|---|
| `mag` | kr7, warden, meridian, vesper, longbow, p9; bulwark (ammo box) | free: the viewmodel translates / rotates it for mag-out, mag-in | `{ drop: [x, y, z] }` unit direction it leaves the well |
| `bolt` | kr7, warden, meridian, vesper, bulwark, cinder | translate +Z by `travel` (reciprocates when firing; worked on an empty reload: charged, released off its catch or raked, per gun) | `{ travel }` metres |
| `bolt` | longbow | rotate about local Z by `lift`, then translate +Z by `travel` | `{ lift, travel }` |
| `slide` | p9 | translate +Z by `travel`; stays back when empty | `{ travel }` |
| `pump` | hammer | translate +Z by `travel` and back | `{ travel }` |
| `cylinder` | judge | rotate about local Z by 60° per shot; translate by `swing` for reloading | `{ swing: [x, y, z] }` |
| `hammer` | judge | rotate about local X by `cock` | `{ cock }` radians |
| `trigger` | all | rotate about local X by up to `pull` | `{ pull }` radians |
| `cover` | bulwark (model only, not in WeaponDef.parts; merged at LOD 1 like every part) | rotate about local X by `open`, the rear edge rising | `{ open }` radians |

- `model.userData = { weaponId, lod, length, anchors: {name: Object3D}, parts: {name: Object3D} }`.
  `tests/weaponmodels-*.test.js` assert, for every weapon and both LODs, that every name of
  `WeaponDef.anchors` and `WeaponDef.parts` is present and that every part has a finite
  `userData.grab` triple.
- Red-dot / holo / 3× / 4× optics include a child named `reticle` (emissive, additive, depth-tested
  off against the lens) placed so it sits on the `sight` axis. The 8× scope needs no reticle mesh
  (the HUD overlay draws it).
- **The glass of a scope the shooter looks down** (the 3× prism and the 4× telescopic sight, the guns
  whose own model the eye looks through, not the HUD overlay's) is the see-through sight glass at both
  ends: the eyepiece 8 cm from the eye and the objective, which fills the bore. The opaque coated
  glass (`glass_lens`) dresses a sight's body, never the glass between the eye and the world: an
  opaque eyepiece is a black disc in the middle of the aim (the owner's report, 2026-12-29, the
  Meridian's 4×).
- **A scope the shooter looks down is open**: nothing opaque may stand between the eye and the
  world. A lathe caps its ends with a disc, so a ring or a collar around a scope's tube is bored
  through (`cyl` with a `bore`), never a disc across the bore — the Meridian's magnification ring
  sealed its tube, and the aim was a flat painted plate (the owner, 2026-12-29).
  `tests/weaponmodels-models.test.js` casts a ray from the `sight` anchor down the bore and fails if
  anything opaque is in it; `tools/scope-check.mjs` photographs every scoped gun at full ADS and
  compares the middle of the picture with the same view without the rig: what shows through a scope
  must be the world that is there.
- Materials through `ctx.materials.getFinish` when available. Reads: `ctx.materials`. No events.
- Budget: building any model ≤ 30 ms the first time, ≤ 2 ms afterwards.

### 9.7 environment — `ctx.environment`

```js
buildMap(mapDef, opts?: { onProgress?: (fraction, label) => void, isCancelled?: () => boolean }) -> Promise<MapHandle | null>
     // disposes the previous map. isCancelled() is checked at every yield: when it returns true the
     // build stops, disposes everything it created so far (nothing stays in the scene, `current`
     // stays null) and resolves null (7.4)
current: MapHandle | null
buildProp(propId, opts?: { variant?, text?, seed? }) -> THREE.Object3D     // the prop visual registry
listProps() -> string[]
getSkyVisibility(x, y, z) -> number          // 0 (deep interior) .. 1 (open sky); cheap, cached per metre cell
// MapHandle = { mapDef, group: THREE.Group (already in ctx.engine.scene), stats: { meshes, triangles, instances, buildMs }, dispose() }
```

`buildMap` produces, time-sliced (never more than 12 ms without yielding) and reporting labelled
progress (`'Generating materials'`, `'Building geometry'`, `'Baking light'`, `'Placing props'`,
`'Dressing the set'`):

0. **Materials**: `ctx.materials?.warmup(<the world's surfaces, the backdrop's, the base
   finishes>)` is started before anything else (label `'Generating materials'`) and runs (in the
   texture worker, 9.5) while the steps below build. The prop models are made (sliced) while the
   world asset below downloads, and the rest of them at the start of step 3; their surfaces and
   finishes join the warm-up. Before the
   group goes into the scene every warm-up has finished and the finish clones are re-pointed. The
   programs of the world meshes are compiled as soon as they exist, and those of the props after
   placing them (`engine.precompile`, not awaited): the GPU process links them while the rest
   builds, and the final precompile finds them done. The wait for the warm-ups at the end is capped
   (`WARM_WAIT_MS`, 20 s, reported when it runs out): a stuck warm-up never strands a load. A cancelled build
   stops waiting at once (here and at the final compile, polled every 50 ms) and has the texture workers drop what
   they still hold for it (load-2: CrazyGames' early world superseded by another map).
1. **Static world**: every solid without `SOLID.NO_RENDER`, merged into one mesh per surface
   (`getMaterial(surface, { vertexColors: true, world: true })`), faces hidden by adjacent solids
   culled, large faces subdivided to ≤ 2 m quads, with exactly the vertex attributes of the 9.5
   table: world UVs, `color` = the solid's linear tint, `bake.x` = sky visibility / AO
   (hemisphere rays against `ctx.world` with `RAY.BULLET`, `QualityParams.aoBakeSamples` rays per
   vertex, read once at the start of the build), `bake.y` = height above the nearest walkable
   surface below (`ctx.world.groundAt`, clamped to 0..4). A solid with `bevel` (metres, 2026-11-30)
   is drawn with its edges rounded off (two segments, a sphere patch at each corner where three
   rounded edges meet): a face covered by a square solid is hidden, one partly covered is drawn
   square-edged, one against another bevelled solid is rounded too (two cut blocks make a V joint),
   and a rounded edge that runs into a covered face is closed by a cap in that face's plane. The
   collision stays the box (`tests/environment-bevel`).
2. **Ramps** from `mapDef.ramps` as wedges; **opening trim** from `mapDef.openings` (frames,
   sills, lintels in the `frame` surface; no glass); **cables**; **water**.
3. **Props**: one visual per `PropInstance` (`buildProp`), instanced per type + variant where
   possible, matching `PropDef.desc`. Fit to collision: for every box with `decals: true`
   (13.5; containers, crates, HESCOs, concrete block, lockers, …) the visible faces MUST
   coincide with the collision box within **2 cm**, because bullet holes are placed on that box;
   for every other colliding prop the solid parts of the visual MUST stay inside its boxes and
   fill them as far as the silhouette allows (bodies and bullets stop at the box; `fx` shows
   debris but no hole there); **and no box may stand in the open air of a prop**: a bullet must never
   stop where the player sees nothing (the owner's 2026-12-07: "there are bugs where invisible edges
   of objects block the bullet, physics makes no sense there, the bullet should pass through the
   edges no?"). A prop's open spaces are open: under a table, under a bench, under a car, and the
   load bed of a pickup (which used to carry an invisible lid). A vehicle's front is one flat deck,
   so a bonnet is a ledge a player can mantle onto (13.5). What a prop draws but does not
   collide says so in the visual (`kit.nonSolid`, `{ solid: false }`): the wheels and their liners,
   the cargo in a bed, the bumpers, the exhaust, the mirrors, the mud flaps, the small trim on a desk
   (13.5). `tests/props-collision` traces real bullets through each of them. The fit report
   measures the open air of every box as well (`air`: the faces that stand where nothing is drawn), so
   the dev tool names a prop that still carries one; a prop whose collision is a deliberate solid block
   over an open structure (a rack's beams, a barrier's flare, a pallet's slats) is reported there, not
   failed.
4. **Static decals** from `mapDef.decals` (all `DECAL_KINDS`), oriented by the basis of the
   `Decal` typedef (`v` = +Y on walls, −Z on floors / ceilings; `u = cross(v, normal)`; `rot`
   counter-clockwise seen from the normal side; lettering reads left to right along `u`), offset
   `DECAL_OFFSET.STATIC` (5 mm) along the normal, `polygonOffset(-1, -1)`, `depthWrite: false`,
   `renderOrder = RENDER_ORDER.STATIC_DECAL`.
5. **Light fixtures** for `mapDef.lights` per `fixture` (emissive; the light itself is the
   engine's). A `tube` runs along world X, or along Z when `|dir.z| > |dir.x|`.
6. **Backdrop** per `lighting.backdrop` (`harbour`, `desert`, `range`, `city`: the brick and concrete blocks round Cordon on its photo surfaces, generated geometry kept beyond the walls and in the haze; `quarry`: Bluestone's highland, hills of the photo `quarry_ground` and conifer plantation, no buildings): geometry beyond the walls
   out to the fog so no void is ever visible from any reachable point, plus distant life (smoke
   plumes, haze).

Every prop id of 13.5 MUST have a builder; an unknown id renders nothing and reports an error.
Transparent layers use the shared `RENDER_ORDER` (water `WATER`; static decals `STATIC_DECAL`) and
shadow flags follow the table in 9.4. Reads: `ctx.engine`, `ctx.materials`, `ctx.world`. Consumes
`QUALITY_CHANGED` for live parameters only (nothing is re-baked or regenerated while a map is
loaded, 9.4). Budgets: static world ≤ 60 draw calls, props (with decals, water, cables, fixtures,
backdrop) ≤ 110, ≤ 450k triangles in total, build ≤ 6 s on a mid-range CPU for a full map (AO
bake ≤ 2.5 s).

**World assets** (`world/worldAsset.js`, `tools/worldAssets.mjs`, 2026-11-23). Steps 1 (the
mesher, ramps and rounds) and the `bake` attribute's values are deterministic functions of the
MapDef, the surfaces' tile sizes and the ray count, so the Vite build runs that very code
(`meshWorld`, `createBaker`, `bakeSamples`) in Node for every available map and ships, per map,
one **mesh file** (every batch's position, normal, colour, UV, bake-sample index and index
buffers, with the mesher's stats) and one **light file per ray count of the presets** (two floats
per bake sample), as content-hashed `assets/world-<map>-<kind>-<hash>.gzbin` (an extension
nobody compresses again: neither precompress nor the server's on-the-fly compression), named in index.html by
`<meta name="unkneel-world" content="{format, maps: {<id>: {mesh, light: {<rays>: url}}}}">`.
The files are gzip streams (an edge serves an unknown binary type as it is; `DecompressionStream`
undoes it; the container and its decoding are a chunk of their own, `assetCodec.js`, preloaded by index.html
(`<link rel="modulepreload">`, the build's boot preloads: asked for only at the environment's `init` it queued behind the
asset downloads and arrived up to 3.9 s late, the firstmin-2 review) and asked for again at `init`; the downloads are not in it and never wait for it: `fetchWorldAsset` in
`worldAsset.js` sends both requests in the task `buildMap` starts in, and only the decoding waits for
the chunk, firstmin-2) of a small container whose filters are lossless (float planes with shuffled bytes,
delta + zigzag integers), so decoding gives back the bits the mesher wrote. `buildMap` starts
fetching its map's mesh and its preset's light at its start (the first world's are already on their way: an inline script
the build writes after the manifest, `world/assetPreload.js`, preloads them as the page starts, with the request that
fetch makes, `as=fetch` and CORS anonymous; only a map sure to be built first, the backdrop's or a CrazyGames first visit's
guided default map, never a returning CrazyGames browser's, Training's or a dev run's; the light only for a preset it can
know, CrazyGames' low for a player who never chose, else the URL's or the saved one; coldstart: fetched at the build's
start, in a busy boot, their answer came 2-3 s late on the HD 4000 laptop); when the mesher is due it waits at
most `ASSET_WAIT_MS` (1.5 s) more, and uses the files only if the mesh's key (format, map id and
hash, every world surface's tile size) and the light's key (that, `BAKE_VERSION`, the ray count,
the map's indoor ambient) equal the ones it computes itself; then it skips the mesher and the bake
(the baker is still made: props, decals and fixtures are lit through it). Files that arrive after the
build went on without them (late) are not decoded. Anything else (no tag:
the dev server, Node; a failed or late fetch; a key that differs; `?worldbake=0`) is the code path,
which stays the reference. The mesher is a chunk of its own (`staticWorld.js` with its sample
table, never in the first load): a build asks for it the moment it knows it needs it (no asset to
fetch, the fetch failed, or the keys differ; for late files when the wait runs out), once per
build, retried once after `MESHER_RETRY_MS` (400 ms); a second failure rejects the build with
`code: 'WORLD_UNAVAILABLE'` (7.4). `environment.stats` says which (`asset`: `used`, `none`,
`unavailable`, `late`, `stale`). `tests/environment-worldasset.test.js` builds a map both ways and
compares every world mesh attribute bit for bit. The build caches the files by a hash of every
source they depend on (`node_modules/.cache/unkneel-world/`); `UNKNEEL_WORLD_ASSETS=0` builds
without them. Bytes (gzip): drydock mesh 594 KB, light 198–219 KB; sandhaven 914 / 337–374 KB;
railyard 649 / 228–276 KB; cordon 322 / 99–114 KB; bluestone 435 / 175–196 KB;
foundry 259 / 70–80 KB; testrange 86 / 33–36 KB. A first match downloads one mesh and one light.
Budgets (`tests/build-size`, re-baselined for Cordon and Bluestone 2026-11-30): a first match's mesh
and light at most 1,375 KB; one map's mesh and all its light files at most 2,600 KB; every map's files
together at most 10,900 KB.

**Photo decals** (`world/decalPhotos.js`, maps 2026-11-30). The `photo_*` decal kinds draw CC0
photos instead of painted art: ambientCG decal sets (colour, with the set's opacity for alpha), cut,
turned and fitted by `tools/assets/kit` (a kit manifest's `decals`) into small WebP files in that
kit's folder, credited in its licence file. A decal of a photo kind takes one of its kind's photos
by its seed into the decal atlas, untinted unless it names a `color`; `photo_line` repeats along
its width like `road_line` and `photo_dash` dashes it like `road_dash`. The photos are fetched by a
build that uses the kind (with the lettering face, before the atlas is painted); one that fails is
reported and its decals stay blank. Without a DOM nothing is painted, as for every decal.

**Kit packs** (`world/kits/`, `tools/assets/kit/`, maps 2026-11-30). A prop whose `PropDef.kit` names a
kit has no builder file: it is a real CC0 model (Poly Haven), fetched and pinned by SHA-256 into a cache
outside the repo, set in the prop's frame, welded and simplified (meshoptimizer) to LOD 0 (at most 6,000
triangles) and LOD 1 (about 40 %, at most 55 %), unwrapped with every other prop of the kit onto ONE atlas per LOD
(xatlas, one uniform texel density), and its colour, normal map and ORM baked from the full source by a
ray per texel (`node tools/assets/kit/build.mjs <kit>`; `--check` rebuilds and compares, `--boxes` prints
the collision bands `shared/props.js` is written from). The pack per LOD: `<kit>-geo<lod>.gzbin` (the
container of `kits/codec.js`: quantised positions, normals, atlas UVs and indices, with lossless
delta filters, gzipped) and `<kit>-color<lod>.webp` (sRGB), `-normal<lod>.webp` (tangent space: x along
+u, y along +v, flipY false), `-orm<lod>.webp` (glTF: occlusion, roughness, metalness), lossy WebP
(sharp): LOD 0 on a 2048 atlas (normal 1024, ORM 512), LOD 1 on 1024 (512, 256). The tool's lock (`kits/<kit>.lock.json`) holds every source's hash and credit and
every output's hash; `tests/environment-kits` checks the committed files against it. `buildMap` asks
for the packs of the kits its map's props name (`kitsOf`) at its start, LOD 1 on the low preset and
LOD 0 otherwise (`kitLodFor`; the lazy chunk `kits/pack.js` with the kit's file list `kits/<kit>.js`),
waits for them (at most `KIT_WAIT_MS`, 60 s: then stand-ins, reported) before it makes any prop model,
and uploads their atlases before the world goes into the scene; packs the next build does not use are
disposed. Every prop of a pack is one slot on the pack's one material (a `MeshStandardMaterial` on the
atlas, vertex colour = the placer's per-instance tone, indirect light scaled by the baked ambient), so it
instances like any prop: one draw call per prop type. Collision stays the PropDef's boxes; the fit rules
of step 3 hold for every LOD. Cordon's first match (2026-11-30, dressed), world + kit + photo surfaces +
photo decals: low 1,565 KB (553 + 629 + 294 + 89), high 3,673 KB (568 + 1,655 + 1,361 + 89);
`tests/build-size` caps every kit's kit and photo files at 1,000 KB (low), 3,200 KB (high) and 4,150 KB (all).

### 9.8 viewmodel — `ctx.viewmodel`

```js
getMuzzleView(outPos: Vec3Like, outDir: Vec3Like) -> boolean      // TRUE pose of the muzzle anchor in viewScene (world coordinates): for things drawn IN viewScene
getMuzzleWorld(out: Vec3Like) -> out | null          // FOV-corrected point for things drawn in the WORLD scene (tracers, flash light, smoke wisps)
getEjectionWorld(outPos: Vec3Like, outDir: Vec3Like) -> boolean   // FOV-corrected port position and casing direction for the world scene
getSway(out: {x, y}) -> out                          // cosmetic weapon sway in radians (yaw, pitch): moves the scope vignette only, never the aim (9.13)
isVisible() -> boolean
```

The held gun is built with the local player's camo (`LobbyPlayer.camo` from `getPlayer(getLocalId())`): when it changes (a `ROOM_STATE` after `equip`), the gun is rebuilt on its next draw, never while a reload is in progress. At its init the view also precompiles, in the first-person scene, every camo program: `weaponModels.buildCamoWarmup({ skinned: true })` (one plain and one skinned mesh per camo pattern kind, since a rig draws a finish shared by several meshes as one skinned mesh), hidden and dropped once compiled: a stock gun carries no camo code, and a camo equipped mid-match must find its programs ready.

Two frames, two getters. `viewScene` is in world coordinates and is drawn with `viewCamera`'s own
(narrower) FOV, so a point of the weapon does not project to the same screen position as the
same world point drawn with the world camera. Therefore: **`getMuzzleView`** returns the anchor's
real pose for objects that live in `viewScene` (the first-person muzzle flash, 9.10);
**`getMuzzleWorld` / `getEjectionWorld`** project the anchor through `viewCamera` to NDC and back
through `engine.camera` at 1.2 m depth, giving the world-scene point that coincides on screen
with the muzzle / port, for objects that live in the world scene (tracers, the dynamic flash
light, casings). All three return `false` / `null` while the viewmodel is hidden.

- Lives in `ctx.engine.viewScene` as a child of `ctx.engine.viewCamera` (whose transform
  `engine` writes, 7.6; the viewmodel only writes its `fov`). Owns the arms (sleeves and gloves
  coloured from `TEAM_KIT[team]`; two materials, so two draw calls: the sleeve and the knit glove cuff in the woven
  `fabric` finish, the glove and its moulded knuckle guard, pads and tabs in the `leather` finish, the glove a step
  lighter than the kit colour and its guards near black) and one `lod 0` model per loadout weapon (built on
  `LOCAL_SPAWNED`, and on a `LOADOUT_CHANGED {pending: false}` while the rig is drawn (a change that applies at once: the spawn swap,
  4.2, builds and compiles its guns a round trip before the server's re-equip puts them in the hands), cached by id; in Gun Game that spawn, and the local player's `GUN_RUNG`, also prebuild and precompile the next rung's rig so a promotion does not compile a shader on the kill frame — the knife has no rig), the frag / flash / smoke and knife models, and the loose
  `shell_12g` / `speedloader_44` props of the hand-loaded reloads. Hands are placed on a part's
  `userData.grab` point and on the `gripR` / `gripL` / `port` / `load` anchors (9.6).
- **An in-place re-equip the player asked for** (the spawn swap, 4.2; a pre-round change; Training's): the gun in the hands changes with
  no holster, the new one already being drawn (`switchTimer` = its `drawTime`). A `LOADOUT_CHANGED {pending: false}` arms it for `ARM_MS`
  (2 s: its re-equip lands a round trip later); the first such change of gun in that time is played as a switch, once. Any other
  in-place change of gun (RISE's drop and rise, a Gun Game promotion) is drawn as on main. The rig plays its own switch instead of a pop (`view/swapBlend.js`, pure, tests/viewmodel-swap-blend):
  the old gun's holster over the first `SWAP_SPLIT` (0.35) of what is left of that draw, then the new gun's draw over the rest (the
  cross-fade covers the cut between them as in any switch), so it is up exactly when the simulation lets it fire. A spawn swap resets
  nothing else (it has no `LOCAL_SPAWNED`): the layers, the recoil and the fade keep running. A real switch (a holster first), a spawn (the rig was hidden) and
  the knife are left as they are. What others see: the `players` row's held weapon changes, and a soldier's hands follow
  `RemotePlayerView.weaponId` on the next frame whatever gun it is (9.9 `animator`; tests/characters-animator pins it), as for any switch.
- **Pose is a pure function of the predicted `PlayerState` wherever a timer exists**:
  `switchTimer` / `nextSlot` (holster, draw), `reloadPhase` / `reloadTimer` / `reloadEmpty`
  (choreography keyed by absolute time: mag-out before `reloadAmmoAt`, mag seated exactly at it,
  bolt / charging handle between `reloadEmptyAmmoAt` and `reloadEmptyTime`; the bolt-action rifle
  opens its bolt before the magazine comes out and closes it after the fresh one is in; shell loop per
  `shellTime` with the shell entering at `shellAmmoAt`), `cycleTimer` (bolt lift-pull-push /
  pump), `adsProgress` (blend to the `sight` anchor), `equipPhase` / `equipTimer` / `cookTimer`,
  `meleeTimer`, `sprinting`, `sliding`, `crouchT`, `onGround`. A reconciliation therefore can
  never leave the animation out of step.
- **The sidearms' reloads** (`reloadPlans.js` `pistol`, `reloadsHand.js` revolver; the timings and
  the insert tick are the sim's, unchanged). **P9**: a small dip before the gun comes up (`antic`);
  the firing thumb presses the release at 0.1 A and the magazine **falls free** out of the well for
  `MAG_FALL` (0.27 s): the gun's own `mag` part, posed in closed form from the seconds since the
  drop (its seated frame latched at the drop, gravity by the view pitch, a tumble), with its rounds on
  a tactical reload and none on an empty one, then hidden; the fresh one is shown in the hand at the
  belt only after it (one magazine drawn at a time: no second model, nothing to pool); while the hand
  is away the gun turns a little further into its pose (the well toward the hand); the fresh one comes up
  tipped forward under the well, is indexed, and the heel of the palm drives it home fastest at the
  seat on A (a hard thump, `seatKick` 1.7). Tactical: the hand goes back round the grip and the gun
  settles into the hold with a little overshoot. Empty: the slide stands locked back; the gun turns
  into its `rack` pose (down and in, its top to the support hand), the support hand pinches the
  slide's rear (`rack`), pulls it the last of its travel off the stop and lets go: it slams home on
  the `release` beat (A + 0.35 D) and the hand is flung back off it, low at the left (`rackOff`),
  before it returns to the grip. **Judge** (the same on empty: its timings are the same): a dip,
  the gun comes over to the support hand and the cylinder swings out, the muzzle goes up, the support
  hand runs up the cylinder and its thumb drives the ejector rod home (`cyl_eject`): the six empties
  fly (`spentCases.js`, gone after `CASES_GONE`, 0.3 s) and the cylinder spins on four chambers, so
  they line up with the loader again; the gun turns its open chambers to the hand coming up from the
  belt with a speed loader (shown only after the cases are gone: 12 calls at most), which goes in
  nose first and home on the insert tick, is twisted, and is **let go**: the same prop falls free
  for `LOADER_FALL` (0.34 s, closed form from the release, latched) and is hidden; the hand pushes the
  cylinder over and the wrist flicks it shut (`cyl_close`), then the gun settles with a little
  overshoot.
- **Event-driven layers** (springs): recoil per `LOCAL_FIRE` (kick back, muzzle rise, roll, from
  `def.recoil` and `def.weight`; what is left of each aimed is the aim feel's `gunAds`, 7.6; under the Heavy gun feel (the only one, polish 5) the five guns of `HEAVY_STIFF` settle on its softer spring at the hip, eased back to their own as aiming comes in, 7.6 Gun feel), bolt / slide reciprocation per shot, `LAND` dip, `JUMP` lift,
  `LOCAL_DRY_FIRE` click, look-lag sway from view angle deltas, walk bob from
  `LocalView.speed`, idle breathing. Peek & fire (`layers.js` `PEEK`, from `LocalView.lean`): on top of
  the camera's roll the gun cants further into a lean, by 0.4 × `leanRoll(lean)` at the hip and 0.15 ×
  aimed (about the eye, so the sight stays on it), and at the hip tucks 12 mm toward the centre and
  dips 9 mm (× |`leanAmount`|, the same for either side).
- Hidden when `!LocalView.firstPerson` or `ctx.game.getScopeOverlay() > 0.5`.
- **The knife in the hands** (weapon 3: `LocalView.weaponId === 'knife'`, which has no
  `WeaponDef`): no gun is drawn (it is holstered; the gun is drawn through its own holster and
  from its draw on). The right hand holds the knife in a hammer grip, the left waits out of sight.
  Every pose is keyed to the sim's own clocks: the draw (`MELEE.drawTime`) comes up from under the
  frame and turns the knife one full turn about its blade in the opened fingers, caught into the
  hold; the hold is low at the right, the blade up and toward the middle, moved by the motion
  layers and the sprint / slide stance (the knife eases out of the sprint pose over 0.12 s, view
  only: the sim's knife leaves a sprint at once); the holster (`MELEE.holsterTime`) goes down and
  away. **The New knife's attacks are below ("The knife's motion"); what follows, to the end of the
  finisher, is the Old knife's** (a match's fallback while the New one is not in; 9.3 "Knife targets"; `view/knifeOld.js`, unchanged from main). The attacks run on `meleeParams(PlayerState.meleeKind)` (`meleeTimer` counts down from its
  `cooldown`, the swing is its first `swingTime`) and reach their **contact pose exactly at the
  strike** (`strikeDelay` into the swing, where the timer reads `cooldown - strikeDelay`), the
  blade fastest there, and **stay in the frame from start to end** (grip and point; the stab's own
  track is unchanged): the slash is
  a short cock up to the right (anticipation, decelerating into it), then a cut accelerating all
  the way to the strike, a diagonal from high right to low left crossing the middle of the view at
  the strike, then a follow-through that decelerates on screen at the lower left and settles in
  the **finish** (low in the middle of the view, the blade up, ready to cut back). Consecutive
  slashes **alternate** (the side is `game.getKnifeSide()`, latched at each `LOCAL_MELEE` `'start'`,
  7.6): the **backhand** starts from that finish, cocks down and further left, cuts left to right
  and up through the middle at its strike, follows through high at the right and ends in the hold.
  After a forehand the knife waits in its finish `KNIFE_REST_HOLD` (0.14 s: a held chain's next
  slash, one cooldown after, always starts from it, with no cross-fade) and is home in the hold by
  `KNIFE_REST_END` (0.4 s; `knifeOld.js` `createKnifeRest`, view only: the sim's knife is idle);
  anything else the hands do ends that wait; the stab winds up low at the right, coils, and
  drives the arm out to the middle of the view, the blade pointing into it with its point on the
  crosshair, then snaps back; the quick melee (V) with the knife out is the slash on the quick
  melee's clock. The quick melee from a gun (left hand) is also played on its own clock, its blade
  crossing the middle of the view at its strike. A grenade thrown with the knife out takes the
  knife down out of the frame and brings it back. A **trail** (`knifeTrail.js`) carries the arc
  of a cut that is only one or two drawn frames: a thin, tapered crescent hugging the path of the
  blade's edge, three vertices across (the peak on the point's path, a soft edge `TRAIL_SOFT` of
  its width outside it, the inner edge 7 cm down the blade, both dark), so it is brightest right
  on the cutting edge and fades to nothing outward, inward and backward along the trail, narrowing
  to nothing at its tail; neutral steel, at most `TRAIL_PEAK` (0.3) added to the picture; over the
  last 12 samples at least 10 ms apart, fading over `TRAIL_FADE` (60 ms); drawn only through the
  attack's fastest frames round its contact (`knifeTrailWindow`: 40 ms of the slash, the stab's
  last 25 ms before its strike and 15 after; V on its own clock), never while a kill's finisher
  takes the knife over. Additive, the same basic vertex-colour material as ever, so no new shader
  and no screen pass, on every quality preset; one draw call in a single pass (`forceSinglePass`;
  three draws a transparent double-sided material twice otherwise), no allocation per frame. FIRE held (5.3 rule 3)
  plays the slash again from the hold every cooldown: each `LOCAL_MELEE` `'start'` is a new swing,
  with its own hit-stop, trail and sounds, and the hold shows between two (`swingTime` <
  `cooldown`).
- **A strike that lands**: the view's animation clock and the drawn swing are held **at the
  contact pose** (a frame drawn a little before the strike carries on to it first) for
  `HIT_STOP_MS` (`knifeOld.js`), the weight of the blow: 40 ms for the slash, 50 for the quick melee, 60 for the
  stab, every one 30-60 ms (once per swing; too late in the swing to hold and catch up, nothing is
  held), the blade shivering in the target about the grip (`S.bite`: 2.5° at 34 Hz, dying away
  with the hold), then catch up so the drawn swing is back on the sim's clock by `swingTime`.
  Only the first-person rig is held: the world, the camera and the HUD carry on. The sim, its timers
  and the hit are never delayed. The hold comes from **the strike's own guess**: `LOCAL_MELEE`
  `'strike'` carries `hit` (`HIT_KIND.*`), which `game` works out at the predicted strike with the
  server's rule (`meleeTarget` against the interpolated enemies, else the world along the aim), so
  it lands on the strike frame instead of a round trip later; a wrong guess costs one cosmetic
  55 ms hold, nothing else. The server's answer (`EV.MELEE`, `local: true`) is the truth: it holds
  the frame when the guess did not, but only if it is about the swing being shown (same `kind`,
  and that swing's `LOCAL_MELEE` `'strike'` has come: an answer before it is an earlier swing's,
  e.g. slash N of a held chain answered after slash N + 1 began, and holds and finishes nothing):
  it waits until the drawn swing reaches its `strikeDelay` (offline it comes on the strike tick
  itself, which a frame drawn early in the next step still shows a little before the strike), and
  is dropped for another kind of swing or once the swing is over. With `kill: true` and the knife in the
  hands, and only if that answer comes within 0.2 s of the strike, the **finisher** plays on the
  view's clock after the hold (0.42 s): the knife takes over from the swing, goes to the wound at
  the bottom middle of the view (the point into it, under the crosshair), the wrist turns hard
  (~85°, the other way for a backhand) with the blade turning in the wound about its own length
  too, and holds, then is pulled back out toward the body and handed back to the swing. The next
  swing's `LOCAL_MELEE` start fades a finisher still playing out over 0.08 s. A miss holds nothing
  and simply follows through. The camera kick of a hit is `game`'s (7.6).
- **The knife's motion** (the New knife, 2026-11-23, what every match draws; `view/knifeArc.js`
  with its hit-stop, `view/hitStop.js`: a chunk of their own, importing nothing of the rig's, that the
  viewmodel `import()`s at init, after the first load, with the Old knife's (`view/knifeOld.js`), and
  hands to `core/knifeStyle.js` `setNewKnife`; a fetch that fails is reported and tried again in
  the background, after 2 s and then twice as long each time up to 30 s, and again at a match start or a
  spawn). **A match load waits for it** (7.1 step 4: `whenKnifeReady`, `KNIFE_WAIT_MAX_MS` = 3 s at
  most); a match it has not come in for draws **the Old knife** (`S.oldKnife`, chosen outside a
  swing), never a still hold, until it comes. Then the New knife takes over only where its own motion
  is at rest: on a swing's first frame (`KNIFE_HANDOVER`: within 0.02 s of its start, the Old knife
  having drawn none of it), or with both knives in the hold, never half way through a swing, its
  inertia (below) having watched a few frames so the hand-over is blended without a step. Only with
  neither chunk in does the knife show the hold, and that is reported once (tests/viewmodel-knife-arc,
  tests/core-app). The owner's "sudden push" (2026-11-23) was
  measured (`view/dev/knifeTrace.js`, the rig and the camera's feel headless at 240-960 frames a
  second): speed jumps at the eased keys (a slash left the hold at 7.6 m/s in one frame, and at its
  contact its point turned from 5.9 m/s into the view to 2.5 m/s at the lens), the hit-stop's freeze
  and snap (the point from 11 m/s to 0 and back to 14), the stab's snap back at the lens (8.6 m/s),
  the kick and the nudge (punches of 41-91°/s at once), and Training's lunges (0 to 16 m/s in a tick).
  The New knife:
  - **One curve per attack, a C2 spline in time** (`compileArc`, `evalArc`): the clamped cubic
    spline through its keys (continuous position, velocity and acceleration), its first and last
    pieces quintic so that it leaves and reaches rest with no speed and no acceleration; the blade's
    direction and its roll about itself (one angle, unwrapped, measured from `ROLL_REF`, which no
    blade points along) on the same spline. Keys are [t, grip, blade direction, where the edge
    faces], keyed in the sim's own seconds with the contact on `strikeDelay`.
  - **The slash's timing** (2026-11-24): this game is played at 30-40 frames a second (the owner's
    Intel HD 4000 laptop: a 40 Hz panel), and at 0.10 s the cut fell between three or four frames:
    cocked, then across. The slash now strikes at 0.2 s (`MELEE.slash`: 6 frames from the press at
    30 fps, 8 at 40) and its motion is a weighted blow in three parts on the same path, each a C2
    spline at rest at both ends (`slashTrack`): the **load** to the wind-back by `SLASH_COCK` (0.12 s,
    the cock the player sees) and a **hang** to `SLASH_HANG` (0.14 s); the **drive** through the
    contact on the strike at full speed to the end of the follow-through by `SLASH_STOP` (0.28 s: the
    cut spans at least 5 frames at 30 fps, the point's biggest jump 34% of the screen's width a
    frame, under the approved stab's 36% and the test's bound of 37.5%); the **recovery**
    through the wrist's turn and the `swingTime` key (0.48 s) to the finish (or the hold) by the end
    of the tail. Held FIRE repeats every 0.6 s (`cooldown`), a deliberate rhythm. V with the knife in
    the hands runs the slash on its own 0.14 s clock: its hurry goes into the load and hang (`V_KNOTS`:
    a knot at the hang's end, where the knife is at rest), the drive at its own speed into the
    contact. tests/viewmodel-knife-frames checks it on 30 and 40 fps frame clocks.
  - **The slashes cut across the view**: a small wind-back up to the right, the cut through
    the middle of the view at the strike with the edge leading, a follow-through slowing at the lower
    left, then a settle that turns the wrist over into the **finish**, the edge going round through
    "toward the player" (the way that keeps the forearm low, on the right and away from the eye; the
    other way swings it at the lens); the backhand is the same arc the other way on the same timing,
    from the finish, a small wind-back down to the left, rising to the right through the middle at its
    strike with the edge leading, then down into the hold as the wrist turns back the way it came. The
    grip keeps within 3 cm of one depth.
  - **A held FIRE is one chain**: each slash's motion runs on past its `swingTime` (its tail,
    `ARC_TAIL`, to the next held slash's start and 0.02 s more) while the sim's knife is idle
    (`createArcRest`, `S.arcRestT`), so forehand flows into backhand into forehand with no return
    to the hold between them, one every 0.6 s. A forehand's knife then waits in its finish until the
    chain's window is over (`ARC_WAIT`: a slash begun inside `CHAIN_WINDOW` is its backhand) and
    goes home over `ARC_HOME` (0.3 s).
  - **The heavy attack (ADS) is an overhand stab**: the knife rises up the right of the view (0.19 s,
    the wind-up the player sees), hangs a beat, then the arm drives down and in to the middle of the
    view, the wrist turning the point down onto the crosshair at the strike; the blade levers on down
    in the wound, is drawn out and comes back up into the hold along a slow curve, its tail
    (`STAB_TAIL`, 0.12 s) after its `swingTime`. It goes down and into the view, never at the lens.
  - V with the knife in the hands is the slash on V's clock: a monotone cubic map, contact on
    contact, its `swingTime` on the slash's, whose rate never jumps (`arcTrackTime`).
  - **A cut from one motion into another** (a swing begun while the knife goes home, a throw, the
    draw into the hold) is **blended by inertia** (`createKnifeInertia`, both hands): what was drawn,
    carried on by its own speed and acceleration, against where the new motion starts, decays to
    nothing over `ARC_BLEND` (0.14 s) on a quintic; nothing freezes and fades. The turn's offset decays
    as a rotation vector, its rates carried through the inverse Jacobian of the rotation's exp, so a
    large offset (a forehand begun halfway home, ~85°) still leaves at the drawn turn's own speed.
    The cross-fade of the hands is the Old knife's only.
  - **The hit-stop eases** (`createSoftStop`, `SOFT_STOP`): from the contact (or the frame the
    guess arrives on, past it) the drawn swing's clock slows to `1 - dip` over `ease`, crawls for
    `hold` and speeds up again over `out`, every change on a smootherstep, then runs a little fast on
    a smootherstep until it is back on the sim's clock by `swingTime`: the slash 0.88 over 30 / 8 /
    50 ms (42 ms behind at most, `softStopSeconds`), V 0.88 over 30 / 12 / 55 ms, the stab 0.9 over
    32 / 16 / 60 ms (56 ms). The blade bites and drags through the target; nothing quivers, and there
    is no finisher (a kill bites like a hit; its sound and the marker say the rest). The guess, the
    answer and the rules for which swing they are about are the Old knife's, above.
  - The trail is drawn through the cut round the contact (`ARC_TRAIL`: the slash from 40 ms before
    its strike to 60 ms after, the stab from 35 before to 20 after; V on its own clock).
  - **Bounds** (tests/viewmodel-knife-arc, drawn at 960 frames a second for one slash, a held chain,
    the stab, a kill, V, a late answer, a slash begun inside the chain's window after a forehand, and
    a slash or a stab begun after it while the knife goes home): the point's
    jerk under 100 000 m/s³ (twice a minimum-jerk arm's wind-back, 60 D / T³), its velocity never
    jumping more than 1 m/s from one frame to the next, never coming at the lens faster than 1.5 m/s;
    the slash's point travelling at least five times further across the view than along it; the
    swing's clock never changing its rate by more than 0.1 in a frame. The Old knife fails each of
    them. Every pose keeps the grip and the point on screen, the knife 12 cm from the eye, the wrist
    bent under 43°, the elbow on the right (`elbow.x > -0.08`) and the forearm (wrist to elbow, as
    `knifeElbow` aims it, and as the arm solver draws it, blends included) 30 cm from the eye at the
    nearest.
- Lighting: calls `ctx.engine.setViewLight(sun, sky)` each frame using
  `ctx.environment?.getSkyVisibility(eye)` so the weapon darkens indoors.
- Own FOV: 55° vertical at the hip, blending per weapon while aiming so the sight picture matches
  `adsFov`.
- Reads: `ctx.game.getLocalState()`, `getLocalView()`, `getScopeOverlay()`, `getKnifeSide()`, `ctx.weaponModels`,
  `ctx.materials`, `ctx.engine`, `ctx.settings` (`fov`). Consumes: `LOCAL_FIRE`, `LOCAL_DRY_FIRE`,
  `LOCAL_RELOAD`, `LOCAL_SWITCH`, `LOCAL_CYCLE`, `LOCAL_MELEE`, `LOCAL_EQUIP`, `LOCAL_ADS`, `JUMP`,
  `LAND`, `SLIDE` (local only), `MELEE` (local only: hit-stop and finisher), `LOCAL_SPAWNED`,
  `LOCAL_DIED`, `RESIZE`. Emits nothing.
- Budget: ≤ 12 draw calls, ≤ 30k triangles, ≤ 0.3 ms per frame (the arms and the knife are 6
  calls, 7 with its trail). `_dev.stats()` counts a transparent double-sided material without
  `forceSinglePass` as the two calls three makes of it. **One draw call per material**: a kit
  model is one mesh per (node, finish), so a moving part in the body's finish was a call of its
  own; the rig (`weaponRig.js` mergeByMaterial) draws the meshes that share a material as one
  SkinnedMesh, each piece bound rigidly to its own node (the model or its part), so every part still
  moves on its own and every vertex keeps its own coordinates (nothing on screen changes). The
  magazine (hidden and handed about whole), what `cull()` hides, see-through and ordered meshes stay
  separate. With the real models every gun is at or under 12 at rest, firing, aimed and through both
  reloads, and a test holds each there: the judge and the hammer peak at exactly 12 (the speed
  loader is 4 calls, a shell 3) while their props are in the hand.

### 9.9 characters — `ctx.characters`

```js
getMuzzleWorld(playerId, out: Vec3Like) -> out | null     // third-person muzzle of that player's weapon
getHeadWorld(playerId, out: Vec3Like) -> out | null
buildSoldier(opts: { team: TeamId, lod?: 0 | 1, weaponId?: WeaponId | 'knife' }) -> { object: THREE.Group, animator: SoldierAnimator }

// SoldierAnimator
setPose(view)        // any object with RemotePlayerView's x..flags fields + weaponId (+ lean, missing = 0); call every frame
update(dt)
fire() ; reload(empty) ; melee(kind?: number /* MELEE_KIND; else QUICK */) ; throwEquip(kind) ; flinch(dx, dz, strength? /* 1: a bullet's */) ; die(dx, dz, headshot)
setWeapon(id)        // a WeaponId, 'knife' (weapon 3), or anything else ('') for empty hands
```

- **Soldier**: a realistic scan when it has loaded, else the procedural soldier; both on the same
  24-bone skeleton and procedural animator, anchors `handR`, `handL`, `head`, `chest` (2.4), one
  skinned mesh (≤ 2 draw calls, ≤ 6k triangles at `lod 0`, `lod 1` under 60 % of that).
  - **Scan** (`client/public/models/soldier/`, built by `tools/assets/soldier`): a CC0 soldier
    from Grab3D (AI-assisted: Meshy image-to-3D, see its LICENSE.txt), decimated, its colour,
    normal and roughness / metal maps re-baked onto a fresh atlas per LOD, the fingers curled to
    grip, and bound to our skeleton: vertices stay in the source's bind pose and each bone's
    inverse bind matrix carries its part onto our joint (snap, direction, stretch along the bone).
    `characters.init` loads it (`soldier.bin` + JPEG maps) before the shader warm-up; any failure,
    a load past 12 s (the boot waits on it; a late scan is dropped, never swapped in), Node, or
    `?classicsoldier=1` keeps the procedural soldier for the session. `index.html` preloads `soldier.bin` (`as=fetch`, CORS anonymous, which is credentials `same-origin`: the loader's fetch keeps fetch()'s own mode so the two requests match and the file is downloaded once; firstrun-2: a `credentials: 'omit'` fetch missed the preload and fetched the 225 KB again) and the six JPEG maps (`as=image`, CORS anonymous, the same mode `TextureLoader` uses) from page-relative `models/soldier/` (the loader's base, so a subfolder host requests each file once) unless `?classicsoldier=1`. `parseScanAsset` refuses a
    file this build cannot use (format word and header version 1, 24 bones, two LODs, every array
    the length its counts imply, every index and bone in range, three texture names per LOD), so a
    stale cached `soldier.bin` falls back at boot instead of throwing in the frame loop. Its maps (both LODs) take the quality
    preset's `anisotropy`, held to `engine.getMaxAnisotropy()` (`prepareScanTextures`), and `characters` uploads them with
    `engine.renderer.initTexture` in `init` and again on every `QUALITY_CHANGED`, so the first soldier on screen uploads
    nothing. Its material is the standard one on
    the baked maps with the same `kitRim` (enemy edge glow) and `kitFade` (corpse dissolve); team
    BRAVO's print is shifted to desert tan (`scanMaterial.js` DESERT: a tan of the same luminance
    only where green leads and the colour is a colour at all, its saturation measured on square
    roots of the linear channels, or is pale: the print's pale grey patches, linear luminance over
    0.15–0.2; never the gear's darker greys (metal, grey straps and webbing, soles) nor skin), ALPHA
    and FFA keep the woodland print. The olive webbing and pouches share the print's colours and
    are tinted with it (no colour rule separates them; a per-texel fabric mask would).
  - **Procedural**: proportioned to a 1.80 m human (helmet, plate carrier with pouches, fatigues,
    gloves, boots, knee pads), rigid-skinned. Kit colours from `TEAM_KIT[team]`
    (`shared/constants.js`: ALPHA olive with tan gear, BRAVO desert tan with grey gear, neutral for FFA), plus the
    `armband` colour.
  The held weapon is `ctx.weaponModels.buildWeaponModel(id, {lod: 1, camo})` parented to `handR`, with `camo` the owner's `LobbyPlayer.camo` read at each spawn (`animator.setCamo`). `characters.init` precompiles, after the stock soldier, every camo's held-gun program (`weaponModels.buildCamoWarmup()`: one plain mesh per pattern kind), and does both again after a preset change (the world's light count, which every program holds, follows it), so neither an enemy nor a camo compiles at first sight in a match.
  While a reload runs, and `RELOAD_SPLIT_HOLD` (0.5 s) after it, the soldier shows the weapon's
  reload split (9.6) instead of the whole model, so the magazine (the LMG's box) visibly leaves the
  well with the hand, goes to the pouch and comes back: one more colour-pass draw call per
  reloading soldier and no more shadow casters (the loose magazine casts no shadow). A weapon
  switch, a death and a reset go back to the whole model. The revolver and the shotgun have no
  `mag`: they read at range through the muzzle-up posture with the speed loader, and the hand
  loop from the front of the belt to the loading port. A handgun (the P9, `pistolHands`) lets its
  magazine go on the first person's drop beat (`PISTOL_DROP` of A): it falls free, straight down in
  the body's frame from where the well was (out at 1.3 m/s, then gravity) and is hidden when it
  reaches the ground, while the support hand goes down to the belt at the hip and comes back with
  the fresh one, seated on A; empty, the hand goes up to the slide's rear and racks it, the slide
  home on `A + PISTOL_RACK D`. The revolver's ejector stroke and its flick shut are on
  `CYL_EJECT` A and `A + CYL_SHUT D`. These moments are copies of the view's (the two never share
  code), held together by tests/characters-animator. Nothing on the wire: the `reload` event's
  `empty` and `PFLAG.RELOADING` drive it all, as before.
- **What is held follows `weaponId`, always** (`setWeapon`): a gun, the knife, or nothing, never
  what the soldier held before. A soldier on screen swaps it the frame the view's `weaponId`
  changes; a soldier built for a knife holder holds the knife; a soldier reused from the pool
  (`client/src/entities/pool.js`: the bodies of players who left and of faded corpses) takes its
  new owner's weapon in `acquire` (empty hands if none is given), before any view poses it; a
  corpse drops what was held, the knife included (the local player's body takes the local view's
  `weaponId`).
- **The knife (weapon 3) in third person** (`weaponId === 'knife'`): `buildEquipmentModel('knife',
  {lod: 1})` in the right hand in a hammer grip (the blade out of the thumb side), no gun drawn or
  slung, on a one-handed hold of its own (`HOLD.knife`, posed from the chest, not from a sight
  line): the first-person ready hold seen from outside, the knife low at the right and out in
  front at the waist, the blade up and forward toward the middle, the edge out, rising and
  dropping with part of the view pitch; the left hand waits at the belt; sprinting, the fist pumps
  at the hip. Its point is the `getMuzzleWorld` anchor.
- **Melee swings of remote players** play on the attack's own timing (`meleeParams(kind)`):
  the quick melee (V, `MELEE_KIND.QUICK`) from a gun keeps its gesture (the knife comes out in
  the left hand, the gun stays in the right); with the knife held, slashes (and a V) alternate as
  the first-person view does (`gestures.js`: a slash that starts within 0.75 s of a forehand's
  start is a backhand, cocked low across the body at the left and cut up through to high right;
  a stab, V from a gun or a pause starts over), the forehand a
  diagonal cut of the knife hand, cocked up by the right shoulder, across the middle at the
  strike, through to low left, and the stab is a thrust: the hand draws back to the hip, then
  drives straight out to full reach at the strike. A swing starts from whichever comes first of
  its flags (`PFLAG.MELEE`, + `PFLAG.STAB` for a stab, from its first tick, in view time) and its
  strike's `MELEE` event (with `kind`, ahead of the interpolated view by at most `INTERP_DELAY_MS`: about 100 ms on a LAN or offline, but only 33-66 ms online, where the downstream lag and the snapshot batching eat into it); the other one pairs with
  it (a V with the knife out shows as a slash until its event: it then goes on from the same
  point of the swing on the quick melee's timing, never jumping back). Back-to-back swings that keep the flags up (a held FIRE's chain of slashes always does, 5.3 rule 3, and so does a buffered press of the same kind: stab → stab, V → V) are told apart by their events: such a swing
  starts from its event with its wind-up hurried into about `INTERP_DELAY_MS` (a ceiling on the lead, not a constant; never under 70 %
  of its own, which only binds for the stab: its drive, the last 40 % of the wind-up, still takes
  about four frames), so it is drawn back and strikes near when the view does. A view that appears mid
  swing does not start one.
- **RemotePlayers manager** (in `update`): one soldier per entry of
  `ctx.game.getRemotePlayers()` (created on first sight, removed when the id disappears or on
  `PLAYER_LEFT`), posed from the view each frame: position / yaw directly, pitch through the
  spine, locomotion from `vx, vz` relative to yaw (walk / run cycle phase advanced by distance so
  feet do not slide; gait-1, 2026-11-26: a planted foot holds its spot in the world by the root's own
  displacement and turn since the last update, so it never skids on a start, a stop or a reversal, unless
  the root moved more than 1.5 times what its velocity explains plus `CARRY_SLACK` (0.1 m) on a frame the
  animator capped at 0.1 s (a hitch), or plus `CATCH_UP_SLACK` (0.3 m) on any other (the interpolation
  catching up after a snapshot stall, 7.5: the starved guess's offset bleeding away over 80 ms), when the
  velocity carries it as before; the legs cover the part of the root's step its velocity does not explain
  as well (while the gait runs, the stride, the stance and the cycle read the smoothed velocity's speed plus
  that part over the frame, at most `CATCH_UP_CADENCE_MAX` 15 m/s more; whether the gait starts or stops, the
  kneel and the hips' turn read the velocity alone, so a root nudged a centimetre while standing moves no foot),
  so a foot planted while the body catches up lifts in time rather than being left behind
  (load-2: after a 350 ms snapshot stall planted feet skidded 16-34 cm at 40-60 fps; now at most 3 cm, 1.1
  measured, at 30, 40, 60 and 144 fps, walking or sprinting, running on or stopping in the stall, through
  the client's own interpolation; tests/characters-gait); the legs read the view's velocity
  smoothed at `VELOCITY_RATE` 40/s; a reversal that velocity crosses in one frame stops the cycle and starts
  it again the new way; when the cycle starts or stops under a foot in mid-air the drawn foot keeps its
  height and pitch and lets go of them at `SETTLE_RATE` 14/s, a swing the cycle starts part way points its
  toes down by what is left of it (`1 - s0`) of a full swing's, and a swing cut short (the stride
  shortening under it as the speed falls) comes down out of its own height and pitch even on its spot;
  tests/characters-gait, from 24 points of the stride through 30 Hz snapshots), stance from `PFLAG` bits (crouched, sprinting, sliding, airborne = no
  `ON_GROUND`, ADS, reloading, switching, equip, melee; RISE's `DOWNED`: the one-knee kneel of a crouch held still, taken whatever the speed and quicker, with the torso upright (`DOWN_LEAN` 0.04 instead of 0.2 at the hips, the hips `DOWN_HIP_LIFT` 3.5 cm higher on the knee so the kneeling knee rests where a crouch's does and a finish never dips it into the floor) and the sidearm up in the aim; losing the flag stands it up through the same filters; hitbox-sync, 2026-11-30: the crouch amount follows the sim's `crouchT` exactly, `1 / CROUCH_TIME` per second toward the flag (it went through two 24/s filters), starting where the sim is: a remote view says how far the drawn moment is past its flags' snapshot (`flagsAge`) and what the next snapshot shows (`flagsNext`, interp.js), so the ramp starts toward a new stance once the drawn moment is `STANCE_EARLY` (half a tick) past the older snapshot, from the sim's average position by then (a view without them, the preview, ramps from its own flip); and while crouched, downed or still changing stance (`locomotion.js`, the weight let go at 3/s after a stand-up) the pelvis is moved up, down, forward or back, the feet staying put and the legs solved after it, by what this frame's `head` anchor would be over `HEAD_TOL` 2 cm from the server's head sphere centre (from where the head sat on the pelvis last frame), relaxing at `HEAD_LEAK` 3/s, never up past the standing hips; whenever it is on no knee joint goes under `KNEE_MIN` 6 cm (`KNEE_MIN_STEP` 3 cm while the back knee is still on its way down): the pelvis comes up instead. A slide and a crouch-walk keep main's pose: no offset in a slide or the first `SLIDE_SETTLE` 0.4 s after it, and none while the drawn pose is the crouch-walk's (`walkW`: in with the gait, out only as its lean goes with the kneel coming back, up to 0.9 s after a stop; let in and out at `WALK_EASE` 2/s, so the hips never lurch on a start, a stop or a reversal). A shot at the visible head scores HEAD through every crouch, stand, down and rise: the head lagged the sphere by up to 25 cm for half a second and 52 of 792 shots at it missed the head; now within 8 cm at 30, 60 and 144 fps through 30 Hz snapshots, tests/characters-hitbox-sync. Known mismatches, already on main and not changed here: the crouch-walk's lean carries the drawn head 17 to 30 cm ahead of the sphere and 8 to 11 cm above it (by direction and speed); a slide's pose has it 37 cm off, and about 90% of shots at the visible head of a sliding player miss it (main and this alike); going down from a run the back knee reaches the floor before the hips reach the sphere, 10 to 12 cm for about 0.1 s and, from a 4.6 m/s run with the back foot left 48 cm behind, up to 11 cm settled (main 8.5 to 25) — open), weapon from `weaponId` (`holdPose`; gait-1: a long gun's blade, the right shoulder turned back, gives way as the hips turn left, all of it once they are at `HIP_YAW_MAX` 0.85 rad, so strafing left the spine twists at most 60 degrees against the hips (56; it was 82), tests/characters-gait; a change of weapon, a switch or the RISE drop and rise that change it at once, takes the gun's frame and the left hand from where they were drawn to the new hold over `SWAP_BLEND` 0.2 s, in the chest's frame, so no arm bone turns more than 30 degrees a frame: the left hand jumped 115 from a fore-end to the pistol),
  and the lean from `view.lean` (already interpolated, 7.5; missing = 0): with `a =
  leanAmount(lean)` the pelvis shifts `a × LEAN_HIP_SHIFT` (0.20 m, so the drawn head drops about the sim's 4 cm) toward it while the feet stay
  planted, the upper body turns about the forward axis at the lumbar joint until the drawn head
  sits on the leaned eye (`LEAN_DIST × a` sideways, solved per frame), the head rolls
  `leanRoll(lean)` (the first-person roll) and the weapon cants with it about the barrel, so the
  muzzle still points along the view. Hit zones follow the same offset (5.5).
- **Frame time**: `update(dt)` takes at most 0.1 s a frame, and a soldier 45 m or more from the camera
  is posed every other frame with the time of both. The animation's springs (the recoil twitch and
  the flinch of `gestures.js`, the landing dip of `locomotion.js`) are integrated in equal steps of
  at most `SPRING_STEP` (20 ms, `pose.js`), so they move the same at any frame rate and never
  diverge (in one step per frame the recoil did past 37.7 ms: the spine folded and spun, then the
  arms and the gun went NaN and vanished). A spring that holds a non-finite value (a flinch along an
  infinite or undefined direction, a landing at a NaN speed) goes back to rest at once, and a pose
  that still comes out non-finite (a NaN view) starts the living state over from the view, as after
  a respawn, with what is still not finite at rest for that frame: no bone stays NaN until the respawn.
  `animator.heals` counts those frames (dev and tests: 0 in normal play).
- **Enemy highlight** (`settings.enemyHighlight`: off 0, subtle 0.5, strong 1.1, in the colour of
  `settings.enemyColor`; team mates never): the strength is × (0.7 + 0.5 × `far`) with `far =
  rimFar(dist)` (`remotePlayers.js`: 0 up to 8 m from the camera, 1 from 40 m), and both go to the
  soldier's material (`kitRim` = colour and strength, `kitRimFar` = `far`, per soldier). The shader
  (`kitMaterial.js` `ENEMY_GLOW`, the same on the scan and the procedural soldier) adds two
  things, both × the strength: **a thin contour** (firstmin-2), `2.2 × smoothstep(mix(0.6, 0.4, far),
  mix(0.8, 0.58, far), 1 − facing)`, in the highlight colour to the emitted light, and no fill: the body
  keeps its own colours (the old soft rim `1.6 × (1 − facing)^mix(3.5, 2, far)` with a fill `mix(0.035,
  0.16, far)` was picked against it with screenshots at 15 and 40 m on every map at low, `tools/readability.mjs`:
  it read as a red blob far away and lost ground on Railyard's new haze; with 11 dummies, 15 and 40 m, the
  mean dL went 30.9 / 27.8 / 29.6 / 25.0 on main to 32.0 / 30.8 / 29.9 / 26.4, Drydock / Sandhaven / Railyard /
  Test Range, and at 40 m 12.9 → 17.3 (Drydock), 30.1 → 30.4 (Railyard), 14.2 → 16.8 (Test Range); Sandhaven
  has no clear 40 m sight line from its spawns; Railyard, toned down in the review (9.4, the world's look: main's haze
  again), 35.0 and at 40 m 38.2 (four runs);
  far away, where a soldier is a few pixels tall, the band widens; in the material, so depth-tested: never
  through a wall); and a lift of the body's own colours, `1.2 × albedo × (1 − smoothstep(0, 0.12, luma of
  the lit colour))`, added to the lit colour before it is written: dark kit in shade no longer sinks
  into a dark wall, and a sunlit body keeps the darkness it reads by against a bright one. A hit by
  the local player flashes it white at up to 1.6 for a tenth of a second. A corpse has none
  (`corpses.add` puts it out: a body is no threat).
- **Visibility has one source: `view.alive`.** A remote soldier is shown exactly while its
  `RemotePlayerView.alive` is true (`game` reconciles that flag with the event timeline, 7.5).
  `PLAYER_DIED` never hides and `PLAYER_SPAWNED` never un-hides: by the time `PLAYER_DIED`
  arrives `alive` is already false, and after `PLAYER_SPAWNED` it turns true by itself at the
  spawn position (no slide from the corpse).
- **The lens never sits inside a body** (firstrun-2): in the death camera (`game.getCameraMode()`
  `'death'`) a soldier, living or a corpse (the local player's own included), whose body, the line
  from its feet to its head anchor, passes within `NEAR_LENS` (1 m: its body, shoulders and gun within
  about 0.7 m of the lens; a 0.7 m line left a finisher's chest filling half the frame) of the camera is not drawn that
  frame (`object.visible = false`: its body, its gun, its shadow and its enemy glow all go at once), and
  is drawn again the first frame it is clear; a living one keeps its place in the game (its anchors,
  its derived events) and its name tag goes with it (review). The test runs only on soldiers whose feet
  are within a body's length plus `NEAR_LENS` (3 m) of the lens across the ground, and the per-frame
  loops are index loops. A finisher who walks through the death camera, or a corpse
  falling toward it, is never a screen of its own insides. Never in first person, where an enemy at
  arm's length must stay in view. Corpses are shown by this rule every frame.
- **The killcam's roster** (7.5 "Killcam"; `entities/replayRoster.js`, a chunk `onMatchStart` asks for online): a second
  `RemotePlayers` drawing `getReplayViews()` (no name tags), with **the live soldiers borrowed by id** (`lend` / `restore`):
  a pool soldier only for one that is a corpse now or the victim, and spares made in the pool during the death's beat
  (`REPLAY_STATE` `lead`: `spares` of them, at least two, one a frame; its `wait` gets the promise of the last), so the cut builds no soldier. While it plays the live roster is suspended and hidden (not
  updated: the live handlers find no borrowed soldier, so the live timeline never poses a replay body; a live
  `PLAYER_DIED` builds its corpse from a pool soldier posed from the live view); corpses and dog tags are hidden; the
  replay's bodies animate at the replay clock's rate (`getReplay().rate`: held on the freeze); `REPLAY_EVENT`s reach
  them (fire, reload, melee, throw, a non-fatal hit's flinch; the subject's hit flashes the body; a `kill` not `held`: the body
  falls as a corpse of the replay's own, `corpses.js`'s fall, at the replay's rate). `NEAR_LENS` never
  culls in `'replay'`. At the end the replay's corpses go, every borrowed body goes back to its entry (standing, posed afresh), the rest to the pool;
  `getMuzzleWorld` / `getHeadWorld` answer from the replay roster while it plays.
- **Events consumed**: `REMOTE_FIRE` (recoil twitch), `REMOTE_RELOAD`, `MELEE` (remote only: the
  strike of a swing, by its `kind`) and `THROW` (remote only), `HIT` (flinch on a remote victim; a knife hit, `cause` the knife's, `KNIFE_FLINCH` 1.8 times a bullet's on the same eased springs, so a slash that does not kill still lands with weight: 2026-11-24), `PLAYER_DIED` (spawn a corpse posed from the
  soldier's last rendered pose and thrown along `dx, dz`; **also for the local player**, built
  from `getLocalView()` / `getLocalState()`, so the death camera has a body), `PLAYER_SPAWNED`
  (reset the animator, set the loadout weapons), `PLAYER_LEFT`, `WORLD_UNLOADED`, `MATCH_CLOSED`,
  `DOG_TAG`, `AMMO_DROP`, `QUALITY_CHANGED`. Corpses linger `CORPSE_LINGER` (10 s) then fade.
- **A corpse's legs** (`death.js` groundLeg), through the whole fall and at rest:
  - each knee bends to the front of the hips (down to the floor on its face, up on its back) or out
    to its own side, up to 70° (`KNEE_OUT`), never inward or back. The keyed knee picks the angle
    and it turns no faster than moves the knee `KNEE_SPEED` (2.4 m/s: a deep fold turns slower),
    from the first frame's key on (the 0.24 s blend from the living pose carries the change);
  - an ankle never crosses the hips' mid-plane (it stays `MID_GAP`, 2 cm, on its own side) while the
    hips lie within 30° of level; rolled further onto its side, the body lets its upper leg down onto
    the lower one or the floor instead of holding it up;
  - a knee stays `KNEE_FLOOR` (6 cm) over the ground: it turns toward the bend that lifts it highest,
    just as far as that keeps it out; the body is held up on it by as much as it is still under, but
    never pushed up (never higher than the frame before, nor than it stood at death plus the keys'
    4 cm) and let back down to its keys at most `KNEE_DROP` (1.2 m/s); for what is left the thigh
    swings up about the hip on its own heading until the knee is on the floor (its bend tilts by up
    to 4°). A corpse never climbs: its chest and head never rise 3 cm back up after the blend;
  - an ankle target that comes back within reach of a straight leg is eased into over the last
    `LEG_SOFT` (3 cm) of the reach, as an arm's is (`ARM_SOFT`): the knee comes out over a few frames;
  - a foot planted at death is held while the body topples, from 0.12 m high less and from 0.25 m
    not at all (a foot in the air, mid-stride, is not planted: held, the body fell back over it);
  - settling pulls an ankle onto the floor fully from 0.3 m down, fading out by 0.4 m;
  - nothing switches from one frame to the next: over 3,200 seeded falls (seeds 1-40, five living
    starts, with and without a headshot) no knee moves more than 15 cm a frame at 60 fps; at 30 fps,
    where the fall itself moves the hips up to 13 cm a frame, the 320 without a headshot or a slide
    on seeds 1-10 stay within 20 cm from every phase of the living stride (played from living runs 12
    frames shorter to 30 longer, every third: they reach 19.2 cm, the same on main; one length alone
    held 15 cm), and all of them within 22 cm.
- **Events emitted** (DER, `local: false`): `FOOTSTEP` (stride by accumulated distance, surface
  from `ctx.world.groundAt`), `JUMP` / `LAND` (`ON_GROUND` flag edges), `SLIDE` (`SLIDING` flag
  edges). Only for players within 40 m of the camera.
- **Bounty marker** (`entities/bountyMarker.js`, a chunk the first online match's `MATCH_INCOMING` loads: `loadBountyMarker()`;
  6.4 "Bounty"): one sprite, a small brass diamond (`MARKER_FILL` `#c9a66b`, the HUD's accent, a dark keyline) over the
  head of the bounty's holder (`game.getMostWanted()`), **for its enemies only**, never a beacon: depth-tested, and shown
  only while the holder's head is in sight from the camera (`world.sightLine` to the head every 4th frame, as a
  teammate's tag, and not through smoke: `segmentBlockedBySmoke` with `getSmokes()`, the crosshair's and the bots' one
  smoke test), fading in and out; the holder's name tag is its stand (`remotePlayers.placedTag(id)`: a drawn soldier
  whose tag was placed this frame, within its range), its height `MARKER_SHARE` (0.6) of the tag's (so the tag's one
  readable angle and the lens's zoom carry over: a diamond about 14 px tall at 1280 x 720; the first stills' third of a
  tag was a 7 px dot), its foot `MARKER_GAP` (−10 cm) from the tag's `y` (which stands about 16 cm over the helmet: the diamond a few pixels over it), eased to `MARKER_HIGH` (0.72 of a tag over
  its anchor), over the letters, while the enemy's own tag shows (under the crosshair): the two never overlap.
  A downed holder keeps it (RISE). One draw call; the name tags' sprite program (warmed with them), its 64 px texture
  uploaded when the chunk loads.
- **Name tags** (sprites in the world scene, `renderOrder = RENDER_ORDER.NAME_TAG`): teammates
  always (name + small friendly-blue marker, drawn through walls with `depthTest: false`, faded
  with distance); an enemy only while it is `ctx.game.getCrosshairTarget()` (+ 0.4 s),
  depth-tested. Because that getter already excludes targets behind walls and smoke, a tag can
  never reveal an enemy inside a cloud. Dead players have none. Text is rasterised once per
  name; the fonts are guaranteed loaded before `init` (10.3). A tag is one readable size on screen, scaled with the HUD (polish 1: the old fixed 0.03 rad drew 6 px
  letters at 1366 x 768): it spans `nameTagAngle(viewH, camera.fov, hudScaleFor(w, h) × hudSizeScale(hudSize))`
  (shared/hudSize.js; the view's size from `RESIZE`), `NAME_TAG_PX` (34) CSS px at scale 1, its letters
  about 10 px capitals at Medium on a laptop, held at that size from 3.5 to 55 m and shrinking beyond, divided by `lensZoom` (`remotePlayers.js`): through a raised scope lens,
  `1 + (tan(fov / 2) / tan(scopeFov / 2) − 1) × min(1, getScopeOverlay() × scopeGain)` from `getLocalView()` (the aim feel's lens gain, 7.6), else 1,
  so in the lens a tag is its usual size, not the lens's magnification over the soldier it names.
  **In Training** (an offline session, `ctx.session.offline` at the match's `onMatchStart`: every soldier there is a practice target; the tags' style follows it each match, `nameTags.setPractice`, which drops the drawn textures of the other style) the tags are
  small and calm (polish 5, 2026-11-26: the knife target 1.6 m from the spawn wore a big red KNIFE 1):
  `createNameTags({practice: true})` draws them as the HUD's small tracked caps (`TAG_STYLES.practice`: 44 of the
  canvas's 128 px against 56, tracked 6 px, a muted warm grey, a thin dark edge; never the hostile red, whatever
  the target's side), and a tag holds its on-screen size inside 3.5 m too (its distance held to at least
  `PRACTICE_NEAR`, 0.5 m, not 3.5 m), so it never grows over a target at arm's length. Which ones show is
  unchanged: an enemy's only while it is the crosshair target (+ 0.4 s), so the practice names stay.
  **On screen** (polish 2, `tagLayout.js`; "NYBRANDT" in the cold-eyes playtest, two teammates' tags
  piled on the crosshair through a wall), the frame's tags are placed together after the soldiers:
  - **Out of sight**: a teammate's head (its tag's anchor less 0.28 m) is checked with
    `ctx.world.sightLine` from the camera every 4th frame (staggered by id; at once for a new tag),
    smoothed at 8 / s into `occl` (0 seen .. 1 behind a wall or foliage). Out of sight a tag is
    `OCCLUDED_SCALE` (0.75) the size and at most `OCCLUDED_ALPHA` (0.55) opaque, fading to nothing from
    `OCCLUDED_FADE_FROM` 25 m to `OCCLUDED_FADE_TO` 55 m (the minimap places the far ones).
  - **The crosshair stays clear**: a teammate's tag whose letters (and marker) come within
    `CROSS_CLEAR_NEAR` (0.042 × view height, about 32 px at 768) of the centre is not drawn, fading in
    (smoothstep) to full at `CROSS_CLEAR_FAR` (0.084, about 64 px). An enemy's tag is not faded by it.
  - **No overlap**: projected to the screen (`projectTag`: the camera's position and rotation, its
    FOV, a raised lens's zoom about the centre inside the lens's circle, `SCOPE_LENS` × view height; a
    tag whose magnified place falls outside the circle is placed and sized in the plain view around
    it, `lensed` false, unless its plain place lies under the lens's picture, where it is seen nowhere
    and takes no place), each tag's box of letters is placed in order (an
    enemy under the crosshair first, then teammates nearest first); a tag whose box comes within
    `DECLUTTER_PAD` (3 px) of one already placed is `hidden` (fades out), and a hidden one shows again
    only once clear by `DECLUTTER_HYSTERESIS` (6 px) more; of two teammates the one shown keeps its
    place until the hidden one is `DECLUTTER_SHOWN_BIAS` (0.5 m) nearer. A tag kept clear by the crosshair, an enemy's
    off the crosshair and a faded-out teammate's take no place. No allocation per frame.
  Enemies' tags are unchanged: depth-tested, and only for `getCrosshairTarget()` (+ 0.4 s), which
  refuses a target behind a wall, a sight blocker or smoke (`tests/netplay-offline`: the sight-blocker
  case, and the wall and smoke case; `tests/characters-taglayout` pins the tag's depth test and that it
  shows only for the target).
- **Grenades in flight**: one pooled `buildEquipmentModel` per entry of
  `ctx.game.getProjectiles()`, spinning along its velocity; an entry that disappears from the
  list is released at once (the list already accounts for explosions and for the local player's
  predicted grenades, 9.3).
- **Dog tags** (Kill Confirmed): one shared `BoxGeometry` and two `InstancedMesh` plates
  (`MeshBasicMaterial`, unlit, no shadow), friendly blue `#4fa8ff` when the tag's team is the
  local team and hostile red `#ff5a4e` otherwise. They spin and bob. Empty counts stay at 0 and
  the group is hidden, so a match with no tags draws nothing. `characters.init` compiles both
  programs through `engine.precompile` before the first drop. `DOG_TAG` spawns, takes and ends
  them. `onMatchStart` does not clear them: it shows every entry of `match.tags` (a joiner's
  match info, and any tag event applied while the world was loading). `WORLD_UNLOADED`,
  `MATCH_CLOSED` and `onMatchEnd` clear them. At most 2 draws.
- **Ammo boxes** (6.4a, PROTOCOL 19): one shared `BoxGeometry` (0.5 × 0.3 × 0.36 m) and one
  `InstancedMesh` (`MeshBasicMaterial`, unlit brass `#d8c25a`, no shadow, at most 16 instances),
  drawn 0.03 m above the server's resting height so its base clears the floor.
  They spin and bob together. Empty counts stay at 0 and the group is hidden, so a match with no
  boxes draws nothing, and the program is compiled at `characters.init` through `engine.precompile`
  before the first drop. `AMMO_DROP` spawns, takes and ends them. `onMatchStart` shows every entry
  of `match.ammoDrops` (a joiner's match info, and any box event applied while the world was
  loading); `WORLD_UNLOADED`, `MATCH_CLOSED` and `onMatchEnd` clear them. At most 1 draw.
- Reads: `ctx.game` getters above, `ctx.world`, `ctx.weaponModels`, `ctx.materials`, `ctx.engine`.
- Budget: ≤ 4 draw calls and ≤ 0.15 ms per visible soldier, + 1 while it reloads (its split
  magazine, 9.6); 11 remote players ≤ 50 draw calls, + 1 per reloading soldier (a test counts the
  scene with real `lod 1` weapons and all 11 reloading).

### 9.10 fx — `ctx.fx`

```js
spawnMuzzleFlash(x, y, z, dx, dy, dz, weaponId, firstPerson: boolean)   // firstPerson: the flash is added to engine.viewScene (pose from getMuzzleView)
spawnTracer(ax, ay, az, bx, by, bz, weaponId)
spawnImpact(impact: BulletImpact, weaponId)          // debris by impact class + bullet-hole decal (entry, unless the solid has SOLID.NO_DECAL) or exit burst
spawnBlood(x, y, z, dx, dy, dz)
spawnShell(x, y, z, dx, dy, dz, shellType: 'rifle' | 'pistol' | 'shotgun')
spawnExplosion(kind: EquipmentId, x, y, z)
spawnDust(x, y, z, strength: number, surfaceId?: string)
addSmoke(id, x, y, z, radius, until, age = 0) ;  removeSmoke(id)
clear()
```

Event-driven behaviour (the functions above exist so the viewer and other modules can trigger
effects directly; normal gameplay needs no calls):

| On | Does |
|---|---|
| `LOCAL_FIRE` | first-person muzzle flash: an object in `ctx.engine.viewScene` (`renderOrder = RENDER_ORDER.VIEW_FLASH`) at `ctx.viewmodel?.getMuzzleView(pos, dir)`, re-read every frame while the flash lives so it stays on the muzzle as the view turns (no flash when the viewmodel is hidden or missing: scoped rifles show none). From `ctx.viewmodel?.getMuzzleWorld()` (fallback: 0.5 m ahead of the eye, 0.12 m below), in the world scene: `ctx.engine.flashLight`, the smoke wisp, a tracer on every `tracerEvery`-th shot (per-weapon counter, shared with `REMOTE_FIRE`) to each pellet end; under the Heavy gun feel (the only one, polish 5) a tracer on every shot instead, to its first `HEAVY_TRACER_PELLETS` (3) pellet ends, the counter still counted (7.6 Gun feel). `spawnImpact` for every pellet impact; a casing from `getEjectionWorld` when `def.ejectOn === 'fire'` |
| `LOCAL_CYCLE` | the casing for `ejectOn === 'cycle'` weapons |
| `REMOTE_FIRE` | in the world scene, from `ctx.characters?.getMuzzleWorld(playerId)` (fallback: the shot origin pushed 0.6 m along the first pellet): muzzle flash (`firstPerson: false`), `flashLight`, tracers (every `tracerEvery`-th shot of the counter, in either gun feel), `spawnImpact` per pellet impact; casing at the muzzle offset back 0.3 m; for `cycle` weapons the casing is delayed by `def.cycleDelay` |
| `HIT` | blood mist at the point, directed along (point − source); none for `cause` `fall` / `world`. A `knife` hit's point is on the victim's body axis at the aimed height (face high toe to toe), so its blood goes on the torso instead: the height clamped into the torso band of the victim's stance (`hitboxLayout`, legs-top + 0.08 to torso-top − 0.12 m, feet from the remote view, or the local view's eye less `eyeHeight`), the point 0.2 m out from the axis toward the attacker (at most half the way); a victim the game no longer knows keeps the hit point |
| `EXPLOSION` | `spawnExplosion`; frag: scorch decal on the ground, `flashLight`, `screenFx.shock(strength, 0.5)` with `strength = clamp01(1 − distance / 14)`; flash: white burst + `flashLight`; smoke: pop puff |
| `FLASHED` | `screenFx.flash(intensity, duration)` |
| `LOCAL_DAMAGED` | `screenFx.pulseDamage(clamp01(damage / 50))` |
| every frame | `screenFx.setDesaturation` and `setDamage` from `LocalView.health` (start below 40 hp); 0 when dead or no entity |
| every frame, on the knees (RISE, `LocalView.downed`) | `setDesaturation(DOWNED_DESAT)` 0.82 and `setDamage(DOWNED_RIM)` 0.62, and the rim throbs with the heart: `pulseDamage(DOWNED_PULSE.amount)` 0.14 at once and every `DOWNED_PULSE.every` 0.82 s (audio's `DOWNED_BEAT`; firstmin-2) |
| `PLAYER_ROSE` (the local player's) | the rise's flash: `screenFx.flash(RISE_FLASH.intensity, RISE_FLASH.seconds)`, 0.22 over 0.85 of `RISE_BEAT_MS` (a soft white with the kneeling frame burned in behind it; firstmin-2) |
| `SMOKE_START` / `SMOKE_END` | `addSmoke` / `removeSmoke` |
| `FOOTSTEP`, `LAND`, `SLIDE` | dust on `dirt`, `sand`, `gravel` footstep classes (stronger for `hard` landings and slides), within 30 m |
| `NEAR_MISS` | when `impact` is true and the impact point `ix, iy, iz` is within 6 m of the camera: a sharp dust / debris kick there (SPEC "near-miss dust kick"), in addition to the normal impact effect of that pellet |
| `MELEE` (world hit), `PROJECTILE_BOUNCE` | small impact puff |
| `LOCAL_DIED`, `LOCAL_SPAWNED`, `WORLD_UNLOADED` | `screenFx.reset()`; on world unload also `clear()` |
| ambient | drifting dust motes around the camera scaled by `mapDef.lighting.dust`; heat shimmer + embers above props with `emitter: 'fire'` |

Impact classes → effect: `stone` / `plaster` dust puff + chips + hole; `metal` sparks + dent;
`wood` splinters + hole; `glass` shards; `dirt` / `sand` kick-up; `rubber` / `soft` small puff.
Debris colour from `ctx.materials?.getImpactColor(surface, mapDef.solids[impact.solid]?.tint)`.

**How big a hole is.** One world size, whoever looks and from wherever: `HOLE_HALF` 5 cm half size for a rifle round in concrete (the pit and its spall about 10 cm across), by calibre (`CALIBRE`) and impact class (`HOLE_SCALE`: plaster 1.2, 12 cm; glass, wood, metal, dirt and sand their own). firstrun-1: it was 17 cm, a 150 px black hole in a white starburst at arm's length; sizing it by the local camera's distance (tried, then dropped in review) made one gun's holes on one wall 7.7 cm or 22 cm. Scorch marks are unchanged.

**Where a bullet-hole decal may go.** Debris and sparks are spawned for every entry impact, but
the hole decal only when `(mapDef.solids[impact.solid].flags & SOLID.NO_DECAL) === 0`. The map
builder sets `NO_DECAL` on every solid whose faces are not the surface the player sees: hidden
ramp steps (up to 0.12 m off the drawn wedge) and every prop box whose visual does not coincide
with it (barrels, vehicles, rubble, tables, …; 13.5 lists the props that do take decals). So a
hole never floats in the air beside a round or irregular prop.

**Layering.** fx decals: offset `DECAL_OFFSET.FX` (10 mm, above the 5 mm static decals) along the
normal, `polygonOffset(-1, -1)`, `depthWrite: false`, `renderOrder = RENDER_ORDER.FX_DECAL`.
Particles and tracers `RENDER_ORDER.PARTICLES`, smoke `RENDER_ORDER.SMOKE`, the first-person
flash `RENDER_ORDER.VIEW_FLASH`. Nothing fx draws casts a shadow (9.4).

Smoke clouds are soft lit billboards; radius from `smokeRadiusNow(smoke, serverTime)` /
`smokeRadiusAt(EQUIPMENT.smoke, age)`. They MUST be dense enough to completely hide a soldier
anywhere within `SMOKE_BLOCK_FRACTION` (85%) of the current radius, because that sphere is
exactly what `segmentBlockedBySmoke` treats as opaque for bots, the crosshair and name tags
(5.7); the outer 15% may be wispy.

The two procedural sheets (the sprite atlas, `fx/atlas.js`, and the bullet-hole sheet, `fx/decalAtlas.js`, 512 px on low
and medium, else 1024) are painted in a module worker (`fx/sheetWorker.js`, load-2: about a second of the boot's main
thread on the HD 4000 laptop), byte for byte what the main thread paints (tests/fx-sheets); without a worker, or when it
fails or has not said it started (`{started: true}`, its first message) within `SHEET_WORKER_MS` (4 s),
or has not finished `SHEET_PAINT_MS` (20 s) after starting (a slow machine's worker is waited for: a second painting would
only cost it more), fx paints them itself in slices as before. `fx.stats` says which (`sheets`). **`init` returns at once**
(coldstart): the painting and then every pool, its place in the scenes and its programs go on beside the boot (the boot
waited 2-4 s for the painting on the HD 4000 laptop), every call a no-op until then; `whenReady(maxMs)` resolves true once
set up, false after `maxMs`; a match load awaits it (`FX_WAIT_MAX_MS`, 8 s, 7.1) before its warm-up is planned. (A worker
started earlier, from `prepare`, was measured and dropped: beside the world build and the texture workers it slowed both.)

Everything is pooled and preallocated in `init`; counts scale with `QualityParams.particleScale`
and `decalMax` (`QUALITY_CHANGED`). Budgets: ≤ 8 draw calls for all particles, ≤ 2 for decals,
≤ 0.6 ms per frame with 2000 live particles. Reads: `ctx.engine`, `ctx.viewmodel`,
`ctx.characters`, `ctx.game.getLocalView()`, `ctx.materials`, `ctx.mapDef`, `ctx.world`.

**The killcam** (7.5): `REPLAY_EVENT` `fire` of the subject is drawn as the local player's shot (its muzzle the
viewmodel's, its casing from the port), anyone else's as a remote shot; `hit` blood, `explode`, `melee` and `bounce`
dust as their live events. While it plays the grade is `KILLCAM_GRADE` (desaturation 0.2, no vignette); each
`REPLAY_STATE` cut (into it, between its shots, out of it) is a soft `screenFx.flash` (`KILLCAM_CUT` 0.24 over 0.2 s; 0.7 of it out).
Play of the Match: the lighter `POTM_GRADE` (desaturation 0.08) and no flash out of it (its end is the HUD's black).

### 9.11 audio — `ctx.audio`

```js
play(soundId: string, opts?: { x?, y?, z?, volume = 1, pitch = 1, bus?, delay = 0 })    // positional when x, y, z are given
playUi(id: 'hover' | 'click' | 'back' | 'confirm' | 'error' | 'toggle' | 'tick')
setMuffle(amount: number, seconds: number)       // master low-pass 0 (open) .. 1 (closed), eased over `seconds`
setTransientMute(muted: boolean)                 // temporary master-gain mute; never changes ctx.settings
isUnlocked() -> boolean
getSoundIds() -> string[]
```

- Graph: sources → bus (`weapons`, `foley`, `impacts`, `ambience`, `ui`, `music`, `stings`) → compressor /
  limiter → master. Volumes: `volMaster` × (`volEffects` for weapons / foley / impacts and the stings,
  `volAmbience` for ambience, `volMusic` for music, `volUi` for ui); `muted` silences the master,
  as does `setTransientMute(true)` without changing settings. **Music is 35 % by default** (bounty, 2026-11-30:
  settings version 8 moves a stored 0.7, the old default, to 0.35) and moves **music only**: the menu theme, the
  drop-in tracks and the reactive match music. **The Music slider is a straight line; the other sliders are a
  square law** (`mix.js` `musicGain`): music is a bed that has to stay audible, and the square law took the
  default (35 %) to 12 % of the level. The tracks are mastered loud (their peaks about -1.5 dBFS), so the slider's
  9 dB and the old slot gains' 7 dB put the menu track at **-44 dBFS RMS (-31 dBFS peak) at the speaker**:
  silence in practice (the owner, 2026-12-29, "the music is muted"). A straight line and the slot gains as the
  balance between the moments (`musicFiles.js` `MUSIC_FILE_GAIN`: 1.0 is the reference - the menu, the victory,
  the end of a match; the beds of a match a little under it) bring it to **-27 dBFS RMS (-15 dBFS peak)**: under
  the interface sounds, far under the gunfire, and the slider still takes the music down to a whisper. **A play
  the browser refuses** (its autoplay policy) is tried again on the same element (`musicFiles.js`
  `startElement`), never left silent for the rest of the session. `tools/music-check.mjs` measures it: every
  track rendered through the real graph at the default settings (the level that reaches the speaker) and the
  music in the game itself (that it starts at all); the check fails when the menu music is under -34 dBFS or
  over -20 dBFS RMS at the speaker. - **The slow-motion beat** (7.5 "The outcome moment"): the world's own sounds run at the world's own speed. The
  loop strips (the ambience beds, the room tone, the prop emitters) glide to the beat's rate (`graph.setWorldRate`:
  a `playbackRate` on every strip, eased over 0.12 s, and the rate rides on to a strip whose sound is swapped
  mid-beat); the drop-in track and the reactive music follow it on their elements (`music.setRate`,
  `reactive.setRate`, eased over the frame). The one-shots are not bent: the match is over when the beat runs.
  The beat is read from the game (`ctx.game.getSlowMo()`), never decided by the audio, and the audio keeps it even
  while it is muted.
- **The mood stings** (`sting` category: match start, victory, defeat,
  draw, death; recorded effects) left the music bus for a bus of their own, `stings` (into the dynamics like music,
  never muffled), at the Effects volume, their category gain 0.49: what the music bus gave them at its old default
  (0.7²), so at the default sliders every sting is exactly as loud as before (tests/audio-mix: each sting's effective
  default gain equals main's). The alert stings (the rise, medals, announcements, the countdown) stay on `ui`.
- **The sound cannot be left silent by the browser's own rule** (`client/src/audio/index.js`; the owner's
  "no sound effect", 2026-12-07). The context is created suspended and the browser's autoplay rule can
  park a resume it is not allowed to grant yet: the game would then be silent, and the game itself has
  nothing left to ask about it (the first gesture is spent). Every later gesture (a press, a key) asks the
  browser again, so a game that started silent cannot stay silent (`tests/audio-graph`: a gesture asks
  again when the browser held the context back). `tools/play-audio-check.mjs` proves it in a real browser:
  the game's own page, the browser's rule left in force (no autoplay override), the sound off before the
  click that starts the match and on after it, every recording loaded, the world heard (its bed measured
  at the master) and, when the browser gives the mouse, the player's own shot heard over it.
- **The level of every sound is measured, not assumed** (`tools/sfx-check.mjs`; the owner's "no sound",
  2026-12-29). One sound of every family a player hears in a fight (the shot, the far report, the
  footstep, the impact, the hit, the interface, the reload's foley, the bullet's crack, the casing, the
  explosion, the stings) is decoded and rendered through the real graph at the default settings (the level
  that reaches the speaker) and played in the game itself with the master output metered (an analyser tapped
  into the graph). The two agree within 1-3 dB, so the quick render is the guard and the game is the truth.
  The bar: every sound between **-34 dBFS** (a transient nobody hears) and **-1.5 dBFS** (the safety clip
  working) at the speaker. Measured at the default settings (the game): the explosion -5 dBFS, the hit -9,
  the shot -9, the reload's foley -13 to -14, the crack -13, the footstep -13, the interface -19 to -25.
  **Nothing in the mix was silent, and nothing was clipped**: that complaint was a client from before the
  deploy, not the mix. **The mix's dynamics open over their release time**, so a sound in the first moments
  of a context comes out up to 20 dB quiet (measured: the crack at -32 dBFS where it belongs at -12): the
  check renders its sound after a 0.3 s lead-in, as the game does (the boot splash's click has opened the
  dynamics long before the player's first sound). The compressor's and the limiter's releases are 80 ms and
  50 ms, so a quiet sound right after a gunshot comes through at once instead of waiting for the envelope.
- **Reactive music** (`audio/reactiveMusic.js`, a chunk; the decisions in `audio/musicIntensity.js`, pure; bounty,
  2026-11-30). **The three beds ship** (recorded music, never synthesised: the Dark Sci-Fi Audio Pack by SRG774,
  CC0 1.0; the owner, 2026-12-06, "good bg music", and the house's rule, recorded or silent): `calm` (Airy),
  `lift` (Pulse), `final` (Urgent). The manifest's
  reactive slots `calm`, `lift`, `final` (files `client/public/music/<slot>.<ext>`, their tempo from
  `client/public/music/tempo.json`, `{"calm": 96}` or `{"calm": {"bpm": 96, "beats": 4}}`, listed as the manifest's
  `tempo`, `parseTempo`: 40–240 BPM, 2–12 beats) are played in a match instead of `match`; an empty or missing manifest
  lists none, the chunk is never fetched and nothing plays (`scene.js` hands the match to it only when
  `music.reactive()`). **No tempo ships with them**: the pack's beds have no beat a grid explains (the measured
  share of onsets a grid catches is under half on all three, `tools/music/measured.json`), so a switch is the
  1.5 s crossfade from now, not a bar-aligned one; a track with a tempo (a drop-in of the owner's, or a
  future pack) is still read from `tempo.json` and crossfades on its bar line. **States**: `calm` (normal play, the pre-round), `lift` (the local player's life streak
  `LIFT_STREAK` 3+, from its score row, or it holds the bounty), `final` (`LIVE` only: the last `FINAL_MS` 60 s of a
  timed match, or either side within `FINAL_KILLS` 5 of the score limit (FFA: the leader; Gun Game: the leader's kills,
  `scoreAlpha`, within `FINAL_RUNGS` 2 of the ladder's 9, about two rungs from the knife since a promotion is a kill); once final, final to the match's end); lift goes back to calm `LIFT_HOLD_MS` (4 s) after its reason went.
  A state without its own track plays the one under it (final → lift → calm; calm has none: silence). **Switches** are
  equal-power crossfades: from the playing track's next bar line (its `currentTime`; one closer than `BAR_LEAD_S`
  0.12 s is the next) and one bar long (held to 0.75–4 s) when it has a BPM, an incoming track of the same BPM picking up
  at the same place (stems of one piece), another from its top; `DEFAULT_FADE_S` (1.5 s) from now without a BPM.
  Each track streams through its own `<audio>` element at `MUSIC_FILE_GAIN` 0.22 into a duck gain, then the music
  bus. **The duck** (`DUCKS`, the lowest envelope wins): the local player's shot and any shot within `DUCK_FIRE_M`
  (20 m) to 0.62 (held 0.18 s, back over 0.6 s), its kill and its bounty to 0.45 (0.55 s, 0.9 s), a medal to 0.5
  (0.7 s, 0.9 s). A broken file is silence for its state, never retried. **Dev only** (`?debug=1`): `audio.musictry
  [slot] [url] [bpm]` plays a file as a slot's track (a URL, or with none a "Choose a music file" button opens the
  file picker for a local file) and holds that state; `audio.musicstate [calm|lift|final]` holds a state (none: the
  match decides); `audio.stats` reports `reactive`.
  Drop-in tracks (`client/public/music/<menu|match|victory|defeat|calm|lift|final>.<ext>`, listed by the build in
  `music/manifest.json`, see docs/MUSIC.md) stream through the music bus in place of the synthesised
  menu theme and end-of-match stings. **Six ship** (2026-12-06): `menu` (Title), `calm` (Airy), `lift` (Pulse),
  `final` (Urgent), `victory` (Victory), `defeat` (Transmission), all from the Dark Sci-Fi Audio Pack by SRG774
  (CC0 1.0: `client/public/music/LICENSES.md`, and the game's own licence page lists it). No `match` bed ships:
  the reactive slots play in a match. Each file is an Ogg Vorbis loop (the pack's own note: a slight crossfade
  when looping these tracks), cut to its slot's length, mastered at -14 LUFS (BS.1770) like every other track
  and measured from the encoded file (`tools/music/measured.json`); the build is `tools/music/build.mjs` and
  the fetch `tools/music/fetch.mjs`, which reads the licence off the pack's page before it downloads anything.
  A track does **not** silence the end-of-match sting: the sting is the moment (the hit at the win), the track
  the bed under the results (`wiring.js`, `MATCH_END`). The synthesised catalogue renders in the bank's worker from the first gesture (or a
  page that already had one) in priority order, the menu theme second, except when the page is not on its way to Home
  (CrazyGames' boot, whose launch goes into a match, or a match): then it is last of the first takes (coldstart: its
  2 s of rendering ran through the match load) and Home asks for it when it shows. 3D sources use
  HRTF panners (≤ 12, the rest equal-power), distance low-pass (air absorption), and for gunfire
  beyond 60 m a delayed (distance / 343 s), duller "distant report". Reverb send to one of two
  generated impulse responses: outdoor slap or interior room, chosen by
  `ctx.world?.isCovered(listener)`.
- Listener = `ctx.engine.camera` every frame. The context is created suspended and resumed on
  `FIRST_GESTURE`. It is opened as the page starts (`main.js`, before the app: `core/audioContext.js`, coldstart) and
  taken by `init` (which makes its own without it): `new AudioContext()` waits synchronously on the browser's audio
  service, about 60 ms on the idle HD 4000 laptop but 1.3 s at `init` in a cold boot, every core busy. `VISIBILITY {hidden}` ducks the master.
- **Recorded sounds.** The ids in `client/src/audio/sampleFiles.js` play recorded, processed files
  from `client/public/audio/`: every gun's shot (`shot:<weapon>`: one firearm per weapon, 2–3 takes
  or variants each, the gun's synthesised mechanism and a low thump layered in (the Meridian .300 has
  neither: a bolt-action rifle's bolt is its own sound, `cycle:bolt_manual`), a short tail: the
  engine's reverb is the room). **One take, two cuts**: the .30-calibre family shares one .308
  recording — the Warden-H and the Meridian .300, cut two ways, the Warden's bark (579 Hz) and the
  Meridian's crack over a rolling boom (1728 Hz) — and the test pins the two apart (their centroids
  at least 1.8× apart), so no two guns' reports sound alike; the hit feedback (`hit:marker`, `hit:head`, `hit:kill`: the kill, one
  take of a fully muted triangle struck hard (VSCO 2: CE, CC0; killsound, 2026-11-30, the owner's pick
  from a listening clip), cut as the clip cut it and nothing more (from 3 ms before its onset, 250 ms,
  a 2 ms fade in, an 80 ms raised-cosine fade out; down 40 dB within 250 ms), stereo as recorded, at
  the clip's level: in the engine at the default volumes its peak 4 dB under the local KR-7's (Heavy)
  and its momentary loudness about 13.5 LU under that shot's; encoded at Opus 160 / MP3 256 kbps (its
  energy lies at 4–20 kHz); `hit:confirm`: the glockenspiel tone, the kill's tone until then, now only
  RISE's drop confirm), the knife (`knife:swing`: a recorded whoosh peaking at `KNIFE_SWING_CUT`;
  `knife:miss`: the same air carried on past the cut, darker and quieter; `knife:flesh`: a blade
  into a watermelon, crisp and wet, sharing no recording with the gun hits; `knife:kill`: steel on
  steel, the kill's shing), the sidearms' reloads, one recorded take per step (2 each; real Glock 17
  and revolver handling, casings dropped on a floor), each cut so that its loudest point sits at its
  `accentOf` and so lands on its first-person beat: the P9's `mag_out:pistol` (the catch, the
  magazine sliding out), `mag_in:pistol` (the latch, a synthesised thump of the magazine's mass
  under it), `release:pistol` (the slide's run and slam, a thump under it; also the P9's equip
  sound), the Judge's `cyl:open`, `cyl:eject` (the ejector rod, then the brass falling),
  `cyl:load` and `cyl:close` (a thump under the latch), the stingers (`sting:match_start`, `sting:victory`, `sting:defeat`, `ui:levelup`)
  and the interface clicks (`ui:hover`, `click`, `back`, `confirm`, `error`, `toggle`, `tick`), and
  **the world** (rec-world, `tools/sfx/world.mjs`, recorded only): the distant reports by weapon class
  (real shots heard from far off: an AR-15 at 50 yards (the KR-7, slowed the Bulwark, and a different
  round of that same recording, cut darker and longer, for the Meridian .300), an M110 on a
  range, a 9 mm at 15 m (the Vesper and P9, and slowed the Judge), a pheasant shoot's shotguns, a boar
  hunt's rifle), the impacts by material (a snap, a knock or a strike
  and what the material does after it: grit, splinters, a ring, a shatter, dust), the ricochet (a .22's,
  recorded 30 m from the gun), the near miss (`crack`: whip cracks, a whip's crack being the same sonic
  boom a passing round makes; `whizz`: a .22 bullet's whine off a ricochet over a slingshot washer's rush
  past the microphone), the casings and the frag's bounces by surface, the explosions (Tannerite in a
  forest, dynamite across a valley, firecrackers in concrete streets, a road flare's hiss), the body
  (`heartbeat`, `hit:taken`, `breath`, `gasp`, `land_thud`; `tinnitus`: a large tuning fork's one partial
  at 3.8 kHz), the beds (32 s loops from long field recordings, stereo), the emitters (mono loops) and the
  far one-shots; on soft ground a casing is silent (`CUT_IDS`).
  `tools/sfx/build.mjs` makes them from CC0 recordings (`tools/sfx/sources.mjs`; each licence read on
  its source page, listed in `client/public/audio/LICENSES.md`), normalised to the momentary loudness
  of the synthesised sound each replaces (so `WEAPON_LEVEL` alone keeps the balance between guns),
  built to peak at -1 dBFS or lower (the lossy copies overshoot a little: decoded, every Opus and MP3
  file stays under -0.3 dBFS), a fade on every cut and 3 ms of silence before it (the codecs smear a
  transient a little ahead of itself), encoded as Opus in WebM with an MP3 copy; the table holds
  each id's files, a version stamp of their bytes (`?v=`), their size, and the first variant's length
  to -40 dB (`ms`), centroid (`hz`) and the loudness a 200 Hz high-pass takes from it (`hp200`, at
  most 6 dB: nothing that matters lives only where laptop speakers stop). `samples.js` fetches WebM where the browser plays it
  (`canPlayType`), else the MP3, decodes with `decodeAudioData` (off the main thread), cuts a
  decoder's leading silence (over 10 ms: MP3 priming; the build's own 3 ms stays, and so does a file's own silent lead, the table's `leads`: a reload sound whose first stroke comes after silence, so that its hit stays on its beat) and installs the files as that id's variants in
  the bank (`bank.install`). Everything starts loading at the first gesture, or after `MENU_IDLE_MS`
  (3 s) on the menu without one (only fetched and decoded: nothing plays), in `sampleOrder`: the
  loadout's two guns, then everything but the guns and the world's ids, then the other guns, then the
  world's sounds of a fight (`AFTER_GUNS`, `client/src/audio/recordedOnly.js`); the sounds of a place
  (`PER_MAP`: its beds, the room tone, its emitters and far one-shots) load only for the map that is
  loaded (`scene.wantedIds()`, at `WORLD_LOADED` once loading has begun), after the rest;
  `LOAD_CONCURRENCY` (3) ids at a time, each id's files together, each request (fetch, body, decode) abandoned and aborted after
  `REQUEST_TIMEOUT_MS` (8 s). A match load (`APP_STATE` `loading`, again at `onMatchStart`) moves the
  guns, the loadout's first, ahead of whatever still waits (`load(ids, {urgent})`); nothing is fetched
  twice. While an id's files are on their way (`deferred`) its recipe still renders its first variant
  in the background (the siblings wait), so a gun is never silent: a light id renders on demand, and
  `pickVariant` repeats the one ready variant rather than pick one that is not. A file that neither
  format can give in time hands the id back to its recipe (`bank.release`: the siblings render too).
  **Recorded only** (`RECORDED_ONLY`, recordedOnly.js: the world, impacts, distant fire, explosions, the
  body and the ambience, and the weapon handling and movement foley below): where the files can be fetched these recipes are never rendered (the bank's
  `silent` ids: not on demand, not in the background, not after a release), so such an id is silent
  until its file is decoded and stays silent when the file cannot be had; an id with no recording good
  enough (`CUT_IDS`, each with its reason) is silent for good. None of their synthesised sounds is heard
  in a match. A recorded loop (a bed, the room tone, an emitter) names its loop points in the table
  (`loop`, seconds): its file holds a margin of the loop's own sound either side, so the codecs' padding
  never reaches the seam; `loops.js` loops between them and starts each visit somewhere inside. Without a document (Node) everything stays synthesised. The debug command
  `audio.voices` names the sound on each sounding strip (`id`); `audio.trace on` starts a list of every
  voice started (id, buffer, the page time it is heard, gain, rate, bus) and `audio.trace off` hands it back
  (a preview clip's sound track: tools/progression-check.mjs --preview). The files are public
  assets: nothing in index.html names or preloads them (tests/audio-samples: at most 512 KB in one
  format, 1.2 MB in both; the world block its own, tests/audio-world: at most 1.8 MB of Opus, a map's
  place at most 700 KB; the foley its own, tests/audio-foley: at most 560 KB of Opus, 1.2 MB in both).
- **Recorded-only foley** (rec-foley, 2026-11-30: `tools/sfx/foley.mjs`, tests/audio-foley). The 58
  weapon handling and movement ids (`dry:*`, `mag_out:*` / `mag_in:*` of the rifle, SMG and bolt gun,
  `charge:*`, `cycle:pump` (the pump shotgun's action), `cycle:bolt_manual` (the semi-automatic
  12 gauge's bolt carrier), `shell_insert`, `belt:*`, `holster`, `draw:*`, `ads:*`,
  `release:rifle`, `bolt:open` / `bolt:close`, `pin_pull`, `throw`, `knife:world` / `draw` / `stab` /
  `metal` / `wood` / `concrete`, `step:*`, `land:*`, `jump`, `vault`, `slide`, `gear`, `body_fall`,
  `respawn`) play CC0 recordings (real firearms handled: an AR-15, a Glock 17, a Remington 870, a
  Mauser 98k; boots on each surface, kit, holsters, a blade on steel, wood and cinderblock) and
  nothing else: no synthesised layer (cuts, fades, filters, tape-speed changes and splices of one take
  only). Where no CC0 recording of the real part was found a close one stands in (`foley.mjs` names
  each): the SMG's and the machine gun's charging handles are the AR-15's at other tape speeds, the
  SMG's magazines a Glock 17's, the bolt gun's magazine the AR-15's slowed, the machine gun's feed
  cover, box and belt a steel ammunition box and rounds in a magazine. They are recorded
  only, through the one gate (recordedOnly.js `recordedOnlyIds`: the world's block, the foley's
  `FOLEY_IDS`, both cut lists, and any table row marked `synth: false`, as the foley's are): the bank's
  `silent` ids never render nor play their recipes, so each is silent until its files are installed
  and silent for good if they fail (the recipe stays for Node and the viewer). They load with the interface (`FOREGROUND_LATER`), always at low fetch priority, and while a
  match loads (`APP_STATE` `loading`) none of them starts a request (`samples.pause`) but the match's
  own: `matchFoleyIds` (the footsteps and landings of every footstep class its map's solids are made
  of, the spawn, jump, vault, slide and kit, the knife's draw, the loadout's draws, dry fire, manual
  cycle and reload steps), asked for as urgent when its world is loaded and again at `onMatchStart`,
  behind the loadout's guns and ahead of the others, so that the first step of a match is a recording. Each is levelled to the synthesised sound it replaces
  (`FOLEY_REFERENCE_LUFS`); the footsteps and landings to today's loudness exactly (each surface's mean
  over its synthesised variants: an enemy's steps at 5, 15 and 30 m within 1.5 LU of today's through
  the distance and air chain, measured by the build, `chain`; behind a wall, `chainBlocked`, never
  quieter and up to 4.5 LU louder, as a recorded step's weight is under the wall's 1.7 kHz low-pass where
  a synthesised one's click was over it), both copies of a step decoding to -2.5 dBFS at most (`STEP_PEAK_DB`:
  the step's ceiling and its `decodedMax`, a copy that overshoots built again 1 dB harder) so that an
  enemy sprinting 5 m away or further never out-peaks the quietest shot from there (nominally: each
  play's level jitter, a step's 14% and a shot's 7%, can put a step 1.1 dB over it at 5 m), which takes up to
  7 dB of limiting (`STEP_MAX_LIMIT`, with more passes to settle; a landing up to 10, `LAND_MAX_LIMIT`;
  within 3 m a sprinting step can out-peak a pistol, as today's synthesised one did), and the player's
  own steps at half that (wiring.js); a file whose lossy copy would decode over -0.3 dBFS is made again
  a little quieter (the build decodes both); any other sharp click is levelled under
  its target rather than limited by more than 1.5 dB (`maxLimit`). Each reload sound's loudest point
  is its `accentOf` (3 ms of padding before it), so it lands on its first-person beat; the pump's back
  stroke stops at 0.3 and its slam lands at 0.7 of `cycleTime` from `LOCAL_CYCLE`, the manual bolt is
  back at 0.27, home at 0.53 and locked at 0.63 (the view's own curves). Opus 48 kbps and MP3 64 kbps,
  mono. A surface's footsteps are six steps of one walk (consecutive where the walk allows), and each player's steps alternate
  the even and the odd takes (`bank.foot`: the two feet), never the take played last.
- **Recorded or silent** (`RECORDED_OR_SILENT` in `audio/index.js`; the owner, 2026-11-30: silence beats synth): `ui:xp`, `ui:unlock` and
  `ui:complete` play their recording or nothing, and their recipes never play: `playUi` stays silent for them until a
  recorded file is in `SAMPLE_FILES` and installed (`sampled`; a one-line manifest change), and if its files cannot be had.
  tests/audio-graph fails if a UI id with no recorded file is left out of the set. (Their recordings came with the rest of
  the stings on 2026-12-06: see below.)
- **The stings that had no recording** (2026-12-06; `tools/sfx/stingRecipes.mjs`, the family's DNA in `tools/sfx/dna.mjs`).
  Fifteen ids the game has always asked for and the player never heard: `sting:medal`, `sting:medal_big`, `sting:score`,
  `sting:sweep`, `sting:sweep_enemy`, `sting:announce`, `sting:announce_good`, `sting:announce_bad`, `sting:death`,
  `sting:countdown`, `sting:countdown_final`, `sting:draw`, `ui:xp`, `ui:unlock`, `ui:complete`. Each is a **recording**
  (the struck anvil, the glockenspiel in D, the cinematic hits, the struck pot, the Kenney impacts), cut and levelled to
  the synthesised sound it replaces (`STING_REFERENCE_LUFS`: what the synth measured on 2026-12-05), so it sits in the mix
  where that one did; a note is a recording played at another rate, a room is a filter, an envelope is a fade: none of them
  is generated. They load with the interface and the hits (the front batch), so the countdown is there when the match goes
  live. `tests/audio-stings` pins the files, the loudness, the credits and the load order; `tools/sfx/fetch.mjs --set sting`
  fetches their recordings from their pages (each page's licence read there: a page naming any licence but CC0 1.0 stops
  the fetch).
- Everything else is synthesised, and so is every recorded id's fallback but a recorded-only one's. Each weapon `soundClass`
  is a distinct layered recipe (crack, body, thump, mechanism, tail) with per-shot variation.

| On | Plays |
|---|---|
| `LOCAL_FIRE` / `REMOTE_FIRE` | the weapon's shot (local: non-positional, full; remote: 3D at the shot origin), **scheduled `ShotEvent.delay` seconds ahead** (`play(id, { delay })`) so bursts keep the exact `fireInterval` cadence instead of the tick / snapshot grid (7.5); under the Heavy gun feel (the only one, polish 5) the local shot of KR-7, Vesper, P9, Judge and Warden goes through a body boost, at its trim, with a sub thump beside it on its strip (`HEAVY_LOW`, 7.6 Gun feel; never another player's shot) + up to 3 impact sounds per shot at `pellets[].impacts` by impact class |
| 0.45–0.7 s after `LOCAL_FIRE` (`ejectOn: 'fire'`), `LOCAL_CYCLE` (`ejectOn: 'cycle'`), or a `REMOTE_FIRE` within 15 m | for weapons with `def.shell !== 'none'`: a casing tink for the shell type on the footstep class of the ground under the shooter (`ctx.world.groundAt`; soft surfaces: a dull thud or nothing), positional at the shooter's feet, at most 4 per second |
| `NEAR_MISS` | supersonic crack / whizz at the closest point |
| `LOCAL_RELOAD`, `REMOTE_RELOAD` | reload foley per gun (by id, else `def.reloadStyle`), each sound started so its hit lands on the first-person reload beat it belongs to: local follows the `stage` events (`start`, each `insert`, `end`: what has not started by then, queued or already scheduled, never plays, a seat that sounds rings on); remote schedules the whole timeline from the weapon def at the given position |
| `LOCAL_SWITCH`, `LOCAL_ADS`, `LOCAL_CYCLE`, `LOCAL_DRY_FIRE`, `LOCAL_MELEE`, `LOCAL_EQUIP` | holster / draw (`knife:draw` when `toId` is `'knife'`), ADS rattle, bolt or pump, dry click, knife swing, pin pull and throw whoosh. The knife swing is on `LOCAL_MELEE` `'start'`: `knife:swing` for the quick melee at once, and for the slash held through its cock-back (`strikeDelay − KNIFE_SWING_CUT`, 0.06 s; cancelled as the stab's is) so that its cut is on the strike; for the stab its own heavier `knife:stab`, held through the wind-up (`strikeDelay − KNIFE_STAB_THRUST`, mix.js) so that its thrust peaks on the strike, and cancelled by `LOCAL_DIED` and by a `LOCAL_SWITCH` `'holster'`. The predicted `'strike'` plays what its guess met at once, with the hit-stop and the kick: `knife:flesh` for `PLAYER` (at `KNIFE_FLESH_GAIN` 2.5 over its category's 0.28, on its own bus, foley, so the Effects volume governs it; measured as its file's loudness plus its playback gain, before the bus dynamics, it had sat 10 dB under the hit marker as a world-bus mech sound, -32 against -22 LUFS momentary, now -24), the sound of its `surface` for `WORLD` (as `MELEE` below), nothing yet for `NONE` (the miss's tail waits for the answer). The guess is remembered (scalars) until its answer, and forgotten at the next `'start'` |
| `MELEE` | what the blade met, by `hit`: `knife:flesh` for a body, `knife:miss` (an airy tail) for nothing, and for the world the sound of its `surface` (`knifeImpact`, mix.js, by the surface's impact class): `knife:metal` for metal (glass: smaller and higher), `knife:concrete` for stone and plaster, `knife:wood` for wood (dirt, sand, rubber and soft: deader and quieter), `knife:world` for a surface id the client does not know. **The local player's** (`local`), non-positional, is the answer to the strike's guess (same `kind`, not answered yet, no later swing begun): one that agrees (same `hit`, and for `WORLD` the same `surface`) adds no hit; one that differs plays what the blade really met, as a correction; a miss plays the tail (after a guessed hit too: that hit cannot be taken back), from the swing's cut (`KNIFE_SWING_CUT`, mix.js, the slash's strike, or the stab's strike) measured from the swing's `'start'`: on time when the answer comes at once, at once when it is later. An answer whose swing is over (answered already, or a later swing has begun, so that its own `'strike'` has not come yet: slash N of a held chain answered after slash N + 1 began) plays no hit and no tail. A `kill` always adds `knife:kill` (the blade drawn back out: a steel shing), `KNIFE_KILL_DELAY` (60 ms) later, at `KNIFE_KILL_GAIN` 4 on its own bus (it had sat 16 dB under the kill confirm, -34 against -19 LUFS momentary; now -22). Offline and on a LAN, where the answer comes on the strike's own tick, every outcome is heard once. **Another player's**: its swing by `kind` (`knife:stab` or `knife:swing`) at the position, sounding from the strike, then the hit 0.06 s later, or the miss `KNIFE_SWING_CUT` later (for a stab, either `KNIFE_STAB_THRUST` later, on its thrust) |
| `THROW` (remote) | throw whoosh at the position |
| `PROJECTILE_BOUNCE`, `EXPLOSION` | grenade clink by surface; frag blast with debris tail (delayed by distance), flashbang crack, smoke hiss |
| `FLASHED` | tinnitus tone + `setMuffle(intensity, duration)` |
| `FOOTSTEP`, `JUMP`, `LAND`, `SLIDE` | per surface footstep class and kind; the local player's at 50% volume, non-positional. A local `LAND` faster than 4 m/s also plays `land_thud` (the body), flat, at `min(1, 0.4 + (speed − 4) / 8)`; a remote one never does |
| `HIT_DEALT`, `LOCAL_DAMAGED`, `KILL`, `LOCAL_DIED`, `LOCAL_SPAWNED` | three sounds that share no layer: a body hit plays `hit:marker` (a dry low-mid thwack), a headshot `hit:head` (a bright metal ring), a kill (`fatal`, or a `KILL` by the local player with no hit event in the last 0.3 s) one sound, `hit:kill` (the muted triangle; killsound, 2026-11-30: no glockenspiel tone over it, no body thud under it), raised `KILL_STEPS` (0, 1, 2, 3, 4 semitones: gentle, 4 in all, so the top step is still the same recorded triangle) for kills 1–5 of the local player's life and held at the top after that, however far apart the kills are (the life's count is the `KILL` event's `streak`, which the fatal hit just before it counts on by one: a kill scored after the player's own death has `streak` 0), from the bottom again only after a `LOCAL_DIED` or in a new match; a headshot kill plays `hit:head`, then the kill `HEAD_KILL_DELAY` (30 ms) later; never `hit:marker` on a kill. Hit-taken thud, death and respawn cues |
| `PLAYER_DOWNED`, `PLAYER_ROSE` (RISE, 6.4: `audio/rise.js`, a chunk `MATCH_INCOMING` of the first Rise match loads) | a drop: the knee meeting the ground (`body_fall`), flat for the local player with the world muffled, at the feet for another; **the drop confirm** (polish 3): a drop the local player made standing (`byRelation` `self`, not `local`, not `fromKnees`: a drop made from the knees belongs to the rise) plays the glockenspiel tone `hit:confirm` (the kill's tone until killsound) a fourth lower (`DROP_CONFIRM_RATE` 2^(−5/12)) at `DROP_CONFIRM_GAIN` 0.7, `DROP_CONFIRM_DELAY` (25 ms) after the hit's own sound (a drop's `hit` is not `fatal`: `hit:marker` or `hit:head`). The local rise: the rise stinger over the world held under `RISE_DUCK` 0.62 (`vitals.setMuffle`), open again by the end of the rise's beat (`RISE_BEAT_MS`, firstmin-2) |
| `REPLAY_STATE`, `REPLAY_EVENT` (the killcam, 7.5: `audio/killcam.js`, a chunk `MATCH_INCOMING` of the first online match loads) | the death's muffle opens while its replay plays (`setMuffle(0, 0.12)`) and closes to `KILLCAM_MUFFLE` 0.6 after it (Play of the Match's end opens it, `setMuffle(0, 0.3)`: the Debrief follows; it has no sound of its own); the subject's own shots close and dry from its ear (`shotLocal`, its bolt or pump), its hits ticking (`hit:marker`, `hit:head` at `KILLCAM_MARKER_GAIN` 0.8; the killing one the kill's own sound `hit:kill` at its first step, never through the player's kill streak); everyone else's shots, reloads, throws and blasts where they are drawn (the listener is the replay's camera). No live sound plays under it (7.5) |
| `MEDAL`, `SCORE_POPUP`, `SWEEP`, `ANNOUNCE`, `COUNTDOWN` | stings and beeps |
| `RESUPPLY` | the local player took an ammo box (6.4a): the kit's own `gear` foley, flat, at gain 1.6 |
| `APP_STATE` `live` | `sting:match_start`, once per match, when the player enters play: the preround running out in front of them, or a match already live when its load finished (Quick Play into a running match, or a load that outlasted the preround, whose `PHASE_CHANGED` the loading screen never sees); armed again by any state but `preround` and `live` |
| `MATCH_RESULT` | `sting:victory` / `sting:defeat` / `sting:draw` by `outcome`, started on the audio clock `OUTCOME_STING_DELAY` (60 ms) ahead, never through the cue queue (which drops a cue the frame loop reaches late, as it may while the results screen builds): the hit at the win, with the outcome's music swelling in under it (the end-of-match moment, 7.5). `MATCH_END` clears the cues and brings the Debrief; the sting is not played again |
| `UI_SOUND` | `playUi(id)` |
| `APP_STATE` | low tense drone in `menu` / `lobby`, faded out in a match |
| `WORLD_LOADED` / `WORLD_UNLOADED` | ambience bed for `mapDef.lighting.ambience` + looping 3D emitters at props with `PropDef.emitter` (`generator`, `ac`, `fire`) |
| every frame | heartbeat + master muffling below 35 hp from `LocalView.health`; breathing below `BREATH_FROM` (35%) stamina from `getLocalState()` (`stamina`, `winded`; a full pool when nobody is alive), louder and quicker as the pool empties (`breathing()`, mix.js), and one `gasp` when `winded` turns true; **crouch and lean foley** (polish 3): the local player's `crouched` turning on or off, or its lean leaving or reaching the centre (`getLocalState().lean`: its side, −1 / 0 / 1, changing), plays `gear` flat at `STANCE_FOLEY_GAIN` 0.3 (rate 0.9 for the crouch, 1.1 for the lean), at most one every `STANCE_FOLEY_GAP` (0.25 s); never while sliding (the slide has its own), on the knees (RISE: the kneel is the sim's) or dead, and never for a spawn's or a death's stance change |
| `SETTINGS_CHANGED` | volumes, mute |

Budgets: ≤ 32 voices (`pickVoice`: a free strip, else the lowest priority sounding that is not above the newcomer's and of those the quietest, so footsteps, shots near and far (the distant report outranks impacts and casings, `CATEGORY` priority 4 against 3 and 1), hit feedback, reloads and grenades take a casing's or an impact's strip first and a newcomer of the same priority only takes a quieter one), `init` ≤ 200 ms, `update` ≤ 0.2 ms. Reads:
`ctx.engine.camera`, `ctx.game.getLocalView()`, `ctx.game.getLocalState()`, `ctx.game.getRemotePlayer(id)`,
`ctx.world`, `ctx.mapDef`, `ctx.settings`.

### 9.12 uishell — `ctx.shell`

```js
openPanel(name: 'loadout' | 'settings' | 'controls' | 'pause' | 'join' | 'profile' | 'signin' | 'challenges' | 'room' | null)
getPanel() -> string | null
isBlocking() -> boolean            // a panel that needs the cursor is open
toast(text, kind = 'info', ms = 4000)
claimCallsign() -> string          // callsign.js: the name a room request goes under (Home's chip), saved; 9.14 uses it
```

Root screens (exactly one, chosen by `APP_STATE`), mounted in `#layer-shell`:

| Screen | App state | Content and actions |
|---|---|---|
| `menu` | `menu` | Home, v4 "clean" (2026-11-21; `screenMenu.js`, `menu.css`, the identity primitives of `brand.css`): **eight things** over the drone flyover, each a real button, nothing else — no kicker, no sentence under PLAY, no "Next…", no challenge list, no key hints, no ping, no version, no callsign field; XP is said once, in the next unlock pull under the chip (progression, 2026-11-29, below). A full-bleed backdrop (`.sh-menu__backdrop`: the still `art/menu.webp`, drifting, and over it the menu's flyover, below) under a light veil, a little darker along the top and in the lower left. **Top left** the logo (`.sh-logo`, `role="img"` named `GAME_NAME`): the logo-mark and wordmark slots (`brand/logo-mark.svg`, `brand/wordmark.svg`, `<img>`s of the files in `client/public/brand/`). **Top right** the **profile chip** (`data-id="profile"`, a tile): the avatar (the profile glyph on the equipped player card, a guest's as an account's, since guests equip cards; an account without one wears the basic card; a guest who wears none, or no profile yet, the glyph alone; firstrun-2: **never a letter**, an "O" read as a zero and a letter beside a glyph made named players look like guests: Home's chip, Profile's card and the lobby roster draw one mark, `avatarMark` in `phosphor.js`), the callsign (the saved `callsign`, else the profile's name, else the one name generated for this visit, `visitCallsign()` in `callsign.js`, shown but saved only when it is used: PLAY or a room request; a `PROFILE` with a name fills an empty `callsign`, never a generated one), and the **level emblem** (`.sh-emblem`: "LV 2", firstrun-2: the quieter LV and the level in a notched box that widens round them, since a bare figure said nothing; hidden without a profile); a press opens `profile`. **Under the chip, the next unlock** (`.sh-home__pull`, progression 2026-11-29: the "one more match" pull, `unlockPull(profile.xp)`): one quiet right-aligned line in label caps, "1,240 XP TO CRIMSON CAMO" (the XP to the next level that unlocks something, and that unlock named as `nextUnlock` names it: a slot as "Loadout slot 2"), over a 1 px bar of its own (brass, from the last level that unlocked something to that one); taking no pointer; hidden without a profile and once every unlock is the player's; the 40 Hz line below it when both are up (`.has-pull`). Beside it a **gear** (`data-id="settings"`, aria-label "Settings") opens `settings` (Controls and About live there). **Lower left, PLAY** (`data-id="play"`, `.sh-fill`): the screen's one filled button (the warm accent, the motif's notch), "PLAY" at the title size with one line inside it, `PLAY_LINE` "Quick match", and in its card's top corner **its mode's tag** (`.sh-home__mode`, a button of its own, `data-id="modes"`: the mode's own glyph and its name in the card's ink inside a thin frame, with the caret that says it opens something; it cannot live inside PLAY, a button in a button, so it is PLAY's wrapper's sibling; while a match is found it is disabled and gives the corner to the ✕ by `visibility`): **PLAY plays the chosen mode** (2026-12-06; RISE first: RISE, CONTRACT 6.4, is the game's main mode, so a browser that has chosen none plays Rise; a newcomer's guided first match is Rise). A press on the tag opens the **mode picker**. **The mode picker** (`panelModes.js`, the panel `modes`: a chunk of its own, `LAZY_PANELS.modes`, its sheet `modes.css` in the first load): a dialog (560 px) with the kicker "Game mode" and the title "Choose your mode". It holds **every mode the game has** (2026-12-06), one big card each (`.sh-tile.sh-mode__card`, `role="radio"`, `aria-checked`): RISE (the game's own mark), TEAM DEATHMATCH, FREE FOR ALL, GUN GAME and KILL CONFIRMED, so none of them is hidden behind a room. A card shows the mode's name, its rule (`rulesLine`: the score limit and the clock, 4.2) and one line of it (`modeBrief`). The chosen one is lit (`is-sel`); the choice is remembered (`unkneel.homeMode`, `homeMode.js`) and PLAY's card's tag behind follows it at once. **A press on a card chooses** (it does not play): a mistyped mode is one press from being undone. The foot's **PLAY** (`data-id="play-mode"`) plays the chosen mode: it closes the panel and emits `UI_QUICK_PLAY` with `mode: '<id>'` (4.2 `quickPlay.mode`), and Home shows FINDING MATCH as PLAY does. Up and Down walk the cards (the radio pattern: the focus moves and the choice follows it), Esc closes. Without a server the foot's PLAY is disabled: there is no match to find. **PLAY goes straight into a match** (`UI_QUICK_PLAY`, 4.2), never through a lobby: while it is answered PLAY itself reads **FINDING MATCH · 0:07** on one line (2026-11-23, the owner: "the count down overlapping with other elements"): the label and the time it has taken (m:ss, tabular) at the item size, never wrapped, in PLAY's title row, which keeps the title's line (48 u) whatever it holds, so nothing in the card moves; PLAY's line under it names the match being found, "<mode> · Quick match" (`RISE_PLAY_LINE` "Rise · Quick match" is the Rise one; the tag has given its corner to the ✕) (the block breathes, opacity only; disabled), and the screen carries `data-finding`; a **✕** (`data-id="cancel"`, aria-label "Cancel", a button of its own at the card's right, centred on that line, never inside PLAY, hidden otherwise; 44 px on a phone) takes the focus; the ✕, Esc or a pad's B emit `UI_CANCEL_QUICK_PLAY` and bring PLAY back, each with the `back` sound (polish 3: Esc and B too, as the ✕), and so does a refusal (`NET_ERROR`) by itself, the focus back on the button that started the search (PLAY; the picker's PLAY is gone by then, so PLAY takes the focus back); nothing on Home overlaps at any size, idle or finding (`tools/finding-check.mjs` measures eight window sizes, phones and a tablet among them); the match's loading screen takes over when its `matchStart` comes, and a search that took at least `FOUND_MS` (1000 ms) says so with the UI `complete` as Home gives way to it (polish 3; a quicker one is silent). PLAY and the ✕ take a fresh press only (a held Enter or Space, its auto-repeat, is swallowed). **Under PLAY a 2 x 2 grid of tiles** (`.sh-tile`: translucent dark, a 1 px hairline, the motif's notch with its diagonal, an icon from `phosphor.js` and a label; the accent frame draws on along the left edge when selected): **LOADOUT** (`data-id="loadout"`: the primary in use as the engine's render, `art/arsenal/<id>.webp`, and its name, from `getLoadout()`, else the setting, else the default; opens `loadout`), **CHALLENGES** (`data-id="challenges"`: **today's three** (progression, 2026-11-29, `dailyTile`): a short bar each at the top right (its progress; brass when done) and, right under them (the label keeps the tile's foot), "2 LEFT · 9H 12M" or "ALL DONE · 9H 12M", the time to the 00:00 UTC reset, kept current once a second (on its side, 560 px tall or less, the tile is short: the words alone, in the bars' place); past 00:00 UTC, until the new day's profile comes (`dayTurn`), the tile shows neither (never "now"), and the Challenges panel leaves out a group whose period has ended; its aria-label "Challenges: 2 of 3 left today, new ones in 9h 12m"; neither without a profile; opens `challenges`), **PRIVATE ROOM** (`data-id="private"`: opens `room`; disabled while a match is being found) and **TRAINING** (`data-id="training"`: the firing range, in the page: `UI_TRAINING`, 7.1; disabled while a match is being found and while Training opens). **"Update available · Refresh"** (`.sh-update`, a quiet underlined button under the status line, `updateLine.js`) only when the server's `welcome.client` names another client bundle than the entry script this tab loaded (`updateAvailable`; never in vite dev, never offline) and this page's own `index.html`, fetched afresh, names another entry too (4.5); Home reads it on show and about once a second, so a reconnect's welcome brings it while Home shows; and the page asks what a refresh would load once a minute (`POLL_MS` 60 s, `updateLine.js` `pollClientUpdate`), so a tab left open across a ship learns of it without the socket having to reconnect (the owner, 2026-12-29: "i see no diff" - the tab was running the client of the morning); a press reloads the page. **A status line** (`.sh-home__status`, above PLAY) **only when something is wrong** (`homeStatus`): "Connecting to the server…" once a connection has taken `HOME_STATUS_GRACE_MS` (1500 ms), "Reconnecting…", "Server unreachable. Trying again…", "Network unavailable. Reload the page to try again.", and while Training opens (the session offline with Home up: between TRAINING and its loading screen, or a deep link's boot) "Opening Training…", and after `TRAINING_OPEN_MS` (15 s) of it, timed from the press (the session going offline: never from Home's show, so a player who sat on Home a while sees "Opening"), `TRAINING_FAILED` "Training did not open. Try again."; meanwhile PLAY's ✕ (`data-id="cancel"`) and Esc / pad B step back out of it (`UI_LEAVE_ROOM`, 7.1) (firstrun-1: it said "Offline. Rooms need a server." to a player who had just pressed Training; review: never a line stuck on "Opening"); PLAY waits (disabled, greyed) while the server is not open or a room request from Home's dialogs is out (2500 ms). **Keys and a pad**: the screen opens on PLAY (on the first tile while PLAY waits, and the focus goes back to PLAY when the server answers unless the player moved it); the screen walks itself with the arrows in the capture phase, as drawn: Right from PLAY to the mode tag, Left back to PLAY, Down to the grid, the arrows across the grid, Up from its first row to PLAY, Up from PLAY to the chip, Right from the chip to the gear, Down from the corner back to PLAY; a disabled control is stepped over and an edge holds; Enter and pad A press, Esc and pad B cancel a search (nothing else). The pointer moves the focus with it (one selection). Tab follows the document: PLAY, the ✕, the mode tag, the grid, the chip, the gear. With `params.room` set it opens the `join` prompt for that code. **On its side** (landscape under 560 px of height, or a coarse pointer) PLAY stands bottom right by the right thumb and the grid bottom left; **upright on a phone** (under 700 px wide) the mark alone top left, the chip and the gear top right, PLAY and the grid at the foot, full width. The blocks enter from the left (12 u). **The first session** (`ui/onboarding.js`, 2026-11-22): the first time Home shows to a browser that has never loaded a match (`matchCount()` 0, kept as `unkneel.playPulsed`), PLAY glows once (`.sh-home__pulse`: a copy of the block's shape behind it grows and fades, opacity and transform, one run, none for reduced motion); after a genuinely rough guided first match (`roughMatch`, the Debrief's own rule, so the two always agree: set by that Debrief, whose line was `NEXT_LINE`; after none the Debrief's own line named Training, and the hint is spent there: `shown`), the next Home shows one quiet line under the grid, `TRAINING_LINE` "Rough start? Training lets you try every gun, no pressure." (a `<p>`, never a modal or a button), once (`unkneel.trainingHint` `due` → `shown`). **A 40 Hz screen** (`model.refreshCap`: a steady 25 ms frame clock, 90 frames sampled 6 s after Home first shows, while Home is still up in a visible tab): one line of Home's own in plain words under the profile chip (`.sh-home__screen`, `REFRESH_HINT` "Your screen is in a power-saving mode that makes the game less smooth. Set it to 60 Hz in your display settings.", "60 Hz" kept on one line), on a dark backing, taking no pointer, for 15 s, **once ever** (`bl.refreshHintShown`: a stamp from the old weekly hint counts as shown); never a toast (firstrun-1: the toast stood over the Training tile, in technical words, every week). |
| `lobby` | `lobby` | v3 "gentle" (approved 2026-11-20; `screenLobby.js`, `lobbyRoster.js` and their sheets), in the Pause's language: no plates, no tiles, no white slab, no glass. Behind, the chosen map's key art (drifting, `createKeyArt`) and that map's flyover (below), under a veil dark behind the column and behind the teams and light between them. **The column** (left, centred, one `data-nav="v"` walk, `.sh-lobby__col`): the room's kind ("Private room" / "Public room") · who hosts ("You are the host", else "Host: NAME"), the map's name at the title size, the rules in a line (`matchChips` joined: "Team Deathmatch · First to 50 kills · 10 min", Rise and Free-For-All likewise in kills, polish 3; Gun Game says "First kill with the knife", Kill Confirmed "First to N confirms") and under it "N bots · skill · Private" ("No bots · Private"), the mode in a sentence (`modeBrief`, always shown, at every height), then between two hairlines "Room code K7M2Q" and COPY INVITE LINK (portal share URL, or `inviteUrl(origin, code, portal)` when the SDK link is unavailable; the fallback retains `?portal=<name>&room=<code>`; on CrazyGames there is no fallback, a toast names the room code instead, 9.14. `origin` is `location.origin` unless the page was opened at a loopback address, then the first `/lan.json` link; the toast says who the link reaches: anyone, the local network, or this machine only; the button says "Link copied" for a moment). Then the menu, real buttons with the tick on `:focus` (the pointer moves the focus, unless a text field has it): the room's action on top (each takes a fresh press only: a repeated Enter or Space, a key held through the round trip from Home, is swallowed; a pad's A clicks on its press edge), **START MATCH** for the host (`UI_START_MATCH`), **READY UP** / **READY** "You are ready" for everyone else (a toggle, `UI_SET_READY`); under it the room's readiness: the host's `readySummary` over the players who are back in the room ("N of M players ready", "Everyone is ready" when all are, "Ready when you are" alone), followed by " · N on results" while players are still on the summary of the last match (`onSummary`), a non-host's "Waiting for NAME to start" / "Ready, waiting for NAME", then a tick a seat (`maxPlayers`: ready players and the host bright, the not-ready dimmer, bots dim, the rest open) and "N players and M bots · K of 12"; MATCH SETUP (the host's), LOADOUT (the kit and its tactical and camo on its right; a press opens `loadout`), a hairline, and quieter SETTINGS, CONTROLS and LEAVE ROOM (it warms to the foe colour when selected and asks once, in the line, v4: "Leave the room?" LEAVE (`UI_LEAVE_ROOM`) / STAY, STAY focused, Esc or pad B is STAY). The room opens on its action (focused at show, unless a panel is still open over the room, and the view's `data-nav-first`, moved with it: START or READY, else LOADOUT; never LEAVE ROOM), and when a host change or a match hides the focused line the action takes the focus. **Match setup** (the host's) opens in place of the menu: Map (`getSelectableMaps()`, plus the room's own map if it is not one), Mode (every `MODE_IDS` entry), Score limit (`SCORE_LIMITS[mode]`; no row in Gun Game, whose limit does not end the match), Time limit, Bots 0–11, Bot skill and Visibility, a row each (Visibility is disabled, its tooltip saying "Visibility can change once everyone is back from the results.", while anyone is still on the results; `.sh-set`, a button: the label and its value; the focused row shows ‹ ›, every row does while touch drives): Left / Right step it and stop at the ends, Enter, a click or pad A step it on (from the last value round to the first), a press on ‹ or › steps that way; each step is one `UI_UPDATE_ROOM_SETTINGS`, shown at once and held until the server echoes it (a `NET_ERROR` shows the server's truth again). DONE, Esc or pad B close it and give the focus back to MATCH SETUP; it closes by itself when the player stops hosting or the room starts its match. While the room plays a match this client is not in yet (`getRoom().phase === 'match'` and `getMatch() === null`: only the moment between a `roomState` and its `matchStart`, since a player back in the room is always in its match), START, READY, the readiness and MATCH SETUP give way to "Match in progress" and "Your room is playing. You join its match in a moment." **The teams** (right, top, 540 wide against the right edge, narrower where the window is: never closer than 48 to the column; TDM and Kill Confirmed: CROWN and UNBOWED (the display names, `TEAM_NAMES`, of the ids ALPHA and BRAVO) side by side; FFA and Gun Game: one OPERATORS list over both columns, as many rows down each as it takes) as hairline lists, each under a head: the team's name in the muted friendly colour for yours and the muted hostile one for the other (following the player, not the team's name), "Your team" on yours, JOIN <TEAM> on the other (`UI_SET_TEAM`, not while the room plays), and `groupTally` ("3 / 6"). A row: the player's mark on its card (`avatarMark`, the profile glyph; firstrun-2) (or the bot mark), the name with the Supporter mark and the title (others), the primary weapon on the right, and under them one quiet line: Host, You, **On results** (a player still on the summary of the last match: the room shows who is back), Ready (a player back who readied up), the level (others), the ping (from 90 ms in the accent), or "Bot · <skill>". Your own row and the host's never cut their callsign (their level and title are left out and the weapon gives way); other names give way to their title first. The host's remove (×, `UI_KICK`) is on every other row, bots included: shown on a hovered or focused row and always on touch, hidden by opacity so the keys still reach it. Under a group, at most two "+ Invite a friend" rows for its open places (`inviteRows(openSlots(...))`; a press copies the invite link). **The chat** (right, foot; hidden on a CrazyGames page whose chat is off, 9.14): the last four lines (names in the muted team colours, system lines quieter; older lines scroll up out of sight, "Everyone in the room reads what you type here." while empty) over its field ("Message the room", Enter sends; the [Enter] key cap sends too, and is the stop Down leaves the field for). The teams and the chat are one `data-nav="v"` walk: Right from the column goes over to the teams (onto the first control that is not a remove, so Right then A never removes anyone), Right / Left step between the teams, Left from the first team (or Esc, pad B, anywhere on the right) comes back to the line the column had; Down from the last team control reaches the chat field and Up, Down (to its send key) or Esc leave it. Esc never leaves the room. **Foot**: "[Enter] Select [Tab] Next" ("[Enter] Select [Esc] Back" while the setup is open), not while touch drives. Short windows (under 700 px of height) tighten every band. **Compact windows** (540 px tall or less and 760 wide or more: a portal's frame, CrazyGames' 907 × 510 and 821 × 462) keep the column and the teams side by side (the one-column layout below 1000 px wide is for windows that are not compact), every band tighter, the column from its top and the teams from near the top, no key hints; a side taller than the window scrolls inside itself. |
| `loading` | `loading` | v4 "clean" (2026-11-21; `screenLoading.js`, `loading.css`): the map's key art does the talking (drifting, `createKeyArt`; **Drydock's is an engine still**, a frame of its flyover (firstmin-2: re-rendered in the new look at ultra, 2x supersampled, phase 0.1 of the lap, about 85 KB), and Railyard's an engine render: firstmin-1, the AI squad read as the stock look of a browser shooter); a still the browser already has, the first match's that the boot splash warms, goes up at once, with no fade of its own: its two-frame fade waited seconds behind the match load, under a veil dark along the foot and on the left. **The game's logo** top left (`.sh-loading__logo`: the logo-mark and wordmark slots, small, as Home draws them; firstmin-1: the loading screen named no game). Low on the left **three lines a player reads in under 2 s**: the map's name at the title size (one size for every name, a long one breaks between its words: `titleFit` sets `--sh-n`), **one rules line** ("Rise · First to 50 kills", PLAY's and the guided first match's; "Team Deathmatch · First to 50 kills"; "First to N confirms", "First kill with the knife", `loadingRules` from model.js's `matchGoal`, the lobby's words), and **"YOU ARE CROWN"** (the side the room put the player on, in that team's own colour, `--bl-color-alpha` / `--bl-color-bravo`; none in FFA and Gun Game, nor before the room has placed the player). **Joining a running match** (`getPhase()` is `LIVE` at load) a fourth: "MATCH IN PROGRESS · CROWN 12 — 9 UNBOWED · 6:41 LEFT" (FFA: the time left alone; `inProgressLine`, from `getTeamScores` and `getPhaseTimeLeft`, refreshed once a second). Along the foot **one thin line labelled "Deploying"**: **no percentage and no stage words**. **It never stands still** (firstmin-1: a line written each frame stood still while the world's build and the shaders held the frames): `LOAD_PROGRESS` sends it, by **one eased CSS transition of `transform`** that the browser runs off the main thread, to `loadingGoal(p)` (`screenLoading.js`): past the share done and half way on toward the next milestone (the world built, `WORLD_LOAD_SHARE` 0.85; then the end), never to it, over 6 s; it starts creeping at `show()`, before the first report (the reset to empty is committed first by a forced reflow, so the line transitions from 0 on a fresh screen, and a newer match's reset snaps to empty, never animated backwards: review of firstmin-1); never backwards within a load (a lower report changes nothing); 1 goes there in 300 ms; no transition under reduced motion. **A glint** runs along it all the while (`.sh-loading__glint`: a CSS animation of `transform`, 2.4 s, infinite; none under reduced motion). **One tip**, at most 80 characters (`TIPS`), over the line, **only in a player's first `TIP_MATCHES` (10) matches** (`ui/matchCount.js`: the loading screen counts each match it shows in `localStorage` `unkneel.matchesLoaded`, never Training) and never in Training (`ctx.session.offline`). **Training** (`ctx.session.offline`, the solo range: its offline match is fabricated as a live TDM) is a practice range card (firstrun-1: it said "Team Deathmatch · First to 50 kills · Match in progress"): the map's name and the one line "Practice range", no side, no match in progress. **A Rise match among a player's first `RISE_TIP_MATCHES` (3)** shows no tip (firstmin-1: Rise's rule stood here about a second, too short to read): the HUD's **start card** says it at the match's start and stays up to be read (9.13 "Rise"); a match known only at `MATCH_INCOMING` drops the line then, and one that turns out not to be Rise gets a rotating tip again. Cut: the "Deploying" kicker, the mode in a sentence, "Tip NN", the stage, the percentage. Nothing to press. It **fades in** over what was up (Home's flyover) in 180 ms (polish 3: `.sh-loading.is-entering`, opacity only, linear: an ease-out would make it a cut; none under reduced motion) and **never fades out**: its leaving is a cut, which never uncovers the stale canvas or the world's first frame (`render/worldGate.js`). **The screen it comes over stays until it has faded in** (polish 3 review): a leaving screen is taken out `LEAVE_MS` after it leaves, but while the entering screen's `ground` (the loading screen itself, the Debrief's `.sh-post__plate`) still has a fade running (`getAnimations()`, which also starts one a long frame held back) it waits for that fade to finish; so a long frame between the two (PLAY AGAIN loads the match in the same task) never lets the old screen go under a half-clear one and show the stale canvas. Home's flyover plays on under the fade (`hide()` only holds it: nothing new starts) and is freed when the shell takes Home out (`removed()`).
| (none) | `preround`, `live` | shell shows nothing unless a panel is open. |
| `postmatch` | `postmatch` | **The Clean Debrief** (v4, 2026-11-21; `screenPostmatch.js`, `postmatch.css` with the primitives of `brand.css`). Its dark ground and plate (`.sh-post__plate`) fade in over the match's frozen last frame in 250 ms as it arrives (polish 3: `.sh-post.is-entering`, opacity only, linear; none under reduced motion), never a hard cut to near-black. The outcome's plate (`OUTCOME_PLATES`: `art/victory.webp`, `art/defeat.webp`, and for a draw the victory plate greyed and dimmed, held still) under a veil dark behind the column. **Beside the column** (1000 px wide or more and over 540 px tall) the plate stands below the Match report, so no head is under it (polish 5, 2026-11-26: the report covered the kneeling soldier's head, coldeyes-3 037): the picture keeps its proportions (`height: max(106vh, 59.15vw)`, its top at its box's top) and drops so that its heads (`--sh-post-head` of its height: the highest night-vision mount less the drift's rise, 0.1 for defeat, 0.26 for victory and the draw) stand on `--sh-post-line` (498 u; 450 u under 700 px of height, where the report stands 48 u higher), below the report as it usually stands (SUMMARY ends at 468 u, a 4 v 4 SCOREBOARD at 398 u, a 6 v 6 one about 466 u; measured at 1280 x 720 and 1920 x 1080); a long list (WEAPONS or SCOREBOARD scroll inside `100vh - 300 u`, so a 12-player FFA board or a Gun Game ladder can reach about 580 u at 1280 x 720) may still cover the heads; its top edge fades into the dark ground over 12% of its height. In a compact window (on its side, 540 px tall or less: CrazyGames' 907 x 510 and 821 x 462, the buttons beside the result) the report flows under the column, whose optional lines move it (its top at 299 u with the unlock line, 271 u without, 224 u with no XP bar), so the screen measures the band between the last button and the report (`--sh-post-band-top`, `--sh-post-band`, set from a `ResizeObserver` on the column: again whenever a line comes or goes or the window changes, never every frame), and the picture's heads stand in it: the line 4 px under the buttons, the picture only as tall as lets its heads (`--sh-post-span` of its height: 0.22 defeat, 0.12 victory and draw) fit above the report, never taller than covering the window, its box the picture itself over the buttons' column (75 % across), its edges fading into the ground (review of polish 5: at a fixed 200 u a Debrief without the unlock line put the report's tabs across the kneeling soldier's helmet). The XP breakdown, opened on demand under its darker veil, reaches 535 u (at 1280 x 720 it meets the top of the defeat helmet). An upright phone keeps the plate as it was. **One column** (left, 380 u, from 112 u down): the outcome, VICTORY (in brass) / DEFEAT / DRAW, at the title size (`MATCH_END.outcome`); **one score line** ("CROWN 50 — 43 UNBOWED", each side's display name in the muted friend colour for the player's team and the foe colour for the other; in FFA and Gun Game the player's place, "1st of 8", `debriefScore`); **your match: three big numbers**, KILLS · DEATHS · SCORE (at the HUD's numeral size, 28), and an **MVP** badge when `mvpId` is you; **one XP bar** (`.sh-post__xp`, a button, `data-id="xp"`): "+5,740 XP" (the paid lines' total), "LEVEL UP" (in brass, shown once the bar crosses into a level above the one the match began at, however many levels), the **level emblem** with its number, a 2 u brass fill on a hairline, and "DETAILS ›" at its end; a press opens the **XP breakdown**; **the next unlock pull** (`.sh-post__pull`, progression 2026-11-29): "1,240 XP TO CRIMSON CAMO" in the quiet ink over a 1 px bar of its own, both moving with the fill (`unlockPull` of the XP at each frame: as the bar crosses a level that unlocks something, it names the next one); **the unlock reveal** (`unlockReveal.js` + `reveal.css`, **a chunk of its own**: `import()`ed when a progress unlocks something; meanwhile, and should it not come, the one unlock line "Unlocked: Dusk player card +1 more", `unlockLine`, stands in its place): the match's lead unlock (`revealPick`: camo, card, slot, title, badge, then the lowest level) as the thing itself on the left, a 140 × 58 u picture (a camo on the gun in use: the engine render `art/arsenal/<primary>.webp`, brightened and multiplied over the baked finish `art/arsenal/finish-<id>.webp` masked to the gun; a card, its card; a title, its name on a brass-ruled plate; a badge, its tier badge; a slot, the loadout glyph and its number), "UNLOCKED" in brass over its name and its kind ("CAMO · +1 MORE": three short lines, so the words never reach the button), and one outlined button on the right: **EQUIP** for a camo, a card or a title (`UI_EQUIP`, one press; "EQUIPPING" while the request is out, **"EQUIPPED"** only once a `PROFILE` wears it; a refusal, `NET_ERROR` `NOT_ALLOWED` or `RATE_LIMIT`, or no answer in `REVEAL_EQUIP_MS` 5 s gives the button back, a refusal with "Couldn't equip. Try again."; already worn reads EQUIPPED), **SET UP** for a loadout slot (opens `loadout`), none for a badge; on a brass wash fading right under a brass hairline, never a panel; it stands clear until the sequence rests, then comes in (the card rises 8 u, the picture settles from 1.14×, one light sweep crosses it; `is-in is-playing`; standing at once on a skip, a seek or under reduced motion), **silent** (no synthesised sound, the owner's ban of 2026-11-30, until a recorded one is picked); in the Up / Down walk between the XP bar and the buttons; nothing waits on it (PLAY AGAIN is live throughout); **the daily line** (`.sh-post__daily`, progression 2026-11-29; worded by the reveal's chunk, `dailyDoneLine`, which a progress with a `challenge` or `dailySet` line also loads): one brass caps line when the match finished the daily set, "DAILY SET COMPLETE · +1,000 XP", else a challenge, "DAILY DONE · WIN 2 MATCHES · +800 XP" (a daily before a weekly, "+N MORE"; a win or a match played never ticks live, so this is where they are said), clear until the rest and then in, **silent** (the owner bans synthesised sounds, 2026-11-30: the reveal and this line play nothing until recorded sounds are picked; the unlock line, when it stands in the reveal's place, keeps main's one `unlock` at the rest; none on a skip or a seek); for a guest where Google sign-in is set up (`config.google` non-empty) **one line**, "Sign in to keep your progress" (a button that opens `signin`, since Google's own button beside it is a frame no arrow or pad reaches; nothing where sign-in is unset); "Progress is not being saved right now." for a degraded store; "Update available · Refresh" (`.sh-update`, as on Home: only when the server serves another client bundle; a press reloads; never in a match, the HUD and the pause panel have none); then **the buttons**: a public match **PLAY AGAIN** (`.sh-fill`, the screen's one filled button; once pressed "Finding match", disabled and `is-busy` (polish 3: in its colour while the request is on its way, as Home's PLAY, never greyed); a refusal, `NET_ERROR` `RATE_LIMIT`, `MAP_UNAVAILABLE`, `NOT_ALLOWED`, `NOT_HOST`, `NOT_IN_ROOM` or `SERVER_FULL` within 5 s, brings it back with "Couldn't join. Try again." inside it) emits `UI_PLAY_AGAIN` (after the portal's break, if any): that player alone moves on (`playAgain`, 4.2); then **SCOREBOARD** (shows the Match report's SCOREBOARD tab; on a narrow window brings the report into view) and **MAIN MENU** (`UI_LEAVE_ROOM`, at once), tiles. A private room, host and members alike: **BACK TO ROOM** (filled; inside it "Your room is in its lobby", "N players are back" or "Your room is playing: join its match"; once pressed "Going back" / "Joining the match") emits `UI_BACK_TO_ROOM`; then SCOREBOARD and **LEAVE ROOM**. No READY and no start here. **Cut**: the kicker (why, where, what and how long now head the scoreboard), the challenge list, the unlock list (the reveal shows one, "+N more"), "Next: …" (the pull names the reward instead), the XP numbers on the surface (they are in the breakdown), helper text and key hints. **Timing** (`DEBRIEF` in `rewardTimeline.js`): everything is on screen at once (the column rises in from the left, 12 u, 300 ms, `ENTER_MS`); the XP bar and the total then fill together over `XP_MS` (2500 ms, ease-out, `debriefSample`), so the whole sequence is over within `MAX_MS` (3000 ms) of the screen showing; one "xp" tick as it starts and, at the level-up, one "levelup" sting (the recorded one; no flash and no landing: the owner's ruling of 2026-11-29); the unlock line stands clear (opacity 0) until the sequence is at `data-phase="rest"`, then fades in (250 ms, linear) with one "unlock" (polish 4; silent, as the sting, on a skip, under reduced motion, where it stands at once, and on a viewer seek; once per fill, a late progress's fill its own); any fresh key or a click outside the buttons skips to the end (`createSkipGate`: never an auto-repeat, a modifier, Esc, Tab or one of the player's movement keys); reduced motion is the final state at once, silently. While the progress is pending (and after 3000 ms with none, `rewardsState`) there is no XP bar, never a spinner; a late progress plays from the start, in what is left of the 3 s (at least `MIN_FILL_MS`, 600 ms), unless the main button was pressed. **The buttons are live from the first frame**: the main button takes the focus at once; a pointer's click presses it at once; a key (Enter / Space) or a pad's A (core/input's untrusted click) counts only `GUARD_MS` (300 ms) after the screen shows, never an auto-repeat and never a movement key (Space is jump), so a fire or jump key held from the match never presses one. **Nothing counts down and nothing moves the player off this screen** (4.3, "After a match"). **The Match report** (2026-11-23, the owner: "the post match screen didn't show the analytics of the match … detailed analytics, but in a clean way"; `matchReport.js` + `reportModel.js` + `report.css`, **its own chunk**: the shell `import()`s it while a match loads (app state `loading` / `preround`, as it prewarms the pause panel), the screen on show and again every 3 s (`REPORT_RETRY_MS`) should that have failed (offline, a hitch: the column works meanwhile; a tab open across a server rebuild asks for a chunk the server no longer has, and gets the report back only with a reload), `ready()` for tests and the viewer; tests/uishell-postmatch-report): the right side (from 580 u, at most 720 u wide; a dark gradient under a top hairline, no blur) is a report with **four tabs, SUMMARY · MEDALS · WEAPONS · SCOREBOARD** (tracked label capitals over one hairline, the selected one in ink on a 2 u brass rule with the identity's S notch and its brass tick; `role="tablist"`, the tabs `tabindex="-1"`, not stops of the Up / Down walk; a click leaves the focus where it was), a head line beside them, "Kill limit reached · Drydock · Team Deathmatch · 8:32" (why, where, what, how long; `reasonLabel(reason, mode)`: Team Deathmatch, Free-For-All and Rise reach a kill limit, the other modes a score limit, polish 3). **SUMMARY opens**; a fresh match always opens on it. Only what the server records in your `ResultRow` (PROTOCOL 16): **SUMMARY** (`reportSummary`) your **KILLS · DEATHS · ASSISTS** big (the HUD's numeral size), then one quiet grid of label over value: SCORE, ACCURACY (`hits / shots`), HEADSHOT % (headshot kills / kills), LONGEST STREAK; DAMAGE DEALT, DAMAGE TAKEN, TIME ALIVE (`aliveMs`, m:ss); in Rise a third row, TIMES DOWNED (`downs`), FINISHES, RISES; a ratio with nothing to divide reads "—", never 0%; then at most **two honours** (`reportHonours`, from the result alone: **MVP** (`mvpId`), then the columns you led (`matchHonours`): "Longest streak N", "Headshot ×N" (each at least 3), "Most kills" (when not the MVP), "Most assists" (at least 3); brass words on a brass hairline with the S notch and its tick, drawn as background lines). **MEDALS** (`reportMedals`, the medal reel): your row's `medals` (PROTOCOL 23) as a flowing row of tracked capital words with their counts ("HEADSHOT ×9"), skill ones a size up, rare ones at the numerals' size in the brass; opened (once a result, motion allowed) they **land one at a time, the commonest first and the rarest last** (`reelPlan`: at most `REEL_STEP` 0.55 s apart, all within `REEL_SPAN` 5 s: under 6 s), each coming in hard (scale 1.3 → 1, 220 ms); under reduced motion they stand at once; none earned, one line ("No medals this match. The next one is yours."). **The reel is silent**: the medal sound family is not shipped (the house's rule, recorded or silent, never synth), so the medals are seen here, not heard; the kill's own recorded sting still is. **WEAPONS** (`reportWeapons`): one row per weapon you used (the server sends only those; a weapon whose counts are all 0 is never a row; more than five, a Gun Game ladder, get dense 40 u rows; beside the column WEAPONS and SCOREBOARD scroll inside `100vh - 300 u`, never past the screen), in the server's order (most kills, then damage): the engine render (`art/arsenal/<id>.webp`, the knife and the frag included), its name, KILLS, ACCURACY ("—" for the knife and the frag, which fire no shots), HEADSHOTS (headshot kills), DAMAGE. **SCOREBOARD**: today's table plus damage (`boardColumns`): TDM's two teams side by side (one above the other in a narrow or compact window) under their display names and totals with K, D, A, DMG, PTS (the score; firstrun-1: the figures tighter, 20 / 20 / 20 / 38 / 38 u with 3 u between, and the teams 12 u apart, so at 1280 × 720 a team's name column is 133 px: "Operator-4287" took 51 of its 107 px before, "Oper… YOU"); the player's own name is never cut (it wraps if it must; its "You" goes under it, inside the row's 34 u, when the two do not fit on one line; only a name that itself wraps grows its row), and team boards are never dense (six rows a side fit), so both teams' rows are one height (review: a dense 12-player board had put the own row 6 u taller); one table of more than eight (FFA) is dense; other names end in an ellipsis, and every name carries itself whole as a tooltip; one table in FFA and Gun Game with HS too; your row in full ink with "You", "MVP" on the MVP, bots quieter. **Clean**: no wall of numbers (SUMMARY's ten in two tiers, the K / D / A over a quiet grid), four type sizes on the screen (the title, the HUD's numeral size 28 for the K / D / A, item 16 for values and names, label 12 for labels and tabs). **It never goes and never moves on**: no timer turns it into anything; Esc (pad B) does not close it. **SUMMARY comes in once** when motion is allowed (`summaryPlan`, `REPORT_MOTION`): the report slides in (opacity, 16 u, 420 ms), the K / D / A count up from 0 (from 0.45 s over 1.1 s, ease-out), the grid cells follow one by one (70 ms apart, from half way through the count), then the honours (0.7 s apart); one UI `tick` for the numbers, one for the grid, one `complete` an honour (none on a skip, under reduced motion or a viewer seek, nor for a frame that jumped several beats); everything is over by about 3 s. Its final numbers are in the tree from the first frame and the entrance only hides what has not come yet (`.is-playing .sh-rp__beat:not(.is-in)`), so a skip, a tab change, a stalled clock or the end leaves it simply standing, complete. **Reduced motion: SUMMARY complete and still from the first frame**, silently (no `is-playing`, no entrance; the sheet repeats it). Any fresh input that skips the XP (`createSkipGate`) also ends SUMMARY's entrance, but not in its first 600 ms (`REPORT_GUARD_MS`: a trigger finger from the match); a late result starts it then; a second render of the same result never restarts it. **Tabs by keys and pad**: Left / Right (a pad's d-pad) and PageUp / PageDown (a pad's **bumpers**, core/input 7.8) step round the tabs, anywhere on the screen; never an auto-repeat, a key bound to movement, a key with a modifier, one inside the main button's guard (`GUARD_MS`), nor under a panel, nor while the XP breakdown is open (the report keeps its tab and plays no tab sound; on a narrow window too, where the breakdown stands under it). **The buttons are live from the first frame** throughout. **The XP breakdown** opens over the report (in its place: the report is only covered, `.is-xp`, and is back when it closes; the darker veil while it is open): the lines, "Kills ×24 +2,400", a guest's held ones "Sign in to keep"; "Level N · into / need XP"; "Next: <unlock> in N XP", `nextUnlock`; the bots-only factor, `factorNote`; a press on the XP bar again, Esc or a pad's B close it, the focus back on it; so does **its own CLOSE** (firstrun-2: `.sh-post__xpclose`, a quiet tracked "✕ Close" button at the right of its XP head, in view whenever it is open, at 907 × 510 too, since it stood in the report's place with no visible way back). **Keys**: one `data-nav="v"` walk (the XP bar, a guest's sign-in line, the buttons; the main button is `data-nav-first`); Up / Down and a pad's d-pad walk it, Tab follows it; the pointer moves the focus. Under 700 px of height the column and the report move up; **below 1000 px wide** (and on its side 540 px tall or less) one scrolling column over the fixed plate: the result, the buttons, then **the Match report as a section under them, with the same tabs, never hidden** (CSS alone: no script gate, so a resize or a rotation keeps it), then the breakdown when it is open (it does not cover the report there; opened, it is brought up, `reveal`); SUMMARY's grid two cells a row, a weapon on two lines (its render and name, then its four numbers); on its side 540 px tall or less (a phone, and a compact window: CrazyGames' 907 × 510 and 821 × 462) the buttons stand beside the result, so PLAY AGAIN, SCOREBOARD and MAIN MENU are all on the first screen and the XP bar keeps to the result's column (firstrun-1: at 907 × 510 MAIN MENU was cut by the frame's edge and the XP bar ran the full width). **The first Debrief** (`ui/onboarding.js`, 2026-11-22): after a new player's guided first match (as the server said: `MatchInfo.guided`; a first match past `MAX_GUIDED_ROOMS` is an ordinary one and says nothing), once its `progress` is in and says `counted` (else the next PLAY is the first match again), one line under the XP bar in the unlock line's voice, by the result (`readyLine(landed, deaths)`, polish 2; in Rise a drop counts as a hit landed for it, polish 3: `landedHits(row, mode)` is kills plus `drops`, so a newcomer who dropped enemies but finished none is not sent to Training, and the same count decides the rough match, `roughMatch`): after at least one kill `READY_LINE` "You're ready. Matches now include other players.", after a genuinely rough match (`roughMatch(landed, deaths)`: a hit landed, fewer than `ROUGH_KILLS` 3, and at least `ROUGH_DEATHS` 3 deaths for each; firstrun-1, after "You're ready" was followed on Home by "Rough start?" for 1 kill and 2 deaths) `NEXT_LINE` "Next match has other players." (never "ready": Home suggests Training next), after none `WARMUP_LINE` "Next match has other players. Warm up in Training." (honest, never "ready"; it names the Training tile, so Home does not suggest it again), once ever (`unkneel.readyShown`). |
| `disconnected` | `disconnected` | "CONNECTION LOST" (or the version message), RETURN TO MENU (`UI_RETURN_TO_MENU`); mounted in `#layer-overlay`. |

Phones and narrow windows (tests/uishell-phone):
- **Below 1000 px wide**, the lobby is one scrolling column: the room's column (with START or READY on top of its menu, so it is on the first screen), the teams, the chat; the picture stays put behind it. Roster rows drop their weapon and the key hints go; under 560 px the teams stack.
- **Below 700 px wide**:
  - Home (v4) stands as its row says: upright, the mark alone top left, the chip and the gear top right, PLAY and the grid at the foot, full width, over a darker foot; on its side, PLAY bottom right;
  - Settings and Controls (v3) are one column the width of the screen from 560 px down (a 16 u gutter), and each row's control folds under its label (below 1000 px wide the column keeps its width on a 32 u gutter and the crosshair preview stands in the middle of the scene to its right; under about 560 px of height, a phone on its side and a compact window alike, the spacing tightens and the rows fill the height: every category is in view without scrolling, 907 × 510 and 821 × 462 included (firstrun-1: 907 × 510 showed 3½ of the 7));
  - dialog titles shrink to 30 u;
  - buttons inside dialogs drop their key caps.

Identity (v4, approved 2026-11-21; `brand.css`, `phosphor.js`, `client/public/brand/`): **the logo** is direction A, RISE, our own drawing, in two swappable slots, `brand/logo-mark.svg` (the mark, brass) and `brand/wordmark.svg` (the word in outlines, no font); boot inlines the mark, Home shows the lockup (the mark, and the word at 0.7 of its height), the build copies the mark to `favicon.svg` (the PNG icons, `apple-touch-icon.png`, `icon-192.png` and `icon-512.png`, are the mark on the ground, `#07080a`). **The motif**: one 45 degree notch on the top-left corner of every button, card, tab and badge, square everywhere else, in three sizes (`--sh-notch-s` 6 u for chips, tabs and small badges, `--sh-notch-m` 10 u for buttons and tiles, `--sh-notch-l` 14 u for cards), declared once as `--sh-motif`; a selected tile (focus, pointer, an open door) fills its notch with a brass tick. **One accent**, the brass `#c9a66b`, for the next action, the selection and what is yours; the screen's next action is its one filled (brass) button (`.sh-fill`), everything else a translucent dark tile (`.sh-tile`, the brand primitive: only `brand.css` styles that name; the Arsenal Board's quiet Always tiles are `.sh-always`) on a 1 px hairline; the level emblem (`.sh-emblem`) is a notched square on a brass hairline with the number. **UI glyphs** come from one module, `phosphor.js` (`phosphor(name)` by Phosphor's name, `uiIcon(name)` by what it means, `UI_ICONS`): Phosphor Icons (`@phosphor-icons/core` 2.1.1, MIT, one licence file, `client/public/licenses/phosphor.txt`), the bold weight throughout (it reads better on the dark ground at small sizes), the Arsenal Board's glyphs included; **a weapon is never an icon**: it is the engine's render, `client/public/art/arsenal/<weaponId>.webp` (the Loadout's set).

Key art: one in-engine still per map, `client/public/keyart/<mapId>.webp` (1600 x 900, at most
160 KB; `shell/keyart.js`, checked by tests/uishell-model for every `MAP_IDS` entry). It is behind
the loading screen and the lobby, drifting slowly (nothing above it blurs it), and the lobby's map
picker shows the same stills as thumbnails. It loads on its own and fades in; a screen without it
keeps its flat background. The lobby's shade falls off deeply from the right edge so the roster
rows read over the plate's bright smoke; the post-match scrim does the same for the unlock and
challenge rows.

Flyovers (`shell/livingPlate.js`): behind the menu and the lobby, a drone flyover of a map plays as
a seamless video loop over the screen's still: one lap of the map's menu flight (7.6) rendered in
the engine by `tools/flyover` (`FLYOVERS`: `client/public/art/flyover/<mapId>.mp4`, Drydock and
Railyard; H.264, faststart, 1600 x 900, 30 fps, at most `FLYOVER_MAX_BYTES` 8 MiB each; Sandhaven and
Test Range keep their stills until their flights are clean). Drydock's loop was re-rendered by firstmin-2 in the
world's new look (7.4 MiB; its frame 0 is Home's still again, so the first visit's crossfade does not change the
light); Railyard's keeps the look it was rendered in. The files are public assets fetched
only when a loop starts: none is imported, preloaded or named by index.html (tests/build-size). The
menu flies a different map each visit (`menuFlyover`: the next of `MENU_FLYOVER_MAPS`, the maps with
a flyover, after the one in `localStorage` `unkneel.menuFlyover`; the first when storage is
blocked) in its full-bleed backdrop (`.sh-menu__backdrop`: the still, the flyover, the veil). The lobby flies the room's map (`flyoverFor(mapId)`) over that map's key art
(`createKeyArt`, under the shade) and switches when the host changes the map; a map without a
flyover keeps its still, and the map card keeps the still as its thumbnail. The still shows first.
The loop loads `LOOP_DELAY_MS` (1200 ms) after its screen shows (or the map changed); Home's, and Settings' and Controls'
ground's, wait while the app builds a world (`ctx.app.isBuildingWorld()`: the backdrop, 7.1 step 4; CrazyGames' early
world once built and only held for its match does not count), at most `FLYOVER_HOLD_MAX_MS`
(10 s) after it shows (`heldByWorld`, `setHeld`; polish 5, 2026-11-26: the video's decoder start and first frame
on top of the build's slices made Home's longest frames, 1.1 to 1.5 s cold), so the still holds and the loop loads
its delay after the build is done; a flyover already playing plays on. It plays muted,
inline and looped in its own layer over the still and under the shade (`.sh-flyover`, which does
not drift: the drone moves; `.sh-living`, `object-fit: cover`; no filter on either), and comes in
once it can play through (`canplaythrough`) and its `play()` was granted. The layer then
carries `is-on`, and the change **dips through dark, never a blend of the two pictures** (polish 5,
2026-11-26: the old 900 ms crossfade double-exposed the key art's soldiers over the docks): the
layer's curtain (`.sh-flyover::before`, the dark ground) covers the still in 300 ms
(ease-in), then the video fades in over it (600 ms, ease-out, after those 300 ms); 900 ms in all. The
still under it (the menu's still, the lobby's key art) stops animating and, once the 900 ms are over,
is not drawn (`visibility: hidden`), nor is the curtain. When the flyover goes the order reverses: the
video fades out over the curtain (300 ms), then the curtain lifts off the still (600 ms, after those
300), the still drawn again at once under both. Settings' ground fading in over its held frame (a
frame of the same flight, below) keeps a plain 900 ms crossfade and no curtain. No loop with
`prefers-reduced-motion`, Save-Data or a 2G connection (turning
reduced motion on while a screen shows drops its flyover; off again brings it back), and none
starts in a hidden tab. A refused autoplay (`play()` rejects `NotAllowedError`) keeps the still on
every map for the session; a file that cannot play (its `error` event, or `NotSupportedError`: a
404, a codec) is dead on its own and the other maps still fly; a `play()` that `pause()` cut short
(an `AbortError`: a map change, leaving, a hidden tab while it loaded) is nothing. Hiding the tab,
or a full-screen panel over the screen (`COVERING_PANELS`: Settings, Controls, Profile, Loadout,
each on its own ground; Settings and Controls fly the same map themselves, below; from `UI_PANEL_CHANGED` and `getPanel()` when the screen shows), pauses the
video where it is and starts none; showing it again plays on. Leaving the screen frees it
(its source dropped, `load()` called, the element removed), so nothing decodes during a match. Both
screens are opaque (`shared/screens.js`, 9.4 `setWorldVisible`): the engine draws no world under a
flyover. Loading and victory / defeat keep their stills.

Panels (modal, over the current screen; open one at a time): `loadout` (v4, **the Arsenal Board**, 2026-11-21; `panelLoadout.js`, `loadout.css`, the pure `arsenalModel.js`; tests/uishell-loadout-v4 and tests/uishell-arsenal-model; the browser run is `tools/loadout-v4-check.mjs`): **every choice is visible at once as a picture, and one click equips it.** Every weapon and piece of gear is an engine-baked render (`art/arsenal/`), never a drawn icon; the few UI glyphs (the back caret, the lock, the check, the DETAILS caret, the person) are Phosphor Icons (`phosphor.js`: those five only, bold weight, MIT; the licence ships with the build as `licenses/phosphor.txt`, from `client/public/licenses/`). Every card, tab, button and badge carries the identity notch (10.3). The armoury plate, dark, under a veil. **The head**: "‹ HOME" (a real button that closes the page; "‹ ROOM" over the lobby, "‹ BACK" over a match; Esc and pad B do the same), a small LOADOUT, and on the right the three **loadout tabs** as cards (`tabView`): the number and the name of its Primary ("1 · Longbow .338": never a role, which once renamed tab 1 RECON beside the shut RECON of tab 3; two tabs with one Primary differ by their numbers) and a small picture of that Primary. The selected tab is the kit you take into the match (there is no separate "in use"): a brass frame and a check. A shut tab (`slotStates`: slot 2 at level 5, slot 3 at 15) is dimmed with a lock, says "Locked" and "Level 5" / "Level 15" (it names no gun, so it never repeats an open tab's name) and shows its slot's default as the picture (`LOADOUT_SLOT_DEFAULTS`: 1 Assault KR-7 / P9 / Flashbang, 2 CQB Vesper-9 / P9 / Flashbang, 3 Recon Longbow .338 / Judge .44 / Smoke Grenade); a guest's slots open by its level as an account's do (the server keeps both and says `loadoutSlots`). A press on a shut tab changes nothing and says on the line under the tabs (`.sh-arsenal__note`) "Unlocks at level N"; a press on an open one puts `profile.loadouts[slot]` in use through `UI_SET_LOADOUT` (an empty slot its default, which is then saved into it). **The hero**: the card under the mouse, else the focused card, else the Primary in use: its name at the title size, its class and range ("Sniper rifle · Long range": `classLine`, `rangeBand`), four bars (Damage, Range, Fire rate, Mobility, from `WeaponDef.ui`; `statBars`: against the item in use in that slot, the gain in green and the loss in red), each with its **real number** on its label's line (`statNumbers`, 2026-11-22: from the shared weapon data, never invented; tests/uishell-arsenal-model works each one out from `WEAPONS` and `computeDamage` for every gun): Damage, one hit at close range as the server rounds it, "Body 30 · Head 45" (the head by the gun's own `headMult`), the shotgun "17 × 8 pellets" (per pellet × pellets); Range, the distance before the damage falls off (`rangeNear`), "25 m"; Fire rate "720 RPM"; Mobility, the move speed as a share of the base speed (`mobility`), "100%". A gun previewed against the one in its slot also shows the difference in the number's own unit after it, green or red as its bar ("+80", "−675 RPM", "−8%"; a shotgun against a one-bullet gun shows no damage difference: per pellet against per bullet is no comparison, and the bar's colours still say it). A small DETAILS button shows the rest of the numbers in place of the bars (`detailRows`: magazine, falloff "30 → 22 by 60 m" (the damage far away and the distance it has fallen to it by), aim time, reload, recoil; closed on every visit); a Tactical shows its line instead of bars. In the middle the item itself on the panel's own stage, wearing the camo on show. On the right **CAMO · ALL WEAPONS** (one camo for every weapon: `equipped.camo`; firstrun-2: **a camo is called a camo wherever a player reads it**, here, Profile's CAMOS tab and level road, the unlock line "Unlocked: Sand camo", the breakdown's "Next: Sand camo in 420 XP", the next-unlock chip and Sign in's perks; "finish" read as jargon, and RISE's finish is a kill. The code's own names, `finishView`, `ARSENAL_FINISHES`, `art/arsenal/finish-<id>.webp`, are unchanged): the twelve Finishes in `UNLOCKS` order, each a swatch baked on a plate by the weapon finish shader (`art/arsenal/finish-<id>.webp`); `finishView`: the one worn framed in brass with a check; an owned one plain; a locked one dimmed with a lock and its level under it ("24", readable without hover). A guest wears what its level unlocked exactly as an account does. A press on an owned Finish equips it (`UI_EQUIP {kind: 'camo'}`) and the gun wears it at once; a press on a locked one tries it on the gun (on this page only: forgotten when it closes, never sent) and says under the strip "Cobalt: Unlocks at level 24"; a guest reads one quiet line under the strip, "Sign in to keep your progress on any device", only where Google sign-in is set up. **The picks**: PRIMARY, eight cards in `PRIMARY_IDS` order (one column per primary, `--cols`, so the row grows with the guns and a new one never strands a card of its own on a second row), each an engine-baked side view (`art/arsenal/<id>.webp`, `tools/bake-arsenal.mjs`), the class in small caps ("Sniper rifle"; a card too narrow for its class says it the short way, `SHORT_CLASS` — "AR", "DMR", "LMG" — as a phone's does, never a cut word: the card is a container and asks its own width, and under 10.05 em (140.6 u of content, the room the class needs) it says the short one; measured with `tools/board-width-check.mjs`), the name, and the role as its subtitle ("Recon"); then SIDEARM (two cards), TACTICAL (two cards, the Flashbang and the Smoke Grenade as renders) and ALWAYS: two quiet tiles that are not buttons, "Frag ×1" and "Knife" (the second row in fifths: Sidearm and Tactical two each, ALWAYS one, so at 1280 × 720 no card's words are cut, "Revolver" and "Smoke Grenade" were at sixths, firstrun-1; nothing on the board is cut from 1180 px wide up (the eighth gun narrowed every card, so the class line said the shooter's short word instead of a cut one, 2026-12-06), and a short window keeps its one column), each with its render and no lock (everyone carries them; a padlock read as "locked"). The kit in use is lit: a brass frame, the brass tick in its notch, a brass check, the picture at full strength; the other cards are hairline-framed with the picture at about 60%. **A press on a card equips it at once** (`UI_SET_LOADOUT` with only that slot changed: changing the Primary never touches the Sidearm or the Tactical; no Save, Done or confirm), plays the item's own mechanism (`UI_SOUND {id: 'equip', item}`: audio's `equipFoley`, the charging handle, the bolt, the pump, the feed cover, the slide, the cylinder, a grenade's pin) and draws the brass frame on (transform only; its class stays past the whole draw, 300 ms plus the sides' 40 ms delay: `DRAW_MS` 360, polish 4, so no edge snaps off mid-fade); the card keeps the focus and the page stays. A mouse over a card, or the focus on it, previews it in the hero without equipping; a finger has no hover (a tap equips). An account's change is saved to the selected slot with `UI_SAVE_LOADOUT`, one save per burst (`slotSaver`, 1200 ms trailing, flushed on a tab switch and when the page closes: the server allows 6 account writes per 3 s; a change back to the saved copy drops the pending save). Which slot is selected is the shell's `createSlotModel` (one per page): an account's first `PROFILE` on the page (once: a rename does not re-sync; signing out reloads) selects the slot whose saved loadout is the one in use; if none is, `profile.loadouts[0]` is put in use (`UI_SET_LOADOUT`: the server wins over this browser); nothing is saved into a slot before it is selected this way, so a second device never overwrites slot 1 with its local kit. **Keys**: the page takes its own arrows (no `data-nav` group): they walk the board as it is laid out (`spatialNext` over the controls' boxes: Left / Right stay in a row and stop at its ends, Up / Down go to the nearest control of the next row), Enter and pad A press the focused control, 1 / 2 / 3 pick a tab, Esc and pad B close the page; it opens on the Primary in use; Tab follows the screen. **Two clicks from anywhere** (measured with a real mouse in a visible Chrome by `tools/loadout-v4-check.mjs`): Home's LOADOUT, the private-room lobby's LOADOUT, the Pause's LOADOUT and the death card's "Change loadout" are each a visible button, and the card is the second click. **Over a match** (the Pause, the death card, the key) it is the same board without the gun and the Finish strip (no stage is made), with one line that says what a pick does now (`model.boardPick`): "Applies at next spawn"; "Applies now" over the pre-round and in Training (the living player is re-equipped at once; the board stays); and **in the spawn swap window** (4.2, `game.getSpawnSwap() > 0`) "Applies now · 4", its seconds counting down, where a pick puts the new gun in the hands at once and **closes every panel by the click** (`shell.closeAll(true)`: the click takes the mouse back, as the dead flow's; a tab only switches the kit, the board stays). The line follows the window while the board is up (`update`, written only when it changes, so a shut tab's note stays until then). **The board taken up in the live round's window lasts only as long as the window** (review 2026-11-28: it is opaque, and the protection is gone after 1.5 s): the moment the window closes for any reason (damage taken or dealt, its end, the life ending) the shell closes every panel and asks the pointer back (`syncSwapBoard`, every frame while the board is up; where the browser refuses, the HUD's CLICK TO RESUME), so a hit, or a death, is seen at once. A board up with no window (the Pause's LOADOUT later in a life), one taken up dead, and the pre-round's keep their own rules. **A player is never alive behind the board**, with one exception chosen by the player: L (or the Pause's LOADOUT) in the spawn swap window, where the board stays up at most as long as the window (below). While it is up with the local player dead (opened from the death card, by the key, or from the Pause while dead, or up when the death came), the server holds that player's respawn (`holdRespawn`, 4.5), at most `RESPAWN_HOLD_MAX` (10 s) after the death, and the line says "Pick a weapon to respawn with it". A card picked then goes out and closes the board (by the player: the click takes the mouse back), and the player spawns with it at once, or at the normal respawn time if that is still ahead; ‹ BACK or Esc closes it the same way, with the kit in use, straight back to the death card (never to the Pause it came from); a tab only switches the kit, the board stays. At the cap the server spawns the player with the kit in use, and a respawn after a death closes every panel (`LOCAL_SPAWNED` after a `LOCAL_DIED`; a pre-round re-equip closes nothing). The board taken into the pre-round (L before the round) closes when the round goes live (`closesOnLive`): the pick already went in (a pre-round change re-equips in place and that body plays on), and the close has no gesture, so for a mouse player the HUD's "Click to resume" is up (only when the pointer really is free: 9.13) and that click only takes the pointer back, never a shot. Offline the client's authority holds the same way. The death card's "Change loadout" is a button for a free cursor (touch, a mouse not captured); with the mouse captured (it keeps the lock while dead) the card shows the key's prompt instead, "[L] LOADOUT" (9.13), and the key opens the board with the mouse freed: 2 inputs. Releasing the lock at death was tried and left out: Chrome refuses to take it back at the respawn without a click, so every life would start with one. **A phone held sideways** (under 600 px of height): the gun, its bars and the Finish strip on the left, the cards on the right (the primaries three to a row), each half scrolling on its own under one head. **Held upright** (under 760 px of width): one scrolling column, the gun on top, the Finish strip a row that scrolls sideways, the primaries a strip that snaps, the next card peeking in. The page opens at its top; the focused control is kept in view. The live 3D preview is on the panel's own transparent stage
(`previewStage.js`; the page paints an opaque plate, so a window onto the main canvas would show nothing) with `ctx.weaponModels.buildWeaponModel(id, {lod: 0, camo})` (a Tactical: `buildEquipmentModel`), lit as the cards were baked (`addStudioLights`, `studioEnvironment`).
`stageHost.js` keeps that stage: made when the panel first shows a weapon (never after the panel closed
while the module loaded), with the caps of `model.stageQuality(ctx.engine.getQuality(), devicePixelRatio, overMatch)`:
pixel ratio 1 (1.5 on high and ultra, never above the screen's), no multisampling on low, the PMREM studio
environment built once per stage only where no match runs (else a fixed fill light: no PMREM pass on a live
frame), remade when those change; drawn at most `STAGE_FPS` (30) times a second and not while nothing moves or
changes (`createFrameGate`); kept for the page's fade, then freed outside a match (over a match the board shows no gun, so none is made; one
made before is kept, empty, between opens until the match ends); a lost WebGL context (`webglcontextlost`, default prevented) drops it and
the next show makes a new one), `settings` (v3, "a gentle flow", owner-approved 2026-11-20, made simple in use 2026-11-21; `panelSettings.js` with `gentle.js`, `gentle.css` and the pure `settingsModel.js`, tests/uishell-settings-v3; **its code is a chunk of its own** as Profile's (slim-boot, 2026-11-27: `panelSettings.js`, with `gentle.js`, `settingsModel.js` and what only Settings and Controls use, the crosshair preview and code, the preset state, the weapon glyphs and the licence list; `LAZY_PANELS`, out of the first load, tests/build-size and tests/uishell-lazy-panels; **its sheet, `gentle.css`, stays in the first load**, imported by the shell where the panel was, so the cascade keeps its order and the fades it holds, which the Pause's leave question and the lobby use too, are there from boot), fetched as Profile's is (a match loading, Home settled, the first ask; a press before it is in opens it when it comes, a double press shares the one load, a chunk that does not come toasts and the next press asks again; the focus lands where it always did, and Esc goes back as before): the Pause's language, one short text column on the left third, hairlines, one muted brass tick on the selected line, the scene clearly visible to the right. **Two levels at most, no fold.** **First level**: seven categories, like the Pause (GRAPHICS, SOUND, MOUSE & AIM, CONTROLS, CROSSHAIR, HUD, ACCESSIBILITY; the selected one says what it holds in the tip, e.g. "Mouse sensitivity, aim sensitivity, invert vertical look, aim feel."), a hairline, then a quiet RESET TO DEFAULTS (two presses: the first arms it, "Press again to reset", with a click; the second resets, with the confirm sound: `UI_RESET_SETTINGS` and the toast "Settings and keys are back to their defaults. Callsign and loadout were kept."; selected, the tip says "Resets settings and keys. Keeps your callsign and loadout.", since the reset also restores the keys and hold or toggle, 8.6). At the foot of the list one quiet line, "About · v1.0.0 · Licences" (`GAME_VERSION`, moved off Home in v4): LICENCES is a line of the menu like the rest (Up / Down and the d-pad reach it after RESET TO DEFAULTS; Enter, a click or pad A opens the page-relative `licenses/index.html` in a new tab, and where the browser refuses a tab to a pad the tip gives the address): the build copies the licence of each thing the game bundles from beside its source, `licenses.js` `LICENSES`, each once: Phosphor Icons, MIT, `licenses/phosphor.txt`, which `client/public/licenses/` already ships; Archivo and Barlow Condensed, SIL OFL 1.1, copied from beside the fonts to `licenses/<file>`; the ambientCG detail textures of the walls, floors and containers (9.5), CC0 1.0 Universal, copied from `client/src/materials/detail/LICENSE-CC0.txt` to `licenses/textures-CC0.txt` (each source with its page, asset and licence, then the CC0 legal code); every recorded sound (9.11), CC0 1.0, its list of recordings with their authors and pages copied from `client/public/audio/LICENSES.md` to `licenses/sounds-CC0.txt`; and writes that page linking all five; the dev server serves the same. Home's own Controls line went in v4 (Home has one door, the gear): Controls is Settings' CONTROLS category. **A category** opens on all its rows at once, its essentials first, so they stand on its first view (`SETTINGS_CATEGORIES` `essentials` then `rows`): Graphics: Quality, Field of view; Sound: Master volume, Effects, Ambience, Music, Interface, Mute all sound, Sound check; Mouse & Aim: Mouse sensitivity, Aim sensitivity, Invert vertical look, Aim feel (Classic / Steady, 7.6), the three touch rows only while `input.isTouchEnabled()`, Gamepad sensitivity only while a pad is present (connected, or driving); **Controls**: the Controls key list (below), the same list as the Controls page; Crosshair: Style, Colour, Size, Thickness, Gap, Dynamic gap, Opacity, Outline with Outline opacity under it only while it is on, Centre dot with Dot size under it only while it is on, Hit marker colour, Crosshair code; HUD: HUD size (Small / Medium / Large), Frame rate counter, Latency read-out, Scope surround; Accessibility: Enemy highlight, Highlight colour. The rows stand in a window that fills the column down to the tip; it scrolls with a hairline track at its right and fades at an edge only while a row is cut there; the focused row is kept in view. A row is its label (a sentence at item size), its control and its **reset mark** (a hairline turn-back arrow, always in its place so nothing moves, shown only while the row is away from its default, `ctx.settings.defaults`; its title names the default; a click on it, Backspace or Delete on the selected row, or pad Y (button 3, polled by the page while a pad is present; core/input sends menus only the d-pad, A and B) emits `UI_SET_SETTING` with the default; the crosshair code and Sound check have none). The controls: a **slider**, a hairline 200 u long with an upright tick and its value; the value is underlined and a click on it (or Enter on the row, never pad A) opens one field over it (a sibling of the rows, never inside a row button) with the number selected: Enter or leaving the field sets it (`parseTyped`: "1,3", "50%", "95°", "0.8x" all read; kept inside the row's range and rounded to the value that is kept: 0.01 for the sensitivities, a percentage to its row's step, so "33" in a crosshair opacity shows and keeps 35 %), Esc cancels, a word that is not a number keeps the field open and marked; keys typed there never reach the game. Dragging the line sets the value under the pointer on the row's curve and step (`sliderValueAt`), at most one value a frame (the latest; the release applies the last move at once), the line measured once per press, never while its value redraws it; the line holds the pointer's capture, and a drag ends, applying nothing more, on Esc or any level change, the page closing or the tab hidden, a lost capture or a move with no button held (so a release that lands elsewhere never leaves a drag that a later hover would move); **Mouse sensitivity runs on a log curve** over the whole range core/settings.js validates (0.10–10.00: 0.10 at the start, 1.00 in the middle, 10 at the end), so every 0.05 from 0.10 to 2 has a whole pixel of its own at 1366 x 768 and 26 px of drag from 1.00 reaches about 1.8; Left / Right (the d-pad) step every slider linearly by its step (sensitivity and aim sensitivity 0.05); a stored value is shown where it is and never rewritten on open. Options are words with the picked one underlined (Off / On included); the ten crosshair styles are tiles, all on the line (Auto first), cut by the identity's notch (one 45° notch on the top-left corner, S 6 u, the picked tile filling it with the brass tick), its hairlines and diagonal drawn as plain background lines and each figure an image (on the HD 4000 an inset box-shadow, a polygon clip or a conic gradient is a 50–70 ms GPU program compile the first time it is drawn, and ten inline SVGs were style and layout work on the click: none is used on these pages); the six colour swatches and a custom one (the browser's colour dialog: Right from the last preset stands on it and Enter opens it; not offered while a pad drives, which cannot close it); the crosshair code with COPY and PASTE (Copy writes the clipboard, else opens one read-only field with the code selected, "Select the code and press Ctrl+C to copy it."; Paste reads the clipboard, else opens one field: Enter applies, "Crosshair applied." / "That is not a crosshair code." with the field marked; the d-pad Up, Down and B leave the field), and Sound check (the picked sound's name; the tip lists Hit, Headshot, Kill, Medal, Match start, Victory, Defeat, each pressable; Left / Right pick one, Enter or a click plays it as in a match: the Kill is `hit:kill` alone, as a kill plays it; `SOUND_CHECK` `then` lists what a match plays after a sound, none now). **The tip**: the selected line's one explanation stands in a line of its own under the window (`page.say`; `SETTING_NOTES`, one line each; Quality's says detail changes at the next map load; Colour names its colour; while a value is typed it gives the range), so no row grows or moves when another is selected. The crosshair preview (`crosshairPreview.js`, the HUD's `.bl-xhair` once) stands at the centre of the screen over the scene with "PREVIEW" under it while Crosshair is open; HUD draws the HUD's corners in place at the chosen size (the score and clock at the top, the weapon, magazine and kit at the bottom right: in a match from the match, `getTeamScores`, `getPhaseTimeLeft` and `getLocalState` for the gun in the hands, its live magazine and reserve and the kit, refreshed a few times a second; elsewhere a sample, the loadout's primary full; the figures at the HUD's own sizes times `--sh-k`, the whole scaled once more only by the HUD size), since the real HUD steps back under any panel; both come in on the level's fade. Keys: Up / Down (d-pad) walk the lines (each row is one button, one Tab stop; no line sits in a keys.js `data-nav` group), Left / Right (d-pad) step the selected row's value and stop at the ends, Enter (pad A) opens a category or cycles a choice round, Backspace or Delete (pad Y) puts the selected row back to its default, Esc (pad B) and the foot's "[Esc] Back" (a button; on touch "‹ Back") close a typed field, stop a key wait or close the keys' reset question, then step back one level, then close; a pointer press selects a row and sets what it is on (a slider by dragging), hovering a category selects it as in the Pause. The page opens on the first category (GRAPHICS), a category on its first row; going back selects the category it came from. **No work on the click**: after the page opens, every category's rows and the key list are built in idle time, one a step (`gentle.inIdle`), so opening a category only shows it; a level's fade replays by swapping two names of the same keyframes, never by a forced layout. **Motion**: one ease-out curve (`--bl-ease`), 180 ms (`--bl-dur-base`) for the selection's tick and wash and the notch's tick, 220 ms (`--bl-dur-slow`) for a level, the head and the previews coming in; the page leaves on the same curve (the shell's default leave is an ease-in); exempt only the "Press a key…" pulse and the ground hiding its still the moment its flyover covers it),
`controls` (v3, the same page as Settings, made one list 2026-11-21; `panelControls.js`, its `createKeyList` also Settings' Controls category; **a chunk of its own** as Settings' (slim-boot: `LAZY_PANELS`, out of the first load, fetched as Settings' is, its sheet `gentle.css` in the first load): **one level, one list**, every key at once, grouped under quiet heads in this order: **COMBAT** first (Fire, Aim down sights, Reload, Quick knife, Frag, Tactical: Reload is the list's third line, on its first view), MOVEMENT (Move forward, Strafe left, Move back, Strafe right, Sprint, Crouch / Slide, Jump, Lean left, Lean right, then Look, fixed), WEAPONS (Primary, Sidearm, Knife, Switch weapon, Next weapon, Previous weapon, Zoom in, Zoom out), INTERFACE (Scoreboard, Chat (all), Chat (team), Loadout, Mute sound, then Pause, fixed), then HOLD OR TOGGLE (Aim, Crouch, Lean: Hold / Toggle; Sprint: Hold / Tap), in a window that scrolls as Settings' does; then a hairline and RESET KEYS TO DEFAULTS, which asks in the line itself, "Reset all keys? Reset / Cancel", never in a browser dialog (`settingsModel.controlRows`: one action a row, every action in exactly one row, read from `ctx.input.getBindings()`; an action the layout does not name joins Interface; Look and Pause are fixed, their keys plain text). A row is the action's name, while a pad is present (connected, or driving) the pad's fixed button for it in quiet words (`PAD_BUTTONS`, the gamepad table of 7.8: Left stick, Right stick, RT, LT, A, B, X, Y, L3, R3, LB, RB, D-pad up / down, Start, Back; none where no button drives the action), and its **two key slots, always in their place**: notched hairline caps (the identity's notch, S 6 u), each pressable; an empty second slot reads "+" and shows on the row under the pointer or the focus (so nothing moves when it appears). **One click on a key waits for the next one** (Enter or pad A on the selected row takes the key the arrows stand on; Left / Right walk the row's two slots): the cap reads "Press a key…" and the tip "A key, a mouse button or the wheel. Esc cancels, Backspace clears." (with Cancel and Clear to tap on touch); a key, a mouse button (after 120 ms) or the wheel binds it, a reserved key says "That key is reserved.", Ctrl warns about Ctrl + W; the d-pad and B never bind (B cancels, the d-pad cancels and moves on); Backspace or Delete on a selected key clears it without waiting. A key that also triggers another action is allowed: it turns brass on every row that has it, the tip says "X now also triggers Tactical." (then "X also triggers …" from `alsoOn`), and both groups' heads carry a brass dot. The focus stays on the row through a rebind; what happened is said in the tip and to a screen reader; a row's keys are redrawn only once a pointer's press is over (so the key pressed never moves under it). The page opens on Fire. Esc (pad B) stops waiting or closes the reset question, then closes the page; in Settings' Controls category it then steps back to the categories), `pause` (RESUME, LOADOUT, SETTINGS, CONTROLS, LEAVE
MATCH; the clean design approved on 2026-11-20, `panelPause.js` and `pause.css`: the match stays in view under the panel's own light veil, a left-to-right gradient from 0.9 behind the menu to 0.22 over the match, and in the left third a short text menu under a quiet header: "Match in progress", PAUSED thin (Archivo 250, condensed and tracked: the type system's one exception, 10.2), "Only your controls pause. The match goes on." (v4: the line no longer contradicts the title), then between two hairlines the map and mode ("Drydock  /  Team Deathmatch"), the team scores in the muted team colours (team modes only) and the clock; the items are real buttons in one `data-nav="v"` group, tracked capitals with no plate, the selected one in full ink over a faint wash with a 1 px brass tick at its left (on `:focus`, so a scripted focus shows it too; the pointer moves the focus, so one line is lit), a hairline before LEAVE MATCH, which warms to the muted foe colour when selected and **asks once, in the line** (v4, `leaveConfirm.js`): "Leave the match? You lose this match's XP." (a player who leaves before the end is paid nothing, 5.x) with LEAVE (`UI_LEAVE_ROOM`) and STAY, STAY focused, Esc or pad B is STAY, the focus back on LEAVE MATCH; **Training** (an offline session, `ctx.session.offline`, read each time the panel shows: the panel is made once a page; firstrun-2) pauses in its own words: "Practice range" over PAUSED, "Only your controls pause. Nothing here is scored." (`PRACTICE_PAUSE_LINE`; the range runs on behind it), the map's name alone (no mode, no score line, no clock), and LEAVE TRAINING, which asks "Leave training?" with LEAVE and STAY (nothing is lost there: no XP warning); no "[Esc] Resume" foot (RESUME is the first line); **in a guided first match while its prompts have something left to teach** (`tipsActive()`, 9.13 "Guide"), one more line before the hairline, SKIP TIPS (`.sh-pause__item--tips`): every prompt off for good (`skipTips()`, `unkneel.tips` = `skip`), the line goes and the focus returns to RESUME; otherwise the five lines as ever; the first focus and the first arrow land on RESUME; arrows and the d-pad walk the items, Enter and pad A press them, Esc and pad B resume (with keyboard and mouse and the pointer free, Esc asks for no lock, since it is no user activation: the menu stays, RESUME focused reading "Click to resume", never "Resuming…" from Esc; Enter and Space on RESUME are activations and take the click's path); **RESUME with keyboard and mouse keeps the menu up until the pointer lock is held** (7.7): the line reads "Resuming…" (`.is-pending`: the quieter ink `--sh-pause-ink-2`, a progress cursor, `aria-busy`, nothing that moves), then the menu closes; refused, it stays with RESUME ready and focused, so `CLICK TO RESUME` never shows over or after it), `join`, `profile` (menu, lobby, post-match; v3 "gentle", owner-approved 2026-11-20; `panelProfile.js`, `profile.css` on the shared column of `v3.js` / `v3.css`, tests/uishell-profile-v3; **its code is a chunk of its own** (gait-1, 2026-11-26: `panelProfile.js` with `progressKit.js`, `LAZY_PANELS` in the shell, out of the first load, tests/build-size; its sheets stay in the first load, since Sign in is styled by `profile.css` and `progress.css` holds shell-wide tokens): the shell `import()`s it while a match loads (as the Match report) and the first time Profile is asked for; asked for before it is in, nothing opens until it comes, then it opens if the state and the stack still allow it and no other panel, close, Esc or state change came meanwhile (the round going live, pre-round to live, is no such change: the match runs on and its panels stay, so a page asked for over the pre-round's Pause still opens; slim-boot); a chunk that does not come (offline, a tab open across a server rebuild) reports the error and toasts "Couldn't open that page. Try again." (`PANEL_LOAD_FAILED`), the button stays live and the next press asks again; `shell.panelReady(name)` resolves once a panel's code is in, for tests and tools (tests/uishell-lazy-panels): **the callsign is the title, Career first**. The profile plate (`PANEL_PLATES.settings`, a little brighter) under the Pause's veil. **The column** (left, 330 u, centred): "Profile", the callsign at the title size with the equipped card beside it (`avatarMark`, the profile glyph, on the card's colours; firstrun-2: never a letter), "Level N · title · Day N streak" ("Guest" for a guest's title, the streak from day 2, "Supporter" when supporting), the level's XP on one hairline and "into / need XP" (with "· +N XP streak bonus today" while a streak pays one, its tooltip on the level line as on Home), then a short menu: CAREER, UNLOCKS, INVITE, a hairline, a quieter **CHANGE CALLSIGN** (v4: the name is edited here, not on Home: the title becomes a field in the title's type on an accent hairline, holding the name in use; Enter saves a name `sanitizeName` accepts through `UI_SET_SETTING callsign`, the name every room request carries; a name it refuses keeps the field and says the rule, "A callsign is 2 to 16 letters, digits, spaces or _ - . [ ]."; Esc (a pad's B; the panel takes it before the shell, `escapePanel`) drops the edit and keeps the old name, Profile stays open; leaving the field with a refused name keeps the old one, and a Profile closed under an edit drops it; the title shows the name the game uses, `callsign.js` `playerCallsign`: the saved callsign, else the profile's name, else **the visit's one generated callsign** (`visitCallsign`, "Operator-NNNN", made once a page load, so Home's chip, the Private room and Profile never show or save two different made-up names; a room request saves it, `claimCallsign`)) and a quieter SIGN OUT for accounts (`UI_SIGN_OUT`) or SIGN IN for guests (→ `signin`; hidden when `config.google === ''` or before the server answers). **The page on the right** is the one the menu has selected (a line selects its page as it takes the focus, as the Pause's): **Career** (six figures on hairlines from `careerRows`, a share in parentheses smaller; then "This week" and this week's two challenges: the name and its XP, a hairline of its progress, "N / M" and the time left); behind doors, **Unlocks** (one kind at a time: CAMOS, PLAYER CARDS, TITLES, BADGES, LOADOUT SLOTS and NEXT LEVELS, the kind on show underlined in brass, a note on the right: "Press an unlocked camo, card or title to equip it.", a guest's "Unlocks you reach as a guest are kept once you sign in." or "Progress is kept on this browser."; then that kind's `unlockTile`s four to a row: the picture, the name and what it is to you (Equipped, Level N, Sign in to keep); a press on an owned camo, card or title emits `UI_EQUIP`; a locked or held tile keeps the focus (aria-disabled) and equips nothing; NEXT LEVELS is **the level road**: the next `TRACK_STOPS` levels that bring something (`levelTrack`), each with its level, its leading unlock, its kind and the XP still to it) and **Invite** (`inviteView`: the link that shares the game, the account's `/r/<code>` or the game's own address for a guest, as text on a hairline with COPY, then WhatsApp and X (buttons that open their share link in a new tab) and one line on playing together through a private room's invite link; it earns nothing and says nothing of rewards; no text field). **Foot**: "[Esc] Back" bottom left (a button; "‹ Back" on touch; in the one scrolling column below 1000 px wide it is **pinned to the bottom of the window**, sticky on a band of shade to the window's edges, so it is in view however far the column scrolls: firstrun-2, at 907 × 510 it stood below the frame); bottom right who is playing ("Signed in with Google" or "Playing as a guest: progress is kept on this browser") and the support link, a quiet button that opens `config.support` (hidden when `config.support === ''`). **Keys**: the page takes its own arrows (no `data-nav` group): Up / Down (a pad's d-pad) walk the menu, Down from its last line reaches the support link; Enter (pad A) or Right on UNLOCKS or INVITE goes into the page; in Unlocks Left / Right walk the kinds (each shows its tiles at once), Down goes into the tiles and the arrows walk them a row at a time, Up from the first row comes back to the kinds; in Invite Down from COPY reaches the share buttons, Left / Right walk them; Left at a page's left edge, Up from the kinds and Esc (a pad's B) inside a page come back to its line; Esc on the menu closes the page; the page opens on CAREER; Tab follows the screen. **Below 1000 px wide** one scrolling column (who you are and the menu, the page, the foot; the figures two to a row, the tiles two to a row) over the fixed plate, the focused control kept in view (`keepInView`)), `signin` (menu, lobby,
post-match: three benefit rows (keep your level, XP and stats on any device; equip the camos,
cards and titles you unlock; challenges count: nothing about play, every bit of which is free), Google's button → `UI_SIGN_IN`, a status line "Signing in…" or the
`ACCOUNT_STATUS` error; it closes on a `PROFILE` whose `kind` is `account` and toasts "Signed in as
{name}. Your progress is saved."), `challenges` (menu; v4, `panelChallenges.js`, `challenges.css`; **its code is a chunk of its own** as Profile's (firstrun-2: `LAZY_PANELS`, out of the first load, tests/build-size and tests/uishell-lazy-panels; its sheet stays in the first load, imported by the shell, since the Private room, also lazy, is styled by it too), fetched while a match loads, **once Home has settled** (review: `HOME_WARM_MS` 2 s after Home shows, then in the browser's idle time; every lazy panel, so a press on Home never waits) and the first time it is asked for; **PLAY drops a panel still on its way** (`closeAll`: a slow Private room never opens over "Finding match"): a small dialog, "CHALLENGES", then today's challenges (at most three) and, when the server has them, this week's, each group headed by its name ("Today", "This week") and when it resets ("Resets in 11h 56m", "Ends in 3d 4h", `challengeGroups`); a row a challenge: the name, "N / M" (or a brass check mark and "Done"), "+XP" in the accent and a 3 u bar under the row, its progress (never a checkbox: an empty square read as something to tick, polish 1); under today's three **the daily set** (`.sh-chl__set`, progression 2026-11-29, `dailySet`): "ALL THREE" in brass caps on a brass hairline, "N to go" or the check and "Done", and "+1,000 XP" (`DAILY_SET_XP`), never in the week's group; without a profile one line, "Challenges show up once the server answers."; nothing to press but the ✕ (Esc, pad B)), `room` (menu; v4, `panelRoom.js`, **a chunk of its own** as Challenges' (firstrun-2: `LAZY_PANELS`, out of the first load; its sheet, `challenges.css`, stays in it), fetched as Challenges' is (a match loading, Home settled, the first ask): a small dialog, "PRIVATE ROOM": **CREATE ROOM**, the dialog's one filled button (`UI_CREATE_ROOM` with `settings: {mode: 'rise'}`: a new private room plays Rise, the game's main mode, until its host picks another in the lobby; 2026-11-24), then "Or join with a code", a code field (five characters, `cleanRoomCode` as typed) and JOIN (enabled for a whole code; Enter in the field joins: `UI_JOIN_ROOM`); both carry the saved callsign, else the profile's, else a generated one that is saved (`UI_SET_SETTING`); both wait for the server ("Waiting for the server.", "Rooms need a server." offline) and, 3000 ms, for the answer to the last request; a short code says "Room codes are 5 characters."; a refusal (`joinFieldError`) marks the field, writes the note and toasts (`menuJoin.js`); Up / Down walk CREATE ROOM, the field and JOIN (out of the field too), Esc and pad B close; it opens on CREATE ROOM), `modes` (menu; v4, `panelModes.js`, `modes.css`; **a chunk of its own** as Challenges' (2026-12-07: `LAZY_PANELS.modes`, out of the first load; its sheet, `modes.css`, stays in it), fetched as Challenges' is (a match loading, Home settled, the first ask): a dialog, "GAME MODE" over "Choose your mode": one big card per mode (RISE, TEAM DEATHMATCH, FREE FOR ALL, GUN GAME, KILL CONFIRMED), each with the mode's mark, its name, its rule and one line of it; the chosen one is lit; a press on a card chooses it (the browser remembers it, `unkneel.homeMode`, and PLAY's tag behind follows at once); the foot's PLAY plays the chosen mode (`UI_QUICK_PLAY` with the mode); Up and Down walk the cards; Esc closes; without a server the foot's PLAY is disabled).
Profile and Loadout are full-screen pages (`frame.js` `ground()` under their own v3 column): a key-art plate (`PANEL_PLATES`, `model.js`) under them, which over a running match
(`data-ground="match"`, from `panelGround(state)`, stamped on each panel when it mounts, so a page still
fading out keeps its own) gives way to the match behind a dark scrim, except the Loadout plate, which is
opaque everywhere. Settings and Controls (v3, `gentle.js`) stand on the scene under their own light veil (a
left-to-right gradient, dark behind the column): over a match the match itself; elsewhere their own
ground, the map the screen under them was showing (`settingsModel.groundMap`: the lobby's map, or the map
the menu flies this visit), its flyover fading in over the frame the screen's own flyover was showing as
the page opened (drawn once into the ground's hold canvas, at most 960 wide, and hidden once the page's
flyover covers it), so opening the page never cuts to black while its file starts; with no flyover
playing under it, from a dark ground (its key art only where no loop will play); the screen's own loop
pauses under them (`COVERING_PANELS`). Join, sign-in and unlock
are small centred dialogs; the pause menu stands on the match itself (above). Every dialog and page is capped to the viewport (`min-height: 0` on the dialog so `max-height: 100%` can win). The scrolling region of a small dialog, its body, is `.sh-scroll` (Settings and Controls scroll their rows in their own window, which fills the column down to the tip, above; Profile and Loadout fit the screen, and below 1000 px wide scroll as one column): the body scrolls, a 2px hairline scrollbar, and a bottom fade only while `.is-more` (more content sits below), so the last row is whole at the end. Neither uses `backdrop-filter`.
Every open / close emits `UI_PANEL_CHANGED {panel, blocking}`. A respawn after a death
(`LOCAL_SPAWNED` after a `LOCAL_DIED`) closes every panel when the loadout board is among them, so does the pre-round turning live, and closing the board while dead closes every panel too (`closesOnSpawn`, `closesOnLive`, `closeScope` in model.js; 9.12). Closing the last panel during a match emits
`UI_REQUEST_POINTER_LOCK` when the close came from a click or key press and, while a panel is
open over a match, `ctx.engine.screenFx.setBlur(1)` is allowed, except under the pause menu, Settings and Controls (`model.panelBackdrop(panel)`: those three have neither the shell's scrim nor the blur, so the match stays clearly in view; every other panel has both) (the shell's one engine call; it also
reads `ctx.engine.getQuality()` for the loadout stage's caps). Whenever its root screen changes the
shell also calls `ctx.engine.setWorldVisible(worldVisibleUnder(screen))` (`shared/screens.js`): the
opaque screens (menu, lobby, loading, postmatch) hide the world, no screen (a match) and the
disconnected overlay show it, and panels never change it. `dispose` shows it again.

Pointer lock after RESUME (7.7, v5, 2026-11-22): Chrome refuses a new pointer lock for a fixed time after the player leaves one with Esc. Measured headed with a real OS-level Esc (SendKeys, the window focused once, only trials where the lock dropped within 30 ms of the Esc): refused up to 1235-1250 ms after the Esc, granted from 1253-1283 ms (7 trials), the page seeing the lock go 2-22 ms after the Esc; the press's user activation was still active at every try. The v4 retry chain (a raw then a plain request on every press, refused, a retry at 1100 ms, refused, another at 1350) closed the pause at once, so `CLICK TO RESUME` came up over the match and a second click was needed at 0.2 and 0.5 s (control at 1.36-1.45 s); even at 2 s the prompt flashed between the pause closing and the lock. Now (7.7) a RESUME press inside `LOCK_COOLDOWN_MS` (1300, from the page seeing the lock go) sends nothing until it is over, then one request; **the pause stays up meanwhile**: `shell.closePanel(true)` on the pause (RESUME clicked, or Enter / Space on it), the last panel, in a match, with keyboard and mouse driving and the pointer free (not autoplay), keeps the pause up, RESUME reading "Resuming…" (`setResuming`), and asks `input.requestPointerLock()` once; held, it closes the pause (`closePanel(false)`: nothing is asked again); refused or dropped, the pause stays with RESUME ready and focused. Touch, a pad, autoplay and a lock already held close it at once, as any panel. (Measured after, same protocol: one click and one request at 0.2, 0.5, 1 and 2 s after the Esc, 5 of 5 each; control at 1.31-1.36 s for the first three (the cooldown's end), 2.11-2.18 s at 2 s (the click about 70 ms before); no prompt, the pause never gone before the lock, no shot. In the first after run one 2 s trial failed: its six requests were all refused with `WrongDocumentError` (most likely the window had lost the focus to another app; the foreground was not logged in that run, and a rerun logging it was 5 of 5), and the pause stayed up with RESUME ready, as above. On the final build, re-clicking "Resuming…" 600 ms after the first click: still one request, control at 1.32-1.34 s, 3 of 3. Esc on the pause carries no user activation (Chrome 158: `navigator.userActivation.isActive` false in its keydown after 5 s idle; true for Enter and Space), so it asks for no lock: RESUME reads "Click to resume" instead.) And **into a match**: when the app state enters `preround` or `live` from outside a match (the loading screen) with keyboard and mouse driving, no panel up and `navigator.userActivation.isActive` (the press of PLAY or PLAY AGAIN is still a fresh activation: a quick load), input asks for the lock itself, so Home to control is one click; after a slower load the HUD's one "Click to play" does it once the round is live.

Keys and pause (the rules of 7.7, from the shell's side):

- `pause` is **opened** by `POINTER_LOCK {locked:false}` (only when the app state is `preround` /
  `live`, no panel is open, chat is closed, and neither `params.nohud` nor `params.autoplay` is
  set) and by `INPUT_ACTION {action:'pause', down:true}`. Opening is idempotent; neither event
  ever closes anything. `core` emits `POINTER_LOCK` only for a real change of the lock (7.7), so
  the shell keeps no "was locked" state of its own, and a re-lock that the browser refuses right
  after RESUME does not bring the pause menu back.
- Panels are **closed** by the shell's own `keydown` handler for Esc (registered on its layers
  while a screen or panel is shown): it closes the top panel and calls `preventDefault()` +
  `stopPropagation()`, so `core` never sees that key (Esc on the pause as the last panel, with
  keyboard and mouse and the pointer free, closes nothing and asks for no lock: Esc is no user
  activation, so the lock could be refused; RESUME takes the focus and reads "Click to resume", and
  Enter, Space or a click on it resume, 9.12). It ignores an Esc that arrives within
  150 ms after `pause` was opened by a `POINTER_LOCK` event (some browsers deliver the Esc that
  released the lock as a key event too; it must not close the menu it just opened), and an
  auto-repeated Esc (`event.repeat`, a held key) once a panel's own Esc handler has passed on
  it: the first press opened or closed a panel, the repeat closes nothing. The shell
  does not react to `INPUT_ACTION` other than `pause` (`loadout` belongs to the HUD, which emits
  `UI_OPEN_PANEL`).
- Text fields call `stopPropagation()` on `keydown` / `keyup` after handling Enter / Esc
  themselves (10.4).
- The Quality row of Settings says how far a picked preset is (`ui/shell/presetState.js`): "Preparing… 40%"
  from `engine.getQuality().pending` / `.progress` (9.4), in its control before the options (they keep their
  place; nothing else on the page changes), refreshed every frame the page is open; "Ready" for 2 s once
  the picked preset is in force; nothing otherwise, and nothing when a later pick replaces it or the
  preset in force is picked back. Leaving Settings while a preset is prepared leaves a toast that it
  switches on by itself; the preparation goes on and blocks nothing.
- The HUD lays the scoreboard out once, hidden, in `onMatchStart` (behind the loading screen): its
  first hold only shows it (its first style and layout took up to 64 ms there).
- The pause menu and the Loadout board are built, styled and laid out once a session before its first open: on the first
  `APP_STATE` `loading` (or `preround`) the shell attaches each view to its panel layer hidden
  (`visibility: hidden`) and inert, reads its layout once and takes it out again as it was
  (`ui/shell/warm.js` warmLayout). Built on the press, the first Esc of a session was a 70-85 ms
  frame on an Intel HD 4000 (30 ms of it forced layout, with the view's first style and fonts);
  warmed behind the loading screen it is the match's own frame (measured 50 ms against 84).
- The pause menu fits a phone held sideways (`pause.css`, tests/ux-pause). Under 500 px of height
  its spacing tightens (the rows 32 u instead of 42, the sub line goes), and when the screen is also at least
  560 px wide it becomes two columns: the titles and the match state on the left, the whole menu
  (RESUME to LEAVE MATCH) on the right behind a hairline, which alone
  scrolls if the screen is shorter still. RESUME and LEAVE MATCH are both on the first screen down
  to 568 x 320. While touch drives (`<html data-input="touch">`, 7.7) the `[ESC] RESUME` hint and
  its foot are not shown.
- Toasts belong to their screen: every toast goes through `notices.js`, and a root screen change (a
  different screen, or none, for a new app state) clears the toasts already up, so a lobby notice
  does not follow the player into the match. A toast raised in the same turn as the change (a kick
  and the state change it causes, in either order) stays. The clearing needs `toasts.clear()`.
- `LEAVE MATCH` (pause), MAIN MENU / LEAVE ROOM (post-match) and LEAVE ROOM (lobby) emit `UI_LEAVE_ROOM`;
  the app then goes to the menu through `MATCH_CLOSED` / `ROOM_LEFT` (8.6).
- The lobby screen shows MATCH IN PROGRESS ("Your room is playing. You join its match in a moment.")
  instead of the START / settings controls while `getRoom().phase === 'match'` and `getMatch() === null`:
  only for the moment between a `roomState` and the `matchStart` behind it (4.2: a player back in the
  room is always in its match).
- The settings panel's Quality line says that detail changes at the next map load (texture and
  baked-light detail, 9.4), and its RESET restores settings and keys but keeps the callsign and
  loadout (8.6), and says so.

Toasts in `#layer-overlay` for `TOAST`, `NET_ERROR`, `HOST_CHANGED {isYou}`, `ROOM_LEFT {reason:'kicked'}` (each with its reason: `idle` says "Removed for inactivity.", true of a match and of a lobby nobody touched). The idle kick's countdown (`IDLE_WARNING`, `idleNotice.js`) is one line of its own at the top centre of `#layer-overlay`, over every panel (the Pause and the loadout board count as idle by the server's one rule): "You'll be removed for inactivity in 15 s. Move to stay.", in whole seconds (never under 1), its text changing once a second (never a toast a second); a screen reader hears it once (a polite status whose one sentence, "…in 15 seconds. Move to stay.", is set when the warning comes; the ticking count is hidden from it); lifted by `ms: 0`, and gone when the app leaves `preround` / `live` or the room is left. Profile (polish 1): after Enter saves a callsign, one quiet line under the title says "Callsign saved" (the hint ink, gone after 2.4 s); its action lines (Change callsign, Sign out, Sign in) are not tabs, so focused (a key, or the mouse over one) they show their wash but never the brass tick, which stays on the tab of the page on show. A long callsign stands whole: its title is scaled down as a whole to its column (`callsignFit`, `zoom` from `--sh-name-fit`, measured once per name and again on every `RESIZE`, a pixel spare, never under 0.4 of the title size), never cut to "OPERATOR-21…". A join refusal (`ROOM_NOT_FOUND`, `ROOM_FULL`, `NAME_INVALID`) also marks the code on the menu join row and the note on the join panel with the server's message (`joinFieldError`), beside that toast.

Reads: `ctx.game` getters (room, match, result, loadout; the local state for the Settings HUD preview), `ctx.settings.get`,
`ctx.net.getStatus/getPing`, `ctx.input.getBindings`, `ctx.app.getState`, `ctx.params` (`room`,
`nohud`, `autoplay`, `debug`), `ctx.engine.getQuality`, `ctx.weaponModels`. Emits: every `UI_*` except `UI_CHAT_OPEN`. Fully keyboard navigable (Tab /
Shift+Tab / Enter / Esc / arrows in lists), focus ring visible, `UI_SOUND` on hover / click. A click's sound (`sounds.js`: the control's `data-sound`, else `click`, read once the control's own handlers have run) plays **exactly once per press** when the control was enabled as the press began (polish 3: noted in the capture phase), so PLAY, a mode label and PLAY AGAIN, which disable themselves in their own handler, still say `confirm`; a control disabled before the press says nothing. A pressed tile (`.sh-tile:active`, not disabled) sits 1 u lower, as PLAY does, with a 160 ms transform transition (polish 3).

Micro-interactions, pass 2 (polish 4, 2026-11-26; feedback only on what the player already does, nothing new to read or press, transform and opacity only, no motion under reduced motion while the sounds stay; tests/uishell-polish-4 and the screens' own files):
- **Hover:** `data-sound="none"` silences a control's click only (its own handler says what the press did: an Arsenal card's equip, a tab, a finish, a Settings slider's tick); its hover ticks as every control's does, a mouse's or a pen's (a finger has no hover: a `pointerover` whose `pointerType` is `touch` says nothing, so a tap says its control's own sound alone). A press's sound is read from the control the press began on (noted in the capture phase), so a handler that repaints the element pressed (a key cap starting a wait: it said nothing in Chrome) still says it, once.
- **Pressed** (`:active`): a text line of the Pause, Settings or the lobby (`.sh-pause__item`, `.sh-gentle__item`, `.sh-lobby__item`; of a row, `.sh-gentle__row` or the lobby's `.sh-set`, its label alone, so a dragged slider keeps its value bright) dims to 0.72 opacity and nothing moves; the Arsenal's cards, tabs and finish swatches, Profile's unlock tiles and the leave question's LEAVE and STAY sit 1 u lower, as a tile does, with a 160 ms transform transition (1 ms under reduced motion, as the tile's), never one that is `aria-disabled` (a shut tab, a locked finish or tile); so does the death card's loadout button, by `--hud-px` (9.13).
- **Esc** (a pad's B) answering the leave question (STAY: the Pause's LEAVE MATCH, the lobby's LEAVE ROOM) or closing the lobby's match setup says `back`, as Esc closing a panel does (a click on STAY still says `click`).
- **The Pause** opens with the UI `toggle` when the match opens it (`openPause`: the lock lost, the pause key), never when a page closes back onto it.
- **Fade-ins:** the leave question (`.sh-confirm`) and the lobby's match setup come in on Settings' level fade (`sh-gentle-in`, 220 ms: opacity and a 4 u lift); a lobby chat line that comes while the lobby shows fades in (`is-new`, `sh-gentle-fade`: opacity only, so the log's scroll is read where the line stands); the screen is taken out of the page and put back, so `is-new` goes from every line when it shows again and no line fades twice.
- **Lobby chat:** Enter sending a line says `confirm`, as the match's chat does; the send key cap says `confirm` when it sent one, else `click`.
- **Controls** (the page and Settings' category): a key, mouse button or wheel bound says `confirm` and its new cap settles in (opacity from 0.35, `--bl-dur-base` on `--bl-ease`, once: `is-set` on that cap, gone when the row is painted again); a reserved key says `error` ("That key is reserved."); Backspace or Delete clearing a key (waited for or selected) says `click`; Esc stopping a wait says `back` (the page's, as before; the tip's Cancel and Clear say their own, once). A mouse button bound takes the rest of its press with it: until the next key or button press (its `pointerdown`, `mousedown` or `keydown`: the tip cancels its own `pointerdown`, after which a browser sends no `mousedown`), the window swallows the `click`, `auxclick` and `contextmenu` that press brings (Chrome on Windows opens the context menu after a right button's release, when the wait's own guard is already gone; a pad's untrusted click, detail 0, is never swallowed), and hiding the page drops the guard.
- **Settings:** a picked option's underline (`.sh-gentle__opt.is-pick::after`) draws on from the left (scaleX 0 to 1, `--bl-dur-base` on `--bl-ease`) when the pick changes (`is-draw`, on the option a change picked, never on a first paint; cleared when a level is shown, so opening a category draws nothing); the reset mark's press says one `click` (the mark's `data-sound` is `none`: the reset says it, as Backspace and pad Y do).
- **Profile** (its own chunk): a press on a locked or held unlock tile says `error`, an equip `confirm` (the tile's `data-sound`, set in its handler).
- **Private room:** CREATE ROOM is `is-busy` (disabled, its colour kept) while its request is on its way, never the grey of "Waiting for the server".
- **Join room** (a share link): a press with no callsign says `error` alone, never `confirm` with it (the button's `data-sound`, set in its handler); Enter in the field the same.

**The report's board says what its numbers count.** Kill Confirmed scores by *confirms* (the dog
tags taken), not by kills (6.4), and the board said so nowhere: the owner read a team total of 40
beside a player's 58 kills as broken math. The head of each team now carries the word `CONFIRMS`
beside its number, the rows carry a `C` (confirms) column, and the team's total is the sum of its
rows' confirms. The other modes are unchanged (the total is the kills).

**The medal reel says what each streak counts.** The game counts two streaks and their names read
alike: the window one (kills within 4 s of each other: DOUBLE KILL, TRIPLE KILL, QUAD KILL,
MASSACRE) and the life one (kills in one life: the ladder). Each of those medals carries its
definition under it in the reel; the other medals' names stand on their own.

### 9.13 hud — `ctx.hud`

```js
setVisible(visible: boolean)       // false with ?nohud=1
```

Mounted in `#layer-hud`, shown only in `preround` and `live`. DOM writes happen only when a value
changes. The look is the clean HUD the owner approved on 2026-11-20 (`unkneel-mockups/clean-2026-11-20/hud.html`):
small and edge-hugging, no plates and no key caps (a key is a hint, "[R] RELOAD": the key in brackets, capitals, as every
key hint of the game outside Settings and Controls shows one, "[ESC] BACK"; a key removed in Controls shows no cap at all, never "[—]": the line says the action alone), text and 1 px lines in one off-white (`--hud-text`, #eceae6) at
a few strengths, one muted brass accent (`--hud-accent`, #c9a66b) for warnings (low and no ammo, a winded
stamina line, a high ping), as the kicker of the occasional card (the controls card, the challenge toast) and as the 1 px line under your own kill in the feed (polish 3), the team
colours muted (`--hud-friend` #9fb6cc, `--hud-foe` #cf8f84; `--hud-foe-hit` #d8574a for a kill, incoming damage and
low health); no teal anywhere in the HUD. These are the HUD's own custom properties on `.hud-root` (10.2 stays the
shell's). A soft radial shading in the four corners (`.hud-scrim`, static) is what the corner clusters
stand on; the top centre stands on none (polish 5, 2026-11-26: its soft dark ovals, behind the score and under the
team names and the bearing, read as smudges on a bright sky): the scores carry an outline instead
(`--hud-outline`, a 1 px edge, a 2 px one and a 1 px drop: no halo wider than 2 px), the clock the outline and
`--hud-shadow`, and the team names (with `--hud-shadow`), the goal line and the bearing each stand on a small
sharp chip that hugs them (one flat `rgba(8, 10, 12, 0.7)`, no soft edge: a unit above and below and five
beside, given back by the margins so nothing moves, none while the text is empty; the bearing's below). Measured
against each text's box (WCAG, the box's median colour) on Drydock's brightest sky and Sandhaven at noon, low
quality: the names 3.6-5.9:1 under the old ovals, 5.1-7.7:1 on the 0.7 chips; the goal line 4.1-5.7:1 before,
6.2-7.5:1 on its chip (review of polish 5: the 0.5 chip and an outlined goal line read worse than the ovals). The
clock's fill against the sky is 2.7-6.3:1 (6.5-10.8:1 on the old oval); its outline carries it. Text shadows (`--hud-shadow`, a 1 px edge and a 2 px drop, or the outline) only on text that does not tick: labels, names,
the kill feed, the popup lines, and the match clock (it changes once a second, so its edge repaints once a second; without
it the 28 px clock is lost on the brightest Drydock sky); the ticking numbers (the magazine, health, the ping, the bearing,
the countdowns, the practice tally's counts) and every box around them have none, and stand on static shade (the corner
shading, a chip, a band from the edge). The status line (announcements) is one compact line right under the top stack (score, compass,
bearing; `top` 124 u, so the two never meet at any HUD size), as a shooter's HUD says the lead: label-size
type, the title and a short second half on one line ("MATCH LIVE ▪ FIRST TO 50 KILLS"), its own width (at
most 420 u) on a soft backing no wider than the words, and it ends in the upper third, far above the aim
point (polish 1, 2026-11-22: the old 760 u band at 18.5 % of the height covered the top-centre sightline).
A timed line stays `LINE_MS` (2 s) at most and one shows at a time: newer news of the same kind (the lead
changed again) replaces it at once, another kind waits its turn (`QUEUE_MAX` 2 routine lines wait, the
oldest pushed out first; one that waited `STALE_MS`, 5 s, is dropped, never shown late). The time-critical
lines (`PRIORITY_KINDS`: "Ten seconds", a side close to victory) show at once over whatever is up, which
waits at the front, and are never dropped, by overflow or by age; "Waiting for players" is held through `LOADING` and
never waits behind one. A tie reads "SCORES TIED". Faces come from the font tokens, the canvases' too (read once at bake
with `cssVar`), so a font swap is one line. Top centre the score (each side's name in its muted colour beside its
number, over a hairline that fills toward the clock; the clock and the goal between them) and under it the compass
(bearings over ticks every 5 degrees, taller every 15, numbers every 15 and the eight points by name, faded at both
ends, a thin pin over the bearing readout, which ticks and so stands on a small static chip instead of a
shadow: `.hud-compass::before`, a flat dark rectangle 34 x 16 u hugging the three figures, no soft edge); top left the minimap, a small dark square (140 px at scale 1) with the zone named in its 22 px foot, the dial's
circle (you, the range ring, the blips, the north badge; 30 m to its edge) standing above the foot so the name never
covers anything live;
top right the ping and the kill feed (bare lines, names in the muted colours, your own name in full ink; at most
420 px wide and never past the score, `min(420, 50% - 218)` in `--hud-px`, long names ellipsized); bottom left
"72 HEALTH" over a 2 px line with the damage ghost in muted red; bottom right the weapon's silhouette, name and fire
mode over "23 / 90" and the grenades with their keys as quiet letters. Under the crosshair a quiet score popup ("+100"
over "ELIMINATED BRANDT"), under the damage ring: the ring is 112 px out on the canvas scale (118 with a heavy hit's
second stroke, `damage.js` `DAMAGE_RING`), the hint line inside it (52 to 74 out), and the popup (126 out) and the
medal line (152 out, above) outside it, each placed in `--hud-px0` or `--hud-px`, whichever is further out, so no HUD
size puts words on the ring. The death card and the scoreboard are v3 "gentle" (owner-approved 2026-11-20): no
plate. The death card stands on a low scrim that rises from the foot (0.88 at the bottom edge to none at 46% of the
height), three columns of type over a hairline (who and with what, their health, the respawn countdown, each figure
over its own hairline with a 2 u fill; a frag or knife kill names its cause "Frag" or "Knife", the loadout's words), then "[key] Change loadout" (a framed button with the identity notch, 10.3, brass under the pointer: the door to the Arsenal Board) and the next life's kit; the killer's name is its
only colour; the chat stays over its scrim (`.hud-chat` z-index 1 inside the fade layer, which isolates its stacking so nothing in it climbs over the scoreboard, the resume prompt or the touch layer). The scoreboard stands on one even scrim over the match (0.74), the rest of the HUD steps back while it is
held (`.hud-fade` and everything in it hidden, `!important`: a part that shows itself with `visibility: visible`, the death card, the status line, a medal, a hint, would beat a hidden parent), and it is type on hairlines from 116 u down: the map and mode, the
score line (your team's name and score in the muted friendly colour first, then theirs in the hostile one; team
modes only), the limit and the clock, then the tables (`#`, operator with Host / Bot, K, D, A, score, ping), your own
row in full ink over a faint wash with the one brass tick at its left, the room code and the operator count at the
foot (no code in a newcomer's guided match, `MatchInfo.guided`: nobody joins it by code). No drop shadow, no glass.

**HUD size** (setting `hudSize`, 9.1; Settings > HUD): every HUD length is a value at 1366 x 768 times
`--hud-px` = 1 px x `--hud-k` (the canvas scale, `hudScaleFor`: 1 up to 1500 x 900, 1.2 at 1080p, 2.4 at 4K) x
`--hud-size` (Small 0.85, Medium 1, Large 1.2). The crosshair, the hit marker, the damage arcs and the scope stay on
`--hud-px0` (the canvas scale alone: the crosshair has its own size settings). `init` reads the setting and a
`SETTINGS_CHANGED {key:'hudSize'}` writes `--hud-size` once; the minimap and the compass rebake at the new size
(`S.u` = `S.k` x size). Nothing is measured per frame; a change is one relayout of the HUD. The HUD steps back behind
the Settings page over a match (below); the page draws the HUD's corners in place at the chosen size while HUD is open (9.12), and the HUD itself takes the new size when the page closes. Medium, the default, is the drawn size of the Archivo HUD (10.2): the magazine
46, the other numerals (health, the scores, the clock, a countdown, the killer's name) 28, names 14 and labels 12 px at 1366 x 768
(55.2, 33.6, 16.8 and 14.4 at 1080p); no text under 12 px at Medium from 1366 x 768 up. Small and a window under 1024 x 600 shrink the type with the boxes it sits in. The touch buttons keep their own
size setting; the HUD's text under touch follows the HUD size.

While a panel is open over the match (`UI_PANEL_CHANGED` with a panel; the pause menu, a page opened from it) the HUD
steps back: `.hud-root.is-behind`, an opacity fade like `is-hidden`, cleared when the last panel closes and at
`onMatchStart`. Elements and their sources:

| Element | Source |
|---|---|
| Scope overlay (first child of the layer; no opacity of its own). A body at `scopeAlpha(getScopeOverlay(), aim feel)` opacity (`S.lens`: the overlay itself in Classic; the top cluster fades by `1 − S.lens`) holds, in order: a **veil** (clear inside the lens, `rgba(0,0,0,--hud-veil)` outside; `--hud-veil` is `scopeSurround`, clamped to `SCOPE_SURROUND`, default 0.8 (`SCOPE_SURROUND.def`, the darkest: around the lens the world is unzoomed), written at init and on its `SETTINGS_CHANGED`), the **vignette** (the eye-box shadow, solid black from the lens edge, clipped to the lens so nothing shows beyond; it stays dark under sway), a **housing ring** on the lens edge (3 px × `--hud-k` dark outside, a 1 px glint inside), the **reticle** (clipped to the lens) and the **zoom readout** `${zoom}×` by the ring's lower right; a full-screen black **blink** sits over the body. The veil hole and the ring are fixed and concentric with the engine's scope lens: radius `round(canvasHeight × SCOPE_LENS)` (the same rounding as `lensRadius`), so they meet it exactly at every size. **Reticle**: always at the exact centre of the canvas, never offset (the bullet leaves along the cmd angles, i.e. through the screen centre, and the Longbow has no ADS spread). Veil, ring and reticle never move (but a lean turns the reticle about the centre by the camera roll `leanRoll(LocalView.lean)`, so its wires stay on the rolled lens picture; written in tenths of a degree, only when that changes; veil, ring and vignette are circles about the lens centre and need no turn); only the **vignette** sways, translated by `px = tan(sway) / tan(LocalView.scopeFov / 2) × canvasHeight / 2` per axis (the sway is seen at the lens picture's FOV), clamped to ±4% of the canvas height. The **blink** is `scopeBlink(overlay, aim feel)`: in Classic `0.9 × (1 − |2 × overlay − 1|)`, peaking at overlay 0.5, where the viewmodel hides its rig, so the swap from the 3D rifle to the lens never pops; Steady has none (its lens is opaque by then, 7.6). The **readout** shows at full opacity for 1.2 s, then fades over 0.25 s; it re-arms when the overlay rises from 0 and on every zoom change while scoped, and stays hidden at zoom 0 | `getScopeOverlay()` and setting `aimFeel` (body opacity, blink); `getScopeZoom()` (readout); `LocalView.lean` (reticle roll); setting `scopeSurround` (veil); `ctx.viewmodel?.getSway()` (radians) and `LocalView.scopeFov` (else `LocalView.fov`) for the vignette offset |
| Health bar + damage flash | `LocalView.health`, `LOCAL_DAMAGED` |
| Stamina bar under health, shown only when not full (fades out 450 ms after the pool fills; amber while winded; hidden while dead) | `getLocalState()` (`stamina`, `winded`) |
| Ammo `mag / reserve`, weapon name, fire mode. **The corner reads over any world** (firstrun-2, polish 7: "KR-7 AUTO", "1 [G] 2 [F]" and the weapon list faded into Sandhaven's sand): its name line, ammo line, grenade line, the weapon list's rows and the LOW AMMO / NO AMMO caps over the counter each stand on a small sharp chip of shade that hugs them, the score names' (`rgba(8, 10, 12, 0.78)`, static, its padding given back by its margin), and its quiet words (the fire mode, `/ reserve`, the other weapons, the grenade keys) take the second ink `--hud-text-2`, never the third. Every label in the first and second inks and the brass caps is at least 4.5:1 over any world, white included (computed in tests/hud-widgets: the second ink 5.4:1 over white, the brass 4.5:1; over the brightest noon sand measured in coldeyes-4 051, `201, 183, 147`, 6.5:1 and 5.7:1); measured per pixel on Training at 1280 × 720 and 907 × 510 (harness hudcheck: Sandhaven's West Yard looking down, 7.1:1 at worst, was 1.7; Drydock looking up, 8.1:1, was 3.0; both duller than noon sand). Not raised: the red of an empty magazine, a state colour (2.7:1 over white, 3.4:1 over noon sand; the 0 is large type), and a spent grenade, dimmed as disabled. **Low ammo** and **no ammo** are small tracked caps directly above that counter (not under the crosshair); the no-ammo words use the brass `--hud-accent`. With the knife out they are off, like the other ammo hints. The counter's refill pulse (a 200 ms scale from 1.08, transform only) also plays once when the low state turns on (polish 3), never again while it stays on, and once when `RESUPPLY` says the local player took an ammo box (6.4a) | `getLocalState()` (`ammo`, `reserve`, `weapons`, `slot`), `heldGunDef(state)` → `name / fireModeLabel`. With the knife out (`slot === KNIFE_SLOT`) the cluster stays (carried guns, equipment) with `MELEE.name`, no fire mode and no counts, and the ammo hints (reloading, `RELOAD`, no ammo, low ammo) are off; the cook meter and spawn protection still show |
| Equipment counts | `lethalCount`, `tacticalCount`, `tactical` |
| Crosshair (figure from `crosshairStyle`, Auto = per weapon class, and the other `crosshair*` settings; dynamic gap = projected spread, else the base gap `crosshairGap`; the knife is always a centre dot in the player's colour; hidden while aiming, sprinting, dead, or scoped; red on an enemy, the knife dot included). It is the shared `.bl-xhair` component, styled from `crosshairVars`; the vars are written only at init and on a `SETTINGS_CHANGED` for a `crosshair*` key | `getSpread()` → pixels via `tan(spread) / tan(vfov / 2) × canvasHeight / 2`, `LocalView.adsProgress`, `getCrosshairTarget()`, settings `crosshair*` (`shared/crosshair.js`) |
| Hitmarker (colour from `crosshairHitColor`; red when `fatal`; distinct for `headshot`) | `HIT_DEALT`, setting `crosshairHitColor` |
| Damage direction arcs | `LOCAL_DAMAGED` (`sx, sz` vs. the current view yaw, re-evaluated each frame for 1.5 s) |
| Minimap (rotating with the view, north marker) | walls / blocks / props from `ctx.mapDef.solids` (baked once per `WORLD_LOADED` to a canvas), zones, `LocalView`, teammates from `getRemotePlayers()` always, enemies for `MINIMAP_FIRE_PING` s after their `REMOTE_FIRE` or while `isSweepActive()`; the MOST WANTED enemy (`getMostWanted()`) in the brass (`--hud-accent`), its diamond 1.2 times, pinged where its view stands every `BOUNTY.PING_EVERY` (4) s of server time (`floor(getServerTime() / 4000)`: the same instant on every screen; a new holder at once; never while `PFLAG.DOWNED`: RISE's fairness rule, 6.4; never a teammate), the ping `MINIMAP_FIRE_PING` long and a double ring; the minimap sets that ping in the frame that draws it (a software renderer's multi-second frame lost one set after the draw) |
| Touch controls (during a match while touch is enabled; hidden while dead, while a blocking panel is open, and while chat is open): floating joystick, drag-look zone and action buttons; the weapon cluster sits at bottom centre | `ctx.input` touch methods; sizes and opacity from settings |
| Compass strip + bearing | `LocalView.yaw` (2.1) |
| Score header + timer | `getTeamScores()`, `getMatch()`, `getPhaseTimeLeft()`; FFA and Gun Game: own kills vs. the leader. Gun Game's limit line is the rung, `N / 11 · NEXT: NAME` (the knife rung says `NEXT: WIN`), from the held weapon while alive and from the local player's `GUN_RUNG` while dead (another player's rung is ignored). The string is kept and rewritten only when that rung changes. Kill Confirmed's limit line is `First to N confirms`; Team Deathmatch, Free-For-All and Rise say `First to N kills` (polish 3: one word for the score everywhere a player reads it, a finish is a kill: the HUD, the lobby, the loading screen and the report). Offline (Practice): "Targets down" (own kills) next to "Practice range", no opposing side |
| Killfeed with weapon glyphs (inline SVG silhouettes keyed by `CAUSE_IDS`). Six rows; three when `ctx.input.isTouchEnabled()`, and while the touch layer is up (`.hud-root.is-touch`) it sits under the scoreboard and pause buttons and left of the right-edge column (`top` and `right` from `--touch-scale`), so no line runs over a button. **A death with nobody else behind it** (one's own frag, a fall, the kill plane: no `killerId` or the victim's own) reads the player's name in its relation's colour, then the cause's glyph, no victim (firstrun-1: it read "dropped Operator-4287"); RISE's drop by one's own frag or a fall reads the same, quiet as a drop (`is-selfdrop`: the glyph, no words), its bleed-out "B bled out", and its own frag finishing it never says "finished". **Your own kill** (polish 3: `killerRelation` `self`, another player's death; a finish and a bleed-out credited to you are kills; RISE's drop and rise lines never) carries a 1 px hairline in the brass `--hud-accent` under its row (`.hud-feed__line`, `is-mine`), drawn in from the right with `scaleX` (0 to 1, 320 ms, transform only) when the row comes in and standing after it, never drawn again as the rows shift; a row repainted with another item inside the 320 ms (the list shifting) stops the draw running in it, so no line ever runs under another's row | `KILL`, `PLAYER_JOINED`, `PLAYER_LEFT` |
| Score popups (under the crosshair, quiet: the flurry's total in full ink over the lines that earned it, **each line with its own points** in full ink before its words in small tracked capitals, newest on top: "+100 ELIMINATED NAME" with "+25 HEADSHOT" under it (streaks: the popup stacks; the game sends the bonus first); 126 px under the centre, clear of the damage ring) | `SCORE_POPUP`. A `KILL` popup right after the local player's own `KILL` names the player it took: "Eliminated NAME" (`game` emits the `KILL` first); a headshot kill's headshot points are a line of their own (`HEADSHOT`). Kill Confirmed uses the same rows: "Kill confirmed" with +`SCORE.CONFIRM`, "Kill denied" with +`SCORE.DENY` |
| The medal stamp (`medals.js`, `hudMedals.css`; streaks, 6.4 Medals: **a chunk of its own**, `loadMedals()` at `MATCH_INCOMING` and `onMatchStart` of any match, never on the first screen) | `KILL`, `LOCAL_DIED`. A kill of yours that earned anything stamps under the score lines (214 out in `--hud-px0` or `--hud-px`, whichever is further: below the popup's last row): **one stamp at a time**, the best of the kill's medals and its life streak step (`killMedals`) in Archivo capitals by tier (common at the HUD's text size in white, skill the HUD's numeral size, rare the large size in the brass over the band, both figures at 62%), the rest as **chips** in one row under it ("HEADSHOT · LONGSHOT · REVENGE", at most `MAX_CHIPS` 3). A stamp of a higher tier replaces the one standing; a lower one joins its chips. It snaps in (`STAMP_IN_MS` 170, scale 1.28 → 1) and out (`STAMP_OUT_MS` 180) on transform and opacity alone and stands `STAMP_MS` (1.4 / 1.8 / 2.4 s by tier); under reduced motion it only fades. **A life-streak step says what it counts**: the count under it ("5 KILLS WITHOUT DYING", `streakLine`), because the ladder's names read like the kill medals' names and the two count different things. The killfeed's word of a life streak carries its count too ("RELENTLESS ×7"). **UNKNEELED** takes over from RISEN in the rise's one beat: it lands `RISE_HANDOFF_MS` (490 ms, `RISE_LIFT` 0.7 of `RISE_BEAT_MS`) after its kill, as RISEN starts lifting away above it, so RISEN goes up as UNKNEELED comes down below, with no dead air and no flash or duck of its own (they are the rise's); never a second stamp over RISEN's held word. A death clears it. **The killfeed**: a kill that earned a rare medal or a rare streak word carries that word after the victim (`.hud-feed__tag`, in the brass, for everyone: `feedTag`, through the feed's `addDecorator`), never UNKNEELED (RISE's own line "B UNKNEELED" says it). The crosshair's kill pulse is the crosshair's own (`killPulse`). |
| Status line / announcements, countdown, team splash (v4 pre-round: the team ("Team CROWN"), one rules line, the countdown, and `[L] LOADOUT` as one small hint (no "round": a team deathmatch has none); no mode-and-map kicker, no click-to-play). **A Rise match has no team splash** (firstmin-1: TEAM CROWN / FIRST TO 50 KILLS read as a plain team deathmatch): its start card stands there (the Rise row); the countdown and the loadout hint stay. **One line of status at a time** (firstmin-1): while the start card is up (`hud.cardUp`) the status line shows nothing: announcements wait their turn, and what the card held is news from the moment it goes (their age restarts then, since the card outlasts `STALE_MS`: a live join's side line, a lead), the first of it shown at once; MATCH LIVE is never said under it (the card names the mode and the goal), but a muted player's "Sound off" line still comes after it | `ANNOUNCE`, `COUNTDOWN`, `PHASE_CHANGED`, `SWEEP`; "WAITING FOR PLAYERS" while phase is `LOADING` (its title alone: its second half was clipped, "WAITING FOR PLAYE… · STARTS WHEN EVERYONE HAS LOAD…"; never in a guided match, where nobody else is loading, nor under the Rise start card); `SETTINGS_CHANGED` of `aimFeel` while the HUD shows (Settings, from the Pause): "Aim feel: Steady" / "Aim feel: Classic" for 1.5 s, newer news of its kind replacing it; the gun feel has no line (one feel, polish 5). **Sound** (2026-11-26): `SETTINGS_CHANGED` of `muted` while the HUD shows (the mute key, which has none by default since polish 3, or Settings > Sound): "Sound off · Turn it on in Settings" while the mute action has no key (the default; also where there are no bindings to ask), "Sound off · M to turn it on" with the player's own key when they bound one / "Sound on", 1.5 s; and a match going live while `muted` is set (from an earlier session) says the same "Sound off" line after "Match live": a muted game is never silent with nothing on screen to say why. **The master volume at zero is silence too** (the slider, or a stored setting): "Sound off · Turn it up in Settings" when the slider crosses zero, "Sound on" when it comes back, and a match going live with the master at zero says it after "Match live" - a silent game is never silent with nothing on screen to say why. Gun Game's splash says "Climb the ladder to the knife" and the match-live line says "First kill with the knife wins" (not a kill limit). Kill Confirmed's splash and match-live line say "First to N confirms". **Fullscreen** (the owner, 2026-12-07): a match going live while the page is not the whole screen says "Press F for fullscreen" once (9.1) |
| Spawn swap prompt (2026-11-28): a line of the weapon corner right over the name line (under the inventory strip, which shows only after a change of weapon), on the corner's chip of shade (the same rule: 4.5:1 over any world), while the spawn swap window is open in `LIVE` (never in the pre-round, which has its own loadout line): `[key] CHANGE LOADOUT · 5`, the seconds left counting down (one text write a second); the key as bound (unbound: "Change loadout from the pause menu"), read when it appears; hidden while touch drives (`.hud-root.is-touch`), like the pre-round's loadout line: the weapon cluster is at the bottom centre there, and the Pause's LOADOUT says "Applies now". Gone the frame the window closes (the first shot, throw or swing, damage, or the end of `SPAWN_SWAP_MS`). `weapon.js` | `getSpawnSwap()` |
| Hints under the crosshair: `RELOAD`, spawn protection, grenade cook meter. Low ammo and no ammo are the caps on the ammo block (the row above), same priority, same sources. One line at a time (`hints.js`): the cook meter; then the gun in the hands' magazine **when it is empty** (firstrun-2: no ammo with no rounds left; a gun coming up empty, its draw, says RELOADING, since the sim starts its reload as the draw ends, 5.3 rule 6, and a rise draws the primary as it was, 6.4; an empty one at rest `RELOAD`; its reload RELOADING), so a `0` never stands alone; then spawn protection (over a reload of a magazine that was not empty); then RELOADING and LOW AMMO. One message, the corner's cap or the line, never both (review: tests/hud-widgets walks 144 states). **None while CLICK TO PLAY is up** (firstrun-2: `S.resume`, the prompt's rule below; it stands on that spot, and nothing can be done before the click: coldeyes-4 had SPAWN PROTECTION across it on every Training entry). On the knees (RISE: no swap is possible) the no-ammo cap says "No ammo" alone, without its swap key and "Swap weapon": the Rise chunk marks `.hud-fade` `is-downed` while `getDownInfo()` (its rule is in `hudRise.css`, nothing of it on the first load) | `getLocalState()` (`ammo`, `spawnProt`, `equipPhase`, `cookTimer`) |
| Challenge toast (`progressToast.js`, under the minimap: the **progression lane**; with the level stamp **the lane chunk** `lane.js`, progression 2026-11-29: `import()`ed (`hud.loadLane`) with a session's first `CHALLENGE_TICK` or `LEVEL_UP`, which wait in `hud.ticksDue` / `hud.levelDue` meanwhile and are dropped with the match; both take the HUD's DOM helpers from `index.js`, so `util.js` stays in the HUD's first-load chunk): "Challenge" + label + `progress/target` + a thin bar for `TOAST_MS` (2400); a tick of the shown challenge updates it in place, others queue one at a time (at most two steps waiting: a burst never builds a line); `done` reads "Challenge complete" with `UI_SOUND complete`. **Never noisy** (progression, 2026-11-29, `toastWorthy`): a weekly shows only when done; a daily of at most `STEP_EVERY_MAX` (10) every step ("Get 8 headshot kills 2/8"); a longer one at each fifth of its target (25 kills: 5, 10, 15, 20) and when done. **The Daily set beat**: the server's `CHALLENGE_TICK { setComplete }` (6.7, sent only once the +1,000 is sure; never inferred from the profile) queues, after the challenge's own toast, "Daily set complete" · "All three done" · "+1,000 XP" (`DAILY_SET_XP`), the card in brass (a brass wash, title and count) on a full brass bar for `SET_MS` (3200), once a match, with **no sound**: only recorded sounds may play, and none is picked for it yet (the owner bans synthesised sounds, 2026-11-30; the challenge's own toast keeps main's `complete`). It waits while the level stamp holds the lane (`hud.laneUntil`; a toast it set aside comes back after it, silently); hidden while the scoreboard is held | `CHALLENGE_TICK`, `INPUT_ACTION scoreboard` |
| Level stamp (`levelStamp.js` + `hudLevel.css`, in the lane chunk `lane.js` with the toast: never on the first screen; a level that comes before the chunk waits in `hud.levelDue`; progression 2026-11-29): in the progression lane, for `STAMP_MS` (1500, progression review: brief and bold): the new level a size up from the HUD's large numeral (a static 1.5×) in a larger notched brass frame (78 px at the design size), beside it **LEVEL UP** (brass, tracked) over what that level unlocks (`levelUnlockLine`: its lead unlock in Home's order camo, card, slot, title, badge: "Crimson camo unlocked", "Loadout slot 2 unlocked"; no line for a level that unlocks nothing), a brass rule drawing along its foot; it enters from the left (opacity and 24 px, 260 ms) and the numeral settles from 1.15×; no flare; `UI_SOUND levelup` (the recorded sting) once per stamp, and no new sound until a recorded, licence-checked one is approved by ear (the owner, 2026-11-29). It waits while the Rise start card is up (`hud.cardUp`: their boxes meet at 821, 907 and 1280 px wide), then plays in full. Nothing over the crosshair: medals stand above it, score lines under it, RISE's UNKNEELED across the middle. It holds the lane (`hud.laneUntil`): the challenge toast steps aside and waits. A higher level meanwhile updates it in place; hidden while the scoreboard is held; `role="status"` | `LEVEL_UP`, `INPUT_ACTION scoreboard` |
| `CLICK TO PLAY` / `CLICK TO RESUME` prompt | derived from state every frame, not from events: shown only when the pointer really needs locking: the app state is `preround` / `live` (v4: the press of PLAY or PLAY AGAIN takes the pointer by itself after a quick load, 7.7, so then the countdown stands alone; while the prompt is up in the pre-round it sits under the countdown block) && `ctx.input.getMode() === 'ui'` && `ctx.input.getDevice() === 'kbm'` (touch and a gamepad never take a lock, so they never see it) && `ctx.shell?.getPanel() == null` (with `?autoplay` the mode is `'game'` without a lock, so it never shows in automated screenshots). It says `Click to play` on entry and `Click to resume` once this match has had a lost lock (`POINTER_LOCK {locked:false}`) or the pause menu (`UI_PANEL_CHANGED {panel:'pause'}`); `onMatchStart` sets it back |
| Ping / FPS (top right). The frame rate shows while `showFps` is on. **The ping** (firstmin-1: a red 821 ms at spawn, a spike on a loaded host, was a reviewer's first number on screen): with `showPing` off, the default (9.1), it shows **only while the connection is slow**: over `PING_HIGH` (150 ms) for `PING_SHOW_MS` (5 s) on end (a spike never shows it), and goes again once back at or under 150 ms for `PING_CLEAR_MS` (5 s); on, it stays up. A slow ping is the brass of a warning (`is-warn`, over 150 ms), red (`is-bad`) only over `PING_BAD` (300 ms); a good one the plain ink. Sampled four times a second (`netstat.js`). The scoreboard keeps every player's ping | `ctx.net.getPing()`, `ctx.debug.stats().fps`, settings `showPing` / `showFps` |
| Chat (Enter = all, Y = team) | `INPUT_ACTION chat_*` → opens the field, emits `UI_CHAT_OPEN`; submit → `UI_CHAT_SEND` with the UI `confirm`; Esc cancels with `back`; Tab switches the channel with `toggle` (polish 4); lines from `CHAT` |
| Scoreboard (hold Tab) | `INPUT_ACTION scoreboard`, `getScores()`, `getTeamScores()`, `getRoom().players`. One table in FFA and Gun Game (Gun Game's limit reads "Climb to the knife", Kill Confirmed's "First to N confirms", the others "First to N kills"; no score line); two team tables in TDM under the score line (the team totals are said there, not in the tables' heads). A row's tag: BOT for a bot; HOST for the host only in a private room (firstrun-1: never in a matchmade room, where nobody hosts, nor in Training) |
| Death card (killer, weapon, their health, respawn countdown, the loadout line; dead and unlocked with keyboard and mouse driving, it says `Click to play` / `Click to resume` by the prompt's rule, where the next-life line was). Its small line over the name is KILLED BY ("Killed by your own" over a Frag); **a RISE bleed-out never says KILLED BY** (firstrun-2, `getDeathInfo().bleed`): "Bled out · dropped by" over the dropper's name and the drop's weapon, "Bled out · your own" over a Frag that dropped its own thrower, "Bled out" over the drop's weapon when the dropper has left | `getDeathInfo()`, `getServerTime()`; the key is `ctx.input.keyFor('loadout')` (default L), read when the card appears. The loadout line follows the cursor, each frame: a free one (keyboard and mouse with `ctx.input.isPointerLocked()` false: Esc pressed, autoplay; touch) gets the framed button `[L] CHANGE LOADOUT` (unbound: no key, the button still opens the panel); the mouse captured (a death keeps the lock, so the respawn costs no click) or a pad gets a key prompt, nothing clickable (`.is-prompt`, `disabled`, no frame, no pointer): the key as every key hint shows it and `LOADOUT` (`[L] LOADOUT`), or `Change loadout from the pause menu` with no key (unbound, or a pad, which has no loadout button). The key opens the board, which frees the mouse (a blocking panel releases the lock); the click that takes it back after is not a shot. Gun Game hides the button (`is-hidden`): a loadout save is `NOT_ALLOWED`. Pressed (polish 4), the button sits one `--hud-px` lower (160 ms, transform; 1 ms under reduced motion) |
| Killcam frame (`ui/hud/killcam.js`, `hudKillcam.css`; 7.5): a chunk the HUD asks for with an online match (its DOM helpers handed in by `index.js`). While `getReplay()`: **a thin letterbox** (two black bars, 6.5% of the height each, closing in with the cut, 200 ms, transform; gone at once with the hard cut back), **KILLCAM** in the top bar (tracked label capitals) and in a two-shot or a bleed-out the shot's word after a short rule in the brass accent (DROPPED, FINISHED); over the bottom bar at the edge margin **who did it** in the death card's type ("Killed by" / "Dropped by" / "Finished by" over the name in the numeral size) on a soft shade that fades out (never a box); **the moment's line** as the clip slows into the kill (from 62% of it, or held): the gun in words, Headshot (unless a medal of the kill says it), their health left ("Bled out" for a bleed-out), and the medals the kill carries (`kill.medals`, what the killer earned on you) in the brass; in the bottom bar a 2 px hairline of the clip's progress (scaleX) and the keys (the jump key Skip, the loadout key Loadout, but not in Gun Game, where the key does nothing: the ladder equips); at the aim point the killer's small reticle (four keylined ticks; off while it aims down its sights or through the scope, whose overlay the HUD draws for the subject) and a small X on each of its hits. The rest of the HUD steps aside (`.hud-root.is-killcam`: everything but the kill feed, moved below the top bar, the chat and the scope). **Play of the Match** (`kind` `'potm'`, 7.5): first **its title card** (`.hud-kc__card`, while `phase` is `title`): black over the world (in over 150 ms, opacity), centred, `POTM_TITLE` "Play of the Match" in the brass label capitals, a short brass rule, the player's name in the HUD's largest numeral size (`--bl-size-hud-l`), the moment's words in the quiet label capitals (`potmLine`: "Triple kill · Match winner · KR-7"); it holds through the cut (`phase` `cut`: the replay's first frame, and whatever it uploads, drawn under it) and goes as it plays (160 ms). Then the frame with "PLAY OF THE MATCH" in the brass in the top bar, no kicker, the name and the moment's words over the bottom bar, the skip key alone (no loadout key), the kill feed stepping aside too (`.hud-root.is-potm`; the chat stays); at its `outro` the black (`.hud-kc__black`) fades in over 350 ms and stays under the HUD's own fade as the Debrief comes. **The outcome moment** (`kind` `'finale'`, 7.5): the same card, but over the world instead of over black (`.hud-kc__card.is-over`: a soft scrim under the type, never a box; the scene itself dims under it as the time bends, `--hud-kc-slow`, the bend's amount), `MATCH COMPLETE` in the brass in the top bar and as the card's label, the outcome's big word (the brass for a win, the quiet red for a loss), the match's score in the HUD's largest numeral size and the match's best in the quiet label capitals under it; the letterbox and the progress hairline stay, the loadout key is not offered (the match is over) and the skip key is. With the pointer free a key (the jump key's codes, Enter) or a tap on the frame emits `UI_SKIP_REPLAY` | `getReplay()`, `getViewSubject()`, `getScopeOverlay()`, `ctx.input.keyFor('jump' / 'loadout')`, `ctx.input.getBindings()`, `ctx.input.isPointerLocked()` |
| Loadout key | the HUD is the single owner of `INPUT_ACTION {action:'loadout', down:true}`: it emits `UI_OPEN_PANEL {panel:'loadout'}` when the local player is dead, **or** alive with its spawn swap window open (`getSpawnSwap() > 0`, 4.2), **or** `getPhase()` is `LOADING` / `PREROUND` (the pre-round status line shows `[key] LOADOUT`, or `Change loadout from the pause menu` when the key is unbound or touch drives, refreshed on a bindings change and on a change of device; while the touch layer is up the line is hidden, since it would sit on the weapon cluster at the bottom centre), and ignores the key otherwise. Gun Game hides that pre-round line (`is-hidden`) |
| Flash fade of HUD elements | `FLASHED` |
| Respawn veil (`.hud-veil`, polish 3): a black layer over the world, under every widget, that fades from opaque to clear in 160 ms (opacity, linear) on a `LOCAL_SPAWNED` that follows a `LOCAL_DIED` of this match, so the death camera no longer cuts hard to the spawn view; never for a match's first spawn or a pre-round re-equip; none under reduced motion (`display: none`) | `LOCAL_DIED`, `LOCAL_SPAWNED` |
| Controls card (`controlsCard.js`; v4: small, at the bottom left over the vitals; **in a player's first `CONTROLS_MATCHES` (3) matches**, from the local match count `ui/matchCount.js`): in the app state `preround` (match phase `LOADING` or `PREROUND`) while alive, unless `params.autoplay`. Keyboard and mouse, **the essentials only** (firstmin-1: nine rows read as a wall in a 2 s pre-round): MOVE, AIM, FIRE, RELOAD, CROUCH with the player's own keys (sprint, jump, lean, the menu and the gear are on Settings > Controls) (`ctx.input.keyFor`, read when it appears and after a bindings change; a row whose keys are all unbound is left out). Touch: the icons (`touchGlyph`) of FIRE, AIM, RELOAD and CROUCH with their names, and the pause button as "Menu & loadout", and "Drag left to move, right to look". A gamepad gets nothing. It stands through the pre-round and the first `CONTROLS_LIVE_MS` (5 s) of the live play that follows, moving or not (non-blocking, at the bottom left; it fades out by the sheet's opacity), then goes for that match, and a death puts it away for the match too (a quick respawn inside the window does not bring it back); while it is up the guide prompts nothing (`hud.controlsUp`), so MOVE never repeats its "MOVE WASD": each prompt's wait starts when it goes; a match joined live gets none (firstrun-1: a fresh Quick Play room's pre-round is 2 s, too short to read it); `onMatchStart` brings it back for the next while the count allows (a player who saw the old one-time card, `unkneel.controlsSeen`, is past the limit). Storage that throws reads 0 (it shows). Writes only on a change | `getLocalState()`, `getPhase()`, `ctx.input.getDevice()`, `ctx.input.keyFor`, `SETTINGS_CHANGED {key:'bindings'}`, `matchCount()` |
| Most wanted (`bounty.js`, `hudBounty.css`; bounty, 2026-11-30, 6.4 "Bounty"): a chunk of its own, loaded with every online match (`MATCH_INCOMING`, `onMatchStart`: `loadBounty()`; never in Training), added as the widget `bounty`. **The killfeed** (through the feed's `push(fill)`; a row's `tail`, the words after the second name, starts empty for every pushed row): "NAME is MOST WANTED" when a player takes it (`FEED_WORDS`; "is" in the quiet ink, MOST WANTED in the brass caps, as RISE's gold UNKNEELED), "BY ended NAME's BOUNTY" when an elimination ends it (your own with its brass hairline, `mine`); an elimination with a successor writes both, the end first; the quiet ends (unpaid, a leave, the result) write no line of their own, and being overtaken writes the new holder's only (`feedRows`). **The holder's own line** (`.hud-wanted`): `WANTED_LINE` "YOU ARE MOST WANTED", one quiet line under the minimap (`top: 172 × --hud-px`) in the brass tracked label caps on the soft left band the practice tally and the challenge toast stand on, a small brass diamond before it, while the local player holds it and is alive; the challenge toast steps down under it (`.hud-fade.is-wanted`). **The minimap ping** is the minimap's own ("Minimap" above: every 4 s of server time, **never while the holder is on its knees**); at each of those instants the holder's own line's diamond blinks once (opacity, 700 ms: you were just shown). The dev command `hud.bounty` reports the holder, the ping slot, the line and the minimap's ping count. Opacity and transform only; no backdrop-filter | `BOUNTY`, `getMostWanted()`, `getServerTime()` |
| Rise (`rise.js`, `hudRise.css`; 2026-11-22, 6.4): **on the knees and back up.** A chunk of its own, never on the first screen: a Rise match's `MATCH_INCOMING` (firstmin-1: with the whole load to arrive in) and `onMatchStart(match)` load it (`loadRise()`, once) and adds it as the widget `rise`, with RISE's killfeed lines (through the feed's `push(fill)` and `decorate(item, kill)`). **The start card** (`.hud-rcard`, firstmin-1: the hook was invisible at match start, RISE a one-second grey loading line): at the start of every Rise match (**the page's first card always shows**, however late the chunk comes: review, a slow machine's came 4.07 s in; a later one only in its match's first `START_CARD_LATE_MS`, 4 s, on screen: `hud.shownAt`, set when the HUD comes up and at `onMatchStart` while it is up; a match joined in progress too; never in Training, never while downed), in the pre-round banner's place, just under the top stack (`top: 128 × --hud-px`) and short (about 127 u), so it ends above the crosshair in every CrazyGames frame (907 x 510, 821 x 462), on the banner's own band `--hud-band-strong` (no box, no glass): the gold Rise mark and **RISE** (the HUD's numeral size, `--bl-size-hud-m`, tracked as a label), a short gold rule, **the three steps in one line**, each an icon from Phosphor's bold paths (Phosphor's `caret-down` twice, 80 apart, composed in `rise.js`; `crosshair-simple`; and the double caret turned up in the gold for the rise) beside its words, thin chevrons between: `RISE_STEPS` "Get downed", "Fight from one knee", "Drop one, stand back up"; then **the goal in Rise's terms**, `riseGoal` "First team to 50 kills" (a finish or a bleed-out is a kill, a drop is not). Readable in 2 s; it goes **by itself after `START_CARD_MS` (5.5 s)**, or at the player's **first press** once `START_CARD_MIN_MS` (1.5 s) has given it a glance (`LOCAL_FIRE`, `LOCAL_ADS {on}`, `LOCAL_RELOAD {start}`, a movement key held: `ctx.input.isDown` of forward, back, left, right, jump, crouch or sprint; the view turning or the body pushed is no press), at a death or a down, or with its match; once per match. It rises 6 u into place and fades (opacity and transform, 260 ms; 320 ms out). While it is up `hud.cardUp` is set: the status line and the guided prompts wait for it. While `game.getDownInfo()` (the local player's down: `{ at, until, byId, byName }` server ms, from the `down` event; null when not downed) **a bold gold ring** round the aim point (firstmin-2: the down read as a status effect; `RING_R` 44 × `--hud-px`, a 3.2 u gold arc over a dark 4.5 u track, wide enough to leave a target at the aim point clear) shows the time left to the bleed-out, emptying clockwise, its dash written only on a step (240 a down), and **beats with the heart** (`hud-rise-beat`, 0.82 s: audio's `DOWNED_BEAT` interval, a lub and a dub in scale, transform only). Under it, **on every down**, one line on the banner's band: `RISE_LINE` "Drop one to rise" (tracked capitals). **The health number gives way to the bleed-out** (on the knees it is the stale down health): `.hud-fade.is-downed .hud-vitals` is hidden and `.hud-rise__bleed` stands in its place and shape, the seconds left in the gold, "Bleeding out", over a 2 px gold line that drains with the ring. On the local `PLAYER_ROSE`: `RISE_STAMP` "RISEN" (your state; the killfeed's "B UNKNEELED", `FEED_VERBS.rise`, names the event for everyone: two words on purpose) stamps across the upper middle with the gold Rise mark (the logo mark's path; the word at `--bl-size-hud-l`, the lockup scaled 1.35), in hard and gone inside **the rise's beat** (`RISE_BEAT_MS` 700, `shared/riseBeat.js`), transform and opacity only. The gold is the mark's own `#c9a66b` (no token). The killfeed writes RISE's lines in words instead of the weapon: "A dropped B" (`is-drop`, quiet), "A finished B", "B bled out" and "B UNKNEELED" in the gold (`FEED_VERBS`); a drop with nobody else behind it is "B" and the cause's glyph (`is-selfdrop`, quiet). The grey, the rim and the heartbeat are fx's and audio's (`LocalView.downed`: `DOWNED_DESAT` 0.82, grey but not gone, so an enemy's highlight keeps some colour; `DOWNED_RIM` 0.62, throbbing with the heart: `DOWNED_PULSE` a 0.14 `pulseDamage` every 0.82 s; `DOWNED_BEAT`, `DOWNED_MUFFLE`); the camera's drop to the knees is the game's (`KNEEL_DROP_TIME` 0.25 s, an ease-out with a 4.5 cm give at its middle: `game/rise.js` through `localPlayer.js`). **The rise's beat** (firstmin-2, `RISE_BEAT_MS` 700): presentation only, never a slowed sim and never a blocked control; every layer at rest by its end: the colour snaps back (fx's levels follow in 0.12 s), fx flashes a soft white with the kneeling frame burned in behind it (`RISE_FLASH` 0.22 over 0.85 of the beat: `screenFx.flash`'s afterimage), the camera lifts off the knee on an ease-in-out over `RISE_LIFT` 0.28 of the beat, and never trails the sim's eye (the eye the shots leave from) by more than `RISE_EYE_LAG` 5.5 cm, main's own crouch easing (`kneelEye(downed, eye, dt, simCrouch)`; the review of firstmin-2: a 0.42 s lift trailed the 0.16 s stand by up to 43 cm and the first shot after a rise landed 10-35 cm over the crosshair; checked at 0, 60 and 150 ms of latency) while the field of view punches in by `RISE_FOV_PUNCH` 6% and eases back out over the beat (`game/rise.js` `fov`, multiplied into `render.worldFov` by `localPlayer.js`; the aim maths and a scope lens untouched), and audio holds the world under `RISE_DUCK` 0.62 and opens it by the beat's end under the stinger; RISE's sounds (the knee, the stinger) are `audio/rise.js`, a chunk loaded with the first Rise match too. Polish 3: **the drop confirm**, RISE's main payoff: a `PLAYER_DOWNED` the local player caused standing (`byRelation` `self`, not `local`, not `fromKnees`: a drop made from the knees belongs to the rise and its stamp) plays a white marker in the kill marker's shape round the aim point (`.hud-rise__drop`: the hit marker's four arms at the kill's length, 11 × `--hud-px0`, in white whatever `crosshairHitColor`; the kill pulse's 480 ms of opacity and scale), in place of the plain hit marker the drop's `hit` started (it is cancelled; a kill marker still playing, `is-kill` / `is-killhead`, is left alone); audio plays its tone (9.11). **Bleed-out urgency**: in the last `BLEED_URGENT_MS` (3000) of the down (`until − getServerTime()`) the arc blinks once a second (`is-urgent`: opacity 1 → 0.3 → 1, ease-in-out; opacity only; none under reduced motion). `LOCAL_DIED` clears everything of it: the arc, the line, the drop marker, and a stamp still playing with its `is-rising` (a death within the stamp never plays RISEN over the death; game's `clear()` puts the camera's beat at rest at once) | `getDownInfo()`, `getServerTime()`, `PLAYER_DOWNED`, `PLAYER_ROSE`, `LOCAL_DIED` |
| Guide (`guide.js`, the pure sequencer `guideSteps.js`, the state `ui/onboarding.js`; 2026-11-22): **the guided first match's prompts.** In a match the player starts while `profile.stats.matches` is 0 (not degraded; latched on `MATCH_INCOMING`: `noteMatchStart`, with `MatchInfo.guided` for the Debrief; the prompts run in a first match whether or not the server could make it guided), never in Training, `params.autoplay` or on a gamepad, **one line at a time**, low in the middle (`bottom: 176 × --hud-px`), never near the crosshair, `pointer-events: none`: the player's own key as a cap and the word, "[R] RELOAD" (touch: the button's icon and the touch words). **The five essentials, then nothing** (firstmin-1: seven prompts in 43 s taught keys, not the goal, and THROW A FRAG downed a newcomer with their own frag), in order, each when relevant and only after the player has gone its wait without doing it: MOVE (live, 2 s), LOOK AROUND (2.5 s), FIRE (after move and look), AIM DOWN SIGHTS (after fire), RELOAD (40 % of the magazine spent or more, not empty: the empty one has the hints line; with reserve). No sprint, crouch, sidearm, frag or scoreboard prompt (Settings > Controls lists them). **One prompt every `SPACING` (8 s) at most**, counted from one's start to the next one's, however quickly the player answers. Nothing is prompted while the controls card or the Rise start card is up (`hud.controlsUp`, `hud.cardUp`): MOVE comes its 2 s after the card goes. Dead, nothing is prompted: the death card's own `[L] CHANGE LOADOUT` / `[L] LOADOUT` teaches the key (firstrun-1: a CHANGE LOADOUT prompt over it said it twice). **On the knees** (RISE, 6.4: `PlayerState.downed`; the guided first match is Rise since 2026-11-24) the player is not fighting: no prompt shows (the HUD's own one-time line, "Down, not out. Get a kill to rise.", has the screen; a prompt on screen goes, to come back after the rise if still relevant), and the kneel's stillness is the sim's, not the player's (looking, firing, aiming and reloading on the knees are the player's own and count). Read from the predicted state and the bus: a 0.5 s move over 1 m/s (standing only), 1.2 rad of turning (a spawn's turn is not a look), `LOCAL_FIRE`, `LOCAL_ADS {on}`, `LOCAL_RELOAD {start}`. **An action done before its prompt showed means it never shows**; a prompt shown goes the moment it is done (0.6 s in the accent, with the UI `tick` as it turns: polish 3, `UI_SOUND`; then a 1.2 s gap before the next); one on screen `MAX_SHOW` (20 s) in all without the action rests for that match. Done actions are kept (`unkneel.tips`) and never taught again; Pause's SKIP TIPS ends them all. No prompt wall, no text panel, nothing blocks input; the rest of the match plays normally. Writes only on a change | `getLocalState()`, `getPhase()`, `getProfile()`, `ctx.input.getDevice()`, `ctx.input.keyFor`, the events named |

Keys (`.hud-key`) are the bound key's name as quiet type, never a cap. They follow the device: while `<html data-input="touch">` (7.7) none shows anywhere in
the HUD (grenades, inventory, hints, the death card), and the inventory rows drop their key column.

Reads only the getters named above, plus `ctx.input.getMode()`, `ctx.input.getDevice()`,
`ctx.input.isTouchEnabled()`, `ctx.input.isDown()`, `ctx.input.keyFor()`, `ctx.shell?.getPanel()`,
`ctx.app.getState()` and `ctx.params.nohud` (`hud.init` applies it: `setVisible(false)`). Emits:
`UI_CHAT_OPEN`, `UI_CHAT_SEND`, `UI_OPEN_PANEL`, `UI_REQUEST_POINTER_LOCK`, `UI_SOUND`. The chat
field's Enter / Esc handler calls `preventDefault()` + `stopPropagation()` (7.7). Budget: `update` ≤ 0.4 ms, no layout thrash (transform /
opacity animations only), minimap redraw ≤ 0.3 ms.

---

**The medal stamp says what it counts.** A life-streak step (the ladder: BACK TO BACK, ON A ROLL,
HEATING UP, UNSTOPPABLE, …) stands with its count under it ("5 KILLS WITHOUT DYING"), because its name
reads like the kill medals' names and the two count different things (the owner, 2026-12-07). The
killfeed's word of a life streak carries its count too ("RELENTLESS ×7"). One kill is one stamp and
one sound: the stinger follows the stamp's tier (a rare medal, the brass and the big stamp, gets the
heavy sting), and the stamp stands longer (1.4 s common, 1.8 s skill, 2.4 s rare).

### 9.14 platform — `ctx.portal`

`client/src/platform/portal.js` is off unless `?portal=crazygames` or `?portal=poki` is present. It
loads only the selected portal's official SDK script, and every operation safely no-ops if the SDK
is unavailable. App and UI boot proceed while SDK initialization runs; early lifecycle hooks keep
their latest state or no-op, and SDK initialization failure never blocks the game. The app reports
boot/match loading, live play, pauses, local death/respawn, and post-match transitions. Ads run only
after an explicit press of a public summary's PLAY AGAIN (nothing on the summary is ever pressed
automatically), never on BACK TO ROOM, MAIN MENU or LEAVE ROOM (CrazyGames prohibits ads on
navigational buttons). Game input is blocked before the request; audio
is muted transiently only when playback starts and never changes the saved mute preference. Input
and audio are restored on finish, failure, thrown SDK calls, or the 30-second fallback. Requests are
throttled to one per three minutes. A user-triggered `UI_PLAY_AGAIN` is emitted after the ad resolves,
so its 5 s refusal window starts at submission; automatic requests submit directly. Poki's
`gameLoadingFinished` conversion metric is called once
after the first completed app load when the SDK is available, even if SDK init finishes late, and
never again for later matches. Invite fallbacks and leaving Practice retain `?portal=<name>`.

**CrazyGames** (`?portal=crazygames`, 2026-11-23; nothing below changes the normal site or Poki).
Everything but the gameplay throttle, the mute and the few page rules at the end is
`platform/crazygames.js` (with `wordFilter.js`), a chunk of its own: the game subsystem `import()`s it
on a CrazyGames page only and calls `ctx.portal.install(mod, ctx)`, so no other player downloads it
(`tests/build-size.test.js`). Until it is installed, rooms are not reported and player chat is off.
- **Counted apart** (2026-11-24). Every socket of a CrazyGames page says so in its `hello` (`portal: 'crazygames'`,
  4.2; `net/index.js` reads `ctx.portal.framed` / `.name` when the socket opens, so it needs no chunk and no SDK; only a page CrazyGames really frames, `framedByCrazyGames`), for the
  server's CrazyGames funnel counters (6.7 "Funnel counters"). The normal site and Poki send no `portal`.
- **The SDK's throttle.** The v3 script drops a `gameplayStart` / `gameplayStop` within 1000 ms of the
  last accepted one of the same name, and throws on an `updateRoom` / `leftRoom` within 250 ms. The
  adapter never calls inside that window: it holds the latest state and sends it once allowed (+50 ms),
  and takes a held call back when the game returns to what the platform already holds, so the
  platform always ends on the game's own state (a pause resumed at once, a death and respawn).
  `environment === 'disabled'` (the script outside CrazyGames and off a local host) counts as no SDK.
- **Rooms.** `roomJoined(code, joinable)` on `ROOM_JOINED`, `ROOM_STATE`, `MATCH_INCOMING`, `MATCH_END`
  and `MATCH_CLOSED`, with `roomJoinable(room, {guided, finished})` (crazygames.js): a seat for one more
  human (bots make way), not a guided first match, not a finished public room. `updateRoom({roomId,
  isJoinable, inviteParams: {roomCode}})` is sent once per change; `leftRoom()` on every `ROOM_LEFT`
  (left, kicked or disconnected), and never for a room whose report had not gone out yet. **Training's room is
  never reported** (the session is offline, 7.2): in Training the platform holds "not in a room", and its
  `ROOM_LEFT` has nothing to take back. An invite while in Training leaves it (`UI_LEAVE_ROOM`, 7.1) and joins
  from Home. A launch's own room (a plain launch's Quick Play, instant multiplayer's room) is never armed while the
  session is offline (TRAINING pressed before the SDK or this chunk answered: the player's choice, and no later visit
  to Home fires it); and TRAINING pressed while the launch's room waits for the socket drops it (`UI_TRAINING`
  with the session offline): LEAVE TRAINING is Home, never a Quick Play. An invite waits through Training and
  joins from Home once the player leaves it.
- **Entering a room with no dialog.** An invite (`getInviteParam('roomCode')` at start, or
  `addJoinRoomListener` while open: leaving the current room first with `UI_LEAVE_ROOM`) emits
  `UI_JOIN_ROOM` from Home once the connection is open, under `ctx.shell.claimCallsign()` (never the
  join dialog: the app leaves `ctx.params.room` unset for a CrazyGames invite, so Home never opens the
  prompt for it; a refused join is the usual `NET_ERROR` notice on Home). `game.isInstantMultiplayer` with no invite emits `UI_CREATE_ROOM` with
  `{isPublic: false, mode: 'rise'}` the same way: a private Rise room (as Home's CREATE ROOM makes), the
  rest default, joinable at once.
- **Straight into play.** A plain launch (no invite, not instant multiplayer) emits `UI_QUICK_PLAY`
  `{name, mode}` (the chosen mode's pool, **Rise** to begin with, and a newcomer's guided first match is Rise) the same way, once per page and only while nothing is under
  way: the app on Home (still booting: decided on reaching it), no room, and no room request sent this
  page (`ctx.game.getRoomRequestCount()`), so a late SDK or chunk never adds a Quick Play to the
  player's own PLAY, nor arms one for a later visit to Home. Instant multiplayer's private room follows
  the same rule. **For a returning browser the boot has usually sent it already** (load-3, 7.1 step 4: a
  guest token kept): the app sends the plain launch's Quick Play itself as soon as the welcome (and its
  profile) and `plainLaunch()` are in, long before Home, and the session counts it, so this chunk finds a
  room request sent and adds none; it enters the launch's room only when the boot could not (a first visit,
  or the SDK or the connection later than the `game` subsystem). **Home is never pressable on the way** (firstmin-1): the boot splash holds over it until the launch has left it (7.1 step 3, `holdSplash`), and fades over the match's loading screen; a refusal, a lost socket or 15 s without the match lands it on Home. No menu backdrop world is built
  (`startBackdrop`); the launch's own map builds during the boot instead (7.1 step 4: a first visit's guided
  default map from the environment's init on; a returning browser's, the map its `matchStart` names), and a
  player who never chose a preset starts the session on `low` (`settings.override`), one who chose
  Ultra on `auto`; a chosen low, medium or high is kept (CrazyGames times load to the first
  `gameplayStart`).
- **Username.** A signed-in CrazyGames user (`user.getUser()`, and `addAuthListener` later) plays under
  that username (`sanitizeName`, so cut to `NAME_MAX`), saved as the callsign before any room request.
- **Settings.** `game.settings` and `addSettingsChangeListener`: `muteAudio` mutes through
  `setTransientMute` as a second reason beside an ad (an ad ending never unmutes it; the saved
  preference never changes); `disableChat` turns chat off.
- **Chat and callsigns.** `platform/wordFilter.js` (`maskProfanity`, the game's own list, in the
  CrazyGames chunk) masks profane words whole. It reads every callsign, so a word missed beats a name
  masked: a root matches inside a word only when no name or ordinary word holds it (never shit, nazi,
  wank, spic or slut: Harshit, Yamashita, Nazir, Wankhede, spices, Slutsky), other words only whole,
  each form listed. Player chat is off until the chunk is installed and
  while `disableChat` is set: `S2C.CHAT` player lines are dropped (system lines stay),
  `UI_CHAT_SEND` sends nothing, the HUD chat field never opens and the lobby's chat section is hidden
  (`onSettingsChange`). Otherwise chat in and out, and every callsign in `roomState`, pass `filterText`.
  A roster drained before the chunk is in (a returning browser's launch room is joined at Home's first frame,
  7.1 step 4, and the chunk can come a few hundred ms later) is filtered as it comes: the session refilters
  the room's callsigns on `onSettingsChange`, which the chunk says as it installs.
- **Off the platform.** No Google sign-in and no donation link (`account.js` blanks `google` and
  `support`: every sign-in surface reads them), no Profile Invite page, and the lobby's invite never
  falls back to this site's address (without the SDK's link it names the room code). The address bar is
  never rewritten (`setAddress`: the frame's query carries the SDK's invite and instant-join
  parameters), there is no leave-page prompt, and touch never asks for fullscreen (CrazyGames provides
  it and prohibits a game's own).

```js
name -> 'crazygames' | 'poki' | null
framed -> boolean   // CrazyGames only: the page is framed by a CrazyGames host (ancestorOrigins, else referrer)
init() -> Promise<SDK|null>
loadingStart() ; loadingStop()
gameplayStart() ; gameplayStop()
commercialBreak() -> Promise<void>
inviteLink(roomCode) -> string | null
inviteRoomFromUrl() -> string | null
prepareInviteLink(roomCode) -> Promise<string|null> // Poki's shareableURL is asynchronous
install(mod, ctx) -> extension | null              // CrazyGames only, once: platform/crazygames.js
roomJoined(roomCode, joinable = true) ; roomLeft()  // CrazyGames room presence, throttle-safe
getSettings() -> {chat: boolean, muteAudio: boolean} // elsewhere {chat: true, muteAudio: false}
chatEnabled() -> boolean ; filterText(text) -> string
onSettingsChange(fn) ; onJoinRoom(fn) ; onUsernameChange(fn) -> unsubscribe
instantMultiplayer() -> boolean ; username() -> Promise<string|null>
plainLaunch() -> Promise<string|null> // CrazyGames, once the SDK has answered (or failed to load): a plain launch (no
  // invite, not instant multiplayer) resolves to the signed-in username ('' for none), anything else (an invite,
  // instant multiplayer, not CrazyGames) to null. Needs no chunk: the boot's launch Quick Play reads it (7.1 step 4)
// platform/crazygames.js: createCrazyGames(port), wireCrazyGames(ctx, portal), roomJoinable(room, {guided, finished})
```

The CrazyGames adapter uses HTML5 SDK v3. Poki uses the HTML5 SDK. Platform submission constraints
and current testing links are in `docs/PORTALS.md`; `tools/portal-qa.mjs` runs the build in a
CrazyGames-like frame against a mock SDK that throttles as the real one does.

---

## 10. UI contract

### 10.1 DOM layers (`client/index.html`, owned by `core`)

```html
<body>
  <div id="app">
    <canvas id="gl"></canvas>                         <!-- z 0, fills the viewport -->
    <div id="layer-hud" class="bl-layer"></div>       <!-- z 10  hud only -->
    <div id="layer-shell" class="bl-layer"></div>     <!-- z 20  shell screens and panels -->
    <div id="layer-overlay" class="bl-layer"></div>   <!-- z 30  toasts, disconnected -->
    <div id="layer-dev" class="bl-layer"></div>       <!-- z 40  core dev overlay -->
    <div id="boot-splash"> … </div>                   <!-- inline-styled; the menu picture, the logo mark, one line (7.1); lands on Home on the first APP_STATE menu -->
  </div>
  <script type="module" src="/src/main.js"></script>
</body>
```

`.bl-layer` = `position: fixed; inset: 0; pointer-events: none;` — interactive children opt back
in with `pointer-events: auto`. `ctx.dom = { app, canvas, hud, shell, overlay, dev }`. A module
only ever creates DOM inside its own layer(s): hud → `#layer-hud`; shell → `#layer-shell` and
`#layer-overlay`; core → `#layer-dev`. `html`, `body`, `#app`, `#gl` and `.bl-layer` are styled
by **`shared/ui/layers.css` only** (architect-owned, already in the tree): it makes the canvas
and every layer fill the viewport and sets the layer z-indices, so layout is correct before any
other style sheet exists. The WebGL renderer is created on `#gl` (9.4).

### 10.2 Design tokens — `shared/ui/tokens.css` (architect-owned, already in the tree, values fixed here)

```css
:root {
  /* colour: a graphite ground, solid rounded tiles in three steps, text in one warm off-white at three
     strengths (100, 72, 50 per cent; dim and faint are the old names of the second and third) and one
     teal accent used sparingly (progress, the next unlock, your own kill). No glass. */
  --bl-color-bg: #0e1013;
  --bl-color-tile: #171a1f;
  --bl-color-tile-2: #20242a;
  --bl-color-tile-3: #2a2f37;
  --bl-color-line: rgba(255, 255, 255, 0.1);
  --bl-color-slot: rgba(255, 255, 255, 0.16);
  --bl-color-focus: #ffffff;
  --bl-color-panel: rgba(12, 14, 17, 0.72);
  --bl-color-panel-solid: #0e1114;
  --bl-color-panel-raised: rgba(22, 26, 30, 0.94);
  --bl-color-rule: rgba(255, 255, 255, 0.07);
  --bl-color-rule-strong: rgba(255, 255, 255, 0.16);
  --bl-color-hairline: rgba(255, 255, 255, 0.3);
  --bl-color-fill: rgba(255, 255, 255, 0.045);
  --bl-color-fill-hover: rgba(255, 255, 255, 0.085);
  --bl-color-fill-active: rgba(255, 255, 255, 0.14);
  --bl-color-text: #eceae6;
  --bl-color-text-2: rgba(236, 234, 230, 0.72);
  --bl-color-text-3: rgba(236, 234, 230, 0.5);
  --bl-color-text-dim: rgba(236, 234, 230, 0.72);
  --bl-color-text-faint: rgba(236, 234, 230, 0.5);
  --bl-color-cta: #f6f7f8;
  --bl-color-cta-ink: #0e1013;
  --bl-color-accent: #4fe0bf;
  --bl-color-accent-dim: rgba(79, 224, 191, 0.16);
  --bl-color-accent-ink: #04140f;
  --bl-color-friendly: #4fa8ff;
  --bl-color-hostile: #ff5a4e;
  --bl-color-alpha: #d6b36a;
  --bl-color-bravo: #7d9cc9;
  --bl-color-good: #6fd08e;
  --bl-color-warn: #f2b84b;
  --bl-color-danger: #ff5a4e;
  --bl-color-scrim: rgba(5, 6, 8, 0.62);
  --bl-color-hud-shadow: rgba(0, 0, 0, 0.6);
  /* spacing: 8 px grid */
  --bl-space-1: 4px;
  --bl-space-2: 8px;
  --bl-space-3: 12px;
  --bl-space-4: 16px;
  --bl-space-5: 24px;
  --bl-space-6: 32px;
  --bl-space-7: 48px;
  --bl-space-8: 64px;
  /* type: one family, Archivo (variable: weight 100-900, width 62-125%), in four roles. Capitals
     (titles, menu items, small labels, figures) are condensed, sentences are at the normal width in
     sentence case. Four sizes a screen: the shell's title, item, text and label; the HUD swaps the
     two large ones for its numerals (hud-l, hud-m), times the HUD size. Nothing under 12 px. Figures
     that change are tabular. One exception: the Pause title stays thin (--bl-weight-pause). */
  --bl-font-display: 'Archivo', 'Arial Narrow', sans-serif;
  --bl-font-body: 'Archivo', system-ui, sans-serif;
  --bl-font-mono: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
  --bl-font-title: 'Archivo', 'Arial Narrow', sans-serif;
  --bl-width-title: 62%;
  --bl-width-num: 62%;
  --bl-width-item: 75%;
  --bl-width-text: 100%;
  --bl-size-title: 48px;
  --bl-size-item: 16px;
  --bl-size-text: 14px;
  --bl-size-label: 12px;
  --bl-size-hud-l: 46px;
  --bl-size-hud-m: 28px;
  --bl-weight-title: 600;
  --bl-weight-item: 600;
  --bl-weight-label: 600;
  --bl-weight-num: 600;
  --bl-weight-text: 400;
  --bl-weight-strong: 500;
  --bl-weight-pause: 250;
  --bl-track-title: 0.03em;
  --bl-track-item: 0.08em;
  --bl-track-label: 0.12em;
  --bl-track-text: 0;
  --bl-track-pause: 0.24em;
  --bl-leading-title: 1;
  --bl-leading-line: 1.2;
  --bl-leading-text: 1.45;
  /* shape */
  --bl-radius-0: 0;
  --bl-radius-1: 3px;
  --bl-radius-2: 6px;
  --bl-radius-3: 9px;
  --bl-radius-4: 12px;
  --bl-rule: 1px;
  --bl-control-h: 40px;
  --bl-panel-pad: 24px;
  --bl-hud-margin: 32px;
  --bl-blur: 18px;
  --bl-shadow-panel: 0 18px 48px rgba(0, 0, 0, 0.45);
  /* motion */
  --bl-dur-fast: 120ms;
  --bl-dur-base: 180ms;
  --bl-dur-slow: 220ms;
  --bl-ease: cubic-bezier(0.2, 0.7, 0.2, 1);
  --bl-ease-in: cubic-bezier(0.5, 0, 0.9, 0.4);
  /* layers */
  --bl-z-hud: 10;
  --bl-z-shell: 20;
  --bl-z-overlay: 30;
  --bl-z-dev: 40;
}
```

Usage rules (direction 3, "console premium"; the HUD and the pages not yet redesigned are built in it;
Home, the Lobby, Settings, Controls, the Pause, Post-match, Profile and Loading follow v3 "gentle" instead, and the Loadout its Arsenal Board of square image tiles, with no plates: 10.3): what you act on is a **solid
rounded plate** on the graphite ground (`--bl-color-tile` and its two lighter steps, `--bl-radius-3` for
controls and `--bl-radius-4` for tiles and cards); what to do is an **art card** (a key-art plate with a
scrim rising from the bottom under its type); the selection is a **white ring** (`--bl-color-focus`),
the primary action the one **white plate** (`--bl-color-cta`), open places **dashed slots**.

**Type** is the Archivo system the owner approved on 2026-11-20 ("system C"; tests/type-system.test.js):
one variable family, `--bl-font-display` for capitals and `--bl-font-body` for sentences (the same face,
with a narrow or a system fallback; `--bl-font-title` is the display stack under its old name). Every
text style in the UI sheets is one of these roles, built only from the type tokens:

| Role | Size | Width | Weight | Tracking | Line height | For |
|---|---|---|---|---|---|---|
| title | `--bl-size-title` 48 | `--bl-width-title` 62 % | 600 | +0.03em | 1.0 | the one word a screen is about (VICTORY, SETTINGS, the map) |
| item | `--bl-size-item` 16 | `--bl-width-item` 75 % | 600 | +0.08em | 1.2 | menu items, buttons, card and category names |
| label | `--bl-size-label` 12 | 75 % | 600 | +0.12em | 1.2 | kickers, column heads, hints, footers, chips, key caps |
| text | `--bl-size-text` 14 (a row label: 16) | `--bl-width-text` 100 % | 400, the selected line 500 | 0 | 1.2 a line, 1.45 an explanation | sentences, in sentence case: names, values, explanations |
| figure | the size of its place | `--bl-width-num` 62 % | 600 | 0 | 1.0 | numbers set as capitals (scores, the clock, levels, XP) |

Capitals are always condensed and sentences never are: `.sh-root` sets the normal width (font-stretch
inherits), every capitals rule sets its own. A screen uses at most four sizes: the shell's 48 / 16 / 14 /
12 (`.sh-root` scales them by `--sh-k`), the HUD's 46 / 28 / 14 / 12 (`--bl-size-hud-l` for the magazine,
`--bl-size-hud-m` for the other numerals; `.hud-root` scales all four by `--hud-px`, so Small and a
small window shrink them with the HUD; the Settings HUD-size preview, a picture of the HUD, sets the HUD's own
figures too, tests/type-system names it). Nothing is under 12 px (in the HUD: at Medium from 1366 x 768 up)
and nothing is thinner than 400, with one exception the owner
asked for: the Pause title, PAUSED, stays thin (`--bl-weight-pause` 250 at the item width,
`--bl-track-pause` +0.24em), and only there. Figures are tabular everywhere (`.sh-root` and `.hud-root`
set `font-variant-numeric: tabular-nums`), so a count never shifts as it changes. Text comes in three
inks, `--bl-color-text`, `--bl-color-text-2` and `--bl-color-text-3`: 100, 72 and 50 per cent of one warm
off-white (`-dim` and `-faint` are the old names of the second and third; 50 is the floor for anything
readable, never under 12 px); the HUD's and the Pause's inks are the same three. The teal
accent is for progress, the next unlock and the player's own highlights in the shell; amber `--bl-color-warn`
stays the shell's warning colour. The HUD and the pause menu have their own clean palette (9.12, 9.13): one
muted brass accent for warnings and the selection, muted team colours, no teal. No glass:
nothing in the shell or the HUD uses `backdrop-filter`. No gradients as decoration (a scrim or a band
behind type is not decoration), no drop shadows on plates (the HUD's static text gets a tight dark edge,
`--hud-shadow`, for legibility; its ticking numbers get none, the once-a-second clock excepted), no emoji, no default browser controls (inputs, selects, range, checkbox
and scrollbars are all restyled). Motion: opacity / transform only, 120–220 ms, `--bl-ease`; honour
`prefers-reduced-motion`. Minimum supported viewport 1280 × 720; layouts scale with the shell's
`--sh-k` (and the HUD's `--hud-k` times its `--hud-size`) up to 4K.

### 10.3 Style sheets, fonts, class names

- Style sheets and who owns them:

| File | Owner | Content | Loaded by `main.js` / `viewer.js` |
|---|---|---|---|
| `shared/ui/tokens.css` | architect (exists) | exactly 10.2 | static `import`, first |
| `shared/ui/layers.css` | architect (exists) | `html`, `body`, `#app`, `#gl`, `.bl-layer`, layer z-indices | static `import`, second |
| `client/src/ui/styles/base.css` | uishell | element reset for UI content, focus ring, scrollbars, selection, form control resets (never `html` / `body` / `#app` / `#gl` / `.bl-layer`) | lazy glob entry, `.catch(report)` |
| `client/src/ui/styles/components.css` | uishell | the shared `bl-` components below | lazy glob entry, `.catch(report)` |

  The two uishell sheets are loaded with **guarded lazy imports** (`import.meta.glob`, rule I6): a missing or broken file
  is reported to `ctx.debug` and the app still boots with a laid-out canvas and layers. Because
  the glob lists literal paths, a bundler still includes each file when it exists; when it does
  not, the owner testing in isolation simply sees unstyled components, not a blank page.
- Fonts (self-hosted through Vite, statically imported by `main.js` and `viewer.js` as `client/src/ui/fonts.css`; woff2 only, each in `client/src/ui/fonts/` beside its SIL OFL 1.1 licence; no font package from npm): **Archivo**, the one UI family, a variable font (weight 100–900, width 62–125 %; `@fontsource-variable/archivo` 5.3.0, standard axes), one file per unicode-range subset (latin, latin-ext, vietnamese; `OFL-archivo.txt`), so a callsign outside Latin-1 still has a face while a page of latin text downloads the latin file alone (90 KB); `font-display: block`. And **Barlow Condensed 700** (latin; `OFL-barlow-condensed.txt`), which is world art, not UI: the stencilled and painted lettering the decal atlas bakes into a map (`world/decalAtlas.js`: signs, container codes, posters). The build ships these four files and no other font (tests/build-size). `client/index.html` preloads the latin Archivo file (Vite hashes the path; it is the file `fonts.css` names), so the first screen is set in it from the start (the boot splash needs no font: its mark is inline SVG). The entry awaits `document.fonts.load(...)` for the faces the first frames use, Archivo 600 at the title and item widths (`'600 extra-condensed 16px "Archivo"'`, `'600 condensed 16px "Archivo"'`), 400 and 500 at the normal width, the thin Pause title (`'250 condensed 48px "Archivo"'`) and Barlow Condensed 700, with a 3 s timeout, before `boot` (the viewer does the same before its stage). `createApp` has already started the subsystem downloads, so that wait overlaps the fetch. Every `init` may therefore rasterise text to a canvas (name tags, the compass and minimap labels, the loadout blueprint, sign and stencil lettering) without baking in a fallback font. A canvas font string names the width with a keyword (`condensed` 75 %, `extra-condensed` 62.5 %), never a percentage, which a canvas ignores (the whole assignment is dropped).
- Module CSS is a plain `.css` file imported by that module's JS (`ui/shell/*.css`,
  `ui/hud/*.css`). No CSS-in-JS, no frameworks, no preprocessors.
- Class prefixes: `bl-` shared components (only in `components.css`), `sh-` shell, `hud-` HUD,
  `dev-` core dev overlay. BEM-style: `sh-lobby`, `sh-lobby__row`, `sh-lobby__row--host`. State
  classes are un-prefixed adjectives: `is-active`, `is-disabled`, `is-hidden`, `is-friendly`,
  `is-hostile`, `is-entering`, `is-leaving`. A state class is **only ever styled in a compound
  selector with its owner's prefixed class** (`.hud-ammo.is-hidden`, `.sh-panel.is-entering`); a
  bare `.is-hidden { … }` rule is forbidden everywhere, because shell and HUD rules for the same
  state would override each other.
- The v3 "gentle" screens (Home, Lobby, Settings, Controls, the Pause, Post-match, Loadout, Profile and Loading) use none of the plates below (`.bl-plate`, `.bl-card`,
  `.bl-chip`, `.bl-cta`, `.bl-slot`): each declares its clean palette as custom properties on its own root
  (`--sh-m-*` on `.sh-menu`, `--sh-l-*` on `.sh-lobby` and its roster, `--sh-pause-*` on the Pause, `--sh-v-*` on `.sh-v3`, the
  root class of the screens built on the shared column of `v3.js` / `v3.css`: a line `.sh-vi`, the foot, the key hints; `--sh-a-*` on the
  Loadout's Arsenal Board, `.sh-arsenal`: its hairlines, the tiles' faint dark fill, the bars' muted gain green `#8fbf8c` and loss red
  `#cf8f84`). The Arsenal Board's cards (`.sh-card`, `.sh-tab`, `.sh-tile`) are square image tiles, not plates: a 1 px hairline, a faint
  dark fill, no radius, no shadow, no blur, the picture first and a short label; the kit in use is lit in brass. **The identity
  notch** (owner-approved 2026-11-21): each card, tab, button and badge of the board is square but for one 45° notch on its
  top-left corner, S 6 u (tabs, chips: the DETAILS button, the Finish swatches), M 10 u (buttons, tiles: ‹ HOME, the Always
  tiles), L 14 u (cards); its frame and face are a layer under it (`::before`, cut by `clip-path` along the notch, the hairline
  drawn along the cut too, `--edge` and `--face`), and a selected one holds a brass tick in its notch (`::after`), built from the three
  inks of 10.2, one muted brass accent (`#c9a66b`: the selection's tick, and a warning) and the muted friend and
  foe colours (`#9fb6cc`, `#cf8f84`), so nothing in them reads the teal accent or a tile.
- Shared components the HUD may also use: `.bl-panel`, `.bl-label`, `.bl-title`, `.bl-btn`
  (a solid rounded plate; `--primary` is the white one, `--ghost`, `--danger`), `.bl-input`, `.bl-select`, `.bl-slider`, `.bl-toggle`,
  `.bl-tabs`, `.bl-list`, `.bl-rule`, `.bl-kbd` (a key cap: a small solid plate; `--solid` white on an art
  card, `--ink` dark on the white action), `.bl-bar` (stat bar), `.bl-toast`, `.bl-tag`, and the
  direction-3 primitives: `.bl-plate` (an opaque tile), `.bl-card` (a tile with art: `__art` with its
  bottom scrim, `__body`, `__kicker`, `__title`, `__sub`; `.is-sel` draws the white ring), `.bl-chip`
  (`--accent`, `--dark`), `.bl-cta` (the big white action: `__kicker`, `__title`, an ink key cap),
  `.bl-cycler` (`controls.cycler`: a value with its ‹ › or − + arrows on the right; Left / Right step it),
  `.bl-stepper`, `.bl-slot` (a dashed open place), `.bl-heading` (a section heading) and `.bl-cap`
  (small tracked capitals),
  `.bl-xhair` (the crosshair figure: the HUD and the Settings preview both build it; owner sets
  `--xh-px` and `--xh-line` on it or an ancestor, `crosshairVars` the rest; the component never declares
  those two). Structure, built by both owners:

  ```
  div.bl-xhair[.is-<figure>][.is-dotted][.is-hostile]
    b.bl-xhair__arm.bl-xhair__arm--r > i     (then --d, --l, --u, in this order)
    i.bl-xhair__dot
    svg.bl-xhair__ring  viewBox "-500 -500 1000 1000" > circle.bl-xhair__ringshadow, circle.bl-xhair__ringline (pathLength 100)
    svg.bl-xhair__mark  same box                       > path.bl-xhair__markshadow, path.bl-xhair__markline
  ```
- A UI owner's private `dev/` harness imports `shared/ui/tokens.css` and `shared/ui/layers.css`
  (both exist) and the fonts exactly as `main.js` does; nobody keeps a private copy of the
  tokens.

### 10.4 Screens: mounting and behaviour

- Vanilla DOM. A screen / panel / HUD element is a module exporting
  `create<Thing>(ctx) -> { el: HTMLElement, show(params?), hide(), update?(dt, frame), dispose() }`.
- The shell appends `el` to its layer on `show` with class `is-entering` (removed next frame to
  trigger the transition) and removes it from the DOM `--bl-dur-base` after `hide` adds
  `is-leaving`. Hidden screens are not in the DOM. The HUD keeps its elements mounted and toggles
  `is-hidden`.
- Listeners registered in `show` are removed in `hide`; bus subscriptions made in `init` are
  removed in `dispose`.
- **UI talks to the app only by emitting `UI_*` events and reads state only through the getters
  listed in 9.12 / 9.13.** It never calls `ctx.net.send`, never calls `ctx.settings.set`, never
  touches cameras or scenes (exceptions: `ctx.engine.screenFx.setBlur` and `ctx.engine.setWorldVisible`; the loadout panel draws its weapon
  on its own stage, `previewStage.js`).
  Accounts go the same way: sign-in, sign-out, ads, equip and play again are `UI_*` intents that
  `game` turns into socket messages or same-origin `fetch` calls; UI never calls `fetch` for them.
  Two documented exceptions: the shell mounts Google's own sign-in button into an element of its
  own (`googleButton.js`, which loads `accounts.google.com/gsi/client`), and the share buttons
  open `wa.me` / `x.com` in a new tab.
- Text fields stop key events from reaching `core/input` (`stopPropagation` on `keydown` /
  `keyup`); this is the second line of defence, since `core/input` already ignores key events
  whose target is an editable element or that were `defaultPrevented` (7.7). A UI handler that
  consumes Esc or Enter calls `preventDefault()` and `stopPropagation()`.
- All copy is final English; numbers come from getters, never hard-coded.

---

## 11. Dev and test hooks

### 11.1 URL parameters (parsed by `core` into `ctx.params`)

`ctx.params` has the shape of the `Params` typedef (section 3): absent parameters are `null`
(`room`, `map`, `mode`, `bots`, `cam`, `quality`, `time`, `touch`), `false` (flags) or `0` (`dummies`);
invalid values are treated as absent. "Applied by" names the one module that acts on a parameter.

| Param | Effect | Applied by |
|---|---|---|
| `room=CODE` | Share link: the menu opens the join prompt for that room. Stored normalised (`normalizeRoomCode`); `core` sets it to `null` once that room was left, so returning to the menu does not reopen the prompt. | shell (reads), core (clears) |
| `autoplay=1` | Skip menus: once connected, emit `UI_CREATE_ROOM` (private, callsign from settings or `Operator`) with `map`, `mode`, `bots`, then `UI_START_MATCH` after `ROOM_JOINED`. Input mode is `'game'` without pointer lock; no pause-on-unlock; no menu backdrop load. | core |
| `map=<id>` | Map for `autoplay` / `offline` (any id of `MAP_IDS`, including `testrange`; the server accepts every available map, 4.2). Without them it selects the **menu backdrop**, which with `cam=` gives a world-only preview of any map: `/?map=<id>&cam=…&mute=1`. | core, game |
| `mode=tdm\|ffa` | Mode for `autoplay`. | core |
| `bots=<n>` | Bot count 0–11 for `autoplay`. | core |
| `botplay=1` | Drive the local player with a simple wander-and-shoot script (`ctx.input.setOverride`). | core |
| `cam=x,y,z,yawDeg,pitchDeg` | Freeze a free camera at that pose. The URL is in degrees; `ctx.params.cam` is `{x, y, z, yaw, pitch}` in **radians**. | game (`init`: `setFreeCamera(params.cam)`); if `ctx.game` is null, app (7.6) |
| `quality=low\|medium\|high\|ultra` | Lock a preset for this session (not persisted). | core (settings override) → engine |
| `mute=1` | Silence audio for this session. | core (settings override) → audio |
| `nohud=1` | `ctx.hud.setVisible(false)`, no pause-on-unlock and no shell panels in a match. | hud (`init`), shell |
| `touch=1\|0` | Force touch controls on or off; absent uses coarse-pointer detection. | core, hud |
| `time=<s>` | Pin `FrameInfo.time` (wind, water, idle sway, flicker) to that value for reproducible screenshots. | core |
| `offline=1` | A deep link into an offline session (`ctx.session`, 7.2; dev tools and tests): `net` does not connect, `game` runs a local match (9.3); LEAVE TRAINING goes to Home in the page and connects. Home's TRAINING never puts it in the address bar. | core (seeds `ctx.session`) |
| `dummies=<n>` | With `offline`: `n` static remote players. | core (`ctx.session.options`) → game |
| `knife=1` | With `offline`: the knife targets close in front of the spawn (9.3 "Knife targets"); Training (`TRAINING`, game/offline.js) has it. | core (`ctx.session.options`) → game |
| `debug=1` | Verbose logging, error toasts, dev overlay in `#layer-dev`. | core, shell |
| `devlogin=<name>` | Sign in as the local test account `<name>` (cleaned with `sanitizeName`, else `null`): after the first `NET_STATUS open`, `game` POSTs `/api/auth/dev` once, only when `welcome.accounts.dev` is true (6.7). | game |

### 11.2 `window.__bl` (installed by `core/debug.js`)

```js
window.__bl = {
  app, ctx,
  ready,                 // true once the app state is 'live' and the first frame of it has rendered
  state(),               // current AppState
  errors,                // ctx.debug.errors (uncaught errors, unhandled rejections, subsystem errors)
  stats(),               // { fps, frameMs, drawCalls, triangles, textures, geometries, ping, players, lensCalls } (9.1)
  teleport(x, y, z, yawDeg, pitchDeg),
  setQuality(preset),
  exec(name, ...args),   // run a command registered with ctx.debug.registerCommand
  commands(),            // names of registered commands
}
```

Modules SHOULD register commands for manual effect checks, named `<owner>.<verb>` (examples:
`fx.explode x y z`, `audio.play id`, `hud.killfeed`, `shell.toast text`). Two commands are part
of the contract because integration checks call them: **`core.simprobe [mapId] [ticks]`**
(async; `simProbe` of section 5 on that map, default the `map=` param or the first selectable
map) and **`game.netstats`** (7.5: reconcile and correction counters). The flyover renderer
(`tools/flyover`) calls **`game.flyover [phase lapSeconds | off]`** (7.6; returns the loaded map's
lap, `{duration, length, cuts}`) and **`engine.tune grainAmount 0`** (no film grain: per-frame
noise costs a video its bitrate; the lens fringe stays).

### 11.3 Asset viewer — `client/dev/viewer.html` + `client/dev/viewer.js` (owner `core`)

`http://localhost:<port>/dev/viewer.html?asset=<kind>:<id>` renders one asset on a neutral stage.
Extra params: `cam=x,y,z,yawDeg,pitchDeg`, `bg=studio|sky|dark`, `spin=0|1`, `ruler=1` (1.8 m
figure + 1 m grid), `quality=`, `time=<s>`, `anim=<name>` (viewmodel / character / fx previews),
`weapon=<id>`, `map=<id>`, `list=1` (index of ids for the kind), `camo=<id>` (weapon, viewmodel and
character previews: the gun in that camo), `lights=game` (the game's spot-light pools, all dark,
and the engine's shader patches: the first-person scene holds 5, the world its preset's static +
dynamic lights, so finishes take the lite / full path the game takes at `quality=`; without it
every viewer scene is lite; it also makes `ctx.engine.precompile` compile for real, as the engine's). `window.__viewer.dev` = `{ renderer, scene, camera, ctx }` for
harnesses (program counts, GPU timer queries, a mock player's camo); `/dev/camoCover.html`
measures the camo pattern cover (`CAMO_PATTERNS`); `/dev/arsenal.html` draws the Arsenal Board's
pictures (`window.__arsenal.bake(kind, id)`, driven by `tools/bake-arsenal.mjs`).

`asset` is split at the **first** `:` into `kind` and `id`; the `id` (which may itself contain
`:`) is passed to `build` unchanged. For the `viewmodel`, `character` and `hud` kinds the viewer
also derives the mock script: `anim` = the `anim=` param if given, else the part of `id` after
its first `:` (so `viewmodel:kr7:reload` ≡ `viewmodel:kr7&anim=reload`), else `idle`; and the mock
weapon = `weapon=` if given, else the part of `id` before the `:` when it is a weapon id.

**The stage is pinned**, so every owner tunes materials and models under the same light as the
game: `renderer.outputColorSpace = SRGBColorSpace`, `toneMapping = ACESFilmicToneMapping`,
`toneMappingExposure = 1.0`; one `DirectionalLight(0xfff1dc, 4.2)` along the sun direction of
`DEFAULT_LIGHTING` (`shared/maps/builder.js`: `[0.35, 0.8, 0.45]` normalised) with a 2048
`PCFShadowMap` (three r187 removed `PCFSoftShadowMap`) whose frustum is fitted to the asset; a
matte mid-grey ground disc (albedo 0.18) receiving the shadow; and `scene.environment` = the
**lighting sky of 9.4** for `DEFAULT_LIGHTING` (turbidity 6, rayleigh 1.6, mie 0.005 / 0.8):
a PMREM of the three `Sky` addon with `showSunDisc = 0`, `cloudCoverage = 0` and its colour
desaturated to 30%, at `environmentIntensity = 0.19 × 4.2 / 8.834 = 0.0903`, so the sky fills an
upward surface with 19% of the sun's irradiance at a believable skylight colour (shadows are a
muted slate, not navy). `?measure=1` re-measures the 8.834 and prints the linear RGB irradiance
(7.29, 8.96, 12.10 with the desaturation); do that after a three upgrade. `bg=studio` = flat
`#2a2d30`, `bg=sky` = the addon's sky in its own colour, `bg=dark` = `#0b0d0f`.
**A private `dev/` harness MUST reproduce exactly this** (the code to copy is
`client/dev/stage.js`); when the real engine exists, `engine.setLighting(DEFAULT_LIGHTING)`
gives the same light. The viewer loads the fonts and the style sheets exactly like `main.js`
(10.3), so `ui` and `hud` previews are styled.

**Framing.** For 3D kinds the viewer adds the returned `object`, frames it from a three-quarter
angle and fits the shadow to it, unless the preview returns `camera` or the URL gives `cam=`.
For the `viewmodel` and `hud` kinds the viewer itself looks through the mock player's eyes
(camera pose and fov from `mockGame.getLocalView()` every frame, orbit controls off) unless
`cam=` is given; the preview return shape has no field for that and needs none.

The viewer never imports a module eagerly. Kinds map to **dynamic imports**:

| Kind | `preview.js` imported | Example ids |
|---|---|---|
| `weapon` | `client/src/models/weapons/preview.js` | `kr7`, `kr7@1` (lod 1), `frag`, `knife` |
| `character` | `client/src/entities/preview.js` | `alpha`, `bravo`, `alpha:run`, `bravo:crouch`, `alpha:leanleft`, `alpha:leanright`, `alpha:leanaim` (peek & fire at the sim's rates on a 2.8 s loop: in over `LEAN_IN_TIME`, held to 1.6 s, out over `LEAN_OUT_TIME`; `leanaim` aims too) |
| `prop`, `map` | `client/src/world/preview.js` | `container_20`, `sedan:red`; `testrange` |
| `material` | `client/src/materials/preview.js` | `concrete`, `plaster:3`, `finish:gunmetal` |
| `fx` | `client/src/fx/preview.js` | `impact:metal`, `explosion:frag`, `smoke`, `tracer`, `muzzle:kr7` |
| `viewmodel` | `client/src/view/preview.js` | `kr7`, `kr7:reload`, `longbow:ads`, `hammer:fire`, `knife`, `knife:slash` (the knife, 9.8: `draw`, `idle`, `slash`, `stab`, `kill`, `slashkill`, `miss`, `quick`, `combo`, `walk`, `sprint`, `sprintstop`, `sprintslash`, `throw`, `switch`, `predicted`, `hold` (FIRE held: slashes back to back), `holdair` (the same at nothing; its answers are the caller's)) |
| `audio` | `client/src/audio/preview.js` | `shot:kr7`, `explosion:frag` (draws waveform + spectrogram) |
| `ui` | `client/src/ui/shell/preview.js` | `menu`, `lobby`, `loadout`, `settings`, `postmatch` |
| `hud` | `client/src/ui/hud/preview.js` | `full`, `death`, `scoreboard`, `scope` |

Every kind already has a `preview.js` (skeleton or final), so each recipe of section 12 prints
`VIEWER READY` today; an owner replaces its preview together with its module. Each `preview.js`
exports:

```js
/** @type {Record<string, PreviewProvider>} keyed by kind */
export const previews = {
  weapon: {
    list() { return ['kr7', 'warden', /* ... */]; },
    async build(id, stage) {
      // create the asset; add 3D things to stage.scene yourself or return them as `object`
      return {
        object,                       // optional THREE.Object3D; the viewer adds it, frames it and removes it
        update(dt, time) {},          // optional per-frame hook
        dispose() {},                 // optional
        camera: { pos: [x, y, z], target: [x, y, z] },   // optional default framing
      };
    },
  },
};
```

`stage` = `{ THREE, renderer, scene, camera, overlay: HTMLElement, params: URLSearchParams, ctx,
setCamera(pos, target), sheet(times, label, stats?) }`. `sheet` opens a contact sheet
(`client/dev/sheet.js`, which only `viewer.js` imports) and returns `{ shoot(i), dispose() }`: a
preview calls `shoot(i)` in its `update` while it poses tile `i`, and the viewer copies the GL
canvas into that tile right after `stage.render()` of the same frame, labelled
`<label> <t>s <calls> calls` (`stats()` gives `{ calls }`; by default the stage's draw calls).
When every tile is in, the viewer shows the sheet over the stage (and sets `window.__vmSheet`).
The `viewmodel` preview's `vm=<script>&sheet=a:b:n | t,t,t` and the `character` preview's
`sheet=a:b:n | t,t,t` use it. `stage.ctx` is a best-effort `ctx`: real `events`, `settings`, `debug`,
`dom` (with `overlay` as hud / shell layer), a stage `engine` shim (`renderer`, `scene`, `camera`,
`viewScene`, `viewCamera`, `uniforms`, working `flashLight`, no-op `screenFx`, `setViewLight`,
`getMaxAnisotropy`, `project`, `getQuality`, `getStats`), `materials` and `weaponModels` if their
modules load and initialise (else `null`), `world` / `mapDef` when `map=` is given or the kind is
`map` (otherwise a flat 40 × 40 m concrete pad built with `MapBuilder`), and
`game` = `client/dev/mockGame.js`: an object with the full 9.3 getter surface that drives a real
`PlayerState` through the real shared sim (`stepPlayer`, `stepProjectile`) with scripted input and
emits the local events through `createSimEventEmitter` of `shared/simEvents.js` (never its own
mapping), so viewmodel / hud / fx / audio previews animate from real timers and real events.
Scripts (`anim`): `idle`, `walk`, `sprint`, `fire`, `reload`, `ads`, `switch`, `melee`, `throw`,
`cycle`, `dead`, `leanleft`, `leanright`, `leanads` (the lean, plus ADS for `leanads`, held 1.6 s
then upright 1.0 s, on a 2.6 s loop; the mock view carries the leaned eye and `lean`, and the
viewer's first-person camera rolls by `leanRoll(view.lean)`). (Should `simStatus().weapons` ever be false again, the scripts cannot produce
events: the viewer then prints `VIEWER NOTE sim placeholder` and previews render their static
pose.)

Besides the getters, `mockGame` exposes a small control surface for previews, as
`stage.ctx.game.dev` (it exists only on the mock; real code never touches it):

```js
dev.setWeapon(id: WeaponId)                 // respawn the mock player with this weapon in hand
dev.setScript(name)                         // one of the anim names above
dev.setDead(info | null)                    // { killerName, cause, headshot, killerHp, respawnIn } -> getDeathInfo(), alive = false
dev.setScores(rows: ScoreRow[], teamScores?: [number, number])
dev.setDummies(n)                           // n static RemotePlayerViews around the origin (alternating teams)
dev.emit(name, payload)                     // inject any bus event (e.g. HIT_DEALT, KILL) for HUD / audio previews
```

The viewer sets `window.__viewer = { ready, error, info: { triangles, drawCalls } }` and logs
`VIEWER READY <kind>:<id> tris=<n> calls=<n>` after the first frame that shows the asset (the
second frame; and not before every contact sheet the preview opened is complete), or
`VIEWER ERROR <message>` (also shown on the page) if the import, `build` or a frame throws.

### 11.4 Tools

- `tools/shot.mjs` (exists; nobody rewrites it) — `node tools/shot.mjs <url> <out.png> [--wait=ms]
  [--waitFor=js] [--eval=js] [--shots=N --interval=ms] [--keys=KeyW,Space] [--click] [--width
  --height --timeout]`. Prints console output, page errors and failed requests; exit code 1 on
  an uncaught page error. Software WebGL: 1–5 fps, never judge performance. It also renders
  `file://` URLs, which is how an SVG plan (recipe P) becomes a PNG you can look at.
- `tools/aimfeel-capture.mjs` (owner `netplay`) — `node tools/aimfeel-capture.mjs [--port=3137] [--out=dir]
  [--measure=N]`: headed Chrome on its own in-process server (never 3000), a bot match on the test range
  driven through `input.setOverride`: the Longbow scoped in, one round, out, and a KR-7 10-round burst
  on the sights and from the hip, in Classic then Steady (the setting changed in the match, as Settings does; 7.6 Aim feel). Logs the drawn camera
  and the scope HUD every frame, records a DevTools screencast and writes an MP4 a clip, A|B side
  by side, contact sheets and `measure.json` (needs ffmpeg). `--measure=N`: no pictures, quality low,
  N scope cycles a feel: the jump of each scoped round and the blink frames at the game's frame rate.
- `tools/gunfeel-audio.mjs` (owner `audio`) — `node tools/gunfeel-audio.mjs [--port=3174] [--guns=kr7,warden]
  [--low='{json}'] [--json=file] [--probe] [--spectrum] [--peaks]`: serves the checkout's own files (no
  Vite, no game server, never 3000) to headless Chrome and renders one local shot of each gun, each
  recorded variant, through the real audio engine in an OfflineAudioContext, Current then Heavy with
  the same seed (7.6 Gun feel): the share under 150 Hz, the 150–300 Hz band, the sample and momentary
  peaks, PASS or FAIL against the bar. `--low` tries other `HEAVY_LOW` values without editing them.
  `--sustained`: held fire instead (a 2 s KR-7 burst, 2 s of P9 taps), the shared compressor's gain
  reduction read 60 times a second and the level of a footstep at 1.0 s heard through it, Current and Heavy.
- `tools/dev.mjs` (owner `core`) — starts `server/index.js` and `vite` together (`PORT`,
  `VITE_PORT` env).
- `tools/rise-rate.mjs` (RISE, 6.4) — `node tools/rise-rate.mjs [--matches 30] [--maps drydock,sandhaven,railyard]
  [--tiers recruit,regular,veteran] [--bots 8] [--seed 1] [--json out.json] [--quiet]`: whole bot-only Rise
  matches in process (first to 50, 10 minutes, 8 bots) across the maps and the three tiers, at the lowest
  CPU priority; how the downs ended (rose, finished by hand, bled out; a down open at the end is left out),
  the per-match spread, and how many downs fired back. The `RISE` numbers are tuned with it to about
  25–35% risen.
  `--guided [--passive] [--newcomer recruit]`: guided matches instead, a bot standing in for the newcomer, each
  stopped once its first down has ended; `--passive`, the stand-in does nothing once down; the summary gives how
  long a first down that ended in a death was spent on the knees (6.6, a newcomer's first downs).
- `tools/bot-audit.mjs` (bots) — `node tools/bot-audit.mjs <map> <mode> <tier> <seed> <minutes> [none|proxy|idle|mid]
  [--out=dir]` or `--grid [--shift=n] [--probe=p] [--mode=m] [--tier=t] [--resume] [--out=dir]` (the audit's 30 cells and a frozen newcomer
  at its spawn, one child process each, in turn, at the lowest CPU priority; `--shift` adds n to every seed for more
  matches of the same cells, `--probe`, `--mode` and `--tier` play only those cells, `--resume` skips cells already written; the
  weak-human model is the bot code with a skill table under recruit's, bots-2's recruit values included): in-process bot-only
  matches with what a newcomer notices about the bots recorded per cell as JSON outside the repo (default the OS
  temp folder): finishing downed players, headshot eliminations, strafe reversals and standing still in fights,
  turning to a shot from behind, grenade dodges, and the guards (reaction, first shot, accuracy, kill rates, spawn
  kills, clumping, idle / wall-push / orbit rates, fire without sight). `tools/bot-audit-report.mjs <dir> [<dir2>]` prints the bots-2 targets and guards, two
  folders side by side (before, after).
- `tools/rise-check.mjs` (RISE) — `node tools/rise-check.mjs --port=3163 [--dist=dist] [--out=dir]
  [--quality=medium]`: headed Chrome on its own in-process server (never 3000 or 3100); an aim-driver plays
  the local player through `input.setOverride` and the bots are puppets placed through the server's objects:
  dropped, a kill from the knees and the rise, a finish, the third-person kneel near and far (both teams),
  a bleed-out. One MP4 a phase and the whole run, screenshots, `events.json`, `summary.json` with a verdict
  per step (exit 1 when one fails). The rise phase's `rose` counts a rise only from the server's `rise` of the
  local player in that phase, or its health at `RISE.RISE_HEALTH` after it on the same life (`tools/riseVerdict.mjs`
  `roseInPhase`, polish 3), never from being alive and standing, which a respawn also is.
- `tools/bodies-check.mjs` also covers RISE (`--downed-only`, or after the others unless `--no-downed`):
  a Rise match whose bots, both teams, are all dropped and held on their knees, looked at near (lod 0) and
  far (lod 1): every body drawn, kneeling (its head bone under 1.25 m), no NaN bones; then they rise.
- `tools/simparity.mjs` (owner `core`) — `node tools/simparity.mjs --url=http://localhost:<port>/
  [--map=testrange] [--ticks=3000]`: runs `simProbe` (section 5) in Node and, through
  `core.simprobe`, in a headless browser on the given running client (Vite dev server or the
  built bundle), prints both results and exits 0 only when the hashes are identical. Run by
  integration for every map; run it yourself after touching anything on the simulation path.
- `tools/botclient.mjs` (owner `server`) — `node tools/botclient.mjs --url=ws://host:port/ws
  [--room=CODE] [--n=4] [--seconds=30]`: headless clients that say `hello {v, build}`, join (or
  create) a room and send valid input with consecutive `seq`s; exits non-zero on any protocol
  error.
- `tools/concealed-kills.mjs` (owner `bots`) — `node tools/concealed-kills.mjs [--maps=…]
  [--seeds=1,2,3,4] [--minutes=6] [--bots=8] [--see-through] [--list]`: all-bot matches in
  process; every gun kill judged from the bodies of the tick before: was any of the killer's head,
  chest or legs in the victim's `sightLine` (unseen), did a bullet's line reach one anyway
  (concealed: only a sight blocker hid him), could the killer see the victim (blind).
  `--see-through` gives the bots the old vision (sight blockers ignored) for a comparison.
- `tools/kill-visibility.mjs` (owner `bots`) — `node tools/kill-visibility.mjs --url=… --map=…
  [--minutes=8]`: the same question on the real GPU in a live botplay match: at every gun kill
  the frame is drawn from the victim's eye toward the killer with and without him, and the
  killer's visible pixels counted; pictures of the kills with the killer hidden.
- `tools/bake-arsenal.mjs` (owner `uishell`) — bakes the Arsenal Board's pictures from the engine into
  `client/public/art/arsenal/` (WebP, transparent): the ten weapons' side views, lit as the loadout stage, in the stock
  finish, at about twice a card's size (`<id>.webp`; the primaries and the sidearms each drawn between their own fit
  and their group's common scale, so the long rifle stays the longest), and the twelve Finishes on a plate in the
  weapon finish shader (`finish-<id>.webp`). It serves `client/dev/arsenal.html` with Vite on `VITE_PORT` (never 3000)
  and encodes in the browser; the gear (`flash`, `smoke`, `frag`, `knife`) is baked the same way, each filling its picture;
  tests/uishell-arsenal-model caps the bytes (16 KB a picture, 6 KB a Finish, 110 KB in all).
- `tools/loadout-v4-check.mjs` (owner `uishell`) — the real-browser check of the Arsenal Board: the four paths to a new
  Primary with real pointer clicks (each at most two, counted and printed: from Home, the private-room lobby, the Pause, and
  with `--death` the death card in a match against bots: ten tries, each ending alive with the new primary and the board closed, through the door a player has: the card's button with a free cursor, [L] with the mouse captured; then the held respawn: a pick made past the normal respawn time spawns at once, ‹ BACK spawns with the kit in use, a board left alone closes at the cap, and a death left alone respawns at the normal time; `--hold-only` runs only that part; `--preround` presses L in a real pre-round, picks, and checks that the board closes when the round goes live and one click gives the player back the game, not a shot; the death card is measured once settled, since it rises 14 px as it comes in), `--headed` in a visible Chrome and `--video <dir>` an MP4 of each (Chrome's screencast, the system ffmpeg);
  then on the board with the mouse only (the Sidearm; a locked Finish and its level; the tabs; ‹ HOME; a reload keeping the
  kit), the keys and a pad, an account's tabs and a level-6 guest's finish and second loadout on the viewer, and the four sizes (`--shots`).
- `tools/board-width-check.mjs` (owner `uishell`) — the Arsenal Board's widths, measured in a real
  Chrome: for every size it opens the board, writes the picture and measures every card's own text
  against the room it has (a clipped line is one whose text is wider than its box), and says which card
  is cut. It is how the seventh gun's narrower cards were found: the class line said "LIGHT MACHINE
  G..." at 1280 and below, so a card too narrow for its class now says the shooter's short word
  (`SHORT_CLASS`) instead, and nothing on the board is cut from 1180 px wide up. Takes a running build
  on a free port (never 3000); exits 1 when a card is cut.
- `tools/nav-check-home-lobby.mjs`, `tools/settings-nav-check.mjs` and `tools/nav-check-screens-v3.mjs` (owner
  `uishell`) — real-browser keyboard and gamepad checks of the v3 screens (Home and the Lobby; Settings and
  Controls; Post-match and Profile): real keys, and a pad played the way `core/input.js` plays it (the
  d-pad and B as a keydown dispatched on the focused element, A as a `click()` on the focused button). Each
  takes a running build on a free port (never 3000); the v3 screens' check also takes a Vite dev server, whose
  viewer plays the post-match (`ui:postmatch:live`). Each prints PASS / FAIL lines and exits 1 on a failure.
- `tools/rating-sim.mjs` (owner `server`) — `node tools/rating-sim.mjs [--strong 11] [--weak 10] [--skill 1500] [--low 650]
  [--seed 7] [--out file]`: the skill curve through the real RoomManager, report and record (6.7 "Skill rating"), no sockets:
  a new guest's Quick Plays, fights settled by the Elo odds of the ratings, a table of the rating and the bot mix per match.
- `tools/onboarding-check.mjs` (owner `uishell`) — `npx vite build && node tools/onboarding-check.mjs [--port 3157]
  [--headless] [--shots <dir>]`: a brand-new player's first session in a visible Chrome, on its own server in process with a
  fresh `DATA_DIR` (never 3000 or 3100): PLAY's pulse, the guided match (recruit bots, checked on the server), each Guide
  prompt screenshotted then done with real keys and mouse (the input override where Chrome grants no lock), Pause's SKIP
  TIPS, a death for the Loadout prompt and the match's end (both dealt through the server object it owns), the Debrief's
  ready line, Home's Training line, a second PLAY that is not guided. The `hud.guide` command (9.13) says what the Guide
  shows and has done. Prints PASS / FAIL lines and exits 1 on a failure.
- `tools/onboarding-crowd-check.mjs` (owner `server`) — `npx vite build && node tools/onboarding-crowd-check.mjs [--port 3161]
  [--headless] [--shots <dir>]`: friends on one Wi-Fi: five brand-new players (a fresh browser context each, one
  `X-Forwarded-For`, the server in process with `TRUST_PROXY=1` and a fresh `DATA_DIR`) press PLAY in a row; each must land
  in a match, the first `MAX_GUIDED_ROOMS` guided, the rest in one ordinary match, nobody refused, the guided scoreboards
  without a code. PASS / FAIL lines, exit 1 on a failure.
- `tools/spawn-swap-check.mjs` (owner `server`) — `npx vite build && node tools/spawn-swap-check.mjs [--port=3187] [--out=<dir>]
  [--quality=low]`: the spawn swap (4.2) in a visible Chrome on its own in-process server, in a private room made and started
  from Home as a player does (a mouse player's lock, Pause and CLICK TO RESUME; no autoplay), its bots standing still, with the
  real keyboard and mouse: L at a respawn, the board's "Applies now · N", a click on the Longbow that closes the board by that
  click, takes the pointer back and puts the gun in the hands at once (the server's state and the page's agree; the pick's own
  main-thread work and the long tasks around it are printed); the next life's prompt, then a shot first (the prompt gone, L
  ignored, the Pause's board "Applies at next spawn", the pick waiting for the life after); a re-equip with nothing over the
  view, the drawn gun model and its height every frame, judged by time against the blend (`tools/swapVerdict.mjs`,
  tests/tools-swap-verdict: one verdict at any frame rate); a hit with the board up (it closes at once); the board closing
  when the window runs out; a spawn at the hold's cap with CLICK TO RESUME beside the prompt. PASS / FAIL lines,
  screenshots, frames and summary.json, exit 1 on a failure.
- `vite.config.js` (architect) keeps one dependency cache per dev-server port
  (`node_modules/.vite-<VITE_PORT>`): several owners run dev servers side by side, and a shared
  cache would be rewritten under a running server whenever another one discovers a new
  `three/addons` import. Always start Vite with `VITE_PORT` set (recipe V).

### 11.5 Ports

Use only the ports your task assigns. If it assigned none, use your row (server `PORT`, vite
`VITE_PORT`); never use 3000 or 5173 in automated checks. Start servers in the background, and
always stop them by exact port: `lsof -ti tcp:<port> | xargs -r kill`.

| Owner | PORT / VITE_PORT | Owner | PORT / VITE_PORT |
|---|---|---|---|
| core | 4100 / 4101 | viewmodel | 4180 / 4181 |
| sim | 4105 / 4106 | characters | 4190 / 4191 |
| server | 4110 / 4111 | fx | 4200 / 4201 |
| bots | 4120 / 4121 | audio | 4210 / 4211 |
| netplay | 4130 / 4131 | uishell | 4220 / 4221 |
| engine | 4140 / 4141 | hud | 4230 / 4231 |
| materials | 4150 / 4151 | map-drydock | 4240 / 4241 |
| environment | 4160 / 4161 | map-sandhaven | 4250 / 4251 |
| weaponmodels | 4170 / 4171 | map-railyard | 4260 / 4261 |

---

## 12. Verification recipes

Run from the project root. `<port>` = your `VITE_PORT`. A check "passes" only if the command
exits 0 and prints no `[pageerror]` / `VIEWER ERROR` line. Report the commands you ran and what
they printed; never claim a check you did not run. Every recipe below works on the tree as it is
(1.4): the first thing to do with your recipe is to run it once before you change anything.

Lines in `tools/shot.mjs` output that are **not** failures: the Vite dev server reloads every
open page whenever any owner saves a file under `shared/` or a file your page imports, which
shows up as `[requestfailed] … net::ERR_ABORTED` and as a repeated `VIEWER READY`. A
`[pageerror]`, a `VIEWER ERROR`, a non-zero exit code, an `[http 404]` or `[http 500]` line, or
an entry in `window.__bl.errors` is a failure.

Common building blocks:

```sh
# S  syntax of every file you own (repeat per directory)
find <dir> -name '*.js' -print0 | xargs -0 -n1 node --check

# B  bundle your subtree (catches bad imports and exports). CSS and fonts are handled.
npx esbuild <entry.js> --bundle --format=esm --platform=browser --log-level=warning \
  --loader:.woff2=file --loader:.woff=file --outdir=.shots/<owner>/bundle

# T  tests: YOUR gate is your own files plus the shared suite
node --test tests/<owner>-*.test.js tests/shared-*.test.js

# V  viewer screenshot (start vite in the background first, stop it afterwards).
#    PORT = your server port (so /ws never proxies to 3000), VITE_PORT = your vite port (also selects your own dep cache)
PORT=<your PORT> VITE_PORT=<port> npx vite --port <port> --strictPort &
node tools/shot.mjs "http://localhost:<port>/dev/viewer.html?asset=<kind>:<id>" .shots/<owner>/<name>.png \
  --waitFor="window.__viewer && (window.__viewer.ready || window.__viewer.error)" --timeout=120000
lsof -ti tcp:<port> | xargs -r kill

# P  plan view of a map storey (no server, no 3D needed): SVG -> PNG
node --input-type=module -e "import { loadMap } from './shared/maps/index.js'; import { mapPlanSvg } from './shared/maps/plan.js'; import { writeFileSync, mkdirSync } from 'node:fs'; mkdirSync('.shots/<owner>', { recursive: true }); writeFileSync('.shots/<owner>/plan-y0.svg', mapPlanSvg(await loadMap('<id>'), { y: 0, scale: 14 }));"
node tools/shot.mjs "file://$PWD/.shots/<owner>/plan-y0.svg" .shots/<owner>/plan-y0.png --width=1400 --height=1200 --wait=300

# SIM  which shared/sim files are still placeholders (today: all true, placeholders [])
node -e "import('./shared/simStatus.js').then(m => console.log(m.simStatus()))"

# PAR  the browser simulates exactly like the server (needs a running client: vite, or the built bundle on your PORT)
node tools/simparity.mjs --url=http://localhost:<port>/ --map=<id>

# PLAY the whole game end to end against bots, driven by a script: 20 s of play, then the error
#      list, render stats, netcode counters and score (tools/shot.mjs runs --eval BEFORE --wait,
#      so the eval itself waits). Start `PORT=<your PORT> node server/index.js &` first; stop
#      both servers afterwards.
node tools/shot.mjs "http://localhost:<port>/?autoplay=1&map=testrange&mode=tdm&bots=5&botplay=1&mute=1&quality=low" .shots/<owner>/play.png \
  --waitFor="window.__bl && window.__bl.ready" --wait=500 --timeout=120000 \
  --eval="new Promise((done) => setTimeout(() => done(JSON.stringify({ errors: window.__bl.errors, stats: window.__bl.stats(), net: window.__bl.exec('game.netstats'), scores: window.__bl.ctx.game.getTeamScores() })), 20000))"
```

Then **look at the PNG** (Read tool) and judge it against the SPEC's product bar.

**Rules for tests** (all owners):

- Your gate is block T. The full `npm test` runs every owner's files against whatever state the
  other fifteen owners are in; it is run and triaged at integration, and a red test in a file you
  do not own is not yours to fix (report it).
- A test MUST NOT listen on a fixed TCP port (`startServer({ port: 0 })` and use the returned
  port), MUST close everything it opens (servers, sockets, timers) so `node --test` exits, and
  MUST finish in under 20 s per file.
- A test that needs a peer's module MUST `import()` it dynamically and skip, with the reason,
  when the file is absent (`{ skip: 'server/bots/index.js not present yet' }`).
- A test whose outcome depends on real collision, hit zones, movement or weapon rules MUST read
  `simStatus()` (`shared/simStatus.js`) and **skip with that reason if the part it needs is a
  placeholder**. The simulation is real today, so nothing skips; the rule keeps a broken or
  reverted sim file from letting such a test pass on a flat floor without testing anything.
  Integration runs the suite with `BL_REQUIRE_SIM=1`, which turns any placeholder into a failure.
- Only the integration step runs `vite build` / `npm run build` / `npm run play`: they empty
  `dist/`, which another owner's server may be serving.
- **The integration gate** (what the tree passes today and must still pass with your work in
  it): `BL_REQUIRE_SIM=1 npm test`; `npx vite build` without warnings; recipe PLAY on the Vite
  server and on the built bundle with `errors: []` and no `[pageerror]`; recipe PAR printing
  `simparity: OK` for every available map; `node tools/botclient.mjs --url=ws://localhost:<PORT>/ws
  --n=2 --seconds=30 --bots=4` ending with `botclient: OK`; and every public member of section
  6 / 9 still present on its module.

| Owner | S | B entry | T | V / other |
|---|---|---|---|---|
| core | `client/src/core client/dev` + `node --check tools/dev.mjs client/src/main.js client/src/app.js` | `client/src/main.js` | `tests/core-*.test.js` (settings validation incl. `reset()` keeping callsign / loadout, params parsing incl. `cam` in radians, the app state machine and `loadWorld` serialisation of 7.1 / 7.4 against fake subsystems) | shot of `/` (menu; works with every peer missing: errors are shown, not thrown) and of `/dev/viewer.html?asset=prop:crate_wood_m`; `/?map=testrange&cam=0,6,14,0,-20&mute=1` shows the world (no netplay needed); `/?offline=1&map=testrange` reaches `window.__bl.ready`; recipes PLAY and PAR |
| sim | `shared/sim` | — | `tests/sim-*.test.js`: determinism (same cmds → identical states), collision / step-up / **ground snap: walking and sprinting down the testrange stairs and ramp never clears `onGround` and never sets `out.landed`** / slide / fall damage, raycast and `traceBullet` (wood wall passes, concrete stops, crate prop passes for the shotgun), every weapon rule of 5.3 including: one FIRE tap while sprinting gives exactly one shot `sprintOutTime` later for all 10 weapons and sprint resumes afterwards; one press during `SHELL_LOOP` gives exactly one shot after `SHELL_END`; `adsIn` / `adsOut` always pair; `subTick` keeps a held burst on the `fireInterval` grid; `rayVsPlayer` zones; no stray `PlayerState` fields. The existing `tests/shared-*.test.js` must still pass (among them `shared-determinism`: no engine-dependent `Math` on the simulation path), and `simStatus().all` must stay `true` | `node -e "import('./shared/sim/playerSim.js')"`; recipe SIM; recipe PAR after any change |
| server | `server` (excluding `server/bots`) + `node --check tools/botclient.mjs` | — | `tests/server-*.test.js`: room lifecycle, host promotion, settings validation (a room on `testrange` is accepted after a non-dev map was registered), join during `POST` gets no `matchStart`, an in-process match with stub brains running 60 simulated seconds, **clock**: after a simulated 500 ms stall `pump(t)` leaves `t − match.time < TICK_MS`; **input**: a 3-tick starve while LETHAL / FIRE / ADS are held causes no throw, no second shot and no ADS drop; 180 cmds/s are simulated at ≤ 1.05 steps per tick; a `seq` gap is rejected and re-based; a cold `{"t":"input"}` frame is refused; **respawn**: die on slot 1 → no `switchStart` in the first second after the spawn; spawn protection blocks frag damage; `matchEnd` is sent after the snapshot carrying the last kill; lag-comp history (shot and melee); snapshot encode / decode. Combat tests fabricate a `ShotAction` and call `resolveShot` directly, and skip per `simStatus()`. `tests/integration-botmatch.test.js`: real bots on `testrange`, 60 simulated seconds, at least one kill, no exception, no NaN (skips while `server/bots/index.js` is absent or `simStatus().all` is false) | `PORT=<port> node server/index.js &` then `curl -s localhost:<port>/healthz`; `node tools/botclient.mjs --url=ws://localhost:<port>/ws --n=4 --seconds=10`; kill by port. `README.md` commands are run once as written |
| bots | `server/bots` | — | `tests/bots-*.test.js`: nav grid on `testrange` connects every spawn pair and agrees with `spawnReachability` (skip per `simStatus().world`), `prepareBots` returns within 2 ms, a brain against a fake `BotMatchApi` never returns NaN and never fires without `canSee`, think time budget; `tests/bots-sight.test.js`: in a real `Match`, a bot never picks up an enemy hidden by sight blockers alone, aims only at the parts of one partly in view, and turns to the gunfire of a hidden one without shooting | — |
| netplay | `client/src/net client/src/game` | `client/src/game/index.js` and `client/src/net/index.js` | `tests/netplay-*.test.js`: interpolation buffer incl. the adaptive `interpDelay`, the death / respawn rules for `RemotePlayerView.alive`, reconciliation (replay equals straight run), dead cmds carry `buttons 0 / slot 0` (Gun Game: the rung's slot; a knife-rung respawn at 10+10 ticks shows only the knife), the leave sequence order of 8.6, clock sync filter, no reconnect after close 4001 / 4008 (pure logic files must import without a DOM) | `/?offline=1&map=testrange&dummies=4&mute=1` → `--waitFor="window.__bl && window.__bl.ready"`; recipe PLAY, where `game.netstats` must show corrections only for the join, deaths and respawns (a healthy local run: about 5 in 1500 reconciles, none naming `x`, `z`, `vx` or `vz` alone); recipe PAR |
| engine | `client/src/render` | `client/src/render/index.js` | — | own harness `client/src/render/dev/harness.html` (sky, sun shadow, a few test meshes, every `screenFx` call) → shots per quality preset |
| materials | `client/src/materials` | `client/src/materials/index.js` | `tests/materials-*.test.js` (catalogue coverage: every `SURFACE_IDS` entry and finish id resolves) | V `material:<id>` for all 20 surfaces + finishes (a contact sheet is fine) |
| environment | `client/src/world` | `client/src/world/index.js` | `tests/environment-*.test.js` (every `PROP_IDS` entry has a builder — pure registry check; a cancelled `buildMap` resolves `null` if the builder imports under Node) | V `prop:<id>` for every prop, `map:testrange` from 3 camera poses (`cam=`) |
| weaponmodels | `client/src/models/weapons` | `client/src/models/weapons/index.js` | `tests/weaponmodels-*.test.js` (if the builders import under Node: every `WeaponDef.anchors` and `WeaponDef.parts` name present for all ids and both LODs, every part has a finite `userData.grab`) | V `weapon:<id>` for 10 weapons × 2 LODs + `frag`, `flash`, `smoke`, `knife`, `shell_12g`, `speedloader_44` |
| viewmodel | `client/src/view` | `client/src/view/index.js` | — | V `viewmodel:<id>` and `viewmodel:<id>:<anim>` (`fire`, `reload`, `ads`, `sprint`, `switch`) with `--shots=4 --interval=400` |
| characters | `client/src/models/character client/src/entities` | `client/src/entities/index.js` | — | V `character:alpha`, `character:bravo`, `:run`, `:crouch`, `:aim`, `:dead` with `ruler=1`; the knife: `:knife`, `:slash`, `:slashchain` (FIRE held: forehand and backhand in turn), `:stab` (`scan=1` for the scan soldier) |
| fx | `client/src/fx` | `client/src/fx/index.js` | — | V `fx:<id>` with `--shots=4 --interval=250` for each effect |
| audio | `client/src/audio` | `client/src/audio/index.js` | `tests/audio-*.test.js` (pure recipe / mix-table logic) | V `audio:<id>` (waveform + spectrogram image) for each weapon class, explosion, footstep classes; the earshot tools may be used on an `OfflineAudioContext` render if you can export one |
| uishell | `client/src/ui/shell client/src/ui/styles` | `client/src/ui/shell/index.js` | — | V `ui:<screen>` for every screen and panel at 1280×720 and `--width=1920 --height=1080` |
| hud | `client/src/ui/hud` | `client/src/ui/hud/index.js` | — | V `hud:full`, `hud:death`, `hud:scoreboard`, `hud:scope` (also `hud:scope:z4` / `:z6` / `:z10`) |
| map-drydock / map-sandhaven / map-railyard | `node --check shared/maps/<id>.js` | — | `tests/map-<id>-*.test.js`: `validateMap(def)` is `[]`, ≥ 8 / 8 / 16 spawns, solid and prop budgets, **`spawnReachability(def)` returns `ok: true`** (`shared/maps/reach.js`; do not write your own flood fill), every walkable gap ≥ 1.0 m | `node -e "import('./shared/maps/index.js').then(async m => { const d = await m.loadMap('<id>'); console.log(d.solids.length, d.props.length, d.hash); })"`; **recipe P for every storey** (`y: 0` and the upper floor height) and look at the PNGs: lanes, cover every 5–8 m, sight lines, spawn safety, nothing coplanar; then `/?map=<id>&cam=…&mute=1` (world-only preview, 11.1) or V `map:<id>` from at least 6 `cam=` poses; `node --test tests/shared-determinism.test.js` (it scans your file for engine-dependent maths, 5.6) and recipe PAR with `--map=<id>`; recipe PLAY with `map=<id>` |

The viewer and a skeleton of every peer exist (1.4), so most checks run in the real viewer or
the real app. When a peer cannot yet show what you need (its skeleton is a no-op there, or its
owner has it broken at the moment), build a private harness under your own `dev/` folder (1.2)
that sets up a minimal three.js stage **with the pinned stage values of 11.3** (copy them from
`client/dev/stage.js`) and a mock `ctx` (`events = createEventBus()` from `shared/events.js`),
verify there, and say so in your output. Never create or edit a file at a path another owner
owns, not even to fix it.

---

## 13. Catalogues

Generated from `shared/`. If a number here ever differs from the code, the code wins.

### 13.1 Constants digest (`shared/constants.js`)

```js
GAME_VERSION = '1.0.0'          // BUILD_ID (shared/build.js) = GAME_VERSION + '+' + RULES_HASH
PROTOCOL_VERSION = 25                // bump when the wire layout or the state fields change (4.1)
SIM_REVISION = 5                     // bump when simulation behaviour changes without a table change (4.1)
TICK_RATE = 60
SNAPSHOT_RATE = 30
SNAPSHOT_EVERY = 2
INTERP_DELAY_MS = 100           // minimum; adapts up to
INTERP_DELAY_MAX_MS = 250
MAX_EXTRAPOLATE_MS = 100
LAG_COMP_MAX_MS = 300
HISTORY_MS = 1000
PING_INTERVAL_MS = 1000
MAX_STEPS_PER_FRAME = 5
MAX_PLAYERS = 12
MAX_BOTS = 11
TEAM = {NONE: 0, ALPHA: 1, BRAVO: 2}
TEAM_NAMES = ['', 'CROWN', 'UNBOWED']
MODE_IDS = ['tdm', 'ffa', 'gungame', 'killconfirmed', 'rise']
QUICK_PLAY_MODES = ['tdm', 'ffa', 'gungame', 'killconfirmed', 'rise']
MODE_NAMES = {tdm: 'Team Deathmatch', ffa: 'Free-For-All', gungame: 'Gun Game', killconfirmed: 'Kill Confirmed', rise: 'Rise'}
BOT_DIFFICULTIES = ['recruit', 'regular', 'veteran']
NAME_MIN = 2
NAME_MAX = 16
CHAT_MAX = 120
ROOM_CODE_LENGTH = 5
ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
BUTTON = {FORWARD: 1, BACK: 2, LEFT: 4, RIGHT: 8, JUMP: 16, CROUCH: 32, SPRINT: 64, FIRE: 128, ADS: 256, RELOAD: 512, MELEE: 1024, LETHAL: 2048, TACTICAL: 4096, TAC_SPRINT: 8192, LEAN_LEFT: 16384, LEAN_RIGHT: 32768}
BUTTON_MASK = 65535
LEAN_BUTTONS = 49152            // BUTTON.LEAN_LEFT | BUTTON.LEAN_RIGHT
ANGLE_DECIMALS = 5
CMD_QUEUE_MAX = 30
CMD_CATCHUP_PER_TICK = 3
CMD_STARVE_GRACE_TICKS = 6      // ticks the server waits (stepping nothing) before idle steps
CMD_STALL_GRACE_TICKS = 18      // ... for a stall a full stall budget forgives
CMD_STALL_REFILL_TICKS = 600
CMD_CREDIT_PER_TICK = 1.05
CMD_CREDIT_MAX = 8
CMD_CREDIT_STALL_MAX = 30
MAX_CMDS_PER_MESSAGE = 8
MAX_SEQ = 2147483647
MAX_CLIENT_FRAME_BYTES = 4096
WS_CLOSE = {NORMAL: 1000, VERSION: 4001, ABUSE: 4008, SHUTDOWN: 4009}
WS_PING_INTERVAL_MS = 2000
WS_PING_MISSES = 5
MOVE = {HULL_HALF: 0.35, HULL_STAND: 1.8, HULL_CROUCH: 1.2, EYE_STAND: 1.62, EYE_CROUCH: 1.05, CROUCH_TIME: 0.16, WALK_SPEED: 4.6, SPRINT_SPEED: 6.9, CROUCH_SPEED: 2.4, BACK_MULT: 0.85, STRAFE_MULT: 0.92, ACCEL_GROUND: 40, DECEL_GROUND: 46, ACCEL_AIR: 6, GRAVITY: 20, JUMP_VELOCITY: 6.6, TERMINAL_VELOCITY: 45, STEP_UP: 0.45, SLIDE_TIME: 0.9, SLIDE_SPEED: 9, SLIDE_END_SPEED: 4.4, SLIDE_COOLDOWN: 0.8, SLIDE_MIN_SPEED: 5, FALL_SAFE: 5, FALL_LETHAL: 14, STRIDE_WALK: 1.55, STRIDE_SPRINT: 2.05, STRIDE_CROUCH: 1.25, HARD_LANDING_SPEED: 10.3, FALL_GRAVITY_MULT: 1.3, LAND_SPEED_MULT: 0.82, LAND_SLOW_AIRTIME: 0.15, TAC_SPRINT_MULT: 1.2, TAC_SPRINT_OUT_MULT: 1.6, STAMINA_SPRINT_TIME: 8, STAMINA_TAC_DRAIN: 3, STAMINA_TAC_MIN: 0.25, STAMINA_TAC_END: 0.125, STAMINA_JUMP: 0.1, STAMINA_MANTLE: 0.08, STAMINA_SLIDE: 0.06, STAMINA_DELAY: 0.9, STAMINA_REST_TIME: 4.5, STAMINA_WALK_TIME: 6.5, STAMINA_RESUME: 0.3, LEAN_DIST: 0.38, LEAN_DROP: 0.04, LEAN_ROLL_DEG: 11, LEAN_IN_TIME: 0.16, LEAN_OUT_TIME: 0.14, LEAN_SPEED_MULT: 0.85, LEAN_HEAD_HALF: 0.15, MANTLE_MIN: 0.5, MANTLE_MAX: 1.6, MANTLE_MAX_AIR: 1, MANTLE_TOP: 1.55, MANTLE_PROBE: 0.3, MANTLE_REACH: 0.85, MANTLE_TIME: 0.1, MANTLE_TIME_PER_M: 0.2, MANTLE_FORWARD_TIME: 0.2, MANTLE_EXIT_SPEED: 2.5, MANTLE_MIN_AIR: 0.1, MANTLE_AIR_VY: 3, MANTLE_CATCH_VY: 8, MANTLE_PROBE_H: 0.02, MANTLE_AIR_MARGIN: 0.05, MANTLE_TOP_SLACK: 0.002}
HEALTH_MAX = 100
REGEN_DELAY = 5
REGEN_RATE = 25
RESPAWN_DELAY = 4
RESPAWN_HOLD_MAX = 10
SPAWN_PROTECTION = 1.5
SPAWN_SWAP_MS = 5000          // the spawn swap window (4.2 setLoadout, 4.3 spawnSwap)
CORPSE_LINGER = 10
RISE = {GRACE: 1.5, DOWN_HEALTH: 70, BLEED_OUT: 9, RISE_HEALTH: 50, RISE_PROTECTION: 0.5}
KILL_PLANE_MARGIN = 6
SCORE = {KILL: 100, HEADSHOT: 25, ASSIST: 50, CONFIRM: 100, DENY: 50, BOUNTY: 150}
ASSIST_MIN_DAMAGE = 30
ASSIST_WINDOW = 8
MULTIKILL_WINDOW = 4
POINT_BLANK_DISTANCE = 3
REVENGE_WINDOW = 20
LONGSHOT_DISTANCE = 40         // or rangeNear x LONGSHOT_RANGE_MUL when that is nearer
LONGSHOT_RANGE_MUL = 1.5
QUICK_DRAW_WINDOW = 1
SAVIOR_WINDOW = 2
BLINDSIDE_FACING = -0.7071       // cos 135°: the killer more than 135° off the victim's view
NO_SCOPE_ADS = 0.5
COMEBACK_DEATHS = 4
BUZZER_BEATER_WINDOW = 5
SHUTDOWN_STREAK = 5
MEDAL_XP = {common: 5, skill: 15, rare: 40}
SWEEP_EVERY_KILLS = 3
SWEEP_DURATION = 15
MINIMAP_FIRE_PING = 2
MEDAL = {FIRST_BLOOD: 1, HEADSHOT: 2, DOUBLE_KILL: 4, TRIPLE_KILL: 8, LONGSHOT: 16, REVENGE: 32, QUAD_KILL: 64, MASSACRE: 128, POINT_BLANK: 256, QUICK_DRAW: 512, BOOM: 1024, SAVIOR: 2048, BLINDSIDE: 4096, NO_SCOPE: 8192, HUMILIATION: 16384, COMEBACK: 32768, BUZZER_BEATER: 65536, UNKNEELED: 131072, SHUTDOWN: 262144}
PHASE = {LOADING: 0, PREROUND: 1, LIVE: 2, POST: 3}
PHASE_NAMES = ['loading', 'preround', 'live', 'post']
LOAD_WAIT_MS = 10000
PREROUND_MS = 5000
SUMMARY_IDLE_MS = 600000         // a player left this long on a public summary without a request is sent Home
ANNOUNCE = {MATCH_LIVE: 1, ONE_MINUTE: 2, LEAD_TAKEN: 3, LEAD_LOST: 4, NEAR_VICTORY: 5, TIED: 6}
ZONE = {HEAD: 0, TORSO: 1, LIMB: 2, NONE: 3}
HIT_KIND = {NONE: 0, WORLD: 1, PLAYER: 2}
MAX_PENETRATIONS = 3
MAX_PEN_PATH = 0.3
PEN_MIN_DAMAGE_MUL = 0.4
HITBOX = {LEGS_RADIUS: 0.24, TORSO_RADIUS: 0.3, HEAD_RADIUS: 0.16, STAND: {legsTop: 0.95, torsoTop: 1.5, headY: 1.64}, CROUCH: {legsTop: 0.5, torsoTop: 0.9, headY: 1.04}}
SOLID = {NO_RENDER: 1, PLAYER_PASS: 2, BULLET_PASS: 4, PROP: 8, STEP: 16, NO_DECAL: 32, CLIP: 64, HOLLOW: 128}
RAY = {BULLET: 4, SHOT: 132, PLAYER: 2, OBJECT: 66, ALL: 0}
PROP_BLAST = {radius: 4.0, innerRadius: 1.0, maxDamage: 55, minDamage: 8}
PROP_DAMAGE_SCALE = 0.4
PFLAG = {ALIVE: 1, CROUCHED: 2, SPRINTING: 4, SLIDING: 8, ADS: 16, RELOADING: 32, FIRING: 64, ON_GROUND: 128, SPAWN_PROT: 256, SWITCHING: 512, EQUIP: 1024, MELEE: 2048, STAB: 4096, DOWNED: 8192}
FIRING_FLAG_MS = 150
RELOAD = {NONE: 0, MAG: 1, SHELL_START: 2, SHELL_LOOP: 3, SHELL_END: 4}
EQUIP_PHASE = {NONE: 0, COOK: 1, WINDUP: 2, RECOVER: 3}
EQUIP_KIND = {NONE: 0, LETHAL: 1, TACTICAL: 2}
KNIFE_SLOT = 2
MELEE_KIND = {QUICK: 0, SLASH: 1, STAB: 2}
STEP_KIND = {WALK: 0, SPRINT: 1, CROUCH: 2}
FIRE_BUFFER = 0.1
AUTO_RELOAD_WAIT = 0.2          // s on the fire clock: the longest a held trigger waits for the auto-reload (5.3 rule 6)
THROW_WINDUP = 0.18
THROW_RECOVER = 0.38
PROJECTILE_RADIUS = 0.06
PROJECTILE_BOUNCE_FRICTION = 0.8
PROJECTILE_BOUNCE_MIN_SPEED = 1.5
PROJECTILE_REST_SPEED = 0.9
SMOKE_BLOCK_FRACTION = 0.85
TEAM_KIT = {0: {fabric: 0x6b6a58, gear: 0x4a4a40, glove: 0x2b2b28, armband: 0x9aa1a7},
            1: {fabric: 0x6f6a45, gear: 0x8a7a55, glove: 0x3a3426, armband: 0xb7a66a},
            2: {fabric: 0x776b58, gear: 0x4a5058, glove: 0x1f2328, armband: 0x6f86a8}}
RENDER_ORDER = {STATIC_DECAL: 1, FX_DECAL: 2, WATER: 3, PARTICLES: 10, SMOKE: 11, NAME_TAG: 20, VIEW_FLASH: 30}
DECAL_OFFSET = {STATIC: 0.005, FX: 0.01}
MAP_MAX_LIGHTS = 16
MAP_ACTIVE_LIGHTS = 6
MIN_TEAM_SPAWNS = 8
MIN_FFA_SPAWNS = 16
SCORE_LIMITS = {tdm: [25, 50, 75, 100], ffa: [15, 25, 35, 50], gungame: [11], killconfirmed: [25, 50, 75], rise: [25, 50, 75, 100]}
DEFAULT_SCORE_LIMIT = {tdm: 50, ffa: 25, gungame: 11, killconfirmed: 50, rise: 50}
TAG_RADIUS = 1.2
TAG_LIFE_MS = 30000
TAG_LIFT = 0.55
TAG_SEEK = 15
AMMO_DROP_RADIUS = 1.2
AMMO_DROP_LIFE_MS = 30000
AMMO_DROP_LIFT = 0.12
AMMO_DROP_CAP = 16
TIME_LIMITS = [5, 10, 15, 20]
DEFAULT_TIME_LIMIT = 10
DEFAULT_BOT_COUNT = 5
DEFAULT_BOT_DIFFICULTY = 'regular'
PITCH_LIMIT = 1.55334   // 89 degrees
DT = 1 / 60;  TICK_MS = 1000 / 60
```

`DECAL_KINDS`: `oil_stain`, `crack`, `tyre_marks`, `road_line`, `road_dash`, `arrow`, `hazard_stripes`, `stencil_text`, `water_stain`, `grime`, `rust_streak`, `scorch`, `manhole`, `drain`, `sand_drift`, `poster`, `graffiti`, `patch`, `puddle`, and the photo kinds `photo_streaks`, `photo_streak`, `photo_patch`, `photo_line`, `photo_dash` (9.7, Photo decals).

`ERR` codes: `VERSION`, `BAD_MESSAGE`, `RATE_LIMIT`, `NAME_INVALID`, `NOT_IN_ROOM`, `ALREADY_IN_ROOM`, `ROOM_NOT_FOUND`, `ROOM_FULL`, `NOT_HOST`, `BAD_SETTINGS`, `MAP_UNAVAILABLE`, `NOT_ALLOWED`, `SERVER_FULL`.

### 13.2 Weapons (`shared/weapons.js`)

Wire index = row order. Angles are shown in **degrees** here; the defs store radians.

**Core stats**

| # | id | name | class | slot | mode | mag | reserve | rpm | pellets | dmg near→far | range near / far / max (m) | head× | limb× | penPower |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 | `kr7` | KR-7 | ar | primary | auto | 30 | 120 | 720 | 1 | 30→22 | 25 / 60 / 300 | 1.5 | 0.9 | 1 |
| 1 | `warden` | Warden-H | br | primary | semi | 20 | 80 | 380 | 1 | 55→44 | 35 / 80 / 400 | 2 | 0.9 | 1.5 |
| 2 | `vesper` | Vesper-9 | smg | primary | auto | 32 | 160 | 920 | 1 | 24→14 | 10 / 28 / 200 | 1.5 | 0.9 | 0.6 |
| 3 | `hammer` | Hammer-12 | shotgun | primary | pump | 6 | 30 | 70 | 8 | 17→5 | 7 / 22 / 60 | 1.5 | 0.9 | 0.4 |
| 4 | `longbow` | Longbow .338 | sniper | primary | bolt | 5 | 25 | 45 | 1 | 110→95 | 60 / 120 / 600 | 2 | 0.8 | 2.2 |
| 5 | `bulwark` | Bulwark | lmg | primary | auto | 75 | 150 | 640 | 1 | 32→26 | 30 / 70 / 350 | 1.5 | 0.9 | 1.3 |
| 6 | `p9` | P9 | pistol | secondary | semi | 15 | 60 | 420 | 1 | 34→20 | 12 / 35 / 150 | 1.5 | 0.9 | 0.5 |
| 7 | `judge` | Judge .44 | revolver | secondary | semi | 6 | 36 | 180 | 1 | 70→45 | 15 / 40 / 200 | 1.5 | 0.9 | 0.9 |
| 8 | `meridian` | Meridian .300 | dmr | primary | semi | 10 | 40 | 240 | 1 | 62→46 | 50 / 140 / 550 | 2 | 0.85 | 1.8 |
| 9 | `cinder` | Cinder-12 | shotgun | primary | semi | 6 | 36 | 180 | 8 | 16→4 | 8 / 24 / 65 | 1.5 | 0.9 | 0.45 |

**Handling** (seconds)

| id | adsTime | adsZoom | optic | scopeOverlay | adsMoveMult | mobility | sprintOut | draw | holster | cycleDelay + cycleTime |
|---|---|---|---|---|---|---|---|---|---|---|
| `kr7` | 0.24 | 1.25× | reddot | no | 0.8 | 1 | 0.2 | 0.36 | 0.18 | — |
| `warden` | 0.3 | 3× | scope3x | no | 0.7 | 0.96 | 0.24 | 0.4 | 0.2 | — |
| `vesper` | 0.17 | 1.15× | holo | no | 0.9 | 1.06 | 0.14 | 0.3 | 0.15 | — |
| `hammer` | 0.26 | 1.1× | bead | no | 0.8 | 0.98 | 0.22 | 0.36 | 0.18 | 0.12 + 0.62 |
| `longbow` | 0.4 | 8× (steps 4 / 6 / 8 / 10) | scope8x | yes | 0.45 | 0.92 | 0.3 | 0.46 | 0.23 | 0.22 + 1.1 |
| `bulwark` | 0.42 | 1.35× | holo | no | 0.55 | 0.86 | 0.34 | 0.54 | 0.26 | — |
| `p9` | 0.14 | 1.1× | irons | no | 0.95 | 1.08 | 0.1 | 0.22 | 0.13 | — |
| `judge` | 0.18 | 1.15× | irons | no | 0.9 | 1.06 | 0.12 | 0.25 | 0.14 | — |
| `meridian` | 0.32 | 4× | scope4x | no | 0.5 | 0.94 | 0.28 | 0.44 | 0.22 | — |
| `cinder` | 0.24 | 1.1× | bead | no | 0.8 | 0.98 | 0.22 | 0.38 | 0.19 | — |

**Reload** (seconds; "ammoAt" = the ammo-in point)

| id | reloadType | reloadTime | reloadAmmoAt | reloadEmptyTime | reloadEmptyAmmoAt | shell: start / per shell / ammoAt / end / endEmpty |
|---|---|---|---|---|---|---|
| `kr7` | mag | 2.1 | 1.45 | 2.6 | 1.5 | — |
| `warden` | mag | 2.4 | 1.65 | 2.9 | 1.7 | — |
| `vesper` | mag | 1.9 | 1.3 | 2.35 | 1.35 | — |
| `hammer` | shell | — | — | — | — | 0.45 / 0.55 / 0.35 / 0.4 / 0.85 |
| `longbow` | mag | 2.9 | 2 | 3.5 | 2.05 | — |
| `bulwark` | mag | 4.6 | 3.4 | 5.4 | 3.5 | — |
| `p9` | mag | 1.5 | 1 | 1.85 | 1.05 | — |
| `judge` | mag | 2.6 | 1.9 | 2.6 | 1.9 | — |
| `meridian` | mag | 2.6 | 1.8 | 3.2 | 1.9 | — |
| `cinder` | shell | — | — | — | — | 0.35 / 0.5 / 0.32 / 0.3 / 0.6 |

**Spread** (cone half-angles; `computeSpread` in 5.7)

| id | hip° | ads° | move° | adsMove° | air° | crouch× | pellet° | bloom/shot° | bloomMax° | decay°/s | adsBloom× |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `kr7` | 2.6 | 0.1 | 1.6 | 0.15 | 3 | 0.8 | 0 | 0.22 | 1.6 | 6 | 0.35 |
| `warden` | 3.2 | 0.04 | 2 | 0.25 | 4 | 0.8 | 0 | 0.6 | 1.8 | 5 | 0.3 |
| `vesper` | 2.2 | 0.22 | 1 | 0.12 | 2.5 | 0.8 | 0 | 0.2 | 1.8 | 7 | 0.5 |
| `hammer` | 1.2 | 0.6 | 0.8 | 0.2 | 2 | 0.8 | 3.4 | 0 | 0 | 6 | 1 |
| `longbow` | 5 | 0 | 3 | 0.6 | 6 | 0.8 | 0 | 0 | 0 | 6 | 1 |
| `bulwark` | 3.6 | 0.14 | 2.4 | 0.3 | 5 | 0.8 | 0 | 0.18 | 1.5 | 4 | 0.4 |
| `p9` | 1.8 | 0.25 | 0.8 | 0.12 | 2 | 0.8 | 0 | 0.45 | 1.6 | 6 | 0.45 |
| `judge` | 2.2 | 0.12 | 1 | 0.15 | 2.5 | 0.8 | 0 | 0.9 | 1.8 | 4 | 0.4 |
| `meridian` | 4.2 | 0.02 | 2.6 | 0.4 | 5 | 0.8 | 0 | 0.9 | 2.4 | 4 | 0.25 |
| `cinder` | 1 | 0.45 | 0.7 | 0.15 | 1.8 | 0.8 | 3 | 0 | 0 | 6 | 1 |

**Recoil** (client view kick; `recoilKick`)

| id | vertical° | horizontal° | climb | pattern | adsMult | crouchMult | recovery°/s | resetTime | punch° |
|---|---|---|---|---|---|---|---|---|---|
| `kr7` | 0.42 | 0.16 | 1.5 1.25 1.1 1 0.95 0.9 | 0.1 0.35 0.5 0.3 -0.1 -0.45 -0.6 -0.3 0.15 0.5 0.4 -0.2 | 0.75 | 0.85 | 9 | 0.28 | 0.35 |
| `warden` | 1.15 | 0.3 | 1 1.05 1.1 | 0.3 -0.4 0.5 -0.2 0.1 -0.5 | 0.8 | 0.85 | 10 | 0.45 | 0.7 |
| `vesper` | 0.36 | 0.22 | 1.4 1.2 1.05 1 0.95 | -0.2 0.3 0.55 0.2 -0.35 -0.6 -0.15 0.4 0.6 -0.1 -0.5 0.25 | 0.8 | 0.85 | 10 | 0.25 | 0.28 |
| `hammer` | 3.4 | 0.8 | 1 | 0.3 -0.3 0.5 -0.5 | 0.9 | 0.9 | 14 | 0.9 | 1.6 |
| `longbow` | 4.2 | 0.5 | 1 | 0.4 -0.4 | 0.85 | 0.85 | 12 | 1.4 | 2.2 |
| `bulwark` | 0.46 | 0.22 | 1.6 1.3 1.1 1 0.9 0.8 0.75 | 0.2 0.5 0.3 -0.2 -0.5 -0.4 0.1 0.45 0.2 -0.35 -0.55 0 0.4 -0.15 | 0.65 | 0.7 | 7 | 0.32 | 0.42 |
| `p9` | 0.95 | 0.25 | 1 1.05 1.1 | 0.2 -0.3 0.4 -0.2 | 0.85 | 0.9 | 12 | 0.35 | 0.6 |
| `judge` | 2.6 | 0.5 | 1 | 0.3 -0.4 0.2 -0.3 | 0.9 | 0.9 | 12 | 0.6 | 1.4 |
| `meridian` | 2.1 | 0.32 | 1 1.1 1.2 | 0.35 -0.45 0.55 -0.25 | 0.85 | 0.85 | 9 | 0.5 | 1.1 |
| `cinder` | 2.9 | 0.7 | 1 | 0.25 -0.25 0.4 -0.4 | 0.85 | 0.9 | 13 | 0.75 | 1.5 |

**Presentation**

| id | tracerEvery | shell | ejectOn | soundClass | loudness (m) | holdPose | reloadStyle | action | parts | length (m) | weight (kg) | caliber |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `kr7` | 3 | rifle | fire | ar | 70 | rifle | mag_rifle | bolt | `mag` `bolt` `trigger` | 0.86 | 3.4 | 5.56 mm |
| `warden` | 2 | rifle | fire | br | 80 | rifle | mag_rifle | bolt | `mag` `bolt` `trigger` | 1.02 | 4.3 | 7.62 mm |
| `vesper` | 3 | pistol | fire | smg | 55 | smg | mag_smg | bolt | `mag` `bolt` `trigger` | 0.62 | 2.7 | 9 mm |
| `hammer` | 0 | shotgun | cycle | shotgun | 75 | shotgun | shell | pump | `pump` `trigger` | 0.98 | 3.5 | 12 gauge |
| `longbow` | 1 | rifle | cycle | sniper | 110 | sniper | mag_bolt | bolt_manual | `mag` `bolt` `trigger` | 1.22 | 6.1 | .338 |
| `bulwark` | 1 | rifle | fire | lmg | 80 | lmg | belt_box | bolt | `mag` `bolt` `trigger` | 1.1 | 8.2 | 7.62 mm |
| `p9` | 3 | pistol | fire | pistol | 50 | pistol | mag_pistol | slide | `mag` `slide` `trigger` | 0.2 | 0.9 | 9 mm |
| `judge` | 2 | none | none | revolver | 65 | pistol | cylinder | cylinder | `cylinder` `hammer` `trigger` | 0.27 | 1.3 | .44 |
| `meridian` | 1 | rifle | fire | dmr | 95 | rifle | mag_rifle | bolt | `mag` `bolt` `trigger` | 1.1 | 5.2 | .300 Magnum |
| `cinder` | 0 | shotgun | fire | shotgun | 78 | shotgun | shell | bolt | `bolt` `trigger` | 0.98 | 3.7 | 12 gauge |

**UI** (stat bars 0–100)

| id | classLabel | fireModeLabel | damage | range | fireRate | mobility | control | desc |
|---|---|---|---|---|---|---|---|---|
| `kr7` | ASSAULT RIFLE | AUTO | 55 | 62 | 72 | 68 | 74 | Controllable all-rounder. Reliable at every range a fight usually happens. |
| `warden` | BATTLE RIFLE | SEMI | 78 | 80 | 42 | 58 | 56 | Heavy semi-automatic with a 3x optic. Two to three well placed rounds end a fight. |
| `vesper` | SUBMACHINE GUN | AUTO | 42 | 34 | 92 | 86 | 66 | Fast handling and a savage rate of fire. Owns rooms and stairwells, fades in the open. |
| `hammer` | SHOTGUN | PUMP | 92 | 18 | 20 | 64 | 40 | Pump-action 12 gauge. Eight pellets a shell: decisive inside eight metres. |
| `longbow` | SNIPER RIFLE | BOLT | 100 | 100 | 12 | 44 | 30 | Bolt-action precision rifle with an 8x scope. One round, chest or higher. |
| `bulwark` | LIGHT MACHINE GUN | AUTO | 62 | 70 | 64 | 30 | 60 | Seventy-five rounds of sustained fire. Slow to raise, slower to reload, hard to argue with. |
| `p9` | PISTOL | SEMI | 46 | 30 | 46 | 94 | 72 | Fifteen-round service pistol. Faster to draw than any reload. |
| `judge` | REVOLVER | SEMI | 80 | 40 | 26 | 90 | 38 | Six heavy rounds. Hits like a rifle, kicks like one too. |
| `meridian` | MARKSMAN RIFLE | SEMI | 92 | 92 | 28 | 50 | 42 | Semi-automatic marksman rifle with a 4x scope. One round to the head at any range. |
| `cinder` | SHOTGUN | SEMI | 90 | 20 | 26 | 64 | 44 | Semi-automatic 12 gauge. One shell a pull, eight pellets a blast, the next one right behind it. |

### 13.3 Equipment, melee, kill causes, loadout presets

**Equipment** (`EQUIPMENT_LIST`; lethal slot is always `frag`, tactical is `flash` or `smoke`). Descriptions: `frag` — Hold to cook, release to throw. 3.2 second fuse. · `flash` — Blinds and deafens anyone looking at it. Turn away to soften the hit. · `smoke` — A dense five metre cloud for fourteen seconds. Blocks sight lines, not bullets.

| field | `frag` (#0) | `flash` (#1) | `smoke` (#2) |
|---|---|---|---|
| `name` | Frag Grenade | Flashbang | Smoke Grenade |
| `slot` | lethal | tactical | tactical |
| `count` | 1 | 2 | 2 |
| `cookable` | true | false | false |
| `fuse` | 3.2 | 1.6 | 1.6 |
| `radius` | 6.5 | 16 | 5 |
| `innerRadius` | 1.5 | 0 | 0 |
| `maxDamage` | 160 | 0 | 0 |
| `minDamage` | 12 | 0 | 0 |
| `throwSpeed` | 18 | 19 | 17 |
| `throwLoft` | 0.14 | 0.14 | 0.14 |
| `inheritVelocity` | 0.6 | 0.6 | 0.6 |
| `gravity` | 16 | 16 | 16 |
| `restitution` | 0.38 | 0.42 | 0.3 |
| `rollFriction` | 2.5 | 2.5 | 3.5 |
| `duration` | 0 | 0 | 14 |
| `growTime` | 0 | 0 | 1.6 |
| `fadeTime` | 0 | 0 | 2.5 |
| `fullRadius` | 0 | 5 | 0 |
| `maxDuration` | 0 | 4.2 | 0 |
| `minDuration` | 0 | 0.6 | 0 |
| `behindMult` | 0 | 0.3 | 0 |
| `loudness` | 120 | 90 | 30 |

**Melee** (`MELEE`): Silent, instant, and only two metres long.

| id | name | reach | halfAngle | damage | cooldown | swingTime | strikeDelay | loudness |
|---|---|---|---|---|---|---|---|---|
| knife | Combat Knife | 2 | 28° | 150 | 0.9 | 0.55 | 0.14 | 6 |

The top-level numbers are the quick melee (V, `MELEE_KIND.QUICK`). As weapon 3 (`KNIFE_SLOT`) the
knife draws in `drawTime` 0.3 s, holsters in `holsterTime` 0.15 s, moves at `speedMult` 1.08, and
attacks with `meleeParams(kind)` (the stab tuned against the quick melee, ruling R9):

| kind | button | damage | reach | halfAngle | cooldown | swingTime | strikeDelay |
|---|---|---|---|---|---|---|---|
| `SLASH` (`MELEE.slash`) | fire (held: repeats, one per cooldown) | 55 (two hits kill) | 2 | 32° | 0.6 | 0.48 | 0.2 |
| `STAB` (`MELEE.stab`) | ADS (press only) | 150 | 2.4 | 20° | 0.95 | 0.68 | 0.24 |

The stab against V: as lethal, slower to land (0.24 s against 0.14) and narrower (20° against 28°),
but it reaches 2.4 m (V 2.0). Its `swingTime` leaves 0.44 s from contact back to the hold, the
0.43 s of its starting values (0.32 / 0.75): the wind-up is what got shorter.

`backstabCos` 0.5 and `backstabMinDist` 0.2: any knife hit (quick, slash or stab) that comes from
behind, i.e. the way from the attacker to the victim is within 60° of the victim's own facing and the
two are at least 0.2 m apart, deals `MELEE.damage` 150 and kills (`isBackstab`, `meleeDamage`;
resolved by the server and by offline mode, 6.4). `coneMax` 60°: every cone is widened toward the
body by `atan(r / d)`, `r` the torso's radius or, over the head, the head's (`meleeTarget`, 6.4), never past it.

**Kill causes** (`CAUSE_IDS`, wire index = row)

| # | cause id | display name (`causeName`) |
|---|---|---|
| 0 | `kr7` | KR-7 |
| 1 | `warden` | Warden-H |
| 2 | `vesper` | Vesper-9 |
| 3 | `hammer` | Hammer-12 |
| 4 | `longbow` | Longbow .338 |
| 5 | `bulwark` | Bulwark |
| 6 | `p9` | P9 |
| 7 | `judge` | Judge .44 |
| 8 | `meridian` | Meridian .300 |
| 9 | `cinder` | Cinder-12 |
| 10 | `knife` | Combat Knife |
| 11 | `frag` | Frag Grenade |
| 12 | `fall` | Fall |
| 13 | `world` | Out of Bounds |
| 14 | `prop` | Explosion |

**Loadout presets** (`LOADOUT_PRESETS`; default loadout = `assault`; the loadout slots start as `LOADOUT_SLOT_DEFAULTS` = assault, cqb, recon; `primaryRole(id)` is the name of the preset built on a Primary, the Arsenal Board's card subtitle). A loadout is valid when `primary` ∈ `PRIMARY_IDS` (kr7, warden, vesper, hammer, longbow, bulwark, meridian, cinder), `secondary` ∈ `SECONDARY_IDS` (p9, judge), `tactical` ∈ `TACTICAL_IDS` (flash, smoke).

| preset id | name | primary | secondary | tactical | desc |
|---|---|---|---|---|---|
| `assault` | Assault | `kr7` | `p9` | `flash` | Balanced rifleman for any lane. |
| `cqb` | CQB | `vesper` | `p9` | `flash` | Fast and loud, built for interiors. |
| `breacher` | Breacher | `hammer` | `judge` | `flash` | Opens rooms and closes arguments. |
| `marksman` | Marksman | `warden` | `p9` | `smoke` | Holds long sight lines from cover. |
| `recon` | Recon | `longbow` | `judge` | `smoke` | One round at a time, from far away. |
| `precision` | Precision | `meridian` | `p9` | `flash` | Semi-automatic reach: a head shot at any distance. |
| `sweeper` | Sweeper | `cinder` | `judge` | `flash` | Twelve gauge that keeps firing: one shell a pull, the next right behind it. |
| `support` | Support | `bulwark` | `p9` | `smoke` | Sustained fire to pin a lane down. |

### 13.4 Surfaces (`shared/materials.js`)

Wire index = row order. `penCost` is per metre of path (∞ = never penetrated). Tint palette
entries are sRGB; palette index 0 is the default. A map tint argument 0–15 picks a palette entry,
anything larger is an explicit colour (`resolveTint`).

Penetration rule: a bullet with remaining power `P` passes a solid when
`cost = solid.pen >= 0 ? solid.pen : surface.penCost × pathLength` is ≤ `P` (and the geometric
path is ≤ `MAX_PEN_PATH` = 0.3 m when the cost is geometric); afterwards its damage is multiplied
by `0.4 + 0.6 × powerLeft / penPower`. Examples: 0.10 m planks cost 0.30 (every weapon passes);
0.05 m corrugated sheet 0.30; 0.20 m plaster 0.50 (not shotgun pellets); 0.25 m planks 0.75 (not
SMG / pistol / shotgun); concrete, brick, sandstone, sandbags never.

| # | id | name | footstep | impact | penCost /m | bounce | tint palette (index 0 first) |
|---|---|---|---|---|---|---|---|
| 0 | `concrete` | Concrete | concrete | stone | ∞ | 0.42 | `#a9a7a0` `#8f8e88` `#b8b2a4` `#7c7e80` |
| 1 | `concrete_dark` | Dark Concrete | concrete | stone | ∞ | 0.42 | `#5e5f60` `#4b4c4e` `#6a6660` |
| 2 | `asphalt` | Asphalt | concrete | stone | ∞ | 0.38 | `#3b3c3e` `#2e2f31` `#4a4946` |
| 3 | `dirt` | Packed Dirt | dirt | dirt | ∞ | 0.2 | `#6b5a45` `#5a4a38` `#7a6a52` |
| 4 | `sand` | Sand | sand | sand | ∞ | 0.1 | `#c9b48a` `#d6c39c` `#b59e74` |
| 5 | `gravel` | Gravel | gravel | dirt | ∞ | 0.22 | `#8a857c` `#756f66` `#9b968c` |
| 6 | `brick` | Brick | concrete | stone | ∞ | 0.4 | `#8e4f3c` `#7a4636` `#a26450` `#6e5a50` |
| 7 | `plaster` | Plaster | concrete | plaster | 2.5 | 0.36 | `#d8cdb8` `#c9b79a` `#e4ded0` `#b9a58a` `#a8b0a8` `#c4a088` |
| 8 | `sandstone` | Sandstone | concrete | stone | ∞ | 0.4 | `#c8ae84` `#b89a70` `#d4be98` |
| 9 | `metal_plate` | Steel Plate | metal | metal | 40 | 0.45 | `#6e7276` `#54585c` `#868a8e` |
| 10 | `metal_corrugated` | Corrugated Steel | metal | metal | 6 | 0.45 | `#7c8288` `#8b3a2e` `#2f5d7c` `#3f6b4a` `#b8b4a8` `#c29a2e` `#b5622a` |
| 11 | `metal_rust` | Rusted Steel | metal | metal | 8 | 0.42 | `#7a4a30` `#8c5a3a` `#5e3b28` |
| 12 | `wood_planks` | Wood Planks | wood | wood | 3 | 0.34 | `#8a6b48` `#6f5438` `#a58560` `#5a4632` |
| 13 | `wood_crate` | Crate Wood | wood | wood | 3 | 0.34 | `#a68555` `#8c6e44` `#b89a6a` |
| 14 | `tile` | Ceramic Tile | tile | stone | ∞ | 0.44 | `#b8b4aa` `#9aa3a6` `#c8bfa8` `#7e8a8c` |
| 15 | `glass` | Glass | tile | glass | 0.5 | 0.4 | `#9fb6bc` |
| 16 | `rubber` | Rubber | soft | rubber | 4 | 0.55 | `#242424` `#303030` |
| 17 | `fabric` | Fabric | soft | soft | 0.3 | 0.08 | `#6b6f4e` `#a58e63` `#7a2e2a` `#3e5870` `#d8d0bc` |
| 18 | `sandbag` | Sandbag | soft | soft | ∞ | 0.06 | `#9c8a66` `#86785a` `#77805a` |
| 19 | `painted_metal` | Painted Steel | metal | metal | 8 | 0.44 | `#4f6a4a` `#2e4a66` `#b8b8b0` `#8a2f28` `#c29a2e` `#3a3c3e` `#b5622a` |
| 20 | `city_brick` | Brick Facade | concrete | stone | ∞ | 0.4 | `#af7858` `#9a6a50` `#8c8079` |
| 21 | `city_asphalt` | Road Asphalt | concrete | stone | ∞ | 0.38 | `#5c5b56` |
| 22 | `city_pavement` | Paving Slabs | concrete | stone | ∞ | 0.42 | `#807467` |
| 23 | `city_concrete` | Cast Concrete | concrete | stone | ∞ | 0.42 | `#8d856f` |
| 24 | `granite` | Granite Face | concrete | stone | ∞ | 0.4 | `#8e8d8a` `#9a9995` `#84837f` |
| 25 | `granite_block` | Sawn Granite | concrete | stone | ∞ | 0.42 | `#a4a0a0` `#aeaaa8` `#9a9796` |
| 26 | `quarry_ground` | Quarry Floor | gravel | dirt | ∞ | 0.22 | `#948b80` `#7c7770` `#8a8984` |
| 27 | `steel_plate` | Rolled Steel | metal | metal | 40 | 0.45 | `#54493e` `#6a6e72` `#c29a2e` |
| 28 | `steel_corrugated` | Corrugated Sheet | metal | metal | 6 | 0.45 | `#585851` `#6b6e70` `#4d5a50` |
| 29 | `quarry_gravel` | Quarry Gravel | gravel | dirt | ∞ | 0.22 | `#65655d` `#707068` `#5c5b55` |

Rows 20 to 29 are photo surfaces (9.5): palette 0 is the photo's own mean colour (20 to 23 Cordon's, 24 to 29 Bluestone's).

Footstep classes: `concrete`, `dirt`, `sand`, `gravel`, `metal`, `wood`, `tile`, `soft`. Impact classes: `stone`, `plaster`, `dirt`, `sand`, `metal`, `wood`, `glass`, `rubber`, `soft`, `flesh` (`flesh` is used for player hits only).

Footstep classes: `concrete`, `dirt`, `sand`, `gravel`, `metal`, `wood`, `tile`, `soft`. Impact classes: `stone`, `plaster`, `dirt`, `sand`, `metal`, `wood`, `glass`, `rubber`, `soft`, `flesh` (`flesh` is used for player hits only).

Footstep classes: `concrete`, `dirt`, `sand`, `gravel`, `metal`, `wood`, `tile`, `soft`. Impact classes: `stone`, `plaster`, `dirt`, `sand`, `metal`, `wood`, `glass`, `rubber`, `soft`, `flesh` (`flesh` is used for player hits only).

### 13.5 Props (`shared/props.js`)

Local space: origin = centre of the footprint at ground level; elongated props run along X;
vehicles run along Z, front toward -Z. `size` is the visual bounding size `x × y × z`. Collision
boxes are `[minX, minY, minZ] → [maxX, maxY, maxZ]` in local metres. Flags: **collide** (blocks
players), **bulletPass** (bullets and sight pass), **pen** = fixed penetration cost of a box
(∞ = impenetrable; a weapon passes when its `penPower` ≥ pen). Props with `collide: no` have no
solids at all and may use any yaw; all others rotate in 90° steps. A **clip** box (`PropBox.clip`)
is a player clip: only the movement of players and bots collides with it (`SOLID.CLIP`, which
`RAY.OBJECT` skips, plus BULLET_PASS, no decals, pen ∞), and it may rise above the model. The
`forklift` has one up to 6.3 m (above a jump from the 5.18 m container stacks) so that neither its body nor its mast is a stepping stone from
mantled cover to the racks and container tops (5.2 rule 12); railings, fences, racks, cargo truck
roofs and the dead tree's trunk have one so that no rail, fence top, rack or truck roof is walked
along. Each is tall enough that no jump or drop from ground players walk to lands on it, and
gap jumps from that ground open no high ground beyond a per-map allowance (tests/shared-reach:
Drydock the container tops at deck height, Sandhaven its first-floor terraces with their parapets
and the ruin's broken wall tops up to 4.4 m, Railyard nothing, the test range nothing), and no route ends on a roof
above first-floor level (3.3 m; Sandhaven's market hall roofs carry clip lids).

**The boxes are what is drawn** (2026-12-07, the owner: "there are bugs where invisible edges of objects block the bullet, physics makes no sense there, the bullet should pass through the edges no?"). A prop's collision may not stand in the open air the player can see through: the space under a table, a bench or a car is air, and so is the load bed of a pickup (its lid used to be a solid box the player never saw). The five props that are drawn as open things say so with several boxes: the `sedan` (snout, body deck, cabin glass), the `pickup` (nose, bonnet, cab, glass, the underbody panel, the bed's floor and walls, the bulkhead, the tailgate, the wheel housings), the `bench` (seat and two end frames), the `table` (top and four legs) and the `desk` (top, panel leg, modesty panel, pedestal). What a prop draws but does not collide says so in the visual (`kit.nonSolid`, `{ solid: false }`): the wheels and their liners (rubber and alloy do not stop a round), the cargo in a bed, the bumpers, the exhaust, the mirrors, the mud flaps and the small trim on a desk. `tests/props-collision` traces real bullets through each of them: a round passes the open air and stops at the material. **A vehicle's front is ONE flat deck at its cowl line** (the sedan's 0.905, the pickup's 1.012): the drawn nose slopes down to its tip, and a stepped deck would be a ledge no player can climb (the mantle needs the whole ledge clear above it, 5.2 rule 12; `tests/sim-movement` walks every move the reach grid claims), so the deck stands a little above the drawn tip of the nose (the sedan by 20 cm, the pickup by 7 cm) and a round may stop there, as it did before the pass. **No box is thinner than 5 cm** (a drawn board is 2 to 4 cm): the extra thickness is under the drawn part or inside the prop, where no one sees it. The props that still carry a solid block over an open structure (a pallet's slats, a rack's beams, a barrier's flare, a pole) are named by the fit report's `air` measure and are a backlog, not a rule broken.

**A box holds what is drawn** (2026-12-07): the other half of the same rule - a box may not stand where
nothing is drawn. The hold measure (`client/src/world/propHold.js`, printed by
`tools/prop-hold-check.mjs`, gated by `tests/prop-hold`) builds every prop at three seeds and measures
each of its boxes against the triangles drawn inside it: a box may reach at most 8 cm past the geometry it
holds, and a box that stands on the ground is not asked about its underside (the ground under it is not the
prop's fault). A clip box (an invisible movement volume by design) and a glass box hold nothing and are not
measured. A swaying part counts as solid: a tree's branches are drawn moving and stop a round. Two props
reached past what they hold and are fixed: the `street_light`'s column is drawn 6.26 m tall and its box
reached 6.5 m (24 cm of invisible collider above the lantern), and the `kit_compressor`'s box stood 45 cm
behind the machine. Every other prop holds. A box also lies inside its prop's size and is no bigger than it, but it need not be centred on the origin: an imported kit part keeps the asset's own pivot (the compressor's tank is 20 cm behind its origin), and the collider has to hold the machine where it is drawn.

**Destructible props** (`PropDef.hp`, `PropDef.blast`): a prop with hit points can be
shot until it goes up (6.4b). `hp` is what it takes: the sedan, the pickup and the generator 60 to
70, the cargo truck 110, the forklift 60, an oil drum 45, a burning drum 40, an ammo crate 40.
`blast` scales the blast of the prop that goes up: a car 1, the cargo truck 1.3, an oil drum 0.55.
Every other prop has no hit points and cannot be destroyed.

**decals** (`PropDef.decals` / `PropBox.decals`): the visible faces coincide with the collision
box within 2 cm, so bullet-hole decals may be placed on it. True for: `container_20`,
`container_40`, `container_20_open`, `crate_wood_s`, `crate_wood_m`, `crate_wood_l`, `ammo_crate`,
`hesco`, `hesco_row`, `concrete_block`, `fence_metal`, `generator`, `ac_unit`, `dumpster`,
`locker_row`, and the cargo-body box (second box) of `cargo_truck`. Every other prop box becomes
a solid with `SOLID.NO_DECAL` (impact debris only): round, sloped, open or lumpy shapes.

**sight** (`PropDef.sight`): local boxes over drawn parts nothing collides with that a player
cannot see through. Each placed prop's become `MapDef.sightBlockers` (5.6), which stop bot vision,
spawn exposure and the crosshair target, never a bullet (5.1). Each box is the dense core of what
is drawn there in every shape the visual builds (`tests/environment-sight`: rays through it meet
the model; it never sticks out of it); the sparse edges of foliage are seen through. A prop that
turns freely (`anyYaw`) keeps its sight boxes unturned, so it has only centred square ones; the
sign board therefore turns in quarter steps.

| id | sight boxes (local) |
|---|---|
| `sign_board` | the panel [-0.9, 1.5, -0.058] → [0.9, 2.4, -0.032] |
| `market_stall` | the canopy [-1.2, 2.13, -0.82] → [1.2, 2.41, 0.82]; the valances [-1.2, 1.98, ∓0.83] → [1.2, 2.15, ∓0.79] |
| `awning` | the cloth in four steps out from the wall, x ±1.48: z [-0.364, 0] y [-0.225, -0.005]; z [-0.697, -0.364] y [-0.355, -0.135]; z [-1.031, -0.697] y [-0.485, -0.265]; z [-1.365, -1.031] y [-0.615, -0.395]; the valance z [-1.395, -1.36] y [-0.64, -0.53] |
| `clothesline` | the wash [-2.3, -0.38, -0.04] → [2.3, -0.1, 0.04] |
| `bush` | the dense heart [-0.38, 0.05, -0.38] → [0.38, 0.78, 0.38] (a crouched head, 0.88 m and up, shows over a bush on the ground) |
| `palm_tree` | the crown's heart [-0.4, 5.5, -0.4] → [0.4, 6.5, 0.4] |

Every other prop that draws more than its bullet-stopping boxes is seen through, and
`tests/environment-sight` names it with the reason: `fence_chainlink`, `railing`, `antenna`
(open mesh, rails, lattice), `dead_tree` (bare branches), `forklift` (open guard and mast),
`gantry_crane` (open legs; girders 11 m up), `street_light`, `power_pole`, `flag_pole` (small
parts 6 m up), `pipe_run` (on a wall face), `traffic_cone` (below the knee), `sedan`, `pickup`,
`table`, `desk` (small trim and odds and ends).

114 props.

**container**

| id | size x × y × z | collide | bulletPass | penetrable | collision boxes (local) + surface + pen | extras | visual description |
|---|---|---|---|---|---|---|---|
| `container_20` | 6.06 × 2.59 × 2.44 | yes | no | no | [-3.03, 0, -1.22] → [3.03, 2.59, 1.22] metal_corrugated | variants: red, blue, green, grey, white, yellow, orange | 20 ft ISO shipping container: corrugated steel sides, double doors with lock rods on the +X end, corner castings, faded paint, stencilled ID codes, rust at the seams. |
| `container_40` | 12.19 × 2.59 × 2.44 | yes | no | no | [-6.095, 0, -1.22] → [6.095, 2.59, 1.22] metal_corrugated | variants: red, blue, green, grey, white, yellow, orange | 40 ft ISO shipping container, same detailing as the 20 ft unit, doors on the +X end. |
| `container_20_open` | 6.06 × 2.59 × 2.44 | yes | no | no | [-3.03, 0, -1.22] → [3.03, 0.16, 1.22] wood_planks<br>[-3.03, 0.16, -1.22] → [3.03, 2.51, -1.14] metal_corrugated<br>[-3.03, 0.16, 1.14] → [3.03, 2.51, 1.22] metal_corrugated<br>[-3.03, 0.16, -1.14] → [-2.95, 2.51, 1.14] metal_corrugated<br>[-3.03, 2.51, -1.22] → [3.03, 2.59, 1.22] metal_corrugated | variants: red, blue, green, grey, white, yellow, orange | Enterable 20 ft container: plywood floor, both doors swung fully open and pinned flat against the sides at the +X end, dark ribbed interior. |

**crate**

| id | size x × y × z | collide | bulletPass | penetrable | collision boxes (local) + surface + pen | extras | visual description |
|---|---|---|---|---|---|---|---|
| `crate_wood_s` | 0.8 × 0.8 × 0.8 | yes | no | yes | [-0.4, 0, -0.4] → [0.4, 0.8, 0.4] wood_crate pen 0.3 | — | Nailed pine crate with corner battens and a stencilled lot number. |
| `crate_wood_m` | 1.1 × 1 × 1.1 | yes | no | yes | [-0.55, 0, -0.55] → [0.55, 1, 0.55] wood_crate pen 0.3 | — | Waist-high slatted shipping crate with diagonal bracing; exactly jumpable (1.0 m). |
| `crate_wood_l` | 1.5 × 1.5 × 1.5 | yes | no | yes | [-0.75, 0, -0.75] → [0.75, 1.5, 0.75] wood_crate pen 0.35 | — | Chest-high plywood export crate on skids with steel banding and handling marks. |
| `ammo_crate` | 0.9 × 0.4 × 0.45 | yes | no | no | [-0.45, 0, -0.225] → [0.45, 0.4, 0.225] painted_metal | variants: olive, tan | Low steel ammunition can with latches, rope handles and yellow stencil text. |
| `cardboard_boxes` | 0.9 × 0.7 × 0.9 | yes | no | yes | [-0.45, 0, -0.45] → [0.45, 0.7, 0.45] fabric pen 0.1 | — | Untidy stack of taped cardboard cartons, some crushed at the corners. |
| `pallet` | 1.2 × 0.15 × 1 | yes | no | yes | [-0.6, 0, -0.5] → [0.6, 0.15, 0.5] wood_planks pen 0.15 | — | Single weathered wooden pallet lying flat. |
| `pallet_stack` | 1.2 × 1.05 × 1 | yes | no | yes | [-0.6, 0, -0.5] → [0.6, 1.05, 0.5] wood_planks pen 0.5 | — | Seven pallets stacked slightly askew. |
| `barrel` | 0.6 × 0.9 × 0.6 | yes | no | yes | [-0.3, 0, -0.3] → [0.3, 0.9, 0.3] painted_metal pen 0.7 | variants: blue, red, rust, olive | 200 litre steel drum with rolling hoops, bung caps and dented, chipped paint. |
| `tyre_stack` | 0.8 × 0.9 × 0.8 | yes | no | yes | [-0.4, 0, -0.4] → [0.4, 0.9, 0.4] rubber pen 0.8 | — | Four worn truck tyres stacked, tread visible. |
| `cable_spool` | 1 × 1.5 × 1.5 | yes | no | yes | [-0.5, 0, -0.75] → [0.5, 1.5, 0.75] wood_planks pen 0.5 | — | Large wooden cable reel standing on its rims (axle along X), half wound with black cable. |
| `sack_pile` | 1.4 × 0.7 × 1 | yes | no | no | [-0.7, 0, -0.5] → [0.7, 0.7, 0.5] sandbag | — | Heaped burlap grain sacks, three layers, sagging. |

**barrier**

| id | size x × y × z | collide | bulletPass | penetrable | collision boxes (local) + surface + pen | extras | visual description |
|---|---|---|---|---|---|---|---|
| `jersey_barrier` | 3 × 0.82 × 0.6 | yes | no | no | [-1.5, 0, -0.3] → [1.5, 0.82, 0.3] concrete | — | Precast concrete road barrier with the classic flared base, lifting slots, chipped edges. |
| `sandbag_wall` | 2.4 × 1 × 0.6 | yes | no | no | [-1.2, 0, -0.3] → [1.2, 1, 0.3] sandbag | — | Five courses of staggered sandbags, crouch-height cover. |
| `hesco` | 1.1 × 1.4 × 1.1 | yes | no | no | [-0.55, 0, -0.55] → [0.55, 1.4, 0.55] sandbag | — | Wire-mesh gabion lined with tan fabric and filled with earth. |
| `hesco_row` | 3.3 × 1.4 × 1.1 | yes | no | no | [-1.65, 0, -0.55] → [1.65, 1.4, 0.55] sandbag | — | Three joined HESCO cells. |
| `concrete_block` | 1.6 × 0.8 × 0.8 | yes | no | no | [-0.8, 0, -0.4] → [0.8, 0.8, 0.4] concrete | — | Interlocking cast concrete block with lifting lugs on top. |
| `bollard` | 0.25 × 0.9 × 0.25 | yes | no | no | [-0.125, 0, -0.125] → [0.125, 0.9, 0.125] concrete | — | Short concrete-filled steel bollard with a reflective band. |
| `fence_chainlink` | 3 × 2.2 × 0.08 | yes | yes | no | [-1.5, 0, -0.04] → [1.5, 2.2, 0.04] metal_plate<br>[-1.5, 2.2, -0.04] → [1.5, 4, 0.04] clip | — | Galvanised chain-link span between two posts with a top rail. Blocks players, not bullets or sight. |
| `fence_metal` | 2.5 × 2 × 0.06 | yes | no | yes | [-1.25, 0, -0.03] → [1.25, 2, 0.03] metal_corrugated pen 0.3<br>[-1.25, 2, -0.03] → [1.25, 4, 0.03] clip | — | Corrugated sheet-metal hoarding panel on a steel frame. Blocks sight; rifle rounds punch through. |
| `railing` | 2 × 1.05 × 0.06 | yes | yes | no | [-1, 0, -0.03] → [1, 1.05, 0.03] metal_plate<br>[-1, 1.05, -0.03] → [1, 2.25, 0.03] clip | — | Tubular steel handrail with mid rail and kick plate, painted safety yellow. |

**vehicle**

| id | size x × y × z | collide | bulletPass | penetrable | collision boxes (local) + surface + pen | extras | visual description |
|---|---|---|---|---|---|---|---|
| `sedan` | 1.8 × 1.45 × 4.5 | yes | no | yes | [-0.87, 0.19, -2.23] → [0.87, 0.905, -1.74] painted_metal (the snout)<br>[-0.87, 0.19, -1.74] → [0.87, 0.905, 2.23] painted_metal (the body deck)<br>[-0.8, 0.905, -0.62] → [0.8, 1.44, 1.28] glass pen 0.35 | variants: white, grey, blue, red | Dusty four-door saloon, front toward -Z, flat tyres, one cracked window. Bonnet and boot are jumpable; the cabin glass is penetrable. The air under the car is open. |
| `pickup` | 1.9 × 1.8 × 5.3 | yes | no | yes | [-0.92, 0.39, -2.65] → [0.92, 1.012, -2.3] painted_metal (the nose)<br>[-0.92, 0.40, -2.3] → [0.92, 1.012, -1.26] painted_metal (the bonnet)<br>[-0.92, 0.38, -1.26] → [0.92, 1.012, 0.53] painted_metal (the cab)<br>[-0.86, 1.012, -1.15] → [0.86, 1.78, 0.5] glass pen 0.35<br>[-0.845, 0.39, -2.45] → [0.845, 0.44, 2.45] painted_metal pen 0.3 (the underbody panel)<br>[-0.845, 0.59, 0.53] → [0.845, 0.64, 2.585] painted_metal pen 0.3 (the bed's floor)<br>[-0.92, 0.40, 0.53] → [-0.85, 1.02, 2.585] painted_metal pen 0.3 (the bed's left wall)<br>[0.85, 0.40, 0.53] → [0.92, 1.02, 2.585] painted_metal pen 0.3 (the bed's right wall)<br>[-0.845, 0.66, 0.5] → [0.845, 1.02, 0.55] painted_metal pen 0.3 (the bulkhead)<br>[-0.89, 0.48, 2.56] → [0.89, 1.02, 2.61] painted_metal pen 0.3 (the tailgate)<br>[-0.845, 0.64, 1.08] → [-0.625, 0.86, 1.92] painted_metal pen 0.3 (the left wheel housing)<br>[0.625, 0.64, 1.08] → [0.845, 0.86, 1.92] painted_metal pen 0.3 (the right wheel housing) | variants: white, tan, green | Single-cab utility pickup, front toward -Z, open load bed with a tarp roll and jerry cans. The air under the truck is open; the bed has no lid. |
| `cargo_truck` | 2.5 × 3.2 × 7.6 | yes | no | no | [-1.2, 0, -3.8] → [1.2, 2.7, -1.9] painted_metal<br>[-1.25, 0, -1.9] → [1.25, 3.2, 3.8] painted_metal<br>[-1.2, 2.7, -3.8] → [1.2, 3.9, -1.9] clip<br>[-1.25, 3.2, -1.9] → [1.25, 4.4, 3.8] clip | variants: olive, white, blue | Two-axle box truck, cab toward -Z, ribbed cargo body with roll-up rear door, side skirts down to the wheels. |
| `forklift` | 1.2 × 2.15 × 2.6 | yes | no | no | [-0.6, 0, -0.5] → [0.6, 1.25, 1.3] painted_metal<br>[-0.5, 0, -0.8] → [0.5, 2.15, -0.5] painted_metal<br>[-0.6, 1.25, -0.8] → [0.6, 6.3, 1.3] clip | variants: yellow, orange | Counterbalance forklift, mast and lowered forks toward -Z, overhead guard, worn hazard paint. |

**industrial**

| id | size x × y × z | collide | bulletPass | penetrable | collision boxes (local) + surface + pen | extras | visual description |
|---|---|---|---|---|---|---|---|
| `generator` | 1.8 × 1.2 × 0.9 | yes | no | no | [-0.9, 0, -0.45] → [0.9, 1.2, 0.45] painted_metal | emitter: generator | Skid-mounted diesel generator in a louvred enclosure with exhaust stack and control panel. |
| `ac_unit` | 1 × 0.85 × 0.5 | yes | no | yes | [-0.5, 0, -0.25] → [0.5, 0.85, 0.25] painted_metal pen 0.6 | emitter: ac | Condenser unit with a round fan grille on the -Z face and conduit stub. |
| `dumpster` | 1.9 × 1.3 × 1.1 | yes | no | no | [-0.95, 0, -0.55] → [0.95, 1.3, 0.55] painted_metal | variants: green, blue | Steel waste skip with sloped twin lids, fork pockets, streaked grime. |
| `water_tank` | 1.7 × 2.3 × 1.7 | yes | no | no | [-0.85, 0, -0.85] → [0.85, 2.3, 0.85] painted_metal | — | Vertical cylindrical water tank on a short steel stand with a fill hatch and outlet pipe. |
| `shelf_rack` | 2.7 × 3 × 1 | yes | no | yes | [-1.35, 0, -0.5] → [1.35, 3, 0.5] metal_plate pen 0.6<br>[-1.35, 3, -0.5] → [1.35, 5.5, 0.5] clip | — | Warehouse pallet racking bay: blue uprights, orange beams, three levels loaded with cartons and shrink-wrapped pallets. |
| `pipe_run` | 4 × 0.45 × 0.35 | no | yes | no | — | — | Three parallel service pipes on wall brackets with a valve wheel and flanged joints. Decorative; origin at the wall face, pipes hang toward -Z. |
| `gantry_crane` | 16 × 14 × 9 | yes | no | no | [-8, 0, -4.5] → [-7, 11, -3.5] painted_metal<br>[7, 0, -4.5] → [8, 11, -3.5] painted_metal<br>[-8, 0, 3.5] → [-7, 11, 4.5] painted_metal<br>[7, 0, 3.5] → [8, 11, 4.5] painted_metal | — | Rail-mounted container gantry: four lattice legs on bogies, twin box girders 11-13 m up spanning X, trolley with spreader and hanging cables. Only the legs collide. |
| `mooring_bollard` | 0.5 × 0.55 × 0.5 | yes | no | no | [-0.25, 0, -0.25] → [0.25, 0.55, 0.25] metal_rust | — | Cast-iron quay bollard with a mushroom head and a turn of frayed rope. |

**street**

| id | size x × y × z | collide | bulletPass | penetrable | collision boxes (local) + surface + pen | extras | visual description |
|---|---|---|---|---|---|---|---|
| `street_light` | 0.24 × 6.26 × 0.24 | yes | no | no | [-0.12, 0, -0.12] → [0.12, 6.26, 0.12] metal_plate | — | Tapered steel lamp post with a 1.6 m arm and lantern head reaching toward -Z. |
| `power_pole` | 0.3 × 8.5 × 0.3 | yes | no | no | [-0.15, 0, -0.15] → [0.15, 8.5, 0.15] wood_planks | — | Timber utility pole with a crossarm along X, ceramic insulators and a pole-mounted transformer. |
| `traffic_cone` | 0.36 × 0.7 × 0.36 | no | yes | no | — | any yaw | Orange cone with a grubby white reflective collar. Decorative. |
| `sign_board` | 1.8 × 2.4 × 0.12 | no | yes | no | — | sight: the panel | Freestanding sign: two steel posts carrying a 1.8 x 0.9 m panel (1.5-2.4 m up) facing -Z, lettered with the instance `text` in a fictional utility typeface. |
| `flag_pole` | 0.16 × 7 × 0.16 | yes | no | no | [-0.08, 0, -0.08] → [0.08, 7, 0.08] metal_plate | sway | Slim steel pole with a plain weathered pennant that sways in the wind (no real-world emblem). |
| `bench` | 1.6 × 0.45 × 0.5 | yes | no | yes | [-0.798, 0.398, -0.246] → [0.798, 0.448, 0.246] wood_planks pen 0.2 (the seat)<br>[-0.623, 0, -0.24] → [-0.573, 0.407, 0.24] wood_planks pen 0.2 (the left end frame)<br>[0.573, 0, -0.24] → [0.623, 0.407, 0.24] wood_planks pen 0.2 (the right end frame) | — | Backless slatted timber bench on cast legs. The space under the seat is open. |

**furniture**

| id | size x × y × z | collide | bulletPass | penetrable | collision boxes (local) + surface + pen | extras | visual description |
|---|---|---|---|---|---|---|---|
| `market_stall` | 2.4 × 2.4 × 1.6 | yes | no | yes | [-1.2, 0, -0.8] → [1.2, 0.9, -0.2] wood_planks pen 0.3 | variants: red, blue, canvas, olive; sway; sight: the canopy | Timber stall: plank counter along the -Z edge stacked with crates and baskets, four posts, striped fabric canopy at 2.1-2.4 m that sways. Only the counter collides. |
| `table` | 1.6 × 0.78 × 0.8 | yes | no | yes | [-0.798, 0.726, -0.39] → [0.798, 0.776, 0.39] wood_planks pen 0.2 (the top)<br>the four legs: [-0.7575, 0, -0.37] → [-0.6725, 0.732, -0.285], [-0.7575, 0, 0.285] → [-0.6725, 0.732, 0.37], [0.6725, 0, -0.37] → [0.7575, 0.732, -0.285], [0.6725, 0, 0.285] → [0.7575, 0.732, 0.37] wood_planks pen 0.2 | — | Plain heavy work table with scattered papers and a mug. The space under the top is open. |
| `desk` | 1.5 × 0.76 × 0.75 | yes | no | yes | [-0.748, 0.704, -0.373] → [0.748, 0.754, 0.373] wood_planks pen 0.25 (the top)<br>[-0.735, 0, -0.33] → [-0.685, 0.722, 0.33] wood_planks pen 0.25 (the panel leg)<br>[-0.71, 0.278, -0.309] → [0.28, 0.722, -0.259] wood_planks pen 0.25 (the modesty panel)<br>[0.28, 0, -0.31] → [0.72, 0.722, 0.375] wood_planks pen 0.25 (the pedestal) | — | Laminate office desk with a modesty panel, drawer pedestal, dead monitor and keyboard. The knee hole under the top is open. |
| `locker_row` | 1.8 × 1.9 × 0.5 | yes | no | yes | [-0.9, 0, -0.25] → [0.9, 1.9, 0.25] painted_metal pen 0.5 | — | Six narrow steel lockers, doors facing -Z, one ajar, vents and number plates. |
| `awning` | 3 × 0.7 × 1.4 | no | yes | no | — | variants: red, blue, canvas, olive; sway; sight: the cloth | Wall-mounted fabric awning on two iron stays. Origin at the centre of the wall attachment line; cloth slopes down 0.7 m while reaching 1.4 m toward -Z. Decorative. |
| `tarp` | 2 × 1.1 × 1.4 | yes | no | no | [-1, 0, -0.7] → [1, 1.1, 0.7] fabric | variants: olive, blue, tan | Cargo pile lashed under a heavy tarpaulin with rope and eyelets, folds hinting at boxes beneath. |
| `clothesline` | 5 × 0.9 × 0.1 | no | yes | no | — | sway; sight: the wash | Sagging line along X with faded cloths and sheets that sway. Origin at the centre of the line; cloth hangs below it. Decorative. |
| `fountain` | 3.6 × 1.5 × 3.6 | yes | no | no | [-1.8, 0, -1.8] → [1.8, 0.55, 1.8] sandstone<br>[-0.45, 0.55, -0.45] → [0.45, 1.5, 0.45] sandstone | — | Octagonal sandstone basin, dry and drifted with sand, with a carved central pillar and bowl. |
| `antenna` | 0.3 × 5 × 0.3 | no | yes | no | — | any yaw; sway | Guyed rooftop lattice mast with a whip aerial and a small dish. Decorative. |

**nature**

| id | size x × y × z | collide | bulletPass | penetrable | collision boxes (local) + surface + pen | extras | visual description |
|---|---|---|---|---|---|---|---|
| `bush` | 1.4 × 1.1 × 1.4 | no | yes | no | — | any yaw; sway; sight: the dense heart | Dry scrub bush: dense crossed leaf cards in dusty greens. Conceals but stops nothing. |
| `palm_tree` | 0.44 × 6 × 0.44 | yes | no | no | [-0.22, 0, -0.22] → [0.22, 6, 0.22] wood_planks | sway; sight: the crown's heart | Date palm: ringed, slightly curved trunk 6 m tall topped by a 2.5 m radius crown of drooping fronds that sway. Only the trunk collides. |
| `dead_tree` | 0.5 × 3 × 0.5 | yes | no | no | [-0.25, 0, -0.25] → [0.25, 3, 0.25] wood_planks<br>[-0.25, 3, -0.25] → [0.25, 5, 0.25] clip | — | Leafless grey tree, forked bare branches reaching to about 5 m. Only the lower trunk collides. |
| `rubble_pile` | 2.4 × 0.7 × 2 | yes | no | no | [-1.2, 0, -1] → [1.2, 0.35, 1] concrete<br>[-0.7, 0.35, -0.6] → [0.7, 0.7, 0.6] concrete | — | Mound of broken masonry, bent rebar and dust. Two walkable tiers (0.35 m steps). |
| `burning_barrel` | 0.6 × 0.9 × 0.6 | yes | no | yes | [-0.3, 0, -0.3] → [0.3, 0.9, 0.3] metal_rust pen 0.7 | emitter: fire; light: `#ff9a4a` ×14, 9 m | Scorched, perforated oil drum with a low flame, embers and heat shimmer above the rim. |

**kit** (real CC0 Poly Haven models of a map's kit pack, 9.7; no builder file, no decals; wall fixtures reach toward -Z from the wall at their origin)

| id | size x × y × z | collide | bulletPass | penetrable | collision boxes (local) + surface + pen | kit | visual description |
|---|---|---|---|---|---|---|---|
| `kit_barrier` | 1.56 × 0.84 × 0.65 | yes | no | no | [-0.778, 0, -0.324] → [0.778, 0.3, 0.324] concrete<br>[-0.776, 0.3, -0.18] → [0.776, 0.55, 0.185] concrete<br>[-0.775, 0.55, -0.13] → [0.775, 0.831, 0.11] concrete | cordon | Weathered precast concrete road barrier, striped, kneel shoot-over height. |
| `kit_barrier_tall` | 1.58 × 1.12 × 0.46 | yes | no | no | [-0.788, 0, -0.226] → [0.788, 0.35, 0.226] concrete<br>[-0.785, 0.35, -0.165] → [0.785, 0.75, 0.205] concrete<br>[-0.788, 0.75, -0.08] → [0.788, 1.112, 0.17] concrete | cordon | Tall concrete traffic barrier with a sloped face. |
| `kit_car` | 1.8 × 1.42 × 4.4 | yes | no | no | [-0.899, 0, -2.195] → [0.899, 0.62, 2.195] fabric<br>[-0.892, 0.62, -2.175] → [0.892, 1, 2.105] fabric<br>[-0.772, 1, -1.895] → [0.772, 1.411, 0.935] fabric | cordon | Parked car under a dusty fitted cover, kneel-hide height. |
| `kit_utility_box` | 0.92 × 1.12 × 0.43 | yes | no | no | [-0.46, 0, -0.215] → [0.46, 1.12, 0.215] painted_metal | cordon | Green street utility cabinet with warning labels. |
| `kit_trash_can` | 0.66 × 0.91 × 0.56 | yes | no | yes | [-0.328, 0, -0.279] → [0.328, 0.906, 0.279] metal_rust pen 0.6 | cordon | Rusted galvanised dustbin with side handles. |
| `kit_aircon` | 0.8 × 0.93 × 0.38 | no | yes | no | — | cordon | Rusted outdoor AC condenser on a wall bracket; origin at the wall, reaching -Z. |
| `kit_shutter_door` | 1.08 × 2.4 × 0.3 | no | yes | no | — | cordon | Closed steel roller shutter with its box; origin at the wall, reaching -Z. |
| `kit_shutter_wide` | 2.1 × 1.85 × 0.3 | no | yes | no | — | cordon | Wide shop-front roller shutter; origin at the wall, reaching -Z. |
| `kit_shutter_low` | 1.6 × 1.56 × 0.17 | no | yes | no | — | cordon | Window roller shutter; origin at the wall, reaching -Z. |
| `kit_street_lamp` | 0.72 × 3.88 × 0.4 | yes | no | no | [-0.155, 0, -0.155] → [0.155, 2.6, 0.155] metal_plate<br>[-0.357, 2.6, -0.198] → [0.357, 3.871, 0.198] metal_plate | cordon | Old cast-iron street lamp with a lantern head. |
| `kit_security_light` | 0.32 × 0.53 × 0.42 | no | yes | no | — | cordon | Wall-mounted security floodlight; origin at the wall, reaching -Z. |
| `kit_wall_lamp` | 0.27 × 0.43 × 0.14 | no | yes | no | — | cordon | Caged industrial wall lamp; origin at the wall, reaching -Z. |
| `kit_hydrant` | 0.29 × 0.8 × 0.33 | yes | no | no | [-0.142, 0, -0.164] → [0.142, 0.799, 0.164] painted_metal | cordon | Aged cast-iron fire hydrant with chained caps. |
| `kit_sandbags` | 2.12 × 0.84 × 0.54 | yes | no | no | [-1.059, 0, -0.266] → [1.059, 0.84, 0.266] sandbag | cordon | Low wall of stacked cement sacks, kneel shoot-over height. |
| `kit_trash_bags` | 1.08 × 0.58 × 0.94 | no | yes | no | — | cordon | Three tied black rubbish bags. |
| `kit_barrel` | 0.65 × 0.93 × 0.65 | yes | no | yes | [-0.322, 0, -0.324] → [0.322, 0.93, 0.324] painted_metal pen 0.7 | cordon | Worn, dented steel oil drum. |
| `kit_crates` | 1.28 × 0.92 × 0.6 | yes | no | yes | [-0.626, 0, -0.265] → [0.626, 0.455, 0.265] wood_crate pen 0.35<br>[-0.637, 0.455, -0.297] → [0.637, 0.92, 0.297] wood_crate pen 0.35 | cordon | Two stacked wooden military crates, kneel shoot-over height. |
| `kit_crates_tall` | 1.28 × 1.38 × 0.61 | yes | no | yes | [-0.626, 0, -0.265] → [0.626, 0.455, 0.265] wood_crate pen 0.35<br>[-0.635, 0.455, -0.289] → [0.635, 0.91, 0.289] wood_crate pen 0.35<br>[-0.64, 0.91, -0.305] → [0.64, 1.375, 0.305] wood_crate pen 0.35 | cordon | Three stacked wooden military crates, kneel-hide height. |
| `kit_planter` | 0.93 × 0.86 × 0.67 | yes | no | no | [-0.462, 0, -0.333] → [0.462, 0.855, 0.333] wood_planks | cordon | Weathered timber planter full of earth. |
| `kit_fire_escape` | 4.8 × 1.76 × 1.39 | no | yes | no | — | cordon | Steel fire-escape landing with its railing; the map builds its floor and clips. |
| `kit_window` | 1.56 × 1.75 × 0.22 | no | yes | no | — | cordon | Steel-framed factory window, glazed; origin at the wall, reaching -Z. |
| `kit_shopfront` | 2.84 × 2.02 × 0.27 | no | yes | no | — | cordon | Wide glazed shop window with its sill; origin at the wall, reaching -Z. |
| `kit_door` | 1.12 × 2.26 × 0.23 | no | yes | no | — | cordon | Panelled street door in its frame; origin at the wall, reaching -Z. |
| `kit_door_glass` | 1.48 × 2.81 × 0.44 | no | yes | no | — | cordon | Glazed entrance door with a fanlight; origin at the wall, reaching -Z. |
| `kit_pipe` | 0.16 × 3 × 0.16 | no | yes | no | — | cordon | Three metres of galvanised downpipe, 11 cm off the wall (origin on the wall, reaching -Z); stacked by the map. |
| `kit_pipe_head` | 0.34 × 0.37 × 0.34 | no | yes | no | — | cordon | The hopper at the top of a downpipe; origin on the wall, reaching -Z. |
| `kit_pole` | 1.21 × 6.13 × 0.87 | yes | no | no | [-0.082, 0, -0.082] → [0.082, 3.6, 0.082] wood_planks<br>[-0.355, 3.6, -0.431] → [0.355, 5.2, 0.431] wood_planks<br>[-0.605, 5.2, -0.431] → [0.605, 6.13, 0.431] wood_planks | cordon | Timber utility pole with its fittings and cross-arm (out of reach overhead). |
| `kit_tyres` | 1.05 × 0.6 × 0.75 | no | yes | no | — | cordon | Three dumped tyres and one leaning on them. |
| `kit_crates_plastic` | 0.51 × 0.25 × 0.41 | no | yes | no | — | cordon | A plastic delivery crate left out. |
| `kit_boxes` | 0.88 × 0.68 × 0.58 | no | yes | no | — | cordon | Three cardboard boxes left out. |
| `kit_manhole` | 0.69 × 0.07 × 0.69 | no | yes | no | — | cordon | Cast-iron cover in its frame, 4 cm proud of the ground (origin at ground level). |
| `kit_camera` | 0.14 × 0.21 × 0.39 | no | yes | no | — | cordon | Wall-mounted CCTV camera; origin at the wall, reaching -Z. |
| `kit_fuse_box` | 0.46 × 0.5 × 0.4 | no | yes | no | — | cordon | Wall fuse box with its door hanging open; origin at the wall, reaching -Z. |
| `kit_shutter_graffiti` | 0.98 × 1.55 × 0.15 | no | yes | no | — | cordon | Narrow roller shutter covered in graffiti; origin at the wall, reaching -Z. |
| `kit_chalkboard` | 0.92 × 1.51 × 0.76 | no | yes | no | — | cordon | A-frame chalkboard sign outside a shop (its boards a sight box). |
| `kit_flood_tower` | 0.79 × 1.79 × 0.77 | no | yes | no | — | bluestone | Yellow twin-head site floodlight on a tripod stand. |
| `kit_generator` | 0.83 × 0.58 × 0.58 | yes | no | yes | [-0.414, 0, -0.287] → [0.414, 0.577, 0.287] painted_metal pen 0.8 | bluestone | Yellow portable petrol generator in its tube frame. |
| `kit_compressor` | 0.48 × 1.15 × 1.19 | yes | no | yes | [-0.23, 0, -0.39] → [0.25, 1.15, 0.8] painted_metal pen 0.8 | bluestone | Old wheeled air compressor: a pale tank under a rusty motor and pump. |
| `kit_storage_cart` | 1.62 × 1.38 × 1.12 | yes | no | yes | [-0.807, 0, -0.556] → [0.807, 1.377, 0.556] painted_metal pen 0.6 | bluestone | Green steel storage cart with two shelves and a locker, kneel-hide height. |
| `kit_tool_cart` | 1.29 × 0.97 × 0.77 | yes | no | yes | [-0.642, 0, -0.382] → [0.642, 0.965, 0.382] painted_metal pen 0.6 | bluestone | Workshop tool cart with drawers, kneel shoot-over height. |
| `kit_welding_cart` | 0.85 × 1.57 × 0.67 | yes | no | yes | [-0.424, 0, -0.332] → [0.424, 1.563, 0.332] painted_metal pen 0.6 | bluestone | Welding trolley with two gas bottles chained upright. |
| `kit_drums` | 1.14 × 0.9 × 0.58 | yes | no | yes | [-0.568, 0, -0.287] → [0.568, 0.891, 0.287] metal_rust pen 0.7 | bluestone | Two worn steel oil drums, kneel shoot-over height. |
| `kit_ammo_crates` | 1.27 × 0.92 × 0.58 | yes | no | yes | [-0.626, 0, -0.265] → [0.626, 0.455, 0.265] wood_crate pen 0.35<br>[-0.635, 0.455, -0.289] → [0.635, 0.92, 0.289] wood_crate pen 0.35 | bluestone | Two stencilled wooden military crates, stacked: the quarry magazine's stores, kneel shoot-over height. |
| `kit_ammo_crates_tall` | 1.28 × 1.38 × 0.6 | yes | no | yes | [-0.626, 0, -0.265] → [0.626, 0.455, 0.265] wood_crate pen 0.35<br>[-0.635, 0.455, -0.289] → [0.635, 0.91, 0.289] wood_crate pen 0.35<br>[-0.637, 0.91, -0.297] → [0.637, 1.375, 0.297] wood_crate pen 0.35 | bluestone | Three stencilled wooden military crates, stacked, kneel-hide height. |
| `kit_long_crates` | 1.83 × 0.91 × 1.02 | yes | no | yes | [-0.913, 0, -0.495] → [0.912, 0.3, 0.491] wood_crate pen 0.35<br>[-0.913, 0.3, -0.507] → [0.913, 0.6, 0.507] wood_crate pen 0.35<br>[-0.913, 0.6, -0.489] → [0.913, 0.901, 0.493] wood_crate pen 0.35 | bluestone | Three flat olive military crates, stacked, kneel shoot-over height. |
| `kit_quarry_barrier` | 1.56 × 0.84 × 0.65 | yes | no | no | [-0.778, 0, -0.324] → [0.778, 0.3, 0.324] concrete<br>[-0.775, 0.3, -0.176] → [0.776, 0.55, 0.184] concrete<br>[-0.775, 0.55, -0.13] → [0.773, 0.831, 0.108] concrete | bluestone | Precast concrete barrier on the haul road, kneel shoot-over height. |
| `kit_boulder` | 1.29 × 1.01 × 1.84 | yes | no | no | [-0.631, 0, -0.92] → [0.641, 0.5, 0.912] concrete<br>[-0.641, 0.5, -0.718] → [0.502, 1.004, 0.92] concrete | bluestone | A weathered boulder knocked off the face, kneel shoot-over height. |
| `kit_crane_winch` | 4.59 × 4.54 × 1.23 | no | yes | no | — | bluestone | The hoist trolley of an overhead crane, its hook hanging below; origin at the underside of the girder it rides. |
| `kit_cliff_big` | 10.12 × 5.39 × 1.66 | no | yes | no | — | bluestone | Scanned cliff face, graded to the grey of the quarry, skinning a tall face. |
| `kit_cliff` | 7.46 × 4.47 × 1.33 | no | yes | no | — | bluestone | Scanned boulder cliff, graded grey, skinning a quarry face. |
| `kit_rockface` | 4.97 × 3.21 × 1.16 | no | yes | no | — | bluestone | Scanned rock face, graded grey, skinning a bench face. |
| `kit_rockface_small` | 3.27 × 2.48 × 0.76 | no | yes | no | — | bluestone | Small scanned rock face, graded grey, for a low face or a gap. |
| `kit_talus` | 6.4 × 0.47 × 1.76 | no | yes | no | — | bluestone | A low line of scanned rubble at the foot of a quarry face. |
| `kit_rubble` | 3.7 × 0.22 × 2.13 | no | yes | no | — | bluestone | Broken stone scattered on the floor, ankle high. |
| `kit_cement_bags` | 1.43 × 0.36 × 0.73 | no | yes | no | — | bluestone | Five paper sacks of cement, two layers on the ground. |
| `kit_wood_crates` | 1.73 × 0.35 × 0.49 | no | yes | no | — | bluestone | Two small wooden tool crates on the ground. |
| `kit_power_box` | 0.47 × 0.51 × 0.41 | no | yes | no | — | bluestone | A site distribution box on a wall, its door ajar. |
| `kit_pipes` | 1.42 × 1.96 × 0.32 | no | yes | no | — | bluestone | Flanged steel pipes and a valve on a plant wall. |
| `kit_rack` | 0.93 × 1.9 × 0.62 | yes | yes | no | [-0.463, 0, -0.305] → [0.463, 1.9, 0.305] metal_plate | bluestone | A worn steel shelving rack against a wall: it stops a player, not a bullet or the eye. |

### 13.6 Medals, room settings, maps

**Medals** (`MEDALS`, display priority order: the rare tier, then skill, then common; the rules in 6.4 Medals; the
sentences are `MEDAL_DESC` of `shared/medals.js`, out of the first load). The tier
decides the stamp: common a small stamp in white, skill a bigger one, rare a big one in the brass. **No voice
ships** (the house's rule, the owner of 2026-11-30: recorded or silent, never synth): a medal is heard as the
recorded sting it always was (`sting:medal`, `sting:medal_big`, 9.11) and the stamp carries the word.

| medal id | bit | name | tier | voice | awarded when |
|---|---|---|---|---|---|
| `unkneeled` | 131072 | UNKNEELED | rare | no | An elimination from your knees that rose you |
| `massacre` | 128 | MASSACRE | rare | no | Five or more kills, each within 4 s of the last |
| `quad_kill` | 64 | QUAD KILL | rare | no | Four kills, each within 4 s of the last |
| `shutdown` | 262144 | SHUTDOWN | rare | no | Ended an enemy's streak of 5 or more |
| `triple_kill` | 8 | TRIPLE KILL | rare | no | Three kills, each within 4 s of the last |
| `double_kill` | 4 | DOUBLE KILL | rare | no | Two kills within 4 s |
| `buzzer_beater` | 65536 | BUZZER BEATER | skill | no | A kill in the last 5 s of the match |
| `no_scope` | 8192 | NO-SCOPE | skill | no | A sniper kill from the hip |
| `savior` | 2048 | SAVIOR | skill | no | Killed an enemy who had just hurt a teammate |
| `comeback` | 32768 | COMEBACK | skill | no | A kill after 4 deaths in a row |
| `humiliation` | 16384 | HUMILIATION | skill | no | A knife kill |
| `blindside` | 4096 | BLINDSIDE | skill | no | Killed an enemy who was flashed or facing away |
| `revenge` | 32 | REVENGE | skill | no | Killed the player who last killed you, within 20 s |
| `first_blood` | 1 | FIRST BLOOD | skill | no | First kill of the match |
| `quick_draw` | 512 | QUICK DRAW | common | no | A kill within 1 s of switching weapon |
| `boom` | 1024 | BOOM | common | no | A frag grenade kill |
| `longshot` | 16 | LONGSHOT | common | no | A kill from beyond 40 m, or well past the gun's range |
| `point_blank` | 256 | POINT BLANK | common | no | A gun kill from under 3 m |
| `headshot` | 2 | HEADSHOT | common | no | Killing blow to the head |

**The life streak ladder** (`STREAKS`, `streakStep(n)`: the step the kill that makes the streak `n` reaches; 11–14, 16–19 and
so on have none; past 25 every 5th kill is MYTHIC again)

| step id | streak | name | tier | voice |
|---|---|---|---|---|
| `streak_2` | 2 | BACK TO BACK | skill | no |
| `streak_3` | 3 | ON A ROLL | skill | no |
| `streak_4` | 4 | HEATING UP | skill | no |
| `streak_5` | 5 | UNSTOPPABLE | rare | no |
| `streak_6` | 6 | DOMINATING | rare | no |
| `streak_7` | 7 | RELENTLESS | rare | no |
| `streak_8` | 8 | UNKNEELABLE | rare | no |
| `streak_9` | 9 | UNTOUCHABLE | rare | no |
| `streak_10` | 10 | LEGENDARY | rare | no |
| `streak_15` | 15 | GODLIKE | rare | no |
| `streak_20` | 20 | IMMORTAL | rare | no |
| `streak_25` | 25 | MYTHIC | rare | no |

**Room settings**

| RoomSettings field | allowed values | default |
|---|---|---|
| `mapId` | the server accepts every id of `availableMapIds()` (all maps that built, dev maps included); the lobby picker offers `selectableMaps()` (sent in `welcome.maps`) | `defaultMapId()` |
| `mode` | `tdm`, `ffa` | `tdm` |
| `scoreLimit` | tdm: 25, 50, 75, 100 · ffa: 15, 25, 35, 50 | tdm 50, ffa 25 (reset to the mode default when the mode changes) |
| `timeLimit` (minutes) | 5, 10, 15, 20 | 10 |
| `botCount` | 0–11 | 5 (Quick Play rooms: 7) |
| `botDifficulty` | `recruit`, `regular`, `veteran` | `regular` |
| `isPublic` | true, false | false |

**Maps** (`MAP_IDS`)

| map id | name | devOnly | file | blurb |
|---|---|---|---|---|
| `drydock` | Drydock | no | `shared/maps/drydock.js` | Container port at golden hour. A long quay sight line, a tight container maze and a warehouse interior. |
| `sandhaven` | Sandhaven | no | `shared/maps/sandhaven.js` | Sun-bleached desert town. A market square, narrow alleys, rooftops and a walled courtyard. |
| `railyard` | Railyard | no | `shared/maps/railyard.js` | Freight yard at dusk. Wagon sight lines, a two-floor switch tower and an engine house of pits and catwalks. |
| `cordon` | Cordon | no | `shared/maps/cordon.js` | Quarantined city block on a cold morning. A shuttered alley with a fire escape, a checkpoint street and a walled car park. |
| `bluestone` | Bluestone | no | `shared/maps/bluestone.js` | Working granite quarry under a grey highland sky. A rim road, a pit of cut-block stacks round the crusher, and benches that shoot down into it. |
| `foundry` | Foundry | no | `shared/maps/foundry.js` | Night-shift steel foundry. A rail siding under a container gantry, a casting hall over a molten pour pit, and a cooling yard that flanks the lot. |

| `testrange` | Proving Ground | yes | `shared/maps/testrange.js` | Compact training yard with a two-storey office, cover lanes and a vehicle ramp. |

Cordon (92 × 72 m, mirrored about x = 0) is drawn only with photo surfaces (`city_*`), the Cordon kit (`kit_*`) and CC0 photo decals (`photo_*`, 9.7): no procedural prop, no painted decal (its overhead wires, thin catenaries, are the one modelled exception), and every light `fixture: 'none'` (no generated fixture mesh; its sodium lights stand at `kit_street_lamp` posts) (`tests/map-cordon-design`). Its three lanes (alley 8 m, street 18 m, courtyard 16 m) hold no open standing sight line over 60 m, and its cover keeps the RISE heights (kneel shoot-over 0.8–1.0 m, kneel-hide 1.2–1.42 m, full from 1.6 m).

Bluestone (104 × 80 m, mirrored about x = 0) is a working granite quarry played east-west on three tiers: the rim (+6.4 m: a haul road, block stacks and crane trucks), the pit (+0 m: cut-block stacks, the crusher plant and the block yard) and two benches (+3.2 m and +6.4 m). It is drawn only with photo surfaces (`granite*`, `quarry_ground`, `steel_*`) and the Bluestone kit (`kit_*`): no procedural prop, no decal, and every light `fixture: 'none'` (`tests/map-bluestone-design`). Its cover keeps the RISE heights (kneel shoot-over 0.8–1.0 m, kneel-hide 1.2–1.4 m, full 2.4 m and up), and every lip carries a 0.45 m kerb, low enough that a downed player on a tier can still shoot down into the one below.

Lighting presets carry `ambience` and `backdrop` ids: `harbour` (Drydock, Railyard at dusk, and Cordon's ambience), `desert` (Sandhaven), `range` (Proving Ground, and Bluestone's and Foundry's ambience), the `city` backdrop (Cordon and Foundry) and the `quarry` backdrop (Bluestone). `DEFAULT_LIGHTING` in `shared/maps/builder.js` lists every field with a neutral value.

**Bluestone** (2026-11-30, dressed with ambientCG granite, Poly Haven surfaces and its kit of Poly Haven props; `tests/map-bluestone-*` pin it): three tiers, the pit at 0 m, bench 1 and the spawn strips at 3.2 m, the rim and bench 2 at 6.4 m. Every lip carries a 0.45 m kerb under a player clip: nobody walks off a lip or stands on its kerb, and a downed player kneeling against it shoots down over it (nothing between 0.5 and 1.6 m tall stands within 1.5 m of a lip). Stacks, machines, cabins and the kneel-hide blocks up on the tiers are capped by a clip (no gap jump lands on them): a machine's clip covers its own collision boxes, turned with it, from the top of the collider up - the size is only an approximation of them (an imported kit part keeps the asset's pivot, so its collider can sit off-centre), and a clip built from the size left the compressor's tail open to stand on. A gantry crane at x = ±20 spans the pit from the rim lip to bench 2 with its beam at 7.2-9.4 m, across a kneeling or standing eye on a +6.4 tier, so the level lines between the two high tiers stop at it while every line down into the pit passes under it. Open lines (standing eyes, sampled every 2 m): at most 60 m inside a lane, 62 m across the tiers. Each spawn strip opens only at its ramps and onto bench 1, behind screens: no spawn sees 30 m into a lane.

**Foundry** (2026-12-07, a night-shift steel foundry drawn only with the procedural props of 13.5 and the surfaces of 13.4: no kit, no photo surface, no decal, and every light `fixture: 'none'`; `tests/map-foundry-design` and `tests/map-foundry-validity` pin it): a 100 × 80 m lot, mirrored about x = 0, with three lanes down it. The signature is the pour pit: a 5 × 3 m well sunk 1.5 m into the casting floor and kerbed by a 1.9 m steel kerb, and the kerb is what breaks every standing sight line across the hall, so the 12 m central line (z = 0, x = −6..6) is crossed only over the two catwalk bridges (decks at 2.3 m) and the well is entered from nowhere. The lanes are the SIDING (a rail corridor under a container gantry), the HALL FLOOR (four doorways: a 4 m rail shutter and a 2 m door in each end wall) and the COOLING YARD (a two-storey annexe with a mezzanine at 4.4 m, an outside catwalk and a stair). The scrap bay is cover and never a perch: no mantle or gap-jump chain reaches a container top (2.49 m), and the catwalk ends in a solid parapet so the bay cannot be jumped into from above. The teams start at opposite corners (alpha in the south-west spoil heaps, bravo at the north-east gatehouse) and each reaches its own way into the hall at the same time (6.7 s to the near door against 6.6 s to the near shutter; 8.8 s and 8.5 s to the two near bridges). It is the night shift: a cold blue moon (1.9) under a sky's fill of 0.64 (never more than 0.36 of the moon), and the lamps carry the yard (the pour at 95 cd just over the skin, the high bays at 300, the yard lamps at 120 to 160), haze at 0.0077 (9% at 40 m) and the exposure at 1.32, the `city` backdrop and the `range` ambience.

**Concealment per map** (sight blockers, 5.1 / 5.6; `tests/map-sight` pins the counts): Sandhaven
35 bushes (some on planters, which hide a crouched player whole), 26 awnings, 12 washing lines, 5
market stall canopies, 10 palm crowns and 4 sign boards; Drydock 9 sign boards, 2 awnings and the
canopies over the warehouse's two side doors (trims marked `sight`); Railyard 7 sign boards;
Cordon none (no kit prop has sight boxes); Foundry none (no sign board and no awning: the map carries no lettering); Proving Ground 2 bushes, an awning, a sign board, a market stall and a palm. Railyard's flatcar
loads (a container, a timber stack, steel coils) are no concealment but cover: each drawn box is
also a solid (`NO_RENDER`, decals on its faces), so a load stops bullets and sight as it looks;
their clips already kept players off them, so movement and routes are unchanged.

---

## 14. Trace walkthroughs

Each line is *producer → datum → consumer*. If you own a producer or consumer named here, your
module MUST play that part.

**(a) Local player fires three KR-7 rounds at a wall, then at an enemy and kills them.**
`core/input` LMB → `getButtons()` FIRE → `game.fixedStep` cmd `{seq, buttons, yaw, pitch, slot, rt}`
→ `stepPlayer` → `out.fired`, `out.shot` (5.3 rule 7) → `game`: `emitStep` (`shared/simEvents.js`:
`spreadDirection` + `ctx.world.traceBullet`) → `ShotEvent` → `LOCAL_FIRE` → viewmodel (recoil
spring, bolt), fx (first-person flash in `viewScene` at `viewmodel.getMuzzleView`; tracer on the
3rd shot from `getMuzzleWorld`; concrete dust + hole from `pellets[0].impacts`, the hole only
because that wall has no `SOLID.NO_DECAL`), audio (shot scheduled `delay` ahead + impact), hud
(ammo from `getLocalState()`, crosshair from `getSpread()`); `game`
applies `recoilKick` to the view; the cmd goes out in this frame's `input` message → server
`Match.onInput` (seq is `lastQueuedSeq + 1`) → tick: one step of credit, same `stepPlayer` →
`resolveShot` → `fire` event (stamped with its tick) → snapshots → other clients `REMOTE_FIRE`
(re-traced with `fillRemoteShot`, `delay` from the event's age so the burst keeps its cadence) →
their fx / audio / characters / minimap ping; the shooter's
client drops its own `fire`. Round on the enemy: client clips the tracer on the interpolated
enemy (`rayVsPlayer`); server rewinds the enemy to `cmd.rt` (`History.sample`), `rayVsPlayer` →
zone, `computeDamage` → `applyDamage` → `hit {dmg: 30, hp: 70}` → shooter: `HIT`, `HIT_DEALT` →
hud hitmarker + audio tick, fx blood, characters flinch; victim: `LOCAL_DAMAGED` → hud arc, fx
vignette, audio thud, and `snapshot.self.health`. Fourth hit: `hit {fatal}` + `kill {medals,
score, killerHp, x, y, z, dx, dz}` → shooter: red hitmarker, `KILL` (killfeed), `SCORE_POPUP`,
`MEDAL`, `PLAYER_DIED` (the victim's view is already `alive: false`, so the soldier is hidden
and characters spawns the corpse from its last pose), `SCORE_CHANGED`; victim: `KILL`,
`PLAYER_DIED {local}`, `LOCAL_DIED {respawnAt}` → death card + death camera; from now on its
cmds carry `buttons 0, slot 0`.

**(b) A remote enemy reloads, then throws a frag that kills two players.**
Server `out.reloadStart` → `reload` event → `REMOTE_RELOAD` → characters `animator.reload`, audio
timeline at the player; `PFLAG.RELOADING` keeps late observers consistent. Cooking: `PFLAG.EQUIP`
→ arm-back pose. Release → `out.thrown` → `spawnProjectile` (`launchProjectile`) → `throw` event
(with position, velocity, fuse) → `THROW` → throw animation + whoosh; server
`stepProjectile` each tick; `snapshot.projectiles` → `game.getProjectiles()` (interpolated) →
characters draws the grenade; `bounce` events → `PROJECTILE_BOUNCE` → clink + dust. Fuse →
`explode` + per-victim `explosionDamage` through `applyDamage` (a spawn-protected player nearby
takes nothing) → `hit`, `kill`, `hit`, `kill` (second kill carries `MEDAL.DOUBLE_KILL`) → on
drain `game` first drops the projectile from `getProjectiles()` (its model is released that
frame, not 100 ms later), then `EXPLOSION` → fx fireball / scorch / light / `screenFx.shock`,
audio blast, camera shake; `KILL` ×2 → killfeed (frag glyph); `PLAYER_DIED` ×2 with `dx, dz` away
from the blast → corpses thrown; a local victim also gets `LOCAL_DAMAGED` and `LOCAL_DIED`. (The
thrower's own client simulated the same flight locally from its predicted `throwAction`, 9.3.)

**(c) A player joins mid-match by share link.**
`/?room=CODE` → `ctx.params.room` → shell `join` prompt (callsign) → `UI_JOIN_ROOM` → `game` →
`joinRoom {code, name, loadout}` → server `Room.addHuman` (evicts a bot if full, smaller team) →
`roomState` to all (others: `PLAYER_JOINED`) and to the joiner (`ROOM_JOINED`, `ROOM_STATE`) +
`matchStart {match}` (the match is `LIVE`; the room's `phase` is `match`, so the app never shows the
lobby on the way) → `MATCH_INCOMING` → app `loading`
(`APP_STATE` at once: loading screen) → `loadMap` → `mapDef.hash === match.mapHash` →
`loadWorld` (cancels the menu backdrop build if one is running; `WORLD_LOADED`) → every
`onMatchStart(ctx.game.getMatch(), mapDef)` → `MATCH_READY` → app reads `ctx.game.getPhase()`
(`LIVE`) → app state `live`; `game` sends `loaded` → server gives the player an entity and spawns
it → `spawn` event + `snapshot.self` → `PLAYER_SPAWNED`, `LOCAL_SPAWNED`. Already-running state arrives through `MatchInfo` (scores,
sweeps, and the dog tags still on the ground), `snapshot.players` (everyone, with weapons), `snapshot.smokes` (→ `SMOKE_START` with
`age`), `RoomState` (names, teams).

**(d) A flashbang detonates near the local player while they look away.**
Server fuse → `explode {kind: flash}` → `game`: `EXPLOSION` (fx burst + light, audio bang) and
`flashEffect(out, EQUIPMENT.flash, dist, dot(viewDir, dirToFlash), lineOfSight)` (the fourth
argument is the dot product itself, negative when looking away) → intensity scaled toward
`behindMult` → `FLASHED {intensity, duration}` → fx `screenFx.flash`, audio tinnitus +
`setMuffle`, hud fade. Server-side the same helper sets `flashedUntil` for bots.

**(e) The match ends by score limit; every player stays on the summary until they choose.**
`mode.getWinner` → phase `POST` → that tick's snapshot is forced out first (it carries the
deciding `kill`: hitmarker, killfeed line and medal are shown; it is the last snapshot) →
`matchEnd {result}` to the humans in the match → `MATCH_END {result, outcome}` → app `postmatch`,
shell summary (rows, MVP, rewards; nothing counts down), audio sting, hud hidden, camera
`'cinematic'`. `Room.onMatchFinished` → `roomState` with everyone's `onSummary`; a private room is
in its lobby (`phase: 'lobby'`), a public one keeps its finished match. Nothing else happens until a
player chooses. **Public:** PLAY AGAIN → `playAgain` → the room's own next match if it runs, else another
public match, else the room's next match now with the bots (`matchStart` to that player alone) →
`MATCH_INCOMING` → `postmatch` → `loading` (onMatchEnd first); MAIN MENU → `leaveRoom` → `menu`.
**Private:** BACK TO ROOM → `backToRoom` → `roomState` (own row without `onSummary`) → `game`:
`MATCH_CLOSED` → app runs every `onMatchEnd()` and enters `lobby` (or, when the room plays a match,
`matchStart` → `loading`); LEAVE ROOM → `menu`. A public summary left alone for `SUMMARY_IDLE_MS`
→ `kicked {reason: 'summary'}` → `menu` with a quiet notice.

**(f) The host leaves mid-match.**
Socket closes → `RoomManager.leave` → `Room.removePlayer` + `Match.removePlayer` (the entity
vanishes from `snapshot.players` → `getRemotePlayers()` → characters removes the soldier) → new
host = lowest-id human → `roomState` + system `chat` lines → clients: `PLAYER_LEFT`,
`HOST_CHANGED {isYou}` (toast), `CHAT`. `syncBots()` back-fills a bot (`PLAYER_JOINED`, later
`spawn`). The match never pauses. If no human remains the room is destroyed.

**(g) Shotgun pellets penetrate a wooden crate and hit a bot.**
`out.shot.pellets = 8`, `spread` includes `pelletSpread` → per pellet `spreadDirection(seed, i)`
→ `traceBullet(penPower 0.4)`: the crate's prop solid (`pen 0.3`, surface `wood_crate`) →
entry + exit impacts with `mul = penetrationDamageMul(0.1, 0.4) = 0.55`, then the next solid
stops it. Client: `LOCAL_FIRE` with those impacts → fx splinters at the entry, burst at the
exit; `LOCAL_CYCLE` after `cycleDelay` → pump animation, casing, pump sound. Server: same traces;
bot hit at `t < endT` → `computeDamage(def, t, zone, traceDamageMul(trace, t))` summed over the
pellets that hit → one `hit`; `fire.ends` carries each pellet's end and kind → other clients
re-trace → identical impacts. The bot's brain gets `onEvent(hit)`.

**(h) The local player dies, watches the death camera, changes loadout, respawns.**
`kill` → `input.resetSlots()`, `LOCAL_DIED` → camera `'death'` (looks at the killer from
`getRemotePlayer(killerId)`), viewmodel hidden, hud death card from `getDeathInfo()`; cmds keep
flowing with `buttons 0, slot 0` and the sim idle.
`L` → `INPUT_ACTION loadout` (mode is still `'game'`) → hud (the only handler; the player is
dead) → `UI_OPEN_PANEL {panel:'loadout'}` → shell opens it →
`UI_PANEL_CHANGED {blocking:true}` → input releases the pointer, and `game` (the board up, the
player dead) sends `holdRespawn {on:true}`: the server holds the respawn. Pick a card →
`UI_SET_LOADOUT` → `game` saves the setting, sends `setLoadout` → the board closes by the click
(`UI_PANEL_CHANGED`, `UI_REQUEST_POINTER_LOCK` with the click's gesture) → `holdRespawn {on:false}`
→ server: at `respawnAt`, or at once if that has passed, `resetForSpawn` with the new loadout →
`spawn {w0, w1, tac}` + `snapshot.self` → `LOCAL_SPAWNED {loadout}` → `game` adopts the state and
spawn yaw (the cmds that reached the server in between were neutral, so the fresh body has not
moved or started a weapon switch), viewmodel builds the new weapons → the app is live, locked and
panel-less. Left alone, the board closes at `RESPAWN_HOLD_MAX` when the server spawns the player
(no gesture, so no lock: the hud shows `CLICK TO RESUME` until a click on the canvas, which is not a shot).

**(h2) The local player respawns, presses L at once and takes another gun (the spawn swap).**
Server step 7 spawns it → `spawn` event + `spawnSwap {ms: 5000}` to it alone → `game.getSpawnSwap()` counts down → hud: the
weapon corner's `[L] CHANGE LOADOUT · 5`. `L` → hud (alive, window open) → `UI_OPEN_PANEL {panel:'loadout'}` → the board says
"Applies now · 4". Pick a card → `UI_SET_LOADOUT` → `game` sends `setLoadout`, `LOADOUT_CHANGED {pending: false}` (viewmodel builds
and compiles the new guns) → the board closes every panel by the click (`UI_REQUEST_POINTER_LOCK` with its gesture) → server:
window open, `reequipInPlace` (no spawn, nothing else moves) + `spawnSwap {ms: left}` → the next `snapshot.self` carries the new
kit → prediction takes it (a correction of the weapon fields only) → viewmodel: the old gun down, the new one up inside its draw
(swapBlend). Had the player fired first (or been hit, or hit someone), the server's `spawnSwap {ms: 0}` would have closed the window
(the client already had, at its own `LOCAL_FIRE`), the board would say "Applies at next spawn", and the pick would wait for the next life
(`roomState` with the new loadout; HUD "Loadout saved · Next spawn").
Left up instead, the board closes with the window (its end, a hit), every panel with it, and the pointer is asked
back (`syncSwapBoard`, 9.12). A click right after the pick waits for the re-equip (`heldButtons`, 9.3): no phantom shot.

**(i) The local player leaves mid-match from the pause menu.**
Esc with the pointer locked → the browser drops the lock → `POINTER_LOCK {locked:false}` → shell
opens `pause` (`UI_PANEL_CHANGED {blocking:true}`). LEAVE MATCH → `UI_LEAVE_ROOM` → `game` sends
`leaveRoom`, clears its room and match state, emits `MATCH_CLOSED` then
`ROOM_LEFT {reason:'left'}` → app (state `live`, `getRoom() === null`): `onMatchEnd()` on every
subsystem in reverse order, state `menu`, address bar `/`; the `ROOM_LEFT` that follows is a
no-op for the app (it is no longer in `lobby`); shell shows the menu over the still-loaded world.
A `kicked` message takes the same path with `reason:'kicked'` plus a toast.

**(j) A client hitches for 50 ms, then a player stalls completely.**
Hitch: three server ticks find the queue empty → nothing is stepped (grace), credit accrues →
the client's next frame runs three fixed steps and sends three cmds in one message → the server
sees more than two waiting, takes all three in one tick (credit allows) → state and `ack` are
exactly what the client predicted: no correction, a cooked frag stays cooked, ADS stays up.
Stall (tab hidden): after `CMD_STARVE_GRACE_TICKS` the server coasts the body with movement-only
idle steps (decelerate, fall, spawn protection runs out); other clients see it standing; when
the tab returns its cmds resume and the client reconciles to the server state.
