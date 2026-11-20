// The game server's scheduling priority (CONTRACT 6.1). The public server runs on the owner's
// Windows laptop next to a browser, builds and test runs. At normal priority the 60 Hz loop and the
// socket handlers wait their turn behind all of them, so every player's ping, snapshots and input
// pay for whatever else the laptop is doing (lag pass, 2026-11-20: with four busy threads beside it
// the loop stalled for up to 150 ms, and other agents' jobs alone stalled it for up to a second).
// The server uses a few percent of one core, so running it above normal costs the rest of the
// machine nothing measurable. Elsewhere (a container, a Linux host running as a plain user) raising
// it needs privileges the process does not have, so there the default leaves it alone.

import { constants, setPriority as osSetPriority } from 'node:os';

/** SERVER_PRIORITY values and the OS priority each one asks for. */
export const SERVER_PRIORITIES = Object.freeze({
  normal: constants.priority.PRIORITY_NORMAL,
  above: constants.priority.PRIORITY_ABOVE_NORMAL,
  high: constants.priority.PRIORITY_HIGH,
});

/** The level an empty or unknown SERVER_PRIORITY means: above normal on Windows, normal elsewhere. */
export function defaultPriority(platform = process.platform) {
  return platform === 'win32' ? 'above' : 'normal';
}

/**
 * Raise (or keep) a process's priority. Never throws: a system that does not allow it keeps the
 * process at its priority, and the result says why (the system's own code, e.g. EACCES).
 * @param {string|undefined} value SERVER_PRIORITY: 'normal' | 'above' | 'high'; empty or unknown = defaultPriority()
 * @param {{pid?: number, setPriority?: (pid: number, priority: number) => void, platform?: string}} [deps] pid 0 = this process
 * @returns {{level: string, applied: boolean, error: string}}
 */
export function applyPriority(value, { pid = 0, setPriority = osSetPriority, platform = process.platform } = {}) {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const level = Object.hasOwn(SERVER_PRIORITIES, key) ? key : defaultPriority(platform);
  try {
    setPriority(pid, SERVER_PRIORITIES[level]);
    return { level, applied: true, error: '' };
  } catch (err) {
    // os.setPriority throws a SystemError (code ERR_SYSTEM_ERROR); the system's code is in info.code.
    return { level, applied: false, error: String(err?.info?.code || err?.code || err?.message || err) };
  }
}
