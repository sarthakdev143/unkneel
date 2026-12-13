// Gunshot recipes. A shot is built the way it happens (blast.js):
//   crack     - the muzzle blast, a Friedlander pressure wave sized by the
//               calibre, with its precursor and, for the long rifle, the
//               bullet's own shock wave ahead of it
//   body      - that same wave arriving again from the ground and from every
//               surface around the shooter: separate at first, then crowding
//               together and losing their top
//   thump     - the slower push of the gas volume (a second, wider wave)
//   mechanism - the action cycling inside the firing interval (weaponAction.js)
//   tail      - not baked in: the engine's convolution reverb (open ground or
//               a room, by where the listener stands) is fed by every round,
//               so a burst has one sustained tail instead of a decay
//               restarted fifteen times a second
// Each sound class differs in structure, not in a nudged number: the sniper's
// crack leads its boom, the shotgun has no crack and swells, the revolver
// blows twice (muzzle and cylinder gap), the sub-machine gun and the pistol
// are a dry pop under a loud action, the belt-fed gun thumps and rattles.
// A second buffer per weapon is the dull, late report heard from far away.

import { WEAPONS, WEAPON_LIST } from '../../../../shared/weapons.js';
import {
  SR, makeRng, jit, biquad, lp1, softClip, mixInto, scale, normalize, rms, dcBlock, trimTail, rendered,
} from './dsp.js';
import { friedlander, nWave, gasJet, reflectionField, spread, resonate } from './blast.js';
import { ACTIONS } from './weaponAction.js';

/**
 * @typedef {Object} ShotVoice  the make-up of one weapon sound class
 * @property {number} len        seconds rendered for the shot (it is cut where it falls 42 dB below its peak)
 * @property {number} tPos       positive phase of the muzzle blast, seconds: its spectrum peaks at 1 / (2 pi tPos)
 * @property {[number, number]} low        the gas volume's slower wave: [positive phase seconds, level]
 * @property {[number, number]|null} pre   precursor wave: [seconds ahead, level]
 * @property {{lead: number, dur: number, amt: number}|null} crack   the bullet's N-wave: seconds ahead of the blast, its length, level
 * @property {{delay: number, amt: number, hiss: number, tau: number, hp: number}|null} gap   a second, sideways blast (revolver cylinder gap) and the gas hissing out of it
 * @property {Array<[number, number, number]>} formants   the weapon's own resonances (and the hollows between them): [Hz, Q, dB]
 * @property {number} srcLp      low-pass of the whole muzzle wave, Hz (0: none)
 * @property {number} direct     level of the direct wave against the field
 * @property {import('./blast.js').FieldSpec} field   the reflections around the shooter
 * @property {number} layout     which layout of those reflections this class has: a seed. Any is as valid as
 *                               another; these were picked among eight by how the shot reads to a listening model
 * @property {keyof typeof ACTIONS|null} action   which mechanism cycles (null: manual action, separate sound)
 * @property {number} actionLevel
 * @property {number} drive      how hard the first milliseconds overload the recording chain
 * @property {number} lowShelf   dB at 150 Hz
 * @property {number} highShelf  dB at 6 kHz
 * @property {number} farHz      low-pass of the distant report, Hz
 * @property {number} farLen     seconds of the distant report (short for automatic weapons: ten reports a second must not hold ten strips)
 */

