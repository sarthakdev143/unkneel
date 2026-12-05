// Kit packs (CONTRACT 9.7 "Kit packs", maps 2026-11-30): the props a map's kit draws, decimated and
// baked from CC0 Poly Haven models by tools/assets/kit onto ONE atlas per LOD. A pack is the LOD's
// geometry file (codec.js) and its colour, normal and ORM atlas, fetched when a map whose props name
// the kit is built: LOD 1 with the half-size atlas on the low preset, LOD 0 otherwise. Nothing here is
// in the first load: this module, the codec and each kit's file list (kits/<kit>.js) are lazy chunks.
//
// Every prop of the pack shares one material (one program, one draw call per instanced prop type): a
// plain MeshStandardMaterial on the atlas, tinted by the vertex colour (the placer's per-instance
// tone), its indirect light scaled by the baked ambient like every other prop (withBakedAmbient).

import * as THREE from 'three';
import { decodeKitGeo } from './codec.js';
import { withBakedAmbient } from '../materialAccess.js';

/** @type {Record<string, () => Promise<any>>|null} */
let kitFiles = null;
try {
  kitFiles = import.meta.glob(['./*.js', '!./pack.js', '!./codec.js']);
} catch {
  kitFiles = null;
}

/** The kit's file list: kits/<kit>.js exports `files` {geo, color, normal, orm}: one url per LOD each. */
async function filesOf(kit) {
  if (!/^[a-z][a-z0-9_]*$/.test(kit)) throw new Error(`bad kit id "${kit}"`);
  const mod = kitFiles ? await kitFiles[`./${kit}.js`]?.() : await import(/* @vite-ignore */ `./${kit}.js`);
  if (!mod || !mod.files) throw new Error(`kit ${kit}: no file list`);
  return mod.files;
}

const isBrowser = () => typeof document !== 'undefined' && typeof fetch === 'function';

/** The bytes at a url: fetched in a browser, read from disk under Node (the url is the module's file:). */
async function readBytes(url) {
  if (isBrowser() || !String(url).startsWith('file:')) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
  const fsName = 'node:fs/promises';
  const urlName = 'node:url';
  const fs = await import(/* @vite-ignore */ fsName);
  const { fileURLToPath } = await import(/* @vite-ignore */ urlName);
  return new Uint8Array(await fs.readFile(fileURLToPath(url)));
}

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** An atlas texture, decoded off the main thread; null where nothing can draw it (Node). */
async function loadTexture(url, srgb, anisotropy, name) {
  if (!isBrowser() || typeof createImageBitmap !== 'function') return null;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const tex = new THREE.Texture(/** @type {any} */ (bitmap));
  tex.name = name;
  // Row 0 of the atlas is v = 0 (tools/assets/kit); the bake's tangent frame expects exactly that.
  tex.flipY = false;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * @typedef {object} KitPack
 * @property {string} kit
 * @property {number} lod
 * @property {Map<string, THREE.BufferGeometry>} geometries per prop id, in the prop's frame
 * @property {THREE.Material} material
 * @property {THREE.Texture[]} textures for the caller to upload (renderer.initTexture) before the first frame
 * @property {number} bytes downloaded
 * @property {() => void} dispose
 */

/**
 * @param {string} kit @param {number} lod 0 or 1
 * @param {{anisotropy?: number}} [opts]
 * @returns {Promise<KitPack>}
 */
export async function loadKitPack(kit, lod, opts = {}) {
  const files = await filesOf(kit);
  const aniso = opts.anisotropy ?? 4;
  const [raw, color, normal, orm] = await Promise.all([
    readBytes(files.geo[lod]),
    loadTexture(files.color[lod], true, aniso, `kit:${kit}:color${lod}`),
    loadTexture(files.normal[lod], false, aniso, `kit:${kit}:normal${lod}`),
    loadTexture(files.orm[lod], false, 1, `kit:${kit}:orm${lod}`),
  ]);
  const geo = decodeKitGeo(await gunzip(raw));
  if (geo.kit !== kit || geo.lod !== lod) throw new Error(`kit ${kit} LOD ${lod}: the file holds ${geo.kit} LOD ${geo.lod}`);
  const geometries = new Map();
  for (const p of geo.props.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(p.normal, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(p.uv, 2));
    g.setIndex(new THREE.BufferAttribute(p.index, 1));
    geometries.set(p.id, g);
  }
  const material = withBakedAmbient(
    new THREE.MeshStandardMaterial({
      name: `kit:${kit}:${lod}`,
      vertexColors: true,
      roughness: 1,
      metalness: 1,
      map: color,
      normalMap: normal,
      roughnessMap: orm,
      metalnessMap: orm,
      aoMap: orm,
      // Without textures (Node) a neutral stone grey.
      color: color ? 0xffffff : 0x8a8680,
    }),
  );
  if (!orm) material.metalness = 0;
  const textures = [color, normal, orm].filter(Boolean);
  return {
    kit,
    lod,
    geometries,
    material,
    textures,
    bytes: raw.length,
    dispose() {
      for (const g of geometries.values()) g.dispose();
      for (const t of textures) {
        t.dispose();
        /** @type {any} */ (t.image)?.close?.();
      }
      material.dispose();
    },
  };
}
