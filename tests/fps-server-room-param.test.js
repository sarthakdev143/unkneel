// `?room=` on the Worker's /ws route names a Durable Object, and every object
// carries its own connection caps and rate-limit buckets, so an unchecked name
// lets a caller mint fresh ones by the request (CRITIQUE §15.9, verify-15 N2).
// The Worker therefore holds the name to a bounded alphabet before idFromName.
// The real client sends no ?room= at all (fps-server/README.md: the socket plays
// in `main`); the observed values are `main`, `lagoon` (fps-server-drift.test.js)
// and the five-character ROOM_CODE_ALPHABET codes a share link carries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { roomName } from '../fps-server/src/index.js';

/** A worker env whose GAME_ROOM records every name it was asked to route to. */
function makeEnv() {
  const routed = [];
  return {
    routed,
    GAME_ROOM: {
      idFromName(name) { routed.push(name); return name; },
      get(id) { return { fetch: async () => new Response(`do:${id}`) }; },
    },
  };
}

test('a missing or empty ?room= keeps the default object', () => {
  assert.equal(roomName(null), 'main', 'no parameter: the default room, as before');
  assert.equal(roomName(''), 'main', 'an empty value: the default room, as `|| \'main\'` did');
});

test('the names this host is used with pass', () => {
  assert.equal(roomName('main'), 'main');
  assert.equal(roomName('lagoon'), 'lagoon', 'the drift test\'s room name');
  assert.equal(roomName('K7QXM'), 'k7qxm', 'a share-link code, folded to one object per name');
  assert.equal(roomName('k7qxm'), 'k7qxm', 'and its lower-case spelling is the same object');
  assert.equal(roomName('room_2-b'), 'room_2-b', 'underscore and hyphen stay usable for dev names');
  assert.equal(roomName('a'.repeat(32)), 'a'.repeat(32), 'the longest accepted name');
});

test('names that are not a bounded word are refused', () => {
  assert.equal(roomName('a'.repeat(33)), null, 'overlong');
  assert.equal(roomName('a'.repeat(4000)), null, 'far overlong');
  assert.equal(roomName('two words'), null, 'space');
  assert.equal(roomName('a/b'), null, 'slash');
  assert.equal(roomName('a.b'), null, 'dot');
  assert.equal(roomName('a\u0000b'), null, 'control character');
  assert.equal(roomName('r\u00e9sum\u00e9'), null, 'non-ASCII');
  assert.equal(roomName('%2e%2e'), null, 'a percent-encoded path fragment, as decoded by URLSearchParams');
  assert.equal(roomName('a\nb'), null, 'newline');
});

test('an invalid ?room= is answered 400 before any object is named', async () => {
  const env = makeEnv();
  const res = await worker.fetch(new Request('https://game.test/ws?room=not%20a%20room'), env);
  assert.equal(res.status, 400);
  assert.deepEqual(env.routed, [], 'idFromName was never reached, so no object was minted');
});

test('a valid ?room= routes to its object, and no parameter routes to main', async () => {
  const named = makeEnv();
  const res = await worker.fetch(new Request('https://game.test/ws?room=K7QXM'), named);
  assert.equal(await res.text(), 'do:k7qxm');
  assert.deepEqual(named.routed, ['k7qxm']);

  const plain = makeEnv();
  const res2 = await worker.fetch(new Request('https://game.test/ws'), plain);
  assert.equal(await res2.text(), 'do:main');
  assert.deepEqual(plain.routed, ['main']);
});
