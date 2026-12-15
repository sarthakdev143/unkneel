## Verification of §21 (bots)

Scope: `CRITIQUE.md:2401-2556` (= `docs/critique/21-bots.md:1-158`) against `server/bots/skill.js` (full),
`senses.js`, `brain.js`, `roam.js`, `errands.js`, `aim.js`, `gun.js`, `fight.js`, `team.js`, `grenade.js`,
`motion.js`, `index.js`, `server/botApi.js`, `server/bots/nav/*`, plus the protocol/match/room points §21
cites. No match played; one arithmetic check run (`node -e`, notice-delay cases). Verdicts: **CONFIRMED** =
correct as written; **CORRECTED** = wrong/inverted; **OVERSTATED** = direction right, mechanics wrong.

### 1. Transcription audit: the tier table vs `skill.js:52-76`

Headline error first: **there are not 32 parameters. There are 36.** The `Skill` typedef (`skill.js:12-47`)
lists 36 properties and each tier object carries 36 entries (`:53-58`, `:61-66`, `:69-74`). §21's "32
parameters × 3 tiers" (`21-bots.md:5`) and "Thirty-two parameters" (`:136`) are wrong, and minor 12's
whole arithmetic rests on it. The displayed table is also not the table: 15 rows covering 16 distinct
parameters (the `hurtDelay / hurtError` row bundles two). **20 parameters are omitted entirely**: `aimFreq`,
`aimDamp`, `noiseSpeed`, `noiseRange`, `lead`, `recoilComp`, `burstScale`, `pauseScale`, `tapScale`,
`lowMiss`, `triggerHigh`, `hurtDelayRand`, `strafe`, `crouch`, `coverHealth`, `coverUse`, `grenade`,
`flinch`, `sprint`, `tacSprint`. Several omitted ones carry §21's own later findings (`triggerHigh`,
`burstScale`, `flinch`), so readers get prose numbers the table never shows.

Cell-by-cell, every *displayed* value is nonetheless correct (recruit/regular/veteran):
reaction 0.52/0.34/0.22 ✓ (`:53,61,69`); half-FOV 52°/58°/64° ✓ (`fovCos: Math.cos(N*D)`, same lines, inverted
exactly); viewRange 60/80/95 ✓; spotRange 24/32/42 ✓; turnRate 3.4/5.6/8.2 ✓ (`:54,62,70`); aimNoise
2.5°/1.1°/0.54° ✓ (`N*D`, `:55,63,71`); slop 0.50/0.27/0.125 ✓; lag 0.30/0.19/0.12 ✓; pursuit 0.35/0.70/0.90 ✓
(`:54,62,70`); trigger 2.4/1.5/1.05 ✓ (`:56,64,72`); headAim 0/0.08/0.22 ✓; memory 4/7/10 ✓ (`:57,65,73`);
hearing 0.45/0.75/0.95 ✓; nadeSpot 0.5/0.8/1.0 ✓ (`:58,66,74`). Sole incomplete row: hurtDelay/hurtError
0.3s/±30°, 0.12s/±12°, 0/0 — values ✓ but drops `hurtDelayRand` 0.2/0.1/0 (`:58,66,74`), so recruit effective
delay is 0.3-0.5 s and regular 0.12-0.22 s, not the single numbers shown. Header claims check out: hit-rate
bands and "eight regulars … 6-14 kills a minute" are `skill.js:2-6` verbatim. ROLES claims check out:
longbow `ideal 45, far 110, adsFrom 0, hold 0.75, scoped` (`:103`), kr7 `ideal 18` (`:99`), vesper
`ideal 9, push 0.7` (`:101`), hammer `adsFrom: 99` (`:102`). Two slips: roles run `:98-117`, not `:98-113+`
(hydra `:116`); `index.js:18` says "eleven weapons" while `ROLES` has 12 entries — §21 missed that
(hydra is a Graveyard pickup, "never a bot's gun in PvP", `skill.js:114-115`).

### 2. Verdicts on §21 findings 1-14

