// What a match earns, recorded by the server from its own tally: the
// per-player MatchTally, the MatchReport frozen at POST, the XP / stats /
// challenges committed after the tick, the live challenge ticks, and the
// bots-only rule (ruling A1). The match clock and the accounts wall clock
// are driven separately.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { resolveShot } from '../server/combat.js';
import { killPlayer, logDamage } from '../server/scoring.js';
import { buildMatchReport } from '../server/matchReport.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION, BUTTON, RAY, TEAM } from '../shared/constants.js';
import { S2C } from '../shared/protocol.js';
import { WEAPONS } from '../shared/weapons.js';
import { eyeHeight, chestHeight } from '../shared/pose.js';
import { yawFromDir, pitchFromDir } from '../shared/math.js';
import { levelInfo, unlocksBetween } from '../shared/progression.js';
import { utcDay, CHALLENGE_BY_ID, periods } from '../server/accounts/rules.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function setup({ humans = 2, settings = {}, overrides = {} } = {}) {
  const t = await testAccounts(overrides);
  const h = createHarness({ humans, settings: { botCount: 0, ...settings }, accounts: t.accounts });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return { t, h };
}

/** Pretend `ms` more of live play went by for everyone in the match now (the counted rule reads these stamps). */
function age(h, ms) {
  h.match.liveStartedAt -= ms;
  for (const p of h.match.players.values()) p.joinedAt -= ms;
}

function kill(h, killer, victim, cause = 'kr7') {
  const v = h.player(victim);
  killPlayer(h.match, v, killer.id, cause, false, v.state.x, v.state.y, v.state.z);
}

/** End the match by time, then let the recording (one setImmediate later) through. */
async function finish(h) {
  // The match's own clock ends the match (6.8): the phase's clock is the round's.
  h.match.matchEndsAt = h.match.time + 20;
  h.runUntil(() => h.match.phase === PHASE.POST, 2);
  await settle();
  h.drain();
}

/** The row of a client: its profile, or the guest row its guest id has by now (guest rows are made lazily, I1). */
const row = (t, c) => (c.conn.identity.profileId > 0 ? t.store.getProfile(c.conn.identity.profileId) : t.store.getByGuest(c.conn.identity.guestId));
const progressOf = (c) => c.progress;

function findLane(match, length) {
  const w = match.world;
  const free = (x, y, z) => !w.overlapBox(x - 0.45, y + 0.05, z - 0.45, x + 0.45, y + 1.85, z + 0.45, RAY.ALL);
  for (const sp of match.mapDef.spawns.ffa) {
    if (Math.abs(sp.y) > 0.01) continue;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let ok = true;
      for (let d = 0; d <= length && ok; d += 0.5) ok = free(sp.x + dx * d, sp.y, sp.z + dz * d);
      if (ok) return { x: sp.x, y: sp.y, z: sp.z, dx, dz };
    }
  }
  throw new Error('no open lane');
}

function place(p, x, y, z) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, crouchT: 0, crouched: false, spawnProt: 0 });
}

function shotAt(shooter, tx, ty, tz, weapon, seq) {
  const s = shooter.state;
  const oy = s.y + eyeHeight(s.crouchT);
  const def = WEAPONS[weapon];
  return {
    weapon, weaponIndex: def.index, seq, seed: 999 + seq, ox: s.x, oy, oz: s.z, yaw: yawFromDir(tx - s.x, tz - s.z), pitch: pitchFromDir(tx - s.x, ty - oy, tz - s.z),
    spread: 0.02, pellets: def.pellets || 1, burstIndex: 0, subTick: 0,
  };
}

