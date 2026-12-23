// tools/botclient.mjs: benign informational S2C pushes must not fail a probe run. The botclient
// never acts on profile/progress/challenge, the idle warning, spawn-swap/economy notices,
// a teammate's context ping, a voice relay or a vending ack, so each is accepted and ignored;
// an error/kicked message, an undecodable frame or an unknown type still fails it. (The
// Demolition bomb notices were never cold S2C messages — they ride the snapshot as events
// 24-31 — so they are not classified here at all.) The dispatcher lives inside createClient on
// a real socket, so this drives the classification its default case consults (isIgnoredS2C)
// with fake decoded frames — never a real connection, never the public server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S2C, encode, decode } from '../shared/protocol.js';
import { IGNORED_S2C, isIgnoredS2C } from '../tools/botclient.mjs';

/** The S2C types with an explicit case in botclient's switch (handle, or fail for ERROR/KICKED). */
const HANDLED = [
  S2C.WELCOME, S2C.ROOM_STATE, S2C.MATCH_START, S2C.SNAPSHOT, S2C.MATCH_END,
  S2C.CHAT, S2C.PONG, S2C.ERROR, S2C.KICKED,
];
/** The wire names of the ignored set, pinned so a constant/value drift cannot swap a type silently. */
const EXPECTED_IGNORED = [
  'profile', 'progress', 'challenge', 'idleWarning', 'spawnSwap', 'economy',
  'contextPing', 'voice', 'vendingResult',
];

test('every S2C type is classified exactly once: handled (9) or benign-ignored (9)', () => {
  assert.deepEqual([...IGNORED_S2C].sort(), [...EXPECTED_IGNORED].sort());
  assert.equal(IGNORED_S2C.size, 9);
  for (const t of HANDLED) assert.equal(IGNORED_S2C.has(t), false, `${t} is handled, not ignored`);
  // A future S2C type fails here until it is classified in the switch or the ignored set.
  assert.deepEqual(new Set([...HANDLED, ...IGNORED_S2C]), new Set(Object.values(S2C)));
});

test('spawnSwap/profile/progress frames (and every other benign push) are accepted and ignored', () => {
  const frames = [
    encode(S2C.SPAWN_SWAP, { ms: 5000 }),
    encode(S2C.PROFILE, { profile: {} }),
    encode(S2C.PROGRESS, { progress: {} }),
    encode(S2C.CHALLENGE, { tick: { id: 'x', progress: 1, target: 3, done: false } }),
    encode(S2C.IDLE_WARNING, { ms: 15000 }),
    encode(S2C.ECONOMY, { credits: 800 }),
    encode(S2C.CONTEXT_PING, { by: 2, name: 'Probe-2', x: 1, y: 2, z: 3, kind: 'point' }),
    encode(S2C.VOICE, { from: 2, kind: 'leave', data: null }),
    encode(S2C.VENDING_RESULT, { matchId: 'm', requestId: 'r', code: 'ok', granted: 'rifle', scrap: 0 }),
  ];
  for (const raw of frames) {
    const msg = decode(raw);
    assert.ok(msg, `frame decodes: ${raw}`);
    assert.equal(isIgnoredS2C(msg.t), true, `${msg.t} is ignored, not a protocol error`);
  }
  // No cold bomb notice exists: the bomb's notices are snapshot events (kinds 24-31), so a
  // cold frame naming one is unclassified and must fail the probe like any future type.
  for (const t of ['bombdrop', 'bombpickup', 'bombplant', 'bombplanted', 'bombdefuse', 'bombdefused', 'bombexplode']) {
    assert.equal(Object.values(S2C).includes(t), false, `${t} is not a cold S2C type`);
    assert.equal(isIgnoredS2C(decode(encode(t, { by: 1, x: 1, y: 2, z: 3, endsAt: 1 })).t), false, `${t} is not ignored`);
  }
});

test('error/kicked, unknown types and undecodable frames still fail the run', () => {
  const err = decode(encode(S2C.ERROR, { code: 'BAD_MESSAGE', message: 'nope' }));
  assert.equal(err.t, S2C.ERROR);
  assert.equal(isIgnoredS2C(err.t), false, 'error is not ignored (the switch fails on it)');
  const kicked = decode(encode(S2C.KICKED, { reason: 'host' }));
  assert.equal(isIgnoredS2C(kicked.t), false, 'kicked is not ignored (the switch fails on it)');
  const unknown = decode(encode('aFutureType', { x: 1 }));
  assert.equal(isIgnoredS2C(unknown.t), false, 'an unclassified type is not ignored (the switch fails on it)');
  assert.equal(decode('{{{not json'), null, 'an undecodable frame still decodes to null and fails');
});
