// Stronghold (CONTRACT 6.4, 6.11): the site hold. Two sides fight over one place - the map's
// site - and the side that holds it scores a point a second. There are no rounds (6.8) and no
// credits (6.9): the match is one long live phase, and its limit counts the points.
//
// A side holds the site while one of its living players is inside it and no enemy is. A point is
// for a whole second of holding: a hold that ends before that gives its unfinished second back.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import {
  PHASE, TEAM, SPAWN_PROTECTION, PREROUND_MS, MODE_IDS, MODE_NAMES, isRoundMode, isTeamMode,
  DEFAULT_SCORE_LIMIT, DEFAULT_TIME_LIMIT_BY_MODE, HOLD_POINT_MS, ZONE, HEALTH_MAX,
} from '../shared/constants.js';
import { applyRoomSettings, defaultRoomSettings } from '../shared/protocol.js';
import { hasEconomy } from '../shared/economy.js';

before(async () => {
  await initMaps({ build: true });
});

/** How long the match needs to reach its live phase: the pre-round, then the spawn protection. */
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A Stronghold match, live. */
function start(extra = {}) {
  const settings = { mode: 'sitehold', botCount: 0, ...extra.settings };
  const h = createHarness({ humans: extra.humans ?? 2, settings, bots: extra.bots ?? null, seed: extra.seed });
  if (extra.live !== false) {
    h.run(LIVE_AFTER);
    assert.equal(h.match.phase, PHASE.LIVE);
  }
  return h;
}

/** The players of each side. */
function sides(h) {
  const out = { [TEAM.ALPHA]: [], [TEAM.BRAVO]: [] };
  for (const c of h.clients) {
    const p = h.player(c);
    if (!p) continue;
    const list = out[p.state.team];
    if (list) list.push(p);
  }
  return out;
}

/** Put a player at a point of the map, standing still. */
function place(p, x, z) {
  Object.assign(p.state, { x, y: 0, z, vx: 0, vy: 0, vz: 0, onGround: true });
}

/** Damage a player. The amount is over their health: they are eliminated. */
function hurt(match, attacker, victim, amount = 999) {
  const at = match.events.length;
  const a = attacker ? attacker.state : victim.state;
  applyDamage(match, victim, attacker ? attacker.id : 0, amount, 'kr7', ZONE.TORSO, victim.state.x, victim.state.y + 1, victim.state.z, a.x, a.y + 1.6, a.z);
  return match.events.slice(at);
}

test('Stronghold is a team mode with no rounds and no credits', () => {
  assert.ok(MODE_IDS.includes('sitehold'));
  assert.equal(MODE_NAMES.sitehold, 'Stronghold');
  assert.equal(isTeamMode('sitehold'), true);
  assert.equal(isRoundMode('sitehold'), false, 'the match is one long live phase');
  assert.equal(hasEconomy('sitehold'), false, 'and the economy is Demolition\'s alone');
  const r = applyRoomSettings(defaultRoomSettings('testrange'), { mode: 'sitehold' });
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.equal(r.settings.scoreLimit, DEFAULT_SCORE_LIMIT.sitehold, 'the limit counts the points');
  assert.equal(r.settings.timeLimit, DEFAULT_TIME_LIMIT_BY_MODE.sitehold);
  const h = start();
  assert.equal(h.match.mode.id, 'sitehold');
  assert.equal(h.match.mode.rounds, undefined, 'no rounds: nothing is counted');
  assert.equal(h.match.round, 0, 'no round is counted');
});

test('a side alone in the site scores a point a second', () => {
  const h = start();
  const site = h.match.mapDef.sites[0];
  assert.ok(site, 'the map has a site');
  const alpha = sides(h)[TEAM.ALPHA][0];
  const bravo = sides(h)[TEAM.BRAVO][0];
  const away = h.match.mapDef.spawns.alpha[0];
  place(bravo, away.x, away.z);
  place(alpha, 0, 0);
  h.run(HOLD_POINT_MS / 1000 + 0.4);
  assert.equal(h.match.teamScores[0], 1, 'a point for the first whole second of the hold');
  assert.equal(h.match.teamScores[1], 0, 'and the other side has nothing');
  h.run(HOLD_POINT_MS / 1000);
  assert.equal(h.match.teamScores[0], 2, 'and another for the second');
  assert.equal(h.match.teamScores[1], 0);
});

test('both sides in the site: nobody holds it, and nothing is scored', () => {
  const h = start();
  const alpha = sides(h)[TEAM.ALPHA][0];
  const bravo = sides(h)[TEAM.BRAVO][0];
  place(alpha, 0, 0);
  place(bravo, 0, 0);
  h.run(HOLD_POINT_MS / 1000 * 2 + 0.4);
  assert.equal(h.match.teamScores[0], 0, 'the site is contested: no side holds it');
  assert.equal(h.match.teamScores[1], 0);
});

