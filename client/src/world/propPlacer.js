// Puts every PropInstance of a map into the scene (CONTRACT 9.7 step 3).
//
// Instances are grouped by model (prop id + variant + shape). A group that
// repeats becomes one InstancedMesh per material slot; everything else, and
// whatever would push the draw-call count over budget, is merged by material
// into a few static meshes. Either way an instance is drawn exactly as its
// model was authored, with a slight per-instance tone from its seed.

import * as THREE from 'three';
import { PROPS, rotateQuarter, yawToQuarter } from '../../../shared/props.js';
import { MeshBuilder } from './meshBuilder.js';
import { createRng, hexToLinear } from './util.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _xz = [0, 0];

/** Props whose largest dimension is under this cast no shadow (CONTRACT 9.4). */
const SMALL_PROP = 0.5;
/** Probe offsets (x, z as a share of the footprint; y as a share of the height) for the ambient light on a prop. */
const PROBES = [0, 1.02, 0, 0.56, 0.8, 0, -0.56, 0.8, 0, 0, 0.8, 0.56, 0, 0.8, -0.56];

/**
 * Baked ambient light on a placed prop (the `bake.x` its materials read): the
 * best of an upward probe above it and four beside it, so a crate under
 * another crate is not black and a prop in a doorway takes the brighter side.
 * @param {any} baker lightBake's createBaker(), or null
 */
function instanceAmbient(baker, def, inst) {
  if (!baker) return 1;
  const cos = Math.cos(inst.yaw || 0);
  const sin = Math.sin(inst.yaw || 0);
  let best = 0;
  for (let k = 0; k < PROBES.length; k += 3) {
    const lx = PROBES[k] * def.size[0];
    const lz = PROBES[k + 2] * def.size[2];
    const x = inst.x + lx * cos + lz * sin;
    const z = inst.z - lx * sin + lz * cos;
    const v = baker.point(x, inst.y + PROBES[k + 1] * def.size[1], z, 0, 1, 0);
    if (v > best) best = v;
    if (best > 0.97) break;
  }
  return Math.max(best, 0.05);
}

function instanceMatrix(inst, out) {
  _q.setFromAxisAngle(_up, inst.yaw || 0);
  return out.compose(_p.set(inst.x, inst.y, inst.z), _q, _s);
}

/** Per-instance tone: the variant paint (tinted slots only) times a small brightness jitter. */
function instanceTone(inst, tintHex, out) {
  const rng = createRng(inst.seed ^ 0x2f6b);
  const k = 0.93 + rng() * 0.12;
  const warm = (rng() - 0.5) * 0.04;
  if (tintHex !== null) hexToLinear(tintHex, out);
  else out[0] = out[1] = out[2] = 1;
  out[0] *= k * (1 + warm);
  out[1] *= k;
  out[2] *= k * (1 - warm);
  return out;
}

/**
 * Lettering and stain templates of a model, resolved for one instance and sent to the decal layer.
 * @param {any} decals the decal layer, or null
 */
export function emitMarkings(model, inst, matrix, decals) {
  if (!decals || (model.labels.length === 0 && model.marks.length === 0)) return;
  const ctx = { seed: inst.seed >>> 0, variant: inst.variant, text: inst.text || '', rng: createRng((inst.seed >>> 0) ^ 0x7e57) };
  const dir = (d) => _v.set(d[0], d[1], d[2]).transformDirection(matrix).toArray();
  const pos = (p) => _v.set(p[0], p[1], p[2]).applyMatrix4(matrix).toArray();
  for (const l of model.labels) {
    const text = typeof l.text === 'function' ? l.text(ctx) : l.text;
    if (!text) continue;
    const color = typeof l.color === 'function' ? l.color(ctx) : l.color;
    decals.addLabel({ text: String(text).toUpperCase(), pos: pos(l.at), normal: dir(l.normal), up: dir(l.up), height: l.height, maxWidth: l.maxWidth, color, opacity: l.opacity, font: l.font });
  }
  for (const m of model.marks) {
    decals.addMark({ kind: m.kind, pos: pos(m.at), normal: dir(m.normal), up: dir(m.up), size: m.size, color: m.color, opacity: m.opacity, seed: (m.seed ^ inst.seed) >>> 0 });
  }
}

