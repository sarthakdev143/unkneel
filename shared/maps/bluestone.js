// Bluestone: a working granite quarry under an overcast highland sky, played east-west on three
// tiers. Authored at final size (no stretch): every coordinate below is a world coordinate. North
// is -Z, east is +X. Mirrored about x = 0: Alpha starts west, Bravo east.
//
//          x -52   -40                                0                               40    52
//   z -40  +-------+--------------------------- rock bank ---------------------------+-------+
//          | ramp  |  THE RIM (+6.4): haul road, cabins, control hut, crane trucks    | ramp  |
//   z -26  |  up   +---------------- 6.4 m face, gantry to the crusher roof ----------+  up   |
//          | +3.2  |  THE PIT (+0): cut-block stacks, the crusher plant (deck +3.2,   | +3.2  |
//          | spawn |  roof +6.4), the block yard, two gantry cranes, ramps at x = +-28  | spawn |
//   z   8  | strip +---------------- 3.2 m face, centre stairs ----------------------+ strip |
//          |       |  BENCH 1 (+3.2): drill rig, bowser, kneel blocks                  |       |
//   z  17  | ramp  +---------------- 3.2 m face, bench stairs at x = +-30 -----------+ ramp  |
//          |  up   |  BENCH 2 (+6.4): magazine, hopper, block stacks                   |  up   |
//   z  25.5+-------+------------------- the quarry face ------------------------------+-------+
//
// RISE (CONTRACT 6.4): a downed player kneels with the eye 1.05 m up and cannot move. Every lip
// carries a 0.45 m kerb, low enough that a downed player against it shoots down into the tier below
// (shoot-over cover at the lip would hide the pit from the knees), under a player clip: shots and
// sight pass over it, nobody walks off a lip or stands on its kerb, and the ways between the tiers
// are the ramps and stairs a finisher has to climb in the open. Cover classes: kneel shoot-over
// 0.9 m, kneel-hide 1.3 m, full 2.4 m and up. Stacks, machines and cabins are capped by a clip, so no
// gap jump or drop puts anyone on top of one.
//
// Sight lines: the two +6.4 tiers face each other across the pit. A gantry crane spans the pit at
// x = +-20, riding on trucks on the rim lip and the bench 2 lip, with its beam at 7.2-9.4 m: across
// the eye of a kneeling or standing player on a +6.4 tier, so the level lines between the high tiers
// stop at it, and over every line that goes down into the pit. The crusher, the block yard and the
// drill rig break the centre. Each spawn strip opens only at its ramps and onto bench 1, and a screen
// inside each way out hides the spawns.

import { MapBuilder } from './builder.js';

const BLURB = 'Working granite quarry under a grey highland sky. A rim road, a pit of cut-block stacks round the crusher, and benches that shoot down into it.';

/** Tier heights: the pit floor, bench 1 and the spawn strips, the rim and bench 2. */
export const T0 = 0;
export const T1 = 3.2;
export const T2 = 6.4;
/** Bounds ceiling. */
const CEIL = 16;
/** Lip kerb: height and depth. */
export const KERB = 0.45;
export const KERB_T = 0.3;

/** Plan lines (the west half; the east is the mirror). */
export const RIM_BACK = -35.5;
export const RIM_Z = -26;
export const BENCH1_Z = 8;
export const BENCH2_Z = 17;
export const FACE_Z = 25.5;
export const STRIP_X = -40;
const WALL_X = -50;
/** The gantry cranes' beams: x of the west one, and its height. */
export const CRANE_X = -20;
export const CRANE_Y = [7.2, 9.4];

const ROCK = 'concrete_dark';
const BLOCK = 'concrete';
const ROAD = 'gravel';

/** The crusher plant: footprint, deck and roof. */
const CR = Object.freeze({ x0: -8, x1: 8, z0: -20, z1: -6, wall: 0.4, deck: T1, roof: T2, slab: 0.25 });

