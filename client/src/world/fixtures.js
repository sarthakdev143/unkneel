// Light fittings for MapDef.lights (CONTRACT 9.7 step 5). The engine owns the
// lights; this builds what the player sees at each position: an enamel pendant
// (`bulb`), a twin fluorescent batten (`tube`), a floodlight head on a yoke
// (`flood`) or a caged work lantern (`lantern`), each hung from whatever is
// really there: the ceiling above, a wall beside it, or a span wire strung
// between the two nearest structures. `fire` belongs to the burning barrel
// prop and `none` draws nothing.

import * as THREE from 'three';
import { RAY } from '../../../shared/constants.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { MeshBuilder } from './meshBuilder.js';
import { hexToLinear } from './util.js';
import { createPropKit } from './props/toolkit.js';

const HOUSING = 0x34383b;
const ENAMEL = 0x2f4a3c;
const STEEL = 0x6c7074;
/** How much brighter than white the glowing parts are drawn (HDR, feeds the bloom). */
const GLOW = { bulb: 7, tube: 4.5, flood: 9, lantern: 4 };
const AXES = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
const RING = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [Math.cos((k * Math.PI) / 4), 0, Math.sin((k * Math.PI) / 4)]);

/** What a fitting at `pos` can hang from. */
function findSupport(world, pos, hit) {
  if (!world) return { kind: 'none' };
  const [x, y, z] = pos;
  if (world.raycast(x, y + 0.05, z, 0, 1, 0, 3.2, RAY.BULLET, hit)) return { kind: 'ceiling', drop: hit.t + 0.05 };
  for (const d of AXES) {
    if (world.raycast(x, y, z, d[0], 0, d[2], 1.6, RAY.BULLET, hit)) return { kind: 'wall', dir: d, reach: hit.t };
  }
  // Open air: a span wire between the two nearest structures on opposite sides.
  const y1 = y + 0.35;
  const found = [];
  for (const d of RING) if (world.raycast(x, y1, z, d[0], 0, d[2], 46, RAY.BULLET, hit)) found.push({ d, t: hit.t });
  found.sort((a, b) => a.t - b.t);
  for (const a of found) {
    const b = found.find((o) => o.d[0] * a.d[0] + o.d[2] * a.d[2] < -0.6);
    if (b) return { kind: 'span', a: [a.d[0] * a.t, 0.35, a.d[2] * a.t], b: [b.d[0] * b.t, 0.35, b.d[2] * b.t] };
  }
  return { kind: 'none' };
}

/** Rod, bracket or wire from the top of a fitting (at height `top` above the light) to its support. */
function hang(kit, metal, support, top) {
  if (support.kind === 'ceiling') {
    kit.tube(metal, [[0, top, 0], [0, support.drop, 0]], 0.008, { segs: 5, color: 0x1c1c1c, caps: false });
    kit.cylinder(metal, [0, support.drop - 0.02, 0], 0.045, 0.02, { segs: 10, color: HOUSING });
  } else if (support.kind === 'wall') {
    const d = support.dir;
    const r = support.reach;
    kit.tube(metal, [[0, top, 0], [0, top + 0.12, 0], [d[0] * r, top + 0.12, d[2] * r]], 0.014, { segs: 6, color: STEEL, caps: false });
    kit.box(metal, [d[0] * (r - 0.012), top + 0.12, d[2] * (r - 0.012)], [d[0] ? 0.024 : 0.12, 0.16, d[2] ? 0.024 : 0.12], { bevel: 0.004, color: HOUSING });
    kit.tube(metal, [[d[0] * r, top - 0.1, d[2] * r], [d[0] * r * 0.45, top + 0.11, d[2] * r * 0.45]], 0.008, { segs: 5, color: STEEL, caps: false });
  } else if (support.kind === 'span') {
    const { a, b } = support;
    const sag = (p, t) => [p[0] * t, top + (p[1] - top) * t + 0.25 * t * (t - 1) * Math.min(1, Math.hypot(p[0], p[2]) / 12), p[2] * t];
    for (const p of [a, b]) {
      const path = [];
      for (let i = 0; i <= 6; i++) path.push(sag(p, i / 6));
      kit.tube(metal, path, 0.006, { segs: 4, color: 0x1c1c1c, caps: false });
    }
    kit.cylinder(metal, [0, top - 0.01, 0], 0.016, 0.05, { segs: 6, color: STEEL });
  }
}

