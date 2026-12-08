// The respawn held while a dead player chooses a loadout (CONTRACT 6.x, 9.12): `holdRespawn {on}`.
// The server honours it only while that player is dead, and never past RESPAWN_HOLD_MAX after the
// death: a client cannot use it to stay dead (and unseen) longer, or to stall the match.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/roomManager.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { encode, decode, C2S, S2C, validateClientMessage } from '../shared/protocol.js';
import { validateMessage } from '../server/validate.js';
import { TICK_MS, PHASE, ZONE, RESPAWN_DELAY, RESPAWN_HOLD_MAX, PREROUND_MS, SPAWN_PROTECTION } from '../shared/constants.js';
import { weaponIndex } from '../shared/weapons.js';

before(() => initMaps());

function fakeConn() {
  const conn = {
    id: 0, name: '', roomCode: null, playerId: 0, rtt: 12, frames: [], errors: [], cursor: 0,
    send(str) {
      conn.frames.push(str);
    },
    sendMsg(type, fields) {
      conn.frames.push(encode(type, fields));
    },
    error(code, message) {
      conn.errors.push({ code, message });
    },
    close() {},
    take() {
      const out = conn.frames.slice(conn.cursor).map((f) => decode(f));
      conn.cursor = conn.frames.length;
      return out;
    },
  };
  return conn;
}

/** Two humans in one room on the test range, the match live; `b` is the one who dies. */
function setup(mode = 'tdm') {
  const clock = { t: 5000 };
  const manager = new RoomManager({ now: () => clock.t, bots: null });
  const a = fakeConn();
  const b = fakeConn();
  // A still bot sits on BRAVO: the kill must not wipe the side, or the round would end and the
  // break would bring the player back before its own respawn (6.8).
  manager.handle(a, { t: C2S.CREATE_ROOM, name: 'Alpha One', settings: { mapId: 'testrange', botCount: 1, mode } });
  const room = manager.get(a.roomCode);
  manager.handle(b, { t: C2S.JOIN_ROOM, code: room.code, name: 'Bravo One' });
  const clients = [a, b].map((conn) => ({ conn, seq: 0, self: null, time: 0, spawns: [] }));
  const drain = () => {
    for (const c of clients) {
      for (const msg of c.conn.take()) {
        if (msg.t !== S2C.SNAPSHOT) continue;
        c.self = msg.snap.self || c.self;
        c.time = msg.snap.time;
        for (const ev of msg.snap.events) if (ev.type === 'spawn') c.spawns.push(ev);
      }
    }
  };
  const run = (seconds) => {
    const ticks = Math.round((seconds * 1000) / TICK_MS);
    for (let i = 0; i < ticks; i++) {
      clock.t += TICK_MS;
      for (const c of clients) {
        if (!c.self) continue;
        c.seq += 1;
        manager.handle(c.conn, { t: C2S.INPUT, cmds: [{ seq: c.seq, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: Math.round(c.time) }] });
      }
      manager.pump(clock.t);
      drain();
    }
  };
  manager.handle(a, { t: C2S.START_MATCH });
  manager.handle(a, { t: C2S.LOADED });
  manager.handle(b, { t: C2S.LOADED });
  drain();
  run(PREROUND_MS / 1000 + 2.5);
  const match = room.match;
  assert.equal(match.phase, PHASE.LIVE);
  const killer = match.players.get(a.playerId);
  const victim = match.players.get(b.playerId);
  const kill = () => {
    const v = victim.state;
    applyDamage(match, victim, killer.id, 250, 'kr7', ZONE.HEAD, v.x, v.y + 1.6, v.z, killer.state.x, killer.state.y + 1.6, killer.state.z);
    run(TICK_MS / 1000);
    assert.equal(victim.state.alive, false);
    clients[1].spawns.length = 0;
  };
  const hold = (on) => manager.handle(b, { t: C2S.HOLD_RESPAWN, on });
  const alive = () => victim.state.alive;
  return { manager, room, match, clients, run, kill, hold, alive, victim, b };
}

const LONGBOW = { primary: 'longbow', secondary: 'p9', tactical: 'flash' };

