// Date palm (trunk 0.44 x 6.0 x 0.44 m, crown about 2.5 m in radius). The
// trunk is the only solid part: a column of old leaf bases, each ring a cup
// wider at its top than the one above it sits in, twisted half a step from
// ring to ring, flared at the root and very slightly bowed. On top a swelling
// of cut leaf stalks carries the crown: young fronds standing up in the
// middle, the full-grown ones arching out and over, last year's hanging dry
// and brown against the trunk, two bunches of dates among them. Fronds are
// alpha cards of a procedural leaflet texture and sway (CONTRACT 9.4: no
// shadow); the trunk does not move.

import { ramp, rawMesh, ringSurface, taperTube } from './lib/townMesh.js';
import { frond, frondMaterial, prepareFrond } from './lib/townPlants.js';

/** The frond texture is painted in steps before build() (toolkit.js, `prepare`). */
export const prepare = prepareFrond;

export const meta = { shapes: 2, shading: { ao: 0.5, radius: 0.2, ground: 0.3, groundHeight: 0.35, mottle: 0.08, bleach: 0 } };

const HEIGHT = 5.86;
const SEGS = 8;
const CUP = 0.39;
/** Bark from the dusty foot to the fresher wood under the crown. */
const BARK = [0x65584a, 0x72624e, 0x7e6c52, 0x8a7654];
const GREEN = [0x55703a, 0x607a3e, 0x6c8344, 0x7b8a48];
const DRY = [0x8a7146, 0x94794c, 0x7c6740];
/** The always-opaque midrib column of the frond card, for solid parts in the frond slot. */
const RIB_UV = [0.5, 0.5];
const GOLDEN = 2.39996;

