# UNKNEEL — `GRAVEYARD` Co-op Zombie Survival Specification (A+ Studio Blueprint)

**Status:** Approved Design Spec (Ready for Implementation)  
**Target Mode:** `MODE.ZOMBIES` (`'zombies'`) · **Map:** `graveyard` (`shared/maps/graveyard.js`)  
**Team Structure:** All Human Operators (`Team 1`, 1–6 players co-op) vs. Server-Authoritative AI Horde (`Team 2`)  
**Performance Floor:** `>= 30 FPS` 1%-low on Intel HD 4000 Low Preset (no `backdrop-filter` in HUD, pooled particles, bounded lights)  
**Security Rule:** 100% server-authoritative damage, scrap, vending purchases, revives, and wave progression.

---

## 1. Creative Direction & Fear Engineering
The mode is engineered specifically to trigger **adrenaline and psychological tension**:
1. **Information Deprivation:** Pure extreme-dark moonlight (`fogFar: 16–20 m`) where players see only what their **weapon-mounted flashlight** illuminates.
2. **Audio-First Threat Detection:** You *hear* a Sprinter or Stalker behind you in the fog before you see it.
3. **Forced Risk-Reward:** The Chapel is defensible, **but all Vending Machines stand in the open Courtyard/Crypts**, forcing players to leave safety between or mid-wave.
4. **Co-op Dependency:** Being knocked starts a `15 s` bleedout timer; teammates must sprint into the fog to revive you.

---

## 2. Protocol & Contract Updates (`docs/CONTRACT.md` & `shared/types.js`)
> Remember: `tests/shared-contract.test.js` pins `shared/types.js` verbatim to `docs/CONTRACT.md`. Update both together.

### 2.1 New Constants (`shared/constants.js`)
- `MODE.ZOMBIES = 'zombies'` (`MODE_NAMES.zombies = 'Graveyard'`)
- `ZOMBIE_KIND`: `'shambler' | 'sprinter' | 'bloater' | 'phantom' | 'screamer' | 'undertaker'`
- `PERK_ID`: `'uv_light' | 'overkill' | 'titan_tonic' | 'overclock' | 'phantom_soda' | 'hellfire' | 'cryo_surge'`
- `VENDING_ITEM_ID`: all `PERK_ID`s + `'hydra_rpg' | 'tactical_nuke' | 'mystery_crate' | 'ammo_refill'`
- `PLAYER_LIFE_STATE`: `'alive' | 'downed' | 'dead'`

### 2.2 Wire Additions
- **C2S:**
  - `C2S.VENDING_BUY`: `{ machineId: string, itemId: string }` (server validates proximity `<= 3.0 m`, wave/scrap eligibility, and applies effect)
  - `C2S.REVIVE`: `{ targetId: number, active: boolean }` (server validates proximity `<= 2.5 m`, target `downed`, `3.0 s` hold channel)
- **S2C / Snapshot:**
  - `zombiesState`: `{ wave: number, intermissionMs: number, remaining: number, scrap: number, nukeFlashAt: number }`
  - Per-player snapshot additions: `downed: boolean`, `bleedoutMs: number`, `reviveProgress: number`, `perks: number` (bitmask), `zombieKind?: string`

---

## 3. Map Architecture: `shared/maps/graveyard.js`
A compact, atmospheric `64 m × 64 m` gothic churchyard built for flashlight CQB and kite loops:

| Zone | Gameplay Role | Cover & Traversal |
|---|---|---|
| **Central Chapel** | Primary holdout; 2 barred/vaultable windows + front arch | Vaultable pews (`tryVault`), tight chokepoints |
| **Courtyard Plaza** | High-risk open hub holding **2 Vending Machines** | Low stone fountain + iron fence |
| **Misty Tombstone Yard** | Kite loop with **vaultable headstones** (`0.9 m–1.1 m`) | `tryVault` / `tryClimb` lanes |
| **Mausoleum Crypts** | Pitch-black tight corridors + **1 Vending Machine** | Pillar peek-angles, ambush flanks |
| **Bell Tower Ruins** | High-ground catwalk + **1 Vending Machine (Nuke/Heavy)** | Mantle crates (`Space` hold) |
| **Fog Perimeter Graves** | 8+ server-validated AI spawn points hidden in fog | Out of sight (`> 18 m` from players) |

