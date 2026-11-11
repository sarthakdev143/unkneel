// Dead tree (the lower trunk, 0.5 x 3.0 x 0.5 m, is the only solid part; the
// bare crown reaches to about 5 m). Grey, cracked bark: a trunk on a
// flare of root buttresses with the swell of old knots and the stump of a
// lost bough, forking into three leaders that fork again into crooked
// branches and twigs; one leader snapped off short and splintered. The crown
// is in a wind-swayed slot and gives a little at the twigs; the trunk stands
// still. Two shapes.

import { looseTimberSlot, ramp, rawMesh, taperTube } from './lib/townMesh.js';

export const meta = { shapes: 2, shading: { ao: 0.45, radius: 0.25, ground: 0.3, groundHeight: 0.4, mottle: 0.1, bleach: 0 } };

/** Weathered wood from the shaded underside to the sun-bleached top of a limb. */
const WOOD = [0x4a453d, 0x655f54, 0x7c7567, 0x8d8676];

export function build(kit) {
  const rng = kit.rng;
  // The packed-earth surface (rough, pitted, cracked into plates) is the nearest thing to dry bark.
  const solid = kit.surface('dirt');
  const crown = looseTimberSlot(kit, 'dirt');
  const tile = solid.tile;
  const forkY = kit.shape === 0 ? 2.4 : 2.15;
  const lean = [rng.range(-0.06, 0.06), rng.range(-0.06, 0.06)];
  const axis = (y) => [lean[0] * Math.sin((y / forkY) * 2.6) + 0.02 * Math.sin(y * 4.1), y, lean[1] * Math.sin((y / forkY) * 2.1 + 1) + 0.02 * Math.cos(y * 3.3)];
  const tint = (p, i, n) => ramp(WOOD, 0.45 + 0.5 * n[1] + 0.14 * Math.sin(p[1] * 5 + p[0] * 9) + 0.08 * Math.sin(p[2] * 13));
  /** Texture options of a limb of radius r: half its girth of bark, wrapped out and back so it closes without a seam. */
  const wrap = (r) => {
    const v0 = rng.range(0, 1);
    return { tile, mirrorV: [v0, v0 + (Math.PI * r) / tile], uShift: rng.range(0, 2) };
  };

  // ---- trunk: buttressed foot, knots, up to the fork ----------------------------------------
  const ys = [0, 0.1, 0.28, 0.6, 0.95, 1.3, 1.75, forkY - 0.18, forkY + 0.1];
  const flare = rng.range(0, 6);
  const knot = rng.range(0, 1);
  const trunk = rawMesh();
  taperTube(trunk, ys.map(axis), ys.map((y) => 0.118 + 0.062 * Math.pow(Math.max(0, 1 - y / forkY), 1.4) + (y < 0.3 ? 0.03 * (1 - y / 0.3) : 0)), {
    segs: 9,
    ...wrap(0.18),
    squash(i, a) {
      // Five root buttresses dying out up the trunk; two knots swelling on different sides; a wide fork.
      if (i < 3) return 1 + [0.14, 0.12, 0.05][i] * Math.cos(a * Math.PI * 2 * 5 + flare);
      if (i === 4) return 1 + 0.16 * Math.max(0, Math.cos((a - knot) * Math.PI * 2)) ** 6;
      if (i === 6) return 1 + 0.14 * Math.max(0, Math.cos((a - knot - 0.4) * Math.PI * 2)) ** 6;
      return i >= 7 ? 1.08 : 1;
    },
  });
  // The stump of a bough lost long ago, low on the trunk.
  const ba = (knot + 0.55) * Math.PI * 2;
  const bp = axis(1.5);
  taperTube(trunk, [0, 0.08, 0.14].map((t) => [bp[0] + Math.cos(ba) * (0.09 + t), 1.5 + t * 0.7, bp[2] + Math.sin(ba) * (0.09 + t)]), [0.05, 0.04, 0.03], { segs: 5, capEnd: true, ...wrap(0.05) });
  trunk.emit(kit, solid, { tint });

  // ---- crown ---------------------------------------------------------------------------------
  const limbs = rawMesh();
  const norm = (v) => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  /**
   * Grow a limb from `from` along `dir` and let it fork: every level is shorter,
   * thinner and more crooked than the one it springs from.
   */
  const grow = (from, dir, length, r0, level) => {
    const steps = [5, 3, 2][level];
    const path = [from];
    const radii = [r0];
    let d = dir;
    let p = from;
    const r1 = r0 * [0.3, 0.28, 0.3][level];
    for (let s = 1; s <= steps; s++) {
      // Each stretch kinks away from the last and reaches for the light.
      const kink = 0.32 + level * 0.14;
      d = norm([d[0] + rng.range(-kink, kink), d[1] + rng.range(-0.1, 0.34), d[2] + rng.range(-kink, kink)]);
      const len = (length / steps) * rng.range(0.8, 1.2);
      p = [p[0] + d[0] * len, Math.min(4.98, p[1] + d[1] * len), p[2] + d[2] * len];
      path.push(p);
      radii.push(r0 + (r1 - r0) * Math.pow(s / steps, 0.8));
    }
    taperTube(limbs, path, radii, { segs: [6, 4, 3][level], capEnd: level < 2, ...wrap(r0) });
    if (level === 2) return;
    // Side branches spring from every joint after the first, round and round the limb.
    let az = rng.range(0, 6);
    for (let at = level === 0 ? 2 : 1; at < path.length; at++) {
      const a = path[at - 1];
      const b = path[at];
      const along = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      az += 2.2 + rng.range(-0.5, 0.5);
      const out = [Math.cos(az), rng.range(0.05, 0.45), Math.sin(az)];
      const nd = norm([along[0] * 0.4 + out[0] * 0.6, along[1] * 0.4 + out[1] * 0.6 + 0.1, along[2] * 0.4 + out[2] * 0.6]);
      grow(b, nd, length * (level === 0 ? rng.range(0.34, 0.52) : rng.range(0.4, 0.6)), radii[at] * 0.7, level + 1);
    }
  };
  const fork = axis(forkY);
  const spin = rng.range(0, 6);
  for (let k = 0; k < 3; k++) {
    const az = spin + (k / 3) * Math.PI * 2 + rng.range(-0.35, 0.35);
    const up = k === 0 ? rng.range(1.15, 1.35) : rng.range(0.75, 1.05);
    grow([fork[0], forkY - 0.05, fork[2]], [Math.cos(az) * Math.cos(up), Math.sin(up), Math.sin(az) * Math.cos(up)], k === 0 ? rng.range(2.3, 2.6) : rng.range(1.8, 2.3), 0.095 - k * 0.012, 0);
  }
  // The leader that broke: a short stub with a splintered end.
  const sa = spin + Math.PI / 3 + rng.range(-0.3, 0.3);
  const stub = [0, 0.3, 0.55, 0.7].map((t) => [fork[0] + Math.cos(sa) * t * 0.55, forkY - 0.05 + t * 0.8, fork[2] + Math.sin(sa) * t * 0.55]);
  taperTube(limbs, stub, [0.08, 0.066, 0.056, 0.01], { segs: 6, ...wrap(0.08), squash: (i, a) => (i === 3 ? 1 + 3 * Math.max(0, Math.cos(a * Math.PI * 2 * 2)) : 1) });
  limbs.emit(kit, crown, {
    tint,
    // Stiff: nothing at the fork, a few centimetres at the twigs.
    sway: (x, y, z) => Math.min(0.3, 0.02 + 0.06 * Math.max(0, y - forkY) + 0.08 * Math.hypot(x - fork[0], z - fork[2])),
  });
}
