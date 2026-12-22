// Progression rules computed on the server (CONTRACT 6.7): XP per match,
// the challenge table and its per-player draw, the UTC periods, the login
// streak. Pure functions over a ProfileRow and a MatchTally; the accounts
// service stores what they return.

import { mulberry32, hashString } from '../../shared/math.js';
import { WEAPONS } from '../../shared/weapons.js';
import { DAILY_SET_XP } from '../../shared/progression.js';
import { medalIds } from '../../shared/constants.js';
import { medalXp } from '../../shared/medals.js';

/** @typedef {import('../../shared/types.js').MatchTally} MatchTally */
/** @typedef {import('../../shared/types.js').XpLine} XpLine */
/**
 * @typedef {Object} ChallengeDef
 * @property {string} id
 * @property {'daily'|'weekly'} period
 * @property {string} label
 * @property {string} metric   see metricValue
 * @property {number} target
 * @property {number} xp
 * @property {'sum'|'max'} mode sum adds each match's value; max keeps the best single match
 * @property {'core'|'style'} [group] a daily's draw group: a day draws two core challenges (any day of play
 *   finishes them) and one style challenge (a weapon class, the knife, a frag)
 */

export const XP = Object.freeze({
  KILL: 100, ASSIST: 40, WIN: 500, COMPLETE: 250, FIRST_OF_DAY: 750, STREAK_STEP: 100, STREAK_MAX_STEPS: 6, CONFIRM: 100, DENY: 50, BOUNTY: 250, REVIVE: 150, WAVE: 100,
  /** All three of the day's challenges done: once, in the match that finishes the set (shared/progression.js). */
  DAILY_SET: DAILY_SET_XP,
});

/**
 * XP one kill pays (CONTRACT 6.7): the one place a kill is priced. The live level-up and the match
 * record both add up what this said for each kill as it happened (MatchPlayer.killXp, then
 * MatchTally.killXp). A kill pays XP.KILL plus medal XP (MEDAL_XP by tier, shared/medals.js
 * medalXp) for every medal bit the `kill` event carries (server/scoring.js); a plain kill, or one
 * priced with no event at hand, pays XP.KILL alone. The life streak's steps are not medal bits
 * and pay nothing here.
 * @param {{cause?: number, headshot?: boolean, medals?: number}|null} kill the match's `kill` event (null when it is not at hand)
 * @returns {number}
 */
export function xpForKill(kill) {
  let xp = XP.KILL;
  const bits = kill && Number.isFinite(kill.medals) ? kill.medals : 0;
  if (bits) for (const id of medalIds(bits)) xp += medalXp(id);
  return xp;
}

/** XP for a tally's kills: what xpForKill credited each one (`killXp`), else XP.KILL each (an older tally). @param {MatchTally} t */
export function killsXp(t) {
  return Number.isFinite(t.killXp) && t.killXp >= 0 ? t.killXp : t.kills * XP.KILL;
}
/** XP for a tally's revives: XP.REVIVE each, banked as it happened (`reviveXp`); absent = XP.REVIVE a revive. @param {MatchTally} t */
function revivesXp(t) {
  return Number.isFinite(t.reviveXp) && t.reviveXp >= 0 ? t.reviveXp : (t.revives || 0) * XP.REVIVE;
}
/** Live play a player must have been present for, for the match to count (win, completion, first-of-day). */
export const COUNTED_MATCH_MIN_MS = 120000;
/**
 * A match whose only human is this player (bots only) pays this share of
 * every XP line, and never counts for first-of-day, the streak bonus or
 * challenges (ruling A1).
 */
export const BOTS_ONLY_XP_FACTOR = 0.25;
/**
 * A player's first counted matches count in full even with bots only (ruling A4, widened: a new
 * player's first Quick Play, which bots fill, must fill the XP bar and pop a level): full XP,
 * first-of-day, the streak bonus and challenges.
 */
export const BOTS_ONLY_EXEMPT_MATCHES = 3;

const DAY_MS = 86400000;

/** UTC day number. @param {number} ms */
export function utcDay(ms) {
  return Math.floor(ms / DAY_MS);
}

