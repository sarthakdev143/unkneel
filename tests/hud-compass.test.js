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

test('bomb-carrier tick sits at its bearing in CSS pixels, not device pixels (CRITIQUE 10.5)', (t) => {
  const dom = createFakeDom();
  const previous = globalThis.document;
  globalThis.document = dom.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const top = document.createElement('div');
  const compass = createCompass({ top });
  // Carrier 10 degrees east of the view's bearing (north). At u=1 the tape is 320 CSS px
  // over 100 degrees, so the tick belongs 32 CSS px right of centre — at dpr 2 the baked
  // tape is 640 device px wide, and using that width for the CSS transform would put it at 64.
  const rad = 10 * Math.PI / 180;
  const carrier = { alive: true, x: 10 * Math.sin(rad), z: -10 * Math.cos(rad) };
  compass.update({
    u: 1, dpr: 2, localId: 1,
    view: { yaw: 0, x: 0, z: 0 },
    game: {
      getBombState: () => ({ state: 'carried', carrierId: 2 }),
      isEnemy: () => false,
      getRemotePlayer: () => carrier,
    },
  });
  const tick = top.querySelector('.hud-compass__bomb');
  assert.ok(tick.classList.contains('is-on'));
  assert.equal(tick.style.transform, 'translate3d(32px,0,0)');
});
