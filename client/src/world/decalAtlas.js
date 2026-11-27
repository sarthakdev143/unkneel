// One texture for every static decal, prop marking and piece of lettering of a
// map. Cells are requested first (so their sizes are known), packed on shelves,
// painted on a 2D canvas and uploaded as a mip-mapped sRGB texture. Texels
// that stay transparent take the mean colour of their cell, so mip-mapping and
// filtering never pull a dark fringe round light paint.

import * as THREE from 'three';
import { hashString } from './util.js';
import { FONT, PAD, harvest, paintCell, painterOf } from './decalPaint.js';

export const canPaint = () => typeof document !== 'undefined' && typeof document.createElement === 'function';

/** Wait (briefly) for the lettering face; canvas text falls back to a system narrow face without it. */
export async function loadDecalFont() {
  try {
    if (typeof document === 'undefined' || !document.fonts?.load) return;
    await Promise.race([document.fonts.load(`700 48px ${FONT}`), new Promise((resolve) => setTimeout(resolve, 1200))]);
  } catch {
    // The fallback face is fine.
  }
}

/**
 * The paint worker (decalWorker.js) must say it has started within this long (a blocked script, a CSP:
 * the page paints the atlas itself), and send the atlas within PAINT_OFF_MS after that.
 */
export const PAINT_OFF_START_MS = 4000;
export const PAINT_OFF_MS = 20000;
/** The lettering face's file (ui/fonts.css): a worker loads fonts of its own. */
const FONT_URL = new URL('../ui/fonts/barlow-condensed-latin-700-normal.woff2', import.meta.url).href;

/** The browser can paint the atlas in a worker. */
export const canPaintOff = () => typeof Worker === 'function' && typeof OffscreenCanvas === 'function';

/**
 * Paint the atlas in decalWorker.js. Resolves its pixels, null when the worker could not (the page
 * paints it then), or 'cancelled' once the build is gone (the worker is stopped).
 * @param {{size: number, scratchW: number, scratchH: number, cells: any[]}} msg @param {() => boolean} isCancelled
 * @param {number} [startMs]
 * @returns {Promise<Uint8Array|null|'cancelled'>}
 */
