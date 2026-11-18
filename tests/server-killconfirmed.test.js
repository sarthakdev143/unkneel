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
import { PHASE, TEAM, HEALTH_MAX, PREROUND_MS, SPAWN_PROTECTION, SCORE, TAG_LIFT, TAG_LIFE_MS } from '../shared/constants.js';
import { applyRoomSettings, defaultRoomSettings, EVENT_CODES, PROTOCOL_VERSION } from '../shared/protocol.js';
import { createRayHit } from '../shared/sim/world.js';
import { modeBrief, modeName, rosterGroups, rulesLine } from '../client/src/ui/shell/model.js';
import * as bots from '../server/bots/index.js';
import { ERRAND, COVER } from '../server/bots/errands.js';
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
  return die(match, victim, killer.id, 'p9', killer.state.x, killer.state.y + 1.6, killer.state.z);
}

/** Kill `victim`. attackerId 0 is a fall or the world; the victim's own id is a suicide. */
function die(match, victim, attackerId, cause, sx = victim.state.x, sy = victim.state.y + 1, sz = victim.state.z) {
  victim.state.alive = true;
  victim.state.health = HEALTH_MAX;
  victim.state.spawnProt = 0;
  const startAt = match.events.length;
  applyDamage(
    match, victim, attackerId, 400, cause, 0,
    victim.state.x, victim.state.y + 1, victim.state.z,
    sx, sy, sz,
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
  assert.equal(h.clients[0].events.some((e) => e.type === 'tagtake'), false, 'moving the tag did not collect it');
  assert.ok(Number.isFinite(y) && y > 0.2, `the tag rested above the floor (${y})`);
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

test('a bot ignores its own dog tag', async () => {
  const { pickDogTag: pick } = await import('../server/bots/tags.js');
  const me = { id: 7, x: 0, y: 0, z: 0, team: TEAM.ALPHA };
  const own = { id: 1, x: 4, y: 0.5, z: 0, team: TEAM.BRAVO, victim: me.id };
  const other = { id: 2, x: 8, y: 0.5, z: 0, team: TEAM.BRAVO, victim: 3 };
  assert.equal(pick(me, [own]), null, 'the victim cannot walk back onto the tag it just dropped');
  assert.equal(pick(me, [own, other]).id, other.id, 'another player\'s tag is still worth the walk');
});

test('a death in mid-air drops the dog tag on the floor below', () => {
  const h = start();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  const x = victim.state.x;
  const y = victim.state.y;
  const z = victim.state.z;
  const hit = createRayHit();
  assert.ok(h.match.world.groundAt(x, y + 6.3, z, 20, hit), 'the air above this spawn has a floor under it');
  const floor = hit.y;
  assert.ok(Math.abs(floor - y) < 1.5, `the floor under a raised body is the ground they stood on (${floor}, feet ${y})`);
  plant(victim, x, y + 6, z);
  kill(h.match, killer, victim);
  const tag = tagList(h.match)[0];
  assert.ok(Math.abs(tag.y - (floor + TAG_LIFT)) < 0.05, `tag at ${tag.y}, want the floor ${floor} plus ${TAG_LIFT}`);
  assert.ok(tag.y < y + 6, 'the tag is not left up at the death');
  const spawned = h.match.events.find((e) => e.type === 'tag' && e.id === tag.id);
  assert.equal(spawned.y, tag.y);
});

test('a fall and a suicide each drop a dog tag and score nobody', () => {
  const h = start();
  const victim = h.player(h.clients[1]);
  const before = teamScore(h.match, victim.state.team) + teamScore(h.match, h.player(h.clients[0]).state.team);
  die(h.match, victim, 0, 'fall');
  assert.equal(tagList(h.match).length, 1, 'a fall drops a tag');
  assert.equal(tagList(h.match)[0].victim, victim.id);
  victim.state.alive = true;
  die(h.match, victim, victim.id, 'p9');
  assert.equal(tagList(h.match).length, 2, 'a suicide drops a tag');
  assert.equal(teamScore(h.match, TEAM.ALPHA) + teamScore(h.match, TEAM.BRAVO), before);
  assert.equal(h.match.events.filter((e) => e.type === 'tag').length, 2);
});

test('the victim of a tag cannot take it', () => {
  const h = start();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  const x = victim.state.x;
  const y = victim.state.y;
  const z = victim.state.z;
  kill(h.match, killer, victim);
  const tag = tagList(h.match)[0];
  victim.state.alive = true;
  victim.state.health = HEALTH_MAX;
  plant(victim, tag.x, y, tag.z);
  plant(killer, x + 25, y, z);
  h.tick();
  assert.equal(tagList(h.match).length, 1, 'a living victim standing on the tag leaves it there');
  assert.equal(victim.confirms || 0, 0);
  assert.equal(victim.denies || 0, 0);
  assert.equal(teamScore(h.match, killer.state.team), 0);
});

test('tags are not collected or expired until the round is live', () => {
  const h = start();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  const x = victim.state.x;
  const y = victim.state.y;
  const z = victim.state.z;
  kill(h.match, killer, victim);
  const tag = tagList(h.match)[0];
  plant(victim, x + 20, y, z);
  plant(killer, tag.x, y, tag.z);
  h.match.phase = PHASE.POST;
  h.tick();
  assert.equal(tagList(h.match).length, 1, 'standing on a tag after the round does not confirm it');
  assert.equal(killer.confirms || 0, 0);
  tag.born = h.match.time - TAG_LIFE_MS - 50;
  h.tick();
  assert.equal(tagList(h.match).length, 1, 'a tag does not expire after the round');
  h.match.phase = PHASE.LIVE;
  for (const c of h.clients) c.events.length = 0;
  h.tick();
  assert.equal(tagList(h.match).length, 0, 'the same tag goes once the round is live');
});

test('a player who joins mid-match is told every tag still on the ground', () => {
  const h = start();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  const y = victim.state.y;
  kill(h.match, killer, victim);
  victim.state.alive = true;
  plant(victim, victim.state.x + 4, y, victim.state.z + 2);
  kill(h.match, killer, victim);
  assert.equal(tagList(h.match).length, 2);
  const live = tagList(h.match).map((t) => ({ id: t.id, x: t.x, y: t.y, z: t.z, team: t.team }));
  const joiner = h.join('Casey', { loaded: false });
  assert.ok(joiner.match, 'a mid-match joiner gets matchStart');
  assert.equal(joiner.match.tags.length, live.length);
  for (const tag of live) {
    const told = joiner.match.tags.find((t) => t.id === tag.id);
    assert.ok(told, `tag ${tag.id} is in the joiner's match info`);
    assert.equal(told.x, tag.x);
    assert.equal(told.y, tag.y);
    assert.equal(told.z, tag.z);
    assert.equal(told.team, tag.team);
  }
  const taken = live[0];
  const collector = h.player(h.clients[0]);
  plant(collector, taken.x, y, taken.z);
  plant(victim, taken.x + 20, y, taken.z);
  h.tick();
  assert.equal(tagList(h.match).some((t) => t.id === taken.id), false);
  const later = h.join('Drew', { loaded: false });
  assert.equal(later.match.tags.some((t) => t.id === taken.id), false, 'a tag taken before the join is not told');
  assert.equal(later.match.tags.length, tagList(h.match).length);
});

/** A Kill Confirmed match with one bot, its nav ready, and the human out of the fight. */
function quietBot() {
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
  return { h, bot, human, tag, brain: bot.brain.bot };
}

test('a bot does not replan around a tag it cannot reach', () => {
  const { h, tag, brain } = quietBot();
  tag.y += 30;
  let changes = 0;
  let prev = '';
  for (let i = 0; i < 120; i++) {
    h.tick();
    const key = `${brain.errand}:${brain.goalNode}:${brain.goalX.toFixed(2)},${brain.goalZ.toFixed(2)}`;
    if (i > 0 && key !== prev) changes++;
    prev = key;
  }
  assert.notEqual(brain.errand, ERRAND.TAG, 'an unreachable tag is not an errand');
  assert.ok(changes < 8, `the bot replanned ${changes} times in two seconds`);
});

test('a bot does not leave cover, a hunt, or a wound for a dog tag', () => {
  const hunting = quietBot();
  hunting.brain.errand = ERRAND.HUNT;
  hunting.brain.huntUntil = hunting.h.match.time + 20000;
  hunting.h.tick();
  assert.equal(hunting.brain.errand, ERRAND.HUNT, 'a hunt is not replaced by a tag');

  const covered = quietBot();
  covered.brain.errand = ERRAND.COVER;
  covered.brain.holding = true;
  covered.brain.coverWhy = COVER.HURT;
  covered.brain.holdUntil = covered.h.match.time + 20000;
  covered.h.tick();
  assert.equal(covered.brain.errand, ERRAND.COVER);
  assert.equal(covered.brain.holding, true, 'holding cover is not cancelled for a tag');

  const hurt = quietBot();
  hurt.bot.state.health = 40;
  hurt.brain.senses.hurtAt = hurt.h.match.time;
  hurt.brain.coverWhy = COVER.HURT;
  hurt.h.tick();
  assert.notEqual(hurt.brain.errand, ERRAND.TAG, 'a hurt bot does not set off for a tag');
});

test('a bot gives up a dog tag when an enemy appears', () => {
  const { h, bot, human, brain } = quietBot();
  human.state.alive = true;
  human.state.health = HEALTH_MAX;
  human.hasEntity = true;
  plant(human, bot.state.x + 2, bot.state.y, bot.state.z);
  brain.errand = ERRAND.TAG;
  h.run(1.5);
  assert.notEqual(brain.errand, ERRAND.TAG, 'an enemy in reach ends the tag errand');
});

test('team deathmatch still scores the kill and drops no tag', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'tdm', botCount: 0, timeLimit: 10 } });
  h.run(LIVE_AFTER);
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  kill(h.match, killer, victim);
  assert.equal(h.match.mode.id, 'tdm');
  assert.equal(h.match.tags ?? null, null);
  const joiner = h.join('Casey', { loaded: false });
  assert.deepEqual(joiner.match.tags, [], 'a mode without dog tags still tells a joiner the list is empty');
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
