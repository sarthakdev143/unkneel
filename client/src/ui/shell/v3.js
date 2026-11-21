// The v3 "gentle" column's pieces, shared by Post-match, Loadout and Profile (v3.css, CONTRACT
// 9.12): a line of a menu, the "[Esc] Back" foot and a key hint. A line is a real button, so Enter,
// a click and a pad's A (core/input clicks the focused button) all press it, and it takes the focus
// when the pointer moves over it, so the one brass tick marks one line for the mouse and the keys.

import './v3.css';
import { h, focusEl } from './dom.js';

/**
 * A line of a menu.
 * @param {string} label
 * @param {(e: Event) => void} onClick
 * @param {{cls?: string, sound?: string, value?: string|boolean, quiet?: boolean, data?: Record<string, string>, title?: string}} [opts]
 *   value: a small sentence on its right (true: an empty one to fill later)
 * @returns {{el: HTMLButtonElement, label: HTMLElement, value: HTMLElement|null}}
 */
export function line(label, onClick, opts = {}) {
  const text = h('span.sh-vi__label', { text: label });
  const value = opts.value !== undefined && opts.value !== false ? h('span.sh-vi__v', { text: typeof opts.value === 'string' ? opts.value : '' }) : null;
  const cls = `button.sh-vi${opts.quiet ? '.sh-vi--quiet' : ''}${opts.cls ? `.${opts.cls}` : ''}`;
  const data = { ...(opts.data || {}) };
  if (opts.sound) data.sound = opts.sound;
  const el = /** @type {HTMLButtonElement} */ (h(cls, { type: 'button', data, title: opts.title, onclick: onClick }, [text, value]));
  el.addEventListener('pointermove', () => {
    if (!el.disabled && document.activeElement !== el) focusEl(el);
  });
  return { el, label: text, value };
}

/** "[Esc] Back" at the foot of a page: a button, so a click (or a finger: "‹ Back") does it too. */
export function foot(word, onClick) {
  return h('button.sh-v3__foot', { type: 'button', data: { sound: 'back' }, onclick: onClick }, [h('b', { text: '[Esc]' }), h('span', { text: word })]);
}

/** A key hint, "[Enter] Select". */
export function keys(key, word) {
  return h('span.sh-v3__keys', null, [h('b', { text: `[${key}]` }), h('span', { text: word })]);
}

/** A hairline bar with a 2 px fill (transform only). Returns the element and a setter (0..1). */
export function bar(cls = '') {
  const fill = h('i');
  const el = h(`span.sh-v3__bar${cls ? `.${cls}` : ''}`, { 'aria-hidden': 'true' }, [fill]);
  let shown = -1;
  return {
    el,
    /** @param {number} f */
    set(f) {
      const v = Math.min(1, Math.max(0, Number(f) || 0));
      if (Math.abs(v - shown) < 0.0005) return;
      shown = v;
      fill.style.transform = `scaleX(${v.toFixed(4)})`;
    },
  };
}
