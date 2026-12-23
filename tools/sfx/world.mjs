// rec-world: the world, impacts, body and ambience, recorded (CONTRACT 9.11, client/src/audio/recordedOnly.js).
// Every sound here is made from field or studio recordings (tools/sfx/sources.mjs, the rec-world block): cut,
// faded, filtered, resampled, layered with other recordings, loudness-matched and chosen. Nothing is
// synthesised: this module imports the filters of dspCore.js and the cut and loop helpers of lib.mjs and
// nothing else (tests/audio-world.test.js pins it).
//
// Loudness: each sound is normalised to the loudness of the synthesised sound it replaces (WORLD_REFERENCE,
// measured by tools/sfx/reference.mjs on main dca75b0, 2026-11-30): the loudest 400 ms (momentary) for a
// one-shot, the mean over the whole loop for a bed or an emitter, so the mix stays where it was; `lift` dB
// where a sound is meant to sit differently.

import { biquad, hp1 } from '../../client/src/audio/synth/dspCore.js';
import { circularBody, alignedLength } from './lib.mjs';

/** The synthesised sounds' loudness (LUFS): momentary maximum, or for loops (`level: 'mean'`) the mean. */
export const WORLD_REFERENCE = Object.freeze({
  'distant:kr7': -20.6, 'distant:warden': -18.4, 'distant:vesper': -21.1, 'distant:hammer': -19.1,
  'distant:longbow': -17.6, 'distant:bulwark': -19.6, 'distant:p9': -22.8, 'distant:judge': -19.4,
  'distant:meridian': -18.0,
  // The Mantis .45 machine pistol: a .45 is a big cartridge, so its far report sits between the
  // P9's thin one and the Judge's deep one.
  'distant:mantis': -21.4,
  // The Hydra RPG launcher: variant 0 of the synthesised far report measured -19.1 LUFS
  // momentary (tools/sfx/reference.mjs), where the Hammer-12's far report also sits.
  'distant:hydra': -19.1,
  // The Cinder-12: the same 12 gauge as the Hammer-12, so its far report sits where the
  // pump's sits.
  'distant:cinder': -19.1,
  'impact:stone': -18.8, 'impact:plaster': -18.1, 'impact:dirt': -17.7, 'impact:sand': -15.5, 'impact:metal': -18.0,
  'impact:wood': -19.0, 'impact:glass': -15.7, 'impact:rubber': -21.2, 'impact:soft': -21.5, 'impact:flesh': -20.7,
  ricochet: -13.9, crack: -21.1, whizz: -18.7,
  'shell:rifle:hard': -22.2, 'shell:rifle:metal': -20.7, 'shell:rifle:wood': -21.9,
  'shell:pistol:hard': -23.6, 'shell:pistol:metal': -20.5, 'shell:pistol:wood': -27.4,
  'shell:shotgun:hard': -24.8, 'shell:shotgun:metal': -23.1, 'shell:shotgun:wood': -23.8,
  'bounce:hard': -18.9, 'bounce:metal': -15.6, 'bounce:wood': -19.7, 'bounce:soft': -20.5,
  'explosion:frag': -7.3, 'explosion:frag_far': -13.2, 'explosion:flash': -10.5, 'explosion:smoke': -13.5,
  tinnitus: -11.2, heartbeat: -23.3, 'hit:taken': -23.5, breath: -19.3, gasp: -21.0, land_thud: -21.8,
  // loops: the mean loudness
  'amb:wind': -17.9, 'amb:desert': -18.3, 'amb:range': -19.6, 'amb:harbour': -19.9, 'amb:room': -22.2,
  'emit:generator': -22.5, 'emit:ac': -23.5, 'emit:fire': -21.2,
  'amb:gull': -19.8, 'amb:creak': -22.3, 'amb:buoy': -14.4, 'amb:dog': -21.9, 'amb:flap': -19.4,
  'amb:shutter': -19.9, 'amb:crow': -20.7, 'amb:halyard': -17.5, 'amb:gust': -21.8,
});

/** Opus (WebM) and MP3 bit rates (kbps) by kind of sound. */
const RATE = Object.freeze({
  // transients: impacts, the crack, casings, bounces, the body
  sharp: { webm: 56, mp3: 80 },
  // reports and blasts with a tail
  tail: { webm: 48, mp3: 72 },
  // far one-shots of the place
  far: { webm: 36, mp3: 56 },
  // a stereo bed of noise (wind, water, room tone): Opus codes noise well at a low rate
  bed: { webm: 32, mp3: 48 },
  // a mono emitter loop
  emitter: { webm: 32, mp3: 48 },
});

/** The margin (s) of its own sound either side of a loop: past any codec's priming and padding. */
const LOOP_PAD = 0.12;

// ------------------------------------------------------------------ helpers --

/** In place: high-pass (two biquads, 24 dB/octave), low-pass, and [type, Hz, Q, dB] biquads. */
function shape(y, o) {
  if (o.hp) {
    biquad(y, 'hp', o.hp, 0.707);
    biquad(y, 'hp', o.hp, 0.707);
  }
  if (o.lp) biquad(y, 'lp', o.lp, 0.707);
  for (const [type, hz, q, db] of o.eq || []) biquad(y, type, hz, q, db);
  return y;
}

/** The channel of a source a take reads: mono (the sum), or one channel (`ch` 0 or 1) of a stereo recording. */
function channel(h, src, ch) {
  return ch === undefined ? h.mono(src) : h.stereo(src)[ch];
}

/**
 * One take of a recording: the loudest moment between `at - win` and `at + win` seconds (`win` 0: exactly
 * at `at`), cut from `pre` seconds before its onset (the first sample at `frac` of that moment's peak),
 * `len` seconds long; full level for `hold` after the onset, then an exponential fall (`tau`), and a fade
 * over the last fifth so it ends on nothing. `rate` plays it faster or slower (pitch and length together);
 * `hp`, `lp`, `eq` filter it. Mono.
 */
function take(h, src, at, o = {}) {
  const x = channel(h, src, o.ch);
  const win = o.win ?? 0.06;
  let on;
  if (win > 0) {
    const pk = h.loudestAt(x, Math.max(0, at - win), at + win);
    on = h.onset(x, Math.max(0, pk / 48000 - 0.03), pk / 48000 + 0.03, o.frac ?? 0.25);
  } else {
    on = h.sec(at);
  }
  const pre = o.pre ?? 0.002;
  let y = h.take(x, on, pre * 1000, o.len ?? 0.3);
  // filter before the envelope: a high-pass rings on the cut's edges otherwise
  shape(y, o);
  y = h.envelope(y, { pre, hold: o.hold ?? 0.03, tau: o.tau ?? 0.08 });
  h.fadeOut(y, Math.min(y.length / 48000 / 5, o.fade ?? 0.08));
  if (o.rate && o.rate !== 1) y = h.resample(y, o.rate);
  return y;
}

/**
 * A variant made of layers: the first take at full level, each further one scaled to `gain` of the
 * first's peak and placed `delay` seconds in; then `post` filters, a trim of what falls under `trim` dB,
 * and the clean ends every file gets (build.mjs endOnZero).
 */
