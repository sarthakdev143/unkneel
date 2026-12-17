// Surface catalogue: the PHYSICAL description of every world surface plus its
// default tint palette. No three.js here: the client `materials` module turns
// a surface id into textures and a THREE material; the sim uses penetration,
// footstep and impact data. Tints are sRGB 0xRRGGBB integers.

/** @typedef {import('./types.js').SurfaceDef} SurfaceDef */

export const FOOTSTEP_CLASSES = Object.freeze(['concrete', 'dirt', 'sand', 'gravel', 'metal', 'wood', 'tile', 'soft']);
/** `flesh` is never a surface; it is the impact class used for player hits. */
export const IMPACT_CLASSES = Object.freeze(['stone', 'plaster', 'dirt', 'sand', 'metal', 'wood', 'glass', 'rubber', 'soft', 'flesh']);

const INF = Infinity;

/**
 * penCost: penetration cost per metre of path through the surface
 *          (Infinity = bullets never pass). See shared/ballistics.js.
 * bounce:  grenade restitution (0..1) when a projectile hits this surface.
 * @typedef {[string, string, SurfaceDef['footstep'], SurfaceDef['impact'], number, number, number[]]} SurfaceRow
 */
/** @type {SurfaceRow[]} */
const RAW = [
  // id, name, footstep, impact, penCost, bounce, tints
  ['concrete', 'Concrete', 'concrete', 'stone', INF, 0.42, [0xa9a7a0, 0x8f8e88, 0xb8b2a4, 0x7c7e80]],
  ['concrete_dark', 'Dark Concrete', 'concrete', 'stone', INF, 0.42, [0x5e5f60, 0x4b4c4e, 0x6a6660]],
  ['asphalt', 'Asphalt', 'concrete', 'stone', INF, 0.38, [0x3b3c3e, 0x2e2f31, 0x4a4946]],
  ['dirt', 'Packed Dirt', 'dirt', 'dirt', INF, 0.2, [0x6b5a45, 0x5a4a38, 0x7a6a52]],
  ['sand', 'Sand', 'sand', 'sand', INF, 0.1, [0xc9b48a, 0xd6c39c, 0xb59e74]],
  ['gravel', 'Gravel', 'gravel', 'dirt', INF, 0.22, [0x8a857c, 0x756f66, 0x9b968c]],
  ['brick', 'Brick', 'concrete', 'stone', INF, 0.4, [0x8e4f3c, 0x7a4636, 0xa26450, 0x6e5a50]],
  ['plaster', 'Plaster', 'concrete', 'plaster', 2.5, 0.36, [0xd8cdb8, 0xc9b79a, 0xe4ded0, 0xb9a58a, 0xa8b0a8, 0xc4a088]],
  ['sandstone', 'Sandstone', 'concrete', 'stone', INF, 0.4, [0xc8ae84, 0xb89a70, 0xd4be98]],
  ['metal_plate', 'Steel Plate', 'metal', 'metal', 40, 0.45, [0x6e7276, 0x54585c, 0x868a8e]],
  ['metal_corrugated', 'Corrugated Steel', 'metal', 'metal', 6, 0.45, [0x7c8288, 0x8b3a2e, 0x2f5d7c, 0x3f6b4a, 0xb8b4a8, 0xc29a2e, 0xb5622a]],
  ['metal_rust', 'Rusted Steel', 'metal', 'metal', 8, 0.42, [0x7a4a30, 0x8c5a3a, 0x5e3b28]],
  ['wood_planks', 'Wood Planks', 'wood', 'wood', 3, 0.34, [0x8a6b48, 0x6f5438, 0xa58560, 0x5a4632]],
  ['wood_crate', 'Crate Wood', 'wood', 'wood', 3, 0.34, [0xa68555, 0x8c6e44, 0xb89a6a]],
  ['tile', 'Ceramic Tile', 'tile', 'stone', INF, 0.44, [0xb8b4aa, 0x9aa3a6, 0xc8bfa8, 0x7e8a8c]],
  ['glass', 'Glass', 'tile', 'glass', 0.5, 0.4, [0x9fb6bc]],
  ['rubber', 'Rubber', 'soft', 'rubber', 4, 0.55, [0x242424, 0x303030]],
  ['fabric', 'Fabric', 'soft', 'soft', 0.3, 0.08, [0x6b6f4e, 0xa58e63, 0x7a2e2a, 0x3e5870, 0xd8d0bc]],
  ['sandbag', 'Sandbag', 'soft', 'soft', INF, 0.06, [0x9c8a66, 0x86785a, 0x77805a]],
  ['painted_metal', 'Painted Steel', 'metal', 'metal', 8, 0.44, [0x4f6a4a, 0x2e4a66, 0xb8b8b0, 0x8a2f28, 0xc29a2e, 0x3a3c3e, 0xb5622a]],
  // Photo surfaces (maps 2026-11-30, CONTRACT 9.5): CC0 Poly Haven texture sets, not generated. Palette 0
  // is the photo's own mean colour, so the default tint shows the photo as it was taken.
  ['city_brick', 'Brick Facade', 'concrete', 'stone', INF, 0.4, [0xaf7858, 0x9a6a50, 0x8c8079]],
  ['city_asphalt', 'Road Asphalt', 'concrete', 'stone', INF, 0.38, [0x5c5b56]],
  ['city_pavement', 'Paving Slabs', 'concrete', 'stone', INF, 0.42, [0x807467]],
  ['city_concrete', 'Cast Concrete', 'concrete', 'stone', INF, 0.42, [0x8d856f]],
  // Bluestone's (maps 2026-11-30): ambientCG Rock023 and Granite003B, Poly Haven ground_grey, metal_plate_02, corrugated_iron_02.
  ['granite', 'Granite Face', 'concrete', 'stone', INF, 0.4, [0x8e8d8a, 0x9a9995, 0x84837f]],
  ['granite_block', 'Sawn Granite', 'concrete', 'stone', INF, 0.42, [0xa4a0a0, 0xaeaaa8, 0x9a9796]],
  ['quarry_ground', 'Quarry Floor', 'gravel', 'dirt', INF, 0.22, [0x948b80, 0x7c7770, 0x8a8984]],
  ['steel_plate', 'Rolled Steel', 'metal', 'metal', 40, 0.45, [0x54493e, 0x6a6e72, 0xc29a2e]],
  ['steel_corrugated', 'Corrugated Sheet', 'metal', 'metal', 6, 0.45, [0x585851, 0x6b6e70, 0x4d5a50]],
  ['quarry_gravel', 'Quarry Gravel', 'gravel', 'dirt', INF, 0.22, [0x65655d, 0x707068, 0x5c5b55]],
];

