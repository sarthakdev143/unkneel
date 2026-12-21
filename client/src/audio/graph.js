// The Web Audio graph, on any BaseAudioContext (the live context in the game,
// an OfflineAudioContext in the dev harness):
//
//   one-shot strip:  source -> vol -> lp -+-> flat -----------+-> to world | to pre | to direct
//                                         +-> pan -> panner --+   (one of the three is open, at its bus's volume)
//                                         +-> send -> reverb
//   loop strip (loops.js) -> ambience bus | music bus
//   reverb (outdoor slap | interior room, cross-faded) -> weapons bus
//
//   world:  strips of weapons / foley / impacts / ambience, the ambience and weapons buses -> muffle (low-pass) -+
//   pre:    strips of music / body, the music bus ---------------------------------------------------------------+-> compressor -> limiter -> trim -+
//   direct: strips of ui (clicks, hit feedback, alerts: never ducked by gunfire) -----------------------------------------------------------------+-> master -> safety clip -> out
//
// 24 one-shot strips (10 with HRTF panners, 14 equal-power) and 8 loop strips
// are built once and never rewired: where a strip's sound goes (panned or
// flat, which bus) is a set of gains, so every change can be scheduled for
// the instant the new sound starts. That is what makes voice stealing clean:
// the stolen sound fades for 6 ms on its untouched strip, and only then does
// the strip become the newcomer's. A play creates the one source node Web
// Audio requires and nothing else (a local shot under the Heavy gun feel: its
// thump's source and one peaking biquad too, made per shot; CONTRACT 7.6).

import { BUSES, BUS_PATH, HEAVY_BODY_HZ, HEAVY_BODY_Q, HRTF_VOICES, ONE_SHOT_VOICES, UNMUFFLED_BUSES, heardSeconds, pickVoice } from './mix.js';
import { outdoorIr, indoorIr } from './synth/ir.js';
import { createLoops } from './loops.js';
import { makePanner, onSourceEnded, stopSource } from './nodes.js';

export { LOOP_SLOTS } from './loops.js';

/** A stolen voice fades with this time constant and is stopped after STEAL_FADE seconds (-34 dB by then). */
const STEAL_TC = 0.0015;
const STEAL_FADE = 0.006;
/** Fade applied where a sound has fallen below hearing and its strip is freed early. */
const CUT_FADE = 0.03;

function toBuffer(ac, rendered) {
  const buf = ac.createBuffer(rendered.channels.length, rendered.channels[0].length, rendered.sampleRate);
  for (let c = 0; c < rendered.channels.length; c++) buf.copyToChannel(rendered.channels[c], c);
  return buf;
}

/**
 * A ConvolverNode only accepts a buffer at the context's own sample rate
 * (Chrome throws otherwise), and output devices run at 44.1 kHz as often as
 * at 48 kHz. Impulse responses are synthesised at 48 kHz, so they are
 * resampled (linearly: they are shaped noise) to the context's rate.
 */
function toContextRateBuffer(ac, rendered) {
  const from = rendered.sampleRate;
  const to = ac.sampleRate;
  if (!to || from === to) return toBuffer(ac, rendered);
  const ratio = from / to;
  const inLen = rendered.channels[0].length;
  const outLen = Math.max(1, Math.floor(inLen / ratio));
  const buf = ac.createBuffer(rendered.channels.length, outLen, to);
  for (let c = 0; c < rendered.channels.length; c++) {
    const src = rendered.channels[c];
    const dst = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const k = Math.floor(pos);
      const f = pos - k;
      const a = src[k] || 0;
      const b = k + 1 < inLen ? src[k + 1] : 0;
      dst[i] = a + (b - a) * f;
    }
    buf.copyToChannel(dst, c);
  }
  return buf;
}

/**
 * @param {BaseAudioContext} ac
 * @param {{reverb?: boolean}} [opts]
 */
