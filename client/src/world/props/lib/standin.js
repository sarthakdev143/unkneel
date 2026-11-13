// The builder used for a prop id that has no file of its own (or whose file
// failed to load or threw): a shaped, textured stand-in that matches the
// collision boxes exactly, so the map stays honest to play on. It reads as a
// crated or wrapped load rather than as a bare box: bevelled body, corner
// posts, a skid and a rim, in the prop's own surface.

import { resolveTint } from '../../../../../shared/materials.js';
import { paintOf } from './palette.js';

const NATURE_GREENS = [0x5f7040, 0x6b7a48, 0x4f6238];

/**
 * @param {ReturnType<import('../toolkit.js').createPropKit>} kit
 * @param {{def: import('../../../../../shared/types.js').PropDef, variant: string}} opts
 */
export function buildStandin(kit, opts) {
  const { def } = opts;
  const paint = paintOf(opts.variant, 0);
  if (def.boxes.length === 0) {
    decorative(kit, def, paint);
    return;
  }
  for (const b of def.boxes) {
    if (b.clip) continue; // a player clip is never drawn
    const surface = kit.surface(b.surface);
    const base = paint || resolveTint(b.surface);
    const sx = b.max[0] - b.min[0];
    const sy = b.max[1] - b.min[1];
    const sz = b.max[2] - b.min[2];
    const cx = (b.min[0] + b.max[0]) / 2;
    const cz = (b.min[2] + b.max[2]) / 2;
    const thin = Math.min(sx, sy, sz);
    if (thin < 0.14) {
      // Panels and posts: one bevelled slab.
      kit.span(surface, b.min, b.max, { bevel: Math.min(0.012, thin * 0.2), color: base });
      continue;
    }
    const inset = Math.min(0.03, thin * 0.12);
    const post = Math.max(0.04, Math.min(0.09, thin * 0.16));
    const bevel = Math.min(0.02, thin * 0.08);
    // Body, set back so the posts and bands stand proud of it.
    kit.box(surface, [cx, b.min[1] + sy / 2, cz], [sx - inset * 2, sy - inset, sz - inset * 2], { bevel, color: base });
    const dark = kit.scale(base, 0.8);
    for (const ex of [-1, 1]) {
      for (const ez of [-1, 1]) {
        kit.box(surface, [cx + ex * (sx / 2 - post / 2), b.min[1] + sy / 2, cz + ez * (sz / 2 - post / 2)], [post, sy, post], { bevel: bevel * 0.6, color: dark, grain: 'y' });
      }
    }
    // Top rim and bottom skid.
    for (const [y, h] of [[b.max[1] - post / 2, post], [b.min[1] + post * 0.4, post * 0.8]]) {
      kit.box(surface, [cx, y, cz + sz / 2 - post / 4], [sx - post * 2, h, post / 2], { color: dark });
      kit.box(surface, [cx, y, cz - sz / 2 + post / 4], [sx - post * 2, h, post / 2], { color: dark });
      kit.box(surface, [cx + sx / 2 - post / 4, y, cz], [post / 2, h, sz - post * 2], { color: dark });
      kit.box(surface, [cx - sx / 2 + post / 4, y, cz], [post / 2, h, sz - post * 2], { color: dark });
    }
  }
}

function decorative(kit, def, paint) {
  const [sx, sy, sz] = def.size;
  if (def.category === 'nature') {
    const leaf = kit.finish('fabric', { shadow: false });
    const rng = kit.rng;
    const n = 5;
    for (let i = 0; i < n; i++) {
      const r = 0.28 + rng() * 0.2;
      kit.pillow(leaf, [(rng() - 0.5) * sx * 0.5, sy * (0.3 + rng() * 0.4), (rng() - 0.5) * sz * 0.5], [sx * r * 2, sy * (0.5 + rng() * 0.3), sz * r * 2], {
        segs: 7,
        rings: 4,
        color: rng.pick(NATURE_GREENS),
      });
    }
    return;
  }
  const surface = kit.surface(def.surface);
  const base = paint || resolveTint(def.surface);
  const slim = Math.min(sx, sz);
  if (sy > slim * 3) {
    // Tall and slim: a post with a head.
    const r = Math.max(0.03, slim * 0.22);
    kit.cylinder(surface, [0, 0, 0], r * 1.6, sy * 0.04, { segs: 10, color: kit.scale(base, 0.8) });
    kit.cylinder(surface, [0, 0, 0], r, sy * 0.92, { segs: 8, color: base });
    kit.box(surface, [0, sy * 0.95, 0], [Math.min(sx, 0.4), sy * 0.1, Math.min(sz, 0.4)], { bevel: 0.01, color: base });
    return;
  }
  kit.box(surface, [0, sy / 2, 0], [sx * 0.94, sy, sz * 0.94], { bevel: Math.min(0.02, slim * 0.1), color: base });
}
