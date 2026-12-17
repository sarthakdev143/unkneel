// Name tags on screen (CONTRACT 9.9, polish 2; client/src/entities/tagLayout.js): teammates' tags
// never pile up on each other or on the crosshair ("NYBRANDT", cold-eyes playtest 2), a teammate out
// of sight is named smaller and fainter, and an enemy's tag still never shows through a wall.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { layoutTags, projectTag, CROSS_CLEAR_NEAR, CROSS_CLEAR_FAR, OCCLUDED_SCALE, DECLUTTER_HYSTERESIS } from '../client/src/entities/tagLayout.js';
import { createNameTags } from '../client/src/entities/nameTags.js';
import { createRemotePlayers } from '../client/src/entities/remotePlayers.js';
import { createSoldierPool } from '../client/src/entities/pool.js';
import { createKitMaterials } from '../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../client/src/models/character/weaponRack.js';
import { createEventBus } from '../shared/events.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { createWorld } from '../shared/sim/world.js';
import { TEAM, PFLAG } from '../shared/constants.js';

const W = 1366;
const H = 768;
/** A tag's screen item as the manager fills it: anchor (sx, sy), 34 px tall, letters half the width. */
const item = (sx, sy, dist, over = {}) => ({ sx, sy, hpx: 34, textW: 0.5, friendly: true, dist, occl: 0, onScreen: true, hidden: false, clear: 1, ...over });
const run = (items) => layoutTags(items, items.length, W, H, []);

test('tag layout: two teammates\' tags that overlap on screen: the nearer is drawn, the farther hidden (whichever comes first)', () => {
  const near = item(900, 340, 8);
  const far = item(905, 346, 14);
  run([far, near]);
  assert.equal(near.hidden, false);
  assert.equal(far.hidden, true);
  run([near, far]);
  assert.equal(near.hidden, false, 'the order they come in does not matter');
  assert.equal(far.hidden, true);
  // Apart on screen: both drawn.
  const a = item(500, 340, 8);
  const b = item(900, 340, 14);
  run([a, b]);
  assert.equal(a.hidden || b.hidden, false);
});

test('tag layout: a hidden tag comes back only once it clears by the hysteresis (no flicker at the edge)', () => {
  const near = item(900, 340, 8);
  const far = item(900, 340, 14);
  run([near, far]);
  assert.equal(far.hidden, true);
  // Just apart (letters 2 px clear of the pad): still hidden, it was hidden a frame ago.
  const width = near.x1 - near.x0;
  far.sx = near.sx + width + 3 + 2;
  run([near, far]);
  assert.equal(far.hidden, true, 'inside the hysteresis');
  far.sx = near.sx + width + 3 + DECLUTTER_HYSTERESIS + 2;
  run([near, far]);
  assert.equal(far.hidden, false, 'clear of it');
  far.sx = near.sx + width + 3 + 2;
  run([near, far]);
  assert.equal(far.hidden, false, 'shown stays shown until it really touches');
});

test('tag layout: two teammates shoulder to shoulder do not swap tags as their distances jitter; a clearly nearer one takes over', () => {
  const a = item(900, 340, 10);
  const b = item(903, 344, 10.2);
  run([a, b]);
  assert.equal(a.hidden, false);
  assert.equal(b.hidden, true);
  // A few centimetres the other way (the player strafing, a step): the shown tag stays.
  a.dist = 10.2;
  b.dist = 10.0;
  run([a, b]);
  assert.equal(a.hidden, false, 'no flip for 20 cm');
  assert.equal(b.hidden, true);
  // A metre nearer: the other one is named.
  b.dist = 9.0;
  run([a, b]);
  assert.equal(b.hidden, false);
  assert.equal(a.hidden, true);
});

test('tag layout: the crosshair stays clear: a teammate\'s tag over it is not drawn, fading in with distance from it', () => {
  const on = item(W / 2, H / 2 + 10, 10);
  run([on]);
  assert.equal(on.clear, 0, 'letters over the crosshair: not drawn');
  const edge = item(W / 2, H / 2 - CROSS_CLEAR_FAR * H - 1, 10);
  run([edge]);
  // The box's bottom is FRIEND_LO of its height above the anchor: further than CROSS_CLEAR_FAR from the centre.
  assert.equal(edge.clear, 1, 'out of the zone: drawn in full');
  const mid = item(W / 2, 0, 10);
  // Its letters' bottom half way between the near and far radii.
  mid.sy = H / 2 - ((CROSS_CLEAR_NEAR + CROSS_CLEAR_FAR) / 2) * H + 0.14 * 34;
  run([mid]);
  assert.ok(mid.clear > 0.2 && mid.clear < 0.8, `half way: ${mid.clear}`);
  // Never covering it from the side either.
  const side = item(W / 2 + 20, H / 2 + 40, 10);
  run([side]);
  assert.equal(side.clear, 0);
});

