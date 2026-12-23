// The spawn swap window as this client shows it (CONTRACT 4.3 `spawnSwap`, 9.3 `getSpawnSwap`): the
// server (offline, the authority) opens it at a spawn and answers every change made in it, with the
// time still left (it applied) or 0 (closed: it waits for the next spawn). The client only shows the
// window: it closes it early on its own shot, throw or swing and on damage, and never opens or extends it.

import { EV } from '../../../shared/events.js';
import { BUTTON } from '../../../shared/constants.js';

/**
 * What a pick in the window holds back until its re-equip is in the prediction: the trigger and the
 * grenades. The server re-equips first (its draw then blocks them), so a press made within that round
 * trip would be predicted with the old gun and never happen there: a phantom shot.
 */
const HELD = BUTTON.FIRE | BUTTON.LETHAL | BUTTON.TACTICAL;
/** The longest the hold waits for the server's answer and its snapshot (it is reliable; a lost match, a reset). */
const HOLD_MS = 2000;

/** @param {any} g shared game state (game/index.js) */
export function createSpawnSwap(g) {
  /** g.now() ms the window ends, 0 when closed. */
  let until = 0;
  /** Closed for this life: a later word from the server never reopens it. */
  let shut = false;
  /** A change shown as "applies now", until the server answers it. */
  let waiting = null;
  /** The trigger held after a pick (HELD), until the snapshot after the server's answer, and how long at most. */
  let hold = false;
  let answered = false;
  let holdUntil = 0;

  function close() {
    until = 0;
    shut = true;
  }

  return {
    /** The server's `spawnSwap {ms}`: open (a spawn), the answer to a change (ms left), or closed (0). */
    message(ms) {
      const now = g.now();
      if (ms > 0) {
        // A spawn's opener is sent before the spawn snapshot, while the prediction still shows the
        // last life dead: accept it even when shut, or a death snapshot the net queue dropped (a
        // frame over 2 s) leaves the latch shut and this life's window never opens. With a living
        // body a shut window stays shut: a late answer never reopens it.
        if (!shut || !g.local.hasEntity() || !g.local.cur.alive) {
          shut = false;
          until = until > now ? Math.min(until, now + ms) : now + ms;
        }
        waiting = null;
        // Re-equipped: the snapshot that carries it comes after this answer (afterSnapshot).
        if (hold) answered = true;
        return;
      }
      close();
      // Taken for the next spawn: the server keeps the gun in the hands, and so does the prediction.
      hold = false;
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
      hold = true;
      answered = false;
      holdUntil = g.now() + HOLD_MS;
    },
    /** A snapshot is in the prediction: the first one after the server's re-equip ends the hold. */
    afterSnapshot() {
      if (hold && answered) hold = false;
    },
    /** BUTTON bits a cmd must not carry now (a pick's re-equip on its way), else 0. */
    heldButtons() {
      if (!hold) return 0;
      if (g.now() < holdUntil) return HELD;
      hold = false;
      return 0;
    },
    /** A new life (or none): the last one's window and answer are forgotten. */
    reset() {
      until = 0;
      shut = false;
      waiting = null;
      hold = false;
    },
    /** ms left of the window, 0 when closed or when the local player has no living body. */
    left() {
      if (until === 0 || !g.match || !g.local.hasEntity() || !g.local.cur.alive) return 0;
      const ms = until - g.now();
      return ms > 0 ? ms : 0;
    },
  };
}