const isoDay = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/**
 * The challenge periods a wall-clock time falls in: the UTC day, and the
 * week starting Monday 00:00 UTC (keyed by that Monday).
 * @param {number} wallMs
 */
export function periods(wallMs) {
  const day = utcDay(wallMs);
  // Day 0 (1970-01-01) was a Thursday: Monday is 3 days before.
  const monday = day - (((day + 3) % 7) + 7) % 7;
  return {
    daily: { key: `d${isoDay(day)}`, endsAt: (day + 1) * DAY_MS },
    weekly: { key: `w${isoDay(monday)}`, endsAt: (monday + 7) * DAY_MS },
  };
}

/**
 * The login streak after a visit on `today`.
 * @param {{streakDays: number, lastLoginDay: number}} row @param {number} today a utcDay
 * @returns {{streakDays: number, lastLoginDay: number}|null} null when already counted today
 */
export function touchStreak(row, today) {
  if (row.lastLoginDay === today) return null;
  // A missed day (two-day gap) is a grace day: the streak survives, without growing.
  const streakDays = row.lastLoginDay === today - 1 ? row.streakDays + 1 : row.lastLoginDay === today - 2 ? row.streakDays : 1;
  return { streakDays, lastLoginDay: today };
}

/** The bonus the first counted match of a day adds at this streak. @param {number} streakDays */
export function streakBonus(streakDays) {
  return XP.STREAK_STEP * Math.min(Math.max(streakDays - 1, 0), XP.STREAK_MAX_STEPS);
}

const daily = (group) => (id, label, metric, target, xp, mode = 'sum') => Object.freeze({ id, period: 'daily', label, metric, target, xp, mode, group });
const core = daily('core');
const style = daily('style');
const weekly = (id, label, metric, target, xp, mode = 'sum') => Object.freeze({ id, period: 'weekly', label, metric, target, xp, mode });

/** @type {ReadonlyArray<Readonly<ChallengeDef>>} */
export const CHALLENGES = Object.freeze([
  core('d_kills', 'Get 25 kills', 'kills', 25, 600),
  core('d_headshots', 'Get 8 headshot kills', 'headshots', 8, 700),
  core('d_wins', 'Win 2 matches', 'wins', 2, 800),
  core('d_assists', 'Get 8 assists', 'assists', 8, 550),
  core('d_matches', 'Play 3 matches', 'matches', 3, 500),
  core('d_streak', 'Get a 5-kill streak', 'streak', 5, 600, 'max'),
  // Rises happen only in Rise: a style daily, so every core one moves in any default (PLAY) match.
  style('d_knife', 'Get 2 knife kills', 'knife', 2, 700),
  style('d_ar', 'Get 15 kills with assault rifles', 'class:ar', 15, 600),
  style('d_smg', 'Get 15 kills with SMGs', 'class:smg', 15, 600),
  style('d_br', 'Get 12 kills with battle rifles', 'class:br', 12, 600),
  style('d_shotgun', 'Get 10 kills with shotguns', 'class:shotgun', 10, 650),
  style('d_sniper', 'Get 6 kills with sniper rifles', 'class:sniper', 6, 700),
  style('d_sidearm', 'Get 6 kills with sidearms', 'sidearm', 6, 650),
  style('d_frag', 'Get 2 frag grenade kills', 'frag', 2, 650),
  weekly('w_kills', 'Get 150 kills', 'kills', 150, 3000),
  weekly('w_wins', 'Win 10 matches', 'wins', 10, 3500),
  weekly('w_headshots', 'Get 40 headshot kills', 'headshots', 40, 3000),
  weekly('w_knife', 'Get 10 knife kills', 'knife', 10, 3000),
  weekly('w_streak', 'Reach a 10-kill streak', 'streak', 10, 2500, 'max'),
  weekly('w_matches', 'Play 15 matches', 'matches', 15, 2500),
  weekly('w_lmg', 'Get 60 kills with LMGs', 'class:lmg', 60, 3000),
]);

export const CHALLENGE_BY_ID = Object.freeze(Object.fromEntries(CHALLENGES.map((c) => [c.id, c])));

