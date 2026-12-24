// Sign-in and the session it mints (CONTRACT 6.7): find or create the
// account a Google (or dev) credential names, grant a held donation's
// Supporter badge, fold the browser's guest in once (merge.js), and sign
// the session token; plus the two token readings that name a guest or an
// account (a verified guest token with no revocation behind it, a session
// cookie whose epoch is still current). The accounts service owns the
// guard (the outage state behind it) and the socket rebind after a merge;
// those arrive here as deps, and this module owns only the sign-in
// transaction's shape and the token lookups.

import { randomInt } from 'node:crypto';
import { verifyGuestToken, signSession, verifySession, parseCookies, SESSION_COOKIE } from './tokens.js';
import { isReferralCode, newReferralCode } from './referrals.js';
import { GUEST_MERGE_CAP } from './merge.js';

/** @typedef {import('./store.js').ProfileRow} ProfileRow */

const NAME_MAX = 32;

/** A display name from Google: no control characters, trimmed, at most 32 characters. */
function cleanDisplayName(name) {
  // eslint-disable-next-line no-control-regex
  return String(name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, NAME_MAX);
}

/**
 * @param {{store: import('./store.js').Store|null, secret: Buffer, wallNow: () => number, guard: (site: string, fn: () => any, fallback: any) => any, mergeGuest: (guestId: string, accountId: number) => number, rebindGuest: (guestId: string, accountId: number) => void}} opts
 */
export function createSignIn({ store, secret, wallNow, guard, mergeGuest, rebindGuest }) {
  /** The account a sign-in names, created when new. Runs inside a transaction. */
  function findOrCreateAccount({ sub, email, name, now, refCode }) {
    let row = store.getByGoogle(sub);
    if (!row) {
      // A brand-new account that arrives through a friend's link records who invited it (6.7); it earns nothing.
      const code = typeof refCode === 'string' ? refCode.toUpperCase() : '';
      const inviter = isReferralCode(code) ? store.getByReferralCode(code) : null;
      const referredBy = inviter && inviter.kind === 'account' ? inviter.id : null;
      const referralCode = newReferralCode(() => randomInt(0, 0x100000000) / 0x100000000, (c) => !!store.getByReferralCode(c));
      row = store.createAccount({ googleSub: sub, email, name, now, referralCode, referredBy });
      if (referredBy) store.addReferral(row.id, referredBy);
    } else if ((email && row.email !== email) || (name && !row.name)) {
      store.updateProfile(row.id, { email: email || row.email, name: row.name || name });
      row = /** @type {ProfileRow} */ (store.getProfile(row.id));
    }
    return row;
  }

  /** A donation for one account: the cosmetic Supporter badge, and nothing else (6.7). Inside a transaction. */
  function applySupport(profileId) {
    if (store.getProfile(profileId)) store.updateProfile(profileId, { supporter: 1 });
  }

  /**
   * The guest a hello or sign-in token names: null for a forged, expired or deleted
   * one. A deleted guest (revoked in the store, migration 8) binds exactly like an
   * unknown token: a fresh guest.
   * @param {string} [token]
   * @returns {{guestId: string, legacy: boolean}|null}
   */
  function guestTokenOf(token) {
    const verified = verifyGuestToken(secret, token, Math.floor(wallNow() / 1000));
    if (!verified) return null;
    if (store && guard('bind', () => store.isGuestRevoked(verified.guestId), false)) return null;
    return verified;
  }

  /** The shared tail of Google and dev sign-in: account, merge, session, rebind. */
  function signIn({ sub, email, name }, guestToken, refCode) {
    if (!store) throw new Error('store');
    const now = wallNow();
    const guestId = guestTokenOf(guestToken)?.guestId || null;
    const { row, merged, mergeCapped } = store.transaction(() => {
      const account = findOrCreateAccount({ sub, email, name: cleanDisplayName(name), now, refCode });
      // A donation that arrived for this email before it had an account gives its badge now.
      if (email && store.takePendingSupport(email).length > 0) applySupport(account.id);
      // At most GUEST_MERGE_CAP guests ever fold into one account: past that the player is signed in
      // and the guest stays as it was (guest daily bonuses cannot be farmed into one account).
      const g = guestId ? store.getByGuest(guestId) : null;
      const capped = !!g && g.kind === 'guest' && !g.mergedInto && g.id !== account.id && store.countMergedInto(account.id) >= GUEST_MERGE_CAP;
      return { row: account, merged: guestId && !capped ? mergeGuest(guestId, account.id) : 0, mergeCapped: capped };
    });
    const sessionToken = signSession(secret, row.id, row.sessionEpoch, Math.floor(now / 1000));
    if (guestId) rebindGuest(guestId, row.id);
    return { profileId: row.id, sessionToken, merged, mergeCapped };
  }

  /**
   * The account a `bl_session` cookie names, when the token is genuine and its epoch current.
   * @param {string|undefined} cookieHeader @returns {{profileId: number, epoch: number}|null}
   */
  function sessionOf(cookieHeader) {
    const token = parseCookies(cookieHeader)[SESSION_COOKIE];
    if (!token || !store) return null;
    const s = verifySession(secret, token, Math.floor(wallNow() / 1000));
    if (!s) return null;
    const row = guard('session lookup', () => store.getProfile(s.profileId), null);
    return row && row.kind === 'account' && row.sessionEpoch === s.epoch ? { profileId: row.id, epoch: row.sessionEpoch } : null;
  }

  return { signIn, sessionOf, guestTokenOf, applySupport };
}
