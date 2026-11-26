// fx's two procedural sheets painted off the main thread (load-2, CONTRACT 9.10): the sprite atlas and
// the bullet-hole sheet are per-pixel work with no three.js and no DOM, about a second of the boot's
// main thread on an Intel HD 4000 laptop. fx/index.js asks for them once ({size}) and gets the pixels
// back without a copy; it paints them itself (in slices) where there is no worker.

import { createSpriteAtlas } from './atlas.js';
import { createDecalAtlas } from './decalAtlas.js';

/**
 * Both sheets at `size` px, as the main thread would paint them, and the buffers to transfer.
 * @param {number} size 512 or 1024
 */
export function paintSheets(size) {
  const atlas = createSpriteAtlas(size);
  const decal = createDecalAtlas(size);
  return {
    message: { atlas: { data: atlas.data, size: atlas.size, cells: atlas.cells }, decal: { data: decal.data, size: decal.size } },
    transfer: [atlas.data.buffer, atlas.cells.buffer, decal.data.buffer],
  };
}

// In a dedicated worker only (a test imports paintSheets in Node, where `self` is not a worker scope).
if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = (e) => {
    // Running: the page waits for a slow machine's sheets rather than painting them a second time.
    self.postMessage({ started: true });
    const { message, transfer } = paintSheets(e.data && e.data.size === 1024 ? 1024 : 512);
    self.postMessage(message, transfer);
  };
}
