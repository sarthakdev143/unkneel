// Reconnect policy (CONTRACT 9.2): which closes are final, and how long to
// wait before the next attempt. Pure, so the rules are unit-tested.

import { WS_CLOSE } from '../../../shared/constants.js';

/** Seconds before attempt 1, 2, 3, 4; the last value repeats. */
export const BACKOFF_S = Object.freeze([1, 2, 4, 8]);

/**
 * A close after which the client stays closed until an explicit connect():
 * its own disconnect(), a version mismatch (a stale tab must not hammer the
 * server with hellos) or a kick for abuse.
 * @param {number} code WebSocket close code
 * @param {boolean} intentional the client closed the socket itself
 */
export function isFinalClose(code, intentional) {
  return intentional || code === WS_CLOSE.VERSION || code === WS_CLOSE.ABUSE;
}

/** @param {number} attempt 0 for the first retry @returns {number} milliseconds to wait */
export function backoffDelayMs(attempt) {
  const i = Math.min(Math.max(0, attempt | 0), BACKOFF_S.length - 1);
  return BACKOFF_S[i] * 1000;
}
