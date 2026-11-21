// The mix table and every piece of pure mixing logic: bus routing and volume
// settings, per-category levels, distance attenuation, air absorption, the
// distant-report rule, occlusion, muffling, voice stealing and the foley
// timelines derived from the weapon definitions. No Web Audio in this file:
// the engine applies what these functions decide, and the unit tests pin them.

import { getSurface, getSurfaceByIndex, isSurfaceId } from '../../../shared/materials.js';
import { WEAPONS } from '../../../shared/weapons.js';
// (mech.js reads KNIFE_STAB_THRUST from this module only inside its builders, so the cycle is safe.)
import { accentOf } from './synth/mech.js';

export const SPEED_OF_SOUND = 343;
/** Beyond this, gunfire is heard as a delayed, dull report (CONTRACT 9.11). */
export const DISTANT_REPORT_M = 60;
export const MAX_VOICES = 32;
/** One-shot strips (the rest of the 32 are loop strips: beds, emitters, music). */
export const ONE_SHOT_VOICES = 24;
export const HRTF_VOICES = 10;
export const LOOP_VOICES = MAX_VOICES - ONE_SHOT_VOICES;

export const BUSES = Object.freeze(['weapons', 'foley', 'impacts', 'ambience', 'ui', 'music']);
/** Which Settings volume key scales each bus. */
export const BUS_VOLUME_KEY = Object.freeze({
  weapons: 'volEffects', foley: 'volEffects', impacts: 'volEffects', ambience: 'volAmbience', music: 'volMusic', ui: 'volUi',
});
/** Buses that the master muffle (flash, low health, shell shock) does not touch. */
export const UNMUFFLED_BUSES = Object.freeze(['ui', 'music']);
/**
 * Where each bus joins the master chain: `world` through the muffle filter
 * into the compressor, `pre` straight into the compressor, `direct` after
 * the dynamics (never ducked by gunfire). `body` is the player's own body
 * (heartbeat, tinnitus, hits taken): effects volume, never muffled.
 */
export const BUS_PATH = Object.freeze({
  weapons: 'world', foley: 'world', impacts: 'world', ambience: 'world', music: 'pre', body: 'pre', ui: 'direct',
});

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Slider position 0..1 -> linear gain (a square law: half way is about -12 dB). */
export function sliderGain(v) {
  const c = clamp01(Number(v) || 0);
  return c * c;
}

/** Linear gain of one bus for the given settings object. */
export function busVolume(bus, settings) {
  const key = BUS_VOLUME_KEY[bus];
  return key ? sliderGain(settings?.[key] ?? 1) : 1;
}

/** Linear master gain: `muted` wins, a hidden tab is ducked to silence. */
export function masterVolume(settings, hidden = false) {
  if (!settings || settings.muted || hidden) return 0;
  return sliderGain(settings.volMaster ?? 0.8);
}

/**
 * @typedef {Object} Category  how one family of sounds sits in the mix
 * @property {string} bus
 * @property {number} gain     linear level at the reference distance
 * @property {number} ref      metres inside which there is no attenuation
 * @property {number} max      metres at which the sound is gone
 * @property {number} rolloff  1 = inverse distance, lower carries further
 * @property {number} send     reverb send 0..1
 * @property {number} prio     0..10; higher survives voice stealing longer
 * @property {number} pitchVar per-play playback-rate jitter (± fraction)
 * @property {number} gainVar  per-play level jitter (± fraction)
 * @property {number} air      air-absorption strength (0: none)
 */

