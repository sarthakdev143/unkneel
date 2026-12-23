// Railyard: a freight yard at dusk, played east-west. Authored at final size
// (no stretch), so every coordinate below is a world coordinate. North is -Z,
// east is +X. Collision is mirrored about x = 0.
//
//   west yard          FREIGHT (north)              east yard
//   +--------+----------------------------------------------+--------+
//   | spawn  |  boxcars, flatcars, one clear sight line     | spawn  |
//   | screen |  gaps between the wagons are the crossings   | screen |
//   +--------+--------+------------------+------------------+--------+
//   | baffle |  MID: open yard, switch tower on the centre  | baffle |
//   +--------+--------+------------------+------------------+--------+
//   |        |  ENGINE HOUSE: pits, catwalks, racking       |        |
//   +--------+----------------------------------------------+--------+
//
// Alpha starts behind the west screen, Bravo behind the east one. Each screen
// door faces a solid baffle, so a spawn never looks down a lane. Wagon roofs
// that can be played are the flatcar decks at 1.42 m. Boxcar roofs and the
// shed roof are clipped to the bounds ceiling. The loads on the flatcars are
// solid as drawn (bullets and sight stop at them) and clipped for movement. The tower floor and the shed
// catwalks are at 3.2 m, each with two stairs.

import { MapBuilder } from './builder.js';
import { SOLID } from '../constants.js';

const BLURB = 'Freight yard at dusk. Wagon sight lines, a two-floor switch tower and an engine house of pits and catwalks.';

const F1 = 3.2;
const FLAT = 1.42;
const BOX_H = 2.35;
const PIT = -0.8;
const CEIL = 16;

const SCREEN_X = -38;
const INNER_X = -45.2;
const LANE_X0 = -37.75;
const LINK_X1 = -8;

const SODIUM = 0xffb060;
const CREAM = 0xe6d7b8;
const INK = 0x1c1c1c;

/** @returns {import('../types.js').MapDef} */
export function build() {
  const b = new MapBuilder({ id: 'railyard', name: 'Railyard', blurb: BLURB });
  b.bounds([-52, -1, -40], [52, CEIL, 44]);
  b.lighting({
    timeOfDay: 'dusk',
    skyMeasured: { irradiance: 2.352504099557044, median: 0.490711510181427, rgb: [2.046, 2.394, 2.843] },
    sunDir: [-0.62, 0.22, -0.75],
    sunColor: 0xff8a45,
    sunIntensity: 3.2,
    skyTurbidity: 3.4,
    skyRayleigh: 2.2,
    skyMie: 0.009,
    skyMieG: 0.84,
    // firstmin-2, the world's look: deeper shade (less sky fill), haze you can see at fighting range, a filmic grade.
    ambientIntensity: 1.15,
    // Baked fill under the engine-house roof. Outdoor samples still see the sky, so the yard stays dusk.
    interiorAmbient: 0.2,
    // The owner (firstmin-2 review): less orange, and main's haze again so the distance reads (more of it lost the
    // enemy at 40 m); still dusk, by the grade.
    // Darkened from 0xb4927a (audit next tier): the fogged harbour backdrop silhouettes against
    // the dusk sky at the horizon instead of washing into it. R-B stays a dusk haze, not orange.
    fogColor: 0x9a7860,
    fogDensity: 0.005,
    exposure: 1.16,
    // Dusk identity: contrast 1.24, purple-cool shade under an amber light split, strong glare.
    grade: { temperature: 0.28, tint: 0.03, contrast: 1.24, saturation: 0.94, splitShadow: [-0.045, -0.002, 0.05], splitLight: [0.05, 0.012, -0.042], sunGlare: 0.65, vignette: 0.34 },
    windDir: [0.35, -0.94],
    windStrength: 0.22,
    dust: 0.12,
    ambience: 'harbour',
    backdrop: 'harbour',
  });

  b.perimeter({ height: 8, thickness: 0.6, surface: 'concrete', tint: 3, y: 0 });
  floors(b);
  embankment(b);
  perimeterDress(b);
  tracks(b);
  wagonsCentre(b);
  tower(b);
  shedShell(b);
  skyline(b);
  centreDress(b);

  b.mirror('x', (mb) => {
    yardFloor(mb);
    gates(mb);
    linkWalls(mb);
    embankmentHalf(mb);
    wagonsHalf(mb);
    catwalkHalf(mb);
    spawns(mb);
    zones(mb);
    halfDress(mb);
  });

  b.zone('track_c', 'NORTH TRACK', [-8, -40], [8, -14.5]);
  b.zone('tower_c', 'SWITCH TOWER', [-8, -14.5], [8, 12.05]);
  b.zone('house_c', 'ENGINE HOUSE', [-8, 12.05], [8, 44]);
  b.siteOf('tower_c');
  b.siteOf('track_c'); // Demolition site B (Tier 2.1)
  // Stronghold hardpoints (6.11): the centre column, north track to engine house.
  b.hardpointOf('track_c').hardpointOf('tower_c').hardpointOf('house_c');

  b.light([0, 2.5, 3], { color: SODIUM, intensity: 36, range: 10, fixture: 'bulb' });
  b.light([0, 5.1, 3.2], { color: 0xffc090, intensity: 48, range: 9, fixture: 'tube' });
  b.light([0, 7.4, -32.7], { kind: 'spot', color: SODIUM, intensity: 280, range: 30, angle: 1.25, dir: [0, -0.8, 0.15], fixture: 'flood' });
  // Wide fluorescents in the engine house: a point fills the bays (ceiling, pits, catwalks)
  // and one tube aims at the roof so the ceiling is not left to the downward lights.
  b.light([0, 4.2, 18], { color: 0xe7eef8, intensity: 14, range: 16, fixture: 'tube' });
  b.light([0, 6.4, -1.45], { kind: 'spot', color: SODIUM, intensity: 90, range: 14, angle: 1.0, dir: [0, -0.55, 0.5], fixture: 'flood' });
  b.light([0, 4.05, 33], { kind: 'spot', color: 0xeef4ff, intensity: 18, range: 14, angle: 1.15, dir: [0, 1, 0], fixture: 'tube' });

  // Menu fly-through: one turn round the open yard, well above the roofs and never over the engine
  // house (its roof would fill the frame), looking in. It opens on the dusk sky across the yard,
  // passes the engine-house front, climbs over the freight lane and comes back down the east side.
  b.cinematic([
    { pos: [28, 12, 10], look: [-8, 2, -20] },
    { pos: [0, 10.5, 11.5], look: [-20, 2, -10] },
    { pos: [-28, 11, 4], look: [-6, 2, -24] },
    { pos: [-26, 13, -30], look: [10, 1.5, -26] },
    { pos: [14, 11, -32], look: [2, 3, 2] },
    { pos: [32, 9, -10], look: [2, 3, -2] },
  ]);
  return b.finish();
}

// ----------------------------------------------------------------- ground ---

/** Floor slab from the bounds floor (y = -1) up to yTop, with rectangular holes cut out. */
function cutSlab(b, x0, z0, x1, z1, yTop, surface, holes, tint) {
  let rects = [{ x0, z0, x1, z1 }];
  for (const h of holes) {
    const next = [];
    for (const r of rects) {
      const ix0 = Math.max(r.x0, h[0]);
      const iz0 = Math.max(r.z0, h[1]);
      const ix1 = Math.min(r.x1, h[2]);
      const iz1 = Math.min(r.z1, h[3]);
      if (ix1 - ix0 < 0.001 || iz1 - iz0 < 0.001) {
        next.push(r);
        continue;
      }
      if (ix0 - r.x0 > 0.001) next.push({ x0: r.x0, z0: r.z0, x1: ix0, z1: r.z1 });
      if (r.x1 - ix1 > 0.001) next.push({ x0: ix1, z0: r.z0, x1: r.x1, z1: r.z1 });
      if (iz0 - r.z0 > 0.001) next.push({ x0: ix0, z0: r.z0, x1: ix1, z1: iz0 });
      if (r.z1 - iz1 > 0.001) next.push({ x0: ix0, z0: iz1, x1: ix1, z1: r.z1 });
    }
    rects = next;
  }
  for (const r of rects) {
    b.box([r.x0, -1, r.z0], [r.x1, yTop, r.z1], surface, { kind: 'floor', tint });
  }
}

