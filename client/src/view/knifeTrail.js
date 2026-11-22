// The knife's smear (CONTRACT 9.8): the sweep of the blade through the air,
// drawn only while a slash or a stab is cutting. The cut is one or two drawn
// frames, so this is what makes its arc readable: a ribbon between two points
// of the blade (the point and a point near the guard, most of the blade) at the
// last TRAIL_POINTS samples, stored at least SAMPLE_GAP apart (the newest one
// follows the blade), so it covers the same TRAIL_FADE seconds at any refresh
// rate. Between samples the ribbon follows a Catmull-Rom curve (SUB pieces per
// gap), so a fast cut leaves an arc, not a polygon. Brightest along the edge
// the point travels, a share of that toward the guard, it fades to nothing
// along its length and with age. Additive: it lightens what is behind it,
// never paints over it, and needs no screen pass and no new shader (the same
// basic vertex-colour material it always had). One mesh, one draw call; every
// buffer is made here once and only written afterwards.

import * as THREE from 'three';

export const TRAIL_POINTS = 12;
/** Seconds a sample of the trail lives. */
export const TRAIL_FADE = 0.1;
/** Seconds between two stored samples. */
const SAMPLE_GAP = 0.01;
/** Pieces of ribbon drawn between two samples. */
const SUB = 4;
/** Linear colour at full strength along the point's path: a cool steel sheen (it is added to the picture). */
const GLINT = [0.32, 0.35, 0.4];
/** The smear toward the guard: this share of the point's light. */
export const SMEAR_INNER = 0.3;
const MAX_RINGS = (TRAIL_POINTS - 1) * SUB + 1;

/** Uniform Catmull-Rom weight of p0..p3 at u, written into w. */
function crWeights(w, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  w[0] = -0.5 * u3 + u2 - 0.5 * u;
  w[1] = 1.5 * u3 - 2.5 * u2 + 1;
  w[2] = -1.5 * u3 + 2 * u2 + 0.5 * u;
  w[3] = 0.5 * u3 - 0.5 * u2;
}

/**
 * @param {THREE.Object3D} parent the space the samples are given in (the rig: camera space)
 */
