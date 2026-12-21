// Drydock: the Port of Halvern container terminal at golden hour. Authored as the
// 86 x 70 m plan drawn below and built 106 x 86 m: MapBuilder.stretch() opens
// the alleys, the gate yards, the quay apron and the warehouse along seams that
// cross only ground, long walls and roofs (see STRETCH; planToWorld() maps
// the plan's coordinates into the built map).
// Three lanes run east-west between the team gates; north is -Z, east is +X.
//
//            W gate                      water, barge                     E gate
//          +--------+---------------------------------------------+--------+
//   north  | spawn  |  QUAY      crane A      apron     crane B   | spawn  |   62 m sight line along
//          | yards  |  set-down boxes, truck, cargo, bollards     | yards  |   the edge walk
//          |        +------+-----------+ OFFICE  +----------+-----+        |
//   middle | screen | STACKS: north path, deck + nest, south path | screen |   container maze around
//          | of     |  alley   CROSSING (double stack)   alley    | of     |   the crossing
//          | boxes  +------+----------------------------------+---+ boxes  |
//          |        |  DOCKS: trucks, forklifts, the loading apron|        |
//   south  |        +---------------------------------------------+        |   racking hall, gallery
//          |        |  WAREHOUSE: racks, sorting floor, gallery   |        |   over the loading doors
//          +--------+---------------------------------------------+--------+
//
// Two levels: the office floor / lookout balcony and the warehouse gallery at
// 3.2 m, a container deck with an open-box nest at 2.59 m in each half of the
// maze (steel stair on one side, crate climb on the other). Collision is
// mirrored about x = 0, so both teams travel the same distance to every
// contested point; paint, vehicles, lettering and the moored barge differ per
// side. ALPHA starts behind the west screen, BRAVO behind the east one.
//
// Sight lines are deliberate. The edge walk of the quay is the one long lane
// (60 m, broken only by the crane legs); everywhere else a line is cut within
// about 45 m by the T of boxes in the crossing (its upper box bridges a tunnel
// to the office wall), the office forecourt walls, hoardings at the alley and
// gate mouths, staggered racks and the screen behind the warehouse stair. No
// spawn sees another spawn or further than the mouth of a lane.
//
// The low sun stands over the water a little west of north: the quay and the
// warehouse front are lit, shadows run south-east down the yard, and neither
// team looks into it.

import { MapBuilder, stretchCoord, unstretchCoord } from './builder.js';

/** ISO container height: the walkable height of a container roof. */
const CH = 2.59;
/** Upper floor of the office and of the warehouse gallery. */
const F1 = 3.2;
/** Office footprint (half width, north face, south face). */
const OX = 7;
const OZ0 = -17;
const OZ1 = -8.5;
/** Warehouse footprint (half length, north face, south face, eaves). */
const WX = 27;
const WZ0 = 15;
const WZ1 = 35;
const EAVE = 7.5;
/** South edge of the quay apron. */
const QZ = -18.5;
/** Centre line of the container screens that close the team gates. */
const SCREEN_X = -33;
/** Crane rails. */
const RAIL_SEA = -34;
const RAIL_LAND = -19;
/** Structural grid of the warehouse (portal frames). */
const FRAMES = [-24, -18, -12, -6, 0, 6, 12, 18, 24];

const WHITE = 0xd8d4c4;
const YELLOW = 0xc9a227;
const DARK = 0x1c1c1c;
/** Sun-bleached yard asphalt, the darker gate roads, the two casts of the quay apron. */
const YARD = 0x5b5953;
const ROAD = 0x48474a;
const APRON_A = 0xa9a59b;
const APRON_B = 0x9d9a92;
const PAINT = ['grey', 'blue', 'red', 'green', 'white', 'blue', 'grey', 'orange', 'red', 'green', 'white', 'yellow'];

/**
 * Seams of MapBuilder.stretch(): beside the container maze, not through it (the alleys and the
 * gate yards behind the screens in x; the crossing and the quay apron / warehouse depth in z).
 */
export const STRETCH = Object.freeze(/** @type {Readonly<{x: ReadonlyArray<readonly [number, number]>, z: ReadonlyArray<readonly [number, number]>}>} */ ({ x: [[11.5, 6], [38, 4]], z: [[24, 8]] }));

/** Where a point of the plan (the coordinates written in this file) lies in the built map. */
export function planToWorld(x, z) {
  return [stretchCoord(STRETCH.x, x), stretchCoord(STRETCH.z, z)];
}

/** The plan point of a world point (inside a seam's new space: the seam line). */
export function worldToPlan(x, z) {
  return [unstretchCoord(STRETCH.x, x), unstretchCoord(STRETCH.z, z)];
}

/** @returns {import('../types.js').MapDef} */
export function build() {
  const b = new MapBuilder({
    id: 'drydock',
    name: 'Drydock',
    blurb: 'Container port at golden hour. A long quay sight line, an open crossing between the stacks and a warehouse interior.',
  });
  // Opened up from the 86 x 70 m plan to 110 x 90 m along seams that cross only ground, long walls,
  // rails and roofs (MapBuilder.stretch): wider alleys and crossing, roomier stacks, a deeper quay
  // apron and warehouse. Every prop, stair and door keeps its size; coordinates below are the plan's.
  b.stretch(STRETCH);
  b.bounds([-43, -0.5, -35], [43, 16, 35]);
  b.lighting({
    timeOfDay: 'golden hour',
    skyMeasured: { irradiance: 4.992960137109564, median: 1.2390460968017578, rgb: [4.367, 5.093, 5.849] },
    sunDir: [-0.33, 0.31, -0.89],
    sunColor: 0xffb472,
    sunIntensity: 4.2,
    skyTurbidity: 4.5,
    skyRayleigh: 3.6,
    skyMie: 0.005,
    skyMieG: 0.8,
    // firstmin-2, the world's look: deeper shade (less sky fill), haze you can see at fighting range, a filmic grade.
    ambientIntensity: 1.3,
    fogColor: 0xe0b083,
    fogDensity: 0.0085,
    exposure: 1.12,
    skyClouds: 0.4,
    // Audit next tier: golden-hour identity — contrast pushed to 1.26, saturation near the top of
    // the muted band, teal shade under a warm light split, and the strongest sun glare of any map.
    grade: { temperature: 0.24, tint: 0.02, contrast: 1.26, saturation: 0.98, splitShadow: [-0.042, 0.006, 0.048], splitLight: [0.046, 0.01, -0.048], sunGlare: 0.7, vignette: 0.4 },
    windDir: [0.75, 0.66],
    windStrength: 0.4,
    dust: 0.45,
    ambience: 'harbour',
    backdrop: 'harbour',
  });

  ground(b);
  office(b);
  warehouseShell(b);
  centre(b);
  barge(b);
  b.mirror('x', (mb, m) => {
    boundary(mb, m);
    gate(mb, m);
    quayHalf(mb, m);
    stacksHalf(mb, m);
    dockHalf(mb, m);
    warehouseHalf(mb, m);
    officeHalf(mb, m);
    spawns(mb);
    zones(mb, m);
  });
  b.zone('quay_mid', 'QUAYSIDE', [-10, -35], [10, QZ]);
  b.zone('office', 'HARBOUR OFFICE', [-8.5, QZ], [8.5, OZ1]);
  b.zone('crossing', 'CROSSING', [-12, OZ1], [12, 5]);
  b.zone('dock_mid', 'CENTRE DOCK', [-9, 5], [9, WZ0]);
  b.zone('sorting', 'SORTING FLOOR', [-9, WZ0], [9, WZ1]);
  b.siteOf('crossing');
  b.siteOf('sorting'); // Demolition site B (Tier 2.1): rounds 3-4, 7-8... plant here
  // Stronghold hardpoints (6.11): the centre column, quay to sorting floor.
  b.hardpointOf('quay_mid').hardpointOf('crossing').hardpointOf('dock_mid').hardpointOf('sorting');

  // Menu and loading fly-through: down the quay, over the stacks, along the docks and back; it never crosses a wall.
  // The second shot sits inboard of the quay crane's sea legs, so the flight passes under its
  // girders (11-13 m, drawn but not solid) instead of being lifted over a leg into them.
  b.cinematic([
    { pos: [-30, 6.5, -32], look: [-6, 2.4, -26] },
    { pos: [-8, 5.2, -26.5], look: [2, 3.2, -18] },
    { pos: [8, 7.5, -21], look: [3, 2, -8] },
    { pos: [21, 8.6, -9], look: [3, 1.2, -3] },
    { pos: [20, 6.2, 8.5], look: [-4, 2.6, 14.5] },
    { pos: [-8, 6, 9], look: [-20, 2, 15] },
    { pos: [-30, 7, -6], look: [-14, 1.5, -9] },
  ]);
  return b.finish();
}

// ----------------------------------------------------------------- helpers ---
/** Deterministic colour pick that differs between the two halves. */
function paint(i, m) {
  return PAINT[(i * 5 + (m ? 3 : 0)) % PAINT.length];
}

/**
 * Closed container, or a stack of them. `o` = 'x' (long axis east-west) or
 * 'z' (north-south); one colour index per level, bottom first.
 */
function cont(b, m, len, x, z, o, colours, y = 0) {
  const type = len === 40 ? 'container_40' : 'container_20';
  colours.forEach((c, level) => {
    const flip = (c + level) % 2 === 1;
    b.prop(type, x, y + level * CH, z, o === 'x' ? (flip ? 180 : 0) : flip ? 270 : 90, { variant: paint(c, m) });
  });
}

/** Open container whose mouth faces `dir` ('e' | 'w' | 'n' | 's') as written for the west half. */
function openCont(b, m, x, z, dir, colour, y = 0) {
  const yaw = { e: 0, n: 90, w: 180, s: 270 }[dir];
  // An x mirror reflects yaw as if the front were -Z; a container's mouth is on its +X end.
  b.prop('container_20_open', x, y, z, m ? yaw - 180 : yaw, { variant: paint(colour, m) });
}

/** Prop table: rows of [type, x, z, yawDeg = 0, variant, y = 0, text]. */
function put(b, rows) {
  for (const [type, x, z, yaw = 0, variant, y = 0, text] of rows) {
    const opts = {};
    if (variant) opts.variant = variant;
    if (text) opts.text = text;
    b.prop(type, x, y, z, yaw, opts);
  }
}

/** Ground decal table: rows of [kind, x, z, width, height, rotDeg = 0, opacity = 0.55, colour]. */
function marks(b, rows) {
  for (const [kind, x, z, w, h, rot = 0, opacity = 0.55, color] of rows) {
    const opts = { size: [w, h], rot, opacity };
    if (color !== undefined) opts.color = color;
    b.decal(kind, [x, 0, z], opts);
  }
}

