// Renders sounds through the REAL engine (player, cue queue, voice
// allocation, buses, panners, distance filter, reverb, compressor, limiter)
// in an OfflineAudioContext, so the viewer preview and the dev harness show
// and export what a player hears, not just the raw recipe output.
//
// The offline context is stepped like the game: it is suspended sixty times
// a second, events that fall due are handed to the player at that moment
// (with the same sub-frame delay a ShotEvent carries) and the cue queue is
// pumped. Voices are therefore taken when a sound is needed, never all at
// time zero, and a scene of two hundred sounds meets the same 24 strips and
// the same stealing rule as a firefight in the game.

import { DT } from '../../../shared/constants.js';
import { WEAPONS } from '../../../shared/weapons.js';
import { BUSES, busVolume, masterVolume, reloadTimeline } from './mix.js';
import { createGraph } from './graph.js';
import { createPlayer } from './player.js';
import { makeRng } from './synth/dsp.js';

/** Silence rendered (and cut off) before the script starts: a DynamicsCompressorNode fades in over its first 200 ms. */
const PRE_ROLL = 0.3;
const STEP = 1 / 60;
/** A stolen voice estimated above this linear level was still plainly audible. */
const LOUD = 0.03;

/** The volume settings a fresh install has (CONTRACT section 3, Settings). */
export const DEFAULT_VOLUMES = Object.freeze({ volMaster: 0.8, volEffects: 1, volAmbience: 0.7, volUi: 0.8, muted: false });

/**
 * @typedef {(delay: number) => void} TimedEvent  called when its time comes; `delay` = seconds left until the exact instant
 * @typedef {{requested: number, started: number, dropped: number, queued: number, stolen: number, stolenLoud: number,
 *   stolenByPrio: Record<number, number>, droppedByPrio: Record<number, number>, peakVoices: number}} VoiceStats
 *   `stolenLoud`: steals of a voice still estimated above -30 dBFS; `queued`: the most cues waiting at once
 */

/**
 * @param {{
 *   bank: ReturnType<typeof import('./bank.js').createBank>,
 *   seconds: number,
 *   script: (api: {player: ReturnType<typeof createPlayer>, graph: ReturnType<typeof createGraph>, bank: any, at: (seconds: number, fn: TimedEvent) => void}) => void,
 *   indoor?: number,
 *   volumes?: Record<string, any>,
 *   listener?: {x: number, y: number, z: number},
 *   seed?: number,
 *   world?: any,
 *   bed?: string,
 *   beds?: Array<[string, string, number]>,
 * }} o  `script` registers every event with `at(seconds, fn)`; nothing is played outside one.
 *   `bed`: an ambience bed id that plays under the scene at its level in a match (a match is never silent);
 *   `beds`: [loop slot, id, gain] of several (a place's bed and its wind)
 * @returns {Promise<{sampleRate: number, channels: Float32Array[], voices: VoiceStats}>}
 */
