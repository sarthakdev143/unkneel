// Referral codes and the pairs a match counts for (CONTRACT 6.7). Every
// account has a code; `/r/CODE` leaves it in a cookie, and a brand-new
// Google account that signs in with it becomes that account's invitee.

import { ROOM_CODE_ALPHABET } from '../../shared/constants.js';

export const REFERRAL_CODE_LENGTH = 6;
const CODE_RE = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${REFERRAL_CODE_LENGTH}}$`);
const MAX_TRIES = 64;

/** @param {any} s @returns {boolean} */
export function isReferralCode(s) {
  return typeof s === 'string' && CODE_RE.test(s);
}

/**
 * A new code, drawn again while `taken(code)` says it is in use.
 * @param {() => number} [random] @param {(code: string) => boolean} [taken]
 */
export function newReferralCode(random = Math.random, taken = () => false) {
  let code = '';
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    code = '';
    for (let i = 0; i < REFERRAL_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[Math.floor(random() * ROOM_CODE_ALPHABET.length)];
    if (!taken(code)) return code;
  }
  throw new Error('no free referral code');
}

/**
 * The (invitee, inviter) pairs a finished match counts as one shared match:
 * both played as accounts, both were counted, the match was not bots-only,
 * and the invitee was referred by the inviter.
 * @param {import('../matchReport.js').MatchReport} report
 * @param {(profileId: number) => number|null} referredByOf
 * @returns {Array<[number, number]>}
 */
export function sharedMatchPairs(report, referredByOf) {
  const accounts = new Set();
  for (const pl of report.players) {
    const id = pl.identity;
    if (id && id.kind === 'account' && id.profileId > 0 && pl.tally.counted && !pl.tally.botsOnly) accounts.add(id.profileId);
  }
  const pairs = [];
  for (const invitee of accounts) {
    const inviter = referredByOf(invitee);
    if (inviter && inviter !== invitee && accounts.has(inviter)) pairs.push([invitee, inviter]);
  }
  return pairs;
}
