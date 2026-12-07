// The round layer (CONTRACT 6.8): a match in the modes played in rounds is a series of rounds.
//
// Two clocks: the phase's clock (the round's while a round is live, the break's in the break)
// and the match's own clock (the room's time limit, armed once with the match's first round and
// running across the rounds and the breaks). The score a side holds is the rounds it has won, and
// the score limit counts them.
//
// A round ends when the mode says so: a wipe (one side left with nobody standing) ends it at once,
// or the round's clock runs out and the side with the more round score takes it (an equal score is
// a drawn round, and nobody scores it). The round is then scored and the break begins. The round
// number goes up when the next round OPENS: the number on the wire is the round in play, so the
// round that has just been fought is still the one the frames name.
//
// Every test here states a PROPERTY that holds under any seed: a bot's or a player's actions may
// differ from run to run, so nothing is pinned to a number fitted to one sample.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { C2S, decode, createSnapshotReader } from '../shared/protocol.js';
import {
  PHASE, PREROUND_MS, ROUND_MS, HEALTH_MAX, TEAM, ANNOUNCE, DEFAULT_TIME_LIMIT, LOAD_WAIT_MS, ROUND_MODES,
} from '../shared/constants.js';
import { tdm } from '../server/modes/tdm.js';
import { ffa } from '../server/modes/ffa.js';
import { gungame } from '../server/modes/gungame.js';
import { killconfirmed } from '../server/modes/killconfirmed.js';
import { rise } from '../server/modes/rise.js';
import { laststanding } from '../server/modes/laststanding.js';
import { chamber } from '../server/modes/chamber.js';

before(async () => {
  await initMaps({ build: true });
});

/** The pre-round and a little: the round is live. */
const LIVE_AFTER = PREROUND_MS / 1000 + 0.3;
/** One break and a little: the next round is live again. */
const NEXT_ROUND_AFTER = PREROUND_MS / 1000 + 0.3;

/**
 * A match in a mode played in rounds, live (unless `live: false`).
 * @param {object} extra @param {any} extra.settings the room settings patch
 * @param {number} extra.humans how many humans are in it
 */
function start(extra = {}) {
  const settings = { botCount: 0, timeLimit: DEFAULT_TIME_LIMIT, ...extra.settings };
  let h;
  try {
    h = createHarness({ humans: extra.humans ?? 2, settings });
  } catch (err) {
    assert.fail(`the room did not start: ${err.message}`);
  }
  if (extra.live !== false) {
    h.run(LIVE_AFTER);
    assert.equal(h.match.phase, PHASE.LIVE, 'the round is live');
  }
  return h;
}

/** The MatchPlayers of the match, in id order. */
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

/** The round number every snapshot the client has received carried, in order. */
function snapshotRounds(client) {
  const reader = createSnapshotReader();
  const out = [];
  for (const frame of client.conn.frames) {
    const msg = decode(frame, reader);
    if (msg && msg.t === 'snapshot') out.push(msg.snap.round);
  }
  return out;
}

/** The announce events a client has received, as { code, team, id }. */
function announces(client) {
  return client.events.filter((e) => e.type === 'announce').map((e) => ({ code: e.code, team: e.team, id: e.id }));
}

/** How many times the server said the match is live (once for every round that opened). */
function liveAnnounces(client) {
  return announces(client).filter((x) => x.code === ANNOUNCE.MATCH_LIVE).length;
}

