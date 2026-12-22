// Beacon Point: a decommissioned coastal lighthouse at blue hour (the seventh UNKNEEL map).
// Authored at final size (no stretch): every coordinate below is a world coordinate.
// North is -Z, east is +X. The open sea is to the south, the headland to the north.
//
//   THE HEADLAND (north, turf at y = 0)            THE ROCKS (south, shelf at y = -6)
//   +-------------------------------------+        +-------------------------------------+
//   |  signal station   ALPHA            |        |  the west shore    the cliff steps  |
//   |   keeper's house       TOWER  court|  cliff |  the bay        BRAVO  boathouse    |
//   |  cliff steps            haul road   |  trench|                    the slipway     |
//   +-------------------------------------+        +-------------------------------------+
//
// THE LANES: (1) the WEST - the cliff steps, the switchback cut into the west
// tongue, then the shore; (2) the CENTRE - the tower spine and the stair trench
// under the tower, the only line down the cliff face in the middle; (3) the EAST -
// the haul road, the ramp that comes down the east side to the same shore.
// THE CONTESTED MIDDLE: the beacon court, the open ground at the tower's foot with
// the stair trench cut through it. It is the middle of the site in every sense - the
// middle lane crosses it, and both teams stand on it within five seconds of the
// first shot. The two flank lanes are the rotations round it.
//
// THE SIGNATURE (one feature, one rule): the tower. It stands on the cliff edge with
// its gallery nine and a half metres over the turf and the rocks six metres under it,
// and the stair that joins the two is cut into the cliff in front of it.
// THE RULE: the middle of the map is fought from the tower's foot and never across
// the cliff. The trench breaks the cliff edge in the middle, so the west steps and
// the east ramp can never see each other; the only place the headland and the rocks
// meet is the tower's yard, under the gallery.

import { MapBuilder } from './builder.js';

const BLURB = "A decommissioned coastal lighthouse at blue hour. A cliff-top tower, the keeper's house, a boathouse on the slipway and the rocks below.";

/** The whole site: the headland in the north, the rocks and the sea in the south. */
export const HEAD = Object.freeze({ x0: -34, x1: 34, z0: -30, z1: 30 });
/** The turf of the headland, the rock shelf under it, the tower's gallery. */
export const LEVEL = Object.freeze({ rock: -6, turf: 0, gallery: 9.7 });
/** The cliff edge: the plateau's south face, and the two tongues that run past it. */
export const CLIFF = Object.freeze({ face: -6, west: 2, east: 0 });
/** The lighthouse: a tapered tower, its gallery, its lamp room. */
export const TOWER = Object.freeze({ x0: -4.5, x1: 4.5, z0: -22, z1: -13, deck: 9.4, gallery: 9.7 });
/** The keeper's house: two storeys, an internal stair, the balcony over the court. */
export const HOUSE = Object.freeze({ x0: -31, x1: -19, z0: -24, z1: -14, floor: -0.02, upper: 3.32 });
/** The boathouse on its slipway, down on the rock shelf in the south-east. */
export const BOAT = Object.freeze({ x0: 18, x1: 30, z0: 4, z1: 14, deck: -5, slip: 22 });
/** The beacon court: the contested middle, the open ground at the tower's foot. */
export const COURT = Object.freeze({ x0: -12, x1: 12, z0: -13, z1: -6 });
/** The stair trench cut into the cliff face, under the tower. */
export const TRENCH = Object.freeze({ x0: -1.5, x1: 1.5, z0: -13, z1: -6 });
/**
 * The three lanes: the walked route from ALPHA's yard to BRAVO's boathouse, as the
 * ground points it passes. Each lane comes down the cliff in its own way, and the
 * middle one crosses the contested court.
 */
export const LANES = Object.freeze({
  west: Object.freeze({
    name: 'CLIFF STEPS',
    path: Object.freeze([
      [-23.38, 0, -28.38], [-18.88, 0, -28.38], [-14.38, 0, -28.38], [-10.38, 0.9, -27.88],
      [-8.88, 0, -24.88], [-11.88, 0, -23.38], [-14.38, 0, -21.38], [-18.63, 0, -21.13],
      [-18.63, 0, -16.63], [-20.13, 0, -13.63], [-24.63, 0, -13.63], [-26.13, 0, -10.63],
      [-26.13, -0.02, -6.13], [-26.13, -2.81, -1.63], [-26.13, -6, 3.13], [-21.88, -5.65, 3.38],
      [-17.38, -6, 3.38], [-12.88, -6, 3.38], [-8.38, -6, 3.38], [-4.38, -6, 3.88],
      [0.13, -6, 3.88], [4.63, -6, 3.88], [9.13, -6, 3.88], [13.63, -6, 3.88],
      [17.88, -5, 4.13], [20.63, -5, 5.88], [20.63, -5, 6.38],
    ]),
  }),
  centre: Object.freeze({
    name: 'TOWER SPINE',
    path: Object.freeze([
      [-23.38, 0, -28.38], [-20.13, 0, -28.38], [-16.88, 0, -28.38], [-14.13, 1.05, -27.88],
      [-10.88, 0.9, -27.88], [-7.63, 0, -27.88], [-6.38, 0, -25.88], [-4.88, 2.57, -24.13],
      [-4.88, 0, -20.88], [-4.88, 0, -17.63], [-4.88, 0, -14.38], [-3.38, 0, -12.63],
      [-0.13, 0, -12.63], [-0.13, -3, -8.38], [-0.13, -5.8, -5.88], [-0.13, -6, -2.63],
      [-0.13, -6, 0.63], [-0.13, -6, 3.88], [3.13, -5.3, 3.88], [6.38, -6, 3.88],
      [9.63, -6, 3.88], [12.88, -6, 3.88], [16.13, -6, 3.88], [19.13, -5, 4.13],
      [20.63, -5, 5.88], [20.63, -5, 6.38],
    ]),
  }),
  east: Object.freeze({
    name: 'HAUL ROAD',
    path: Object.freeze([
      [-23.38, 0, -28.38], [-19.13, 0, -28.38], [-14.88, 0, -28.38], [-11.13, 0, -27.88],
      [-6.88, 0, -27.88], [-2.63, 0, -27.88], [1.63, 0, -27.88], [5.88, 0, -27.88],
      [10.13, 0, -27.88], [14.38, 0, -27.88], [18.63, 0, -27.88], [21.63, 0, -26.63],
      [25.88, 0, -26.63], [30.13, 0, -26.63], [30.88, 0, -23.13], [30.88, 0, -18.88],
      [30.88, 0, -14.63], [31.38, 0, -10.88], [31.38, 0, -6.63], [31.38, 0, -2.38],
      [31.38, -0.72, 1.88], [31.38, -3, 6.38], [29.88, -5, 8.13], [27.38, -5, 6.38],
      [23.13, -5, 6.38], [20.63, -5, 6.38],
    ]),
  }),
});

