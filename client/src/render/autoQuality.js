// Auto quality (CONTRACT 9.4): the pixel-ratio governor and the preset ladder,
// driven together. Pure logic: the engine feeds it frame times and evidence and
// carries out what it decides (a new ratio, a new preset).
//
// A preset step is an experiment judged at one scale: the new preset starts at
// the scale the old one had (as a fraction of its cap) and the governor holds
// that scale while the ladder judges the step. A step undone, or a climb taken
// back, returns to the exact preset and ratio it left.
import { createGovernor, createPresetLadder, GOVERNOR_OVER_MS, LADDER_TRIAL_SECONDS } from './governor.js';

/** Frames of a fresh world or preset say nothing about steady load: the governor waits this long. */
export const AUTO_GRACE_SECONDS = 3;
/** Frames on time at full scale, part of the headroom a climb needs (with the engine's GPU and CPU evidence). */
export const ROOMY_FRAME_MS = 17.5;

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
    },
    /**
     * One frame.
     * @param {number} dt seconds
     * @param {{counted: boolean, headroom?: boolean}} f counted: the world was drawn and is not building
     *   (frames that say something about steady load); headroom: the engine's GPU and CPU evidence for a climb
     * @returns {{ratio: boolean, preset: string|null}} the ratio changed; the preset to switch to
     */
    update(dt, f) {
      const out = { ratio: false, preset: null };
      if (!f.counted) {
        governor.pause(AUTO_GRACE_SECONDS);
        return out;
      }
      out.ratio = governor.update(dt);
      const at = presets.indexOf(preset);
      const canUp = at < top;
      const roomy = canUp && !!f.headroom && governor.ratio >= capFor(preset) - 1e-9 && !governor.trial && governor.frameMs <= ROOMY_FRAME_MS;
      const step = ladder.update(dt, { over: governor.frameMs > GOVERNOR_OVER_MS, stuck: governor.stuck, roomy, canDown: at > 0, canUp, frameMs: governor.frameMs });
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
      }
      return out;
    },
  };
}
