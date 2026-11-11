// Parts library: the moving steel — bolt carriers, charging handles, manual
// bolt handles. Draw these through the `bolt` part handle so they travel
// with it.

/** Outline of a ball of radius `r` centred `c` along the lathe axis (for knobs). */
export function ballPts(c, r, n = 6) {
  const out = [];
  for (let k = 0; k <= n; k++) {
    const a = (k / n) * Math.PI;
    out.push([c - Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}

/**
 * Bolt carrier: the steel body seen through an ejection port. Runs along the
 * bore axis from `z0` (front) to `z1` (rear).
 * @param {object} t the `bolt` part handle
 * @param {{y: number, z0: number, z1: number, r?: number, x?: number, finish?: string, flat?: boolean}} o `flat` = a square-section carrier instead of a round one
 */
export function boltCarrier(t, o) {
  const pen = t.pen(o.finish || 'steel_worn');
  const r = o.r ?? 0.0085;
  const zf = Math.min(o.z0, o.z1);
  const zr = Math.max(o.z0, o.z1);
  const x = o.x || 0;
  if (o.flat) {
    pen.block(x - r, o.y - r, zf, x + r, o.y + r, zr, { bevel: 0.0012 });
  } else {
    const len = zr - zf;
    pen.lathe([[zf, r * 0.62], [zf + 0.004, r * 0.62], [zf + 0.005, r], [zf + len * 0.42, r], [zf + len * 0.44, r * 0.9], [zf + len * 0.5, r * 0.9], [zf + len * 0.52, r], [zr, r]], { at: [x, o.y, 0], seg: 12 });
  }
  // Extractor claw and its pin on the ejection side.
  if (t.detail) pen.box(0.0024, 0.0046, 0.014, { at: [x + r * 0.96, o.y + r * 0.2, zf + 0.012], bevel: 0.0006, fine: true });
}

/**
 * Charging handle fixed to the bolt carrier and reaching out through the
 * receiver wall. `at` is where the stem meets the carrier (on the bore
 * axis); `reach` is how far the grip surface ends from the centre plane.
 * @param {object} t the `bolt` part handle
 * @param {{at: number[], side?: number, reach: number, style?: 'knob'|'hook'|'paddle', finish?: string, size?: number}} o `side` -1 = left
 * @returns {number[]} the grab point `[x, y, z]` in weapon space
 */
export function chargingHandle(t, o) {
  const pen = t.pen(o.finish || 'steel_worn');
  const side = o.side ?? -1;
  const [x, y, z] = o.at;
  const reach = o.reach;
  const size = o.size ?? 0.0062;
  const tip = x + side * reach;
  pen.block(Math.min(x, tip - side * 0.004), y - 0.0028, z - 0.004, Math.max(x, tip - side * 0.004), y + 0.0028, z + 0.004, { bevel: 0.0008 });
  const style = o.style || 'knob';
  if (style === 'knob') {
    const len = 0.016;
    const c = tip - side * len * 0.5;
    pen.lathe([[-len / 2, size * 0.7], [-len / 2 + 0.002, size], [len / 2 - 0.002, size], [len / 2, size * 0.75]], { axis: 'x', at: [c, y, z], seg: 10, flat: true });
    return [c, y, z];
  }
  if (style === 'hook') {
    // A plate swept forward so the support hand can rake it back.
    pen.extrudeY([[tip - side * 0.0035, z + 0.005], [tip - side * 0.0035, z - 0.004], [tip + side * 0.006, z - 0.016], [tip + side * 0.01, z - 0.014], [tip + side * 0.003, z + 0.005]], y - size, y + size, { bevel: 0.001 });
    return [tip + side * 0.004, y, z - 0.008];
  }
  pen.box(0.004, size * 2.4, 0.018, { at: [tip - side * 0.002, y, z - 0.003], bevel: 0.0012 });
  return [tip, y, z - 0.003];
}

/**
 * Handle of a manually operated bolt: a root, an arm sweeping out and down
 * on the right, and a ball knob. `at` is the root on the bolt body.
 * @param {object} t the `bolt` part handle
 * @param {{at: number[], len?: number, droop?: number, sweep?: number, knob?: number, finish?: string}} o `droop` = radians below horizontal, `sweep` = radians raked back
 * @returns {number[]} the centre of the knob `[x, y, z]` (the grab point)
 */
export function boltHandle(t, o) {
  const pen = t.pen(o.finish || 'steel_worn');
  const [x, y, z] = o.at;
  const len = o.len ?? 0.055;
  const droop = o.droop ?? 0.55;
  const sweep = o.sweep ?? 0.2;
  const knobR = o.knob ?? 0.0105;
  pen.cyl(0.0062, 0.012, { axis: 'x', at: [x + 0.004, y, z], seg: 10 });
  // The arm is a tapered rod along +X, then tilted down and raked back.
  const rot = [0, -sweep, -droop];
  pen.lathe([[0.004, 0.0048], [len - knobR * 0.6, 0.0036]], { axis: 'x', at: [x, y, z], rot, seg: 8, cap0: false, cap1: false });
  pen.lathe(ballPts(len, knobR, 6), { axis: 'x', at: [x, y, z], rot, seg: 12, smooth: 1.2 });
  const cx = Math.cos(droop) * Math.cos(sweep) * len;
  const cy = -Math.sin(droop) * Math.cos(sweep) * len;
  const cz = Math.sin(sweep) * len;
  return [x + cx, y + cy, z + cz];
}
