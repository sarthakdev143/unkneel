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
  /** The still asked for last ('' for none, or after a failed load so the same map can retry). */
  let want = '';
  /** The layer showing or fading in; null while nothing is (or a new still is loading). */
  let layer = null;
  let ticket = 0;

  /** Fades a layer out and drops it (with its drift animation) once the fade is over. */
  function retire(old) {
    if (!old) return;
    old.classList.remove('is-on');
    setTimeout(() => old.remove(), 900);
  }

  /** @param {string} src @param {boolean} [now] the browser has it already: up at once, no fade of its own */
  function show(src, now = false) {
    const next = document.createElement('div');
    next.className = `sh-art__img${now ? ' is-on' : ''}`;
    next.style.backgroundImage = `url("${src}")`;
    el.append(next);
    layer = next;
    if (now) return;
    // Two frames, so the fade runs from the new layer's transparent first paint; not if it was
    // retired in between.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (layer === next) next.classList.add('is-on');
      }),
    );
  }

  return {
    el,
    /** @param {string|null|undefined} mapId */
    set(mapId) {
      const url = keyArtUrl(mapId || '') || '';
      if (url === want) return;
      want = url;
      const mine = ++ticket;
      // The old map's still never stands under the new map's name, not even while the new one
      // downloads (a cached one is there at once, so the change reads as a crossfade).
      retire(layer);
      layer = null;
      if (!url) return;
      const src = BASE + url;
      const img = new Image();
      img.decoding = 'async';
      let up = false;
      img.onload = () => {
        if (mine === ticket && !up) show(src);
        up = true;
      };
      img.onerror = () => {
        if (mine === ticket) want = '';
      };
      img.src = src;
      // Already the browser's (the boot splash warms the first match's still, firstmin-1): up at once. Its fade
      // would wait two frames, which a match load holds back for seconds; the screen's own fade carries it in.
      if (img.complete && img.naturalWidth > 0) {
        up = true;
        show(src, true);
      }
    },
  };
}
