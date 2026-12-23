// What makes the three difficulties and the twelve weapons play differently.
// Every number here was tuned against the measurement harness
// (server/bots/dev/harness.js, which prints its verdict against these): shots
// that hit somebody are 6-12 % of the shots fired for recruits, 12-22 % for
// regulars, 22-35 % for veterans, on every map; eight regulars in a team
// deathmatch make 6-14 kills a minute.

import { WEAPONS } from '../../shared/weapons.js';

const D = Math.PI / 180;

/**
 * @typedef {Object} Skill
 * @property {number} reaction        seconds an enemy close by, in the middle of the view, has to be in sight before it is noticed (senses.js)
 * @property {number} fovCos          cosine of half the field of view
 * @property {number} viewRange       metres beyond which nobody is noticed
 * @property {number} spotRange       metres at which picking a figure out takes two and a half reaction times (it grows with the square)
 * @property {number} aimFreq         natural frequency of the aim spring (rad/s): how fast the crosshair closes
 * @property {number} aimDamp         damping ratio (< 1 overshoots a flick)
 * @property {number} turnRate        hard cap on turn speed (rad/s)
 * @property {number} pursuit         0..1 how well the hand matches a moving target's speed (the rest is trailing behind it)
 * @property {number} aimNoise        radians of unsteadiness of the sights at rest (the angular part; aim.js)
 * @property {number} slop            metres of unsteadiness at the target (the part that does not shrink up close)
 * @property {number} noiseSpeed      extra unsteadiness per rad/s of target motion across the view
 * @property {number} noiseRange      extra unsteadiness, as a fraction, per 50 m of distance
 * @property {number} lag             seconds the bot's idea of a target trails the truth
 * @property {number} lead            0..1 how much of that lag it compensates by leading
 * @property {number} recoilComp      0..1 share of each recoil kick it pulls down at once
 * @property {number} trigger         fires when the crosshair is within this many target radii
 * @property {number} burstScale      burst length multiplier (> 1 sprays)
 * @property {number} pauseScale      pause between bursts multiplier
 * @property {number} tapScale        multiplier on the time between semi-auto shots
 * @property {number} headAim         chance to aim for the head when it can see it
 * @property {number} strafe          0..1 how much it moves in a gunfight
 * @property {number} crouch          chance to fight crouched at range
 * @property {number} coverHealth     seeks cover below this health
 * @property {number} coverUse        chance to actually break off for cover when it should
 * @property {number} grenade         chance to use a grenade when the moment is right
 * @property {number} memory          seconds a lost enemy is hunted
 * @property {number} hearing         0..1 chance to react to a sound it could hear
 * @property {number} flinch          radians its aim jumps when hit
 * @property {number} sprint          0..1 how readily it sprints between fights
 * @property {number} tacSprint       0..1 chance that a life's runs use the tactical sprint
 * @property {number} lowMiss         0..1 chance that the sights' unsteadiness, drifting above the aim point, goes below it instead (aim.js)
 * @property {number} triggerHigh     holds the trigger while the hand is more than this many target radii above the aim point (0 = never; gun.js)
 * @property {number} hurtDelay       seconds before a bot knows where a hit came from (senses.js), plus up to hurtDelayRand
 * @property {number} hurtDelayRand   seconds of spread on hurtDelay
 * @property {number} hurtError       radians either way the direction of a hit it did not see is off by, at most
 * @property {number} nadeSpot        0..1 chance that a frag in its view is noticed (grenade.js; a heard bounce always is)
 * @property {number} lean            0..1 chance per strafe leg to lean into the strafe in a fight (fight.js)
 * @property {number} slide           0..1 how readily it slides its sprinted approach into a fight (brain.js)
 */

