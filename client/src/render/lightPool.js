// The fixed light pools (CONTRACT 9.4). The world scene holds a pool of 6 static
// + 3 dynamic lights; setLimits hides the slots above the preset's counts and
// unused visible ones sit at intensity 0, so the light counts in every
// material's shader change only with the preset and nothing recompiles in a
// match. All nine are SpotLights: a cone of pi is a point light in three's
// spot shader, which lets one pool serve both LightDef kinds in any mix.
//
// The first-person scene mirrors the three dynamic lights and the two static
// lights that matter most at the eye, so a muzzle flash or a lamp overhead
// lights the weapon like it lights the wall next to it.

import * as THREE from 'three';
import { MAP_ACTIVE_LIGHTS } from '../../../shared/constants.js';

export const DYNAMIC_LIGHTS = 3;
/**
 * Calibration of LightDef.intensity against the sun. Maps author practical
 * lights at about 40 cd, which at face value puts sun-level illuminance (the
 * sun is 4.2) on everything within three metres and whites out any room. At
 * this scale a 40 cd bulb lights the wall two metres away to about a third of
 * direct sun: a clear pool of light indoors, a faint one in daylight.
 */
export const STATIC_LIGHT_SCALE = 0.18;
const VIEW_STATIC_LIGHTS = 2;
const FADE_SECONDS = 0.45;
/** A light that already holds a slot keeps it against a rival this much nearer (metres). */
const HYSTERESIS = 2.5;
const RANK_INTERVAL = 0.2;
const POINT_CONE = Math.PI;
const POINT_PENUMBRA = 0.02;
const SPOT_PENUMBRA = 0.4;

function makeLight(scene, name) {
  const light = new THREE.SpotLight(0xffffff, 0, 10, POINT_CONE, POINT_PENUMBRA, 2);
  light.name = name;
  light.castShadow = false;
  light.target.position.set(0, -1, 0);
  scene.add(light, light.target);
  return light;
}

function setCone(light, spot, angle) {
  light.angle = spot ? Math.min(Math.max(angle, 0.05), Math.PI / 2) : POINT_CONE;
  light.penumbra = spot ? SPOT_PENUMBRA : POINT_PENUMBRA;
}

function placeFlash(light, x, y, z, colorHex, range, intensity) {
  light.position.set(x, y, z);
  light.target.position.set(x, y - 1, z);
  light.target.updateMatrixWorld();
  light.color.setHex(colorHex);
  light.distance = Math.max(0.1, range);
  light.intensity = intensity;
}

function mirrorStatic(mirror, src) {
  if (!src || src.weight <= 0) {
    mirror.intensity = 0;
    return;
  }
  const light = src.light;
  mirror.position.copy(light.position);
  mirror.target.position.copy(light.target.position);
  mirror.target.updateMatrixWorld();
  mirror.color.copy(light.color);
  mirror.distance = light.distance;
  mirror.angle = light.angle;
  mirror.penumbra = light.penumbra;
  mirror.intensity = light.intensity;
}

/** Smooth value noise in 0..1, deterministic in (t, seed). */
function noise1(t, seed) {
  const i = Math.floor(t);
  const f = t - i;
  const a = Math.sin((i + seed) * 127.1) * 43758.5453;
  const b = Math.sin((i + 1 + seed) * 127.1) * 43758.5453;
  const u = f * f * (3 - 2 * f);
  return (a - Math.floor(a)) * (1 - u) + (b - Math.floor(b)) * u;
}

/** Brightness factor of a flickering fixture: a slow waver plus a fast shimmer, deeper with `amount`. */
function flickerFactor(amount, time, seed) {
  if (amount <= 0) return 1;
  const slow = noise1(time * 3.1, seed);
  const fast = noise1(time * 13.7, seed + 17.3);
  return 1 - amount * (0.55 * slow + 0.45 * fast * fast);
}

/**
 * @param {THREE.Scene} scene
 * @param {THREE.Scene} viewScene
 */
