import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SURFACE_LIST, SURFACE_IDS, SURFACES, FOOTSTEP_CLASSES, IMPACT_CLASSES, getSurface, getSurfaceByIndex, surfaceIndex, isSurfaceId, resolveTint } from '../shared/materials.js';
import { PROP_LIST, PROP_IDS, PROPS, PROP_CATEGORIES, getProp, isPropId, rotateQuarter, propWorldBoxes, yawToQuarter } from '../shared/props.js';
import { MOVE, MEDAL, MEDALS, medalIds, BUTTON, BUTTON_MASK, LEAN_BUTTONS, PFLAG, SOLID, RAY, DECAL_KINDS, HITBOX, TICK_RATE, DT, SNAPSHOT_EVERY, ROOM_CODE_ALPHABET, MODE_IDS, SCORE_LIMITS, DEFAULT_SCORE_LIMIT, TIME_LIMITS, DEFAULT_TIME_LIMIT } from '../shared/constants.js';
import { eyeHeight, hullHeight, getEyePos, hitboxLayout, chestHeight, headHeight, zoneCenter, leanAmount, leanOffset, leanRoll } from '../shared/pose.js';

test('surface catalogue has the 20 spec surfaces, then the photo surfaces of Cordon (4) and Bluestone (5) (maps 2026-11-30), with complete data', () => {
  assert.deepEqual(SURFACE_IDS, ['concrete', 'concrete_dark', 'asphalt', 'dirt', 'sand', 'gravel', 'brick', 'plaster', 'sandstone', 'metal_plate', 'metal_corrugated', 'metal_rust', 'wood_planks', 'wood_crate', 'tile', 'glass', 'rubber', 'fabric', 'sandbag', 'painted_metal', 'city_brick', 'city_asphalt', 'city_pavement', 'city_concrete', 'granite', 'granite_block', 'quarry_ground', 'steel_plate', 'steel_corrugated', 'quarry_gravel']);
  SURFACE_LIST.forEach((s, i) => {
    assert.equal(s.index, i);
    assert.equal(surfaceIndex(s.id), i);
    assert.equal(getSurfaceByIndex(i), s);
    assert.equal(getSurface(s.id), s);
    assert.ok(FOOTSTEP_CLASSES.includes(s.footstep), `${s.id} footstep`);
    assert.ok(IMPACT_CLASSES.includes(s.impact) && s.impact !== 'flesh', `${s.id} impact`);
    assert.ok(s.penCost > 0, `${s.id} penCost`);
    assert.ok(s.bounce >= 0 && s.bounce <= 1);
    assert.ok(s.tints.length >= 1);
    for (const t of s.tints) assert.ok(Number.isInteger(t) && t >= 0x101010 && t <= 0xffffff);
    assert.ok(s.name.length > 0);
  });
  assert.equal(getSurface('nope'), SURFACES.concrete);
  assert.equal(getSurfaceByIndex(999), SURFACES.concrete);
  assert.equal(surfaceIndex('nope'), -1);
  assert.equal(isSurfaceId('plaster'), true);
  assert.equal(isSurfaceId('toString'), false);
  for (const c of FOOTSTEP_CLASSES) assert.ok(SURFACE_LIST.some((s) => s.footstep === c), `footstep class ${c} is used`);
});

test('resolveTint: palette index, explicit colour, default', () => {
  assert.equal(resolveTint('plaster'), SURFACES.plaster.tints[0]);
  assert.equal(resolveTint('plaster', null), SURFACES.plaster.tints[0]);
  assert.equal(resolveTint('plaster', 2), SURFACES.plaster.tints[2]);
  assert.equal(resolveTint('glass', 9), SURFACES.glass.tints[0], 'index clamps to the palette');
  assert.equal(resolveTint('plaster', 0x8899aa), 0x8899aa);
});

