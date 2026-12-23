// Bluestone: a working granite quarry under an overcast highland sky, played east-west on three
// tiers. Authored at final size (no stretch): every coordinate below is a world coordinate. North
// is -Z, east is +X. Mirrored about x = 0: Alpha starts west, Bravo east.
//
//          x -52   -40                                0                               40    52
//   z -40  +-------+--------------------------- rock bank ---------------------------+-------+
//          | ramp  |  THE RIM (+6.4): haul road, block stacks, crane trucks           | ramp  |
//   z -26  |  up   +---------------- 6.4 m face, gantry to the crusher roof ----------+  up   |
//          | +3.2  |  THE PIT (+0): cut-block stacks, the crusher plant (deck +3.2,   | +3.2  |
//          | spawn |  roof +6.4), the block yard, two gantry cranes, ramps at x = +-28  | spawn |
//   z   8  | strip +---------------- 3.2 m face, centre stairs ----------------------+ strip |
//          |       |  BENCH 1 (+3.2): block stacks, site plant                         |       |
//   z  17  | ramp  +---------------- 3.2 m face, bench stairs at x = +-30 -----------+ ramp  |
//          |  up   |  BENCH 2 (+6.4): the magazine, block stacks                      |  up   |
//   z  25.5+-------+------------------- the quarry face ------------------------------+-------+
//
// Drawn only with photo surfaces and the Bluestone kit (maps brief 2026-11-30: no code-made dressing).
// Rock is the ambientCG Rock023 set (`granite`), every cut block the ambientCG Granite003B set
// (`granite_block`): dimension stone IS sawn boxes, so the stacks are the photographed stone in the
// shape it is quarried in. Floors are Poly Haven ground_grey (`quarry_ground`); the plant is rolled
// steel and corrugated sheet (Poly Haven metal_plate_02, corrugated_iron_02). Everything a player
// picks out as an object (crates, drums, carts, plant, floodlights, the crane hoist, boulders) is a
// real Poly Haven model on the kit atlas. No procedural prop, no decal, every light `fixture: 'none'`.
//
// Every lip carries a 0.45 m kerb, low enough that a player against it shoots down into the tier below
// (shoot-over cover at the lip would hide the pit from a crouch), under a player clip: shots and
// sight pass over it, nobody walks off a lip or stands on its kerb, and the ways between the tiers
// are the ramps and stairs a player has to climb in the open. Cover classes: kneel shoot-over
// 0.8-1.0 m (sawn blocks, crates, drums, barriers, a boulder), kneel-hide 1.2-1.4 m (sawn blocks,
// carts, tall crate stacks), full 2.4 m and up (cut-block stacks). Stacks, the crane, and anything up on a tier taller than a
// jump are capped by a clip, so no gap jump or drop puts anyone on top of one.
//
// Sight lines: the two +6.4 tiers face each other across the pit. A gantry crane spans the pit at
// x = +-20, riding on trucks on the rim lip and the bench 2 lip, with its girder at 7.2-9.4 m: across
// the eye of a kneeling or standing player on a +6.4 tier, so the level lines between the high tiers
// stop at it, and over every line that goes down into the pit. The crusher, the block yard and the
// centre stacks break the middle. Each spawn strip opens only at its ramps and onto bench 1, and a
// screen inside each way out hides the spawns.

import { MapBuilder } from './builder.js';
import { PROPS, propWorldBoxes } from '../props.js';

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
/** The gantry cranes' girders: x of the west one, and its height. */
export const CRANE_X = -20;
export const CRANE_Y = [7.2, 9.4];

/** The photo surfaces Bluestone is drawn with (CONTRACT 9.5, 13.4). */
export const SURFACES_USED = Object.freeze(['granite', 'granite_block', 'quarry_ground', 'steel_plate', 'steel_corrugated', 'quarry_gravel']);
const ROCK = 'granite';
const BLOCK = 'granite_block';
const GROUND = 'quarry_ground';
/** The haul roads' compacted gravel (ambientCG Gravel040): bands let into the floors, flush with them. */
const GRAVEL = 'quarry_gravel';
const STEEL = 'steel_plate';
const SHEET = 'steel_corrugated';
/** Palette entries: steel_plate 2 is the cranes' yellow, 1 a cool grey; granite 1 the paler face. */
const YELLOW = 2;
/**
 * Sawn granite, block by block: shades within a few per cent of the photo's mean (2026-11-30 review: the
 * palette's three far-apart tints read as a checkerboard). Explicit colours, so the catalogue stays as it is.
 */
const BLOCK_SHADES = [0xb8b4b0, 0xb2aeaa, 0xbcb8b4, 0xb5b1ad, 0xafaba7];
const shade = (k) => BLOCK_SHADES[((k % BLOCK_SHADES.length) + BLOCK_SHADES.length) % BLOCK_SHADES.length];
/** Rounded drawn edges (Solid.bevel, staticWorld.js): sawn granite, the quarry's rock, rolled steel. */
const BEVEL_BLOCK = 0.04;
const BEVEL_ROCK = 0.05;
const BEVEL_STEEL = 0.02;
const STEEL_GREY = 1;

/** The crusher plant: footprint, deck and roof. */
const CR = Object.freeze({ x0: -8, x1: 8, z0: -20, z1: -6, wall: 0.4, deck: T1, roof: T2, slab: 0.25 });

/** Footprints [x0, z0, x1, z1, y] of everything solid the west half stands (stacks, blocks, kit cover, rock): what the ground scatter keeps off and gathers round. */
const FOOT = [];

/** Site floodlight colour (metal halide under an overcast sky). */
const FLOOD = 0xeef2ff;
const TUBE = 0xe4ecf6;

