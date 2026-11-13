// Map key art: a still of each map rendered from the game (client/public/keyart/<id>.webp),
// behind the loading screen and the lobby. The art is decoration only: it loads on its own,
// fades in when it has, and a screen that never gets it keeps its flat background.

import { isMapId } from '../../../../shared/maps/index.js';

/** Budget per still (tests/uishell-model): small enough never to hold up a screen. */
export const KEY_ART_MAX_BYTES = 160 * 1024;

// The public folder sits at the app's base, wherever the page itself is (the dev viewer lives
// under /dev/). Outside Vite (Node tests) there is no base and the path stays relative.
const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';

/** @param {string} mapId @returns {string|null} the still's URL, relative to the page */
export function keyArtUrl(mapId) {
  return mapId && isMapId(mapId) ? `keyart/${mapId}.webp` : null;
}

/**
 * A full-bleed layer showing one map's art; a new map crossfades over the old.
 * @param {{ drift?: boolean }} [opts] drift: a slow push-in (only where nothing above it blurs
 *   the backdrop: a moving layer under backdrop-filter re-blurs every frame)
 */
export function createKeyArt(opts = {}) {
  const el = document.createElement('div');
  el.className = `sh-art${opts.drift ? ' sh-art--drift' : ''}`;
  el.setAttribute('aria-hidden', 'true');
  let current = '';
  let layer = null;
  let ticket = 0;

  function show(url) {
    const next = document.createElement('div');
    next.className = 'sh-art__img';
    next.style.backgroundImage = `url("${url}")`;
    el.append(next);
    const old = layer;
    layer = next;
    // Two frames, so the fade runs from the new layer's transparent first paint.
    requestAnimationFrame(() => requestAnimationFrame(() => next.classList.add('is-on')));
    if (old) {
      old.classList.remove('is-on');
      setTimeout(() => old.remove(), 900);
    }
  }

  return {
    el,
    /** @param {string|null|undefined} mapId */
    set(mapId) {
      const url = keyArtUrl(mapId || '');
      if (url === current) return;
      current = url || '';
      const mine = ++ticket;
      if (!url) {
        layer?.classList.remove('is-on');
        return;
      }
      const src = BASE + url;
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (mine === ticket) show(src);
      };
      img.src = src;
    },
  };
}
