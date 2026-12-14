// The spawn swap window (CONTRACT 4.2 `setLoadout`, 4.3 `spawnSwap`): for SPAWN_SWAP_MS after a spawn, a
// loadout change re-equips the living player where it stands (Room.setLoadout). The window is the
// server's alone (MatchPlayer.swapUntil); the client is told when it opens and when it closes, and
// only displays it.

import { SPAWN_SWAP_MS, SPAWN_PROTECTION, PHASE } from '../shared/constants.js';
import { S2C } from '../shared/protocol.js';

/**
 * A spawn opens its swap window, for a human with a loadout to choose (in Demolition the kit is bought there), and says so to
 * it alone. In the live round it is SPAWN_SWAP_MS; before it (the pre-round, where any change applies at
 * once anyway, and the loading phase) only as long as the spawn's protection, so none of a pre-round
 * spawn's window is left, unprotected, for the live round.
 */
export function openSwap(match, p) {
  p.swapUntil = 0;
  if (match.mode?.id === 'zombies') return; // Graveyard: no spawn swap — the kit changes only at vending (M12) or the next spawn
  if (p.room.isBot) return;
  const ms = match.phase === PHASE.LIVE ? SPAWN_SWAP_MS : Math.min(SPAWN_SWAP_MS, SPAWN_PROTECTION * 1000);
  p.swapUntil = match.time + ms;
  p.room.conn?.sendMsg(S2C.SPAWN_SWAP, { ms });
}

/** The spawn swap window is open for this player now (it closes by itself at swapUntil). */
export function swapOpen(match, p) {
  return p.swapUntil > 0 && match.time < p.swapUntil;
}

/**
 * The window closes for good: the first shot, throw or knife of the life, or damage taken or dealt
 * (combat.js). Said once, and only while it was still open; one that ran out is closed silently
 * (the client counts it down itself).
 */
export function closeSwap(match, p) {
  if (p.swapUntil === 0) return;
  const open = match.time < p.swapUntil;
  p.swapUntil = 0;
  if (open) p.room.conn?.sendMsg(S2C.SPAWN_SWAP, { ms: 0 });
}