/** @returns {import('../types.js').MapDef} */
export function build() {
  const b = new MapBuilder({ id: 'bluestone', name: 'Bluestone', blurb: BLURB });
  b.bounds([-52, -1, -40], [52, CEIL, 40]);
  b.lighting({
    timeOfDay: 'late afternoon',
    skyMeasured: { irradiance: 2.7534547690336746, median: 0.882481038570404, rgb: [2.428, 2.792, 3.333] },
    // A low warm sun (25 degrees) from the north, along the lanes' cross axis so both teams are lit alike:
    // long shadows down the benches, the bench faces and the stacks' north sides in its light (2026-11-30
    // review: flat grey noon read as no place at all).
    sunDir: [0, 0.42, -0.91],
    sunColor: 0xffcf9e,
    sunIntensity: 3.2,
    // A hazy sky (high turbidity, little Rayleigh blue) under broken cloud. The haze scatters almost evenly
    // (Mie g 0.1, not a clear day's 0.86, whose glow round the sun left the sky facing away from it dark):
    // the shade of a wall facing away from the sun still reads.
    skyTurbidity: 18,
    skyRayleigh: 0.35,
    skyMie: 0.03,
    skyMieG: 0.1,
    skyClouds: 0.8,
    // firstmin-2, the world's look: deep enough shade (cool sky fill 0.35 of the warm sun), haze at
    // fighting range, a filmic grade.
    ambientIntensity: 1.12,
    interiorAmbient: 0.2,
    fogColor: 0xb9b3aa,
    fogDensity: 0.0094,
    exposure: 1.3,
    grade: { temperature: 0.1, tint: 0.0, contrast: 1.24, saturation: 0.92, splitShadow: [-0.04, 0.004, 0.04], splitLight: [0.04, 0.008, -0.04], sunGlare: 0.6, vignette: 0.34 },
    windDir: [0.7, 0.71],
    windStrength: 0.45,
    dust: 0.3,
    ambience: 'range',
    backdrop: 'quarry',
  });
  b.seal();

  FOOT.length = 0;
  tiers(b);
  crusher(b);
  centre(b);

  b.mirror('x', (mb) => {
    tierHalf(mb);
    faces(mb);
    clusters(mb);
    ramps(mb);
    kerbsHalf(mb);
    crusherHalf(mb);
    crane(mb);
    pit(mb);
    rim(mb);
    benches(mb);
    strip(mb);
    scatter(mb);
    spawns(mb);
    zones(mb);
    lights(mb);
  });
  b.zone('road_c', 'HAUL ROAD', [-8, -40], [8, RIM_Z]);
  b.zone('crusher_c', 'CRUSHER', [-8, RIM_Z], [8, -6]);
  b.zone('yard_c', 'BLOCK YARD', [-8, -6], [8, BENCH1_Z]);
  b.zone('bench1_c', 'MID BENCH', [-8, BENCH1_Z], [8, BENCH2_Z]);
  b.zone('bench2_c', 'TOP BENCH', [-8, BENCH2_Z], [8, 40]);
  b.siteOf('crusher_c');
  b.siteOf('yard_c'); // Demolition site B (Tier 2.1)
  // Stronghold hardpoints (6.11): the centre column, haul road down the benches.
  b.hardpointOf('road_c').hardpointOf('crusher_c').hardpointOf('yard_c').hardpointOf('bench1_c');

  // Menu fly-through: round the quarry high over the rim, looking down into the pit; high enough to look
  // over the crane girders rather than along them (2026-11-30, the first runner stills).
  b.cinematic([
    { pos: [34, 16, -36], look: [-6, 2, -6] },
    { pos: [6, 15, -38], look: [-14, 1, 4] },
    { pos: [-30, 17.5, -32], look: [6, 2, 2] },
    { pos: [-38, 18, 6], look: [10, 3, -12] },
    { pos: [-14, 16.5, 22], look: [6, 2, -14] },
    { pos: [26, 18, 24], look: [-6, 2, -10] },
  ]);
  return b.finish();
}

// ------------------------------------------------------------------ helpers ---

/**
 * A tier piece: rock from below the ground, topped by the quarry floor at `top`, walked on. `roads`: rects
 * [x0, z0, x1, z1] of haul road (gravel) in that floor, flush with it.
 */
function tier(b, x0, z0, x1, z1, top, roads = []) {
  b.box([x0, -1, z0], [x1, top - 0.12, z1], ROCK, { kind: 'floor', tint: 2 });
  floor(b, [x0, z0, x1, z1], top - 0.12, top, roads);
}

/** A floor slab over [x0, z0, x1, z1] from y0 to y1: quarry ground, with the haul roads' gravel let into it. */
function floor(b, rect, y0, y1, roads) {
  const inside = roads.map((r) => [Math.max(r[0], rect[0]), Math.max(r[1], rect[1]), Math.min(r[2], rect[2]), Math.min(r[3], rect[3])]).filter((r) => r[2] - r[0] > 0.01 && r[3] - r[1] > 0.01);
  for (const r of cut(rect, inside)) b.box([r[0], y0, r[1]], [r[2], y1, r[3]], GROUND, { kind: 'floor' });
  for (const r of inside) b.box([r[0], y0, r[1]], [r[2], y1, r[3]], GRAVEL, { kind: 'floor', tint: 0x7d7c74 });
}

/** Solid rock (the pale weathered face unless a tint is given) with a player clip over it to the ceiling: nobody stands on it. */
function rock(b, min, max, opts = {}) {
  FOOT.push([min[0], min[2], max[0], max[2], min[1]]);
  b.box(min, max, ROCK, { kind: opts.kind || 'wall', tint: opts.tint ?? 1, bevel: BEVEL_ROCK });
  if (opts.cap !== false) b.clip([min[0], max[1], min[2]], [max[0], CEIL, max[2]]);
}

/**
 * A stack of sawn granite blocks on [x0, z0]..[x1, z1] from y0, `h` high: courses of about 1.5 m,
 * blocks of about 2.3 m along the long side, the joints of alternate courses staggered, the tones of
 * the blocks varied (faces flush: an inset would open sight lines past a stack's edge). Capped by a clip over the whole footprint: nobody stands on it.
 */
function stack(b, x0, z0, x1, z1, y0, h, seed = 0) {
  FOOT.push([x0, z0, x1, z1, y0]);
  const courses = Math.max(1, Math.round(h / 1.5));
  const ch = h / courses;
  const alongX = x1 - x0 >= z1 - z0;
  const len = alongX ? x1 - x0 : z1 - z0;
  const dep = alongX ? z1 - z0 : x1 - x0;
  const nLen = Math.max(1, Math.round(len / 2.3));
  const nDep = Math.max(1, Math.round(dep / 2.6));
  for (let c = 0; c < courses; c++) {
    const ya = y0 + c * ch;
    const yb = c === courses - 1 ? y0 + h : ya + ch;
    // Alternate courses split their blocks half a block along, so the joints stagger as a stack is laid.
    const shift = c % 2 === 1 && nLen > 1 ? 0.5 : 0;
    const cuts = [0];
    for (let i = 1; i < nLen + (shift ? 1 : 0); i++) cuts.push(Math.min(1, (i - shift) / nLen));
    cuts.push(1);
    for (let i = 0; i + 1 < cuts.length; i++) {
      if (cuts[i + 1] - cuts[i] < 1e-6) continue;
      for (let j = 0; j < nDep; j++) {
        const a0 = cuts[i] * len;
        const a1 = cuts[i + 1] * len;
        const d0 = (j / nDep) * dep;
        const d1 = ((j + 1) / nDep) * dep;
        const tint = shade(seed + c * 3 + i * 7 + j * 5);
        // Each block rounded on every edge: where two meet, their roundings make the V of a joint.
        if (alongX) b.box([x0 + a0, ya, z0 + d0], [x0 + a1, yb, z0 + d1], BLOCK, { kind: 'block', tint, bevel: BEVEL_BLOCK });
        else b.box([x0 + d0, ya, z0 + a0], [x0 + d1, yb, z0 + a1], BLOCK, { kind: 'block', tint, bevel: BEVEL_BLOCK });
      }
    }
  }
  b.clip([x0, y0 + h, z0], [x1, CEIL, z1]);
}

