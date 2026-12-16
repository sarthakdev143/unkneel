# Stamina and Movement Weight Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Sprinting costs a stamina pool (replacing the tactical charge) that the server enforces, prediction replays exactly, and bots obey.
- Jumps fall faster and landings bite.
- The camera, gun, sound and HUD make all of this felt.

**Architecture:**
- **The pool:** `stamina` (0..1), `staminaDelay` and `winded` are `PlayerState` fields. One helper in `shared/sim/movement.js` spends and refills the pool at the end of every `stepMovement` path. The server's idle path therefore refills it too.
- **Gravity and landing:** a fall-gravity multiplier is chosen from `vy` before each tick's gravity, which leaves the rise (and so the apex) untouched. A new `airTime` field gates a one-off landing slow-down.
- **Wire:** all four fields ride the existing `self` block; `PROTOCOL_VERSION` 4 → 5 and `SIM_REVISION` 2 → 3.
- **Client:** everything else is client-only. The client reads the pool through `ctx.game.getLocalState()`; `LocalView` does not change.

**Tech Stack:** plain ES modules, `node:test`, three.js r187 (viewmodel), Web Audio (procedural synthesis), DOM HUD.

**Spec:** `docs/superpowers/specs/2026-11-14-stamina-movement-design.md`

## Global Constraints

### Stamina (the spec's table, exactly)
- **Plain sprint:** full → empty in 8 s.
- **Tactical sprint:** 3× drain; it needs ≥ 25% to start.
- **Costs:** jump 10%, mantle 8%, slide start 6%.
- **Recovery:** starts 0.9 s after the last spend. A full refill takes 4.5 s standing or crouched, and 6.5 s walking.
- **Winded:** at 0 there is no sprint and no tactical sprint until 30% is back. Jumping, sliding and mantling still work.

