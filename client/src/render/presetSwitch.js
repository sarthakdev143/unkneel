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
export const PREP_PASSES = 6;

/**
 * @typedef {import('./programQueue.js').CompileUnit} CompileUnit
 * @param {{
 *   queue: ReturnType<typeof import('./programQueue.js').createProgramQueue>,
 *   plan: (preset: string, memo: object) => CompileUnit[],
 *   commit: (preset: string, auto: boolean) => void,
 *   staged: (preset: string) => boolean,
 *   discard?: (preset: string) => void,
 *   report?: (err: unknown) => void,
 * }} deps
 *   plan: the units that compile the preset's programs from the scenes as they stand (once a pass);
 *   `memo` is the job's own, kept across its passes, so a later pass plans only what is new;
 *   discard: a preparation was dropped (replaced, or the preset in force picked back): free what it
 *   made ahead (a 4096 shadow map, the post targets);
 *   commit: put the preset in force (the engine's applyQuality and QUALITY_CHANGED);
 *   staged: false where the change goes in at once (the preset already in force, no frame drawn yet,
 *   a lost context, no parallel shader compile: nothing can be prepared behind the frame there).
 */
export function createPresetSwitch(deps) {
  const report = deps.report || (() => {});
  /** @type {{preset: string, auto: boolean, passes: number, run: any, ran: number, total: number, progress: number, memo: object} | null} */
  let job = null;

  /** Drop the job being prepared and what it made ahead. */
  function drop() {
    const j = job;
    if (!j) return;
    job = null;
    j.run?.cancel();
    try {
      deps.discard?.(j.preset);
    } catch (err) {
      report(err);
    }
  }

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
      units = deps.plan(j.preset, j.memo) || [];
    } catch (err) {
      report(err);
    }
    j.ran = 0;
    j.total = units.length;
    j.run = deps.queue.run(
      units.map((unit) => () => {
        j.ran += 1;
        const programs = unit() || [];
        made += programs.length;
        return programs;
      }),
      // The player is waiting on this one: ahead of background warm-ups.
      { first: true },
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
      drop();
      if (!deps.staged(preset)) {
        try {
          deps.commit(preset, auto);
        } catch (err) {
          report(err);
        }
        return;
      }
      job = { preset, auto: !!auto, passes: 0, run: null, ran: 0, total: 0, progress: 0, memo: {} };
      pass(job);
    },
    /**
     * The scenes changed under a preparation (a world built, a match set up): what it planned may be
     * gone and what is new is not in it, so its run so far is dropped and planning starts again from
     * the scenes as they are now (what the job already made is kept, in its memo). Without this a
     * preparation planned on Home's backdrop would go in on a match it never compiled for.
     */
    rescan() {
      const j = job;
      if (!j) return;
      j.run?.cancel();
      j.paused = false;
      j.passes = 0;
      pass(j);
    },
    /**
     * Stop the preparation's work without dropping it (a match loading: its links would hold up the
     * match's own warm-up and its first frames); rescan() takes it up again from the scenes as they are.
     */
    pause() {
      const j = job;
      if (!j || j.paused) return;
      j.run?.cancel();
      j.run = null;
      j.paused = true;
    },
    /** A preparation is waiting for rescan(). */
    paused: () => !!job?.paused,
    /** The preset being prepared, or null. */
    pending: () => (job ? job.preset : null),
    /**
     * How far the preparation is, 0..1 (null with nothing preparing): the share of the first pass's
     * units run (a unit runs only once the program before it has linked) up to 0.9, a later pass
     * the rest. Never goes back.
     */
    progress() {
      const j = job;
      if (!j) return null;
      const share = j.total > 0 ? j.ran / j.total : 1;
      const now = j.passes <= 1 ? 0.9 * share : 0.9 + 0.1 * share;
      j.progress = Math.max(j.progress || 0, Math.min(0.99, now));
      return j.progress;
    },
    /** Put the preset being prepared in force now (a lost context: everything compiles again anyway). */
    flush() {
      const j = job;
      if (!j) return;
      j.run?.cancel();
      finish(j);
    },
    /** Forget the preset being prepared and free what it made ahead (dispose). */
    cancel() {
      drop();
    },
  };
}
