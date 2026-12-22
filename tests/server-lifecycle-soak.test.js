// Lifecycle soak (CRITIQUE 17.14 / 24.3 item 6): ten players-laden matches in
// a row, created and torn down through the protocol on one in-process server.
// After every match the room registry, the room and match containers, the bot
// brains, the navigation planner queue and the address budget return to their
// baseline (structural counts, not process memory).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initMaps } from '../shared/maps/index.js';
import { RoomManager } from '../server/roomManager.js';
import { fakeConn } from '../server/testkit.js';
import * as bots from '../server/bots/index.js';
import { clearNavCache } from '../server/bots/nav/cache.js';
import { ROUTE } from '../server/bots/nav/route.js';
import { C2S } from '../shared/protocol.js';
import { mulberry32 } from '../shared/math.js';
import { PHASE, PREROUND_MS, TICK_MS } from '../shared/constants.js';

before(async () => {
  await initMaps({ build: true });
});

test('ten matches leave no room, brain, planner or rate-budget lifecycles behind', () => {
  const MATCHES = 10;
  const BOTS = 11;
  const MATCH_TICKS = Math.ceil(PREROUND_MS / TICK_MS) + 120;
  const IP = '203.0.113.5';
  clearNavCache();
  try {
    const clock = { t: 1000 };
    const manager = new RoomManager({ now: () => clock.t, bots, random: mulberry32(7), matchSeed: () => 42 });
    let entry = null;
    for (let i = 0; i < MATCHES; i++) {
      const conn = fakeConn(IP);
      manager.handle(conn, { t: C2S.CREATE_ROOM, name: `Host ${i}`, settings: { mapId: 'testrange', botCount: BOTS, mode: 'tdm' } });
      manager.handle(conn, { t: C2S.START_MATCH });
      manager.handle(conn, { t: C2S.LOADED });
      assert.deepEqual(conn.errors, [], `match ${i} starts without errors`);
      const room = manager.rooms.get(conn.roomCode);
      const match = room?.match;
      assert.ok(match, `match ${i} exists`);
      assert.equal(match.players.size, BOTS + 1);
      entry ??= match.navEntry;
      assert.equal(match.navEntry, entry, 'every match reuses the map\'s cached navigation');
      // Run through the pre-round and into live play, then close while at least one
      // bot has a route request in flight so teardown has work to cancel.
      let liveTicks = 0;
      for (let k = 0; k < MATCH_TICKS; k++) {
        clock.t += TICK_MS;
        manager.pump(clock.t);
        if (match.phase === PHASE.LIVE) liveTicks++;
        if (liveTicks >= 20 && entry.planner?.queue.length > 0) break;
      }
      assert.equal(match.phase, PHASE.LIVE, `match ${i} reached live play`);
      assert.ok(entry.planner, `match ${i} has a navigation planner`);
      assert.ok(entry.planner.queue.length > 0, `match ${i} leaves a planner request to cancel`);
      const brains = match.botPlayers.map((p) => p.brain?.bot).filter(Boolean);
      assert.equal(brains.length, BOTS);
      assert.equal(manager._creations.byAddress.size, 1, 'one address, not one per match');

      // Seed the destructible-prop state so teardown has something to clear.
      match.propHp.set(0, 50);
      match.destroyedProps.add(0);
      assert.ok(match.scoreTable.length > 0, 'the snapshot cache holds rows');
      // The only human leaves: a room with nobody left is destroyed with its match.
      manager.handle(conn, { t: C2S.LEAVE_ROOM });
      assert.deepEqual(conn.errors, []);
      assert.equal(conn.roomCode, null);
      assert.equal(room.destroyed, true);
      assert.equal(room.players.size, 0);
      assert.equal(room.match, null);
      assert.equal(manager.rooms.size, 0);
      assert.equal(manager.size, 0);
      assert.equal(match.ended, true);
      assert.equal(match.players.size, 0);
      assert.equal(match.order.length, 0);
      assert.equal(match.botPlayers.length, 0);
      assert.equal(match.projectiles.length, 0);
      assert.equal(match.events.length, 0);
      assert.equal(match.smokes.length, 0);
      assert.equal(match.sweeps.length, 0);
      assert.equal(match.spawnUsedAt.size, 0);
      assert.equal(match.propHp.size, 0);
      assert.equal(match.destroyedProps.size, 0);
      assert.equal(match.projectilePool.length, 0);
      assert.equal(match.smokeRows.length, 0);
      assert.equal(match.scoreTable.length, 0);
      assert.equal(match.blasts.length, 0);
      assert.equal(match.snapTables.length, 0);
      assert.equal(match.ammoDrops.length, 0);
      assert.equal(match.history.size, 0);
      assert.equal(entry.planner.queue.length, 0, 'queued and running route requests were cancelled');
      for (const bot of brains) {
        assert.equal(bot.alive, false);
        assert.equal(bot.route.state, ROUTE.IDLE);
      }
    }
    assert.equal(entry.grid.ready, true);
    // Rate-budget address entries live for their window, then prune on the slow tick.
    clock.t += 61_000;
    manager.pump(clock.t);
    assert.equal(manager._creations.byAddress.size, 0);
    assert.equal(manager._joins.byAddress.size, 0);
    assert.equal(manager.rooms.size, 0);
  } finally {
    clearNavCache();
  }
});
