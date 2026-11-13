// Ejected casings: small lit brass (and red 12 gauge hulls) that tumble out of
// the port, bounce off whatever the collision world puts in their way and come
// to rest on the ground for a few seconds. Two instanced meshes, pooled.

import * as THREE from 'three';
import { RAY } from '../../../shared/constants.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { rand, randRange, randSigned } from './rng.js';

const REC = 20;
const G = 9.81;
const REST_SECONDS = 7;
const SHRINK_SECONDS = 0.4;
const RESTITUTION = 0.42;
const FRICTION = 0.68;
const MAX_BOUNCES = 6;
/** Casing radius and length in metres, a little over life size so they read at arm's length. */
const TYPES = {
  rifle: { radius: 0.0058, length: 0.054 },
  pistol: { radius: 0.0062, length: 0.024 },
  shotgun: { radius: 0.0105, length: 0.07 },
};

/** Bottleneck rifle case, axis along Y, centred, unit radius and length. */
function brassGeometry() {
  const profile = [[0, 0], [0.92, 0], [1, 0.015], [1, 0.05], [0.86, 0.06], [0.86, 0.09], [1, 0.11], [0.97, 0.7], [0.78, 0.8], [0.76, 1], [0.6, 1]];
  const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y - 0.5)), 10);
  geometry.computeVertexNormals();
  return geometry;
}