test('prop catalogue: every prop is complete and its boxes fit its size', () => {
  assert.ok(PROP_LIST.length >= 50);
  assert.equal(new Set(PROP_IDS).size, PROP_IDS.length, 'unique ids');
  const required = ['container_20', 'container_40', 'crate_wood_s', 'crate_wood_m', 'crate_wood_l', 'ammo_crate', 'pallet', 'pallet_stack', 'barrel', 'jersey_barrier', 'sandbag_wall', 'hesco', 'concrete_block', 'dumpster', 'sedan', 'pickup', 'cargo_truck', 'forklift', 'tyre_stack', 'cable_spool', 'generator', 'ac_unit', 'street_light', 'power_pole', 'fence_chainlink', 'fence_metal', 'market_stall', 'table', 'shelf_rack', 'awning', 'tarp', 'water_tank', 'antenna', 'bollard', 'traffic_cone', 'rubble_pile', 'bush', 'palm_tree', 'dead_tree', 'burning_barrel', 'flag_pole', 'sign_board', 'pipe_run', 'gantry_crane'];
  for (const id of required) assert.ok(isPropId(id), `spec prop ${id}`);
  PROP_LIST.forEach((p, i) => {
    assert.equal(p.index, i);
    assert.equal(getProp(p.id), p);
    assert.ok(PROP_CATEGORIES.includes(p.category), `${p.id} category`);
    assert.ok(isSurfaceId(p.surface), `${p.id} surface`);
    assert.ok(p.desc.length > 20, `${p.id} has a visual brief`);
    assert.ok(p.variants.length >= 1 && new Set(p.variants).size === p.variants.length);
    assert.equal(p.size.length, 3);
    for (const v of p.size) assert.ok(v > 0);
    if (!p.collide) {
      assert.equal(p.boxes.length, 0, `${p.id}: decorative props have no boxes`);
      assert.equal(p.bulletPass, true, `${p.id}: decorative props never stop bullets`);
      assert.equal(p.penetrable, false);
    } else {
      assert.ok(p.boxes.length >= 1, `${p.id} has collision`);
      assert.equal(p.anyYaw, false, `${p.id}: colliding props rotate in quarter turns`);
    }
    for (const b of p.boxes) {
      assert.ok(isSurfaceId(b.surface));
      assert.ok(b.pen > 0, `${p.id} box pen`);
      // A box is at least 5 cm thick; the comparison is float-noisy exactly at 5 cm (0.05 is not
      // exact in binary), so a 5 cm box is allowed and only a thinner one fails.
      for (let a = 0; a < 3; a++) assert.ok(b.max[a] - b.min[a] >= 0.05 - 1e-9, `${p.id} box is not degenerate`);
      // A player clip may rise above the model (it only keeps players off it).
      assert.ok(b.min[1] >= 0 && (b.clip || b.max[1] <= p.size[1] + 1e-9), `${p.id} box inside its height`);
      assert.equal(typeof b.clip, 'boolean', `${p.id} box.clip`);
      if (b.clip) assert.ok(b.decals === false && b.pen === Infinity, `${p.id}: a clip takes no decals`);
      // A box lies inside the prop's size and is no bigger than it. It may sit off-centre: an
      // imported kit part keeps the asset's own pivot (the compressor's tank is 20 cm behind its
      // origin), and the collider has to hold the machine where it is drawn (13.5).
      assert.ok(b.min[0] >= -p.size[0] - 1e-9 && b.max[0] <= p.size[0] + 1e-9, `${p.id} box inside its width`);
      assert.ok(b.max[0] - b.min[0] <= p.size[0] + 1e-9, `${p.id} box no wider than its prop`);
      assert.ok(b.min[2] >= -p.size[2] - 1e-9 && b.max[2] <= p.size[2] + 1e-9, `${p.id} box inside its depth`);
      assert.ok(b.max[2] - b.min[2] <= p.size[2] + 1e-9, `${p.id} box no deeper than its prop`);
    }
    assert.equal(p.penetrable, p.boxes.some((b) => Number.isFinite(b.pen)));
    if (p.light) assert.ok(p.light.range > 0 && p.light.intensity > 0 && p.light.offset.length === 3);
    assert.ok(p.emitter === null || ['generator', 'ac', 'fire'].includes(p.emitter));
  });
  assert.equal(getProp('nope'), null);
  assert.equal(PROPS.fence_chainlink.bulletPass, true);
  assert.equal(PROPS.fence_chainlink.collide, true);
  assert.equal(PROPS.crate_wood_m.size[1], 1.0, 'the medium crate is exactly jumpable');
  assert.ok(PROPS.crate_wood_m.size[1] <= (MOVE.JUMP_VELOCITY ** 2) / (2 * MOVE.GRAVITY));
  assert.equal(PROPS.container_20.penetrable, false);
  assert.equal(PROPS.crate_wood_s.penetrable, true);
  assert.equal(PROPS.container_20_open.boxes.length, 5);
  assert.equal(PROPS.gantry_crane.boxes.length, 4);
  for (const id of ['pallet', 'ammo_crate']) assert.ok(PROPS[id].size[1] <= MOVE.STEP_UP, `${id} can be walked onto`);
});

