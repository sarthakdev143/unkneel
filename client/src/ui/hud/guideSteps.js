// The guided first match's prompts (CONTRACT 9.13 "Guide"), as a pure sequencer: which one prompt,
// if any, shows now. No DOM and no clock of its own: the widget (guide.js) feeds it one frame at a
// time (`F`, read from the predicted state) and the player's actions (`observe`), and paints what
// `update` returns.
//
// The rules, after Apex's and COD Mobile's first-match prompts: one prompt at a time, each when it
// is relevant (`when`) and only after the player has gone `wait` seconds without doing it; an
// action done before its prompt ever showed means that prompt never shows; a prompt shown goes the
// moment its action is done (a short `done` beat), and is never shown again (the done set is the
// caller's to keep). A prompt nobody acts on rests after MAX_SHOW seconds on screen in all, for
// this match. Nothing here blocks input: it only says what to show.

/**
 * One frame of what the prompts depend on.
 * @typedef {Object} GuideFrame
 * @property {number} t          seconds, any monotonic clock
 * @property {boolean} live      the round is live (the pre-round has the controls card)
 * @property {boolean} alive
 * @property {boolean} [downed] RISE: alive on the knees (PlayerState.downed): not fighting, nothing is taught
 * @property {boolean} [card]   the controls card is up (its first seconds of live play): it has the screen
 * @property {number} mag        rounds in the magazine of the gun in the hands (-1: no gun, the knife)
 * @property {number} magSize
 * @property {number} reserve
 * @property {boolean} reloading
 * @property {number} lethal     frags left
 * @property {number} liveFor    seconds this player has been in the live round
 */

/**
 * @typedef {Object} StepDef
 * @property {string} id
 * @property {string[]} needs  the actions (observe ids) that complete it, all of them
 * @property {number} wait     seconds the step must have been relevant, undone, before it shows
 * @property {(F: GuideFrame, g: {passed: (id: string) => boolean}) => boolean} when
 */

// On the knees (RISE, the guided first match's mode) a player cannot move, sprint or throw: no prompt,
// and the HUD's own Rise line has the screen. A prompt shown goes, and comes back after the rise.
// Nor while the controls card is up: MOVE would repeat its "MOVE WASD" (firstrun-1 review); each wait
// starts when the card goes.
const fighting = (F) => F.live && F.alive && !F.downed && !F.card;

/**
 * In the order they are taught; the first relevant one wins. The essentials only, then nothing (firstmin-1:
 * seven prompts in 43 s taught keys, not the goal, and "Throw a frag" downed a newcomer with their own frag).
 * Sprint, crouch, the sidearm, frags and the scoreboard are never prompted: Settings > Controls lists them.
 * No CHANGE LOADOUT either: dead, the death card says it itself ([L] CHANGE LOADOUT, firstrun-1).
 * @type {ReadonlyArray<Readonly<StepDef>>}
 */
export const STEPS = Object.freeze([
  { id: 'move', needs: ['move'], wait: 2, when: fighting },
  { id: 'look', needs: ['look'], wait: 2.5, when: fighting },
  { id: 'fire', needs: ['fire'], wait: 1, when: (F, g) => fighting(F) && g.passed('move') && g.passed('look') },
  { id: 'ads', needs: ['ads'], wait: 1.5, when: (F, g) => fighting(F) && g.passed('fire') },
  // A partly spent magazine: the empty one has its own line under the crosshair (hints.js).
  { id: 'reload', needs: ['reload'], wait: 0.5, when: (F, g) => fighting(F) && g.passed('fire') && F.mag > 0 && F.mag <= F.magSize * 0.6 && F.reserve > 0 && !F.reloading },
].map((s) => Object.freeze(s)));