/** @type {Record<string, Category>} */
export const CATEGORY = Object.freeze({
  // a shot's reverb send is its tail: the engine's reverb is the one sustained voice every round feeds
  shot: { bus: 'weapons', gain: 0.8, ref: 8, max: 120, rolloff: 0.45, send: 0.62, prio: 9, pitchVar: 0.018, gainVar: 0.07, air: 1 },
  distant: { bus: 'weapons', gain: 0.3, ref: 60, max: 420, rolloff: 0.8, send: 0.5, prio: 3, pitchVar: 0.04, gainVar: 0.12, air: 0.25 },
  mech: { bus: 'foley', gain: 0.28, ref: 1.5, max: 22, rolloff: 1.2, send: 0.1, prio: 5, pitchVar: 0.025, gainVar: 0.1, air: 1 },
  step: { bus: 'foley', gain: 0.3, ref: 3, max: 32, rolloff: 0.7, send: 0.12, prio: 4, pitchVar: 0.05, gainVar: 0.14, air: 1 },
  land: { bus: 'foley', gain: 0.35, ref: 3, max: 32, rolloff: 0.7, send: 0.12, prio: 5, pitchVar: 0.04, gainVar: 0.1, air: 1 },
  foley: { bus: 'foley', gain: 0.35, ref: 2, max: 25, rolloff: 1.1, send: 0.1, prio: 3, pitchVar: 0.05, gainVar: 0.12, air: 1 },
  impact: { bus: 'impacts', gain: 0.4, ref: 2.5, max: 55, rolloff: 1, send: 0.14, prio: 3, pitchVar: 0.07, gainVar: 0.18, air: 1 },
  crack: { bus: 'impacts', gain: 0.6, ref: 2.5, max: 40, rolloff: 0.6, send: 0.1, prio: 8, pitchVar: 0.06, gainVar: 0.12, air: 0.3 },
  shell: { bus: 'foley', gain: 0.3, ref: 1.5, max: 16, rolloff: 1.2, send: 0.1, prio: 1, pitchVar: 0.06, gainVar: 0.2, air: 1 },
  bounce: { bus: 'impacts', gain: 0.5, ref: 2, max: 35, rolloff: 1, send: 0.14, prio: 6, pitchVar: 0.05, gainVar: 0.1, air: 1 },
  explosion: { bus: 'weapons', gain: 1.25, ref: 9, max: 130, rolloff: 0.8, send: 0.2, prio: 10, pitchVar: 0.03, gainVar: 0.04, air: 1 },
  explosion_far: { bus: 'weapons', gain: 1.0, ref: 50, max: 450, rolloff: 1, send: 0.1, prio: 6, pitchVar: 0.05, gainVar: 0.1, air: 0.25 },
  smoke: { bus: 'impacts', gain: 0.4, ref: 3, max: 40, rolloff: 1, send: 0.1, prio: 4, pitchVar: 0.03, gainVar: 0.05, air: 1 },
  body: { bus: 'body', gain: 0.5, ref: 1, max: 1, rolloff: 1, send: 0, prio: 9, pitchVar: 0.02, gainVar: 0.05, air: 0 },
  // the shooter's own round through the stock (body bus): it matters on its first frames only, so in a full mix
  // it takes only a free strip or a casing's, and any higher priority that would otherwise be dropped preempts it
  punch: { bus: 'body', gain: 0.5, ref: 1, max: 1, rolloff: 1, send: 0, prio: 2, pitchVar: 0.02, gainVar: 0.05, air: 0 },
  ui: { bus: 'ui', gain: 1, ref: 1, max: 1, rolloff: 1, send: 0, prio: 8, pitchVar: 0.01, gainVar: 0.03, air: 0 },
  feedback: { bus: 'ui', gain: 1, ref: 1, max: 1, rolloff: 1, send: 0, prio: 10, pitchVar: 0.02, gainVar: 0.04, air: 0 },
  // gameplay information (countdown, announcements, recon sweep, medals): interface volume, not music
  alert: { bus: 'ui', gain: 0.78, ref: 1, max: 1, rolloff: 1, send: 0, prio: 9, pitchVar: 0, gainVar: 0, air: 0 },
  // mood (match start, victory, defeat, death): music volume
  sting: { bus: 'music', gain: 1, ref: 1, max: 1, rolloff: 1, send: 0, prio: 9, pitchVar: 0, gainVar: 0, air: 0 },
  music: { bus: 'music', gain: 0.55, ref: 1, max: 1, rolloff: 1, send: 0, prio: 10, pitchVar: 0, gainVar: 0, air: 0 },
  bed: { bus: 'ambience', gain: 0.7, ref: 1, max: 1, rolloff: 1, send: 0, prio: 10, pitchVar: 0, gainVar: 0, air: 0 },
  ambient: { bus: 'ambience', gain: 0.55, ref: 60, max: 1000, rolloff: 0.35, send: 0.05, prio: 1, pitchVar: 0.06, gainVar: 0.2, air: 0 },
  emitter: { bus: 'ambience', gain: 0.6, ref: 2.5, max: 28, rolloff: 1.1, send: 0.1, prio: 10, pitchVar: 0, gainVar: 0, air: 1 },
});