/** Kerb on a lip with a player clip over it: shots and sight pass over, nobody walks off or stands on it. */
function kerb(b, min2, max2, y, surface = BLOCK) {
  b.box([min2[0], y, min2[1]], [max2[0], y + KERB, max2[1]], surface, { kind: 'block', tint: surface === BLOCK ? 0xaeaaa6 : STEEL_GREY, bevel: surface === BLOCK ? BEVEL_BLOCK : BEVEL_STEEL });
  b.clip([min2[0], y + KERB, min2[1]], [max2[0], CEIL, max2[1]]);
}

/**
 * One sawn granite block as low cover: kneel shoot-over (0.9 m) or kneel-hide (1.3 m), `y` the floor it
 * stands on (a dimension-stone block is 1.2-1.5 m on a side). A kneel-hide block on the pit floor is what a
 * mantle climbs; up on a tier it is capped, since a gap jump would land on it (tests/shared-reach).
 */
function low(b, x, y, z, w, d, h) {
  FOOT.push([x, z, x + w, z + d, y]);
  b.box([x, y, z], [x + w, y + h, z + d], BLOCK, { kind: 'block', tint: shade(Math.round(x * 3 + z * 7)), bevel: BEVEL_BLOCK });
  if (h > 1 && y > T0) b.clip([x, y + h, z], [x + w, CEIL, z + d]);
}

/**
 * A kit prop standing on the floor at `y`. One up on a tier that is taller than a jump gets a clip
 * over its footprint (a gap jump would land on it, tests/shared-reach containment); on the pit floor
 * the kneel-hide props are what a mantle climbs.
 */
function kit(b, type, x, y, z, yaw = 0) {
  b.prop(type, x, y, z, yaw);
  const def = PROPS[type];
  // The prop's own footprint: its collision boxes, turned with it. The size is only an approximation
  // of it (an imported kit part keeps the asset's pivot, so its collider can sit off-centre), and the
  // clip that caps the prop has to cover the collider: a clip built from the size left the compressor's
  // tail open to stand on, and a gap jump landed on it (tests/shared-reach containment).
  const solid = propWorldBoxes(def, x, y, z, Math.round(yaw / 90)).filter((q) => !q.clip);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, top = -Infinity;
  for (const q of solid) {
    minX = Math.min(minX, q.min[0]);
    maxX = Math.max(maxX, q.max[0]);
    minZ = Math.min(minZ, q.min[2]);
    maxZ = Math.max(maxZ, q.max[2]);
    top = Math.max(top, q.max[1]);
  }
  if (!solid.length) {
    // Nothing collides: the size is all there is.
    const turned = Math.round(yaw / 90) % 2 !== 0;
    const fx = (turned ? def.size[2] : def.size[0]) / 2;
    const fz = (turned ? def.size[0] : def.size[2]) / 2;
    FOOT.push([x - fx, z - fz, x + fx, z + fz, y]);
    return;
  }
  FOOT.push([minX, minZ, maxX, maxZ, y]);
  if (!def.collide || y < T0 + 0.01 || top - y <= 1.0) return;
  b.clip([minX - 0.02, top, minZ - 0.02], [maxX + 0.02, CEIL, maxZ + 0.02]);
}

/**
 * Scanned rock over a quarry face (quarry kit): its front `out` metres proud of the face, its body back in the
 * rock. The face stays the collision. `face` is the face's outward normal ('x+', 'x-', 'z+', 'z-'), `plane` its
 * coordinate, `u` the skin's centre along it and `y` its foot.
 */
function skin(b, type, face, plane, u, y, out) {
  const yaw = { 'x+': -90, 'x-': 90, 'z+': 180, 'z-': 0 }[face];
  const at = plane + (face[1] === '+' ? out : -out);
  if (face[0] === 'x') b.prop(type, at, y, u, yaw);
  else b.prop(type, u, y, at, yaw);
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
  floor(b, [STRIP_X, RIM_Z, -STRIP_X, BENCH1_Z], -1, T0, [[STRIP_X, -15, -CR.x1 + 0.0, -11], [CR.x1, -15, -STRIP_X, -11], [-29.5, -11, -26.5, BENCH1_Z], [26.5, -11, 29.5, BENCH1_Z]]);
  tier(b, STRIP_X, -40, -STRIP_X, RIM_Z, T2, [[STRIP_X, -33.5, -STRIP_X, -29]]);
  tier(b, STRIP_X, BENCH1_Z, -STRIP_X, BENCH2_Z, T1, [[STRIP_X, 12.4, -STRIP_X, 14.6]]);
  tier(b, STRIP_X, BENCH2_Z, -STRIP_X, FACE_Z, T2);
  // The quarry face behind bench 2, and the rock bank along the back of the rim road.
  b.box([-52, -1, FACE_Z], [52, 14, 40], ROCK, { kind: 'wall', tint: 1 });
  b.box([WALL_X, T2, -40], [-WALL_X, T2 + 2, RIM_BACK], ROCK, { kind: 'wall', bevel: BEVEL_ROCK });
}

/**
 * The quarry faces in scanned rock (quarry kit, 2026-11-30 review: flat walls read as a grey box). High on a
 * face, out of reach, the skin stands well proud of it; at eye height it keeps close (0.3 m); under a lip the
 * top 0.7 m stays the bare face, so nothing hides a kneeling player at the kerb.
 */