test('a match in a round mode goes live with the round\'s clock and the match\'s own clock, and the round in play is round 1', () => {
  const h = start({ settings: { mode: 'tdm' } });
  const m = h.match;
  assert.equal(m.round, 1, 'the first round that opened is round 1');
  // The phase's clock is the round's: ROUND_MS from the moment the round went live.
  assert.ok(m.phaseEndsAt > m.time, 'the round\'s clock is running');
  assert.ok(m.phaseEndsAt - m.time <= ROUND_MS, 'it is at most a round long');
  assert.ok(m.phaseEndsAt - m.time > ROUND_MS - 1000, 'and it was armed in full when the round opened');
  // The match's own clock is the room's time limit, armed once with the match's first round.
  assert.ok(m.matchEndsAt > m.time, 'the match\'s clock is running');
  assert.ok(m.matchEndsAt - m.time <= m.settings.timeLimit * 60000, 'it is the time limit');
  assert.ok(m.matchEndsAt - m.time > m.settings.timeLimit * 60000 - 1000, 'and it was armed in full');
  // The two clocks are not the same clock: the round's ends long before the match's does.
  assert.ok(m.phaseEndsAt < m.matchEndsAt, 'the round\'s clock ends before the match\'s own');
});

test('before the first round opens there is no round: the frames carry 0', () => {
  const h = start({ settings: { mode: 'tdm' }, live: false });
  const m = h.match;
  assert.equal(m.phase, PHASE.LOADING, 'the match has not opened a round yet');
  assert.equal(m.round, 0, 'and it names no round');
  h.run(0.5);
  const rounds = snapshotRounds(h.clients[0]);
  assert.ok(rounds.length > 0, 'the client has snapshots');
  assert.ok(rounds.every((r) => r === 0), 'and every one of them carries no round');
});

test('a round that ends on its clock: the side with the more round score takes it, the score goes up by one, the break begins and every round score is cleared', () => {
  const h = start({ settings: { mode: 'tdm' } });
  const m = h.match;
  const [a, b] = players(h);
  const scoreBefore = m.teamScores.slice();
  const roundBefore = m.round;
  // The round's clock runs out with ALPHA ahead in the round's own score.
  a.roundScore = 2;
  b.roundScore = 1;
  m.phaseEndsAt = m.time - 1;
  h.tick();
  // The side with the more round score took the round.
  assert.equal(m.teamScores[0], scoreBefore[0] + 1, 'the winner\'s side has a round more');
  assert.equal(m.teamScores[1], scoreBefore[1], 'the other side has not');
  assert.equal(m.phase, PHASE.PREROUND, 'the break begins');
  // The round number waits for the next round to open: the number on the wire is the round in play.
  assert.equal(m.round, roundBefore, 'the round that was fought is still the one the frames name');
  // The break's clock is the pre-round's, re-armed. (A millisecond of slack: the clock is
  // arithmetically the pre-round's, and the floats carry a fraction over it.)
  assert.ok(m.phaseEndsAt > m.time, 'the break\'s clock is running');
  assert.ok(m.phaseEndsAt - m.time <= PREROUND_MS + 1, 'it is the break\'s clock');
  // The round's own score starts from nothing: every player is cleared.
  for (const p of players(h)) assert.equal(p.roundScore, 0, `${p.id} starts the next round from nothing`);
  // The match's own clock ran on through the round: it is not re-armed.
  const matchClock = m.matchEndsAt;
  h.tick();
  assert.equal(m.matchEndsAt, matchClock, 'the match\'s own clock keeps running across the rounds');
});

test('the next round opens with the next number: the round number goes up when a round opens, not when it is scored', () => {
  const h = start({ settings: { mode: 'tdm' } });
  const m = h.match;
  const client = h.clients[0];
  assert.equal(m.round, 1, 'the round in play is round 1');
  assert.equal(liveAnnounces(client), 1, 'the opening of the first round was announced');
  // The round ends and is scored: the number does not move yet.
  m.phaseEndsAt = m.time - 1;
  h.tick();
  assert.equal(m.phase, PHASE.PREROUND, 'the break begins');
  assert.equal(m.round, 1, 'the round that was fought is still the one the frames name');
  // The next round opens: its number goes up, and the server says it is live again.
  h.run(NEXT_ROUND_AFTER);
  assert.equal(m.phase, PHASE.LIVE, 'the next round is live');
  assert.equal(m.round, 2, 'and it is round 2');
  assert.equal(liveAnnounces(client), 2, 'every round that opens is announced');
  // The match's own clock ran on through the break and the round: it is still the one it was.
  assert.ok(m.matchEndsAt > m.time, 'the match\'s own clock is still running');
});

