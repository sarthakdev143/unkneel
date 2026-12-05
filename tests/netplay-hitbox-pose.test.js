// hitbox-pose on the real code paths (CONTRACT 5.5, 6.4): the server steps a body's posture on the rows it
// packs (packPublicFromState), records it in the lag-compensation history (with the tick between two snapshot
// ticks taking their mean), and a client steps it on the same rows decoded (unpackPublicPlayer) in interp.js.
// The view at any drawn moment carries exactly the offset the server rewinds to for that moment.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PFLAG, MOVE, TICK_MS, SNAPSHOT_EVERY } from '../shared/constants.js';
import { packPublicFromState, unpackPublicPlayer } from '../shared/protocol.js';
import { createPlayerState } from '../shared/playerState.js';
import { createPosture, stepPosture, postureOffset } from '../shared/sim/posture.js';
import { History } from '../server/history.js';
import { createInterpolation } from '../client/src/game/interp.js';

const ALIVE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const C = PFLAG.CROUCHED;
const SL = PFLAG.SLIDING | PFLAG.CROUCHED;
const snap = (tick, time, players) => ({ tick, time, ack: 0, phase: 2, timeLeft: 0, teamScores: [0, 0], self: null, players, projectiles: [], smokes: [], events: [], scores: null });

/** A timeline of [seconds, flags, speed m/s, direction deg, turn rad/s]: crouch-walks, turns, a stop, a slide. */
const TIMELINE = [
  [0.4, 0, 0, 0, 0],
  [0.5, C, 0, 0, 0],
  [1.0, C, MOVE.CROUCH_SPEED, 0, 0.6],
  [0.8, C, MOVE.CROUCH_SPEED, 90, -0.8],
  [0.8, C, 0, 0, 0],
  [0.6, PFLAG.SPRINTING, MOVE.SPRINT_SPEED, 0, 0],
  [0.9, SL, -1, 0, 0],
  [1.0, C, MOVE.CROUCH_SPEED, 225, 0.3],
];

function play(each, { mutate = false } = {}) {
  const s = createPlayerState(2);
  s.alive = true;
  s.health = 100;
  const mp = { hasEntity: true, state: s, posture: createPosture() };
  const players = new Map([[2, mp]]);
  const history = new History();
  const interp = createInterpolation({ isEnemy: () => true, getPlayerInfo: () => ({ name: 'Rook', team: 2, isBot: false }) });
  let tick = 0;
  let vx = 0;
  let vz = 0;
  for (const [secs, flags, speed, deg, turn] of TIMELINE) {
    const n = Math.round(secs * 60);
    for (let k = 0; k < n; k++) {
      tick++;
      s.yaw += turn / 60;
      const a = (deg * Math.PI) / 180 + s.yaw;
      if (speed < 0) {
        const v = MOVE.SLIDE_SPEED + (MOVE.SLIDE_END_SPEED - MOVE.SLIDE_SPEED) * (k / n);
        vx = -Math.sin(s.yaw) * v;
        vz = -Math.cos(s.yaw) * v;
      } else {
        const tx = Math.sin(a) * speed;
        const tz = -Math.cos(a) * speed;
        const dx = tx - vx;
        const dz = tz - vz;
        const d = Math.hypot(dx, dz);
        const st = MOVE.ACCEL_GROUND / 60;
        if (d <= st) {
          vx = tx;
          vz = tz;
        } else {
          vx += (dx / d) * st;
          vz += (dz / d) * st;
        }
      }
      s.x += vx / 60;
      s.z += vz / 60;
      const time = 1000 + tick * TICK_MS;
      const snapTick = tick % SNAPSHOT_EVERY === 0;
      let row = null;
      if (snapTick) {
        // Match.step: the posture on the row a snapshot carries, then the record, then the patch
        row = packPublicFromState(s, ALIVE | flags);
        if (mutate) stepPosture(mp.posture, tick, row[1], s.x * 100, s.z * 100, row[5], true);
        else stepPosture(mp.posture, tick, row[1], row[2], row[4], row[5], true);
      }
      history.record(time, players);
      if (snapTick) {
        history.patchPosture();
        interp.push(snap(tick, time, [unpackPublicPlayer(row)]), time + 30);
        each(interp, history, time);
      }
    }
  }
}