function faces(b) {
  // The outer wall over the spawn strip: boulder rock at eye height, a wide cliff above it, over the landings too.
  for (let z = -29; z <= 20.5; z += 4.5) skin(b, 'kit_rockface', 'x+', WALL_X, z, T1, 0.3);
  for (let z = -27; z <= 19; z += 9) skin(b, 'kit_cliff_big', 'x+', WALL_X, z, T1 + 2.3, 0.8);
  for (const z of [-36.5, 23.5]) skin(b, 'kit_cliff', 'x+', WALL_X, z, T2 + 0.6, 0.6);
  // The rock beside each spawn ramp and the strip's edge over the pit, on the strip side.
  skin(b, 'kit_cliff', 'x-', -45, -26.5, T1, 0.3);
  skin(b, 'kit_cliff', 'x-', -45, 18, T1, 0.3);
  skin(b, 'kit_rockface', 'x-', STRIP_X - 1, -19, T1, 0.3);
  for (const z of [-7.5, -2.7, 2.1, 5.6]) skin(b, 'kit_rockface', 'x-', STRIP_X - 1, z, T1, 0.3);
  // ... and on the pit side, 9 m from the pit floor; talus at its foot.
  skin(b, 'kit_rockface', 'x+', STRIP_X, -19, T0, 0.3);
  skin(b, 'kit_rockface_small', 'x+', STRIP_X, -19, T0 + 3.3, 0.5);
  for (const z of [-6.2, 1.2]) {
    skin(b, 'kit_cliff', 'x+', STRIP_X, z, T0, 0.3);
    skin(b, 'kit_cliff', 'x+', STRIP_X, z, T0 + 4.5, 0.6);
  }
  skin(b, 'kit_rockface', 'x+', STRIP_X, 5.5, T0, 0.3);
  for (const z of [-5.6, 2.6]) b.prop('kit_talus', STRIP_X + 0.95, T0, z, -90);
  // The unquarried buttress in the pit's corner under the rim.
  skin(b, 'kit_rockface', 'x+', -34, -23.5, T0, 0.3);
  skin(b, 'kit_rockface', 'x+', -34, -23.5, T0 + 3.1, 0.5);
  skin(b, 'kit_rockface', 'z+', -21, -37, T0, 0.3);
  skin(b, 'kit_rockface', 'z+', -21, -37, T0 + 3.1, 0.5);
  // The rim's face over the pit (its lip 6.4 m up: the top 1.9 m stays bare), talus at its foot.
  for (const x of [-30.3, -23.6, -17.6]) skin(b, 'kit_cliff', 'z+', RIM_Z, x, T0, 0.3);
  skin(b, 'kit_rockface_small', 'z+', RIM_Z, -9.6, T0, 0.25);
  for (const x of [-30, -17.5]) b.prop('kit_talus', x, T0, RIM_Z + 0.95, 180);
  // Bench 1's face over the pit (its lip 3.2 m up): low rock, talus at its foot.
  for (const x of [-38.4, -35.3, -32.2, -23.8, -20.7, -17.6, -14.5, -11.4]) skin(b, 'kit_rockface_small', 'z-', BENCH1_Z, x, T0, 0.25);
  for (const x of [-36, -19]) b.prop('kit_talus', x, T0, BENCH1_Z - 0.95, 0);
  // Bench 2's face over bench 1, clear of the stairs and what stands against it.
  for (const x of [-34, -26.8, -23.4, -20, -12.5]) skin(b, 'kit_rockface_small', 'z-', BENCH2_Z, x, T1, 0.25);
  // The quarry face behind bench 2: cliff at eye height, a broken skyline over its top.
  for (const x of [-45, -36, -27, -18, -9, -4.5]) skin(b, 'kit_cliff_big', 'z-', FACE_Z, x, T2, 0.35);
  for (const x of [-46, -39, -32, -25, -18, -11, -4]) skin(b, 'kit_cliff', 'z-', FACE_Z, x, T2 + 4.8, 0.8);
  // The rock bank along the back of the rim road.
  for (let x = -47.5; x <= -3; x += 4.6) skin(b, 'kit_rockface', 'z+', RIM_BACK, x, T2, 0.3);
}

/**
 * A work site at each lane (quarry kit, visual and cover-neutral: below the knee, on a wall or against one):
 * sacks and crates on the rim road, pipes, a power box and a rack on the plant's west wall, a cutting floor in
 * the pit, a ladder and stores on bench 1.
 */
function clusters(b) {
  b.prop('kit_cement_bags', -33.5, T2, -33.9, 0);
  // Broken stone round the stacks' feet and the cutting floor, ankle high.
  for (const [x, y, z, yaw] of [[-31, T0, -18.3, 0], [-27.6, T0, -6, 90], [-12, T0, -16.2, 0], [-10.5, T0, -7.7, 0], [-35.4, T0, 2.5, 90], [-35.5, T0, -10.3, 0], [-20.5, T0, -14.2, 30], [-43, T2, -33.6, 0], [-21, T1, 14.6, 0]]) b.prop('kit_rubble', x, y, z, yaw);
  b.prop('kit_wood_crates', -28.5, T2, -34.0, 0);
  b.prop('kit_pipes', CR.x0, 0.4, -8.6, 90);
  b.prop('kit_power_box', CR.x0, 1.3, -16.9, 90);
  kit(b, 'kit_rack', CR.x0 - 0.33, T0, -6.95, 90);
  b.clip([CR.x0 - 0.65, 1.9, -7.43], [CR.x0, CEIL, -6.47]);
  b.prop('kit_cement_bags', -19.0, T0, -10.8, 20);
  b.prop('kit_wood_crates', -24.5, T0, -9.5, 0);
  b.prop('kit_cement_bags', -24.6, T1, 15.9, 0);
  b.prop('kit_wood_crates', -33.2, T1, 15.7, 0);
}

function tierHalf(b) {
  // The spawn strip at +3.2 runs under both spawn ramps; the landings at their tops are +6.4.
  tier(b, WALL_X, -31, STRIP_X, 22, T1, [[-48, -31, -46, 22]]);
  tier(b, WALL_X, -40, STRIP_X, -31, T2);
  tier(b, WALL_X, 22, STRIP_X, FACE_Z, T2);
  // The outer quarry wall, and the rock beside each spawn ramp.
  b.box([-52, -1, -40], [WALL_X, 12, FACE_Z], ROCK, { kind: 'wall', tint: 1 });
  b.box([-45, T1, -31], [STRIP_X, 9, -22], ROCK, { kind: 'wall', bevel: BEVEL_ROCK });
  b.box([-45, T1, 14], [STRIP_X, 9, 22], ROCK, { kind: 'wall', bevel: BEVEL_ROCK });
  // The strip's edge over the pit is unquarried rock: the strip opens only at its ramps and onto bench 1.
  b.box([STRIP_X - 1, T1, -22], [STRIP_X, 9, -16], ROCK, { kind: 'wall', bevel: BEVEL_ROCK });
  b.box([STRIP_X - 1, T1, -10], [STRIP_X, 9, BENCH1_Z], ROCK, { kind: 'wall', bevel: BEVEL_ROCK });
}