/** Painted line on the ground between two axis-aligned points. */
function line(b, x0, z0, x1, z1, opts = {}) {
  const ew = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
  b.decal(opts.kind || 'road_line', [(x0 + x1) / 2, opts.y || 0, (z0 + z1) / 2], {
    size: [ew ? Math.abs(x1 - x0) : Math.abs(z1 - z0), opts.w || 0.12],
    rot: ew ? 0 : 90,
    color: opts.color !== undefined ? opts.color : WHITE,
    opacity: opts.opacity || 0.8,
  });
}

/** Painted outline of a rectangle on the ground (container slot, parking bay, keep-clear box). */
function outline(b, x0, z0, x1, z1, opts = {}) {
  line(b, x0, z0, x1, z0, opts);
  line(b, x0, z1, x1, z1, opts);
  line(b, x0, z0, x0, z1, opts);
  line(b, x1, z0, x1, z1, opts);
}

/** Stencil lettering on the ground, upright for someone facing `face` ('n' | 's' | 'e' | 'w'). */
function groundText(b, text, x, z, face, size = [2.4, 0.5], color = WHITE, y = 0) {
  b.decal('stencil_text', [x, y, z], { size, rot: { n: 0, w: 90, s: 180, e: -90 }[face], text, color, opacity: 0.75 });
}

/** Decal on a wall: `n` is the wall normal. */
function wallDecal(b, kind, pos, n, size, opts = {}) {
  b.decal(kind, pos, { normal: n, size, ...opts });
}

// ------------------------------------------------------------------ ground ---
function ground(b) {
  const slab = (x0, z0, x1, z1, surface, tint) => b.box([x0, -4, z0], [x1, 0, z1], surface, { kind: 'floor', tint });
  // Quay apron: cast bays between the two crane rail beds, the rails let in flush.
  slab(-45, -35, 45, RAIL_SEA - 0.3, 'concrete', APRON_B);
  const bays = [-45, -31.4, -18.8, -6.2, 6.2, 18.8, 31.4, 45];
  for (let i = 0; i < bays.length - 1; i++) slab(bays[i], RAIL_SEA + 0.3, bays[i + 1], RAIL_LAND - 0.3, 'concrete', i % 2 ? APRON_B : APRON_A);
  for (const z of [RAIL_SEA, RAIL_LAND]) {
    slab(-45, z - 0.3, -31.4, z + 0.3, 'concrete', APRON_A);
    slab(-31.4, z - 0.3, 31.4, z + 0.3, 'concrete_dark', 1);
    slab(31.4, z - 0.3, 45, z + 0.3, 'concrete', APRON_A);
    b.trim([-31.2, 0, z - 0.04], [31.2, 0.035, z + 0.04], 'metal_rust', { tint: 2 });
  }
  slab(-45, RAIL_LAND + 0.3, 45, QZ, 'concrete', APRON_B);
  // Yard, gate roads, the loading apron and the warehouse slab.
  slab(-33, QZ, 33, 11, 'asphalt', YARD);
  slab(-27, 11, 27, WZ0, 'concrete', 1);
  slab(-27, WZ0, 27, 37, 'concrete', 2);
  for (const s of [-1, 1]) {
    slab(s < 0 ? -45 : 33, QZ, s < 0 ? -33 : 45, 37, 'asphalt', ROAD);
    slab(s < 0 ? -33 : 27, 11, s < 0 ? -27 : 33, 37, 'asphalt', YARD);
  }
  b.perimeter({ sides: 'ew', height: 5.5, thickness: 0.6, surface: 'concrete', tint: 1 });
  // Quay coping between the end walls; a ladder head at each berth end.
  for (const [x0, x1] of [[-43, -33.25], [-32.75, 32.75], [33.25, 43]]) b.box([x0, 0, -35], [x1, 0.2, -34.6], 'concrete_dark', { kind: 'block', tint: 2 });
  for (const x of [-28.2, -7.2, 7.2, 28.2]) {
    for (const dx of [-0.24, 0.24]) b.trim([x + dx - 0.025, 0.2, -34.97], [x + dx + 0.025, 1.0, -34.92], 'painted_metal', { tint: 4 });
    b.trim([x - 0.265, 1.0, -34.975], [x + 0.265, 1.05, -34.915], 'painted_metal', { tint: 4 });
  }
  // Cable trench under precast covers along the edge walk; a life-ring post per berth.
  for (const [x0, x1] of [[-30.8, -19.2], [-18.4, -6.6], [-5.8, 5.8], [6.6, 18.4], [19.2, 30.8]]) b.trim([x0, 0, -33.2], [x1, 0.025, -32.8], 'concrete', { tint: 3 });
  for (const x of [-12.4, 12.4]) {
    b.trim([x - 0.04, 0.2, -34.9], [x + 0.04, 1.45, -34.82], 'painted_metal', { tint: 2 });
    b.trim([x - 0.3, 0.95, -34.82], [x + 0.3, 1.55, -34.72], 'painted_metal', { tint: 6 });
  }
  // Timber dolphins off the empty west berth.
  for (const x of [-27, -19, -11]) {
    b.box([x - 0.3, -3, -36.9], [x + 0.3, 0.9, -36.3], 'wood_planks', { tint: 3 });
    b.trim([x - 0.34, 0.9, -36.94], [x + 0.34, 1.0, -36.26], 'metal_rust', { tint: 2 });
  }
  b.water(-1.5, [-160, -220], [160, -35]);
  // Long paint on the apron: the edge line, the truck lane, the land rail keep-clear.
  line(b, -31.5, -34.47, 31.5, -34.47, { color: YELLOW, w: 0.14 });
  line(b, -31, -24.3, 31, -24.3, { w: 0.12, opacity: 0.6 });
  line(b, -31, -22.2, 31, -22.2, { kind: 'road_dash', w: 0.14 });
  line(b, -31, -20.1, 31, -20.1, { color: YELLOW, w: 0.1, opacity: 0.6 });
  line(b, -27, 11.06, 27, 11.06, { color: YELLOW, w: 0.12, opacity: 0.7 });
}

/** Yard walls, the piers that carry them over the water, the closed team gate and their dressing (per side). */
function boundary(b, m) {
  // South boundary either side of the warehouse, whose back wall closes the middle.
  b.box([-43.6, -0.5, 35], [-WX - 0.1, 5.5, 35.6], 'concrete', { kind: 'wall', tint: 1 });
  b.box([-45.5, -4, -38], [-43, 5.5, -35], 'concrete', { kind: 'wall', tint: 1 });
  b.trim([-43.75, 5.5, -38.1], [-42.9, 5.66, 35.75], 'concrete_dark', { tint: 2 });
  b.trim([-42.9, 5.5, 34.9], [-WX - 0.1, 5.66, 35.75], 'concrete_dark', { tint: 2 });
  const piers = [-27, -17.5, -8, 1.5, 11, 20.5, 30];
  for (const z of piers) {
    b.box([-43, 0, z - 0.3], [-42.78, 5.3, z + 0.3], 'concrete', { tint: 3 });
    b.trim([-43.32, 5.66, z - 0.035], [-43.26, 6.5, z + 0.035], 'metal_plate', { tint: 1 });
  }
  for (const x of [-39.5, -29.6]) b.box([x - 0.3, 0, 34.78], [x + 0.3, 5.3, 35], 'concrete', { tint: 3 });
  // Three strands of wire along the wall head.
  for (const y of [5.98, 6.22, 6.44]) b.trim([-43.3, y, -35], [-43.28, y + 0.02, 35], 'metal_plate', { tint: 0 });
  // The gate itself: a ribbed steel slider closed across the lorry entrance.
  b.trim([-43, 0.14, -7.6], [-42.93, 4.3, 1.1], 'painted_metal', { tint: m ? 0x5a7654 : 0x4a6b8c });
  for (let i = 0; i < 9; i++) b.trim([-42.93, 0.14, -7.135 + i * 0.97], [-42.885, 4.3, -7.065 + i * 0.97], 'painted_metal', { tint: 5 });
  b.trim([-43, 4.3, -7.9], [-42.74, 4.58, 1.4], 'metal_plate', { tint: 1 });
  b.trim([-42.99, 0.03, -7.66], [-42.86, 0.14, 1.16], 'metal_plate', { tint: 1 });
  wallDecal(b, 'hazard_stripes', [-42.93, 0.75, -3.25], [1, 0, 0], [8.4, 0.5], { opacity: 0.75 });
  wallDecal(b, 'stencil_text', [-42.74, 4.44, -3.25], [1, 0, 0], [3.4, 0.2], { text: m ? 'GATE 2  EAST  NO ENTRY' : 'GATE 1  WEST  NO ENTRY', color: WHITE, opacity: 0.85 });
  wallDecal(b, 'rust_streak', [-42.93, 2.9, -5.6], [1, 0, 0], [0.8, 2.4], { opacity: 0.4 });
  wallDecal(b, 'rust_streak', [-42.93, 3.1, -0.4], [1, 0, 0], [0.6, 2.0], { opacity: 0.35 });
  // Gatehouse: a shuttered brick lodge beside the gate.
  b.box([-42.9, 0, 3.3], [-40.7, 2.6, 6.1], 'brick', { tint: 3 });
  b.box([-43, 2.6, 3.1], [-40.5, 2.74, 6.3], 'concrete', { kind: 'roof', tint: 1 });
  b.trim([-40.7, 0.9, 4], [-40.65, 1.9, 5.4], 'metal_plate', { tint: 2 });
  b.trim([-40.7, 0.82, 3.94], [-40.6, 0.9, 5.46], 'concrete', { tint: 2 });
  b.trim([-42.2, 0, 3.25], [-41.3, 2.05, 3.3], 'painted_metal', { tint: 5 });
  wallDecal(b, 'stencil_text', [-40.7, 2.25, 4.7], [1, 0, 0], [1.7, 0.22], { text: m ? 'GATEHOUSE 2' : 'GATEHOUSE 1', color: WHITE, opacity: 0.8 });
  wallDecal(b, 'grime', [-40.7, 0.45, 4.7], [1, 0, 0], [2.8, 0.8], { opacity: 0.45 });
  // Conduit along the wall with a junction box in every second bay.
  b.trim([-43, 2.86, -34.6], [-42.955, 2.905, -8.3], 'metal_plate', { tint: 1 });
  b.trim([-43, 2.86, 6.3], [-42.955, 2.905, 34.8], 'metal_plate', { tint: 1 });
  for (const z of [-22.4, 8.6, 25.4]) b.trim([-43, 2.7, z - 0.16], [-42.9, 3.06, z + 0.16], 'painted_metal', { tint: 5 });
  // Wear, one grime band per bay.
  const bays = [-35, ...piers, 35];
  for (let i = 0; i < bays.length - 1; i++) {
    if (i === 3) continue;
    const z0 = bays[i] + (i ? 0.3 : 0);
    const z1 = bays[i + 1] - (i < bays.length - 2 ? 0.3 : 0);
    wallDecal(b, 'grime', [-43, 0.5, (z0 + z1) / 2], [1, 0, 0], [z1 - z0, 1.0], { opacity: 0.5 });
  }
  wallDecal(b, 'grime', [-35.3, 0.45, 35], [0, 0, -1], [3.6, 0.9], { opacity: 0.5 });
  wallDecal(b, 'water_stain', [-43, 3.9, -22.4], [1, 0, 0], [2.6, 3.0], { opacity: 0.5 });
  wallDecal(b, 'water_stain', [-43, 4.0, 15.6], [1, 0, 0], [3.2, 2.8], { opacity: 0.45 });
  wallDecal(b, 'crack', [-43, 1.8, 5.8], [1, 0, 0], [2.4, 2.8], { opacity: 0.6 });
  wallDecal(b, 'crack', [-43, 2.2, -30.6], [1, 0, 0], [2.0, 2.4], { opacity: 0.5 });
  wallDecal(b, 'graffiti', [-43, 1.5, 24.6], [1, 0, 0], [3.2, 1.6], { opacity: 0.5 });
  wallDecal(b, 'stencil_text', [-43, 3.6, -12.75], [1, 0, 0], [5.2, 0.55], { text: m ? 'EAST GATE  LANE 2' : 'WEST GATE  LANE 1', color: DARK, opacity: 0.7 });
  wallDecal(b, 'stencil_text', [-43, 3.6, 15.75], [1, 0, 0], [5.6, 0.5], { text: 'PORT OF HALVERN', color: DARK, opacity: 0.6 });
  wallDecal(b, 'poster', [-43, 1.6, 17.4], [1, 0, 0], [0.7, 1.0], { text: 'HARD HATS BEYOND THIS POINT' });
  wallDecal(b, 'poster', [-43, 1.6, -15.6], [1, 0, 0], [0.7, 1.0], { text: m ? 'ALL VISITORS REPORT TO DISPATCH' : 'ALL VISITORS REPORT TO RECEPTION' });
  // Overhead line along the wall.
  const poles = [-31.5, -10.4, 9.9, 32];
  for (const z of poles) b.prop('power_pole', -42.35, 0, z, 90);
  for (let i = 0; i < poles.length - 1; i++) b.cable([-42.35, 8.1, poles[i]], [-42.35, 8.1, poles[i + 1]], { sag: 0.9 });
  b.cable([-42.35, 8.1, 32], [-WX + 0.3, 7.6, 33.8], { sag: 1.2 });
}

