// Pure logic of the engine (client/src/render): the quality table, the GPU
// heuristic, the pixel-ratio governor, screen-effect envelopes, the shadow
// rig's texel snapping, the light pools, the guards on the three.js shader
// text the engine patches and the scope lens pass (on a recording renderer).
// No WebGL context is needed for any of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { MAP_ACTIVE_LIGHTS } from '../shared/constants.js';
import { QUALITY, DETAIL, classifyGpu, createGovernor, createPresetLadder, GOVERNOR_OVER_MS, PROBE_KEEP_MS, SCALE_FLOOR, pixelRatioCap, PIXEL_RATIO_MIN, sharpenFor, createShadowClock, SHADOW, lensDepthFirst, lensDepthFirstCandidate, provesFillBound } from '../client/src/render/quality.js';
import { createAutoQuality, isSafePoint } from '../client/src/render/autoQuality.js';
import { createScreenFx } from '../client/src/render/screenFx.js';
import { createShadowRig, SHADOW_EXTENT } from '../client/src/render/shadowRig.js';
import { createLightPool, DYNAMIC_LIGHTS, STATIC_LIGHT_SCALE } from '../client/src/render/lightPool.js';
import { applyShaderPatches, restoreShaderPatches } from '../client/src/render/shaderPatches.js';
import { skyShaderPatchable } from '../client/src/render/sky.js';
import { createEngine, QUALITY as EXPORTED_QUALITY } from '../client/src/render/index.js';
import { createLensArm, createScopeLens, lensRadius, lensCameraFov, lensSpan, lensTargetSize, isLensOccluder, LENS_OCCLUDER_LAYER } from '../client/src/render/scopeLens.js';
import { LibraryMaterial } from '../client/src/materials/shader.js';
import { createKitMaterials } from '../client/src/models/character/kitMaterial.js';
import { SCOPE_LENS } from '../shared/scope.js';
import { adsFov, verticalFov } from '../shared/ballistics.js';
import { WEAPONS } from '../shared/weapons.js';

/**
 * Feed the governor `seconds` of frames. `frameMs` is a number or a function of the current ratio
 * (a fill-bound GPU: fewer pixels, faster frames).
 */
const run = (governor, seconds, frameMs) => {
  let changes = 0;
  const at = (v) => (typeof v === 'function' ? v(governor.ratio) : v);
  for (let t = 0; t < seconds; ) {
    const ms = at(frameMs);
    if (governor.update(ms / 1000)) changes += 1;
    t += ms / 1000;
  }
  return changes;
};
/** A GPU whose frame time is all pixels: 30 ms at ratio 1.5, a quarter of that at half the ratio. */
const fillBound = (r) => 30 * (r / 1.5) ** 2;
/**
 * A 60 Hz display: work that fits shows every 16.7 ms; a little more drops a frame now and then
 * (17.6 ms of work: about one in twenty, 17.5 ms on average).
 */
const vsync = (ms) => (ms <= 16.7 ? 16.7 : 16.7 + 0.8 * Math.min(1, (ms - 16.7) / 2));
/** Feed the governor `seconds` of frames, recording every ratio it renders at. */
const trace = (governor, seconds, frameMs) => {
  const ratios = [];
  let changes = 0;
  for (let t = 0; t < seconds; ) {
    const ms = frameMs(governor.ratio);
    if (governor.update(ms / 1000)) changes += 1;
    ratios.push(governor.ratio);
    t += ms / 1000;
  }
  return { changes, ratios, min: Math.min(...ratios) };
};

test('QUALITY is the table of CONTRACT 9.4', () => {
  assert.deepEqual(Object.keys(QUALITY), ['low', 'medium', 'high', 'ultra']);
  assert.deepEqual(QUALITY.low, { pixelRatioMax: 1.0, shadowMapSize: 1024, ao: false, bloom: false, aa: 'fxaa', grain: false, textureSize: 512, anisotropy: 2, particleScale: 0.4, decalMax: 64, staticLights: 1, dynamicLights: 1, aoBakeSamples: 8 });
  assert.deepEqual(QUALITY.medium, { pixelRatioMax: 1.25, shadowMapSize: 2048, ao: false, bloom: true, aa: 'fxaa', grain: true, textureSize: 512, anisotropy: 4, particleScale: 0.7, decalMax: 128, staticLights: 4, dynamicLights: 2, aoBakeSamples: 12 });
  assert.deepEqual(QUALITY.high, { pixelRatioMax: 1.5, shadowMapSize: 2048, ao: true, bloom: true, aa: 'smaa', grain: true, textureSize: 1024, anisotropy: 8, particleScale: 1.0, decalMax: 256, staticLights: 6, dynamicLights: 3, aoBakeSamples: 16 });
  assert.deepEqual(QUALITY.ultra, { pixelRatioMax: 2.0, shadowMapSize: 4096, ao: true, bloom: true, aa: 'smaa', grain: true, textureSize: 1024, anisotropy: 16, particleScale: 1.3, decalMax: 512, staticLights: 6, dynamicLights: 3, aoBakeSamples: 24 });
  for (const name of Object.keys(QUALITY)) {
    assert.ok(Object.isFrozen(QUALITY[name]), `${name} is frozen`);
    assert.ok(DETAIL[name], `${name} has engine detail`);
    assert.equal(DETAIL[name].bloomMips > 0, QUALITY[name].bloom, `${name}: bloom levels match the bloom flag`);
    assert.equal(DETAIL[name].aoSlices > 0, QUALITY[name].ao, `${name}: AO slices match the ao flag`);
  }
});

test('DETAIL: only low takes the lite first-person layer and the front-to-back opaque order; medium and up are as before', () => {
  assert.deepEqual(
    { viewLite: DETAIL.low.viewLite, frontToBack: DETAIL.low.frontToBack, fxaa: DETAIL.low.fxaa },
    { viewLite: true, frontToBack: true, fxaa: true },
  );
  for (const name of ['medium', 'high', 'ultra']) {
    const d = DETAIL[name];
    assert.deepEqual({ viewLite: d.viewLite, frontToBack: d.frontToBack, fxaa: d.fxaa }, { viewLite: false, frontToBack: false, fxaa: true }, name);
    assert.equal(d.shadowEvery, 1, `${name} refreshes its shadow map every frame`);
  }
});

test('auto: software, unknown and weak integrated GPUs are low, strong integrated medium, discrete high', () => {
  const cases = {
    '': 'low',
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)': 'low',
    'llvmpipe (LLVM 15.0.7, 256 bits)': 'low',
    'Microsoft Basic Render Driver': 'low',
    'Generic Renderer': 'low',
    'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
    'ANGLE (Intel, Intel(R) HD Graphics 4000 (0x00000166) Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
    'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)': 'medium',
    'Mesa Intel(R) Xe Graphics (TGL GT2)': 'medium',
    'Apple M1': 'medium',
    'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'medium',
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
    'GeForce GTX 980, or similar': 'high',
    'ANGLE (AMD, AMD Radeon RX 6600 XT Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
    'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  };
  for (const [gpu, expected] of Object.entries(cases)) assert.equal(classifyGpu(gpu), expected, gpu || '(empty)');
});

test('governor: down 10% after 1.5 s above 17 ms (60 fps), never below 60% of the cap', () => {
  assert.equal(GOVERNOR_OVER_MS, 17);
  assert.equal(SCALE_FLOOR, 0.6);
  const g = createGovernor();
  g.reset(1.5);
  assert.equal(run(g, 1.2, fillBound), 0, 'not yet after 1.2 s');
  assert.equal(run(g, 1.0, fillBound), 1, 'one step once 1.5 s have passed');
  assert.ok(Math.abs(g.ratio - 1.35) < 1e-9);
  assert.equal(g.stuck, false);
  // a GPU that is slow at any ratio, but faster with every step down, ends at the floor
  run(g, 120, (r) => 20 + 60 * r * r);
  assert.ok(Math.abs(g.ratio - 1.5 * SCALE_FLOOR) < 1e-9, `floor ${g.ratio}`);
  assert.equal(g.atFloor, true);
  assert.equal(g.stuck, true, 'at the floor and over budget: only a cheaper preset helps');
  // the floor is relative to the cap, but never under the absolute minimum
  const d = createGovernor();
  d.reset(1.0);
  run(d, 120, (r) => 20 + 60 * r * r);
  assert.ok(Math.abs(d.ratio - 0.6) < 1e-9);
  const tiny = createGovernor();
  tiny.reset(0.6);
  run(tiny, 120, (r) => 20 + 60 * r * r);
  assert.ok(tiny.ratio >= PIXEL_RATIO_MIN - 1e-9);
  // a fill-bound one stops where the budget holds
  const f = createGovernor();
  f.reset(1.5);
  run(f, 60, fillBound);
  // (read it between probes: an up-probe on trial is taken back if it costs frames)
  for (let i = 0; i < 100 && f.trial; i++) run(f, 0.1, fillBound);
  assert.ok(f.ratio < 1.35 && fillBound(f.ratio) <= 17.5, `settled at ${f.ratio.toFixed(2)} (${fillBound(f.ratio).toFixed(1)} ms)`);
  assert.equal(f.stuck, false);
});

test('governor: fewer pixels that do not buy frames are taken back, and the governor reports itself stuck', () => {
  // A laptop limited by geometry and the CPU: 25 ms a frame at any resolution.
  const g = createGovernor();
  g.reset(1.0);
  run(g, 2, 25);
  assert.ok(g.ratio < 1, 'one step is tried');
  assert.equal(g.stuck, false, 'not while the step is on trial');
  run(g, 3, 25);
  assert.equal(g.ratio, 1, 'and undone: the frames did not get faster');
  assert.equal(g.stuck, true, 'a step down did not help: the preset must give');
  run(g, 60, 25);
  assert.equal(g.ratio, 1, 'no lower ratio is tried again for a while');
  // A lighter load (the fight is over) is not stuck.
  run(g, 3, 14);
  assert.equal(g.stuck, false);
});

test('preset ladder: a climb that costs frames is taken back within 2 s, without waiting for the scale', () => {
  const ladder = createPresetLadder();
  const tick = (tenths, s) => {
    const steps = [];
    for (let i = 0; i < tenths; i++) {
      const step = ladder.update(0.1, s);
      if (step) steps.push(step);
    }
    return steps;
  };
  const roomy = { over: false, stuck: false, roomy: true, canDown: true, canUp: true, frameMs: 16 };
  const slow = { over: true, stuck: false, roomy: false, canDown: true, canUp: true, frameMs: 24 };
  assert.deepEqual(tick(200, roomy), [1]);
  assert.deepEqual(tick(19, slow), []);
  assert.deepEqual(tick(1, slow), [-1], 'over budget for 2 s right after the climb');
  assert.deepEqual(tick(400, slow), [], 'after that only a stuck governor steps down');
});

