// UI sounds for the whole shell by event delegation: every button, option,
// toggle and slider gets hover and click feedback without wiring it by hand.
// A control picks its click sound with `data-sound` (click, confirm, back,
// toggle, tick, error, none: its own handler says what the press did; its hover still ticks, a mouse's
// or a pen's, never a finger's); the
// sound itself is audio's (EV.UI_SOUND). A press plays its sound once, read after the control's own
// handlers ran (they may pick it), when the control was enabled as the press began (the capture phase
// notes it): PLAY disables itself in its own handler and still says it, and a key cap its row repaints
// under the press is still that row's press.

import { EV } from '../../../../shared/events.js';

const HOVERABLE = 'button, [role="option"], .bl-toggle, .bl-slider';
const CLICKABLE = '[data-sound], button, [role="option"]';
const HOVER_GAP_MS = 45;
const IDS = new Set(['hover', 'click', 'back', 'confirm', 'error', 'toggle', 'tick', 'xp', 'levelup', 'unlock', 'complete', 'rankup']);

/**
 * @param {any} ctx
 * @param {HTMLElement[]} roots the shell's own layers
 */
export function createSounds(ctx, roots) {
  let lastHover = null;
  let lastHoverAt = 0;
  /** The control a press began on, enabled then (the capture phase): it sounds once the press bubbles back. */
  let pressed = null;

  function play(id) {
    if (!IDS.has(id)) return;
    ctx.events.emit(EV.UI_SOUND, { id });
  }

  function onOver(e) {
    if (e.pointerType === 'touch') return;
    const el = e.target instanceof Element ? e.target.closest(HOVERABLE) : null;
    if (el === lastHover) return;
    lastHover = el;
    if (!el || el.disabled) return;
    const now = performance.now();
    if (now - lastHoverAt < HOVER_GAP_MS) return;
    lastHoverAt = now;
    play('hover');
  }
  function onLeave() {
    lastHover = null;
  }
  const clickable = (e) => (e.target instanceof Element ? e.target.closest(CLICKABLE) : null);
  function onPress(e) {
    const el = clickable(e);
    pressed = el && !el.disabled ? el : null;
  }
  function onClick() {
    const el = pressed;
    if (!el) return;
    pressed = null;
    play(el.dataset.sound || 'click');
  }
  function onRequest(e) {
    play(e.detail);
  }

  for (const root of roots) {
    root.addEventListener('pointerover', onOver);
    root.addEventListener('pointerleave', onLeave);
    root.addEventListener('click', onPress, true);
    root.addEventListener('click', onClick);
    root.addEventListener('sh:sound', onRequest);
  }

  return {
    play,
    dispose() {
      for (const root of roots) {
        root.removeEventListener('pointerover', onOver);
        root.removeEventListener('pointerleave', onLeave);
        root.removeEventListener('click', onPress, true);
        root.removeEventListener('click', onClick);
        root.removeEventListener('sh:sound', onRequest);
      }
    },
  };
}
