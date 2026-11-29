// hitbox-sync (CONTRACT 9.9, 5.5): the drawn head of a remote soldier stays on the server's head hit sphere
// through every stance change. The server moves the sphere with the sim's crouchT (movement.js: linear over
// CROUCH_TIME, rewound by the lag compensation to the tick the shooter saw); the client draws the same tick
// from the CROUCHED / DOWNED flags. Before this the drawn body lagged the sphere by up to 25 cm for half a
// second after a crouch or a down, so a shot at the visible head scored a body hit or a miss. Pure three.js maths.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PFLAG, MOVE, TEAM, ZONE } from '../shared/constants.js';
import { hitboxLayout } from '../shared/pose.js';
import { rayVsPlayer, createPlayerHit } from '../shared/sim/hitboxes.js';
import { createSoldier } from '../client/src/models/character/soldier.js';
import { createKitMaterials } from '../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../client/src/models/character/weaponRack.js';

const DT = 1 / 60;
const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
/** The bound: the drawn head's centre (the `head` anchor) within this of the hit sphere's centre, every frame. */
const BOUND = 0.08;

/**
 * Drive one soldier through stand -> crouch -> stand -> down -> rise at `speed` (m/s, forward; a crouch and
 * a down move at most CROUCH_SPEED / stand still), the sim's crouchT beside it. Calls `each` every frame.
 */
function drive(speed, each) {
  const soldier = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
  const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE, weaponId: 'kr7', lean: 0 };
  const phases = [
    ['stand', 1.0, false, false],
    ['crouch', 0.8, true, false],
    ['stand up', 0.8, false, false],
    ['down', 1.0, true, true],
    ['rise', 0.8, false, false],
  ];
  const head = new THREE.Vector3();
  const lay = { legsTop: 0, torsoTop: 0, headY: 0 };
  let crouchT = 0;
  for (const [phase, secs, crouched, downed] of phases) {
    const n = Math.round(secs / DT);
    for (let k = 0; k < n; k++) {
      view.flags = BASE | (crouched ? PFLAG.CROUCHED : 0) | (downed ? PFLAG.DOWNED : 0);
      view.weaponId = downed ? 'p9' : 'kr7';
      const v = downed ? 0 : crouched ? Math.min(speed, MOVE.CROUCH_SPEED) : speed;
      view.vz = -v;
      view.z += view.vz * DT;
      // movement.js blendCrouch
      crouchT = crouched ? Math.min(1, crouchT + DT / MOVE.CROUCH_TIME) : Math.max(0, crouchT - DT / MOVE.CROUCH_TIME);
      soldier.animator.setPose(view);
      soldier.animator.update(DT);
      soldier.object.updateMatrixWorld(true);
      soldier.anchors.head.getWorldPosition(head);
      hitboxLayout(lay, crouchT);
      each({ phase, k, head, view, crouchT, centre: new THREE.Vector3(view.x, view.y + lay.headY, view.z), standing: !crouched && !downed });
    }
  }
}

for (const speed of [0, MOVE.CROUCH_SPEED]) {
  test(`hitbox-sync: the drawn head stays within ${BOUND * 100} cm of the head sphere through crouch, stand, down and rise (${speed} m/s)`, () => {
    let worst = { d: 0 };
    drive(speed, ({ phase, k, head, centre, standing }) => {
      // A soldier who is up and running carries the run's own forward lean (not a stance change): the
      // stance phases and the first 0.4 s after standing up are what this holds.
      if (standing && (phase === 'stand' || k > 24) && speed > 0) return;
      const d = head.distanceTo(centre);
      if (d > worst.d) worst = { d, phase, k };
    });
    assert.ok(worst.d <= BOUND, `head ${(worst.d * 100).toFixed(1)} cm from the sphere in "${worst.phase}" frame ${worst.k}`);
  });
}

test('hitbox-sync: a shot at the visible head scores HEAD on every frame of every stance change', () => {
  const hit = createPlayerHit();
  const misses = [];
  let shots = 0;
  drive(0, ({ phase, k, head, view, crouchT }) => {
    // shooters 12 m away in front and to the side, at eye height, aiming at the drawn head's centre
    for (const [sx, sz] of [[0, -12], [12, 0], [-8.5, -8.5]]) {
      const ox = view.x + sx;
      const oy = MOVE.EYE_STAND;
      const oz = view.z + sz;
      let dx = head.x - ox;
      let dy = head.y - oy;
      let dz = head.z - oz;
      const len = Math.hypot(dx, dy, dz);
      dx /= len;
      dy /= len;
      dz /= len;
      shots++;
      const ok = rayVsPlayer(ox, oy, oz, dx, dy, dz, 100, view.x, view.y, view.z, crouchT, hit) && hit.zone === ZONE.HEAD;
      if (!ok) misses.push(`${phase}#${k}`);
    }
  });
  assert.equal(misses.length, 0, `${misses.length}/${shots} shots at the drawn head did not score HEAD: ${misses.slice(0, 8).join(', ')}`);
});
