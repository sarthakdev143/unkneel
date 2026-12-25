// What the world-assets build plugin writes into index.html (vite.config.js worldAssets()):
// the manifest meta tag the world module reads, then the preload script for the default map
// with every preset's rays. Pure and dependency-light (no `vite` import), so
// tests/world-asset-preload.test.js drives it behaviourally — a config import would drag
// the whole bundler into a Node test that only exercises string assembly.
import { WORLD_ASSET_META } from '../client/src/world/worldAsset.js';
import { assetPreloadScript } from '../client/src/world/assetPreload.js';
import { QUALITY } from '../client/src/render/quality.js';

/**
 * @param {string} html the page's html
 * @param {{format: number, maps: Record<string, unknown>}} manifest the world asset manifest
 * @param {string} defaultMap the first selectable map (the boot's world)
 * @returns {string} html with the meta + script inserted before </head>
 */
export function worldAssetTags(html, manifest, defaultMap) {
  const content = JSON.stringify(manifest).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const rays = Object.fromEntries(Object.entries(QUALITY).map(([name, q]) => [name, q.aoBakeSamples]));
  return html.replace('</head>', `  <meta name="${WORLD_ASSET_META}" content="${content}">
  <script>${assetPreloadScript(WORLD_ASSET_META, defaultMap, rays)}</script>
  </head>`);
}