// ------------------------------------------------------------------ office ---
function office(b) {
  const t = 0.25;
  const h = F1 - 0.25;
  // Ground floor: brick, tiled, two rooms ringed around the central stair.
  b.room([-OX, OZ0], [OX, OZ1], {
    height: h,
    thickness: t,
    wall: 'brick',
    wallTint: 1,
    ceiling: 'concrete',
    ceilingThickness: 0.25,
    ceilingHole: { min: [-0.72, -15.3], max: [0.72, -10.5] },
    openings: {
      n: [{ at: 3, width: 1.6, sill: 1.0, head: 2.2, clip: true }, { at: 7, width: 1.6, head: 2.2 }, { at: 11, width: 1.6, sill: 1.0, head: 2.2, clip: true }],
      s: [{ at: 3, width: 1.5, head: 2.4 }, { at: 7, width: 1.8, sill: 1.0, head: 2.2, clip: true }, { at: 11, width: 1.5, head: 2.4 }],
    },
  });
  b.floor([-OX + t, OZ0 + t], [OX - t, OZ1 - t], 0.08, 'tile', { thickness: 0.08, tint: 1 });
  b.box([-0.8, 0, OZ0 - 0.07], [0.8, 0.08, OZ0 + t], 'concrete_dark', { kind: 'floor', tint: 2 });
  // First floor: plaster, a control gallery along the north windows and two back rooms. The
  // windows are shot through, never climbed through: a sill 0.9 m up is a step out onto the roofs.
  const pane = { sill: 0.9, head: 2.1, clip: true };
  b.room([-OX, OZ0], [OX, OZ1], {
    y: F1,
    height: h,
    thickness: t,
    wall: 'plaster',
    wallTint: 0,
    ceiling: 'concrete_dark',
    ceilingThickness: 0.25,
    openings: {
      n: [{ at: 2, width: 1.4, head: 2.4 }, { at: 5.4, width: 2.2, ...pane }, { at: 8.6, width: 2.2, ...pane }, { at: 12, width: 1.4, head: 2.4 }],
      s: [{ at: 2.8, width: 1.8, ...pane }, { at: 11.2, width: 1.8, ...pane }],
      w: [{ at: 3.6, width: 1.4, ...pane }],
      e: [{ at: 3.6, width: 1.4, ...pane }],
    },
  });
  // Parapet with its coping, the plinth and string course on the street faces.
  const roofY = 2 * F1;
  b.room([-OX, OZ0], [OX, OZ1], { y: roofY, height: 0.7, thickness: t, wall: 'plaster', wallTint: 0 });
  for (const z of [OZ0, OZ1 - t]) b.trim([-OX - 0.06, roofY + 0.7, z - 0.06], [OX + 0.06, roofY + 0.78, z + t + 0.06], 'concrete', { tint: 2 });
  for (const [x0, x1] of [[-OX - 0.045, -0.87], [0.87, OX + 0.045]]) b.trim([x0, 0, OZ0 - 0.045], [x1, 0.45, OZ0], 'concrete_dark', { tint: 0 });
  b.trim([-3.33, 0, OZ1], [3.33, 0.45, OZ1 + 0.045], 'concrete_dark', { tint: 0 });
  b.trim([-OX - 0.06, F1 - 0.15, OZ1], [OX + 0.06, F1 - 0.01, OZ1 + 0.06], 'concrete', { tint: 2 });
  b.stairs({ at: [0, 0.08, -15], dir: '+z', rise: F1 - 0.08, run: 4.5, width: 1.4, surface: 'wood_planks', tint: 1 });
  // Lookout balcony over the quay: slab on steel beams, a channel along its edge.
  b.floor([-8.4, QZ], [8.4, OZ0], F1, 'concrete_dark', { thickness: 0.2 });
  b.trim([-8.44, F1 - 0.23, QZ - 0.05], [8.44, F1 + 0.05, QZ], 'painted_metal', { tint: 5 });
  for (let i = 0; i < 8; i++) b.prop('railing', -7.35 + i * 2.1, F1, QZ + 0.03);
  b.prop('railing', 0, F1, -15.34);
  // Roof plant.
  put(b, [['ac_unit', -3.6, -10.4, 180, 0, roofY], ['ac_unit', -2.4, -10.4, 180, 0, roofY], ['water_tank', 4.4, -11, 0, 0, roofY], ['antenna', 5.6, -15.4, 20, 0, roofY], ['flag_pole', -6.2, -9.4, 0, 0, roofY]]);
  b.trim([0.9, roofY, -14.6], [2.1, roofY + 0.45, -13.4], 'metal_plate', { tint: 1 }); // roof hatch
  b.trim([-5.6, roofY, -15.6], [-4.9, roofY + 0.9, -14.9], 'metal_plate', { tint: 2 }); // vent cowl
  b.cable([5.6, roofY + 4.2, -15.4], [-42.35, 8.1, -10.4], { sag: 2.2 });
  b.cable([5.6, roofY + 4.2, -15.4], [26.4, 6.4, 12.2], { sag: 1.6 });
  b.cable([-6.2, roofY + 6.6, -9.4], [-12, 6.4, -10.4], { sag: 0.5 });
  // Lettering and wear.
  wallDecal(b, 'stencil_text', [0, roofY + 0.36, OZ0], [0, 0, -1], [6.4, 0.46], { text: 'HALVERN HARBOUR OFFICE', color: DARK, opacity: 0.85 });
  wallDecal(b, 'stencil_text', [0, roofY + 0.36, OZ1], [0, 0, 1], [4.6, 0.42], { text: 'PORT OF HALVERN', color: DARK, opacity: 0.8 });
  wallDecal(b, 'grime', [0, 0.72, OZ1], [0, 0, 1], [6.4, 0.5], { opacity: 0.4 });
  wallDecal(b, 'water_stain', [5.9, 5.2, OZ1], [0, 0, 1], [1.4, 2.2], { opacity: 0.45 });
  wallDecal(b, 'water_stain', [-6.3, 4.8, OZ0], [0, 0, -1], [1.2, 1.8], { opacity: 0.4 });
  wallDecal(b, 'poster', [1.6, 1.55, OZ0], [0, 0, -1], [0.6, 0.85], { text: 'TIDE TABLES' });
  wallDecal(b, 'poster', [-1.7, 1.5, OZ0], [0, 0, -1], [0.55, 0.8], { text: 'NOTICE TO MARINERS' });
  wallDecal(b, 'poster', [1.9, 1.7, OZ1 - t], [0, 0, -1], [0.9, 0.6], { text: 'BERTH PLAN' });
  wallDecal(b, 'stencil_text', [0, F1 + 2.45, OZ1 - t], [0, 0, -1], [2.6, 0.26], { text: 'CONTROL ROOM', color: DARK, opacity: 0.6 });
  b.light([0, F1 + 2.72, -13.2], { color: 0xe8f0ff, intensity: 34, range: 9, fixture: 'tube', flicker: 0.08 });
  b.light([0, F1 - 0.5, OZ1 + 0.2], { color: 0xffd9a8, intensity: 26, range: 9, fixture: 'lantern' });
  b.light([0, F1 - 0.45, QZ + 0.7], { color: 0xffd9a8, intensity: 22, range: 8, fixture: 'lantern' });
}

