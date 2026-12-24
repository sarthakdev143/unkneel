// The pending look (CONTRACT 9.3): mouse, touch, pad and override deltas
// accumulate here between cmds. The mouse-sourced part is tagged separately
// because the mouse sensitivity setting scales that part only, never a touch
// drag or a right stick. Extracted from createInput (input.js) unchanged;
// every caller keeps its own gating (locked, mode, device) and calls in.

export function createLookAccumulator() {
  let lookX = 0;
  let lookY = 0;
  let lookMouseX = 0;
  let lookMouseY = 0;

  function clear() {
    lookX = 0;
    lookY = 0;
    lookMouseX = 0;
    lookMouseY = 0;
  }

  return {
    /** A delta that is not mouse-sourced (touch drag, right stick). */
    add(dx, dy) {
      lookX += dx;
      lookY += dy;
    },
    /** A mouse delta: counts toward the look and toward its mouse part. */
    addMouse(dx, dy) {
      lookX += dx;
      lookY += dy;
      lookMouseX += dx;
      lookMouseY += dy;
    },
    clear,
    /**
     * Fill `out` with the pending look (zeroed when `active` is false) and
     * clear it either way: an unread delta never survives into the next cmd.
     * @param {{dx:number, dy:number}} out
     * @param {boolean} active in game mode and not blocked (the caller's check)
     */
    consume(out, active) {
      out.dx = active ? lookX : 0;
      out.dy = active ? lookY : 0;
      out.mouseDx = active ? lookMouseX : 0;
      out.mouseDy = active ? lookMouseY : 0;
      clear();
      return out;
    },
  };
}