function layered(h, layers, post = {}) {
  let out = null;
  for (const [src, at, o = {}] of layers) {
    const y = take(h, src, at, o);
    if (!out) out = h.norm(y);
    else out = h.mix(out, h.scaleTo(y, o.gain ?? 0.5), 1, o.delay ?? 0);
  }
  shape(out, post);
  if (post.trim) out = h.trimQuiet(out, post.trim);
  return h.endOnZero(h.norm(out));
}

/** The source keys a list of variants reads, in order of first use. */
const keysOf = (variants) => [...new Set(variants.flatMap((layers) => layers.map(([src]) => src)))];

/**
 * A one-shot: `variants`, each a list of layers [source key, seconds, take options] (layered()).
 * `post`: filters and trim after the layers are mixed.
 */
function oneShot(id, file, variants, { rate = RATE.sharp, post = {}, lift = 0, ceiling } = {}) {
  return {
    id, file, group: 'world', variants: variants.length, channels: 1, rate, sources: keysOf(variants), lufs: WORLD_REFERENCE[id], lift, ceiling,
    build(v, h) {
      return [layered(h, variants[v], post)];
    },
  };
}

/**
 * A loop (a bed, the room tone, an emitter): `len` seconds of `src` from `from`, filtered as a longer
 * stretch (no filter edge inside the loop), made seamless (lib.circularBody: its first `xfade` seconds
 * crossfade from what followed the cut; `align`: an engine's loop length is nudged to join its hum in
 * phase), stereo or mono. build.mjs normalises it by its mean loudness and pads it with itself (LOOP_PAD)
 * for the loop points.
 */
function loop(id, file, src, { from, len, xfade = 1.5, channels = 2, rate, gain = 1, align = 0, takes = [], ...o }) {
  // DS295: `takes` are further full takes of the same loop (the emitters' ElevenLabs alternates):
  // each is its own source and cut, under the same filters and baseline as the first take unless it
  // says otherwise, and ships as the next variant with its own loop pair (build.mjs `loops`).
  const specs = [{ src, from, len, xfade, gain, align }, ...takes.map((t) => ({ xfade, gain, align, ...t }))];
  return {
    id, file, group: 'world', variants: specs.length, channels, rate, sources: specs.map((s) => s.src), lufs: WORLD_REFERENCE[id], lift: o.lift || 0, level: 'mean', loopPad: LOOP_PAD, ceiling: o.ceiling || 0.79,
    build(v, h) {
      const s = specs[v];
      const filt = { ...o };
      for (const k of ['hp', 'lp', 'eq']) if (s[k] !== undefined) filt[k] = s[k];
      const raw = channels === 2 ? h.stereo(s.src) : [h.mono(s.src)];
      const a = h.sec(Math.max(0, s.from - 1));
      const b = h.sec(s.from + s.len + s.xfade + 1);
      const seg = raw.map((c) => {
        const y = c.slice(a, b);
        hp1(y, 18);
        shape(y, filt);
        if (s.gain !== 1) for (let i = 0; i < y.length; i++) y[i] *= s.gain;
        return y;
      });
      // an engine's hum: the length nudged (within `align` s) to join it in phase, then an equal-gain crossfade
      if (s.align > 0) {
        const [L, r] = alignedLength(seg, h.sec(s.from) - a, h.sec(s.len), h.sec(s.xfade), h.sec(s.align));
        return circularBody(seg, h.sec(s.from) - a, L, h.sec(s.xfade), r > 0.5);
      }
      return circularBody(seg, h.sec(s.from) - a, h.sec(s.len), h.sec(s.xfade));
    },
  };
}

