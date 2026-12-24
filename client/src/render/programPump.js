// The program pump (CONTRACT 9.4): frames step the program queue (update);
// without them for a second (boot awaits precompiles before the loop starts,
// a hidden tab) a timer does, with no link limit: there is no frame to keep
// smooth. Not sooner: a slow frame (Ultra on an Intel HD 4000 draws at
// 90-140 ms) is still a frame to protect. The clock and the timer are injected
// values (as the queue's own clock is), so the loop is driven under Node.

import { LOADING_BUDGET_MS } from './programQueue.js';

/** Without a frame for this long, a timer steps the program queue (pump). */
export const PUMP_AFTER_MS = 1000;

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * @param {{
 *   programs: ReturnType<typeof import('./programQueue.js').createProgramQueue>,
 *   isDisposed: () => boolean,
 *   isContextLost: () => boolean,
 *   now?: () => number,
 *   schedule?: (fn: () => void, ms: number) => unknown,
 * }} deps
 *   programs: the queue to step; isDisposed / isContextLost read the engine's flags.
 */
export function createProgramPump({ programs, isDisposed, isContextLost, now = clock, schedule = (fn, ms) => setTimeout(fn, ms) }) {
  /** When a frame last stepped the queue (stepped from update). */
  let lastStep = -Infinity;
  let pumping = false;

  /** Arm the timer loop (one at a time); it stops when the queue drains or the engine is disposed. */
  function pump() {
    if (pumping) return;
    pumping = true;
    const tick = () => {
      if (isDisposed() || !programs.busy()) {
        pumping = false;
        return;
      }
      if (now() - lastStep > PUMP_AFTER_MS && !isContextLost()) {
        programs.setLimit(Infinity, LOADING_BUDGET_MS);
        programs.step();
      }
      schedule(tick, 16);
    };
    schedule(tick, 16);
  }

  return {
    pump,
    /** A frame stepped the queue just now (update). */
    stepped() {
      lastStep = now();
    },
  };
}
