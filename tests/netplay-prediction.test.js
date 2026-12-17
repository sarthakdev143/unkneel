// Prediction and reconciliation (CONTRACT 7.5): the cmd rules, replay equals a
// straight run, and the whole loop against a miniature authority at several
// latencies and frame rates.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createPrediction, RECONCILE, CMD_RING, diffStateFields } from '../client/src/game/prediction.js';
import { createGame } from '../client/src/game/index.js';
import { connectClient } from '../client/src/game/dev/harness.js';
import { EV, createEventBus } from '../shared/events.js';
import { createLocalPlayer } from '../client/src/game/localPlayer.js';
import { BUTTON, DT, TICK_MS, PITCH_LIMIT, TEAM, PHASE, KNIFE_SLOT, MELEE_KIND, MOVE, RESPAWN_DELAY, RELOAD, CMD_STARVE_GRACE_TICKS, CMD_STALL_GRACE_TICKS, CMD_QUEUE_MAX } from '../shared/constants.js';
import { meleeParams } from '../shared/weapons.js';
import { packPlayerState, unpackPlayerState, C2S } from '../shared/protocol.js';
import { stepPlayer } from '../shared/sim/playerSim.js';
import { createPlayerState, clonePlayerState, resetForSpawn, playerStatesEqual, createSimOut, resetSimOut, killPlayerState, heldWeaponId } from '../shared/playerState.js';

import { DEFAULT_LOADOUT } from '../shared/loadouts.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { mulberry32 } from '../shared/math.js';


let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

/** A busy input script: every kind of action the sim knows, deterministic. */
function script(i) {
  const t = i / 60;
  let buttons = 0;
  let slot = 0;
  const phase = Math.floor(t / 2) % 6;
  if (phase !== 5) buttons |= BUTTON.FORWARD;
  if (phase === 1) buttons |= BUTTON.SPRINT;
  if (phase === 2) buttons |= BUTTON.LEFT | BUTTON.FIRE;
  if (phase === 3) buttons |= BUTTON.ADS | (i % 20 < 10 ? BUTTON.FIRE : 0);
  if (phase === 4) buttons |= BUTTON.RIGHT | BUTTON.CROUCH;
  if (i % 97 === 0) buttons |= BUTTON.JUMP;
  if (i % 211 === 5) buttons |= BUTTON.RELOAD;
  if (i % 301 === 150) buttons |= BUTTON.MELEE;
  if (phase === 1 && i % 120 === 60) buttons |= BUTTON.CROUCH; // slide
  if (Math.floor(t / 7) % 2 === 1) slot = 1;
  const yaw = -Math.PI / 2 + Math.sin(t * 0.7) * 1.2;
  const pitch = Math.sin(t * 1.3) * 0.3;
  return { buttons, slot, yaw, pitch };
}

function spawned(id = 1) {
  const s = createPlayerState(id);
  s.team = TEAM.ALPHA;
  const sp = mapDef.spawns.alpha[0];
  resetForSpawn(s, sp.x, sp.y, sp.z, sp.yaw, DEFAULT_LOADOUT);
  return s;
}

test('cmds: seq +1, quantised angles, neutral while dead, no buttons outside LIVE', () => {
  const pred = createPrediction();
  pred.adopt(spawned());
  let cmd = pred.step(world, 7.123456789, 9, 1234.6, BUTTON.FORWARD | BUTTON.FIRE, 1, true);
  assert.equal(cmd.seq, 1);
  assert.equal(cmd.buttons, BUTTON.FORWARD | BUTTON.FIRE);
  assert.equal(cmd.slot, 1);
  assert.equal(cmd.rt, 1235, 'rt = round(renderTime)');
  assert.equal(cmd.pitch, Math.round(PITCH_LIMIT * 1e5) / 1e5, 'pitch clamped then rounded to 5 decimals');
  assert.ok(cmd.yaw > -Math.PI && cmd.yaw <= Math.PI, 'yaw wrapped');
  assert.equal(cmd.yaw, Math.round(cmd.yaw * 1e5) / 1e5);
  assert.equal(pred.cur.yaw, cmd.yaw, 'predicted with exactly the numbers that are sent');
  cmd = pred.step(world, 0, 0, 0, BUTTON.FIRE, 1, false);
  assert.equal(cmd.seq, 2);
  assert.deepEqual([cmd.buttons, cmd.slot, cmd.rt], [0, 1, 0], 'not LIVE: buttons cleared, slot kept, unknown render time is 0');
  killPlayerState(pred.cur);
  for (let i = 0; i < 5; i++) {
    cmd = pred.step(world, 1 + i * 0.1, 0.2, 5000, BUTTON.FORWARD | BUTTON.FIRE | BUTTON.JUMP, 1, true);
    assert.deepEqual([cmd.buttons, cmd.slot], [0, 0], 'dead cmds carry buttons 0 and slot 0');
    assert.equal(cmd.seq, 3 + i);
    assert.ok(Math.abs(cmd.yaw - (1 + i * 0.1)) < 1e-5, 'look stays free');
  }
  assert.equal(pred.getSeq(), 7);
});

test('reconcile: a replay on top of the server state equals the straight run', () => {
  const pred = createPrediction();
  const start = spawned();
  pred.adopt(start);
  // The server: the same cmds, stepped straight through, remembered after every cmd.
  const server = clonePlayerState(start);
  const out = createSimOut();
  const truth = [];
  const N = 900;
  for (let i = 0; i < N; i++) {
    const s = script(i);
    const cmd = pred.step(world, s.yaw, s.pitch, 1000 + i, s.buttons, s.slot, true);
    resetSimOut(out);
    stepPlayer(server, cmd, world, DT, out);
    truth.push(clonePlayerState(server));
    assert.ok(playerStatesEqual(pred.cur, server), `prediction equals the authority at cmd ${cmd.seq}`);
    // Every other tick a snapshot acknowledges a cmd from 3 to 14 ticks ago.
    if (i % 2 === 1) {
      const ack = Math.max(1, cmd.seq - 3 - (i % 12));
      const self = clonePlayerState(truth[ack - 1]);
      self.health = 100 - (i % 40); // damage and regeneration are the server's alone
      server.health = self.health;
      assert.equal(pred.reconcile(self, ack, world), RECONCILE.IN_SYNC);
      assert.equal(pred.cur.health, self.health, 'health is taken from the server without counting as a divergence');
    }
  }
  assert.equal(pred.stats.corrections, 0);
  assert.equal(pred.stats.replays, 0, 'a matching ack needs no replay at all');
  assert.ok(pred.stats.reconciles > 400);
  assert.ok(Math.hypot(pred.cur.x - start.x, pred.cur.z - start.z) > 3, 'the script really moved the player');

  // Now the server disagrees about cmd N - 20: the replay must land exactly where a
  // straight run from that state with the same remaining cmds lands.
  const ack = N - 20;
  const self = clonePlayerState(truth[ack - 1]);
  self.x += 0.4;
  self.vz = 0;
  const expected = clonePlayerState(self);
  for (let seq = ack + 1; seq <= N; seq++) {
    resetSimOut(out);
    stepPlayer(expected, pred.cmds[seq % CMD_RING], world, DT, out);
  }
  const before = clonePlayerState(pred.cur);
  assert.equal(pred.reconcile(self, ack, world), RECONCILE.CORRECTED);
  assert.ok(playerStatesEqual(pred.cur, expected), `replay equals straight run (differs in ${diffStateFields(pred.cur, expected)})`);
  assert.equal(pred.stats.corrections, 1);
  assert.equal(pred.stats.replays, 1);
  assert.ok(pred.stats.fields.x >= 1 && /x .* -> /.test(pred.stats.last), 'the difference is recorded as `field predicted -> server`');
  assert.ok(Math.abs(pred.correction.dx - (before.x - expected.x)) < 1e-12, 'the positional difference is handed to the render error');
  // The corrected timeline is the new baseline: the next matching ack is in sync again without a replay.
  const again = clonePlayerState(self);
  resetSimOut(out);
  stepPlayer(again, pred.cmds[(ack + 1) % CMD_RING], world, DT, out);
  assert.equal(pred.reconcile(again, ack + 1, world), RECONCILE.IN_SYNC);
  assert.equal(pred.stats.replays, 1);
});

