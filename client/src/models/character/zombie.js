// The Graveyard dead (playbook M13): six anatomical rigs on the shared human skeleton
// (rig.js, 24 bones, 1.80 m bind), one skinned draw per actor. Geometry is built once per
// kind/LOD and shared by every actor of that kind; the texture is one painted atlas (1024² on
// High/Ultra, 512² otherwise) with six 3×2 islands — skin, cloth, wound and leather/iron per
// kind — baked from makeRng(hashString('graveyard:v1')) so every load paints the same corpse.
// Height becomes tangent normals by central differences clamped to the island; roughness and
// metalness ride the G/B channels of one linear ORM texture, sRGB on the albedo only.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { B, BONE_COUNT, BONE_NAMES, BONE_PARENT, BIND, REST } from './rig.js';
import { createBlobShadow } from './blobShadow.js';
import { hashString, makeRng } from '../../materials/texkit/rng.js';

export const ZOMBIE_KINDS = Object.freeze(['shambler', 'sprinter', 'bloater', 'phantom', 'screamer', 'undertaker']);

/** Island sub-rects in UV space (origin bottom-left): skin, cloth, wound, leather/iron. */
const REGIONS = {
  skin: [0, 0.5, 0.5, 0.5],
  cloth: [0.5, 0.5, 0.5, 0.5],
  wound: [0, 0, 0.5, 0.5],
  detail: [0.5, 0, 0.5, 0.5],
};

const KIND_TINT = {
  shambler: { skin: '#8a927b', cloth: '#4c4a3f', wound: '#5d2f22', detail: '#3a3128' },
  sprinter: { skin: '#7e8a76', cloth: '#43483e', wound: '#4a2b26', detail: '#33302a' },
  bloater: { skin: '#93a07e', cloth: '#565040', wound: '#6e3a26', detail: '#40382c' },
  phantom: { skin: '#6f7a6e', cloth: '#26282c', wound: '#3c3230', detail: '#1d1f22' },
  screamer: { skin: '#87917c', cloth: '#4a463c', wound: '#55291f', detail: '#38322a' },
  undertaker: { skin: '#7d8771', cloth: '#2e2c28', wound: '#4c2a20', detail: '#5d5a52' },
};

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

/** Paint one island rect (UV rect → canvas rect, flipY aware) with mottled region paint. */
function paintRegion(ctx, hctx, octx, rect, base, opts, rng, S) {
  const [u, v, w, h] = rect;
  const x = Math.round(u * S);
  const y = Math.round((1 - v - h) * S);
  const rw = Math.round(w * S);
  const rh = Math.round(h * S);
  ctx.fillStyle = base;
  ctx.fillRect(x, y, rw, rh);
  hctx.fillStyle = opts.heightBase;
  hctx.fillRect(x, y, rw, rh);
  octx.fillStyle = opts.orm;
  octx.fillRect(x, y, rw, rh);
  // Broad low-frequency mottling.
  for (let i = 0; i < 90; i++) {
    const bx = x + rng() * rw;
    const by = y + rng() * rh;
    const br = 4 + rng() * rw * 0.09;
    ctx.fillStyle = rng() < 0.5 ? opts.mottleA : opts.mottleB;
    ctx.globalAlpha = 0.16 + rng() * 0.2;
    ctx.beginPath();
    ctx.ellipse(bx, by, br, br * (0.5 + rng() * 0.7), rng() * 3, 0, 7);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Fine pores / fibre grain.
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = rng() < 0.5 ? opts.mottleA : opts.mottleB;
    ctx.globalAlpha = 0.1 + rng() * 0.16;
    ctx.fillRect(x + rng() * rw, y + rng() * rh, 1 + rng() * 2, 1 + rng() * 2);
  }
  ctx.globalAlpha = 1;
  if (opts.wounds) {
    const n = 3 + rng.int(4);
    for (let i = 0; i < n; i++) {
      const wx = x + rw * (0.2 + rng() * 0.6);
      const wy = y + rh * (0.2 + rng() * 0.6);
      const wr = rw * (0.05 + rng() * 0.08);
      // Raised scab lip, darker recessed cut, small damp fresh centre.
      hctx.strokeStyle = '#b8b8b8';
      hctx.lineWidth = Math.max(1, wr * 0.18);
      hctx.beginPath();
      hctx.ellipse(wx, wy, wr, wr * 0.7, rng(), 0, 7);
      hctx.stroke();
      hctx.fillStyle = '#383838';
      hctx.beginPath();
      hctx.ellipse(wx, wy, wr * 0.8, wr * 0.55, rng(), 0, 7);
      hctx.fill();
      ctx.fillStyle = '#2a140c';
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.ellipse(wx, wy, wr * 0.82, wr * 0.56, rng(), 0, 7);
      ctx.fill();
      ctx.fillStyle = '#7a2e18';
      ctx.globalAlpha = 0.8;
      ctx.beginPath();
      ctx.ellipse(wx, wy, wr * 0.3, wr * 0.2, rng(), 0, 7);
      ctx.fill();
      ctx.globalAlpha = 1;
      // Wet patch in the ORM roughness channel on some wounds.
      if (rng() < 0.6) {
        octx.fillStyle = '#402000';
        octx.beginPath();
        octx.ellipse(wx, wy, wr * 0.5, wr * 0.35, 0, 0, 7);
        octx.fill();
      }
    }
  }
}