/** The parts of the office that repeat on both sides. */
function officeHalf(b, m) {
  const t = 0.25;
  const h = F1 - 0.25;
  b.box([-4.6, 0, OZ1 - t], [-3.4, 0.08, OZ1 + 0.07], 'concrete_dark', { kind: 'floor', tint: 2 }); // door step
  b.trim([-OX - 0.045, 0, OZ1], [-4.67, 0.45, OZ1 + 0.045], 'concrete_dark', { tint: 0 });
  b.trim([-OX - 0.045, 0, -10.5], [-OX, 0.45, OZ1], 'concrete_dark', { tint: 0 });
  b.trim([-OX - 0.06, 2 * F1 + 0.7, OZ0 + t + 0.06], [-OX + t + 0.06, 2 * F1 + 0.78, OZ1 - t - 0.06], 'concrete', { tint: 2 });
  // Yard wall off the corner: with its twin it makes a forecourt of the ground between the south doors.
  b.wall([-OX + t / 2, OZ1], [-OX + t / 2, -5.75], { height: 2.2, thickness: t, surface: 'brick', tint: 1 });
  b.box([-OX - 0.06, 0, -5.75], [-OX + t + 0.06, 2.4, -5.4], 'brick', { tint: 1 });
  b.trim([-OX - 0.035, 2.2, OZ1 + 0.06], [-OX + t + 0.035, 2.27, -5.75], 'concrete', { tint: 2 });
  b.trim([-OX - 0.1, 2.4, -5.79], [-OX + t + 0.1, 2.48, -5.36], 'concrete', { tint: 2 });
  // Back room on the first floor: one door to the gallery, one to the stair landing.
  b.wall([-2.125, -12.4], [-OX + t, -12.4], { y: F1, height: h, thickness: 0.15, surface: 'plaster', tint: 2, openings: [{ at: 2.375, width: 1.4, head: 2.4 }] });
  b.wall([-2.2, -12.325], [-2.2, OZ1 - t], { y: F1, height: h, thickness: 0.15, surface: 'plaster', tint: 2, openings: [{ at: 2.75, width: 1.4, head: 2.4 }] });
  // Steel stair up to the balcony end; posts and beams under the slab.
  b.floor([-8.4, OZ0], [-OX, -16], F1, 'concrete_dark', { thickness: 0.2 });
  b.stairs({ at: [-7.7, 0, -10.6], dir: '-z', rise: F1, run: 5.4, width: 1.4, surface: 'metal_plate', tint: 1, fill: false });
  b.trim([-8.45, F1 - 0.23, QZ], [-8.4, F1 + 0.05, -16], 'painted_metal', { tint: 5 });
  b.prop('railing', -8.37, F1, -17.5, 90);
  for (const x of [-8.3, -2.8]) {
    b.box([x - 0.08, 0, QZ + 0.02], [x + 0.08, F1 - 0.4, QZ + 0.18], 'metal_plate', { tint: 1 });
    b.trim([x - 0.07, F1 - 0.4, QZ + 0.02], [x + 0.07, F1 - 0.2, OZ0], 'metal_plate', { tint: 1 });
  }
  b.box([-8.38, 0, -16.2], [-8.22, F1 - 0.2, -16.04], 'metal_plate', { tint: 1 });
  b.box([-8.4, 0, -13.42], [-8.32, 1.6, -13.34], 'metal_plate', { tint: 1 });
  for (const z of [-14.2, -12.2]) b.prop('railing', -0.76, F1, z, 90);
  // Downpipe with its hopper on the yard face.
  b.trim([-6.72, 0, OZ1], [-6.62, 2 * F1 - 0.1, OZ1 + 0.1], 'metal_plate', { tint: 1 });
  b.trim([-6.8, 2 * F1 - 0.1, OZ1], [-6.54, 2 * F1 + 0.16, OZ1 + 0.16], 'metal_plate', { tint: 1 });
  // Furniture.
  const f0 = 0.08;
  put(b, [
    ['desk', -5.3, -15.75, 90, 0, f0],
    ['locker_row', -6.48, -11.6, 270, 0, f0],
    ['table', -2.6, -12.7, 0, 0, f0],
    ['bench', -4, -17.32],
    ['cardboard_boxes', -6.2, -9.2, 0, 0, f0],
    ['desk', -3.6, -16.3, 0, 0, F1],
    ['desk', -6.3, -14.45, 90, 0, F1],
    ['table', -4.7, -9.3, 0, 0, F1],
    [m ? 'locker_row' : 'cardboard_boxes', m ? -6.48 : -6.2, -11.3, m ? 270 : 0, 0, F1],
    ['ammo_crate', -1.5, -12.9, 0, m ? 'tan' : 'olive', F1],
    ['awning', -4, OZ1, 180, 'canvas', 2.78],
    ['ac_unit', -6.1, OZ1 + 0.3, 180],
    ['pipe_run', -OX, -9.7, 90, 0, 2.3],
  ]);
  b.light([-3.8, F1 - 0.5, -12.9], { color: 0xffd9a8, intensity: 30, range: 8, fixture: 'bulb' });
  wallDecal(b, 'poster', [-OX + t, 1.6, -13.4], [1, 0, 0], [0.6, 0.85], { text: m ? 'CUSTOMS DECLARATIONS' : 'SAFETY FIRST' });
  wallDecal(b, 'stencil_text', [-4, 2.55, OZ1], [0, 0, 1], [1.5, 0.22], { text: m ? 'DISPATCH' : 'RECEPTION', color: WHITE, opacity: 0.8 });
  wallDecal(b, 'grime', [-5.85, 0.95, OZ1], [0, 0, 1], [2.2, 0.9], { opacity: 0.4 });
  wallDecal(b, 'rust_streak', [-6.2, 1.7, OZ1], [0, 0, 1], [0.5, 1.5], { opacity: 0.4 });
}

// --------------------------------------------------------------- warehouse ---
function warehouseShell(b) {
  const clad = { thickness: 0.2, surface: 'metal_corrugated', tint: 4, pen: 0.8 };
  const zc = WZ0 + 0.1;
  // North wall: three loading doors under the gallery, a ribbon of gallery windows above.
  b.wall([-WX, zc], [WX, zc], { ...clad, height: F1, openings: [-15, 0, 15].map((x) => ({ at: x + WX, width: 4, head: 2.9, frame: 'metal_plate' })) });
  b.wall([-WX, zc], [WX, zc], {
    ...clad,
    y: F1,
    height: EAVE - F1,
    // Gallery windows: shot through, never climbed out of onto the dock canopy.
    openings: [-21, -15, -9, -3, 3, 9, 15, 21].map((x) => ({ at: x + WX, width: 3, sill: 1.0, head: 2.4, frame: 'metal_plate', clip: true })),
  });
  // The centre door's roller shutter is stuck a third of the way down.
  b.box([-2, 2.1, WZ0 + 0.04], [2, 2.9, WZ0 + 0.16], 'metal_corrugated', { kind: 'wall', tint: 0, pen: 0.6 });
  // Back wall (the south boundary) on its plinth, the fascia band under the eaves.
  b.box([-WX - 0.1, -0.5, WZ1], [WX + 0.1, EAVE, WZ1 + 0.3], 'metal_corrugated', { kind: 'wall', tint: 4 });
  b.box([-WX + 0.31, 0, WZ1 - 0.1], [WX - 0.31, 1.1, WZ1], 'concrete_dark', { kind: 'wall' });
  b.trim([-WX - 0.16, 6.75, WZ0 - 0.05], [WX + 0.16, EAVE, WZ0], 'painted_metal', { tint: 1 });
  // Roof: two low pitches and a raised monitor whose open clerestory lets the low sun in.
  const roof = { thickness: 0.3, tint: 0 };
  b.roof([-WX - 0.5, WZ0 - 0.5], [WX + 0.5, 22], EAVE, 'metal_corrugated', roof);
  b.roof([-WX - 0.5, 28], [WX + 0.5, WZ1 + 0.5], EAVE, 'metal_corrugated', roof);
  for (const [x0, x1] of [[-WX - 0.5, -26], [26, WX + 0.5]]) b.roof([x0, 22], [x1, 28], EAVE, 'metal_corrugated', roof);
  for (const z of [22, 28]) {
    b.box([-26, EAVE + 0.3, z - 0.1], [26, EAVE + 0.5, z + 0.1], 'metal_corrugated', { kind: 'wall', tint: 4 });
    b.box([-26, EAVE + 1.35, z - 0.1], [26, EAVE + 1.5, z + 0.1], 'painted_metal', { kind: 'wall', tint: 1 });
    for (const x of FRAMES) b.box([x - 0.09, EAVE + 0.5, z - 0.08], [x + 0.09, EAVE + 1.35, z + 0.08], 'metal_plate', { tint: 1 });
  }
  for (const x of [-26, 26]) b.box([x - 0.1, EAVE + 0.3, 22.1], [x + 0.1, EAVE + 1.5, 27.9], 'metal_corrugated', { kind: 'wall', tint: 4 });
  b.roof([-26.4, 21.6], [26.4, 28.4], EAVE + 1.5, 'metal_corrugated', { thickness: 0.22, tint: 0 });
  // Portal frames: a truss on every grid line, a stanchion at each wall.
  for (const x of FRAMES) {
    b.trim([x - 0.1, 6.9, WZ0 + 0.2], [x + 0.1, EAVE, WZ1], 'metal_plate', { tint: 1 });
    b.box([x - 0.12, x === 0 ? F1 : 0, WZ0 + 0.2], [x + 0.12, 6.9, WZ0 + 0.44], 'metal_plate', { tint: 1 });
    b.box([x - 0.12, 0, WZ1 - 0.34], [x + 0.12, 6.9, WZ1], 'metal_plate', { tint: 1 });
  }
  // Purlins under the two pitches, girts on the back wall, ridge vents on the monitor.
  for (const z of [17.2, 19.6, 30.4, 32.8]) b.trim([-WX + 0.2, 7.36, z - 0.05], [WX - 0.2, EAVE, z + 0.05], 'metal_plate', { tint: 1 });
  for (const y of [2.6, 4.4, 6.1]) b.trim([-WX + 0.2, y, WZ1 - 0.07], [WX - 0.2, y + 0.1, WZ1], 'metal_plate', { tint: 1 });
  for (const z of [20.6, 31.6]) b.trim([-WX + 0.2, 6.74, z - 0.04], [WX - 0.2, 6.82, z + 0.04], 'painted_metal', { tint: 3 }); // sprinkler mains
  for (let x = -21; x <= 21; x += 7) b.trim([x - 0.5, EAVE + 1.72, 24.5], [x + 0.5, EAVE + 2.25, 25.5], 'metal_plate', { tint: 2 });
  // Gallery along the north wall on a steel edge channel, with the centre stair.
  b.floor([-22, WZ0 + 0.2], [22, 18.5], F1, 'metal_plate', { thickness: 0.25, tint: 1 });
  b.trim([-22.04, F1 - 0.3, 18.5], [22.04, F1 + 0.04, 18.56], 'painted_metal', { tint: 4 });
  b.stairs({ at: [0, 0, 23.5], dir: '-z', rise: F1, run: 5, width: 1.6, surface: 'concrete', tint: 3 });
  // Plywood screen across the back of the stair: nobody looks straight through the middle door into the hall.
  b.wall([-3.95, 18.34], [3.95, 18.34], { height: F1 - 0.25, thickness: 0.1, surface: 'wood_planks', tint: 2 });
  // Lettering.
  wallDecal(b, 'stencil_text', [0, 7.12, WZ0 - 0.05], [0, 0, -1], [15, 0.5], { text: 'HALVERN FREIGHT TERMINAL', color: WHITE, opacity: 0.9 });
  [-15, 0, 15].forEach((x, i) => {
    wallDecal(b, 'stencil_text', [x, 3.74, WZ0], [0, 0, -1], [1.9, 0.4], { text: `DOCK ${i + 1}`, color: DARK, opacity: 0.8 });
    groundText(b, `${i + 1}`, x, 12.6, 's', [1.1, 1.5], YELLOW);
    // Canopy over the door (it carries a man who drops out of a gallery window), its fascia lip, the steel dock plate.
    b.box([x - 2.4, 3.3, WZ0 - 1.15], [x + 2.4, 3.44, WZ0], 'metal_corrugated', { kind: 'roof', tint: 0, pen: 0.4 });
    b.trim([x - 2.42, 3.2, WZ0 - 1.19], [x + 2.42, 3.47, WZ0 - 1.15], 'painted_metal', { tint: 1 });
    b.trim([x - 1.9, 0, WZ0 - 0.9], [x + 1.9, 0.025, WZ0 + 0.6], 'metal_plate', { tint: 2 });
    // Rubber dock bumpers on the plinth, the lamp bracket over the door.
    for (const dx of [-2.3, 2.3]) b.trim([x + dx - 0.12, 0.45, WZ0 - 0.2], [x + dx + 0.12, 1.0, WZ0 - 0.11], 'rubber', { tint: 0 });
    b.trim([x - 0.22, 4.0, WZ0 - 0.16], [x + 0.22, 4.14, WZ0], 'painted_metal', { tint: 5 });
  });
  wallDecal(b, 'stencil_text', [0, 4.6, WZ1], [0, 0, -1], [9, 0.6], { text: 'KEEP AISLES CLEAR', color: DARK, opacity: 0.55 });
  wallDecal(b, 'rust_streak', [1.2, 2.5, WZ0 + 0.04], [0, 0, -1], [1.6, 0.8], { opacity: 0.4 });
  b.light([0, 6.7, 30], { kind: 'spot', color: 0xfff2d8, intensity: 150, range: 15, angle: 1.0, fixture: 'flood' });
}