/** @returns {import('../types.js').MapDef} */
export function build() {
  const b = new MapBuilder({ id: 'bluestone', name: 'Bluestone', blurb: BLURB });
  b.bounds([-52, -1, -40], [52, CEIL, 40]);
  b.lighting({
    timeOfDay: 'overcast',
    sunDir: [0.28, 0.78, 0.56],
    sunColor: 0xe4e8ec,
    sunIntensity: 3.4,
    skyTurbidity: 9,
    skyRayleigh: 1.1,
    skyMie: 0.012,
    skyMieG: 0.72,
    // firstmin-2, the world's look: deep enough shade, haze at fighting range, a filmic grade; cold and grey.
    ambientIntensity: 1.15,
    interiorAmbient: 0.18,
    fogColor: 0xa7aeb3,
    fogDensity: 0.0082,
    exposure: 1.05,
    grade: { temperature: -0.12, tint: 0.0, contrast: 1.14, saturation: 0.84, splitTone: 0.58, vignette: 0.34 },
    windDir: [0.7, 0.71],
    windStrength: 0.45,
    dust: 0.32,
    ambience: 'range',
    backdrop: 'range',
  });
  b.seal();

  tiers(b);
  crusher(b);
  centre(b);

  b.mirror('x', (mb) => {
    tierHalf(mb);
    ramps(mb);
    kerbsHalf(mb);
    crusherHalf(mb);
    crane(mb);
    pit(mb);
    rim(mb);
    benches(mb);
    strip(mb);
    spawns(mb);
    zones(mb);
    lights(mb);
  });
  b.zone('hut_c', 'CONTROL HUT', [-8, -40], [8, RIM_Z]);
  b.zone('crusher_c', 'CRUSHER', [-8, RIM_Z], [8, -6]);
  b.zone('yard_c', 'BLOCK YARD', [-8, -6], [8, BENCH1_Z]);
  b.zone('rig_c', 'DRILL RIG', [-8, BENCH1_Z], [8, BENCH2_Z]);
  b.zone('hopper_c', 'HOPPER', [-8, BENCH2_Z], [8, 40]);

  // Menu fly-through: round the quarry above the rim, looking down into the pit.
  b.cinematic([
    { pos: [34, 16, -36], look: [-6, 2, -6] },
    { pos: [6, 14, -38], look: [-14, 1, 4] },
    { pos: [-30, 15, -30], look: [6, 2, 2] },
    { pos: [-36, 13, 4], look: [10, 3, -12] },
    { pos: [-14, 14, 20], look: [6, 2, -14] },
    { pos: [24, 15, 20], look: [-6, 2, -10] },
  ]);
  return b.finish();
}

// ------------------------------------------------------------------ helpers ---

/** A tier piece: rock from below the ground up to `top`, walked on. */
function tier(b, x0, z0, x1, z1, top, surface = ROCK) {
  b.box([x0, -1, z0], [x1, top, z1], surface, { kind: 'floor' });
}

/** Solid box with a player clip over it to the ceiling: nobody stands on it. */
function capped(b, min, max, surface, opts = {}) {
  b.box(min, max, surface, { kind: opts.kind || 'block', tint: opts.tint });
  b.clip([min[0], max[1], min[2]], [max[0], CEIL, max[2]]);
}

/** Kerb on a lip with a player clip over it: shots and sight pass over, nobody walks off or stands on it. */
function kerb(b, min2, max2, y) {
  b.box([min2[0], y, min2[1]], [max2[0], y + KERB, max2[1]], BLOCK, { kind: 'block', tint: 1 });
  b.clip([min2[0], y + KERB, min2[1]], [max2[0], CEIL, max2[1]]);
}

/**
 * Low block: kneel shoot-over (0.9 m) or kneel-hide (1.3 m) cover, `y` the floor it stands on. A
 * kneel-hide block on the pit floor is what a mantle climbs; up on a tier it is capped, since a gap
 * jump would land on it (tests/shared-reach containment).
 */
function low(b, x, y, z, w, d, h) {
  if (h > 1 && y > T0) capped(b, [x, y, z], [x + w, y + h, z + d], BLOCK, { tint: 2 });
  else b.box([x, y, z], [x + w, y + h, z + d], BLOCK, { kind: 'block', tint: h > 1 ? 2 : 0 });
}

