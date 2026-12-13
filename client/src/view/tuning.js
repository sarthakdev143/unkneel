// Per-weapon fit of the first-person rig: where each weapon sits at the hip,
// how the two hands hold it and its moving parts, the view FOV of its sight
// picture, and the character of its recoil. Stats and timings come from
// `shared/weapons.js`; nothing here changes gameplay.
//
// Poses are `p` (metres, camera space: +X right, +Y up, -Z forward) and `r`
// (degrees: pitch up, yaw left, roll counter-clockwise as seen by the player).
// A grip names the anchor or part it holds (`node`), the point on that node
// (`at`, plus the part's own `userData.grab` when `grab` is set), where the
// fingers point and the palm faces in the node's frame, and which point of
// the hand touches it (`contact`, see handGeo.js).

import { WEAPONS } from '../../../shared/weapons.js';

/** Vertical FOV of the first-person layer at the hip (CONTRACT 9.8). */
export const HIP_FOV = 55;
/** How far back (0..1 of its travel) a bolt or slide sits when it has locked open on an empty magazine. */
export const LOCK_BACK = 0.9;

const R = 0;
const L = 1;

/** Hand targets that are not on the weapon: camera space, resolved once (choreo.js). */
export const FREE = Object.freeze({
  /** Support hand down at the belt, out of sight. */
  lowL: { p: [-0.25, -0.47, -0.2], fingers: [0.3, -0.3, -0.9], palm: [0.85, 0.3, 0.3], pose: 'relaxed' },
  /** The same place, holding a fresh magazine. */
  pouchL: { p: [-0.25, -0.47, -0.2], fingers: [0.3, -0.3, -0.9], palm: [0.85, 0.3, 0.3], pose: 'mag' },
  /** Support hand flung back off a pistol's slide as it lets go (the slingshot), low at the left, opened. */
  rackOff: { p: [-0.17, -0.2, -0.2], fingers: [0.55, 0.35, -0.76], palm: [0.6, -0.75, 0.25], pose: 'open' },
  /** Firing hand lifted clear to the right of a hip-held long gun's optic, on its way back from a reach over the receiver. */
  overR: { p: [0.215, -0.07, -0.4], fingers: [-0.2, -0.95, -0.25], palm: [-0.55, 0.05, 0.83], pose: 'relaxed' },
});

/** Shared by every long gun: firing hand on the pistol grip, support hand under the fore-end. */
const LONG_GUN = {
  // High enough that the firing hand and the top of the magazine are in the frame; the sights stay under the crosshair.
  hip: { p: [0.125, -0.187, -0.31], r: [3.5, 5.5, -2.5] },
  sprint: { p: [-0.093, 0, 0.07], r: [-5, 45, 19.5] },
  /** Added to the sprint pose by a tactical sprint: muzzle high, the gun across the chest. */
  tacSprint: { p: [0.05, 0.075, -0.02], r: [38, -26, -12] },
  slide: { p: [-0.04, -0.03, 0.02], r: [4, 6, 20] },
  /** Gun pose while a magazine is being changed. */
  reload: { p: [-0.035, 0.05, 0.02], r: [13, 4, -26] },
  adsFov: 45,
  /** Metres the aimed weapon is held out along the sight line, beyond its `sight` anchor (0: the anchor is on the eye). */
  adsPush: 0,
  /** Recoil pivot in gun space (the shoulder), and how the ADS transition dips and rolls. */
  pivot: [0, 0.03, 0.26],
  adsArc: { dip: 0.012, roll: -5 },
  /** Camera-space points the forearms aim at, and where the upper sleeves end. */
  elbows: [[0.3, -0.44, 0.24], [-0.36, -0.5, -0.1]],
  shoulders: [[0.26, -0.4, 0.55], [-0.34, -0.5, 0.4]],
  kick: { back: 0.022, rise: 2.0, side: 0.6, roll: 1.4, stiff: 1 },
  grips: {
    gripR: { side: R, node: 'gripR', contact: 'palm', at: [0.013, -0.036, 0.006], fingers: [0, -0.3, -0.95], palm: [-0.86, 0, -0.5], pose: 'gripRifle' },
    gripL: { side: L, node: 'gripL', contact: 'palm', at: [-0.005, -0.004, 0], fingers: [0.92, 0.2, -0.34], palm: [0.35, 0.94, 0], pose: 'guard' },
    mag: { side: L, node: 'mag', grab: true, contact: 'palm', at: [-0.014, 0, 0], fingers: [0.25, 0.1, -0.96], palm: [1, 0, 0], pose: 'mag' },
    bolt: { side: L, node: 'bolt', grab: true, contact: 'fingers', at: [-0.004, 0, -0.008], fingers: [0.35, 0.35, -0.87], palm: [0.9, -0.3, 0.3], pose: 'hook' },
  },
};

