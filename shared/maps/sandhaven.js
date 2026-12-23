// Sandhaven: a sun-bleached walled desert town at late morning. Authored as the
// 86 x 70 m plan below and built 100 x 70 m: MapBuilder.stretch() opens the
// market square 14 m wider along a seam that crosses only house walls, roofs
// and loose dressing (see STRETCH; planToWorld() maps the plan's coordinates
// into the built map).
//
// Plan (north is -Z, east is +X). The teams start in walled yards behind the
// west and east gates; three lanes run between them:
//   north  ALLEYS  narrow alleys between plaster houses, a roof terrace with
//                  an outside stair, a plank into the house over the square
//                  and a short jump down onto the corner shop;
//   middle SQUARE  the gatehouses, then the market square with its dry
//                  fountain, stalls, planters and parked cars;
//   south  STREET  the tarmac road past the market back-rooms, a walled
//                  courtyard on each side and the ruin in the middle.
// Every wall, stair and roof is mirrored across x = 0, so both teams travel
// the same distances; tints, lettering, dressing and the odd prop (a sedan for
// a pickup, tyres for barrels) differ per side so it reads as a town and not
// as a mirror. Two walk levels: the ground and SH (upstairs rooms, terraces,
// the ruin slab). Windows are honest about what they are: ground-floor windows
// are low (sill 0.45, 1.4 m of opening) and crouch-clear routes, upper-floor
// windows are raised (sill 1.6) and barred firing positions (clip). A door is a
// route. Doors never line up through a house and every lane mouth is a dog-leg,
// so no sight line runs from one half of the town into the other.

import { MapBuilder, stretchCoord, unstretchCoord } from './builder.js';

const SH = 3.2; // storey height = the upper walk level
const TOP = 12; // top of the playable volume
const YH = 5.1; // yard walls: out of reach of a jump from any parapet

// Wall colours: warm whites, ochres and a little faded blue.
const WHITE = 0xcdc4b0;
const CREAM = 0xc8ba9b;
const OCHRE = 0xc3a370;
const ROSE = 0xc8a78f;
const BLUE = 0xa6b7bd;
const SAGE = 0xaeb4a1;
const STONE = 0xc6ad84;
const STONE_DARK = 0xb39a72;
const STONE_PALE = 0xcdb894;
// Paint on shutters, doors and signs.
const P_BLUE = 0x56778a;
const P_TEAL = 0x5d887e;
const P_GREEN = 0x6b7f61;
const P_RED = 0x8a4838;
const P_OCHRE = 0xb38838;
const P_BROWN = 0x684a32;
const INK = 0x2a2622;
const CHALK = 0xe6e0d0;
const IRON = 0x3a3c3e;
const ROOF = 0x9e968a; // sun-baked screed on the flat roofs

// ------------------------------------------------------------ facade kit ---
// Walls are named by the way they look: 'n' faces -Z, 's' +Z, 'w' -X, 'e' +X.
// `f` is the coordinate of the wall face, `a` the position along the wall.
const OUT = { n: -1, s: 1, w: -1, e: 1 };
const NORMAL = { n: [0, 0, -1], s: [0, 0, 1], w: [-1, 0, 0], e: [1, 0, 0] };
const YAW = { n: 0, s: 180, w: 90, e: -90 };
const isNS = (face) => face === 'n' || face === 's';

/** A point on a wall face, `d` metres proud of it. */
function onFace(face, a, f, y, d = 0) {
  const p = f + OUT[face] * d;
  return isNS(face) ? [a, y, p] : [p, y, a];
}

/** A thin slab lying on a wall face (a shutter, a door leaf, a board, a band). */
function panel(b, face, a, f, y, w, h, surface, tint, d = 0.06) {
  const p = f + OUT[face] * d;
  const lo = Math.min(f, p);
  const hi = Math.max(f, p);
  if (isNS(face)) b.trim([a - w / 2, y, lo], [a + w / 2, y + h, hi], surface, { tint });
  else b.trim([lo, y, a - w / 2], [hi, y + h, a + w / 2], surface, { tint });
}

function wallDecal(b, kind, face, a, f, y, size, opts = {}) {
  b.decal(kind, onFace(face, a, f, y, opts.d || 0), { normal: NORMAL[face], size, ...opts });
}

/** Facade elements. Every entry is called as KIT[kind](b, face, f, a, ...args). */
const KIT = {
  /** Shuttered window in a stone surround, on a facade nobody can enter. */
  bw(b, face, f, a, y, tint, w = 1.1, h = 1.3) {
    panel(b, face, a, f, y - 0.1, w + 0.24, h + 0.2, 'sandstone', STONE_PALE, 0.05);
    panel(b, face, a, f, y, w, h, 'wood_planks', tint, 0.09);
  },
  /** Closed plank door under a stone lintel. */
  bd(b, face, f, a, tint, w = 1.2, h = 2.15, surface = 'wood_planks') {
    panel(b, face, a, f, 0, w + 0.3, h + 0.18, 'sandstone', STONE_DARK, 0.05);
    panel(b, face, a, f, 0, w, h, surface, tint, 0.09);
  },
  /** Shutter leaves folded back on the wall beside a real window (sill y, width w). */
  sh(b, face, f, a, y, w, tint, h = 1.1) {
    const leaf = w / 2 - 0.02;
    panel(b, face, a - w / 2 - leaf / 2 - 0.07, f, y, leaf, h, 'wood_planks', tint, 0.05);
    panel(b, face, a + w / 2 + leaf / 2 + 0.07, f, y, leaf, h, 'wood_planks', tint, 0.05);
  },
  /** Door leaf swung back flat against the wall (centre a). */
  leaf(b, face, f, a, tint, w = 1.1, y = 0, h = 2) {
    panel(b, face, a, f, y + 0.1, w, h, 'wood_planks', tint, 0.085);
  },
  /** Stone band from a to a1: a plinth (y 0) or a string course. */
  band(b, face, f, a, a1, y, h, tint = STONE_DARK, d = 0.05, surface = 'sandstone') {
    panel(b, face, (a + a1) / 2, f, y, Math.abs(a1 - a), h, surface, tint, d);
  },
  /** Painted name board with stencilled lettering. */
  sign(b, face, f, a, y, w, text, tint, ink = CHALK) {
    panel(b, face, a, f, y, w, 0.5, 'wood_planks', tint, 0.07);
    wallDecal(b, 'stencil_text', face, a, f, y + 0.25, [w - 0.3, 0.32], { text, color: ink, d: 0.07 });
  },
  /** Lettering sprayed straight onto the wall. */
  text(b, face, f, a, y, w, text, color = INK, opacity = 0.75) {
    wallDecal(b, 'stencil_text', face, a, f, y, [w, w > 2 ? 0.4 : 0.26], { text, color, opacity });
  },
  /** Dark arrow slit of an old gate tower. */
  slit(b, face, f, a, y) {
    panel(b, face, a, f, y - 0.08, 0.42, 1.26, 'sandstone', STONE_PALE, 0.04);
    panel(b, face, a, f, y, 0.2, 1.1, 'painted_metal', 0x1c1a17, 0.06);
  },
  /** Row of n roof-beam ends from a to a1. */
  beams(b, face, f, a, a1, y, n) {
    for (let i = 0; i < n; i++) panel(b, face, a + ((a1 - a) * i) / (n - 1), f, y, 0.13, 0.13, 'wood_planks', 3, 0.3);
  },
  /** Bulkhead lamp with its conduit running up the wall. */
  lamp(b, face, f, a, y, rise = 0.9) {
    panel(b, face, a, f, y, 0.16, 0.3, 'painted_metal', IRON, 0.18);
    panel(b, face, a, f, y + 0.3, 0.04, rise, 'painted_metal', IRON, 0.04);
  },
  /** Fabric awning; y is the height of its wall rail (the cloth drops 0.7 m). */
  aw(b, face, f, a, y, variant) {
    const p = onFace(face, a, f, y);
    b.prop('awning', p[0], p[1], p[2], YAW[face], { variant });
  },
  pipe(b, face, f, a, y) {
    const p = onFace(face, a, f, y);
    b.prop('pipe_run', p[0], p[1], p[2], YAW[face]);
  },
  stain(b, face, f, a, y, w = 0.9, h = 1.8, opacity = 0.5) {
    wallDecal(b, 'water_stain', face, a, f, y, [w, h], { opacity });
  },
  rust(b, face, f, a, y, w = 0.5, h = 1.4) {
    wallDecal(b, 'rust_streak', face, a, f, y, [w, h], { opacity: 0.6 });
  },
  grime(b, face, f, a, w, h = 0.8, opacity = 0.55) {
    wallDecal(b, 'grime', face, a, f, h / 2, [w, h], { opacity });
  },
  crack(b, face, f, a, y, s = 1.2, rot = 0) {
    wallDecal(b, 'crack', face, a, f, y, [s, s], { rot, opacity: 0.7 });
  },
  poster(b, face, f, a, y, text, w = 0.6) {
    wallDecal(b, 'poster', face, a, f, y, [w, w * 1.4], { text, opacity: 0.9 });
  },
  graf(b, face, f, a, y, w = 1.6) {
    wallDecal(b, 'graffiti', face, a, f, y, [w, w * 0.55], { opacity: 0.6 });
  },
  patch(b, face, f, a, y, w, h, color) {
    wallDecal(b, 'patch', face, a, f, y, [w, h], { color, opacity: 0.8 });
  },
};

/** Dress one wall face from rows of [kind, along, ...args]. */
function facade(b, face, f, rows) {
  for (const [kind, a, ...args] of rows) KIT[kind](b, face, f, a, ...args);
}

/** Stone coping on a rectangular parapet ring (outer rectangle x0..x1, z0..z1, wall thickness t). */
function coping(b, x0, z0, x1, z1, y, tint, t = 0.25) {
  const o = 0.05;
  const h = 0.08;
  const s = { tint };
  b.trim([x0 - o, y, z0 - o], [x1 + o, y + h, z0 + t + o], 'sandstone', s);
  b.trim([x0 - o, y, z1 - t - o], [x1 + o, y + h, z1 + o], 'sandstone', s);
  b.trim([x0 - o, y, z0 + t + o], [x0 + t + o, y + h, z1 - t - o], 'sandstone', s);
  b.trim([x1 - t - o, y, z0 + t + o], [x1 + o, y + h, z1 - t - o], 'sandstone', s);
}

/** Raised corner blocks of a desert parapet. */
function horns(b, x0, z0, x1, z1, y, tint, s = 0.42, h = 0.32) {
  for (const [x, z] of [[x0, z0], [x1 - s, z0], [x0, z1 - s], [x1 - s, z1 - s]]) {
    b.trim([x - 0.03, y, z - 0.03], [x + s + 0.03, y + h, z + s + 0.03], 'sandstone', { tint });
  }
}

/** Oversailing roof slab on a blank mass: gives its top an eave line. */
function lid(b, x0, z0, x1, z1, y, tint) {
  b.trim([x0 - 0.06, y, z0 - 0.06], [x1 + 0.06, y + 0.12, z1 + 0.06], 'sandstone', { tint });
}

/**
 * Stone plinth round a house, broken at its doors. `doors` lists [centre, width]
 * per side in world coordinates (anything that stands against the wall, a stair
 * or a lean-to, is listed the same way).
 */
function skirt(b, x0, z0, x1, z1, doors = {}, sides = 'nsew') {
  for (const face of sides) {
    const f = face === 'n' ? z0 : face === 's' ? z1 : face === 'w' ? x0 : x1;
    const gaps = (doors[face] || []).map(([c, w]) => [c - w / 2 - 0.14, c + w / 2 + 0.14]).sort((p, q) => p[0] - q[0]);
    let from = isNS(face) ? x0 : z0;
    const end = isNS(face) ? x1 : z1;
    for (const [g0, g1] of [...gaps, [end, end]]) {
      if (g0 - from > 0.05) KIT.band(b, face, f, from, g0, 0, 0.45);
      from = Math.max(from, g1);
    }
  }
}

/** Decal on the ground (y = height of the surface it lies on). */
function gd(b, kind, x, z, size, opts = {}) {
  b.decal(kind, [x, opts.y || 0, z], { size, ...opts });
}

/** Raised stone bed with a palm and scrub: hard cover that reads as town furniture. */
function planter(b, x, z, w, d, h = 0.85) {
  b.box([x - w / 2, 0, z - d / 2], [x + w / 2, h, z + d / 2], 'sandstone', { tint: STONE, kind: 'block' });
  b.trim([x - w / 2 + 0.18, h, z - d / 2 + 0.18], [x + w / 2 - 0.18, h + 0.04, z + d / 2 - 0.18], 'dirt', { tint: 1 });
  b.prop('palm_tree', x, h + 0.04, z);
  b.prop('bush', x - w / 2 + 0.55, h - 0.25, z + 0.1, 35);
  b.prop('bush', x + w / 2 - 0.55, h - 0.3, z - 0.15, 140);
}

