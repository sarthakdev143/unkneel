import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSiteMarker } from '../client/src/entities/siteMarker.js';
import { createBombMarker } from '../client/src/entities/bombMarker.js';

const active = { index: 2, min: [-5, -5], max: [5, 5], inRelocation: true, nextMin: [10, -3], nextMax: [16, 3] };

test('rings follow the floor under each centre across snapshots, maps and planting', () => {
  let reads = 0;
  let map = {
    sites: [active],
    get solids() {
      reads++;
      return [
        { kind: 'floor', min: [-10, -2, -10], max: [20, -1, 10] },
        { kind: 'floor', min: [10, -1, -4], max: [16, 3, 4] },
        { kind: 'floor', min: [4, 5, 3], max: [10, 6, 8] },
        { kind: 'block', min: [-1, -1, -1], max: [1, 8, 1] },
        { kind: 'barrier', min: [-50, 15, -50], max: [50, 16, 50] },
      ];
    },
  };
  const bomb = { state: 'carried' };
  const ctx = { game: { getSiteState: () => structuredClone(active), getBombState: () => bomb } };
  const hill = createSiteMarker(ctx, () => map);
  const demo = createBombMarker(ctx, () => map);
  const ring = hill.group.getObjectByName('stronghold-site-ring');
  const next = hill.group.getObjectByName('stronghold-site-next-ring');
  const site = demo.group.getObjectByName('bomb-site-ring');
  hill.update();
  demo.update(0);
  assert.equal(ring.position.y, -1 + 0.06);
  assert.equal(next.position.y, 3 + 0.06);
  assert.ok(next.scale.x < ring.scale.x);
  assert.equal(site.position.y, ring.position.y);
  const initial = reads;
  hill.update();
  demo.update(0);
  assert.equal(reads, initial);
  Object.assign(bomb, { state: 'planted', x: 1, y: 4, z: 1 });
  demo.update(0);
  assert.equal(site.position.y, ring.position.y);
  assert.equal(demo.group.getObjectByName('bomb-planted').position.y, 4.02);
  map = { sites: [active], solids: [{ kind: 'step', min: [-2, -6, -2], max: [2, -2, 2] }] };
  hill.update();
  demo.update(0);
  assert.equal(ring.position.y, -2 + 0.06);
  assert.equal(site.position.y, ring.position.y);
  hill.dispose();
  demo.dispose();
});

test('markers never show a blank square without a canvas context', () => {
  const game = { getSiteState: () => active, getBombState: () => ({ state: 'carried' }) };
  for (const create of [createSiteMarker, createBombMarker]) {
    const marker = create({ game }, () => ({ sites: [active] }));
    marker.update(0);
    assert.equal(marker.group.getObjectByProperty('isSprite', true).visible, false);
    marker.dispose();
  }
});

test('letters have a mapped material before warmup and survive rotation until teardown', (t) => {
  const letters = [];
  const g = { strokeText() {}, fillText(letter) { letters.push(letter); } };
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => g }) };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const state = { ...active };
  const game = { getSiteState: () => state, getBombState: () => ({ state: 'carried' }) };
  const map = { sites: [active] };
  for (const create of [createSiteMarker, createBombMarker]) {
    const marker = create({ game }, () => map);
    const sprite = marker.group.getObjectByProperty('isSprite', true);
    assert.ok(sprite.material.map);
    marker.update(0);
    const tex = sprite.material.map;
    assert.equal(tex.magFilter, THREE.LinearFilter);
    let releases = 0;
    tex.addEventListener('dispose', () => releases++);
    if (create === createSiteMarker) {
      assert.ok(letters.includes('C'));
      state.index = 1;
      marker.update(0);
      assert.notEqual(sprite.material.map, tex);
      state.index = 2;
      marker.update(0);
      assert.equal(sprite.material.map, tex);
      assert.equal(releases, 0);
    }
    let freed = 0;
    const model = marker.group.getObjectByName('bomb-planted');
    for (const mesh of model?.children || []) {
      mesh.material.addEventListener('dispose', () => freed++);
      mesh.geometry.addEventListener('dispose', () => freed++);
    }
    marker.dispose();
    assert.equal(releases, 1);
    if (model) assert.equal(freed, model.children.length * 2);
  }
});
