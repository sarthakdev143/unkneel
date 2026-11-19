// The home menu's join row: a room refusal shows on the code and as a toast.
// The join panel uses the same message (joinFieldError) on its own note.

import { EV } from '../../../../shared/events.js';
import { joinFieldError } from './model.js';
import { focusEl } from './dom.js';

/**
 * @param {import('../../../../shared/events.js').EventBus} events
 * @param {{code: HTMLElement, note: HTMLElement, toast: (text: string, kind: string) => void}} ui
 * @returns {() => void}
 */
export function createMenuJoinFeedback(events, { code, note, toast }) {
  return events.on(EV.NET_ERROR, (error) => {
    const message = joinFieldError(error);
    if (!message) return;
    code.classList.add('is-invalid');
    note.classList.add('is-invalid');
    note.textContent = message;
    toast(message, 'error');
    // Back to the field so the next code can be typed over it.
    focusEl(code);
    code.select?.();
  });
}
