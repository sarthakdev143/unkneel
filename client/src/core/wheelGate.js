// The mouse wheel (CONTRACT 9.1): a trackpad or a free-spinning wheel sends
// bursts, so at most one weapon change goes through per WHEEL_GAP_MS, and the
// input mode is re-read on every tick. Extracted from createInput (input.js)
// unchanged; the press itself stays with the caller (pressCode).

/** A trackpad or a free-spinning wheel sends bursts: one weapon change per this many ms. */
const WHEEL_GAP_MS = 140;

/**
 * @param {object} deps
 * @param {any} deps.canvas the playfield element (only its ticks count)
 * @param {() => boolean} deps.isBlocked input is blocked (ad, pause overlay)
 * @param {() => string} deps.refreshMode re-derives the input mode and returns it
 * @param {(code: string) => string[] | null} deps.actionsOf the actions bound to one code
 * @param {(list: string[]) => void} deps.pressCode presses every action bound to that code
 */
export function createWheelGate({ canvas, isBlocked, refreshMode, actionsOf, pressCode }) {
  let lastWheelAt = -1e9;

  function onWheel(e) {
    if (isBlocked() || refreshMode() !== 'game' || e.target !== canvas) return;
    e.preventDefault?.();
    if (!e.deltaY) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - lastWheelAt < WHEEL_GAP_MS) return;
    lastWheelAt = now;
    const list = actionsOf(e.deltaY < 0 ? 'WheelUp' : 'WheelDown');
    if (list) pressCode(list);
  }

  return { onWheel };
}