const HANDGUN = {
  hip: { p: [0.07, -0.105, -0.3], r: [2.5, 3.5, -2] },
  sprint: { p: [-0.01, 0.012, 0.035], r: [-9, 18, 14] },
  /** Added to the sprint pose by a tactical sprint: the pistol up by the shoulder. */
  tacSprint: { p: [0.01, 0.06, 0.0], r: [40, -10, -8] },
  slide: { p: [-0.03, -0.02, 0.02], r: [3, 4, 16] },
  reload: { p: [-0.02, 0.1, 0.0], r: [24, 10, -24] },
  adsFov: 42,
  // A handgun is aimed at arm's length: the hands stay small under the sights instead of filling the frame.
  adsPush: 0.17,
  pivot: [0, -0.06, 0.09],
  adsArc: { dip: 0.006, roll: -2 },
  // Arms out behind the gun, as a handgun is presented: the wrists stay nearly straight.
  elbows: [[0.3, -0.27, 0.08], [-0.33, -0.27, 0.06]],
  shoulders: [[0.27, -0.36, 0.5], [-0.3, -0.38, 0.48]],
  kick: { back: 0.016, rise: 5, side: 0.8, roll: 1.4, stiff: 1.3 },
  grips: {
    gripR: { side: R, node: 'gripR', contact: 'palm', at: [0.012, -0.034, 0.006], fingers: [0, -0.26, -0.96], palm: [-0.86, 0, -0.5], pose: 'gripPistol' },
    gripL: { side: L, node: 'gripR', contact: 'palm', at: [-0.016, -0.05, 0.002], fingers: [0.12, -0.5, -0.86], palm: [1, 0, -0.1], pose: 'support' },
    mag: { side: L, node: 'mag', grab: true, contact: 'palm', at: [-0.012, 0.01, 0.004], fingers: [0.2, 0.35, -0.92], palm: [1, 0.1, 0], pose: 'mag' },
  },
};

const CLASS = { rifle: LONG_GUN, smg: LONG_GUN, shotgun: LONG_GUN, sniper: LONG_GUN, lmg: LONG_GUN, pistol: HANDGUN };

/**
 * The bulwark's feed cover (bulwark.js): its hinge pin in weapon space and how far the reload
 * opens it (its `userData.open`). The cover is a model-only part, so a grip cannot name it as its
 * node (tuningFor keeps only WeaponDef anchors and parts): the hand on it is a grip on `gripR`
 * (the weapon origin) carried round the hinge instead.
 */
export const BULWARK_HINGE = [0, 0.0777, -0.3508];
export const BULWARK_OPEN = 1.05;
/** A grip on the bulwark's cover with the cover `u` (0..1) of the way open: turned about the hinge, rear edge up. */
function onCover(grip, u) {
  const a = -BULWARK_OPEN * u;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const turn = (v, o) => [v[0], o[1] + (v[1] - o[1]) * c - (v[2] - o[2]) * s, o[2] + (v[1] - o[1]) * s + (v[2] - o[2]) * c];
  return { ...grip, at: turn(grip.at, BULWARK_HINGE), fingers: turn(grip.fingers, [0, 0, 0]), palm: turn(grip.palm, [0, 0, 0]) };
}
const COVER_GRIP = Object.freeze({ side: L, node: 'gripR', contact: 'palm', at: [-0.006, 0.116, -0.235], fingers: [0.8, 0.1, -0.6], palm: [0, -1, 0], pose: 'flat' });