export function createKnifeTrail(parent) {
  // Stored samples (a ring) and the live one that follows the blade between two of them.
  const tips = new Float32Array(TRAIL_POINTS * 3);
  const inners = new Float32Array(TRAIL_POINTS * 3);
  const times = new Float64Array(TRAIL_POINTS);
  const STORE = TRAIL_POINTS - 1;
  let head = -1;
  let stored = 0;
  let appendedAt = -Infinity;
  let live = false;
  const LIVE = STORE; // slot of the live sample in the arrays
  /** The drawn samples of this frame, newest first, as slots of the arrays. */
  const order = new Int8Array(TRAIL_POINTS);
  const life = new Float32Array(TRAIL_POINTS);
  const w = new Float32Array(4);

  const positions = new Float32Array(MAX_RINGS * 2 * 3);
  const colors = new Float32Array(MAX_RINGS * 2 * 3);
  // Quads between consecutive rings: vertex 2i is on the point's path, 2i+1 on the inner edge.
  const index = new Uint16Array((MAX_RINGS - 1) * 6);
  for (let i = 0; i < MAX_RINGS - 1; i++) {
    const a = 2 * i;
    index.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6);
  }
  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('color', colAttr);
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.setDrawRange(0, 0);
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    // A transparent double-sided material is otherwise drawn in two passes (back, then front),
    // each re-resolving its program: one pass is enough for an additive ribbon.
    forceSinglePass: true,
    fog: false,
  });
  material.name = 'viewmodel:knife-trail';
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'viewmodel-knife-trail';
  // Its bounds change every frame and it is always in front of the eye.
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.visible = false;
  parent.add(mesh);

  /** How many samples the last update drew, and the seconds they cover. */
  let count = 0;
  let span = 0;

  function write(slot, tip, inner, t) {
    const o = slot * 3;
    tips[o] = tip.x;
    tips[o + 1] = tip.y;
    tips[o + 2] = tip.z;
    inners[o] = inner.x;
    inners[o + 1] = inner.y;
    inners[o + 2] = inner.z;
    times[slot] = t;
  }

  function hide() {
    mesh.visible = false;
    geometry.setDrawRange(0, 0);
  }

  return {
    mesh,
    /** Samples drawn by the last update (at most TRAIL_POINTS). */
    get count() {
      return count;
    },
    /** Seconds from the newest drawn sample to the oldest. */
    get span() {
      return span;
    },
    /**
     * A sample of the blade at time `t` (seconds, the view's animation clock): its point and a
     * point of the blade a little way in, both in the parent's space. One less than SAMPLE_GAP
     * after the last stored sample only moves the live end of the ribbon.
     * @param {THREE.Vector3} tip @param {number} t @param {THREE.Vector3} inner
     */
    push(tip, t, inner) {
      if (stored === 0 || t - appendedAt >= SAMPLE_GAP) {
        head = (head + 1) % STORE;
        if (stored < STORE) stored++;
        appendedAt = t;
        write(head, tip, inner, t);
        live = false;
      } else {
        write(LIVE, tip, inner, t);
        live = true;
      }
    },
    /** Rebuild the ribbon as of time `t`: samples older than TRAIL_FADE are gone. */
    update(t) {
      count = 0;
      span = 0;
      if (live && stored > 0 && times[LIVE] > times[head] && t - times[LIVE] <= TRAIL_FADE) {
        order[count] = LIVE;
        life[count++] = 1 - Math.max(0, t - times[LIVE]) / TRAIL_FADE;
      }
      let kept = 0;
      for (let k = 0; k < stored; k++) {
        const slot = (head - k + STORE) % STORE;
        const age = t - times[slot];
        if (age > TRAIL_FADE) break;
        order[count] = slot;
        life[count++] = 1 - Math.max(0, age) / TRAIL_FADE;
        span = Math.max(span, age);
        kept++;
      }
      // What has faded is forgotten.
      stored = kept;
      if (stored === 0) {
        head = -1;
        appendedAt = -Infinity;
        live = false;
      }
      if (count < 2) {
        hide();
        return;
      }
      // Rings along a Catmull-Rom through the samples (end neighbours repeated).
      let ring = 0;
      for (let s = 0; s < count - 1; s++) {
        const p0 = order[Math.max(0, s - 1)] * 3;
        const p1 = order[s] * 3;
        const p2 = order[s + 1] * 3;
        const p3 = order[Math.min(count - 1, s + 2)] * 3;
        const last = s === count - 2;
        for (let j = 0; j < SUB + (last ? 1 : 0); j++) {
          const u = j / SUB;
          crWeights(w, u);
          // Bright at the blade, gone at the tail; the ribbon also narrows toward the tail.
          const lf = life[s] + (life[s + 1] - life[s]) * u;
          const glow = last && j === SUB ? 0 : lf * lf;
          const width = 0.35 + 0.65 * lf;
          const v = ring * 6;
          for (let c = 0; c < 3; c++) {
            const tp = w[0] * tips[p0 + c] + w[1] * tips[p1 + c] + w[2] * tips[p2 + c] + w[3] * tips[p3 + c];
            const ip = w[0] * inners[p0 + c] + w[1] * inners[p1 + c] + w[2] * inners[p2 + c] + w[3] * inners[p3 + c];
            positions[v + c] = tp;
            positions[v + 3 + c] = tp + (ip - tp) * width;
            colors[v + c] = GLINT[c] * glow;
            colors[v + 3 + c] = GLINT[c] * glow * SMEAR_INNER;
          }
          ring++;
        }
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      geometry.setDrawRange(0, (ring - 1) * 6);
      mesh.visible = true;
    },
    /** Forget every sample (a new life, the knife put away). */
    clear() {
      head = -1;
      stored = 0;
      live = false;
      count = 0;
      span = 0;
      appendedAt = -Infinity;
      hide();
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
