// Lag-compensation rewind bound + anti-cheat enforcement (CONTRACT 6.4):
// a client's claimed render time may rewind at most its measured RTT plus
// the interpolation allowance, never the flat 300 ms; a kicked cheater is
// barred, removed and closed with the abuse code, not a retryable 1008.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAG_COMP_MAX_MS, WS_CLOSE } from '../shared/constants.js';
import { lagRewindMs, enforceAntiCheat } from '../server/matchPlayers.js';

const T = 100000;

test('lagcomp: rewind is bounded by measured RTT + allowance, capped at LAG_COMP_MAX_MS', () => {
  // Clean link (10 ms RTT): a claim 300 ms back clamps to RTT + 200.
  assert.equal(lagRewindMs(T - 300, T, 10), T - 210);
  // Slow link (150 ms RTT): the allowance exceeds the cap, cap governs.
  assert.equal(lagRewindMs(T - 300, T, 150), T - LAG_COMP_MAX_MS);
  // Unknown RTT (0, just joined): the plain allowance still binds.
  assert.equal(lagRewindMs(T - 300, T, 0), T - 200);
});

test('lagcomp: honest claims inside the bound pass through unchanged', () => {
  assert.equal(lagRewindMs(T - 120, T, 20), T - 120);
  assert.equal(lagRewindMs(T - 250, T, 200), T - 250);
  assert.equal(lagRewindMs(T, T, 10), T);
});

test('lagcomp: no clock sync (rt <= 0) and future rt mean no rewind', () => {
  assert.equal(lagRewindMs(0, T, 10), T);
  assert.equal(lagRewindMs(T + 5000, T, 10), T);
});

test('anticheat enforcement: flagged player is barred, removed and closed with the abuse code', () => {
  const calls = [];
  const conn = { id: 3, ip: '1.2.3.4', close: (code, why) => calls.push(['close', code, why]) };
  const match = {
    room: {
      log: (m) => calls.push(['log', m]),
      bars: { bar: (c, now) => calls.push(['bar', c === conn, now]) },
      now: () => 4242,
      removePlayer: (id, reason) => calls.push(['remove', id, reason]),
    },
  };
  const p = {
    id: 7,
    antiCheat: { score: 100, reason: 'aimbot-snap' },
    room: { name: 'cheater', conn },
  };
  assert.equal(enforceAntiCheat(match, p), true);
  assert.deepEqual(calls.map((c) => c[0]), ['log', 'bar', 'remove', 'close']);
  assert.deepEqual(calls[1], ['bar', true, 4242]);
  assert.deepEqual(calls[2], ['remove', 7, 'server']);
  assert.deepEqual(calls[3], ['close', WS_CLOSE.ABUSE, 'Anti-cheat']);
});

test('anticheat enforcement: below the kick score nothing happens', () => {
  const calls = [];
  const match = { room: { log: () => calls.push('log'), bars: { bar: () => calls.push('bar') }, now: () => 1, removePlayer: () => calls.push('remove') } };
  const p = { id: 7, antiCheat: { score: 99, reason: 'spinbot' }, room: { name: 'x', conn: { close: () => calls.push('close') } } };
  assert.equal(enforceAntiCheat(match, p), false);
  assert.deepEqual(calls, []);
});