**Blocker 1 (veteran hurtDelay 0 / hurtError 0) — CONFIRMED values, OVERSTATED consequence.** `skill.js:74`
is 0/0/0 including `hurtDelayRand`. Chain (`senses.js:148-186`): unseen attacker, `hurtError 0` skips the
bearing rotation (`:156`), both delays 0 fail the pending test (`:169`), so `_placeHurt(now)` fires at once
(`:172,178-186`) with exact coordinates and a DAMAGE alert. But this does *not* create a target: `pickTarget`
returns only `noticed` enemies (`:360-383`) and firing needs `canSee` this tick (`gun.js:7-8,156`) — through
a wall the veteran orients (`roam.js:209-214`, urgent look; `fight.js:146-151` crossfire cover) but cannot
shoot, and if already engaged it keeps tracking the seen target. "Indistinguishable from cheating" is wrong.
470°/s for 8.2 rad/s is right arithmetic, but that is the *track*-mode yaw cap (`aim.js:122`); `look()` caps
at `0.75 × turnRate × urgency` (`:140`). Corrections §21 missed, all `senses.js:148-175`: (a) recruit/regular
bearing error is a rotation *about the bot*, preserving distance to the shooter exactly — range perfect,
bearing ±30°; (b) a hit from an already-visible attacker (`visibleSince > 0`) is instant and exact at *every*
tier (`:153,169-174`, awareness bumped to 0.85) — veteran exactness is the unseen case only; (c) `attackerId`
is set instantly at all tiers (`:149`) and pulls `pickTarget` by −9 for 3 s (`:374`) before direction is
"known"; (d) hits arriving while one is pending overwrite the pending shooter (`:165-171`).

**Blocker 2 (recruit notice delay) — CORRECTED in its key sentence.** "Scales with distance² to 3.2 s at spot
range" is false. Formula: `reaction × (1 + 1.5 × (flat/spotRange)²)`, capped at `NOTICE_MAX 3.2`
(`senses.js:27,287-304`) — at spotRange the factor is 2.5×: recruit **1.3 s at 24 m** (regular 0.85 s at 32 m,
veteran 0.55 s at 42 m; computed). The cap is reached by a centred, still, unaware recruit at ~44.5 m, not
24 m. Modifiers §21 never mentions: firing ×0.4, speed >3 m/s ×0.8, slow-and-crouched ×1.35, recently-seen
×0.4, alerted ×0.65 (`:294-302`), cone-edge up to ×1.9 (`:292-293`), per-enemy random `quick` 0.75-1.25
dividing delay (`:253,255`). So "scoped rifleman at 30 m is a statue" overstates: centred base case 1.74 s
(2.35 s crouched-still), ~0.7 s once he fires — firing also raises a gunfire alert. spotRange is no detection
cliff; it is where the quadratic passes 2.5× (typedef `skill.js:15`). **Every-3rd-tick sampling does not
"stretch it further"** materially: non-focus awareness accumulates by *elapsed real time since last test*
(`senses.js:247-255`, cap 0.1 s), so at 60 Hz the stagger (`:31,221`) adds ≤~2 ticks (33 ms) of quantisation,
not a 3× delay. §21 repeats §3.12's implication uncritically. (Focus passed in is the *previous* target,
retargeted every 160 ms: `brain.js:306,309-312`.)

**Blocker 3 (no lean/slide; crouch/sprint; tac-sprint) — CONFIRMED, narrowly.** No bot code sets
`LEAN_LEFT/RIGHT` anywhere in `server/bots/` (constants exist, `shared/constants.js:232-237`); the
crouch/sprint else-if and "a slide does not steer" comment are `brain.js:428-436`; tac-sprint needs
`targetId === 0` (`:436`) plus per-life tac mood (`:240`) and stamina ≥0.5 (`:32,436`). Widenings §21 missed:
ordinary SPRINT is also gated on no FIRE/ADS and forward-only movement (`:431`) — bots never sprint while
shooting at all. And the movement vocabulary is otherwise substantial: jump (routes, scramble hop
`brain.js:413`), crouch fighting, strafing, side-steps, knife/melee (`gun.js:127-132`), grenades. Bots aim
*at* leaned bodies (`fight.js:257,290`) — they read lean, never use it.

