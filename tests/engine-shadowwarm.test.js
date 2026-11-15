// Shadow-pass programs compiled ahead (render/shadowWarmup.js): three builds a shadow caster's
// depth program the first time the sun's shadow map draws it, synchronously, in a frame. The
// engine's precompile also compiles stand-ins that ask three for exactly that program: the same
// geometry, skeleton and instancing, and a depth material dressed as WebGLShadowMap dresses its
// own for that material (side flipped for PCF, the maps and alpha test that change the program).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { shadowCasterProxies } from '../client/src/render/shadowWarmup.js';

function skinned(material) {
  const bone = new THREE.Bone();
  const geometry = new THREE.BoxGeometry();
  const count = geometry.getAttribute('position').count;
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(count * 4).fill(0.25), 4));
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.add(bone);
  mesh.bind(new THREE.Skeleton([bone]));
  mesh.castShadow = true;
  return mesh;
}

test('shadow warm-up: one stand-in per shadow caster, as three\'s shadow map would draw it', () => {
  const map = new THREE.Texture();
  map.channel = 1;
  const soldier = skinned(new THREE.MeshStandardMaterial({ map }));
  const gun = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }));
  gun.castShadow = true;
  const leaf = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, side: THREE.BackSide }));
  leaf.castShadow = true;
  const crowd = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
  crowd.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(12), 3);
  crowd.castShadow = true;
  const tag = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  tag.castShadow = false;
  const hidden = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  hidden.castShadow = true;
  hidden.visible = false;
  const custom = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  custom.castShadow = true;
  custom.customDepthMaterial = new THREE.MeshDepthMaterial();
  const root = new THREE.Group();
  root.add(soldier, gun, leaf, crowd, tag, hidden, custom);

  const cache = new Map();
  const group = shadowCasterProxies(root, cache);
  const proxies = group.children;
  assert.equal(proxies.length, 6, 'every caster (a hidden one too: it may be shown later), never a non-caster');
  const of = (src) => proxies.find((p) => p.geometry === src.geometry);
  // The soldier: skinned on its own skeleton; a front-faced material casts from its back faces (PCF).
  const ps = of(soldier);
  assert.ok(ps.isSkinnedMesh && ps.skeleton === soldier.skeleton && ps.bindMatrix.equals(soldier.bindMatrix));
  assert.ok(ps.material.isMeshDepthMaterial);
  assert.equal(ps.material.side, THREE.BackSide);
  assert.equal(ps.material.map, map, 'the map is on the depth material (three copies it: the uv channel is in the key)');
  assert.ok(ps.frustumCulled === false);
  // Double-sided stays double-sided; a back-faced material casts from its fronts.
  assert.equal(of(gun).material.side, THREE.DoubleSide);
  assert.ok(!of(gun).isSkinnedMesh && !of(gun).isInstancedMesh);
  const pl = of(leaf);
  assert.equal(pl.material.side, THREE.FrontSide);
  assert.equal(pl.material.alphaTest, 0.5);
  // Instancing and instance colours are in the key too.
  const pc = of(crowd);
  assert.ok(pc.isInstancedMesh && pc.instanceColor === crowd.instanceColor);
  // A caster with its own depth material is warmed with that one.
  assert.equal(of(custom).material, custom.customDepthMaterial);
  // Depth materials are shared by everything that needs the same program, and kept between calls
  // (a material that went away would take its program with it).
  assert.equal(of(gun).material === ps.material, false);
  const again = shadowCasterProxies(root, cache).children;
  assert.equal(again.find((p) => p.geometry === soldier.geometry).material, ps.material);
  const sizeBefore = cache.size;
  const twin = skinned(new THREE.MeshStandardMaterial({ map }));
  const more = shadowCasterProxies(twin, cache).children;
  assert.equal(more[0].material, ps.material, 'a second soldier reuses the first one\'s depth material');
  assert.equal(cache.size, sizeBefore);
  // A shadow side set on the material wins.
  const forced = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ shadowSide: THREE.DoubleSide }));
  forced.castShadow = true;
  assert.equal(shadowCasterProxies(forced, cache).children[0].material.side, THREE.DoubleSide);
  // Nothing to cast: an empty group.
  assert.equal(shadowCasterProxies(tag, cache).children.length, 0);
});
