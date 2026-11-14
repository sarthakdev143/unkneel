// The live challenge toast (CONTRACT 9.13): a challenge moved during the
// match (EV.CHALLENGE_TICK). One card under the minimap: the label, the count
// and a thin bar, for TOAST_MS. A tick for the shown challenge updates it in
// place; others wait their turn. Done reads "Challenge complete" with the
// complete chirp. Hidden while the scoreboard is held; writes nothing when
// nothing changes.

import { EV } from '../../../../shared/events.js';
import { h, flag, scaleCell, textCell } from './util.js';

export const TOAST_MS = 2400;

/** @param {any} hud */
export function createProgressToast(hud) {
  const el = h('div', 'hud-ptoast', hud.fade);
  const title = h('div', 'hud-ptoast__title', el);
  const setTitle = textCell(title, 'Challenge');
  const line = h('div', 'hud-ptoast__line', el);
  const setLabel = textCell(h('span', 'hud-ptoast__label', line), '');
  const setCount = textCell(h('span', 'hud-ptoast__count', line), '');
  const bar = h('div', 'hud-ptoast__bar', el);
  const setFill = scaleCell(h('i', 'hud-ptoast__fill', bar));
  const setActive = flag(el, 'is-active');
  const setDone = flag(el, 'is-done');
  const setHeld = flag(el, 'is-held');

  /** @type {Array<{id: string, label: string, progress: number, target: number, done: boolean}>} */
  const queue = [];
  /** @type {{id: string, label: string, progress: number, target: number, done: boolean}|null} */
  let current = null;
  let until = 0;
  let incoming = [];
  let held = false;

  hud.on(EV.CHALLENGE_TICK, (p) => {
    if (p && p.tick) incoming.push({ ...p.tick });
  });
  hud.on(EV.INPUT_ACTION, (p) => {
    if (p.action === 'scoreboard') held = !!p.down;
  });

  function show(tick, now) {
    const wasDone = current && current.id === tick.id && current.done;
    current = tick;
    until = now + TOAST_MS;
    setTitle(tick.done ? 'Challenge complete' : 'Challenge');
    setLabel(tick.label);
    setCount(`${Math.min(tick.progress, tick.target)}/${tick.target}`);
    setFill(tick.target > 0 ? tick.progress / tick.target : 1);
    setDone(tick.done);
    setActive(true);
    if (tick.done && !wasDone) hud.emit(EV.UI_SOUND, { id: 'complete' });
  }

  return {
    update(S) {
      if (incoming.length > 0) {
        for (const tick of incoming) {
          if (current && current.id === tick.id && S.now < until) {
            show(tick, S.now);
            continue;
          }
          const at = queue.findIndex((q) => q.id === tick.id);
          if (at >= 0) queue[at] = tick;
          else queue.push(tick);
        }
        incoming = [];
      }
      if (current && S.now >= until) {
        current = null;
        setActive(false);
      }
      if (!current && queue.length > 0) show(queue.shift(), S.now);
      setHeld(held);
    },
    reset() {
      queue.length = 0;
      incoming = [];
      current = null;
      held = false;
      setActive(false);
      setHeld(false);
    },
  };
}
