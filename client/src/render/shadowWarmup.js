// Shadow-pass programs compiled ahead of first sight (CONTRACT 9.4 precompile).
//
// three builds a shadow caster's depth program the first time the sun's shadow map draws it,
// synchronously, inside a frame: a soldier stepping onto the lobby stage, or the first enemy of
// a match, used to cost a 100-200 ms frame on integrated graphics. renderer.compileAsync only
// knows the colour pass. So precompile also compiles stand-ins that ask three for exactly the
// shadow pass's program: the caster's own geometry, skeleton and instancing, drawn with a depth
// material dressed the way WebGLShadowMap.getDepthMaterial dresses its own for that material
// (PCF: the side flipped, unless the material sets shadowSide; its maps, alpha test,
// displacement and clipping, which change the program). The caller compiles them against the
// world with its fog taken off (the shadow pass draws with an empty scene: no fog) and its lights
// on (they are in every program's key).

import * as THREE from 'three';

/** WebGLShadowMap's side for PCF / basic shadow maps: a front-faced material casts from its back faces. */
const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };

function depthSide(material) {
  return material.shadowSide !== null && material.shadowSide !== undefined ? material.shadowSide : SHADOW_SIDE[material.side];
}

/** Dress a depth material for `material` as getDepthMaterial does (the fields that reach the program). */
function dress(depth, material) {
  depth.visible = material.visible;
  depth.wireframe = material.wireframe;
  depth.side = depthSide(material);
  depth.alphaMap = material.alphaMap;
  depth.alphaTest = material.alphaToCoverage === true ? 0.5 : material.alphaTest;
  depth.map = material.map;
  depth.clipShadows = material.clipShadows;
  depth.clippingPlanes = material.clippingPlanes;
  depth.clipIntersection = material.clipIntersection;
  depth.displacementMap = material.displacementMap;
  depth.displacementScale = material.displacementScale;
  depth.displacementBias = material.displacementBias;
  return depth;
}

/** What makes two depth materials compile the same programs. */
function keyOf(material) {
  const ch = (t) => (t ? t.channel : -1);
  return [
    depthSide(material),
    ch(material.map),
    ch(material.alphaMap),
    material.alphaToCoverage === true ? 0.5 : material.alphaTest,
    material.displacementMap && material.displacementScale !== 0 ? 1 : 0,
    material.wireframe ? 1 : 0,
    material.clipShadows && Array.isArray(material.clippingPlanes) ? material.clippingPlanes.length : 0,
  ].join('|');
}

/**
 * Stand-ins for every shadow caster under `root` (hidden ones too: they may be shown later),
 * in a group for renderer.compileAsync. Depth materials come from `cache` (kept by the caller for
 * as long as the programs should live: a disposed material releases its programs).
 * @param {THREE.Object3D} root
 * @param {Map<string, THREE.MeshDepthMaterial>} cache
 * @returns {THREE.Group}
 */
export function shadowCasterProxies(root, cache) {
  const group = new THREE.Group();
  root.traverse((o) => {
    if (!o.isMesh || !o.castShadow || !o.material || Array.isArray(o.material)) return;
    const material = o.material;
    let depth;
    if (o.customDepthMaterial) {
      depth = dress(o.customDepthMaterial, material);
    } else {
      const key = keyOf(material);
      depth = cache.get(key);
      if (!depth) {
        depth = new THREE.MeshDepthMaterial();
        depth.name = 'engine-shadow-warmup';
        cache.set(key, depth);
      }
      dress(depth, material);
    }
    let proxy;
    if (o.isSkinnedMesh) {
      proxy = new THREE.SkinnedMesh(o.geometry, depth);
      proxy.bindMode = o.bindMode;
      proxy.bind(o.skeleton, o.bindMatrix);
    } else if (o.isInstancedMesh) {
      proxy = new THREE.InstancedMesh(o.geometry, depth, 1);
      proxy.instanceColor = o.instanceColor;
    } else {
      proxy = new THREE.Mesh(o.geometry, depth);
    }
    proxy.frustumCulled = false;
    proxy.name = 'engine-shadow-warmup';
    group.add(proxy);
  });
  return group;
}
