# UNKNEEL — `GRAVEYARD` Co-op Zombie Survival: Studio Implementation Playbook

> **Audience:** Any engineer or AI coding agent implementing this mode.  
> **Rule #1 — Do Not Reinvent Existing Systems:** UNKNEEL already has battle-tested `server/revive.js`, `client/src/fx/blasts.js`, `client/src/fx/particles.js`, `shared/maps/builder.js`, and `tests/type-system.test.js`. **Reuse them.**  
> **Rule #2 — Repo Hard Laws (Will Fail CI If Violated):**
> 1. `tests/shared-contract.test.js` pins `shared/types.js` **verbatim** to `docs/CONTRACT.md`. Whenever you change a type in `shared/types.js`, update the matching block in `docs/CONTRACT.md` in the same commit.
> 2. `tests/type-system.test.js` enforces `--bl-font-*`, `--bl-size-*`, `--bl-width-*`, `--bl-weight-*`, `--bl-leading-*` tokens on **all** shell and HUD CSS. **Never write raw `px` or `rem` font sizes.**
> 3. **Zero `backdrop-filter`** in any HUD stylesheet (`client/src/ui/hud/*.css`). Intel HD 4000 drops below 30 FPS if you blur live 3D frames.
> 4. **Zero per-frame DOM or heap allocations** in `client/src/ui/hud/` `update()` loops. Pre-allocate DOM nodes and Three.js geometries/materials once in `create*()`, mutate `.transform` / `.opacity` / `setText` only on change.
> 5. **100% Server Authority:** Never trust client damage, scrap, perk ownership, zombie kills, or revive completion.

---

## 0. Exact File Map (What to Touch vs. What to Reuse)

| Responsibility | Exact File Path | Action |
|---|---|---|
| Mode & Zombie Constants | `shared/constants.js` | Add `MODE.ZOMBIES`, `ZOMBIE_KIND`, `PERK_BIT`, `VENDING_CATALOG` |
| Shared Wire Types | `shared/types.js` + `docs/CONTRACT.md` | Add `zombiesState`, `VendingBuyMsg`, `perks` bitmask, `zombieKind` |
| Weapon & Perk Sim | `shared/weapons.js` + `shared/sim/weaponSim.js` | Add `hydra` RPG, `overkill` 2nd primary slot, `overclock` fire/reload mult |
| Graveyard Map | `shared/maps/graveyard.js` + `shared/maps/index.js` | Register `'graveyard'` using `builder.js` / `shapes.js` |
| Zombie Mode Rules | `server/modes/zombies.js` (new) + `server/modes/index.js` | Wave loop, team-1 co-op vs team-2 AI, scrap & vending validation |
| Zombie AI Brain | `server/zombies.js` (new) + `server/match.js` | 6 zombie archetypes, pathing, flashlight-aggro, Undertaker boss slam |
| Downed / Revive | `server/revive.js` (**REUSE EXISTING**) | Enable `revive: true` for `MODE.ZOMBIES`; zombies down players |
| Flashlight & Dark Fog | `client/src/render/flashlight.js` (new) + `client/src/render/index.js` | Weapon cone light, `<6m` proximity flicker, UV Floodlight upgrade |
| Nuke / Frost / Fire FX | `client/src/fx/zombiesFx.js` (new) + `client/src/fx/blasts.js` | Nuke whiteout + dome + pillar, Cryo ring, Hellfire embers |
| Vending 3D Props | `client/src/entities/vendingMarker.js` (new) | 4 glowing Courtyard/Crypt machines + `[E] BUY` world prompt |
| Horror Audio & Vocals | `client/src/audio/zombieAudio.js` (new) + `client/src/audio/wiring.js` | Spatial rasps, Sprinter shriek, heartbeat `<35 HP`, action vocals |
| Zombies & Revive HUD | `client/src/ui/hud/zombies.js` + `hudZombies.css` | Wave/Scrap/Perks plate, radial Revive gauge, through-fog `+ REVIVE` pin |
| Vending Radial/Modal | `client/src/ui/shell/panelVending.js` + `vending.css` | Clean `--bl-*` tokenized buy board for perks, RPG, Nuke, Mystery Crate |

---

## 1. Constants, Protocol & Contract (`shared/constants.js`, `shared/types.js`, `docs/CONTRACT.md`)