export function build(kit) {
  const rng = kit.rng;
  const bark = kit.surface('dirt');
  const leaves = kit.custom(frondMaterial(kit.uniforms), 'town-palm-frond', { sway: true, shadow: false });
  const b1 = rng.range(0, 6);
  const b2 = rng.range(0, 6);
  /** Centre line of the trunk: a slight double bow that stays inside the collision column. */
  const axis = (y) => {
    const k = Math.min(1, y / 1.2);
    return [0.055 * Math.sin(y * 0.62 + b1) * k, 0.04 * Math.sin(y * 0.8 + b2) * k];
  };
  const girth = (y) => (y < 0.5 ? 0.165 + 0.045 * (1 - y / 0.5) ** 2 : 0.165 - 0.028 * ((y - 0.5) / (HEIGHT - 0.5)));

  // ---- trunk ---------------------------------------------------------------------------------
  const cups = Math.round(HEIGHT / CUP);
  const rows = cups * 2 + 1;
  /** No two rings alike: girth and tone of each cup. */
  const wobble = [];
  const shade = [];
  for (let k = 0; k <= cups; k++) {
    wobble.push(rng.range(0.96, 1.03));
    shade.push(rng.range(0.86, 1.08));
  }
  const trunk = rawMesh();
  ringSurface(trunk, rows, SEGS, (i, c) => {
    const cup = Math.floor(i / 2);
    const lip = i % 2 === 1;
    // Each cup: narrow where it sits in the one below, wide at its own lip just under the next.
    const y = Math.min(HEIGHT, (cup + (lip ? 0.86 : 0)) * (HEIGHT / cups));
    // The lip is a ring of stubs: every other point stands out, and the next cup's stand between them.
    const r = girth(y) * (lip ? 1.1 * (c % 2 ? 1.07 : 0.95) * wobble[cup] : 0.93);
    const a = ((c + (cup % 2) * 0.5) / SEGS) * Math.PI * 2;
    const [ox, oz] = axis(y);
    return [ox + Math.cos(a) * r, y, oz + Math.sin(a) * r];
  }, { tile: bark.tile, mirror: true, uShift: rng.range(0, 2), vShift: rng.range(0, 2) });
  trunk.emit(kit, bark, {
    tint(p, i) {
      const row = Math.floor(i / (SEGS + 1));
      // Dark in the joint under each lip, paler on the lip itself; greyer toward the foot.
      return kit.scale(ramp(BARK, p[1] / HEIGHT + 0.12 * Math.sin(p[1] * 3.1 + b1)), (row % 2 === 1 ? 1.08 : 0.7) * shade[Math.floor(row / 2)]);
    },
  });

  // ---- crown: everything from here on is in the frond slot and moves with the wind ------------
  const turn = rng.range(0, 6);
  const [tx, tz] = axis(HEIGHT);
  const top = [tx, HEIGHT, tz];
  const solid = rawMesh();
  /** Wind weight of the solid crown parts by height: the head of the palm nods a little. */
  const nod = 0.1;
  // The swelling of cut stalks under the fronds.
  const boot = [[0.15, -0.5], [0.2, -0.36], [0.235, -0.2], [0.24, -0.04], [0.2, 0.08], [0.1, 0.14]];
  ringSurface(solid, boot.length, 9, (i, c) => {
    const a = ((c + (i % 2) * 0.5) / 9) * Math.PI * 2;
    const r = boot[i][0] * (1 + 0.1 * Math.cos(a * 9 + i * 2.1));
    const [ox, oz] = axis(HEIGHT + boot[i][1]);
    return [ox + Math.cos(a) * r, HEIGHT + boot[i][1], oz + Math.sin(a) * r];
  });
  const bootCount = solid.count;
  // Date bunches: a bowed stalk and a hanging broom of fruit strands.
  const bunches = [];
  for (let k = 0; k < 2; k++) {
    // Between two of the dead fronds, so the fruit hangs clear of them.
    const az = turn + 2.2 + (k * 2 + 0.5) * GOLDEN * 0.9;
    const out = [Math.cos(az), Math.sin(az)];
    const reach = rng.range(0.5, 0.7);
    const path = [0, 0.33, 0.66, 1].map((t) => [top[0] + out[0] * (0.16 + reach * t), HEIGHT + 0.02 + 0.22 * Math.sin(Math.PI * t * 0.8) - 0.5 * t * t, top[2] + out[1] * (0.16 + reach * t)]);
    taperTube(solid, path, [0.024, 0.02, 0.016, 0.013], { segs: 4, fixedUv: RIB_UV });
    const end = path[3];
    bunches.push({ from: solid.count, end });
    ringSurface(solid, 4, 6, (i, c) => {
      const a = (c / 6) * Math.PI * 2;
      const r = [0.03, 0.12, 0.14, 0.05][i] * (1 + 0.2 * Math.cos(a * 3 + k));
      return [end[0] + Math.cos(a) * r, end[1] - [0, 0.14, 0.36, 0.56][i], end[2] + Math.sin(a) * r];
    }, { flip: true });
    bunches[k].to = solid.count;
  }
  // Solid parts read the always-opaque midrib of the card.
  solid.pinUv(RIB_UV[0], RIB_UV[1]);
  solid.emit(kit, leaves, {
    sway: (x, y) => nod + (y < HEIGHT - 0.1 ? 0.25 * Math.min(1, (HEIGHT - 0.1 - y) / 0.6) * (Math.hypot(x - top[0], 0) > 0.3 ? 1 : 0) : 0),
    tint(p, i) {
      if (i < bootCount) return ramp([0x6e5a40, 0x8a7046, 0x9a8450], (p[1] - HEIGHT + 0.5) / 0.6);
      for (const b of bunches) if (i >= b.from && i < b.to) return ramp([0x9a6a2c, 0x7a4a26, 0x5e3a22], (b.end[1] - p[1]) / 0.5);
      return 0xb08a3c;
    },
  });

  // ---- fronds -------------------------------------------------------------------------------
  const raw = rawMesh();
  /** @type {Array<{first: number, rows: number, tones: number[], base: number, free: number}>} */
  const list = [];
  const add = (o, tones, base, free) => {
    const f = frond(raw, { from: [top[0] + Math.cos(o.azimuth) * 0.1, HEIGHT + (o.lift ?? 0.06), top[2] + Math.sin(o.azimuth) * 0.1], segs: 5, ...o });
    list.push({ first: f.first, rows: f.rows, tones, base, free });
  };
  // Spear and young fronds: nearly upright, short, bright.
  for (let i = 0; i < 4; i++) add({ azimuth: turn + i * GOLDEN, rise: rng.range(1.0, 1.3), droop: rng.range(0.5, 0.9), length: rng.range(1.5, 2.0), width: 0.58, keel: 0.75, lift: 0.1 }, [GREEN[2], GREEN[3]], nod, 0.7);
  // The crown proper: arching out and over.
  const full = kit.shape === 0 ? 16 : 15;
  for (let i = 0; i < full; i++) {
    const rise = 0.95 - (i / full) * 0.95 + rng.range(-0.08, 0.08);
    add({ azimuth: turn + 1 + i * GOLDEN + rng.range(-0.15, 0.15), rise, droop: rng.range(0.95, 1.35), length: rng.range(2.6, 3.05), width: rng.range(0.74, 0.86), keel: 0.62, twist: rng.range(-0.25, 0.25) }, [GREEN[0], GREEN[1], GREEN[2]], nod, 1);
  }
  // Last year's: hanging, yellowing at the tips, then the dead ones against the trunk.
  for (let i = 0; i < 4; i++) add({ azimuth: turn + 0.4 + i * GOLDEN * 1.3, rise: rng.range(-0.35, -0.05), droop: rng.range(0.7, 1.0), length: rng.range(2.3, 2.7), width: 0.72, keel: 0.4, twist: rng.range(-0.4, 0.4), lift: -0.02 }, [GREEN[1], 0x8a8a48, DRY[1]], nod, 0.9);
  for (let i = 0; i < 4; i++) add({ azimuth: turn + 2.2 + i * GOLDEN * 0.9, rise: rng.range(-1.0, -0.7), droop: rng.range(0.35, 0.55), length: rng.range(1.7, 2.2), width: 0.6, keel: 0.3, twist: rng.range(-0.5, 0.5), lift: -0.12 }, [DRY[2], DRY[0], DRY[1]], nod, 0.55);
  /** Frond and row of a vertex. */
  const where = (i) => {
    for (const f of list) if (i >= f.first && i < f.first + f.rows * 4) return [f, Math.floor((i - f.first) / 4) / (f.rows - 1)];
    return [list[0], 0];
  };
  const weights = [];
  for (let i = 0; i < raw.count; i++) {
    const [f, t] = where(i);
    weights.push(f.base + (f.free - f.base) * Math.pow(t, 1.5));
  }
  let cursor = 0;
  raw.emit(kit, leaves, {
    sway: () => weights[cursor++],
    tint(p, i) {
      const [f, t] = where(i);
      return ramp(f.tones, t * 1.1 - 0.05);
    },
  });
}
