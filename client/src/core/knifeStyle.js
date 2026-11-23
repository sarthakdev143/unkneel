// Which knife animation the first-person view and the camera play (CONTRACT 9.3 "Knife style",
// 9.8): New, the knife as it is drawn everywhere; Old, the knife before 2026-11-23; and Training's
// three slash styles, A Diagonal, B Reverse and C Flat (2026-11-23, game/knifeLab.js: the owner picks
// one by feel). Training's K cycles A / B / C / Old. Display only: the sim, the server, the wire,
// damage, reach and timings never read it. Every online match plays New; only Training puts another
// on, and leaving Training puts New back.

export const KNIFE_NEW = 'new';
export const KNIFE_OLD = 'old';
/** Training's slash styles (their key data: game/knifeLab.js, handed over with setSlashStyles). */
export const KNIFE_STYLES = Object.freeze(['A', 'B', 'C']);
const LABELS = Object.freeze({ new: 'New', old: 'Old', A: 'A Diagonal', B: 'B Reverse', C: 'C Flat' });

let style = KNIFE_NEW;
/**
 * The Old knife's first-person code (view/knifeOld.js createOldKnife: a chunk only Training loads,
 * handed over here), the rig's helpers it is built with (view/actions.js), and the knife built.
 */
let oldFactory = null;
/** The New knife's first-person code (view/knifeArc.js: a chunk the viewmodel imports after boot), null until it is in. */
let newImpl = null;
let kit = null;
let oldImpl = null;
/** Training's slash styles: their keys by id (game/knifeLab.js), compiled by the New knife's code when drawn. */
let slashStyles = null;

/** The knife animation on: KNIFE_NEW, KNIFE_OLD, or one of KNIFE_STYLES (Training only). */
export function knifeStyle() {
  return style;
}
/** True while the Old knife is on (Training only). */
export function knifeOld() {
  return style === KNIFE_OLD;
}
/**
 * Training only (game/knifeLab.js): the factory of the Old knife's first-person code
 * (view/knifeOld.js createOldKnife), which only Training downloads. Without it the Old style draws as New.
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
/** Training only (game/knifeLab.js): the slash styles' key data by id (null: none). */
export function setSlashStyles(data) {
  slashStyles = data || null;
}
/** A slash style's key data (Training's), null when it is not one or none are in. */
export function slashStyleData(id) {
  return (slashStyles && slashStyles[id]) || null;
}
/** Training only (game/knifeLab.js): put a style on; anything unknown is New. */
export function setKnifeStyle(next) {
  style = next === KNIFE_OLD || KNIFE_STYLES.includes(next) ? next : KNIFE_NEW;
}
/** What the K toast and the practice tally call a style: "New", "Old", "A Diagonal", "B Reverse", "C Flat". */
export function knifeStyleLabel(s = style) {
  return LABELS[s] || LABELS.new;
}
