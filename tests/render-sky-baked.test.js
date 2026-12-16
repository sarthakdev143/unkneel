// §7.8: baked sky constants. Every lighting preset carries the measured radiance of its lighting sky
// (measureSkyIrradiance on a GPU: 10 flushes per capture), and apply() uses them before measuring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LIGHTING } from '../shared/maps/builder.js';
import { initMaps, loadMap, MAP_IDS } from '../shared/maps/index.js';

const source = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const body = (text, start, end) => {
  const a = text.indexOf(start);
  assert.ok(a >= 0, `missing: ${start}`);
  const b = text.indexOf(end, a + start.length);
  assert.ok(b > a, `missing: ${end}`);
  return text.slice(a, b);
};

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

test('sky.apply reads preset.skyMeasured before any measureSkyIrradiance call and keeps the measured fallback', () => {
  const sky = source('../client/src/render/sky.js');
  const applyBody = body(sky, 'apply(preset, fogColor, sunColor) {', '\n    },');
  const branch = applyBody.indexOf('if (preset.skyMeasured)');
  const firstMeasure = applyBody.indexOf('measureSkyIrradiance(');
  assert.ok(branch >= 0, 'apply branches on preset.skyMeasured');
  assert.ok(firstMeasure > branch, 'the baked branch is before the first measureSkyIrradiance() call');
  const bakedBlock = body(applyBody, 'if (preset.skyMeasured) {', '\n      } else {');
  assert.match(bakedBlock, /capUniform\.value\s*=\s*median\s*\*\s*LIGHT_CAP_MEDIANS/, 'baked median sets the cap as the measured path does');
  assert.match(bakedBlock, /measuredRgb\[0\]\s*=/, 'baked rgb is copied into measuredRgb');
  const fallback = body(applyBody, '} else {', '\n      }');
  assert.match(fallback, /measureSkyIrradiance\(renderer, lightScene\)/, 'the measured path stays for presets without skyMeasured');
});
