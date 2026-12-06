// Medals (CONTRACT 6.4 Medals, 13.6): what one kill earns its killer, decided from the facts of the
// kill. The server gathers the facts (server/scoring.js killPlayer) and so does the offline authority
// for its dummies (client/src/game/offline.js); both ask decideMedals. Pure: no state, no clock, and
// nothing here runs in the shared simulation.
//
// The life streak ladder (STREAKS) is not medal bits: the `kill` event's `streak` names its step.

import {
  MEDAL, MEDALS, STREAKS, MEDAL_XP, medalIds, POINT_BLANK_DISTANCE, LONGSHOT_DISTANCE, LONGSHOT_RANGE_MUL, QUICK_DRAW_WINDOW,
  BLINDSIDE_FACING, NO_SCOPE_ADS, COMEBACK_DEATHS, BUZZER_BEATER_WINDOW, SHUTDOWN_STREAK,
} from './constants.js';
import { WEAPONS } from './weapons.js';

/**
 * The facts of one kill (CONTRACT 6.4 Medals). Times in seconds.
 * @typedef {Object} KillFacts
 * @property {boolean} first        the first kill of the match
 * @property {boolean} headshot     the killing blow hit the head
 * @property {string} cause         a CAUSE_IDS id
 * @property {boolean} byHand       the killer's own blow (false: a bleed-out credited to the dropper)
 * @property {number} dist          metres from the killer to the victim
 * @property {number} ads           the killer's PlayerState.adsProgress
 * @property {number} drawnAgo      seconds since a chosen switch finished drawing the weapon in the killer's hands (Infinity: none)
 * @property {boolean} downed       the killer is on its knees (RISE): this kill rises it
 * @property {boolean} revenge      the victim was the killer's last killer
 * @property {boolean} savior       the victim damaged one of the killer's teammates within SAVIOR_WINDOW
 * @property {boolean} blind        the victim was flashed
 * @property {number} facing        cosine between the victim's horizontal look and the way to its killer (1: facing it)
 * @property {number} deathsInRow   the killer's deaths since its last kill
 * @property {number} timeLeft      seconds left on the match clock (Infinity: no clock)
 * @property {number} victimStreak  the victim's life streak before this death
 * @property {number} chain         the killer's multi-kill chain, this kill included
 */

/** @returns {KillFacts} a plain kill: nothing about it earns a medal */
export function createKillFacts() {
  return {
    first: false, headshot: false, cause: '', byHand: true, dist: 0, ads: 0, drawnAgo: Infinity, downed: false, revenge: false,
    savior: false, blind: false, facing: 1, deathsInRow: 0, timeLeft: Infinity, victimStreak: 0, chain: 1,
  };
}

/** @param {number} chain kills in the multi-kill chain, this one included @returns {number} its MEDAL bit, 0 for a lone kill */
export function multiKillBit(chain) {
  if (chain >= 5) return MEDAL.MASSACRE;
  if (chain === 4) return MEDAL.QUAD_KILL;
  if (chain === 3) return MEDAL.TRIPLE_KILL;
  if (chain === 2) return MEDAL.DOUBLE_KILL;
  return 0;
}

/**
 * Every medal the kill earns (MEDAL bits).
 * @param {KillFacts} f
 * @returns {number}
 */
export function decideMedals(f) {
  let m = 0;
  const gun = WEAPONS[f.cause];
  const hand = f.byHand;
  if (f.first) m |= MEDAL.FIRST_BLOOD;
  if (f.headshot) m |= MEDAL.HEADSHOT;
  // What the blow itself was: only the killer's own hand (a bleed-out credit has no shot to judge).
  if (hand && gun) {
    if (f.dist < POINT_BLANK_DISTANCE) m |= MEDAL.POINT_BLANK;
    if (f.dist > Math.min(LONGSHOT_DISTANCE, gun.rangeNear * LONGSHOT_RANGE_MUL)) m |= MEDAL.LONGSHOT;
    if (f.drawnAgo <= QUICK_DRAW_WINDOW) m |= MEDAL.QUICK_DRAW;
    if (gun.class === 'sniper' && f.ads < NO_SCOPE_ADS) m |= MEDAL.NO_SCOPE;
  }
  if (hand && f.cause === 'frag') m |= MEDAL.BOOM;
  if (hand && f.cause === 'knife') m |= MEDAL.HUMILIATION;
  if (hand && (gun || f.cause === 'knife') && (f.blind || f.facing < BLINDSIDE_FACING)) m |= MEDAL.BLINDSIDE;
  if (hand && f.downed) m |= MEDAL.UNKNEELED;
  // What the moment was.
  if (f.revenge) m |= MEDAL.REVENGE;
  if (f.savior) m |= MEDAL.SAVIOR;
  if (f.deathsInRow >= COMEBACK_DEATHS) m |= MEDAL.COMEBACK;
  if (f.timeLeft >= 0 && f.timeLeft <= BUZZER_BEATER_WINDOW) m |= MEDAL.BUZZER_BEATER;
  if (f.victimStreak >= SHUTDOWN_STREAK) m |= MEDAL.SHUTDOWN;
  return m | multiKillBit(f.chain);
}

