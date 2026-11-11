// Viewer previews for the `material` kind (CONTRACT 11.3).
//
//   concrete            a surface on a 12 m wall, a floor, a cube and a sphere
//   plaster:3           the same with palette tint 3 (or :0xRRGGBB)
//   world:brick:1       the same built like the static world: vertex tints, the
//                       `bake` attribute and getMaterial(.., { world: true })
//   tints:brick         every palette tint side by side
//   finish:gunmetal     a finish on weapon-scale parts (finish:polymer:0x8a7a5c tints it,
//                       finish:paint:0x4f6a4a:0.8 also sets the wear)
//   sheet:surfaces      contact sheet of all 20 surfaces;  sheet:finishes  of all finishes
//   maps:brick          the raw albedo / normal / ORM textures, unlit
//   sway:fabric:2       a hanging sheet with the `sway` attribute (two-sided, wind from the stage)
//
// Geometry here uses the world UV convention of CONTRACT 9.5 (uv = position /
// tileSize by face axis), so what you see is what the environment will draw.

import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { SURFACE_IDS, getSurface, isSurfaceId, resolveTint } from '../../../shared/materials.js';
import { createMaterials } from './index.js';

const SPECIAL = ['world', 'tints', 'finish', 'sheet', 'maps', 'sway'];

