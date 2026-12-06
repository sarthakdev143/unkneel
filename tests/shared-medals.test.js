// Medals (CONTRACT 6.4 Medals, 13.6): the pure decision shared by the server (server/scoring.js)
// and the offline authority (client/src/game/offline.js), the catalogue's tiers, the life streak's
// named ladder and the XP helper the progression owner calls. Every medal: one fact that earns it,
// the same kill without that fact does not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MEDAL, MEDALS, STREAKS, medalIds, POINT_BLANK_DISTANCE, LONGSHOT_DISTANCE, LONGSHOT_RANGE_MUL, QUICK_DRAW_WINDOW,
  BLINDSIDE_FACING, NO_SCOPE_ADS, COMEBACK_DEATHS, BUZZER_BEATER_WINDOW, SHUTDOWN_STREAK, MEDAL_XP,
} from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';
import { createKillFacts, decideMedals, multiKillBit, streakStep, medalInfo, medalTier, medalXp, bestMedal, medalVoiced } from '../shared/medals.js';

/** A plain kill: a KR-7 body shot at 15 m, facing each other, nothing special. */
function plain(over = {}) {
  return Object.assign(createKillFacts(), { cause: 'kr7', dist: 15, ads: 1, facing: 1, chain: 1 }, over);
}
const has = (bits, bit) => (bits & bit) !== 0;

test('a plain kill earns nothing', () => {
  assert.equal(decideMedals(plain()), 0);
});

test('the catalogue: one bit per medal, a tier each, display order best first', () => {
  assert.equal(MEDALS.length, Object.keys(MEDAL).length);
  const tiers = ['rare', 'skill', 'common'];
  let last = 0;
  for (const m of MEDALS) {
    assert.ok(tiers.includes(m.tier), `${m.id} has a tier`);
    assert.ok(tiers.indexOf(m.tier) >= last, `${m.id} is not ranked above a better tier`);
    last = tiers.indexOf(m.tier);
    assert.equal(typeof m.name, 'string');
    assert.ok(m.name === m.name.toUpperCase() && m.name.length > 0, `${m.id} is a word in capitals`);
    assert.ok(!/^\d+$/.test(m.name), 'never a bare number');
  }
  assert.deepEqual(medalIds(MEDAL.HEADSHOT | MEDAL.UNKNEELED | MEDAL.LONGSHOT), ['unkneeled', 'longshot', 'headshot']);
  // COLLATERAL is not in it: a pellet stops at the first body it meets (server/combat.js resolveShot).
  assert.ok(!('COLLATERAL' in MEDAL));
});

test('HEADSHOT: the killing blow to the head', () => {
  assert.ok(has(decideMedals(plain({ headshot: true })), MEDAL.HEADSHOT));
  assert.ok(!has(decideMedals(plain()), MEDAL.HEADSHOT));
});

test('POINT BLANK: a gun under 3 m, never the knife or a frag, never a credited bleed-out', () => {
  const near = POINT_BLANK_DISTANCE - 0.1;
  assert.ok(has(decideMedals(plain({ dist: near })), MEDAL.POINT_BLANK));
  assert.ok(!has(decideMedals(plain({ dist: POINT_BLANK_DISTANCE + 0.1 })), MEDAL.POINT_BLANK));
  assert.ok(!has(decideMedals(plain({ dist: near, cause: 'knife' })), MEDAL.POINT_BLANK));
  assert.ok(!has(decideMedals(plain({ dist: near, cause: 'frag' })), MEDAL.POINT_BLANK));
  assert.ok(!has(decideMedals(plain({ dist: near, byHand: false })), MEDAL.POINT_BLANK));
});

