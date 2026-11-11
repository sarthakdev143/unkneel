// Canvas 2D bridge for the texture toolkit: vector shapes, text and stencils
// are easier to draw with a canvas than with field loops. A generator draws
// onto a canvas, then pulls the result into a field (or pushes a field out as
// ImageData). Canvas rows run top-down while fields have row 0 at the bottom
// (v = 0), so both directions flip vertically here and nowhere else.
//
// Only available where a 2D canvas exists (a browser); `canvasAvailable()`
// is false under Node, where generators must skip their canvas-drawn extras.

/** @returns {boolean} */
export function canvasAvailable() {
  return typeof OffscreenCanvas !== 'undefined' || (typeof document !== 'undefined' && !!document.createElement);
}

/**
 * @param {number} size side in pixels
 * @returns {{canvas: OffscreenCanvas | HTMLCanvasElement, ctx: CanvasRenderingContext2D}}
 */
export function createCanvas(size) {
  /** @type {any} */
  let canvas;
  if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(size, size);
  else if (typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
  } else throw new Error('texkit canvas helpers need a browser (check tk.canvas.available first)');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return { canvas, ctx };
}

/**
 * Run `draw(ctx)` nine times, shifted by one texture size in every direction,
 * so anything that crosses an edge reappears on the opposite side: canvas
 * drawing becomes tileable the same way field operators are.
 */
export function drawWrapped(ctx, size, draw) {
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      ctx.save();
      ctx.translate(ox * size, oy * size);
      draw(ctx);
      ctx.restore();
    }
  }
}

/**
 * Copy one channel of a canvas into a field as 0..1.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Float32Array} dst side must equal the canvas side
 * @param {0 | 1 | 2 | 3} [channel] 0 = red … 3 = alpha
 */
export function canvasToField(ctx, dst, channel = 0) {
  const size = ctx.canvas.width;
  const data = ctx.getImageData(0, 0, size, size).data;
  for (let y = 0; y < size; y++) {
    const src = (size - 1 - y) * size * 4 + channel;
    const row = y * size;
    for (let x = 0; x < size; x++) dst[row + x] = data[src + x * 4] / 255;
  }
  return dst;
}

/**
 * Field (0..1) to greyscale ImageData, flipped back to canvas row order.
 * @param {Float32Array} src
 * @param {number} size
 * @returns {ImageData}
 */
export function fieldToImageData(src, size) {
  const image = new ImageData(size, size);
  const data = image.data;
  for (let y = 0; y < size; y++) {
    const row = (size - 1 - y) * size;
    for (let x = 0, o = y * size * 4; x < size; x++, o += 4) {
      const v = src[row + x] * 255;
      data[o] = v;
      data[o + 1] = v;
      data[o + 2] = v;
      data[o + 3] = 255;
    }
  }
  return image;
}
