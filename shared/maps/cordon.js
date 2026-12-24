// Cordon: a quarantined city block on an overcast morning, played east-west.
// Authored at final size (no stretch): every coordinate below is a world
// coordinate. North is -Z, east is +X. Everything but the centre line is
// authored once for the west half and mirrored about x = 0.
//
//   WEST GATE   FACTORY (loading bays)                          EAST GATE
//   +-------+------------------------------------------------+-------+
//   |       | SHUTTER ALLEY  8 m   bin stores / annexe chicane |       |
//   | spawn +-----+--garage--+------ CORNER SHOP ------------+ spawn |
//   | yard  |     |  pass    |  (counter, windows)           | yard  |
//   |       | CHECKPOINT STREET 18 m  hut, single north gate   |       |
//   |       +-- laundromat --+ clinic (+3.2) + ARCH ----------+       |
//   |       | COURTYARD / CAR PARK  cars, planters, T-walls    |       |
//   +-------+------------------- HOUSING ----------------------+-------+
//
// Every visible thing is architecture on the photo surfaces (city_brick, city_asphalt, city_pavement,
// city_concrete), a real CC0 kit prop (kit_*) or a CC0 photo decal (photo_*): no procedural props and no
// painted decals; the overhead wires are the one modelled exception. Cover keeps the house's
// heights (CONTRACT 5.4): kneel shoot-over 0.8-1.0 m (Jersey barriers, sandbags, crates,
// planters, the shop counter), kneel-hide 1.2-1.4 m (covered cars, tall crates, a cabinet on its plinth,
// a tall barrier on its kerb) and full cover from 1.6 m (T-walls, kiosks, the checkpoint hut). The two
// raised places (the alley fire escape and the clinic over the street) stand at +3.2.
//
// Known bot limitation (2026-11-30, the lead accepted it; the geometry is laid out for people, not
// bent for bots): bots play this as a two-lane map. Over 300 bot-only matches (tools/bot-audit,
// --occupancy) they spent about 4% of their time in Shutter Alley (the street and the arch about 65%
// and 14%), because they fight from cover and hold vantages where the contact is. Nine variants
// (spawns, chicane, a second pass, a wider mouth, lane-weighted pushes, lane vantages) moved the alley by
// at most a point. People are expected to use its flank.

import { MapBuilder } from './builder.js';
import { SOLID } from '../constants.js';

const BLURB = 'Quarantined city block on a cold morning. A shuttered alley with a fire escape, a checkpoint street and a walled car park.';

const F1 = 3.2;
const CEIL = 14;

const SODIUM = 0xffb060;
const WARM = 0xffe2b8;
const COOL = 0xe7eef8;

const BRICK = 'city_brick';
const CONC = 'city_concrete';
const ROAD = 'city_asphalt';
const PAVE = 'city_pavement';

/** Hidden steel decking under the fire-escape model: sounds like steel, never drawn, no bullet holes. */
const DECK = SOLID.NO_RENDER | SOLID.NO_DECAL;

// Building blocks of the west half: [x0, z0, x1, z1, height].
// The factory runs on over the gate yards to the boundary: no dead corner of a yard to see into.
const FACTORY = [-46, -36, 0, -31, 8.4];
const MASS_A = [-37, -23, -27, -12, 11.2];
const PASS = [-27, -23, -24, -12, 9.6];
const MASS_B = [-24, -23, -7, -12, 9.6];
const WASH_MASS = [-37, 6, -22, 16, 8.0];
const WASH = [-22, 6, -11, 16, 7.2];
const CLINIC = [-11, 6, -3, 16, 7.2];
const HOUSING = [-37, 32, 0, 36, 10.4];

/** The three lanes (z bands), for the tests. */
export const LANES = Object.freeze({
  alley: Object.freeze([-31, -23]),
  street: Object.freeze([-12, 6]),
  courtyard: Object.freeze([16, 32]),
});

/**
 * The cover the brief places, west half (the mirror doubles every row but the centre ones):
 * [name, x, z, class, centre, floor y]. Class: 'kneel' shoot-over 0.8-1.0 m, 'hide' kneel-hide 1.2-1.4 m,
 * 'full' at least 1.6 m. tests/map-cordon-design measures the top of what stands at each point.
 */
export const COVER = Object.freeze([
  ['alley crates', -32.4, -30.3, 'kneel'],
  ['alley drum', -32.0, -29.55, 'kneel'],
  ['alley cabinet', -28.6, -23.28, 'hide'],
  ['alley tall crates', -19.6, -30.6, 'hide'],
  ['alley crates by the stair', -10.9, -23.4, 'kneel'],
  ['loading dock A', -23.75, -33.05, 'kneel'],
  ['loading dock B', -11.75, -33.05, 'kneel'],
  ['bin store', -7.6, -29.1, 'full'],
  ['annexe', 0, -25.5, 'full', true],
  ['garage pass crates', -26.4, -17.5, 'hide'],
  ['shop counter', -2, -16.3, 'kneel', true],
  ['shop partition', -3.8, -19.8, 'full'],
  ['kiosk', -29, -9.7, 'full'],
  ['guard booth', -19.8, -8.05, 'full'],
  ['street car', -28.8, 2.0, 'hide'],
  ['jersey line A', -8.7, -4.85, 'kneel'],
  ['jersey line B', -15.7, 0.35, 'kneel'],
  ['hut nest barrier', -3.4, 0.9, 'hide'],
  ['hut nest crates', -4.2, -0.5, 'hide'],
  ['checkpoint hut', 0, -1, 'full', true],
  ['mouth T-wall', -31.2, -3.75, 'full'],
  ['mouth crates', -35.4, 4.6, 'kneel'],
  ['pavement planters', -20.5, 4.35, 'kneel'],
  ['courtyard car west', -30.8, 18.1, 'hide'],
  ['courtyard car east', -19.8, 18.1, 'hide'],
  ['courtyard sandbags', -24.0, 27.6, 'kneel'],
  ['courtyard crates', -13.0, 19.9, 'kneel'],
  ['courtyard tall crates', -35.05, 25.6, 'hide'],
  ['substation', -7.25, 28.75, 'full'],
  ['courtyard kiosk', -5.5, 17.6, 'full'],
  ['centre T-walls', 0, 23, 'full', true],
  ['planter line', -32.125, 23.5, 'kneel'],
  ['corner crates', -29.4, 30.1, 'kneel'],
  ['clinic crates', -7.0, 11.35, 'hide', false, F1],
]);