function ramps(b) {
  // Spawn strip up to the rim (north) and to bench 2 (south): haul ramps cut in the rock.
  b.ramp({ at: [-47.5, T1, -22], dir: '-z', rise: T2 - T1, run: 9, width: 5, surface: GROUND });
  b.ramp({ at: [-47.5, T1, 14], dir: '+z', rise: T2 - T1, run: 8, width: 5, surface: GROUND });
  // Spawn strip down into the pit.
  b.ramp({ at: [-30, T0, -13], dir: '-x', rise: T1, run: 10, width: 6, surface: GROUND });
  // The pit ramp up to bench 1.
  b.ramp({ at: [-28, T0, -4], dir: '+z', rise: T1, run: 12, width: 4, surface: GROUND });
  // Bench 1 up to bench 2: steel stairs against the face.
  b.stairs({ at: [-30, T1, BENCH2_Z - 5], dir: '+z', rise: T2 - T1, run: 5, width: 2.4, surface: STEEL, tint: STEEL_GREY });
}

function kerbsHalf(b) {
  // Bench 1 lip, broken at the pit ramp and the centre stairs.
  kerb(b, [STRIP_X, BENCH1_Z], [-30, BENCH1_Z + KERB_T], T1);
  kerb(b, [-26, BENCH1_Z], [-9, BENCH1_Z + KERB_T], T1);
  kerb(b, [-6, BENCH1_Z], [-CLAND, BENCH1_Z + KERB_T], T1);
  // Centre stairs: a steel flight up the bench 1 face to the landing in the middle.
  b.stairs({ at: [-CLAND - 6, T0, (CSTAIR_Z + BENCH1_Z) / 2], dir: '+x', rise: T1, run: 6, width: BENCH1_Z - CSTAIR_Z, surface: STEEL, tint: STEEL_GREY });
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
  // The crusher itself: a steel housing through both floors and the roof, the plant's head frame.
  b.box([MACHINE[0], 0, MACHINE[1]], [MACHINE[2], 11.5, MACHINE[3]], STEEL, { kind: 'block', tint: STEEL_GREY, bevel: BEVEL_STEEL });
  // North wall, a door each side; south wall, ground doors and the deck's parapet.
  b.wall([x0, z0 + wall / 2], [x1, z0 + wall / 2], {
    height: wallTop,
    thickness: wall,
    surface: SHEET,
    openings: [
      { at: 3, width: 1.6, head: 2.4, frame: STEEL },
      { at: 13, width: 1.6, head: 2.4, frame: STEEL },
    ],
  });
  b.wall([x0, z1 - wall / 2], [x1, z1 - wall / 2], {
    height: CR.deck + 1.0,
    thickness: wall,
    topClip: CEIL - CR.deck - 1.0,
    surface: SHEET,
    openings: [
      { at: 1.4, width: 1.6, head: 2.4, frame: STEEL },
      { at: 14.6, width: 1.6, head: 2.4, frame: STEEL },
    ],
  });
  // The +3.2 deck: one steel slab round the crusher, open over the stairs.
  const deckRect = [x0 + wall, z0 + wall, x1 - wall, z1 - wall];
  for (const r of cut(deckRect, [MACHINE, STAIR_WELL, [-STAIR_WELL[2], STAIR_WELL[1], -STAIR_WELL[0], STAIR_WELL[3]]])) b.box([r[0], CR.deck - slab, r[1]], [r[2], CR.deck, r[3]], STEEL, { kind: 'floor' });
  // The roof at +6.4, walked on: open round the head frame and over the roof stairs.
  const eastWell = [-ROOF_WELL[2], ROOF_WELL[1], -ROOF_WELL[0], ROOF_WELL[3]];
  for (const r of cut([x0, z0, x1, z1], [MACHINE, ROOF_WELL, eastWell])) b.box([r[0], wallTop, r[1]], [r[2], CR.roof, r[3]], STEEL, { kind: 'floor', tint: STEEL_GREY });
  // Roof edge: kerbs with clips over them (6.4 m to the pit); the gantry lands in the middle of the north edge.
  kerb(b, [x0, z1 - KERB_T], [x1, z1], CR.roof, STEEL);
  // The plant's steel: a fascia round the roof edge and bands round the crusher housing above the roof (visual).
  const fy = [wallTop - 0.4, CR.roof - 0.02];
  b.trim([x0 - 0.06, fy[0], z0 - 0.06], [x1 + 0.06, fy[1], z0 + 0.06], STEEL, { tint: STEEL_GREY });
  b.trim([x0 - 0.06, fy[0], z1 - 0.06], [x1 + 0.06, fy[1], z1 + 0.06], STEEL, { tint: STEEL_GREY });
  b.trim([x0 - 0.06, fy[0], z0 + 0.06], [x0 + 0.06, fy[1], z1 - 0.06], STEEL, { tint: STEEL_GREY });
  b.trim([x1 - 0.06, fy[0], z0 + 0.06], [x1 + 0.06, fy[1], z1 - 0.06], STEEL, { tint: STEEL_GREY });
  for (let y = CR.roof + 0.9; y < 11.2; y += 1.4) b.trim([MACHINE[0] - 0.05, y, MACHINE[1] - 0.05], [MACHINE[2] + 0.05, y + 0.14, MACHINE[3] + 0.05], STEEL, { tint: STEEL_GREY });
  b.trim([MACHINE[0] - 0.08, 11.3, MACHINE[1] - 0.08], [MACHINE[2] + 0.08, 11.6, MACHINE[3] + 0.08], STEEL, { tint: STEEL_GREY });
  // Gantry from the rim lip to the roof.
  b.box([-1.5, CR.roof - 0.3, RIM_Z], [1.5, CR.roof, z0], STEEL, { kind: 'floor', tint: STEEL_GREY });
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
    surface: SHEET,
    openings: [
      { at: 2.6, width: 2, sill: CR.deck + 1.0, head: CR.deck + 2.2, frame: STEEL, clip: true },
      { at: 6.6, width: 6, head: 2.9, frame: STEEL },
    ],
  });
  // Steel columns at the corners and either side of the ground opening, outside the cladding.
  const col = (xa, za, xb, zb) => b.box([xa, 0, za], [xb, wallTop, zb], STEEL, { kind: 'block', tint: STEEL_GREY, bevel: BEVEL_STEEL });
  col(x0 - 0.15, z0 - 0.15, x0 + 0.1, z0 + 0.1);
  col(x0 - 0.15, z1 - 0.1, x0 + 0.1, z1 + 0.15);
  for (const z of [-16.13, -9.87]) col(x0 - 0.15, z - 0.12, x0, z + 0.12);
  // Stairs: ground to deck along the south wall (its foot by the south door, met head-on), deck to roof along the west wall.
  b.stairs({ at: [STAIR_WELL[0], 0, -7.3], dir: '+x', rise: CR.deck, run: STAIR_WELL[2] - STAIR_WELL[0], width: 1.8, surface: STEEL, tint: STEEL_GREY });
  b.stairs({ at: [-6.7, CR.deck, -9], dir: '-z', rise: CR.roof - CR.deck, run: 5, width: 1.8, surface: STEEL, tint: STEEL_GREY });
  // Roof edges: west and north (beside the gantry).
  kerb(b, [x0, z0], [x0 + KERB_T, z1 - KERB_T], CR.roof, STEEL);
  kerb(b, [x0 + KERB_T, z0], [-1.5, z0 + KERB_T], CR.roof, STEEL);
  // The hall: the workshop's carts against the north wall; the deck's plant; drums outside the west wall.
  kit(b, 'kit_tool_cart', -2.0, T0, -19.2, 0);
  kit(b, 'kit_welding_cart', -7.0, T0, -18.9, 0);
  kit(b, 'kit_generator', -4.0, CR.deck, -18.9, 0);
  kit(b, 'kit_compressor', -4.4, CR.deck, -12.5, 0);
  kit(b, 'kit_drums', -8.6, T0, -18.3, 90);
}

