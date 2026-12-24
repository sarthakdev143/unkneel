// Foundry: a night-shift steel foundry (the sixth UNKNEEL map).
// Authored at final size (no stretch): every coordinate below is a world coordinate.
// North is -Z, east is +X. The lot is mirrored about x = 0: the west half is authored
// once and mirrored to the east, and the casting hall down the middle is authored once
// because it straddles the mirror line.
//
//   SILO BANK (north)          CASTING HALL (centre)            SLAG PIT (south)
//   +--gate----silos---+        +------pour pit------+
//   |  BRAVO (ne)      |        |  bridges over the   |
//   +------------------+  SIDING|  well, kerb 1.9 m   |   +---------------------+
//   |                  |  (40 m |  four doorways      |   |  spoil heaps        |
//   |   the rail, the gantry,    |  and a 12 m line   |   |  ALPHA (sw)         |
//   +------------------+--------+--------------------+   +---------------------+
//
// The lanes: (1) the SIDING - a 40 m sight line down the rail to the hall's shutter;
// (2) the HALL FLOOR - four doorways and a 12 m central line (z = 0, x = -6..6) that
// runs over the pour pit; (3) the COOLING YARD - the two-storey annexe that flanks the
// lot and bypasses the hall.
//
// THE SIGNATURE (one feature, one rule): the pour pit is a 5 x 3 m well sunk 1.5 m into
// the casting floor, with a 1.9 m steel kerb around it. The kerb is what breaks every
// standing sight line across the hall - a 1.5 m curb would leave a head above it, and
// the rule is that you cannot shoot across the hall from the floor. So the 12 m central
// line is crossed only over the two catwalk bridges (decks at 2.3 m, reached by stairs),
// and the hall is fought from those bridges and the four doorways, never across the pit.
//
// Everything is procedural: the procedural prop set of shared/props.js and the surfaces
// of shared/materials.js only. No kit, no photo set, no new ambience (range) and no new
// backdrop (city): a night shift lit by the pour, a few high bays and the yard lamps.

import { MapBuilder } from './builder.js';

const BLURB = 'Night-shift steel foundry. A rail siding under a container gantry, a casting hall over a molten pour pit, and a cooling yard that flanks the lot.';

/** The casting hall: walls 0.5 m thick, eaves at 8 m, the ridge at 12 m over z = 0. */
export const HALL = Object.freeze({ x0: -10, x1: 10, z0: -11, z1: 11, eave: 8, ridge: 12 });
/** The pour pit: a 5 x 3 m well, its floor 1.5 m below the casting floor. */
export const PIT = Object.freeze({ x0: -2.5, x1: 2.5, z0: -1.5, z1: 1.5, floor: -1.5 });
/** The steel kerb around the well. It breaks the standing sight line across the hall. */
export const KERB = Object.freeze({ thickness: 0.4, height: 1.9 });
/** The two catwalk bridges over the well. */
export const BRIDGE = Object.freeze({ z0: -4, z1: 4, deck: 2.3, west: [-2.1, -0.8], east: [0.8, 2.1] });
/** The hall's central line: 12 m over the pour pit. */
export const CENTRE_LINE = Object.freeze({ z: 0, x0: -6, x1: 6 });
/** The hall's four doorways: the 4 m rail shutter and a 2 m door, in each end wall. */
export const SHUTTER = Object.freeze({ z0: -9, z1: -5 });
export const DOOR = Object.freeze({ z0: 3, z1: 5 });
/** The siding: the rail corridor along the north edge of each half. */
export const SIDING = Object.freeze({ z0: -12, z1: -3, rail: -7 });
/** The cooling yard annexe (west half; the east half is its mirror). */
export const ANNEXE = Object.freeze({ x0: -42, x1: -30, z0: 0, z1: 16, mezz: 4.4 });
/** The open slag pit and its spoil heaps (south). */
export const SLAG = Object.freeze({ x0: -48, x1: -14, z0: 16, z1: 32 });
/** The silo bank (north). */
export const BANK = Object.freeze({ z0: -38, z1: -13 });
/** The lot: the whole site, the bounds of the map. */
export const LOT = Object.freeze({ x0: -50, x1: 50, z0: -40, z1: 40 });

const WALL_T = 0.5;
const GROUND_Y = -0.1;   // the gravel yard
const FLOOR_Y = 0;       // every built floor
const ROOF_STEPS = 10;

