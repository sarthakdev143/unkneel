# BREACHLINE — Build Spec

Browser-based multiplayer tactical first-person shooter. This file is the single source of truth
for product and architecture decisions. `docs/CONTRACT.md` (written by the architect) pins the
exact module APIs, event catalogue and data shapes derived from this spec. If the two disagree,
CONTRACT.md wins for API shape, SPEC.md wins for intent. A few details below were superseded
during the foundation build; each is marked "(superseded: CONTRACT 1.4)" and listed, with the
reason, in the deviation table of CONTRACT.md section 1.4.

## 0. Product bar

- A **finished game** a group of friends (2–12 humans, optionally padded with bots) plays in a
  desktop browser with keyboard + mouse. Chrome, Edge, Firefox. Not a tech demo, not a prototype:
  menus, lobby, loadouts, match flow, end screen, settings, sound, all of it, all polished.
- **Original IP.** Grounded modern-military setting. No names, maps, characters, weapon names,
  logos, UI layouts or sounds taken from any existing game. All names here are fictional.
- **Zero external assets, zero third-party requests.** Every mesh, texture and sound is generated
  procedurally at load time. Only our own origin is ever contacted. Fonts are self-hosted woff2 files
  in `client/src/ui/fonts/` (Archivo for the UI, Barlow Condensed 700 for the world's lettering; CONTRACT 10.3).
- **Realism and atmosphere over arcade.** PBR materials, believable scale (1 unit = 1 m), weighty
  weapons, physical sound, restrained cinematic grade. No neon, no cartoon colours, no placeholder
  boxes anywhere a player can see.
- Runs at 60 fps on a mid-range discrete GPU at 1080p on the "high" preset, and stays playable on
  integrated graphics on "low". Quality auto-adapts.

## 1. Stack and layout

- Node >= 20 (machine has 24). **ESM JavaScript only** (no TypeScript), JSDoc typedefs for shapes.
- Runtime deps: `three@0.187` (import addons from `three/addons/...`), `ws`.
  Dev deps: `vite@8`, `playwright-core`, `esbuild`. Do not add dependencies without a strong reason.
- One server process: Node `http` serves the built client from `dist/` and upgrades `/ws` to
  WebSocket. `PORT` env, default 3000. `npm run play` = build + start. `npm run dev` = server +
  vite dev server (vite proxies `/ws` to the server; see `vite.config.js`).
- The client connects to `ws(s)://<location.host>/ws` so it works unchanged behind any tunnel or
  reverse proxy.

```
shared/            code imported by BOTH server (Node) and client (browser). No DOM, no three.js, no Node APIs.
  constants.js     tick rates, physics constants, teams, modes, limits
  protocol.js      message types + encode/decode + snapshot packing
  math.js          tiny vec3 helpers, clamp/lerp, seeded RNG (mulberry32 / hash)
  weapons.js       weapon + equipment definitions (stats only, no visuals)
  loadouts.js      preset classes, validation
  materials.js     surface catalogue: physical props (penetration, footstep class, impact class)
  props.js         prop catalogue: collision boxes + flags for every prop type
  sim/world.js     CollisionWorld (AABB solids in a spatial grid): moveBox, raycast, overlap tests
  sim/movement.js  stepMovement(player, cmd, world, dt)
  sim/weaponSim.js stepWeapons(player, cmd, dt, out) -> shots/melee/throws
  sim/playerSim.js stepPlayer = movement + weapons; PlayerState create/clone/copy
  sim/hitboxes.js  per-player hit zones + ray test
  maps/builder.js  MapBuilder helper DSL (box, wall with openings, room, stairs, prop, decal, light, spawn...)
  maps/index.js    registry: getMap(id), listMaps()
  maps/<id>.js     one file per map (data built with the DSL)
server/
  index.js         http static + ws + RoomManager bootstrap
  roomManager.js, room.js       rooms, lobby state, host, settings, bots, match lifecycle
  match.js         authoritative simulation loop
  combat.js        hitscan with lag compensation, damage, melee, projectiles, explosions
  history.js       position history ring buffer for lag compensation
  spawns.js        spawn selection
  modes/           tdm.js, ffa.js
  bots/            nav.js (auto-generated nav grid + A*), brain.js (perception/aim/tactics)
client/
  index.html
  public/          (static files copied verbatim; keep nearly empty)
  dev/             viewer.html asset viewer + dev-only harness pages
  src/
    main.js, app.js           boot + app state machine + main loop
    core/                     settings.js, input.js, debug.js (the event catalogue is shared/events.js; superseded: CONTRACT 1.4)
    net/                      client.js (ws, clock sync), interp.js (snapshot buffer)
    game/                     localPlayer.js, weaponController.js, matchState.js, cameraRig.js
    render/                   engine.js, sky.js, lighting.js, postfx.js, quality.js
    materials/                procedural PBR texture + material library
    world/                    mapBuilder.js, props/, decals, AO bake, backdrop
    models/weapons/           procedural weapon models
    models/character/         procedural soldier model + animator
    entities/                 remotePlayers.js, projectiles.js, nameTags, corpses
    view/                     first-person viewmodel rig + animations
    fx/                       particles, tracers, decals, muzzle flash, explosions, smoke, shells
    audio/                    AudioEngine, synth library, 3D emitters, ambience, mix
    ui/styles/                shared component styles (the tokens are shared/ui/tokens.css; superseded: CONTRACT 1.4)
    ui/shell/                 menu, lobby, loadout, settings, loading, end screen, toasts
    ui/hud/                   in-match HUD, scoreboard, killfeed, chat, minimap, death screen
tools/             shot.mjs (headless screenshot), dev.mjs, botclient.mjs
tests/             node:test suites
```

## 2. Conventions

- Metres, seconds, radians. **Y up**, right-handed (three.js). Yaw 0 looks toward **-Z**; yaw
  increases turning left (matches `camera.rotation.y`). Pitch positive = up, clamped to ±89°.
  `forward = (-sin(yaw)·cos(pitch), sin(pitch), -cos(yaw)·cos(pitch))`.
- A player's position is the **centre of the feet** (bottom-centre of the collision box).
- Teams: `0 = none/FFA`, `1 = ALPHA`, `2 = BRAVO`.
- Player ids are small integers (1..255) unique within a room. Bots are players with `isBot`.
- No per-frame allocations in hot paths (simulation step, render loop, particle updates): reuse
  scratch vectors/objects.
- Every module must tolerate being constructed when optional peers are missing (guard with `?.`)
  so one broken module never takes down the app.
- Code style: 2-space indent, single quotes, semicolons, named exports, small focused files
  (target < 500 lines; split when larger). Comments explain *why*, not *what*.

## 3. Simulation model

- Fixed step: `TICK_RATE = 60` Hz, `DT = 1/60`. Server broadcasts snapshots at 30 Hz.
- **All gameplay state changes happen in `shared/sim`** and run identically on the server
  (authority) and on the client (prediction for the local player only).
- `InputCmd`: `{ seq, buttons, yaw, pitch, slot, rt }` — one per client tick.
  `buttons` bitmask: FORWARD, BACK, LEFT, RIGHT, JUMP, CROUCH, SPRINT, FIRE, ADS, RELOAD, MELEE,
  LETHAL, TACTICAL. `slot` = requested weapon slot (0 primary, 1 secondary). `rt` = the server
  time (ms) the client was *rendering* remote players at when the cmd was sampled (for lag comp).
- `stepPlayer(player, cmd, world, dt, out)`:
  1. movement (`stepMovement`), 2. weapon state (`stepWeapons`), 3. timers (regen is server-side).
  `out` collects discrete **actions** produced this tick: `shots[]`, `melee`, `throws[]`,
  `reloadStart`, `switchStart`, `dryFire`, `landed(impactSpeed)`, `jumped`, `slideStart`,
  `footstep` … The client turns actions into immediate effects; the server turns them into
  authoritative outcomes.
- Determinism: same PlayerState + same cmd + same world => same result, bit for bit, on the Node
  server and in every browser. Engines disagree in the last bit of `Math.sin` / `cos` / `atan2`
  / `hypot` / `exp`, so the simulation uses only basic arithmetic, `Math.sqrt` and the
  engine-independent `det*` functions of `shared/math.js` (CONTRACT 5). Spread uses a seeded RNG
  keyed by `(playerId, cmd.seq, pelletIndex)` so client tracers match server truth.

### 3.1 Movement (targets; tune for feel)

| | value |
|---|---|
| Collision box | 0.7 × 0.7 m footprint; 1.8 m standing, 1.2 m crouched |
| Eye height | 1.62 standing, 1.05 crouched (smoothed) |
| Walk / sprint / crouch speed | 4.6 / 6.9 / 2.4 m/s (× weapon mobility, × ADS factor) |
| Ground accel / friction | snappy: reach full speed in ~0.12 s, stop in ~0.10 s |
| Air control | low (~15% of ground accel), keep momentum |
| Gravity / jump velocity | 20 m/s² / 6.6 m/s (apex 1.03 m as simulated; superseded: CONTRACT 1.4) — a jump clears 1.0 m cover |
| Step-up | 0.45 m automatically (stairs are 0.2–0.25 m steps) |
| Slide | sprint + crouch: 0.75 s slide, starts at 8.5 m/s decaying, 1 s cooldown, 1.2 m hull |
| Sprint | forward only, cancels on fire/ADS/reload-start? (reload allowed while sprinting = no) |
| Fall damage | none below 5 m; linear to lethal at 14 m |

Sprinting blocks firing; pressing fire exits sprint with a short sprint-out delay per weapon.
Crouch-to-stand requires head clearance.

### 3.2 Weapons sim

Weapon state lives in PlayerState: per-slot `{ammo, reserve}`, active slot, `fireCooldown`,
`reloadTimer`, `switchTimer`, `adsProgress (0..1)`, `sprintOutTimer`, `bloom` (sustained-fire
spread), `boltTimer`/`pumpTimer`, equipment counts, `cookTimer`, `meleeTimer`.
Fire modes: auto, semi (one shot per FIRE press edge), bolt, pump. Reload types: magazine
(cancelable until the "ammo-in" point), shell-by-shell (shotgun, interruptible by firing).
Recoil is a **client view effect**: each predicted shot kicks the view by the weapon's pattern;
the kicked angles are what the next cmd carries. Server trusts cmd angles (clamped) and adds
seeded spread only.

### 3.3 Arsenal (fictional names; stats are starting points, balance for 4–6 shot TTK feel)

Primaries:
| id | name | class | mode | mag | rpm | dmg (near→far) | notes |
|---|---|---|---|---|---|---|---|
| `kr7` | KR-7 | assault rifle | auto | 30 | 720 | 30→22 | red-dot, controllable all-rounder |
| `warden` | Warden-H | battle rifle | semi | 20 | 380 max | 55→44 | 3× optic, 2–3 shot kill |
| `vesper` | Vesper-9 | SMG | auto | 32 | 920 | 24→14 | fast ADS, mobile, short range |
| `hammer` | Hammer-12 | shotgun | pump | 6 | 70 | 8×17→8×5 | shell reload, lethal < 8 m |
| `longbow` | Longbow .338 | sniper | bolt | 5 | 45 | 110→95 | 8× scope overlay, one-shot chest-up |
| `bulwark` | Bulwark | LMG | auto | 75 | 640 | 32→26 | slow ADS/reload/move, deep mag |

Secondaries: `p9` P9 pistol (semi, 15, 34→20), `judge` Judge .44 revolver (semi, 6, 70→45).
Melee: combat knife (V), 2.0 m reach, lethal, 0.9 s cooldown.
Lethal: `frag` grenade ×1 (cookable, 3.2 s fuse, 6.5 m radius, 160 max dmg, LOS-attenuated).
Tactical ×2, choose one: `flash` (stun: whiteout + tinnitus scaled by facing/distance, 1.6 s
fuse) or `smoke` (5 m radius cloud for 14 s; blocks bot vision).
Headshot ×1.5 (sniper/BR ×2), limbs ×0.9. Bullet penetration through thin surfaces (wood, sheet
metal, plaster ≤ 0.25 m) with damage loss, per weapon penetration class.

Loadout = primary + secondary + tactical. Presets: Assault (kr7+p9+flash), CQB (vesper+p9+flash),
Breacher (hammer+judge+flash), Marksman (warden+p9+smoke), Recon (longbow+judge+smoke),
Support (bulwark+p9+smoke). Fully customisable in the loadout screen; persisted in localStorage;
changeable in the lobby, during the pre-round and while dead (applies next spawn).

## 4. Netcode

- JSON over WebSocket, compact arrays for hot messages (snapshots, inputs). Reliable + ordered, so
  no redundancy needed. Protocol version constant checked on hello.
- Client → server: `hello`, `createRoom`, `joinRoom`, `quickPlay`, `leaveRoom`, `setTeam`,
  `setLoadout`, `updateSettings` (host), `startMatch` (host), `kick` (host), `chat`,
  `input` (one or more cmds), `ping`.
- Server → client: `welcome`, `roomState` (full lobby state on every change), `matchStart`,
  `snapshot`, `matchEnd`, `chat`, `pong`, `error`, `kicked`.
- **Snapshot** (30 Hz): server tick + time, `ack` (last processed cmd seq for the recipient),
  the recipient's full PlayerState (for reconciliation), compact public state of every other
  player (pos, yaw, pitch, flags, active weapon, health, team), projectiles, smoke clouds,
  scores, time left, and the list of **events** since the last snapshot.
- **Events** (authoritative, drive FX/audio/HUD for everyone): `fire` (shooter, weapon, origin,
  per-pellet end points + surface material), `hit` (victim, attacker, damage, zone, point),
  `kill` (killer, victim, weapon, headshot, assists, distance, medal flags), `spawn`, `throw`,
  `explode` (type, pos), `melee`, `reload`, `announce`, `streak`.
- **Client prediction** for the local player: sample input → build cmd → `stepPlayer` locally →
  send. On snapshot: restore server state at `ack`, replay unacked cmds, and smooth any residual
  error over ~100 ms (never snap visibly unless error > 2 m).
- **Entity interpolation** for remote players: render at `serverTime − 100 ms` (the minimum; the
  delay widens with measured lag; superseded: CONTRACT 1.4) between buffered snapshots;
  extrapolate at most 100 ms when starved.
- **Lag compensation**: server keeps 1 s of per-tick hitbox history. For each shot it rewinds the
  other players to `cmd.rt` (clamped to now − 300 ms) before ray-testing. Favour the shooter.
- Clock sync: `ping`/`pong` every second, min-RTT filtered offset. HUD shows ping.
- Server input handling: per-player cmd queue, normally 1 cmd/tick, catch up to 3/tick when
  backlogged, cap the queue at 30 (drop oldest), wait up to 6 ticks when starved and then coast
  the body with movement-only steps (superseded: CONTRACT 1.4).
  Validates cmd rate, angle ranges, fire rate and ammo (all implied by running the shared sim).
- Disconnects: remove player, promote a new host if needed, room dies when the last human leaves.
  Client shows "Connection lost" overlay and returns to the menu.

## 5. Game rules and flow

- **Rooms**: 5-character code (unambiguous alphabet). Create (private or public), join by code,
  Quick Play (join a public room with space, else create one with bots). A share link
  `/?room=CODE` drops a friend straight into that room after entering a callsign.
- **Lobby**: player list by team, team switch, host controls (map, mode, score limit, time limit,
  bot fill count 0–11, bot difficulty recruit/regular/veteran, public/private), loadout editor,
  chat, copy-invite-link button, Start. Max 12 players including bots. Join-in-progress allowed.
- **Modes**: Team Deathmatch (ALPHA vs BRAVO, default first to 50 kills or 10 min) and
  Free-For-All (default first to 25 kills or 10 min).
- **Match flow**: lobby → loading (map build with progress) → pre-round (5 s freeze, countdown,
  team splash) → live → match end (winner banner, final scoreboard, MVP, 12 s) → back to lobby.
- **Health** 100. Regenerates 25 hp/s after 5 s without taking damage. No friendly fire.
- **Respawn** after 4 s (auto), 1.5 s spawn protection that ends on firing. Spawn selection
  maximises distance from enemies, avoids enemy line of sight, biases to team side in TDM.
- **Scoring**: kill 100, headshot +25, assist 50 (≥ 30 dmg within 8 s). Medals (text + sting):
  FIRST BLOOD, HEADSHOT, DOUBLE/TRIPLE KILL (within 4 s), LONGSHOT (> 45 m), REVENGE, STREAK x5/x10.
- **Recon Sweep**: every 3-kill streak reveals enemies on the team's minimap for 15 s.
- **Minimap**: teammates always; enemies while firing (2 s ping) or during a sweep.
- **Death**: camera leaves the body, eases to a third-person view looking at the killer; death
  card shows killer, weapon, their remaining health, respawn countdown, loadout change button.

## 6. World and maps

- A map is plain data produced by the `MapBuilder` DSL: `solids[]` (axis-aligned boxes with a
  surface material + tint + flags), `props[]` (catalogue type, position, rotation), `decals[]`,
  `lights[]`, `spawns{alpha[],bravo[],ffa[]}`, `bounds`, `lighting` preset (sun direction/colour,
  sky parameters, fog, exposure, ambience id), `zones` (named areas for callouts/minimap),
  `minimap` extents. **All collision is axis-aligned boxes.** Colliding props rotate in 90° steps.
- Surface catalogue (ids): `concrete`, `concrete_dark`, `asphalt`, `dirt`, `sand`, `gravel`,
  `brick`, `plaster`, `sandstone`, `metal_plate`, `metal_corrugated`, `metal_rust`, `wood_planks`,
  `wood_crate`, `tile`, `glass`, `rubber`, `fabric`, `sandbag`, `painted_metal`. Each has a tint
  palette, penetration class, footstep class, impact class.
- Prop catalogue (~35 types, each with visual builder on the client and collision boxes in
  `shared/props.js`): shipping containers (20/40 ft, colour variants), wood crates, ammo crates,
  pallets and pallet stacks, oil barrels, jersey barriers, sandbag walls, HESCO barriers, concrete
  blocks, dumpster, sedan, pickup, cargo truck, forklift, tyre stack, cable spool, generator,
  AC unit, street light, power pole, chain-link fence span (blocks players, not bullets), metal
  fence panel, market stall, table, shelf rack, awning, tarp, water tank, antenna, bollard,
  traffic cone, rubble pile, bush, palm tree, dead tree, burning barrel, flag pole, sign board,
  pipe run, gantry crane.
- **Two maps, each hand-designed for 3-lane play at ~85 × 70 m, two vertical levels, interiors:**
  - `drydock` — **Drydock**: container port at golden hour. Stacked containers forming lanes, a
    warehouse with interior racking and a catwalk, a two-storey harbour office, a gantry crane,
    parked trucks, a quay edge with water beyond. Long sightline down the quay, tight container
    maze in the middle, warehouse interior on the far lane.
  - `sandhaven` — **Sandhaven**: sun-bleached desert town at late morning. Two-storey plaster and
    sandstone buildings with enterable interiors and rooftops, a central market square with
    stalls and a dry fountain, narrow alleys, a walled courtyard, a ruined building.
- Every map: closed perimeter (no way out, no visible void — backdrop geometry beyond the
  walls: distant structures, terrain, horizon), ≥ 8 spawns per team, ≥ 16 FFA spawns, cover every
  5–8 m in open lanes, no dead ends without a second exit, head-glitch spots balanced per side.
  Validated by tests: spawns clear of solids, every spawn reachable from every other on the nav
  grid, bounds sealed.
- Rich set dressing is mandatory: trim, parapets, window/door frames, pipes, cables, signs with
  fictional lettering, ground decals (road paint, oil, cracks, tyre marks), stains, rubble.

## 7. Rendering and art direction

- three.js `WebGLRenderer`, WebGL2, sRGB output, ACES filmic tone mapping with per-map exposure,
  physically-plausible light units, `Sky` addon + PMREM environment for image-based lighting,
  exponential height-tinted fog matched to the horizon.
- One shadow-casting sun: PCF soft shadow map (three r187: `PCFShadowMap`) that follows the camera with texel snapping
  (stable, no shimmer), tight frustum (~70 m). Up to 6 static non-shadowed fill lights per map
  for interiors. Pooled short-lived dynamic lights for muzzle flashes and explosions (≤ 3 live).
- **Baked vertex ambient occlusion / sky visibility** for static world geometry, computed at load
  from the collision world (hemisphere ray samples per vertex; large faces subdivided to ≤ 2 m
  quads): interiors and corners go properly dark, contact shadows under props.
- Materials: procedural PBR (albedo + normal + roughness, some with metalness/AO), generated on
  canvas once and cached, 512–1024 px, tiling in world space (consistent texel density ≈ 256 px/m
  for near surfaces), with macro variation to break tiling (tint noise, grime gradients near the
  ground, edge wear). Anisotropic filtering, mipmaps.
- Static world merged into a few meshes per material; repeated props instanced.
- Post-processing chain (quality dependent): render → GTAO → bloom (subtle, threshold high) →
  colour grade (slight teal/orange split, filmic contrast) + vignette + fine grain + very light
  chromatic aberration → SMAA/FXAA → output. Game-driven screen effects through the same chain:
  damage vignette, low-health desaturation, flashbang whiteout, explosion shock blur.
- Quality presets `low / medium / high / ultra` (shadows, AO, AA, bloom, pixel ratio, particle
  counts, draw distance). Auto: start from GPU heuristics (software renderers → low), then adapt
  pixel ratio when the frame time stays above budget. User can lock a preset.
- Budgets at "high": ≤ 250 draw calls, ≤ 700k triangles, ≤ 150 MB textures.
- Living world: wind-swayed cables/flags/tarps/foliage (vertex shader), drifting dust motes,
  distant smoke plumes, heat/dust haze, flickering practical lights, water with moving normals on
  Drydock.

### 7.1 Weapons in first person

- Each weapon is a detailed procedural model assembled from a shared parts library (receivers,
  barrels, handguards with rails, stocks, magazines, grips, muzzle devices, optics, iron sights)
  with bevelled edges, PBR gunmetal / polymer / anodised finishes and wear. Named anchor nodes:
  `muzzle`, `ejection`, `mag`, `bolt`, `sight` (ADS eye point), `gripR`, `gripL`.
- First-person arms (sleeves, gloves) holding the weapon. Fully procedural animation, layered:
  idle breathing sway, look-lag sway, walk bob, sprint pose, jump/land offsets, ADS alignment to
  the `sight` anchor, spring-damper recoil (kick back + muzzle rise + roll), per-weapon reload
  choreography (mag out / mag in / bolt or charging handle, shell-by-shell for the shotgun),
  bolt cycle, pump, draw/holster on switch, grenade throw, knife swing.
- Red-dot/holo sights use an emissive reticle that stays parallax-correct. The 8× scope uses a
  full-screen scope overlay (lens vignette + reticle) with a real FOV zoom and sway.
- Viewmodel renders with its own FOV and never clips into walls (separate depth range or pass).

### 7.2 Characters in third person

- Procedural soldier: helmet, plate carrier with pouches, fatigues, gloves, boots, knee pads —
  proportioned from a real human skeleton, single skinned mesh (rigid skinning) so each soldier
  is 1–2 draw calls, plus the held weapon model (low-detail variant).
- Team identity is subtle and readable: ALPHA olive/tan kit, BRAVO dark navy/grey kit, plus a
  small team-colour armband; teammates get a name tag and a thin outline-free blue marker,
  enemies get a name tag only when under the crosshair.
- Procedural animation: idle, walk/run cycle synced to ground speed (no foot sliding),
  strafe/backpedal, sprint, crouch and crouch-walk, slide, jump/fall, aim pitch through the
  spine, weapon-specific hold pose, fire recoil twitch, reload motion, hit flinch, death (several
  procedural fall variants ending in a corpse that lingers 10 s then fades).

## 8. Effects

Pooled, budgeted, quality-scaled. Muzzle flash (random-shaped additive sprite + light pulse +
smoke wisp), tracers (every round for LMG/sniper, every 2nd–3rd otherwise), bullet impacts per
impact class (dust puff + chips, sparks on metal, splinters on wood) with bullet-hole decals
(pooled, fade out), blood mist on player hits, shell casings ejected with bounce and tink sound,
frag explosion (flash, fireball, expanding dust ring, debris, lingering smoke, scorch decal,
camera shake by distance), flashbang burst, volumetric-looking smoke cloud (soft lit billboards
that actually obscure vision), footstep dust, near-miss dust kick, heat shimmer near fires.

## 9. Audio

Fully synthesised Web Audio, mixed like a film: buses (weapons, foley, impacts, ambience, UI,
music) → compressor/limiter → master. HRTF panners for 3D sources, distance model with air
absorption (low-pass by distance) and a delayed, duller "distant report" for far gunfire.
Convolution reverb from generated impulse responses (outdoor slap vs. interior room), chosen by
whether the listener is under a roof.
- Gunshots: layered per weapon class — transient crack, body (filtered noise burst), low thump,
  mechanical action, tail. Each weapon must sound distinct; suppress nothing. Slight per-shot
  variation so automatic fire never sounds like a machine-gunned sample.
- Foley: footsteps per surface class and stance (own are quieter than enemies'), jump/land,
  slide, cloth, reload stages synced to the viewmodel choreography, ADS rattle, weapon switch.
- World: bullet cracks/whizzes for near misses, impacts per material, shell tinks, grenade bounce,
  explosions with debris tail, flashbang ring + master low-pass.
- Player state: heartbeat + muffling at low health, hit-taken thud, hitmarker tick, headshot ding,
  kill confirm.
- Ambience per map: wind bed, distant sporadic battle, map-specific layers (harbour: water, metal
  creaks, gulls far away; town: wind gusts, flapping cloth, distant dogs). Menu: low tense drone.
  Stings for match start, victory, defeat, medals.
- Volume sliders: master, effects, ambience/music, UI. Audio unlocks on first user gesture.

## 10. UI / UX

- Visual language: dark, quiet, military-utility. Translucent charcoal panels with thin 1 px
  rules, generous spacing, uppercase Barlow Condensed labels with wide tracking, Barlow for body.
  Accent amber `#f2b84b`. Friendly `#4fa8ff`, hostile `#ff5a4e`, neutral text `#f2f3f5` (the tokens of CONTRACT 10.2 are the source of truth).
  Motion: short eased fades/slides (120–220 ms). No emoji, no gradients-as-decoration, no
  default browser controls showing through. Consistent 8 px grid. Fully keyboard navigable.
- **Main menu** over a live 3D backdrop (slow cinematic camera drifting through a map with depth
  haze): logo wordmark, callsign field, Quick Play, Create Room, Join with Code, Loadout,
  Settings, Controls. Version tag, connection status.
- **Lobby**, **Loadout** (weapon list with stat bars: damage, range, fire rate, mobility, control
  — plus a live rotating 3D preview of the selected weapon), **Settings** (mouse sensitivity, ADS
  sensitivity multiplier, invert Y, FOV 70–110, volumes, quality preset, toggle hold/toggle for
  ADS and crouch, show FPS/ping), **Controls** reference, **Loading** screen with map name, mode,
  rotating tips, progress bar.
- **HUD**: health bar with damage flash, ammo `mag / reserve` + weapon name + fire-mode,
  equipment counts, dynamic crosshair (spreads with movement/fire, hidden in ADS), hitmarker
  (white, red on kill, distinct headshot), damage-direction arcs, minimap (rotating, with
  compass), compass strip with bearing, team scores + timer header, killfeed with weapon glyphs
  (drawn as inline SVG silhouettes), score popups (+100) and medals, objective/status line,
  interaction and reload hints (low ammo, "RELOAD"), spawn-protection indicator, grenade cook
  indicator, ping/FPS, chat (Enter = all, Y = team), scoreboard on Tab, pause menu on Esc
  (resume, settings, loadout, leave match).
- **Controls**: WASD move, mouse look, LMB fire, RMB ADS, Shift sprint, Ctrl/C crouch (slide when
  sprinting), Space jump, R reload, 1/2/wheel switch, Q last weapon, G lethal, F tactical,
  V melee, Tab scoreboard, Enter/Y chat, Esc pause, M mute.
- Pointer lock is requested on click; losing it opens the pause menu (the match keeps running).

## 11. Bots

Server-side, same PlayerState and `stepPlayer` path as humans — a brain just produces cmds.
Auto-generated layered nav grid from the collision world (handles stairs and drops), A* with
path smoothing, stuck detection. Perception: FOV cone + line-of-sight rays + hearing gunfire,
reaction delay, memory of last-seen position. Combat: human-like aim (smoothed tracking with
overshoot and difficulty-scaled error), burst discipline by range, strafing, crouching, backing
off to reload, seeking cover when hurt, occasional grenades, weapon-appropriate engagement range.
Three difficulties. Bots must never be laser-accurate aimbots or stand still in the open.
Names from a fictional callsign list. Bots fill to the lobby's requested total and leave when
humans join.

## 12. Dev and test hooks (required — automated verification depends on them)

- URL params: `?autoplay=1&map=<id>&mode=tdm|ffa&bots=<n>` skips menus: creates a private room,
  adds bots, starts immediately, does not require pointer lock. `&botplay=1` drives the local
  player with a simple wander-and-shoot script. `&cam=x,y,z,yawDeg,pitchDeg` freezes a free
  camera at a pose. `&quality=low|medium|high|ultra`, `&mute=1`, `&nohud=1`, `&time=<s>`.
- `window.__unkneel`: `{ app, ready (true once in a live match), errors[], stats() → {fps, frameMs,
  drawCalls, triangles, textures, geometries, ping, players}, teleport(x,y,z,yawDeg,pitchDeg),
  setQuality(p), exec(name, ...args) }`.
- `client/dev/viewer.html?asset=<kind>:<id>&cam=...` renders one asset on a neutral lit stage
  (kinds: `weapon`, `character`, `prop`, `material`, `map`, `fx`, `viewmodel`).
- `node tools/shot.mjs <url> <out.png> [...]` takes headless screenshots and prints console
  output/page errors (software WebGL — slow, never judge fps from it).
- `tools/botclient.mjs`: headless ws client that joins a room and plays randomly, for load and
  protocol tests.
- `npm test` (node:test): shared sim determinism, collision, raycast, weapon sim, protocol
  round-trips, map validation, an in-process bot match that must run 60 simulated seconds with
  kills happening and no exceptions.

## 13. Hosting for friends

`npm run play` then share `http://<host>:3000/?room=CODE`. README documents LAN play, running on
a VPS, and tunnelling. A `Dockerfile` is provided. No accounts, no database, no telemetry.