**Major 4 (aim spring, "no recoil literacy") — CORRECTED on triggerHigh, overstated overall.** Recruit
`triggerHigh: 1` does the opposite of §21's "they fire while aiming above the target": `gun.js:152-153`
*holds* fire while the hand is more than `targetAngle × triggerHigh` above the aim point (typedef
`skill.js:43`). §21 inverted it. Recoil modelling §21 denies: trigger gated on actual `currentSpread` vs
target angle (`gun.js:147-151`); bursts = role counts × `burstScale` × random (`:162-164`); pauses grow
with range (`:69-70`); tap gaps grow with range (`:170`); own-shot kick pulled back by `recoilComp`
(`brain.js:481-483`). True part: burst *lengths* come from `ROLES`, not a recoil pattern; overshoot is real
(`aimDamp` 0.9/0.72/0.64 < 1, `aim.js:118-129,244`). Mechanism §21 omits: unsteadiness is an OU walk re-rolled
every 4 ticks (`aim.js:210-231`), recruit `lowMiss` flipping excursions below the aim point (`:225,230`).

**Major 5 (ROLES hard-code the meta) — CONFIRMED numbers, framing corrected.** Values verified above. But
`ROLES` fields (`skill.js:86-94`) are tactical preferences (`near/ideal/far/adsFrom/burst/hold/push/scoped/
sidearmBelow`), not weapon stats duplicated from `weapons.js` — no literal second damage/range table drifts.
The real coupling: balance changes should revisit preferred distances and nothing forces it. §21 missed the
mirror fallback: `getRole()` returns the kr7 rifle role for any unknown weapon (`:120-122`), same silent
degradation as `getSkill`.

**Major 6 (omniscient teammates via players()) — CONFIRMED and understated.** `botApi.js:122-157` fills true
x/y/z/vx/vy/vz, yaw/pitch, crouch, lean, posture head offsets (`:141-144`), health, weapon, downed, firing —
every `hasEntity`, alive or dead, friend or enemy, through walls. Senses gate *noticing* behind cone + LOS
(`senses.js:231-242`; `TOUCH_RANGE 3.2`, `:32-33,235`, bypasses the cone but still requires `canSee` — not
through walls). Errands consume ground truth as §3.11/§21 say: revive scans all downed allies, nearest living
rescuer by true distance (`errands.js:242-270`); bomb pickup/defuse via `nearestOf` (`:193-207,294,318`).
§21's `:187-207` is now `viewsOf`/`nearestOf` — close enough. Missed consumers: `pickTarget` scores noticed
enemies by *current true* position, not `lastX` (`senses.js:369-372`, inside the 800 ms lost-grace window
`:25,272`); grenade `acceptable()` keeps frags off teammates by true position regardless of LOS
(`grenade.js:112-122`); the team board (M2 below).

**Major 7 (Stronghold single point) — CONFIRMED.** `objectiveGoal` returns the site-rect centre for every bot
on both teams (`errands.js:274-283`, key `sitehold`), no per-id spread — contrast Demolition *support*
attackers' deterministic per-id patch (`:302-312`). Nuances: the goal is snapped to a grid node
(`roam.js:32-38`), so bots pile on one node, same practical result; carrier (`:286-292`) and lowest-id site
defender (`:326-332`) also centre-goal but are single-bot roles. Contested = no points: `stronghold.js:176-179`.
§21's refs (`errands.js:276-283`) are exact.

