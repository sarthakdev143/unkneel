// progression (2026-11-29): what a kill is worth (xpForKill, the medal hook), the daily set bonus,
// the daily draw (two core, one style, a new draw at 00:00 UTC), RISE's rise challenge, guests paid
// in full, and the live level-up: a level said mid-match is never above the level the record gives,
// because it counts only XP the record is sure to pay (the guaranteed factor). Pure rules first,
// then the server end to end.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import {
  XP, BOTS_ONLY_XP_FACTOR, BOTS_ONLY_EXEMPT_MATCHES, COUNTED_MATCH_MIN_MS, CHALLENGES, CHALLENGE_BY_ID, utcDay, periods, drawChallenges, metricValue, scoreMatch,
  xpForKill, killsXp, liveXp, guaranteedFactor, drawFor, legacyDailyDraw, SET_ID,
} from '../server/accounts/rules.js';
import { DAILY_SET_XP, levelInfo, totalXpFor } from '../shared/progression.js';
import { createHarness } from '../server/testkit.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { killPlayer, logDamage } from '../server/scoring.js';
import { risePlayer } from '../server/downs.js';
import { buildMatchReport } from '../server/matchReport.js';
import { tickChallenges } from '../server/accounts/live.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION } from '../shared/constants.js';
import { S2C } from '../shared/protocol.js';

const NOV14_NOON = Date.UTC(2026, 10, 14, 12);

function row(overrides = {}) {
  return { id: 7, kind: 'account', xp: 0, heldXp: 0, lastMatchDay: -1, streakDays: 1, matches: 5, ...overrides };
}
function tally(overrides = {}) {
  return { kills: 0, deaths: 0, assists: 0, headshots: 0, bestStreak: 0, shots: 0, hits: 0, killsBy: {}, won: false, counted: true, botsOnly: false, ...overrides };
}
const ch = (id, progress = 0, done = false) => ({ def: CHALLENGE_BY_ID[id], periodKey: id.startsWith('d_') ? 'd2026-11-14' : 'w2026-11-09', progress, done });

// ------------------------------------------------------------------ kill XP ---

test('xpForKill: every kill pays XP.KILL today (the one place a kill is priced; medal XP plugs in here)', () => {
  assert.equal(xpForKill(null), XP.KILL);
  assert.equal(xpForKill({ cause: 0, headshot: true, medals: 0b1011 }), XP.KILL);
});

test('killsXp: a tally\'s killXp (what xpForKill credited each kill) wins; an older tally pays XP.KILL a kill', () => {
  assert.equal(killsXp(tally({ kills: 4 })), 400);
  assert.equal(killsXp(tally({ kills: 4, killXp: 520 })), 520);
  assert.equal(killsXp(tally({ kills: 4, killXp: NaN })), 400);
  const r = scoreMatch({ row: row(), tally: tally({ kills: 4, killXp: 520 }), wallMs: NOV14_NOON, challenges: [] });
  assert.deepEqual(r.lines.find((l) => l.key === 'kills'), { key: 'kills', label: 'Kills', count: 4, xp: 520, held: false });
  const bots = scoreMatch({ row: row(), tally: tally({ kills: 4, killXp: 520, botsOnly: true }), wallMs: NOV14_NOON, challenges: [] });
  assert.equal(bots.lines.find((l) => l.key === 'kills').xp, 130, 'the bots-only factor scales it');
});

// ------------------------------------------------------------ guests paid ---

test('guests: a guest\'s completed daily pays into its XP (never held): CrazyGames and a server without sign-in have nobody to bank it for', () => {
  const today = utcDay(NOV14_NOON);
  const r = scoreMatch({ row: row({ kind: 'guest', lastMatchDay: today }), tally: tally({ kills: 3 }), wallMs: NOV14_NOON, challenges: [ch('d_kills', 24), ch('d_assists', 0)] });
  const line = r.lines.find((l) => l.key === 'challenge');
  assert.deepEqual(line, { key: 'challenge', label: 'Get 25 kills', count: 1, xp: 600, held: false });
  assert.equal(r.heldGain, 0);
  assert.equal(r.xpGain, 300 + 250 + 600);
  assert.ok(r.lines.every((l) => !l.held));
});

// ---------------------------------------------------------- the daily set ---