/**
 * Playback level of each weapon sound class. Every shot buffer is rendered to
 * the same peak, but a long rifle's report carries far more energy under
 * that peak than a pistol's pop, so these are set from the measured loudness
 * of the renders (energy with the ear's weighting, tests/audio-synth): the
 * sniper on top, the shotgun half a decibel under it, battle rifle, LMG and
 * revolver 2 to 2.5 dB, the assault rifle 3.5 dB, the SMG 6 and the pistol
 * 7.5 dB under.
 */
export const WEAPON_LEVEL = Object.freeze({
  sniper: 0.65, shotgun: 0.5, br: 0.57, lmg: 0.53, revolver: 0.56, ar: 0.65, smg: 0.57, pistol: 0.5,
});

/**
 * How much of the place a weapon class wakes: a multiplier on the shot's
 * reverb send. A long rifle rolls around the valley; a pistol barely does.
 */
export const WEAPON_TAIL = Object.freeze({
  sniper: 1.3, shotgun: 1.15, br: 1.1, lmg: 1.05, revolver: 1.05, ar: 1, smg: 0.8, pistol: 0.75,
});

/**
 * Level of the shooter's own round felt through the stock (`punch:<class>`, synth/body.js), on the body bus
 * with every local shot: the first-person low layer a shot heard from outside does not have. The long rifle
 * and the shotgun hit the shoulder hardest, a pistol least.
 */
export const PUNCH_LEVEL = Object.freeze({
  sniper: 1.2, shotgun: 1.15, br: 1, lmg: 0.95, revolver: 0.95, ar: 0.85, smg: 0.5, pistol: 0.45,
});

/**
 * The ids a match start asks the bank for ahead of everything: each loadout gun's shot and its punch.
 * @param {{primary?: string, secondary?: string}|null|undefined} loadout
 * @returns {string[]}
 */
export function loadoutSounds(loadout) {
  const out = [];
  if (!loadout) return out;
  for (const id of [loadout.primary, loadout.secondary]) {
    const def = id ? WEAPONS[id] : null;
    if (def) out.push(`shot:${id}`, `punch:${def.soundClass}`);
  }
  return out;
}

/** Seconds over which a shooter's recent rounds are remembered by tailFeed. */
export const TAIL_MEMORY = 0.5;
/**
 * Sustained fire: every round feeds the one reverb tail, and the tail of a
 * burst must sit where a single shot's does instead of piling up. Returns
 * the factor on the reverb send for a round fired when the shooter's recent
 * rounds add up to `heat` (1 per round, forgotten with TAIL_MEMORY).
 */
export function tailFeed(heat) {
  return 1 / (1 + 0.08 * (heat > 0 ? heat : 0));
}

/** How much further than an assault rifle a weapon class carries (scales ref / max). */
export const WEAPON_REACH = Object.freeze({
  sniper: 1.35, shotgun: 1.05, br: 1.15, lmg: 1.15, revolver: 1, ar: 1, smg: 0.8, pistol: 0.75,
});

/**
 * Distance attenuation: flat inside `ref`, inverse-distance beyond it, and a
 * smooth fade to exactly zero over the last quarter before `max`.
 */
export function distanceGain(d, ref, max, rolloff = 1) {
  if (!(d > ref)) return 1;
  if (d >= max) return 0;
  const inv = ref / (ref + rolloff * (d - ref));
  return inv * (1 - smooth(max * 0.75, max, d));
}

