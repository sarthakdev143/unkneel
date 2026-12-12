// Ping and frame rate, top right corner; the numbers are refreshed four times a second.
// Both counters default on. Ping belongs to online matches; with its setting off it shows
// only while the connection is really slow (over PING_HIGH for PING_SHOW_MS on end) and goes again once it
// has been back under for PING_CLEAR_MS; on, it stays up. Either way a slow ping is the brass of a warning,
// red only past PING_BAD. The scoreboard keeps every player's ping.

import { EV } from '../../../../shared/events.js';
import { h, intCell, flag } from './util.js';

const REFRESH_MS = 250;
/** A round trip over this is slow: the brass of a warning, and (setting off) what shows the ping. */
export const PING_HIGH = 150;
/** Over this it is a problem: red. */
export const PING_BAD = 300;
/** Setting off: the ping must stay over PING_HIGH this long before it shows itself (spikes never do). */
export const PING_SHOW_MS = 5000;
/** ...and back under for this long before it goes again. */
export const PING_CLEAR_MS = 5000;
/** Frame time above this (50 fps) triggers a quality-downgrade suggestion after LOW_FPS_MS. */
export const FRAME_WARN_MS = 20;
export const FRAME_BAD_MS = 33;
export const LOW_FPS_MS = 5000;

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
  const ft = stat(el, 'ft');
  const settings = hud.ctx.settings;
  let showPing = !!settings?.get('showPing');
  let showFps = !!settings?.get('showFps');
  let next = 0;
  /** Since when the ping has been over PING_HIGH (-1: it is not), and under it while shown (-1: it is not). */
  let highSince = -1;
  let lowSince = -1;
  /** Since when frame time has stayed above FRAME_WARN_MS (-1: it has not). */
  let slowFrameSince = -1;
  let suggestedLow = false;
  /** Setting off: the slow connection is being said. */
  let slow = false;

  hud.on(EV.SETTINGS_CHANGED, (p) => {
    if (p.key === 'showPing') showPing = !!p.value;
    else if (p.key === 'showFps') showFps = !!p.value;
    next = 0;
  });

  function track(ms, now) {
    if (ms > PING_HIGH) {
      if (highSince < 0) highSince = now;
      lowSince = -1;
      if (now - highSince >= PING_SHOW_MS) slow = true;
    } else {
      highSince = -1;
      if (slow) {
        if (lowSince < 0) lowSince = now;
        if (now - lowSince >= PING_CLEAR_MS) {
          slow = false;
          lowSince = -1;
        }
      }
    }
  }

  return {
    update(S) {
      if (S.now < next) return;
      next = S.now + REFRESH_MS;
      const net = hud.ctx.net;
      const online = !hud.ctx.session?.offline && typeof net?.getPing === 'function';
      const ms = online ? Math.round(net.getPing() || 0) : 0;
      if (online) track(ms, S.now);
      const on = online && (showPing || slow);
      ping.setHidden(!on);
      if (on) {
        ping.set(ms);
        ping.setWarn(ms > PING_HIGH && ms <= PING_BAD);
        ping.setBad(ms > PING_BAD);
      }
      fps.setHidden(!showFps);
      ft.setHidden(!showFps);
      const stats = hud.ctx.debug?.stats?.();
      const fpsVal = Math.round(stats?.fps || 0);
      const frameMs = stats?.frameMs > 0 ? Math.round(stats.frameMs) : (fpsVal > 0 ? Math.round(1000 / fpsVal) : 0);
      if (showFps) {
        fps.set(fpsVal);
        ft.set(frameMs);
        ft.setWarn(frameMs > FRAME_WARN_MS && frameMs <= FRAME_BAD_MS);
        ft.setBad(frameMs > FRAME_BAD_MS);
      }
      if (!suggestedLow && frameMs > FRAME_WARN_MS && settings?.get?.('quality') !== 'low') {
        if (slowFrameSince < 0) slowFrameSince = S.now;
        else if (S.now - slowFrameSince >= LOW_FPS_MS) {
          suggestedLow = true;
          hud.ctx.events?.emit?.(EV.HUD_STATUS, { title: 'Low FPS detected', sub: 'Try Low quality in Settings' });
        }
      } else {
        slowFrameSince = -1;
      }
    },
    reset() {
      next = 0;
      highSince = -1;
      lowSince = -1;
      slowFrameSince = -1;
      suggestedLow = false;
      slow = false;
    },
  };
}
