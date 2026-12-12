// Pre-allocated 3D grenade trajectory arc & landing ring (zero per-frame allocations).

import * as THREE from 'three';
import { EQUIP_PHASE, EQUIP_KIND } from '../../../shared/constants.js';
import { LETHAL_ID } from '../../../shared/weapons.js';
import { createThrowPreview, predictThrowPath, THROW_PREVIEW_MAX_POINTS } from '../../../shared/sim/throwPreview.js';

export function createThrowArc() {
  const preview = createThrowPreview();
  const group = new THREE.Group();
  group.name = 'throw-arc';
  group.visible = false;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(preview.points, 3));
  geo.setDrawRange(0, 0);
  const lineMat = new THREE.LineBasicMaterial({ color: 0xffda91, transparent: true, opacity: 0.85, depthWrite: false, fog: false });
  const line = new THREE.Line(geo, lineMat);
  line.frustumCulled = false;
  group.add(line);

  const ringGeo = new THREE.RingGeometry(0.18, 0.28, 24);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffda91, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false, fog: false });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.visible = false;
  group.add(ring);

  return {
    object: group,
    update(state, world) {
      const aiming = !!(state && state.alive && world
        && (state.equipPhase === EQUIP_PHASE.COOK || state.equipPhase === EQUIP_PHASE.WINDUP));
      if (!aiming) {
        group.visible = false;
        return;
      }
      const eqId = state.equipKind === EQUIP_KIND.TACTICAL ? state.tactical : LETHAL_ID;
      predictThrowPath(state, state.yaw, state.pitch, world, eqId, preview);
      if (preview.count < 2) {
        group.visible = false;
        return;
      }
      group.visible = true;
      geo.attributes.position.needsUpdate = true;
      geo.setDrawRange(0, preview.count);
      ring.visible = preview.hasLanding;
      if (preview.hasLanding) {
        ring.position.set(preview.landX, preview.landY + 0.04, preview.landZ);
      }
    },
    clear() {
      group.visible = false;
    },
    dispose() {
      group.removeFromParent();
      geo.dispose();
      lineMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
    },
  };
}
