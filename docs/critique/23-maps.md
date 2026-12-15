## 23. Every map, audited

Computed this audit by building every map in process
(`initMaps({build:true})`, `shared/maps/index.js`) and dumping its
`MapDef` counts. The catalogue (`index.js:18-28`) has **9 maps**:
Drydock, Sandhaven, Railyard, Cordon, Bluestone, Foundry, Beacon Point,
Graveyard, Proving Ground (dev-only). §3 covered systems (mirrors,
sightlines, zones); §12 covered geometry defects. This section is the
per-map dossier, with computed numbers first.

### Computed census

| map | bounds (m) | solids | world solids | props | decals | lights | openings | spawns a/b/ffa | sites |
|---|---|---:|---:|---:|---:|---:|---:|---|---:|
| drydock | 106×86 | 1,209 | 674 | 347 | 413 | 16 | 43 (20d/23w) | 12/12/26 | 1 |
| sandhaven | 100×82 | 1,844 | 1,444 | 358 | 444 | 16 | 93 (55d/38w) | 10/10/22 | 1 |
| railyard | 104×84 | 1,781 | 1,639 | 123 | 261 | 14 | 43 (41d/2w) | 12/12/19 | 1 |
| cordon | 92×72 | 1,500 | 1,288 | 612 | 186 | 16 | **0** | 10/10/21 | 1 |
| bluestone | 104×80 | 1,269 | 1,177 | 306 | 0 | 12 | 8 (6d/2w) | 10/10/20 | 1 |
| foundry | 100×80 | 513 | 339 | 114 | 0 | 16 | 12 (12d/0w) | 10/10/22 | 1 |
| beacon | 68×60 | 494 | 311 | 144 | 55 | 16 | 11 (6d/5w) | 10/10/18 | 1 |
| graveyard | 64×64 | 88 | 86 | 2 | 0 | 11 | 8 (6d/2w) | 8/10/16 | 1 |
| testrange | 44×32 | 199 | 98 | 67 | 15 | 4 | 8 (2d/6w) | 8/8/16 | 1 |

Every competitive map declares **exactly one Demolition site** (column
last) — §3.6's finding holds on all nine, including the dev map.
`hardpoints`: 3–4 per map; `zones`: 5 (graveyard) to 20 (foundry).

### Blocker