test('holdRespawn: a shape the wire accepts only as {on: boolean}', () => {
  assert.equal(validateClientMessage({ t: C2S.HOLD_RESPAWN, on: true }), null);
  assert.equal(validateClientMessage({ t: C2S.HOLD_RESPAWN, on: false }), null);
  assert.notEqual(validateClientMessage({ t: C2S.HOLD_RESPAWN, on: 1 }), null);
  assert.notEqual(validateClientMessage({ t: C2S.HOLD_RESPAWN }), null);
  assert.equal(validateMessage({ t: C2S.HOLD_RESPAWN, on: true }), null);
  assert.ok(RESPAWN_HOLD_MAX > RESPAWN_DELAY, 'the cap is past the normal respawn');
});

test('held while dead: no respawn at the normal time; released, the player spawns at once with the kit bought on the board', () => {
  const { run, kill, hold, alive, clients, b, manager, victim } = setup();
  kill();
  hold(true);
  run(RESPAWN_DELAY + 1.5);
  assert.equal(alive(), false, 'still dead past the normal respawn: the board is open');
  // The economy (6.9): the kit on the board is bought, not chosen, so a free change is refused and
  // the purchase is what the next life carries.
  manager.handle(b, { t: C2S.SET_LOADOUT, loadout: LONGBOW });
  assert.equal(b.errors.length, 1, 'a free change is refused: the kit is bought');
  victim.credits = 5000;
  manager.handle(b, { t: C2S.BUY, slot: 'primary', id: 'longbow' });
  hold(false);
  run(2 * (TICK_MS / 1000));
  assert.equal(alive(), true, 'released after the normal time: a spawn on the next tick');
  assert.equal(clients[1].spawns.length, 1);
  assert.equal(clients[1].spawns[0].w0, weaponIndex('longbow'), 'with the kit bought on the board');
});

test('released before the normal time: the spawn waits for it, as without a hold', () => {
  const { run, kill, hold, alive } = setup();
  kill();
  hold(true);
  run(1);
  hold(false);
  run(RESPAWN_DELAY - 1 - 0.3);
  assert.equal(alive(), false, 'never earlier than the normal respawn');
  run(0.6);
  assert.equal(alive(), true);
});

test('the hold is capped at RESPAWN_HOLD_MAX after the death, however often it is sent', () => {
  const { run, kill, hold, alive } = setup();
  kill();
  hold(true);
  for (let t = 0; t < RESPAWN_HOLD_MAX - 0.3; t += 1) {
    hold(true);
    run(Math.min(1, RESPAWN_HOLD_MAX - 0.3 - t));
  }
  assert.equal(alive(), false, 'held to just before the cap');
  hold(true);
  run(0.6);
  assert.equal(alive(), true, 'at the cap the player spawns, held or not');
});

test('a hold sent while alive is ignored (and forgotten): the next death respawns at the normal time; no error', () => {
  const { run, kill, hold, alive, b, victim } = setup();
  hold(true);
  assert.equal(victim.holdRespawn, false, 'not honoured while alive');
  run(0.5);
  // Each end of a life clears it on its own: the death (a flag left from before it) and the spawn.
  victim.holdRespawn = true;
  kill();
  run(RESPAWN_DELAY + 0.3);
  assert.equal(alive(), true, 'a hold from before the death does not carry over');
  // A spawn clears it too: held, spawned at the cap, then dead again: the normal time.
  run(SPAWN_PROTECTION + 0.3);
  kill();
  hold(true);
  run(RESPAWN_HOLD_MAX + 0.3);
  assert.equal(alive(), true);
  assert.equal(victim.holdRespawn, false, 'the spawn clears it');
  run(SPAWN_PROTECTION + 0.3);
  kill();
  run(RESPAWN_DELAY + 0.3);
  assert.equal(alive(), true, 'the last hold ended at its spawn');
  assert.deepEqual(b.errors, [], 'silently ignored: no toast for a stray hold');
});

test('Gun Game has no loadout to choose: a hold is ignored there', () => {
  const { run, kill, hold, alive } = setup('gungame');
  kill();
  hold(true);
  run(RESPAWN_DELAY + 0.3);
  assert.equal(alive(), true);
});

test('outside a match (the lobby) a hold is ignored without an error', () => {
  const manager = new RoomManager({ now: () => 5000, bots: null });
  const a = fakeConn();
  manager.handle(a, { t: C2S.CREATE_ROOM, name: 'Alpha One', settings: { mapId: 'testrange', botCount: 0, mode: 'tdm' } });
  manager.handle(a, { t: C2S.HOLD_RESPAWN, on: true });
  assert.deepEqual(a.errors, []);
});
