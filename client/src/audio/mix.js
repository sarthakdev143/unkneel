// The mix table and every piece of pure mixing logic: bus routing and volume
// settings, per-category levels, distance attenuation, air absorption, the
// distant-report rule, occlusion, muffling, voice stealing and the foley
// timelines derived from the weapon definitions. No Web Audio in this file:
// the engine applies what these functions decide, and the unit tests pin them.

import { getSurface, getSurfaceByIndex, isSurfaceId, SURFACE_LIST } from '../../../shared/materials.js';
import { clamp01, smoothstep } from '../../../shared/math.js';
import { WEAPONS } from '../../../shared/weapons.js';
// (mech.js reads KNIFE_STAB_THRUST from this module only inside its builders, so the cycle is safe.)
import { accentOf } from './beats.js';

export const SPEED_OF_SOUND = 343;
/** Beyond this, gunfire is heard as a delayed, dull report (CONTRACT 9.11). */
export const DISTANT_REPORT_M = 60;
export const MAX_VOICES = 32;
/** One-shot strips (the rest of the 32 are loop strips: beds, emitters, music). */
export const ONE_SHOT_VOICES = 24;
export const HRTF_VOICES = 10;
export const LOOP_VOICES = MAX_VOICES - ONE_SHOT_VOICES;

/**
 * `stings`: the mood stings (match start, victory, defeat, draw, death), recorded effects with a bus of their own
 * (bounty review, 2026-11-30): they left the music bus when Music's default fell to 35 %, so the Music slider moves
 * music alone and every sting stays at main's level (CATEGORY.sting).
 */
export const BUSES = Object.freeze(['weapons', 'foley', 'impacts', 'ambience', 'ui', 'music', 'stings']);
/** Which Settings volume key scales each bus. */
export const BUS_VOLUME_KEY = Object.freeze({
  weapons: 'volEffects', foley: 'volEffects', impacts: 'volEffects', ambience: 'volAmbience', music: 'volMusic', ui: 'volUi', stings: 'volEffects',
});
/** Buses that the master muffle (flash, low health, shell shock) does not touch. */
export const UNMUFFLED_BUSES = Object.freeze(['ui', 'music', 'stings']);
/**
 * Where each bus joins the master chain: `world` through the muffle filter
 * into the compressor, `pre` straight into the compressor, `direct` after
 * the dynamics (never ducked by gunfire). `body` is the player's own body
 * (heartbeat, tinnitus, hits taken): effects volume, never muffled.
 */
export const BUS_PATH = Object.freeze({
  weapons: 'world', foley: 'world', impacts: 'world', ambience: 'world', music: 'pre', stings: 'pre', body: 'pre', ui: 'direct',
});

const smooth = smoothstep;

/** Slider position 0..1 -> linear gain (a square law: half way is about -12 dB). */
export function sliderGain(v) {
  const c = clamp01(Number(v) || 0);
  return c * c;
}

/**
 * The Music slider is a straight line, the other sliders a square law. Music is a bed that has to
 * stay audible: with the square law the default (35 %) is 12 % of the level, and the drop-in tracks
 * (mastered loud) reached the speaker 18 dB under the interface sounds: silence in practice (the
 * owner, 2026-12-29: "the music is muted"). A straight line puts the menu track about -16 dBFS at
 * the speaker and still lets a player take the music down to a whisper (CONTRACT 9.11).
 */
export function musicGain(v) {
  return clamp01(Number(v) || 0);
}