test('reconcile: a stab remembered during a slash cooldown replays from the server\'s state to the same tick', () => {
  const pred = createPrediction();
  const start = spawned();
  pred.adopt(start);
  const server = clonePlayerState(start);
  const out = createSimOut();
  const truth = [];
  const starts = [];
  // The knife comes up, a slash on cmd 91, the stab pressed 0.3 s (18 cmds) later, after its strike, FIRE let go.
  const buttonsAt = (i) => (i === 90 ? BUTTON.FIRE : i === 108 ? BUTTON.ADS : i % 50 < 20 ? BUTTON.FORWARD : 0);
  const N = 220;
  for (let i = 0; i < N; i++) {
    const cmd = pred.step(world, -Math.PI / 2 + i * 0.002, 0.05, 1000 + i, buttonsAt(i), KNIFE_SLOT, true);
    resetSimOut(out);
    stepPlayer(server, cmd, world, DT, out);
    if (out.meleeStart) starts.push([cmd.seq, server.meleeKind]);
    truth.push(clonePlayerState(server));
  }
  const gap = Math.round(meleeParams(MELEE_KIND.SLASH).cooldown / DT);
  assert.deepEqual(starts, [[91, MELEE_KIND.SLASH], [91 + gap, MELEE_KIND.STAB]], 'the server runs the remembered stab on the cooldown-end tick');
  assert.ok(playerStatesEqual(pred.cur, server), 'and the prediction ran it on the same tick');
  // A snapshot acknowledging a cmd while the stab waits, through the wire, disagreeing about x: the
  // replay must start the stab on the same tick as the straight run from that state.
  const ack = 110;
  const sent = clonePlayerState(truth[ack - 1]);
  assert.equal(sent.meleeBuffer, MELEE_KIND.STAB + 1, 'acked inside the buffer window');
  sent.x += 0.3;
  const self = unpackPlayerState(JSON.parse(JSON.stringify(packPlayerState(sent))));
  const expected = clonePlayerState(self);
  for (let seq = ack + 1; seq <= N; seq++) stepPlayer(expected, pred.cmds[seq % CMD_RING], world, DT, resetSimOut(out));
  assert.equal(pred.reconcile(self, ack, world), RECONCILE.CORRECTED);
  assert.ok(playerStatesEqual(pred.cur, expected), `replay equals straight run (differs in ${diffStateFields(pred.cur, expected)})`);
  for (const k of ['meleeKind', 'meleeTimer', 'meleeBuffer']) assert.equal(pred.cur[k], server[k], `${k}: the stab replayed to the same tick as the server ran it`);
});

test('reconcile: a sprint into the winded edge replays the pool exactly', () => {
  const pred = createPrediction();
  const start = spawned();
  pred.adopt(start);
  const server = clonePlayerState(start);
  const out = createSimOut();
  const truth = [];
  const run = BUTTON.FORWARD | BUTTON.SPRINT;
  // Sprint in a wide circle until the pool runs dry (cmd F), then 10 cmds more. Every other tick a
  // snapshot acknowledges a cmd from 3 to 14 ticks ago, and the prediction agrees with each.
  let F = 0;
  for (let i = 0; !F || truth.length < F + 10; i++) {
    assert.ok(i < 1200, 'the pool runs dry');
    const cmd = pred.step(world, -Math.PI / 2 + i * 0.012, 0, 1000 + i, run, 0, true);
    stepPlayer(server, cmd, world, DT, resetSimOut(out));
    truth.push(clonePlayerState(server));
    assert.ok(playerStatesEqual(pred.cur, server), `prediction equals the authority at cmd ${cmd.seq}`);
    if (i % 2 === 1) {
      const ack = Math.max(1, cmd.seq - 3 - (i % 12));
      assert.equal(pred.reconcile(clonePlayerState(truth[ack - 1]), ack, world), RECONCILE.IN_SYNC);
    }
    if (!F && server.winded) F = cmd.seq;
  }
  const N = F + 10;
  assert.equal(truth.length, N);
  assert.ok(F > 400, `a sprint from a full pool lasts about 8 s (winded at cmd ${F})`);
  assert.equal(pred.stats.corrections, 0);
  // The server disagrees about the pool at N - 20: a little less in it, so it empties about 5 cmds
  // earlier and the replay itself crosses the winded edge.
  const ack = N - 20;
  const self = clonePlayerState(truth[ack - 1]);
  assert.ok(!self.winded && self.stamina > 0.01);
  self.stamina -= 0.01;
  const expected = clonePlayerState(self);
  let windedAt = 0;
  for (let seq = ack + 1; seq <= N; seq++) {
    stepPlayer(expected, pred.cmds[seq % CMD_RING], world, DT, resetSimOut(out));
    if (!windedAt && expected.winded) windedAt = seq;
  }
  assert.ok(windedAt > ack && windedAt < F, `the replay runs dry at cmd ${windedAt}, before ${F}`);
  assert.equal(pred.reconcile(self, ack, world), RECONCILE.CORRECTED);
  assert.deepEqual(diffStateFields(pred.cur, expected), [], 'replay equals the straight run from the server state');
  // Both timelines are winded at an empty pool by N, a few ticks apart into the STAMINA_DELAY pause:
  // the correction is recorded against the pool's delay.
  assert.ok(pred.cur.winded && pred.cur.stamina === 0 && pred.stats.fields.staminaDelay >= 1, `the correction is recorded against the pool: ${pred.stats.last}`);
});

test('reconcile (m4): a tactical sprint that gives way to a plain sprint replays the edge on the server\'s cmd', () => {
  const pred = createPrediction();
  const start = spawned();
  pred.adopt(start);
  const server = clonePlayerState(start);
  const out = createSimOut();
  const truth = [];
  const TAC = BUTTON.TAC_SPRINT;
  // Walk 10 cmds (a full pool stays full), then SPRINT + TAC from cmd 11: a tactical sprint from full,
  // in a wide circle, then held on through the edge into the plain sprint.
  const K = 10;
  const N = K + 190;
  let tacFrom = 0;
  let tacTo = 0;
  for (let i = 0; i < N; i++) {
    const buttons = i < K ? BUTTON.FORWARD : BUTTON.FORWARD | BUTTON.SPRINT | TAC;
    const cmd = pred.step(world, -Math.PI / 2 + i * 0.012, 0, 1000 + i, buttons, 0, true);
    const was = server.tacSprinting;
    stepPlayer(server, cmd, world, DT, resetSimOut(out));
    if (!was && server.tacSprinting) tacFrom = cmd.seq;
    if (was && !server.tacSprinting) tacTo = cmd.seq;
    truth.push(clonePlayerState(server));
    assert.ok(playerStatesEqual(pred.cur, server), `prediction equals the authority at cmd ${cmd.seq}`);
  }
  assert.equal(tacFrom, K + 1, 'the tactical sprint starts on the first SPRINT + TAC cmd, from a full pool');
  // The edge: tacSprinting is down after the 140th tactical cmd, at STAMINA_TAC_END, and the sprint goes on.
  assert.equal(tacTo - tacFrom + 1, 140, `it ran ${tacTo - tacFrom + 1} cmds`);
  assert.ok(Math.abs(truth[tacTo - 1].stamina - MOVE.STAMINA_TAC_END) < 1e-9 && truth[tacTo - 1].sprinting, 'at the line, still sprinting');
  assert.ok(truth[tacTo].sprinting && !truth[tacTo].tacSprinting && !truth[tacTo].winded, 'then a plain sprint');
  // A snapshot acknowledging a cmd 10 before the edge, through the wire, disagreeing about x: the
  // replay crosses the edge on the server's cmd and equals the straight run from that state.
  const ack = tacTo - 10;
  const sent = clonePlayerState(truth[ack - 1]);
  assert.ok(sent.tacSprinting, 'acked inside the tactical sprint');
  sent.x += 0.3;
  const self = unpackPlayerState(JSON.parse(JSON.stringify(packPlayerState(sent))));
  const expected = clonePlayerState(self);
  let edge = 0;
  for (let seq = ack + 1; seq <= N; seq++) {
    const was = expected.tacSprinting;
    stepPlayer(expected, pred.cmds[seq % CMD_RING], world, DT, resetSimOut(out));
    if (was && !expected.tacSprinting) edge = seq;
  }
  assert.equal(edge, tacTo, 'the straight run from the server state crosses the edge on the same cmd');
  assert.equal(pred.reconcile(self, ack, world), RECONCILE.CORRECTED);
  assert.deepEqual(diffStateFields(pred.cur, expected), [], 'replay equals the straight run from the server state');
  assert.ok(pred.cur.sprinting && !pred.cur.tacSprinting, 'the replay ends in the plain sprint');
});

