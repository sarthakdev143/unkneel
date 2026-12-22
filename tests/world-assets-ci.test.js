// The world-assets build step (CONTRACT 9.7, vite.config.js worldAssets): UNKNEEL_WORLD_ASSETS=0
// leaves every map's baked mesh and light out of a build, and the client then builds each world by
// code (the mesher chunk is kept for exactly that), so a build with the switch set is not broken,
// just slow to start. A local dev may set it for speed; CI must never ship one, because the
// shipped build would silently lose its baked assets. The decision refuses that combination.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worldAssetsEnabled } from '../tools/worldAssets.mjs';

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