/**
 * The challenge row that marks a day's set as paid (the challenges table, period key of the day): one set
 * bonus a person a day, whatever happens to the draw, across rooms and the guest-to-account merge. No
 * challenge has this id, so no draw ever holds it.
 */
export const SET_ID = 'daily_set';

/** The daily pool as the rules before 2026-11-29 drew it (one uniform draw of three), in its table order. */
const LEGACY_DAILY = Object.freeze(['d_kills', 'd_headshots', 'd_knife', 'd_wins', 'd_ar', 'd_smg', 'd_br', 'd_shotgun', 'd_sniper', 'd_sidearm', 'd_assists', 'd_frag']);
/** What a period draws, pool by pool: a day two core challenges and one style challenge; a week two of its own. */
const DRAW = Object.freeze({ daily: [['core', 2], ['style', 1]], weekly: [[null, 2]] });

/** The first `n` of `pool` after a partial Fisher-Yates shuffle by `rng` (in place). */
function take(pool, n, rng) {
  const k = Math.min(n, pool.length);
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(rng() * (pool.length - i));
    const t = pool[i];
    pool[i] = pool[j];
    pool[j] = t;
  }
  return pool.slice(0, k);
}

/**
 * This player's challenges for one period: distinct, drawn by a generator
 * seeded with the profile and the period, so the same inputs always give the
 * same draw and nothing needs to be stored before the first progress. A day
 * is two core challenges then one style challenge; a week two of its pool.
 * A new period key (00:00 UTC; a week at Monday 00:00 UTC) draws again.
 * @param {number|string} profileId a profile id, or a guest's id (seedOf) @param {string} periodKey @param {'daily'|'weekly'} period
 * @returns {ChallengeDef[]}
 */
export function drawChallenges(profileId, periodKey, period) {
  const rng = mulberry32(hashString(`${profileId}|${periodKey}`));
  const out = [];
  for (const [group, n] of DRAW[period] || []) {
    out.push(...take(CHALLENGES.filter((c) => c.period === period && (group === null || c.group === group)), n, rng));
  }
  return out;
}

function classKills(killsBy, cls) {
  let n = 0;
  for (const id in killsBy) if (WEAPONS[id] && WEAPONS[id].class === cls) n += killsBy[id] || 0;
  return n;
}

/**
 * What one match adds to a challenge metric.
 * @param {string} metric @param {MatchTally} t
 */
export function metricValue(metric, t) {
  switch (metric) {
    case 'kills':
      return t.kills;
    case 'assists':
      return t.assists;
    case 'headshots':
      return t.headshots;
    case 'knife':
      return t.killsBy.knife || 0;
    case 'frag':
      return t.killsBy.frag || 0;
    case 'sidearm':
      return classKills(t.killsBy, 'pistol') + classKills(t.killsBy, 'revolver');
    case 'wins':
      return t.won && t.counted ? 1 : 0;
    case 'matches':
      return t.counted ? 1 : 0;
    case 'streak':
      return t.bestStreak;
    default:
      return metric.startsWith('class:') ? classKills(t.killsBy, metric.slice(6)) : 0;
  }
}

/**
 * A day's draw under the rules before 2026-11-29, id for id: three of LEGACY_DAILY by the same seeded
 * generator. Only drawFor asks for it, for a day already in progress under it.
 * @param {number|string} seed @param {string} periodKey
 */
export function legacyDailyDraw(seed, periodKey) {
  return take(LEGACY_DAILY.map((id) => CHALLENGE_BY_ID[id]), 3, mulberry32(hashString(`${seed}|${periodKey}`)));
}

/**
 * The draw a profile plays for a period, given the challenge ids it has stored for it: the draw of today's
 * rules, unless the day already has progress under the rules before them (a ship in the middle of a UTC
 * day), when that day keeps its old draw until 00:00 UTC: nothing in progress is lost. A week is never
 * redrawn (its rules did not change).
 * @param {number|string} seed @param {string} periodKey @param {'daily'|'weekly'} period @param {string[]} storedIds
 * @returns {ChallengeDef[]}
 */
