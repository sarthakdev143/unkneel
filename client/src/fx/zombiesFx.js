// Graveyard cue presentation (playbook M13): grave warnings, slam rings, cryo blooms,
// bloater cloud prepops, Hydra hits and the tactical nuke's single shock front — all through
// the FX owner's particle pool and blasts, sampled at each emission origin like spawnImpact.
// The shared particle update stays the owner's: this module only emits and animates its own
// pooled ring/sphere meshes.

import * as THREE from 'three';
import { KIND } from './kinds.js';
import { rand } from './rng.js';
import { ZOMBIE_CUES } from '../../../shared/constants.js';
import { EV } from '../../../shared/events.js';

/** Wire-up (fx/index.js lazy-imports this chunk): construct + cue subscription in one call. */
export function wireZombieFx(ctx, peers, P, env, getScale, blasts) {
  const zfx = createZombiesFx(P, env, getScale, blasts, {
    scene: ctx.engine?.scene || null,
    getClouds: () => ctx.game?.getZombiesState?.()?.clouds || [],
    getEnemies: () => ctx.game?.getZombiesState?.()?.enemies || [],
    screenFlash: (intensity, seconds) => peers?.screen?.flash?.(intensity, seconds),
    reducedFlash: () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches,
  });
  const offs = [
    ctx.events?.on?.(EV.ZOMBIE_CUE, (cue) => zfx.onCue(cue)),
    ctx.events?.on?.(EV.MATCH_END, () => zfx.clear()),
    ctx.events?.on?.(EV.MATCH_INCOMING, () => zfx.clear()),
  ];
  const dispose = zfx.dispose.bind(zfx);
  zfx.dispose = () => {
    for (const off of offs.splice(0)) off?.();
    dispose();
  };
  // Warm the ring programs now, never on the first warning (fx/index.js precompile pass).
  for (const r of zfx._dev.rings) {
    try {
      const was = r.mesh.visible;
      r.mesh.visible = true;
      ctx.engine?.precompile?.(r.mesh);
      r.mesh.visible = was;
    } catch { /* the first cue compiles then, as anywhere else */ }
  }
  return zfx;
}

const TAU = Math.PI * 2;

/**
 * @param {any} P the particle pool (createParticles)
 * @param {any} env the fx env sampler
 * @param {() => number} getScale quality particle scale
 * @param {any} blasts createBlasts result (frag/prop/flash/smokePop)
 * @param {{scene?: any, getClouds?: () => Array<{id:number,x:number,y:number,z:number,until:number}>,
 *   screenFlash?: (intensity:number, seconds:number) => void, reducedFlash?: () => boolean}} deps
 */