/** Linear gain of one bus for the given settings object. */
export function busVolume(bus, settings) {
  const key = BUS_VOLUME_KEY[bus];
  if (!key) return 1;
  const v = settings?.[key] ?? 1;
  return bus === 'music' ? musicGain(v) : sliderGain(v);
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
  // a far enemy shot is information, like a footstep: above impacts and casings
  distant: { bus: 'weapons', gain: 0.3, ref: 60, max: 420, rolloff: 0.8, send: 0.5, prio: 4, pitchVar: 0.04, gainVar: 0.12, air: 0.25 },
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
  ui: { bus: 'ui', gain: 1, ref: 1, max: 1, rolloff: 1, send: 0, prio: 8, pitchVar: 0.01, gainVar: 0.03, air: 0 },
  feedback: { bus: 'ui', gain: 1, ref: 1, max: 1, rolloff: 1, send: 0, prio: 10, pitchVar: 0.02, gainVar: 0.04, air: 0 },
  // gameplay information (countdown, announcements, recon sweep, medals): interface volume, not music
  alert: { bus: 'ui', gain: 0.78, ref: 1, max: 1, rolloff: 1, send: 0, prio: 9, pitchVar: 0, gainVar: 0, air: 0 },
  // mood (match start, victory, defeat, draw, death): recorded stings on their own bus at the effects volume; the
  // gain is what the music bus gave them at its old default (0.7^2 = 0.49), so at the default sliders each is as
  // loud as on main (Effects 1); the Music slider (35 % since the reactive music) never moves them
  sting: { bus: 'stings', gain: 0.49, ref: 1, max: 1, rolloff: 1, send: 0, prio: 9, pitchVar: 0, gainVar: 0, air: 0 },
  music: { bus: 'music', gain: 0.55, ref: 1, max: 1, rolloff: 1, send: 0, prio: 10, pitchVar: 0, gainVar: 0, air: 0 },
  bed: { bus: 'ambience', gain: 0.7, ref: 1, max: 1, rolloff: 1, send: 0, prio: 10, pitchVar: 0, gainVar: 0, air: 0 },
  ambient: { bus: 'ambience', gain: 0.55, ref: 60, max: 1000, rolloff: 0.35, send: 0.05, prio: 1, pitchVar: 0.06, gainVar: 0.2, air: 0 },
  emitter: { bus: 'ambience', gain: 0.6, ref: 2.5, max: 28, rolloff: 1.1, send: 0.1, prio: 10, pitchVar: 0, gainVar: 0, air: 1 },
  // zombie voices and Graveyard cues (zmb:*, synth/zombies.js): positional like a shout —
  // clear across a courtyard, gone past the walls' worth of distance the rolloff models
  zombie: { bus: 'body', gain: 0.85, ref: 6, max: 80, rolloff: 0.85, send: 0.3, prio: 7, pitchVar: 0.03, gainVar: 0.08, air: 0.5 },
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
  sniper: 0.65, dmr: 0.61, shotgun: 0.5, br: 0.57, lmg: 0.53, revolver: 0.56, ar: 0.65, smg: 0.57, pistol: 0.5,
});

/**
 * How much of the place a weapon class wakes: a multiplier on the shot's
 * reverb send. A long rifle rolls around the valley; a pistol barely does.
 */
export const WEAPON_TAIL = Object.freeze({
  sniper: 1.3, dmr: 1.25, shotgun: 1.15, br: 1.1, lmg: 1.05, revolver: 1.05, ar: 1, smg: 0.8, pistol: 0.75,
});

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
  sniper: 1.35, dmr: 1.25, shotgun: 1.05, br: 1.15, lmg: 1.15, revolver: 1, ar: 1, smg: 0.8, pistol: 0.75,
});

/**
 * The Heavy gun feel's low end (CONTRACT 7.6 Gun feel), by weapon id: the local shot of the five guns
 * whose reports have little under 150 Hz goes through a peaking boost of `body` dB at HEAVY_BODY_HZ, at
 * `trim` dB of its own level, and a sine thump at `hz` plays beside it, its first crest at `amp` of
 * that level (negative: the other polarity, whichever adds least to the shot's own peaks; thumpSamples).
 * Bulwark, Longbow and Hammer have their own low end: none. Set from offline renders of the recorded
 * files in the engine (tools/gunfeel-audio.mjs): under 150 Hz at least 15% of the energy, the 150-300 Hz
 * band up 3 dB or more, the loudest 400 ms (momentary loudness) within 1 dB of Current. The Warden holds
 * 39% of its energy in 150-300 Hz already (at its rate-1.0 voice; the retune's 0.94 pitch had pushed
 * that share to 47%, where no tilt met the bar), so doubling that band within the loudness bar takes a
 * steep tilt: +15.75 dB at the band, the rest of the shot 6.15 dB down, its thump at 1.3 of the shot's
 * level (measured output 0.326, far under the safety knee; CI run 50453818669).
 */