/**
 * Air absorption as a low-pass cutoff: open (22 kHz) up close, about 10 kHz
 * at 30 m, 5 kHz at 60 m, under 3 kHz at 100 m. `strength` 0 disables it.
 */
export function airAbsorptionHz(d, strength = 1) {
  if (!(d > 0) || strength <= 0) return 22000;
  const hz = 22000 / (1 + Math.pow(d / 28, 1.5) * strength);
  return hz < 600 ? 600 : hz;
}

/**
 * Gunfire by distance: the close layer (crack and body) and the far layer
 * (the dull report, late by distance / speed of sound). Around the threshold
 * both are heard: the crack first, then the report.
 * @param {number} d metres
 * @param {{near: number, far: number, delay: number}} out
 */
export function gunfireLayers(d, out) {
  out.near = 1 - smooth(DISTANT_REPORT_M, DISTANT_REPORT_M + 25, d);
  out.far = d > DISTANT_REPORT_M ? 0.35 + 0.65 * smooth(DISTANT_REPORT_M, DISTANT_REPORT_M + 20, d) : 0;
  out.delay = d > DISTANT_REPORT_M ? d / SPEED_OF_SOUND : 0;
  return out;
}

/**
 * Explosions are always late by distance / speed of sound; the close blast
 * gives way to the far boom between 35 and 70 m.
 * @param {{near: number, far: number, delay: number}} out
 */
export function explosionLayers(d, out) {
  out.near = 1 - smooth(35, 70, d);
  out.far = smooth(30, 60, d);
  out.delay = d > 0 ? d / SPEED_OF_SOUND : 0;
  return out;
}

/** A source behind a wall: quieter and duller. Returns the gain; `out.hz` caps the low-pass. */
export const OCCLUSION_GAIN = 0.5;
export const OCCLUSION_HZ = 1700;

/** Master muffle amount 0 (open) .. 1 (closed) -> low-pass cutoff in Hz. */
export function muffleHz(amount) {
  const a = clamp01(amount);
  return 20000 * Math.pow(320 / 20000, a);
}

export const LOW_HEALTH = 35;
/** Muffle caused by low health alone: 0 at 35 hp and above, 0.5 at 1 hp. */
export function healthMuffle(hp) {
  if (!(hp > 0) || hp >= LOW_HEALTH) return 0;
  return 0.5 * (1 - hp / LOW_HEALTH);
}
/** Heartbeat level 0..1 and seconds between beats for a health value. */
export function heartbeat(hp, out) {
  if (!(hp > 0) || hp >= LOW_HEALTH) {
    out.gain = 0;
    out.interval = 1;
    return out;
  }
  const k = 1 - hp / LOW_HEALTH;
  out.gain = 0.35 + 0.65 * Math.pow(k, 0.7);
  out.interval = 1.02 - 0.42 * k;
  return out;
}

/** Breathing is heard below this much stamina (CONTRACT 5.2 rule 13). */
export const BREATH_FROM = 0.35;
/**
 * Breath level 0..1 and seconds between breaths for a stamina value: none from BREATH_FROM up
 * (or for a missing pool), louder and quicker as the pool empties.
 * @param {number} stamina 0..1 @param {{gain: number, interval: number}} out
 */
export function breathing(stamina, out) {
  if (!(stamina < BREATH_FROM)) {
    out.gain = 0;
    out.interval = 1.6;
    return out;
  }
  const k = 1 - Math.max(0, stamina) / BREATH_FROM;
  out.gain = 0.3 + 0.6 * k;
  out.interval = 1.5 - 0.65 * k;
  return out;
}

/**
 * Shell shock from a close frag: muffle amount and seconds, or 0 beyond 10 m.
 * @param {{amount: number, seconds: number}} out
 */
export function shellShock(distance, out) {
  const k = 1 - smooth(2.5, 10, distance);
  out.amount = 0.85 * k;
  out.seconds = k > 0 ? 1.2 + 2.6 * k : 0;
  return out;
}