export function drawFor(seed, periodKey, period, storedIds = []) {
  const now = drawChallenges(seed, periodKey, period);
  const ids = storedIds.filter((id) => id !== SET_ID);
  if (!ids.length || ids.every((id) => now.some((c) => c.id === id))) return now;
  if (period === 'daily') {
    const legacy = legacyDailyDraw(seed, periodKey);
    if (ids.every((id) => legacy.some((c) => c.id === id))) return legacy;
  }
  // A whole draw stored by another seed (a merged guest's carried draw, CONTRACT 6.7) is kept.
  const size = DRAW[period].reduce((n, [, k]) => n + k, 0);
  if (ids.length === size) {
    const carried = CHALLENGES.filter((c) => c.period === period && ids.includes(c.id));
    if (carried.length === ids.length) return carried;
  }
  return now;
}

/** Challenge progress after one more match's value. @param {ChallengeDef} def @param {number} before @param {number} value */
export function advance(def, before, value) {
  return def.mode === 'max' ? Math.min(def.target, Math.max(before, value)) : Math.min(def.target, before + value);
}

/**
 * The lines a match pays as it is played (kills and assists) at
 * a factor, each rounded on its own: [key, label, count, xp]. scoreMatch and liveXp share it, so the
 * live level-up adds up exactly what the record will. The kills line is killsXp: XP.KILL plus the
 * medal XP xpForKill banked per kill as it happened, so live and record mirror each other.
 * @param {MatchTally} t @param {number} factor
 * @returns {Array<[XpLine['key'], string, number, number]>}
 */
function playLines(t, factor) {
  const scale = (xp) => (factor === 1 ? xp : Math.round(xp * factor));
  return [
    ['kills', 'Kills', t.kills, scale(killsXp(t))],
    ['assists', 'Assists', t.assists, scale(t.assists * XP.ASSIST)],
    // MOST WANTED (6.4 "Bounty"): each bounty this player ended.
    ['bounty', (t.bounties || 0) === 1 ? 'Bounty' : 'Bounties', t.bounties || 0, scale((t.bounties || 0) * XP.BOUNTY)],
    // Teammate revive (6.4 Revive): each teammate this player stood back up, banked as it happened.
    ['revive', (t.revives || 0) === 1 ? 'Revive' : 'Revives', t.revives || 0, scale(revivesXp(t))],
    // Graveyard waves cleared (M14): only in co-op tallies that carry the count.
    ...((t.wavesCleared || 0) > 0 ? [['waves', 'Waves cleared', t.wavesCleared, scale(t.wavesCleared * XP.WAVE)]] : []),
  ];
}

/**
 * What the record is sure to pay for the play so far, at `factor` (CONTRACT 6.7, the live level):
 * the kill and assist lines. The end adds only more (a win, the completion, the
 * first of the day, challenges), never less, as long as `factor` is the guaranteed one.
 * @param {MatchTally} t the match so far @param {number} factor guaranteedFactor
 */
export function liveXp(t, factor) {
  let n = 0;
  for (const l of playLines(t, factor)) n += l[3];
  return n;
}

/**
 * The XP factor the match's record cannot fall below, whatever happens before its end (provided the
 * player stays: a leaver is not recorded). 1 when either is already certain:
 *   - company (ruling A5): bots only means other people were there for less than half of the player's
 *     live time; even if everyone else left now, `companyMs` already covers half of `liveMs` plus all
 *     the live time still to come;
 *   - the first-3 exemption (A4): a player with fewer than BOTS_ONLY_EXEMPT_MATCHES counted matches whose
 *     match is sure to count (COUNTED_MATCH_MIN_MS of live play already in).
 * Else BOTS_ONLY_XP_FACTOR. With no presence sample yet the record falls back to who is there at its end,
 * so nothing is sure.
 * @param {{companyMs: number, liveMs: number, remainingMs: number, matches: number, playedMs: number}} s
 *   remainingMs = the most live time still to come (the time left, plus one presence sample)
 * @returns {number}
 */