**Lighting & Fog:**
- Sky/Fog: `#04060a`, exponential fog density tuned so silhouettes vanish past `18 m`.
- Ambient light: dim cool moonlight (`#162033`, low intensity) + **Thunder Flashes** during Boss waves (brief `120 ms` directional flash + distant thunder).

---

## 4. Flashlight System & Dark-World Rendering (`client/src/render/`)
- **Standard Weapon Flashlight:**
  - Attached to local player viewmodel (`SpotLight` on High/Medium; lightweight additive projected cone + point fill on Low/HD 4000 so it stays `>= 30 FPS`).
  - **Proximity Flicker:** When any zombie is within `6.0 m`, flashlight intensity jitters organically (`0.35–1.0`) to spike tension.
- **UV Floodlight Upgrade (Vending Machine):**
  - Widens cone angle (`28° → 48°`), extends range (`18 m → 32 m`), shifts tint to crisp UV-white, and **reveals `Phantom` zombies** (stripping their stealth opacity from `0.12` to `1.0`).

---

## 5. Zombie Archetypes (`server/zombies.js`)

| Archetype | Unlock Wave | HP (Base) | Speed | Special Mechanic & Fear Hook |
|---|---|---|---|---|
| **Shambler** | Wave 1+ | 100 | `3.1 m/s` | Relentless pack swarm; groans in directional 3D audio |
| **Sprinter** | Wave 2+ | 85 | `6.2 m/s` | Low crouch; **shrieks and sprints** the instant a flashlight beam hits it |
| **Bloater** | Wave 3+ | 220 | `2.6 m/s` | Faint toxic-green glow in fog; explodes into spore cloud (`3.5 m` DoT) on death |
| **Phantom** | Wave 4+ | 130 | `4.8 m/s` | Near-invisible (`12%` opacity) in fog until hit by **UV Floodlight** or muzzle flash |
| **Screamer** | Wave 6+ | 150 | `3.4 m/s` | Emits a sonic shriek every `8 s` (subtle HUD distortion + pulls nearby zombies to you) |
| **The Undertaker (Boss)** | Every 5th Wave | 1800+ | `3.8 m/s` | Hulking armoured gravekeeper; heavy footsteps (camera shake) + ground-slam shockwave (`4 m` knockback) |

**Wave Scaling:**
- `count = 6 + wave * 4` (capped active simultaneous zombies at `18` for server/client FPS stability; reserves trickle in as kills happen).
- Scrap rewards: Kill `+25`, Headshot `+40`, Boss Assist/Kill `+250`, Wave Clear `+150`.

---

## 6. Vending Machines, Crazy Power-Ups & Special Weapons

4 glowing physical **Vending Machine** props in the world (`[E]` to open/buy when within `3 m`, or quick-buy radial):