/** 12 gauge shell: brass head, coloured hull, crimped mouth. Vertex colours carry the two materials. */
function hullGeometry() {
  const profile = [[0, 0], [0.96, 0], [1.06, 0.012], [1.06, 0.035], [1, 0.045], [1, 0.26], [0.985, 0.262], [0.985, 0.95], [0.9, 1], [0.5, 0.985]];
  const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y - 0.5)), 12);
  geometry.computeVertexNormals();
  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const brass = new THREE.Color(0xb08d3c);
  const hull = new THREE.Color(0x7a1712);
  for (let i = 0; i < pos.count; i++) {
    const c = pos.getY(i) < -0.239 ? brass : hull;
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function createPool(ctx, geometry, material, capacity, name) {
  // px py pz, vx vy vz, quat xyzw, axis xyz, spin, age, life, state, radius, length, bounces
  const S = new Float32Array(capacity * REC);
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = name;
  mesh.count = 0;
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const hit = createRayHit();
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const dq = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const axis = new THREE.Vector3();
  let count = 0;
  let limit = capacity;
  let dirty = false;

  function write(i) {
    const o = i * REC;
    const left = S[o + 15] - S[o + 14];
    const k = left < SHRINK_SECONDS ? Math.max(left / SHRINK_SECONDS, 0.001) : 1;
    p.set(S[o], S[o + 1], S[o + 2]);
    q.set(S[o + 6], S[o + 7], S[o + 8], S[o + 9]);
    s.set(S[o + 17] * k, S[o + 18] * k, S[o + 17] * k);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    dirty = true;
  }

  /** Lay the casing down on the ground it hit, pointing any way round. */
  function rest(o, groundY) {
    S[o + 3] = S[o + 4] = S[o + 5] = 0;
    S[o + 16] = 1;
    S[o + 1] = groundY + S[o + 17];
    axis.set(1, 0, 0);
    q.setFromAxisAngle(axis, Math.PI / 2);
    axis.set(0, 1, 0);
    dq.setFromAxisAngle(axis, rand() * Math.PI * 2);
    q.premultiply(dq);
    S[o + 6] = q.x;
    S[o + 7] = q.y;
    S[o + 8] = q.z;
    S[o + 9] = q.w;
    // From now on it only waits to be collected.
    S[o + 14] = Math.max(S[o + 14], S[o + 15] - REST_SECONDS);
  }

  return {
    mesh,
    get count() {
      return count;
    },
    setLimit(n) {
      limit = Math.max(4, Math.min(capacity, n | 0));
    },

    spawn(x, y, z, vx, vy, vz, type) {
      let i = count;
      if (count >= limit) {
        // Recycle the casing closest to the end of its life.
        i = 0;
        let best = Infinity;
        for (let k = 0; k < count; k++) {
          const left = S[k * REC + 15] - S[k * REC + 14];
          if (left < best) {
            best = left;
            i = k;
          }
        }
      } else {
        count++;
      }
      const o = i * REC;
      S[o] = x;
      S[o + 1] = y;
      S[o + 2] = z;
      S[o + 3] = vx;
      S[o + 4] = vy;
      S[o + 5] = vz;
      axis.set(randSigned(), randSigned(), randSigned());
      if (axis.lengthSq() < 1e-4) axis.set(1, 0, 0);
      axis.normalize();
      q.setFromAxisAngle(axis, rand() * 6.28);
      S[o + 6] = q.x;
      S[o + 7] = q.y;
      S[o + 8] = q.z;
      S[o + 9] = q.w;
      axis.set(randSigned(), randSigned() * 0.4, randSigned()).normalize();
      S[o + 10] = axis.x;
      S[o + 11] = axis.y;
      S[o + 12] = axis.z;
      S[o + 13] = randRange(18, 42);
      S[o + 14] = 0;
      S[o + 15] = REST_SECONDS + 3;
      S[o + 16] = 0;
      S[o + 17] = type.radius;
      S[o + 18] = type.length;
      S[o + 19] = 0;
      mesh.count = count;
      mesh.visible = true;
      write(i);
    },

    update(dt) {
      const world = ctx.world;
      const floor = ctx.mapDef ? ctx.mapDef.bounds.min[1] - 6 : -1e3;
      let i = 0;
      while (i < count) {
        const o = i * REC;
        const age = S[o + 14] + dt;
        S[o + 14] = age;
        if (age >= S[o + 15] || S[o + 1] < floor) {
          count--;
          if (i !== count) {
            for (let k = 0; k < REC; k++) S[o + k] = S[count * REC + k];
            write(i);
          }
          dirty = true;
          continue;
        }
        if (S[o + 16] === 0) {
          let vx = S[o + 3];
          let vy = S[o + 4] - G * dt;
          let vz = S[o + 5];
          const speed = Math.hypot(vx, vy, vz);
          const step = speed * dt;
          const radius = S[o + 17];
          let moved = false;
          if (world && step > 1e-5) {
            const inv = 1 / speed;
            if (world.raycast(S[o], S[o + 1], S[o + 2], vx * inv, vy * inv, vz * inv, step + radius, RAY.OBJECT, hit)) {
              const vn = vx * hit.nx + vy * hit.ny + vz * hit.nz;
              // Reflect, lose energy, scrub along the surface.
              vx = (vx - (1 + RESTITUTION) * vn * hit.nx) * FRICTION;
              vy = (vy - (1 + RESTITUTION) * vn * hit.ny) * (hit.ny > 0.5 ? 1 : FRICTION);
              vz = (vz - (1 + RESTITUTION) * vn * hit.nz) * FRICTION;
              S[o] = hit.x + hit.nx * radius;
              S[o + 1] = hit.y + hit.ny * radius;
              S[o + 2] = hit.z + hit.nz * radius;
              S[o + 13] = randRange(8, 30) * (rand() < 0.5 ? -1 : 1);
              axis.set(randSigned(), randSigned() * 0.3, randSigned()).normalize();
              S[o + 10] = axis.x;
              S[o + 11] = axis.y;
              S[o + 12] = axis.z;
              S[o + 19] += 1;
              moved = true;
              if (hit.ny > 0.7 && (Math.hypot(vx, vy, vz) < 0.9 || S[o + 19] >= MAX_BOUNCES)) rest(o, hit.y);
            }
          }
          if (S[o + 16] === 0) {
            if (!moved) {
              S[o] += vx * dt;
              S[o + 1] += vy * dt;
              S[o + 2] += vz * dt;
            }
            S[o + 3] = vx;
            S[o + 4] = vy;
            S[o + 5] = vz;
            axis.set(S[o + 10], S[o + 11], S[o + 12]);
            dq.setFromAxisAngle(axis, S[o + 13] * dt);
            q.set(S[o + 6], S[o + 7], S[o + 8], S[o + 9]).premultiply(dq);
            S[o + 6] = q.x;
            S[o + 7] = q.y;
            S[o + 8] = q.z;
            S[o + 9] = q.w;
          }
          write(i);
        } else if (S[o + 15] - age < SHRINK_SECONDS) {
          write(i);
        }
        i++;
      }
      if (dirty) {
        dirty = false;
        mesh.count = count;
        mesh.visible = count > 0;
        mesh.instanceMatrix.needsUpdate = true;
      }
    },

    clear() {
      count = 0;
      mesh.count = 0;
      mesh.visible = false;
    },
  };
}

/**
 * @param {any} ctx @param {number} capacity brass casings preallocated (shotgun hulls get a third of it)
 */
export function createShells(ctx, capacity) {
  const brassMaterial = new THREE.MeshStandardMaterial({ name: 'fx-casing-brass', color: 0xb08d3c, metalness: 1, roughness: 0.34 });
  const hullMaterial = new THREE.MeshStandardMaterial({ name: 'fx-casing-hull', vertexColors: true, metalness: 0.15, roughness: 0.5 });
  const brassGeo = brassGeometry();
  const hullGeo = hullGeometry();
  const brass = createPool(ctx, brassGeo, brassMaterial, capacity, 'fx-casings');
  const hulls = createPool(ctx, hullGeo, hullMaterial, Math.max(8, Math.ceil(capacity / 3)), 'fx-hulls');

  return {
    meshes: [brass.mesh, hulls.mesh],
    get count() {
      return brass.count + hulls.count;
    },

    setLimit(n) {
      brass.setLimit(n);
      hulls.setLimit(Math.ceil(n / 3));
    },

    /**
     * @param {number} dx unit direction the casing leaves along
     * @param {'rifle'|'pistol'|'shotgun'} shellType
     */
    spawn(x, y, z, dx, dy, dz, shellType) {
      const type = TYPES[shellType];
      if (!type) return;
      const speed = shellType === 'shotgun' ? randRange(1.5, 2.3) : randRange(2.2, 3.4);
      const vx = dx * speed + randSigned() * 0.35;
      const vy = dy * speed + randRange(1.1, 2);
      const vz = dz * speed + randSigned() * 0.35;
      (shellType === 'shotgun' ? hulls : brass).spawn(x, y, z, vx, vy, vz, type);
    },

    update(dt) {
      brass.update(dt);
      hulls.update(dt);
    },

    clear() {
      brass.clear();
      hulls.clear();
    },

    dispose() {
      for (const mesh of [brass.mesh, hulls.mesh]) mesh.removeFromParent();
      brassGeo.dispose();
      hullGeo.dispose();
      brassMaterial.dispose();
      hullMaterial.dispose();
      brass.mesh.dispose();
      hulls.mesh.dispose();
    },
  };
}
