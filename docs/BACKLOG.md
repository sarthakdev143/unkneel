# UNKNEEL — CTO Product & Engineering Backlog

**Owner / CEO:** Sarthak  
**Prepared:** 2026-12-12  
**Baseline target:** Smooth 60 FPS on weak laptops (Intel HD 4000 at Low quality) while scaling up to crisp, modern visuals on dedicated GPUs.

---

## 1. Anti-Cheat, Fair Play & Server Authority (Top Priority)

### What Is Already Solid (Verified in Code)
- **Authoritative Simulation (`server/matchPlayers.js`, `shared/sim/playerSim.js`):** Server steps all movement, weapons, reloads, damage, and hitreg at 60 Hz; clients never report position, health, hits, or kills.
- **Input Sequence & Speed-Hack Protection (`shared/cmdQueue.js`):** Consecutive `seq` enforcement prevents clients from cherry-picking `(playerId, seq)` spread seeds, and `CMD_CREDIT_MAX` caps sim steps per tick (blocks speed/rapid-fire hacks).
- **Bounded Lag Comp & Spawn Protection (`server/matchPlayers.js`):** Rewind is clamped to `LAG_COMP_MAX_MS` and spawn protection is capped by server wall clock (`SPAWN_PROTECTION_CAP_MS`).
- **Gateway & Schema Validation (`server/gateway.js`, `server/validate.js`, `server/limits.js`):** `maxPayload`, `sameOrigin` check, per-IP socket caps, `ABUSE_REFUSE_MS`, and `SlidingWindow`/`TokenBucket` rate limits.

### Critical & High Gaps to Fix
1. **[CRITICAL] Public Source Exposure (`https://github.com/sarthakdev143/unkneel`):**
   - **Risk:** The repo is currently `PUBLIC`, allowing anyone to clone the full client/server/maps and host modified "god mode" clones.
   - **Status / Decision (CEO):** Kept `PUBLIC` for now to preserve unlimited GitHub Actions minutes. Revisit private repo + selective CI (or toggling visibility only for CI windows, noting commits are visible whenever public).
2. **[HIGH] Wallhack / ESP Exposure (`server/snapshot.js`, `server/pvs.js`):**
   - **Risk:** `sendSnapshots` broadcasts every enemy's exact `(x, y, z, yaw)` to all clients every snapshot tick, even through solid walls. A modified client can render 3D ESP boxes or radar hacks.
   - **Status:** `server/pvs.js` (`canSeePlayer`) is implemented and tested (`tests/server-pvs.test.js`); live culling is wired in `server/snapshot.js`.
3. **[HIGH] Aimbot, Triggerbot & Spinbot Detection (`server/matchPlayers.js`, `server/combat.js`):**
   - **Risk:** `cmd.yaw` and `cmd.pitch` are accepted verbatim without behavioral anomaly detection.
   - **Fix:** Add a lightweight server-side **Anti-Cheat Telemetry & Heuristic Scorer** (`server/anticheat.js`) tracking impossible angular snap-to-hit velocity, spinbot yaw oscillation, and sustained headshot/accuracy outliers; auto-kick/temp-ban confirmed cheaters and log match evidence.
4. **[MEDIUM] Loadout Unlock Bypass (`server/room.js`, `shared/loadouts.js`):**
   - **Risk:** `join` and `setLoadout` call `sanitizeLoadout(loadout)` without checking `conn.identity` unlocked weapons, allowing a modified client to equip locked weapons in non-economy modes.
   - **Fix:** Enforce server-side unlock ownership in `server/room.js` before applying `record.loadout`.
5. **[LOW] Voice Relay Bandwidth Guard (`server/connection.js`, `server/room.js`):**
   - **Risk:** `VOICE_LIMIT` allows 100 frames/s × 8 KB (`VOICE_DATA_MAX_BYTES`), which could be abused to flood teammates with WebRTC relay frames.
   - **Fix:** Tighten per-target voice relay byte budget and drop frames when not in the same match/team.

---

## 2. Performance Metrics, Telemetry & Auto-Suggestions

### 2.1 In-Match Performance HUD & Diagnostics
- **Live telemetry strip (toggleable in Settings -> Video/HUD):** FPS, 1% low / frame-time (ms), ping (ms), jitter, packet loss (%), server tick time, and active draw-call count.
- **Smart auto-downgrade suggestions:** When median frame time exceeds 20 ms (< 50 FPS) for 5+ seconds on Medium/High, show a non-intrusive toast suggesting switching to **Low** or lowering **Render Scale**, with a one-click **Apply** action.
- **Network health icons:** Subtle HUD indicators for high ping (> 120 ms), packet loss, or server tick hitching so players know whether lag is local or network-related.