test('daily set: the match that finishes the third of the day\'s challenges pays DAILY_SET once, after the challenge lines', () => {
  assert.equal(XP.DAILY_SET, DAILY_SET_XP);
  assert.ok(DAILY_SET_XP >= 500);
  const today = utcDay(NOV14_NOON);
  const play = (challenges, extra = {}) => scoreMatch({ row: row({ lastMatchDay: today }), tally: tally({ kills: 3, assists: 8, ...extra }), wallMs: NOV14_NOON, challenges });
  // The last one completes now: the set.
  const last = play([ch('d_kills', 25, true), ch('d_assists', 0), ch('d_knife', 2, true)]);
  assert.deepEqual(last.lines.slice(-2).map((l) => [l.key, l.xp]), [['challenge', 550], ['dailySet', DAILY_SET_XP]]);
  assert.equal(last.lines.at(-1).label, 'Daily set complete');
  assert.equal(last.xpGain, 300 + 320 + 250 + 550 + DAILY_SET_XP);
  // Two complete in the same match, the third already done: the set, once.
  const two = play([ch('d_kills', 24), ch('d_assists', 0), ch('d_knife', 2, true)]);
  assert.equal(two.lines.filter((l) => l.key === 'dailySet').length, 1);
  // One still open: no set.
  const open = play([ch('d_kills', 25, true), ch('d_assists', 0), ch('d_knife', 0)]);
  assert.ok(!open.lines.some((l) => l.key === 'dailySet'));
  // All done before this match: it was paid then.
  const before = play([ch('d_kills', 25, true), ch('d_assists', 8, true), ch('d_knife', 2, true)]);
  assert.ok(!before.lines.some((l) => l.key === 'dailySet'));
  // A weekly finishing with every daily done before is not the set.
  const weekly = play([ch('d_kills', 25, true), ch('d_assists', 8, true), ch('d_knife', 2, true), ch('w_kills', 149)]);
  assert.ok(weekly.lines.some((l) => l.key === 'challenge'));
  assert.ok(!weekly.lines.some((l) => l.key === 'dailySet'));
  // No dailies at all (a draw that failed): nothing.
  assert.ok(!play([ch('w_kills', 149)]).lines.some((l) => l.key === 'dailySet'));
  // A bots-only match (past the first three) moves no challenge, so it finishes no set.
  const bots = scoreMatch({ row: row({ lastMatchDay: today, matches: BOTS_ONLY_EXEMPT_MATCHES }), tally: tally({ assists: 8, botsOnly: true }), wallMs: NOV14_NOON, challenges: [ch('d_kills', 25, true), ch('d_assists', 0), ch('d_knife', 2, true)] });
  assert.ok(!bots.lines.some((l) => l.key === 'dailySet'));
  // A guest's set pays too.
  const guest = scoreMatch({ row: row({ kind: 'guest', lastMatchDay: today }), tally: tally({ assists: 8 }), wallMs: NOV14_NOON, challenges: [ch('d_kills', 25, true), ch('d_assists', 0), ch('d_knife', 2, true)] });
  assert.deepEqual(guest.lines.find((l) => l.key === 'dailySet'), { key: 'dailySet', label: 'Daily set complete', count: 1, xp: DAILY_SET_XP, held: false });
});

// --------------------------------------------------------- the daily draw ---

test('drawChallenges: a day is two core challenges then one style challenge, distinct, the same for the same seed and day', () => {
  const daily = CHALLENGES.filter((c) => c.period === 'daily');
  assert.ok(daily.every((c) => c.group === 'core' || c.group === 'style'), 'every daily has its group');
  assert.ok(daily.filter((c) => c.group === 'core').length >= 6);
  assert.ok(daily.filter((c) => c.group === 'style').length >= 6);
  for (const seed of [1, 2, 99, 'a3f9c0de11', 'guest-xyz']) {
    for (const day of ['d2026-11-14', 'd2026-11-15', 'd2027-01-01']) {
      const d = drawChallenges(seed, day, 'daily');
      assert.equal(d.length, 3);
      assert.deepEqual(d.map((c) => c.group), ['core', 'core', 'style'], `${seed} ${day}`);
      assert.equal(new Set(d.map((c) => c.id)).size, 3);
      assert.deepEqual(drawChallenges(seed, day, 'daily'), d, 'seeded: the same every time');
    }
  }
  const w = drawChallenges(1, 'w2026-11-09', 'weekly');
  assert.equal(w.length, 2);
  assert.ok(w.every((c) => c.period === 'weekly'));
});

test('drawChallenges: the day turns at 00:00 UTC: 23:59:59.999 and 00:00:00 are different days, and most players draw again', () => {
  const midnight = Date.UTC(2026, 10, 15);
  const a = periods(midnight - 1).daily;
  const b = periods(midnight).daily;
  assert.equal(a.key, 'd2026-11-14');
  assert.equal(b.key, 'd2026-11-15');
  assert.equal(a.endsAt, midnight);
  const ids = (seed, key) => drawChallenges(seed, key, 'daily').map((c) => c.id).join(',');
  let changed = 0;
  for (let p = 1; p <= 20; p++) if (ids(p, a.key) !== ids(p, b.key)) changed++;
  assert.ok(changed >= 16, `${changed} of 20 draw something new`);
  // Every daily is drawn by someone over a month of days: the pool is really in use.
  const seen = new Set();
  for (let day = 0; day < 30; day++) for (let p = 1; p <= 10; p++) for (const c of drawChallenges(p, `d2026-12-${String(day + 1).padStart(2, '0')}`, 'daily')) seen.add(c.id);
  assert.equal(seen.size, CHALLENGES.filter((c) => c.period === 'daily').length);
});

test('the daily pool: headshots, weapon classes, RISE rises (UNKNEELED), wins, assists and more; each pays XP; ids unique', () => {
  const byId = (id) => CHALLENGES.find((c) => c.id === id);
  for (const id of ['d_headshots', 'd_ar', 'd_smg', 'd_rise', 'd_wins', 'd_assists', 'd_kills', 'd_matches', 'd_streak']) assert.ok(byId(id), id);
  assert.equal(byId('d_rise').metric, 'rises');
  assert.equal(byId('d_streak').mode, 'max');
  assert.ok(CHALLENGES.every((c) => c.xp > 0 && c.target > 0));
  assert.equal(new Set(CHALLENGES.map((c) => c.id)).size, CHALLENGES.length);
  assert.equal(metricValue('rises', tally({ rises: 2 })), 2);
  assert.equal(metricValue('rises', tally()), 0, 'an older tally without rises');
});

// --------------------------------------------------------- the live level ---

