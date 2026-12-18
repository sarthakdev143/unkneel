// tools/swapVerdict.mjs, the browser check's verdict on the swap blend (tools/spawn-swap-check.mjs): by
// time, so it holds at any frame rate. The frames here are made the way the page makes them: the real
// swap blend (view/swapBlend.js) over the simulation's draw timer, the rig's own holster and draw curves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swapBlendVerdict } from '../tools/swapVerdict.mjs';
import { createSwapBlend } from '../client/src/view/swapBlend.js';
import { ACT } from '../client/src/view/sample.js';
import { easeIn, easeOutBack } from '../client/src/view/mathx.js';
import { WEAPONS } from '../shared/weapons.js';

const REST = -0.19;
/** The handgun class's hip height (view/tuning.js): a long gun rests near -0.19, a handgun at -0.105. */
const P9_REST = -0.105;
const DRAW = WEAPONS.bulwark.drawTime;
/** What the page records at `fps` around a re-equip landing at 0.3 s (the pick armed it 0.1 s before). */
function frames(fps, { blend = true, popAtRest = false, newAtRest = false, resetAt = -1, from = 'hammer', to = 'bulwark', restFrom = REST, restTo = REST, holsterY = -0.27, drawY = -0.28 } = {}) {
  const b = createSwapBlend();
  const land = 0.3;
  const draw = WEAPONS[to].drawTime;
  const out = [];
  for (let t = 0; t < 1.2; t += 1 / fps) {
    const ms = t * 1000;
    if (blend && Math.abs(t - (land - 0.1)) < 0.5 / fps) b.arm(ms);
    const landed = t >= land;
    let sw = landed ? Math.max(0, draw - (t - land)) : 0;
    // A second re-equip to the same gun: applyLoadout sets switchTimer to the draw time again.
    if (resetAt >= 0 && landed && t >= resetAt) sw = Math.max(0, draw - (t - resetAt));
    const S = { weaponId: landed ? to : from, def: null, act: sw > 0 ? ACT.DRAW : ACT.IDLE, switchU: sw > 0 ? 1 - sw / draw : 0 };
    b.apply(S, ms);
    let y = S.weaponId === from ? restFrom : restTo;
    if (S.act === ACT.HOLSTER) y += holsterY * easeIn(S.switchU);
    else if (S.act === ACT.DRAW) y += drawY * (1 - easeOutBack(S.switchU, 1.1));
    if (popAtRest && landed) y = restTo;
    if (newAtRest && S.weaponId === to) y = restTo;
    out.push([Math.round(ms), S.weaponId, +y.toFixed(3), landed ? to : from, +sw.toFixed(4)]);
  }
  return out;
}
const opts = { from: 'hammer', to: 'bulwark', drawTime: DRAW };

test('the blend as the rig plays it passes at any frame rate, a holster frame or none', () => {
  for (const fps of [240, 144, 60, 30, 15, 8, 4]) {
    const v = swapBlendVerdict(frames(fps), opts);
    assert.ok(v.ok, `${fps} fps: ${v.why} ${JSON.stringify(v.bad[0] || '')}`);
    assert.ok(v.during >= 1, `${fps} fps: frames in the draw`);
  }
});

test('a pop is caught: the new gun shown at rest, or its draw without the old gun going down first', () => {
  for (const fps of [144, 60, 30]) {
    assert.equal(swapBlendVerdict(frames(fps, { popAtRest: true }), opts).ok, false, `${fps} fps: at rest`);
    const unblended = swapBlendVerdict(frames(fps, { blend: false }), opts);
    assert.equal(unblended.ok, false, `${fps} fps: no blend`);
    assert.match(unblended.why, /before the old one/);
  }
});

test('the old gun going down properly, then the new one popping in at rest: caught as a pop', () => {
  for (const fps of [144, 60, 30, 12]) {
    const v = swapBlendVerdict(frames(fps, { newAtRest: true }), opts);
    assert.equal(v.ok, false, `${fps} fps`);
    assert.match(v.why, /a pop/);
  }
});

test('no frame during the draw is no verdict: it fails, saying so', () => {
  const v = swapBlendVerdict(frames(1), opts);
  assert.equal(v.ok, false);
  assert.match(v.why, /no frame/);
});

