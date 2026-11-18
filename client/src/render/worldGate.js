// Whether a frame draws the world (CONTRACT 9.4 setWorldVisible). Behind an opaque shell screen
// (shared/screens.js) the engine skips the shadow map, the world, the first-person layer, the
// scope lens and the post chain: the canvas keeps its last picture under the screen and the GPU
// is free for the shell. Hiding still draws a couple of frames, and so does a world load or a
// preset change while hidden, so their textures and buffers upload behind the screen (the menu's
// backdrop world, a preset step behind a screen). A match load is not covered: WORLD_LOADED and
// MATCH_READY run in the same task, the state leaves loading before the next frame, and the
// match's first frames pay for the uploads as they did before. Pure logic.

export const WORLD_WARM_FRAMES = 2;

export function createWorldGate() {
  let visible = true;
  let warmLeft = 0;
  return {
    get visible() {
      return visible;
    },
    /** @param {boolean} next anything but `false` shows the world */
    setVisible(next) {
      const v = next !== false;
      if (v === visible) return;
      visible = v;
      warmLeft = v ? 0 : WORLD_WARM_FRAMES;
    },
    /** A new world or preset while hidden: draw a few frames so its resources upload now. */
    warm() {
      if (!visible) warmLeft = WORLD_WARM_FRAMES;
    },
    /** @returns {boolean} whether this frame draws the world (call once per rendered frame) */
    frame() {
      if (visible) return true;
      if (warmLeft > 0) {
        warmLeft -= 1;
        return true;
      }
      return false;
    },
  };
}
