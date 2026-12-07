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
import { BUTTON, DT, TICK_MS, PITCH_LIMIT, TEAM, PHASE, KNIFE_SLOT, MELEE_KIND, MOVE, RESPAWN_DELAY, CMD_STARVE_GRACE_TICKS, CMD_STALL_GRACE_TICKS } from '../shared/constants.js';
import { meleeParams } from '../shared/weapons.js';
import { packPlayerState, unpackPlayerState } from '../shared/protocol.js';
import { stepPlayer } from '../shared/sim/playerSim.js';
import { createPlayerState, clonePlayerState, resetForSpawn, playerStatesEqual, createSimOut, resetSimOut, killPlayerState, heldWeaponId } from '../shared/playerState.js';
import { equipGunGame, gunGameSlot, gunGameWeapon, GUN_GAME_LENGTH } from '../shared/gungame.js';

/** The ladder's last rung is the knife; the one before it is the last gun. */
const KNIFE_RUNG = GUN_GAME_LENGTH;
const LAST_GUN_RUNG = GUN_GAME_LENGTH - 1;
import { DEFAULT_LOADOUT } from '../shared/loadouts.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { mulberry32 } from '../shared/math.js';

const sim = simStatus();
const needSim = sim.all ? false : `shared/sim placeholder: ${sim.placeholders.join(', ')}`;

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