/** Rectangles left of [x0, z0, x1, z1] once the holes are cut out. */
function cut(rect, holes) {
  let rects = [rect];
  for (const h of holes) {
    const next = [];
    for (const r of rects) {
      const ix0 = Math.max(r[0], h[0]);
      const iz0 = Math.max(r[1], h[1]);
      const ix1 = Math.min(r[2], h[2]);
      const iz1 = Math.min(r[3], h[3]);
      if (ix1 - ix0 < 0.001 || iz1 - iz0 < 0.001) {
        next.push(r);
        continue;
      }
      if (ix0 - r[0] > 0.001) next.push([r[0], r[1], ix0, r[3]]);
      if (r[2] - ix1 > 0.001) next.push([ix1, r[1], r[2], r[3]]);
      if (iz0 - r[1] > 0.001) next.push([ix0, r[1], ix1, iz0]);
      if (r[3] - iz1 > 0.001) next.push([ix0, iz1, ix1, r[3]]);
    }
    rects = next;
  }
  return rects;
}

// -------------------------------------------------------------------- tiers ---

function tiers(b) {
  tier(b, STRIP_X, RIM_Z, -STRIP_X, BENCH1_Z, T0, ROAD);
  tier(b, STRIP_X, -40, -STRIP_X, RIM_Z, T2);
  tier(b, STRIP_X, BENCH1_Z, -STRIP_X, BENCH2_Z, T1);
  tier(b, STRIP_X, BENCH2_Z, -STRIP_X, FACE_Z, T2);
  // The quarry face behind bench 2, and the rock bank along the back of the rim road.
  b.box([-52, -1, FACE_Z], [52, 14, 40], ROCK, { kind: 'wall' });
  b.box([WALL_X, T2, -40], [-WALL_X, T2 + 2, RIM_BACK], ROCK, { kind: 'wall' });
}

function tierHalf(b) {
  // The spawn strip at +3.2 runs under both spawn ramps; the landings at their tops are +6.4.
  tier(b, WALL_X, -31, STRIP_X, 22, T1);
  tier(b, WALL_X, -40, STRIP_X, -31, T2);
  tier(b, WALL_X, 22, STRIP_X, FACE_Z, T2);
  // The outer quarry wall, and the rock beside each spawn ramp.
  b.box([-52, -1, -40], [WALL_X, 12, FACE_Z], ROCK, { kind: 'wall' });
  b.box([-45, T1, -31], [STRIP_X, 9, -22], ROCK, { kind: 'wall' });
  b.box([-45, T1, 14], [STRIP_X, 9, 22], ROCK, { kind: 'wall' });
  // The strip's edge over the pit is unquarried rock: the strip opens only at its ramps and onto bench 1.
  b.box([STRIP_X - 1, T1, -22], [STRIP_X, 9, -16], ROCK, { kind: 'wall' });
  b.box([STRIP_X - 1, T1, -10], [STRIP_X, 9, BENCH1_Z], ROCK, { kind: 'wall' });
}

function ramps(b) {
  // Spawn strip up to the rim (north) and to bench 2 (south).
  b.ramp({ at: [-47.5, T1, -22], dir: '-z', rise: T2 - T1, run: 9, width: 5, surface: ROCK });
  b.ramp({ at: [-47.5, T1, 14], dir: '+z', rise: T2 - T1, run: 8, width: 5, surface: ROCK });
  // Spawn strip down into the pit.
  b.ramp({ at: [-30, T0, -13], dir: '-x', rise: T1, run: 10, width: 6, surface: ROAD });
  // The pit ramp up to bench 1.
  b.ramp({ at: [-28, T0, -4], dir: '+z', rise: T1, run: 12, width: 4, surface: ROAD });
  // Bench 1 up to bench 2: steel stairs against the face.
  b.stairs({ at: [-30, T1, BENCH2_Z - 5], dir: '+z', rise: T2 - T1, run: 5, width: 2.4, surface: 'metal_plate' });
}

