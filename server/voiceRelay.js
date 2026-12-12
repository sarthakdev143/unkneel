// Team voice signalling relay (CONTRACT 4.2 `voice`, PROTOCOL 38): decides, from the room's
// roster alone, whether one player's WebRTC signalling frame may reach another. The media
// never crosses this server; this only forwards small JSON between teammates, and refuses
// everything else. Pure over the players map so the rules are testable without sockets:
// `relayVoice` returns `{toId}` to relay, `{error}` to refuse noisily, or null to drop silently
// (an unknown / self / bot target is a stale peer id, not an abuse signal).

import { ERR, VOICE_PEER_CAP } from '../shared/constants.js';

/**
 * Humans of one team in the room (team 0 is Deathmatch's everybody). The mesh cap counts
 * these: 6 humans make 15 peer links, the most a laptop upstream should be asked for.
 * @param {Map<number, any>} players @param {number} team @returns {number}
 */
export function teamHumanCount(players, team) {
  let n = 0;
  for (const p of players.values()) if (!p.isBot && p.team === team) n++;
  return n;
}

export function roomHumanCount(players) {
  let n = 0;
  for (const p of players.values()) if (!p.isBot) n++;
  return n;
}

/**
 * @param {Map<number, any>} players the room's id -> record map ({id, team, isBot})
 * @param {number} fromId the sender's player id
 * @param {{kind: string, to: number, data?: any}} msg a validated `voice` message
 * @param {boolean} [roomVoice] allow all humans in a private room to talk across teams
 * @returns {{toId: number}|{error: {code: string, message: string}}|null}
 */
export function relayVoice(players, fromId, msg, roomVoice = false) {
  const from = players.get(fromId);
  if (!from || from.isBot) return null;
  const to = players.get(msg.to);
  if (!to || to.isBot || msg.to === fromId) return null;
  // Leave is cleanup: it always lands, whatever the team or the cap, so a peer never
  // keeps a dead peer connection because the roster moved under it.
  if (msg.kind === 'leave') return { toId: msg.to };
  if (roomVoice) {
    if (roomHumanCount(players) > 12) {
      return { error: { code: ERR.NOT_ALLOWED, message: 'Too many speakers for voice chat.' } };
    }
    return { toId: msg.to };
  }
  if (from.team !== to.team) return { error: { code: ERR.NOT_ALLOWED, message: 'Voice chat is for your team only.' } };
  if (teamHumanCount(players, from.team) > VOICE_PEER_CAP) {
    return { error: { code: ERR.NOT_ALLOWED, message: 'Too many speakers for voice chat.' } };
  }
  return { toId: msg.to };
}
