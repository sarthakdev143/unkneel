// Kill Confirmed: Alpha against Bravo. A death drops a dog tag. An enemy
// confirm scores the killer's team; a teammate deny scores nothing. The server
// owns the tags (CONTRACT 6.1). Kills below are fabricated with applyDamage.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { buildMatchReport } from '../server/matchReport.js';
import { XP, scoreMatch, utcDay } from '../server/accounts/rules.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, TEAM, HEALTH_MAX, PREROUND_MS, SPAWN_PROTECTION, SCORE } from '../shared/constants.js';
import { applyRoomSettings, defaultRoomSettings, EVENT_CODES, PROTOCOL_VERSION } from '../shared/protocol.js';
import { modeBrief, modeName, rosterGroups, rulesLine } from '../client/src/ui/shell/model.js';
import * as bots from '../server/bots/index.js';
import { ERRAND } from '../server/bots/errands.js';
import { buildNavNow } from '../server/bots/nav/cache.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
const TAG_LIFE_S = 30;

function start(extra = {}) {
  const settings = { mode: 'killconfirmed', botCount: 0, timeLimit: 10, scoreLimit: 25, ...extra.settings };
  let h;
  try {
    h = createHarness({ humans: extra.humans ?? 2, settings, bots: extra.bots ?? null });
  } catch (err) {
    assert.fail(`kill confirmed room did not start: ${err.message}`);
  }
  if (extra.live !== false) {
    h.run(LIVE_AFTER);
    assert.equal(h.match.phase, PHASE.LIVE);
    assert.equal(h.match.mode.id, 'killconfirmed');
  }
  return h;
}

/** Revive `victim` and kill them. Returns the events that kill produced. */
function kill(match, killer, victim) {
  victim.state.alive = true;
  victim.state.health = HEALTH_MAX;
  victim.state.spawnProt = 0;
  const startAt = match.events.length;
  applyDamage(
    match, victim, killer.id, 400, 'p9', 0,
    victim.state.x, victim.state.y + 1, victim.state.z,
    killer.state.x, killer.state.y + 1.6, killer.state.z,
  );
  return match.events.slice(startAt);
}

function plant(p, x, y, z) {
  const s = p.state;
  s.x = x;
  s.y = y;
  s.z = z;
  s.vx = 0;
  s.vy = 0;
  s.vz = 0;
  s.onGround = true;
}

function tagList(match) {
  assert.ok(Array.isArray(match.tags), 'a kill confirmed match owns the dog tags');
  return match.tags;
}

function teamScore(match, team) {
  return match.teamScores[team - 1];
}

test('kill confirmed is a team mode whose score limit is 25, 50 or 75 confirms', () => {
  const result = applyRoomSettings(defaultRoomSettings('testrange'), { mode: 'killconfirmed' });
  assert.equal(result.ok, true, result.ok ? '' : result.error);
  assert.equal(result.settings.mode, 'killconfirmed');
  assert.equal(result.settings.scoreLimit, 50);
  for (const n of [25, 50, 75]) {
    const allowed = applyRoomSettings(result.settings, { scoreLimit: n });
    assert.equal(allowed.ok, true, allowed.ok ? '' : allowed.error);
  }
  const rejected = applyRoomSettings(result.settings, { scoreLimit: 100 });
  assert.equal(rejected.ok, false);
});

test('the lobby names Kill Confirmed and describes confirms', () => {
  assert.equal(modeName('killconfirmed'), 'Kill Confirmed');
  assert.equal(
    modeBrief('killconfirmed'),
    'Alpha against Bravo. A kill drops dog tags: an enemy confirms it for a point, a teammate denies it. First team to the confirm limit wins.',
  );
  assert.equal(rulesLine('killconfirmed', 50, 10), 'First to 50 confirms  /  10 minute limit');
  const groups = rosterGroups([{ team: TEAM.ALPHA }, { team: TEAM.BRAVO }], 'killconfirmed');
  assert.equal(groups.length, 2);
  assert.equal(groups[0].name, 'ALPHA');
  assert.equal(groups[1].name, 'BRAVO');
  assert.equal(rosterGroups([{ team: TEAM.NONE }], 'ffa').length, 1);
  assert.equal(rosterGroups([{ team: TEAM.NONE }], 'gungame').length, 1);
});

test('dog tag spawn, collect and expire are small wire events', () => {
  assert.equal(PROTOCOL_VERSION, 9);
  assert.equal(EVENT_CODES.tag, 13);
  assert.equal(EVENT_CODES.tagtake, 14);
  assert.equal(EVENT_CODES.tagend, 15);
});

