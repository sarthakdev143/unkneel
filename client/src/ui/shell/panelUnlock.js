// Unlock peek & fire (CONTRACT 9.12): opened from the pause menu (or the
// menus); the status and every way to unlock it, from accessRoutes.js.

import { EV } from '../../../../shared/events.js';
import { dialog } from './frame.js';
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

  function paint() {
    const game = ctx.game;
    routes.update(game?.getProfile?.() || null, game?.getAccountConfig?.() || null, game?.getAdState?.() || null, Date.now());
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