/** @type {Record<string, ShotVoice>} keyed by WeaponDef.soundClass */
export const SHOT_VOICES = {
  // 5.56 carbine: a hard crack on a short mid bark, the buffer spring twanging behind it
  ar: {
    len: 0.26, tPos: 0.0003, low: [0.0011, 0.3], pre: [0.0006, 0.12], crack: null, gap: null,
    formants: [[560, 1.5, 6], [2700, 1.7, 4]], srcLp: 0, direct: 1,
    field: { len: 0.24, first: 0.0022, dense: 2600, grow: 0.03, tau1: 0.012, tau2: 0.07, mix: 0.3, level: 0.36, lp0: 12000, lp1: 2000, fixed: [[0.0031, -0.4, 9000]] }, layout: 1,
    action: 'ar', actionLevel: 0.085, drive: 2.4, lowShelf: 0, highShelf: -2, farHz: 1500, farLen: 0.5,
  },
  // 7.62 battle rifle: a wider wave, a lower bark, more air moved and a heavy carrier
  br: {
    len: 0.34, tPos: 0.00046, low: [0.0016, 0.5], pre: [0.0008, 0.1], crack: null, gap: null,
    formants: [[380, 1.3, 8], [1700, 1.6, 7]], srcLp: 0, direct: 1,
    field: { len: 0.32, first: 0.0026, dense: 2400, grow: 0.035, tau1: 0.016, tau2: 0.09, mix: 0.32, level: 0.4, lp0: 10000, lp1: 1600, fixed: [[0.0037, -0.45, 7000]] }, layout: 1,
    action: 'br', actionLevel: 0.08, drive: 2.6, lowShelf: 3.5, highShelf: 0, farHz: 1250, farLen: 0.65,
  },
  // 9 mm sub-machine gun: a small dry pop that barks above 900 Hz and is gone, under a slamming bolt
  smg: {
    len: 0.2, tPos: 0.00024, low: [0.0007, 0.16], pre: null, crack: null, gap: null,
    formants: [[1050, 2.1, 8], [3400, 2, 4]], srcLp: 0, direct: 1,
    field: { len: 0.18, first: 0.0018, dense: 3000, grow: 0.02, tau1: 0.007, tau2: 0.045, mix: 0.22, level: 0.28, lp0: 11000, lp1: 2600, fixed: [[0.0026, -0.38, 8000]] }, layout: 2,
    action: 'smg', actionLevel: 0.15, drive: 1.9, lowShelf: -6, highShelf: 0, farHz: 1700, farLen: 0.42,
  },
  // 12 gauge: no supersonic crack and no precursor. A wide bore pushes a slower, lower wave, and
  // the boom keeps swelling for a few milliseconds after it; the darkest and widest of the eight
  shotgun: {
    len: 0.5, tPos: 0.0006, low: [0.0026, 0.8], pre: null, crack: null, gap: null,
    formants: [[240, 1.1, 6], [700, 1.4, 5]], srcLp: 6500, direct: 1,
    field: { len: 0.46, first: 0.0026, dense: 2400, grow: 0.035, tau1: 0.02, tau2: 0.13, mix: 0.35, attack: 0.002, level: 0.5, lp0: 6000, lp1: 1100, fixed: [[0.0042, -0.5, 2500]] }, layout: 6,
    action: null, actionLevel: 0, drive: 2.8, lowShelf: 1, highShelf: -4, farHz: 800, farLen: 0.8,
  },
  // .338 bolt action: the bullet's shock wave snaps first, the boom follows three milliseconds
  // later and rolls; then nothing, until the bolt is worked
  sniper: {
    len: 0.55, tPos: 0.00075, low: [0.0026, 0.6], pre: null, crack: { lead: 0.0031, dur: 0.00022, amt: 1.1 }, gap: null,
    formants: [[170, 1.1, 6], [700, 1, -4], [2300, 1.4, 6]], srcLp: 0, direct: 1,
    field: { len: 0.5, first: 0.004, dense: 2200, grow: 0.06, tau1: 0.02, tau2: 0.14, mix: 0.35, level: 0.44, lp0: 9000, lp1: 1300, fixed: [[0.0046, -0.5, 6000], [0.031, 0.3, 3500], [0.058, -0.22, 2600]] }, layout: 5,
    action: null, actionLevel: 0, drive: 3, lowShelf: 1, highShelf: 2, farHz: 1000, farLen: 0.9,
  },
  // .300 marksman rifle: the crack and the boom are one event (only the long rifle's supersonic
  // snap leads its blast), the report is forward and bright, and the bolt is worked after the
  // shot as its own sound (cycle:bolt_manual), never inside the report
  dmr: {
    len: 0.48, tPos: 0.00034, low: [0.0011, 0.5], pre: null, crack: null, gap: null,
    formants: [[300, 1.2, 4], [900, 1.3, 7], [2200, 1.4, 8], [5200, 1.2, 4]], srcLp: 0, direct: 1,
    field: { len: 0.46, first: 0.0032, dense: 2300, grow: 0.045, tau1: 0.017, tau2: 0.13, mix: 0.34, level: 0.43, lp0: 9500, lp1: 1400, fixed: [[0.004, -0.48, 6500], [0.028, 0.28, 3800]] }, layout: 4,
    action: null, actionLevel: 0, drive: 3, lowShelf: 1, highShelf: 3, farHz: 1300, farLen: 0.78,
  },
  // belt-fed 7.62: every round thumps around 100 Hz, and the belt, the links and a heavy bolt fill the gaps
  lmg: {
    len: 0.34, tPos: 0.00042, low: [0.0017, 0.55], pre: [0.0007, 0.1], crack: null, gap: null,
    formants: [[105, 1.3, 5], [420, 1.2, -6], [1250, 1.8, 8]], srcLp: 0, direct: 1,
    field: { len: 0.32, first: 0.0024, dense: 2500, grow: 0.035, tau1: 0.018, tau2: 0.09, mix: 0.34, level: 0.42, lp0: 9500, lp1: 1500, fixed: [[0.0035, -0.42, 7000]] }, layout: 2,
    action: 'lmg', actionLevel: 0.11, drive: 2.6, lowShelf: 1, highShelf: 1.5, farHz: 1150, farLen: 0.55,
  },
  // 9 mm pistol: the smallest, driest pop, and a slide that is almost as loud as the round
  pistol: {
    len: 0.18, tPos: 0.00022, low: [0.0006, 0.12], pre: null, crack: null, gap: null,
    formants: [[1150, 2.1, 8], [3300, 2, 4]], srcLp: 0, direct: 1,
    field: { len: 0.16, first: 0.0016, dense: 3000, grow: 0.02, tau1: 0.006, tau2: 0.04, mix: 0.2, level: 0.26, lp0: 12000, lp1: 3000, fixed: [[0.0024, -0.36, 9000]] }, layout: 3,
    action: 'pistol', actionLevel: 0.17, drive: 1.8, lowShelf: -4, highShelf: -1, farHz: 1800, farLen: 0.45,
  },
  // .44 revolver: two blasts a third of a millisecond apart, the second sideways out of the
  // cylinder gap with a hiss of escaping gas; a big round, and nothing moves afterwards
  revolver: {
    len: 0.38, tPos: 0.00038, low: [0.0014, 0.55], pre: null, crack: null, gap: { delay: 0.00034, amt: 0.6, hiss: 0.3, tau: 0.012, hp: 3800 },
    formants: [[620, 1.5, 7], [1900, 2, 4]], srcLp: 0, direct: 1,
    field: { len: 0.34, first: 0.0022, dense: 2600, grow: 0.03, tau1: 0.014, tau2: 0.095, mix: 0.3, level: 0.38, lp0: 11000, lp1: 1900, fixed: [[0.0033, -0.42, 8000]] }, layout: 1,
    action: null, actionLevel: 0, drive: 2.7, lowShelf: 1, highShelf: -1, farHz: 1350, farLen: 0.7,
  },
  // Launcher (the Hydra's class): a broad slow wave under a sharp ignition crack — the class
  // recipe the per-weapon Hydra voice below is tuned from.
  launcher: {
    len: 0.52, tPos: 0.0004, low: [0.002, 0.7], pre: [0.0008, 0.15], crack: null, gap: null,
    formants: [[180, 1.3, 7], [700, 1.5, 5], [2800, 1.6, 5]], srcLp: 0, direct: 1,
    field: { len: 0.46, first: 0.0028, dense: 2200, grow: 0.04, tau1: 0.02, tau2: 0.14, mix: 0.36, attack: 0.001, level: 0.48, lp0: 9000, lp1: 1200, fixed: [[0.004, -0.48, 6000]] }, layout: 3,
    action: null, actionLevel: 0, drive: 3, lowShelf: 4, highShelf: 1, farHz: 800, farLen: 0.8,
  },
};

