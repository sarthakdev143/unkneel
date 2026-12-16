// server/accounts/rules.js: XP lines, the challenge table and draw, periods,
// the login streak and the bot-match rule (ruling A1). Pure functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  XP, BOTS_ONLY_XP_FACTOR, BOTS_ONLY_EXEMPT_MATCHES, COUNTED_MATCH_MIN_MS, CHALLENGES, utcDay, periods, touchStreak, streakBonus, drawChallenges, metricValue, scoreMatch,
  xpForKill, killsXp, liveXp,
} from '../server/accounts/rules.js';
import { MEDAL, MEDAL_XP } from '../shared/constants.js';

const DAY = 86400000;
const NOV14_NOON = Date.UTC(2026, 10, 14, 12); // a Saturday

function row(overrides = {}) {
  return { id: 7, kind: 'account', xp: 0, heldXp: 0, lastMatchDay: -1, streakDays: 1, ...overrides };
}
function tally(overrides = {}) {
  return { kills: 0, deaths: 0, assists: 0, headshots: 0, bestStreak: 0, shots: 0, hits: 0, killsBy: {}, won: false, counted: true, botsOnly: false, ...overrides };
}
const byId = (id) => CHALLENGES.find((c) => c.id === id);

test('scoreMatch: 12 kills, 3 assists, a counted win on the first match of the day at streak 3 → kills 1200, assists 120, win 500, complete 250, firstOfDay 750, streak 200 = 3020', () => {
  const r = scoreMatch({ row: row({ streakDays: 3, lastMatchDay: utcDay(NOV14_NOON) - 1 }), tally: tally({ kills: 12, assists: 3, won: true }), wallMs: NOV14_NOON, challenges: [] });
  assert.deepEqual(r.lines.map((l) => [l.key, l.count, l.xp, l.held]), [
    ['kills', 12, 1200, false], ['assists', 3, 120, false], ['win', 1, 500, false], ['complete', 1, 250, false], ['firstOfDay', 1, 750, false], ['streak', 3, 200, false],
  ]);
  assert.deepEqual(r.lines.map((l) => l.label), ['Kills', 'Assists', 'Victory', 'Match complete', 'First match of the day', 'Streak day 3']);
  assert.equal(r.xpGain, 3020);
  assert.equal(r.heldGain, 0);
  assert.equal(r.firstOfDay, true);
  assert.equal(r.lastMatchDay, utcDay(NOV14_NOON));
  assert.equal(XP.KILL, 100);
  assert.equal(COUNTED_MATCH_MIN_MS, 120000);
});

test('scoreMatch: not counted → kills and assists only; a second counted match the same day has no firstOfDay or streak', () => {
  const today = utcDay(NOV14_NOON);
  const late = scoreMatch({ row: row({ streakDays: 5, lastMatchDay: today - 1 }), tally: tally({ kills: 2, assists: 1, won: true, counted: false }), wallMs: NOV14_NOON, challenges: [] });
  assert.deepEqual(late.lines.map((l) => l.key), ['kills', 'assists']);
  assert.equal(late.xpGain, 240);
  assert.equal(late.firstOfDay, false);
  assert.equal(late.lastMatchDay, today - 1, 'an uncounted match does not use up the first-of-day bonus');
  const second = scoreMatch({ row: row({ streakDays: 5, lastMatchDay: today }), tally: tally({ kills: 1 }), wallMs: NOV14_NOON, challenges: [] });
  assert.deepEqual(second.lines.map((l) => l.key), ['kills', 'complete']);
  assert.equal(second.xpGain, 350);
  const zero = scoreMatch({ row: row(), tally: tally({ counted: false }), wallMs: NOV14_NOON, challenges: [] });
  assert.deepEqual(zero.lines, []);
  assert.equal(zero.xpGain, 0);
});

test('scoreMatch: the period is the end time: a row whose lastMatchDay is yesterday gets firstOfDay for a match ending 00:00:05 UTC', () => {
  const end = Date.UTC(2026, 10, 15, 0, 0, 5);
  const r = scoreMatch({ row: row({ lastMatchDay: utcDay(end) - 1 }), tally: tally(), wallMs: end, challenges: [] });
  assert.equal(r.firstOfDay, true);
  assert.equal(r.lastMatchDay, utcDay(end));
  assert.ok(r.lines.some((l) => l.key === 'firstOfDay'));
});

