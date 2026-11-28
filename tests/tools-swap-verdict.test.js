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
const DRAW = WEAPONS.bulwark.drawTime;
/** What the page records at `fps` around a re-equip landing at 0.3 s (the pick armed it 0.1 s before). */
function frames(fps, { blend = true, popAtRest = false, newAtRest = false } = {}) {
  const b = createSwapBlend();
  const land = 0.3;
  const out = [];
  for (let t = 0; t < 1.2; t += 1 / fps) {
    const ms = t * 1000;
    if (blend && Math.abs(t - (land - 0.1)) < 0.5 / fps) b.arm(ms);
    const landed = t >= land;
    const sw = landed ? Math.max(0, DRAW - (t - land)) : 0;
    const S = { weaponId: landed ? 'bulwark' : 'hammer', def: null, act: sw > 0 ? ACT.DRAW : ACT.IDLE, switchU: sw > 0 ? 1 - sw / DRAW : 0 };
    b.apply(S, ms);
    let y = REST;
    if (S.act === ACT.HOLSTER) y += -0.27 * easeIn(S.switchU);
    else if (S.act === ACT.DRAW) y += -0.28 * (1 - easeOutBack(S.switchU, 1.1));
    if (popAtRest && landed) y = REST;
    if (newAtRest && S.weaponId === 'bulwark') y = REST;
    out.push([Math.round(ms), S.weaponId, +y.toFixed(3), landed ? 'bulwark' : 'hammer', +sw.toFixed(4)]);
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
