// Stage data (CONTRACT 9.3 stage): where the lobby lineup and the post-match podium stand on
// each map, the camera shot, the stage lights and the depth of field. Edit the numbers here; the
// dev URL `?stage=lobby` or `?stage=podium` shows a stage in the menu without a room.
//
// Stage space: an origin { x, z, yaw[, y] } on the map. The soldiers face along the origin's
// yaw (the game's convention: yaw 0 faces -Z, yaw grows turning left). A slot { x, z, yaw } is
// x metres to the soldiers' right (the camera's left), z metres back from the origin (away from
// the camera), its yaw added to the origin's.
//
// A shot { dist, height, side, pan, pitch, fov, drift? } puts the camera `dist` metres in front
// of the origin and `height` above its ground, `side` metres to the camera's right, looking back
// at the soldiers turned by `pan` (radians, + = left) and pitched by `pitch` (radians, + = up);
// `fov` is vertical degrees; `drift` is the camera rig's ({ amp m, period s, yaw rad }, 7.6).

/** Lineups in stage space (their own origin is the stage's: setRoster puts them there). */
export const LAYOUTS = Object.freeze({
  // A chevron: "you" front centre, then right, left, right, left, right, half a metre further
  // back each rank; the sides turned a little toward the camera.
  lineup6: Object.freeze({
    origin: Object.freeze({ x: 0, z: 0, yaw: 0 }),
    slots: Object.freeze([
      Object.freeze({ x: 0, z: 0, yaw: 0 }),
      Object.freeze({ x: 1.05, z: 0.45, yaw: 0.08 }),
      Object.freeze({ x: -1.05, z: 0.45, yaw: -0.08 }),
      Object.freeze({ x: 2.1, z: 0.9, yaw: 0.14 }),
      Object.freeze({ x: -2.1, z: 0.9, yaw: -0.14 }),
      Object.freeze({ x: 3.15, z: 1.35, yaw: 0.2 }),
    ]),
  }),
  // #1 centre front; #2 behind on the soldiers' right (the camera's left), #3 on their left.
  podium3: Object.freeze({
    origin: Object.freeze({ x: 0, z: 0, yaw: 0 }),
    slots: Object.freeze([
      Object.freeze({ x: 0, z: 0, yaw: 0 }),
      Object.freeze({ x: 0.95, z: 0.6, yaw: 0.1 }),
      Object.freeze({ x: -0.95, z: 0.6, yaw: -0.1 }),
    ]),
  }),
});

/** The layout each stage kind shows. */
export const KIND_LAYOUT = Object.freeze({ lobby: 'lineup6', podium: 'podium3' });
export const STAGE_KINDS = Object.freeze(['lobby', 'podium']);

/**
 * World position and facing of a slot: `out` gets { x, z, yaw }.
 * @param {{x:number, z:number, yaw:number}} origin @param {{x:number, z:number, yaw:number}} slot
 */
export function slotWorld(origin, slot, out = { x: 0, z: 0, yaw: 0 }) {
  const c = Math.cos(origin.yaw);
  const s = Math.sin(origin.yaw);
  // right (cos, 0, -sin) and back (sin, 0, cos) of the origin's facing
  out.x = origin.x + slot.x * c + slot.z * s;
  out.z = origin.z - slot.x * s + slot.z * c;
  out.yaw = origin.yaw + (slot.yaw || 0);
  return out;
}

/**
 * The camera shot of a stage in world space, for ctx.game.setStageCamera.
 * @param {{x:number, z:number, yaw:number}} origin
 * @param {{dist:number, height:number, side?:number, pan?:number, pitch?:number, fov:number, drift?:any}} shot
 * @param {number} groundY the ground under the origin
 */
export function shotWorld(origin, shot, groundY = 0) {
  const c = Math.cos(origin.yaw);
  const s = Math.sin(origin.yaw);
  const side = shot.side || 0;
  // In front of the soldiers (their forward is (-sin, -cos)); the camera's right is their left.
  return {
    x: origin.x - s * shot.dist - c * side,
    y: groundY + shot.height,
    z: origin.z - c * shot.dist + s * side,
    yaw: origin.yaw + Math.PI + (shot.pan || 0),
    pitch: shot.pitch || 0,
    fov: shot.fov,
    drift: shot.drift || undefined,
  };
}

/**
 * Per map: { lobby: { origin, shot }, podium: { origin, shot }, lights: LightDef[] (key light
 * first: low draws two), focus: { distance, range, strength } }. Filled in per map below.
 * @type {Record<string, any>}
 */
export const STAGES = {};
