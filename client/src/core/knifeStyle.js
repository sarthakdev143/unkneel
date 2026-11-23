// Which knife the first-person view and the camera play (CONTRACT 9.8 "The knife's motion"): the
// New knife, the one knife every match draws, and the Old one (the knife before 2026-11-23), kept
// only as a match's fallback while the New knife's chunk is not in (view/index.js). Players have no
// way to choose (2026-11-24: Training's K and its variants are gone); setKnifeStyle(KNIFE_OLD) is for
// the tests and dev tools that check the Old knife's own motion. Display only: the sim, the server,
// the wire, damage, reach and timings never read it.

export const KNIFE_NEW = 'new';
export const KNIFE_OLD = 'old';

let style = KNIFE_NEW;
/**
 * The Old knife's first-person code (view/knifeOld.js createOldKnife: a chunk loaded only as the fallback,
 * handed over here), the rig's helpers it is built with (view/actions.js), and the knife built.
 */
let oldFactory = null;
/** The New knife's first-person code (view/knifeArc.js: a chunk the viewmodel imports after boot), null until it is in. */
let newImpl = null;
let kit = null;
let oldImpl = null;

/** The knife animation on: KNIFE_NEW (every match) or KNIFE_OLD (the fallback, and tests). */
export function knifeStyle() {
  return style;
}
/** True while the Old knife is on (the fallback, or a test). */
export function knifeOld() {
  return style === KNIFE_OLD;
}
/**
 * The factory of the Old knife's first-person code (view/knifeOld.js createOldKnife), handed over by
 * the viewmodel once its chunk is in (the fallback) or by a test. Without it the Old style draws as New.
 */
export function setOldKnife(factory) {
  oldFactory = factory || null;
  oldImpl = null;
}
/** The first-person rig (view/actions.js), once: the helpers the Old knife is built with. */
export function setKnifeKit(helpers) {
  kit = helpers;
  oldImpl = null;
}
/** The Old knife's first-person code while the Old style is on (built the first time), else null: the view draws New. */
export function oldKnife() {
  return style === KNIFE_OLD ? oldKnifeCode() : null;
}
/**
 * The Old knife's first-person code whatever the style (null until its chunk is in): what the view
 * falls back to for a match whose New knife has not come in (view/index.js).
 */
export function oldKnifeCode() {
  if (!oldFactory || !kit) return null;
  if (!oldImpl) oldImpl = oldFactory(kit);
  return oldImpl;
}
/** The viewmodel (view/index.js), once the New knife's chunk is in: view/knifeArc.js. */
export function setNewKnife(mod) {
  newImpl = mod || null;
}
/** The New knife's first-person code, null until its chunk is in. */
export function newKnife() {
  return newImpl;
}
/** Tests and dev tools only: draw the Old knife (KNIFE_OLD) everywhere, or New (anything else). */
export function setKnifeStyle(next) {
  style = next === KNIFE_OLD ? KNIFE_OLD : KNIFE_NEW;
}
