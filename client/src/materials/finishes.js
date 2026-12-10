// The shared finishes of CONTRACT 9.5 (weapons, characters, props): a table of
// physically based parameters per finish, and the store that generates the
// detail packs they project and builds the materials.

import * as THREE from 'three';
import { makeDataTexture, textureBytes } from './library.js';
import { packJob } from './generate.js';
import { LibraryMaterial } from './shader.js';
import { camoLook, camoBake } from './camo.js';

/** The mean of a pack's relative roughness channel; `roughness` is divided by it so the average comes out as specified. */
const ROUGH_MEAN = 0.8;

/**
 * color      default tint (sRGB)
 * rough      average roughness; metal = metalness
 * pack/tile  detail pack and the metres one repeat covers on the model
 * normal     normal-map strength; tone = strength of the pack's albedo variation
 * cavity     darkening inside concave creases (0..1)
 * wear       what shows where the finish has worn through (edges first):
 *            colour (absolute sRGB hex, or `lift` = a multiple of the base colour), roughness, metalness
 * env        envMapIntensity: how hard the image-based light strikes, per finish. Metals sit high
 *            (steel_worn/gunmetal 1.35, brass 1.4, steel_bright 1.5, glass 1.6) and the matte
 *            neighbours low (polymer 1.0, rubber 0.5, fabric 0.45), so adjacent parts of a gun —
 *            barrel against handguard, grip against receiver — separate in the first-person layer
 *            instead of merging into one value (graphics audit, viewmodel separation).
 * @type {Record<string, any>}
 */
export const FINISHES = Object.freeze({
  // Phosphated / blued steel: dark, satin, wearing to bright steel on edges.
  gunmetal: { color: 0x484c52, rough: 0.4, metal: 0.75, pack: 'metal', tile: 0.2, normal: 0.7, tone: 0.3, cavity: 0.35, env: 1.35, wear: { color: 0xa9abad, rough: 0.3, metal: 1 } },
  steel_worn: { color: 0x70747a, rough: 0.36, metal: 1, pack: 'metal', tile: 0.2, normal: 0.9, tone: 0.4, cavity: 0.4, env: 1.35, wear: { color: 0xbdc0c3, rough: 0.24, metal: 1 } },
  steel_bright: { color: 0xc2c6ca, rough: 0.2, metal: 1, pack: 'metal', tile: 0.2, normal: 0.4, tone: 0.16, cavity: 0.25, env: 1.5, wear: { color: 0xe0e3e5, rough: 0.12, metal: 1 } },
  // Hard-anodised aluminium: dyed oxide over metal, scratches show silver.
  anodized: { color: 0x33363b, rough: 0.42, metal: 0.55, pack: 'metal', tile: 0.26, normal: 0.3, tone: 0.14, cavity: 0.3, env: 1.1, wear: { color: 0xb6b9bc, rough: 0.34, metal: 1 } },
  // env 0.65 -> 0.8 -> 1.0 and the diffuse lightened (CI 48542964936 stills): the near-black
  // receiver still read as a silhouette against the sky. Steel (1.35) stays above it and
  // rubber/plastic below keep the value separation. The indoor view-light floor is unchanged.
  polymer: { color: 0x2f3134, rough: 0.56, metal: 0, pack: 'polymer', tile: 0.1, normal: 0.9, tone: 0.3, cavity: 0.3, env: 1.0, wear: { lift: 1.9, rough: 0.42, metal: 0 } },
  rubber: { color: 0x161616, rough: 0.9, metal: 0, pack: 'polymer', tile: 0.17, normal: 0.55, tone: 0.3, cavity: 0.3, env: 0.5, wear: { lift: 2.2, rough: 0.82, metal: 0 } },
  brass: { color: 0xb5924c, rough: 0.3, metal: 1, pack: 'metal', tile: 0.2, normal: 0.5, tone: 0.45, cavity: 0.5, env: 1.4, wear: { color: 0xdcbb68, rough: 0.18, metal: 1 } },
  wood_stock: { color: 0x6a4428, rough: 0.48, metal: 0, pack: 'wood', tile: 0.3, normal: 0.7, tone: 1.0, cavity: 0.4, env: 0.6, wear: { lift: 1.45, rough: 0.72, metal: 0 } },
  fabric: { color: 0x6b6a58, rough: 0.94, metal: 0, pack: 'weave', tile: 0.064, normal: 1.0, tone: 0.75, cavity: 0.35, env: 0.45, wear: { lift: 1.3, rough: 1, metal: 0 } },
  // Nylon webbing: the same weave, coarser and with more body.
  webbing: { color: 0x4a4a40, rough: 0.8, metal: 0, pack: 'weave', tile: 0.13, normal: 1.5, tone: 0.8, cavity: 0.4, env: 0.45, wear: { lift: 1.35, rough: 0.9, metal: 0 } },
  leather: { color: 0x3a2c20, rough: 0.6, metal: 0, pack: 'leather', tile: 0.12, normal: 1.0, tone: 0.6, cavity: 0.4, env: 0.55, wear: { lift: 1.6, rough: 0.85, metal: 0 } },
  skin: { color: 0xb98a6c, rough: 0.56, metal: 0, pack: 'leather', tile: 0.045, normal: 0.3, tone: 0.2, cavity: 0.2, env: 0.5, wear: { lift: 1.0, rough: 0.56, metal: 0 }, wearScale: 0 },
  // Painted metal: chips to bare steel.
  paint: { color: 0x7a7f84, rough: 0.48, metal: 0, pack: 'metal', tile: 0.3, normal: 0.5, tone: 0.24, cavity: 0.3, env: 0.9, wear: { color: 0x8f9296, rough: 0.38, metal: 1 } },
  plastic: { color: 0x3a3d40, rough: 0.5, metal: 0, pack: 'polymer', tile: 0.22, normal: 0.22, tone: 0.14, cavity: 0.25, env: 0.85, wear: { lift: 1.5, rough: 0.6, metal: 0 } },
  glass_lens: { color: 0x0c1a20, special: 'glass', env: 1.6 },
  emissive: { color: 0xff4a2a, special: 'emissive', env: 0.5 },
  foliage: { color: 0x4f6a36, special: 'foliage', pack: 'leafcard', env: 0.6 },
});

