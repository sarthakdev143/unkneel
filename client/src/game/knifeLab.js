// Training's knife targets (CONTRACT 9.3 "Knife targets"): with &knife, four targets close in front
// of the spawn for the knife, its hits and kills in the practice tally. A chunk of its own: the
// offline authority (offline.js) imports it when Training starts, so no online player downloads it.
// There is one knife (2026-11-24: Training's K and its variants are gone).

/**
 * &knife: the knife lab's targets, about the local player's spawn (metres ahead along its facing,
 * metres to its right), each facing the player ('face'), turned away ('back') or side on ('side');
 * `walk`: to and fro across the way it faces, this far either side (slow: offline.js WALK_PERIOD).
 * The first stands inside the knife's reach (2 m) straight ahead.
 */
export const KNIFE_PIT = Object.freeze([
  Object.freeze({ ahead: 1.6, side: 0, face: 'face', walk: 0 }),
  Object.freeze({ ahead: 3.4, side: -2.2, face: 'back', walk: 0 }),
  Object.freeze({ ahead: 3.4, side: 2.2, face: 'side', walk: 0 }),
  Object.freeze({ ahead: 5.6, side: 0, face: 'face', walk: 1.4 }),
]);
/** Where KNIFE_PIT puts its targets in front of a spawn: {x, z, yaw, walk, name} each. */
export function knifePit(own) {
  const fx = -Math.sin(own.yaw);
  const fz = -Math.cos(own.yaw);
  return KNIFE_PIT.map((p, i) => ({
    x: own.x + fx * p.ahead - fz * p.side,
    z: own.z + fz * p.ahead + fx * p.side,
    yaw: p.face === 'face' ? own.yaw + Math.PI : p.face === 'back' ? own.yaw : own.yaw + Math.PI / 2,
    walk: p.walk,
    name: `Knife ${i + 1}`,
  }));
}