/** @returns {import('../types.js').MapDef} */
export function build() {
  const b = new MapBuilder({ id: 'foundry', name: 'Foundry', blurb: BLURB });
  b.bounds([LOT.x0, -2, LOT.z0], [LOT.x1, 14, LOT.z1]);
  b.lighting({
    timeOfDay: 'night shift',
    skyMeasured: { irradiance: 11.061155927584812, median: 1.4767351150512695, rgb: [9.192, 11.235, 14.839] },
    // The moon, north-west and high: a cold blue key that shapes the roofs and the tank tops
    // and never reaches the yard floor (the lamps do that).
    sunDir: [-0.34, 0.63, 0.4],
    sunColor: 0x9db3d6,
    // A night, but a lit one: a dusk map runs on a sun of 3.2 and a fill of 1.15, so the moon
    // and the sky's fill carry the same story in cold blue instead of warm dusk, and the yard's
    // geometry reads without any lamp in it.
    sunIntensity: 1.9,
    skyTurbidity: 6,
    skyRayleigh: 1.6,
    skyMie: 0.012,
    skyMieG: 0.8,
    skyClouds: 0.45,
    // The sky's fill stays under 0.36 of the sun (tests/engine-render): the shade side reads as
    // shade, but it is a blue shade, not a black one.
    ambientIntensity: 0.64,
    interiorAmbient: 0.22,
    groundBounce: { color: 0x000000, intensity: 0 },
    // The city's light on the cloud: the far end of the siding fades into blue, not into nothing.
    fogColor: 0x27354c,
    // 9% haze at 40 m (firstmin-2): the distance reads, the far end of the siding fades.
    fogDensity: 0.0077,
    exposure: 1.32,
    // Night identity: deep-blue shade under a sodium light split; the moon's glare is token.
    grade: { temperature: -0.34, tint: 0, contrast: 1.22, saturation: 0.92, splitShadow: [-0.03, -0.004, 0.055], splitLight: [0.045, 0.014, -0.04], sunGlare: 0.2, vignette: 0.34 },
    windDir: [-0.5, 0.86],
    windStrength: 0.5,
    dust: 0.3,
    ambience: 'range',
    backdrop: 'city',
  });

  // The lot: gravel, with the pour pit punched out of it.
  b.floor([-52, -42], [52, 42], GROUND_Y, 'gravel', { thickness: 3.0, hole: { min: [PIT.x0 - 0.45, PIT.z0 - 0.45], max: [PIT.x1 + 0.45, PIT.z1 + 0.45] } });
  b.perimeter({ height: 9, thickness: 0.6, surface: 'concrete_dark' });

  castingHall(b);
  b.mirror('x', (mb) => {
    siding(mb);
    siloBank(mb);
    coolingYard(mb);
    yardDressing(mb);
    slagPit(mb);
    groundWear(mb);
  });
  spawns(b);
  zones(b);
  b.siteOf('bank_c');
  b.siteOf('hall_n'); // Demolition site B (Tier 2.1)
  // Stronghold hardpoints (6.11): the centre column, silo bank through the casting hall to the slag pit.
  b.hardpointOf('bank_c').hardpointOf('hall_n').hardpointOf('hall_s').hardpointOf('slag_c');
  b.cinematic([
    { pos: [-46, 1.3, -8.4], look: [-12, 1.8, -7] },
    { pos: [-26, 2.4, -6.2], look: [-9, 3.2, -7.2] },
    { pos: [-7.5, 4.6, -8.6], look: [0, 4.2, 0] },
    { pos: [0, 3.4, 6.5], look: [0, 11.4, -1] },
    { pos: [-28.6, 5.4, 1.2], look: [-36, 4.6, 9] },
    { pos: [-37, 5.6, 13], look: [-45, 0.6, 26] },
  ]);
  return b.finish();
}

// ------------------------------------------------------------ the hall ---

/**
 * The casting hall: the floor, the four walls, the stepped gable roof, the pour pit and
 * its kerb, the two catwalk bridges, the ladle crane and the rail that comes in through
 * the shutter. Authored once: it straddles the mirror line.
 */