Add to `shared/constants.js`:
```js
export const MODE = Object.freeze({ CLASSIC: 'tdm', DEATHMATCH: 'ffa', DEMOLITION: 'bomb', STRONGHOLD: 'sitehold', ZOMBIES: 'zombies' });
export const MODE_IDS = Object.freeze(['tdm', 'ffa', 'bomb', 'sitehold', 'zombies']);
export const MODE_NAMES = Object.freeze({ tdm: 'Classic', ffa: 'Deathmatch', bomb: 'Demolition', sitehold: 'Stronghold', zombies: 'Graveyard' });

export const ZOMBIE_KIND = Object.freeze({
  SHAMBLER: 'shambler',
  SPRINTER: 'sprinter',
  BLOATER: 'bloater',
  PHANTOM: 'phantom',
  SCREAMER: 'screamer',
  UNDERTAKER: 'undertaker',
});

export const PERK_BIT = Object.freeze({
  UV_LIGHT: 1 << 0,
  OVERKILL: 1 << 1,
  TITAN_TONIC: 1 << 2,
  OVERCLOCK: 1 << 3,
  PHANTOM_SODA: 1 << 4,
  HELLFIRE: 1 << 5,
  CRYO_SURGE: 1 << 6,
});
```
> **Important Quick Play Density Rule:** Keep `QUICK_PLAY_MODES` focused on `'tdm'` (or keep `zombies` in Private Room + selectable modes) unless player concurrency is high, so Quick Play humans are never diluted into empty lobbies.

Add to `C2S` in `shared/constants.js` & `server/validate.js`:
- `C2S.VENDING_BUY`: `{ machineId: string, itemId: string }` — validate `typeof msg.machineId === 'string' && msg.machineId.length <= 24`, same for `itemId`.

Add to `Snapshot` / `MatchInfo` in `shared/types.js` & `docs/CONTRACT.md`:
- `zombies`: `null | { wave: number, intermissionMs: number, remaining: number, scrap: number, nukeAt: number, bossHp: number, bossMaxHp: number }`
- On `PlayerSnapshot`: `perks: number` (bitmask of `PERK_BIT`), `zombieKind: string` (`''` for humans).

---

## 2. Map Blueprint: `shared/maps/graveyard.js`
Use `shared/maps/builder.js` (`solid`, `crate`, `door`, `window`, `ramp`) and **verify with `node --test tests/shared-reach.test.js tests/shared-builder.test.js`**!

### 2.1 Exact Dimensions & Zones (`64 m × 64 m`, `x: -32..32`, `z: -32..32`)
1. **Central Chapel (`x: -8..8, z: -10..6`):**
   - Walls `3.6 m` tall, front double archway (`width: 2.8 m, height: 2.6 m` — never `< 1.3 m` width or `< 2.4 m` height!).
   - 2 side windows (`sill: 1.0 m, openingHeight: 1.4 m`) so players can **double-Space vault** (`tryVault`) out of the Chapel when cornered!
   - 4 stone pews (`height: 0.95 m`) usable as vault/climb cover.
2. **Courtyard Plaza (`x: -10..10, z: 8..22`):**
   - Open moonlit cobble square with a central stone fountain (`radius: 2.2 m, height: 1.0 m`).
   - **Vending Machine #1 (`vending_perks`):** Northeast corner `(7.5, 0, 10.5)`.
   - **Vending Machine #2 (`vending_arsenal`):** Southwest corner `(-7.5, 0, 19.5)`.
3. **Misty Tombstone Yard (`x: -28..-10, z: -18..20`):**
   - 14–18 staggered headstones (`0.9 m × 0.35 m × 1.05 m` — exact `tryVault` height!) + 2 mausoleum pillars for kiting trains of zombies.
4. **Mausoleum Crypts (`x: 10..28, z: -18..18`):**
   - Pitch-black stone corridors (`width: 2.8 m`), pillar peek-angles, and **Vending Machine #3 (`vending_utility`)** at `(20, 0, 0)`.
5. **Bell Tower Ruins (`x: -10..10, z: -28..-12`):**
   - Elevated platform (`y: 2.0 m`) reached via stone ramp + climbable crates (`Space` hold), holding **Vending Machine #4 (`vending_nuke`)** at `(0, 2.0, -24)`.