/**
 * Voices that belong to one weapon rather than to a sound class: a gun that
 * shares a class with another gun (the Cinder-12 and the pump shotgun are
 * both 12 gauge) but does not sound like it.
 */
export const WEAPON_VOICES = {
  // Mantis .45, the machine pistol: it shares the P9's class (both are pistols) and
  // nothing else. A .45 ACP round carries three times the powder of a 9 mm in a
  // barrel a third as long, so the report is a low, heavy bark rather than a dry
  // pop: the energy sits in the low mids and the top is short. Its slide is the
  // loud part - a machine pistol cycles fifteen times a second, and the action
  // is over before the blast has finished rolling - so the report sits under a
  // fast, hard slide that the 9 mm's slower one never has.
  mantis: {
    len: 0.18, tPos: 0.00034, low: [0.0013, 0.42], pre: null, crack: null, gap: null,
    formants: [[500, 1.3, 8], [1400, 1.4, 5], [3000, 1.4, 3]], srcLp: 0, direct: 1,
    field: { len: 0.16, first: 0.0022, dense: 2700, grow: 0.028, tau1: 0.011, tau2: 0.04, mix: 0.3, level: 0.28, lp0: 10000, lp1: 2100, fixed: [[0.0028, -0.4, 8000]] }, layout: 5,
    action: 'pistol', actionLevel: 0.13, drive: 2.2, lowShelf: -2, highShelf: -8, farHz: 1500, farLen: 0.5,
  },
  // Hydra RPG (Graveyard launcher): shares the shotgun class, sounds like nothing else — a
  // slow ignition pop into a huge, low gas wave that keeps swelling (the rocket motor), with
  // a short bright crack off the launch. The darkest, longest report in the catalogue.
  hydra: {
    len: 0.52, tPos: 0.0003, low: [0.001, 0.35], pre: [0.0006, 0.15], crack: { lead: 0.0012, dur: 0.00025, amt: 1.6 }, gap: null,
    formants: [[130, 1.2, 5], [420, 1.4, 6], [1600, 1.6, 4], [4200, 1.5, 9]], srcLp: 0, direct: 1,
    field: { len: 0.48, first: 0.0026, dense: 2200, grow: 0.04, tau1: 0.02, tau2: 0.16, mix: 0.25, attack: 0.0003, level: 0.38, lp0: 9000, lp1: 1100, fixed: [[0.0035, -0.5, 6000]] }, layout: 3,
    action: null, actionLevel: 0, drive: 3.4, lowShelf: 3, highShelf: -1, farHz: 700, farLen: 0.8,
  },
  // Cinder-12, the semi-automatic 12 gauge: the same wide bore as the pump
  // shotgun, but the shot is one sharp blast instead of a swelling boom.
  // There is no pump to time, and the action cycles itself while the report
  // is still going, so the trigger pull is all the player hears. The gas
  // leaves this muzzle fast enough to keep a real crack, which the pump
  // shotgun spends its first milliseconds pumping away.
  cinder: {
    len: 0.52, tPos: 0.00042, low: [0.0016, 0.5], pre: null, crack: null, gap: null,
    formants: [[340, 1.2, 6], [1500, 1.5, 6], [4200, 1.3, 7]], srcLp: 11000, direct: 1,
    field: { len: 0.44, first: 0.0018, dense: 2800, grow: 0.028, tau1: 0.012, tau2: 0.13, mix: 0.38, level: 0.5, lp0: 9000, lp1: 1800, fixed: [[0.0026, -0.42, 8500]] }, layout: 7,
    action: null, actionLevel: 0, drive: 2.8, lowShelf: 0, highShelf: 0, farHz: 950, farLen: 0.6,
  },
};

