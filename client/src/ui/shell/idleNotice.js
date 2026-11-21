// The idle kick's warning (CONTRACT 4.3 `idleWarning`, 9.12): the server says a player has stood
// still for IDLE_KICK_MS - IDLE_WARN_MS of live play. One line in the overlay layer, over any panel
// (the Pause, the Loadout board: they count as idle by the same rule), counting down to the removal
// in whole seconds; the server lifts it (`ms: 0`) at the player's next input change, and it goes with
// the match. One element whose text changes, never a toast a second. A screen reader hears it once: the
// region is a polite status whose one spoken sentence is set when the warning comes; the ticking count
// is hidden from it (an alert would be read again every second).

import { h, setText, setClass } from './dom.js';

/** Whole seconds left before `endsAt` (rounded up), never under 1: the removal itself ends it. */
export function idleSeconds(endsAt, now) {
  return Math.max(1, Math.ceil((endsAt - now) / 1000));
}

/** @param {number} seconds */
export function idleCopy(seconds) {
  return `You'll be removed for inactivity in ${seconds} s. Move to stay.`;
}

/** The sentence a screen reader hears, once. @param {number} seconds */
export function idleSaid(seconds) {
  return `You'll be removed for inactivity in ${seconds} seconds. Move to stay.`;
}

/** @param {HTMLElement} host the shell's root in #layer-overlay @param {() => number} [now] */
export function createIdleNotice(host, now = () => performance.now()) {
  const text = h('span.sh-idle__text', { 'aria-hidden': 'true' });
  const said = h('span.sh-idle__said');
  const el = h('div.bl-toast.bl-toast--warn.sh-idle', { role: 'status', 'aria-live': 'polite' }, [h('span.sh-toast__kind', { text: 'Warning', 'aria-hidden': 'true' }), text, said]);
  host.append(el);
  let endsAt = 0;

  function paint() {
    setText(text, idleCopy(idleSeconds(endsAt, now())));
  }

  return {
    /** @param {number} ms until the removal; 0 (or less) lifts the warning */
    warn(ms) {
      if (!(Number(ms) > 0)) {
        this.clear();
        return;
      }
      endsAt = now() + Number(ms);
      paint();
      setText(said, idleSaid(idleSeconds(endsAt, now())));
      setClass(el, 'is-on', true);
    },
    clear() {
      endsAt = 0;
      setText(said, '');
      setClass(el, 'is-on', false);
    },
    /** Every frame: the text changes once a second (setText writes only on a change). */
    update() {
      if (endsAt) paint();
    },
    get on() {
      return endsAt !== 0;
    },
    dispose() {
      el.remove();
    },
  };
}