test('reconcile: an auto-reload with the trigger held replays to the tick the server ran it', () => {
  const pred = createPrediction();
  const start = createPlayerState(1);
  start.team = TEAM.ALPHA;
  const sp = mapDef.spawns.alpha[0];
  // The Judge: a semi-auto with a 20-tick fire interval capped at AUTO_RELOAD_WAIT, so the window
  // between the last shot and the reload it starts by itself (the trigger held) is 11 ticks wide.
  resetForSpawn(start, sp.x, sp.y, sp.z, sp.yaw, { primary: 'judge', secondary: 'p9', tactical: 'flash' });
  start.ammo[0] = 1;
  pred.adopt(start);
  const server = clonePlayerState(start);
  const out = createSimOut();
  const truth = [];
  let shotAt = 0;
  let reloadAt = 0;
  const N = 140; // the ack below stays within CMD_RING (300) of the last cmd
  for (let i = 0; i < N; i++) {
    const cmd = pred.step(world, sp.yaw, 0, 1000 + i, i >= 20 ? BUTTON.FIRE : 0, 0, true);
    stepPlayer(server, cmd, world, DT, resetSimOut(out));
    if (out.fired) shotAt = cmd.seq;
    if (out.reloadStart) reloadAt = cmd.seq;
    truth.push(clonePlayerState(server));
    assert.ok(playerStatesEqual(pred.cur, server), `prediction equals the authority at cmd ${cmd.seq}`);
  }
  assert.equal(shotAt, 21, 'the last round on the press');
  assert.equal(reloadAt, shotAt + 11, 'the server starts the reload AUTO_RELOAD_WAIT after a round from rest, the trigger held');
  // A snapshot acknowledging a cmd inside that window, through the wire, disagreeing about x: the
  // replay starts the reload on the same tick as the server did.
  const ack = shotAt + 8;
  const sent = clonePlayerState(truth[ack - 1]);
  assert.ok(sent.ammo[0] === 0 && sent.fireCooldown > 0, 'acked inside the fire interval');
  sent.x += 0.3;
  const self = unpackPlayerState(JSON.parse(JSON.stringify(packPlayerState(sent))));
  const expected = clonePlayerState(self);
  for (let seq = ack + 1; seq <= N; seq++) stepPlayer(expected, pred.cmds[seq % CMD_RING], world, DT, resetSimOut(out));
  assert.equal(pred.reconcile(self, ack, world), RECONCILE.CORRECTED);
  assert.deepEqual(diffStateFields(pred.cur, expected), [], 'replay equals the straight run from the server state');
  for (const k of ['reloadPhase', 'reloadTimer', 'reloadInserted', 'fireCooldown']) assert.equal(pred.cur[k], server[k], `${k}: the reload replayed to the same tick as the server ran it`);
  assert.deepEqual([pred.cur.ammo[0], pred.cur.reserve[0]], [server.ammo[0], server.reserve[0]]);
});

test('reconcile: a lean replays exactly', () => {
  const pred = createPrediction();
  const start = spawned();
  pred.adopt(start);
  const server = clonePlayerState(start);
  const out = createSimOut();
  const truth = [];
  // One hold must cover a full side switch at the current lean rates: out to the centre at
  // LEAN_OUT_TIME, then in to full on the other side at LEAN_IN_TIME (a switch never crosses 0
  // within a tick), plus a few ticks actually held at the extreme. At 0.24 s / 0.20 s that is
  // 15 + 12 ticks to the far extreme, so the old fixed 15-tick hold never leaned both ways.
  const leanInTicks = Math.ceil(MOVE.LEAN_IN_TIME / DT);
  const leanOutTicks = Math.ceil(MOVE.LEAN_OUT_TIME / DT);
  const hold = leanOutTicks + leanInTicks + 3;
  // The last (left) hold stops half-way in, five ticks from the end: the ack below sits mid-grow,
  // where a small lean disagreement survives the replay instead of snapping away at full lean.
  const N = hold * 3 + leanOutTicks + Math.ceil(leanInTicks / 2) + 5;
  for (let i = 0; i < N; i++) {
    const side = Math.floor(i / hold) % 2 === 0 ? BUTTON.LEAN_RIGHT : BUTTON.LEAN_LEFT;
    const cmd = pred.step(world, -Math.PI / 2 + i * 0.012, 0, 1000 + i, BUTTON.FORWARD | side, 0, true);
    stepPlayer(server, cmd, world, DT, resetSimOut(out));
    truth.push(clonePlayerState(server));
    assert.ok(playerStatesEqual(pred.cur, server), `prediction equals the authority at cmd ${cmd.seq}`);
    if (i % 2 === 1) {
      const ack = Math.max(1, cmd.seq - 3 - (i % 12));
      assert.equal(pred.reconcile(clonePlayerState(truth[ack - 1]), ack, world), RECONCILE.IN_SYNC);
    }
  }
  assert.ok(truth.some((s) => s.lean > 0.5) && truth.some((s) => s.lean < -0.5), 'it leaned both ways');
  assert.equal(pred.stats.corrections, 0);
  // The server disagrees about the lean at N - 5, mid-way into the left lean (a disagreement before the
  // centre would be absorbed by the stop at exactly 0): the replay from its state is the straight run.
  const ack = N - 5;
  assert.ok(truth[ack - 1].lean < -0.1, `leaning left at the ack: ${truth[ack - 1].lean}`);
  const self = clonePlayerState(truth[ack - 1]);
  self.lean -= 0.05;
  const expected = clonePlayerState(self);
  for (let seq = ack + 1; seq <= N; seq++) stepPlayer(expected, pred.cmds[seq % CMD_RING], world, DT, resetSimOut(out));
  assert.equal(pred.reconcile(self, ack, world), RECONCILE.CORRECTED);
  assert.deepEqual(diffStateFields(pred.cur, expected), [], 'replay equals the straight run from the server state');
  assert.ok(pred.stats.fields.lean >= 1, `the correction is recorded against the lean: ${pred.stats.last}`);
});

