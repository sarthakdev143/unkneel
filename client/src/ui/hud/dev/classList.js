// The DOMTokenList behaviour two test doubles share (Tier 5.4): a Set-backed classList with the
// browser's idempotent add/remove and a toggle that returns the state. `changed` hears every real
// change, so a counting double can keep its write tally without reimplementing the semantics.
/**
 * @param {Set<string>} set the classes
 * @param {(name: string, on: boolean) => void} [changed] called after each real change
 */
export function makeClassList(set, changed = () => {}) {
  // DOMTokenList rejects an empty or whitespace-bearing token with a SyntaxError (and validates a
  // multi-token call before applying any of it): a widget that adds a bad token must fail the test
  // here, not pass it and throw on the page. Both fake DOMs share this, so the drift is fixed once.
  const check = (name) => {
    if (name === '' || /\s/.test(name)) {
      const err = new Error(`The token provided ('${name}') must not be empty or contain whitespace.`);
      err.name = 'SyntaxError';
      throw err;
    }
    return name;
  };
  return {
    add(...names) {
      names.forEach(check);
      for (const name of names) {
        if (set.has(name)) continue;
        set.add(name);
        changed(name, true);
      }
    },
    remove(...names) {
      names.forEach(check);
      for (const name of names) if (set.delete(name)) changed(name, false);
    },
    toggle(name, force) {
      check(name);
      const want = force === undefined ? !set.has(name) : !!force;
      if (want !== set.has(name)) {
        if (want) set.add(name);
        else set.delete(name);
        changed(name, want);
      }
      return want;
    },
    contains: (name) => (check(name), set.has(name)),
  };
}
