// The stings that had no recording (2026-12-06). Until this file, twelve of the game's sounds and
// three of the progression's chimes were silence in the browser: the catalogue listed them, the
// engine asked for them, and no file existed, so the player heard nothing where a medal, a score,
// the recon sweep, an announcement, a death, the countdown, the draw or an XP line should have been.
//
// Each is cut from the recordings the game already credits (the struck anvil, the glockenspiel in D,
// the cinematic hits, the struck pot, the Kenney impacts) and loudness-matched to the synthesised
// sound it replaces, so it sits in the mix exactly where that one did. Nothing here is generated: a
// note is a recording played at another rate, a room is a filter, an envelope is a fade.
//
// One family, three registers. The struck brass (anvil1, anvil2) opens the medals, the unlock and the
// big announcements; the bells (the glockenspiel take, in D) carry every melody; the recorded hits
// (hardHit, lowImpact, braam) give the moments their weight, always under the bells, never over them.

import { biquad, hp1, lp1 } from '../../client/src/audio/synth/dsp.js';
import { bell, bellMidi, room, tink } from './dna.mjs';

/** Opus bit rates (kbps) by kind; the MP3 fallback gets `mp3`. The medal family uses the same three. */
const RATE = {
  tick: { webm: 32, mp3: 64 }, // a tock, a chime: under half a second
  sting: { webm: 40, mp3: 80 }, // a medal, a sweep, an announcement
  big: { webm: 48, mp3: 96 }, // the moments that carry weight
};

/**
 * The momentary loudness (LUFS, BS.1770 400 ms) of each synthesised sound on main (2026-12-06), the
 * day before this file: what each recorded file is normalised to, so it sits in the mix where the
 * sound it replaces did. Fixed here, so that changing a fallback recipe never moves the files.
 */
export const STING_REFERENCE_LUFS = Object.freeze({
  'sting:draw': -11.1, 'sting:medal': -10.8, 'sting:medal_big': -11.9, 'sting:score': -31.6,
  'sting:sweep': -12.6, 'sting:sweep_enemy': -14.3, 'sting:announce': -15.3,
  'sting:announce_good': -14.6, 'sting:announce_bad': -16.2, 'sting:death': -12.5,
  'sting:countdown': -33.6, 'sting:countdown_final': -30.3,
  'ui:xp': -33.2, 'ui:unlock': -17.8, 'ui:complete': -20.5,
});

/** The metal tick a radio makes when it keys up: the announcements' own little click. */
function keying(h, key) {
  const x = h.mono(key);
  const on = h.onset(x, 0, 0.1);
  const y = h.envelope(h.take(x, on, 1, 0.05), { pre: 0.0005, hold: 0.004, tau: 0.012 });
  biquad(y, 'hp', 2000, 0.7);
  biquad(y, 'peak', 4200, 1, 3);
  return h.norm(y);
}

/** A soft wooden knock: the countdown's clock, and the score popup's tap. */
function knock(h, key, { from = 0, to = 0.12, len = 0.14, lp = 3200, hp = 200, tau = 0.035 } = {}) {
  const x = h.mono(key);
  const on = h.onset(x, from, to);
  const y = h.envelope(h.take(x, on, 1, len), { pre: 0.001, hold: 0.006, tau });
  biquad(y, 'lp', lp, 0.7);
  biquad(y, 'hp', hp, 0.7);
  return h.norm(y);
}

/** A recorded cinematic hit, its body taken off, under the bells. */
function weight(h, key, { len = 1.2, hold = 0.12, tau = 0.35, lp = 0, shelf = -6 } = {}) {
  const x = h.mono(key);
  const on = h.onset(x, 0, 0.4);
  const y = h.envelope(h.take(x, on, 1, len), { pre: 0.001, hold, tau });
  if (lp) biquad(y, 'lp', lp, 0.7);
  if (shelf) biquad(y, 'loshelf', 110, 0.7, shelf);
  return h.norm(y);
}

