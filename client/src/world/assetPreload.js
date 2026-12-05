// The first world's asset files asked for as the page starts (CONTRACT 9.7, coldstart 2026-11-30): an inline
// script the build writes into index.html (vite.config.js worldAssets) after the world assets' manifest. buildMap
// fetches them when the environment's init has returned, two or three seconds into a cold boot on the HD 4000
// laptop, when every core is busy: there the files' answer came 2-3 s late (a cached pair too), the build waited
// on it, and past ASSET_WAIT_MS ran the mesher and the bake instead. Preloaded with the page, they are in the
// page's memory by then (as=fetch with CORS anonymous is the request worldAsset.js's fetch() makes, so it is used,
// never fetched twice).
//
// Only a map that is sure to be built first is preloaded: a page's backdrop (`?map=` if it names one, else the
// default map), and on CrazyGames a first visit's (no guest token: its guided match is on the default map, 6.1);
// a returning browser's map is the server's to name, Training and dev runs build none at boot. The light file is
// the preset's ray count: CrazyGames starts a player who never chose on low (app.js), any page with an explicit
// preset (the URL's, else the saved one) uses its own; an `auto` page leaves the light to buildMap.

/** The settings' storage key (core/settings.js SETTINGS_KEY) and the guest token's (net/identity.js GUEST_KEY). */
const SETTINGS_KEY = 'unkneel.settings.v1';
const GUEST_KEY = 'unkneel.guest';

/**
 * The inline script's source.
 * @param {string} metaName the manifest's meta tag name (WORLD_ASSET_META)
 * @param {string} defaultMapId the default map (shared/maps defaultMapId)
 * @param {Record<string, number>} raysByPreset aoBakeSamples of each preset (render/quality.js)
 */
export function assetPreloadScript(metaName, defaultMapId, raysByPreset) {
  const conf = JSON.stringify({ meta: metaName, map: defaultMapId, rays: raysByPreset, settings: SETTINGS_KEY, guest: GUEST_KEY });
  return `(function (c) {
  try {
    var q = new URLSearchParams(location.search);
    if (q.get('worldbake') === '0' || q.has('offline') || q.has('autoplay')) return;
    var el = document.querySelector('meta[name="' + c.meta + '"]');
    var m = el && JSON.parse(el.getAttribute('content'));
    var ls = null;
    try { ls = window.localStorage; } catch (e) {}
    var cg = q.get('portal') === 'crazygames';
    if (cg && ls && ls.getItem(c.guest)) return;
    var id = !cg && q.get('map') && m.maps[q.get('map')] ? q.get('map') : c.map;
    var entry = m && m.maps && m.maps[id];
    if (!entry || !entry.mesh) return;
    var preset = q.get('quality');
    if (!c.rays[preset]) {
      preset = 'auto';
      try { preset = (JSON.parse((ls && ls.getItem(c.settings)) || '{}') || {}).quality || 'auto'; } catch (e) {}
    }
    if (cg && !q.get('quality')) preset = preset === 'auto' ? 'low' : preset === 'ultra' ? 'auto' : preset;
    var files = [entry.mesh];
    var light = c.rays[preset] && entry.light && entry.light[c.rays[preset]];
    if (light) files.push(light);
    for (var i = 0; i < files.length; i++) {
      var link = document.createElement('link');
      link.rel = 'preload';
      link.as = 'fetch';
      link.crossOrigin = 'anonymous';
      link.href = files[i];
      document.head.appendChild(link);
    }
  } catch (e) {}
})(${conf});`;
}
