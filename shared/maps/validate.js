// Map validation and hashing. Used by MapBuilder.finish() and by map tests.

import { SOLID, MOVE, MAP_MAX_LIGHTS, MIN_TEAM_SPAWNS, MIN_FFA_SPAWNS, DECAL_KINDS } from '../constants.js';
import { hash2, hash32 } from '../math.js';
import { SURFACES } from '../materials.js';
import { PROPS, yawToQuarter } from '../props.js';

/** @typedef {import('../types.js').MapDef} MapDef */

/** Every value Solid.kind may take. */
export const SOLID_KINDS = Object.freeze(['floor', 'wall', 'roof', 'block', 'step', 'trim', 'barrier', 'prop']);

/** @param {MapDef} def @returns {number} uint32 over everything that affects collision and spawning */
export function computeMapHash(def) {
  let h = hash32(def.solids.length + 1);
  const mix = (v) => {
    h = hash2(h, Math.round(v * 1000) | 0);
  };
  for (const s of def.solids) {
    for (let i = 0; i < 3; i++) {
      mix(s.min[i]);
      mix(s.max[i]);
    }
    h = hash2(h, s.flags);
    h = hash2(h, s.surfaceIndex + 1);
  }
  for (const key of ['alpha', 'bravo', 'ffa']) {
    for (const sp of def.spawns[key]) {
      mix(sp.x);
      mix(sp.y);
      mix(sp.z);
    }
  }
  return h >>> 0;
}

function blocksPlayers(s) {
  return (s.flags & SOLID.PLAYER_PASS) === 0;
}
function pointInSolid(s, x, y, z) {
  return x >= s.min[0] - 1e-4 && x <= s.max[0] + 1e-4 && y >= s.min[1] - 1e-4 && y <= s.max[1] + 1e-4 && z >= s.min[2] - 1e-4 && z <= s.max[2] + 1e-4;
}

/**
 * Check a MapDef. Returns a list of human readable problems (empty = valid).
 * Checks: ids, bounds, every solid (size, surface, sane position), props,
 * decals, light count and no light inside a solid, zones, sites, spawn counts, every spawn inside the bounds,
 * standing on something and clear of solids, and (when `sealed`) that every
 * face of the bounds is covered by player-blocking solids. Sites: at least one
 * is required of a full validation (the objective area 6.10/6.11 needs), and
 * every declared site is a real rectangle inside the bounds. A loose unit-pad
 * validation (spawn minimums or `sealed` given away) may omit sites entirely -
 * a test pad is not a map - but a site it declares is still checked; `requireSites`
 * forces the demand either way.
 * @param {MapDef} def
 * @param {{minTeamSpawns?: number, minFfaSpawns?: number, sealed?: boolean, requireSites?: boolean}} [opts]
 *   defaults: MIN_TEAM_SPAWNS, MIN_FFA_SPAWNS, sealed true, sites required unless loosened
 * @returns {string[]}
 */
