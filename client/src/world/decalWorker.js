// The decal atlas painted off the main thread (CONTRACT 9.7, home-smooth): the canvas work of a
// map's decals, lettering and posters (90-230 ms of rasterisation per cell slice on an Intel HD 4000,
// in the slices of Home's backdrop build) runs on an OffscreenCanvas here, by the very code the page
// would run (decalPaint.js). Its first message, whatever it is, is answered at once with
// {started: true}. {type: 'font', font} loads the lettering face ahead (the page spawns it while the
// props are placed); {type: 'paint', size, scratchW, scratchH, font, cells} paints every cell into the
// atlas's pixels and sends them back without a copy, with how long the face and the paint took
// ({data, ms: {font, fontWait, paint}}). Anything it cannot do is {error}: the page paints then.

import { FONT_FAMILY_NAME, paintAtlas } from './decalPaint.js';

const clock = () => performance.now();

/** Load the lettering face here (a worker has its own font set): resolves the ms it took. */
async function loadFont(url) {
  const t0 = clock();
  if (typeof FontFace !== 'function' || !self.fonts) throw new Error('no fonts in this worker');
  const face = new FontFace(FONT_FAMILY_NAME, `url(${url})`, { weight: '700' });
  self.fonts.add(await face.load());
  return Math.round(clock() - t0);
}

// In a dedicated worker only (a test imports decalPaint.js in Node, never this file as a module).
if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  let started = false;
  /** @type {Promise<number>|null} the face's load, started by the first message that names it */
  let font = null;
  self.onmessage = async (e) => {
    const m = e.data || {};
    if (!started) {
      started = true;
      self.postMessage({ started: true });
    }
    if (!font && m.font) {
      font = loadFont(m.font);
      // A failed load is the paint's to report.
      font.catch(() => {});
    }
    if (m.type !== 'paint') return;
    try {
      if (typeof OffscreenCanvas !== 'function') throw new Error('no OffscreenCanvas');
      if (!font) throw new Error('no face named');
      const t0 = clock();
      const fontMs = await font;
      const t1 = clock();
      const canvas = new OffscreenCanvas(m.scratchW, m.scratchH);
      const g = canvas.getContext('2d', { willReadFrequently: true });
      if (!g) throw new Error('no 2D context');
      const data = paintAtlas(g, m.cells, m.size);
      self.postMessage({ data, ms: { font: fontMs, fontWait: Math.round(t1 - t0), paint: Math.round(clock() - t1) } }, [data.buffer]);
    } catch (err) {
      self.postMessage({ error: String((err && err.message) || err) });
    }
  };
}
