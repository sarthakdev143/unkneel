// Per-player input queue policy of the server (docs/CONTRACT.md 4.5 and 6.3
// step 3), as pure allocation-light code so the rules exist exactly once and
// are unit-tested: sequence validation, catch-up, step credit, starve grace.
// server/match.js MUST drive every human player through these functions.
//
// Why each rule exists:
// - consecutive seq: the spread seed of a shot is keyed by (playerId, seq); a
//   client that could skip numbers could pick its seeds.
// - step credit: sim time advances per cmd, so cmds per second must be bounded
//   or a flooding client moves, fires and reloads faster.
// - starve grace: when a cmd is merely late the server waits instead of
//   inventing a step the client never predicted (no misprediction, no fake
//   button edges); only a real stall gets server-side idle steps.

import { CMD_QUEUE_MAX, CMD_CATCHUP_PER_TICK, CMD_STARVE_GRACE_TICKS, CMD_CREDIT_PER_TICK, CMD_CREDIT_MAX, CMD_CREDIT_STALL_MAX } from './constants.js';

/** @typedef {import('./types.js').InputCmd} InputCmd */

/** planTick result: step nothing this tick (a late cmd is being waited for). */
export const TICK_WAIT = 0;
/** planTick result: run one movement-only idle step (the client has stalled). */
export const TICK_IDLE = -1;
/** Step credit a fresh entity starts with. */
export const CMD_CREDIT_START = 2;

/**
 * @typedef {Object} CmdQueue
 * @property {InputCmd[]} cmds        waiting cmds, oldest first
 * @property {number} lastQueuedSeq   seq of the last cmd accepted (0 before the first)
 * @property {boolean} based          false until the first cmd fixed the sequence base
 * @property {number} credit          banked simulation steps
 * @property {number} starveTicks     consecutive ticks without a waiting cmd
 * @property {number} dropped         cmds discarded unsimulated because the queue overflowed (diagnostics)
 */

/** @returns {CmdQueue} */
export function createCmdQueue() {
  return { cmds: [], lastQueuedSeq: 0, based: false, credit: CMD_CREDIT_START, starveTicks: 0, dropped: 0 };
}

/** Forget queued cmds but keep the sequence position (respawn). */
export function flushCmdQueue(q) {
  q.cmds.length = 0;
  q.starveTicks = 0;
  return q;
}

/**
 * Accept the cmds of one decoded input message.
 * - the first cmd ever fixes the base (any seq);
 * - afterwards only seq === lastQueuedSeq + 1 is queued;
 * - a lower or equal seq is ignored (duplicate);
 * - a larger seq is a gap: the rest of the message is dropped, the base moves
 *   to that seq (so an honest client recovers with its next message) and the
 *   function returns -1 (the caller counts one rate-limit violation).
 * Beyond CMD_QUEUE_MAX the oldest cmds are discarded unsimulated.
 * @param {CmdQueue} q
 * @param {InputCmd[]} cmds decoded by shared/protocol.js (already validated by readCmd)
 * @returns {number} number of cmds queued, or -1 on a sequence gap
 */
export function pushCmds(q, cmds) {
  let accepted = 0;
  for (let i = 0; i < cmds.length; i++) {
    const cmd = cmds[i];
    if (q.based) {
      if (cmd.seq <= q.lastQueuedSeq) continue;
      if (cmd.seq !== q.lastQueuedSeq + 1) {
        q.lastQueuedSeq = cmd.seq;
        return -1;
      }
    }
    q.based = true;
    q.lastQueuedSeq = cmd.seq;
    q.cmds.push(cmd);
    accepted++;
    if (q.cmds.length > CMD_QUEUE_MAX) {
      q.cmds.shift();
      q.dropped++;
    }
  }
  return accepted;
}

/**
 * Decide what one server tick does for this player. Call exactly once per tick.
 * @param {CmdQueue} q
 * @returns {number} n > 0: shift n cmds (shiftCmd) and run each through stepPlayer;
 *   TICK_WAIT (0): step nothing; TICK_IDLE (-1): run one movement-only idle step.
 */
export function planTick(q) {
  const n = q.cmds.length;
  // A tick with nothing to step banks up to CMD_CREDIT_STALL_MAX (the stall is caught up at once
  // when its cmds arrive); a tick with cmds waiting only up to CMD_CREDIT_MAX, and credit above
  // that is spent, never topped up, so a client that never stalls can never burst further ahead.
  const cap = n === 0 ? CMD_CREDIT_STALL_MAX : Math.max(CMD_CREDIT_MAX, q.credit);
  q.credit = Math.min(q.credit + CMD_CREDIT_PER_TICK, cap);
  if (n > 0) {
    const take = Math.min(n, n > 2 ? CMD_CATCHUP_PER_TICK : 1, Math.floor(q.credit));
    q.credit -= take;
    q.starveTicks = 0;
    return take;
  }
  q.starveTicks++;
  if (q.starveTicks <= CMD_STARVE_GRACE_TICKS) return TICK_WAIT;
  q.credit = Math.max(0, q.credit - 1);
  return TICK_IDLE;
}

/** @param {CmdQueue} q @returns {InputCmd|undefined} the oldest waiting cmd */
export function shiftCmd(q) {
  return q.cmds.shift();
}