/** The voice a weapon uses. */
export function voiceOf(weaponId) {
  const def = WEAPONS[weaponId] || WEAPON_LIST[0];
  return WEAPON_VOICES[weaponId] || SHOT_VOICES[def.soundClass] || SHOT_VOICES.ar;
}

const weaponSeed = (def, salt) => (salt ^ Math.imul(def.index + 1, 0x9e3779b1)) >>> 0;

/**
 * The wave that leaves the weapon: blast, slower gas wave, precursor and,
 * where the weapon has them, the bullet's shock ahead of it or a second
 * blast from the cylinder gap. No noise generator stands in for the blast
 * or for its body (the one noise in any shot is the gas hissing out of the
 * revolver's cylinder gap); a round differs from the last by a few percent
 * of charge.
 * @param {ShotVoice} v
 * @param {() => number} rnd  this round
 * @returns {{wave: Float32Array, lead: number}} `lead` = seconds before the blast itself
 */
function muzzleWave(v, rnd) {
  const lead = Math.max(v.crack ? v.crack.lead : 0, v.pre ? v.pre[0] : 0);
  const charge = jit(rnd, 0.04);
  const x = new Float32Array(Math.ceil((lead + Math.max(0.03, v.low[0] * 12)) * SR));
  if (v.crack) mixInto(x, nWave(v.crack.dur), v.crack.amt * jit(rnd, 0.06), lead - v.crack.lead);
  if (v.pre) mixInto(x, friedlander(v.tPos * 0.4), v.pre[1] * jit(rnd, 0.2), lead - v.pre[0]);
  mixInto(x, friedlander(v.tPos * charge), 1, lead);
  mixInto(x, friedlander(v.low[0] * charge), v.low[1] * jit(rnd, 0.06), lead);
  if (v.gap) {
    mixInto(x, friedlander(v.tPos * 0.7), v.gap.amt * jit(rnd, 0.08), lead + v.gap.delay);
    mixInto(x, gasJet(rnd, { tau: v.gap.tau, hp: v.gap.hp, lp: 12000 }), v.gap.hiss * jit(rnd, 0.1), lead + v.gap.delay);
  }
  resonate(x, v.formants);
  if (v.srcLp > 0) {
    lp1(x, v.srcLp);
    lp1(x, v.srcLp * 1.5);
  }
  lp1(x, 16000); // a microphone, not a delta function
  return { wave: x, lead };
}

