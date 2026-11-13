# Controls and Melee Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Keys can serve two actions (with a warning), and any binding can be deleted.
- The wheel's two directions are separate keys.
- The knife becomes weapon 3: server-authoritative, with a fast slash and a heavy stab, and it feels great.

**Architecture:**
- **Bindings:** the model stays in `client/src/core/bindings.js` and `input.js` dispatches every action bound to a code. Duplicates already dispatch; only `setBinding` steals today.
- **The knife:** a third value of `state.slot` (`KNIFE_SLOT = 2`) in the deterministic shared sim. The gun arrays (`weapons`, `ammo`, `reserve`) stay two long, and every reader of "the held weapon" goes through new helpers in `shared/playerState.js` that know about the knife.
- **On the wire:** the cmd slot carries 0..2, and the public weapon index has one new value for the knife. `PROTOCOL_VERSION` goes 2 → 3.

**Tech Stack:** plain ES modules, `node:test`, three.js r187 (viewmodel), Web Audio (procedural SFX).

**Spec:** `docs/superpowers/specs/2026-11-14-controls-melee-design.md`

## Global Constraints

- TDD: every behaviour change starts with a failing test. Before committing, prove it with a mutation: break the fix and watch the test fail.
- The shared sim stays deterministic at 60 Hz. `tests/sim-determinism.test.js` must pass with the knife in the fuzz.
- Saved settings are migrated, never reset (`cleanBindings` is the only migration point).
- At most 2 keys per action (`MAX_KEYS_PER_ACTION`). Esc is never bindable.
- CONTRACT.md is updated in the same commit as the behaviour it describes (5.x input / sim, 9.x subsystems).
- Full suite green before each merge (`npm test`). The known CPU-budget tests may only fail under load and must pass when run alone.

## Review Focus

1. **Death or match end with the knife out:** the next spawn holds the primary (`slot 0`), not the knife. Test in Task 3.
2. **Switching to the knife mid-reload:** the reload aborts and nothing already inserted is lost. Test in Task 3.
3. **A grenade thrown from the knife slot:** the hands come back to the knife, not to a gun. Test in Task 3.
4. **A cmd with `slot` 3, -1 or junk:** decoded as 0 by the server, never as an index past the inventory. Test in Task 4.
5. **One key bound to two actions** (e.g. Mouse0 on fire and weapon3): both fire on one press, and both rows show the warning. Test in Task 1.

---

### Task 1: Duplicate bindings allowed, with a warning; visible delete

**Files:**
- Modify: `client/src/core/bindings.js`
- Modify: `client/src/core/input.js` (`setBinding`, around 504-527)
- Modify: `client/src/ui/shell/panelControls.js`, plus its CSS in `client/src/ui/shell/panels.css`
- Test: `tests/core-input.test.js`

**Interfaces:**
- Produces: `bindingConflicts(bindings: Record<string,string[]>): Record<string, string[]>`, exported from `bindings.js`. It maps each action to the other actions sharing at least one of its keys, in `ACTIONS` order, and only lists actions that have a conflict.
- Produces: `input.setBinding(action, index, code): string[]` now **keeps** the code on other actions and returns the actions that also have it (the "also bound to" list).
- Produces: `input.getBindings()` rows gain `alsoOn: string[]` (labels of the other actions).

- [ ] **Step 1: Write the failing tests.**
  - `'rebinding: a key may serve two actions; both fire, both rows warn'`:
    - Bind `KeyR` to `jump` slot 1. Assert `getBindings()` lists `KeyR` on both reload and jump, and that `setBinding` returned `['reload']`.
    - Press `KeyR` in game mode. Assert the buttons have both `BUTTON.RELOAD` and `BUTTON.JUMP`.
    - Assert `bindingConflicts(...)` equals `{ jump: ['reload'], reload: ['jump'] }`.
  - Replace the steal assertion in the existing test `'rebinding: a key moves to its new action, ...'`, and rename the test to `'rebinding: keys, the wheel and defaults'`.
  - `'clearBinding leaves an action with no key; its row says so'`: clear both keys of `melee`. Assert `codes: []`, `keys: []`, and that `keyFor('melee') === ''`.