function warehouseHalf(b, m) {
  const zc = WZ0 + 0.1;
  // West end wall: a personnel door under the gallery, the side door, two high windows.
  b.wall([-WX + 0.1, WZ0 + 0.2], [-WX + 0.1, WZ1], {
    thickness: 0.2,
    surface: 'metal_corrugated',
    tint: 4,
    pen: 0.8,
    height: EAVE,
    openings: [
      { at: 2.2, width: 1.2, frame: 'metal_plate' },
      { at: 7.3, width: 2.4, sill: 4.2, head: 5.6, frame: 'metal_plate' },
      { at: 12.8, width: 2.6, head: 2.8, frame: 'metal_plate' },
      { at: 16.5, width: 2.4, sill: 4.2, head: 5.6, frame: 'metal_plate' },
    ],
  });
  // Concrete plinth: the lower metre of the shell stops everything.
  for (const [x0, x1] of [[-WX - 0.11, -17.08], [-12.92, -2.08]]) b.box([x0, 0, WZ0 - 0.11], [x1, 1.1, WZ0 + 0.31], 'concrete_dark', { kind: 'wall' });
  for (const [z0, z1] of [[WZ0 + 0.31, 16.72], [18.08, 26.62], [29.38, WZ1]]) b.box([-WX - 0.11, 0, z0], [-WX + 0.31, 1.1, z1], 'concrete_dark', { kind: 'wall' });
  // Girts on the end wall; a switch cabinet with its conduit on the yard face.
  for (const y of [3.0, 6.1]) b.trim([-WX + 0.2, y, WZ0 + 0.2], [-WX + 0.27, y + 0.1, WZ1 - 0.07], 'metal_plate', { tint: 1 });
  b.box([-26.1, 0, WZ0 - 0.45], [-25.1, 1.7, WZ0 - 0.11], 'painted_metal', { tint: 5 });
  b.trim([-25.64, 1.7, WZ0 - 0.09], [-25.56, 6.75, WZ0], 'metal_plate', { tint: 1 });
  // Downpipes, door-jamb guards, a canopy over the side door, the dock flood.
  for (const x of [-21, -9]) {
    b.trim([x - 0.07, 1.1, WZ0 - 0.14], [x + 0.07, 6.75, WZ0], 'metal_plate', { tint: 1 });
    b.trim([x - 0.13, 6.5, WZ0 - 0.2], [x + 0.13, 6.74, WZ0 - 0.051], 'metal_plate', { tint: 1 });
  }
  // The door canopy hides whoever stands under it from the stacks: a sight blocker, not a ledge.
  b.trim([-WX - 1.05, 2.92, 26.5], [-WX, 3.04, 29.5], 'metal_corrugated', { tint: 0, sight: true });
  put(b, [['bollard', -17.35, WZ0 - 0.45], ['bollard', -12.65, WZ0 - 0.45], ['bollard', -2.35, WZ0 - 0.45]]);
  b.cable([-26.4, 6.4, 12.2], [-21, 7.0, WZ0 - 0.1], { sag: 0.7 });
  b.cable([-26.4, 6.4, 12.2], [-30, 6.4, -2.6], { sag: 1.1 });
  b.cable([-30, 6.4, -2.6], [-42.35, 8.1, -10.4], { sag: 1.0 });
  b.light([-15, 3.95, WZ0 - 0.5], { kind: 'spot', color: 0xffe2b8, intensity: 80, range: 12, dir: [0, -1, -0.35], angle: 0.9, fixture: 'flood' });
  // Gallery posts, beams under the deck, the end stair with its newels; gallery rail.
  for (const x of [-18, -12, -6]) {
    b.box([x - 0.12, 0, 18.22], [x + 0.12, F1 - 0.25, 18.46], 'metal_plate', { tint: 1 });
    b.trim([x - 0.08, F1 - 0.45, WZ0 + 0.44], [x + 0.08, F1 - 0.25, 18.22], 'metal_plate', { tint: 1 });
  }
  b.stairs({ at: [-21.2, 0, 23.5], dir: '-z', rise: F1, run: 5, width: 1.4, surface: 'metal_plate', tint: 1, fill: false });
  for (const x of [-21.96, -20.44]) b.box([x - 0.04, 0, 18.58], [x + 0.04, F1 - 0.3, 18.66], 'metal_plate', { tint: 1 });
  // the gallery runs across a stretch seam: its rail is laid out in world space, end to end
  b.world(() => {
    const [r0, rz] = planToWorld(-20.45, 18.47);
    const [r1] = planToWorld(-1.55, 18.47);
    const n = Math.round((r1 - r0) / 2.1);
    for (let i = 0; i < n; i++) b.prop('railing', r0 + ((r1 - r0) * (i + 0.5)) / n, F1, rz);
  });
  b.prop('railing', -21.97, F1, 17.4, 90);
  // Tally office under the gallery: a plywood crib one frame bay long.
  const ply = { height: F1 - 0.25, thickness: 0.1, surface: 'wood_planks', tint: 2 };
  b.wall([-12, WZ0 + 0.44], [-12, 18.22], ply);
  b.wall([-6, WZ0 + 0.44], [-6, 18.22], { ...ply, openings: [{ at: 1.4, width: 1.4, head: 2.4 }] });
  b.wall([-11.88, 18.34], [-6.12, 18.34], { ...ply, openings: [{ at: 1.15, width: 1.3, head: 2.4 }, { at: 3.9, width: 1.6, sill: 0.45, head: 1.85 }] });
  wallDecal(b, 'stencil_text', [-8, 2.4, 18.39], [0, 0, 1], [2.2, 0.26], { text: m ? 'TOOL CRIB' : 'TALLY OFFICE', color: DARK, opacity: 0.75 });
  b.box([-4.07, 0, 18.26], [-3.95, F1 - 0.25, 18.42], 'metal_plate', { tint: 1 }); // end post of the stair screen
  wallDecal(b, 'poster', [-2.4, 1.6, 18.29], [0, 0, -1], [0.9, 0.7], { text: m ? 'FIRE POINT  ASSEMBLE AT GATE 2' : 'DOCK SCHEDULE  ALL BAYS' });
  wallDecal(b, 'poster', [-11.95, 1.6, 16.6], [1, 0, 0], [0.7, 0.9], { text: m ? 'RETURN ALL TOOLS' : 'SHIFT ROTA  WEEK 44' });
  // Racking: three long rows, and cross racks staggered so that no aisle runs the length of the hall.
  const rack = (x, z, yaw = 0) => b.prop('shelf_rack', x, 0, z, yaw);
  for (let i = 0; i < 3; i++) rack(-17.25 + i * 2.7, 21.6);
  for (let i = 0; i < 3; i++) rack(-23.15 + i * 2.7, 25.6);
  for (let i = 0; i < 4; i++) rack(-20.65 + i * 2.7, 30.6);
  rack(-11.4, 25.5, 90);
  rack(-4.6, 22.9, 90);
  rack(-4.6, 25.6, 90);
  rack(-6.7, 33.4, 90);
  // Goods on the floor and on the gallery.
  put(b, [
    ['sack_pile', -15.9, 33.9],
    ['sack_pile', -14.3, 34.1],
    ['crate_wood_l', -25.9, 33.6],
    ['crate_wood_m', -25.6, 20.4],
    ['pallet_stack', -6.3, 26.4],
    ['pallet_stack', -6.4, 27.5, 90],
    ['crate_wood_l', -7.1, 21.2],
    ['crate_wood_m', -5.6, 20.8],
    ['tarp', -3.5, 31.6, 0, m ? 'blue' : 'olive'],
    ['forklift', -9.3, 32.4, 0, m ? 'orange' : 'yellow'],
    ['barrel', -22.8, 16, 0, 'blue'],
    ['barrel', -23.5, 16.3, 0, m ? 'red' : 'rust'],
    ['desk', -8.3, 15.9],
    ['locker_row', -11.6, 16.35, 270],
    ['cardboard_boxes', -6.6, 15.95],
    ['crate_wood_m', -4.2, 16.4],
    ['crate_wood_s', -13.6, 16.1, 0, 0, F1],
    ['cardboard_boxes', -7.4, 15.95, 0, 0, F1],
    ['sandbag_wall', -15, 16.9, 0, 0, F1],
  ]);
  b.light([-14, 6.7, 27.6], { kind: 'spot', color: 0xfff2d8, intensity: 150, range: 15, angle: 1.0, fixture: 'flood' });
  b.light([-9, F1 - 0.5, 16.9], { color: 0xe8f0ff, intensity: 30, range: 9, fixture: 'tube', flicker: m ? 0.25 : 0.05 });
  // Floor paint and wear.
  line(b, -26.4, 26.3, -12.4, 26.3, { color: YELLOW, w: 0.1 });
  line(b, -26.4, 29.9, -12.4, 29.9, { color: YELLOW, w: 0.1 });
  line(b, -22.4, 18.7, -22.4, 24.6, { color: YELLOW, w: 0.1 });
  marks(b, [
    ['hazard_stripes', -21.2, 24, 1.6, 0.6, 0, 0.8],
    ['hazard_stripes', -WX + 0.75, 28, 2.6, 0.5, 90, 0.8],
    ['arrow', -18.5, 28.1, 1.8, 0.7, 0, 0.7, YELLOW],
    ['oil_stain', -9.3, 32, 1.8, 1.4, 30, 0.7],
    ['oil_stain', -19.6, 27.6, 1.2, 1.0, 110, 0.5],
    ['tyre_marks', -11, 28.6, 5, 1.3, 8, 0.45],
    ['crack', -13.6, 19.9, 2.6, 1.6, 60, 0.5],
    ['crack', -20.4, 33.2, 2.2, 1.4, 15, 0.45],
    ['drain', -9, 23, 0.5, 0.9, 0, 1],
    ['patch', -16.4, 28.2, 2.2, 1.4, 4, 0.4],
  ]);
  groundText(b, m ? 'BAY C' : 'BAY A', -17, 23.4, 'n', [2.2, 0.5], YELLOW);
  groundText(b, m ? 'BAY D' : 'BAY B', -16.6, 32.4, 'n', [2.2, 0.5], YELLOW);
  wallDecal(b, 'grime', [-13.5, 0.5, WZ1 - 0.1], [0, 0, -1], [10, 1.0], { opacity: 0.5 });
  wallDecal(b, 'rust_streak', [-24.9, 5.9, zc + 0.1], [0, 0, 1], [1.2, 1.8], { opacity: 0.45 });
  wallDecal(b, 'rust_streak', [-9, 5.4, WZ1], [0, 0, -1], [1.8, 2.6], { opacity: 0.4 });
  wallDecal(b, 'poster', [-WX + 0.2, 1.7, 21], [1, 0, 0], [0.7, 1.0], { text: m ? 'LOAD LIMITS  2 TONNES PER BAY' : 'NO NAKED FLAMES' });
  wallDecal(b, 'stencil_text', [-WX + 0.2, 3.3, 28], [1, 0, 0], [2.2, 0.36], { text: m ? 'EXIT EAST' : 'EXIT WEST', color: DARK, opacity: 0.7 });
  wallDecal(b, 'patch', [-15, 6.4, zc + 0.1], [0, 0, 1], [1.4, 0.8], { opacity: 0.5 });
  // Outside face of the north wall.
  wallDecal(b, 'grime', [-23.6, 1.6, WZ0], [0, 0, -1], [4.6, 0.9], { opacity: 0.45 });
  wallDecal(b, 'rust_streak', [-11.4, 5.2, WZ0], [0, 0, -1], [1.0, 2.2], { opacity: 0.5 });
  wallDecal(b, 'water_stain', [-24.6, 5.7, WZ0], [0, 0, -1], [1.6, 1.9], { opacity: 0.4 });
  wallDecal(b, 'stencil_text', [-6.4, 2.3, WZ0], [0, 0, -1], [3.2, 0.3], { text: m ? 'NO PARKING  DOCK IN USE' : 'SOUND HORN  BLIND EXIT', color: DARK, opacity: 0.7 });
}