/** A sound's fall table: for each of FALL_STEPS thresholds FALL_STEP_DB apart, the time after which it stays below it. */
export const FALL_STEPS = 10;
export const FALL_STEP_DB = 6;
/** Below this linear level (about -54 dBFS before the master volume) a sound is not heard at all. */
export const HEARD_FLOOR = 0.002;
/** Nor is it heard more than 34 dB under the loudest voice sounding when it starts ... */
export const MASK_RATIO = 0.02;
/** ... unless more than this many seconds of it would be heard again once that voice is over. */
export const MASK_SPILL = 0.25;

/** Seconds until a sound with fall table `fall`, played at `gain`, has fallen below `floor` for good. 0 = never within the table. */
function fallsBelow(fall, gain, floor) {
  if (gain <= floor) return 0.02;
  // the threshold floor / gain, rounded down to the next step (the later time)
  const k = Math.ceil((20 * Math.log10(gain / floor)) / FALL_STEP_DB);
  return k >= FALL_STEPS ? 0 : fall[k] + 0.01;
}

/**
 * Seconds for which a sound is heard: until it has fallen below the floor of
 * hearing, or below what the loudest voice of the moment masks. A far impact
 * under gunfire needs its strip for a few tens of milliseconds, not for its
 * whole buffer. Masking only counts while the masking voice lasts: a long
 * sound that would re-emerge after it (a smoke hiss under a blast, a distant
 * report under a shot) is left alone. 0 means all of it.
 * @param {ArrayLike<number>|null} fall  the sound's fall table (seconds per threshold), or null
 * @param {number} gain     linear gain it is played at
 * @param {number} loudest  estimated level of the loudest other voice
 * @param {number} [loudestLeft] seconds that voice still lasts
 */
export function heardSeconds(fall, gain, loudest, loudestLeft = Infinity) {
  if (!fall || !(gain > 0)) return 0;
  const quiet = fallsBelow(fall, gain, HEARD_FLOOR);
  const mask = (loudest > 0 ? loudest : 0) * MASK_RATIO;
  if (mask <= HEARD_FLOOR) return quiet;
  const masked = fallsBelow(fall, gain, mask);
  if (masked === 0 || masked > loudestLeft) return quiet;
  const end = quiet > 0 ? quiet : Infinity;
  return end - loudestLeft > MASK_SPILL ? quiet : masked;
}

/**
 * Voice stealing: the index of the voice to take for a new sound, or -1 when
 * the new sound itself is the least important thing and should be dropped.
 * A free voice always wins; otherwise the quietest voice whose priority is
 * not above the newcomer's (ties: the one that ends first). Where that voice
 * is of the newcomer's own priority and louder than it (which would drop the
 * newcomer), the quietest voice of a lower priority is taken instead, however
 * loud: a faint footstep or a reload click is never lost while a punch, a
 * casing or an impact holds a strip.
 * @param {ArrayLike<{active: boolean, level: number, prio: number, endTime: number}>} voices
 * @param {number} level  estimated loudness of the new sound
 * @param {number} prio   its priority
 * @param {number} [from] first index to consider
 * @param {number} [to]   one past the last index
 */
export function pickVoice(voices, level, prio, from = 0, to = voices.length) {
  let best = -1;
  let bestLevel = Infinity;
  let bestEnd = Infinity;
  for (let i = from; i < to; i++) {
    const v = voices[i];
    if (!v.active) return i;
    if (v.prio > prio) continue;
    if (v.level < bestLevel || (v.level === bestLevel && v.endTime < bestEnd)) {
      best = i;
      bestLevel = v.level;
      bestEnd = v.endTime;
    }
  }
  if (best < 0) return -1;
  // Equal priority: only steal something quieter than the newcomer; else preempt a lower priority.
  if (voices[best].prio === prio && bestLevel > level) {
    let lower = -1;
    let lowerLevel = Infinity;
    let lowerEnd = Infinity;
    for (let i = from; i < to; i++) {
      const v = voices[i];
      if (v.prio >= prio) continue;
      if (v.level < lowerLevel || (v.level === lowerLevel && v.endTime < lowerEnd)) {
        lower = i;
        lowerLevel = v.level;
        lowerEnd = v.endTime;
      }
    }
    return lower;
  }
  return best;
}