/** @returns {import('../types.js').MapDef} */
/**
 * Seams of MapBuilder.stretch(): the market square grows 14 m wider (x = +-15 runs down its east and
 * west sides). The z axis stays the plan's 70 m: the gate yards keep the plan's shape, so every
 * spawn's view through its gate is exactly the one the plan was tuned for. The line crosses only
 * house walls, roofs, the plank and loose dressing: no stair, door or window.
 */
export const STRETCH = Object.freeze(/** @type {Readonly<{x: ReadonlyArray<readonly [number, number]>, z: ReadonlyArray<readonly [number, number]>}>} */ ({ x: [[15, 7]], z: [] }));

/** Where a point of the plan (the coordinates written in this file) lies in the built map. */
export function planToWorld(x, z) {
  return [stretchCoord(STRETCH.x, x), stretchCoord(STRETCH.z, z)];
}

/** The plan point of a world point (inside a seam's new space: the seam line). */
export function worldToPlan(x, z) {
  return [unstretchCoord(STRETCH.x, x), unstretchCoord(STRETCH.z, z)];
}

export function build() {
  const b = new MapBuilder({
    id: 'sandhaven',
    name: 'Sandhaven',
    blurb: 'Sun-bleached desert town. An open market square, narrow alleys, rooftops and a walled courtyard.',
  });

  b.stretch(STRETCH);
  b.bounds([-43, -0.5, -35], [43, TOP, 35]);
  // A high sun a little east of south: shadows are short and fall north, so the
  // square's north side blazes, the alleys keep a hard edge of shade and neither
  // team looks into the light.
  b.lighting({
    timeOfDay: 'late morning',
    skyMeasured: { irradiance: 13.457130395834806, median: 3.498555898666382, rgb: [11.157, 13.688, 17.941] },
    sunDir: [0.24, 0.86, 0.45],
    sunColor: 0xfff0d6,
    sunIntensity: 5.0,
    skyTurbidity: 7,
    skyRayleigh: 2.4,
    skyMie: 0.006,
    skyMieG: 0.7,
    // firstmin-2, the world's look: deeper shade (less sky fill), haze you can see at fighting range, a filmic grade.
    ambientIntensity: 1.7,
    fogColor: 0xdcc8a4,
    fogDensity: 0.0078,
    exposure: 0.84,
    skyClouds: 0.45,
    // Audit next tier: bleached-warm — saturation up to 1.0 (the one map that leaves the muted
    // band), a warm-neutral shade under a hot light split, broken cloud over the late-morning sky.
    grade: { temperature: 0.3, tint: 0.02, contrast: 1.18, saturation: 1.0, splitShadow: [-0.015, 0.008, 0.02], splitLight: [0.05, 0.02, -0.045], sunGlare: 0.55, vignette: 0.32 },
    windDir: [0.9, 0.35],
    windStrength: 0.34,
    dust: 0.6,
    ambience: 'desert',
    backdrop: 'desert',
  });

  ground(b);
  b.mirror('x', (mb, east) => {
    yard(mb, east);
    northRow(mb, east);
    alleyHouse(mb, east);
    overlook(mb, east);
    gatehouse(mb, east);
    workshop(mb, east);
    sideHall(mb, east);
    court(mb, east);
    ruinHalf(mb, east);
    squareHalf(mb, east);
    streetHalf(mb, east);
    teamSpawns(mb);
  });
  centre(b);
  ffaSpawns(b);
  zones(b);
  b.siteOf('well');
  b.siteOf('halls'); // Demolition site B (Tier 2.1)
  // Stronghold hardpoints (6.11): well court, market square, back rooms, ruin.
  b.hardpointOf('well').hardpointOf('square').hardpointOf('halls').hardpointOf('ruin');

  b.cinematic([
    { pos: [-24.5, 9.5, 3], look: [0, 1.2, -1] },
    { pos: [-9, 4.9, -15.5], look: [6, 1, 2] },
    { pos: [2.6, 2.2, -20.5], look: [0, 2.2, -4] },
    { pos: [21, 6.5, -20], look: [3, 2.5, -19] },
    { pos: [27, 2.2, 21], look: [2, 2.2, 22] },
    { pos: [0, 5.4, 28], look: [-18, 1, 21] },
  ]);

  return b.finish();
}

// ------------------------------------------------------------------ ground ---
function ground(b) {
  b.ground('sand', { tint: 0xb9a47c });
  b.perimeter({ height: 5.6, thickness: 0.7, surface: 'sandstone', tint: STONE });
  const thin = { thickness: 0.03 };
  // Paving: the square, the threshold of the north arch, the tarmac road.
  // (a hair past x = +-15 so the paving straddles the stretch seam and spreads over the new ground;
  // its north edge tucks 2 cm under the house fronts instead of sharing their face)
  b.floor([-15.05, -12.98], [15.05, 11], 0.03, 'concrete', { ...thin, tint: 0x968d7b });
  b.floor([-2.4, -14], [2.4, -13], 0.03, 'sandstone', { ...thin, tint: STONE_DARK });
  b.floor([-9.5, 17], [9.5, 19.4], 0.03, 'asphalt', { ...thin, tint: 2 });
  // Old tiles in what is left of the ruin's front room.
  b.floor([-9, 19.9], [9, 25.25], 0.03, 'tile', { ...thin, tint: 0x9d927f });
}

// -------------------------------------------------------------- team yards ---
/** The walled yards behind the town gate (authored for the west side). */
function yard(b, east) {
  const stone = east ? STONE_DARK : STONE_PALE;
  const plaster = east ? CREAM : WHITE;
  const o = { tint: stone, kind: 'wall' };
  // Yard wall: back-alley door, town gate, street gate, courtyard door.
  b.wall([-32.25, -35], [-32.25, 35], {
    height: YH, thickness: 0.5, surface: 'sandstone', tint: stone,
    openings: [
      { at: 14, width: 2.4, head: 2.5, frame: 'sandstone' },
      { at: 35, width: 3.5, head: 3.2, frame: '' },
      { at: 56, width: 3.5, head: 3.3, frame: '' },
      { at: 65, width: 2, head: 2.4, frame: 'sandstone' },
    ],
  });
  b.trim([-32.56, YH, -35], [-31.94, YH + 0.12, 35], 'sandstone', { tint: STONE_PALE });
  // Gate towers and the bridge between them: the gate is a short tunnel.
  b.box([-32, 0, -5], [-29.5, 6.2, -1.75], 'sandstone', o);
  b.box([-32, 0, 1.75], [-29.5, 6.2, 5], 'sandstone', o);
  b.box([-32, 3.3, -1.75], [-29.5, 5.3, 1.75], 'sandstone', o);
  lid(b, -32, -5, -29.5, -1.75, 6.2, STONE_PALE);
  lid(b, -32, 1.75, -29.5, 5, 6.2, STONE_PALE);
  b.trim([-29.5, 5.3, -1.75], [-29.2, 5.42, 1.75], 'sandstone', { tint: STONE_PALE });
  horns(b, -32, -5, -29.5, -1.75, 6.32, stone, 0.5, 0.4);
  horns(b, -32, 1.75, -29.5, 5, 6.32, stone, 0.5, 0.4);
  facade(b, 'e', -29.5, [['slit', -3.4, 3.6], ['slit', 3.4, 3.6], ['band', -5, -1.75, 4.9, 0.14, STONE_PALE], ['band', 1.75, 5, 4.9, 0.14, STONE_PALE], ['stain', -3.9, 2.2, 0.8, 2.4], ['grime', -3.4, 3], ['grime', 3.4, 3]]);
  for (const z of [-17.5, -6, 6, 16.2, 30.6]) b.box([-43, 0, z - 0.35], [-42.6, 4, z + 0.35], 'sandstone', { tint: STONE_DARK, kind: 'wall' });
  b.light([-30.75, 2.95, 0], { color: 0xffc98a, intensity: 26, range: 8, fixture: 'lantern' });
  // The tarmac road: from the closed road gate, through the yard, to the ruin.
  b.floor([-43, 17], [-9.5, 25], 0.03, 'asphalt', { thickness: 0.03, tint: 2 });
  // Dividing walls: back yard / gate yard / road yard.
  b.wall([-43, -12.25], [-32.5, -12.25], { height: 3.4, thickness: 0.4, surface: 'plaster', tint: plaster, openings: [{ at: 3.2, width: 2.6, head: 3.4, frame: '' }] });
  b.wall([-43, 12.25], [-32.5, 12.25], { height: 3.4, thickness: 0.4, surface: 'plaster', tint: plaster, openings: [{ at: 7.3, width: 2.6, head: 3.4, frame: '' }] });
  b.floor([-42.98, -12.05], [-32.52, 12.05], 0.03, 'gravel', { thickness: 0.03, tint: 2 });
  // Corner buildings that close the yards (not enterable).
  b.box([-43, 0, -35], [-32.5, 6.8, -25], 'plaster', { tint: east ? ROSE : CREAM, kind: 'wall' });
  lid(b, -43, -35, -32.5, -25, 6.8, STONE_PALE);
  b.box([-43, 0, 31.2], [-37.5, 3.4, 35], 'plaster', { tint: east ? WHITE : OCHRE, kind: 'wall' });
  lid(b, -43, 31.2, -37.5, 35, 3.4, STONE_PALE);

  // --- facades seen from the yard ---
  const shut = east ? P_TEAL : P_BLUE;
  facade(b, 's', -25, [
    ['bd', -39.2, shut], ['bw', -41.6, 1.05, shut], ['bw', -36, 1.05, shut],
    ['bw', -41.4, 4.2, shut], ['bw', -38.2, 4.2, shut], ['bw', -35, 4.2, shut],
    ['band', -43, -32.5, 3.3, 0.14, STONE_PALE], ['aw', -39.2, 2.95, east ? 'canvas' : 'blue'],
    ['stain', -37, 5.6, 1, 2], ['grime', -36, 4],
  ]);
  facade(b, 'n', 31.2, [['bd', -40.4, P_BROWN, 1.1], ['bw', -38.4, 1.2, P_BROWN, 0.8, 0.9], ['stain', -41.8, 2.2, 0.8, 1.8]]);
  facade(b, 'e', -43, [
    ['bd', 21, east ? P_BLUE : P_GREEN, 3.6, 3.3], ['text', 21, 4.1, 2.8, 'ROAD CLOSED', CHALK, 0.7],
    ['stain', -8.4, 4, 1.2, 2.8], ['stain', 8.5, 4.2, 1, 2.4], ['grime', 0, 22, 1], ['crack', 3, 2.2, 1.6], ['grime', -18, 10, 1],
    ['poster', 14.5, 1.6, east ? 'CURFEW 2100' : 'WATER RATION'], ['graf', -15.5, 1.5],
  ]);
  facade(b, 'w', -32.5, [
    ['sign', 0, 3.85, 3.2, 'SANDHAVEN', P_BROWN], ['lamp', 2.6, 2.4], ['lamp', 18.4, 2.5],
    ['stain', -8, 3.6, 1, 2.6], ['stain', 10, 3.9, 1.1, 2.2], ['grime', -8, 7], ['grime', 8, 7], ['grime', 26, 4],
    ['poster', -3.4, 1.6, east ? 'PAPERS READY' : 'HALT AT GATE'], ['crack', 6.5, 2.6, 1.5], ['text', -21, 3.1, 1.6, east ? 'LANE 4' : 'LANE 2'],
  ]);
  facade(b, 'e', -29.5, [['sign', 0, 4.25, 2.7, east ? 'EAST GATE' : 'WEST GATE', P_BROWN]]);
  facade(b, 's', -12.05, [['grime', -36, 6], ['poster', -34.2, 1.5, east ? 'MOTOR POOL' : 'NO ENTRY']]);
  facade(b, 'n', 12.05, [['grime', -40, 5], ['stain', -38.6, 2.4, 0.8, 1.6]]);

  // --- gate yard: the checkpoint ---
  b.prop('cargo_truck', -35.4, 0.03, 6.6, 0, { variant: east ? 'white' : 'olive' });
  b.prop('sandbag_wall', -34.7, 0.03, -3, 90);
  b.prop('hesco', -33.35, 0.03, 3);
  b.prop('ammo_crate', -35.6, 0.03, -3.4, 90, { variant: east ? 'tan' : 'olive' });
  b.prop('ammo_crate', -35.6, 0.43, -3.4, 90, { variant: 'olive' });
  b.prop('crate_wood_m', -33.3, 0.03, -5.4);
  b.prop('crate_wood_s', -33.15, 0.03, -6.5);
  b.prop('tarp', -41.7, 0.03, -11.2, 0, { variant: east ? 'tan' : 'olive' });
  b.prop('barrel', -42.4, 0.03, 11.4, 0, { variant: 'olive' });
  b.prop('barrel', -41.6, 0.03, 11.5, 0, { variant: east ? 'rust' : 'blue' });
  b.prop('palm_tree', -42.2, 0.03, 0.2);
  b.prop('bush', -42.3, 0.03, -5.6, 20);
  b.prop('bush', -42.2, 0.03, 6.9, 110);
  b.prop('bench', -33.05, 0.03, -9.4, 90);
  b.prop('flag_pole', -33.1, 0.03, -11.4);
  b.prop('sign_board', -34.2, 0.03, 9.6, 90, { text: east ? 'CHECKPOINT EAST' : 'CHECKPOINT WEST' });
  b.prop('traffic_cone', -33.9, 0.03, 1.3, 15);
  b.prop('traffic_cone', -33.9, 0.03, -1.35, 70);
  gd(b, 'tyre_marks', -37.5, 0.3, [9, 1.9], { y: 0.03, opacity: 0.5 });
  gd(b, 'oil_stain', -35.6, 5.2, [1.8, 1.4], { y: 0.03, opacity: 0.7 });
  gd(b, 'sand_drift', -41.4, 4.8, [3, 6], { y: 0.03, rot: 90, opacity: 0.8 });
  gd(b, 'sand_drift', -34.2, -9.8, [3.2, 4], { y: 0.03, opacity: 0.7 });
  gd(b, 'hazard_stripes', -32.25, 0, [0.5, 3.5], { opacity: 0.5 });
  // --- back yard ---
  b.prop(east ? 'sedan' : 'pickup', -41.1, 0, -20.9, 0, { variant: east ? 'grey' : 'tan' });
  b.prop('water_tank', -42, 0, -13.7);
  b.prop('palm_tree', -37.6, 0, -23.4);
  b.prop('dead_tree', -34, 0, -14);
  b.prop('crate_wood_l', -33.5, 0, -24);
  b.prop('sack_pile', -35.4, 0, -24.3);
  b.prop('barrel', -33.2, 0, -17.6, 0, { variant: 'rust' });
  b.prop('bush', -38.8, 0, -24.2, 60);
  b.prop('bush', -33.6, 0, -15.2, 200);
  b.prop('clothesline', -37.2, 2.75, -13.4, 0);
  for (const x of [-39.75, -34.65]) b.trim([x - 0.05, 0, -13.45], [x + 0.05, 2.8, -13.35], 'wood_planks', { tint: 3 });
  gd(b, 'oil_stain', -41.1, -19.6, [1.6, 1.3], { opacity: 0.6 });
  gd(b, 'tyre_marks', -40.6, -15.5, [6, 1.8], { rot: 80, opacity: 0.4 });
  // --- road yard ---
  b.prop('jersey_barrier', -41.2, 0.03, 19.2, 90);
  b.prop('jersey_barrier', -41.2, 0.03, 22.8, 90);
  b.prop('traffic_cone', -40.2, 0.03, 21, 0);
  b.prop('dumpster', -42.2, 0, 14.2, 90, { variant: east ? 'blue' : 'green' });
  b.prop('tyre_stack', -33.2, 0, 34.1);
  b.prop('tyre_stack', -34.15, 0, 34.3);
  b.prop('cable_spool', -36.4, 0, 33.9);
  b.prop('pallet_stack', -42.2, 0, 27.2, 90);
  b.prop('crate_wood_m', -42.3, 0, 28.8);
  b.prop('barrel', -33.2, 0, 26.6, 0, { variant: 'red' });
  b.prop('barrel', -33.25, 0, 27.4, 0, { variant: 'rust' });
  b.prop('power_pole', -33.3, 0, 15.6);
  b.prop('bush', -38.6, 0, 30.4, 300);
  b.prop('sandbag_wall', -36, 0.03, 18.4);
  gd(b, 'road_dash', -37.5, 21, [10, 0.16], { y: 0.03, color: CHALK, opacity: 0.45 });
  gd(b, 'tyre_marks', -37, 21.9, [10, 2], { y: 0.03, opacity: 0.55 });
  gd(b, 'sand_drift', -38, 17.6, [9, 1.6], { y: 0.03, opacity: 0.8 });
  gd(b, 'sand_drift', -39, 24.4, [7, 1.5], { y: 0.03, opacity: 0.8 });
  gd(b, 'oil_stain', -35.2, 23.3, [1.5, 1.2], { y: 0.03, opacity: 0.6 });
}