test('guaranteedFactor: 1 only when the record cannot pay less: company already past half of the whole match, or a first-3 match already counted', () => {
  const base = { companyMs: 0, liveMs: 0, remainingMs: 0, matches: 10, playedMs: 0 };
  assert.equal(guaranteedFactor({ ...base, companyMs: 60000, liveMs: 60000, remainingMs: 60000 }), 1, 'even alone from now on, half the match had people');
  assert.equal(guaranteedFactor({ ...base, companyMs: 60000, liveMs: 60000, remainingMs: 60001 }), BOTS_ONLY_XP_FACTOR, 'people leaving now could still make it bots only (A5)');
  assert.equal(guaranteedFactor({ ...base, companyMs: 1000, liveMs: 1000, remainingMs: 0 }), 1, 'at its very end with people all along: nothing left to flip');
  assert.equal(guaranteedFactor({ ...base, companyMs: 0, liveMs: 0, remainingMs: 0 }), BOTS_ONLY_XP_FACTOR, 'no sample yet: the record falls back to who is there at its end');
  assert.equal(guaranteedFactor({ ...base, companyMs: 0, liveMs: 30000, remainingMs: 0 }), BOTS_ONLY_XP_FACTOR, 'bots only');
  // A4: a first-3 match pays in full once it is counted, which is sure after 120 s of live play.
  const fresh = { ...base, matches: BOTS_ONLY_EXEMPT_MATCHES - 1, liveMs: 200000, remainingMs: 300000 };
  assert.equal(guaranteedFactor({ ...fresh, playedMs: COUNTED_MATCH_MIN_MS }), 1);
  assert.equal(guaranteedFactor({ ...fresh, playedMs: COUNTED_MATCH_MIN_MS - 1 }), BOTS_ONLY_XP_FACTOR, 'a match under 120 s is not counted: not exempt');
  assert.equal(guaranteedFactor({ ...fresh, matches: BOTS_ONLY_EXEMPT_MATCHES, playedMs: COUNTED_MATCH_MIN_MS }), BOTS_ONLY_XP_FACTOR, 'the 4th match is not exempt');
});

test('liveXp: what the record is sure to pay so far: kills (xpForKill), assists, confirms and denies, at the factor, rounded line by line as scoreMatch does', () => {
  const t = tally({ kills: 3, killXp: 300, assists: 3, confirms: 1, denies: 1 });
  assert.equal(liveXp(t, 1), 300 + 120 + 100 + 50);
  assert.equal(liveXp(t, 0.25), 75 + 30 + 25 + 13);
  const r = scoreMatch({ row: row(), tally: { ...t, botsOnly: true, counted: false }, wallMs: NOV14_NOON, challenges: [] });
  assert.equal(liveXp(t, 0.25), r.xpGain, 'the same rounding as the record');
});

test('invariant: whatever happens next, the record pays at least liveXp at the guaranteed factor (seeded random matches)', () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < 500; i++) {
    const matches = Math.floor(rnd() * 6);
    const liveMs = Math.floor(rnd() * 400000);
    const companyMs = Math.floor(rnd() * liveMs);
    const remainingMs = Math.floor(rnd() * 400000);
    const playedMs = liveMs;
    const now = tally({ kills: Math.floor(rnd() * 20), assists: Math.floor(rnd() * 8) });
    now.killXp = now.kills * XP.KILL;
    const factor = guaranteedFactor({ companyMs, liveMs, remainingMs, matches, playedMs });
    const said = liveXp(now, factor);
    // The rest of the match: more kills or none, people stay or go, counted or not.
    const moreLive = Math.floor(rnd() * remainingMs);
    const moreCompany = Math.floor(rnd() * moreLive);
    const end = { ...now, kills: now.kills + Math.floor(rnd() * 5), counted: playedMs + moreLive >= COUNTED_MATCH_MIN_MS };
    end.killXp = end.kills * XP.KILL;
    end.botsOnly = (companyMs + moreCompany) * 2 < liveMs + moreLive;
    const r = scoreMatch({ row: row({ matches }), tally: end, wallMs: NOV14_NOON, challenges: [] });
    assert.ok(r.xpGain >= said, `case ${i}: said ${said}, paid ${r.xpGain} (factor ${factor}, end ${r.xpFactor})`);
  }
});

// --------------------------------------------------------------- the server ---

before(async () => {
  await initMaps({ build: true });
});
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function setup({ humans = 2, settings = {} } = {}) {
  const t = await testAccounts();
  const h = createHarness({ humans, settings: { botCount: 0, ...settings }, accounts: t.accounts });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return { t, h };
}
function kill(h, killer, victim, cause = 'kr7') {
  const v = h.player(victim);
  killPlayer(h.match, v, killer.id, cause, false, v.state.x, v.state.y, v.state.z);
}
async function finish(h) {
  // The match's own clock ends the match (6.8): the phase's clock is the round's.
  h.match.matchEndsAt = h.match.time + 20;
  h.runUntil(() => h.match.phase === PHASE.POST, 2);
  await settle();
  h.drain();
}
/** Give a client a row `xp` short of `level`, and start this match's live progress from it (as a new match would). */
function nearLevel(t, h, c, level, short, extra = {}) {
  const id = t.accounts.ensureProfile(c.conn);
  t.store.updateProfile(id, { xp: totalXpFor(level) - short, matches: 10, ...extra });
  h.player(c).liveXp = t.accounts.liveXp(c.conn.identity);
  return id;
}
/** Everyone has had company all match, and the match is near its end: full XP is sure. */
function surely(h) {
  for (const p of h.match.players.values()) {
    p.liveMs = 2000000;
    p.companyMs = 2000000;
  }
  // The match's own clock is the one that ends the match (6.8).
  h.match.matchEndsAt = h.match.time + 60000;
}