// --------------------------------------------------------- surfaces ----

/** Footstep class of a surface id (unknown ids: concrete). */
export function footstepClass(surfaceId) {
  return getSurface(surfaceId)?.footstep || 'concrete';
}
/** Impact class of a surface wire index. */
export function impactClassByIndex(index) {
  return getSurfaceByIndex(index)?.impact || 'stone';
}
/** The four kinds of ground a casing or a grenade can land on. */
export function groundKind(footstep) {
  if (footstep === 'metal') return 'metal';
  if (footstep === 'wood') return 'wood';
  if (footstep === 'concrete' || footstep === 'tile') return 'hard';
  return 'soft';
}
export function groundKindOfSurface(surfaceId) {
  return groundKind(footstepClass(surfaceId));
}

/**
 * The knife meeting the world (EV.MELEE `surface`): which of its three hit sounds, by the impact
 * class of the surface, and how it is played (`gain`, `rate` multipliers). Steel rings; glass
 * takes the steel's clank smaller and higher. Stone, brick, asphalt, tile and plaster grit (plaster
 * a little softer). Wood thocks; dirt, gravel, sand, rubber, fabric and sandbags take the wood's
 * thock deader and quieter: something soft gives under the blade and nothing rings.
 */
export const KNIFE_IMPACT = Object.freeze({
  metal: Object.freeze({ id: 'knife:metal', gain: 1, rate: 1 }),
  glass: Object.freeze({ id: 'knife:metal', gain: 0.75, rate: 1.3 }),
  stone: Object.freeze({ id: 'knife:concrete', gain: 1, rate: 1 }),
  plaster: Object.freeze({ id: 'knife:concrete', gain: 0.85, rate: 0.9 }),
  wood: Object.freeze({ id: 'knife:wood', gain: 1, rate: 1 }),
  dirt: Object.freeze({ id: 'knife:wood', gain: 0.8, rate: 0.82 }),
  sand: Object.freeze({ id: 'knife:wood', gain: 0.7, rate: 0.74 }),
  rubber: Object.freeze({ id: 'knife:wood', gain: 0.8, rate: 0.86 }),
  soft: Object.freeze({ id: 'knife:wood', gain: 0.75, rate: 0.78 }),
});
/** A surface this client does not know (not a SurfaceId): the generic blade on something hard. */
const KNIFE_IMPACT_UNKNOWN = Object.freeze({ id: 'knife:world', gain: 1, rate: 1 });

/**
 * @param {string|undefined} surfaceId EV.MELEE `surface` of a world hit
 * @returns {{id: string, gain: number, rate: number}}
 */
export function knifeImpact(surfaceId) {
  if (!isSurfaceId(surfaceId)) return KNIFE_IMPACT_UNKNOWN;
  return KNIFE_IMPACT[getSurface(surfaceId).impact] || KNIFE_IMPACT.stone;
}

/**
 * Seconds into `knife:stab` at which its thrust peaks. The sound is compact so that another
 * player's stab, heard from its strike, lands with its hit; the local one is held through the
 * wind-up and starts this long before the strike (wiring.js).
 */
export const KNIFE_STAB_THRUST = 0.075;
/**
 * Seconds into `knife:swing` at which it is loudest (the cut). A miss's airy tail takes over from
 * there, so that it follows the swing instead of hiding under its peak (wiring.js).
 */
export const KNIFE_SWING_CUT = 0.14;

/** Level and playback rate of a footstep by movement kind. */
export const STEP_KIND = Object.freeze({
  walk: { gain: 0.8, rate: 1 },
  sprint: { gain: 1.15, rate: 1.06 },
  crouch: { gain: 0.36, rate: 0.9 },
});

// ----------------------------------------------------------- weapons ----