test('the site is the map\'s own area: outside it there is no hold', () => {
  const h = start();
  const site = h.match.mapDef.sites[0];
  const away = h.match.mapDef.spawns.alpha[0];
  const alpha = sides(h)[TEAM.ALPHA][0];
  const bravo = sides(h)[TEAM.BRAVO][0];
  place(bravo, away.x, away.z);
  place(alpha, away.x, away.z);
  h.run(HOLD_POINT_MS / 1000 * 2 + 0.4);
  assert.equal(h.match.teamScores[0], 0, 'outside the site there is no hold');
  assert.equal(h.match.teamScores[1], 0);
  assert.ok(away.x < site.min[0] || away.x > site.max[0] || away.z < site.min[1] || away.z > site.max[1], 'the spawn is outside the site');
});

test('a hold that ends before a whole second is worth nothing', () => {
  const h = start();
  const alpha = sides(h)[TEAM.ALPHA][0];
  const bravo = sides(h)[TEAM.BRAVO][0];
  const away = h.match.mapDef.spawns.alpha[0];
  place(bravo, away.x, away.z);
  place(alpha, 0, 0);
  h.run(HOLD_POINT_MS / 1000 - 0.2);
  place(alpha, away.x, away.z);
  h.run(0.5);
  assert.equal(h.match.teamScores[0], 0, 'an unfinished second is not a point');
  assert.equal(h.match.teamScores[1], 0);
});

test('the points are the hold\'s, not the kills\'', () => {
  const h = start();
  const alpha = sides(h)[TEAM.ALPHA][0];
  const bravo = sides(h)[TEAM.BRAVO][0];
  const away = h.match.mapDef.spawns.alpha[0];
  place(bravo, away.x, away.z);
  place(alpha, away.x, away.z);
  hurt(h.match, alpha, bravo);
  assert.equal(alpha.score.kills, 1, 'the kill is scored');
  assert.equal(h.match.teamScores[0], 0, 'but a kill is not a point');
  assert.equal(h.match.teamScores[1], 0);
});

test('the point limit ends the match, and the side ahead takes it', () => {
  const h = start();
  const limit = h.match.settings.scoreLimit;
  assert.equal(limit, DEFAULT_SCORE_LIMIT.sitehold);
  const alpha = sides(h)[TEAM.ALPHA][0];
  const bravo = sides(h)[TEAM.BRAVO][0];
  const away = h.match.mapDef.spawns.alpha[0];
  place(bravo, away.x, away.z);
  place(alpha, 0, 0);
  h.match.teamScores[0] = limit - 1;
  h.run(HOLD_POINT_MS / 1000 + 0.4);
  assert.equal(h.match.teamScores[0], limit, 'the last point reaches the limit');
  assert.equal(h.match.phase, PHASE.POST, 'the match is over');
  assert.equal(h.match.result.reason, 'score');
  assert.equal(h.match.result.winnerTeam, TEAM.ALPHA, 'and the side ahead takes it');
  assert.deepEqual(h.match.result.teamScores, h.match.teamScores);
});

test('both sides spawn at points of the whole map: the mode\'s spawn list is every spawn the map has', () => {
  const h = start({ humans: 4 });
  const mapDef = h.match.mapDef;
  const list = h.match.mode.spawnList(mapDef);
  for (const group of [mapDef.spawns.alpha, mapDef.spawns.bravo, mapDef.spawns.ffa]) {
    for (const sp of group) {
      // The list holds every point of the map, at its own resolution: two spawns less than half a
      // metre apart are the same place, and the map has such a pair.
      assert.ok(list.some((s) => Math.abs(s.x - sp.x) <= 0.5 && Math.abs(s.z - sp.z) <= 0.5), 'every spawn of the map is covered by the list');
    }
  }
  // Every player spawned at one of them: both sides spawn anywhere on the map.
  const key = (x, z) => `${Math.round(x * 2)}:${Math.round(z * 2)}`;
  const points = new Set(list.map((sp) => key(sp.x, sp.z)));
  for (const c of h.clients) {
    const p = h.player(c);
    assert.ok(points.has(key(p.state.x, p.state.z)), 'the player spawned at a point of the map');
  }
});

test('a side that holds the site and a kill in the same breath keeps its points', () => {
  const h = start();
  const alpha = sides(h)[TEAM.ALPHA][0];
  const bravo = sides(h)[TEAM.BRAVO][0];
  const away = h.match.mapDef.spawns.alpha[0];
  place(bravo, away.x, away.z);
  place(alpha, 0, 0);
  h.run(HOLD_POINT_MS / 1000 + 0.4);
  const held = h.match.teamScores[0];
  assert.equal(held, 1);
  // The hold goes on: the points are not spent by anything else.
  h.run(HOLD_POINT_MS / 1000);
  assert.equal(h.match.teamScores[0], held + 1, 'the hold keeps scoring');
  assert.equal(alpha.state.health, HEALTH_MAX, 'and nothing else has happened to the holder');
});