test('reconcile: adoption, stale cmds of an earlier entity, deaths and respawns', () => {
  const pred = createPrediction();
  assert.equal(pred.hasEntity(), false);
  assert.equal(pred.reconcile(spawned(), 0, world), RECONCILE.ADOPTED, 'the first self is simply taken');
  for (let i = 0; i < 200; i++) pred.step(world, 0, 0, 0, BUTTON.FORWARD, 0, true);
  // A new match on the same connection: seq keeps counting, the server's fresh entity acks 0.
  pred.drop();
  const fresh = spawned();
  assert.equal(pred.reconcile(fresh, 0, world), RECONCILE.ADOPTED);
  for (let i = 0; i < 4; i++) pred.step(world, 0, 0, 0, 0, 0, true);
  const expected = clonePlayerState(pred.cur);
  // The server has applied nothing yet: only the 4 cmds of THIS entity may be replayed, not the 200 before it.
  assert.equal(pred.reconcile(clonePlayerState(fresh), 0, world), RECONCILE.IN_SYNC);
  assert.ok(playerStatesEqual(pred.cur, expected), 'no stale cmd moved the fresh body');
  assert.equal(pred.stats.corrections, 0);

  // Death: the server says dead at an acked cmd.
  const dead = clonePlayerState(pred.cur);
  killPlayerState(dead);
  dead.lastSeq = pred.getSeq();
  assert.equal(pred.reconcile(dead, pred.getSeq(), world), RECONCILE.CORRECTED);
  assert.deepEqual([pred.correction.died, pred.correction.respawned, pred.cur.alive], [true, false, false]);
  // Respawn somewhere else while the client still sends dead cmds.
  for (let i = 0; i < 6; i++) pred.step(world, 0.5, 0, 0, BUTTON.FORWARD, 1, true);
  const alive = clonePlayerState(dead);
  const sp = mapDef.spawns.alpha[5];
  resetForSpawn(alive, sp.x, sp.y, sp.z, sp.yaw, DEFAULT_LOADOUT);
  assert.equal(pred.reconcile(alive, alive.lastSeq, world), RECONCILE.CORRECTED);
  assert.deepEqual([pred.correction.died, pred.correction.respawned, pred.cur.alive], [false, true, true]);
  assert.ok(Math.hypot(pred.cur.x - sp.x, pred.cur.z - sp.z) < 1e-9, 'the neutral cmds sent while dead did not walk the new body');
  assert.equal(pred.cur.slot, 0, 'nor start a weapon switch');
  assert.equal(pred.cur.nextSlot, -1);

  // Outside a running prediction (post-match) the server state is taken over quietly.
  const corrections = pred.stats.corrections;
  const moved = clonePlayerState(pred.cur);
  moved.x += 1;
  assert.equal(pred.reconcile(moved, moved.lastSeq, world, false), RECONCILE.CORRECTED);
  assert.equal(pred.stats.corrections, corrections, 'not counted as a misprediction');
  assert.equal(pred.cur.x, moved.x);
});

// ------------------------------------------------------- the whole loop ---
/** A client (real createGame) joined to a mini server through a link, spawned and live. */
function connect(opts = {}) {
  const c = connectClient({ createGame, world, mapDef, ...opts });
  assert.equal(c.game.getLocalView().alive, true, 'spawned');
  assert.equal(c.link.sent.some((m) => m.t === 'loaded'), true, '`loaded` was sent once the world was built');
  // The join itself may be corrected: above ~100 ms the server coasts the fresh body (spawn
  // protection ticking) before the first cmds reach it. That is settled by now; tests measure from here.
  assert.ok(c.joined.corrections <= 8, `join corrections: ${c.joined.corrections}`);
  for (const name of Object.keys(c.joined.fields)) assert.ok(name === 'spawnProt', `the join only disagrees about spawn protection, not ${name}`);
  return c;
}

for (const [label, opts, frameMs] of [
  ['LAN, 60 Hz', { up: 1, down: 1 }, 1000 / 60],
  ['80 ms round trip, 144 Hz', { up: 40, down: 40 }, 1000 / 144],
  ['200 ms round trip with jitter, 30 fps', { up: 100, down: 100, jitter: (() => { const r = mulberry32(5); return () => r() * 30; })() }, 1000 / 30],
  ['200 ms round trip, uneven frames', { up: 100, down: 100 }, 0],
]) {
  test(`loop: ${label}: the prediction is never corrected and every cmd is simulated once`, () => {
    const c = connect(opts);
    const rng = mulberry32(99);
    const base = c.stats();
    let i = 0;
    let maxJump = 0;
    let last = null;
    for (let t = 0; t < 12000; ) {
      const ms = frameMs || 4 + rng() * 22;
      t += ms;
      const s = script(i++);
      c.h.input.buttons = s.buttons;
      c.h.input.slot = s.slot;
      c.h.input.dx = Math.sin(i * 0.05) * 6;
      c.h.input.dy = Math.cos(i * 0.031) * 2;
      c.frame(ms);
      const v = c.game.getLocalView();
      if (last) maxJump = Math.max(maxJump, Math.hypot(v.x - last.x, v.z - last.z) - 12 * (ms / 1000));
      last = { x: v.x, z: v.z };
    }
    const st = c.stats();
    assert.equal(c.h.errors.length, 0);
    assert.equal(st.corrections - base.corrections, 0, `corrections: ${st.last}`);
    assert.equal(c.server.idleSteps, c.idleAtJoin, 'the server never had to coast the body');
    assert.equal(st.errorSnaps, 0);
    assert.ok(st.reconciles - base.reconciles > 300, 'snapshots kept reconciling');
    assert.ok(st.cmds > 600 && st.shots > 10, `the script played (${st.cmds} cmds, ${st.shots} shots)`);
    assert.ok(maxJump < 0.02, `the rendered position never steps (excess ${maxJump} m)`);
    assert.equal(st.starves, 0, 'remote interpolation always had data');
    const me = c.server.players.get(1);
    assert.ok(c.game.getLocalState().lastSeq - me.state.lastSeq < (opts.up + opts.down) / TICK_MS + 12, 'the server is only the round trip behind');
    assert.ok(st.interpDelay >= 100 && st.interpDelay <= 100 + opts.down + 70, `interpDelay ${st.interpDelay}`);
  });
}

test('loop: a 250 ms stall of the link (a Wi-Fi hiccup) is waited out: no snap back, and the server is back in step within half a second', () => {
  // Both directions hold everything sent inside the stall until it ends (TCP keeps the order).
  const stall = { from: Infinity, to: -Infinity };
  let link = null;
  const jitter = () => {
    const t = link ? link.now() : 0;
    return t >= stall.from && t < stall.to ? stall.to - t : 0;
  };
  const c = connect({ up: 30, down: 30, jitter });
  link = c.link;
  c.run(120, BUTTON.FORWARD | BUTTON.SPRINT);
  const me = c.server.players.get(1);
  const behind = () => c.game.getLocalState().lastSeq - me.state.lastSeq;
  const before = behind();
  const corrections = c.stats().corrections;
  const idle = c.server.idleSteps;
  const maxError = c.stats().maxError;
  stall.from = c.link.now();
  stall.to = stall.from + 250;
  c.run(15, BUTTON.FORWARD | BUTTON.SPRINT);
  c.run(30, BUTTON.FORWARD | BUTTON.SPRINT);
  assert.equal(c.server.idleSteps, idle, 'the body was not coasted through the stall');
  assert.equal(c.stats().corrections, corrections, `no correction (${c.stats().last})`);
  assert.equal(c.stats().maxError, maxError, 'nothing to smooth either');
  assert.ok(behind() <= before + 2, `the server is back in step: ${before} cmds behind before the stall, ${behind()} after`);
});

test('loop: a 1.9 s link stall during a Hammer reload drops no cmd and reconciles tick for tick', () => {
  // The public link stalls 1.3-2.6 s now and then (server-stall-burst.test.js): at 60 Hz that is
  // 78-156 cmds held and released at once (the test holds both directions, as TCP would). A 30-cmd
  // queue dropped the oldest of them unsimulated, so the reload the client had predicted ran short
  // (the shell insertion and the press edge it carried were gone) and the ack jumped past them,
  // leaving reconcile nothing to replay.
  // 1.9 s is inside the documented range and keeps the ack inside the client's CMD_RING (300).
  const stall = { from: Infinity, to: -Infinity };
  let link = null;
  const jitter = () => {
    const t = link ? link.now() : 0;
    return t >= stall.from && t < stall.to ? stall.to - t : 0;
  };
  const c = connect({ up: 25, down: 25, jitter, loadout: { primary: 'hammer', secondary: 'p9', tactical: 'flash' } });
  link = c.link;
  const me = c.server.players.get(1);
  const local = () => c.game.getLocalState();
  const press = () => {
    c.h.input.buttons = BUTTON.FIRE;
    c.frame();
    c.h.input.buttons = 0;
  };
  // Empty the tube: the Hammer is a pump, so each shell needs a press and its interval. The sixth
  // release leaves it empty, and the next cmd starts the reload by itself.
  for (let i = 0; i < 5; i++) {
    press();
    for (let k = 0; k < 80 && local().fireCooldown > 0; k++) c.frame();
  }
  press();
  for (let i = 0; i < 20 && (local().reloadPhase === RELOAD.NONE || me.state.reloadPhase === RELOAD.NONE); i++) c.frame();
  assert.equal(local().ammo[0], 0, 'the tube is empty');
  assert.notEqual(local().reloadPhase, RELOAD.NONE, 'the client is reloading when the link stalls');
  assert.notEqual(me.state.reloadPhase, RELOAD.NONE, 'and so is the server');
  stall.from = link.now();
  stall.to = stall.from + 1900;
  c.run(114); // the stall: the client keeps predicting, nothing reaches the server
  c.run(30); // the link is back: the held cmds arrive in one burst
  assert.equal(me.queue.dropped, 0, `the server dropped ${me.queue.dropped} predicted cmds of the stall`);
  // Catch up, then let the reload finish on both sides.
  for (let i = 0; i < 400 && (me.queue.cmds.length > 1 || local().reloadPhase !== RELOAD.NONE || me.state.reloadPhase !== RELOAD.NONE); i++) c.frame();
  assert.equal(local().reloadPhase, RELOAD.NONE);
  assert.equal(me.state.reloadPhase, RELOAD.NONE);
  // The reload ran through the same cmds on both: every shell went back in.
  assert.deepEqual([local().ammo[0], local().reserve[0]], [me.state.ammo[0], me.state.reserve[0]]);
  assert.deepEqual([local().ammo[0], local().reserve[0]], [6, 24], 'the reload put every shell back');
  // No weapon timer was ever corrected: the server simulated every predicted cmd of the stall.
  const f = c.stats().fields;
  for (const name of ['reloadPhase', 'reloadTimer', 'reloadInserted', 'reloadEmpty', 'ammo', 'reserve', 'switchTimer', 'equipTimer', 'cookTimer', 'meleeTimer']) {
    assert.ok(!f[name], `the stall corrected ${name} (${c.stats().last})`);
  }
});

