import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAntiCheat, onAimStep, onShotOutcome, shouldKick } from '../server/anticheat.js';

test('normal aim and occasional flicks never trigger a kick', () => {
  const ac = createAntiCheat();
  // Normal tracking + 1 big flick + hit
  onAimStep(ac, 1, 0, 0, false);
  onAimStep(ac, 2, 0.05, 0.01, true);
  onShotOutcome(ac, 2, true, false, 1, 1, 1, 0);
  // One 90-deg flick
  onAimStep(ac, 3, 1.6, 0, true);
  onShotOutcome(ac, 3, true, true, 2, 2, 2, 1);
  assert.equal(shouldKick(ac), false);
  // Clean ticks decay score back to 0
  for (let t = 4; t < 1000; t++) onAimStep(ac, t, 1.6 + (t % 2) * 0.01, 0, false);
  assert.equal(ac.score, 0);
});

test('repeated spinbot firing or inhuman snap-to-hit triggers anti-cheat kick', () => {
  const spin = createAntiCheat();
  for (let t = 1; t <= 6; t++) {
    onAimStep(spin, t, t % 2 === 0 ? 0 : Math.PI, 0, true);
  }
  assert.equal(shouldKick(spin), true);

  const aimbot = createAntiCheat();
  onAimStep(aimbot, 10, 0, 0, false);
  onAimStep(aimbot, 11, 2.0, 0, true);
  onShotOutcome(aimbot, 11, true, true, 1, 1, 1, 1);
  onAimStep(aimbot, 15, 0, 0, false);
  onAimStep(aimbot, 16, 2.0, 0, true);
  onShotOutcome(aimbot, 16, true, true, 2, 2, 2, 2);
  onAimStep(aimbot, 20, 0, 0, false);
  onAimStep(aimbot, 21, 2.0, 0, true);
  onShotOutcome(aimbot, 21, true, true, 3, 3, 3, 3);
  assert.equal(shouldKick(aimbot), true);
});