function compare(opts) {
  const out = { x: 0, y: 0, z: 0, crouchT: 0, yaw: 0, lean: 0, ahead: 0, right: 0, up: 0, alive: false };
  const w1 = { x: 0, y: 0, z: 0 };
  const w2 = { x: 0, y: 0, z: 0 };
  let worst = 0;
  let worldWorst = 0;
  let n = 0;
  let moving = 0;
  play((interp, history, time) => {
    // drawn moments 100 ms back, on a snapshot tick, a tick between and in between ticks
    for (const back of [100, 100 + TICK_MS, 100 + TICK_MS / 2, 100 + TICK_MS * 1.3]) {
      const rt = time - back;
      const v = interp.update(rt, 0.016).find((x) => x.id === 2);
      if (!v || !history.sample(2, rt, out)) continue;
      n++;
      const e = Math.hypot(v.poseAhead - out.ahead, v.poseRight - out.right, v.poseUp - out.up);
      worst = Math.max(worst, e);
      if (Math.hypot(out.ahead, out.right, out.up) > 0.05) moving++;
      postureOffset(w1, v.poseAhead, v.poseRight, v.poseUp, v.yaw);
      postureOffset(w2, out.ahead, out.right, out.up, out.yaw);
      worldWorst = Math.max(worldWorst, Math.hypot(w1.x - w2.x, w1.y - w2.y, w1.z - w2.z));
    }
  }, opts);
  return { worst, worldWorst, n, moving };
}

test('hitbox-pose: the view a client draws carries the posture offset the server rewinds to, on every drawn moment (body frame exact; world within 1 mm)', () => {
  const r = compare();
  assert.ok(r.n > 500 && r.moving > 200, `${r.n} moments, ${r.moving} with an offset`);
  assert.ok(r.worst < 1e-9, `the client's offset is ${(r.worst * 100).toFixed(5)} cm off the server's`);
  // the world offset turns with the facing: the client's is the quantized one's (qAng, 1 mrad)
  assert.ok(r.worldWorst < 0.001, `world ${(r.worldWorst * 100).toFixed(3)} cm`);
});

test('hitbox-pose: a server stepping on unrounded positions (not what it sends) disagrees with its clients', () => {
  const r = compare({ mutate: true });
  assert.ok(r.worst > 1e-6, `unrounded positions still agree to ${(r.worst * 100).toFixed(6)} cm`);
});

test('hitbox-pose: the history holds the mean of two snapshot ticks on the tick between them', () => {
  const out = { x: 0, y: 0, z: 0, crouchT: 0, yaw: 0, lean: 0, ahead: 0, right: 0, up: 0, alive: false };
  const s = createPlayerState(3);
  s.alive = true;
  const pp = createPosture();
  const players = new Map([[3, { hasEntity: true, state: s, posture: pp }]]);
  const h = new History();
  pp.ahead = 0.1;
  h.record(1000, players);
  h.patchPosture();
  pp.ahead = 0.1;
  h.record(1000 + TICK_MS, players);
  pp.ahead = 0.3;
  h.record(1000 + 2 * TICK_MS, players);
  h.patchPosture();
  assert.ok(h.sample(3, 1000 + TICK_MS, out));
  assert.ok(Math.abs(out.ahead - 0.2) < 1e-12, `the tick between holds ${out.ahead}`);
  assert.ok(h.sample(3, 1000 + 1.5 * TICK_MS, out));
  assert.ok(Math.abs(out.ahead - 0.25) < 1e-12);
});
