// Bots-joining state (critic 3.5): while the match's nav grid is still warming up the bots hold at
// spawn (server/bots/roam.js), so roomState carries `botsJoining` until the grid is ready - true in
// the phase-match broadcasts from the start, flipped off (one broadcast) when the grid reports ready.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { initMaps } from '../shared/maps/index.js';
import { S2C, decode } from '../shared/protocol.js';

before(async () => {
  await initMaps({ build: true });
});

/** A bots module whose nav entry the test flips ready by hand, like the real cache would. */
function warmingBots() {
  const entry = { grid: { ready: false, decayPenalties() {} } };
  return {
    entry,
    bots: {
      BOT_NAMES: Array.from({ length: 40 }, (_, i) => `Callsign${i + 1}`),
      prepareBots: () => entry,
      createBotBrain: () => ({ think: () => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 }), onEvent() {}, dispose() {} }),
    },
  };
}

/** The roomState frames a conn got since frame `from` (decoded, without draining the client). */
const roomStatesSince = (client, from) =>
  client.conn.frames.slice(from).map((f) => decode(f, client.conn.reader)).filter((m) => m && m.t === S2C.ROOM_STATE);

test('botsJoining: carried from match start until the nav grid is ready, then one roomState flips it off', () => {
  const { entry, bots } = warmingBots();
  const h = createHarness({ humans: 1, bots, settings: { botCount: 2 } });
  const [client] = h.clients;
  assert.equal(h.room.phase, 'match');
  assert.equal(h.room.getState().botsJoining, true, 'the state says joining while the grid warms');
  assert.equal(client.room.botsJoining, true, 'the client was told at match start');

  // No flip yet: a housekeeping pass re-sends nothing.
  let from = client.conn.frames.length;
  h.room.tickSlow(h.clock.t);
  assert.equal(roomStatesSince(client, from).length, 0, 'no roomState while the flag stands');

  // The grid finishes: the next housekeeping pass flips the flag off exactly once.
  entry.grid.ready = true;
  from = client.conn.frames.length;
  h.room.tickSlow(h.clock.t);
  const flipped = roomStatesSince(client, from);
  assert.equal(flipped.length, 1, 'one roomState carries the flip');
  assert.equal(flipped[0].room.botsJoining, false, 'ready: no longer joining');
  h.drain();
  assert.equal(client.room.botsJoining, false);

  // And it stays off, quietly.
  from = client.conn.frames.length;
  h.room.tickSlow(h.clock.t);
  assert.equal(roomStatesSince(client, from).length, 0, 'the flip is a transition, not a stream');
});

test('botsJoining: false in the lobby, and false with no bots in the match', () => {
  const { bots } = warmingBots();
  const lobby = createHarness({ humans: 1, bots, start: false, settings: { botCount: 2 } });
  assert.equal(lobby.room.phase, 'lobby');
  assert.equal(lobby.room.getState().botsJoining, false, 'no match, no warm-up to announce');

  const solo = createHarness({ humans: 1, bots, settings: { botCount: 0 } });
  assert.equal(solo.room.phase, 'match');
  assert.equal(solo.room.getState().botsJoining, false, 'nobody is joining when there are no bots');
});