export function createZombiesFx(P, env, getScale, blasts, deps = {}) {
  const scene = deps.scene || null;
  const rings = [];
  const ringGeo = new THREE.RingGeometry(0.92, 1, 48);
  ringGeo.rotateX(-Math.PI / 2);
  for (let i = 0; i < 8; i++) {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: 0xd8c49a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }));
    m.visible = false;
    m.renderOrder = 5;
    scene?.add(m);
    rings.push({ mesh: m, t: 0, dur: 0, from: 0, to: 0, active: false });
  }
  const cloudEdges = new Map();
  let edgeGeo = null;

  let nukeSphere = null;
  let nukePillar = null;
  let nukeT = -1;
  if (scene) {
    nukeSphere = new THREE.Mesh(
      new THREE.SphereGeometry(1, 28, 18),
      new THREE.MeshBasicMaterial({ color: 0xfff2d8, transparent: true, opacity: 0, depthWrite: false, side: THREE.BackSide, toneMapped: false, blending: THREE.AdditiveBlending }),
    );
    nukeSphere.visible = false;
    nukeSphere.position.set(0, 1, 0);
    scene.add(nukeSphere);
    nukePillar = new THREE.Mesh(
      new THREE.CylinderGeometry(1.2, 2.4, 16, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, blending: THREE.AdditiveBlending }),
    );
    nukePillar.visible = false;
    nukePillar.position.set(0, 8, 0);
    scene.add(nukePillar);
  }

  let primed = false;
  const seenClouds = new Set();
  const emberAcc = new Map();

  function lightAt(x, y, z) {
    const e = env.sample(x, y, z, 8);
    P.setEnv(e.sun, e.sky, e.ground, e.lamp);
    return e;
  }

  function burst(x, y, z, count, kind, color, speed, size, life) {
    const n = Math.max(1, Math.round(count * getScale()));
    const [r, g, b] = color;
    for (let i = 0; i < n; i++) {
      const a = rand() * TAU;
      const v = speed * (0.3 + rand() * 0.9);
      P.emit(kind, x, y + rand() * 0.3, z,
        Math.cos(a) * v, 0.6 + rand() * 1.4, Math.sin(a) * v,
        size * (0.7 + rand() * 0.6), 2.2, life * (0.7 + rand() * 0.6),
        r, g, b, 0.9, 0);
    }
  }

  function ring(x, y, z, fromR, toR, dur, color) {
    const slot = rings.find((r) => !r.active) || rings[0];
    slot.active = true;
    slot.t = 0;
    slot.dur = dur;
    slot.from = fromR;
    slot.to = toR;
    slot.mesh.visible = true;
    slot.mesh.position.set(x, y + 0.06, z);
    slot.mesh.material.color.setHex(color);
    slot.mesh.scale.setScalar(fromR);
  }

  function cloudEdge(c) {
    if (!scene) return null;
    let m = cloudEdges.get(c.id);
    if (!m) {
      edgeGeo ||= (() => {
        const g = new THREE.RingGeometry(3.3, 3.5, 40);
        g.rotateX(-Math.PI / 2);
        return g;
      })();
      m = new THREE.Mesh(edgeGeo, new THREE.MeshBasicMaterial({
        color: 0x9a8a4a, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      }));
      m.renderOrder = 5;
      scene.add(m);
      cloudEdges.set(c.id, m);
    }
    m.position.set(c.x, c.y + 0.07, c.z);
    m.visible = true;
    return m;
  }

  return {
    /** One decoded zombie cue {code, entity, by, x, y, z, value}. */
    onCue(cue) {
      if (!cue) return;
      const name = ZOMBIE_CUES[cue.code] || '';
      const { x, y, z } = cue;
      switch (name) {
        case 'grave_warn':
          lightAt(x, y, z);
          burst(x, y, z, 14, KIND.DUST, [0.45, 0.37, 0.26], 0.8, 0.3, 2); // the grave dirt hangs 2 s
          ring(x, y, z, 4.5, 0.6, 0.9, 0xd8c49a);
          break;
        case 'slam_warn':
          lightAt(x, y, z);
          ring(x, y, z, 4.5, 0.4, 0.9, 0xff9a5a);
          break;
        case 'slam':
          lightAt(x, y, z);
          burst(x, y, z, 18, KIND.CHIP, [0.5, 0.42, 0.3], 1.6, 0.16, 0.6);
          break;
        case 'cryo':
          lightAt(x, y, z);
          ring(x, y, z, 0.3, 4, 0.4, 0xbfe0ff);
          burst(x, y, z, 10, KIND.HAZE, [0.62, 0.78, 1], 0.5, 0.5, 0.5);
          break;
        case 'hydra_hit':
          lightAt(x, y, z);
          blasts.frag(x, y + 0.4, z);
          break;
        case 'zhit':
          lightAt(x, y, z);
          burst(x, y + 1, z, 4, KIND.DUST, [0.4, 0.32, 0.22], 0.5, 0.22, 0.4);
          break;
        case 'zkill':
          lightAt(x, y + 0.8, z);
          burst(x, y, z, 10, KIND.DUST, [0.42, 0.34, 0.24], 0.7, 0.3, 0.6);
          if (cue.value) blasts.frag(x, y + 0.8, z); // headshot kills earn the blast
          break;
        case 'nuke':
          nukeT = 0;
          if (nukeSphere) nukeSphere.visible = true;
          if (nukePillar) nukePillar.visible = true;
          if (deps.screenFlash) {
            if (deps.reducedFlash?.()) deps.screenFlash(0.3, 0.9);
            else deps.screenFlash(1, 0.9);
          }
          break;
        default:
          break;
      }
    },

    /**
     * @param {number} dt @param {number} serverTime match time ms (cloud expiry)
     */
    update(dt, serverTime = 0) {
      for (const r of rings) {
        if (!r.active) continue;
        r.t += dt;
        const k = r.t / r.dur;
        if (k >= 1) {
          r.active = false;
          r.mesh.visible = false;
          continue;
        }
        const eased = 1 - (1 - k) * (1 - k);
        r.mesh.scale.setScalar(r.from + (r.to - r.from) * eased);
        r.mesh.material.opacity = 0.75 * (1 - k * k);
      }
      if (nukeT >= 0) {
        nukeT += dt;
        if (nukeSphere) {
          const k = Math.min(1, nukeT / 1.2);
          nukeSphere.scale.setScalar(Math.max(0.01, 34 * (1 - Math.pow(1 - k, 2))));
          nukeSphere.material.opacity = 0.5 * (1 - k);
          if (k >= 1) nukeSphere.visible = false;
        }
        if (nukePillar) {
          const k = Math.min(1, nukeT / 1.5);
          nukePillar.material.opacity = 0.55 * (1 - k);
          if (k >= 1) nukePillar.visible = false;
        }
        if (nukeT >= 1.5) nukeT = -1;
      }
      // Bloater clouds: one prepopp on first observed start (never for a late join's
      // already-standing cloud), a persistent hazard edge until expiry.
      const clouds = deps.getClouds?.() || [];
      const nowIds = new Set();
      for (const c of clouds) {
        nowIds.add(c.id);
        const edge = cloudEdge(c);
        if (edge) edge.visible = serverTime < c.until;
        if (!seenClouds.has(c.id)) {
          seenClouds.add(c.id);
          if (primed) {
            lightAt(c.x, c.y, c.z);
            blasts.smokePop(c.x, c.y, c.z);
          }
        }
      }
      // Hellfire embers: the snapshot's burn bit (flags & 4) sheds sparks off the actor,
      // throttled per actor to ≤6/s so a burning horde cannot starve the shared pool.
      const burning = deps.getEnemies?.() || [];
      const liveBurn = new Set();
      for (const e of burning) {
        if (!(e.flags & 4)) continue;
        liveBurn.add(e.id);
        const acc = (emberAcc.get(e.id) || 0) + dt;
        if (acc >= 1 / 6) {
          emberAcc.set(e.id, Math.min(acc - 1 / 6, 1 / 6));
          const a = rand() * TAU;
          P.emit(KIND.EMBER, e.x + (rand() - 0.5) * 0.7, e.y + 0.9, e.z + (rand() - 0.5) * 0.7,
            Math.cos(a) * 0.4, 1.2 + rand(), Math.sin(a) * 0.4,
            0.12, 2.2, 0.5 + rand() * 0.4, 1, 0.55, 0.15, 0.9, 0);
        } else {
          emberAcc.set(e.id, acc);
        }
      }
      for (const id of [...emberAcc.keys()]) if (!liveBurn.has(id)) emberAcc.delete(id);
      primed = true;
      for (const id of [...seenClouds]) {
        if (!nowIds.has(id)) {
          seenClouds.delete(id);
          const m = cloudEdges.get(id);
          if (m) m.visible = false;
        }
      }
    },

    clear() {
      for (const r of rings) {
        r.active = false;
        r.mesh.visible = false;
      }
      for (const m of cloudEdges.values()) m.visible = false;
      seenClouds.clear();
      primed = false;
      nukeT = -1;
      if (nukeSphere) nukeSphere.visible = false;
      if (nukePillar) nukePillar.visible = false;
    },

    dispose() {
      this.clear();
      for (const r of rings) {
        r.mesh.removeFromParent();
        r.mesh.material.dispose();
      }
      ringGeo.dispose();
      for (const m of cloudEdges.values()) {
        m.removeFromParent();
        m.material.dispose();
      }
      cloudEdges.clear();
      edgeGeo?.dispose();
      nukeSphere?.geometry.dispose();
      nukeSphere?.material.dispose();
      nukePillar?.geometry.dispose();
      nukePillar?.material.dispose();
    },

    _dev: { rings, cloudEdges, get nukeT() { return nukeT; } },
  };
}