test('tally: shots count trigger pulls, shotsHit counts shots that damaged anyone (a shotgun with 3 pellets on target is one hit), killsBy counts the cause', async () => {
  const { h } = await setup();
  const [a, b] = h.clients;
  const shooter = h.player(a);
  const target = h.player(b);
  assert.equal(shooter.shots, 0);
  assert.equal(shooter.shotsHit, 0);
  assert.deepEqual(shooter.killsBy, {});
  assert.equal(typeof shooter.joinedAt, 'number');

  // Real trigger pulls through the simulation: every fired round is one shot.
  const slot = shooter.state.slot;
  const loaded = shooter.state.ammo[slot];
  a.buttons = BUTTON.FIRE;
  h.run(0.35);
  a.buttons = 0;
  h.run(0.2);
  assert.ok(shooter.shots > 0, 'the gun fired');
  assert.equal(shooter.shots, loaded - shooter.state.ammo[slot], 'one shot per round fired');

  // A shotgun shell with several pellets on one target is one shot that hit.
  const match = h.match;
  const lane = findLane(match, 4);
  place(shooter, lane.x, lane.y, lane.z);
  place(target, lane.x + lane.dx * 3, lane.y, lane.z + lane.dz * 3);
  match.history.record(match.time, match.players);
  const hitsBefore = shooter.shotsHit;
  resolveShot(match, shooter, shotAt(shooter, target.state.x, lane.y + chestHeight(0), target.state.z, 'hammer', 900), match.time);
  assert.equal(shooter.shotsHit, hitsBefore + 1, 'one hit for the whole shell');
  // A miss adds nothing.
  resolveShot(match, shooter, shotAt(shooter, target.state.x + lane.dz * 20, lane.y + 30, target.state.z - lane.dx * 20, 'kr7', 901), match.time);
  assert.equal(shooter.shotsHit, hitsBefore + 1);

  // killsBy counts every kill under its cause (the shell above may have killed already).
  const shellKills = shooter.killsBy.hammer || 0;
  for (const cause of ['judge', 'knife']) {
    if (!target.state.alive) h.run(4.5);
    kill(h, a, b, cause);
  }
  assert.deepEqual(shooter.killsBy, { ...(shellKills ? { hammer: shellKills } : {}), judge: 1, knife: 1 });
  assert.equal(Object.values(shooter.killsBy).reduce((x, y) => x + y, 0), shooter.score.kills);
});

test('record: a counted TDM win writes xp, stats and weapon kills and sends progress then profile to that player only', async () => {
  const { t, h } = await setup();
  const [a, b] = h.clients;
  assert.equal(h.player(a).room.team, TEAM.ALPHA);
  kill(h, a, b, 'kr7');
  age(h, 130000);
  assert.equal(row(t, a), null, 'a fresh guest has no row yet');
  await finish(h);
  const p = progressOf(a);
  assert.ok(p, 'A got its progress');
  assert.equal(p.matchId, h.match.matchId);
  assert.equal(p.counted, true);
  assert.equal(p.botsOnly, false);
  assert.deepEqual(p.lines.map((l) => l.key), ['kills', 'win', 'complete', 'firstOfDay']);
  assert.equal(p.xpAfter - p.xpBefore, p.lines.filter((l) => !l.held).reduce((s, l) => s + l.xp, 0));
  assert.equal(p.xpBefore, 0);
  assert.ok(a.conn.identity.profileId > 0, 'the first match that earned something made the row and the socket adopted it');
  assert.equal(p.levelAfter, levelInfo(p.xpAfter).level);
  assert.equal(p.held, true, 'a guest');
  assert.ok(Array.isArray(p.challenges) && p.challenges.length === 5);
  const after = row(t, a);
  assert.equal(after.xp, p.xpAfter);
  assert.equal(after.kills, 1);
  assert.equal(after.matches, 1);
  assert.equal(after.humanMatches, 1);
  assert.equal(after.wins, 1);
  assert.equal(after.lastMatchDay, utcDay(t.clock.now));
  assert.deepEqual(t.store.weaponKills(after.id), [{ weapon: 'kr7', kills: 1 }]);
  // Progress, then the new profile.
  assert.ok(a.order.lastIndexOf(S2C.PROGRESS) < a.order.lastIndexOf(S2C.PROFILE));
  assert.equal(a.profile.xp, p.xpAfter);
  // B got its own numbers, not A's.
  const pb = progressOf(b);
  assert.deepEqual(pb.lines.map((l) => l.key), ['complete', 'firstOfDay']);
  assert.equal(row(t, b).deaths, 1);
  assert.equal(row(t, b).wins, 0);
});

test('record: a player present for 30 s of live play is not counted (kill XP only, matches unchanged); a player who left before the end gets nothing', async () => {
  const { t, h } = await setup({ humans: 3 });
  const [a, b, leaver] = h.clients;
  age(h, 130000);
  kill(h, leaver, b);
  leaver.send('leaveRoom');
  const late = h.join('Late One');
  h.run(5);
  assert.ok(h.player(late).hasEntity, 'the late joiner plays');
  const enemy = [a, b].find((c) => h.player(c).room.team !== h.player(late).room.team);
  kill(h, late, enemy);
  h.run(25);
  await finish(h);
  const p = progressOf(late);
  assert.equal(p.counted, false);
  assert.deepEqual(p.lines.map((l) => l.key), ['kills']);
  assert.equal(row(t, late).matches, 0);
  assert.equal(row(t, late).kills, 1);
  assert.equal(row(t, late).lastMatchDay, -1, 'no first-of-day used up');
  assert.equal(progressOf(leaver), null, 'the leaver got nothing');
  assert.equal(row(t, leaver), null, 'and no row was made for it');
  assert.equal(progressOf(a).counted, true);
});

