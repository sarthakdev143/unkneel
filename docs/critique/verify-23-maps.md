## Verification of §23 (maps)

Independent adversarial re-check of CRITIQUE.md §23 / `docs/critique/23-maps.md`
(the two texts are identical except a trailing `---` separator) and
Appendix F (CRITIQUE.md:9821-10054). Appendix G (CRITIQUE.md:10056) contains
no map table at all — it is weapons/unlocks/prices — so there is no second
census to diff against; §23's table is the only map census in the critique.

Method (this session, temp scripts only, no repo writes besides this file):
rebuilt all nine maps with `initMaps({build:true})` from
`shared/maps/index.js` and dumped every `MapDef` field §23 cites; parsed all
226 Appendix F rows out of CRITIQUE.md and diffed them as a multiset against
the rebuilt `openings[]`; re-ran `spawnReachability()` (`shared/maps/reach.js`,
default crouch clearance, jump 1.0 m, drop 6 m) per map; tested every light
position for strict interior containment in a player-blocking solid; ran
`node --test tests/map-spawn-facing.test.js` (21 pass, 0 skip);
grep-counted `mirror(`, `b.water(`, `b.wall(` and prop-type censuses in the
map sources.

Verdict in one paragraph: **the §23 census table is cell-for-cell exact on
all nine maps, and every one of Appendix F's 226 rows is arithmetically and
positionally correct.** The errors are not in the table — they are in the
prose derived from it: the windows-range claim, the `water: 3` claim, the
`rounds` semantics, "spawn safety has no test", "Graveyard is the only map
with no validity/reachability test", "Beacon is unexamined", the
sightBlocker mechanism, and the claim that reachability tooling is blind on
Cordon. Appendix F's own flag also undercounts impassable openings (64
windows, but 72 openings of clear height ≤ 1.2 m). Two further entombed-light
cases §23 missed entirely (Bluestone 8/12, Railyard 1).

### Census diff (claim vs recomputed, every cell)

Bounds are W×D from `bounds.max-bounds.min` on x/z; y-range recomputed is
shown because §23.6 claims it for Beacon. "w" = windows, "d" = doors.

| map | claim (bounds; solids/world; props; decals; lights; openings; spawns a/b/ffa; sites) | recomputed | verdict |
|---|---|---|---|
| drydock | 106×86; 1,209/674; 347; 413; 16; 43 (20d/23w); 12/12/26; 1 | 106×86 (y -0.5..16); 1,209/674; 347; 413; 16; 43 (20d/23w); 12/12/26; 1 | exact |
| sandhaven | 100×82; 1,844/1,444; 358; 444; 16; 93 (55d/38w); 10/10/22; 1 | 100×82 (y -0.5..12); 1,844/1,444; 358; 444; 16; 93 (55d/38w); 10/10/22; 1 | exact |
| railyard | 104×84; 1,781/1,639; 123; 261; 14; 43 (41d/2w); 12/12/19; 1 | 104×84 (y -1..16); 1,781/1,639; 123; 261; 14; 43 (41d/2w); 12/12/19; 1 | exact |
| cordon | 92×72; 1,500/1,288; 612; 186; 16; 0; 10/10/21; 1 | 92×72 (y -0.5..14); 1,500/1,288; 612; 186; 16; 0 (0d/0w); 10/10/21; 1 | exact |
| bluestone | 104×80; 1,269/1,177; 306; 0; 12; 8 (6d/2w); 10/10/20; 1 | 104×80 (y -1..16); 1,269/1,177; 306; 0; 12; 8 (6d/2w); 10/10/20; 1 | exact |
| foundry | 100×80; 513/339; 114; 0; 16; 12 (12d/0w); 10/10/22; 1 | 100×80 (y -2..14); 513/339; 114; 0; 16; 12 (12d/0w); 10/10/22; 1 | exact |
| beacon | 68×60; 494/311; 144; 55; 16; 11 (6d/5w); 10/10/18; 1 | 68×60 (y -9..14); 494/311; 144; 55; 16; 11 (6d/5w); 10/10/18; 1 | exact |
| graveyard | 64×64; 88/86; 2; 0; 11; 8 (6d/2w); 8/10/16; 1 | 64×64 (y -0.5..14); 88/86; 2; 0; 11; 8 (6d/2w); 8/10/16; 1 | exact |
| testrange | 44×32; 199/98; 67; 15; 4; 8 (2d/6w); 8/8/16; 1 | 44×32 (y -0.5..14); 199/98; 67; 15; 4; 8 (2d/6w); 8/8/16; 1 | exact |

