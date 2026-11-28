// The decal atlas's paint worker, from the page's side (decalAtlas.js; CONTRACT 9.7, home-smooth): spawn it,
// hand it the cells, take its pixels or give it up. A chunk of its own, asked for as a map build starts
// (decalAtlas.js loadPainter): it is no part of the first load. And the page's own painting of the atlas,
// where the worker could not.

import { harvest, paintCell, painterOf } from './decalPaint.js';

/**
 * The paint worker (decalWorker.js) must say it has started within this long (a blocked script, a CSP:
 * the page paints the atlas itself), counted from the paint's request, and send the atlas within PAINT_OFF_MS
 * after that. Long: a loaded laptop's worker took 4-7 s to start at high (and a silent one is rare: a blocked
 * one fails at once), and the page's own painting is 100-300 ms slices on Home (home-smooth review).
 */
export const PAINT_OFF_START_MS = 10000;
export const PAINT_OFF_MS = 20000;
/** The lettering face's file (ui/fonts.css): a worker loads fonts of its own. */
const FONT_URL = new URL('../ui/fonts/barlow-condensed-latin-700-normal.woff2', import.meta.url).href;

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * A paint worker (decalWorker.js), spawned ahead where it can be (the atlas's prewarm(), while the props
 * are placed) so that its start and its face's load are behind it when the atlas is painted. paint()
 * resolves {data, ms} (the pixels; how long the worker took to start, to load the face and to paint),
 * null when it could not (the page paints the atlas then), or 'cancelled' once the build is gone; the
 * worker is let go either way. Null when no worker can be made.
 * @param {number} [startMs]
 */
export function spawnPainter(startMs = PAINT_OFF_START_MS) {
  /** @type {Worker} */
  let worker;
  try {
    worker = new Worker(new URL('./decalWorker.js', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
  const spawned = clock();
  let startedAt = 0;
  let done = false;
  /** @type {{resolve: (r: any) => void, timer: any, poll: any, size: number}|null} */
  let waiting = null;
  // The start's clock runs from the paint's request: a worker spawned ahead that is slow to start (a
  // loaded laptop, its boot) is not given up on before anything was asked of it.
  let startTimer = 0;
  function finish(result) {
    if (done) return;
    done = true;
    clearTimeout(startTimer);
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
    if (waiting) {
      clearTimeout(waiting.timer);
      clearInterval(waiting.poll);
      waiting.resolve(result);
      waiting = null;
    }
  }
  worker.onmessage = (e) => {
    const m = e.data || {};
    if (m.started) {
      startedAt = clock();
      clearTimeout(startTimer);
      if (waiting && !waiting.timer) waiting.timer = setTimeout(() => finish(null), PAINT_OFF_MS);
      return;
    }
    const ok = waiting && m.data instanceof Uint8Array && m.data.length === waiting.size * waiting.size * 4;
    finish(ok ? { data: m.data, ms: { start: Math.round(startedAt - spawned), ...(m.ms || {}) } } : null);
  };
  worker.onerror = (e) => {
    e?.preventDefault?.();
    finish(null);
  };
  worker.postMessage({ type: 'font', font: FONT_URL });
  return {
    /** @param {{size: number, scratchW: number, scratchH: number, cells: any[]}} msg @param {() => boolean} isCancelled */
    paint(msg, isCancelled) {
      if (done) return Promise.resolve(null);
      return new Promise((resolve) => {
        // Not started yet, it gets startMs from now to start; started, the paint gets PAINT_OFF_MS.
        waiting = { resolve, timer: startedAt ? setTimeout(() => finish(null), PAINT_OFF_MS) : 0, poll: 0, size: msg.size };
        if (!startedAt) startTimer = setTimeout(() => finish(null), startMs);
        waiting.poll = setInterval(() => isCancelled() && finish('cancelled'), 50);
        worker.postMessage({ type: 'paint', font: FONT_URL, ...msg });
      });
    },
    /** Let an unused worker go (the build went without an atlas). */
    stop: () => finish(null),
  };
}


/**
 * Paint the packed cells into `data` (a `size`-square atlas) on the page, time-sliced: the scratch canvas
 * with its first draw is a step or two; then two per cell. False when the build is gone (or no 2D context).
 */
export async function paintOnPage(list, scratchW, scratchH, data, size, slicer) {
  const stage = slicer.stage;
  if (await slicer.pause()) return false;
  slicer.stage = `${stage}: atlas canvas`;
  const canvas = document.createElement('canvas');
  canvas.width = scratchW;
  canvas.height = scratchH;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return false;
  if (await slicer.pause()) return false;
  g.clearRect(0, 0, 4, 4);
  if (await slicer.pause()) return false;
  for (const c of list) {
    slicer.stage = `${stage}: paint ${c.key.split(':')[0]}`;
    paintCell(g, c, painterOf(c.desc));
    if (slicer.due() && (await slicer.pause())) return false;
    slicer.stage = `${stage}: read back`;
    harvest(g, c, data, size);
    if (slicer.due() && (await slicer.pause())) return false;
  }
  slicer.stage = stage;
  return true;
}
