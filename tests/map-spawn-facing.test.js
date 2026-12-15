// Spawn facings on every map the game can run (CONTRACT 12, authoring rules; polish 2): the public
// rotation, a private room's picker and the Training range (every id of the catalogue, so a new
// map is held to it the day it lands). A player never spawns staring into a wall. From the eye (1.62 m over the spawn) along the spawn's yaw, the mean
// free distance over the central +-15 degrees (seven rays, bullet-solid geometry) is at least
// SPAWN_VIEW_MIN metres: the way out or the fight is in front, not a hoarding at arm's length; and no
// single one of those rays meets anything nearer than SPAWN_NEAR_MIN (a wall end or a post at arm's
// length splits the first view even when the mean is long: Drydock's north baffle end, 2026-11-24). A
// facing is the server's to send (the `spawn` event's yaw), so this is the whole of the rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAP_IDS } from '../shared/maps/index.js';
import { createWorld, createRayHit } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { RAY } from '../shared/constants.js';

const SPAWN_VIEW_MIN = 5;
const SPAWN_NEAR_MIN = 1.5;
const EYE = 1.62;
const RANGE = 40;
const DEG = Math.PI / 180;
const sim = simStatus();
const skip = sim.world ? false : `shared/sim/world.js is a placeholder (${sim.placeholders.join(', ')})`;

/** Mean and nearest free distance over the central +-15 degrees of a yaw (yaw 0 looks along -Z). */
function view(world, hit, x, y, z, yaw) {
  let sum = 0;
  let near = Infinity;
  for (let a = -15; a <= 15; a += 5) {
    const dx = -Math.sin(yaw + a * DEG);
    const dz = -Math.cos(yaw + a * DEG);
    const t = world.raycast(x, y, z, dx, 0, dz, RANGE, RAY.BULLET, hit) ? hit.t : RANGE;
    sum += t;
    near = Math.min(near, t);
  }
  return { mean: sum / 7, near };
}

test('Graveyard: the courtyard starts see through the chapel arch rather than into a perimeter wall', { skip }, async () => {
  const { build } = await import('../shared/maps/graveyard.js');
  const map = build();
  const world = createWorld(map);
  const hit = createRayHit();
  const starts = map.spawns.alpha.filter((spawn) => spawn.z === 12);
  assert.equal(starts.length, 4);
  for (const spawn of starts) {
    // 10 m reaches past the chapel wall plane (8.49 m along a 45 degree yaw from the near row), so a
    // sealed arch would be hit, not missed by the ray's range.
    assert.equal(world.raycast(spawn.x, spawn.y + EYE, spawn.z,
      -Math.sin(spawn.yaw), 0, -Math.cos(spawn.yaw), 10, RAY.BULLET, hit), false,
    `spawn at ${spawn.x}, ${spawn.z} faces a clear route through the arch`);
  }
});

test('the rule covers every map of the catalogue', () => {
  assert.deepEqual([...MAP_IDS].sort(), ['beacon', 'bluestone', 'cordon', 'drydock', 'foundry', 'graveyard', 'railyard', 'sandhaven', 'testrange'], 'a new map: it is checked below like the others');
});

test('Graveyard opens toward the lit courtyard routes instead of the perimeter', async () => {
  const { build } = await import('../shared/maps/graveyard.js');
  const map = build();
  const world = createWorld(map);
  const hit = createRayHit();
  for (const spawn of map.spawns.alpha) {
    const dx = -Math.sin(spawn.yaw);
    const dz = -Math.cos(spawn.yaw);
    assert.ok(dz < 0, `spawn at ${spawn.x}, ${spawn.z} faces toward the courtyard or chapel`);
    if (spawn.z === 12) {
      assert.equal(world.raycast(spawn.x, EYE, spawn.z, dx, 0, dz, 10, RAY.BULLET, hit), false,
        'the near row sees through the chapel arch');
    }
  }
  assert.ok(map.lights.filter(({ pos: [, , z] }) => z >= 6 && z <= 22).length >= 2,
    'courtyard approaches have practical light sources');
  assert.equal(map.lighting.timeOfDay, 'midnight');
  assert.ok(Math.exp(-((map.lighting.fogDensity * 18) ** 2)) >= 0.5,
    'distance fog leaves at least half the scene signal at 18 m');
});

