// Pure logic of the engine (client/src/render): the quality table, the GPU
// heuristic, the pixel-ratio governor, screen-effect envelopes, the shadow
// rig's texel snapping, the light pools, the guards on the three.js shader
// text the engine patches and the scope lens pass (on a recording renderer).
// No WebGL context is needed for any of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { MAP_ACTIVE_LIGHTS } from '../shared/constants.js';
import { QUALITY, DETAIL, classifyGpu, createGovernor, pixelRatioCap, PIXEL_RATIO_MIN, sharpenFor, createShadowClock, SHADOW, lensDepthFirst, lensDepthFirstCandidate, provesFillBound } from '../client/src/render/quality.js';
import { createScreenFx } from '../client/src/render/screenFx.js';
import { createShadowRig, SHADOW_EXTENT } from '../client/src/render/shadowRig.js';
import { createLightPool, DYNAMIC_LIGHTS, STATIC_LIGHT_SCALE } from '../client/src/render/lightPool.js';
import { applyShaderPatches, restoreShaderPatches } from '../client/src/render/shaderPatches.js';
import { skyShaderPatchable } from '../client/src/render/sky.js';
import { createEngine, QUALITY as EXPORTED_QUALITY } from '../client/src/render/index.js';
import { createPost } from '../client/src/render/post.js';
import { FINAL_FRAGMENT } from '../client/src/render/postShaders.js';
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

