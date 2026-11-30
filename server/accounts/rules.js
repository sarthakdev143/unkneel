// Progression rules computed on the server (CONTRACT 6.7): XP per match,
// the challenge table and its per-player draw, the UTC periods, the login
// streak. Pure functions over a ProfileRow and a MatchTally; the accounts
// service stores what they return.

import { mulberry32, hashString } from '../../shared/math.js';
import { WEAPONS } from '../../shared/weapons.js';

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
 */

export const XP = Object.freeze({ KILL: 100, ASSIST: 40, WIN: 500, COMPLETE: 250, FIRST_OF_DAY: 750, STREAK_STEP: 100, STREAK_MAX_STEPS: 6, CONFIRM: 100, DENY: 50, BOUNTY: 250 });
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
  return { streakDays: row.lastLoginDay === today - 1 ? row.streakDays + 1 : 1, lastLoginDay: today };
}

/** The bonus the first counted match of a day adds at this streak. @param {number} streakDays */
export function streakBonus(streakDays) {
  return XP.STREAK_STEP * Math.min(Math.max(streakDays - 1, 0), XP.STREAK_MAX_STEPS);
}

const daily = (id, label, metric, target, xp, mode = 'sum') => Object.freeze({ id, period: 'daily', label, metric, target, xp, mode });
const weekly = (id, label, metric, target, xp, mode = 'sum') => Object.freeze({ id, period: 'weekly', label, metric, target, xp, mode });

/** @type {ReadonlyArray<Readonly<ChallengeDef>>} */
export const CHALLENGES = Object.freeze([
  daily('d_kills', 'Get 25 kills', 'kills', 25, 600),
  daily('d_headshots', 'Get 8 headshot kills', 'headshots', 8, 700),
  daily('d_knife', 'Get 2 knife kills', 'knife', 2, 700),
  daily('d_wins', 'Win 2 matches', 'wins', 2, 800),
  daily('d_ar', 'Get 15 kills with assault rifles', 'class:ar', 15, 600),
  daily('d_smg', 'Get 15 kills with SMGs', 'class:smg', 15, 600),
  daily('d_br', 'Get 12 kills with battle rifles', 'class:br', 12, 600),
  daily('d_shotgun', 'Get 10 kills with shotguns', 'class:shotgun', 10, 650),
  daily('d_sniper', 'Get 6 kills with sniper rifles', 'class:sniper', 6, 700),
  daily('d_sidearm', 'Get 6 kills with sidearms', 'sidearm', 6, 650),
  daily('d_assists', 'Get 8 assists', 'assists', 8, 550),
  daily('d_frag', 'Get 2 frag grenade kills', 'frag', 2, 650),
  weekly('w_kills', 'Get 150 kills', 'kills', 150, 3000),
  weekly('w_wins', 'Win 10 matches', 'wins', 10, 3500),
  weekly('w_headshots', 'Get 40 headshot kills', 'headshots', 40, 3000),
  weekly('w_knife', 'Get 10 knife kills', 'knife', 10, 3000),
  weekly('w_streak', 'Reach a 10-kill streak', 'streak', 10, 2500, 'max'),
  weekly('w_matches', 'Play 15 matches', 'matches', 15, 2500),
  weekly('w_lmg', 'Get 60 kills with LMGs', 'class:lmg', 60, 3000),
]);

export const CHALLENGE_BY_ID = Object.freeze(Object.fromEntries(CHALLENGES.map((c) => [c.id, c])));
const DRAW_COUNT = { daily: 3, weekly: 2 };

/**
 * This player's challenges for one period: distinct, drawn by a generator
 * seeded with the profile and the period, so the same inputs always give the
 * same draw and nothing needs to be stored before the first progress.
 * @param {number} profileId @param {string} periodKey @param {'daily'|'weekly'} period
 * @returns {ChallengeDef[]}
 */
export function drawChallenges(profileId, periodKey, period) {
  const pool = CHALLENGES.filter((c) => c.period === period);
  const rng = mulberry32(hashString(`${profileId}|${periodKey}`));
  const n = Math.min(DRAW_COUNT[period] || 0, pool.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rng() * (pool.length - i));
    const t = pool[i];
    pool[i] = pool[j];
    pool[j] = t;
  }
  return pool.slice(0, n);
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

/** Challenge progress after one more match's value. @param {ChallengeDef} def @param {number} before @param {number} value */
export function advance(def, before, value) {
  return def.mode === 'max' ? Math.min(def.target, Math.max(before, value)) : Math.min(def.target, before + value);
}

/**
 * Everything one match earns one player.
 * @param {{row: {kind: string, lastMatchDay: number, streakDays: number, matches?: number}, tally: MatchTally, wallMs: number,
 *   challenges: Array<{def: ChallengeDef, periodKey: string, progress: number, done: boolean}>}} input
 *   wallMs = the END of the match: it picks the day and the challenge periods
 * @returns {{lines: XpLine[], xpGain: number, heldGain: number, xpFactor: number, exempt: boolean, firstOfDay: boolean, lastMatchDay: number,
 *   challengeUpdates: Array<{def: ChallengeDef, periodKey: string, before: number, after: number, done: boolean, completedNow: boolean}>}}
 */
export function scoreMatch({ row, tally, wallMs, challenges }) {
  const today = utcDay(wallMs);
  const botsOnly = !!tally.botsOnly;
  // Ruling A4: the first counted matches pay in full, bots only or not.
  const exempt = tally.counted && (row.matches || 0) < BOTS_ONLY_EXEMPT_MATCHES;
  // Ruling A4 (widened): those matches lift every bots-only exclusion.
  const excluded = botsOnly && !exempt;
  const xpFactor = excluded ? BOTS_ONLY_XP_FACTOR : 1;
  const scale = (xp) => (xpFactor === 1 ? xp : Math.round(xp * xpFactor));
  const guest = row.kind === 'guest';
  /** @type {XpLine[]} */
  const lines = [];
  const add = (key, label, count, xp, held = false) => {
    if (xp > 0) lines.push({ key, label, count, xp, held });
  };
  add('kills', 'Kills', tally.kills, scale(tally.kills * XP.KILL));
  add('assists', 'Assists', tally.assists, scale(tally.assists * XP.ASSIST));
  const confirms = tally.confirms || 0;
  const denies = tally.denies || 0;
  add('confirms', 'Confirms', confirms, scale(confirms * XP.CONFIRM));
  add('denies', 'Denies', denies, scale(denies * XP.DENY));
  // MOST WANTED (6.4 "Bounty"): each bounty this player ended.
  const bounties = tally.bounties || 0;
  add('bounty', bounties === 1 ? 'Bounty' : 'Bounties', bounties, scale(bounties * XP.BOUNTY));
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
      if (completedNow) add('challenge', c.def.label, 1, c.def.xp, guest);
    }
  }
  let xpGain = 0;
  let heldGain = 0;
  for (const l of lines) {
    if (l.held) heldGain += l.xp;
    else xpGain += l.xp;
  }
  return { lines, xpGain, heldGain, xpFactor, exempt: botsOnly && exempt, firstOfDay, lastMatchDay: tally.counted && !excluded ? today : row.lastMatchDay, challengeUpdates };
}