/**
 * @typedef {Object} FoleyCue
 * @property {number} t      seconds from the start of the reload
 * @property {string} id     sound id
 * @property {number} gain   0..1
 * @property {'pre'|'insert'|'post'} phase  before the ammo-in point, at it, or after it
 * @property {string} beat   the first-person beat its hit lands on ('' for none)
 */

/**
 * Each gun's reload foley, keyed by the first-person beats it lands on. The beats are the
 * view's (view/reloadPlans.js `beats`, view/reloadsHand.js `cylinderBeats`): the audio module
 * may not import the view (CONTRACT I4), so this table keeps its own copy as shares of A (the
 * insert time) and D (the time after it), and tests/audio-mix.test.js holds the two together.
 * Rows: [sound id, beat id, share of A, share of D, phase], in the order of the reload.
 */
const RELOAD_KINDS = {
  rifle: { tactical: [['mag_out:rifle', 'mag_out', 0.25, 0, 'pre'], ['mag_in:rifle', 'mag_in', 1, 0, 'insert']], empty: [['release:rifle', 'release', 1, 0.41, 'post']] },
  marksman: { tactical: [['mag_out:rifle', 'mag_out', 0.3, 0, 'pre'], ['mag_in:rifle', 'mag_in', 1, 0, 'insert']], empty: [['charge:rifle', 'charge', 1, 0.56, 'post']] },
  smg: { tactical: [['mag_out:smg', 'mag_out', 0.2, 0, 'pre'], ['mag_in:smg', 'mag_in', 1, 0, 'insert']], empty: [['charge:smg', 'charge', 1, 0.43, 'post']] },
  // The bolt gun opens its bolt before the magazine comes out on an empty reload, so its magazine leaves later.
  bolt: {
    tactical: [['mag_out:bolt', 'mag_out', 0.25, 0, 'pre'], ['mag_in:bolt', 'mag_in', 1, 0, 'insert']],
    empty: [['bolt:open', 'bolt_open', 0.26, 0, 'pre'], ['mag_out:bolt', 'mag_out', 0.44, 0, 'pre'], ['mag_in:bolt', 'mag_in', 1, 0, 'insert'], ['bolt:close', 'bolt_close', 1, 0.3, 'post']],
  },
  box: {
    tactical: [
      ['belt:open', 'cover_open', 0.2, 0, 'pre'], ['belt:box_off', 'mag_out', 0.36, 0, 'pre'], ['belt:box_on', 'mag_in', 1, 0, 'insert'],
      ['belt:lay', 'belt_lay', 1, 0.18, 'post'], ['belt:close', 'cover_close', 1, 0.38, 'post'],
    ],
    empty: [['charge:lmg', 'charge', 1, 0.66, 'post']],
  },
  pistol: { tactical: [['mag_out:pistol', 'mag_out', 0.09, 0, 'pre'], ['mag_in:pistol', 'mag_in', 1, 0, 'insert']], empty: [['release:pistol', 'release', 1, 0.41, 'post']] },
  cylinder: {
    tactical: [
      ['cyl:open', 'cyl_open', 0.38 / 1.9, 0, 'pre'], ['cyl:eject', 'cyl_eject', 0.65 / 1.9, 0, 'pre'], ['cyl:load', 'cyl_load', 1, 0, 'insert'],
      ['cyl:close', 'cyl_close', 1, 0.4 / 0.7, 'post'],
    ],
    empty: [],
  },
};
/** Which row set a gun uses: by id, else by its reload style (the view's reloadKind, mirrored). */
const RELOAD_KIND_BY_ID = { kr7: 'rifle', warden: 'marksman', vesper: 'smg', longbow: 'bolt', bulwark: 'box', p9: 'pistol', judge: 'cylinder' };
const RELOAD_KIND_BY_STYLE = { mag_rifle: 'rifle', mag_smg: 'smg', mag_bolt: 'bolt', belt_box: 'box', mag_pistol: 'pistol', cylinder: 'cylinder' };
/** The rack's forward slam in a shell gun's close, as a share of reloadEndEmptyTime (view/reloadsHand.js RACK). */
const RACK_SLAM = 0.8;

