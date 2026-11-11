// Untidy stack of taped cardboard cartons (0.9 x 0.7 x 0.9 m): three on the
// ground, four more thrown on top of them, every one a slightly different
// size and turned a few degrees. The folds are soft, a few corners are
// crushed in, the top seams are taped and one lid has sprung a flap. Printed
// handling marks and a carrier's label, all fictional.

import * as THREE from 'three';
import { STENCIL } from './lib/palette.js';

export const meta = { shapes: 2, shading: { ao: 0.7, radius: 0.14, ground: 0.3, groundHeight: 0.14, mottle: 0.09, bleach: 0.05 } };

const KRAFT = [0xa98a62, 0xa08058, 0xb2926a, 0x9a7c56];
const TAPE = 0xb9a078;
const AXES = [[1, 2], [2, 0], [0, 1]];

/**
 * A carton as one mesh: a box with softly chamfered folds whose corners can be
 * pushed in. `crush(sx, sy, sz)` returns the offset of that corner or null.
 * @param {number[]} size @param {number} bevel
 * @param {(sx: number, sy: number, sz: number) => number[]|null} crush
 * @param {number} tile metres per texture repeat @param {number[]} shift texture offset, metres
 */
function cartonGeometry(size, bevel, crush, tile, shift) {
  const h = [size[0] / 2, size[1] / 2, size[2] / 2];
  const corner = (s) => {
    const o = crush(s[0], s[1], s[2]) || [0, 0, 0];
    return [s[0] * h[0] + o[0], s[1] * h[1] + o[1], s[2] * h[2] + o[2]];
  };
  const pos = [];
  const uv = [];
  /** @type {Map<string, number>} */
  const ids = new Map();
  // One vertex per (face, corner): the corner pulled back along the face's two tangents.
  const vertex = (a, s, signs) => {
    const key = `${a}${s}${signs[0]}${signs[1]}${signs[2]}`;
    let i = ids.get(key);
    if (i === undefined) {
      const p = corner(signs);
      const [ua, va] = AXES[a];
      p[ua] -= signs[ua] * bevel;
      p[va] -= signs[va] * bevel;
      i = pos.length / 3;
      pos.push(p[0], p[1], p[2]);
      uv.push((p[ua] + shift[0] + a * 0.37) / tile, (p[va] + shift[1]) / tile);
      ids.set(key, i);
    }
    return i;
  };
  const index = [];
  const facing = (verts, out) => {
    const [A, B, C] = verts;
    const e = [pos[B * 3] - pos[A * 3], pos[B * 3 + 1] - pos[A * 3 + 1], pos[B * 3 + 2] - pos[A * 3 + 2]];
    const f = [pos[C * 3] - pos[A * 3], pos[C * 3 + 1] - pos[A * 3 + 1], pos[C * 3 + 2] - pos[A * 3 + 2]];
    const d = (e[1] * f[2] - e[2] * f[1]) * out[0] + (e[2] * f[0] - e[0] * f[2]) * out[1] + (e[0] * f[1] - e[1] * f[0]) * out[2];
    const v = d >= 0 ? verts : [...verts].reverse();
    index.push(v[0], v[1], v[2]);
    if (v.length === 4) index.push(v[0], v[2], v[3]);
  };
  for (let a = 0; a < 3; a++) {
    const [ua, va] = AXES[a];
    for (const s of [-1, 1]) {
      const out = [0, 0, 0];
      out[a] = s;
      const quad = [];
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const signs = [0, 0, 0];
        signs[a] = s;
        signs[ua] = su;
        signs[va] = sv;
        quad.push(vertex(a, s, signs));
      }
      facing(quad, out);
    }
  }
  // Folds: a chamfer along each of the twelve edges, a triangle at each corner.
  for (let e = 0; e < 3; e++) {
    const [pa, qa] = AXES[e];
    for (const s1 of [-1, 1]) {
      for (const s2 of [-1, 1]) {
        const lo = [0, 0, 0];
        const hi = [0, 0, 0];
        lo[pa] = hi[pa] = s1;
        lo[qa] = hi[qa] = s2;
        lo[e] = -1;
        hi[e] = 1;
        const out = [0, 0, 0];
        out[pa] = s1;
        out[qa] = s2;
        facing([vertex(pa, s1, lo), vertex(pa, s1, hi), vertex(qa, s2, hi), vertex(qa, s2, lo)], out);
      }
    }
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) facing([vertex(0, sx, [sx, sy, sz]), vertex(1, sy, [sx, sy, sz]), vertex(2, sz, [sx, sy, sz])], [sx, sy, sz]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

export function build(kit, opts) {
  const rng = kit.rng;
  const board = kit.finish('paint', { roughness: 0.93, wear: 0 });
  const flip = opts.shape === 1 ? -1 : 1;

  /**
   * One carton standing on y0, taped along its length.
   * @param {{crush?: number, flap?: boolean, print?: string, sticker?: boolean}} [o]
   */
  const carton = (x, y0, z, size, yaw, o = {}) => {
    const [sx, sy, sz] = size;
    const tone = kit.vary(rng.pick(KRAFT), 0.06);
    // Up to two crushed corners: one at the top, one at the bottom.
    const dents = [];
    for (let i = 0; i < (o.crush || 0); i++) dents.push({ s: [rng.sign(), i === 0 ? 1 : -1, rng.sign()], d: rng.range(0.07, 0.12) * Math.min(sx, sz) });
    const crush = (cx, cy, cz) => {
      for (const d of dents) if (d.s[0] === cx && d.s[1] === cy && d.s[2] === cz) return [-cx * d.d, -cy * d.d * 0.3, -cz * d.d];
      return null;
    };
    kit.push([flip * x, y0 + sy / 2, z], [0, flip * yaw, 0]);
    const geometry = cartonGeometry(size, 0.006, crush, board.tile || 1, [rng.range(0, 3), rng.range(0, 3)]);
    kit.mesh(board, geometry, { color: tone });
    geometry.dispose();
    // Tape over the top seam and a hand's width down both ends; the seam itself where the tape stops short.
    const top = sy / 2;
    const tape = kit.vary(TAPE, 0.05);
    const short = rng.range(0.02, 0.06);
    kit.box(board, [short / 2, top + 0.0008, 0], [sx - 0.014 - short, 0.0016, 0.05], { faces: 'py', color: tape, occlude: false });
    kit.box(board, [-sx / 2 + 0.012 + short / 2, top + 0.0005, 0], [short + 0.02, 0.001, 0.004], { faces: 'py', color: 0x4a3b28, occlude: false });
    for (const s of [-1, 1]) kit.box(board, [s * (sx / 2 + 0.0008), top - 0.045, 0], [0.0016, 0.075, 0.05], { faces: s > 0 ? 'px' : 'nx', color: tape, occlude: false });
    if (o.flap) {
      // One end flap has sprung: a board hinged on the short top edge, standing up over the lid.
      const w = Math.min(0.09, sx * 0.3);
      kit.push([-sx / 2 + 0.004, top - 0.002, 0], [0, 0, 1.13]);
      kit.box(board, [w / 2, 0.002, 0], [w, 0.004, sz - 0.03], { color: kit.scale(tone, 0.96) });
      kit.pop();
    }
    if (o.print) {
      const zf = sz / 2 + 0.0015;
      kit.label(o.print, { at: [-sx * 0.14, sy * 0.12, zf], normal: [0, 0, 1], height: Math.min(0.06, sy * 0.24), maxWidth: sx * 0.6, color: STENCIL.black, opacity: 0.6, font: 'plain' });
      kit.mark('arrow', { at: [sx * 0.33, sy * 0.1, zf], normal: [0, 0, 1], up: [-1, 0, 0], size: [Math.min(0.11, sy * 0.42), 0.055], color: STENCIL.black, opacity: 0.55 });
    }
    if (o.sticker) {
      // Carrier's label: a white sticker with a consignment line.
      const xf = sx / 2 + 0.001;
      kit.box(board, [xf, sy * 0.1, -sz * 0.12], [0.0012, 0.07, 0.11], { faces: 'px', color: 0xd9d6cb, occlude: false });
      kit.label((inst) => `KV ${1000 + ((inst.seed >>> 3) % 8999)}`, { at: [xf + 0.001, sy * 0.1, -sz * 0.12], normal: [1, 0, 0], height: 0.032, maxWidth: 0.095, color: STENCIL.black, opacity: 0.8, font: 'plain' });
    }
    kit.pop();
  };

  // On the ground.
  carton(-0.17, 0, -0.19, [0.52, 0.34, 0.46], 0.06, { print: 'FRAGILE', sticker: true });
  carton(0.25, 0, -0.2, [0.36, 0.3, 0.4], -0.1, { crush: 1, sticker: true });
  carton(-0.02, 0, 0.25, [0.74, 0.2, 0.34], 0.04, { crush: 1, print: 'THIS SIDE UP' });
  // Thrown on top.
  carton(-0.2, 0.34, -0.17, [0.4, 0.3, 0.36], 0.3, { flap: true, print: 'KEEP DRY' });
  carton(0.24, 0.3, -0.2, [0.3, 0.2, 0.26], -0.5, { crush: 2 });
  carton(0.17, 0.2, 0.24, [0.34, 0.24, 0.3], 0.2, { crush: 1, print: 'QTY 24' });
  carton(-0.24, 0.2, 0.27, [0.24, 0.15, 0.2], -0.25, {});

  // Damp has crept up the long carton from the floor, and something has leaked down the big one.
  kit.mark('grime', { at: [flip * -0.02, 0.05, 0.4225], normal: [0.04 * flip, 0, 1], size: [0.7, 0.1], opacity: 0.4 });
  kit.mark('water_stain', { at: [flip * -0.435, 0.19, -0.19], normal: [-flip, 0, 0.06 * flip], size: [0.2, 0.3], opacity: 0.4 });
}
