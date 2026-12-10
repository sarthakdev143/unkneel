// The contextual ping's line (CONTRACT 4.5 `contextPing`, 9.13 "Ping"): one quiet line under the
// compass naming the newest ping this client was relayed ("ANA pinged an enemy") for PING_LINE_S
// seconds, with the recorded UI click as its only sound. It polls game.getContextPings() like the
// minimap and the world marker, and clicks once per new ping.

import './hudPing.css';
import { EV } from '../../../../shared/events.js';
import { PING_LINE_S } from '../../../../shared/constants.js';
import { pingLine } from '../../../../shared/ping.js';
import { h, flag, textCell } from './util.js';

const LINE_MS = PING_LINE_S * 1000;

export function createPing(hud) {
  const el = h('div', 'hud-ping', hud.top);
  el.setAttribute('aria-live', 'polite');
  const mark = h('i', 'hud-ping__mark', el);
  mark.setAttribute('aria-hidden', 'true');
  const text = h('span', 'hud-ping__text', el);
  const setText = textCell(text);
  const setOn = flag(el, 'is-on');
  const setEnemy = flag(el, 'is-enemy');

  /** The newest ping object the line has shown (identity: the session's list objects are stable). */
  let shown = null;
  let on = false;

  return {
    update(S) {
      const pings = S.game?.getContextPings?.() || [];
      let latest = null;
      for (let i = pings.length - 1; i >= 0; i--) {
        const age = S.now - pings[i].at;
        if (age >= 0 && age < LINE_MS) {
          latest = pings[i];
          break;
        }
      }
      if (latest !== shown) {
        shown = latest;
        if (latest) {
          setText(pingLine(latest.kind, latest.name));
          setEnemy(latest.kind === 'enemy');
          hud.emit?.(EV.UI_SOUND, { id: 'click' });
        }
      }
      const show = !!latest;
      if (show !== on) {
        on = show;
        setOn(show);
        if (!show) setEnemy(false);
      }
    },
    reset() {
      shown = null;
      on = false;
      setOn(false);
      setEnemy(false);
    },
    hidden() {
      on = false;
      setOn(false);
    },
  };
}