function kerbsHalf(b) {
  // Bench 1 lip, broken at the pit ramp and the centre stairs.
  kerb(b, [STRIP_X, BENCH1_Z], [-30, BENCH1_Z + KERB_T], T1);
  kerb(b, [-26, BENCH1_Z], [-9, BENCH1_Z + KERB_T], T1);
  kerb(b, [-6, BENCH1_Z], [-CLAND, BENCH1_Z + KERB_T], T1);
  // Centre stairs: a flight up the bench 1 face to the landing in the middle.
  b.stairs({ at: [-CLAND - 6, T0, (CSTAIR_Z + BENCH1_Z) / 2], dir: '+x', rise: T1, run: 6, width: BENCH1_Z - CSTAIR_Z, surface: 'metal_plate' });
  // Bench 2 lip over bench 1, broken at the bench stairs.
  kerb(b, [-34, BENCH2_Z], [-31.2, BENCH2_Z + KERB_T], T2);
  kerb(b, [-28.8, BENCH2_Z], [TRUCK_X[0], BENCH2_Z + KERB_T], T2);
  kerb(b, [TRUCK_X[1], BENCH2_Z], [-9, BENCH2_Z + KERB_T], T2);
  kerb(b, [-6, BENCH2_Z], [0, BENCH2_Z + KERB_T], T2);
  // The rim lip: 6.4 m over the pit, so a clip over the kerb. The crane's end truck stands on it at x = -20.
  kerb(b, [-35, RIM_Z - KERB_T], [TRUCK_X[0], RIM_Z], T2);
  kerb(b, [TRUCK_X[1], RIM_Z - KERB_T], [-1.5, RIM_Z], T2);
}

// ------------------------------------------------------------------ crusher ---

const MACHINE = [-3, -16, 3, -10];
/** Centre stairs: the landing's half width, and the face of the yard they climb beside. */
const CLAND = 2.5;
const CSTAIR_Z = 6.4;
/** The wells of the two flights from the hall to the deck: each rises from its foot by a south door to the middle. */
const STAIR_WELL = [-5.6, -8.2, -1, CR.z1 - CR.wall];
const ROOF_WELL = [-7.6, -14, -5.8, -9];

function crusher(b) {
  const { x0, x1, z0, z1, wall, slab } = CR;
  const wallTop = CR.roof - slab;
  // The crusher itself: a concrete housing through both floors and the roof, the plant's head frame.
  b.box([MACHINE[0], 0, MACHINE[1]], [MACHINE[2], 11.5, MACHINE[3]], BLOCK, { kind: 'block', tint: 2 });
  // North wall, a door each side; south wall, ground doors and the deck's parapet.
  b.wall([x0, z0 + wall / 2], [x1, z0 + wall / 2], {
    height: wallTop,
    thickness: wall,
    surface: 'metal_corrugated',
    openings: [
      { at: 3, width: 1.6, head: 2.4, frame: '' },
      { at: 13, width: 1.6, head: 2.4, frame: '' },
    ],
  });
  b.wall([x0, z1 - wall / 2], [x1, z1 - wall / 2], {
    height: CR.deck + 1.0,
    thickness: wall,
    topClip: CEIL - CR.deck - 1.0,
    surface: 'metal_corrugated',
    openings: [
      { at: 1.4, width: 1.6, head: 2.4, frame: '' },
      { at: 14.6, width: 1.6, head: 2.4, frame: '' },
    ],
  });
  // The +3.2 deck: one slab round the crusher, open over the stairs.
  const deckRect = [x0 + wall, z0 + wall, x1 - wall, z1 - wall];
  for (const r of cut(deckRect, [MACHINE, STAIR_WELL, [-STAIR_WELL[2], STAIR_WELL[1], -STAIR_WELL[0], STAIR_WELL[3]]])) b.box([r[0], CR.deck - slab, r[1]], [r[2], CR.deck, r[3]], 'concrete', { kind: 'floor', tint: 1 });
  // The roof at +6.4, walked on: open round the head frame and over the roof stairs.
  const eastWell = [-ROOF_WELL[2], ROOF_WELL[1], -ROOF_WELL[0], ROOF_WELL[3]];
  for (const r of cut([x0, z0, x1, z1], [MACHINE, ROOF_WELL, eastWell])) b.box([r[0], wallTop, r[1]], [r[2], CR.roof, r[3]], 'metal_plate', { kind: 'floor', tint: 1 });
  // Roof edge: kerbs with clips over them (6.4 m to the pit); the gantry lands in the middle of the north edge.
  kerb(b, [x0, z1 - KERB_T], [x1, z1], CR.roof);
  // Gantry from the rim lip to the roof.
  b.box([-1.5, CR.roof - 0.3, RIM_Z], [1.5, CR.roof, z0], 'metal_plate', { kind: 'floor', tint: 2 });
  b.clip([-1.6, CR.roof, RIM_Z], [-1.5, CEIL, z0]);
  b.clip([1.5, CR.roof, RIM_Z], [1.6, CEIL, z0]);
}

