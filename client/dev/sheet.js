// Contact sheets for the asset viewer (CONTRACT 11.3): a preview asks for a
// tile with `shoot(i)` while it poses frame i, and the viewer copies the GL
// canvas into that tile right after `stage.render()` of the same frame, so a
// tile always holds the pose it is labelled with. Only viewer.js imports this
// file; previews reach it as `stage.sheet(times, label, stats)`.

/**
 * @param {HTMLCanvasElement} gl the canvas the stage renders into
 * @param {HTMLElement} overlay where the finished sheet is shown, over the stage
 * @param {number[]} times seconds of each tile, for its label
 * @param {string} label prefix of every tile's label
 * @param {() => {calls: number}} stats draw calls of the frame just rendered
 */
export function createSheet(gl, overlay, times, label, stats) {
  const canvas = document.createElement('canvas');
  canvas.width = gl.width;
  canvas.height = gl.height;
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;z-index:50;display:none';
  overlay.append(canvas);
  const g = canvas.getContext('2d');
  const cols = Math.max(1, Math.ceil(Math.sqrt(times.length)));
  const tw = canvas.width / cols;
  const th = canvas.height / cols;
  g.fillStyle = '#101214';
  g.fillRect(0, 0, canvas.width, canvas.height);
  const taken = new Uint8Array(times.length);
  const pending = [];
  let filled = 0;

  function copy(i) {
    const x = (i % cols) * tw;
    const y = Math.floor(i / cols) * th;
    g.drawImage(gl, 0, 0, gl.width, gl.height, x, y, tw, th);
    g.font = `${Math.round(th * 0.06)}px ui-monospace, monospace`;
    g.fillStyle = 'rgba(0,0,0,0.6)';
    const text = `${label} ${times[i].toFixed(2)}s  ${stats().calls} calls`;
    g.fillRect(x, y, g.measureText(text).width + 12, th * 0.085);
    g.fillStyle = '#ffd24a';
    g.fillText(text, x + 6, y + th * 0.062);
    if (!taken[i]) {
      taken[i] = 1;
      filled++;
    }
    if (filled === times.length) {
      canvas.style.display = 'block';
      // Kept for older commands that wait on it; __viewer.ready now waits for the sheet too.
      window.__vmSheet = true;
    }
  }

  return {
    /** Every tile is in. */
    get complete() {
      return filled === times.length;
    },
    /** The viewer: the frame is drawn, copy the tiles asked for while it was posed. */
    flush() {
      while (pending.length) copy(pending.shift());
    },
    /** What a preview holds. */
    api: {
      /** Tile i is the frame being drawn now. */
      shoot(i) {
        if (i >= 0 && i < times.length) pending.push(i);
      },
      dispose: () => canvas.remove(),
    },
  };
}