test('preset ladder: down when stuck over budget, up only on proven headroom, and longer waits after a failed climb', () => {
  const ladder = createPresetLadder();
  // Runs `tenths` updates of 0.1 s each (integer counts: no float drift in the test itself).
  const tick = (tenths, s) => {
    const steps = [];
    for (let i = 0; i < tenths; i++) {
      const step = ladder.update(0.1, s);
      if (step) steps.push(step);
    }
    return steps;
  };
  const stuck = { over: true, stuck: true, roomy: false, canDown: true, canUp: true, frameMs: 30 };
  const fine = { over: false, stuck: false, roomy: false, canDown: true, canUp: true, frameMs: 16 };
  const roomy = { over: false, stuck: false, roomy: true, canDown: true, canUp: true, frameMs: 16 };
  assert.deepEqual(tick(29, stuck), [], 'not before 3 s');
  assert.deepEqual(tick(1, stuck), [-1], 'one step down at 3 s');
  // Every step down is an experiment: 6 s later it is kept only if frames got at least 6% faster.
  const better = { ...stuck, frameMs: 25 };
  assert.deepEqual(tick(59, better), [], 'nothing else while it is on trial');
  assert.deepEqual(tick(1, better), [], '25 ms after 30 ms: kept');
  assert.deepEqual(tick(29, better), []);
  assert.deepEqual(tick(1, better), [-1], 'still stuck: the next preset down');
  assert.deepEqual(tick(60, better), [1], 'no faster than before it (25 ms): undone');
  assert.deepEqual(tick(2900, better), [], 'and no step down for five minutes');
  assert.deepEqual(tick(50, { ...stuck, canDown: false }), [], 'nothing below the lowest preset');
  assert.deepEqual(tick(50, { ...stuck, stuck: false }), [], 'not while the scale can still help');
  assert.deepEqual(tick(50, { ...stuck, over: false }), [], 'not while the frames hold');
  // Headroom: never within a minute of a step down, and only on 20 s of evidence.
  assert.deepEqual(tick(200, roomy), [1], 'climbs on sustained headroom');
  // Over budget again soon after the climb: back down at once, and the next climb waits twice as long.
  assert.deepEqual(tick(20, { ...stuck, stuck: false }), [-1]);
  assert.deepEqual(tick(1000, roomy), [], 'the failed climb doubled the wait (120 s)');
  assert.deepEqual(tick(300, roomy), [1]);
  assert.deepEqual(tick(300, fine), []);
  assert.deepEqual(tick(300, { ...roomy, canUp: false }), [], 'never above the preset auto started from');
  // Headroom that does not last is no evidence.
  assert.deepEqual(tick(190, roomy).concat(tick(1, fine), tick(190, roomy)), []);
  ladder.reset();
  assert.deepEqual(tick(200, roomy), [1], 'after a reset the first climb needs only the evidence');
});

test('preset ladder: a step decided during play waits for a safe point, and is judged from there', () => {
  const ladder = createPresetLadder();
  const tick = (tenths, s) => {
    const steps = [];
    for (let i = 0; i < tenths; i++) {
      const step = ladder.update(0.1, s);
      if (step) steps.push(step);
    }
    return steps;
  };
  const stuck = { over: true, stuck: true, roomy: false, canDown: true, canUp: true, frameMs: 30 };
  assert.deepEqual(tick(600, { ...stuck, safe: false }), [], 'stuck for a minute of live play: no step');
  assert.equal(ladder.trial, false, 'and no trial running');
  assert.deepEqual(tick(1, { ...stuck, safe: true }), [-1], 'the first safe frame takes it');
  assert.equal(ladder.lastStep, 'down');
  // Judged 6 s of counted frames after it was taken; no faster: the undo waits for a safe point too.
  assert.deepEqual(tick(70, { ...stuck, safe: false }), []);
  assert.deepEqual(tick(1, { ...stuck, safe: true }), [1]);
  assert.equal(ladder.lastStep, 'undo');
  // Uncounted safe frames (the world hidden, loading) take a waiting step without advancing anything.
  ladder.reset();
  tick(30, { ...stuck, safe: false });
  assert.deepEqual(tick(1, { ...stuck, safe: true, counted: false }), [-1]);
  // A step down still waiting when the frames have held for 10 s is dropped.
  ladder.reset();
  tick(30, { ...stuck, safe: false });
  tick(100, { ...stuck, over: false, stuck: false, frameMs: 16, safe: false });
  assert.deepEqual(tick(10, { ...stuck, over: false, stuck: false, frameMs: 16, safe: true }), [], 'the evidence is gone');
});

test('safe points: the world hidden or building, every app state but live, and the local player dead or absent', () => {
  const alive = { active: true, alive: true };
  assert.equal(isSafePoint(false, 'live', alive), false, 'live play: never');
  assert.equal(isSafePoint(true, 'live', alive), true, 'the world hidden or building');
  for (const state of ['boot', 'menu', 'lobby', 'loading', 'preround', 'postmatch', 'disconnected', undefined]) {
    assert.equal(isSafePoint(false, state, alive), true, String(state));
  }
  assert.equal(isSafePoint(false, 'live', { active: true, alive: false }), true, 'dead: the death card');
  assert.equal(isSafePoint(false, 'live', { active: false, alive: false }), true, 'no local player');
  assert.equal(isSafePoint(false, 'live', null), true, 'no game');
});

test('auto quality with safe points: a 50 Hz display keeps its preset, but each undone try holds the lower one until the next safe point', () => {
  // 20 ms a frame on every preset; the local player dies once a minute (a 4 s death card, the only
  // safe point). A try is taken at a death, judged no faster in play, and its undo waits for the
  // next death: a minute on the lower preset per try, the tries 5, 10, 20 minutes apart.
  const aq = createAutoQuality({ presets: AQ_PRESETS, capFor: () => 1 });
  aq.start('high');
  const steps = [];
  let lower = 0;
  for (let t = 0; t < 1800; t += 0.02) {
    const safe = t % 60 < 4;
    const out = aq.update(0.02, { counted: true, safe });
    if (out.preset) {
      assert.equal(safe, true, `a step at ${t.toFixed(1)} s is at a safe point`);
      steps.push(out.preset);
    }
    if (aq.preset !== 'high') lower += 0.02;
  }
  assert.equal(aq.preset, 'high', 'keeps its preset');
  assert.deepEqual(steps, ['medium', 'high', 'medium', 'high', 'medium', 'high'], 'three tries in half an hour, each undone');
  assert.ok(lower <= 200, `${lower.toFixed(0)} s of thirty minutes on the lower preset (about one minute per try)`);
});

test('auto quality: preset steps and neighbour compiles happen only at safe points, never in the live phase', () => {
  const aq = createAutoQuality({ presets: AQ_PRESETS, capFor: () => 1 });
  aq.start('high');
  let programs = 40;
  const frame = (safe, ms = 25) => aq.update(ms / 1000, { counted: true, safe, programs });
  // Starting needs the neighbours compiled: not while live...
  let out = frame(false);
  assert.equal(out.precompile, false);
  // ...geometry-bound at 25 ms on high (the scale cannot help) for two minutes of live play, with new
  // materials appearing (soldiers, a weapon): no preset step, no compile.
  for (let t = 0; t < 120; t += 0.025) {
    if (Math.abs(t - 30) < 0.02 || Math.abs(t - 90) < 0.02) programs += 3;
    out = frame(false);
    assert.equal(out.preset, null, `no preset step while live (t ${t.toFixed(1)})`);
    assert.equal(out.precompile, false, `no compile while live (t ${t.toFixed(1)})`);
  }
  // The local player dies: the step and the compile happen now.
  let stepped = null;
  let compiled = false;
  for (let t = 0; t < 2; t += 0.025) {
    out = frame(true);
    if (out.preset) stepped = out.preset;
    if (out.precompile) {
      compiled = true;
      aq.compiled(programs);
    }
  }
  assert.equal(stepped, 'medium');
  assert.equal(compiled, true);
  // Compiled once: nothing more until something changes.
  for (let t = 0; t < 5; t += 0.025) assert.equal(frame(true, 16).precompile, false);
  aq.invalidate();
  assert.equal(frame(false, 16).precompile, false, 'a new world while live: not now');
  assert.equal(frame(true, 16).precompile, true, 'at the next safe point');
});

const AQ_PRESETS = ['low', 'medium', 'high'];
/**
 * Auto quality as the engine runs it (createAutoQuality): `frameMs(preset, ratio, t)` is what a
 * frame costs (preset 0 low .. 2 high), `headroom(preset, ratio, t)` the engine's GPU and CPU
 * evidence for a climb. Returns the preset steps taken, the preset and ratio at the end, the scale
 * changes, and the seconds spent on frames slower than 33 ms.
 */
function autoQuality(seconds, frameMs, start = 2, headroom = () => false) {
  const aq = createAutoQuality({ presets: AQ_PRESETS, capFor: () => 1 });
  aq.start(AQ_PRESETS[start]);
  const steps = [];
  let ratioChanges = 0;
  let slow = 0;
  for (let t = 0; t < seconds; ) {
    const at = AQ_PRESETS.indexOf(aq.preset);
    const ms = frameMs(at, aq.governor.ratio, t);
    const dt = ms / 1000;
    const out = aq.update(dt, { counted: true, headroom: headroom(at, aq.governor.ratio, t) });
    if (out.preset) steps.push(AQ_PRESETS.indexOf(out.preset) - at);
    else if (out.ratio) ratioChanges += 1;
    if (ms > 33) slow += dt;
    t += dt;
  }
  return { steps, preset: AQ_PRESETS.indexOf(aq.preset), ratio: aq.governor.ratio, ratioChanges, slow };
}

test('auto quality: a preset step is judged at the scale it left, and an undo returns to the exact preset and scale', () => {
  // Fill-bound: low 25 ms, medium 50 ms at full scale. Medium at its scale floor (0.6) is 18 ms,
  // over budget and stuck: low at the same 0.6 is 9 ms, a clear gain, so the step is kept, and the
  // scale climbs back on low. (Judged against low at full scale it looked like no gain: undone to
  // medium at full scale, 12 s of 38-60 ms frames, and the same again at 5, 10 and 20 minutes.)
  const run = autoQuality(1800, (preset, ratio) => [25, 50][preset] * ratio * ratio, 1);
  assert.equal(run.preset, 0, 'ends on low');
  assert.deepEqual(run.steps, [-1], 'one step down, never undone, never repeated');
  assert.ok(run.slow <= 6, `${run.slow.toFixed(1)} s of frames over 33 ms in thirty minutes (the first walk down only)`);
  assert.ok(run.ratio > 0.75 && 25 * run.ratio * run.ratio <= 17.5, `low settles at ${run.ratio.toFixed(2)}`);
});

