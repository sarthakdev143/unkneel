// Galvanised chain-link fence span (3.0 x 2.2 x 0.08 m): two 60 mm line posts
// with domed caps on bolted flanges, a top rail in rail-end cups, tension bars
// clamped to the posts by three bands each, bottom and mid tension wires, and
// the fabric itself: an alpha-tested, analytically drawn diamond mesh, slightly
// dished where people have leaned on it. Blocks players, not bullets or sight
// (the fabric casts no shadow; the frame does).
//
// Also exports wireMeshMaterial(): the alpha-tested wire texture other props
// use for their mesh (the HESCO's weld mesh).

import * as THREE from 'three';
import { withBakedAmbient } from '../materialAccess.js';

/** @type {Map<string, THREE.MeshStandardMaterial>} */
const MESHES = new Map();
const CELLS = 4;

/**
 * One mip level of a wire mesh tile, RGBA. Alpha is an analytic one-texel ramp
 * centred on the wire's edge, so the alpha test cuts a clean wire at any
 * magnification; wires are never drawn thinner than a texel while a cell still
 * has four texels, and below that the level is the true coverage (under the
 * test threshold: at that distance the mesh fades out instead of crawling).
 */
function* meshLevelSteps(size, o) {
  const data = new Uint8Array(size * size * 4);
  const tile = CELLS * o.pitch;
  const texel = tile / size;
  const cellPx = size / CELLS;
  const diamond = o.pattern === 'diamond';
  // Perpendicular spacing between parallel wires.
  const spacing = diamond ? o.pitch / Math.SQRT2 : o.pitch;
  const coverage = Math.min(1, (2 * o.wire) / spacing);
  const half = Math.max(o.wire / 2, texel * 0.55);
  const [r, g, b] = [(o.color >> 16) & 255, (o.color >> 8) & 255, o.color & 255];
  for (let y = 0; y < size; y++) {
    // A few thousand texels a step.
    if ((y & 15) === 15) yield;
    for (let x = 0; x < size; x++) {
      const u = ((x + 0.5) / size) * CELLS;
      const v = ((y + 0.5) / size) * CELLS;
      const a = diamond ? u + v : u;
      const c = diamond ? u - v : v;
      // Distance to the nearest wire of each family, metres.
      const d1 = Math.abs(a - Math.round(a)) * spacing;
      const d2 = Math.abs(c - Math.round(c)) * spacing;
      const d = Math.min(d1, d2);
      let alpha;
      if (cellPx >= 4) alpha = Math.max(0, Math.min(1, 0.5 + (half - d) / texel));
      else alpha = coverage * 0.9;
      // Round wire: brighter along its crown, darker at the knuckles where two wires lock.
      const t = Math.min(1, d / half);
      const knuckle = Math.max(d1, d2) < half * 1.6 ? 0.78 : 1;
      const grain = 0.94 + 0.06 * Math.sin(u * 7.3 + v * 5.1) * Math.sin(u * 3.1 - v * 6.7);
      const k = (1 - 0.3 * t * t) * knuckle * grain;
      const i = (y * size + x) * 4;
      data[i] = Math.round(r * k);
      data[i + 1] = Math.round(g * k);
      data[i + 2] = Math.round(b * k);
      data[i + 3] = Math.round(alpha * 255);
    }
  }
  return { data, width: size, height: size };
}

/** @type {Map<string, any[]>} mip chains painted so far, by pattern and size */
const LEVELS = new Map();
const levelKey = (spec) => `${spec.pattern}:${spec.pitch}:${spec.wire}:${spec.color}:${spec.size}`;

/**
 * Paint the mip chain of a wire mesh one level per step: the `prepare` hook of
 * the prop files that use wireMeshMaterial() with the same options, so a
 * time-sliced map build does not paint the texture inside build().
 * @param {{pattern: 'diamond'|'square', pitch: number, wire: number, color?: number, size?: number}} o
 */
export function* prepareWireMesh(o) {
  const spec = { color: 0xa6abad, size: 256, ...o };
  const key = levelKey(spec);
  let levels = LEVELS.get(key);
  if (!levels) LEVELS.set(key, (levels = []));
  for (let s = spec.size >> levels.length; s >= 1; s = spec.size >> levels.length) {
    levels.push(yield* meshLevelSteps(s, spec));
    yield;
  }
}

/**
 * Alpha-tested wire mesh for flat panels. `pitch` is the repeat of the pattern
 * along the panel (for 'diamond' the width of one diamond, for 'square' the
 * side of one cell), `wire` the wire diameter. The texture covers four cells:
 * userData.tile is the metres one repeat spans (UV = metres / tile).
 * Use as kit.custom(material, key, { shadow: false }).
 * @param {{pattern: 'diamond'|'square', pitch: number, wire: number, color?: number, size?: number, doubleSided?: boolean, offset?: boolean}} o
 */
