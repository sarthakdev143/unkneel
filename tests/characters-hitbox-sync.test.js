// hitbox-sync (CONTRACT 9.9, 5.5): the drawn head of a remote soldier stays on the server's head hit sphere
// through every stance change, as a client really sees it: the sim at 60 Hz moves crouchT linearly over
// CROUCH_TIME (movement.js), a snapshot every SNAPSHOT_EVERY ticks carries the flags, the client draws
// INTERP_DELAY behind at its own frame rate with the flags of the older snapshot of the pair (interp.js), and
// the server's lag compensation rewinds the sphere to that same moment (history.js: crouchT per tick,
// interpolated). Before this the drawn head trailed the sphere by up to 25 cm for half a second after a crouch
// or a down, and 52 of 792 shots at the visible head scored a body hit or a miss. The correction must not put a
// knee through the floor, lift a foot off it or touch a slide. Pure three.js maths.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PFLAG, MOVE, TEAM, ZONE, SNAPSHOT_EVERY, DT as TICK } from '../shared/constants.js';
import { headHeight } from '../shared/pose.js';
import { rayVsPlayer, createPlayerHit } from '../shared/sim/hitboxes.js';
import { createSoldier } from '../client/src/models/character/soldier.js';
import { createKitMaterials } from '../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../client/src/models/character/weaponRack.js';
import { B, FOOT } from '../client/src/models/character/rig.js';

const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const C = PFLAG.CROUCHED;
const DOWN = PFLAG.CROUCHED | PFLAG.DOWNED;
const SLIDE = PFLAG.SLIDING | PFLAG.CROUCHED;
const DELAY = 0.1;
const FPS = [30, 60, 144];
const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
/** The bound: the drawn head's centre (the `head` anchor) within this of the hit sphere's centre. */
const BOUND = 0.08;
/** No knee joint lower than this (main's lowest in a kneel is 2.2 cm). */
const KNEE_FLOOR = 0.02;
/** Heel and ball of a planted foot: no deeper than this. The kneel's curled-under back toes sink 5.1 cm on main: TOE_FLOOR. */
const SOLE_FLOOR = -0.015;
const TOE_FLOOR = -0.06;
/** A slide's pose eases out over ~50 ms once the drawn flag drops, 1 to 2 ticks and up to a frame after the sim's: not held to the bound. */
const SLIDE_EXIT = 0.1;
const SOLE = [new THREE.Vector3(0, -FOOT.ankle, FOOT.heel), new THREE.Vector3(0, -FOOT.ankle, -FOOT.ball)];
const TOE = new THREE.Vector3(0, -FOOT.ankle, -FOOT.toe);

/**
 * Scenarios: [name, [[seconds, flags, forward speed m/s (-1: a slide's decaying speed)]...], bound, settled bound].
 * Down from a run: the back foot is where the run left it, 18 to 25 cm behind. For the first FROM_RUN s the kneel
 * is still taking it down and the knee floor is what holds the head up (to 12 cm); after that the back knee rests
 * on its 6 cm floor and with the foot 25 cm back the head stays up to 11 cm over the sphere (main: 8.5 to 14.6 cm
 * there). The knee wins; both are inside the 16 cm sphere, so the shots below still score HEAD.
 */
const FROM_RUN = 0.3;
const SCENARIOS = [
  ['crouch, stand, down, rise (still)', [[1.0, 0, 0], [0.8, C, 0], [0.8, 0, 0], [1.0, DOWN, 0], [0.8, 0, 0]], BOUND],
  ['crouch-walk 2.4 and stand up', [[0.6, 0, 0], [1.2, C, MOVE.CROUCH_SPEED], [0.8, 0, MOVE.CROUCH_SPEED]], BOUND],
  ['crouch-walk 1.0', [[0.6, 0, 0], [1.6, C, 1.0]], BOUND],
  ['down from a 2.4 run', [[1.0, 0, 2.4], [1.2, DOWN, 0], [0.8, 0, 0]], 0.12, 0.11],
  ['down from a 4.6 run', [[1.0, 0, MOVE.WALK_SPEED], [1.2, DOWN, 0]], 0.12, 0.11],
  ['slide into a crouch', [[0.8, PFLAG.SPRINTING, MOVE.SPRINT_SPEED], [MOVE.SLIDE_TIME, SLIDE, -1], [1.0, C, 0]], BOUND],
];

const STANCE = PFLAG.CROUCHED | PFLAG.DOWNED | PFLAG.SLIDING;

/** Seconds since the stance flags last changed in the sim at view time, the flags before that and the sim's flags now. */
function lastChange(ticks, tv) {
  const fi = Math.min(ticks.length - 1, Math.floor(tv / TICK));
  let k = fi;
  while (k > 0 && (ticks[k - 1].flags & STANCE) === (ticks[fi].flags & STANCE)) k--;
  return { since: tv - k * TICK, before: k > 0 ? ticks[k - 1].flags : ticks[0].flags, sim: ticks[fi].flags };
}

