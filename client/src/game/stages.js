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
 * `?stage=` (dev): who stands on a stage shown in the menu. One gun of every class in the
 * lineup (so every idle style is on screen), three for the podium.
 */
export const DEMO_ROSTERS = Object.freeze({
  lobby: Object.freeze([
    Object.freeze({ id: 1, name: 'Vik', team: 1, weaponId: 'kr7', camo: 'ember', you: true, host: true, ready: true }),
    Object.freeze({ id: 2, name: 'Halden', team: 1, weaponId: 'vesper', camo: 'stock', ready: true }),
    Object.freeze({ id: 3, name: 'Mira Okafor', team: 1, weaponId: 'longbow', camo: 'obsidian', ready: true }),
    Object.freeze({ id: 4, name: 'Bishop', team: 1, weaponId: 'hammer', camo: 'olive', bot: true }),
    Object.freeze({ id: 5, name: 'Garrick', team: 1, weaponId: 'bulwark', camo: 'slate', bot: true }),
    Object.freeze({ id: 6, name: 'Tessa', team: 1, weaponId: 'p9', camo: 'crimson', ready: false }),
  ]),
  podium: Object.freeze([
    Object.freeze({ id: 1, name: 'Vik', team: 1, weaponId: 'kr7', camo: 'gilded', you: true }),
    Object.freeze({ id: 3, name: 'Mira Okafor', team: 2, weaponId: 'longbow', camo: 'obsidian' }),
    Object.freeze({ id: 5, name: 'Garrick', team: 1, weaponId: 'bulwark', camo: 'slate', bot: true }),
  ]),
});

/**
 * The stage's light rig in stage space ([x right of the soldiers, y up, z back]): where each
 * light hangs and the point it aims at. The key light is first: the low preset draws the first two.
 */
export const LIGHT_RIG = Object.freeze([
  // key: high in front, on the camera's left (the soldiers' right), warm
  Object.freeze({ kind: 'spot', at: [2.5, 4, -3.5], aim: [0, 1.2, 0.6], color: 0xffe2c0, intensity: 260, range: 14, angle: 0.62 }),
  // rim: behind and above the lineup, cool, toward the camera
  Object.freeze({ kind: 'spot', at: [-1.5, 3.5, 3.2], aim: [0, 1.4, 0], color: 0xcfe0ff, intensity: 200, range: 10, angle: 0.75 }),
  // fill: low by the camera's right (medium and up)
  Object.freeze({ kind: 'point', at: [-2, 1.6, -4], aim: [0, 1, 0], color: 0xbfd4ff, intensity: 45, range: 9, angle: 0.7 }),
]);

/**
 * A light rig in world space (LightDef[]) for a stage origin.
 * @param {{x:number, z:number, yaw:number, y?:number}} origin
 * @param {ReadonlyArray<any>} [rig]
 */
export function stageLights(origin, rig = LIGHT_RIG) {
  const gy = origin.y || 0;
  return rig.map((l) => {
    const p = slotWorld(origin, { x: l.at[0], z: l.at[2], yaw: 0 });
    const t = slotWorld(origin, { x: l.aim[0], z: l.aim[2], yaw: 0 });
    const dx = t.x - p.x;
    const dy = l.aim[1] - l.at[1];
    const dz = t.z - p.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    return { kind: l.kind, pos: [p.x, gy + l.at[1], p.z], color: l.color, intensity: l.intensity, range: l.range, dir: [dx / len, dy / len, dz / len], angle: l.angle, flicker: 0, fixture: 'none' };
  });
}

const DRYDOCK = { x: -4, z: 2, yaw: 0.32 };
const SANDHAVEN_LOBBY = { x: -18, z: 4, yaw: -1.57, y: 0.03 };
const SANDHAVEN_PODIUM = { x: -18, z: -6, yaw: 0, y: 0.03 };
const RANGE_LOBBY = { x: 14, z: 0, yaw: -1.57 };
const RANGE_PODIUM = { x: 13, z: 1, yaw: 3.14 };
/** The usual framing: the lineup about 5 m away at chest height; the podium closer. */
const LINEUP_SHOT = { dist: 4.9, height: 1.32, side: 0, pan: 0, pitch: -0.026, fov: 38, drift: { amp: 0.08, period: 14, yaw: 0.006 } };
const PODIUM_SHOT = { dist: 4.1, height: 1.18, side: 0, pan: 0, pitch: 0, fov: 36, drift: { amp: 0.06, period: 12, yaw: 0.005 } };
/** Sharp to just behind the back rank, fully soft about 9 m further. */
const LINEUP_FOCUS = { distance: 7, range: 9, strength: 0.85 };
const PODIUM_FOCUS = { distance: 5.6, range: 8, strength: 0.85 };

/**
 * Per map: { lobby: { origin, shot, lights?, focus? }, podium: { ... }, lights: LightDef[] (key
 * light first: low draws two), focus: { distance, range, strength } }. A kind's own lights and
 * focus win over the map's (a podium in another spot needs its own rig).
 * @type {Record<string, any>}
 */
export const STAGES = {
  // In front of the Halvern Freight Terminal warehouse, on the open apron; both on the same spot.
  drydock: {
    lobby: { origin: DRYDOCK, shot: LINEUP_SHOT, focus: LINEUP_FOCUS },
    podium: { origin: DRYDOCK, shot: PODIUM_SHOT, focus: PODIUM_FOCUS },
    lights: stageLights(DRYDOCK),
    focus: LINEUP_FOCUS,
  },
  // The lineup before the LAMP OIL storefront; the podium in the palm street.
  sandhaven: {
    lobby: { origin: SANDHAVEN_LOBBY, shot: LINEUP_SHOT, focus: LINEUP_FOCUS },
    podium: { origin: SANDHAVEN_PODIUM, shot: PODIUM_SHOT, focus: PODIUM_FOCUS, lights: stageLights(SANDHAVEN_PODIUM) },
    lights: stageLights(SANDHAVEN_LOBBY),
    focus: LINEUP_FOCUS,
  },
  // The lineup on the yard, the trees and the forklift behind; the podium before the range house.
  testrange: {
    lobby: { origin: RANGE_LOBBY, shot: LINEUP_SHOT, focus: LINEUP_FOCUS },
    podium: { origin: RANGE_PODIUM, shot: PODIUM_SHOT, focus: PODIUM_FOCUS, lights: stageLights(RANGE_PODIUM) },
    lights: stageLights(RANGE_LOBBY),
    focus: LINEUP_FOCUS,
  },
};
