// Live challenge ticks during a match (CONTRACT 6.7): when a kill or an
// assist moves one of a human's active challenges, that human gets a small
// `challenge` message for the HUD toast. Display only: what counts is
// recorded from the MatchReport at the end. Called from killPlayer, so it
// costs nothing for bots and players without challenges.

import { S2C } from '../../shared/protocol.js';
import { metricValue, advance } from './rules.js';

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

/** What the match has added so far, as a MatchTally (not won, not counted: those are decided at the end). */
function liveTally(p) {
  return {
    kills: p.score.kills, deaths: p.score.deaths, assists: p.score.assists, headshots: p.headshots, bestStreak: p.bestStreak,
    shots: p.shots, hits: p.shotsHit, killsBy: p.killsBy, won: false, counted: false, botsOnly: false,
  };
}

/**
 * Send a `challenge` tick for every active challenge of `p` this match has moved since the last tick.
 * @param {import('../match.js').Match} match @param {any} p MatchPlayer (anything without `live` is ignored)
 */
export function tickChallenges(match, p) {
  const live = p && p.live;
  if (!live || live.length === 0) return;
  const conn = p.room.conn;
  if (!conn || !qualifiesNow(match, p)) return;
  const tally = liveTally(p);
  for (let i = 0; i < live.length; i++) {
    const c = live[i];
    const progress = advance(c, c.base, metricValue(c.metric, tally));
    const last = p.liveSent[c.id] ?? c.base;
    if (progress <= last) continue;
    p.liveSent[c.id] = progress;
    conn.sendMsg(S2C.CHALLENGE, { tick: { id: c.id, label: c.label, progress, target: c.target, done: progress >= c.target } });
  }
}