export const STING_RECIPES = [
  // ---- the medals: every kill that earns one says so ----
  {
    // A medal: the family's struck brass and two bells in D. Short, and level with the synthesised
    // medal it replaces: a medal comes often, and it must never talk over the shot that earned it.
    id: 'sting:medal', file: 'sting-medal', variants: 1, channels: 1, rate: RATE.sting, sources: ['anvil1', 'glock'], ref: 'sting:medal', ceiling: 0.86, maxLimit: 10,
    build(v, h) {
      let x = h.mix(new Float32Array(h.sec(0.6)), tink(h, 'anvil1'), 0.42, 0);
      x = h.mix(x, bell(h, bellMidi(86), 0.5, 0.16), 0.32, 0.005); // D6
      x = h.mix(x, bell(h, bellMidi(93), 0.55, 0.2), 0.28, 0.08); // A6
      hp1(x, 600);
      return [h.endOnZero(h.fadeOut(x, 0.14))];
    },
  },
  {
    // A big medal (a triple, a five kill, a ten): the same family, louder and wider. A recorded
    // cinematic hit gives it the weight, the bells sit over it, and the whole thing is under the
    // synthesised medal_big it replaces: it lands in a fight, not over it.
    id: 'sting:medal_big', file: 'sting-medal-big', variants: 1, channels: 1, rate: RATE.big, sources: ['anvil2', 'glock', 'hardHit'], ref: 'sting:medal_big', ceiling: 0.86, maxLimit: 10,
    build(v, h) {
      let x = new Float32Array(h.sec(1.2));
      x = h.mix(x, weight(h, 'hardHit', { len: 0.95, hold: 0.1, tau: 0.3 }), 0.5, 0);
      x = h.mix(x, tink(h, 'anvil2'), 0.45, 0);
      x = h.mix(x, bell(h, bellMidi(86), 0.7, 0.2), 0.28, 0.01); // D6
      x = h.mix(x, bell(h, bellMidi(93), 0.75, 0.24), 0.26, 0.085); // A6
      x = h.mix(x, bell(h, bellMidi(98), 0.8, 0.28), 0.24, 0.16); // D7
      hp1(x, 260);
      return [h.endOnZero(h.fadeOut(x, 0.28))];
    },
  },
  {
    // The score popup (an assist, a kill confirmed, a kill denied): a soft wooden tap and one small
    // bell, under the synthesised score it replaces. It is the quietest of the family: it plays
    // over a fight, and it only has to say that something counted.
    id: 'sting:score', file: 'sting-score', variants: 1, channels: 1, rate: RATE.tick, sources: ['woodTock', 'glock'], ref: 'sting:score', ceiling: 0.8, maxLimit: 8,
    build(v, h) {
      let x = new Float32Array(h.sec(0.3));
      x = h.mix(x, knock(h, 'woodTock', { len: 0.1, tau: 0.022, lp: 2600 }), 0.5, 0);
      x = h.mix(x, bell(h, bellMidi(93), 0.3, 0.1), 0.22, 0.005); // A6
      hp1(x, 500);
      return [h.endOnZero(h.fadeOut(x, 0.08))];
    },
  },
  // ---- the recon sweep: the ping that says the team is being found ----
  {
    // Our side's sweep: a struck pot (a real ping, recorded) answered by its own echoes. Under the
    // synthesised sweep it replaces, but the same idea: one note, then the room answers it.
    id: 'sting:sweep', file: 'sting-sweep', variants: 1, channels: 1, rate: RATE.sting, sources: ['bulletPing'], ref: 'sting:sweep', ceiling: 0.84,
    build(v, h) {
      const x = h.mono('bulletPing');
      const on = h.onset(x, 0, 0.2);
      let ping = h.envelope(h.take(x, on, 1, 0.5), { pre: 0.001, hold: 0.04, tau: 0.1 });
      biquad(ping, 'hp', 900, 0.7);
      biquad(ping, 'peak', 2400, 1, 3);
      ping = h.norm(ping);
      let out = new Float32Array(h.sec(1.2));
      out = h.mix(out, ping, 0.7, 0);
      out = h.mix(out, ping, 0.22, 0.34);
      out = h.mix(out, ping, 0.08, 0.66);
      return [h.endOnZero(h.fadeOut(out, 0.2))];
    },
  },
  {
    // Their side's sweep: the same bell a fourth apart, twice, and lower. Tense by rhythm and
    // pitch, never by a clash: this one says they are being found, not that something broke.
    id: 'sting:sweep_enemy', file: 'sting-sweep-enemy', variants: 1, channels: 1, rate: RATE.sting, sources: ['glock'], ref: 'sting:sweep_enemy', ceiling: 0.84,
    build(v, h) {
      let x = new Float32Array(h.sec(1.0));
      for (const at of [0, 0.28]) {
        x = h.mix(x, bell(h, bellMidi(81), 0.5, 0.12), 0.38, at); // A5
        x = h.mix(x, bell(h, bellMidi(76), 0.55, 0.14), 0.34, at + 0.12); // E5
      }
      lp1(x, 5200);
      hp1(x, 300);
      return [h.endOnZero(h.fadeOut(x, 0.2))];
    },
  },
  // ---- the announcements: the match's own news ----
  {
    // A neutral announcement: a radio keying up and a soft rising fourth. The keying is a recorded
    // metal tick, the fourth is the bells; under the synthesised announce it replaces.
    id: 'sting:announce', file: 'sting-announce', variants: 1, channels: 1, rate: RATE.sting, sources: ['metalLight0', 'glock'], ref: 'sting:announce', ceiling: 0.84, maxLimit: 8,
    build(v, h) {
      let x = new Float32Array(h.sec(0.8));
      x = h.mix(x, keying(h, 'metalLight0'), 0.22, 0);
      x = h.mix(x, bell(h, bellMidi(81), 0.5, 0.16), 0.24, 0.06); // A5
      x = h.mix(x, bell(h, bellMidi(86), 0.55, 0.18), 0.28, 0.17); // D6
      hp1(x, 500);
      return [h.endOnZero(h.fadeOut(x, 0.18))];
    },
  },
  {
    // Good news: the keying, then three bells up a third (D5, F#5, A5). Brighter than the neutral
    // announcement by the melody alone, so the two never have to be told apart.
    id: 'sting:announce_good', file: 'sting-announce-good', variants: 1, channels: 1, rate: RATE.sting, sources: ['metalLight0', 'glock'], ref: 'sting:announce_good', ceiling: 0.84, maxLimit: 8,
    build(v, h) {
      let x = new Float32Array(h.sec(0.95));
      x = h.mix(x, keying(h, 'metalLight0'), 0.18, 0);
      x = h.mix(x, bell(h, bellMidi(74), 0.45, 0.14), 0.2, 0); // D5
      x = h.mix(x, bell(h, bellMidi(78), 0.45, 0.15), 0.22, 0.09); // F#5
      x = h.mix(x, bell(h, bellMidi(81), 0.5, 0.16), 0.32, 0.18); // A5
      hp1(x, 500);
      return [h.endOnZero(h.fadeOut(x, 0.2))];
    },
  },
  {
    // Bad news: two bells down a step (F5, D5) over a soft body. The opposite shape of the good
    // news, so the ear knows which it was before the words are read.
    id: 'sting:announce_bad', file: 'sting-announce-bad', variants: 1, channels: 1, rate: RATE.sting, sources: ['glock', 'softHeavy0'], ref: 'sting:announce_bad', ceiling: 0.84,
    build(v, h) {
      let x = new Float32Array(h.sec(1.0));
      x = h.mix(x, knock(h, 'softHeavy0', { len: 0.16, tau: 0.06, lp: 700, hp: 90 }), 0.4, 0);
      x = h.mix(x, bell(h, bellMidi(77), 0.5, 0.16), 0.22, 0.02); // F5
      x = h.mix(x, bell(h, bellMidi(74), 0.55, 0.2), 0.34, 0.15); // D5
      lp1(x, 4200);
      return [h.endOnZero(h.fadeOut(x, 0.22))];
    },
  },
  // ---- the moments that happen to you ----
  {
    // You go down: a recorded low impact, muffled (it comes through the floor, not the air), and a
    // soft falling fifth under it. Under the synthesised death it replaces, so it still fits under
    // the shot that killed you.
    id: 'sting:death', file: 'sting-death', variants: 1, channels: 1, rate: RATE.big, sources: ['lowImpact', 'glock'], ref: 'sting:death', ceiling: 0.86,
    build(v, h) {
      let x = new Float32Array(h.sec(1.3));
      x = h.mix(x, weight(h, 'lowImpact', { len: 1.0, hold: 0.1, tau: 0.4, lp: 1500, shelf: -3 }), 0.42, 0);
      x = h.mix(x, bell(h, bellMidi(69), 0.55, 0.18), 0.34, 0.05); // A4
      x = h.mix(x, bell(h, bellMidi(62), 0.6, 0.22), 0.4, 0.3); // D4
      lp1(x, 3200);
      hp1(x, 60);
      return [h.endOnZero(h.fadeOut(x, 0.3))];
    },
  },
  {
    // The countdown's second: a wooden tock, muted. Under the synthesised countdown it replaces.
    id: 'sting:countdown', file: 'sting-countdown', variants: 1, channels: 1, rate: RATE.tick, sources: ['woodTock'], ref: 'sting:countdown', ceiling: 0.8, maxLimit: 8,
    build(v, h) {
      const y = knock(h, 'woodTock', { len: 0.12, tau: 0.03, lp: 3000 });
      return [h.endOnZero(h.fadeOut(y, 0.05))];
    },
  },
  {
    // The last ten seconds: the same clock, tighter and higher, with a faint bell on top of it.
    id: 'sting:countdown_final', file: 'sting-countdown-final', variants: 1, channels: 1, rate: RATE.tick, sources: ['woodTock', 'glock'], ref: 'sting:countdown_final', ceiling: 0.8, maxLimit: 8,
    build(v, h) {
      const y = knock(h, 'woodTock', { len: 0.12, tau: 0.026, lp: 4200 });
      let x = h.mix(new Float32Array(h.sec(0.3)), h.resample(y, 1.22), 0.85, 0);
      x = h.mix(x, bell(h, bellMidi(86), 0.3, 0.1), 0.12, 0); // D6
      hp1(x, 400);
      return [h.endOnZero(h.fadeOut(x, 0.07))];
    },
  },
  {
    // A drawn match: an open fifth that resolves nowhere. Bells in D under the low brass, wide, and
    // slow: the match ended and nobody won it, so it says so without saying it.
    id: 'sting:draw', file: 'sting-draw', variants: 1, channels: 2, rate: RATE.big, sources: ['braam', 'glock'], ref: 'sting:draw', ceiling: 0.84,
    build(v, h) {
      let x = new Float32Array(h.sec(2.2));
      for (const [m, gain] of [[62, 0.2], [69, 0.22], [76, 0.2], [81, 0.26], [88, 0.2]]) {
        x = h.mix(x, bell(h, bellMidi(m), 1.7, 0.45), gain, 0.02);
      }
      const br = h.mono('braam');
      const on = h.onset(br, 0, 1);
      const swell = h.envelope(h.take(br, on, 5, 2.0), { pre: 0.01, hold: 0.25, tau: 0.3 });
      biquad(swell, 'lp', 1800, 0.7);
      x = h.mix(x, h.norm(swell), 0.32, 0);
      hp1(x, 70);
      return room(h, x, 0.3, 1.5, 9).map((c) => h.endOnZero(h.fadeOut(c, 0.3)));
    },
  },
  // ---- the progression's chimes: the reward screen's own voice ----
  {
    // An XP line counted: one small bell, in three rooms. The quietest chime in the game (it plays
    // under the whole reward screen), and the same note every time: the lines are a count, not a
    // tune. Three rooms, so three lines in a row never sound like one recorded file twice.
    id: 'ui:xp', file: 'ui-xp', variants: 3, channels: 2, rate: RATE.tick, sources: ['glock'], ref: 'ui:xp', ceiling: 0.8,
    build(v, h) {
      const b = bell(h, bellMidi(86), 0.16, 0.06); // D6
      const x = room(h, b, 0.16 + v * 0.05, 0.5 + v * 0.2, 21 + v * 7);
      return x.map((c) => h.endOnZero(h.fadeOut(c, 0.05)));
    },
  },
  {
    // An unlock: the struck brass, then two bells up a fifth (D6, A6). The first thing in the game
    // that opens on the anvil, so it is heard as a reward rather than a cue.
    id: 'ui:unlock', file: 'ui-unlock', variants: 2, channels: 2, rate: RATE.sting, sources: ['anvil1', 'glock'], ref: 'ui:unlock', ceiling: 0.84, maxLimit: 6,
    build(v, h) {
      let x = new Float32Array(h.sec(0.6));
      x = h.mix(x, tink(h, 'anvil1'), 0.4, 0);
      x = h.mix(x, bell(h, bellMidi(86), 0.5, 0.16), 0.3, 0.01); // D6
      x = h.mix(x, bell(h, bellMidi(93), 0.55, 0.2), 0.3, 0.1); // A6
      hp1(x, 500);
      return room(h, x, 0.2 + v * 0.06, 0.8 + v * 0.3, 33 + v * 11).map((c) => h.endOnZero(h.fadeOut(c, 0.16)));
    },
  },
  {
    // A challenge completed: three bells (D6, F#6, A6) in two rooms. Brighter than the unlock and
    // quicker, so a challenge ticking off in the reward screen does not sound like a card turning.
    id: 'ui:complete', file: 'ui-complete', variants: 2, channels: 2, rate: RATE.sting, sources: ['glock'], ref: 'ui:complete', ceiling: 0.84,
    build(v, h) {
      let x = new Float32Array(h.sec(0.4));
      x = h.mix(x, bell(h, bellMidi(86), 0.4, 0.12), 0.24, 0); // D6
      x = h.mix(x, bell(h, bellMidi(90), 0.4, 0.13), 0.22, 0.055); // F#6
      x = h.mix(x, bell(h, bellMidi(93), 0.45, 0.15), 0.3, 0.11); // A6
      hp1(x, 500);
      return room(h, x, 0.18 + v * 0.06, 0.7 + v * 0.3, 45 + v * 13).map((c) => h.endOnZero(h.fadeOut(c, 0.12)));
    },
  },
];