6. **Fog Perimeter Zombie Spawns:**
   - 10 spawn nodes around `|x| = 29` or `|z| = 29` hidden inside the fog. Server picks spawns `>= 18 m` away from all living players so zombies **never pop in visibly**.

### 2.2 Extreme-Dark Palette & Fog Recipe
- Sky / Fog color: `#030508`
- `THREE.FogExp2(0x030508, 0.085)` — visibility drops to near-zero beyond `18 m`!
- Ambient / Hemisphere light: `0x101828` at `0.22` intensity (cool moonlight silhouette only, pitch black inside Crypts).
- **Boss Wave Thunder:** Every `5` waves (or on Undertaker spawn), pulse a `DirectionalLight` to `1.8` intensity for `90 ms`, then decay to `0` over `220 ms` + play distant thunder.

---

## 3. Fear-Engineered Flashlight (`client/src/render/flashlight.js`)
**HD 4000 Rule:** Never enable shadow maps on the flashlight (`castShadow = false`).
1. **High / Medium Preset:** Attach one `THREE.SpotLight(0xfff4dc, 3.2, 22, Math.PI / 6.5, 0.45, 1.4)` to the camera/weapon rig, aiming along camera forward.
2. **Low Preset (HD 4000 Safe):** Use a cheap `PointLight` at `camera.position + forward * 3.5` (`intensity: 2.0, distance: 14, decay: 1.5`) + an additive soft cone mesh (`MeshBasicMaterial`, `depthWrite: false`, `opacity: 0.08`) so low-end GPUs still get a crisp flashlight beam at `>= 30 FPS`.
3. **Proximity Fear Flicker (Exact Formula):**
   - Compute `minDist` to nearest alive zombie on each frame.
   - If `minDist < 6.0`, compute `threat = 1 - minDist / 6.0`.
   - Modulate intensity with high-frequency deterministic noise: `flicker = (Math.sin(t * 47) * Math.sin(t * 23) > (0.65 - threat * 0.55)) ? 0.25 : 1.0`.
   - Result: Your beam stutters in the dark right before a Sprinter lunges!
4. **UV Floodlight Upgrade (`PERK_BIT.UV_LIGHT`):**
   - Color shifts to `0xd8ecff`, `angle` widens (`Math.PI / 6.5` → `Math.PI / 4.2`), `distance` extends (`22 m` → `34 m`), `intensity` `3.2` → `5.2`.
   - In `remotePlayers.js`, any `Phantom` zombie (`zombieKind === 'phantom'`) renders at `opacity = 0.12` unless inside local player's UV cone (`dot(toZombie, camForward) > cos(24°) && dist < 30`) OR within `2.5 m` of a muzzle flash — then snaps to `opacity = 0.95`!

---

## 4. Six Zombie Archetypes & Server AI (`server/zombies.js`)

Run zombie AI in `Match` tick (`20 Hz` server tick or `60 Hz` movement step). **Cap active simultaneous zombies at `18`**; queue remaining wave count in `reserves` and spawn as active zombies die.

| Kind | HP Formula | Speed | Attack Dmg / Cooldown | AI & Special Behavior |
|---|---|---|---|---|
| `shambler` | `90 + wave * 12` | `3.1 m/s` | `18 / 1.1 s` | Direct path + flank offset (`±1.2 m`) so packs surround rather than single-file |
| `sprinter` | `75 + wave * 8` | `6.2 m/s` | `15 / 0.8 s` | Starts at `2.8 m/s` stalk; when player aims within `18°` & `< 16 m` (lit by flashlight!), emits `sprinter_shriek` event and charges at `6.2 m/s` |
| `bloater` | `200 + wave * 25` | `2.5 m/s` | `25 / 1.4 s` | Emits toxic green aura (`0x44ff66`); on death spawns `3.5 m` toxic cloud (`8 dmg/s` for `4 s`) using `smoke`/blast FX |
| `phantom` | `110 + wave * 15` | `4.9 m/s` | `22 / 1.0 s` | Translucent (`0.12` alpha) unless hit by **UV Floodlight**; circles behind player's facing yaw (`dot < 0`) |
| `screamer` | `140 + wave * 16` | `3.3 m/s` | `12 / 1.2 s` | Every `8.0 s`, triggers `screamer_sonic` event: applies `1.8 s` mild aim-sway/HUD vignette within `14 m` and aggros nearby zombies |
| `undertaker` | `1600 + wave * 320` | `3.7 m/s` | `40 / 1.5 s` | Spawns every 5th wave (`5, 10, 15...`); every `7 s` performs **Grave Slam** (`4.5 m` radius, `30` damage + upward knockback + camera shake) |