/** Per-weapon overrides (merged over the class; `grips` merge per grip). */
const WEAPON = {
  kr7: {
    adsFov: 50,
    grips: {
      // Flat of the support hand on the bolt catch, the ribbed pad on the left of the lower (kr7.js), palm into the receiver.
      release: { side: L, node: 'gripR', contact: 'palm', at: [-0.024, 0.034, -0.099], fingers: [0, 0.35, -0.94], palm: [1, 0, 0], pose: 'flat' },
    },
  },
  warden: {
    hip: { p: [0.13, -0.205, -0.35], r: [3.5, 5.5, -2.5] },
    adsFov: 37,
    adsArc: { dip: 0.016, roll: -6 },
    kick: { back: 0.024, rise: 2.8, side: 0.8, roll: 1.6, stiff: 0.85 },
    grips: {
      // The firing hand off the grip, over the receiver ahead of the optic, fingers hooked round the
      // front of the paddle handle on the left (warden.js), to rake it back.
      boltR: { side: R, node: 'bolt', grab: true, contact: 'fingers', at: [0.002, 0.004, -0.008], fingers: [-0.3, -0.92, -0.25], palm: [0.1, -0.25, 0.96], pose: 'hook' },
    },
  },
  meridian: {
    hip: { p: [0.132, -0.212, -0.38], r: [3.5, 5.5, -2.5] },
    // A 4x scope: a tighter sight picture than the battle rifle's 3x, a wider one than the Longbow's 8x.
    adsFov: 30,
    adsArc: { dip: 0.018, roll: -6 },
    kick: { back: 0.03, rise: 3.4, side: 0.9, roll: 1.8, stiff: 0.78 },
    grips: {
      // The firing hand off the grip, over the receiver ahead of the scope, fingers hooked round the
      // front of the charging handle on the left (meridian.js), to rake it back.
      boltR: { side: R, node: 'bolt', grab: true, contact: 'fingers', at: [0.002, 0.004, -0.008], fingers: [-0.3, -0.92, -0.25], palm: [0.1, -0.25, 0.96], pose: 'hook' },
    },
  },
  vesper: {
    hip: { p: [0.112, -0.168, -0.34], r: [3, 4.5, -2.5] },
    adsFov: 47,
    kick: { back: 0.015, rise: 1.5, side: 0.7, roll: 1.5, stiff: 1.25 },
    /** A roller-delayed SMG: no bolt hold-open, the bolt closes on the last round (actions.js autoParts). */
    holdOpen: false,
    grips: {
      // Flat of the support hand above the notched cocking handle (vesper.js, left), to slap it down.
      slap: { side: L, node: 'bolt', grab: true, contact: 'palm', at: [-0.004, 0.014, 0.004], fingers: [0.3, -0.1, -0.95], palm: [0.3, -0.95, 0], pose: 'flat' },
    },
  },
  hammer: {
    adsFov: 50,
    reload: { p: [-0.07, 0.07, 0.05], r: [16, 8, -72] },
    kick: { back: 0.06, rise: 7.5, side: 1.2, roll: 2.5, stiff: 0.62 },
    grips: {
      gripL: { node: 'pump', grab: true, at: [0, -0.002, 0] },
    },
  },
  longbow: {
    hip: { p: [0.137, -0.218, -0.41], r: [3, 6, -2.5] },
    adsFov: 22,
    adsArc: { dip: 0.02, roll: -7 },
    kick: { back: 0.075, rise: 8, side: 1.0, roll: 2.0, stiff: 0.5 },
    grips: {
      bolt: { side: R, node: 'bolt', grab: true, contact: 'fingers', at: [0.004, -0.004, 0], fingers: [-0.25, 0.3, -0.92], palm: [-0.75, 0.66, 0], pose: 'hook' },
    },
  },
  bulwark: {
    hip: { p: [0.135, -0.19, -0.28], r: [3.5, 5.5, -2.5] },
    // Lifted and rolled over so the box mount under the receiver faces the eye.
    reload: { p: [-0.04, 0.07, 0.0], r: [13, 8, -30] },
    adsFov: 46,
    adsArc: { dip: 0.02, roll: -7 },
    kick: { back: 0.024, rise: 1.7, side: 0.7, roll: 1.7, stiff: 0.7 },
    grips: {
      mag: { side: L, node: 'mag', grab: true, contact: 'palm', at: [0, -0.004, 0], fingers: [0.95, 0.15, -0.25], palm: [0, 1, 0], pose: 'guard' },
      // Flat of the hand on the shut feed cover, on its rail ahead of the sight; carried open with it (half way, all the way).
      cover: COVER_GRIP,
      coverMid: onCover(COVER_GRIP, 0.5),
      coverUp: onCover(COVER_GRIP, 1),
      // Fingers hooked round the front of the cocking knob on the left wall (bulwark.js), palm back, to haul it rearward.
      bolt: { at: [-0.008, 0.008, -0.004], fingers: [0.3, 0.1, -0.95], palm: [0.5, -0.85, 0.15] },
      // Flat of the hand on the feed tray under the raised cover, beside the feed way: laying the belt.
      tray: { side: L, node: 'gripR', contact: 'palm', at: [-0.03, 0.08, -0.29], fingers: [0.45, 0, -0.89], palm: [0, -1, 0], pose: 'flat' },
    },
  },
  p9: {
    /** The gun while its slide is racked (an empty reload): down and in, its top turned to the support hand. */
    rack: { p: [-0.03, 0.03, -0.05], r: [16, 24, 34] },
    grips: {
      // Palm flat under the magazine's base pad (p9.js), facing up the magazine, driving it home.
      magBase: { side: L, node: 'mag', grab: false, contact: 'palm', at: [0, -0.1095, 0.034], fingers: [0.6, -0.237, -0.764], palm: [0, 0.955, -0.296], pose: 'support' },
      // Overhand on the slide (p9.js), for an empty reload's rack: the palm over the rear
      // serrations from the left, the fingers wrapped down its right side. It rides the slide.
      rack: { side: L, node: 'slide', grab: true, contact: 'pinch', at: [0, 0.004, 0.016], fingers: [0.75, 0.15, -0.64], palm: [-0.62, 0.3, -0.72], pose: 'pinch' },
    },
  },
  mantis: {
    // The Mantis is a machine pistol: the P9's hands, on a longer magazine and a taller slide.
    /** The gun while its slide is racked (an empty reload): down and in, its top turned to the support hand. */
    rack: { p: [-0.03, 0.03, -0.05], r: [16, 24, 34] },
    grips: {
      // Palm flat under the magazine's base pad (mantis.js), facing up the magazine, driving it home.
      // The magazine is longer than the P9's, so the hand sits lower.
      magBase: { side: L, node: 'mag', grab: false, contact: 'palm', at: [0, -0.117, 0.035], fingers: [0.6, -0.237, -0.764], palm: [0, 0.955, -0.296], pose: 'support' },
      // Overhand on the slide (mantis.js), for an empty reload's rack: the palm over the rear
      // serrations from the left, the fingers wrapped down its right side. It rides the slide.
      rack: { side: L, node: 'slide', grab: true, contact: 'pinch', at: [0, 0.005, 0.018], fingers: [0.75, 0.15, -0.64], palm: [-0.62, 0.3, -0.72], pose: 'pinch' },
    },
  },
  // hydra: assigned below from the kr7 release grip (held exactly like the rifles).
  judge: {
    hip: { p: [0.07, -0.1, -0.31], r: [2.5, 3.5, -2] },
    reload: { p: [-0.05, 0.03, 0.05], r: [-12, 16, 34] },
    kick: { back: 0.02, rise: 11, side: 1.5, roll: 2.5, stiff: 0.85 },
    grips: {
      // Support hand cradling the frame under the open cylinder.
      cyl: { side: L, node: 'gripR', contact: 'palm', at: [-0.004, -0.02, -0.07], fingers: [0.9, 0.3, -0.3], palm: [0.2, 1, 0], pose: 'guard' },
    },
  },
};
// The Hydra is held exactly like the rifles (LONG_GUN base); only its bolt-catch grip is its own,
// and it is the kr7's pad hand copied to the launcher's wider receiver.
WEAPON.hydra = { grips: { release: WEAPON.kr7.grips.release } };