function heightToNormal(hcanvas, size, strength = 2.2) {
  const out = canvas(size);
  const octx = out.getContext('2d');
  const hctx = hcanvas.getContext('2d');
  const src = hctx.getImageData(0, 0, size, size).data;
  const img = octx.createImageData(size, size);
  const cell = size / 3;
  const heightAt = (x, y) => src[(y * size + x) * 4] / 255;
  for (let y = 0; y < size; y++) {
    const iy = Math.floor(y / cell) * cell;
    for (let x = 0; x < size; x++) {
      const ix = Math.floor(x / cell) * cell;
      const xl = Math.max(ix, x - 1);
      const xr = Math.min(ix + cell - 1, x + 1);
      const yu = Math.max(iy, y - 1);
      const yd = Math.min(iy + cell - 1, y + 1);
      const dx = (heightAt(xr, y) - heightAt(xl, y)) * strength;
      const dy = (heightAt(x, yd) - heightAt(x, yu)) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      img.data[o] = (-dx * inv * 0.5 + 0.5) * 255;
      img.data[o + 1] = (dy * inv * 0.5 + 0.5) * 255;
      img.data[o + 2] = inv * 255;
      img.data[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

/** The scene's shared atlas: { map, normalMap, orm } textures, or null without a canvas. */
export function zombieAtlas(high) {
  if (typeof document === 'undefined') return null;
  const size = high ? 1024 : 512;
  const albedo = canvas(size);
  const height = canvas(size);
  const orm = canvas(size);
  const actx = albedo.getContext('2d');
  const hctx = height.getContext('2d');
  const octx = orm.getContext('2d');
  actx.fillStyle = '#666';
  actx.fillRect(0, 0, size, size);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, size, size);
  octx.fillStyle = '#0ac300';
  octx.fillRect(0, 0, size, size);
  const rng = makeRng(hashString('graveyard:v1'));
  const cell = size / 3;
  ZOMBIE_KINDS.forEach((kind, i) => {
    const ox = (i % 3) * cell;
    const oy = Math.floor(i / 3) * cell;
    const tint = KIND_TINT[kind];
    const local = (rect) => [rect[0] / 3 + (i % 3) / 3, rect[1] / 2 + (1 - Math.floor(i / 3)) / 2 - 0, rect[2] / 3, rect[3] / 2];
    const shifted = (rect) => {
      const r = local(rect);
      // Canvas rows run top-down; island row 0 (shambler/sprinter/bloater) sits at v 0.5..1.
      return [r[0], rect[1] / 2 + (Math.floor(i / 3) === 0 ? 0.5 : 0), r[2], r[3]];
    };
    void oy;
    void ox;
    const skinOrm = `rgb(120,${Math.round((kind === 'bloater' ? 0.3 : 0.7) * 255)},0)`;
    paintRegion(actx, hctx, octx, shifted(REGIONS.skin), tint.skin, { heightBase: '#808080', orm: skinOrm, mottleA: '#6d7a63', mottleB: '#9aa78c', wounds: kind !== 'phantom' }, rng, size);
    paintRegion(actx, hctx, octx, shifted(REGIONS.cloth), tint.cloth, { heightBase: '#7a7a7a', orm: 'rgb(110,235,0)', mottleA: '#2e2d28', mottleB: '#6a6656', wounds: false }, rng, size);
    paintRegion(actx, hctx, octx, shifted(REGIONS.wound), tint.wound, { heightBase: '#6a6a6a', orm: 'rgb(90,215,10)', mottleA: '#3f1d12', mottleB: '#7d4630', wounds: true }, rng, size);
    const metal = kind === 'undertaker' ? 200 : 0;
    paintRegion(actx, hctx, octx, shifted(REGIONS.detail), tint.detail, { heightBase: '#8a8a8a', orm: `rgb(100,215,${metal})`, mottleA: '#24211c', mottleB: '#776f60', wounds: kind === 'undertaker' }, rng, size);
  });
  const normalC = heightToNormal(height, size);
  const mk = (c, srgb) => {
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };
  return { map: mk(albedo, true), normalMap: mk(normalC, false), orm: mk(orm, false) };
}

function islandRect(kind, region) {
  const i = ZOMBIE_KINDS.indexOf(kind);
  const r = REGIONS[region];
  return [r[0] / 3 + (i % 3) / 3, r[1] / 2 + (Math.floor(i / 3) === 0 ? 0.5 : 0), r[2] / 3, r[3] / 2];
}

/** Remap a geometry's UVs into one island sub-rect and bake a matrix into it. */
function place(geo, matrix, kind, region) {
  const [u, v, w, h] = islandRect(kind, region);
  const uv = geo.getAttribute('uv');
  if (uv) {
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u + uv.getX(i) * w, v + uv.getY(i) * h);
  }
  geo.applyMatrix4(matrix);
  return geo.index ? geo.toNonIndexed() : geo;
}

const M4 = (x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => {
  const m = new THREE.Matrix4()
    .makeRotationFromEuler(new THREE.Euler(rx, ry, rz))
    .multiply(new THREE.Matrix4().makeScale(sx, sy, sz))
    .setPosition(x, y, z);
  return m;
};

function skin(geo, boneA, boneB, t0, t1, y0, y1) {
  // Two-joint blend: weight slides boneA -> boneB between world heights t0..t1 along the part.
  const pos = geo.getAttribute('position');
  const n = pos.count;
  const idx = new Uint16Array(n * 4);
  const wgt = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const y = pos.getY(i);
    let k = (y - t0) / (t1 - t0);
    k = Math.max(0, Math.min(1, Number.isFinite(k) ? k : 0));
    idx[i * 4] = boneA;
    idx[i * 4 + 1] = boneB;
    wgt[i * 4] = 1 - k;
    wgt[i * 4 + 1] = k;
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wgt, 4));
  void n;
  void y0;
  void y1;
  return geo;
}

const bind = (bone) => [BIND[bone * 3], BIND[bone * 3 + 1], BIND[bone * 3 + 2]];

const geoCache = new Map();

/** One immutable merged geometry per kind/LOD (near: capsules/spheres; far: boxes only). */
export function zombieGeometry(kind, lod) {
  const key = `${kind}:${lod}`;
  if (geoCache.has(key)) return geoCache.get(key);
  const near = lod === 0;
  const thin = kind === 'sprinter' || kind === 'screamer' ? 0.82 : 1;
  const wide = kind === 'bloater' ? 1.22 : 1;
  const parts = [];
  const add = (geo, boneA, boneB, t0, t1) => parts.push(skin(geo, boneA, boneB, t0, t1));

  // Pelvis and the stacked spine (cloth), chest widest on the Bloater.
  add(place(new THREE.BoxGeometry(0.34 * wide, 0.24, 0.21), M4(0, 0.99, 0), kind, 'cloth'), B.PELVIS, B.PELVIS, 0, 1);
  add(place(new THREE.BoxGeometry(0.3 * wide, 0.2, 0.19), M4(0, 1.15, 0.012), kind, 'cloth'), B.SPINE1, B.SPINE2, 1.08, 1.22);
  add(place(new THREE.BoxGeometry(0.39 * wide * thin, 0.22, 0.23), M4(0, 1.31, 0.014), kind, 'cloth'), B.SPINE2, B.SPINE3, 1.22, 1.38);
  if (kind === 'bloater') {
    add(place(new THREE.SphereGeometry(0.21, near ? 12 : 6, near ? 9 : 5), M4(-0.02, 1.1, -0.13, 1, 1.15, 1), kind, 'wound'), B.SPINE1, B.SPINE2, 1.0, 1.2);
  }
  // Neck and head (skin); the Screamer carries a jutting jaw in the same stream.
  add(place(new THREE.CylinderGeometry(0.055, 0.07, 0.12, near ? 8 : 5), M4(0, 1.51, 0.012), kind, 'skin'), B.NECK, B.NECK, 0, 1);
  add(place(new THREE.BoxGeometry(0.2, 0.27, 0.22), M4(0, 1.67, -0.005), kind, 'skin'), B.HEAD, B.HEAD, 0, 1);
  if (kind === 'screamer') {
    add(place(new THREE.BoxGeometry(0.15, 0.09, 0.16), M4(0, 1.56, -0.07), kind, 'wound'), B.HEAD, B.HEAD, 0, 1);
  }
  if (kind === 'phantom') {
    // Tattered hood: a tapered open cone over the head, strips hanging from the forearms.
    add(place(new THREE.CylinderGeometry(0.13, 0.24, 0.34, near ? 10 : 6, 1, true), M4(0, 1.68, 0.01), kind, 'cloth'), B.HEAD, B.HEAD, 0, 1);
    add(place(new THREE.BoxGeometry(0.05, 0.3, 0.015), M4(-0.2, 0.95, -0.04, 1, 1, 1, 0, 0, 0.15), kind, 'cloth'), B.LOARM_L, B.LOARM_L, 0, 1);
    add(place(new THREE.BoxGeometry(0.05, 0.26, 0.015), M4(0.2, 0.98, -0.03, 1, 1, 1, 0, 0, -0.12), kind, 'cloth'), B.LOARM_R, B.LOARM_R, 0, 1);
  }

  for (const side of [-1, 1]) {
    const L = side < 0;
    const up = L ? B.UPARM_L : B.UPARM_R;
    const elb = L ? B.ELBOW_L : B.ELBOW_R;
    const lo = L ? B.LOARM_L : B.LOARM_R;
    const handB = L ? B.HAND_L : B.HAND_R;
    const sx = 0.2 * side;
    const armR = 0.055 * thin * wide;
    // Upper arm, forearm and hand: skin under ragged cloth sleeves.
    const upper = near
      ? new THREE.CapsuleGeometry(armR, 0.19, 2, 7)
      : new THREE.BoxGeometry(armR * 2, 0.32, armR * 2);
    add(place(upper, M4(sx, 1.3, 0.005), kind, 'cloth'), up, elb, 1.22, 1.3);
    const fore = near
      ? new THREE.CapsuleGeometry(armR * 0.85, 0.16, 2, 7)
      : new THREE.BoxGeometry(armR * 1.7, 0.28, armR * 1.7);
    add(place(fore, M4(sx, 1.01, 0.005), kind, kind === 'bloater' ? 'wound' : 'skin'), lo, handB, 0.92, 1.0);
    add(place(new THREE.BoxGeometry(0.075, 0.13, 0.045), M4(sx, 0.84, -0.01), kind, 'skin'), handB, handB, 0, 1);
    // Thigh, shin and foot.
    const thigh = near
      ? new THREE.CapsuleGeometry(0.075 * wide * thin, 0.28, 2, 7)
      : new THREE.BoxGeometry(0.15 * wide * thin, 0.45, 0.16 * wide * thin);
    add(place(thigh, M4(0.095 * side, 0.74, 0), kind, 'cloth'), L ? B.THIGH_L : B.THIGH_R, L ? B.KNEE_L : B.KNEE_R, 0.6, 0.72);
    const shin = near
      ? new THREE.CapsuleGeometry(0.055 * thin, 0.3, 2, 7)
      : new THREE.BoxGeometry(0.11 * thin, 0.44, 0.12 * thin);
    add(place(shin, M4(0.095 * side, 0.32, 0), kind, kind === 'shambler' ? 'skin' : 'cloth'), L ? B.SHIN_L : B.SHIN_R, L ? B.FOOT_L : B.FOOT_R, 0.18, 0.3);
    add(place(new THREE.BoxGeometry(0.11, 0.09, 0.27), M4(0.095 * side, 0.055, -0.05), kind, 'detail'), L ? B.FOOT_L : B.FOOT_R, L ? B.FOOT_L : B.FOOT_R, 0, 1);
    if (kind === 'shambler' && L) {
      // One sleeve hanging loose past the else-bare forearm.
      add(place(new THREE.CylinderGeometry(0.075, 0.1, 0.22, near ? 8 : 5, 1, true), M4(sx, 1.08, 0.005, 1, 1, 1, 0, 0, 0.1), kind, 'cloth'), B.LOARM_L, B.HAND_L, 0.95, 1.1);
    }
  }

  if (kind === 'undertaker') {
    // Weathered iron pauldrons, a stained leather coat skirt, a rusted shovel and a dim lantern,
    // all merged into the same stream and bound to the limb that carries them.
    add(place(new THREE.SphereGeometry(0.13, near ? 10 : 6, near ? 6 : 4), M4(-0.21, 1.47, 0, 1, 0.7, 1), kind, 'detail'), B.UPARM_L, B.UPARM_L, 0, 1);
    add(place(new THREE.SphereGeometry(0.13, near ? 10 : 6, near ? 6 : 4), M4(0.21, 1.47, 0, 1, 0.7, 1), kind, 'detail'), B.UPARM_R, B.UPARM_R, 0, 1);
    add(place(new THREE.CylinderGeometry(0.24, 0.3, 0.34, near ? 12 : 7, 1, true), M4(0, 0.88, 0.01), kind, 'detail'), B.PELVIS, B.PELVIS, 0, 1);
    add(place(new THREE.BoxGeometry(0.035, 0.85, 0.035), M4(0.2, 0.62, -0.06, 1, 1, 1, 0.25), kind, 'detail'), B.HAND_R, B.HAND_R, 0, 1);
    add(place(new THREE.BoxGeometry(0.16, 0.24, 0.03), M4(0.2, 0.24, -0.16), kind, 'detail'), B.HAND_R, B.HAND_R, 0, 1);
    add(place(new THREE.BoxGeometry(0.11, 0.16, 0.11), M4(-0.2, 0.72, -0.04), kind, 'wound'), B.HAND_L, B.HAND_L, 0, 1);
  }

  const geo = mergeGeometries(parts);
  geo.computeVertexNormals();
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.6);
  geoCache.set(key, geo);
  return geo;
}