const GROUND_Y = -7.6;   // the sea bed
const ROCK_Y = -6;       // the rock shelf
const TURF_Y = 0;        // the headland
const EAVE = 3.2;        // the height of the house's ground storey

/** @returns {import('../types.js').MapDef} */
export function build() {
  const b = new MapBuilder({ id: 'beacon', name: 'Beacon Point', blurb: BLURB });
  b.bounds([HEAD.x0, -9, HEAD.z0], [HEAD.x1, 14, HEAD.z1]);
  b.lighting({
    timeOfDay: 'blue hour',
    skyMeasured: { irradiance: 6.559889902412848, median: 1.0264291763305664, rgb: [5.681, 6.688, 7.879] },
    // The sun is a hand's width over the headland in the east-north-east: the last of it
    // lays a cold band on the tower and the sea and leaves the ground in the sky's own light.
    // It is LOW (0.31 of the vertical) but it is not under the horizon: at blue hour the
    // ground has to be read, and a sun that only lit the sky left the turf black.
    sunDir: [0.52, 0.31, -0.42],
    sunColor: 0xa8bce6,
    sunIntensity: 2.8,
    skyTurbidity: 8,
    skyRayleigh: 2.6,
    skyMie: 0.008,
    skyMieG: 0.82,
    skyClouds: 0.38,
    // The sky's fill stays under 0.36 of the sun (tests/engine-render): the shade side
    // reads as shade, but a blue shade, never a black one. It sits as high as the rule
    // allows, because on this map the shade IS most of the ground.
    ambientIntensity: 0.96,
    interiorAmbient: 0.22,
    // The ground's own light: the pale gravel and the dry turf throw a dim warm bounce back up at
    // everything that faces down or sideways. Without it the tower's south face - the whole back of
    // the middle of the map, the wall a player stands against - went to a seventh of its sunlit one
    // (13.6 against 95.1 on the 2026-12-07 stills), and an enemy against it could not be read. The
    // bounce lights only the downward half of the world, so the sky and the sunlit ground keep their
    // own brightness. Its light stays under the sun's, the way Cordon's does.
    groundBounce: { color: 0x8a7d6a, intensity: 8 },
    // The sea haze: the far end of the shore fades into the night rather than into nothing.
    fogColor: 0x2b3b55,
    fogDensity: 0.0072,
    exposure: 1.38,
    // A shade that keeps its bite but lets the ground out of the dark, and corners that fall
    // away without swallowing the lanes.
    // Blue-hour identity: indigo shade under a cool horizon split, a low sun's modest glare.
    grade: { temperature: -0.32, tint: 0.02, contrast: 1.2, saturation: 0.94, splitShadow: [-0.035, -0.002, 0.05], splitLight: [0.03, 0.008, -0.03], sunGlare: 0.35, vignette: 0.33 },
    windDir: [0.82, 0.57],
    windStrength: 0.95,
    dust: 0.22,
    ambience: 'harbour',
    // Audit next tier: over the sea, so the harbour set beyond the walls (containers, quay
    // cranes, tank farms, a far-shore skyline) instead of the range woodland.
    backdrop: 'harbour',
  });

  terrain(b);
  b.seal();
  tower(b);
  keeperHouse(b);
  boathouse(b);
  signalStation(b);
  dressing(b);
  weathering(b);
  groundWear(b);
  spawns(b);
  zones(b);
  b.siteOf('beacon_court');
  b.siteOf('north_headland'); // Demolition site B (Tier 2.1)
  // Stronghold hardpoints (6.11): north headland, beacon court, cliff ledge, rock shelf.
  b.hardpointOf('north_headland').hardpointOf('beacon_court').hardpointOf('cliff_ledge_c').hardpointOf('rock_shelf');
  // THE FLIGHT: once round the site with the lighthouse always in frame. It starts on the west
  // shore, drops out over the rocks, comes in low over the water (the hero shot: the tower against
  // the last of the sun), runs east past the slipway and the boathouse, climbs the haul road,
  // crosses the turf north of the tower and comes down over the keeper's house. Every shot's view
  // turns the same way round - the yaws advance one way only and never back on themselves - so
  // the camera pans instead of whipping: the view turns at 6.1 degrees a second, where the game's
  // other maps fly between 4.9 and 9.7.
  b.cinematic([
    { pos: [-26, 4.5, -2], look: [0, 9.5, -17] },
    { pos: [-15, 3.2, 17], look: [0, 10.5, -17] },
    { pos: [-8, 1.8, 25], look: [0, 10.5, -17] },
    { pos: [14, 6.0, 26], look: [0, 11.0, -16] },
    { pos: [26, 7.0, 10], look: [0, 9.7, -17] },
    { pos: [25.5, 6.5, -16.5], look: [0, 12.0, -17] },
    { pos: [18, 7.0, -24], look: [0, 12.5, -17] },
    { pos: [10, 8.0, -28], look: [0, 10.5, -18] },
    { pos: [-6, 8.5, -28], look: [-3, 9.5, -18] },
  ]);
  return b.finish();
}

// ------------------------------------------------------------- the land ---

/** The sea bed, the rock shelf, the headland and the cliff between them. */
function terrain(b) {
  // The sea bed under everything: it closes the floor of the bounds.
  b.floor([-36, -32], [36, 32], GROUND_Y, 'sand', { thickness: 1.4 });
  // The rock shelf, split so the slipway can cut through it to the water.
  b.floor([-36, -6], [36, 14], ROCK_Y, 'gravel', { thickness: 1.6 });
  b.floor([-36, 14], [20, 20], ROCK_Y, 'gravel', { thickness: 1.6 });
  b.floor([28, 14], [36, 20], ROCK_Y, 'gravel', { thickness: 1.6 });

  // The headland: a piece of rock with the turf on top of it.
  land(b, -34, -30, -1.5, -6);     // the north-west, the signal station and the house
  const landing = TRENCH.z0 + 1.4;
  land(b, TRENCH.x0, -30, TRENCH.x1, landing);
  land(b, 1.5, -30, 34, -6);       // the north-east, the haul road
  land(b, -34, -6, -27, 2);        // the west tongue, west of the cliff steps
  land(b, -25, -6, -12, 2);        // the west tongue, east of the cliff steps
  land(b, 14, -6, 34, 0);          // the east platform, where the haul road lands

  // End both kerbs before the landing so a standing player can turn at the tower wall.
  b.box([TRENCH.x0 - 0.2, TURF_Y, landing], [TRENCH.x0, TURF_Y + 0.4, TRENCH.z1], 'granite', { kind: 'wall' });
  b.box([TRENCH.x1, TURF_Y, landing], [TRENCH.x1 + 0.2, TURF_Y + 0.4, TRENCH.z1], 'granite', { kind: 'wall' });
  b.stairs({ at: [0, ROCK_Y, CLIFF.face], dir: '-z', rise: TURF_Y - ROCK_Y, run: CLIFF.face - landing, width: TRENCH.x1 - TRENCH.x0, surface: 'granite' });

  // The cliff steps: the switchback cut into the west tongue. Its top step lands on
  // the headland a hand's width past the lip.
  b.stairs({ at: [-26, ROCK_Y, 2.4], dir: '-z', rise: 5.98, run: 8.4, width: 1.8, surface: 'granite' });

  // The haul road: the ramp down the east side, from the headland to the same shore.
  b.ramp({ at: [32, ROCK_Y, 12], dir: '-z', rise: 6, run: 12, width: 3.2, surface: 'gravel' });

  // Tuck the sea under the slipway at the revetment and carry it out to the horizon.
  b.water(-6.9, [-160, 19.9], [160, 220]);
  // A way out at the west shore as well as the slipway in the east. The last tread
  // meets the shelf, one walkable step below the top of the revetment.
  b.stairs({ at: [-21, GROUND_Y, 23.2], dir: '-z', rise: ROCK_Y - GROUND_Y, run: 3.2, width: 3, surface: 'granite' });
  // The revetments: the sea wall along the shore and the ends of the rock shelf.
  // They keep the sea out of the map and give the shore an edge to fight along.
  b.box([-34, -6.9, 2.1], [-33.4, -5.8, 19.8], 'granite', { kind: 'wall' });
  b.box([33.4, -6.9, 0.1], [34, -5.8, 19.8], 'granite', { kind: 'wall' });
  b.box([-33.9, ROCK_Y, 19.4], [20, -5.7, 19.9], 'granite', { kind: 'wall' });
  b.box([28, ROCK_Y, 19.4], [33.9, -5.7, 19.9], 'granite', { kind: 'wall' });
}

