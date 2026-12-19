# GRAVEYARD-REBUILD — "The Ultimate Revolt" wave: from-scratch rebuild brief

Status: **brief only.** No code, map file, or git in scope. Implementation
builds from this file without inventing decisions; numbers are measured
(cited) or DECISIONs. Branch: `fix/m15-acceptance-tests`. Replaces
`shared/maps/graveyard.js`; mode in `server/modes/zombies.js`, horde in
`server/zombies.js`. Not a recycle of the current map.

## 0. Why the current map is rejected (measured)

Built-`MapDef` census (matches CRITIQUE §23 exactly; ledger §23: "recompute
EXACTLY"): **88 solids (86 world), 2 props, 0 decals, 11 lights, 8 openings
(6d/2w), 5 zones, 2 cinematic shots, 64×64 m** — vs Drydock 1,209 solids,
347 props, 413 decals. Three functional failures (CRITIQUE §12.1–12.3,
re-verified in source):

1. **Boss taller than its doors.** `server/zombies.js:23` undertaker
   `half 0.51` (1.02 m wide), `height 2.61`; every Graveyard door
   `head: 2.6` (`graveyard.js:33,67-69`). 2.61 > 2.60: wave-5 boss cannot
   enter chapel or crypts; survivors cheese it indoors.
2. **Crawlspace that routes zombies.** `graveyard.js:81`
   `b.floor([-6,-27],[6,-20],2,…)` (0.3 thick) → underside y=1.70 <
   `HULL_STAND 1.80` (`shared/constants.js:298`). Nav marks 84 m²
   `!NODE.STAND`, but `stepActor()` (`server/zombies.js:320-422`) ignores
   `route.wantCrouch`: zombies path in and wedge; crouched survivors are
   unreachable.
3. **Entombed lights.** `graveyard.js:60-63`: lanterns at `[-26,2.6,18]`,
   `[-14,2.6,18]` dead-centre inside solid 0.8×3.0×0.8 m pillars. 2 of 11
   lights emit from inside stone.

Mode failures this brief also fixes (§3.15, §3.25, §14.14): reserves fixed
`6+4*wave` with no party factor and bots banned, so solo faces the
4-survivor horde alone and one down = wipe; director hardcoded to bravo
spawns + ±29 fallback ring; zombie audio all placeholder (one `amb:creak`
rasp pitch-shifted per kind; nuke and Hydra hit both `explosion:frag`).

Ledger correction (§23 wins over CRITIQUE prose): generic `validateMap`,
`spawnReachability()` and `tests/map-spawn-facing.test.js` *do* pass on
Graveyard — they test the human hull, which is why failures 1–3 pass them.
The real gap: no `tests/map-graveyard-*.test.js` exists, and no test runs
at boss hull. §6 closes both.

## 1. Reference analysis: Phasmophobia-style design, translated honestly

### 1.1 What the reference does (composition)

Phasmophobia's small maps (Tanglewood, Edgefield, Ridgeview, Camp Woodwind;
Sunny Meadows is the large exception) share: **grounded 1:1 domestic scale**
— one house, one fence, one gate, legible in one mental model;
**one hero interior** of named small rooms (3–5 m) on a short hall loop,
storytelling-dense (photos, clutter, cursed objects); **fenced perimeter**
as the only boundary, van/gate as safe frame; **darkness + sparse
practicals** (porch lamp, hallway bulb, TV, candle) with the player's
flashlight as the key; **audio landmarks** (floorboard creaks by material,
EMF, breathing) doing wayfinding; **hiding loops, never traps** — every
hiding spot (closet, bathroom) has an exit not requiring passing the ghost;
tension from time pressure inside one small place, not distance travelled.

### 1.2 Translation into this engine (box-builder vocabulary)

