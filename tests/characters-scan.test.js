// The realistic soldier (CONTRACT 9.9): the baked, re-rigged scan in client/public/models/soldier/
// (tools/assets/soldier builds it) and how a soldier wears it. Pure three.js maths, no WebGL.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as THREE from 'three';
import { parseScanAsset, setScanSoldier, clearScanSoldier, scanSoldier, loadScanSoldier, prepareScanTextures } from '../client/src/models/character/scanSoldier.js';
import { createCharacters } from '../client/src/entities/index.js';
import { EV, createEventBus } from '../shared/events.js';
import { QUALITY } from '../client/src/render/quality.js';
import { createSoldier } from '../client/src/models/character/soldier.js';
import { createScanMaterial, desertShift, DESERT } from '../client/src/models/character/scanMaterial.js';
import { soldierGeometry } from '../client/src/models/character/soldierMesh.js';
import { createKitMaterials, KIT_RIM_GLSL, KIT_LIFT_GLSL, ENEMY_GLOW, enemyGlow } from '../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../client/src/models/character/weaponRack.js';
import { B, BONE_COUNT, BONE_NAMES, BIND } from '../client/src/models/character/rig.js';
import { PFLAG, TEAM, TEAM_KIT } from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';
import { textAt } from './support/cssCascade.js';

const DIR = new URL('../client/public/models/soldier/', import.meta.url);
const bytes = readFileSync(new URL('soldier.bin', DIR));
const asset = parseScanAsset(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const HELPERS = [B.ELBOW_L, B.ELBOW_R, B.KNEE_L, B.KNEE_R];
const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
const bind = (b) => new THREE.Vector3(BIND[b * 3], BIND[b * 3 + 1], BIND[b * 3 + 2]);

/** Rest (bind-pose) position of every vertex of a LOD on our skeleton. */
function restPositions(lod) {
  const inv = [];
  for (let b = 0; b < BONE_COUNT; b++) inv.push(new THREE.Matrix4().fromArray(asset.boneInverses, b * 16).premultiply(new THREE.Matrix4().makeTranslation(BIND[b * 3], BIND[b * 3 + 1], BIND[b * 3 + 2])));
  const out = new Float32Array(lod.position.length);
  const p = new THREE.Vector3();
  const r = new THREE.Vector3();
  for (let i = 0; i < lod.vertices; i++) {
    r.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = lod.skinWeight[i * 4 + k];
      if (w > 0) r.addScaledVector(p.fromArray(lod.position, i * 3).applyMatrix4(inv[lod.skinIndex[i * 4 + k]]), w);
    }
    r.toArray(out, i * 3);
  }
  return out;
}

test('the soldier asset: two LODs inside the triangle budget, a valid skin on our 24 bones, CC0 provenance', () => {
  assert.equal(asset.bones, BONE_COUNT);
  assert.equal(asset.boneInverses.length, BONE_COUNT * 16);
  assert.equal(asset.lods.length, 2);
  const [l0, l1] = asset.lods;
  assert.ok(l0.triangles <= 6000, `lod 0: ${l0.triangles} triangles`);
  assert.ok(l1.triangles < l0.triangles * 0.6, `lod 1: ${l1.triangles} triangles`);
  for (const [i, l] of asset.lods.entries()) {
    assert.equal(l.index.length, l.triangles * 3);
    assert.ok(l.index.every((v) => v < l.vertices), `lod ${i}: indices in range`);
    for (const k of ['position', 'normal']) assert.equal(l[k].length, l.vertices * 3);
    assert.equal(l.uv.length, l.vertices * 2);
    for (let v = 0; v < l.vertices; v++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = l.skinWeight[v * 4 + k];
        assert.ok(w >= 0, 'weights are not negative');
        if (w > 0) {
          const bone = l.skinIndex[v * 4 + k];
          assert.ok(bone < BONE_COUNT && !HELPERS.includes(bone), `lod ${i} vertex ${v}: bone ${bone} carries skin`);
        }
        sum += w;
      }
      assert.ok(Math.abs(sum - 1) < 1e-4, `lod ${i} vertex ${v}: weights sum to ${sum}`);
    }
    for (const k of ['color', 'normal', 'orm']) assert.ok(existsSync(new URL(l.textures[k], DIR)), `lod ${i}: ${l.textures[k]}`);
  }
  assert.equal(asset.source.license, 'CC0-1.0');
  assert.match(asset.source.url, /^https:\/\/grab3d\.com\//);
  assert.match(asset.source.sha256, /^[0-9a-f]{64}$/);
  assert.match(asset.source.origin, /AI-assisted/, 'the AI disclosure travels with the asset');
  assert.match(readFileSync(new URL('LICENSE.txt', DIR), 'utf8'), /CC0 1\.0/);
});