// ------------------------------------------------------------------- centre ---

function centre(b) {
  // The block yard south of the crusher: sawn blocks stacked three tiers high, capped. It runs up to
  // the centre stairs, which climb the bench 1 face from both sides to a landing in the middle.
  stack(b, -6, -4.5, 6, CSTAIR_Z, 0, 3.0, 0);
  stack(b, -4.5, -3.6, 4.5, CSTAIR_Z, 3.0, 3.0, 1);
  stack(b, -2.6, -2.6, 2.6, 3.6, 6.0, 3.0, 2);
  b.box([-CLAND, 0, CSTAIR_Z], [CLAND, T1, BENCH1_Z], BLOCK, { kind: 'floor', tint: 0xb1ada9, bevel: BEVEL_BLOCK });
  // Rim: the block store on the haul road. Bench 1: the centre stacks. Bench 2: the top stacks.
  stack(b, -4, -33.5, 4, -29.5, T2, 3.0, 1);
  stack(b, -3, 10.5, 3, 14.5, T1, 3.0, 2);
  stack(b, -3, 20, 3, 24, T2, 4.5, 0);
}

// --------------------------------------------------------------------- pit ---

/** The crane's end trucks ride rails along the rim lip and the bench 2 lip: [x0, x1] and their z spans. */
const TRUCK_X = [CRANE_X - 1.5, CRANE_X + 1.5];
const TRUCK_RIM = [RIM_Z - 3, RIM_Z];
const TRUCK_BENCH = [BENCH2_Z, BENCH2_Z + 3];

function crane(b) {
  const [y0, y1] = CRANE_Y;
  const truck = (z0, z1) => {
    b.box([TRUCK_X[0], T2, z0], [TRUCK_X[1], y1, z1], STEEL, { kind: 'block', tint: YELLOW, bevel: BEVEL_STEEL });
    b.clip([TRUCK_X[0], y1, z0], [TRUCK_X[1], CEIL, z1]);
    // An end truck's detail (visual): wheel housings at its foot, a stiffening band, a capping plate.
    for (const x of [TRUCK_X[0] - 0.05, TRUCK_X[1]]) for (const zc of [z0 + 0.7, z1 - 0.7]) b.trim([x, T2, zc - 0.45], [x + 0.05, T2 + 0.75, zc + 0.45], STEEL, { tint: STEEL_GREY });
    b.trim([TRUCK_X[0] - 0.04, T2 + 1.6, z0 - 0.04], [TRUCK_X[1] + 0.04, T2 + 1.75, z1 + 0.04], STEEL, { tint: YELLOW });
    b.trim([TRUCK_X[0] - 0.05, y1 - 0.12, z0 - 0.05], [TRUCK_X[1] + 0.05, y1 - 0.02, z1 + 0.05], STEEL, { tint: STEEL_GREY });
  };
  truck(TRUCK_RIM[0], TRUCK_RIM[1]);
  truck(TRUCK_BENCH[0], TRUCK_BENCH[1]);
  // The girder between them: an I-section (flanges 1.2 m, web 0.4 m) of yellow-painted rolled steel.
  const z0 = TRUCK_RIM[1];
  const z1 = TRUCK_BENCH[0];
  b.box([CRANE_X - 0.6, y0, z0], [CRANE_X + 0.6, y0 + 0.3, z1], STEEL, { kind: 'block', tint: YELLOW, bevel: BEVEL_STEEL });
  b.box([CRANE_X - 0.2, y0 + 0.3, z0], [CRANE_X + 0.2, y1 - 0.3, z1], STEEL, { kind: 'block', tint: YELLOW, bevel: BEVEL_STEEL });
  b.box([CRANE_X - 0.6, y1 - 0.3, z0], [CRANE_X + 0.6, y1, z1], STEEL, { kind: 'block', tint: YELLOW, bevel: BEVEL_STEEL });
  b.clip([CRANE_X - 0.6, y1, z0], [CRANE_X + 0.6, CEIL, z1]);
  // A rolled girder's detail (visual only): web stiffeners every 1.75 m, bolted splice plates at the thirds, the
  // trolley's rail on the top flange.
  for (let z = z0 + 0.9; z < z1 - 0.5; z += 1.75) b.trim([CRANE_X - 0.56, y0 + 0.3, z - 0.015], [CRANE_X + 0.56, y1 - 0.3, z + 0.015], STEEL, { tint: YELLOW });
  for (const t of [1 / 3, 2 / 3]) {
    const zs = z0 + (z1 - z0) * t;
    b.trim([CRANE_X - 0.24, y0 + 0.36, zs - 0.45], [CRANE_X + 0.24, y1 - 0.36, zs + 0.45], STEEL, { tint: YELLOW });
    b.trim([CRANE_X - 0.62, y0 - 0.02, zs - 0.45], [CRANE_X + 0.62, y0, zs + 0.45], STEEL, { tint: STEEL_GREY });
  }
  b.trim([CRANE_X - 0.05, y1, z0], [CRANE_X + 0.05, y1 + 0.09, z1], STEEL, { tint: STEEL_GREY });
  // The hoist trolley (Poly Haven overhead_crane's winch) under the girder over the pit, its hook hanging.
  b.prop('kit_crane_winch', CRANE_X, y0 - 0.627, -9, 90);
}

