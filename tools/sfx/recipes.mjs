// What each recorded sound is made of. Every recipe names the catalogue id it replaces (the synth
// recipe of that id stays as the fallback, except the recorded stings, which have none and render
// a hush instead), how many variants it ships, and how to build variant `v` from the sources
// (sources.mjs) with the helpers `h` that build.mjs passes in.
//
// Loudness: a recipe is normalised to the momentary loudness of the synthesised sound it replaces
// (plus `lift` dB where the target asks for a change), so the established mix, and `WEAPON_LEVEL`
// as the one owner of the balance between guns, stay as they were.

import { WEAPONS } from '../../shared/weapons.js';
import { ACTIONS } from '../../client/src/audio/synth/weaponAction.js';
import { makeRng, biquad, hp1, lp1 } from '../../client/src/audio/synth/dsp.js';
import { sub, pad, midi } from '../../client/src/audio/synth/tonal.js';
import { click, thunk } from '../../client/src/audio/synth/parts.js';
import { FOLEY_RECIPES, FOLEY_REFERENCE_LUFS } from './foley.mjs';
// ---- the announcer's voice lines (voice.mjs, rec-voice 2026-12-07) ----
import { VOICE_RECIPES } from './voice.mjs';
// ---- end ----
// ---- the board's interface sounds (boardUi.mjs, rec-board-ui 2026-12-07) ----
import { UI_BOARD_RECIPES } from './boardUi.mjs';
// ---- end ----
// ---- the alert layer in one voice (kenney.mjs, wave 14) ----
import { KENNEY_RECIPES, KENNEY_REFERENCE_LUFS } from './kenney.mjs';
// ---- end ----
import { room } from './dna.mjs';
// ---- rec-world ----
import { WORLD_RECIPES } from './world.mjs';
import { GRAVEYARD_RECIPES } from './graveyard.mjs';
// ---- end rec-world ----

/**
 * The momentary loudness (LUFS, BS.1770 400 ms) of variant 0 of each synthesised sound on main
 * (bb1c376, 2026-11-21): what each recorded sound is normalised to, so it sits in the mix where
 * the sound it replaces did. Fixed here, so that changing a fallback recipe never moves the files.
 */
export const REFERENCE_LUFS = Object.freeze({
  'shot:kr7': -21.5, 'shot:warden': -18.9, 'shot:vesper': -22.8, 'shot:hammer': -15.9,
  'shot:longbow': -17.7, 'shot:bulwark': -18.6, 'shot:p9': -23.3, 'shot:judge': -19.1, 'shot:meridian': -18.4,
  // The Cinder-12 is the same 12 gauge as the Hammer-12, so its recording sits at the same
  // level: two guns of one class are heard at one level.
  'shot:cinder': -15.9,
  // The Mantis .45 is a machine pistol: it is louder than the P9's 9 mm service pistol and
  // quieter than the Judge's .44 revolver, so it sits between the two on the ladder.
  'shot:mantis': -21.8,
  // The Hydra RPG launcher: the loudest shot in the catalogue on the synthesised ladder
  // (variant 0 measured -15.3 LUFS momentary, tools/sfx/reference.mjs), a step over the
  // 12 gauges' -15.9.
  'shot:hydra': -15.3,
  'hit:marker': -22.3, 'hit:head': -18.2, 'hit:kill': -18.5,
  'sting:match_start': -12.6, 'sting:victory': -11.7, 'sting:defeat': -10.6,
  'ui:levelup': -16.2, 'ui:hover': -33.5, 'ui:click': -28.5, 'ui:back': -31.4, 'ui:confirm': -21.6,
  'ui:error': -24.6, 'ui:toggle': -30.0, 'ui:tick': -32.5,
  // the knife (main 2120635, 2026-11-22)
  'knife:flesh': -20.2, 'knife:swing': -19.1, 'knife:miss': -22.5,
  // the sidearms' reloads (main 7919bd8, 2026-11-22)
  'mag_out:pistol': -27.1, 'mag_in:pistol': -26.4, 'release:pistol': -27.0,
  'cyl:open': -24.5, 'cyl:eject': -22.3, 'cyl:load': -21.6, 'cyl:close': -23.3,
  // the weapon handling and movement foley (foley.mjs)
  ...FOLEY_REFERENCE_LUFS,
  // the alert layer in one voice (kenney.mjs, wave 14)
  ...KENNEY_REFERENCE_LUFS,
});

/** Seconds into the knife's swing sound at which the whoosh peaks (mix.js KNIFE_SWING_CUT: the cut). */
const SWING_CUT = 0.14;

/**
 * One recorded whoosh, its loudest point put at `at` seconds (silence before it when it comes
 * sooner), cut to `len` seconds, its rumble taken off and its hiss brought forward: the air the
 * blade cuts. `pick`: [source, from, to] where its loudest point is searched.
 */
function whoosh(h, [src, from, to], at, len, tau) {
  const x = h.mono(src);
  const peak = h.loudestAt(x, from, to) + h.ms(10);
  const start = peak - h.sec(at);
  const y = new Float32Array(h.sec(len));
  for (let i = 0; i < y.length; i++) y[i] = x[start + i] || 0;
  h.fadeIn(y, Math.min(at * 0.8, 0.06));
  // the fall after the peak, its own and a little more
  const k = Math.exp(-1 / (tau * 48000));
  let g = 1;
  for (let i = h.sec(at + 0.02); i < y.length; i++) y[i] *= g *= k;
  biquad(y, 'hp', 320, 0.7);
  biquad(y, 'hp', 320, 0.7);
  biquad(y, 'peak', 2800, 0.8, 7);
  biquad(y, 'hishelf', 6000, 0.7, 4);
  return h.norm(y);
}
/**
 * One recorded take of a mechanism, its loudest sample (searched in `[from, to]` seconds) put
 * `at` seconds into the cut: where the reload cue's accent is (mix.js accentOf), so it lands on
 * its first-person beat. A short fade over the lead, full level through `hold` after the hit,
 * then an exponential fall (`tau`); the rumble taken off (`hp`), dressed with `eq` biquads.
 * `body`: [Hz, tau s, level] of a synthesised thump of the parts' mass put under the hit (the
 * close-miked takes are all click and little weight).
 */
