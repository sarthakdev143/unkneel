// The contextual ping's pure helpers (CONTRACT 4.5 `contextPing`, 9.13): the server's clamp, and
// the words and strength the marker and the HUD line share. No DOM, no clock: the same figures on
// the server that relays a ping and on every client that draws it.

import { PING_MAX_M } from './constants.js';

/**
 * The point the server relays: the client's point pulled to at most PING_MAX_M from the pinger
 * (along the line to it), then kept inside the map bounds axis by axis. The pinger stands inside
 * the bounds, so the second step can only bring the point closer.
 * @param {number} px pinger x @param {number} py pinger y @param {number} pz pinger z
 * @param {number} x point x @param {number} y point y @param {number} z point z
 * @param {{min:number[], max:number[]}|null} [bounds] the map bounds, or null for none
 * @returns {{x:number, y:number, z:number}}
 */
export function clampPingPoint(px, py, pz, x, y, z, bounds = null) {
  let dx = x - px;
  let dy = y - py;
  let dz = z - pz;
  const d = Math.hypot(dx, dy, dz);
  if (d > PING_MAX_M) {
    const k = PING_MAX_M / d;
    dx *= k;
    dy *= k;
    dz *= k;
  }
  let ox = px + dx;
  let oy = py + dy;
  let oz = pz + dz;
  if (bounds && bounds.min && bounds.max) {
    ox = Math.min(bounds.max[0], Math.max(bounds.min[0], ox));
    oy = Math.min(bounds.max[1], Math.max(bounds.min[1], oy));
    oz = Math.min(bounds.max[2], Math.max(bounds.min[2], oz));
  }
  return { x: ox, y: oy, z: oz };
}

/** The world marker's label: `Ana — ENEMY HERE` for an enemy ping, `Ana pinged` for a point. */
export function pingLabel(kind, name) {
  const who = String(name || '');
  if (kind === 'enemy') return `${who} — ENEMY HERE`;
  if (kind === 'revive') return `${who} — TEAMMATE DOWN`;
  if (kind === 'defend') return `${who} — DEFEND HERE`;
  if (kind === 'loot') return `${who} — SUPPLIES`;
  return `${who} pinged`;
}

/** The HUD line under the compass: `Ana pinged an enemy` / `Ana pinged a point`. */
export function pingLine(kind, name) {
  const who = String(name || '');
  if (kind === 'enemy') return `${who} pinged an enemy`;
  if (kind === 'revive') return `${who} pinged a downed teammate`;
  if (kind === 'defend') return `${who} pinged a point to defend`;
  if (kind === 'loot') return `${who} pinged supplies`;
  return `${who} pinged a point`;
}

/** The marker's strength: full with a clear line of sight, stepped down (never off) through a wall. */
export function pingOpacity(clear) {
  return clear ? 1 : 0.4;
}
