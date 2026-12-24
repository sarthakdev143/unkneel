// Dev-only: the sets and scripts behind the fx previews (see ../src/fx/preview.js).
// A scene returns { set | object, camera, period, events: [[time, fn], ...],
// tick(dt, t), start(), serverTime(t), viewmodel, dispose() }.

import { createSpriteAtlas } from '../src/fx/atlas.js';
import { createDecalAtlas } from '../src/fx/decalAtlas.js';
import { rand, randRange, randSigned } from '../src/fx/rng.js';
import { buildSet } from './stageKit.js';

const IMPACT_SURFACE = { stone: 'concrete', plaster: 'plaster', metal: 'metal_plate', wood: 'wood_planks', glass: 'glass', dirt: 'dirt', sand: 'sand', rubber: 'rubber', soft: 'sandbag' };
const WALL_DEPTH = { stone: 0.3, plaster: 0.2, metal: 0.06, wood: 0.1, glass: 0.02, rubber: 0.3, soft: 0.5 };
const SHELL_TYPES = ['rifle', 'pistol', 'shotgun'];

export function sceneIds() {
  const ids = Object.keys(IMPACT_SURFACE).map((c) => `impact:${c}`);
  ids.push('explosion:frag', 'explosion:flash', 'explosion:smoke', 'smoke', 'tracer');
  ids.push('muzzle:kr7', 'muzzle:hammer', 'muzzle:longbow', 'muzzle:p9', 'muzzle:kr7:fp');
  ids.push('blood', ...SHELL_TYPES.map((t) => `shell:${t}`), 'dust', 'nearmiss', 'fire', 'motes', 'decals', 'atlas', 'stress');
  return ids;
}

/** Trace one round through the scene's world and play its impacts (and a tracer). */
function shoot(t, ox, oy, oz, tx, ty, tz, weaponId, tracer = true) {
  const world = t.ctx.world;
  let dx = tx - ox;
  let dy = ty - oy;
  let dz = tz - oz;
  const l = Math.hypot(dx, dy, dz) || 1;
  dx /= l;
  dy /= l;
  dz /= l;
  const def = t.WEAPONS[weaponId] || t.WEAPONS.kr7;
  world.traceBullet(ox, oy, oz, dx, dy, dz, 120, def.penPower, t.trace);
  for (let k = 0; k < t.trace.count; k++) t.fx.spawnImpact(t.trace.impacts[k], def.id);
  if (tracer) t.fx.spawnTracer(ox, oy, oz, ox + dx * t.trace.endT, oy + dy * t.trace.endT, oz + dz * t.trace.endT, def.id);
}

const weaponOf = (t, fallback = 'kr7') => {
  const id = t.params.get('weapon') || fallback;
  return t.WEAPONS[id] ? id : fallback;
};

function impactScene(t) {
  const cls = IMPACT_SURFACE[t.parts[1]] ? t.parts[1] : 'stone';
  const surface = t.params.get('surface') || IMPACT_SURFACE[cls];
  const weapon = weaponOf(t);
  const onGround = cls === 'dirt' || cls === 'sand';
  const depth = WALL_DEPTH[cls] || 0.3;
  const set = buildSet(t.ctx, onGround ? { ground: surface } : { ground: 'concrete', boxes: [{ min: [-1.7, 0, -depth], max: [1.7, 2.4, 0], surface }] });
  const burst = (at) => [at, () => {
    if (onGround) shoot(t, 1.4, 1.5, 7, randSigned() * 0.5, 0, randSigned() * 0.5, weapon);
    else shoot(t, 1.4, 1.5, 8, randSigned() * 0.75, 1.25 + randSigned() * 0.45, 0, weapon);
  }];
  return {
    set,
    period: 2.2,
    events: [burst(0.15), burst(0.27), burst(0.39)],
    camera: onGround ? { pos: [2.3, 1.1, 2.4], target: [0, 0.3, 0] } : { pos: [2.5, 1.55, 2.5], target: [0, 1.25, 0] },
  };
}

function explosionScene(t) {
  const kind = t.EQUIPMENT[t.parts[1]] ? t.parts[1] : 'frag';
  const set = buildSet(t.ctx, {
    ground: t.params.get('surface') || 'concrete',
    groundSize: 24,
    boxes: [{ min: [3.2, 0, -2.6], max: [4.2, 1, -1.6], surface: 'wood_crate' }, { min: [-6, 0, -5.2], max: [-2, 2.6, -5], surface: 'plaster' }],
  });
  return {
    set,
    period: 7,
    events: [[0.3, () => t.fx.spawnExplosion(kind, 0, 0.06, 0)]],
    camera: { pos: [7.5, 2.3, 8.5], target: [0, 1.3, 0] },
  };
}

