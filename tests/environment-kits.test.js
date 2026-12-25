// Kit packs (CONTRACT 9.7 "Kit packs", maps 2026-11-30): a map's props made from real CC0 models by
// tools/assets/kit, decimated, baked onto one atlas per LOD and shipped as a geometry container plus
// JPEG atlases. These tests check what the repo holds against the tool's lock (provenance and
// integrity), the container, the props' budgets and their fit to the collision boxes, and the
// runtime path from the pack to a placed prop model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PROPS, PROP_LIST } from '../shared/props.js';
import { SURFACES } from '../shared/materials.js';
import { encodeKitGeo, decodeKitGeo, KIT_FORMAT } from '../client/src/world/kits/codec.js';
import { loadKitPack } from '../client/src/world/kits/pack.js';
import { createPropRegistry } from '../client/src/world/propRegistry.js';
import { kitsOf, kitLodFor } from '../client/src/world/index.js';
import { LICENSES } from '../client/src/ui/shell/licenses.js';
import { bytesAt, textAt } from './support/cssCascade.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KITS_DIR = new URL('../tools/assets/kit/kits/', import.meta.url);
const KITS = readdirSync(KITS_DIR).filter((f) => /^[a-z]+\.json$/.test(f)).map((f) => f.slice(0, -5));
const lockOf = (kit) => JSON.parse(readFileSync(new URL(`${kit}.lock.json`, KITS_DIR), 'utf8'));
const manifestOf = (kit) => JSON.parse(readFileSync(new URL(`${kit}.json`, KITS_DIR), 'utf8'));
const geoOf = (kit, lod) => decodeKitGeo(new Uint8Array(gunzipSync(bytesAt(`${ROOT}client/src/world/kits/${kit}/${kit}-geo${lod}.gzbin`))));
/** A prop's LOD 0 may not exceed this many triangles (the maps brief: 1.5-6k a prop); LOD 1 is about 40 % of it (a stack of many small parts stops the simplifier near half). */
const LOD0_MAX = 6000;
const FIT = 0.03;

test('kit container: what the tool writes decodes to the same mesh, within the quantisation (0.1 mm, 1/65535 of a UV)', () => {
  const pos = new Float32Array([0, 0, 0, 1.5, 0.83, 0.3, -0.7, 0.2, -0.29, 0.25, 0.5, 0.1]);
  const nrm = new Float32Array([0, 1, 0, 1, 0, 0, 0, 0, -1, 0.6, 0.8, 0]);
  const uv = new Float32Array([0, 0, 1, 1, 0.5, 0.25, 0.125, 0.875]);
  const bytes = encodeKitGeo({ kit: 'test', lod: 1, atlas: { width: 1024, height: 1024 }, props: [{ id: 'a', position: pos, normal: nrm, uv, index: [0, 1, 2, 0, 2, 3] }] });
  const out = decodeKitGeo(bytes);
  assert.equal(out.kit, 'test');
  assert.equal(out.lod, 1);
  const a = out.props.get('a');
  for (let i = 0; i < pos.length; i++) assert.ok(Math.abs(a.position[i] - pos[i]) < 1e-4, `position ${i}`);
  for (let i = 0; i < uv.length; i++) assert.ok(Math.abs(a.uv[i] - uv[i]) < 2e-5, `uv ${i}`);
  for (let i = 0; i < nrm.length; i++) assert.ok(Math.abs(a.normal[i] - nrm[i]) < 0.02, `normal ${i}`);
  assert.deepEqual([...a.index], [0, 1, 2, 0, 2, 3]);
  // Damaged or foreign files are refused, never drawn.
  const bad = bytes.slice();
  bad[0] ^= 1;
  assert.throws(() => decodeKitGeo(bad), /not a kit container/);
  const old = bytes.slice();
  new DataView(old.buffer).setUint32(4, KIT_FORMAT + 1, true);
  assert.throws(() => decodeKitGeo(old), /format/);
  assert.throws(() => decodeKitGeo(bytes.slice(0, bytes.length - 4)), /past the end/);
});

