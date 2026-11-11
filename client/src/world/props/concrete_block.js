// Interlocking cast concrete block (1.6 x 0.8 x 0.8 m, about 2.4 t): heavily
// chamfered arrises, four low shear keys on top that lock into the block
// above, two cast-in lifting loops of bent rebar sitting in grouted dishes, a
// tongue on one end and the matching groove in the other. Chipped where the
// forklift caught it, stencilled with its weight and yard number.

import * as THREE from 'three';
import { STENCIL } from './lib/palette.js';

export const meta = { shading: { ao: 0.5, radius: 0.2, ground: 0.24, groundHeight: 0.4, mottle: 0.08, bleach: 0.05 } };

const L = 1.6;
const W = 0.8;
/** Top of the casting; the shear keys and the loops reach the collision height (0.8 m). */
const BODY = 0.78;
const KEY = 0.022;

/**
 * A low four-sided frustum standing on `base` (centre of its footprint): bottom w x d, top w x d.
 * One primitive with flat faces; the texture is laid over it in plan.
 */
function frustum(kit, slot, base, bottom, top, height, color) {
  const [bw, bd] = bottom;
  const [tw, td] = top;
  const c = [
    [-bw / 2, 0, -bd / 2], [bw / 2, 0, -bd / 2], [bw / 2, 0, bd / 2], [-bw / 2, 0, bd / 2],
    [-tw / 2, height, -td / 2], [tw / 2, height, -td / 2], [tw / 2, height, td / 2], [-tw / 2, height, td / 2],
  ];
  const faces = [[7, 6, 5, 4], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]];
  const pos = [];
  const uv = [];
  for (const f of faces) {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const v = c[f[k]];
      pos.push(v[0], v[1], v[2]);
      // Plan projection, with the foot of each slope pushed out so the slope carries its true length of texture.
      const out = v[1] === 0 ? height * 0.4 : 0;
      uv.push((v[0] + Math.sign(v[0]) * out + base[0]) / slot.tile, (v[2] + Math.sign(v[2]) * out + base[2]) / slot.tile);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  kit.mesh(slot, geometry, { at: base, color, occlude: false });
  geometry.dispose();
}

export function build(kit) {
  const rng = kit.rng;
  const concrete = kit.surface('concrete');
  const steel = kit.surface('metal_rust');
  const cast = kit.vary(0x9a9891, 0.05);

  // The casting.
  kit.box(concrete, [0, BODY / 2, 0], [L, BODY, W], { bevel: 0.03, faces: 'px nx py pz nz', color: cast });

  // Shear keys: four shallow frusta.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) frustum(kit, concrete, [sx * 0.42, BODY - 0.002, sz * 0.19], [0.4, 0.26], [0.34, 0.2], KEY + 0.002, kit.scale(cast, 0.98));
  }

  // Lifting loops: a dark grouted dish and an arch of 14 mm bar over it.
  for (const sx of [-1, 1]) {
    const x = sx * 0.42;
    kit.cylinder(concrete, [x, BODY - 0.0005, 0], 0.062, 0.002, { segs: 10, color: 0x55524c, caps: 'top', occlude: false });
    const arch = [];
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * Math.PI;
      arch.push([x - Math.cos(a) * 0.042, BODY - 0.006 + Math.sin(a) * 0.038, 0]);
    }
    kit.tube(steel, arch, 0.007, { segs: 5, caps: false, color: 0x6a4a36 });
  }

  // Tongue on the +X end, groove in the -X end.
  kit.box(concrete, [L / 2 + 0.004, BODY / 2, 0], [0.024, 0.52, 0.2], { bevel: 0.011, faces: 'px py ny pz nz', color: kit.scale(cast, 0.97) });
  kit.box(concrete, [-L / 2 + 0.0015, BODY / 2, 0], [0.004, 0.54, 0.22], { faces: 'nx', color: 0x5f5d57, occlude: false });

  // Form-tie holes on the long faces.
  for (const s of [-1, 1]) {
    for (const x of [-0.5, 0.5]) kit.cylinder(concrete, [x, 0.52, s * (W / 2 - 0.0005)], 0.016, 0.002, { axis: 'z', segs: 6, color: 0x4f4d48, caps: s > 0 ? 'top' : 'bottom', occlude: false });
  }

  // Spalls along the arrises where the forks caught it: flat patches of fresher, paler concrete.
  for (let i = 0; i < 5; i++) {
    const s = rng.sign();
    const top = rng.chance(0.65);
    const x = rng.range(-0.68, 0.68);
    const w = rng.range(0.06, 0.13);
    const y = top ? BODY - 0.015 : 0.015;
    const z = s * (W / 2 - 0.011);
    // A ragged quad lying on the 45 degree chamfer.
    const d = 0.017;
    const j = () => rng.range(-0.006, 0.006);
    const up = top ? 1 : -1;
    const p = [
      [x - w / 2, y - up * d + j(), z + s * d],
      [x + w / 2 + j(), y - up * d, z + s * d],
      [x + w / 2 - 0.02, y + up * d + j(), z - s * d],
      [x - w / 2 + 0.015, y + up * d, z - s * d],
    ];
    if (s * up > 0) kit.quad(concrete, p[0], p[1], p[2], p[3], { color: kit.scale(cast, 1.09), uv: [0, 0, 0.03, 0.01] });
    else kit.quad(concrete, p[3], p[2], p[1], p[0], { color: kit.scale(cast, 1.09), uv: [0, 0, 0.03, 0.01] });
  }

  // Yard number and weight; streaks under the top arris; grime at the foot.
  const plane = W / 2 + 0.001;
  for (const s of [-1, 1]) {
    kit.label((inst) => `CB ${10 + (inst.seed % 89)}`, { at: [s * -0.44, 0.5, s * plane], normal: [0, 0, s], height: 0.11, color: STENCIL.black, opacity: 0.7 });
    kit.label('2400 KG', { at: [s * 0.42, 0.3, s * plane], normal: [0, 0, s], height: 0.065, color: STENCIL.black, opacity: 0.6 });
    kit.mark('water_stain', { at: [rng.range(-0.5, 0.5), 0.5, s * plane], normal: [0, 0, s], size: [0.34, 0.5], opacity: 0.5 });
    kit.mark('grime', { at: [0, 0.1, s * plane], normal: [0, 0, s], size: [L - 0.08, 0.2], opacity: 0.6 });
  }
}