// ------------------------------------------------------- north house row ---
/** Blank house fronts along the north wall; the alley runs along their feet. */
function northRow(b, east) {
  const shutA = east ? P_GREEN : P_TEAL;
  const shutC = east ? P_BLUE : P_RED;
  // House A.
  b.box([-32, 0, -35], [-23, 7, -29.5], 'plaster', { tint: east ? SAGE : OCHRE, kind: 'wall' });
  lid(b, -32, -35, -23, -29.5, 7, STONE_PALE);
  facade(b, 's', -29.5, [
    ['bd', -27.4, shutA], ['bw', -30.3, 1.05, shutA], ['bw', -24.7, 1.05, shutA],
    ['bw', -30.4, 4.3, shutA], ['bw', -27.4, 4.3, shutA], ['bw', -24.4, 4.3, shutA],
    ['band', -32, -23, 3.3, 0.14, STONE_PALE], ['band', -32, -28.3, 0, 0.45], ['band', -26.5, -23, 0, 0.45],
    ['aw', -27.4, 2.95, east ? 'olive' : 'red'], ['beams', -31.3, -23.7, 6.55, 6], ['lamp', -26.2, 2.25],
    ['stain', -29, 5.9, 0.9, 1.9], ['poster', -25.9, 1.5, east ? 'ROOMS TO LET' : 'BREAD DAILY'],
  ]);
  // Old storehouse: lower, in stone, with buttresses that pinch the alley.
  b.box([-23, 0, -35], [-14.5, 4.2, -29.5], 'sandstone', { tint: east ? STONE_DARK : STONE, kind: 'wall' });
  lid(b, -23, -35, -14.5, -29.5, 4.2, STONE_PALE);
  b.barrier([-23, 4.32, -35], [-14.5, TOP, -29.5]);
  b.box([-22.6, 0, -29.5], [-22.05, 3.1, -29.1], 'sandstone', { tint: STONE_DARK, kind: 'wall' });
  b.box([-15.6, 0, -29.5], [-15.05, 3.1, -29.1], 'sandstone', { tint: STONE_DARK, kind: 'wall' });
  facade(b, 's', -29.5, [
    ['bd', -18.8, P_BROWN, 2.4, 2.7], ['bw', -21, 2.3, P_BROWN, 0.7, 0.7], ['bw', -16.5, 2.3, P_BROWN, 0.7, 0.7],
    ['text', -18.8, 3.35, 2.2, east ? 'GRAIN STORE 7' : 'SALT STORE 3', INK, 0.6], ['crack', -20.8, 1, 1, 30], ['grime', -20.9, 1.4, 0.9], ['grime', -16.6, 1.4, 0.9],
  ]);
  // House C.
  b.box([-14.5, 0, -35], [-6, 6.6, -26], 'plaster', { tint: east ? CREAM : ROSE, kind: 'wall' });
  lid(b, -14.5, -35, -6, -26, 6.6, STONE_PALE);
  facade(b, 's', -26, [
    ['bd', -10.2, shutC], ['bw', -12.9, 1.05, shutC], ['bw', -7.6, 1.05, shutC],
    ['bw', -12.9, 4.3, shutC], ['bw', -10.2, 4.3, shutC], ['bw', -7.5, 4.3, shutC],
    ['band', -14.5, -6, 3.3, 0.14, STONE_PALE], ['band', -14.5, -11.1, 0, 0.45], ['band', -9.3, -6, 0, 0.45],
    ['aw', -10.2, 2.95, east ? 'blue' : 'canvas'], ['beams', -13.9, -6.6, 6.15, 6],
    ['stain', -8.6, 5.6, 0.8, 1.7], ['patch', -11.6, 2.9, 1.2, 0.8, 0xbfa58c], ['lamp', -9.1, 2.25],
  ]);
  facade(b, 'w', -14.5, [['bw', -27.7, 4.3, shutC, 0.9], ['band', -29.5, -26, 3.3, 0.14, STONE_PALE], ['pipe', -28, 0.5], ['grime', -27.7, 3.4]]);
  facade(b, 'e', -6, [['bw', -27.7, 1.05, shutC, 0.9], ['bw', -27.7, 4.3, shutC, 0.9], ['band', -29.5, -26, 3.3, 0.14, STONE_PALE], ['stain', -28.6, 5.7, 0.7, 1.6]]);
  // Roof clutter that only shows from the terraces.
  b.prop('water_tank', -29.5, 7.12, -32.2);
  b.prop('antenna', -25, 7.12, -32, 25);
  b.prop('ac_unit', -11.5, 6.72, -27.2, 180);
  b.prop('antenna', -8.2, 6.72, -30.5, 70);
  b.prop('water_tank', -12.3, 6.72, -31.4);
  // Alley floor: what the wind and the neighbours leave behind.
  b.prop('barrel', -31.4, 0, -29, 0, { variant: east ? 'rust' : 'blue' });
  b.prop(east ? 'cardboard_boxes' : 'crate_wood_s', -23.6, 0, -28.9);
  b.prop('sack_pile', -17.2, 0, -28.9);
  b.prop('clothesline', -27.6, 3.95, -29.32, 0);
  b.cable([-23, 6.4, -29.5], [-18, 3.75, -26.3], { sag: 0.5 });
  b.cable([-14.5, 6, -27], [-18, 3.8, -24], { sag: 0.35 });
  gd(b, 'sand_drift', -27, -29.1, [8, 1], { opacity: 0.8 });
  gd(b, 'sand_drift', -11, -25.6, [6, 1], { opacity: 0.8 });
  gd(b, 'crack', -20, -28, [2.2, 2.2], { rot: 40, opacity: 0.5 });
}

// ----------------------------------------------------------- alley house ---
/** One storey with a roof terrace: outside stair, plank east, a jump down to the shop. */
function alleyHouse(b, east) {
  const tint = east ? BLUE : WHITE;
  const shut = east ? P_BROWN : P_BLUE;
  b.building([-29.5, -26.5], [-18, -13], {
    storeys: 1, storeyHeight: SH, thickness: 0.25, wall: 'plaster', wallTint: tint, floor: 'tile', floorTint: 2,
    slab: 'concrete', roofTint: ROOF, parapet: 0,
    openings: [{
      n: [{ at: 3, width: 1.2, sill: 0.45, head: 1.85 }, { at: 8.5, width: 1.2 }],
      w: [{ at: 2.2, width: 1.2, sill: 0.45, head: 1.85 }, { at: 10, width: 1.2 }],
      e: [{ at: 3, width: 1.2 }, { at: 10, width: 1.4, sill: 0.45, head: 1.85 }],
      s: [{ at: 9.5, width: 1.4, sill: 0.45, head: 1.85 }],
    }],
  });
  b.wall([-29.25, -20], [-18.25, -20], { height: SH - 0.25, thickness: 0.15, surface: 'plaster', tint, openings: [{ at: 5, width: 1.3 }] });
  // Terrace parapet: gaps for the stair, the plank and the jump to the shop roof.
  b.room([-29.5, -26.5], [-18, -13], {
    y: SH, height: 0.7, thickness: 0.25, wall: 'plaster', wallTint: tint,
    openings: {
      s: [{ at: 6.9, width: 1.2, head: 0.7, frame: '' }],
      e: [{ at: 5.5, width: 1.3, head: 0.7, frame: '' }, { at: 12.4, width: 1.3, head: 0.7, frame: '' }],
    },
  });
  horns(b, -29.5, -26.5, -18, -13, SH + 0.7, STONE_PALE);
  b.stairs({ at: [-28, 0, -12.4], dir: '+x', rise: SH, run: 4.8, width: 1.2, surface: 'sandstone', tint: STONE });
  b.box([-23.2, 0, -13], [-22, SH, -11.8], 'sandstone', { tint: STONE });
  b.light([-23.5, 2.62, -17], { color: 0xffd9a6, intensity: 42, range: 10, fixture: 'bulb' });
  // The plank from the terrace into the overlook house. It spans the x = -15 stretch seam and grows
  // with the alley under it, so a timber trestle carries it in the middle (laid out in world space).
  b.box([-18.6, SH, -21.6], [-13.9, SH + 0.07, -20.4], 'wood_planks', { tint: 1 });
  b.world(() => {
    const [x0, z0] = planToWorld(-18.6, -21.6);
    const [x1, z1] = planToWorld(-13.9, -20.4);
    const mx = (x0 + x1) / 2;
    for (const z of [z0 + 0.1, z1 - 0.1]) b.box([mx - 0.09, 0, z - 0.09], [mx + 0.09, SH - 0.2, z + 0.09], 'wood_planks', { tint: 3 });
    b.box([mx - 0.12, SH - 0.2, z0], [mx + 0.12, SH, z1], 'wood_planks', { tint: 3 });
  });

  facade(b, 'n', -26.5, [
    ['sh', -26.5, 0.45, 1.2, shut, 1.4],
    ['aw', -21, 2.9, east ? 'canvas' : 'blue'], ['lamp', -19.6, 2.2, 0.6], ['stain', -24.2, 2.3, 0.8, 1.6], ['crack', -28.4, 2, 1.1, 15],
  ]);
  facade(b, 'w', -29.5, [
    ['sh', -24.3, 0.45, 1.2, shut, 1.4],
    ['leaf', -15, shut], ['poster', -19.6, 1.6, east ? 'LOST GOAT' : 'WELL IS DRY'], ['stain', -21.4, 2.4, 0.8, 1.5],
  ]);
  facade(b, 'e', -18, [
    ['sh', -16.5, 0.45, 1.4, shut, 1.4],
    ['leaf', -24.8, shut, 0.9], ['text', -19.6, 2.5, 1.4, east ? 'NO 14' : 'NO 9'], ['graf', -20, 1.4, 1.4],
  ]);
  facade(b, 's', -13, [['sh', -20, 0.45, 1.4, shut, 1.4], ['stain', -19.2, 2.4, 0.7, 1.4]]);
  skirt(b, -29.5, -26.5, -18, -13, { n: [[-21, 1.2]], w: [[-16.5, 1.2]], e: [[-23.5, 1.2]], s: [[-25, 5.72]] });
  facade(b, 's', -19.925, [['poster', -27.2, 1.6, east ? 'RUGS MENDED' : 'KILN DAYS'], ['crack', -21.6, 1.9, 1.1, 20]]);
  facade(b, 's', -26.25, [['stain', -23.6, 2, 0.8, 1.6], ['text', -28.6, 1.9, 0.9, east ? 'LOT 6' : 'LOT 2', INK, 0.5]]);
  facade(b, 'e', -29.25, [['crack', -18.6, 1.7, 1.2, 60]]);
  // Inside: a potter's front room and a store.
  b.prop('table', -27.6, 0.08, -15, 90);
  b.prop('bench', -26.4, 0.08, -15, 90);
  b.prop(east ? 'cardboard_boxes' : 'sack_pile', -28.4, 0.08, -18.9);
  b.prop('crate_wood_m', -19.1, 0.08, -18.9);
  b.prop('crate_wood_s', -19, 0.08, -17.7);
  b.prop('barrel', -28.7, 0.08, -25.6, 0, { variant: east ? 'olive' : 'rust' });
  b.prop('pallet', -24.4, 0.08, -25.5);
  b.prop('sack_pile', -24.4, 0.23, -25.5);
  b.prop('crate_wood_l', -19.3, 0.08, -21.1);
  gd(b, 'crack', -24, -16, [1.6, 1.6], { y: 0.08, rot: 20, opacity: 0.5 });
  // On the terrace: low cover only, the roof is meant to be exposed.
  b.prop('ac_unit', -27, SH, -24.8, 90);
  b.prop('crate_wood_s', -19.6, SH, -17.2);
  b.prop('antenna', -28.6, SH, -14.2, 40);
  b.prop('pallet', -24.8, SH, -19.4, 90);
  gd(b, 'water_stain', -25, -22, [2.4, 1.8], { y: SH, opacity: 0.35 });
  gd(b, 'crack', -21.6, -16.4, [2, 2], { y: SH, rot: 70, opacity: 0.5 });
  gd(b, 'sand_drift', -25.6, -12.2, [4.4, 0.9], { opacity: 0.7 });
}

