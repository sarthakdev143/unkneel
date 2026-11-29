// The live challenge toast (CONTRACT 9.13): a challenge moved during the
// match (EV.CHALLENGE_TICK). One card in the progression lane under the
// minimap: the label, the count and a thin bar, for TOAST_MS. A tick for the
// shown challenge updates it in place; others wait their turn. Done reads
// "Challenge complete" with the complete chirp. Never noisy (progression,
// 2026-11-29: `toastWorthy`): a weekly shows only when done, a long daily at
// each fifth of the way, a short one every step. The day's third challenge
// done plays the Daily set beat after its own toast: "Daily set complete",
// +DAILY_SET_XP, one unlock sting, once a match. Waits while the level stamp
// holds the lane (`hud.laneUntil`); hidden while the scoreboard is held;
// writes nothing when nothing changes. Part of the lane chunk (lane.js): the HUD import()s it with the
// first tick of a session, and the ticks that came meanwhile wait in `hud.ticksDue`.

import { EV } from '../../../../shared/events.js';
import { DAILY_SET_XP } from '../../../../shared/progression.js';

export const TOAST_MS = 2400;
/** The Daily set beat stays a little longer. */
export const SET_MS = 3200;
/** A daily longer than this is toasted only at each fifth of the way (and when done). */
export const STEP_EVERY_MAX = 10;
/** Non-done ticks waiting their turn at most: a burst of kills never builds a line of toasts. */
const QUEUE_MAX = 2;
const SET_ID = '__dailySet';

/** "+1,000 XP" */
const SET_XP = `+${DAILY_SET_XP.toLocaleString('en-US')} XP`;

/**
 * Is a tick worth a toast (never noisy)? Done always; a weekly step never; a daily of at most
 * STEP_EVERY_MAX every step; a longer one when it crosses a fifth of its target.
 * @param {{progress: number, target: number, done: boolean, period?: string}} tick
 * @param {number} last the progress last shown for it this match (or the progress before this tick)
 */
export function toastWorthy(tick, last) {
  if (tick.done) return true;
  if (tick.period === 'weekly') return false;
  if (!(tick.target > STEP_EVERY_MAX)) return true;
  const step = Math.ceil(tick.target / 5);
  return Math.floor(tick.progress / step) > Math.floor(Math.max(0, last) / step);
}

/**
 * @param {any} hud its ticks come through hud.ticksDue (index.js keeps them while this chunk loads)
 * @param {{h: Function, flag: Function, scaleCell: Function, textCell: Function}} kit the HUD's DOM helpers (util.js), from index.js
 */
export function createProgressToast(hud, { h, flag, scaleCell, textCell }) {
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
  const setSet = flag(el, 'is-set');
  const setHeld = flag(el, 'is-held');
  /** The level stamp holds the lane: a toast it set aside is gone at once (hudLevel.css), never under it. */
  const setYield = flag(el, 'is-yield');

  /** @typedef {{id: string, label: string, progress: number, target: number, done: boolean, period?: string, set?: boolean, quiet?: boolean}} Tick */
  /** @type {Tick[]} */
  const queue = [];
  /** @type {Tick|null} */
  let current = null;
  let until = 0;
  /** @type {Tick[]} */
  let incoming = [];
  let held = false;
  /** challenge id -> the progress last shown (or seen) this match */
  const seen = new Map();
  /** Daily challenges done this match (ticks), for the set beat; and whether it played. */
  const doneToday = new Set();
  let setPlayed = false;

  hud.on(EV.INPUT_ACTION, (p) => {
    if (p.action === 'scoreboard') held = !!p.down;
  });

  /** Every daily of today's draw done (the profile's, plus this match's ticks): the set. */
  function setComplete() {
    const all = hud.ctx?.game?.getProfile?.()?.challenges;
    if (!Array.isArray(all)) return false;
    const days = all.filter((c) => c.period === 'daily');
    return days.length > 0 && days.every((c) => c.done || doneToday.has(c.id));
  }

  function show(tick, now) {
    const wasDone = current && current.id === tick.id && current.done;
    current = tick;
    until = now + (tick.set ? SET_MS : TOAST_MS);
    if (tick.set) {
      setTitle('Daily set complete');
      setLabel('All three done');
      setCount(SET_XP);
      setFill(1);
    } else {
      setTitle(tick.done ? 'Challenge complete' : 'Challenge');
      setLabel(tick.label);
      setCount(`${Math.min(tick.progress, tick.target)}/${tick.target}`);
      setFill(tick.target > 0 ? tick.progress / tick.target : 1);
    }
    setDone(tick.done);
    setSet(!!tick.set);
    setActive(true);
    // A toast the level stamp set aside comes back quietly: its sound was played.
    if (tick.quiet) return;
    if (tick.set) hud.emit(EV.UI_SOUND, { id: 'unlock' });
    else if (tick.done && !wasDone) hud.emit(EV.UI_SOUND, { id: 'complete' });
  }

  function enqueue(tick) {
    const at = queue.findIndex((q) => q.id === tick.id);
    if (at >= 0) queue[at] = tick;
    else queue.push(tick);
    // Only the newest non-done steps wait; a done one and the set always keep their turn.
    while (queue.filter((q) => !q.done).length > QUEUE_MAX) queue.splice(queue.findIndex((q) => !q.done), 1);
  }

  return {
    update(S) {
      if (hud.ticksDue.length > 0) incoming.push(...hud.ticksDue.splice(0));
      if (incoming.length > 0) {
        for (const tick of incoming) {
          const last = seen.has(tick.id) ? seen.get(tick.id) : tick.progress - 1;
          const worthy = toastWorthy(tick, last);
          if (tick.done && tick.period !== 'weekly') doneToday.add(tick.id);
          if (!worthy) continue;
          seen.set(tick.id, tick.progress);
          if (current && current.id === tick.id && S.now < until) show(tick, S.now);
          else enqueue(tick);
          if (tick.done && tick.period !== 'weekly' && !setPlayed && setComplete()) {
            setPlayed = true;
            queue.push({ id: SET_ID, label: '', progress: 1, target: 1, done: true, set: true });
          }
        }
        incoming = [];
      }
      if (current && S.now >= until) {
        current = null;
        setActive(false);
      }
      // The level stamp holds the lane (levelStamp.js): what shows steps aside, the rest waits.
      const lane = S.now < (hud.laneUntil || 0);
      if (lane && current) {
        queue.unshift({ ...current, quiet: true });
        current = null;
        setActive(false);
      }
      setYield(lane);
      if (!current && !lane && queue.length > 0) show(queue.shift(), S.now);
      setHeld(held);
    },
    reset() {
      queue.length = 0;
      incoming = [];
      current = null;
      held = false;
      seen.clear();
      doneToday.clear();
      setPlayed = false;
      setActive(false);
      setHeld(false);
      setYield(false);
    },
  };
}