function floors(b) {
  cutSlab(b, LANE_X0, -40, -LANE_X0, -14.5, 0, 'gravel', [], 1);
  cutSlab(b, LANE_X0, -14.5, -LANE_X0, 7.5, 0, 'asphalt', [], 2);
  cutSlab(b, LANE_X0, 7.5, -LANE_X0, 12.05, 0, 'concrete', [], 0);
  const pits = [[-24, 21.5, -16, 28.5], [16, 21.5, 24, 28.5]];
  cutSlab(b, LANE_X0, 12.05, -LANE_X0, 44, 0, 'concrete', pits, 1);
  for (const [x0, z0, x1, z1] of pits) {
    b.box([x0, -1, z0], [x1, PIT, z1], 'concrete_dark', { kind: 'floor', tint: 2 });
  }
}

function yardFloor(b) {
  cutSlab(b, -52, -40, LANE_X0, 44, 0, 'asphalt', [], 3);
}

function embankment(b) {
  // Retaining wall along the north edge of the tracks, stopped at the screens.
  b.box([LANE_X0, 0, -39.5], [-LANE_X0, 4.4, -37.2], 'concrete', { kind: 'wall', tint: 2 });
  b.box([-36, 0, 43.15], [36, 7.05, 44], 'concrete', { kind: 'wall', tint: 2 });
  dressFace(b, 'x', -37.2, 1, LANE_X0, -LANE_X0, 4.4, []);
  northFence(b, LANE_X0 + 0.4, -LANE_X0 - 0.4);
  dressShedBack(b);
}

function embankmentHalf(b) {
  b.box([-52, 0, -39.5], [-38.25, 4.4, -37.2], 'concrete', { kind: 'wall', tint: 2 });
  dressFace(b, 'x', -37.2, 1, -51.6, -38.6, 4.4, []);
  northFence(b, -51.4, -38.8);
}

/** Inner faces of the boundary walls. The spawn lane looks straight at these. */
function perimeterDress(b) {
  dressFace(b, 'z', -52, 1, -36.8, 43.2, 7.2, []);
  dressFace(b, 'z', 52, -1, -36.8, 43.2, 7.2, []);
}

// ----------------------------------------------------------------- gates ---

function gates(b) {
  // Screen between the yard and the lanes. Doors sit on a different z from the
  // baffle doors, so no straight line leaves a spawn.
  b.wall([SCREEN_X, -40], [SCREEN_X, 44], {
    height: 5,
    thickness: 0.5,
    surface: 'concrete',
    tint: 1,
    topClip: 11,
    openings: [
      { at: 14, width: 3.6 },
      { at: 38, width: 3.6 },
      { at: 62, width: 3.6 },
    ],
  });
  b.wall([INNER_X, -40], [INNER_X, 44], {
    height: 4.2,
    thickness: 0.4,
    surface: 'concrete_dark',
    tint: 1,
    topClip: 11.8,
    openings: [
      { at: 7.2, width: 3.2 },
      { at: 31, width: 3.2 },
      { at: 55, width: 3.2 },
      // Beside the south screen door. The cheek in front of it keeps the two openings off one line.
      { at: 59.2, width: 2.8 },
      // South yard. Offset from every screen door, so the extra gate does not open a spawn sight line.
      { at: 70, width: 3.2 },
    ],
  });
  // Cheeks in the pocket between the two walls. Their z ranges are every line
  // from an inner door to a screen door; the gaps between cheeks are the walks.
  const cheek = { height: 3.4, thickness: 0.5, surface: 'concrete', tint: 1, topClip: 12.6 };
  for (const [z0, z1] of [
    [-31.52, -27.21],
    [-20.32, -14.24],
    [-9.12, -1.26],
    [3.57, 9.67],
    [16.37, 22.4],
    // The south gate looks toward the south screen door. This cheek cuts that diagonal.
    [24.4, 28.2],
  ]) b.wall([-41.6, z0], [-41.6, z1], cheek);
  const screenHoles = [[-27.8, -24.2], [-3.8, -0.2], [20.2, 23.8]];
  dressFace(b, 'z', -38.25, -1, -39.6, 43.6, 5, screenHoles);
  dressFace(b, 'z', -37.75, 1, -39.6, 43.6, 5, screenHoles);
  const innerHoles = [[-34.4, -31.2], [-10.6, -7.4], [13.4, 16.6], [17.8, 20.6], [28.4, 31.6]];
  dressFace(b, 'z', -45.4, -1, -39.6, 43.6, 4.2, innerHoles);
  dressFace(b, 'z', -45.0, 1, -39.6, 43.6, 4.2, innerHoles);
}

function linkWalls(b) {
  const opt = {
    height: 3.4,
    thickness: 0.4,
    surface: 'concrete',
    tint: 2,
    topClip: 12.6,
    openings: [
      // The strip beside the screen, so the alley into the engine house is a lane and not a dead end.
      { at: 0.8, width: 1.6 },
      { at: 8, width: 3.2 },
      { at: 22, width: 3.2 },
    ],
  };
  b.wall([LANE_X0, -14.3], [LINK_X1, -14.3], opt);
  b.wall([LANE_X0, 12.25], [LINK_X1, 12.25], opt);
  const linkHoles = [[-37.75, -36.15], [-31.35, -28.15], [-17.35, -14.15]];
  dressFace(b, 'x', -14.5, -1, LANE_X0 + 0.1, LINK_X1 - 0.1, 3.4, linkHoles);
  dressFace(b, 'x', -14.1, 1, LANE_X0 + 0.1, LINK_X1 - 0.1, 3.4, linkHoles);
  dressFace(b, 'x', 12.05, -1, LANE_X0 + 0.1, LINK_X1 - 0.1, 3.4, linkHoles);
  dressFace(b, 'x', 12.45, 1, LANE_X0 + 0.1, LINK_X1 - 0.1, 3.4, linkHoles);
}

// --------------------------------------------------------- visual detail ---

function segments(a0, a1, holes) {
  const cuts = holes.filter((h) => h[1] > a0 && h[0] < a1).sort((p, q) => p[0] - q[0]);
  const out = [];
  let cursor = a0;
  for (const h of cuts) {
    const h0 = Math.max(h[0], a0);
    const h1 = Math.min(h[1], a1);
    if (h0 - cursor > 0.9) out.push([cursor, h0]);
    cursor = Math.max(cursor, h1);
  }
  if (a1 - cursor > 0.9) out.push([cursor, a1]);
  return out;
}

/** Corrugated bays, a brick plinth and a concrete cap on one wall face. `dir` is the proud direction. */
function dressFace(b, axis, face, dir, a0, a1, height, holes) {
  const skin = 0.018;
  const off = 0.006;
  const extra = 0.012;
  const lo = dir > 0 ? face + off : face - off - skin;
  const hi = dir > 0 ? face + off + skin : face - off;
  const back = 0.006;
  const plo = dir > 0 ? lo + back : lo - extra;
  const phi = dir > 0 ? hi + extra : hi - back;
  const capY0 = Math.max(height - 0.2, 3.3);
  const north = Math.abs(face + 37.2) < 0.02;
  const brick0 = north ? 0.02 : 0.05;
  const brick1 = north ? 0.68 : 0.76;
  const put = (y0, y1, u0, u1, f0, f1, surface, tint) => {
    if (y1 - y0 < 0.08 || u1 - u0 < 0.12 || f1 - f0 < 0.008) return;
    if (axis === 'z') b.trim([f0, y0, u0], [f1, y1, u1], surface, { tint });
    else b.trim([u0, y0, f0], [u1, y1, f1], surface, { tint });
  };
  for (const [a, c] of segments(a0, a1, holes)) {
    put(brick0, brick1, a + 0.08, c - 0.08, lo, hi, 'brick', 1);
    const n = Math.max(1, Math.round((c - a) / 7.2));
    const step = (c - a) / n;
    for (let i = 0; i < n; i++) {
      const s0 = a + i * step;
      const s1 = a + (i + 1) * step;
      put(0.86, height - 0.38, s0 + 0.16, s1 - 0.46, lo, hi, 'metal_corrugated', i % 3 === 1 ? 4 : 0);
      put(0.04, capY0 - 0.1, s1 - 0.38, s1 - 0.1, plo, phi, 'concrete', 2);
    }
    put(0.04, capY0 - 0.1, a + 0.06, a + 0.34, plo, phi, 'concrete', 2);
    put(capY0, height + 0.04, a + 0.04, c - 0.04, plo, phi, 'concrete', 0);
    const mid = (a + c) / 2;
    const w = Math.min(4.2, (c - a) * 0.55);
    if (axis === 'z') b.decal('grime', [face, 0.42, mid], { normal: [dir, 0, 0], size: [w, 0.62], opacity: 0.38 });
    else b.decal('grime', [mid, 0.42, face], { normal: [0, 0, dir], size: [w, 0.62], opacity: 0.38 });
  }
}