function pit(b) {
  // An unquarried buttress in the pit's corner under the rim: with the tall stack it screens the strip's way out.
  rock(b, [STRIP_X, 0, RIM_Z], [-34, 9, -21]);
  // Cut-block stacks: full cover, capped. The tall one screens the foot of the strip ramp.
  stack(b, -33, -22, -29, -19.5, 0, 2.6, 0);
  stack(b, -25.6, -19, -22.6, -1.5, 0, 6.0, 1);
  stack(b, -14, RIM_Z, -10, -17.5, 0, 4.0, 2);
  stack(b, -12, -6.5, -9, -1.5, 0, 2.4, 0);
  stack(b, -15, 3.5, -12, BENCH1_Z, 0, 5.0, 1);
  stack(b, -34, 1, -31, 4, 0, 2.6, 2);
  stack(b, -37, -9, -34, -3, 0, 3.0, 1);
  // Kneel shoot-over cover (0.83-0.97 m) and kneel-hide cover (1.18-1.38 m: a finisher walks round it):
  // single sawn blocks and the kit's crates, drums, carts, barriers and a boulder.
  for (const [x, z] of [[-17.5, -1], [-14, -15], [-27.8, -7.5], [-10, 1]]) low(b, x, T0, z, 1.4, 1.2, 0.9);
  low(b, -18, T0, -8, 1.6, 1.4, 1.3);
  kit(b, 'kit_drums', -30.5, T0, -24.5, 0);
  kit(b, 'kit_long_crates', -26.515, T0, -19.9, 0);
  kit(b, 'kit_ammo_crates', -6.0, T0, -22.5, 0);
  kit(b, 'kit_quarry_barrier', -21.5, T0, -24.0, 0);
  kit(b, 'kit_tool_cart', -6.645, T0, -3.6, 0);
  kit(b, 'kit_boulder', -20.3, T0, 5.1, 90);
  kit(b, 'kit_storage_cart', -18.2, T0, -20.3, 0);
  kit(b, 'kit_ammo_crates_tall', -32.5, T0, 6.0, 0);
  kit(b, 'kit_compressor', -36.7, T0, -17.9, 90);
  // Odds and ends against the stacks (nothing a player trips on).
}

// --------------------------------------------------------------------- rim ---

function rim(b) {
  stack(b, -34, RIM_BACK, -28, -33.1, T2, 2.6, 0);
  stack(b, -16, -32, -11, -29.6, T2, 2.6, 1);
  stack(b, -10, -31.5, -6, RIM_Z - KERB_T, T2, 2.6, 2);
  stack(b, -10, RIM_BACK, -7, -32.5, T2, 2.6, 0);
  stack(b, -22.4, RIM_BACK, -19, -33.1, T2, 2.6, 1);
  kit(b, 'kit_quarry_barrier', -24.3, T2, -33.4, 0);
  low(b, -31, T2, -31, 1.6, 1.4, 1.3);
  kit(b, 'kit_ammo_crates_tall', -17.2, T2, -34.6, 0);
  // A block store on the west end of the lip: with the stack on bench 2's west lip, it keeps the
  // spawns' view through the strip's ways out short.
  stack(b, STRIP_X, RIM_Z - 3, -35, RIM_Z, T2, 2.6, 2);
  kit(b, 'kit_generator', -38.8, T2, -34.6, 0);
}

// ----------------------------------------------------------------- benches ---

function benches(b) {
  // Bench 1 (+3.2).
  stack(b, -9, BENCH1_Z, -6, 11, T1, 2.4, 1);
  stack(b, -9, 13.5, -6, BENCH2_Z, T1, 2.6, 2);
  stack(b, -24, 13.4, -21, BENCH2_Z, T1, 2.6, 0);
  low(b, -24.6, T1, 11.6, 2, 2, 1.3);
  low(b, -19.4, T1, 10.6, 1.4, 1.2, 0.9);
  low(b, -14, T1, 12.4, 1.4, 1.2, 0.9);
  kit(b, 'kit_storage_cart', -17.0, T1, 16.44, 0);
  kit(b, 'kit_ammo_crates_tall', -37.3, T1, 16.4, 0);
  kit(b, 'kit_drums', -34.15, T1, 11.6, 0);
  kit(b, 'kit_drums', -9.57, T1, 10.2, 0);
  kit(b, 'kit_long_crates', -22.5, T1, 10.3, 0);
  // Bench 2 (+6.4): the explosives magazine (a block store with its crates), stacks.
  stack(b, -28, 21, -23, FACE_Z, T2, 2.8, 1);
  stack(b, STRIP_X, BENCH2_Z, -34, BENCH2_Z + 3, T2, 2.6, 2);
  stack(b, -9, BENCH2_Z, -6, 21, T2, 2.6, 0);
  stack(b, -9, 22.5, -6, FACE_Z, T2, 2.6, 1);
  low(b, -13, T2, 22, 1.4, 1.2, 0.9);
  low(b, -33, T2, 21.5, 1.4, 1.2, 0.9);
  kit(b, 'kit_ammo_crates', -16.5, T2, 24.6, 0);
  kit(b, 'kit_quarry_barrier', -26.0, T2, 19.6, 0);
}

// -------------------------------------------------------------- spawn strip ---

function strip(b) {
  // Each screens a way out (the pit ramp, bench 1) from the spawns behind it: nobody looks out of the strip.
  // Each runs from the rock beside a spawn ramp, so the way out is reached round its far end only.
  for (const [z0, z1] of [[-22, -6], [6, 14]]) stack(b, -44.5, z0, -43.5, z1, T1, T2 - T1, 2);
  // Floodlights on the screens, lighting the spawns.
  b.prop('kit_flood_tower', -44.0, T2, -9.0, 90);
  b.prop('kit_flood_tower', -44.0, T2, 9.0, 90);
  // Stores along the outer wall.
  kit(b, 'kit_ammo_crates', -49.3, T1, -11.2, 90);
}