test('server: a kill pays what xpForKill said, banked on the match player as it happens and carried in the tally', async () => {
  const { h } = await setup();
  const [a, b] = h.clients;
  kill(h, a, b);
  h.run(4);
  kill(h, a, b);
  const p = h.player(a);
  assert.equal(p.killXp, 2 * XP.KILL);
  const report = buildMatchReport(h.match, Date.now());
  assert.equal(report.players.find((x) => x.id === a.id).tally.killXp, 2 * XP.KILL);
  assert.equal(report.players.find((x) => x.id === b.id).tally.killXp, 0);
});

test('server: a guest\'s completed daily raises its xpAfter by the challenge\'s XP (paid, not held)', async () => {
  const { t, h } = await setup();
  const [a, b] = h.clients;
  const id = t.accounts.ensureProfile(a.conn);
  assert.equal(a.conn.identity.kind, 'guest');
  const day = periods(t.clock.now).daily.key;
  // Whatever today drew, its first (core) challenge is one step short; this match makes every core metric move.
  const def = drawChallenges(a.conn.identity.guestId, day, 'daily')[0];
  assert.equal(def.group, 'core');
  t.store.setChallenge(id, day, def.id, def.target - 1, 0);
  // A kills, B never does (Alpha wins); headshots, assists, rises and a 6-kill streak on top; counted.
  for (let i = 0; i < 6; i++) {
    kill(h, a, b, 'kr7');
    h.run(4);
  }
  const pa = h.player(a);
  pa.headshots += 6;
  pa.bestStreak = 6;
  pa.rises += 3;
  pa.score.assists += 6;
  h.match.liveStartedAt -= 130000;
  for (const p of h.match.players.values()) p.joinedAt -= 130000;
  await finish(h);
  const p = a.progress;
  const line = p.lines.find((l) => l.key === 'challenge' && l.label === def.label);
  assert.ok(line, `${def.id} completed`);
  assert.equal(line.held, false);
  assert.equal(p.xpAfter - p.xpBefore, p.lines.reduce((s, l) => s + l.xp, 0), 'every line is paid');
  assert.equal(t.store.getProfile(id).xp, p.xpAfter);
  assert.equal(t.store.getProfile(id).heldXp, 0);
});

test('server: a kill that crosses a level while full XP is sure sends `challenge {level}` once; the record then gives at least that level', async () => {
  const { t, h } = await setup();
  const [a, b] = h.clients;
  nearLevel(t, h, a, 5, 150);
  surely(h);
  kill(h, a, b);
  h.drain();
  assert.deepEqual(a.levels, [], 'one kill (100) does not cross');
  h.run(4);
  kill(h, a, b);
  h.drain();
  assert.deepEqual(a.levels, [5]);
  assert.ok(a.order.includes(S2C.CHALLENGE));
  h.run(4);
  kill(h, a, b);
  h.drain();
  assert.deepEqual(a.levels, [5], 'said once');
  assert.deepEqual(b.levels, []);
  await finish(h);
  assert.ok(a.progress.levelAfter >= 5);
  assert.equal(levelInfo(a.progress.xpAfter).level, a.progress.levelAfter);
});

test('server: no level is said while the record could still pay x0.25 (a bots-only match, people who may yet leave, a first-3 match under 120 s)', async () => {
  // Bots only (past the first three matches): never said, and the record indeed stays below.
  {
    const { t, h } = await setup({ humans: 1, settings: { botCount: 2, mode: 'ffa' } });
    const [a] = h.clients;
    nearLevel(t, h, a, 5, 150);
    const bots = [...h.match.players.values()].filter((p) => p.brain);
    for (let i = 0; i < 3; i++) {
      killPlayer(h.match, bots[i % bots.length], a.id, 'kr7', false, 0, 0, 0);
      h.run(4);
    }
    h.drain();
    assert.deepEqual(a.levels, []);
  }
  // People now, but most of the match still to come: they could leave and make it bots only (A5).
  {
    // A still bot on BRAVO: the kills must not wipe the side, or the round would end and the
    // break would take the kills out of the live phase (6.8).
    const { t, h } = await setup({ humans: 2, settings: { botCount: 1 } });
    const [a, b] = h.clients;
    nearLevel(t, h, a, 5, 150);
    for (const p of h.match.players.values()) {
      p.liveMs = 30000;
      p.companyMs = 30000;
    }
    h.match.matchEndsAt = h.match.time + 300000;
    kill(h, a, b);
    h.run(4);
    kill(h, a, b);
    h.drain();
    assert.deepEqual(a.levels, []);
    // Later the same XP is sure (company past half of the whole match): the next kill says it.
    surely(h);
    h.run(4);
    kill(h, a, b);
    h.drain();
    assert.deepEqual(a.levels, [5]);
  }
  // A first-3 player alone with bots: said only once the match is sure to count (120 s of live play).
  {
    const { t, h } = await setup({ humans: 1, settings: { botCount: 2, mode: 'ffa' } });
    const [a] = h.clients;
    nearLevel(t, h, a, 2, 150, { matches: 0 });
    h.match.matchEndsAt = h.match.time + 600000;
    const bots = [...h.match.players.values()].filter((p) => p.brain);
    killPlayer(h.match, bots[0], a.id, 'kr7', false, 0, 0, 0);
    h.run(4);
    killPlayer(h.match, bots[1], a.id, 'kr7', false, 0, 0, 0);
    h.drain();
    assert.deepEqual(a.levels, [], 'under 120 s it may not count');
    h.match.liveStartedAt -= COUNTED_MATCH_MIN_MS;
    for (const p of h.match.players.values()) p.joinedAt -= COUNTED_MATCH_MIN_MS;
    h.run(4);
    killPlayer(h.match, bots[0], a.id, 'kr7', false, 0, 0, 0);
    h.drain();
    assert.deepEqual(a.levels, [2]);
    await finish(h);
    assert.ok(a.progress.levelAfter >= 2);
  }
});

