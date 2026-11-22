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