export function disposeZombieGeometries() {
  for (const geo of geoCache.values()) geo.dispose();
  geoCache.clear();
}

/**
 * One actor: the shared skeleton, bound to its kind geometry. Pose is direct bone rotation
 * (matrixAutoUpdate stays on; the soldier animator's matrix writing is its own business).
 */
export function createZombieRig(kind, lod, material) {
  const object = new THREE.Group();
  object.name = `zombie-${kind}`;
  const bones = [];
  const inverses = [];
  for (let i = 0; i < BONE_COUNT; i++) {
    const bone = new THREE.Bone();
    bone.name = BONE_NAMES[i];
    bone.position.set(REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]);
    bones.push(bone);
    inverses.push(new THREE.Matrix4().makeTranslation(-BIND[i * 3], -BIND[i * 3 + 1], -BIND[i * 3 + 2]));
    if (BONE_PARENT[i] >= 0) bones[BONE_PARENT[i]].add(bone);
  }
  object.add(bones[0]);
  const mesh = new THREE.SkinnedMesh(zombieGeometry(kind, lod), material);
  mesh.name = 'zombie-body';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());
  object.add(mesh);
  // Blob contact shadow (9.4, Tier 2.5b), sized to the kind; the undertaker's root scale
  // below widens its disc with the body.
  const blob = createBlobShadow(kind === 'undertaker' ? 0.62 : kind === 'bloater' ? 0.58 : 0.5);
  object.add(blob);
  if (kind === 'undertaker') object.scale.setScalar(1.45);
  const rig = { object, mesh, bones, kind, lod, blob };
  resetPose(rig);
  return rig;
}

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
function rot(bone, x, y, z) {
  _e.set(x, y, z);
  bone.quaternion.setFromEuler(_e);
}