test('a forklift is no stepping stone: a player clip over it, too high to jump onto from mantled cover', async () => {
  const clips = PROPS.forklift.boxes.filter((b) => b.clip);
  assert.equal(clips.length, 1);
  const [clip] = clips;
  const apex = (MOVE.JUMP_VELOCITY * MOVE.JUMP_VELOCITY) / (2 * MOVE.GRAVITY);
  assert.ok(clip.max[1] >= MOVE.MANTLE_TOP + apex + 0.05, `clip top ${clip.max[1]} clears a jump from the highest mantled ledge`);
  for (const b of PROPS.forklift.boxes.filter((q) => !q.clip)) {
    for (const a of [0, 2]) assert.ok(clip.min[a] <= b.min[a] + 1e-9 && clip.max[a] >= b.max[a] - 1e-9, 'it covers the body and the mast');
  }
  // In a map: it stops players only.
  const { MapBuilder } = await import('../shared/maps/builder.js');
  const mb = new MapBuilder({ id: 'clip', name: 'Clip' });
  mb.bounds([-5, -0.5, -5], [5, 5, 5]);
  mb.ground('concrete');
  mb.prop('forklift', 0, 0, 0, 0);
  const def = mb.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false });
  const solid = def.solids.find((s) => s.kind === 'prop' && (s.flags & SOLID.CLIP) !== 0);
  assert.ok(solid, 'the clip is a solid, marked as one');
  assert.equal(def.solids.filter((s) => s.flags & SOLID.CLIP).length, 1, 'only the clip box');
  assert.equal(solid.flags & RAY.PLAYER, 0, 'movement collides with it');
  assert.notEqual(solid.flags & RAY.OBJECT, 0, 'grenades, shells, bodies and the camera pass it');
  assert.ok(solid.flags & SOLID.BULLET_PASS && solid.flags & SOLID.NO_DECAL && solid.flags & SOLID.NO_RENDER, 'bullets, sight and decals pass, nothing draws it');
});

test('quarter-turn rotation matches the yaw convention', () => {
  // "+ 0" folds -0 into 0 so deepEqual compares values, not signs of zero.
  const rq = (x, z, q) => rotateQuarter(x, z, q, [0, 0]).map((v) => v + 0);
  assert.deepEqual(rq(0, -1, 0), [0, -1]);
  assert.deepEqual(rq(0, -1, 1), [-1, 0], 'yaw +90 turns the front (-Z) toward -X');
  assert.deepEqual(rq(0, -1, 2), [0, 1]);
  assert.deepEqual(rq(0, -1, 3), [1, 0]);
  assert.deepEqual(rq(2, 3, -1), rq(2, 3, 3));
  assert.deepEqual(rq(2, 3, 5), rq(2, 3, 1));
  assert.deepEqual(rq(2, 3, 1), [3, -2]);
  assert.equal(yawToQuarter(0), 0);
  assert.equal(yawToQuarter(Math.PI / 2), 1);
  assert.equal(yawToQuarter(-Math.PI / 2), 3);
  assert.equal(yawToQuarter(Math.PI), 2);
  assert.equal(yawToQuarter(-Math.PI), 2);
  assert.equal(yawToQuarter(0.3), null);
  const c = PROPS.container_20;
  const b0 = propWorldBoxes(c, 10, 1, -5, 0)[0];
  assert.deepEqual(b0.min, [10 - 3.03, 1, -5 - 1.22]);
  assert.deepEqual(b0.max, [10 + 3.03, 1 + 2.59, -5 + 1.22]);
  const b1 = propWorldBoxes(c, 10, 1, -5, 1)[0];
  assert.deepEqual(b1.min, [10 - 1.22, 1, -5 - 3.03]);
  assert.deepEqual(b1.max, [10 + 1.22, 1 + 2.59, -5 + 3.03]);
  // Sedan cabin sits behind the bonnet (front = -Z); at yaw 180 it flips.
  const cab0 = propWorldBoxes(PROPS.sedan, 0, 0, 0, 0)[1];
  const cab2 = propWorldBoxes(PROPS.sedan, 0, 0, 0, 2)[1];
  assert.ok((cab0.min[2] + cab0.max[2]) / 2 > 0);
  assert.ok((cab2.min[2] + cab2.max[2]) / 2 < 0);
  for (const b of [b0, b1, cab0, cab2]) for (let a = 0; a < 3; a++) assert.ok(b.max[a] > b.min[a]);
});