export async function renderOffline(o) {
  const OAC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!OAC) throw new Error('OfflineAudioContext is not available');
  const sampleRate = 48000;
  // a bed needs a second to fade in before the scene starts
  const preRoll = o.bed || o.beds ? 1 : PRE_ROLL;
  const lead = Math.round(preRoll * sampleRate);
  const oac = new OAC(2, lead + Math.ceil(o.seconds * sampleRate), sampleRate);
  const graph = createGraph(oac);
  const vol = o.volumes || DEFAULT_VOLUMES;
  const busGains = { body: busVolume('weapons', vol) };
  for (const b of BUSES) busGains[b] = busVolume(b, vol);
  graph.prime(masterVolume(vol), busGains, o.indoor || 0);
  const l = o.listener || { x: 0, y: 1.62, z: 0 };
  graph.setListener(l.x, l.y, l.z, 0, 0, -1, 0, 1, 0); // facing north (-Z)
  const bedRec = o.bed ? o.bank.get(o.bed) : null;
  if (bedRec) graph.setLoop('bed', bedRec, o.bank.buffer(bedRec, 0, oac, true), bedRec.cat.gain, 0.3);
  for (const [slot, id, gain] of o.beds || []) {
    const r = o.bank.get(id);
    if (r) graph.setLoop(slot, r, o.bank.buffer(r, 0, oac, true), r.cat.gain * gain, 0.3);
  }

  // count what the voice allocator does with the scene
  /** @type {VoiceStats} */
  const voices = { requested: 0, started: 0, dropped: 0, queued: 0, stolen: 0, stolenLoud: 0, stolenByPrio: {}, droppedByPrio: {}, peakVoices: 0 };
  const realStart = graph.start;
  graph.start = function start(...args) {
    graph.refreshLevels(oac.currentTime);
    const before = graph.voices.map((v) => (v.active ? v.level : -1));
    const prios = graph.voices.map((v) => v.prio);
    const idx = realStart.apply(graph, args);
    voices.requested++;
    if (idx < 0) {
      voices.dropped++;
      voices.droppedByPrio[args[7]] = (voices.droppedByPrio[args[7]] || 0) + 1;
    } else {
      voices.started++;
      if (before[idx] >= 0) {
        voices.stolen++;
        voices.stolenByPrio[prios[idx]] = (voices.stolenByPrio[prios[idx]] || 0) + 1;
        if (before[idx] > LOUD) voices.stolenLoud++;
      }
    }
    voices.peakVoices = Math.max(voices.peakVoices, graph.voices.reduce((n, v) => n + (v.active ? 1 : 0), 0));
    return idx;
  };

  const player = createPlayer({
    graph, bank: o.bank, isRunning: () => true, getWorld: () => o.world || null, force: true, random: makeRng(o.seed || 12345), wallClock: () => oac.currentTime,
  });
  /** @type {Array<{t: number, fn: TimedEvent}>} */
  const events = [];
  const at = (seconds, fn) => events.push({ t: Math.max(0, seconds), fn });
  let next = 0;
  /** Hand over every event due before the next step, and pump the cue queue. */
  const step = () => {
    const now = oac.currentTime - preRoll;
    while (next < events.length && events[next].t < now + STEP) {
      const e = events[next++];
      e.fn(Math.max(0, e.t - now));
    }
    player.update();
    voices.queued = Math.max(voices.queued, player.queued());
  };

  if (typeof oac.suspend !== 'function') throw new Error('OfflineAudioContext.suspend is not available');
  o.script({ player, graph, bank: o.bank, at });
  events.sort((a, b) => a.t - b.t);
  const steps = Math.floor((preRoll + o.seconds) / STEP);
  for (let k = Math.round(preRoll / STEP); k < steps; k++) {
    oac.suspend(k * STEP).then(() => {
      step();
      oac.resume();
    });
  }
  const buf = await oac.startRendering();
  return { sampleRate, channels: [buf.getChannelData(0).slice(lead), buf.getChannelData(1).slice(lead)], voices };
}

/**
 * A presentation of one sound id as the game would play it: `shot:<weapon>`
 * is the shooter's own shot with the tail the place gives it (or, with
 * `distance`, another player's shot that far away, straight ahead);
 * everything else plays once.
 * @param {ReturnType<typeof import('./bank.js').createBank>} bank
 * @param {string} id
 * @param {{distance?: number, indoor?: boolean, variantSeed?: number, volumes?: Record<string, any>}} [o]
 */
export function renderSound(bank, id, o = {}) {
  const rec = bank.get(id);
  if (!rec) return Promise.reject(new Error(`unknown sound id "${id}"`));
  const d = o.distance || 0;
  const weaponId = id.startsWith('shot:') ? id.slice(5) : null;
  const data = bank.renderData(id, 0);
  let seconds = data.channels[0].length / data.sampleRate + 0.35;
  // a shot is heard until the place has finished answering
  if (weaponId) seconds += (o.indoor ? 1 : 2.2) + (d > 60 ? d / 343 + 1.2 : 0);
  else if (rec.catName === 'distant') seconds += 1.6;
  if (rec.catName === 'explosion') seconds += d / 343;
  seconds = Math.min(seconds, 20);
  return renderOffline({
    bank,
    seconds,
    indoor: o.indoor ? 1 : 0,
    seed: o.variantSeed,
    volumes: o.volumes,
    script({ player, at }) {
      at(0, (delay) => {
        if (weaponId && d > 0) player.shotRemote(weaponId, 2, 0, 1.62, -d, delay);
        else if (weaponId) player.shotLocal(weaponId, delay);
        else if (d > 0) player.at(rec, 0, 1.2, -d, 1, 1, delay + (rec.catName === 'explosion' ? d / 343 : 0));
        else player.flat(rec, 1, 1, delay);
      });
    },
  });
}

