// Training's F9 (CONTRACT 9.3 "Gun feel key"): flips the gun feel (shared/gunFeel.js) between Current
// and Heavy, the owner's A/B. Part of the offline authority's chunk (offline.js makes it), so no
// online match has the key and a stray press never changes a fight. It asks for the setting itself
// (UI_SET_SETTING, as Settings > Mouse & Aim does), so the choice is kept and applies from the next
// round; the HUD's status line says which feel is on (ui/hud/status.js). Its own window listener:
// F9 is on no default key list, and a press something else took (a player who bound F9) is theirs.

import { EV } from '../../../shared/events.js';
import { otherGunFeel } from '../../../shared/gunFeel.js';

export const GUN_FEEL_KEY = 'F9';

/** Typing in a field (the chat) is never a press of the key. */
function typing(e) {
  const t = e.target;
  if (!t) return false;
  const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable === true;
}

/**
 * @param {any} ctx  events, settings, input (getMode)
 * @param {{addEventListener: Function, removeEventListener: Function}|null} target where the keys arrive (window), null: none
 */
export function createGunFeelKey(ctx, target) {
  /** @param {KeyboardEvent} e */
  function onKey(e) {
    if (!e || e.code !== GUN_FEEL_KEY || e.repeat || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || typing(e)) return;
    // Playing: in a match, not behind a panel, not typing in chat.
    if (ctx.input?.getMode?.() !== 'game') return;
    e.preventDefault?.();
    ctx.events.emit(EV.UI_SET_SETTING, { key: 'gunFeel', value: otherGunFeel(ctx.settings?.get?.('gunFeel')) });
    ctx.events.emit(EV.UI_SOUND, { id: 'toggle' });
  }
  target?.addEventListener('keydown', onKey);
  return {
    dispose() {
      target?.removeEventListener('keydown', onKey);
    },
  };
}
