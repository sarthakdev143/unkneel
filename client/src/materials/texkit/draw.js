// Sparse, wrap-aware drawing into fields: pores, knots, nail heads, scratches,
// cracks. Cost is proportional to the texels touched, so thousands of small
// marks are cheap. Coordinates are in texels and may lie outside 0..S (they wrap).

/** How a mark combines with what is already in the field. */
export const BLEND = Object.freeze({ ADD: 0, MAX: 1, MIN: 2, MIX: 3 });

function put(f, p, value, cover, mode) {
  if (mode === 0) f[p] += value * cover;
  else if (mode === 1) {
    const v = value * cover;
    if (v > f[p]) f[p] = v;
  } else if (mode === 2) {
    const v = 1 - (1 - value) * cover;
    if (v < f[p]) f[p] = v;
  } else f[p] += (value - f[p]) * cover;
}

/**
 * Soft disc. `soft` is the width of the falloff in texels inside the radius
 * (0 = hard edge with one texel of anti-aliasing, r = a round bump).
 */
export function disc(f, S, cx, cy, r, value, mode = BLEND.ADD, soft = 1) {
  const mask = S - 1;
  const fall = Math.max(soft, 1);
  const x0 = Math.floor(cx - r - 1);
  const x1 = Math.ceil(cx + r + 1);
  const y0 = Math.floor(cy - r - 1);
  const y1 = Math.ceil(cy + r + 1);
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const row = (y & mask) * S;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const d = Math.sqrt(dx * dx + dy * dy);
      let c = (r - d) / fall + 0.5;
      if (c <= 0) continue;
      if (c > 1) c = 1;
      put(f, row + (x & mask), value, c * c * (3 - 2 * c), mode);
    }
  }
}

/** Soft ellipse with radii rx, ry rotated by `angle` radians. */
export function ellipse(f, S, cx, cy, rx, ry, angle, value, mode = BLEND.ADD, soft = 0.3) {
  const mask = S - 1;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const reach = Math.max(rx, ry) + 1;
  const x0 = Math.floor(cx - reach);
  const x1 = Math.ceil(cx + reach);
  const y0 = Math.floor(cy - reach);
  const y1 = Math.ceil(cy + reach);
  const fall = Math.max(soft, 1 / Math.max(1, Math.min(rx, ry)));
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const row = (y & mask) * S;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const ex = (dx * ca + dy * sa) / rx;
      const ey = (dy * ca - dx * sa) / ry;
      let c = (1 - Math.sqrt(ex * ex + ey * ey)) / fall;
      if (c <= 0) continue;
      if (c > 1) c = 1;
      put(f, row + (x & mask), value, c * c * (3 - 2 * c), mode);
    }
  }
}

/** Anti-aliased segment of the given width in texels. */
export function line(f, S, ax, ay, bx, by, width, value, mode = BLEND.MAX) {
  const mask = S - 1;
  const half = width * 0.5;
  const reach = half + 1;
  const x0 = Math.floor(Math.min(ax, bx) - reach);
  const x1 = Math.ceil(Math.max(ax, bx) + reach);
  const y0 = Math.floor(Math.min(ay, by) - reach);
  const y1 = Math.ceil(Math.max(ay, by) + reach);
  const ex = bx - ax;
  const ey = by - ay;
  const len2 = ex * ex + ey * ey || 1e-9;
  for (let y = y0; y <= y1; y++) {
    const row = (y & mask) * S;
    for (let x = x0; x <= x1; x++) {
      let t = ((x - ax) * ex + (y - ay) * ey) / len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dx = x - ax - ex * t;
      const dy = y - ay - ey * t;
      let c = half + 0.5 - Math.sqrt(dx * dx + dy * dy);
      if (c <= 0) continue;
      if (c > 1) c = 1;
      put(f, row + (x & mask), value, c, mode);
    }
  }
}

/**
 * A crack: a jagged path that keeps a general heading, kinks now and then and
 * may fork. Real cracks are angular, not curly: the path jitters around its
 * heading instead of random-walking its direction.
 * @param {Float32Array} f mask field (drawn with MAX, so cracks may cross)
 * @param {() => number} rng
 * @param {{x: number, y: number, angle: number, length: number, width?: number, step?: number, wander?: number, kink?: number, fork?: number, value?: number, taper?: boolean}} o
 *   lengths in texels; `wander` = radians of jitter around the heading; `kink` =
 *   chance per step that the heading itself turns; `fork` = chance per step of a side branch
 */
export function crack(f, S, rng, o) {
  const step = o.step ?? 6;
  const wander = o.wander ?? 0.35;
  const kink = o.kink ?? 0.08;
  const width = o.width ?? 1.2;
  const value = o.value ?? 1;
  let { x, y } = o;
  let heading = o.angle;
  let jitter = 0;
  const steps = Math.max(1, Math.round(o.length / step));
  for (let i = 0; i < steps; i++) {
    if (rng() < kink) heading += (rng() < 0.5 ? -1 : 1) * (0.35 + rng() * 0.7);
    jitter = jitter * 0.5 + (rng() - 0.5) * 2 * wander;
    const angle = heading + jitter;
    const len = step * (0.5 + rng());
    const nx = x + Math.cos(angle) * len;
    const ny = y + Math.sin(angle) * len;
    const k = o.taper === false ? 1 : 1 - (i / steps) * 0.65;
    line(f, S, x, y, nx, ny, Math.max(0.7, width * k), value * (0.75 + 0.25 * k), BLEND.MAX);
    if (o.fork && rng() < o.fork && steps - i > 3) {
      crack(f, S, rng, {
        ...o,
        x: nx,
        y: ny,
        angle: heading + (rng() < 0.5 ? -1 : 1) * (0.45 + rng() * 0.6),
        length: (steps - i) * step * (0.25 + rng() * 0.45),
        width: width * k * 0.8,
        fork: o.fork * 0.5,
      });
    }
    x = nx;
    y = ny;
  }
}