for (const kit of KITS) {
  test(`${kit} kit: every output in the repo is byte for byte the one the tool locked, and nothing else is shipped`, () => {
    const lock = lockOf(kit);
    const outputs = Object.keys(lock.outputs);
    assert.ok(outputs.length > 0);
    for (const rel of outputs) {
      const file = `${ROOT}${rel}`;
      assert.ok(existsSync(file), `${rel} is committed`);
      assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), lock.outputs[rel], `${rel} is the locked build`);
      assert.doesNotMatch(rel, /^[A-Za-z]:|^\//, 'no absolute path in the lock');
    }
    for (const f of readdirSync(`${ROOT}client/src/world/kits/${kit}`)) assert.ok(lock.outputs[`client/src/world/kits/${kit}/${f}`], `${f} is a locked output`);
  });

  test(`${kit} kit: every source is pinned by SHA-256 and credited, and the licence file names each one (CC0, quoted from the source page)`, () => {
    const lock = lockOf(kit);
    const manifest = manifestOf(kit);
    const sources = new Set();
    for (const p of manifest.props) for (const part of p.parts || [{ source: p.source }]) sources.add(part.source);
    for (const s of manifest.surfaces || []) sources.add(s.source);
    const licence = textAt(`${ROOT}client/src/world/kits/${kit}/LICENSE-CC0.txt`);
    assert.match(licence, /"Our assets are all licensed as CC0, which is effectively Public Domain/);
    assert.match(licence, /CC0 1\.0 Universal/);
    for (const id of sources) {
      // Poly Haven models and texture sets, ambientCG texture sets (a pinned zip).
      const mine = (rel) => rel.startsWith(`polyhaven/${id}/`) || rel.startsWith(`ambientcg/${id}/`);
      assert.ok(Object.keys(lock.sources).some(mine), `${id}: its files are pinned`);
      assert.ok(Object.keys(lock.sources).filter(mine).every((rel) => /^[0-9a-f]{64}$/.test(lock.sources[rel])), `${id}: SHA-256`);
      const c = lock.credits[id];
      assert.ok(c && c.name && c.authors.length > 0 && [`https://polyhaven.com/a/${id}`, `https://ambientcg.com/a/${id}`].includes(c.url), `${id}: credited`);
      assert.ok(licence.includes(`(${id})`), `${id} is in the licence file`);
    }
    const entry = LICENSES.find((l) => l.source === `client/src/world/kits/${kit}/LICENSE-CC0.txt`);
    assert.ok(entry && entry.licence === 'CC0 1.0 Universal', 'the licence ships (licenses.js)');
  });

  test(`${kit} kit: every kit prop of the catalogue is in both LODs and nothing else is; LOD 0 <= ${LOD0_MAX} triangles, LOD 1 at most 55 % of it (about 40 %; small props may keep up to 700)`, () => {
    const ids = PROP_LIST.filter((p) => p.kit === kit).map((p) => p.id).sort();
    assert.ok(ids.length > 0);
    const g0 = geoOf(kit, 0);
    const g1 = geoOf(kit, 1);
    assert.deepEqual([...g0.props.keys()].sort(), ids);
    assert.deepEqual([...g1.props.keys()].sort(), ids);
    for (const id of ids) {
      const t0 = g0.props.get(id).triangles;
      const t1 = g1.props.get(id).triangles;
      assert.ok(t0 > 0 && t0 <= LOD0_MAX, `${id}: LOD 0 ${t0}`);
      assert.ok(t1 <= Math.max(t0 * 0.55, Math.min(t0, 700)), `${id}: LOD 1 ${t1} of ${t0}`);
    }
    assert.equal(g0.atlas.width, 2048);
    assert.equal(g1.atlas.width, 1024);
  });

  test(`${kit} kit: every LOD of every prop lies inside its collision boxes (within ${FIT * 100} cm) and within its catalogue size`, () => {
    for (const lod of [0, 1]) {
      for (const p of geoOf(kit, lod).props.values()) {
        const def = PROPS[p.id];
        for (let k = 0; k < 3; k++) assert.ok(p.max[k] - p.min[k] <= def.size[k] + FIT, `${p.id} LOD ${lod}: extent ${k} ${(p.max[k] - p.min[k]).toFixed(3)} > size ${def.size[k]}`);
        if (!def.collide) continue;
        let worst = 0;
        for (let v = 0; v < p.vertices; v++) {
          const x = p.position[v * 3];
          const y = p.position[v * 3 + 1];
          const z = p.position[v * 3 + 2];
          let best = Infinity;
          for (const b of def.boxes) {
            const dx = Math.max(b.min[0] - x, 0, x - b.max[0]);
            const dy = Math.max(b.min[1] - y, 0, y - b.max[1]);
            const dz = Math.max(b.min[2] - z, 0, z - b.max[2]);
            best = Math.min(best, Math.sqrt(dx * dx + dy * dy + dz * dz));
          }
          worst = Math.max(worst, best);
        }
        assert.ok(worst <= FIT, `${p.id} LOD ${lod}: a vertex ${(worst * 100).toFixed(1)} cm outside its boxes`);
      }
    }
  });

  test(`${kit} kit: the pack loads (Node reads its files), and a kit prop's model is the pack's mesh on the pack's material with its atlas UVs as baked`, async () => {
    const pack = await loadKitPack(kit, 1);
    const ids = PROP_LIST.filter((p) => p.kit === kit).map((p) => p.id);
    assert.deepEqual([...pack.geometries.keys()].sort(), [...ids].sort());
    const errors = [];
    const registry = createPropRegistry({ report: (s, e) => errors.push(`${s}: ${e.message}`), tileSize: () => 2, uniforms: () => ({ time: { value: 0 }, windDir: { value: null }, windStrength: { value: 0 } }) });
    // Before the pack is in, a kit prop is a stand-in (never a crash); after, it is the pack's.
    assert.equal(registry.source(ids[0]), 'standin');
    registry.useKits([pack]);
    for (const id of ids) {
      assert.equal(registry.source(id), 'kit', id);
      const model = registry.model(id, 'default', 0);
      assert.equal(model.parts.length, 1, `${id}: one slot, one draw call`);
      const part = model.parts[0];
      assert.equal(part.desc.kind, 'custom');
      assert.equal(part.desc.material, pack.material);
      const g = pack.geometries.get(id);
      assert.equal(model.triangles, g.index.count / 3, `${id}: every triangle`);
      const uv = g.getAttribute('uv');
      for (let i = 0; i < Math.min(uv.count, 50); i++) {
        assert.ok(Math.abs(part.mesh.uv[i * 2] - uv.getX(i)) < 1e-6 && Math.abs(part.mesh.uv[i * 2 + 1] - uv.getY(i)) < 1e-6, `${id}: atlas UV ${i} untouched`);
      }
    }
    // Another pack of the kit (the other LOD) replaces the models made from the first.
    const before = registry.model(ids[0], 'default', 0);
    const pack0 = await loadKitPack(kit, 0);
    registry.useKits([pack0]);
    assert.notEqual(registry.model(ids[0], 'default', 0), before);
    assert.deepEqual(errors, []);
    pack.dispose();
    pack0.dispose();
  });
}

test('photo surfaces: palette 0 of each is the mean the tool measured on its photo, so the default tint gives the photo back', () => {
  for (const kit of KITS) {
    const lock = lockOf(kit);
    for (const s of manifestOf(kit).surfaces || []) {
      const mean = lock.props[`surface:${s.id}`]?.mean;
      assert.match(mean || '', /^#[0-9a-f]{6}$/, `${s.id}: the lock has its mean`);
      assert.equal(`#${SURFACES[s.id].tints[0].toString(16).padStart(6, '0')}`, mean, `${s.id}: palette 0`);
    }
  }
});

test('the environment picks a map\'s kits from its props, and the low preset\'s pack is LOD 1', () => {
  const mapDef = { props: [{ type: 'kit_car' }, { type: 'barrel' }, { type: 'kit_barrier' }, { type: 'kit_car' }] };
  assert.deepEqual(kitsOf(mapDef), ['cordon']);
  assert.deepEqual(kitsOf({ props: [{ type: 'barrel' }] }), []);
  assert.equal(kitLodFor('low'), 1);
  for (const p of ['medium', 'high', 'ultra', '']) assert.equal(kitLodFor(p), 0, p);
});