// ------------------------------------------------------------------ recipes --
// Distant reports (the far layer of gunfire beyond 60 m, CONTRACT 9.11): real shots heard from far off,
// matched by class. The engine adds the distance (delay, air absorption, its outdoor reverb), so each is cut
// with only its own first echo and the mid-band bite that says what fired.
const DISTANT = [
  // KR-7 (5.56 assault rifle): an AR-15 fired 50 yards from the microphone, then a rifle on a range
  // with its natural reverb and a semi-automatic rifle shot: three takes, so a match does not hear
  // the same far shot again and again (the owner, 2026-12-06; the same AR-15 take re-cut a hair
  // slower was dropped 2026-12-24, ds299: envelope correlation 0.999 with the first take).
  oneShot('distant:kr7', 'dist-kr7', [
    [['distAr15', 0.6, { len: 1.25, hold: 0.06, tau: 0.32, hp: 140, eq: [['peak', 1800, 0.9, 2]] }]],
    [['distRifleNat', 4.23, { len: 1.25, hold: 0.06, tau: 0.32, hp: 140, eq: [['peak', 1700, 0.9, 2]] }]],
    [['distSemi', 0.09, { len: 1.25, hold: 0.06, tau: 0.32, hp: 140, rate: 1.02, eq: [['peak', 1600, 0.9, 2]] }]],
  ], { rate: RATE.tail }),
  // Warden (.308 battle rifle): an M110 (7.62 NATO) on a range, its echo off the hills; then a rifle
  // whose blasts boom off the range and shots in the woods, both cut a shade slower than the M110
  // (the M110 take re-cut slower was dropped 2026-12-24, ds299: correlation 0.995 with the first).
  oneShot('distant:warden', 'dist-warden', [
    [['distM110', 0.02, { len: 1.3, hold: 0.08, tau: 0.38, hp: 110, eq: [['peak', 900, 0.8, 2]] }]],
    [['distRifleBoom', 12.24, { len: 1.3, hold: 0.08, tau: 0.38, hp: 110, eq: [['peak', 850, 0.8, 2]] }]],
    [['distWoods', 8.4, { len: 1.3, hold: 0.08, tau: 0.38, hp: 110, rate: 0.94, eq: [['peak', 800, 0.8, 2]] }]],
  ], { rate: RATE.tail }),
  // Vesper-9 (9 mm SMG): a 9 mm pistol on an outdoor range, 15 m off, then a single distant pistol
  // gunshot and another round of the same range session (the range's second round was dropped
  // 2026-12-24, ds299: same recording as the first take, correlation 0.947, centroid within 5 Hz).
  oneShot('distant:vesper', 'dist-vesper', [
    [['dist9mm', 0.62, { len: 0.8, hold: 0.03, tau: 0.16, hp: 220, eq: [['peak', 2200, 0.9, 3]] }]],
    [['distPistolFar', 0.02, { len: 0.8, hold: 0.03, tau: 0.16, hp: 220, eq: [['peak', 2100, 0.9, 3]] }]],
    [['distRange9mm', 3.54, { len: 0.8, hold: 0.03, tau: 0.16, hp: 220, rate: 1.03, eq: [['peak', 2200, 0.9, 3]] }]],
  ], { rate: RATE.tail }),
  // Hammer-12 (12 gauge): shotguns at a pheasant shoot, at their varying distances, then a war scene's
  // distant shotguns and a very distant shot.
  // (the pheasant shoot's second shooter was dropped 2026-12-24, ds299: same recording as the
  // first take, and a spectral outlier — centroid 129 Hz, 11.7 dB under a 200 Hz high-pass.)
  oneShot('distant:hammer', 'dist-hammer', [
    [['distShotguns', 2.42, { len: 1.0, hold: 0.05, tau: 0.3, hp: 90, eq: [['peak', 450, 0.9, 2]] }]],
    [['distShotgunWar', 172.52, { len: 1.0, hold: 0.05, tau: 0.3, hp: 90, eq: [['peak', 420, 0.9, 2]] }]],
    [['distVeryFar', 1.47, { len: 0.72, hold: 0.05, tau: 0.25, hp: 90, rate: 1.04, eq: [['peak', 450, 0.9, 2]] }]],
  ], { rate: RATE.tail }),
  // Cinder-12 (semi-automatic 12 gauge): the pheasant shoot's other shooters, cut shorter and
  // brighter than the Hammer-12's far report (a semi-automatic's blast is a snap and a tail, not
  // a long dark boom), then the war scene's distant shotguns, the same way round.
  // (the pheasant shoot's second shooter was dropped 2026-12-24, ds299: same recording as the
  // first take, correlation 0.817 — the war scene pair that remains correlates less, 0.648.)
  oneShot('distant:cinder', 'dist-cinder', [
    [['distShotguns', 0.67, { len: 0.85, hold: 0.05, tau: 0.26, hp: 100, eq: [['peak', 620, 0.9, 2]] }]],
    [['distShotgunWar', 170.77, { len: 0.85, hold: 0.05, tau: 0.26, hp: 100, eq: [['peak', 620, 0.9, 2]] }]],
    [['distShotgunWar', 174.49, { len: 0.85, hold: 0.05, tau: 0.26, hp: 100, rate: 1.03, eq: [['peak', 600, 0.9, 2]] }]],
  ], { rate: RATE.tail }),
  // Longbow (.338): the loudest rifle in the game, heard across the valley, the longest tails of the
  // far layer. Its own take - a hunt in Provence - carried no mid-band at all (20 dB under the
  // family's, and one of its four was 43 dB under: a gunshot in a big reverb has no crack in it
  // at all), so the report is built from the rifle shots that do: a rifle with a natural reverb, a
  // booming blast, and the shots in the woods.
  // (the natural-reverb recording's second round was dropped 2026-12-24, ds299: correlation
  // 0.986 with the first take, centroid within 16 Hz; the woods take correlates negatively.)
  oneShot('distant:longbow', 'dist-longbow', [
    [['distRifleNat', 3.78, { len: 1.6, hold: 0.08, tau: 0.5, hp: 60, eq: [['peak', 1200, 0.8, 4], ['peak', 2600, 0.9, 4]] }]],
    [['distRifleBoom', 2.94, { len: 1.6, hold: 0.08, tau: 0.5, hp: 60, eq: [['peak', 1200, 0.8, 4], ['peak', 2600, 0.9, 4]] }]],
    [['distWoods', 13.06, { len: 1.6, hold: 0.08, tau: 0.5, hp: 60, rate: 0.97, eq: [['peak', 1200, 0.8, 4], ['peak', 2600, 0.9, 4]] }]],
  ], { rate: RATE.tail }),
  // Bulwark (5.56 LMG): the same cartridge as the KR-7, so the same far AR-15, heavier and shorter (a burst's
  // rounds tread on each other's tails); the cadence says machine gun. (A far M240 recording was tried: its
  // rounds are 0.18 s apart, and no single round's tail can be cut free.) Then two rounds of a distant
  // three round burst: the machine gun's own report, one round each.
  // (the AR-15 take re-cut at a second tape speed was dropped 2026-12-24, ds299: correlation
  // 0.987 with the first take — the same shot twice, not two shots.)
  oneShot('distant:bulwark', 'dist-bulwark', [
    [['distAr15', 0.6, { len: 0.8, hold: 0.04, tau: 0.2, hp: 110, rate: 0.93, eq: [['peak', 900, 0.8, 3]] }]],
    [['distBurst', 0.11, { len: 0.8, hold: 0.04, tau: 0.2, hp: 110, rate: 0.95, eq: [['peak', 900, 0.8, 3]] }]],
    [['distBurst', 0.36, { len: 0.8, hold: 0.04, tau: 0.2, hp: 110, rate: 0.92, eq: [['peak', 850, 0.8, 3]] }]],
  ], { rate: RATE.tail }),
  // Meridian .300: the AR-15 at 50 yards, a different round of it (the second and third firing of
  // that recording), cut darker and longer than the KR-7's: a .300 keeps its weight further out. Then a
  // rifle with a natural reverb and a plain distant gunshot, the same weight kept.
  // (the AR-15's third round was dropped 2026-12-24, ds299: same recording as the first take,
  // correlation 0.969; the plain distant gunshot that remains is the spectral outlier, kept.)
  oneShot('distant:meridian', 'dist-meridian', [
    [['distAr15', 0.91, { len: 1.4, hold: 0.08, tau: 0.4, hp: 100, eq: [['peak', 900, 0.9, 4], ['peak', 2400, 0.9, -3]] }]],
    [['distRifleNat', 21.38, { len: 1.4, hold: 0.08, tau: 0.4, hp: 100, eq: [['peak', 900, 0.9, 4], ['peak', 2400, 0.9, -3]] }]],
    [['distGunFar1', 0.06, { len: 1.4, hold: 0.08, tau: 0.4, hp: 100, rate: 0.96, eq: [['peak', 850, 0.9, 4], ['peak', 2300, 0.9, -3]] }]],
  ], { rate: RATE.tail }),
  // P9 (9 mm pistol): the 9 mm range takes, thinner, then pistol shots at a medium distance and another
  // round of the range session.
  // (the range's second round was dropped 2026-12-24, ds299: same recording as the first take,
  // correlation 0.981.)
  oneShot('distant:p9', 'dist-p9', [
    [['dist9mm', 10.75, { len: 0.7, hold: 0.02, tau: 0.14, hp: 300, eq: [['peak', 2600, 0.9, 3]] }]],
    [['distPistolMid', 2.75, { len: 0.7, hold: 0.02, tau: 0.14, hp: 300, eq: [['peak', 2500, 0.9, 3]] }]],
    [['distRange9mm', 10.11, { len: 0.7, hold: 0.02, tau: 0.14, hp: 300, rate: 1.03, eq: [['peak', 2600, 0.9, 3]] }]],
  ], { rate: RATE.tail }),
  // Judge (.44 revolver): the 9 mm range takes played slower: a bigger, rounder handgun. Then a set of
  // pistol shots and a pistol at a medium distance, both played slower still.
  // (the range's second round was dropped 2026-12-24, ds299: same recording as the first take,
  // correlation 0.953, centroid within 4 Hz.)
  oneShot('distant:judge', 'dist-judge', [
    [['dist9mm', 20.3, { len: 0.9, hold: 0.04, tau: 0.2, hp: 140, rate: 0.84, eq: [['peak', 1400, 0.9, 2]] }]],
    [['distPistolSet', 1.2, { len: 0.9, hold: 0.04, tau: 0.2, hp: 140, rate: 0.86, eq: [['peak', 1300, 0.9, 2]] }]],
    [['distPistolMid', 8.65, { len: 0.9, hold: 0.04, tau: 0.2, hp: 140, rate: 0.8, eq: [['peak', 1400, 0.9, 2]] }]],
  ], { rate: RATE.tail }),
  // Mantis .45 (the machine pistol): a .45 is a big cartridge, so its far report sits between the
  // P9's thin one and the Judge's deep one - a round's tail with weight in it, but the snap of a
  // weapon that fires fifteen times a second in the top. The first take is the gun's own .45 ACP
  // round, played slow with its top rolled off, so it reads as a report from far off and not as a
  // crack beside the ear; the other three are the pistol shots at a distance (the pool the Judge's
  // far report is built from), played a shade quicker and brighter than the revolver's.
  oneShot('distant:mantis', 'dist-mantis', [
    [['usp45', 0.06, { len: 0.95, hold: 0.05, tau: 0.2, hp: 150, rate: 0.85, eq: [['peak', 1400, 0.9, 3], ['hishelf', 4000, 0.7, -4], ['loshelf', 150, 0.7, 2]] }]],
    [['distPistolMid', 2.75, { len: 0.78, hold: 0.03, tau: 0.16, hp: 220, eq: [['peak', 2100, 0.9, 3]] }]],
    [['distPistolSet', 1.2, { len: 0.8, hold: 0.03, tau: 0.16, hp: 210, rate: 0.9, eq: [['peak', 2000, 0.9, 3]] }]],
    [['dist9mm', 6.87, { len: 0.85, hold: 0.03, tau: 0.17, hp: 200, rate: 0.88, eq: [['peak', 1900, 0.9, 2]] }]],
  ], { rate: RATE.tail }),
  // Hydra RPG launcher: two of the gun's own firings (rpgLauncher, tools/sfx/sources.mjs) played
  // slow with the top rolled off - the Mantis pattern (its first far take is its own round,
  // slowed and darkened) - so the far report keeps the launch roar's weight low and reads as a
  // launcher across the map, not as a shotgun. Longer and darker than the Hammer-12's far
  // report, as the launcher is the bigger noise. (The middle firing was dropped 2026-12-24,
  // ds299: all three firings are one recording and correlate 0.95-0.964 pairwise.)
  oneShot('distant:hydra', 'dist-hydra', [
    [['rpgLauncher', 0.11, { len: 1.15, hold: 0.07, tau: 0.3, hp: 130, rate: 0.85, eq: [['peak', 700, 0.9, 3], ['hishelf', 3500, 0.7, -5]] }]],
    [['rpgLauncher', 7.87, { len: 1.15, hold: 0.07, tau: 0.3, hp: 120, rate: 0.88, eq: [['peak', 650, 0.9, 3], ['hishelf', 3500, 0.7, -5]] }]],
    // ds294: the ElevenLabs distant shot (one event at ~1.28 s), darkened and slowed like its siblings;
    // measured in its family (centroid ~730-880 Hz processed against the shipped 940, hp200 ~1 against 0.6)
    [['elHydraDistant', 1.28, { len: 1.15, hold: 0.07, tau: 0.3, hp: 130, rate: 0.85, eq: [['peak', 700, 0.9, 3], ['hishelf', 3500, 0.7, -5]] }]],
  ], { rate: RATE.tail }),
];