- [ ] **Step 2: Run `node --test tests/core-input.test.js`.** Expect FAIL: `KeyR` is still taken from reload, and `bindingConflicts` is not exported.
- [ ] **Step 3: Implement.**
  - `setBinding` no longer splices other actions; it collects `alsoOn`.
  - `bindingConflicts` goes in `bindings.js`.
  - `getBindings` adds `alsoOn` labels.
- [ ] **Step 4: Update the Controls panel.**
  - A row with `alsoOn` shows an amber line: `Also bound to Reload` (several: `Also bound to Reload, Jump`).
  - Each key cap gets a small × button (`aria-label="Remove <key> from <action>"`) that calls `clearBinding`.
  - An empty action shows `Not bound` in the dim colour.
  - The status line after a duplicate bind says `R now also triggers Reload.`
- [ ] **Step 5: Run the tests and confirm they pass.** Mutation: restore the splice and watch the duplicate test fail.
- [ ] **Step 6: Check visually.** In the viewer, `/dev/viewer.html?asset=ui:controls`, the warning and × are legible at 1366 × 657.
- [ ] **Step 7: Commit:** `Controls: a key may serve two actions (warned on both rows); every binding can be removed`.

### Task 2: WheelUp and WheelDown are two keys; next / previous weapon actions

**Files:**
- Modify: `client/src/core/bindings.js`: `CODE_RE` `Wheel` becomes `Wheel(Up|Down)`; `NAMED` `WheelUp: 'Wheel up'`, `WheelDown: 'Wheel down'`; add the actions.
- Modify: `client/src/core/input.js`: `onWheel` maps `deltaY < 0` to `'WheelUp'` and otherwise to `'WheelDown'`; `press` handles the new actions.
- Modify: `client/src/ui/shell/panelControls.js`: wheel capture uses the same mapping.
- Test: `tests/core-input.test.js`

**Interfaces:**
- Produces: actions `nextWeapon` and `prevWeapon` (labels `Next weapon` / `Previous weapon`, group `combat`), with defaults `nextWeapon: ['WheelDown']` and `prevWeapon: ['WheelUp']`. `swap` defaults to `['KeyQ']` only.
- Produces: `cycleSlot(current: number, step: 1|-1, count: number): number` in `bindings.js` (pure; wraps).
- Produces: in `input.js`, `swap` means "last slot used" (`lastSlot` is tracked whenever `desiredSlot` changes).

- [ ] **Step 1: Write the failing tests.**
  - `'the wheel: up and down are separate keys'`:
    - A wheel event with `deltaY: -120` presses whatever `WheelUp` is bound to, and `deltaY: 120` presses `WheelDown`.
    - Two events inside `WHEEL_GAP_MS` change the slot once.
    - Binding `WheelUp` to `reload` works.
  - `'stored bindings with the old Wheel code migrate'`:
    - `cleanBindings({ swap: ['KeyQ', 'Wheel'] })` gives `swap: ['KeyQ']`, `nextWeapon: ['WheelDown']` and `prevWeapon: ['WheelUp']`.
    - `cleanBindings({ jump: ['Wheel'] })` gives `jump: []` (a stored `Wheel` is dropped, never kept as a dead code).
  - `cycleSlot(0, 1, 2) === 1`, `cycleSlot(1, 1, 2) === 0`, `cycleSlot(0, -1, 2) === 1`.
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement.** For now `nextWeapon` / `prevWeapon` cycle over the 2 gun slots; Task 5 widens the count.
- [ ] **Step 4: Run them and confirm they pass.** Mutation: map both wheel directions to one code and watch the test fail.
- [ ] **Step 5: Commit:** `Controls: wheel up and wheel down are separate keys; next and previous weapon`.