test('tag layout: an enemy under the crosshair keeps its tag and is placed before every teammate', () => {
  const enemy = item(W / 2, H / 2 - 30, 20, { friendly: false });
  const mate = item(W / 2 + 4, H / 2 - 40, 6);
  run([mate, enemy]);
  assert.equal(enemy.clear, 1, 'the crosshair rule is for teammates');
  assert.equal(enemy.hidden, false);
  // The teammate overlapping it is hidden even though it is nearer (and faded by the crosshair anyway).
  const mate2 = item(W / 2 + 4, H / 2 - 120, 6);
  const enemy2 = item(W / 2, H / 2 - 116, 20, { friendly: false });
  run([mate2, enemy2]);
  assert.equal(enemy2.hidden, false);
  assert.equal(mate2.hidden, true);
});

test('tag layout: a tag the crosshair keeps clear hides nothing behind it; off-screen tags take no part', () => {
  const ghost = item(W / 2, H / 2 + 6, 5);
  const behind = item(W / 2 + 10, H / 2 - 70, 12);
  run([ghost, behind]);
  assert.equal(ghost.clear, 0);
  assert.equal(behind.hidden, false, 'hidden by nothing that is drawn');
  const off = item(W / 2, H / 2, 3, { onScreen: false });
  const mate = item(W / 2, H / 2 - 200, 9);
  run([off, mate]);
  assert.equal(mate.hidden, false);
});

test('tag layout: a teammate out of sight has a smaller box (OCCLUDED_SCALE)', () => {
  const seen = item(400, 300, 10);
  const unseen = item(900, 300, 10, { occl: 1 });
  run([seen, unseen]);
  const ratio = (unseen.y1 - unseen.y0) / (seen.y1 - seen.y0);
  assert.ok(Math.abs(ratio - OCCLUDED_SCALE) < 1e-9, `${ratio}`);
});

test('tag projection: straight ahead is the centre, behind is off screen, a lens magnifies about the centre', () => {
  const cam = { px: 0, py: 1.6, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1, tanHalfFov: Math.tan((35 * Math.PI) / 180), aspect: W / H, w: W, h: H, zoom: 1 };
  const it = {};
  projectTag(it, 0, 1.6, -10, cam);
  assert.ok(Math.abs(it.sx - W / 2) < 1e-9 && Math.abs(it.sy - H / 2) < 1e-9 && it.onScreen && Math.abs(it.depth - 10) < 1e-9);
  projectTag(it, 0, 1.6, 10, cam);
  assert.equal(it.onScreen, false);
  // Agrees with three.js for a turned camera.
  const camera = new THREE.PerspectiveCamera(70, W / H, 0.05, 800);
  camera.position.set(3, 1.7, -2);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(-0.12, 0.7, 0);
  camera.updateMatrixWorld();
  const q = camera.quaternion;
  const c2 = { ...cam, px: 3, py: 1.7, pz: -2, qx: q.x, qy: q.y, qz: q.z, qw: q.w };
  const p = new THREE.Vector3(-4, 2.2, -9);
  projectTag(it, p.x, p.y, p.z, c2);
  const ndc = p.clone().project(camera);
  assert.ok(Math.abs(it.sx - ((ndc.x + 1) / 2) * W) < 1e-6 && Math.abs(it.sy - ((1 - ndc.y) / 2) * H) < 1e-6, `${it.sx},${it.sy} vs three`);
  // An 8x lens: an offset from the centre is eight times larger.
  projectTag(it, 0.1, 1.6, -10, { ...cam, zoom: 8, lensR: 0.455 * H });
  const scoped = it.sx - W / 2;
  projectTag(it, 0.1, 1.6, -10, cam);
  assert.ok(Math.abs(scoped - 8 * (it.sx - W / 2)) < 1e-9);
});

test('tag projection through a raised lens: inside the lens circle a tag is placed magnified; outside it, where the plain view shows, unmagnified', () => {
  const cam = { px: 0, py: 1.6, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1, tanHalfFov: Math.tan((35 * Math.PI) / 180), aspect: W / H, w: W, h: H, zoom: 8, lensR: 0.455 * H };
  const it = {};
  const plain = {};
  // 0.1 m off at 10 m: about 8 px plain, 66 px in the lens: inside its circle.
  projectTag(it, 0.1, 1.6, -10, cam);
  projectTag(plain, 0.1, 1.6, -10, { ...cam, zoom: 1 });
  assert.equal(it.lensed, true);
  assert.ok(Math.abs(it.sx - W / 2 - 8 * (plain.sx - W / 2)) < 1e-9);
  // 8 m off at 10 m: about 440 px plain, beyond the lens's 349 px: seen in the plain view around it.
  projectTag(it, 8, 1.6, -10, cam);
  projectTag(plain, 8, 1.6, -10, { ...cam, zoom: 1 });
  assert.equal(it.lensed, false);
  assert.ok(Math.abs(it.sx - plain.sx) < 1e-9 && Math.abs(it.sy - plain.sy) < 1e-9 && it.onScreen);
  // 3 m off at 10 m: magnified it falls outside the circle, plain it lies under the lens's picture:
  // nowhere to be seen, so it takes no place in the layout.
  projectTag(it, 3, 1.6, -10, cam);
  assert.equal(it.lensed, false);
  assert.equal(it.onScreen, false);
  // No lens: never lensed.
  projectTag(it, 0.1, 1.6, -10, { ...cam, zoom: 1 });
  assert.equal(it.lensed, false);
});

