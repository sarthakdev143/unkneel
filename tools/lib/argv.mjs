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
 * The --name value dialect (world-shots and kin): the --name=value form first, else the
 * token after --name, else fallback (a trailing --name with no value reads the fallback,
 * never undefined — a value flag at the end of argv has no value to give; and a token
 * starting with '--' is the next flag, not this one's value — `--slow --out=x` left SLOW NaN).
 * @param {string[]} argv @param {string} name @param {any} fallback
 * @returns {any}
 */
export function flag(argv, name, fallback) {
  const eq = argv.find((x) => x.startsWith(`--${name}=`));
  if (eq !== undefined) return eq.slice(name.length + 3);
  const at = argv.indexOf(`--${name}`);
  if (at < 0) return fallback;
  const value = argv[at + 1];
  return value === undefined || value.startsWith('--') ? fallback : value;
}

/**
 * The first positional after skipping flags: a space-form value flag (an entry of
 * valueFlags, e.g. '--slow') consumes the next token only when it exists and does
 * not start with '--' (the same guard as flag()), and tokens starting with '--'
 * never qualify. `accept` picks which other tokens count as positionals.
 * @param {string[]} argv @param {string[]} [valueFlags] @param {(token: string) => boolean} [accept]
 * @returns {string | undefined}
 */
export function positionalAfter(argv, valueFlags = [], accept = (t) => !t.startsWith('-')) {
  for (let i = 0; i < argv.length; i++) {
    if (valueFlags.includes(argv[i]) && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) { i++; continue; }
    if (accept(argv[i])) return argv[i];
  }
  return undefined;
}
