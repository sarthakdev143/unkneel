// The weapon inspect flourish (CONTRACT 9.8), view only: it runs only from the idle hold and is
// cancelled by firing, aiming, a switch, a sprint, a reload or any other action, a weapon change,
// death (hide) or the clock running out; core/input reads isInspecting() to keep FIRE off the wire
// meanwhile. Pure: it owns only its start and weapon and rewrites the frame's sample (inspectT),
// so it runs under Node. The start is read on the frame clock, the running time on the view clock
// (held back by a knife hit-stop) — kept as it was inline in createViewmodel.

import { ACT } from './sample.js';
import { INSPECT_TIME } from './actions.js';

export function createInspectFlourish() {
  /** The view clock the flourish started at (-1: none) and the weapon it started on. */
  let start = -1;
  let weapon = '';

  /** End the inspect at once (input's fire/ADS press, a cancel from dev tools): the fade covers the seam. @param {any} S this frame's sample, rewritten in place */
  function cancel(S) {
    start = -1;
    S.inspectT = -1;
  }

  return {
    /** Start the flourish from the idle hold (the sampled state of the last frame). @param {any} S @param {number} clock the frame clock @param {any} subjectNow the killcam subject, if any (never from its hands) */
    start(S, clock, subjectNow) {
      if (!S.valid || start >= 0 || subjectNow) return;
      if (S.act !== ACT.IDLE || S.ads > 0.05 || S.sprinting) return;
      start = clock;
      weapon = S.weaponId;
    },
    cancel,
    /** The inspect clock for this frame, or its end: out of the idle hold, aimed, sprinting, switched or done. @param {any} S @param {number} viewClock the view's animation clock */
    update(S, viewClock) {
      if (start < 0) {
        S.inspectT = -1;
        return;
      }
      const t = viewClock - start;
      if (!S.valid || S.weaponId !== weapon || S.act !== ACT.IDLE || S.ads > 0.08 || S.sprinting || t < 0 || t >= INSPECT_TIME) cancel(S);
      else S.inspectT = t;
    },
    /** The flourish is playing (core/input keeps FIRE off the wire while it is). */
    isInspecting: () => start >= 0,
  };
}