test('scoreMatch: a guest completing d_kills (24 → 25) is paid as an account is (progression, 2026-11-29: nothing is held any more)', () => {
  const today = utcDay(NOV14_NOON);
  const def = byId('d_kills');
  const r = scoreMatch({
    row: row({ kind: 'guest', lastMatchDay: today }), tally: tally({ kills: 3 }), wallMs: NOV14_NOON,
    challenges: [{ def, periodKey: 'd2026-11-14', progress: 24, done: false }, { def: byId('d_knife'), periodKey: 'd2026-11-14', progress: 0, done: false }],
  });
  const line = r.lines.find((l) => l.key === 'challenge');
  assert.deepEqual(line, { key: 'challenge', label: 'Get 25 kills', count: 1, xp: 600, held: false });
  assert.equal(r.heldGain, 0);
  assert.equal(r.xpGain, 300 + 250 + 600);
  assert.deepEqual(r.challengeUpdates.map((u) => [u.def.id, u.before, u.after, u.done, u.completedNow]), [['d_kills', 24, 25, true, true], ['d_knife', 0, 0, false, false]]);
  const acct = scoreMatch({ row: row({ lastMatchDay: today }), tally: tally({ kills: 3 }), wallMs: NOV14_NOON, challenges: [{ def, periodKey: 'd2026-11-14', progress: 24, done: false }, { def: byId('d_knife'), periodKey: 'd2026-11-14', progress: 0, done: false }] });
  assert.equal(acct.heldGain, 0);
  assert.equal(acct.xpGain, 300 + 250 + 600, 'an account banks the challenge XP');
  const already = scoreMatch({ row: row({ lastMatchDay: today }), tally: tally({ kills: 3 }), wallMs: NOV14_NOON, challenges: [{ def, periodKey: 'd2026-11-14', progress: 25, done: true }] });
  assert.ok(!already.lines.some((l) => l.key === 'challenge'), 'a done challenge pays once');
  assert.deepEqual(already.challengeUpdates.map((u) => [u.before, u.after, u.completedNow]), [[25, 25, false]]);
});

test('scoreMatch: w_streak is max-mode: before 6, bestStreak 4 → stays 6; bestStreak 11 → 10 and done', () => {
  const def = byId('w_streak');
  assert.equal(def.mode, 'max');
  const low = scoreMatch({ row: row(), tally: tally({ bestStreak: 4 }), wallMs: NOV14_NOON, challenges: [{ def, periodKey: 'w2026-11-09', progress: 6, done: false }] });
  assert.deepEqual(low.challengeUpdates.map((u) => [u.before, u.after, u.done]), [[6, 6, false]]);
  const high = scoreMatch({ row: row(), tally: tally({ bestStreak: 11 }), wallMs: NOV14_NOON, challenges: [{ def, periodKey: 'w2026-11-09', progress: 6, done: false }] });
  assert.deepEqual(high.challengeUpdates.map((u) => [u.before, u.after, u.done, u.completedNow]), [[6, 10, true, true]]);
  assert.equal(high.lines.find((l) => l.key === 'challenge').xp, 2500);
});

test('scoreMatch: a bots-only match pays x0.25 and never counts for first-of-day, the streak or challenges (ruling A1)', () => {
  const today = utcDay(NOV14_NOON);
  const def = byId('d_kills');
  const r = scoreMatch({
    row: row({ streakDays: 4, lastMatchDay: today - 1, matches: BOTS_ONLY_EXEMPT_MATCHES }), tally: tally({ kills: 12, assists: 3, won: true, botsOnly: true }), wallMs: NOV14_NOON,
    challenges: [{ def, periodKey: 'd2026-11-14', progress: 24, done: false }],
  });
  assert.equal(BOTS_ONLY_XP_FACTOR, 0.25);
  assert.equal(r.xpFactor, 0.25);
  assert.deepEqual(r.lines.map((l) => [l.key, l.xp]), [['kills', 300], ['assists', 30], ['win', 125], ['complete', 63]]);
  assert.equal(r.xpGain, 518);
  assert.equal(r.firstOfDay, false);
  assert.equal(r.lastMatchDay, today - 1, 'the first-of-day bonus waits for a match with people');
  assert.deepEqual(r.challengeUpdates, []);
});