test('QUALITY is the table of CONTRACT 9.4', () => {
  assert.deepEqual(Object.keys(QUALITY), ['low', 'medium', 'high', 'ultra']);
  // Graphics audit (low filmic floor): low now carries grain (hash only, no CA taps — see the post test
  // below) and anisotropy 4; both are cheap on the HD 4000 class low targets and lift its flat floor.
  // Low keeps the two-mip bloom pyramid at the same threshold and strength as other presets.
  // Low's two static lamps (CRITIQUE 3.20): the most practical lights the lite path allows
  // (2 static + 1 dynamic = 3 spots < 4), so an interior within lamp range shows pools of
  // light instead of one near lamp and flat ambient beyond it.
  assert.deepEqual(QUALITY.low, { pixelRatioMax: 1.0, shadowMapSize: 1024, ao: false, bloom: true, aa: 'fxaa', grain: true, textureSize: 512, anisotropy: 4, particleScale: 0.4, decalMax: 64, staticLights: 2, dynamicLights: 1, aoBakeSamples: 8 });
  assert.ok(QUALITY.low.staticLights + QUALITY.low.dynamicLights < 4, 'low stays on the lite shader path (NUM_SPOT_LIGHTS < 4)');
  assert.equal(DETAIL.low.bloomMips, 2, 'low: bloom-lite is a 2-mip pyramid, no more');
  // Medium anisotropy 4 -> 8 (wave21 stills: ground repeat/mush at grazing on drydock; medium is
  // already off the lite path, so its cost is filter taps at grazing angles only, as on high).
  assert.deepEqual(QUALITY.medium, { pixelRatioMax: 1.25, shadowMapSize: 2048, ao: false, bloom: true, aa: 'fxaa', grain: true, textureSize: 512, anisotropy: 8, particleScale: 0.7, decalMax: 128, staticLights: 4, dynamicLights: 2, aoBakeSamples: 12 });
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

test('Tier 2.5: low draws its reduced sun shadow pass (1024, every third frame), never disabled', () => {
  assert.equal(QUALITY.low.shadowMapSize, 1024, 'low sun shadow map is the reduced size');
  assert.equal(DETAIL.low.shadowEvery, 3, 'low refreshes the sun shadow map every third frame');
  // Driven: applying low before init keeps the sun casting, at the reduced map size.
  const engine = createEngine();
  engine.setQuality('low');
  assert.equal(engine.sun.castShadow, true, 'low keeps the sun casting');
  assert.equal(engine.sun.shadow.mapSize.x, 1024, 'at the reduced size');
  // Kept as a pin: renderer.shadowMap.enabled is only touched on the WebGLRenderer init()
  // builds, and init() has no headless path — the preset gate on it cannot be driven in Node.
  const src = readFileSync(fileURLToPath(new URL('../client/src/render/index.js', import.meta.url)), 'utf8');
  assert.doesNotMatch(src, /shadowMap\.enabled = presetName !== 'low'/, 'applyQuality must not switch the shadow map off on low');
});

test('post: Low prepares, draws and keeps just the quarter and eighth bloom targets', () => {
  const draws = [];
  let target;
  const post = createPost({
    extensions: { has: () => true },
    setRenderTarget(t) { target = t; },
    render(mesh) { draws.push({ target, bloom: mesh.material.uniforms.tBloom?.value }); },
  });
  post.setSize(1366, 768);
  const sizes = (list) => list.map((t) => [t.width, t.height]);
  const medium = post.prepareTargets(QUALITY.medium, DETAIL.medium).targets;
  assert.deepEqual(sizes(medium), [[683, 384], [341, 192], [170, 96], [85, 48]]);
  const low = post.prepareTargets(QUALITY.low, DETAIL.low).targets;
  assert.deepEqual(sizes(low), [[341, 192], [170, 96]]);
  assert.equal(low[0], medium[1]);
  assert.equal(low[1], medium[2]);
  post.configure(QUALITY.medium, DETAIL.medium);
  const freed = [];
  medium.forEach((t, i) => t.addEventListener('dispose', () => freed.push(i)));
  post.configure(QUALITY.low, DETAIL.low);
  post.trim();
  assert.deepEqual(freed, [0, 3]);

  const look = { balance: new THREE.Vector3(1, 1, 1), exposure: 1, contrast: 1, saturation: 1, splitTone: 0, vignette: 0 };
  const render = () => post.render(new THREE.PerspectiveCamera(), look, createScreenFx().out, 0);
  render();
  assert.deepEqual(draws.map((d) => d.target), [low[0], low[1], low[0], null]);
  assert.equal(draws.at(-1).bloom, low[0].texture);
  // Preparing a return to Medium leaves the current frame on Low until the switch.
  const restored = post.prepareTargets(QUALITY.medium, DETAIL.medium).targets;
  assert.deepEqual(restored, medium);
  draws.length = 0;
  render();
  assert.equal(draws.at(-1).bloom, low[0].texture);
  post.configure(QUALITY.medium, DETAIL.medium);
  post.trim();
  draws.length = 0;
  render();
  assert.deepEqual(draws.map((d) => d.target), [...medium, medium[2], medium[1], medium[0], null]);
  assert.equal(draws.at(-1).bloom, medium[0].texture);
  assert.deepEqual(freed, [0, 3]);
  post.setSize(1, 1);
  assert.deepEqual(sizes(low), [[2, 2], [2, 2]]);
  post.dispose();
});

test('post: `engine.tune grainAmount 0` takes the film grain out (flyover renders) and leaves the rest of the pass', () => {
  // Without float colour buffers: no AO or bloom, so nothing here needs a GL context.
  const post = createPost({ extensions: { has: () => false } });
  post.configure(QUALITY.medium, DETAIL.medium);
  const stock = post.describe();
  assert.ok(stock.passes.some((p) => p.includes('+grain')), 'medium has grain');
  assert.equal(stock.grain, 0.02, 'at its stock amount');
  post.configure(QUALITY.medium, { ...DETAIL.medium, grainAmount: 0 });
  const tuned = post.describe();
  assert.equal(tuned.grain, 0, 'the tune takes it out');
  assert.deepEqual(tuned.passes, stock.passes, 'the passes (and the lens fringe) stay');
  post.configure(QUALITY.medium, DETAIL.medium);
  assert.equal(post.describe().grain, 0.02, 'clearing the tune brings it back');
  assert.ok(stock.passes.some((p) => p.includes('+ca')), 'medium keeps the chromatic aberration taps');
  post.configure(QUALITY.low, DETAIL.low);
  const low = post.describe();
  // Graphics audit: low gets the film grain WITHOUT the two CA taps (hash only), so its single pass
  // stays one cheap pass; medium and up keep grain + CA together.
  assert.equal(low.grain, 0.02, 'low now has grain at the stock amount');
  assert.ok(low.passes.some((p) => p.includes('+grain')), 'low draws the grain');
  assert.ok(!low.passes.some((p) => p.includes('+ca')), 'low draws no chromatic aberration');
  // Bloom-lite (audit next tier): with float buffers (this fake has none, so bloom legally
  // stays off above), low draws the 2-mip pyramid too, still with no CA taps.
  const hdrPost = createPost({ extensions: { has: () => true } });
  hdrPost.configure(QUALITY.low, DETAIL.low);
  const hdrLow = hdrPost.describe();
  assert.ok(hdrLow.passes.some((p) => p.includes('bloom 2 down + 1 up')), `low draws bloom-lite (${hdrLow.passes.join(', ')})`);
  assert.ok(hdrLow.passes.some((p) => p.includes('+bloom')), 'low final adds the bloom');
  assert.ok(!hdrLow.passes.some((p) => p.includes('+ca')), 'low bloom-lite still draws no chromatic aberration');
  hdrPost.dispose();
  // The split is in the shader text itself: the CA taps live under USE_CA, the grain hash under USE_GRAIN.
  const caAt = FINAL_FRAGMENT.indexOf('#ifdef USE_CA');
  const caTap = FINAL_FRAGMENT.indexOf('uv + ca');
  const caEnd = FINAL_FRAGMENT.indexOf('#endif', caAt);
  assert.ok(caAt >= 0 && caTap > caAt && caTap < caEnd, 'the CA taps are under USE_CA');
  const grainAt = FINAL_FRAGMENT.indexOf('#ifdef USE_GRAIN', caEnd);
  const hashAt = FINAL_FRAGMENT.indexOf('hash12( gl_FragCoord.xy + uNoise.xy )', grainAt);
  assert.ok(grainAt >= 0 && hashAt > grainAt, 'the grain hash is under its own USE_GRAIN');
  assert.equal(DETAIL.low.ca, false, 'low DETAIL turns CA off');
  for (const name of ['medium', 'high', 'ultra']) assert.equal(DETAIL[name].ca, true, `${name} DETAIL keeps CA`);
  post.dispose();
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
    // A bare Radeon(TM) Graphics string names Vega iGPUs too: weak integrated, not medium.
    'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
    // RX Vega is an integrated part sharing the discrete prefix: the digits decide.
    'AMD Radeon RX Vega 8': 'low',
    'ANGLE (AMD, Radeon RX Vega 8 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'low',
    // AMD's numbered RDNA iGPUs stay strong integrated.
    'AMD Radeon(TM) 780M': 'medium',
    'ANGLE (AMD, AMD Radeon(TM) 780M Direct3D11 vs_5_0 ps_5_0, D3D11)': 'medium',
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
    'GeForce GTX 980, or similar': 'high',
    'ANGLE (AMD, AMD Radeon RX 6600 XT Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
    'AMD Radeon RX 6600': 'high',
    'AMD Radeon RX 7900 XTX': 'high',
    'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
  };
  for (const [gpu, expected] of Object.entries(cases)) assert.equal(classifyGpu(gpu), expected, gpu || '(empty)');
});

test('governor: down 10% after 1.5 s above 20 ms, never below the floor', () => {
  const g = createGovernor();
  g.reset(1.5);
  assert.equal(run(g, 1.2, fillBound), 0, 'not yet after 1.2 s');
  assert.equal(run(g, 1.0, fillBound), 1, 'one step once 1.5 s have passed');
  assert.ok(Math.abs(g.ratio - 1.35) < 1e-9);
  // a GPU that is slow at any ratio, but faster with every step down, ends at the floor
  run(g, 120, (r) => 20 + 60 * r * r);
  assert.equal(g.ratio, PIXEL_RATIO_MIN);
  // a fill-bound one stops where the budget holds
  const f = createGovernor();
  f.reset(1.5);
  run(f, 60, fillBound);
  assert.ok(f.ratio < 1.35 && fillBound(f.ratio) <= 20.5, `settled at ${f.ratio.toFixed(2)} (${fillBound(f.ratio).toFixed(1)} ms)`);
});

test('governor: fewer pixels that do not buy frames are taken back', () => {
  // A laptop limited by geometry and the CPU: 25 ms a frame at any resolution.
  const g = createGovernor();
  g.reset(1.0);
  run(g, 2, 25);
  assert.ok(g.ratio < 1, 'one step is tried');
  run(g, 3, 25);
  assert.equal(g.ratio, 1, 'and undone: the frames did not get faster');
  run(g, 60, 25);
  assert.equal(g.ratio, 1, 'no lower ratio is tried again for a while');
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
  // A GPU at its limit: 20.5 ms at ratio 0.9, under budget one step lower.
  const g = createGovernor();
  g.reset(1.0);
  const ms = (r) => 20.5 * (r / 0.9) ** 2;
  run(g, 20, ms);
  const settled = g.ratio;
  assert.ok(settled < 0.9 && ms(settled) <= 20, `settled at ${settled.toFixed(2)}`);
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
  run(g, 12, 16.7);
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

test('light pools: visibilityFor is the light set a preset shows, without touching the lights; setLimits applies the same rule', () => {
  const scene = new THREE.Scene();
  const viewScene = new THREE.Scene();
  const pool = createLightPool(scene, viewScene);
  const lightsOf = (root) => {
    const out = [];
    root.traverse((o) => o.isLight && out.push(o));
    return out;
  };
  const shownCount = (map, root) => lightsOf(root).filter((l) => map.get(l)).length;
  const before = [...lightsOf(scene), ...lightsOf(viewScene)].map((l) => l.visible);
  const ultra = pool.visibilityFor(6, 3, false);
  assert.equal(shownCount(ultra, scene), 9, 'ultra: 6 static + 3 dynamic');
  assert.equal(shownCount(ultra, viewScene), 5, 'and every first-person mirror');
  const low = pool.visibilityFor(1, 1, true);
  assert.equal(shownCount(low, scene), 2, 'low: 1 + 1');
  assert.equal(shownCount(low, viewScene), 2, 'the lite first-person layer keeps the preset\'s counts');
  assert.equal(shownCount(pool.visibilityFor(4, 2, false), viewScene), 5, 'medium keeps all five mirrors');
  assert.deepEqual([...lightsOf(scene), ...lightsOf(viewScene)].map((l) => l.visible), before, 'asking changes nothing');
  for (const [counts, map] of [[[1, 1, true], low], [[6, 3, false], ultra]]) {
    pool.setLimits(...counts);
    for (const l of [...lightsOf(scene), ...lightsOf(viewScene)]) assert.equal(l.visible, map.get(l), `${l.name} under ${counts}`);
  }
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
  for (const name of ['init', 'setLighting', 'setStaticLights', 'flashLight', 'setViewLight', 'setScopeLens', 'setQuality', 'getQuality', 'resize', 'update', 'render', 'precompile', 'getStats', 'getMaxAnisotropy', 'project', 'setPreview', 'setWorldVisible', 'addPresetHook', 'dispose']) {
    assert.equal(typeof engine[name], 'function', name);
  }
  for (const name of ['pulseDamage', 'setDamage', 'setDesaturation', 'flash', 'shock', 'setBlur', 'reset']) assert.equal(typeof engine.screenFx[name], 'function', `screenFx.${name}`);
  assert.deepEqual(Object.keys(engine.getStats()), ['drawCalls', 'triangles', 'shadowCalls', 'shadowTriangles', 'textures', 'geometries', 'programs', 'pixelRatio', 'lensCalls', 'lensTriangles']);
  const quality = engine.getQuality();
  assert.deepEqual(Object.keys(quality), ['preset', 'auto', 'pixelRatio', 'params', 'pending', 'progress']);
  // Before init (no renderer, no frame drawn) a preset goes in at once: nothing is being prepared.
  engine.setQuality('ultra');
  assert.deepEqual([engine.getQuality().preset, engine.getQuality().auto, engine.getQuality().pending, engine.getQuality().progress], ['ultra', false, null, null]);
  engine.setQuality('auto');
  assert.deepEqual([engine.getQuality().auto, engine.getQuality().pending], [true, null]);
  const off = engine.addPresetHook({ enter() {}, exit() {} });
  assert.equal(typeof off, 'function');
  off();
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
  // other: the ground bounce (LightingPreset.groundBounce), a hemisphere light that is dark on a map without one.
  assert.deepEqual(kinds(engine.scene), { dir: 1, spot: 9, other: 1 }, '1 sun + 6 static + 3 dynamic + the ground bounce');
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

test('switch staging: the shadow map of the next size is allocated ahead and swapped in; the post targets a preset draws into are listed for allocation', () => {
  const inits = [];
  const renderer = { initRenderTarget: (t) => inits.push(t), state: { buffers: { depth: { getReversed: () => false } } } };
  const rig = createShadowRig();
  rig.setQuality(1024, 1);
  const old = { width: 1024, disposed: 0, dispose() { this.disposed++; }, depthTexture: { dispose() {} } };
  rig.sun.shadow.map = old;
  rig.prepare(1024, renderer);
  assert.equal(inits.length, 0, 'the size in force: nothing to make');
  rig.prepare(4096, renderer);
  assert.equal(inits.length, 1, 'allocated ahead');
  const made = inits[0];
  assert.deepEqual([made.width, made.height, made.depthTexture.isDepthTexture, made.depthTexture.compareFunction], [4096, 4096, true, THREE.LessEqualCompare], 'three\'s own PCF shadow target');
  rig.prepare(4096, renderer);
  assert.equal(inits.length, 1, 'once');
  rig.setQuality(4096, 1);
  assert.equal(rig.sun.shadow.map, made, 'the switch swaps it in: nothing allocated on its frame');
  assert.equal(old.disposed, 1, 'the old map goes');
  rig.setQuality(2048, 1.3);
  assert.equal(rig.sun.shadow.map, null, 'a size never prepared is made by three on first use, as before');
  rig.dispose();

  // Without float buffers (Node): no AO or bloom, so the SMAA input alone for high.
  const post = createPost({ extensions: { has: () => false } });
  post.configure(QUALITY.low, DETAIL.low);
  assert.deepEqual(post.prepareTargets(QUALITY.low, DETAIL.low).targets.length, 0, 'low draws into nothing new');
  const high = post.prepareTargets(QUALITY.high, DETAIL.high);
  assert.equal(high.targets.length, 1, 'the SMAA input');
  post.dispose();
});

test('staged resources are freed when their preparation is dropped: the shadow map made ahead, and the post targets the preset in force does not draw into', () => {
  const live = new Set();
  const count = (t) => {
    live.add(t);
    t.addEventListener('dispose', () => live.delete(t));
  };
  const renderer = { initRenderTarget: (t) => count(t), state: { buffers: { depth: { getReversed: () => false } } } };
  const rig = createShadowRig();
  rig.setQuality(2048, 1.3);
  rig.prepare(4096, renderer);
  assert.equal(live.size, 1, 'a 4096 map allocated ahead');
  rig.setQuality(2048, 1.3);
  assert.equal(live.size, 1, 'the preset in force picked back: the size is unchanged, the map would stay');
  rig.discardPrepared();
  assert.equal(live.size, 0, 'dropped with its preparation');
  rig.dispose();

  // SMAAPass loads two lookup images: a stand-in for Node.
  const hadImage = globalThis.Image;
  globalThis.Image = class {
    constructor() {
      this.complete = false;
    }
    set src(v) {}
    addEventListener() {}
  };
  const post = createPost({ extensions: { has: () => false } });
  post.configure(QUALITY.low, DETAIL.low);
  post.prepare(QUALITY.high);
  const staged = post.prepareTargets(QUALITY.high, DETAIL.high).targets;
  assert.ok(staged.length >= 1, 'high stages the SMAA input');
  for (const t of staged) count(t);
  post.trim();
  assert.equal(live.size, 0, 'low draws into none of them: freed');
  assert.equal(post.prepareTargets(QUALITY.high, DETAIL.high).targets.length, 1, 'and the SMAA pass made ahead is gone (only its input is listed again)');
  post.dispose();
  globalThis.Image = hadImage;
});

test('post: a preset\'s warm draws never draw the final pass into a target unless SMAA follows it (it goes to the canvas: the target\'s program would be one no frame draws, linked in the warm-up)', () => {
  // load-2: on low the match warm-up drew engine-final-f--- into the warm target and linked that
  // variant in the frame, 455 ms on the HD 4000, though the frames draw it to the canvas.
  const drawn = [];
  let target = null;
  const renderer = {
    extensions: { has: () => false },
    getRenderTarget: () => target,
    setRenderTarget: (t) => (target = t),
    render: (mesh) => drawn.push([mesh.material?.name, target]),
  };
  const post = createPost(renderer);
  const warm = { name: 'warm target' };
  for (const name of ['low', 'medium']) {
    drawn.length = 0;
    post.warmPasses(QUALITY[name], DETAIL[name], warm);
    assert.equal(drawn.some(([m, t]) => /^engine-final-/.test(m) && t === warm), false, `${name}: ${JSON.stringify(drawn)}`);
  }
  // With SMAA after it, the final pass is drawn into SMAA's input: that variant is the one frames draw.
  drawn.length = 0;
  post.warmPasses({ ...QUALITY.high, aa: 'smaa' }, DETAIL.high, warm);
  assert.ok(drawn.some(([m, t]) => /^engine-final-s/.test(m) && t === warm), JSON.stringify(drawn));
  post.dispose();
});

test('firstmin-2, sun glare: the sun\'s place on screen and a strength that fades past the frame\'s edge; none behind the camera; tinted by the sun', async () => {
  const { createLook, SUN_GLARE, placeSun } = await import('../client/src/render/look.js');
  const { FINAL_FRAGMENT } = await import('../client/src/render/postShaders.js');
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 800);
  camera.position.set(3, 1.7, -2);
  camera.lookAt(3, 1.7, -12);
  camera.updateMatrixWorld();
  const out = new THREE.Vector4();
  // Dead ahead: the middle of the frame, at full strength, with the frame's aspect for a round halo.
  placeSun(out, camera, new THREE.Vector3(0, 0, -1));
  assert.ok(Math.abs(out.x - 0.5) < 1e-6 && Math.abs(out.y - 0.5) < 1e-6, `centre (${out.x}, ${out.y})`);
  assert.ok(Math.abs(out.z - SUN_GLARE) < 1e-9 && SUN_GLARE > 0 && SUN_GLARE <= 0.5, 'full and soft');
  assert.ok(Math.abs(out.w - 16 / 9) < 1e-9, 'the aspect');
  // Up and to the right inside the frame: uv grows up and right.
  placeSun(out, camera, new THREE.Vector3(0.2, 0.15, -1).normalize());
  assert.ok(out.x > 0.5 && out.y > 0.5 && out.z === SUN_GLARE);
  // Behind the camera: nothing, wherever it would project.
  placeSun(out, camera, new THREE.Vector3(0, 0.1, 1).normalize());
  assert.equal(out.z, 0, 'behind');
  // Just past the edge: fading; far to the side: gone.
  placeSun(out, camera, new THREE.Vector3(1.3, 0, -1).normalize());
  assert.ok(out.x > 1 && out.z > 0 && out.z < SUN_GLARE, `fading past the edge (${out.x.toFixed(2)}, ${out.z.toFixed(3)})`);
  placeSun(out, camera, new THREE.Vector3(1, 0, -0.1).normalize());
  assert.equal(out.z, 0, 'far off to the side');
  // The look carries it for the final pass, tinted by the preset's sun (its brightest channel 1).
  const look = createLook();
  look.setPreset({ exposure: 1, sunColor: 0xff8a45, grade: {} });
  const t = look.values.sunTint;
  assert.ok(Math.abs(Math.max(t.x, t.y, t.z) - 1) < 1e-9 && t.x > t.z, 'warm, normalised');
  look.placeSun(camera, new THREE.Vector3(0, 0, -1));
  assert.equal(look.values.sun.z, SUN_GLARE, 'in the open (no sky visibility known yet: outdoors)');
  // Under a roof the sun is behind it: no glare on the wall you face (the eye opens up there, so a gate on
  // brightness alone would let it through).
  look.update(1 / 60, 0.05);
  look.placeSun(camera, new THREE.Vector3(0, 0, -1));
  assert.equal(look.values.sun.z, 0, 'indoors: none');
  look.update(1 / 60, 0.5);
  look.placeSun(camera, new THREE.Vector3(0, 0, -1));
  assert.ok(look.values.sun.z > 0 && look.values.sun.z < SUN_GLARE, `in a doorway: some (${look.values.sun.z})`);
  look.update(1 / 60, 1);
  look.placeSun(camera, new THREE.Vector3(0, 0, -1));
  assert.equal(look.values.sun.z, SUN_GLARE, 'outdoors again: full');
  // Per-map glare (audit next tier): a preset's grade.sunGlare replaces the default strength
  // (golden/dusk maps push past it, overcast/night pull it down); indoors still gates it to 0.
  look.setPreset({ exposure: 1, sunColor: 0xffb472, grade: { sunGlare: 0.7 } });
  look.update(1 / 60, 1);
  look.placeSun(camera, new THREE.Vector3(0, 0, -1));
  assert.equal(look.values.sun.z, 0.7, 'the preset glare, in the open');
  look.update(1 / 60, 0.05);
  look.placeSun(camera, new THREE.Vector3(0, 0, -1));
  assert.equal(look.values.sun.z, 0, 'the preset glare indoors: still none');
  look.setPreset({ exposure: 1, sunColor: 0xffb472, grade: {} });
  look.update(1 / 60, 1);
  look.placeSun(camera, new THREE.Vector3(0, 0, -1));
  assert.equal(look.values.sun.z, SUN_GLARE, 'no preset glare: the default strength');
  // The split-tone pair rides on the look as two vectors the final pass uploads (zero taps):
  // a preset pair wins; a bare splitTone scalar scales the house pair (the legacy path).
  look.setPreset({ exposure: 1, sunColor: 0xffffff, grade: { splitTone: 1, splitShadow: [-0.04, 0.006, 0.048], splitLight: [0.046, 0.01, -0.048] } });
  assert.deepEqual([look.values.splitShadow.x, look.values.splitShadow.y, look.values.splitShadow.z], [-0.04, 0.006, 0.048], 'the shadow tint of the pair');
  assert.deepEqual([look.values.splitLight.x, look.values.splitLight.y, look.values.splitLight.z], [0.046, 0.01, -0.048], 'the light tint of the pair');
  look.setPreset({ exposure: 1, sunColor: 0xffffff, grade: { splitTone: 0.5 } });
  assert.ok(Math.abs(look.values.splitShadow.z - 0.034 * 0.5) < 1e-9, 'the scalar falls back to the house pair, halved');
  assert.match(FINAL_FRAGMENT, /uniform vec3 uSplitShadow;/);
  assert.match(FINAL_FRAGMENT, /uniform vec3 uSplitLight;/);
  assert.match(FINAL_FRAGMENT, /uSplitShadow \* shadowBand \+ uSplitLight \* lightBand/, 'the pair, banded, in the final pass');
  // The final pass adds it in scene light, on bright pixels only (a dark wall in front of the sun stays dark).
  assert.match(FINAL_FRAGMENT, /uniform vec4 uSun;/);
  const glare = FINAL_FRAGMENT.match(/if \( uSun\.z > 0\.0 \) \{([^}]*)\}/);
  assert.ok(glare, 'the glare block');
  assert.match(glare[1], /smoothstep\( [\d.]+, [\d.]+, luma\( col \) \* uExposure \)/, 'gated by the pixel\'s brightness');
});

test('final pass: sharpen runs before FXAA and only sharpens the centre tap, so the edge filter sees the restored edge', () => {
  const sharpenAt = FINAL_FRAGMENT.indexOf('if ( uSharpen > 0.0 ) centre = sharpen( uv, centre, centre );');
  const aaAt = FINAL_FRAGMENT.indexOf('col = antialias( uv, centre );');
  assert.ok(sharpenAt > 0, 'sharpen takes the centre for both colour and clamp');
  assert.ok(aaAt > sharpenAt, 'sharpen call before the antialias call');
  assert.ok(!FINAL_FRAGMENT.includes('sharpen( uv, col, centre )'), 'no separate col/centre pair');
});

/**
 * Maps that keep a shade floor instead of the sky-fill cap (the lead, 2026-11-30): what the shaded wall at
 * eye level measured against the sunlit one on the map's HD 4000 stills, and the most sky fill allowed.
 */
const SHADE_FLOOR = {
  // Cordon: the alley's shaded wall at eye level 0.32 of its sunlit one on high, 0.25 on low (HD 4000 stills,
  // 2026-11-30; 0.03 and 0.01 under the cap), the two gates' views within 2 of each other in mean brightness.
  cordon: { maxSky: 0.75 },
  // Beacon Point: the tower's south face is the back of the contested middle, and the sun is over the sea
  // to the north-east, so that face never sees it. Measured on the 2026-12-07 stills: the shaded face at
  // eye level 0.14 of the sunlit one before the ground bounce, and a quarter of it after (the house's
  // floor), so the map holds a shade floor instead of the open maps' sky cap.
  beacon: { maxSky: 0.75 },
};

test('firstmin-2, the world\'s look: every map is graded (contrast, split tone, vignette) and hazed with depth, its shade no flat wash of sky light', async () => {
  const { initMaps, loadMap, availableMapIds } = await import('../shared/maps/index.js');
  await initMaps({ build: true });
  for (const id of ['drydock', 'sandhaven', 'railyard', 'cordon', 'bluestone', 'foundry', 'beacon', 'graveyard', 'testrange']) {
    assert.ok(availableMapIds().includes(id), id);
    const L = (await loadMap(id)).lighting;
    // Haze you can see at fighting range: 7-16% of the fog's colour at 40 m (FogExp2); Railyard's no more than main's.
    const at40 = 1 - Math.exp(-((L.fogDensity * 40) ** 2));
    assert.ok(at40 >= (id === 'railyard' ? 0.03 : 0.07) && at40 <= 0.16, `${id}: ${(100 * at40).toFixed(1)}% haze at 40 m`);
    if (id === 'railyard') {
      // The owner (firstmin-2 review): less orange, and the distance reads (main's haze, 3.9% at 40 m: more of it lost
      // the enemy at 40 m, tools/readability.mjs); moody by its grade, nearer the others' strength.
      assert.ok(L.grade.temperature <= 0.3, `railyard: temperature ${L.grade.temperature}`);
      assert.ok(at40 <= 0.04, `railyard: ${(100 * at40).toFixed(1)}% haze at 40 m`);
      const f = L.fogColor;
      assert.ok(((f >> 16) & 255) - (f & 255) <= 64, `railyard: a dusk haze, not an orange one (#${f.toString(16)})`);
      // Audit next tier: the haze colour darkens (0xb4927a -> 0x9a7860) so the fogged backdrop
      // silhouettes against the dusk sky at the horizon instead of washing into it.
      assert.equal(f, 0x9a7860, `railyard: fog #${f.toString(16)}`);
    }
    assert.ok(L.grade.contrast >= 1.12, `${id}: contrast ${L.grade.contrast}`);
    // Audit next tier, exact pins: golden/dusk maps push contrast 1.22-1.28, Sandhaven bleaches
    // warm at saturation 1.0, Cordon stays the muted one at 0.88. Test Range keeps the legacy
    // scalar split tone (its map file is outside this slice); every shipped map authors the pair.
    const GRADE = {
      drydock: { contrast: 1.26, saturation: 0.98, sunGlare: 0.7 },
      sandhaven: { contrast: 1.18, saturation: 1.0, sunGlare: 0.55 },
      railyard: { contrast: 1.24, saturation: 0.94, sunGlare: 0.65 },
      cordon: { contrast: 1.12, saturation: 0.88, sunGlare: 0.15 },
      bluestone: { contrast: 1.24, saturation: 0.92, sunGlare: 0.6 },
      foundry: { contrast: 1.22, saturation: 0.92, sunGlare: 0.2 },
      beacon: { contrast: 1.2, saturation: 0.94, sunGlare: 0.35 },
      graveyard: { contrast: 1.2, saturation: 0.9, sunGlare: 0.25 },
      testrange: { contrast: 1.15, saturation: 0.9 },
    }[id];
    assert.equal(L.grade.contrast, GRADE.contrast, `${id}: contrast ${L.grade.contrast}`);
    assert.equal(L.grade.saturation, GRADE.saturation, `${id}: saturation ${L.grade.saturation}`);
    if (id === 'testrange') {
      assert.ok(L.grade.splitTone >= 0.55, `${id}: split tone ${L.grade.splitTone}`);
    } else {
      assert.equal(L.grade.sunGlare, GRADE.sunGlare, `${id}: sun glare ${L.grade.sunGlare}`);
      assert.ok(Array.isArray(L.grade.splitShadow) && Array.isArray(L.grade.splitLight), `${id}: the split-tone pair`);
      const peak = (v) => Math.max(...v.map(Math.abs));
      assert.ok(peak(L.grade.splitShadow) >= 0.015 && peak(L.grade.splitLight) >= 0.02, `${id}: a split tone you can see (${L.grade.splitShadow} / ${L.grade.splitLight})`);
      assert.ok(L.grade.splitShadow[2] > 0 && L.grade.splitLight[0] > 0 && L.grade.splitLight[2] < 0, `${id}: cool shade over warm light`);
    }
    if (id === 'drydock') assert.ok(L.skyClouds >= 0.35 && L.skyClouds <= 0.5, `drydock: clouds ${L.skyClouds}`);
    if (id === 'sandhaven') assert.ok(L.skyClouds >= 0.35 && L.skyClouds <= 0.5, `sandhaven: clouds ${L.skyClouds}`);
    if (id === 'beacon') assert.equal(L.backdrop, 'harbour', 'beacon: the harbour backdrop (containers and cranes over the sea), not the woodland');
    assert.ok(L.grade.vignette >= 0.32, `${id}: vignette ${L.grade.vignette}`);
    // The sky's fill no more than 0.36 of the sun: the shade side reads as shade. Except on a map whose
    // streets are canyons: there half of every frame is a wall facing away from the sun, and capped like the
    // open maps it went near black (an enemy stood against it unseen). Such a map holds a shade floor
    // instead, measured on its stills: the shaded wall at eye level at least a quarter of the sunlit one
    // (SHADE_FLOOR), with its sky fill and a warm ground bounce (groundBounce) still under the sun.
    if (SHADE_FLOOR[id]) {
      assert.ok(L.ambientIntensity / L.sunIntensity <= SHADE_FLOOR[id].maxSky, `${id}: sky ${L.ambientIntensity} to sun ${L.sunIntensity}`);
      // The bounce's light (intensity times its colour's linear luminance) stays under the sun's.
      const lin = (c) => ((c / 255) <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
      const g = L.groundBounce ? L.groundBounce.color : 0;
      const lum = 0.2126 * lin((g >> 16) & 255) + 0.7152 * lin((g >> 8) & 255) + 0.0722 * lin(g & 255);
      assert.ok(L.groundBounce && L.groundBounce.intensity > 0 && L.groundBounce.intensity * lum < L.sunIntensity, `${id}: a ground bounce under the sun`);
    } else {
      assert.ok(L.ambientIntensity / L.sunIntensity <= 0.36, `${id}: sky ${L.ambientIntensity} to sun ${L.sunIntensity}`);
      assert.ok(!L.groundBounce || L.groundBounce.intensity === 0, `${id}: no ground bounce`);
    }
  }
});