/**
 * The knife in the hands (weapon 3, which has no WeaponDef): the right hand holds it, the left
 * waits at the belt out of sight. The poses themselves are the knife tracks of actions.js; this
 * is what the rig around them needs. `sprint` and `slide` are added to the knife's frame about
 * the grip of the idle hold (actions.js KNIFE_PIVOT) like a gun's stance poses (degrees: pitch
 * up, yaw left, roll counter-clockwise).
 */
export const KNIFE_TUNE = Object.freeze({
  /** Mass the motion layers feel (kg): a knife and a hand, light and quick. */
  weight: 1,
  sprint: { p: [0.025, -0.03, 0.04], r: [-14, 10, 12] },
  tacSprint: { p: [0, 0.04, 0], r: [16, -6, -6] },
  slide: { p: [-0.02, -0.03, 0.03], r: [4, 6, 18] },
  /** Camera-space points the forearms aim at (the right one follows the hand, actions.js knifeElbow), and the shoulders. */
  elbows: [[0.36, -0.42, 0.08], [-0.36, -0.5, -0.1]],
  shoulders: [[0.27, -0.4, 0.55], [-0.34, -0.5, 0.4]],
});

const cache = new Map();

/** @param {string} id weapon id @returns {any} the merged tuning record */
export function tuningFor(id) {
  let t = cache.get(id);
  if (t) return t;
  const def = WEAPONS[id];
  const base = CLASS[def?.holdPose] || LONG_GUN;
  const over = WEAPON[id] || {};
  const grips = {};
  for (const name in base.grips) grips[name] = { ...base.grips[name] };
  for (const name in over.grips || {}) grips[name] = { ...(grips[name] || {}), ...over.grips[name] };
  // A grip only exists on a weapon that has the anchor or part it holds.
  for (const name in grips) if (def && !def.anchors.includes(grips[name].node) && !def.parts.includes(grips[name].node)) delete grips[name];
  t = { ...base, ...over, grips, handgun: base === HANDGUN };
  cache.set(id, t);
  return t;
}