test('scoreMatch: a player\'s first BOTS_ONLY_EXEMPT_MATCHES counted matches lift every bots-only exclusion: full XP, first-of-day, the streak bonus and challenges (ruling A4, widened)', () => {
  assert.equal(BOTS_ONLY_EXEMPT_MATCHES, 3);
  const today = utcDay(NOV14_NOON);
  const def = byId('d_kills');
  const play = (matches, counted = true) => scoreMatch({
    row: row({ lastMatchDay: today - 1, matches }), tally: tally({ kills: 12, assists: 3, won: true, botsOnly: true, counted }), wallMs: NOV14_NOON,
    challenges: [{ def, periodKey: 'd2026-11-14', progress: 24, done: false }, { def: byId('d_knife'), periodKey: 'd2026-11-14', progress: 0, done: false }],
  });
  for (const matches of [0, 1, 2]) {
    const r = play(matches);
    assert.equal(r.xpFactor, 1, `counted match ${matches + 1}`);
    assert.equal(r.exempt, true);
    assert.deepEqual(r.lines.map((l) => [l.key, l.xp]), [['kills', 1200], ['assists', 120], ['win', 500], ['complete', 250], ['firstOfDay', 750], ['challenge', 600]]);
    assert.equal(r.firstOfDay, true);
    assert.equal(r.lastMatchDay, today);
    assert.deepEqual(r.challengeUpdates.map((u) => [u.after, u.completedNow]), [[25, true], [0, false]]);
  }
  const fourth = play(3);
  assert.equal(fourth.xpFactor, 0.25, 'the 4th counted match pays x0.25');
  assert.equal(fourth.exempt, false);
  assert.equal(fourth.firstOfDay, false);
  assert.deepEqual(fourth.challengeUpdates, []);
  // The pin: a new player's first counted match, lost with 0 kills against bots only, crosses level 2.
  const lost = scoreMatch({ row: row({ kind: 'guest', matches: 0, lastMatchDay: -1, streakDays: 1 }), tally: tally({ kills: 0, won: false, botsOnly: true }), wallMs: NOV14_NOON, challenges: [] });
  assert.ok(lost.xpGain >= 800, `${lost.xpGain} XP reaches level 2`);
  assert.equal(play(0, false).xpFactor, 0.25, 'an uncounted match is not one of the three');
  assert.equal(scoreMatch({ row: row(), tally: tally({ kills: 1 }), wallMs: NOV14_NOON, challenges: [] }).xpFactor, 1, 'a match with people pays in full');
});

test('drawChallenges: 3 distinct dailies and 2 distinct weeklies, identical for the same (profile, period), different across ≥ 8 of 10 profiles', () => {
  const key = (list) => list.map((c) => c.id).sort().join(',');
  const d = drawChallenges(1, 'd2026-11-14', 'daily');
  const w = drawChallenges(1, 'w2026-11-09', 'weekly');
  assert.equal(d.length, 3);
  assert.equal(new Set(d.map((c) => c.id)).size, 3);
  assert.ok(d.every((c) => c.period === 'daily'));
  assert.equal(w.length, 2);
  assert.equal(new Set(w.map((c) => c.id)).size, 2);
  assert.ok(w.every((c) => c.period === 'weekly'));
  assert.deepEqual(drawChallenges(1, 'd2026-11-14', 'daily'), d);
  let different = 0;
  for (let p = 2; p <= 11; p++) if (key(drawChallenges(p, 'd2026-11-14', 'daily')) !== key(d)) different++;
  assert.ok(different >= 8, `${different} of 10 differ`);
  assert.notEqual(key(drawChallenges(1, 'd2026-11-15', 'daily')) + key(drawChallenges(1, 'd2026-11-16', 'daily')), key(d) + key(d), 'the next days draw again');
  // The pools are derived, not pinned: the RISE purge (21b) took d_rise out of the daily pool
  // (15 -> 14), and a stale constant here must not fail a correct draw. What must hold is that
  // the draw stays inside the actual pool and the pool can always fill it.
  const dailyPool = CHALLENGES.filter((c) => c.period === 'daily');
  const weeklyPool = CHALLENGES.filter((c) => c.period === 'weekly');
  assert.ok(dailyPool.length >= d.length && weeklyPool.length >= w.length, 'each pool can fill its draw');
  assert.ok(d.every((c) => dailyPool.includes(c)), 'every daily drawn is in the daily pool');
  assert.ok(w.every((c) => weeklyPool.includes(c)), 'every weekly drawn is in the weekly pool');
  assert.equal(new Set(CHALLENGES.map((c) => c.id)).size, CHALLENGES.length);
});

test('periods: Sunday 23:59 UTC and Monday 00:00 UTC fall in different weeks; endsAt is the next boundary', () => {
  const sunday = Date.UTC(2026, 10, 15, 23, 59);
  const monday = Date.UTC(2026, 10, 16, 0, 0);
  const a = periods(sunday);
  const b = periods(monday);
  assert.equal(a.weekly.key, 'w2026-11-09');
  assert.equal(b.weekly.key, 'w2026-11-16');
  assert.equal(a.weekly.endsAt, monday);
  assert.equal(b.weekly.endsAt, monday + 7 * DAY);
  assert.equal(a.daily.key, 'd2026-11-15');
  assert.equal(a.daily.endsAt, monday);
  assert.equal(b.daily.key, 'd2026-11-16');
  assert.equal(b.daily.endsAt, monday + DAY);
  assert.equal(periods(NOV14_NOON).weekly.key, 'w2026-11-09');
  assert.equal(periods(NOV14_NOON).daily.key, 'd2026-11-14');
});

