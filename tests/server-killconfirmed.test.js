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
import { PHASE, TEAM, TEAM_NAMES, HEALTH_MAX, PREROUND_MS, SPAWN_PROTECTION, SCORE, TAG_LIFT, TAG_LIFE_MS } from '../shared/constants.js';
import { applyRoomSettings, defaultRoomSettings, EVENT_CODES, PROTOCOL_VERSION } from '../shared/protocol.js';
import { createRayHit } from '../shared/sim/world.js';
import { modeBrief, modeName, rosterGroups, rulesLine } from '../client/src/ui/shell/model.js';
import * as bots from '../server/bots/index.js';
import { ERRAND, COVER } from '../server/bots/errands.js';
import { buildNavNow } from '../server/bots/nav/cache.js';
import { NODE } from '../server/bots/nav/grid.js';
import { ROUTE } from '../server/bots/nav/route.js';
import { JOB } from '../server/bots/nav/planner.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
const TAG_LIFE_S = 30;

function start(extra = {}) {
  const settings = { mode: 'killconfirmed', botCount: 0, timeLimit: 10, scoreLimit: 3, ...extra.settings };
  let h;
  try {
    // Two a side (6.8): a match is a series of rounds, and one death does not wipe a side, so the
    // round goes on and the tags on the ground can still be taken while it is live.
    h = createHarness({ humans: extra.humans ?? 4, settings, bots: extra.bots ?? null });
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

/**
 * Put these players on the bot's own side. A side that is wiped ends the round at once (6.8), and
 * the bot's errand in these tests is the dog tag, not a fight: its side keeps somebody standing and
 * it has no enemy to notice. The tag is then the other side's, as the tests set it.
 * @param {any} bot the bot's MatchPlayer @param {any[]} players the players to move
 */
function ontoBotSide(bot, ...players) {
  for (const p of players) {
    p.state.team = bot.state.team;
    p.room.team = bot.state.team;
  }
}

/**
 * Put a player on the side opposite the bot: the enemy the bot notices.
 * @param {any} bot the bot's MatchPlayer @param {any} p the player to move
 */
function offBotSide(bot, p) {
  p.state.team = bot.state.team === TEAM.ALPHA ? TEAM.BRAVO : TEAM.ALPHA;
  p.room.team = p.state.team;
}

test('kill confirmed is a team mode played in rounds: the limit counts the rounds won (3, 5 or 7)', () => {
  const result = applyRoomSettings(defaultRoomSettings('testrange'), { mode: 'killconfirmed' });
  assert.equal(result.ok, true, result.ok ? '' : result.error);
  assert.equal(result.settings.mode, 'killconfirmed');
  assert.equal(result.settings.scoreLimit, 5);
  for (const n of [3, 5, 7]) {
    const allowed = applyRoomSettings(result.settings, { scoreLimit: n });
    assert.equal(allowed.ok, true, allowed.ok ? '' : allowed.error);
  }
  const rejected = applyRoomSettings(result.settings, { scoreLimit: 50 });
  assert.equal(rejected.ok, false);
});

test('the lobby names Kill Confirmed and describes the rounds it is played in', () => {
  assert.equal(modeName('killconfirmed'), 'Kill Confirmed');
  assert.equal(
    modeBrief('killconfirmed'),
    'Crown against Unbowed, played in rounds. A kill drops dog tags: an enemy confirms it for a point, a teammate denies it. The side with the more confirms takes the round, and the first team to the round limit wins the match.',
  );
  assert.equal(rulesLine('killconfirmed', 50, 10), 'Take the tags, first to 50 rounds  /  10 minute limit');
  const groups = rosterGroups([{ team: TEAM.ALPHA }, { team: TEAM.BRAVO }], 'killconfirmed');
  assert.equal(groups.length, 2);
  assert.equal(groups[0].name, TEAM_NAMES[TEAM.ALPHA]);
  assert.equal(groups[1].name, TEAM_NAMES[TEAM.BRAVO]);
  assert.equal(rosterGroups([{ team: TEAM.NONE }], 'ffa').length, 1);
  assert.equal(rosterGroups([{ team: TEAM.NONE }], 'gungame').length, 1);
});

test('dog tag spawn, collect and expire are small wire events', () => {
  assert.ok(PROTOCOL_VERSION >= 9, 'the dog tags came with 9');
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

test('an enemy inside the tag confirms it: the confirm is the round\'s score, and the side holds no round yet', () => {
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
  assert.equal(teamScore(h.match, killer.state.team), 0, 'the side holds no round yet');
  plant(killer, x, y, z);
  h.tick();
  assert.equal(tagList(h.match).length, 0);
  assert.equal(killer.roundScore, 1, 'the confirm is the round\'s score (6.8)');
  assert.equal(teamScore(h.match, killer.state.team), 0, 'and the side still holds no round');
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

test('the result row carries the confirms and the denies, so the board reads the real numbers', () => {
  // The owner's board, 2026-12-08: a Kill Confirmed scoreboard whose C column read 0 under a real
  // total, because the server never sent the numbers the column reads (PROTOCOL 27).
  const h = start({ humans: 4 });
  const players = h.clients.map((c) => h.player(c));
  const byTeam = new Map();
  for (const p of players) {
    if (!byTeam.has(p.state.team)) byTeam.set(p.state.team, []);
    byTeam.get(p.state.team).push(p);
  }
  const [teamA, teamB] = [...byTeam.values()];
  assert.ok(teamA.length >= 2 && teamB.length >= 2, 'two a side');
  const victim = teamA[0];
  const killer = teamB[0];
  const partner = teamB[1];
  // The victim dies: the tag drops on their team and the killer's team confirms it.
  kill(h.match, killer, victim);
  plant(killer, victim.state.x, victim.state.y, victim.state.z);
  h.tick();
  assert.equal(killer.confirms, 1, 'the tag was confirmed');
  // The killer's partner dies: that tag is their team's, and the killer denies it for them.
  const px = partner.state.x;
  const py = partner.state.y;
  const pz = partner.state.z;
  kill(h.match, killer, partner);
  plant(killer, px, py, pz);
  h.tick();
  assert.equal(killer.denies, 1, 'the tag was denied for the teammate');
  // The match's own clock runs out: the match ends and the clients get the result.
  h.match.matchEndsAt = h.match.time;
  h.run(0.1);
  assert.equal(h.match.phase, PHASE.POST);
  const result = h.clients[0].result;
  assert.ok(result, 'the clients got the result');
  const row = result.rows.find((r) => r.id === killer.id);
  assert.equal(row.confirms, 1, 'the row carries the confirms the board shows');
  assert.equal(row.denies, 1, 'and the denies');
  const team = result.teamScores[killer.state.team - 1];
  const sum = result.rows.filter((r) => r.team === killer.state.team).reduce((n, r) => n + r.confirms, 0);
  assert.equal(team, 0, 'the side holds no round: the score is the rounds won (6.8)');
  assert.equal(sum, 1, 'the confirms are on the rows, in their own column');
});

test('the break takes the round\'s tags with it: the floor of the next round is clean', () => {
  // The tags a round left on the ground go with it (6.8): the next round starts with the kit
  // everybody was given, and a leftover tag would be a free confirm for whoever walks over it.
  const h = start();
  const [a, b, c, d] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  const pd = h.player(d);
  assert.equal(pb.state.team, pd.state.team, 'the two humans on the other side');
  assert.notEqual(pb.state.team, pa.state.team, 'and they are the enemies of the killer');
  kill(h.match, pa, pb);
  kill(h.match, pa, pd);
  assert.equal(tagList(h.match).length, 2, 'the two kills left their tags on the ground');
  h.run(0.2);
  assert.equal(h.match.phase, PHASE.PREROUND, 'that side is wiped: the round is over and the break opens');
  assert.equal(tagList(h.match).length, 0, 'the tags went with the round');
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
  assert.equal(teamScore(h.match, killer.state.team), 0, 'the round is still being fought: nobody has taken it');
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
  const h = start({ humans: 4 });
  const players = h.clients.map((c) => h.player(c));
  const byTeam = new Map();
  for (const p of players) {
    if (!byTeam.has(p.state.team)) byTeam.set(p.state.team, []);
    byTeam.get(p.state.team).push(p);
  }
  const [teamA, teamB] = [...byTeam.values()];
  const victim = teamA[0];
  // The two on the other side are the ones who can take the tag.
  const collectors = teamB.sort((a, b) => a.id - b.id);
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
  assert.equal(tagList(h.match).length, 0, 'the tag was taken');
  assert.equal(collectors[0].confirms, 1, 'the lower id took it');
  assert.equal(collectors[1].confirms || 0, 0);
  assert.equal(teamScore(h.match, collectors[0].state.team), 0, 'the side holds no round yet: the score is the rounds won (6.8)');
  assert.equal(teamScore(h.match, victim.state.team), 0);
  h.run(0.1);
  const takes = h.clients[0].events.filter((e) => e.type === 'tagtake');
  assert.equal(takes.length, 1);
  assert.equal(takes[0].by, collectors[0].id);
  assert.equal(takes[0].confirm, true);
});

test('the side that reaches the round limit takes the match at once', () => {
  const h = start();
  const players = h.clients.map((c) => h.player(c));
  const byTeam = new Map();
  for (const p of players) {
    if (!byTeam.has(p.state.team)) byTeam.set(p.state.team, []);
    byTeam.get(p.state.team).push(p);
  }
  const [teamA, teamB] = [...byTeam.values()];
  const alpha = teamA[0].state.team === TEAM.ALPHA ? teamA : teamB;
  const bravo = alpha === teamA ? teamB : teamA;
  const limit = h.match.settings.scoreLimit;
  // ALPHA is one round short of the limit.
  h.match.teamScores[alpha[0].state.team - 1] = limit - 1;
  // BRAVO is wiped out: ALPHA takes the round, and with it the match.
  for (const p of bravo) kill(h.match, alpha[0], p);
  h.tick();
  assert.equal(h.match.phase, PHASE.POST, 'the deciding round ends the match at once');
  assert.equal(h.match.result.reason, 'score');
  assert.equal(h.match.result.draw, false);
  assert.equal(h.match.result.winnerTeam, alpha[0].state.team);
  assert.equal(h.match.result.winnerId, 0);
  assert.equal(h.match.result.mode, 'killconfirmed');
});

test('when the match\'s own clock runs out the side ahead in rounds takes it', () => {
  const h = start();
  h.match.teamScores[0] = 2;
  h.match.teamScores[1] = 1;
  h.match.matchEndsAt = h.match.time;
  h.tick();
  assert.equal(h.match.phase, PHASE.POST);
  assert.equal(h.match.result.reason, 'time');
  assert.equal(h.match.result.draw, false);
  assert.equal(h.match.result.winnerTeam, TEAM.ALPHA);
  assert.equal(h.match.result.winnerId, 0);
});

test('a level score at the match\'s own clock is a draw', () => {
  const h = start();
  h.match.teamScores[0] = 1;
  h.match.teamScores[1] = 1;
  h.match.matchEndsAt = h.match.time;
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
  // The bot stands on the human's side: the human's death does not wipe that side, so the round goes
  // on and the bot is left with the tag alone (the tag is the other side's, as the line below says).
  ontoBotSide(bot, human);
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
  victim.state.onGround = false;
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
  // The bot stands on the human's side: the human's death does not wipe that side, so the round goes
  // on and the bot is left with the tag alone (the tag is the other side's, as the line below says).
  ontoBotSide(bot, human);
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

/** A standable main-component node about `want` metres from (x, z), or -1. */
function mainNodeNear(grid, x, z, want) {
  let best = -1;
  let bestD = Infinity;
  for (let q = 0; q < grid.flags.length; q++) {
    const f = grid.flags[q];
    if ((f & NODE.MAIN) === 0 || (f & NODE.STAND) === 0) continue;
    const d = Math.hypot(grid.nodeX(q) - x, grid.nodeZ(q) - z);
    if (d > 5 && d < 9 && Math.abs(d - want) < bestD) {
      bestD = Math.abs(d - want);
      best = q;
    }
  }
  return best;
}

test('a bot does not loop on a Drydock tag left on a ledge it cannot climb', () => {
  const h = start({ humans: 2, bots, settings: { botCount: 1, mapId: 'drydock', timeLimit: 20 } });
  buildNavNow(h.match.world, h.match.mapDef);
  let bot = null;
  for (const p of h.match.players.values()) if (p.room.isBot) bot = p;
  assert.ok(bot, 'the match has a bot');
  const brain = bot.brain.bot;
  const grid = brain.grid;
  const ledgeX = 1.21;
  const ledgeY = 1.1;
  const ledgeZ = -36.13;
  const node = grid.nodeAt(ledgeX, ledgeY + TAG_LIFT, ledgeZ, 1.6, 6, true);
  assert.ok(node >= 0 && (grid.flags[node] & NODE.MAIN) === 0, 'the 1.10 m Drydock ledge is a node a bot cannot reach');
  const spot = mainNodeNear(grid, ledgeX, ledgeZ, 6);
  assert.ok(spot >= 0, 'a bot can stand about 6 m from that ledge');

  const human = h.player(h.clients[0]);
  const other = h.player(h.clients[1]);
  // Both humans stand on the bot's side: the round is not ended by a wipe, and the bot is left with
  // the tag alone (the tag is the other side's, as the line below says).
  ontoBotSide(bot, human, other);
  plant(human, 40, human.state.y, 40);
  kill(h.match, other, human);
  const tag = tagList(h.match)[0];
  tag.x = ledgeX;
  tag.y = ledgeY + TAG_LIFT;
  tag.z = ledgeZ;
  tag.team = bot.state.team === TEAM.ALPHA ? TEAM.BRAVO : TEAM.ALPHA;
  human.state.alive = false;
  human.respawnAt = h.match.time + 600000;
  other.state.alive = false;
  other.respawnAt = h.match.time + 600000;

  const s = bot.state;
  s.x = grid.nodeX(spot);
  s.y = grid.nodeY[spot];
  s.z = grid.nodeZ(spot);
  s.vx = 0;
  s.vy = 0;
  s.vz = 0;
  s.health = HEALTH_MAX;
  brain.coverWhy = COVER.NONE;
  brain.cover.why = COVER.NONE;
  brain.senses.hurtAt = h.match.time - 20000;

  let tagTicks = 0;
  for (let i = 0; i < 240; i++) {
    h.tick();
    if (brain.errand === ERRAND.TAG) tagTicks++;
  }
  assert.ok(brain.skippedTags && brain.skippedTags.includes(tag.id), 'a tag off the walkable ground is skipped');
  assert.equal(tagTicks, 0, `the bot spent ${tagTicks} ticks on a ledge it cannot climb`);
  assert.equal(tagList(h.match).some((t) => t.id === tag.id), true, 'the bot never collects that tag');
});

test('a bot does not retry a dog tag whose route failed', () => {
  const { h, tag, brain } = quietBot();
  let started = false;
  for (let i = 0; i < 30 && !started; i++) {
    h.tick();
    started = brain.errand === ERRAND.TAG && brain.tagId === tag.id;
  }
  assert.equal(started, true, 'the bot sets out for the nearby tag');
  const route = brain.route;
  route.entry.planner.cancel(route.next);
  route.next.state = JOB.IDLE;
  route.state = ROUTE.FAILED;
  h.tick();
  assert.ok(brain.skippedTags && brain.skippedTags.includes(tag.id), 'a failed route retires that tag');
  let again = 0;
  for (let i = 0; i < 90; i++) {
    h.tick();
    if (brain.errand === ERRAND.TAG && brain.tagId === tag.id) again++;
  }
  assert.equal(again, 0, 'the bot does not take the same tag up again');
});

test('a full-health bot that once took hurt cover still collects a nearby enemy tag', () => {
  const { h, bot, tag, brain } = quietBot();
  brain.coverWhy = COVER.HURT;
  brain.cover.why = COVER.HURT;
  brain.cover.active = false;
  brain.errand = ERRAND.NONE;
  brain.holding = false;
  bot.state.health = HEALTH_MAX;
  brain.senses.hurtAt = h.match.time - 20000;
  h.run(8);
  assert.equal(tagList(h.match).some((t) => t.id === tag.id), false, 'the bot collects the tag');
  assert.ok(bot.confirms > 0, 'an enemy tag is a confirm');
});

test('a death on a Sandhaven ledge edge keeps the tag on the ledge', () => {
  const h = start({ settings: { mapId: 'sandhaven', timeLimit: 20 } });
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  killer.state.alive = false;
  killer.respawnAt = h.match.time + 600000;
  plant(victim, -49.63, 1.05, 34.13);
  h.clients[1].buttons = 0;
  h.run(0.3);
  assert.equal(victim.state.alive, true);
  assert.equal(victim.state.onGround, true, 'the body is standing, not falling past the edge');
  assert.ok(Math.abs(victim.state.y - 1.05) < 0.08, `feet stayed on the ledge (${victim.state.y.toFixed(2)})`);
  const feet = victim.state.y;
  victim.state.spawnProt = 0;
  kill(h.match, killer, victim);
  const tag = tagList(h.match)[0];
  assert.ok(Math.abs(tag.y - (feet + TAG_LIFT)) < 0.05, `tag at ${tag.y.toFixed(2)}, want the ledge plus ${TAG_LIFT}`);
  assert.ok(tag.y > 1.2, 'the tag is not dropped into the gap under the body centre');
});

test('a bot holding a vantage does not leave it for a dog tag', () => {
  const { h, brain } = quietBot();
  brain.errand = ERRAND.HOLD;
  brain.holding = true;
  brain.cover.active = false;
  brain.coverWhy = COVER.NONE;
  brain.cover.why = COVER.NONE;
  brain.holdUntil = h.match.time + 20000;
  botHealth(h, brain);
  h.tick();
  assert.equal(brain.holding, true, 'holding a vantage is not cancelled for a tag');
  assert.notEqual(brain.errand, ERRAND.TAG);
});

test('a bot running for cover does not turn aside for a dog tag', () => {
  const { h, brain } = quietBot();
  brain.errand = ERRAND.COVER;
  brain.holding = false;
  brain.cover.active = false;
  brain.coverWhy = COVER.NONE;
  brain.cover.why = COVER.NONE;
  botHealth(h, brain);
  h.tick();
  assert.equal(brain.errand, ERRAND.COVER, 'a cover run is not replaced by a tag');
});

function botHealth(h, brain) {
  brain.senses.hurtAt = h.match.time - 20000;
}

test('a bot gives up a dog tag when an enemy appears', () => {
  const { h, bot, human, brain } = quietBot();
  // The human is the enemy here: it stands on the side opposite the bot.
  offBotSide(bot, human);
  human.state.alive = true;
  human.state.health = HEALTH_MAX;
  human.hasEntity = true;
  plant(human, bot.state.x + 2, bot.state.y, bot.state.z);
  brain.errand = ERRAND.TAG;
  h.run(1.5);
  assert.notEqual(brain.errand, ERRAND.TAG, 'an enemy in reach ends the tag errand');
});

test('team deathmatch scores the kill on the round and drops no tag', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'tdm', botCount: 0, timeLimit: 10 } });
  h.run(LIVE_AFTER);
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  kill(h.match, killer, victim);
  assert.equal(h.match.mode.id, 'tdm');
  assert.equal(h.match.tags ?? null, null);
  const joiner = h.join('Casey', { loaded: false });
  assert.deepEqual(joiner.match.tags, [], 'a mode without dog tags still tells a joiner the list is empty');
  assert.equal(killer.roundScore, 1, 'the kill is the round\'s score (6.8)');
  assert.equal(teamScore(h.match, killer.state.team), 0, 'and the side holds no round yet');
  assert.equal(h.match.events.some((e) => e.type === 'tag'), false);
});

test('free-for-all scores the round on the leader and drops no tag', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'ffa', botCount: 0, timeLimit: 10, scoreLimit: 7 } });
  h.run(LIVE_AFTER);
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  kill(h.match, killer, victim);
  assert.equal(h.match.mode.id, 'ffa');
  assert.equal(h.match.tags ?? null, null);
  assert.equal(killer.roundScore, 1, 'the kill is the round\'s score (6.8)');
  assert.equal(h.match.teamScores[0], 0, 'and no round is won yet, so the leader holds nothing');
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