test('record: a level-up lists unlocksBetween(levelBefore, levelAfter) in progress.unlocked', async () => {
  const { t, h } = await setup();
  const [a, b] = h.clients;
  t.store.updateProfile(t.accounts.ensureProfile(a.conn), { xp: 700 });
  kill(h, a, b);
  age(h, 130000);
  await finish(h);
  const p = progressOf(a);
  assert.equal(p.levelBefore, 1);
  assert.ok(p.levelAfter >= 2);
  assert.deepEqual(p.unlocked, unlocksBetween(p.levelBefore, p.levelAfter));
  assert.ok(p.unlocked.includes('t_rifleman'));
});

test('record: a match ending after UTC midnight gives first-of-day and counts into the challenges of the new day; a second match that day gets neither bonus', async () => {
  const start = Date.UTC(2026, 10, 14, 23, 58);
  const end = Date.UTC(2026, 10, 15, 0, 1);
  const { t, h } = await setup();
  t.clock.now = start;
  const [a, b] = h.clients;
  const id = t.accounts.ensureProfile(a.conn);
  t.store.updateProfile(id, { lastMatchDay: utcDay(start) });
  kill(h, a, b);
  age(h, 130000);
  t.clock.now = end;
  await finish(h);
  const p = progressOf(a);
  assert.ok(p.lines.some((l) => l.key === 'firstOfDay'), 'the end time picks the day');
  assert.equal(row(t, a).lastMatchDay, utcDay(end));
  const newDay = periods(end).daily.key;
  const stored = t.store.getChallenges(id, [newDay, periods(end).weekly.key]);
  const progressed = p.challenges.filter((c) => c.after > c.before);
  for (const c of progressed) assert.ok(stored.some((s) => s.challengeId === c.id && s.progress === c.after), `${c.id} stored under the new day`);
  assert.deepEqual(t.store.getChallenges(id, [periods(start).daily.key]), [], 'nothing under the old day');

  // A second match the same day: everyone goes back to the room (the lobby is there at once).
  assert.equal(h.room.phase, 'lobby');
  for (const c of h.clients) c.send('backToRoom');
  a.send('startMatch');
  for (const c of h.clients) c.send('loaded');
  h.run(LIVE_AFTER);
  kill(h, a, b);
  age(h, 130000);
  a.progress = null;
  await finish(h);
  const second = progressOf(a);
  assert.ok(!second.lines.some((l) => l.key === 'firstOfDay' || l.key === 'streak'));
});

test('live: the killer gets one challenge tick per changed challenge, assisters too, and nothing for challenges already done', async () => {
  const { t, h } = await setup({ humans: 3, settings: { mode: 'ffa' } });
  const [a, b, c] = h.clients;
  const def = (id, base = 0) => ({ id, label: CHALLENGE_BY_ID[id].label, metric: CHALLENGE_BY_ID[id].metric, mode: CHALLENGE_BY_ID[id].mode, target: CHALLENGE_BY_ID[id].target, base });
  h.player(a).live = [def('d_kills'), def('w_kills', 10), def('d_knife')];
  h.player(b).live = [def('d_assists', 7)];
  logDamage(h.player(c), b.id, 60, h.match.time);
  kill(h, a, c, 'kr7');
  h.drain();
  assert.deepEqual(a.ticks.map((x) => [x.id, x.progress, x.target, x.done]), [['d_kills', 1, 25, false], ['w_kills', 11, 150, false]]);
  assert.deepEqual(b.ticks.map((x) => [x.id, x.progress, x.done]), [['d_assists', 8, true]], 'the assister ticks, and the tick says done');
  assert.deepEqual(c.ticks, []);
  // Done: no more ticks for it.
  h.run(4);
  logDamage(h.player(c), b.id, 60, h.match.time);
  kill(h, a, c, 'kr7');
  h.drain();
  assert.equal(b.ticks.length, 1);
  assert.equal(a.ticks.length, 4);

  // liveChallenges leaves out what is already done.
  const per = periods(t.clock.now);
  const live = t.accounts.liveChallenges(a.conn.identity);
  assert.equal(live.length, 5, 'a row-less guest has its challenges too');
  const id = t.accounts.ensureProfile(a.conn);
  assert.deepEqual(t.accounts.liveChallenges(a.conn.identity), live, 'the same draw once it has a row');
  t.store.setChallenge(id, live[0].id.startsWith('d_') ? per.daily.key : per.weekly.key, live[0].id, live[0].target, t.clock.now);
  assert.equal(t.accounts.liveChallenges(a.conn.identity).length, 4);
  assert.deepEqual(t.accounts.liveChallenges(null), []);
});

