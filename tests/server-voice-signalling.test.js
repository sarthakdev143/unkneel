// Team voice signalling (the current PROTOCOL_VERSION placeholder — renumbered at integration): the server relays WebRTC offer / answer /
// ice / leave frames between room teammates only, drops cross-team, unknown and
// bot targets silently, and refuses a team voice mesh past the 6-human cap.
// Browser media itself is not exercised here (no mic in CI): this pins the relay.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHarness } from '../server/testkit.js';
import { Connection, VOICE_LIMIT } from '../server/connection.js';
import { validateMessage } from '../server/validate.js';
import { initMaps } from '../shared/maps/index.js';
import { C2S, S2C, PROTOCOL_VERSION, validateClientMessage } from '../shared/protocol.js';
import { ERR, VOICE_PEER_CAP } from '../shared/constants.js';

before(async () => { await initMaps({ build: true }); });

const OFFER = { type: 'offer', sdp: 'v=0 o=- 1 1 IN IP4 127.0.0.1' };

function setup(humans = 4, settings = {}) {
  const h = createHarness({ humans, start: false, settings });
  const byTeam = new Map();
  for (const c of h.clients) {
    const rec = h.room.players.get(c.id);
    if (!byTeam.has(rec.team)) byTeam.set(rec.team, []);
    byTeam.get(rec.team).push(c);
  }
  const [a, b] = byTeam.get(1) || byTeam.get(0) || [];
  const enemy = (byTeam.get(2) || [])[0];
  return { h, a, b, enemy };
}
const voiceTo = (c) => c.conn.take().filter((m) => m && m.t === S2C.VOICE);

test('the voice protocol carries voice both ways and validates its shape', () => {
  assert.ok(PROTOCOL_VERSION >= 36, 'voice stacks on kit 35 and the ping/squad bumps; exact number assigned at integration');
  assert.equal(C2S.VOICE, 'voice');
  assert.equal(S2C.VOICE, 'voice');
  assert.equal(validateClientMessage({ t: 'voice', kind: 'offer', to: 2, data: OFFER }), null);
  assert.equal(validateClientMessage({ t: 'voice', kind: 'ice', to: 2, data: { candidate: 'candidate:1 1 udp 1 1.1.1.1 9 typ host' } }), null);
  assert.equal(validateClientMessage({ t: 'voice', kind: 'leave', to: 2 }), null);
  assert.ok(validateClientMessage({ t: 'voice', kind: 'bogus', to: 2, data: {} }));
  assert.ok(validateClientMessage({ t: 'voice', kind: 'offer', to: '2', data: OFFER }));
  assert.ok(validateClientMessage({ t: 'voice', kind: 'offer', to: 2, data: { type: 'answer', sdp: 'x' } }), 'offer data must be an offer');
  assert.ok(validateClientMessage({ t: 'voice', kind: 'answer', to: 2, data: { type: 'answer' } }), 'answer without sdp is malformed');
  assert.ok(validateClientMessage({ t: 'voice', kind: 'offer', to: 2, data: OFFER + '' }));
});

test('server-side voice validation bounds the data payload', () => {
  const big = { type: 'offer', sdp: 'x'.repeat(9000) };
  assert.ok(validateMessage({ t: typeof C2S.VOICE === 'string' ? C2S.VOICE : 'voice', kind: 'offer', to: 2, data: big }), 'oversized sdp refused');
  assert.ok(validateMessage({ t: 'voice', kind: 'ice', to: 2, data: { candidate: 'x'.repeat(9000) } }));
  assert.equal(validateMessage({ t: 'voice', kind: 'ice', to: 2, data: { candidate: null } }), null, 'end-of-candidates is legal');
});

test('a same-team offer is relayed with the sender named, and nothing reaches anyone else', () => {
  const { h, a, b, enemy } = setup();
  assert.ok(a && b && enemy, 'harness seated both teams');
  h.drain();
  a.send(C2S.VOICE, { kind: 'offer', to: b.id, data: OFFER });
  assert.deepEqual(voiceTo(b), [{ t: S2C.VOICE, from: a.id, kind: 'offer', data: OFFER }]);
  assert.deepEqual(voiceTo(enemy), []);
  assert.deepEqual(a.conn.errors, []);
});

test('cross-team signalling is refused to the sender and never relayed', () => {
  const { h, a, enemy } = setup();
  h.drain();
  a.send(C2S.VOICE, { kind: 'offer', to: enemy.id, data: OFFER });
  assert.deepEqual(voiceTo(enemy), []);
  assert.deepEqual(a.conn.errors.map((e) => e.code), [ERR.NOT_ALLOWED]);
});

test('unknown, self and bot targets are safe silent drops (no error, no relay, no throw)', () => {
  const { h, a } = setup();
  h.drain();
  const bot = [...h.room.players.values()].find((p) => p.isBot);
  a.send(C2S.VOICE, { kind: 'offer', to: 99, data: OFFER });
  a.send(C2S.VOICE, { kind: 'offer', to: a.id, data: OFFER });
  if (bot) a.send(C2S.VOICE, { kind: 'offer', to: bot.id, data: OFFER });
  assert.deepEqual(a.conn.errors, [], 'silent: a stale peer id is not an abuse signal');
});

test('leave always relays (cleanup), even across the speaker cap', () => {
  const { h, a, b } = setup(7, { mode: 'ffa' });
  h.drain();
  // Deathmatch shares team 0 and seats 7 humans: past the cap the mesh is refused.
  a.send(C2S.VOICE, { kind: 'offer', to: b.id, data: OFFER });
  assert.deepEqual(voiceTo(b), [], `cap ${VOICE_PEER_CAP} humans: offer refused`);
  assert.deepEqual(a.conn.errors.map((e) => e.code), [ERR.NOT_ALLOWED]);
  a.conn.errors.length = 0;
  a.send(C2S.VOICE, { kind: 'leave', to: b.id });
  assert.deepEqual(voiceTo(b), [{ t: S2C.VOICE, from: a.id, kind: 'leave', data: null }]);
});

test('the voice rate class is generous for ICE trickle but bounded', () => {
  assert.deepEqual([...VOICE_LIMIT], [100, 1000]);
  const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, send() {}, ping() {}, terminate() {}, close() {} });
  const conn = new Connection(ws, '', () => 5000);
  for (let i = 0; i < VOICE_LIMIT[0]; i++) assert.equal(conn.allow('voice', 5000), true, `ice #${i} passes`);
  assert.equal(conn.allow('voice', 5000), false, 'the 101st in the window is refused');
  assert.equal(conn.allow('voice', 5000 + VOICE_LIMIT[1]), true, 'the window slides open again');
});