function castingHall(b) {
  // The casting floor, with the well punched out of it.
  b.floor([HALL.x0, HALL.z0], [HALL.x1, HALL.z1], FLOOR_Y, 'concrete', { thickness: 0.1, hole: { min: [PIT.x0 - 0.05, PIT.z0 - 0.05], max: [PIT.x1 + 0.05, PIT.z1 + 0.05] } });
  // The pour: a skin of cooling metal over the well, 1.5 m below the floor.
  b.floor([PIT.x0 - 0.4, PIT.z0 - 0.4], [PIT.x1 + 0.4, PIT.z1 + 0.4], PIT.floor, 'metal_rust', { thickness: 1.6, tint: 0xd8541a });
  // The steel kerb. 1.9 m: high enough to hide a standing man on the far side.
  const k = KERB.thickness;
  const h = KERB.height;
  const y0 = PIT.floor;
  b.box([PIT.x0 - k, y0, PIT.z0 - k], [PIT.x0, h, PIT.z1 + k], 'metal_plate', { kind: 'wall' });
  b.box([PIT.x1, y0, PIT.z0 - k], [PIT.x1 + k, h, PIT.z1 + k], 'metal_plate', { kind: 'wall' });
  b.box([PIT.x0, y0, PIT.z0 - k], [PIT.x1, h, PIT.z0], 'metal_plate', { kind: 'wall' });
  b.box([PIT.x0, y0, PIT.z1], [PIT.x1, h, PIT.z1 + k], 'metal_plate', { kind: 'wall' });
  // Nobody stands on the kerb: a clip over the parts the catwalks do not already cover.
  b.clip([PIT.x0 - k, h, PIT.z0 - k], [PIT.x0, h + 1.6, PIT.z1 + k]);
  b.clip([PIT.x1, h, PIT.z0 - k], [PIT.x1 + k, h + 1.6, PIT.z1 + k]);
  b.clip([BRIDGE.west[1], h, PIT.z0 - k], [BRIDGE.east[0], h + 1.6, PIT.z0]);
  b.clip([BRIDGE.west[1], h, PIT.z1], [BRIDGE.east[0], h + 1.6, PIT.z1 + k]);
  // The pour: the one warm light in the map, and the reason the well is looked at from above.
  // It sits just over the skin, so the metal itself reads hot and the light spills up the slot
  // between the two catwalks.
  b.light([0, -1.28, 0], { color: 0xff7a28, intensity: 95, range: 22, flicker: 0.3, fixture: 'none' });

  // The two catwalk bridges over the well: decks at 2.3 m, hand rails on the slot side.
  for (const [x0, x1, railX] of [[BRIDGE.west[0], BRIDGE.west[1], BRIDGE.west[1]], [BRIDGE.east[0], BRIDGE.east[1], BRIDGE.east[0]]]) {
    b.floor([x0, BRIDGE.z0], [x1, BRIDGE.z1], BRIDGE.deck, 'metal_plate', { thickness: 0.3 });
    for (let z = BRIDGE.z0 + 1; z < BRIDGE.z1 - 1; z += 2) b.prop('railing', railX, BRIDGE.deck, z + 1, 90);
    // The stair up to it, at each end.
    const mid = (x0 + x1) / 2;
    b.stairs({ at: [mid, 0, BRIDGE.z0 - 3.4], dir: '+z', rise: BRIDGE.deck, run: 3.4, width: 1.3, surface: 'metal_plate' });
    b.stairs({ at: [mid, 0, BRIDGE.z1 + 3.4], dir: '-z', rise: BRIDGE.deck, run: 3.4, width: 1.3, surface: 'metal_plate' });
  }

  // The ladle crane: four legs, two girders, the cross girder, the trolley and the ladle.
  for (const x of [-3.5, 3.5]) {
    for (const z of [-4.5, 4.5]) b.box([x - 0.35, 0, z - 0.35], [x + 0.35, 6.6, z + 0.35], 'painted_metal', { kind: 'wall' });
  }
  for (const z of [-4.5, 4.5]) b.box([-4.6, 6.6, z - 0.45], [4.6, 7.4, z + 0.45], 'painted_metal', { kind: 'wall' });
  b.box([-0.5, 7.4, -4.5], [0.5, 7.9, 4.5], 'painted_metal', { kind: 'wall' });
  b.box([-0.9, 7.9, -0.9], [0.9, 9.1, 0.9], 'metal_rust', { kind: 'block' });
  b.cylinder([0, 7.9, 0], [0, 5.4, 0], 0.07, 'metal_plate', { segs: 6 });
  b.cylinder([0, 5.4, 0], [0, 3.0, 0], 1.25, 'metal_rust', { segs: 14, tint: 0x6b4a38 });
  b.cylinder([0, 3.0, 0], [0, 2.6, 0], 0.85, 'metal_rust', { segs: 12, tint: 0x3a2620 });

  // The walls: brick, the 4 m rail shutter and a 2 m door in each end wall.
  const openings = [
    { at: SHUTTER.z0 + 2 - HALL.z0, width: SHUTTER.z1 - SHUTTER.z0, head: 5, kind: 'door', frame: 'metal_corrugated' },
    { at: DOOR.z0 + 1 - HALL.z0, width: DOOR.z1 - DOOR.z0, head: 2.4, kind: 'door', frame: 'metal_corrugated' },
  ];
  const wall = { height: HALL.eave, thickness: WALL_T, surface: 'brick' };
  b.wall([HALL.x0, HALL.z0], [HALL.x0, HALL.z1], { ...wall, openings });
  b.wall([HALL.x1, HALL.z0], [HALL.x1, HALL.z1], { ...wall, openings });
  b.wall([HALL.x0, HALL.z0], [HALL.x1, HALL.z0], { ...wall });
  b.wall([HALL.x0, HALL.z1], [HALL.x1, HALL.z1], { ...wall });

  // The gable roof: ten corrugated decks stepping up to the ridge at 12 m.
  gable(b, -10.3, 10.3);
  gableEnds(b, -10.25, -9.75);
  gableEnds(b, 9.75, 10.25);

  // The rail that comes in through the shutter, and the ladle car standing on it, a hull-width
  // clear of the shutter wall so a player stepping out of the door is not greeted by the car.
  for (const z of [SIDING.rail - 0.8, SIDING.rail + 0.8]) b.trim([-10.25, -0.02, z - 0.08], [-2.6, 0.05, z + 0.08], 'metal_plate');
  ladleCar(b, -5.9, SIDING.rail);
  ladleCar(b, 5.9, SIDING.rail);

  // The hall's high bays and the lamp over the shutter.
  for (const [x, z] of [[-6.5, -6.5], [6.5, 6.5], [0, 7.5]]) {
    b.trim([x - 0.5, 7.3, z - 0.5], [x + 0.5, 7.55, z + 0.5], 'metal_plate', { tint: 0x2b2e31 });
    b.light([x, 7.2, z], { color: 0xffd2a0, intensity: 300, range: 17, fixture: 'none' });
  }

  // Cover on the casting floor. The room is worked, not held, and it is laid out in mirror
  // pairs about the pit: the two ends of the hall offer the same cover, so a team that
  // comes in by the north door finds what a team that comes in by the south door finds.
  for (const s of [-1, 1]) {
    b.prop('pallet_stack', s * 8.4, FLOOR_Y, -9.4, 0);
    b.prop('barrel', s * 6.9, FLOOR_Y, -9.5, 0);
    b.prop('water_tank', s * 4.6, FLOOR_Y, -9.4, 0);
    // Clear of the stair treads: the inner edge stands 0.2 m outside the stair's outer edge.
    b.prop('jersey_barrier', s * 2.6, FLOOR_Y, -9, 90);
    b.prop('cargo_truck', s * 7.6, FLOOR_Y, -1, 0);
    b.prop('forklift', s * 5, FLOOR_Y, 6.5, 180);
    b.prop('rubble_pile', s * 8.4, FLOOR_Y, 6.6, 0);
    b.prop('sandbag_wall', s * 7.4, FLOOR_Y, 9, 90);
    b.prop('generator', s * 5.5, FLOOR_Y, 9.6, 0);
  }

  // The floor's wear, symmetric like the cover: the shift walked and drove both ends alike.
  for (const s of [-1, 1]) {
    marks(b, [
      ['oil_stain', s * 8.3, -3.4, 1.8, 1.3, 50, 0.5],
      ['oil_stain', s * 8.3, -2.8, 1.4, 1.0, 110, 0.45],
      ['crack', s * 9, 2.8, 2.6, 1.0, 25, 0.45],
      ['patch', s * 9.1, 3.2, 1.8, 1.1, 0, 0.4],
      ['tyre_marks', s * 4.2, 5.2, 3.0, 1.0, 0, 0.4],
      ['scorch', s * 4.4, 4.4, 2.0, 2.0, 0, 0.4],
    ]);
  }
}

