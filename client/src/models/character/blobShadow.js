// Blob contact shadows (CONTRACT 9.4, Tier 2.5b): one soft dark disc under every character
// rig, so feet stay grounded indoors, beyond the sun rig's reach and under point lights —
// where the sun shadow map alone leaves figures floating. Shared geometry, material and
// texture for the module's lifetime (never disposed per rig); the alpha is a DataTexture, so
// rigs can be built with no DOM (headless tests, the asset viewer).
import * as THREE from 'three';
import { RENDER_ORDER } from '../../../../shared/constants.js';

let shared = null;

function blobShared() {
  if (shared) return shared;
  const S = 64;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) / S - 0.5;
      const dy = (y + 0.5) / S - 0.5;
      const d = Math.sqrt(dx * dx + dy * dy) * 2; // 0 at centre, 1 at the rim, >1 in corners
      const a = Math.max(0, 1 - d);
      const soft = a * a * (3 - 2 * a);
      const i = (y * S + x) * 4;
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = Math.round(soft * 255);
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.needsUpdate = true;
  const geo = new THREE.CircleGeometry(1, 24);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.34 });
  shared = { geo, mat };
  return shared;
}

/**
 * One soft contact disc of the given radius (metres), lying in the rig root's XZ plane.
 * Parent it to the rig root (which sits at the feet): it then tracks the character, casts
 * nothing into the sun pass, and is hidden/shown with the rig.
 * @param {number} radius
 * @returns {THREE.Mesh}
 */
export function createBlobShadow(radius) {
  const { geo, mat } = blobShared();
  const m = new THREE.Mesh(geo, mat);
  m.name = 'blob-shadow';
  m.scale.set(radius, 1, radius);
  m.position.y = 0.02;
  m.renderOrder = RENDER_ORDER.STATIC_DECAL;
  m.castShadow = false;
  m.receiveShadow = false;
  return m;
}
