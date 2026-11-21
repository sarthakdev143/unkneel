// Shader programs compiled behind the frame (CONTRACT 9.4). A unit is one synchronous compile call
// (three's renderer.compile on an object, for the scene state it will be drawn in) that returns the
// programs it created; the queue runs units from the frame loop (step), a few milliseconds of them a
// frame, and keeps at most `limit` programs linking at once. With KHR_parallel_shader_compile three
// never waits for a link it has not used, so the frame goes on drawing what it already has; but every
// link runs on the GPU process's worker threads, and on a two-core laptop (Intel HD 4000) thirty of
// them at once starve the page: frames of 100-500 ms while they finish. One at a time costs nothing a
// player can see (measured on that laptop: no frame over 50 ms from 32 links). Pure logic: the
// renderer is behind the units and `isReady`, so the scheduling is unit-tested under Node.

/** Main-thread milliseconds of compile calls per frame, at most (a single call may run over). */
export const COMPILE_BUDGET_MS = 4;
/** Programs linking at once while the game is on screen. */
export const LINKS_IN_FLIGHT = 1;
/** Compile calls per frame behind the loading screen (or with no frame at all): nothing to keep smooth. */
export const LOADING_BUDGET_MS = 50;

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * @typedef {{isReady: () => boolean}} ProgramLike a three WebGLProgram, or a stand-in
 * @typedef {() => ProgramLike[]} CompileUnit compiles now; returns the programs it created
 */

/**
 * @param {{now?: () => number, budgetMs?: number, limit?: number, alive?: (program: ProgramLike) => boolean, report?: (err: unknown) => void}} [opts]
 *   `alive`: false for a program the renderer has dropped (its material disposed): it never becomes
 *   ready and must not hold the queue.
 */
export function createProgramQueue(opts = {}) {
  const now = opts.now || clock;
  let budgetMs = opts.budgetMs ?? COMPILE_BUDGET_MS;
  const alive = opts.alive || (() => true);
  const report = opts.report || (() => {});
  let limit = opts.limit ?? LINKS_IN_FLIGHT;
  /** @type {Array<{units: CompileUnit[], next: number, open: number, done: (ok: boolean) => void}>} */
  const batches = [];
  /** @type {Array<{program: ProgramLike, batch: any}>} */
  const flight = [];
  let compiled = 0;

  function settle() {
    for (let i = flight.length - 1; i >= 0; i--) {
      const f = flight[i];
      let ready = true;
      try {
        ready = !alive(f.program) || f.program.isReady() !== false;
      } catch {
        ready = true;
      }
      if (!ready) continue;
      flight.splice(i, 1);
      f.batch.open -= 1;
    }
    for (let i = 0; i < batches.length; ) {
      const b = batches[i];
      if (b.next >= b.units.length && b.open <= 0) {
        batches.splice(i, 1);
        b.done(true);
      } else {
        i++;
      }
    }
  }

  return {
    /**
     * Queue units; nothing compiles until the next step(). Resolves true once every unit has run and
     * every program they made is linked, false if cancelled first.
     * @param {CompileUnit[]} units
     * @returns {Promise<boolean> & {cancel: () => void}}
     */
    run(units) {
      let done = () => {};
      const p = new Promise((resolve) => {
        done = resolve;
      });
      const batch = { units: Array.isArray(units) ? units.slice() : [], next: 0, open: 0, done };
      batches.push(batch);
      return Object.assign(p, {
        cancel() {
          const at = batches.indexOf(batch);
          if (at < 0) return;
          batches.splice(at, 1);
          for (let i = flight.length - 1; i >= 0; i--) if (flight[i].batch === batch) flight.splice(i, 1);
          batch.done(false);
        },
      });
    },

    /** Once a frame: retire linked programs, then compile the next units within the budget and the link limit. */
    step() {
      settle();
      const t0 = now();
      while (batches.length > 0 && flight.length < limit) {
        const batch = batches.find((b) => b.next < b.units.length);
        if (!batch) break;
        const unit = batch.units[batch.next++];
        let made = [];
        try {
          made = unit() || [];
        } catch (err) {
          report(err);
        }
        compiled += 1;
        for (const program of made) {
          flight.push({ program, batch });
          batch.open += 1;
        }
        if (now() - t0 >= budgetMs) break;
      }
      settle();
    },

    /** Programs linking at once (Infinity: no limit, behind a loading screen), and optionally the frame budget. */
    setLimit(n, frameBudgetMs) {
      limit = n > 0 ? n : 1;
      if (frameBudgetMs > 0) budgetMs = frameBudgetMs;
    },
    get limit() {
      return limit;
    },
    /** Units waiting or programs linking. */
    busy: () => batches.length > 0 || flight.length > 0,
    inFlight: () => flight.length,
    /** Units run so far (stats and tests). */
    compiled: () => compiled,
    /** Drop everything (context loss, dispose): every open run resolves false. */
    reset() {
      flight.length = 0;
      for (const b of batches.splice(0)) b.done(false);
    },
  };
}