function northFence(b, x0, x1) {
  if (x1 - x0 < 1) return;
  b.box([x0, 4.48, -38.55], [x1, 4.62, -38.28], 'metal_plate', { kind: 'block', tint: 1 });
  b.box([x0, 5.12, -38.5], [x1, 5.24, -38.32], 'metal_plate', { kind: 'block', tint: 2 });
  const n = Math.max(1, Math.round((x1 - x0) / 5.2));
  for (let i = 0; i <= n; i++) {
    const x = x0 + 0.3 + ((x1 - x0 - 0.6) * i) / n;
    b.box([x, 4.4, -38.64], [x + 0.14, 5.5, -38.2], 'metal_rust', { kind: 'block', tint: 1 });
  }
}

function dressShedBack(b) {
  const z0 = 43.132;
  const zSkin = 43.14;
  const zPil = 43.147;
  b.trim([-33.6, 0.05, z0], [33.6, 0.72, zSkin], 'brick', { tint: 2 });
  for (let i = 0, x = -33.6; x < 33.4; i++, x += 7.4) {
    const x1 = Math.min(33.6, x + 7.4);
    b.trim([x + 0.28, 0.84, z0], [x1 - 0.4, 6.35, zSkin], 'metal_corrugated', { tint: i % 2 === 0 ? 0 : 4 });
    b.trim([x1 - 0.34, 0.05, z0 + 0.006], [x1 - 0.08, 6.4, zPil], 'concrete', { tint: 2 });
  }
  b.trim([-35.4, 6.45, 42.82], [35.4, 7.12, 43.14], 'concrete', { tint: 1 });
}

function track(b, z, x0, x1) {
  const step = 1.2;
  const n = Math.floor((x1 - x0) / step);
  const stairs = [
    [-16.4, -35.05, -14.6, -32.45],
    [14.6, -35.05, 16.4, -32.45],
    [-14.9, -20.05, -13.1, -17.85],
    [13.1, -20.05, 14.9, -17.85],
    [-28.95, 16.7, -27.05, 19.45],
    [-16.95, 16.7, -15.05, 19.45],
    [15.05, 16.7, 16.95, 19.45],
    [27.05, 16.7, 28.95, 19.45],
  ];
  for (let i = 0; i <= n; i++) {
    const x = x0 + i * step;
    // Alternating length and height, still under the 6 cm ghost cap, so the near edge is a row of ties and not one ribbon.
    const even = i % 2 === 0;
    const y0 = even ? 0.016 : 0.022;
    const y1 = even ? 0.048 : 0.039;
    const hz = even ? 1.18 : 0.96;
    const xw = even ? 0.34 : 0.22;
    const sz0 = z - hz;
    const sz1 = z + hz;
    const x1s = x + xw;
    if (stairs.some((s) => x1s > s[0] && x < s[2] && sz1 > s[1] && sz0 < s[3])) continue;
    b.trim([x, y0, sz0], [x1s, y1, sz1], 'wood_planks', { tint: even ? 2 : 3 });
  }
  for (const gz of [-0.72, 0.72]) {
    b.trim([x0, 0.046, z + gz - 0.05], [x1, 0.054, z + gz + 0.05], 'metal_plate', { tint: 2 });
  }
  b.trim([x0 - 0.15, 0.004, z - 1.5], [x1 + 0.15, 0.016, z + 1.5], 'gravel', { tint: 2 });
}

function bufferStop(b, x, z) {
  b.box([x, 0, z - 0.5], [x + 0.26, 0.78, z - 0.24], 'painted_metal', { kind: 'block', tint: 3 });
  b.box([x, 0, z + 0.24], [x + 0.26, 0.78, z + 0.5], 'painted_metal', { kind: 'block', tint: 3 });
  b.box([x - 0.02, 0.58, z - 0.46], [x + 0.22, 0.74, z + 0.46], 'painted_metal', { kind: 'block', tint: 3 });
  b.decal('hazard_stripes', [x + 0.22, 0.66, z], { normal: [1, 0, 0], size: [0.55, 0.12], opacity: 0.8 });
}

function turnout(b, x0, z0, x1, z1) {
  const n = 6;
  for (let i = 0; i < n; i++) {
    const xa = x0 + ((x1 - x0) * i) / n;
    const xb = x0 + ((x1 - x0) * (i + 1)) / n - 0.02;
    const za = z0 + ((z1 - z0) * i) / n;
    const zb = z0 + ((z1 - z0) * (i + 1)) / n;
    b.trim([xa, 0.056, Math.min(za, zb) - 0.025], [xb, 0.059, Math.max(za, zb) + 0.025], 'metal_plate', { tint: 0 });
  }
}

function tracks(b) {
  track(b, -35.55, -35.4, 35.4);
  track(b, -30.6, -35.4, 35.4);
  track(b, -22.25, -35.4, 35.4);
  track(b, -16.55, -35.4, 35.4);
  track(b, 18, -32.2, 32.2);
  track(b, 33, -32.2, 32.2);
  turnout(b, -6, -16.55 + 1.02, 4, -20.6);
  turnout(b, 10, -35.55 - 1.02, 18, -31.15);
  for (const z of [-35.55, -30.6, -16.55]) {
    bufferStop(b, -36.5, z);
    bufferStop(b, 36.24, z);
  }
  for (const x of [-24, -8, 8, 24]) b.prop('power_pole', x, 0, -36.95, 0);
  b.cable([-24, 7.5, -36.95], [-8, 7.5, -36.95], { sag: 0.55 });
  b.cable([-8, 7.35, -36.95], [8, 7.35, -36.95], { sag: 0.7 });
  b.cable([8, 7.5, -36.95], [24, 7.5, -36.95], { sag: 0.55 });
  b.cable([-24, 6.7, -36.95], [-8, 6.7, -36.95], { sag: 0.4 });
  b.cable([8, 6.7, -36.95], [24, 6.7, -36.95], { sag: 0.4 });
}

function runningGear(b, x0, x1, z0, z1) {
  const len = x1 - x0;
  for (const t of [0.24, 0.76]) {
    const cx = x0 + len * t;
    b.trim([cx - 0.62, 0.16, z0 + 0.12], [cx + 0.62, 0.32, z0 + 0.24], 'metal_plate', { tint: 0 });
    b.trim([cx - 0.62, 0.16, z1 - 0.24], [cx + 0.62, 0.32, z1 - 0.12], 'metal_plate', { tint: 0 });
    for (const wx of [-0.32, 0.32]) {
      wheel(b, cx + wx, z0, -1);
      wheel(b, cx + wx, z1, 1);
    }
  }
  const zc = (z0 + z1) / 2;
  b.trim([x0 + 0.35, 0.24, zc - 0.07], [x1 - 0.35, 0.4, zc + 0.07], 'metal_plate', { tint: 1 });
  b.trim([x0 + 0.006, 0.4, zc - 0.09], [x0 + 0.1, 0.56, zc + 0.09], 'metal_plate', { tint: 0 });
  b.trim([x1 - 0.1, 0.4, zc - 0.09], [x1 - 0.006, 0.56, zc + 0.09], 'metal_plate', { tint: 0 });
}

/** Tyre plus a lighter hub, just outside the wagon face. Axis runs across the track so the side view is the circle. */
function wheel(b, x, zFace, outward) {
  const z = zFace + outward * 0.05;
  b.cylinder([x, 0.2, z - 0.045], [x, 0.2, z + 0.045], 0.16, 'rubber', { tint: 1, segs: 8, caps: true });
  const zr = zFace + outward * 0.1;
  b.cylinder([x, 0.2, zr - 0.016], [x, 0.2, zr + 0.016], 0.1, 'metal_plate', { tint: 2, segs: 8, caps: true });
}