for (const name of MAP_IDS) {
  test(`${name}: no spawn faces a wall (at least ${SPAWN_VIEW_MIN} m of view over its central 30 degrees, nothing nearer than ${SPAWN_NEAR_MIN} m)`, { skip }, async () => {
    const { build } = await import(`../shared/maps/${name}.js`);
    const def = build();
    const world = createWorld(def);
    const hit = createRayHit();
    const walled = [];
    for (const team of ['alpha', 'bravo', 'ffa']) {
      def.spawns[team].forEach((sp, i) => {
        const v = view(world, hit, sp.x, sp.y + EYE, sp.z, sp.yaw);
        if (v.mean < SPAWN_VIEW_MIN || v.near < SPAWN_NEAR_MIN) walled.push(`${team}[${i}] (${sp.x}, ${sp.z}) yaw ${Math.round(sp.yaw / DEG)}: mean ${v.mean.toFixed(1)} m, nearest ${v.near.toFixed(1)} m`);
      });
    }
    assert.deepEqual(walled, []);
  });
}

// ...and never at another spawn: a spawn whose facing points (within SPAWN_AIM_DEG) at a spawn a
// possible enemy may take, inside SPAWN_AIM_RANGE metres with a clear sight line eye to eye, is a
// spawn-on-spawn duel the moment both are used. Enemies: the other team's spawns and every FFA spawn
// (a team falls back to those, 6.1); in a free-for-all every other FFA spawn. Copies of one spot
// (a team spawn also listed for FFA) are one spawn. Every map players meet each other on: the
// rotation and a private room's picker (the catalogue less its dev maps). The Proving Ground is a
// dev map that players see only in Training, offline, where the FFA spawns hold practice targets
// and facing them is the point.
const SPAWN_AIM_DEG = 10;
const SPAWN_AIM_RANGE = 30;
const RIVALS = { alpha: ['bravo', 'ffa'], bravo: ['alpha', 'ffa'], ffa: ['alpha', 'bravo', 'ffa'] };
// Every map but the Proving Ground: the rotation (Cordon and Bluestone joined it on the owner's
// word, 2026-12-06, and Beacon Point with the seventh map, 2026-12-07) and any map that is dev-only,
// which is still checked.
const PLAYED = MAP_IDS.filter((id) => id !== 'testrange');

test('spawn-on-spawn: every map players meet on is checked (all but the dev maps)', () => {
  assert.deepEqual([...PLAYED].sort(), ['beacon', 'bluestone', 'cordon', 'drydock', 'foundry', 'graveyard', 'railyard', 'sandhaven']);
});

for (const name of PLAYED) {
  test(`${name}: no spawn faces a spawn an enemy may take (within ${SPAWN_AIM_DEG} degrees and ${SPAWN_AIM_RANGE} m, in sight)`, { skip }, async () => {
    const { build } = await import(`../shared/maps/${name}.js`);
    const def = build();
    const world = createWorld(def);
    const facing = [];
    for (const team of ['alpha', 'bravo', 'ffa']) {
      def.spawns[team].forEach((sp, i) => {
        const fx = -Math.sin(sp.yaw);
        const fz = -Math.cos(sp.yaw);
        for (const other of RIVALS[team]) {
          def.spawns[other].forEach((op, j) => {
            const dx = op.x - sp.x;
            const dz = op.z - sp.z;
            const d = Math.hypot(dx, dz);
            if (d < 1 || d > SPAWN_AIM_RANGE) return;
            const off = Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / d))) / DEG;
            if (off > SPAWN_AIM_DEG) return;
            if (!world.sightLine(sp.x, sp.y + EYE, sp.z, op.x, op.y + EYE, op.z)) return;
            facing.push(`${team}[${i}] (${sp.x}, ${sp.z}) yaw ${Math.round(sp.yaw / DEG)} looks at ${other}[${j}] (${op.x}, ${op.y}, ${op.z}): ${d.toFixed(1)} m, ${off.toFixed(1)} deg off`);
          });
        }
      });
    }
    assert.deepEqual(facing, []);
  });
}
