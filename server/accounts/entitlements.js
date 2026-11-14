// Peek & fire access (CONTRACT 6.7): guests lean in their first
// GUEST_LEAN_MATCHES matches with other people, accounts until leanUntil
// (30 days from sign-up, extended by grants). Pure rules, plus the one place
// the accounts service hooks into the match's lean policy
// (server/entitlements.js, owned by the lean batch).

import { setLeanPolicy } from '../entitlements.js';

/** Matches with other people a guest may lean in. */
export const GUEST_LEAN_MATCHES = 3;
const DAY_MS = 86400000;

/** @typedef {import('./store.js').ProfileRow} ProfileRow */

/**
 * May this profile lean right now? No row (degraded) = yes: access fails open.
 * @param {Pick<ProfileRow, 'kind'|'humanMatches'|'leanUntil'>|null} row @param {number} wallMs
 */
export function leanOpen(row, wallMs) {
  if (!row) return true;
  if (row.kind === 'guest') return row.humanMatches < GUEST_LEAN_MATCHES;
  return row.leanUntil > wallMs;
}

/**
 * The access block of a ProfileView.
 * @param {ProfileRow} row @param {{wallMs: number, adsPerUnlock: number, adsAvailable: boolean}} opts
 * @returns {import('../../shared/types.js').AccessView}
 */
export function accessFor(row, { wallMs, adsPerUnlock, adsAvailable }) {
  const guest = row.kind === 'guest';
  return {
    lean: leanOpen(row, wallMs),
    until: guest ? 0 : row.leanUntil,
    guestMatchesLeft: guest ? Math.max(0, GUEST_LEAN_MATCHES - row.humanMatches) : -1,
    ads: { available: !!adsAvailable, watched: row.adsWatched || 0, needed: adsPerUnlock },
    battlePass: 'soon',
  };
}

/**
 * leanUntil after `days` more: stacked on what is left, or from now when it ran out.
 * @param {Pick<ProfileRow, 'leanUntil'>} row @param {number} days @param {number} wallMs
 */
export function extendLean(row, days, wallMs) {
  return Math.max(row.leanUntil, wallMs) + days * DAY_MS;
}

/**
 * Make the match's lean policy ask the accounts: bots always lean; a human
 * leans by the access frozen when it entered the match (conn.leanFrozen), or
 * its live access outside a match.
 * @param {{leanAllowed(identity: any): boolean}} accounts
 */
export function installLeanPolicy(accounts) {
  setLeanPolicy((rp) => !!rp && (rp.isBot || !rp.conn || (rp.conn.leanFrozen ?? accounts.leanAllowed(rp.conn.identity)) === true));
}