export const HEAVY_LOW = Object.freeze({
  kr7: Object.freeze({ hz: 60, amp: -0.36, body: 5.5, trim: -0.2 }),
  vesper: Object.freeze({ hz: 60, amp: -0.38, body: 8, trim: 0 }),
  p9: Object.freeze({ hz: 60, amp: 0.32, body: 8, trim: 0 }),
  judge: Object.freeze({ hz: 60, amp: -0.52, body: 5, trim: -0.5 }),
  warden: Object.freeze({ hz: 60, amp: 1.3, body: 15.75, trim: -6.15 }),
});
/**
 * Per-weapon shot signatures (CONTRACT 9.11): runtime params on the gun's own recorded shot and
 * distant report, on top of its sound class's level / reach / tail. No new samples, no synth, no
 * asset rebuild: `rate` pitches and stretches the recording, `lp` caps the strip's low-pass (Hz),
 * `gainDb` moves the class level by at most ±1.5 dB (inside the families' LUFS ceilings) and
 * `tailMul` scales the class's reverb send. Physics cues: longer and heavier arms sit lower and
 * louder; the marksman and sniper rifles keep a sharp crack (high `lp`) over a longer tail; the
 * SMG and the 9 mm pistol run higher and tighter. Within a shared class the pair separates in
 * every param: the .45 machine pistol is lower and darker than the P9, the pump slower and
 * darker than the semi-automatic Cinder. A weapon with no row (and an unknown id) keeps the
 * neutral class voice. tests/audio-mix + audio-engine pin the table, the bounds and the wiring.
 */
export const GUN_VOICE = Object.freeze({
  kr7: Object.freeze({ rate: 1.03, lp: 16000, gainDb: 0.4, tailMul: 0.95 }),
  warden: Object.freeze({ rate: 1.0, lp: 9000, gainDb: 0.8, tailMul: 1.08 }),
  vesper: Object.freeze({ rate: 1.1, lp: 17000, gainDb: -0.6, tailMul: 0.82 }),
  hammer: Object.freeze({ rate: 0.9, lp: 5200, gainDb: 0.9, tailMul: 1.12 }),
  longbow: Object.freeze({ rate: 0.96, lp: 14000, gainDb: 1.4, tailMul: 1.22 }),
  bulwark: Object.freeze({ rate: 0.97, lp: 8000, gainDb: 0.5, tailMul: 1 }),
  p9: Object.freeze({ rate: 1.08, lp: 18000, gainDb: -0.9, tailMul: 0.85 }),
  judge: Object.freeze({ rate: 0.93, lp: 10000, gainDb: 1, tailMul: 1.05 }),
  meridian: Object.freeze({ rate: 1.06, lp: 18000, gainDb: 1.2, tailMul: 1.18 }),
  cinder: Object.freeze({ rate: 1.05, lp: 11000, gainDb: 0.2, tailMul: 0.98 }),
  mantis: Object.freeze({ rate: 0.91, lp: 6500, gainDb: 1.1, tailMul: 0.9 }),
  hydra: Object.freeze({ rate: 0.88, lp: 4200, gainDb: 1.4, tailMul: 1.28 }),
});
/** The neutral voice: an unknown weapon, or a gun with no signature row. */
const NEUTRAL_VOICE = Object.freeze({ rate: 1, lp: 22000, gainDb: 0, tailMul: 1 });

/** Centre and Q of the Heavy body boost (a peaking BiquadFilter): the band laptop speakers still play, little above 300 Hz. */
export const HEAVY_BODY_HZ = 190;
export const HEAVY_BODY_Q = 1.6;
/** The thump rises in THUMP_ATTACK, then falls 40 dB in THUMP_DECAY (seconds). */
export const THUMP_ATTACK = 0.002;
export const THUMP_DECAY = 0.05;

/**
 * One thump (a sine at `hz`, peak `amp`): a linear rise over THUMP_ATTACK to its first crest, then an
 * exponential fall, 40 dB per THUMP_DECAY, to -60 dB, where it ends.
 * @param {number} sampleRate @param {number} hz @param {number} amp @returns {Float32Array}
 */
export function thumpSamples(sampleRate, hz, amp) {
  const n = Math.ceil((THUMP_ATTACK + THUMP_DECAY * 1.5) * sampleRate);
  const k = Math.log(100) / THUMP_DECAY;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    out[i] = amp * (t < THUMP_ATTACK ? t / THUMP_ATTACK : Math.exp((THUMP_ATTACK - t) * k)) * Math.cos(2 * Math.PI * hz * (t - THUMP_ATTACK));
  }
  return out;
}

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
/**
 * A source behind something solid, graded by what is in the way (CONTRACT 9.11): open, a thin or
 * light solid, a wall. `gain` multiplies the level and `hz` caps the low-pass. The heavy tier is
 * exactly the wall the build measures recorded steps through (tools/sfx/build.mjs, chainBlocked).
 */