/**
 * The dry shot: the muzzle wave, its reflections and the action, mono.
 * `variant` changes the charge by a few percent, moves every reflection by
 * a fifth of a millisecond and a decibel, and re-times the action, so the
 * rounds of a burst are siblings, never copies, while the weapon's weight
 * and colour repeat.
 * @param {string} weaponId
 * @param {number} variant
 */
export function renderShot(weaponId, variant = 0) {
  const def = WEAPONS[weaponId] || WEAPON_LIST[0];
  const v = voiceOf(weaponId);
  const own = makeRng(weaponSeed(def, 0x6a09e667) + v.layout * 7919);
  const rnd = makeRng(weaponSeed(def, 0x51ed270b) ^ Math.imul(variant + 1, 0x85ebca6b));
  const { wave, lead } = muzzleWave(v, rnd);
  const out = new Float32Array(Math.ceil((v.len + lead) * SR));

  mixInto(out, wave, v.direct);
  spread(out, wave, reflectionField(own, v.field), rnd, 0.0002, 0.2);

  // the first milliseconds overload whatever records them: the wave is clipped,
  // and everything after it stands closer to it than it did in the air
  scale(out, v.drive);
  softClip(out, 1, 0.45);

  // the parts are the weapon's (same metal every round); only how they meet differs
  if (v.action) ACTIONS[v.action](out, Math.min(def.fireInterval, 0.16), makeRng(weaponSeed(def, 0x0ac71047)), rnd, v.actionLevel);

  biquad(out, 'loshelf', 150, 0.7, v.lowShelf);
  biquad(out, 'hishelf', 6000, 0.7, v.highShelf);
  // Level by the energy of the blast, not by its luckiest sample: every round
  // of a weapon then reaches the limiter equally hard.
  scale(out, 0.3 / Math.max(1e-6, rms(out, 0, Math.ceil(0.04 * SR))));
  softClip(out, 1, 0.6);
  // Reflections can pile up as high as the clipped wave itself. Unless the bore is so wide that
  // the boom is meant to swell, the direct wave stays the loudest thing in the shot.
  if (!v.field.attack) {
    const k = Math.exp(-1 / (0.0015 * SR));
    let lift = 0.32;
    for (let i = Math.round(lead * SR); i < out.length && lift > 0.002; i++) {
      out[i] *= 1 + lift;
      lift *= k;
    }
  }
  dcBlock(out, 24);
  const [trimmed] = trimTail([out], -42);
  return rendered(normalize(trimmed, 0.94));
}

/**
 * The same weapon from far away: air has taken the crack and everything
 * above a kilohertz, what arrives is the wave's low end and the terrain
 * handing it on. Mono, short: the long wash comes from the engine's reverb.
 * @param {string} weaponId
 * @param {number} variant
 */
export function renderDistant(weaponId, variant = 0) {
  const def = WEAPONS[weaponId] || WEAPON_LIST[0];
  const v = voiceOf(weaponId);
  const own = makeRng(weaponSeed(def, 0x0d15c0de));
  const rnd = makeRng(weaponSeed(def, 0x7a11c0de) ^ Math.imul(variant + 5, 0x27d4eb2f));
  // the blast after a hundred metres of air: the shock front has smeared into a thud
  const wave = new Float32Array(Math.ceil(0.06 * SR));
  mixInto(wave, friedlander(v.tPos * 2.5), 1);
  mixInto(wave, friedlander(v.low[0] * 1.6), v.low[1] * 1.4 + 0.3);
  resonate(wave, [[v.formants[0][0], 1, 4]]);
  lp1(wave, v.farHz);
  lp1(wave, v.farHz * 1.4);
  const out = new Float32Array(Math.ceil(v.farLen * SR));
  mixInto(out, wave, 1);
  // terrain between there and here: the thud arrives again from a few slopes and walls, then as a
  // scatter that thickens and dulls. This is the body of a far shot; the long wash is the reverb's.
  spread(out, wave, reflectionField(own, {
    len: v.farLen - 0.08, first: 0.012, dense: 1400, grow: 0.16, tau1: 0.07, tau2: v.farLen * 0.3, mix: 0.45, level: 0.55, lp0: v.farHz, lp1: 380,
    fixed: [[0.09 + 0.05 * own(), 0.42, 900], [0.2 + 0.08 * own(), -0.28, 650], [0.36 + 0.1 * own(), 0.16, 480]],
  }), rnd, 0.0006, 0.3);
  softClip(out, 1, 0.7);
  dcBlock(out, 30);
  const [trimmed] = trimTail([out], -42);
  return rendered(normalize(trimmed, 0.8));
}
