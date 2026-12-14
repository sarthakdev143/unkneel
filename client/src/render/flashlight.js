// The weapon light (playbook M13): Graveyard survivors always carry it (downed included),
// PvP has M3's optional toggle (default off, no game effects). This controller owns the
// reserved beam slot in the light pool (setBeam) and nothing else: one conical spotlight on
// Medium+ (UV perk widens and cools it), the pool's point-style spot plus one soft additive
// cone on Low. Flicker is visual only — it never touches the AI trigger or UV visibility.
// The caller supplies eye/aim, the nearest enemy distance and the clear distance to the
// nearest obstruction (so the beam never lights through a wall); distances are squared
// inside, with a single square root, exactly once.

import * as THREE from 'three';
import { PERK_BIT, RAY } from '../../../shared/constants.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { EV } from '../../../shared/events.js';
import { getEyePos } from '../../../shared/pose.js';
import { dirFromAngles } from '../../../shared/math.js';

/**
 * Wire-up (entities/index.js lazy-imports this chunk): build the controller, own the PvP
 * toggle subscription and the per-frame state. Returns { fl, dyn } for the caller's update.
 */
export function wireFlashlight(ctx) {
  if (!ctx?.engine?.setBeam) return null;
  const fl = createFlashlight(ctx.engine, ctx.engine.scene || null);
  const dyn = { pvpBeam: false, t: 0 };
  ctx.events?.on?.(EV.INPUT_ACTION, (p) => {
    if (p?.action === 'flashlight' && p.down) dyn.pvpBeam = !dyn.pvpBeam;
  });
  return {
    fl,
    update: (dt, nightMap) => beamUpdate(ctx, fl, dyn, nightMap, dt),
    reset: () => { dyn.pvpBeam = false; },
  };
}

const _eye = { x: 0, y: 0, z: 0 };
const _dir = { x: 0, y: 0, z: -1 };
const _clearHit = createRayHit();

/** Distance from the eye to the first obstruction along the aim (the Low cone's reach). */
function clearDistFor(ctx, eye, dir) {
  const world = ctx?.world;
  if (!world?.raycast) return Infinity;
  return world.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, 3.5, RAY.OBJECT, _clearHit) ? _clearHit.t : Infinity;
}

/**
 * One frame of the headlamp from the live game (called by entities/index.js): always on for
 * Graveyard survivors and on any midnight map, the PvP toggle elsewhere. `dyn` is the caller's
 * mutable {pvpBeam, t} state; `nightMap` is the loaded map's midnight flag.
 */
export function beamUpdate(ctx, fl, dyn, nightMap, dt) {
  if (!fl || !ctx?.engine?.setBeam) return;
  dyn.t += dt;
  const st = ctx.game?.getLocalState?.();
  const grave = ctx.game?.getZombiesState?.() || null;
  const on = !!st && st.alive && (!!grave || nightMap || dyn.pvpBeam);
  if (!on) {
    fl.release();
    return;
  }
  getEyePos(_eye, st);
  dirFromAngles(_dir, st.yaw, st.pitch);
  let minDist = Infinity;
  if (grave && Array.isArray(grave.enemies)) {
    let best = Infinity;
    for (const e of grave.enemies) {
      const d2 = (e.x - _eye.x) ** 2 + (e.y + 1 - _eye.y) ** 2 + (e.z - _eye.z) ** 2;
      if (d2 < best) best = d2;
    }
    if (best < Infinity) minDist = Math.sqrt(best);
  }
  fl.set({
    enabled: true,
    x: _eye.x, y: _eye.y, z: _eye.z,
    dx: _dir.x, dy: _dir.y, dz: _dir.z,
    uv: ((st.perks || 0) & PERK_BIT.UV_LIGHT) !== 0,
    t: dyn.t,
    minDist,
    clearDist: clearDistFor(ctx, _eye, _dir),
    low: ctx.engine.getQuality?.().preset === 'low',
    reducedFlash: !!ctx.settings?.get?.('reducedFlashes') || !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches,
  });
}

/** Threat flicker factor at game-clock time `t` (seconds) and nearest-enemy distance. */
export function flickerScale(t, minDist) {
  const threat = minDist < 6 ? 1 - minDist / 6 : 0;
  if (threat <= 0) return 1;
  return Math.sin(t * 47) * Math.sin(t * 23) > 0.65 - threat * 0.55 ? 0.25 : 1;
}

/**
 * @param {{setBeam: Function}} lights the engine (or the pool itself)
 * @param {any} [scene] optional scene for the Low additive cone mesh
 */
export function createFlashlight(lights, scene) {
  let cone = null;
  if (scene) {
    const geo = new THREE.ConeGeometry(1.6, 3.5, 20, 1, true);
    geo.translate(0, -1.75, 0); // apex at the origin, opening along -Y
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffe9c4, transparent: true, opacity: 0.08, depthWrite: false,
      depthTest: true, fog: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    cone = new THREE.Mesh(geo, mat);
    cone.name = 'flashlight-cone';
    cone.visible = false;
    cone.frustumCulled = false;
    scene.add(cone);
  }
  const _dir = new THREE.Vector3();
  const _up = new THREE.Vector3(0, -1, 0);
  const _q = new THREE.Quaternion();

  return {
    /**
     * @param {{enabled:boolean, x:number,y:number,z:number, dx:number,dy:number,dz:number,
     *   uv?:boolean, t?:number, minDist?:number, clearDist?:number, low?:boolean, reducedFlash?:boolean}} s
     */
    set(s) {
      if (!s || !s.enabled) {
        lights.setBeam(false, 0, 0, 0, 0, 0, -1, false, 1);
        if (cone) cone.visible = false;
        return;
      }
      const len = Math.hypot(s.dx, s.dy, s.dz) || 1;
      const dx = s.dx / len;
      const dy = s.dy / len;
      const dz = s.dz / len;
      const scale = s.reducedFlash ? 1 : flickerScale(s.t || 0, s.minDist ?? Infinity);
      if (s.low) {
        const ahead = Math.min(3.5, s.clearDist ?? 3.5);
        lights.setBeam(true, s.x + dx * ahead, s.y + dy * ahead, s.z + dz * ahead, dx, dy, dz, !!s.uv, scale, true);
        if (cone) {
          cone.visible = true;
          cone.position.set(s.x, s.y, s.z);
          _dir.set(dx, dy, dz);
          _q.setFromUnitVectors(_up, _dir);
          cone.quaternion.copy(_q);
          const reach = Math.min(3.5, Math.max(0.4, s.clearDist ?? 3.5));
          cone.scale.set(1, 1, reach / 3.5);
          cone.material.color.setHex(s.uv ? 0xcfe4ff : 0xffe9c4);
        }
      } else {
        lights.setBeam(true, s.x, s.y, s.z, dx, dy, dz, !!s.uv, scale, false);
        if (cone) cone.visible = false;
      }
    },

    release() {
      lights.setBeam(false, 0, 0, 0, 0, 0, -1, false, 1);
      if (cone) cone.visible = false;
    },

    dispose() {
      this.release();
      if (cone) {
        cone.removeFromParent();
        cone.geometry.dispose();
        cone.material.dispose();
        cone = null;
      }
    },
  };
}
        