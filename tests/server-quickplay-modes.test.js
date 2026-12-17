// Quick Play pools (CONTRACT 4.2, 2026-12-06): one pool per mode, so every mode the game has is one
// press from Home. A pool seats nobody in another mode's match, and a room it opens plays that mode
// with that mode's default score limit.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { validateMessage } from '../server/validate.js';
import { initMaps } from '../shared/maps/index.js';
import { QUICK_PLAY_MODES, MODE_IDS, DEFAULT_SCORE_LIMIT, DEFAULT_TIME_LIMIT_BY_MODE, TEAM } from '../shared/constants.js';
import { C2S } from '../shared/protocol.js';
import { selectableMaps, defaultMapId } from '../shared/maps/index.js';
import { RoomManager } from '../server/roomManager.js';
import { createMapBag } from '../server/mapBag.js';
import { classic } from '../server/modes/classic.js';
import { demolition } from '../server/modes/demolition.js';
import { stronghold } from '../server/modes/stronghold.js';

// Graveyard is a pool now: its rooms need the server gate open, as in server-zombies.test.js.
process.env.ENABLE_GRAVEYARD = '1';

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

test('every mode is a Quick Play pool, Graveyard included (the server env gate still refuses its rooms when disabled)', () => {
  assert.deepEqual([...QUICK_PLAY_MODES].sort(), ['bomb', 'ffa', 'sitehold', 'tdm', 'zombies'], 'a pool per mode');
  assert.ok(MODE_IDS.includes('zombies') && QUICK_PLAY_MODES.includes('zombies'), 'zombies is a Quick Play pool');
  assert.equal(validateMessage({ t: C2S.QUICK_PLAY, name: 'Good', mode: 'zombies' }), null, 'a zombies quickPlay validates (room creation still checks ENABLE_GRAVEYARD)');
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
    assert.equal(room.settings.timeLimit, DEFAULT_TIME_LIMIT_BY_MODE[id], `${id}: with that mode's default clock`);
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

test('Graveyard Quick Play opens on the graveyard map, private, botless and open-ended', () => {
  const h = createHarness({ humans: 1, settings: { mode: 'tdm', isPublic: true, botCount: 0 } });
  h.run(0.1);
  const c = conn(120);
  h.manager.handle(c, { t: C2S.QUICK_PLAY, name: 'Survivor', mode: 'zombies' });
  assert.ok(c.roomCode, c.errors.map((e) => e.code).join());
  const room = h.manager.get(c.roomCode);
  assert.equal(room.settings.mode, 'zombies');
  assert.equal(room.settings.mapId, 'graveyard', 'Graveyard Quick Play resolves its one map, never a competitive draw');
  assert.equal(room.settings.isPublic, false, 'Graveyard is a private room mode');
  assert.equal(room.settings.botCount, 0, 'Graveyard has no bots');
  assert.equal(room.settings.scoreLimit, 0);
  assert.equal(room.settings.timeLimit, 0);
  assert.equal(room.match.mode.id, 'zombies');
});

test('a Graveyard Quick Play room spends no competitive map draw', () => {
  const h = createHarness({ humans: 1, settings: { mode: 'tdm', isPublic: true, botCount: 0 } });
  let n = 0;
  const c = conn(n++);
  h.manager.handle(c, { t: C2S.QUICK_PLAY, name: 'Survivor', mode: 'zombies' });
  assert.ok(c.roomCode, c.errors.map((e) => e.code).join());
  assert.equal(h.manager.get(c.roomCode).settings.mapId, 'graveyard');
  const expected = selectableMaps().map((m) => m.id);
  const dealt = [];
  for (let i = 0; i < expected.length; i++) {
    const p = conn(n++);
    const room = h.manager._openQuickRoom(p, `Player ${i}`, undefined, '', false, 'tdm');
    assert.ok(room, `competitive room ${i}: ${p.errors.map((e) => e.code).join()}`);
    dealt.push(room.settings.mapId);
  }
  assert.equal(new Set(dealt).size, expected.length, 'seven distinct maps over seven competitive rooms');
  assert.deepEqual([...dealt].sort(), [...expected].sort(), 'one of every competitive map, none burned by Graveyard');
});

test('a newcomer who picks a mode plays that mode guided, not a forced Classic', () => {
  const h = createHarness({ humans: 1, settings: { mode: 'tdm', isPublic: true, botCount: 0 } });
  h.run(0.1);
  const c = conn(99);
  c.skill = { matches: 0 };
  h.manager.handle(c, { t: C2S.QUICK_PLAY, name: 'Newbie', mode: 'bomb' });
  assert.ok(c.roomCode, c.errors.map((e) => e.code).join());
  const room = h.manager.get(c.roomCode);
  assert.equal(room.settings.mode, 'bomb', 'the mode asked for is honoured for a newcomer');
  assert.equal(room.match.mode.id, 'bomb');
  assert.equal(room.match.guided, true, 'still the guided first match: own room, recruit bots');
  const bots = [...room.match.players.values()].filter((p) => p.brain);
  assert.ok(bots.length > 0 && bots.every((p) => p.botDifficulty === 'recruit'), 'recruit bots only');
});

test('Quick Play deals every competitive map once per shuffled cycle and avoids an immediate repeat', () => {
  const expected = selectableMaps().map((m) => m.id);
  const manager = new RoomManager({ random: () => 0.42 });
  const dealt = Array.from({ length: expected.length }, () => manager._quickPlayMap());
  assert.notEqual(dealt[0], defaultMapId(), 'the cycle starts at a shuffled position, not always Drydock');
  assert.deepEqual([...dealt].sort(), [...expected].sort(), 'one of each map, including maps after Drydock');
  assert.equal(new Set(dealt).size, expected.length);
  const previous = dealt.at(-1);
  const next = manager._quickPlayMap(previous);
  assert.notEqual(next, previous, 'the map just played is not dealt again');
});

test('a map put back mid-cycle is not the next draw and stays in the same cycle', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const bag = createMapBag(() => 0.42, () => ids);
  const first = bag.draw();
  bag.putBack(first);
  const cycle = [bag.draw()];
  assert.notEqual(cycle[0], first, 'a returned map is not next');
  for (let i = 1; i < ids.length; i++) cycle.push(bag.draw());
  assert.deepEqual([...cycle].sort(), [...ids].sort(), 'one of each map in the cycle');
});

test('putting back the last map of a cycle does not make it next', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const bag = createMapBag(() => 0.42, () => ids);
  const cycle = ids.map(() => bag.draw());
  const last = cycle.at(-1);
  bag.putBack(last);
  const nextCycle = [bag.draw()];
  assert.notEqual(nextCycle[0], last, 'a failed last draw is not dealt again immediately');
  for (let i = 1; i < ids.length; i++) nextCycle.push(bag.draw());
  assert.deepEqual([...nextCycle].sort(), [...ids].sort(), 'the next cycle still has every map once');
});

