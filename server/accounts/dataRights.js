// The player's data rights (CONTRACT 6.7 "Deleting an account" / "Exporting
// your data"): delete an account or a guest and everything saved for it, and
// export everything saved for an identity. The accounts service owns the
// guard (the outage state behind it), the live-socket registry, the writes
// budget (writes.js, forgotten here for a deleted profile), the card refresh,
// the profile send and telling its rooms a card changed; those arrive here
// as deps, and this module owns only the delete/export shapes.

/**
 * Who is on a socket (`conn.identity`). profileId 0 = nothing is saved (degraded).
 * @typedef {{kind: 'guest'|'account', profileId: number, guestId: string}} Identity
 */

/**
 * @param {{store: import('./store.js').Store|null, guard: (site: string, fn: () => any, fallback: any) => any, wallNow: () => number, view: ReturnType<import('./view.js').createProfileView>, forgetWrite: (profileId: number) => void, connections: () => any[], refresh: (conn: any) => void, sendProfile: (conn: any) => void, identityChanged: (conn: any) => void}} opts
 */
export function createAccountDataRights({ store, guard, wallNow, view, forgetWrite, connections, refresh, sendProfile, identityChanged }) {
  /**
   * Delete an account and everything saved for it (CONTRACT 6.7 "Deleting an account"): the
   * profile, its child rows, the guests it merged, its held donations. The replay ledger and the
   * anonymous counters stay. Live sockets of the account play on as row-less guests (a guest
   * token stays valid and simply has no row); the old session cookie names nothing, so every
   * old token is a guest. `null` when there was nothing to delete (or no store).
   * @param {number} profileId @returns {null|object} the deleted counts
   */
  function deleteAccount(profileId) {
    const out = guard('delete account', () => store.durable(() => store.deleteProfile(profileId, wallNow())), null);
    if (!out) return null;
    const { mergedGuestIds, ...counts } = out;
    for (const pid of [profileId, ...mergedGuestIds]) forgetWrite(pid);
    for (const c of connections()) {
      if (c.sessionProfileId === profileId) c.sessionProfileId = 0;
      if (!c.identity || c.identity.kind !== 'account' || c.identity.profileId !== profileId) continue;
      c.identity = { kind: 'guest', profileId: 0, guestId: c.identity.guestId || '' };
      refresh(c);
      sendProfile(c);
      identityChanged(c);
    }
    return counts;
  }

  /**
   * Delete one guest's saved progress, through its signed guest token. A merged guest is
   * refused (`null`): its data already lives in the account, which is deleted by signing in.
   * Its live sockets become row-less guests; the token stays valid and a later match makes a
   * fresh row. @param {string} guestId @returns {null|object} the deleted counts
   */
  function deleteGuest(guestId) {
    const row = guard('delete guest', () => store.getByGuest(guestId), null);
    if (!row || row.mergedInto) return null;
    const out = guard('delete guest', () => store.durable(() => store.deleteProfile(row.id, wallNow())), null);
    if (!out) return null;
    const { mergedGuestIds, ...counts } = out;
    for (const pid of [row.id, ...mergedGuestIds]) forgetWrite(pid);
    for (const c of connections()) {
      if (!c.identity || c.identity.kind !== 'guest' || c.identity.guestId !== guestId) continue;
      c.identity = { ...c.identity, profileId: 0 };
      refresh(c);
      sendProfile(c);
      identityChanged(c);
    }
    return counts;
  }

  /**
   * Everything saved for an identity, for the player to keep (CONTRACT 6.7 "Exporting your
   * data"): the profile view the client already sees, the full per-weapon table, the supply
   * unlocks and this week's XP. The hidden skill rating and the Google subject are never
   * included. null when the identity has no row (nothing is saved for it).
   * @param {Identity|null|undefined} identity @returns {object|null}
   */
  function exportData(identity) {
    if (!identity) return null;
    return guard('export', () => {
      const id = identity.profileId > 0 ? identity.profileId : 0;
      const row = id ? store.getProfile(id) : identity.kind === 'guest' && identity.guestId ? store.getByGuest(identity.guestId) : null;
      if (!row) return null;
      return {
        format: 'unkneel.export',
        version: 1,
        exportedAt: new Date(wallNow()).toISOString(),
        account: row.kind === 'account'
          ? { kind: row.kind, name: row.name, email: row.email, createdAt: row.createdAt, supporter: row.supporter > 0, referralCode: row.referralCode }
          : { kind: row.kind, createdAt: row.createdAt },
        profile: view.buildView(row),
        weaponKills: store.weaponKills(row.id),
        supplyUnlocks: store.supplyUnlocks(row.id),
        week: { key: row.weekKey, xp: row.weekXp },
      };
    }, null);
  }

  return { deleteAccount, deleteGuest, exportData };
}
