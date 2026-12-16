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