test('a death drops a dog tag at the body and does not score a team', () => {
  const h = start();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  assert.notEqual(killer.state.team, victim.state.team);
  const x = victim.state.x;
  const y = victim.state.y;
  const z = victim.state.z;
  const ev = kill(h.match, killer, victim);
  const tags = tagList(h.match);
  assert.equal(tags.length, 1);
  const tag = tags[0];
  assert.equal(tag.team, victim.state.team);
  assert.equal(tag.victim, victim.id);
  assert.ok(Math.abs(tag.x - x) < 0.05);
  assert.ok(Math.abs(tag.z - z) < 0.05);
  assert.ok(tag.y > y + 0.2 && tag.y < y + 1.2, 'the tag sits a little off the floor');
  assert.equal(teamScore(h.match, killer.state.team) + teamScore(h.match, victim.state.team), 0);
  assert.equal(killer.score.kills, 1, 'the kill still counts for the shooter');
  const spawned = ev.find((e) => e.type === 'tag');
  assert.ok(spawned, 'clients hear the tag drop');
  assert.equal(spawned.id, tag.id);
  assert.equal(spawned.team, victim.state.team);
});

test('an enemy inside the tag confirms it and scores one point for the killer team', () => {
  const h = start();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  const x = victim.state.x;
  const y = victim.state.y;
  const z = victim.state.z;
  kill(h.match, killer, victim);
  const before = killer.score.score;
  plant(killer, x + 2.5, y, z);
  for (const c of h.clients) c.events.length = 0;
  h.tick();
  assert.equal(tagList(h.match).length, 1, '2.5 m is outside the confirm radius');
  assert.equal(teamScore(h.match, killer.state.team), 0);
  plant(killer, x, y, z);
  h.tick();
  assert.equal(tagList(h.match).length, 0);
  assert.equal(teamScore(h.match, killer.state.team), 1);
  assert.equal(teamScore(h.match, victim.state.team), 0);
  assert.equal(killer.confirms, 1);
  assert.equal(killer.denies || 0, 0);
  assert.equal(killer.score.score - before, SCORE.CONFIRM);
  assert.equal(SCORE.CONFIRM, 100);
  const take = h.clients[0].events.find((e) => e.type === 'tagtake');
  assert.ok(take, 'clients hear the confirm');
  assert.equal(take.by, killer.id);
  assert.equal(take.confirm, true);
  const report = buildMatchReport(h.match, h.match.time);
  const row = report.players.find((p) => p.id === killer.id);
  assert.equal(row.tally.confirms, 1);
  assert.equal(row.tally.denies, 0);
});

test('a teammate of the victim denies the tag and the team does not score', () => {
  const h = start({ humans: 3 });
  const players = h.clients.map((c) => h.player(c));
  const byTeam = new Map();
  for (const p of players) {
    if (!byTeam.has(p.state.team)) byTeam.set(p.state.team, []);
    byTeam.get(p.state.team).push(p);
  }
  const pair = [...byTeam.values()].find((list) => list.length >= 2);
  assert.ok(pair, 'two players share a team');
  const victim = pair[0];
  const denier = pair[1];
  const killer = players.find((p) => p.state.team !== victim.state.team);
  const x = victim.state.x;
  const y = victim.state.y;
  const z = victim.state.z;
  kill(h.match, killer, victim);
  plant(victim, x + 20, y, z);
  plant(killer, x + 20, y, z + 5);
  plant(denier, x, y, z);
  const before = denier.score.score;
  const scores = h.match.teamScores.slice();
  for (const c of h.clients) c.events.length = 0;
  h.tick();
  assert.equal(tagList(h.match).length, 0);
  assert.deepEqual(h.match.teamScores, scores);
  assert.equal(denier.denies, 1);
  assert.equal(denier.confirms || 0, 0);
  assert.equal(denier.score.score - before, SCORE.DENY);
  assert.equal(SCORE.DENY, 50);
  h.run(0.1);
  const take = h.clients[0].events.find((e) => e.type === 'tagtake');
  assert.ok(take, 'clients hear the deny');
  assert.equal(take.by, denier.id);
  assert.equal(take.confirm, false);
  const report = buildMatchReport(h.match, h.match.time);
  assert.equal(report.players.find((p) => p.id === denier.id).tally.denies, 1);
});

test('a dog tag expires 30 seconds after the drop', () => {
  const h = start();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  kill(h.match, killer, victim);
  const tag = tagList(h.match)[0];
  const y = tag.y;
  tag.x += 40;
  tag.z += 40;
  h.run(TAG_LIFE_S - 1);
  assert.equal(tagList(h.match).length, 1, 'the tag is still there just before 30 s');
  for (const c of h.clients) c.events.length = 0;
  h.run(1.3);
  assert.equal(h.match.tags.length, 0);
  assert.equal(teamScore(h.match, killer.state.team), 0);
  const end = h.clients[0].events.find((e) => e.type === 'tagend');
  assert.ok(end, 'clients hear the expiry');
  assert.equal(end.id, tag.id);
  assert.ok(y > 0 || y === 0);
});

