// The MatchReport (CONTRACT 6.3, 6.7): what each human did in a finished
// match, frozen on the tick the match enters POST, before anyone can leave
// the end screen. The accounts service records XP, stats and challenges from
// it after the tick; nothing here touches the store.

import { COUNTED_MATCH_MIN_MS } from './accounts/rules.js';

/**
 * @typedef {Object} MatchReport
 * @property {number} matchId
 * @property {number} endedAt  server ms (Match.time) of the POST tick
 * @property {number} wallMs   the accounts wall clock at that tick: it picks the day and the challenge periods
 * @property {Array<{id: number, conn: any, identity: any, team: number, tally: import('../shared/types.js').MatchTally}>} players
 */

/** One key per person: a profile, else a guest id, else the socket. */
function personKey(conn) {
  const identity = conn && conn.identity;
  if (identity && identity.profileId > 0) return `p${identity.profileId}`;
  if (identity && identity.guestId) return `g${identity.guestId}`;
  return `c${conn ? conn.id : 0}`;
}

/**
 * @param {import('./match.js').Match} match a match that has just entered POST (match.result is set)
 * @param {number} wallMs
 * @returns {MatchReport}
 */
export function buildMatchReport(match, wallMs) {
  const result = match.result;
  const teams = match.mode.hasTeams;
  const players = [];
  const people = new Set();
  for (const p of match.players.values()) {
    const conn = p.room.conn;
    if (p.room.isBot || !conn) continue;
    const team = p.room.team;
    const won = !!result && (teams ? !result.draw && result.winnerTeam === team : result.winnerId === p.id);
    const counted = p.hasEntity && match.time - Math.max(p.joinedAt, match.liveStartedAt) >= COUNTED_MATCH_MIN_MS;
    if (p.hasEntity) people.add(personKey(conn));
    players.push({
      id: p.id,
      conn,
      identity: conn.identity || null,
      team,
      tally: {
        kills: p.score.kills, deaths: p.score.deaths, assists: p.score.assists, headshots: p.headshots, bestStreak: p.bestStreak,
        shots: p.shots, hits: p.shotsHit, killsBy: { ...p.killsBy }, won, counted, botsOnly: false,
      },
    });
  }
  // Ruling A1: fewer than two different people with a body = a match against bots.
  const botsOnly = people.size < 2;
  for (const pl of players) pl.tally.botsOnly = botsOnly;
  return { matchId: match.matchId, endedAt: match.time, wallMs, players };
}