function crusherHalf(b) {
  const { x0, z0, z1, wall, slab } = CR;
  const wallTop = CR.roof - slab;
  // West wall: the big ground-floor opening (the pit lane runs through the plant) and a deck window.
  b.wall([x0 + wall / 2, z0 + wall], [x0 + wall / 2, z1 - wall], {
    height: wallTop,
    thickness: wall,
    surface: 'metal_corrugated',
    openings: [
      { at: 2.6, width: 2, sill: CR.deck + 1.0, head: CR.deck + 2.2, frame: '', clip: true },
      { at: 6.6, width: 6, head: 2.9, frame: '' },
    ],
  });
  // Stairs: ground to deck along the south wall (its foot by the south door, met head-on), deck to roof along the west wall.
  b.stairs({ at: [STAIR_WELL[0], 0, -7.3], dir: '+x', rise: CR.deck, run: STAIR_WELL[2] - STAIR_WELL[0], width: 1.8, surface: 'metal_plate' });
  b.stairs({ at: [-6.7, CR.deck, -9], dir: '-z', rise: CR.roof - CR.deck, run: 5, width: 1.8, surface: 'metal_plate' });
  // Roof edges: west and north (beside the gantry).
  kerb(b, [x0, z0], [x0 + KERB_T, z1 - KERB_T], CR.roof);
  kerb(b, [x0 + KERB_T, z0], [-1.5, z0 + KERB_T], CR.roof);
}

// ------------------------------------------------------------------- centre ---

function centre(b) {
  // The block yard south of the crusher: cut blocks stacked three high, stepped, capped. It runs up to
  // the centre stairs, which climb the bench 1 face from both sides to a landing in the middle.
  capped(b, [-6, 0, -4.5], [6, 3.0, CSTAIR_Z], BLOCK, { tint: 2 });
  capped(b, [-4.5, 3.0, -3.6], [4.5, 6.0, CSTAIR_Z], BLOCK, { tint: 0 });
  capped(b, [-2.6, 6.0, -2.6], [2.6, 9.0, 3.6], BLOCK, { tint: 2 });
  b.box([-CLAND, 0, CSTAIR_Z], [CLAND, T1, BENCH1_Z], BLOCK, { kind: 'floor', tint: 1 });
  // Rim: the control hut.
  capped(b, [-4, T2, -33.5], [4, T2 + 3.0, -29.5], 'plaster', { kind: 'wall' });
  // Bench 1: the drill rig and its mast. Bench 2: the hopper.
  capped(b, [-3, T1, 10.5], [3, T1 + 3.0, 14.5], 'painted_metal', { tint: 4 });
  b.box([-0.5, T1 + 2.6, 12], [0.5, T1 + 9.5, 13], 'painted_metal', { kind: 'block', tint: 4 });
  capped(b, [-3, T2, 20], [3, T2 + 4.5, 24], 'metal_rust');
}

// --------------------------------------------------------------------- pit ---

/** The crane's end trucks ride rails along the rim lip and the bench 2 lip: [x0, x1] and their z spans. */
const TRUCK_X = [CRANE_X - 1.5, CRANE_X + 1.5];
const TRUCK_RIM = [RIM_Z - 3, RIM_Z];
const TRUCK_BENCH = [BENCH2_Z, BENCH2_Z + 3];