/**
 * Seconds from the start of an empty shell reload's close (SHELL_END) to the start of the pump
 * cue: its slam lands on the rack's.
 * @param {import('../../../shared/types.js').WeaponDef} def
 */
export function pumpDelay(def) {
  return Math.max(0, RACK_SLAM * def.reloadEndEmptyTime - accentOf('cycle:pump'));
}

/**
 * Reload foley for a weapon as a timeline (CONTRACT 9.8: magazine out before
 * `reloadAmmoAt`, seated exactly at it, bolt / charging handle between the
 * ammo-in point and the end of an empty reload). Each sound starts so that its
 * hit (`accentOf`) lands on the first-person beat it belongs to. A remote
 * reload plays all of it; the local player gets the `pre` cues on `start`, the
 * `insert` cue exactly on the event, and the `post` cues relative to that.
 * @param {import('../../../shared/types.js').WeaponDef} def
 * @param {boolean} empty
 * @param {number} [shells] shell reloads: how many shells to assume (remote)
 * @returns {FoleyCue[]}
 */
export function reloadTimeline(def, empty, shells = 0) {
  /** @type {FoleyCue[]} */
  const cues = [];
  const cue = (t, id, gain, phase, beat) => cues.push({ t, id, gain, phase, beat });
  cue(0.02, 'gear', 0.8, 'pre', '');
  if (def.reloadType === 'shell') {
    const count = shells > 0 ? shells : empty ? def.magSize : 3;
    for (let i = 0; i < count; i++) cue(def.reloadStartTime + i * def.shellTime + def.shellAmmoAt, 'shell_insert', 1, 'insert', '');
    if (empty) cue(def.reloadStartTime + count * def.shellTime + pumpDelay(def), 'cycle:pump', 0.9, 'post', 'pump');
    return cues;
  }
  const A = empty ? def.reloadEmptyAmmoAt : def.reloadAmmoAt;
  const D = Math.max(0, (empty ? def.reloadEmptyTime : def.reloadTime) - A);
  const kind = RELOAD_KINDS[RELOAD_KIND_BY_ID[def.id] || RELOAD_KIND_BY_STYLE[def.reloadStyle] || 'rifle'];
  const rows = empty && kind.empty.some((r) => r[1] === 'mag_out') ? kind.empty : empty ? [...kind.tactical, ...kind.empty] : kind.tactical;
  for (const [id, beat, a, d, phase] of rows) {
    const at = a * A + d * D;
    // The insert cue starts exactly on the ammo-in point; the others so that their hit lands on the beat.
    cue(phase === 'insert' ? A : Math.max(0, at - accentOf(id)), id, id.startsWith('bolt:') ? 0.9 : 1, phase, beat);
  }
  return cues;
}

/** Dry-fire and draw families by hold pose. */
export function handlingFamily(def) {
  return def && def.slotType === 'secondary' ? 'pistol' : 'rifle';
}

/**
 * The shot of a weapon heard by its own shooter or at a distance.
 * @param {string} weaponId
 * @returns {{level: number, reach: number, tail: number, supersonic: boolean}}
 */
export function weaponMix(weaponId) {
  const def = WEAPONS[weaponId];
  const cls = def ? def.soundClass : 'ar';
  return {
    level: WEAPON_LEVEL[cls] ?? 0.8,
    punch: PUNCH_LEVEL[cls] ?? 0.85,
    reach: WEAPON_REACH[cls] ?? 1,
    tail: WEAPON_TAIL[cls] ?? 1,
    supersonic: cls !== 'pistol' && cls !== 'smg' && cls !== 'shotgun',
  };
}

/** Casing tinks: at most this many per second (CONTRACT 9.11). */
export const SHELL_MAX_PER_SECOND = 4;
/** Remote casings are only heard inside this range. */
export const SHELL_REMOTE_RANGE = 15;
/** Seconds between the shot (or the cycle) and the casing landing. */
export function shellDelay(rnd) {
  return 0.45 + 0.25 * rnd;
}