function rollingStock(b, x0, x1, z0, z1, tint, graffiti, isTank) {
  runningGear(b, x0, x1, z0, z1);
  b.trim([x0 + 0.12, 0.48, z0 + 0.14], [x1 - 0.12, 0.62, z1 - 0.14], 'metal_plate', { tint: 1 });
  if (isTank) {
    const zc = (z0 + z1) / 2;
    // Visible arc only: the belly is hidden on the underframe, and the end plates close the heads.
    b.cylinder([x0 + 0.3, 1.22, zc], [x1 - 0.3, 1.22, zc], 0.92, 'painted_metal', { tint, segs: 12, omit: 1.95, caps: true });
    const cap = tint === 3 ? 5 : 1;
    b.trim([x0 + 0.16, 0.9, zc - 0.42], [x0 + 0.36, 1.95, zc + 0.42], 'painted_metal', { tint: cap });
    b.trim([x1 - 0.36, 0.9, zc - 0.42], [x1 - 0.16, 1.95, zc + 0.42], 'painted_metal', { tint: cap });
    b.trim([x0 + 0.6, 2.14, zc - 0.1], [x1 - 0.6, 2.24, zc + 0.1], 'metal_plate', { tint: 2 });
    b.trim([(x0 + x1) / 2 - 0.16, 2.22, zc - 0.12], [(x0 + x1) / 2 + 0.16, 2.3, zc + 0.12], 'metal_plate', { tint: 0 });
    // Number plate on the south equator, 2 cm clear of the shell, so the stencil sits on metal.
    const plateZ = zc + 0.956;
    const px = (x0 + x1) / 2;
    b.trim([px - 1.7, 1.16, zc + 0.94], [px + 1.7, 1.58, plateZ], 'metal_plate', { tint: 2 });
    b.decal('stencil_text', [px, 1.4, plateZ], {
      normal: [0, 0, 1],
      size: [3.2, 0.38],
      color: CREAM,
      opacity: 0.85,
      text: b.isMirrored ? 'WAGON 08' : 'WAGON 03',
    });
    return;
  }
  b.trim([x0 + 0.2, 0.5, z1 - 0.02], [x1 - 0.2, 0.64, z1 - 0.008], 'metal_plate', { tint: 1 });
  b.trim([x0 + 0.014, 0.66, z0 + 0.014], [x1 - 0.014, BOX_H - 0.16, z1 - 0.014], 'metal_corrugated', { tint });
  b.trim([x0 + 0.04, BOX_H - 0.11, z0 + 0.04], [x1 - 0.04, BOX_H - 0.012, z1 - 0.04], 'metal_corrugated', { tint });
  b.trim([x0 + 0.03, BOX_H - 0.18, z0 + 0.008], [x1 - 0.03, BOX_H - 0.1, z0 + 0.05], 'metal_plate', { tint: 0 });
  b.trim([x0 + 0.03, BOX_H - 0.18, z1 - 0.05], [x1 - 0.03, BOX_H - 0.1, z1 - 0.008], 'metal_plate', { tint: 0 });
  b.trim([x0 + 0.008, BOX_H - 0.18, z0 + 0.06], [x0 + 0.045, BOX_H - 0.1, z1 - 0.06], 'metal_plate', { tint: 0 });
  b.trim([x1 - 0.045, BOX_H - 0.18, z0 + 0.06], [x1 - 0.008, BOX_H - 0.1, z1 - 0.06], 'metal_plate', { tint: 0 });
  const door0 = x0 + (x1 - x0) * 0.42;
  const door1 = door0 + 1.35;
  b.trim([door0, 0.78, z1 - 0.01], [door1, BOX_H - 0.28, z1 - 0.003], 'metal_corrugated', { tint: tint === 0 ? 2 : 4 });
  b.trim([x0 + 0.2, BOX_H - 0.27, z1 - 0.007], [x1 - 0.2, BOX_H - 0.2, z1 - 0.002], 'metal_plate', { tint: 2 });
  b.trim([door0 - 0.04, 0.72, z1 - 0.007], [door1 + 0.04, 0.78, z1 - 0.002], 'metal_plate', { tint: 2 });
  const rib = (x) => b.trim([x, 0.74, z1 - 0.01], [x + 0.06, BOX_H - 0.3, z1 - 0.004], 'metal_plate', { tint: 1 });
  rib(x0 + 0.55);
  rib(x1 - 0.7);
  if (graffiti) {
    const gx0 = x0 + 0.7;
    b.trim([gx0, 1.05, z1 - 0.009], [gx0 + 1.7, 1.92, z1 - 0.003], 'painted_metal', { tint: 6 });
    b.decal('graffiti', [gx0 + 0.85, 1.48, z1 - 0.003], { normal: [0, 0, 1], size: [1.45, 0.7], opacity: 0.9 });
  }
}

function sealedLoad(b, x0, z0, x1, z1, paint) {
  b.clip([x0, FLAT, z0], [x1, CEIL, z1]);
  paint(b, x0 + 0.08, z0 + 0.08, x1 - 0.08, z1 - 0.08);
}

/**
 * One piece of a flatcar load: drawn by the trim, and solid under the same box, so that a load
 * you cannot see through cannot be shot or seen through either. Movement was already shut out
 * by the load's clip (sealedLoad), so nobody walks anywhere new.
 */
function cargo(b, min, max, surface, tint) {
  b.trim(min, max, surface, { tint });
  b.box(min, max, surface, { kind: 'block', flags: SKIN });
}

function container(b, x0, z0, x1, z1, tint) {
  cargo(b, [x0, FLAT + 0.04, z0], [x1, FLAT + 1.2, z1], 'metal_corrugated', tint);
  cargo(b, [x0 + 0.05, FLAT + 1.16, z0 + 0.05], [x1 - 0.05, FLAT + 1.28, z1 - 0.05], 'metal_corrugated', 0);
  b.trim([x0 + 0.15, FLAT + 0.35, z1 - 0.04], [x0 + (x1 - x0) * 0.55, FLAT + 1.05, z1 - 0.01], 'metal_plate', { tint: 1 });
}

function timber(b, x0, z0, x1, z1) {
  cargo(b, [x0, FLAT + 0.04, z0], [x1, FLAT + 0.26, z1], 'wood_planks', 1);
  cargo(b, [x0, FLAT + 0.3, z0 + 0.06], [x1, FLAT + 0.5, z1 - 0.06], 'wood_planks', 2);
  cargo(b, [x0, FLAT + 0.54, z0 + 0.12], [x1, FLAT + 0.74, z1 - 0.12], 'wood_planks', 0);
  const zc = (z0 + z1) / 2;
  b.trim([x0 + 0.2, FLAT + 0.08, zc - 0.05], [x0 + 0.32, FLAT + 0.82, zc + 0.05], 'metal_plate', { tint: 1 });
  b.trim([x1 - 0.32, FLAT + 0.08, zc - 0.05], [x1 - 0.2, FLAT + 0.82, zc + 0.05], 'metal_plate', { tint: 1 });
}

function coils(b, x0, z0, x1, z1) {
  const zc = (z0 + z1) / 2;
  const span = (x1 - x0) / 2;
  for (const ox of [0, span]) {
    const bands = [[0.08, 0.42, 0.28], [0.42, 0.72, 0.4], [0.72, 0.92, 0.26]];
    for (const [y0, y1, hz] of bands) {
      cargo(b, [x0 + ox + 0.08, FLAT + y0, zc - hz], [x0 + ox + span - 0.08, FLAT + y1, zc + hz], 'metal_plate', 0);
    }
  }
}

function stairRail(b, x0, x1, z0, z1, y0 = 0) {
  b.trim([x0, y0 + 0.48, z0], [x1, y0 + 0.56, z1], 'metal_plate', { tint: 1 });
  b.trim([x0, y0 + 0.92, z0 + 0.008], [x1, y0 + 1.0, z1 - 0.008], 'metal_plate', { tint: 0 });
  b.trim([x0 + 0.06, y0 + 0.02, z0 + 0.012], [x0 + 0.12, y0 + 0.88, z1 - 0.012], 'metal_plate', { tint: 2 });
  b.trim([x1 - 0.12, y0 + 0.02, z0 + 0.012], [x1 - 0.06, y0 + 0.88, z1 - 0.012], 'metal_plate', { tint: 2 });
}