test('LONGSHOT: past 40 m, or past 1.5 x the gun\'s ideal range, whichever is nearer; guns only', () => {
  assert.equal(LONGSHOT_DISTANCE, 40);
  assert.equal(LONGSHOT_RANGE_MUL, 1.5);
  // A sniper's ideal range is far: the 40 m rule decides.
  assert.ok(has(decideMedals(plain({ cause: 'longbow', dist: 41 })), MEDAL.LONGSHOT));
  assert.ok(!has(decideMedals(plain({ cause: 'longbow', dist: 39 })), MEDAL.LONGSHOT));
  // A shotgun's is near: 1.5 x its rangeNear.
  const edge = WEAPONS.hammer.rangeNear * LONGSHOT_RANGE_MUL;
  assert.ok(edge < LONGSHOT_DISTANCE);
  assert.ok(has(decideMedals(plain({ cause: 'hammer', dist: edge + 0.5 })), MEDAL.LONGSHOT));
  assert.ok(!has(decideMedals(plain({ cause: 'hammer', dist: edge - 0.5 })), MEDAL.LONGSHOT));
  assert.ok(!has(decideMedals(plain({ cause: 'frag', dist: 60 })), MEDAL.LONGSHOT), 'a grenade is never a longshot');
  assert.ok(!has(decideMedals(plain({ cause: 'longbow', dist: 60, byHand: false })), MEDAL.LONGSHOT), 'nor a bleed-out credit');
});

test('QUICK DRAW: a gun kill within 1 s of a chosen draw finishing', () => {
  assert.ok(has(decideMedals(plain({ drawnAgo: QUICK_DRAW_WINDOW - 0.1 })), MEDAL.QUICK_DRAW));
  assert.ok(!has(decideMedals(plain({ drawnAgo: QUICK_DRAW_WINDOW + 0.1 })), MEDAL.QUICK_DRAW));
  assert.ok(!has(decideMedals(plain()), MEDAL.QUICK_DRAW), 'no draw at all');
  assert.ok(!has(decideMedals(plain({ drawnAgo: 0.2, cause: 'knife' })), MEDAL.QUICK_DRAW));
  assert.ok(!has(decideMedals(plain({ drawnAgo: 0.2, byHand: false })), MEDAL.QUICK_DRAW));
});

test('BOOM: a frag kill', () => {
  assert.ok(has(decideMedals(plain({ cause: 'frag' })), MEDAL.BOOM));
  assert.ok(!has(decideMedals(plain()), MEDAL.BOOM));
  assert.ok(!has(decideMedals(plain({ cause: 'frag', byHand: false })), MEDAL.BOOM), 'a frag drop that bled out is a credit, not a blast kill');
});

test('FIRST BLOOD: the first kill of the match', () => {
  assert.ok(has(decideMedals(plain({ first: true })), MEDAL.FIRST_BLOOD));
  assert.ok(!has(decideMedals(plain()), MEDAL.FIRST_BLOOD));
});

test('REVENGE: the killer\'s last killer', () => {
  assert.ok(has(decideMedals(plain({ revenge: true })), MEDAL.REVENGE));
  assert.ok(!has(decideMedals(plain()), MEDAL.REVENGE));
});

test('SAVIOR: the victim hurt one of the killer\'s teammates just now', () => {
  assert.ok(has(decideMedals(plain({ savior: true })), MEDAL.SAVIOR));
  assert.ok(!has(decideMedals(plain()), MEDAL.SAVIOR));
});

test('BLINDSIDE: a flashed victim, or one facing away; by hand, never a frag', () => {
  assert.ok(has(decideMedals(plain({ blind: true })), MEDAL.BLINDSIDE));
  assert.ok(has(decideMedals(plain({ facing: BLINDSIDE_FACING - 0.05 })), MEDAL.BLINDSIDE));
  assert.ok(has(decideMedals(plain({ cause: 'knife', facing: -1 })), MEDAL.BLINDSIDE), 'a back-stab');
  assert.ok(!has(decideMedals(plain({ facing: BLINDSIDE_FACING + 0.05 })), MEDAL.BLINDSIDE));
  assert.ok(!has(decideMedals(plain({ facing: 0 })), MEDAL.BLINDSIDE), 'side on is not away');
  assert.ok(!has(decideMedals(plain({ cause: 'frag', facing: -1 })), MEDAL.BLINDSIDE));
  assert.ok(!has(decideMedals(plain({ blind: true, byHand: false })), MEDAL.BLINDSIDE));
});

