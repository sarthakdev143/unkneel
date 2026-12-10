// Classic and Deathmatch (CONTRACT 6.4, 6.8): the two matches the kills decide. Classic is
// ALPHA against BRAVO, six a side, and the score a side holds is the kills it has scored.
// Deathmatch is twelve operators with no sides at all, and the leader's kills are the score.
//
// Both are continuous: there are no rounds and no break, and neither has credits - the economy
// belongs to Demolition alone (6.9).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import {
  PHASE, TEAM, SPAWN_PROTECTION, PREROUND_MS, MODE_IDS, MODE_NAMES, isRoundMode, isTeamMode,
  DEFAULT_SCORE_LIMIT, SCORE_LIMITS, ZONE, HEALTH_MAX,
} from '../shared/constants.js';
import { applyRoomSettings, defaultRoomSettings } from '../shared/protocol.js';
import { hasEconomy } from '../shared/economy.js';

before(async () => {
  await initMaps({ build: true });
});

/** How long the match needs to reach its live phase: the pre-round, then the spawn protection. */
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A match in one of the two modes, live. */
function start(extra = {}) {
  const settings = { mode: 'tdm', botCount: 0, ...extra.settings };
  const h = createHarness({ humans: extra.humans ?? 2, settings, bots: extra.bots ?? null, seed: extra.seed });
  if (extra.live !== false) {
    h.run(LIVE_AFTER);
    assert.equal(h.match.phase, PHASE.LIVE);
  }
  return h;
}

/** Every player of the match, in the order they joined. */
function players(h) {
  return h.clients.map((c) => h.player(c)).filter(Boolean);
}

/** The players of each side (the two modes with sides). */
function sides(h) {
  const out = { [TEAM.ALPHA]: [], [TEAM.BRAVO]: [] };
  for (const p of players(h)) {
    const list = out[p.state.team];
    if (list) list.push(p);
  }
  return out;
}

/** Damage a player. The amount is over their health: they are eliminated. */
function hurt(match, attacker, victim, amount = 999) {
  const at = match.events.length;
  const a = attacker ? attacker.state : victim.state;
  applyDamage(match, victim, attacker ? attacker.id : 0, amount, 'kr7', ZONE.TORSO, victim.state.x, victim.state.y + 1, victim.state.z, a.x, a.y + 1.6, a.z);
  // Revive (34): a torso drop leaves them on their knees; finish them, as this helper intends a death.
  if (victim.state.downed) applyDamage(match, victim, attacker ? attacker.id : 0, amount, 'kr7', ZONE.TORSO, victim.state.x, victim.state.y + 1, victim.state.z, a.x, a.y + 1.6, a.z);
  return match.events.slice(at);
}

/** Put a player back on their feet: a test wants the next kill, not a wait for the respawn. */
function revive(p) {
  p.state.alive = true;
  p.state.downed = false;
  p.state.health = HEALTH_MAX;
  p.state.spawnProt = 0;
  p.bleedAt = 0;
  p.revivedThisLife = false;
}

test('Classic is a team mode with no rounds and no credits, and its limit counts kills', () => {
  assert.ok(MODE_IDS.includes('tdm'));
  assert.equal(MODE_NAMES.tdm, 'Classic');
  assert.equal(isTeamMode('tdm'), true);
  assert.equal(isRoundMode('tdm'), false, 'the match is continuous');
  assert.equal(hasEconomy('tdm'), false, 'and the economy is Demolition\'s alone');
  const r = applyRoomSettings(defaultRoomSettings('testrange'), { mode: 'tdm' });
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.equal(r.settings.scoreLimit, DEFAULT_SCORE_LIMIT.tdm, 'the limit counts kills');
  assert.deepEqual([...SCORE_LIMITS.tdm], [25, 50, 75, 100], 'and those are the limits it takes');
  const h = start();
  assert.equal(h.match.mode.id, 'tdm');
  assert.equal(h.match.mode.rounds, undefined, 'no rounds: nothing is counted');
  assert.equal(h.match.round, 0, 'no round is counted');
});

test('Classic: a kill is the side\'s score', () => {
  const h = start({ settings: { scoreLimit: 25 } });
  const [a, b] = sides(h)[TEAM.ALPHA].concat(sides(h)[TEAM.BRAVO]);
  assert.equal(h.match.teamScores[0], 0);
  hurt(h.match, a, b);
  assert.equal(a.score.kills, 1, 'the kill is the killer\'s');
  assert.equal(h.match.teamScores[a.state.team - 1], 1, 'and the side\'s score');
  assert.equal(h.match.teamScores[b.state.team - 1], 0, 'the other side has nothing');
});