test('on our skeleton at rest the scan stands where the rig does: each bone skins its own limb, left on the left, toes forward', () => {
  for (const [li, lod] of asset.lods.entries()) {
    const rest = restPositions(lod);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 1; i < rest.length; i += 3) {
      lo = Math.min(lo, rest[i]);
      hi = Math.max(hi, rest[i]);
    }
    assert.ok(lo > -0.03 && lo < 0.03, `lod ${li}: soles on the ground (${lo.toFixed(3)})`);
    assert.ok(hi > 1.75 && hi < 1.86, `lod ${li}: 1.8 m tall (${hi.toFixed(3)})`);
    // Segment of every skinned bone in our bind pose.
    const END = {
      [B.PELVIS]: bind(B.SPINE1), [B.SPINE1]: bind(B.SPINE2), [B.SPINE2]: bind(B.SPINE3), [B.SPINE3]: bind(B.NECK), [B.NECK]: bind(B.HEAD),
      [B.HEAD]: bind(B.HEAD).add(new THREE.Vector3(0, 0.22, 0)),
      [B.CLAV_L]: bind(B.UPARM_L), [B.UPARM_L]: bind(B.LOARM_L), [B.LOARM_L]: bind(B.HAND_L), [B.HAND_L]: bind(B.HAND_L).add(new THREE.Vector3(0, -0.18, 0)),
      [B.CLAV_R]: bind(B.UPARM_R), [B.UPARM_R]: bind(B.LOARM_R), [B.LOARM_R]: bind(B.HAND_R), [B.HAND_R]: bind(B.HAND_R).add(new THREE.Vector3(0, -0.18, 0)),
      [B.THIGH_L]: bind(B.SHIN_L), [B.SHIN_L]: bind(B.FOOT_L), [B.FOOT_L]: bind(B.FOOT_L).add(new THREE.Vector3(0, -0.1, -0.16)),
      [B.THIGH_R]: bind(B.SHIN_R), [B.SHIN_R]: bind(B.FOOT_R), [B.FOOT_R]: bind(B.FOOT_R).add(new THREE.Vector3(0, -0.1, -0.16)),
    };
    const reach = (b) => ([B.PELVIS, B.SPINE1, B.SPINE2, B.SPINE3].includes(b) ? 0.3 : [B.CLAV_L, B.CLAV_R].includes(b) ? 0.22 : 0.17);
    const seg = new THREE.Line3();
    const p = new THREE.Vector3();
    const q = new THREE.Vector3();
    const sideX = new Map();
    for (let i = 0; i < lod.vertices; i++) {
      let best = 0;
      let bone = -1;
      for (let k = 0; k < 4; k++) if (lod.skinWeight[i * 4 + k] > best) [best, bone] = [lod.skinWeight[i * 4 + k], lod.skinIndex[i * 4 + k]];
      if (best < 0.7) continue;
      p.fromArray(rest, i * 3);
      seg.set(bind(bone), END[bone]);
      seg.closestPointToPoint(p, true, q);
      assert.ok(p.distanceTo(q) < reach(bone), `lod ${li}: a ${BONE_NAMES[bone]} vertex ${p.distanceTo(q).toFixed(3)} m from its bone at ${p.toArray().map((v) => v.toFixed(2))}`);
      const s = sideX.get(bone) || { x: 0, z: 0, n: 0 };
      s.x += p.x;
      s.z += p.z;
      s.n++;
      sideX.set(bone, s);
    }
    for (const [bone, s] of sideX) {
      if (BONE_NAMES[bone].endsWith('L')) assert.ok(s.x / s.n < 0, `${BONE_NAMES[bone]} skin is on the left (-X)`);
      if (BONE_NAMES[bone].endsWith('R')) assert.ok(s.x / s.n > 0, `${BONE_NAMES[bone]} skin is on the right (+X)`);
    }
    for (const foot of [B.FOOT_L, B.FOOT_R]) assert.ok(sideX.get(foot).z / sideX.get(foot).n < bind(foot).z, `${BONE_NAMES[foot]}: the boot points forward (-Z)`);
  }
});

