// The home menu's pointer. keys.js only walks a data-nav group on keydown; it
// never sees a click. A press still has to activate on the first click when
// the caption under the list changes height between pointerdown and pointerup.

/** @param {HTMLElement} el @param {(e: Event) => void} onClick */
export function armClick(el, onClick) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || el.disabled) return;
    if (typeof el.setPointerCapture === 'function' && e.pointerId != null) {
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // The pointer can already be gone. The click listener still runs.
      }
    }
  });
  el.addEventListener('click', (e) => {
    if (el.disabled) return;
    onClick(e);
  });
}