/** Soft contact shadows under the collision boxes that rest on the ground. */
function emitContacts(def, inst, decals) {
  if (!decals || def.boxes.length === 0) return;
  const quarter = yawToQuarter(inst.yaw) ?? 0;
  for (const b of def.boxes) {
    if (b.min[1] > 0.04) continue;
    rotateQuarter(b.min[0], b.min[2], quarter, _xz);
    const ax = _xz[0];
    const az = _xz[1];
    rotateQuarter(b.max[0], b.max[2], quarter, _xz);
    const height = b.max[1] - b.min[1];
    decals.addContact({
      minX: inst.x + Math.min(ax, _xz[0]),
      maxX: inst.x + Math.max(ax, _xz[0]),
      minZ: inst.z + Math.min(az, _xz[1]),
      maxZ: inst.z + Math.max(az, _xz[1]),
      y: inst.y,
      spread: Math.max(0.1, Math.min(0.42, height * 0.22)),
      strength: Math.max(0.28, Math.min(0.5, 0.22 + height * 0.14)),
      // A box the visual fills completely hides the ground under it.
      filled: b.decals,
    });
  }
}

/**
 * @param {object} args
 * @param {import('../../../shared/types.js').MapDef} args.mapDef
 * @param {ReturnType<import('./propRegistry.js').createPropRegistry>} args.registry
 * @param {ReturnType<import('./materialAccess.js').createMaterialAccess>} args.access
 * @param {any} args.decals
 * @param {ReturnType<import('./util.js').createSlicer>} args.slicer
 * @param {any} args.baker lightBake's createBaker() for this world, or null (no collision world: props are lit as outdoors)
 * @param {number} args.drawBudget draw calls the props may use
 * @param {(source: string, err: unknown) => void} args.report
 * @param {(fraction: number) => void} [args.onProgress]
 * @returns {Promise<null | {objects: THREE.Object3D[], geometries: THREE.BufferGeometry[], stats: object}>}
 */
