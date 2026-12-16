// The sound of the place: the map's ambience bed, interior room tone, random
// far-away one-shots and sporadic distant battle, the looping emitters at
// props, the music (drop-in files or the synthesised menu theme), and the
// cover test that picks the reverb.

import { PROPS } from '../../../shared/props.js';
import { WEAPON_IDS } from '../../../shared/weapons.js';
import { CATEGORY, OCCLUSION_TIERS, airAbsorptionHz, distanceGain } from './mix.js';
import { GRAVEYARD_AUDIO_IDS } from './recordedOnly.js';

/**
 * Per ambience id: the bed loops and the one-shots heard now and then.
 * One-shot entries are `[sound id, weight, gain]`.
 */
export const AMBIENCE = Object.freeze({
  harbour: {
    beds: [['amb:harbour', 1], ['amb:wind', 0.55]],
    every: [5, 13],
    shots: [['amb:gull', 5, 1], ['amb:creak', 3, 0.9], ['amb:buoy', 2, 0.8], ['amb:halyard', 2, 0.8], ['amb:gust', 2, 1]],
  },
  desert: {
    beds: [['amb:desert', 1]],
    every: [6, 15],
    shots: [['amb:dog', 3, 0.9], ['amb:flap', 4, 1], ['amb:shutter', 3, 0.9], ['amb:gust', 4, 1], ['amb:crow', 1, 0.7]],
  },
  range: {
    beds: [['amb:range', 1]],
    every: [7, 16],
    shots: [['amb:crow', 3, 0.9], ['amb:halyard', 3, 0.9], ['amb:gust', 4, 1], ['amb:dog', 1, 0.6], ['amb:creak', 1, 0.6]],
  },
  graveyard: {
    beds: [['amb:graveyard', 1], ['amb:wind', 0.4]],
    every: [9, 23],
    shots: [['amb:crow', 5, 0.8], ['amb:creak', 3, 0.7], ['amb:gust', 2, 0.8]],
  },
});

const EMITTER_SOUND = { generator: 'emit:generator', ac: 'emit:ac', fire: 'emit:fire' };
const EMITTER_HEIGHT = { generator: 0.8, ac: 0.5, fire: 0.9 };
const EMIT_SLOTS = ['emit0', 'emit1', 'emit2'];
/** Rifles that make up the far-away battle. */
const BATTLE_WEAPONS = WEAPON_IDS.filter((id) => id === 'kr7' || id === 'warden' || id === 'bulwark');

/**
 * @param {{
 *   graph: ReturnType<typeof import('./graph.js').createGraph>,
 *   bank: ReturnType<typeof import('./bank.js').createBank>,
 *   player: ReturnType<typeof import('./player.js').createPlayer>,
 *   isRunning: () => boolean,
 *   getWorld: () => any,
 *   random?: () => number,
 *   music?: ReturnType<typeof import('./musicFiles.js').createMusicFiles>|null,
 *   reactive?: (on: boolean, fade: number) => void,
 * }} deps
 */
