// The three team modes share one winner rule and one enemy test (CRITIQUE 3.23): Classic,
// Demolition and Stronghold differ in how score is earned, never in how a score-or-clock end is
// decided. One implementation in server/modes/teamMode.js, so a winner/scoring fix lands once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEAM } from '../shared/constants.js';
import { classic } from '../server/modes/classic.js';
import { demolition } from '../server/modes/demolition.js';
import { stronghold } from '../server/modes/stronghold.js';
import { teamWinner, teamIsEnemy } from '../server/modes/teamMode.js';

const match = (a, b, { limit = 50, endsAt = 0, time = 0 } = {}) => ({
  teamScores: [a, b],
  settings: { scoreLimit: limit },
  matchEndsAt: endsAt,
  time,
});

test('all three team modes use the shared teamWinner and teamIsEnemy', () => {
  for (const mode of [classic, demolition, stronghold]) {
    assert.equal(mode.getWinner, teamWinner, `${mode.id}: getWinner is teamWinner`);
    assert.equal(mode.isEnemy, teamIsEnemy, `${mode.id}: isEnemy is teamIsEnemy`);
  }
});

test('teamWinner: the score limit, then the clock, a level score a draw', () => {
  assert.deepEqual({ ...teamWinner(match(50, 30)) }, { done: true, reason: 'score', draw: false, winnerTeam: TEAM.ALPHA, winnerId: 0 });
  assert.deepEqual({ ...teamWinner(match(30, 50)) }, { done: true, reason: 'score', draw: false, winnerTeam: TEAM.BRAVO, winnerId: 0 });
  assert.deepEqual({ ...teamWinner(match(40, 40)) }, { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 });
  assert.deepEqual({ ...teamWinner(match(20, 20, { endsAt: 1000, time: 1000 })) }, { done: true, reason: 'time', draw: true, winnerTeam: TEAM.NONE, winnerId: 0 });
  assert.deepEqual({ ...teamWinner(match(10, 20, { endsAt: 1000, time: 1500 })) }, { done: true, reason: 'time', draw: false, winnerTeam: TEAM.BRAVO, winnerId: 0 });
  assert.equal(teamWinner(match(10, 20)).done, false, 'no limit reached and no clock: the match goes on');
});

test('teamIsEnemy: another player on the other side, never self or a teammate', () => {
  const a = { id: 1, team: TEAM.ALPHA };
  assert.equal(teamIsEnemy(a, { id: 2, team: TEAM.BRAVO }), true);
  assert.equal(teamIsEnemy(a, { id: 2, team: TEAM.ALPHA }), false);
  assert.equal(teamIsEnemy(a, a), false);
});