**Wave Progression:**
- `totalZombies = 6 + wave * 4`
- `intermissionMs = 12000` (`12 s` between waves with church bell + `"Wave X incoming"` callout; players can also buy mid-wave).
- **No Headshot-Only Immunity, Big Headshot Reward:** Headshots deal `2.2x` damage (`+40` scrap vs `+25` body kill) and trigger crisp skull-crack feedback.

---

## 5. Vending Machines, Perks & Crazy Weapons

### 5.1 Server-Authoritative Vending (`server/modes/zombies.js`)
Define 4 fixed machine coordinates matching `graveyard.js`. On `C2S.VENDING_BUY`:
1. Reject if player is dead/downed or distance to `machineId` `> 3.2 m`.
2. Check player `scrap >= item.cost` and not already owning one-time perk (`(player.perks & item.bit) === 0`).
3. Deduct `scrap`, set perk bit / grant weapon / trigger Nuke, broadcast updated `zombiesState` + play vending jingle!

### 5.2 Exact Weapon & Perk Implementation Details
- **Dual Primary (`PERK_BIT.OVERKILL`):**
  - Extend `PlayerState` in `shared/sim/weaponSim.js` with `slot === 0` (Primary A), `slot === 1` (Primary B when `overkill` bit set, else Sidearm), `slot === 2` (Sidearm), `slot === 3` (Knife) — OR keep `slot 0..2` and store `secondaryPrimaryId` that swaps into slot `1`! Keeping `slot 0/1/2` and letting `Overkill` put a second primary gun into `slot 1` (replacing sidearm, or adding `slot 3` knife) avoids breaking weapon-switch invariants.
- **Overclock Brew (`PERK_BIT.OVERCLOCK`):**
  - In `shared/sim/weaponSim.js`, multiply `fireInterval` by `0.68` (`+45%` fire rate) and `reloadTime` by `0.5` (`2x` reload speed).
- **Hellfire Rounds (`PERK_BIT.HELLFIRE`):**
  - On server hit in `server/combat.js`, attach `{ burnTicks: 180, burnDps: 15, ownerId }` to the hit zombie. Client renders orange ember particles (`client/src/fx/particles.js`) on burning zombies.
- **Cryo Surge (`PERK_BIT.CRYO_SURGE`):**
  - When `reloadStart` fires with `PERK_BIT.CRYO_SURGE`, server applies `3.0 s` `0.45x` speed slow to all zombies within `4.0 m`, and client spawns an expanding cyan ground ring (`client/src/fx/blasts.js`).
- **Hydra Rocket Launcher (`hydra` in `shared/weapons.js`):**
  - Projectile speed `34 m/s`, `1` round mag, `4` reserve, `2.1 s` reload. On impact: `5.5 m` splash radius (`260` center damage falling to `60` at edge), `50%` reduced self-damage so players don't instakill themselves in tight crypts.
- **Tactical Nuke (`tactical_nuke`, `2500` scrap):**
  - Server sets `nukeAt = now + 3000`, plays `nuke_siren` for all players.
  - At `nukeAt`: kills all currently active zombies (deals `9999` damage, credits `+500` scrap to buyer), triggers a `900 ms` whiteout screen fade (`client/src/ui/hud/`), and spawns a massive expanding `SphereGeometry` shockwave + vertical energy pillar (`client/src/fx/zombiesFx.js`).

---

## 6. Knocked / Downed, Revive & Horror Audio/Vocals

### 6.1 Reuse `server/revive.js`!
- Set `revive: true` for `MODE.ZOMBIES`.
- **Difference from PvP:** In `ZOMBIES`, players can be revived **unlimited times** across waves (do not lock after 1st revive per match — reset `revivedThisLife` on each revive or wave clear), and `DOWNED_BLEED_MS = 15000` (`15 s`).
- While downed, player moves at `1.2 m/s` crawl speed (`eyeHeight = 0.55 m`) and can still fire their sidearm!