test('a dog tag disappears when its victim leaves the match', () => {
  const h = start({ humans: 3 });
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  kill(h.match, killer, victim);
  assert.equal(tagList(h.match).length, 1);
  const id = h.match.tags[0].id;
  h.room.removePlayer(victim.id, 'left');
  assert.ok(h.match, 'two humans remain, so the room stays up');
  assert.equal(h.match.tags.length, 0);
  assert.ok(h.match.events.some((e) => e.type === 'tagend' && e.id === id));
});

test('two players on a tag in the same tick collect it once, and the lower id wins', () => {
  const h = start({ humans: 3 });
  const players = h.clients.map((c) => h.player(c));
  const byTeam = new Map();
  for (const p of players) {
    if (!byTeam.has(p.state.team)) byTeam.set(p.state.team, []);
    byTeam.get(p.state.team).push(p);
  }
  const victim = players.find((p) => byTeam.get(p.state.team).length === 1);
  const collectors = players.filter((p) => p !== victim).sort((a, b) => a.id - b.id);
  assert.equal(collectors.length, 2);
  assert.equal(collectors[0].state.team, collectors[1].state.team);
  const x = victim.state.x;
  const y = victim.state.y;
  const z = victim.state.z;
  kill(h.match, collectors[0], victim);
  plant(victim, x + 30, y, z);
  plant(collectors[0], x, y, z);
  plant(collectors[1], x, y, z);
  for (const c of h.clients) c.events.length = 0;
  h.tick();
  assert.equal(tagList(h.match).length, 0);
  assert.equal(teamScore(h.match, collectors[0].state.team), 1);
  assert.equal(teamScore(h.match, victim.state.team), 0);
  assert.equal(collectors[0].confirms, 1);
  assert.equal(collectors[1].confirms || 0, 0);
  h.run(0.1);
  const takes = h.clients[0].events.filter((e) => e.type === 'tagtake');
  assert.equal(takes.length, 1);
  assert.equal(takes[0].by, collectors[0].id);
  assert.equal(takes[0].confirm, true);
});

test('the first team to the confirm limit wins on the next tick', () => {
  const h = start();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  const x = victim.state.x;
  const y = victim.state.y;
  const z = victim.state.z;
  kill(h.match, killer, victim);
  h.match.teamScores[killer.state.team - 1] = 24;
  plant(killer, x, y, z);
  plant(victim, x + 20, y, z);
  h.tick();
  assert.equal(teamScore(h.match, killer.state.team), 25);
  assert.equal(h.match.phase, PHASE.LIVE, 'the confirming tick itself does not end the match');
  h.tick();
  assert.equal(h.match.phase, PHASE.POST);
  assert.equal(h.match.result.reason, 'score');
  assert.equal(h.match.result.draw, false);
  assert.equal(h.match.result.winnerTeam, killer.state.team);
  assert.equal(h.match.result.mode, 'killconfirmed');
});

test('when time runs out the team with more confirms wins', () => {
  const h = start();
  h.match.teamScores[0] = 4;
  h.match.teamScores[1] = 1;
  h.match.phaseEndsAt = h.match.time;
  h.tick();
  assert.equal(h.match.phase, PHASE.POST);
  assert.equal(h.match.result.reason, 'time');
  assert.equal(h.match.result.draw, false);
  assert.equal(h.match.result.winnerTeam, TEAM.ALPHA);
  assert.equal(h.match.result.winnerId, 0);
});

test('when time runs out a tied confirm score is a draw', () => {
  const h = start();
  h.match.teamScores[0] = 3;
  h.match.teamScores[1] = 3;
  h.match.phaseEndsAt = h.match.time;
  h.tick();
  assert.equal(h.match.phase, PHASE.POST);
  assert.equal(h.match.result.reason, 'time');
  assert.equal(h.match.result.draw, true);
  assert.equal(h.match.result.winnerTeam, TEAM.NONE);
});