### 2.2 Engine & Server Profiling
- **Frame-budget breakdown:** Track shadow pass, post-processing, particles, and skinning costs per frame in `engine.js` / `stats.js` to catch regressions early.
- **Server tick watchdog:** Log rooms where `tickMs > 8 ms` (out of 16.6 ms budget) with player/bot counts and active projectiles.

---

## 3. Newbie Onboarding & Interactive Guides

### 3.1 Contextual New-Player Guidance
- **First-3-Matches Guided Tips:** Non-blocking, dismissible micro-hints triggered by real events (e.g., first time holding the bomb, first time entering a Stronghold hill, first time low on ammo, first time downed).
- **Mode Briefing Cards:** 1-line visual goal card during pre-round (Demolition: *Attack — Plant at Site A / Defend — Stop the plant*; Stronghold: *Hold the active zone to score*).
- **Interactive Training Range Walkthrough:** Guided stations in Training (`?offline=1`) for recoil control, ADS/scoping, leaning (`Q`/`E`), vaulting/climbing, and grenade trajectory aiming.
- **Death-screen tactical tips:** Short, helpful tips on the death card for new accounts (e.g., *"Standing still while shooting tightens spread"* or *"Hold Space near crates to climb"*).

---

## 4. Mode-Specific 3D Models & Visuals

### 4.1 Demolition (Valorant-Inspired)
- **3D Bomb / Spike Model:** Replace the basic box with a multi-part tactical device: articulated core, unfolding stabilizers when planted, rotating inner ring, and a pulsing emissive beacon that speeds up in the final 10 seconds.
- **Site A Floor Decals & Boundary Markers:** Crisp painted hazard stripes, corner brackets, and subtle holographic perimeter lines on the authored floor so players immediately know the exact plant zone.
- **Diegetic Plant/Defuse Feedback:** Animated energy tether/holo-progress ring around the planted device while defusing, plus distinct audio-visual pulse on plant start/completion.

### 4.2 Stronghold (COD Mobile Hardpoint-Inspired)
- **3D Zone Perimeter Pillars & Energy Curtains:** Translucent corner pylons and low-profile ground light-beams outlining the active hardpoint.
- **State-Reactive Zone Colouring:**
  - **Neutral / Empty:** Soft amber/white
  - **Held by Team:** Friendly blue-cyan pulse
  - **Held by Enemy:** Hostile red-orange pulse
  - **Contested:** Rapid alternating brass/red pulse + `CONTESTED` HUD indicator
- **Next-Hill Preview:** Dashed perimeter + dimmer holographic beacon during the 10-second rotation warning (`NEXT B IN 10s`), with subtle directional floor chevrons.

---

## 5. Character Movement, Traversal & Parkour

### 5.1 Deterministic Traversal (`shared/sim`)
- **Hold `Space` to Climb / Vault Boxes:** When jumping/moving against waist-to-chest-high crates or ledges, holding `Space` triggers a deterministic mantle/climb state that lifts the player smoothly onto the top surface.
- **Double-`Space` Barrier & Window Vault:** Pressing `Space` twice quickly near low walls, railings, or open windows triggers a fast directional vault *through/over* the obstacle rather than just a vertical jump.
- **Traversal Rules & Fairness:**
  - Costs a small amount of stamina (prevents infinite spam).
  - Server-authoritative in `shared/sim` so client prediction and server hitboxes stay 100% synced.
  - Weapon temporarily lowers or shifts during the mantle/vault window (balanced risk/reward).

---

## 6. Grenades & Tactical Utility Overhaul

### 6.1 Hold-to-Aim Trajectory & Release-to-Throw
- **Live Trajectory Arc:** Holding the grenade/utility key (`G` / `4` / `5`) pulls the pin and renders a smooth predicted 3D arc showing bounce points and the final landing ring.
  - Computed using the exact `shared/sim` projectile physics step so the throw lands *exactly* where the arc predicts.
  - **Cancel throw:** Pressing right-click (ADS) or switching weapons (`1`/`2`/`3`) safely puts the grenade away without throwing.
  - **Cooking / Fuse indicator:** Optional radial fuse ring around the crosshair for frag grenades.
- **Utility Variety:** Tune Smoke (line-of-sight denial on sites), Flashbang (directional blind + ear-ring), Frag (bounces off walls cleanly), and Incendiary/Molotov (area denial for Stronghold hills & bomb defuses).

---

## 7. Graphics, Animations, Emotes & Engaging Audio

### 7.1 Graphics & Visual Polish (Intel HD 4000 Safe)
- **PBR/Material Contrast & Lighting:** Better roughness/metalness separation on weapons and map props, subtle rim lighting on character silhouettes so enemies never blend into dark corners.
- **Combat Juice:** Shell casings ejecting, crisp bullet tracers, surface-aware impact sparks/dust decals, and muzzle flash light-flicker (High/Medium only).