test('with the scan loaded a soldier wears it: its mesh and skeleton, LOD and team switches, highlight and fade', () => {
  const tex = () => ({ color: new THREE.Texture(), normal: new THREE.Texture(), orm: new THREE.Texture() });
  const textures = [tex(), tex()];
  setScanSoldier(asset, textures);
  try {
    const scan = scanSoldier();
    const s = createSoldier(env, { team: 1, lod: 0, weaponId: 'kr7' });
    assert.equal(s.mesh.geometry, scan.geometries[0]);
    assert.ok(s.mesh.geometry.getAttribute('tangent'), 'tangents for the baked normal map');
    assert.deepEqual(s.mesh.skeleton.boneInverses[B.HAND_R].toArray(), Array.from(asset.boneInverses.slice(B.HAND_R * 16, B.HAND_R * 16 + 16)));
    assert.equal(s.material.map, textures[0].color);
    assert.equal(s.material.normalMap, textures[0].normal);
    assert.equal(s.material.roughnessMap, textures[0].orm);
    assert.equal(s.material.metalnessMap, textures[0].orm);
    s.setLod(1);
    assert.equal(s.mesh.geometry, scan.geometries[1]);
    assert.equal(s.material.map, textures[1].color, 'each LOD has its own atlas');
    assert.equal(s.material.userData.kitTeam.value, 0, 'alpha: the woodland print');
    s.setTeam(2);
    assert.equal(s.material.userData.kitTeam.value, 1, 'bravo: shifted to desert tan');
    assert.equal(s.mesh.geometry, scan.geometries[1], 'a team change keeps the mesh');
    s.setHighlight(1, 0.2, 0.1, 0.8, 0.6);
    assert.deepEqual(s.material.userData.kitRim.value.toArray(), [1, 0.2, 0.1, 0.8]);
    assert.equal(s.material.userData.kitRimFar.value, 0.6, 'the distance shape of the glow');
    s.setFade(0.4);
    assert.equal(s.material.userData.kitFade.value, 0.4);
    // The procedural animator drives it like the built-in soldier.
    s.animator.setPose({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0.2, vx: 2, vy: 0, vz: 0, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, weaponId: 'kr7' });
    for (let i = 0; i < 30; i++) s.animator.update(1 / 60);
    s.object.updateMatrixWorld(true);
    s.mesh.skeleton.update();
    assert.ok(s.mesh.skeleton.boneMatrices.every(Number.isFinite));
    s.dispose();
  } finally {
    clearScanSoldier();
  }
  const fallback = createSoldier(env, { team: 1, lod: 0 });
  assert.equal(fallback.mesh.geometry, soldierGeometry(0, 1), 'without the scan: the procedural soldier');
  fallback.dispose();
});

/** Where things are on a posed soldier, in its own frame (it stands at the origin facing -Z). */
const at = (node) => new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);

/**
 * The knife hold of CONTRACT 9.9, the same on the scan and on the procedural soldier: the knife and
 * nothing else in the hands, its grip in the right hand, the blade up and forward, the hand out in
 * front at the waist, the left hand off it.
 */
function assertHoldsKnife(s, what) {
  s.object.updateMatrixWorld(true);
  const guns = [];
  s.object.traverse((o) => {
    if (WEAPONS[o.userData?.weaponId]) guns.push(o.userData.weaponId);
  });
  assert.deepEqual(guns, [], `${what}: no gun drawn, held or slung`);
  const held = s.animator.getWeaponObject();
  assert.ok(held, `${what}: something in the hand`);
  assert.equal(held.userData.weaponId, 'knife', `${what}: the knife is what is held`);
  assert.equal(held.parent, s.anchors.handR, `${what}: in the right hand`);
  const grip = at(held);
  const tip = at(s.animator.getMuzzle());
  assert.ok(grip.distanceTo(at(s.anchors.handR)) < 0.03, `${what}: grip ${grip.distanceTo(at(s.anchors.handR)).toFixed(3)} m from the right hand`);
  assert.ok(tip.y > grip.y + 0.08 && tip.z < grip.z - 0.06, `${what}: the blade stands up and forward (tip ${tip.toArray().map((n) => n.toFixed(2))}, grip ${grip.toArray().map((n) => n.toFixed(2))})`);
  assert.ok(grip.z < -0.2 && grip.x > 0.03 && grip.y > 0.95 && grip.y < 1.35, `${what}: the knife hand is out in front at the waist, right of centre (${grip.toArray().map((n) => n.toFixed(2))})`);
  const palmL = new THREE.Vector3(0.014, -0.072, 0.004).applyMatrix4(s.bones[B.HAND_L].matrixWorld);
  assert.ok(palmL.distanceTo(grip) > 0.22, `${what}: one-handed, the left palm ${palmL.distanceTo(grip).toFixed(2)} m from the grip`);
}

test('a remote soldier with weaponId knife holds the knife in the right hand, with no gun drawn', () => {
  const tex = () => ({ color: new THREE.Texture(), normal: new THREE.Texture(), orm: new THREE.Texture() });
  const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, weaponId: 'knife' };
  const check = (kind) => {
    // Built for a knife holder, and built for a rifleman who then draws the knife.
    for (const weaponId of ['knife', 'kr7']) {
      const s = createSoldier(env, { team: 1, lod: 0, weaponId });
      assert.equal(s.scan, kind === 'scan');
      for (let i = 0; i < 40; i++) {
        s.animator.setPose(view);
        s.animator.update(1 / 60);
      }
      assertHoldsKnife(s, `${kind} soldier built with ${weaponId}`);
      s.dispose();
    }
  };
  setScanSoldier(asset, [tex(), tex()]);
  try {
    check('scan');
  } finally {
    clearScanSoldier();
  }
  check('procedural');
});

