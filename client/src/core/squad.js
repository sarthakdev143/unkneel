// This browser's squad code (CONTRACT 6.1): players who share it stay together through Quick Play.
// Like Home's mode (core/homeMode.js) it lives in `core`, free of the shell, because the boot path
// (app.js, reading `?squad=` like `?room=`), Home's chip and the session's Quick Play all need it,
// and none may pull the shell's lazy chunk into the first load. Stored like the mode: one key in
// the browser's own store, with an in-memory keep for a browser that stores nothing.
import { normalizeSquadCode, generateSquadCode } from '../../../shared/protocol.js';

/** Where this browser's squad code is remembered. */
export const SQUAD_KEY = 'unkneel.squad';

/** @type {string|null} the code when no store holds it (private mode, tests): this page's squad. */
let memoryCode = null;

/** @param {{getItem(k: string): string|null}|undefined} [storage] defaults to the browser store */
function store(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/**
 * This browser's squad code, else null (no squad yet: Home's chip mints one).
 * @param {{getItem(k: string): string|null}} [storage]
 * @returns {string|null}
 */
export function readSquadCode(storage) {
  const st = store(storage);
  try {
    const code = normalizeSquadCode(st ? st.getItem(SQUAD_KEY) : memoryCode);
    if (code) return code;
  } catch {
    // A store that refuses: the in-memory keep below still answers.
  }
  return memoryCode;
}

/**
 * Remember `code` as this browser's squad (a `?squad=` link's code, at boot). Garbage keeps the
 * squad there was.
 * @param {any} code @param {{setItem(k: string, v: string): void}} [storage]
 * @returns {string|null} the browser's squad code afterwards
 */
export function writeSquadCode(code, storage) {
  const ok = normalizeSquadCode(code);
  if (!ok) return readSquadCode(storage);
  memoryCode = ok;
  const st = store(storage);
  try {
    st?.setItem(SQUAD_KEY, ok);
  } catch {
    // Kept in memory for this page; the next visit mints or reads another.
  }
  return ok;
}

/**
 * This browser's squad code, minted once and kept (Home's chip).
 * @param {{getItem(k: string): string|null, setItem(k: string, v: string): void}} [storage]
 * @returns {string}
 */
export function ensureSquadCode(storage) {
  return readSquadCode(storage) || writeSquadCode(generateSquadCode(), storage) || generateSquadCode();
}
