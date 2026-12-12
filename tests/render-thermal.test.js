import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThermalGovernor } from '../client/src/render/thermalGovernor.js';

test('thermal governor enforces FPS caps, menu 30 FPS throttle, hidden-tab pause, and dynamic render scale', () => {
  const gov = createThermalGovernor({ fpsCap: 60 });
  assert.equal(gov.shouldRender(0, false, true), false, 'hidden tab skips rendering');
  assert.equal(gov.shouldRender(0, false, false), true);
  assert.equal(gov.shouldRender(8, false, false), false, '60 FPS cap skips mid-interval frame');
  assert.equal(gov.shouldRender(17, false, false), true);
  assert.equal(gov.shouldRender(30, true, false), false, 'menu throttles to 30 FPS');
  assert.equal(gov.shouldRender(55, true, false), true);

  assert.equal(gov.getRenderScale(), 1.0);
  for (let i = 0; i < 20; i++) gov.recordFrame(30);
  assert.equal(gov.getRenderScale(), 0.85, 'sustained hot frames step render scale down');
  for (let i = 0; i < 90; i++) gov.recordFrame(10);
  assert.equal(gov.getRenderScale(), 1.0, 'sustained cool frames restore render scale');
});
