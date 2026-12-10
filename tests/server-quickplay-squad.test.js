// Squad co-seating (CONTRACT 4.2): friends sharing a squad code stay together through
// Quick Play. A squad member prefers a public match that already holds a squad mate (or is flagged
// with the squad) over the closest-rated one; a first member's fresh room carries the flag so the
// rest land in it. The code rides on the connection (`conn.squad`) for the session, so PLAY AGAIN
// keeps it without the client re-sending it. An invalid code never seats, strands or errors anyone.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/roomManager.js';
import { fakeConn } from '../server/testkit.js';
import { initMaps } from '../shared/maps/index.js';
import { C2S, normalizeSquadCode, generateSquadCode, squadUrl, validateClientMessage } from '../shared/protocol.js';
import { PHASE, PREROUND_MS, TICK_MS } from '../shared/constants.js';
import { pickMatch } from '../server/accounts/rating.js';

before(async () => {
  await initMaps({ build: true });
});

const stubBots = {
  BOT_NAMES: Array.from({ length: 40 }, (_, i) => `Callsign${i + 1}`),
  prepareBots() {},
  createBotBrain: () => ({ think: () => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 }), onEvent() {}, dispose() {} }),
};

function world() {
  const clock = { t: 1000 };
  const manager = new RoomManager({ now: () => clock.t, bots: stubBots });
  return {
    manager,
    clock,
    pumpFor(ms) {
      for (let t = 0; t < ms; t += TICK_MS) {
        clock.t += TICK_MS;
        manager.pump(clock.t);
      }
    },
  };
}

const skill = (rating) => ({ matches: 3, rating });
const quick = (w, name, fields = {}) => {
  const conn = fakeConn();
  if (fields.rating) conn.skill = skill(fields.rating);
  w.manager.handle(conn, { t: C2S.QUICK_PLAY, name, mode: 'tdm', ...(fields.squad !== undefined ? { squad: fields.squad } : {}) });
  assert.ok(conn.roomCode, `${name}: seated (${conn.errors.map((e) => e.code).join()})`);
  return conn;
};

test('squad codes: normalised like room codes, generated from the same crypto path, linked', () => {
  assert.equal(normalizeSquadCode(' squad '), 'SQUAD');
  assert.equal(normalizeSquadCode('SQUAD'), 'SQUAD');
  assert.equal(normalizeSquadCode('!!!'), null);
  assert.equal(normalizeSquadCode('SQ'), null);
  assert.equal(normalizeSquadCode(42), null);
  assert.equal(normalizeSquadCode(undefined), null);
  assert.match(generateSquadCode(() => 0), /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5}$/);
  assert.equal(generateSquadCode(() => 0), 'AAAAA');
  assert.equal(squadUrl('https://unkneel.example', 'SQUAD'), 'https://unkneel.example/?squad=SQUAD');
  // On the wire: optional on quickPlay and playAgain, a string code when present.
  assert.equal(validateClientMessage({ t: 'quickPlay', name: 'A', squad: 'SQUAD' }), null);
  assert.equal(validateClientMessage({ t: 'quickPlay', name: 'A' }), null);
  assert.ok(validateClientMessage({ t: 'quickPlay', name: 'A', squad: '!!!' }), 'a malformed squad is refused');
  assert.ok(validateClientMessage({ t: 'quickPlay', name: 'A', squad: 7 }), 'a non-string squad is refused');
  assert.equal(validateClientMessage({ t: 'playAgain', name: 'A', squad: 'SQUAD' }), null);
  assert.ok(validateClientMessage({ t: 'playAgain', name: 'A', squad: '!!' }), 'playAgain carries the same check');
});

test('pickMatch: a squad match beats the closest-rated match; among squad matches the rating still decides', () => {
  const close = { avg: 1000, humans: 5 };
  const farSquad = { avg: 3000, humans: 1, squad: true };
  assert.equal(pickMatch([close, farSquad], 1000), 1, 'companionship over rating closeness');
  assert.equal(pickMatch([close, { avg: 3000, humans: 1, squad: true }, { avg: 1100, humans: 1, squad: true }], 1000), 2, 'the closer squad match');
  assert.equal(pickMatch([close, farSquad], null), 1, 'squad preference holds with no rating known');
  assert.equal(pickMatch([close, { avg: 3000, humans: 1 }], 1000), 0, 'no squad anywhere: the old rule');
});