function towerSkin(b) {
  const brickN = (x0, x1, y0, y1) => b.trim([x0, y0, -1.03], [x1, y1, -1.008], 'brick', { tint: 1 });
  const brickS = (x0, x1, y0, y1) => b.trim([x0, y0, 7.008], [x1, y1, 7.03], 'brick', { tint: 1 });
  for (const [x0, x1] of [[-5.65, -4.55], [-2.45, 2.45], [4.55, 5.65]]) {
    brickN(x0, x1, 0.06, 3.28);
    brickS(x0, x1, 0.06, 3.28);
  }
  brickN(-5.65, -1.78, 3.55, 6.32);
  brickN(1.78, 5.65, 3.55, 6.32);
  brickN(-1.7, 1.7, 3.55, 4.08);
  brickS(-5.65, -1.5, 3.55, 6.32);
  brickS(1.5, 5.65, 3.55, 6.32);
  brickS(-1.42, 1.42, 3.55, 4.02);
  b.trim([-5.9, 3.28, -1.046], [5.9, 3.46, -1.006], 'concrete', { tint: 0 });
  b.trim([-5.9, 3.28, 7.006], [5.9, 3.46, 7.046], 'concrete', { tint: 0 });
  b.trim([-1.45, 4.3, -0.9], [1.45, 5.02, -0.82], 'glass');
  b.trim([-0.035, 4.36, -0.91], [0.035, 4.96, -0.8], 'metal_plate', { tint: 2 });
  b.trim([-1.15, 4.26, 6.8], [1.15, 5.08, 6.88], 'glass');
  b.trim([-0.03, 4.32, 6.78], [0.03, 5.02, 6.9], 'metal_plate', { tint: 2 });
  // Side jambs, outside the stair doors (opening z 0.32..3.32).
  for (const sign of [-1, 1]) {
    const face = sign < 0 ? -5.8 : 5.8;
    const x0 = sign < 0 ? face - 0.028 : face + 0.006;
    const x1 = sign < 0 ? face - 0.006 : face + 0.028;
    for (const [z0, z1] of [[-0.85, 0.22], [3.42, 6.55]]) {
      b.trim([x0, 0.06, z0], [x1, 6.3, z1], 'brick', { tint: 0 });
    }
    b.trim([x0, 5.55, 0.28], [x1, 6.3, 3.22], 'brick', { tint: 0 });
  }
  b.trim([-6.22, 6.82, -1.42], [6.22, 7.0, 7.42], 'metal_corrugated', { tint: 2 });
  b.trim([-6.15, 6.48, -1.38], [6.15, 6.78, -1.12], 'metal_plate', { tint: 1 });
  b.trim([-6.15, 6.48, 7.12], [6.15, 6.78, 7.38], 'metal_plate', { tint: 1 });
}

// ---------------------------------------------------------------- wagons ---

function lid(b, x0, y, z0, x1, z1) {
  b.clip([x0, y, z0], [x1, CEIL, z1]);
}

// Faces that sit on a visible plate. NO_RENDER so the trim stays the skin; holes land on that skin.
const SKIN = SOLID.NO_RENDER;
// Round or buried shapes. A decal here would float off the mesh.
const HIDDEN = SOLID.NO_RENDER | SOLID.NO_DECAL;

/** Bogies and the centre sill. The belly between the wheel sets stays open below the frame. */
function undercarriage(b, x0, x1, z0, z1) {
  const len = x1 - x0;
  const zc = (z0 + z1) / 2;
  for (const t of [0.24, 0.76]) {
    const cx = x0 + len * t;
    b.box([cx - 0.66, 0.02, z0 - 0.12], [cx + 0.66, 0.5, z0 + 0.28], 'metal_plate', { kind: 'block', flags: HIDDEN });
    b.box([cx - 0.66, 0.02, z1 - 0.28], [cx + 0.66, 0.5, z1 + 0.12], 'metal_plate', { kind: 'block', flags: HIDDEN });
  }
  b.box([x0 + 0.35, 0.22, zc - 0.07], [x1 - 0.35, 0.5, zc + 0.07], 'metal_plate', { kind: 'block', flags: SKIN });
}

/** The visible underframe plate, y 0.48–0.62. Collision is that plate, not the air beside it. */
function framePlate(b, x0, x1, z0, z1) {
  b.box([x0 + 0.12, 0.48, z0 + 0.14], [x1 - 0.12, 0.62, z1 - 0.14], 'metal_plate', { kind: 'block', flags: SKIN });
}

/**
 * AABB bands inside the tank shell (radius 0.92 about y = 1.22). Each band's
 * face is the narrowest chord in it, and bands split until that face is within
 * 0.08 m of the widest chord, so a shot meets the visible barrel.
 */
function shell(b, x0, x1, zc) {
  const cy = 1.22;
  const r = 0.92;
  const yHi = cy + r;
  const xA = x0 + 0.3;
  const xB = x1 - 0.3;
  const half = (y) => {
    const dy = y - cy;
    const h2 = r * r - dy * dy;
    return h2 > 0 ? Math.sqrt(h2) : 0;
  };
  let y = 0.7;
  while (y < yHi - 0.0005) {
    let y1 = Math.min(yHi, y + 0.24);
    const spread = () => {
      let mx = 0;
      let mn = r;
      for (let i = 0; i <= 8; i++) {
        const w = half(y + ((y1 - y) * i) / 8);
        if (w > mx) mx = w;
        if (w < mn) mn = w;
      }
      return mx - mn;
    };
    while (y1 - y > 0.016 && spread() > 0.08) y1 = y + (y1 - y) * 0.5;
    let face = r;
    for (let i = 0; i <= 8; i++) {
      const w = half(y + ((y1 - y) * i) / 8);
      if (w < face) face = w;
    }
    if (face > 0.04) {
      b.box([xA, y, zc - face], [xB, y1, zc + face], 'painted_metal', { kind: 'block', flags: HIDDEN });
    }
    y = y1;
  }
}

function boxcar(b, x0, z0, x1, z1, tint, graffiti) {
  undercarriage(b, x0, x1, z0, z1);
  framePlate(b, x0, x1, z0, z1);
  b.box([x0, 0.62, z0], [x1, BOX_H, z1], 'metal_rust', { kind: 'block', flags: SKIN });
  lid(b, x0, BOX_H, z0, x1, z1);
  rollingStock(b, x0, x1, z0, z1, tint, graffiti, false);
}

function tank(b, x0, z0, x1, z1, tint) {
  const zc = (z0 + z1) / 2;
  undercarriage(b, x0, x1, z0, z1);
  framePlate(b, x0, x1, z0, z1);
  shell(b, x0, x1, zc);
  // End plates and the top walkway, on the trims that draw them.
  b.box([x0 + 0.16, 0.9, zc - 0.42], [x0 + 0.36, 1.95, zc + 0.42], 'painted_metal', { kind: 'block', flags: SKIN });
  b.box([x1 - 0.36, 0.9, zc - 0.42], [x1 - 0.16, 1.95, zc + 0.42], 'painted_metal', { kind: 'block', flags: SKIN });
  b.box([x0 + 0.6, 2.14, zc - 0.1], [x1 - 0.6, 2.24, zc + 0.1], 'metal_plate', { kind: 'block', flags: SKIN });
  // The barrel is not a floor. The frame wings outside this clip stay as the ledge they look like.
  b.clip([x0 + 0.15, 0.72, zc - 0.96], [x1 - 0.15, CEIL, zc + 0.96]);
  rollingStock(b, x0, x1, z0, z1, tint, false, true);
}