/**
 * Run one scenario at `fps`, the stance changes `parity` ticks later against the snapshot ticks.
 * Calls each(frame) with the drawn head, the lowest knee joint, heel/ball and toe, the pelvis height, the
 * sphere's centre and the server's crouchT at the drawn moment.
 */
function run(phases, fps, parity, each, direct = false) {
  const ticks = [];
  let crouchT = 0;
  let z = 0;
  phases.forEach(([secs, flags, speed], p) => {
    const n = Math.round(secs / TICK) + (p === 0 ? parity : 0);
    for (let k = 0; k < n; k++) {
      const v = speed >= 0 ? speed : MOVE.SLIDE_SPEED + (MOVE.SLIDE_END_SPEED - MOVE.SLIDE_SPEED) * (k / n);
      // movement.js blendCrouch, on the tick
      crouchT = flags & PFLAG.CROUCHED ? Math.min(1, crouchT + TICK / MOVE.CROUCH_TIME) : Math.max(0, crouchT - TICK / MOVE.CROUCH_TIME);
      z -= v * TICK;
      ticks.push({ flags: BASE | flags, crouchT, z, v });
    }
  });
  const soldier = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
  const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE, weaponId: 'kr7', lean: 0, flagsAge: 0, flagsNext: BASE };
  const head = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const dt = 1 / fps;
  let ownT = 0;
  const end = (ticks.length - 1) * TICK + DELAY;
  for (let tr = DELAY + dt; tr <= end; tr += dt) {
    const tv = tr - DELAY;
    // flags from the older snapshot of the pair (interp.js: pa.flags, flagsAge, flagsNext); positions and the
    // server's crouchT interpolate between ticks
    const fi = Math.min(ticks.length - 2, Math.floor(tv / TICK));
    const si = fi - (fi % SNAPSHOT_EVERY);
    const u = Math.min(1, tv / TICK - fi);
    const a = ticks[fi];
    const b = ticks[fi + 1];
    if (direct) {
      // the preview, the local body: flags set per frame, no snapshot timing; the "sphere" ramps from that frame
      view.flags = a.flags;
      view.flagsAge = undefined;
      view.flagsNext = undefined;
      const to = a.flags & PFLAG.CROUCHED ? 1 : 0;
      ownT = to > ownT ? Math.min(to, ownT + dt / MOVE.CROUCH_TIME) : Math.max(to, ownT - dt / MOVE.CROUCH_TIME);
    } else {
      view.flags = ticks[si].flags;
      view.flagsAge = tv - si * TICK;
      view.flagsNext = ticks[Math.min(ticks.length - 1, si + SNAPSHOT_EVERY)].flags;
    }
    view.weaponId = view.flags & PFLAG.DOWNED ? 'p9' : 'kr7';
    view.z = a.z + (b.z - a.z) * u;
    view.vz = -(a.v + (b.v - a.v) * u);
    const serverCrouchT = direct ? ownT : a.crouchT + (b.crouchT - a.crouchT) * u;
    soldier.animator.setPose(view);
    soldier.animator.update(dt);
    soldier.object.updateMatrixWorld(true);
    soldier.anchors.head.getWorldPosition(head);
    let kneeY = 9;
    for (const bone of [B.SHIN_L, B.SHIN_R]) kneeY = Math.min(kneeY, soldier.bones[bone].getWorldPosition(tmp).y);
    let soleY = 9;
    let toeY = 9;
    for (const bone of [B.FOOT_L, B.FOOT_R]) {
      const m = soldier.bones[bone].matrixWorld;
      for (const p of SOLE) soleY = Math.min(soleY, tmp.copy(p).applyMatrix4(m).y);
      toeY = Math.min(toeY, tmp.copy(TOE).applyMatrix4(m).y);
    }
    const pelvisY = soldier.bones[B.PELVIS].getWorldPosition(tmp).y;
    const centre = new THREE.Vector3(view.x, view.y + headHeight(serverCrouchT), view.z);
    each({ tv, head, view, serverCrouchT, centre, flags: view.flags, kneeY, soleY, toeY, pelvisY, ...lastChange(ticks, tv) });
  }
}

/**
 * Frames the head is held on the sphere: not in a slide (drawn or in the sim) or its first SLIDE_EXIT, and not up
 * and on the move past 0.4 s after standing. A slide and a run carry their own pose (sat back on the hip, the
 * run's lean): not stance changes, not part of this.
 */
function held(f, phases) {
  const standing = (f.flags & (PFLAG.CROUCHED | PFLAG.DOWNED)) === 0;
  if (((f.flags | f.sim) & PFLAG.SLIDING) !== 0) return false;
  if ((f.before & PFLAG.SLIDING) !== 0 && f.since < SLIDE_EXIT) return false;
  return !(standing && f.view.vz < -0.1 && (f.since > 0.4 || f.tv < phases[0][0]));
}

