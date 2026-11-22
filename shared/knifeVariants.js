// Training's knife variants (CONTRACT 9.3 "Knife variants"): three knives to flip between live with
// K in an offline session, so the owner can choose one by feel. Training only: the client is its own
// authority there (client/src/game/offline.js), so a variant may change the knife's timing, reach,
// lunge and damage as well as how it looks, sounds and kicks. Every online match plays variant A,
// the knife as it is: nothing on the server imports this file, the sim reads a variant only through
// meleeParams' override (shared/weapons.js setMeleeOverride), which stays null unless Training sets
// it, and none of this is hashed into BUILD_ID.
//
//   A Current  today's knife.
//   B Snappy   a quick slash: 0.06 s wind-up, a 0.42 s repeat, a 0.6 m lunge onto a body within 2.6 m
//              in the cone, a 70 ms hit-stop, a low thump under the hit, a hard flinch, more blood, a
//              bigger kick on a hit than on a miss.
//   C Heavy    A's slash; the stab is a deliberate heavy blow: a 0.36 s wind-up, a 1.2 m lunge, 150
//              from the side or behind, 75 from the front (two to kill), a 90 ms hit-stop, a deep
//              thump, the hardest flinch.
//
// The numbers of an attack keep the shape of MELEE.slash / MELEE.stab. A variant's swing keeps the
// knife's own follow-through (swingTime - strikeDelay), so the drawn swing (knifeTrackTime) only
// runs its wind-up faster or slower and a hit-stop lasts what it says.

import { MELEE_KIND, DT } from './constants.js';
import { MELEE, setMeleeOverride, meleeParams, meleeBaseParams } from './weapons.js';
import { meleeDamage } from './ballistics.js';
import { detSinCos } from './math.js';

const _sc = [0, 0];

function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
}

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
 * @property {{slash?: number, stab?: number}} frontDamage  damage of a hit the victim sees coming (it faces the attacker within FRONT_ANGLE)
 * @property {{slash?: KnifeFeel, stab?: KnifeFeel}} feel
 */

/** A victim that faces its attacker within this angle either way takes a variant's front damage. */
export const FRONT_ANGLE = 60 * (Math.PI / 180);
const FRONT_COS = 0.5;

const SNAPPY_FEEL = { hitStopMs: 70, kick: 1.9, missKick: 0.35, flinch: 4, puffs: 2, fleshRate: 0.9, thumpGain: 0.55, thumpRate: 0.8 };

/** @type {ReadonlyArray<KnifeVariant>} */
export const KNIFE_VARIANTS = deepFreeze([
  { id: 'A', name: 'Current', attacks: {}, lunge: {}, frontDamage: {}, feel: {} },
  {
    id: 'B',
    name: 'Snappy',
    attacks: { slash: { ...MELEE.slash, strikeDelay: 0.06, cooldown: 0.42, swingTime: 0.34 } },
    lunge: { slash: { dist: 0.6, time: 0.1, range: 2.6, always: false } },
    frontDamage: {},
    // Its whoosh runs faster too: the cut peaks with the 0.06 s strike, not the knife's 0.10.
    feel: { slash: { ...SNAPPY_FEEL, swingRate: 1.35 }, stab: { ...SNAPPY_FEEL } },
  },
  {
    id: 'C',
    name: 'Heavy',
    attacks: { stab: { ...MELEE.stab, damage: 150, strikeDelay: 0.36, cooldown: 1.1, swingTime: 0.8 } },
    lunge: { stab: { dist: 1.2, time: 0.16, range: 3.6, always: true } },
    frontDamage: { stab: 75 },
    feel: { stab: { hitStopMs: 90, kick: 2.6, missKick: 0.6, flinch: 6, puffs: 3, fleshRate: 0.75, thumpGain: 0.8, thumpRate: 0.62 } },
  },
]);

