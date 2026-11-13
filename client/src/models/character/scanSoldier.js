// The realistic soldier (CONTRACT 9.9): a CC0 scan, decimated, re-baked and bound to our 24-bone
// skeleton by tools/assets/soldier, loaded from /models/soldier/ at boot. While it is not loaded
// (Node, a failed request) createSoldier keeps building the procedural soldier.
//
// soldier.bin: 'BLSD', version, JSON length, the JSON header (offsets of every array), the arrays.

import * as THREE from 'three';

const MAGIC = 0x44534c42;
const TYPES = { Float32Array, Uint8Array, Uint16Array, Uint32Array };

/**
 * @typedef {object} ScanLod
 * @property {number} vertices
 * @property {number} triangles
 * @property {Float32Array} position source bind pose, facing -Z
 * @property {Float32Array} normal
 * @property {Float32Array} uv
 * @property {Uint8Array} skinIndex four of our bone indices per vertex
 * @property {Float32Array} skinWeight
 * @property {Uint16Array|Uint32Array} index
 * @property {{color: string, normal: string, orm: string}} textures file names next to soldier.bin
 */

/**
 * @param {ArrayBuffer} buffer the bytes of soldier.bin
 * @returns {{version: number, bones: number, boneInverses: Float32Array, lods: ScanLod[], source: any}}
 */
export function parseScanAsset(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 12 || view.getUint32(0, true) !== MAGIC) throw new Error('soldier.bin: not a soldier asset');
  const length = view.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 12, length)));
  const base = 12 + length;
  const array = (ref) => {
    const Type = TYPES[ref.type];
    if (!Type) throw new Error(`soldier.bin: unknown array type ${ref.type}`);
    return new Type(buffer, base + ref.offset, ref.length);
  };
  return {
    version: header.version,
    bones: header.bones,
    boneInverses: array(header.boneInverses),
    lods: header.lods.map((l) => ({
      vertices: l.vertices,
      triangles: l.triangles,
      position: array(l.position),
      normal: array(l.normal),
      uv: array(l.uv),
      skinIndex: array(l.skinIndex),
      skinWeight: array(l.skinWeight),
      index: array(l.index),
      textures: l.textures,
    })),
    source: header.source,
  };
}

/** @type {null | {asset: ReturnType<typeof parseScanAsset>, geometries: THREE.BufferGeometry[], inverses: THREE.Matrix4[], textures: {color: THREE.Texture, normal: THREE.Texture, orm: THREE.Texture}[]}} */
let scan = null;

function geometryOf(lod) {
  const g = new THREE.BufferGeometry();
  g.setIndex(new THREE.BufferAttribute(lod.index, 1));
  g.setAttribute('position', new THREE.BufferAttribute(lod.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(lod.normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(lod.uv, 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(lod.skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(lod.skinWeight, 4));
  // The same tangent frame the bake wrote the normal map in.
  g.computeTangents();
  g.boundingBox = new THREE.Box3(new THREE.Vector3(-0.7, -0.05, -0.5), new THREE.Vector3(0.7, 1.9, 0.5));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.45);
  g.userData = { scan: true, triangles: lod.triangles, vertices: lod.vertices };
  return g;
}

/**
 * Register a parsed asset and its textures (one set per LOD): from now on every new soldier wears it.
 * @param {ReturnType<typeof parseScanAsset>} asset
 * @param {{color: THREE.Texture, normal: THREE.Texture, orm: THREE.Texture}[]} textures
 */
export function setScanSoldier(asset, textures) {
  clearScanSoldier();
  const inverses = [];
  for (let b = 0; b < asset.bones; b++) inverses.push(new THREE.Matrix4().fromArray(asset.boneInverses, b * 16));
  scan = { asset, geometries: asset.lods.map(geometryOf), inverses, textures };
}

/** Back to the procedural soldier for soldiers built from now on (tests, teardown). */
export function clearScanSoldier() {
  if (!scan) return;
  for (const g of scan.geometries) g.dispose();
  scan = null;
}

/** The registered scan, or null. */
export function scanSoldier() {
  return scan;
}

/**
 * Fetch soldier.bin and its textures; on any failure the procedural soldier stays.
 * @param {{base?: string, fetchImpl?: typeof fetch, loadTexture?: (url: string) => Promise<THREE.Texture>}} [opts]
 * @returns {Promise<boolean>} whether the scan is in use
 */
export async function loadScanSoldier(opts = {}) {
  const base = opts.base || 'models/soldier/'; // relative to the page, like the key art
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  try {
    if (typeof fetchImpl !== 'function') return false;
    const res = await fetchImpl(`${base}soldier.bin`);
    if (!res.ok) return false;
    const asset = parseScanAsset(await res.arrayBuffer());
    const loader = opts.loadTexture || ((url) => new THREE.TextureLoader().loadAsync(url));
    const textures = await Promise.all(
      asset.lods.map(async (l) => {
        const [color, normal, orm] = await Promise.all([l.textures.color, l.textures.normal, l.textures.orm].map((f) => loader(`${base}${f}`)));
        for (const t of [color, normal, orm]) {
          t.flipY = false; // glTF texture convention: the bake writes v = 0 at the top
          t.anisotropy = 4;
          t.needsUpdate = true;
        }
        color.colorSpace = THREE.SRGBColorSpace;
        return { color, normal, orm };
      }),
    );
    setScanSoldier(asset, textures);
    return true;
  } catch {
    clearScanSoldier();
    return false;
  }
}