// The near miss: the crack of a supersonic round is a sonic boom, the same N-wave a whip's tip makes when it
// passes the speed of sound: recorded whip cracks, cut to the snap. The whizz is the tumbling .22 bullet
// itself, its whine as it flies off a ricochet, and a washer shot past the microphone from a slingshot.
const NEAR_MISS = [
  oneShot('crack', 'crack', [
    [['whipChain', 0.93, { len: 0.12, hold: 0.004, tau: 0.018, hp: 1400, pre: 0.001 }]],
    [['whipChain', 2.83, { len: 0.12, hold: 0.004, tau: 0.018, hp: 1400, pre: 0.001 }]],
    [['whipChain', 6.14, { len: 0.12, hold: 0.004, tau: 0.018, hp: 1400, pre: 0.001 }]],
    [['whipCracks', 3.55, { len: 0.12, hold: 0.004, tau: 0.02, hp: 1600, pre: 0.001 }]],
  ]),
  // the whines (found by their partial: 2.6 to 2.2 kHz at 0.76 s, 2.9 to 2.0 kHz at 1.24 s, 2.6 to 1.6 kHz at
  // 2.1 s) kept to their band and cut before the next shot, the washer's rush of air under each
  oneShot('whizz', 'whizz', [
    [['ricoDesert', 0.74, { win: 0, len: 0.16, hold: 0.05, tau: 0.07, hp: 1700, lp: 3800, pre: 0.025 }], ['slingFlyby', 0.1, { len: 0.18, tau: 0.05, hp: 300, gain: 0.45 }]],
    [['ricoDesert', 1.22, { win: 0, len: 0.2, hold: 0.04, tau: 0.07, hp: 1700, lp: 3800, pre: 0.025 }], ['slingFlyby', 0.1, { len: 0.18, tau: 0.05, hp: 300, gain: 0.45, rate: 1.1 }]],
    [['ricoDesert', 2.07, { win: 0, len: 0.22, hold: 0.05, tau: 0.07, hp: 1500, lp: 3600, pre: 0.025 }], ['slingFlyby', 0.1, { len: 0.18, tau: 0.05, hp: 300, gain: 0.45, rate: 0.92 }]],
  ]),
  // A round off stone or steel: a .22's ricochets recorded 30 m from the gun, the report cut away
  oneShot('ricochet', 'ricochet', [
    [['ricoSet', 0.03, { len: 0.3, hold: 0.05, tau: 0.09, hp: 500 }]],
    [['ricoSet', 0.44, { len: 0.3, hold: 0.05, tau: 0.09, hp: 500 }]],
    [['ricoSet', 0.87, { len: 0.3, hold: 0.05, tau: 0.09, hp: 500 }]],
    [['ricoSet', 1.43, { len: 0.28, hold: 0.05, tau: 0.09, hp: 500 }]],
  ]),
];