test('Classic: the match ends when a side reaches the limit', () => {
  const h = start({ settings: { scoreLimit: 25 } });
  const [a, b] = sides(h)[TEAM.ALPHA].concat(sides(h)[TEAM.BRAVO]);
  const limit = h.match.settings.scoreLimit;
  for (let i = 0; i < limit; i++) {
    revive(b);
    hurt(h.match, a, b);
  }
  h.tick();
  assert.equal(h.match.teamScores[a.state.team - 1], limit, 'the side reached the limit');
  assert.equal(h.match.phase, PHASE.POST, 'the match is over');
  assert.equal(h.match.result.reason, 'score');
  assert.equal(h.match.result.winnerTeam, a.state.team, 'and the side ahead takes it');
  assert.deepEqual(h.match.result.teamScores, h.match.teamScores);
});

test('Deathmatch has no sides, and the limit counts the leader\'s kills', () => {
  assert.ok(MODE_IDS.includes('ffa'));
  assert.equal(MODE_NAMES.ffa, 'Deathmatch');
  assert.equal(isTeamMode('ffa'), false, 'everybody is on their own');
  assert.equal(isRoundMode('ffa'), false, 'the match is continuous');
  assert.equal(hasEconomy('ffa'), false, 'and the economy is Demolition\'s alone');
  const r = applyRoomSettings(defaultRoomSettings('testrange'), { mode: 'ffa' });
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.equal(r.settings.scoreLimit, DEFAULT_SCORE_LIMIT.ffa, 'the limit counts kills');
  assert.deepEqual([...SCORE_LIMITS.ffa], [15, 25, 35, 50], 'and those are the limits it takes');
  const h = start({ settings: { mode: 'ffa' } });
  assert.equal(h.match.mode.id, 'ffa');
  assert.equal(h.match.mode.hasTeams, false);
  for (const p of players(h)) assert.equal(p.state.team, TEAM.NONE, 'nobody is on a side');
});

test('Deathmatch: the score the header carries is the leader\'s kills', () => {
  const h = start({ settings: { mode: 'ffa', scoreLimit: 15 } });
  const [a, b] = players(h);
  assert.equal(h.match.teamScores[0], 0);
  hurt(h.match, a, b);
  assert.equal(a.score.kills, 1);
  assert.equal(h.match.teamScores[0], 1, 'the header carries the leader\'s kills');
  assert.equal(h.match.teamScores[1], 0, 'there is no second side');
  // The leader changes: the header follows whoever leads now.
  revive(b);
  hurt(h.match, b, a);
  assert.equal(b.score.kills, 1);
  assert.equal(h.match.teamScores[0], 1, 'a shared top score is the header\'s number too');
});

test('Deathmatch: the match ends when the leader reaches the limit, and it names its winner', () => {
  const h = start({ settings: { mode: 'ffa', scoreLimit: 15 } });
  const [a, b] = players(h);
  const limit = h.match.settings.scoreLimit;
  for (let i = 0; i < limit; i++) {
    revive(b);
    hurt(h.match, a, b);
  }
  h.tick();
  assert.equal(a.score.kills, limit, 'the leader reached the limit');
  assert.equal(h.match.phase, PHASE.POST, 'the match is over');
  assert.equal(h.match.result.reason, 'score');
  assert.equal(h.match.result.winnerId, a.id, 'and the winner is the player, not a side');
  assert.equal(h.match.result.winnerTeam, TEAM.NONE);
});

test('each side of Classic spawns at its own points of the map', () => {
  const h = start();
  const mapDef = h.match.mapDef;
  const key = (x, z) => `${Math.round(x * 2)}:${Math.round(z * 2)}`;
  const alpha = new Set(mapDef.spawns.alpha.map((sp) => key(sp.x, sp.z)));
  const bravo = new Set(mapDef.spawns.bravo.map((sp) => key(sp.x, sp.z)));
  for (const p of sides(h)[TEAM.ALPHA]) {
    assert.ok(alpha.has(key(p.state.x, p.state.z)), 'ALPHA spawned at an ALPHA point');
  }
  for (const p of sides(h)[TEAM.BRAVO]) {
    assert.ok(bravo.has(key(p.state.x, p.state.z)), 'BRAVO spawned at a BRAVO point');
  }
});

test('Deathmatch spawns everybody at the map\'s neutral points', () => {
  const h = start({ settings: { mode: 'ffa' } });
  const mapDef = h.match.mapDef;
  const key = (x, z) => `${Math.round(x * 2)}:${Math.round(z * 2)}`;
  const ffa = new Set(mapDef.spawns.ffa.map((sp) => key(sp.x, sp.z)));
  for (const p of players(h)) {
    assert.ok(ffa.has(key(p.state.x, p.state.z)), 'the player spawned at a neutral point');
  }
});
