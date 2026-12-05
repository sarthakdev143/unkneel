// The MOST WANTED marker (CONTRACT 9.9 "Bounty marker"): one depth-tested sprite over an enemy holder's head, shown
// only while its head is in sight, the size of its name tag's letters' third, over the name when the name shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createBountyMarker, MARKER_SHARE, MARKER_GAP, MARKER_HIGH } from '../client/src/entities/bountyMarker.js';
import { RENDER_ORDER } from '../shared/constants.js';
import { EQUIPMENT } from '../shared/weapons.js';
import { segmentBlockedBySmoke } from '../shared/ballistics.js';

function setup() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 500);
  const sight = { clear: true, calls: 0 };
  const ctx = { engine: { scene, camera }, world: { sightLine: () => (sight.calls++, sight.clear) } };
  const tag = { friendly: false, x: 10, y: 1.9, z: -5, wy: 2.05, wh: 0.6, measure() {}, sprite: { visible: false, material: { opacity: 0 } } };
  const players = { placedTag: (id) => (id === 4 ? tag : null) };
  const marker = createBountyMarker(ctx, { map: new THREE.Texture() });
  return { scene, ctx, sight, tag, players, marker };
}
const frames = (m, players, holder, n = 30) => {
  for (let i = 0; i < n; i++) m.update(1 / 60, players, holder);
};

test('one sprite in the scene, depth-tested, drawn with the name tags', () => {
  const { scene, marker } = setup();
  assert.equal(scene.children.filter((o) => o.name === 'bounty-marker').length, 1);
  assert.equal(marker.sprite.material.depthTest, true, 'walls hide it');
  assert.equal(marker.sprite.material.depthWrite, false);
  assert.equal(marker.sprite.renderOrder, RENDER_ORDER.NAME_TAG);
  assert.equal(marker.sprite.visible, false);
});

test('an enemy holder in sight: it fades in on the helmet, MARKER_SHARE of a tag tall; out of sight it fades out', () => {
  const { marker, players, tag, sight } = setup();
  frames(marker, players, 4);
  assert.equal(marker.sprite.visible, true);
  assert.ok(marker.sprite.material.opacity > 0.95);
  assert.ok(Math.abs(marker.sprite.scale.y - tag.wh * MARKER_SHARE) < 1e-9);
  assert.ok(Math.abs(marker.sprite.position.y - (tag.y + MARKER_GAP)) < 1e-6, 'just on the helmet');
  assert.ok(MARKER_SHARE >= 0.5, 'readable: about 14 px at 1280 x 720 (a third of a tag was a 7 px dot)');
  assert.ok(sight.calls < 30, 'the sight line a few times a second, not every frame');
  sight.clear = false;
  frames(marker, players, 4, 60);
  assert.equal(marker.sprite.visible, false, 'behind a wall: gone');
  assert.equal(marker.state().inSight, false);
});

test('over the name while the enemy\'s tag shows (under the crosshair), so the two never overlap', () => {
  const { marker, players, tag } = setup();
  tag.sprite.visible = true;
  tag.sprite.material.opacity = 1;
  frames(marker, players, 4, 60);
  assert.ok(Math.abs(marker.sprite.position.y - (tag.wy + tag.wh * MARKER_HIGH)) < 0.01);
});

test('nobody, a teammate, or a holder not drawn this frame: no marker', () => {
  const { marker, players, tag } = setup();
  frames(marker, players, 0);
  assert.equal(marker.sprite.visible, false);
  frames(marker, players, 7);
  assert.equal(marker.sprite.visible, false, 'no tag placed for that id');
  tag.friendly = true;
  frames(marker, players, 4);
  assert.equal(marker.sprite.visible, false, 'a teammate holds it');
  tag.friendly = false;
  frames(marker, players, 4);
  assert.equal(marker.sprite.visible, true);
  marker.hide();
  assert.equal(marker.sprite.visible, false);
  marker.dispose();
});

test('never through smoke: a cloud between the camera and the head hides it, as it hides a name tag and the crosshair target', () => {
  const { ctx, marker, players, tag } = setup();
  const T = 100000;
  ctx.engine.camera.position.set(0, 1.6, -5);
  // Half-way between the camera and the head, at its full size.
  const smoke = { id: 1, x: 5, y: 1.7, z: -5, radius: EQUIPMENT.smoke.radius, until: T + 8000 };
  ctx.game = { getSmokes: () => [], getServerTime: () => T };
  frames(marker, players, 4);
  assert.equal(marker.sprite.visible, true, 'clear air: shown');
  assert.ok(segmentBlockedBySmoke(0, 1.6, -5, tag.x, tag.y - 0.28, tag.z, [smoke], T), 'the cloud does stand between');
  ctx.game.getSmokes = () => [smoke];
  frames(marker, players, 4, 60);
  assert.equal(marker.sprite.visible, false, 'behind smoke: gone');
  assert.equal(marker.state().inSight, false);
});
