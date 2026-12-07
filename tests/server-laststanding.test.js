// Last Standing (CONTRACT 6.4): a free-for-all played in rounds.
//
// A round opens with everyone alive and respawned. An operator who dies inside it is out of that
// round (no respawn until the next one). When only one operator is still standing the round is
// over and that one takes it: a round won. A round nobody survived is drawn and nobody scores it.
// The next round opens in the pre-round with everyone back in the world. The score of the match is
// the rounds won (the kills of a round are kills, never the score), and the first operator to the
// round limit wins the match.
//
// Kills below are fabricated with applyDamage, as the other mode tests do.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import {
  PHASE, HEALTH_MAX, PREROUND_MS, ROUND_MS, SPAWN_PROTECTION, RESPAWN_DELAY,
  MODE_IDS, QUICK_PLAY_MODES, MODE_NAMES, SCORE_LIMITS, DEFAULT_SCORE_LIMIT, isTeamMode,
} from '../shared/constants.js';
import { applyRoomSettings, defaultRoomSettings } from '../shared/protocol.js';
import { modeBrief, modeName, rulesLine, matchGoal, reasonLabel } from '../client/src/ui/shell/model.js';

before(async () => {
  await initMaps({ build: true });
});

/** The pre-round and the spawn protection, and a little: the round is live. */
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
/** One pre-round and a little: the next round is live again. */
const NEXT_ROUND_AFTER = PREROUND_MS / 1000 + 0.2;

/** A match in Last Standing, live (unless `live: false`). */
function start(extra = {}) {
  const settings = { mode: 'laststanding', botCount: 0, timeLimit: 10, scoreLimit: 3, ...extra.settings };
  let h;
  try {
    h = createHarness({ humans: extra.humans ?? 3, settings });
  } catch (err) {
    assert.fail(`the last standing room did not start: ${err.message}`);
  }
  if (extra.live !== false) {
    h.run(LIVE_AFTER);
    assert.equal(h.match.phase, PHASE.LIVE, 'the round is live');
    assert.equal(h.match.mode.id, 'laststanding');
  }
  return h;
}

/** The operators of the match, in id order. */
function players(h) {
  return h.clients.map((c) => h.player(c));
}

/** The world takes `victim` (no credit to anybody). */
function dieWorld(match, victim) {
  victim.state.alive = true;
  victim.state.health = HEALTH_MAX;
  victim.state.spawnProt = 0;
  applyDamage(match, victim, 0, 400, 'world', 0,
    victim.state.x, victim.state.y + 1, victim.state.z,
    victim.state.x, victim.state.y + 1.6, victim.state.z);
}

/** Kill `victim` (the kill is fabricated, as the other mode tests do). */
function die(match, victim, attackerId) {
  victim.state.alive = true;
  victim.state.health = HEALTH_MAX;
  victim.state.spawnProt = 0;
  applyDamage(match, victim, attackerId, 400, 'p9', 0,
    victim.state.x, victim.state.y + 1, victim.state.z,
    victim.state.x, victim.state.y + 1.6, victim.state.z);
}

test('last standing is a free-for-all whose score limit is 3, 5 or 7 rounds', () => {
  assert.ok(MODE_IDS.includes('laststanding'), 'it is a mode of the game');
  assert.ok(QUICK_PLAY_MODES.includes('laststanding'), 'and a Quick Play pool of its own');
  assert.equal(MODE_NAMES.laststanding, 'Last Standing');
  assert.equal(isTeamMode('laststanding'), false, 'every operator is on their own');
  assert.deepEqual([...SCORE_LIMITS.laststanding], [3, 5, 7]);
  assert.equal(DEFAULT_SCORE_LIMIT.laststanding, 3);
  const result = applyRoomSettings(defaultRoomSettings('testrange'), { mode: 'laststanding' });
  assert.equal(result.ok, true, result.ok ? '' : result.error);
  assert.equal(result.settings.mode, 'laststanding');
  assert.equal(result.settings.scoreLimit, 3, 'with the default limit of that mode');
  for (const n of [3, 5, 7]) {
    const allowed = applyRoomSettings(result.settings, { scoreLimit: n });
    assert.equal(allowed.ok, true, allowed.ok ? '' : allowed.error);
  }
  assert.equal(applyRoomSettings(result.settings, { scoreLimit: 10 }).ok, false, 'no other limit');
});

test('the lobby names Last Standing and says it is won in rounds', () => {
  assert.equal(modeName('laststanding'), 'Last Standing');
  assert.equal(rulesLine('laststanding', 3, 10), 'First to 3 rounds  /  10 minute limit');
  assert.equal(matchGoal('laststanding', 3), 'First to 3 rounds');
  assert.equal(reasonLabel('score', 'laststanding'), 'Round limit reached');
  assert.match(modeBrief('laststanding'), /round/i, 'the brief says what a round is');
  assert.match(modeBrief('laststanding'), /Every operator for themselves/, 'and that there are no sides');
});

test('a round ends the moment one operator is left standing, and that one takes it', () => {
  const h = start();
  const [a, b, c] = players(h);
  assert.equal(h.match.teamScores[0], 0, 'no rounds won before the first');
  die(h.match, b, a.id);
  h.tick();
  assert.equal(h.match.phase, PHASE.LIVE, 'two are still standing: the round goes on');
  assert.equal(a.roundsWon, 0, 'and nobody has taken it');
  die(h.match, c, a.id);
  h.tick();
  assert.equal(a.roundsWon, 1, 'the one still standing takes the round');
  assert.equal(b.roundsWon, 0);
  assert.equal(c.roundsWon, 0);
  assert.equal(h.match.teamScores[0], 1, 'the header follows the leader');
  assert.equal(h.match.phase, PHASE.PREROUND, 'and the next round opens in the pre-round');
});