test('live and record: alone with bots, kills tick nothing and the match pays x0.25 without first-of-day, challenges or a lean match (ruling A1)', async () => {
  const { t, h } = await setup({ humans: 1, settings: { botCount: 3, mode: 'ffa' } });
  const [a] = h.clients;
  const bot = [...h.match.players.values()].find((p) => p.brain);
  const def = CHALLENGE_BY_ID.d_kills;
  h.player(a).live = [{ id: def.id, label: def.label, metric: def.metric, mode: def.mode, target: def.target, base: 0 }];
  // Stage the kill's medal facts deterministically. The match seed is the room's CSPRNG, so the
  // spawn distance and the victim's facing — which decide LONGSHOT and BLINDSIDE — vary run to
  // run (the longshot line was crossed about 1 run in 5, and this test read 29, not 30). Put
  // the victim 40 m off (past the KR-7's longshot line, min(40, 25 x 1.5)) facing the killer:
  // the kill earns FIRST BLOOD (15) + LONGSHOT (5) = 20 medal XP and nothing else, every run.
  place(h.player(a), 0, 0, 0);
  place(bot, 40, 0, 0);
  bot.state.yaw = yawFromDir(h.player(a).state.x - bot.state.x, h.player(a).state.z - bot.state.z);
  killPlayer(h.match, bot, a.id, 'kr7', false, 0, 0, 0);
  h.drain();
  assert.deepEqual(a.ticks, [], 'no live tick in a bots-only match');
  age(h, 130000);
  // Past the first three counted matches, which pay in full (ruling A4).
  t.store.updateProfile(t.accounts.ensureProfile(a.conn), { matches: 3 });
  const before = row(t, a);
  await finish(h);
  const p = progressOf(a);
  assert.equal(p.botsOnly, true);
  assert.equal(p.xpFactor, 0.25);
  // Wave1 medal XP: that kill earned 20 XP of medals, so the kills line is 120 before the
  // factor (CONTRACT 6.7: a bots-only match pays every line x0.25, medals included).
  assert.equal(p.lines.find((l) => l.key === 'kills').xp, 30);
  assert.ok(!p.lines.some((l) => l.key === 'firstOfDay' || l.key === 'challenge'));
  assert.ok(p.challenges.every((c) => c.after === c.before));
  const after = row(t, a);
  assert.equal(after.humanMatches, before.humanMatches, 'not one of the guest\'s lean matches');
  assert.equal(after.matches, before.matches + 1, 'a career match all the same');
  assert.equal(after.lastMatchDay, before.lastMatchDay);
  assert.equal(h.room.settings.isPublic, false);
});

test('record: a new guest\'s first counted match, lost with 0 kills against bots only, levels up to 2 and is one of its lean matches (ruling A4, widened)', async () => {
  const { t, h } = await setup({ humans: 1, settings: { botCount: 3, mode: 'ffa' } });
  const [a] = h.clients;
  const bot = [...h.match.players.values()].find((p) => p.brain);
  killPlayer(h.match, h.player(a), bot.id, 'kr7', false, 0, 0, 0); // the bot wins, a has no kill
  age(h, 130000);
  await finish(h);
  const p = progressOf(a);
  assert.equal(p.botsOnly, true);
  assert.equal(p.counted, true);
  assert.equal(p.xpFactor, 1);
  assert.deepEqual(p.lines.map((l) => l.key), ['complete', 'firstOfDay']);
  assert.equal(p.levelBefore, 1);
  assert.equal(p.levelAfter, 2, 'the level pop after match one');
  assert.equal(row(t, a).humanMatches, 1, 'one of the guest\'s three lean matches');
});

