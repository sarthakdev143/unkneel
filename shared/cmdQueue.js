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

import {
  CMD_QUEUE_MAX, CMD_CATCHUP_PER_TICK, CMD_STARVE_GRACE_TICKS, CMD_STALL_GRACE_TICKS, CMD_STALL_REFILL_TICKS, CMD_CREDIT_PER_TICK, CMD_CREDIT_MAX,
  CMD_CREDIT_STALL_MAX,
} from './constants.js';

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
 * @property {number} stallBudget     refills to STALL_BUDGET_MAX over CMD_STALL_REFILL_TICKS; a full budget forgives one stall
 * @property {boolean} forgiven       the current stall was forgiven, until its cmds are caught up
 */

/** A full stall budget: the ticks of the stall grace beyond the base grace. */
const STALL_BUDGET_MAX = CMD_STALL_GRACE_TICKS - CMD_STARVE_GRACE_TICKS;

/** @returns {CmdQueue} */
export function createCmdQueue() {
  return { cmds: [], lastQueuedSeq: 0, based: false, credit: CMD_CREDIT_START, starveTicks: 0, dropped: 0, stallBudget: STALL_BUDGET_MAX, forgiven: false };
}

/**
 * Re-base the sequence (an identity-proven socket rebind, Tier 2.6 — never a gap):
 * INPUT frames in flight on the dead socket are lost while the client's seq has
 * already advanced past them, so its next cmd would gap forever (each one a
 * violation, five an abuse close of an honest rejoined player). Queued cmds are
 * kept; the first cmd after the rebind fixes the new base, exactly like a fresh
 * entity's (pushCmds above). A live socket's gap still never re-bases.
 * @param {CmdQueue} q
 */
export function rebaseCmdQueue(q) {
  q.based = false;
  return q;
}

/** Forget queued cmds but keep the sequence position (respawn). A fresh body starts from the steady bank. */
export function flushCmdQueue(q) {
  q.cmds.length = 0;
  q.starveTicks = 0;
  q.credit = Math.min(q.credit, CMD_CREDIT_MAX);
  q.forgiven = false;
  return q;
}

/**
 * Accept the cmds of one decoded input message.
 * - the first cmd ever fixes the base (any seq);
 * - afterwards only seq === lastQueuedSeq + 1 is queued;
 * - a lower or equal seq is ignored (duplicate);
 * - a larger seq is a gap: the rest of the message is dropped and the function
 *   returns -1 (the caller counts one rate-limit violation). The base NEVER
 *   moves on a gap: re-basing would let a client skip seqs at will and pick
 *   the (playerId, seq)-keyed spread seeds of its shots. The transport is
 *   reliable and ordered, so an honest client cannot gap; only a client that
 *   skipped numbers (or falls hopelessly behind) stays refused, which the
 *   violation count turns into a kick.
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
  q.stallBudget = Math.min(q.stallBudget + STALL_BUDGET_MAX / CMD_STALL_REFILL_TICKS, STALL_BUDGET_MAX);
  if (n > 0) {
    // Credit is earned up to the steady bank, or up to the stall bank while a forgiven stall is
    // caught up. Credit above the cap is spent, never topped up, so a client that never stalls can
    // never burst further ahead than CMD_CREDIT_MAX.
    earn(q, q.forgiven ? CMD_CREDIT_STALL_MAX : CMD_CREDIT_MAX);
    const take = Math.min(n, n > 2 ? CMD_CATCHUP_PER_TICK : 1, Math.floor(q.credit));
    q.credit -= take;
    if (n - take <= 2) q.forgiven = false;
    q.starveTicks = 0;
    return take;
  }
  q.starveTicks++;
  // A stall that outlasts the base grace is forgiven when the stall budget is full (at most one
  // stall per CMD_STALL_REFILL_TICKS): it is waited out to CMD_STALL_GRACE_TICKS and banks up to
  // CMD_CREDIT_STALL_MAX, so its cmds are caught up at once. Any other is coasted after the base
  // grace, as a lag switch should be.
  if (q.starveTicks === CMD_STARVE_GRACE_TICKS + 1 && q.stallBudget >= STALL_BUDGET_MAX) {
    q.stallBudget = 0;
    q.forgiven = true;
  }
  if (q.starveTicks <= (q.forgiven ? CMD_STALL_GRACE_TICKS : CMD_STARVE_GRACE_TICKS)) {
    earn(q, q.forgiven ? CMD_CREDIT_STALL_MAX : CMD_CREDIT_MAX);
    return TICK_WAIT;
  }
  if (q.forgiven) {
    // A forgiven stall that outlasted even its grace: its idle steps carry no buttons and are not
    // charged, so its cmds are still caught up at once.
    earn(q, CMD_CREDIT_STALL_MAX);
  } else {
    earn(q, CMD_CREDIT_MAX);
    q.credit = Math.max(0, q.credit - 1);
  }
  return TICK_IDLE;
}

/** Earn one tick of credit up to `cap` (credit already above it is kept, not topped up). */
function earn(q, cap) {
  q.credit = Math.min(q.credit + CMD_CREDIT_PER_TICK, Math.max(cap, q.credit));
}

/** @param {CmdQueue} q @returns {InputCmd|undefined} the oldest waiting cmd */
export function shiftCmd(q) {
  return q.cmds.shift();
}