/**
 * One piece of the headland: the rock of the cliff, and the turf on top of it.
 * @param {import('./builder.js').MapBuilder} b
 */
function land(b, x0, z0, x1, z1) {
  b.box([x0, -7.8, z0], [x1, -0.25, z1], 'granite', { kind: 'block' });
  // The turf is tinted pale and dry (the tint replaces the surface's average colour, so the
  // texture keeps its tracks and its stones): at blue hour the default dark earth reads black,
  // and the ground of a map people fight over has to read.
  b.floor([x0, z0], [x1, z1], TURF_Y, 'dirt', { thickness: 0.25, tint: 0xb0a184 });
}

// ------------------------------------------------------------ the tower ---

/** The lighthouse: a tapered tower, the gallery round it, the lamp room, the stair up. */
function tower(b) {
  // Five courses of stone, each a little narrower than the one below: the tower
  // carries its own batter, so it reads as a tower and not as a block.
  const stages = [
    [-4.5, -22, 4.5, -13, 0, 2],
    [-4.1, -21.6, 4.1, -13.4, 2, 4],
    [-3.7, -21.2, 3.7, -13.8, 4, 6],
    [-3.3, -20.8, 3.3, -14.2, 6, 8],
    [-2.9, -20.4, 2.9, -14.6, 8, TOWER.deck],
  ];
  for (const [x0, z0, x1, z1, y0, y1] of stages) {
    b.box([x0, y0, z0], [x1, y1, z1], 'granite', { kind: 'wall' });
  }
  // Each course is a step's width narrower than the one below, so the ledges between them ring the
  // tower. They are a look, not a way up: a player clip over the whole shaft keeps a gap jump from
  // opening them (and the tower's flank) as a ladder, and the gallery stays the stair's alone. The
  // clip stops under the gallery deck, which is the one walkable top of the tower.
  b.clip([-4.5, 2, -22], [4.5, TOWER.deck, -13]);
  // The gallery: the corbelled balcony that rings the tower, and its rail.
  b.floor([-5.6, -23.1], [5.6, -11.9], TOWER.gallery, 'metal_plate', { thickness: 0.3 });
  // The north rail leaves a gap at x = 1..3.4: that is where the stair arrives.
  for (const x of [-4.4, -2.2, 0, 4.4]) b.prop('railing', x, TOWER.gallery, -23.05, 0);
  for (const x of [-4.4, -2.2, 0, 2.2, 4.4]) b.prop('railing', x, TOWER.gallery, -11.95, 0);
  for (const z of [-21.6, -19.2, -16.8, -14.4]) {
    b.prop('railing', -5.55, TOWER.gallery, z, 90);
    b.prop('railing', 5.55, TOWER.gallery, z, 90);
  }
  // The lamp room: glazed on four sides, open to the gallery through the north door.
  b.box([-2.4, TOWER.gallery, -18.4], [-0.9, 11.9, -18.2], 'glass', { kind: 'wall' });
  b.box([0.9, TOWER.gallery, -18.4], [2.4, 11.9, -18.2], 'glass', { kind: 'wall' });
  b.box([-2.4, 11.9, -18.4], [2.4, 12.4, -18.2], 'metal_plate', { kind: 'wall' });
  b.box([-2.4, TOWER.gallery, -13.8], [2.4, 12.4, -13.6], 'glass', { kind: 'wall' });
  b.box([-2.6, TOWER.gallery, -18.6], [-2.4, 12.4, -13.4], 'glass', { kind: 'wall' });
  b.box([2.4, TOWER.gallery, -18.6], [2.6, 12.4, -13.4], 'glass', { kind: 'wall' });
  // The roof: three courses of slate, each smaller than the one below.
  b.box([-2.8, 12.4, -18.8], [2.8, 13, -13.2], 'metal_corrugated', { kind: 'roof' });
  b.box([-2, 13, -18], [2, 13.6, -14], 'metal_corrugated', { kind: 'roof' });
  b.box([-1.2, 13.6, -17.2], [1.2, 14, -14.8], 'metal_corrugated', { kind: 'roof' });
  // The stair up the north face: one straight flight from the turf to the gallery,
  // its top step flush with the gallery's edge.
  b.stairs({ at: [-7, TURF_Y, -23.9], dir: '+x', rise: TOWER.gallery, run: 9.7, width: 1.6, surface: 'metal_plate' });
  // The beacon's own light, still turning over the water.
  b.light([0, 11.4, -16], { color: 0xcfe4ff, intensity: 220, range: 30, fixture: 'none' });
  b.light([0, 10.4, -16], { color: 0xbcd4f5, intensity: 90, range: 14, fixture: 'none' });
}

// ------------------------------------------------------ the keeper's house ---

