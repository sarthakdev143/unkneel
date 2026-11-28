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
/**
 * Compile calls and warm draws per frame behind the loading screen (or with no frame at all): enough to
 * load fast, little enough that the Deploying line keeps moving.
 */
export const LOADING_BUDGET_MS = 12;

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * @typedef {{isReady: () => boolean}} ProgramLike a three WebGLProgram, or a stand-in
 * @typedef {() => ProgramLike[] & {after?: () => void}} CompileUnit compiles now; returns the programs it
 *   created. `after` on the array: work to run once those programs have linked (a warm draw), one
 *   such a step; the run resolves only once it has run.
 */

/**
 * @param {{now?: () => number, budgetMs?: number, limit?: number, alive?: (program: ProgramLike) => boolean, report?: (err: unknown) => void, warm?: (program: ProgramLike) => void}} [opts]
 *   `alive`: false for a program the renderer has dropped (its material disposed): it never becomes
 *   ready and must not hold the queue.
 */
export function createProgramQueue(opts = {}) {
  const now = opts.now || clock;
  let budgetMs = opts.budgetMs ?? COMPILE_BUDGET_MS;
  const alive = opts.alive || (() => true);
  const report = opts.report || (() => {});
  const warm = opts.warm || null;
  /** Steps left before units run again (hold: the frames right after a preset goes in). */
  let held = 0;
  let limit = opts.limit ?? LINKS_IN_FLIGHT;
  /** Behind the loading screen (or no frame at all): no frame to protect (setLimit). */
  let behind = limit === Infinity;
  /** @type {Array<{units: CompileUnit[], next: number, open: number, done: (ok: boolean) => void}>} */
  const batches = [];
  /** @type {Array<{program: ProgramLike, batch: any, rec: {left: number, after: (() => void) | null}}>} */
  const flight = [];
  /** `after` work whose programs have linked, waiting for its step: [batch, fn]. */
  const afters = [];
  /** Afters run per step at most (each may make the GPU process build a shader variant). */
  const AFTERS_PER_STEP = 1;
  let compiled = 0;
  const due = (batch, rec) => {
    if (rec.after) afters.push([batch, rec.after]);
    else batch.later -= 1;
  };

  /**
   * Linked programs waiting for their first use (flight records): seen linked at the end of a step, or
   * past a step's first-use budget. A run counts a program done once it has been used.
   */
  const firstUse = [];
  function useNow(program) {
    if (!warm || !alive(program)) return;
    try {
      warm(program);
    } catch (err) {
      report(err);
    }
  }
  function use(f) {
    useNow(f.program);
    f.batch.open -= 1;
    f.rec.left -= 1;
    if (f.rec.left === 0) due(f.batch, f.rec);
  }
  function settle(atStart, t0 = now()) {
    // On screen a step's first uses are budgeted (one at least): each reads a program's logs and uniform
    // table synchronously, and many links finishing together (the world hidden behind Home: no link
    // limit) would all be read in one frame. Behind the loading screen, all of them.
    let used = 0;
    const room = () => atStart && (behind || used === 0 || now() - t0 < budgetMs);
    while (firstUse.length > 0 && room()) {
      use(firstUse.shift());
      used += 1;
    }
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
      // Its first use: three's first draw of a program reads its logs, status and uniform table
      // (synchronous calls that wait for the GPU process). At the start of a step, before the next
      // compile is submitted, they wait for nothing; past the budget, at the next step's start.
      if (firstUse.length === 0 && room()) {
        use(f);
        used += 1;
      } else {
        firstUse.push(f);
      }
    }
    for (let i = 0; i < batches.length; ) {
      const b = batches[i];
      if (b.next >= b.units.length && b.open <= 0 && b.later <= 0) {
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
     * @param {{first?: boolean}} [opts] first: ahead of every queued run (a preset the player picked goes
     *   before background warm-ups; the links already in flight finish first)
     * @returns {Promise<boolean> & {cancel: () => void, drop: () => void}} drop: run no more of its units or
     *   after work, but keep its links (it resolves once they have linked and been used: nothing is drawn
     *   with one still linking, as cancel would allow)
     */
    run(units, opts = {}) {
      let done = () => {};
      const p = new Promise((resolve) => {
        done = resolve;
      });
      // later: units whose after work has not run yet.
      const batch = { units: Array.isArray(units) ? units.slice() : [], next: 0, open: 0, later: 0, done };
      if (opts.first) batches.unshift(batch);
      else batches.push(batch);
      return Object.assign(p, {
        cancel() {
          const at = batches.indexOf(batch);
          if (at < 0) return;
          batches.splice(at, 1);
          for (let i = flight.length - 1; i >= 0; i--) if (flight[i].batch === batch) flight.splice(i, 1);
          for (let i = afters.length - 1; i >= 0; i--) if (afters[i][0] === batch) afters.splice(i, 1);
          // Linked ones still get their first use, but no after work of a cancelled run.
          for (const f of firstUse) if (f.batch === batch) f.rec.after = null;
          batch.done(false);
        },
        drop() {
          batch.next = batch.units.length;
          for (let i = afters.length - 1; i >= 0; i--) {
            if (afters[i][0] !== batch) continue;
            afters.splice(i, 1);
            batch.later -= 1;
          }
          for (const f of flight.concat(firstUse)) if (f.batch === batch) f.rec.after = null;
        },
      });
    },

    /** Once a frame: retire linked programs, then compile the next units within the budget and the link limit. */
    step() {
      settle(true);
      if (held > 0) {
        held -= 1;
        // Behind the loading screen there is no frame on screen to protect (load-2: boot's preset hold,
        // still counting down after Home, held a match's warm-up back 0.7 s).
        if (!behind) return;
      }
      const t0 = now();
      // On screen one a step (each may make the GPU process build a variant); behind the loading
      // screen as many as the frame budget holds, so a match load is not one frame per unit.
      const afterCap = behind ? Infinity : AFTERS_PER_STEP;
      // Never while a program is linking or waits for its first use: a unit that made no program of its
      // own (its program was made by an earlier unit) would draw one still linking, and wait in the frame.
      for (let n = 0; n < afterCap && afters.length > 0 && flight.length === 0 && firstUse.length === 0 && (n === 0 || now() - t0 < budgetMs); n++) {
        const [batch, after] = afters.shift();
        try {
          after();
        } catch (err) {
          report(err);
        }
        batch.later -= 1;
      }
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
        const rec = { left: made.length, after: typeof made.after === 'function' ? made.after : null };
        batch.later += 1;
        for (const program of made) {
          flight.push({ program, batch, rec });
          batch.open += 1;
        }
        if (rec.left === 0) due(batch, rec);
        if (now() - t0 >= budgetMs) break;
      }
      settle();
    },

    /**
     * Programs linking at once (Infinity: no limit), optionally the frame budget, and whether no frame is on
     * screen to protect (`behindScreen`, a loading screen: a hold does not stop units, after work and first
     * uses run as many as the budget holds; by default with no limit).
     */
    setLimit(n, frameBudgetMs, behindScreen = n === Infinity) {
      limit = n > 0 ? n : 1;
      behind = !!behindScreen;
      if (frameBudgetMs > 0) budgetMs = frameBudgetMs;
    },
    get limit() {
      return limit;
    },
    /**
     * Run no unit for the next `steps` steps (links in flight still settle): the frames a preset goes in.
     * Steps behind the loading screen (no link limit) count down but run their units.
     */
    hold(steps) {
      held = Math.max(held, steps | 0);
    },
    /** Units waiting or programs linking. */
    busy: () => batches.length > 0 || flight.length > 0 || afters.length > 0 || firstUse.length > 0,
    inFlight: () => flight.length,
    /** A program is linking or waits for its first use: a frame drawing with it would wait for the GPU process. */
    linking: () => flight.length > 0 || firstUse.length > 0,
    /** Units run so far (stats and tests). */
    compiled: () => compiled,
    /** Drop everything (context loss, dispose): every open run resolves false. */
    reset() {
      flight.length = 0;
      afters.length = 0;
      firstUse.length = 0;
      for (const b of batches.splice(0)) b.done(false);
    },
  };
}

