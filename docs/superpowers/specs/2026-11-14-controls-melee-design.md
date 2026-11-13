# Controls and melee: duplicate keys, unbinding, two wheel directions, the knife as weapon 3

Status: approved by the owner on 2026-11-14 ("go").

## Intent

The controls should never block the player. A key can serve two actions if they want it to (the
game warns them), any key can be removed, and the wheel's two directions are two different keys.
Melee stops being only a quick attack on V: the knife is a real third weapon, and using it should
be one of the most satisfying things in the game.

## Goals

1. **Duplicate keys are allowed.** Binding a key that another action already uses keeps it on
   both actions. Each row that shares a key shows an amber warning naming the other action
   ("Also bound to Reload"). Pressing the key triggers every action bound to it.
2. **Any binding can be deleted.** Every key slot in the Controls panel has a visible delete (×)
   control; Backspace / Delete while a slot is selected still clears it. An action may end up with
   no key (its row says "Not bound").
3. **Wheel up and wheel down are separate keys.** The single code `Wheel` is replaced by
   `WheelUp` and `WheelDown`, bindable to any action like a key. Defaults: WheelUp = previous
   weapon, WheelDown = next weapon. Q stays "last weapon" (swap). Saved settings that hold `Wheel`
   migrate to the new defaults without the player doing anything.
4. **The knife is weapon 3.**
   - Digit3 selects it; next/previous weapon cycles primary → sidearm → knife.
   - On the knife: fire = fast slash, ADS button = heavy stab (slower, more damage, longer reach).
   - V stays a quick melee from any weapon.
   - Server-authoritative like every weapon: the shared sim gains the third slot, so prediction,
     the server and bots agree.
5. **The knife feels great.**
   - A draw flip.
   - Swing trails on slash and stab.
   - A few frames of hit-stop on contact.
   - Different sounds for flesh, metal, wood and a miss.
   - A short camera kick on a hit.
   - A finisher beat on a kill.
   - Its own HUD weapon line.

## Non-goals

Lean, peek & fire, accounts, sprint stamina, scopes, crosshairs and reload animations each have
their own design.

## Anti-goals

- A duplicate binding that silently breaks something (the warning must always be visible on both
  rows).
- A wheel flick that skips two weapons (the wheel gap stays).
- A melee that feels like a hitscan click: it must read as a blade, with a body, timing and contact.

## Constraints

- Bindings live in `client/src/core/bindings.js` (`DEFAULT_BINDINGS`, at most 2 keys per action)
  and the Controls panel in `client/src/ui/shell/panelControls.js`. Saved settings are migrated,
  never reset.
- Weapons are defined in `shared/weapons.js`; the per-tick weapon state machine is
  `shared/sim/weaponSim.js` (deterministic, 60 Hz, run by client prediction and the server). The
  inventory today has two gun slots plus a quick melee (`BUTTON.MELEE`).
- First-person animation is in `client/src/view/` (`actions.js`, `choreo.js`, `reloads*.js`).
- TDD with mutation checks; CONTRACT.md is updated with every behaviour change.

## Approaches

**Duplicate keys**
- (a) **Allow and warn: chosen.** The owner asked for it, and it is what PC players expect from
  modern shooters.
- (b) Steal the key from the other action (today's behaviour). Rejected: it surprises players.
- (c) Refuse duplicates. Rejected: blocks legitimate setups such as Mouse4 on both ping and swap.

**Wheel**
- (a) **Two codes, `WheelUp` and `WheelDown`: chosen.** Each is a plain key in the binding model,
  so duplicates and delete work the same as for any key.
- (b) One `Wheel` code with a direction modifier. Rejected: the binding model, the panel and
  conflict warnings would all need special cases.

**Melee slot**
- (a) **The knife is a real weapon in `shared/weapons.js`, held in a third slot of the sim's
  inventory: chosen.** It gets draw / idle / attack states for free, the server validates hits like
  any shot, bots can use it, and the HUD lists it with the other weapons.
- (b) Digit3 as a client-side alias for the quick melee. Rejected: no draw, no idle, no held
  weapon, so nothing to make feel good.

## Left to the builder

- Exact slash and stab numbers: damage, reach, arc, timing, and the back-stab bonus. Tune them
  against the existing quick melee and test them in the sim.
- Sound design: reuse the procedural audio pipeline.
- The HUD glyph.
- How the wheel cycle skips a slot with nothing in it.