function flatcar(b, x0, z0, x1, z1, load) {
  undercarriage(b, x0, x1, z0, z1);
  b.box([x0, 0.5, z0], [x1, FLAT, z1], 'wood_planks', { kind: 'block', flags: SOLID.NO_RENDER });
  // End clips leave the long faces open: one is the stair, the other is the mantle bay.
  b.clip([x0 - 0.4, FLAT, z0], [x0, CEIL, z1]);
  b.clip([x1, FLAT, z0], [x1 + 0.4, CEIL, z1]);
  runningGear(b, x0, x1, z0, z1);
  b.trim([x0 + 0.08, FLAT - 0.09, z0 + 0.1], [x1 - 0.08, FLAT, z1 - 0.1], 'wood_planks', { tint: 1 });
  b.trim([x0 + 0.05, 0.5, z0 + 0.004], [x1 - 0.05, 0.96, z0 + 0.08], 'metal_plate', { tint: 1 });
  b.trim([x0 + 0.05, 0.5, z1 - 0.08], [x1 - 0.05, 0.96, z1 - 0.004], 'metal_plate', { tint: 1 });
  b.trim([x0 + 0.012, 0.5, z0 + 0.12], [x0 + 0.08, 0.86, z1 - 0.12], 'metal_plate', { tint: 0 });
  b.trim([x1 - 0.08, 0.5, z0 + 0.12], [x1 - 0.012, 0.86, z1 - 0.12], 'metal_plate', { tint: 0 });
  const pockets = 4;
  for (let i = 1; i < pockets; i++) {
    const x = x0 + ((x1 - x0) * i) / pockets;
    b.trim([x - 0.05, 1.3, z0 + 0.02], [x + 0.05, 1.46, z0 + 0.1], 'metal_plate', { tint: 2 });
    b.trim([x - 0.05, 1.3, z1 - 0.1], [x + 0.05, 1.46, z1 - 0.02], 'metal_plate', { tint: 2 });
  }
  if (load === 'mixed') {
    sealedLoad(b, x0 + 0.12, z0 + 0.12, x0 + 2.85, z1 - 0.12, (tb, a, c, d, e) => container(tb, a, c, d, e, 3));
    sealedLoad(b, x1 - 2.7, z0 + 0.16, x1 - 0.16, z1 - 0.16, timber);
  } else if (load === 'coils') {
    sealedLoad(b, x0 + 0.15, z0 + 0.35, x0 + 2.35, z1 - 0.35, coils);
  }
}

function wagonsCentre(b) {
  boxcar(b, -6.4, -32.6, 6.4, -28.6, 1, false);
  // Signal bridge over the clear north path. Above head height, so it is not a ghost in the walkway.
  // Two chords and short hangers, inset so no two trims share a face.
  b.trim([-22, 5.15, -36.02], [22, 5.32, -35.18], 'metal_plate', { tint: 2 });
  b.trim([-22, 6.05, -36.02], [22, 6.22, -35.18], 'metal_plate', { tint: 2 });
  b.trim([-0.12, 4.4, -35.9], [0.12, 5.14, -35.3], 'metal_plate', { tint: 1 });
  b.trim([-0.08, 5.32, -35.82], [0.08, 6.05, -35.38], 'metal_plate', { tint: 1 });
  b.trim([-18, 4.4, -35.9], [-17.7, 5.14, -35.3], 'metal_plate', { tint: 1 });
  b.trim([-17.92, 5.32, -35.82], [-17.78, 6.05, -35.38], 'metal_plate', { tint: 1 });
  b.trim([17.7, 4.4, -35.9], [18, 5.14, -35.3], 'metal_plate', { tint: 1 });
  b.trim([17.78, 5.32, -35.82], [17.92, 6.05, -35.38], 'metal_plate', { tint: 1 });
}

function wagonsHalf(b) {
  boxcar(b, -34.2, -32.6, -22.2, -28.6, b.isMirrored ? 0 : 2, true);
  flatcar(b, -20.2, -32.6, -10.8, -28.2, 'mixed');
  b.stairs({ at: [-15.5, 0, -34.9], dir: '+z', rise: FLAT, run: 2.3, width: 1.4, surface: 'metal_plate', tint: 1 });

  tank(b, -34, -24.8, -23, -20.2, b.isMirrored ? 2 : 3);
  flatcar(b, -18, -24.2, -10, -19.8, 'coils');
  b.stairs({ at: [-14, 0, -18], dir: '-z', rise: FLAT, run: 1.8, width: 1.4, surface: 'metal_plate', tint: 1 });
}

// ----------------------------------------------------------------- tower ---

function tower(b) {
  const x0 = -5.8;
  const x1 = 5.8;
  const z0 = -1;
  const z1 = 7;
  const t = 0.32;
  const wall = {
    height: 6.55,
    thickness: t,
    surface: 'painted_metal',
    tint: 1,
    topClip: 9.45,
  };
  b.wall([x0, z0 + t / 2], [x1, z0 + t / 2], {
    ...wall,
    openings: [
      { at: 2.3, width: 1.8, head: 2.15 },
      { at: 9.3, width: 1.8, head: 2.15 },
      { at: 5.8, width: 3.2, sill: 4.2, head: 5.15, kind: 'window', frame: 'metal_plate', clip: true },
    ],
  });
  b.wall([x0, z1 - t / 2], [x1, z1 - t / 2], {
    ...wall,
    openings: [
      { at: 2.3, width: 1.8, head: 2.15 },
      { at: 5.8, width: 2.6, sill: 4.15, head: 5.2, kind: 'window', frame: 'metal_plate', clip: true },
      { at: 9.3, width: 1.8, head: 2.15 },
    ],
  });
  const wz0 = z0 + t;
  const wz1 = z1 - t;
  // The side openings stand clear of a standing hull (1.8 m): head 5.4 over the
  // 3.2 floor leaves 0.4 m. Both sides match, and the brick lintels in towerSkin
  // sit 0.15 above each head.
  b.wall([x0 + t / 2, wz0], [x0 + t / 2, wz1], {
    ...wall,
    openings: [{ at: 2.5, width: 3.0, head: 5.4 }],
  });
  b.wall([x1 - t / 2, wz0], [x1 - t / 2, wz1], {
    ...wall,
    openings: [{ at: 2.5, width: 3.0, head: 5.4 }],
  });
  b.floor([x0 + t, wz0], [x1 - t, wz1], F1, 'concrete', { thickness: 0.22, tint: 1 });
  // Landings poke through the side openings and meet the interior slab on its edge.
  b.floor([-7.2, 0.55], [x0 + t, 3.1], F1, 'metal_plate', { thickness: 0.22, tint: 1 });
  b.floor([x1 - t, 0.55], [7.2, 3.1], F1, 'metal_plate', { thickness: 0.22, tint: 1 });
  b.roof([x0, z0], [x1, z1], 6.55, 'metal_corrugated', { thickness: 0.24, tint: 2 });
  lid(b, x0, 6.79, z0, x1, z1);
  b.stairs({ at: [-9.8, 0, 1.82], dir: '+x', rise: F1, run: 2.6, width: 1.5, surface: 'metal_plate', tint: 1 });
  b.stairs({ at: [9.8, 0, 1.82], dir: '-x', rise: F1, run: 2.6, width: 1.5, surface: 'metal_plate', tint: 1 });
  stairRail(b, -9.7, -7.25, 0.9, 1.02);
  stairRail(b, -9.7, -7.25, 2.66, 2.78);
  stairRail(b, 7.25, 9.7, 0.9, 1.02);
  stairRail(b, 7.25, 9.7, 2.66, 2.78);
  stairRail(b, -7.5, -5.9, 0.42, 0.52, F1);
  stairRail(b, 5.9, 7.5, 0.42, 0.52, F1);
  b.prop('sign_board', 0, 0, 7.55, 180, { text: 'SWITCH TOWER' });
  b.trim([-0.12, 6.79, 2.4], [0.12, 9.2, 2.7], 'metal_plate', { tint: 0 });
  b.trim([-0.7, 8.7, 2.35], [0.7, 8.95, 2.75], 'painted_metal', { tint: 4 });
  towerSkin(b);
}

// ------------------------------------------------------------------ shed ---

function shedShell(b) {
  const t = 0.4;
  b.wall([-36, 14.15], [36, 14.15], {
    height: 7.05,
    thickness: t,
    surface: 'metal_corrugated',
    tint: 3,
    topClip: 8.95,
    openings: [
      { at: 6.25, width: 3.4 },
      { at: 18.25, width: 3.4 },
      { at: 36, width: 7 },
      { at: 53.75, width: 3.4 },
      { at: 65.75, width: 3.4 },
    ],
  });
  // One bay door in each long wall, from the freight gap through the south screen door, so the shed is a lane.
  const sideDoor = {
    height: 7.05,
    thickness: 0.45,
    surface: 'metal_corrugated',
    tint: 3,
    topClip: 8.95,
    openings: [
      // One bay door: the north freight gap and the south screen door, with the pier between them gone.
      { at: 5.15, width: 8.6, head: 4.8, frame: '' },
    ],
  };
  b.wall([-35.975, 14.35], [-35.975, 43.15], sideDoor);
  b.wall([35.975, 14.35], [35.975, 43.15], sideDoor);
  b.roof([-36.2, 13.95], [36.2, 44], 7.05, 'metal_corrugated', { thickness: 0.28, tint: 4 });
  lid(b, -35.75, 7.33, 14.35, 35.75, 43.15);
  // Break the shed into bays. The column on the centre line of z = 30 stops the end-to-end shot.
  for (const x of [-26, -12, 4, 20]) {
    b.box([x, 0, 29.35], [x + 1.15, 3.6, 30.65], 'concrete', { kind: 'wall', tint: 1 });
  }
  for (const x of [-30, -16, 8, 24]) {
    b.box([x, 0, 36.4], [x + 0.9, 3.2, 37.5], 'concrete', { kind: 'wall', tint: 0 });
  }
}