test('a drawn round: an equal round score at the clock gives the round to nobody, and the break still begins', () => {
  const h = start({ settings: { mode: 'tdm' } });
  const m = h.match;
  const [a, b] = players(h);
  const scoreBefore = m.teamScores.slice();
  a.roundScore = 1;
  b.roundScore = 1;
  m.phaseEndsAt = m.time - 1;
  h.tick();
  assert.deepEqual(m.teamScores, scoreBefore, 'nobody scores a drawn round');
  assert.equal(m.phase, PHASE.PREROUND, 'and the break still begins');
  for (const p of players(h)) assert.equal(p.roundScore, 0, 'the next round starts from nothing');
});

test('a wipe: one side left with no living player ends the round at once, and the side that is left takes it', () => {
  const h = start({ settings: { mode: 'tdm' } });
  const m = h.match;
  const [a, b] = players(h);
  const scoreBefore = m.teamScores.slice();
  const roundBefore = m.round;
  // BRAVO is wiped out: ALPHA still has somebody standing.
  die(m, b, a.id);
  h.tick();
  assert.equal(m.phase, PHASE.PREROUND, 'the round ends at once, not at its clock');
  assert.equal(m.teamScores[0], scoreBefore[0] + 1, 'the side that is left takes the round');
  assert.equal(m.teamScores[1], scoreBefore[1]);
  assert.equal(m.round, roundBefore, 'the round that was fought is still the one the frames name');
  // The break puts everyone back in the world: the round's dead do not wait for a respawn.
  for (const p of players(h)) {
    assert.equal(p.state.alive, true, `${p.id} is back in the world for the next round`);
    assert.equal(p.roundScore, 0, `${p.id} starts the next round from nothing`);
  }
});

test('a side whose player is still loading is absent, not wiped: the round is not lost to a player who has not shown up', () => {
  // Three humans: two of them load and fight, the third (BRAVO's only player) never loads, so it
  // has no body and is not in the fight.
  const h = createHarness({ humans: 3, settings: { mode: 'tdm', botCount: 0, timeLimit: DEFAULT_TIME_LIMIT }, start: false });
  h.clients[0].send(C2S.START_MATCH);
  h.clients[0].send(C2S.LOADED);
  h.clients[2].send(C2S.LOADED);
  h.run(LOAD_WAIT_MS / 1000 + PREROUND_MS / 1000 + 0.5);
  const m = h.match;
  assert.equal(m.phase, PHASE.LIVE, 'the round is live');
  const absent = h.player(h.clients[1]);
  assert.equal(absent.hasEntity, false, 'the player that never loaded has no body');
  // ALPHA's other player dies: BRAVO cannot be wiped, because it is absent and not dead.
  const [a, b, c] = players(h);
  die(m, c, a.id);
  h.tick();
  assert.equal(m.phase, PHASE.LIVE, 'the round goes on');
  assert.deepEqual(m.teamScores, [0, 0], 'and nobody takes it');
  assert.equal(m.round, 1, 'the round in play is still round 1');
});

test('the score a side holds is the rounds it has won, not its kills: a kill is the round\'s score', () => {
  const h = start({ settings: { mode: 'tdm' }, humans: 4 });
  const m = h.match;
  const [a, b] = players(h);
  const teams = players(h).map((p) => p.state.team);
  assert.equal(teams.filter((t) => t === teams[0]).length, 2, 'two a side');
  // One kill does not wipe a side, so no round is scored and the side's score does not move.
  die(m, b, a.id);
  h.tick();
  assert.deepEqual(m.teamScores, [0, 0], 'the kill does not score the side');
  assert.equal(a.roundScore, 1, 'the kill is the round\'s score');
});