// -------------------------------------------------------- overlook house ---
/** Ground floor, north terrace over it, and the upstairs room over the square. */
function overlook(b, east) {
  const tint = east ? WHITE : 0xc9b68f;
  const shut = east ? P_GREEN : P_TEAL;
  b.room([-14.5, -23], [-3.5, -13], {
    y: 0, height: SH - 0.25, thickness: 0.25, wall: 'plaster', wallTint: tint,
    floor: 'tile', floorTint: east ? 0xa7a195 : 0xa8997f, ceiling: 'concrete', ceilingTint: ROOF, ceilingThickness: 0.25,
    ceilingHole: { min: [-10.4, -22.75], max: [-6, -21.5] },
    openings: {
      n: [{ at: 1.75, width: 1.2 }],
      s: [{ at: 6, width: 1.2, sill: 0.45, head: 1.85 }, { at: 8.75, width: 1.4 }],
      e: [{ at: 3, width: 1.2, sill: 0.45, head: 1.85 }, { at: 6.5, width: 1.2 }],
      w: [{ at: 6, width: 1, sill: 0.45, head: 1.85 }],
    },
  });
  b.stairs({ at: [-6, 0.08, -22.15], dir: '-x', rise: SH - 0.08, run: 4.4, width: 1.2, surface: 'concrete', tint: 2 });
  // Screen between the stair hall and the tea room: the alley door cannot see the square door.
  b.wall([-11, -18], [-7, -18], { height: SH - 0.25, thickness: 0.15, surface: 'plaster', tint });
  b.room([-14.5, -19], [-3.5, -13], {
    y: SH, height: SH - 0.25, thickness: 0.25, wall: 'plaster', wallTint: tint, ceiling: 'concrete', ceilingTint: 2, ceilingThickness: 0.25,
    openings: {
      n: [{ at: 1.75, width: 1.1 }, { at: 9.25, width: 1.1 }],
      s: [{ at: 2.5, width: 1.3, sill: 1.6, clip: true }, { at: 5.5, width: 1.3, sill: 1.6, clip: true }, { at: 8.5, width: 1.3, sill: 1.6, clip: true }],
      e: [{ at: 3, width: 1.3, sill: 1.6, clip: true }],
      w: [{ at: 3, width: 1, sill: 1.6, clip: true }],
    },
  });
  b.room([-14.5, -19], [-3.5, -13], { y: 2 * SH, height: 0.45, thickness: 0.25, wall: 'plaster', wallTint: tint });
  coping(b, -14.5, -19, -3.5, -13, 2 * SH + 0.45, STONE_PALE);
  horns(b, -14.5, -19, -3.5, -13, 2 * SH + 0.53, STONE_PALE);
  // Terrace parapet (gap for the plank) and the guard walls round the stair well.
  b.room([-14.5, -23], [-3.5, -19], {
    y: SH, height: 0.9, thickness: 0.25, wall: 'plaster', wallTint: tint, sides: 'nwe',
    openings: { w: [{ at: 2, width: 1.3, head: 0.9, frame: '' }] },
  });
  b.box([-10.4, SH, -21.5], [-5.85, SH + 0.9, -21.35], 'plaster', { tint, kind: 'wall' });
  b.box([-6, SH, -22.75], [-5.85, SH + 0.9, -21.5], 'plaster', { tint, kind: 'wall' });
  b.light([-12.4, 2.62, -18], { color: 0xffd9a6, intensity: 45, range: 10, fixture: 'bulb' });
  b.light([-9, 2 * SH - 0.58, -16], { color: 0xffe2bc, intensity: 34, range: 8, fixture: 'bulb' });
  // Corner shop built against the house: its roof is the way down from the terraces.
  const shop = east ? OCHRE : BLUE;
  b.box([-16.5, 0, -13], [-10.5, SH - 0.08, -9.6], 'plaster', { tint: shop, kind: 'wall' });
  b.box([-16.5, SH - 0.08, -13], [-10.5, SH, -9.6], 'concrete', { tint: ROOF, kind: 'roof' });
  b.box([-16.5, SH, -9.85], [-10.5, SH + 0.3, -9.6], 'plaster', { tint: shop, kind: 'wall' });
  b.box([-10.75, SH, -13], [-10.5, SH + 0.3, -9.85], 'plaster', { tint: shop, kind: 'wall' });
  // The baker's forecourt: its wall turns the lane door into a dog-leg, so nobody
  // looks from the gate lane across the square.
  b.box([-14, 0, -9.6], [-13.6, 2.4, -4.9], 'sandstone', { tint: STONE, kind: 'wall' });
  b.box([-14.1, 0, -4.9], [-13.5, 2.75, -4.3], 'sandstone', { tint: STONE_DARK, kind: 'wall' });
  b.trim([-14.06, 2.4, -9.6], [-13.54, 2.5, -4.9], 'sandstone', { tint: STONE_PALE });
  b.trim([-14.16, 2.75, -4.96], [-13.44, 2.85, -4.24], 'sandstone', { tint: STONE_PALE });
  // North arch pier and half of its lintel.
  b.box([-3.5, 0, -14], [-2.4, 4.9, -13], 'sandstone', { tint: STONE, kind: 'wall' });
  b.box([-2.4, 3.5, -14], [0, 4.9, -13], 'sandstone', { tint: STONE, kind: 'wall' });
  b.trim([-3.56, 4.9, -14.06], [0, 5.02, -12.94], 'sandstone', { tint: STONE_PALE });
  b.trim([-2.4, 3.05, -13.97], [-1.9, 3.5, -13.03], 'sandstone', { tint: STONE_PALE });
  b.trim([-2.4, 2.75, -13.94], [-2.15, 3.05, -13.06], 'sandstone', { tint: STONE_PALE });

  facade(b, 's', -13, [
    ['sh', -12, SH + 1.6, 1.3, shut], ['sh', -9, SH + 1.6, 1.3, shut], ['sh', -6, SH + 1.6, 1.3, shut], ['sh', -8.5, 0.45, 1.2, shut, 1.4],
    ['band', -14.5, -3.5, SH, 0.14, STONE_PALE],
    ...(east ? [['band', -14.5, -3.5, 5.98, 0.12, STONE_PALE]] : [['beams', -13.7, -4.3, 5.95, 7]]),
    ['aw', -5.75, 2.9, east ? 'red' : 'canvas'],
    ['sign', -8.5, 2.5, 2.3, east ? 'COFFEE HOUSE' : 'TEA HOUSE', east ? P_GREEN : P_RED],
    ['stain', -12, 3.78, 0.7, 0.8], ['stain', -6, 3.78, 0.7, 0.8], ['crack', -4.2, 1.4, 1, 60],
  ]);
  facade(b, 'e', -3.5, [
    ['sh', -20, 0.45, 1.2, shut, 1.4], ['sh', -16, SH + 1.6, 1.3, shut], ['band', -23, -14, SH, 0.14, STONE_PALE],
    ['leaf', -18.1, shut, 1],
    ['lamp', -15.3, 2.2, 0.7], ['stain', -21.6, 2.2, 0.8, 1.6], ['poster', -22.2, 1.6, east ? 'CARAVAN MON' : 'MARKET FRI'],
  ]);
  facade(b, 'w', -14.5, [
    ['sh', -17, 0.45, 1, shut, 1.4], ['sh', -16, SH + 1.6, 1, shut], ['band', -23, -21.7, SH, 0.14, STONE_PALE], ['band', -20.3, -13, SH, 0.14, STONE_PALE],
    ['stain', -19.4, 2.3, 0.8, 1.5], ['pipe', -20.6, 0.5],
  ]);
  facade(b, 'n', -23, [
    ['band', -14.5, -3.5, SH, 0.14, STONE_PALE], ['leaf', -11.2, shut], ['lamp', -13.8, 2.2, 0.7],
    ['stain', -8, 2.2, 1, 1.8], ['graf', -6.2, 1.5, 1.5],
  ]);
  skirt(b, -14.5, -23, -3.5, -13, { n: [[-12.75, 1.2]], s: [[-12.5, 3.72], [-5.75, 1.4]], e: [[-16.5, 1.2], [-13.5, 0.72]] });
  // The shop front.
  const shopShut = east ? P_BROWN : P_OCHRE;
  facade(b, 's', -9.6, [
    // (the door and its stone surround stay wholly west of the x = -15 stretch seam)
    ['bd', -15.85, shopShut, 1.0], ['bw', -12.7, 1.1, shopShut, 0.9, 1.1], ['bw', -11.4, 1.1, shopShut, 0.9, 1.1],
    ['aw', -12.05, 2.95, east ? 'olive' : 'red'], ['band', -14.95, -14, 0, 0.45], ['band', -13.6, -10.5, 0, 0.45], ['lamp', -14.7, 2.2, 0.6],
  ]);
  facade(b, 'w', -14, [['poster', -7.6, 1.5, east ? 'DATES FIGS OIL' : 'LOAVES AT DAWN'], ['stain', -8.8, 1.5, 0.7, 1.6]]);
  facade(b, 'e', -13.6, [['graf', -7.8, 1.3, 1.5], ['poster', -6.5, 1.5, east ? 'SOUK TODAY' : 'WEIGHTS CHECKED']]);
  facade(b, 'w', -16.5, [['bw', -11.3, 1.1, shopShut, 0.9, 1.1], ['band', -13, -9.6, 0, 0.45], ['poster', -12.5, 1.6, east ? 'SPICE AND OIL' : 'FRESH BREAD']]);
  facade(b, 'e', -10.5, [['sign', -11.3, 2.35, 1.9, east ? 'SPICES' : 'BAKERY', shopShut], ['band', -12.95, -9.6, 0, 0.45]]);
  facade(b, 's', -17.925, [['poster', -9.6, 1.6, east ? 'COFFEE BY THE CUP' : 'TEA BY THE POT'], ['poster', -8.6, 1.55, east ? 'NO DICE' : 'NO CARDS']]);
  facade(b, 'n', -18.075, [['crack', -9, 1.8, 1.3, 30]]);
  facade(b, 'e', -14.25, [['stain', -20.6, 2, 0.8, 1.6]]);
  facade(b, 's', -18.75, [['crack', -9, SH + 1.7, 1.3, 70], ['text', -7.6, SH + 1.5, 1, east ? 'OP 2' : 'OP 1', INK, 0.5]]);
  // Inside, ground floor: the tea room.
  b.prop('table', -11.6, 0.08, -15.4);
  b.prop('bench', -11.6, 0.08, -14.5);
  b.prop('table', -8.6, 0.08, -19.2);
  b.prop('crate_wood_m', -4.5, 0.08, -18.4);
  b.prop('sack_pile', -4.6, 0.08, -21.9, 90);
  b.prop('barrel', -13.8, 0.08, -20.6, 0, { variant: east ? 'blue' : 'olive' });
  // Upstairs: bare, a firing room.
  b.prop('crate_wood_s', -13.5, SH, -17.6);
  b.prop('ammo_crate', -7.5, SH, -18.2, 0, { variant: 'olive' });
  b.prop('table', -4.5, SH, -14.2, 90);
  // Clear of the stair head (treads arrive at x -10.4, z -22.75..-21.55).
  b.prop('sack_pile', -13.2, SH, -22.2, 0);
  b.prop('clothesline', -9, SH + 2.4, -19.2, 0);
  b.prop('antenna', -4.6, 2 * SH, -18, 10);
  b.prop('ac_unit', -13, 2 * SH, -14.4, 0);
  gd(b, 'crack', -8, -16, [1.8, 1.8], { y: SH, rot: 30, opacity: 0.45 });
  gd(b, 'water_stain', -12.5, -21, [2, 1.6], { y: SH, opacity: 0.35 });
}