/** @type {Record<'recruit'|'regular'|'veteran', Skill>} */
export const SKILLS = Object.freeze({
  recruit: Object.freeze({
    reaction: 0.52, fovCos: Math.cos(52 * D), viewRange: 60, spotRange: 24,
    aimFreq: 4.6, aimDamp: 0.9, turnRate: 3.4, pursuit: 0.35,
    aimNoise: 2.5 * D, slop: 0.5, noiseSpeed: 0.16, noiseRange: 0.55, lag: 0.3, lead: 0.2, recoilComp: 0.1,
    trigger: 2.4, burstScale: 1.9, pauseScale: 1.5, tapScale: 1.7, headAim: 0, lowMiss: 0.75, triggerHigh: 1,
    strafe: 0.35, crouch: 0.1, coverHealth: 22, coverUse: 0.3, grenade: 0.1, memory: 4, hearing: 0.45, flinch: 3.2 * D, sprint: 0.6, tacSprint: 0.3,
    hurtDelay: 0.3, hurtDelayRand: 0.2, hurtError: 30 * D, nadeSpot: 0.5, lean: 0, slide: 0,
  }),
  regular: Object.freeze({
    reaction: 0.34, fovCos: Math.cos(58 * D), viewRange: 80, spotRange: 32,
    aimFreq: 7.4, aimDamp: 0.72, turnRate: 5.6, pursuit: 0.7,
    aimNoise: 1.1 * D, slop: 0.27, noiseSpeed: 0.1, noiseRange: 0.4, lag: 0.19, lead: 0.5, recoilComp: 0.4,
    trigger: 1.5, burstScale: 1.15, pauseScale: 1.5, tapScale: 1.5, headAim: 0.08, lowMiss: 0, triggerHigh: 0,
    strafe: 0.7, crouch: 0.3, coverHealth: 38, coverUse: 0.8, grenade: 0.3, memory: 7, hearing: 0.75, flinch: 1.8 * D, sprint: 0.85, tacSprint: 0.6,
    hurtDelay: 0.12, hurtDelayRand: 0.1, hurtError: 12 * D, nadeSpot: 0.8, lean: 0.35, slide: 0.3,
  }),
  veteran: Object.freeze({
    reaction: 0.22, fovCos: Math.cos(64 * D), viewRange: 95, spotRange: 42,
    aimFreq: 10.5, aimDamp: 0.64, turnRate: 8.2, pursuit: 0.9,
    aimNoise: 0.54 * D, slop: 0.125, noiseSpeed: 0.055, noiseRange: 0.28, lag: 0.12, lead: 0.78, recoilComp: 0.7,
    trigger: 1.05, burstScale: 0.9, pauseScale: 0.85, tapScale: 1.0, headAim: 0.22, lowMiss: 0, triggerHigh: 0,
    strafe: 0.95, crouch: 0.45, coverHealth: 48, coverUse: 0.9, grenade: 0.5, memory: 10, hearing: 0.95, flinch: 0.9 * D, sprint: 1, tacSprint: 0.9,
    hurtDelay: 0.08, hurtDelayRand: 0.04, hurtError: 8 * D, nadeSpot: 1, lean: 0.65, slide: 0.6,
  }),
});

/** @param {string} difficulty @returns {Skill} */
export function getSkill(difficulty) {
  // An unknown tier is a caller bug (room settings are validated upstream): refuse
  // it rather than seating regulars under the name asked for (CRITIQUE 21.11).
  const skill = SKILLS[difficulty];
  if (!skill) throw new RangeError(`unknown bot difficulty: ${difficulty}`);
  return skill;
}

/**
 * How a weapon wants to be fought with.
 * @typedef {Object} WeaponRole
 * @property {number} near      closer than this the bot backs off (or draws its sidearm)
 * @property {number} ideal     the distance it tries to fight at
 * @property {number} far       beyond this it closes in instead of shooting
 * @property {number} adsFrom   aims down sights from this distance
 * @property {number[]} burst   rounds per burst at short / medium / long range (automatic weapons)
 * @property {number} hold      chance that its next errand is holding a vantage point
 * @property {number} push      chance that it is hunting toward the enemy side
 * @property {boolean} scoped   only shoots properly through the scope: stands still, waits for the sights
 * @property {number} sidearmBelow  switches to the secondary under this distance (0 = never by choice)
 */

/**
 * A weapon's role row with its distance fields bounded by the weapon's own table:
 * `ideal` never exceeds `rangeNear` (the full-damage band), `far` never exceeds
 * `rangeFar` or `maxRange`, and `near` stays inside `ideal`. A weapon whose
 * range shrinks in shared/weapons.js therefore drags its role with it; a weapon
 * whose range grows keeps the authored tactical preference. A launcher's
 * `rangeNear`/`rangeFar` are splash falloff, so its only bound is `maxRange`.
 * @param {import('../../shared/types.js').WeaponDef} def
 * @param {WeaponRole} tune the authored preferences
 * @returns {WeaponRole}
 */