export function validateMap(def, opts = {}) {
  const problems = [];
  const minTeam = opts.minTeamSpawns !== undefined ? opts.minTeamSpawns : MIN_TEAM_SPAWNS;
  const minFfa = opts.minFfaSpawns !== undefined ? opts.minFfaSpawns : MIN_FFA_SPAWNS;
  const sealed = opts.sealed !== false;
  if (!def.id || typeof def.id !== 'string') problems.push('id missing');
  if (!def.name || typeof def.name !== 'string') problems.push('name missing');
  const b = def.bounds;
  if (!b || !(b.max[0] > b.min[0] && b.max[1] > b.min[1] && b.max[2] > b.min[2])) {
    problems.push('bounds missing or degenerate');
    return problems;
  }
  def.solids.forEach((s, i) => {
    if (!SURFACES[s.surface]) problems.push(`solid ${i}: unknown surface "${s.surface}"`);
    for (let a = 0; a < 3; a++) {
      if (!(s.max[a] - s.min[a] > 0.001)) problems.push(`solid ${i}: degenerate on axis ${a}`);
      if (s.max[a] < b.min[a] - 12 || s.min[a] > b.max[a] + 12) problems.push(`solid ${i}: far outside the bounds (axis ${a})`);
    }
    if (!SOLID_KINDS.includes(s.kind)) problems.push(`solid ${i}: unknown kind "${s.kind}"`);
  });
  def.props.forEach((p, i) => {
    const pd = PROPS[p.type];
    if (!pd) {
      problems.push(`prop ${i}: unknown type "${p.type}"`);
      return;
    }
    if (!pd.variants.includes(p.variant)) problems.push(`prop ${i} (${p.type}): unknown variant "${p.variant}"`);
    if ((pd.collide || !pd.anyYaw) && yawToQuarter(p.yaw) === null) problems.push(`prop ${i} (${p.type}): yaw must be a multiple of 90 degrees`);
  });
  // Sight blockers: well formed, and each on what draws it (its prop within reach, or exactly its trim).
  (def.sightBlockers || []).forEach((s, i) => {
    const tag = `sight blocker ${i}`;
    for (let a = 0; a < 3; a++) {
      if (!(s.max[a] - s.min[a] > 0.001)) {
        problems.push(`${tag}: degenerate on axis ${a}`);
        return;
      }
    }
    if (s.prop >= 0) {
      const p = def.props[s.prop];
      const pd = p && PROPS[p.type];
      if (!pd) {
        problems.push(`${tag}: no prop ${s.prop}`);
        return;
      }
      if (pd.sight.length === 0) problems.push(`${tag}: prop ${s.prop} (${p.type}) has no sight boxes`);
      // The nearest point of the box is within the prop's size of its origin.
      let d2 = 0;
      const o = [p.x, p.y, p.z];
      for (let a = 0; a < 3; a++) {
        const g = o[a] < s.min[a] ? s.min[a] - o[a] : o[a] > s.max[a] ? o[a] - s.max[a] : 0;
        d2 += g * g;
      }
      const reach2 = pd.size[0] * pd.size[0] + pd.size[1] * pd.size[1] + pd.size[2] * pd.size[2];
      if (d2 > reach2) problems.push(`${tag}: off its prop ${s.prop} (${p.type})`);
    } else if (s.solid >= 0) {
      const t = def.solids[s.solid];
      const same = !!t && t.kind === 'trim' && [0, 1, 2].every((a) => Math.abs(t.min[a] - s.min[a]) < 1e-6 && Math.abs(t.max[a] - s.max[a]) < 1e-6);
      if (!same) problems.push(`${tag}: not on its trim (solid ${s.solid})`);
    } else problems.push(`${tag}: belongs to no prop and no trim`);
  });
  // And the other way: every placed prop that draws concealment carries one blocker per sight box
  // (MapBuilder.finish() makes them; a map that lost some would let bots see through that prop).
  const perProp = new Map();
  for (const s of def.sightBlockers || []) if (s.prop >= 0) perProp.set(s.prop, (perProp.get(s.prop) || 0) + 1);
  def.props.forEach((p, i) => {
    const need = PROPS[p.type]?.sight.length || 0;
    const have = perProp.get(i) || 0;
    if (need > 0 && have !== need) problems.push(`prop ${i} (${p.type}): ${have} of ${need} sight blockers`);
  });
  def.decals.forEach((d, i) => {
    if (!DECAL_KINDS.includes(d.kind)) problems.push(`decal ${i}: unknown kind "${d.kind}"`);
    const n = d.normal;
    if (Math.abs(Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) - 1) > 1e-6) problems.push(`decal ${i}: normal must be an axis-aligned unit vector`);
  });
  if (def.lights.length > MAP_MAX_LIGHTS) problems.push(`too many lights: ${def.lights.length} > ${MAP_MAX_LIGHTS}`);
  def.lights.forEach((l, i) => {
    if (!(l.range > 0) || !(l.intensity >= 0)) problems.push(`light ${i}: bad range / intensity`);
    const hit = Array.isArray(l.pos) && def.solids.find((s) => pointInSolid(s, l.pos[0], l.pos[1], l.pos[2]));
    if (hit) problems.push(`light ${i} (${l.pos.map((v) => Math.round(v * 1000) / 1000).join(', ')}): inside a solid (${hit.kind}, ${hit.surface})`);
  });
  const zoneIds = new Set();
  def.zones.forEach((z, i) => {
    if (!(z.max[0] > z.min[0] && z.max[1] > z.min[1])) problems.push(`zone ${i} (${z.id}): degenerate`);
    if (zoneIds.has(z.id)) problems.push(`zone ${i}: duplicate id "${z.id}"`);
    zoneIds.add(z.id);
  });
  // Sites (6.10, 6.11): the objective area a bomb is planted in and a hold is counted in. A full
  // validation requires at least one; every declared site must be a rectangle inside the bounds
  // (a site outside the sealed volume could never be stood in, and one degenerate never held).
  const needSites = opts.requireSites === true
    || (opts.minTeamSpawns === undefined && opts.minFfaSpawns === undefined && opts.sealed === undefined);
  const sites = def.sites || [];
  if (needSites && sites.length === 0) problems.push('sites: at least one site is required');
  const siteIds = new Set();
  sites.forEach((s, i) => {
    const tag = `site ${i} (${s.id})`;
    const rect = Array.isArray(s.min) && Array.isArray(s.max) && s.min.length === 2 && s.max.length === 2
      && s.min.every(Number.isFinite) && s.max.every(Number.isFinite);
    if (!rect) {
      problems.push(`${tag}: malformed rectangle`);
      return;
    }
    if (!(s.max[0] > s.min[0] && s.max[1] > s.min[1])) problems.push(`${tag}: degenerate`);
    if (s.min[0] < b.min[0] || s.max[0] > b.max[0] || s.min[1] < b.min[2] || s.max[1] > b.max[2]) {
      problems.push(`${tag}: outside the bounds`);
    }
    if (siteIds.has(s.id)) problems.push(`${tag}: duplicate id "${s.id}"`);
    siteIds.add(s.id);
  });
  // Hardpoints (Stronghold, 6.11): the hills the active site rotates through. Declared on the
  // shipped maps (3-4 each); a loose validation pad may declare none, but any it declares are
  // checked like sites - and a rotation needs at least three to be a rotation worth having.
  const hardpoints = def.hardpoints || [];
  if (hardpoints.length > 0 && hardpoints.length < 3) problems.push(`hardpoints: ${hardpoints.length} declared, at least 3 are required`);
  const hardpointIds = new Set();
  hardpoints.forEach((s, i) => {
    const tag = `hardpoint ${i} (${s.id})`;
    const rect = Array.isArray(s.min) && Array.isArray(s.max) && s.min.length === 2 && s.max.length === 2
      && s.min.every(Number.isFinite) && s.max.every(Number.isFinite);
    if (!rect) {
      problems.push(`${tag}: malformed rectangle`);
      return;
    }
    if (!(s.max[0] > s.min[0] && s.max[1] > s.min[1])) problems.push(`${tag}: degenerate`);
    if (s.min[0] < b.min[0] || s.max[0] > b.max[0] || s.min[1] < b.min[2] || s.max[1] > b.max[2]) {
      problems.push(`${tag}: outside the bounds`);
    }
    if (hardpointIds.has(s.id)) problems.push(`${tag}: duplicate id "${s.id}"`);
    hardpointIds.add(s.id);
  });
  if (!def.cinematic || def.cinematic.length < 2) problems.push('cinematic needs at least 2 shots');

  // Spawns.
  const blockers = def.solids.filter(blocksPlayers);
  const hw = MOVE.HULL_HALF;
  for (const key of ['alpha', 'bravo', 'ffa']) {
    const list = def.spawns[key];
    const need = key === 'ffa' ? minFfa : minTeam;
    if (list.length < need) problems.push(`spawns.${key}: ${list.length} < ${need}`);
    list.forEach((sp, i) => {
      const tag = `spawn ${key}[${i}] (${sp.x}, ${sp.y}, ${sp.z})`;
      if (sp.x - hw < b.min[0] || sp.x + hw > b.max[0] || sp.z - hw < b.min[2] || sp.z + hw > b.max[2] || sp.y < b.min[1] || sp.y + MOVE.HULL_STAND > b.max[1]) {
        problems.push(`${tag}: outside the bounds`);
        return;
      }
      let grounded = false;
      for (const s of blockers) {
        const overlapXZ = sp.x + hw > s.min[0] + 1e-4 && sp.x - hw < s.max[0] - 1e-4 && sp.z + hw > s.min[2] + 1e-4 && sp.z - hw < s.max[2] - 1e-4;
        if (!overlapXZ) continue;
        if (sp.y + MOVE.HULL_STAND > s.min[1] + 1e-4 && sp.y + 0.02 < s.max[1] - 1e-4) {
          problems.push(`${tag}: inside a solid (${s.kind}, ${s.surface})`);
          return;
        }
        if (sp.x >= s.min[0] && sp.x <= s.max[0] && sp.z >= s.min[2] && sp.z <= s.max[2] && s.max[1] <= sp.y + 0.02 && s.max[1] >= sp.y - 0.3) grounded = true;
      }
      if (!grounded) problems.push(`${tag}: nothing to stand on within 0.3 m below`);
    });
  }

  // Sealing: sample every face of the bounds; each sample must be inside a blocker.
  if (sealed) {
    const faces = [];
    const covered = (x, y, z, list) => {
      for (let i = 0; i < list.length; i++) if (pointInSolid(list[i], x, y, z)) return true;
      return false;
    };
    const near = (axis, v) => blockers.filter((s) => s.min[axis] - 1e-4 <= v && s.max[axis] + 1e-4 >= v);
    const stepH = 0.5;
    const stepV = 0.6;
    const sides = [
      ['north (z min)', 2, b.min[2], 0],
      ['south (z max)', 2, b.max[2], 0],
      ['west (x min)', 0, b.min[0], 2],
      ['east (x max)', 0, b.max[0], 2],
    ];
    for (const [label, axis, v, along] of sides) {
      const list = near(axis, v);
      let holes = 0;
      let first = null;
      for (let a = b.min[along] + 0.25; a < b.max[along]; a += stepH) {
        for (let y = b.min[1] + 0.3; y < b.max[1]; y += stepV) {
          const x = axis === 0 ? v : a;
          const z = axis === 2 ? v : a;
          if (!covered(x, y, z, list)) {
            holes++;
            if (!first) first = [x, y, z];
          }
        }
      }
      if (holes > 0) faces.push(`${label}: ${holes} open samples, first at (${first.map((n) => n.toFixed(2)).join(', ')})`);
    }
    for (const [label, v] of /** @type {Array<[string, number]>} */ ([['floor (y min)', b.min[1]], ['ceiling (y max)', b.max[1]]])) {
      const list = near(1, v);
      let holes = 0;
      let first = null;
      for (let x = b.min[0] + 0.5; x < b.max[0]; x += 1) {
        for (let z = b.min[2] + 0.5; z < b.max[2]; z += 1) {
          if (!covered(x, v, z, list)) {
            holes++;
            if (!first) first = [x, v, z];
          }
        }
      }
      if (holes > 0) faces.push(`${label}: ${holes} open samples, first at (${first.map((n) => n.toFixed(2)).join(', ')})`);
    }
    for (const f of faces) problems.push(`bounds not sealed, ${f}`);
  }
  return problems;
}