/** The keeper's house: two storeys of stone, an internal stair, the balcony. */
function keeperHouse(b) {
  const { x0, x1, z0, z1, floor, upper } = HOUSE;
  // The ground storey: the room you come in out of the weather, and the stair up.
  b.room([x0, z0], [x1, z1], {
    y: floor,
    height: EAVE - floor,
    openings: {
      n: [{ at: 4, width: 1.5, head: 2.2, kind: 'door', frame: 'wood_planks' }],
      s: [{ at: 6.5, width: 1.5, head: 2.2, kind: 'door', frame: 'wood_planks' }],
      e: [{ at: 5, width: 1.6, sill: 0.45, head: 1.85, kind: 'window' }],
      w: [{ at: 6, width: 1.6, sill: 0.45, head: 1.85, kind: 'window' }],
    },
  });
  // The upper storey: the keeper's rooms, and the balcony over the court.
  b.room([x0, z0], [x1, z1], {
    y: upper,
    height: 6.4 - upper,
    openings: {
      n: [{ at: 8, width: 1.6, sill: 0.45, head: 1.85, kind: 'window' }],
      s: [{ at: 3, width: 1.6, sill: 0.45, head: 1.85, kind: 'window' }],
      e: [{ at: 4, width: 1.8, head: 2.2, kind: 'door', frame: 'wood_planks' }],
      w: [{ at: 4, width: 1.6, sill: 0.45, head: 1.85, kind: 'window' }],
    },
  });
  // The floors: the ground slab under the storey and the upper slab between them.
  b.floor([x0, z0], [x1, z1], floor, 'wood_planks', { thickness: 0.12 });
  b.floor([x0, z0], [x1, z1], upper, 'wood_planks', {
    thickness: 0.12,
    hole: { min: [-27.8, -20.5], max: [-26.2, -16.6] },
  });
  // The stair from the ground floor up through the hole in the upper floor.
  b.stairs({ at: [-27, floor, -16.8], dir: '-z', rise: upper - floor, run: 3.34, width: 1.4, surface: 'wood_planks' });
  // The roof and its chimney.
  b.roof([x0, z0], [x1, z1], 6.4, 'metal_corrugated', { thickness: 0.3 });
  b.box([-23.4, 6.5, -20.6], [-22.2, 8.6, -19.4], 'brick', { kind: 'wall' });
  // The balcony: a railed gallery along the east wall, over the cliff.
  b.floor([x1, -22.5], [x1 + 1.8, -15.5], upper, 'metal_plate', { thickness: 0.12 });
  for (const z of [-22, -20, -18, -16]) b.prop('railing', x1 + 1.75, upper, z, 90);
  // The lamps of the two rooms.
  b.light([-25, 2.7, -19], { color: 0xffd2a0, intensity: 55, range: 12, fixture: 'bulb' });
  b.light([-27, 5.9, -19], { color: 0xffcf9a, intensity: 38, range: 10, fixture: 'bulb' });
}

// -------------------------------------------------------- the boathouse ---

/** The boathouse: a timber shed on a stone plinth, its slipway running into the sea. */
function boathouse(b) {
  const { x0, x1, z0, z1, deck, slip } = BOAT;
  // The plinth: the shed stands a metre above the rock, so the floor is a perch.
  b.box([x0 - 0.4, -6.4, z0 - 0.4], [x1 + 0.4, deck, z1 + 0.4], 'concrete', { kind: 'block' });
  // Walk in from the shore through the open north face, between the deck stores.
  b.stairs({ at: [24, ROCK_Y, 2.1], dir: '+z', rise: deck - ROCK_Y, run: 1.5, width: 5, surface: 'concrete' });
  // The shed: timber walls on three sides, the sea side open to the slipway. The walls
  // stand on the plinth, so the shed is a room over the deck, and it is TALL: the slipway
  // door takes a boat with her mast stepped, and the eaves stand above the headland, so
  // the boathouse is a mark you can see from the cliff.
  const shed = { thickness: 0.3, surface: 'wood_planks', height: 7.4, y: deck };
  b.wall([x0, z0], [x0, z1 - 0.3], shed);
  b.wall([x1, z0], [x1, z1 - 0.3], shed);
  b.wall([x0 + 0.15, z1], [x1 - 0.15, z1], { ...shed, openings: [{ at: 5.85, width: 8, head: 7.0, kind: 'door', frame: 'wood_planks' }] });
  // The lintel over the open north face.
  b.box([x0 + 0.15, deck + 7.0, z0 - 0.15], [x1 - 0.15, deck + 7.4, z0 + 0.15], 'wood_planks', { kind: 'wall' });
  // The roof: corrugated sheet over the whole shed.
  b.roof([x0 - 0.5, z0 - 0.5], [x1 + 0.5, z1 + 0.5], deck + 7.4, 'metal_corrugated', { thickness: 0.25 });
  // Reach the sea bed, not just the water's surface, for a walkable way back ashore.
  b.ramp({ at: [24, GROUND_Y, slip], dir: '-z', rise: deck - GROUND_Y, run: slip - (z1 + 0.4), width: 8, surface: 'concrete' });
  // The working light over the slipway and the lamp in the shed.
  b.light([24, -1.6, 9], { color: 0xffd2a0, intensity: 70, range: 14, fixture: 'bulb' });
  b.light([24, -3.6, 17], { color: 0xcfe0f5, intensity: 45, range: 12, fixture: 'none' });
}

// ----------------------------------------------------- the signal station ---

/** The signal station: the stone hut and the wall that made ALPHA's yard. */
function signalStation(b) {
  // The east door opens to the yard; the south door lines up with the keeper's house.
  const hut = { thickness: 0.35, surface: 'granite', height: 3.02 };
  b.wall([-33, -29.325], [-25, -29.325], hut);
  b.wall([-33, -24.375], [-25, -24.375], { ...hut, openings: [{ at: 6, width: 1.5, head: 2.3, kind: 'door', frame: 'metal_corrugated' }] });
  b.wall([-32.825, -29.15], [-32.825, -24.55], hut);
  b.wall([-25.175, -29.15], [-25.175, -24.55], { ...hut, openings: [{ at: 2.35, width: 1.6, head: 2.3, kind: 'door', frame: 'metal_corrugated' }] });
  b.roof([-33.3, -29.8], [-24.7, -23.9], 3, 'metal_corrugated', { thickness: 0.25 });
  // The wall of the station yard: it is the cover ALPHA starts behind.
  b.box([-33, TURF_Y, -23.8], [HOUSE.x0, TURF_Y + 1.4, -23.4], 'granite', { kind: 'wall' });
  b.box([-25, TURF_Y, -24.4], [-21.4, TURF_Y + 1.4, HOUSE.z0], 'granite', { kind: 'wall' });
  b.box([-18.6, TURF_Y, -23.8], [-13, TURF_Y + 1.4, -23.4], 'granite', { kind: 'wall' });
  b.light([-29, 2.9, -26.5], { color: 0xffcf9a, intensity: 42, range: 11, fixture: 'bulb' });
}

// ------------------------------------------------------------- dressing ---