export function createScene(deps) {
  const { graph, bank, player } = deps;
  const ac = graph.ac;
  const rnd = deps.random || Math.random;
  const L = graph.listenerPos;

  /** @type {{beds: any[], every: number[], shots: any[]}|null} */
  let preset = null;
  let menu = false;
  let inMatch = false;
  /** @type {'victory'|'defeat'|null} */
  let outcome = null;
  let cover = 0; // smoothed 0 (open sky) .. 1 (under a roof)
  let coverTarget = 0;
  let coverTimer = 0;
  let slowTimer = 0;
  let shotTimer = 8;
  let battleTimer = 14;
  let battleLeft = 0;
  let battleGap = 0;
  let battleX = 0;
  let battleZ = 0;
  let battleWeapon = BATTLE_WEAPONS[0] || WEAPON_IDS[0];
  let gustPhase = rnd() * 100;
  /** @type {Array<{kind: string, x: number, y: number, z: number, slot: number, d: number}>} */
  let emitters = [];
  const slotOwner = [-1, -1, -1];
  let loopsDirty = true;

  const bedSlots = ['bed', 'bed2'];

  function loop(slot, id, gain, fade) {
    const rec = id ? bank.get(id) : null;
    if (!rec) {
      graph.setLoop(slot, null, null, 0, fade);
      return true;
    }
    const v = bank.readyVariant(rec);
    if (v < 0) {
      bank.whenReady(id, () => {
        loopsDirty = true;
      });
      return false;
    }
    const buffer = bank.buffer(rec, v, ac, true);
    graph.setLoop(slot, rec, buffer, gain * rec.cat.gain, fade);
    return true;
  }

  /** (Re)start the long loops for the current state. Cheap when nothing changed. */
  function applyLoops() {
    loopsDirty = false;
    if (!deps.isRunning()) return;
    const duck = menu ? 0.55 : 1;
    for (let i = 0; i < bedSlots.length; i++) {
      const bed = preset?.beds[i];
      loop(bedSlots[i], bed ? bed[0] : null, bed ? bed[1] * duck * (1 - 0.6 * cover) : 0, 2.5);
    }
    loop('room', preset ? 'amb:room' : null, cover * 0.9, 1.5);
    applyMusic();
  }

  /**
   * Music: a drop-in file for the moment (musicFiles.js) when there is one, the synthesised
   * menu theme otherwise. While the file list is still unknown, nothing starts. In a match whose
   * manifest lists a reactive slot (calm, lift, final) the reactive engine plays instead (9.11).
   */
  function applyMusic() {
    const mode = outcome || (menu ? 'menu' : inMatch ? 'match' : null);
    const fade = menu ? 3 : 2.5;
    const files = deps.music;
    if (files && !files.known()) {
      files.onKnown(() => {
        loopsDirty = true;
      });
      return;
    }
    const reactive = mode === 'match' && !!files && files.reactive();
    deps.reactive?.(reactive, fade);
    if (reactive) {
      graph.setLoop('music', null, null, 0, fade);
      files.stop(fade);
      return;
    }
    if (files && mode && files.has(mode)) {
      graph.setLoop('music', null, null, 0, fade);
      files.play(mode, fade);
      return;
    }
    if (files) files.stop(fade);
    loop('music', mode === 'menu' ? 'music:menu' : null, 1, fade);
  }

  function nearestEmitters() {
    for (const e of emitters) {
      const dx = e.x - L.x;
      const dy = e.y - L.y;
      const dz = e.z - L.z;
      e.d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    const cat = CATEGORY.emitter;
    // release slots whose emitter went out of range
    for (let s = 0; s < EMIT_SLOTS.length; s++) {
      const e = emitters[slotOwner[s]];
      if (e && e.d > cat.max) {
        e.slot = -1;
        slotOwner[s] = -1;
        graph.setLoop(EMIT_SLOTS[s], null, null, 0, 0.6);
      }
    }
    // give free slots to the nearest unassigned emitters in range
    for (let s = 0; s < EMIT_SLOTS.length; s++) {
      if (slotOwner[s] >= 0) continue;
      let best = -1;
      for (let i = 0; i < emitters.length; i++) {
        const e = emitters[i];
        if (e.slot < 0 && e.d < cat.max * 0.9 && (best < 0 || e.d < emitters[best].d)) best = i;
      }
      if (best < 0) break;
      emitters[best].slot = s;
      slotOwner[s] = best;
    }
    for (let s = 0; s < EMIT_SLOTS.length; s++) {
      const e = emitters[slotOwner[s]];
      if (!e) continue;
      const id = EMITTER_SOUND[e.kind];
      const rec = bank.get(id);
      const v = rec ? bank.readyVariant(rec) : -1;
      if (v < 0) {
        if (rec) bank.prioritise([id]);
        continue;
      }
      const occ = OCCLUSION_TIERS[player.occluded(e.x, e.y, e.z)];
      const g = cat.gain * distanceGain(e.d, cat.ref, cat.max, cat.rolloff) * occ.gain;
      graph.setLoopPos(EMIT_SLOTS[s], e.x, e.y, e.z);
      graph.setLoop(EMIT_SLOTS[s], rec, bank.buffer(rec, v, ac, true), g, 0.8);
      graph.setLoopFilter(EMIT_SLOTS[s], Math.min(airAbsorptionHz(e.d, 1.5), occ.hz), 0.3);
    }
  }

  function oneShot() {
    if (!preset) return;
    let total = 0;
    for (const s of preset.shots) total += s[1];
    let r = rnd() * total;
    let pick = preset.shots[0];
    for (const s of preset.shots) {
      r -= s[1];
      if (r <= 0) {
        pick = s;
        break;
      }
    }
    const rec = bank.get(pick[0]);
    if (!rec || bank.readyVariant(rec) < 0) {
      if (rec) bank.prioritise([pick[0]]);
      return;
    }
    // somewhere out there: a direction, far enough to be nobody's footsteps
    const a = rnd() * Math.PI * 2;
    const d = 70 + rnd() * 90;
    const indoorDuck = 1 - 0.5 * cover;
    player.emit(rec, true, L.x + Math.cos(a) * d, L.y + 6 + rnd() * 20, L.z + Math.sin(a) * d, pick[2] * indoorDuck, 1, 0, 0, 1, 0, null);
  }

  /** @param {number} dt @param {number} idle scales how fast the next engagement comes */
  function battle(dt, idle) {
    if (battleLeft > 0) {
      battleGap -= dt;
      if (battleGap <= 0) {
        const rec = bank.get(`distant:${battleWeapon}`);
        if (rec) {
          // heard through the ambience category: always far, never loud
          player.emit(rec, true, battleX + (rnd() - 0.5) * 20, L.y + 4, battleZ + (rnd() - 0.5) * 20, 0.34 + rnd() * 0.12, 0.96 + rnd() * 0.08, 0, 0, 5, 0, 'ambience');
        }
        battleLeft--;
        battleGap = rnd() < 0.7 ? 0.09 + rnd() * 0.08 : 0.35 + rnd() * 0.9;
      }
      return;
    }
    battleTimer -= dt * idle;
    if (battleTimer > 0) return;
    battleTimer = 9 + rnd() * 22;
    const a = rnd() * Math.PI * 2;
    const d = 180 + rnd() * 120;
    battleX = L.x + Math.cos(a) * d;
    battleZ = L.z + Math.sin(a) * d;
    if (rnd() < 0.14) {
      const boom = bank.get('explosion:frag_far');
      if (boom) player.emit(boom, true, battleX, L.y + 4, battleZ, 0.4, 0.9 + rnd() * 0.15, 0, 0, 2, 0, 'ambience');
      return;
    }
    battleWeapon = BATTLE_WEAPONS[Math.floor(rnd() * BATTLE_WEAPONS.length)] || battleWeapon;
    battleLeft = 2 + Math.floor(rnd() * 6);
    battleGap = 0;
  }

  /** The sounds of the loaded place: its beds, the room tone, its far one-shots and its emitters ([] without a world). */
  function wantedIds() {
    if (!preset) return [];
    const amb = [...preset.beds.map((b) => b[0]), 'amb:room', ...preset.shots.map((x) => x[0]), ...emitters.map((e) => EMITTER_SOUND[e.kind])];
    if (preset === AMBIENCE.graveyard) amb.push(...GRAVEYARD_AUDIO_IDS);
    return [...new Set(amb)];
  }

  return {
    wantedIds,

    /** A world was loaded (mapDef) or unloaded (null). */
    setWorld(mapDef) {
      preset = mapDef ? AMBIENCE[mapDef.lighting?.ambience] || AMBIENCE.range : null;
      emitters = [];
      for (let s = 0; s < EMIT_SLOTS.length; s++) {
        slotOwner[s] = -1;
        graph.setLoop(EMIT_SLOTS[s], null, null, 0, 0.5);
      }
      if (mapDef && Array.isArray(mapDef.props)) {
        for (const p of mapDef.props) {
          const kind = PROPS[p.type]?.emitter;
          if (kind && EMITTER_SOUND[kind]) emitters.push({ kind, x: p.x, y: p.y + (EMITTER_HEIGHT[kind] || 0.6), z: p.z, slot: -1, d: 0 });
        }
      }
      if (preset) bank.prioritise(wantedIds());
      shotTimer = 4 + rnd() * 6;
      battleTimer = 8 + rnd() * 10;
      battleLeft = 0;
      loopsDirty = true;
    },

    setMenu(on) {
      if (menu !== on) {
        menu = on;
        loopsDirty = true;
      }
    },

    setInMatch(on) {
      if (inMatch !== on) {
        inMatch = on;
        loopsDirty = true;
      }
    },

    /** The end screen's outcome ('victory' | 'defeat'), or null when it closes. */
    setOutcome(o) {
      const v = o === 'victory' || o === 'defeat' ? o : null;
      if (outcome !== v) {
        outcome = v;
        loopsDirty = true;
      }
    },

    /** Call when the context starts running or the mute state changes. */
    refresh() {
      loopsDirty = true;
    },

    /** 0 (open sky) .. 1 (under a roof), smoothed. */
    cover: () => cover,
    isIndoor: () => cover > 0.5,

    /** @param {number} dt */
    update(dt) {
      if (!deps.isRunning()) return;
      // cover: one upward ray five times a second, smoothed over ~0.4 s
      coverTimer -= dt;
      if (coverTimer <= 0) {
        coverTimer = 0.2;
        const world = deps.getWorld();
        let covered = false;
        try {
          covered = !!(world && typeof world.isCovered === 'function' && world.isCovered(L.x, L.y, L.z));
        } catch {
          covered = false;
        }
        coverTarget = covered ? 1 : 0;
      }
      const before = cover;
      cover += (coverTarget - cover) * Math.min(1, dt * 3.5);
      if (Math.abs(cover - coverTarget) < 0.01) cover = coverTarget;

      slowTimer -= dt;
      if (slowTimer <= 0) {
        slowTimer = 0.25;
        if (loopsDirty) applyLoops();
        if (before !== cover || cover !== coverTarget) graph.setReverbIndoor(cover, 0.2);
        if (preset) {
          // the beds breathe: a slow gust curve, pulled down and darkened under a roof
          gustPhase += 0.25;
          const gust = 0.82 + 0.18 * Math.sin(gustPhase * 0.37) * Math.sin(gustPhase * 0.11 + 1.3);
          const duck = menu ? 0.55 : 1;
          for (let i = 0; i < bedSlots.length; i++) {
            const bed = preset.beds[i];
            if (!bed) continue;
            const rec = bank.get(bed[0]);
            graph.setLoopGain(bedSlots[i], bed[1] * duck * gust * (1 - 0.6 * cover) * (rec ? rec.cat.gain : 0.5), 0.4);
            graph.setLoopFilter(bedSlots[i], 22000 - 20200 * cover, 0.4);
          }
          graph.setLoopGain('room', cover * 0.9 * CATEGORY.bed.gain, 0.4);
        }
        if (emitters.length > 0) nearestEmitters();
      }

      if (preset) {
        shotTimer -= dt;
        if (shotTimer <= 0) {
          shotTimer = preset.every[0] + rnd() * (preset.every[1] - preset.every[0]);
          oneShot();
        }
        // the far-away battle belongs to the place, not to the match: it is
        // rarer while real gunfire is the point
        battle(dt, inMatch ? 0.5 : 1);
      }
    },

    dispose() {
      emitters = [];
      preset = null;
    },
  };
}