test('two connections with the same squad code seat together in a fresh room', () => {
  const w = world();
  const a = quick(w, 'Alpha', { squad: 'SQUAD' });
  const b = quick(w, 'Bravo', { squad: 'SQUAD' });
  assert.equal(b.roomCode, a.roomCode, 'the second member lands in the first member\'s room');
  assert.equal(a.squad, 'SQUAD', 'the code is kept on the connection');
  assert.equal(b.squad, 'SQUAD');
  const room = w.manager.get(a.roomCode);
  assert.equal(room.squad, 'SQUAD', 'the fresh room is flagged with the squad');
  assert.equal(room.humanCount(), 2);
});

test('a squad member arriving later joins the mate\'s room over a closer-rated other room; a different squad does not', () => {
  const w = world();
  const a = quick(w, 'Far Mate', { squad: 'SQUAD', rating: 2000 });
  // A hosted public match at the joiner's own rating: the rating pick on its own.
  const host = fakeConn();
  host.skill = skill(1000);
  w.manager.handle(host, { t: C2S.CREATE_ROOM, name: 'Open Host', settings: { mapId: 'testrange', isPublic: true, botCount: 3, mode: 'tdm' } });
  w.manager.handle(host, { t: C2S.START_MATCH });
  const closeRoom = host.roomCode;
  assert.notEqual(closeRoom, a.roomCode);

  const late = quick(w, 'Late Mate', { squad: 'SQUAD', rating: 1000 });
  assert.equal(late.roomCode, a.roomCode, 'the mate\'s far room over the close stranger room');

  const other = quick(w, 'Other Squad', { squad: 'FGHJK', rating: 1000 });
  assert.equal(other.roomCode, closeRoom, 'a different squad takes the close match, never the mate\'s room');
  assert.notEqual(other.roomCode, a.roomCode);
});

test('playAgain keeps the squad: both mates reform in the room\'s next match, and a late mate finds them', () => {
  const w = world();
  const a = quick(w, 'Alpha', { squad: 'SQUAD' });
  const b = quick(w, 'Bravo', { squad: 'SQUAD' });
  const room = w.manager.get(a.roomCode);
  w.manager.handle(a, { t: C2S.LOADED });
  w.manager.handle(b, { t: C2S.LOADED });
  w.pumpFor(PREROUND_MS + 200);
  room.match.matchEndsAt = room.match.time + 50;
  w.pumpFor(300);
  assert.equal(room.match.phase, PHASE.POST);

  // No squad field on playAgain: the connection's code carries it.
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Alpha' });
  assert.equal(room.matchesPlayed, 2, 'the room\'s next match starts for its presser');
  w.manager.handle(b, { t: C2S.PLAY_AGAIN, name: 'Bravo' });
  assert.equal(b.roomCode, room.code, 'the second mate reforms in the same match');
  assert.equal(a.squad, 'SQUAD');
  assert.equal(b.squad, 'SQUAD');

  const late = quick(w, 'Late Mate', { squad: 'SQUAD' });
  assert.equal(late.roomCode, room.code, 'a squad mate still finds the reformed room');
});

test('an invalid squad code is ignored safely: the player still seats, with no squad', () => {
  const w = world();
  const a = quick(w, 'Alpha', { squad: 'SQUAD' });
  const bad = quick(w, 'Bad Code', { squad: '!!!' });
  assert.ok(bad.roomCode, 'seated anyway');
  assert.equal(bad.squad, null, 'no squad kept from garbage');
  const numeric = fakeConn();
  w.manager.handle(numeric, { t: C2S.QUICK_PLAY, name: 'Numeric', squad: 42 });
  assert.ok(numeric.roomCode, 'a numeric squad is ignored, not fatal');
  assert.equal(numeric.squad, null);
  assert.notEqual(a.squad, bad.squad);
});
