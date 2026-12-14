// The Graveyard dead in the world (playbook M13): 18 pooled skinned rigs fed only by the
// snapshot's zombies block (protocol 40). Adjacent samples of the same actor interpolate on
// the game clock (shortest yaw arc, no extrapolation, no future actions); a confirmed absence
// returns the slot to the pool. Loaded lazily by entities/index.js for Graveyard matches only —
// no weapon rack, no name, no RemotePlayerView: these are never players.

import * as THREE from 'three';
import { ZOMBIE_CAP, ZOMBIE_CUES } from '../../../shared/constants.js';
import { createZombieRig, poseZombie, resetPose, zombieAtlas, zombieMaterial, zombieGeometry, setPhantomCoverage, disposeZombieGeometries } from '../models/character/zombie.js';

const NEAR_BUDGET = { low: 4, medium: 6, high: 8, ultra: 10 };
const LOD_DIST = 9;
const LOD_HYST = 1;
const FLAG_RUN = 1;
const FLAG_WINDUP = 2;
const FLAG_SONIC = 16;
const FLAG_SLAM = 32;
const FLAG_REVEAL = 64;

/**
 * Owns the scene lifecycle for entities/index.js (kept in this lazy chunk for the first-load
 * budget): loads are invalidated by match ID, a stale scene is disposed when replaced.
 */
let _host = null;
/** The singleton host (entities/index.js lazy-imports this chunk and asks here). */
export function loadZombieScene(ctx, match) {
  _host ||= hostZombieScene(ctx);
  return _host.load(match);
}
export function zombieHost() {
  return _host;
}

export function hostZombieScene(ctx) {
  let scene = null;
  let load = null;
  let forId = 0;
  return {
    get scene() { return scene; },
    load(match) {
      const id = match?.matchId ?? match?.id ?? 0;
      if (scene && forId === id) return load;
      forId = id;
      load = Promise.resolve().then(() => {
        if (forId !== id) return null;
        scene?.dispose?.();
        scene = createZombieScene(ctx);
        scene.onMatchStart?.();
        return scene;
      });
      return load;
    },
    clear: () => scene?.clear?.(),
    update: (dt) => scene?.update(dt),
    onMatchStart: () => scene?.onMatchStart?.(),
    dispose: () => { scene?.dispose?.(); scene = null; },
  };
}

/**
 * @param {any} ctx the app context (engine.scene/camera, game.getZombiesState)
 */
