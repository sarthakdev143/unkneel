// The spawn swap window as this client shows it (CONTRACT 4.3 `spawnSwap`, 9.3 `getSpawnSwap`): the
// server (offline, the authority) opens it at a spawn and answers every change made in it, with the
// time still left (it applied) or 0 (closed: it waits for the next spawn). The client only shows the
// window: it closes it early on its own shot, throw or swing and on damage, and never opens or extends it.

import { EV } from '../../../shared/events.js';

/** @param {any} g shared game state (game/index.js) */
export function createSpawnSwap(g) {
  /** g.now() ms the window ends, 0 when closed. */
  let until = 0;
  /** Closed for this life: a later word from the server never reopens it. */
  let shut = false;
  /** A change shown as "applies now", until the server answers it. */
  let waiting = null;

  function close() {
    until = 0;
    shut = true;
  }

  return {
    /** The server's `spawnSwap {ms}`: open (a spawn), the answer to a change (ms left), or closed (0). */
    message(ms) {
      const now = g.now();
      if (ms > 0) {
        if (!shut) until = until > now ? Math.min(until, now + ms) : now + ms;
        waiting = null;
        return;
      }
      close();
      // A change sent as "now" that reached a closed window: it waits for the next spawn after all.
      if (waiting) {
        const loadout = waiting;
        waiting = null;
        g.emit(EV.LOADOUT_CHANGED, { loadout, pending: true });
      }
    },
    /** The local player's own shot, throw or swing, or damage taken or dealt. */
    close,
    /** A change made while the window is open: shown as applying now, until the server answers. */
    pick(loadout) {
      waiting = loadout;
    },
    /** A new life (or none): the last one's window and answer are forgotten. */
    reset() {
      until = 0;
      shut = false;
      waiting = null;
    },
    /** ms left of the window, 0 when closed or when the local player has no living body. */
    left() {
      if (until === 0 || !g.match || !g.local.hasEntity() || !g.local.cur.alive) return 0;
      const ms = until - g.now();
      return ms > 0 ? ms : 0;
    },
  };
}
