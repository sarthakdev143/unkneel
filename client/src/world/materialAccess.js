// How the environment gets its materials: through ctx.materials when that
// module is there (CONTRACT 9.5), otherwise from a plain fallback of a sensible
// colour so the world still draws. It also owns the materials the environment
// creates itself (clones of finishes, fallbacks, custom ones) and disposes
// exactly those.
//
// Everything a prop or the static world is drawn with reads the `bake` vertex
// attribute (x = baked ambient light): the library's `world` surfaces do so
// natively; finishes and fallbacks get the same behaviour from the small
// shader extension below, so a crate inside a dark warehouse is as dark as the
// floor it stands on.

import * as THREE from 'three';

/** Roughness / metalness of the fallback per surface id (used only without ctx.materials). */
const FALLBACK_SURFACE = {
  metal_plate: [0.45, 0.9],
  metal_corrugated: [0.5, 0.6],
  metal_rust: [0.85, 0.3],
  painted_metal: [0.5, 0.2],
  glass: [0.1, 0],
  tile: [0.35, 0],
  rubber: [0.9, 0],
};
const FALLBACK_FINISH = {
  gunmetal: [0.46, 0.6],
  steel_worn: [0.42, 1],
  steel_bright: [0.2, 1],
  anodized: [0.5, 0.55],
  brass: [0.3, 1],
  paint: [0.48, 0],
  plastic: [0.5, 0],
  polymer: [0.66, 0],
  rubber: [0.9, 0],
  fabric: [0.94, 0],
  foliage: [0.72, 0],
};

const OCC_FRAGMENT = `#include <aomap_fragment>
	{
		float envOcc = clamp( vEnvOcc, 0.0, 1.0 );
		reflectedLight.indirectDiffuse *= envOcc;
		#if defined( USE_ENVMAP ) && defined( STANDARD )
			reflectedLight.indirectSpecular *= envOcc;
		#endif
	}`;

/**
 * Patch a shader about to be compiled so its indirect light is scaled by the
 * `bake.x` vertex attribute. Returns false (shader untouched) when the shader
 * already applies the bake itself (a library `world` material, which carries
 * `#define BL_WORLD`, or one patched before) or when three's chunks are not
 * where they are expected.
 *
 * The test is for the ACTIVE world define, not for the text `attribute vec2
 * bake`: the library declares that attribute in every material it makes, but
 * inside `#ifdef BL_WORLD`, so on a finish it is compiled out and this patch
 * must declare it.
 * @param {{vertexShader: string, fragmentShader: string}} shader
 * @returns {boolean}
 */
export function applyBakedAmbient(shader) {
  const vs = shader.vertexShader;
  const fs = shader.fragmentShader;
  if (vs.includes('#define BL_WORLD') || vs.includes('vEnvOcc')) return false;
  if (!vs.includes('#include <common>') || !vs.includes('#include <begin_vertex>') || !fs.includes('#include <common>') || !fs.includes('#include <aomap_fragment>')) return false;
  shader.vertexShader = vs
    .replace('#include <common>', '#include <common>\nattribute vec2 bake;\nvarying float vEnvOcc;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvEnvOcc = bake.x;');
  shader.fragmentShader = fs.replace('#include <common>', '#include <common>\nvarying float vEnvOcc;').replace('#include <aomap_fragment>', OCC_FRAGMENT);
  return true;
}

/**
 * Make a material the environment owns scale its indirect light by bake.x.
 * Guarded: when three's chunks are not where they are expected the material
 * simply stays unoccluded.
 * @param {THREE.Material} material
 */
export function withBakedAmbient(material) {
  const baseCompile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey;
  material.onBeforeCompile = function onBeforeCompile(shader, renderer) {
    baseCompile.call(this, shader, renderer);
    applyBakedAmbient(shader);
  };
  material.customProgramCacheKey = function customProgramCacheKey() {
    return `${baseKey.call(this)}:env-occ`;
  };
  return material;
}

/**
 * @param {() => any} getCtx
 */