function foley(h, key, [from, to], at, len, { hp = 90, tau = 0.08, hold = 0.04, eq = [], body = null } = {}) {
  const x = h.mono(key);
  let pk = h.sec(from);
  let pv = 0;
  for (let i = h.sec(from); i < Math.min(x.length, h.sec(to)); i++) {
    if (Math.abs(x[i]) > pv) {
      pv = Math.abs(x[i]);
      pk = i;
    }
  }
  const start = Math.max(0, pk - h.sec(at));
  const y = new Float32Array(h.sec(len));
  for (let i = 0; i < y.length; i++) y[i] = x[start + i] || 0;
  h.fadeIn(y, Math.max(0.0005, Math.min(at * 0.7, 0.03)));
  const k = Math.exp(-1 / (tau * 48000));
  let g = 1;
  for (let i = h.sec(at + hold); i < y.length; i++) y[i] *= g *= k;
  biquad(y, 'hp', hp, 0.7);
  biquad(y, 'hp', hp, 0.7);
  for (const [type, hz, q, db] of eq) biquad(y, type, hz, q, db);
  if (!body) return h.norm(y);
  const t = thunk(makeRng(Math.round(body[0] * 7 + at * 1000)), body[0], body[1]);
  return h.norm(h.mix(h.norm(y), t, body[2], Math.max(0, at - 0.002)).slice(0, y.length));
}

/** The three whooshes a knife swing and its miss are made of. */
const WHOOSHES = [['cableSwoosh', 0.15, 0.45], ['whipWoosh', 0.02, 0.2], ['bambooSwosh', 0.12, 0.3]];

/**
 * One gun: the take(s) of its firearm and how it is cut and dressed.
 * - `takes`: approximate onsets (s) of the rounds used, one per variant where there are enough
 * - `tail`: for automatic fire, the onset of the burst's last round, whose free tail is spliced in
 *   after `splice` seconds (a round from inside a burst is cut short by the next one)
 * - `len`, `hold`, `tau`: the cut (lib.cut)
 * - `hp`: high-pass (Hz); `eq`: biquad shelves and peaks [type, Hz, Q, dB]
 * - `mech`: the synthesised mechanism of the action (weaponAction.js) and its level against the report
 * - `thump`: a low sine hit under the report [Hz, tau s, level]
 * - `layer`: a second recording under the first [source, onset, len, level]
 */
export const GUNS = {
  kr7: {
    src: 'ar15', takes: [0.075], len: 0.34, hold: 0.05, tau: 0.075, hp: 80,
    // a crisp crack: the 3 kHz bite on top, little low body
    eq: [['peak', 3200, 1, 4], ['hishelf', 6000, 0.7, 2], ['loshelf', 200, 0.7, -3]], mech: 0.12, thump: [72, 0.05, 0.18],
  },
  warden: {
    src: 'saiga308', takes: [0.03], len: 0.46, hold: 0.07, tau: 0.14, hp: 45,
    // a heavy bark: the weight is in the low mids, the top rolled off
    eq: [['peak', 350, 0.9, 5], ['loshelf', 120, 0.7, 3], ['hishelf', 3500, 0.7, -7]], mech: 0.1, thump: [58, 0.07, 0.3],
  },
  vesper: {
    src: 'mp5', takes: [0.475, 0.83, 1.18], tail: 1.71, splice: 0.07, len: 0.24, hold: 0.04, tau: 0.06, hp: 120,
    // a papery snap around 1.4 kHz, no low end to speak of
    eq: [['peak', 1400, 1.2, 4], ['loshelf', 250, 0.7, -5], ['hishelf', 7000, 0.7, -2]], mech: 0.16, thump: [95, 0.025, 0.08],
  },
  hammer: {
    src: 'mossberg', takes: [0.075], len: 0.62, hold: 0.08, tau: 0.17, hp: 35,
    // a dark boom: everything under 4.5 kHz, the push at 220 Hz
    eq: [['peak', 220, 0.9, 4], ['loshelf', 100, 0.7, 2], ['lp', 4500, 0.7]], mech: 0, thump: [50, 0.09, 0.4],
  },
  longbow: {
    src: 'sako', takes: [3.295, 6.63, 8.41], len: 0.95, hold: 0.1, tau: 0.28, hp: 32,
    // the supersonic crack on top and the boom under it, hollow between
    eq: [['hishelf', 5000, 0.7, 3], ['peak', 90, 0.8, 4], ['peak', 700, 1, -4]], mech: 0, thump: [46, 0.1, 0.38],
    layer: ['bmg50', 0.03, 0.32, 0.55],
    // the .50 BMG layer is clipped in its recording: room for the MP3 copy's overshoot
    ceiling: 0.84,
  },
  bulwark: {
    src: 'hk53', takes: [0.315, 0.665, 1.28], tail: 1.805, splice: 0.075, len: 0.32, hold: 0.05, tau: 0.08, hp: 50,
    // chunky: a thump at 160 Hz every round and a hard 2.4 kHz edge, hollow between
    eq: [['peak', 160, 1, 4], ['peak', 600, 1, -5], ['peak', 2400, 1.2, 6], ['hishelf', 7000, 0.7, -2]], mech: 0.14, thump: [66, 0.05, 0.3],
  },
  p9: {
    src: 'm9mm', takes: [0.125], len: 0.28, hold: 0.035, tau: 0.065, hp: 95,
    // a small, dry pop: 1.6 kHz, no low end and no air
    eq: [['peak', 1600, 1, 4], ['loshelf', 300, 0.7, -4], ['hishelf', 5000, 0.7, -5]], mech: 0.18, thump: [90, 0.02, 0.08],
  },
  meridian: {
    src: 'saiga308', takes: [0.03], len: 0.62, hold: 0.085, tau: 0.2, hp: 34,
    // a crack over a rolling boom: the .300's own note. The .30-calibre family shares one .308
    // take, cut two ways - the Warden's bark (a 350 Hz peak, the top rolled off) and the Meridian's
    // crack (2.6 kHz over a deep 90 Hz push, a longer roll); the two are pinned apart by the test
    // that reads their measured centroids (579 Hz against 1728 Hz).
    // No mechanism layer: a bolt-action rifle's bolt is its own sound (cycle:bolt_manual).
    eq: [['peak', 2600, 1.1, 5], ['peak', 90, 0.9, 4], ['peak', 620, 1, -5], ['hishelf', 5000, 0.7, 2]], thump: [52, 0.1, 0.4],
  },
  cinder: {
    src: 'saiga12k', takes: [0.2], len: 0.6, hold: 0.08, tau: 0.16, hp: 38,
    // A semi-automatic 12 gauge: the same wide bore as the pump, but a sharper report and a
    // quicker roll-off - the action is quick, so the blast does not sit on the air the way the
    // Hammer-12's does. The 1.9 kHz bite is the crack over the boom, the 150 Hz push the gas.
    // No mechanism layer: the action cycles itself, and its sound is the bolt's own.
    eq: [['peak', 1900, 1.1, 5], ['peak', 150, 0.9, 4], ['hishelf', 6000, 0.7, 2], ['loshelf', 110, 0.7, 2]], mech: 0, thump: [54, 0.085, 0.36],
  },
  judge: {
    src: 'mag357', takes: [0.1, 3.12, 6.245], len: 0.52, hold: 0.06, tau: 0.14, hp: 48,
    // a honky boom: the 800 Hz bark of the cylinder gap over a little low end
    eq: [['peak', 800, 1, 5], ['loshelf', 120, 0.7, 1], ['hishelf', 6000, 0.7, -3]], mech: 0, thump: [60, 0.06, 0.28],
  },
  mantis: {
    src: 'usp45', takes: [0.06], len: 0.32, hold: 0.045, tau: 0.085, hp: 70,
    // The Mantis .45: one round of a .45 ACP pistol, recorded close outdoors. The big cartridge
    // puts the report's weight low - the 500 Hz push is the gas and the barrel's own note - and
    // there is nothing bright in a slow, heavy round, so the top is rolled off. The slide cycles
    // fifteen times a second and is the loudest part of the weapon, as it is on the machine
    // pistols that sound like this one; it sits under the report, mixed at 0.16.
    eq: [['peak', 500, 0.9, 5], ['loshelf', 130, 0.7, 2], ['hishelf', 6000, 0.7, -3]], mech: 0.16, thump: [70, 0.04, 0.24],
  },
  hydra: {
    src: 'rpgLauncher', takes: [0.11, 3.95, 7.87], len: 0.75, hold: 0.09, tau: 0.22, hp: 30,
    // The Hydra RPG: a real launcher fired three times at a medium exterior distance
    // (freesound 249298). Measured takes: an instant clipped attack (peak +2 to +3 dBFS in the
    // recording) into a motor roar that sustains near 0 dBFS for ~0.7 s and decays over ~1.9 s;
    // spectral centroid ~1175 Hz, energy split low 0.30 / mid 0.49 / sub 0.07 (the Hammer-12's
    // close take: 298 Hz, sub 0.89; the Cinder's: 1217 Hz). The cut keeps the launch and the
    // roar's first three quarters of a second, the envelope does the rest. Darker and longer
    // than the Hammer-12 (hold/tau past its 0.08/0.17, second only to the Longbow's roll), the
    // weight low (180 Hz push, 100 Hz shelf) with the launch crack kept on top (5 kHz shelf) -
    // the synthesised voice's own shape (formants 130/420/1600/4200 Hz). No mechanism layer:
    // a one-shot launcher has no cycling action to layer.
    eq: [['peak', 180, 0.9, 4], ['peak', 900, 1, 3], ['loshelf', 100, 0.7, 2], ['hishelf', 5000, 0.7, 2]], mech: 0, thump: [48, 0.11, 0.42],
  },
};