const TOP_STEP = STREAKS[STREAKS.length - 1];
const STEP_BY_COUNT = new Map(STREAKS.map((s) => [s.streak, s]));

/**
 * The life streak's named step reached by the kill that made the streak `n`: every step from 2 to
 * 10, then every 5th kill; past the top step, every 5th kill repeats it.
 * @param {number} n @returns {typeof STREAKS[number] | null}
 */
export function streakStep(n) {
  if (!(n >= 2)) return null;
  const s = STEP_BY_COUNT.get(n);
  if (s) return s;
  return n > TOP_STEP.streak && n % 5 === 0 ? TOP_STEP : null;
}

/**
 * What a life streak counts, in words: "5 KILLS WITHOUT DYING". The ladder's names (BACK TO BACK,
 * ON A ROLL, HEATING UP) say nothing about what they count, and the kill medals count a different
 * thing again (kills within 4 s), so wherever a step lands the count is spelled out under it.
 * @param {number} n @returns {string} '' under two kills
 */
export function streakLine(n) {
  const c = Math.floor(Number(n) || 0);
  if (c < 2) return '';
  return `${c} KILL${c === 1 ? '' : 'S'} WITHOUT DYING`;
}

/**
 * The two streaks the game counts, told apart (the owner, 2026-12-07: "there was a separate kind of
 * streak for kills doing in recent time and kills doing in gaps"). The window one counts kills
 * within 4 s of each other (DOUBLE KILL, TRIPLE KILL, QUAD KILL, MASSACRE); the life one counts
 * kills in one life (the ladder). Every other medal is a single kill and belongs to neither.
 */
export const MEDAL_GROUPS = Object.freeze([
  Object.freeze({ id: 'in-a-row', label: 'IN A ROW', note: 'Kills within 4 seconds of each other' }),
  Object.freeze({ id: 'without-dying', label: 'WITHOUT DYING', note: 'Kills in one life' }),
]);

/** The window streak's medals: kills within 4 s of each other. */
const WINDOW_MEDALS = Object.freeze(['double_kill', 'triple_kill', 'quad_kill', 'massacre']);

/**
 * Which of the two streaks a medal counts: its group id, '' for a medal that counts neither.
 * @param {string} id @returns {'in-a-row'|'without-dying'|''}
 */
export function medalGroup(id) {
  if (WINDOW_MEDALS.includes(id)) return 'in-a-row';
  if (id.startsWith('streak_')) return 'without-dying';
  return '';
}

/** What earns each medal, in a sentence (the reel, CONTRACT 13.6): here, not in the first load's constants. */
export const MEDAL_DESC = Object.freeze({
  unkneeled: 'An elimination from your knees that rose you',
  massacre: 'Five or more kills, each within 4 s of the last',
  quad_kill: 'Four kills, each within 4 s of the last',
  shutdown: 'Ended an enemy\'s streak of 5 or more',
  triple_kill: 'Three kills, each within 4 s of the last',
  double_kill: 'Two kills within 4 s',
  buzzer_beater: 'A kill in the last 5 s of the match',
  no_scope: 'A sniper kill from the hip',
  savior: 'Killed an enemy who had just hurt a teammate',
  comeback: 'A kill after 4 deaths in a row',
  humiliation: 'A knife kill',
  blindside: 'Killed an enemy who was flashed or facing away',
  revenge: 'Killed the player who last killed you, within 20 s',
  first_blood: 'First kill of the match',
  quick_draw: 'A kill within 1 s of switching weapon',
  boom: 'A frag grenade kill',
  longshot: 'A kill from beyond 40 m, or well past the gun\'s range',
  point_blank: 'A gun kill from under 3 m',
  headshot: 'Killing blow to the head',
  streak_2: 'Two kills without dying',
  streak_3: 'Three kills without dying',
  streak_4: 'Four kills without dying',
  streak_5: 'Five kills without dying',
  streak_6: 'Six kills without dying',
  streak_7: 'Seven kills without dying',
  streak_8: 'Eight kills without dying',
  streak_9: 'Nine kills without dying',
  streak_10: 'Ten kills without dying',
  streak_15: 'Fifteen kills without dying',
  streak_20: 'Twenty kills without dying',
  streak_25: 'Twenty-five kills without dying, and every fifth after',
});