test('server: a rise ticks the rise challenge live (downs.js), and the tally carries the rises to the record', async () => {
  const { t, h } = await setup({ settings: { mode: 'rise' } });
  const [a] = h.clients;
  const def = CHALLENGE_BY_ID.d_rise;
  h.player(a).live = [{ id: def.id, label: def.label, metric: def.metric, mode: def.mode, target: def.target, base: 0 }];
  // Company all match, so live ticks are shown (A5).
  for (const p of h.match.players.values()) {
    p.liveMs = 10000;
    p.companyMs = 10000;
  }
  const pa = h.player(a);
  pa.state.downed = true;
  risePlayer(h.match, pa, h.clients[1].id);
  h.drain();
  assert.deepEqual(a.ticks.map((x) => [x.id, x.progress, x.target]), [['d_rise', 1, 3]]);
  const report = buildMatchReport(h.match, t.clock.now);
  assert.equal(report.players.find((x) => x.id === a.id).tally.rises, 1);
});

test('server: a sign-in that changes who is on the socket mid-match stops the live level (its base XP is someone else\'s now)', async () => {
  const { t, h } = await setup();
  const [a, b] = h.clients;
  nearLevel(t, h, a, 5, 150);
  surely(h);
  // The socket becomes another profile (a sign-in rebind) before the crossing kill.
  a.conn.identity = { ...a.conn.identity, kind: 'account', profileId: 999 };
  kill(h, a, b);
  h.run(4);
  kill(h, a, b);
  h.drain();
  assert.deepEqual(a.levels, []);
  void tickChallenges;
});

test('server: a first-3 player alone with bots (the guided first matches, whose challenges count) sees its challenge ticks once the match is sure to count', async () => {
  const { t, h } = await setup({ humans: 1, settings: { botCount: 2, mode: 'ffa' } });
  const [a] = h.clients;
  nearLevel(t, h, a, 30, 5000, { matches: 1 });
  const def = CHALLENGE_BY_ID.d_kills;
  h.player(a).live = [{ id: def.id, label: def.label, metric: def.metric, mode: def.mode, target: def.target, period: 'daily', base: 3 }];
  h.match.matchEndsAt = h.match.time + 600000;
  const bots = [...h.match.players.values()].filter((p) => p.brain);
  killPlayer(h.match, bots[0], a.id, 'kr7', false, 0, 0, 0);
  h.drain();
  assert.deepEqual(a.ticks, [], 'under 120 s the match may not count: no tick');
  h.match.liveStartedAt -= COUNTED_MATCH_MIN_MS;
  for (const p of h.match.players.values()) p.joinedAt -= COUNTED_MATCH_MIN_MS;
  h.run(4);
  killPlayer(h.match, bots[1], a.id, 'kr7', false, 0, 0, 0);
  h.drain();
  assert.deepEqual(a.ticks.map((x) => [x.id, x.progress, x.period]), [['d_kills', 5, 'daily']], 'counted for sure: its challenges move, and say so');
  // Past the first three, a bots-only match moves nothing and ticks nothing (A1).
  const b = await setup({ humans: 1, settings: { botCount: 2, mode: 'ffa' } });
  const [c] = b.h.clients;
  nearLevel(b.t, b.h, c, 30, 5000, { matches: 3 });
  b.h.player(c).live = [{ id: def.id, label: def.label, metric: def.metric, mode: def.mode, target: def.target, period: 'daily', base: 3 }];
  b.h.match.liveStartedAt -= COUNTED_MATCH_MIN_MS;
  for (const p of b.h.match.players.values()) p.joinedAt -= COUNTED_MATCH_MIN_MS;
  const bot = [...b.h.match.players.values()].find((p) => p.brain);
  killPlayer(b.h.match, bot, c.id, 'kr7', false, 0, 0, 0);
  b.h.drain();
  assert.deepEqual(c.ticks, []);
});

test('server: the daily set is paid once, by the match that finishes it, with nothing new stored (no migration: the challenge rows are the record)', async () => {
  const { t, h } = await setup();
  const [a, b] = h.clients;
  const id = t.accounts.ensureProfile(a.conn);
  const day = periods(t.clock.now).daily.key;
  const draw = drawChallenges(a.conn.identity.guestId, day, 'daily');
  // Two of today's three done; the first (core) one step short.
  for (const c of draw.slice(1)) t.store.setChallenge(id, day, c.id, c.target, t.clock.now);
  t.store.setChallenge(id, day, draw[0].id, draw[0].target - 1, 0);
  for (let i = 0; i < 6; i++) {
    kill(h, a, b, 'kr7');
    h.run(4);
  }
  const pa = h.player(a);
  pa.headshots += 6;
  pa.bestStreak = 6;
  pa.rises += 3;
  pa.score.assists += 6;
  h.match.liveStartedAt -= 130000;
  for (const p of h.match.players.values()) p.joinedAt -= 130000;
  await finish(h);
  const set = a.progress.lines.filter((l) => l.key === 'dailySet');
  assert.deepEqual(set.map((l) => l.xp), [DAILY_SET_XP], 'the set, once');
  const rows = t.store.getChallenges(id, [day]);
  assert.equal(rows.length, 4, 'the three challenge rows and the set marker row (the existing table: no migration)');
  assert.ok(rows.every((r) => r.doneAt > 0));
  assert.ok(rows.some((r) => r.challengeId === SET_ID), 'the set is marked paid for the day');
  // The next match that day finds the set done: nothing more.
  const scored = scoreMatch({
    row: { ...t.store.getProfile(id), kind: 'guest' }, tally: tally({ kills: 2 }), wallMs: t.clock.now,
    challenges: draw.map((def) => ({ def, periodKey: day, progress: def.target, done: true })),
  });
  assert.ok(!scored.lines.some((l) => l.key === 'dailySet'));
});

