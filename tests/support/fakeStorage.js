// A localStorage stand-in over a Map (Tier 5.4 consolidation: was five local copies with
// three divergent views — an unread .m, a plain-object .data written twice mid-test, and
// the load-bearing .map netplay-net asserts on). One canonical Map view (.map), Web Storage
// semantics: getItem null on miss, setItem String-coerces, removeItem deletes. The throws
// option reproduces the blocked-storage variant (SecurityError on read, QuotaExceededError
// on write) the net identity code must survive. The retired .data view also fixed a latent
// divergence: `k in data` answered true for inherited keys ('toString'); a Map does not.
export function createFakeStorage(initial = {}, { throws = false, countWrites = false } = {}) {
  const map = new Map(Object.entries(initial));
  let writes = 0;
  const storage = {
    map,
    getItem(k) {
      if (throws) throw new Error('SecurityError');
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (throws) throw new Error('QuotaExceededError');
      if (countWrites) writes++;
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
  // Opt-in write counter (core-settings' cross-tab echo guard): increments only on writes
  // that actually land, so a same-value rewrite is visible where value-compare is blind.
  if (countWrites) storage.writes = () => writes;
  return storage;
}
