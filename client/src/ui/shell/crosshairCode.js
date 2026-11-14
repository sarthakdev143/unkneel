// The Crosshair tab's share code: applying a pasted code and copying one out. No DOM here.

import { CROSSHAIR_KEYS, decodeCrosshair } from '../../../../shared/crosshair.js';

/**
 * Sets every crosshair setting from a "BL1-" code, in field order. A code that does not decode
 * sets nothing.
 * @param {unknown} code
 * @param {(key: string, value: any) => void} set
 * @returns {boolean} whether the code was valid and applied
 */
export function applyCrosshairCode(code, set) {
  const values = decodeCrosshair(code);
  if (!values) return false;
  for (const key of CROSSHAIR_KEYS) set(key, values[key]);
  return true;
}

/**
 * @param {string} code
 * @param {{writeText(text: string): Promise<void>}|undefined} clipboard
 * @returns {Promise<boolean>} false when there is no clipboard or it refused
 */
export async function copyCrosshairCode(code, clipboard) {
  if (!clipboard || typeof clipboard.writeText !== 'function') return false;
  try {
    await clipboard.writeText(code);
    return true;
  } catch {
    return false;
  }
}