test('touchStreak: same day → null; yesterday → +1; two days ago keeps the count; three days ago → 1', () => {
  assert.equal(touchStreak({ streakDays: 3, lastLoginDay: 100 }, 100), null);
  assert.deepEqual(touchStreak({ streakDays: 3, lastLoginDay: 99 }, 100), { streakDays: 4, lastLoginDay: 100 });
  assert.deepEqual(touchStreak({ streakDays: 3, lastLoginDay: 98 }, 100), { streakDays: 3, lastLoginDay: 100 }, 'grace day: keeps the count');
  assert.deepEqual(touchStreak({ streakDays: 3, lastLoginDay: 97 }, 100), { streakDays: 1, lastLoginDay: 100 });
  assert.deepEqual(touchStreak({ streakDays: 0, lastLoginDay: -1 }, 100), { streakDays: 1, lastLoginDay: 100 });
  assert.equal(streakBonus(1), 0);
  assert.equal(streakBonus(3), 200);
  assert.equal(streakBonus(7), 600);
  assert.equal(streakBonus(30), 600);
  assert.equal(streakBonus(0), 0);
});

test('metricValue: class and sidearm sum killsBy by WEAPONS[w].class; knife and frag read killsBy', () => {
  const t = tally({ kills: 9, assists: 2, headshots: 4, bestStreak: 5, killsBy: { kr7: 3, p9: 1, judge: 2, knife: 1, frag: 2, hammer: 0 }, won: true, counted: true });
  assert.equal(metricValue('kills', t), 9);
  assert.equal(metricValue('assists', t), 2);
  assert.equal(metricValue('headshots', t), 4);
  assert.equal(metricValue('knife', t), 1);
  assert.equal(metricValue('frag', t), 2);
  assert.equal(metricValue('class:ar', t), 3);
  assert.equal(metricValue('class:pistol', t), 1);
  assert.equal(metricValue('sidearm', t), 3);
  assert.equal(metricValue('class:lmg', t), 0);
  assert.equal(metricValue('wins', t), 1);
  assert.equal(metricValue('wins', { ...t, counted: false }), 0);
  assert.equal(metricValue('matches', t), 1);
  assert.equal(metricValue('matches', { ...t, counted: false }), 0);
  assert.equal(metricValue('streak', t), 5);
  assert.equal(metricValue('nonsense', t), 0);
  for (const c of CHALLENGES) assert.ok(Number.isFinite(metricValue(c.metric, t)), c.id);
});

test('xpForKill: a plain kill pays XP.KILL; a medal kill pays XP.KILL plus MEDAL_XP per medal bit (common 5, skill 15, rare 40)', () => {
  assert.equal(MEDAL_XP.common + MEDAL_XP.skill + MEDAL_XP.rare, 60);
  assert.equal(xpForKill(null), XP.KILL, 'no event at hand: plain');
  assert.equal(xpForKill({ medals: 0 }), XP.KILL, 'a kill with no medals: plain');
  assert.equal(xpForKill({ cause: 0, headshot: false, medals: MEDAL.HEADSHOT }), XP.KILL + 5, 'headshot is common');
  assert.equal(xpForKill({ medals: MEDAL.FIRST_BLOOD }), XP.KILL + 15, 'first blood is skill');
  assert.equal(xpForKill({ medals: MEDAL.MASSACRE }), XP.KILL + 40, 'massacre is rare');
  assert.equal(xpForKill({ medals: MEDAL.FIRST_BLOOD | MEDAL.HEADSHOT | MEDAL.TRIPLE_KILL }), XP.KILL + 15 + 5 + 40, 'every bit on the kill pays');
  assert.equal(xpForKill({ medals: 1 << 20 }), XP.KILL, 'bits no medal owns pay nothing');
});

test('medal XP mirrors into the record and the live lines: a tally banked at xpForKill prices pays the same in scoreMatch and liveXp; a plain tally is unchanged', () => {
  // One medal kill (first blood, skill 15) and one plain kill, priced as they happened.
  const medalKillXp = xpForKill({ medals: MEDAL.FIRST_BLOOD }) + xpForKill(null);
  assert.equal(medalKillXp, 215);
  const t = tally({ kills: 2, killXp: medalKillXp });
  assert.equal(killsXp(t), 215);
  const r = scoreMatch({ row: row({ lastMatchDay: utcDay(NOV14_NOON) }), tally: t, wallMs: NOV14_NOON, challenges: [] });
  assert.deepEqual(r.lines.find((l) => l.key === 'kills'), { key: 'kills', label: 'Kills', count: 2, xp: 215, held: false });
  assert.equal(liveXp(t, 1), 215, 'the live level counts the medal XP the record will pay');
  assert.equal(liveXp(t, 0.25), Math.round(215 * 0.25), 'and scales it like every play line');
  const plain = tally({ kills: 2 });
  assert.equal(killsXp(plain), 200, 'an older tally with no killXp still pays XP.KILL a kill');
  assert.equal(liveXp(plain, 1), 200);
});