const TIER_RANK = Object.freeze({ rare: 0, skill: 1, common: 2 });
/** @type {Map<string, {id: string, name: string, tier: string, voice: boolean, rank: number, desc: string}>} */
const INFO = new Map();
MEDALS.forEach((m, i) => INFO.set(m.id, { id: m.id, name: m.name, tier: m.tier, voice: m.voice, rank: TIER_RANK[m.tier] * 100 + i, desc: MEDAL_DESC[m.id] }));
STREAKS.forEach((s) => INFO.set(s.id, { id: s.id, name: s.name, tier: s.tier, voice: s.voice, rank: TIER_RANK[s.tier] * 100 + 50 + s.streak / 100, desc: MEDAL_DESC[s.id] }));

/** @param {string} id a medal or streak step id @returns {{id: string, name: string, tier: string, voice: boolean, rank: number, desc: string} | null} lower rank = better */
export function medalInfo(id) {
  return INFO.get(id) || null;
}
/** @param {string} id @returns {'common'|'skill'|'rare'|''} */
export function medalTier(id) {
  const m = INFO.get(id);
  return m ? /** @type {any} */ (m.tier) : '';
}
/** Does the announcer speak it? (the rare medals named for it, FIRST BLOOD, and the streak words from 5 up) @param {string} id */
export function medalVoiced(id) {
  const m = INFO.get(id);
  return !!m && m.voice;
}
/**
 * The XP a medal is worth by its tier (MEDAL_XP), for the progression to pay as it decides: nothing
 * here grants XP. 0 for an unknown id.
 * @param {string} id a medal or streak step id
 */
export function medalXp(id) {
  const m = INFO.get(id);
  return m ? MEDAL_XP[m.tier] : 0;
}

/**
 * The one medal a kill shows big and plays: its best by tier, then display order (a medal before a
 * streak step of its own tier).
 * @param {string[]} ids the kill's medal ids @param {number} streak the kill's life streak
 * @returns {string|null}
 */
export function bestMedal(ids, streak) {
  let best = null;
  let rank = Infinity;
  for (const id of ids) {
    const m = INFO.get(id);
    if (m && m.rank < rank) {
      best = id;
      rank = m.rank;
    }
  }
  const step = streakStep(streak);
  if (step && INFO.get(step.id).rank < rank) best = step.id;
  return best;
}

/**
 * What one kill earns on screen and in sound (the HUD's stamp, audio/medals.js's stinger and announcer).
 * @param {number} bits the kill event's MEDAL bits @param {number} streak its life streak
 * @returns {{ids: string[], best: string|null, tier: string, voice: string|null, unkneeled: boolean, streak: number}}
 *   ids: the medals in display order, then the streak step; best: the one stamped big and played;
 *   voice: the best voiced id, if any (the announcer's word); streak: the kill's life streak, the
 *   count the ladder counts (shared/medals.js streakLine spells it out)
 */
export function killMedals(bits, streak) {
  const ids = medalIds(bits);
  const step = streakStep(streak);
  if (step) ids.push(step.id);
  const best = bestOf(ids);
  const voiced = ids.filter((id) => medalVoiced(id));
  return { ids, best, tier: best ? medalTier(best) : '', voice: voiced.length ? bestOf(voiced) : null, unkneeled: ids.includes('unkneeled'), streak: Math.floor(Number(streak) || 0) };
}

/** The best (lowest rank) of a list of medal and step ids. */
export function bestOf(ids) {
  let best = null;
  let rank = Infinity;
  for (const id of ids) {
    const m = medalInfo(id);
    if (m && m.rank < rank) {
      best = id;
      rank = m.rank;
    }
  }
  return best;
}

/** The reel lands every medal within this (s), each at most REEL_STEP apart; the last rings out. */
export const REEL_SPAN = 5;
export const REEL_STEP = 0.55;

/**
 * The medal reel (the match report's MEDALS, 9.12): every medal and streak step the player earned, the
 * commonest first and the rarest last, each landing on its own beat; all of them within REEL_SPAN.
 * @param {Record<string, number>} medals ResultRow.medals @returns {Array<{id: string, name: string, tier: string, count: number, at: number}>}
 */
export function reelPlan(medals) {
  const rows = [];
  for (const [id, count] of Object.entries(medals || {})) {
    const m = medalInfo(id);
    if (m && count > 0) rows.push({ id, name: m.name, tier: m.tier, count, rank: m.rank });
  }
  rows.sort((a, b) => b.rank - a.rank);
  const step = rows.length > 1 ? Math.min(REEL_STEP, REEL_SPAN / (rows.length - 1)) : 0;
  return rows.map((r, i) => ({
    id: r.id,
    name: r.name,
    tier: r.tier,
    count: r.count,
    // The two streaks are told apart where they land: the group (which of the two) and, for them
    // only, what they count. The other medals' names say what they are (HEADSHOT, LONGSHOT).
    group: medalGroup(r.id),
    desc: medalGroup(r.id) ? medalInfo(r.id).desc : '',
    at: Math.round(i * step * 1000) / 1000,
  }));
}