test('NO-SCOPE: a sniper kill from the hip', () => {
  assert.ok(has(decideMedals(plain({ cause: 'longbow', ads: NO_SCOPE_ADS - 0.1 })), MEDAL.NO_SCOPE));
  assert.ok(!has(decideMedals(plain({ cause: 'longbow', ads: NO_SCOPE_ADS + 0.1 })), MEDAL.NO_SCOPE));
  assert.ok(!has(decideMedals(plain({ cause: 'kr7', ads: 0 })), MEDAL.NO_SCOPE), 'only a sniper');
  assert.ok(!has(decideMedals(plain({ cause: 'longbow', ads: 0, byHand: false })), MEDAL.NO_SCOPE));
});

test('HUMILIATION: a knife kill', () => {
  assert.ok(has(decideMedals(plain({ cause: 'knife', dist: 1 })), MEDAL.HUMILIATION));
  assert.ok(!has(decideMedals(plain()), MEDAL.HUMILIATION));
});

test('COMEBACK: a kill after 3 or more deaths in a row', () => {
  assert.ok(has(decideMedals(plain({ deathsInRow: COMEBACK_DEATHS })), MEDAL.COMEBACK));
  assert.ok(!has(decideMedals(plain({ deathsInRow: COMEBACK_DEATHS - 1 })), MEDAL.COMEBACK));
});

test('BUZZER BEATER: a kill in the last 5 s of a timed match', () => {
  assert.ok(has(decideMedals(plain({ timeLeft: BUZZER_BEATER_WINDOW - 0.1 })), MEDAL.BUZZER_BEATER));
  assert.ok(has(decideMedals(plain({ timeLeft: 0 })), MEDAL.BUZZER_BEATER));
  assert.ok(!has(decideMedals(plain({ timeLeft: BUZZER_BEATER_WINDOW + 0.1 })), MEDAL.BUZZER_BEATER));
  assert.ok(!has(decideMedals(plain()), MEDAL.BUZZER_BEATER), 'no clock, no buzzer');
});

test('UNKNEELED: a kill by hand from the knees (the kill that rises you)', () => {
  assert.ok(has(decideMedals(plain({ downed: true })), MEDAL.UNKNEELED));
  assert.ok(!has(decideMedals(plain()), MEDAL.UNKNEELED));
  assert.ok(!has(decideMedals(plain({ downed: true, byHand: false })), MEDAL.UNKNEELED), 'a bleed-out credited to a downed dropper does not rise it');
});

test('SHUTDOWN: ending an enemy\'s streak of 5 or more', () => {
  assert.ok(has(decideMedals(plain({ victimStreak: SHUTDOWN_STREAK })), MEDAL.SHUTDOWN));
  assert.ok(has(decideMedals(plain({ victimStreak: SHUTDOWN_STREAK + 7 })), MEDAL.SHUTDOWN));
  assert.ok(!has(decideMedals(plain({ victimStreak: SHUTDOWN_STREAK - 1 })), MEDAL.SHUTDOWN));
});

test('multi-kills: double, triple, quad, then massacre at five and every kill after it', () => {
  assert.equal(multiKillBit(1), 0);
  assert.equal(multiKillBit(2), MEDAL.DOUBLE_KILL);
  assert.equal(multiKillBit(3), MEDAL.TRIPLE_KILL);
  assert.equal(multiKillBit(4), MEDAL.QUAD_KILL);
  assert.equal(multiKillBit(5), MEDAL.MASSACRE);
  assert.equal(multiKillBit(9), MEDAL.MASSACRE);
  assert.equal(decideMedals(plain({ chain: 4 })), MEDAL.QUAD_KILL, 'one multi-kill bit per kill');
});

