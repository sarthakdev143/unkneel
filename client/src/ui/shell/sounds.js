// UI sounds for the whole shell by event delegation: every button, option,
// toggle and slider gets hover and click feedback without wiring it by hand.
// A control picks its click sound with `data-sound` (click, confirm, back,
// toggle, tick, error, none); the sound itself is audio's (EV.UI_SOUND).

import { EV } from '../../../../shared/events.js';

const HOVERABLE = 'button, [role="option"], .bl-toggle, .bl-slider';
const CLICKABLE = '[data-sound], button, [role="option"]';
const HOVER_GAP_MS = 45;
const IDS = new Set(['hover', 'click', 'back', 'confirm', 'error', 'toggle', 'tick', 'xp', 'levelup', 'unlock', 'complete']);

/**
 * @param {any} ctx
 * @param {HTMLElement[]} roots the shell's own layers
 */
export function createSounds(ctx, roots) {
  let lastHover = null;
  let lastHoverAt = 0;

  function play(id) {
    if (!IDS.has(id)) return;
    ctx.events.emit(EV.UI_SOUND, { id });
  }

  function onOver(e) {
    const el = e.target instanceof Element ? e.target.closest(HOVERABLE) : null;
    if (el === lastHover) return;
    lastHover = el;
    if (!el || el.disabled || el.dataset.sound === 'none') return;
    const now = performance.now();
    if (now - lastHoverAt < HOVER_GAP_MS) return;
    lastHoverAt = now;
    play('hover');
  }
  function onLeave() {
    lastHover = null;
  }
  function onClick(e) {
    const el = e.target instanceof Element ? e.target.closest(CLICKABLE) : null;
    if (!el || el.disabled) return;
    play(el.dataset.sound || 'click');
  }
  function onRequest(e) {
    play(e.detail);
  }

  for (const root of roots) {
    root.addEventListener('pointerover', onOver);
    root.addEventListener('pointerleave', onLeave);
    root.addEventListener('click', onClick);
    root.addEventListener('sh:sound', onRequest);
  }

  return {
    play,
    dispose() {
      for (const root of roots) {
        root.removeEventListener('pointerover', onOver);
        root.removeEventListener('pointerleave', onLeave);
        root.removeEventListener('click', onClick);
        root.removeEventListener('sh:sound', onRequest);
      }
    },
  };
}