Derived figures §23 adds in prose, recomputed:

| figure | §23 claim | recomputed | verdict |
|---|---|---|---|
| sites per map | exactly 1 on all nine (§23 preamble, §23.13) | 1 on all nine (crossing, well, tower_c, street_c, crusher_c, bank_c, beacon_court, yard, apron) | exact |
| hardpoints | 3–4 per map | drydock 4, sandhaven 4, railyard 3, cordon 4, bluestone 4, foundry 4, beacon 4, graveyard 3, testrange 4 | exact |
| zones | 5 (graveyard) to 20 (foundry) | 19/18/11/17/15/20/19/5/8 in catalogue order; endpoints exact | exact |
| sightBlockers (§23.8) | Sandhaven 206, Drydock 21, Railyard 7, Cordon 1, Bluestone/Foundry/Graveyard 0; range 0–206 | 21/206/7/1/0/0/8/0/12 in catalogue order; named values exact, range exact, but Beacon 8 and Testrange 12 omitted from the list | values exact, list incomplete |
| rounds (§23.11) | 146 (Railyard), 25 (Foundry), 0 elsewhere; "unexplained… either dead or a per-map feature flag" | lengths exact (146/25/0×7), but `MapDef.rounds` is the visual-cylinder list (`shared/types.js:429`, "not collision") — neither dead nor a mode-rounds flag; the name collides with Demolition's `rounds` and misled the author | counts exact, semantics wrong |
| water (§23.12, §23.6) | "`water: 3` on Drydock and Beacon, null elsewhere"; Beacon has "3 water zones" | `MapDef.water` is `{y,min,max}\|null` (`shared/types.js:430`): drydock `{y:-1.5,min:[-160,-220],max:[160,-35]}`, beacon `{y:-6.9,min:[-160,19.9],max:[160,220]}`, null ×7. Exactly one `b.water()` call per non-null map (`drydock.js:280`, `beacon.js:212`). There is no count-3 field anywhere | **wrong** (null/non-null split is right) |
| cinematic (§23.14) | 2–9 per map; Graveyard 2, Beacon 9 | 7/6/6/8/6/6/9/2/4; endpoints exact | exact |
| Beacon vertical (§23.6) | bounds y∈[-9,14], 23 m, "the most of any map"; 2 ramps | y-range 23.0 m (next highest 17.0); `ramps.length` 2 | exact |
| Sandhaven vs Foundry (§23.4) | 3.6× geometry; both ~100×80, 16 lights, 10-spawn | 1,844/513 = 3.59× solids (4.26× world solids); bounds/lights/spawns as claimed | exact |
| Railyard dressing (§23.5) | "emptiest dressing ratio after Graveyard" | props/solid 6.9% (graveyard 2.3%, next sandhaven 19.4%); props/1000 m² 14.1 vs foundry 14.25 — second-lowest either way | exact, but by a hair over Foundry per-area |
| catalogue (§23 preamble) | 9 maps, `index.js:18-28`; testrange `devOnly` | catalogue lines 18-28, 9 entries, beacon line 25, graveyard blurb line 26, testrange `devOnly:true` line 27 | exact |

### Appendix F audit

Semantics re-derived from `shared/maps/shapes.js` (not from the appendix):
`buildWall` defaults `sill = o.sill || 0` and
`head = min(height, o.head ?? (sill > 0 ? sill + 1.1 : 2.1))` (:55-56);
`clip` emits a clip solid at :61 but is **not** stored on the pushed object;
`kind` is the author's explicit `o.kind` if given, else `sill > 0 ? 'window' : 'door'` (:64);
the push at :70-81 stores `y = r3(y + (sill+head)/2)` where `y` is the wall-base
height from `opts.y` (:20), and `height = r3(head - sill)`.
So absolute sill = centreY − height/2 and head = centreY + height/2 — the
regenerated appendix's stated formula is correct, and its header caveat
("clip is not retained on built openings") is also correct: the `Opening`
typedef (`shared/types.js:339-350`) has no clip field.

