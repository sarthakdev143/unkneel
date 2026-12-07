// The revolver's empties. The ejector stroke of the reload punches six fired
// cases out of the swung-out cylinder: they slide out of their chambers along
// the cylinder axis and fall away tumbling, out of the frame within a quarter
// of a second. One instanced mesh (one draw call), posed in closed form from
// the time since the stroke; the cylinder's frame is taken once, at the
// stroke, so the cases do not follow the gun afterwards. While the chambers
// are empty their open mouths show on the cylinder's rear face (one more mesh,
// drawn in place of the case heads).

import * as THREE from 'three';
import { hash2, hashToUnit } from '../../../shared/math.js';
import { frame, frameCopy } from './mathx.js';

const COUNT = 6;
/**
 * Seconds after which every case is far below the frame and the mesh is hidden. The speed loader
 * comes into the hand only after this (reloadsHand.js): the two are never drawn together.
 */
export const CASES_GONE = 0.3;
const GONE = CASES_GONE;
const GRAVITY = 9.81;

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _spin = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _down = new THREE.Vector3();
const _zAxis = new THREE.Vector3();
const _v = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);

/**
 * A fired straight-walled case: head at the origin facing +Z, mouth toward -Z.
 * Built ring by ring so the rim, the wall and the mouth keep crisp edges.
 */
