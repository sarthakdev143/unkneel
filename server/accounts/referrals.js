// Invite codes (CONTRACT 6.7). Every account has one; `/r/CODE` leaves it in
// a cookie, and a brand-new Google account that signs in with it records who
// invited it. An invite earns nothing: every bit of the game is free.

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
