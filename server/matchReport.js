// The MatchReport (CONTRACT 6.3, 6.7): what each human did in a finished
// match, frozen on the tick the match enters POST, before anyone can leave
// the end screen. The accounts service records XP, stats and challenges from
// it after the tick; nothing here touches the store.

import { COUNTED_MATCH_MIN_MS, XP } from './accounts/rules.js';
import { creditedKillXp, creditedReviveXp } from './accounts/live.js';

/**
 * @typedef {Object} MatchReport
 * @property {number} matchId
 * @property {number} endedAt  server ms (Match.time) of the POST tick
 * @property {number} wallMs   the accounts wall clock at that tick: it picks the day and the challenge periods
 * @property {Array<{id: number, conn: any, identity: any, team: number, tally: import('../shared/types.js').MatchTally}>} players
 * @property {boolean} rated  a matchmade match (Quick Play: the server chose its bots), whose counted players' hidden ratings move (6.7)
 * @property {Array<{id: number, bot: string, kills: number, deaths: number, assists: number}>} lobby  everyone with a body at the
 *   end, bots included (`bot`: its tier, '' for a person): what the ratings are worked out against
 */

/** One key per person: a profile, else a guest id, else the socket. */
function personKey(conn) {
  const identity = conn && conn.identity;
  if (identity && identity.profileId > 0) return `p${identity.profileId}`;
  if (identity && identity.guestId) return `g${identity.guestId}`;
  return `c${conn ? conn.id : 0}`;
}

/**
 * Once a second of live play: every human with a body adds `ms` to its live time, and to its
 * company time when another person (not a second tab of itself) has a body too (ruling A5).
 * @param {import('./match.js').Match} match @param {number} ms
 */
export function samplePresence(match, ms) {
  const order = match.order;
  for (let i = 0; i < order.length; i++) {
    const p = order[i];
    if (p.brain || !p.hasEntity || !p.room.conn) continue;
    p.liveMs += ms;
    const me = personKey(p.room.conn);
    for (let k = 0; k < order.length; k++) {
      const o = order[k];
      if (o === p || o.brain || !o.hasEntity || !o.room.conn) continue;
      if (personKey(o.room.conn) !== me) {
        p.companyMs += ms;
        break;
      }
    }
  }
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
        kills: match.mode.id === 'zombies' && p.survival ? p.survival.kills : p.score.kills,
        deaths: p.score.deaths, assists: p.score.assists,
        headshots: match.mode.id === 'zombies' && p.survival ? p.survival.headshots : p.headshots,
        bestStreak: p.bestStreak,
        killXp: match.mode.id === 'zombies' && p.survival ? p.survival.kills * XP.KILL : creditedKillXp(p),
        bounties: p.bounties || 0, revives: p.revives || 0, reviveXp: creditedReviveXp(p),
        shots: p.shots, hits: p.shotsHit, killsBy: { ...p.killsBy }, won, counted, botsOnly: false,
        wavesCleared: p.survival?.wavesCleared || 0,
        medals: { ...p.medals },
      },
    });
  }
  // Ruling A5: bots only = other people were with this player for less than half of its own live
  // time. Without a single sample (a stay under a second) it falls back to who has a body now.
  const nobodyNow = people.size < 2;
  for (const pl of players) {
    const p = match.players.get(pl.id);
    pl.tally.botsOnly = p && p.liveMs > 0 ? p.companyMs * 2 < p.liveMs : nobodyNow;
  }
  const lobby = [];
  for (const p of match.players.values()) {
    if (!p.hasEntity) continue;
    lobby.push({ id: p.id, bot: p.room.isBot ? p.botDifficulty || 'regular' : '', kills: p.score.kills, deaths: p.score.deaths, assists: p.score.assists });
  }
  return { matchId: match.matchId, recordKey: match.recordKey || null, endedAt: match.time, wallMs, players, rated: !!match.matchmade, lobby };
}