/** The stepped gable roof of the hall: ten decks from the eaves at 8 m to the ridge at 12 m. */
function gable(b, x0, x1) {
  const rise = (HALL.ridge - HALL.eave) / ROOF_STEPS;
  const run = (HALL.z1 - HALL.z0) / (ROOF_STEPS * 2);
  for (let i = 0; i < ROOF_STEPS; i++) {
    b.box([x0, HALL.eave + i * rise, HALL.z0 + i * run], [x1, HALL.eave + (i + 1) * rise, HALL.z1 - i * run], 'metal_corrugated', { kind: 'roof' });
  }
}

/** The brick gable above the eaves at one end of the hall. */
function gableEnds(b, x0, x1) {
  const rise = (HALL.ridge - HALL.eave) / ROOF_STEPS;
  const run = (HALL.z1 - HALL.z0) / (ROOF_STEPS * 2);
  for (let i = 1; i < ROOF_STEPS; i++) {
    const top = HALL.eave + i * rise;
    b.box([x0, HALL.eave, HALL.z0 + i * run], [x1, top, HALL.z0 + (i + 1) * run], 'brick', { kind: 'wall' });
    b.box([x0, HALL.eave, HALL.z1 - (i + 1) * run], [x1, top, HALL.z1 - i * run], 'brick', { kind: 'wall' });
  }
}

/**
 * A wagon on the rail: a deck on four wheels. The hall's carries a ladle.
 * @param {number} x @param {number} z
 */
function ladleCar(b, x, z) {
  b.box([x - 2.8, 0.75, z - 1.2], [x + 2.8, 0.95, z + 1.2], 'metal_rust', { kind: 'block' });
  b.box([x - 2.8, 0.95, z - 1.2], [x + 2.8, 1.55, z - 1.05], 'metal_rust', { kind: 'block' });
  b.box([x - 2.8, 0.95, z + 1.05], [x + 2.8, 1.55, z + 1.2], 'metal_rust', { kind: 'block' });
  for (const wx of [x - 1.9, x + 1.9]) {
    for (const wz of [z - 1.02, z + 1.02]) b.cylinder([wx, 0.45, wz - 0.12], [wx, 0.45, wz + 0.12], 0.45, 'metal_rust', { segs: 12 });
  }
  if (x < 0) {
    b.cylinder([x, 1.0, z], [x, 3.2, z], 1.15, 'metal_rust', { segs: 14, tint: 0x6b4a38 });
    b.cylinder([x, 3.2, z], [x, 3.5, z], 0.85, 'metal_rust', { segs: 12, tint: 0x3a2620 });
  }
}

// ------------------------------------------------------------ the west half ---

