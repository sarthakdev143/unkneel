// server/bots/team.js (Tier 3 intel honesty): fire pings are gunfire — a bot only hunts
// a ping it could actually hear (within the firing weapon's loudness, as heard() models
// it); sighting call-outs stay radio-global, as a team's call-outs are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Board, bestLead } from '../server/bots/team.js';

const api = { isEnemy: (me, pid) => pid !== me };
const players = [{ id: 9, alive: true }];
const me = { x: 0, y: 0, z: 0 };

function setup() {
  const board = new Board({ zoneCount: 1 });
  const side = board.side('tdm', 1, 1);
  return { board, side };
}

test('team intel: a ping beyond the weapon loudness is not a lead; within it is', () => {
  const { board, side } = setup();
  board.ping(9, 80, 0, 0, 1000, 70);
  assert.equal(bestLead(board, side, api, players, 1, me, 1000, 2), null, '80 m away with a 70 m loudness: unheard');
  board.ping(9, 10, 0, 0, 1000, 70);
  const lead = bestLead(board, side, api, players, 1, me, 1000, 2);
  assert.ok(lead && lead.id === 9 && lead.x === 10, '10 m away: heard and hunted');
});

test('team intel: a ping with no loudness (unknown weapon) never becomes a lead', () => {
  const { board, side } = setup();
  board.ping(9, 5, 0, 0, 1000);
  assert.equal(bestLead(board, side, api, players, 1, me, 1000, 2), null, 'no loudness recorded: not treated as heard');
});

test('team intel: sighting call-outs stay global (radio), fresher ping within earshot wins', () => {
  const { board, side } = setup();
  side.callOut(9, 90, 0, 0, 1000);
  board.ping(9, 80, 0, 0, 1500, 70);
  const far = bestLead(board, side, api, players, 1, me, 1600, 2);
  assert.ok(far && far.x === 90, 'the call-out leads across the map; the unheard ping does not override it');
  board.ping(9, 20, 0, 0, 1600, 70);
  const near = bestLead(board, side, api, players, 1, me, 1600, 2);
  assert.ok(near && near.x === 20, 'a fresher ping inside earshot takes over');
});