// ------------------------------------------------------------ review fixes (2026-11-29) ---

test('core dailies are all finishable in Rise, the default PLAY mode: the rise challenge is a style daily', () => {
  const finishable = new Set(['kills', 'headshots', 'wins', 'assists', 'matches', 'streak']);
  const core = CHALLENGES.filter((c) => c.period === 'daily' && c.group === 'core');
  assert.ok(core.length >= 6);
  for (const c of core) assert.ok(finishable.has(c.metric), `${c.id} (${c.metric}) moves in any Rise match`);
  assert.equal(CHALLENGE_BY_ID.d_rise.group, 'style', 'rises happen only in Rise');
});

test('legacyDailyDraw is the draw of the rules before 2026-11-29, id for id (fixtures from e55dcd4)', () => {
  const fixtures = [
    [1, 'd2026-11-29', ['d_knife', 'd_sidearm', 'd_smg']], [1, 'd2026-12-03', ['d_wins', 'd_sniper', 'd_br']],
    [7, 'd2026-11-29', ['d_sidearm', 'd_kills', 'd_assists']], [7, 'd2026-12-03', ['d_sidearm', 'd_headshots', 'd_kills']],
    [42, 'd2026-11-29', ['d_ar', 'd_wins', 'd_frag']], [42, 'd2026-12-03', ['d_ar', 'd_br', 'd_wins']],
    ['a3f9c0de11', 'd2026-11-29', ['d_smg', 'd_assists', 'd_sidearm']], ['a3f9c0de11', 'd2026-12-03', ['d_sniper', 'd_wins', 'd_ar']],
    ['merge-guest', 'd2026-11-29', ['d_assists', 'd_headshots', 'd_frag']], ['merge-guest', 'd2026-12-03', ['d_ar', 'd_assists', 'd_shotgun']],
  ];
  for (const [seed, day, ids] of fixtures) assert.deepEqual(legacyDailyDraw(seed, day).map((c) => c.id), ids, `${seed} ${day}`);
});

test('drawFor: a day with progress stored under the old draw keeps that draw until 00:00 UTC; with none, or progress in the new draw, the new one', () => {
  const day = 'd2026-11-29';
  const fresh = drawChallenges(1, day, 'daily');
  assert.deepEqual(drawFor(1, day, 'daily', []), fresh, 'nothing stored: the new draw');
  assert.deepEqual(drawFor(1, day, 'daily', [fresh[0].id]), fresh, 'progress in the new draw: the new draw');
  // Seed 1 drew knife, sidearm, smg under the old rules that day; progress on the knife keeps them all.
  const old = drawFor(1, day, 'daily', ['d_knife']);
  assert.deepEqual(old.map((c) => c.id), ['d_knife', 'd_sidearm', 'd_smg']);
  assert.deepEqual(drawFor(1, day, 'daily', ['d_knife', SET_ID]).map((c) => c.id), ['d_knife', 'd_sidearm', 'd_smg'], 'the set marker is no challenge');
  // The next day has nothing stored: the new draw.
  assert.deepEqual(drawFor(1, 'd2026-11-30', 'daily', []), drawChallenges(1, 'd2026-11-30', 'daily'));
  // Progress in neither draw (a draw gone stale): the new one. A week is never redrawn.
  assert.deepEqual(drawFor(1, day, 'daily', ['d_zzz']), fresh);
  assert.deepEqual(drawFor(1, 'w2026-11-23', 'weekly', ['w_kills']), drawChallenges(1, 'w2026-11-23', 'weekly'));
});

test('scoreMatch: a set already paid that day (setPaid) is never paid again: one set bonus a person a day', () => {
  const today = utcDay(NOV14_NOON);
  const challenges = [ch('d_kills', 25, true), ch('d_assists', 0), ch('d_knife', 2, true)];
  const once = scoreMatch({ row: row({ lastMatchDay: today }), tally: tally({ assists: 8 }), wallMs: NOV14_NOON, challenges });
  assert.ok(once.lines.some((l) => l.key === 'dailySet'));
  const twice = scoreMatch({ row: row({ lastMatchDay: today }), tally: tally({ assists: 8 }), wallMs: NOV14_NOON, challenges, setPaid: true });
  assert.ok(!twice.lines.some((l) => l.key === 'dailySet'));
});

/** Finish today's set for `c` in the harness match: two dailies done in the store, the first core one a step short, then a counted win. */
async function finishSet(t, h, c, other) {
  const id = t.accounts.ensureProfile(c.conn);
  const day = periods(t.clock.now).daily.key;
  const seed = c.conn.identity.kind === 'guest' ? c.conn.identity.guestId : id;
  const draw = drawChallenges(seed, day, 'daily');
  for (const d of draw.slice(1)) t.store.setChallenge(id, day, d.id, d.target, t.clock.now);
  t.store.setChallenge(id, day, draw[0].id, draw[0].target - 1, 0);
  for (let i = 0; i < 6; i++) {
    kill(h, c, other, 'kr7');
    h.run(4);
  }
  const pc = h.player(c);
  pc.headshots += 6;
  pc.bestStreak = 6;
  pc.rises += 3;
  pc.score.assists += 6;
  h.match.liveStartedAt -= 130000;
  for (const p of h.match.players.values()) p.joinedAt -= 130000;
  await finish(h);
  return { id, day, draw };
}

