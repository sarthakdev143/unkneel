// Auto quality (CONTRACT 9.4): the pixel-ratio governor and the preset ladder,
// driven together. Pure logic: the engine feeds it frame times and evidence and
// carries out what it decides (a new ratio, a new preset).
//
// A preset step is an experiment judged at one scale: the new preset starts at
// the scale the old one had (as a fraction of its cap) and the governor holds
// that scale while the ladder judges the step. A step undone, or a climb taken
// back, returns to the exact preset and ratio it left.
//
// A preset step compiles shaders (the new light counts, and whatever other modules make in answer
// to QUALITY_CHANGED), so steps and the compiles of the neighbouring presets happen only at safe
// points (the engine says when: the world hidden, loading, before the round, the local player
// dead, between matches). In live play only the scale moves.
import { createGovernor, createPresetLadder, GOVERNOR_OVER_MS, LADDER_TRIAL_SECONDS } from './governor.js';

/** Frames of a fresh world or preset say nothing about steady load: the governor waits this long. */
export const AUTO_GRACE_SECONDS = 3;
/** Frames on time at full scale, part of the headroom a climb needs (with the engine's GPU and CPU evidence). */
export const ROOMY_FRAME_MS = 17.5;
/** New programs (a new weapon, effects) are compiled for the neighbours this long into a safe point, in one batch. */
export const PRECOMPILE_SETTLE_SECONDS = 1;

/**
 * Whether a preset step (and its shader compiles) may happen now: the world hidden or building, any
 * app state but live (menus, loading, before the round, post-match), or live with the local player
 * dead or absent (the death card). Never in live play with the local player alive.
 * @param {boolean} building the world is hidden behind a screen or still being built
 * @param {string|undefined} state FrameInfo.state (AppState)
 * @param {{active: boolean, alive: boolean}|null|undefined} local game.getLocalView()
 */
export function isSafePoint(building, state, local) {
  return building || state !== 'live' || !local || !local.active || !local.alive;
}

/**
 * @param {{presets: readonly string[], capFor: (preset: string) => number}} options
 *   presets: lightest first; capFor: the pixel-ratio cap of a preset on this display
 */
export function createAutoQuality({ presets, capFor }) {
  const governor = createGovernor();
  const ladder = createPresetLadder();
  let preset = presets[0];
  let top = 0;
  /** The preset and ratio the last step left: its undo (or the climb's revert) returns to exactly these. */
  let back = null;
  /** The neighbours need compiling (at the next safe point), once `dueIn` safe seconds have passed. */
  let due = false;
  let dueIn = 0;
  /** The renderer's program count at the last neighbour compile. */
  let programsSeen = -1;

  function precompileSoon(settle) {
    due = true;
    dueIn = Math.max(dueIn, settle);
  }

  /** Switch to `name` at `ratio` (clamped to its floor and cap), and ignore the frames of the switch itself. */
  function enter(name, ratio) {
    preset = name;
    governor.restart(capFor(name), ratio);
    governor.pause(AUTO_GRACE_SECONDS);
  }

  return {
    governor,
    ladder,
    get preset() {
      return preset;
    },
    /** A preset above this one is allowed (never above the one auto started from). */
    get canUp() {
      return presets.indexOf(preset) < top;
    },
    /** Auto switched on (or rated again): start at `name` at full scale, never climbing above `ceiling`. */
    start(name, ceiling = name) {
      preset = name;
      top = presets.indexOf(ceiling);
      back = null;
      ladder.reset();
      governor.reset(capFor(name));
      governor.pause(AUTO_GRACE_SECONDS);
      precompileSoon(0);
    },
    /** A new world, or anything else that makes new programs: compile the neighbours at the next safe point. */
    invalidate() {
      precompileSoon(0);
    },
    /** The engine compiled the neighbours; `programs` is the renderer's program count after it. */
    compiled(programs) {
      programsSeen = programs;
    },
    /**
     * One frame.
     * @param {number} dt seconds
     * @param {{counted: boolean, safe?: boolean, headroom?: boolean, programs?: number}} f
     *   counted: the world was drawn and is not building (frames that say something about steady load);
     *   safe (default true): a preset step or a compile may happen now (never in live play);
     *   headroom: the engine's GPU and CPU evidence for a climb; programs: the renderer's program count
     * @returns {{ratio: boolean, preset: string|null, precompile: boolean}} the ratio changed; the preset
     *   to switch to; compile the neighbours now (then call compiled())
     */
    update(dt, f) {
      const out = { ratio: false, preset: null, precompile: false };
      const safe = f.safe !== false;
      if (f.counted) out.ratio = governor.update(dt);
      else governor.pause(AUTO_GRACE_SECONDS);
      const at = presets.indexOf(preset);
      const canUp = at < top;
      const roomy = !!f.counted && canUp && !!f.headroom && governor.ratio >= capFor(preset) - 1e-9 && !governor.trial && governor.frameMs <= ROOMY_FRAME_MS;
      const step = ladder.update(dt, { over: governor.frameMs > GOVERNOR_OVER_MS, stuck: governor.stuck, roomy, canDown: at > 0, canUp, frameMs: governor.frameMs, safe, counted: !!f.counted });
      if (step !== 0) {
        const kind = ladder.lastStep;
        if ((kind === 'undo' || kind === 'revert') && back) {
          const b = back;
          back = null;
          enter(b.preset, b.ratio);
        } else {
          // Same scale on the new preset: the ladder compares the two presets, not two scales.
          const scale = governor.ratio / capFor(preset);
          back = { preset, ratio: governor.ratio };
          const next = presets[at + step];
          enter(next, scale * capFor(next));
          governor.hold(LADDER_TRIAL_SECONDS);
        }
        out.preset = preset;
        out.ratio = true;
        // Its own neighbours, before the next step can need them (this is a safe point).
        precompileSoon(0);
      }
      // Programs that came after the last compile (soldiers, a new weapon, effects): for the neighbours too.
      if (typeof f.programs === 'number' && f.programs !== programsSeen) {
        if (programsSeen >= 0) precompileSoon(PRECOMPILE_SETTLE_SECONDS);
        programsSeen = f.programs;
      }
      if (due && safe) {
        dueIn -= dt;
        if (dueIn <= 1e-9) {
          due = false;
          dueIn = 0;
          out.precompile = true;
        }
      }
      return out;
    },
  };
}