function caseGeometry(length, radius) {
  const rim = radius * 1.12;
  const inner = radius * 0.9;
  // radius, z along the case (0 = head face, negative toward the mouth)
  const profile = [
    [0, 0, rim * 0.96, 0],
    [rim * 0.96, 0, rim, -0.0003],
    [rim, -0.0003, rim, -0.0013],
    [rim, -0.0013, radius, -0.0018],
    [radius, -0.0018, radius, -length],
    [radius, -length, inner, -length],
    [inner, -length, inner, -length * 0.35],
    [inner, -length * 0.35, 0, -length * 0.35],
  ];
  const segs = 14;
  const pos = [];
  const nor = [];
  const idx = [];
  for (const [r0, z0, r1, z1] of profile) {
    // Outward normal of the segment in the (radius, z) half-plane.
    let nr = -(z1 - z0);
    let nz = r1 - r0;
    const l = Math.hypot(nr, nz) || 1;
    nr /= l;
    nz /= l;
    const base = pos.length / 3;
    for (let k = 0; k <= segs; k++) {
      const a = (k / segs) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pos.push(c * r0, s * r0, z0, c * r1, s * r1, z1);
      nor.push(c * nr, s * nr, nz, c * nr, s * nr, nz);
    }
    for (let k = 0; k < segs; k++) {
      const i = base + k * 2;
      idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** The six empty chamber mouths on the rear face of the cylinder: a dark bore inside a worn chamfer. */
function boreGeometry(layout, radius) {
  const segs = 18;
  const pos = [];
  const col = [];
  const nor = [];
  const idx = [];
  // radius factor, depth (toward the muzzle), brightness: chamfer lip, shadowed wall, black depth.
  const rings = [
    [1.08, 0, 0.55],
    [0.98, 0.0005, 0.2],
    [0.94, 0.003, 0.03],
    [0, 0.003, 0.01],
  ];
  for (let i = 0; i < COUNT; i++) {
    const a = layout.first + (i * Math.PI) / 3;
    const cx = Math.cos(a) * layout.ring;
    const cy = Math.sin(a) * layout.ring;
    const base = pos.length / 3;
    for (const [f, depth, shade] of rings) {
      for (let k = 0; k < segs; k++) {
        const th = (k / segs) * Math.PI * 2;
        pos.push(cx + Math.cos(th) * radius * f, cy + Math.sin(th) * radius * f, -depth);
        // Lit like the flat face it is cut into; the colour carries the depth.
        nor.push(0, 0, 1);
        col.push(shade, shade, shade * 1.04);
      }
    }
    for (let r = 0; r + 1 < rings.length; r++) {
      for (let k = 0; k < segs; k++) {
        const k1 = (k + 1) % segs;
        const p = base + r * segs;
        const q = p + segs;
        idx.push(p + k, p + k1, q + k1, p + k, q + k1, q + k);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/**
 * Where the chambers are, read off the cylinder's own case-head mesh so the
 * empties leave exactly where the heads were: ring radius, head radius, the z
 * of the rear face and the angle of the first chamber.
 */
function chamberLayout(heads, cylinderMesh) {
  const out = { ring: 0.0138, head: 0.0066, z: 0.0428, face: 0.0415, first: Math.PI / 2, length: 0.0326 };
  const box = heads?.geometry?.boundingBox || (heads?.geometry?.computeBoundingBox?.(), heads?.geometry?.boundingBox);
  if (box && Number.isFinite(box.max.x) && box.max.y > 0.004) {
    // Six chambers 60° apart: on the axis that has one, the extent is ring + head; on the other, ring·cos30° + head.
    const hi = Math.max(box.max.x, box.max.y);
    const lo = Math.min(box.max.x, box.max.y);
    const ring = (hi - lo) / (1 - Math.cos(Math.PI / 6));
    if (ring > 0.005 && ring < hi) {
      out.ring = ring;
      out.head = hi - ring;
      out.first = box.max.y >= box.max.x ? Math.PI / 2 : 0;
    }
    out.z = box.max.z;
  }
  const body = cylinderMesh?.geometry?.boundingBox || (cylinderMesh?.geometry?.computeBoundingBox?.(), cylinderMesh?.geometry?.boundingBox);
  if (body && Number.isFinite(body.max.z)) {
    out.length = Math.min(0.036, Math.max(0.02, (body.max.z - body.min.z) * 0.8));
    out.face = body.max.z;
  }
  return out;
}

/**
 * @param {any} ctx
 * @param {THREE.Object3D} parent the rig (camera space)
 */
export function createSpentCases(ctx, parent) {
  /** @type {THREE.InstancedMesh|null} */
  let mesh = null;
  /** @type {THREE.Mesh|null} */
  let bores = null;
  let ownMaterial = null;
  let layout = null;
  const base = frame();
  let latched = false;
  /** The mesh's own compile: it settles when its programs are linked (the empties have their own brass). */
  /** @type {Promise<void>|null} */
  let ready = null;

  function build(w) {
    const cyl = w.parts.cylinder;
    const heads = w.cylinderRounds[0] || null;
    // (The rig keeps the cylinder body for this: its mesh may be drawn merged with the frame's.)
    const body = cyl ? w.cylinderBody || cyl.children.find((c) => c.isMesh && !c.name.includes('brass')) || null : null;
    layout = chamberLayout(heads, body);
    let material = null;
    try {
      material = ctx?.materials?.getFinish?.('brass', { wear: 0.45 }) || null;
    } catch (err) {
      ctx?.debug?.reportError?.('viewmodel', err);
    }
    if (!material) {
      ownMaterial = new THREE.MeshStandardMaterial({ color: 0xb5924c, roughness: 0.32, metalness: 1 });
      material = ownMaterial;
    }
    mesh = new THREE.InstancedMesh(caseGeometry(layout.length, layout.head / 1.12), material, COUNT);
    mesh.name = 'viewmodel-spent-cases';
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.visible = false;
    parent.add(mesh);
    const pending = [];
    const pre = ctx?.engine?.precompile?.(mesh);
    if (pre && typeof pre.then === 'function') pending.push(Promise.resolve(pre).catch(() => {}));
    if (cyl && body) {
      // Steel seen into: rough, unreflective, a hair proud of the face it is cut into.
      bores = new THREE.Mesh(boreGeometry(layout, layout.head / 1.12), new THREE.MeshStandardMaterial({ color: 0x8a8d91, roughness: 0.7, metalness: 0.4, vertexColors: true }));
      bores.name = 'viewmodel-chamber-mouths';
      bores.position.z = layout.face + 0.00012;
      bores.castShadow = false;
      bores.receiveShadow = false;
      bores.visible = false;
      cyl.add(bores);
      const bpre = ctx?.engine?.precompile?.(bores);
      if (bpre && typeof bpre.then === 'function') pending.push(Promise.resolve(bpre).catch(() => {}));
    }
    ready = Promise.all(pending).then(() => {});
    return ready;
  }

  return {
    /**
     * Build the mesh ahead of its first use (on spawn with a revolver). Its promise settles when its
     * programs are linked, so that a replay that throws empties never links one on a frame of itself.
     */
    prepare(w) {
      if (!mesh && w && w.parts.cylinder) return build(w);
      return ready || null;
    },
    /** Show the open mouths of the empty chambers (the rig hides the case heads meanwhile). */
    setEmpty(w, empty) {
      if (empty && !mesh && w && w.parts.cylinder) build(w);
      if (bores) bores.visible = empty;
    },
    /**
     * @param {number} t seconds since the ejector stroke, negative when no cases are in the air
     * @param {any} w the weapon rig
     * @param {import('./mathx.js').Frame} cylinder the cylinder's frame now (camera space)
     * @param {number} pitch view pitch in radians (which way is down in camera space)
     */
    update(t, w, cylinder, pitch) {
      if (t < 0 || t > GONE || !w || !w.parts.cylinder) {
        latched = false;
        if (mesh) mesh.visible = false;
        return;
      }
      if (!mesh) build(w);
      if (!latched) {
        frameCopy(base, cylinder);
        latched = true;
      }
      const L = layout.length;
      _zAxis.set(0, 0, 1).applyQuaternion(base.q);
      _down.set(0, -Math.cos(pitch), Math.sin(pitch));
      const along = GRAVITY * Math.max(0, _down.dot(_zAxis));
      for (let i = 0; i < COUNT; i++) {
        const r1 = hashToUnit(hash2(i, 11));
        const r2 = hashToUnit(hash2(i, 23)) * 2 - 1;
        const r3 = hashToUnit(hash2(i, 37)) * 2 - 1;
        // The ejector star shoves them all at once; friction lets each go a little differently.
        const v0 = 0.9 + 0.7 * r1;
        const delay = 0.012 * (i % 3);
        const u = Math.max(0, t - delay);
        // Clear of the chamber once it has slid its own length along the axis.
        const clear = along > 0.01 ? (-v0 + Math.sqrt(v0 * v0 + 2 * along * L)) / along : L / v0;
        const a = layout.first + (i * Math.PI) / 3;
        _p.set(Math.cos(a) * layout.ring, Math.sin(a) * layout.ring, layout.z).applyQuaternion(base.q).add(base.p);
        _q.copy(base.q);
        if (u <= clear) {
          _p.addScaledVector(_zAxis, v0 * u + 0.5 * along * u * u);
        } else {
          const f = u - clear;
          const exit = v0 + along * clear;
          _p.addScaledVector(_zAxis, L + exit * f);
          // Free of the cylinder: a nudge sideways, the whole of gravity, and a tumble.
          _v.set(r2 * 0.22, r3 * 0.12, 0).applyQuaternion(base.q);
          _p.addScaledVector(_v, f);
          _p.addScaledVector(_down, 0.5 * GRAVITY * f * f);
          // It turns about its own middle, not about its head.
          _v.set(0, 0, -L / 2).applyQuaternion(_q);
          _p.add(_v);
          _axis.set(Math.cos(a + r2), Math.sin(a + r2), 0.3 * r3).normalize();
          _q.multiply(_spin.setFromAxisAngle(_axis, (9 + 9 * r1) * f));
          _v.set(0, 0, L / 2).applyQuaternion(_q);
          _p.add(_v);
        }
        _m.compose(_p, _q, _one);
        mesh.setMatrixAt(i, _m);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = true;
    },
    dispose() {
      if (mesh) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
        mesh.dispose();
      }
      if (bores) {
        bores.removeFromParent();
        bores.geometry.dispose();
        bores.material.dispose();
      }
      ownMaterial?.dispose();
      mesh = null;
      bores = null;
    },
  };
}