export function createGraph(ac, opts = {}) {
  // Safety net behind everything: transparent below 0.85, never above 0.96.
  const safety = ac.createWaveShaper();
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= 0.85 ? a : 0.85 + 0.14 * Math.tanh((a - 0.85) / 0.14);
    curve[i] = x < 0 ? -y : y;
  }
  safety.curve = curve;
  safety.connect(ac.destination);

  const master = ac.createGain();
  master.gain.value = 0;
  master.connect(safety);

  // The interface bus joins after the dynamics (it is never ducked by
  // gunfire); the safety clip above catches the rare sum that goes over.
  const trim = ac.createGain();
  trim.gain.value = 0.9;
  trim.connect(master);

  const limiter = ac.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.05;
  limiter.connect(trim);

  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.knee.value = 6;
  comp.ratio.value = 2.5;
  comp.attack.value = 0.006;
  // The dynamics open over their release time: a shorter one has them ready sooner (the first
  // sound of a session) and lets a quiet sound through right after a loud one.
  comp.release.value = 0.08;
  comp.connect(limiter);

  const pre = ac.createGain();
  pre.gain.value = 1;
  pre.connect(comp);

  const muffle = ac.createBiquadFilter();
  muffle.type = 'lowpass';
  muffle.frequency.value = 20000;
  muffle.Q.value = 0.6;
  muffle.connect(pre);

  const world = ac.createGain();
  world.connect(muffle);

  // Bus volumes (the settings sliders). One-shot strips apply their bus's
  // volume themselves; the loops and the reverb return go through a node.
  /** @type {Record<string, number>} */
  const busGain = {};
  for (const name of [...BUSES, 'body']) busGain[name] = 1;
  /** @type {Record<string, GainNode>} */
  const buses = {};
  for (const name of ['weapons', 'ambience', 'music']) {
    const g = ac.createGain();
    g.connect(UNMUFFLED_BUSES.includes(name) ? pre : world);
    buses[name] = g;
  }

  // ---- reverb: two generated impulse responses, cross-faded by cover ----
  const reverbIn = ac.createGain();
  const outdoorIn = ac.createGain();
  const indoorIn = ac.createGain();
  const reverbOut = ac.createGain();
  reverbOut.gain.value = 0.9;
  reverbOut.connect(buses.weapons); // the wet signal follows the effects volume
  indoorIn.gain.value = 0;
  if (opts.reverb !== false) {
    // Reverb is a nicety: if the platform refuses it, the dry mix still plays.
    try {
      const convOut = ac.createConvolver();
      convOut.normalize = false;
      convOut.buffer = toContextRateBuffer(ac, outdoorIr());
      const convIn = ac.createConvolver();
      convIn.normalize = false;
      convIn.buffer = toContextRateBuffer(ac, indoorIr());
      reverbIn.connect(outdoorIn).connect(convOut).connect(reverbOut);
      reverbIn.connect(indoorIn).connect(convIn).connect(reverbOut);
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('[audio] reverb unavailable:', err && err.message);
    }
  }

  // ---- one-shot strips ----
  /** Where the one-shots of a bus join the master chain (BUS_PATH). */
  const pathIn = { world, pre, direct: master };
  const PATHS = Object.keys(pathIn);

  /**
   * @typedef {Object} Voice
   * @property {boolean} active
   * @property {number} level     estimated loudness right now (stealing)
   * @property {number} gain0     level it started at
   * @property {number} prio
   * @property {number} startTime context time the source starts
   * @property {number} endTime   context time the strip is free again
   * @property {number} group     0 = none; voices of one group can be stopped together
   * @property {boolean} hrtf
   * @property {boolean} spatial  routed through the panner
   * @property {string} bus
   * @property {number} busGain   the bus volume the strip was last set to
   * @property {AudioBufferSourceNode|null} src
   * @property {AudioBufferSourceNode|null} sub  the Heavy gun feel's thump beside the shot on this strip, else null
   * @property {GainNode} vol
   * @property {BiquadFilterNode} lp
   * @property {GainNode} flat
   * @property {GainNode} pan
   * @property {PannerNode} panner
   * @property {GainNode} send
   * @property {Record<string, GainNode>} to   one gain per path (world, pre, direct)
   * @property {string} id        the sound id last started on the strip (set by the player; debug only)
   */
  /** @type {Voice[]} */
  const voices = [];
  for (let i = 0; i < ONE_SHOT_VOICES; i++) {
    const vol = ac.createGain();
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 22000;
    lp.Q.value = 0.5;
    const flat = ac.createGain();
    const pan = ac.createGain();
    pan.gain.value = 0;
    const panner = makePanner(ac, i < HRTF_VOICES);
    const send = ac.createGain();
    send.gain.value = 0;
    vol.connect(lp);
    lp.connect(flat);
    lp.connect(pan);
    pan.connect(panner);
    lp.connect(send);
    send.connect(reverbIn);
    /** @type {Record<string, GainNode>} */
    const to = {};
    for (const path of PATHS) {
      const g = ac.createGain();
      g.gain.value = path === 'world' ? 1 : 0;
      flat.connect(g);
      panner.connect(g);
      g.connect(pathIn[path]);
      to[path] = g;
    }
    voices.push({ active: false, level: 0, gain0: 0, prio: 0, startTime: 0, endTime: 0, group: 0, hrtf: i < HRTF_VOICES, spatial: false, bus: 'foley', busGain: 1, src: null, sub: null, vol, lp, flat, pan, panner, send, to, id: '' });
  }

  /** Set a parameter at `t`, dropping anything scheduled for later. */
  function setAt(param, value, t) {
    param.cancelScheduledValues(t);
    param.setValueAtTime(value, t);
  }

  // ---- loop strips (loops.js) ----
  const loopStrips = createLoops(ac, buses);
  const loops = loopStrips.loops;

  const listener = ac.listener;
  const paramListener = !!listener.positionX;
  /** Live voice sinks (createVoiceSink): disconnected with the graph. */
  const voiceSinks = new Set();
  /** Seconds the loudest voice found by refreshLevels still lasts. */
  let loudestLeft = 0;
  const L = { x: 0, y: 0, z: 0 };

  return {
    ac,
    master,
    /** The shared compressor (read only: dev tools read its `reduction`). */
    comp,
    buses,
    voices,
    loops,
    listenerPos: L,

    /** Listener pose: position, forward and up unit vectors (no allocation). */
    setListener(px, py, pz, fx, fy, fz, ux, uy, uz) {
      L.x = px;
      L.y = py;
      L.z = pz;
      if (paramListener) {
        listener.positionX.value = px;
        listener.positionY.value = py;
        listener.positionZ.value = pz;
        listener.forwardX.value = fx;
        listener.forwardY.value = fy;
        listener.forwardZ.value = fz;
        listener.upX.value = ux;
        listener.upY.value = uy;
        listener.upZ.value = uz;
      } else {
        listener.setPosition(px, py, pz);
        listener.setOrientation(fx, fy, fz, ux, uy, uz);
      }
    },

    /**
     * Set every level at once, without ramps: for an OfflineAudioContext,
     * before rendering starts.
     * @param {number} masterGain @param {Record<string, number>} busGains @param {number} indoor 0..1
     */
    prime(masterGain, busGains, indoor) {
      master.gain.value = masterGain;
      for (const name of Object.keys(busGain)) busGain[name] = busGains[name] ?? 1;
      for (const name of Object.keys(buses)) buses[name].gain.value = busGain[name];
      indoorIn.gain.value = indoor;
      outdoorIn.gain.value = 1 - indoor;
    },

    setMaster(gain, seconds = 0.05) {
      const t = ac.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setTargetAtTime(gain, t, Math.max(0.005, seconds / 3));
    },

    /** Volume of one bus: its node (loops, reverb) and every strip sounding on it. */
    setBus(name, gain) {
      if (!(name in busGain) || busGain[name] === gain) return;
      busGain[name] = gain;
      const t = ac.currentTime;
      if (buses[name]) buses[name].gain.setTargetAtTime(gain, t, 0.03);
      const path = BUS_PATH[name] || 'world';
      for (let i = 0; i < voices.length; i++) {
        const v = voices[i];
        // a strip whose sound has not started yet gets the new volume when it does (start scheduled the old one)
        if (v.bus !== name) continue;
        v.busGain = gain;
        if (v.startTime > t) setAt(v.to[path].gain, gain, v.startTime);
        else v.to[path].gain.setTargetAtTime(gain, t, 0.03);
      }
    },

    /** Master muffle cutoff, eased with time constant `tc` seconds. */
    setMuffleHz(hz, tc = 0.05) {
      muffle.frequency.setTargetAtTime(hz, ac.currentTime, Math.max(0.005, tc));
    },

    /** 0 = outdoor slap, 1 = interior room. */
    setReverbIndoor(amount, tc = 0.25) {
      const t = ac.currentTime;
      indoorIn.gain.setTargetAtTime(amount, t, tc);
      outdoorIn.gain.setTargetAtTime(1 - amount, t, tc);
    },

    /**
     * Refresh the loudness estimates the stealing rule compares.
     * @returns {number} the level of the loudest voice sounding (`loudestLeft`: the seconds it still lasts)
     */
    refreshLevels(now) {
      let loudest = 0;
      loudestLeft = 0;
      for (let i = 0; i < voices.length; i++) {
        const v = voices[i];
        if (!v.active) continue;
        if (now >= v.endTime) {
          v.active = false;
          v.group = 0;
          v.src = null;
          // A Heavy thump still running past its shot (cut below hearing) goes with it.
          stopSource(v.sub, now);
          v.sub = null;
          continue;
        }
        const span = v.endTime - v.startTime;
        const left = span > 0 ? (v.endTime - Math.max(now, v.startTime)) / span : 0;
        v.level = v.gain0 * (0.08 + 0.92 * left * left);
        if (v.level > loudest) {
          loudest = v.level;
          loudestLeft = v.endTime - now;
        }
      }
      return loudest;
    },

    /**
     * Start a one-shot. Everything about level, filtering and placement has
     * been decided by the caller (mix.js); this only finds a strip and sets it.
     * @param {AudioBuffer} buffer
     * @param {string} bus
     * @param {number} when      context time
     * @param {number} gain      final linear gain
     * @param {number} rate      playback rate
     * @param {number} lpHz      low-pass cutoff
     * @param {number} send      reverb send gain
     * @param {number} prio
     * @param {boolean} spatial  true: place at x, y, z
     * @param {number} x @param {number} y @param {number} z
     * @param {number} group     0 or a group id
     * @param {ArrayLike<number>|null} [fall]  the sound's fall table (bank.js). With it the strip is faded
     *                           and freed once the sound can no longer be heard, instead of playing out
     *                           an inaudible remainder.
     * @param {{sub: AudioBuffer, body: number}|null} [low]  the Heavy gun feel (CONTRACT 7.6): the sound goes through one
     *                           peaking biquad (`body` dB at HEAVY_BODY_HZ) and `sub` (its thump) starts with it on the strip
     * @returns {number} voice index, or -1 when the sound was dropped
     */
    start(buffer, bus, when, gain, rate, lpHz, send, prio, spatial, x, y, z, group, fall = null, low = null) {
      const now = ac.currentTime;
      const loudest = this.refreshLevels(now);
      // Spatial sounds look for an HRTF strip first; flat ones start from the
      // far end so the HRTF strips stay free for what needs them.
      let idx = -1;
      if (spatial) {
        idx = pickVoice(voices, gain, prio, 0, voices.length);
      } else {
        for (let i = voices.length - 1; i >= 0; i--) {
          if (!voices[i].active) {
            idx = i;
            break;
          }
        }
        if (idx < 0) idx = pickVoice(voices, gain, prio, 0, voices.length);
      }
      if (idx < 0) return -1;
      const v = voices[idx];
      if (!(bus in busGain)) bus = 'foley';
      let startAt = when > now ? when : now;
      // A strip is settled when nothing sounds on it and nothing is still scheduled for it:
      // only then can a setting that is already right be left alone.
      const settled = !v.active && v.startTime <= now;
      if (v.active) {
        // steal: the old sound fades on its strip, which stays exactly as it is until the fade is over
        v.vol.gain.cancelScheduledValues(now);
        v.vol.gain.setTargetAtTime(0, now, STEAL_TC);
        stopSource(v.src, now + STEAL_FADE);
        stopSource(v.sub, now + STEAL_FADE);
        v.sub = null;
        if (startAt < now + STEAL_FADE + 0.001) startAt = now + STEAL_FADE + 0.001;
      }
      if (!settled || v.spatial !== spatial) {
        setAt(v.flat.gain, spatial ? 0 : 1, startAt);
        setAt(v.pan.gain, spatial ? 1 : 0, startAt);
      }
      if (!settled || v.bus !== bus || v.busGain !== busGain[bus]) {
        const path = BUS_PATH[bus] || 'world';
        for (let k = 0; k < PATHS.length; k++) setAt(v.to[PATHS[k]].gain, PATHS[k] === path ? busGain[bus] : 0, startAt);
        v.busGain = busGain[bus];
      }
      if (spatial) {
        const p = v.panner;
        if (p.positionX) {
          setAt(p.positionX, x, startAt);
          setAt(p.positionY, y, startAt);
          setAt(p.positionZ, z, startAt);
        } else {
          p.setPosition(x, y, z);
        }
      }
      setAt(v.lp.frequency, lpHz, startAt);
      setAt(v.send.gain, send, startAt);
      if (!v.active) v.vol.gain.cancelScheduledValues(now);
      v.vol.gain.setValueAtTime(gain, startAt);
      const src = ac.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = rate;
      src.onended = onSourceEnded;
      stopSource(v.sub, startAt);
      v.sub = null;
      if (low) {
        // Made per shot and gone with it: the strip itself is never rewired.
        const eq = ac.createBiquadFilter();
        eq.type = 'peaking';
        eq.frequency.value = HEAVY_BODY_HZ;
        eq.Q.value = HEAVY_BODY_Q;
        eq.gain.value = low.body;
        eq.connect(v.vol);
        src.connect(eq);
        src.onended = () => {
          src.disconnect();
          eq.disconnect();
        };
        const sub = ac.createBufferSource();
        sub.buffer = low.sub;
        sub.playbackRate.value = rate;
        sub.onended = onSourceEnded;
        sub.connect(v.vol);
        sub.start(startAt);
        v.sub = sub;
      } else {
        src.connect(v.vol);
      }
      src.start(startAt);
      v.src = src;
      v.active = true;
      v.spatial = spatial;
      v.bus = bus;
      v.gain0 = gain;
      v.level = gain;
      v.prio = prio;
      v.group = group;
      v.startTime = startAt;
      const whole = buffer.duration / rate;
      const heard = heardSeconds(fall, gain, loudest, loudestLeft - (startAt - now));
      const life = heard > 0 ? heard / rate : whole;
      if (life < whole - CUT_FADE) {
        // below hearing from here on: 30 ms of fade, and the strip is free
        v.vol.gain.setTargetAtTime(0, startAt + life, CUT_FADE / 4);
        stopSource(src, startAt + life + CUT_FADE);
        stopSource(v.sub, startAt + life + CUT_FADE);
        v.endTime = startAt + life + CUT_FADE + 0.002;
      } else {
        v.endTime = startAt + whole + 0.005;
      }
      return idx;
    },

    /** Fade one voice out from `at` over `fade` seconds. */
    release(idx, at, fade) {
      const v = voices[idx];
      if (!v || !v.active) return;
      const t = Math.max(at, ac.currentTime);
      if (t + fade >= v.endTime) return;
      v.vol.gain.cancelScheduledValues(t);
      v.vol.gain.setTargetAtTime(0, t, fade / 4);
      stopSource(v.src, t + fade + 0.01);
      stopSource(v.sub, t + fade + 0.01);
      v.endTime = t + fade + 0.02;
    },

    /** Fade out every voice of a group (a cancelled reload, a slide that ended). */
    releaseGroup(group, at, fade, exceptIdx = -1) {
      if (!group) return;
      for (let i = 0; i < voices.length; i++) {
        if (i !== exceptIdx && voices[i].active && voices[i].group === group) this.release(i, at, fade);
      }
    },

    /**
     * Stop every voice of a group that has not started by `at`: it is never heard. What already
     * sounds plays on (a reload cut by the trigger: the seat rings out, the rest never comes).
     */
    dropPending(group, at) {
      if (!group) return;
      for (let i = 0; i < voices.length; i++) {
        const v = voices[i];
        if (!v.active || v.group !== group || v.startTime <= at) continue;
        // Its level was set for its start: take that back, and stop the source before it plays.
        v.vol.gain.cancelScheduledValues(at);
        stopSource(v.src, at);
        stopSource(v.sub, at);
        v.active = false;
        v.group = 0;
        v.src = null;
        v.sub = null;
        v.endTime = at;
      }
    },

    /**
     * A live peer voice stream into the master chain (team voice, CRITIQUE 14.15): the source taps
     * an analyser for speaking detection and plays through an equal-power panner into `pre`, so the
     * master volume, mute and suspend govern it like every other sound — no second audible context.
     * Distance is the panner's inverse model (the one-shot strips leave distance to the mix table).
     * @param {MediaStream} stream @returns {{analyser:any, setPosition:(x:number,y:number,z:number)=>void, disconnect:()=>void}|null}
     */
    createVoiceSink(stream) {
      if (!stream || typeof ac.createMediaStreamSource !== 'function') return null;
      const nodes = [];
      let source = null;
      let analyser = null;
      let panner = null;
      let gain = null;
      try {
        source = ac.createMediaStreamSource(stream);
        nodes.push(source);
        if (typeof ac.createAnalyser === 'function') {
          analyser = ac.createAnalyser();
          analyser.fftSize = 2048;
          source.connect(analyser);
          nodes.push(analyser);
        }
        panner = makePanner(ac, false);
        panner.distanceModel = 'inverse';
        panner.rolloffFactor = 1;
        panner.refDistance = 2;
        if ('maxDistance' in panner) panner.maxDistance = 80;
        gain = ac.createGain();
        gain.gain.value = 1;
        source.connect(panner);
        panner.connect(gain);
        gain.connect(pre);
        nodes.push(panner, gain);
      } catch {
        for (const n of nodes) { try { n.disconnect(); } catch { /* gone */ } }
        return null;
      }
      const sink = {
        analyser,
        setPosition(x, y, z) {
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
          const t = ac.currentTime;
          if (panner.positionX && typeof panner.positionX.setTargetAtTime === 'function') {
            panner.positionX.setTargetAtTime(x, t, 0.05);
            panner.positionY.setTargetAtTime(y, t, 0.05);
            panner.positionZ.setTargetAtTime(z, t, 0.05);
          } else if (typeof panner.setPosition === 'function') {
            panner.setPosition(x, y, z);
          }
        },
        disconnect() {
          if (!voiceSinks.delete(sink)) return;
          for (const n of nodes) { try { n.disconnect(); } catch { /* gone */ } }
        },
      };
      voiceSinks.add(sink);
      sink.setPosition(L.x, L.y, L.z);
      return sink;
    },

    /** Fade out every one-shot (muting: nothing may be left to finish when sound comes back). */
    releaseAll(fade = 0.05) {
      const t = ac.currentTime;
      for (let i = 0; i < voices.length; i++) if (voices[i].active) this.release(i, t, fade);
    },

    setLoop: loopStrips.setLoop,
    setLoopGain: loopStrips.setLoopGain,
    setLoopFilter: loopStrips.setLoopFilter,
    setLoopRate: loopStrips.setLoopRate,
    setWorldRate: loopStrips.setAllRates,
    setLoopPos: loopStrips.setLoopPos,

    /** Active one-shot voices right now. */
    activeCount() {
      let n = 0;
      const now = ac.currentTime;
      for (const v of voices) if (v.active && now < v.endTime) n++;
      return n;
    },

    dispose() {
      for (const sink of [...voiceSinks]) sink.disconnect();
      for (const v of voices) {
        stopSource(v.src, 0);
        stopSource(v.sub, 0);
      }
      loopStrips.stopAll();
      try {
        master.disconnect();
      } catch {
        // context already closed
      }
    },
  };
}