/**
 * Run `compile` (three's renderer.compile on `root`, for a preset not yet in force) without changing
 * what the next frame draws. three makes every program it compiles the material's current one, and
 * the frame re-checks a material only when the material changed or (for a lit one) the light set
 * did: an unlit material (basic, shader, depth) would be drawn with a program still linking, a stall
 * of seconds (4.7 s once in a match). So each material under `root` that had a program gets it back
 * with its uniforms, which keep any entry the new compile added so the object serves both programs.
 * A compile wires the light uniforms to the stand-in scene's lights, in place (a light array of the
 * other preset's length: a program reading past it threw): every uniform value is put back, and the
 * light-state stamp with it, so the next frame neither rewires nor looks a program up.
 * @param {{get: (material: object) => any}} properties three's renderer.properties
 * @param {{traverse: (fn: (o: any) => void) => void}} root
 * @param {() => void} compile
 */
export function compileAside(properties, root, compile) {
  const saved = [];
  // three writes the light uniforms in place, into objects a shader material shares (its own
  // \`uniforms\`, often shared by several materials): every value is put back as it was.
  const objects = new Set();
  const values = [];
  const remember = (u) => {
    if (!u || typeof u !== 'object' || objects.has(u)) return;
    objects.add(u);
    for (const key in u) {
      const entry = u[key];
      if (entry && typeof entry === 'object' && 'value' in entry) values.push([entry, entry.value]);
    }
  };
  root.traverse((o) => {
    const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of list) {
      const p = properties.get(m);
      remember(m.uniforms);
      remember(p.uniforms);
      if (p.currentProgram) saved.push([p, p.currentProgram, p.uniforms, p.lightsStateVersion]);
    }
  });
  try {
    compile();
  } finally {
    for (const [entry, value] of values) if (entry.value !== value) entry.value = value;
    for (const [p, program, uniforms, version] of saved) {
      if (p.uniforms && p.uniforms !== uniforms) for (const key in p.uniforms) if (!(key in uniforms)) uniforms[key] = p.uniforms[key];
      p.currentProgram = program;
      // The light values are back in place (above): the stamp the frame checks is the one it had, so
      // nothing looks its program up again on the next frame.
      p.lightsStateVersion = version;
      p.uniforms = uniforms;
      p.uniformsList = null;
    }
  }
}