// ------------------------------------------------------------- the tags themselves ---
test('name tag: out of sight it is drawn smaller and fainter, fading out with distance; hidden or at the crosshair it fades away', () => {
  const tags = createNameTags();
  const tag = tags.create();
  tag.sprite.material.map = new THREE.Texture();
  tag.set('', true);
  tag.sprite.material.map = new THREE.Texture();
  tag.dist = 20;
  tag.update(1, false, true);
  const full = { y: tag.sprite.scale.y, a: tag.sprite.material.opacity };
  assert.equal(full.a, 1);
  tag.occl = 1;
  tag.update(1, false, true);
  assert.ok(Math.abs(tag.sprite.scale.y - full.y * OCCLUDED_SCALE) < 1e-9, 'smaller');
  assert.ok(tag.sprite.material.opacity < 0.7 && tag.sprite.material.opacity > 0.3, `fainter: ${tag.sprite.material.opacity}`);
  tag.dist = 70;
  tag.update(1, false, true);
  assert.equal(tag.sprite.visible, false, 'out of sight and far: gone');
  tag.occl = 0;
  tag.dist = 20;
  tag.update(1, false, true);
  tag.hidden = true;
  tag.update(1, false, true);
  assert.equal(tag.sprite.visible, false, 'hidden by a nearer tag');
  tag.hidden = false;
  tag.clear = 0;
  tag.update(1, false, true);
  assert.equal(tag.sprite.visible, false, 'over the crosshair');
  tag.clear = 0.5;
  tag.update(1, false, true);
  assert.ok(Math.abs(tag.sprite.material.opacity - 0.5) < 1e-9);
  tag.dispose();
  tags.dispose();
});

test('name tag: an enemy\'s is depth-tested and shows only under the crosshair (its getter already refuses walls)', () => {
  const tags = createNameTags();
  const tag = tags.create();
  tag.set('Rook', false);
  tag.sprite.material.map = new THREE.Texture();
  assert.equal(tag.sprite.material.depthTest, true, 'a wall in front hides it');
  tag.dist = 15;
  tag.update(1, false, true);
  assert.equal(tag.sprite.visible, false, 'not targeted: none');
  tag.update(1, true, true);
  assert.equal(tag.sprite.visible, true);
  tag.set('Vik', true);
  assert.equal(tag.sprite.material.depthTest, false, 'a teammate\'s goes through walls');
  tag.dispose();
  tags.dispose();
});

// ------------------------------------------------------------------- the manager ---
function pad() {
  const b = new MapBuilder({ id: 'tag_pad', name: 'Pad', blurb: 'Flat pad with one wall for the tag tests.' });
  b.bounds([-60, -0.5, -60], [60, 12, 60]);
  b.ground('concrete');
  b.seal();
  // A wall across the view 6 m ahead of the camera, x -3..3.
  b.box([-3, 0, -6.2], [3, 4, -5.8], 'concrete');
  return b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 });
}
const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const mate = (id, x, z) => ({ id, name: `Mate ${id}`, team: TEAM.ALPHA, isBot: true, enemy: false, alive: true, x, y: 0, z, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, flags: BASE, weaponId: 'kr7', health: 100 });

function manager(views, gameExtra = {}) {
  const scene = new THREE.Scene();
  const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
  const pool = createSoldierPool(() => env);
  const camera = new THREE.PerspectiveCamera(70, W / H, 0.05, 800);
  camera.position.set(0, 1.6, 0);
  camera.rotation.order = 'YXZ';
  const ctx = { events: createEventBus(), engine: { scene, camera }, world: createWorld(pad()), game: { getRemotePlayers: () => views, getCrosshairTarget: () => null, ...gameExtra } };
  env.ctx = ctx;
  const players = createRemotePlayers({ ctx, pool, tags: createNameTags() });
  players.setView(W, H);
  const frames = (n) => {
    for (let i = 0; i < n; i++) {
      players.update(1 / 60, { budget: 6 });
      // Node draws no canvas: every tag gets a texture once it exists.
      for (const v of views) {
        const t = players.get(v.id)?.tag;
        if (t && !t.sprite.material.map) t.sprite.material.map = new THREE.Texture();
      }
    }
  };
  return { players, frames, camera, dispose: () => { players.clear(); pool.dispose(); } };
}