### 7.2 Real Animations & Emotes
- **First-Person & Third-Person Animations:**
  - Weapon inspect animation (`I` or `Y`), tactical sprint tilt, smoother ADS-to-hipfire blends, mantle/vault arm animations, and distinct reload sequences.
  - Third-person upper-body aim pitch, smoother crouch/lean transitions, and landing compression.
- **Emote System:**
  - Quick Emote Wheel (`B` or `T`) with unlockable/default emotes (Salute, Wave, Fist Pump, Inspect/Flex).
  - Playable in **Lobby**, **Post-Match Podium**, **Play of the Match**, and mid-match (locks firing while active, cancels immediately on move/shoot).

### 7.3 Engaging Audio
- **Surface-Aware Footsteps:** Distinct foley for concrete, metal, gravel, wood, and water.
- **Traversal & Utility Foley:** Cloth rustle on vault/mantle, grenade pin-pull click, metallic bounce clinks, and tactical callout stingers.
- **Hype & Feedback Audio:** Subtle multi-kill / headshot / clutch / bomb-plant stingers that reward big plays without cluttering footsteps.

---

## 8. CTO Brainstorm: High-Impact Growth & Retention Ideas

1. **Ranked Mode & Skill Rating (ELO/MMR):** Separate casual Quick Play from Competitive Demolition/Stronghold with seasonal ranks (Bronze -> Apex/Unkneel) and rank badges on the scoreboard.
2. **Killcam & Play of the Match (POTM) Polish:** Slow-motion final-kill / POTM replay with smooth camera tracking and emote/callout support.
3. **Daily & Weekly Contracts / Challenges:** Server-verified objectives (*"Plant 3 bombs"*, *"Hold Stronghold for 60s"*, *"15 headshots"*) that award XP and unlock exclusive weapon camos or emotes.
4. **Party / Squad & Clan Tags:** Persistent 4-player party lobby so friends stay together across Quick Play matches, plus `[TAG]` support.
5. **Custom Crosshair Sharing & Presets:** One-click pro crosshair codes (import/export string) in Settings.
6. **Spectator & Streamer Mode:** Free-cam / player-follow spectator tools for community tournaments + streamer privacy toggle (hides room codes / player names).
7. **Portal Launch Readiness (CrazyGames & Poki):** Complete `docs/PORTALS.md` QA, 2K store covers, and 15–20s high-octane gameplay trailer.

---

## 9. Spectator Mode & Invite Links (CEO Request)

- **Dedicated Spectator Slots & Invite Link:** Allow hosts/players to share a spectator invite link (`?room=<code>&spectate=1`) that joins without occupying a combat slot or affecting team balance/scores.
- **Multi-Camera Director Rig:**
  - **First-Person Follow Cam:** Switch between any living player's eyes (`Q`/`E` or click/number keys).
  - **Third-Person Shoulder / Orbit Cam:** Smooth collision-safe camera orbiting the followed player.
  - **Free-Cam:** WASD + mouse fly-through across the whole map with adjustable speed.
  - **Objective / Site Cam:** Quick-snap cinematic views overlooking Demolition Site A and Stronghold's active hardpoint.
- **Spectator HUD:** Minimal player health/ammo/loadout overlay, killfeed, mini scoreboard, and clean HUD-toggle (`H`) for recording/casting.

---

## 10. End-to-End Mobile Support (CEO Request)

- **Touch Controls & Aim Ergonomics:** Refine virtual thumbstick deadzone/sprint-lock, drag-to-aim sensitivity curve, auto-ADS-fire option, and ergonomic thumb-reachable buttons (jump, crouch/slide, reload, knife, grenade, emote).
- **Responsive Shell & Orientation:** Clean landscape-lock prompt on portrait phones, non-overlapping lobby/loadout/settings/scoreboard layouts down to small landscape phone viewports (`<= 820×400`), and safe-area inset handling (`env(safe-area-inset-*)`).
- **Mobile Stability:** Handle backgrounding/tab-switch gracefully, audio unlock on first touch, and touch-friendly tap targets (`>= 44 px`).

---

## 11. Performance & Device Heating Reduction (CEO Request)

- **Frame-Rate Cap Setting:** Add **30 FPS / 60 FPS / Unlimited** cap in Settings (defaults sensibly on mobile/weak laptops to cut GPU/CPU heat and battery drain).
- **Dynamic Resolution Scaling:** Smoothly step render scale down (`1.0 → 0.85 → 0.7 → 0.55`) when median frame time exceeds budget, keeping phones and Intel HD 4000 laptops cool and fluid.
- **Idle / Menu Throttling:** Cap lobby, loadout, and paused menu rendering to `30 FPS` (and pause 3D background work when tab is hidden).
- **Low-Power / Mobile Preset:** Tighter particle budget, disabled expensive post-processing/bloom passes, lower shadow resolution (or baked-only lighting), and reduced DPR cap (`<= 1.0–1.25` on mobile).
- **Server-Side & GC Efficiency:** Keep hot-path simulation and snapshot building zero-allocation to avoid frame spikes and CPU churn.