test("a round's kills are kills: the score of the match is the rounds won", () => {
  const h = start();
  const [a, b, c] = players(h);
  die(h.match, b, a.id);
  die(h.match, c, a.id);
  h.tick();
  assert.equal(a.score.kills, 2, 'the kills are on the board');
  assert.equal(a.roundsWon, 1, 'and the round is what the match counts');
  // The score row the client reads carries the rounds won in its Score column.
  h.run(0.2);
  const row = h.clients.map((c) => c.scores).find((rows) => rows && rows.some((r) => r.id === a.id)).find((r) => r.id === a.id);
  assert.equal(row.score, 1, 'the score column of the board is the rounds won');
  assert.equal(row.kills, 2, 'and the K column is still the kills');
});

test('nobody respawns inside a round: the dead wait for the next one', () => {
  const h = start();
  const [a, b, c] = players(h);
  die(h.match, b, a.id);
  h.tick();
  assert.equal(h.match.phase, PHASE.LIVE, 'the round is still on');
  assert.equal(b.state.alive, false, 'the dead one is out');
  assert.equal(b.eliminated, true, 'and out for the round');
  h.run(RESPAWN_DELAY + 1);
  assert.equal(b.state.alive, false, 'the dead wait for the next round');
  assert.equal(a.roundsWon, 0, 'and the round has not been taken');
  assert.equal(h.match.phase, PHASE.LIVE, 'the round goes on');
});

test('the next round opens in the pre-round with everyone back in the world, full', () => {
  const h = start();
  const [a, b, c] = players(h);
  const matchClock = h.match.matchEndsAt;
  die(h.match, b, a.id);
  die(h.match, c, a.id);
  h.tick();
  assert.equal(h.match.phase, PHASE.PREROUND);
  for (const p of players(h)) {
    assert.equal(p.state.alive, true, `${p.id} is back in the world`);
    assert.equal(p.state.health, HEALTH_MAX, `${p.id} is full`);
    assert.equal(p.eliminated, false, `${p.id} is in the round again`);
  }
  assert.ok(h.match.phaseEndsAt > h.match.time, 'the pre-round clock is running');
  assert.ok(h.match.phaseEndsAt <= h.match.time + PREROUND_MS, 'and it is the pre-round clock');
  // The match's own clock ran on through the round: it is not re-armed (6.8).
  assert.equal(h.match.matchEndsAt, matchClock, "the match's own clock ran on through the round");
  h.run(NEXT_ROUND_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE, 'the next round is live');
  // The phase's clock is the round's now (6.8): ROUND_MS from the moment the round opened.
  assert.ok(h.match.phaseEndsAt > h.match.time, "the round's clock is running");
  assert.ok(h.match.phaseEndsAt <= h.match.time + ROUND_MS, 'it is at most a round long');
});

test('a round nobody survived is drawn: nobody scores it and the next round opens', () => {
  const h = start();
  const [a, b, c] = players(h);
  die(h.match, b, a.id);
  die(h.match, c, a.id);
  dieWorld(h.match, a);
  h.tick();
  assert.equal(a.roundsWon, 0, 'a drawn round scores nothing');
  assert.equal(b.roundsWon, 0);
  assert.equal(c.roundsWon, 0);
  assert.equal(h.match.teamScores[0], 0);
  assert.equal(h.match.phase, PHASE.PREROUND, 'and the next round opens');
});

test('the first operator to the round limit wins the match', () => {
  const h = start({ settings: { scoreLimit: 3 } });
  const [a, b, c] = players(h);
  for (let round = 0; round < 3; round++) {
    const [x, y, z] = players(h);
    die(h.match, y, x.id);
    die(h.match, z, x.id);
    h.tick();
    assert.equal(x.roundsWon, round + 1, `round ${round + 1} is taken`);
    if (round < 2) {
      h.run(NEXT_ROUND_AFTER);
      assert.equal(h.match.phase, PHASE.LIVE, `round ${round + 2} is live`);
    }
  }
  h.run(0.2);
  assert.equal(h.match.phase, PHASE.POST, 'the match is over');
  assert.equal(h.match.result.reason, 'score');
  assert.equal(h.match.result.draw, false);
  assert.equal(h.match.result.winnerId, a.id, 'the operator with the rounds won took the match');
  assert.equal(h.match.result.winnerTeam, 0, 'and there is no winning side');
});

test('the time limit ends the match: the operator with the most rounds won takes it', () => {
  const h = start();
  const [a, b, c] = players(h);
  die(h.match, b, a.id);
  die(h.match, c, a.id);
  h.tick();
  // The match's own clock runs out (the beat between the rounds does not hold the match back).
  h.match.matchEndsAt = h.match.time - 1;
  h.run(0.2);
  assert.equal(h.match.phase, PHASE.POST);
  assert.equal(h.match.result.reason, 'time');
  assert.equal(h.match.result.draw, false);
  assert.equal(h.match.result.winnerId, a.id, 'the one with the round took it');
});

test('the time limit with nobody on a round is a draw', () => {
  const h = start();
  h.match.matchEndsAt = h.match.time - 1;
  h.run(0.2);
  assert.equal(h.match.phase, PHASE.POST);
  assert.equal(h.match.result.reason, 'time');
  assert.equal(h.match.result.draw, true, 'nobody won a round: nobody won the match');
  assert.equal(h.match.result.winnerId, 0);
});