/** @returns {import('../types.js').MapDef} */
export function build() {
  const b = new MapBuilder({ id: 'cordon', name: 'Cordon', blurb: BLURB });
  b.bounds([-46, -0.5, -36], [46, CEIL, 36]);
  b.lighting({
    timeOfDay: 'overcast morning',
    skyMeasured: { irradiance: 4.895253298624084, median: 0.2828594148159027, rgb: [4.253, 4.962, 6.126] },
    // A white sun high behind thin cloud, from the south so neither gate is favoured (2026-11-30, the
    // first stills: a low dim sun left the streets near black under a deep blue sky; then 45 degrees up,
    // so the lanes' floors and the lower floors of the sunny side take it).
    sunDir: [0, 0.74, 0.67],
    sunColor: 0xe6e9ee,
    // firstmin-2's look holds on every map: the sky's fill at most 0.36 of the sun, so the shade side reads as
    // shade (tests/engine-render); the overcast is in the pale, clouded sky and the cool grade.
    sunIntensity: 3.6,
    // Overcast: a hazy, pale sky (high turbidity, little Rayleigh blue).
    skyTurbidity: 18,
    skyRayleigh: 0.35,
    skyMie: 0.03,
    skyMieG: 0.86,
    // A grey deck of cloud over the pale sky (the three Sky addon's clouds, visible sky only).
    skyClouds: 0.85,
    // Most of the light is sky fill, and the shade stays readable.
    // A shade floor instead of firstmin-2's sky-fill cap (tests/engine-render SHADE_FLOOR; the lead,
    // 2026-11-30): in lanes this narrow half the frame is a wall facing away from the sun, and capped it
    // went near black. More sky, and the warm light off the asphalt and the sunlit brick (groundBounce).
    ambientIntensity: 2.6,
    interiorAmbient: 0.26,
    groundBounce: { color: 0x9a7a62, intensity: 10 },
    fogColor: 0xa9aeb3,
    // 7-8% haze at 40 m (firstmin-2): the distance reads, and the generated blocks outside the walls soften.
    fogDensity: 0.0071,
    exposure: 1.32,
    // Audit next tier: Cordon stays the muted one — saturation 0.88, no contrast push, a steel
    // split, and the weakest glare (the sun is a white disc behind cloud).
    grade: { temperature: -0.14, tint: 0, contrast: 1.12, saturation: 0.88, splitShadow: [-0.025, 0.002, 0.038], splitLight: [0.02, 0.006, -0.022], sunGlare: 0.15, vignette: 0.34 },
    windDir: [0.6, 0.8],
    windStrength: 0.25,
    dust: 0.06,
    ambience: 'harbour',
    backdrop: 'city',
  });

  b.perimeter({ height: 6, thickness: 0.6, surface: BRICK, tint: 0 });
  floors(b);
  centre(b);

  b.mirror('x', (mb) => {
    gate(mb);
    factory(mb);
    northRow(mb);
    fireEscape(mb);
    alley(mb);
    street(mb);
    southRow(mb);
    courtyard(mb);
    housing(mb);
    spawns(mb);
    zones(mb);
    lights(mb);
    dress(mb);
  });

  b.zone('alley_c', 'SHUTTER ALLEY', [-7, -36], [7, -23]);
  b.zone('shop_c', 'CORNER SHOP', [-7, -23], [7, -12]);
  b.zone('street_c', 'CHECKPOINT', [-7, -12], [7, 6]);
  b.zone('arch_c', 'ARCH', [-7, 6], [7, 16]);
  b.zone('court_c', 'COURTYARD', [-7, 16], [7, 36]);
  b.siteOf('street_c');
  b.siteOf('arch_c'); // Demolition site B (Tier 2.1)
  // Stronghold hardpoints (6.11): the centre column, shutter alley to courtyard.
  b.hardpointOf('alley_c').hardpointOf('street_c').hardpointOf('arch_c').hardpointOf('court_c');

  // Menu fly-through (and the owner checkpoint's drone loop): a drone down the alley and back up the
  // street at 7-7.5 m (over the street's service wires, under the eaves), turning through both gate
  // yards (no roof hop: across the roofs it is flat grey). Under the menu's pace (tests/netplay-camera:
  // 3.3 m/s, at most 100 s).
  b.cinematic([
    { pos: [-28, 7.5, -27], look: [5, 4, -27] },
    { pos: [24, 7.5, -27], look: [44, 4, -22] },
    { pos: [42, 8.5, -22], look: [40, 0, -4] },
    { pos: [41.5, 8, -8], look: [26, 1.5, -2] },
    { pos: [26, 7.5, -1.5], look: [0, 3, -1.5] },
    { pos: [-24, 7.5, -1.5], look: [-42, 5, -8] },
    { pos: [-40.5, 7.5, -8], look: [-40, 5, -24] },
    { pos: [-40, 7.5, -22], look: [-28, 4, -27] },
  ]);
  return b.finish();
}

// ------------------------------------------------------------- helpers ---

/**
 * A solid block with box-shaped voids cut out of it (interiors, passages, doors, windows). A void
 * may give its ceiling (`ceil`) or floor (`floor`) another surface: the 0.3 m above or the 0.2 m
 * below it then takes that surface, the rest of the block keeps its own.
 * @param {{min: number[], max: number[], ceil?: string, floor?: string}[]} voids
 */
function carve(b, min, max, surface, voids, kind = 'wall') {
  let boxes = [{ min: min.slice(), max: max.slice(), surface }];
  const cut = (q, axis, lo, hi, s) => {
    const m = q.min.slice();
    const M = q.max.slice();
    m[axis] = lo;
    M[axis] = hi;
    return { min: m, max: M, surface: s || q.surface };
  };
  for (const v of voids) {
    const next = [];
    for (const q of boxes) {
      const hit = [0, 1, 2].every((a) => Math.min(q.max[a], v.max[a]) - Math.max(q.min[a], v.min[a]) > 0.001);
      if (!hit) {
        next.push(q);
        continue;
      }
      let r = q;
      for (const a of [0, 2]) {
        if (r.min[a] < v.min[a]) next.push(cut(r, a, r.min[a], v.min[a]));
        if (r.max[a] > v.max[a]) next.push(cut(r, a, v.max[a], r.max[a]));
        r = cut(r, a, Math.max(r.min[a], v.min[a]), Math.min(r.max[a], v.max[a]));
      }
      if (r.min[1] < v.min[1]) {
        const y = v.floor ? Math.max(r.min[1], v.min[1] - 0.2) : r.min[1];
        if (y > r.min[1]) next.push(cut(r, 1, r.min[1], y));
        next.push(cut(r, 1, y, v.min[1], v.floor));
      }
      if (r.max[1] > v.max[1]) {
        const y = v.ceil ? Math.min(r.max[1], v.max[1] + 0.3) : r.max[1];
        next.push(cut(r, 1, v.max[1], y, v.ceil));
        if (y < r.max[1]) next.push(cut(r, 1, y, r.max[1]));
      }
    }
    boxes = next;
  }
  for (const q of boxes) b.box(q.min, q.max, q.surface, { kind });
  roofCap(b, min, max);
}

/** Roof tone: weathered dark concrete over the brick masses (first stills: brick roofs read wrong from the drone). */
const ROOF_TINT = 0x6f6a62;
/**
 * A building mass's roof: a thin cast-concrete deck laid over its top (a trim: nothing collides with it;
 * the lids keep players off roofs). Only for masses tall enough to be buildings.
 */
function roofCap(b, min, max) {
  if (max[1] < 4.5) return;
  b.trim([min[0], max[1], min[2]], [max[0], max[1] + 0.04, max[2]], CONC, { tint: ROOF_TINT });
}

/** A void [x0, y0, z0] .. [x1, y1, z1] for carve(). */
function hole(x0, y0, z0, x1, y1, z1, opts = {}) {
  return { min: [x0, y0, z0], max: [x1, y1, z1], ...opts };
}

/** Player clip from y0 to the ceiling of the bounds over a footprint: nobody stands on what is under it. */
function lid(b, x0, y0, z0, x1, z1) {
  b.clip([x0, y0, z0], [x1, CEIL, z1]);
}

/**
 * A wall fixture (kit_shutter_*, kit_aircon, kit_*_light, kit_wall_lamp): its origin on the wall
 * face, turned to face away from the wall. `face` is the wall's outward side: n (-Z), s (+Z),
 * w (-X), e (+X).
 */
function fix(b, type, x, y, z, face) {
  b.prop(type, x, y, z, { n: 0, s: 180, w: 90, e: -90 }[face]);
}

/** Lengths of [a0, a1] left between holes ([h0, h1] along the same axis). */
function spans(a0, a1, holes) {
  const cuts = holes.filter((h) => h[1] > a0 && h[0] < a1).sort((p, q) => p[0] - q[0]);
  const out = [];
  let cursor = a0;
  for (const h of cuts) {
    if (h[0] - cursor > 0.3) out.push([cursor, h[0]]);
    cursor = Math.max(cursor, h[1]);
  }
  if (a1 - cursor > 0.3) out.push([cursor, a1]);
  return out;
}