test('loop: a 2.6 s link stall during a Hammer reload drops no cmd and reconciles tick for tick', () => {
  // The public link's worst documented stall is 2.6 s = 156 cmds at 60 Hz. The server queue
  // (CMD_QUEUE_MAX 240) holds all of them, so a ring that outlasts the queue replays every
  // cmd on return. A ring shorter than the queue skips ack+1..seq-CMD_RING, so the reload
  // timer that started in the gap runs short on the client when the replay lands.
  const stall = { from: Infinity, to: -Infinity };
  let link = null;
  const jitter = () => {
    const t = link ? link.now() : 0;
    return t >= stall.from && t < stall.to ? stall.to - t : 0;
  };
  const c = connect({ up: 25, down: 25, jitter, loadout: { primary: 'hammer', secondary: 'p9', tactical: 'flash' } });
  link = c.link;
  const me = c.server.players.get(1);
  const local = () => c.game.getLocalState();
  const press = () => {
    c.h.input.buttons = BUTTON.FIRE;
    c.frame();
    c.h.input.buttons = 0;
  };
  // Empty the tube (see the 1.9 s test): the next cmd after the sixth release starts the reload.
  for (let i = 0; i < 5; i++) {
    press();
    for (let k = 0; k < 80 && local().fireCooldown > 0; k++) c.frame();
  }
  press();
  for (let i = 0; i < 20 && (local().reloadPhase === RELOAD.NONE || me.state.reloadPhase === RELOAD.NONE); i++) c.frame();
  assert.equal(local().ammo[0], 0, 'the tube is empty');
  assert.notEqual(local().reloadPhase, RELOAD.NONE, 'the client is reloading when the link stalls');
  assert.notEqual(me.state.reloadPhase, RELOAD.NONE, 'and so is the server');
  stall.from = link.now();
  stall.to = stall.from + 2600;
  c.run(156); // the stall: the client keeps predicting, nothing reaches the server
  c.run(30); // the link is back: the held cmds arrive in one burst
  assert.equal(me.queue.dropped, 0, `the server dropped ${me.queue.dropped} predicted cmds of the stall`);
  for (let i = 0; i < 500 && (me.queue.cmds.length > 1 || local().reloadPhase !== RELOAD.NONE || me.state.reloadPhase !== RELOAD.NONE); i++) c.frame();
  assert.equal(local().reloadPhase, RELOAD.NONE);
  assert.equal(me.state.reloadPhase, RELOAD.NONE);
  assert.equal(local().reloadTimer, me.state.reloadTimer, 'the reload timers agree');
  assert.equal(c.stats().corrections, 0, `no correction through the stall (${c.stats().last})`);
  assert.deepEqual([local().ammo[0], local().reserve[0]], [me.state.ammo[0], me.state.reserve[0]]);
  assert.deepEqual([local().ammo[0], local().reserve[0]], [6, 24], 'the reload put every shell back');
  const f = c.stats().fields;
  for (const name of ['reloadPhase', 'reloadTimer', 'reloadInserted', 'reloadEmpty', 'ammo', 'reserve', 'switchTimer', 'equipTimer', 'cookTimer', 'meleeTimer']) {
    assert.ok(!f[name], `the stall corrected ${name} (${c.stats().last})`);
  }
});

/**
 * A client joined with the Hammer emptied and its auto-reload running, through a link whose
 * stall holds both directions (see the 1.9 s test). Returns the stall window to set.
 */
function hammerReloadStall() {
  const stall = { from: Infinity, to: -Infinity };
  let link = null;
  const jitter = () => {
    const t = link ? link.now() : 0;
    return t >= stall.from && t < stall.to ? stall.to - t : 0;
  };
  const c = connect({ up: 25, down: 25, jitter, loadout: { primary: 'hammer', secondary: 'p9', tactical: 'flash' } });
  link = c.link;
  const me = c.server.players.get(1);
  const local = () => c.game.getLocalState();
  const press = () => {
    c.h.input.buttons = BUTTON.FIRE;
    c.frame();
    c.h.input.buttons = 0;
  };
  for (let i = 0; i < 5; i++) {
    press();
    for (let k = 0; k < 80 && local().fireCooldown > 0; k++) c.frame();
  }
  press();
  for (let i = 0; i < 20 && (local().reloadPhase === RELOAD.NONE || me.state.reloadPhase === RELOAD.NONE); i++) c.frame();
  assert.equal(local().ammo[0], 0, 'the tube is empty');
  assert.notEqual(local().reloadPhase, RELOAD.NONE, 'the client is reloading when the link stalls');
  assert.notEqual(me.state.reloadPhase, RELOAD.NONE, 'and so is the server');
  return { c, me, local, stall, now: () => link.now() };
}

/**
 * Hold the link for `ms` while holding `buttons` (`buttons(i)` of the client frame, or a
 * constant) for `frames` frames, then run frames until the server queue has drained and both
 * sides finished the reload. Returns the ack lag of the first snapshot to arrive after the
 * stall (its ack is the last the server had applied before the stall, `heldAck`, because it
 * had nothing new to apply and the held frames were still on the wire) and every
 * `field predicted -> server` correction line.
 */
function stallAndCatchUp({ c, me, local, stall, now }, ms, frames, buttons = 0) {
  const button = typeof buttons === 'function' ? buttons : () => buttons;
  const frame = (i) => {
    c.h.input.buttons = button(i);
    c.frame();
  };
  stall.from = now();
  stall.to = stall.from + ms;
  for (let i = 0; i < 5; i++) frame(i); // the cmds in flight at the stall land; then the server starves
  const heldAck = me.state.lastSeq;
  for (let i = 5; i < frames; i++) frame(i);
  const reconciles = c.stats().reconciles;
  let lag = -1;
  const corrections = [];
  let counted = c.stats().corrections;
  for (let i = 0; i < 900; i++) {
    frame(frames + i);
    const st = c.stats();
    if (lag < 0 && st.reconciles > reconciles) lag = local().lastSeq - heldAck;
    if (st.corrections !== counted) {
      counted = st.corrections;
      corrections.push(st.last);
    }
    if (me.queue.cmds.length <= 1 && local().reloadPhase === RELOAD.NONE && me.state.reloadPhase === RELOAD.NONE) break;
  }
  return { lag, corrections };
}

/** The ack lag (`seq - ack`) of a `field predicted -> server` correction line (stats.last). */
function correctionLag(line) {
  const m = /^ack (\d+) seq (\d+)/.exec(line);
  return m ? +m[2] - +m[1] : -1;
}