/** The cover, the clutter and the lamps of the whole site. */
function dressing(b) {
  // The tower's foot: the beacon's own plant, the stores, the oil.
  b.prop('generator', -7.4, TURF_Y, -14.5, 0);
  b.prop('cable_spool', -7.2, TURF_Y, -16.4, 0);
  b.prop('water_tank', -9.4, TURF_Y, -20.6, 0);
  b.prop('sandbag_wall', -6.6, TURF_Y, -20.2, 0);
  b.prop('pallet_stack', 7.4, TURF_Y, -15.2, 0);
  b.prop('barrel', 7.8, TURF_Y, -16.6, 0);
  b.prop('crate_wood_l', 6.9, TURF_Y, -18.4, 0);
  b.prop('tyre_stack', 6.4, TURF_Y, -20.8, 0);
  b.prop('ammo_crate', 8.4, TURF_Y, -19.2, 0, { variant: 'olive' });
  // The court's lip: a run of road barrier along the cliff edge, and the lamps.
  for (const x of [-9, -5.5, 5.5, 9]) b.prop('jersey_barrier', x, TURF_Y, -7.4, 90);
  b.prop('street_light', -11.4, TURF_Y, -9.6, 0);
  b.light([-11.4, 6.1, -11.1], { color: 0xcfe0f5, intensity: 120, range: 16, fixture: 'none' });
  b.prop('street_light', 10.6, TURF_Y, -10.4, 0);
  b.light([10.6, 6.1, -11.9], { color: 0xcfe0f5, intensity: 120, range: 16, fixture: 'none' });
  b.prop('power_pole', -16.6, TURF_Y, -12.4, 0);
  b.prop('power_pole', 17.4, TURF_Y, -14.2, 0);
  b.prop('sign_board', -6.2, TURF_Y, -10.4, 90, { text: 'BEACON POINT  KEEP OUT' });
  b.prop('flag_pole', -9.4, TURF_Y, -25.4, 0);
  b.prop('bush', -12.6, TURF_Y, -21.4, 0);
  b.prop('bush', 13.4, TURF_Y, -17.6, 0);
  b.prop('bush', -18.6, TURF_Y, -6.6, 0);
  b.prop('dead_tree', -15.4, TURF_Y, -27.4, 0);
  b.prop('dead_tree', 21.4, TURF_Y, -27.4, 0);
  b.prop('rubble_pile', -12.4, TURF_Y, -8.4, 0);
  b.prop('rubble_pile', 12.4, TURF_Y, -8.4, 0);

  // The keeper's house: the rooms and the yard round it.
  b.prop('table', -25.2, TURF_Y, -21.4, 0);
  b.prop('bench', -24.4, TURF_Y, -19.6, 0);
  b.prop('desk', -22.4, TURF_Y, -22.4, 0);
  b.prop('locker_row', -29.4, TURF_Y, -21.4, 90);
  b.prop('shelf_rack', -29.1, TURF_Y, -17.4, 90);
  b.prop('crate_wood_l', -21.4, TURF_Y, -16.4, 0);
  b.prop('crate_wood_s', -20.2, TURF_Y, -16.4, 0);
  b.prop('barrel', -29.4, TURF_Y, -15.4, 0);
  b.prop('sack_pile', -22.4, TURF_Y, -19.4, 0);
  b.prop('bench', -18.4, TURF_Y, -12.6, 0);
  b.prop('bush', -32.2, TURF_Y, -18.4, 0);
  b.prop('tyre_stack', -16.6, TURF_Y, -17.4, 0);
  b.prop('pallet_stack', -14.4, TURF_Y, -22.4, 0);

  // The station yard: ALPHA's cover.
  b.prop('pallet_stack', -13.4, TURF_Y, -28.4, 0);
  b.prop('crate_wood_l', -12.4, TURF_Y, -25.4, 0);
  b.prop('barrel', -10.4, TURF_Y, -27.4, 0);
  b.prop('sandbag_wall', -13.4, TURF_Y, -27.4, 0);
  b.prop('generator', -10.4, TURF_Y, -24.4, 0);
  b.prop('tyre_stack', -9.4, TURF_Y, -28.4, 0);
  b.prop('power_pole', -8.4, TURF_Y, -28.4, 0);

  // The cliff steps and the west tongue.
  b.prop('street_light', -30.4, TURF_Y, -1.4, 0);
  b.light([-30.4, 6.1, -2.9], { color: 0xcfe0f5, intensity: 95, range: 14, fixture: 'none' });
  // The lamp at the foot of the cliff steps: the west lane gets a pool of its own, so the
  // flight and the shore under it read as a place of their own.
  b.prop('street_light', -27.6, ROCK_Y, 3.6, 0);
  b.light([-27.6, ROCK_Y + 6.1, 2.1], { color: 0xcfe0f5, intensity: 105, range: 17, fixture: 'none' });
  b.prop('mooring_bollard', -31.4, ROCK_Y, 5.4, 0);
  b.prop('mooring_bollard', -29.4, ROCK_Y, 8.4, 0);
  b.prop('rubble_pile', -22.4, ROCK_Y, 4.4, 0);
  b.prop('rubble_pile', -15.4, ROCK_Y, 9.4, 0);
  b.prop('dead_tree', -27.4, ROCK_Y, 12.4, 0);
  b.prop('bush', -19.4, ROCK_Y, 6.4, 0);

  // The haul road and the east side.
  b.prop('street_light', 27.4, TURF_Y, -3.4, 0);
  b.light([27.4, 6.1, -4.9], { color: 0xcfe0f5, intensity: 110, range: 15, fixture: 'none' });
  b.prop('jersey_barrier', 20.4, TURF_Y, -3.4, 0);
  b.prop('jersey_barrier', 30.4, TURF_Y, -3.4, 0);
  b.prop('power_pole', 31.4, TURF_Y, -12.4, 0);
  b.prop('bush', 24.4, TURF_Y, -19.4, 0);
  b.prop('dead_tree', 28.4, TURF_Y, -21.4, 0);
  b.prop('rubble_pile', 22.4, TURF_Y, -21.4, 0);

  // The shore: the nets, the floats, the stores of a working boat yard.
  b.prop('mooring_bollard', 8.4, ROCK_Y, 10.4, 0);
  b.prop('mooring_bollard', 12.4, ROCK_Y, 12.4, 0);
  b.prop('cable_spool', 6.4, ROCK_Y, 8.4, 0);
  b.prop('cable_spool', 14.4, ROCK_Y, 5.4, 0);
  b.prop('pallet_stack', -8.4, ROCK_Y, 4.4, 0);
  b.prop('pallet_stack', -2.4, ROCK_Y, 10.4, 0);
  b.prop('crate_wood_l', 4.4, ROCK_Y, 12.4, 0);
  b.prop('crate_wood_m', 5.8, ROCK_Y, 11.4, 0);
  b.prop('tyre_stack', -4.4, ROCK_Y, 6.4, 0);
  b.prop('barrel', -6.4, ROCK_Y, 8.4, 0);
  b.prop('sack_pile', 2.4, ROCK_Y, 3.4, 0);
  b.prop('dead_tree', -10.4, ROCK_Y, 12.4, 0);
  b.prop('rubble_pile', -16.4, ROCK_Y, 14.4, 0);
  b.prop('rubble_pile', 16.4, ROCK_Y, 16.4, 0);
  b.prop('bush', -12.4, ROCK_Y, 3.4, 0);
  b.prop('burning_barrel', -9.4, ROCK_Y, 11.4, 0, { light: false });
  b.light([-9.4, 1.2, 11.4], { color: 0xff9a4a, intensity: 40, range: 9, fixture: 'none' });
  b.prop('street_light', 16.4, ROCK_Y, 4.4, 0);
  b.light([16.4, 0.2, 2.9], { color: 0xcfe0f5, intensity: 85, range: 14, fixture: 'none' });

  // The boathouse: the yard's plant and the stores under the tarp.
  b.prop('forklift', 19.4, BOAT.deck, 12.4, 0, { variant: 'yellow' });
  // Leave room to turn along the deck at the top of the slipway.
  b.prop('sack_pile', 22.4, BOAT.deck, 11.6, 0);
  b.prop('crate_wood_l', 24.4, BOAT.deck, 11.6, 0);
  b.prop('crate_wood_s', 25.6, BOAT.deck, 11.6, 0);
  b.prop('tarp', 27.4, BOAT.deck, 11.6, 0, { variant: 'olive' });
  b.prop('cable_spool', 19.6, BOAT.deck, 5.4, 0);
  b.prop('generator', 28.6, BOAT.deck, 5.4, 0);
  b.prop('barrel', 26.4, BOAT.deck, 5.4, 0);
  b.prop('tyre_stack', 28.4, BOAT.deck, 8.4, 0);
  b.prop('mooring_bollard', 18.4, BOAT.deck, 9.4, 0);
  b.prop('street_light', 30.4, ROCK_Y, 17.4, 0);
  b.light([30.4, 0.2, 15.9], { color: 0xcfe0f5, intensity: 80, range: 13, fixture: 'none' });
  // The lamp at the boathouse mouth: the east lane's pool, over the plinth and the bay.
  // It stands on the rock outside the shed, clear of its roof.
  b.prop('street_light', 18.2, ROCK_Y, 2.6, 0);
  b.light([18.2, ROCK_Y + 6.1, 1.1], { color: 0xcfe0f5, intensity: 95, range: 16, fixture: 'none' });

  // Graphics audit (perimeter clutter): stores tight along the walls that already fence the site —
  // the hut and house interiors, the yard wall's south face, the tower's east face, the cliff bases
  // and the sea walls. Every piece keeps its collider clear of the wall it leans on (the offsets are
  // the house pieces' own: a barrel's half-width of 0.3 m stands 0.4 m off the face), castShadow is
  // left to the prop placer (small props cast none), and nothing stands in a lane, a doorway, the
  // trench or the stair/ramp corridors, or within reach of a spawn's first sightline.
  // The signal hut's stores leave the turn between its two doors clear.
  b.prop('generator', -31.6, TURF_Y, -28.5, 0);
  b.prop('crate_wood_s', -28.8, TURF_Y, -28.5, 0);
  b.prop('barrel', -31.9, TURF_Y, -25.4, 0);
  // The keeper's house: corners of the ground floor, and stores against its south and west faces.
  b.prop('crate_wood_s', -30.2, TURF_Y, -23, 0);
  b.prop('barrel', -20, TURF_Y, -23, 0);
  b.prop('sack_pile', -27.8, TURF_Y, -14.9, 0);
  b.prop('tyre_stack', -30.2, TURF_Y, -16.9, 0);
  b.prop('barrel', -29.8, TURF_Y, -13.3, 0);
  b.prop('crate_wood_s', -28.6, TURF_Y, -13.3, 0);
  b.prop('tyre_stack', -31.9, TURF_Y, -16.5, 0);
  b.prop('cable_spool', -31.9, TURF_Y, -21.5, 90);
  // The tower's east face, north of its existing stores.
  b.prop('barrel', 5.6, TURF_Y, -19.2, 0);
  b.prop('crate_wood_s', 5.7, TURF_Y, -17.6, 0);
  // The station yard wall's south face west of the house.
  b.prop('barrel', -32.5, TURF_Y, -22.7, 0);
  b.prop('tyre_stack', -31.6, TURF_Y, -22.7, 0);
  b.prop('sack_pile', -32.4, TURF_Y, -19.9, 0);
  // The cliff bases on the rock shelf: under the north-east land, the west tongue and the east
  // platform — clear of the steps in the west, the trench in the middle and the haul ramp in the east.
  b.prop('barrel', 4, ROCK_Y, -5.2, 0);
  b.prop('tyre_stack', 7.8, ROCK_Y, -5.2, 0);
  b.prop('cable_spool', 11.8, ROCK_Y, -5.3, 90);
  b.prop('mooring_bollard', -29, ROCK_Y, 2.9, 0);
  b.prop('barrel', -31, ROCK_Y, 2.9, 0);
  b.prop('crate_wood_s', 19.2, ROCK_Y, 0.9, 0);
  b.prop('barrel', 21, ROCK_Y, 0.9, 0);
  // The sea walls: the south revetment's run (clear of the slipway ramp, x 20..28), and one piece
  // against each side revetment.
  b.prop('crate_wood_s', -28, ROCK_Y, 18.5, 0);
  b.prop('barrel', -25.5, ROCK_Y, 18.5, 0);
  b.prop('tyre_stack', -9, ROCK_Y, 18.5, 0);
  b.prop('cable_spool', 13.5, ROCK_Y, 18.6, 90);
  b.prop('barrel', -32.5, ROCK_Y, 13.8, 0);
  b.prop('crate_wood_s', 32.5, ROCK_Y, 16.5, 0);
  // The boathouse: against the plinth west of the shed, and inside it, clear of BRAVO's spawns.
  b.prop('barrel', 16.9, ROCK_Y, 9.5, 0);
  b.prop('tyre_stack', 16.9, ROCK_Y, 11, 0);
  b.prop('crate_wood_s', 18.9, BOAT.deck, 10.6, 0);
  b.prop('barrel', 29.1, BOAT.deck, 10.8, 0);
}

