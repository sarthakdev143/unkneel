// Training's slash styles (CONTRACT 9.3 "Knife style", 9.8; 2026-11-23): three ways to swing the knife
// on a left click, for the owner to pick one by feel. Plain key data, in the knife lab's chunk (only
// Training downloads it); the New knife's code compiles it (view/knifeArc.js compileSwing) once it is
// handed over (core/knifeStyle.js setSlashStyles). Every style keeps the right click's overhand stab.
//
// Each swing is a weighted blow, like the stab: a short cock-back (the wrist and forearm load, about
// 50 ms) and a hang, a very fast drive through the contact on the sim's strike (80 ms, the contact in
// its middle, at full speed, the edge leading), a short stop at the end of the follow-through, then a
// quick smooth recovery. Held left click alternates forehand and backhand, each with its own cock.
// Every motion is a C2 spline at rest at both ends (no step in speed or acceleration anywhere).
//
// Rows: [grip x y z, blade direction x y z, where the edge faces x y z], camera space (metres: +X right,
// +Y up, the view down -Z; at 0.37 m the frame is about ±0.34 wide and ±0.19 high). A style:
//   hold                 the ready hold (the knife's own: the draw ends in it, the stab starts from it)
//   forehand: [cock, contact, end of follow-through, (settle)]   then the finish
//   finish               where the forehand ends and the backhand starts
//   backhand: [cock, contact, end of follow-through, (settle)]   then the hold
//   homeSettle           (optional) half way along the forehand's way home: which way round the wrist turns
//   (a settle, half way through the recovery, says which way round the wrist turns back: the way
//   that keeps the forearm low and away from the eye)
//   times: [cock reached, hang over (drive begins), follow-through over, recovered] (seconds of the swing)
//   trail: [from, to] seconds of the swing the blade leaves its trail: round the contact, at full speed

const HOLD = [0.15, -0.186, -0.38, -0.4, 0.74, -0.54, -0.45, -0.52, -0.73];
/** The forehand's finish: low at the left, the wrist turned over (the edge round through "toward you") for the cut back. */
const FINISH = [-0.07, -0.178, -0.38, -0.5, 0.72, -0.48, 0.25, 0.65, 0.72];
const TIMES = [0.05, 0.055, 0.145, 0.3];
const TRAIL = [0.08, 0.125];

/**
 * A "Diagonal": forward grip; the wrist cocks the blade back up at the upper right, then the arm cuts
 * steeply down through the middle to the lower left (the backhand: from the lower left back up to the
 * upper right), the blade laid across the view, the edge leading.
 */
const DIAGONAL = {
  hold: HOLD,
  forehand: [
    [0.2, -0.06, -0.372, 0.05, 0.85, -0.52, -0.7, -0.55, -0.45],
    [0.03, -0.1, -0.366, -0.75, 0.4, -0.53, -0.45, -0.85, 0.25],
    [-0.13, -0.185, -0.37, -0.85, 0, -0.53, -0.35, -0.9, 0.25],
  ],
  finish: FINISH,
  backhand: [
    [-0.11, -0.185, -0.372, -0.72, 0.45, -0.53, 0.29, 0.82, 0.49],
    [0.03, -0.095, -0.366, -0.3, 0.75, -0.6, 0.57, 0.74, 0.37],
    [0.19, -0.06, -0.37, 0.1, 0.85, -0.52, 0.71, 0.33, 0.62],
    [0.18, -0.13, -0.375, -0.25, 0.8, -0.55, -0.62, 0.3, 0.72],
  ],
  times: TIMES,
  trail: TRAIL,
};

/**
 * C "Flat": forward grip; low and level, across the belly: the hand pulls back to the right, then a
 * fast horizontal sweep right to left along the lower part of the view, the blade standing into the
 * view (pointing away, not laid across it as A's), the edge leading (the backhand: left to right). A
 * blade laid level and pointing into the view would bring the forearm through the eye (this rig's
 * forearm runs back from the blade), so the cut is told from A by its path: level and low, not down.
 */
const FLAT = {
  hold: HOLD,
  forehand: [
    [0.205, -0.135, -0.372, 0.2, 0.42, -0.88, -0.94, 0.08, -0.23],
    [0.025, -0.115, -0.367, -0.45, 0.35, -0.82, -0.8, -0.11, 0.39],
    [-0.150, -0.130, -0.37, -0.62, 0.3, -0.73, -0.6, -0.15, 0.7],
  ],
  finish: FINISH,
  backhand: [
    [-0.145, -0.140, -0.372, -0.5, 0.42, -0.76, -0.07, 0.92, 0.38],
    [0.045, -0.115, -0.367, 0.25, 0.35, -0.9, 0.55, 0.72, 0.43],
    [0.225, -0.125, -0.37, 0.5, 0.36, -0.79, 0.58, 0.49, 0.65],
    [0.19, -0.16, -0.375, 0, 0.75, -0.66, -0.3, 0.5, 0.8],
  ],
  times: TIMES,
  trail: TRAIL,
};

/**
 * B "Reverse": the knife in a reverse grip, turned in the fist (`turn`, about its own X) so the blade
 * hangs down from the bottom of the fist; a tight hook across the lower third, like a punch with the
 * blade: the fist cocks back at the right, then hooks across, the edge leading (the backhand hooks
 * back). Its rows are the knife as it really is in the hand (view/knifeArc.js unturn). The right click
 * brings the knife round into the stab (knifeArc.js stabFlip: the point swinging forward, away from
 * the eye, done by the end of the stab's hang) and back after it; from the drive on it is the stab.
 */
const REVERSE = {
  turn: (-220 * Math.PI) / 180,
  hold: [0.16, -0.05, -0.367, 0.2, -0.82, -0.54, -0.98, -0.14, -0.15],
  forehand: [
    [0.215, -0.06, -0.365, 0.24, -0.71, -0.66, -0.97, -0.21, -0.13],
    [0.02, -0.05, -0.36, 0.2, -0.82, -0.54, -0.98, -0.14, -0.15],
    [-0.15, -0.075, -0.365, 0.45, -0.71, -0.54, -0.88, -0.45, -0.15],
    [-0.12, -0.07, -0.367, 0.24, -0.71, -0.66, 0.22, -0.63, 0.75],
  ],
  finish: [-0.07, -0.06, -0.37, 0.2, -0.82, -0.54, 0.98, 0.14, 0.15],
  /** Half way home from the finish: the wrist turns the edge back round through "toward you". */
  homeSettle: [0.035, -0.05, -0.367, 0.1, -0.82, -0.56, 0, -0.57, 0.82],
  backhand: [
    [-0.16, -0.08, -0.365, 0.24, -0.71, -0.66, 0.97, 0.21, 0.13],
    [0.03, -0.05, -0.36, 0.2, -0.82, -0.54, 0.98, 0.14, 0.15],
    [0.2, -0.06, -0.365, 0, -0.82, -0.57, 0.98, 0.1, -0.14],
    [0.18, -0.06, -0.367, 0, -0.82, -0.57, 0, -0.57, 0.82],
  ],
  times: TIMES,
  trail: TRAIL,
};

/** Training's slash styles by id (core/knifeStyle.js KNIFE_STYLES). */
export const SLASH_STYLES = Object.freeze({ A: DIAGONAL, B: REVERSE, C: FLAT });
