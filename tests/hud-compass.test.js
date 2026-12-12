import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCompass } from '../client/src/ui/hud/compass.js';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';

test('compass redraws only when the tape moves a device pixel', (t) => {
  const dom = createFakeDom();
  const previous = globalThis.document;
  globalThis.document = dom.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const top = document.createElement('div');
  const compass = createCompass({ top });
  const turn = (degrees, u = 1) => compass.update({ u, dpr: 1, view: { yaw: -degrees * Math.PI / 180 } });
  // At 3.2 px per degree both readings round to a two-pixel tape offset.
  turn(0.49);
  const initial = dom.writes.canvas;
  turn(0.51);
  assert.equal(dom.writes.canvas, initial);
  assert.equal(dom.textOf(top.querySelector('.hud-compass__read')), '001');
  turn(0.8);
  assert.equal(dom.writes.canvas, initial + 2);
  compass.reset();
  turn(0.8);
  assert.equal(dom.writes.canvas, initial + 4);
  turn(0, 2);
  const resized = dom.writes.canvas;
  turn(0, 1);
  assert.ok(dom.writes.canvas > resized);
});