// Impacts by material: what the round hit, in a quarter of a second. A sharp front (a snap, a knock, a
// strike) and what the material does after it (grit, splinters, a ring, a shatter, dust).
const k = (name) => `kImp${name}`;
const IMPACTS = [
  oneShot('impact:stone', 'imp-stone', [
    [['snapper', 1.44, { len: 0.1, hold: 0.004, tau: 0.02, hp: 700 }], [k('Mining0'), 0.05, { len: 0.28, hold: 0.02, tau: 0.08, hp: 400, gain: 0.7 }], ['pebbles', 0.19, { len: 0.25, tau: 0.08, hp: 900, gain: 0.35, delay: 0.015 }]],
    [['snapper', 4.56, { len: 0.1, hold: 0.004, tau: 0.02, hp: 700 }], [k('Mining2'), 0.05, { len: 0.28, hold: 0.02, tau: 0.08, hp: 400, gain: 0.7 }], ['pebbles', 1.48, { len: 0.25, tau: 0.08, hp: 900, gain: 0.35, delay: 0.015 }]],
    [['snapper', 5.91, { len: 0.1, hold: 0.004, tau: 0.02, hp: 700 }], [k('Mining4'), 0.05, { len: 0.28, hold: 0.02, tau: 0.08, hp: 400, gain: 0.7 }], ['pebbles', 4.23, { len: 0.25, tau: 0.08, hp: 900, gain: 0.35, delay: 0.015 }]],
  ]),
  oneShot('impact:plaster', 'imp-plaster', [
    [['sandWall', 0.45, { len: 0.32, hold: 0.02, tau: 0.09, hp: 250 }], ['snapper', 1.44, { len: 0.06, hold: 0.003, tau: 0.012, hp: 1200, gain: 0.45 }]],
    [['sandWall', 0.45, { len: 0.32, hold: 0.02, tau: 0.09, hp: 250, rate: 1.08 }], ['snapper', 4.56, { len: 0.06, hold: 0.003, tau: 0.012, hp: 1200, gain: 0.45 }]],
    [[k('Generic1'), 0.05, { len: 0.25, hold: 0.02, tau: 0.07, hp: 300 }], ['sandWall', 0.45, { len: 0.3, tau: 0.09, hp: 400, gain: 0.6, delay: 0.01 }]],
  ]),
  oneShot('impact:dirt', 'imp-dirt', [
    [['rockDirt1', 0.29, { len: 0.3, hold: 0.02, tau: 0.08, hp: 120 }], ['gravelThrow', 0.95, { len: 0.25, tau: 0.08, hp: 500, gain: 0.3, delay: 0.01 }]],
    [['rockDirt2', 0.33, { len: 0.3, hold: 0.02, tau: 0.08, hp: 120 }], ['gravelThrow', 1.14, { len: 0.25, tau: 0.08, hp: 500, gain: 0.3, delay: 0.01 }]],
    [['rockDirt1', 0.84, { len: 0.3, hold: 0.02, tau: 0.08, hp: 120 }], ['gravelThrow', 0.79, { len: 0.25, tau: 0.08, hp: 500, gain: 0.3, delay: 0.01 }]],
  ]),
  oneShot('impact:sand', 'imp-sand', [
    [['sandWall', 0.45, { len: 0.3, hold: 0.02, tau: 0.1, hp: 160, eq: [['hishelf', 5000, 0.7, 3]] }]],
    [['sandWall', 0.45, { len: 0.3, hold: 0.02, tau: 0.1, hp: 160, rate: 0.93, eq: [['hishelf', 5000, 0.7, 3]] }], ['gravelThrow', 0.95, { len: 0.2, tau: 0.06, hp: 1500, gain: 0.3 }]],
    [['rockDirt2', 0.33, { len: 0.2, hold: 0.02, tau: 0.06, hp: 200 }], ['sandWall', 0.45, { len: 0.3, tau: 0.1, hp: 600, gain: 0.8, delay: 0.005 }]],
  ]),
  oneShot('impact:metal', 'imp-metal', [
    [['plateHammer', 0.09, { len: 0.34, hold: 0.01, tau: 0.09, hp: 500 }]],
    [['steelHammer', 0.05, { len: 0.34, hold: 0.01, tau: 0.08, hp: 400 }]],
    [['metalFoley', 0.1, { len: 0.34, hold: 0.01, tau: 0.09, hp: 400 }], [k('Plate1'), 0.05, { len: 0.2, tau: 0.06, hp: 800, gain: 0.4 }]],
  ]),
  oneShot('impact:wood', 'imp-wood', [
    [['rockWood1', 0.17, { len: 0.26, hold: 0.025, tau: 0.1, hp: 150 }], ['woodCrack', 0.06, { len: 0.2, tau: 0.08, hp: 900, gain: 0.6, delay: 0.004 }], [k('Wood1'), 0.05, { len: 0.25, tau: 0.1, hp: 250, gain: 0.7, delay: 0.002 }]],
    [['rockWood2', 0.09, { len: 0.26, hold: 0.025, tau: 0.1, hp: 150 }], [k('Wood1'), 0.05, { len: 0.25, tau: 0.1, hp: 250, gain: 0.8 }]],
    [['rockWood4', 0.07, { len: 0.26, hold: 0.025, tau: 0.1, hp: 150 }], [k('Plank1'), 0.05, { len: 0.25, tau: 0.1, hp: 250, gain: 0.8 }]],
  ], { post: { eq: [['peak', 2800, 0.7, 7], ['hishelf', 6000, 0.7, 5]] } }),
  oneShot('impact:glass', 'imp-glass', [
    [['glassBreak', 0.4, { len: 0.4, hold: 0.03, tau: 0.12, hp: 900 }]],
    [[k('Glass1'), 0.05, { len: 0.35, hold: 0.02, tau: 0.1, hp: 800 }], ['glassClatter', 6.76, { len: 0.3, tau: 0.1, hp: 1500, gain: 0.5, delay: 0.02 }]],
    [[k('Glass3'), 0.05, { len: 0.35, hold: 0.02, tau: 0.1, hp: 800 }], ['glassClatter', 5.78, { len: 0.3, tau: 0.1, hp: 1500, gain: 0.5, delay: 0.02 }]],
  ]),
  oneShot('impact:rubber', 'imp-rubber', [
    [['tyrePunch', 0.76, { len: 0.26, hold: 0.03, tau: 0.08, hp: 90, lp: 5000 }]],
    [['tyreBike', 0.22, { len: 0.26, hold: 0.03, tau: 0.08, hp: 90, lp: 5000 }]],
    [['tyrePunch', 3.5, { len: 0.26, hold: 0.03, tau: 0.08, hp: 90, lp: 5000 }]],
  ], { post: { eq: [['peak', 2400, 0.8, 5]] } }),
  // The soft target: a dull thud with the round's own crack over it. The Kenney soft take has no
  // transient at all - its energy stops below 2 kHz, 25 dB under the impact family's - so the
  // bullet's snap is laid on top, the way the game's own whip crack stands in for a supersonic
  // round (the `crack` id). Its three snaps are the whip file's, not the crack id's.
  oneShot('impact:soft', 'imp-soft', [
    [[k('Soft0'), 0.05, { len: 0.25, hold: 0.015, tau: 0.06, hp: 220, eq: [['peak', 900, 0.8, 4]] }], ['whipChain', 0.5, { len: 0.1, hold: 0.004, tau: 0.016, hp: 1300, gain: 0.75, delay: 0.001 }]],
    [[k('Soft1'), 0.05, { len: 0.25, hold: 0.015, tau: 0.06, hp: 220, eq: [['peak', 900, 0.8, 4]] }], ['whipChain', 5.73, { len: 0.1, hold: 0.004, tau: 0.016, hp: 1300, gain: 0.7, delay: 0.001 }]],
    [[k('SoftH0'), 0.05, { len: 0.25, hold: 0.015, tau: 0.06, hp: 220, eq: [['peak', 900, 0.8, 4]] }], ['whipCracks', 9.48, { len: 0.1, hold: 0.004, tau: 0.016, hp: 1500, gain: 0.8, delay: 0.001 }]],
  ]),
  oneShot('impact:flesh', 'imp-flesh', [
    [[k('PunchH2'), 0.05, { len: 0.24, hold: 0.015, tau: 0.05, hp: 120, lp: 6000 }], ['clothThud', 0.07, { len: 0.2, tau: 0.05, hp: 200, gain: 0.5 }]],
    [[k('PunchH3'), 0.05, { len: 0.24, hold: 0.015, tau: 0.05, hp: 120, lp: 6000 }], ['clothThud', 0.07, { len: 0.2, tau: 0.05, hp: 200, gain: 0.5, rate: 1.1 }]],
    [[k('PunchH4'), 0.05, { len: 0.24, hold: 0.015, tau: 0.05, hp: 120, lp: 6000 }], ['clothThud', 0.07, { len: 0.2, tau: 0.05, hp: 200, gain: 0.5, rate: 0.92 }]],
  ], { post: { eq: [['peak', 2600, 0.8, 6], ['hishelf', 6000, 0.7, 4]] } }),
];

