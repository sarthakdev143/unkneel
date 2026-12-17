// Cross-engine determinism probe for the shared simulation.
//
// Client prediction only works if the browser and the Node server compute the
// very same floats. simProbe() drives two players through a few thousand
// scripted ticks on a map (movement, every weapon action, pellet traces and
// grenade flights) and folds every bit of every resulting number into one
// uint32. The same code on the same map MUST give the same hash on every
// JavaScript engine; `tools/simparity.mjs` compares Node with a browser, and
// the client exposes the probe as the dev command `core.simprobe`.
// A mismatch means something engine-dependent crept into the sim path
// (Math.sin / cos / tan / atan2 / hypot / exp / pow / log: use the det*
// functions of shared/math.js and Math.sqrt instead).

import { BUTTON, DT } from './constants.js';
import { mulberry32, roundTo, wrapAngle } from './math.js';
import { WEAPONS, PRIMARY_IDS, SECONDARY_IDS } from './weapons.js';
import { spreadDirection } from './ballistics.js';
import { createWorld, createBulletTrace } from './sim/world.js';
import { stepPlayer } from './sim/playerSim.js';
import { createProjectile, launchProjectile, createProjectileOut, stepProjectile } from './sim/projectiles.js';
import { PLAYER_STATE_FIELDS, createPlayerState, resetForSpawn, createInputCmd, createSimOut, resetSimOut } from './playerState.js';

/** @typedef {import('./types.js').MapDef} MapDef */

const _f64 = new Float64Array(1);
const _u32 = new Uint32Array(_f64.buffer);

/**
 * @param {MapDef} mapDef a built map (e.g. `await loadMap('testrange')`)
 * @param {{ticks?: number, seed?: number}} [opts]
 * @returns {{hash: number, ticks: number, shots: number, throws: number, map: string}}
 *   `hash` is a uint32 over every simulated value; the counters show the probe was busy
 */
export function simProbe(mapDef, { ticks = 3000, seed = 0x51b0 } = {}) {
  const world = createWorld(mapDef);
  const rng = mulberry32(seed >>> 0);
  let hash = 0x811c9dc5;
  const mix = (v) => {
    _f64[0] = typeof v === 'number' ? v : v ? 1 : 0;
    hash = Math.imul(hash ^ _u32[0], 0x01000193);
    hash = Math.imul(hash ^ _u32[1], 0x01000193);
  };
  const mixState = (s) => {
    for (let i = 0; i < PLAYER_STATE_FIELDS.length; i++) {
      const name = PLAYER_STATE_FIELDS[i][0];
      const kind = PLAYER_STATE_FIELDS[i][1];
      if (kind === 'n' || kind === 'b') mix(s[name]);
      else if (kind === 'n2') {
        mix(s[name][0]);
        mix(s[name][1]);
      }
    }
  };

  const spawns = mapDef.spawns.ffa.length > 0 ? mapDef.spawns.ffa : mapDef.spawns.alpha;
  const players = [];
  for (let i = 0; i < 2; i++) {
    const sp = spawns[(i * 5) % spawns.length];
    const state = createPlayerState(i + 1);
    const loadout = /** @type {import('./types.js').Loadout} */ ({ primary: PRIMARY_IDS[i % PRIMARY_IDS.length], secondary: SECONDARY_IDS[i % SECONDARY_IDS.length], tactical: i === 0 ? 'flash' : 'smoke' });
    resetForSpawn(state, sp.x, sp.y, sp.z, sp.yaw, loadout);
    players.push({ state, cmd: createInputCmd(), yaw: sp.yaw, pitch: 0, buttons: 0, hold: 0, slot: 0, respawnIn: 0, loadoutIndex: i, spawn: sp });
  }
  const out = createSimOut();
  const dir = { x: 0, y: 0, z: 0 };
  const trace = createBulletTrace();
  const projectile = createProjectile();
  const projectileOut = createProjectileOut();
  let shots = 0;
  let throws = 0;

  for (let tick = 1; tick <= ticks; tick++) {
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      const s = p.state;
      // Scripted input: hold a random button set for a random while, keep turning.
      if (p.hold <= 0) {
        p.hold = 4 + Math.floor(rng() * 40);
        p.buttons = Math.floor(rng() * 8192) & (rng() < 0.7 ? BUTTON.FORWARD | BUTTON.LEFT | BUTTON.RIGHT | BUTTON.SPRINT | BUTTON.JUMP | BUTTON.CROUCH | BUTTON.FIRE | BUTTON.ADS : 8191);
        if (rng() < 0.15) p.slot = (p.slot + 1 + Math.floor(rng() * 2)) % 3; // primary, sidearm, knife
        if (rng() < 0.3) p.buttons |= rng() < 0.5 ? BUTTON.LEAN_LEFT : BUTTON.LEAN_RIGHT; // peek (CONTRACT 5.2 rule 14)
      }
      p.hold -= 1;
      p.yaw += (rng() - 0.5) * 0.2;
      p.pitch = Math.max(-1.2, Math.min(1.2, p.pitch + (rng() - 0.5) * 0.1));
      const cmd = p.cmd;
      cmd.seq = tick;
      cmd.buttons = p.buttons;
      cmd.yaw = roundTo(wrapAngle(p.yaw), 5);
      cmd.pitch = roundTo(p.pitch, 5);
      cmd.slot = /** @type {0|1|2} */ (p.slot);
      resetSimOut(out);
      stepPlayer(s, cmd, world, DT, out);
      mixState(s);
      mix(out.stepY);
      mix(out.landSpeed);
      if (out.fired) {
        shots += 1;
        const shot = out.shot;
        const def = WEAPONS[shot.weapon];
        mix(shot.spread);
        mix(shot.subTick);
        for (let k = 0; k < shot.pellets; k++) {
          spreadDirection(dir, shot.yaw, shot.pitch, shot.spread, shot.seed, k);
          world.traceBullet(shot.ox, shot.oy, shot.oz, dir.x, dir.y, dir.z, def.maxRange, def.penPower, trace);
          mix(dir.x);
          mix(dir.y);
          mix(dir.z);
          mix(trace.endT);
          mix(trace.count);
        }
      }
      if (out.thrown) {
        throws += 1;
        launchProjectile(projectile, throws, s.id, out.throwAction);
        for (let k = 0; k < 600 && projectile.alive; k++) {
          stepProjectile(projectile, world, DT, projectileOut);
          mix(projectile.x);
          mix(projectile.y);
          mix(projectile.z);
        }
      }
      // Keep the script busy: top up ammunition and equipment, and change the
      // loadout now and then so every weapon is exercised.
      if (tick % 400 === 0) {
        p.loadoutIndex += 1;
        const loadout = /** @type {import('./types.js').Loadout} */ ({
          primary: PRIMARY_IDS[p.loadoutIndex % PRIMARY_IDS.length],
          secondary: SECONDARY_IDS[p.loadoutIndex % SECONDARY_IDS.length],
          tactical: p.loadoutIndex % 2 === 0 ? 'flash' : 'smoke',
        });
        resetForSpawn(s, s.x, s.y, s.z, s.yaw, loadout);
      } else if (s.lethalCount === 0 && s.equipPhase === 0) {
        s.lethalCount = 1;
        s.tacticalCount = 2;
        s.reserve[0] = WEAPONS[s.weapons[0]].reserve;
        s.reserve[1] = WEAPONS[s.weapons[1]].reserve;
      }
    }
  }
  return { hash: hash >>> 0, ticks, shots, throws, map: mapDef.id };
}
