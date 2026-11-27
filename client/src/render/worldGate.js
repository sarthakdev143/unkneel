// Whether a frame draws the world (CONTRACT 9.4 setWorldVisible). Behind an opaque shell screen
// (shared/screens.js) the engine skips the shadow map, the world, the first-person layer, the
// scope lens and the post chain: the canvas keeps its last picture under the screen and the GPU
// is free for the shell. Hiding still draws a couple of frames, and so does a world load or a
// preset change while hidden, so their textures and buffers upload behind the screen (the menu's
// backdrop world, a preset chosen from the menu). A match load is not covered: WORLD_LOADED and
// MATCH_READY run in the same task, the state leaves loading before the next frame, and the
// match's first frames pay for the uploads as they did before. Pure logic.
//
// No warm frames on hiding while a first world is still being built (load-2: CrazyGames' early world):
// there is nothing to upload, and drawing only the sky, the motes and the post chain behind the screen
// links their programs in the frame (660 ms on the HD 4000 at the CrazyGames menu, holding up the
// connection); the match's warm-up compiles them anyway. With no world and none building (the site's
// Home before its backdrop starts) they draw as before, so those links happen there and not when the
// backdrop comes in under an interactive Home. Nor for a world built during a match load: prepareScenes
// (7.1) compiles and draws it behind the loading screen, and a warm frame first would link its programs
// in the frame.
//
// Nor while the world's programs are still being prepared (hold, engine.prepareWorld: home-smooth): Home's
// backdrop's first warm frame compiled its shadow pass and first-used its programs in the frame, 300-400 ms.
// A match's warmFrames is never held, and a shown world draws whatever is held.

export const WORLD_WARM_FRAMES = 2;

export function createWorldGate() {
  let visible = true;
  let warmLeft = 0;
  /** A world has loaded since the gate was made: hiding then warms. */
  let hasWorld = false;
  /** warmFrames calls waiting for their frames: {left, resolve}. */
  const waiters = [];
  /** The world's programs are still being prepared (engine.prepareWorld): its warm frames wait for them. */
  let held = false;
  return {
    get visible() {
      return visible;
    },
    /**
     * @param {boolean} next anything but `false` shows the world
     * @param {boolean} [building] a world is being built (no warm frames on hiding before the first is in)
     */
    setVisible(next, building = false) {
      const v = next !== false;
      if (v === visible) return;
      visible = v;
      warmLeft = v || (building && !hasWorld) ? 0 : WORLD_WARM_FRAMES;
    },
    /** A new world or preset while hidden: draw a few frames so its resources upload now. */
    warm() {
      if (!visible) warmLeft = WORLD_WARM_FRAMES;
    },
    /** A world was built (WORLD_LOADED); `matchLoading`: during a match load, whose warm-up draws it instead. */
    loaded(matchLoading) {
      hasWorld = true;
      if (!matchLoading) this.warm();
    },
    /**
     * Hold the warm frames of a hidden world (not a shown one, nor warmFrames): its programs are still
     * being prepared through the program queue, and a warm frame now would compile, link and first-use
     * them in the frame (home-smooth: 300-400 ms at Home's backdrop). Released, the warm frames come.
     * @param {boolean} on
     */
    hold(on) {
      held = !!on;
    },
    /**
     * Draw `n` frames (behind the screen when hidden) and resolve once they are drawn: a match joined in
     * progress goes live as the loading screen goes, with no pre-round to take its first frames' links
     * and uploads (app.js, before MATCH_READY).
     * @param {number} [n] @returns {Promise<boolean>}
     */
    warmFrames(n = WORLD_WARM_FRAMES) {
      if (!visible) warmLeft = Math.max(warmLeft, n);
      return new Promise((resolve) => waiters.push({ left: n, resolve }));
    },
    /** @returns {boolean} whether this frame draws the world (call once per rendered frame) */
    frame() {
      let draws = visible;
      // A warmFrames call is a match's (joined in progress): never held.
      if (!draws && warmLeft > 0 && (!held || waiters.length > 0)) {
        warmLeft -= 1;
        draws = true;
      }
      if (draws && waiters.length > 0) {
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (--waiters[i].left > 0) continue;
          waiters[i].resolve(true);
          waiters.splice(i, 1);
        }
      }
      return draws;
    },
  };
}
