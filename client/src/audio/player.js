// Turns "play this sound here" into a voice: picks a variant, applies the mix
// table (level, distance, air absorption, occlusion, jitter), and hands the
// result to the graph. Also owns the small cue queue for sounds that are due
// later (reload timelines, casings, distant reports), so a strip is only
// taken shortly before a sound is actually heard, and the per-shooter memory
// that keeps the reverb tail of sustained fire where a single shot's sits.

import { WEAPON_LIST } from '../../../shared/weapons.js';
import {
  BUSES, CATEGORY, OCCLUSION_TIERS, occlusionTier, TAIL_MEMORY, airAbsorptionHz, distanceGain, gunfireLayers, tailFeed, thumpSamples, weaponMix,
} from './mix.js';

/** Voice groups (0 = none). A group can be faded or cancelled as one. */
export const GROUP = Object.freeze({ RELOAD_LOCAL: 2000, RELOAD_REMOTE: 2100, SLIDE: 2400, TINNITUS: 2700, MELEE_LOCAL: 2800 });

const QUEUE = 96;
/** Cues due later than this go through the queue instead of holding a strip. */
const DIRECT_MAX = 0.1;
const LOOKAHEAD = 0.06;
/** A queued cue that is this late (the tab slept, the context stood still) is dropped, not replayed. */
const STALE = 0.25;
/** Tail memory slots: one per remote player id (low byte) and one for the local player. */
const LOCAL_SLOT = 256;
const BUS_INDEX = Object.freeze(['', ...BUSES]);

/**
 * The records each weapon plays, resolved once. The Hydra launcher (Graveyard special) has
 * no recording of its own yet: in the game its bank record exists but stays silent (the bank
 * holds no recipes and no files ever install for it), so the Cinder's blast carries it,
 * deepened by its voice — a silent special record must not shadow that fallback merely by
 * existing. A normal weapon keeps its own record even while silent at capture (its files
 * flip it audible on install, into the same object).
 * @param {{get: (id: string) => any}} bank
 * @returns {Record<string, {shot: any, distant: any, mix: any, low: null}>}
 */
export function resolveWeaponRecords(bank) {
  const weapons = {};
  for (const w of WEAPON_LIST) {
    const special = w.slotType === 'special';
    const own = (kind) => {
      const rec = bank.get(`${kind}:${w.id}`);
      return !rec || rec.silent ? (special ? bank.get(`${kind}:cinder`) : rec) : rec;
    };
    weapons[w.id] = { shot: own('shot'), distant: own('distant'), mix: weaponMix(w.id), low: null };
  }
  return weapons;
}

/**
 * @param {{
 *   graph: ReturnType<typeof import('./graph.js').createGraph>,
 *   bank: ReturnType<typeof import('./bank.js').createBank>,
 *   isRunning: () => boolean,
 *   getWorld: () => any,
 *   random?: () => number,
 *   wallClock?: () => number,
 *   force?: boolean,
 * }} deps  `wallClock`: real seconds (default performance.now); `force`: render even heavy sounds on demand (offline renders)
 */
