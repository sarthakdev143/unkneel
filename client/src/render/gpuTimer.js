// GPU time per pass (dev and benchmark only: `engine.gpu on`, tools/bench-gpu.mjs).
//
// EXT_disjoint_timer_query_webgl2 times one span at a time, so a frame is cut into
// consecutive spans: mark('shadow') ... mark('world') ... mark('post') ... endFrame().
// The queries of a frame live in a ring of RING frames and are read back only once the
// driver says they are available, several frames later: nothing here ever waits on the
// GPU. While every slot of the ring is still in flight a frame is simply not timed
// (`skipped`), and a disjoint event (the GPU clock was reset or throttled) throws away
// every frame in flight. Off by default: a frame that is not timed issues no query.
//
// What it measures is the GPU work WebGL submits. The browser's compositor (drawing the
// canvas and the DOM layers to the screen) is not in it: compare its total with the
// frame interval to see that share.

/** The spans a frame is cut into, in drawing order (engine.render). */
export const GPU_PASSES = Object.freeze(['shadow', 'world', 'view', 'lens', 'post', 'other']);

const DEFAULT_RING = 32;
const KEEP = 4096;
/** Weight of each new frame in `recent` (about the last second at 60 fps). */
const RECENT_WEIGHT = 0.05;

function summary(values) {
  const n = values.length;
  if (n === 0) return { mean: 0, median: 0, p90: 0, p99: 0 };
  const sorted = Float64Array.from(values).sort();
  const at = (q) => sorted[Math.min(n - 1, Math.floor(q * n))];
  let sum = 0;
  for (let i = 0; i < n; i++) sum += sorted[i];
  const round = (v) => Math.round(v * 1000) / 1000;
  return { mean: round(sum / n), median: round(at(0.5)), p90: round(at(0.9)), p99: round(at(0.99)) };
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {{ring?: number}} [opts]
 */
export function createGpuTimer(gl, opts = {}) {
  const ext = gl && typeof gl.createQuery === 'function' ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
  const supported = !!ext;
  const ringSize = Math.max(2, opts.ring | 0 || DEFAULT_RING);
  /** @type {Array<{pool: any[], used: number, names: string[], pending: boolean}>} */
  const ring = [];
  for (let i = 0; i < ringSize; i++) ring.push({ pool: [], used: 0, names: [], pending: false });
  /** Per-pass ms of each resolved frame (a frame without a pass reads 0 there). */
  const samples = Object.fromEntries(GPU_PASSES.map((name) => [name, []]));
  const totals = [];
  let enabled = false;
  let head = 0;
  /** The slot of the frame being timed, or null when this frame is not timed. */
  let slot = null;
  let open = false;
  let frames = 0;
  let skipped = 0;
  let disjoint = 0;
  let recent = 0;
  const sums = Object.fromEntries(GPU_PASSES.map((name) => [name, 0]));

  function closeOpen() {
    if (!open) return;
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    open = false;
  }

  function keep(list, value) {
    list.push(value);
    if (list.length > KEEP) list.splice(0, list.length - KEEP);
  }

  /** Read back every finished frame, oldest first; stop at the first one still in flight. */
  function poll() {
    // ring[head] is the next slot to write, so the oldest frame in flight.
    for (let k = 0; k < ringSize; k++) {
      const s = ring[(head + k) % ringSize];
      if (!s.pending) continue;
      const last = s.pool[s.used - 1];
      if (!gl.getQueryParameter(last, gl.QUERY_RESULT_AVAILABLE)) return;
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        // Every frame in flight is suspect: drop them all.
        disjoint += 1;
        for (const r of ring) r.pending = false;
        return;
      }
      for (const name of GPU_PASSES) sums[name] = 0;
      let total = 0;
      for (let i = 0; i < s.used; i++) {
        const ms = gl.getQueryParameter(s.pool[i], gl.QUERY_RESULT) / 1e6;
        const name = s.names[i];
        sums[name] = (sums[name] ?? 0) + ms;
        total += ms;
      }
      for (const name of GPU_PASSES) keep(samples[name], sums[name]);
      keep(totals, total);
      recent = recent > 0 ? recent + (total - recent) * RECENT_WEIGHT : total;
      frames += 1;
      s.pending = false;
    }
  }

  return {
    supported,
    /** Smoothed GPU ms per frame over the last second or so of timed frames (0 until one resolves). */
    get recent() {
      return recent;
    },
    get enabled() {
      return enabled;
    },
    /** @param {boolean} on */
    enable(on) {
      const next = !!on && supported;
      if (!next) {
        closeOpen();
        slot = null;
      }
      enabled = next;
    },
    /** Start a frame: read back what has finished, and time this one if a ring slot is free. */
    beginFrame() {
      slot = null;
      if (!enabled) return;
      poll();
      const s = ring[head];
      if (s.pending) {
        skipped += 1;
        return;
      }
      s.used = 0;
      slot = s;
    },
    /** Close the running span (if any) and open one charged to `name` (one of GPU_PASSES). */
    mark(name) {
      if (!slot) return;
      closeOpen();
      if (slot.used === slot.pool.length) slot.pool.push(gl.createQuery());
      const q = slot.pool[slot.used];
      slot.names[slot.used] = GPU_PASSES.includes(name) ? name : 'other';
      slot.used += 1;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      open = true;
    },
    endFrame() {
      if (!slot) return;
      closeOpen();
      if (slot.used > 0) {
        slot.pending = true;
        head = (head + 1) % ringSize;
      }
      slot = null;
    },
    /** Summary in ms per frame over the kept window (the last 4096 timed frames). */
    read(opts = {}) {
      const passes = {};
      for (const name of GPU_PASSES) passes[name] = summary(samples[name]);
      const out = { frames, skipped, disjoint, passes, total: summary(totals) };
      // The per-frame totals (ms, oldest first), on request: hitch analysis.
      if (opts.trace) out.trace = totals.map((v) => Math.round(v * 100) / 100);
      return out;
    },
    reset() {
      for (const name of GPU_PASSES) samples[name].length = 0;
      totals.length = 0;
      frames = skipped = disjoint = 0;
      recent = 0;
    },
    dispose() {
      this.enable(false);
      for (const s of ring) {
        for (const q of s.pool) gl.deleteQuery(q);
        s.pool.length = 0;
        s.pending = false;
      }
    },
  };
}