test('confirms and denies earn server XP', () => {
  const wall = Date.UTC(2026, 10, 14, 12);
  const r = scoreMatch({
    row: { id: 1, kind: 'account', xp: 0, heldXp: 0, lastMatchDay: utcDay(wall), streakDays: 1, matches: 5 },
    tally: {
      kills: 0, deaths: 0, assists: 0, headshots: 0, bestStreak: 0, shots: 0, hits: 0, killsBy: {},
      won: false, counted: false, botsOnly: false, confirms: 2, denies: 1,
    },
    wallMs: wall,
    challenges: [],
  });
  const confirms = r.lines.find((l) => l.key === 'confirms');
  const denies = r.lines.find((l) => l.key === 'denies');
  assert.ok(confirms, 'confirms pay XP');
  assert.equal(confirms.count, 2);
  assert.equal(confirms.xp, 2 * XP.CONFIRM);
  assert.equal(confirms.held, false);
  assert.ok(denies, 'denies pay XP');
  assert.equal(denies.count, 1);
  assert.equal(denies.xp, XP.DENY);
  assert.equal(XP.CONFIRM, 100);
  assert.equal(XP.DENY, 50);
});

test('a bot that is not in a fight prefers an enemy tag and walks toward a nearby one', async () => {
  let pick = null;
  try {
    ({ pickDogTag: pick } = await import('../server/bots/tags.js'));
  } catch {
    pick = null;
  }
  assert.equal(typeof pick, 'function');
  const me = { x: 0, y: 0, z: 0, team: TEAM.ALPHA };
  const enemyAt10 = { id: 1, x: 10, y: 0, z: 0, team: TEAM.BRAVO };
  const friendAt6 = { id: 2, x: 6, y: 0, z: 0, team: TEAM.ALPHA };
  const friendAt8 = { id: 4, x: 8, y: 0, z: 0, team: TEAM.ALPHA };
  const enemyAt14 = { id: 5, x: 14, y: 0, z: 0, team: TEAM.BRAVO };
  const enemyAt16 = { id: 3, x: 16, y: 0, z: 0, team: TEAM.BRAVO };
  assert.equal(pick(me, [friendAt6, enemyAt10, enemyAt16]).id, enemyAt10.id);
  assert.equal(pick(me, [friendAt8, enemyAt14]).id, friendAt8.id);
  assert.equal(pick(me, [enemyAt16]), null);

  const h = start({ humans: 1, bots, settings: { botCount: 1 } });
  buildNavNow(h.match.world, h.match.mapDef);
  let bot = null;
  for (const p of h.match.players.values()) if (p.room.isBot) bot = p;
  assert.ok(bot, 'the match has a bot');
  const human = h.player(h.clients[0]);
  plant(human, 30, human.state.y, 30);
  kill(h.match, bot, human);
  const tag = tagList(h.match)[0];
  const y = bot.state.y;
  plant(bot, -14, y, 6.5);
  tag.x = -6;
  tag.y = y + 0.5;
  tag.z = 6.5;
  tag.team = bot.state.team === TEAM.ALPHA ? TEAM.BRAVO : TEAM.ALPHA;
  human.state.alive = false;
  human.respawnAt = h.match.time + 120000;
  const x0 = bot.state.x;
  const z0 = bot.state.z;
  h.run(1);
  assert.equal(bot.brain.bot.errand, ERRAND.TAG, 'a nearby tag becomes the errand before a roam');
  h.run(2);
  const dx = bot.state.x - x0;
  const dz = bot.state.z - z0;
  const along = dx * (tag.x - x0) + dz * (tag.z - z0);
  assert.ok(along > 12, `the bot walked toward the tag (along-track ${along.toFixed(2)}, want > 12)`);
});

test('team deathmatch still scores the kill and drops no tag', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'tdm', botCount: 0, timeLimit: 10 } });
  h.run(LIVE_AFTER);
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  kill(h.match, killer, victim);
  assert.equal(h.match.mode.id, 'tdm');
  assert.equal(h.match.tags ?? null, null);
  assert.equal(teamScore(h.match, killer.state.team), 1);
  assert.equal(h.match.events.some((e) => e.type === 'tag'), false);
});

test('free-for-all still scores the leader and drops no tag', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'ffa', botCount: 0, timeLimit: 10, scoreLimit: 25 } });
  h.run(LIVE_AFTER);
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  kill(h.match, killer, victim);
  assert.equal(h.match.mode.id, 'ffa');
  assert.equal(h.match.tags ?? null, null);
  assert.equal(h.match.teamScores[0], 1);
  assert.equal(h.match.teamScores[1], 0);
  assert.equal(h.match.events.some((e) => e.type === 'tag'), false);
});

test('gun game still promotes a rung and drops no tag', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'gungame', botCount: 0, timeLimit: 10 } });
  h.run(LIVE_AFTER);
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  const ev = kill(h.match, killer, victim);
  assert.equal(h.match.mode.id, 'gungame');
  assert.equal(killer.rung, 2);
  assert.equal(h.match.tags ?? null, null);
  assert.ok(ev.some((e) => e.type === 'rung' && e.up === true));
  assert.equal(ev.some((e) => e.type === 'tag'), false);
});
