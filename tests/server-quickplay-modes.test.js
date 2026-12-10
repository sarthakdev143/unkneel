// Quick Play pools (CONTRACT 4.2, 2026-12-06): one pool per mode, so every mode the game has is one
// press from Home. A pool seats nobody in another mode's match, and a room it opens plays that mode
// with that mode's default score limit.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { validateMessage } from '../server/validate.js';
import { initMaps } from '../shared/maps/index.js';
import { QUICK_PLAY_MODES, MODE_IDS, DEFAULT_SCORE_LIMIT } from '../shared/constants.js';
import { C2S } from '../shared/protocol.js';

before(async () => {
  await initMaps({ build: true });
});

/** A connection the manager can seat. */
function conn(i) {
  return {
    id: 900 + i,
    ip: `10.0.0.${i + 1}`,
    name: '',
    roomCode: null,
    playerId: 0,
    rtt: 10,
    frames: [],
    errors: [],
    closed: 0,
    identity: null,
    sessionProfileId: 0,
    send(s) { this.frames.push(s); },
    sendMsg() {},
    error(code, message) { this.errors.push({ code, message }); },
    close() {},
  };
}

test('every mode is a Quick Play pool: none of them is hidden behind a room', () => {
  assert.deepEqual([...QUICK_PLAY_MODES].sort(), [...MODE_IDS].sort(), 'a pool per mode');
  for (const id of QUICK_PLAY_MODES) {
    assert.equal(validateMessage({ t: C2S.QUICK_PLAY, name: 'Good', mode: id }), null, `${id} is a pool`);
  }
  assert.ok(validateMessage({ t: C2S.QUICK_PLAY, name: 'Bad', mode: 'nope' }), 'a mode outside the pools is refused');
  assert.equal(validateMessage({ t: C2S.QUICK_PLAY, name: 'Good' }), null, 'no mode is Rise (an older client)');
  // The squad code (6.1, PROTOCOL 35): optional, a room-code-alphabet string when sent.
  assert.equal(validateMessage({ t: C2S.QUICK_PLAY, name: 'Good', squad: 'SQUAD' }), null, 'a squad code rides along');
  assert.ok(validateMessage({ t: C2S.QUICK_PLAY, name: 'Bad', squad: '!!!' }), 'a malformed squad is refused');
  assert.ok(validateMessage({ t: C2S.QUICK_PLAY, name: 'Bad', squad: 7 }), 'a non-string squad is refused');
});

test('a pool seats nobody in another mode\'s match, and the room it opens plays that mode', () => {
  const h = createHarness({ humans: 1, settings: { mode: 'tdm', isPublic: true, botCount: 0 } });
  h.run(0.1);
  const manager = h.manager;
  let n = 0;
  const mk = () => conn(n++);
  // Every mode's pool: the public Classic match for Classic, its own room for the rest.
  for (const id of QUICK_PLAY_MODES) {
    const c = mk();
    manager.handle(c, { t: C2S.QUICK_PLAY, name: 'Player', mode: id });
    assert.ok(c.roomCode, `${id}: ${c.errors.map((e) => e.code).join()}`);
    const room = manager.get(c.roomCode);
    if (id === 'tdm') {
      assert.equal(room, h.room, 'the Classic pool seats in the public Classic match');
      continue;
    }
    assert.notEqual(room, h.room, `${id}: never the public Classic match`);
    assert.equal(room.settings.mode, id, `${id}: the room plays that mode`);
    assert.equal(room.settings.scoreLimit, DEFAULT_SCORE_LIMIT[id], `${id}: with that mode's default limit`);
    assert.equal(room.match.mode.id, id);
  }
  // Two players of the same pool share a match; one of another pool never seats in it.
  const a = mk();
  manager.handle(a, { t: C2S.QUICK_PLAY, name: 'Alpha', mode: 'ffa' });
  assert.ok(a.roomCode, a.errors.map((e) => e.code).join());
  const b = mk();
  manager.handle(b, { t: C2S.QUICK_PLAY, name: 'Bravo', mode: 'ffa' });
  assert.equal(b.roomCode, a.roomCode, 'the same pool shares a match');
  const c2 = mk();
  manager.handle(c2, { t: C2S.QUICK_PLAY, name: 'Gamma', mode: 'sitehold' });
  assert.ok(c2.roomCode, c2.errors.map((e) => e.code).join());
  assert.notEqual(c2.roomCode, a.roomCode, 'another pool never seats in it');
});
