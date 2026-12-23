// The eight loop strips: ambience beds, interior room tone, three looping
// prop emitters (positional), the menu drone and a spare.
//
//   source (looping) -> vol -> lp -> [panner] -> ambience bus | music bus
//
// A slot changes its sound by fading the old source out and starting the new
// one on the clean strip afterwards; nothing is ever cut. A recorded loop names
// its loop points (`rec.loop`, seconds: the file has a margin of the loop's own
// sound on either side, so the codec's padding never reaches the seam); a
// synthesised one loops whole.

import { makePanner, onSourceEnded, stopSource } from './nodes.js';

export const LOOP_SLOTS = Object.freeze(['bed', 'bed2', 'room', 'emit0', 'emit1', 'emit2', 'music', 'aux']);
const EMITTER_SLOTS = new Set(['emit0', 'emit1', 'emit2']);

/**
 * @typedef {Object} Loop
 * @property {string} slot
 * @property {AudioBufferSourceNode|null} src
 * @property {any} rec       the SoundRecord playing, or null
 * @property {GainNode} vol
 * @property {BiquadFilterNode} lp
 * @property {PannerNode|null} panner
 * @property {number} gain
 * @property {number} restartAt  an emitter loop's visit ends here (context seconds): it restarts at a new place inside
 */

/**
 * @param {BaseAudioContext} ac
 * @param {{ambience: GainNode, music: GainNode}} buses
 */
export function createLoops(ac, buses) {
  /** @type {Record<string, Loop>} */
  const loops = {};
  for (const slot of LOOP_SLOTS) {
    const vol = ac.createGain();
    vol.gain.value = 0;
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 22000;
    lp.Q.value = 0.5;
    vol.connect(lp);
    let panner = null;
    if (EMITTER_SLOTS.has(slot)) {
      panner = makePanner(ac, false);
      lp.connect(panner);
      panner.connect(buses.ambience);
    } else {
      lp.connect(slot === 'music' ? buses.music : buses.ambience);
    }
    loops[slot] = { slot, src: null, rec: null, vol, lp, panner, gain: 0, rate: 1, restartAt: Infinity };
  }

  function setLoopGain(slot, gain, tc = 0.3) {
    const l = loops[slot];
    if (!l || !l.src) return;
    l.gain = gain;
    l.vol.gain.setTargetAtTime(gain, ac.currentTime + 0.001, Math.max(0.01, tc));
  }

  return {
    loops,
    setLoopGain,

    /**
     * Put a looping sound on a slot (or clear it with rec = null), fading.
     * @param {string} slot @param {any} rec @param {AudioBuffer|null} buffer
     */
    setLoop(slot, rec, buffer, gain, fade = 1) {
      const l = loops[slot];
      if (!l) return;
      const t = ac.currentTime;
      if (l.rec === rec && l.src) {
        // An emitter's one take must not cycle identically under a player who stays by it
        // (CRITIQUE 14.9): past its visit it falls through and restarts at a new place inside.
        if (!EMITTER_SLOTS.has(slot) || t < l.restartAt) {
          setLoopGain(slot, gain, fade / 3);
          return;
        }
      }
      if (l.src) {
        // the old source fades with the strip; the new one needs a clean strip,
        // so the swap waits for the fade when something is playing
        l.vol.gain.cancelScheduledValues(t);
        l.vol.gain.setTargetAtTime(0, t, 0.08);
        stopSource(l.src, t + 0.4);
        l.src = null;
      }
      l.rec = rec && buffer ? rec : null;
      l.gain = 0;
      if (!rec || !buffer) return;
      const startAt = t + 0.42;
      const src = ac.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const lp = rec.loop && rec.loop[1] > rec.loop[0] && rec.loop[1] <= buffer.duration ? rec.loop : null;
      if (lp) {
        src.loopStart = lp[0];
        src.loopEnd = lp[1];
      }
      src.onended = onSourceEnded;
      src.connect(l.vol);
      // beds start somewhere inside the loop so two visits never open identically;
      // music starts on its downbeat, a piece heard from the middle sounds broken
      const from = lp ? lp[0] : 0;
      const len = lp ? lp[1] - lp[0] : buffer.duration;
      src.start(startAt, slot === 'music' ? 0 : from + ((len * ((t * 7.31) % 1)) % len));
      // The slot's own rate (the slow-motion beat, 7.5) rides on to the new source: a strip that
      // changes its sound mid-beat does not snap back to full speed.
      src.playbackRate.value = l.rate;
      l.src = src;
      // The visit lasts two or three loops (the same hash that picks the starting place).
      l.restartAt = EMITTER_SLOTS.has(slot) ? startAt + len * (2 + ((startAt * 7.31) % 1)) : Infinity;
      l.gain = gain;
      l.vol.gain.setValueAtTime(0, startAt);
      l.vol.gain.setTargetAtTime(gain, startAt, Math.max(0.02, fade / 3));
    },

    /**
     * The slot's playback rate: 1 is its own speed, less is slower and lower with it. The
     * slow-motion beat bends the world's own loops with the picture (CONTRACT 7.5).
     */
    setLoopRate(slot, rate, tc = 0.12) {
      const l = loops[slot];
      if (!l) return;
      const r = Math.min(2, Math.max(0.05, Number(rate) || 1));
      l.rate = r;
      if (!l.src) return;
      l.src.playbackRate.setTargetAtTime(r, ac.currentTime, Math.max(0.01, tc));
    },

    /** Every slot's rate at once: the world's own speed, the slow-motion beat (7.5). */
    setAllRates(rate, tc = 0.12) {
      for (const slot of Object.keys(loops)) {
        const l = loops[slot];
        const r = Math.min(2, Math.max(0.05, Number(rate) || 1));
        l.rate = r;
        if (l.src) l.src.playbackRate.setTargetAtTime(r, ac.currentTime, Math.max(0.01, tc));
      }
    },

    setLoopFilter(slot, hz, tc = 0.3) {
      const l = loops[slot];
      if (l) l.lp.frequency.setTargetAtTime(hz, ac.currentTime, tc);
    },

    setLoopPos(slot, x, y, z) {
      const p = loops[slot]?.panner;
      if (!p) return;
      if (p.positionX) {
        p.positionX.value = x;
        p.positionY.value = y;
        p.positionZ.value = z;
      } else {
        p.setPosition(x, y, z);
      }
    },

    stopAll() {
      for (const l of Object.values(loops)) stopSource(l.src, 0);
    },
  };
}