test('a failed load leaves the procedural soldier in place', async () => {
  const ok = await loadScanSoldier({ base: '/nowhere/', fetchImpl: async () => ({ ok: false, status: 404 }) });
  assert.equal(ok, false);
  assert.equal(scanSoldier(), null);
});

/**
 * A copy of soldier.bin with its JSON header changed (and the format word, or one array value,
 * overwritten); the arrays are carried over byte for byte, still 4-byte aligned.
 * @param {(header: any) => void} [mutate] @param {{format?: number, poke?: (view: DataView, base: number, header: any) => void}} [opts]
 */
function repack(mutate, opts = {}) {
  const len = bytes.readUInt32LE(8);
  const header = JSON.parse(bytes.toString('utf8', 12, 12 + len));
  mutate?.(header);
  let json = JSON.stringify(header);
  while ((12 + Buffer.byteLength(json)) % 4) json += ' ';
  const head = Buffer.from(json, 'utf8');
  const out = Buffer.alloc(12 + head.length + (bytes.length - 12 - len));
  out.writeUInt32LE(bytes.readUInt32LE(0), 0);
  out.writeUInt32LE(opts.format ?? bytes.readUInt32LE(4), 4);
  out.writeUInt32LE(head.length, 8);
  head.copy(out, 12);
  bytes.copy(out, 12 + head.length, 12 + len);
  const buffer = out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
  opts.poke?.(new DataView(buffer), 12 + head.length, header);
  return buffer;
}

test('soldier.bin: a header this build cannot use is refused at parse, never at first sight', () => {
  assert.equal(parseScanAsset(repack()).lods.length, 2, 'the untouched copy parses');
  const refused = {
    'another format word': repack(null, { format: 2 }),
    'another header version': repack((h) => (h.version = 99)),
    'another skeleton': repack((h) => (h.bones = 20)),
    'one LOD where the soldier switches between two': repack((h) => (h.lods = h.lods.slice(0, 1))),
    'a position array shorter than its vertices': repack((h) => (h.lods[0].position.length -= 3)),
    'an index array that is not whole triangles': repack((h) => (h.lods[1].index.length -= 1)),
    'a triangle pointing past the last vertex': repack(null, { poke: (v, base, h) => v.setUint16(base + h.lods[0].index.offset, 65000, true) }),
    'a vertex bound to a bone the rig does not have': repack(null, { poke: (v, base, h) => v.setUint8(base + h.lods[1].skinIndex.offset, BONE_COUNT, true) }),
    'a missing texture name': repack((h) => delete h.lods[0].textures.orm),
  };
  for (const [what, buffer] of Object.entries(refused)) assert.throws(() => parseScanAsset(buffer), /soldier\.bin/, what);
});

const realBin = () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const okResponse = () => ({ ok: true, status: 200, arrayBuffer: async () => realBin() });

test('one download of the soldier (firstrun-2): the fetch and the textures ask in the credentials mode index.html preloads them with', async () => {
  // index.html preloads soldier.bin (as=fetch) and its six maps (as=image) with crossorigin=anonymous: CORS,
  // credentials "same-origin". A fetch in another mode (credentials: 'omit') misses the preload and
  // downloads the 225 KB again (coldeyes-4); fetch()'s default is the preload's mode.
  // The preload script in index.html, executed on a fake page (the world-asset-preload seam):
  // what it appends is the behaviour, not its text. The page text comes through the cssCascade
  // seam (textAt); the script is the inline one that names soldier.bin, as in tests/build-size.
  const html = textAt(new URL('../client/index.html', import.meta.url));
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('soldier.bin'));
  assert.ok(script, 'index.html has the soldier preload script');
  const preloadsFor = (search, saveData = false) => {
    const links = [];
    const document = { createElement: () => ({}), head: { appendChild: (el) => links.push(el) } };
    new Function('location', 'document', 'navigator', script)({ search }, document, { connection: { saveData } });
    return links;
  };
  const links = preloadsFor('');
  assert.deepEqual(links.map((l) => [l.rel, l.href, l.as, l.crossOrigin]), [
    ['preload', 'models/soldier/soldier.bin', 'fetch', 'anonymous'],
    ['preload', 'models/soldier/lod0-color.jpg', 'image', 'anonymous'],
    ['preload', 'models/soldier/lod0-normal.jpg', 'image', 'anonymous'],
    ['preload', 'models/soldier/lod0-orm.jpg', 'image', 'anonymous'],
  ], 'the preloads are CORS anonymous, the bin as fetch and its maps as image');
  assert.deepEqual(preloadsFor('?classicsoldier=1'), [], 'the procedural soldier asks for no preload');
  assert.deepEqual(preloadsFor('', true), [], 'Data Saver asks for no preload');
  const calls = [];
  const ok = await loadScanSoldier({
    fetchImpl: async (url, init) => {
      calls.push({ url, init: init || {} });
      return okResponse();
    },
    loadTexture: async () => new THREE.Texture(),
    timeoutMs: 5000,
  });
  try {
    assert.equal(ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'models/soldier/soldier.bin', 'the preload\'s own page-relative href');
    const { credentials = 'same-origin', mode = 'cors' } = calls[0].init;
    assert.equal(credentials, 'same-origin', 'the preload\'s credentials mode');
    assert.equal(mode, 'cors');
  } finally {
    clearScanSoldier();
  }
  // The maps go through THREE.TextureLoader, whose images are crossOrigin "anonymous": as their preloads.
  assert.equal(new THREE.TextureLoader().crossOrigin, 'anonymous');
});

