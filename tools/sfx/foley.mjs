// The weapon handling and movement foley (rec-foley, 2026-11-30): every id below replaces a sound
// that used to be synthesised, and plays ONLY its recordings (`recordedOnly`: the table's
// `synth: false`). No synthesised layer anywhere: each file is a cut of a CC0 recording, faded,
// filtered (the biquad and one-pole filters of dspCore.js are equalisers, not generators), spliced
// from parts of the same recording, levelled, and that is all.
//
// Timing: a reload cue starts `accentOf(id)` (synth/mech.js) before its first-person beat, so each
// file's loudest point (its hit) is put there, 3 ms of build padding included. A cycle (pump,
// manual bolt) has its strokes put on the view's own curves (view/actions.js PUMP, BOLT_*).
// Footsteps: the variants of a surface are six steps of one walk (consecutive where the walk allows),
// so even and odd ones are the two feet (bank.foot, wiring.js).
//
// Stand-ins (no CC0 recording of the real part was found; each is a real recording of something
// close): the SMG's and the machine gun's charging handles are the AR-15's at other tape speeds; the
// SMG's magazines are a Glock 17's 9 mm magazine; the bolt gun's magazine is the AR-15's, slowed; the
// machine gun's feed cover, box and belt are a steel ammunition box and .223 rounds in a magazine.
// The AR-15 take is one long handling session: which of its events is a magazine, the charging handle
// or the bolt release was told from their shape (the release's click before a slam, the buffer
// spring's ring after a charge), not from a label.

import { biquad, hp1, lp1 } from '../../client/src/audio/synth/dspCore.js';
import { FOOTSTEP_CLASSES } from '../../shared/materials.js';
import { WEAPONS } from '../../shared/weapons.js';

const CC0 = 'CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/)';
/** A freesound recording: its high-quality preview (the CC0 original's), its page, its uploader. */
const fs = (id, user, title, note, path = user) => ({
  file: `fs-${id}/preview-hq.ogg`,
  url: `https://freesound.org/people/${path}/sounds/${id}/`,
  title,
  author: user,
  licence: CC0,
  note,
});

/**
 * Every recording the foley uses. Each page was read on 2026-11-30 and says "Creative Commons 0"
 * and nothing else ("You can copy, modify, distribute and perform the sound, even for commercial
 * purposes, all without the need of asking permission to the author.").
 */
export const FOLEY_SOURCES = {
  // ---- footsteps: one walk per surface, close and dry ----
  stoneBoots: fs(521590, 'Fission9', 'Hiking Boot Footsteps on Stone', 'concrete steps and landings (six steps in hiking boots, H4n Pro)'),
  grassBoots: fs(521587, 'Fission9', 'Hiking Boot Footsteps on Grass', 'soft steps and landings: rubber, fabric, sandbags (six steps in hiking boots)'),
  tiles: fs(50725, 'RutgerMuller', 'Footsteps on Tiles.wav', 'tile steps and landings (Edirol R-1, Sennheiser ME66)'),
  metalPlate: fs(208101, 'Phil25', 'Metal Steps', 'metal steps and landings (stepping on a metal plate)'),
  hollowWood: fs(459970, 'florianreichelt', 'Footsteps on hollow wood', 'wood steps and landings'),
  gravelBoots: fs(530589, 'Nox_Sound', 'Footsteps_Boots_Gritty_Ground_(Gravel).wav', 'gravel steps and landings (boots, walk and run, Tascam DR-05)'),
  dirtSteps: fs(353799, 'monte32', 'Footsteps_6_Dirt_shoe.wav', 'dirt steps and landings (six steps on gravel and dirt, RME UCX, NT55)'),
  wetSand: fs(564893, 'Nox_Sound', 'Footsteps_Mountain_Boots_Wet_Sand_Sequence_Mono.wav', 'sand steps, the sand landings (its jumps), the push-off of a jump (its scuffs)'),
  // ---- real firearms, handled ----
  ar15Handling: fs(393732, 'jackthemurray', 'AR15 M4 Gun Hardware Magazine Movement Sounds', 'rifle magazine out and in, charging handle, bolt release; stand-ins: the bolt gun\'s magazine out and in (slowed), the SMG\'s and the machine gun\'s charging handles (other tape speeds) (an AR-15 handled, no shots)'),
  r870Trigger: fs(842738, 'Stoniac', 'Remington870_Trigger', 'rifle dry fire (a Remington 870\'s trigger)'),
  g17Trigger: fs(842732, 'Stoniac', 'Glock17_Trigger', 'pistol dry fire (a Glock 17\'s trigger)'),
  g17Mag2: fs(842728, 'Stoniac', 'Glock17_Magazine.1', 'SMG magazine out and in (a stand-in: a Glock 17\'s 9 mm magazine, the size of a pistol-calibre SMG\'s)'),
  g17Slide2: fs(842730, 'Stoniac', 'Glock17_Slide.1', 'pistol slide racked (its pull and its slam)'),
  r870Pump: fs(842736, 'Stoniac', 'Remington870_Pump', 'shotgun pump: each rack\'s back stroke and forward slam'),
  shotgunLoading: fs(673317, 'Dentrabert', 'Loading Shotgun.wav', 'shotgun shells pushed into the tube (the handling rumble under 350 Hz taken off)'),
  m98k: fs(802673, 'Walking.With.Microphones', 'Mauser 98k - bolt-action mechanism sound', 'the bolt gun\'s bolt: lifted, drawn back, pushed home, locked (RODE NT5 pair, NTG3)'),
  ammoBox: fs(586544, 'DanielPickens', 'Ammo Box, Open-Close, Moving Handle.wav', 'the machine gun\'s feed cover opened and slammed, its box off and on (a stand-in: an old steel ammunition box\'s lid, latch and handle)'),
  snapCaps: fs(870997, 'loganzsound', '223 SnapCaps into Metal Mag Handling', 'the belt laid on the feed tray (a stand-in: .223 rounds rattling in a steel magazine, AKG C414)'),
  // ---- holsters, kit, cloth ----
  holsterPistol: fs(388819, 'nioczkus', 'Holster Pistol', 'holster'),
  drawPistol: fs(377145, 'nioczkus', 'Pistol Draw Unholster', 'pistol draw'),
  leatherHolster: fs(767308, 'Hano_van_Dalen', 'EQUIPTact_Leather Revolver Holster Equip_HvD_OwSFX', 'holster and pistol draw, second takes (leather holster, Zoom H6)'),
  jacket: fs(555307, 'Nox_Sound', 'Foley_Cloth_Movement_Jacket_96khz.wav', 'cloth: rifle draw, aiming, jump, respawn'),
  harness: fs(805470, 'Vrymaa', 'Harness Armour straps - Baldric or military equipment', 'kit rattle: gear, aiming, rifle draw, respawn (straps against carabiners and hooks)'),
  // ---- grenade, knife ----
  grenadePin: fs(876008, 'loganzsound', 'Grenade with Pin Handling', 'the pin pulled (a dummy grenade\'s pin and ring, AKG C414)'),
  flickSpring: fs(323372, 'WasabiWielder', 'Metal Flick Spring', 'the grenade\'s lever springing off'),
  throwSwish: fs(463763, 'hz37', 'throw swish x12 HZA 07-03-2019.wav', 'grenade throw; the knife stab\'s thrust'),
  knifeSheath: fs(462579, 'JoeDoe22', 'pulling out a sword or knife and putting it back', 'knife draw (out of its sheath, Zoom H4n)'),
  anvilKnife: fs(434338, 'draftcraft', 'Knife scrape and hit', 'knife on metal and on an unknown surface (a large knife blade on an anvil)'),
  bladeWood: fs(545557, 'rsellick', 'cheap blade metal on wood clank.wav', 'knife on wood'),
  shovelBlock: fs(881646, 'loganzsound', 'Shovel Strikes Cinderblock', 'knife on concrete (a steel blade on cinderblock)'),
  // ---- the body ----
  ledgeClimb: fs(812599, 'modusmogulus', 'Recording of a Ledge Climb (climbing to a concrete roof from a wall jump)', 'vault (Portacapture X8)'),
  bootSlide: fs(504383, 'Joao_Janz', 'Boots Gravel Feet Slide  1_5', 'slide (boots sliding on gravel, Tascam DR-40; a second take a little slower)'),
  bodyFallDirt: fs(504626, 'leonelmail', 'BODY FALL - V HVY - DIRT', 'body fall'),
  runFallWood: fs(810885, 'Vrymaa', 'Run & Fall - Wooden surface', 'body fall, second take (a fall onto a wooden floor)'),
};

