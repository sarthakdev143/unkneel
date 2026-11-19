// Toast stack in the overlay layer (CONTRACT 9.12): short notices for TOAST,
// NET_ERROR, host changes and kicks. Newest at the bottom, at most four,
// click to dismiss; a repeat of the newest message only restarts its timer.

import { h } from './dom.js';

const MAX_TOASTS = 4;
const LEAVE_MS = 180;
const KIND_LABEL = { info: 'Notice', warn: 'Warning', error: 'Error' };

/** @param {HTMLElement} host the shell's root in #layer-overlay */
export function createToasts(host) {
  const el = h('div.sh-toasts', { role: 'region', 'aria-label': 'Notifications' });
  host.append(el);
  /** @type {Array<{el: HTMLElement, text: string, kind: string, timer: any}>} */
  const live = [];

  function dismiss(item) {
    const at = live.indexOf(item);
    if (at < 0) return;
    live.splice(at, 1);
    clearTimeout(item.timer);
    item.el.classList.add('is-leaving');
    setTimeout(() => item.el.remove(), LEAVE_MS);
  }

  function push(text, kind = 'info', ms = 4000) {
    if (!text) return;
    const k = kind === 'warn' || kind === 'error' ? kind : 'info';
    const life = Math.min(15000, Math.max(1500, Number(ms) || 4000));
    const newest = live[live.length - 1];
    if (newest && newest.text === text && newest.kind === k) {
      clearTimeout(newest.timer);
      newest.timer = setTimeout(() => dismiss(newest), life);
      return;
    }
    const item = { el: null, text: String(text), kind: k, timer: null };
    item.el = h(`div.bl-toast.sh-toast${k === 'info' ? '' : `.bl-toast--${k}`}.is-entering`, { role: k === 'error' ? 'alert' : 'status', onclick: () => dismiss(item) }, [
      h('span.sh-toast__kind', { text: KIND_LABEL[k] }),
      h('span.sh-toast__text', { text: item.text }),
    ]);
    el.append(item.el);
    void item.el.offsetWidth;
    item.el.classList.remove('is-entering');
    item.timer = setTimeout(() => dismiss(item), life);
    live.push(item);
    while (live.length > MAX_TOASTS) dismiss(live[0]);
  }

  return {
    push,
    /** Dismisses every notice at once (a screen change: a notice belongs to the screen it came from). */
    clear() {
      for (const item of [...live]) dismiss(item);
    },
    dispose() {
      for (const item of live) clearTimeout(item.timer);
      live.length = 0;
      el.remove();
    },
  };
}
