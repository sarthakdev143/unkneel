// Live progress during a match (CONTRACT 6.7): when a kill, an assist or a rise moves one of a
// human's active challenges, that human gets a small `challenge { tick }` for the HUD toast; when the
// XP the match is sure to pay so far crosses a level, it gets `challenge { level }` for the HUD's
// level stamp; when the day's last daily is done and the record is sure to pay the set (the same
// guarantee, the same UTC day, not paid today), `challenge { setComplete: true }`, once. Past 00:00 UTC
// a running match shows no tick of the old day's draw. Display only: what counts is recorded from the MatchReport at the end. Called from
// killPlayer (server/scoring.js), so it costs nothing for bots.
// Each kill is priced here as it happens (rules.js xpForKill, the one place medal XP plugs in) and
// banked on the match player; the report carries the sum (MatchTally.killXp).

import { S2C } from '../../shared/protocol.js';
import { levelInfo } from '../../shared/progression.js';
import { metricValue, advance, xpForKill, liveXp, guaranteedFactor, XP, BOTS_ONLY_EXEMPT_MATCHES, COUNTED_MATCH_MIN_MS } from './rules.js';

/** One presence sample (matchFlow.js samples live time once a second): the most it can add past the time left. */
const SAMPLE_SLACK_MS = 1000;

/** Do two identities name the same person (a second tab of one guest, or one account)? */
function samePerson(a, b) {
  if (!a || !b) return a === b;
  if (a.profileId > 0 || b.profileId > 0) return a.profileId === b.profileId;
  return a.guestId === b.guestId;
}

/**
 * True when another human with a body is in the match (ruling A1: a match with
 * bots only never moves a challenge, so it does not tick either).
 * @param {import('../match.js').Match} match @param {any} p MatchPlayer
 */
export function hasHumanCompany(match, p) {
  const me = p.room.conn && p.room.conn.identity;
  const order = match.order;
  for (let i = 0; i < order.length; i++) {
    const o = order[i];
    if (o === p || o.brain || !o.hasEntity || !o.room.conn) continue;
    if (!samePerson(me, o.room.conn.identity)) return true;
  }
  return false;
}

/**
 * Does the match so far qualify as one with people (ruling A5)? Other humans were there for at
 * least half of this player's live time so far; before the first sample, whether one is there now.
 */
export function qualifiesNow(match, p) {
  return p.liveMs > 0 ? p.companyMs * 2 >= p.liveMs : hasHumanCompany(match, p);
}

/** Live play since the later of the join and the live start, as buildMatchReport counts it (COUNTED_MATCH_MIN_MS). */
const playedMs = (match, p) => match.time - Math.max(p.joinedAt, match.liveStartedAt);

/**
 * A first-3 player (ruling A4) whose match is sure to count: its challenges move even with bots only,
 * so its ticks show (the guided first matches are bots only).
 */
function exemptSure(match, p) {
  return !!p.liveXp && p.liveXp.matches < BOTS_ONLY_EXEMPT_MATCHES && playedMs(match, p) >= COUNTED_MATCH_MIN_MS;
}

/** Every `kill` event of this tick naming this killer, in the order they happened (killPlayer emits each before it calls here). */
function killsOf(match, id) {
  const events = match.events || [];
  const out = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type === 'kill' && ev.killer === id) out.push(ev);
  }
  return out;
}

/**
 * Price the kills this player made since the last call (xpForKill), banked on the match player.
 * @param {import('../match.js').Match} match @param {any} p MatchPlayer
 */
function creditKills(match, p) {
  const pending = p.score.kills - p.killXpCount;
  if (pending <= 0) return;
  // Every pending kill is priced with its own event when the events are at hand: a burst of
  // kills in one tick lands them together (a blast, several finishing rounds), and pricing the
  // older ones plain while only the newest carried its medals made the total depend on how
  // the kills were grouped into calls. killXp is a sum, so the newest `pending` events are
  // the pending kills' (an older event already priced is never reused: it is behind them).
  const evs = killsOf(match, p.id).slice(-pending);
  for (let i = 0; i < pending; i++) {
    p.killXp += xpForKill(i < evs.length ? evs[i] : null);
    p.killXpCount += 1;
  }
}

/**
 * What a match player's kills are worth for the record: what xpForKill credited, plus XP.KILL for
 * any kill it was not asked about (a kill path that did not call here).
 * @param {any} p MatchPlayer @returns {number}
 */
export function creditedKillXp(p) {
  const kills = p.score ? p.score.kills : 0;
  return (p.killXp || 0) + Math.max(0, kills - (p.killXpCount || 0)) * XP.KILL;
}

/** What a match player's revives are worth for the record: XP.REVIVE each, banked as it happened. @param {any} p MatchPlayer @returns {number} */
export function creditedReviveXp(p) {
  return Number.isFinite(p.reviveXp) && p.reviveXp >= 0 ? p.reviveXp : (p.revives || 0) * XP.REVIVE;
}

