// The Graveyard dead in the world (playbook M13): 18 pooled skinned rigs fed only by the
// snapshot's zombies block (protocol 40). Adjacent samples of the same actor interpolate on
// the game clock (shortest yaw arc, no extrapolation, no future actions); a confirmed absence
// returns the slot to the pool. Loaded lazily by entities/index.js for Graveyard matches only —
// no weapon rack, no name, no RemotePlayerView: these are never players.

import * as THREE from 'three';
import { ZOMBIE_CAP, ZOMBIE_CUES, ZOMBIE_KINDS } from '../../../shared/constants.js';
import { createZombieRig, poseZombie, resetPose, zombieAtlas, zombieMaterial, zombieGeometry, disposeZombieGeometries } from '../models/character/zombie.js';

const NEAR_BUDGET = { low: 4, medium: 6, high: 8, ultra: 10 };
const LOD_DIST = 9;
const LOD_HYST = 1;
const FLAG_RUN = 1;
const FLAG_WINDUP = 2;
const FLAG_SONIC = 16;
const FLAG_SLAM = 32;
const FLAG_REVEAL = 64;

/**
 * Owns the scene lifecycle for one character manager (kept in this lazy chunk for the
 * first-load budget): loads are invalidated by match ID, and the old scene is disposed.
 */
export function hostZombieScene(ctx) {
  let scene = null;
  let forId = null;
  return {
    get scene() { return scene; },
    load(match) {
      const id = match?.matchId ?? match?.id ?? 0;
      if (scene && forId === id) return scene;
      scene?.dispose();
      forId = id;
      scene = createZombieScene(ctx);
      scene.prepare();
      return scene;
    },
    clear: () => scene?.clear?.(),
    update: (dt) => scene?.update(dt),
    dispose() {
      forId = null;
      scene?.dispose();
      scene = null;
    },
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

  const preset = ctx.engine?.getQuality?.().preset;
  const atlas = zombieAtlas(preset !== 'low' && preset !== 'medium');
  const materials = new Map();
  const slots = [];
  for (let i = 0; i < ZOMBIE_CAP; i++) {
    slots.push({
      id: 0, kind: '', rig: null, lod: 1, near: false,
      prev: null, cur: null, t: 0, span: 0.1, phase: 0, lastX: 0, lastZ: 0,
      moveBlend: 0, falling: 0, shriekT: 0, seen: false,
    });
  }
  let lastState = null;
  let bossSeen = false;
  // The zombie snapshot interval, measured between fresh snapshots (CRITIQUE 9.2): the interp
  // span must cover exactly the time until the next snapshot, not an estimate from the render
  // dt, or a zombie finishes its move early and holds (stutters) until the next one lands.
  let renderClock = 0;
  let lastFreshClock = -1;
  let snapshotSpan = 0.1;

  function materialFor(kind, revealed = false) {
    const key = revealed ? 'phantom-revealed' : kind;
    let m = materials.get(key);
    if (!m) {
      m = zombieMaterial(kind, atlas, revealed ? 0.95 : 0.12);
      materials.set(key, m);
    }
    return m;
  }

  function disposeRig(slot) {
    if (!slot.rig) return;
    group.remove(slot.rig.object);
    slot.rig.mesh.skeleton.dispose();
    slot.rig = null;
  }

  function rigFor(slot, kind, lod) {
    if (slot.rig && slot.kind === kind) {
      if (slot.lod !== lod) {
        slot.lod = lod;
        slot.rig.mesh.geometry = zombieGeometry(kind, lod);
      }
      return slot.rig;
    }
    disposeRig(slot);
    slot.kind = kind;
    slot.lod = lod;
    slot.rig = createZombieRig(kind, lod, materialFor(kind));
    group.add(slot.rig.object);
    return slot.rig;
  }

  function freeSlot(kind) {
    let fallback = null;
    for (const s of slots) {
      if (s.seen) continue;
      if (s.kind === kind) return s;
      if (!fallback || (fallback.rig && !s.rig)) fallback = s;
    }
    return fallback;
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

    prepare() {
      // The real meshes are hidden in the scene so prepareScenes can link and draw them during deployment.
      for (let i = 0; i < ZOMBIE_KINDS.length; i++) {
        rigFor(slots[i], ZOMBIE_KINDS[i], 1).object.visible = false;
        zombieGeometry(ZOMBIE_KINDS[i], 0); // the near mesh too: a LOD swap in play must build nothing
      }
      const revealed = rigFor(slots[ZOMBIE_KINDS.length], 'phantom', 1);
      revealed.mesh.material = materialFor('phantom', true);
      revealed.object.visible = false;
    },

    clear() {
      hideAll();
    },

    onMatchStart() {
      hideAll();
    },

    update(dt) {
      renderClock += dt;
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

      if (fresh) {
        // Measure the gap since the previous snapshot: the span every slot interpolates over.
        if (lastFreshClock >= 0) {
          const gap = renderClock - lastFreshClock;
          if (gap > 0.001 && gap < 1) snapshotSpan = gap;
        }
        lastFreshClock = renderClock;
        const present = new Set();
        for (const row of rows) present.add(row.id);
        for (const s of slots) {
          if (!s.seen || present.has(s.id)) continue;
          s.seen = false;
          s.cur = null;
          s.prev = null;
          if (s.rig) {
            s.rig.object.visible = false;
            resetPose(s.rig);
          }
        }
      }
      for (const row of rows) {
        let slot = slotOf(row.id);
        if (!slot) {
          slot = freeSlot(row.zombieKind);
          if (!slot) continue;
          slot.id = row.id;
          slot.seen = true;
          slot.prev = null;
          slot.cur = null;
          slot.near = false;
          slot.phase = 0;
          slot.lastX = row.x;
          slot.lastZ = row.z;
          slot.moveBlend = 0;
          slot.falling = 0;
          slot.shriekT = 0;
        }
        if (fresh) {
          slot.prev = slot.cur || { x: row.x, y: row.y, z: row.z, yaw: row.yaw };
          slot.cur = row;
          slot.t = 0;
          slot.span = snapshotSpan;
          const cues = cueById.get(row.id);
          if (cues && cues.includes('zkill')) slot.falling = 0.7;
          if (cues && cues.includes('sprinter_shriek')) slot.shriekT = 0.5;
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
        if (cur.zombieKind === 'phantom') {
          rig.mesh.material = materialFor('phantom', (cur.flags & FLAG_REVEAL) !== 0);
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
      for (const s of slots) disposeRig(s);
      for (const m of materials.values()) m.dispose();
      materials.clear();
      atlas?.map.dispose();
      atlas?.normalMap.dispose();
      atlas?.orm.dispose();
      disposeZombieGeometries();
      group.removeFromParent();
    },
  };
}