test('auto quality: a step down that bought nothing is undone to the exact preset and ratio it left', () => {
  const aq = createAutoQuality({ presets: AQ_PRESETS, capFor: () => 1 });
  aq.start('medium');
  // A fight dips medium's scale, then the frames are 25 ms on any preset at any scale (CPU-bound).
  const ms = (preset, ratio, t) => (t < 8 ? 50 * ratio * ratio : 25);
  const seen = [];
  for (let t = 0; t < 60; ) {
    const at = AQ_PRESETS.indexOf(aq.preset);
    const ratio = aq.governor.ratio;
    const dt = ms(at, ratio, t) / 1000;
    const out = aq.update(dt, { counted: true });
    if (out.preset) seen.push({ from: AQ_PRESETS[at], to: out.preset, before: ratio, after: aq.governor.ratio, kind: aq.ladder.lastStep });
    t += dt;
  }
  assert.equal(seen.length, 2, JSON.stringify(seen));
  const [down, undo] = seen;
  assert.equal(down.kind, 'down');
  assert.ok(down.before < 0.9, `the step left medium below full scale (${down.before.toFixed(3)})`);
  assert.ok(Math.abs(down.after - down.before) < 1e-9, 'low starts at the same scale');
  assert.equal(undo.kind, 'undo');
  assert.equal(undo.to, 'medium');
  assert.ok(Math.abs(undo.after - down.before) < 1e-9, `back to ${down.before.toFixed(3)} exactly, not ${undo.after.toFixed(3)}`);
});

test('auto quality: after a heavy spell it climbs back on proven headroom', () => {
  // High is limited by geometry for the first minute (24 ms at any scale), 12 ms after; medium 14 ms.
  const ms = (preset, ratio, t) => (preset === 2 ? (t < 60 ? 24 : 12) : [10, 14][preset]);
  const run = autoQuality(240, ms, 2, (preset, ratio, t) => t > 60);
  assert.deepEqual(run.steps, [-1, 1], 'down to medium in the heavy spell, back to high on headroom');
  assert.equal(run.preset, 2);
  assert.equal(run.ratio, 1);
});

test('auto quality: a display slower than 60 Hz is not mistaken for a slow GPU (no preset is lost to it)', () => {
  for (const ms of [20, 25, 33.4]) {
    const run = autoQuality(600, () => ms);
    assert.equal(run.preset, 2, `${ms} ms a frame whatever the preset: still on the preset it started on`);
    assert.ok(run.steps.length <= 4, `${ms} ms: ${run.steps.length} steps in ten minutes (a tried step and its undo every five)`);
  }
  // Each undone trial doubles the wait before the next (5, 10, 20 min ...): 3 tries in half an hour, not 6.
  const long = autoQuality(1800, () => 25);
  assert.equal(long.preset, 2);
  assert.ok(long.steps.length <= 6, `${long.steps.length} steps in thirty minutes`);
});

test('auto quality: a GPU too slow for its preset steps down until the frames fit, and stays', () => {
  // Limited by geometry and lights, not pixels: the scale cannot help, the preset can.
  const run = autoQuality(120, (preset) => [14, 24, 30][preset]);
  assert.equal(run.preset, 0);
  assert.deepEqual(run.steps, [-1, -1]);
  // Fill-bound at full scale on medium: the scale takes it, the preset stays.
  const fill = autoQuality(120, (preset, ratio) => [10, 22, 40][preset] * ratio * ratio, 1);
  assert.equal(fill.preset, 1);
  assert.deepEqual(fill.steps, []);
});

test('auto quality on a 60 Hz display: a frame just over 16.7 ms is fixed by the scale, though on time is only 5% faster', () => {
  // vsync: a frame shows at the next 16.7 ms; 17.6 ms of work drops one frame in ~20 (17.5 ms on average).
  const g = createGovernor();
  g.reset(1);
  const t = trace(g, 300, (r) => vsync(17.6 * r * r));
  assert.ok(g.ratio < 1, `a step down kept (ratio ${g.ratio.toFixed(2)})`);
  assert.ok(t.min >= 0.9 - 1e-9, `never below 0.9 in five minutes (lowest ${t.min.toFixed(2)})`);
  assert.ok(t.changes <= 3, `${t.changes} scale changes in five minutes`);
  // once settled (after the first ten seconds), it stays settled for the rest of the run
  const settled = t.ratios.slice(Math.ceil(10000 / 16.7));
  assert.ok(settled.every((r) => r < 1), 'full scale (over budget) is not tried again within five minutes');
  assert.equal(g.stuck, false);
  // The same through the preset ladder: a step down that reaches 60 Hz is kept.
  const run2 = autoQuality(60, (preset, ratio) => vsync([15, 17.8, 30][preset] * ratio * ratio), 1);
  assert.equal(run2.preset, 1, 'the scale fixed it: the preset stays');
});

test('governor on a 60 Hz display: a full-scale cost at the budget settles in a few changes, not a cycle', () => {
  // 17 ms of work at full scale fits (a dropped frame now and then, under the budget); 17.5 and 18 do not.
  for (const full of [17.0, 17.5, 18.0, 19.0, 20.0]) {
    const g = createGovernor();
    g.reset(1);
    const t = trace(g, 300, (r) => vsync(full * r * r));
    assert.ok(t.changes <= 3, `${full} ms at full scale: ${t.changes} scale changes in five minutes`);
    assert.ok(vsync(full * g.ratio * g.ratio) <= GOVERNOR_OVER_MS, `${full} ms: ends within budget (ratio ${g.ratio.toFixed(2)})`);
    assert.ok(g.ratio >= 0.85, `${full} ms: no deeper than it needs (ratio ${g.ratio.toFixed(2)})`);
  }
});

test('governor: over budget at its floor in a changing fight, it does not probe its way back up', () => {
  // Pixels matter (fill-bound), the load swings ±15% over 7 s: at the floor the frames are 21-29 ms.
  // A higher ratio only makes it worse; the preset ladder is what can help (it is stuck). At the floor
  // a probe up is still tried now and then (under a frame cap it is the only way to learn that pixels
  // are free), but each is undone or soon stepped back, and they back off.
  const g = createGovernor();
  g.reset(1);
  let t = 0;
  const kept = [];
  let changes = 0;
  while (t < 300) {
    const ms = 25 * (g.ratio / 0.6) ** 2 * (1 + 0.15 * Math.sin((2 * Math.PI * t) / 7));
    if (g.update(ms / 1000)) changes += 1;
    // (where the ratio sits: a probe on trial lasts 2.5 s)
    if (t > 30 && g.trial !== 'up') kept.push(g.ratio);
    t += ms / 1000;
  }
  const atFloor = kept.filter((r) => r <= 0.6 + 1e-9).length / kept.length;
  assert.ok(atFloor >= 0.95, `at its floor ${(100 * atFloor).toFixed(1)}% of the time`);
  assert.ok(Math.max(...kept) < 0.7, `never sits higher (${Math.max(...kept).toFixed(2)})`);
  assert.ok(changes <= 16, `${changes} scale changes in five minutes`);
  assert.equal(g.stuck, true);
});

test('governor: blocked where pixels were free, a swinging load does not let probes creep the ratio up', () => {
  // The browser case: a 40 Hz frame cap (25 ms floor) over a fill-bound load swinging ±25%. Under the
  // cap pixels are free (a step down there buys nothing: blocked); above it they are not. Each probe
  // must be judged against the frame time where the block proved them free, not a noisy "before".
  const g = createGovernor();
  g.reset(1);
  let t = 0;
  const late = [];
  let changes = 0;
  while (t < 300) {
    const ms = Math.max(25, 25 * (g.ratio / 0.64) ** 2 * (1 + 0.25 * Math.sin((2 * Math.PI * t) / 13)));
    if (g.update(ms / 1000)) changes += 1;
    // (a probe on trial is not where the ratio sits: an undone one lasts 2.5 s)
    if (t > 60 && g.trial !== 'up') late.push(g.ratio);
    t += ms / 1000;
  }
  const top = Math.max(...late);
  assert.ok(top <= 0.72, `stays near 0.64 (sat at up to ${top.toFixed(2)})`);
  assert.ok(changes <= 30, `${changes} scale changes in five minutes`);
});

test('governor: a clearly heavier load lifts a block, so a step down can help again', () => {
  // CPU-bound at 20 ms (a step down buys nothing: blocked), then a fill-bound fight at twice that.
  const g = createGovernor();
  g.reset(1);
  run(g, 10, 20);
  assert.equal(g.stuck, true, 'blocked: the scale cannot help');
  run(g, 6, (r) => 40 * r * r);
  assert.ok(g.ratio < 0.95, `the fight is fill-bound: it steps down within the block (${g.ratio.toFixed(2)})`);
});

test('governor on a 50 Hz display (or a frame cap): each undone step down doubles the wait before the next', () => {
  // 20 ms a frame whatever the ratio: no step down ever helps.
  const g = createGovernor();
  g.reset(1);
  const t = trace(g, 1800, () => 20);
  assert.equal(g.ratio, 1, 'ends where it started');
  // tries at about 0, 1.5, 4.5, 10.5 and 22.5 minutes (90 s doubling): five tries, each a step and its undo
  assert.ok(t.changes <= 10, `${t.changes} scale changes in thirty minutes`);
  assert.equal(g.stuck, true, 'the scale cannot help: the preset ladder may try');
});

/** A 60 Hz display that pipelines frames: a frame takes its work or the vsync interval, whichever is longer. */
const pipelined = (ms) => Math.max(16.7, ms);
/** A strictly double-buffered 60 Hz display: a frame takes whole vsync intervals. */
const strictVsync = (ms) => Math.ceil(ms / 16.7 - 1e-9) * 16.7;

test('governor on a 60 Hz display: after a fight it is back at full scale within 90 s, whatever the fight', () => {
  // 40 s of a fight costing 21-35 ms of work at full scale, then 12 ms: the governor dips, then must
  // find its way back up though the display reads 16.7 ms at every ratio that fits.
  for (const [name, display] of [['pipelined', pipelined], ['strict', strictVsync], ['saturating', vsync]]) {
    for (const fight of [21, 24, 27, 30, 33, 35]) {
      const g = createGovernor();
      g.reset(1);
      let t = 0;
      let back = -1;
      while (t < 40 + 300 && back < 0) {
        const ms = display((t < 40 ? fight : 12) * g.ratio * g.ratio);
        g.update(ms / 1000);
        if (t >= 40 && g.ratio >= 1 - 1e-9 && !g.trial) back = t - 40;
        t += ms / 1000;
      }
      assert.ok(back >= 0 && back <= 90, `${name}, fight ${fight} ms: back at full scale after ${back < 0 ? 'never' : `${back.toFixed(0)} s`} (ratio ${g.ratio.toFixed(3)})`);
    }
  }
});

test('governor: a clearly lighter load clears a ceiling a step down set, too', () => {
  // A display that shows the work (144 Hz): a steady load just over budget sets a long ceiling at full
  // scale by stepping down from it; then the load drops by a quarter (not under 12 ms, so no free step).
  const g = createGovernor();
  g.reset(1);
  run(g, 90, (r) => Math.max(6.9, 18 * r * r));
  assert.ok(g.ratio < 1 && g.ceiling >= 1 - 1e-9, `stepped down under a ceiling at full scale (ratio ${g.ratio.toFixed(3)}, ceiling ${g.ceiling})`);
  run(g, 30, (r) => Math.max(6.9, 14 * r * r));
  assert.equal(g.ratio, 1, 'back at full scale within 30 s of the lighter load');
});