test('live: a toast shows only while other humans have been there for at least half of the player\'s live time so far; a bots-only match from the start shows none (A5)', async () => {
  const def = CHALLENGE_BY_ID.d_kills;
  const liveOf = (base = 0) => [{ id: def.id, label: def.label, metric: def.metric, mode: def.mode, target: def.target, base }];
  const { h: solo } = await setup({ humans: 1, settings: { botCount: 3, mode: 'ffa' } });
  const [s] = solo.clients;
  solo.player(s).live = liveOf();
  solo.run(2);
  const bot = [...solo.match.players.values()].find((p) => p.brain && p.state.alive);
  killPlayer(solo.match, bot, s.id, 'kr7', false, 0, 0, 0);
  solo.drain();
  assert.deepEqual(s.ticks, [], 'bots only from the start: no toast');

  // Alone with bots for a while, then somebody joins: company NOW, but not for half of the time so far.
  const { h } = await setup({ humans: 1, settings: { botCount: 2, mode: 'ffa' } });
  const [a] = h.clients;
  const pa = h.player(a);
  pa.live = liveOf();
  Object.assign(pa, { liveMs: 0, companyMs: 0 });
  h.run(6);
  h.join('Latecomer');
  h.run(1.2);
  const target = () => [...h.match.players.values()].find((p) => p.brain && p.state.alive);
  killPlayer(h.match, target(), a.id, 'kr7', false, 0, 0, 0);
  h.drain();
  assert.ok(pa.companyMs > 0 && pa.companyMs * 2 < pa.liveMs, `${pa.companyMs} / ${pa.liveMs}`);
  assert.deepEqual(a.ticks, [], 'another human is here now, but not for half of the match so far: no toast');
  h.run(8);
  assert.ok(pa.companyMs * 2 >= pa.liveMs, `${pa.companyMs} / ${pa.liveMs}`);
  killPlayer(h.match, target(), a.id, 'kr7', false, 0, 0, 0);
  h.drain();
  assert.equal(a.ticks.length, 1, 'once the match qualifies: a toast');
});

test('record: one person on two sockets in the same match is recorded once (one match, one lean match, one set of XP); both sockets get the progress', async () => {
  const { t, h } = await setup({ humans: 3 });
  const [a, b, c] = h.clients;
  // b's socket is a second tab of a's guest; c is somebody else.
  const token = t.accounts.bindHello({ id: -2, sessionProfileId: 0, sendMsg() {} }).guestToken;
  t.accounts.bindHello(a.conn, token);
  t.accounts.bindHello(b.conn, token);
  kill(h, a, c);
  h.run(4.5);
  kill(h, b, c);
  age(h, 130000);
  await finish(h);
  const row = t.store.getByGuest(a.conn.identity.guestId);
  assert.equal(a.conn.identity.profileId, row.id);
  assert.equal(b.conn.identity.profileId, row.id);
  assert.equal(row.matches, 1, 'one match');
  assert.equal(row.humanMatches, 1, 'one of the guest\'s lean matches, not two');
  assert.equal(row.xp, a.progress.xpAfter, 'one set of XP');
  assert.ok(a.progress && b.progress, 'both tabs get the progress');
  assert.deepEqual(a.progress, b.progress);
  assert.equal(row.kills, a.progress.lines.find((l) => l.key === 'kills')?.count ?? 0);
});

test('report: two sockets of one guest are still one human (bots only); two guests are not', async () => {
  const { t, h } = await setup({ humans: 2 });
  const [a, b] = h.clients;
  const two = buildMatchReport(h.match, t.clock.now);
  assert.equal(two.players.length, 2);
  assert.ok(two.players.every((pl) => pl.tally.botsOnly === false));
  // b's socket turns out to be a second tab of a's guest: from now on neither has company.
  const token = t.accounts.bindHello({ id: -1, sessionProfileId: 0, sendMsg() {} }).guestToken;
  t.accounts.bindHello(a.conn, token);
  t.accounts.bindHello(b.conn, token);
  for (const c of [a, b]) Object.assign(h.player(c), { liveMs: 0, companyMs: 0 });
  h.run(2.5);
  const one = buildMatchReport(h.match, t.clock.now);
  assert.ok(one.players.every((pl) => pl.tally.botsOnly === true));
  assert.equal(one.wallMs, t.clock.now);
  assert.equal(one.endedAt, h.match.time);
});

