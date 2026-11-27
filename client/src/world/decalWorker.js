// The decal atlas painted off the main thread (CONTRACT 9.7, home-smooth): the canvas work of a
// map's decals, lettering and posters (90-230 ms of rasterisation per cell slice on an Intel HD 4000,
// in the slices of Home's backdrop build) runs on an OffscreenCanvas here, by the very code the page
// would run (decalPaint.js). Asked {size, scratchW, scratchH, font, cells}, it says {started: true} at
// once, loads the lettering face, paints every cell into the atlas's pixels and sends them back
// without a copy ({data}); anything it cannot do is {error}, and the page paints the atlas itself.

import { FONT_FAMILY_NAME, paintAtlas } from './decalPaint.js';

/** Load the lettering face here (a worker has its own font set): the page's is not shared. */
async function loadFont(url) {
  if (typeof FontFace !== 'function' || !self.fonts) throw new Error('no fonts in this worker');
  const face = new FontFace(FONT_FAMILY_NAME, `url(${url})`, { weight: '700' });
  self.fonts.add(await face.load());
}

// In a dedicated worker only (a test imports decalPaint.js in Node, never this file as a module).
if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = async (e) => {
    const m = e.data || {};
    self.postMessage({ started: true });
    try {
      if (typeof OffscreenCanvas !== 'function') throw new Error('no OffscreenCanvas');
      await loadFont(m.font);
      const canvas = new OffscreenCanvas(m.scratchW, m.scratchH);
      const g = canvas.getContext('2d', { willReadFrequently: true });
      if (!g) throw new Error('no 2D context');
      const data = paintAtlas(g, m.cells, m.size);
      self.postMessage({ data }, [data.buffer]);
    } catch (err) {
      self.postMessage({ error: String((err && err.message) || err) });
    }
  };
}
