// The coalesced profile push (CONTRACT 6.7 equip/saveLoadout path): changes
// made to a profile in one loop turn go out once, at the next setImmediate —
// every socket's card first, then its profile, then one room re-send per
// room for lobby-card changes. The accounts service owns the socket lookup
// (connectionsOf), the card refresh and profile send, and telling its rooms
// a card changed; those arrive here as deps, and this module owns only the
// pending batch and the flush that drains it.

/**
 * @param {{connectionsOf: (profileId: number) => any[], refresh: (conn: any) => void, sendProfile: (conn: any) => void, identityChanged: (conn: any) => void, logOnce: (site: string, message: string) => void}} opts
 */
export function createProfilePush({ connectionsOf, refresh, sendProfile, identityChanged, logOnce }) {
  /** @type {Map<number, boolean>} profiles to push at the next flush -> whether their rooms are re-sent too */
  const pending = new Map();
  let pushScheduled = false;

  /**
   * Tell a profile's sockets (and, for a lobby-card change, their rooms) at the next
   * setImmediate: changes in one loop turn are sent once, one roomState per room (I2).
   */
  function schedule(profileId, rooms) {
    pending.set(profileId, (pending.get(profileId) || false) || rooms);
    if (pushScheduled) return;
    pushScheduled = true;
    setImmediate(flushPushes);
  }

  function flushPushes() {
    pushScheduled = false;
    const batch = [...pending];
    pending.clear();
    const roomsSent = new Set();
    // Every socket's card first, then the sends: a room re-sent for one tab shows the other tabs' new card too.
    // It runs from setImmediate: a socket or a room that throws skips only itself, and is logged.
    const each = (c, fn) => {
      try {
        fn(c);
      } catch (err) {
        logOnce('push', `accounts: profile push failed for connection #${c && c.id} (${(err && err.message) || err})`);
      }
    };
    const sockets = batch.map(([profileId, rooms]) => [connectionsOf(profileId), rooms]);
    for (const [list] of sockets) for (const c of list) each(c, refresh);
    for (const [list, rooms] of sockets) {
      for (const c of list) {
        each(c, sendProfile);
        if (rooms && c.roomCode && !roomsSent.has(c.roomCode)) {
          roomsSent.add(c.roomCode);
          each(c, identityChanged);
        }
      }
    }
  }

  return { schedule };
}