Full-table check (parsed all 226 data rows, CRITIQUE.md:9827-10052):

- Row counts per map: drydock 43, sandhaven 93, railyard 43, bluestone 8,
  foundry 12, beacon 11, graveyard 8, testrange 8, cordon 0 — total **226**,
  matching the recomputed census exactly.
- Arithmetic: every row's printed sill/head equals centreY ∓ height/2 within
  print rounding — **0 mismatches**.
- Content: the 226 parsed rows match the 226 rebuilt openings as a multiset
  (kind, x, centreY, z, width, height) — **0 extra, 0 missing**. This was the
  hasty part of the critique and it is clean.
- Flags: exactly **64** rows flagged, and every flagged row is a window with
  height ≤ 1.2 m and every unflagged window is > 1.2 m — the flag column is
  internally perfect. Per map: drydock 11 (9×1.2 m + 2×1.0 m), sandhaven 38
  (all 1.1 m — i.e. **every Sandhaven window fails crouch clearance**),
  railyard 2 (0.95/1.05 m), bluestone 2 (1.2 m), beacon 5 (1.1 m),
  testrange 6 (1.1 m), foundry/graveyard/cordon 0. The 1.2 m threshold is
  `MOVE.HULL_CROUCH` (`shared/constants.js:299`), so equality (11 windows)
  is zero clearance — ≤ is the right inequality.

Spot-checks (10+ rows, sill/head recomputed from centreY ∓ height/2):

| # | row (map kind x, centreY, z, w, h) | sill/head claimed | recomputed | ✓ |
|---|---|---|---|---|
| 1 | drydock window -4, 1.6, -16.875, 1.6, 1.2 | 1 / 2.2 | 1.0 / 2.2 | ✓ |
| 2 | drydock window -27, 4.9, 15.1, 3, 1.4 | 4.2 / 5.6 | 4.2 / 5.6 | ✓ |
| 3 | sandhaven window -33.5, 1.55, -32.375, 1.2, 1.1 | 1 / 2.1 | 1.0 / 2.1 | ✓ |
| 4 | sandhaven door -29.6, 3.55, -19.125, 1.2, 0.7 | 3.2 / 3.9 | 3.2 / 3.9 | ✓ |
| 5 | railyard window 0, 4.675, -0.84, 3.2, 0.95 | 4.2 / 5.15 | 4.20 / 5.15 | ✓ |
| 6 | railyard door -35.975, 2.4, 19.5, 8.6, 4.8 | 0 / 4.8 | 0.0 / 4.8 | ✓ |
| 7 | bluestone window -7.8, 4.8, -17, 2, 1.2 | 4.2 / 5.4 | 4.2 / 5.4 | ✓ |
| 8 | foundry door -30, 5.57, 3, 2, 2.46 | 4.34 / 6.8 | 4.34 / 6.80 | ✓ |
| 9 | beacon window -30.9, 1.53, -18, 1.6, 1.1 | 0.98 / 2.08 | 0.98 / 2.08 | ✓ |
| 10 | beacon door 24, -1.5, 14, 8, 7 | -5 / 2 | -5.0 / 2.0 | ✓ |
| 11 | graveyard window -8, 2.3, -2, 2.4, 2.6 | 1 / 3.6 | 1.0 / 3.6 | ✓ |
| 12 | testrange window -11, 1.55, 12, 1.4, 1.1 | 1 / 2.1 | 1.0 / 2.1 | ✓ |

