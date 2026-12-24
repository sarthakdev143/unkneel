// Binding a greeted socket (CONTRACT 6.7): the account of its upgrade
// cookie, else the guest of its hello token (or a brand-new guest), with the
// streak touch and the funnel's `returned` along the way. The accounts
// service owns the guard (the outage state behind it), the socket registry
// behind attach, and the card refresh; those arrive here as deps, and this
// module owns only the bind's shape. Every store call goes through the guard
// dep, exactly as it did in the service, so the bind still never throws.

import { newGuestId, signGuest } from './tokens.js';
import { touchStreak, utcDay } from './rules.js';
import { FUNNEL, portalMetric, fromPortal } from './funnel.js';

/**
 * Who is on a socket (`conn.identity`). profileId 0 = nothing is saved (degraded).
 * @typedef {{kind: 'guest'|'account', profileId: number, guestId: string}} Identity
 */

/**
 * @param {{store: import('./store.js').Store|null, secret: Buffer, wallNow: () => number, guard: (site: string, fn: () => any, fallback: any) => any, guestTokenOf: (token?: string) => {guestId: string, legacy: boolean}|null, funnel: ReturnType<import('./funnel.js').createFunnel>, attach: (conn: any) => void, refresh: (conn: any) => void}} opts
 */
export function createBindHello({ store, secret, wallNow, guard, guestTokenOf, funnel, attach, refresh }) {
  /**
   * Bind a greeted socket: the account of its upgrade cookie, else the guest of its token
   * (or a brand-new guest). Never throws.
   * @param {any} conn @param {string} [guestToken]
   * @returns {{guestToken?: string}} a new signed guest token when one was minted
   */
  function bindHello(conn, guestToken) {
    const now = wallNow();
    const nowSec = Math.floor(now / 1000);
    const reply = {};
    const verified = guestTokenOf(guestToken);
    let guestId = verified ? verified.guestId : null;
    let guestRow = null;
    if (guestId) {
      guestRow = guard('bind', () => store.getByGuest(/** @type {string} */ (guestId)), null);
      // A merged guest's progress lives in its account now: this browser starts a new guest.
      if (guestRow && guestRow.mergedInto) {
        guestId = null;
        guestRow = null;
      }
    }
    if (!guestId) {
      guestId = newGuestId();
      reply.guestToken = signGuest(secret, guestId, nowSec);
    } else if (verified.legacy) {
      // An undated token from before expiry existed: same guest, a dated replacement so it expires too.
      reply.guestToken = signGuest(secret, guestId, nowSec);
    }
    const gid = guestId;
    const sessionId = conn.sessionProfileId > 0 ? conn.sessionProfileId : 0;
    const today = utcDay(now);
    /** A profile seen on an earlier day is back (the funnel's `returned`). */
    let returning = false;
    /** @type {Identity} */
    const identity = guard('bind', () => {
      // A hello never writes a new row: a guest has none until it earns something (I1).
      const row = sessionId ? store.getProfile(sessionId) : guestRow || store.getByGuest(gid);
      const staleSession = sessionId && conn.sessionEpoch != null && row && row.sessionEpoch !== conn.sessionEpoch;
      if (!row || row.mergedInto || (sessionId && (row.kind !== 'account' || staleSession))) return { kind: 'guest', profileId: 0, guestId: gid };
      const streak = touchStreak(row, today);
      if (streak) store.updateProfile(row.id, streak);
      returning = !!streak && row.lastLoginDay >= 0 && row.lastLoginDay < today;
      return { kind: row.kind, profileId: row.id, guestId: gid };
    }, { kind: 'guest', profileId: 0, guestId: gid });
    conn.identity = identity;
    if (returning) {
      funnel.bump(FUNNEL.RETURNED, today);
      if (fromPortal(conn)) funnel.bump(portalMetric(FUNNEL.RETURNED), today);
    }
    attach(conn);
    refresh(conn);
    return reply;
  }

  return { bindHello };
}