function catwalkHalf(b) {
  b.floor([-32, 14.7], [-10, 16.9], F1, 'metal_plate', { thickness: 0.2, tint: 2 });
  b.stairs({ at: [-28, 0, 19.2], dir: '-z', rise: F1, run: 2.3, width: 1.45, surface: 'metal_plate', tint: 1 });
  b.stairs({ at: [-16, 0, 19.2], dir: '-z', rise: F1, run: 2.3, width: 1.45, surface: 'metal_plate', tint: 1 });
}

// --------------------------------------------------------------- skyline ---

function skyline(b) {
  // Pads just outside the north wall, so the tanks sit on something.
  b.box([-50, -1, -48.5], [-28, 0, -40.7], 'concrete', { kind: 'floor', tint: 3 });
  b.box([-8, -1, -48.5], [8, 0, -40.7], 'concrete', { kind: 'floor', tint: 3 });
  b.box([28, -1, -48.5], [50, 0, -40.7], 'concrete', { kind: 'floor', tint: 3 });
  for (const x of [-40, -32, 32, 40]) b.prop('power_pole', x, 0, -45.5, 0);
  b.prop('power_pole', -6, 0, -46.3, 0);
  b.prop('power_pole', 6, 0, -46.3, 0);
  b.prop('water_tank', -42, 0, -44.2, 0);
  b.prop('water_tank', 42, 0, -44.2, 0);
  b.prop('water_tank', 0, 0, -44.6, 0);
  b.cable([-40, 7.6, -45.5], [-32, 7.6, -45.5], { sag: 0.7 });
  b.cable([-32, 7.4, -45.5], [-6, 7.2, -46.3], { sag: 1.2 });
  b.cable([-6, 7.2, -46.3], [6, 7.2, -46.3], { sag: 0.6 });
  b.cable([6, 7.2, -46.3], [32, 7.4, -45.5], { sag: 1.2 });
  b.cable([32, 7.6, -45.5], [40, 7.6, -45.5], { sag: 0.7 });
}

// ------------------------------------------------------------- gameplay ---

function spawns(b) {
  // Each spawn faces its nearest inner-wall door, or down the lane to it: never the inner wall at
  // arm's length (tests/map-spawn-facing). Most sit between the boundary wall and INNER_X (-45.2);
  // [-43.4, -27.9] is just east of the inner wall, in the gate approach. DS288 pacing: the array
  // stands 0.5 m further in — the inner wall at -45.2 and the facing view allow no more.
  const team = [
    [-43.4, -27.9, -125],
    [-46.9, -26.4, -20],
    [-48.7, -18.6, -155],
    [-47.1, -11.2, -135],
    [-48.3, -2.4, -30],
    [-46.7, 5.6, -170],
    [-48.7, 12.4, -125],
    [-47.1, 19.6, -60],
    [-48.1, 27.2, -130],
    [-46.9, 33.4, -35],
    [-48.9, -30.6, -80],
    [-47.7, 8.4, -155],
  ];
  for (const [x, z, yaw] of team) b.spawn('alpha', x, 0, z, yaw);

  const ffa = [
    [-30, 0, -35.6, 90],
    [-20, 0, -16.6, 90],
    [-22, 0, -4, 0],
    [-26, 0, 8, -75],
    [-24, 0, 30, 0],
    [-33.6, 0, 24, -100],
    [-20, F1, 15.8, 180],
    [-15.5, FLAT, -30.4, 0],
  ];
  for (const [x, y, z, yaw] of ffa) b.spawn('ffa', x, y, z, yaw);
}

function zones(b) {
  const west = b.isMirrored ? 'e' : 'w';
  const name = b.isMirrored ? 'EAST' : 'WEST';
  b.zone(`yard_${west}`, `${name} YARD`, [-52, -40], [LANE_X0, 44]);
  b.zone(`freight_${west}`, `${name} FREIGHT`, [LANE_X0, -40], [LINK_X1, -14.5]);
  b.zone(`mid_${west}`, `${name} MID`, [LANE_X0, -14.5], [LINK_X1, 12.05]);
  b.zone(`shed_${west}`, `${name} SHED`, [LANE_X0, 12.05], [LINK_X1, 44]);
}

// --------------------------------------------------------------- dressing ---

function put(b, rows) {
  for (const [type, x, z, yaw = 0, variant, y = 0, text] of rows) {
    const opts = {};
    if (variant) opts.variant = variant;
    if (text) opts.text = text;
    b.prop(type, x, y, z, yaw, opts);
  }
}

function marks(b, rows) {
  for (const [kind, x, z, w, h, rot = 0, opacity = 0.55, color] of rows) {
    const opts = { size: [w, h], rot, opacity };
    if (color !== undefined) opts.color = color;
    b.decal(kind, [x, 0, z], opts);
  }
}

function wallDecal(b, kind, pos, normal, size, opts = {}) {
  b.decal(kind, pos, { ...opts, normal, size });
}

function centreDress(b) {
  // Centre-line spawns, authored once so the mirror does not double them.
  b.spawn('ffa', 0, F1, 3.2, 180);
  b.spawn('ffa', 0, 0, 28, 0);
  b.spawn('ffa', 0, 0, -16.6, 105);

  put(b, [
    ['jersey_barrier', 0, -22.4, 90],
    ['crate_wood_m', 0, -8.5, 0],
    ['barrel', -2.2, -10.2, 0, 'rust'],
    ['barrel', 2.2, -10.2, 0, 'blue'],
    ['concrete_block', 0, 9.4, 90],
    ['barrel', -3.4, 34, 0, 'olive'],
    ['barrel', 3.4, 34, 0, 'rust'],
    ['ammo_crate', -1.6, 33.2, 90, 'olive'],
    ['ammo_crate', 1.6, 33.2, 0, 'tan'],
  ]);

  wallDecal(b, 'stencil_text', [0, 1.5, -28.6], [0, 0, 1], [4.2, 0.42], { text: 'WAGON 04', color: CREAM, opacity: 0.9 });
  wallDecal(b, 'rust_streak', [-2.4, 1.3, -28.6], [0, 0, 1], [0.7, 1.6], { opacity: 0.55 });
  wallDecal(b, 'rust_streak', [2.6, 1.1, -28.6], [0, 0, 1], [0.5, 1.4], { opacity: 0.5 });
  wallDecal(b, 'stencil_text', [0, 5.65, -1], [0, 0, -1], [2.2, 0.32], { text: 'SWITCH', color: SODIUM, opacity: 0.9 });
  wallDecal(b, 'grime', [0, 0.55, -1], [0, 0, -1], [4.2, 0.55], { opacity: 0.4 });
  wallDecal(b, 'stencil_text', [0, 2.4, 14.35], [0, 0, 1], [4.6, 0.46], { text: 'ENGINE HOUSE', color: CREAM, opacity: 0.85 });

  // Ground wear across the three lanes. Skips the pits and stays on the slab.
  const kinds = ['oil_stain', 'crack', 'patch', 'tyre_marks', 'puddle'];
  let i = 0;
  for (let z = -34; z <= 40; z += 6) {
    for (let x = -28; x <= 28; x += 7) {
      const inPit = Math.abs(x) > 14 && Math.abs(x) < 26 && z > 20 && z < 30;
      const inTower = Math.abs(x) < 5 && z > -1 && z < 7;
      if (inPit || inTower) continue;
      const kind = kinds[i % kinds.length];
      const w = 1.1 + (i % 5) * 0.28;
      const h = 0.7 + (i % 4) * 0.22;
      b.decal(kind, [x, 0, z], { size: [w, h], rot: (i % 8) * 15, opacity: 0.32 + (i % 5) * 0.08 });
      i += 1;
    }
  }
  // Rail paint on the two freight roads. The north one is the long sight line.
  for (const z of [-35.6, -16.6]) {
    b.decal('road_dash', [-18, 0, z], { size: [16, 0.12], rot: 0, opacity: 0.7, color: CREAM });
    b.decal('road_dash', [8, 0, z], { size: [16, 0.12], rot: 0, opacity: 0.7, color: CREAM });
  }
  b.decal('stencil_text', [0, 0, -34.2], { size: [3.2, 0.55], rot: 0, opacity: 0.75, color: CREAM, text: 'TRACK 1' });
  b.decal('stencil_text', [0, 0, -18.4], { size: [3.2, 0.55], rot: 0, opacity: 0.75, color: CREAM, text: 'TRACK 2' });
  b.decal('manhole', [-4, 0, -6], { size: [0.9, 0.9], opacity: 0.9 });
  b.decal('drain', [6, 0, 4], { size: [0.5, 0.9], opacity: 0.85 });
  b.decal('hazard_stripes', [0, 0, 12.6], { size: [6, 0.7], opacity: 0.75 });
  b.decal('hazard_stripes', [0, 0, -14.9], { size: [6, 0.7], opacity: 0.75 });
}

