// The one-line leave confirm (CONTRACT 9.12, v4): LEAVE MATCH (the pause menu) and LEAVE ROOM (the
// lobby) ask once, in the line itself, never in a browser dialog: the question, then LEAVE and STAY.
// STAY has the focus (the safe answer), and Esc or a pad's B is STAY too (the screen's onEscape asks
// isOpen()). The answer gives the focus back to the line that asked.

import { h, focusEl } from './dom.js';

/** Honest: a player who leaves before the end is paid nothing for the match (server/matchReport). */
export const LEAVE_MATCH_ASK = "Leave the match? You lose this match's XP.";
export const LEAVE_ROOM_ASK = 'Leave the room?';

/**
 * @param {{trigger: HTMLElement, question: string, onLeave: () => void, cls?: string}} opts
 *   trigger: the line that asks (hidden while the question shows)
 */
export function createLeaveConfirm({ trigger, question, onLeave, cls = '' }) {
  const go = h('button.sh-confirm__go', { type: 'button', data: { id: 'leave-yes', sound: 'back' } }, [h('span', { text: 'Leave' })]);
  const stay = h('button.sh-confirm__stay', { type: 'button', data: { id: 'leave-no', sound: 'click' } }, [h('span', { text: 'Stay' })]);
  const ask_ = h('p.sh-confirm__ask', { text: question });
  const el = h(`div.sh-confirm${cls ? `.${cls}` : ''}`, { role: 'group', 'aria-label': question }, [ask_, h('div.sh-confirm__choices', null, [go, stay])]);
  el.hidden = true;
  let open = false;
  function ask() {
    open = true;
    trigger.hidden = true;
    el.hidden = false;
    focusEl(stay);
  }
  function close(focus = true) {
    if (!open) return;
    open = false;
    el.hidden = true;
    trigger.hidden = false;
    if (focus) focusEl(trigger);
  }
  go.addEventListener('click', () => {
    close(false);
    onLeave();
  });
  stay.addEventListener('click', () => close(true));
  for (const b of [go, stay]) {
    // The pointer moves the focus, as on every line of these menus.
    b.addEventListener('pointermove', () => {
      if (document.activeElement !== b) focusEl(b);
    });
  }
  /** Another question for the same line (the pause in Training, then in a match). */
  function setQuestion(q) {
    ask_.textContent = q;
    el.setAttribute('aria-label', q);
  }
  return { el, ask, close, setQuestion, isOpen: () => open, go, stay };
}