test('manager: two teammates behind a wall in line with each other: the farther tag is hidden, the nearer drawn small and faint, clear of the crosshair', () => {
  // Off to the left of the crosshair (about 14 degrees), one behind the other: their tags overlap.
  const views = [mate(3, -2.5, -10), mate(5, -4, -16)];
  const m = manager(views);
  m.frames(90);
  const near = m.players.get(3).tag;
  const far = m.players.get(5).tag;
  assert.ok(near.occl > 0.95 && far.occl > 0.95, `both out of sight: ${near.occl}, ${far.occl}`);
  assert.equal(near.hidden, false);
  assert.equal(far.hidden, true, 'the farther one');
  assert.equal(far.sprite.visible, false);
  assert.equal(near.sprite.visible, true);
  assert.ok(near.sprite.material.opacity < 0.7, `faint: ${near.sprite.material.opacity}`);
  m.dispose();
});

test('manager: clear() and remove() drop the frame\'s tag scratch, so a disposed tag (and its canvas) is not kept alive until the next frame', () => {
  const views = [mate(3, 0, -12), mate(5, 4, -14)];
  const m = manager(views);
  m.frames(3);
  let [tagged, laid] = m.players.tagScratch();
  assert.ok(tagged.length >= 2 && laid.length >= 2, `both tagged this frame: ${tagged.length}, ${laid.length}`);
  // A player leaving between matches (PLAYER_LEFT, entities/index.js) removes its entry.
  m.players.remove(3);
  [tagged, laid] = m.players.tagScratch();
  assert.equal(tagged.length, 0, 'remove: no entry held by the scratch');
  assert.equal(laid.length, 0, 'remove: no tag held by the scratch');
  m.frames(3);
  assert.ok(m.players.tagScratch()[0].length >= 1, 'the rest of the roster is tagged again next frame');
  m.players.clear();
  [tagged, laid] = m.players.tagScratch();
  assert.equal(tagged.length, 0, 'clear: no entry held by the scratch');
  assert.equal(laid.length, 0, 'clear: no tag held by the scratch');
  m.dispose();
});

test('manager, scoped: a tag in the lens keeps its usual size on screen; one in the plain view around it is the plain size of its smaller sprite', () => {
  // An 8x lens fully up (lensZoom: the overlay up, tan of the view's half FOV over the scope's).
  const views = [mate(3, 0.15, -12), mate(5, 9, -12)];
  const m = manager(views, { getScopeOverlay: () => 1, getLocalView: () => ({ fov: 70, scopeFov: (2 * Math.atan(Math.tan((35 * Math.PI) / 180) / 8) * 180) / Math.PI }) });
  m.frames(3);
  const inLens = m.players.get(3).tag;
  const beside = m.players.get(5).tag;
  assert.ok(Math.abs(inLens.zoom - 8) < 1e-6, `the lens's zoom: ${inLens.zoom}`);
  assert.equal(inLens.lensed, true);
  assert.equal(beside.lensed, false);
  assert.equal(beside.onScreen, true, 'beside the lens: in the plain view');
  // The tag's height on screen: its angle times the focal length in the lens, an eighth of that beside it.
  const focal = H / (2 * Math.tan((35 * Math.PI) / 180));
  assert.ok(Math.abs(inLens.hpx - inLens.angle * focal * (Math.min(55, Math.max(3.5, inLens.dist)) / inLens.depth)) < 0.5, `in the lens: ${inLens.hpx}`);
  assert.ok(Math.abs(beside.hpx * 8 - beside.angle * focal * (Math.min(55, Math.max(3.5, beside.dist)) / beside.depth)) < 0.5, `beside it: ${beside.hpx}`);
  m.dispose();
});

test('manager: a teammate in sight is drawn in full; one straight ahead behind the crosshair is not drawn', () => {
  const views = [mate(3, 8, -12), mate(5, 0, -20)];
  const m = manager(views);
  m.frames(90);
  const seen = m.players.get(3).tag;
  assert.ok(seen.occl < 0.05, `in sight: ${seen.occl}`);
  assert.equal(seen.sprite.visible, true);
  assert.ok(seen.sprite.material.opacity > 0.99, `in full: ${seen.sprite.material.opacity}`);
  // Mate 5 stands on the crosshair line, its tag just above the centre of the view.
  m.camera.rotation.set(-0.02, 0, 0);
  m.frames(60);
  assert.equal(m.players.get(5).tag.clear, 0);
  assert.equal(m.players.get(5).tag.sprite.visible, false);
  m.dispose();
});