export function guaranteedFactor({ companyMs, liveMs, remainingMs, matches, playedMs }) {
  if (liveMs > 0 && companyMs * 2 >= liveMs + remainingMs) return 1;
  if ((matches || 0) < BOTS_ONLY_EXEMPT_MATCHES && playedMs >= COUNTED_MATCH_MIN_MS) return 1;
  return BOTS_ONLY_XP_FACTOR;
}

/**
 * Everything one match earns one player.
 * @param {{row: {kind: string, lastMatchDay: number, streakDays: number, matches?: number}, tally: MatchTally, wallMs: number,
 *   challenges: Array<{def: ChallengeDef, periodKey: string, progress: number, done: boolean}>, setPaid?: boolean}} input
 *   wallMs = the END of the match: it picks the day and the challenge periods; setPaid = the day's set was paid already (SET_ID)
 * @returns {{lines: XpLine[], xpGain: number, heldGain: number, xpFactor: number, exempt: boolean, firstOfDay: boolean, lastMatchDay: number,
 *   challengeUpdates: Array<{def: ChallengeDef, periodKey: string, before: number, after: number, done: boolean, completedNow: boolean}>}}
 */
export function scoreMatch({ row, tally, wallMs, challenges, setPaid = false }) {
  const today = utcDay(wallMs);
  const botsOnly = !!tally.botsOnly;
  // Ruling A4: the first counted matches pay in full, bots only or not.
  const exempt = tally.counted && (row.matches || 0) < BOTS_ONLY_EXEMPT_MATCHES;
  // Ruling A4 (widened): those matches lift every bots-only exclusion.
  const excluded = botsOnly && !exempt;
  const xpFactor = excluded ? BOTS_ONLY_XP_FACTOR : 1;
  const scale = (xp) => (xpFactor === 1 ? xp : Math.round(xp * xpFactor));
  /** @type {XpLine[]} */
  const lines = [];
  const add = (key, label, count, xp, held = false) => {
    if (xp > 0) lines.push({ key, label, count, xp, held });
  };
  for (const [key, label, count, xp] of playLines(tally, xpFactor)) add(key, label, count, xp);
  if (tally.counted && tally.won) add('win', 'Victory', 1, scale(XP.WIN));
  if (tally.counted) add('complete', 'Match complete', 1, scale(XP.COMPLETE));
  const firstOfDay = tally.counted && !excluded && row.lastMatchDay !== today;
  if (firstOfDay) {
    add('firstOfDay', 'First match of the day', 1, XP.FIRST_OF_DAY);
    add('streak', `Streak day ${row.streakDays}`, row.streakDays, streakBonus(row.streakDays));
  }
  const challengeUpdates = [];
  if (!excluded) {
    for (const c of challenges) {
      const before = Math.min(c.progress, c.def.target);
      const after = c.done ? before : advance(c.def, before, metricValue(c.def.metric, tally));
      const done = c.done || after >= c.def.target;
      const completedNow = done && !c.done;
      challengeUpdates.push({ def: c.def, periodKey: c.periodKey, before, after, done, completedNow });
      // A guest's challenge XP is paid as an account's (progression, 2026-11-29): CrazyGames has no
      // sign-in to bank held XP with, and neither has a server without GOOGLE_CLIENT_ID.
      if (completedNow) add('challenge', c.def.label, 1, c.def.xp);
    }
    // The daily set: every one of the day's challenges done, the last of them in this match, and no set paid
    // that day yet (the SET_ID row the record writes with it): once a person a day.
    const days = challengeUpdates.filter((u) => u.def.period === 'daily');
    if (!setPaid && days.length > 0 && days.every((u) => u.done) && days.some((u) => u.completedNow)) add('dailySet', 'Daily set complete', 1, XP.DAILY_SET);
  }
  let xpGain = 0;
  let heldGain = 0;
  for (const l of lines) {
    if (l.held) heldGain += l.xp;
    else xpGain += l.xp;
  }
  return { lines, xpGain, heldGain, xpFactor, exempt: botsOnly && exempt, firstOfDay, lastMatchDay: tally.counted && !excluded ? today : row.lastMatchDay, challengeUpdates };
}
