// Which way the local player's knife cuts (CONTRACT 9.8, 7.6): consecutive slashes alternate, a
// forehand (high right to low left) answered by a backhand (low left to high right), the way a
// fighter keeps the blade moving instead of winding the same cut up again. View and camera only:
// the side is never sent, never in PlayerState and never read by the sim, the server or the bots.
// Latched once per swing at its LOCAL_MELEE 'start', from the cmd sequence of that tick (one per
// fixed step), so it is the same at any frame rate and a start reported twice cannot flip it.

import { MELEE_KIND, DT } from '../../../shared/constants.js';
import { meleeParams } from '../../../shared/weapons.js';

/** The forehand: high right to low left. Every chain starts with it. */
export const KNIFE_FOREHAND = 0;
/** The backhand: low left to high right, from where the forehand finished. */
export const KNIFE_BACKHAND = 1;
/**
 * Seconds from one slash's start to the next's for the next to answer it with a backhand: the
 * slash's cooldown (a held FIRE's chain, 0.5 s) and a little more for a quick second press.
 */
export const CHAIN_WINDOW = meleeParams(MELEE_KIND.SLASH).cooldown + 0.15;
const WINDOW_TICKS = Math.round(CHAIN_WINDOW / DT);
/** Two starts closer than this (in ticks) are the same swing reported again: the shortest cooldown is 0.5 s. */
const SAME_SWING_TICKS = Math.round((0.5 * meleeParams(MELEE_KIND.SLASH).cooldown) / DT);

export function createKnifeChain() {
  let side = KNIFE_FOREHAND;
  /** Side of the last slash-like swing (-1: the last swing was no slash, or none yet). */
  let lastSide = -1;
  let lastSeq = -1e9;
  return {
    /** The side of the running (or last) swing. */
    get side() {
      return side;
    },
    /**
     * A swing starts on the tick of cmd `seq`. The slash, and the quick melee with the knife in
     * the hands (the slash on V's clock), answer a forehand that started within CHAIN_WINDOW with
     * a backhand; a stab, the quick melee from a gun, or a pause starts over at the forehand.
     * @param {number} kind MELEE_KIND.* @param {boolean} knifeInHands @param {number} seq
     * @returns {number} KNIFE_FOREHAND | KNIFE_BACKHAND
     */
    start(kind, knifeInHands, seq) {
      const ahead = seq - lastSeq;
      if (ahead >= 0 && ahead < SAME_SWING_TICKS) return side;
      const slashLike = knifeInHands && kind !== MELEE_KIND.STAB;
      // Only a swing after the forehand answers it: a cmd sequence that starts over (a new match)
      // is a new chain.
      side = slashLike && lastSide === KNIFE_FOREHAND && ahead > 0 && ahead <= WINDOW_TICKS ? KNIFE_BACKHAND : KNIFE_FOREHAND;
      lastSide = slashLike ? side : -1;
      lastSeq = seq;
      return side;
    },
    /** A new life: the next swing is a forehand. */
    reset() {
      side = KNIFE_FOREHAND;
      lastSide = -1;
      lastSeq = -1e9;
    },
  };
}