test('a stalled soldier download gives up and boots with the procedural soldier', async (t) => {
  const attempt = async () => {
    const t0 = Date.now();
    const ok = await loadScanSoldier({ fetchImpl: () => new Promise(() => {}), timeoutMs: 40 });
    assert.equal(ok, false);
    assert.equal(scanSoldier(), null);
    return Date.now() - t0;
  };
  let elapsed = await attempt();
  // A starved timer callback can delay the give-up past the bound while the behaviour is right; a
  // real regression fails both runs. The 2000 ms bound is unchanged.
  if (elapsed >= 2000) {
    t.diagnostic(`stalled soldier scan over the 2000 ms bound (${elapsed} ms), measured again`);
    elapsed = await attempt();
  }
  assert.ok(elapsed < 2000, `returned on the timeout (${elapsed} ms against a 40 ms budget)`);
});

test('a soldier that arrives after the timeout is not swapped in mid-session', async () => {
  const late = () => new Promise((resolve) => setTimeout(() => resolve(okResponse()), 60));
  const ok = await loadScanSoldier({ fetchImpl: late, timeoutMs: 20, loadTexture: async () => new THREE.Texture() });
  assert.equal(ok, false);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(scanSoldier(), null, 'still the procedural soldier');
});

test('a loaded scan sets its textures up, and clearing it frees them', async () => {
  const made = [];
  const loadTexture = async () => {
    const t = new THREE.Texture();
    t.disposed = false;
    t.dispose = () => (t.disposed = true);
    made.push(t);
    return t;
  };
  const ok = await loadScanSoldier({ fetchImpl: async () => okResponse(), loadTexture, timeoutMs: 5000 });
  try {
    assert.equal(ok, true);
    assert.equal(made.length, 6, 'colour, normal and ORM for each of the two LODs');
    for (const set of scanSoldier().textures) {
      for (const t of [set.color, set.normal, set.orm]) assert.equal(t.flipY, false);
      assert.equal(set.color.colorSpace, THREE.SRGBColorSpace);
    }
  } finally {
    clearScanSoldier();
  }
  assert.ok(made.every((t) => t.disposed), 'no texture left on the GPU');
});

/** The six textures of a registered scan (colour, normal, ORM for each LOD). */
const scanTextures = () => scanSoldier().textures.flatMap((set) => [set.color, set.normal, set.orm]);
/** A renderer that only records uploads: each initTexture with the anisotropy the texture had then. */
const uploadRecorder = () => {
  const uploads = [];
  return { uploads, initTexture: (t) => uploads.push([t, t.anisotropy, t.version]) };
};

test('scan textures: the anisotropy asked for on every LOD, uploaded now, re-uploaded only when it changes', () => {
  const tex = () => ({ color: new THREE.Texture(), normal: new THREE.Texture(), orm: new THREE.Texture() });
  assert.equal(prepareScanTextures(8, uploadRecorder()), 0, 'no scan: nothing to do, no throw');
  setScanSoldier(asset, [tex(), tex()]);
  try {
    const all = scanTextures();
    const r = uploadRecorder();
    assert.equal(prepareScanTextures(8, r), 6);
    assert.deepEqual(all.map((t) => t.anisotropy), Array(6).fill(8));
    assert.deepEqual(r.uploads.map(([t]) => t), all, 'each uploaded once, before any soldier is drawn');
    assert.ok(r.uploads.every(([, a]) => a === 8), 'uploaded with the new anisotropy, not before it');
    const versions = all.map((t) => t.version);
    prepareScanTextures(8, r);
    assert.deepEqual(all.map((t) => t.version), versions, 'the same anisotropy: no new upload is asked for');
    prepareScanTextures(2, r);
    assert.deepEqual(all.map((t) => t.anisotropy), Array(6).fill(2));
    assert.ok(all.every((t, i) => t.version > versions[i]), 'a changed anisotropy takes a fresh upload');
    assert.deepEqual(r.uploads.slice(-6).map(([t, a, v]) => [t, a, v]), all.map((t) => [t, 2, t.version]), 'and gets it at once');
    for (const bad of [0, -3, NaN, undefined]) {
      prepareScanTextures(bad, null);
      assert.ok(all.every((t) => t.anisotropy === 1), `${bad}: at least 1`);
    }
    prepareScanTextures(4.7, null);
    assert.ok(all.every((t) => t.anisotropy === 4), 'whole samples');
  } finally {
    clearScanSoldier();
  }
});