**Major 8 (navigation lottery) — CONFIRMED core, two corrections.** Pre-warm: before `grid.ready`,
`roam.js:381-383` calls `degraded()` (`:174-197`) — enemy spawn centre in team modes (`:178`), map-bounds
centre in FFA (`:180-181`; §3's blanket claim is team-only), heading re-rolled ±0.45 rad every 1.8-3.3 s
(`:182-183`), random turn at a 1.5 m wall ray (`:187-192`). Watchdog: 3 s (`brain.js:27-28`) of route-driven,
on-ground, <0.9 m progress (`:444-467`) → 700 ms hop-scramble (`:400-416`) + cluster penalty 8 (`:461`).
Route failures: ">6 requests" is the *seventh* failed request — `requestFails` increments only when
`route.request` returns false (`errands.js:110-124`, `route.js:87-91`), retries gated 250 ms (`roam.js:441`),
`> 6` ends the errand (`:442-445`), degraded movement already after >2 (`:448`); planner FAILED ends it
immediately by a separate path (`:428-436`). Cordon 4% / 300 matches / nine variants: verified verbatim,
`shared/maps/cordon.js:24-29`. §12.5 penalties: **"persist forever" is wrong** — `cPenalty` never decays
(`grid.js:305-309`, cap 60; amounts 8/25 at `route.js:30-31,326,332`) so they persist across matches for the
cache entry's life, but eviction beyond 8 maps (`cache.js:79-84`) or restart resets them.

**Major 9 (harness is its own evidence) — CONFIRMED as critique, one omission.** `skill.js:2-6` cites
`dev/harness.js` printouts; `dev/report.js:68-84` verdicts accuracy against bands hard-coded from the same
header — circularity real. §21 missed that the harness also measures kills/min, stuck time, path fails and
think µs mean/p99/p99.9/max (`report.js:10,20,37,81`). "No human-playability criterion exists in evidence":
plausible, but §21 shows no search; treat as unverified absence.

**Major 10 (zombie bot lock) — CONFIRMED, citation incomplete.** `protocol.js:1252-1254` drops inherited
`botCount` entering zombies, but the actual ban is the pair validation `:1304-1307` ("botCount: Graveyard
has no bots") plus private/graveyard-map locks (`:1305-1311`) — §21 cites only the weaker half. Wave
`6 + 4*wave` is `zombies.js:59`, no player-count factor ✓. "Default creation path" solo claim not re-traced.

**Minor 11 (getSkill fallback) — CONFIRMED, upstream verified.** `:79-80` (brace `:81`). Three upstream
layers: settings reject unknown difficulties (`protocol.js:1295-1298`, list `constants.js:207`);
`createBotBrain` re-coerces (`bots/index.js:54`); matchmade tiers from rating mix (`match.js:225-230`,
`accounts/rating.js:152-157`). A settings typo cannot reach `getSkill`; only direct internal callers can.

**Minor 12 (32-dimensional space) — CORRECTED twice.** 36 parameters, not 32. And "every parameter changes"
is false: `pauseScale` recruit = regular = 1.5 (`skill.js:56,64`); `lowMiss`/`triggerHigh` regular = veteran
= 0 (`:64,72`). Monotonic non-strict in the intended direction otherwise holds (`aimDamp` falls = more
overshoot per tier).

**Minor 13 (flinch) — CONFIRMED values.** 3.2°/1.8°/0.9° (`skill.js:57,65,73`); applied on any hit
(`brain.js:489-494`) as random kick + goal jump, pitch biased up (`aim.js:100-105`). Scoped-player symmetry
claim not traced this pass.

**Minor 14 (hammer adsFrom 99) — CONFIRMED.** `:102`; consumed at `gun.js:145` (ADS only `dist >= adsFrom`).
The knife-out role hard-codes a second 99 independently (`fight.js:347`) — a copy §21 didn't note.

### 3. §3-derived claims, rechecked at current lines

- **Notice delay distance² (§3.12):** `senses.js:287-304` as above; 3.2 s is the cap (`:27`), hit ~44.5 m by an
  unaware centred recruit. §21's "at spot range" is the error; §3's 50-60 m claim holds only for the narrow
  centred/still/unaware case. Recruit 60 m/24 m, veteran 95 m (`skill.js:53,69`) ✓.
- **3rd-tick sampling (§3.12):** `STAGGER 3` `senses.js:31,221` ✓ as mechanism, ✗ as delay multiplier
  (elapsed-time accumulation `:247-255`).
- **>6 route failures (§3.14):** `roam.js:442-445` ✓ with seventh-failure/250 ms precision; degraded at
  `requestFails > 2` (`:448`) is what players feel first.
- **Pre-warm wandering (§3.14):** `roam.js:174-197,381-383` ✓ (team-only spawn steering). Warm-up itself is
  sliced: `cache.js:11,56-63,95-100` (0.7 ms slices via timer + per-tick pump).
- **3 s scramble (§3.14):** `brain.js:27-28,400-416,444-467` ✓.
- **BotMatchApi positions (§3.11):** `botApi.js:122-156` ✓ (now `:122-157`); targeting sense-gated
  (`senses.js:231-242`), errands not (`errands.js:187-270`).

### 4. Major issues §21 missed

**M1. Per-tick CPU: structured, but only mean-gated; planner contention is shared.** Each think calls
`api.players()` afresh (`senses.js:201`), rebuilding all views (`botApi.js:122-157`) — from one shared mutable
array per match (`:80-81`), so `senses.players` is valid only inside the current think despite the "never kept
beyond it" comment (`senses.js:99-100`). LOS: non-focus `canSee` = 3 zone raycasts vs solids+blockers+smoke
(`botApi.js:95,107-111,167-176`); focus `sightMask` 3 more (`:178-185`), deduped via `senses.focusMask`
(`fight.js:224`) — a saving naive counts double-charge. Around it: roam glances fire two 30 m bullet rays
every 1.5-4.1 s (`roam.js:501-519`); `canStep` grid/ray probes from strafe, side-steps, grenade dodges
(`motion.js:73-82`, `fight.js:87-101,435`, `grenade.js:361-380`); grenade solves simulate ≤160 projectile
steps per arc, ≤2 arcs per attempt (`grenade.js:45-89,131-151`). The planner budget is *shared per map*:
480 units/tick total, 160 per think (`cache.js:21-22,95-112`) — under bot-count load routes queue and bots
stand turning aim while PLANNING (`roam.js:456-460`), a stall §21 attributes only to pre-warm/failures.
Gate: suite asserts only mean think <0.3 ms, 8 bots, testrange (`tests/bots-brain.test.js:611-613`); the dev
harness computes p99/p99.9/max (`report.js:37`) but targets only the mean (`:81`). No p99 gate exists.

**M2. Team intel channels are omniscient beyond errands.** A fighting bot call-outs its seen enemy to the
whole side every tick (`fight.js:298-302` → `team.js:39-45`); teammates route to it fresh for 7 s and to
stale leads/pings up to 45 s (`team.js:13-16,139-188`, `roam.js:139-145`), responder caps 2 (team) / 9 (FFA)
(`roam.js:115`). Every other player's fire event pings the board for all own-side brains (`brain.js:486-488`,
`team.js:99-105`). No hearing roll, distance or LOS gate on receipt. Fire pings have a human minimap analogue
(`team.js:6-7`); instant global call-outs do not. §21 mentions neither channel.

**M3. Veteran-only posed-head perception hides outside the skill table.** `posedEye` (`botApi.js:105-106,175,
184`) gives veteran viewers posture-offset head centres in `canSee`/`sightMask`; recruit/regular test the
unposed head. `fight.js:258-263` aims veterans at the posed head (`hx/hy/hz`, `botApi.js:141-144`), zero
offset for other tiers. A binary tier-locked advantage — strongest against lean/pose play, exactly where
Blocker 3 says bots are stiff — appears nowhere in §21 or its table.

**M4. Mode-blindness beyond the Stronghold point.** `objective()` exposes next hill, rotation clock and
relocation (`botApi.js:244-253`) and plant/defuse deadlines (`:262-265`); `objectiveGoal` consumes none
(`errands.js:236-336`) — no pre-rotation, no urgency ordering, nearest-defender-only defuse (`:317-325`).
Revive, which outranks bomb/site, targets only the *lowest-id* downed ally (`:244-249`): a second downed
teammate waits. Mode branches exist in exactly three places (team side key `team.js:90`, `roam.js:84,178`,
errands `:276,284`); FFA is TDM-minus-team. Structurally `BotMatchApi` has no zombie view (players/projectiles/
objective only, `botApi.js:122-270`): lifting the ban fields bots that cannot perceive the mode's enemies.

**M5. Zombie ban enforcement is one layer deep.** The reject lives only in settings validation
(`protocol.js:1304-1307`). `syncBots`/`addBot` seat bots by `room.settings.botCount` with no mode check
(`roomBots.js:48-58,95-107`); Quick Play builds settings directly (`roomManager.js:327-330`); match seating
builds a brain for any `isBot` regardless of mode (`match.js:202-212`). Pools exclude zombies today, so this
is defense-in-depth debt, not a live hole — but §21 presents the ban as a bot-system property when it is a
property of one settings function.

**M6. Fault path silently benches bots to statues.** `bots/index.js:35,59-80` catches think/onEvent errors,
recovers, rethrows after >5 faults; match installs `IDLE_BRAIN` for the rest of the match, logging once
(`match.js:207-210,422-429`). Six faults = a statue for the match. §21's silent-degradation theme (minor 11)
misses its most player-visible instance.

*Gaps (honest): no bot match played or spectated and no CPU profile run this pass — CPU costs are call-graph
counts from source, not measurements; Cordon occupancy and harness bands are authors' printed claims re-read,
not re-measured; §21's "no human-playability criterion exists" and the scoped-flinch symmetry were not
searched repo-wide; line numbers are current-tree and will drift.*
