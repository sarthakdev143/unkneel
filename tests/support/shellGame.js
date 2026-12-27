// The lobby shell's ctx.game partial (Tier 5.4 consolidation: was five shape-identical
// local copies in uishell-home-lobby x2, uishell-lobby-review, uishell-dom-sink-census and
// room-voice-link, varying only by room, host predicate, maps source and name lookup).
// Defaults mirror the common copy: host = room.hostId === 1, names resolved from the room.
import { DEFAULT_LOADOUT } from '../../shared/loadouts.js';

/**
 * @param {{ room: object, isHost?: () => boolean, maps?: object[], nameOf?: (id: number) => string }} opts
 * @returns {object} the shell's game partial (room/getRoom/getLocalId/getPlayerName/isHost/getMatch/getLoadout/getProfile/getSelectableMaps)
 */
export function createShellGame({ room, isHost, maps, nameOf } = {}) {
  const game = {
    room,
    getRoom: () => game.room,
    getLocalId: () => 1,
    getPlayerName: nameOf ?? ((id) => room.players.find((p) => p.id === id)?.name || ''),
    isHost: isHost ?? (() => room.hostId === 1),
    getMatch: () => null,
    getLoadout: () => DEFAULT_LOADOUT,
    getProfile: () => null,
    getSelectableMaps: () => maps,
  };
  return game;
}