test('the loader leaves anisotropy to the quality preset: no fixed value of its own', async () => {
  const loadTexture = async () => new THREE.Texture();
  const ok = await loadScanSoldier({ fetchImpl: async () => okResponse(), loadTexture, timeoutMs: 5000 });
  try {
    assert.equal(ok, true);
    assert.ok(scanTextures().every((t) => t.anisotropy === new THREE.Texture().anisotropy), 'three\'s default until characters applies the preset');
  } finally {
    clearScanSoldier();
  }
});

test('characters: the scan textures take the preset\'s anisotropy (held to the GPU), uploaded at init and again on a preset change', async () => {
  const tex = () => ({ color: new THREE.Texture(), normal: new THREE.Texture(), orm: new THREE.Texture() });
  // The scan lands where a real download lands it: after init's first applyQuality, when init asks
  // whether to load it (Node cannot download; ?classicsoldier then skips the fetch). So only the
  // call after the load can upload it here.
  const events = createEventBus();
  const r = uploadRecorder();
  let preset = 'high';
  let maxAniso = 16;
  const ctx = {
    events,
    params: {
      get classicSoldier() {
        if (!scanSoldier()) setScanSoldier(asset, [tex(), tex()]);
        return true;
      },
    },
    game: { getRemotePlayers: () => [], getProjectiles: () => [], getCrosshairTarget: () => null, getPlayerName: () => '', getTeamOf: () => 0, getLocalState: () => null, getLocalView: () => null },
    engine: { scene: new THREE.Scene(), camera: { position: new THREE.Vector3() }, renderer: r, getQuality: () => ({ preset, params: QUALITY[preset] }), getMaxAnisotropy: () => maxAniso },
    debug: { reportError: (s, e) => assert.fail(`${s}: ${e}`) },
    materials: null,
    weaponModels: null,
  };
  const characters = createCharacters();
  try {
    await characters.init(ctx);
    const all = scanTextures();
    assert.deepEqual(all.map((t) => t.anisotropy), Array(6).fill(QUALITY.high.anisotropy));
    for (const t of all) assert.ok(r.uploads.some(([u, a]) => u === t && a === QUALITY.high.anisotropy), 'uploaded during init, not at first sight');
    preset = 'low';
    let n = r.uploads.length;
    events.emit(EV.QUALITY_CHANGED, { preset, auto: false, params: QUALITY.low });
    assert.deepEqual(all.map((t) => t.anisotropy), Array(6).fill(QUALITY.low.anisotropy));
    assert.deepEqual(r.uploads.slice(n).map(([u, a]) => [u, a]), all.map((t) => [t, QUALITY.low.anisotropy]), 're-uploaded on the preset change');
    preset = 'ultra';
    maxAniso = 4;
    events.emit(EV.QUALITY_CHANGED, { preset, auto: false, params: QUALITY.ultra });
    assert.ok(all.every((t) => t.anisotropy === 4), 'never above what the GPU can do');
  } finally {
    characters.dispose();
    clearScanSoldier();
  }
});