function crane(b) {
  const [y0, y1] = CRANE_Y;
  capped(b, [TRUCK_X[0], T2, TRUCK_RIM[0]], [TRUCK_X[1], y1, TRUCK_RIM[1]], 'painted_metal', { tint: 4 });
  capped(b, [TRUCK_X[0], T2, TRUCK_BENCH[0]], [TRUCK_X[1], y1, TRUCK_BENCH[1]], 'painted_metal', { tint: 4 });
  capped(b, [CRANE_X - 0.6, y0, TRUCK_RIM[1]], [CRANE_X + 0.6, y1, TRUCK_BENCH[0]], 'painted_metal', { tint: 4 });
}

function pit(b) {
  // An unquarried buttress in the pit's corner under the rim: with the tall stack it screens the strip's way out.
  capped(b, [STRIP_X, 0, RIM_Z], [-34, 9, -21], ROCK, { kind: 'wall' });
  // Cut-block stacks: full cover, capped. The tall one screens the foot of the strip ramp.
  capped(b, [-33, 0, -22], [-29, 2.6, -19.5], BLOCK);
  capped(b, [-25.6, 0, -19], [-22.6, 6.0, -1.5], BLOCK, { tint: 2 });
  capped(b, [-14, 0, RIM_Z], [-10, 4.0, -17.5], BLOCK);
  capped(b, [-12, 0, -6.5], [-9, 2.4, -1.5], BLOCK);
  capped(b, [-15, 0, 3.5], [-12, 5.0, BENCH1_Z], BLOCK);
  capped(b, [-34, 0, 1], [-31, 2.6, 4], BLOCK);
  // A dumper parked by the strip wall.
  capped(b, [-37, 0, -9], [-34, 3.0, -3], 'painted_metal', { tint: 4 });
  // Kneel shoot-over blocks (0.9 m) and kneel-hide blocks (1.3 m: a finisher walks round them).
  for (const [x, z] of [[-17.5, -1], [-27, -20], [-14, -15], [-27.8, -7.5], [-10, 1], [-21, 4.5]]) low(b, x, T0, z, 1.4, 1.2, 0.9);
  for (const [x, z] of [[-19, -21], [-18, -8], [-37.5, -18.6]]) low(b, x, T0, z, 1.6, 1.4, 1.3);
}

// --------------------------------------------------------------------- rim ---

function rim(b) {
  capped(b, [-34, T2, RIM_BACK], [-28, T2 + 2.6, -33.1], 'painted_metal', { tint: 2 });
  capped(b, [-16, T2, -32], [-11, T2 + 2.6, -29.6], 'painted_metal', { tint: 2 });
  capped(b, [-10, T2, -31.5], [-6, T2 + 2.6, RIM_Z - KERB_T], 'painted_metal', { tint: 0 });
  capped(b, [-10, T2, RIM_BACK], [-7, T2 + 2.6, -32.5], BLOCK);
  capped(b, [-22.4, T2, RIM_BACK], [-19, T2 + 2.6, -33.1], BLOCK);
  low(b, -25, T2, -34, 1.4, 1.2, 0.9);
  low(b, -31, T2, -31, 1.6, 1.4, 1.3);
  // A site office on the west end of the lip: with the stack on bench 2's west lip, it keeps the spawns' view through the strip's ways out short.
  capped(b, [STRIP_X, T2, RIM_Z - 3], [-35, T2 + 2.6, RIM_Z], 'painted_metal', { tint: 2 });
}

// ----------------------------------------------------------------- benches ---

