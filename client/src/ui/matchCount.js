// How many matches this browser has loaded (CONTRACT 9.12, 9.13): the loading screen counts a match
// as it shows (online matches only, never Training), and the first ones teach: one short tip on the
// loading screen in the first TIP_MATCHES, the controls card in the pre-round of the first
// CONTROLS_MATCHES. A local count, so it works for a guest with no profile; storage that is blocked
// reads 0 (the teaching shows, which beats never showing it).

export const MATCH_COUNT_KEY = 'unkneel.matchesLoaded';
export const TIP_MATCHES = 10;
/** A Rise match among the first this many says Rise's rule as its tip (screenLoading.js). */
export const RISE_TIP_MATCHES = 3;
export const CONTROLS_MATCHES = 3;

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/** The matches loaded so far (the one loading now included, once it is counted). */
export function matchCount() {
  try {
    return Math.max(0, Math.floor(Number(storage()?.getItem(MATCH_COUNT_KEY)) || 0));
  } catch {
    return 0;
  }
}

/** Counts one more match; returns the new count (its number: 1 for the first). */
export function countMatch() {
  const n = matchCount() + 1;
  try {
    storage()?.setItem(MATCH_COUNT_KEY, String(n));
  } catch {
    // Blocked: the count stays; the teaching keeps showing.
  }
  return n;
}