test("team BRAVO's desert tint: the print's coloured greens turn tan; greys (metal, grey straps, soles) and skin keep their colour; the shader runs the same rule", () => {
  const lin = (hex) => {
    const c = new THREE.Color().setHex(hex);
    return [c.r, c.g, c.b];
  };
  const out = [0, 0, 0];
  // Sampled from the scan's atlas (lod0-color.jpg): the gear's greys (buckles, straps, soles, metal),
  // which a green channel a hair above red and blue used to let through (the buckle by a third), are
  // all darker than linear luminance 0.15; the print's pale patches are paler and stay tinted.
  const keep = {
    'buckle grey': 0x535452,
    'buckle highlight': 0x6a6b68,
    'grey strap': 0x3b3c38,
    'blue-grey metal': 0x494b4d,
    sole: 0x262724,
    skin: 0x957a68,
  };
  for (const [name, hex] of Object.entries(keep)) {
    const c = lin(hex);
    desertShift(c[0], c[1], c[2], out);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(out[k] - c[k]) < 1e-6, `${name}: channel ${k} ${c[k].toFixed(4)} -> ${out[k].toFixed(4)}`);
  }
  for (const [name, hex] of Object.entries({ 'light print green': 0x96a08c, 'print green': 0x7a8a62, 'pale olive': 0x9aa070, 'pale print patch': 0xb4b6b3, 'print grey patch': 0x9a9c98 })) {
    const c = lin(hex);
    desertShift(c[0], c[1], c[2], out);
    assert.ok(out[0] > out[1] && out[1] > out[2], `${name}: tan, red over green over blue (${out.map((v) => v.toFixed(3))})`);
    assert.ok(out[0] - out[2] > c[0] - c[2] + 0.02, `${name}: warmer than it was`);
  }
  // The shader carries the same numbers.
  const mat = createScanMaterial({ color: new THREE.Texture(), normal: new THREE.Texture(), orm: new THREE.Texture() }, 2);
  const shader = { uniforms: {}, fragmentShader: '#include <common>\n#include <map_fragment>\n#include <emissivemap_fragment>\n#include <opaque_fragment>' };
  mat.onBeforeCompile(shader);
  const f = (n) => (Number.isInteger(n) ? `${n}.0` : `${n}`);
  const mask = `float kMask = smoothstep( 0.0, ${f(DESERT.leadRamp)}, kGreen ) * max( smoothstep( ${f(DESERT.sat[0])}, ${f(DESERT.sat[1])}, kSat ), smoothstep( ${f(DESERT.bright[0])}, ${f(DESERT.bright[1])}, kL ) );`;
  for (const piece of ['vec3 kq = sqrt( max( kc, vec3( 0.0 ) ) );', `* ${f(DESERT.lead)}`, mask, `kL * ${f(DESERT.tan[0])}, kL * ${f(DESERT.tan[1])}, kL * ${f(DESERT.tan[2])}`]) {
    assert.ok(shader.fragmentShader.includes(piece), `the shader has ${piece}`);
  }
  mat.dispose();
});

test("the first-person sleeves wear the third person's uniform: BRAVO's kit fabric is ALPHA's through the scan's desert shift (tan, not navy)", () => {
  // The sleeves (view/arms.js) and the procedural soldier take TEAM_KIT; the scan turns BRAVO's
  // woodland print tan with DESERT. ALPHA's kit fabric stands for that print, so BRAVO's is the
  // same tan of its luminance.
  const a = new THREE.Color().setHex(TEAM_KIT[TEAM.ALPHA].fabric);
  const L = a.r * 0.299 + a.g * 0.587 + a.b * 0.114;
  const want = new THREE.Color().setRGB(L * DESERT.tan[0], L * DESERT.tan[1], L * DESERT.tan[2]);
  const got = new THREE.Color().setHex(TEAM_KIT[TEAM.BRAVO].fabric);
  const hex = (c) => c.getHexString();
  for (const k of ['r', 'g', 'b']) assert.ok(Math.abs(got[k] - want[k]) < 0.004, `BRAVO fabric #${hex(got)}, the desert shift of ALPHA's is #${hex(want)}`);
  assert.ok(got.r > got.g && got.g > got.b, `BRAVO fabric #${hex(got)} is a tan`);
});

