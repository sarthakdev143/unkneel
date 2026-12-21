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

// Statistical suspicion is windowed: the shooter's cumulative match totals are
// sampled every 12 shots, and only consecutive elevated windows (>=3 kills,
// >=55% hits, >=60% headshot kills) score. Honest fixture distributions sit far
// below those lines: 34% accuracy / 33% headshot kills is the best row in
// tests/uishell-postmatch-report.test.js:30, 31% / 21% the career row in
// tests/uishell-model.test.js:497, bot recruits 7.6-10.0% (CONTRACT 6.4).
function shooter() {
  const ac = createAntiCheat();
  const s = { ac, t: 0, shots: 0, hits: 0, kills: 0, headshots: 0 };
  // One 12-shot window: `hit` and `kill` counts of it, `head` of those kills by a headshot.
  s.window = (hit, kill, head = 0) => {
    for (let i = 0; i < 12; i++) {
      s.t += 10;
      s.shots += 1;
      if (i < hit) s.hits += 1;
      if (i < kill) {
        s.kills += 1;
        if (i < head) s.headshots += 1;
      }
      onShotOutcome(s.ac, s.t, i < hit, i < head, s.kills, s.shots, s.hits, s.headshots);
    }
  };
  return s;
}

test('a lucky streak (one hot window) never flags', () => {
  const s = shooter();
  // One hot round: 75% hits and every kill a headshot — a hot window, not a cheat.
  s.window(9, 4, 4);
  assert.equal(shouldKick(s.ac), false);
  assert.equal(s.ac.score, 0);
  // Ordinary play after it stays ordinary.
  for (let w = 0; w < 6; w++) s.window(4, 1);
  assert.equal(shouldKick(s.ac), false);
  assert.equal(s.ac.score, 0);
});

test('sustained mild-inhuman aim flags once it holds across several windows', () => {
  const s = shooter();
  // 58% hits, 75% headshot kills: above any honest row in the fixtures, below the old 75%/85%.
  for (let w = 0; w < 3; w++) s.window(7, 4, 3);
  assert.equal(shouldKick(s.ac), false, 'the first two windows are the streak allowance');
  for (let w = 0; w < 8; w++) s.window(7, 4, 3);
  assert.equal(shouldKick(s.ac), true, 'statistics alone reach the kick threshold');
});

test('clean windows decay the sustained-stat score back to zero', () => {
  const s = shooter();
  for (let w = 0; w < 5; w++) s.window(7, 4, 3);
  assert.ok(s.ac.score > 0);
  for (let w = 0; w < 2; w++) s.window(3, 1);
  assert.equal(s.ac.score, 0);
  assert.equal(shouldKick(s.ac), false);
});

test('a smooth aimbot slewing under the snap threshold while firing is kicked for the sustained turn (CRITIQUE 11.5)', () => {
  const ac = createAntiCheat();
  let yaw = 0;
  onAimStep(ac, 0, yaw, 0, false);
  // 1.3 rad/tick: under SNAP_YAW_RAD (1.4), so the snap path never sees it; fired on most steps.
  for (let t = 1; t <= 60; t++) {
    yaw += 1.3;
    onAimStep(ac, t, yaw, 0, t % 2 === 0);
    if (t % 2 === 0) onShotOutcome(ac, t, true, false, 0, t / 2, t / 2, 0);
  }
  assert.equal(shouldKick(ac), true, 'sustained inhuman slew while firing reaches the kick score');
  assert.equal(ac.reason, 'aimbot-slew');
});

test('honest flicks and tracking never build a slew strike', () => {
  const ac = createAntiCheat();
  let yaw = 0;
  onAimStep(ac, 0, yaw, 0, false);
  let t = 0;
  // Repeated sharp flicks (peak 1.3 rad for a tick or two), always settling between: no streak.
  for (let f = 0; f < 8; f++) {
    for (let k = 0; k < 2; k++) { yaw += 1.3; onAimStep(ac, ++t, yaw, 0, true); }
    for (let k = 0; k < 6; k++) { yaw += 0.05; onAimStep(ac, ++t, yaw, 0, false); }
  }
  // Steady tracking at a brisk 0.3 rad/tick while firing.
  for (let k = 0; k < 120; k++) { yaw += 0.3; onAimStep(ac, ++t, yaw, 0, true); }
  assert.equal(ac.score, 0, 'no sustained inhuman slew, no score');
  assert.equal(shouldKick(ac), false);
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
