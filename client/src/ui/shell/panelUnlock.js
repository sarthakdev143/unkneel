// Unlock peek & fire (CONTRACT 9.12): opened from the pause menu (or the
// menus); the status and every way to unlock it, from accessRoutes.js.

import { EV } from '../../../../shared/events.js';
import { dialog } from './frame.js';
import { setText } from './dom.js';
import { accessLine } from './model.js';
import { createAccessRoutes } from './accessRoutes.js';

export function createUnlockPanel(ctx, shell) {
  const routes = createAccessRoutes(ctx, shell);
  const view = dialog({
    name: 'unlock',
    kicker: 'Peek & fire',
    title: 'Peek & fire is locked',
    sub: 'Lean around corners and fire from cover. Any one of these unlocks it.',
    width: 600,
    body: [routes.el],
    onClose: () => shell.closePanel(true),
  });
  // M12: the title says the status (the routes' own status row would say "locked" a second time).
  routes.el.classList.add('sh-routes--nostatus');

  function paint() {
    const game = ctx.game;
    const profile = game?.getProfile?.() || null;
    const now = Date.now();
    routes.update(profile, game?.getAccountConfig?.() || null, game?.getAdState?.() || null, now);
    const line = profile ? accessLine(profile.access, now, '') : null;
    setText(view.title, !line || line.tone === 'locked' ? 'Peek & fire is locked' : line.text);
  }
  const offs = [ctx.events.on(EV.PROFILE, () => view.el.isConnected && paint()), ctx.events.on(EV.AD_STATE, () => view.el.isConnected && paint())];

  return {
    el: view.el,
    show: paint,
    hide() {},
    update: paint,
    dispose() {
      for (const off of offs) off();
      routes.dispose();
    },
  };
}