/**
 * The momentary loudness each id is levelled to (LUFS, 400 ms): the synthesised sound it replaces
 * (main dca75b0), so the mix stays where it was. Hearing an enemy's steps is the game, so the footsteps
 * and landings keep today's loudness exactly: each surface's mean over its synthesised variants (the
 * listener hears them through the same distance, air and occlusion chain, so matching here matches
 * at 5, 15 and 30 m: tests/audio-foley.test.js).
 */
export const FOLEY_REFERENCE_LUFS = Object.freeze({
  // the synthesised sounds' own, measured on main dca75b0
  'dry:rifle': -30.4, 'dry:pistol': -30.1, 'mag_out:rifle': -24.2, 'mag_in:rifle': -24.2, 'mag_out:smg': -27.7, 'mag_in:smg': -25.4,
  'mag_out:bolt': -22.9, 'mag_in:bolt': -23.7, 'charge:rifle': -20.8, 'charge:smg': -21.9, 'charge:pistol': -22.4, 'charge:lmg': -19.3,
  'cycle:pump': -17.7, 'cycle:bolt_manual': -18.4, 'shell_insert': -25.0, 'belt:open': -24.5, 'belt:box_off': -18.6, 'belt:box_on': -21.9,
  'belt:lay': -24.4, 'belt:close': -23.6, 'holster': -24.2, 'draw:rifle': -21.8, 'draw:pistol': -25.0, 'ads:in': -29.6, 'ads:out': -31.4,
  'release:rifle': -23.6, 'bolt:open': -20.7, 'bolt:close': -20.5, 'pin_pull': -21.9, 'throw': -24.5, 'knife:world': -22.9,
  'knife:draw': -21.1, 'knife:stab': -23.6, 'knife:metal': -23.9, 'knife:wood': -23.7, 'knife:concrete': -23.2,
  'knife:glass': -23.4, 'knife:soft': -24.0,
  'jump': -22.6, 'vault': -19.5, 'slide': -13.4, 'gear': -28.2, 'body_fall': -21.3, 'respawn': -20.1,
  // the ammo box's landing (ds294): a box dropped at a death, heard where it fell; body_fall's level
  'ammo:land': -21.3,
  // the footsteps and landings: the mean of each surface's synthesised variants
  'step:concrete': -23.7, 'step:tile': -25.9, 'step:metal': -21.1, 'step:wood': -21.3,
  'step:gravel': -18.5, 'step:dirt': -22.8, 'step:sand': -16.5, 'step:soft': -23.7,
  'land:concrete': -17.8, 'land:tile': -19.0, 'land:metal': -14.8, 'land:wood': -17.4,
  'land:gravel': -12.8, 'land:dirt': -16.0, 'land:sand': -12.2, 'land:soft': -17.2,
});

/** Opus and MP3 bit rates of the foley (mono): short, unpitched sounds; 48 kbps Opus keeps them whole. */
export const FOLEY_RATE = Object.freeze({ webm: 48, mp3: 64 });