### 6.2 Action Vocals & Horror Audio (`client/src/audio/zombieAudio.js`)
- **Spatial Ambience:** Loop low wind bed + occasional randomized crow/twig pan (`StereoPannerNode`) at low gain so headphones feel eerie.
- **Heartbeat System:** Single pooled `OscillatorNode` (`48 Hz` thump) or heartbeat sample triggered on interval: `900 ms` at `HP < 35`, accelerating to `420 ms` when a Sprinter/Undertaker is `< 5 m`.
- **Action Vocals (Play with `speechSynthesis` radio-filtered fallback OR recorded `.ogg`/`.wav` clips in `sampleFiles.js` — never crash headless Node tests where `window.speechSynthesis` is undefined!):**
  - On downed: `"I'm down! Need a hand!"`
  - On revive start/complete: `"Got you—stay in the fight!"` / `"Back on my feet!"`
  - On Nuke purchase: `"Tactical Nuke incoming!"`
  - On Boss wave: `"The Undertaker is here—watch the fog!"`
  - On Overclock / Mystery Crate: `"Overclocked!"` / `"Jackpot!"`

---

## 7. Premium Radial & Segmented GUI (`client/src/ui/hud/zombies.js`, `hudZombies.css`)
- **CSS Rules:** Only `--bl-*` typography tokens (`--bl-size-label`, `--bl-size-item`, `--bl-width-num`), **no `backdrop-filter`**, animate only `transform` and `opacity`.
- **Widgets:**
  1. **Wave & Scrap Plate (Top-Left/Under Compass):** Dark `rgba(10, 12, 16, 0.78)` plate with `2px` crimson/brass top accent: `WAVE 04 · 14 REMAINING` + `$ 1,450 SCRAP`.
  2. **Active Perks Strip (Bottom-Left above Health):** Crisp SVG badge icons for each active `PERK_BIT` (Titan, Overclock, UV, Hellfire, Cryo, Overkill).
  3. **Downed / Revive Radial Gauge (Center-Bottom):** When downed or reviving a teammate (`[E]`), show a crisp segmented progress bar + countdown (`REVIVING KIRA · 2.1s` or `BLEEDOUT · 13.4s`).
  4. **Through-Fog `+ REVIVE` Beacon:** Projected 2D screen marker (`x, y` via `camera.project`, hidden behind camera) showing pulsing red `+ REVIVE · 9M` over any downed teammate so you can sprint straight to them in pitch-black fog.

---

## 8. Cross-Mode Studio Polish (Outside Graveyard Mode)

> These upgrades apply across **Classic**, **Demolition**, and **Stronghold** (reusing the same radial HUD, audio, and FX primitives).

### 8.1 Demolition & Stronghold 3D/Animation Upgrades
- **Demolition (`client/src/entities/bombMarker.js`, `client/src/fx/blasts.js`):**
  - **Planting & Defusing Diegetic FX:** While `bomb.defuseBy > 0`, emit animated electrical spark bursts (`client/src/fx/particles.js`) and a glowing cyan tether ring around the Spike; while planting, animate the Spike unfolding from compact cylinder to armed tripod.
  - **Site A Holographic Zone:** Ground hazard-chevron decal texture at `mapDef.sites[0]` + pulsing corner beacons.
  - **Detonation Polish:** Multi-stage blast (bright core flash + shockwave dome + rising ember particles + subtle `180 ms` camera trauma shake).
- **Stronghold (`client/src/entities/siteMarker.js`, `client/src/ui/hud/site.js`):**
  - **3D Zone Polish:** Add animated directional floor chevrons pointing to the next hill during the `10 s` relocation warning (`inRelocation === true`), plus brighter vertical corner light-beams that shift smoothly between Neutral Amber, Friendly Cyan, Enemy Red, and Contested Pulse.

### 8.2 Premium Radial GUI (Knocked, Reviving, Planting, Defusing — All Modes)
- Replace flat linear progress bars during high-tension channels (`planting`, `defusing`, `reviving`, `downed`) with a **high-contrast SVG radial arc + segmented tactical plate** (`client/src/ui/hud/objective.js`, `hudBomb.css`, `hudZombies.css`):
  - Strictly `--bl-*` tokens, **zero `backdrop-filter`**, animate `stroke-dashoffset` / `transform` only.
  - Show clear action keybind & time remaining (`DEFUSING · 2.4s`, `REVIVING · 1.8s`, `BLEEDOUT · 11.2s`).