/** The override each variant puts on meleeParams, by MELEE_KIND (null: the knife's own). */
const OVERRIDES = KNIFE_VARIANTS.map((v) => (v.attacks.slash || v.attacks.stab ? Object.freeze([null, v.attacks.slash || null, v.attacks.stab || null]) : null));

let active = 0;

/** The variant Training has on (A everywhere else). */
export function knifeVariant() {
  return KNIFE_VARIANTS[active];
}
export function knifeVariantIndex() {
  return active;
}
/** "A Current": what the K toast and the practice tally call it. */
export function knifeVariantLabel(v = KNIFE_VARIANTS[active]) {
  return `${v.id} ${v.name}`;
}

/**
 * Training only (client/src/game/offline.js): put variant `index` on, its attacks into meleeParams.
 * Anything out of range is A.
 * @param {number} index
 */
export function setKnifeVariant(index) {
  active = Number.isInteger(index) && index >= 0 && index < KNIFE_VARIANTS.length ? index : 0;
  setMeleeOverride(OVERRIDES[active]);
}

/** The attack name a variant's tables use for a MELEE_KIND; the quick melee (V) is never a variant's. */
function kindKey(kind) {
  return kind === MELEE_KIND.SLASH ? 'slash' : kind === MELEE_KIND.STAB ? 'stab' : '';
}
/** @returns {KnifeFeel|null} the active variant's feel of an attack kind, null: the knife's own */
export function knifeFeel(kind) {
  const k = kindKey(kind);
  return (k && KNIFE_VARIANTS[active].feel[k]) || null;
}
/** @returns {KnifeLunge|null} the active variant's lunge for an attack kind */
export function knifeLunge(kind) {
  const k = kindKey(kind);
  return (k && KNIFE_VARIANTS[active].lunge[k]) || null;
}

/**
 * Damage of one knife hit under the active variant: the knife's own rule (meleeDamage: the kind's
 * damage, any back-stab lethal) unless the variant names a front damage for the kind and the victim
 * faces the attacker (within FRONT_ANGLE): then that.
 * @param {number} kind @param {number} ax @param {number} az attacker
 * @param {number} vx @param {number} vz victim @param {number} victimYaw
 */
export function knifeVariantDamage(kind, ax, az, vx, vz, victimYaw) {
  const k = kindKey(kind);
  const front = k ? KNIFE_VARIANTS[active].frontDamage[k] : undefined;
  if (front !== undefined) {
    const wx = ax - vx;
    const wz = az - vz;
    const d = Math.sqrt(wx * wx + wz * wz);
    // The victim's own facing: forward is (-sin yaw, -cos yaw) (detSinCos, as isBackstab).
    detSinCos(victimYaw, _sc);
    if (d > 1e-6 && (wx * -_sc[0] + wz * -_sc[1]) / d >= FRONT_COS) return front;
  }
  return meleeDamage(kind, ax, az, vx, vz, victimYaw);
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

/** Ticks from an attack's start to its strike tick (weaponSim: meleeTimer crosses cooldown - strikeDelay). */
export function strikeTicks(attack) {
  return Math.max(1, Math.ceil(attack.strikeDelay / DT - 1e-6));
}

/**
 * The lunge as fixed steps: on which ticks after the attack's start it moves, and the fraction of
 * its distance each moves. It ends on the tick before the strike (so the strike, and the client's
 * guess of it, meet the body from where the lunge put the attacker), lasts `time` (at most the whole
 * wind-up), and eases out: fast off the mark, settling onto the target.
 * @param {KnifeLunge} lunge @param {import('./types.js').MeleeAttackDef} attack
 * @returns {{first: number, steps: number[]}} `steps[i]` is moved on tick `first + i`
 */
export function lungeSchedule(lunge, attack) {
  const strike = strikeTicks(attack);
  const n = Math.max(1, Math.min(strike, Math.round(lunge.time / DT)));
  const ease = (u) => 1 - (1 - u) * (1 - u);
  const steps = [];
  for (let i = 0; i < n; i++) steps.push(ease((i + 1) / n) - ease(i / n));
  return { first: strike - n, steps };
}