### Task 3: The knife slot in the shared sim

**Files:**
- Modify: `shared/constants.js`: `KNIFE_SLOT = 2`, `MELEE_KIND = Object.freeze({ QUICK: 0, SLASH: 1, STAB: 2 })`
- Modify: `shared/weapons.js`: `MELEE` gains `drawTime`, `speedMult`, `slash: {...}`, `stab: {...}`, `backstabCos`; add `meleeParams(kind)`
- Modify: `shared/playerState.js`: field `['meleeKind', 'n', 0]`; helpers; `resetForSpawn` sets `slot = 0`
- Modify: `shared/sim/weaponSim.js` (switch rule around 305-320, melee rule around 322-330, `handsBusy`, ADS, reload)
- Modify: `shared/sim/movement.js:227` (mobility through the helper)
- Modify: `shared/types.js` (`MeleeDef`, `PlayerState.meleeKind`)
- Test: `tests/sim-weapons.test.js`, `tests/sim-determinism.test.js`, `tests/shared-weapons.test.js`

**Interfaces:**
- Produces: in `shared/playerState.js`:
  - `heldWeaponId(s): string`, which is `'knife'` on `KNIFE_SLOT`. It replaces `activeWeaponId`; keep `activeWeaponId` as an alias for one release.
  - `heldGunDef(s): WeaponDef | null`, which is `null` on `KNIFE_SLOT`. It replaces `activeWeapon`, which becomes an alias of `heldGunDef`.
  - `heldMobility(s): number`, which is the gun's mobility factor or `MELEE.speedMult`.
- Produces: `meleeParams(kind: number): { damage, reach, halfAngle, cooldown, swingTime, strikeDelay }` from `shared/weapons.js`. `QUICK` returns today's top-level `MELEE` numbers.
- Produces: `SimOut.meleeStart` / `meleeStrike` are unchanged, and `state.meleeKind` says which attack.

Starting values. These are my calls; tune them in Step 6.

| | Damage | Reach | Half-angle | Cooldown | Swing time | Strike delay |
|---|---|---|---|---|---|---|
| Slash | 55 (two hits kill) | 2.0 | 32° | 0.5 | 0.38 | 0.1 |
| Stab | 150 (one-hit kill) | 2.3 | 18° | 1.05 | 0.75 | 0.32 |

