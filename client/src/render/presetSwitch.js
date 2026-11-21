// A quality preset put in force without a frozen frame (CONTRACT 9.4). A preset changes the light
// counts every lit program is built for (lightPool.js), the camo shader on low (materials) and the
// post passes, so the first frame drawn under it used to link every program the world needs at
// once: about 30 s of one frame on an Intel HD 4000, up to 8 s on a fast PC. Here the old preset
// stays on screen while the new one's programs are compiled behind it through the program queue
// (programQueue.js), a pass of compile units at a time: a pass that still made programs (a soldier
// or an effect came into the scene meanwhile) is followed by another, up to PREP_PASSES. Then the
// preset goes in, in one frame that links nothing. A later request supersedes one still preparing.
// Pure logic: the engine supplies the units, the commit and when staging is possible.

/**
 * Whether a preset can be prepared behind the frame (the engine's `staged`): not the one in force,
 * a renderer with a live context that has drawn the world at least once, and parallel shader compile
 * (without it three's readiness check says ready at once and the first draw links anyway).
 * @param {{preset: string, inForce: string, renderer: boolean, contextLost: boolean, parallel: boolean, framesDrawn: number}} s
 */
export function canStage(s) {
  return s.preset !== s.inForce && s.renderer && !s.contextLost && s.parallel && s.framesDrawn > 0;
}

/** Passes of compile units at most before the preset goes in regardless. */
export const PREP_PASSES = 3;

/**
 * @typedef {import('./programQueue.js').CompileUnit} CompileUnit
 * @param {{
 *   queue: ReturnType<typeof import('./programQueue.js').createProgramQueue>,
 *   plan: (preset: string) => CompileUnit[],
 *   commit: (preset: string, auto: boolean) => void,
 *   staged: (preset: string) => boolean,
 *   report?: (err: unknown) => void,
 * }} deps
 *   plan: the units that compile the preset's programs from the scenes as they stand (once a pass);
 *   commit: put the preset in force (the engine's applyQuality and QUALITY_CHANGED);
 *   staged: false where the change goes in at once (the preset already in force, no frame drawn yet,
 *   a lost context, no parallel shader compile: nothing can be prepared behind the frame there).
 */
export function createPresetSwitch(deps) {
  const report = deps.report || (() => {});
  /** @type {{preset: string, auto: boolean, passes: number, run: any} | null} */
  let job = null;

  function finish(j) {
    if (job !== j) return;
    job = null;
    try {
      deps.commit(j.preset, j.auto);
    } catch (err) {
      report(err);
    }
  }

  function pass(j) {
    j.passes += 1;
    let made = 0;
    let units = [];
    try {
      units = deps.plan(j.preset) || [];
    } catch (err) {
      report(err);
    }
    j.run = deps.queue.run(
      units.map((unit) => () => {
        const programs = unit() || [];
        made += programs.length;
        return programs;
      }),
    );
    j.run.then((ok) => {
      if (!ok || job !== j) return;
      if (made > 0 && j.passes < PREP_PASSES) pass(j);
      else finish(j);
    });
  }

  return {
    /** Ask for `preset` (`auto`: chosen by the engine, not the player). Returns at once. */
    request(preset, auto) {
      if (job) job.run?.cancel();
      job = null;
      if (!deps.staged(preset)) {
        try {
          deps.commit(preset, auto);
        } catch (err) {
          report(err);
        }
        return;
      }
      job = { preset, auto: !!auto, passes: 0, run: null };
      pass(job);
    },
    /** The preset being prepared, or null. */
    pending: () => (job ? job.preset : null),
    /** Put the preset being prepared in force now (a lost context: everything compiles again anyway). */
    flush() {
      const j = job;
      if (!j) return;
      j.run?.cancel();
      finish(j);
    },
    /** Forget the preset being prepared (dispose). */
    cancel() {
      if (job) job.run?.cancel();
      job = null;
    },
  };
}