/** `3` (palette index) or `0x8a7a5c` / `#8a7a5c`; undefined when absent. */
function parseTint(text) {
  if (text === undefined || text === '') return undefined;
  if (/^(0x|#)/i.test(text)) return parseInt(text.replace('#', '0x'), 16);
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * An axis-aligned box in world space with the static-world vertex attributes:
 * world UVs, `color` (linear tint) and `bake` (x = sky visibility, y = metres above the floor).
 */
function worldBox(THREE, min, max, tile, tintHex, bakeFn, maxQuad = 1) {
  const pos = [];
  const nor = [];
  const uv = [];
  const col = [];
  const bake = [];
  const idx = [];
  const tint = new THREE.Color().setHex(tintHex);
  const faces = [
    { n: [1, 0, 0], a: 2, b: 1, fixed: 0, at: max[0] },
    { n: [-1, 0, 0], a: 2, b: 1, fixed: 0, at: min[0] },
    { n: [0, 1, 0], a: 0, b: 2, fixed: 1, at: max[1] },
    { n: [0, -1, 0], a: 0, b: 2, fixed: 1, at: min[1] },
    { n: [0, 0, 1], a: 0, b: 1, fixed: 2, at: max[2] },
    { n: [0, 0, -1], a: 0, b: 1, fixed: 2, at: min[2] },
  ];
  for (const f of faces) {
    const la = max[f.a] - min[f.a];
    const lb = max[f.b] - min[f.b];
    const sa = Math.max(1, Math.ceil(la / maxQuad));
    const sb = Math.max(1, Math.ceil(lb / maxQuad));
    const base = pos.length / 3;
    for (let j = 0; j <= sb; j++) {
      for (let i = 0; i <= sa; i++) {
        const p = [0, 0, 0];
        p[f.fixed] = f.at;
        p[f.a] = min[f.a] + (la * i) / sa;
        p[f.b] = min[f.b] + (lb * j) / sb;
        pos.push(p[0], p[1], p[2]);
        nor.push(f.n[0], f.n[1], f.n[2]);
        // CONTRACT 9.5: ±Y faces use (x, z), ±X use (z, y), ±Z use (x, y).
        if (f.fixed === 1) uv.push(p[0] / tile, p[2] / tile);
        else if (f.fixed === 0) uv.push(p[2] / tile, p[1] / tile);
        else uv.push(p[0] / tile, p[1] / tile);
        col.push(tint.r, tint.g, tint.b);
        const b = bakeFn ? bakeFn(p, f.n) : [1, Math.max(0, p[1])];
        bake.push(b[0], Math.min(4, Math.max(0, b[1])));
      }
    }
    for (let j = 0; j < sb; j++) {
      for (let i = 0; i < sa; i++) {
        const a = base + j * (sa + 1) + i;
        const b = a + 1;
        const c = a + sa + 1;
        const d = c + 1;
        idx.push(a, b, c, b, d, c); // fixWinding() below turns each triangle to face its normal
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('bake', new THREE.Float32BufferAttribute(bake, 2));
  g.setIndex(idx);
  fixWinding(g);
  return g;
}

/** Make every triangle face the way its vertex normals point (keeps the builder above simple). */
function fixWinding(g) {
  const p = g.attributes.position.array;
  const n = g.attributes.normal.array;
  const idx = g.index.array;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3;
    const b = idx[t + 1] * 3;
    const c = idx[t + 2] * 3;
    const ux = p[b] - p[a];
    const uy = p[b + 1] - p[a + 1];
    const uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a];
    const vy = p[c + 1] - p[a + 1];
    const vz = p[c + 2] - p[a + 2];
    const dot = (uy * vz - uz * vy) * n[a] + (uz * vx - ux * vz) * n[a + 1] + (ux * vy - uy * vx) * n[a + 2];
    if (dot < 0) {
      const tmp = idx[t + 1];
      idx[t + 1] = idx[t + 2];
      idx[t + 2] = tmp;
    }
  }
  g.index.needsUpdate = true;
}

/** Scale the 0..1 UVs of a stock geometry so one repeat covers `tile` metres (su, sv = its size in metres). */
function scaleUv(geometry, su, sv, tile) {
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * su) / tile, (uv.getY(i) * sv) / tile);
  return geometry;
}

function surfaceScene(THREE, materials, id, tintArg, world) {
  const tile = materials.getTileSize(id);
  const tintHex = resolveTint(id, tintArg);
  const group = new THREE.Group();
  const made = [];
  const material = world ? materials.getMaterial(id, { vertexColors: true, world: true }) : materials.getMaterial(id, tintArg === undefined ? {} : { tint: tintHex });
  // The corner where wall meets floor is occluded; everything else sees the sky.
  const bakeFn = (p, n) => {
    const toWall = Math.max(0, p[2] + 2);
    const crease = n[1] > 0.5 ? Math.min(1, 0.35 + toWall * 0.5) : Math.min(1, 0.45 + p[1] * 0.4);
    return [crease, p[1]];
  };
  const add = (geometry, x = 0, y = 0, z = 0, ry = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    group.add(mesh);
    made.push(geometry);
  };
  add(worldBox(THREE, [-6, 0, -2.3], [6, 4, -2], tile, tintHex, bakeFn));
  add(worldBox(THREE, [-6, -0.2, -2], [6, 0, 4], tile, tintHex, bakeFn));
  add(worldBox(THREE, [1.1, 0, -0.3], [2.1, 1, 0.7], tile, tintHex, (p) => [Math.min(1, 0.5 + p[1] * 0.5), p[1]]));
  if (!world) {
    add(scaleUv(new THREE.SphereGeometry(0.5, 64, 40), Math.PI, Math.PI * 0.5, tile), -1.5, 0.5, 0.4);
  }
  // Lifted clear of the stage's own ground disc (coplanar faces would fight).
  group.position.y = 0.04;
  return { object: group, dispose: () => made.forEach((g) => g.dispose()), camera: { pos: [1.0, 1.7, 5.6], target: [0.1, 1.2, -2] } };
}

function tintScene(THREE, materials, id) {
  const tile = materials.getTileSize(id);
  const tints = getSurface(id).tints;
  const group = new THREE.Group();
  const made = [];
  const w = 2.4;
  tints.forEach((hex, i) => {
    const x0 = (i - tints.length / 2) * (w + 0.15);
    const g = worldBox(THREE, [x0, 0, -0.2], [x0 + w, 3, 0], tile, hex, null);
    made.push(g);
    group.add(new THREE.Mesh(g, materials.getMaterial(id, { tint: hex })));
  });
  const span = tints.length * (w + 0.15);
  return { object: group, dispose: () => made.forEach((g) => g.dispose()), camera: { pos: [0.6, 1.7, 3.2 + span * 0.62], target: [0, 1.45, 0] } };
}

function finishScene(THREE, materials, finishId, tintArg, wear) {
  const opts = {};
  if (tintArg !== undefined) opts.tint = tintArg;
  if (wear !== undefined) opts.wear = wear;
  const group = new THREE.Group();
  const made = [];
  if (finishId === 'foliage') {
    const material = materials.getFinish('foliage', { ...opts, sway: true });
    for (let i = 0; i < 3; i++) {
      const g = new THREE.PlaneGeometry(1.1, 1.1, 1, 4);
      g.translate(0, 0.55, 0);
      const sway = new Float32Array(g.attributes.position.count);
      for (let v = 0; v < sway.length; v++) sway[v] = Math.max(0, g.attributes.position.getY(v) / 1.1);
      g.setAttribute('sway', new THREE.BufferAttribute(sway, 1));
      const mesh = new THREE.Mesh(g, material);
      mesh.rotation.y = (i * Math.PI) / 3;
      group.add(mesh);
      made.push(g);
    }
    return { object: group, dispose: () => made.forEach((g) => g.dispose()), camera: { pos: [1.2, 0.9, 1.9], target: [0, 0.5, 0] } };
  }
  const material = materials.getFinish(finishId, opts);
  const add = (geometry, x, y, z, rx = 0, ry = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, 0);
    group.add(mesh);
    made.push(geometry);
  };
  // Weapon-scale parts: a bevelled receiver slab, a barrel, a grip, a hard-edged block, a ball.
  add(new RoundedBoxGeometry(0.05, 0.07, 0.26, 4, 0.004), 0, 0.075, 0, 0, 0.5);
  add(new THREE.CylinderGeometry(0.011, 0.011, 0.34, 32), -0.02, 0.135, 0.01, Math.PI / 2, 0.5);
  add(new RoundedBoxGeometry(0.036, 0.1, 0.05, 4, 0.01), 0.1, 0.05, 0.1, 0.3, 0.5);
  add(new THREE.BoxGeometry(0.06, 0.06, 0.06), -0.12, 0.03, 0.09, 0, 0.9);
  add(new THREE.SphereGeometry(0.04, 48, 32), 0.03, 0.04, 0.2);
  add(new THREE.CylinderGeometry(0.045, 0.05, 0.22, 40), -0.14, 0.11, -0.1, 0, 0);
  return { object: group, dispose: () => made.forEach((g) => g.dispose()), camera: { pos: [0.3, 0.3, 0.52], target: [-0.01, 0.07, 0.02] } };
}

function sheetScene(THREE, materials, which) {
  const group = new THREE.Group();
  const made = [];
  if (which === 'finishes') {
    const ids = materials.listFinishes();
    const cols = 6;
    ids.forEach((id, i) => {
      const x = ((i % cols) - (cols - 1) / 2) * 0.2;
      const z = (Math.floor(i / cols) - 1) * 0.22;
      const material = materials.getFinish(id);
      const ball = new THREE.SphereGeometry(0.05, 48, 32);
      const slab = new RoundedBoxGeometry(0.1, 0.035, 0.1, 4, 0.004);
      made.push(ball, slab);
      const a = new THREE.Mesh(ball, material);
      a.position.set(x, 0.085, z);
      const b = new THREE.Mesh(slab, material);
      b.position.set(x, 0.0175, z);
      b.rotation.y = 0.4;
      group.add(a, b);
    });
    return { object: group, dispose: () => made.forEach((g) => g.dispose()), camera: { pos: [0.25, 0.75, 0.95], target: [0, 0.02, 0.0] } };
  }
  const cols = 5;
  const w = 2.4;
  SURFACE_IDS.forEach((id, i) => {
    const cx = ((i % cols) - (cols - 1) / 2) * (w + 0.12);
    const row = 3 - Math.floor(i / cols);
    const y0 = row * (w + 0.12);
    const g = worldBox(THREE, [cx - w / 2, y0, -0.2], [cx + w / 2, y0 + w, 0], materials.getTileSize(id), resolveTint(id), null);
    made.push(g);
    group.add(new THREE.Mesh(g, materials.getMaterial(id)));
  });
  return { object: group, dispose: () => made.forEach((g) => g.dispose()), camera: { pos: [1.5, 5.2, 19], target: [0, 5, 0] } };
}

/** A 3 x 2 m sheet hung from its top edge: `sway` grows from 0 at the rail to 1 at the hem. */
function swayScene(THREE, materials, id, tintArg) {
  const tile = materials.getTileSize(id);
  const material = materials.getMaterial(id, { tint: resolveTint(id, tintArg), sway: true, side: THREE.DoubleSide });
  const g = new THREE.PlaneGeometry(3, 2, 24, 16);
  g.translate(0, 1.3, 0);
  const pos = g.attributes.position;
  const sway = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const hang = (2.3 - pos.getY(i)) / 2;
    sway[i] = hang * hang;
    g.attributes.uv.setXY(i, pos.getX(i) / tile, pos.getY(i) / tile);
  }
  g.setAttribute('sway', new THREE.BufferAttribute(sway, 1));
  const rail = new THREE.CylinderGeometry(0.02, 0.02, 3.2, 12);
  rail.rotateZ(Math.PI / 2);
  rail.translate(0, 2.32, 0);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(g, material), new THREE.Mesh(rail, materials.getFinish('steel_worn')));
  return { object: group, dispose: () => [g, rail].forEach((x) => x.dispose()), camera: { pos: [2.6, 1.6, 4.6], target: [0, 1.25, 0] } };
}