export const OCCLUSION_TIERS = Object.freeze([
  Object.freeze({ gain: 1, hz: 22000 }),
  Object.freeze({ gain: 0.75, hz: 5500 }),
  Object.freeze({ gain: OCCLUSION_GAIN, hz: OCCLUSION_HZ }),
]);
const THIN_IMPACTS = new Set(['glass', 'soft', 'wood', 'plaster', 'metal']);
/**
 * The tier a solid of `surfaceIndex` blocks with: 1 for a thin (under 0.5 m) light solid (glass,
 * cloth, wood, plaster, sheet metal), else 2. An unknown surface or thickness is a wall.
 */
export function occlusionTier(surfaceIndex, thickness) {
  const s = SURFACE_LIST[surfaceIndex];
  return s && thickness < 0.5 && THIN_IMPACTS.has(s.impact) ? 1 : 2;
}

/** Master muffle amount 0 (open) .. 1 (closed) -> low-pass cutoff in Hz. */
export function muffleHz(amount) {
  const a = clamp01(amount);
  return 20000 * Math.pow(320 / 20000, a);
}

const LOW_HEALTH = 35;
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
const MASK_SPILL = 0.25;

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
 * A free voice always wins; otherwise the lowest priority sounding that is not
 * above the newcomer's, and of those the quietest (ties: the one that ends
 * first). So a footstep, a shot, a hit, a reload or a grenade takes a casing's
 * or an impact's strip before it would give up or take one of its own kind.
 * @param {ArrayLike<{active: boolean, level: number, prio: number, endTime: number}>} voices
 * @param {number} level  estimated loudness of the new sound
 * @param {number} prio   its priority
 * @param {number} [from] first index to consider
 * @param {number} [to]   one past the last index
 */