// Casings: brass and plastic hulls on the ground under the shooter. A pistol's case is a rifle's take played
// quicker (smaller brass rings higher). On soft ground a case makes no sound worth a voice: cut (recordedOnly.js).
const brass = (src, at, o = {}) => [src, at, { len: 0.38, hold: 0.01, tau: 0.09, hp: 900, lp: 10500, eq: [['lp', 10500, 0.7], ['peak', 4200, 0.8, 4]], ...o }];
const SHELLS = [
  oneShot('shell:rifle:hard', 'shell-rifle-hard', [
    [brass('casingsConcrete2', 0.07)], [brass('casingsConcrete2', 3.28)], [brass('brassConcrete', 4.0, { win: 0.2 })],
  ]),
  oneShot('shell:rifle:metal', 'shell-rifle-metal', [
    [brass('casing30Range', 0.28, { len: 0.45, tau: 0.14 })], [brass('casing30Range', 3.36, { len: 0.45, tau: 0.14 })], [brass('casing30Range', 6.11, { len: 0.45, tau: 0.14 })],
  ]),
  oneShot('shell:rifle:wood', 'shell-rifle-wood', [
    [brass('casing30Desk', 0.46, { hp: 400 })], [brass('casing30Desk', 2.89, { hp: 400 })], [brass('casing30Desk', 5.18, { hp: 400 })],
  ]),
  oneShot('shell:pistol:hard', 'shell-pistol-hard', [
    [brass('casingsConcrete2', 12.0, { rate: 1.06 })], [brass('casingsConcrete2', 12.53, { rate: 1.06 })], [brass('brassConcrete', 9.85, { win: 0.15, rate: 1.05 })],
  ]),
  oneShot('shell:pistol:metal', 'shell-pistol-metal', [
    [brass('casing30Range', 0.28, { len: 0.45, tau: 0.12, rate: 1.07 })], [brass('casing30Range', 3.36, { len: 0.45, tau: 0.12, rate: 1.07 })], [brass('casing30Range', 6.11, { len: 0.45, tau: 0.12, rate: 1.07 })],
  ]),
  oneShot('shell:pistol:wood', 'shell-pistol-wood', [
    [brass('casing30Desk', 7.08, { hp: 500, rate: 1.06 })], [brass('casing30Desk', 8.88, { hp: 500, rate: 1.06 })], [brass('casing30Desk', 0.46, { hp: 500, rate: 1.07 })],
  ]),
  oneShot('shell:shotgun:hard', 'shell-shotgun-hard', [
    [brass('hull12Concrete', 1.62, { hp: 300, len: 0.4 })], [brass('hull12Garage', 0.01, { hp: 300, len: 0.4 })], [brass('hull12Garage', 0.26, { hp: 300, len: 0.4 })],
  ]),
  oneShot('shell:shotgun:metal', 'shell-shotgun-metal', [
    [brass('hull12Garage', 0.45, { hp: 300, len: 0.4 }), [k('Tin0'), 0.05, { len: 0.3, tau: 0.08, hp: 900, gain: 0.45 }]],
    [brass('hull12Concrete', 1.62, { hp: 300, len: 0.4 }), [k('Tin1'), 0.05, { len: 0.3, tau: 0.08, hp: 900, gain: 0.45 }]],
    [brass('hull12Garage', 0.73, { hp: 300, len: 0.4 }), [k('Tin2'), 0.05, { len: 0.3, tau: 0.08, hp: 900, gain: 0.45 }]],
  ]),
  oneShot('shell:shotgun:wood', 'shell-shotgun-wood', [
    [brass('hull12Wood', 0.09, { hp: 250, len: 0.4 })], [brass('hull12Wood', 0.26, { hp: 250, len: 0.4 })], [brass('hull12Wood', 0.48, { hp: 250, len: 0.4 })],
  ]),
];

// A frag bouncing: a steel toolbox dropped on concrete, wood and grass (one recording, its surfaces in turn),
// and a metal part bouncing on a garage floor, played quicker: the size of a grenade.
const BOUNCES = [
  oneShot('bounce:hard', 'bounce-hard', [
    [['toolboxDrops', 2.58, { len: 0.32, hold: 0.01, tau: 0.08, hp: 250, rate: 1.25 }]],
    [['toolboxDrops', 3.8, { len: 0.32, hold: 0.01, tau: 0.08, hp: 250, rate: 1.25 }]],
  ]),
  oneShot('bounce:metal', 'bounce-metal', [
    [['metalGarage', 0.99, { len: 0.4, hold: 0.01, tau: 0.12, hp: 300 }]],
    [[k('MetalH1'), 0.05, { len: 0.4, hold: 0.01, tau: 0.12, hp: 300 }]],
  ]),
  oneShot('bounce:wood', 'bounce-wood', [
    [['toolboxDrops', 8.97, { len: 0.28, hold: 0.01, tau: 0.07, hp: 200, rate: 1.25 }]],
    [['toolboxDrops', 10.49, { len: 0.28, hold: 0.01, tau: 0.07, hp: 200, rate: 1.25 }]],
  ]),
  oneShot('bounce:soft', 'bounce-soft', [
    [['toolboxDrops', 24.96, { len: 0.22, hold: 0.01, tau: 0.05, hp: 150, rate: 1.2 }]],
    [['metalDirt', 0.2, { len: 0.22, hold: 0.01, tau: 0.05, hp: 150 }]],
  ]),
];