test('the life streak ladder: a word at every step from 2 to 10, then every 5; never a bare number', () => {
  assert.equal(streakStep(0), null);
  assert.equal(streakStep(1), null);
  for (let n = 2; n <= 10; n++) {
    const s = streakStep(n);
    assert.ok(s, `step ${n}`);
    assert.equal(s.streak, n);
    assert.ok(!/\d/.test(s.name), `${s.name} is words`);
  }
  for (const n of [11, 12, 13, 14, 16, 19, 21]) assert.equal(streakStep(n), null, `${n} is between steps`);
  assert.equal(streakStep(5).name, 'UNSTOPPABLE');
  assert.equal(streakStep(8).name, 'UNKNEELABLE', 'the brand word');
  assert.equal(streakStep(10).name, 'LEGENDARY');
  assert.equal(streakStep(15).name, 'GODLIKE');
  assert.ok(streakStep(20) && streakStep(25) && streakStep(30));
  assert.equal(streakStep(45).id, streakStep(30).id, 'past the top step every fifth kill repeats it');
  // Steps 2-4 are skill, 5 and up rare; every step its own id (and sound).
  for (let n = 2; n <= 4; n++) assert.equal(streakStep(n).tier, 'skill');
  for (const n of [5, 6, 7, 8, 9, 10, 15, 20]) assert.equal(streakStep(n).tier, 'rare');
  assert.equal(new Set(STREAKS.map((s) => s.id)).size, STREAKS.length);
  assert.equal(new Set(STREAKS.map((s) => s.name)).size, STREAKS.length);
});

test('medalInfo, tiers, XP and the announcer find bit medals and ladder steps alike', () => {
  assert.equal(medalInfo('headshot').name, 'HEADSHOT');
  assert.equal(medalInfo('streak_5').name, 'UNSTOPPABLE');
  assert.equal(medalInfo('nope'), null);
  for (const id of [...MEDALS.map((m) => m.id), ...STREAKS.map((s) => s.id)]) assert.ok(medalInfo(id).desc.length > 8, `${id} says what earns it`);
  assert.equal(medalTier('headshot'), 'common');
  assert.equal(medalTier('revenge'), 'skill');
  assert.equal(medalTier('unkneeled'), 'rare');
  assert.equal(medalTier('streak_3'), 'skill');
  assert.equal(medalXp('headshot'), MEDAL_XP.common);
  assert.equal(medalXp('savior'), MEDAL_XP.skill);
  assert.equal(medalXp('massacre'), MEDAL_XP.rare);
  assert.equal(medalXp('streak_10'), MEDAL_XP.rare);
  assert.equal(medalXp('nope'), 0);
  assert.ok(MEDAL_XP.common < MEDAL_XP.skill && MEDAL_XP.skill < MEDAL_XP.rare);
  // The announcer speaks the rare medals named in the brief and the streak words from 5 up; never a common medal.
  for (const id of ['unkneeled', 'shutdown', 'triple_kill', 'quad_kill', 'massacre', 'first_blood', 'streak_5', 'streak_8', 'streak_10']) assert.ok(medalVoiced(id), id);
  for (const id of ['headshot', 'longshot', 'point_blank', 'quick_draw', 'boom', 'revenge', 'streak_2', 'streak_4']) assert.ok(!medalVoiced(id), id);
  for (const m of MEDALS) if (m.tier === 'common') assert.ok(!medalVoiced(m.id), `${m.id} is quiet`);
});

test('bestMedal: the rarest of a kill\'s medals and its streak step', () => {
  assert.equal(bestMedal(['headshot', 'longshot'], 0), 'longshot', 'display order within a tier');
  assert.equal(bestMedal(['headshot'], 5), 'streak_5', 'a rare step beats a common medal');
  assert.equal(bestMedal(['unkneeled', 'headshot'], 5), 'unkneeled');
  assert.equal(bestMedal(['revenge'], 3), 'revenge', 'skill medals outrank skill steps');
  assert.equal(bestMedal([], 3), 'streak_3');
  assert.equal(bestMedal([], 1), null);
});
