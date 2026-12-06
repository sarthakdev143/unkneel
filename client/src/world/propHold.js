// The second half of the collision fit: does a collision box hold what it claims?
//
// CONTRACT 9.7 step 3 measures three things about a prop: the decal faces, the solid
// parts inside the boxes, and the faces that stand in open air. This file measures the
// fourth: whether every collision box holds the geometry drawn inside it. A box is a
// promise - "here is the solid" - and a box that reaches where nothing is drawn is an
// invisible wall: a bullet stops in the air where the player sees nothing (the owner,
// 2026-12-07: "there are bugs where invisible edges of objects block the bullet").
//
// The measure has no false positives on the props that used to cry wolf: a round prop in
// a square box stands 1 cm outside its cylinder, a lattice leg's box is its leg, cloth
// and thin structures are measured by what they really hold. Only a box that reaches
// past the geometry it holds, by more than the tolerance, is a finding.
//
// Pure arithmetic on the model's typed arrays: no three.js, no DOM.

/** How far a box may stand beyond the geometry it holds, metres. */
const HOLD_TOLERANCE = 0.08;
/** A face that touches the geometry counts as touching (the plates are drawn a hair off the grid). */
const HOLD_EPS = 1e-6;

/**
 * The triangles of the model's solid parts: no emissive glow, no glass, and no vertex the
 * builder declared non-solid (kit.nonSolid: cloth, dressing, the lamp arm). A swaying part is
 * solid - a tree's branches are drawn moving and stop a bullet - so it counts here.
 * @param {import('./props/toolkit.js').PropModel} model
 */
function solidTriangles(model) {
  const tris = [];
  for (const part of model.parts) {
    if (part.desc.kind === 'emissive' || part.desc.kind === 'glass') continue;
    const P = part.mesh.position;
    const I = part.mesh.index;
    const loose = part.loose;
    for (let i = 0; i < part.mesh.indexCount; i += 3) {
      const a = I[i] * 3;
      const b = I[i + 1] * 3;
      const c = I[i + 2] * 3;
      if (loose && (loose[I[i]] || loose[I[i + 1]] || loose[I[i + 2]])) continue;
      tris.push([
        P[a], P[a + 1], P[a + 2],
        P[b], P[b + 1], P[b + 2],
        P[c], P[c + 1], P[c + 2],
      ]);
    }
  }
  return tris;
}

/**
 * What each collision box holds: the triangles drawn inside it, the bounds they reach, and
 * how far the box stands past them. A box that stands on the ground is not asked about its
 * underside: nothing is seen or hit there (the same rule the open-air measure uses).
 * @param {import('../../../shared/types.js').PropDef} def
 * @param {import('./props/toolkit.js').PropModel} model
 * @returns {{ok: boolean, problems: string[], boxes: Array<{box: number, triangles: number,
 *   over: number[], held: {min: number[], max: number[]}|null}>}}
 */
export function measureHold(def, model) {
  const problems = [];
  const boxes = [];
  const list = def.boxes || [];
  if (!def.collide || list.length === 0) return { ok: true, problems, boxes };
  const tris = solidTriangles(model);
  const AXES = ['x', 'y', 'z'];
  list.forEach((b, bi) => {
    // A clip is an invisible movement volume by design (13.5) and glass is drawn but is
    // not part of the solid geometry: neither is a box that holds nothing.
    if (b.clip || b.surface === 'glass') return;
    const held = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    let count = 0;
    for (const t of tris) {
      const lo = [Math.min(t[0], t[3], t[6]), Math.min(t[1], t[4], t[7]), Math.min(t[2], t[5], t[8])];
      const hi = [Math.max(t[0], t[3], t[6]), Math.max(t[1], t[4], t[7]), Math.max(t[2], t[5], t[8])];
      let inside = true;
      for (let a = 0; a < 3; a++) {
        if (hi[a] < b.min[a] - HOLD_EPS || lo[a] > b.max[a] + HOLD_EPS) { inside = false; break; }
      }
      if (!inside) continue;
      count++;
      for (let a = 0; a < 3; a++) {
        if (lo[a] < held.min[a]) held.min[a] = lo[a];
        if (hi[a] > held.max[a]) held.max[a] = hi[a];
      }
    }
    const empty = count === 0;
    const over = [0, 0, 0];
    if (!empty) {
      const low = [];
      const high = [];
      for (let a = 0; a < 3; a++) {
        low[a] = held.min[a] - b.min[a];
        high[a] = b.max[a] - held.max[a];
      }
      // The underside of a box standing on the ground is never seen or hit: the ground under it
      // is not the geometry's fault (a vehicle's wheels are decoration, its body starts higher).
      const ground = b.min[1] <= 0.02;
      over[0] = Math.max(low[0], high[0]);
      over[1] = Math.max(ground ? -Infinity : low[1], high[1]);
      over[2] = Math.max(low[2], high[2]);
    }
    boxes.push({ box: bi, triangles: count, over, held: empty ? null : held });
    if (empty) {
      problems.push(`box ${bi} holds nothing: ${fmt(b)}`);
    } else {
      const worst = over.indexOf(Math.max(...over));
      if (over[worst] > HOLD_TOLERANCE) {
        problems.push(`box ${bi} stands ${(over[worst] * 100).toFixed(1)} cm past the geometry it holds, on the ${AXES[worst]} side: ${fmt(b)}`);
      }
    }
  });
  return { ok: problems.length === 0, problems, boxes };
}

/** @param {{min: number[], max: number[]}} b */
function fmt(b) {
  return `${b.min.map((v) => v.toFixed(2)).join(',')} .. ${b.max.map((v) => v.toFixed(2)).join(',')}`;
}