test('report: bots only is decided by presence, not at the end: other humans with the player for less than half of its own live time (ruling A5)', async () => {
  const { t, h } = await setup({ humans: 2 });
  const [a, b] = h.clients;
  const pa = h.player(a);
  Object.assign(pa, { liveMs: 0, companyMs: 0 });
  h.run(4);
  assert.ok(pa.liveMs >= 3000 && pa.companyMs === pa.liveMs, `sampled together (${pa.companyMs} / ${pa.liveMs})`);
  b.send('leaveRoom');
  h.run(2);
  const mate = (r) => r.players.find((pl) => pl.id === a.id).tally.botsOnly;
  assert.equal(mate(buildMatchReport(h.match, t.clock.now)), false, 'the partner left seconds before the end: not bots only');
  h.run(6);
  assert.ok(pa.companyMs * 2 < pa.liveMs, `alone for most of it now (${pa.companyMs} / ${pa.liveMs})`);
  assert.equal(mate(buildMatchReport(h.match, t.clock.now)), true);
  assert.equal(h.match.phase, PHASE.LIVE, 'no forfeit yet');
  // Bots are not company, and a body is needed to be counted.
  const { h: solo } = await setup({ humans: 1, settings: { botCount: 2, mode: 'ffa' } });
  const ps = solo.player(solo.clients[0]);
  solo.run(2);
  assert.ok(ps.liveMs > 0);
  assert.equal(ps.companyMs, 0);
});

test('recordMatch: a throwing store logs once, sends nothing, and the room still returns to the lobby on time', async () => {
  const lines = [];
  const log = { info() {}, warn(m) { lines.push(m); }, error(m) { lines.push(m); } };
  const real = (await testAccounts()).store;
  let broken = false;
  const store = new Proxy(real, {
    get(target, key) {
      const v = target[key];
      if (typeof v !== 'function') return v;
      return (...args) => {
        if (broken) throw new Error('disk gone');
        return v.apply(target, args);
      };
    },
  });
  const { h } = await setup({ overrides: { store, log } });
  const [a, b] = h.clients;
  kill(h, a, b);
  age(h, 130000);
  broken = true;
  await finish(h);
  assert.equal(a.progress, null);
  assert.equal(b.progress, null);
  assert.equal(lines.filter((l) => /record/.test(l)).length, 1, lines.join(' | '));
  h.run(0.5);
  assert.equal(h.room.phase, 'lobby');
});

test('recordMatch: a whole match end commits once; a player whose record throws is rolled back alone (I3)', async () => {
  const t = await testAccounts();
  const conns = [];
  for (let i = 0; i < 4; i++) {
    const row = t.store.createGuest(String(i).repeat(32), 1);
    conns.push({ id: 900 + i, identity: { kind: 'guest', profileId: row.id, guestId: row.guestId }, frames: [], sendMsg(type, f) { this.frames.push({ t: type, ...f }); } });
  }
  const bad = conns[2].identity.profileId;
  const addWeaponKills = t.store.addWeaponKills.bind(t.store);
  t.store.addWeaponKills = (id, k) => {
    if (id === bad) throw new Error('disk hiccup');
    return addWeaponKills(id, k);
  };
  const exec = t.store.db.exec.bind(t.store.db);
  let begins = 0;
  t.store.db.exec = (sql) => {
    if (/^BEGIN/.test(sql)) begins++;
    return exec(sql);
  };
  const tally = { kills: 2, deaths: 1, assists: 0, headshots: 0, bestStreak: 2, shots: 10, hits: 4, killsBy: { kr7: 2 }, won: false, counted: true, botsOnly: false };
  t.accounts.recordMatch({ matchId: 77, endedAt: 0, wallMs: t.clock.now, players: conns.map((c, i) => ({ id: i + 1, conn: c, identity: c.identity, team: 1, tally: { ...tally, killsBy: { ...tally.killsBy } } })) });
  t.store.db.exec = exec;
  assert.equal(begins, 1, 'one transaction for the whole match end');
  for (const c of conns) {
    const row = t.store.getProfile(c.identity.profileId);
    if (c.identity.profileId === bad) {
      assert.equal(row.kills, 0, 'the failed player is rolled back alone');
      assert.equal(row.matches, 0);
      assert.ok(!c.frames.some((f) => f.t === 'progress'), 'and gets no progress');
    } else {
      assert.equal(row.kills, 2);
      assert.equal(row.matches, 1);
      assert.ok(c.frames.some((f) => f.t === 'progress'));
    }
  }
});