test('the match ends when a side reaches the score limit, and the deciding round ends the match at once', () => {
  const h = start({ settings: { mode: 'tdm', scoreLimit: 3 } });
  const m = h.match;
  const [a, b] = players(h);
  const limit = m.settings.scoreLimit;
  // Take the round until ALPHA has the limit.
  for (let round = 0; round < limit; round++) {
    die(m, b, a.id);
    h.tick();
    assert.equal(m.teamScores[0], round + 1, `round ${round + 1} is ALPHA's`);
    if (round + 1 < limit) {
      h.run(NEXT_ROUND_AFTER);
      assert.equal(m.phase, PHASE.LIVE, `round ${round + 2} is live`);
    }
  }
  // The deciding round ends the match at once: there is no break nobody is going to play.
  assert.equal(m.phase, PHASE.POST, 'the match is over');
  assert.equal(m.result.reason, 'score');
  assert.equal(m.result.draw, false);
  assert.equal(m.result.winnerTeam, TEAM.ALPHA, 'the side that reached the limit took the match');
  assert.equal(m.result.winnerId, 0, 'a side takes it, not a player');
  assert.deepEqual(m.result.teamScores, [limit, 0], 'the result carries the rounds won');
});

test('the match\'s own clock: a match whose clock runs out ends with the side ahead in rounds taking it', () => {
  const h = start({ settings: { mode: 'tdm' } });
  const m = h.match;
  // ALPHA is ahead in the rounds won.
  m.teamScores[0] = 2;
  m.teamScores[1] = 1;
  m.matchEndsAt = m.time - 1;
  h.run(0.2);
  assert.equal(m.phase, PHASE.POST, 'the match is over');
  assert.equal(m.result.reason, 'time');
  assert.equal(m.result.draw, false);
  assert.equal(m.result.winnerTeam, TEAM.ALPHA, 'the side ahead in rounds takes it');
  assert.deepEqual(m.result.teamScores, [2, 1]);
});

test('a level score at the match\'s own clock is a draw', () => {
  const h = start({ settings: { mode: 'tdm' } });
  const m = h.match;
  m.teamScores[0] = 2;
  m.teamScores[1] = 2;
  m.matchEndsAt = m.time - 1;
  h.run(0.2);
  assert.equal(m.phase, PHASE.POST);
  assert.equal(m.result.reason, 'time');
  assert.equal(m.result.draw, true, 'nobody was ahead');
  assert.equal(m.result.winnerTeam, TEAM.NONE);
});

test('ONE_MINUTE is the match\'s last minute, not the round\'s', () => {
  const h = start({ settings: { mode: 'tdm' } });
  const m = h.match;
  const client = h.clients[0];
  // The round's clock is nearly out, the match's own clock is not.
  m.phaseEndsAt = m.time + 2000;
  m.matchEndsAt = m.time + 600000;
  h.run(2.5);
  assert.equal(announces(client).filter((x) => x.code === ANNOUNCE.ONE_MINUTE).length, 0,
    'the round ending is not the match\'s last minute');
  // The next round opens and the match's own clock is in its last minute.
  h.run(NEXT_ROUND_AFTER);
  assert.equal(m.phase, PHASE.LIVE, 'the next round is live');
  m.matchEndsAt = m.time + 59000;
  h.run(0.5);
  assert.ok(announces(client).some((x) => x.code === ANNOUNCE.ONE_MINUTE), 'the match\'s last minute is announced');
});

test('the frame carries the round in play: the number on the wire goes up when a round opens', () => {
  const h = start({ settings: { mode: 'tdm' } });
  const m = h.match;
  const client = h.clients[0];
  const before = snapshotRounds(client);
  assert.ok(before.length > 0, 'the client has snapshots');
  assert.equal(before.at(-1), 1, 'the newest frame carries the round in play');
  // The round is scored: the frames still name the round that was fought.
  const [a, b] = players(h);
  die(m, b, a.id);
  h.tick();
  h.run(0.3);
  const during = snapshotRounds(client).slice(before.length);
  assert.ok(during.length > 0, 'more snapshots arrived');
  assert.ok(during.every((r) => r === 1), 'the round that was fought is still the one the frames name');
  // The next round opens: the frames name it.
  h.run(NEXT_ROUND_AFTER);
  const after = snapshotRounds(client).slice(before.length);
  assert.ok(after.some((r) => r === 2), 'a frame carries the round in play');
  assert.equal(m.round, 2);
});

