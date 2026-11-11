// Ping and frame rate, top right corner. Each is shown only when its setting
// is on; the numbers are refreshed four times a second.

import { EV } from '../../../../shared/events.js';
import { h, intCell, flag } from './util.js';

const REFRESH_MS = 250;
/** Round trips above these read as a warning, then as a problem. */
const PING_WARN = 110;
const PING_BAD = 180;

function stat(parent, unit) {
  const el = h('span', 'hud-net__stat is-hidden', parent);
  const set = intCell(h('span', 'hud-net__num', el), 0);
  h('span', 'hud-net__unit', el, unit);
  return { el, set, setHidden: flag(el, 'is-hidden', true), setWarn: flag(el, 'is-warn'), setBad: flag(el, 'is-bad') };
}

export function createNetstat(hud) {
  const el = h('div', 'hud-net', hud.fade);
  const ping = stat(el, 'ms');
  const fps = stat(el, 'fps');
  const settings = hud.ctx.settings;
  let showPing = !!settings?.get('showPing');
  let showFps = !!settings?.get('showFps');
  let next = 0;

  hud.on(EV.SETTINGS_CHANGED, (p) => {
    if (p.key === 'showPing') showPing = !!p.value;
    else if (p.key === 'showFps') showFps = !!p.value;
    next = 0;
  });

  return {
    update(S) {
      if (S.now < next) return;
      next = S.now + REFRESH_MS;
      const net = hud.ctx.net;
      const online = !!net && typeof net.getPing === 'function';
      ping.setHidden(!(showPing && online));
      if (showPing && online) {
        const ms = Math.round(net.getPing() || 0);
        ping.set(ms);
        ping.setWarn(ms >= PING_WARN && ms < PING_BAD);
        ping.setBad(ms >= PING_BAD);
      }
      fps.setHidden(!showFps);
      if (showFps) fps.set(Math.round(hud.ctx.debug?.stats().fps || 0));
    },
    reset() {
      next = 0;
    },
  };
}