Binding facts (AGENTS.md rules 2/4; CONTRACT 5.6; `shared/maps/builder.js:1-7`;
CRITIQUE §3.21): **all collision is axis-aligned boxes** — `b.wall/box/floor/
roof/ramp/stairs` only; nothing angled; colliding props yaw in 90° steps
only (`builder.js:597-601`); non-collide props (`bush`, `sign_board`,
`kit_wall_lamp`) may yaw freely. **114-prop catalogue** (`shared/props.js`)
is the freeform budget; anything absent (tombstone, cross, casket) is
authored thin boxes/trims. Surfaces are a fixed catalogue
(`shared/materials.js`); footstep audio keys off solid surface, so surface
choice is audio design. **Low preset reality** (§3.20; `render/quality.js:19-24`;
`render/index.js:366`): low = 1 static + 1 dynamic slot, shadows **off**
(`presetName !== 'low'`); medium 4 static, high/ultra 6; maps author ≤16
(`MAP_MAX_LIGHTS`, `constants.js:761`). Phasmophobia's darkness therefore
translates to **moonlight key + ambient carry the scene; practicals are
garnish low discards**. No dynamic ghost AI: zombies are nav actors vs
nearest standing survivor (`server/zombies.js:146-167`) with per-kind
specials; "hiding" = distance/LOS-break from spawn eligibility + replan,
not stealth states.

Transfers: small grounded scale, fence+gate frame, one hero interior,
storytelling dressing, sparse practicals over readable moonlight, per-zone/
surface audio landmarks, ≥2-exit loops. Does not transfer (§7): freeform
architecture, doors/destructibles, flashlight-cone gameplay, physics
clutter, crawlspace/attic hiding, ghost-phase AI.

## 2. Layout plan

DECISION G-1: keep 64×64 bounds, replace all geometry inside.
`b.bounds([-32,-0.5,-32],[32,14,32])`, granite perimeter h4.5 t0.6
(`b.perimeter` + `seal()`). 4-player mode (`maxPlayersFor=4`) needs density,
not Drydock's 106×86. Zones tile the bounds (validity-pinned, §6):

| zone id | name | x | z | contents |
|---|---|---|---|---|
| `mausoleum` | MAUSOLEUM | −32..−14 | −32..−16 | NW crypt interior |
| `bell` | BELL RUINS | −14..14 | −32..−16 | terrace y=2.0, boss arena |
| `keeper` | KEEPER'S HUT | 14..32 | −32..−16 | NE hut + shed |
| `tombs` | TOMBSTONE FIELD | −32..−12 | −16..10 | west stone field |
| `chapel` | CHAPEL | −12..12 | −16..10 | hero building |
| `crypts` | CRYPTS | 12..32 | −16..10 | east twin halls |
| `courtyard` | COURTYARD | −32..32 | 10..22 | fountain, vending×2 |
| `gate` | GATE | −32..32 | 22..32 | gate, survivor spawn |

```
      x=-32       -14 -12  0  12 14        x=32
z=-32 ┌───────────┬──────────────┬────────────┐
      │MAUSOLEUM  │ BELL TERRACE │ KEEPER HUT │
z=-16 ├───────────┼──────────────┼────────────┤
      │ TOMBSTONE │   CHAPEL     │  CRYPTS    │
z=10  ├───────────┴──────────────┴────────────┤
      │ COURTYARD fountain·cart·vending×2     │
z=22  ├───────────────────────────────────────┤
      │ GATE gates S · survivor spawn         │
z=32  └───────────────────────────────────────┘
```

### 2.1 Structures (authoring coordinates; all ≥2 m inside edges)

Stone walls h5.2 t0.3 `granite_block`, roofs at wall top; crypts h3.4; hut
h3.0 `wood_planks`. Doors per §3.1 rule unless noted.

