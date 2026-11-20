// The game server's scheduling priority (CONTRACT 6.1). The public server runs on the owner's
// laptop next to a browser, builds and test runs. At normal priority the 60 Hz loop and the
// socket handlers wait their turn behind all of them, so every player's ping, snapshots and
// input pay for whatever else the laptop is doing (lag pass, 2026-11-20: with four busy threads
// beside it the loop stalled for up to hundreds of ms). The server uses a few percent of one
// core, so running it above normal costs the rest of the machine nothing measurable.

import { constants, setPriority as osSetPriority } from 'node:os';

/** SERVER_PRIORITY values and the OS priority each one asks for. */
export const SERVER_PRIORITIES = Object.freeze({
  normal: constants.priority.PRIORITY_NORMAL,
  above: constants.priority.PRIORITY_ABOVE_NORMAL,
  high: constants.priority.PRIORITY_HIGH,
});
export const DEFAULT_SERVER_PRIORITY = 'above';

/**
 * Raise (or keep) a process's priority. Never throws: a system that does not allow it (a
 * container without CAP_SYS_NICE, an unprivileged Unix user) keeps running at normal priority.
 * @param {string|undefined} value SERVER_PRIORITY: 'normal' | 'above' | 'high'; empty or unknown = the default
 * @param {{pid?: number, setPriority?: (pid: number, priority: number) => void}} [deps] pid 0 = this process
 * @returns {{level: string, applied: boolean, error: string}}
 */
export function applyPriority(value, { pid = 0, setPriority = osSetPriority } = {}) {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const level = Object.hasOwn(SERVER_PRIORITIES, key) ? key : DEFAULT_SERVER_PRIORITY;
  try {
    setPriority(pid, SERVER_PRIORITIES[level]);
    return { level, applied: true, error: '' };
  } catch (err) {
    return { level, applied: false, error: String((err && err.code) || (err && err.message) || err) };
  }
}