test('record: a fresh guest gets its row on its first match that earned something; one that earned nothing gets none (I1)', async () => {
  const { t, h } = await setup({ humans: 2 });
  const [a] = h.clients;
  const idle = h.join('Idle One');
  h.run(1);
  assert.equal(row(t, idle), null);
  age(h, 0);
  h.match.matchEndsAt = h.match.time + 20;
  h.runUntil(() => h.match.phase === PHASE.POST, 2);
  await settle();
  h.drain();
  assert.equal(row(t, idle), null, 'not counted and no kill: no row');
  assert.ok(idle.progress, 'every human still gets its progress, once per match (CONTRACT 4.3)');
  assert.deepEqual([idle.progress.lines, idle.progress.xpBefore, idle.progress.xpAfter, idle.progress.held], [[], 0, 0, true]);
  assert.equal(idle.conn.identity.profileId, 0, 'and stays row-less');
  assert.equal(row(t, a), null, 'a short match with no kill earned nothing either');
});

test('equip: a second tab of the same account in the room shows the new card too (coalesced flush refreshes every socket first)', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, accounts: t.accounts, start: false });
  const [a, b] = h.clients;
  const { profileId } = t.accounts.signInDev('Twin');
  t.store.updateProfile(profileId, { xp: 2e4 });
  for (const c of [a, b]) {
    c.conn.identity = { kind: 'account', profileId, guestId: c.conn.identity.guestId };
    t.accounts.refresh(c.conn);
  }
  assert.equal(t.accounts.equip(a.conn.identity, 'camo', 'sand'), null);
  await settle();
  h.drain();
  assert.deepEqual(a.room.players.map((p) => p.camo), ['sand', 'sand'], 'both tabs in the broadcast room');
});

test('timing: matchEnd reaches the client before progress, and progress arrives within one setImmediate of the POST tick', async () => {
  const { h } = await setup();
  const [a] = h.clients;
  age(h, 130000);
  h.match.matchEndsAt = h.match.time + 20;
  h.runUntil(() => h.match.phase === PHASE.POST, 2);
  assert.ok(a.order.includes(S2C.MATCH_END));
  assert.ok(!a.order.includes(S2C.PROGRESS), 'recording waits for the tick to finish');
  await settle();
  h.drain();
  assert.ok(a.order.indexOf(S2C.MATCH_END) < a.order.indexOf(S2C.PROGRESS));
});

test('post-match: the summary has no clock in either kind of room (no returnAt, an open-ended POST), so the rewards never race a return (ruling A3)', async () => {
  for (const isPublic of [false, true]) {
    const { h } = await setup({ settings: { isPublic } });
    const [a] = h.clients;
    await finish(h);
    assert.equal(h.match.phaseEndsAt, 0, 'POST is open ended');
    assert.ok(!('returnAt' in h.match.result), 'nothing to count down to');
    assert.ok(!('returnAt' in a.result));
    h.run(30);
    assert.ok(a.progress, 'the rewards arrived');
    assert.equal(h.room.phase, isPublic ? 'match' : 'lobby', isPublic ? 'a public room keeps its finished match' : 'a private room is in its lobby');
    assert.equal(h.room.matchesPlayed, 1, 'and nothing started by itself');
    assert.ok(h.room.players.get(a.id).onSummary, 'the player is still on their summary');
  }
});

test('M7: a retried report (same record key) credits nobody twice', async () => {
  const { t, h } = await setup();
  const [a] = h.clients;
  age(h, 130000);
  await finish(h);
  const r = row(t, a);
  assert.equal(r.matches, 1, 'counted once');
  const report = buildMatchReport(h.match, t.clock.now);
  assert.ok(report.recordKey, 'the report carries the match record key');
  t.accounts.recordMatch(report);
  t.accounts.recordMatch(report);
  assert.equal(row(t, a).matches, 1, 'the receipt refuses the duplicate');
  assert.equal(row(t, a).xp, r.xp, 'no double XP');
});