/**
 * Named multi-sound scenes for the dev harness.
 * `burst:<weapon>` a one-second burst by the listener, the shots alone;
 * `fire:<weapon>` the same held trigger as the game plays it on the range
 * (every round's impact on the backstop, casings on the concrete, the range's
 * ambience bed under it); `remote:<weapon>:<m>` a second of fire from that
 * distance; `steps:<class>` six footsteps walking past;
 * `reload:<weapon>[:empty]` the reload foley; `firefight` six seconds
 * of four guns, a frag, impacts, casings, footsteps and hit markers, with the
 * fan-out per event the game has (voice allocation and limiter check).
 * @param {ReturnType<typeof import('./bank.js').createBank>} bank
 * @param {string} name
 * @param {{indoor?: boolean, volumes?: Record<string, any>}} [o]
 */
export function renderScene(bank, name, o = {}) {
  const [kind, a, b] = name.split(':');
  const indoor = o.indoor ? 1 : 0;
  const volumes = o.volumes;
  const rec = (id) => bank.get(id);
  if (kind === 'burst') {
    const def = WEAPONS[a] || WEAPONS.kr7;
    const shots = def.fireMode === 'auto' ? Math.max(3, Math.round(1 / def.fireInterval)) : 3;
    const gap = def.fireMode === 'auto' ? def.fireInterval : Math.max(def.fireInterval, 0.28) + def.cycleDelay + def.cycleTime;
    return renderOffline({ bank, volumes, indoor, seconds: shots * gap + 2.6, script: ({ player, at }) => {
      for (let i = 0; i < shots; i++) at(0.02 + i * gap, (delay) => player.shotLocal(def.id, delay));
    } });
  }
  if (kind === 'fire') {
    const def = WEAPONS[a] || WEAPONS.kr7;
    const auto = def.fireMode === 'auto';
    const shots = auto ? Math.max(3, Math.round(1 / def.fireInterval)) : 3;
    const gap = auto ? def.fireInterval : Math.max(def.fireInterval, 0.28) + def.cycleDelay + def.cycleTime;
    const shell = def.shell !== 'none' ? rec(`shell:${def.shell}:hard`) : null;
    return renderOffline({ bank, volumes, indoor, bed: 'amb:range', seconds: shots * gap + 2.8, script: ({ player, at }) => {
      const rnd = makeRng(31);
      let lastShell = -1;
      for (let i = 0; i < shots; i++) {
        const t = 0.1 + i * gap;
        at(t, (delay) => {
          player.shotLocal(def.id, delay);
          // the backstop is 30 m out: earth, with the odd stone in it; the round takes 50 ms to get there
          const x = (rnd() - 0.5) * 3;
          const y = 0.4 + rnd() * 1.4;
          player.emit(rec(rnd() < 0.75 ? 'impact:dirt' : 'impact:stone'), true, x, y, -30, 1, 1, delay + 0.05, 0, 1, 0, null);
          if (shell && t - lastShell >= 0.25) {
            lastShell = t;
            player.emit(shell, true, 0.5 + (rnd() - 0.5) * 0.6, 0.07, 0.3 + (rnd() - 0.5) * 0.6, 0.8, 1, delay + 0.45 + 0.25 * rnd(), 0, 1, 0, null);
          }
        });
      }
    } });
  }
  if (kind === 'remote') {
    const def = WEAPONS[a] || WEAPONS.kr7;
    const d = Number(b) || 30;
    const shots = def.fireMode === 'auto' ? Math.max(3, Math.round(1 / def.fireInterval)) : 3;
    const gap = def.fireMode === 'auto' ? def.fireInterval : 0.5;
    return renderOffline({ bank, volumes, indoor, seconds: shots * gap + 3 + d / 343, script: ({ player, at }) => {
      for (let i = 0; i < shots; i++) at(0.02 + i * gap, (delay) => player.shotRemote(def.id, 2, d * 0.5, 1.62, -d * 0.866, delay));
    } });
  }
  if (kind === 'steps') {
    return renderOffline({ bank, volumes, indoor, seconds: 3.4, script: ({ player, at }) => {
      for (let i = 0; i < 6; i++) at(0.1 + i * 0.5, (delay) => player.at(rec(`step:${a}`), -4 + i * 1.6, 0.1, -2.5, 0.8, 1, delay));
    } });
  }
  if (kind === 'reload') {
    const def = WEAPONS[a] || WEAPONS.kr7;
    const cues = reloadTimeline(def, b === 'empty');
    const last = cues.reduce((m, c) => Math.max(m, c.t), 0);
    return renderOffline({ bank, volumes, indoor, seconds: last + 1.4, script: ({ player, at }) => {
      // the whole timeline is handed over at once, as REMOTE_RELOAD does: it waits in the cue queue
      at(0, () => {
        for (const c of cues) player.flat(rec(c.id), c.gain, 1, c.t);
      });
    } });
  }
  if (kind === 'firefight') {
    return renderOffline({ bank, volumes, indoor, seconds: 6, script: ({ player, at }) => {
      const rnd = makeRng(77);
      const impactIds = ['impact:stone', 'impact:metal', 'impact:wood', 'impact:dirt'];
      /** One round and what the wiring adds to it: a world impact after the bullet's flight, now and then a ricochet. */
      const round = (t, weapon, pid, x, z) => at(t, (delay) => {
        if (pid === 1) player.shotLocal(weapon, delay);
        else player.shotRemote(weapon, pid, x, 1.6, z, delay);
        player.emit(rec(impactIds[(pid + Math.floor(rnd() * 4)) % 4]), true, (rnd() - 0.5) * 30, 1, -5 - rnd() * 25, 1, 1, delay + 0.02 + rnd() * 0.04, 0, 1, 0, null);
        if (rnd() < 0.14) player.emit(rec('ricochet'), true, (rnd() - 0.5) * 20, 1, -8 - rnd() * 10, 1, 1, delay + 0.05, 0, 1, 0, null);
      });
      for (let t = 0.5; t < 3.5; t += WEAPONS.kr7.fireInterval) round(t, 'kr7', 1, 0, 0); // the player holds the trigger for three seconds
      for (let t = 0.8; t < 2.6; t += WEAPONS.kr7.fireInterval) round(t + DT * 0.4, 'kr7', 2, 9, -14); // a rifle 17 m away
      for (let t = 1.2; t < 3.0; t += WEAPONS.vesper.fireInterval) round(t, 'vesper', 3, -7, -6); // a sub-machine gun 9 m away
      for (let t = 2.0; t < 4.5; t += WEAPONS.bulwark.fireInterval) round(t, 'bulwark', 4, 20, -30); // a machine gun 36 m away
      at(1.1, (delay) => player.shotRemote('longbow', 5, -40, 6, -50, delay));
      at(4.7, (delay) => player.shotRemote('hammer', 6, 5, 1.6, 8, delay));
      at(2.2, (delay) => player.emit(rec('explosion:frag'), true, 6, 0.5, -9, 1, 1, delay + 0.03, 0, 1, 0, null));
      for (let t = 0.3; t < 5.5; t += 0.31) at(t, (delay) => player.emit(rec('step:concrete'), true, 4, 0.1, -1, 1.15, 1.06, delay, 0, 1, 0, null)); // somebody sprinting close by
      for (let t = 0.6; t < 3.6; t += 0.25) at(t, (delay) => player.emit(rec('shell:rifle:hard'), true, 0.5, 0.07, 0.3, 0.8, 1, delay + 0.5, 0, 1, 0, null));
      for (let t = 1.0; t < 3.4; t += 0.4) at(t, (delay) => player.flat(rec('hit:marker'), 1, 1, delay));
      at(3.45, (delay) => player.flat(rec('hit:kill'), 1, 1, delay));
      for (let i = 0; i < 4; i++) at(2.9 + i * 0.09, (delay) => player.at(rec('crack'), 0.8, 1.7, -0.5, 1, 1, delay));
    } });
  }
  return Promise.reject(new Error(`unknown scene "${name}"`));
}
