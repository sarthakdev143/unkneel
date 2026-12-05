// The Web Audio context, opened as the page starts (main.js, before the app) and handed to the audio subsystem's
// init (coldstart, 2026-11-30). `new AudioContext()` waits on the browser and its audio service, synchronously: about
// 60 ms on an idle HD 4000 laptop, but 1.3 s at the audio subsystem's init, when the boot's workers, the GPU process
// and the world build hold every core. Opened before any of that it costs what it costs idle. It is suspended at
// once, as the audio subsystem would (nothing runs before a user gesture, CONTRACT 9.11).

/** @type {AudioContext | null | false} null: not opened yet; false: none (no Web Audio, or it threw, or taken) */
let opened = null;

/**
 * Open the context now, once (a no-op after the first call).
 * @param {any} [win] the window (tests)
 */
export function openAudioContext(win = /** @type {any} */ (globalThis).window) {
  if (opened !== null) return;
  opened = false;
  const AC = win ? win.AudioContext || win.webkitAudioContext : null;
  if (typeof AC !== 'function') return;
  try {
    const ac = new AC({ latencyHint: 'interactive' });
    if (ac.state === 'running') ac.suspend().catch(() => {});
    opened = ac;
  } catch {
    opened = false;
  }
}

/**
 * The context opened early, once (the audio subsystem's init): null when there is none, so it makes its own.
 * @returns {AudioContext | null}
 */
export function takeAudioContext() {
  const ac = opened || null;
  opened = false;
  return ac;
}

/** Tests: forget what was opened or taken. */
export function resetAudioContext() {
  opened = null;
}
