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
  for (let i = 0; i < 900; i++) gov.recordFrame(10, (t += 25));
  assert.equal(gov.getRenderScale(), 0.85, 'cool frames do not bounce the ladder back up in a run');
  gov.reset();
  assert.equal(gov.getRenderScale(), 1.0, 'a new match starts at full render scale');

  // The ladder has no fourth rung, a neutral sample eases the hot count instead of
  // resetting it (a vsync-quantized frame must not stall the ladder), and steps are 2 s apart.
  const ladder = createThermalGovernor({ fpsCap: 60 });
  let lt = 0;
  for (let i = 0; i < 19; i++) ladder.recordFrame(30, (lt += 30));
  ladder.recordFrame(17, (lt += 17));
  ladder.recordFrame(30, (lt += 30));
  assert.equal(ladder.getRenderScale(), 1.0, '19 hot, one neutral, one hot: still 19, no step');
  ladder.recordFrame(30, (lt += 30));
  assert.equal(ladder.getRenderScale(), 0.85, 'the neutral sample eased the count, it did not reset it');
  for (let i = 0; i < 45 && ladder.getRenderScale() > 0.7; i++) ladder.recordFrame(30, (lt += 100));
  assert.equal(ladder.getRenderScale(), 0.7, 'the ladder stops at 0.70');
  ladder.recordFrame(30, (lt += 30));
  assert.equal(ladder.getRenderScale(), 0.7, 'no 0.55 rung');

  // At the floor, frames slower than 30 FPS cap presentation at 30; frames back under it release.
  // A machine holding ~17 ms frames must never be capped (it was, at 13 ms release: HD 4000).
  const capped = createThermalGovernor();
  let ct = 0;
  for (let i = 0; i < 40; i++) capped.recordFrame(45, (ct += 100));
  assert.equal(capped.getRenderScale(), 0.7);
  for (let i = 0; i < 90; i++) capped.recordFrame(45, (ct += 100));
  assert.equal(capped.autoCapped, true, 'auto presentation cap when the floor is under 25 FPS');
  assert.equal(capped.getEffectiveFpsCap(), 30);
  assert.equal(capped.getFpsCap(), 0, 'the user cap itself is untouched');
  // The cap paces frames at ~33 ms: that is what a release must read as "back at 30", or it never lifts.
  for (let i = 0; i < 300; i++) capped.recordFrame(33, (ct += 100));
  assert.equal(capped.autoCapped, false, 'the cap\'s own 33 ms pacing releases it');

  // A 144 Hz display presents the cap at 34.7 ms, above the under-30 test: the 15 s trial releases.
  const hz144 = createThermalGovernor();
  let ht = 0;
  for (let i = 0; i < 40; i++) hz144.recordFrame(45, (ht += 100));
  for (let i = 0; i < 90; i++) hz144.recordFrame(45, (ht += 100));
  assert.equal(hz144.autoCapped, true);
  for (let i = 0; i < 400; i++) hz144.recordFrame(34.72, (ht += 34.72));
  assert.equal(hz144.autoCapped, true, 'still capped inside the trial');
  for (let i = 0; i < 40; i++) hz144.recordFrame(34.72, (ht += 34.72));
  assert.equal(hz144.autoCapped, false, 'the trial releases on a display the under-30 test cannot match');
  capped.setFpsCap(60);
  assert.ok(capped.getEffectiveFpsCap() <= 60, 'never above a user cap');

  // A 59.94 Hz display's vsync interval is 16.68 ms: over 1000/60 by 0.01 ms, but not
  // over budget, so the floor must not halve it to 30 FPS.
  const fine = createThermalGovernor();
  let ft = 0;
  for (let i = 0; i < 40; i++) fine.recordFrame(30, (ft += 100));
  assert.equal(fine.getRenderScale(), 0.7);
  for (let i = 0; i < 60; i++) fine.recordFrame(16.68, (ft += 100));
  assert.equal(fine.autoCapped, false, 'a 59.94 Hz interval is not over the 60 Hz budget');
});
