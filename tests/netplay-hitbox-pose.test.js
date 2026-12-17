// hitbox-pose on the real code paths (CONTRACT 5.5, 6.4): the server steps a body's posture on the rows it
// packs (packPublicFromState), records it in the lag-compensation history (with the tick between two snapshot
// ticks taking their mean), and a client steps it on the same rows decoded (unpackPublicPlayer) in interp.js.
// The view at any drawn moment carries exactly the offset the server rewinds to for that moment.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PFLAG, MOVE, TICK_MS, DT, SNAPSHOT_EVERY } from '../shared/constants.js';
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

function play(each, { mutate = false, cull = null } = {}) {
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
  let snapIndex = 0;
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
        snapIndex++;
        // PVS: a culled target's row is absent from this snapshot; the server still stepped its posture above.
        const hidden = cull !== null && cull(snapIndex);
        interp.push(snap(tick, time, hidden ? [] : [unpackPublicPlayer(row)]), time + 30);
        each(interp, history, time, { snapIndex, hidden });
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

/**
 * PVS cull gap: snapshot indices `from..to` (1-based) carry no row for the target. The client keeps its
 * posture state across the omission and steps the first row back once by the elapsed ticks, while the
 * server stepped every snapshot in between (snapshot.js stepPostures, per body, not per recipient).
 * Measured at the drawn moments: the head offset the view carries against the one the server rewinds to.
 */
function cullGap(from, to) {
  const out = { x: 0, y: 0, z: 0, crouchT: 0, yaw: 0, lean: 0, ahead: 0, right: 0, up: 0, alive: false };
  /** index of the snapshot the drawn moment falls in (the last one at or before rt) */
  const times = [0];
  /** @type {{k:number, err:number, pos:number}[]} */
  const samples = [];
  play((interp, history, time, info) => {
    times[info.snapIndex] = time;
    for (const back of [100, 100 + TICK_MS, 100 + TICK_MS / 2, 100 + TICK_MS * 1.3]) {
      const rt = time - back;
      let k = info.snapIndex;
      while (k > 1 && times[k] > rt) k--;
      const v = interp.update(rt, 0.016).find((x) => x.id === 2);
      if (!history.sample(2, rt, out)) continue;
      if (!v) {
        samples.push({ k, err: NaN, pos: NaN });
        continue;
      }
      samples.push({
        k,
        err: Math.hypot(v.poseAhead - out.ahead, v.poseRight - out.right, v.poseUp - out.up),
        pos: Math.hypot(v.x - out.x, v.y - out.y, v.z - out.z),
      });
    }
  }, { cull: (i) => i >= from && i <= to });
  const inCull = samples.filter((s) => s.k >= from + 1 && s.k <= to - 1);
  const early = samples.filter((s) => s.k >= from && s.k <= to - 1);
  const atReentry = samples.filter((s) => s.k >= to && s.k <= to + 2 && !Number.isNaN(s.err));
  const later = samples.filter((s) => s.k > to + 2 && !Number.isNaN(s.err));
  const max = (list, key) => list.reduce((m, s) => Math.max(m, Number.isNaN(s[key]) ? 0 : s[key]), 0);
  /** worst error over drawn moments in snapshots [a, b] */
  const maxErr = (a, b) => max(samples.filter((s) => s.k >= a && s.k <= b), 'err');
  return {
    culledDraws: inCull.length,
    hiddenDraws: inCull.filter((s) => Number.isNaN(s.err)).length,
    earlyDraws: early.filter((s) => !Number.isNaN(s.err)).length,
    worstAtReentry: max(atReentry, 'err'),
    posAtReentry: max(atReentry, 'pos'),
    laterDraws: later.length,
    worstLater: max(later, 'err'),
    maxErr,
  };
}

test('hitbox-pose under a PVS cull gap: the target is not drawn while culled; the first row back steps across the gap within 3 cm of the server', () => {
  // Culled for 19 snapshots (0.63 s) while crouch-walking: the server's posture stays leaned the whole
  // time; the client steps the gap once on re-entry from the mean velocity (measured 2.64 cm at re-entry,
  // 2.41 cm left over the next rows; was 30.0 cm from the old re-seed).
  const r = cullGap(32, 50);
  assert.ok(r.culledDraws > 40 && r.hiddenDraws === r.culledDraws, `culled: ${r.hiddenDraws}/${r.culledDraws} drawn moments showed the body`);
  assert.equal(r.earlyDraws, 0, 'the delay after the cull began: still drawn from the last row received');
  assert.ok(r.worstAtReentry < 0.03, `re-entry offset error ${(r.worstAtReentry * 100).toFixed(2)} cm`);
  assert.ok(r.laterDraws > 100 && r.worstLater < 0.03, `after re-entry ${(r.worstLater * 100).toFixed(2)} cm over ${r.laterDraws} moments`);
  // The drawn position is ahead of the render time too: the body is drawn at the re-entry row before it is real.
  assert.ok(r.posAtReentry > 0.07, `position error at re-entry ${(r.posAtReentry * 100).toFixed(1)} cm`);

  // The cull ends as the crouch-walk starts: the mean velocity over the standing gap is zero, which is
  // what the server holds too (0.0 cm; was 26.9 cm from the old re-seed to the target).
  const t = cullGap(10, 26);
  assert.ok(t.worstAtReentry < 1e-9, `mid-transition re-entry error ${(t.worstAtReentry * 100).toFixed(2)} cm`);
  assert.ok(t.maxErr(27, 41) < 1e-9, `still ${(t.maxErr(27, 41) * 100).toFixed(2)} cm out 0.15-0.5 s later`);
  assert.ok(t.maxErr(45, Infinity) < 1e-9, `not recovered 0.6 s later: ${(t.maxErr(45, Infinity) * 100).toFixed(3)} cm`);

  // The stance changes during the cull (the walker stops): the mean velocity holds a small lean while the
  // server ramps out, then both settle on the target (measured 1.86 cm; was 28.5 cm from the old re-seed).
  const c = cullGap(40, 60);
  assert.ok(c.worstAtReentry < 0.03, `mid-cull change error ${(c.worstAtReentry * 100).toFixed(2)} cm`);
  assert.ok(c.maxErr(61, 85) < 0.03, `still ${(c.maxErr(61, 85) * 100).toFixed(2)} cm out 0.15-0.8 s later`);
  assert.ok(c.maxErr(95, Infinity) < 1e-9, `not recovered 1.1 s later: ${(c.maxErr(95, Infinity) * 100).toFixed(3)} cm`);
});

test('hitbox-pose: a kill while the body is culled resets the posture, and the respawn seeds from its first two rows like the server', () => {
  const ALIVE_C = ALIVE | PFLAG.CROUCHED;
  const s = createPlayerState(2);
  s.alive = true;
  s.health = 100;
  const mp = { hasEntity: true, state: s, posture: createPosture() };
  const interp = createInterpolation({ isEnemy: () => true, getPlayerInfo: () => ({ name: 'Rook', team: 2, isBot: false }) });
  let tick = 0;
  /** Advance one snapshot tick (two sim ticks): the server steps its posture, the client gets the row if visible. */
  function row(flags, visible, spawnAt = 0) {
    tick += SNAPSHOT_EVERY;
    const time = 1000 + tick * TICK_MS;
    const packed = packPublicFromState(s, flags);
    stepPosture(mp.posture, tick, packed[1], packed[2], packed[4], packed[5], true);
    interp.push(snap(tick, time, visible ? [unpackPublicPlayer(packed)] : []), time + 30);
    if (spawnAt) interp.markSpawn(2, spawnAt, s.x, s.y, s.z);
    const v = interp.update(time, 0.016).find((x) => x.id === 2);
    return { time, view: v, pose: [mp.posture.ahead, mp.posture.right, mp.posture.up] };
  }
  // A crouch-walk to the side (yaw 0, +x): the client leans with the server (right offset ~19 cm).
  for (let i = 0; i < 30; i++) {
    s.x += MOVE.CROUCH_SPEED * SNAPSHOT_EVERY * DT;
    row(ALIVE_C, true);
  }
  assert.ok(mp.posture.right > 0.1, `warm posture right ${(mp.posture.right * 100).toFixed(1)} cm`);
  // Killed: the server's dead row resets its posture; the client's body is culled, so only the kill event arrives.
  s.alive = false;
  for (let i = 0; i < 2; i++) {
    const r = row(PFLAG.ON_GROUND, false);
    if (i === 0) interp.markDead(2);
    assert.equal(r.pose[0] + r.pose[1] + r.pose[2], 0, 'the server reset the posture on the dead row');
  }
  // Respawn across the map, crouch-walking forward at once: the server seeds from its first two rows; the
  // client's posture was reset by the kill and seeds from the same two rows (deleted state would ramp instead).
  s.alive = true;
  s.health = 100;
  s.x = 5;
  s.z = 5;
  s.yaw = 0;
  const errs = [];
  for (let i = 0; i < 6; i++) {
    s.z -= MOVE.CROUCH_SPEED * SNAPSHOT_EVERY * DT;
    const t = 1000 + (tick + SNAPSHOT_EVERY) * TICK_MS;
    const r = row(ALIVE_C, true, i === 0 ? t : 0);
    assert.ok(r.view, `respawn row ${i} drawn`);
    errs.push({ i, err: Math.hypot(r.view.poseAhead - r.pose[0], r.view.poseRight - r.pose[1], r.view.poseUp - r.pose[2]), ahead: r.pose[0] });
  }
  assert.ok(errs[1].ahead > 0.2, `the server's second row seeds the lean: ${(errs[1].ahead * 100).toFixed(1)} cm`);
  const worst = Math.max(...errs.map((e) => e.err));
  assert.ok(worst < 1e-9, `client vs server after respawn: ${(worst * 100).toFixed(4)} cm`);
});