test('governor: the last step to full scale is taken however small (0.975, 0.98, 0.99 at a light load)', () => {
  for (const from of [0.975, 0.98, 0.99]) {
    for (const [name, display] of [['pipelined', pipelined], ['strict', strictVsync], ['saturating', vsync]]) {
      const g = createGovernor();
      g.reset(1);
      g.restart(1, from);
      let t = 0;
      while (t < 30 && !(g.ratio >= 1 - 1e-9 && !g.trial)) {
        const ms = display(12 * g.ratio * g.ratio);
        g.update(ms / 1000);
        t += ms / 1000;
      }
      assert.ok(g.ratio >= 1 - 1e-9, `${name} from ${from}: ${g.ratio.toFixed(3)} after ${t.toFixed(0)} s`);
    }
  }
});

test('governor on a strictly double-buffered 60 Hz display: a cost at the knee settles, it does not cycle', () => {
  // Just over 16.7 ms of work shows as 33.3 ms: the knee is sharp. A halfway probe that holds must not
  // reset the wait before the next look at the ratio that just failed.
  for (const full of [17.5, 18.0, 19.0, 20.0]) {
    const g = createGovernor();
    g.reset(1);
    const t = trace(g, 300, (r) => strictVsync(full * r * r));
    assert.ok(t.changes <= 12, `${full} ms at full scale: ${t.changes} scale changes in five minutes`);
  }
});

test('governor on a 60 Hz display: the probe back to a knee it failed at waits twice as long each time', () => {
  // 17.5 ms of work at full scale: the knee is just under full scale. Every 5 minutes for half an hour
  // would be a probe to full scale and its undo each time (11 changes); doubling holds: 5 at most.
  const g = createGovernor();
  g.reset(1);
  const t = trace(g, 1800, (r) => vsync(17.5 * r * r));
  assert.ok(t.changes <= 5, `${t.changes} scale changes in thirty minutes`);
  assert.ok(g.ratio < 1 && vsync(17.5 * g.ratio * g.ratio) <= GOVERNOR_OVER_MS);
});

test('governor: a probe is kept only clearly under budget (16.9 ms), so the 17 ms step down never follows one', () => {
  assert.equal(PROBE_KEEP_MS, 16.9);
  assert.ok(PROBE_KEEP_MS < GOVERNOR_OVER_MS, 'a hysteresis band between keeping a probe and stepping down');
  // A fight dips the ratio, then the quiet load is 17.6 ms of work at full scale on a 60 Hz display:
  // the probes climb back, and the one to full scale (17.1 ms a frame) is undone when judged.
  const g = createGovernor();
  g.reset(1);
  run(g, 8, (r) => 45 * r * r);
  assert.ok(g.ratio < 0.8, `dipped to ${g.ratio.toFixed(2)}`);
  const t = trace(g, 120, (r) => vsync(17.6 * r * r));
  let longest = 0;
  let spell = 0;
  for (const r of t.ratios) {
    spell = r >= 1 - 1e-9 ? spell + 16.7 : 0;
    longest = Math.max(longest, spell);
  }
  assert.ok(t.ratios.some((r) => r >= 1 - 1e-9), 'full scale is tried');
  assert.ok(longest <= 2700, `full scale held ${(longest / 1000).toFixed(1)} s: undone at the end of its 2.5 s trial`);
  assert.ok(g.ratio < 1 && g.ratio >= 0.9, `settles under the knee (${g.ratio.toFixed(2)})`);
});

test('governor: a kept probe followed by a step down within 5 s failed: its ratio becomes a ceiling and the next probe waits twice as long', () => {
  const g = createGovernor();
  g.reset(1);
  run(g, 8, (r) => 45 * r * r);
  const low = g.ratio;
  // A quiet moment: the first probe up is kept.
  let guard = 0;
  while (!(g.ratio > low && !g.trial) && guard++ < 5000) g.update(0.014);
  const probed = g.ratio;
  assert.ok(probed > low, 'a probe was kept');
  // The fight comes back at once: a step down 1.5 s later, inside the probe's settle window.
  run(g, 4.5, (r) => 60 * r * r);
  assert.ok(g.ratio < probed, 'stepped down');
  assert.ok(Math.abs(g.ceiling - probed) < 1e-9, `the probed ratio ${probed.toFixed(3)} is a ceiling (${g.ceiling.toFixed(3)})`);
  // Quiet again: the next probe waits the doubled 12 s, not 6.
  const from = g.ratio;
  let waited = 0;
  while (g.ratio <= from + 1e-9 && waited < 30) {
    g.update(0.014);
    waited += 0.014;
  }
  assert.ok(waited >= 11, `next probe after ${waited.toFixed(1)} s`);
});

test('governor: driven to its floor by a fight, under a frame cap that never reads on time, it climbs back when pixels are free', () => {
  // A 40 Hz cap (25 ms whatever the work under it): a fill-bound fight drives the scale to its floor;
  // after it the work is 10 ms at full scale, so every ratio reads 25 ms. At the floor no step down
  // can show that pixels are free: a probe up has to.
  const g = createGovernor();
  g.reset(1);
  run(g, 12, (r) => Math.max(25, 60 * r * r));
  assert.ok(g.atFloor, `the fight drove it to its floor (${g.ratio.toFixed(2)})`);
  run(g, 120, (r) => Math.max(25, 10 * r * r));
  assert.equal(g.ratio, 1, `back at full scale within two minutes (${g.ratio.toFixed(2)})`);
  // The same after a preset step taken at the floor (restart keeps the scale, clears what the old
  // preset's steps proved): the browser case, auto from medium under headless Chrome's 40 Hz pacing.
  const p = createGovernor();
  p.reset(1);
  p.restart(1, 0.6);
  run(p, 120, (r) => Math.max(25, 10 * r * r));
  assert.equal(p.ratio, 1, `from a preset step at the floor: back at full scale within two minutes (${p.ratio.toFixed(2)})`);
});

test('governor: after a fight it climbs back to full resolution even when the display never reads under 12 ms', () => {
  // Heavy smoke: fill-bound, so it steps down. Then the quiet 25 ms frame of a laptop limited elsewhere.
  const g = createGovernor();
  g.reset(1.0);
  run(g, 10, (r) => 45 * r * r);
  assert.ok(g.ratio < 0.8, `dipped to ${g.ratio.toFixed(2)} in the fight`);
  run(g, 60, 25);
  assert.equal(g.ratio, 1, 'probes back up, each one free');
});

test('governor: a probe that costs frames is taken back, and the next one waits longer', () => {
  // A GPU at its limit: 17.5 ms at ratio 0.9, under budget one step lower.
  const g = createGovernor();
  g.reset(1.0);
  const ms = (r) => 17.5 * (r / 0.9) ** 2;
  run(g, 20, ms);
  const settled = g.ratio;
  assert.ok(settled < 0.9 && ms(settled) <= 17, `settled at ${settled.toFixed(2)}`);
  const changes = run(g, 120, ms);
  assert.ok(changes <= 10, `${changes} changes in two minutes: the back-off spaces the probes out`);
  assert.ok(Math.abs(g.ratio - settled) < 1e-9, 'and every probe is taken back');
});

test('governor: up 5% after 5 s under 12 ms, never above the cap', () => {
  const g = createGovernor();
  g.reset(1.0);
  run(g, 5, (r) => 30 * r * r);
  const low = g.ratio;
  assert.ok(low < 1);
  // The smoothed frame time needs a moment to come down, then 5 s under 12 ms.
  assert.equal(run(g, 4, 8), 0);
  assert.ok(run(g, 4, 8) >= 1);
  assert.ok(g.ratio > low);
  run(g, 120, 8);
  assert.equal(g.ratio, 1.0);
});

test('governor: a vsync-locked display is probed upward', () => {
  const g = createGovernor();
  g.reset(1.0);
  run(g, 4, (r) => 40 * r * r);
  const low = g.ratio;
  assert.ok(low < 1);
  // 16.7 ms can never read "under 12 ms": the ratio must still recover.
  // (the smoothed frame time decays through the 17 ms budget first: one more step down on the way)
  run(g, 20, 16.7);
  assert.ok(g.ratio > low, 'probed up');
  run(g, 60, 16.7);
  assert.equal(g.ratio, 1);
});

test('governor: hitches and the grace period are not counted', () => {
  const g = createGovernor();
  g.reset(1.0);
  for (let i = 0; i < 40; i++) g.update(0.5);
  assert.equal(g.ratio, 1.0, 'half-second frames are hitches');
  g.pause(3);
  run(g, 2.9, 30);
  assert.equal(g.ratio, 1.0);
});

test('pixelRatioCap: display, preset and a 4K ceiling', () => {
  // below full resolution the final pass restores edges before the browser's upscale
  assert.equal(sharpenFor(1), 0);
  assert.equal(sharpenFor(0.96), 0);
  assert.ok(Math.abs(sharpenFor(0.5) - 0.8) < 1e-9);
  assert.ok(sharpenFor(0.75) > 0.2 && sharpenFor(0.75) < sharpenFor(0.5));
  assert.equal(sharpenFor(0.25), 0.85, 'capped');
  assert.equal(sharpenFor(NaN), 0);
  assert.equal(pixelRatioCap(1, 1.5, 1920, 1080), 1);
  assert.equal(pixelRatioCap(2, 1.5, 1920, 1080), 1.5);
  assert.equal(pixelRatioCap(2, 2, 1280, 720), 2);
  assert.ok(pixelRatioCap(3, 2, 3840, 2160) <= 1 + 1e-9, 'a 4K canvas is not supersampled');
  assert.ok(pixelRatioCap(0, 2, 800, 600) > 0);
});

test('screenFx: pulse decays in 0.6 s, levels follow their targets, reset keeps the blur', () => {
  const fx = createScreenFx();
  fx.api.pulseDamage(1);
  fx.update(0.016);
  assert.ok(fx.out.damage > 0.9);
  for (let i = 0; i < 40; i++) fx.update(0.016);
  assert.ok(fx.out.damage < 1e-6, 'gone after 0.6 s');
  fx.api.setDamage(1);
  fx.api.setDesaturation(1);
  fx.api.setBlur(1);
  fx.api.suppress(1);
  for (let i = 0; i < 60; i++) fx.update(0.016);
  assert.ok(fx.out.damage > 0.7 && fx.out.damage <= 0.72 + 1e-6, 'persistent damage tops out below a full cover');
  assert.ok(fx.out.desaturation > 0.99);
  assert.equal(fx.out.blur, 1);
  fx.api.reset();
  fx.update(0.016);
  assert.equal(fx.out.damage, 0);
  assert.equal(fx.out.desaturation, 0);
  assert.equal(fx.out.suppression, 0);
  assert.equal(fx.out.blur, 1, 'the pause backdrop is not a gameplay effect');
  for (const bad of [NaN, undefined, -3, 'x']) fx.api.setDamage(bad);
  fx.update(0.016);
  assert.equal(fx.out.damage, 0);
});