test('server: a guest\'s set paid today, merged into an account, is the account\'s set for today: no second +1,000', async () => {
  const { t, h } = await setup();
  const [a, b] = h.clients;
  const g = await finishSet(t, h, a, b);
  assert.equal(a.progress.lines.filter((l) => l.key === 'dailySet').length, 1, 'the guest\'s set');
  const acct = t.store.createAccount({ googleSub: 's', email: 's@x', name: 'S', now: t.clock.now, referralCode: 'SSSSSS', referredBy: null });
  assert.ok(t.accounts.mergeGuest(a.conn.identity.guestId, acct.id) > 0);
  assert.ok(t.store.getChallenges(acct.id, [g.day]).some((r) => r.challengeId === SET_ID), 'the merge carries the day\'s set');
  // The account finishes its own three the same day: the challenges pay, the set does not.
  const draw = drawChallenges(acct.id, g.day, 'daily');
  const scored = scoreMatch({
    row: { ...t.store.getProfile(acct.id), kind: 'account' }, tally: tally({ kills: 30, assists: 9, headshots: 9, bestStreak: 6, rises: 3, won: true, killsBy: {} }), wallMs: t.clock.now,
    challenges: draw.map((def) => ({ def, periodKey: g.day, progress: 0, done: false })),
    setPaid: t.store.getChallenges(acct.id, [g.day]).some((r) => r.challengeId === SET_ID),
  });
  assert.ok(!scored.lines.some((l) => l.key === 'dailySet'));
});

/** The live step's state for a socket: company all match and the end near, so the record's XP is sure. */
function sureNow(h, endInMs = 60000) {
  for (const p of h.match.players.values()) {
    p.liveMs = 2000000;
    p.companyMs = 2000000;
  }
  h.match.matchEndsAt = h.match.time + endInMs;
}

/**
 * Today's set state for `c`'s live step, made by hand: today's three dailies `ids`, those done before the
 * match, the kill challenge one short of done, and the day's end `endsIn` ms of wall time from now.
 */
function liveSet(t, h, c, { setPaid = false, endsIn = 3600000 } = {}) {
  const id = t.accounts.ensureProfile(c.conn);
  const def = CHALLENGE_BY_ID.d_kills;
  h.player(c).live = [{ id: def.id, label: def.label, metric: def.metric, mode: def.mode, target: def.target, period: 'daily', base: def.target - 1 }];
  h.player(c).liveXp = {
    profileId: id, xp: 0, matches: 10, said: 1, timeAt: h.match.time, wallAt: t.clock.now, dayEndsAt: t.clock.now + endsIn,
    setPaid, dailies: ['d_kills', 'd_headshots', 'd_knife'], dailiesDone: ['d_headshots', 'd_knife'],
  };
}

test('accounts.liveXp: today\'s draw for the live step: its dailies, those done, whether the set was paid, the day\'s end', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 1, settings: { botCount: 0 }, accounts: t.accounts });
  const [a] = h.clients;
  const id = t.accounts.ensureProfile(a.conn);
  const day = periods(t.clock.now);
  const draw = drawChallenges(a.conn.identity.guestId, day.daily.key, 'daily');
  t.store.setChallenge(id, day.daily.key, draw[1].id, draw[1].target, t.clock.now);
  let lx = t.accounts.liveXp(a.conn.identity);
  assert.deepEqual(lx.dailies, draw.map((d) => d.id));
  assert.deepEqual(lx.dailiesDone, [draw[1].id]);
  assert.equal(lx.setPaid, false);
  assert.equal(lx.dayEndsAt, day.daily.endsAt);
  assert.equal(lx.wallAt, t.clock.now);
  t.store.setChallenge(id, day.daily.key, SET_ID, 1, t.clock.now);
  lx = t.accounts.liveXp(a.conn.identity);
  assert.equal(lx.setPaid, true, 'a set paid today (another room, a merged guest)');
});

test('server: the set beat is the server\'s: `challenge {setComplete}` once, when the last daily completes and the record is sure to pay it', async () => {
  const { t, h } = await setup();
  const [a, b] = h.clients;
  liveSet(t, h, a);
  sureNow(h);
  kill(h, a, b);
  h.drain();
  assert.deepEqual(a.ticks.map((x) => [x.id, x.done]), [['d_kills', true]]);
  assert.equal(a.sets, 1, 'said once, with the tick that finished it');
  h.run(4);
  kill(h, a, b);
  h.drain();
  assert.equal(a.sets, 1, 'never twice');
});

