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
  let t = 0;
  for (let i = 0; i < 20; i++) gov.recordFrame(30, (t += 30));
  assert.equal(gov.getRenderScale(), 0.85, 'sustained hot frames step render scale down');
  for (let i = 0; i < 90; i++) gov.recordFrame(10, (t += 25));
  assert.equal(gov.getRenderScale(), 1.0, 'sustained cool frames restore render scale after the cooldown');

  // The ladder has no fourth rung, neutral samples reset both counts, and steps are 2 s apart.
  const ladder = createThermalGovernor({ fpsCap: 60 });
  let lt = 0;
  for (let i = 0; i < 19; i++) ladder.recordFrame(30, (lt += 30));
  ladder.recordFrame(17, (lt += 17));
  ladder.recordFrame(30, (lt += 30));
  assert.equal(ladder.getRenderScale(), 1.0, 'a neutral sample resets the hot count');
  for (let i = 0; i < 45 && ladder.getRenderScale() > 0.7; i++) ladder.recordFrame(30, (lt += 100));
  assert.equal(ladder.getRenderScale(), 0.7, 'the ladder stops at 0.70');
  ladder.recordFrame(30, (lt += 30));
  assert.equal(ladder.getRenderScale(), 0.7, 'no 0.55 rung');

  // At the floor still over budget for 3 s engages the auto-30 cap; 10 s under 13 ms releases it.
  const capped = createThermalGovernor();
  let ct = 0;
  for (let i = 0; i < 80; i++) capped.recordFrame(25, (ct += 100));
  assert.equal(capped.getRenderScale(), 0.7);
  assert.equal(capped.autoCapped, true, 'auto presentation cap at the floor');
  assert.equal(capped.getEffectiveFpsCap(), 30);
  assert.equal(capped.getFpsCap(), 0, 'the user cap itself is untouched');
  for (let i = 0; i < 105; i++) capped.recordFrame(10, (ct += 100));
  assert.equal(capped.autoCapped, false, 'sustained cheap frames release the cap');
  capped.setFpsCap(60);
  assert.ok(capped.getEffectiveFpsCap() <= 60, 'never above a user cap');
});
