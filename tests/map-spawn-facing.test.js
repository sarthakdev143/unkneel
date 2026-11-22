// Spawn facings on every map the game can run (CONTRACT 12, authoring rules; polish 2): the public
// rotation, a private room's picker and the Training range (every id of the catalogue, so a new
// map is held to it the day it lands). A player never spawns staring into a wall. From the eye (1.62 m over the spawn) along the spawn's yaw, the mean
// free distance over the central +-15 degrees (seven rays, bullet-solid geometry) is at least
// SPAWN_VIEW_MIN metres: the way out or the fight is in front, not a hoarding at arm's length. A
// facing is the server's to send (the `spawn` event's yaw), so this is the whole of the rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAP_IDS } from '../shared/maps/index.js';
import { createWorld, createRayHit } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { RAY } from '../shared/constants.js';

const SPAWN_VIEW_MIN = 5;
const EYE = 1.62;
const RANGE = 40;
const DEG = Math.PI / 180;
const sim = simStatus();
const skip = sim.world ? false : `shared/sim/world.js is a placeholder (${sim.placeholders.join(', ')})`;

/** Mean free distance over the central +-15 degrees of a yaw (yaw 0 looks along -Z). */
function view(world, hit, x, y, z, yaw) {
  let sum = 0;
  for (let a = -15; a <= 15; a += 5) {
    const dx = -Math.sin(yaw + a * DEG);
    const dz = -Math.cos(yaw + a * DEG);
    sum += world.raycast(x, y, z, dx, 0, dz, RANGE, RAY.BULLET, hit) ? hit.t : RANGE;
  }
  return sum / 7;
}

test('the rule covers every map of the catalogue', () => {
  assert.deepEqual([...MAP_IDS].sort(), ['drydock', 'railyard', 'sandhaven', 'testrange'], 'a new map: it is checked below like the others');
});

for (const name of MAP_IDS) {
  test(`${name}: no spawn faces a wall (at least ${SPAWN_VIEW_MIN} m of view over its central 30 degrees)`, { skip }, async () => {
    const { build } = await import(`../shared/maps/${name}.js`);
    const def = build();
    const world = createWorld(def);
    const hit = createRayHit();
    const walled = [];
    for (const team of ['alpha', 'bravo', 'ffa']) {
      def.spawns[team].forEach((sp, i) => {
        const v = view(world, hit, sp.x, sp.y + EYE, sp.z, sp.yaw);
        if (v < SPAWN_VIEW_MIN) walled.push(`${team}[${i}] (${sp.x}, ${sp.z}) yaw ${Math.round(sp.yaw / DEG)}: ${v.toFixed(1)} m`);
      });
    }
    assert.deepEqual(walled, []);
  });
}