/** Every id this branch owns (rec-foley's scope). */
export const FOLEY_SCOPE = Object.freeze([
  'dry:rifle', 'dry:pistol',
  'mag_out:rifle', 'mag_in:rifle', 'mag_out:smg', 'mag_in:smg', 'mag_out:bolt', 'mag_in:bolt',
  'charge:rifle', 'charge:smg', 'charge:pistol', 'charge:lmg',
  'cycle:pump', 'cycle:bolt_manual', 'shell_insert',
  'belt:open', 'belt:box_off', 'belt:box_on', 'belt:lay', 'belt:close',
  'holster', 'draw:rifle', 'draw:pistol', 'ads:in', 'ads:out',
  'release:rifle', 'bolt:open', 'bolt:close',
  'pin_pull', 'throw',
  'knife:world', 'knife:draw', 'knife:stab', 'knife:metal', 'knife:wood', 'knife:concrete', 'knife:glass', 'knife:soft',
  ...FOOTSTEP_CLASSES.map((c) => `step:${c}`),
  ...FOOTSTEP_CLASSES.map((c) => `land:${c}`),
  'jump', 'vault', 'slide', 'gear', 'body_fall', 'respawn', 'ammo:land',
]);

/** Ids in scope without a recording yet, and why: they stay silent in a match (never the synth). */
export const FOLEY_NOT_COVERED = Object.freeze({});

// ------------------------------------------------------------------ helpers --

/**
 * One take: from `pre` seconds before the onset found near `t` (a quarter of the loudest sample
 * within [t - 0.05, t + 0.1]), `len` seconds long; faded in over the lead, full level for `hold`,
 * then an exponential fall (`tau`); the rumble under `hp` Hz taken off, optional low-pass `lp`,
 * dressed with `eq` biquads, normalised.
 */
function cut(h, key, t, { pre = 0.004, len = 0.3, hold = 0.06, tau = 0.08, hp = 70, lp = 0, eq = [], win = [0.05, 0.1], frac = 0.25 } = {}) {
  const x = h.mono(key);
  const on = h.onset(x, t - win[0], t + win[1], frac);
  const start = Math.max(0, on - h.sec(pre));
  const y = x.slice(start, start + h.sec(len));
  h.envelope(y, { pre: Math.max(0.0005, (on - start) / 48000), hold, tau });
  biquad(y, 'hp', hp, 0.7);
  biquad(y, 'hp', hp, 0.7);
  if (lp) biquad(y, 'lp', lp, 0.7);
  for (const [type, hz, q, db] of eq) biquad(y, type, hz, q, db);
  return h.norm(y);
}

/** The build puts 3 ms of silence before every file (endOnZero): a hit meant at `t` is placed at t - PAD. */
const PAD = 0.003;

/** Index of the loudest sample of `x` between `from` and `to` seconds. */
function loudest(h, x, from, to) {
  let best = h.sec(from);
  let v = 0;
  for (let i = h.sec(from); i < Math.min(x.length, h.sec(to)); i++) {
    if (Math.abs(x[i]) > v) {
      v = Math.abs(x[i]);
      best = i;
    }
  }
  return best;
}

/**
 * Pieces of recordings on a timeline `len` seconds long. Each part: [key, from, to, hitFrom, hitTo,
 * at, gain = 1, rate = 1]: the stretch `from`..`to` (s) of `key`, faded in and out over a few ms,
 * played at `rate` (a tape-speed change), and placed so that its loudest sample within
 * `hitFrom`..`hitTo` lands at `at` seconds into the sound (the beat; the build's padding allowed for).
 * Then the rumble under `hp` taken off, optional low-pass, `eq`, normalised.
 */
function timeline(h, len, parts, { hp = 90, lp = 0, eq = [], fade = 0.004, tail = 0.015 } = {}) {
  let out = new Float32Array(h.sec(len));
  for (const [key, from, to, hf, ht, at, gain = 1, rate = 1] of parts) {
    const x = h.mono(key);
    const a = h.sec(from);
    let y = x.slice(a, h.sec(to));
    const hit = (loudest(h, x, hf, ht) - a) / rate;
    if (rate !== 1) y = h.resample(y, rate);
    // a piece whose hit lies before it (the rest of a split take) still fades in over 2 ms
    h.fadeIn(y, hit > 0 ? Math.max(0.0005, Math.min(fade, (hit / 48000) * 0.8)) : 0.002);
    h.fadeOut(y, tail);
    const start = Math.round(h.sec(at - PAD) - hit);
    if (start < 0) {
      // the lead before the hit does not fit: it is cut (with a fade)
      y = y.slice(-start);
      h.fadeIn(y, 0.002);
      out = h.mix(out, y, gain, 0);
    } else out = h.mix(out, y, gain, start / 48000);
  }
  out = out.slice(0, h.sec(len));
  biquad(out, 'hp', hp, 0.7);
  biquad(out, 'hp', hp, 0.7);
  if (lp) biquad(out, 'lp', lp, 0.7);
  for (const [type, hz, q, db] of eq) biquad(out, type, hz, q, db);
  h.fadeOut(out, 0.02);
  return h.norm(out);
}

/** A recorded-only recipe: `make(v, h)` returns the mono signal of variant `v`. */
function rec(id, file, sources, variants, make, { trim = -48, lift = 0, maxPeakDb, ceiling, decodedMax, maxLimit = 1.5, passes, chain } = {}) {
  return {
    id,
    file,
    variants,
    channels: 1,
    rate: FOLEY_RATE,
    sources,
    recordedOnly: true,
    lift,
    // a transient is levelled under its target rather than limited by more than this (1.5 dB; a step 7)
    maxLimit,
    maxPeakDb,
    ceiling,
    decodedMax,
    // a heavily limited step takes more passes of level-then-limit to settle on its target
    passes,
    // footsteps and landings: measured through the game's chain at 5, 15 and 30 m (measured.json)
    chain,
    build(v, h) {
      return finish(h, make(v, h), trim);
    },
  };
}

/** A clean end: what falls 48 dB under the peak cut away (10 ms fade), then the build's padding. */
const finish = (h, y, db = -48) => [h.endOnZero(h.trimQuiet(y, db))];