// ---------------------------------------------------------- ground scatter ---

/**
 * Where the working floors carry loose stone and spilled stores: per tier, a z band of the west half and how
 * many pieces. The bands keep a metre and a half off every lip.
 */
const SCATTER = [
  { y: T0, z0: -25.2, z1: 7.2, n: 11 },
  { y: T1, z0: 8.9, z1: 16.3, n: 3 },
  { y: T2, z0: 17.9, z1: 24.7, n: 3 },
  { y: T2, z0: -34.8, z1: -26.9, n: 4 },
];
/**
 * What lies about, by weight: broken stone mostly, a few split sacks and loose crate boards.
 * The counts are the map's triangle budget, not the art's: every piece is drawn twice (the map is
 * mirrored), and the floor dressing is the cheapest thing to give back (it is below the knee, it
 * collides with nothing and it changes no lane). The faces are the map's silhouette and stay whole.
 */
const SCATTER_KINDS = ['kit_rubble', 'kit_rubble', 'kit_rubble', 'kit_rubble', 'kit_rubble', 'kit_rubble', 'kit_cement_bags', 'kit_wood_crates'];

/** mulberry32: a small seeded generator, so the same map comes out of every build. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Loose stone and spilled stores on the floors (kit rubble, cement bags and crate boards: all below the knee,
 * not collidable, so nothing about the cover, the lanes or the nav changes). Seven in ten lie at the foot of a
 * stack or block, where a working quarry's debris gathers; the rest across the open floor, evenly spaced.
 * Kept off the ramps, the stairs, the plant and the crane's trucks.
 */
function scatter(b) {
  const keepOff = [
    [-30.6, -4.6, -25.4, 8.6],
    [-40.5, -16.5, -29.5, -9.5],
    [-32, 11.5, -28, 17.5],
    [-9, 6, -2, 8.5],
    [-8.6, -20.6, 8.6, -5.4],
    [TRUCK_X[0] - 0.5, TRUCK_RIM[0] - 0.5, TRUCK_X[1] + 0.5, TRUCK_RIM[1] + 0.5],
    [TRUCK_X[0] - 0.5, TRUCK_BENCH[0] - 0.5, TRUCK_X[1] + 0.5, TRUCK_BENCH[1] + 0.5],
  ];
  const inside = (r, x, z, pad) => x > r[0] - pad && x < r[2] + pad && z > r[1] - pad && z < r[3] + pad;
  SCATTER.forEach((band, bi) => {
    const rnd = seeded(0xb1e57 + bi * 7919);
    const near = FOOT.filter((f) => Math.abs(f[4] - band.y) < 0.01 && f[0] >= -40 && f[2] <= 0 && f[3] > band.z0 - 2.5 && f[1] < band.z1 + 2.5);
    const placed = [];
    for (let tries = 0; placed.length < band.n && tries < band.n * 60; tries++) {
      let x;
      let z;
      if (near.length && rnd() < 0.7) {
        const f = near[Math.floor(rnd() * near.length)];
        const off = 0.55 + rnd() * 1.1;
        const along = rnd();
        const side = Math.floor(rnd() * 4);
        if (side === 0) [x, z] = [f[0] - off, f[1] + (f[3] - f[1]) * along];
        else if (side === 1) [x, z] = [f[2] + off, f[1] + (f[3] - f[1]) * along];
        else if (side === 2) [x, z] = [f[0] + (f[2] - f[0]) * along, f[1] - off];
        else [x, z] = [f[0] + (f[2] - f[0]) * along, f[3] + off];
      } else {
        x = -38.5 + rnd() * 37;
        z = band.z0 + rnd() * (band.z1 - band.z0);
      }
      if (x < -39 || x > -1 || z < band.z0 || z > band.z1) continue;
      if (FOOT.some((f) => inside(f, x, z, 0.35))) continue;
      if (keepOff.some((r) => inside(r, x, z, 0))) continue;
      if (placed.some((p) => (p[0] - x) * (p[0] - x) + (p[1] - z) * (p[1] - z) < 2.2 * 2.2)) continue;
      placed.push([x, z]);
      const kind = SCATTER_KINDS[Math.floor(rnd() * SCATTER_KINDS.length)];
      b.prop(kind, Math.round(x * 100) / 100, band.y, Math.round(z * 100) / 100, Math.round(rnd() * 360));
    }
  });
}

function spawns(b) {
  // DS288 pacing: the strip stands 1 m further in — the screen stacks at x -44.5 and the
  // flood towers on them leave no more room behind the screens (tests/map-transit).
  const team = [
    [-46.5, -20, 0],
    [-48, -15.5, -20],
    [-45, -12, 0],
    [-48, -8.5, -30],
    [-47.5, -4.5, -30],
    [-45, -1, -140],
    [-47.5, 2.5, -150],
    [-45.5, 6.5, 180],
    [-48, 9.5, 180],
    [-45, 12, 0],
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
  b.light([-5.4, 2.6, -14], { color: TUBE, intensity: 18, range: 10, fixture: 'none' });
  b.light([-5.4, 5.6, -16], { color: TUBE, intensity: 14, range: 10, fixture: 'none' });
  // The strip's floodlights on the screens, aimed at the spawns (west of the screen footprint and its clip).
  b.light([-44.6, T2 + 1.6, -9.0], { kind: 'spot', color: FLOOD, intensity: 70, range: 18, angle: 1.15, dir: [-0.55, -0.75, 0.35], fixture: 'none' });
  b.light([-44.6, T2 + 1.6, 9.0], { kind: 'spot', color: FLOOD, intensity: 70, range: 18, angle: 1.15, dir: [-0.55, -0.75, -0.35], fixture: 'none' });
  // The floodlights on the bench 1 centre stacks, over the bench; on the rim store, over the haul road.
  b.prop('kit_flood_tower', -1.2, T1 + 3.0, 12.5, 90);
  b.prop('kit_flood_tower', -1.2, T2 + 3.0, -31.5, 90);
  b.light([-3.1, T1 + 3.0 + 1.6, 12.5], { kind: 'spot', color: FLOOD, intensity: 90, range: 22, angle: 1.1, dir: [-0.7, -0.6, -0.4], fixture: 'none' });
  b.light([-1.2, T2 + 3.0 + 1.6, -29.4], { kind: 'spot', color: FLOOD, intensity: 70, range: 20, angle: 1.1, dir: [-0.75, -0.6, 0.3], fixture: 'none' });
}
