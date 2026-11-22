// F8 in a match flips the aim feel (shared/aimFeel.js) between Classic and Steady: the owner's quick
// A/B, a dev aid (CONTRACT 11.2) on no key list. It asks for the setting itself (UI_SET_SETTING:
// Settings > Mouse & Aim > Aim feel), so the choice is kept and applies at once; the status line
// says which feel is on (status.js). Its own window listener: core/input never sees F8 as an action.

import { EV } from '../../../../shared/events.js';
import { otherAimFeel } from '../../../../shared/aimFeel.js';

export const AIM_FEEL_KEY = 'F8';

export function createAimFeelKey(hud) {
  const win = globalThis.window;
  const listening = !!win && typeof win.addEventListener === 'function';
  /** @param {KeyboardEvent} e */
  const onKey = (e) => {
    if (e.code !== AIM_FEEL_KEY || e.repeat || e.defaultPrevented) return;
    const ctx = hud.ctx;
    // In a match and playing: not behind a panel, not typing in chat.
    if (!hud.isShown() || (ctx.input && ctx.input.getMode() !== 'game')) return;
    e.preventDefault?.();
    hud.emit(EV.UI_SET_SETTING, { key: 'aimFeel', value: otherAimFeel(ctx.settings?.get?.('aimFeel')) });
  };
  if (listening) win.addEventListener('keydown', onKey);
  return {
    update() {},
    dispose() {
      if (listening) win.removeEventListener('keydown', onKey);
    },
  };
}
