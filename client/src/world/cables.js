// Hanging wires (MapDef.cables): a catenary between two points with the given
// sag at mid span, drawn as a slim tube and swayed by the wind (the `sway`
// attribute: 0 at the fixings, largest where the wire hangs lowest). All cables
// of a map are one mesh.

import * as THREE from 'three';
import { MeshBuilder } from './meshBuilder.js';
import { hexToLinear } from './util.js';

/** A wire is 2 - 4 cm thick and hangs metres overhead: a three-sided tube with smooth normals reads as round. */
const SIDES = 3;
const CABLE_COLOR = 0x1b1b1c;

/**
 * Height of a catenary below the chord at parameter t (0..1), scaled so the
 * middle hangs `sag` below it.
 */
function droop(t, sag, span) {
  if (sag <= 1e-4) return 0;
  // y = a cosh(x / a): choose a from the sag-to-span ratio (a parabola is indistinguishable for slack wires).
  const a = Math.max(0.05, (span * span) / (8 * sag));
  const x = (t - 0.5) * span;
  const mid = a * (Math.cosh(span / (2 * a)) - 1);
  return (sag * (mid - a * (Math.cosh(x / a) - 1))) / (mid || 1);
}

/**
 * @param {import('../../../shared/types.js').MapDef} mapDef
 * @param {ReturnType<import('./materialAccess.js').createMaterialAccess>} access
 * @param {ReturnType<import('./util.js').createSlicer>|null} [slicer] yields between cables
 * @returns {Promise<null | {objects: THREE.Object3D[], geometries: THREE.BufferGeometry[]}>} null when there is nothing to build or the build was cancelled
 */
export async function buildCables(mapDef, access, slicer = null) {
  if (!mapDef.cables || mapDef.cables.length === 0) return null;
  const mb = new MeshBuilder({ color: 3, sway: true }, 1024);
  const col = hexToLinear(CABLE_COLOR, [0, 0, 0]);
  const p = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const prev = new THREE.Vector3();
  const next = new THREE.Vector3();
  for (const cable of mapDef.cables) {
    const [ax, ay, az] = cable.a;
    const [bx, by, bz] = cable.b;
    const span = Math.hypot(bx - ax, by - ay, bz - az);
    if (span < 0.05) continue;
    const radius = Math.max(0.008, (cable.thickness || 0.03) / 2);
    const segments = Math.max(6, Math.min(28, Math.round(span / 1.1) + Math.round(cable.sag * 4)));
    const point = (t, out) => out.set(ax + (bx - ax) * t, ay + (by - ay) * t - droop(t, cable.sag, span), az + (bz - az) * t);
    const rows = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      point(t, p);
      point(Math.max(0, t - 0.01), prev);
      point(Math.min(1, t + 0.01), next);
      tangent.subVectors(next, prev).normalize();
      side.set(tangent.z, 0, -tangent.x);
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
      side.normalize();
      up.crossVectors(side, tangent).normalize();
      // Free to swing in the middle, pinned at both ends; a slack wire moves more than a taut one.
      const weight = Math.sin(Math.PI * t) * Math.min(1.6, 0.25 + cable.sag * 1.1);
      const row = [];
      for (let k = 0; k < SIDES; k++) {
        const ang = (k / SIDES) * Math.PI * 2;
        const nx = side.x * Math.cos(ang) + up.x * Math.sin(ang);
        const ny = side.y * Math.cos(ang) + up.y * Math.sin(ang);
        const nz = side.z * Math.cos(ang) + up.z * Math.sin(ang);
        const v = mb.vertex(p.x + nx * radius, p.y + ny * radius, p.z + nz * radius, nx, ny, nz);
        mb.setColor(v, col[0], col[1], col[2]);
        mb.setSway(v, weight);
        row.push(v);
      }
      rows.push(row);
    }
    for (let i = 0; i < segments; i++) {
      for (let k = 0; k < SIDES; k++) {
        const j = (k + 1) % SIDES;
        mb.quad(rows[i][k], rows[i + 1][k], rows[i + 1][j], rows[i][j]);
      }
    }
    if (slicer && slicer.due() && (await slicer.pause())) return null;
  }
  const geometry = mb.build();
  if (!geometry) return null;
  // Sway moves vertices far outside the rest bounds of a thin mesh: pad the sphere instead of disabling culling.
  if (geometry.boundingSphere) geometry.boundingSphere.radius += 1.5;
  const mesh = new THREE.Mesh(geometry, access.finish('rubber', { tint: CABLE_COLOR, sway: true }));
  mesh.name = 'cables';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = false;
  return { objects: [mesh], geometries: [geometry] };
}