test('server: no set beat when the record could still not pay it: a bots-only end still possible, the set paid today, a match that may end after 00:00 UTC', async () => {
  // People may still leave (most of the match to come): the challenge ticks (A5 so far), the set waits.
  let s = await setup();
  liveSet(s.t, s.h, s.h.clients[0]);
  for (const p of s.h.match.players.values()) {
    p.liveMs = 30000;
    p.companyMs = 30000;
  }
  s.h.match.matchEndsAt = s.h.match.time + 300000;
  kill(s.h, s.h.clients[0], s.h.clients[1]);
  s.h.drain();
  assert.ok(s.h.clients[0].ticks.some((x) => x.done));
  assert.equal(s.h.clients[0].sets, 0, 'a bots-only end is still possible');
  // ... and once it is sure, the next live step says it.
  sureNow(s.h);
  s.h.run(4);
  s.h.player(s.h.clients[0]).score.assists += 1;
  tickChallenges(s.h.match, s.h.player(s.h.clients[0]));
  s.h.drain();
  assert.equal(s.h.clients[0].sets, 1, 'said once sure');
  // Paid today already.
  s = await setup();
  liveSet(s.t, s.h, s.h.clients[0], { setPaid: true });
  sureNow(s.h);
  kill(s.h, s.h.clients[0], s.h.clients[1]);
  s.h.drain();
  assert.equal(s.h.clients[0].sets, 0, 'paid today already');
  // The day ends before the match surely does: the record would credit tomorrow.
  s = await setup();
  liveSet(s.t, s.h, s.h.clients[0], { endsIn: 30000 });
  sureNow(s.h, 60000);
  kill(s.h, s.h.clients[0], s.h.clients[1]);
  s.h.drain();
  assert.equal(s.h.clients[0].sets, 0, 'it could end tomorrow');
});

test('server: past 00:00 UTC a running match shows no ticks of the old day\'s draw (the record credits the new day)', async () => {
  const { t, h } = await setup();
  const [a, b] = h.clients;
  const def = CHALLENGE_BY_ID.d_kills;
  const midnight = (utcDay(t.clock.now) + 1) * 86400000;
  t.clock.now = midnight - 5000;
  t.accounts.ensureProfile(a.conn);
  h.player(a).live = [{ id: def.id, label: def.label, metric: def.metric, mode: def.mode, target: def.target, period: 'daily', base: 3 }];
  h.player(a).liveXp = t.accounts.liveXp(a.conn.identity);
  h.player(a).liveXp.timeAt = h.match.time;
  for (const p of h.match.players.values()) {
    p.liveMs = 10000;
    p.companyMs = 10000;
  }
  kill(h, a, b);
  h.drain();
  assert.equal(a.ticks.length, 1, 'before midnight: the tick');
  h.run(6);
  kill(h, a, b);
  h.drain();
  assert.equal(a.ticks.length, 1, 'after midnight (match clock moved 6 s past it): none');
});

test('server: a match start pushes a fresh profile to each human (today\'s draw), and the day turn pushes one to every socket', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, settings: { botCount: 0 }, accounts: t.accounts });
  h.run(LIVE_AFTER);
  const [a] = h.clients;
  // The harness binds with no welcome: the profile before its matchStart is the match's own push.
  const atStart = a.order.slice(0, a.order.indexOf(S2C.MATCH_START)).filter((x) => x === S2C.PROFILE).length;
  assert.ok(atStart >= 1, `${atStart} profiles by the match start`);
  const before = a.order.filter((x) => x === S2C.PROFILE).length;
  t.clock.now = (utcDay(t.clock.now) + 1) * 86400000 + 1000;
  t.accounts.dayTurn();
  h.drain();
  assert.equal(a.order.filter((x) => x === S2C.PROFILE).length, before + 1);
  assert.equal(a.profile.challenges.find((c) => c.period === 'daily').endsAt, (utcDay(t.clock.now) + 1) * 86400000, 'the new day\'s draw');
});

test('server: a profile with progress stored today under the old draw sees, plays and records that draw until 00:00 UTC (ship day loses nothing)', async () => {
  const t = await testAccounts();
  const day = periods(t.clock.now).daily.key;
  // A guest (fixed id) whose old and new draws differ today.
  let guestId = '';
  for (let i = 0; i < 50 && !guestId; i++) {
    const g = `ship-guest-${i}`;
    if (legacyDailyDraw(g, day).some((c) => !drawChallenges(g, day, 'daily').some((f) => f.id === c.id))) guestId = g;
  }
  const r = t.store.createGuest(guestId, t.clock.now);
  const identity = { kind: 'guest', profileId: r.id, guestId };
  const old = legacyDailyDraw(guestId, day);
  const oldOnly = old.find((c) => !drawChallenges(guestId, day, 'daily').some((f) => f.id === c.id));
  // Progress on an old-only daily, made before the ship.
  t.store.setChallenge(r.id, day, oldOnly.id, 1, 0);
  const ids = (list) => list.filter((c) => c.period === 'daily').map((c) => c.id);
  assert.deepEqual(ids(t.accounts.profileView(identity).challenges), old.map((c) => c.id), 'Home shows the old three');
  assert.deepEqual(ids(t.accounts.liveChallenges(identity)), old.map((c) => c.id), 'the match ticks them');
  assert.deepEqual(t.accounts.liveXp(identity).dailies, old.map((c) => c.id), 'the set beat reads them');
  // The record credits them.
  const sent = [];
  const conn = { id: 9, identity, sendMsg: (type, m) => sent.push(m) };
  t.accounts.recordMatch({ matchId: 1, endedAt: 0, wallMs: t.clock.now, rated: false, lobby: [], players: [{ id: 1, conn, identity, team: 0, tally: tally({ kills: 2 }) }] });
  const progress = sent.find((m) => m && m.progress).progress;
  assert.deepEqual(progress.challenges.filter((c) => c.period === 'daily').map((c) => c.id), old.map((c) => c.id), 'the record credits them');
  // The next day: the new draw.
  t.clock.now = (utcDay(t.clock.now) + 1) * 86400000 + 1000;
  const next = periods(t.clock.now).daily.key;
  assert.deepEqual(ids(t.accounts.profileView(identity).challenges), drawChallenges(guestId, next, 'daily').map((c) => c.id));
});