test('the triage shapes: no samples, one sample, or one gun only never pass', () => {
  for (const [name, arr, why] of [
    ['no samples', [], /never landed/],
    ['one sample, the new gun (the triage frame)', [[0, 'bulwark', REST, 'bulwark', 0.5]], /no frame before it/],
    ['one sample, the old gun', [[0, 'hammer', REST, 'hammer', 0]], /never landed/],
    ['only the old gun', [[0, 'hammer', REST, 'hammer', 0], [16, 'hammer', REST, 'hammer', 0]], /never landed/],
    ['only the new gun, its draw still running', [[0, 'bulwark', REST, 'bulwark', 0.5], [16, 'bulwark', REST, 'bulwark', 0.48]], /no frame before it/],
  ]) {
    const v = swapBlendVerdict(arr, opts);
    assert.equal(v.ok, false, name);
    assert.match(v.why, why, name);
  }
});

test('a second re-equip resetting the draw timer mid-window is not a false alarm', () => {
  for (const fps of [60, 30]) {
    const v = swapBlendVerdict(frames(fps, { resetAt: 0.5 }), opts);
    assert.ok(v.ok, `${fps} fps: ${v.why} ${JSON.stringify(v.bad[0] || '')}`);
    assert.ok(v.during >= 1, `${fps} fps: frames in the draw`);
    assert.ok(frames(fps, { resetAt: 0.5 }).some((f, i, a) => i > 0 && f[4] > a[i - 1][4]), `${fps} fps: the timer did reset`);
  }
});

test('nothing drawn, or a third gun, at the handover is caught', () => {
  const pre = [0, 'hammer', REST, 'hammer', 0];
  for (const gun of ['', 'kr7']) {
    const v = swapBlendVerdict([
      pre,
      [16, 'hammer', REST, 'bulwark', DRAW],
      [32, 'hammer', REST - 0.15, 'bulwark', DRAW * 0.778],
      [48, gun, REST - 0.12, 'bulwark', DRAW * 0.667],
      [64, 'bulwark', REST - 0.06, 'bulwark', DRAW / 3],
    ], opts);
    assert.equal(v.ok, false, `drawn gun ${JSON.stringify(gun)}`);
    assert.match(v.why, /neither gun/, `drawn gun ${JSON.stringify(gun)}`);
  }
});

test('the old gun still drawn past the split (the new gun never comes up) is caught', () => {
  const v = swapBlendVerdict([
    [0, 'hammer', REST, 'hammer', 0],
    [16, 'hammer', REST, 'bulwark', DRAW],
    [32, 'hammer', REST - 0.2, 'bulwark', DRAW * 0.67],
    [48, 'hammer', REST - 0.27, 'bulwark', DRAW * 0.4],
    [64, 'hammer', REST - 0.27, 'bulwark', DRAW * 0.2],
  ], opts);
  assert.equal(v.ok, false);
  assert.match(v.why, /still drawn/);
});

test('guns resting at different heights: the draw is judged against the new gun\'s own rest', () => {
  const p9 = { from: 'bulwark', to: 'p9', drawTime: WEAPONS.p9.drawTime };
  const shape = { from: 'bulwark', to: 'p9', restFrom: REST, restTo: P9_REST, drawY: -0.22 };
  for (const fps of [120, 60, 30]) {
    const v = swapBlendVerdict(frames(fps, shape), p9);
    assert.ok(v.ok, `${fps} fps: ${v.why} ${JSON.stringify(v.bad[0] || '')}`);
  }
  const pop = swapBlendVerdict(frames(60, { ...shape, newAtRest: true }), p9);
  assert.equal(pop.ok, false);
  assert.match(pop.why, /a pop/);
});

test('height sign: down is negative y for both holster and draw; a mirrored rig fails', () => {
  const flipped = frames(60).map((f) => [f[0], f[1], -f[2], f[3], f[4]]);
  const v = swapBlendVerdict(flipped, opts);
  assert.equal(v.ok, false);
});

test('the old gun back at its true rest after a low sample still fails as not going down', () => {
  const v = swapBlendVerdict([
    [0, 'hammer', REST, 'hammer', 0],
    [16, 'hammer', REST - 0.11, 'hammer', 0],
    [32, 'hammer', REST, 'bulwark', DRAW],
    [48, 'hammer', REST, 'bulwark', DRAW * 0.7],
    [64, 'bulwark', REST - 0.2, 'bulwark', DRAW * 0.3],
  ], opts);
  assert.equal(v.ok, false);
  assert.match(v.why, /not going down/);
});