test('loop: a 4.5 s link stall (270 cmds) overflows the 240-cmd server queue while inside the 300-cmd replay ring: the Hammer reload is corrected by the 30 lost ticks', () => {
  // The two bounds per 60 Hz step: the server queue holds CMD_QUEUE_MAX 240 (4.0 s) and
  // pushCmds drops the oldest beyond it unsimulated; the client ring holds CMD_RING 300 (5.0 s)
  // and reconcile replays from first = max(ack+1, baseSeq+1, seq-CMD_RING+1), skipping the
  // cmds older than the newest CMD_RING once seq - ack > CMD_RING. 4.5 s = 270 cmds is past the
  // queue and inside the ring: 30 cmds are dropped, so the server's reload runs 30 ticks short.
  // The first replay (lag 273 < 300) replays all 273 cmds and is in sync; the snapshot
  // acknowledging the server's shorter run (lag ~241, inside the ring) then corrects
  // reloadPhase/reloadTimer, and both sides finish at 6 shells. This pins the queue, not the
  // ring, as the tighter bound: CMD_QUEUE_MAX 240 < CMD_RING 300.
  const h = hammerReloadStall();
  const { lag, corrections } = stallAndCatchUp(h, 4500, 270);
  const { c, me, local } = h;
  assert.equal(me.queue.dropped, 30, `the 270-cmd burst overflowed the ${CMD_QUEUE_MAX}-cmd queue by 30`);
  assert.equal(lag, 273, 'the first snapshot after the stall is 273 cmds behind: inside the 300-cmd replay ring');
  assert.ok(lag < CMD_RING, `the ring is not the limit at 4.5 s (ack ${lag} < ${CMD_RING})`);
  assert.ok(corrections.length > 0, 'the 30 dropped cmds are not replayed: the client is corrected');
  assert.ok(correctionLag(corrections[0]) < CMD_RING, `the correction is inside the ring (ack ${correctionLag(corrections[0])} behind)`);
  const f = c.stats().fields;
  assert.deepEqual(
    ['reloadPhase', 'reloadTimer', 'reloadInserted', 'reloadEmpty', 'ammo', 'reserve'].filter((name) => f[name]),
    ['reloadPhase', 'reloadTimer'],
    `the lost ticks are named as the reload: ${corrections[0]}`,
  );
  assert.equal(local().reloadPhase, RELOAD.NONE);
  assert.equal(me.state.reloadPhase, RELOAD.NONE);
  assert.deepEqual([local().ammo[0], local().reserve[0]], [me.state.ammo[0], me.state.reserve[0]]);
  assert.deepEqual([local().ammo[0], local().reserve[0]], [6, 24], 'the reload put every shell back');
});

test('loop: a 5.6 s link stall (336 cmds) crosses the replay ring too: ack+1..seq-300 is skipped and its walk is corrected', () => {
  // 5.6 s = 336 cmds: the queue drops 96, and the first snapshot after the stall acknowledges a
  // cmd 339 behind (>= CMD_RING 300). Reconcile then replays only the newest 299 cmds (first =
  // max(ack+1, baseSeq+1, seq-CMD_RING+1) = seq - 299), so ack+1..seq-300 are skipped for good:
  // the walk of those 38 cmds is not replayed and the client is snapped back 2.855 m on the
  // first reconcile. The Hammer's reload tail lies inside the replayed 299 cmds, so the later
  // correction only adds the dropped reload ticks (and returns the body to the server's spawn).
  // This is the residual bound, pinned rather than forced: a stall past the ring loses the cmds
  // before seq-CMD_RING+1, and with CMD_QUEUE_MAX 240 < CMD_RING 300 the queue has already
  // dropped cmds before the ring can skip any.
  const h = hammerReloadStall();
  // Walk for the first second of the stall (the skipped window), then stand still, so the walk
  // the replay never sees is a clean displacement and the map edge is never reached.
  const { lag, corrections } = stallAndCatchUp(h, 5600, 336, (i) => (i < 60 ? BUTTON.FORWARD : 0));
  const { c, me, local } = h;
  const sp = mapDef.spawns.alpha[0];
  assert.equal(me.queue.dropped, 96, `the 336-cmd burst overflowed the ${CMD_QUEUE_MAX}-cmd queue by 96`);
  assert.equal(lag, 339, 'the first snapshot after the stall is 339 cmds behind: past the 300-cmd ring');
  assert.ok(lag >= CMD_RING, `ack+1..seq-${CMD_RING} cannot be replayed`);
  assert.ok(corrections.length >= 2, `the skipped cmds and the dropped ones are both corrected: ${corrections.join(' | ')}`);
  assert.ok(correctionLag(corrections[0]) >= CMD_RING, `the first correction lands past the ring (ack ${correctionLag(corrections[0])} behind): ${corrections[0]}`);
  assert.match(corrections[0], /x .* -> .*, z /, 'the skipped walk is what the first replay corrects');
  assert.ok(c.stats().corrSizes[4] >= 1, `the skipped walk is over 2 m, so it snaps: ${corrections[0]}`);
  assert.ok(corrections.some((line) => /reloadPhase .* -> /.test(line) && /reloadTimer .* -> /.test(line)), `the dropped reload ticks are named: ${corrections.join(' | ')}`);
  assert.equal(local().reloadPhase, RELOAD.NONE);
  assert.equal(me.state.reloadPhase, RELOAD.NONE);
  assert.deepEqual([local().ammo[0], local().reserve[0]], [me.state.ammo[0], me.state.reserve[0]]);
  assert.deepEqual([local().ammo[0], local().reserve[0]], [6, 24], 'the reload still put every shell back');
  // The whole walk was inside the 96 dropped cmds, so the server never saw it and the client
  // ends on the server's spawn.
  assert.ok(Math.hypot(local().x - sp.x, local().z - sp.z) < 1e-9, `the dropped walk is lost (${local().x}, ${local().z})`);
});

test('loop: death and respawn are the only corrections; the view cuts to the spawn', () => {
  const c = connect({ up: 40, down: 40 });
  const run = (frames, buttons = BUTTON.FORWARD) => {
    for (let i = 0; i < frames; i++) {
      c.h.input.buttons = buttons;
      c.frame();
    }
  };
  run(120);
  const base = c.stats().corrections;
  assert.equal(base, c.joined.corrections, 'walking is never corrected');
  // The death and the respawn each reset the slots (primary in the hands, the sidearm behind Q).
  let resets = 0;
  const resetSlots = c.h.ctx.input.resetSlots;
  c.h.ctx.input.resetSlots = () => {
    resets++;
    resetSlots();
  };
  c.server.kill(1, 2);
  run(30);
  assert.equal(resets, 1, 'the death resets the slots');
  assert.equal(c.game.getLocalView().alive, false);
  assert.equal(c.game.getCameraMode(), 'death');
  assert.equal(c.stats().corrections, base + 1, 'the death is a correction (the client had walked on)');
  assert.ok(c.stats().fields.alive === 1);
  assert.equal(c.h.count(EV.LOCAL_DIED), 1);
  assert.equal(c.game.getDeathInfo().killerName, 'Rook');
  // While dead: every cmd that goes out is neutral.
  const sentBefore = c.link.sent.length;
  run(60, BUTTON.FORWARD | BUTTON.FIRE);
  const deadCmds = c.link.sent.slice(sentBefore).filter((m) => m.t === 'input').flatMap((m) => m.cmds);
  assert.ok(deadCmds.length > 50);
  assert.ok(deadCmds.every((cmd) => cmd.buttons === 0 && cmd.slot === 0), 'dead cmds carry buttons 0 / slot 0');
  // Respawn at another spawn.
  c.server.players.get(1).spawn = mapDef.spawns.alpha[6];
  c.server.players.get(1).respawnAt = c.server.time;
  let maxStep = 0;
  let prev = { ...c.game.getLocalView() };
  let spawnedAt = -1;
  for (let i = 0; i < 90; i++) {
    c.h.input.buttons = 0;
    c.frame();
    const v = c.game.getLocalView();
    if (v.alive && spawnedAt < 0) spawnedAt = i;
    else if (spawnedAt >= 0) maxStep = Math.max(maxStep, Math.hypot(v.x - prev.x, v.y - prev.y, v.z - prev.z));
    prev = { x: v.x, y: v.y, z: v.z };
  }
  const v = c.game.getLocalView();
  const sp = mapDef.spawns.alpha[6];
  assert.ok(spawnedAt >= 0);
  assert.equal(c.game.getCameraMode(), 'first');
  assert.ok(Math.hypot(v.x - sp.x, v.z - sp.z) < 1e-6, 'standing on the spawn');
  assert.ok(maxStep < 1e-6, 'a respawn is a cut, not a slide from the corpse');
  assert.ok(Math.abs(v.yaw - sp.yaw) < 1e-3 && v.pitch === 0, 'looking along the spawn yaw (the event carries it in milliradians)');
  assert.equal(c.h.count(EV.LOCAL_SPAWNED), 2);
  assert.equal(resets, 2, 'and so does the respawn');
  assert.equal(c.game.getDeathInfo(), null);
  const st = c.stats();
  assert.ok(st.corrections - base <= 4, `death + respawn only (${st.corrections - base}: ${JSON.stringify(st.fields)})`);
  assert.ok(!st.fields.x || st.fields.x <= 2, 'position was only corrected by the death and the respawn');
  run(120);
  assert.equal(c.stats().corrections, st.corrections, 'and nothing afterwards');
});

