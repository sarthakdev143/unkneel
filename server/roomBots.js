// The bot roster of a room (CONTRACT 6.1 "Room rules"): bots fill up to the
// host's bot count but never past MAX_PLAYERS, make room when humans join,
// come back when humans leave and keep the teams level. The brains live in
// server/bots; here a bot is only a seat with a name and a loadout.

import { MAX_PLAYERS, TEAM, PHASE } from '../shared/constants.js';
import { sanitizeName } from '../shared/protocol.js';
import { botLoadout } from '../shared/loadouts.js';

/**
 * The bot that leaves when a human needs its seat: from the larger team, so
 * the newcomer (who joins the smaller one) restores the balance; among
 * those, the one with the least to lose.
 * @param {import('./room.js').Room} room
 * @returns {any|null} the bot's player record
 */
export function botToRemove(room) {
  let from = TEAM.NONE;
  if (room.mode.hasTeams) {
    const a = room.teamSize(TEAM.ALPHA);
    const b = room.teamSize(TEAM.BRAVO);
    from = a > b ? TEAM.ALPHA : b > a ? TEAM.BRAVO : TEAM.NONE;
    if (from === TEAM.NONE && room.match && room.match.teamScores[0] !== room.match.teamScores[1]) {
      // Level teams: free a seat on the side that is behind.
      from = room.match.teamScores[0] < room.match.teamScores[1] ? TEAM.ALPHA : TEAM.BRAVO;
    }
  }
  let pick = null;
  let pickScore = Infinity;
  for (let pass = 0; pass < 2 && !pick; pass++) {
    for (const p of room.players.values()) {
      if (!p.isBot || (pass === 0 && from !== TEAM.NONE && p.team !== from)) continue;
      const score = room.match?.players.get(p.id)?.score.score || 0;
      if (!pick || score < pickScore || (score === pickScore && p.id > pick.id)) {
        pick = p;
        pickScore = score;
      }
    }
  }
  return pick;
}

/**
 * Seat one more bot.
 * @param {import('./room.js').Room} room
 * @returns {any|null} the new record, or null when the room has no id left for it
 */
function addBot(room) {
  const id = room.ids.take();
  if (!id) return null;
  const names = room.manager.bots?.BOT_NAMES;
  const listed = names && names.length > 0 ? sanitizeName(names[(room.botNameCursor++) % names.length]) : null;
  const record = { id, name: room.uniqueName(listed || `Unit ${id}`), team: TEAM.NONE, isBot: true, loadout: botLoadout(id), conn: null, loaded: true };
  room.players.set(id, record);
  record.team = room.mode.assignTeam(room, record);
  room.openMatch()?.addPlayer(record);
  return record;
}

/**
 * Even out the teams by moving bots (never humans, who chose their side).
 * In a running match only a bot that is waiting to respawn changes sides:
 * it comes back on its new team with nobody seeing a soldier switch kit.
 * @param {import('./room.js').Room} room
 * @returns {boolean} true when a bot changed team
 */
export function balanceBots(room) {
  if (!room.mode.hasTeams) return false;
  const match = room.openMatch();
  let changed = false;
  for (let guard = 0; guard < MAX_PLAYERS; guard++) {
    const a = room.teamSize(TEAM.ALPHA);
    const b = room.teamSize(TEAM.BRAVO);
    if (Math.abs(a - b) < 2) break;
    const from = a > b ? TEAM.ALPHA : TEAM.BRAVO;
    let pick = null;
    for (const p of room.players.values()) {
      if (!p.isBot || p.team !== from) continue;
      const mp = match?.players.get(p.id);
      if (mp && mp.hasEntity && mp.state.alive) continue;
      if (!pick || p.id > pick.id) pick = p;
    }
    if (!pick) break;
    pick.team = from === TEAM.ALPHA ? TEAM.BRAVO : TEAM.ALPHA;
    changed = true;
  }
  return changed;
}

/**
 * Add / remove bots until the roster matches the settings. Nothing changes
 * during the end screen: the roster of a finished match stays as it was.
 * @param {import('./room.js').Room} room
 */
export function syncBots(room) {
  if (room.match && room.match.phase === PHASE.POST) return;
  const humans = room.humanCount();
  const want = Math.max(0, Math.min(room.maxPlayers() - humans,room.settings.botCount, MAX_PLAYERS - humans));
  let have = 0;
  for (const p of room.players.values()) if (p.isBot) have++;
  while (have > want) {
    const bot = botToRemove(room);
    if (!bot) break;
    room.drop(bot.id);
    have--;
  }
  while (have < want && addBot(room)) have++;
  balanceBots(room);
}