// --------------------------------------------------------------- gatehouse ---
function gatehouse(b, east) {
  const tint = east ? ROSE : WHITE;
  const shut = east ? P_BLUE : P_GREEN;
  const house = b.building([-26, -7], [-18, 5], {
    storeys: 2, storeyHeight: SH, thickness: 0.25, wall: 'plaster', wallTint: tint, floor: 'tile', floorTint: east ? 0x9f9684 : 0xa39f96,
    slab: 'concrete', slabTint: 2, parapet: 0.5,
    stairHole: { min: [-24.4, 3.5], max: [-20, 4.75] },
    openings: [
      {
        w: [{ at: 3, width: 1.2 }],
        e: [{ at: 1.7, width: 1.2, sill: 0.45, head: 1.85 }, { at: 6, width: 1.2 }],
        n: [{ at: 4, width: 1.4, sill: 0.45, head: 1.85 }],
      },
      {
        e: [{ at: 2.5, width: 1.3, sill: 1.6, clip: true }, { at: 5.5, width: 1.3, sill: 1.6, clip: true }, { at: 9.6, width: 1.1 }],
        n: [{ at: 4, width: 1.3, sill: 1.6, clip: true }],
        s: [{ at: 6.5, width: 1.2, sill: 1.6, clip: true }],
      },
    ],
  });
  coping(b, -26, -7, -18, 5, house.roofY + 0.5, STONE_PALE);
  horns(b, -26, -7, -18, 5, house.roofY + 0.58, STONE_PALE);
  b.stairs({ at: [-24.4, house.floors[0], 4.15], dir: '+x', rise: SH - house.floors[0], run: 4.4, width: 1.2, surface: 'concrete', tint: 2 });
  b.box([-24.4, SH, 3.35], [-20, SH + 0.9, 3.5], 'plaster', { tint, kind: 'wall' });
  b.box([-24.55, SH, 3.35], [-24.4, SH + 0.9, 4.75], 'plaster', { tint, kind: 'wall' });
  // Screen wall inside: the gate door and the square door never line up.
  b.wall([-20.9, -6.75], [-20.9, -0.2], { height: SH - 0.25, thickness: 0.15, surface: 'plaster', tint });
  b.light([-22.6, 2.62, 1.4], { color: 0xffd9a6, intensity: 42, range: 10, fixture: 'bulb' });
  b.light([-22, 2 * SH - 0.58, -1], { color: 0xffe2bc, intensity: 34, range: 9, fixture: 'bulb' });
  // Lean-to shop on the square side: its roof is the balcony of the upstairs door.
  const lean = east ? SAGE : OCHRE;
  b.box([-18, 0, 1], [-15.5, 2.72, 4.2], 'plaster', { tint: lean, kind: 'wall' });
  b.box([-18, 2.72, 1], [-15.5, 2.8, 4.2], 'concrete', { tint: ROOF, kind: 'roof' });
  b.stairs({ at: [-17.05, 0, 8.4], dir: '-z', rise: 2.8, run: 4.2, width: 1.5, surface: 'sandstone', tint: STONE });
  b.prop('railing', -15.53, 2.8, 2.1, 90);
  b.prop('railing', -16.75, 2.8, 1.03, 0);
  // Wing walls: one hides the balcony stair from the gate side, one narrows the lane door.
  b.box([-18.2, 0, 5], [-17.8, 3.1, 8.7], 'sandstone', { tint: STONE, kind: 'wall' });
  b.box([-18.2, 0, -8.1], [-17.8, 2.6, -7], 'sandstone', { tint: STONE, kind: 'wall' });
  b.trim([-18.26, 3.1, 5], [-17.74, 3.2, 8.76], 'sandstone', { tint: STONE_PALE });
  b.trim([-18.26, 2.6, -8.16], [-17.74, 2.7, -7], 'sandstone', { tint: STONE_PALE });

  facade(b, 'e', -18, [
    ['sh', -5.3, 0.45, 1.2, shut, 1.4], ['sh', -4.5, SH + 1.6, 1.3, shut], ['sh', -1.5, SH + 1.6, 1.3, shut],
    ['band', -7, 1.9, SH, 0.14, STONE_PALE],
    ['beams', -6.3, 4.3, 5.95, 7], ['aw', -1, 2.9, east ? 'blue' : 'olive'], ['lamp', 0.3, 2.2, 0.7],
    ['sign', -4.4, 2.45, 2.2, east ? 'TOLL HOUSE' : 'GATE OFFICE', P_BROWN], ['leaf', 3.85, shut, 0.9, SH],
    ['stain', -4.5, 3.78, 0.7, 0.8], ['stain', -1.5, 3.78, 0.7, 0.8],
  ]);
  facade(b, 'n', -7, [
    ['sh', -22, 0.45, 1.4, shut, 1.4], ['sh', -22, SH + 1.6, 1.3, shut], ['band', -26, -18, SH, 0.14, STONE_PALE],
    ['stain', -19.6, 5.4, 0.8, 1.6], ['poster', -24.6, 1.6, east ? 'TOLLS DUE' : 'ALL CARTS STOP'], ['pipe', -19.8, 0.5],
  ]);
  facade(b, 'w', -26, [
    ['bw', -4.6, SH + 1.05, shut], ['bw', -1.2, SH + 1.05, shut], ['bw', 2.4, SH + 1.05, shut], ['bw', 1.6, 1.05, shut],
    ['band', -7, 5, SH, 0.14, STONE_PALE],
    ['lamp', -2.9, 2.2, 0.7], ['aw', -4, 2.9, east ? 'canvas' : 'olive'], ['text', -0.8, 2.5, 1.5, east ? 'POST 2' : 'POST 1'],
    ['stain', 3.6, 5.5, 0.8, 1.6],
  ]);
  facade(b, 's', 5, [
    ['sh', -19.5, SH + 1.6, 1.2, shut], ['bw', -23.4, 1.05, shut], ['band', -26, -18.2, SH, 0.14, STONE_PALE],
    ['stain', -22, 5.4, 0.9, 1.7], ['crack', -24.6, 2.2, 1.2, 100],
  ]);
  skirt(b, -26, -7, -18, 5, { w: [[-4, 1.2]], e: [[-1, 1.2], [2.6, 2.92]] });
  facade(b, 'e', -15.5, [['bd', 2.6, east ? P_TEAL : P_RED, 1.1, 1.98], ['sign', 2.6, 2.22, 1.9, east ? 'TOBACCO' : 'LAMP OIL', east ? P_TEAL : P_RED]]);
  facade(b, 'n', 1, [['bw', -16.75, 1.1, east ? P_TEAL : P_RED, 0.9, 1]]);
  facade(b, 'w', -20.975, [['poster', -3.4, 1.6, east ? 'TOLL RATES' : 'DUTY ROSTER'], ['poster', -2.5, 1.55, east ? 'COUNT TWICE' : 'LOG ALL CARTS']]);
  facade(b, 'e', -20.825, [['crack', -4, 1.8, 1.2, 15]]);
  facade(b, 's', -6.75, [['crack', -24.6, SH + 1.8, 1.2, 40]]);
  facade(b, 'e', -25.75, [['text', 0.4, SH + 1.5, 1.1, east ? 'WATCH 2' : 'WATCH 1', INK, 0.5], ['stain', -3, SH + 2, 0.8, 1.4]]);
  // Guard room below.
  b.prop('desk', -24.9, 0.08, 0.2, 90);
  b.prop('locker_row', -19.9, 0.08, -6.45, 180);
  b.prop('crate_wood_m', -18.95, 0.08, -2.7);
  b.prop('bench', -25.3, 0.08, -5.6, 90);
  b.prop('cardboard_boxes', -18.9, 0.08, 2.7);
  // Watch room above.
  b.prop('table', -24.9, SH, -5.2, 90);
  b.prop('ammo_crate', -18.7, SH, -3, 90, { variant: east ? 'olive' : 'tan' });
  b.prop('crate_wood_s', -25.2, SH, 1.6);
  b.prop('sack_pile', -22.6, SH, -6.2);
  b.prop('antenna', -24.6, house.roofY, 3.2, 55);
  b.prop('ac_unit', -19.2, house.roofY, -5.4, 90);
  b.cable([-18, 5.7, -6.4], [-14.5, 5.9, -13.2], { sag: 0.7 });
  gd(b, 'crack', -22, -3, [1.6, 1.6], { y: 0.08, rot: 50, opacity: 0.45 });
  // The lane between the gate and the house, and the yards either side of it.
  b.prop('crate_wood_m', -29, 0, -8.2);
  b.prop('barrel', -28.95, 0, -9.3, 0, { variant: east ? 'red' : 'olive' });
  b.prop(east ? 'tyre_stack' : 'barrel', -26.6, 0, -11.2, 0, east ? {} : { variant: 'blue' });
  b.prop('sack_pile', -20.4, 0, -7.6);
  b.prop('pallet_stack', -28.9, 0, 6.2, 90);
  b.prop('crate_wood_s', -28.95, 0, 7.5);
  b.prop('dumpster', -24, 0, 7.8, 0, { variant: east ? 'green' : 'blue' });
  b.prop('clothesline', -20.3, 3.3, 8, 90);
  b.cable([-20.3, 3.3, 5], [-20.3, 3.3, 5.5], { sag: 0.02, thickness: 0.015 });
  b.cable([-20.3, 3.3, 10.5], [-20.3, 3.3, 11], { sag: 0.02, thickness: 0.015 });
  b.prop('bush', -26.6, 0, 5.6, 80);
  gd(b, 'sand_drift', -27.6, -3, [1.2, 7], { opacity: 0.7 });
  gd(b, 'tyre_marks', -28, 0, [4, 1.8], { opacity: 0.4 });
  gd(b, 'sand_drift', -22, 6, [6, 1.4], { opacity: 0.7 });
  gd(b, 'crack', -21, -10, [2.4, 2.4], { rot: 15, opacity: 0.4 });
}