/**
 * A landing of both boots: two heavy takes of the same walk, the second `gap` seconds after the
 * first and `second` as loud, the second boot a hair duller (it lands on the heel's shadow).
 */
function boots(h, a, b, gap, second = 0.75, lp = 5000) {
  biquad(b, 'lp', lp, 0.7);
  return h.norm(h.mix(a, h.scaleTo(b, second), 1, gap));
}

/**
 * Each surface's walk: the source, the onsets (s) of six steps (consecutive where the walk allows:
 * even and odd are the two feet), how each is cut, and the two steps a landing is made of.
 */
const WALKS = {
  // hiking boots on stone: six crisp heel-and-toe steps, dry
  concrete: { src: 'stoneBoots', steps: [0.1, 0.695, 1.26, 1.81, 2.4, 3.015], len: 0.26, tau: 0.06, hp: 90, eq: [['peak', 2500, 0.9, 2]], land: [0.1, 2.4] },
  // tiles indoors: a harder, brighter click and a short room
  tile: { src: 'tiles', steps: [2.93, 3.33, 3.695, 5.635, 4.43, 4.73], len: 0.24, tau: 0.045, hp: 110, eq: [['peak', 3200, 0.9, 2]], land: [3.33, 3.695] },
  // a metal plate: the ring of the plate under the heel
  metal: { src: 'metalPlate', steps: [12.52, 13.3, 14.105, 14.9, 15.685, 16.46], len: 0.3, tau: 0.09, hp: 110, eq: [['peak', 1800, 0.9, 2]], land: [11.69, 14.9] },
  // hollow wooden boards: the knock of the board (its cleanest steps; the rattling ones left out)
  wood: { src: 'hollowWood', steps: [0.945, 1.465, 6.33, 6.84, 16.345, 18.305], len: 0.18, tau: 0.06, hp: 120, eq: [['peak', 1600, 0.9, 3], ['loshelf', 180, 0.7, -3]], land: [6.33, 12.15] },
  // boots on gritty gravel: the crunch (run takes); its boom under 150 Hz taken off
  gravel: { src: 'gravelBoots', steps: [6.35, 7.36, 8.395, 9.41, 10.39, 2.145], len: 0.3, tau: 0.08, hp: 150, eq: [['peak', 2400, 0.8, 3]], land: [6.35, 9.41] },
  // packed dirt with a little grit
  dirt: { src: 'dirtSteps', steps: [0.33, 1.315, 2.285, 3.21, 4.185, 5.145], len: 0.3, tau: 0.08, hp: 90, eq: [['loshelf', 300, 0.7, 2]], land: [2.285, 4.185] },
  // wet sand in mountain boots: a soft crunch that slides
  sand: { src: 'wetSand', steps: [5.77, 6.74, 7.775, 8.815, 9.82, 10.845], len: 0.32, tau: 0.08, hp: 90, eq: [], land: null },
  // boots on grass: a dull thud, no ring (rubber, fabric, sandbags)
  soft: { src: 'grassBoots', steps: [0.11, 0.81, 1.495, 2.28, 3.06, 3.8], len: 0.26, tau: 0.06, hp: 100, eq: [['peak', 1200, 0.8, 2], ['hishelf', 6000, 0.7, -3]], land: [2.28, 3.06] },
};

/**
 * The heel's peak, decoded. An enemy sprinting 5 m away (the step category's level, the sprint's gain
 * and the distance gain: -12.6 dB) never out-peaks the quietest gun's shot from the same spot (the
 * P9's, -14.4 dBFS decoded at its gains, still inside its reference distance at 5 m, 6 m by its reach;
 * nominal: each play's own level jitter, a step's 14% and a shot's 7%, is not counted): both of a step's copies decode
 * to -2.5 dBFS at most (its ceiling, and `decodedMax`: one that overshoots is limited 1 dB harder and
 * encoded again). To keep today's loudness under it a step may be limited by up to 7 dB (a footstep's
 * crest is 20-24 dB, the synthesised ones' 6-8). A jump's landing (0.72 of a hard one) has room to the
 * usual -1 dBFS.
 */
export const STEP_PEAK_DB = -2.5;
export const LAND_PEAK_DB = -1;
/** How much limiting a step or a landing may take to reach today's loudness under its peak. */
export const STEP_MAX_LIMIT = 7;
export const LAND_MAX_LIMIT = 10;

/** How a step and a landing are levelled: today's loudness, under their peak, measured through the chain (walking; a jump's landing). */
const STEP_LEVEL = Object.freeze({ ceiling: 10 ** (STEP_PEAK_DB / 20), decodedMax: 10 ** (STEP_PEAK_DB / 20), maxLimit: STEP_MAX_LIMIT, passes: 24, chain: Object.freeze({ cat: 'step', gain: 0.8 }) });
const LAND_LEVEL = Object.freeze({ ceiling: 0.89, maxLimit: LAND_MAX_LIMIT, passes: 24, chain: Object.freeze({ cat: 'land', gain: 0.72 }) });

/**
 * Hollow boards ring into the top end. The steps are the family's own and stay as they were;
 * the landing is the one that was 9 dB under the landing family's brightness, and it takes the ring.
 */
const LAND_WOOD_EQ = Object.freeze([['peak', 2400, 0.8, 6], ['hishelf', 4000, 0.7, 14]]);

/** The sand landings: the jumps of the wet sand walk. */
const SAND_JUMPS = [39.325, 41.975, 47.205];

function stepRecipe(cls) {
  const w = WALKS[cls];
  return rec(`step:${cls}`, `step-${cls}`, [w.src], w.steps.length, (v, h) => cut(h, w.src, w.steps[v], { len: w.len, hold: 0.05, tau: w.tau, hp: w.hp, eq: w.eq }), STEP_LEVEL);
}

