// Rubble pile (2.4 x 0.7 x 2.0 m, two walkable tiers of 0.35 m). A heap of
// fines and dust carrying what is left of a wall: jagged slabs of concrete
// and plastered blockwork lying where they slid, broken lumps, a length of
// beam with its reinforcement torn out, runs of brickwork still bonded and
// loose bricks, bent rebar standing out of the heap. Every piece is its own
// irregular solid (no two alike, none a cube), kept inside the two collision
// tiers: low round the edge, piled to the full height over the middle.

import { Euler, Matrix4, Vector3 } from 'three';
import { rawMesh } from './lib/townMesh.js';

export const meta = { shapes: 2, shading: { ao: 0.75, radius: 0.2, ground: 0.34, groundHeight: 0.22, mottle: 0.1, bleach: 0.06 } };

/** Collision tiers: half extents and top of the lower and the upper box. */
const LOW = [1.2, 1.0, 0.35];
const HIGH = [0.7, 0.6, 0.7];
const INSET = 0.012;
const CONCRETE = { face: 0x8a8983, broken: 0xa19e94, dark: 0x75736d, plaster: 0xbdb5a2 };
const BRICK = [0x7d4a3a, 0x6f4435, 0x85523f];
/** What settles on every upward face. */
const DUST = 0x9f998b;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const metric = (x, z, a, b) => Math.pow(Math.pow(Math.abs(x / a), 4) + Math.pow(Math.abs(z / b), 4), 0.25);
/** Highest a point may be at (x, z). */
const ceiling = (x, z) => (Math.abs(x) <= HIGH[0] - INSET && Math.abs(z) <= HIGH[1] - INSET ? HIGH[2] : LOW[2]) - INSET;

const _m = new Matrix4();
const _e = new Euler();
const _v = new Vector3();