test('constants are self-consistent', () => {
  assert.equal(TICK_RATE, 60);
  assert.equal(DT, 1 / 60);
  assert.equal(SNAPSHOT_EVERY, 2);
  const bits = Object.values(BUTTON);
  assert.equal(bits.length, 16, 'the 13 action buttons, TAC_SPRINT and the two leans');
  assert.equal(bits.reduce((a, b) => a | b, 0), BUTTON_MASK);
  assert.equal(BUTTON_MASK, 65535);
  assert.equal(LEAN_BUTTONS, 49152);
  assert.equal(LEAN_BUTTONS, BUTTON.LEAN_LEFT | BUTTON.LEAN_RIGHT);
  for (const group of [BUTTON, PFLAG, SOLID, MEDAL]) {
    const vals = Object.values(group);
    assert.equal(new Set(vals).size, vals.length);
    for (const v of vals) assert.equal(v & (v - 1), 0, 'single bit');
  }
  assert.equal(RAY.BULLET, SOLID.BULLET_PASS);
  assert.equal(RAY.PLAYER, SOLID.PLAYER_PASS);
  assert.equal(MEDALS.length, Object.keys(MEDAL).length);
  assert.deepEqual(MEDALS.map((m) => m.bit).sort((a, b) => a - b), Object.values(MEDAL).sort((a, b) => a - b));
  assert.deepEqual(medalIds(MEDAL.HEADSHOT | MEDAL.FIRST_BLOOD), ['first_blood', 'headshot']);
  assert.deepEqual(medalIds(0), []);
  assert.equal(new Set(DECAL_KINDS).size, DECAL_KINDS.length);
  assert.equal(ROOM_CODE_ALPHABET.length, 31);
  for (const ch of 'ILO01') assert.ok(!ROOM_CODE_ALPHABET.includes(ch));
  for (const id of MODE_IDS) assert.ok(SCORE_LIMITS[id].includes(DEFAULT_SCORE_LIMIT[id]), id);
  assert.ok(TIME_LIMITS.includes(DEFAULT_TIME_LIMIT));
  assert.ok(HITBOX.STAND.headY + HITBOX.HEAD_RADIUS <= MOVE.HULL_STAND + 1e-9);
  assert.ok(HITBOX.CROUCH.headY + HITBOX.HEAD_RADIUS <= MOVE.HULL_CROUCH + 1e-9);
  assert.ok(HITBOX.TORSO_RADIUS <= MOVE.HULL_HALF);
});