function landRecipe(cls) {
  const w = WALKS[cls];
  // the jumps' crunch builds: the loudest of it put 30 ms in, its lead faded
  if (cls === 'sand') return rec('land:sand', 'land-sand', [w.src], SAND_JUMPS.length, (v, h) => timeline(h, 0.45, [[w.src, SAND_JUMPS[v] - 0.06, SAND_JUMPS[v] + 0.5, SAND_JUMPS[v] - 0.03, SAND_JUMPS[v] + 0.2, 0.03]], { hp: w.hp }), LAND_LEVEL);
  return rec(`land:${cls}`, `land-${cls}`, [w.src], 2, (v, h) => {
    const o = { len: w.len + (cls === 'wood' ? 0.04 : 0.12), hold: 0.07, tau: w.tau * 1.5, hp: w.hp, eq: cls === 'wood' ? LAND_WOOD_EQ : w.eq };
    const [a, b] = v === 0 ? w.land : [w.land[1], w.land[0]];
    // hollow boards ring into the top end: the landing keeps it, the other surfaces do not
    return boots(h, cut(h, w.src, a, o), cut(h, w.src, b, o), v === 0 ? 0.028 : 0.036, 0.75, cls === 'wood' ? 9000 : 5000);
  }, LAND_LEVEL);
}

// ------------------------------------------------------------ handling --
// Reload beats (synth/mech.js accentOf): a charging handle home 0.205 s (rifle), 0.178 (SMG), 0.151
// (pistol), 0.259 (machine gun) into its sound, pulled back about 0.12 s before; the bolt release's
// slam at 0.036; the bolt gun's bolt back at 0.26 (open), pushed at 0.17 and locked at 0.26 (close);
// the feed cover open at 0.15 and shut at 0.07; everything else at its start.

/** The manual cycles (s): the Hammer's pump and the Longbow's bolt (shared/weapons.js). */
const PUMP_CYCLE = WEAPONS.hammer.cycleTime;
const BOLT_CYCLE = WEAPONS.longbow.cycleTime;

/** The stab's thrust peaks this far into knife:stab (mix.js KNIFE_STAB_THRUST; tests hold the two together). */
const STAB_THRUST = 0.075;

/**
 * A single hit at the start of the sound (a magazine's seat or release, a trigger, a shell): `lead`
 * seconds of what comes before it, `len` seconds in all, at `rate`.
 */
const hit = (key, t, { lead = 0.004, len = 0.3, tau = 0.08, hp = 120, lp = 0, eq = [], rate = 1, win = [0.03, 0.08] } = {}) => (h) =>
  timeline(h, len, [[key, t - win[0] - lead - 0.03, t + len * rate + 0.05, t - win[0], t + win[1], lead + PAD, 1, rate]], { hp, lp, eq, tail: Math.min(0.06, tau) });