The flag's real defect is its criterion, not its arithmetic: it only flags
`kind === 'window'`. Eight Sandhaven openings are labelled `door` in source
(explicit `kind`, sill 3.2 m = upper-floor level) with clear heights
0.7 m (×6) and 0.9 m (×2) — impassable to a 1.2 m crouch hull, unflagged in
Appendix F (rows at (±29.6, 3.55, -19.125), (±25.125, 3.55, -27),
(±25.125, 3.55, -20.1), (±14.375, 3.65, -27)). By a passability criterion the
count is **72 openings ≤ 1.2 m**, not 64. Two further caveats on the
criterion itself: it ignores sill height (a 1.1 m window at sill 1.0 still
needs the body raised to sill level — mantle/jump entry is a separate
question the flag does not model), and it cannot see `clip` — Drydock's
eight 3.0 m gallery windows (h 1.4 m, unflagged) are clip:true in source
(`drydock.js:489`; also office panes :372), so §23.7 is right from source
but invisible from `MapDef`, exactly as the appendix header admits.

### Cordon zero-openings claim — verified, mechanism corrected in detail

`openings: 0` recomputes exact. The explanation in §23.2 is right in
substance and wrong in one load-bearing detail:

- The **only** place openings are created is `shapes.js:70`
  (`b._openings.push`, inside `buildWall`, reached via `b.wall`/`b.room`/
  `b.building`). Cordon's source contains **zero** `b.wall(`/`b.room(` calls.
  Its buildings are `carve()` box-subtraction masses (`cordon.js:207-245`,
  voids via `hole()` :258-261) emitting plain `b.box` solids, dressed by
  `facade()` (:326-391). Real passages exist as carve voids (e.g. corner-shop
  holes :468-475, with `b.clip` windows :476-477) — they are simply never
  registered as openings. §23's "different kit path" is exactly this.
- Facade fronts are kit props (`FRONTS`, `cordon.js:291-296`; placed at
  :370-374). In the built map: kit_window 129, kit_door 24, kit_door_glass 10,
  kit_shopfront 6, kit_shutter_graffiti 10, kit_shutter_low 49. But §23.2's
  "non-colliding `bulletPass` props" misstates the mechanism:
  `shared/props.js:464-467` gives kit_window/kit_shopfront/kit_door/
  kit_door_glass `collide:false, bulletPass:true` — with `collide:false` there
  are no solids at all (`PropDef.boxes` empty, `shared/types.js:230`), so
  `bulletPass` is inert. These are decorative non-colliding props overlaid on
  carve holes or solid wall. (The fake-door problem of §3.24 is a placement
  question — front prop over solid wall with no carved void behind it — not a
  bulletPass question.)
- Consequence correction: §23.2 says tooling built on `openings` "(door width
  tests, reachability) is blind on Cordon". Reachability is **not** blind:
  `shared/maps/reach.js` walks solids, and Cordon passes spawn-to-spawn
  reachability in this recompute. `validateMap` (`shared/maps/validate.js`)
  never reads `openings` either. What is blind is specifically the
  openings-based door/window census (Appendix F itself, and §3.3/3.4-style
  window audits) — which is bad enough without overstating it to reachability.

### Per-map claim checks (§23 findings 1–14)