test('loop: a link stall just past the forgiven grace after a respawn corrects spawnProt once, by the coasted ticks', () => {
  // Respawn gives both sides spawnProt = 1.5 (5.4 rule 4 counts it down per cmd). The server also
  // coasts a starved body: after a stall's grace, each idle step burns DT of protection (6.3) that
  // the client never predicted, so on release the server has spent 2 more ticks than the client.
  // The first snapshot back reconciles that once; protection stays the server's. 300 ms is the
  // forgiven stall grace (18 ticks), so this stalls 350 ms (21 frames) with both directions held
  // (as the other link-stall tests do): the server coasts 2 ticks and the client sees one correction.
  // The 1750 ms wall-clock cap (server/matchPlayers.js SPAWN_PROTECTION_CAP_MS) is not reached here
  // (~0.4 s after the spawn) and the mini server does not model it.
  const stall = { from: Infinity, to: -Infinity };
  let link = null;
  const jitter = () => {
    const t = link ? link.now() : 0;
    return t >= stall.from && t < stall.to ? stall.to - t : 0;
  };
  const c = connect({ up: 30, down: 30, jitter });
  link = c.link;
  const me = c.server.players.get(1);
  const local = () => c.game.getLocalState();
  const hold = (frames) => {
    for (let i = 0; i < frames; i++) {
      c.h.input.buttons = 0;
      c.frame();
    }
  };
  // Die, wait for the death to reach the client, then respawn promptly and let the spawn settle.
  c.server.kill(1, 2);
  for (let i = 0; i < 200 && c.game.getLocalView().alive; i++) {
    c.h.input.buttons = 0;
    c.frame();
  }
  assert.equal(c.game.getLocalView().alive, false, 'the death reached the client');
  me.respawnAt = c.server.time;
  for (let i = 0; i < 200 && !c.game.getLocalView().alive; i++) {
    c.h.input.buttons = 0;
    c.frame();
  }
  assert.equal(c.game.getLocalView().alive, true, 'respawned');
  hold(3);
  assert.ok(local().spawnProt > 1, `protected after the respawn (${local().spawnProt})`);

  const before = c.stats();
  const fieldsBefore = { ...before.fields };
  const correctionsBefore = before.corrections;
  const idleBefore = c.server.idleSteps;
  stall.from = link.now();
  stall.to = stall.from + 350;
  hold(21);
  const lines = [];
  let seen = correctionsBefore;
  for (let i = 0; i < 150; i++) {
    c.h.input.buttons = 0;
    c.frame();
    const st = c.stats();
    if (st.corrections !== seen) {
      seen = st.corrections;
      lines.push(st.last);
    }
  }
  assert.equal(c.server.idleSteps - idleBefore, 2, 'the server coasted 2 ticks after the forgiven stall grace');
  assert.equal(lines.length, 1, `one correction only: ${lines.join(' | ')}`);
  const m = /spawnProt ([0-9.eE+-]+) -> ([0-9.eE+-]+)/.exec(lines[0]);
  assert.ok(m, `the correction is the spawnProt countdown: ${lines[0]}`);
  const [predicted, corrected] = [Number(m[1]), Number(m[2])];
  assert.ok(predicted > corrected, 'the prediction kept protection longer than the server');
  assert.ok(Math.abs((predicted - corrected) - 2 * DT) < 1e-6, `the gap is the 2 coast ticks (${predicted} -> ${corrected})`);
  const st = c.stats();
  for (const name of Object.keys(st.fields)) {
    const delta = st.fields[name] - (fieldsBefore[name] || 0);
    assert.equal(delta, name === 'spawnProt' ? 1 : 0, `fields.${name} delta ${delta} (${st.last})`);
  }
  assert.equal(st.fields.spawnProt, (fieldsBefore.spawnProt || 0) + 1, 'spawnProt was corrected exactly once');
  // Both sides finish the protection on the same tick and no further correction arrives.
  assert.equal(local().spawnProt, 0);
  assert.equal(me.state.spawnProt, 0);
  assert.equal(local().spawnProt, me.state.spawnProt, 'final client == server');
  hold(120);
  assert.equal(c.stats().corrections, st.corrections, 'one-time correction, nothing afterwards');
  assert.equal(local().spawnProt, me.state.spawnProt);
});

test('loop: a trigger pull across the round boundary is predicted from the stale phase and masked by the server', () => {
  // The phase the client masks on is the newest snapshot (CONTRACT 7.5 fixedStep: "buttons = 0 when
  // the phase is not LIVE"). When the round goes PREROUND the client keeps predicting the pull for
  // one snapshot + the link delay, while the server masks every cmd at apply time (matchPlayers
  // runCmd: phase !== LIVE → buttons = 0, CONTRACT 5.4). The predicted shot is therefore FX/sound
  // only: no server fire event and the reconcile puts the round back (the boundary pulls are the
  // only difference between the client's LOCAL_FIRE count and the server's fire events).
  const c = connect({ up: 40, down: 40, loadout: { primary: 'judge', secondary: 'p9', tactical: 'flash' } }); // semi: one shot per pull
  const me = c.server.players.get(1);
  const local = () => c.game.getLocalState();
  const fires = [];
  const emit = c.server.emit;
  c.server.emit = (ev) => { if (ev.type === 'fire') fires.push(ev); return emit(ev); };
  c.run(30);
  const localBefore = c.h.count(EV.LOCAL_FIRE);
  const ammo0 = local().ammo[0];
  assert.ok(ammo0 > 0 && local().fireCooldown <= 0, `the gun is ready and full (ammo ${ammo0}, cd ${local().fireCooldown})`);
  // The round ends on the server; the break reaches the client a snapshot and the down delay later.
  c.server.phase = PHASE.PREROUND;
  c.server.phaseEndsAt = c.server.time + 10000;
  assert.equal(c.game.getPhase(), PHASE.LIVE, 'the client has not seen the break yet');
  c.h.input.buttons = BUTTON.FIRE;
  c.frame();
  assert.equal(c.game.getPhase(), PHASE.LIVE, 'still LIVE on the client inside the window');
  assert.equal(local().ammo[0], ammo0 - 1, 'the pull is predicted: one round gone, FX and sound');
  for (let i = 0; i < 30 && c.game.getPhase() === PHASE.LIVE; i++) c.frame();
  c.h.input.buttons = 0;
  assert.equal(c.game.getPhase(), PHASE.PREROUND, 'the break arrived');
  c.frame(); // the trigger let go
  // A fresh pull once the client knows the break: the cmds on the wire carry buttons = 0 and nothing is predicted.
  const sentBefore = c.link.sent.length;
  c.h.input.buttons = BUTTON.FIRE;
  for (let i = 0; i < 25; i++) c.frame();
  c.h.input.buttons = 0;
  const sentAfter = c.link.sent.slice(sentBefore).filter((m) => m.t === C2S.INPUT).flatMap((m) => m.cmds);
  assert.ok(sentAfter.length > 0 && sentAfter.every((cmd) => cmd.buttons === 0), `the client masks buttons once it knows PREROUND (${sentAfter.map((cmd) => cmd.buttons)})`);
  assert.equal(c.h.count(EV.LOCAL_FIRE) - localBefore, 1, 'only the boundary pull was predicted (one LOCAL_FIRE)');
  // Let the ack of the shot command come back: the replay on the server's masked state restores the ammo.
  for (let i = 0; i < 60; i++) c.frame();
  const st = c.stats();
  assert.equal(fires.length, 0, 'the server fired nothing: it masks the buttons at apply time');
  assert.equal(c.h.count(EV.LOCAL_FIRE) - fires.length, 1, 'client shots minus server fire events = the boundary pull (1)');
  assert.deepEqual([local().ammo[0], me.state.ammo[0]], [ammo0, ammo0], 'the reconcile put the round back');
  assert.ok(local().fireCooldown <= 0, `and the predicted cooldown is gone (${local().fireCooldown})`);
  assert.ok(st.fields.ammo >= 1, `the ammo difference was a correction (${st.last})`);
});

