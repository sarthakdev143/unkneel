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

/**
 * One selection for the whole list (B2): the pointer and the keyboard move the same marker, the
 * chevron and the caption, so two items are never lit at once. Moving the pointer onto an item
 * also moves the focus there, so Enter activates what the pointer is on.
 * @param {HTMLElement[]} items @param {(el: HTMLElement) => void} onSelect called whenever an item is selected
 */
export function createSelection(items, onSelect) {
  /** @type {HTMLElement|null} */
  let current = null;
  function select(el) {
    if (current !== el) {
      current?.classList.remove('is-sel');
      current = el;
      el.classList.add('is-sel');
    }
    onSelect(el);
  }
  for (const el of items) {
    el.addEventListener('pointerenter', () => {
      if (el.disabled) return;
      select(el);
      // Someone typing in a field keeps the focus: only the marker and the caption follow the pointer.
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
      try {
        el.focus({ preventScroll: true });
      } catch {
        // A detached item cannot take focus; the selection is still right.
      }
    });
    el.addEventListener('focus', () => select(el));
  }
  return { select, current: () => current };
}
