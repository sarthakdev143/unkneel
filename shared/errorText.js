// Player-facing copy for the `error` message (CONTRACT 4.5): one map for every ERR code,
// read by the server when it fills a message and by the client when a code arrives without
// one. A room refusal may send its own, more specific sentence; this is the floor, not the
// ceiling, so a player never reads a raw code.

import { ERR } from './constants.js';

/** @type {Readonly<Record<string, string>>} */
export const ERROR_TEXT = Object.freeze({
  [ERR.VERSION]: 'Client and server builds differ. Reload the page.',
  [ERR.BAD_MESSAGE]: 'Malformed or unknown message.',
  [ERR.RATE_LIMIT]: 'Too many messages.',
  [ERR.NAME_INVALID]: 'Callsign must be 2-16 letters, digits or _ - . [ ].',
  [ERR.NOT_IN_ROOM]: 'That needs a room.',
  [ERR.ALREADY_IN_ROOM]: 'Leave the current room first.',
  [ERR.ROOM_NOT_FOUND]: 'No room with that code.',
  [ERR.ROOM_FULL]: 'That room is full.',
  [ERR.NOT_HOST]: 'Only the host can do that.',
  [ERR.BAD_SETTINGS]: 'Invalid room settings.',
  [ERR.MAP_UNAVAILABLE]: 'That map is not available on this server.',
  [ERR.NOT_ALLOWED]: 'Not possible right now.',
  [ERR.SERVER_FULL]: 'The server has reached its room limit (64 rooms).',
  [ERR.SAVE_DOWN]: 'Progress is not being saved right now.',
});

/**
 * The line a player reads for an error: the sender's own message when it has one, else the
 * code's copy, else a plain refusal (never the raw code).
 * @param {string} code one of ERR
 * @param {string} [message]
 * @returns {string}
 */
export function errorText(code, message) {
  return (typeof message === 'string' && message) || ERROR_TEXT[code] || 'The server refused that request.';
}