/** What a facade front is: [kit prop, width, height, sill]. tag: a narrow tagged shutter over the plinth; it stays unregistered as an opening (see facade()). */
const FRONTS = Object.freeze({
  door: ['kit_door', 1.12, 2.26, 0],
  glass: ['kit_door_glass', 1.48, 2.81, 0],
  shop: ['kit_shopfront', 2.84, 2.02, 0.45],
  tag: ['kit_shutter_graffiti', 0.98, 1.55, 0.45],
});

/** A fixed pseudo-random 0..1 per window, integer maths only (the two halves differ: the mirror does not repeat them). */
function pick(b, a, y, face) {
  let h = (Math.round(a * 100) * 73856093) ^ (Math.round(y * 100) * 19349663) ^ (Math.round(face * 100) * 83492791) ^ (b.isMirrored ? 0x5bd1e995 : 0);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * Overhead wires: thin catenaries between poles and walls (modelling, like the walls; the lead,
 * 2026-11-30). Decals are CC0 photos only (the photo_* kinds, CONTRACT 9.7): the engine's painted
 * ones are generated art, which the owner rejects.
 */
const wire = (b, a, c, opts) => b.cable(a, c, opts);

/**
 * Dressing on one facade: a concrete plinth course, a string course over the ground floor, a
 * coping at the top, windows in rows, street fronts, downpipes, and grime where the wall meets the
 * ground. axis 'z': the face is the plane z = face, running along x from a0 to a1; axis 'x': the plane
 * x = face, running along z. dir: the side the face looks to (+1 or -1). holes: [a0, a1, y0, y1]
 * openings the courses stop at. windows: [[a, y, kind?], ...] bottom centre of each window: glazed
 * (kit_window in brick jambs under a concrete lintel, on a concrete sill) or shuttered (kit_shutter_low
 * over a sill), about one in four shuttered unless `kind` says. fronts: [[a, kind], ...] FRONTS at the
 * ground floor, only over a real opening carved into the mass behind them. pipes: [a, ...] downpipes from the ground to a hopper under the coping. courses: false
 * for the upper wall a block shows over a lower neighbour (the coping only). coping: false for a small
 * building whose roof slab is its coping (kiosk()).
 */
function facade(b, { axis, face, dir, a0, a1, top, holes = [], windows = [], fronts = [], pipes = [], courses = true, coping = true }) {
  const off = 0.006;
  const put = (u0, u1, y0, y1, proud, surface = CONC) => {
    const f0 = dir > 0 ? face + off : face - off - proud;
    const f1 = dir > 0 ? face + off + proud : face - off;
    if (axis === 'z') b.trim([u0, y0, f0], [u1, y1, f1], surface);
    else b.trim([f0, y0, u0], [f1, y1, u1], surface);
  };
  const cuts = holes.concat(fronts.map(([a, kind]) => {
    const [, w, h, sill] = FRONTS[kind];
    return [a - w / 2 - 0.14, a + w / 2 + 0.14, sill, sill + h + 0.22];
  }));
  const course = (y0, y1, proud) => {
    const at = cuts.filter((h) => h[3] > y0 && h[2] < y1).map((h) => [h[0], h[1]]);
    for (const [u0, u1] of spans(a0, a1, at)) put(u0, u1, y0, y1, proud);
  };
  if (courses) course(0, 0.42, 0.03);
  if (courses && top > 4.5) course(3.55, 3.7, 0.05);
  if (coping) put(a0, a1, top - 0.24, top + 0.04, 0.08);
  const side = axis === 'z' ? (dir > 0 ? 's' : 'n') : dir > 0 ? 'e' : 'w';
  const at = (type, a, y) => (axis === 'z' ? fix(b, type, a, y, face, side) : fix(b, type, face, y, a, side));
  const wall = (kind, a, y, w, h, opacity) => {
    const pos = axis === 'z' ? [a, y, face] : [face, y, a];
    b.decal(kind, pos, { normal: axis === 'z' ? [0, 0, dir] : [dir, 0, 0], size: [w, h], opacity });
  };
  // A reveal: brick jambs flush with the frame's lip, a concrete lintel over it.
  const reveal = (a, y, w, h, depth) => {
    put(a - w / 2 - 0.12, a - w / 2, y, y + h, depth, BRICK);
    put(a + w / 2, a + w / 2 + 0.12, y, y + h, depth, BRICK);
    put(a - w / 2 - 0.16, a + w / 2 + 0.16, y + h, y + h + 0.2, depth + 0.02);
  };
  for (const [a, y, kind] of windows) {
    const r = pick(b, a, y, face);
    if ((kind || (r < 0.26 ? 'shutter' : 'glass')) === 'shutter') {
      at('kit_shutter_low', a, y);
      put(a - 0.9, a + 0.9, y - 0.1, y - 0.02, 0.12);
    } else {
      at('kit_window', a, y);
      reveal(a, y, 1.56, 1.745, 0.22);
      put(a - 0.94, a + 0.94, y - 0.09, y, 0.3);
      // A leak off some of the sills.
      if (r > 0.74) wall('photo_streak', a + (r - 0.87) * 1.4, y - 0.78, 0.34, 1.3, 0.7);
    }
  }
  for (const [a, kind] of fronts) {
    const [type, w, h, sill] = FRONTS[kind];
    at(type, a, sill);
    if (kind !== 'tag') reveal(a, sill, w, h, kind === 'glass' ? 0.26 : 0.24);
    // Register the real carve behind the front as an opening (DS237 pattern: explicit registration,
    // census does not guess facade props). A door front is a door; a shopfront is clipped (DS237
    // pattern, clip: true). Centre on the hole (face - dir * 0.15), not the prop seated on the face.
    // The tag front overlays the corner shop's already-registered clipped pane at (-6, -22.85):
    // registering it too would double-count that pane, so it stays unregistered by design.
    if (kind === 'door' || kind === 'glass' || kind === 'shop') {
      const c = face - dir * 0.15;
      const at3 = axis === 'z' ? [a, sill + h / 2, c] : [c, sill + h / 2, a];
      // frame: CONC explicitly: Cordon's photo-surface rule overrides the builder's clip default (metal_plate).
      b.opening({ at: at3, axis, width: w, sill, head: sill + h, thickness: 0.3, surface: CONC, frame: CONC, kind: kind === 'shop' ? 'window' : 'door', clip: kind === 'shop' });
    }
  }
  // Downpipes: three metres of pipe at a time from the ground, the hopper under the coping.
  for (const a of pipes) {
    const head = top - 0.62;
    for (let y = 0; y + 3 <= head + 1e-6; y += 3) at('kit_pipe', a, y);
    if (head % 3 > 0.02) at('kit_pipe', a, head - 3);
    at('kit_pipe_head', a, head);
  }
  // Rain and moss streaks hanging off the coping.
  if (coping && courses && top > 4.5) {
    for (let a = a0 + 2.5; a < a1 - 2; a += 7.5) {
      const r = pick(b, a, top, face + 1);
      if (r < 0.3) continue;
      const w = 3.4 + r * 1.8;
      wall('photo_streaks', Math.min(a1 - w / 2, a + (r - 0.5) * 3), top - 0.24 - 1.0, w, 2.0, 0.55 + r * 0.3);
    }
  }
}

/** Window rows: every position at every height, minus those `skip` rules out. */
/**
 * @param {number[]} xs @param {number[]} ys
 * @param {(x: number, y: number) => boolean} [skip]
 */
function grid(xs, ys, skip = () => false) {
  const out = [];
  for (const y of ys) for (const x of xs) if (!skip(x, y)) out.push([x, y]);
  return out;
}

/**
 * Precast T-wall run along `axis` ('x' or 'z') on the line `c`, from a0 to a1: a 1 m foot, a
 * 0.36 m panel to `h`, panels of about 1.5 m alternately 0.12 m taller, lidded above.
 */
function tWall(b, axis, c, a0, a1, h = 3.0) {
  const n = Math.max(1, Math.round((a1 - a0) / 1.5));
  const step = (a1 - a0) / n;
  const at = (u0, u1, w0, w1, y0, y1) => (axis === 'x' ? b.box([u0, y0, w0], [u1, y1, w1], CONC, { kind: 'block' }) : b.box([w0, y0, u0], [w1, y1, u1], CONC, { kind: 'block' }));
  at(a0, a1, c - 0.5, c + 0.5, 0, 0.3);
  for (let i = 0; i < n; i++) at(a0 + i * step, a0 + (i + 1) * step, c - 0.18, c + 0.18, 0.3, h + (i % 2) * 0.12);
  if (axis === 'x') lid(b, a0, h, c - 0.5, a1, c + 0.5);
  else lid(b, c - 0.5, h, a0, c + 0.5, a1);
  // Rain streaks down both faces (CC0 photo decals): a precast run that has stood out a winter or two.
  const mid = (a0 + a1) / 2;
  const w = Math.min(a1 - a0 - 0.2, 4.2);
  for (const side of [-1, 1]) {
    const f = c + side * 0.18;
    const pos = axis === 'x' ? [mid, h - 0.75, f] : [f, h - 0.75, mid];
    const normal = axis === 'x' ? [0, 0, side] : [side, 0, 0];
    b.decal('photo_streaks', pos, { normal, size: [w, 1.4], opacity: 0.7 });
  }
}

/** A small brick (or concrete) building: kiosk, bin store, substation, annexe; a concrete roof slab, lidded. */
function kiosk(b, x0, z0, x1, z1, h, surface = BRICK) {
  b.box([x0, 0, z0], [x1, h, z1], surface, { kind: 'block' });
  b.box([x0 - 0.06, h, z0 - 0.06], [x1 + 0.06, h + 0.18, z1 + 0.06], CONC, { kind: 'block' });
  lid(b, x0 - 0.06, h + 0.18, z0 - 0.06, x1 + 0.06, z1 + 0.06);
}

/** A run of props of one type, evenly from a0 to a1 along x (yaw 0) or z (yaw 90). */
function row(b, type, axis, c, a0, a1, n) {
  const step = (a1 - a0) / n;
  for (let i = 0; i < n; i++) {
    const a = a0 + (i + 0.5) * step;
    if (axis === 'x') b.prop(type, a, 0, c, 0);
    else b.prop(type, c, 0, a, 90);
  }
}

// ---------------------------------------------------------------- ground ---

function floors(b) {
  b.box([-46, -1, -36], [-37, 0, 36], ROAD, { kind: 'floor' });
  b.box([37, -1, -36], [46, 0, 36], ROAD, { kind: 'floor' });
  const bands = [
    [-36, -31, CONC],
    [-31, -23, ROAD],
    [-23, -12, CONC],
    [-12, -9.5, PAVE],
    [-9.5, 3.5, ROAD],
    [3.5, 6, PAVE],
    [6, 16, CONC],
    [16, 32, ROAD],
    [32, 36, CONC],
  ];
  for (const [z0, z1, s] of bands) b.box([-37, -1, z0], [37, 0, z1], s, { kind: 'floor' });
  // Kerbs along the road: a 0.12 m step, part of the floor.
  b.box([-37, 0, -9.75], [37, 0.12, -9.5], CONC, { kind: 'floor' });
  b.box([-37, 0, 3.5], [-1.5, 0.12, 3.75], CONC, { kind: 'floor' });
  b.box([1.5, 0, 3.5], [37, 0.12, 3.75], CONC, { kind: 'floor' });
}

// ---------------------------------------------------------------- centre ---

function centre(b) {
  // Corner shop: the ground floor of the north row, alley doors behind the stockroom partitions,
  // one street door and two windows with 0.9 m sills (clipped: you shoot out, you do not climb out).
  carve(b, [-7, 0, -23], [7, 9.6, -12], BRICK, [
    hole(-6.7, 0, -22.7, 6.7, 3.6, -12.3, { ceil: CONC }),
    hole(-5.2, 0, -23, -3.6, 2.3, -22.7),
    hole(3.6, 0, -23, 5.2, 2.3, -22.7),
    hole(-6.5, 0.45, -23, -5.5, 2.0, -22.7),
    hole(-0.74, 0, -12.3, 0.74, 2.81, -12),
    hole(-6, 0.9, -12.3, -3, 2.2, -12),
    hole(3, 0.9, -12.3, 6, 2.2, -12),
  ]);
  b.clip([-6.5, 0.45, -23], [-5.5, 2.0, -22.7]);
  b.clip([-6, 0.9, -12.3], [-3, 2.2, -12]);
  b.clip([3, 0.9, -12.3], [6, 2.2, -12]);
  // Registered openings, so the trim bars these panes like every other clipped window (CRITIQUE 3.3).
  // frame: CONC explicitly (the photo-surface rule above), not the builder's clip default.
  b.opening({ at: [-6, 1.225, -22.85], axis: 'x', width: 1.0, sill: 0.45, head: 2.0, thickness: 0.3, surface: CONC, frame: CONC, clip: true });
  b.opening({ at: [-4.5, 1.55, -12.15], axis: 'x', width: 3.0, sill: 0.9, head: 2.2, thickness: 0.3, surface: CONC, frame: CONC, clip: true });
  b.opening({ at: [4.5, 1.55, -12.15], axis: 'x', width: 3.0, sill: 0.9, head: 2.2, thickness: 0.3, surface: CONC, frame: CONC, clip: true });
  // The counter (0.95 m): a kneeling player behind it shoots over it with the head showing.
  b.box([-4, 0, -16.6], [4, 0.87, -16], BRICK, { kind: 'block' });
  b.box([-4.05, 0.87, -16.65], [4.05, 0.95, -15.95], CONC, { kind: 'block' });
  // Stockroom partitions (full cover) between the alley doors and the counter, clipped to the ceiling.
  for (const [x0, x1] of [[-5.6, -2], [2, 5.6]]) {
    b.box([x0, 0, -20], [x1, 2.4, -19.6], BRICK, { kind: 'wall' });
    b.clip([x0, 2.4, -20], [x1, 3.6, -19.6]);
  }
  b.light([0, 3.3, -17.5], { color: WARM, intensity: 30, range: 11, fixture: 'none' });
  facade(b, { axis: 'z', face: -23, dir: -1, a0: -7, a1: 7, top: 9.6, holes: [[-5.2, -3.6, 0, 2.3], [3.6, 5.2, 0, 2.3]], windows: grid([-5, 0, 5], [4.2, 7.2]), fronts: [[-6.0, 'tag']], pipes: [-6.6] });
  facade(b, { axis: 'z', face: -12, dir: 1, a0: -7, a1: 7, top: 9.6, holes: [[-6, 6, 0, 2.3]], windows: grid([-5, 0, 5], [4.2, 7.2]), fronts: [[0, 'glass']], pipes: [6.6] });
  fix(b, 'kit_wall_lamp', -1.7, 2.3, -12, 's');
  // The corner shop is still trading: its sign, the morning's delivery, a camera over the door.
  b.prop('kit_chalkboard', 1.9, 0, -11.15, 0);
  b.prop('kit_boxes', -6.3, 0, -11.45, 6);
  b.prop('kit_crates_plastic', 6.35, 0, -11.55, 0);
  fix(b, 'kit_camera', 1.6, 2.55, -12, 's');

  // The annexe off the shop's back wall closes the middle of the alley (the spike's box truck). It
  // stands 4.6 m, so the fire escapes (eye at 4.8 m) watch their own half of the alley, not the far gate.
  kiosk(b, -3, -28, 3, -23, 4.6);
  facade(b, { axis: 'z', face: -28, dir: -1, a0: -3, a1: 3, top: 4.6, windows: [[0, 2.45, 'glass']], courses: false, coping: false });
  fix(b, 'kit_shutter_wide', 0, 0, -28, 'n');
  fix(b, 'kit_aircon', 2.0, 1.75, -28, 'n');
  fix(b, 'kit_security_light', -2.0, 2.3, -28, 'n');

  // Factory and housing centre bays.
  facade(b, { axis: 'z', face: -31, dir: 1, a0: -1, a1: 1, top: 8.4, windows: [[0, 5.2]] });
  facade(b, { axis: 'z', face: 32, dir: -1, a0: -1, a1: 1, top: 10.4, windows: [[0, 4.2], [0, 7.4]] });

  // Checkpoint hut across the road: the only way past it on foot is the north gate (4.5 m, on the
  // pavement side) or the arch behind it.
  b.box([-1.5, 0, -7.5], [1.5, 2.9, 6], CONC, { kind: 'block' });
  b.box([-1.6, 2.9, -7.6], [1.6, 3.06, 6], CONC, { kind: 'block' });
  lid(b, -1.6, 3.06, -7.6, 1.6, 6);
  // The guards' windows down both long sides (one west, one east still shuttered); the hut is solid.
  facade(b, { axis: 'x', face: -1.5, dir: -1, a0: -7.5, a1: 6, top: 2.9, windows: [[-4.5, 0.85, 'glass'], [-0.5, 0.85, 'shutter']], courses: false, coping: false });
  facade(b, { axis: 'x', face: 1.5, dir: 1, a0: -7.5, a1: 6, top: 2.9, windows: [[-4.5, 0.85, 'shutter'], [-0.5, 0.85, 'glass']], courses: false, coping: false });
  fix(b, 'kit_aircon', 0.6, 1.4, -7.5, 'n');
  fix(b, 'kit_security_light', -0.7, 2.4, -7.5, 'n');
  fix(b, 'kit_wall_lamp', 0, 2.3, 6, 's');
  // The checkpoint: a camera watching each approach.
  for (const x of [-1.5, 1.5]) fix(b, 'kit_camera', x, 2.6, -7.1, x < 0 ? 'w' : 'e');

  // The arch: a roofed passage from the street to the courtyard under the south row.
  b.box([-3, 4.2, 6], [3, 4.5, 16], CONC, { kind: 'wall' });
  b.box([-3, 4.5, 6], [3, 7.2, 16], BRICK, { kind: 'wall' });
  roofCap(b, [-3, 4.5, 6], [3, 7.2, 16]);
  facade(b, { axis: 'z', face: 6, dir: -1, a0: -3, a1: 3, top: 7.2, holes: [[-3, 3, 0, 4.2]], windows: [[0, 5.0]] });
  facade(b, { axis: 'z', face: 16, dir: 1, a0: -3, a1: 3, top: 7.2, holes: [[-3, 3, 0, 4.2]], windows: [[0, 5.0]] });
  fix(b, 'kit_wall_lamp', -3, 2.6, 9, 'e');
  fix(b, 'kit_wall_lamp', 3, 2.6, 13, 'w');
  b.prop('kit_trash_bags', -2.3, 0, 14.6, 0);
  b.light([0, 3.9, 11], { color: WARM, intensity: 22, range: 9, fixture: 'none' });

  // Courtyard centre: a T-wall line where the burnt bus stood, sandbags at both ends.
  tWall(b, 'z', 0, 18, 28, 3.0);
  b.prop('kit_sandbags', 0, 0, 17.55, 0);
  b.prop('kit_sandbags', 0, 0, 28.45, 0);

  // The street's wires across the middle span (dress() hangs the rest).
  for (const dz of [-0.5, 0.5]) wire(b, [-6.5, 5.78, -10.3 + dz], [6.5, 5.78, -10.3 + dz], { sag: 0.45, thickness: 0.022 });
  wire(b, [-6.5, 4.7, -10.2], [6.5, 4.7, -10.2], { sag: 0.6, thickness: 0.03 });

  // Centre-line spawns, authored once so the mirror does not double them.
  b.spawn('ffa', 0, 0, -14.6, 180);
}

// ------------------------------------------------------------------ gate ---

function gate(b) {
  // Baffles in front of each lane mouth: no spawn looks down a lane.
  tWall(b, 'z', -38.3, -31, -25.0, 3.2);
  tWall(b, 'z', -38.3, -8.4, 2.6, 3.2);
  tWall(b, 'z', -38.3, 19, 28, 3.2);
  // Each spawn group stands in a bay of T-walls open toward its baffle, and the walks between the
  // bays zig-zag (the west and east runs overlap in x): no spawn looks across the yard into another
  // lane, and the yard is not one 70 m firing lane.
  const west = [-21.5, -10.5, 5.5, 16.5];
  for (const z of west) tWall(b, 'x', z, -46, -40.5, 3.0);
  tWall(b, 'x', -17.5, -41.5, -37, 3.0);
  tWall(b, 'x', 11, -41.5, -37, 3.0);
  facade(b, { axis: 'x', face: -46, dir: 1, a0: -30.9, a1: 36, top: 6, holes: west.map((z) => [z - 0.5, z + 0.5, 0, 3.2]) });
  fix(b, 'kit_security_light', -46, 4.2, -27, 'e');
  fix(b, 'kit_security_light', -46, 4.2, -2, 'e');
  fix(b, 'kit_security_light', -46, 4.2, 23.5, 'e');
  b.prop('kit_barrel', -45.4, 0, -22.4, 0);
  b.prop('kit_barrel', -44.6, 0, -22.4, 0);
  b.prop('kit_crates', -45.3, 0, 35.3, 0);
  b.prop('kit_trash_bags', -45.3, 0, -20.5, 0);
  b.prop('kit_hydrant', -42.6, 0, 13.6, 0);
}

// --------------------------------------------------------------- factory ---

function factory(b) {
  const [x0, z0, x1, z1, h] = FACTORY;
  const bays = [[-26, -21.5], [-14, -9.5]];
  carve(b, [x0, 0, z0], [x1, h, z1], BRICK, bays.map(([a, c]) => hole(a, 0, -33.5, c, 3.75, z1, { ceil: CONC })));
  for (const [a, c] of bays) {
    // Loading dock (0.9 m) under two roller shutters.
    b.box([a + 0.15, 0, -33.5], [c - 0.15, 0.9, -32.6], CONC, { kind: 'block' });
    fix(b, 'kit_shutter_wide', a + 1.2, 0.9, -33.5, 's');
    fix(b, 'kit_shutter_wide', c - 1.2, 0.9, -33.5, 's');
    fix(b, 'kit_security_light', (a + c) / 2, 4.15, z1, 's');
  }
  facade(b, {
    axis: 'z', face: z1, dir: 1, a0: x0, a1: -1, top: h,
    holes: bays.map(([a, c]) => [a, c, 0, 3.75]),
    windows: grid([-43, -39, -35, -31, -27, -23.75, -19, -15, -11.75, -7, -3], [5.2]),
    pipes: [-37.2, -20.5],
  });
  fix(b, 'kit_security_light', -41.5, 4.15, z1, 's');
  fix(b, 'kit_camera', -20.9, 4.0, z1, 's');
}

// ------------------------------------------------------------- north row ---

function northRow(b) {
  // Mass A, the garage pass (roofed, 3 m wide) and mass B with the fire-escape stair hall.
  {
    const [x0, z0, x1, z1, h] = MASS_A;
    b.box([x0, 0, z0], [x1, h, z1], BRICK, { kind: 'wall' });
    roofCap(b, [x0, 0, z0], [x1, h, z1]);
  }
  {
    const [x0, z0, x1, z1, h] = PASS;
    carve(b, [x0, 0, z0], [x1, h, z1], BRICK, [hole(x0, 0, z0, x1, 3.6, z1, { ceil: CONC })]);
  }
  {
    const [x0, z0, x1, z1, h] = MASS_B;
    carve(b, [x0, 0, z0], [x1, h, z1], BRICK, [
      hole(-22.2, 0, -22.7, -16.1, 5.8, -21.3, { ceil: CONC }),
      hole(-16.1, F1, -22.7, -14.2, 5.8, -21.3, { ceil: CONC, floor: CONC }),
      hole(-22.0, 0, -23, -20.8, 2.3, -22.7),
      hole(-15.8, F1, -23, -14.6, F1 + 2.2, -22.7),
    ]);
  }
  b.stairs({ at: [-20.6, 0, -22.0], dir: '+x', rise: F1, run: 4.5, width: 1.4, surface: CONC });

  const north = [-35, -31, -25.5, -21.5, -17.5, -13.5, -9.5];
  const deck = (x, y) => y < 5 && x > -20 && x < -13;
  facade(b, {
    axis: 'z', face: -23, dir: -1, a0: -37, a1: -7, top: 9.6,
    holes: [[-27, -24, 0, 3.6], [-22.0, -20.8, 0, 2.3], [-19.0, -14.2, 2.4, 5.4]],
    windows: grid(north, [4.2, 7.2], deck),
    fronts: [[-21.4, 'door']],
    pipes: [-33.9, -8.0],
  });
  facade(b, {
    axis: 'z', face: -12, dir: 1, a0: -37, a1: -7, top: 9.6,
    holes: [[-27, -24, 0, 3.6], [-30, -28, 0, 3.0]],
    windows: grid(north, [4.2, 7.2]),
    pipes: [-23.5, -7.5],
  });
  facade(b, { axis: 'x', face: -37, dir: -1, a0: -23, a1: -12, top: 11.2, windows: grid([-20, -15], [4.2, 7.2]), pipes: [-22.5] });
  // Mass A stands 1.6 m over its neighbours: its upper east wall shows.
  facade(b, { axis: 'x', face: -27, dir: 1, a0: -23, a1: -12, top: 11.2, courses: false });
  fix(b, 'kit_wall_lamp', -22.6, 2.4, -23, 'n');
  fix(b, 'kit_aircon', -33, 2.6, -23, 'n');
  fix(b, 'kit_aircon', -12, 2.6, -12, 's');
  fix(b, 'kit_aircon', -33.5, 2.7, -12, 's');
  fix(b, 'kit_wall_lamp', -24, 2.5, -17.5, 'w');
  fix(b, 'kit_fuse_box', -27.6, 1.25, -23, 'n');
  fix(b, 'kit_fuse_box', -31.2, 1.25, -12, 's');
  // Kneel-hide cover inside the pass: a finisher coming through it has to round the stack.
  b.prop('kit_crates_tall', -26.4, 0, -17.5, 90);
}

/**
 * The fire escape: the CC0 landing (kit_fire_escape, railed on its three open sides) on the alley
 * face of mass B at +3.2, reached through the stair hall behind it. Its deck is a hidden steel slab
 * at the model's grating (0.77 m over the model's base), its rails a 1.25 m player clip (taller
 * than a jump: a ledge you shoot from, not one you leave by).
 */
function fireEscape(b) {
  const x0 = -19.0;
  const x1 = -14.2;
  const zWall = -23;
  const zRail = -24.39;
  b.prop('kit_fire_escape', (x0 + x1) / 2, F1 - 0.772, zWall - 0.693, 180);
  b.box([x0, F1 - 0.2, zRail], [x1, F1, zWall], 'metal_plate', { kind: 'floor', flags: DECK });
  const top = F1 + 1.25;
  b.clip([x0, F1, zRail], [x1, top, zRail + 0.15]);
  b.clip([x0, F1, zRail + 0.15], [x0 + 0.15, top, zWall]);
  b.clip([x1 - 0.15, F1, zRail + 0.15], [x1, top, zWall]);
}

// ----------------------------------------------------------------- alley ---

function alley(b) {
  b.prop('kit_crates', -32.4, 0, -30.3, 0);
  b.prop('kit_barrel', -32.0, 0, -29.55, 0);
  b.box([-29.2, 0, -23.55], [-28.0, 0.12, -23], CONC, { kind: 'block' });
  b.prop('kit_utility_box', -28.6, 0.12, -23.28, 0);
  b.prop('kit_trash_can', -30.0, 0, -23.35, 0);
  b.prop('kit_crates_tall', -19.6, 0, -30.6, 0);
  b.prop('kit_crates', -10.9, 0, -23.4, 0);
  b.prop('kit_barrel', -26.6, 0, -30.6, 0);
  b.prop('kit_trash_can', -23.3, 0, -23.35, 0);
  b.prop('kit_trash_bags', -35.6, 0, -23.6, 0);
  b.prop('kit_trash_bags', -17.0, 0, -30.4, 0);
  // Bin store (the spike's skip): full cover against the factory, half the chicane.
  kiosk(b, -10.5, -31, -4.7, -27.2, 2.4);
  fix(b, 'kit_shutter_door', -7.6, 0, -27.2, 's');
  fix(b, 'kit_wall_lamp', -5.4, 2.0, -27.2, 's');
  b.prop('kit_trash_bags', -11.2, 0, -28.4, 0);
  b.prop('kit_trash_can', -11.0, 0, -29.6, 0);
}

// ---------------------------------------------------------------- street ---

function street(b) {
  // Kiosk against the north row near the mouth.
  kiosk(b, -30, -12, -28, -7.4, 2.6);
  fix(b, 'kit_shutter_wide', -28, 0.4, -9.7, 'e');
  // A concrete guard booth where the spike parked its van (full cover, the van's footprint), and a
  // T-wall run off the west mouth.
  kiosk(b, -22, -9, -17.6, -7.1, 2.6, CONC);
  facade(b, { axis: 'z', face: -7.1, dir: 1, a0: -22, a1: -17.6, top: 2.6, windows: [[-19.8, 0.62, b.isMirrored ? 'shutter' : 'glass']], courses: false, coping: false });
  fix(b, 'kit_camera', -17.6, 2.25, -7.35, 'e');
  fix(b, 'kit_aircon', -17.6, 1.2, -8.05, 'e');
  tWall(b, 'z', -31.2, -6.5, -1.0, 3.0);
  b.prop('kit_car', -28.8, 0, 2.0, 90);
  // Jersey lines A and B: kneel shoot-over, three barriers each.
  for (const z of [-6.42, -4.85, -3.28]) b.prop('kit_barrier', -8.7, 0, z, 90);
  for (const z of [-1.22, 0.35, 1.92]) b.prop('kit_barrier', -15.7, 0, z, 90);
  // The nest beside the hut: a tall barrier on its kerb and a tall crate stack (kneel-hide).
  b.box([-4.25, 0, 0.6], [-2.55, 0.15, 1.2], CONC, { kind: 'block' });
  b.prop('kit_barrier_tall', -3.4, 0.15, 0.9, 0);
  b.prop('kit_crates_tall', -4.2, 0, -0.5, 90);
  b.prop('kit_crates', -35.4, 0, 4.6, 90);
  b.prop('kit_planter', -21.6, 0, 4.35, 0);
  b.prop('kit_planter', -20.5, 0, 4.35, 0);
  b.prop('kit_planter', -17.6, 0, 4.35, 0);
  b.prop('kit_hydrant', -24.0, 0, -10.6, 0);
  b.prop('kit_hydrant', -6.0, 0, 4.6, 0);
  b.prop('kit_street_lamp', -13, 0, -10.7, 0);
  b.prop('kit_trash_can', -33.0, 0, -11.6, 0);
  b.prop('kit_trash_bags', -36.0, 0, 5.3, 0);
}

// ------------------------------------------------------------- south row ---

function southRow(b) {
  {
    const [x0, z0, x1, z1, h] = WASH_MASS;
    b.box([x0, 0, z0], [x1, h, z1], BRICK, { kind: 'wall' });
    roofCap(b, [x0, 0, z0], [x1, h, z1]);
  }
  // Laundromat (ground) with the stair up to the clinic (+3.2) along its street wall, and the
  // clinic over the street with one window (0.9 m sill above its floor, clipped).
  const clinic = hole(-13, F1, 6.3, -4.3, 6.0, 11.7, { ceil: CONC, floor: CONC });
  const voids = [
    hole(-21.7, 0, 6.3, -11.3, 2.95, 15.7, { ceil: CONC }),
    hole(-17.5, 2.95, 6.3, -13, 6.0, 7.7, { ceil: CONC }),
    clinic,
    hole(-20.4, 0, 6, -18.6, 2.4, 6.3),
    hole(-14.42, 0.45, 6, -11.58, 2.47, 6.3),
    hole(-15, 0, 15.7, -13, 2.4, 16),
    hole(-9.5, F1 + 0.9, 6, -6.5, F1 + 2.0, 6.3),
  ];
  {
    const [x0, z0, x1, z1, h] = WASH;
    carve(b, [x0, 0, z0], [x1, h, z1], BRICK, voids);
  }
  {
    const [x0, z0, x1, z1, h] = CLINIC;
    carve(b, [x0, 0, z0], [x1, h, z1], BRICK, voids);
  }
  b.clip([-14.42, 0.45, 6], [-11.58, 2.47, 6.3]);
  b.clip([-9.5, F1 + 0.9, 6], [-6.5, F1 + 2.0, 6.3]);
  b.stairs({ at: [-17.5, 0, 7.0], dir: '+x', rise: F1, run: 4.5, width: 1.4, surface: CONC });
  b.prop('kit_crates_tall', -7.0, F1, 11.35, 0);

  facade(b, {
    axis: 'z', face: 6, dir: -1, a0: -37, a1: -3, top: 7.2,
    holes: [[-20.4, -18.6, 0, 2.4], [-9.5, -6.5, 4.1, 5.2]],
    windows: grid([-35, -31, -27, -23.5, -20, -16, -4.6], [4.3]),
    fronts: [[-13.0, 'shop']],
    pipes: [-32.3, -18.0],
  });
  facade(b, {
    axis: 'z', face: 16, dir: 1, a0: -37, a1: -3, top: 7.2,
    holes: [[-15, -13, 0, 2.4]],
    windows: grid([-35, -31, -27, -23.5, -19, -10, -6], [4.3]),
    pipes: [-29.0, -16.8],
  });
  facade(b, { axis: 'x', face: -37, dir: -1, a0: 6, a1: 16, top: 8.0, windows: grid([8.5, 13.5], [4.3]), pipes: [6.5] });
  facade(b, { axis: 'x', face: -22, dir: 1, a0: 6, a1: 16, top: 8.0, courses: false });
  fix(b, 'kit_shutter_wide', -15.6, 0.3, 6, 'n');
  fix(b, 'kit_wall_lamp', -21.0, 2.5, 6, 'n');
  fix(b, 'kit_wall_lamp', -12.4, 2.5, 16, 's');
  fix(b, 'kit_aircon', -29, 2.7, 6, 'n');
  fix(b, 'kit_aircon', -25, 2.7, 16, 's');
  fix(b, 'kit_aircon', -8, 2.7, 16, 's');
}

// ------------------------------------------------------------- courtyard ---

function courtyard(b) {
  b.prop('kit_car', -30.8, 0, 18.1, 90);
  b.prop('kit_car', -19.8, 0, 18.1, 90);
  b.prop('kit_sandbags', -24.0, 0, 27.6, 0);
  b.prop('kit_sandbags', -21.87, 0, 27.6, 0);
  b.prop('kit_crates', -13.0, 0, 19.9, 0);
  b.prop('kit_barrel', -12.6, 0, 20.9, 0);
  b.prop('kit_crates_tall', -35.05, 0, 25.6, 90);
  b.prop('kit_crates', -29.4, 0, 30.1, 90);
  // Planter lines where the spike had chain-link: kneel shoot-over, with the spike's gaps.
  row(b, 'kit_planter', 'x', 23.5, -34, -29, 4);
  row(b, 'kit_planter', 'x', 23.5, -27, -18, 7);
  row(b, 'kit_planter', 'x', 23.5, -16, -11, 4);
  // Substation against the housing block, and a kiosk where the spike parked a van.
  kiosk(b, -9, 25.5, -5.5, 32, 3.0);
  fix(b, 'kit_shutter_door', -9, 0, 28.6, 'w');
  b.box([-10.12, 0, 26.0], [-9.0, 0.12, 27.0], CONC, { kind: 'block' });
  b.prop('kit_utility_box', -9.43, 0.12, 26.5, 90);
  fix(b, 'kit_fuse_box', -9, 1.35, 30.9, 'w');
  kiosk(b, -7, 16.2, -4, 19.0, 2.6);
  fix(b, 'kit_shutter_wide', -7, 0.3, 17.6, 'w');
  b.prop('kit_street_lamp', -15, 0, 30.4, 0);
  b.prop('kit_trash_can', -16.5, 0, 31.5, 0);
  b.prop('kit_trash_bags', -36.0, 0, 16.7, 0);
  b.prop('kit_trash_bags', -10.6, 0, 31.3, 0);
}

function housing(b) {
  const [x0, z0, x1, z1, h] = HOUSING;
  b.box([x0, 0, z0], [x1, h, z1], BRICK, { kind: 'wall' });
  roofCap(b, [x0, 0, z0], [x1, h, z1]);
  facade(b, {
    axis: 'z', face: z0, dir: -1, a0: x0, a1: -1, top: h,
    holes: [[-9, -5.5, 0, 3.2]],
    windows: grid([-35, -31, -27, -23, -19, -15, -11, -7, -3], [4.2, 7.4]),
    pipes: [-29.0, -5.0],
  });
  facade(b, { axis: 'x', face: x0, dir: -1, a0: z0, a1: z1, top: h, windows: [[34, 4.2], [34, 7.4]] });
  fix(b, 'kit_shutter_door', -33, 0, z0, 'n');
  fix(b, 'kit_shutter_door', -21, 0, z0, 'n');
  fix(b, 'kit_wall_lamp', -33, 2.6, z0, 'n');
  fix(b, 'kit_wall_lamp', -21, 2.6, z0, 'n');
}

// ------------------------------------------------------------- gameplay ---

function spawns(b) {
  // Three groups behind the baffles, one per lane exit. DS288 pacing: the groups stand 5 m
  // further in, just west of the baffles at -38.3, and face south down the gate yard (the way
  // out is round the baffle's end, and east is the baffle at arm's length) — tests/map-transit,
  // tests/map-spawn-facing and the lane-depth rule in tests/map-cordon-design hold this.
  const team = [
    [-39.6, -29.6, 180],
    [-39.6, -27.6, 180],
    [-39.6, -25.6, 180],
    [-39.6, -6.0, 180],
    [-39.6, -3.5, 180],
    [-39.6, -1.0, 180],
    [-39.6, 1.4, 180],
    [-39.6, 20.2, 180],
    [-39.6, 23.4, 180],
    [-39.6, 26.6, 180],
  ];
  for (const [x, z, yaw] of team) b.spawn('alpha', x, 0, z, yaw);
  const ffa = [
    [-33, 0, -26, -60],
    [-16, 0, -28.6, -90],
    [-25.5, 0, -14, 180],
    [-22.5, 0, -3.5, -90],
    [-12, 0, 4.7, -90],
    [-34, 0, -8.6, 180],
    [-30, 0, 27, 0],
    [-15, 0, 29, -90],
    [-17, 0, 12, 0],
    [-6.5, 0, 22.5, -90],
  ];
  for (const [x, y, z, yaw] of ffa) b.spawn('ffa', x, y, z, yaw);
}

function zones(b) {
  const w = b.isMirrored ? 'e' : 'w';
  const name = b.isMirrored ? 'EAST' : 'WEST';
  b.zone(`gate_${w}`, `${name} GATE`, [-46, -36], [-37, 36]);
  b.zone(`alley_${w}`, `${name} ALLEY`, [-37, -36], [-7, -23]);
  b.zone(`garage_${w}`, `${name} GARAGE`, [-37, -23], [-7, -12]);
  b.zone(`street_${w}`, `${name} STREET`, [-37, -12], [-7, 6]);
  b.zone(`wash_${w}`, `${name} LAUNDROMAT`, [-37, 6], [-7, 16]);
  b.zone(`court_${w}`, `${name} CAR PARK`, [-37, 16], [-7, 36]);
}

function lights(b) {
  b.light([-25.5, 3.25, -17.5], { color: WARM, intensity: 26, range: 9, fixture: 'none' });
  b.light([-18.5, 5.4, -22.0], { color: WARM, intensity: 18, range: 8, fixture: 'none' });
  b.light([-16.5, 2.65, 11.5], { color: COOL, intensity: 24, range: 11, fixture: 'none' });
  b.light([-8.6, 5.65, 9.0], { color: COOL, intensity: 20, range: 9, fixture: 'none' });
  // Sodium lamps: just off the lantern on its lane side, outside the post's collision box.
  b.light([-13, 3.35, -10.35], { color: SODIUM, intensity: 40, range: 13, fixture: 'none' });
  b.light([-15, 3.35, 30.05], { color: SODIUM, intensity: 40, range: 13, fixture: 'none' });
  // Door lamps on the shaded faces: the flats' glazed door on the street (lit: the map's last pair of the
  // 16 lights), the back door in the alley (its lamp only).
  fix(b, 'kit_wall_lamp', -25.0, 3.1, 6, 'n');
  b.light([-25.0, 2.95, 5.45], { color: WARM, intensity: 28, range: 9, fixture: 'none' });
  fix(b, 'kit_wall_lamp', -12.5, 2.55, -23, 'n');
}

// -------------------------------------------------------------- dressing ---

/**
 * Street life nothing collides with but the utility poles' posts: debris against the walls,
 * manholes and the overhead wires. Each lane its own story: the
 * alley the factory's and the shops' back yard, the street a checkpoint thrown across a shopping
 * street, the car park the flats' (2026-11-30). The two halves differ where it does not matter.
 */
function dress(b) {
  const m = b.isMirrored;
  // Shutter Alley.
  b.prop(m ? 'kit_boxes' : 'kit_tyres', -35.7, 0, -30.45, m ? 12 : 20);
  b.prop('kit_crates_plastic', -24.4, 0, -30.7, m ? 8 : -6);
  b.prop(m ? 'kit_tyres' : 'kit_boxes', -12.7, 0, -30.5, 30);
  b.prop('kit_manhole', -15.6, 0, -26.8, 0);
  // Checkpoint Street.
  b.prop('kit_tyres', -36.3, 0, -10.9, m ? 160 : 70);
  b.prop('kit_crates_plastic', -7.3, 0, 5.5, m ? 3 : -4);
  b.prop('kit_manhole', -24.5, 0, -1.4, 0);
  b.prop('kit_manhole', -10.8, 0, 2.4, 0);
  // The car park.
  b.prop('kit_tyres', -36.0, 0, 30.9, -30);
  b.prop('kit_crates_plastic', -26.5, 0, 16.45, m ? -5 : 0);
  b.prop(m ? 'kit_crates_plastic' : 'kit_boxes', -12.0, 0, 31.45, 15);
  b.prop('kit_manhole', -26.5, 0, 21.4, 0);
  b.prop('kit_manhole', -14.0, 0, 26.0, 0);

  // Worn patches in the lanes' asphalt, the street's lines and the car park's bays (CC0 photo decals).
  const patches = [[-31, -27.6, 2.2, 20], [-16.5, -25.4, 1.6, 75], [-27, -6.5, 2.6, 10], [-12.5, 1.2, 2.0, 40], [-34, -1.5, 1.8, 65], [-24, 21, 2.4, 5], [-14.5, 28.8, 1.8, 50], [-31.5, 27.4, 2.0, 30]];
  for (const [x, z, sz, rot] of patches) b.decal('photo_patch', [x + (m ? 0.6 : 0), 0, z], { size: [sz, sz * 0.82], rot: m ? rot + 90 : rot, opacity: 0.6, color: 0x8c8c8c });
  b.decal('photo_line', [-19.5, 0, -9.3], { size: [35, 0.12], opacity: 0.85 });
  b.decal('photo_line', [-19.5, 0, 3.3], { size: [35, 0.12], opacity: 0.85 });
  b.decal('photo_dash', [-19.5, 0, -3], { size: [35, 0.12], opacity: 0.8 });
  for (const x of [-33.1, -28.5, -22.1, -17.5]) b.decal('photo_line', [x, 0, 18.4], { size: [4.4, 0.12], rot: 90, opacity: 0.75 });

  // Utility poles down the street's north pavement, their wires along it and across to the flats.
  const poles = [-33.2, -21.0, -6.5];
  for (const x of poles) b.prop('kit_pole', x, 0, -10.3, 90);
  for (let i = 0; i + 1 < poles.length; i++) {
    for (const dz of [-0.5, 0.5]) wire(b, [poles[i], 5.78, -10.3 + dz], [poles[i + 1], 5.78, -10.3 + dz], { sag: 0.45, thickness: 0.022 });
    wire(b, [poles[i], 4.7, -10.2], [poles[i + 1], 4.7, -10.2], { sag: 0.6, thickness: 0.03 });
  }
  wire(b, [-33.2, 5.6, -9.8], [-33.0, 5.3, 6], { sag: 0.7, thickness: 0.02 });
  wire(b, [-21.0, 5.6, -9.8], [-21.75, 5.2, 6], { sag: 0.8, thickness: 0.02 });
  wire(b, [-6.5, 5.6, -9.8], [-6.2, 5.6, 6], { sag: 0.6, thickness: 0.02 });
  wire(b, [-21.0, 5.6, -10.8], [-21.2, 6.6, -12], { sag: 0.1, thickness: 0.02 });
  wire(b, [-33.2, 5.6, -10.8], [-33.0, 6.6, -12], { sag: 0.1, thickness: 0.02 });
  // Wires across the alley, factory to flats, and across the car park.
  wire(b, [-29.0, 7.5, -31], [-28.4, 6.6, -23], { sag: 0.5, thickness: 0.022 });
  wire(b, [-16.5, 7.5, -31], [-15.5, 6.6, -23], { sag: 0.55, thickness: 0.022 });
  wire(b, [-24.5, 6.4, 16], [-25.0, 6.4, 32], { sag: 0.9, thickness: 0.022 });
  wire(b, [-32.8, 6.5, 16], [-33.0, 6.3, 32], { sag: 0.8, thickness: 0.022 });
}