function benches(b) {
  // Bench 1 (+3.2).
  capped(b, [-9, T1, BENCH1_Z], [-6, T1 + 2.4, 11], 'painted_metal', { tint: 4 });
  capped(b, [-9, T1, 13.5], [-6, T1 + 2.6, BENCH2_Z], 'metal_corrugated', { tint: 3 });
  capped(b, [-24, T1, 13.4], [-21, T1 + 2.6, BENCH2_Z], BLOCK);
  low(b, -27, T1, 11, 2, 2, 1.3);
  low(b, -35, T1, 11, 1.7, 1.2, 1.3);
  low(b, -19.4, T1, 10.6, 1.4, 1.2, 0.9);
  low(b, -14, T1, 12.4, 1.4, 1.2, 0.9);
  // Bench 2 (+6.4).
  capped(b, [-28, T2, 21], [-23, T2 + 2.8, 25.5], 'concrete', { kind: 'wall', tint: 2 });
  capped(b, [STRIP_X, T2, BENCH2_Z], [-34, T2 + 2.6, BENCH2_Z + 3], BLOCK);
  capped(b, [-9, T2, BENCH2_Z], [-6, T2 + 2.6, 21], BLOCK);
  capped(b, [-9, T2, 22.5], [-6, T2 + 2.6, FACE_Z], 'metal_rust');
  low(b, -13, T2, 22, 1.4, 1.2, 0.9);
  low(b, -33, T2, 21.5, 1.4, 1.2, 0.9);
}

// -------------------------------------------------------------- spawn strip ---

function strip(b) {
  // Each screens a way out (the pit ramp, bench 1) from the spawns behind it: nobody looks out of the strip.
  // Each runs from the rock beside a spawn ramp, so the way out is reached round its far end only.
  for (const [z0, z1] of [[-22, -6], [6, 14]]) {
    b.box([-44.5, T1, z0], [-43.5, T2, z1], 'concrete', { kind: 'wall', tint: 1 });
  }
}

function spawns(b) {
  const team = [
    [-47.5, -20, 0],
    [-49, -15.5, -20],
    [-46, -12, 0],
    [-49, -8.5, -30],
    [-48.5, -4.5, -30],
    [-46, -1, -140],
    [-48.5, 2.5, -150],
    [-46.5, 6.5, 180],
    [-49, 9.5, 180],
    [-46, 12, 0],
  ];
  for (const [x, z, yaw] of team) b.spawn('alpha', x, T1, z, yaw);
  const ffa = [
    [-36, T2, -34.5, -170],
    [-13, T2, -33.5, 90],
    [-26, T2, -29, 120],
    [-30, T0, -17.5, -60],
    [-17, T0, -18, -90],
    [-24, T0, 0, -90],
    [-37, T1, 10.5, -110],
    [-15, T1, 11, -90],
    [-30, T2, 24, -40],
    [-13, T2, 24, -30],
  ];
  for (const [x, y, z, yaw] of ffa) b.spawn('ffa', x, y, z, yaw);
}

function zones(b) {
  const s = b.isMirrored ? 'e' : 'w';
  const side = b.isMirrored ? 'EAST' : 'WEST';
  b.zone(`strip_${s}`, `${side} STRIP`, [-52, -40], [STRIP_X, 40]);
  b.zone(`rim_${s}`, `${side} RIM`, [STRIP_X, -40], [-8, RIM_Z]);
  b.zone(`pit_${s}`, `${side} PIT`, [STRIP_X, RIM_Z], [-8, BENCH1_Z]);
  b.zone(`bench1_${s}`, `${side} BENCH`, [STRIP_X, BENCH1_Z], [-8, BENCH2_Z]);
  b.zone(`bench2_${s}`, `${side} UPPER BENCH`, [STRIP_X, BENCH2_Z], [-8, 40]);
}

function lights(b) {
  // Crusher interior: the ground hall and the deck.
  b.light([-5.4, 2.6, -14], { color: 0xe7eef8, intensity: 16, range: 10, fixture: 'tube' });
  b.light([-5.4, 5.6, -16], { color: 0xe7eef8, intensity: 14, range: 10, fixture: 'tube' });
  // Strip and bench flood towers.
  b.light([-45, T1 + 4.2, -1], { kind: 'spot', color: 0xf2f4ff, intensity: 80, range: 18, angle: 1.1, dir: [0.6, -0.8, 0], fixture: 'flood' });
  b.light([-16.3, T1 + 5.5, 15.4], { kind: 'spot', color: 0xf2f4ff, intensity: 120, range: 24, angle: 1.1, dir: [0.1, -0.7, -0.7], fixture: 'flood' });
}