// ------------------------------------------------------------------ centre ---
function centre(b) {
  put(b, [
    // The crossing is an open plaza between the two halves of the yard: one
    // box in the middle as the only hard cover, so it is fought across, not
    // through a maze.
    ['container_20', 0, -3, 90, 'red'],
    // Centre dock: a box set down in front of the middle loading door.
    ['container_20', 0, 8.3, 270, 'green'],
    // Cargo on the apron in front of the office.
    ['tarp', -1.05, -28.3, 0, 'olive'],
    ['tarp', 1.05, -28.3, 0, 'tan'],
    ['crate_wood_l', 0, -26.4],
    ['crate_wood_s', 0, -26.4, 0, 0, 1.5],
    ['concrete_block', 0, -30.4],
    ['sign_board', 0, -20.6, 0, 0, 0, 'HARBOUR OFFICE ALL DRIVERS REPORT'],
    // Sorting floor: a box being stripped in the middle of the main aisle.
    ['container_20', 0, 28.1, 180, 'orange'],
    ['shelf_rack', 0, 30.7, 90],
    ['sack_pile', 0, 33.8],
    ['cable_spool', 2.6, 12.6, 90],
    ['traffic_cone', 1.9, 4.4, 15],
    ['traffic_cone', -1.6, 3.6, 70],
  ]);
  // Paint and wear on the centre line.
  outline(b, -6.4, -0.25, 6.4, 2.8, { color: YELLOW, w: 0.1 });
  outline(b, -1.5, -6.3, 1.5, -0.25, { color: YELLOW, w: 0.1 });
  groundText(b, 'HALVERN', 0, -23.2, 'n', [5, 0.8], WHITE);
  groundText(b, 'KEEP CLEAR', 0, 13.9, 's', [3.4, 0.5], YELLOW);
  marks(b, [
    ['manhole', 3.2, -21.4, 0.8, 0.8, 0, 1],
    ['manhole', -4.4, 6.6, 0.8, 0.8, 0, 1],
    ['crack', 2.4, -31.6, 3.2, 1.8, 20],
    ['oil_stain', 0.6, 24.6, 1.6, 1.2, 75],
    ['hazard_stripes', 0, 24.1, 1.8, 0.6, 0, 0.8],
    ['patch', -3.4, -5.2, 2.2, 1.6, 12, 0.5],
    ['drain', 0, QZ - 1.2, 0.9, 0.45, 0, 1],
    ['tyre_marks', 2.2, 5.2, 6, 1.5, 172, 0.4],
    ['crack', -2.6, 20.2, 2.8, 1.6, 40, 0.45],
  ]);
}

/** A lighter moored at the east berth (outside the playable volume). */
function barge(b) {
  const x0 = 6;
  const x1 = 31;
  const z0 = -44.4;
  const z1 = -36.4;
  const deck = 0.55;
  b.box([x0, -2.2, z0], [x1, deck, z1], 'painted_metal', { tint: 5 });
  b.trim([x0 - 0.12, deck - 0.32, z0 - 0.12], [x1 + 0.12, deck - 0.1, z1 + 0.12], 'metal_rust', { tint: 2 });
  b.box([x0 + 0.5, deck, z0 + 0.6], [x1 - 6.2, deck + 0.5, z1 - 1.1], 'metal_rust', { tint: 0 }); // hatch coaming
  b.box([x1 - 5, deck, z0 + 1.6], [x1 - 1, deck + 2.5, z1 - 1.6], 'painted_metal', { tint: 2 }); // wheelhouse
  b.trim([x1 - 5.25, deck + 2.5, z0 + 1.35], [x1 - 0.75, deck + 2.62, z1 - 1.35], 'painted_metal', { tint: 5 });
  b.trim([x1 - 5.03, deck + 1.3, z0 + 2.2], [x1 - 5, deck + 2.1, z1 - 2.2], 'glass');
  b.trim([x1 - 3.2, deck + 2.62, -41.0], [x1 - 2.6, deck + 3.9, -40.4], 'painted_metal', { tint: 5 }); // funnel
  for (const x of [8, 13.5, 19, 24.5, 29.5]) b.trim([x - 0.3, -0.25, z1], [x + 0.3, 0.38, z1 + 0.17], 'rubber', { tint: 0 }); // fenders
  const top = deck + 0.5;
  put(b, [
    ['container_20', x0 + 5, -41.6, 0, 'orange', top],
    ['container_20', x0 + 11.6, -41.6, 180, 'grey', top],
    ['tarp', x0 + 4.2, -38.6, 0, 'tan', top],
    ['tarp', x0 + 15.5, -38.6, 0, 'olive', top],
    ['antenna', x1 - 4.2, -39.2, 50, 0, deck + 2.62],
    ['mooring_bollard', x0 + 1.2, z1 - 0.5, 0, 0, deck],
    ['mooring_bollard', x1 - 1.2, z1 - 0.5, 0, 0, deck],
  ]);
  b.cable([10.4, 0.62, -34.8], [x0 + 1.2, deck + 0.45, z1 - 0.5], { sag: 0.25, thickness: 0.04 });
  b.cable([25.6, 0.62, -34.8], [x1 - 1.2, deck + 0.45, z1 - 0.5], { sag: 0.3, thickness: 0.04 });
  wallDecal(b, 'stencil_text', [18.5, deck - 0.75, z1], [0, 0, 1], [5.2, 0.6], { text: 'HL 214  MARTA', color: WHITE, opacity: 0.8 });
  wallDecal(b, 'rust_streak', [11, deck - 0.9, z1], [0, 0, 1], [2.4, 1.3], { opacity: 0.6 });
  wallDecal(b, 'rust_streak', [24.4, deck - 0.9, z1], [0, 0, 1], [1.8, 1.3], { opacity: 0.55 });
}

