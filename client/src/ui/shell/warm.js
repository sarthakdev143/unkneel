// A panel styled and laid out ahead of its first open (CONTRACT 9.12). The first open of a view
// built on the press pays for its DOM, the first style of its rules, its fonts and a forced layout
// inside that press: on an Intel HD 4000 the first Pause of a session was a 70-85 ms frame, 30 ms of
// it layout. Warmed once where a long task hides (behind the loading screen), the press only shows it.

/**
 * Attach `el` to `host` hidden and inert, read its layout once (the browser computes style and
 * layout and loads its fonts), then take it out again exactly as it was. Nothing is painted.
 * @param {HTMLElement} el
 * @param {HTMLElement} host
 * @returns {boolean} false when there was nothing to do (no element, or it is on screen already)
 */
export function warmLayout(el, host) {
  if (!el || !host || el.isConnected) return false;
  const visibility = el.style.visibility;
  const inert = el.inert;
  el.style.visibility = 'hidden';
  el.inert = true;
  host.append(el);
  try {
    // Forced on purpose: style and layout now, not on the press.
    void el.offsetWidth;
  } finally {
    el.remove();
    el.style.visibility = visibility;
    el.inert = inert;
  }
  return true;
}