export async function placeProps(args) {
  const { mapDef, registry, access, decals, slicer, baker } = args;
  /** @type {Map<string, {id: string, def: any, meta: any, variant: string, shape: number, insts: any[], model: any}>} */
  const groups = new Map();
  for (const inst of mapDef.props) {
    const def = PROPS[inst.type];
    if (!def) {
      args.report('environment', new Error(`unknown prop "${inst.type}"`));
      continue;
    }
    const meta = registry.meta(inst.type);
    const shapes = Math.max(1, meta.shapes | 0);
    const shape = shapes > 1 ? (inst.seed >>> 0) % shapes : 0;
    const shared = !!meta.variantTint;
    const key = `${inst.type}|${shared ? '*' : inst.variant}|${shape}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { id: inst.type, def, meta, variant: shared ? def.variants[0] : inst.variant, shape, insts: [], model: null }));
    g.insts.push(inst);
  }

  // Models (the expensive part the first time a prop type is seen).
  let done = 0;
  for (const g of groups.values()) {
    g.model = registry.model(g.id, g.variant, g.shape);
    done++;
    if (slicer.due()) {
      args.onProgress?.(0.6 * (done / groups.size));
      if (await slicer.pause()) return null;
    }
  }

  // Which groups are worth instancing within the draw-call budget: every instanced group costs
  // one draw call per slot, everything else shares one merged mesh per material. Start with all
  // repeated groups and give up the least rewarding ones until the total fits.
  const list = [...groups.values()].filter((g) => g.model && g.model.parts.length > 0);
  const casts = (g) => Math.max(g.def.size[0], g.def.size[1], g.def.size[2]) >= SMALL_PROP;
  const mergeKey = (g, part) => `${access.resolve(part.desc).uuid}|${casts(g) && part.shadow ? 1 : 0}`;
  const candidates = list.filter((g) => g.insts.length >= 2).sort((a, b) => (b.insts.length - 1) * b.model.triangles - (a.insts.length - 1) * a.model.triangles);
  let instanced = new Set(candidates);
  for (;;) {
    let calls = 0;
    const mergedKeys = new Set();
    for (const g of list) {
      if (instanced.has(g)) calls += g.model.parts.length;
      else for (const part of g.model.parts) mergedKeys.add(mergeKey(g, part));
    }
    if (calls + mergedKeys.size <= args.drawBudget || candidates.length === 0) break;
    candidates.pop();
    instanced = new Set(candidates);
  }

  const objects = [];
  const geometries = [];
  const stats = { instances: 0, triangles: 0, instancedGroups: 0, instancedMeshes: 0, mergedMeshes: 0, standins: 0, mergedGrown: 0 };
  // What each merged mesh will hold, so its arrays are allocated once at their size: grown by doubling,
  // every outgrown array was garbage, and the collections it brought landed in the props slice (home-smooth).
  /** @type {Map<string, {vertices: number, indices: number}>} */
  const mergedSize = new Map();
  for (const g of list) {
    if (instanced.has(g)) continue;
    for (const part of g.model.parts) {
      const key = mergeKey(g, part);
      const size = mergedSize.get(key) || { vertices: 0, indices: 0 };
      size.vertices += part.mesh.count * g.insts.length;
      size.indices += part.mesh.indexCount * g.insts.length;
      mergedSize.set(key, size);
    }
  }
  /** @type {Map<string, {material: THREE.Material, shadow: boolean, mesh: MeshBuilder}>} */
  const merged = new Map();
  const tone = [1, 1, 1];
  const bake = [1, 4];
  const matrix = new THREE.Matrix4();

  for (const g of list) {
    const { def, meta, model, insts } = g;
    const ambient = [];
    for (const inst of insts) {
      ambient.push(instanceAmbient(baker, def, inst));
      if (slicer.due() && (await slicer.pause())) {
        for (const geo of geometries) geo.dispose();
        return null;
      }
    }
    const castShadow = casts(g);
    const tintOf = (inst) => (meta.variantTint ? meta.variantTint[inst.variant] ?? meta.variantTint[def.variants[0]] ?? 0x808080 : null);
    if (registry.source(g.id) === 'standin') stats.standins += insts.length;
    stats.instances += insts.length;
    stats.triangles += model.triangles * insts.length;

    if (instanced.has(g)) {
      stats.instancedGroups++;
      for (const part of model.parts) {
        const geometry = part.mesh.build();
        if (!geometry) continue;
        geometries.push(geometry);
        // Its own material instance: one shared with plain meshes would switch program every frame.
        const mesh = new THREE.InstancedMesh(geometry, access.instanced(access.resolve(part.desc)), insts.length);
        mesh.name = `props:${g.id}:${part.key}`;
        for (let i = 0; i < insts.length; i++) {
          mesh.setMatrixAt(i, instanceMatrix(insts[i], matrix));
          instanceTone(insts[i], part.tinted ? tintOf(insts[i]) : null, tone);
          mesh.setColorAt(i, _c.setRGB(tone[0], tone[1], tone[2]));
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        // Per-instance baked ambient: the same `bake` the materials read per vertex on the static world.
        const bakes = new Float32Array(insts.length * 2);
        for (let i = 0; i < insts.length; i++) {
          bakes[i * 2] = ambient[i];
          bakes[i * 2 + 1] = 4;
        }
        geometry.setAttribute('bake', new THREE.InstancedBufferAttribute(bakes, 2));
        mesh.castShadow = castShadow && part.shadow;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.computeBoundingSphere();
        mesh.computeBoundingBox();
        objects.push(mesh);
        stats.instancedMeshes++;
      }
    } else {
      for (const part of model.parts) {
        const material = access.resolve(part.desc);
        const shadow = castShadow && part.shadow;
        const key = mergeKey(g, part);
        let m = merged.get(key);
        if (!m) {
          const size = mergedSize.get(key);
          merged.set(key, (m = { material, shadow, mesh: new MeshBuilder({ uv: !!part.mesh.uv, color: 3, sway: !!part.mesh.sway, bake: true }, Math.max(1, size.vertices), size.indices) }));
        }
        for (let i = 0; i < insts.length; i++) {
          instanceMatrix(insts[i], matrix);
          instanceTone(insts[i], part.tinted ? tintOf(insts[i]) : null, tone);
          bake[0] = ambient[i];
          m.mesh.append(part.mesh, matrix, tone, bake);
        }
      }
    }
    for (const inst of insts) {
      emitMarkings(model, inst, instanceMatrix(inst, matrix), decals);
      emitContacts(def, inst, decals);
      // A container carries two dozen stencils and stains, and a quay stands dozens of them.
      if (slicer.due() && (await slicer.pause())) {
        for (const geo of geometries) geo.dispose();
        return null;
      }
    }
    if (slicer.due()) {
      args.onProgress?.(0.6 + 0.4 * (objects.length / (list.length + 1)));
      if (await slicer.pause()) {
        for (const geo of geometries) geo.dispose();
        return null;
      }
    }
  }

  for (const m of merged.values()) {
    if (slicer.due() && (await slicer.pause())) {
      for (const geo of geometries) geo.dispose();
      return null;
    }
    stats.mergedGrown += m.mesh.grown;
    const geometry = m.mesh.build();
    if (!geometry) continue;
    geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, m.material);
    mesh.name = `props:merged:${m.material.name || m.material.type}`;
    mesh.castShadow = m.shadow;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    objects.push(mesh);
    stats.mergedMeshes++;
  }
  return { objects, geometries, stats };
}

/**
 * One prop as a stand-alone object in its local frame (ctx.environment.buildProp).
 * @returns {{group: THREE.Group, geometries: THREE.BufferGeometry[], model: any}}
 */
export function buildSingleProp(registry, access, propId, opts = {}) {
  const def = PROPS[propId];
  const group = new THREE.Group();
  group.name = `prop:${propId}`;
  const geometries = [];
  if (!def) return { group, geometries, model: null };
  const meta = registry.meta(propId);
  const variant = def.variants.includes(opts.variant) ? opts.variant : def.variants[0];
  const seed = (opts.seed ?? 7) >>> 0;
  const shapes = Math.max(1, meta.shapes | 0);
  const model = registry.model(propId, meta.variantTint ? def.variants[0] : variant, shapes > 1 ? seed % shapes : 0, { seed });
  const inst = { type: propId, x: 0, y: 0, z: 0, yaw: 0, variant, text: opts.text || '', seed };
  const tone = [1, 1, 1];
  const castShadow = Math.max(def.size[0], def.size[1], def.size[2]) >= SMALL_PROP;
  for (const part of model.parts) {
    const geometry = part.mesh.build();
    if (!geometry) continue;
    if (part.tinted && meta.variantTint) {
      // Bake the variant paint into this copy's vertex colours.
      hexToLinear(meta.variantTint[variant] ?? 0x808080, tone);
      const c = geometry.getAttribute('color');
      for (let i = 0; i < c.count; i++) c.setXYZ(i, c.getX(i) * tone[0], c.getY(i) * tone[1], c.getZ(i) * tone[2]);
    }
    // Lit as in the open: nothing around a stand-alone prop is known.
    const bakes = new Float32Array(geometry.getAttribute('position').count * 2);
    for (let i = 0; i < bakes.length; i += 2) {
      bakes[i] = 1;
      bakes[i + 1] = 4;
    }
    geometry.setAttribute('bake', new THREE.BufferAttribute(bakes, 2));
    geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, access.resolve(part.desc));
    mesh.name = part.key;
    mesh.castShadow = castShadow && part.shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  group.userData = { propId, variant, triangles: model.triangles };
  return { group, geometries, model, inst };
}