const BUILDERS = {
  bulb(kit, metal, glow, light, support) {
    // Enamel shade over a bare bulb.
    kit.lathe(metal, [0, 0.02, 0], [[0.17, 0], [0.165, 0.012], [0.07, 0.085], [0.03, 0.12], [0.026, 0.17]], { segs: 14, color: ENAMEL, capBottom: false, crease: 50 });
    kit.lathe(metal, [0, 0.02, 0], [[0.022, 0.118], [0.064, 0.082], [0.158, 0.012]], { segs: 14, color: 0xd9d6cc, capBottom: false, capTop: false, crease: 50 });
    kit.cylinder(metal, [0, 0.03, 0], 0.018, 0.06, { segs: 8, color: 0x8a7a55 });
    kit.pillow(glow, [0, 0, 0], [0.062, 0.085, 0.062], { segs: 10, rings: 6 });
    hang(kit, metal, support, 0.19);
  },
  tube(kit, metal, glow, light, support) {
    const alongZ = Math.abs(light.dir[2]) > Math.abs(light.dir[0]);
    kit.push([0, 0, 0], [0, alongZ ? Math.PI / 2 : 0, 0]);
    kit.box(metal, [0, 0.055, 0], [1.26, 0.05, 0.13], { bevel: 0.008, color: 0xcfcfc8 });
    kit.extrude(metal, [0, 0.02, 0], [[-0.085, 0.01], [-0.06, -0.012], [0.06, -0.012], [0.085, 0.01]], 1.22, { axis: 'x', color: 0xdadad2 });
    for (const z of [-0.032, 0.032]) {
      kit.cylinder(glow, [-0.59, -0.012, z], 0.014, 1.18, { axis: 'x', segs: 8, caps: 'none' });
      for (const x of [-0.6, 0.6]) kit.box(metal, [x, -0.008, z], [0.024, 0.04, 0.034], { color: 0x9a9a94 });
    }
    kit.pop();
    if (support.kind === 'ceiling' && support.drop > 0.12) {
      for (const s of [-0.45, 0.45]) kit.tube(metal, [[alongZ ? 0 : s, 0.08, alongZ ? s : 0], [alongZ ? 0 : s, support.drop, alongZ ? s : 0]], 0.006, { segs: 4, color: STEEL, caps: false });
    } else if (support.kind !== 'ceiling') hang(kit, metal, support, 0.08);
  },
  flood(kit, metal, glow, light, support) {
    // Head authored looking along -Z, then turned to the light direction.
    const dir = new THREE.Vector3(light.dir[0], light.dir[1], light.dir[2]);
    if (dir.lengthSq() < 1e-6) dir.set(0, -1, 0);
    dir.normalize();
    const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir), 'ZYX');
    kit.push([0, 0, 0], [e.x, e.y, e.z]);
    kit.box(metal, [0, 0, 0.05], [0.36, 0.27, 0.13], { bevel: 0.012, color: HOUSING });
    kit.box(metal, [0, 0, -0.022], [0.39, 0.3, 0.03], { bevel: 0.008, color: 0x26292b });
    for (let i = -3; i <= 3; i++) kit.box(metal, [i * 0.045, 0, 0.13], [0.012, 0.22, 0.04], { color: 0x2c2f31 });
    kit.box(glow, [0, 0, -0.03], [0.33, 0.24, 0.02], { faces: 'nz' });
    // Yoke.
    for (const s of [-1, 1]) kit.box(metal, [s * 0.2, 0, 0.11], [0.014, 0.05, 0.26], { color: STEEL, bevel: 0.003 });
    kit.box(metal, [0, 0, 0.235], [0.414, 0.05, 0.014], { color: STEEL, bevel: 0.003 });
    kit.pop();
    // The yoke hangs from a short stem behind the head.
    const back = dir.clone().multiplyScalar(-0.24);
    kit.cylinder(metal, [back.x, back.y, back.z], 0.02, Math.max(0.05, 0.3 - back.y), { segs: 6, color: STEEL });
    kit.push([back.x, 0, back.z]);
    hang(kit, metal, support.kind === 'span' ? { ...support, a: [support.a[0] - back.x, support.a[1], support.a[2] - back.z], b: [support.b[0] - back.x, support.b[1], support.b[2] - back.z] } : support, 0.3);
    kit.pop();
  },
  lantern(kit, metal, glow, light, support) {
    kit.cylinder(metal, [0, 0.075, 0], 0.07, 0.035, { segs: 10, color: HOUSING, bevel: 0.006 });
    kit.cylinder(metal, [0, -0.1, 0], 0.06, 0.02, { segs: 10, color: HOUSING, bevel: 0.004 });
    kit.cylinder(glow, [0, -0.08, 0], 0.042, 0.155, { segs: 10, caps: 'none' });
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      kit.tube(metal, [[Math.cos(a) * 0.058, 0.078, Math.sin(a) * 0.058], [Math.cos(a) * 0.062, -0.01, Math.sin(a) * 0.062], [Math.cos(a) * 0.056, -0.09, Math.sin(a) * 0.056]], 0.0035, { segs: 4, color: STEEL, caps: false });
    }
    kit.tube(metal, [[0.03, 0.11, 0], [0.02, 0.16, 0], [-0.02, 0.16, 0], [-0.03, 0.11, 0]], 0.005, { segs: 5, color: STEEL, caps: false });
    hang(kit, metal, support, 0.165);
  },
};