function smokeScene(t) {
  const { THREE } = t;
  const set = buildSet(t.ctx, { ground: 'concrete', groundSize: 30, boxes: [{ min: [-9, 0, -7.2], max: [9, 3, -7], surface: 'plaster' }] });
  // Soldier-sized posts: three inside the blocking sphere (85% of 5 m), one outside as the reference.
  const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.8 });
  const bright = new THREE.MeshStandardMaterial({ color: 0xb23a1e, roughness: 0.8 });
  const geo = new THREE.BoxGeometry(0.5, 1.8, 0.3);
  for (const [x, z, inside] of [[0, 0, true], [0, 4, true], [-3, 1.5, true], [3.6, 2.2, true], [6.6, 0, false]]) {
    const post = new THREE.Mesh(geo, inside ? bright : dark);
    post.position.set(x, 0.9, z);
    set.object.add(post);
  }
  const age = Number(t.params.get('age')) || 0;
  const base = 1e6;
  const inside = t.params.get('inside') === '1';
  return {
    set,
    serverTime: (time) => base + time * 1000,
    start: () => t.fx.addSmoke(7, 0, 0, 0, t.EQUIPMENT.smoke.radius, base + (t.EQUIPMENT.smoke.duration - age) * 1000, age),
    camera: inside ? { pos: [1, 1.62, 1.6], target: [6.6, 1.2, 0] } : { pos: [0, 1.7, 13.5], target: [0, 1.9, 0] },
    dispose() {
      geo.dispose();
      dark.dispose();
      bright.dispose();
    },
  };
}

function tracerScene(t) {
  const set = buildSet(t.ctx, { ground: 'concrete', groundSize: 36, boxes: [{ min: [-4, 0, -14.3], max: [4, 3, -14], surface: 'concrete' }] });
  const weapon = weaponOf(t, 'bulwark');
  let next = 0;
  return {
    set,
    tick(dt, time) {
      if (time < next) return;
      next = time + 0.094;
      shoot(t, -3, 1.4, 8, randSigned() * 1.6, 1.3 + randSigned() * 0.7, -14, weapon);
    },
    camera: { pos: [5.5, 2, 5], target: [-0.5, 1.3, -6] },
  };
}

/** A weapon held in front of the view camera, with the two-frame muzzle getters of CONTRACT 9.8. */
function standInViewmodel(t, weaponId) {
  const { THREE, ctx } = t;
  const view = ctx.engine.viewCamera;
  const camera = ctx.engine.camera;
  const rig = new THREE.Group();
  rig.position.set(0.1, -0.13, -0.4);
  rig.rotation.y = 0.03;
  let model = null;
  try {
    model = ctx.weaponModels?.buildWeaponModel?.(weaponId, { lod: 0 }) || null;
  } catch {
    model = null;
  }
  if (model) rig.add(model);
  const anchor = (name, x, y, z) => {
    const found = model?.getObjectByName(name);
    if (found) return found;
    const node = new THREE.Object3D();
    node.position.set(x, y, z);
    rig.add(node);
    return node;
  };
  const length = t.WEAPONS[weaponId].length;
  const muzzle = anchor('muzzle', 0, 0.05, -length * 0.7);
  const port = anchor('ejection', 0.03, 0.06, -0.08);
  view.add(rig);
  const v = new THREE.Vector3();
  const q = new THREE.Quaternion();
  /** The world-scene point that coincides on screen with a node of the first-person layer. */
  function toWorldScene(node, out) {
    node.getWorldPosition(v).project(view);
    v.z = 0.5;
    v.unproject(camera).sub(camera.position).normalize().multiplyScalar(1.2).add(camera.position);
    out.x = v.x;
    out.y = v.y;
    out.z = v.z;
    return out;
  }
  return {
    isVisible: () => true,
    getMuzzleView(pos, dir) {
      muzzle.getWorldPosition(v);
      pos.x = v.x;
      pos.y = v.y;
      pos.z = v.z;
      v.set(0, 0, -1).applyQuaternion(muzzle.getWorldQuaternion(q));
      dir.x = v.x;
      dir.y = v.y;
      dir.z = v.z;
      return true;
    },
    getMuzzleWorld: (out) => toWorldScene(muzzle, out),
    getEjectionWorld(pos, dir) {
      toWorldScene(port, pos);
      v.set(1, 0, 0).applyQuaternion(port.getWorldQuaternion(q));
      dir.x = v.x;
      dir.y = v.y;
      dir.z = v.z;
      return true;
    },
    getSway: (out) => out,
    remove: () => rig.removeFromParent(),
  };
}