export function createZombieScene(ctx) {
  const group = new THREE.Group();
  group.name = 'zombies';
  group.visible = false;
  ctx.engine?.scene?.add(group);

  let atlas = null;
  let atlasReady = false;
  // Prewarm the shared atlas now (scene creation, off the spawn tick): painting 1024² of
  // canvas on the first grave-rising would hitch the frame it matters most.
  atlas = zombieAtlas(ctx.engine?.getQuality?.().preset !== 'low' && ctx.engine?.getQuality?.().preset !== 'medium');
  atlasReady = true;
  const materials = new Map();
  const slots = [];
  for (let i = 0; i < ZOMBIE_CAP; i++) {
    slots.push({
      id: 0, kind: '', rig: null, material: null, lod: 1, near: false,
      prev: null, cur: null, t: 0, span: 0.1, phase: 0, lastX: 0, lastZ: 0,
      moveBlend: 0, falling: 0, shriekT: 0, seen: false,
    });
  }
  let lastState = null;
  let bossSeen = false;

  function materialFor(kind) {
    if (!atlasReady) {
      atlas = zombieAtlas(ctx.engine?.getQuality?.().preset !== 'low' && ctx.engine?.getQuality?.().preset !== 'medium');
      atlasReady = true;
    }
    let m = materials.get(kind);
    if (!m) {
      m = zombieMaterial(kind, atlas);
      materials.set(kind, m);
    }
    // Phantoms get a shared screen-door material per scene; coverage is per actor via
    // material clones would multiply programs, so the scene clones once per live phantom slot.
    return m;
  }

  function rigFor(slot, kind, lod) {
    if (slot.rig && slot.kind === kind) {
      if (slot.lod !== lod) {
        slot.lod = lod;
        slot.rig.mesh.geometry = zombieGeometry(kind, lod);
      }
      return slot.rig;
    }
    if (slot.rig) {
      group.remove(slot.rig.object);
      if (slot.material && slot.ownMaterial) slot.material.dispose();
    }
    let material = materialFor(kind);
    slot.ownMaterial = false;
    if (kind === 'phantom') {
      material = zombieMaterial(kind, atlas, 0.12);
      slot.ownMaterial = true;
    }
    slot.material = material;
    slot.kind = kind;
    slot.lod = lod;
    slot.rig = createZombieRig(kind, lod, material);
    group.add(slot.rig.object);
    return slot.rig;
  }

  function freeSlot() {
    for (const s of slots) if (!s.seen) return s;
    return null;
  }

  function slotOf(id) {
    for (const s of slots) if (s.seen && s.id === id) return s;
    return null;
  }

  function hideAll() {
    group.visible = false;
    for (const s of slots) {
      s.seen = false;
      if (s.rig) s.rig.object.visible = false;
    }
    lastState = null;
    bossSeen = false;
  }

  function shortestYaw(a, b) {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return a + d;
  }

  return {
    object: group,

    clear() {
      hideAll();
    },

    onMatchStart() {
      hideAll();
    },

    update(dt) {
      const state = ctx.game?.getZombiesState?.() || null;
      if (!state || !Array.isArray(state.enemies)) {
        if (group.visible) hideAll();
        return;
      }
      group.visible = true;
      const fresh = state !== lastState;
      lastState = state;
      const rows = state.enemies;
      const cam = ctx.engine?.camera?.position;

      // Cues this frame: collapse and shriek poses ride the snapshot's cue list.
      const cueById = new Map();
      if (Array.isArray(state.cues)) {
        for (const c of state.cues) {
          if (c && c.entity) {
            if (!cueById.has(c.entity)) cueById.set(c.entity, []);
            cueById.get(c.entity).push(ZOMBIE_CUES[c.code] || '');
          }
        }
      }

      // Boss thunder: the Undertaker's HP arriving after initial sync pulses the sun once.
      let bossNow = false;
      for (const row of rows) {
        if (row.zombieKind === 'undertaker' && row.hp > 0) bossNow = true;
      }
      if (bossNow && !bossSeen) ctx.engine?.pulseSun?.();
      bossSeen = bossNow;

      const present = new Set();
      for (const row of rows) {
        present.add(row.id);
        let slot = slotOf(row.id);
        if (!slot) {
          slot = freeSlot();
          if (!slot) continue;
          slot.id = row.id;
          slot.seen = true;
          slot.prev = null;
          slot.cur = null;
          slot.rig = null;
          slot.kind = '';
          slot.phase = 0;
          slot.moveBlend = 0;
          slot.falling = 0;
        }
        if (fresh) {
          slot.prev = slot.cur || { x: row.x, y: row.y, z: row.z, yaw: row.yaw };
          slot.cur = row;
          slot.t = 0;
          slot.span = Math.max(0.02, Math.min(0.25, dt * 2 || 0.1));
          const cues = cueById.get(row.id);
          if (cues && cues.includes('zkill')) slot.falling = 0.7;
          if (cues && cues.includes('sprinter_shriek')) slot.shriekT = 0.5;
        }
      }
      for (const s of slots) {
        if (s.seen && !present.has(s.id)) {
          s.seen = false;
          s.cur = null;
          s.prev = null;
          if (s.rig) {
            s.rig.object.visible = false;
            resetPose(s.rig);
          }
        }
      }

      // Near-LOD budget: nearest actors (the boss first) on near geometry, 9 m ± 1 m hysteresis.
      const preset = ctx.engine?.getQuality?.().preset || 'medium';
      const budget = NEAR_BUDGET[preset] ?? 6;
      const ranked = slots
        .filter((s) => s.seen && s.cur)
        .map((s) => ({
          s,
          d: cam ? Math.hypot(s.cur.x - cam.x, s.cur.z - cam.z) : 0,
          boss: s.cur.zombieKind === 'undertaker' ? 0 : 1,
        }))
        .sort((a, b) => a.boss - b.boss || a.d - b.d);
      const nearSet = new Set(ranked.slice(0, budget).map((r) => r.s));

      for (const s of slots) {
        if (!s.seen || !s.cur) {
          if (s.rig) s.rig.object.visible = false;
          continue;
        }
        if (fresh) s.t = 0;
        s.t += dt;
        const k = s.prev ? Math.min(1, s.t / s.span) : 1;
        const cur = s.cur;
        const prev = s.prev || cur;
        const x = prev.x + (cur.x - prev.x) * k;
        const y = prev.y + (cur.y - prev.y) * k;
        const z = prev.z + (cur.z - prev.z) * k;
        const yawTo = shortestYaw(prev.yaw, cur.yaw);
        const yaw = prev.yaw + (yawTo - prev.yaw) * k;
        // Walk phase from actual horizontal distance; stop/start blends over 100 ms.
        const moved = Math.hypot(x - s.lastX, z - s.lastZ);
        s.lastX = x;
        s.lastZ = z;
        const speed = dt > 0 ? moved / dt : 0;
        s.phase += (moved / 0.75) * Math.PI * 2 * 0.5;
        s.moveBlend += ((speed > 0.15 ? 1 : 0) - s.moveBlend) * Math.min(1, dt / 0.1);
        if (s.shriekT > 0) s.shriekT -= dt;
        if (s.falling > 0) s.falling -= dt;

        const dist = cam ? Math.hypot(cur.x - cam.x, cur.z - cam.z) : 99;
        let near = s.near;
        if (nearSet.has(s) && dist < LOD_DIST + LOD_HYST) near = true;
        else if (dist > LOD_DIST + LOD_HYST) near = false;
        else if (!nearSet.has(s)) near = false;
        s.near = near;

        const rig = rigFor(s, cur.zombieKind, near ? 0 : 1);
        rig.object.visible = true;
        rig.object.position.set(x, y, z);
        rig.object.rotation.set(0, yaw, 0);
        if (cur.zombieKind === 'phantom' && s.material) {
          setPhantomCoverage(s.material, (cur.flags & FLAG_REVEAL) !== 0 ? 0.95 : 0.12);
        }
        let action = 'walk';
        if (s.falling > 0) action = 'fall';
        else if ((cur.flags & FLAG_SLAM) !== 0) action = 'slamwarn';
        else if ((cur.flags & FLAG_WINDUP) !== 0) action = 'windup';
        else if ((cur.flags & FLAG_SONIC) !== 0) action = 'sonic';
        else if (s.shriekT > 0) action = 'shriek';
        poseZombie(rig, s.phase, s.moveBlend, action, action === 'fall' ? 1 - Math.max(0, s.falling) / 0.7 : 0);
      }
    },

    /** Dev/tests: the live slots. */
    _slots: () => slots,

    dispose() {
      hideAll();
      for (const s of slots) {
        if (s.rig) group.remove(s.rig.object);
        if (s.material && s.ownMaterial) s.material.dispose();
      }
      for (const m of materials.values()) m.dispose();
      materials.clear();
      disposeZombieGeometries(); // shared cache + atlas: rebuilt fresh by the next scene
      group.removeFromParent();
    },
  };
}
