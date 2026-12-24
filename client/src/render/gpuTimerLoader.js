// The GPU timer's lazy load (CONTRACT 9.4, dev / benchmark: `engine.gpu on`): gpuTimer.js is a
// chunk loaded on the first ask, never at boot. A null (asked before the renderer existed, or
// after disposal) and a failed chunk import are not cached: a later ask loads for real. Marks
// before the timer exists are no-ops, so engine.render can call them every frame.

/**
 * @param {{getRenderer: () => any, getGl: () => WebGL2RenderingContext|null, isDisposed: () => boolean}} deps
 *   getRenderer / getGl read the engine's current values (made in init); isDisposed its disposed flag.
 */
export function createGpuTimerLoader({ getRenderer, getGl, isDisposed }) {
  let timer = null;
  let loading = null;

  /** The loaded timer, or null until its chunk has arrived. */
  const get = () => timer;

  /** The timer, loading its chunk on the first ask; resolves null when there is nothing to time on. */
  const load = () => {
    if (timer) return Promise.resolve(timer);
    loading ||= import('./gpuTimer.js').then((m) => {
      if (!getRenderer() || isDisposed()) return null;
      timer = m.createGpuTimer(getGl());
      return timer;
    }).then((loaded) => {
      // A null (asked before the renderer existed) is not cached: a later ask loads for real.
      if (!loaded) loading = null;
      return loaded;
    }).catch(() => {
      // A failed chunk import is not cached either (and never an unhandled rejection here).
      loading = null;
      return null;
    });
    return loading;
  };

  return {
    get,
    load,
    beginFrame() {
      timer?.beginFrame();
    },
    mark(name) {
      timer?.mark(name);
    },
    endFrame() {
      timer?.endFrame();
    },
    dispose() {
      timer?.dispose();
      timer = loading = null;
    },
  };
}