test('screenFx: flash is white first, afterimage after, both gone by the duration', () => {
  const fx = createScreenFx();
  fx.api.flash(1, 2);
  fx.update(0.016);
  assert.equal(fx.out.capture, true, 'the frame of the flash is captured');
  assert.equal(fx.out.flash, 1);
  fx.update(0.016);
  assert.equal(fx.out.capture, false);
  let peakAfter = 0;
  for (let t = 0; t < 1.0; t += 0.02) {
    fx.update(0.02);
    peakAfter = Math.max(peakAfter, fx.out.afterimage);
  }
  assert.ok(peakAfter > 0.8, 'the burned-in frame shows under the white');
  assert.ok(fx.out.flash > 0.2 && fx.out.flash < 1, 'white is fading at half time');
  fx.api.flash(0.1, 2);
  fx.update(0.02);
  assert.equal(fx.out.capture, false, 'a weaker flash does not cut a stronger one short');
  for (let t = 0; t < 1.1; t += 0.02) fx.update(0.02);
  assert.equal(fx.out.flash, 0);
  assert.equal(fx.out.afterimage, 0);
  fx.api.shock(1, 0.5);
  fx.update(0.016);
  assert.ok(fx.out.shock > 0.9);
  for (let t = 0; t < 0.6; t += 0.02) fx.update(0.02);
  assert.equal(fx.out.shock, 0);
});

test('shadow rig: the box follows the camera in whole texels and always contains it', () => {
  const rig = createShadowRig();
  rig.setSun([0.35, 0.8, 0.45], 0xfff1dc, 4.2);
  rig.setQuality(2048, 1.3);
  const texel = SHADOW_EXTENT / 2048;
  const camera = new THREE.PerspectiveCamera();
  const light = rig.sun.shadow.camera;
  const right = new THREE.Vector3(0, 1, 0).cross(rig.direction).normalize();
  const up = new THREE.Vector3().crossVectors(rig.direction, right);
  const seen = new Set();
  for (let i = 0; i < 400; i++) {
    camera.position.set(i * 0.0113, 1.6 + Math.sin(i) * 0.4, -i * 0.0071);
    camera.rotation.set(0, i * 0.05, 0);
    camera.updateMatrixWorld();
    rig.follow(camera);
    const lx = rig.sun.target.position.dot(right) / texel;
    const ly = rig.sun.target.position.dot(up) / texel;
    assert.ok(Math.abs(lx - Math.round(lx)) < 1e-6 && Math.abs(ly - Math.round(ly)) < 1e-6, 'centre sits on the texel grid');
    seen.add(`${Math.round(lx)},${Math.round(ly)}`);
    // The camera stays well inside the square (it only leads, by a third of the half size).
    const dx = camera.position.dot(right) - rig.sun.target.position.dot(right);
    const dy = camera.position.dot(up) - rig.sun.target.position.dot(up);
    assert.ok(Math.abs(dx) < SHADOW_EXTENT * 0.25 && Math.abs(dy) < SHADOW_EXTENT * 0.25);
    // Direction never changes: only the position does.
    const d = rig.sun.position.clone().sub(rig.sun.target.position).normalize();
    assert.ok(d.distanceTo(rig.direction) < 1e-6);
  }
  assert.ok(seen.size > 20, 'and it does move');
  assert.ok(light.left > light.right, 'projection is mirrored: sun-facing faces are the occluders');
  assert.equal(Math.abs(light.right - light.left), SHADOW_EXTENT);
  assert.ok(rig.sun.shadow.normalBias > 0 && rig.sun.shadow.normalBias < 0.1, 'the offset stays under a 0.1 m wall');
  assert.ok(rig.sun.shadow.bias < 0);
  for (const size of [1024, 2048, 4096]) {
    rig.setQuality(size, 1.3);
    assert.equal(rig.sun.shadow.mapSize.x, size);
    assert.ok(rig.sun.shadow.radius >= 1 && rig.sun.shadow.radius <= 2.5);
  }
  // A low sun needs a deeper box, not a different one.
  rig.setSun([0.74, 0.25, 0.52], 0xffc38a, 3.4);
  assert.ok(light.far > 150 && light.far <= 840);
});

test('light pools: constant light counts, nearest lights live, the oldest flash is reused', () => {
  const scene = new THREE.Scene();
  const viewScene = new THREE.Scene();
  const pool = createLightPool(scene, viewScene);
  const count = (root) => {
    let n = 0;
    root.traverse((o) => {
      if (o.isLight) {
        n += 1;
        assert.ok(o.isSpotLight, 'every pooled light is a spot light, so the shader light counts never change');
      }
    });
    return n;
  };
  assert.equal(count(scene), MAP_ACTIVE_LIGHTS + DYNAMIC_LIGHTS);
  const defs = [];
  for (let i = 0; i < 12; i++) defs.push({ kind: i % 3 === 0 ? 'spot' : 'point', pos: [i * 10, 3, 0], color: 0xffe2b8, intensity: 40, range: 10, dir: [0, -1, 0], angle: 0.7, flicker: 0, fixture: 'bulb' });
  pool.setStaticLights(defs);
  pool.setLimits(4, 2);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(52, 1.6, 0);
  for (let i = 0; i < 60; i++) pool.update(0.05, i * 0.05, camera);
  let live = pool.info().live;
  assert.equal(live.length, 4, 'QualityParams.staticLights are live');
  assert.deepEqual(live.map((l) => l.def).sort((a, b) => a - b), [4, 5, 6, 7], 'the nearest ones');
  for (const l of live) assert.ok(Math.abs(l.intensity - 40 * STATIC_LIGHT_SCALE) < 0.01, 'faded fully in');
  assert.equal(count(scene), MAP_ACTIVE_LIGHTS + DYNAMIC_LIGHTS, 'no light was added or removed');
  camera.position.set(2, 1.6, 0);
  pool.update(0.05, 3.05, camera);
  assert.ok(pool.info().live.some((l) => l.fade < 1 && l.fade > 0), 'slots fade, they do not pop');
  for (let i = 0; i < 80; i++) pool.update(0.05, 4 + i * 0.05, camera);
  live = pool.info().live;
  assert.deepEqual(live.map((l) => l.def).sort((a, b) => a - b), [0, 1, 2, 3]);

  pool.flash(1, 1, 1, 0xffaa55, 30, 8, 1);
  pool.update(0.1, 0, camera);
  pool.flash(2, 1, 1, 0xffaa55, 30, 8, 1);
  pool.update(0.1, 0, camera);
  assert.equal(pool.info().dynamic, 2);
  pool.flash(3, 1, 1, 0xffaa55, 30, 8, 1);
  assert.equal(pool.info().dynamic, 2, 'the limit of the preset holds: the oldest is reused');
  assert.equal(pool.dynamics[0].light.position.x, 3);
  assert.equal(pool.dynamics[0].mirror.position.x, 3, 'the first-person scene mirrors it');
  for (let i = 0; i < 12; i++) pool.update(0.1, 0, camera);
  assert.equal(pool.info().dynamic, 0);
  for (const d of pool.dynamics) assert.equal(d.light.intensity, 0);
  pool.setStaticLights([]);
  pool.update(0.05, 0, camera);
  assert.equal(pool.info().live.length, 0);
  for (const s of pool.statics) assert.equal(s.light.intensity, 0);
});

test('the three.js shader text the engine patches is still there', () => {
  const lights = THREE.ShaderChunk.lights_fragment_begin;
  const shadows = THREE.ShaderChunk.shadowmap_pars_fragment;
  assert.deepEqual(applyShaderPatches(), [], 'every patch applies to the installed three');
  assert.ok(THREE.ShaderChunk.lights_fragment_begin.includes('if ( directLight.visible ) RE_Direct'));
  assert.equal(THREE.ShaderChunk.lights_fragment_begin.split('if ( directLight.visible ) RE_Direct').length, 2, 'only the spot loop is touched');
  assert.ok(THREE.ShaderChunk.shadowmap_pars_fragment.includes('engineShadowEdge'));
  assert.deepEqual(applyShaderPatches(), [], 'applying twice is a no-op');
  restoreShaderPatches();
  assert.equal(THREE.ShaderChunk.lights_fragment_begin, lights);
  assert.equal(THREE.ShaderChunk.shadowmap_pars_fragment, shadows);
  assert.ok(skyShaderPatchable(new Sky().material.fragmentShader), 'the Sky addon shader has the lines sky.js rewrites');
});

test('createEngine exposes every member of CONTRACT 9.4 before init', () => {
  assert.equal(EXPORTED_QUALITY, QUALITY, 'render/index.js re-exports QUALITY');
  const engine = createEngine();
  assert.equal(engine.renderer, null, 'no GPU resource before init');
  for (const key of ['scene', 'viewScene']) assert.ok(engine[key].isScene, key);
  assert.ok(engine.camera.isPerspectiveCamera && engine.viewCamera.isPerspectiveCamera);
  assert.deepEqual([engine.camera.near, engine.camera.far, engine.camera.rotation.order], [0.05, 800, 'YXZ']);
  assert.deepEqual([engine.viewCamera.near, engine.viewCamera.far], [0.01, 10]);
  assert.equal(engine.viewCamera.parent, engine.viewScene, 'viewCamera is a child of viewScene');
  assert.ok(engine.sun.isDirectionalLight && engine.sun.castShadow);
  assert.ok(engine.uniforms.windDir.value.isVector2 && 'value' in engine.uniforms.time && 'value' in engine.uniforms.windStrength);
  for (const name of ['init', 'setLighting', 'setStaticLights', 'flashLight', 'setViewLight', 'setScopeLens', 'setQuality', 'getQuality', 'resize', 'update', 'render', 'precompile', 'getStats', 'getMaxAnisotropy', 'project', 'setPreview', 'setWorldVisible', 'dispose']) {
    assert.equal(typeof engine[name], 'function', name);
  }
  for (const name of ['pulseDamage', 'setDamage', 'setDesaturation', 'flash', 'shock', 'setBlur', 'reset']) assert.equal(typeof engine.screenFx[name], 'function', `screenFx.${name}`);
  assert.deepEqual(Object.keys(engine.getStats()), ['drawCalls', 'triangles', 'shadowCalls', 'shadowTriangles', 'textures', 'geometries', 'programs', 'pixelRatio', 'lensCalls', 'lensTriangles']);
  const quality = engine.getQuality();
  assert.deepEqual(Object.keys(quality), ['preset', 'auto', 'pixelRatio', 'params']);
  // The light counts of both scenes are fixed from construction on: nothing recompiles when a light is used.
  const kinds = (root) => {
    const n = { dir: 0, spot: 0, other: 0 };
    root.traverse((o) => {
      if (o.isDirectionalLight) n.dir += 1;
      else if (o.isSpotLight) n.spot += 1;
      else if (o.isLight) n.other += 1;
    });
    return n;
  };
  assert.deepEqual(kinds(engine.scene), { dir: 1, spot: 9, other: 0 }, '1 sun + 6 static + 3 dynamic');
  assert.deepEqual(kinds(engine.viewScene), { dir: 1, spot: 5, other: 0 });
  // Calls that peers may make before or without a renderer never throw.
  engine.setStaticLights([]);
  engine.flashLight(0, 1, 0, 0xffffff, 10, 5, 0.1);
  engine.setViewLight(0.5, 0.5);
  engine.screenFx.reset();
  engine.setPreview(null);
  engine.resize(800, 600);
  engine.update(0.016, { time: 0 });
  engine.setScopeLens(1, 8);
  engine.render(0.016, { time: 0 });
  const out = engine.project(0, 0, -5, { x: 0, y: 0, behind: false });
  assert.equal(out.behind, false);
  assert.ok(Math.abs(out.x - 400) < 1e-6 && Math.abs(out.y - 300) < 1e-6, 'a point straight ahead projects to the canvas centre');
  assert.equal(engine.project(0, 0, 5, out).behind, true);
  assert.equal(engine.getMaxAnisotropy(), 1);
  return engine.precompile(engine.scene);
});