// Grenades: Tannerite set off in a forest (a near blast and its debris), dynamite on a mountain road heard
// across the valley (the far boom and its echoes), firecrackers in concrete streets (the flashbang's bang),
// and a road flare burning (the smoke grenade's hiss).
const EXPLOSIONS = [
  oneShot('explosion:frag', 'frag', [
    [['tanneriteNear', 0.02, { len: 2.6, hold: 0.12, tau: 0.7, hp: 35, frac: 0.15 }]],
    [['tanneriteTree', 0.01, { len: 2.2, hold: 0.12, tau: 0.55, hp: 35, frac: 0.15 }]],
  ], { rate: RATE.tail, ceiling: 0.84 }),
  oneShot('explosion:frag_far', 'frag-far', [
    [['dynamiteFar', 0.08, { len: 3.4, hold: 0.25, tau: 1.2, hp: 40, ch: 0 }]],
    [['dynamiteFar', 0.08, { len: 3.4, hold: 0.25, tau: 1.2, hp: 40, ch: 1, rate: 0.92 }]],
  ], { rate: RATE.tail }),
  oneShot('explosion:flash', 'flash', [
    [['firecrackerCity', 0.05, { len: 1.1, hold: 0.04, tau: 0.25, hp: 120, frac: 0.15 }]],
    [['cherryBomb', 0.7, { len: 1.1, hold: 0.04, tau: 0.28, hp: 120, frac: 0.15 }]],
  ], { rate: RATE.tail, ceiling: 0.84 }),
  oneShot('explosion:smoke', 'smoke', [
    [['roadFlare', 1.75, { len: 2.6, hold: 1.5, tau: 0.7, hp: 300, win: 0.05 }]],
  ], { rate: RATE.tail }),
];

// The body: a heartbeat (lub-dub), a blow taken, breathing out of stamina, the gasp as it runs dry, the
// thud of a hard landing, and the ring in the ears after a flashbang (a struck tuning fork's one partial).
const BODY = [
  oneShot('heartbeat', 'heartbeat', [
    [['heartbeat', 1.55, { len: 0.5, hold: 0.32, tau: 0.06, hp: 150, eq: [['peak', 280, 0.7, 11], ['peak', 1200, 1, 3], ['lp', 3200, 0.7]] }]],
    [['heartbeat', 3.98, { len: 0.5, hold: 0.32, tau: 0.06, hp: 150, eq: [['peak', 280, 0.7, 11], ['peak', 1200, 1, 3], ['lp', 3200, 0.7]] }]],
    [['heartbeat', 10.14, { len: 0.5, hold: 0.32, tau: 0.06, hp: 150, eq: [['peak', 280, 0.7, 11], ['peak', 1200, 1, 3], ['lp', 3200, 0.7]] }]],
  ]),
  oneShot('hit:taken', 'hit-taken', [
    [['bagWall', 0.16, { len: 0.32, hold: 0.02, tau: 0.08, hp: 70, lp: 3500, eq: [['peak', 180, 0.8, 3]] }]],
    [['bagWall', 4.72, { len: 0.32, hold: 0.02, tau: 0.08, hp: 70, lp: 3500, eq: [['peak', 180, 0.8, 3]] }]],
    [['bagWall', 2.38, { len: 0.32, hold: 0.02, tau: 0.08, hp: 70, lp: 3500, eq: [['peak', 180, 0.8, 3]] }]],
  ]),
  oneShot('breath', 'breath', [
    // the exhales of a close, clean recording after sport (the running take had footfalls in it)
    [['breathSport', 1.37, { win: 0, len: 0.78, hold: 0.5, tau: 0.1, hp: 120, pre: 0.02, fade: 0.12 }]],
    [['breathSport', 2.79, { win: 0, len: 0.78, hold: 0.5, tau: 0.1, hp: 120, pre: 0.02, fade: 0.12 }]],
    [['breathSport', 4.24, { win: 0, len: 0.78, hold: 0.5, tau: 0.1, hp: 120, pre: 0.02, fade: 0.12 }]],
    [['breathSport', 5.68, { win: 0, len: 0.78, hold: 0.5, tau: 0.1, hp: 120, pre: 0.02, fade: 0.12 }]],
  ], { rate: RATE.tail }),
  oneShot('gasp', 'gasp', [
    [['gaspRun', 1.84, { len: 0.6, hold: 0.25, tau: 0.12, hp: 150, pre: 0.08, fade: 0.15 }]],
    [['gaspRun', 13.65, { len: 0.6, hold: 0.25, tau: 0.12, hp: 150, pre: 0.08, fade: 0.15 }]],
  ], { rate: RATE.tail }),
  oneShot('land_thud', 'land-thud', [
    [['landSticks', 0.15, { len: 0.3, hold: 0.02, tau: 0.07, hp: 130, eq: [['peak', 260, 0.8, 5]] }]],
    [['landJump', 0.19, { len: 0.3, hold: 0.02, tau: 0.07, hp: 130, eq: [['peak', 260, 0.8, 5]] }]],
  ]),
  {
    // Tinnitus: a very large tuning fork struck and left ringing (a recording), its strongest partial
    // (2367 Hz) kept alone by a narrow band-pass and played faster (where a ringing ear sits), six
    // seconds of it, swelling in over 0.15 s and dying away. Three variants (the audio variants
    // wave): only the playback rate moves - 1.6x (3.8 kHz, the outgoing bake), 1.45x (3.4 kHz) and
    // 1.75x (4.1 kHz) - so one blast never rings at exactly the pitch of the last.
    id: 'tinnitus', file: 'tinnitus', group: 'world', variants: 3, channels: 1, rate: RATE.far, sources: ['tuningForks'], lufs: WORLD_REFERENCE.tinnitus, lift: -2,
    build(v, h) {
      const RATE_X = [1.6, 1.45, 1.75][v];
      const x = h.mono('tuningForks');
      let y = x.slice(h.sec(2.5), h.sec(2.5 + 6 * RATE_X + 0.1));
      for (let i = 0; i < 3; i++) biquad(y, 'bp', 2367, 18);
      y = h.resample(y, RATE_X).slice(0, h.sec(6));
      h.fadeIn(y, 0.15);
      const k2 = Math.exp(-1 / (2.2 * 48000));
      let g = 1;
      for (let i = h.sec(0.6); i < y.length; i++) y[i] *= g *= k2;
      h.fadeOut(y, 0.5);
      return [h.endOnZero(h.norm(y))];
    },
  },
];

