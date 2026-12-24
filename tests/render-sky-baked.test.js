// §7.8: baked sky constants. Every lighting preset carries the measured radiance of its lighting sky
// (measureSkyIrradiance on a GPU: one atlas read-back per capture), and apply() uses them before measuring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DEFAULT_LIGHTING } from '../shared/maps/builder.js';
import { initMaps, loadMap, MAP_IDS } from '../shared/maps/index.js';
import { createSky, SKY_TO_SUN, SKY_IRRADIANCE_DEFAULT } from '../client/src/render/sky.js';
import { releasePmrem } from '../client/src/render/pmrem.js';

/**
 * A renderer as far as apply() touches it: the sky's measurement (a float target, five read-backs) and the
 * real PMREM generator's capture (cube faces drawn into targets). Nothing here reaches WebGL.
 */
function fakeRenderer({ floatReadback = true, hot = false } = {}) {
  let target = null;
  let readbacks = 0;
  return {
    get readbacks() {
      return readbacks;
    },
    coordinateSystem: THREE.WebGLCoordinateSystem,
    reversedDepthBuffer: false,
    isWebGLRenderer: false,
    xr: { enabled: true },
    autoClear: false,
    autoClearColor: false,
    autoClearDepth: false,
    autoClearStencil: false,
    extensions: { has: (name) => floatReadback && name === 'EXT_color_buffer_float' },
    getRenderTarget: () => target,
    setRenderTarget(t) {
      target = t;
    },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (c) => c,
    clear() {},
    render() {},
    readRenderTargetPixels(t, x, y, w, h, buf) {
      readbacks++;
      // A sky of one hue, 0.4 : 0.5 : 0.6. `hot` makes the first (zenith) texel ~1000x the dome: the aureole.
      for (let i = 0; i < buf.length; i += 4) {
        if (hot && i === 0) {
          buf[i] = 480;
          buf[i + 1] = 470;
          buf[i + 2] = 460;
        } else {
          buf[i] = 0.4;
          buf[i + 1] = 0.5;
          buf[i + 2] = 0.6;
        }
      }
    },
  };
}

const withoutBaked = () => {
  const preset = { ...DEFAULT_LIGHTING };
  delete preset.skyMeasured;
  return preset;
};
const fog = () => new THREE.Color(0.5, 0.55, 0.6);

test('every lighting preset (each map and DEFAULT_LIGHTING) carries finite positive skyMeasured data', async () => {
  const presets = [['DEFAULT_LIGHTING', DEFAULT_LIGHTING]];
  await initMaps();
  for (const id of MAP_IDS) presets.push([id, (await loadMap(id)).lighting]);
  for (const [name, preset] of presets) {
    const measured = preset.skyMeasured;
    assert.ok(measured, `${name}: skyMeasured present`);
    for (const key of ['irradiance', 'median']) {
      assert.ok(typeof measured[key] === 'number' && Number.isFinite(measured[key]) && measured[key] > 0, `${name}: skyMeasured.${key} finite positive`);
    }
    assert.ok(Array.isArray(measured.rgb) && measured.rgb.length === 3, `${name}: skyMeasured.rgb has 3 channels`);
    assert.ok(measured.rgb.every((c) => typeof c === 'number' && Number.isFinite(c) && c > 0), `${name}: skyMeasured.rgb finite positive`);
  }
});

test('sky.apply takes a preset\'s baked skyMeasured with no GPU read-back; a preset without one is measured in one read-back, and the cap comes from the median either way', () => {
  const baked = { irradiance: 4, median: 0.1, rgb: [1, 2, 3] };
  const bakedRenderer = fakeRenderer();
  const bakedSky = createSky(/** @type {any} */ (bakedRenderer));
  const bakedEnv = bakedSky.apply({ ...DEFAULT_LIGHTING, skyMeasured: baked }, fog());

  assert.equal(bakedRenderer.readbacks, 0, 'no measureSkyIrradiance: not one read-back');
  assert.equal(bakedSky.last.measured, true, 'the baked numbers are measured ones');
  assert.equal(bakedSky.last.irradiance, baked.irradiance);
  assert.equal(bakedSky.last.median, baked.median);
  assert.deepEqual([...bakedSky.irradianceRgb], baked.rgb, 'the baked rgb is the hue the studio is levelled from');
  const expectedIntensity = (DEFAULT_LIGHTING.ambientIntensity * SKY_TO_SUN * DEFAULT_LIGHTING.sunIntensity) / baked.irradiance;
  assert.ok(Math.abs(bakedEnv.intensity - expectedIntensity) < 1e-12, 'the level is the baked irradiance\'s');

  // The measured path: five faces into one atlas target, read back once (§7.8: not ten sync flushes).
  const measuredRenderer = fakeRenderer();
  const measuredSky = createSky(/** @type {any} */ (measuredRenderer));
  const measuredEnv = measuredSky.apply(withoutBaked(), fog());

  assert.equal(measuredRenderer.readbacks, 1, 'one atlas read-back for the five looks');
  assert.equal(measuredSky.last.measured, true);
  assert.ok(measuredSky.last.median > 0);
  const rgb = [...measuredSky.irradianceRgb];
  assert.ok(rgb[2] > rgb[1] && rgb[1] > rgb[0], 'the measured rgb is the read-back\'s hue');
  assert.equal(measuredEnv.irradiance, measuredSky.last.irradiance);

  // Both paths set the cap as median x LIGHT_CAP_MEDIANS (sky.js); the baked path uses its own median.
  const capMedians = measuredSky.last.cap / measuredSky.last.median;
  assert.ok(capMedians > 1);
  assert.ok(Math.abs(bakedSky.last.cap - baked.median * capMedians) < 1e-9 * bakedSky.last.cap, `the baked median sets the cap (${bakedSky.last.cap})`);

  // The cap is applied to the read-back pixels themselves, with the shader's own scale: a texel ~1000x
  // the dome counts at most cap x its weight, so the total barely moves (uncapped it would jump ~2/3).
  const hotRenderer = fakeRenderer({ hot: true });
  const hotSky = createSky(/** @type {any} */ (hotRenderer));
  const hotEnv = hotSky.apply(withoutBaked(), fog());
  assert.equal(hotRenderer.readbacks, 1);
  assert.ok(hotEnv.irradiance > measuredEnv.irradiance, 'the capped hot texel still adds its capped share');
  assert.ok(hotEnv.irradiance < measuredEnv.irradiance * 1.1, `hot texel capped on the CPU (${hotEnv.irradiance} vs uniform ${measuredEnv.irradiance})`);
  assert.ok(Math.abs(hotSky.last.cap - measuredSky.last.cap) < 1e-9 * hotSky.last.cap, 'one hot texel does not move the median cap');

  releasePmrem(hotRenderer, true);
  releasePmrem(bakedRenderer, true);
  releasePmrem(measuredRenderer, true);
});

test('a preset without skyMeasured on a renderer that cannot read floats falls back to SKY_IRRADIANCE_DEFAULT', () => {
  const renderer = fakeRenderer({ floatReadback: false });
  const sky = createSky(/** @type {any} */ (renderer));
  const env = sky.apply(withoutBaked(), fog());

  assert.equal(renderer.readbacks, 0);
  assert.equal(sky.last.measured, false);
  assert.equal(env.irradiance, SKY_IRRADIANCE_DEFAULT);
  assert.ok(env.intensity > 0 && Number.isFinite(env.intensity));
  releasePmrem(renderer, true);
});
