// The knife variant Training has on (CONTRACT 9.3 "Knife variants"): a small registry the first-person
// view, the camera, the audio, the fx, the soldiers and the HUD read, so that each can draw or play a
// variant's blow. The variants themselves (B Snappy, C Heavy), the K key, the lunge, the front damage
// and the knife lab's targets live in client/src/game/knifeLab.js, a chunk that loads only when
// Training starts. Every online match plays A, the knife as it is: nothing on the server imports
// this file, the sim reads a variant only through meleeParams' override (shared/weapons.js
// setMeleeOverride), which stays null unless Training sets it, and none of this is hashed into
// BUILD_ID.
//
// A variant's attacks keep the shape of MELEE.slash / MELEE.stab and the knife's own follow-through
// (swingTime - strikeDelay), so the drawn swing (knifeTrackTime) only runs its wind-up faster or
// slower and a hit-stop lasts what it says.

import { MELEE_KIND } from './constants.js';
import { setMeleeOverride, meleeParams, meleeBaseParams } from './weapons.js';

/**
 * @typedef {Object} KnifeLunge  a dash of the attacker toward the blow (Training's authority moves it)
 * @property {number} dist    metres, at most
 * @property {number} time    seconds it takes, ending on the tick before the strike (never longer than the wind-up)
 * @property {number} range   metres: a body (centre, horizontal) this close and inside the attack's cone is lunged at
 * @property {boolean} always true: the lunge goes ahead with nobody in range (a committed heavy blow)
 *
 * @typedef {Object} KnifeFeel  what a blow of the variant looks and sounds like (client only)
 * @property {number} hitStopMs   the first-person hold when it lands
 * @property {number} kick        camera kick on a hit, times the knife's own (the client's melee feel)
 * @property {number} missKick    camera kick on a miss, degrees of pitch (the knife's own: none)
 * @property {number} flinch      the target's flinch, times the hit's own (half with the hit, half as its flash fades)
 * @property {number} puffs       blood puffs at the wound (the hit's own: one)
 * @property {number} fleshRate   playback rate of `knife:flesh` (lower is heavier)
 * @property {number} thumpGain   a low thump under the hit (`hit:kill` slowed down), 0 for none
 * @property {number} thumpRate
 * @property {number} [swingRate] playback rate of the slash's whoosh (`knife:swing`): faster for a faster cut
 *
 * @typedef {Object} KnifeVariant
 * @property {string} id   'A' | 'B' | 'C'
 * @property {string} name
 * @property {{slash?: import('./types.js').MeleeAttackDef, stab?: import('./types.js').MeleeAttackDef}} attacks  what differs from the knife's own
 * @property {{slash?: KnifeLunge, stab?: KnifeLunge}} lunge
 * @property {{slash?: number, stab?: number}} frontDamage  damage of a hit the victim sees coming
 * @property {{slash?: KnifeFeel, stab?: KnifeFeel}} feel
 */

/** A: the knife every match plays. @type {KnifeVariant} */
export const KNIFE_A = Object.freeze({ id: 'A', name: 'Current', attacks: Object.freeze({}), lunge: Object.freeze({}), frontDamage: Object.freeze({}), feel: Object.freeze({}) });

let active = KNIFE_A;

/** The variant Training has on (A everywhere else). */
export function knifeVariant() {
  return active;
}
/** "A Current": what the K toast and the practice tally call it. */
export function knifeVariantLabel(v = active) {
  return `${v.id} ${v.name}`;
}

/**
 * Training only (client/src/game/knifeLab.js): put variant `v` on, its attacks into meleeParams;
 * null (or A) puts the knife back as it is.
 * @param {KnifeVariant|null} v
 */
export function setKnifeVariant(v) {
  active = v || KNIFE_A;
  const a = active.attacks;
  setMeleeOverride(a.slash || a.stab ? [null, a.slash || null, a.stab || null] : null);
}

/** The attack name a variant's tables use for a MELEE_KIND; the quick melee (V) is never a variant's. */
export function knifeKindKey(kind) {
  return kind === MELEE_KIND.SLASH ? 'slash' : kind === MELEE_KIND.STAB ? 'stab' : '';
}
/** @returns {KnifeFeel|null} the active variant's feel of an attack kind, null: the knife's own */
export function knifeFeel(kind) {
  const k = knifeKindKey(kind);
  return (k && active.feel[k]) || null;
}

/**
 * Where the drawn swing is, in the knife's own seconds (what the first-person tracks are keyed in),
 * at `t` seconds into a swing of the active variant: the wind-up stretched or squeezed so that the
 * blade meets the target on the variant's strike, the follow-through as it is. The knife's own
 * attacks map to themselves. Negative (no swing) stays as it is.
 * @param {number} kind @param {number} t
 */
export function knifeTrackTime(kind, t) {
  const v = meleeParams(kind);
  const b = meleeBaseParams(kind);
  if (v === b || !(t > 0)) return t;
  if (t <= v.strikeDelay) return t * (b.strikeDelay / v.strikeDelay);
  return b.strikeDelay + (t - v.strikeDelay) * ((b.swingTime - b.strikeDelay) / (v.swingTime - v.strikeDelay));
}
