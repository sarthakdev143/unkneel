// The first world's asset files asked for as the page starts (coldstart, CONTRACT 9.7): the inline script the
// build writes into index.html after the manifest preloads only a map sure to be built first, and the light file of
// a preset it can know, with the request worldAsset.js's fetch() makes (as=fetch, CORS anonymous).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetPreloadScript } from '../client/src/world/assetPreload.js';
import { worldAssetTags } from '../tools/worldAssetTags.mjs';
import { WORLD_ASSET_META } from '../client/src/world/worldAsset.js';
import { QUALITY } from '../client/src/render/quality.js';

const RAYS = Object.fromEntries(Object.entries(QUALITY).map(([name, q]) => [name, q.aoBakeSamples]));
const MANIFEST = {
  format: 1,
  maps: {
    drydock: { mesh: '/assets/d-mesh.gzbin', light: { 8: '/assets/d-l8.gzbin', 12: '/assets/d-l12.gzbin', 16: '/assets/d-l16.gzbin', 24: '/assets/d-l24.gzbin' } },
    sandhaven: { mesh: '/assets/s-mesh.gzbin', light: { 8: '/assets/s-l8.gzbin', 12: '/assets/s-l12.gzbin', 16: '/assets/s-l16.gzbin', 24: '/assets/s-l24.gzbin' } },
  },
};

/** Run the script on a page with this query and storage; the links it added. */
function preloads(search, stored = {}, { storageThrows = false } = {}) {
  const links = [];
  const document = {
    querySelector: (sel) => (sel === `meta[name="${WORLD_ASSET_META}"]` ? { getAttribute: () => JSON.stringify(MANIFEST) } : null),
    createElement: () => ({}),
    head: { appendChild: (el) => links.push(el) },
  };
  const window = {};
  Object.defineProperty(window, 'localStorage', {
    get() {
      if (storageThrows) throw new Error('blocked');
      return { getItem: (k) => (k in stored ? stored[k] : null) };
    },
  });
  new Function('location', 'document', 'window', assetPreloadScript(WORLD_ASSET_META, 'drydock', RAYS))({ search }, document, window);
  for (const l of links) assert.deepEqual([l.rel, l.as, l.crossOrigin], ['preload', 'fetch', 'anonymous'], 'the request fetch() makes');
  return links.map((l) => l.href);
}
const settings = (quality) => ({ 'unkneel.settings.v1': JSON.stringify({ _v: 7, quality }) });

test('CrazyGames, a first visit: the default map\'s mesh and its low preset\'s light (a player who never chose starts on low)', () => {
  assert.deepEqual(preloads('?portal=crazygames'), ['/assets/d-mesh.gzbin', '/assets/d-l8.gzbin']);
  assert.deepEqual(preloads('?portal=crazygames', settings('auto')), ['/assets/d-mesh.gzbin', '/assets/d-l8.gzbin']);
  assert.deepEqual(preloads('?portal=crazygames', settings('high')), ['/assets/d-mesh.gzbin', '/assets/d-l16.gzbin'], 'a chosen preset');
  assert.deepEqual(preloads('?portal=crazygames', settings('ultra')), ['/assets/d-mesh.gzbin'], 'ultra plays auto there: its rays are unknown');
  assert.deepEqual(preloads('?portal=crazygames&quality=medium'), ['/assets/d-mesh.gzbin', '/assets/d-l12.gzbin'], "the URL's preset");
  assert.deepEqual(preloads('?portal=crazygames&map=sandhaven'), ['/assets/d-mesh.gzbin', '/assets/d-l8.gzbin'], 'its guided match is the default map');
  assert.deepEqual(preloads('?portal=crazygames', {}, { storageThrows: true }), ['/assets/d-mesh.gzbin', '/assets/d-l8.gzbin'], 'no storage: a first visit');
});

test('CrazyGames, a returning browser (a guest token kept): nothing, its map is the server\'s to name', () => {
  assert.deepEqual(preloads('?portal=crazygames', { 'unkneel.guest': 'g.tok' }), []);
});

test('the site: the backdrop\'s mesh (?map= when it names a map), its light only for a preset it can know; no boot world, nothing', () => {
  assert.deepEqual(preloads(''), ['/assets/d-mesh.gzbin'], 'auto: the light waits for the GPU');
  assert.deepEqual(preloads('', settings('low')), ['/assets/d-mesh.gzbin', '/assets/d-l8.gzbin']);
  assert.deepEqual(preloads('?map=sandhaven'), ['/assets/s-mesh.gzbin']);
  assert.deepEqual(preloads('?map=nowhere'), ['/assets/d-mesh.gzbin']);
  for (const q of ['?offline=1', '?autoplay=1&botplay=1', '?worldbake=0', '?portal=crazygames&offline=1']) assert.deepEqual(preloads(q), [], q);
});

test('the build writes it after the manifest, with the default map and every preset\'s rays', () => {
  // Behavioural (Tier 6.1 conversion): worldAssetTags (the pure seam the plugin's
  // transformIndexHtml feeds) is driven with a fixture manifest; the script it writes is then
  // driven through the fake page above, exactly as a player's browser would run it. The bake
  // itself (buildWorldAssets) is not re-run here — its output shape is the fixture's.
  const html = worldAssetTags('<html><head><title>x</title></head><body></body></html>', MANIFEST, 'drydock');
  assert.match(html, /<meta name="unkneel-world" content="\{&quot;format&quot;:1/);
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] || '';
  assert.ok(script.length > 100, 'a real preload script was written');
  const written = [];
  const document = {
    querySelector: (sel) => (sel === `meta[name="${WORLD_ASSET_META}"]` ? { getAttribute: () => JSON.stringify(MANIFEST) } : null),
    createElement: () => ({}),
    head: { appendChild: (el) => written.push(el) },
  };
  new Function('location', 'document', 'window', script)({ search: '?portal=crazygames' }, document, {});
  assert.deepEqual(written.map((l) => l.href), ['/assets/d-mesh.gzbin', '/assets/d-l8.gzbin'], 'the written script preloads the default map at low on a first CrazyGames visit');
  // Every preset's rays are in the script the build writes (the RAYS table assetPreloadScript
  // reads), so a chosen preset preloads its own light bake — driven, not pinned.
  const at = (search, stored) => {
    const links = [];
    const doc = { querySelector: document.querySelector, createElement: () => ({}), head: { appendChild: (el) => links.push(el) } };
    const win = {};
    Object.defineProperty(win, 'localStorage', { get: () => ({ getItem: (k) => (k in stored ? stored[k] : null) }) });
    new Function('location', 'document', 'window', script)({ search }, doc, win);
    return links.map((l) => l.href);
  };
  assert.deepEqual(at('?portal=crazygames', settings('high')), ['/assets/d-mesh.gzbin', '/assets/d-l16.gzbin']);
  assert.deepEqual(at('?portal=crazygames&quality=medium', {}), ['/assets/d-mesh.gzbin', '/assets/d-l12.gzbin']);
});