### 8.3 Punchy Action Vocals & Radio Callouts (All Modes)
- Extend `client/src/audio/wiring.js` + `sampleFiles.js` (or `speechSynthesis` radio-filtered fallback, guarded for headless Node tests):
  - **Knocked / Revive:** `"I'm down! Need a hand!"`, `"Got you—back in the fight!"`
  - **Demolition:** `"Spike planted!"`, `"They're defusing!"`, `"Defuse complete!"`
  - **Stronghold:** `"Zone secured!"`, `"Zone contested—push in!"`, `"New hardpoint in 10!"`
  - **Multi-kill / Streaks:** Louder punchy stingers + callouts at `2, 3, 4, 5+` rapid kills.

### 8.4 Player Retention & Addiction Loop (`server/accounts/`, `client/src/ui/shell/panelProfile.js`)
- **3-Match Mystery Supply Drop:** Every 3 counted matches (or daily streak milestone), roll an animated Supply Drop granting an early camo, player card, or title unlock.
- **Weapon Mastery Badges:** Track per-weapon milestones (`50 / 150 / 500` kills in `weapon_kills`) unlocking weapon-specific titles/gold badges.

---

## 9. 3D Visuals, Scoreboard, Mobile Touch & Anti-Cheat Compatibility

### 9.1 Ultra-Realistic PBR Zombie Models & Animations (No Ugly Single-Color Silhouettes)
Never use flat single-color silhouettes or neon cartoon glows. Build zombies using **procedural multi-layer PBR canvas textures** (necrotic skin albedo + grime/wound normal & roughness maps + torn tactical/civilian clothing) baked once at load, paired with distinct anatomical poses and skeletal motion:
- `shambler`: Pale necrotic skin texture with dried bloodstains & torn workwear; asymmetric limping gait, head tilted `22°`, outstretched reaching arms.
- `sprinter`: Gaunt dark-veined skin + ragged clothes; predatory low-forward sprint lean, frantic arm stride, subtle wet eye specular catchlight (not neon spheres).
- `bloater`: Swollen asymmetric torso with mottled diseased tissue & wet-sheen (`roughness: 0.25`) PBR texture; heavy lumbering sway, realistic billowing spore-mist burst on death.
- `phantom`: Tattered charcoal-hooded stalker that blends naturally into real darkness/fog until revealed by your flashlight beam (real shadow/fog concealment, not cheap neon transparency).
- `screamer`: Emaciated frame in torn rags; head snaps violently backward with jaw-open posture during sonic shriek.
- `undertaker`: `1.45x` hulking gravekeeper in weathered iron shoulder plates & stained leather coat, carrying a heavy rusted shovel/axe and a warm-amber flickering oil lantern.

### 9.2 Scoreboard, Post-Match & Mobile Touch
- **Scoreboard (`client/src/ui/hud/scoreboard.js`):** In `MODE.ZOMBIES`, display a single **Survivors (Team 1)** table (`Kills · Headshots · Revives · Scrap`) and hide Team 2 AI zombie rows.
- **Post-Match (`screenPostmatch.js`):** Show `WAVE REACHED`, `SURVIVAL TIME`, `ZOMBIES ELIMINATED`, and `REVIVES`, awarding XP scaled by wave reached.
- **Mobile Touch:** Show a context-sensitive `[REVIVE]` / `[VENDING]` touch button (`>= 44 px` target) whenever within `2.5 m` of a downed teammate or `3.2 m` of a Vending Machine.

### 9.3 Anti-Cheat & PVS Compatibility (Critical!)
- **`server/anticheat.js`:** Multiply allowed max fire-rate & move-speed ceilings by the player's active `PERK_BIT.OVERCLOCK` (`1.47x` fire rate) and `PERK_BIT.PHANTOM_SODA` (`1.25x` speed) so legitimate perked players are **never** false-flagged!
- **`server/pvs.js`:** In `MODE.ZOMBIES`, cull any zombie entity `> 22 m` away from the player (beyond the `#030508` fog wall) so wallhack clients cannot see spawn graves in the fog.