// ------------------------------------------------------------- team gates ---
function gate(b, m) {
  const X = SCREEN_X;
  // The screen between the gate road and the lanes, north to south: quay end wall,
  // stacked boxes, the substation. The gaps between them are the gate exits.
  b.wall([X, -35], [X, -30.7], { height: 3.6, thickness: 0.5, surface: 'concrete', tint: 1 });
  b.trim([X - 0.32, 3.6, -35.06], [X + 0.32, 3.72, -30.64], 'concrete_dark', { tint: 2 });
  cont(b, m, 40, X, -24.6, 'z', [0, 3]);
  cont(b, m, 20, X, -12.27, 'z', [2, 5]);
  cont(b, m, 40, X, 0.06, 'z', [4, 1]);
  cont(b, m, 40, X, 28.9, 'z', [6, 7]);
  // Hoardings on the road side of the screen: the outer two stretch with the z = +-24 seam and keep
  // the screen closed (the gate exits stay the 3 m gaps of the plan); the middle one closes the
  // diagonal past the corner of the middle box that the deeper yard opened toward the stacks.
  // (Capped by a clip: from a parked pickup's cab the top is a step, and it runs to the roofs.)
  for (const [z0, z1] of [[-30.7, -18.5], [-6, 6.2], [22.8, 35]]) b.wall([X - 1.42, z0], [X - 1.42, z1], { height: 2.6, thickness: 0.36, surface: 'concrete', tint: 1, topClip: 1.0 });
  // Steel baffles inside the gate exits: the opened-up yard gives long diagonals out of the exits
  // (onto the gallery and the office balcony), and a spawn must never be a sniper's target. Two long
  // runs leave a walkway behind the screen; the yard reaches it at the ends and through the middle
  // gap, which faces the solid middle box of the screen.
  // (the south run stands further back: the substation reaches deeper into the yard than the boxes)
  for (const [z0, z1, dx] of [[-20.9, -3.6, 3.4], [3.8, 24.4, 4.2]]) b.wall([X - dx, z0], [X - dx, z1], { height: 2.6, thickness: 0.2, surface: 'painted_metal', tint: 1, topClip: 1.0 });
  // Substation: a blind brick block under a concrete roof slab.
  b.box([-35.5, 0, 9.4], [-31.8, 3.3, 19.6], 'brick', { tint: 3 });
  b.box([-35.7, 3.3, 9.2], [-31.6, 3.46, 19.8], 'concrete', { kind: 'roof', tint: 1 });
  b.trim([-35.54, 0, 9.36], [-31.76, 0.4, 19.64], 'concrete_dark', { tint: 0 }); // plinth
  b.trim([-31.8, 0.4, 13.6], [-31.74, 2.1, 14.7], 'painted_metal', { tint: 5 }); // steel door
  b.trim([-31.8, 2.3, 16.2], [-31.74, 2.9, 17.8], 'metal_plate', { tint: 1 }); // louvre
  b.trim([-35.56, 2.3, 11.2], [-35.5, 2.9, 12.8], 'metal_plate', { tint: 1 });
  b.trim([-33.4, 3.46, 17.2], [-33.1, 4.3, 17.5], 'metal_plate', { tint: 1 }); // cable riser
  wallDecal(b, 'stencil_text', [-31.74, 1.5, 14.15], [1, 0, 0], [0.9, 0.2], { text: m ? 'SUBSTATION 4' : 'SUBSTATION 2', color: YELLOW });
  wallDecal(b, 'hazard_stripes', [-31.8, 1.0, 16.2], [1, 0, 0], [2.6, 0.4], { opacity: 0.8 });
  wallDecal(b, 'stencil_text', [-35.5, 1.7, 15.4], [-1, 0, 0], [3.2, 0.34], { text: 'DANGER  11 KV', color: YELLOW, opacity: 0.85 });
  wallDecal(b, 'grime', [-35.5, 0.9, 14.5], [-1, 0, 0], [9.6, 0.9], { opacity: 0.45 });
  wallDecal(b, 'water_stain', [-31.8, 2.4, 11.2], [1, 0, 0], [1.4, 1.6], { opacity: 0.4 });
  b.prop('ac_unit', -33.6, 3.46, 12, 0);
  b.cable([-42.35, 8.1, 9.9], [-33.25, 4.3, 17.35], { sag: 0.8 });
  // The gate road is one open yard (no cross blocks): spawns spread out and
  // move off quickly. Parked vehicles along the wall are the only cover.
  put(b, [
    ['pickup', -36.3, -30.2, 0, m ? 'white' : 'tan'],
    [m ? 'pickup' : 'sedan', -41.6, -22.6, 180, m ? 'green' : 'grey'],
    ['cargo_truck', -41.4, 26.3, 0, m ? 'blue' : 'olive'],
    ['burning_barrel', -42.5, 15.2],
    ['street_light', -42.6, -25.5, 270],
    ['street_light', -42.6, 21.5, 270],
    ['sign_board', -35.4, -20.6, 90, 0, 0, m ? 'EAST GATE QUAY ACCESS' : 'WEST GATE QUAY ACCESS'],
    ['sign_board', -34.9, 8.6, 90, 0, 0, 'MAX 15  FORKLIFTS CROSSING'],
    ['traffic_cone', -35.2, -16.2, 30],
    ['traffic_cone', -35.6, -8.4, 80],
  ]);
  // Road paint.
  for (const [z0, z1] of [[-34, -15.2], [-11.6, -2.2], [1.4, 10.6], [14.4, 34]]) line(b, -38.6, z0, -38.6, z1, { kind: 'road_dash', w: 0.14 });
  for (const z of [-16.9, -7.6, 7.8, 21.2]) line(b, -34.3, z - 1.5, -34.3, z + 1.5, { color: YELLOW, w: 0.3, kind: 'hazard_stripes' });
  outline(b, -42.9, -33.2, -40.4, -27.4, { w: 0.1 });
  outline(b, -42.9, 22.2, -39.9, 30.6, { w: 0.1 });
  for (const z of [-16.9, -7.6, 7.8]) groundText(b, 'STOP', -36, z, 'e', [1.8, 0.7]);
  marks(b, [
    ['arrow', -38.6, -24, 2.2, 0.8, 270, 0.6],
    ['arrow', -38.6, 18, 2.2, 0.8, 90, 0.6],
    ['hazard_stripes', -42.3, -3.25, 0.5, 8.4, 0, 0.6],
    ['oil_stain', -36.4, -29.6, 1.8, 1.3, 40, 0.7],
    ['oil_stain', -41.4, 25.4, 2.2, 1.6, 100, 0.7],
    ['oil_stain', -41.6, -22, 1.4, 1.1, 10, 0.6],
    ['scorch', -42.5, 15.2, 1.6, 1.6, 0, 0.7],
    ['tyre_marks', -38.4, -22.6, 6, 1.6, 80, 0.5],
    ['tyre_marks', -38.2, 4.2, 5, 1.6, 96, 0.45],
    ['crack', -39.6, -4.6, 3, 2, 35, 0.5],
    ['crack', -37.4, 31.2, 2.6, 1.8, 140, 0.5],
    ['manhole', -38.8, 16.8, 0.8, 0.8, 0, 1],
    ['drain', -34.6, -2.4, 0.45, 0.9, 0, 1],
    ['patch', -40.2, 20.6, 2.4, 1.8, 4, 0.5],
    ['patch', -37.6, -10.2, 2.0, 1.4, 86, 0.45],
  ]);
}

function spawns(b) {
  const E = -90;
  const team = [
    // behind the baffles a spawn stands well back and faces the way out (a run's end or the middle gap);
    // one between a baffle and the screen looks down its walkway to the exit, never into the hoarding
    // at arm's length (tests/map-spawn-facing); the north run's end spawn stands 1.2 m west of the baffle's
    // line (at -37.4 the baffle's end face was 1 m off the eye: a slab across the first view)
    [-40, -30.4, E, true], [-37.4, -25.6, -170], [-39.2, -20.6, -60],
    [-40.2, -10.8, -150], [-35.9, -21.9, 0], [-40.6, -3.4, -110],
    [-38, 2.9, -15], [-39.4, 5.4, -60], [-40.6, 9.4, -50],
    [-40, 17, -130], [-38.6, 25.4, 5], [-37.6, 31.6, -15, true],
  ];
  for (const [x, z, yaw, ffa] of team) b.spawn('alpha', x, 0, z, yaw, { ffa: !!ffa });
  const ffa = [
    [-30.4, 0, -21.4, 0], [-24.4, 0, -11.6, E], [-10.4, 0, -12.6, 175], [-9.2, 0, -4.4, E],
    [-26.4, 0, -2.6, -100], [-22.6, 0, 12.2, E], [-24.8, 0, 28.2, E], [-17.4, 0, 33.2, E],
    [-17.6, F1, 16.9, E], [-4.2, 0.08, -13.4, 180], [-4.6, F1, -10.6, 0],
  ];
  for (const [x, y, z, yaw] of ffa) b.spawn('ffa', x, y, z, yaw);
}

function zones(b, m) {
  const s = m ? 'e' : 'w';
  const S = m ? 'EAST' : 'WEST';
  b.zone(`gate_${s}`, `${S} GATE`, [-43, -35], [-31.8, 35]);
  b.zone(`quay_${s}`, m ? 'CRANE B' : 'CRANE A', [-31.8, -35], [-10, QZ]);
  b.zone(`stacks_${s}`, `${S} STACKS`, [-31.8, QZ], [-12, 5]);
  b.zone(`alley_${s}`, `${S} ALLEY`, [-12, QZ], [-8.5, OZ1]);
  b.zone(`dock_${s}`, `${S} DOCK`, [-31.8, 5], [-9, WZ0]);
  b.zone(`side_${s}`, `${S} SIDE DOOR`, [-31.8, WZ0], [-WX, WZ1]);
  b.zone(`racks_${s}`, `${S} RACKS`, [-WX, WZ0], [-9, WZ1]);
}

// -------------------------------------------------------------------- quay ---
function quayHalf(b, m) {
  b.prop('gantry_crane', -18, 0, -26.5, 90);
  b.light([-18, 10.6, -26.5], { kind: 'spot', color: 0xfff0d2, intensity: 260, range: 24, angle: 1.05, fixture: 'flood' });
  // Buffer stop at the end of the sea rail.
  b.box([-32.75, 0, RAIL_SEA - 0.3], [-31.2, 0.7, RAIL_SEA + 0.3], 'painted_metal', { tint: 4 });
  // Set-down boxes under the crane and at the quay end.
  cont(b, m, 20, -27.6, -27, 'z', [1, 6]);
  cont(b, m, 40, -18, -26.8, 'x', [3]);
  for (const x of [-30.6, -25.6, -18, -10.4, -3.4]) b.prop('mooring_bollard', x, 0.2, -34.8);
  put(b, [
    // Cover along the truck lane and beside the edge walk.
    ['cargo_truck', -6.2, -22.2, 90, m ? 'white' : 'blue'],
    ['forklift', -25, -21.6, 90, m ? 'yellow' : 'orange'],
    ['pallet_stack', -16.6, -24.3],
    ['crate_wood_l', -19.2, -24.2],
    ['cable_spool', -9.3, -29.3],
    ['cable_spool', -7.9, -28.1, 90],
    ['crate_wood_m', -9.7, -27.5],
    ['jersey_barrier', -4.6, -30.2],
    ['concrete_block', -5.8, -32.2],
    ['barrel', -5.2, -26.6, 0, 'rust'],
    ['barrel', -4.5, -26.3, 0, m ? 'blue' : 'red'],
    ['sack_pile', -12.6, -30.2],
    ['concrete_block', -24.6, -30.4],
    ['tyre_stack', -29.9, -32.6],
    ['street_light', -11.2, -19.7],
    ['traffic_cone', -11, -23, 40],
    ['traffic_cone', -2, -24.4, 100],
  ]);
  // Paint and wear.
  groundText(b, m ? 'BERTH 8' : 'BERTH 7', -18, -31.6, 'n', [4.4, 0.8], WHITE);
  groundText(b, m ? 'QC 04' : 'QC 03', -18, -21.1, 'n', [2.6, 0.5], YELLOW);
  outline(b, -24.4, -28.3, -11.6, -25.3, { color: YELLOW, w: 0.1 });
  outline(b, -29.1, -30.3, -26.1, -23.7, { color: YELLOW, w: 0.1 });
  marks(b, [
    ['hazard_stripes', -22, RAIL_LAND - 1.0, 1.6, 0.8, 0, 0.7],
    ['hazard_stripes', -14, RAIL_LAND - 1.0, 1.6, 0.8, 0, 0.7],
    ['arrow', -28.6, -21.1, 2.4, 0.8, 0, 0.6, WHITE],
    ['tyre_marks', -14.5, -22.4, 9, 1.7, 3, 0.5],
    ['tyre_marks', -7, -20.9, 6, 1.6, 176, 0.4],
    ['oil_stain', -6.4, -22, 2.4, 1.6, 15, 0.7],
    ['oil_stain', -25.2, -21.4, 1.2, 1.1, 60, 0.6],
    ['oil_stain', -20.6, -32.2, 1.5, 1.0, 130, 0.45],
    ['crack', -12.8, -32.6, 3.4, 1.8, 12, 0.5],
    ['crack', -23.4, -23, 2.6, 2, 70, 0.5],
    ['patch', -29.6, -32.4, 2.4, 1.6, 0, 0.45],
    ['drain', -15.2, -32.3, 0.9, 0.45, 0, 1],
    ['drain', -2.6, -31.6, 0.9, 0.45, 0, 1],
    ['manhole', -21.8, -29.6, 0.8, 0.8, 0, 1],
    ['water_stain', -8.6, -32.4, 3.2, 2.2, 0, 0.3],
    ['water_stain', -26.2, -33, 2.6, 1.8, 0, 0.3],
  ]);
  wallDecal(b, 'rust_streak', [-32.75, 2.6, -32.8], [1, 0, 0], [1.6, 2], { opacity: 0.5 });
  wallDecal(b, 'stencil_text', [-32.75, 2.9, -32.9], [1, 0, 0], [3.2, 0.4], { text: m ? 'QUAY END  NO ACCESS' : 'QUAY END  NO MOORING', color: DARK, opacity: 0.7 });
  wallDecal(b, 'grime', [-32.75, 1.2, -32.85], [1, 0, 0], [3.4, 0.9], { opacity: 0.5 });
}