/**
 * Graphics audit (weathering): grime at every wall base, oil and scorch where the plant and the
 * slipway work, cracks and patches on the rock — the painted weathering the drydock tide line uses.
 * Ground decals sit exactly on their surface (turf 0, house floor -0.02, rock -6, boathouse deck
 * -5, gallery 9.7) and wall decals exactly on the face (room faces lie on their rectangle; the hut
 * and shed walls are centred on their lines, thickness 0.35 / 0.3). Nothing is laid on a stair or a
 * ramp, and no lettering of any kind: the site's one sign still names it.
 * @param {import('./builder.js').MapBuilder} b
 */
function weathering(b) {
  const ground = (kind, x, y, z, size, rot = 0, opacity = 0.6) => b.decal(kind, [x, y, z], { size, rot, opacity });
  const grime = (pos, normal, size, opacity = 0.55) => b.decal('grime', pos, { normal, size, opacity });
  // Ground, on the turf: the tower plant's oil, the court's edges, the yard and the haul road.
  ground('oil_stain', -7.4, TURF_Y, -15.6, [2.2, 1.6], 20, 0.8);
  ground('oil_stain', -8.8, TURF_Y, -18.2, [1.6, 1.2], 70, 0.65);
  ground('crack', -8.5, TURF_Y, -8.4, [2.5, 1.6], 35, 0.55);
  ground('patch', 8.8, TURF_Y, -9.2, [3, 2], 10, 0.4);
  ground('sand_drift', -18, TURF_Y, -6.5, [3.5, 1.6], 80, 0.45);
  ground('oil_stain', -20.5, TURF_Y, -25.8, [1.8, 1.3], 40, 0.65);
  ground('puddle', -11, TURF_Y, -18, [2.4, 1.8], 0, 0.55);
  ground('tyre_marks', 31.5, TURF_Y, -16, [4.5, 1.5], 90, 0.45);
  // The keeper's ground floor and the signal hut's floor.
  ground('oil_stain', -25, HOUSE.floor, -18, [1.8, 1.4], 15, 0.6);
  ground('oil_stain', -29, TURF_Y, -27, [2, 1.5], 10, 0.6);
  // The rock shelf: the burning barrel's scorch, the slipway's oil at the ramp foot's sides, the
  // shore's tracks and patches, the boathouse deck and its door.
  ground('scorch', -9.4, ROCK_Y, 11.4, [2, 2], 0, 0.85);
  ground('oil_stain', 18.6, ROCK_Y, 16.5, [2.2, 1.6], 25, 0.7);
  ground('oil_stain', 29.4, ROCK_Y, 16.8, [2, 1.5], 60, 0.65);
  ground('tyre_marks', -20, ROCK_Y, 6.5, [5, 1.5], 5, 0.4);
  ground('crack', 15, ROCK_Y, 2.8, [2.6, 1.7], 40, 0.5);
  ground('patch', -31, ROCK_Y, 15, [3, 2.2], 15, 0.45);
  ground('sand_drift', -24, ROCK_Y, 17.5, [3.2, 1.8], 70, 0.45);
  ground('puddle', 10, ROCK_Y, 15, [2.6, 2], 0, 0.5);
  ground('oil_stain', 16.8, ROCK_Y, 9, [1.4, 1.8], 80, 0.55);
  ground('drain', 21, BOAT.deck, 12.8, [0.5, 0.9], 0, 0.8);
  ground('oil_stain', 24, BOAT.deck, 12.2, [2, 1.5], 35, 0.7);
  ground('manhole', 31, ROCK_Y, 13.5, [0.8, 0.8], 0, 0.75);
  // The gallery floor, west of the shaft.
  ground('oil_stain', -3.2, TOWER.gallery, -20.5, [1.6, 1.2], 20, 0.55);
  // Wall bases: the tower (the south face split at the trench kerbs), the house (split at its
  // doors), the boathouse (split at the slipway door), the hut, the yard wall, the cliff faces
  // and the sea walls.
  grime([-3.1, 0.35, -13], [0, 0, 1], [2.8, 0.7]);
  grime([3.1, 0.35, -13], [0, 0, 1], [2.8, 0.7]);
  grime([-4.5, 0.35, -17.5], [-1, 0, 0], [9, 0.7]);
  grime([4.5, 0.35, -17.5], [1, 0, 0], [9, 0.7]);
  grime([0, 0.35, -22], [0, 0, -1], [9, 0.7]);
  grime([-28.5, 0.35, -14], [0, 0, 1], [4.5, 0.7]);
  grime([-21.8, 0.35, -14], [0, 0, 1], [5.2, 0.7]);
  grime([-19, 0.35, -19], [1, 0, 0], [9, 0.7]);
  grime([-31, 0.35, -19], [-1, 0, 0], [9, 0.7]);
  grime([-29.5, 0.35, -24], [0, 0, -1], [3, 0.7]);
  grime([-23.5, 0.35, -24], [0, 0, -1], [5, 0.7]);
  grime([17.85, BOAT.deck + 0.35, 9], [-1, 0, 0], [9.4, 0.7]);
  grime([30.15, BOAT.deck + 0.35, 9], [1, 0, 0], [9.4, 0.7]);
  grime([19, BOAT.deck + 0.35, 14.15], [0, 0, 1], [1.8, 0.7]);
  grime([29, BOAT.deck + 0.35, 14.15], [0, 0, 1], [1.7, 0.7]);
  grime([-25, 0.35, -28.4], [1, 0, 0], [1.4, 0.7]);
  grime([-33, 0.35, -26.9], [-1, 0, 0], [4.6, 0.7]);
  grime([-29, 0.35, -29.5], [0, 0, -1], [7.6, 0.7]);
  grime([-32, 0.35, -23.4], [0, 0, 1], [2, 0.7]);
  grime([-30.5, ROCK_Y + 0.35, 2], [0, 0, 1], [7, 0.7]);
  grime([-18.5, ROCK_Y + 0.35, 2], [0, 0, 1], [13, 0.7]);
  grime([7.75, ROCK_Y + 0.35, -6], [0, 0, 1], [12.5, 0.7]);
  grime([22, ROCK_Y + 0.35, 0], [0, 0, 1], [16, 0.7]);
  grime([-17, ROCK_Y + 0.15, 19.4], [0, 0, -1], [32, 0.3]);
  grime([14.5, ROCK_Y + 0.15, 19.4], [0, 0, -1], [9, 0.3]);
  grime([-33.4, ROCK_Y + 0.1, 11], [1, 0, 0], [17, 0.2]);
  grime([33.4, ROCK_Y + 0.1, 10], [-1, 0, 0], [19, 0.2]);
  // Vertical streaks where the water gets in: the house's south and west faces, the shed's timber,
  // the hut's east stone. Kept clear of the grime bands' overlap on the same face.
  b.decal('water_stain', [-28, 1.7, -14], { normal: [0, 0, 1], size: [1.2, 2.6], opacity: 0.55 });
  b.decal('rust_streak', [-31, 1.8, -17], { normal: [-1, 0, 0], size: [0.5, 2], opacity: 0.6 });
  b.decal('water_stain', [17.85, BOAT.deck + 2.6, 8], { normal: [-1, 0, 0], size: [1.4, 3], opacity: 0.5 });
  b.decal('rust_streak', [17.85, BOAT.deck + 3.4, 11.5], { normal: [-1, 0, 0], size: [0.5, 2], opacity: 0.55 });
  b.decal('rust_streak', [-25, 1.6, -25.3], { normal: [1, 0, 0], size: [0.5, 2], opacity: 0.55 });
}