---

## 10. Exact 12-Step Execution Order (For Implementation Agent)
1. Update `docs/CONTRACT.md` + `shared/types.js` + `shared/constants.js` + `server/validate.js` → run `tests/shared-contract.test.js`.
2. Build `shared/maps/graveyard.js` + register in `shared/maps/index.js` → run `tests/shared-reach.test.js tests/shared-builder.test.js`.
3. Add `hydra` RPG + `PERK_BIT` modifiers (`OVERCLOCK`, `OVERKILL`, `PHANTOM_SODA`) to `shared/weapons.js` & `shared/sim/weaponSim.js` → run `tests/sim-weapons.test.js tests/sim-movement.test.js`.
4. Implement `server/modes/zombies.js` & `server/zombies.js` (6 archetypes, waves, scrap, vending validation) + wire `server/revive.js` unlimited revives.
5. Update `server/anticheat.js` (perk ceilings) & `server/pvs.js` (`22 m` fog cull) → run `tests/server-anticheat.test.js tests/server-pvs.test.js`.
6. Build `client/src/render/flashlight.js` (proximity flicker + UV Floodlight) & `client/src/entities/vendingMarker.js`.
7. Update `client/src/entities/remotePlayers.js` for the 6 zombie silhouettes & `Phantom` UV reveal.
8. Add Nuke shockwave/whiteout, Cryo ring, Bloater spore cloud & Hellfire embers in `client/src/fx/zombiesFx.js` + `blasts.js`.
9. Upgrade Demolition (`bombMarker.js` sparks/unfolding/embers) & Stronghold (`siteMarker.js` relocation chevrons).
10. Build `client/src/audio/zombieAudio.js` & extend `wiring.js` (spatial rasps, heartbeat, action vocals across all modes).
11. Build `client/src/ui/hud/zombies.js`, `hudZombies.css`, radial action gauges (`objective.js`, `hudBomb.css`), `panelVending.js` (`vending.css`), and scoreboard/mobile touch hooks → run `tests/type-system.test.js tests/hud-widgets.test.js tests/uishell-frame-fit.test.js`.
12. Add 3-Match Mystery Supply Drop & Weapon Mastery badges in `server/accounts/` & `panelProfile.js`, then run `npm run build` and verify `>= 30 FPS` 1%-low on Low preset.

---

## 11. Whole-Game Bug Fixes, Gunplay Realism, Crawling & AAA Roadmap

### 11.1 Critical Gameplay Bugs to Fix
1. **Enemies Randomly Disappearing (`server/pvs.js`):**
   - **Root Cause:** Strict single-ray PVS occlusion culling drops an enemy player the instant their center ray grazes a crate/doorframe.
   - **Fix:** Check multi-point visibility (head, left/right shoulders, feet) with `+1.2 m` bounding padding AND add a `180 ms` linger hysteresis before culling an enemy that just stepped behind cover. Enemies never pop out mid-peek, while cross-map wallhacks remain blocked.
2. **Map & Team Bias (`Drydock` & `Crown`):**
   - **Map Rotation (`server/roomManager.js`):** Replace fixed `defaultMapId()` start with a shuffled/random map index across all 7 selectable maps (`drydock`, `sandhaven`, `railyard`, `cordon`, `bluestone`, `foundry`, `beacon`) on server boot and Quick Play room creation.
   - **Team Assignment (`server/room.js`):** Randomize initial team (`Crown` vs `Unbowed`) for solo players when teams are tied (`50/50` coin flip instead of always placing the first human on `Crown`).

### 11.2 Realistic Gunplay, Recoil Differentiation & Combat Juice
- **Distinct Per-Weapon Recoil & Handling (`shared/weapons.js`, `shared/sim/weaponSim.js`):**
  - Give every weapon class a unique recoil signature instead of uniform kick:
    - **SMGs (`Vesper-9`, `Mantis .45`):** Fast fire rate, low vertical climb, snappy horizontal jitter, rapid ADS.
    - **Rifles (`KR-7`, `Warden-H`):** Distinct 3-shot burst climb followed by controllable horizontal drift.
    - **Shotguns (`Hammer-12`, `Cinder-12`):** Heavy camera punch + upward kick + tight pellet spread in ADS.
    - **Snipers (`Longbow .338`, `Meridian .300`):** Scope sway while standing, heavy bolt-cycle kick, crisp recovery.
    - **LMG (`Bulwark`):** Sustained-fire climb that stabilizes slightly after round 6.
