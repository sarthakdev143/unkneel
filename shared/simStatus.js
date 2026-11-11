// Reports which parts of shared/sim are real and which are still the
// placeholder bodies the project started with. Tests that need real collision,
// hit zones, movement or weapon rules MUST skip (with this as the reason)
// while their part is a placeholder, so a flat-floor world can never make a
// suite "pass"; the integration run sets BL_REQUIRE_SIM=1, which turns a
// placeholder into a failure (tests/shared-simstatus.test.js).
// Everything is probed by behaviour, never by reading source text.

import { BUTTON, DT, MOVE, RAY, ZONE } from './constants.js';
import { MapBuilder } from './maps/builder.js';
import { createWorld, createRayHit } from './sim/world.js';
import { rayVsPlayer, createPlayerHit } from './sim/hitboxes.js';
import { stepMovement } from './sim/movement.js';
import { stepWeapons } from './sim/weaponSim.js';
import { createPlayerState, resetForSpawn, createSimOut, resetSimOut, createInputCmd } from './playerState.js';
import { DEFAULT_LOADOUT } from './loadouts.js';

let cached = null;

function probeMap() {
  const b = new MapBuilder({ id: 'probe', name: 'Probe' });
  b.bounds([-20, -0.5, -20], [20, 10, 20]);
  b.ground('concrete');
  b.box([5, 0, -2], [5.5, 3, 2], 'concrete', { kind: 'wall' });
  return b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false });
}

/**
 * @returns {{world: boolean, hitboxes: boolean, movement: boolean, weapons: boolean, all: boolean, placeholders: string[]}}
 *   true = the real implementation is in place. `placeholders` names the files that are not.
 */
export function simStatus() {
  if (cached) return cached;
  const status = { world: false, hitboxes: false, movement: false, weapons: false, all: false, placeholders: [] };
  let world = null;
  try {
    world = createWorld(probeMap());
    const hit = createRayHit();
    // A horizontal ray must stop on the wall 5 m away (the placeholder only knows a floor).
    status.world = world.raycast(0, 1, 0, 1, 0, 0, 50, RAY.ALL, hit) === true && hit.solid >= 0 && Math.abs(hit.t - 5) < 0.01;
  } catch {
    status.world = false;
  }
  try {
    const ph = createPlayerHit();
    status.hitboxes = rayVsPlayer(0, 1.2, 0, 1, 0, 0, 50, 5, 0, 0, 0, ph) === true && ph.zone === ZONE.TORSO;
  } catch {
    status.hitboxes = false;
  }
  try {
    // Sprinting must be recognised and be faster than walking.
    const s = resetForSpawn(createPlayerState(1), -10, 0, 10, 0, DEFAULT_LOADOUT);
    const out = createSimOut();
    const cmd = createInputCmd();
    cmd.buttons = BUTTON.FORWARD | BUTTON.SPRINT;
    for (let i = 1; i <= 40; i++) {
      cmd.seq = i;
      resetSimOut(out);
      stepMovement(s, cmd, world, DT, out);
      s.prevButtons = cmd.buttons;
    }
    status.movement = s.sprinting === true && Math.hypot(s.vx, s.vz) > MOVE.WALK_SPEED * 1.1;
  } catch {
    status.movement = false;
  }
  try {
    // After the spawn draw, holding FIRE must produce a shot.
    const s = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, DEFAULT_LOADOUT);
    const out = createSimOut();
    const cmd = createInputCmd();
    let fired = false;
    for (let i = 1; i <= 90 && !fired; i++) {
      cmd.seq = i;
      cmd.buttons = i > 60 ? BUTTON.FIRE : 0;
      resetSimOut(out);
      stepWeapons(s, cmd, DT, out);
      s.prevButtons = cmd.buttons;
      fired = out.fired;
    }
    status.weapons = fired;
  } catch {
    status.weapons = false;
  }
  if (!status.world) status.placeholders.push('shared/sim/world.js');
  if (!status.hitboxes) status.placeholders.push('shared/sim/hitboxes.js');
  if (!status.movement) status.placeholders.push('shared/sim/movement.js');
  if (!status.weapons) status.placeholders.push('shared/sim/weaponSim.js');
  status.all = status.placeholders.length === 0;
  cached = Object.freeze(status);
  return cached;
}