/** The siding: the ballast, the rails, the gantry over them and the wagon on the rail. */
function siding(mb) {
  // The ballast bed is a floor, not a trim: the player walks on it, not through it.
  mb.floor([-50, SIDING.rail - 1.7], [-10.25, SIDING.rail + 1.7], 0, 'gravel', { thickness: 0.3 });
  for (const z of [SIDING.rail - 0.8, SIDING.rail + 0.8]) {
    mb.trim([-50, -0.02, z - 0.08], [-10.3, 0.05, z + 0.08], 'metal_plate');
  }
  // The container gantry straddling the siding: its legs stand in the lane's edges.
  mb.prop('gantry_crane', -30, GROUND_Y, SIDING.rail - 0.35, 0);
  // A wagon standing on the rail, half way down the lane.
  mb.box([-40.8, 0.75, SIDING.rail - 1.2], [-35.2, 0.95, SIDING.rail + 1.2], 'metal_rust', { kind: 'block' });
  mb.box([-40.8, 0.95, SIDING.rail - 1.2], [-35.2, 1.2, SIDING.rail - 1.05], 'metal_rust', { kind: 'block' });
  mb.box([-40.8, 0.95, SIDING.rail + 1.05], [-35.2, 1.2, SIDING.rail + 1.2], 'metal_rust', { kind: 'block' });
  for (const wx of [-39.6, -36.4]) {
    for (const wz of [SIDING.rail - 1.02, SIDING.rail + 1.02]) mb.cylinder([wx, 0.45, wz - 0.12], [wx, 0.45, wz + 0.12], 0.45, 'metal_rust', { segs: 12 });
  }
  // The lamp over the lane. x is 0.1 m east of the pole: -22 sat on the gantry leg's east face (entombed, DS333).
  mb.prop('street_light', -22, GROUND_Y, -9.4, 0);
  mb.light([-21.9, 6.1, -10.9], { color: 0xcfe0f5, intensity: 150, range: 16, fixture: 'none' });
}

/** The silo bank: the plinth, the silos and the gatehouse whose door is the far spawn. */
function siloBank(mb) {
  for (const x of [-34, -22]) {
    mb.cylinder([x, 0, -27], [x, 13, -27], 3.2, 'steel_corrugated', { segs: 16 });
    mb.box([x - 2.3, 0, -29.3], [x + 2.3, 13, -24.7], 'steel_corrugated', { kind: 'wall' });
  }
  // The gatehouse at the outer end of the bank, its door facing in.
  mb.floor([-49, -37], [-43, -31], FLOOR_Y, 'concrete', { thickness: 0.3 });
  mb.floor([-49, -37], [-43, -31], 4.2, 'metal_corrugated', { thickness: 0.25 });
  const shed = { height: 4, thickness: 0.4, surface: 'metal_corrugated' };
  mb.wall([-49, -37], [-43, -37], shed);
  mb.wall([-49, -31], [-43, -31], { ...shed, openings: [{ at: 3, width: 3, head: 3, kind: 'door', frame: 'metal_corrugated' }] });
  mb.wall([-49, -37], [-49, -31], shed);
  mb.wall([-43, -37], [-43, -31], shed);
  mb.prop('power_pole', -45, GROUND_Y, -12.4, 0);
  mb.light([-46, 3.2, -34], { color: 0xffd2a0, intensity: 90, range: 10, fixture: 'none' });
  // The bank's service tank: a tall cylinder of water on the silos' quench line.
  mb.prop('water_tank', -40, GROUND_Y, -20, 0);
}