/** Every action a step can need: what `observe` takes and the done set holds. */
export const ACTIONS = Object.freeze([...new Set(STEPS.flatMap((s) => s.needs))]);
/** Seconds a prompt may be on screen in all, this match, before it rests. */
export const MAX_SHOW = 20;
/** Seconds the done beat lasts (the prompt acknowledges, then goes). */
export const DONE_BEAT = 0.6;
/** Seconds of nothing between one prompt going and the next coming. */
export const GAP = 1.2;
/** Seconds from one prompt's start to the next one's, at least (firstmin-1: one every ~8 s, never a drill). */
export const SPACING = 8;

/**
 * @param {{done?: Iterable<string>, skip?: Iterable<string>}} [opts] done = actions already done (kept
 *   by the caller across matches); skip = steps that do not apply here (a touch screen has no Loadout key)
 */
export function createGuide({ done = [], skip = [] } = {}) {
  const actions = new Set(done);
  const skipped = new Set(skip);
  /** Steps resting for the rest of this match (shown MAX_SHOW seconds without the action). */
  const rested = new Set();
  /** step id -> t its `when` started holding (continuously) */
  const since = new Map();
  /** step id -> seconds on screen so far this match */
  const shownFor = new Map();
  let current = '';
  let state = '';
  let stateAt = 0;
  let lastT = 0;
  let hiddenAt = -Infinity;
  /** When the last prompt began showing (SPACING counts from it). */
  let shownAt = -Infinity;
  let off = false;

  const isDone = (id) => {
    const s = STEPS.find((x) => x.id === id);
    return !!s && s.needs.every((a) => actions.has(a));
  };
  const passed = (id) => off || isDone(id) || rested.has(id) || skipped.has(id);
  const g = { passed };

  return {
    /** The player did `action` (an ACTIONS id). @returns {boolean} true when it is new */
    observe(action) {
      if (actions.has(action)) return false;
      actions.add(action);
      return true;
    },
    /** Every prompt off for good (Pause, Skip tips). */
    skipAll() {
      off = true;
      for (const a of ACTIONS) actions.add(a);
    },
    /** @param {GuideFrame} F @returns {{id: string, state: ''|'show'|'done'}} */
    update(F) {
      const dt = Math.max(0, F.t - lastT);
      lastT = F.t;
      if (off) {
        current = '';
        state = '';
        return { id: '', state: '' };
      }
      for (const s of STEPS) {
        if (passed(s.id) || !s.when(F, g)) since.delete(s.id);
        else if (!since.has(s.id)) since.set(s.id, F.t);
      }
      if (current) {
        const step = /** @type {StepDef} */ (STEPS.find((x) => x.id === current));
        if (state === 'show') {
          shownFor.set(current, (shownFor.get(current) || 0) + dt);
          if (isDone(current)) {
            state = 'done';
            stateAt = F.t;
          } else if (/** @type {number} */ (shownFor.get(current)) >= MAX_SHOW) {
            rested.add(current);
            current = '';
            state = '';
            hiddenAt = F.t;
          } else if (!step.when(F, g)) {
            // No longer relevant (it died, the magazine was topped up): it may come back.
            current = '';
            state = '';
            hiddenAt = F.t;
          }
        } else if (state === 'done' && F.t - stateAt >= DONE_BEAT) {
          current = '';
          state = '';
          hiddenAt = F.t;
        }
      }
      if (!current && F.t - hiddenAt >= GAP && F.t - shownAt >= SPACING) {
        for (const s of STEPS) {
          const from = since.get(s.id);
          if (from !== undefined && F.t - from >= s.wait) {
            current = s.id;
            state = 'show';
            stateAt = F.t;
            shownAt = F.t;
            break;
          }
        }
      }
      return { id: current, state };
    },
    /** A step id is done (its actions all observed). */
    isDone,
    /** Some step is neither done, resting nor skipped: the tips have something left to say. */
    pending() {
      return !off && STEPS.some((s) => !passed(s.id));
    },
    /** The actions done so far (for the caller to keep). */
    done: () => [...actions],
  };
}