/** Opus bit rates (kbps) by kind; the MP3 fallback gets `mp3`. */
const RATE = { mono: { webm: 64, mp3: 96 }, stereo: { webm: 96, mp3: 128 } };

/** For one take of a single-take gun, the sibling variants: a playback rate and a tilt. */
const SIBLINGS = [[1, 0], [1.025, 0.8], [0.975, -0.8]];

function gunRecipe(weaponId, g) {
  const def = WEAPONS[weaponId];
  return {
    id: `shot:${weaponId}`,
    file: `shot-${weaponId}`,
    variants: 3,
    channels: 1,
    rate: RATE.mono,
    sources: [g.src, ...(g.layer ? [g.layer[0]] : [])],
    lift: 0,
    ceiling: g.ceiling,
    build(v, h) {
      const x = h.mono(g.src);
      const multi = g.takes.length >= 3;
      const at = g.takes[multi ? v : 0];
      const onset = h.onset(x, at - 0.03, at + 0.06);
      let y;
      if (g.tail !== undefined) {
        // a round from inside a burst, its free tail spliced in from the burst's last round
        const tailOn = h.onset(x, g.tail - 0.03, g.tail + 0.06);
        y = h.splice(x, onset, tailOn, g.splice, g.len);
      } else {
        y = x.slice(Math.max(0, onset - h.ms(1)), Math.max(0, onset - h.ms(1)) + h.sec(g.len));
      }
      y = h.envelope(y, { pre: 0.001, hold: g.hold, tau: g.tau });
      if (g.layer) {
        const [src, lat, llen, lvl] = g.layer;
        const lx = h.mono(src);
        const lon = h.onset(lx, lat - 0.03, lat + 0.06);
        const ly = h.envelope(h.take(lx, lon, 2, llen), { pre: 0.002, hold: 0.03, tau: 0.08 });
        y = h.mix(y, h.scaleTo(ly, h.peak(y) * lvl));
      }
      y = h.norm(y);
      // the parts of the action and a low thump under the report (synthesised: the same machine every round)
      const voice = { ar: 'ar', br: 'br', smg: 'smg', lmg: 'lmg', pistol: 'pistol' }[def.soundClass];
      if (voice && g.mech > 0) {
        const out = new Float32Array(y.length);
        ACTIONS[voice](out, Math.min(def.fireInterval, 0.16), makeRng(0x0ac71047 + def.index * 977), makeRng(0x51ed270b + v * 131), g.mech);
        y = h.mix(y, out);
      }
      if (g.thump) {
        const [hz, tau, lvl] = g.thump;
        y = h.mix(y, sub(h.sec(Math.min(g.len, tau * 8)), hz * (1 + (v - 1) * 0.02), tau), lvl, 0.0015);
      }
      hp1(y, g.hp);
      biquad(y, 'hp', g.hp, 0.7);
      for (const [type, hz, q, db] of g.eq) biquad(y, type, hz, q, db);
      if (!multi && v > 0) {
        // siblings of one take: a hair faster or slower (pitch and length together) and tilted
        const [rate, tilt] = SIBLINGS[v];
        y = h.resample(y, rate);
        biquad(y, 'hishelf', 4000, 0.7, tilt);
        biquad(y, 'loshelf', 160, 0.7, -tilt * 0.6);
      }
      return [h.endOnZero(y)];
    },
  };
}

