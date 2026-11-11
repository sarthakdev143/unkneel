// Lifecycle logging: one concise line per event that matters to whoever runs
// the server (boot, rooms, matches, joins, kicks, abuse, shutdown). Nothing on
// the tick path ever logs.

/**
 * @typedef {Object} Logger
 * @property {(message: string) => void} info
 * @property {(message: string) => void} warn
 * @property {(message: string, err?: any) => void} error
 */

/** Discards everything: the default for in-process use (tests, tools). */
export const SILENT_LOG = Object.freeze({ info() {}, warn() {}, error() {} });

function stamp() {
  return new Date().toISOString().slice(11, 19);
}

function describe(err) {
  if (!err) return '';
  return `: ${(err && (err.stack || err.message)) || String(err)}`;
}

/**
 * @param {{quiet?: boolean, tag?: string}} [opts] quiet keeps errors only
 * @returns {Logger}
 */
export function createLogger({ quiet = false, tag = '[server]' } = {}) {
  return {
    info(message) {
      if (!quiet) console.log(`${tag} ${stamp()} ${message}`);
    },
    warn(message) {
      if (!quiet) console.warn(`${tag} ${stamp()} ${message}`);
    },
    error(message, err) {
      console.error(`${tag} ${stamp()} ${message}${describe(err)}`);
    },
  };
}
