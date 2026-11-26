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
import { MAP_IDS, getMapMeta } from '../shared/maps/index.js';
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

test('the rule covers every map of the catalogue', () => {
  assert.deepEqual([...MAP_IDS].sort(), ['drydock', 'railyard', 'sandhaven', 'testrange'], 'a new map: it is checked below like the others');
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
const PLAYED = MAP_IDS.filter((id) => !getMapMeta(id).devOnly);

test('spawn-on-spawn: every map players meet on is checked (all but the dev map)', () => {
  assert.deepEqual([...PLAYED].sort(), ['drydock', 'railyard', 'sandhaven']);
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

// ...and on Drydock, where every newcomer's guided first match is, no gate spawn sees a baffle's end as a
// free-standing slab in the middle of its first view (polish 5: firstrun-1's f907 shot, the West Gate's
// south-end spawn, a dark slab 7 m ahead and 12 degrees left with the road on one side and the walkway
// behind the baffle on the other): over the central +-18 degrees (one-degree rays), no ray nearer than
// 15 m is more than 4 m shorter than the farther of its two neighbours on each side. Every team spawn
// of Drydock is a gate spawn (the West Gate's, mirrored for the East's).
const SLAB_SPAN = 18;
const SLAB_NEAR = 15;
const SLAB_STEP = 4;
test('drydock: no gate spawn sees a baffle end as a slab across the middle of its first view', { skip }, async () => {
  const { build } = await import('../shared/maps/drydock.js');
  const def = build();
  const world = createWorld(def);
  const hit = createRayHit();
  const slabs = [];
  for (const team of ['alpha', 'bravo']) {
    def.spawns[team].forEach((sp, i) => {
      const ray = (a) => {
        const yaw = sp.yaw + a * DEG;
        return world.raycast(sp.x, sp.y + EYE, sp.z, -Math.sin(yaw), 0, -Math.cos(yaw), RANGE, RAY.BULLET, hit) ? hit.t : RANGE;
      };
      for (let a = -SLAB_SPAN; a <= SLAB_SPAN; a++) {
        const t = ray(a);
        if (t >= SLAB_NEAR) continue;
        const left = Math.max(ray(a - 1), ray(a - 2));
        const right = Math.max(ray(a + 1), ray(a + 2));
        if (left - t > SLAB_STEP && right - t > SLAB_STEP) slabs.push(`${team}[${i}] (${sp.x}, ${sp.z}) yaw ${Math.round(sp.yaw / DEG)}: ${t.toFixed(1)} m at ${a} degrees`);
      }
    });
  }
  assert.deepEqual(slabs, []);
});