/** Contract order (CONTRACT 9.5). */
export const FINISH_IDS = Object.freeze([
  'gunmetal', 'steel_worn', 'steel_bright', 'anodized', 'polymer', 'rubber', 'brass', 'wood_stock', 'glass_lens',
  'emissive', 'fabric', 'webbing', 'leather', 'skin', 'paint', 'plastic', 'foliage',
]);

const FALLBACK_FINISH = 'paint';
const scratchColor = new THREE.Color();

/**
 * @param {object} env
 * @param {() => number} env.textureSize
 * @param {() => number} env.anisotropy
 * @param {any} env.pool
 * @param {(source: string, err: unknown) => void} env.report
 * @param {Record<string, {value: unknown}>} env.swayUniforms
 */
export function createFinishStore(env) {
  /** @type {Map<string, any>} pack records */
  const packs = new Map();

  const packSize = () => (env.textureSize() >= 1024 ? 512 : 256);
  const def = (id) => FINISHES[id] || FINISHES[FALLBACK_FINISH];

  function packRecord(name) {
    let rec = packs.get(name);
    if (!rec) {
      rec = { name, size: 0, textures: null, materials: [], job: null, genMs: 0, bytes: 0 };
      packs.set(name, rec);
    }
    return rec;
  }

  const isStale = (rec) => !rec.textures || rec.size !== packSize();

  function startJob(rec) {
    rec.job = packJob(rec.name, packSize(), env.pool);
    return rec.job;
  }

  function point(mat, rec) {
    const t = rec.textures;
    if (t.map) mat.map = t.map;
    else {
      mat.normalMap = t.normal;
      mat.roughnessMap = t.mask;
    }
  }

  function complete(rec, job) {
    if (rec.job !== job) return;
    rec.job = null;
    const aniso = env.anisotropy();
    const old = rec.textures;
    if (job.error) {
      env.report(`materials: finish pack ${rec.name}`, job.error);
      // Neutral 1 × 1 maps: the finish still renders with its base parameters.
      rec.textures = {
        normal: makeDataTexture(new Uint8Array([128, 128]), 1, 2, false, 1, `${rec.name}:flat-normal`),
        mask: makeDataTexture(new Uint8Array([191, 204, 0, 255]), 1, 4, false, 1, `${rec.name}:flat-mask`),
        map: makeDataTexture(new Uint8Array([200, 200, 200, 255]), 1, 4, true, 1, `${rec.name}:flat`),
      };
      rec.bytes = 16;
    } else if (job.result.albedo) {
      rec.textures = { map: makeDataTexture(job.result.albedo, job.result.size, 4, true, aniso, `${rec.name}:albedo`) };
      rec.bytes = textureBytes(job.result.size, 4);
    } else {
      rec.textures = {
        normal: makeDataTexture(job.result.normal, job.result.size, 2, false, aniso, `${rec.name}:normal`),
        mask: makeDataTexture(job.result.mask, job.result.size, 4, false, aniso, `${rec.name}:mask`),
      };
      rec.bytes = textureBytes(job.result.size, 2) + textureBytes(job.result.size, 4);
    }
    rec.size = packSize();
    rec.genMs = job.ms;
    for (const mat of rec.materials) point(mat, rec);
    if (old) for (const tex of Object.values(old)) tex.dispose();
  }

  /** What genWorker.js needs to make this pack, or null when it has its textures at this size. */
  function workerRequest(rec) {
    return isStale(rec) ? { req: { kind: 'pack', name: rec.name, size: packSize() }, def: null } : null;
  }

  function ensure(name) {
    const rec = packRecord(name);
    if (!rec.textures) {
      // A job the worker has (remote) cannot be finished here: this one is made now, and wins.
      const job = rec.job && !rec.job.remote ? rec.job : startJob(rec);
      job.finish();
      complete(rec, job);
    }
    return rec;
  }

  /**
   * @param {string} idIn
   * @param {{tint?: number, wear?: number, roughness?: number, intensity?: number, sway?: boolean, camo?: string}} opts
   *   camo: a camo id (shared/progression.js) draws that camo's pattern in place of the finish colour
   *   (camo.js; one program per pattern kind) and makes its mean the `color`; 'stock' or an unknown id is
   *   the plain finish, with no camo code at all
   */
  function create(idIn, opts) {
    const id = FINISHES[idIn] ? idIn : FALLBACK_FINISH;
    const f = def(id);
    const tint = opts.tint ?? f.color;
    const sway = !!opts.sway;
    const swayUniforms = sway ? env.swayUniforms : {};
    let mat;
    if (f.special === 'glass') {
      // Coated optical glass: near-black body, mirror-sharp reflection, thin-film sheen.
      mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color().setHex(tint),
        roughness: opts.roughness ?? 0.06,
        metalness: 0,
        ior: 1.52,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        iridescence: 0.85,
        iridescenceIOR: 1.38,
        iridescenceThicknessMinimum: 220,
        iridescenceThicknessMaximum: 480,
        envMapIntensity: f.env ?? 1.6,
      });
    } else if (f.special === 'emissive') {
      mat = new LibraryMaterial(
        { color: 0x000000, emissive: new THREE.Color().setHex(tint), emissiveIntensity: opts.intensity ?? 2, roughness: opts.roughness ?? 1, metalness: 0, envMapIntensity: f.env ?? 0.5 },
        { kind: 'plain', sway },
        swayUniforms,
      );
    } else if (f.special === 'foliage') {
      mat = new LibraryMaterial(
        { color: new THREE.Color().setHex(tint), roughness: opts.roughness ?? 0.72, metalness: 0, alphaTest: 0.5, side: THREE.DoubleSide, envMapIntensity: f.env ?? 0.6 },
        { kind: 'plain', sway },
        swayUniforms,
      );
      const rec = ensure(f.pack);
      rec.materials.push(mat);
      point(mat, rec);
    } else {
      // A camo's look; a premium metal one also puts on its own polished, clean surface.
      const look = typeof opts.camo === 'string' ? camoLook(opts.camo) : null;
      const camo = look && look.kind > 0 ? look : null;
      // Low samples the baked pattern. The flag lives on the shared features object so a preset
      // change can flip every user of this material, clones included.
      const camoLite = !!(camo && env.camoLite?.());
      const metal = camo?.surface || null;
      const wearAmount = metal ? metal.wear : Math.max(0, Math.min(1, opts.wear ?? 0.3)) * (f.wearScale ?? 1);
      const w = f.wear;
      const wearColor = new THREE.Vector4(1, 1, 1, 1);
      if (metal) {
        // Polished edges show the camo's brightest colour, the way plating wears to a shine.
        wearColor.set(metal.wearColor.r, metal.wearColor.g, metal.wearColor.b, 0);
      } else if (w.color !== undefined) {
        scratchColor.setHex(w.color);
        wearColor.set(scratchColor.r, scratchColor.g, scratchColor.b, 0);
      } else wearColor.set(w.lift, w.lift, w.lift, 1);
      mat = new LibraryMaterial(
        {
          color: camo?.mean ? camo.mean.clone() : new THREE.Color().setHex(tint),
          roughness: Math.min(1, (metal ? metal.roughness : opts.roughness ?? f.rough) / ROUGH_MEAN),
          metalness: metal ? metal.metalness : f.metal,
          envMapIntensity: f.env ?? 1,
          normalScale: new THREE.Vector2(f.normal, f.normal),
        },
        { kind: 'finish', triplanar: true, sway, ...(camo ? { camo: camo.kind, ...(camoLite ? { camoLite: true } : {}) } : {}) },
        {
          blDetail: { value: new THREE.Vector4(1 / f.tile, f.tone, f.cavity, 0) },
          blWear: { value: new THREE.Vector4(wearAmount, 0, Math.min(1, (metal ? metal.wearRough : w.rough) / ROUGH_MEAN), metal ? 1 : w.metal) },
          blWearColor: { value: wearColor },
          ...(camo ? camo.uniforms : {}),
          ...(camoLite ? { blCamoMap: { value: camoBake(camo.pattern) } } : {}),
          ...swayUniforms,
        },
      );
      const rec = ensure(f.pack);
      rec.materials.push(mat);
      point(mat, rec);
    }
    mat.name = `finish:${id}`;
    return mat;
  }

  return {
    create,
    ensure,
    packRecord,
    isStale,
    startJob,
    workerRequest,
    complete,
    packOf: (id) => def(id).pack || null,
    defaultColor: (id) => def(id).color,
    packs,
    dispose() {
      for (const rec of packs.values()) {
        if (rec.textures) for (const tex of Object.values(rec.textures)) tex.dispose();
        for (const mat of rec.materials) mat.dispose();
      }
      packs.clear();
    },
  };
}