function halfDress(b) {
  const m = b.isMirrored;
  put(b, [
    ['street_light', -50.2, -22, 90],
    ['street_light', -50.2, 16, 90],
    ['pickup', -49.5, -6.2, 0, m ? 'green' : 'tan'],
    ['barrel', -50.4, 28.5, 0, 'rust'],
    ['barrel', -50.4, 29.2, 0, 'blue'],
    ['crate_wood_s', -50.2, 32.4],
    ['sign_board', -39.5, -26, 90, 'default', 0, m ? 'EAST FREIGHT' : 'WEST FREIGHT'],
    ['sign_board', -39.5, -2, 90, 'default', 0, m ? 'EAST LADDER' : 'WEST LADDER'],
    ['sign_board', -39.5, 22, 90, 'default', 0, m ? 'EAST SHED' : 'WEST SHED'],
    ['jersey_barrier', -34.2, -18.6, 90],
    ['jersey_barrier', -22, -16.9, 90],
    ['barrel', -36.2, -26.2, 0, 'rust'],
    ['barrel', -36.1, -25.5, 0, m ? 'olive' : 'red'],
    ['crate_wood_m', -36, -22.4],
    ['crate_wood_l', -26, -8],
    ['hesco', -30.5, -2],
    ['crate_wood_m', -18, -6],
    ['barrel', -16.4, -5.2, 0, 'blue'],
    ['concrete_block', -24, 2.2, 90],
    ['dumpster', -32.2, 8.4, 0, m ? 'blue' : 'green'],
    ['forklift', -14.2, 7.2, 180, m ? 'orange' : 'yellow'],
    ['generator', -33.4, -6.4, 90],
    ['pallet_stack', -12.4, 2.6],
    ['sack_pile', -12.2, -10.4],
    ['tyre_stack', -33.6, 4.6],
    ['sandbag_wall', -20, 9.2, 90],
    ['barrel', -36.4, -36.7, 0, 'rust'],
    ['barrel', -28.2, -36.75, 0, 'olive'],
    ['crate_wood_s', -20.4, -36.6],
    ['shelf_rack', -22, 38.2, 0],
    ['shelf_rack', -15, 41.2, 90],
    ['cargo_truck', -32.4, 33.6, 0, m ? 'white' : 'olive'],
    ['barrel', -20, 26.2, 0, 'rust', PIT],
    ['crate_wood_s', -21.2, 24.2, 0, 'default', PIT],
    ['ammo_crate', -18.4, 23.4, 0, 'tan', PIT],
    ['cardboard_boxes', -27.4, 20.4],
    ['pallet', -11.5, 22.6],
    ['street_light', -36.45, -27.2, 0],
    ['street_light', -36.4, 6.2, 0],
    ['cable_spool', -47.4, -35.4, 0],
    ['pallet', -46.0, -33.6, 90],
    ['locker_row', -37.42, 9.6, 90],
    ['pipe_run', -36.9, -17.4, 90],
    ['barrel', -34.2, 27.4, 0, 'rust'],
    ['cable_spool', -34.4, 40.2, 90],
    ['traffic_cone', -36.4, -14.8, 20],
    ['traffic_cone', -36.2, 12.6, 40],
    ['traffic_cone', -9.2, -14.8, 10],
    ['traffic_cone', -9.4, 12.4, 70],
  ]);

  // The yards already have their floods. The barrel stays; its point light would spend two of the sixteen slots.
  b.prop('burning_barrel', -46.6, 0, 1.2, 0, { light: false });

  b.light([-44.2, 4.2, 0], { kind: 'spot', color: SODIUM, intensity: 200, range: 20, angle: 1.2, dir: [-0.5, -0.75, 0.1], fixture: 'flood' });
  // Over the pit and still inside the engine-house volume, so the west (and mirrored east) bay stays lit on low quality.
  b.light([-20, 4.3, 23], { color: 0xe7eef8, intensity: 13, range: 16, fixture: 'tube' });
  b.light([-36.45, 6.3, -28.7], { kind: 'spot', color: SODIUM, intensity: 200, range: 22, angle: 1.1, dir: [0.35, -0.75, 0.25], fixture: 'flood' });
  b.light([-36.4, 6.3, 4.7], { kind: 'spot', color: SODIUM, intensity: 160, range: 18, angle: 1.05, dir: [0.4, -0.8, 0], fixture: 'flood' });
  b.clip([-37.75, 1.9, 8.6], [-37.1, CEIL, 10.6]);

  wallDecal(b, 'stencil_text', [-28.2, 1.45, -28.6], [0, 0, 1], [3.4, 0.4], { text: m ? 'WAGON 07' : 'WAGON 02', color: CREAM, opacity: 0.9 });
  wallDecal(b, 'rust_streak', [-30, 1.2, -28.6], [0, 0, 1], [0.8, 1.7], { opacity: 0.55 });
  wallDecal(b, 'grime', [-28, 1.15, -28.6], [0, 0, 1], [6, 0.5], { opacity: 0.4 });
  wallDecal(b, 'hazard_stripes', [-15.5, 0.7, -32.6], [0, 0, -1], [2.4, 0.35], { opacity: 0.8 });
  wallDecal(b, 'stencil_text', [-38.25, 1.6, -31.2], [-1, 0, 0], [1.8, 0.32], { text: m ? 'GATE E' : 'GATE W', color: SODIUM, opacity: 0.9 });
  wallDecal(b, 'grime', [-37.75, 0.5, -12], [1, 0, 0], [6, 0.6], { opacity: 0.35 });
  wallDecal(b, 'poster', [-35.75, 1.8, 26], [1, 0, 0], [0.8, 1.1], { text: 'YARD 4', opacity: 0.8 });
  wallDecal(b, 'stencil_text', [-35.75, 2.7, 33], [1, 0, 0], [2.2, 0.32], { text: 'BAY 2', color: CREAM, opacity: 0.85 });

  marks(b, [
    ['oil_stain', -48.6, -8.2, 1.8, 1.2, 20, 0.6],
    ['tyre_marks', -46, -4, 5, 1.2, 90, 0.45],
    ['crack', -44, 18, 2.2, 1.4, 30, 0.45],
    ['patch', -47, 26, 1.8, 1.2, 10, 0.4],
    ['arrow', -42, -32, 1.6, 0.6, 90, 0.6, CREAM],
    ['arrow', -42, -8, 1.6, 0.6, 90, 0.6, CREAM],
    ['arrow', -42, 16, 1.6, 0.6, 90, 0.6, CREAM],
    ['scorch', -46.6, 1.2, 1.4, 1.4, 0, 0.65],
    ['oil_stain', -30, 34, 2.2, 1.4, 15, 0.55],
    ['tyre_marks', -26, 30, 6, 1.3, 80, 0.4],
    ['puddle', -14.2, 18.4, 1.4, 0.9, 0, 0.45],
    ['crack', -14, -28, 2.4, 1.2, 40, 0.4],
    ['patch', -16, -6, 1.6, 1.1, 5, 0.4],
    ['hazard_stripes', -29.8, -14.7, 2.6, 0.55, 0, 0.7],
    ['hazard_stripes', -17.6, -14.7, 2.6, 0.55, 0, 0.7],
    ['hazard_stripes', -29.8, 12.7, 2.6, 0.55, 0, 0.7],
    ['hazard_stripes', -17.6, 12.7, 2.6, 0.55, 0, 0.7],
  ]);

  wallDecal(b, 'grime', [-38.25, 0.45, 4], [-1, 0, 0], [4, 0.5], { opacity: 0.3, color: INK });
}