- **First-Person Feel & Smoothness (`client/src/view/`, `client/src/fx/`):**
  - Weapon inspect (`I` / `Y`), subtle strafe/sprint tilt, landing compression dip, ejected brass shells (`shells.js`), surface-aware impact sparks/dust (`decals.js`), and rim-lit enemy silhouettes so players never disappear into dark corners.
  - **Dynamic Resolution Scaling:** Step render scale (`1.0 → 0.85 → 0.70`) automatically when frame time exceeds budget to keep Intel HD 4000 & mobile smooth and cool.

### 11.3 Crawling When Knocked (All Modes with Revive)
- Update `shared/sim/movement.js` & `server/revive.js` so `PlayerState.downed` allows **crawling at `1.2 m/s`** (`eyeHeight = 0.55 m`, crouch/prone collision hull) instead of locking the player in place!
- Downed players can crawl behind cover toward teammates and still fire their sidearm while bleeding out (`15 s`).
- Update `client/src/entities/remotePlayers.js` to render a clear prone/crawling 3rd-person pose when `downed === true`.

### 11.4 Scalable Ultra-Realistic Graphics (Low-End Laptops to High-End PCs — All Modes)
Every mode (Classic, Demolition, Stronghold, Graveyard) should look gritty, grounded, and tactile while scaling cleanly across hardware:
- **High / Ultra Preset (Dedicated GPUs):**
  - `PCFSoftShadowMap` directional shadows, ACES Filmic tone mapping, crisp PBR metalness/roughness separation on gun receivers & wet concrete/steel, dynamic muzzle-flash point lights, real `SpotLight` weapon flashlight, high-density brass shells + surface-aware sparks/concrete dust/wood splinters.
- **Low / Intel HD 4000 / Mobile Preset (`>= 30 FPS` 1%-low Floor):**
  - Baked lightmaps + high-contrast normal/roughness textures (preserves gritty realism without expensive real-time shadow passes), pooled particle cap, automatic dynamic resolution scaling (`1.0 → 0.85 → 0.70`), `30/60 FPS` thermal governor, zero `backdrop-filter` in HUD.

### 11.5 Additional AAA Systems (Fully Specified)
- **3D Tactical Ping System (`Middle Mouse` / `Z`):** Raycasts from camera to world surface; broadcasts `C2S.PING { x, y, z, kind }` (`'enemy' | 'defend' | 'revive' | 'loot'`). Teammates see a crisp 3D projected icon + distance (`18M`) for `6 s` with a subtle radio chirp.
- **Killcam & Play of the Match Polish:** `3.5 s` slow-motion (`0.65x` playback) final-kill / multi-kill replay with clean operator card banner (`PLAY OF THE MATCH · KIRA · TRIPLE KILL`).
- **Surface-Aware Footsteps & Foley (`client/src/audio/`):** Tag map solids with material surface (`concrete`, `metal`, `gravel`, `wood`) so footsteps, bullet impacts, and shell casings sound physically grounded.
- **Animated Supply Drop & Mastery (`panelProfile.js`):** 3-match milestone crate reveal animation + per-weapon `50 / 150 / 500` kill mastery badges.

---

## 12. Milestone & Verification Gate (Run After Each Step)
1. **Contract & Map:** `node --test tests/shared-contract.test.js tests/shared-reach.test.js tests/shared-builder.test.js`
2. **Sim & Weapons:** `node --test tests/sim-weapons.test.js tests/sim-movement.test.js`
3. **Security & Anti-Cheat:** `node --test tests/server-anticheat.test.js tests/server-pvs.test.js`
4. **UI & Type System:** `node --test tests/type-system.test.js tests/hud-widgets.test.js tests/uishell-frame-fit.test.js`
5. **Objective & Marker Integrity:** `node --test tests/objective-markers.test.js tests/bomb-legibility.test.js`
6. **Live Build & Smoke:** `npm run build` (must stay `< 1,500` total dist files and `>= 30 FPS` 1%-low on Low preset).