test('scope lens: the circle is the HUD\'s, the lens keeps the zoom, the target follows the pixel ratio', () => {
  assert.equal(lensRadius(657), 299);
  assert.equal(lensRadius(1080), 491);
  for (const h of [657, 1080]) assert.equal(lensRadius(h), Math.round(h * SCOPE_LENS), `the HUD's formula at ${h}`);
  // The lens is 0.91 h across, not h: its camera opens up so that on screen the focal is scopeFov's.
  const longbow = WEAPONS.longbow;
  for (const z of longbow.zoomSteps) {
    const f = adsFov(verticalFov(103), longbow, 1, z);
    const r = lensRadius(657);
    const phi = lensCameraFov(f, r, 657);
    const lensFocal = r / Math.tan((phi * Math.PI) / 360);
    const scopeFocal = 657 / 2 / Math.tan((f * Math.PI) / 360);
    assert.ok(Math.abs(lensFocal / scopeFocal - 1) < 1e-9, `${z}x: focal ${lensFocal} vs ${scopeFocal}`);
  }
  const f8 = adsFov(verticalFov(103), longbow, 1, 8);
  assert.ok(Math.abs(lensCameraFov(f8, 540, 1080) - f8) < 1e-12, 'a lens as tall as the canvas is the scope FOV itself');
  assert.equal(lensTargetSize(299, 1, 8192), 598);
  assert.equal(lensTargetSize(299, 1.25, 8192), 748);
  assert.equal(lensTargetSize(491, 2, 1024), 1024, 'held to the GPU limit');
  assert.equal(lensTargetSize(1, 1, 8192), 16, 'never a degenerate target');
  // Always even, so the picture's centre is a texel corner; a preset below high draws it smaller.
  assert.equal(lensTargetSize(299, 1, 8192, 0.6), 360);
  assert.equal(lensTargetSize(299, 1, 8192, 0.75), 450);
  assert.equal(lensTargetSize(491, 2, 1023), 1022);
  for (const pr of [1, 1.1, 1.25, 1.333, 1.5, 2]) for (const s of [0.5, 0.6, 0.75, 1]) assert.equal(lensTargetSize(299, pr, 8192, s) % 2, 0, `even at ${pr} x ${s}`);
  // The span of buffer pixels the picture covers: the lens diameter rounded up to an even number.
  assert.deepEqual([lensSpan(299, 1), lensSpan(299, 1.25), lensSpan(491, 1.5), lensSpan(491, 1.1)], [598, 748, 1474, 1082]);
  assert.equal(lensTargetSize(299, 1.25, 8192), lensSpan(299, 1.25), 'at full resolution the target is the span');
  // Full resolution from high up; the lighter presets trade lens resolution for frames.
  assert.deepEqual([DETAIL.high.lensScale, DETAIL.ultra.lensScale], [1, 1]);
  for (const q of ['low', 'medium']) assert.ok(DETAIL[q].lensScale > 0.4 && DETAIL[q].lensScale < 1, q);
});

test('scope lens: on the pixel grid: at full resolution every buffer pixel samples a texel centre, and the zoom is exact in buffer pixels', () => {
  const world = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 800);
  const f = adsFov(verticalFov(103), WEAPONS.longbow, 1, 8);
  const sample = (frag, origin, span, size) => ((frag - origin) / span + 0.5) * size; // the composite's uv, in texels
  for (const [w, h] of [[1366, 657], [1920, 1080]]) {
    for (const pr of [1, 1.25, 1.5]) {
      for (const scale of [1, 0.75, 0.6]) {
        const renderer = fakeRenderer(world);
        const view = { heightCss: h, pixelRatio: pr, bufferWidth: Math.floor(w * pr), bufferHeight: Math.floor(h * pr), scale };
        const sceneTarget = new THREE.WebGLRenderTarget(view.bufferWidth, view.bufferHeight, { type: THREE.HalfFloatType });
        const lensPass = createScopeLens(renderer, sceneTarget);
        const lens = { amount: 1, fov: f, radius: lensRadius(h) };
        lensPass.render(world, camera, lens, view);
        lensPass.composite(sceneTarget, lens, view);
        const pass = renderer.log.find((e) => e.object === world);
        const comp = renderer.log[renderer.log.length - 1];
        const size = pass.target.width;
        const { uCentre, uRadius, uOrigin, uSpan } = comp.uniforms;
        const at = `${w}x${h} @${pr} x${scale}`;
        assert.equal(size % 2, 0, `${at}: an even target`);
        assert.ok(Number.isInteger(uOrigin.x) && Number.isInteger(uOrigin.y), `${at}: the picture is centred on a pixel corner`);
        assert.ok(Math.abs(uOrigin.x - uCentre.x) <= 0.5 && Math.abs(uOrigin.y - uCentre.y) <= 0.5, `${at}: within half a pixel of the circle's centre`);
        assert.equal(uSpan, lensSpan(lens.radius, pr));
        assert.ok(uSpan / 2 >= uRadius, `${at}: the picture covers the circle`);
        // The zoom: the picture's focal in buffer pixels is scopeFov's on this buffer.
        const lensFocal = uSpan / 2 / Math.tan((pass.camera.fov * Math.PI) / 360);
        const scopeFocal = view.bufferHeight / 2 / Math.tan((f * Math.PI) / 360);
        assert.ok(Math.abs(lensFocal / scopeFocal - 1) < 1e-9, `${at}: focal ${lensFocal} vs ${scopeFocal}`);
        assert.equal(sample(uOrigin.x, uOrigin.x, uSpan, size), size / 2, `${at}: the picture's centre is the target's`);
        if (scale !== 1) {
          assert.equal(size, lensTargetSize(lens.radius, pr, 8192, scale));
          continue;
        }
        assert.equal(size, uSpan, `${at}: one texel per buffer pixel`);
        // Every pixel row and column through the circle samples exactly a texel centre, inside the target.
        for (const [axis, o] of [['x', uOrigin.x], ['y', uOrigin.y]]) {
          const c = uCentre[axis];
          let n = 0;
          for (let i = Math.floor(c - uRadius); i <= Math.ceil(c + uRadius); i++) {
            if (Math.abs(i + 0.5 - c) > uRadius - 0.5) continue; // the soft rim
            const t = sample(i + 0.5, o, uSpan, size);
            assert.ok(Math.abs(t - Math.floor(t) - 0.5) < 1e-9, `${at}: ${axis} pixel ${i} samples texel ${t}`);
            assert.ok(t > 0 && t < size, `${at}: ${axis} pixel ${i} inside the target (${t})`);
            n++;
          }
          assert.ok(n >= 2 * uRadius - 2, `${at}: ${n} ${axis} pixels checked`);
        }
      }
    }
  }
});

test('scope lens: an armed lens is drawn once, then forgotten', () => {
  const lens = createLensArm();
  assert.equal(lens.take(), null, 'nothing armed');
  lens.arm(0.7, 9);
  assert.deepEqual(lens.take(), { amount: 0.7, fov: 9 });
  assert.equal(lens.take(), null, 'taken once');
  for (const [amount, fov] of [[0, 9], [NaN, 9], [-1, 9], [1, NaN]]) {
    lens.arm(amount, fov);
    assert.equal(lens.take(), null, `arm(${amount}, ${fov})`);
  }
  lens.arm(0.5, 9);
  lens.arm(1, 7);
  assert.deepEqual(lens.take(), { amount: 1, fov: 7 }, 'the last arm of the frame wins');
  lens.arm(1, 7);
  lens.arm(0, 7);
  assert.equal(lens.take(), null, 'and a later "no lens" wins too');
  // engine.update looks at the coming lens (the shadow clock) without taking it.
  assert.equal(lens.peek(), null);
  lens.arm(1, 7);
  assert.deepEqual(lens.peek(), { amount: 1, fov: 7 });
  assert.deepEqual(lens.peek(), { amount: 1, fov: 7 }, 'a look takes nothing');
  assert.deepEqual(lens.take(), { amount: 1, fov: 7 });
  assert.equal(lens.peek(), null, 'gone once taken');
});

test('shadows: half rate while the scope lens is fully up; the preset\'s own rate otherwise, from the frame it drops', () => {
  const R = SHADOW.REFRESH;
  const H = SHADOW.HELD;
  const I = SHADOW.IDLE;
  const run = (clock, every, amounts) => amounts.map((a) => clock.tick(every, a));
  // Medium and up (every frame): fully scoped, every other frame; the frames between are held, not idle.
  const clock = createShadowClock();
  const scoped = run(clock, 1, [1, 1, 1, 1, 1, 1]);
  assert.equal(scoped.filter((s) => s === R).length, 3);
  for (let i = 1; i < scoped.length; i++) assert.notEqual(scoped[i], scoped[i - 1], `frame ${i}: alternating`);
  assert.ok(scoped.every((s) => s === R || s === H));
  // Fading in or out, unscoped, or dead (the rig arms no lens: amount 0): every frame.
  for (const amounts of [[0.99, 0.99, 0.99, 0.99], [0, 0, 0, 0], [NaN, undefined, null, -1]]) {
    assert.deepEqual(run(createShadowClock(), 1, amounts), [R, R, R, R], String(amounts));
  }
  // Back at full rate on the very frame the lens drops below 1, whatever the parity.
  for (const lead of [1, 2]) {
    const c = createShadowClock();
    run(c, 1, Array(lead).fill(1));
    assert.deepEqual(run(c, 1, [0.9, 0.9]), [R, R], `after ${lead} scoped frame(s)`);
  }
  // Low (every third frame): every sixth while fully scoped, the due frames between held.
  const low = createShadowClock();
  assert.deepEqual(run(low, 3, [0, 0, 0, 0, 0, 0]), [I, I, R, I, I, R]);
  assert.deepEqual(run(low, 3, Array(12).fill(1)), [I, I, H, I, I, R, I, I, H, I, I, R]);
});

