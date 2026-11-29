// Live progress during a match (CONTRACT 6.7): when a kill, an assist or a rise moves one of a
// human's active challenges, that human gets a small `challenge { tick }` for the HUD toast; when the
// XP the match is sure to pay so far crosses a level, it gets `challenge { level }` for the HUD's
// level stamp. Display only: what counts is recorded from the MatchReport at the end. Called from
// killPlayer (server/scoring.js) and risePlayer (server/downs.js), so it costs nothing for bots.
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

/** The kill event this player just made: the newest `kill` of this tick naming it (killPlayer emits it before it calls here). */
function lastKillOf(match, id) {
  const events = match.events || [];
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev.type === 'kill' && ev.killer === id) return ev;
  }
  return null;
}

/**
 * Price the kills this player made since the last call (xpForKill), banked on the match player.
 * @param {import('../match.js').Match} match @param {any} p MatchPlayer
 */
function creditKills(match, p) {
  while (p.killXpCount < p.score.kills) {
    // The newest kill has its event at hand; any older one missed (never, today) is priced without it.
    p.killXp += xpForKill(p.killXpCount === p.score.kills - 1 ? lastKillOf(match, p.id) : null);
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

/** What the match has added so far, as a MatchTally (not won, not counted: those are decided at the end). */
function liveTally(p) {
  return {
    kills: p.score.kills, deaths: p.score.deaths, assists: p.score.assists, headshots: p.headshots, bestStreak: p.bestStreak,
    confirms: p.confirms || 0, denies: p.denies || 0, rises: p.rises || 0, killXp: creditedKillXp(p),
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
function tickLevel(match, p, conn, tally) {
  const lx = p.liveXp;
  if (!lx) return;
  const identity = conn.identity;
  if (!identity || (identity.profileId || 0) !== lx.profileId) {
    p.liveXp = null;
    return;
  }
  const remaining = match.phaseEndsAt > 0 ? Math.max(0, match.phaseEndsAt - match.time) + SAMPLE_SLACK_MS : Infinity;
  const factor = guaranteedFactor({
    companyMs: p.companyMs, liveMs: p.liveMs, remainingMs: remaining, matches: lx.matches,
    playedMs: playedMs(match, p),
  });
  const level = levelInfo(lx.xp + liveXp(tally, factor)).level;
  if (level <= lx.said) return;
  lx.said = level;
  conn.sendMsg(S2C.CHALLENGE, { level });
}

/**
 * The live step for one human after a kill, an assist or a rise (killPlayer, risePlayer): price its
 * new kills, tick every active challenge the match has moved since the last tick, and say a new level.
 * The name stays for its callers (scoring.js, downs.js).
 * @param {import('../match.js').Match} match @param {any} p MatchPlayer (a bot, or anything without a socket, is ignored)
 */
export function tickChallenges(match, p) {
  if (!p || p.brain || !p.room || !p.room.conn || !p.score) return;
  creditKills(match, p);
  const conn = p.room.conn;
  const live = p.live;
  if (!live && !p.liveXp) return;
  const tally = liveTally(p);
  tickLevel(match, p, conn, tally);
  // Ticks show while the match qualifies (A5), or for a first-3 player once its match is sure to count (A4).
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