/** The cooling yard: a two-storey annexe with a stair, a mezzanine and an outside catwalk. */
function coolingYard(mb) {
  const x0 = ANNEXE.x0, x1 = ANNEXE.x1, z0 = ANNEXE.z0, z1 = ANNEXE.z1, mezz = ANNEXE.mezz;
  const top = 7.6;
  mb.floor([x0, z0], [x1, z1], FLOOR_Y, 'concrete', { thickness: 0.3 });
  // The shed: one tall storey, a mezzanine over its north half.
  const shed = { height: top, thickness: 0.4, surface: 'metal_corrugated' };
  mb.wall([x0, z0], [x1, z0], { ...shed });
  mb.wall([x0, z1], [x1, z1], { ...shed, openings: [{ at: 6, width: 4, head: 3.4, kind: 'door', frame: 'metal_corrugated' }] });
  mb.wall([x0, z0], [x0, z1], shed);
  // The east wall carries the door out to the catwalk, at the mezzanine's level.
  // The sill sits 6 cm under the mezzanine deck, so the wall head never shares the
  // deck's plane: the threshold is the floor, the wall is buried under it.
  mb.wall([x1, z0], [x1, z1], { ...shed, openings: [{ at: 3, width: 2, sill: mezz - 0.06, head: mezz + 2.4, kind: 'door', frame: 'metal_corrugated' }] });
  // The mezzanine, and the wall that closes the upper storey off from the tall south half.
  mb.floor([x0, z0], [x1, 8], mezz, 'metal_plate', { thickness: 0.3 });
  mb.wall([x0, 8], [x1, 8], { y: mezz, height: top - mezz, thickness: 0.4, surface: 'metal_corrugated', openings: [{ at: 10.6, width: 1.8, head: 2.4, kind: 'door', frame: 'metal_corrugated' }] });
  // The roof is a slab that swallows the wall heads: no two tops ever share a plane.
  mb.roof([x0, z0], [x1, z1], top - 0.3, 'metal_corrugated', { thickness: 0.6 });
  // The pillars of the shed, floor to roof.
  for (const x of [-39, -33]) {
    for (const z of [3, 6, 9, 12]) mb.box([x - 0.2, 0, z - 0.2], [x + 0.2, top - 0.05, z + 0.2], 'steel_plate', { kind: 'wall' });
  }
  // The stair up to the mezzanine, along the east wall.
  mb.stairs({ at: [-31.4, 0, 15], dir: '-z', rise: mezz, run: 7, width: 1.4, surface: 'metal_plate' });
  // The outside catwalk and the stair up to it: the flank over the yard.
  mb.floor([x1, 0.25], [x1 + 2.4, 8], mezz, 'metal_plate', { thickness: 0.25 });
  // The catwalk ends in a solid parapet: from it, no jump reaches the scrap bay below.
  mb.box([x1 - 0.05, mezz - 0.1, 0.3], [x1 + 2.45, mezz + 1.3, 0.6], 'metal_plate', { kind: 'wall' });
  for (let z = 1; z < 8; z += 2) mb.prop('railing', x1 + 2.4, mezz, z + 1, 90);
  mb.stairs({ at: [x1 + 1.2, 0, 14.7], dir: '-z', rise: mezz, run: 6.7, width: 1.3, surface: 'metal_plate' });
  mb.light([-36, 3.9, 6], { color: 0xffd2a0, intensity: 160, range: 20, fixture: 'none' });
  // The cooling racks in the yard behind it: low frames of cooling rails, crouch cover only.
  for (const x of [-46.5, -43.5]) mb.box([x - 0.25, GROUND_Y, 3], [x + 0.25, 1.2, 13], 'steel_plate', { kind: 'wall' });
  for (let z = 3; z <= 13; z += 2.5) mb.box([-46.75, 1.2, z - 0.12], [-43.25, 1.35, z + 0.12], 'steel_plate', { kind: 'block' });
}

/** The yard: the scrap bay, the plant, the cover and the lamps. */
function yardDressing(mb) {
  // The scrap bay along the yard's north edge.
  mb.prop('container_40', -43, GROUND_Y, -1.45, 0, { variant: 'red' });
  mb.prop('container_20', -33.5, GROUND_Y, -1.45, 0, { variant: 'grey' });
  mb.prop('container_20', -20.5, GROUND_Y, -1.45, 0, { variant: 'blue' });
  mb.prop('container_20', -13.5, GROUND_Y, -1.45, 0, { variant: 'green' });
  // The plant: the generator stands under the cooling rails, between their frames.
  mb.prop('generator', -45.2, GROUND_Y, 7, 0);
  mb.prop('cable_spool', -12.5, GROUND_Y, 3.5, 0);
  mb.prop('cargo_truck', -16.5, GROUND_Y, 6.5, 90, { variant: 'olive' });
  mb.prop('forklift', -22.5, GROUND_Y, 13.5, 0, { variant: 'yellow' });
  // Cover in the open yard.
  mb.prop('pallet_stack', -40.8, FLOOR_Y, 11.5, 0);
  mb.prop('pallet_stack', -25.5, GROUND_Y, 10.5, 0);
  mb.prop('pallet_stack', -14, GROUND_Y, 2.5, 0);
  mb.prop('sandbag_wall', -25.5, GROUND_Y, 12.5, 0);
  mb.prop('sandbag_wall', -12.5, GROUND_Y, 11.5, 0);
  mb.prop('jersey_barrier', -35.5, FLOOR_Y, 10.5, 90);
  mb.prop('jersey_barrier', -38.5, FLOOR_Y, 12.5, 0);
  mb.prop('rubble_pile', -47, GROUND_Y, 14.2, 0);
  mb.prop('rubble_pile', -12.5, GROUND_Y, 17.5, 0);
  // The lamps and the poles.
  mb.prop('street_light', -16, GROUND_Y, 12.6, 0);
  mb.light([-16, 6.1, 11.1], { color: 0xcfe0f5, intensity: 140, range: 18, fixture: 'none' });
  mb.prop('power_pole', -27.5, GROUND_Y, -2.6, 0);
  mb.prop('power_pole', -44, GROUND_Y, -3.6, 0);
  mb.prop('pipe_run', -30.2, 2.2, 2, 90);
  mb.prop('pipe_run', -30.2, 2.2, 6, 90);
}

