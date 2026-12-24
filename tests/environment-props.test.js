// ctx.environment (CONTRACT 9.7): the prop visual registry. Runs under plain
// Node: three.js geometry needs no DOM and no WebGL, and without ctx.materials
// the environment falls back to its own plain materials.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { PROPS, PROP_IDS } from '../shared/props.js';
import { createEnvironment, kitsOf } from '../client/src/world/index.js';

/** The props the environment owner builds; every other id may still be a stand-in. */
const LEAD = ['container_20', 'container_40', 'container_20_open', 'crate_wood_s', 'crate_wood_m', 'crate_wood_l', 'barrel', 'jersey_barrier', 'sandbag_wall', 'pallet', 'pallet_stack'];
const PROP_DIR = new URL('../client/src/world/props/', import.meta.url);

async function make(errors = []) {
  const env = createEnvironment();
  env.init({ debug: { reportError: (source, err) => errors.push(`${source}: ${(err && err.message) || err}`), registerCommand() {} } });
  await env.dev.ready();
  // Kit props are their packs' meshes (CONTRACT 9.7): every kit's, fitted as drawn, not as stand-ins.
  await env.dev.kits(kitsOf({ props: PROP_IDS.map((type) => ({ type })) }));
  return env;
}

function triangles(object) {
  let n = 0;
  object.traverse((o) => {
    if (o.isMesh) n += (o.geometry.index ? o.geometry.index.count : o.geometry.getAttribute('position').count) / 3;
  });
  return n;
}

test('every catalogue prop has a builder that produces geometry', async () => {
  const errors = [];
  const env = await make(errors);
  assert.deepEqual(env.listProps(), [...PROP_IDS]);
  for (const id of PROP_IDS) {
    const def = PROPS[id];
    assert.ok(env.dev.registry.hasBuilder(id), `${id}: no builder`);
    for (const variant of def.variants) {
      const object = env.buildProp(id, { variant, text: 'SECTOR 7', seed: 4242 });
      assert.equal(object.name, `prop:${id}`);
      assert.ok(triangles(object) > 0, `${id}:${variant} is empty`);
      object.traverse((o) => {
        if (!o.isMesh) return;
        const pos = o.geometry.getAttribute('position');
        for (let i = 0; i < pos.count * 3; i++) assert.ok(Number.isFinite(pos.array[i]), `${id}:${variant} has a non-finite vertex`);
        assert.ok(o.geometry.getAttribute('normal'), `${id}: no normals`);
        assert.ok(o.geometry.getAttribute('bake'), `${id}: no baked-light attribute`);
      });
    }
  }
  assert.deepEqual(errors, []);
  env.dispose();
});

test('shadow casting: props under 0.75 m and flush props cast nothing, a barrel still does (CONTRACT 9.4)', async () => {
  const env = await make();
  const casters = (id) => {
    const object = env.buildProp(id, {});
    let cast = 0;
    let seen = 0;
    object.traverse((o) => {
      if (!o.isMesh) return;
      seen++;
      if (o.castShadow) cast++;
    });
    assert.ok(seen > 0, `${id}: no meshes`);
    return cast;
  };
  // 0.55 m bollard and 0.7 m cone: under the threshold; their contact decals ground them.
  assert.equal(casters('mooring_bollard'), 0, 'mooring_bollard (0.55 m) casts no shadow');
  assert.equal(casters('traffic_cone'), 0, 'traffic_cone (0.7 m) casts no shadow');
  // Flush: a manhole cover is 0.07 m tall however wide it is.
  assert.equal(casters('kit_manhole'), 0, 'kit_manhole (0.07 m tall) casts no shadow');
  // Low: an ammo crate is 0.4 m tall; cardboard boxes are under 1 m across and 0.75 m tall.
  assert.equal(casters('ammo_crate'), 0, 'ammo_crate (0.4 m tall) casts no shadow');
  assert.equal(casters('cardboard_boxes'), 0, 'cardboard_boxes (0.9 m across, 0.7 m tall) casts no shadow');
  // Kit glass: glazed units seated in wall openings cast nothing (the wall around them
  // casts); as one atlas mesh per prop, the glass would otherwise block the window light.
  for (const id of ['kit_window', 'kit_shopfront', 'kit_door_glass']) assert.equal(casters(id), 0, `${id} (kit glass) casts no shadow`);
  // Kit rock skins: scanned faces seated proud of a rock face cast nothing (the face behind
  // casts); at LOD0 bluestone's 156 skins alone were 178,800 shadow triangles (CONTRACT 9.4).
  for (const id of ['kit_cliff_big', 'kit_cliff', 'kit_rockface', 'kit_rockface_small']) assert.equal(casters(id), 0, `${id} (kit rock skin) casts no shadow`);
  // Controls: a 0.9 m barrel and a wide sack pile (1.4 m across, 0.7 m tall) are real casters.
  assert.ok(casters('barrel') > 0, 'barrel (0.9 m) still casts');
  assert.ok(casters('sack_pile') > 0, 'sack_pile (1.4 m across) still casts');
  assert.ok(casters('kit_car') > 0, 'kit_car (a kit prop with a solid surface) still casts');
  assert.ok(casters('kit_boulder') > 0, 'kit_boulder (colliding nature kit prop) still casts');
  env.dispose();
});