function paintOff(msg, isCancelled, startMs = PAINT_OFF_START_MS) {
  return new Promise((resolve) => {
    /** @type {Worker} */
    let worker;
    try {
      worker = new Worker(new URL('./decalWorker.js', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    let timer = 0;
    let poll = 0;
    const end = (result) => {
      clearTimeout(timer);
      clearInterval(poll);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      resolve(result);
    };
    poll = setInterval(() => isCancelled() && end('cancelled'), 50);
    timer = setTimeout(() => end(null), startMs);
    worker.onmessage = (e) => {
      const m = e.data || {};
      if (m.started) {
        clearTimeout(timer);
        timer = setTimeout(() => end(null), PAINT_OFF_MS);
        return;
      }
      end(m.data instanceof Uint8Array && m.data.length === msg.size * msg.size * 4 ? m.data : null);
    };
    worker.onerror = (e) => {
      e?.preventDefault?.();
      end(null);
    };
    worker.postMessage({ ...msg, font: FONT_URL });
  });
}

/**
 * @param {{size: number, anisotropy: number, worker?: boolean, workerStartMs?: number}} opts size of the square
 *   atlas in pixels; worker: false paints on the page only, workerStartMs: PAINT_OFF_START_MS (tests)
 */
export function createDecalAtlas(opts) {
  /** @type {Map<string, any>} */
  const cells = new Map();
  let measure = null;
  let scale = 1;
  const size = opts.size;

  /**
   * A cell, painted by its description (decalPaint.js painterOf: a plain object, so the paint worker
   * can paint it too).
   */
  function cell(key, w, h, desc, seed) {
    let c = cells.get(key);
    if (!c) {
      c = { key, w: Math.max(4, Math.round(w)), h: Math.max(4, Math.round(h)), desc, seed: seed ?? hashString(key), x: 0, y: 0, pw: 0, ph: 0 };
      cells.set(key, c);
    }
    return c;
  }

  /** Width / height of a line of lettering in this face (so the quad can keep the glyph proportions). */
  function textAspect(text, style) {
    if (!canPaint()) return Math.max(1, text.length * 0.5);
    if (!measure) measure = document.createElement('canvas').getContext('2d');
    const px = 48 * 0.74;
    measure.font = `${style === 'spray' ? 'italic ' : ''}700 ${px}px ${FONT}`;
    if ('letterSpacing' in measure) measure.letterSpacing = `${style === 'spray' ? 0 : px * 0.05}px`;
    return (measure.measureText(text).width + PAD * 4) / 48;
  }

  return {
    cell,
    textAspect,
    /**
     * Lettering cell. `aspect` = width / height the quad will have; the text is fitted into it.
     * @param {string} text @param {'stencil'|'plain'|'spray'} style @param {number} aspect
     * @param {number} [metres] height of the quad in the world: tall lettering gets more texels
     */
    text(text, style, aspect, metres = 0.2) {
      const h = Math.max(40, Math.min(112, Math.round((metres * 220) / 8) * 8));
      const w = Math.min(1400, Math.max(24, h * aspect));
      return cell(`text:${style}:${h}:${Math.round(aspect * 20)}:${text}`, w, h, { k: 'text', text, style });
    },
    poster(text, seed) {
      return cell(`poster:${seed % 5}:${text}`, 176, 248, { k: 'poster', text }, hashString(text) ^ (seed % 5));
    },
    /** A few opaque white texels: solid-colour and gradient quads sample its middle. */
    white() {
      return cell('white', 12, 12, { k: 'white' });
    },
    get count() {
      return cells.size;
    },
    /** [u0, vTop, u1, vBottom] of a cell after render(); `inset` pixels are kept clear of the neighbours. */
    uv(c, inset = 0.75) {
      return [(c.x + inset) / size, (c.y + inset) / size, (c.x + c.pw - inset) / size, (c.y + c.ph - inset) / size];
    },
    /**
     * Pack, paint and upload.
     * @param {ReturnType<import('./util.js').createSlicer>|null} slicer null = paint in one go
     * @param {() => boolean} [isCancelled] the build is gone: a paint in the worker is dropped
     * @returns {Promise<THREE.Texture|null>|THREE.Texture|null} null without a DOM or when cancelled
     */
    render(slicer, isCancelled = () => false) {
      if (!canPaint() || cells.size === 0) return null;
      const list = [...cells.values()].sort((a, b) => b.h - a.h);
      // Shrink everything together until the shelves fit.
      let area = 0;
      for (const c of list) area += (c.w + PAD * 2) * (c.h + PAD * 2);
      scale = Math.min(1, Math.sqrt((size * size * 0.86) / area));
      for (let attempt = 0; attempt < 12; attempt++) {
        let x = PAD;
        let y = PAD;
        let shelf = 0;
        let fits = true;
        for (const c of list) {
          c.pw = Math.max(4, Math.round(c.w * scale));
          c.ph = Math.max(4, Math.round(c.h * scale));
          if (x + c.pw + PAD > size) {
            x = PAD;
            y += shelf + PAD * 2;
            shelf = 0;
          }
          if (y + c.ph + PAD > size) {
            fits = false;
            break;
          }
          c.x = x;
          c.y = y;
          x += c.pw + PAD * 2;
          if (c.ph > shelf) shelf = c.ph;
        }
        if (fits) break;
        scale *= 0.9;
      }
      // Cells are painted one at a time on a scratch canvas just large enough for the biggest of
      // them (with its padding) and copied into the texture's pixel buffer: a canvas the size of
      // the atlas would be 16 MB that the browser allocates and clears in one uninterruptible step.
      let scratchW = 8;
      let scratchH = 8;
      for (const c of list) {
        if (c.pw + PAD * 2 > scratchW) scratchW = c.pw + PAD * 2;
        if (c.ph + PAD * 2 > scratchH) scratchH = c.ph + PAD * 2;
      }
      /** @type {any} */
      let g = null;
      /** @type {Uint8Array} */
      let data = /** @type {any} */ (null);
      const open = () => {
        const canvas = document.createElement('canvas');
        canvas.width = scratchW;
        canvas.height = scratchH;
        g = canvas.getContext('2d', { willReadFrequently: true });
        return !!g;
      };
      const finish = () => {
        const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.generateMipmaps = true;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.anisotropy = Math.max(1, opts.anisotropy || 1);
        texture.name = 'environment:decal-atlas';
        texture.needsUpdate = true;
        return texture;
      };
      if (!slicer) {
        if (!open()) return null;
        data = new Uint8Array(size * size * 4);
        for (const c of list) {
          paintCell(g, c, painterOf(c.desc));
          harvest(g, c, data, size);
        }
        return finish();
      }
      return (async () => {
        const stage = slicer.stage;
        // Off the main thread where the browser can (decalWorker.js: the same painting), while the
        // build yields here; anything else is painted below, a cell a slice.
        if (opts.worker !== false && canPaintOff()) {
          slicer.stage = `${stage}: worker`;
          slicer.suspend();
          const painted = await paintOff({ size, scratchW, scratchH, cells: list.map((c) => ({ key: c.key, desc: c.desc, x: c.x, y: c.y, w: c.w, h: c.h, pw: c.pw, ph: c.ph, seed: c.seed })) }, isCancelled, opts.workerStartMs);
          slicer.resume();
          if (painted === 'cancelled') return null;
          if (painted) {
            data = painted;
            slicer.stage = `${stage}: texture`;
            const texture = finish();
            slicer.stage = stage;
            return texture;
          }
        }
        // Packing is one step, the scratch canvas with its first draw another, the texture's pixel
        // buffer a third; then two per cell.
        if (await slicer.pause()) return null;
        slicer.stage = `${stage}: atlas canvas`;
        if (!open()) return null;
        if (await slicer.pause()) return null;
        g.clearRect(0, 0, 4, 4);
        if (await slicer.pause()) return null;
        slicer.stage = `${stage}: atlas buffer`;
        data = new Uint8Array(size * size * 4);
        if (await slicer.pause()) return null;
        for (const c of list) {
          slicer.stage = `${stage}: paint ${c.key.split(':')[0]}`;
          paintCell(g, c, painterOf(c.desc));
          if (slicer.due() && (await slicer.pause())) return null;
          slicer.stage = `${stage}: read back`;
          harvest(g, c, data, size);
          if (slicer.due() && (await slicer.pause())) return null;
        }
        slicer.stage = `${stage}: texture`;
        const texture = finish();
        slicer.stage = stage;
        return texture;
      })();
    },
  };
}