const ui = (id, file, picks, lift = 0) => ({
  id,
  file,
  variants: picks.length,
  channels: 1,
  rate: RATE.mono,
  sources: picks,
  lift,
  build(v, h) {
    const x = h.mono(picks[v]);
    const on = h.onset(x, 0, 0.2, 0.1);
    let y = x.slice(Math.max(0, on - h.ms(1)));
    y = h.trimQuiet(y, -54);
    hp1(y, 60);
    return [h.endOnZero(h.envelope(y, { pre: 0.001, hold: 10, tau: 10 }))];
  },
});

export const RECIPES = [
  ...Object.entries(GUNS).map(([id, g]) => gunRecipe(id, g)),

  // ---- hit feedback: three sounds that share no layer ----
  {
    // Body hit: a dry, low-mid thwack (a recorded punch with its boom taken out) and a small tick on top.
    id: 'hit:marker', file: 'hit-body', variants: 4, channels: 1, rate: RATE.mono, sources: ['punchMed0', 'punchMed1', 'punchMed2', 'punchMed3'], lift: 0,
    build(v, h) {
      const x = h.mono(['punchMed0', 'punchMed1', 'punchMed2', 'punchMed3'][v]);
      const on = h.onset(x, 0, 0.1);
      let y = h.envelope(h.take(x, on, 1, 0.13), { pre: 0.001, hold: 0.018, tau: 0.03 });
      biquad(y, 'hp', 650, 0.8);
      biquad(y, 'hp', 650, 0.8);
      biquad(y, 'peak', 1500, 1, 8);
      biquad(y, 'lp', 6000, 0.7);
      y = h.norm(y);
      const tick = click(makeRng(0x7157 + v), 2400, 0.004, 0.7);
      y = h.mix(y, tick, 0.45);
      return [h.endOnZero(y)];
    },
  },
  {
    // Headshot: a struck anvil (or a pot hit to sound like a round off armour), high-passed into a bright
    // ring, with a hard metal transient on its front. The brightest, clearest sound in the game.
    id: 'hit:head', file: 'hit-head', variants: 3, channels: 1, rate: RATE.mono, sources: ['anvil2', 'anvil1', 'bulletPing', 'metalLight0', 'metalLight1'], lift: 2.5,
    // its edge is all transient: room under the ceiling for the codec's overshoot
    ceiling: 0.8,
    build(v, h) {
      const src = ['anvil2', 'anvil1', 'bulletPing'][v];
      const x = h.mono(src);
      const on = h.onset(x, 0, 0.6);
      let ring = h.envelope(h.take(x, on, 1, 0.36), { pre: 0.001, hold: 0.02, tau: 0.085 });
      if (src === 'bulletPing') ring = h.resample(ring, 1.35); // the pot rings lower: up into the anvil's range
      biquad(ring, 'hp', 1900, 0.8);
      biquad(ring, 'hp', 1900, 0.8);
      biquad(ring, 'peak', 4200, 1, 3);
      ring = h.norm(ring);
      const m = h.mono(v === 1 ? 'metalLight1' : 'metalLight0');
      const mon = h.onset(m, 0, 0.1);
      const edge = h.envelope(h.take(m, mon, 1, 0.03), { pre: 0.001, hold: 0.004, tau: 0.006 });
      biquad(edge, 'hp', 2500, 0.8);
      let y = h.mix(ring, h.scaleTo(edge, 0.55));
      y = h.mix(y, click(makeRng(0x4ead + v), 6200, 0.003, 1), 0.35);
      biquad(y, 'lp', 14000, 0.7);
      return [h.endOnZero(y)];
    },
  },
  {
    // The kill (killsound, 2026-11-30: the owner's pick, "B" of the listening clip): a recorded hit
    // of a fully muted triangle, struck hard (VSCO 2: CE) - now three strikes of the same triangle
    // (the audio variants wave: v2_rr1, v2_rr2, v1_rr1; raw centroids 9667/10180/9491 Hz, peaks
    // -19.1/-22.8/-29.0 dBFS, tools/sfx/sources.mjs), so back-to-back kills do not repeat one
    // waveform. Cut as the clip cut it and nothing more: from 3 ms before its onset (the first
    // sample of either channel at a quarter of the loudest), 250 ms long, a 2 ms fade in, an
    // 80 ms raised-cosine fade out; stereo as recorded (its two microphones barely correlate: a
    // mono sum would not be the sound picked).
    // Its level is the clip's (`lift`): in the engine, at the default volumes, its loudness sat 11 dB
    // under the hit marker it lands on, and the kill confirm was the quietest sound in the game. The
    // triangle's own crest (24 dB) is what caps it: it cannot carry more than about -21 LUFS under
    // the house's -1 dBFS ceiling, so the lift was raised to the level the take can hold and no
    // further. wiring.js raises it a step for each kill of the life (KILL_STEPS). Its energy lies
    // between 4 and 20 kHz, which the stereo rates code loosely (Opus 96: correlation 0.94 with the
    // cut; MP3 128 drops all of 16-20 kHz, 2 dB of it): Opus 160 and MP3 256 keep every band within
    // 0.2 dB (correlation 0.99).
    id: 'hit:kill', file: 'hit-kill', variants: 3, channels: 2, rate: { webm: 160, mp3: 256 }, sources: ['vscoTriangle', 'vscoTriangleRr2', 'vscoTriangleV1'], lift: -5.0,
    build(v, h) {
      const [l, r] = h.stereo(['vscoTriangle', 'vscoTriangleRr2', 'vscoTriangleV1'][v]);
      let pk = 0;
      for (let i = 0; i < l.length; i++) pk = Math.max(pk, Math.abs(l[i]), Math.abs(r[i]));
      let on = 0;
      while (on < l.length && Math.abs(l[on]) < pk * 0.25 && Math.abs(r[on]) < pk * 0.25) on++;
      const start = Math.max(0, on - h.ms(3));
      const n = h.sec(0.25);
      const fi = h.ms(2);
      const fo = h.ms(80);
      return [l, r].map((x) => {
        const y = x.slice(start, start + n);
        for (let i = 0; i < y.length; i++) {
          let g = i < fi ? i / fi : 1;
          if (i >= n - fo) g *= 0.5 - 0.5 * Math.cos((Math.PI * (n - i)) / fo);
          y[i] *= g;
        }
        return h.endOnZero(y);
      });
    },
  },
  {
    // The RISE drop confirm: a small bright tick. It used to be the glockenspiel's F6 tone, and
    // with the rest of the celesta that tone left the game (wave 14): a bell reads as a shrine, a
    // metal ping reads as this game. Its level stays where it was. Three takes now (the audio
    // variants wave), measured through this recipe's own chain against the outgoing sparkLight
    // (2451 Hz centroid, -40 dB at 105 ms): the claves (2434 Hz, 155 ms, high band 0.72) matches
    // its pitch in wood, and the two medium Kenney hits (1275 Hz/110 ms, 1093 Hz/55 ms) darken it.
    // The brake drum was measured and rejected: 1943 Hz, -40 dB at 205 ms, mid band 0.71 - a clang
    // that rings past the confirm's job. The outgoing tick's file (impactMetal_light_001) leaves
    // this seat only: it stays in the game as metalLight1, the headshot's edge, so its sparkLight
    // alias is struck from sources.mjs with this change.
    id: 'hit:confirm', file: 'hit-confirm', variants: 3, channels: 1, rate: RATE.mono, sources: ['vscoClaves', 'metalMedium0', 'metalMedium2'], ref: 'hit:kill', lift: -5, recordedOnly: true,
    build(v, h) {
      const x = h.mono(['vscoClaves', 'metalMedium0', 'metalMedium2'][v]);
      const on = h.onset(x, 0, 0.2);
      const y = h.fadeOut(h.envelope(h.take(x, on, 1, 0.45), { pre: 0.001, hold: 0.02, tau: 0.1 }), 0.08);
      hp1(y, 500);
      return [h.endOnZero(y)];
    },
  },

  // ---- the knife: the swing, the miss, the flesh hit and the kill, all recorded ----
  {
    // The swing: a recorded whoosh building to the cut (SWING_CUT, where mix.js KNIFE_SWING_CUT
    // puts it) and away. Every swing plays it at its start, hit or miss.
    // 2 dB under the synthesised swing: the blow (the flesh) has to read over the air it rides on.
    id: 'knife:swing', file: 'knife-swing', variants: 3, channels: 1, rate: RATE.mono, sources: ['cableSwoosh', 'whipWoosh', 'bambooSwosh'], lift: -2,
    build(v, h) {
      return [h.endOnZero(whoosh(h, WHOOSHES[v], SWING_CUT, 0.34, 0.05))];
    },
  },
  {
    // A miss: the same air carried on past the cut, darker, longer, quieter, the blade slowing:
    // what a hit's flesh would have stopped. The wiring starts it at the cut.
    id: 'knife:miss', file: 'knife-miss', variants: 3, channels: 1, rate: RATE.mono, sources: ['cableSwoosh', 'whipWoosh', 'bambooSwosh'], lift: -1,
    build(v, h) {
      let y = whoosh(h, WHOOSHES[v], 0.012, 0.3, 0.09);
      y = h.resample(y, 0.86);
      biquad(y, 'lp', 6500, 0.7);
      return [h.endOnZero(h.trimQuiet(y, -50))];
    },
  },
  {
    // The flesh hit: a recorded blade into a watermelon, cut to its wet, crisp front (the snap of
    // the rind, the squelch), with the dull body of a knife into a melon under it. Bright and
    // short: nothing like the gun's dry body thwack (hit:marker) or the headshot's ring.
    id: 'knife:flesh', file: 'knife-flesh', variants: 3, channels: 1, rate: RATE.mono, sources: ['fleshStabs', 'melonStab'], lift: 1,
    build(v, h) {
      const x = h.mono('fleshStabs');
      const at = [0.08, 3.74, 9.73][v];
      const on = h.onset(x, at - 0.06, at + 0.06, 0.2);
      let y = h.envelope(h.take(x, on, 1, 0.2), { pre: 0.001, hold: 0.03, tau: 0.045 });
      biquad(y, 'hp', 140, 0.7);
      biquad(y, 'peak', 2600, 0.9, 4);
      y = h.norm(y);
      const m = h.mono('melonStab');
      const mat = [0.49, 0.71, 1.27][v];
      const mon = h.onset(m, mat - 0.06, mat + 0.04, 0.2);
      const body = h.envelope(h.take(m, mon, 1, 0.12), { pre: 0.001, hold: 0.015, tau: 0.03 });
      biquad(body, 'lp', 1800, 0.7);
      biquad(body, 'hp', 90, 0.7);
      y = h.mix(y, h.scaleTo(body, 0.55), 1, 0.002);
      return [h.endOnZero(h.trimQuiet(y, -48))];
    },
  },
  {
    // The knife kill: a bright steel "shing", the blade drawn back out, over the flesh and the
    // kill's own body and tone. Recorded steel on steel, high-passed into a short ring.
    id: 'knife:kill', file: 'knife-kill', variants: 2, channels: 1, rate: RATE.mono, sources: ['schwing', 'unsheath'], ref: 'knife:flesh', lift: -3,
    build(v, h) {
      const x = h.mono(v ? 'unsheath' : 'schwing');
      const on = h.onset(x, 0, 0.3, 0.2);
      let y = h.envelope(h.take(x, on, 2, 0.42), { pre: 0.002, hold: 0.06, tau: 0.09 });
      biquad(y, 'hp', 1400, 0.7);
      biquad(y, 'hp', 1400, 0.7);
      biquad(y, 'peak', 4800, 1, 3);
      biquad(y, 'lp', 12000, 0.7);
      return [h.endOnZero(h.trimQuiet(h.norm(y), -50))];
    },
  },

  // ---- the sidearms' reloads: recorded foley, each hit where its first-person beat is ----
  // A reload cue starts so that its hit (mix.js accentOf) lands on the beat: the magazine's
  // release and its seat and the loader's rounds at 0, the slide's slam 30 ms in, the crane's
  // stop 90 ms, the ejector rod 50 ms and the cylinder's latch 45 ms (synth/mech.js). Each take is
  // cut so that its loudest sample sits there.
  {
    // The P9's magazine let go: the catch, and the empty magazine sliding out of the well.
    id: 'mag_out:pistol', file: 'p9-mag-out', variants: 2, channels: 1, rate: RATE.mono, sources: ['g17handling', 'g17mag'], lift: 0,
    build(v, h) {
      const y = v ? foley(h, 'g17mag', [16.1, 16.2], 0.004, 0.32, { tau: 0.07, hold: 0.05 }) : foley(h, 'g17handling', [1.7, 1.8], 0.004, 0.32, { tau: 0.07, hold: 0.05 });
      return [h.endOnZero(h.trimQuiet(y, -48))];
    },
  },
  {
    // The fresh magazine driven home: the latch's crisp click with the body's thump under it.
    id: 'mag_in:pistol', file: 'p9-mag-in', variants: 2, channels: 1, rate: RATE.mono, sources: ['g17mag'], lift: 1,
    build(v, h) {
      const y = foley(h, 'g17mag', v ? [37.66, 37.76] : [8.7, 8.8], 0.003, 0.26, { tau: 0.05, hold: 0.02, eq: [['peak', 3200, 1, 2]], body: [240, 0.035, 0.5] });
      return [h.endOnZero(h.trimQuiet(y, -48))];
    },
  },
  {
    // The slide let go: its short run and the slam home (the P9's empty reload, and its equip sound).
    id: 'release:pistol', file: 'p9-slide', variants: 2, channels: 1, rate: RATE.mono, sources: ['g17slide'], lift: 0,
    build(v, h) {
      const y = foley(h, 'g17slide', v ? [14.55, 14.63] : [21.35, 21.43], 0.03, 0.3, { tau: 0.06, hold: 0.03, body: [300, 0.03, 0.45] });
      return [h.endOnZero(h.trimQuiet(y, -48))];
    },
  },
  {
    // The Judge's cylinder swung out: the latch, and the crane against its stop.
    id: 'cyl:open', file: 'judge-open', variants: 2, channels: 1, rate: RATE.mono, sources: ['revReload', 'revHandling'], lift: 0,
    build(v, h) {
      const y = v ? foley(h, 'revHandling', [7.88, 7.96], 0.09, 0.3, { tau: 0.06, hold: 0.03 }) : foley(h, 'revReload', [0.17, 0.25], 0.09, 0.3, { tau: 0.06, hold: 0.03 });
      return [h.endOnZero(h.trimQuiet(y, -48))];
    },
  },
  {
    // The ejector rod driven home, then six empties falling out and ringing off the floor.
    id: 'cyl:eject', file: 'judge-eject', variants: 2, channels: 1, rate: RATE.mono, sources: ['revHandling', 'casingsTile', 'casingsConcrete'], lift: 0,
    build(v, h) {
      let y = foley(h, 'revHandling', [20.3, 20.4], 0.05, 0.16, { tau: 0.04, hold: 0.02 });
      const brass = h.mono(v ? 'casingsConcrete' : 'casingsTile');
      // A few separate drops of the casings' takes, spread over a third of a second.
      const takes = v ? [[2.2, 2.45], [4.0, 4.2], [9.85, 10.0]] : [[3.0, 3.6], [8.0, 8.6], [14.0, 14.6]];
      takes.forEach(([a, b], i) => {
        const on = h.onset(brass, a, b, 0.3);
        const c = h.envelope(h.take(brass, on, 1, 0.22), { pre: 0.001, hold: 0.02, tau: 0.06 });
        biquad(c, 'hp', 900, 0.7);
        y = h.mix(y, h.scaleTo(c, 0.42 - 0.08 * i), 1, 0.1 + 0.08 * i);
      });
      // The rod's click and the brass, with the hiss of the takes rolled off the top.
      biquad(y, 'lp', 9000, 0.7);
      return [h.endOnZero(h.trimQuiet(h.norm(y), -50))];
    },
  },
  {
    // The speed loader's rounds dropping into the chambers on the insert tick.
    id: 'cyl:load', file: 'judge-load', variants: 2, channels: 1, rate: RATE.mono, sources: ['revReload', 'propRevolver'], lift: 0,
    build(v, h) {
      const y = v ? foley(h, 'propRevolver', [2.0, 2.1], 0.004, 0.3, { tau: 0.07, hold: 0.04 }) : foley(h, 'revReload', [1.54, 1.62], 0.004, 0.3, { tau: 0.07, hold: 0.04 });
      return [h.endOnZero(h.trimQuiet(y, -48))];
    },
  },
  {
    // The cylinder snapped shut: the crane home and the latch.
    id: 'cyl:close', file: 'judge-close', variants: 2, channels: 1, rate: RATE.mono, sources: ['revReload', 'revHandling'], lift: 1,
    build(v, h) {
      const y = v ? foley(h, 'revHandling', [6.17, 6.25], 0.045, 0.28, { tau: 0.05, hold: 0.03, body: [330, 0.03, 0.4] }) : foley(h, 'revReload', [2.3, 2.37], 0.045, 0.28, { tau: 0.05, hold: 0.03, body: [330, 0.03, 0.4] });
      return [h.endOnZero(h.trimQuiet(y, -48))];
    },
  },

  // ---- match flow stingers (stereo) ----
  {
    // Match start: a short rise into a hard hit with low brass under it. Tense, about two seconds.
    // Three bakes of the same recordings (the audio variants wave): the hit lands a little earlier
    // or later, the brass/riser balance and the sub note move (49/52/46 Hz) - the same gesture,
    // never quite the same attack. Variant 0 is the outgoing bake unchanged.
    id: 'sting:match_start', file: 'sting-start', variants: 3, channels: 2, rate: RATE.stereo, sources: ['riser', 'hardHit', 'braam'], lift: 1.5, ceiling: 0.84,
    build(v, h) {
      const P = [
        { hitAt: 0.55, riser: 0.55, brass: 0.5, subHz: 49, sub: 0.12 },
        { hitAt: 0.62, riser: 0.48, brass: 0.58, subHz: 52, sub: 0.14 },
        { hitAt: 0.47, riser: 0.62, brass: 0.43, subHz: 46, sub: 0.1 },
      ][v];
      const rise = h.stereo('riser');
      const peakAt = h.loudestAt(rise[0], 8, 11);
      const hitAt = P.hitAt;
      const rs = rise.map((c) => {
        const y = c.slice(peakAt - h.sec(hitAt), peakAt + h.sec(0.05));
        h.fadeIn(y, 0.25);
        h.fadeOut(y, 0.04);
        return y;
      });
      const hit = h.stereo('hardHit').map((c) => {
        const on = h.onset(c, 0, 0.2);
        const y = h.fadeOut(h.envelope(h.take(c, on, 1, 1.75), { pre: 0.001, hold: 0.25, tau: 0.45 }), 0.3);
        biquad(y, 'peak', 420, 0.8, 7);
        biquad(y, 'loshelf', 90, 0.7, -6);
        return y;
      });
      const brass = h.stereo('braam').map((c) => {
        const y = h.fadeOut(h.envelope(c.slice(0, h.sec(1.6)), { pre: 0.001, hold: 0.3, tau: 0.5 }), 0.3);
        biquad(y, 'peak', 550, 0.8, 8);
        biquad(y, 'loshelf', 120, 0.7, -6);
        return y;
      });
      const out = [0, 1].map((ch) => {
        let y = new Float32Array(h.sec(2.4));
        y = h.mix(y, rs[ch], P.riser, 0);
        y = h.mix(y, hit[ch], 1, hitAt);
        y = h.mix(y, brass[ch], P.brass, hitAt);
        y = h.mix(y, sub(h.sec(1.2), P.subHz, 0.3), P.sub, hitAt);
        return y;
      });
      return out.map((c) => h.endOnZero(c));
    },
  },
  {
    // Victory: a cymbal-and-bass hit, a rising D major arpeggio on the bells and a warm D major chord
    // that swells under it. About three seconds; no fanfare. Three bakes (the audio variants wave):
    // the pad voicing re-voices the same D major chord, the swell starts a little sooner or later
    // and the metal hit lands at a different height. Variant 0 is the outgoing bake unchanged.
    id: 'sting:victory', file: 'sting-victory', variants: 3, channels: 2, rate: RATE.stereo, sources: ['dramaticHit', 'riser', 'sparkHeavy'], lift: 1.5, ceiling: 0.84,
    build(v, h) {
      const P = [
        { pad: [50, 62, 66, 69, 74], padAt: 0.12, swellIn: 1.3, swell: 0.4, sparkAt: 1.75, spark: 0.45 },
        { pad: [38, 50, 62, 69, 74], padAt: 0.2, swellIn: 1.15, swell: 0.45, sparkAt: 1.6, spark: 0.38 },
        { pad: [50, 57, 62, 66, 69], padAt: 0.05, swellIn: 1.45, swell: 0.35, sparkAt: 1.9, spark: 0.52 },
      ][v];
      const hit = h.mono('dramaticHit');
      const on = h.onset(hit, 0, 0.2);
      const hy = h.fadeOut(h.envelope(h.take(hit, on, 1, 3.2), { pre: 0.001, hold: 0.4, tau: 0.8 }), 0.3);
      biquad(hy, 'peak', 380, 0.8, 5);
      biquad(hy, 'loshelf', 90, 0.7, -5);
      let x = new Float32Array(h.sec(3.6));
      x = h.mix(x, hy, 0.85, 0);
      // The bell arpeggio is gone (wave 14: the celesta left the game). In its place a swell that
      // rises out of the hit and one metal hit at its top: the moment has weight, not a chime.
      const swell = h.stereo('riser');
      const peakAt = h.loudestAt(swell[0], 8, 11);
      x = h.mix(x, swell[0].slice(Math.max(0, peakAt - h.sec(P.swellIn)), peakAt + h.sec(0.02)), P.swell, 0.5);
      x = h.mix(x, swell[1].slice(Math.max(0, peakAt - h.sec(P.swellIn)), peakAt + h.sec(0.02)), P.swell, 0.52);
      const spark = h.mono('sparkHeavy');
      const sOn = h.onset(spark, 0, 0.2);
      x = h.mix(x, h.fadeOut(h.envelope(h.take(spark, sOn, 1, 1.1), { pre: 0.001, hold: 0.05, tau: 0.22 }), 0.2), P.spark, P.sparkAt);
      P.pad.forEach((m, i) => { x = h.mix(x, pad(h.sec(3.4), midi(m), 0.35, 1.1, 0.7, 48000, { bright: 0.7 }), i === 0 ? 0.06 : 0.1, P.padAt); });
      hp1(x, 30);
      return room(h, x, 0.28, 1.4, 5).map((c) => h.endOnZero(h.fadeOut(c, 0.3)));
    },
  },
  {
    // Defeat: a low impact, the low brass a minor third down, a D minor chord and a falling third on the
    // bells, quiet. Darker and slower than the victory; never a joke. Three bakes (the audio
    // variants wave): the D minor pad re-voices (the root drops an octave, the fifth moves), the
    // brass is resampled a step faster or slower and the closing metal hit moves. Variant 0 is
    // the outgoing bake unchanged.
    id: 'sting:defeat', file: 'sting-defeat', variants: 3, channels: 2, rate: RATE.stereo, sources: ['lowImpact', 'braam', 'sparkHeavy'], lift: 1.5, ceiling: 0.84,
    build(v, h) {
      const P = [
        { pad: [50, 62, 65, 69], padAt: 0.25, brassRate: 0.84, brass: 0.55, sparkAt: 1.05, spark: 0.3 },
        { pad: [38, 50, 57, 62, 65], padAt: 0.32, brassRate: 0.8, brass: 0.6, sparkAt: 1.18, spark: 0.26 },
        { pad: [50, 57, 62, 65, 69], padAt: 0.18, brassRate: 0.89, brass: 0.5, sparkAt: 0.92, spark: 0.34 },
      ][v];
      const imp = h.mono('lowImpact');
      const on = h.onset(imp, 0, 0.2);
      const iy = h.fadeOut(h.envelope(h.take(imp, on, 1, 3.4), { pre: 0.001, hold: 0.3, tau: 0.9 }), 0.3);
      biquad(iy, 'loshelf', 100, 0.7, -9);
      biquad(iy, 'peak', 300, 0.8, 6);
      const br = h.resample(h.mono('braam').slice(0, h.sec(3.1)), P.brassRate);
      h.fadeOut(h.envelope(br, { pre: 0.001, hold: 0.6, tau: 0.9 }), 0.3);
      biquad(br, 'peak', 480, 0.8, 9);
      biquad(br, 'loshelf', 110, 0.7, -6);
      let x = new Float32Array(h.sec(3.8));
      x = h.mix(x, iy, 0.7, 0);
      x = h.mix(x, br, P.brass, 0.02);
      P.pad.forEach((m, i) => { x = h.mix(x, pad(h.sec(3.6), midi(m), 0.6, 1.0, 0.8, 48000, { bright: 0.55 }), i === 0 ? 0.06 : 0.12, P.padAt); });
      // The celesta's falling third is gone (wave 14). In its place one heavy metal hit at the end:
      // the news lands and stops.
      const spark = h.mono('sparkHeavy');
      const sOn = h.onset(spark, 0, 0.2);
      x = h.mix(x, h.fadeOut(h.envelope(h.take(spark, sOn, 1, 1.4), { pre: 0.001, hold: 0.04, tau: 0.3 }), 0.25), P.spark, P.sparkAt);
      lp1(x, 6000);
      hp1(x, 28);
      return room(h, x, 0.3, 1.5, 7).map((c) => h.endOnZero(h.fadeOut(c, 0.35)));
    },
  },

  {
    // Level up: three metal hits that rise in weight, quick and bright. The F major arpeggio of
    // bells is gone (wave 14: the celesta left the game); the lift is said in the game's own voice.
    // Three bakes from the same three recordings (the audio variants wave, zero-fetch: the fetch
    // candidates - qubodup's pings, freesound 442943, and the LilMati pings - were not fetched
    // this wave, so nothing measured favours them over reordering the trio already in the pack
    // (pingTin 457 Hz centroid, sub 0.37; sparkHeavy 350 Hz, sub 0.68 - the low weight is already
    // in the family). Variant 0 is the
    // outgoing bake: rise in weight. Variant 1 puts the tin ping in the middle; variant 2 leads
    // with the heavy hit and lets the ping ring last.
    id: 'ui:levelup', file: 'ui-levelup', variants: 3, channels: 2, rate: RATE.stereo, sources: ['pingTin', 'sparkMedium', 'sparkHeavy'], lift: 0,
    build(v, h) {
      const hits = [
        [['pingTin', 0, 0.26], ['sparkMedium', 0.075, 0.3], ['sparkHeavy', 0.16, 0.34]],
        [['sparkMedium', 0, 0.3], ['pingTin', 0.07, 0.22], ['sparkHeavy', 0.15, 0.38]],
        [['sparkHeavy', 0, 0.3], ['sparkMedium', 0.08, 0.34], ['pingTin', 0.17, 0.24]],
      ][v];
      let x = new Float32Array(h.sec(1.4));
      for (const [key, at, gain] of hits) {
        const s = h.mono(key);
        const on = h.onset(s, 0, 0.2);
        x = h.mix(x, h.fadeOut(h.envelope(h.take(s, on, 1, 0.9), { pre: 0.001, hold: 0.02, tau: 0.16 }), 0.12), gain, at);
      }
      hp1(x, 400);
      // the level-up is the game's brightest menu moment: the metal hits keep their top end
      biquad(x, 'hishelf', 3000, 0.7, 9);
      biquad(x, 'peak', 4500, 0.8, 4);
      return room(h, x, 0.22, 0.8, 13).map((c) => h.endOnZero(h.fadeOut(c, 0.15)));
    },
  },

  // ---- interface: recorded clicks ----
  ui('ui:hover', 'ui-hover', ['uiTick2', 'uiTick1', 'uiTick4']),
  ui('ui:click', 'ui-click', ['uiSelect1', 'uiSelect2', 'uiSelect3', 'uiSelect4']),
  ui('ui:back', 'ui-back', ['uiBack2', 'uiBack4', 'uiBack1', 'uiBack3']),
  ui('ui:confirm', 'ui-confirm', ['uiConfirm3', 'uiConfirm2', 'uiConfirm1', 'uiConfirm4']),
  ui('ui:error', 'ui-error', ['uiError4', 'uiError3', 'uiError1', 'uiError2']),
  ui('ui:toggle', 'ui-toggle', ['uiToggle1', 'uiToggle2', 'uiToggle3', 'uiToggle4']),
  ui('ui:tick', 'ui-tick', ['uiTick1', 'uiTick4']),

  // ---- the alert layer in one voice (kenney.mjs, wave 14) ----
  ...KENNEY_RECIPES,
  // ---- the weapon handling and movement foley: recordings only (foley.mjs) ----
  ...FOLEY_RECIPES,
  // ---- the announcer's voice lines: recordings only (voice.mjs) ----
  ...VOICE_RECIPES,
  // ---- the board's interface sounds: recordings only, three takes each (boardUi.mjs) ----
  ...UI_BOARD_RECIPES,
  // ---- rec-world: the world, impacts, body and ambience, recorded only (world.mjs, its own sorted block) ----
  ...WORLD_RECIPES,
  ...GRAVEYARD_RECIPES,
  // ---- end rec-world ----
];