/**
 * Ground wear where the site is walked and driven: the station yard, the haul road and its
 * platform, the tower court, the west tongue north of the cliff steps, the rock shore and
 * the keeper's house, hut and boathouse floors. Wear only, never lettering, and nothing on
 * a stair or ramp (CRITIQUE 3.22).
 * @param {import('./builder.js').MapBuilder} b
 */
function groundWear(b) {
  marks(b, [
    // The station yard and the north path to the court.
    ['tyre_marks', -16.6, -24.8, 3.4, 1.2, 5, 0.42, 0],
    ['oil_stain', -11.0, -22.8, 1.8, 1.3, 30, 0.55, 0],
    ['crack', -10.2, -12.4, 2.4, 1.4, 60, 0.45, 0],
    ['patch', 9.8, -21.2, 2.6, 1.8, 20, 0.4, 0],
    // The beacon court's open ground either side of the trench.
    ['puddle', -4.4, -10.8, 2.2, 1.6, 0, 0.5, 0],
    ['crack', 4.8, -11.2, 2.2, 1.4, -30, 0.45, 0],
    // The haul road, its platform and the ramp top's apron.
    ['oil_stain', 23.6, -25.4, 2.0, 1.4, 15, 0.5, 0],
    ['tyre_marks', 27.6, -13.2, 5.0, 1.5, 85, 0.4, 0],
    ['patch', 16.4, -4.6, 2.2, 1.5, 10, 0.4, 0],
    ['oil_stain', 25.2, -2.6, 1.8, 1.3, 40, 0.5, 0],
    // The west tongue above the cliff steps, clear of the stair corridor.
    ['crack', -23.4, -3.6, 2.2, 1.2, 75, 0.45, 0],
    ['patch', -20.0, -1.8, 2.4, 1.6, 15, 0.4, 0],
    ['tyre_marks', -30.4, -4.4, 3.6, 1.3, 0, 0.4, 0],
    // The rock shelf and the shore lane.
    ['puddle', -13.8, 7.6, 2.4, 1.6, 0, 0.5, ROCK_Y],
    ['oil_stain', -19.6, 12.4, 1.8, 1.3, 25, 0.55, ROCK_Y],
    ['tyre_marks', -14.8, 4.6, 4.0, 1.3, 5, 0.4, ROCK_Y],
    ['crack', 7.4, 4.6, 2.2, 1.4, 55, 0.45, ROCK_Y],
    // The boathouse deck, the keeper's ground floor and the signal hut floor.
    ['tyre_marks', 22.8, 7.4, 3.6, 1.2, 0, 0.4, BOAT.deck],
    ['oil_stain', -21.0, -20.8, 1.6, 1.2, 20, 0.55, HOUSE.floor],
    ['crack', -29.8, -25.4, 1.8, 1.0, 15, 0.45, TURF_Y],
  ]);
}