---

## 12. Completed Recently (Verified)
- **Spectator Invite Links (`?room=<code>&spectate=1`):** Added `spectate` URL param (`params.js`, `types.js`, `CONTRACT.md`) and `Copy spectator link` button in `screenLobby.js`.
- **Frame-Rate Cap (`fpsCap`: Unlimited / 60 FPS / 30 FPS) + 30 FPS Menu Throttle:** Added `fpsCap` to Graphics Settings (`settings.js`, `settingsModel.js`, `CONTRACT.md`, `app.js`) wired to `createThermalGovernor` so laptops and phones stay cool.
- **Spectator Multi-Cam Director + HUD Cycle Button:** `spectatorCams.js` (`first`, collision-safe `orbit`, `free`, `objective`) wired into `cameraRig.js` and `spectate.js` (`CAM` button).
- **Live Server PVS Anti-Wallhack Default:** `server/index.js` `main()` sets `PVS_CULL=1` by default, enabling `server/pvs.js` occlusion culling in `server/snapshot.js` on all live servers.
- **Post-death replay (killcam) & death camera below-ground fix:** Added `clampAboveGround(pose, ctx.world)` in `client/src/game/cameraRig.js` so neither death camera nor killcam replay can dip below the floor.
- **House door clearance fix:** Raised default door height to `2.4 m`, widened tight `drydock` doors to `1.4–1.5 m`, and moved blocking crate on `sandhaven`.
- **Demolition & Stronghold 3D models & HUD:** Valorant-style Spike with accelerating pulse, COD Mobile Hardpoint-style corner pylons/curtains with reactive colours, task-aware HUD objective cues.
- **Anti-cheat foundation:** `server/anticheat.js` behavioral scorer + `server/pvs.js` anti-wallhack module + grenade trajectory preview (`throwPreview.js` / `throwArc.js`) + double-Space barrier vault (`tryVault`).
- **Buy Menu, Grenade Flow, Room Voice & Profile:** Free Fire Clash Squad-inspired Buy grid, `G` hold-to-aim / release-to-cook / 2nd-press-to-throw, randomized Private Room default map + Room Voice vs Team Voice + Mic On/Off, persisted guest callsigns on Leaderboard, Profile Next Unlock banner, Spike detonation shockwave & unfolding fins, Stronghold zone floor glow + rising scan ring, and framed tactical HUD objective plates.

---

## 13. `GRAVEYARD` Co-op Zombie Survival Mode (CEO Approved)

- **Core Loop:** All human players on Team 1 vs escalating AI Zombie waves on Team 2 in an extreme-dark **Graveyard** map (Chapel, Mausoleum Crypts, Misty Tombstone Yard, Courtyard).
- **Fear & Atmosphere:** Pitch-black fog (`14–18m`), weapon-mounted flashlight that **flickers** when zombies are nearby, 3D horror audio (wind, crows, directional rasps, rising heartbeat under `35 HP` or nearby Sprinters), and thunder flashes during Boss waves.
- **Zombie Archetypes:**
  - **Shambler:** Relentless swarm from fog graves.
  - **Sprinter:** Crouched stalker that shrieks and charges when lit by a flashlight.
  - **Bloater:** Toxic-glowing carrier that explodes into a spore cloud on death.
  - **Phantom:** Near-invisible in fog until revealed by an upgraded UV Floodlight.
  - **Screamer:** Emits disorienting sonic shrieks that attract nearby zombies.
  - **The Undertaker (Every 5th Wave):** Armoured gravekeeper boss with ground-slam shockwave.
- **Vending Machines (Between Waves / Courtyard Risk-Reward):**
  - **UV Floodlight Upgrade:** Bigger, brighter, wider flashlight cone that reveals Phantoms.
  - **Dual Primary ("Overkill"):** Carry two primary weapons simultaneously.
  - **Hydra Rocket Launcher:** Heavy explosive splash launcher.
  - **Tactical Nuke / Graveyard Bomb:** Rare purchase that wipes active zombies with a massive shockwave + `"Tactical Nuke!"` vocal.
  - **Titan Tonic** (`+100 Max HP` + regen), **Overclock Brew** (`+45%` fire rate & `2x` reload), **Phantom Soda** (`+25%` speed), **Hellfire Rounds** (burn DoT), **Cryo Surge** (frost pulse on reload).
- **Co-op Downed / Revive + Action Vocals:** `15s` bleedout timer when knocked, radial revive HUD + teammate beacons through fog, and punchy action/callout vocals (`"I'm down! Need a hand!"`, `"Got you!"`, `"Nuke deployed!"`).