/** Identity bind pose (also the slot-reuse reset). */
export function resetPose(rig) {
  for (const bone of rig.bones) bone.quaternion.identity();
  const p = rig.bones[B.PELVIS];
  p.position.set(REST[B.PELVIS * 3], REST[B.PELVIS * 3 + 1], REST[B.PELVIS * 3 + 2]);
}

/**
 * Pose one actor. `phase` is the walk cycle in radians (driven by distance travelled),
 * `move` 0..1 the blended stop/start weight, `action` one of
 * 'walk' | 'windup' | 'slamwarn' | 'sonic' | 'shriek' | 'fall'.
 */
export function poseZombie(rig, phase, move, action = 'walk', fallK = 0) {
  const kind = rig.kind;
  const b = rig.bones;
  resetPose(rig);
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  const limp = kind === 'shambler' ? [1, 0.55] : [1, 1];
  const stride = (kind === 'sprinter' ? 0.85 : 0.6) * move;
  rot(b[B.THIGH_L], s * stride * limp[0], 0, 0.03);
  rot(b[B.THIGH_R], -s * stride * limp[1], 0, -0.03);
  // The bend lives in the shin (the bone the lower leg and foot are skinned to), not the
  // leaf knee helper: a negative X folds the heel toward the body. Each knee bends as its
  // thigh swings forward (L on +s, R on -s), over a slight always-on shamble bend (CRITIQUE 9.2).
  rot(b[B.SHIN_L], -(0.12 + 0.55 * move * Math.max(0, s) * limp[0]), 0, 0);
  rot(b[B.SHIN_R], -(0.12 + 0.55 * move * Math.max(0, -s) * limp[1]), 0, 0);
  rot(b[B.ELBOW_L], 0.06, 0, 0);
  rot(b[B.ELBOW_R], 0.06, 0, 0);
  // Default: reaching forearms, head canted on the Shambler.
  let reachL = 1.15 + s * 0.18 * move;
  let reachR = 1.15 - s * 0.18 * move;
  let elbowL = 0.35;
  let elbowR = 0.35;
  let spinePitch = 0.14 * move;
  let headPitch = 0.1;
  let headRoll = kind === 'shambler' ? 0.38 : 0;
  if (kind === 'sprinter') spinePitch += 0.3 * move;
  if (action === 'shriek') spinePitch += 0.45;
  if (action === 'windup') {
    reachL = 2.5;
    reachR = 2.5;
    elbowL = 0.9;
    elbowR = 0.9;
    spinePitch = -0.12;
    headPitch = -0.15;
  } else if (action === 'slamwarn') {
    reachL = 2.9;
    reachR = 2.9;
    elbowL = 0.25;
    elbowR = 0.25;
    spinePitch = -0.2;
  } else if (action === 'sonic') {
    headPitch = -0.55;
    spinePitch = -0.3;
    rot(b[B.CLAV_L], 0, 0, 0.75);
    rot(b[B.CLAV_R], 0, 0, -0.75);
    reachL = 0.5;
    reachR = 0.5;
  }
  if (kind === 'screamer' && action !== 'sonic') {
    // Shoulders drawn inward while it gathers the scream.
    rot(b[B.CLAV_L], 0, 0.35, 0.1);
    rot(b[B.CLAV_R], 0, -0.35, -0.1);
  }
  rot(b[B.UPARM_L], reachL, 0, 0.12);
  rot(b[B.UPARM_R], reachR, 0, -0.12);
  rot(b[B.LOARM_L], elbowL, 0, 0);
  rot(b[B.LOARM_R], elbowR, 0, 0);
  rot(b[B.SPINE1], spinePitch * 0.4, 0, kind === 'bloater' ? c * 0.07 * move : 0);
  rot(b[B.SPINE2], spinePitch * 0.4, 0, kind === 'bloater' ? c * 0.05 * move : 0);
  rot(b[B.SPINE3], spinePitch * 0.35, 0, 0);
  rot(b[B.NECK], headPitch * 0.4, 0, headRoll * 0.4);
  rot(b[B.HEAD], headPitch * 0.6, 0, headRoll * 0.6);
  if (kind === 'phantom') {
    // Low shoulder lead, circling cross-step: shoulders rolled, head ducked.
    rot(b[B.CLAV_L], 0.25, 0, 0.2);
    rot(b[B.CLAV_R], 0.25, 0, -0.2);
    b[B.HEAD].rotateX(0.22);
  }
  if (action === 'fall' && fallK > 0) {
    const k = Math.min(1, fallK);
    b[B.PELVIS].position.y = REST[B.PELVIS * 3 + 1] - 0.78 * k;
    rot(b[B.SPINE1], -1.35 * k, 0, 0.1 * k);
    rot(b[B.SPINE2], -0.3 * k, 0, 0);
    rot(b[B.THIGH_L], 0.4 * k, 0, 0.2 * k);
    rot(b[B.THIGH_R], -0.2 * k, 0, -0.15 * k);
    // Fold the lower legs as the body drops: straight legs under a 0.78 m pelvis drop drove the
    // feet ~0.6 m through the floor (CRITIQUE 9.2). Bent knees tuck the feet under the body.
    rot(b[B.SHIN_L], -1.15 * k, 0, 0);
    rot(b[B.SHIN_R], -1.45 * k, 0, 0);
    rot(b[B.UPARM_L], 0.9 * k, 0, 0.7 * k);
    rot(b[B.UPARM_R], 1.4 * k, 0, -0.5 * k);
  }
  void _q;
}

/** One persistent material per kind and Phantom reveal state, over the scene atlas. */
export function zombieMaterial(kind, atlas, phantomCoverage = 0.12) {
  const mat = new THREE.MeshStandardMaterial(atlas ? {
    map: atlas.map,
    normalMap: atlas.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: atlas.orm,
    metalnessMap: atlas.orm,
    roughness: 1,
    metalness: 1,
    color: kind === 'phantom' ? 0x9aa0a8 : 0xffffff,
  } : { color: kind === 'phantom' ? 0x4a5058 : 0x77705e, roughness: 0.9, metalness: 0 });
  if (kind === 'phantom') {
    // Concealed and revealed share the program, with a fixed coverage uniform on each material.
    mat.userData.coverage = phantomCoverage;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uCoverage = { value: phantomCoverage };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uCoverage;')
        .replace('#include <dithering_fragment>', '#include <dithering_fragment>\nif (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) > uCoverage) discard;');
    };
    mat.customProgramCacheKey = () => 'zombie-phantom';
  }
  return mat;
}