test('lean helpers: eased amount, eye offset along the right vector, roll; the eye of a state without lean is unchanged', () => {
  const near = (a, b, eps = 1e-12) => Math.abs(a - b) <= eps;
  const ins = [0, 0.25, 0.5, 0.75, 1, -0.5, 2, -3];
  const outs = [0, 0.125, 0.5, 0.875, 1, -0.5, 1, -1];
  ins.forEach((v, i) => assert.equal(leanAmount(v), outs[i], `leanAmount(${v})`));
  const o = { x: 9, y: 9, z: 9 };
  const nearV = (v, x, y, z, what) => assert.ok(near(v.x, x) && near(v.y, y) && near(v.z, z), `${what}: (${v.x}, ${v.y}, ${v.z})`);
  nearV(leanOffset(o, 0, 1), 0.38, -0.04, 0, 'yaw 0, right');
  nearV(leanOffset(o, -Math.PI / 2, 1), 0, -0.04, 0.38, 'facing +X, right is +Z');
  nearV(leanOffset(o, 0, -1), -0.38, -0.04, 0, 'yaw 0, left');
  leanOffset(o, 1.3, 0);
  assert.ok(o.x === 0 && o.y === 0 && o.z === 0, 'lean 0 writes exact zeros');
  assert.ok(near(leanRoll(1), (-11 * Math.PI) / 180), `leanRoll(1) ${leanRoll(1)}`);
  assert.equal(leanRoll(-1), -leanRoll(1));
  assert.equal(leanRoll(0), 0);
  assert.deepEqual(getEyePos({ x: 0, y: 0, z: 0 }, { x: 1, y: 2, z: 3, crouchT: 0 }), { x: 1, y: 3.62, z: 3 });
  nearV(getEyePos({ x: 0, y: 0, z: 0 }, { x: 1, y: 2, z: 3, crouchT: 0, yaw: 0, lean: 1 }), 1.38, 3.58, 3, 'leaned eye');
});

test('lean roll: the camera tilts from the first tick, the eye offset keeps its ease; symmetric in and out', () => {
  const full = (11 * Math.PI) / 180;
  const share = (lean) => -leanRoll(lean) / full;
  // One tick of a blend from the centre (LEAN_IN_TIME is 14.4 ticks): the quadratic ease alone moved under 1%.
  const tick = DT / MOVE.LEAN_IN_TIME;
  assert.ok(share(tick) >= 0.035, `the roll answers the key on its first tick: ${share(tick).toFixed(3)}`);
  assert.ok(share(tick) > 2.5 * leanAmount(tick), 'faster than the eye offset at the start');
  assert.ok(Math.abs(share(0.5) - 0.5) < 1e-12, 'half way at half the blend');
  for (const t of [0.1, 0.25, 0.4]) assert.ok(Math.abs(share(t) + share(1 - t) - 1) < 1e-12, `as quick out of a lean as into it (${t})`);
  for (let t = 0.05; t <= 1; t += 0.05) assert.ok(share(t) > share(t - 0.05), 'it only grows with the lean');
  assert.equal(leanRoll(1), -full);
  assert.equal(leanRoll(-0.3), -leanRoll(0.3));
});

test('pose helpers', () => {
  assert.equal(eyeHeight(0), MOVE.EYE_STAND);
  assert.equal(eyeHeight(1), MOVE.EYE_CROUCH);
  assert.equal(eyeHeight(5), MOVE.EYE_CROUCH);
  assert.equal(hullHeight(false), 1.8);
  assert.equal(hullHeight(true), 1.2);
  const e = getEyePos({ x: 0, y: 0, z: 0 }, { x: 1, y: 2, z: 3, crouchT: 0 });
  assert.deepEqual(e, { x: 1, y: 2 + 1.62, z: 3 });
  const l = hitboxLayout({ legsTop: 0, torsoTop: 0, headY: 0 }, 0.5);
  assert.ok(l.legsTop < l.torsoTop && l.torsoTop < l.headY);
  assert.ok(chestHeight(0) > HITBOX.STAND.legsTop && chestHeight(0) < HITBOX.STAND.torsoTop);
  assert.equal(headHeight(0), HITBOX.STAND.headY);
  assert.ok(Math.abs(eyeHeight(0) - headHeight(0)) < 0.1, 'eyes are inside the head');
  assert.ok(Math.abs(eyeHeight(1) - headHeight(1)) < 0.1);
  const z = zoneCenter({ x: 0, y: 0, z: 0 }, 5, 1, 6, 0, 0);
  assert.deepEqual(z, { x: 5, y: 1 + HITBOX.STAND.headY, z: 6 });
  assert.ok(zoneCenter({ x: 0, y: 0, z: 0 }, 0, 0, 0, 0, 2).y < HITBOX.STAND.legsTop);
});