// --------------------------------------------------------------- workshop ---
/** The blank block between the square approach and the street, with its porch. */
function workshop(b, east) {
  const tint = east ? OCHRE : SAGE;
  const shut = east ? P_RED : P_BROWN;
  b.box([-29.5, 0, 11], [-15, 6.6, 17], 'plaster', { tint, kind: 'wall' });
  lid(b, -29.5, 11, -15, 17, 6.6, STONE_PALE);
  b.box([-26, 0, 8.5], [-22, 3, 11], 'plaster', { tint: east ? WHITE : CREAM, kind: 'wall' });
  lid(b, -26, 8.5, -22, 11, 3, STONE_PALE);
  // Braces across the passage to the yard wall.
  b.box([-32, 3.4, 12.3], [-29.5, 3.9, 12.8], 'sandstone', { tint: STONE_DARK, kind: 'wall' });
  b.box([-32, 3.4, 15.4], [-29.5, 3.9, 15.9], 'sandstone', { tint: STONE_DARK, kind: 'wall' });
  facade(b, 'n', 11, [
    ['bw', -27.8, 1.05, shut], ['bd', -19.6, shut], ['bw', -17, 1.05, shut],
    ['bw', -27.6, 4.3, shut], ['bw', -24, 4.3, shut], ['bw', -20.4, 4.3, shut], ['bw', -16.8, 4.3, shut],
    ['band', -29.5, -15, 3.3, 0.14, STONE_PALE], ['band', -22, -20.5, 0, 0.45], ['band', -18.7, -15, 0, 0.45],
    ['beams', -28.8, -15.7, 6.15, 8], ['stain', -22.4, 5.6, 0.9, 1.8], ['lamp', -18.5, 2.25],
    ['aw', -19.6, 2.95, east ? 'blue' : 'canvas'], ['crack', -16, 2.4, 1.3, 20], ['stain', -28.6, 5.5, 0.8, 1.9], ['patch', -17.2, 3, 1.4, 0.7, 0xa9a08c],
  ]);
  facade(b, 'n', 8.5, [['bd', -24, east ? P_BLUE : P_TEAL, 1.4], ['aw', -24, 2.85, east ? 'red' : 'blue'], ['text', -24, 2.42, 1.3, east ? 'TYRES' : 'KILN', INK, 0.7]]);
  facade(b, 'e', -22, [['bw', 9.75, 1.1, shut, 0.8, 1]]);
  facade(b, 'w', -29.5, [['bw', 14, 4.3, shut], ['band', 11, 17, 3.3, 0.14, STONE_PALE], ['grime', 14, 6], ['pipe', 14, 0.5], ['graf', 13.4, 1.5, 1.5]]);
  const big = east ? 'metal_corrugated' : 'wood_planks';
  facade(b, 's', 17, [
    ['bd', -25.4, east ? 0x77827f : P_BROWN, 3, 2.8, big], ['bd', -20.6, shut], ['bw', -17.4, 1.05, shut],
    ['bw', -27.8, 4.3, shut], ['bw', -24.4, 4.3, shut], ['bw', -21, 4.3, shut], ['bw', -17.4, 4.3, shut],
    ['band', -29.5, -15, 3.35, 0.14, STONE_PALE], ['band', -29.5, -27.1, 0, 0.45], ['band', -19.7, -15, 0, 0.45],
    ['sign', -25.4, 3.6, 3.2, east ? 'GARAGE' : 'POTTERY', shut], ['lamp', -22.9, 2.3], ['aw', -20.6, 2.95, east ? 'canvas' : 'olive'],
    ['stain', -19, 5.6, 0.9, 1.9], ['stain', -29.08, 5.5, 0.7, 1.7], ['beams', -28.8, -15.7, 6.15, 8],
    ['poster', -22.4, 1.6, east ? 'OIL CHANGE' : 'JARS AND TILE'], ['poster', -18.6, 1.55, east ? 'PARTS WANTED' : 'KILN FIRED'],
  ]);
  b.prop('water_tank', -27, 6.72, 13);
  b.prop('ac_unit', -17, 6.72, 16.4, 180);
  b.prop('antenna', -21, 6.72, 14, 80);
  b.prop(east ? 'tyre_stack' : 'barrel', -30.9, 0, 13.4, 0, east ? {} : { variant: 'rust' });
  b.prop(east ? 'barrel' : 'crate_wood_s', -31.2, 0, 8.2, 0, east ? { variant: 'red' } : {});
  gd(b, 'sand_drift', -30.7, 12, [1.6, 6], { opacity: 0.8 });
}

// ------------------------------------------------------ market back-rooms ---
/** Side hall: square door, loading door on the street, door to the middle hall. */
function sideHall(b, east) {
  const tint = east ? 0xb7bdac : WHITE;
  const shut = east ? P_OCHRE : P_BLUE;
  b.room([-15, 11], [-5, 17], {
    y: 0, height: 3.2, thickness: 0.25, wall: 'plaster', wallTint: tint, sides: 'nse',
    floor: 'concrete', floorTint: 1, ceiling: 'concrete', ceilingTint: 2, ceilingThickness: 0.25,
    openings: {
      n: [{ at: 4, width: 1.6, head: 2.3 }, { at: 7.6, width: 1.4, sill: 0.45, head: 1.85 }],
      s: [{ at: 7.2, width: 1.8, head: 2.4 }],
      e: [{ at: 2.2, width: 1.2 }],
    },
  });
  b.box([-5.25, 3.45, 11], [-5, 4.25, 15.5], 'plaster', { tint, kind: 'wall' });
  b.trim([-15, 3.45, 10.94], [-5.25, 3.55, 17.06], 'sandstone', { tint: STONE_PALE });
  // The market roofs are no vantage point over the square: a clip lid, above a jump from the ruin's
  // wall tops (4.4 m) next door (tests/shared-reach).
  b.clip([-15, 3.45, 11], [-5, 5.6, 17]);
  b.light([-10, 2.85, 14], { color: 0xf2ecd8, intensity: 40, range: 10, fixture: 'tube', flicker: 0.12 });
  facade(b, 'n', 11, [
    ['sh', -7.4, 0.45, 1.4, shut, 1.4],
    ['aw', -11, 3.05, east ? 'olive' : 'canvas'], ['text', -11, 2.55, 1.5, east ? 'HALL 3' : 'HALL 1', INK, 0.7],
    ['lamp', -9.6, 2.3, 0.6], ['stain', -13.4, 2.3, 0.8, 1.6], ['poster', -5.45, 1.6, east ? 'SCALES TESTED' : 'NO CREDIT'],
    ['aw', -7.4, 3.05, east ? 'red' : 'blue'], ['crack', -13.6, 1.2, 1.1, 40],
  ]);
  facade(b, 's', 17, [
    ['text', -7.8, 2.72, 1.4, east ? 'BAY 3' : 'BAY 1', INK, 0.7],
    ['lamp', -9.3, 2.3, 0.6], ['stain', -12.6, 2.3, 0.9, 1.6], ['pipe', -12.2, 0.5], ['graf', -13.6, 1.4, 1.5],
  ]);
  skirt(b, -15, 11, -5, 17, { n: [[-11, 1.6]], s: [[-7.8, 1.8]], e: [[11, 0.3], [13.2, 1.2]] }, 'nse');
  facade(b, 'e', -15, [['text', 15.9, 2.3, 1.4, east ? 'HALL 3' : 'HALL 1', INK, 0.55], ['poster', 12, 1.6, east ? 'STACK NO HIGHER' : 'KEEP AISLE CLEAR']]);
  facade(b, 's', 11.25, [['crack', -13.6, 1.9, 1.2, 25], ['stain', -8.8, 2.7, 0.7, 0.9]]);
  facade(b, 'n', 16.75, [['poster', -13, 1.6, east ? 'TALLY BY NOON' : 'SIGN FOR SACKS']]);
  // Stock: racking on the blind wall, pallets as cover across the room.
  b.prop('shelf_rack', -14.4, 0.08, 14, 90);
  b.prop('pallet_stack', -11.2, 0.08, 15.9);
  b.prop('crate_wood_m', -12.6, 0.08, 16);
  b.prop('crate_wood_l', -6.8, 0.08, 12.2);
  b.prop(east ? 'cardboard_boxes' : 'sack_pile', -9.6, 0.08, 12);
  b.prop('barrel', -5.75, 0.08, 16.3, 0, { variant: east ? 'blue' : 'red' });
  gd(b, 'oil_stain', -9.4, 14.6, [1.4, 1.1], { y: 0.08, opacity: 0.5 });
  gd(b, 'hazard_stripes', -7.8, 16.4, [1.8, 0.5], { y: 0.08, opacity: 0.55 });
}

// --------------------------------------------------------------- courtyard ---
/** Walled courtyard south of the street: gate on the street, door from the yard, breach into the ruin. */
function court(b, east) {
  const stone = east ? STONE_DARK : STONE;
  b.wall([-32, 25.5], [-9.5, 25.5], { height: 2.9, thickness: 0.5, surface: 'sandstone', tint: stone, openings: [{ at: 10, width: 3.2, head: 2.9, frame: '' }] });
  b.box([-24.15, 0, 25.15], [-23.55, 3.4, 25.85], 'sandstone', { tint: STONE, kind: 'wall' });
  b.box([-20.45, 0, 25.15], [-19.85, 3.4, 25.85], 'sandstone', { tint: STONE, kind: 'wall' });
  b.trim([-24.2, 3.4, 25.1], [-23.5, 3.5, 25.9], 'sandstone', { tint: STONE_PALE });
  b.trim([-20.5, 3.4, 25.1], [-19.8, 3.5, 25.9], 'sandstone', { tint: STONE_PALE });
  b.trim([-32, 2.9, 25.2], [-24.15, 3, 25.8], 'sandstone', { tint: STONE_PALE });
  b.trim([-19.85, 2.9, 25.2], [-9.5, 3, 25.8], 'sandstone', { tint: STONE_PALE });
  b.floor([-31.98, 25.77], [-9.52, 34.98], 0.03, 'tile', { thickness: 0.03, tint: east ? 0x8f9391 : 0xa1988a });
  // Buttresses on the town wall.
  for (const x of [-27.5, -21.5, -15.5]) b.box([x - 0.3, 0, 34.65], [x + 0.3, 3.6, 35], 'sandstone', { tint: STONE_DARK, kind: 'wall' });
  facade(b, 's', 25.75, [
    ['grime', -28, 6], ['grime', -15, 8], ['stain', -27, 1.9, 0.9, 1.8], ['poster', -17.6, 1.5, east ? 'SPARES BOUGHT' : 'INDIGO MADDER'],
  ]);
  facade(b, 'n', 25.25, [
    ['text', -28.2, 2.1, 2, east ? 'MOTOR COURT' : 'DYERS COURT', INK, 0.65], ['grime', -28, 7, 0.9], ['grime', -14.6, 9, 0.9],
    ['poster', -25.2, 1.5, east ? 'MECHANIC IN' : 'CLOTH DYED'], ['stain', -13, 1.9, 1, 1.8], ['graf', -16.4, 1.3, 1.7], ['crack', -11.6, 1.6, 1.3, 20],
  ]);
  facade(b, 'n', 35, [['stain', -29.6, 3.8, 1.2, 3], ['stain', -18.4, 4, 1, 2.6], ['grime', -24.5, 5.4, 1], ['grime', -12.5, 5.4, 1], ['crack', -24.4, 2.4, 1.8, 10]]);
  facade(b, 'e', -32, [['lamp', 28.4, 2.3], ['stain', 33, 3.6, 1, 2.4], ['grime', 33, 3.4]]);
  // West: the dyers (vats, lines of cloth, a cistern). East: the motor court.
  if (east) {
    b.prop('pickup', -15.2, 0.03, 30.4, 90, { variant: 'white' });
    b.prop('tyre_stack', -26, 0.03, 31.6);
    b.prop('tyre_stack', -25.1, 0.03, 31.8);
    b.prop('barrel', -25.6, 0.03, 32.6, 0, { variant: 'rust' });
    b.prop('generator', -30.4, 0.03, 33.6, 0);
    b.prop('cable_spool', -20.6, 0.03, 33.9);
    gd(b, 'oil_stain', -15.6, 30.3, [2.6, 1.8], { y: 0.03, opacity: 0.7 });
    gd(b, 'oil_stain', -24.6, 30.4, [1.6, 1.3], { y: 0.03, opacity: 0.6 });
    gd(b, 'tyre_marks', -16, 27.6, [6, 1.8], { y: 0.03, rot: 12, opacity: 0.5 });
  } else {
    b.prop('sedan', -15.2, 0.03, 30.4, 90, { variant: 'blue' });
    b.prop('barrel', -26, 0.03, 31.6, 0, { variant: 'blue' });
    b.prop('barrel', -25.1, 0.03, 31.8, 0, { variant: 'red' });
    b.prop('barrel', -25.6, 0.03, 32.6, 0, { variant: 'blue' });
    b.prop('water_tank', -30.4, 0.03, 33.6);
    b.prop('sack_pile', -20.6, 0.03, 34);
    gd(b, 'puddle', -29.4, 31.9, [1.8, 1.3], { y: 0.03, opacity: 0.6 });
    gd(b, 'oil_stain', -25.4, 30.6, [1.8, 1.5], { y: 0.03, color: 0x3b4a6b, opacity: 0.5 });
    gd(b, 'water_stain', -22, 31, [2.4, 2], { y: 0.03, opacity: 0.4 });
  }
  planter(b, -19.6, 28.4, 2, 2, 0.8);
  // Drying lines on posts.
  for (const [x, z] of [[-28.4, 28.2], [-23.4, 28.2], [-13.6, 33.4], [-18.6, 33.4]]) b.trim([x - 0.05, 0.03, z - 0.05], [x + 0.05, 2.95, z + 0.05], 'wood_planks', { tint: 3 });
  b.prop('clothesline', -25.9, 2.9, 28.2, 0);
  b.prop('clothesline', -16.1, 2.9, 33.4, 0);
  b.prop('bench', -11.4, 0.03, 34.5, 0);
  b.prop('crate_wood_m', -10.4, 0.03, 26.6);
  b.prop(east ? 'pallet_stack' : 'crate_wood_m', -31.3, 0.03, 26.6);
  b.prop('bush', -31.2, 0.03, 34.3, 250);
  b.prop('bush', -12.9, 0.03, 26.5, 100);
  gd(b, 'sand_drift', -21, 34.2, [12, 1.4], { y: 0.03, opacity: 0.8 });
  gd(b, 'sand_drift', -22, 26.5, [3.4, 1.4], { y: 0.03, opacity: 0.8 });
  gd(b, 'crack', -13.5, 28, [2.4, 2.4], { y: 0.03, rot: 35, opacity: 0.5 });
  gd(b, 'drain', -17.5, 31.6, [0.6, 0.4], { y: 0.03 });
}