export const FOLEY_RECIPES = [
  ...FOOTSTEP_CLASSES.map(stepRecipe),
  ...FOOTSTEP_CLASSES.map(landRecipe),

  // the kit and the body (heard in every match: loaded first after the steps)
  rec('gear', 'gear', ['harness', 'jacket'], 4, (v, h) => {
    const t = [0.47, 3.71, 6.835, 9.495][v];
    const c = [2.005, 4.78, 13.335, 13.405][v];
    return timeline(h, 0.3, [['harness', t - 0.04, t + 0.24, t - 0.02, t + 0.03, 0.06], ['jacket', c - 0.08, c + 0.2, c - 0.02, c + 0.05, 0.05, 0.6]], { hp: 200, eq: [['hishelf', 9000, 0.7, -3]] });
  }),
  // the ammo box landing (ElevenLabs, ds294): one clean thud at ~0.98 s in the take and its rounds
  // rattling after it, cut whole; variant 2 is the same landing a hair slower (the siblings' pattern)
  rec('ammo:land', 'ammo-land', ['elAmmoLand'], 2, (v, h) => {
    const y = cut(h, 'elAmmoLand', 0.98, { pre: 0.008, len: 0.4, hold: 0.06, tau: 0.1, hp: 80, win: [0.05, 0.1] });
    return v === 0 ? y : h.resample(y, 0.95);
  }),
  rec('jump', 'jump', ['wetSand', 'jacket'], 2, (v, h) => {
    const s = [49.335, 51.375][v];
    const c = [2.005, 4.78][v];
    return timeline(h, 0.4, [['wetSand', s - 0.01, s + 0.18, s - 0.02, s + 0.04, 0.012, 0.8], ['jacket', c - 0.1, c + 0.25, c - 0.02, c + 0.05, 0.08]], { hp: 120 });
  }),
  rec('vault', 'vault', ['ledgeClimb'], 2, (v, h) => timeline(h, 0.62, [['ledgeClimb', 0, 0.75, 0.02, 0.08, 0.012, 1, [1, 0.96][v]]], { hp: 100 })),
  rec('slide', 'slide', ['bootSlide'], 2, (v, h) => timeline(h, 0.95, [['bootSlide', 0.03, 1.15, 0.05, 0.25, 0.04, 1, [1, 0.93][v]]], { hp: 120, eq: [['peak', 2500, 0.8, 2]] })),
  rec('body_fall', 'body-fall', ['bodyFallDirt', 'runFallWood'], 2, (v, h) => (v === 0
    ? timeline(h, 0.9, [['bodyFallDirt', 0.05, 1.4, 0.5, 0.6, 0.18]], { hp: 70 })
    : timeline(h, 0.9, [['runFallWood', 13.7, 14.9, 13.78, 13.85, 0.16]], { hp: 70 }))),
  // three takes: three different turns of the kit (jacket and straps at other spots in their recordings)
  rec('respawn', 'respawn', ['jacket', 'harness'], 3, (v, h) => timeline(h, 0.75, [
    ['jacket', [13.2, 1.8, 3.6][v], [13.6, 2.2, 4.0][v], [13.3, 1.95, 3.72][v], [13.42, 2.05, 3.85][v], 0.12],
    ['harness', [12.45, 3.68, 6.82][v], [12.8, 3.86, 7.0][v], [12.5, 3.69, 6.83][v], [12.76, 3.75, 6.9][v], 0.3, 0.7],
    ['harness', [16.38, 9.47, 11.58][v], [16.7, 9.62, 11.75][v], [16.4, 9.48, 11.59][v], [16.56, 9.53, 11.65][v], 0.5, 0.5],
  ], { hp: 150 })),

  // drawing, holstering, aiming
  rec('holster', 'holster', ['holsterPistol', 'leatherHolster'], 2, (v, h) => (v === 0
    ? timeline(h, 0.5, [['holsterPistol', 0.0, 0.75, 0.3, 0.45, 0.22]], { hp: 120 })
    : timeline(h, 0.5, [['leatherHolster', 2.0, 2.6, 2.2, 2.35, 0.22]], { hp: 120 }))),
  rec('draw:pistol', 'draw-pistol', ['drawPistol', 'leatherHolster'], 2, (v, h) => (v === 0
    ? timeline(h, 0.45, [['drawPistol', 0.0, 0.6, 0.25, 0.35, 0.26]], { hp: 120 })
    : timeline(h, 0.45, [['leatherHolster', 11.8, 12.4, 12.0, 12.15, 0.26]], { hp: 120 }))),
  rec('draw:rifle', 'draw-rifle', ['jacket', 'ar15Handling', 'harness'], 2, (v, h) => timeline(h, 0.45, [
    ['jacket', [1.8, 4.6][v], [2.2, 5.0][v], [1.95, 4.72][v], [2.05, 4.85][v], 0.06, 0.8],
    ['ar15Handling', [0.95, 8.15][v], [1.25, 8.45][v], [0.98, 8.2][v], [1.05, 8.3][v], 0.2, 0.7],
    ['harness', [6.8, 9.47][v], [7.0, 9.6][v], [6.82, 9.48][v], [6.86, 9.52][v], 0.27, 0.5],
  ], { hp: 140 })),
  rec('ads:in', 'ads-in', ['jacket', 'harness'], 3, (v, h) => timeline(h, 0.26, [
    ['jacket', [13.25, 3.6, 2.0][v], [13.5, 3.85, 2.25][v], [13.3, 3.62, 2.0][v], [13.45, 3.72, 2.1][v], 0.05],
    ['harness', [3.68, 1.45, 5.78][v], [3.85, 1.6, 5.95][v], [3.69, 1.46, 5.79][v], [3.75, 1.5, 5.83][v], 0.1, 0.45],
  ], { hp: 180 })),
  rec('ads:out', 'ads-out', ['jacket', 'harness'], 3, (v, h) => timeline(h, 0.26, [
    ['jacket', [4.7, 1.85, 13.3][v], [4.95, 2.1, 13.55][v], [4.75, 1.95, 13.38][v], [4.85, 2.05, 13.45][v], 0.04, 1, 0.92],
    ['harness', [9.47, 8.26, 0.45][v], [9.62, 8.4, 0.6][v], [9.48, 8.27, 0.46][v], [9.53, 8.31, 0.5][v], 0.05, 0.35, 0.92],
  ], { hp: 160, lp: 9000 })),

  // dry fire: the trigger let go on an empty chamber
  rec('dry:rifle', 'dry-rifle', ['r870Trigger'], 3, (v, h) => hit('r870Trigger', [20.99, 26.645, 31.5][v], { len: 0.14, tau: 0.03, hp: 300 })(h)),
  rec('dry:pistol', 'dry-pistol', ['g17Trigger'], 3, (v, h) => hit('g17Trigger', [5.56, 13.435, 1.565][v], { len: 0.12, tau: 0.025, hp: 400 })(h)),

  // magazines (the release, or the seat, is the sound's start)
  rec('mag_out:rifle', 'rifle-mag-out', ['ar15Handling'], 2, (v, h) => hit('ar15Handling', [4.99, 3.07][v], { len: 0.3, tau: 0.08, hp: 140 })(h)),
  rec('mag_in:rifle', 'rifle-mag-in', ['ar15Handling'], 3, (v, h) => hit('ar15Handling', [5.535, 6.95, 18.105][v], { lead: 0.025, len: 0.2, tau: 0.07, hp: 120 })(h)),
  rec('mag_out:smg', 'smg-mag-out', ['g17Mag2'], 2, (v, h) => hit('g17Mag2', [18.07, 31.915][v], { len: 0.28, tau: 0.07, hp: 160, rate: 0.95, eq: [['loshelf', 400, 0.7, 2]] })(h)),
  rec('mag_in:smg', 'smg-mag-in', ['g17Mag2'], 2, (v, h) => hit('g17Mag2', [27.7, 45.665][v], { lead: 0.02, len: 0.26, tau: 0.06, hp: 160, rate: 0.95, eq: [['loshelf', 400, 0.7, 2]] })(h)),
  rec('mag_out:bolt', 'bolt-mag-out', ['ar15Handling'], 2, (v, h) => hit('ar15Handling', [3.07, 4.99][v], { len: 0.32, tau: 0.09, hp: 110, rate: 0.9 })(h)),
  // (a .300 Win Mag box magazine from field footage was tried: its wind was too loud under it)
  rec('mag_in:bolt', 'bolt-mag-in', ['ar15Handling'], 2, (v, h) => hit('ar15Handling', [5.535, 6.95][v], { lead: 0.02, len: [0.25, 0.2][v], tau: 0.08, hp: 110, rate: 0.9 })(h)),

  // charging handles: pulled back, let go, home on the beat
  rec('charge:rifle', 'rifle-charge', ['ar15Handling'], 2, (v, h) => (v === 0
    ? timeline(h, 0.5, [['ar15Handling', 0.98, 1.17, 1.05, 1.15, 0.085], ['ar15Handling', 1.36, 1.58, 1.37, 1.42, 0.205]], { hp: 110 })
    : timeline(h, 0.5, [['ar15Handling', 15.98, 16.25, 16.1, 16.22, 0.085], ['ar15Handling', 16.6, 17.0, 16.61, 16.68, 0.205]], { hp: 110 }))),
  rec('charge:smg', 'smg-charge', ['ar15Handling'], 2, (v, h) => (v === 0
    ? timeline(h, 0.45, [['ar15Handling', 15.98, 16.25, 16.1, 16.22, 0.065, 1, 1.06], ['ar15Handling', 16.6, 17.0, 16.61, 16.68, 0.178, 1, 1.06]], { hp: 150 })
    : timeline(h, 0.45, [['ar15Handling', 0.98, 1.17, 1.05, 1.15, 0.065, 1, 1.08], ['ar15Handling', 1.36, 1.58, 1.37, 1.42, 0.178, 1, 1.08]], { hp: 150 }))),
  rec('charge:pistol', 'pistol-charge', ['g17Slide2'], 2, (v, h) => (v === 0
    ? timeline(h, 0.4, [['g17Slide2', 3.7, 3.9, 3.78, 3.88, 0.06], ['g17Slide2', 5.08, 5.4, 5.1, 5.15, 0.151]], { hp: 200 })
    : timeline(h, 0.4, [['g17Slide2', 8.94, 9.15, 9.0, 9.12, 0.06], ['g17Slide2', 10.9, 11.2, 10.92, 10.96, 0.151]], { hp: 200 }))),
  // the machine gun's handle: the AR-15's two charging takes at a heavier tape speed (a Barrett
  // recording from field footage was tried: its wind and crowd were too loud under it)
  rec('charge:lmg', 'lmg-charge', ['ar15Handling'], 2, (v, h) => (v === 0
    ? timeline(h, 0.6, [['ar15Handling', 0.98, 1.17, 1.05, 1.15, 0.12, 1, 0.84], ['ar15Handling', 1.36, 1.58, 1.37, 1.42, 0.259, 1, 0.84]], { hp: 90 })
    : timeline(h, 0.6, [['ar15Handling', 15.98, 16.25, 16.1, 16.22, 0.12, 0.7, 0.84], ['ar15Handling', 16.6, 17.0, 16.61, 16.68, 0.259, 1, 0.84]], { hp: 90 }))),
  rec('release:rifle', 'rifle-release', ['ar15Handling'], 2, (v, h) => (v === 0
    ? timeline(h, 0.4, [['ar15Handling', 9.15, 9.55, 9.17, 9.22, 0.036]], { hp: 110 })
    : timeline(h, 0.4, [['ar15Handling', 16.62, 16.9, 16.62, 16.68, 0.036, 1, 1.03]], { hp: 110 }))),

  // the bolt gun's bolt (one Mauser 98k cycle, cut at its quiet points and put on the view's beats)
  // the bolt hits its rear stop (0.23 s into the take) and bounces (0.27 s, a hair louder): the bounce is taken down a little so the stop is the beat
  rec('bolt:open', 'bolt-open', ['m98k'], 2, (v, h) => timeline(h, 0.5, [['m98k', 0.04, 0.255, 0.21, 0.25, 0.26, 1, [1, 0.97][v]], ['m98k', 0.255, 0.45, 0.21, 0.25, 0.26, 0.7, [1, 0.97][v]]], { hp: 100 })),
  rec('bolt:close', 'bolt-close', ['m98k'], 2, (v, h) => timeline(h, 0.45, [
    ['m98k', 1.28, 1.41, 1.3, 1.37, 0.17, 1, [1, 0.97][v]],
    ['m98k', 1.44, 1.75, 1.46, 1.52, 0.26, 0.9, [1, 0.97][v]],
  ], { hp: 100 })),
  // view/actions.js BOLT_PULL and BOLT_LIFT over the Longbow's cycleTime: back at 0.27 of it, home at 0.53, locked at 0.63
  rec('cycle:bolt_manual', 'bolt-cycle', ['m98k'], 2, (v, h) => timeline(h, 0.95, [
    ['m98k', 0.04, 0.255, 0.21, 0.25, 0.27 * BOLT_CYCLE, 1, [1, 0.97][v]],
    ['m98k', 0.255, 0.45, 0.21, 0.25, 0.27 * BOLT_CYCLE, 0.7, [1, 0.97][v]],
    ['m98k', 1.28, 1.41, 1.3, 1.37, 0.53 * BOLT_CYCLE, 1, [1, 0.97][v]],
    ['m98k', 1.44, 1.75, 1.46, 1.52, 0.63 * BOLT_CYCLE, 0.9, [1, 0.97][v]],
  ], { hp: 100 })),

  // the pump: view/actions.js PUMP over the Hammer's cycleTime: the back stroke's stop at 0.3 of it, home at 0.7
  rec('cycle:pump', 'pump', ['r870Pump'], 3, (v, h) => {
    const [b, f] = [[12.53, 12.665], [62.67, 62.805], [71.23, 71.355]][v];
    return timeline(h, 0.65, [['r870Pump', b - 0.08, b + 0.09, b - 0.01, b + 0.08, 0.3 * PUMP_CYCLE, 0.55], ['r870Pump', f - 0.03, f + 0.12, f - 0.01, f + 0.04, 0.7 * PUMP_CYCLE]], { hp: 120 });
  }),
  // (the Remington 870 handling take's paired clicks were its safety and action lock, not shells: left out)
  rec('shell_insert', 'shell-insert', ['shotgunLoading'], 4, (v, h) => hit('shotgunLoading', [4.385, 6.64, 7.08, 7.245][v], { lead: 0.02, len: 0.18, tau: 0.05, hp: 350, win: [0.02, 0.06] })(h)),

  // the machine gun's belt box (a steel ammunition box): the cover, the box, the belt
  rec('belt:open', 'belt-open', ['ammoBox'], 2, (v, h) => timeline(h, 0.5, [['ammoBox', [3.9, 9.25][v], [4.7, 9.7][v], [4.13, 9.48][v], [4.2, 9.54][v], 0.15]], { hp: 110 })),
  rec('belt:close', 'belt-close', ['ammoBox'], 2, (v, h) => timeline(h, 0.5, [['ammoBox', [28.38, 51.95][v], [29.0, 52.6][v], [28.44, 52.02][v], [28.52, 52.1][v], 0.07]], { hp: 100 })),
  rec('belt:box_off', 'belt-box-off', ['ammoBox'], 2, (v, h) => hit('ammoBox', [36.92, 19.125][v], { len: 0.45, tau: 0.12, hp: 100 })(h)),
  rec('belt:box_on', 'belt-box-on', ['ammoBox'], 2, (v, h) => hit('ammoBox', [40.025, 40.21][v], { len: [0.16, 0.3][v], tau: 0.12, hp: 100, win: [0.02, 0.05] })(h)),
  rec('belt:lay', 'belt-lay', ['snapCaps'], 2, (v, h) => timeline(h, 0.42, [['snapCaps', [0.7, 0.15][v], [1.15, 0.6][v], [0.75, 0.17][v], [0.9, 0.22][v], 0.03]], { hp: 300 })),

  // the frag: the pin and ring pulled, the lever springing off; the throw
  rec('pin_pull', 'pin-pull', ['grenadePin', 'flickSpring'], 2, (v, h) => timeline(h, 0.4, [
    // the same tug of the ring, the second a hair slower and its lever later (another clink overshot the codec by 3 dB)
    ['grenadePin', 3.4, 3.6, 3.44, 3.5, 0.04, 1, [1, 0.96][v]],
    ['flickSpring', 0.28, 0.5, 0.3, 0.36, [0.19, 0.22][v], 0.6, [1, 0.97][v]],
  ], { hp: 300 })),
  rec('throw', 'throw', ['throwSwish'], 3, (v, h) => {
    const t = [0.39, 4.69, 7.13][v];
    return timeline(h, 0.45, [['throwSwish', t - 0.22, t + 0.3, t - 0.05, t + 0.12, 0.16]], { hp: 150, eq: [['peak', 2400, 0.8, 8], ['hishelf', 5000, 0.7, 5]] });
  }),

  // the knife
  rec('knife:draw', 'knife-draw', ['knifeSheath'], 2, (v, h) => {
    const t = [0.725, 6.56][v];
    return timeline(h, 0.3, [['knifeSheath', t - 0.12, t + 0.2, t - 0.03, t + 0.08, 0.13]], { hp: 300 });
  }),
  // the thrust: a whoosh slowed to a heavier push (the swing's own recordings, and a throw's), peaking on the strike
  rec('knife:stab', 'knife-stab', ['whipWoosh', 'cableSwoosh', 'throwSwish'], 3, (v, h) => timeline(h, 0.3, [[
    ['whipWoosh', 'cableSwoosh', 'throwSwish'][v], [0, 0.05, 4.45][v], [0.3, 0.6, 4.95][v], [0.04, 0.2, 4.6][v], [0.13, 0.33, 4.8][v], STAB_THRUST, 1, [0.82, 0.82, 0.8][v],
  ]], { hp: 120, lp: 9000, eq: [['peak', 2800, 0.8, 6], ['hishelf', 6000, 0.7, 4]] })),
  rec('knife:metal', 'knife-metal', ['anvilKnife'], 3, (v, h) => hit('anvilKnife', [20.345, 26.765, 33.04][v], { len: 0.32, tau: 0.09, hp: 300, win: [0.02, 0.04] })(h)),
  rec('knife:world', 'knife-world', ['anvilKnife'], 2, (v, h) => hit('anvilKnife', [9.59, 3.54][v], { len: 0.3, tau: 0.07, hp: 300, lp: 9000, win: [0.02, 0.04] })(h)),
  rec('knife:wood', 'knife-wood', ['bladeWood'], 3, (v, h) => hit('bladeWood', [3.085, 5.55, 7.0][v], { len: 0.22, tau: 0.05, hp: 120, win: [0.02, 0.04] })(h)),
  rec('knife:concrete', 'knife-concrete', ['shovelBlock'], 3, (v, h) => hit('shovelBlock', [1.615, 2.42, 4.835][v], { len: 0.24, tau: 0.05, hp: 250, rate: 1.15, win: [0.02, 0.04] })(h)),
  // glass: the light strike of the pane, its clatter, and the snap of the hit on the same beat
  rec('knife:glass', 'knife-glass', ['kImpGlass1', 'glassClatter', 'snapper'], 3, (v, h) => {
    const c = [5.78, 6.74, 8.44][v];
    const s = [1.42, 4.56, 5.91][v];
    return timeline(h, 0.2, [
      ['kImpGlass1', 0, 0.18, 0, 0.06, 0.004, 1, [1, 1.05, 0.95][v]],
      ['glassClatter', c - 0.02, c + 0.16, c - 0.01, c + 0.02, 0.004, 0.8],
      ['snapper', s - 0.02, s + 0.09, s - 0.01, s + 0.03, 0.004, 0.55],
    ], { hp: 300 });
  }),
  // soft: a dull thud (the soft target) over the punch of rubber; no ring, little top
  rec('knife:soft', 'knife-soft', ['kImpSoft1', 'tyrePunch'], 3, (v, h) => {
    const t = [0.765, 3.5, 6.35][v];
    return timeline(h, 0.22, [
      ['kImpSoft1', 0, 0.18, 0, 0.05, 0.004, 1, [1, 0.94, 1.06][v]],
      ['tyrePunch', t - 0.03, t + 0.2, t - 0.02, t + 0.04, 0.004, 0.6, [1, 0.95, 1.05][v]],
    ], { hp: 120, lp: 5000 });
  }),
];

void hp1;
void lp1;
