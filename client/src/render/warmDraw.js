// The warm draw (CONTRACT 7.1, 9.4): an object drawn once, ahead, into a tiny target under a scene's
// lights, so the frame that first shows it builds nothing on the GPU. three draws it directly
// (renderer.renderBufferDirect, from the light scene's onAfterRender, so the object stays where it is
// in its own scene). A direct draw never puts the object's vertex buffers on the GPU: only a draw
// three projects does (its objects.update). And the vertex-array state the direct draw builds for the
// geometry and program, without the buffers it could not find, is kept and used by every later draw of
// that geometry with that program. Drawn ahead with nothing uploaded, a geometry shared by many
// objects drew nothing for all of them, for the rest of the session: the soldiers' bodies of one
// level of detail, a held gun floating where each should be (2026-11-22). So each warm draw projects
// a stand-in first, in the same render: the object's geometry (and an instanced mesh's instance
// attributes) on a material three never draws. Its buffers go up; the stand-in draws nothing, makes
// no program and is taken out of the light scene again.

import * as THREE from 'three';

const noop = () => {};

/** Never drawn: three projects the stand-in (and uploads its buffers) but puts nothing in its draw list. */
const NEVER_DRAWN = new THREE.MeshBasicMaterial({ visible: false });
NEVER_DRAWN.name = 'warm-upload';

/**
 * The stand-in that uploads `o`'s buffers when three projects it: its geometry, and the instance
 * attributes of an instanced mesh (three uploads those only for an instanced mesh it projects).
 * @param {any} o
 */
export function uploadStandIn(o) {
  let standIn;
  if (o.isInstancedMesh) {
    standIn = new THREE.InstancedMesh(o.geometry, NEVER_DRAWN, 0);
    standIn.instanceMatrix = o.instanceMatrix;
    standIn.instanceColor = o.instanceColor;
  } else standIn = new THREE.Mesh(o.geometry, NEVER_DRAWN);
  standIn.name = 'warm-upload';
  // Projected wherever the camera looks, whatever its layers.
  standIn.frustumCulled = false;
  standIn.layers.enableAll();
  standIn.castShadow = false;
  standIn.receiveShadow = false;
  return standIn;
}

/**
 * Draw `o` once with `material` into the renderer's current target, under `lightScene`'s lights,
 * its buffers uploaded first (above). The light scene is left as it was.
 * @param {THREE.WebGLRenderer} renderer
 * @param {any} o a mesh, line, points or sprite (its own scene keeps it)
 * @param {THREE.Material} material
 * @param {THREE.Scene} lightScene
 * @param {THREE.Camera} cam
 */
export function drawAhead(renderer, o, material, lightScene, cam) {
  const standIn = uploadStandIn(o);
  lightScene.add(standIn);
  lightScene.onAfterRender = (r, s, c) => {
    o.modelViewMatrix.multiplyMatrices(c.matrixWorldInverse, o.matrixWorld);
    o.normalMatrix.getNormalMatrix(o.modelViewMatrix);
    r.renderBufferDirect(c, s, o.geometry, material, o, null);
  };
  try {
    renderer.render(lightScene, cam);
  } finally {
    lightScene.onAfterRender = noop;
    lightScene.remove(standIn);
  }
}

/** The textures a material draws with: its own slots, and a library material's uniforms (blUniforms). */
function texturesOf(material) {
  const out = new Set();
  for (const key of Object.keys(material)) {
    const v = material[key];
    if (v && v.isTexture) out.add(v);
  }
  for (const uniforms of [material.uniforms, material.blUniforms]) {
    if (!uniforms) continue;
    for (const key of Object.keys(uniforms)) {
      const v = uniforms[key]?.value;
      if (v && v.isTexture) out.add(v);
    }
  }
  return out;
}

/**
 * Upload what `objects` draw with, behind the frame, and draw nothing: their vertex buffers (and an
 * instanced mesh's instance attributes) through stand-ins three projects in one render of `lightScene`
 * (drawAhead's, which draw nothing and are taken out again), and their materials' textures
 * (renderer.initTexture). The frame that first draws them then uploads nothing (home-smooth: the
 * backdrop's first warm frame uploaded the whole world in one frame). Into the renderer's current target.
 * @param {THREE.WebGLRenderer} renderer @param {any[]} objects @param {THREE.Scene} lightScene @param {THREE.Camera} cam
 */
export function uploadAhead(renderer, objects, lightScene, cam) {
  const standIns = [];
  const textures = new Set();
  for (const o of objects) {
    if (!o.geometry) continue;
    standIns.push(uploadStandIn(o));
    for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) for (const t of texturesOf(m)) textures.add(t);
  }
  if (standIns.length > 0) {
    lightScene.add(...standIns);
    try {
      renderer.render(lightScene, cam);
    } finally {
      lightScene.remove(...standIns);
    }
  }
  for (const t of textures) renderer.initTexture(t);
}

/**
 * Program-queue units (they make no program) that put `root`'s objects' buffers and textures on the GPU a
 * few at a time: meshes, points and lines grouped up to `maxBytes` of vertex data (a larger one alone),
 * each unit handing those of its objects that are still `live` to `upload` and noting them in `uploaded`
 * (no unit again). Objects already noted get none; an upload that returns false notes nothing (a lost context).
 * @param {THREE.Object3D} root
 * @param {{uploaded: WeakSet<any>, maxBytes: number, live: (o: any) => boolean, upload: (objects: any[]) => boolean|void}} opts
 * @returns {Array<() => any[]>}
 */
export function uploadUnits(root, { uploaded, maxBytes, live, upload }) {
  const units = [];
  let chunk = [];
  let bytes = 0;
  const flush = () => {
    if (chunk.length === 0) return;
    const objects = chunk;
    chunk = [];
    bytes = 0;
    units.push(() => {
      const now = objects.filter(live);
      if (now.length > 0 && upload(now) !== false) for (const o of now) uploaded.add(o);
      return [];
    });
  };
  root.traverse((o) => {
    if (!(o.isMesh || o.isPoints || o.isLine) || !o.geometry || uploaded.has(o)) return;
    let size = o.geometry.index?.array?.byteLength || 0;
    for (const a of Object.values(o.geometry.attributes)) size += a.array?.byteLength || 0;
    if (o.isInstancedMesh) size += o.instanceMatrix.array.byteLength;
    if (chunk.length > 0 && bytes + size > maxBytes) flush();
    chunk.push(o);
    bytes += size;
  });
  flush();
  return units;
}
