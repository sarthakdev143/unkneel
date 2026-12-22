// The DOMTokenList behaviour two test doubles share (Tier 5.4): a Set-backed classList with the
// browser's idempotent add/remove and a toggle that returns the state. `changed` hears every real
// change, so a counting double can keep its write tally without reimplementing the semantics.
/**
 * @param {Set<string>} set the classes
 * @param {(name: string, on: boolean) => void} [changed] called after each real change
 */
export function makeClassList(set, changed = () => {}) {
  return {
    add(...names) {
      for (const name of names) {
        if (set.has(name)) continue;
        set.add(name);
        changed(name, true);
      }
    },
    remove(...names) {
      for (const name of names) if (set.delete(name)) changed(name, false);
    },
    toggle(name, force) {
      const want = force === undefined ? !set.has(name) : !!force;
      if (want !== set.has(name)) {
        if (want) set.add(name);
        else set.delete(name);
        changed(name, want);
      }
      return want;
    },
    contains: (name) => set.has(name),
  };
}