export function wireMeshMaterial(o) {
  const spec = { color: 0xa6abad, size: 256, ...o };
  const key = `${spec.pattern}:${spec.pitch}:${spec.wire}:${spec.color}:${spec.size}:${spec.doubleSided ? 2 : 1}:${spec.offset ? 'o' : ''}`;
  const known = MESHES.get(key);
  if (known) return known;
  const steps = prepareWireMesh(o);
  while (!steps.next().done);
  const levels = /** @type {any[]} */ (LEVELS.get(levelKey(spec)));
  const map = new THREE.DataTexture(levels[0].data, spec.size, spec.size, THREE.RGBAFormat);
  map.mipmaps = levels;
  map.generateMipmaps = false;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 8;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({
    map,
    alphaTest: 0.5,
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.35,
    side: spec.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
  if (spec.offset) {
    material.polygonOffset = true;
    material.polygonOffsetFactor = -2;
    material.polygonOffsetUnits = -2;
  }
  material.name = `prop:wire-${spec.pattern}`;
  material.userData.tile = CELLS * spec.pitch;
  material.addEventListener('dispose', () => {
    MESHES.delete(key);
    map.dispose();
  });
  withBakedAmbient(material);
  MESHES.set(key, material);
  return material;
}

export const meta = { shading: { ao: 0.45, radius: 0.1, ground: 0.34, groundHeight: 0.22, mottle: 0.08 } };

/** The fabric of this fence. */
const FABRIC = { pattern: 'diamond', pitch: 0.072, wire: 0.0038, doubleSided: true };
/** Its texture is painted in steps before build() (toolkit.js, `prepare`). */
export const prepare = () => prepareWireMesh(FABRIC);

const GALV = 0x9a9fa2;
const HX = 1.5;
const POST = 0.03;
const PX = HX - POST - 0.002;
const TOP = 2.2;
const RAIL = 2.142;

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.finish('steel_worn');
  const galv = () => kit.vary(GALV, 0.06);
  const fabric = wireMeshMaterial(FABRIC);
  const mesh = kit.custom(fabric, 'wire:chainlink', { shadow: false });

  for (const s of [-1, 1]) {
    const x = s * PX;
    // Line post: flange, tube, domed cap.
    kit.lathe(steel, [x, 0, 0], [[0.05, 0], [0.05, 0.01], [POST, 0.012], [POST, TOP - 0.028], [0.033, TOP - 0.026], [0.03, TOP - 0.008], [0.0005, TOP]], { segs: 8, crease: 40, color: galv(), capTop: false, capBottom: false });
    // Tension bar and the three bands that clamp it to the post.
    const bx = s * (PX - POST - 0.012);
    kit.box(steel, [bx, 1.1, 0], [0.005, 2.0, 0.018], { faces: 'px nx pz nz', color: kit.scale(GALV, 0.85) });
    for (const y of [0.22, 1.1, 1.96]) {
      kit.cylinder(steel, [x, y - 0.012, 0], POST + 0.005, 0.024, { segs: 8, color: kit.scale(GALV, 0.8), caps: 'none' });
      kit.box(steel, [s * (PX - POST - 0.014), y, 0], [0.026, 0.024, 0.012], { faces: 'px nx py ny pz nz', color: kit.scale(GALV, 0.74) });
    }
    // Rail-end cup.
    kit.cylinder(steel, [s * (PX - POST - 0.03), RAIL, 0], 0.026, 0.034, { axis: 'x', segs: 6, color: kit.scale(GALV, 0.86), caps: s > 0 ? 'bottom' : 'top' });
  }
  // Top rail and the two tension wires.
  kit.tube(steel, [[-(PX - POST), RAIL, 0], [PX - POST, RAIL, 0]], 0.0215, { segs: 6, caps: false, color: galv() });
  for (const y of [0.075, 1.1]) kit.tube(steel, [[-(PX - POST), y, 0.004], [0, y - 0.006, 0.004], [PX - POST, y, 0.004]], 0.0028, { segs: 3, caps: false, color: kit.scale(GALV, 0.8) });

  // The fabric, hung from the rail to a hand above the ground and dished by a couple of centimetres.
  const x0 = -(PX - POST - 0.012);
  const y0 = 0.055;
  const y1 = RAIL - 0.02;
  const w = -x0 * 2;
  const phase = rng.range(0, Math.PI * 2);
  const lean = rng.range(0.008, 0.016);
  const fn = (u, v) => [x0 + u * w, y0 + v * (y1 - y0), Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * (lean * Math.sin(u * Math.PI * 2 + phase) + 0.006)];
  const tile = fabric.userData.tile;
  kit.sheet(mesh, 6, 3, fn, { color: 0xffffff, uv: (u, v) => [(u * w) / tile, (v * (y1 - y0)) / tile] });
}