/** A renderer that only records what it is asked to draw: each render() costs 1 call and 1 triangle, the world 40 and 9000. */
function fakeRenderer(world, maxTextureSize = 8192) {
  const info = { render: { calls: 0, triangles: 0 } };
  const log = [];
  const compiled = [];
  let current = null;
  const snap = (uniforms) => Object.fromEntries(Object.entries(uniforms || {}).map(([k, u]) => [k, u.value && (u.value.isVector2 || u.value.isVector4) ? u.value.clone() : u.value]));
  return {
    info,
    log,
    compiled,
    capabilities: { maxTextureSize },
    opaqueSort: null,
    setOpaqueSort(fn) {
      this.opaqueSort = fn;
    },
    setRenderTarget(target) {
      current = target;
    },
    getRenderTarget: () => current,
    clear() {
      log.push({ clear: true, target: current });
    },
    render(object, camera) {
      if (object === world && world.__throw) throw new Error('draw failed');
      const material = object === world ? null : object.material;
      log.push({ object, camera: camera.clone(), target: current, material, uniforms: material ? snap(material.uniforms) : null, autoUpdate: object.matrixWorldAutoUpdate, override: object.isScene ? object.overrideMaterial : undefined, sort: this.opaqueSort });
      info.render.calls += object === world ? 40 : 1;
      info.render.triangles += object === world ? 9000 : 1;
    },
    compileAsync(group, camera, targetScene) {
      compiled.push({ target: current, materials: group.children.map((m) => m.material), objects: group.children, targetScene: targetScene || null });
      return Promise.resolve();
    },
  };
}

test('scope lens pass: the world alone, from the main camera\'s pose, into a target of the scene\'s format, resized only when its size changes', async () => {
  const world = new THREE.Scene();
  const renderer = fakeRenderer(world, 1024);
  // The 8-bit fallback: a lens in another format would encode its colours twice (or not at all).
  const sceneTarget = new THREE.WebGLRenderTarget(1366, 657, { type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace, depthBuffer: true });
  const lensPass = createScopeLens(renderer, sceneTarget);
  const camera = new THREE.PerspectiveCamera(70, 1366 / 657, 0.05, 800);
  camera.rotation.order = 'YXZ';
  camera.position.set(1, 2, 3);
  camera.rotation.set(0.1, 0.7, 0.02);
  camera.layers.enable(5);
  camera.updateMatrixWorld();
  const f = adsFov(verticalFov(103), WEAPONS.longbow, 1, 8);
  const lens = { amount: 1, fov: f, radius: lensRadius(657) };
  const view = { heightCss: 657, pixelRatio: 1, bufferWidth: 1366, bufferHeight: 657, scale: 1 };

  assert.deepEqual(lensPass.render(world, camera, lens, view), { calls: 40, triangles: 9000 }, 'the world pass only: the mask is not counted');
  const draws = renderer.log.filter((e) => !e.clear);
  assert.equal(draws.length, 2, 'the mask, then the world');
  const [mask, pass] = draws;
  const target = pass.target;
  assert.ok(target && target !== sceneTarget);
  assert.deepEqual([target.width, target.height], [598, 598]);
  assert.deepEqual([target.texture.type, target.texture.colorSpace], [THREE.UnsignedByteType, THREE.SRGBColorSpace]);
  assert.deepEqual([target.depthBuffer, target.texture.generateMipmaps, target.texture.minFilter], [true, false, THREE.LinearFilter]);
  assert.equal(renderer.log[0].clear && renderer.log[0].target, target, 'cleared first');
  assert.equal(mask.target, target);
  assert.equal(mask.material.colorWrite, false);
  assert.deepEqual([mask.material.depthTest, mask.material.depthFunc, mask.material.depthWrite], [true, THREE.AlwaysDepth, true], 'GL writes no depth while the depth test is off');
  assert.ok(mask.uniforms.uCentre.equals(new THREE.Vector2(299, 299)) && mask.uniforms.uRadius === 302, 'outside the disc, with a margin for the composite\'s rim');
  assert.ok(mask.uniforms.uQuad.equals(new THREE.Vector4(0, 0, 1, 1)), 'over the whole target');
  const c = pass.camera;
  assert.ok(c.isPerspectiveCamera && c.aspect === 1);
  assert.ok(Math.abs(c.fov - lensCameraFov(f, 299, 657)) < 1e-12);
  assert.ok(c.position.equals(camera.position) && c.quaternion.equals(camera.quaternion));
  assert.deepEqual([c.near, c.far, c.layers.mask], [camera.near, camera.far, camera.layers.mask]);
  // Drawn right after the main pass: the scene graph is not walked again, and the flag is put back.
  assert.equal(pass.autoUpdate, false, 'no matrix update during the lens pass');
  assert.equal(world.matrixWorldAutoUpdate, true, 'restored afterwards');

  // Composite and hole: in the scene target's buffer pixels, centred.
  const at = renderer.log.length;
  lensPass.composite(sceneTarget, { ...lens, amount: 0.6 }, view);
  const comp = renderer.log[at];
  assert.equal(comp.target, sceneTarget);
  // The circle is the HUD's, at the exact centre; the picture sits on the pixel corner nearest it.
  assert.ok(comp.uniforms.uCentre.equals(new THREE.Vector2(683, 328.5)));
  assert.ok(comp.uniforms.uOrigin.equals(new THREE.Vector2(683, 328)));
  assert.deepEqual([comp.uniforms.uRadius, comp.uniforms.uSpan, comp.uniforms.uAmount, comp.uniforms.tLens], [299, 598, 0.6, target.texture]);
  assert.ok(comp.uniforms.uQuad.equals(new THREE.Vector4(0, 0, (2 * 301) / 1366, (2 * 301) / 657)), 'only the circle\'s bounding square');
  assert.deepEqual([comp.material.depthTest, comp.material.depthFunc, comp.material.depthWrite, comp.material.colorWrite], [true, THREE.AlwaysDepth, true, true]);
  assert.deepEqual([comp.material.blending, comp.material.blendSrc, comp.material.blendDst], [THREE.CustomBlending, THREE.OneFactor, THREE.OneMinusSrcAlphaFactor], 'premultiplied');
  lensPass.hole(sceneTarget, lens, { ...view, pixelRatio: 1.25, bufferWidth: 1707, bufferHeight: 821 });
  const hole = renderer.log[renderer.log.length - 1];
  assert.equal(hole.target, sceneTarget);
  assert.equal(hole.material.colorWrite, false);
  assert.ok(hole.uniforms.uCentre.equals(new THREE.Vector2(853.5, 410.5)) && hole.uniforms.uRadius === 299 * 1.25 - 1);
  assert.ok(hole.uniforms.uQuad.equals(new THREE.Vector4(0, 0, (2 * (299 * 1.25 + 2)) / 1707, (2 * (299 * 1.25 + 2)) / 821)));

  // The target follows the pixel ratio and the GPU limit, and is reallocated only when its size changes.
  let freed = 0;
  target.addEventListener('dispose', () => (freed += 1));
  lensPass.render(world, camera, lens, view);
  assert.equal(freed, 0, 'same size: kept');
  lensPass.render(world, camera, lens, { ...view, pixelRatio: 1.25 });
  assert.deepEqual([freed, target.width], [1, 748], 'a governor step resizes it and frees the old one');
  const big = { heightCss: 1080, pixelRatio: 2, bufferWidth: 3840, bufferHeight: 2160, scale: 1 };
  lensPass.render(world, camera, { ...lens, radius: lensRadius(1080) }, big);
  assert.deepEqual([freed, target.width], [2, 1024], 'never above the GPU limit');
  lensPass.render(world, camera, { ...lens, radius: lensRadius(1080) }, big);
  assert.equal(freed, 2);
  lensPass.render(world, camera, lens, { ...view, scale: 0.6 });
  assert.deepEqual([freed, target.width], [3, 360], 'a lighter preset draws it smaller');

  // Compiled for the scene target (init and every context restore): the composite and both masks, and
  // the depth-first material for the world's lights, on a plain and an instanced mesh.
  await lensPass.precompile(world);
  assert.equal(renderer.compiled.length, 2);
  assert.equal(renderer.compiled[0].target, sceneTarget);
  for (const m of [comp.material, mask.material, hole.material]) assert.ok(renderer.compiled[0].materials.includes(m), m.name);
  const depth = renderer.compiled[1];
  assert.equal(depth.target, sceneTarget, 'the lens target\'s format');
  assert.equal(depth.targetScene, world, 'for the world\'s lights and fog');
  assert.ok(depth.materials.length >= 2 && depth.materials.every((m) => m === depth.materials[0] && m.colorWrite === false));
  // three keys a program on these too: each kind with and without normals, instanced with and without colours.
  for (const normals of [true, false]) {
    const kinds = depth.objects.filter((o) => !!o.geometry.getAttribute('normal') === normals);
    assert.ok(kinds.some((o) => o.isMesh && !o.isInstancedMesh), `a plain mesh, normals ${normals}`);
    assert.ok(kinds.some((o) => o.isInstancedMesh && !o.instanceColor), `an instanced mesh, normals ${normals}`);
    assert.ok(kinds.some((o) => o.isInstancedMesh && o.instanceColor), `an instanced mesh with colours, normals ${normals}`);
  }
  lensPass.dispose();
  assert.equal(freed, 4, 'dispose releases the target');
});

const libraryMesh = (params, features, Kind = THREE.Mesh) => {
  const m = new LibraryMaterial(params, features || { kind: 'surface', world: true });
  return Kind === THREE.InstancedMesh ? new THREE.InstancedMesh(new THREE.BoxGeometry(), m, 2) : new Kind(new THREE.BoxGeometry(), m);
};