/** The slag pit: the floor of cooled slag, the spoil heaps and the slag fires. */
function slagPit(mb) {
  mb.floor([SLAG.x0, SLAG.z0], [SLAG.x1, SLAG.z1], FLOOR_Y, 'concrete_dark', { thickness: 0.3 });
  // The spoil heaps: a line across the pit, with the west gap the alpha spawn looks through.
  for (const x of [-46.5, -43, -33, -29.5, -26, -22.5, -19]) mb.prop('rubble_pile', x, FLOOR_Y, 23.5, 0);
  mb.prop('rubble_pile', -38, FLOOR_Y, 19, 0);
  mb.prop('rubble_pile', -16.5, FLOOR_Y, 24.5, 0);
  // One fire carries the pit's lamp, the other carries its own glow: the map's sixteen
  // lights are spent (MAP_MAX_LIGHTS), so the pit is lit by the yard lamp below.
  mb.prop('burning_barrel', -40.5, FLOOR_Y, 20.5, 0, { light: false });
  mb.light([-38, 4.4, 24], { color: 0xff9a4a, intensity: 120, range: 18, fixture: 'none' });
  mb.prop('burning_barrel', -21, FLOOR_Y, 28.5, 0);
  mb.prop('cable_spool', -30, FLOOR_Y, 29.5, 0);
  mb.prop('pallet_stack', -24, GROUND_Y, 14.8, 0);
  mb.prop('jersey_barrier', -35, FLOOR_Y, 28.5, 0);
  mb.prop('container_20', -16.5, FLOOR_Y, 28.9, 90, { variant: 'orange' });
}

// ------------------------------------------------------------ the wear ---

/**
 * Ground decal table: rows of [kind, x, z, width, height, rotDeg = 0, opacity = 0.5, y = 0].
 * Wear only, never lettering: Foundry's brief carries no signage.
 */
function marks(b, rows) {
  for (const [kind, x, z, w, h, rot = 0, opacity = 0.5, y = 0] of rows) {
    b.decal(kind, [x, y, z], { size: [w, h], rot, opacity });
  }
}

/** The west half's wear: the rail, the yard's traffic, the annexe, the slag pit. Mirrored. */
function groundWear(mb) {
  marks(mb, [
    // The siding: spill under the gantry, wheel marks along the rail, the ballast breaking up.
    ['oil_stain', -32, -8.2, 2.0, 1.4, 20, 0.5, 0],
    ['tyre_marks', -26, -5.8, 4.5, 1.0, 0, 0.4, 0],
    ['crack', -45, -6.6, 2.6, 0.9, 35, 0.45, 0],
    ['patch', -38, -8.1, 1.8, 1.1, 5, 0.4, 0],
    // The yard: where the truck and the forklift stand and turn, on the gravel.
    ['tyre_marks', -16.5, 4.6, 5.5, 1.2, 90, 0.4, GROUND_Y],
    ['tyre_marks', -22.5, 11.2, 4.5, 1.1, 0, 0.35, GROUND_Y],
    ['oil_stain', -16.8, 8.2, 1.8, 1.3, 70, 0.55, GROUND_Y],
    ['oil_stain', -22.8, 14.6, 1.3, 1.0, 30, 0.45, GROUND_Y],
    ['puddle', -20.5, 7.2, 2.2, 1.5, 0, 0.5, GROUND_Y],
    ['crack', -27.5, 6.4, 2.8, 1.2, 15, 0.45, GROUND_Y],
    ['patch', -44.5, 3.2, 2.0, 1.3, 8, 0.4, GROUND_Y],
    ['oil_stain', -13.2, 4.2, 1.4, 1.0, 100, 0.45, GROUND_Y],
    // The cooling yard floor, and the slag pit's soot and spills.
    ['oil_stain', -36, 5.2, 1.6, 1.1, 45, 0.45, 0],
    ['crack', -34.2, 11.3, 2.4, 1.0, 20, 0.4, 0],
    ['patch', -38.5, 13.2, 1.6, 1.0, 0, 0.35, 0],
    ['scorch', -40.5, 20.5, 2.4, 2.4, 0, 0.55, 0],
    ['crack', -30, 25.2, 3.0, 1.2, 60, 0.45, 0],
    ['oil_stain', -24.8, 21.8, 1.6, 1.2, 15, 0.45, 0],
    ['patch', -44, 26.4, 2.2, 1.4, 10, 0.4, 0],
  ]);
}

// ------------------------------------------------------------- gameplay ---

/**
 * The spawns. ALPHA in the south-west behind the spoil heaps, BRAVO at the silo bank's
 * gatehouse in the north-east: opposite corners of the lot, so both teams have the same
 * run to the hall and a near way and a far way in.
 */