test('every prop visual fits its collision boxes', async () => {
  const env = await make();
  for (const id of PROP_IDS) env.buildProp(id, { variant: PROPS[id].variants[0] });
  const reports = env.dev.registry.fitReport();
  assert.equal(reports.length, PROP_IDS.length);
  // A kit prop is fitted as its pack draws it, never as a stand-in (a missing pack must fail here).
  for (const id of PROP_IDS) if (PROPS[id].kit) assert.equal(env.dev.registry.source(id), 'kit', `${id}: its kit pack's mesh`);
  for (const r of reports) assert.ok(r.ok, `${r.id} (${r.source}): ${r.problems.join('; ')}`);
  env.dispose();
});

test('the lead props come from their own files and stay inside their triangle budgets', async () => {
  const env = await make();
  const budget = { container_20: 2200, container_40: 2200, container_20_open: 2200, crate_wood_s: 600, crate_wood_m: 600, crate_wood_l: 600, barrel: 600, jersey_barrier: 1200, sandbag_wall: 2400, pallet: 600, pallet_stack: 1200 };
  for (const id of LEAD) {
    assert.ok(existsSync(new URL(`${id}.js`, PROP_DIR)), `props/${id}.js is missing`);
    assert.equal(env.dev.registry.source(id), 'file', `${id} fell back to the stand-in`);
    const object = env.buildProp(id, {});
    const n = triangles(object);
    assert.ok(n <= budget[id], `${id}: ${n} triangles (budget ${budget[id]})`);
    assert.ok(object.children.length <= 4, `${id}: ${object.children.length} draw calls`);
  }
  env.dispose();
});

test('an unknown prop id renders nothing and reports', async () => {
  const errors = [];
  const env = await make(errors);
  const object = env.buildProp('no_such_prop');
  assert.equal(triangles(object), 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /unknown prop "no_such_prop"/);
  env.dispose();
});

test('variants and seeds are deterministic', async () => {
  const env = await make();
  const a = env.buildProp('pallet_stack', { seed: 11 });
  const b = env.buildProp('pallet_stack', { seed: 11 });
  const pa = a.children[0].geometry.getAttribute('position').array;
  const pb = b.children[0].geometry.getAttribute('position').array;
  assert.equal(pa.length, pb.length);
  for (let i = 0; i < pa.length; i += 97) assert.equal(pa[i], pb[i]);
  // A tinted model takes its variant's paint.
  const red = env.buildProp('container_20', { variant: 'red' }).children[0].geometry.getAttribute('color').array;
  const blue = env.buildProp('container_20', { variant: 'blue' }).children[0].geometry.getAttribute('color').array;
  let redder = 0;
  for (let i = 0; i < red.length; i += 3) if (red[i] > blue[i]) redder++;
  assert.ok(redder > red.length / 3 / 2, 'the red container is not redder than the blue one');
  env.dispose();
});

test('the enterable container is closed from the inside: no ray escapes through its blind-end corners', async () => {
  const THREE = await import('three');
  const env = await make();
  const object = env.buildProp('container_20_open', { variant: 'red', seed: 7 });
  object.updateMatrixWorld(true);
  const meshes = [];
  object.traverse((o) => {
    if (o.isMesh && o.material && o.material.depthWrite !== false) meshes.push(o);
  });
  const caster = new THREE.Raycaster();
  caster.far = 10;
  const eye = new THREE.Vector3(1.5, 1.3, 0);
  const escaped = [];
  // A fan of rays from a standing player's eye toward both corners of the closed (-X) end, floor to roof.
  for (let z = 0.9; z <= 1.3; z += 0.01) {
    for (const y of [0.3, 0.6, 1.3, 2.0, 2.4]) {
      for (const side of [-1, 1]) {
        const target = new THREE.Vector3(-3.1, y, side * z);
        caster.set(eye, target.sub(eye).normalize());
        if (caster.intersectObjects(meshes, false).length === 0) escaped.push(`${(side * z).toFixed(2)}@${y}`);
      }
    }
  }
  assert.deepEqual(escaped, [], `${escaped.length} rays leave the container through its closed end`);
  env.dispose();
});
