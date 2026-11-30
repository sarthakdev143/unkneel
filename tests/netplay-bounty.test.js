// MOST WANTED on the client's game side (CONTRACT 6.4 "Bounty", 8.5): the `bounty` event keeps game.getMostWanted
// (also while loading), becomes EV.BOUNTY with the names and relations, and the local player's bounty is a score
// popup; a match joined late reads its holder off MatchInfo.bounty.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { createServerEvents } from '../client/src/game/serverEvents.js';
import { SCORE } from '../shared/constants.js';
import { createGame } from '../client/src/game/index.js';
import { connectClient, S2C } from '../client/src/game/dev/harness.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';

function stubGame() {
  const events = createEventBus();
  const seen = [];
  for (const name of [EV.BOUNTY, EV.SCORE_POPUP]) events.on(name, (p) => seen.push([name, { ...p }]));
  const names = { 1: 'Vasquez', 4: 'Marlow', 5: 'Brandt' };
  const g = {
    ctx: { input: { resetSlots() {} } },
    events,
    you: 1,
    match: { tags: [] },
    bounty: 0,
    isEnemy: (id) => id !== 1 && id !== 2,
    getPlayerName: (id) => names[id] || '',
    getRemoteView: () => null,
    remotes: { markDead() {} },
    counters: { kills: 0, deaths: 0, hitsDealt: 0, hitsTaken: 0 },
    local: { view: { x: 0, y: 1.6, z: 0 }, cur: { alive: true, downed: false } },
  };
  return { g, seen };
}
const snap = { tick: 10, time: 5000 };

test('the bounty event keeps the holder and reaches the bus with names and relations', () => {
  const { g, seen } = stubGame();
  const se = createServerEvents(g);
  se.handle({ type: 'bounty', id: 4, prev: 0, by: 0, score: 0 }, snap, true);
  assert.equal(g.bounty, 4);
  const [name, p] = seen[0];
  assert.equal(name, EV.BOUNTY);
  assert.deepEqual(
    { playerId: p.playerId, prevId: p.prevId, byId: p.byId, local: p.local, name: p.name, relation: p.relation, prevName: p.prevName, prevRelation: p.prevRelation },
    { playerId: 4, prevId: 0, byId: 0, local: false, name: 'Marlow', relation: 'hostile', prevName: '', prevRelation: '' },
  );
  assert.equal(seen.length, 1, 'no popup for a new holder');
});

test('the local player ending a bounty: its BOUNTY popup carries the bonus; someone else\'s does not', () => {
  const { g, seen } = stubGame();
  const se = createServerEvents(g);
  se.handle({ type: 'bounty', id: 0, prev: 4, by: 1, score: SCORE.BOUNTY }, snap, true);
  assert.equal(g.bounty, 0);
  const b = seen.find(([n]) => n === EV.BOUNTY)[1];
  assert.deepEqual([b.byName, b.byRelation, b.prevName, b.prevRelation], ['Vasquez', 'self', 'Marlow', 'hostile']);
  const pop = seen.find(([n]) => n === EV.SCORE_POPUP)[1];
  assert.deepEqual([pop.points, pop.label], [SCORE.BOUNTY, 'Bounty']);
  seen.length = 0;
  se.handle({ type: 'bounty', id: 0, prev: 1, by: 5, score: SCORE.BOUNTY }, snap, true);
  assert.equal(seen.filter(([n]) => n === EV.SCORE_POPUP).length, 0);
  assert.equal(seen[0][1].prevRelation, 'self', 'your own bounty ended');
});

test('while the app loads the holder is kept, the news is not presented', () => {
  const { g, seen } = stubGame();
  const se = createServerEvents(g);
  se.handle({ type: 'bounty', id: 5, prev: 0, by: 0, score: 0 }, snap, false);
  assert.equal(g.bounty, 5);
  assert.equal(seen.length, 0);
});

test('a match joined late knows its holder from MatchInfo.bounty; a new match without one has none', async () => {
  const mapDef = await loadMap('testrange');
  const c = connectClient({ createGame, world: createWorld(mapDef), mapDef, settleFrames: 10 });
  assert.equal(c.game.getMostWanted(), 0);
  const start = c.server.matchStart();
  c.link.push({ ...start, match: { ...start.match, matchId: start.match.matchId + 1, bounty: 2 } });
  c.run(5);
  assert.equal(c.game.getMatch().matchId, start.match.matchId + 1);
  assert.equal(c.game.getMostWanted(), 2, 'the holder from the message');
  c.link.push({ ...start, match: { ...start.match, matchId: start.match.matchId + 2 } });
  c.run(5);
  assert.equal(c.game.getMostWanted(), 0, 'an older server, or nobody: none');
  void S2C;
});