/** @type {ReadonlyArray<SurfaceDef>} in wire-index order */
export const SURFACE_LIST = Object.freeze(
  RAW.map(([id, name, footstep, impact, penCost, bounce, tints], index) =>
    Object.freeze({ id, index, name, footstep, impact, penCost, bounce, tints: /** @type {number[]} */ (Object.freeze(tints)) }),
  ),
);
export const SURFACE_IDS = Object.freeze(SURFACE_LIST.map((s) => s.id));
/** @type {Readonly<Record<string, SurfaceDef>>} */
export const SURFACES = Object.freeze(Object.fromEntries(SURFACE_LIST.map((s) => [s.id, s])));

/** Surface used when an id / index is unknown. */
export const DEFAULT_SURFACE_ID = 'concrete';

/** @param {string} id @returns {SurfaceDef} never null (falls back to concrete) */
export function getSurface(id) {
  return SURFACES[id] || SURFACES[DEFAULT_SURFACE_ID];
}
/** @param {number} index @returns {SurfaceDef} never null */
export function getSurfaceByIndex(index) {
  return SURFACE_LIST[index] || SURFACES[DEFAULT_SURFACE_ID];
}
/** @param {string} id @returns {number} wire index, or -1 if unknown */
export function surfaceIndex(id) {
  const s = SURFACES[id];
  return s ? s.index : -1;
}
export function isSurfaceId(id) {
  return Object.prototype.hasOwnProperty.call(SURFACES, id);
}

/**
 * Resolve a tint argument to an sRGB 0xRRGGBB colour.
 * - undefined / null  -> palette entry 0
 * - integer 0..15     -> palette entry (clamped to the palette length)
 * - anything larger   -> treated as an explicit 0xRRGGBB colour
 * @param {string} surfaceId @param {number} [tint] @returns {number}
 */
export function resolveTint(surfaceId, tint) {
  const s = getSurface(surfaceId);
  if (tint === undefined || tint === null) return s.tints[0];
  if (Number.isInteger(tint) && tint >= 0 && tint < 16) return s.tints[Math.min(tint, s.tints.length - 1)];
  return tint & 0xffffff;
}