- **§23.1 Graveyard (mostly exact, one overstatement).** 88/86/2/0/5 zones
  recompute exact; the 2 props are `crate_wood_m` at `graveyard.js:49-50`;
  blurb at `index.js:26` exact. Entombed lanterns verified two ways: source
  pillars `graveyard.js:60-61` (`[-26.4,0,17.6]-[-25.6,3,18.4]` and mirror)
  with lights at (±26/∓14, 2.6, 18) on :62-63 — both strictly inside their
  pillar solids in the built map (solids #43/#44). All six graveyard doors
  have head 2.6 m (Appendix F), consistent with §12.1. The overstatement:
  "the only map with no validity/reachability test (§2.18)" is false as
  written — Graveyard has two *dedicated* tests inside
  `tests/map-spawn-facing.test.js:38-77`, is covered by that file's
  all-catalogue facing and spawn-on-spawn loops (:79-142, run green above),
  by `validateMap` via `builder.finish()` (`builder.js:957`), and by
  `tests/shared-reach.test.js:174` (`graveyard: 0` in GAP_TOP). What is true
  is narrower: no `tests/map-graveyard-*.test.js` file exists — a distinction
  Sandhaven (layout/craft only) and Testrange (none) share.
- **§23.3 zero decals (exact, scope note).** Foundry and Bluestone are 0;
  Graveyard is also 0 (it is outside the "seven competitive" set, since
  `selectableMaps()` excludes it except for zombies, `index.js:137-139` —
  §23's "two of seven" arithmetic is right). Bluestone's "mostly repeated
  cliff/rockface" verifies by prop census: kit_rockface 66 + kit_rubble 46 +
  kit_cliff 36 + kit_rockface_small 30 + kit_cliff_big 24 = 202 of 306 props
  (66%). Foundry header quote verifies at `foundry.js:27-29`.
- **§23.5 Railyard windows (the ratio is real, the contrast sentence is
  wrong).** 41d/2w exact, and both windows fail crouch (0.95/1.05 m). But
  "Every other map has 5–38 windows" is false for four of the other eight:
  foundry 0, cordon 0 registered (129 kit windows unregistered, above),
  bluestone 2, graveyard 2. Bluestone and Graveyard have the identical 6d/2w
  split; Railyard is not the outlier the sentence claims. The count also
  mixes kinds: railyard's "doors" include 2× 5.4 m tower doors, 2× 8.6 m-wide
  freight doors and a 7 m centre door — vehicle-scale openings, not
  personnel doors.
- **§23.6 Beacon (numbers exact, "unexamined" overstated).** Census, y-range
  and ramps verified above. "Appears in no §3 finding" is literally true
  (0 mentions of "beacon" in CRITIQUE §3 lines 381-1084 and §12, checked by
  grep) — but Beacon is examined by the repo: `tests/map-beacon-design.test.js`
  and `tests/map-beacon-validity.test.js` exist (Appendix B rows), it is in
  the spawn-facing loops and in shared-reach GAP_TOP (9.7). Testrange is
  equally absent from §3/§12 (0 mentions) and §23 never flags that. The
  proposed check (a §12.4-class door obstruction) was not executed here.
- **§23.7 Drydock gallery (exact from source).** Eight 3.0 m-wide windows,
  `clip:true`, `drydock.js:489`; (347 props / 413 decals) exact. The clip
  status is source-only (see Appendix F audit).
- **§23.8 sightBlockers (values exact, mechanism unstated).** Counts are not
  a policy mystery: `builder.js:905-913` auto-generates one blocker per
  `PropDef.sight` box of each placed prop, plus one per `sight:true` trim.
  Sandhaven's 206 = awning 130 (26 awnings × 5 boxes) + bush 35 + market_stall
  15 + clothesline 12 + palm_tree 10 + sign_board 4, trims 0. Drydock 21 =
  sign_board 9 + awning 10 + 2 trims. The three zero maps simply place no
  sight-bearing prop and mark no trim (bluestone/foundry/graveyard prop
  censuses contain no sight-box types). Per-map variance is a prop-census
  consequence, deterministic and reproduced by `validateMap`'s per-prop
  check (`validate.js:121-129`).
- **§23.9 spawns (counts exact, two claims wrong).** (a) "spawn safety… has
  no test in evidence (§2)" is false: `tests/map-spawn-facing.test.js` tests
  every spawn on all nine maps for wall-facing (≥5 m mean over ±15°, nothing
  nearer than 1.5 m) and, for the eight played maps, spawn-on-spawn facing
  within 10°/30 m — 21/21 pass when run here. `validateMap` additionally
  checks every spawn grounded and clear of solids (`validate.js:198-215`),
  and server spawn *selection* scores watched/camped spawns down
  (`server/spawns.js:227-246`, `pickSpawn`). (b) Graveyard's bravo spawns are
  not "hardcoded" director anchors: `server/modes/zombies.js:108` reads
  `mapDef.spawns.bravo` dynamically; `graveyard.js:3-4,100-104` authors them
  as perimeter anchors. The hardcoding is the choice of array, not coordinates.
  Counts also double-count positions: FFA pools reuse team spawns on some maps
  (graveyard ffa = alpha 8 + bravo[0..7] exactly, `graveyard.js:105-106`;
  drydock/sandhaven/testrange share 3-4 exact positions between team and ffa
  lists), so "26 FFA spawns" overstates unique positions where §23.9 leans on it.
- **§23.10 Testrange (exact).** 199/98/67/15/4, 44×32, `devOnly` and exclusion
  via `selectableMaps` `index.js:135-140` all verify. Note §23's line cite
  `index.js:135-140` is current-file correct.
- **§23.11/12** covered in the derived-figures table: rounds counts exact,
  semantics wrong; water "3" wrong, null split right.
- **§23.13 sites** exact (table above). **§23.14 cinematic** exact.

Mirror usage (task 3; §23 itself never states it): `b.mirror('x', …)` is used
by drydock (`drydock.js:132`), sandhaven (:278), railyard (:86), cordon (:157),
bluestone (:141) and foundry (:107) — six maps, east authored once from west.
Beacon, graveyard and testrange do not mirror. This is why most Appendix F
rows come in ±x pairs and why beacon's 11 openings (odd count, unmirrored
keeper's house + boathouse) are the asymmetric exception.

### Missed findings (not in §23)

1. **Bluestone has 8 of 12 lights inside solids — worse than Graveyard's
   2 of 11.** Strict-interior test against player-blocking solids: lights
   #2,3,4,5,8,9,10,11 at (-44,8,∓9), (-1.2,7.8,12.5), (-1.2,11,-31.5) and
   mirrors sit inside `barrier/concrete` solids spanning y 6.2/9.4..16
   (e.g. solid #189 x -3..3 contains both #4 and #10). §23.1 flags the
   Graveyard class and §23.3 discusses Bluestone's decals/props, but never
   its lights. Caveat, honestly stated: bluestone fixtures are `none`, so no
   visible fitting is buried (unlike graveyard's lanterns or #2 below) — the
   harm is to baked occlusion/placement intent, still provable from data.
2. **Railyard light #10 (flood, [0,7.4,-32]) is inside a barrier solid**
   (x -6.4..6.4, y 2.35..16, z -32.6..-28.6) — same entombed class as
   Graveyard, with a visible `flood` fixture. The other six maps (drydock,
   sandhaven, cordon, foundry, beacon, testrange) have zero.
3. **Sandhaven's windows are uniformly sub-crouch** (38/38 ≤ 1.1 m) plus the
   8 door-labelled hatches above — §23.4 discusses Sandhaven only as solid
   count. 46 of its 93 openings admit no crouched body.
4. **Spawn safety is tested and spawn reachability holds everywhere** —
   the negative §23.9 needed: all nine maps pass `spawnReachability()`
   defaults (0 unplaced, 0 unreachable pairs) and the facing test (above).
   Eye-to-eye LOS between opposing spawns does exist (e.g. graveyard
   alpha↔bravo 39 pairs, min 12.8 m — but bravo there is the zombie anchor
   set, not an enemy team in its only mode; testrange min 38.7 m) — LOS
   alone is not the tested criterion (facing within 10°), so this is a
   nuance, not a spawn-kill proof. No spawn is inside a solid or ungrounded
   (validateMap, run by finish() on every build).
5. **Cordon's invisible facade census is quantifiable and large**: 129
   kit_window + 50 fronts (24 door, 10 glass door, 6 shopfront, 10 tagged
   shutter) + 49 kit_shutter_low — §23.2 reports "zero" without the scale of
   what the census cannot see.
6. **Five maps sit at the light cap**: `MAP_MAX_LIGHTS` is 16
   (`shared/constants.js`); drydock, sandhaven, cordon, foundry and beacon
   all declare exactly 16. §23 notes the recurring 16 as coincidence ("both
   16 authored lights", §23.4) without identifying the cap.

*Gaps (honest): no in-engine or in-browser walks were done — window
passability is argued from opening geometry and hull constants, not from
moving a body through any of the 226 openings; mantle/jump entry through
silled windows, the §12.4-class prop-blocking-door check proposed for
Beacon, and per-spawn safety beyond facing/grounding/reachability (actual
spawn-kill timings under `pickSpawn` scoring) remain unverified here;
reachability used `reach.js` defaults (crouch clearance, 1.0 m jump, 6 m
drop, no mantle), so areas reachable only by mantle are reported
conservatively; entombed-light harm for fixture:`none` lights is inferred
from position-in-solid, not from rendered bake comparisons.*