for (const [name, phases, bound, settled = bound] of SCENARIOS) {
  for (const fps of FPS) {
    const within = settled === bound ? `${bound * 100} cm` : `${bound * 100} cm (${settled * 100} cm after ${FROM_RUN} s)`;
    test(`hitbox-sync: ${name} at ${fps} fps: head within ${within} of the sphere, no knee under ${KNEE_FLOOR * 100} cm, the feet on the floor`, () => {
      let worst = { d: 0, tv: 0, parity: 0 };
      let late = { d: 0, tv: 0, parity: 0 };
      let knee = { y: 9, tv: 0 };
      let sole = 9;
      let toe = 9;
      for (const parity of [0, 1]) {
        run(phases, fps, parity, (f) => {
          if (held(f, phases)) {
            const d = f.head.distanceTo(f.centre);
            if (d > worst.d) worst = { d, tv: f.tv, parity };
            if (f.since >= FROM_RUN && d > late.d) late = { d, tv: f.tv, parity };
          }
          if (f.kneeY < knee.y) knee = { y: f.kneeY, tv: f.tv };
          if ((f.flags & PFLAG.SLIDING) === 0) {
            sole = Math.min(sole, f.soleY);
            toe = Math.min(toe, f.toeY);
          }
        });
      }
      const wrong = [];
      if (worst.d > bound) wrong.push(`head ${(worst.d * 100).toFixed(1)} cm from the sphere at ${worst.tv.toFixed(3)} s (parity ${worst.parity})`);
      if (late.d > settled) wrong.push(`head ${(late.d * 100).toFixed(1)} cm from the sphere ${FROM_RUN} s or more after a change, at ${late.tv.toFixed(3)} s (parity ${late.parity})`);
      if (knee.y < KNEE_FLOOR) wrong.push(`a knee joint ${(knee.y * 100).toFixed(1)} cm above the floor at ${knee.tv.toFixed(3)} s`);
      if (sole < SOLE_FLOOR) wrong.push(`a heel or ball ${(-sole * 100).toFixed(1)} cm under the floor`);
      if (toe < TOE_FLOOR) wrong.push(`a toe ${(-toe * 100).toFixed(1)} cm under the floor`);
      assert.deepEqual(wrong, []);
    });
  }
}

test('hitbox-sync: a view without snapshot timing (the preview, the local body) ramps from its own flip, no lead: head within 8 cm of that ramp', () => {
  for (const fps of FPS) {
    const bound = BOUND;
    let worst = { d: 0, tv: 0 };
    run(
      SCENARIOS[0][1],
      fps,
      0,
      (f) => {
        if (!held(f, SCENARIOS[0][1])) return;
        const d = f.head.distanceTo(f.centre);
        if (d > worst.d) worst = { d, tv: f.tv };
      },
      true,
    );
    assert.ok(worst.d <= bound, `head ${(worst.d * 100).toFixed(1)} cm from the sphere at ${worst.tv.toFixed(3)} s at ${fps} fps`);
  }
});

test('hitbox-sync: a slide keeps its own pose (no correction lifts it off the floor)', () => {
  for (const fps of FPS) {
    let top = 0;
    run(SCENARIOS[5][1], fps, 0, (f) => {
      // the settled part of the slide (after its first 0.25 s)
      if ((f.flags & PFLAG.SLIDING) !== 0 && f.since > 0.25) top = Math.max(top, f.pelvisY);
    });
    // the slide's own pose has the pelvis at 27.3 cm (as on main)
    assert.ok(top < 0.29, `the pelvis rises to ${(top * 100).toFixed(1)} cm in a slide at ${fps} fps`);
  }
});

test('hitbox-sync: a shot at the visible head scores HEAD on every held frame of every scenario, at 30, 60 and 144 fps', () => {
  const hit = createPlayerHit();
  const misses = [];
  let shots = 0;
  let exit = 0;
  for (const [name, phases] of SCENARIOS) {
    for (const fps of FPS) {
      for (const parity of [0, 1]) {
        run(phases, fps, parity, (f) => {
          const inExit = (f.flags & PFLAG.SLIDING) === 0 && (f.before & PFLAG.SLIDING) !== 0 && f.since < SLIDE_EXIT;
          if (!held(f, phases) && !inExit) return;
          const { head, view, serverCrouchT } = f;
          // shooters 12 m away in front, to the side and diagonally, at eye height, aiming at the drawn head's centre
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
            const scored = rayVsPlayer(ox, oy, oz, dx, dy, dz, 100, view.x, view.y, view.z, serverCrouchT, hit) && hit.zone === ZONE.HEAD;
            if (inExit) exit += scored ? 0 : 1;
            else {
              shots++;
              if (!scored) misses.push(`${name} ${fps}fps ${f.tv.toFixed(3)}s`);
            }
          }
        });
      }
    }
  }
  assert.equal(misses.length, 0, `${misses.length}/${shots} shots at the drawn head did not score HEAD: ${misses.slice(0, 8).join(', ')}`);
  // the slide's own ease-out (its first SLIDE_EXIT): 12 miss here, 60 to 145 on main
  assert.ok(exit <= 24, `${exit} shots missed in the frames a slide eases out`);
});