function spawns(b) {
  // DS288 pacing: both corners stand ~8 m further in, each spawn moved toward the centre —
  // the lot is open at both corners, so the full move fits where the screened strips of the
  // other maps cannot take it (tests/map-transit). A few spawns stand a metre off their
  // straight line: the free-for-all spawns at (-36, 16) and (40, -10) face the corners, and
  // no team spawn may stand in their 10-degree cones (tests/map-spawn-facing). The rows run
  // across the view, so no spawn of one row ever faces another.
  const alpha = [
    [-39.5, 23.5], [-38.4, 23.4], [-37.2, 22.8], [-34.6, 23.3], [-34.9, 22.2],
    [-39.7, 25.3], [-38.5, 25.2], [-37.9, 26.1], [-37.7, 24.5], [-34.1, 25],
  ];
  for (const [x, z] of alpha) b.spawn('alpha', x, FLOOR_Y, z, -90);
  // Two rows of five south-west of the gatehouse door, each man facing the centre.
  const bravo = [
    [37.2, -25, 124], [38.7, -25.1, 123], [39.6, -25.6, 123], [40.6, -25.2, 122], [41.1, -26.2, 123],
    [37.6, -23, 121], [39, -23.1, 121], [40, -23.2, 120], [41, -23.2, 120], [42.4, -23.3, 119],
  ];
  for (const [x, z, yaw] of bravo) b.spawn('bravo', x, FLOOR_Y, z, yaw);
  // The free-for-all holds the three lanes and the hall: no two of them share a view down
  // a lane, so nobody starts a duel on the spawn.
  const ffa = [
    [-47, -4.6, 0, GROUND_Y], [-33, -10.5, 0, GROUND_Y], [-24, -4.5, 0, GROUND_Y],
    [40, -10, 0, GROUND_Y], [33, -10.5, 0, GROUND_Y], [24, -4.5, 0, GROUND_Y],
    [-28.8, 7, 180, ANNEXE.mezz], [-21, 8, 0, GROUND_Y], [-11, 12.5, 0, GROUND_Y],
    [28.8, 7, 180, ANNEXE.mezz], [21, 8, 0, GROUND_Y], [11, 12.5, 0, GROUND_Y],
    [-36, 16, 180, FLOOR_Y], [-20, 16, 180, FLOOR_Y], [20, 16, 180, FLOOR_Y], [36, 16, 180, FLOOR_Y],
    [-20, -20, 180, FLOOR_Y], [20, -20, 180, FLOOR_Y],
    [-36, 4.4, 90, ANNEXE.mezz], [36, 4.4, 90, ANNEXE.mezz],
    [0, 8, 0, FLOOR_Y], [0, -8, 180, FLOOR_Y],
  ];
  for (const [x, z, yaw, y] of ffa) b.spawn('ffa', x, y, z, yaw);
}

/** The zones: the three lanes and the landmarks, west and east. */
function zones(b) {
  b.zone('silo_w', 'SILO BANK', [LOT.x0, LOT.z0], [-10.25, BANK.z1]);
  b.zone('silo_e', 'SILO BANK', [10.25, LOT.z0], [LOT.x1, BANK.z1]);
  b.zone('bank_c', 'SILO BANK', [-10.25, LOT.z0], [10.25, BANK.z1]);
  b.zone('siding_w', 'SIDING', [LOT.x0, BANK.z1], [-10.25, SIDING.z1]);
  b.zone('siding_e', 'SIDING', [10.25, BANK.z1], [LOT.x1, SIDING.z1]);
  b.zone('yard_w', 'YARD', [LOT.x0, SIDING.z1], [-10.25, ANNEXE.z0]);
  b.zone('yard_e', 'YARD', [10.25, SIDING.z1], [LOT.x1, ANNEXE.z0]);
  b.zone('hall_n', 'CASTING HALL', [-10.25, BANK.z1], [10.25, CENTRE_LINE.z - PIT.z1 - KERB.thickness]);
  b.zone('pit', 'POUR PIT', [PIT.x0 - KERB.thickness, CENTRE_LINE.z - PIT.z1 - KERB.thickness], [PIT.x1 + KERB.thickness, CENTRE_LINE.z + PIT.z1 + KERB.thickness]);
  b.zone('hall_w', 'CASTING HALL', [-10.25, CENTRE_LINE.z - PIT.z1 - KERB.thickness], [PIT.x0 - KERB.thickness, CENTRE_LINE.z + PIT.z1 + KERB.thickness]);
  b.zone('hall_e', 'CASTING HALL', [PIT.x1 + KERB.thickness, CENTRE_LINE.z - PIT.z1 - KERB.thickness], [10.25, CENTRE_LINE.z + PIT.z1 + KERB.thickness]);
  b.zone('hall_s', 'CASTING HALL', [-10.25, CENTRE_LINE.z + PIT.z1 + KERB.thickness], [10.25, HALL.z1]);
  b.zone('cool_w', 'COOLING YARD', [LOT.x0, ANNEXE.z0], [-27.6, ANNEXE.z1]);
  b.zone('cool_e', 'COOLING YARD', [27.6, ANNEXE.z0], [LOT.x1, ANNEXE.z1]);
  b.zone('yard_w2', 'YARD', [-27.6, ANNEXE.z0], [-10.25, ANNEXE.z1]);
  b.zone('yard_e2', 'YARD', [10.25, ANNEXE.z0], [27.6, ANNEXE.z1]);
  b.zone('yard_c', 'YARD', [-10.25, HALL.z1], [10.25, ANNEXE.z1]);
  b.zone('slag_w', 'SLAG PIT', [LOT.x0, ANNEXE.z1], [-10.25, LOT.z1]);
  b.zone('slag_e', 'SLAG PIT', [10.25, ANNEXE.z1], [LOT.x1, LOT.z1]);
  b.zone('slag_c', 'SLAG PIT', [-10.25, ANNEXE.z1], [10.25, LOT.z1]);
}