/**
 * @param {import('../../../shared/types.js').MapDef} mapDef
 * @param {ReturnType<import('./materialAccess.js').createMaterialAccess>} access
 * @param {import('../../../shared/sim/world.js').CollisionWorld|null} world
 * @param {any} [baker] lightBake's createBaker(), so housings are as dark as the room they hang in
 * @param {ReturnType<import('./util.js').createSlicer>|null} [slicer]
 * @returns {Promise<null | {objects: THREE.Object3D[], geometries: THREE.BufferGeometry[]}>} null when there is nothing to build or the build was cancelled
 */
export async function buildFixtures(mapDef, access, world, baker = null, slicer = null) {
  const lights = (mapDef.lights || []).filter((l) => BUILDERS[l.fixture]);
  if (lights.length === 0) return null;
  const housing = new MeshBuilder({ color: 3, bake: true }, 2048);
  const glowing = new MeshBuilder({ color: 3 }, 512);
  const glowMaterial = access.own('fixture-glow', () => {
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
    m.name = 'environment:fixture-glow';
    return m;
  });
  const hit = createRayHit();
  const matrix = new THREE.Matrix4();
  const tint = [1, 1, 1];
  const bake = [1, 4];
  const uniforms = { time: { value: 0 }, windDir: { value: null }, windStrength: { value: 0 } };
  for (const light of lights) {
    const def = { id: `fixture_${light.fixture}`, size: [0.5, 0.5, 0.5], boxes: [], variants: ['default'] };
    const kit = createPropKit({ def: /** @type {any} */ (def), variant: 'default', text: '', seed: 1, shape: 0, uniforms, meta: { onGround: false, shading: { ground: 0, bleach: 0, mottle: 0.03, ao: 0.5, radius: 0.12 } } });
    const metal = kit.finish('paint');
    const glow = kit.custom(glowMaterial, 'glow');
    BUILDERS[light.fixture](kit, metal, glow, light, findSupport(world, light.pos, hit));
    // Shapes and weathering in steps: a fitting is small, but the first one runs on cold code.
    const steps = kit.finalizeSteps();
    let step = steps.next();
    while (!step.done) {
      if (slicer && slicer.due() && (await slicer.pause())) return null;
      step = steps.next();
    }
    const model = step.value;
    matrix.makeTranslation(light.pos[0], light.pos[1], light.pos[2]);
    bake[0] = baker ? Math.max(0.08, baker.point(light.pos[0], light.pos[1] - 0.35, light.pos[2], 0, 1, 0)) : 1;
    for (const part of model.parts) {
      if (part.desc.kind === 'custom') {
        hexToLinear(light.color, tint);
        const k = GLOW[light.fixture] || 4;
        glowing.append(part.mesh, matrix, [tint[0] * k, tint[1] * k, tint[2] * k]);
      } else housing.append(part.mesh, matrix, null, bake);
    }
    if (slicer && slicer.due() && (await slicer.pause())) return null;
  }
  const objects = [];
  const geometries = [];
  const body = housing.build();
  if (body) {
    const mesh = new THREE.Mesh(body, access.propFinish('paint', { wear: 0.25 }));
    mesh.name = 'fixtures:housing';
    objects.push(mesh);
    geometries.push(body);
  }
  const lens = glowing.build();
  if (lens) {
    const mesh = new THREE.Mesh(lens, glowMaterial);
    mesh.name = 'fixtures:glow';
    objects.push(mesh);
    geometries.push(lens);
  }
  for (const mesh of objects) {
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
  }
  return { objects, geometries };
}
