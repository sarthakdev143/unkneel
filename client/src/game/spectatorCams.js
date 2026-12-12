// Multi-camera spectator director rig: first-person follow, third-person orbit, free-cam, and objective cam.
// Pure logic (no DOM/three.js): unit-tested under Node.

import { clamp } from '../../../shared/math.js';
import { RAY } from '../../../shared/constants.js';
import { createRayHit } from '../../../shared/sim/world.js';

export const SPECTATOR_MODES = Object.freeze(['first', 'orbit', 'free', 'objective']);
const ORBIT_DIST = 4.2;
const ORBIT_HEIGHT = 1.9;
const FREE_SPEED = 14;
const _hit = createRayHit();

export function createSpectatorCams() {
  let modeIndex = 0;
  let orbitAngle = Math.PI;
  const free = { x: 0, y: 6, z: 0, yaw: 0, pitch: -0.25 };

  return {
    getMode: () => SPECTATOR_MODES[modeIndex],
    setMode(mode) {
      const idx = SPECTATOR_MODES.indexOf(mode);
      if (idx >= 0) modeIndex = idx;
      return SPECTATOR_MODES[modeIndex];
    },
    cycleMode() {
      modeIndex = (modeIndex + 1) % SPECTATOR_MODES.length;
      return SPECTATOR_MODES[modeIndex];
    },
    rotateOrbit(delta) {
      orbitAngle += delta;
    },
    seedFree(x, y, z, yaw = 0, pitch = -0.25) {
      free.x = x; free.y = y; free.z = z; free.yaw = yaw; free.pitch = pitch;
    },
    stepFree(dt, forward, right, up, yaw, pitch, speedMult = 1) {
      free.yaw = yaw;
      free.pitch = clamp(pitch, -1.45, 1.45);
      const speed = FREE_SPEED * speedMult * dt;
      const sy = Math.sin(free.yaw);
      const cy = Math.cos(free.yaw);
      free.x += (-sy * forward + cy * right) * speed;
      free.z += (-cy * forward - sy * right) * speed;
      free.y = Math.max(0.5, free.y + up * speed);
    },
    /**
     * Write the active spectator camera pose into `pose`.
     * @param {{x:number,y:number,z:number,yaw:number,pitch:number,roll:number}} pose
     * @param {{target?: any, objective?: {x:number,y:number,z:number}|null, world?: any}} data
     */
    applyPose(pose, { target = null, objective = null, world = null } = {}) {
      const mode = SPECTATOR_MODES[modeIndex];
      pose.roll = 0;

      if (mode === 'first' && target) {
        pose.x = target.x;
        pose.y = target.y;
        pose.z = target.z;
        pose.yaw = target.yaw;
        pose.pitch = target.pitch;
        return true;
      }

      if (mode === 'orbit' && target) {
        const px = target.x;
        const py = (target.feetY ?? target.y - 1.5) + ORBIT_HEIGHT;
        const pz = target.z;
        const yaw = (target.yaw || 0) + orbitAngle;
        const ox = Math.sin(yaw);
        const oz = Math.cos(yaw);
        let reach = ORBIT_DIST;
        if (world && world.raycast(px, py, pz, ox, 0, oz, ORBIT_DIST + 0.3, RAY.OBJECT, _hit)) {
          reach = Math.max(0.8, _hit.t - 0.3);
        }
        pose.x = px + ox * reach;
        pose.y = py + 0.4;
        pose.z = pz + oz * reach;
        pose.yaw = Math.atan2(px - pose.x, pz - pose.z) + Math.PI;
        pose.pitch = -0.2;
        return true;
      }

      if (mode === 'objective' && objective) {
        const ox = objective.x;
        const oy = objective.y || 0;
        const oz = objective.z;
        pose.x = ox + Math.sin(orbitAngle) * 11;
        pose.y = oy + 9.5;
        pose.z = oz + Math.cos(orbitAngle) * 11;
        pose.yaw = Math.atan2(ox - pose.x, oz - pose.z) + Math.PI;
        pose.pitch = -0.68;
        return true;
      }

      pose.x = free.x;
      pose.y = free.y;
      pose.z = free.z;
      pose.yaw = free.yaw;
      pose.pitch = free.pitch;
      return true;
    },
  };
}