test('scope lens occluders: library materials that keep three\'s vertex positions and never discard, opaque and writing depth', () => {
  assert.equal(isLensOccluder(libraryMesh()), true, 'a world surface');
  assert.equal(isLensOccluder(libraryMesh({}, { kind: 'finish' }, THREE.InstancedMesh)), true, 'an instanced prop finish');
  assert.equal(isLensOccluder(libraryMesh({ side: THREE.DoubleSide })), true, 'double sided: its front faces are in the picture too');
  // A clone carries its source's flag, false included (Material.copy deep-copies userData after the constructor).
  assert.equal(isLensOccluder(new THREE.Mesh(new THREE.BoxGeometry(), libraryMesh({}, { kind: 'finish', sway: true }).material.clone())), false, 'a clone of a sway finish stays out');
  assert.equal(isLensOccluder(new THREE.Mesh(new THREE.BoxGeometry(), libraryMesh({ onBeforeCompile() {} }).material.clone())), false, 'a clone of a glass-hook material stays out');
  const clone = libraryMesh().material.clone();
  assert.equal(isLensOccluder(new THREE.Mesh(new THREE.BoxGeometry(), clone)), true, 'a clone keeps it (the environment\'s prop finishes)');
  assert.equal(LENS_OCCLUDER_LAYER, 31);
  const no = {
    'a material that does not say so': new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()),
    'wind sway (moves its vertices)': libraryMesh({}, { kind: 'finish', sway: true }),
    'a shader hook of its own (glass)': libraryMesh({ onBeforeCompile() {} }),
    transparent: libraryMesh({ transparent: true, opacity: 0.3 }),
    'alpha test (discards)': libraryMesh({ alphaTest: 0.5 }),
    'alpha hash (discards)': libraryMesh({ alphaHash: true }),
    'no depth write': libraryMesh({ depthWrite: false }),
    'no depth test': libraryMesh({ depthTest: false }),
    'no colour write': libraryMesh({ colorWrite: false }),
    'back faces only': libraryMesh({ side: THREE.BackSide }),
    wireframe: libraryMesh({ wireframe: true }),
    'a displacement map': libraryMesh({ displacementMap: new THREE.Texture() }),
    'additive blending': libraryMesh({ blending: THREE.AdditiveBlending }),
    'no override allowed': libraryMesh({ allowOverride: false }),
    'a skinned mesh (the soldiers dissolve)': libraryMesh({}, null, THREE.SkinnedMesh),
    'several materials': new THREE.Mesh(new THREE.BoxGeometry(), [libraryMesh().material, libraryMesh().material]),
    'a line': new THREE.Line(new THREE.BufferGeometry(), libraryMesh().material),
    'not a mesh': new THREE.Object3D(),
    'nothing at all': null,
    'pushed back by a polygon offset of its own (the depth pass would replace it)': libraryMesh({ polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
    'a depth test other than less (or equal)': libraryMesh({ depthFunc: THREE.GreaterEqualDepth }),
    'clipping planes': libraryMesh({ clippingPlanes: [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)] }),
    'stencil writes': libraryMesh({ stencilWrite: true }),
  };
  for (const [what, o] of Object.entries(no)) assert.equal(isLensOccluder(o), false, what);
  // Pulled forward (decal style) is fine: the depth pass then lies behind the picture's surface.
  assert.equal(isLensOccluder(libraryMesh({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })), true, 'a negative offset');
  assert.equal(isLensOccluder(libraryMesh({ depthFunc: THREE.LessDepth })), true, 'a strict less test');
  // A module that patches a library material to discard (the soldier's dissolve) does not inherit the claim.
  const kit = createKitMaterials({ materials: { getFinish: () => libraryMesh({}, { kind: 'finish' }).material } }).create();
  assert.equal(isLensOccluder(new THREE.Mesh(new THREE.BoxGeometry(), kit)), false, 'the kit material');
});

test('scope lens pass: depth first on presets that ask for it: the occluders depth-only, then the picture, and the scene put back', () => {
  const world = new THREE.Scene();
  const wall = libraryMesh();
  const crates = libraryMesh({}, { kind: 'finish' }, THREE.InstancedMesh);
  const plain = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  const glass = libraryMesh({ transparent: true, opacity: 0.2, depthWrite: false });
  const spot = new THREE.SpotLight();
  const elsewhere = libraryMesh();
  elsewhere.layers.set(3);
  const hiddenLight = new THREE.PointLight();
  hiddenLight.layers.set(3);
  world.add(wall, crates, plain, glass, spot, elsewhere, hiddenLight);
  const renderer = fakeRenderer(world);
  const sceneTarget = new THREE.WebGLRenderTarget(1366, 657, { type: THREE.HalfFloatType });
  const lensPass = createScopeLens(renderer, sceneTarget);
  const camera = new THREE.PerspectiveCamera(70, 1366 / 657, 0.05, 800);
  camera.updateMatrixWorld();
  const lens = { amount: 1, fov: 9, radius: lensRadius(657) };
  const view = { heightCss: 657, pixelRatio: 1, bufferWidth: 1366, bufferHeight: 657, scale: 1, depthFirst: true };
  const bit = (1 << LENS_OCCLUDER_LAYER) >>> 0; // three keeps layer masks unsigned

  assert.deepEqual(lensPass.render(world, camera, lens, view), { calls: 80, triangles: 18000 }, 'both world passes are the lens\'s draw calls');
  const passes = renderer.log.filter((e) => e.object === world);
  assert.equal(passes.length, 2);
  const [depth, picture] = passes;
  const target = picture.target;
  assert.equal(depth.target, target, 'into the lens target, after its clear and edge mask');
  assert.ok(renderer.log.findIndex((e) => e.object === world) > renderer.log.findIndex((e) => e.material?.name === 'engine-lens-edge'), 'the corners stay masked');
  assert.equal(depth.camera.layers.mask, bit, 'the depth pass sees the occluders alone');
  const d = depth.override;
  assert.ok(d && d.colorWrite === false && d.depthWrite === true && d.depthTest === true, 'depth only');
  assert.ok(d.polygonOffset && d.polygonOffsetFactor > 0 && d.polygonOffsetUnits >= 4, 'pushed back a few depth steps: the shaded surface passes against its own depth even if the two programs round apart');
  // Sorted by mesh kind (one override program switch per kind, not per draw), then front to back.
  assert.equal(typeof depth.sort, 'function', 'the depth pass has its own order');
  const item = (id, z, kind) => ({ id, z, object: kind === 0 ? { isInstancedMesh: false } : { isInstancedMesh: true, instanceColor: kind === 2 ? {} : null } });
  const items = [item(1, 5, 2), item(2, 9, 0), item(3, 1, 1), item(4, 2, 0), item(5, 3, 1), item(6, 0, 2)];
  assert.deepEqual([...items].sort(depth.sort).map((it) => it.id), [4, 2, 3, 5, 6, 1]);
  assert.equal(picture.sort, null, "the picture keeps three's own order");
  assert.equal(renderer.opaqueSort, null, 'and the sort is put back');
  assert.equal(d.side, THREE.FrontSide);
  assert.equal(depth.autoUpdate, false, 'no matrix walk in either pass');
  assert.equal(picture.override, null, 'the picture is drawn with every object\'s own material');
  assert.equal(picture.camera.layers.mask, camera.layers.mask, 'and sees what the world camera sees');
  assert.equal(picture.autoUpdate, false);
  for (const o of [wall, crates]) assert.ok(o.layers.isEnabled(LENS_OCCLUDER_LAYER) && o.layers.isEnabled(0), o.material.name || o.type);
  for (const o of [plain, glass]) assert.equal(o.layers.isEnabled(LENS_OCCLUDER_LAYER), false);
  assert.ok(spot.layers.isEnabled(LENS_OCCLUDER_LAYER), "the depth pass sees the picture's lights: no light-state churn");
  assert.equal(elsewhere.layers.isEnabled(LENS_OCCLUDER_LAYER), false, 'an occluder the picture camera does not draw never occludes the lens');
  assert.equal(hiddenLight.layers.isEnabled(LENS_OCCLUDER_LAYER), false, 'nor does the depth pass count a light the picture does not');
  assert.equal(world.overrideMaterial, null);
  assert.equal(world.matrixWorldAutoUpdate, true);

  // Marked afresh every lensed frame: a material that turns transparent (a fade) drops out.
  wall.material.transparent = true;
  lensPass.render(world, camera, lens, view);
  assert.equal(wall.layers.isEnabled(LENS_OCCLUDER_LAYER), false);
  assert.ok(crates.layers.isEnabled(LENS_OCCLUDER_LAYER));

  // A preset that does not ask for it: one pass, as before.
  const at = renderer.log.length;
  assert.deepEqual(lensPass.render(world, camera, lens, { ...view, depthFirst: false }), { calls: 40, triangles: 9000 });
  assert.deepEqual(renderer.log.slice(at).filter((e) => e.object === world).map((e) => e.override), [null]);

  // A throw in either pass leaves the scene and its flags as they were.
  world.__throw = true;
  assert.throws(() => lensPass.render(world, camera, lens, view), /draw failed/);
  assert.equal(world.overrideMaterial, null);
  assert.equal(renderer.opaqueSort, null, 'the sort too');
  assert.equal(world.matrixWorldAutoUpdate, true);
  lensPass.dispose();
});

test('scope lens: depth first where the lens fill dominates: full-resolution presets, GPUs auto would not rate high, discrete GPUs once proven fill-bound, never tile-based GPUs', () => {
  const hd4000 = 'ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11 vs_5_0 ps_5_0, D3D11)';
  const geforce = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)';
  const tiles = ['Apple M1', 'Apple GPU', 'Adreno (TM) 650', 'Mali-G78', 'PowerVR Rogue GE8320'];
  for (const q of ['high', 'ultra']) {
    assert.equal(lensDepthFirst(q, hd4000), true, `HD 4000 on ${q}: the measured, fill-bound class`);
    assert.equal(lensDepthFirst(q, ''), true, `an unknown GPU on ${q}`);
    assert.equal(lensDepthFirst(q, 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)'), true, `strong integrated on ${q}`);
    assert.equal(lensDepthFirst(q, geforce), false, `discrete on ${q}: main's lens path until the governor proves it fill-bound`);
    assert.equal(lensDepthFirst(q, geforce, true), true, `discrete on ${q}, fill-bound`);
    for (const t of tiles) {
      assert.equal(lensDepthFirst(q, t, true), false, `${t}: hidden-surface removal in hardware`);
      assert.equal(lensDepthFirstCandidate(q, t), false, `${t}: nothing to precompile`);
    }
    assert.equal(lensDepthFirstCandidate(q, geforce), true, `discrete on ${q}: compiled ahead, so the latch never compiles in a scoped frame`);
  }
  for (const q of ['low', 'medium', 'nonsense', undefined]) {
    for (const gpu of [hd4000, geforce, '']) {
      assert.equal(lensDepthFirst(q, gpu, true), false, `${q} / ${gpu}`);
      assert.equal(lensDepthFirstCandidate(q, gpu), false, `${q} / ${gpu}: nothing to precompile`);
    }
  }
});

test('fill-bound evidence: auto, the governor holding the ratio below its cap, no trial running', () => {
  assert.equal(provesFillBound(true, 0.9, 1, null), true);
  assert.equal(provesFillBound(false, 0.9, 1, null), false, 'a forced preset has no governor');
  assert.equal(provesFillBound(true, 1, 1, null), false, 'at the cap');
  assert.equal(provesFillBound(true, 0.9, 1, 'down'), false, 'a step still on trial proves nothing yet');
  assert.equal(provesFillBound(true, 0.9, 1, 'up'), false);
  // A fill-bound GPU: the governor keeps its step down. A GPU limited elsewhere: the step is undone.
  const fill = createGovernor();
  fill.reset(1.5);
  run(fill, 5, fillBound);
  assert.equal(provesFillBound(true, fill.ratio, 1.5, fill.trial), true, `fill-bound: ratio ${fill.ratio}`);
  const elsewhere = createGovernor();
  elsewhere.reset(1.5);
  run(elsewhere, 5, 30);
  assert.equal(provesFillBound(true, elsewhere.ratio, 1.5, elsewhere.trial), false, `limited elsewhere: ratio ${elsewhere.ratio}`);
});

test('scope lens: depth first on the full-resolution presets only', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(DETAIL).map(([k, v]) => [k, v.lensDepthFirst])), { low: false, medium: false, high: true, ultra: true });
});
