// The tools' one argv dialect (Tier 5.6): --key[=value] flags over
// process.argv.slice(2) (or an explicit args array). A bare --key is true;
// positionals are ignored (tools that need them read process.argv themselves).

/**
 * @param {string[]} [argv]
 * @returns {Record<string, string | true>}
 */
export function parseFlags(argv = process.argv.slice(2)) {
  return Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => {
    const i = a.indexOf('=');
    return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
  }));
}

/**
 * The --name=value dialect (the *-check tools): the value after the first '=', or def
 * when no --name= entry exists (a bare --name does not count; --name= is '').
 * @param {string[]} argv @param {string} name @param {any} def
 * @returns {any}
 */
export function flagEq(argv, name, def) {
  const a = argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : def;
}

/**
 * The --name value dialect (world-shots and kin): the token after --name, or fallback
 * when --name is absent (a trailing --name with no value reads undefined, as before).
 * @param {string[]} argv @param {string} name @param {any} fallback
 * @returns {any}
 */
export function flag(argv, name, fallback) {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? argv[at + 1] : fallback;
}