// -------------------------------------------------------------------- ruin ---
/** West half of the house that has slumped into the street. */
function ruinHalf(b, east) {
  const S = 'sandstone';
  const o = { tint: STONE_DARK, kind: 'wall' };
  const brick = { tint: 0x96664f, kind: 'wall' };
  // West wall: corner pier, doorway that kept its lintel, a stepped length, the breach, the back corner.
  b.box([-9.5, 0, 19.4], [-9, 5, 23], S, o);
  b.box([-9.5, 5, 19.4], [-9, 5.7, 21.2], S, o);
  b.box([-9.5, 2.5, 23], [-9, 3.6, 25.25], S, o);
  b.box([-9.5, 0, 25.25], [-9, 4.4, 27.4], S, o);
  b.box([-9.5, 0, 27.4], [-9, 2.9, 29], S, o);
  b.box([-9.5, 0, 29], [-9, 0.4, 31.5], S, o);
  b.box([-9.5, 0, 31.5], [-9, 2.3, 32.5], S, o);
  b.box([-9.5, 0, 32.5], [-9, 3.8, 35], S, o);
  // Street front: tall corner stepping down to a chest-high stub, a gap, the centre fragment.
  b.box([-9, 0, 19.4], [-6.8, 5, 19.9], S, o);
  b.box([-9, 5, 19.4], [-8, 5.7, 19.9], S, o);
  b.box([-6.8, 0, 19.4], [-5.9, 2.6, 19.9], S, o);
  b.box([-5.9, 0, 19.4], [-4.6, 1.2, 19.9], S, o);
  b.box([-1.8, 0, 19.4], [0, 2.8, 19.9], S, o);
  b.box([-1.1, 2.8, 19.4], [0, 3.5, 19.9], S, o);
  // The tall corner is no perch: from the stepped wall and the surviving slab a jump reaches its 5 m
  // tops, and from there the town's roofs (tests/shared-reach).
  b.clip([-9.5, 5, 21.2], [-9, 6.2, 23]);
  b.clip([-8, 5, 19.4], [-6.8, 6.2, 19.9]);
  // Cross wall between the front room and the back, and the wall under the surviving slab.
  b.box([-9, 0, 25.25], [-6.2, 3.4, 25.75], 'brick', brick);
  b.box([-9, 3.4, 25.25], [-7.6, 4, 25.75], 'brick', brick);
  b.box([-3.75, 0, 25.25], [0, 2.9, 25.75], 'brick', brick);
  b.box([-3.75, 0, 25.75], [-3.35, 2.9, 30.25], 'brick', brick);
  b.box([-3.75, SH, 25.25], [-1.2, SH + 1.1, 25.75], 'brick', brick);
  // Fallen floor as a stair of slabs up to what is left of the upper storey.
  b.stairs({ at: [-7.75, 0, 28], dir: '+x', rise: SH, run: 4, width: 1.8, steps: 10, surface: 'concrete', tint: 2 });
  // Fallen masonry (drawn only) and the piles that are real cover.
  b.prop('rubble_pile', -7.2, 0.03, 21.6, 0);
  b.prop('rubble_pile', -3.4, 0, 32.8, 90);
  // Fallen wall panel inside the breach: you step in and turn, you do not look through.
  b.box([-7.9, 0, 29.4], [-7.4, 2.1, 32.6], S, o);
  b.box([-7.9, 2.1, 29.4], [-7.4, 2.6, 30.6], S, o);
  b.prop('rubble_pile', -5.8, 0, 31.3, 0);
  b.trim([-5.2, 0.03, 23.4], [-3.1, 0.3, 23.75], 'wood_planks', { tint: 3 });
  b.trim([-8.4, 0, 33.2], [-6.2, 0.22, 33.5], 'wood_planks', { tint: 3 });
  b.trim([-2.9, 0.03, 20.6], [-2.2, 0.4, 21.5], S, { tint: STONE });
  b.trim([-8.3, 0.03, 24], [-7.5, 0.33, 24.7], S, { tint: STONE_DARK });
  b.trim([-5.3, 0, 26.2], [-4.5, 0.36, 26.9], 'brick', { tint: 0x96664f });
  b.prop(east ? 'barrel' : 'crate_wood_s', -2.6, 0.03, 24.7, 0, east ? { variant: 'rust' } : {});
  for (const [x0, z0, w, d, h] of [[-6.1, 23.9, 0.5, 0.4, 0.28], [-4.2, 21.2, 0.35, 0.5, 0.2], [-8.6, 28.2, 0.4, 0.4, 0.3], [-2.2, 33.6, 0.6, 0.45, 0.32], [-5.2, 34.2, 0.45, 0.35, 0.22], [-6.9, 26.4, 0.5, 0.3, 0.18]]) {
    b.trim([x0, 0, z0], [x0 + w, h, z0 + d], S, { tint: w > 0.45 ? STONE : STONE_DARK });
  }
  b.prop('bush', -8.2, 0, 34.2, 160);
  b.prop('bush', -2.4, 0, 34.3, 20);
  facade(b, 'n', 19.4, [['graf', -7.9, 1.5, 1.6], ['crack', -7.6, 3.4, 1.6, 20], ['stain', -8.3, 3.2, 0.8, 2.6], ['text', -0.9, 1.7, 1.3, east ? 'KEEP OUT' : 'UNSAFE', P_RED, 0.75]]);
  facade(b, 's', 19.9, [['crack', -7.8, 2.6, 1.8, 70], ['patch', -8, 1.4, 1.2, 0.9, 0x9b8463]]);
  facade(b, 'w', -9.5, [['crack', 21, 2.8, 1.8, 40], ['stain', 26.4, 3, 1, 2.6], ['grime', 26.5, 3.4], ['poster', 22, 1.6, east ? 'DANGER RUIN' : 'CONDEMNED']]);
  facade(b, 'e', -9, [['crack', 26.4, 2.2, 1.6, 10], ['graf', 33.6, 1.4, 1.5]]);
  facade(b, 's', 25.75, [['crack', -7.6, 1.8, 1.4, 80], ['stain', -2, 1.8, 1, 2]]);
  gd(b, 'scorch', -4.6, 22.6, [2.6, 2.6], { y: 0.03, opacity: 0.6 });
  gd(b, 'crack', -6.4, 22.4, [2.6, 2.6], { y: 0.03, rot: 25, opacity: 0.6 });
  gd(b, 'sand_drift', -5.5, 20.5, [5, 1.2], { y: 0.03, opacity: 0.8 });
  gd(b, 'sand_drift', -6, 33.8, [5, 1.6], { opacity: 0.8 });
  gd(b, 'scorch', -2, 28, [2, 2], { y: SH, opacity: 0.5 });
  gd(b, 'crack', -1.8, 27.4, [2.4, 2.4], { y: SH, rot: 60, opacity: 0.6 });
}

// ------------------------------------------------------------------ square ---
/** West half of the market: every piece of cover here has a twin on the east side. */
function squareHalf(b, east) {
  const y = 0.03;
  // The square is open ground (playtest: "too congested"): stalls stand at
  // its edges, the middle is crossed under fire with a planter, a car and a
  // bench as the only cover.
  b.prop('market_stall', -8.4, y, -11.9, 180, { variant: east ? 'blue' : 'red' });
  b.prop('market_stall', -13.6, y, 9.4, 0, { variant: east ? 'olive' : 'blue' });
  b.prop(east ? 'sedan' : 'pickup', -6.6, y, 8.6, 90, { variant: east ? 'white' : 'green' });
  planter(b, -13, 2.2, 2.2, 2.2);
  b.prop('bench', -3.3, y, -1, 90);
  b.prop('street_light', -12.9, y, -4.6, 180);
  b.prop('street_light', -14.6, y, 10.6, 0);
  b.prop('bush', -16.6, 0, -3.4, 30);
  b.prop('bush', -17.2, 0, -6.4, 250);
  b.prop('sign_board', -16.1, 0, 10.55, 0, { text: east ? 'SOUK EAST SIDE' : 'SOUK WEST SIDE' });
  // Wires from house to house over the square.
  b.cable([-18, 5.6, -5.8], [-12.9, 6.3, -4.48], { sag: 0.5 });
  b.cable([-14.6, 6.3, 10.48], [-18, 5.5, 4.4], { sag: 0.5 });
  // Ground: the wear of a working market.
  gd(b, 'sand_drift', -13.6, -5, [2.6, 7], { y, rot: 90, opacity: 0.8 });
  gd(b, 'sand_drift', -9, 10.3, [8, 1.3], { y, opacity: 0.8 });
  gd(b, 'sand_drift', -6, -12.5, [5, 1], { y, opacity: 0.7 });
  gd(b, 'oil_stain', -6.2, 8.5, [2.2, 1.6], { y, opacity: 0.65 });
  gd(b, 'tyre_marks', -9, 6.4, [8, 1.8], { y, rot: 14, opacity: 0.45 });
  gd(b, 'crack', -11.5, -7.5, [3, 3], { y, rot: 20, opacity: 0.5 });
  gd(b, 'crack', -4.6, 4.4, [2.6, 2.6], { y, rot: 75, opacity: 0.5 });
  gd(b, 'water_stain', -9.2, -0.6, [3, 1.6], { y, opacity: 0.35 });
  gd(b, 'patch', -5.5, -6.5, [2.4, 1.8], { y, color: 0xa39d90, opacity: 0.6 });
  gd(b, 'drain', -12.6, 6.2, [0.6, 0.4], { y });
}

// ------------------------------------------------------------------ street ---
function streetHalf(b, east) {
  const y = 0.03;
  // Delivery truck on the kerb by the loading door: with the ruin it breaks the street line.
  b.prop('cargo_truck', -15.7, y, 18.3, 90, { variant: east ? 'blue' : 'white' });
  b.prop('sandbag_wall', -30.6, y, 19.2, 90);
  b.prop('power_pole', -30.6, y, 24.75);
  b.prop('power_pole', -11.6, y, 24.75, 0);
  b.prop('street_light', -22, y, 17.3, 180);
  b.cable([-33.3, 8.2, 15.6], [-30.6, 8.2, 24.75], { sag: 0.7 });
  b.cable([-30.6, 8.2, 24.75], [-11.6, 8.2, 24.75], { sag: 1.3 });
  b.cable([-30.6, 7.9, 24.75], [-29.5, 6.3, 17], { sag: 0.4, thickness: 0.02 });
  b.cable([-11.6, 7.9, 24.75], [-15, 6.3, 17], { sag: 0.5, thickness: 0.02 });
  b.cable([-11.6, 8.2, 24.75], [-9.25, 5.6, 20.3], { sag: 0.5, thickness: 0.02 });
  gd(b, 'road_dash', -21, 21, [21, 0.16], { y, color: CHALK, opacity: 0.4 });
  gd(b, 'tyre_marks', -24, 20.2, [12, 2], { y, rot: -4, opacity: 0.55 });
  gd(b, 'tyre_marks', -14, 22.2, [7, 1.9], { y, rot: 8, opacity: 0.45 });
  gd(b, 'oil_stain', -17.6, 19.9, [2, 1.5], { y, opacity: 0.7 });
  gd(b, 'manhole', -24.6, 21.6, [0.8, 0.8], { y });
  gd(b, 'crack', -19, 23, [3, 3], { y, rot: 50, opacity: 0.55 });
  gd(b, 'crack', -28, 19.4, [2.4, 2.4], { y, rot: 10, opacity: 0.5 });
  gd(b, 'sand_drift', -21, 24.5, [16, 1.1], { y, opacity: 0.85 });
  gd(b, 'sand_drift', -24, 17.5, [5, 1], { y, opacity: 0.8 });
  gd(b, 'patch', -14.6, 21.2, [3, 2], { y, color: 0x38393a, opacity: 0.6 });
  gd(b, 'arrow', -29.6, 21, [1.8, 0.8], { y, rot: east ? 180 : 0, color: CHALK, opacity: 0.35 });
}