| Item / Perk | Cost (Scrap) | Effect |
|---|---|---|
| **UV Floodlight** | `400` | Bigger, wider, brighter flashlight cone; reveals `Phantom` zombies |
| **Titan Tonic** | `500` | `+100 Max HP` + passive `4 HP/s` regen after `4 s` out of combat |
| **Overclock Brew** | `650` | `+45%` fire rate + `2x` reload speed |
| **Phantom Soda** | `450` | `+25%` move speed + unlimited sprint stamina |
| **Hellfire Rounds** | `750` | Bullets ignite zombies (`15 dmg/s` for `3 s`) + glowing ember sparks in dark |
| **Cryo Surge** | `700` | Reloading emits a `4 m` frost shockwave that slows zombies by `55%` for `3 s` |
| **Overkill (Dual Primary)** | `1200` | Unlocks **2nd Primary weapon slot** (`1` & `2` both hold full primaries; `3` sidearm, `4` knife) |
| **Hydra Rocket Launcher** | `1400` | Heavy explosive RPG (`4` rockets + refillable); `5.5 m` splash radius + ragdoll impulse |
| **Tactical Nuke / Bomb** | `2500` | `3 s` siren countdown → **whiteout flash + shockwave dome wiping all active zombies** + `+500` bonus scrap |
| **Mystery Crate** | `950` | `2 s` spin animation; drops a random high-tier gun (`Bulwark`, `Longbow .338`, `Cinder-12`, or `Hydra RPG`) |

---

## 7. Horror Audio, SFX & Punchy Action Vocals (`client/src/audio/`)
- **Spatial Horror Ambience:** Night wind bed, distant crows, dry twig snaps, directional zombie rasps/growls.
- **Heartbeat & Tension:** Low-pass heartbeat thump ramps up whenever `HP < 35` or a Sprinter/Boss is within `6 m`.
- **Action Vocals (Voice / Radio Callouts):**
  - Downed: `"I'm down! Need a hand!"` / `"Pick me up, quick!"`
  - Reviving / Saved: `"Got you—stay in the fight!"` / `"Back on my feet!"`
  - Power-ups & Wave: `"Overclocked!"`, `"Tactical Nuke incoming!"`, `"Watch the fog—wave inbound!"`, `"Boss sighted!"`
  - Vending Machine jingle + metallic can drop + fizzy drink open foley on purchase.

---

## 8. Knocked / Revive System & Premium Radial GUI (`client/src/ui/hud/`)
- **Downed State (`15 s` Bleedout):**
  - Instead of dying instantly, HP hits `0` → player drops to crawl stance (`0.55 m` eye height, `1.2 m/s` crawl), sidearm still usable!
  - Pulsing red vignette + `DOWNED · 14.2s` tactical plate.
  - **Through-Fog Teammate Beacon:** All living teammates see a glowing pulsing `+ REVIVE` chevron + distance (`12M`) over the downed player.
- **Reviving (`3.0 s` Channel):**
  - Holding `[E]` near a downed teammate displays a **crisp segmented radial/bar Revive Gauge** (`REVIVING KIRA — 2.1s`) for both players.
  - Completed revive restores `50 HP` + `2 s` spawn grace + `"Got you!"` vocal.
- **HUD Strict Rules:**
  - All new CSS (`hudZombies.css`) uses `--bl-*` typography tokens (`type-system.test.js` compliant) and **zero `backdrop-filter`** for Intel HD 4000.

---

## 9. Implementation Order & QA Gate
1. **Milestone 1 — Contracts & Map:** Update `docs/CONTRACT.md` + `shared/types.js` + `shared/constants.js` + `shared/maps/graveyard.js`. Gate: `tests/shared-contract.test.js`, `tests/shared-reach.test.js`.
2. **Milestone 2 — Zombie AI, Waves & Knocked/Revive (`server/zombies.js`):** Server-authoritative spawning, 6 archetypes, `15 s` bleedout + `[E]` revive. Gate: deterministic unit tests for wave scaling, revive bounds, and anti-cheat.
3. **Milestone 3 — Vending Machines, Dual Primary, Hydra RPG & Nuke:** Perk bitmask in `shared/sim/weaponSim.js` + `server/match.js`. Gate: `tests/sim-weapons.test.js` + economy/scrap server validation tests.
4. **Milestone 4 — Flashlight, Horror Audio, Vocals & Radial GUI:** Client lighting, `hudZombies.css`, spatial SFX, and Nuke shockwave. Gate: `tests/type-system.test.js`, `tests/hud-widgets.test.js`, and HD 4000 `>= 30 FPS` 1%-low check.