export function createPlayer(deps) {
  const { graph, bank } = deps;
  const ac = graph.ac;
  const rnd = deps.random || Math.random;
  const wall = deps.wallClock || (() => (typeof performance !== 'undefined' ? performance.now() / 1000 : 0));
  const L = graph.listenerPos;
  const layers = { near: 1, far: 0, delay: 0 };

  // ---- cue queue (struct of arrays, no allocation per cue) ----
  const qRec = new Array(QUEUE).fill(null);
  const qTime = new Float64Array(QUEUE); // context time the cue is due
  const qWall = new Float64Array(QUEUE); // the same instant on the wall clock
  const qX = new Float32Array(QUEUE);
  const qY = new Float32Array(QUEUE);
  const qZ = new Float32Array(QUEUE);
  const qGain = new Float32Array(QUEUE);
  const qRate = new Float32Array(QUEUE);
  const qReach = new Float32Array(QUEUE);
  const qSend = new Float32Array(QUEUE);
  const qLp = new Float32Array(QUEUE); // per-voice low-pass cap in Hz (a gun's signature); 0 = none
  const qGroup = new Int32Array(QUEUE);
  const qBus = new Uint8Array(QUEUE); // index into BUS_INDEX (0: the category's own bus)
  const qFlags = new Uint8Array(QUEUE); // bit 0: spatial; bits 1-2: occlusion tier known (tier + 1), 0 = test when due
  let qCount = 0;

  // ---- how much each shooter has fed the tail lately ----
  const heat = new Float32Array(LOCAL_SLOT + 1);
  const heatAt = new Float64Array(LOCAL_SLOT + 1);

  /** Register one round fired at `when`; returns the factor on its reverb send. */
  function feedTail(slot, when) {
    const dt = when - heatAt[slot];
    const h = dt > 0 ? heat[slot] * Math.exp(-dt / TAIL_MEMORY) : heat[slot];
    heat[slot] = h + 1;
    heatAt[slot] = when > heatAt[slot] ? when : heatAt[slot];
    return tailFeed(h);
  }

  /** Weapon sound records resolved once. `low`: the Heavy gun feel's thump and body boost, built at its first use. */
  const weapons = resolveWeaponRecords(bank);

  /**
   * The Heavy low end of a weapon (CONTRACT 7.6 Gun feel), or null: for graph.start its thump buffer and
   * body boost, and `gain`, its trim (linear) on the shot's level.
   */
  function lowOf(w) {
    const p = w.mix.low;
    if (!p) return null;
    if (!w.low) {
      const x = thumpSamples(ac.sampleRate, p.hz, p.amp);
      const sub = ac.createBuffer(1, x.length, ac.sampleRate);
      sub.copyToChannel(x, 0);
      w.low = { sub, body: p.body, gain: 10 ** (p.trim / 20) };
    }
    return w.low;
  }

  /** Scratch for firstSolid: one per player, never allocated per cue. */
  const solidHit = { solid: 0, surface: 0, t: 0, x: 0, y: 0, z: 0, thickness: 0 };

  /**
   * Occlusion tier of the straight line from the listener to the point (CONTRACT 9.11): 0 = clear,
   * 1 = a thin or light solid, 2 = a wall. Nothing is tested inside 3 m.
   */
  function occluded(x, y, z) {
    const world = deps.getWorld();
    if (!world) return 0;
    const dx = x - L.x;
    const dy = y - L.y;
    const dz = z - L.z;
    if (dx * dx + dy * dy + dz * dz < 9) return 0;
    try {
      if (typeof world.firstSolid === 'function') {
        if (!world.firstSolid(L.x, L.y, L.z, x, y, z, solidHit)) return 0;
        return occlusionTier(solidHit.surface, solidHit.thickness);
      }
      if (typeof world.lineOfSight !== 'function') return 0;
      return world.lineOfSight(L.x, L.y, L.z, x, y, z) ? 0 : 2;
    } catch {
      return 0;
    }
  }

  /**
   * The one place a voice is started.
   * @param {import('./bank.js').SoundRecord} rec
   * @param {boolean} spatial
   * @param {number} gain   multiplier on the category level
   * @param {number} rate   multiplier on the playback rate
   * @param {number} delay  seconds from now
   * @param {number} group
   * @param {number} reach  scales the category's reference / maximum distance
   * @param {number} occ    -1: test occlusion when it sounds, 0: known clear, 1: known thin, 2: known heavy
   * @param {string|null} bus bus override
   * @param {number} [send] multiplier on the category's reverb send
   * @param {{sub: AudioBuffer, body: number}|null} [low] the Heavy gun feel's low end (a local shot, never queued)
   * @param {number} [lpCap] ceiling on the strip's low-pass cutoff in Hz (a gun's signature voice, GUN_VOICE in mix.js); 0 = none. Rides the cue queue like the send.
   * @returns {number} voice index, -2 when queued, -1 when dropped
   */
  function emit(rec, spatial, x, y, z, gain, rate, delay, group, reach, occ, bus, send = 1, low = null, lpCap = 0) {
    if (!rec || !deps.isRunning()) return -1;
    const known = occ < 0 ? -1 : occ > 2 ? 2 : occ;
    if (delay > DIRECT_MAX) {
      if (qCount >= QUEUE) return -1;
      const i = qCount++;
      qRec[i] = rec;
      qTime[i] = ac.currentTime + delay;
      qWall[i] = wall() + delay;
      qX[i] = x;
      qY[i] = y;
      qZ[i] = z;
      qGain[i] = gain;
      qRate[i] = rate;
      qReach[i] = reach;
      qSend[i] = send;
      qLp[i] = lpCap;
      qGroup[i] = group;
      const b = bus ? BUS_INDEX.indexOf(bus) : 0;
      qBus[i] = b > 0 ? b : 0;
      qFlags[i] = (spatial ? 1 : 0) | (known >= 0 ? (known + 1) << 1 : 0);
      return -2;
    }
    const cat = rec.cat;
    let g = gain * cat.gain * (1 + (rnd() * 2 - 1) * cat.gainVar);
    const r = rate * (1 + (rnd() * 2 - 1) * cat.pitchVar);
    let lpHz = 22000;
    if (spatial) {
      const dx = x - L.x;
      const dy = y - L.y;
      const dz = z - L.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      g *= distanceGain(d, cat.ref * reach, cat.max * reach, cat.rolloff);
      if (g < 0.004) return -1;
      lpHz = airAbsorptionHz(d, cat.air);
      const tier = known >= 0 ? known : occluded(x, y, z);
      if (tier > 0) {
        const t = OCCLUSION_TIERS[tier];
        g *= t.gain;
        if (lpHz > t.hz) lpHz = t.hz;
      }
    }
    if (lpCap > 0 && lpCap < lpHz) lpHz = lpCap;
    if (g < 0.004) return -1;
    const variant = bank.pickVariant(rec, rnd());
    const buffer = bank.buffer(rec, variant, ac, !!deps.force);
    if (!buffer) return -1;
    const idx = graph.start(buffer, bus || cat.bus, ac.currentTime + (delay > 0 ? delay : 0), g, r, lpHz, cat.send * send, cat.prio, spatial, x, y, z, group, rec.fall[variant], low);
    const v = idx >= 0 && graph.voices ? graph.voices[idx] : null;
    if (v) v.id = rec.id; // for the debug command audio.voices (a reference: nothing allocated)
    // The debug command audio.trace (a preview's sound track): what started, with what it sounds like.
    if (idx >= 0 && deps.onVoice) deps.onVoice(rec.id, buffer, delay > 0 ? delay : 0, g, r, bus || cat.bus);
    return idx;
  }

  const api = {
    weapons,
    emit,
    occluded,

    /** Non-positional. */
    flat(rec, gain = 1, rate = 1, delay = 0, group = 0, bus = null) {
      return emit(rec, false, 0, 0, 0, gain, rate, delay, group, 1, 0, bus);
    },
    /** Positional at x, y, z. */
    at(rec, x, y, z, gain = 1, rate = 1, delay = 0, group = 0, reach = 1, occ = -1) {
      return emit(rec, true, x, y, z, gain, rate, delay, group, reach, occ, null);
    },
    flatId(id, gain = 1, rate = 1, delay = 0, group = 0) {
      return emit(bank.get(id), false, 0, 0, 0, gain, rate, delay, group, 1, 0, null);
    },
    atId(id, x, y, z, gain = 1, rate = 1, delay = 0, group = 0) {
      return emit(bank.get(id), true, x, y, z, gain, rate, delay, group, 1, -1, null);
    },

    /**
     * The local player's own shot: full level, not positional. Its tail is
     * the reverb every round feeds (open ground or room, by where the
     * listener stands): one voice per round, one sustained tail per burst. `heavy`: the Heavy gun feel
     * (CONTRACT 7.6), the weapon's low end with it (HEAVY_LOW: five guns; the same draws of the random source).
     * @param {string} weaponId @param {number} delay @param {boolean} [heavy]
     */
    shotLocal(weaponId, delay, heavy = false) {
      const w = weapons[weaponId];
      if (!w || !deps.isRunning()) return;
      const feed = w.mix.tail * feedTail(LOCAL_SLOT, ac.currentTime + delay);
      const low = heavy ? lowOf(w) : null;
      emit(w.shot, false, 0, 0, 0, low ? w.mix.level * low.gain : w.mix.level, w.mix.rate, delay, 0, 1, 0, null, feed, low, w.mix.lp);
    },

    /**
     * Another player's shot at its origin. Up to DISTANT_REPORT_M it is the
     * shot itself, filtered by distance; beyond, the late, dull report.
     * @param {string} weaponId @param {number} playerId
     * @param {number} x @param {number} y @param {number} z
     * @param {number} delay
     */
    shotRemote(weaponId, playerId, x, y, z, delay) {
      const w = weapons[weaponId];
      if (!w || !deps.isRunning()) return;
      const dx = x - L.x;
      const dy = y - L.y;
      const dz = z - L.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      gunfireLayers(d, layers);
      const occ = occluded(x, y, z);
      const feed = w.mix.tail * feedTail(playerId & 255, ac.currentTime + delay);
      if (layers.near > 0.01) emit(w.shot, true, x, y, z, w.mix.level * layers.near, w.mix.rate, delay, 0, w.mix.reach, occ, null, feed, null, w.mix.lp);
      if (layers.far > 0.01) emit(w.distant, true, x, y, z, w.mix.level * layers.far, w.mix.rate, delay + layers.delay, 0, w.mix.reach, occ, null, feed, null, w.mix.lp);
    },

    /** Drop queued cues of a group and fade its sounding voices. */
    cancelGroup(group, fade = 0.06, queuedOnly = false) {
      for (let i = qCount - 1; i >= 0; i--) {
        if (qGroup[i] === group) this.dropQueued(i);
      }
      if (!queuedOnly) graph.releaseGroup(group, ac.currentTime, fade);
    },

    /**
     * Cut a group short: its queued cues are dropped, and so are the ones already handed to the
     * graph (up to the look-ahead early) that have not started; what already sounds plays on.
     */
    cutGroup(group) {
      for (let i = qCount - 1; i >= 0; i--) {
        if (qGroup[i] === group) this.dropQueued(i);
      }
      graph.dropPending(group, ac.currentTime);
    },

    dropQueued(i) {
      const last = --qCount;
      if (i !== last) {
        qRec[i] = qRec[last];
        qTime[i] = qTime[last];
        qWall[i] = qWall[last];
        qX[i] = qX[last];
        qY[i] = qY[last];
        qZ[i] = qZ[last];
        qGain[i] = qGain[last];
        qRate[i] = qRate[last];
        qReach[i] = qReach[last];
        qSend[i] = qSend[last];
        qLp[i] = qLp[last];
        qGroup[i] = qGroup[last];
        qBus[i] = qBus[last];
        qFlags[i] = qFlags[last];
      }
      qRec[last] = null;
    },

    /** Start every queued cue that is due within the look-ahead. Call once per frame. */
    update() {
      if (qCount === 0) return;
      const now = ac.currentTime;
      const real = wall();
      for (let i = qCount - 1; i >= 0; i--) {
        const dt = qTime[i] - now;
        // Late on either clock means nobody was listening when it was due (the tab slept, the
        // context was suspended and its clock stood still): the moment has passed.
        const stale = dt < -STALE || real - qWall[i] > STALE;
        if (dt > LOOKAHEAD && !stale) continue;
        const rec = qRec[i];
        const f = qFlags[i];
        const x = qX[i];
        const y = qY[i];
        const z = qZ[i];
        const gain = qGain[i];
        const rate = qRate[i];
        const group = qGroup[i];
        const reach = qReach[i];
        const send = qSend[i];
        const lpCap = qLp[i];
        const bus = qBus[i] ? BUS_INDEX[qBus[i]] : null;
        this.dropQueued(i);
        const t = (f & 6) >> 1;
        if (!stale) emit(rec, (f & 1) !== 0, x, y, z, gain, rate, dt > 0 ? dt : 0, group, reach, t ? t - 1 : -1, bus, send, null, lpCap);
      }
    },

    /** Forget every queued cue. */
    clear() {
      for (let i = 0; i < qCount; i++) qRec[i] = null;
      qCount = 0;
    },

    /** Silence: forget what is queued and fade what is sounding (mute, leaving a match). */
    stopAll(fade = 0.05) {
      this.clear();
      graph.releaseAll(fade);
    },

    queued: () => qCount,
    categoryOf: (id) => bank.get(id)?.cat || CATEGORY.foley,
  };
  return api;
}