function muzzleScene(t) {
  const { THREE } = t;
  const weapon = t.WEAPONS[t.parts[1]] ? t.parts[1] : 'kr7';
  const def = t.WEAPONS[weapon];
  const firstPerson = t.parts[2] === 'fp';
  const interval = Math.max(def.fireInterval || 0.1, 0.085);
  if (firstPerson) {
    const set = buildSet(t.ctx, { ground: 'concrete', groundSize: 30, boxes: [{ min: [-5, 0, -9.3], max: [5, 3.2, -9], surface: 'plaster' }] });
    const viewmodel = standInViewmodel(t, weapon);
    const m = { x: 0, y: 0, z: 0 };
    const p = { x: 0, y: 0, z: 0 };
    const d = { x: 1, y: 0, z: 0 };
    const fire = (at) => [at, () => {
      viewmodel.getMuzzleWorld(m);
      t.fx.spawnMuzzleFlash(m.x, m.y, m.z, 0, 0, -1, weapon, true);
      shoot(t, m.x, m.y, m.z, randSigned() * 0.3, 1.5 + randSigned() * 0.3, -9, weapon);
      if (def.shell !== 'none' && viewmodel.getEjectionWorld(p, d)) t.fx.spawnShell(p.x, p.y, p.z, d.x, d.y, d.z, def.shell);
    }];
    return {
      set,
      viewmodel,
      period: Math.max(1.2, interval * 6),
      events: [fire(0.01), fire(0.01 + interval), fire(0.01 + interval * 2)],
      start() {
        t.stage.camera.fov = 62;
        t.stage.camera.updateProjectionMatrix();
      },
      camera: { pos: [0, 1.62, 0], target: [0, 1.62, -5] },
      dispose: () => viewmodel.remove(),
    };
  }
  const set = buildSet(t.ctx, { ground: 'concrete', groundSize: 14, boxes: [{ min: [-1.75, 0, -3], max: [-1.6, 2.4, 2], surface: 'concrete_dark' }] });
  let model = null;
  try {
    model = t.ctx.weaponModels?.buildWeaponModel?.(weapon, { lod: 1 }) || null;
  } catch {
    model = null;
  }
  const v = new THREE.Vector3(0, 1.32, -def.length * 0.7);
  if (model) {
    model.position.set(0, 1.3, 0);
    set.object.add(model);
    model.updateWorldMatrix(true, true);
    model.getObjectByName('muzzle')?.getWorldPosition(v);
  }
  const fire = (at) => [at, () => t.fx.spawnMuzzleFlash(v.x, v.y, v.z, 0, 0, -1, weapon, false)];
  return {
    set,
    period: Math.max(1.1, interval * 6),
    events: [fire(0.01), fire(0.01 + interval), fire(0.01 + interval * 2)],
    camera: { pos: [1.25, 1.5, v.z + 0.35], target: [0, 1.32, v.z - 0.12] },
  };
}

function bloodScene(t) {
  const set = buildSet(t.ctx, { ground: 'concrete', boxes: [{ min: [-2.5, 0, -1.4], max: [2.5, 2.6, -1.2], surface: 'plaster' }] });
  const hit = (at, x) => [at, () => t.fx.spawnBlood(x, 1.3, 0, -0.35, 0.05, -1)];
  return { set, period: 1.6, events: [hit(0.15, -0.35), hit(0.85, 0.4)], camera: { pos: [1.7, 1.5, 2.3], target: [0, 1.25, -0.3] } };
}

function shellScene(t) {
  const type = SHELL_TYPES.includes(t.parts[1]) ? t.parts[1] : 'rifle';
  const set = buildSet(t.ctx, { ground: 'concrete', boxes: [{ min: [2.9, 0, -1], max: [3.1, 0.5, 1], surface: 'concrete' }] });
  let next = 0.05;
  return {
    set,
    tick(dt, time) {
      if (time < next) return;
      next = time + 0.22;
      t.fx.spawnShell(0, 1.25, 0, 1, 0.25, randSigned() * 0.2, type);
    },
    camera: { pos: [2.1, 0.42, 1.25], target: [2.45, 0.12, 0] },
  };
}

function dustScene(t) {
  const surface = t.params.get('surface') || 'dirt';
  const set = buildSet(t.ctx, { ground: surface });
  const events = [];
  for (let i = 0; i < 7; i++) events.push([0.1 + i * 0.32, () => t.fx.spawnDust(i % 2 ? 0.14 : -0.14, 0, 2 - i * 0.62, 0.5, surface)]);
  events.push([2.6, () => t.fx.spawnDust(1.2, 0, 0.4, 1.7, surface)]);
  for (let i = 0; i < 10; i++) events.push([3.6 + i * 0.07, () => t.fx.spawnDust(-1.6 + i * 0.36, 0, -0.6, 0.8, surface)]);
  return { set, period: 6.5, events, camera: { pos: [2.8, 1.25, 3.5], target: [0, 0.3, 0] } };
}

