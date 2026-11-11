// Cast-iron quay bollard (0.5 x 0.55 x 0.5 m): a single bitt with a bolted
// foot, a waisted neck and a mushroom head, black bitumen long gone to rust.
// A turn and a half of old manila hawser still lies round the neck, its end
// thrown over the turn and fraying on the foot.
//
// Also exports ropeMaterial(): the laid-rope material other props use for
// their beckets and lashings (kit.custom slot, for kit.tube geometry).

import * as THREE from 'three';
import { withBakedAmbient } from '../materialAccess.js';

/** @type {Map<string, THREE.MeshStandardMaterial>} */
const ROPES = new Map();

/**
 * Three-strand laid rope for kit.tube() geometry: the strands are in the
 * albedo and the normal map (a 32 px tile repeated three times round the rope
 * and once per `lay` metres along it), the colour is the vertex colour.
 * Use as kit.custom(ropeMaterial(radius), `rope:${radius}`).
 * @param {number} radius of the tube it will be used on, metres
 * @param {number} [lay] length of rope over which one strand passes, metres
 */
export function ropeMaterial(radius, lay = radius * 2.6) {
  const key = `${radius.toFixed(4)}:${lay.toFixed(4)}`;
  const known = ROPES.get(key);
  if (known) return known;
  const size = 32;
  const albedo = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      // One strand per tile, running across its diagonal.
      const p = u + v - Math.floor(u + v);
      const bulge = Math.sin(Math.PI * p);
      // Yarns within the strand: fine streaks along it.
      const q = (u - v) * 4;
      const yarn = 0.5 + 0.5 * Math.sin((p * 5 + Math.sin(q * Math.PI * 2) * 0.35) * Math.PI * 2);
      const tone = Math.round(255 * Math.min(1, (0.34 + 0.66 * Math.pow(bulge, 0.55)) * (0.86 + 0.14 * yarn)));
      const slope = Math.cos(Math.PI * p) * 1.5 + Math.cos((p * 5 + Math.sin(q * Math.PI * 2) * 0.35) * Math.PI * 2) * 0.35;
      const l = Math.hypot(slope, slope, 1);
      const i = (y * size + x) * 4;
      albedo[i] = albedo[i + 1] = albedo[i + 2] = tone;
      albedo[i + 3] = 255;
      normal[i] = Math.round(127.5 + (127.5 * -slope) / l);
      normal[i + 1] = Math.round(127.5 + (127.5 * -slope) / l);
      normal[i + 2] = Math.round(127.5 + 127.5 / l);
      normal[i + 3] = 255;
    }
  }
  const make = (data, srgb) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.repeat.set(3 / (Math.PI * 2 * radius), 1 / lay);
    t.needsUpdate = true;
    return t;
  };
  const map = make(albedo, true);
  const normalMap = make(normal, false);
  const material = new THREE.MeshStandardMaterial({ map, normalMap, vertexColors: true, roughness: 0.94, metalness: 0 });
  material.name = 'prop:rope';
  material.addEventListener('dispose', () => {
    ROPES.delete(key);
    map.dispose();
    normalMap.dispose();
  });
  withBakedAmbient(material);
  ROPES.set(key, material);
  return material;
}

export const meta = { shading: { ao: 0.65, radius: 0.16, ground: 0.34, groundHeight: 0.14, mottle: 0.12, bleach: 0.08 } };

const IRON = 0x57433a;
/** The casting from the quay up: foot flange, fillet, neck, mushroom head. */
const PROFILE = [
  [0.247, 0],
  [0.247, 0.03],
  [0.238, 0.038],
  [0.2, 0.038],
  [0.168, 0.07],
  [0.152, 0.2],
  [0.16, 0.3],
  [0.19, 0.362],
  [0.24, 0.392],
  [0.248, 0.435],
  [0.232, 0.485],
  [0.15, 0.536],
  [0.0005, 0.55],
];
/** Radius of the neck at height y (for laying the rope against it). */
function neck(y) {
  for (let i = 1; i < PROFILE.length; i++) {
    if (y <= PROFILE[i][1]) {
      const [r0, y0] = PROFILE[i - 1];
      const [r1, y1] = PROFILE[i];
      return r0 + ((r1 - r0) * (y - y0)) / Math.max(1e-6, y1 - y0);
    }
  }
  return 0;
}

export function build(kit) {
  const rng = kit.rng;
  const iron = kit.surface('metal_rust');
  
  kit.lathe(iron, [0, 0, 0], PROFILE, { segs: 12, crease: 38, color: kit.vary(IRON, 0.05), capTop: false, capBottom: false });
  // Six holding-down bolts on the foot.
  const turn = rng.range(0, 1);
  for (let i = 0; i < 6; i++) {
    const a = turn + (i * Math.PI) / 3;
    kit.box(iron, [Math.cos(a) * 0.221, 0.045, Math.sin(a) * 0.221], [0.03, 0.016, 0.03], { faces: 'py px nx pz nz', color: 0x3d2c24, rot: [0, rng.range(0, 1.5), 0] });
  }

  // The hawser: wound upward round the neck, then the free end dropped over the turn to the foot.
  const RR = 0.02;
  const hemp = kit.custom(ropeMaterial(RR), 'rope:hawser');
  const start = rng.range(0, Math.PI * 2);
  const dir = rng.sign();
  const turns = 1.55;
  const steps = 18;
  const path = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = start + dir * t * turns * Math.PI * 2;
    // The first turn sits in the fillet; the second rides up on it.
    const y = 0.072 + 0.042 * Math.min(1, Math.max(0, t * turns - 0.86) * 2.6) + 0.004 * Math.sin(a * 2 + 1);
    const r = neck(y) + RR * (t * turns > 0.9 ? 1.25 : 1.05);
    path.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  // Free end: over the lower turn, down the fillet and a hand's width along the foot.
  const endA = start + dir * turns * Math.PI * 2;
  for (const [da, r, y] of [[0.2, 0.214, 0.112], [0.36, 0.224, 0.078], [0.58, 0.226, 0.06], [0.9, 0.224, 0.058]]) {
    const a = endA + dir * da;
    path.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  kit.tube(hemp, path, RR, { segs: 4, color: kit.vary(0x7a725e, 0.06), uvShift: [0, rng.range(0, 1)] });
  // Frayed strands at the end.
  const tip = path[path.length - 1];
  const tipA = endA + dir * 0.9;
  for (let s = -1; s <= 1; s++) {
    const a = tipA + dir * (0.22 + 0.05 * s);
    const r = 0.224 + s * 0.012;
    kit.tube(hemp, [tip, [Math.cos(a) * r, 0.046 + 0.004 * Math.abs(s), Math.sin(a) * r]], 0.0075, { segs: 3, caps: false, color: kit.vary(0x80775f, 0.08) });
  }
  // Where the wet rope has lain, the iron weeps.
  const n = [Math.cos(start + 1.2), 0, Math.sin(start + 1.2)];
  kit.mark('rust_streak', { at: [n[0] * 0.249, 0.014, n[2] * 0.249], normal: n, size: [0.09, 0.026], opacity: 0.5 });
}
