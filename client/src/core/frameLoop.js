// The frame loop (CONTRACT 7.5 order, 7.6): steps 3 to 12 through ctx, each
// isolated from the others; a hook that keeps failing is reported at most
// once a second and switched off after 240 rendered failures, until a match
// start or the tab becoming visible again re-arms it (CRITIQUE 24.1).

import { EV } from '../../../shared/events.js';

/** Frame steps 3 to 12 (CONTRACT 7.5): [ctx key, method]. Steps 1, 2 and 13 are core's own. */
const FRAME_STEPS = [
  ['game', 'update'],
  ['engine', 'update'],
  ['environment', 'update', 'p'],
  ['characters', 'update', 'p'],
  ['viewmodel', 'update', 'p'],
  ['fx', 'update', 'p'],
  ['audio', 'update'],
  ['hud', 'update'],
  ['shell', 'update'],
  ['engine', 'render'],
];
/** While the page is hidden only the simulation side runs. */
const HIDDEN_STEPS = 1;
const ERROR_REPORT_INTERVAL_MS = 1000;
/** A frame hook that has thrown this many frames in a row is switched off. */
const DISABLE_AFTER_FAILURES = 240;
/** What each frame hook is called in the one notice that says it was switched off. */
const STEP_LABELS = Object.freeze({
  'input.update': 'Controls',
  'game.update': 'Gameplay',
  'engine.update': 'Graphics',
  'engine.render': 'The picture',
  'environment.update': 'The world',
  'characters.update': 'Other players',
  'viewmodel.update': 'The weapon view',
  'fx.update': 'Effects',
  'audio.update': 'Sound',
  'hud.update': 'The HUD',
  'shell.update': 'The menus',
});

/**
 * @param {any} ctx the app context: subsystem instances are read through it at frame time
 * @param {{events: any, debug: any, now: () => number, getState: () => any, fallbackCamera: () => void}} deps
 *   fallbackCamera parks the world camera when there is no game module (7.6); the app passes it guarded
 */
export function createFrameLoop({ ctx, events, debug, now, getState, fallbackCamera }) {
  // 'p': a presentation step, which runs on the world's own clock (the slow-motion beat, 7.5).
  const steps = FRAME_STEPS.map(([key, method, p]) => ({ name: `${key}.${method}`, key, method, presentation: p === 'p', failures: 0, reportedAt: -Infinity, disabled: false, ms: 0 }));
  const inputStep = { name: 'input.update', failures: 0, reportedAt: -Infinity, disabled: false, ms: 0 };
  /** app.profile: timing the frame steps, and over how many frames. */
  let profiling = false;
  let profiledFrames = 0;

  /** Recovery boundary for the frame hooks: re-enable a switched-off hook with a fresh failure budget. */
  function rearmFrameHooks() {
    for (const step of [inputStep, ...steps]) {
      step.disabled = false;
      step.failures = 0;
    }
  }

  function runStep(step, target, frame, hidden) {
    if (step.disabled || !target) return;
    const fn = target[step.method || 'update'];
    if (typeof fn !== 'function') return;
    const t0 = profiling ? now() : 0;
    try {
      if (step === inputStep) fn.call(target, frame);
      else fn.call(target, step.presentation ? frame.dt * (frame.scale || 1) : frame.dt, frame);
      step.failures = 0;
      if (profiling) step.ms += now() - t0;
    } catch (err) {
      // A hidden frame is not a rendered frame (CONTRACT 7.5): report it, but do not
      // spend it toward the switch-off, or a hook that only fails on the hidden timer
      // dies on its first visible frame back (CRITIQUE 4.9 residual).
      if (!hidden) step.failures += 1;
      // At most one report per second per hook; a hook that never recovers is
      // switched off so it cannot starve the rest of the frame.
      if (frame.now - step.reportedAt >= ERROR_REPORT_INTERVAL_MS) {
        step.reportedAt = frame.now;
        debug.reportError(step.name, err);
      }
      if (!hidden && step.failures >= DISABLE_AFTER_FAILURES) {
        step.disabled = true;
        debug.reportError(step.name, new Error(`${step.name} disabled after ${step.failures} consecutive errors`));
        // One plain notice for the player when the switch-off happens, never per frame.
        events.emit(EV.TOAST, { text: `${STEP_LABELS[step.name] || 'Part of the game'} stopped working — the match continues.`, kind: 'warn', ms: 6000 });
      }
    }
  }

  function runFrame(at, hidden) {
    const frame = debug.beginFrame(at, getState());
    if (profiling) profiledFrames++;
    runStep(inputStep, ctx.input, frame, hidden);
    const count = hidden ? HIDDEN_STEPS : steps.length;
    for (let i = 0; i < count; i++) {
      const step = steps[i];
      if (i === 1 && !ctx.game) fallbackCamera();
      runStep(step, ctx[step.key], frame, hidden);
    }
    if (!hidden && getState() === 'live') debug.setReady(true);
    debug.endFrame();
  }

  /** The app.profile debug command: `on` starts timing; a bare call reports the averages and stops. */
  function profile(arg) {
    if (arg === 'on') {
      profiling = true;
      profiledFrames = 0;
      for (const step of [inputStep, ...steps]) step.ms = 0;
      return 'profiling';
    }
    if (!profiling) return null;
    profiling = false;
    const frames = Math.max(1, profiledFrames);
    const ms = {};
    let total = 0;
    for (const step of [inputStep, ...steps]) {
      ms[step.name] = Math.round((step.ms / frames) * 1000) / 1000;
      total += step.ms;
    }
    return { frames: profiledFrames, ms, total: Math.round((total / frames) * 1000) / 1000 };
  }

  return { runFrame, rearmFrameHooks, profile };
}