1. **Graveyard is not a map; it is a floor plan.** 88 solids, 86 world
   solids, **2 props, 0 decals, 5 zones** on 64×64 m (§3.16, recomputed —
   numbers unchanged). Its catalogue blurb is one slogan ("Survive the
   night together.", `index.js:26`) against Drydock's full sentence.
   §12.1: the Undertaker boss (2.61 m tall, 1.02 m wide) cannot enter
   any of its 2.6 m-head doors. §12.2: an 84 m² crouch-only crawlspace
   traps zombies. §12.3: two of its eleven lights are entombed inside
   solid pillars. It is the only map with no validity/reachability test
   (§2.18). A mode (§3.15) that is undiscoverable (§3.1), unscaled,
   boss-locked and prop-free is not a mode with problems; it is an
   unfinished level with a mode attached.

2. **Cordon reports zero openings.** Computed `openings: 0` against 1,500
   solids and 612 props (the highest prop count in the catalogue).
   Cordon is built by a different kit path (its facade doors are
   non-colliding `bulletPass` props per §3.24), so the `MapDef.openings`
   the validator and §3's door census rely on is empty for exactly the
   map with the fake-door problem. Tooling built on `openings` (door
   width tests, reachability) is blind on Cordon by construction —
   §3.24's fake doors survived because the map's doorway data structure
   doesn't represent the doors players actually see.

3. **Foundry and Bluestone have zero decals.** 0 decals on 513 solids
   (Foundry) and 306 props (Bluestone) whose 306 props are mostly
   repeated cliff/rockface pieces (§3.22). Decals are where a map says
   "a fight happened here, people live here, this surface is worn."
   Two of seven competitive maps have none — they are the §3.20 flat-
   ambient look compounded: no decals, night/dusk lighting, and at low
   quality (§7.3) no shadows to ground anything. Foundry's header admits
   "no kit, no photo set… procedural prop set only" (§3.22).

### Major

4. **Sandhaven is 3.6× the geometry of Foundry for the same job.**
   1,844 solids / 1,444 world solids (Sandhaven) vs 513/339 (Foundry),
   both ~100×80 m, both 16 authored lights, both 10-spawn competitive
   maps. The difference is prop-kit granularity (Sandhaven's town kit
   carves every window; Foundry's masses are big boxes). Server raycasts
   and client collision pay per solid; Sandhaven players pay 3.6× the
   geometry tax for the same mode set. There is no per-map solid budget
   (CONTRACT 9.x has none for this, §2.14) so nothing has ever objected.

5. **Railyard's doors-to-windows ratio (41:2) is a map with almost no
   firing slits.** Every other map has 5–38 windows; Railyard has 2.
   Combined with §3.21's axis-aligned-everything and §12's shopfront
   equivalents, Railyard plays as sheds-with-doors: engagements happen
   in doorways or not at all. Its 123 props on 1,781 solids is the
   catalogue's emptiest dressing ratio after Graveyard — a freight yard
   (§23 preamble blurb) with fewer props than the test range's
   *per-area* density.

6. **Beacon Point is the catalogue's unexamined map.** 494 solids, 311
   world, 144 props, 55 decals, 16 lights, bounds y∈[−9,14] (23 m of
   vertical — the most of any map; a lighthouse on a cliff). It appears
   in no §3 finding because §3 predates or missed it, and its 3 water
   zones + 8 sightBlockers + 2 ramps make it the most vertical and
   most hydrodynamically complicated map in the set. §12.4's Drydock
   variant (`cargo_truck` 0.4 m from a roll-up door) is the same class
   Beacon should be checked for. A new map entering the catalogue
   without the §3 treatment is §2.18's Graveyard pattern repeating:
   content ships, audit follows never.

7. **Drydock's gallery windows (eight 3.0 m clipped, §3.3) sit on the
   map with the game's best dressing (347 props / 413 decals — the
   richest interior).** The most-played map teaches the worst lesson:
   big beautiful windows you can shoot through and not enter, learned
   by bonking. §3.3 in per-map form: the flagship map is the worst
   offender.

8. **`sightBlockers` ranges 0–206 with no evident policy.** Sandhaven
   206, Drydock 21, Railyard 7, Cordon 1, Bluestone/Foundry/Graveyard
   **0**. Whatever this field gates (line-of-sight cost optimisation,
   presumably), three maps opt out entirely and one map uses it 200×
   more than another. Per-map optimisation variance of this size means
   bot LOS cost (§21) and any sightline tooling behave differently per
   map for reasons invisible in the maps themselves.

9. **Spawn counts exceed player counts asymmetrically.** FFA spawns:
   26 (Drydock), 22 (Sandhaven/Foundry), 16 (Graveyard/Testrange) for a
   12-player mode. Over-provisioned spawns are safe design, but
   `alpha/bravo` 12/12 on Drydock for 5v5/6v6 competitive means half the
   spawn points are decorative — and spawn *safety* (§23's own standard:
   can you be shot on spawn?) has no test in evidence (§2). Graveyard's
   bravo 10 are also the zombie director's anchors (§3.25) — the horde
   spawns where survivors spawn, hardcoded.

10. **Test Range (dev-only) is better proportioned than half the
    catalogue.** 199 solids, 98 world, 67 props, 15 decals, 4 lights,
    44×32 m — the only map sized for the mode lengths actually played
    (§3.17: competitive maps ~100×82 m for 10–12 players, 12 s sprints).
    The dev map is the size the competitive maps should be. It is
    excluded from selectable maps (`index.js:135-140`,
    `devOnly: true`), so the best-proportioned map in the game is the
    one players can't pick.

### Minor (compounding)

11. **`rounds` field: 146 (Railyard), 25 (Foundry), 0 elsewhere.**
    Unexplained in the dump; a per-map field that's populated on two
    maps and zero on seven is either dead or a per-map feature flag
    nobody documented. §4.23's dead-export class, in map data.

12. **`water: 3` on Drydock and Beacon, null elsewhere** — swimming/
    splash zones exist on exactly the coastal maps, with no §10 touch-
    or gamepad-relevant teaching that movement differs there.

13. **All nine maps declare exactly one `site`** (table, last column) —
    including Test Range, where a second site would cost nothing to
    author. Demolition's single-site camping problem (§3.6) is
    catalogue-wide and therefore a *data* decision, not an authoring
    oversight on any one map.

14. **`cinematic` counts (2–9 per map)** — camera spots for menus/
    killcams presumably; Graveyard's 2 against Beacon's 9. The mode
    with the most dramatic moments (horde waves) has the fewest
    authored cameras.

*Audit gaps (honest): bounds/solid/prop/decal/light/opening counts are
computed exactly from built MapDefs. Per-spawn safety, per-window
passability walks and sightline measurements are §3/§12's executed
work, incorporated by reference; no in-engine walk was done here.
Beacon Point was not in §3's scope and receives only census-level
treatment — flagged as such rather than padded.*

---