function nearMissScene(t) {
  const set = buildSet(t.ctx, { ground: 'dirt', boxes: [{ min: [-3, 0, -2.2], max: [3, 2.6, -2], surface: 'brick' }] });
  const kick = (at, x, y, z) => [at, () => t.fx.dev.nearMiss(x, y, z)];
  return {
    set,
    period: 2.6,
    events: [kick(0.2, 0.5, 0, 0.6), kick(0.9, -0.7, 1.35, -2), kick(1.5, -0.4, 0, 1.2)],
    camera: { pos: [0, 1.6, 3.4], target: [0, 0.8, 0] },
  };
}

function fireScene(t) {
  const { THREE } = t;
  const set = buildSet(t.ctx, { ground: 'dirt', boxes: [{ min: [-2.5, 0, -1.6], max: [2.5, 2.6, -1.4], surface: 'brick' }], props: [{ type: 'burning_barrel', x: 0, y: 0, z: 0 }] });
  // Stand-in for the environment's barrel model (the viewer has no ctx.environment).
  const geo = new THREE.CylinderGeometry(0.29, 0.28, 0.9, 20, 1, true);
  const mat = new THREE.MeshStandardMaterial({ color: 0x241b16, roughness: 0.85, metalness: 0.5, side: THREE.DoubleSide });
  const barrel = new THREE.Mesh(geo, mat);
  barrel.position.y = 0.45;
  set.object.add(barrel);
  return {
    set,
    camera: { pos: [1.7, 1.35, 2.4], target: [0, 1.2, 0] },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

function motesScene(t) {
  const set = buildSet(t.ctx, { ground: 'concrete', dust: 1, boxes: [{ min: [-4, 0, -3.2], max: [4, 3, -3], surface: 'concrete_dark' }] });
  return { set, camera: { pos: [0.5, 1.6, 3.5], target: [0, 1.4, 0] } };
}

function decalScene(t) {
  const panels = ['concrete', 'plaster', 'metal_plate', 'wood_planks', 'brick', 'sandbag', 'glass'];
  const boxes = panels.map((surface, i) => ({ min: [-3.5 + i, 0, -0.3], max: [-2.5 + i, 2.2, 0], surface, pen: Infinity }));
  const set = buildSet(t.ctx, { ground: 'concrete', boxes });
  return {
    set,
    events: [[0.02, () => {
      for (let i = 0; i < panels.length; i++) {
        for (let k = 0; k < 4; k++) shoot(t, -3 + i, 1.2, 6, -3 + i + randSigned() * 0.3, 0.5 + k * 0.42 + randSigned() * 0.08, 0, k === 3 ? 'longbow' : k === 2 ? 'p9' : 'kr7', false);
      }
    }]],
    camera: { pos: [0, 1.25, 3.3], target: [0, 1.1, 0] },
  };
}

/** The raw sprite sheet (coverage, then shade / core) and the decal sheet, unlit. */
function atlasScene(t) {
  const { THREE } = t;
  const group = new THREE.Group();
  const owned = [];
  const quad = (texture, x, fragment) => {
    const material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: texture } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D uMap; varying vec2 vUv; void main() { vec4 t = texture2D(uMap, vUv); gl_FragColor = vec4(${fragment}, 1.0); }`,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    mesh.position.set(x, 1.2, 0);
    group.add(mesh);
    owned.push(material, mesh.geometry, texture);
  };
  const toTexture = (atlas) => {
    const tex = new THREE.DataTexture(atlas.data, atlas.size, atlas.size, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  };
  const sprites = createSpriteAtlas(1024);
  quad(toTexture(sprites), -2.1, 'vec3(t.a)');
  quad(toTexture(sprites), 0, 'vec3(t.r, t.g, t.g) * (0.25 + 0.75 * t.a)');
  quad(toTexture(createDecalAtlas(1024)), 2.1, 't.rgb');
  return { object: group, camera: { pos: [0, 1.2, 6.4], target: [0, 1.2, 0] }, dispose: () => owned.forEach((o) => o.dispose()) };
}

function stressScene(t) {
  const set = buildSet(t.ctx, { ground: 'dirt', groundSize: 30 });
  return {
    set,
    period: 2.5,
    events: [[0.05, () => {
      for (let i = 0; i < 520; i++) t.fx.spawnDust(randSigned() * 6, 0, randSigned() * 6, randRange(0.6, 2), rand() < 0.5 ? 'dirt' : 'sand');
    }]],
    camera: { pos: [9, 4, 11], target: [0, 0.8, 0] },
  };
}

export const SCENES = {
  impact: impactScene,
  explosion: explosionScene,
  smoke: smokeScene,
  tracer: tracerScene,
  muzzle: muzzleScene,
  blood: bloodScene,
  shell: shellScene,
  dust: dustScene,
  nearmiss: nearMissScene,
  fire: fireScene,
  motes: motesScene,
  decals: decalScene,
  atlas: atlasScene,
  stress: stressScene,
};