test('the server announces the round that was taken', () => {
  const h = start({ settings: { mode: 'tdm' } });
  const m = h.match;
  const [a, b] = players(h);
  const before = announces(h.clients[0]).length;
  die(m, b, a.id);
  h.tick();
  h.run(0.2);
  const said = announces(h.clients[0]).slice(before);
  const won = said.find((x) => x.code === ANNOUNCE.ROUND_WON);
  assert.ok(won, 'the round is announced');
  assert.equal(won.team, TEAM.ALPHA, 'and it names the side that took it');
});

test('free-for-all\'s own score is the rounds won, like Last Standing\'s', () => {
  const h = start({ settings: { mode: 'ffa' }, humans: 3 });
  const m = h.match;
  const [a, b, c] = players(h);
  // Two down: the one left standing takes the round at once.
  die(m, b, a.id);
  die(m, c, a.id);
  h.tick();
  assert.equal(m.phase, PHASE.PREROUND, 'the round ends the moment one operator is left standing');
  assert.equal(a.roundsWon, 1, 'the one left standing takes the round');
  assert.equal(m.mode.scoreOf(a), 1, 'the mode\'s score is the rounds won');
  assert.equal(m.teamScores[0], 1, 'and the header follows the leader');
});

test('a mode that is not played in rounds is untouched: no round, one live phase from the pre-round to the end, and the score is still the kills', () => {
  for (const mode of ['gungame', 'chamber']) {
    const h = start({ settings: { mode } });
    const m = h.match;
    assert.equal(m.round, 0, `${mode}: no round`);
    // One live phase: the phase's clock is the match's own clock, and it is not re-armed.
    assert.equal(m.phaseEndsAt, m.matchEndsAt, `${mode}: the clock is the match's own`);
    assert.ok(m.phaseEndsAt - m.time <= m.settings.timeLimit * 60000, `${mode}: the time limit`);
    // The score is still the kills.
    const [a, b] = players(h);
    die(m, b, a.id);
    h.run(0.2);
    assert.equal(m.teamScores[0], 1, `${mode}: the score is the kills`);
    assert.equal(m.phase, PHASE.LIVE, `${mode}: the match does not break into rounds`);
    assert.equal(m.round, 0, `${mode}: still no round`);
    // The frame says so too.
    assert.ok(snapshotRounds(h.clients[0]).every((r) => r === 0), `${mode}: the frame carries no round`);
  }
});

/**
 * Do the modes' own `rounds` flags and the shared list of round modes say the same thing?
 * @param {Record<string, boolean>} flags each mode's own flag
 * @param {string[]} list the shared list of round modes
 * @returns {string[]} the modes the two disagree about
 */
function disagreements(flags, list) {
  const out = [];
  for (const id of Object.keys(flags)) {
    if (!!flags[id] !== list.includes(id)) out.push(id);
  }
  for (const id of list) {
    if (!(id in flags)) out.push(id);
  }
  return out;
}

test('the modes that are played in rounds and the shared list of round modes are one truth', () => {
  const flags = Object.fromEntries(
    [tdm, ffa, gungame, killconfirmed, rise, laststanding, chamber].map((m) => [m.id, !!m.rounds]),
  );
  assert.deepEqual(disagreements(flags, ROUND_MODES), [], 'every mode agrees with the list');
  // The check catches a mode in the list that does not declare the rounds...
  assert.deepEqual(disagreements({ ...flags, tdm: false }, ROUND_MODES), ['tdm'],
    'a mode in the list that does not declare the rounds is caught');
  // ...and a mode that declares the rounds but is not in the list.
  assert.deepEqual(disagreements(flags, ROUND_MODES.filter((id) => id !== 'tdm')), ['tdm'],
    'a mode that declares the rounds but is not in the list is caught');
});