export function pickVoice(voices, level, prio, from = 0, to = voices.length) {
  let best = -1;
  let bestPrio = Infinity;
  let bestLevel = Infinity;
  let bestEnd = Infinity;
  for (let i = from; i < to; i++) {
    const v = voices[i];
    if (!v.active) return i;
    if (v.prio > prio) continue;
    if (v.prio < bestPrio || (v.prio === bestPrio && (v.level < bestLevel || (v.level === bestLevel && v.endTime < bestEnd)))) {
      best = i;
      bestPrio = v.prio;
      bestLevel = v.level;
      bestEnd = v.endTime;
    }
  }
  if (best < 0) return -1;
  // Equal priority: only steal something quieter than the newcomer.
  if (voices[best].prio === prio && bestLevel > level) return -1;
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
 * The knife meeting the world (EV.MELEE `surface`): which hit sound, by the impact class of the
 * surface, and how it is played (`gain`, `rate` multipliers). Steel rings; glass has its own clink
 * and clatter. Stone, brick, asphalt, tile and plaster grit (plaster a little softer). Wood thocks;
 * dirt, gravel, sand, rubber, fabric and sandbags take the soft thud (rubber's own punch in it)
 * deader and quieter: something soft gives under the blade and nothing rings.
 */
export const KNIFE_IMPACT = Object.freeze({
  metal: Object.freeze({ id: 'knife:metal', gain: 1, rate: 1 }),
  glass: Object.freeze({ id: 'knife:glass', gain: 1, rate: 1 }),
  stone: Object.freeze({ id: 'knife:concrete', gain: 1, rate: 1 }),
  plaster: Object.freeze({ id: 'knife:concrete', gain: 0.85, rate: 0.9 }),
  wood: Object.freeze({ id: 'knife:wood', gain: 1, rate: 1 }),
  dirt: Object.freeze({ id: 'knife:soft', gain: 0.8, rate: 0.82 }),
  sand: Object.freeze({ id: 'knife:soft', gain: 0.7, rate: 0.74 }),
  rubber: Object.freeze({ id: 'knife:soft', gain: 0.8, rate: 0.86 }),
  soft: Object.freeze({ id: 'knife:soft', gain: 0.75, rate: 0.78 }),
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
  pistol: { tactical: [['mag_out:pistol', 'mag_out', 0.1, 0, 'pre'], ['mag_in:pistol', 'mag_in', 1, 0, 'insert']], empty: [['release:pistol', 'release', 1, 0.35, 'post']] },
  cylinder: {
    tactical: [
      ['cyl:open', 'cyl_open', 0.27 / 1.9, 0, 'pre'], ['cyl:eject', 'cyl_eject', 0.56 / 1.9, 0, 'pre'], ['cyl:load', 'cyl_load', 1, 0, 'insert'],
      ['cyl:close', 'cyl_close', 1, 0.31 / 0.7, 'post'],
    ],
    empty: [],
  },
  launcher: { tactical: [['mag_out:rifle', 'mag_out', 0.25, 0, 'pre'], ['mag_in:rifle', 'mag_in', 1, 0, 'insert']], empty: [['release:rifle', 'release', 1, 0.35, 'post']] },
};
/** Which row set a gun uses: by id, else by its reload style (the view's reloadKind, mirrored). */
const RELOAD_KIND_BY_ID = { kr7: 'rifle', warden: 'marksman', meridian: 'marksman', vesper: 'smg', longbow: 'bolt', bulwark: 'box', p9: 'pistol', judge: 'cylinder' };
const RELOAD_KIND_BY_STYLE = { mag_rifle: 'rifle', mag_smg: 'smg', mag_bolt: 'bolt', belt_box: 'box', mag_pistol: 'pistol', cylinder: 'cylinder', launcher: 'launcher' };
/** The rack's forward slam in a shell gun's close, as a share of reloadEndEmptyTime (view/reloadsHand.js RACK). */
const RACK_SLAM = 0.8;

/**
 * The sound of a shell gun's action cycling at the end of an empty reload: the pump's for the
 * pump shotgun, the bolt's for the semi-automatic 12 gauge (its action is a bolt carrier, and the
 * catalogue has no other recorded shotgun action). Recorded, never synthesised (9.11).
 * @param {import('../../../shared/types.js').WeaponDef} def
 * @returns {string} a catalogue sound id
 */
export function actionCycleSound(def) {
  return def && def.action === 'pump' ? 'cycle:pump' : 'cycle:bolt_manual';
}

/**
 * Seconds from the start of an empty shell reload's close (SHELL_END) to the start of the action's
 * cue: its slam lands on the rack's (the pump's for the pump shotgun, the bolt's for the
 * semi-automatic 12 gauge).
 * @param {import('../../../shared/types.js').WeaponDef} def
 */
export function pumpDelay(def) {
  return Math.max(0, RACK_SLAM * def.reloadEndEmptyTime - accentOf(actionCycleSound(def)));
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
    if (empty) cue(def.reloadStartTime + count * def.shellTime + pumpDelay(def), actionCycleSound(def), 0.9, 'post', 'pump');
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

/**
 * The sound of equipping an item on the Arsenal Board (CONTRACT 9.12): its own mechanism, the charging
 * handle of a rifle, the pump of the shotgun (the semi-automatic 12 gauge cycles its action the same
 * way), the bolt of the sniper, the feed cover of the machine gun, the slide of the pistol, the cylinder
 * of the revolver, a grenade's pin. null: no sound of its own.
 */
const EQUIP_FOLEY = Object.freeze({
  kr7: 'charge:rifle', warden: 'charge:rifle', meridian: 'charge:rifle', vesper: 'charge:smg', hammer: 'cycle:pump', cinder: 'cycle:pump', longbow: 'bolt:close', bulwark: 'belt:close',
  p9: 'release:pistol', mantis: 'release:pistol', judge: 'cyl:close', hydra: 'charge:rifle', flash: 'pin_pull', smoke: 'pin_pull',
});
/** @param {any} id a weapon or tactical id @returns {string|null} a catalogue sound id */
export function equipFoley(id) {
  return typeof id === 'string' && Object.hasOwn(EQUIP_FOLEY, id) ? EQUIP_FOLEY[id] : null;
}

/** Dry-fire and draw families by hold pose. */
export function handlingFamily(def) {
  return def && def.slotType === 'secondary' ? 'pistol' : 'rifle';
}

/**
 * The shot of a weapon heard by its own shooter or at a distance: its sound class's level, reach
 * and tail, signed by its own voice (GUN_VOICE: rate, low-pass cap, ±1.5 dB, tail multiplier);
 * `low`: its Heavy low end (HEAVY_LOW), or null.
 * @param {string} weaponId
 * @returns {{level: number, reach: number, tail: number, rate: number, lp: number, supersonic: boolean, low: {hz: number, amp: number, body: number, trim: number}|null}}
 */
export function weaponMix(weaponId) {
  const def = WEAPONS[weaponId];
  const cls = def ? def.soundClass : 'ar';
  const voice = GUN_VOICE[weaponId] || NEUTRAL_VOICE;
  return {
    level: (WEAPON_LEVEL[cls] ?? 0.8) * 10 ** (voice.gainDb / 20),
    reach: WEAPON_REACH[cls] ?? 1,
    tail: (WEAPON_TAIL[cls] ?? 1) * voice.tailMul,
    rate: voice.rate,
    lp: voice.lp,
    supersonic: cls !== 'pistol' && cls !== 'smg' && cls !== 'shotgun',
    low: HEAVY_LOW[weaponId] || null,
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
