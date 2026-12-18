// The guided first match's prompts (CONTRACT 9.13 "Guide"), as a pure sequencer: which one prompt,
// if any, shows now. No DOM and no clock of its own: the widget (guide.js) feeds it one frame at a
// time (`F`, read from the predicted state) and the player's actions (`observe`), and paints what
// `update` returns.
//
// The rules, after Apex's and COD Mobile's first-match prompts: one prompt at a time, each when it
// is relevant (`when`) and only after the player has gone `wait` seconds without doing it; an
// action done before its prompt ever showed (in any order) means that prompt never shows; a prompt
// shown goes the moment its action is done (a short `done` beat), and is never shown again (the done
// set is the caller's to keep). A prompt nobody acts on rests after MAX_SHOW seconds on screen in
// all (a step may carry its own `hold`), for this match. The essentials teach first; the rest spread
// across the first matches of the guide window (ui/onboarding.js): at most MAX_PER_MATCH prompts
// show in one match, however quickly they are answered. Nothing here blocks input: it only says
// what to show.

/**
 * One frame of what the prompts depend on.
 * @typedef {Object} GuideFrame
 * @property {number} t          seconds, any monotonic clock
 * @property {boolean} live      the round is live (the pre-round has the controls card)
 * @property {boolean} alive
 * @property {boolean} [card]   the controls card is up (its first seconds of live play): it has the screen
 * @property {number} mag        rounds in the magazine of the gun in the hands (-1: no gun, the knife)
 * @property {number} magSize
 * @property {number} reserve
 * @property {boolean} reloading
 * @property {number} liveFor    seconds this player has been in the live round
 * @property {number} [lethal]   frags carried (the frag step is relevant only with one in hand)
 */

/**
 * @typedef {Object} StepDef
 * @property {string} id
 * @property {string[]} needs  the actions (observe ids) that complete it, all of them
 * @property {number} wait     seconds the step must have been relevant, undone, before it shows
 * @property {number} [hold]   seconds on screen before it rests this match (MAX_SHOW when absent)
 * @property {(F: GuideFrame, g: {passed: (id: string) => boolean}) => boolean} when
 */

// Nor while the controls card is up: MOVE would repeat its "MOVE WASD" (firstrun-1 review); each wait
// starts when the card goes.
const fighting = (F) => F.live && F.alive && !F.card;

/**
 * In the order they are taught; the first relevant one wins. The essentials first (firstmin-1: seven
 * prompts in 43 s taught keys, not the goal), then the rest the retention audit found untaught —
 * sprint, crouch/slide, lean, the sidearm, the frag, the scoreboard, revive — spread over the guide
 * window by SPACING and MAX_PER_MATCH, never a drill in one match. Each completes on its action
 * whenever that first happens, shown or not, in any order; a prerequisite here is only what makes
 * the prompt make sense (sprint needs moving, the frag needs firing taught and one in hand, revive
 * is the last line, after the scoreboard). No CHANGE LOADOUT: dead, the death card says it itself
 * ([L] CHANGE LOADOUT, firstrun-1). Jump and melee stay unprompted: Settings > Controls lists them.
 * @type {ReadonlyArray<Readonly<StepDef>>}
 */
export const STEPS = Object.freeze([
  { id: 'move', needs: ['move'], wait: 2, when: fighting },
  { id: 'look', needs: ['look'], wait: 2.5, when: fighting },
  { id: 'fire', needs: ['fire'], wait: 1, when: (F, g) => fighting(F) && g.passed('move') && g.passed('look') },
  { id: 'ads', needs: ['ads'], wait: 1.5, when: (F, g) => fighting(F) && g.passed('fire') },
  // A partly spent magazine: the empty one has its own line under the crosshair (hints.js).
  { id: 'reload', needs: ['reload'], wait: 0.5, when: (F, g) => fighting(F) && g.passed('fire') && F.mag > 0 && F.mag <= F.magSize * 0.6 && F.reserve > 0 && !F.reloading },
  { id: 'sprint', needs: ['sprint'], wait: 2, when: (F, g) => fighting(F) && g.passed('move') },
  { id: 'crouch', needs: ['crouch'], wait: 2, when: (F, g) => fighting(F) && g.passed('move') },
  { id: 'lean', needs: ['lean'], wait: 2, when: (F, g) => fighting(F) && g.passed('move') },
  { id: 'switch', needs: ['switch'], wait: 2, when: (F, g) => fighting(F) && g.passed('fire') },
  { id: 'frag', needs: ['frag'], wait: 3, when: (F, g) => fighting(F) && g.passed('fire') && (F.lethal || 0) > 0 },
  { id: 'scoreboard', needs: ['scoreboard'], wait: 3, when: (F, g) => fighting(F) && g.passed('move') },
  // Informational and last: shown whether or not anyone is down (the revive panel itself teaches in
  // the moment, 9.13 "Revive"); completing it is standing by a downed teammate (guide.js reads that).
  // 40 s on screen without it and it rests, low-pressure (hold).
  { id: 'revive', needs: ['revive'], wait: 3, hold: 40, when: (F, g) => fighting(F) && g.passed('scoreboard') },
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
/** Prompts that may show in one match (the rest wait for the next match of the guide window). */
export const MAX_PER_MATCH = 6;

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
  /** Prompts shown this match (MAX_PER_MATCH caps them; actions done unprompted do not count). */
  let shownCount = 0;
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
      // Dead in a live round: a wait's credit freezes where it was instead of restarting (the
      // widget's action accumulators freeze there too), by moving its start on with the clock; it
      // resumes after respawn. The card is not death: while it is up the wait starts when it goes
      // (firstrun-1).
      const frozen = F.live && !F.alive;
      for (const s of STEPS) {
        const from = since.get(s.id);
        if (passed(s.id)) since.delete(s.id);
        else if (from !== undefined && frozen) since.set(s.id, from + dt);
        else if (from === undefined) {
          if (!frozen && s.when(F, g)) since.set(s.id, F.t);
        } else if (!s.when(F, g)) since.delete(s.id);
      }
      if (current) {
        const step = /** @type {StepDef} */ (STEPS.find((x) => x.id === current));
        if (state === 'show') {
          shownFor.set(current, (shownFor.get(current) || 0) + dt);
          if (isDone(current)) {
            state = 'done';
            stateAt = F.t;
          } else if (/** @type {number} */ (shownFor.get(current)) >= (step.hold ?? MAX_SHOW)) {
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
      // Nothing may show while dead (over the death card: firstrun-1), in the pre-round or
      // under the card, even though a frozen wait still holds credit.
      if (!current && shownCount < MAX_PER_MATCH && fighting(F) && F.t - hiddenAt >= GAP && F.t - shownAt >= SPACING) {
        for (const s of STEPS) {
          const from = since.get(s.id);
          if (from !== undefined && F.t - from >= s.wait) {
            current = s.id;
            state = 'show';
            stateAt = F.t;
            shownAt = F.t;
            shownCount++;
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