export function deriveRole(def, tune) {
  const launcher = def.class === 'launcher';
  const ideal = Math.min(tune.ideal, launcher ? def.maxRange : def.rangeNear);
  const far = Math.max(ideal, Math.min(tune.far, def.maxRange, launcher ? def.maxRange : def.rangeFar));
  const near = Math.min(tune.near, ideal);
  return Object.freeze({
    near, ideal, far,
    adsFrom: tune.adsFrom,
    burst: tune.burst,
    hold: tune.hold,
    push: tune.push,
    scoped: tune.scoped,
    sidearmBelow: tune.sidearmBelow,
  });
}

/**
 * Authored tactical tuning; the distances pass through deriveRole at module load.
 * @type {Record<string, WeaponRole>}
 */
const ROLE_TUNING = Object.freeze({
  kr7: Object.freeze({ near: 3, ideal: 18, far: 55, adsFrom: 9, burst: [9, 5, 3], hold: 0.25, push: 0.5, scoped: false, sidearmBelow: 0 }),
  warden: Object.freeze({ near: 6, ideal: 30, far: 80, adsFrom: 7, burst: [2, 2, 1], hold: 0.45, push: 0.3, scoped: false, sidearmBelow: 0 }),
  vesper: Object.freeze({ near: 2, ideal: 9, far: 28, adsFrom: 11, burst: [12, 6, 4], hold: 0.1, push: 0.7, scoped: false, sidearmBelow: 0 }),
  // adsFrom 99 is beyond the Hammer-12's maxRange (60): the pump shotgun never aims down sights.
  hammer: Object.freeze({ near: 0, ideal: 5, far: 14, adsFrom: 99, burst: [1, 1, 1], hold: 0.08, push: 0.8, scoped: false, sidearmBelow: 0 }),
  longbow: Object.freeze({ near: 12, ideal: 45, far: 110, adsFrom: 0, burst: [1, 1, 1], hold: 0.75, push: 0.1, scoped: true, sidearmBelow: 10 }),
  meridian: Object.freeze({ near: 10, ideal: 42, far: 100, adsFrom: 3, burst: [1, 1, 1], hold: 0.62, push: 0.18, scoped: true, sidearmBelow: 8 }),
  bulwark: Object.freeze({ near: 5, ideal: 22, far: 60, adsFrom: 8, burst: [14, 8, 5], hold: 0.5, push: 0.3, scoped: false, sidearmBelow: 0 }),
  p9: Object.freeze({ near: 2, ideal: 9, far: 26, adsFrom: 10, burst: [3, 2, 1], hold: 0.15, push: 0.5, scoped: false, sidearmBelow: 0 }),
  // The Mantis is the P9's loud brother: the same reach, but it keeps firing while the trigger is
  // held, so it holds its ground less and pushes more than the service pistol does.
  mantis: Object.freeze({ near: 2, ideal: 10, far: 27, adsFrom: 10, burst: [8, 5, 3], hold: 0.12, push: 0.65, scoped: false, sidearmBelow: 0 }),
  judge: Object.freeze({ near: 2, ideal: 11, far: 30, adsFrom: 9, burst: [2, 1, 1], hold: 0.15, push: 0.5, scoped: false, sidearmBelow: 0 }),
  // The Cinder-12 fights like the pump (close, pushing) but it re-fires without a manual
  // cycle, so it holds its ground a little more and picks its fights a step further out.
  cinder: Object.freeze({ near: 0, ideal: 6, far: 16, adsFrom: 5, burst: [1, 1, 1], hold: 0.1, push: 0.72, scoped: false, sidearmBelow: 0 }),
  // Hydra (Graveyard pickup, never a bot's gun in PvP): fought at rifle distance with one
  // shot at a time and a long hold between rockets; it never pushes into its own splash.
  hydra: Object.freeze({ near: 8, ideal: 20, far: 45, adsFrom: 8, burst: [1, 1, 1], hold: 0.6, push: 0.15, scoped: false, sidearmBelow: 6 }),
});

/** @type {Record<string, WeaponRole>} */
export const ROLES = Object.freeze(
  Object.fromEntries(Object.entries(ROLE_TUNING).map(([id, tune]) => [id, deriveRole(WEAPONS[id], tune)])),
);

/** @param {string} weaponId @returns {WeaponRole} */
export function getRole(weaponId) {
  // The mirror of getSkill: an unrowed gun is a missing tune, not a rifle. Every
  // catalogue gun has a row (bots-roles.test.js); a new one must get its own
  // before any bot is fought with it (CRITIQUE 21.5 mirror).
  const role = ROLES[weaponId];
  if (!role) throw new RangeError(`unknown weapon role: ${weaponId}`);
  return role;
}