function mapsScene(THREE, materials, id) {
  const src = materials.getMaterial(id);
  const group = new THREE.Group();
  const made = [];
  [src.map, src.normalMap, src.roughnessMap].forEach((tex, i) => {
    const g = new THREE.PlaneGeometry(2, 2);
    const m = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    made.push(g, m);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set((i - 1) * 2.1, 1.1, 0);
    group.add(mesh);
  });
  return { object: group, dispose: () => made.forEach((x) => x.dispose()), camera: { pos: [0, 1.1, 6.2], target: [0, 1.1, 0] } };
}

export const previews = {
  material: {
    list() {
      const m = createMaterials();
      return [
        ...SURFACE_IDS,
        ...m.listFinishes().map((id) => `finish:${id}`),
        ...SURFACE_IDS.map((id) => `world:${id}`),
        ...SURFACE_IDS.map((id) => `tints:${id}`),
        'sheet:surfaces',
        'sheet:finishes',
      ];
    },
    async build(id, stage) {
      const { THREE } = stage;
      const materials = stage.ctx.materials || createMaterials();
      if (!stage.ctx.materials) await materials.init(stage.ctx);
      const parts = id.split(':');
      const head = parts[0];
      const t0 = performance.now();
      let scene;
      if (head === 'finish') {
        if (!materials.listFinishes().includes(parts[1])) throw new Error(`unknown finish "${parts[1]}"`);
        await materials.warmup([`finish:${parts[1]}`]);
        scene = finishScene(THREE, materials, parts[1], parseTint(parts[2]), parts[3] === undefined ? undefined : Number(parts[3]));
      } else if (head === 'sheet') {
        const ids = parts[1] === 'finishes' ? materials.listFinishes().map((f) => `finish:${f}`) : [...SURFACE_IDS];
        await materials.warmup(ids);
        scene = sheetScene(THREE, materials, parts[1]);
      } else {
        const surfaceId = SPECIAL.includes(head) ? parts[1] : head;
        if (!isSurfaceId(surfaceId)) throw new Error(`unknown surface "${surfaceId}"`);
        await materials.warmup([surfaceId]);
        if (head === 'tints') scene = tintScene(THREE, materials, surfaceId);
        else if (head === 'maps') scene = mapsScene(THREE, materials, surfaceId);
        else if (head === 'sway') scene = swayScene(THREE, materials, surfaceId, parseTint(parts[2]));
        else scene = surfaceScene(THREE, materials, surfaceId, parseTint(SPECIAL.includes(head) ? parts[2] : parts[1]), head === 'world');
      }
      const stats = materials.dev?.stats?.();
      if (stats) {
        const rows = [...stats.surfaces, ...stats.packs].map((r) => `${r.id} ${r.size}px ${r.ms}ms${r.source ? ` ${r.source}` : ''}`);
        console.log(`MATERIALS ${id}: warmup ${Math.round(performance.now() - t0)} ms, ${stats.textureMB} MB of textures; ${rows.join(', ')}`);
      }
      return scene;
    },
  },
};