// ------------------------------------------------------------------ stacks ---
function stacksHalf(b, m) {
  // North massif: between the quay and the north path.
  cont(b, m, 40, -23.2, -17.2, 'x', [2, 0]);
  cont(b, m, 20, -26.2, -14.76, 'x', [4, 8]);
  openCont(b, m, -20.14, -14.76, 'e', 1);
  // The deck: a 40 ft box across the mid band with an open box on its west end
  // (the nest); a steel stair on the north side, a crate climb on the south.
  cont(b, m, 20, -28, -7.64, 'z', [7, 2]);
  cont(b, m, 40, -20.685, -7.64, 'x', [6]);
  openCont(b, m, -23.75, -7.64, 'e', 3, CH);
  b.stairs({ at: [-14.8, 0, -9.46], dir: '-x', rise: CH, run: 4.1, width: 1.2, surface: 'metal_plate', tint: 1, fill: false });
  b.box([-18.9, 0, -10.14], [-18.82, CH - 0.2, -10.06], 'metal_plate', { tint: 1 });
  b.box([-16.94, 0, -10.14], [-16.86, 1.1, -10.06], 'metal_plate', { tint: 1 });
  // South massif: between the south path and the docks.
  cont(b, m, 40, -23.2, 3.72, 'x', [1, 4]);
  cont(b, m, 20, -26.2, 1.28, 'x', [0]);
  openCont(b, m, -20.14, 1.28, 'e', 8);
  // Keeps the docks gate out of sight of the crossing (spawn safety).
  cont(b, m, 20, -13.3, 1.91, 'z', [9, 6]);
  // The service road behind the stacks is an open lane (no baffles), and the
  // paths are kept clear: a few pieces of hard cover, not a junk maze.
  put(b, [
    // The crate climb and what is kept on the deck.
    ['crate_wood_m', -15.3, -5.87],
    ['crate_wood_m', -16.5, -5.87],
    ['crate_wood_m', -16.5, -5.87, 0, 0, 1],
    ['sandbag_wall', -15.1, -7.64, 90, 0, CH],
    ['crate_wood_s', -19.4, -6.9, 0, 0, CH],
    // Cover in the paths and at the edge of the crossing plaza.
    ['forklift', -22.2, -11.4, 270, m ? 'orange' : 'yellow'],
    ['crate_wood_l', -24.4, -2.4],
    // Beside the big crate, never on it: a mantle onto the big crate and a step up would put a
    // player 2.3 m up, one jump from the container roofs (tests/shared-reach).
    ['crate_wood_s', -23.25, -2.5, 0],
    ['jersey_barrier', -8.6, -6.4, 90],
    ['street_light', -12, -10.4, 90],
    ['street_light', -30, -2.6, 270],
    ['sign_board', -29.4, -19.6, 180, 0, 0, m ? 'STACK D  ROWS 7 TO 12' : 'STACK A  ROWS 1 TO 6'],
    ['traffic_cone', -16.1, 5.8, 60],
  ]);
  // Slot paint, row letters, wear.
  outline(b, -29.5, -18.6, -16.9, -13.4, { color: YELLOW, w: 0.1 });
  outline(b, -27, -9.1, -14.4, -6.2, { color: YELLOW, w: 0.1 });
  outline(b, -29.5, -0.2, -16.9, 5.2, { color: YELLOW, w: 0.1 });
  groundText(b, m ? 'D' : 'A', -22.8, -12.4, 'n', [1.0, 1.4], YELLOW);
  groundText(b, m ? 'E' : 'B', -22.8, -5.2, 'n', [1.0, 1.4], YELLOW);
  groundText(b, m ? 'F' : 'C', -22.8, -1.2, 'n', [1.0, 1.4], YELLOW);
  groundText(b, 'NO PARKING', -10.4, -14, 'e', [3.4, 0.5], YELLOW);
  line(b, -30.5, -18.2, -30.5, 4.6, { kind: 'road_dash', w: 0.1, opacity: 0.6 });
  marks(b, [
    ['arrow', -30.5, -16.9, 1.6, 0.6, 90],
    ['hazard_stripes', -15.96, -13.3, 2.2, 0.5, 0, 0.7],
    ['hazard_stripes', -15.8, 5.3, 2.5, 0.5, 0, 0.7],
    ['hazard_stripes', -14.3, -9.46, 0.8, 1.2, 0, 0.8],
    ['oil_stain', -22.4, -11, 1.6, 1.2, 50, 0.65],
    ['oil_stain', -5.6, -2.6, 1.5, 1.2, 95, 0.65],
    ['oil_stain', -12.6, -1.6, 1.1, 0.9, 20, 0.5],
    ['tyre_marks', -19, -3.2, 7, 1.5, 6, 0.45],
    ['tyre_marks', -10.4, -10.2, 5, 1.4, 84, 0.4],
    ['crack', -26.6, -11.8, 2.6, 1.8, 25, 0.5],
    ['crack', -7.6, -2.6, 3, 2, 100, 0.5],
    ['crack', -17.8, -1.6, 2.4, 1.6, 160, 0.45],
    ['manhole', -10.6, -5.4, 0.8, 0.8, 0, 1],
    ['drain', -30.5, -8, 0.45, 0.9, 0, 1],
    ['patch', -20.4, -10.8, 2.8, 1.6, 3, 0.45],
    ['patch', -9.8, -16.2, 2.2, 1.6, 88, 0.4],
    ['sand_drift', -29.6, -0.5, 1.6, 1.2, 0, 0.35],
  ]);
}

// ------------------------------------------------------------------- docks ---
function dockHalf(b, m) {
  cont(b, m, 20, -28, 7.97, 'z', [3, 8]);
  put(b, [
    // A truck backed up to the west loading door, a clear landing between its rear and the door.
    ['cargo_truck', -14.2, 9.8, 0, m ? 'olive' : 'white'],
    ['crate_wood_l', -6.6, 13.6],
    ['crate_wood_m', -8, 13.9],
    ['forklift', -4.6, 9.6, 180, 'yellow'],
    ['street_light', -26.4, 12.2, 90],
    // Side yard along the warehouse end wall.
    ['generator', -27.66, 21.3, 90],
    ['water_tank', -28.1, 32.6],
    ['fence_metal', -30.5, 17.5], // hoarding that hides the docks from the gate exit (spawn safety)
    ['crate_wood_m', -30.9, 25.4],
    ['pipe_run', -WX - 0.11, 23.4, 90, 0, 2.2],
    ['sign_board', -27.9, 12.4, 0, 0, 0, m ? 'DOCKS 2 AND 3  GOODS IN' : 'DOCKS 1 AND 2  GOODS OUT'],
    ['traffic_cone', -12.2, 8.2, 45],
  ]);
  // Paint and wear.
  outline(b, -16.2, 6.6, -12.4, 14.8, { color: WHITE, w: 0.12 });
  outline(b, -24.6, 6.4, -18.4, 8.8, { color: WHITE, w: 0.1 });
  groundText(b, 'FORKLIFTS ONLY', -7.4, 11.9, 's', [4.2, 0.5], YELLOW);
  groundText(b, m ? 'GOODS IN' : 'GOODS OUT', -29.5, 23.6, 'n', [2.6, 0.5], WHITE);
  marks(b, [
    ['hazard_stripes', -15, WZ0 - 1.25, 4, 0.5, 0, 0.8],
    ['hazard_stripes', -WX - 0.8, 28, 2.6, 0.6, 90, 0.8],
    ['arrow', -29.5, 16.4, 1.8, 0.7, 270, 0.6],
    ['oil_stain', -14.2, 8.4, 2.2, 1.6, 80, 0.7],
    ['oil_stain', -21.4, 7.6, 1.6, 1.2, 10, 0.6],
    ['oil_stain', -27.8, 22.6, 1.3, 1.0, 45, 0.6],
    ['tyre_marks', -14.2, 6.4, 5, 1.7, 92, 0.5],
    ['tyre_marks', -5.4, 7.2, 6, 1.5, 15, 0.4],
    ['crack', -23.2, 10.2, 3, 1.6, 40, 0.5],
    ['crack', -29.2, 28.2, 2.2, 1.6, 120, 0.5],
    ['manhole', -18, 9.6, 0.8, 0.8, 0, 1],
    ['drain', -7.8, WZ0 - 1.5, 0.9, 0.45, 0, 1],
    ['patch', -10.8, 9.8, 2.6, 1.8, 8, 0.45],
    ['scorch', -30.4, 30.4, 1.4, 1.4, 0, 0.4],
  ]);
  wallDecal(b, 'graffiti', [-WX, 1.9, 32.2], [-1, 0, 0], [2.6, 1.4], { opacity: 0.5 });
  wallDecal(b, 'stencil_text', [-WX, 3.4, 28], [-1, 0, 0], [2.6, 0.4], { text: m ? 'SIDE DOOR EAST' : 'SIDE DOOR WEST', color: DARK, opacity: 0.7 });
  wallDecal(b, 'grime', [-WX, 1.6, 22.4], [-1, 0, 0], [7.4, 0.9], { opacity: 0.4 });
}