// The place. Beds: 32 s loops (no repeat inside 30 s), stereo, from long field recordings. Emitters: mono
// loops at their props. One-shots: far-off calls and knocks the scene plays at 70-160 m.
const AMBIENCE = [
  loop('amb:wind', 'bed-wind', 'marinaWind', { from: 72, len: 32, rate: RATE.bed, hp: 40 }),
  loop('amb:harbour', 'bed-harbour', 'wharfWater', { from: 25, len: 32, rate: RATE.bed, hp: 50 }),
  loop('amb:desert', 'bed-desert', 'desertGrass', { from: 97, len: 32, rate: RATE.bed, hp: 45 }),
  loop('amb:range', 'bed-range', 'windGrass', { from: 66, len: 32, rate: RATE.bed, hp: 45 }),
  loop('amb:room', 'bed-room', 'hallTone', { from: 186, len: 32, rate: RATE.bed, hp: 75, eq: [['peak', 420, 0.8, 2]] }),
  // DS295: each emitter keeps its shipped take and gains the accepted ElevenLabs alternates as
  // further variants (same filters, baseline and ceiling; emit-fire-2 was rejected: rumble and pops,
  // not crackle). Loop pairs are pinned in tests/audio-world.test.js.
  loop('emit:generator', 'emit-generator', 'dieselGen', { from: 40, len: 12, xfade: 0.6, channels: 1, rate: RATE.emitter, hp: 110, eq: [['peak', 500, 0.8, 4], ['peak', 1600, 0.8, 3]], align: 0.05, takes: [
    { src: 'elGen2', from: 0.5, len: 11.98 },
    { src: 'elGen3', from: 0, len: 12.01 },
  ] }),
  loop('emit:ac', 'emit-ac', 'acUnit', { from: 18, len: 10, xfade: 0.6, channels: 1, rate: RATE.emitter, hp: 50, align: 0.05, takes: [
    { src: 'elAc2', from: 1.5, len: 10.03 },
    { src: 'elAc3', from: 13.0, len: 10.05 },
  ] }),
  loop('emit:fire', 'emit-fire', 'fireAmb', { from: 4, len: 16, xfade: 0.8, channels: 1, rate: RATE.emitter, hp: 60, ceiling: 0.56, takes: [
    { src: 'elFire3', from: 0.5, len: 12 },
  ] }),
  oneShot('amb:gull', 'amb-gull', [
    [['gullCall', 0.43, { len: 1.2, hold: 0.8, tau: 0.25, hp: 400, pre: 0.05, win: 0.2 }]],
    [['gullPass', 6.29, { len: 1.6, hold: 1.0, tau: 0.3, hp: 400, pre: 0.05, win: 0.3 }]],
    [['gullRoof', 14.86, { len: 1.4, hold: 0.9, tau: 0.3, hp: 400, pre: 0.05, win: 0.3 }]],
  ], { rate: RATE.far, post: { lp: 7000 } }),
  oneShot('amb:creak', 'amb-creak', [
    [['mooringRope', 15, { len: 1.5, hold: 0.9, tau: 0.3, hp: 120, pre: 0.1, win: 8 }]],
    [['mooringRope', 33.06, { len: 1.5, hold: 0.9, tau: 0.3, hp: 120, pre: 0.1, win: 0.4 }]],
    [['mooringRope', 56.49, { len: 1.5, hold: 0.9, tau: 0.3, hp: 120, pre: 0.1, win: 0.4 }]],
  ], { rate: RATE.far, post: { lp: 6000 } }),
  oneShot('amb:buoy', 'amb-buoy', [
    // a ship's bell rung once (no clean far buoy bell was found: the surf recordings bury theirs), its
    // top rolled off and its strike softened for the distance; the buoy rocks, so it rings harder or softer
    [['shipBell', 0.14, { len: 2.6, hold: 0.4, tau: 1.0, hp: 350, lp: 2800, pre: 0.01, win: 0.1 }]],
    [['shipBell', 0.14, { len: 2.6, hold: 0.4, tau: 0.9, hp: 350, lp: 2400, pre: 0.01, win: 0.1, rate: 0.94 }]],
    [['shipBell', 0.14, { len: 2.6, hold: 0.4, tau: 0.9, hp: 350, lp: 3000, pre: 0.01, win: 0.1, rate: 1.05 }]],
  ], { rate: RATE.far }),
  oneShot('amb:dog', 'amb-dog', [
    [['dogFar', 1.0, { len: 1.6, hold: 1.0, tau: 0.3, hp: 200, pre: 0.05, win: 1.0 }]],
    [['dogEcho', 10, { len: 2.0, hold: 1.2, tau: 0.4, hp: 200, pre: 0.05, win: 4 }]],
    [['dogFar', 8.0, { len: 1.6, hold: 1.0, tau: 0.3, hp: 200, pre: 0.05, win: 2.0 }]],
  ], { rate: RATE.far, post: { lp: 6000 } }),
  oneShot('amb:flap', 'amb-flap', [
    [['flagHighWind', 8.49, { len: 1.8, hold: 1.2, tau: 0.3, hp: 150, pre: 0.2, win: 0.2 }]],
    [['flagHighWind', 55.29, { len: 1.8, hold: 1.2, tau: 0.3, hp: 150, pre: 0.2, win: 0.2 }]],
    [['flagVillage', 29.96, { len: 1.8, hold: 1.2, tau: 0.3, hp: 150, pre: 0.2, win: 0.2 }]],
  ], { rate: RATE.far }),
  oneShot('amb:shutter', 'amb-shutter', [
    [['shutterWind', 7.06, { len: 0.7, hold: 0.08, tau: 0.16, hp: 220, pre: 0.02, win: 0.1 }]],
    [['shutterWind', 4.8, { len: 0.7, hold: 0.08, tau: 0.16, hp: 220, pre: 0.02, win: 1.2 }]],
    [['shutterWind', 7.06, { len: 0.7, hold: 0.08, tau: 0.16, hp: 220, pre: 0.02, win: 0.1, rate: 0.9 }]],
  ], { rate: RATE.far }),
  oneShot('amb:crow', 'amb-crow', [
    [['crowHooded', 0.34, { len: 1.1, hold: 0.7, tau: 0.2, hp: 300, pre: 0.05, win: 0.05 }]],
    [['crowHooded', 1.91, { len: 1.1, hold: 0.7, tau: 0.2, hp: 300, pre: 0.05, win: 0.05 }]],
    [['crowHooded', 2.97, { len: 1.1, hold: 0.7, tau: 0.2, hp: 300, pre: 0.05, win: 0.05, rate: 0.95 }]],
  ], { rate: RATE.far }),
  oneShot('amb:halyard', 'amb-halyard', [
    [['halyardsPort', 40, { len: 1.4, hold: 0.6, tau: 0.35, hp: 400, pre: 0.02, win: 10 }]],
    [['halyardClang', 40, { len: 1.4, hold: 0.6, tau: 0.35, hp: 400, pre: 0.02, win: 10 }]],
    [['flagWireMast', 55.3, { len: 1.4, hold: 0.6, tau: 0.35, hp: 400, pre: 0.02, win: 0.3 }]],
  ], { rate: RATE.far }),
  oneShot('amb:gust', 'amb-gust', [
    [['gustCorridor', 13, { len: 3.0, hold: 1.6, tau: 0.6, hp: 60, pre: 1.2, win: 2 }]],
    [['windAnatolia', 22.72, { len: 2.6, hold: 1.4, tau: 0.6, hp: 60, pre: 0.8, win: 0.5 }]],
    [['windAnatolia', 55.86, { len: 2.6, hold: 1.4, tau: 0.6, hp: 60, pre: 0.8, win: 0.5 }]],
  ], { rate: RATE.far }),
];

/** Every world recipe, by id (build.mjs writes them as one sorted block). */
export const WORLD_RECIPES = [...DISTANT, ...NEAR_MISS, ...IMPACTS, ...SHELLS, ...BOUNCES, ...EXPLOSIONS, ...BODY, ...AMBIENCE]
  .sort((a, b) => (a.id < b.id ? -1 : 1));