- Other `MELEE` additions: `drawTime: 0.3`, `speedMult: 1.08`, and `backstabCos: 0.5` (a hit whose attacker faces within 60° of the victim's own facing deals 150).
- Quick melee (V) keeps 150 damage, 2.0 reach, 28° and a 0.9 s cooldown.

- [ ] **Step 1: Write the failing tests** in `sim-weapons.test.js`.
  - `'cmd.slot 2 draws the knife in MELEE.drawTime; the gun arrays are untouched'`.
  - `'on the knife, fire is a slash and ADS a stab; each strikes once at its strike delay'`: run ticks and count `meleeStrike`, checking `meleeKind` and the tick of the strike against `cooldown - strikeDelay`.
  - `'on the knife there is no ADS, no reload and no shot'`: `aiming` stays false, R does nothing, and ammo is unchanged.
  - `'V is a quick melee from any slot, the knife included'`.
  - `'a reload in progress is aborted by switching to the knife, nothing inserted is lost'` (Review Focus 2).
  - `'a grenade thrown from the knife slot returns the hands to the knife'` (Review Focus 3).
  - `'a spawn always starts on the primary'`: set `slot = 2`, call `resetForSpawn`, and assert `slot === 0` (Review Focus 1).
  - `'holding the knife the player moves at MELEE.speedMult'` (movement).
  - Add `slot` values `0..2` to the determinism fuzz.
- [ ] **Step 2: Run them.** Expect FAIL: `cmd.slot` 2 is ignored and `meleeParams` is not exported.
- [ ] **Step 3: Implement.**
  - The switch rule accepts `KNIFE_SLOT`; its draw uses `MELEE.drawTime`.
  - The melee rule picks the kind from the press: fire on the knife is SLASH, ADS on the knife is STAB, `BUTTON.MELEE` is QUICK. It sets `meleeTimer = meleeParams(kind).cooldown`, and the strike edge uses that kind's delay.
  - Every `WEAPONS[state.weapons[state.slot]]` in `shared/` goes through `heldGunDef` and is guarded.
- [ ] **Step 4: Run** `node --test tests/sim-weapons.test.js tests/sim-determinism.test.js tests/sim-movement.test.js tests/shared-weapons.test.js`. Expect PASS. Mutation: let ADS on the knife set `aiming` and watch the test fail.
- [ ] **Step 5: Commit:** `Sim: the knife is weapon 3 (slot 2): a fast slash, a heavy stab, its own draw and speed`.
- [ ] **Step 6: Tune.** Run the numbers in a bot match (Task 10) and adjust only the table values. That gets its own commit if anything changes.

### Task 4: Wire, server and offline

**Files:**
- Modify: `shared/constants.js`: `PROTOCOL_VERSION = 3`
- Modify: `shared/protocol.js`: cmd decode accepts `slot` 0..2, anything else becomes 0 (line 156); `packPublicFromState` writes `KNIFE_WIRE_INDEX` when the knife is held
- Modify: `shared/weapons.js`: `export const KNIFE_WIRE_INDEX = WEAPON_IDS.length`
- Modify: `client/src/game/interp.js:357`: `KNIFE_WIRE_INDEX` gives `'knife'`
- Modify: `server/combat.js` (`resolveMelee`): parameters from `meleeParams(s.meleeKind)`, the back-stab rule, and the world-hit surface in the event
- Modify: `client/src/game/offline.js` (`resolveMelee`): the same rules
- Test: `tests/shared-protocol.test.js`, `tests/server-protocol.test.js`, `tests/sim-hitboxes.test.js`, and a new `tests/server-melee.test.js`

**Interfaces:**
- Consumes: `meleeParams`, `KNIFE_SLOT`, `MELEE_KIND` (Task 3).
- Produces: `KNIFE_WIRE_INDEX`. The melee hit event gains `surface: number` (a `SURFACE` id, or -1 for a player or a miss), used by Task 8.

- [ ] **Step 1: Write the failing tests.**
  - `'cmd slot: 0, 1 and 2 survive the wire; 3, -1 and junk decode as 0'` (Review Focus 4).
  - `'a held knife is KNIFE_WIRE_INDEX on the wire and knife on the far side'`.
  - In `server-melee.test.js`:
    - `'a slash deals 55, a stab 150, a quick melee 150'`.
    - `'the stab reaches 2.3 m and the slash does not'`.
    - `'a slash from behind (within 60° of the victim's facing) kills'`.
    - `'a knife into a wall reports the wall's surface'`.
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement** the changes listed in Files.
- [ ] **Step 4: Run them and confirm they pass.** Mutation: drop the back-stab rule and watch the test fail.
- [ ] **Step 5: Commit:** `Net: the knife on the wire (protocol 3); server and offline resolve slash, stab and back-stab`.

### Task 5: Every client and bot reader of the held weapon knows the knife

**Files** (each `WEAPONS[s.weapons[s.slot]]`, `s.ammo[s.slot]` or `activeWeapon` call site, found with `grep -rn "slot\]" client/src server`):
- `client/src/ui/hud/weapon.js`, `client/src/ui/hud/hints.js`
- `client/src/view/actions.js`, `reloadsHand.js`, `loft.js`, `sample.js`, `choreo.js`, `arms.js`
- `client/src/audio/scene.js`, `client/src/render/lightPool.js`
- `client/src/game/prediction.js`, `localPlayer.js`, `client/src/core/botplay.js`
- `shared/simEvents.js`, `shared/simProbe.js`, `server/matchPlayers.js`, `server/botApi.js`, `server/testkit.js`
- `server/bots/{gun,fight,brain,roam}.js`: bots never pick slot 2, but every read must be guarded anyway
- `client/src/core/input.js`: `nextWeapon` / `prevWeapon` and `weapon3` (Digit3) now cover 3 slots; `setDesiredSlot` accepts 0..2

**Interfaces:**
- Consumes: `heldWeaponId`, `heldGunDef`, `KNIFE_SLOT` (Task 3).
- Produces: the action `weapon3` (label `Melee weapon`, default `['Digit3']`).

- [ ] **Step 1: Write the failing tests.**
  - In `hud-widgets.test.js`: `'with the knife out the HUD runs 120 frames without an error and shows no ammo'` (the harness sets `game.view.weaponId = 'knife'` and the local slot 2).
  - In `core-input.test.js`: `'3 draws the knife; next and previous cycle primary, sidearm, knife; Q returns to the last one'`.
  - In `viewmodel-choreo.test.js`: `'sampling the knife slot through draw, idle and both attacks never throws'`.
- [ ] **Step 2: Run them.** Expect FAIL: `TypeError` on an undefined def, and slot 2 is unreachable.
- [ ] **Step 3: Implement.** Route every call site through the helpers. Where a gun is genuinely needed (recoil, ammo readout, muzzle light), skip the knife.
- [ ] **Step 4: Run the full suite** (`npm test`). Expect PASS. Mutation: unguard `hud/weapon.js` and watch the HUD test fail.
- [ ] **Step 5: Commit:** `Every reader of the held weapon handles the knife; 3 draws it, the wheel cycles to it`.

### Task 6: HUD for the knife

**Files:**
- Modify: `client/src/ui/hud/weapon.js` and `client/src/ui/hud/hudVitals.css`
- Modify: `client/src/ui/hud/glyphs.js` (a knife glyph, if none suits)
- Test: `tests/hud-widgets.test.js`, `tests/hud-glyphs.test.js`

- [ ] **Step 1: Write the failing test** `'the weapon list has three rows (primary, sidearm, knife); with the knife out the readout is its name and glyph, no counter'`.
- [ ] **Step 2: Run it and confirm it fails.**
- [ ] **Step 3: Implement:**
  - The list shows a third row, highlighted when it is active.
  - The readout shows `COMBAT KNIFE` with the glyph; the mode tag is hidden.
- [ ] **Step 4: Run it and confirm it passes.**
- [ ] **Step 5: Check it visually** in a practice match.
- [ ] **Step 6: Commit:** `HUD: the knife in the weapon list and readout`.

### Task 7: Knife in first person: draw flip, idle, slash, stab, trail, hit-stop, kick, finisher

**Files:**
- Modify: `client/src/view/actions.js` (the knife tracks exist for the quick swing; add `KNIFE_DRAW`, `KNIFE_IDLE`, `KNIFE_SLASH`, `KNIFE_STAB` and `KNIFE_FINISH` tracks)
- Create: `client/src/view/knifeTrail.js`: a ribbon of the last 12 blade-tip samples, fading over 120 ms, one draw call, no allocation per frame
- Modify: `client/src/view/index.js`: on the local melee hit event, hold the view animation clock for `HIT_STOP_MS = 55` and call `rig.feel.kick(pitchDeg = 1.2, yawDeg = ±0.6)` (use the existing camera-feel API in `client/src/game/cameraFeel.js`; add `kick` if it has none)
- Test: `tests/viewmodel-choreo.test.js`, `tests/viewmodel-rig.test.js`

**Interfaces:**
- Consumes: `state.meleeKind` and the `meleeT` in the view sample; `EV.LOCAL_MELEE` with `{ hit, surface, kill }`. Add `kill` if the event lacks it: the server already knows whether the hit was fatal.
- Produces: `createKnifeTrail(scene): { push(tipWorld: Vector3, t: number), update(t: number), dispose() }`.

- [ ] **Step 1: Write the failing tests.**
  - `'the knife draw flips the blade a full turn about its long axis and ends in the idle pose'`.
  - `'slash and stab tracks reach their contact pose at the sim strike time'`, checking the track key time against `meleeParams(kind).cooldown - strikeDelay`.
  - `'hit-stop holds the view clock 55 ms once per hit'`.
  - `'the trail keeps at most 12 points and allocates nothing after creation'`.
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement** the tracks with the existing `evalTrack` / `gripOn` helpers.
- [ ] **Step 4: Run them and confirm they pass.**
- [ ] **Step 5: Check live.** Capture a GIF of draw, slash, stab and a finisher on a practice dummy. Smooth at 60 fps, no clipping through the camera.
- [ ] **Step 6: Commit:** `Viewmodel: a knife you want to use (draw flip, slash, stab, trail, hit-stop, kick, finisher)`.

### Task 8: Knife audio

**Files:**
- Modify: the procedural sound definitions next to `knife:swing` / `knife:flesh` / `knife:world` (find them with `grep -rn "knife:swing" client/src/audio`)
- Modify: `client/src/audio/wiring.js` (around line 247): choose the hit sound by `surface`
- Test: `tests/audio-engine.test.js`

**Interfaces:**
- Consumes: `surface` on the melee event (Task 4).
- Produces: sound ids `knife:draw`, `knife:stab`, `knife:metal`, `knife:wood`, `knife:concrete`, `knife:miss`.

- [ ] **Step 1: Write the failing test** `'a knife hit picks its sound by surface; a miss whooshes; the stab has its own swing'`.
- [ ] **Step 2: Run it and confirm it fails.**
- [ ] **Step 3: Implement** the six sounds in the existing synthesis style. Each must be short, with no clipping, and peaking at or below the existing `knife:flesh`.
- [ ] **Step 4: Run it and confirm it passes.** Listen to every sound once (`audio.play` debug command).
- [ ] **Step 5: Commit:** `Audio: knife draw, stab, and hits that sound like what they hit`.

### Task 9: Third person holds the knife

**Files:**
- Modify: `client/src/models/character/weaponRack.js` and the soldier animator (where `weaponId` picks a hold)
- Test: `tests/characters-scan.test.js` (or the existing character pose test)

- [ ] **Step 1: Write the failing test** `'a remote soldier with weaponId knife holds the knife in the right hand, with no gun drawn'`.
- [ ] **Step 2: Run it and confirm it fails.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it and confirm it passes.**
- [ ] **Step 5: Commit:** `Characters: a soldier holding the knife holds the knife`.

### Task 10: Contract, README, full check, merge

**Files:**
- Modify: `docs/CONTRACT.md`:
  - 5.x: cmd slot 0..2, `KNIFE_SLOT`, `meleeKind`, protocol 3
  - 7.x and 9.x: input actions, duplicates, WheelUp / WheelDown, the knife in the HUD, view and audio
- Modify: `README.md`: the Controls table (3 = knife, wheel up / down, duplicates)

- [ ] **Step 1: Update the docs.** Run `node --test tests/shared-contract.test.js`. Expect PASS.
- [ ] **Step 2:** `npx vite build`, then `npm test`. Expect 0 failures, apart from the two known CPU-budget tests, which must pass when run alone.
- [ ] **Step 3: Live check on :3100** in a TDM match against bots:
  - Bind a key twice and see the warnings; delete a key.
  - Wheel up and down.
  - 3 for the knife: slash kill (two hits), stab kill, back-stab, quick melee from a gun.
  - Death with the knife out, then respawn on the primary.
- [ ] **Step 4: Code review** of the branch by a fresh reviewer. Fix Critical and Important findings.
- [ ] **Step 5: Merge.** Push `HEAD:main`, fast-forward the main checkout, and restart :3000 (if memory allows; otherwise tell the user).