export function createLightPool(scene, viewScene) {
  const statics = [];
  for (let i = 0; i < MAP_ACTIVE_LIGHTS; i++) {
    statics.push({ light: makeLight(scene, `engine-static-${i}`), def: -1, fade: 0, want: false, weight: 0 });
  }
  const dynamics = [];
  for (let i = 0; i < DYNAMIC_LIGHTS; i++) {
    dynamics.push({ light: makeLight(scene, `engine-dynamic-${i}`), mirror: makeLight(viewScene, `engine-view-dynamic-${i}`), peak: 0, duration: 1, age: 1 });
  }
  const viewStatics = [];
  for (let i = 0; i < VIEW_STATIC_LIGHTS; i++) viewStatics.push(makeLight(viewScene, `engine-view-static-${i}`));

  /** @type {Array<{x:number,y:number,z:number,color:THREE.Color,intensity:number,range:number,spot:boolean,dx:number,dy:number,dz:number,angle:number,flicker:number,seed:number,score:number,slot:number}>} */
  let defs = [];
  let order = [];
  let rankIn = 0;
  let staticLimit = MAP_ACTIVE_LIGHTS;
  let dynamicLimit = DYNAMIC_LIGHTS;
  // The reserved steady beam slot (flashlight.js): dynamics[0] while owned. Flashes never take it.
  let beamOwned = false;

  const byScore = (a, b) => defs[a].score - defs[b].score;

  function release(slot) {
    if (slot.def >= 0 && defs[slot.def]) defs[slot.def].slot = -1;
    slot.def = -1;
    slot.fade = 0;
    slot.want = false;
    slot.light.intensity = 0;
  }

  function assign(slot, index) {
    const d = defs[index];
    slot.def = index;
    slot.fade = 0;
    slot.want = true;
    d.slot = statics.indexOf(slot);
    const light = slot.light;
    light.position.set(d.x, d.y, d.z);
    light.target.position.set(d.x + d.dx, d.y + d.dy, d.z + d.dz);
    light.target.updateMatrixWorld();
    light.color.copy(d.color);
    light.distance = d.range;
    setCone(light, d.spot, d.angle);
    light.intensity = 0;
    light.updateMatrixWorld();
  }

  /** Decide which definitions deserve a slot: the nearest to the camera, range counted in their favour. */
  function rank(camera) {
    const p = camera.position;
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      const dx = d.x - p.x;
      const dy = d.y - p.y;
      const dz = d.z - p.z;
      d.score = Math.sqrt(dx * dx + dy * dy + dz * dz) - d.range * 0.5 - (d.slot >= 0 ? HYSTERESIS : 0);
    }
    order.sort(byScore);
    const live = Math.min(staticLimit, statics.length, order.length);
    for (const slot of statics) slot.want = false;
    for (let k = 0; k < live; k++) {
      const d = defs[order[k]];
      if (d.slot >= 0) statics[d.slot].want = true;
    }
    for (let k = 0; k < live; k++) {
      const index = order[k];
      if (defs[index].slot >= 0) continue;
      for (let i = 0; i < staticLimit && i < statics.length; i++) {
        if (statics[i].def < 0) {
          assign(statics[i], index);
          break;
        }
      }
    }
  }

  function updateViewStatics(camera) {
    // The two slots that put the most light on the eye.
    let a = null;
    let b = null;
    const p = camera.position;
    for (const slot of statics) {
      const light = slot.light;
      slot.weight = 0;
      if (slot.def < 0 || light.intensity <= 0) continue;
      const dist = Math.max(0.5, light.position.distanceTo(p));
      if (dist >= light.distance) continue;
      const q = dist / light.distance;
      const window = 1 - q * q * q * q;
      slot.weight = (light.intensity * window * window) / (dist * dist);
      if (!a || slot.weight > a.weight) {
        b = a;
        a = slot;
      } else if (!b || slot.weight > b.weight) {
        b = slot;
      }
    }
    mirrorStatic(viewStatics[0], a);
    mirrorStatic(viewStatics[1], b);
  }

  /**
   * Which pool lights a preset's counts leave in the scenes (setLimits' rule), without touching
   * them: the light set a preset's programs are compiled for, ahead of the change (CONTRACT 9.4).
   * @returns {Map<THREE.Light, boolean>}
   */
  function visibilityFor(staticLights, dynamicLights, viewLite = false) {
    const s = Math.max(0, Math.min(MAP_ACTIVE_LIGHTS, staticLights | 0));
    const d = Math.max(1, Math.min(DYNAMIC_LIGHTS, dynamicLights | 0));
    const shown = new Map();
    // Slots above the limit leave the scene altogether (visible = false):
    // three then compiles the light loop for the lights that are really in
    // use instead of evaluating dark ones for every pixel. This recompiles
    // once per quality change, never during play. With 3 or fewer spot
    // lights (low: 2 static + 1 dynamic) the shaders also take their lite
    // path (shaderPatches.js: NUM_SPOT_LIGHTS < 4).
    statics.forEach((slot, i) => shown.set(slot.light, i < s));
    dynamics.forEach((dyn, i) => shown.set(dyn.light, i < d));
    // The first-person scene keeps all of its mirrors (unused ones sit at
    // intensity 0): it stays above the lite threshold, so the weapon in hand
    // gets its full finish. It covers a large part of the screen, but only
    // one object's worth of draw calls. With `viewLite` it keeps the preset's
    // counts instead (low: 1 static + 1 dynamic mirror, the lite path).
    dynamics.forEach((dyn, i) => shown.set(dyn.mirror, !viewLite || i < d));
    viewStatics.forEach((light, i) => shown.set(light, !viewLite || i < s));
    return shown;
  }

  return {
    statics,
    dynamics,

    /** @param {import('../../../shared/types.js').LightDef[]} lights */
    setStaticLights(lights) {
      for (const slot of statics) release(slot);
      defs = [];
      order = [];
      const list = Array.isArray(lights) ? lights : [];
      for (let i = 0; i < list.length; i++) {
        const l = list[i];
        if (!l || !Array.isArray(l.pos)) continue;
        const dir = Array.isArray(l.dir) ? l.dir : [0, -1, 0];
        const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
        defs.push({
          x: l.pos[0], y: l.pos[1], z: l.pos[2],
          color: new THREE.Color().setHex(l.color ?? 0xffe2b8),
          intensity: Math.max(0, Number(l.intensity) || 0),
          range: Math.max(0.5, Number(l.range) || 10),
          spot: l.kind === 'spot',
          dx: dir[0] / len, dy: dir[1] / len, dz: dir[2] / len,
          angle: Number(l.angle) || 0.7,
          flicker: Math.min(1, Math.max(0, Number(l.flicker) || 0)),
          seed: (i * 7.31 + l.pos[0] * 0.37 + l.pos[2] * 0.91) % 97,
          score: 0,
          slot: -1,
        });
        order.push(order.length);
      }
      rankIn = 0;
    },

    /**
     * The reserved steady weapon beam (Graveyard flashlight). While owned, dynamics[0] is excluded
     * from flash allocation and lifetime decay; releasing restores point defaults so the slot is a
     * plain flash again. `uv` selects the wider UV cone; `scale` is the caller's flicker factor.
     */
    setBeam(enabled, x, y, z, dx, dy, dz, uv, scale = 1, point = false) {
      const d = dynamics[0];
      if (!d) return;
      if (!enabled) {
        if (beamOwned) {
          beamOwned = false;
          d.age = d.duration;
          for (const light of [d.light, d.mirror]) {
            light.intensity = 0;
            light.angle = POINT_CONE;
            light.penumbra = POINT_PENUMBRA;
            light.decay = 2;
            light.distance = 10;
          }
        }
        return;
      }
      beamOwned = true;
      d.age = 0;
      d.duration = Number.POSITIVE_INFINITY;
      const len = Math.hypot(dx, dy, dz) || 1;
      const nx = dx / len;
      const ny = dy / len;
      const nz = dz / len;
      for (const light of [d.light, d.mirror]) {
        light.position.set(x, y, z);
        light.target.position.set(x + nx * 8, y + ny * 8, z + nz * 8);
        light.target.updateMatrixWorld();
        light.color.setHex(uv ? 0xd8ecff : 0xfff4dc);
        if (point) {
          // Low/mobile: the pool's point-style spot (flashlight.js places it ahead of the eye).
          light.distance = uv ? 20 : 14;
          light.angle = uv ? Math.PI / 4.2 : POINT_CONE;
          light.penumbra = uv ? 0.45 : POINT_PENUMBRA;
          light.decay = 1.5;
          light.intensity = (uv ? 2.6 : 2) * Math.max(0, scale);
        } else {
          light.distance = uv ? 34 : 22;
          light.angle = uv ? Math.PI / 4.2 : Math.PI / 6.5;
          light.penumbra = 0.45;
          light.decay = 1.4;
          light.intensity = (uv ? 5.2 : 3.2) * Math.max(0, scale);
        }
        light.castShadow = false;
        light.updateMatrixWorld();
      }
    },

    /** Whether the reserved beam slot is currently owned (diagnostics/tests). */
    beamActive() {
      return beamOwned;
    },

    /** Pooled dynamic point light; the oldest free one is reused when all are busy. */
    flash(x, y, z, colorHex, intensity, range, duration) {
      const limit = Math.max(1, Math.min(dynamicLimit, dynamics.length));
      let pick = null;
      let best = -1;
      for (let i = 0; i < limit; i++) {
        if (beamOwned && i === 0) continue;
        const d = dynamics[i];
        const progress = d.age >= d.duration ? Infinity : d.age / d.duration;
        if (progress > best) {
          best = progress;
          pick = d;
        }
      }
      if (!pick) return; // the only slot in the limit is the owned beam: sprite-only flash (Low)
      pick.peak = Math.max(0, intensity);
      pick.duration = Math.max(duration, 0.001);
      pick.age = 0;
      placeFlash(pick.light, x, y, z, colorHex, range, pick.peak);
      placeFlash(pick.mirror, x, y, z, colorHex, range, pick.peak);
    },

    visibilityFor,

    /**
     * Live counts from QualityParams (the pool sizes themselves never change). `viewLite`
     * (DETAIL.viewLite): the first-person scene drops the dynamic mirrors above the limit too.
     */
    setLimits(staticLights, dynamicLights, viewLite = false) {
      staticLimit = Math.max(0, Math.min(MAP_ACTIVE_LIGHTS, staticLights | 0));
      dynamicLimit = Math.max(1, Math.min(DYNAMIC_LIGHTS, dynamicLights | 0));
      for (let i = dynamicLimit; i < dynamics.length; i++) {
        dynamics[i].age = dynamics[i].duration;
        dynamics[i].light.intensity = 0;
        dynamics[i].mirror.intensity = 0;
      }
      for (let i = staticLimit; i < statics.length; i++) release(statics[i]);
      for (const [light, on] of visibilityFor(staticLimit, dynamicLimit, viewLite)) light.visible = on;
      rankIn = 0;
    },

    update(dt, time, camera) {
      rankIn -= dt;
      if (rankIn <= 0 && defs.length > 0) {
        rankIn = RANK_INTERVAL;
        rank(camera);
      }
      const step = dt / FADE_SECONDS;
      for (const slot of statics) {
        if (slot.def < 0) continue;
        slot.fade = slot.want ? Math.min(1, slot.fade + step) : Math.max(0, slot.fade - step);
        if (!slot.want && slot.fade <= 0) {
          release(slot);
          continue;
        }
        const d = defs[slot.def];
        const ease = slot.fade * slot.fade * (3 - 2 * slot.fade);
        slot.light.intensity = d.intensity * STATIC_LIGHT_SCALE * ease * flickerFactor(d.flicker, time, d.seed);
      }
      for (const d of dynamics) {
        if (beamOwned && d === dynamics[0]) continue; // the beam owns its slot until released
        if (d.age >= d.duration) continue;
        d.age += dt;
        const k = d.age >= d.duration ? 0 : 1 - d.age / d.duration;
        // Flashes die fast and tail off: a squared ramp reads as a burst, not a lamp.
        d.light.intensity = d.peak * k * k;
        d.mirror.intensity = d.light.intensity;
      }
      updateViewStatics(camera);
    },

    /** Slot state for the harness and the debug command. */
    info() {
      return {
        defs: defs.length,
        live: statics.filter((s) => s.def >= 0).map((s) => ({ def: s.def, fade: +s.fade.toFixed(2), intensity: +s.light.intensity.toFixed(2) })),
        dynamic: dynamics.filter((d) => d.age < d.duration).length,
      };
    },

    dispose() {
      for (const slot of statics) {
        slot.light.removeFromParent();
        slot.light.target.removeFromParent();
        slot.light.dispose();
      }
      for (const d of dynamics) {
        for (const light of [d.light, d.mirror]) {
          light.removeFromParent();
          light.target.removeFromParent();
          light.dispose();
        }
      }
      for (const light of viewStatics) {
        light.removeFromParent();
        light.target.removeFromParent();
        light.dispose();
      }
      defs = [];
      order = [];
    },
  };
}
