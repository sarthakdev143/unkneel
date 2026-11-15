// Stage data per map (client/src/game/stages.js): every slot of the lineup and the podium stands
// on flat, level ground with nothing in it (no soldier in a crate), the camera is in the open,
// sees every head unobstructed, frames every soldier head to boot, and slot 0 is the one nearest
// to it, facing it. Checked against each map's own solids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, LAYOUTS, KIND_LAYOUT, STAGE_KINDS, slotWorld, shotWorld } from '../client/src/game/stages.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld, createRayHit } from '../shared/sim/world.js';
import { SOLID } from '../shared/constants.js';
import { simStatus } from '../shared/simStatus.js';

const MAPS = ['drydock', 'sandhaven', 'testrange'];
/** Everything a soldier and the gun in his hands take up around his slot (metres). */
const BODY_HALF = 0.5;
const BODY_TOP = 1.95;
const HEAD = 1.62;
/** Visible solids only: player clips are invisible (a mask skips solids that have its bits). */
const VISIBLE = SOLID.CLIP;
const skip = simStatus().world ? false : 'world.js is a placeholder';

test('stage data: every map has a lobby and a podium, lights with the key light first, and a focus', () => {
  for (const id of MAPS) {
    const data = STAGES[id];
    assert.ok(data, `${id} has stage data`);
    for (const kind of STAGE_KINDS) {
      const spot = data[kind];
      assert.ok(spot && spot.origin && spot.shot, `${id} ${kind}`);
      for (const k of ['x', 'z', 'yaw']) assert.ok(Number.isFinite(spot.origin[k]), `${id} ${kind} origin.${k}`);
      for (const k of ['dist', 'height', 'fov']) assert.ok(Number.isFinite(spot.shot[k]) && spot.shot[k] > 0, `${id} ${kind} shot.${k}`);
    }
    assert.ok(Array.isArray(data.lights) && data.lights.length >= 1 && data.lights.length <= 6, `${id}: 1..6 stage lights`);
    for (const l of data.lights) {
      assert.ok(l.kind === 'spot' || l.kind === 'point');
      assert.ok(Array.isArray(l.pos) && l.pos.length === 3 && l.pos.every(Number.isFinite));
      assert.ok(l.intensity > 0 && l.range > 0);
    }
    const f = data.focus;
    assert.ok(f && f.distance > 0 && f.range > 0 && f.strength > 0 && f.strength <= 1, `${id}: focus`);
  }
});

test('stage data: every slot on flat, clear ground; the camera in the open, framing every soldier, slot 0 nearest and facing it, every head in plain view', { skip }, async () => {
  const hit = createRayHit();
  for (const id of MAPS) {
    const mapDef = await loadMap(id);
    const world = createWorld(mapDef);
    for (const kind of STAGE_KINDS) {
      const spot = STAGES[id][kind];
      const lay = LAYOUTS[KIND_LAYOUT[kind]];
      const at = `${id} ${kind}`;
      assert.ok(world.groundAt(spot.origin.x, (spot.origin.y || 0) + 1.5, spot.origin.z, 4, hit), `${at}: ground under the origin`);
      const gy = hit.y;
      const cam = shotWorld(spot.origin, spot.shot, gy);
      const [bx0, by0, bz0] = mapDef.bounds.min;
      const [bx1, by1, bz1] = mapDef.bounds.max;
      assert.ok(cam.x > bx0 && cam.x < bx1 && cam.z > bz0 && cam.z < bz1 && cam.y > by0 && cam.y < by1, `${at}: the camera inside the map`);
      assert.equal(world.overlapBox(cam.x - 0.25, cam.y - 0.25, cam.z - 0.25, cam.x + 0.25, cam.y + 0.25, cam.z + 0.25, VISIBLE), false, `${at}: the camera is in the open`);
      const slots = lay.slots.map((s) => slotWorld(spot.origin, s));
      slots.forEach((p, i) => {
        // Level within 2 cm under the whole footprint.
        for (const [dx, dz] of [[0, 0], [-BODY_HALF, -BODY_HALF], [BODY_HALF, -BODY_HALF], [-BODY_HALF, BODY_HALF], [BODY_HALF, BODY_HALF]]) {
          assert.ok(world.groundAt(p.x + dx, gy + 1, p.z + dz, 2, hit), `${at} slot ${i}: ground at ${dx},${dz}`);
          assert.ok(Math.abs(hit.y - gy) <= 0.02, `${at} slot ${i}: the ground is ${(hit.y - gy).toFixed(3)} m off level at ${dx},${dz}`);
        }
        assert.equal(world.overlapBox(p.x - BODY_HALF, gy + 0.05, p.z - BODY_HALF, p.x + BODY_HALF, gy + BODY_TOP, p.z + BODY_HALF, VISIBLE), false, `${at} slot ${i}: something stands in the soldier's place`);
        // Nothing between the camera and the head.
        const hx = p.x - cam.x;
        const hy = gy + HEAD - cam.y;
        const hz = p.z - cam.z;
        const d = Math.hypot(hx, hy, hz);
        assert.equal(world.raycast(cam.x, cam.y, cam.z, hx / d, hy / d, hz / d, d - 0.2, VISIBLE, hit), false, `${at} slot ${i}: the view of the head is blocked`);
        // Framed at 16:9 (the narrowest common screen), head and feet, with a 4% margin.
        for (const y of [gy + 0.05, gy + 1.8]) {
          const v = view(cam, p.x, y, p.z);
          assert.ok(v.depth > 0.5, `${at} slot ${i}: in front of the camera`);
          const half = Math.tan((cam.fov * Math.PI) / 360);
          assert.ok(Math.abs(v.y / v.depth) <= half * 0.96, `${at} slot ${i}: ${y === gy + 0.05 ? 'feet' : 'head'} out of the frame vertically`);
          assert.ok(Math.abs(v.x / v.depth) <= half * (16 / 9) * 0.96, `${at} slot ${i}: out of the frame sideways`);
        }
      });
      const dist = slots.map((p) => Math.hypot(p.x - cam.x, p.z - cam.z));
      assert.equal(dist.indexOf(Math.min(...dist)), 0, `${at}: slot 0 is the nearest to the camera`);
      // Slot 0 faces the camera (yaw 0 faces -Z; forward = (-sin yaw, -cos yaw)).
      const f = [-Math.sin(slots[0].yaw), -Math.cos(slots[0].yaw)];
      const to = [cam.x - slots[0].x, cam.z - slots[0].z];
      const len = Math.hypot(to[0], to[1]);
      assert.ok((f[0] * to[0] + f[1] * to[1]) / len > 0.95, `${at}: slot 0 faces the camera`);
    }
  }
});

/** A world point in the camera's frame: x right, y up, depth forward. */
function view(cam, x, y, z) {
  const dx = x - cam.x;
  const dy = y - cam.y;
  const dz = z - cam.z;
  // Undo yaw (about Y) then pitch (about X); the camera looks along -Z.
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const x1 = dx * cy - dz * sy;
  const z1 = dx * sy + dz * cy;
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const y2 = dy * cp + z1 * sp;
  const z2 = -dy * sp + z1 * cp;
  return { x: x1, y: y2, depth: -z2 };
}
