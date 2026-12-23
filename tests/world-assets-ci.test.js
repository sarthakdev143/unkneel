// The world-assets build step (CONTRACT 9.7, vite.config.js worldAssets): UNKNEEL_WORLD_ASSETS=0
// leaves every map's baked mesh and light out of a build, and the client then builds each world by
// code (the mesher chunk is kept for exactly that), so a build with the switch set is not broken,
// just slow to start. A local dev may set it for speed; CI must never ship one, because the
// shipped build would silently lose its baked assets. The decision refuses that combination.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worldAssetsEnabled } from '../tools/worldAssets.mjs';
import { assertShippedMapsValid } from '../vite.config.js';
import { loadMap } from '../shared/maps/index.js';

test('world assets: UNKNEEL_WORLD_ASSETS=0 is refused in CI, naming the switch', () => {
  assert.throws(
    () => worldAssetsEnabled({ UNKNEEL_WORLD_ASSETS: '0', CI: 'true' }),
    /UNKNEEL_WORLD_ASSETS/,
    'a CI build with the baked world assets switched off fails loudly',
  );
});

test('world assets: a local build may skip them, and anything else builds', () => {
  assert.equal(worldAssetsEnabled({ UNKNEEL_WORLD_ASSETS: '0' }), false, 'local dev may skip for speed');
  assert.equal(worldAssetsEnabled({}), true, 'the default is to build');
  assert.equal(worldAssetsEnabled({ UNKNEEL_WORLD_ASSETS: '1', CI: 'true' }), true, 'CI builds them');
});

// CRITIQUE 25.16: initMaps only marks a broken map unavailable, so a build that embeds the map
// chunks but never builds/validates them stays green while that map silently vanishes. The
// config's shipped-map check must fail the build, naming the map, instead of omitting it.
test('build: a shipped map failing validateMap fails the build naming it, not silently omitted', async () => {
  const broken = {
    MAP_IDS: ['brokenmap'],
    initMaps: async () => {},
    isMapAvailable: () => true,
    getMapError: () => '',
    getMap: () => ({ id: 'brokenmap' }),
  };
  await assert.rejects(assertShippedMapsValid(broken), /world-assets: shipped maps unavailable or invalid: brokenmap: invalid \(name missing/, 'an invalid shipped map is a build failure naming the map');
});

test('build: an unavailable shipped map fails the build naming it and its error', async () => {
  const gone = {
    MAP_IDS: ['gone'],
    initMaps: async () => {},
    isMapAvailable: () => false,
    getMapError: () => 'boom-load',
    getMap: () => { throw new Error('not available'); },
  };
  await assert.rejects(assertShippedMapsValid(gone), /world-assets: shipped maps unavailable or invalid: gone: boom-load/, 'an unavailable shipped map is a build failure naming the map and why');
});

test('build: a valid shipped map passes the check', async () => {
  const def = await loadMap('testrange');
  const ok = {
    MAP_IDS: ['testrange'],
    initMaps: async () => {},
    isMapAvailable: () => true,
    getMapError: () => '',
    getMap: () => def,
  };
  await assertShippedMapsValid(ok);
});
