// Dev-only helpers for the fx previews: a private little map (ground slab, an
// optional wall) with a real CollisionWorld, drawn with the real materials, so
// effects are previewed against true impacts, bounces and decals.

import * as THREE from 'three';
import { MapBuilder } from '../../../../shared/maps/builder.js';
import { createWorld } from '../../../../shared/sim/world.js';
import { resolveTint } from '../../../../shared/materials.js';

/** Axis-aligned box with the world UV convention of CONTRACT 9.5 (uv = position / tile by face axis). */
export function worldBox(min, max, tile) {
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  const face = (a, b, c, d, n, uvOf) => {
    const base = pos.length / 3;
    for (const p of [a, b, c, d]) {
      pos.push(p[0], p[1], p[2]);
      nor.push(n[0], n[1], n[2]);
      const t = uvOf(p);
      uv.push(t[0] / tile, t[1] / tile);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  face([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], (p) => [p[0], p[2]]);
  face([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], (p) => [p[0], p[2]]);
  face([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], (p) => [p[2], p[1]]);
  face([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], (p) => [p[2], p[1]]);
  face([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], (p) => [p[0], p[1]]);
  face([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], (p) => [p[0], p[1]]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** The real surface material, or a plain one of the palette colour when materials did not load. */
export function surfaceMaterial(ctx, surfaceId, tint) {
  try {
    const m = ctx.materials?.getMaterial?.(surfaceId, tint !== undefined ? { tint } : undefined);
    if (m) return { material: m, tile: ctx.materials.getTileSize?.(surfaceId) || 2, own: false };
  } catch {
    // fall through to the plain material
  }
  return { material: new THREE.MeshStandardMaterial({ color: resolveTint(surfaceId, tint), roughness: 0.9 }), tile: 2, own: true };
}

/**
 * Build a private map: a ground slab of `ground` and any number of boxes.
 * @param {any} ctx stage ctx (materials are read)
 * @param {{ground?: string, groundSize?: number, dust?: number, boxes?: Array<{min: number[], max: number[], surface: string, tint?: number, pen?: number}>, props?: Array<{type: string, x: number, y: number, z: number}>}} spec
 * @returns {{mapDef: object, world: object, object: THREE.Group, dispose: () => void}}
 */
export function buildSet(ctx, spec) {
  const ground = spec.ground || 'concrete';
  const half = (spec.groundSize || 16) / 2;
  const b = new MapBuilder({ id: 'fx_preview', name: 'FX Preview', blurb: 'Private stage for effect previews.' });
  b.bounds([-20, -0.5, -20], [20, 14, 20]);
  b.ground(ground);
  b.seal();
  if (spec.dust !== undefined) b.lighting({ dust: spec.dust });
  for (const box of spec.boxes || []) b.box(box.min, box.max, box.surface, { tint: box.tint, pen: box.pen, kind: 'wall' });
  for (const p of spec.props || []) b.prop(p.type, p.x, p.y, p.z, 0, { light: false });
  const mapDef = b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 });
  const world = createWorld(mapDef);

  const object = new THREE.Group();
  object.name = 'fx-preview-set';
  const owned = [];
  const add = (min, max, surfaceId, tint) => {
    const { material, tile, own } = surfaceMaterial(ctx, surfaceId, tint);
    const geometry = worldBox(min, max, tile);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    object.add(mesh);
    owned.push(geometry);
    if (own) owned.push(material);
  };
  add([-half, -0.2, -half], [half, 0, half], ground);
  for (const box of spec.boxes || []) add(box.min, box.max, box.surface, box.tint);
  return {
    mapDef,
    world,
    object,
    dispose() {
      for (const o of owned) o.dispose();
    },
  };
}
