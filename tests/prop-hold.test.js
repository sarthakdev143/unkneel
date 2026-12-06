// The prop colliders hold what they claim (CONTRACT 13.5, the hold measure): a collision box that
// reaches past the geometry drawn inside it is an invisible wall - a bullet stops in the air where
// the player sees nothing (the owner, 2026-12-07: "there are bugs where invisible edges of objects
// block the bullet"). The measure is client/src/world/propHold.js; the tool that prints it is
// tools/prop-hold-check.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROPS, PROP_IDS } from '../shared/props.js';
import { measureHold } from '../client/src/world/propHold.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The models of every prop, built at three seeds (a tall carton is not a phantom). */
async function models() {
  const { createEnvironment, kitsOf } = await import(pathToFileURL(resolve(ROOT, 'client/src/world/index.js')).href);
  const env = createEnvironment();
  env.init({ debug: { reportError() {}, registerCommand() {} } });
  await env.dev.ready();
  await env.dev.kits(kitsOf({ props: PROP_IDS.map((type) => ({ type })) }));
  const out = new Map();
  for (const id of PROP_IDS) {
    const def = PROPS[id];
    const list = [];
    for (const seed of [7, 23, 61]) {
      const model = env.dev.registry.model(id, def.variants[0], 0, { seed, text: 'h' + seed });
      if (model) list.push(model);
    }
    out.set(id, list);
  }
  return out;
}

test('every prop collision box holds the geometry drawn inside it', async () => {
  const built = await models();
  const bad = [];
  for (const [id, list] of built) {
    const def = PROPS[id];
    for (const model of list) {
      const report = measureHold(def, model);
      for (const problem of report.problems) bad.push(`${id}: ${problem}`);
    }
  }
  assert.deepEqual(bad, [], 'a collision box may not reach past what is drawn');
});

test('the hold measure finds a box that stands in open air', async () => {
  const built = await models();
  const def = PROPS['barrel'];
  const model = built.get('barrel')[0];
  // A barrel with a second box above it: nothing is drawn there.
  const phantom = {
    ...def,
    boxes: [
      { min: [-0.3, 0, -0.3], max: [0.3, 0.9, 0.3] },
      { min: [-0.3, 0.9, -0.3], max: [0.3, 1.6, 0.3] },
    ],
  };
  const report = measureHold(phantom, model);
  assert.equal(report.ok, false, 'the phantom box is found');
  assert.match(report.problems.join(' '), /box 1/, 'the box that stands in the air is named');
  // And the barrel as it is drawn holds.
  assert.equal(measureHold(def, model).ok, true, 'the barrel as drawn holds its own box');
});