export function createMaterialAccess(getCtx) {
  /** @type {Map<string, THREE.Material>} materials this module owns */
  const owned = new Map();
  /** @type {Array<{clone: any, source: any}>} finish clones and the library material they mirror */
  const mirrors = [];
  const lib = () => getCtx()?.materials || null;
  const report = (source, err) => getCtx()?.debug?.reportError?.(source, err);

  function own(key, make) {
    let m = owned.get(key);
    if (!m) owned.set(key, (m = make()));
    return m;
  }

  /**
   * World-space surface tinted by the vertex colour (static world AND props).
   * Geometry must carry position, normal, uv, color and bake.
   */
  function surface(id, o = {}) {
    const m = lib();
    if (m) {
      try {
        const opts = { vertexColors: true, world: true };
        if (o.sway) opts.sway = true;
        if (o.doubleSided) opts.side = THREE.DoubleSide;
        const mat = m.getMaterial(id, opts);
        if (mat) return mat;
      } catch (err) {
        report('environment: materials.getMaterial', err);
      }
    }
    const [roughness, metalness] = FALLBACK_SURFACE[id] || [0.9, 0];
    return own(`fb:s:${id}:${o.doubleSided ? 'd' : ''}`, () => {
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness, side: o.doubleSided ? THREE.DoubleSide : THREE.FrontSide });
      if (id === 'glass') {
        mat.transparent = true;
        mat.opacity = 0.3;
        mat.depthWrite = false;
      }
      mat.name = `fallback:${id}`;
      return withBakedAmbient(mat);
    });
  }

  function libraryFinish(id, o) {
    const m = lib();
    if (!m) return null;
    try {
      const opts = {};
      if (o.tint !== undefined && o.tint !== null) opts.tint = o.tint;
      if (o.wear !== undefined) opts.wear = o.wear;
      if (o.roughness !== undefined) opts.roughness = o.roughness;
      if (o.intensity !== undefined) opts.intensity = o.intensity;
      if (o.sway) opts.sway = true;
      return m.getFinish(id, opts) || null;
    } catch (err) {
      report('environment: materials.getFinish', err);
      return null;
    }
  }

  function fallbackFinish(id, o, baked) {
    const vertexTint = o.tint === null || o.tint === undefined;
    const [roughness, metalness] = FALLBACK_FINISH[id] || [0.6, 0];
    return own(`fb:f:${id}:${vertexTint ? 'vc' : o.tint}:${o.roughness ?? ''}:${baked ? 'b' : ''}`, () => {
      const mat = new THREE.MeshStandardMaterial({ vertexColors: vertexTint && baked, roughness: o.roughness ?? roughness, metalness });
      if (!vertexTint) mat.color.setHex(o.tint);
      else if (!baked) mat.color.setHex(0x303030);
      if (id === 'foliage') {
        mat.side = THREE.DoubleSide;
        mat.alphaTest = 0.5;
      }
      mat.name = `fallback:finish:${id}`;
      return baked ? withBakedAmbient(mat) : mat;
    });
  }

  /** A shared finish exactly as the library hands it out (cables, fixtures: geometry without bake). */
  function finish(id, o = {}) {
    return libraryFinish(id, o) || fallbackFinish(id, o, false);
  }

  /**
   * A finish for prop geometry: reads bake.x, and with `tint` null is tinted
   * by the vertex colour (one material for any number of colours). The library
   * offers neither, so this is the environment's own clone of the library
   * material (same textures and shader extension).
   */
  function propFinish(id, o = {}) {
    const vertexTint = o.tint === null || o.tint === undefined;
    const base = libraryFinish(id, { ...o, tint: vertexTint ? 0xffffff : o.tint });
    if (!base) return fallbackFinish(id, o, true);
    return own(`pf:${id}:${vertexTint ? 'vc' : o.tint}:${o.wear ?? ''}:${o.roughness ?? ''}:${o.sway ? 1 : 0}`, () => {
      const clone = base.clone();
      clone.vertexColors = vertexTint;
      clone.name = `${base.name}:prop`;
      mirrors.push({ clone, source: base });
      return withBakedAmbient(clone);
    });
  }

  function emissive(color, intensity = 2) {
    return (
      libraryFinish('emissive', { tint: color, intensity }) ||
      own(`fb:e:${color}:${intensity}`, () => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: intensity, roughness: 1 }))
    );
  }

  return {
    surface,
    finish,
    propFinish,
    emissive,
    /** Keep a material the environment built itself; disposed with the module. */
    own,
    /**
     * The same material for instanced props. three keys a program on instancing, so one material
     * drawn by instanced props and by plain meshes (the static world, merged props) switched
     * program at every change between them, every frame: getProgram -> getParameters each time,
     * 2.7 ms of CPU a frame and 120 KB of garbage in a bot match on drydock (docs/PERF-GPU.md).
     * One clone per material keeps each on its own program; three shares the program itself (same
     * key), so nothing compiles twice. Mirrored like the finish clones (sync() after a warmup).
     */
    instanced(material) {
      if (!material) return material;
      return own(`inst:${material.uuid}`, () => {
        const clone = material.clone();
        clone.name = material.name;
        // Hooks set on the instance (withBakedAmbient, glass) are not part of clone().
        for (const hook of ['onBeforeCompile', 'customProgramCacheKey']) {
          if (Object.prototype.hasOwnProperty.call(material, hook)) clone[hook] = material[hook];
        }
        mirrors.push({ clone, source: material });
        return clone;
      });
    },
    /** Resolve a prop slot descriptor (props/toolkit.js). */
    resolve(desc) {
      switch (desc.kind) {
        case 'surface':
          return surface(desc.id, { sway: desc.sway, doubleSided: desc.doubleSided });
        case 'glass':
          return surface('glass', {});
        case 'finish':
          return propFinish(desc.id, { tint: desc.tint, wear: desc.wear, roughness: desc.roughness, sway: desc.sway });
        case 'emissive':
          return emissive(desc.color, desc.intensity);
        case 'custom':
          return own(`custom:${desc.material.uuid}`, () => desc.material);
        default:
          return surface('concrete', {});
      }
    },
    /** Id for ctx.materials.warmup() that a slot descriptor will need, or null. */
    warmId(desc) {
      if (desc.kind === 'surface') return desc.id;
      if (desc.kind === 'glass') return 'glass';
      if (desc.kind === 'finish') return `finish:${desc.id}`;
      return null;
    },
    tileSize(id) {
      try {
        const t = lib()?.getTileSize?.(id);
        if (t > 0) return t;
      } catch {
        // fall through to the default
      }
      return 2;
    },
    /** After a warmup the library may have swapped its textures: point the clones at the current ones. */
    sync() {
      for (const { clone, source } of mirrors) {
        for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
          if (clone[slot] !== source[slot]) {
            clone[slot] = source[slot];
            clone.needsUpdate = true;
          }
        }
      }
    },
    dispose() {
      for (const mat of owned.values()) mat.dispose();
      owned.clear();
      mirrors.length = 0;
    },
  };
}