export function build(kit) {
  const rng = kit.rng;
  const concrete = kit.surface('concrete');
  const brick = kit.surface('brick');
  const rust = kit.surface('metal_rust');
  const p1 = rng.range(0, 6);
  const p2 = rng.range(0, 6);

  /** The heap of fines everything lies on. */
  const heap = (x, z) => {
    const a = Math.atan2(z, x);
    const ragged = 1 + 0.1 * (0.5 + 0.5 * Math.sin(a * 3 + p1)) + 0.07 * (0.5 + 0.5 * Math.sin(a * 7 + p2));
    const m1 = metric(x, z, 1.16, 0.96) * ragged;
    if (m1 >= 1) return -0.02;
    const m2 = metric(x, z, 0.66, 0.56) * (1 + 0.08 * Math.sin(a * 4 + p2));
    const h = 0.17 * (1 - smooth(0.6, 1, m1)) + 0.25 * (1 - smooth(0.4, 1, m2));
    return h * (0.88 + 0.12 * Math.sin(x * 9 + p1) * Math.sin(z * 8 + p2)) + 0.012 * Math.sin(x * 23 + p2) * Math.sin(z * 19 + p1);
  };
  const heapAt = (u, v) => {
    const x = (u * 2 - 1) * (LOW[0] - INSET);
    const z = (v * 2 - 1) * (LOW[1] - INSET);
    return [x, heap(x, z), z];
  };
  kit.sheet(concrete, 11, 9, (u, v) => heapAt(u, 1 - v), {
    color: kit.vary(0x928d82, 0.04),
    occlude: false,
    uv(u, v) {
      const p = heapAt(u, 1 - v);
      return [p[0] / concrete.tile, p[2] / concrete.tile];
    },
  });

  // ---- pieces --------------------------------------------------------------------------------
  const groups = {
    face: rawMesh(),
    broken: rawMesh(),
    dark: rawMesh(),
    plaster: rawMesh(),
    brick0: rawMesh(),
    brick1: rawMesh(),
    brick2: rawMesh(),
  };
  /**
   * Turn, place and fit a piece: its points are moved as one body until all
   * of them are inside the collision tiers. @returns {number[][]} the points in prop space
   */
  const settle = (points, at, rot) => {
    // Spin in its own plane (z), then tip (x), then turn about the vertical (y).
    _m.makeRotationFromEuler(_e.set(rot[0], rot[1], rot[2], 'YXZ')).setPosition(at[0], at[1], at[2]);
    const out = points.map((p) => _v.set(p[0], p[1], p[2]).applyMatrix4(_m).toArray());
    /** Signed distance by which the points overshoot +-limit on axis k (the larger side wins). */
    const over = (k, limit, only) => {
      let d = 0;
      for (const p of out) {
        if (only && !only(p)) continue;
        const o = Math.abs(p[k]) - limit;
        if (o > Math.abs(d)) d = Math.sign(p[k]) * o;
      }
      return d;
    };
    const shift = (k, d) => {
      for (const p of out) p[k] -= d;
    };
    const high = (p) => p[1] > LOW[2] - INSET;
    for (let pass = 0; pass < 3; pass++) {
      // Inside the footprint; whatever stands above the lower tier, inside the upper one.
      shift(0, over(0, LOW[0] - INSET));
      shift(2, over(2, LOW[1] - INSET));
      shift(0, over(0, HIGH[0] - INSET, high) * 0.999);
      shift(2, over(2, HIGH[1] - INSET, high) * 0.999);
    }
    let dy = 0;
    for (const p of out) dy = Math.max(dy, p[1] - ceiling(p[0], p[2]));
    shift(1, dy);
    // What ends up under the ground stays just under it.
    for (const p of out) p[1] = Math.max(p[1], -0.02);
    return out;
  };
  const scale = 1 / concrete.tile;
  /** A broken slab: a jagged outline with some thickness; `skin` is what its two faces are made of. */
  const slab = (at, rot, size, thick, skin, edge) => {
    const n = rng.int(5, 7);
    const outline = [];
    for (let i = 0; i < n; i++) {
      const a = ((i + rng.range(-0.3, 0.3)) / n) * Math.PI * 2;
      const r = size * rng.range(0.55, 1);
      outline.push([Math.cos(a) * r, Math.sin(a) * r * rng.range(0.7, 1)]);
    }
    // The back face is a little smaller and shifted: the break is never square to the face.
    const sh = [rng.range(-0.03, 0.03), rng.range(-0.03, 0.03)];
    const pts = settle([...outline.map((p) => [p[0], p[1], thick / 2]), ...outline.map((p) => [p[0] * 0.9 + sh[0], p[1] * 0.9 + sh[1], -thick / 2]), [0, 0, thick / 2], [sh[0], sh[1], -thick / 2]], at, rot);
    const shift = [rng.range(0, 3), rng.range(0, 3)];
    const back = groups[edge === 'brick' ? skin : 'dark'];
    const sides = groups[edge === 'brick' ? skin : edge];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      // The two faces as fans about their middles (the outline may be notched), then the broken edge.
      groups[skin].poly([pts[2 * n], pts[i], pts[j]], { scale, shift });
      back.poly([pts[2 * n + 1], pts[n + j], pts[n + i]], { scale, shift });
      sides.poly([pts[i], pts[n + i], pts[n + j], pts[j]], { scale, shift });
    }
  };
  /** A lump: a box with every corner knocked out of true. */
  const lump = (at, rot, size, group, knock = 0.28) => {
    const corners = [];
    for (const sy of [-1, 1]) {
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        corners.push([sx * (size[0] / 2) * (1 - rng.range(0, knock)), sy * (size[1] / 2) * (1 - rng.range(0, knock)), sz * (size[2] / 2) * (1 - rng.range(0, knock))]);
      }
    }
    const p = settle(corners, at, rot);
    const shift = [rng.range(0, 3), rng.range(0, 3)];
    const g = groups[group];
    g.poly([p[4], p[7], p[6], p[5]], { scale, shift });
    g.poly([p[0], p[1], p[2], p[3]], { scale, shift });
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      g.poly([p[i], p[4 + i], p[4 + j], p[j]], { scale, shift });
    }
    return p;
  };
  const anyTurn = () => [rng.range(-0.5, 0.5), rng.range(0, Math.PI * 2), rng.range(-0.5, 0.5)];
  const on = (x, z, lift) => [x, Math.max(0, heap(x, z)) + lift, z];

  // Slabs lying round the foot of the heap, tipped the way they slid.
  const around = kit.shape === 0 ? 9 : 8;
  for (let i = 0; i < around; i++) {
    const a = ((i + rng.range(-0.25, 0.25)) / around) * Math.PI * 2;
    const x = Math.cos(a) * rng.range(0.72, 0.98);
    const z = Math.sin(a) * rng.range(0.56, 0.8);
    const brickwork = rng.chance(0.22);
    const skin = brickwork ? `brick${rng.int(0, 2)}` : rng.chance(0.3) ? 'plaster' : 'face';
    slab(on(x, z, 0.09), [-Math.PI / 2 - rng.range(0.15, 0.75), -a - Math.PI / 2 + rng.range(-0.5, 0.5), rng.range(0, 6)], brickwork ? rng.range(0.22, 0.32) : rng.range(0.3, 0.48), brickwork ? rng.range(0.1, 0.2) : rng.range(0.09, 0.16), skin, brickwork ? 'brick' : 'broken');
  }
  // The big pieces on top.
  const top = kit.shape === 0 ? 5 : 6;
  for (let i = 0; i < top; i++) {
    const a = ((i + rng.range(-0.3, 0.3)) / top) * Math.PI * 2;
    const x = Math.cos(a) * rng.range(0.1, 0.42);
    const z = Math.sin(a) * rng.range(0.1, 0.34);
    if (i % 2 === 0) slab(on(x, z, 0.1), [-Math.PI / 2 + rng.range(-0.6, 0.6), rng.range(0, 6), rng.range(0, 6)], rng.range(0.3, 0.46), rng.range(0.1, 0.17), rng.chance(0.35) ? 'plaster' : 'face', 'broken');
    else lump(on(x, z, 0.1), anyTurn(), [rng.range(0.3, 0.5), rng.range(0.16, 0.26), rng.range(0.22, 0.36)], rng.chance(0.5) ? 'face' : 'broken');
  }
  // A length of beam, the bars torn out of its broken end.
  const ba = rng.range(0, Math.PI * 2);
  const beam = lump(on(Math.cos(ba) * 0.3, Math.sin(ba) * 0.22, 0.14), [rng.range(-0.25, 0.25), ba + 1.2, rng.range(0.12, 0.3)], [0.86, 0.2, 0.22], 'face', 0.1);
  const axis = [1, 2, 5, 6].reduce((s, k) => [s[0] + beam[k][0] / 4, s[1] + beam[k][1] / 4, s[2] + beam[k][2] / 4], [0, 0, 0]);
  const back = [0, 3, 4, 7].reduce((s, k) => [s[0] + beam[k][0] / 4, s[1] + beam[k][1] / 4, s[2] + beam[k][2] / 4], [0, 0, 0]);
  const dir = [axis[0] - back[0], axis[1] - back[1], axis[2] - back[2]];
  const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  /** A bar from `from` along `d`, drooping and curling as it goes; kept inside the tiers. */
  const bar = (from, d, len, curl) => {
    const path = [];
    let p = from.slice();
    let v = [d[0], d[1], d[2]];
    for (let i = 0; i <= 4; i++) {
      const c = ceiling(p[0], p[2]) - 0.012;
      path.push([Math.max(-LOW[0] + 0.02, Math.min(LOW[0] - 0.02, p[0])), Math.max(0.01, Math.min(c, p[1])), Math.max(-LOW[1] + 0.02, Math.min(LOW[1] - 0.02, p[2]))]);
      p = [p[0] + v[0] * (len / 4), p[1] + v[1] * (len / 4), p[2] + v[2] * (len / 4)];
      v = [v[0] + curl[0], v[1] + curl[1], v[2] + curl[2]];
      const l = Math.hypot(v[0], v[1], v[2]) || 1;
      v = [v[0] / l, v[1] / l, v[2] / l];
    }
    kit.tube(rust, path, 0.008, { segs: 3, color: kit.vary(0x6e4630, 0.1), occlude: false });
  };
  for (let k = 0; k < 3; k++) {
    const from = [axis[0] + rng.range(-0.05, 0.05), axis[1] + rng.range(-0.05, 0.05), axis[2] + rng.range(-0.05, 0.05)];
    bar(from, [dir[0] / dl, dir[1] / dl + 0.2, dir[2] / dl], rng.range(0.22, 0.4), [rng.range(-0.3, 0.3), rng.range(-0.5, -0.15), rng.range(-0.3, 0.3)]);
  }
  // Bars standing out of the heap itself.
  for (let k = 0; k < 3; k++) {
    const a = rng.range(0, Math.PI * 2);
    const x = Math.cos(a) * rng.range(0.35, 0.8);
    const z = Math.sin(a) * rng.range(0.3, 0.6);
    bar([x, Math.max(0.02, heap(x, z) - 0.03), z], [Math.cos(a) * 0.5, 0.85, Math.sin(a) * 0.5], rng.range(0.3, 0.5), [rng.range(-0.4, 0.4), rng.range(-0.55, -0.2), rng.range(-0.4, 0.4)]);
  }
  // Loose bricks and small lumps in the gaps.
  for (let i = 0; i < 9; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(rng.range(0.05, 1));
    const x = Math.cos(a) * r * 1.05;
    const z = Math.sin(a) * r * 0.86;
    lump(on(x, z, 0.035), anyTurn(), [0.21, 0.066, 0.1], `brick${i % 3}`, 0.12);
  }
  for (let i = 0; i < 8; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(rng.range(0.02, 1));
    const x = Math.cos(a) * r * 1.08;
    const z = Math.sin(a) * r * 0.9;
    const s = rng.range(0.08, 0.17);
    lump(on(x, z, s * 0.3), anyTurn(), [s * rng.range(1, 1.6), s * rng.range(0.5, 0.9), s], rng.pick(['broken', 'face', 'dark']), 0.4);
  }

  // Chips and shards all over the fines.
  for (let i = 0; i < 18; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(rng.range(0.03, 1));
    const x = Math.cos(a) * r * 1.1;
    const z = Math.sin(a) * r * 0.92;
    const s3 = rng.range(0.05, 0.12);
    const pts = settle([[-s3, 0, -s3 * rng.range(0.5, 1)], [s3 * rng.range(0.6, 1.3), 0, -s3 * 0.4], [rng.range(-0.3, 0.3) * s3, 0, s3 * rng.range(0.7, 1.2)], [rng.range(-0.3, 0.3) * s3, s3 * rng.range(0.5, 1), 0]], on(x, z, -0.008), [rng.range(-0.4, 0.4), rng.range(0, 6), rng.range(-0.4, 0.4)]);
    const g = groups[rng.pick(['face', 'broken', 'dark', 'broken', 'plaster', 'brick1'])];
    const shift = [rng.range(0, 3), rng.range(0, 3)];
    g.poly([pts[0], pts[3], pts[1]], { scale, shift });
    g.poly([pts[1], pts[3], pts[2]], { scale, shift });
    g.poly([pts[2], pts[3], pts[0]], { scale, shift });
  }
  // Middling lumps on the shoulder of the heap.
  for (let i = 0; i < 8; i++) {
    const a = ((i + rng.range(-0.3, 0.3)) / 8) * Math.PI * 2 + 0.4;
    const x = Math.cos(a) * rng.range(0.5, 0.86);
    const z = Math.sin(a) * rng.range(0.4, 0.7);
    const s2 = rng.range(0.2, 0.32);
    lump(on(x, z, s2 * 0.3), anyTurn(), [s2 * rng.range(1.1, 1.7), s2 * rng.range(0.6, 1), s2 * rng.range(0.9, 1.2)], rng.pick(['face', 'broken', 'face', 'plaster']), 0.34);
  }

  // Dust lies on whatever faces up; undersides stay dark.
  const dusty = (base, amount) => (p, i, n) => kit.mix(kit.scale(base, n[1] < -0.2 ? 0.72 : 1), DUST, amount * smooth(0.35, 0.95, n[1]));
  groups.face.emit(kit, concrete, { tint: dusty(CONCRETE.face, 0.5) });
  groups.broken.emit(kit, concrete, { tint: dusty(CONCRETE.broken, 0.4) });
  groups.dark.emit(kit, concrete, { tint: dusty(CONCRETE.dark, 0.5) });
  groups.plaster.emit(kit, concrete, { tint: dusty(CONCRETE.plaster, 0.45) });
  groups.brick0.emit(kit, brick, { tint: dusty(BRICK[0], 0.5) });
  groups.brick1.emit(kit, brick, { tint: dusty(BRICK[1], 0.5) });
  groups.brick2.emit(kit, brick, { tint: dusty(BRICK[2], 0.5) });
}