test('putBack ignores an unknown or already-undealt map', () => {
  const ids = ['a', 'b', 'c'];
  const bag = createMapBag(() => 0.42, () => ids);
  const first = bag.draw();
  bag.putBack('nope');
  bag.putBack(first);
  bag.putBack(first);
  const cycle = ids.map(() => bag.draw());
  assert.deepEqual([...cycle].sort(), [...ids].sort(), 'no duplicate or bogus map enters the bag');
});

test('a tied human team assignment is an injected 50/50 toss in every team mode', () => {
  for (const random of [0, 0.499999, 0.5, 0.999999]) {
    const room = { players: new Map(), match: null, manager: { random: () => random } };
    const player = { isBot: false, onSummary: false };
    const expected = random < 0.5 ? TEAM.ALPHA : TEAM.BRAVO;
    for (const mode of [classic, demolition, stronghold]) assert.equal(mode.assignTeam(room, player), expected, `${mode.id} at ${random}`);
  }
  const room = { players: new Map([[1, { team: TEAM.ALPHA, isBot: false }], [2, { team: TEAM.ALPHA, isBot: false }]]), match: null, manager: { random: () => { throw new Error('not a tie'); } } };
  for (const mode of [classic, demolition, stronghold]) assert.equal(mode.assignTeam(room, { isBot: false }), TEAM.BRAVO, `${mode.id} still balances population first`);
});