/** What the match has added so far, as a MatchTally (not won, not counted: those are decided at the end). */
function liveTally(p) {
  return {
    kills: p.score.kills, deaths: p.score.deaths, assists: p.score.assists, headshots: p.headshots, bestStreak: p.bestStreak,
    killXp: creditedKillXp(p), revives: p.revives || 0, reviveXp: creditedReviveXp(p),
    shots: p.shots, hits: p.shotsHit, killsBy: p.killsBy, won: false, counted: false, botsOnly: false,
  };
}

/**
 * The level the XP this match is sure to pay so far reaches (rules.js liveXp at guaranteedFactor),
 * told once per new level: `challenge { level }`. Never above the level the record will give a
 * player who stays to the end. A socket that became someone else (a sign-in mid-match) stops here:
 * its base XP is no longer this person's.
 * @param {import('../match.js').Match} match @param {any} p MatchPlayer @param {any} conn @param {any} tally liveTally(p)
 */
function tickLevel(match, p, conn, tally, factor) {
  const lx = p.liveXp;
  const level = levelInfo(lx.xp + liveXp(tally, factor)).level;
  if (level <= lx.said) return;
  lx.said = level;
  conn.sendMsg(S2C.CHALLENGE, { level });
}

/**
 * The most live time still to come: the time left, plus one presence sample; unbounded with no end set.
 * It is the MATCH's clock that says how much live time is still to come (6.8): in the modes played in
 * rounds the phase's clock is the ROUND's, and the match has not ended when the round has - a side that
 * is sure to be paid in full is sure of the match's own remaining time, not of the round's. Before the
 * match has opened a round there is no match clock yet, and the phase's clock is the best there is.
 */
const remainingOf = (match) => {
  const until = match.matchEndsAt > 0 ? match.matchEndsAt : match.phaseEndsAt;
  return until > 0 ? Math.max(0, until - match.time) + SAMPLE_SLACK_MS : Infinity;
};

/** The wall clock now, read through the match clock from the moment the live state was taken (liveXp). */
const wallOf = (match, lx) => (lx.wallAt || 0) + (match.time - (lx.timeAt ?? match.time));

/**
 * The daily set, said by the server alone (`challenge { setComplete }`, once): every daily of the draw the
 * match began in is done (before it, or by this match's progress), none was paid today, the record is sure
 * to pay in full (`factor` 1: not bots only, A5/A4), and the match ends before the day does (the record
 * credits the day of its end).
 */
function tickSet(match, p, conn, tally, factor) {
  const lx = p.liveXp;
  if (lx.setSaid || lx.setPaid || factor !== 1 || !Array.isArray(lx.dailies) || lx.dailies.length === 0) return;
  if (!(wallOf(match, lx) + remainingOf(match) < lx.dayEndsAt)) return;
  const live = p.live || [];
  for (const id of lx.dailies) {
    if ((lx.dailiesDone || []).includes(id)) continue;
    const c = live.find((x) => x.id === id);
    if (!c || advance(c, c.base, metricValue(c.metric, tally)) < c.target) return;
  }
  lx.setSaid = true;
  conn.sendMsg(S2C.CHALLENGE, { setComplete: true });
}

/**
 * The live step for one human after a kill or an assist (killPlayer): price its
 * new kills, tick every active challenge the match has moved since the last tick, and say a new level.
 * The name stays for its callers (scoring.js).
 * @param {import('../match.js').Match} match @param {any} p MatchPlayer (a bot, or anything without a socket, is ignored)
 */
export function tickChallenges(match, p) {
  if (!p || p.brain || !p.room || !p.room.conn || !p.score) return;
  creditKills(match, p);
  const conn = p.room.conn;
  const live = p.live;
  if (!live && !p.liveXp) return;
  const tally = liveTally(p);
  const lx = p.liveXp;
  // A socket that became someone else (a sign-in mid-match): its base XP and its draw are not this person's.
  if (lx && (!conn.identity || (conn.identity.profileId || 0) !== lx.profileId)) p.liveXp = null;
  if (p.liveXp) {
    const factor = guaranteedFactor({ companyMs: p.companyMs, liveMs: p.liveMs, remainingMs: remainingOf(match), matches: lx.matches, playedMs: playedMs(match, p) });
    tickLevel(match, p, conn, tally, factor);
    // Past 00:00 UTC the draw the match began with is yesterday's: the record credits the new day.
    if (lx.dayEndsAt > 0 && wallOf(match, lx) >= lx.dayEndsAt) return;
    tickChallengeList(match, p, conn, tally);
    tickSet(match, p, conn, tally, factor);
    return;
  }
  tickChallengeList(match, p, conn, tally);
}

/** The ticks of the active challenges this step moved, while the match qualifies (A5) or a first-3 player's is sure to count (A4). */
function tickChallengeList(match, p, conn, tally) {
  const live = p.live;
  if (!live || live.length === 0 || !(qualifiesNow(match, p) || exemptSure(match, p))) return;
  for (let i = 0; i < live.length; i++) {
    const c = live[i];
    const progress = advance(c, c.base, metricValue(c.metric, tally));
    const last = p.liveSent[c.id] ?? c.base;
    if (progress <= last) continue;
    p.liveSent[c.id] = progress;
    conn.sendMsg(S2C.CHALLENGE, { tick: { id: c.id, label: c.label, progress, target: c.target, done: progress >= c.target, period: c.period } });
  }
}