test('loop: a small server disagreement is smoothed away, a large one snaps', () => {
  const c = connect({ up: 20, down: 20 });
  const run = (frames, each) => {
    for (let i = 0; i < frames; i++) {
      c.h.input.buttons = 0;
      c.frame(1000 / 120);
      if (each) each();
    }
  };
  run(60);
  const me = c.server.players.get(1).state;
  // The server moves the player 1.2 m sideways (as if it had coasted them).
  me.z += 1.2;
  let prev = { ...c.game.getLocalView() };
  let maxStep = 0;
  let total = 0;
  run(120, () => {
    const v = c.game.getLocalView();
    const step = Math.hypot(v.x - prev.x, v.z - prev.z);
    maxStep = Math.max(maxStep, step);
    total += step;
    prev = { x: v.x, z: v.z };
  });
  assert.ok(Math.abs(c.game.getLocalView().z - me.z) < 0.01, 'the view ends on the server position');
  assert.ok(Math.abs(total - 1.2) < 0.02, 'having travelled the whole error');
  assert.ok(maxStep < 0.12, `in small steps (largest ${maxStep} m per 8 ms frame)`);
  assert.ok(c.stats().maxError > 1.1 && c.stats().errorSnaps === 0);
  // game.netstats sorts every correction by size (lag pass): < 1 cm, < 10 cm, < 50 cm, ≤ 2 m, > 2 m.
  const sizes = c.stats().corrSizes;
  assert.equal(sizes.length, 5);
  assert.equal(sizes[3] - c.joined.corrSizes[3], 1, `the 1.2 m correction (${sizes})`);
  // Above 2 m it is a teleport: no slide across the map.
  me.z -= 9;
  run(20);
  assert.ok(Math.abs(c.game.getLocalView().z - me.z) < 1e-6);
  assert.equal(c.stats().errorSnaps, 1);
  assert.equal(c.stats().corrSizes[4] - c.joined.corrSizes[4], 1, 'and the 9 m one is a snap');
});

test('loop: a client hitch is absorbed by the starve grace; a stalled client is coasted and reconciles', () => {
  const c = connect({ up: 30, down: 30 });
  const walk = (frames, ms = TICK_MS) => {
    for (let i = 0; i < frames; i++) {
      c.h.input.buttons = BUTTON.FORWARD;
      c.frame(ms);
    }
  };
  walk(120);
  // A 50 ms hitch: one long frame, three cmds in one message.
  walk(1, 50);
  walk(60);
  assert.equal(c.stats().corrections, c.joined.corrections, 'no correction for a hitch');
  assert.equal(c.server.idleSteps, c.idleAtJoin);
  // A real stall (hidden tab: frames 400 ms apart): the server coasts the body, the client is corrected when it returns.
  walk(5, 400);
  const reconcilesBefore = c.stats().reconciles;
  walk(1, 400); // a dozen snapshots arrive in this one frame
  assert.equal(c.stats().reconciles, reconcilesBefore + 1, 'only the newest self of a drained batch is reconciled');
  walk(120);
  // Each 400 ms frame starves the server for about 23 ticks; what the grace does not wait out is
  // coasted (the first stall is forgiven: a full stall budget waits it out longer).
  const coasted = c.server.idleSteps - c.idleAtJoin;
  const starve = Math.floor(400 / TICK_MS) - 3;
  const expected = Math.max(0, starve - CMD_STALL_GRACE_TICKS) + 5 * (starve - CMD_STARVE_GRACE_TICKS);
  assert.ok(coasted >= expected, `the server coasted the body through the stall (${coasted} idle steps, at least ${expected})`);
  const stalled = c.stats().corrections - c.joined.corrections;
  assert.ok(stalled >= 1 && stalled <= 6 + 6, `about one correction per stalled frame, not one per snapshot (${stalled})`);
  assert.ok(c.stats().hitches >= 6);
  const settled = c.stats().corrections;
  walk(120);
  assert.equal(c.stats().corrections, settled, 'back in step afterwards');
  assert.equal(c.game.getPhase(), PHASE.LIVE);
});

test('rt: a catch-up frame stamps each cmd at its own tick; the last one is the frame the player saw', () => {
  const c = connect();
  c.run(60);
  const before = c.link.sent.length;
  const f = c.frame(60); // 60 ms owed in one frame: three fixed steps
  const msg = c.link.sent.slice(before).find((m) => m.t === C2S.INPUT);
  assert.equal(msg.cmds.length, 3, 'three cmds in one message');
  const rt = msg.cmds.map((cmd) => cmd.rt);
  assert.deepEqual(rt, [0, 1, 2].map((k) => Math.round(f.renderTime - (2 - k) * TICK_MS)), 'each cmd claims the tick it simulates');
  assert.ok(rt[0] < rt[1] && rt[1] < rt[2], `strictly increasing (${rt.join(', ')})`);
  assert.equal(rt[2], Math.round(f.renderTime), 'the newest cmd is the frame render time');
  // A one-step frame is unchanged: its cmd is the frame's render time.
  const before2 = c.link.sent.length;
  const f2 = c.frame(TICK_MS);
  const msg2 = c.link.sent.slice(before2).find((m) => m.t === C2S.INPUT);
  assert.equal(msg2.cmds.length, 1);
  assert.equal(msg2.cmds[0].rt, Math.round(f2.renderTime));
});


/** The local player with devices that never ask for the knife. */
function localHands() {
  const events = createEventBus();
  let want = 0;
  const g = {
    you: 1,
    match: { mode: 'tdm' },
    phase: PHASE.LIVE,
    offline: true,
    events,
    emit: (name, payload) => events.emit(name, payload),
    counters: { shots: 0 },
    remotes: { views: [] },
    scopeZoom: { zoomFor: () => 1 },
    rig: { feel: { onFootstep() {}, onShot() {}, onLand() {} } },
    melee: { onStart() {}, onStrike() { return 0; }, strikeSurface() { return ''; } },
    authority: { afterStep() {} },
    ctx: {
      world,
      events,
      input: {
        getButtons: () => 0,
        getDesiredSlot: () => want,
        consumeLook(look) { look.dx = 0; look.dy = 0; },
      },
      settings: { get: () => 0 },
      app: { getState: () => 'live' },
      net: null,
    },
  };
  const local = createLocalPlayer(g);
  const frame = { state: 'live', renderTime: 0, now: 0 };
  return {
    g,
    events,
    local,
    setSlot(slot) { want = slot; },
    step() { local.step(DT, frame); },
  };
}


/**
 * Client and server 10 ticks apart each way, as in the promotion test. The server
 * clamps every applied cmd to the rung. `onServer` runs after that cmd, so a kill
 * or a respawn is in the snapshot of that seq.
 * @param {{ rung: number, ticks: number, onServer: Function, onAck?: Function, watch: Function }} o
 */

const DIE_AT = 40;
const RESPAWN_AT = DIE_AT + Math.round(RESPAWN_DELAY / DT);




