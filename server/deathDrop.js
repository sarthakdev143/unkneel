// Where a server-owned drop rests after a death (Kill Confirmed dog tags, ammo
// boxes). A body on the ground keeps it `lift` above the feet, on the surface it
// stood on: the centre of a hull on a ledge edge can hang over the gap, and a ray
// from there would drop it out of reach. A body in the air takes the floor under
// it, or its own height when nothing is below.

import { createRayHit } from '../shared/sim/world.js';

/** How far below a death the floor search looks. */
const DROP = 64;
const _ground = createRayHit();

/**
 * @param {import('./match.js').Match} match
 * @param {{x:number, y:number, z:number, onGround:boolean}} s the dead player's state
 * @param {number} lift how far above the surface the drop's centre sits
 * @returns {number}
 */
export function deathDropHeight(match, s, lift) {
  if (s.onGround) return s.y + lift;
  if (match.world && match.world.groundAt(s.x, s.y + 0.3, s.z, DROP + 0.3, _ground)) return _ground.y + lift;
  return s.y + lift;
}