/**
 * Ground decal table: rows of [kind, x, z, width, height, rotDeg = 0, opacity = 0.5, y = 0].
 * @param {import('./builder.js').MapBuilder} b
 * @param {Array} rows
 */
function marks(b, rows) {
  for (const [kind, x, z, w, h, rot = 0, opacity = 0.5, y = 0] of rows) {
    b.decal(kind, [x, y, z], { size: [w, h], rot, opacity });
  }
}

// ------------------------------------------------------------- gameplay ---

/**
 * The spawns. ALPHA in the station yard in the north-west, BRAVO in the boathouse in
 * the south-east: opposite ends of the site, and each team is a lane's length from the
 * court under the tower.
 */
function spawns(b) {
  const alpha = [
    [-23.4, -28.4], [-22.2, -28.4], [-21, -28.4], [-19.8, -28.4], [-18.6, -28.4],
    [-23.4, -26.8], [-22.2, -26.8], [-21, -26.8], [-19.8, -26.8], [-18.6, -26.8],
  ];
  for (const [x, z] of alpha) b.spawn('alpha', x, TURF_Y, z, -118);
  const bravo = [
    [20.6, 6.4], [22, 6.4], [23.4, 6.4], [24.8, 6.4], [26.2, 6.4],
    [20.6, 8], [22, 8], [23.4, 8], [24.8, 8], [26.2, 8],
  ];
  for (const [x, z] of bravo) b.spawn('bravo', x, BOAT.deck, z, 20);
  // The free-for-all holds the three lanes, the gallery and the shore.
  const ffa = [
    [-11.4, -28.4, -118, TURF_Y], [16.4, -24.4, -118, TURF_Y], [30.4, -27.4, -118, TURF_Y],
    [-5, -12.6, 90, TOWER.gallery], [5, -12.6, -90, TOWER.gallery],
    [24.4, -8.4, 45, TURF_Y], [-8.4, -9.4, -45, TURF_Y], [-22, 0.4, 0, TURF_Y],
    [4.4, 4.4, 45, ROCK_Y], [-11.4, 7.4, 0, ROCK_Y], [10.4, 16.4, 0, ROCK_Y],
    [-14.4, 16.4, 0, ROCK_Y], [-24.4, 12.4, 0, ROCK_Y], [12.4, 10.4, 0, ROCK_Y],
    [16.4, 6.4, 70, ROCK_Y], [-32.4, 8.4, 0, ROCK_Y], [-28.4, 11.4, 0, ROCK_Y],
    [19.4, -19.4, 90, TURF_Y],
  ];
  for (const [x, z, yaw, y] of ffa) b.spawn('ffa', x, y, z, yaw);
}

/** The zones: the lanes, the landmarks, the whole site named for the callouts. */
function zones(b) {
  b.zone('signal_station', 'SIGNAL STATION', [-34, -30], [-20, -14]);
  b.zone('north_path', 'NORTH PATH', [-20, -30], [-8, -14]);
  b.zone('north_headland', 'NORTH HEADLAND', [-8, -30], [8, -22]);
  b.zone('east_headland', 'EAST HEADLAND', [8, -30], [20, -14]);
  b.zone('far_headland', 'EAST HEADLAND', [20, -30], [34, -14]);
  b.zone('keeper_house', 'KEEPER HOUSE', [-34, -14], [-20, 2]);
  b.zone('lamp_base', 'LAMP BASE', [-20, -14], [-8, 2]);
  b.zone('beacon_court', 'BEACON COURT', [-8, -22], [8, 2]);
  b.zone('tower_yard', 'TOWER YARD', [8, -14], [20, 2]);
  b.zone('haul_road', 'HAUL ROAD', [20, -14], [34, 2]);
  b.zone('cliff_steps', 'CLIFF STEPS', [-34, 2], [-20, 16]);
  b.zone('cliff_ledge_w', 'CLIFF LEDGE', [-20, 2], [-8, 16]);
  b.zone('cliff_ledge_c', 'CLIFF LEDGE', [-8, 2], [8, 16]);
  b.zone('boat_bay', 'BOAT BAY', [8, 2], [20, 16]);
  b.zone('boathouse', 'BOATHOUSE', [20, 2], [34, 16]);
  b.zone('west_shore', 'WEST SHORE', [-34, 16], [-20, 30]);
  b.zone('rock_shelf', 'ROCK SHELF', [-20, 16], [8, 30]);
  b.zone('boat_bay_s', 'BOAT BAY', [8, 16], [20, 30]);
  b.zone('slipway', 'SLIPWAY', [20, 16], [34, 30]);
}