- **Chapel** x−9..9, z−13..7 (hero interior, clear h4.9, roof slab 5.2).
  South main door w2.8 head2.6; W/E doors w1.8 head2.5 at z−3; barred
  windows E/W w1.6 sill1.4 head3.0 `clip:true` + bar trims (shots pass,
  bodies don't — reads visually, §3.21 window language). Aisle ≥3 m clear;
  bench blocks (3.0×0.45×0.95 at x±4.5, tops clipped §2.6), altar block
  1.3 m north (mantle-only), `bench` prop ×2, candelabrum trims. North
  wall solid: 3-door loop, never a dead end.
- **Mausoleum** x−29..−17, z−29..−19 (clear 11.4×9.4). Doors south
  (w2.2 head2.6) x−23, east (w2.2 head2.6) z−24. Two sarcophagus blocks
  (2.2×1.0×0.9, tops clipped) in L; `shelf_rack`×2 north wall.
- **Crypts** x14..29, z−13..7, centre wall x21.5, roofs 3.4. Doors w2.2
  head2.6: W hall west wall z−3,z3; centre wall z−3; E hall east wall
  z−3,z3; south porch doors w2.0×2 at z7. Sarcophagus row per hall
  (2.0×0.9×0.8, clipped) + `locker_row`×1/hall. Figure-of-eight loop.
- **Keeper's hut** x18..28, z−27..−19, wood, roof 3.0. Front room
  (`desk`, `shelf_rack`, `locker_row`), back room (`table`,
  `kit_trash_can`); south + west doors w1.8 head2.5. Shed x29..31.5,
  z−24..−20 open east, sight-trim roof 2.6, `dumpster`+`generator` inside.
  Yard: `sandbag_wall`×2, crates, `barrel`×3.
- **Bell terrace (boss arena)** x−10..10, z−28..−18, **solid mound top
  y=2.0** (`b.box([-10,0,-28],[10,2,-18])` under slab — no underneath,
  §3.3). Ramps w3.2 rise2.0: west from x−13 rising +x, east mirrored.
  Pillars 0.8×2.6×0.8 at (±6,−24),(±6,−20); `dead_tree`, `rubble_pile`×2.
  Nuke cabinet on terrace (§2.4).
- **Tombstone field** x−30..−13, z−13..8: ~44 stones (0.9×0.18×0.75–1.3
  `granite`, varied tint) in rows z≈−9,−3,3,7; gaps ≥1.6 m in-row, ≥2.4 m
  between rows (§3.2); crosses (upright+arm boxes) at (−24,−4),(−17,5);
  `dead_tree`×3, `bush`×10 non-collide; no stone within 1.5 m of a lane.
- **Courtyard** z10..22: `fountain` prop (0,16) (catalogue 3.6², rim 0.55
  + centre 1.5 — replaces old hand boxes), `crate_wood_l` stack W,
  `sandbag_wall`×2 E, `jersey_barrier`×1 SE baffle, `bench`×2.
- **Gate** z22..32: pillars 1.0×4.5×1.0 at x±3.2 on south wall, closed
  `fence_metal` span x−3..3 (solid <2.0, trim above; `seal()` guarantees
  bounds), wall stubs x±5..±8, `power_pole` (−14,24) + `cable()` to hut
  (dressing only, zero nav cost).

### 2.2 Verticality (one legal beat)

DECISION V-1: only raised walkable surface is the terrace, solid to
ground. No `b.floor()` over walkable voids anywhere; hut porch slabs
(y0.15) are the sole exception and are rim-blocked for nav (§3.3).
Terrace height is forced: `VENDING_MACHINES` pins `vending_nuke` at
`[0,2,-24]` (`constants.js:177`) — top y=2.0 exactly, zero server-table
change (DECISION V-2). No gallery, roof access, or perch >1.3 m.

### 2.3 Spawns, vending, lanes

**Survivors (`alpha`):** 8 in gate band, rows z24/z28, x∈{−6,−2,2,6}, y0,
back row yaw 0 (north), front row ±20° fan. No spawn sees another zone
interior (§6 spawn-safety).
**Director anchors (`bravo`=16, 2/zone; §4.4 rationale):** mausoleum
(−28,−28),(−18,−20); bell terrace (−8,−26)y2,(8,−26)y2; keeper
(20,−29),(29,−21); tombs (−28,−6),(−15,6); chapel (−7,−11),(7,5);
crypts (16,−11),(27,5); courtyard (−26,12),(26,20); gate (−28,29),(28,29).
**FFA:** 8 alpha + first 8 bravo (authored explicitly; catalogue needs ≥16).
**Vending (anchors KEPT, V-2):** cabinets `offset` behind anchor, ≥3.2 m
clear pad in front (buy check: 3.2 m + eye-line, `modes/zombies.js:510-511`):
perks (7.5,0,10.5)→box[8.3,0,9.95]..[9.4,2.1,11.05]; arsenal
(−7.5,0,19.5)→[−9.4,0,18.95]..[−8.3,2.1,20.05]; utility (20,0,0)→
[20.8,0,−0.55]..[21.9,2.1,0.55] (crypts centre wall, E side); nuke
(0,2,−24)→[−.55,2,−24.8]..[.55,4.1,−23.7] (terrace, between pillars).
**Lanes:** perimeter lane (2 m, full loop, boss-wide); gate avenue
(z22→10, x−3..3); courtyard ring around fountain (x±2..±10, z12..20);
chapel 3-door loop; crypt figure-of-eight; terrace loop (lane→W ramp→
terrace→E ramp→lane); tombstone weave (row gaps §2.1). Loop rule:
**every interior ≥2 exits not sharing a door cell** (tested §6).

### 2.4 Sightlines + cover

DECISION S-1: **max clear line 28 m** (eye 1.62 → target 1.4, grid-sampled
§6). Longest is gate avenue: gate z28 → fountain z16 (centre piece cuts it)
→ chapel door z7 ≈21 m open, 28 m frame-to-frame. Elsewhere: tomb rows cut
west ≤12 m; crypt centre wall caps at 15 m; terrace pillars ≤14 m diagonals;
interiors room-scale ≤11 m. No spawn→anchor LOS ≤22 m (director seen-range,
`modes/zombies.js:89`). Midnight grade, re-measured in phase (c) (mean luma
and near-black share over the 8 zone centres, low preset, pointer parked;
`fogDensity 0.009`, `exposure 1.3` unchanged): at `sunIntensity 1.4,
ambientIntensity 0.7` the courtyard read 13.1 / 46%; at 0.5 it read 9.6 /
52.5% (too dark: the shaded wall and ground went to black); at `sunIntensity
2.0, ambientIntensity 0.7` every zone reads better (courtyard 18.6 / 34.7%,
others 26-34) and the sky fill stays under CONTRACT's 0.36 of the sun
(0.35). The moonlight was raised, not the fill.
Cover discipline: 0.5–1.6 m solids are cover; standable tops (benches,
sarcophagi, altar) get `b.clip()` from top to +0.6 (jump apex ≈1.03 m —
unclipped 0.95 m block is a perch). No authored 0.9–1.7 m gap a zombie can
path into but not through.

## 3. Hard constraints (each is a §6 test gate)

### 3.1 Boss fit — DECISION B-1: resize boss AND raise doors

Door height alone insufficient: nav is human-hull (0.69×1.80,
`server/bots/nav/build.js:27-29`), so the 1.02 m boss routes through gaps
its `moveBox` (`half`) cannot pass and wedges. Resize in `server/zombies.js`
KIND_STATS (`scale` follows so model=hitbox=collision — a 2.61 m model on a
2.20 m collider lets bullets through its visual head):

| kind | half now→DECIDED | height now→DECIDED | width |
|---|---|---|---:|
| shambler/sprinter/phantom/screamer | 0.35→0.35 | 1.8→1.8 | 0.70 |
| bloater | 0.50→**0.42** | 1.8→1.8 | 0.84 |
| undertaker | 0.51→**0.42** | 2.61→**2.20**, scale 1.45→**1.22** | 0.84 |

**Door rule (all doors; zombies route through all):** width ≥1.8,
**head ≥2.45** (2.20+0.25). Chapel main keeps 2.8×2.6; others 1.8–2.2 wide,
2.5–2.6 head (§2.1). Windows `clip:true`, non-enterable, exempt.
**Turning rule:** ≥2.2×2.2 m clear pad inside every door (no solid within
1.1 m of centreline either side at standing heights).

### 3.2 Passage widths — DECISION B-2

**No reachable gap in 0.70–1.40 m.** Every passage ≥1.4 m clear boss-wide,
fully blocked, or player-only climb/mantle *not nav-connected* (asserted
unreachable in boss flood). Covers tomb gaps, prop-to-wall spacing on lanes,
fence dressing. Perimeter lane (2 m) and building gaps (≥2 m) comply by
construction; prop pass must not narrow them.

### 3.3 No zombie-routed crawlspaces (nav STAND)

No floating slab over walkable void (terrace solid, §2.2). Any underside
either ≥1.95 m clear *and* rim-blocked from nav (2 hut porches), or solid.
**Boss-hull agreement:** design test floods reach grid at clearance 2.45,
asserts all spawns/anchors/zone centres reachable *and* returnable, zero
trap nodes (railyard pattern). Human-clearance-only nodes fail by name.
Zombies ignore `wantCrouch` (measured §0) → no crouch-only *rooms* at all;
crouch-height cover solids are fine.

### 3.4 Lights — fixture-backed, contained, low-honest

**Containment (hard):** no light strictly inside any solid (0.05 skin);
≥0.30 m clear of nearest face — the check that catches §12.3 + Bluestone's
8/12 (ledger §23). **Fixture-backed (hard):** within 0.4 m of visible
`street_light`/`kit_street_lamp` top, `kit_wall_lamp`, `burning_barrel`,
lantern post box, or cabinet face. **Count 12 ≤16.** DECISION L-1: design
reads with moonlight+ambient alone (low renders ≤1 practical, §1.2); lights
serve medium+. Four heroes authored first (longest-occupied spaces):
chapel centre `[0,3.4,-3]` lantern 0xffc48a on trim beam; courtyard
`[0,2.6,16]` lantern post by fountain; crypts `[21.5,2.8,-3]` bulb;
gate `[0,3.2,26]` wall lamp. Other 8: mausoleum×1, terrace fire barrel×1,
keeper interior×1, shed fire×1, tombs post (−20,0)×1 + `street_light`
(−16,8)×1, crypt halls ends×1ea, cabinet faces×2 (short range).
Low-readability gate is captured screenshots judged per AGENTS.md rule 8
(§6c) — automated pins are containment/count/fixture, not luma.

### 3.5 Density floors — DECISION D-1 (Drydock: 347 props/413 decals, 9,116 m²)

Drydock density scales to ≈156 props on 4,096 m²; floors sit above it
(empty-reading cemetery is the bug being fixed): **props ≥200** (target
~230; floors: field dressing ≥40, cover ≥40, interior ≥30, fence/gate ≥20),
**decals ≥220** (`grime/crack/water_stain/rust_streak/scorch/puddle/patch` +
`poster`/`stencil_text` GATE/CHAPEL/CRYPTS/KEEPER uppercase `[A-Z0-9 ]` +
1 `graffiti`), **solids 600–1,200 total ≤1900 cap, props ≤450** (CONTRACT).
Tomb field ≈48 solids (44 stones + 2 crosses), not Sandhaven-granular.

## 4. Mode systems spec

### 4.1 Wave scaling — DECISION W-1/W-2

```
base(w)=6+4w (unchanged)   mult(p)=0.55+0.45p (p=humans)
reserves=round(base*mult)  interval=max(250, 400/mult) ms
bossHpMult=0.7+0.3p
```

| p | mult | W1 (10) | W5 (26) | W10 (46) | interval |
|---:|---:|---:|---:|---:|---:|
| 1 | 1.00 | **10** | **26** | **46** | 400 ms |
| 2 | 1.45 | **15** | **38** | **67** | 290 ms |
| 4 | 2.35 | **24** | **61** | **108** | 250 ms |
| 8 | 4.15 | **42** | **108** | **191** | 250 ms |

8-column is extrapolation only: zombies caps at 4 humans today
(`maxPlayersFor=4`) — non-binding until cap raises, tests must say so.
Solo p=1 unchanged (mult 1.0); solo fix is §4.3, not a discounted horde.
Concurrent cap stays pooled `ZOMBIE_CAP=18`. Kind mix keeps `rollKind`
gates (sprinter ≥W2, bloater ≥W3, phantom ≥W4, screamer ≥W5; 45/20/15/10/10
bands); W-2 adds floors at W≥5: every 10th reserve screamer, every 8th
bloater. Boss unchanged trigger (wave%5==0, one undertaker as reserves
exhaust), HP ×bossHpMult. No general HP×party factor (double-scaling).

### 4.2 Boss fit-check (vs min door 1.8×2.45, pad 2.2²)

| kind | body w×h | width spare | head spare | verdict |
|---|---|---|---|---|
| shambler/sprinter/phantom/screamer | 0.70×1.80 | 1.10 | 0.65 | ✓ |
| bloater | 0.84×1.80 | 0.96 | 0.65 | ✓ |
| undertaker | 0.84×2.20 | 0.96 | **0.25** | ✓ tightest |

Test reads the map's *actual* minimum door from `def.openings` and asserts
`2*half ≤ minW−0.5`, `height ≤ minHead−0.2` per kind (§6) — future door
edits that break fit fail CI.

### 4.3 Downed/solo — DECISION W-3

Retained: downed crawl; wipe = no standing survivor after first body;
wave-clear auto-stand at `REVIVED_HEALTH`, no reviver credit; eliminated
return next wave; revive credits reviver (`modes/zombies.js:218-251,439-475`).
Changed (solo only): **p=1 first down per wave self-revives** at
`REVIVED_HEALTH` when bleed-out completes (instead of wipe); second down
that wave = wipe. p≥2 byte-identical. Point: `checkWipe` closure in
`step()`, flag reset in `openIntermission`. Carries tests +
CONTRACT.md note same-commit (AGENTS.md rule 1).

### 4.4 Director from map data — DECISION W-4

Anchors = `mapDef.spawns.bravo` authored in §2.3 (16, 2/zone). Bravo is the
vehicle: `MapDef.spawns` has 3 pools; adding a 4th is typedef/CONTRACT/hash
change unjustified when zombies never fields bravo (`assignTeam`→ALPHA).
Eligibility kept: nav node, ≥18 m from living survivors, unseen ≤22 m
(`spotEligible`); plus validity guarantee all anchors sit on STAND nodes at
boss clearance. Fallback ±29 hardcode replaced by ring derived from
`def.bounds` inset 3 m, 2 m sampling, same eligibility, y from `nodeAt`.
`lastAnchor` no-repeat + 2 s/5 s `grave_warn` fallbacks retained.

## 5. Audio cue list

Today (`client/src/audio/zombieAudio.js:10-24`): rasp=`amb:creak` pitched by
kind, bell=`sting:medal`, boss=`explosion:frag_far`, nuke **and** Hydra both
`explosion:frag`. Conventions kept: ids `family:name` in generated
`sampleFiles.js` (regenerate via `tools/sfx/build.mjs`, never hand-edit),
variants `name-1..3`, −14 LUFS family ladder (ledger §14). Triggers are
existing `ZOMBIE_CUES` (`constants.js:149-152`) — no new wire codes.

### 5.1 Vocal class per kind (DECISION A-1: new `zmb:` family)

| kind | bank id | character |
|---|---|---|
| shambler | `zmb:shambler` ×3 | low wet rasp (2–5 s stagger, nearest-4 cap kept) |
| sprinter | `zmb:sprinter` ×3 | high tearing shriek (gaze-latch + rasp loop) |
| bloater | `zmb:bloater` ×3 | gurgling boil, heavy breath |
| phantom | `zmb:phantom` ×3 | thin reversed whisper |
| screamer | `zmb:screamer` ×3 | inhaling build; release = sonic cue |
| undertaker | `zmb:undertaker` ×3 | sub-growl + chain drag |

No kind reuses another's family or `amb:creak` (creak retires to ambience).

### 5.2 Wave/boss/economy cues

| cue | today | DECIDED |
|---|---|---|
| wave bell | `sting:medal` | `zmb:wave_bell` ×2 (bell-impact sources kept, own id) |
| boss entrance | `explosion:frag_far` | `zmb:boss_thunder` (sub boom + stone crack) |
| `slam_warn`/`slam` | `sting:countdown`/`hit:taken` | `zmb:boss_slam_warn` / `zmb:boss_slam` |
| `sprinter_shriek` | `sting:announce` | `zmb:sprinter` (positioned, kept) |
| `screamer_sonic` | `sting:sweep` | `zmb:screamer_sonic` (at victim, kept) |
| `claw`/`zhit`/`zkill` | `hit:marker`/—/`hit:kill` | `zmb:claw`/`zmb:zhit`/`zmb:zkill` ×3ea |
| `cryo` | `sting:sweep_enemy` | `zmb:cryo` |
| `grave_warn` | silent | `zmb:grave_warn` (rumble, 2 s pre-spawn) |
| `purchase` | vending ids | unchanged |

### 5.3 Nuke ≠ rocket (DECISION A-2)

`nuke`→`zmb:nuke_blast` (sub boom + tinnitus ring 1.5–2.5 s, **flat**,
existing behaviour); `nuke_siren`→`zmb:nuke_siren`. `hydra_hit` stays
`explosion:frag` (positioned — it should sound like PvP frag). Different
> Superseded (4383e864): `hydra_hit` now has a dedicated synth-baked
> `zmb:hydra_hit` cue (positioned), so the rocket hit no longer sounds like PvP frag. Different
id, family, source. Gate: `tests/audio-zombies.test.js` asserts ids differ,
nuke flat/hydra positioned; update today's pin (`:77` nuke=`explosion:frag`)
to the new id.

### 5.4 Ambient beds (DECISION A-3)

New bed `amb:graveyard` (wind-through-stone/crow, `loop [0.12,32.12]` grid);
scene preset `graveyard` (`scene.js:30-33`) beds become
`[['amb:graveyard',1],['amb:wind',0.4]]`. Zone shots reuse existing ids:
tombs `amb:crow`↑, terrace `amb:gust`↑, crypts `amb:creak` (its correct
home), chapel gains `amb:room` via existing interior-cover duck. Surface
foley is free (`granite` field vs `wood_planks` hut vs `granite_block`
chapel already differ).

## 6. Implementation phases (tests first, mutation-checked)

**New files (phase a):** `tests/map-graveyard-validity.test.js` (pattern
`map-drydock-validity`: validate, caps+floors, reachability, zone tiling,
z-fight, prop penetration/float, decal-on-surface/among-interiors light —
**plus** containment+fixture §3.4, door-fit §3.1, vending-pad sight §2.3,
density §3.5); `tests/map-graveyard-design.test.js` (pattern
`map-railyard-design`: two-way floods, traps — **plus** boss-clearance
flood §3.3, two-disjoint-paths §2.3, sightline ≤28 §2.4, spawn safety,
kind-fit §4.2, terrace-solid). Extend `tests/server-zombies.test.js`
(scaling/solo/ring) and `tests/audio-zombies.test.js` (nuke, phase d).

**(a) Blockout+tests.** Files: `shared/maps/graveyard.js`,
both new tests, `server/zombies.js` (B-1), `server/modes/zombies.js`
(W-1..W-4), `docs/CONTRACT.md`. Done: new tests red on old map (boss-fit,
containment, density), green on blockout; `validateMap==[]`,
`spawnReachability.ok`; every door ≥1.8×2.45; boss flood (clearance 2.45)
reaches+returns all spawns/anchors/centres, 0 traps; 0/12 lights contained
badly; scaling table pinned p=1/2/4 W1/5/10, solo self-revive pinned, no
`±29` literal left (grep); mutation: height→2.61 fails door-fit.
**(b) Dressing.** `graveyard.js` only. Done: props ≥200 + category floors,
decals ≥220 (§3.5), solids ≤1,200, props ≤450, no penetration/float, no
0.70–1.40 m lane gap (§3.2 sampled), decals on surfaces, text `[A-Z0-9 ]+`.
**(c) Lighting.** `graveyard.js`. Done: 12 lights fixture-backed ≤0.4 m,
containment re-asserted; `?quality=low`+`high` shots from 8 zone centres
(settle+parked pointer, rule 8) judged readable at low; draw calls/tris
from `stats()` recorded vs CONTRACT 9.4 (≤250/≤700k) as gate note — no
automated pin exists (§25 honesty), don't claim one.
**(d) Audio.** Baked samples `zmb-*`/`amb-graveyard-1` (in-house synthesis
rendered offline by `tools/sfx/graveyard.mjs`; no imported recordings),
regenerated `sampleFiles.js` and `soundIndex.js`, `zombieAudio.js`,
`scene.js`, audio test. Done: every §5 id resolves in the browser's sample
bank (no null zombie clips; the bank loads no synth recipe), nuke≠hydra +
per-kind family pinned, nearest-4 cap holds, one-shot cues at −14 LUFS
(measured; the nuke limited to −16.3, the bed −22 mean), Graveyard cues load
only with the Graveyard map, no `explosion:frag` in nuke/boss paths (grep).
Owner recordings can still replace any id under the same name through
`tools/sfx/recipes.mjs`.
**(e) Playtest gate (AGENTS.md release gate).** Evidence only. Done on
candidate: solo menu→Graveyard→W1–W5 with boss entering chapel door (§12.1
repro now passes), down→self-revive once→wipe on second; 2 clients co-op
boss + cross-door revive + nuke buy/detonate distinct from Hydra at next
machine + utility buy from pad; low-preset reads in courtyard/chapel/
terrace; captures with build/mode/quality/hardware recorded. Unreadable
core loop = stays out of production.

## 7. Non-goals / engine limits (plainly)

1. No Phasmophobia fidelity: axis-aligned boxes only (§3.21), kit props +
   box stones only, no angled tombstones beyond 90° yaw steps.
2. No crawlspace/attic hiding; one solid terrace. Zombies ignore crouch.
3. No flashlight gameplay; `uv_light` stays a perk bit. Low preset renders
   ≤1 practical and no shadows — map reads without lanterns (§3.4).
4. No ghost AI (memory/hunt/hiding states); director = eligibility filter
   over authored anchors + bounds ring.
5. No new wire/protocol: no new cue codes, spawn pools, or vending-anchor
   moves. Those are separate PROTOCOL/CONTRACT changes.
6. 8-player column non-binding until the 4-human cap moves.
7. Density ceiling is the catalogue; a tombstone/hearse prop is a prop-kit
   project, out of scope.
8. Graveyard stays zombies-only; site/hardpoints are catalogue legality,
   not design budget for Bomb/Stronghold on this map.

## Appendix — decision index

G-1 bounds kept/geometry new §2 · V-1/V-2 solid terrace y2.0, anchors kept
§2.2 · B-1 boss resize + door ≥1.8×2.45 §3.1 · B-2 no 0.70–1.40 m gap §3.2 ·
L-1 moonlight-carried, 12 fixture lights §3.4 · D-1 ≥200p/≥220d §3.5 ·
S-1 ≤28 m sightlines §2.4 · W-1/W-2 scaling+composition §4.1 · W-3 solo
self-revive §4.3 · W-4 bravo anchors + bounds ring §4.4 · A-1 `zmb:` vocals
§5.1 · A-2 nuke≠rocket §5.3 · A-3 `amb:graveyard` bed §5.4.