test('enemy highlight (firstmin-2): a thin contour on both soldiers, no fill (the body keeps its own colours), wider far away, with the body lifted out of the shade', () => {
  // The JS mirror of the shader's numbers. Facing the camera: nothing (the old fill read as a red blob at 40 m).
  assert.equal(enemyGlow(1, 0.5, 0).rim, 0, 'no fill up close');
  assert.equal(enemyGlow(1, 0.5, 1).rim, 0, 'no fill far away');
  const near = enemyGlow(1, 0.5, 0);
  // At the silhouette: the contour, full.
  assert.ok(Math.abs(enemyGlow(0, 0.5, 0).rim - 0.5 * ENEMY_GLOW.edge) < 1e-12, 'the contour at the silhouette');
  // A thin band: half way round the body (facing 0.5) nothing up close; far away the band widens to it.
  assert.equal(enemyGlow(0.5, 0.5, 0).rim, 0, 'thin up close');
  assert.ok(enemyGlow(0.5, 0.5, 1).rim > 0.25 * ENEMY_GLOW.edge, 'wider far away, where a soldier is a few pixels tall');
  // Wave21 stills (bodies-low, CI 48542964936): with the band at its far shape by 15 m the contour
  // read as a glow-halo too early. kitMaterial now remaps the 8..40 m kitRimFar shape affinely
  // (32/17, -7/17): widening starts at 15 m, full far shape at 32 m. far = (15-8)/32 = 0.21875 is
  // still the thin near band; far = (32-8)/32 = 0.75 is the full far contour.
  assert.equal(enemyGlow(0.5, 0.5, 0.21875).rim, 0, 'still thin at 15 m: widening only starts there');
  assert.ok(Math.abs(enemyGlow(0.5, 0.5, 0.75).rim - enemyGlow(0.5, 0.5, 1).rim) < 1e-9, 'the far band by 32 m');
  assert.equal(enemyGlow(0.5, 0.5, 0.1).rim, 0, 'still thin at about 11 m');
  // The night lift (foundry/beacon shade): 1.2 -> 1.45, exact.
  assert.equal(ENEMY_GLOW.lift, 1.45, 'the lift');
  assert.ok(Math.abs(enemyGlow(1, 1, 0).lift - 1.45) < 1e-12, 'a shaded body lifted by 1.45x its albedo');
  assert.ok(enemyGlow(0.3, 0.5, 0).rim > 0 && enemyGlow(0.3, 0.5, 0).rim < 0.5 * ENEMY_GLOW.edge, 'its inner edge soft, not a hard line');
  assert.equal(enemyGlow(0.2, 0, 1).rim, 0, 'strength 0: no glow');
  assert.equal(enemyGlow(0.2, 0, 1).lift, 0, 'strength 0: no lift');
  assert.ok(near.lift > 0 && Math.abs(enemyGlow(1, 1, 0).lift - 2 * near.lift) < 1e-12, 'the lift scales with the strength');
  // The lift is for bodies in shade: a sunlit enemy keeps the darkness it reads by against a bright wall.
  assert.equal(enemyGlow(1, 0.5, 0, ENEMY_GLOW.shade).lift, 0, 'lit at the shade limit: no lift');
  assert.ok(enemyGlow(1, 0.5, 0, ENEMY_GLOW.shade / 2).lift < near.lift / 1.5, 'half lit: less lift');
  const f = (n) => (Number.isInteger(n) ? `${n}.0` : `${n}`);
  const pieces = [`clamp( kitRimFar * 1.8823529411764706 - 0.4117647058823529, 0.0, 1.0 )`, `mix( ${f(ENEMY_GLOW.band[0][0])}, ${f(ENEMY_GLOW.band[1][0])}, kitFarT )`, `mix( ${f(ENEMY_GLOW.band[0][1])}, ${f(ENEMY_GLOW.band[1][1])}, kitFarT )`, `${f(ENEMY_GLOW.edge)} * kitEdge`];
  for (const piece of pieces) assert.ok(KIT_RIM_GLSL.includes(piece), `the contour has ${piece}`);
  assert.ok(KIT_RIM_GLSL.includes(`totalEmissiveRadiance += kitRim.rgb * ( kitRim.a * ${f(ENEMY_GLOW.edge)} * kitEdge );`), 'the contour alone: no fill');
  assert.ok(!/location/.test(KIT_RIM_GLSL), 'no dev switch');
  const lift = `outgoingLight += diffuseColor.rgb * ( kitRim.a * ${f(ENEMY_GLOW.lift)} * ( 1.0 - smoothstep( 0.0, ${f(ENEMY_GLOW.shade)}, kitLit ) ) );`;
  assert.ok(KIT_LIFT_GLSL.includes(lift), `the lift is ${lift}`);
  // Both materials declare and bind the distance uniform, per soldier.
  const lib = THREE.ShaderLib.physical;
  const scan = createScanMaterial({ color: new THREE.Texture(), normal: new THREE.Texture(), orm: new THREE.Texture() }, 0);
  const kits = createKitMaterials(null);
  const kit = kits.create();
  for (const mat of [scan, kit]) {
    const shader = { uniforms: { ...lib.uniforms }, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
    mat.onBeforeCompile(shader);
    assert.ok(shader.fragmentShader.includes('uniform float kitRimFar;'), `${mat.name}: declares kitRimFar`);
    assert.ok(shader.fragmentShader.includes(KIT_RIM_GLSL), `${mat.name}: runs the glow`);
    const fs = shader.fragmentShader;
    assert.ok(fs.indexOf(KIT_LIFT_GLSL) > fs.indexOf('vec3 outgoingLight') && fs.indexOf(KIT_LIFT_GLSL) < fs.indexOf('#include <opaque_fragment>'), `${mat.name}: lifts the lit colour, before it is written`);
    assert.equal(shader.uniforms.kitRimFar, mat.userData.kitRimFar, `${mat.name}: bound to its own value`);
    assert.equal(mat.userData.kitRimFar.value, 0);
    // Audit next tier: the procedural soldier's camo print fades its contrast with distance,
    // reusing the same kitRimFar shape (camo x (1 - 0.6 * far)); the scan atlas keeps its print.
    if (mat.name === 'soldier') {
      assert.ok(shader.fragmentShader.includes('( 1.0 - 0.6 * clamp( kitRimFar, 0.0, 1.0 ) )'), 'soldier: camo contrast fades with distance');
    }
  }
  assert.notEqual(kit.userData.kitRimFar, kits.create().userData.kitRimFar, 'each soldier has its own');
  scan.dispose();
  kits.dispose();
});