// ------------------------------------------------------------------ centre ---
function centre(b) {
  // Old inn front that closes the well court to the north.
  b.box([-6, 0, -35], [6, 5.4, -29.5], 'sandstone', { tint: STONE, kind: 'wall' });
  b.box([-2.6, 5.4, -35], [2.6, 7.6, -31], 'sandstone', { tint: STONE, kind: 'wall' });
  lid(b, -6, -35, 6, -29.5, 5.4, STONE_PALE);
  lid(b, -2.6, -35, 2.6, -31, 7.6, STONE_PALE);
  facade(b, 's', -29.5, [
    ['bd', 0, P_BROWN, 2.1, 2.7], ['bw', -3.7, 1.05, P_GREEN], ['bw', 3.7, 1.05, P_GREEN],
    ['bw', -3.7, 3.55, P_GREEN, 1.1, 1.2], ['bw', 3.7, 3.55, P_GREEN, 1.1, 1.2],
    ['sign', 0, 3.15, 3.6, 'CARAVAN INN', P_BROWN], ['lamp', -1.6, 2.3, 0.5], ['lamp', 1.6, 2.3, 0.5],
    ['band', -6, -1.3, 0, 0.5], ['band', 1.3, 6, 0, 0.5], ['beams', -5.3, 5.3, 4.95, 9],
    ['stain', -5, 4.3, 0.8, 1.8], ['stain', 2.4, 4.4, 0.9, 1.6], ['crack', 4.9, 2.2, 1.4, 30],
  ]);
  facade(b, 's', -31, [['bw', 0, 5.85, P_GREEN, 1.4, 1.2]]);
  b.prop('antenna', 1.6, 7.72, -33, 0);
  // Well tower in the mouth of the arch street: it cuts the alley line east-west.
  b.box([-1.5, 0, -26], [1.5, 5.8, -23], 'sandstone', { tint: STONE_DARK, kind: 'wall' });
  b.box([-1.05, 5.8, -25.55], [1.05, 6.7, -23.45], 'sandstone', { tint: STONE, kind: 'wall' });
  lid(b, -1.5, -26, 1.5, -23, 5.8, STONE_PALE);
  lid(b, -1.05, -25.55, 1.05, -23.45, 6.7, STONE_PALE);
  facade(b, 's', -23, [['bd', 0, P_TEAL, 1, 2], ['text', 0, 2.5, 1.3, 'WELL NO 3', INK, 0.7], ['bw', 0, 4, P_TEAL, 0.7, 0.9], ['stain', 0.9, 2.6, 0.7, 2.4]]);
  facade(b, 'n', -26, [['bw', 0, 4, P_TEAL, 0.7, 0.9], ['crack', -0.6, 2, 1.4, 15], ['grime', 0, 3]]);
  facade(b, 'w', -1.5, [['rust', -24.5, 2.6], ['stain', -25.3, 3.4, 0.6, 2.2]]);
  facade(b, 'e', 1.5, [['bw', -24.5, 4, P_TEAL, 0.7, 0.9], ['poster', -24.5, 1.6, 'WATER BY THE JAR']]);
  // The well head in the court, with its beam.
  b.box([-0.75, 0, -19.25], [0.75, 0.85, -17.75], 'sandstone', { tint: STONE, kind: 'block' });
  b.trim([-0.5, 0.85, -19], [0.5, 0.9, -18], 'wood_planks', { tint: 3 });
  b.trim([-0.86, 0, -18.58], [-0.75, 2.2, -18.42], 'wood_planks', { tint: 3 });
  b.trim([0.75, 0, -18.58], [0.86, 2.2, -18.42], 'wood_planks', { tint: 3 });
  b.trim([-1, 2.2, -18.6], [1, 2.34, -18.4], 'wood_planks', { tint: 3 });
  b.prop('palm_tree', 2.7, 0, -27.6);
  b.prop('bush', -2.6, 0, -28.6, 45);
  b.prop('bench', 0, 0, -22.5, 0);
  b.prop('barrel', -2.9, 0, -15, 0, { variant: 'blue' });
  b.prop('crate_wood_m', 2.8, 0, -15.1);
  b.prop('sack_pile', 2.7, 0, -20.4, 90);
  b.light([0, 3.2, -13.5], { color: 0xffcf8f, intensity: 22, range: 7, fixture: 'lantern' });
  facade(b, 'n', -14, [['text', 0, 4.2, 2.4, 'NORTH ARCH', INK, 0.6]]);
  facade(b, 's', -13, [['text', 0, 4.2, 2.6, 'WELL COURT', INK, 0.6], ['stain', -2.9, 2.6, 0.7, 2.6], ['stain', 2.9, 2.8, 0.7, 2.4]]);
  b.cable([-3.5, 5.7, -17.5], [3.5, 5.7, -17.5], { sag: 0.6 });
  b.cable([-1.5, 5.6, -24.5], [-6, 6.2, -27], { sag: 0.4 });
  gd(b, 'sand_drift', 0, -28.9, [9, 1.2], { opacity: 0.8 });
  gd(b, 'water_stain', 0.4, -17.2, [2.4, 1.6], { opacity: 0.45 });
  gd(b, 'crack', -1.6, -21, [2.2, 2.2], { rot: 30, opacity: 0.45 });

  // Middle hall of the market back-rooms (taller roof), open to the square, two doors on the street.
  b.room([-5, 11], [5, 15.5], {
    y: 0, height: 4, thickness: 0.25, wall: 'plaster', wallTint: OCHRE, sides: 'ns',
    floor: 'concrete', floorTint: 1, ceiling: 'concrete', ceilingTint: 2, ceilingThickness: 0.25,
    openings: { n: [{ at: 5, width: 2.6, head: 2.8 }], s: [{ at: 1.7, width: 1.4 }, { at: 8.3, width: 1.4 }] },
  });
  b.trim([-5.31, 4.25, 10.94], [5.31, 4.36, 15.56], 'sandstone', { tint: STONE_PALE });
  b.clip([-5, 4.25, 11], [5, 5.6, 15.5]); // a lid, like the side halls'
  b.light([0, 3.55, 13.2], { color: 0xffd08a, intensity: 46, range: 11, fixture: 'lantern' });
  facade(b, 'n', 11, [
    ['sign', 0, 3.1, 3.4, 'MARKET HALL', P_BROWN],
    ['lamp', -2, 2.3, 0.6], ['lamp', 2, 2.3, 0.6], ['poster', -3.6, 1.6, 'WEIGH IN HERE'], ['poster', 3.4, 1.6, 'TRADERS ONLY'],
  ]);
  facade(b, 's', 15.5, [['text', 0, 2.6, 2.2, 'DELIVERIES', INK, 0.7], ['stain', 0.6, 3, 1, 1.8], ['lamp', 0, 2.9, 0.5]]);
  skirt(b, -4.95, 11, 4.95, 15.5, { n: [[0, 2.6]], s: [[-3.3, 1.4], [3.3, 1.4]] }, 'ns');
  facade(b, 'n', 15.25, [['text', 0, 2.9, 1.8, 'WEIGH HOUSE', INK, 0.55], ['poster', -1.6, 1.6, 'FAIR MEASURE'], ['poster', 1.4, 1.6, 'MARKET DUES']]);
  b.prop('table', -2.6, 0.08, 12.3);
  b.prop('table', 2.4, 0.08, 14.1, 0);
  b.prop('sack_pile', 0, 0.08, 14.6);
  b.prop('crate_wood_s', 4.2, 0.08, 11.9);
  b.prop('pallet', -4, 0, 16.3);
  b.prop('barrel', 4.3, 0, 16.4, 0, { variant: 'olive' });
  gd(b, 'hazard_stripes', 0, 16.2, [4, 0.5], { opacity: 0.4 });

  // Ruin: what is left of the upper floor, the stub that splits the front room, the fallen gable.
  b.box([-3.75, SH - 0.3, 25.25], [3.75, SH, 30.25], 'concrete', { tint: 2, kind: 'floor' });
  b.box([-0.25, 0, 22.2], [0.25, 2.4, 25.25], 'sandstone', { tint: STONE_DARK, kind: 'wall' });
  b.box([-0.25, 2.4, 23.6], [0.25, 2.9, 25.25], 'sandstone', { tint: STONE_DARK, kind: 'wall' });
  b.box([-0.7, 0, 30.25], [0.7, 2.3, 32.8], 'sandstone', { tint: STONE, kind: 'wall' });
  b.box([-0.7, 2.3, 30.25], [0.7, 2.7, 31.4], 'sandstone', { tint: STONE, kind: 'wall' });
  b.prop('dead_tree', 5.2, 0, 33.6);
  b.prop('rubble_pile', 0, 0.03, 21, 0);

  // The square: fountain, the centre stall and the planter that break the long axes.
  const y = 0.03;
  b.prop('fountain', 0, y, -1);
  b.prop('market_stall', 0, y, -8.6, 180, { variant: 'canvas' });
  b.prop('crate_wood_m', -1.9, y, -8.5);
  b.prop('sack_pile', 2, y, -8.4, 90);
  planter(b, 0, 6.2, 2.6, 1.8);
  // The square's water point: two tanks either side of the fountain. The opened-up square gave a
  // gate-to-gate diagonal; they cut it (and its mirror) and give the middle cover at head height.
  for (const sx of [-1, 1]) b.prop('water_tank', sx * 7.3, y, -0.7);
  gd(b, 'water_stain', 0, -1, [5.2, 5.2], { y, opacity: 0.3 });
  gd(b, 'sand_drift', 0.6, 1.6, [4, 1.2], { y, opacity: 0.7 });
  gd(b, 'crack', 2.6, -5, [2.8, 2.8], { y, rot: 110, opacity: 0.5 });
  gd(b, 'manhole', 4.4, 2.6, [0.8, 0.8], { y });
  gd(b, 'sand_drift', 0, -12.6, [4.6, 0.9], { y, opacity: 0.8 });
}

// ------------------------------------------------------------------ spawns ---
function teamSpawns(b) {
  const E = -90;
  // Most face the yard wall and its doors; one that would stare into a truck or the wall at arm's
  // length faces its nearest door instead (tests/map-spawn-facing).
  // DS288 pacing: every spawn stands 0.5 m further in — the yard wall, its stores and the
  // 5 m facing view (tests/map-spawn-facing) allow no more without leaving the screened yard.
  b.spawn('alpha', -40, 0.03, -8.5, E);
  b.spawn('alpha', -37.7, 0.03, -5.5, E);
  b.spawn('alpha', -40.5, 0.03, -3, E);
  b.spawn('alpha', -40.5, 0.03, 3.5, E);
  b.spawn('alpha', -38.3, 0.03, 6.2, -30);
  b.spawn('alpha', -40, 0.03, 9.2, -120); // faces the yard wall's doorway, not the truck's tail (tests/map-spawn-facing)
  b.spawn('alpha', -39, 0, -15.5, -50);
  b.spawn('alpha', -35.5, 0, -17.5, -45);
  b.spawn('alpha', -39, 0, 15, E);
  b.spawn('alpha', -40, 0, 27.5, E);
}

function ffaSpawns(b) {
  const pts = [
    [-40.5, 0.03, -8.5, -90], [40.5, 0.03, 8.5, -20], [-39.5, 0, 15, -90], [39.5, 0, -15.5, 50],
    [-30.7, 0, -27.5, -90], [30.7, 0, -27.5, 90], [-24, 0.08, -23, 180], [24, 0.08, -16, 90],
    [-9, 0.08, -17, 180], [9, SH, -16, 180], [0, 0, -28, -140], [-22, 0.08, 1, -65],
    [22, SH, -3, 90], [-11, 0.03, 6.4, 0], [12.5, 0.03, -7.5, 160], [-11, 0.08, 14.5, -90],
    [11, 0.08, 14.5, 90], [-30, 0.03, 21.6, -90], [28, 0.03, 20, 90], [-27, 0.03, 29.8, -90],
    [27, 0.03, 29.8, 90], [0, 0, 34, 50],
  ];
  for (const [x, y, z, yaw] of pts) b.spawn('ffa', x, y, z, yaw);
}

// ------------------------------------------------------------------- zones ---
function zones(b) {
  b.zone('yard_w', 'WEST YARD', [-43, -35], [-32.25, 35]);
  b.zone('yard_e', 'EAST YARD', [32.25, -35], [43, 35]);
  b.zone('alley_w', 'WEST ALLEY', [-32.25, -35], [-14.5, -13]);
  b.zone('alley_e', 'EAST ALLEY', [14.5, -35], [32.25, -13]);
  b.zone('house_w', 'TEA HOUSE', [-14.5, -35], [-3.5, -13]);
  b.zone('house_e', 'COFFEE HOUSE', [3.5, -35], [14.5, -13]);
  b.zone('well', 'WELL COURT', [-3.5, -35], [3.5, -13]);
  b.zone('gate_w', 'WEST GATE', [-32.25, -13], [-18, 11]);
  b.zone('gate_e', 'EAST GATE', [18, -13], [32.25, 11]);
  b.zone('square', 'MARKET SQUARE', [-18, -13], [18, 11]);
  b.zone('works_w', 'POTTERY', [-32.25, 11], [-15, 17]);
  b.zone('works_e', 'GARAGE', [15, 11], [32.25, 17]);
  b.zone('halls', 'BACK ROOMS', [-15, 11], [15, 17]);
  b.zone('street_w', 'WEST STREET', [-32.25, 17], [-9.5, 25.5]);
  b.zone('street_e', 'EAST STREET', [9.5, 17], [32.25, 25.5]);
  b.zone('court_w', 'DYERS COURT', [-32.25, 25.5], [-9.5, 35]);
  b.zone('court_e', 'MOTOR COURT', [9.5, 25.5], [32.25, 35]);
  b.zone('ruin', 'RUIN', [-9.5, 17], [9.5, 35]);
}