### Jump and landing
- **Descent:** gravity × 1.3 while falling (`vy < 0` before this tick's gravity). The discrete apex stays 1.0345 m.
- **Landing:** horizontal speed × 0.82, applied once. It needs more than 0.15 s of airtime and never fires on stairs or step-ups.

### Feel
- The camera dip scales with fall speed, to at most 0.22 m. There is a landing thud.
- The head bob gets a footfall impact.
- Viewmodel look-lag sway is cut by 35%.
- The sprint FOV kick drops from 5% to 3%.
- Breathing gets heavier below 35% stamina, and a gasp plays at 0.
- The HUD gets a slim stamina bar under health. It shows only when the pool is not full and fades out when it is.

### Must not change
- Stamina never touches aim or bullets.
- Walk, sprint and crouch speeds, `JUMP_VELOCITY`, `GRAVITY`, and `ACCEL_GROUND` / `DECEL_GROUND` / `ACCEL_AIR` (40 / 46 / 6) stay as they are.

### Determinism
- All sim trig uses `detSinCos`.
- Every count-down or count-up in `movement.js` snaps with `TIMER_EPS` (1e-9). The pool lands on exactly `0` and exactly `1`.
- The pool lives in `stepMovement`, because `server/matchPlayers.js` `idleStep` calls it alone.

### Wire
- `tacCharge` is removed. `stamina`, `staminaDelay`, `winded` and `airTime` are added.
- `PROTOCOL_VERSION` is 5 and `SIM_REVISION` is 3.

### CONTRACT
- `docs/CONTRACT.md` changes in the same commit as the behaviour it describes.
- §3 is `shared/types.js` verbatim.
- The 4.5 `self` table and "Total wire length" are **regenerated from `PLAYER_STATE_FIELDS`**, never hand-edited. Use three column groups, and write `k–k+1` with an en dash for `n2`/`w2`.
- The 13.1 `MOVE = {…}` line is deep-equalled against the object, so it lists every key.

### Process
- **Anchors:** this plan runs after the aim/optics plan, which edits `cameraFeel.js`, `client/src/ui/hud/*` and `hud/preview.js`. Anchor every edit by symbol name, never by line number, and append to lists such as `SCENES`.
- **TDD:** every behaviour change starts with a failing test. Before committing, break the fix and watch the test fail (mutation check).
- **No loosening:** a failing reach, map or bot-nav test is a finding to report, never a threshold to widen. The same goes for an expected tick count quoted here that the run contradicts: report it.
- **Full suite:** `npm test` must be green at the end of every task.

## Review Focus

1. **Sprint held through exhaustion.** The sprint stops on the tick the pool empties, the player walks, and the sprint resumes by itself at 30%, flipping exactly once, with no flicker. Test: Task 1 (`'stamina: a sprint drains …'`).
2. **A server ack that lands across the winded edge, and a stalled client coasted by idle steps.** The prediction replays `stamina` / `staminaDelay` / `winded` exactly, and idle steps refill the pool. Tests: Task 1 (prediction test, and the idle-step test extension).
3. **Jump, then slide on the first grounded tick, with the slowest gun (Bulwark).** It is still a slide, although the landing leaves 4.87 m/s, under `SLIDE_MIN_SPEED` 5.0. Test: Task 2.
4. **Sprinting over testrange stairs and ramps, and walking onto a 0.4 m step.** Never a landing, never slowed. Test: Task 2 (an assertion on the existing stairs and step-up tests).
5. **Dying while winded, then respawning.** The new life starts with a full pool, not winded, and the HUD bar is hidden. Tests: Task 1 (`resetForSpawn`) and Task 5 (HUD).

---

### Task 1: The stamina pool replaces the tactical charge (protocol 5)

Removing `tacCharge` is atomic. The sim, every reader (client tac request, bots), the tests and the CONTRACT all change in this one task.

**Files:**
- Modify: `shared/constants.js` (`MOVE`, `PROTOCOL_VERSION` and its comment)
- Modify: `shared/playerState.js` (`PLAYER_STATE_FIELDS`)
- Modify: `shared/types.js` (`PlayerState` typedef)
- Modify: `shared/sim/movement.js` (`stepTacSprint`, `rechargeTac`, `stepMantle`, `stepMovement`)
- Modify: `client/src/core/input.js` (`heldBits`, the tac re-press check)
- Modify: `server/bots/brain.js` (constructor, `_finish`)
- Modify: `docs/CONTRACT.md` (§3, 4.1 "Versioning", the 4.5 `self` table, 5.2 rules 2, 5 and 13 plus the idle paragraph, 13.1)
- Test: `tests/sim-movement.test.js`, `tests/sim-determinism.test.js`, `tests/netplay-prediction.test.js`, `tests/shared-protocol.test.js`, `tests/shared-rules.test.js`, `tests/core-input.test.js`, `tests/bots-brain.test.js`

**Interfaces:**
- Produces, in `MOVE`:
  - `STAMINA_SPRINT_TIME: 8` (seconds of plain sprint from full to empty)
  - `STAMINA_TAC_DRAIN: 3`
  - `STAMINA_TAC_MIN: 0.25`
  - `STAMINA_JUMP: 0.1`
  - `STAMINA_MANTLE: 0.08`
  - `STAMINA_SLIDE: 0.06`
  - `STAMINA_DELAY: 0.9`
  - `STAMINA_REST_TIME: 4.5`
  - `STAMINA_WALK_TIME: 6.5`
  - `STAMINA_RESUME: 0.3`
- Removes `TAC_SPRINT_TIME`, `TAC_RECHARGE_TIME` and `TAC_SPRINT_MIN`. `TAC_SPRINT_MULT` 1.2 and `TAC_SPRINT_OUT_MULT` 1.6 stay.
- Produces three `PlayerState` fields in place of `tacCharge`, right after `tacSprinting`: `['stamina','n',1]`, `['staminaDelay','n',0]`, `['winded','b',false]`. The `self` wire grows from 69 to 71.
- **Why `winded` is a field, not derived:** stamina 0.2 with `staminaDelay` 0 is reached two ways:
  - by stopping a sprint at 20%, and then the player may sprint;
  - by refilling from 0, and then the player may not.

  `sprinting` cannot tell them apart, because jump, ADS, fire and reload all clear it. Prediction compares every field, so the flag must be on the wire.
- Produces, in `movement.js` (module-private), `stepStamina(state: PlayerState, spend: number, dt: number): void`, run once at the end of every `stepMovement` path:
  - **spend > 0:** `stamina = max(0, stamina − spend)` (snapped), and `staminaDelay = STAMINA_DELAY`. On reaching 0, also `winded = true` and `tacSprinting = false`.
  - **else, `staminaDelay > 0`:** it counts down by `dt` (snapped).
  - **else, `stamina < 1`:** it rises by `dt / STAMINA_REST_TIME` when `crouched` or horizontal speed ≤ 1 m/s (`FOOTSTEP_MIN_SPEED`, after this tick's move), otherwise by `dt / STAMINA_WALK_TIME`. It is snapped to 1.
  - **then:** `winded` clears once `stamina ≥ STAMINA_RESUME − TIMER_EPS`.
- `stepTacSprint(state, b, pressed, wasGround): void` loses `dt` and the charge.
- Produces `PROTOCOL_VERSION = 5`.
- **Tick counts these imply:** a sprint from full lasts 480 ticks and a tactical sprint 160. The delay is 54 ticks after the spending tick, and recovery starts on the 55th. 0 → 30% takes 81 ticks standing and 117 walking.

- [ ] **Step 1: Write the failing sim tests** in `tests/sim-movement.test.js`.
  - Replace the "tactical sprint" section with a "stamina and tactical sprint" section. Use the existing `actor` / `arena` helpers.
  - `'stamina: a sprint drains 1/STAMINA_SPRINT_TIME per second; at 0 the player is winded and walks, and the sprint comes back by itself at STAMINA_RESUME'`:
    - From x = -38, `SPRINT|FORWARD` for 60 ticks. Assert `near(stamina, 1 - 60/480, 1e-9)` and `staminaDelay === MOVE.STAMINA_DELAY`.
    - Set `stamina = 0.05` and keep sprinting. The pool empties after 24 ± 1 ticks. On that tick: `stamina === 0`, `winded`, and `sprinting` is still true.
    - On the next tick (same buttons): `!sprinting`. Within 4 ticks, `near(hspeed, MOVE.WALK_SPEED)`.
    - Keep holding for 231 more ticks and record the `sprinting` transitions. There is exactly one, false → true, on the 172nd tick after the empty tick (± 1; that is 54 delay ticks, then 117 walking-rate ticks, then the next tick). On it, `!winded`.
  - `'stamina: recovery waits STAMINA_DELAY, then refills in STAMINA_REST_TIME standing or crouched and STAMINA_WALK_TIME on the move, and stops at exactly 1'`:
    - **Standing:** set `stamina 0.5, staminaDelay 0`, then 60 ticks of `0`. Expect `near(0.5 + 60/270, 1e-9)`.
    - **Crouched:** after 20 ticks of `CROUCH`, the same gives the same value.
    - **Walking:** after 20 ticks of `FORWARD`, the same with `FORWARD` gives `near(0.5 + 60/390, 1e-9)`.
    - **Cap:** `0.999` plus 10 ticks gives `stamina === 1`.
    - **Delay:** a jump from full leaves `near(stamina, 0.9, 1e-12)` and `staminaDelay === MOVE.STAMINA_DELAY`. After 54 more ticks of `0`, stamina is unchanged and `staminaDelay === 0`. One more tick and `stamina > 0.9`.
  - `'stamina: a jump costs STAMINA_JUMP, a slide STAMINA_SLIDE, a mantle STAMINA_MANTLE, each also on an empty pool, which leaves the player winded'`:
    - **Slide:** after 30 sprint ticks, a `CROUCH` press gives `out.slideStart` and exactly `before − 0.06`. The slide tick is not a sprint tick: no drain.
    - **Mantle:** use the 1.3 m crate setup from the mantle tests, with `FORWARD|JUMP` and no sprint run-up. It starts a mantle and costs exactly `0.08`. `out.jumped` is set, but there is no jump cost.
    - **Empty pool:** at stamina `0.04`, a jump still jumps; the result is `stamina === 0`, `winded`. Winded at 0, a mantle still starts, and `staminaDelay === MOVE.STAMINA_DELAY`. At full sprint speed with stamina `0.03`, a `CROUCH` press slides and leaves `winded`.
  - `'winded only from an empty pool: a sprint stopped at 20% starts again at once; a respawn refills the pool'`:
    - `stamina 0.2, winded false`, then `SPRINT|FORWARD` for one tick: `sprinting`.
    - `stamina 0.2, winded true`: `!sprinting`.
    - `resetForSpawn` on a state with `stamina 0, staminaDelay 0.4, winded true` gives `1 / 0 / false`.
  - Rewrite `'tactical sprint: TAC_SPRINT on a sprint …'` as `'tactical sprint: TAC_SPRINT on a sprint runs TAC_SPRINT_MULT faster and drains STAMINA_TAC_DRAIN times as fast; at 0 the player is winded'`:
    - Keep the speed assertions.
    - Over one tactical tick, `Δstamina` is `near(3/480, 1e-12)`.
    - From `stamina = 1` at its start, it lasts 160 ± 1 ticks. Then `!tacSprinting`, `winded`, and on the next tick neither sprint nor tac, with `SPRINT|FORWARD|TAC` held.
    - **Start gate:** on a sprinting actor, let go of TAC for one tick, then set `stamina = 0.24` and press TAC: no tac. Do the same with `0.25` set just before the press: it starts. The release tick drains, so set the value after it.
  - Rewrite `'tactical sprint: one per press; held on after …'`:
    - 600 ticks held still give 2 `tacSprinting` transitions.
    - Then set `stamina = 1, winded = false`. Release one tick, then press: it is on.
  - Mantle test `'mantle: no knife swing, throw or reload starts mid-climb; …'`:
    - Drop `tacCharge`.
    - Rename the tail to `stamina waits out its delay during the climb`.
    - Assert that `stamina` after the start tick equals `stamina` at the end of the presses.
  - `'stepMovement alone (the server idle step) …'`:
    - After the 12 sprint ticks, set `s.stamina = 0.5`.
    - After the 120 idle steps, assert `near(s.stamina, 0.5 + 66 / (MOVE.STAMINA_REST_TIME * 60), 1e-9)`: 54 delay ticks, then 66 standing ticks.
- [ ] **Step 2: Write the failing wire, fuzz, prediction and pin tests.**
  - `tests/shared-protocol.test.js`: `assert.equal(PROTOCOL_VERSION, 5, '5: stamina, staminaDelay and winded replace tacCharge in self; 4 was the melee press buffer')`.
  - `tests/shared-rules.test.js`:
    - `PROTOCOL_VERSION === 5`.
    - `names` has `stamina`, `staminaDelay` and `winded`, but not `tacCharge`.
    - `names.indexOf('stamina') === names.indexOf('tacSprinting') + 1`.
  - `tests/sim-determinism.test.js` fuzz loop, one `assert.fail` each:
    - `0 ≤ stamina ≤ 1`
    - `0 ≤ staminaDelay ≤ STAMINA_DELAY`
    - `stamina === 0 ⇒ winded`
    - `winded ⇒ stamina < STAMINA_RESUME`
    - `tacSprinting ⇒ stamina > 0`
    - `prev.winded && s.sprinting` is a failure (`a winded player sprinted`)
  - `tests/netplay-prediction.test.js`, `'reconcile: a sprint into the winded edge replays the pool exactly'`. History is `CMD_RING` = 120 deep, so the disagreeing ack must be recent:
    - Step `FORWARD|SPRINT` cmds with `yaw = -Math.PI / 2 + i * 0.012` (it circles on testrange) until the truth's `winded` first goes true, at cmd `F`. Then step 10 more cmds, so `N = F + 10`.
    - Ack every other tick, 3 to 14 ticks back, as in the existing replay test. Every ack is `IN_SYNC`.
    - Then ack `N − 20` with `stamina −= 0.01`. That pool empties about 5 cmds earlier, so the replay itself crosses the winded edge.
    - Expect `CORRECTED`, a replay equal to the straight run from that state (`diffStateFields` empty), and `pred.stats.fields.stamina >= 1`.
- [ ] **Step 3: Run them and confirm they fail.**
  - Run: `node --test tests/sim-movement.test.js tests/sim-determinism.test.js tests/netplay-prediction.test.js tests/shared-protocol.test.js tests/shared-rules.test.js`
  - Expected: FAIL (`stamina` undefined, PROTOCOL 4).
- [ ] **Step 4: Implement the pool.**
  - `shared/constants.js`: the `MOVE` keys above, with a comment block pointing at CONTRACT 5.2 rule 13. `PROTOCOL_VERSION = 5`, with the doc line `5: stamina (stamina, staminaDelay, winded) replaces tacCharge in self`.
  - `shared/playerState.js`: the three fields replace `tacCharge`. `resetForSpawn` needs nothing: the defaults are the full pool.
  - `shared/types.js`: three `@property` lines replace `tacCharge`.
    - `stamina`: 0..1 sprint pool (CONTRACT 5.2 rule 13), full = 1.
    - `staminaDelay`: seconds until the pool starts to refill (`STAMINA_DELAY` after any spend).
    - `winded`: spent to 0; no sprint or tactical sprint until stamina is back to `STAMINA_RESUME`.
  - `shared/sim/movement.js`:
    - Delete `rechargeTac`. `stepMantle` no longer refills anything.
    - **Sprint gate:** `state.sprinting = sprintReady && !state.winded && !state.crouched && !state.sliding`. `sprintReady` itself stays stamina-free, because it also gates slide starts.
    - **`stepTacSprint`:**
      - A start needs a press edge, `sprinting` and `stamina >= STAMINA_TAC_MIN`.
      - Going on needs `held && (sprinting || carried) && stamina >= TIMER_EPS`.
    - **`spend` accumulates over the tick:**
      - `STAMINA_SLIDE` when a slide starts.
      - `STAMINA_MANTLE` when a mantle starts (instead of any jump cost).
      - `STAMINA_JUMP` when `jumped`.
      - After `stepTacSprint`: `dt * STAMINA_TAC_DRAIN / STAMINA_SPRINT_TIME` while `tacSprinting`, including the airborne carry; else `dt / STAMINA_SPRINT_TIME` while `sprinting`.
    - **Call `stepStamina` three times:**
      - `stepStamina(state, 0, dt)` in the mantle-in-progress early return.
      - `stepStamina(state, spend + MOVE.STAMINA_MANTLE, dt)` in the mantle-start return, after `stepMantle`.
      - `stepStamina(state, spend, dt)` after the footsteps block, before `blendCrouch`.
- [ ] **Step 5: Port the two readers and their tests.**
  - `client/src/core/input.js` `heldBits`: the "refused on a sprinting tick" check becomes `s.stamina >= MOVE.STAMINA_TAC_MIN`.
  - `tests/core-input.test.js`, `'tactical sprint follows the predicted state …'`: `tacCharge: 3` becomes `stamina: 1`. `= 0` stays 0, `= 3` becomes `= 1`, and `0.2` stays 0.2 (under 0.25). Comments say "stamina".
  - `server/bots/brain.js`:
    - Add two module constants: `BOT_SPRINT_RESUME = 0.6` (a winded bot walks until its stamina is back to this) and `BOT_TAC_STAMINA = 0.5`.
    - Add a field `this.catchBreath = false`, reset where `tacMood` is rolled for a life.
    - In `_finish`, first set `catchBreath = true` if `me.winded`; else, if `me.stamina >= BOT_SPRINT_RESUME`, set it to false.
    - The SPRINT branch also requires `!this.catchBreath`.
    - The TAC condition becomes `me.tacSprinting || (me.sprinting && me.stamina >= BOT_TAC_STAMINA)`.
  - `tests/bots-brain.test.js`, `'tactical sprint: a roaming veteran …'`:
    - The charge hack becomes `if (body.state.tacSprinting && body.state.stamina > 0.3) body.state.stamina = 0.3;`.
    - Add a per-tick assertion: `!(fields.buttons & BUTTON.SPRINT) || !body.state.winded` (`'no SPRINT while winded'`).
    - Count winded ticks and assert `> 0`.
    - Keep `worstIdle <= 2` and `starts >= 2`.
- [ ] **Step 6: Update the CONTRACT.**
  - §3: paste `shared/types.js`.
  - 4.1 "Versioning": "currently **5**: the stamina pool (`stamina`, `staminaDelay`, `winded` in `self`, replacing `tacCharge`); 4 was the melee press buffer; …".
  - 4.5: regenerate the table from `PLAYER_STATE_FIELDS` with a throwaway script; never hand-edit it. Use three column groups, rows of `| k | \`name\` | \`kind\` |`, and `k–k+1` with an en dash for `n2`/`w2`. The total is 71.
  - 5.2 rule 2:
    - Add "not winded (rule 13)" to the sprint conditions.
    - Rewrite the tactical paragraph around the pool: start at `stamina ≥ STAMINA_TAC_MIN`; drain at `STAMINA_TAC_DRAIN` × the sprint rate, the airborne carry included; it ends when the pool empties.
    - The client's refusal reads "too little stamina".
  - 5.2 rule 5: "everything in rule 2 except the stance and the stamina gate".
  - New 5.2 rule 13, **Stamina**, covering:
    - the costs;
    - that costs on one tick add up, the action always happens, and the pool clamps at 0;
    - the delay;
    - the two refill rates, and what counts as standing;
    - winded and its 30% resume;
    - the tick counts from the Interfaces block;
    - that the pool lives in `stepMovement`, so idle steps refill it.
  - 13.1: `PROTOCOL_VERSION = 5`; regenerate the `MOVE = {…}` line from the object.
- [ ] **Step 7: Run the tests and confirm they pass.**
  - Run: `node --test tests/sim-movement.test.js tests/sim-determinism.test.js tests/netplay-prediction.test.js tests/shared-*.test.js tests/core-input.test.js tests/bots-brain.test.js`, then `npm test`.
  - Expected: all PASS.
  - An older test that now sprints into an empty pool is fixed by starting that attempt with a fresh pool, never by changing a stamina rule.
  - Mutation check: drop `!state.winded` from the sprint gate and watch the winded tests fail.
- [ ] **Step 8: Commit.** Message: `Stamina: one pool replaces the tactical charge (sprint 8 s, tac 3x, jump/mantle/slide costs, winded until 30%), protocol 5; bots and the tac request read it`.

### Task 2: A heavier jump: fall gravity, the landing slow-down, `airTime`

**Files:**
- Modify: `shared/constants.js` (`MOVE`, `SIM_REVISION` and its comment, the `PROTOCOL_VERSION` 5 comment)
- Modify: `shared/playerState.js` and `shared/types.js` (`airTime`)
- Modify: `shared/sim/movement.js` (`stepMantle`, `stepMovement`)
- Modify: `docs/CONTRACT.md` (§3, 4.5, 5.2 rules 5, 7 and 9, 13.1)
- Test: `tests/sim-movement.test.js`, `tests/sim-determinism.test.js`, `tests/shared-rules.test.js`

**Interfaces:**
- Consumes (Task 1): the `stepStamina` call sites and the PROTOCOL 5 bump. The protocol stays 5, because nothing has shipped between the tasks.
- Produces, in `MOVE`:
  - `FALL_GRAVITY_MULT: 1.3`
  - `LAND_SPEED_MULT: 0.82`
  - `LAND_SLOW_AIRTIME: 0.15`
- Produces `SIM_REVISION = 3`.
- Produces the field `['airTime','n',0]`, placed right after `fallPeakY`. The `self` wire grows to 72. It is the seconds since leaving the ground:
  - It grows by `dt` on every tick that ends airborne.
  - The landing tick leaves it unchanged.
  - The first tick that starts on the ground reads it, then zeroes it.
  - `stepMantle` zeroes it on every tick: a climb is not airtime.
- **Why `airTime` is a field, not derived:** no existing field measures time in the air. `fallPeakY` measures height, and a jump up onto 1.0 m cover is airborne for about 0.4 s yet lands only a few centimetres below its peak, at about 1 m/s. Only a timer gets the spec's "> 0.15 s" right for it.
- Produces these numbers, which Task 3 consumes: a flat jump lands at about 7.43 m/s `out.landSpeed`, after 37 ticks of motion (36 ticks ending airborne). A sprint jump covers 4.26 m (was 4.49), a slide jump 5.55 m (was 5.85). A 9 m/s "hard" landing now comes from a 1.56 m drop (was 2.03 m).

- [ ] **Step 1: Write the failing tests** in `tests/sim-movement.test.js`.
  - **Jump test** `'jump: one per press, apex just over a metre, …'`:
    - Air ticks: `air >= 35 && air <= 37`, with the comment "rise 19 ticks at GRAVITY, fall at GRAVITY × FALL_GRAVITY_MULT: 36".
    - Landing speed: `out.landSpeed > 7.2 && out.landSpeed < 7.7`.
    - Add `Math.abs(apex - 1.0344) < 1e-3`.
    - Add: every airborne tick's `vy` change is `-GRAVITY * DT` while the previous `vy > 0`, and `-GRAVITY * FALL_GRAVITY_MULT * DT` while it is `< 0` (near, 1e-9; skip the landing tick).
  - **Falls test:**
    - Speed check: `Math.abs(out.landSpeed - Math.sqrt(2 * MOVE.GRAVITY * MOVE.FALL_GRAVITY_MULT * h)) < MOVE.GRAVITY * MOVE.FALL_GRAVITY_MULT * DT * 1.5`.
    - Hard landing: `out.landSpeed > MOVE.HARD_LANDING_SPEED` iff `h > 1.6`. `HARD_LANDING_SPEED` stays 9, so a 2 m drop is now hard.
  - New `'landing: after more than LAND_SLOW_AIRTIME in the air, horizontal speed × LAND_SPEED_MULT once, then the ground acceleration takes over; a short hop and a mantle are not slowed'`:
    - **KR-7 sprint jump**, with `FORWARD|SPRINT` held:
      - On the landing tick, `near(hspeed, MOVE.SPRINT_SPEED * MOVE.LAND_SPEED_MULT, 1e-9)`.
      - The next tick is faster.
      - Two ticks after the landing, `near(hspeed, MOVE.SPRINT_SPEED)`.
    - **Pinned state** (`onGround false`, `y 0.02`, `vy -1`, `vx 6`, buttons `0`):
      - With `airTime = 9 * DT`, the landing keeps `hspeed === 6`.
      - With `airTime = 10 * DT`, it becomes `near(6 * 0.82)`.
      - In both cases `airTime` still holds its value on the landing tick and is `0` one grounded tick later.
    - **Mantle:** on the mantle's `landed` tick, with FORWARD held, `near(hspeed, MOVE.MANTLE_EXIT_SPEED)`.
  - New `'slide: a sprint-jump with the Bulwark still slides on the first grounded tick'` (Review Focus 3):
    - Loadout `{ primary: 'bulwark', secondary: 'p9', tactical: 'flash' }`.
    - 60 ticks of `0`, 30 of `FORWARD|SPRINT`, then a jump. Hold `FORWARD|SPRINT` until `out.landed`.
    - Assert `hspeed < MOVE.SLIDE_MIN_SPEED`: the exemption is exercised.
    - Then `FORWARD|SPRINT|CROUCH` for one tick gives `out.slideStart`.
  - **Stairs and step-up** (Review Focus 4):
    - The existing stairs test already fails on any `out.landed`; keep it.
    - In `'step-up through stepPlayer: 0.4 m …'`, assert no `out.landed` on any tick of the 0.4 m walk. The slow-down only exists on a landing.
  - `tests/sim-determinism.test.js` fuzz: `airTime >= 0`; `prev.onGround && s.onGround ⇒ s.airTime === 0`.
  - `tests/shared-rules.test.js`: `names.indexOf('airTime') === names.indexOf('fallPeakY') + 1`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/sim-movement.test.js tests/sim-determinism.test.js tests/shared-rules.test.js`
  - Expected: FAIL (land speed 6.4, no `airTime`).
- [ ] **Step 3: Implement it in `shared/sim/movement.js` and the constants.**
  - **Gravity:** `state.vy -= MOVE.GRAVITY * (state.vy < 0 ? MOVE.FALL_GRAVITY_MULT : 1) * dt`. The test reads `vy` after `if (jumped) vy = JUMP_VELOCITY`, so the rise and the grounded tick (vy 0) keep plain gravity.
  - **Top of `stepMovement`,** after `wasGround`: `const landedFrom = wasGround ? state.airTime : 0;` and, if `wasGround`, `state.airTime = 0`.
  - **Slide-start speed check:** the minimum is `SLIDE_MIN_SPEED * LAND_SPEED_MULT` when `landedFrom > LAND_SLOW_AIRTIME + TIMER_EPS`, otherwise `SLIDE_MIN_SPEED`. This undoes the slow-down for rule 5's "slide on the first grounded tick".
  - **Collision section:**
    - On `!wasGround` landing, when `state.airTime > LAND_SLOW_AIRTIME + TIMER_EPS`, multiply `vx`, `vz` by `LAND_SPEED_MULT`. That means strictly more than 9 airborne ticks.
    - In the airborne branch, `state.airTime += dt`.
  - **`stepMantle`:** `state.airTime = 0`.
  - **Constants:** add the `MOVE` keys. `SIM_REVISION = 3`, with the doc line `3: fall gravity × FALL_GRAVITY_MULT and the landing slow-down (CONTRACT 5.2 rules 7, 9)`. Extend the protocol-5 doc line with `and airTime`.
  - **State:** add the `airTime` field and its `@property` line ("seconds airborne; kept through the landing tick, 0 from the next grounded tick").
- [ ] **Step 4: Update the CONTRACT.**
  - §3: paste `shared/types.js`.
  - 4.1 "Versioning": add `airTime` to the protocol-5 sentence.
  - 4.5: regenerate the table from `PLAYER_STATE_FIELDS`, in the same format as Task 1 (three column groups, an en dash for 2-wide kinds). The total is 72.
  - 5.2 rule 5: the landing exemption.
  - 5.2 rule 7: the fall multiplier, "the apex is unchanged: 1.034 m", 37 ticks of flight on flat ground, the sprint-jump distance 4.26 m and the slide-jump distance 5.55 m.
  - 5.2 rule 9: the slow-down, its airtime gate, and "never on step-up, snap or mantle".
  - 13.1: `SIM_REVISION = 3`; regenerate the `MOVE` line.
  - No metre-valued gap claim exists in 5.2. Rule 12's "under 2.59 m" rests on the apex, which is unchanged.
- [ ] **Step 5: Run the movement tests and the full re-run of reach, maps and nav.**
  - Run: `node --test tests/sim-movement.test.js tests/sim-determinism.test.js tests/shared-reach.test.js tests/map-*.test.js tests/bots-nav.test.js tests/bots-brain.test.js tests/integration-botmatch.test.js tests/shared-contract.test.js`, then `npm test`.
  - Expected: all PASS.
  - `jumpClosure` in `shared-reach.test.js` stays as it is. Its symmetric `flight()` is an upper bound on the new, shorter arc, so the containment tests stay valid. Say so in the commit body.
  - A failing reach, map, nav or bot test is a finding to report, with the failing case. Never widen a threshold or an allowance (`GAP_TOP`, tick windows) to make it pass.
  - Mutation checks:
    - Drop the `landedFrom` exemption and watch the Bulwark test fail.
    - Remove the airtime gate (slow every landing) and watch the 9-tick case fail.
- [ ] **Step 6: Commit.** Message: `Movement weight: gravity x1.3 while falling (apex unchanged), landing x0.82 after >0.15 s airborne, airTime on the wire; SIM_REVISION 3`. Tasks 1 and 2 reach `main` together. They share protocol 5, and the `self` layout moves from 71 to 72 between them; `BUILD_ID` turns away a stale client either way.

### Task 3: Camera and gun weight (client)

**Files:**
- Modify: `client/src/game/cameraFeel.js` (`landingDip`, the feel constants, `createCameraFeel`: a new spring, `onFootstep`, `update`)
- Modify: `client/src/game/localPlayer.js` (`emitLocal`: pass the footstep kind)
- Modify: `client/src/view/layers.js` (look lag)
- Modify: `docs/CONTRACT.md` 7.6 (the `'first'` row lists "footfall impact")
- Test: `tests/netplay-camera.test.js`, `tests/viewmodel-choreo.test.js`

**Interfaces:**
- Consumes (Task 2): `out.landSpeed` of about 7.43 m/s for a flat jump. `EV.FOOTSTEP` payload `kind` is `'walk' | 'sprint' | 'crouch'`.
- Produces `landingDip(speed: number): number = clamp((speed − 1.5) × 0.016, 0, 0.22)` (`LAND_DIP_PER_MPS = 0.016`, `LAND_DIP_MAX = 0.22`).
- Produces `feel.onFootstep(kind = 'walk'): void`. It keeps the bob-phase snap and punches a footfall spring (`omega 26`) by `-FOOTFALL_DIP` (`0.0045` m) × `BOB_SPRINT` for sprint or × `BOB_CROUCH` for crouch. `update` adds `footfall.x × (1 − BOB_ADS_FADE × ads)` to `out.up`.
- Produces `SPRINT_FOV = 0.03`.
- Produces `export function lookLag(heavy: number, ads: number): number = (0.42 + 0.12 × heavy) × (1 − 0.72 × ads) × LOOK_LAG_SCALE` with `LOOK_LAG_SCALE = 0.65`. The sway clamps become `±0.055` (yaw) and `±0.045` (pitch), 0.65 × the old ones.
- `layers.onLand` is unchanged: it already scales with speed, and the faster landings deepen it by themselves.

- [ ] **Step 1: Write the failing tests.**
  - `tests/netplay-camera.test.js`, the `landingDip` block:
    - `landingDip(1) === 0`.
    - `landingDip(MOVE.JUMP_VELOCITY)` lies in `(0.06, 0.1)`.
    - Proportionality as before.
    - `landingDip(60) === 0.22`.
  - `'feel: landing dips in proportion …'`: `jump.low` lies in `(-0.1, -0.06)`; the rest is unchanged.
  - `'feel: sprint opens the FOV …'`: `sprintFov > 1.02 && sprintFov < 1.04`.
  - New `'feel: each local footstep lands a quick dip on the footfall: deeper sprinting, shallower crouched, all but gone in ADS'`, using `peak(feel, 'up', 0.3, still)` after one `onFootstep`:
    - `'walk'`: the peak lies in `(0.003, 0.006)`.
    - `'sprint'`: more than walk × 1.3.
    - `'crouch'`: less than walk.
    - With `{ ...still, ads: 1 }`: less than walk × 0.15.
    - After 0.25 s, `|out.up| < 2e-4`.
  - The bob tests must still pass unchanged; they never call `onFootstep`.
  - `tests/viewmodel-choreo.test.js`, new `'look lag: the weapon trails the view 35% less, within tighter limits'`:
    - `near(lookLag(1, 0), 0.54 * 0.65)` and `near(lookLag(1, 1), 0.54 * 0.28 * 0.65)`.
    - Build `S` with `createSample`/`sampleState`, as the tactical-sprint layers test does. Run 10 frames at yaw 0, then one frame at yaw 0.35 (weight 3.4). After it, `Math.abs(layers.swayYaw)` lies in `(0.04, 0.059)`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/netplay-camera.test.js tests/viewmodel-choreo.test.js`
  - Expected: FAIL (cap 0.16, FOV 1.05, no `lookLag` export).
- [ ] **Step 3: Implement the Interfaces block.** In `localPlayer.js`, call `g.rig.feel.onFootstep(payload.kind)`.
- [ ] **Step 4: Run the tests and confirm they pass.** Then run `npm test`. Mutation check: let `onFootstep` ignore `kind` and watch the gait assertions fail.
- [ ] **Step 5: Commit.** Message: `Feel: landing dip to 0.22 m with the fall speed, a footfall impact in the head bob, sprint FOV 3%, viewmodel look lag -35%`.

### Task 4: Breathing, the gasp and the landing thud (audio)

**Files:**
- Create: `client/src/audio/synth/body.js`, exporting `bodySounds()`
- Modify: `client/src/audio/synth/catalogue.js` (register `bodySounds()`)
- Modify: `client/src/audio/mix.js` (`BREATH_FROM`, `breathing`)
- Modify: `client/src/audio/vitals.js` (`update`, `reset`)
- Modify: `client/src/audio/index.js` (`update`: read the pool)
- Modify: `client/src/audio/wiring.js` (`sounds`, the `EV.LAND` handler)
- Modify: `docs/CONTRACT.md` 9.11 (the `LAND` and "every frame" rows; add `ctx.game.getLocalState()` to "Reads")
- Test: `tests/audio-synth.test.js`, `tests/audio-mix.test.js`, `tests/audio-engine.test.js`

**Interfaces:**
- Consumes (Task 1): `PlayerState.stamina` and `winded`, via `ctx.game.getLocalState()`.
- Consumes `EV.LAND` `{ local, speed, surface, hard }`.
- Produces three sound ids, all `cat: 'body'`:
  - `'breath'` (4 variants): an inhale then a louder exhale, 0.7–1.2 s.
  - `'gasp'` (2 variants): one sharp inhale, ≤ 0.45 s.
  - `'land_thud'` (2 variants): a low body thump, ≤ 0.4 s.
  - Each is normalised in the render. The level is set at play.
- Produces `export const BREATH_FROM = 0.35`.
- Produces `export function breathing(stamina: number, out: {gain: number, interval: number}): out`:
  - `stamina ≥ BREATH_FROM` or non-finite gives `gain 0, interval 1.6`.
  - Otherwise, with `k = 1 − max(0, stamina) / BREATH_FROM`: `gain = 0.3 + 0.6k`, `interval = 1.5 − 0.65k`.
- Produces `vitals.update(dt, hp, stamina = 1, winded = false)`:
  - Breaths follow `breathing()` on their own timer, as the heartbeat does.
  - A `false → true` change of `winded` plays one `'gasp'` and restarts the breath timer.
  - `reset()` clears both.
- Produces, in `wiring.js`, a local `LAND` with `speed > 4` that also plays `land_thud` flat, at `min(1, 0.4 + (speed − 4) / 8)`. A remote one never does.

- [ ] **Step 1: Write the failing tests.**
  - `tests/audio-synth.test.js`:
    - Add `'breath'`, `'gasp'` and `'land_thud'` to the id list in `'catalogue: ids are unique …'`. `'every sound renders …'` then covers them.
    - New `'the body under load: breaths are breathy, the gasp is short, the landing thud is low'`, for every variant, with `averageSpectrum` / `bandShare` as in the heartbeat test:
      - `breath`: duration in `[0.7, 1.2]` s, and `bandShare(spec, 300, 2500) >= 0.6`.
      - `gasp`: duration `<= 0.45` s.
      - `land_thud`: `bandShare(spec, 0, 250) >= 0.5`, and duration `<= 0.4` s.
  - `tests/audio-mix.test.js`, in `'muffle, low health and shell shock'` or a new `'breathing: none from BREATH_FROM up, louder and faster as the pool empties'`:
    - `breathing(1).gain === 0`, `breathing(0.35).gain === 0` and `breathing(NaN).gain === 0`.
    - `breathing(0.3).gain > 0`.
    - `breathing(0.05)` has a higher gain and a shorter interval than `0.3`.
    - `breathing(0).interval >= 0.8`.
  - `tests/audio-engine.test.js`, new `'vitals: heavy breathing below 35% stamina, faster as it falls, one gasp per winded spell'`. Call `createVitals` directly with fakes:
    - `graph { ac: { currentTime: 0 }, setMuffleHz() {}, release() {} }`
    - `bank.get = (id) => ({ id })`
    - `player.emit = (rec) => (calls.push(rec.id), 0)`
    - `player.cancelGroup() {}`
    - `isRunning: () => true`

    The assertions:
    - 60 updates of 0.1 s at stamina 1 emit no `breath` and no `gasp`.
    - 60 at stamina 0.3 emit `n1 >= 3` breaths; 60 at 0.05 emit more than `n1`.
    - The first winded update emits exactly one `gasp`; 20 more emit none. A `false`, then `true` again, gives a second gasp.
    - After `reset()`, a winded update gasps.
    - At `hp 20` the update still emits `heartbeat`.
  - `tests/audio-engine.test.js`, `'wiring: movement, hits, grenades and match flow'`:
    - A local `EV.LAND` at `speed 7.4` on concrete starts `land:concrete`, then `land_thud`.
    - Local at `speed 2`: only `land:concrete`.
    - Remote at `speed 7.4`: no `land_thud`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/audio-synth.test.js tests/audio-mix.test.js tests/audio-engine.test.js`
  - Expected: FAIL (unknown ids, `breathing` not exported).
- [ ] **Step 3: Write the recipes in `body.js`.**
  - Follow `foley.js` / `explosions.js`: `makeRng` per id and variant, the dsp helpers, then `dcBlock`, `trimTail` and `normalize` (peaks of about 0.5).
  - **Breath:** band-passed noise, an inhale rising around 0.9–1.4 kHz, then an exhale falling around 0.5–0.9 kHz with soft attacks.
  - **Gasp:** a 30 ms-attack noise burst at 1–2 kHz with a brief voiced catch near 200 Hz.
  - **Thud:** a damped 70–110 Hz sweep plus a short 200–300 Hz knock.
- [ ] **Step 4: Implement `breathing`, `vitals` and the wiring.**
  - `audio/index.js` `update`: read `const st = ctx.game?.getLocalState?.()`. Pass `stamina = v && v.active && v.alive && st ? st.stamina : 1` and `winded` the same way (false when not alive).
- [ ] **Step 5: Run the tests and confirm they pass.** Then run `npm test`.
- [ ] **Step 6: Commit.** Message: `Audio: heavy breathing below 35% stamina, a gasp when winded, a body thud under hard landings`.

### Task 5: The HUD stamina bar and its preview scene

**Files:**
- Create: `client/src/ui/hud/stamina.js`
- Modify: `client/src/ui/hud/vitals.js` (`createVitals` mounts the bar in `.hud-vitals__col`; `update` and `reset` forward to it)
- Modify: `client/src/ui/hud/hudVitals.css`
- Modify: `client/src/ui/hud/preview.js` (header comment, append to `SCENES`, scene setup)
- Modify: `docs/CONTRACT.md` 9.13 (a row: "Stamina bar under health, shown only when not full" from `getLocalState()` (`stamina`, `winded`))
- Test: `tests/hud-widgets.test.js`

**Interfaces:**
- Consumes (Task 1): `S.state.stamina` and `S.state.winded`. `S.state` is `getLocalState()` and may be `null`.
- Produces `export function createStaminaBar(parent: HTMLElement): { update(S): void, reset(): void }`:
  - It builds `div.hud-bar.hud-vitals__stamina.is-full` with an `i.hud-vitals__sfill` child.
  - It writes `is-full`, `is-winded` and the fill only through `flag` / `scaleCell` from `util.js`.
  - It is full when `!S.alive || !S.state || S.state.stamina >= 1`. The fill is always `scaleCell(stamina)`.
- **CSS:**
  - The bar is as wide as the health bar and `calc(var(--hud-px) * 2)` high.
  - It is absolutely positioned under the health bar, so it never moves it (`.hud-vitals__col` becomes `position: relative`).
  - The fill uses `--bl-color-text`; `is-winded` uses `--bl-color-warn`.
  - `.is-full` has `opacity: 0` with `transition: opacity 600ms 450ms`; otherwise `opacity: 1` with a 150 ms transition.
- Produces viewer ids `hud:stamina` and `hud:stamina:winded`:
  - A pinned `getLocalState`, as the `hints` scenes do.
  - `hud:stamina` loops over 12 s. It drains 1 → 0 over 3 s and sits winded at 0 for 0.9 s. It then refills at the walking rate, empty to full in 6.5 s, staying winded until 0.3. The last 1.6 s it holds full, so the bar fades.
  - `hud:stamina:winded` is pinned at `stamina 0.15, winded true`.

- [ ] **Step 1: Write the failing test.** In `tests/hud-widgets.test.js`, add `'stamina: a slim bar under health, hidden while full, filled to the predicted stamina, amber while winded'`:
  - At harness start, the bar has `is-full`.
  - `game.state.stamina = 0.4` plus one frame: no `is-full`, `el('hud-vitals__sfill').style.transform === 'scaleX(0.4)'`, and no `is-winded`.
  - `stamina 0, winded true`: `is-winded`.
  - `stamina 1, winded false`: `is-full`, and no `is-winded`.
  - Snapshot `dom.writes`, run 120 frames, and expect them unchanged.
  - **Review Focus 5:** set `stamina 0.1, winded true`, then `view.alive = false` for one frame, then `alive = true` with `game.state` reset by `resetForSpawn`. The bar is `is-full`.
  - End with `h.ok()`.
- [ ] **Step 2: Run it and confirm it fails.**
  - Run: `node --test tests/hud-widgets.test.js`
  - Expected: FAIL (no `hud-vitals__stamina`).
- [ ] **Step 3: Implement `stamina.js`, the vitals mount, the CSS and the two preview scenes.**
- [ ] **Step 4: Run the tests and confirm they pass.** Then run `npm test`. The steady-state test `'a steady state writes nothing …'` must still pass.
- [ ] **Step 5: Check it visually (recipe V).**
  - On this Windows machine, `tools/shot.mjs` finds no Chromium by itself: set `CHROME_BIN` to a local `chrome.exe` first. If none is available, open the same viewer URLs in a browser instead.
  - Start `PORT=<port> VITE_PORT=<vport> npx vite --port <vport> --strictPort` in the background.
  - Run `node tools/shot.mjs "http://localhost:<vport>/dev/viewer.html?asset=hud:stamina" .shots/stamina/bar.png --waitFor="window.__viewer && (window.__viewer.ready || window.__viewer.error)" --shots=6 --interval=2000 --timeout=120000`.
  - Then shoot `hud:stamina:winded`, and `hud:stamina&backdrop=light`.
  - Look for:
    - the bar sitting under the health bar without moving it;
    - legible on the light plate;
    - amber while winded;
    - gone in the full frames.
  - There must be no `[pageerror]` / `VIEWER ERROR`. Stop vite.
- [ ] **Step 6: Commit.** Message: `HUD: a slim stamina bar under health, shown only when not full (amber while winded); hud:stamina viewer scenes`.

### Task 6: Parity and a played match

**Files:**
- None, unless a check fails. A failure is fixed in the task that owns the code, with a test first.
- `tools/simparity.mjs` and `tools/shot.mjs` need `CHROME_BIN` set to a local `chrome.exe` on this Windows machine.
- A failing reach, map, nav or parity result is reported, never loosened.

- [ ] **Step 1: Run the full suite.**
  - Run: `npm test`
  - Expected: PASS. The CPU-budget tests may only fail under load; re-run them alone.
- [ ] **Step 2: Check browser/server sim parity (recipe PAR).**
  - With vite running, run `node tools/simparity.mjs --url=http://localhost:<vport>/ --map=testrange`.
  - Expected: exit 0, and parity reported for the new formulas.
- [ ] **Step 3: Play a match against bots (recipe PLAY).**
  - Run `PORT=<port> node server/index.js` and vite.
  - Run the PLAY command from CONTRACT 12, with `bots=5&botplay=1`.
  - Expected:
    - `window.__unkneel.errors` is empty;
    - the netcode counters show no corrections beyond joins, deaths and respawns;
    - the score shows a played match.
  - Stop both servers.
- [ ] **Step 4: Report** the commands run and what they printed, including the PAR summary and the PLAY counters.