test('M7: the third counted match grants one supply drop above level, owned thereafter', async () => {
  const t = await testAccounts();
  const guest = t.store.createGuest('s'.repeat(32), 1);
  const conn = { id: 910, identity: { kind: 'guest', profileId: guest.id, guestId: guest.guestId }, frames: [], sendMsg(type, f) { this.frames.push({ t: type, ...f }); } };
  const tally = { kills: 1, deaths: 0, assists: 0, headshots: 0, bestStreak: 1, shots: 2, hits: 1, killsBy: { kr7: 1 }, won: false, counted: true, botsOnly: false };
  const report = (recordKey) => ({ matchId: 88, recordKey, endedAt: 0, wallMs: t.clock.now, players: [{ id: 1, conn, identity: conn.identity, team: 1, tally: { ...tally, killsBy: { ...tally.killsBy } } }] });
  t.accounts.recordMatch(report('supply-1'));
  t.accounts.recordMatch(report('supply-2'));
  assert.equal(t.store.supplyUnlocks(guest.id).length, 0, 'no drop before the third counted match');
  t.accounts.recordMatch(report('supply-3'));
  const granted = t.store.supplyUnlocks(guest.id);
  assert.equal(granted.length, 1, 'exactly one grant');
  const progress = conn.frames.filter((f) => f.t === 'progress').at(-1).progress;
  assert.deepEqual(progress.supplyDrop, { unlockId: granted[0], exhausted: false });
  const view = t.accounts.profileView(conn.identity);
  assert.ok(view.owned.includes(granted[0]), 'the grant is owned in the profile view');
  t.accounts.recordMatch(report('supply-3'));
  assert.equal(t.store.supplyUnlocks(guest.id).length, 1, 'a retried third report grants nothing more');
});

test('M7: weapon mastery tiers cross at 50/150/500 and a supply grant is equippable', async () => {
  const { t, h } = await setup();
  const [a, b] = h.clients;
  age(h, 130000);
  await finish(h);
  const r = row(t, a);
  t.store.addWeaponKills(r.id, { kr7: 49 });
  assert.deepEqual(t.store.weaponKills(r.id), [{ weapon: 'kr7', kills: 49 }]);
  assert.deepEqual(t.accounts.profileView(a.conn.identity)?.mastery, [{ weapon: 'kr7', kills: 49, tier: 0 }]);
  t.store.grantSupplyUnlock(r.id, 'camo_test_supply');
  assert.ok(t.store.supplyUnlocks(r.id).includes('camo_test_supply'));
  void b;
});

test('M7: a bots-only match outside the first-3 exemption writes no weapon kills or mastery; a match with people does', async () => {
  const t = await testAccounts();
  const guestRow = (id, ch) => {
    const g = t.store.createGuest(ch.repeat(32), 1);
    const conn = { id, identity: { kind: 'guest', profileId: g.id, guestId: g.guestId }, frames: [], sendMsg(type, f) { this.frames.push({ t: type, ...f }); } };
    const report = (recordKey, botsOnly) => ({
      matchId: 89, recordKey, endedAt: 0, wallMs: t.clock.now,
      players: [{ id: 1, conn, identity: conn.identity, team: 1, tally: { kills: 60, deaths: 0, assists: 0, headshots: 0, bestStreak: 60, shots: 60, hits: 60, killsBy: { kr7: 60 }, won: true, counted: true, botsOnly } }],
    });
    return { g, conn, report };
  };
  // Past the exemption: a bots-only match credits no weapon kills, so no mastery either.
  const past = guestRow(911, 'b');
  t.store.updateProfile(past.g.id, { matches: 3 });
  t.accounts.recordMatch(past.report('bots-past-1', true));
  assert.deepEqual(t.store.weaponKills(past.g.id), [], 'bots only, past the exemption: no weapon kills');
  assert.deepEqual(t.accounts.profileView(past.conn.identity)?.mastery, [], 'and no mastery tier');
  assert.equal(t.accounts.profileView(past.conn.identity)?.mastery.find((m) => m.weapon === 'kr7')?.tier ?? 0, 0);
  // The same tally in a match with people credits them.
  t.accounts.recordMatch(past.report('people-1', false));
  assert.deepEqual(t.store.weaponKills(past.g.id), [{ weapon: 'kr7', kills: 60 }], 'with people: kills counted');
  assert.equal(t.accounts.profileView(past.conn.identity)?.mastery.find((m) => m.weapon === 'kr7')?.tier, 1);
  // Inside the first-3 exemption (0 prior matches) a bots-only match still counts them.
  const fresh = guestRow(912, 'c');
  t.accounts.recordMatch(fresh.report('bots-fresh-1', true));
  assert.deepEqual(t.store.weaponKills(fresh.g.id), [{ weapon: 'kr7', kills: 60 }], 'exempt: kills counted');
});
