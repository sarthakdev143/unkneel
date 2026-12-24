// Ensuring a guest's profile row (CONTRACT 6.7): a row-less guest socket
// gets its row made now (with streak day 1, one transaction, in
// matchRecord.js), and every socket of that guest adopts it. The accounts
// service owns the guard (the outage state behind it) and the socket
// adoption behind adoptGuestRow; those arrive here as deps, and this
// module owns only the ensure's shape. Every store call goes through the
// guard dep, exactly as it did in the service.

/**
 * @param {{store: import('./store.js').Store|null, guard: (site: string, fn: () => any, fallback: any) => any, wallNow: () => number, matchRecord: ReturnType<import('./matchRecord.js').createMatchRecord>, adoptGuestRow: (guestId: string, profileId: number) => void}} opts
 */
export function createEnsureProfile({ store, guard, wallNow, matchRecord, adoptGuestRow }) {
  /**
   * The row of a socket's guest, made now when it has none (with streak day 1, one
   * transaction); every socket of that guest adopts it. Accounts return their id.
   * @param {any} conn @returns {number} profile id, 0 when nothing can be saved
   */
  function ensureProfile(conn) {
    const idn = conn && conn.identity;
    if (!idn) return 0;
    if (idn.profileId > 0 || idn.kind !== 'guest' || !idn.guestId) return idn.profileId > 0 ? idn.profileId : 0;
    const row = guard('guest row', () => {
      const found = store.getByGuest(idn.guestId);
      if (found && found.mergedInto) return null;
      return found || matchRecord.createGuestRow(idn.guestId, wallNow());
    }, null);
    if (!row) return 0;
    adoptGuestRow(idn.guestId, row.id);
    return row.id;
  }

  return { ensureProfile };
}