test('cmds: seq +1, quantised angles, neutral while dead, no buttons outside LIVE', { skip: needSim }, () => {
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

test('reconcile: a replay on top of the server state equals the straight run', { skip: needSim }, () => {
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

test('reconcile: a stab remembered during a slash cooldown replays from the server\'s state to the same tick', { skip: needSim }, () => {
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

test('reconcile: a sprint into the winded edge replays the pool exactly', { skip: needSim }, () => {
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

test('reconcile (m4): a tactical sprint that gives way to a plain sprint replays the edge on the server\'s cmd', { skip: needSim }, () => {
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

test('reconcile: an auto-reload with the trigger held replays to the tick the server ran it', { skip: needSim }, () => {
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
  const N = 140; // the ack below stays within CMD_RING (120) of the last cmd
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

test('reconcile: a lean replays exactly', { skip: needSim }, () => {
  const pred = createPrediction();
  const start = spawned();
  pred.adopt(start);
  const server = clonePlayerState(start);
  const out = createSimOut();
  const truth = [];
  const N = 60;
  for (let i = 0; i < N; i++) {
    const side = Math.floor(i / 15) % 2 === 0 ? BUTTON.LEAN_RIGHT : BUTTON.LEAN_LEFT;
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

test('reconcile: adoption, stale cmds of an earlier entity, deaths and respawns', { skip: needSim }, () => {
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
  test(`loop: ${label}: the prediction is never corrected and every cmd is simulated once`, { skip: needSim }, () => {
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

test('loop: a 250 ms stall of the link (a Wi-Fi hiccup) is waited out: no snap back, and the server is back in step within half a second', { skip: needSim }, () => {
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

test('loop: death and respawn are the only corrections; the view cuts to the spawn', { skip: needSim }, () => {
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

test('loop: a small server disagreement is smoothed away, a large one snaps', { skip: needSim }, () => {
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

test('loop: a client hitch is absorbed by the starve grace; a stalled client is coasted and reconciles', { skip: needSim }, () => {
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

test('gun game: the knife promotion converges at 10+10 ticks, the server clamping every cmd', { skip: needSim }, () => {
  const pred = createPrediction();
  const start = spawned();
  equipGunGame(start, LAST_GUN_RUNG);
  start.switchTimer = 0;
  pred.adopt(clonePlayerState(start));
  pred.setGunRung(LAST_GUN_RUNG);

  const server = clonePlayerState(start);
  let serverRung = LAST_GUN_RUNG;
  const out = createSimOut();
  // One way is 10 ticks, so a cmd is applied 10 ticks after it is built and the
  // snapshot of that apply arrives 10 ticks after that (20 cmds in flight).
  const DELAY = 10;
  const PROMOTE_AT = 40;
  /** Cmds as they were sent. Rewriting the ring must not change what the server already received. */
  const sent = [];
  const truth = [];
  let serverSeq = 0;
  let toldAt = 0;

  const N = 120;
  for (let tick = 1; tick <= N; tick++) {
    // The player never asks for the knife. Only the rung may.
    const cmd = pred.step(world, -Math.PI / 2, 0, 0, 0, 0, true);
    sent.push({ seq: cmd.seq, buttons: cmd.buttons, yaw: cmd.yaw, pitch: cmd.pitch, slot: cmd.slot, rt: cmd.rt });

    while (serverSeq < tick - DELAY) {
      serverSeq += 1;
      const src = sent[serverSeq - 1];
      resetSimOut(out);
      stepPlayer(server, { ...src, slot: gunGameSlot(serverRung) }, world, DT, out);
      if (serverSeq === PROMOTE_AT) {
        serverRung = KNIFE_RUNG;
        equipGunGame(server, KNIFE_RUNG);
      }
      truth[serverSeq] = clonePlayerState(server);
    }

    const ack = tick - 2 * DELAY;
    if (ack >= 1 && truth[ack]) {
      // Same order as a snapshot: reconcile the body, then the rung event.
      pred.reconcile(clonePlayerState(truth[ack]), ack, world);
      if (toldAt === 0 && ack >= PROMOTE_AT) {
        toldAt = tick;
        pred.setGunRung(KNIFE_RUNG);
      }
    }

    // The snapshot that carries the rung is reconciled before the event, so the
    // next tick is the first one that replays the rewritten cmds.
    if (toldAt > 0 && tick > toldAt) {
      assert.equal(pred.cur.slot, KNIFE_SLOT, `tick ${tick}: the predicted slot stays the knife`);
      assert.equal(heldWeaponId(pred.cur), 'knife', `tick ${tick}: the hands stay on the knife`);
      assert.equal(pred.cur.nextSlot, -1, `tick ${tick}: no holster back to the longbow`);
    }
  }

  assert.ok(toldAt > 0, 'the rung event arrived');
  assert.equal(server.slot, KNIFE_SLOT);
  assert.equal(heldWeaponId(server), 'knife');
  assert.equal(pred.cur.slot, KNIFE_SLOT);
  assert.equal(heldWeaponId(pred.cur), 'knife');
  assert.equal(pred.cur.nextSlot, -1);
});

/** The local player with devices that never ask for the knife. */
function localHands() {
  const events = createEventBus();
  let want = 0;
  const g = {
    you: 1,
    match: { mode: 'gungame' },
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

test('gun game: the local rung, not the predicted slot, chooses the cmd', { skip: needSim }, () => {
  const hands = localHands();
  const bow = spawned();
  equipGunGame(bow, LAST_GUN_RUNG);
  bow.switchTimer = 0;
  hands.local.adopt(bow);
  // The devices and the hands both say slot 0. Only the rung event may ask for the knife.
  hands.events.emit(EV.MATCH_INCOMING, { match: { mode: 'gungame' } });
  hands.events.emit(EV.GUN_RUNG, { playerId: 1, rung: KNIFE_RUNG, up: true, weaponId: 'knife' });
  hands.step();
  assert.equal(hands.local.cur.nextSlot, KNIFE_SLOT, 'the promotion holsters to the knife');

  // A new match starts back on rung 1, even though the last life ended on the knife.
  const fresh = spawned();
  equipGunGame(fresh, 1);
  fresh.switchTimer = 0;
  hands.local.adopt(fresh);
  hands.events.emit(EV.MATCH_INCOMING, { match: { mode: 'gungame' } });
  hands.step();
  assert.equal(hands.local.cur.slot, 0);
  assert.equal(hands.local.cur.nextSlot, -1, 'rung 1 stays on the pistol');

  // Someone else's promotion is not this body's rung.
  hands.events.emit(EV.GUN_RUNG, { playerId: 4, rung: KNIFE_RUNG, up: true, weaponId: 'knife' });
  hands.step();
  assert.equal(hands.local.cur.slot, 0);
  assert.equal(hands.local.cur.nextSlot, -1);

  // Out of the match, the devices choose again, even while the room mode is still Gun Game.
  hands.events.emit(EV.MATCH_CLOSED, {});
  hands.setSlot(1);
  hands.step();
  assert.equal(hands.local.cur.nextSlot, 1);
});

/**
 * Client and server 10 ticks apart each way, as in the promotion test. The server
 * clamps every applied cmd to the rung. `onServer` runs after that cmd, so a kill
 * or a respawn is in the snapshot of that seq.
 * @param {{ rung: number, ticks: number, onServer: Function, onAck?: Function, watch: Function }} o
 */
function runAtLag(o) {
  const pred = createPrediction();
  const start = spawned();
  equipGunGame(start, o.rung);
  start.switchTimer = 0;
  pred.adopt(clonePlayerState(start));
  pred.setGunRung(o.rung);

  const server = clonePlayerState(start);
  const serverRung = { v: o.rung };
  const out = createSimOut();
  const DELAY = 10;
  const sent = [];
  const truth = [];
  let serverSeq = 0;
  const told = { v: 0 };
  const frames = [];

  for (let tick = 1; tick <= o.ticks; tick++) {
    const wasDead = !pred.cur.alive;
    // The devices keep asking for the lobby primary. Only the rung may say otherwise.
    const cmd = pred.step(world, -Math.PI / 2, 0, 0, 0, 0, true);
    sent.push({ seq: cmd.seq, buttons: cmd.buttons, yaw: cmd.yaw, pitch: cmd.pitch, slot: cmd.slot, rt: cmd.rt, dead: wasDead });

    while (serverSeq < tick - DELAY) {
      serverSeq += 1;
      const src = sent[serverSeq - 1];
      resetSimOut(out);
      stepPlayer(server, { ...src, slot: gunGameSlot(serverRung.v) }, world, DT, out);
      o.onServer({ serverSeq, server, serverRung });
      truth[serverSeq] = clonePlayerState(server);
    }

    const ack = tick - 2 * DELAY;
    if (ack >= 1 && truth[ack]) {
      pred.reconcile(clonePlayerState(truth[ack]), ack, world);
      if (o.onAck) o.onAck({ tick, ack, pred, told });
    }
    if (o.watch({ tick, ack, pred, told })) {
      frames.push({ tick, weapon: heldWeaponId(pred.cur), next: pred.cur.nextSlot, slot: pred.cur.slot });
    }
  }
  return { pred, server, sent, frames };
}

const DIE_AT = 40;
const RESPAWN_AT = DIE_AT + Math.round(RESPAWN_DELAY / DT);

function respawnOn(server, rung) {
  const sp = mapDef.spawns.alpha[4];
  resetForSpawn(server, sp.x, sp.y, sp.z, sp.yaw, DEFAULT_LOADOUT);
  equipGunGame(server, rung);
}

test('gun game: a knife-rung respawn at 10+10 ticks shows only the knife; TDM and FFA dead cmds stay slot 0', { skip: needSim }, () => {
  const tdm = createPrediction();
  tdm.adopt(spawned());
  killPlayerState(tdm.cur);
  const tdmDead = tdm.step(world, 0.4, 0, 0, BUTTON.FORWARD | BUTTON.FIRE, 1, true);
  assert.deepEqual([tdmDead.buttons, tdmDead.slot], [0, 0], 'TDM and FFA dead cmds still carry slot 0');

  const gun = createPrediction();
  const onGun = spawned();
  equipGunGame(onGun, 4);
  onGun.switchTimer = 0;
  gun.adopt(clonePlayerState(onGun));
  gun.setGunRung(4);
  killPlayerState(gun.cur);
  const gunDead = gun.step(world, 0, 0, 0, BUTTON.FIRE, 1, true);
  assert.equal(gunDead.slot, 0, 'a gun rung is still slot 0 while dead');

  const run = runAtLag({
    rung: KNIFE_RUNG,
    ticks: RESPAWN_AT + 40,
    onServer({ serverSeq, server }) {
      if (serverSeq === DIE_AT) killPlayerState(server);
      if (serverSeq === RESPAWN_AT) respawnOn(server, 9);
    },
    watch({ ack, pred }) {
      return ack >= RESPAWN_AT && pred.cur.alive;
    },
  });

  assert.ok(run.frames.length > 15, `frames after the respawn: ${run.frames.length}`);
  const other = run.frames.filter((f) => f.weapon !== 'knife' || f.next !== -1);
  assert.equal(other.length, 0, `a knife-rung respawn showed another weapon: ${JSON.stringify(other.slice(0, 4))}`);
  const deadSlots = run.sent.filter((c) => c.dead).map((c) => c.slot);
  assert.ok(deadSlots.length > 20, `the client predicted the death (${deadSlots.length} cmds)`);
  assert.ok(deadSlots.every((slot) => slot === KNIFE_SLOT), `dead knife-rung cmds carried ${[...new Set(deadSlots)].join(',')}`);
  assert.equal(heldWeaponId(run.server), 'knife');
  assert.equal(heldWeaponId(run.pred.cur), 'knife');
});

test('gun game: a demotion respawn at 10+10 ticks shows only the lower gun', { skip: needSim }, () => {
  const lower = gunGameWeapon(LAST_GUN_RUNG);
  const run = runAtLag({
    rung: KNIFE_RUNG,
    ticks: RESPAWN_AT + 40,
    onServer({ serverSeq, server, serverRung }) {
      if (serverSeq === DIE_AT) {
        killPlayerState(server);
        serverRung.v = LAST_GUN_RUNG;
      }
      if (serverSeq === RESPAWN_AT) respawnOn(server, serverRung.v);
    },
    onAck({ ack, pred, told }) {
      if (told.v === 0 && ack >= DIE_AT) {
        told.v = ack;
        pred.setGunRung(LAST_GUN_RUNG);
      }
    },
    watch({ ack, pred }) {
      return ack >= RESPAWN_AT && pred.cur.alive;
    },
  });

  assert.ok(run.frames.length > 15, `frames after the respawn: ${run.frames.length}`);
  const other = run.frames.filter((f) => f.weapon !== lower || f.next !== -1);
  assert.equal(other.length, 0, `a demotion showed something other than ${lower}: ${JSON.stringify(other.slice(0, 4))}`);
  assert.equal(heldWeaponId(run.server), lower);
  assert.equal(heldWeaponId(run.pred.cur), lower);
});

test('firstmin-2: the rise beat’s field-of-view multiplier (g.rise.fov) reaches the drawn world FOV, and only that', { skip: needSim }, () => {
  const hands = localHands();
  hands.g.rig.getMode = () => 'first';
  hands.g.ctx.settings = { get: (k) => (k === 'fov' ? 90 : 0) };
  hands.local.adopt(spawned());
  const frame = { state: 'live', renderTime: 0, now: 0, alpha: 1 };
  hands.local.updateView(DT, frame);
  const base = hands.local.view.fov;
  const scope = hands.local.view.scopeFov;
  assert.ok(base > 0, `a FOV (${base}, active ${hands.local.view.active})`);
  let simCrouch = -1;
  hands.g.rise = {
    kneelEye: (downed, eye, dt, sim) => {
      simCrouch = sim;
      return eye;
    },
    dip: 0,
    fov: 0.94,
  };
  hands.local.updateView(DT, frame);
  assert.equal(simCrouch, hands.local.view.crouchT, 'the rise\'s lift is given the sim\'s own crouch (its eye never trails the shots\' by more than RISE_EYE_LAG)');
  assert.ok(Math.abs(hands.local.view.fov - base * 0.94) < 1e-9, `the world is drawn punched in (${hands.local.view.fov} of ${base})`);
  assert.ok(Math.abs(hands.local.render.worldFov - base * 0.94) < 1e-9, 'the rig draws what the view reports');
  assert.equal(hands.local.view.scopeFov, scope, 'the aim maths and a scope lens are untouched');
  hands.g.rise.fov = 1;
  hands.local.updateView(DT, frame);
  assert.equal(hands.local.view.fov, base, 'at rest: the setting’s own FOV');
});
