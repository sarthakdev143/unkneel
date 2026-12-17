// Prop catalogue: collision boxes + gameplay flags for every prop type.
// The client `environment` module owns the visual builder for each id; this
// file is the collision truth and must match those visuals.
//
// LOCAL SPACE: origin = centre of the footprint at ground level (y = 0 is the
// bottom). Elongated static props run along local X. Vehicles run along local
// Z with the front toward -Z. `yaw` rotates about +Y, counter-clockwise seen
// from above (same sense as player yaw); props with collision boxes only
// rotate in quarter turns.

/** @typedef {import('./types.js').PropDef} PropDef */
/** @typedef {import('./types.js').PropBox} PropBox */
/** @typedef {import('./types.js').Vec3Tuple} Vec3Tuple */

const INF = Infinity;

/** @typedef {{min: [number, number, number], max: [number, number, number], surface?: string, pen?: number, decals?: boolean, clip?: boolean}} RawBox */

/** Centred box sx * sy * sz sitting on y0. @returns {RawBox} */
function bx(sx, sy, sz, y0 = 0) {
  return { min: [-sx / 2, y0, -sz / 2], max: [sx / 2, y0 + sy, sz / 2] };
}
/** @returns {RawBox} */
function box(x0, y0, z0, x1, y1, z1, extra) {
  return { min: [x0, y0, z0], max: [x1, y1, z1], ...extra };
}

const PAINT = ['red', 'blue', 'green', 'grey', 'white', 'yellow', 'orange'];

/**
 * Raw rows. Omitted fields default to: collide true, bulletPass false,
 * pen Infinity (impenetrable), variants ['default'], anyYaw false,
 * emitter null, light null, sway false, decals false, boxes = one box of `size`,
 * sight = none, hp 0 (it cannot be destroyed), blast 1 (a car's blast).
 *
 * `hp` is the prop's own hit points (CONTRACT 6.4 "Destructible props"): a bullet that hits it does
 * PROP_DAMAGE_SCALE of the damage it would do to a player, and when the hit points are gone the prop
 * goes up. `blast` scales the blast it makes (PROP_BLAST): a car is 1, an oil drum 0.55.
 *
 * `decals: true` is a promise by the visual: the faces the player sees
 * coincide with the collision box (within 2 cm), so a bullet-hole decal placed
 * on the box lands on the model. Round, sloped, open or lumpy props leave it
 * false and get impact debris only. A box may override its prop's value.
 *
 * `sight` boxes are drawn parts nothing collides with that a player cannot see
 * through (foliage, cloth, a sign panel): MapBuilder.finish() turns them into
 * MapDef.sightBlockers, which stop the eye of a bot and nothing else. Each is
 * the dense core of what is drawn there, true for every shape the visual
 * builds (tests/environment-sight). A prop placed at any yaw keeps its sight
 * boxes unturned, so it may only have centred square ones.
 */
const RAW = [
  // ------------------------------------------------------- containers ----
  {
    id: 'container_20', decals: true, name: '20 ft Container', category: 'container', size: [6.06, 2.59, 2.44], surface: 'metal_corrugated', variants: PAINT,
    desc: '20 ft ISO shipping container: corrugated steel sides, double doors with lock rods on the +X end, corner castings, faded paint, stencilled ID codes, rust at the seams.',
  },
  {
    id: 'container_40', decals: true, name: '40 ft Container', category: 'container', size: [12.19, 2.59, 2.44], surface: 'metal_corrugated', variants: PAINT,
    desc: '40 ft ISO shipping container, same detailing as the 20 ft unit, doors on the +X end.',
  },
  {
    id: 'container_20_open', decals: true, name: 'Open 20 ft Container', category: 'container', size: [6.06, 2.59, 2.44], surface: 'metal_corrugated', variants: PAINT,
    boxes: [
      box(-3.03, 0, -1.22, 3.03, 0.16, 1.22, { surface: 'wood_planks' }),
      box(-3.03, 0.16, -1.22, 3.03, 2.51, -1.14),
      box(-3.03, 0.16, 1.14, 3.03, 2.51, 1.22),
      box(-3.03, 0.16, -1.14, -2.95, 2.51, 1.14),
      box(-3.03, 2.51, -1.22, 3.03, 2.59, 1.22),
    ],
    desc: 'Enterable 20 ft container: plywood floor, both doors swung fully open and pinned flat against the sides at the +X end, dark ribbed interior.',
  },
  // ----------------------------------------------------------- crates ----
  {
    id: 'crate_wood_s', decals: true, name: 'Small Wood Crate', category: 'crate', size: [0.8, 0.8, 0.8], surface: 'wood_crate', pen: 0.3,
    desc: 'Nailed pine crate with corner battens and a stencilled lot number.',
  },
  {
    id: 'crate_wood_m', decals: true, name: 'Wood Crate', category: 'crate', size: [1.1, 1.0, 1.1], surface: 'wood_crate', pen: 0.3,
    desc: 'Waist-high slatted shipping crate with diagonal bracing; exactly jumpable (1.0 m).',
  },
  {
    id: 'crate_wood_l', decals: true, name: 'Large Wood Crate', category: 'crate', size: [1.5, 1.5, 1.5], surface: 'wood_crate', pen: 0.35,
    desc: 'Chest-high plywood export crate on skids with steel banding and handling marks.',
  },
  {
    id: 'ammo_crate', decals: true, name: 'Ammo Crate', category: 'crate', size: [0.9, 0.4, 0.45], surface: 'painted_metal', variants: ['olive', 'tan'], hp: 40, blast: 0.6,
    desc: 'Low steel ammunition can with latches, rope handles and yellow stencil text.',
  },
  {
    id: 'cardboard_boxes', name: 'Cardboard Boxes', category: 'crate', size: [0.9, 0.7, 0.9], surface: 'fabric', pen: 0.1,
    desc: 'Untidy stack of taped cardboard cartons, some crushed at the corners.',
  },
  {
    id: 'pallet', name: 'Pallet', category: 'crate', size: [1.2, 0.15, 1.0], surface: 'wood_planks', pen: 0.15,
    desc: 'Single weathered wooden pallet lying flat.',
  },
  {
    id: 'pallet_stack', name: 'Pallet Stack', category: 'crate', size: [1.2, 1.05, 1.0], surface: 'wood_planks', pen: 0.5,
    desc: 'Seven pallets stacked slightly askew.',
  },
  {
    id: 'barrel', name: 'Oil Barrel', category: 'crate', size: [0.6, 0.9, 0.6], surface: 'painted_metal', pen: 0.7, variants: ['blue', 'red', 'rust', 'olive'], hp: 45, blast: 0.55,
    desc: '200 litre steel drum with rolling hoops, bung caps and dented, chipped paint.',
  },
  {
    id: 'tyre_stack', name: 'Tyre Stack', category: 'crate', size: [0.8, 0.9, 0.8], surface: 'rubber', pen: 0.8,
    desc: 'Four worn truck tyres stacked, tread visible.',
  },
  {
    id: 'cable_spool', name: 'Cable Spool', category: 'crate', size: [1.0, 1.5, 1.5], surface: 'wood_planks', pen: 0.5,
    desc: 'Large wooden cable reel standing on its rims (axle along X), half wound with black cable.',
  },
  {
    id: 'sack_pile', name: 'Sack Pile', category: 'crate', size: [1.4, 0.7, 1.0], surface: 'sandbag',
    desc: 'Heaped burlap grain sacks, three layers, sagging.',
  },
  // --------------------------------------------------------- barriers ----
  {
    id: 'jersey_barrier', name: 'Jersey Barrier', category: 'barrier', size: [3.0, 0.82, 0.6], surface: 'concrete',
    desc: 'Precast concrete road barrier with the classic flared base, lifting slots, chipped edges.',
  },
  {
    id: 'sandbag_wall', name: 'Sandbag Wall', category: 'barrier', size: [2.4, 1.0, 0.6], surface: 'sandbag',
    desc: 'Five courses of staggered sandbags, crouch-height cover.',
  },
  {
    id: 'hesco', decals: true, name: 'HESCO Cell', category: 'barrier', size: [1.1, 1.4, 1.1], surface: 'sandbag',
    desc: 'Wire-mesh gabion lined with tan fabric and filled with earth.',
  },
  {
    id: 'hesco_row', decals: true, name: 'HESCO Row', category: 'barrier', size: [3.3, 1.4, 1.1], surface: 'sandbag',
    desc: 'Three joined HESCO cells.',
  },
  {
    id: 'concrete_block', decals: true, name: 'Concrete Block', category: 'barrier', size: [1.6, 0.8, 0.8], surface: 'concrete',
    desc: 'Interlocking cast concrete block with lifting lugs on top.',
  },
  {
    id: 'bollard', name: 'Bollard', category: 'barrier', size: [0.25, 0.9, 0.25], surface: 'concrete',
    desc: 'Short concrete-filled steel bollard with a reflective band.',
  },
  {
    id: 'fence_chainlink', name: 'Chain-link Fence', category: 'barrier', size: [3.0, 2.2, 0.08], surface: 'metal_plate', bulletPass: true,
    boxes: [box(-1.5, 0, -0.04, 1.5, 2.2, 0.04), box(-1.5, 2.2, -0.04, 1.5, 4.0, 0.04, { clip: true })],
    desc: 'Galvanised chain-link span between two posts with a top rail. Blocks players, not bullets or sight.',
  },
  {
    id: 'fence_metal', decals: true, name: 'Sheet Fence Panel', category: 'barrier', size: [2.5, 2.0, 0.06], surface: 'metal_corrugated', pen: 0.3,
    // Nobody walks along the top of a fence (a clip over it; tests/shared-reach).
    boxes: [box(-1.25, 0, -0.03, 1.25, 2.0, 0.03), box(-1.25, 2.0, -0.03, 1.25, 4.0, 0.03, { clip: true })],
    desc: 'Corrugated sheet-metal hoarding panel on a steel frame. Blocks sight; rifle rounds punch through.',
  },
  {
    id: 'railing', name: 'Safety Railing', category: 'barrier', size: [2.0, 1.05, 0.06], surface: 'metal_plate', bulletPass: true,
    // A rail top is no ledge: a clip over it keeps players from standing on it (from a crate on a
    // gallery it led along the rails to the roofs and container stacks; tests/shared-reach).
    boxes: [box(-1, 0, -0.03, 1, 1.05, 0.03), box(-1, 1.05, -0.03, 1, 2.25, 0.03, { clip: true })],
    desc: 'Tubular steel handrail with mid rail and kick plate, painted safety yellow.',
  },
  // --------------------------------------------------------- vehicles ----
  {
    id: 'sedan', name: 'Sedan', category: 'vehicle', size: [1.8, 1.45, 4.5], surface: 'painted_metal', variants: ['white', 'grey', 'blue', 'red'], hp: 70, blast: 1,
    // The collision is what is drawn (2026-12-07: the owner's "invisible edges of objects block the
    // bullet"): the nose, the flank from the sills up, the shoulder over the belt, the cabin's glass
    // and the four wheels. The air under the car and under the nose is open, so a bullet may pass
    // under it; the flank stops a round as the picture says it does.
    boxes: [
      // The body is ONE flat deck at the cowl line (0.905, the drawn belt): the drawn snout slopes
      // down to 0.708 at the tip, and a stepped snout would be a ledge the mantle cannot climb
      // (a higher step right behind it, tests/sim-movement). The air under the car is open.
      box(-0.87, 0.19, -2.23, 0.87, 0.905, -1.74),
      box(-0.87, 0.19, -1.74, 0.87, 0.905, 2.23),
      box(-0.80, 0.905, -0.62, 0.80, 1.44, 1.28, { surface: 'glass', pen: 0.35 }),
    ],
    desc: 'Dusty four-door saloon, front toward -Z, flat tyres, one cracked window. Bonnet and boot are jumpable; the cabin glass is penetrable.',
  },
  {
    id: 'pickup', name: 'Pickup Truck', category: 'vehicle', size: [1.9, 1.8, 5.3], surface: 'painted_metal', variants: ['white', 'tan', 'green'], hp: 70, blast: 1,
    // The collision is what is drawn (2026-12-07): the nose, the cab's flank, the cab's glass, the
    // underbody panel, the bed's floor and its four walls, and the four wheels. The load bed is OPEN:
    // a bullet may go down into it and stop at its floor, and a bullet may pass under the truck.
    boxes: [
      // The nose and the bonnet are ONE flat deck at the cowl line (1.012, the drawn belt): the
      // drawn nose slopes down to 0.939 at the tip, and a stepped deck would be a ledge the mantle
      // cannot climb (a higher step right behind it, tests/sim-movement).
      box(-0.92, 0.39, -2.65, 0.92, 1.012, -2.30),
      box(-0.92, 0.40, -2.30, 0.92, 1.012, -1.26),
      box(-0.92, 0.38, -1.26, 0.92, 1.012, 0.53),
      box(-0.86, 1.012, -1.15, 0.86, 1.78, 0.50, { surface: 'glass', pen: 0.35 }),
      // The underbody panel (the drawn plate is 2 cm; a collider is at least 5 cm, so the extra
      // is above it, inside the truck).
      box(-0.845, 0.39, -2.45, 0.845, 0.44, 2.45, { pen: 0.3 }),
      // The bed's floor: its top is the drawn floor (0.64); the rest is inside the truck.
      box(-0.845, 0.59, 0.53, 0.845, 0.64, 2.585, { pen: 0.3 }),
      box(-0.92, 0.40, 0.53, -0.85, 1.02, 2.585, { pen: 0.3 }),
      box(0.85, 0.40, 0.53, 0.92, 1.02, 2.585, { pen: 0.3 }),
      box(-0.845, 0.66, 0.50, 0.845, 1.02, 0.55, { pen: 0.3 }),
      box(-0.89, 0.48, 2.56, 0.89, 1.02, 2.61, { pen: 0.3 }),
      box(-0.845, 0.64, 1.08, -0.625, 0.86, 1.92, { pen: 0.3 }),
      box(0.625, 0.64, 1.08, 0.845, 0.86, 1.92, { pen: 0.3 }),
    ],
    desc: 'Single-cab utility pickup, front toward -Z, open load bed with a tarp roll and jerry cans.',
  },
  {
    id: 'cargo_truck', name: 'Cargo Truck', category: 'vehicle', size: [2.5, 3.2, 7.6], surface: 'painted_metal', variants: ['olive', 'white', 'blue'], hp: 110, blast: 1.3,
    // Its roofs are no vantage point: clips over the cab and the cargo body (tests/shared-reach).
    boxes: [
      box(-1.2, 0, -3.8, 1.2, 2.7, -1.9),
      box(-1.25, 0, -1.9, 1.25, 3.2, 3.8, { decals: true }),
      box(-1.2, 2.7, -3.8, 1.2, 3.9, -1.9, { clip: true }),
      box(-1.25, 3.2, -1.9, 1.25, 4.4, 3.8, { clip: true }),
    ],
    desc: 'Two-axle box truck, cab toward -Z, ribbed cargo body with roll-up rear door, side skirts down to the wheels.',
  },
  {
    id: 'forklift', name: 'Forklift', category: 'vehicle', size: [1.2, 2.15, 2.6], surface: 'painted_metal', variants: ['yellow', 'orange'], hp: 60, blast: 0.75,
    // The clip keeps players off the body and the mast: from mantled cover they would be stepping
    // stones to the racks and container tops. Above a jump from the 5.18 m container stacks, so its
    // top is never a perch (tests/shared-reach).
    boxes: [box(-0.6, 0, -0.5, 0.6, 1.25, 1.3), box(-0.5, 0, -0.8, 0.5, 2.15, -0.5), box(-0.6, 1.25, -0.8, 0.6, 6.3, 1.3, { clip: true })],
    desc: 'Counterbalance forklift, mast and lowered forks toward -Z, overhead guard, worn hazard paint.',
  },
  // ------------------------------------------------------- industrial ----
  {
    id: 'generator', decals: true, name: 'Generator', category: 'industrial', size: [1.8, 1.2, 0.9], surface: 'painted_metal', emitter: 'generator', hp: 60, blast: 0.8,
    desc: 'Skid-mounted diesel generator in a louvred enclosure with exhaust stack and control panel.',
  },
  {
    id: 'ac_unit', decals: true, name: 'AC Unit', category: 'industrial', size: [1.0, 0.85, 0.5], surface: 'painted_metal', pen: 0.6, emitter: 'ac',
    desc: 'Condenser unit with a round fan grille on the -Z face and conduit stub.',
  },
  {
    id: 'dumpster', decals: true, name: 'Dumpster', category: 'industrial', size: [1.9, 1.3, 1.1], surface: 'painted_metal', variants: ['green', 'blue'],
    desc: 'Steel waste skip with sloped twin lids, fork pockets, streaked grime.',
  },
  {
    id: 'water_tank', name: 'Water Tank', category: 'industrial', size: [1.7, 2.3, 1.7], surface: 'painted_metal',
    desc: 'Vertical cylindrical water tank on a short steel stand with a fill hatch and outlet pipe.',
  },
  {
    id: 'shelf_rack', name: 'Racking Bay', category: 'industrial', size: [2.7, 3.0, 1.0], surface: 'metal_plate', pen: 0.6,
    // Racks are climbed by forklifts, not players: a clip over the top, clear of any jump from the
    // warehouse stair and gallery (tests/shared-reach).
    boxes: [box(-1.35, 0, -0.5, 1.35, 3.0, 0.5), box(-1.35, 3.0, -0.5, 1.35, 5.5, 0.5, { clip: true })],
    desc: 'Warehouse pallet racking bay: blue uprights, orange beams, three levels loaded with cartons and shrink-wrapped pallets.',
  },
  {
    id: 'pipe_run', name: 'Pipe Run', category: 'industrial', size: [4.0, 0.45, 0.35], surface: 'metal_plate', collide: false, bulletPass: true,
    desc: 'Three parallel service pipes on wall brackets with a valve wheel and flanged joints. Decorative; origin at the wall face, pipes hang toward -Z.',
  },
  {
    id: 'gantry_crane', name: 'Gantry Crane', category: 'industrial', size: [16, 14, 9], surface: 'painted_metal',
    boxes: [box(-8, 0, -4.5, -7, 11, -3.5), box(7, 0, -4.5, 8, 11, -3.5), box(-8, 0, 3.5, -7, 11, 4.5), box(7, 0, 3.5, 8, 11, 4.5)],
    desc: 'Rail-mounted container gantry: four lattice legs on bogies, twin box girders 11-13 m up spanning X, trolley with spreader and hanging cables. Only the legs collide.',
  },
  {
    id: 'mooring_bollard', name: 'Mooring Bollard', category: 'industrial', size: [0.5, 0.55, 0.5], surface: 'metal_rust',
    desc: 'Cast-iron quay bollard with a mushroom head and a turn of frayed rope.',
  },
  // ----------------------------------------------------------- street ----
  {
    id: 'street_light', name: 'Street Light', category: 'street', size: [0.24, 6.26, 0.24], surface: 'metal_plate',
    // The column is 6.26 m tall as it is drawn; the arm and the lantern are declared non-solid by the
    // builder (a lamp arm must not stop a bullet), so only the column has a box (the hold measure, 13.5:
    // a box may not reach past what is drawn - 24 cm of the old box stood above the lamp).
    boxes: [box(-0.12, 0, -0.12, 0.12, 6.26, 0.12)],
    desc: 'Tapered steel lamp post with a 1.6 m arm and lantern head reaching toward -Z.',
  },
  {
    id: 'power_pole', name: 'Power Pole', category: 'street', size: [0.3, 8.5, 0.3], surface: 'wood_planks',
    desc: 'Timber utility pole with a crossarm along X, ceramic insulators and a pole-mounted transformer.',
  },
  {
    id: 'traffic_cone', name: 'Traffic Cone', category: 'street', size: [0.36, 0.7, 0.36], surface: 'rubber', collide: false, bulletPass: true, anyYaw: true,
    desc: 'Orange cone with a grubby white reflective collar. Decorative.',
  },
  {
    id: 'sign_board', name: 'Sign Board', category: 'street', size: [1.8, 2.4, 0.12], surface: 'painted_metal', collide: false, bulletPass: true,
    // The panel. Quarter turns only, so that it stays an axis-aligned box.
    sight: [box(-0.9, 1.5, -0.058, 0.9, 2.4, -0.032)],
    desc: 'Freestanding sign: two steel posts carrying a 1.8 x 0.9 m panel (1.5-2.4 m up) facing -Z, lettered with the instance `text` in a fictional utility typeface.',
  },
  {
    id: 'flag_pole', name: 'Flag Pole', category: 'street', size: [0.16, 7, 0.16], surface: 'metal_plate', sway: true,
    desc: 'Slim steel pole with a plain weathered pennant that sways in the wind (no real-world emblem).',
  },
  {
    id: 'bench', name: 'Bench', category: 'street', size: [1.6, 0.45, 0.5], surface: 'wood_planks', pen: 0.2,
    // The seat and the two cast end frames (2026-12-07): the space under the bench is open air, as it
    // is drawn, so a bullet passes under it and stops at the slats.
    boxes: [
      box(-0.798, 0.398, -0.246, 0.798, 0.448, 0.246),
      box(-0.623, 0, -0.24, -0.573, 0.407, 0.24),
      box(0.573, 0, -0.24, 0.623, 0.407, 0.24),
    ],
    desc: 'Backless slatted timber bench on cast legs.',
  },
  // -------------------------------------------- structures / furniture ----
  {
    id: 'market_stall', name: 'Market Stall', category: 'furniture', size: [2.4, 2.4, 1.6], surface: 'wood_planks', pen: 0.3, sway: true, variants: ['red', 'blue', 'canvas', 'olive'],
    boxes: [box(-1.2, 0, -0.8, 1.2, 0.9, -0.2)],
    // The canopy from eave to ridge, and its two valances.
    sight: [box(-1.2, 2.13, -0.82, 1.2, 2.41, 0.82), box(-1.2, 1.98, -0.83, 1.2, 2.15, -0.79), box(-1.2, 1.98, 0.79, 1.2, 2.15, 0.83)],
    desc: 'Timber stall: plank counter along the -Z edge stacked with crates and baskets, four posts, striped fabric canopy at 2.1-2.4 m that sways. Only the counter collides.',
  },
  {
    id: 'table', name: 'Table', category: 'furniture', size: [1.6, 0.78, 0.8], surface: 'wood_planks', pen: 0.2,
    // The top and the four legs (2026-12-07): the space under the top is open air, as it is drawn.
    boxes: [
      box(-0.798, 0.726, -0.39, 0.798, 0.776, 0.39),
      box(-0.7575, 0, -0.37, -0.6725, 0.732, -0.285),
      box(-0.7575, 0, 0.285, -0.6725, 0.732, 0.37),
      box(0.6725, 0, -0.37, 0.7575, 0.732, -0.285),
      box(0.6725, 0, 0.285, 0.7575, 0.732, 0.37),
    ],
    desc: 'Plain heavy work table with scattered papers and a mug.',
  },
  {
    id: 'desk', name: 'Office Desk', category: 'furniture', size: [1.5, 0.76, 0.75], surface: 'wood_planks', pen: 0.25,
    // The top, the panel leg, the modesty panel and the pedestal (2026-12-07): the knee hole under the
    // top is open air, as it is drawn.
    boxes: [
      box(-0.748, 0.704, -0.373, 0.748, 0.754, 0.373),
      box(-0.735, 0, -0.33, -0.685, 0.722, 0.33),
      box(-0.71, 0.278, -0.309, 0.28, 0.722, -0.259),
      box(0.28, 0, -0.31, 0.72, 0.722, 0.375),
    ],
    desc: 'Laminate office desk with a modesty panel, drawer pedestal, dead monitor and keyboard.',
  },
  {
    id: 'locker_row', decals: true, name: 'Locker Row', category: 'furniture', size: [1.8, 1.9, 0.5], surface: 'painted_metal', pen: 0.5,
    desc: 'Six narrow steel lockers, doors facing -Z, one ajar, vents and number plates.',
  },
  {
    id: 'awning', name: 'Awning', category: 'furniture', size: [3.0, 0.7, 1.4], surface: 'fabric', collide: false, bulletPass: true, sway: true, variants: ['red', 'blue', 'canvas', 'olive'],
    // The sloping cloth in four steps out from the wall, then the valance under the front bar.
    sight: [
      box(-1.48, -0.225, -0.364, 1.48, -0.005, 0),
      box(-1.48, -0.355, -0.697, 1.48, -0.135, -0.364),
      box(-1.48, -0.485, -1.031, 1.48, -0.265, -0.697),
      box(-1.48, -0.615, -1.365, 1.48, -0.395, -1.031),
      box(-1.48, -0.64, -1.395, 1.48, -0.53, -1.36),
    ],
    desc: 'Wall-mounted fabric awning on two iron stays. Origin at the centre of the wall attachment line; cloth slopes down 0.7 m while reaching 1.4 m toward -Z. Decorative.',
  },
  {
    id: 'tarp', name: 'Tarped Cargo', category: 'furniture', size: [2.0, 1.1, 1.4], surface: 'fabric', variants: ['olive', 'blue', 'tan'],
    desc: 'Cargo pile lashed under a heavy tarpaulin with rope and eyelets, folds hinting at boxes beneath.',
  },
  {
    id: 'clothesline', name: 'Clothesline', category: 'furniture', size: [5.0, 0.9, 0.1], surface: 'fabric', collide: false, bulletPass: true, sway: true,
    // The band the wash covers in both arrangements (the small gaps between pieces aside).
    sight: [box(-2.3, -0.38, -0.04, 2.3, -0.1, 0.04)],
    desc: 'Sagging line along X with faded cloths and sheets that sway. Origin at the centre of the line; cloth hangs below it. Decorative.',
  },
  {
    id: 'fountain', name: 'Dry Fountain', category: 'furniture', size: [3.6, 1.5, 3.6], surface: 'sandstone',
    boxes: [box(-1.8, 0, -1.8, 1.8, 0.55, 1.8), box(-0.45, 0.55, -0.45, 0.45, 1.5, 0.45)],
    desc: 'Octagonal sandstone basin, dry and drifted with sand, with a carved central pillar and bowl.',
  },
  {
    id: 'antenna', name: 'Antenna Mast', category: 'furniture', size: [0.3, 5, 0.3], surface: 'metal_plate', collide: false, bulletPass: true, anyYaw: true, sway: true,
    desc: 'Guyed rooftop lattice mast with a whip aerial and a small dish. Decorative.',
  },
  // ----------------------------------------------------------- nature ----
  {
    id: 'bush', name: 'Bush', category: 'nature', size: [1.4, 1.1, 1.4], surface: 'fabric', collide: false, bulletPass: true, anyYaw: true, sway: true,
    // The dense heart of the dome all three shapes share; the sparse tips above it are seen through.
    sight: [box(-0.38, 0.05, -0.38, 0.38, 0.78, 0.38)],
    desc: 'Dry scrub bush: dense crossed leaf cards in dusty greens. Conceals but stops nothing.',
  },
  {
    id: 'palm_tree', name: 'Palm Tree', category: 'nature', size: [0.44, 6.0, 0.44], surface: 'wood_planks', anyYaw: false, sway: true,
    // The heart of the crown, where stalks and young fronds crowd; the arching fronds are seen through.
    sight: [box(-0.4, 5.5, -0.4, 0.4, 6.5, 0.4)],
    desc: 'Date palm: ringed, slightly curved trunk 6 m tall topped by a 2.5 m radius crown of drooping fronds that sway. Only the trunk collides.',
  },
  {
    id: 'dead_tree', name: 'Dead Tree', category: 'nature', size: [0.5, 3.0, 0.5], surface: 'wood_planks',
    // The branches reach about 5 m: nobody stands on the trunk's top.
    boxes: [box(-0.25, 0, -0.25, 0.25, 3.0, 0.25), box(-0.25, 3.0, -0.25, 0.25, 5.0, 0.25, { clip: true })],
    desc: 'Leafless grey tree, forked bare branches reaching to about 5 m. Only the lower trunk collides.',
  },
  {
    id: 'rubble_pile', name: 'Rubble Pile', category: 'nature', size: [2.4, 0.7, 2.0], surface: 'concrete',
    boxes: [box(-1.2, 0, -1.0, 1.2, 0.35, 1.0), box(-0.7, 0.35, -0.6, 0.7, 0.7, 0.6)],
    desc: 'Mound of broken masonry, bent rebar and dust. Two walkable tiers (0.35 m steps).',
  },
  {
    id: 'burning_barrel', name: 'Burning Barrel', category: 'nature', size: [0.6, 0.9, 0.6], surface: 'metal_rust', pen: 0.7, emitter: 'fire', hp: 40, blast: 0.65,
    light: { offset: [0, 1.2, 0], color: 0xff9a4a, intensity: 14, range: 9, flicker: 0.6 },
    desc: 'Scorched, perforated oil drum with a low flame, embers and heat shimmer above the rim.',
  },
  // ------------------------------------------------------------- kit ----
  // Real CC0 models (Poly Haven), decimated and baked onto the Cordon atlas (tools/assets/kit,
  // client/src/world/kits/pack.js): no builder file. The boxes hug the source mesh in bands
  // (`node build.mjs cordon --boxes`); wall fixtures (shutters, lamps, AC) do not collide.
  {
    id: 'kit_barrier', kit: 'cordon', name: 'Road Barrier', category: 'barrier', size: [1.56, 0.84, 0.65], surface: 'concrete',
    boxes: [box(-0.778, 0, -0.324, 0.778, 0.3, 0.324), box(-0.776, 0.3, -0.18, 0.776, 0.55, 0.185), box(-0.775, 0.55, -0.13, 0.775, 0.831, 0.11)],
    desc: 'Weathered precast concrete road barrier, striped, kneel shoot-over height.',
  },
  {
    id: 'kit_barrier_tall', kit: 'cordon', name: 'Tall Road Barrier', category: 'barrier', size: [1.58, 1.12, 0.46], surface: 'concrete',
    boxes: [box(-0.788, 0, -0.226, 0.788, 0.35, 0.226), box(-0.785, 0.35, -0.165, 0.785, 0.75, 0.205), box(-0.788, 0.75, -0.08, 0.788, 1.112, 0.17)],
    desc: 'Tall concrete traffic barrier with a sloped face.',
  },
  {
    id: 'kit_car', kit: 'cordon', name: 'Covered Car', category: 'vehicle', size: [1.8, 1.42, 4.4], surface: 'fabric', pen: INF,
    boxes: [box(-0.899, 0, -2.195, 0.899, 0.62, 2.195), box(-0.892, 0.62, -2.175, 0.892, 1.0, 2.105), box(-0.772, 1.0, -1.895, 0.772, 1.411, 0.935)],
    desc: 'Parked car under a dusty fitted cover, kneel-hide height.',
  },
  {
    id: 'kit_utility_box', kit: 'cordon', name: 'Utility Cabinet', category: 'industrial', size: [0.92, 1.12, 0.43], surface: 'painted_metal',
    desc: 'Green street utility cabinet with warning labels.',
  },
  {
    id: 'kit_trash_can', kit: 'cordon', name: 'Metal Bin', category: 'street', size: [0.66, 0.91, 0.56], surface: 'metal_rust', pen: 0.6,
    boxes: [box(-0.328, 0, -0.279, 0.328, 0.906, 0.279)],
    desc: 'Rusted galvanised dustbin with side handles.',
  },
  { id: 'kit_aircon', kit: 'cordon', name: 'Wall AC Unit', category: 'industrial', size: [0.8, 0.93, 0.38], surface: 'painted_metal', collide: false, bulletPass: true, desc: 'Rusted outdoor AC condenser on a wall bracket; origin at the wall, reaching -Z.' },
  { id: 'kit_shutter_door', kit: 'cordon', name: 'Roller Shutter Door', category: 'street', size: [1.08, 2.4, 0.3], surface: 'metal_corrugated', collide: false, bulletPass: true, desc: 'Closed steel roller shutter with its box; origin at the wall, reaching -Z.' },
  { id: 'kit_shutter_wide', kit: 'cordon', name: 'Roller Shutter Front', category: 'street', size: [2.1, 1.85, 0.3], surface: 'metal_corrugated', collide: false, bulletPass: true, desc: 'Wide shop-front roller shutter; origin at the wall, reaching -Z.' },
  { id: 'kit_shutter_low', kit: 'cordon', name: 'Roller Shutter Window', category: 'street', size: [1.6, 1.56, 0.17], surface: 'metal_corrugated', collide: false, bulletPass: true, desc: 'Window roller shutter; origin at the wall, reaching -Z.' },
  {
    id: 'kit_street_lamp', kit: 'cordon', name: 'Street Lamp', category: 'street', size: [0.72, 3.88, 0.4], surface: 'metal_plate',
    boxes: [box(-0.155, 0, -0.155, 0.155, 2.6, 0.155), box(-0.357, 2.6, -0.198, 0.357, 3.871, 0.198)],
    desc: 'Old cast-iron street lamp with a lantern head.',
  },
  { id: 'kit_security_light', kit: 'cordon', name: 'Security Light', category: 'street', size: [0.32, 0.53, 0.42], surface: 'painted_metal', collide: false, bulletPass: true, desc: 'Wall-mounted security floodlight; origin at the wall, reaching -Z.' },
  { id: 'kit_wall_lamp', kit: 'cordon', name: 'Wall Lamp', category: 'industrial', size: [0.27, 0.43, 0.14], surface: 'metal_plate', collide: false, bulletPass: true, desc: 'Caged industrial wall lamp; origin at the wall, reaching -Z.' },
  {
    id: 'kit_hydrant', kit: 'cordon', name: 'Fire Hydrant', category: 'street', size: [0.29, 0.8, 0.33], surface: 'painted_metal',
    boxes: [box(-0.142, 0, -0.164, 0.142, 0.799, 0.164)],
    desc: 'Aged cast-iron fire hydrant with chained caps.',
  },
  {
    id: 'kit_sandbags', kit: 'cordon', name: 'Bagged Wall', category: 'barrier', size: [2.12, 0.84, 0.54], surface: 'sandbag',
    boxes: [box(-1.059, 0, -0.266, 1.059, 0.84, 0.266)],
    desc: 'Low wall of stacked cement sacks, kneel shoot-over height.',
  },
  { id: 'kit_trash_bags', kit: 'cordon', name: 'Rubbish Bags', category: 'street', size: [1.08, 0.58, 0.94], surface: 'fabric', collide: false, bulletPass: true, desc: 'Three tied black rubbish bags.' },
  {
    id: 'kit_barrel', kit: 'cordon', name: 'Steel Drum', category: 'crate', size: [0.65, 0.93, 0.65], surface: 'painted_metal', pen: 0.7,
    boxes: [box(-0.322, 0, -0.324, 0.322, 0.93, 0.324)],
    desc: 'Worn, dented steel oil drum.',
  },
  {
    id: 'kit_crates', kit: 'cordon', name: 'Crate Stack', category: 'crate', size: [1.28, 0.92, 0.6], surface: 'wood_crate', pen: 0.35,
    boxes: [box(-0.626, 0, -0.265, 0.626, 0.455, 0.265), box(-0.637, 0.455, -0.297, 0.637, 0.92, 0.297)],
    desc: 'Two stacked wooden military crates, kneel shoot-over height.',
  },
  {
    id: 'kit_crates_tall', kit: 'cordon', name: 'Tall Crate Stack', category: 'crate', size: [1.28, 1.38, 0.61], surface: 'wood_crate', pen: 0.35,
    boxes: [box(-0.626, 0, -0.265, 0.626, 0.455, 0.265), box(-0.635, 0.455, -0.289, 0.635, 0.91, 0.289), box(-0.64, 0.91, -0.305, 0.64, 1.375, 0.305)],
    desc: 'Three stacked wooden military crates, kneel-hide height.',
  },
  {
    id: 'kit_planter', kit: 'cordon', name: 'Planter Box', category: 'street', size: [0.93, 0.86, 0.67], surface: 'wood_planks', pen: INF,
    boxes: [box(-0.462, 0, -0.333, 0.462, 0.855, 0.333)],
    desc: 'Weathered timber planter full of earth.',
  },
  { id: 'kit_fire_escape', kit: 'cordon', name: 'Fire Escape Landing', category: 'industrial', size: [4.8, 1.76, 1.39], surface: 'metal_plate', collide: false, bulletPass: true, desc: 'Steel fire-escape landing with its railing; the map builds its floor and clips.' },
  // Facade and street dressing (2026-11-30): nothing here collides; the walls and the cover do.
  { id: 'kit_window', kit: 'cordon', name: 'Steel Window', category: 'street', size: [1.56, 1.75, 0.22], surface: 'glass', collide: false, bulletPass: true, desc: 'Steel-framed factory window, glazed; origin at the wall, reaching -Z.' },
  { id: 'kit_shopfront', kit: 'cordon', name: 'Shop Window', category: 'street', size: [2.84, 2.02, 0.27], surface: 'glass', collide: false, bulletPass: true, desc: 'Wide glazed shop window with its sill; origin at the wall, reaching -Z.' },
  { id: 'kit_door', kit: 'cordon', name: 'Door', category: 'street', size: [1.12, 2.26, 0.23], surface: 'wood_planks', collide: false, bulletPass: true, desc: 'Panelled street door in its frame; origin at the wall, reaching -Z.' },
  { id: 'kit_door_glass', kit: 'cordon', name: 'Glazed Door', category: 'street', size: [1.48, 2.81, 0.44], surface: 'glass', collide: false, bulletPass: true, desc: 'Glazed entrance door with a fanlight; origin at the wall, reaching -Z.' },
  { id: 'kit_pipe', kit: 'cordon', name: 'Downpipe', category: 'industrial', size: [0.16, 3.0, 0.16], surface: 'metal_plate', collide: false, bulletPass: true, desc: 'Three metres of galvanised downpipe, 11 cm off the wall (origin on the wall, reaching -Z); stacked by the map.' },
  { id: 'kit_pipe_head', kit: 'cordon', name: 'Downpipe Head', category: 'industrial', size: [0.34, 0.37, 0.34], surface: 'metal_plate', collide: false, bulletPass: true, desc: 'The hopper at the top of a downpipe; origin on the wall, reaching -Z.' },
  {
    id: 'kit_pole', kit: 'cordon', name: 'Utility Pole', category: 'street', size: [1.21, 6.13, 0.87], surface: 'wood_planks',
    boxes: [box(-0.082, 0, -0.082, 0.082, 3.6, 0.082), box(-0.355, 3.6, -0.431, 0.355, 5.2, 0.431), box(-0.605, 5.2, -0.431, 0.605, 6.13, 0.431)],
    desc: 'Timber utility pole with its fittings and cross-arm (out of reach overhead).',
  },
  { id: 'kit_tyres', kit: 'cordon', name: 'Old Tyres', category: 'street', size: [1.05, 0.6, 0.75], surface: 'rubber', collide: false, bulletPass: true, anyYaw: true, desc: 'Three dumped tyres and one leaning on them.' },
  { id: 'kit_crates_plastic', kit: 'cordon', name: 'Plastic Crate', category: 'street', size: [0.51, 0.25, 0.41], surface: 'rubber', collide: false, bulletPass: true, anyYaw: true, desc: 'A plastic delivery crate left out.' },
  { id: 'kit_boxes', kit: 'cordon', name: 'Cardboard Boxes', category: 'street', size: [0.88, 0.68, 0.58], surface: 'fabric', collide: false, bulletPass: true, anyYaw: true, desc: 'Three cardboard boxes left out.' },
  { id: 'kit_manhole', kit: 'cordon', name: 'Manhole Cover', category: 'street', size: [0.69, 0.07, 0.69], surface: 'metal_plate', collide: false, bulletPass: true, anyYaw: true, desc: 'Cast-iron cover in its frame, 4 cm proud of the ground (origin at ground level).' },
  { id: 'kit_camera', kit: 'cordon', name: 'Security Camera', category: 'street', size: [0.14, 0.21, 0.39], surface: 'painted_metal', collide: false, bulletPass: true, desc: 'Wall-mounted CCTV camera; origin at the wall, reaching -Z.' },
  { id: 'kit_fuse_box', kit: 'cordon', name: 'Fuse Box', category: 'industrial', size: [0.46, 0.5, 0.4], surface: 'painted_metal', collide: false, bulletPass: true, desc: 'Wall fuse box with its door hanging open; origin at the wall, reaching -Z.' },
  { id: 'kit_shutter_graffiti', kit: 'cordon', name: 'Tagged Shutter', category: 'street', size: [0.98, 1.55, 0.15], surface: 'metal_corrugated', collide: false, bulletPass: true, desc: 'Narrow roller shutter covered in graffiti; origin at the wall, reaching -Z.' },
  {
    id: 'kit_chalkboard', kit: 'cordon', name: 'Pavement Sign', category: 'street', size: [0.92, 1.51, 0.76], surface: 'wood_planks', collide: false, bulletPass: true,
    // The two boards of the A-frame hide what is behind them. Quarter turns only (an axis-aligned box).
    sight: [box(-0.44, 0.12, -0.3, 0.44, 1.45, 0.3)],
    desc: 'A-frame chalkboard sign outside a shop.',
  },
  // Bluestone's kit (tools/assets/kit/kits/bluestone.json): Poly Haven site plant and stores for a
  // working granite quarry, on the Bluestone atlas. Boxes from `node build.mjs bluestone --boxes`.
  { id: 'kit_flood_tower', kit: 'bluestone', name: 'Site Floodlight', category: 'industrial', size: [0.79, 1.79, 0.77], surface: 'painted_metal', collide: false, bulletPass: true, desc: 'Yellow twin-head site floodlight on a tripod stand.' },
  {
    id: 'kit_generator', kit: 'bluestone', name: 'Site Generator', category: 'industrial', size: [0.83, 0.58, 0.58], surface: 'painted_metal', pen: 0.8,
    boxes: [box(-0.414, 0, -0.287, 0.414, 0.577, 0.287)],
    desc: 'Yellow portable petrol generator in its tube frame.',
  },
  {
    id: 'kit_compressor', kit: 'bluestone', name: 'Air Compressor', category: 'industrial', size: [0.48, 1.15, 1.19], surface: 'painted_metal', pen: 0.8,
    // The compressor as the kit draws it: 0.48 x 1.15 x 1.19 m (the hold measure, 13.5: the box is
    // the drawn bounds - the old box stood 45 cm behind the machine). The imported part keeps the
    // asset's own pivot (its tank sits 20 cm behind the origin), so the collider is off-centre: a
    // box lies inside its prop's size, not necessarily centred on the origin.
    boxes: [box(-0.23, 0, -0.39, 0.25, 1.15, 0.8)],
    desc: 'Old wheeled air compressor: a pale tank under a rusty motor and pump.',
  },
  {
    id: 'kit_storage_cart', kit: 'bluestone', name: 'Storage Cart', category: 'industrial', size: [1.62, 1.38, 1.12], surface: 'painted_metal', pen: 0.6,
    boxes: [box(-0.807, 0, -0.556, 0.807, 1.377, 0.556)],
    desc: 'Green steel storage cart with two shelves and a locker, kneel-hide height.',
  },
  {
    id: 'kit_tool_cart', kit: 'bluestone', name: 'Tool Cart', category: 'industrial', size: [1.29, 0.97, 0.77], surface: 'painted_metal', pen: 0.6,
    boxes: [box(-0.642, 0, -0.382, 0.642, 0.965, 0.382)],
    desc: 'Workshop tool cart with drawers, kneel shoot-over height.',
  },
  {
    id: 'kit_welding_cart', kit: 'bluestone', name: 'Welding Cart', category: 'industrial', size: [0.85, 1.57, 0.67], surface: 'painted_metal', pen: 0.6,
    boxes: [box(-0.424, 0, -0.332, 0.424, 1.563, 0.332)],
    desc: 'Welding trolley with two gas bottles chained upright.',
  },
  {
    id: 'kit_drums', kit: 'bluestone', name: 'Oil Drums', category: 'industrial', size: [1.14, 0.9, 0.58], surface: 'metal_rust', pen: 0.7,
    boxes: [box(-0.568, 0, -0.287, 0.568, 0.891, 0.287)],
    desc: 'Two worn steel oil drums, kneel shoot-over height.',
  },
  {
    id: 'kit_ammo_crates', kit: 'bluestone', name: 'Explosives Crates', category: 'crate', size: [1.27, 0.92, 0.58], surface: 'wood_crate', pen: 0.35,
    boxes: [box(-0.626, 0, -0.265, 0.626, 0.455, 0.265), box(-0.635, 0.455, -0.289, 0.635, 0.92, 0.289)],
    desc: 'Two stencilled wooden military crates, stacked: the quarry magazine\'s stores, kneel shoot-over height.',
  },
  {
    id: 'kit_ammo_crates_tall', kit: 'bluestone', name: 'Tall Explosives Crates', category: 'crate', size: [1.28, 1.38, 0.6], surface: 'wood_crate', pen: 0.35,
    boxes: [box(-0.626, 0, -0.265, 0.626, 0.455, 0.265), box(-0.635, 0.455, -0.289, 0.635, 0.91, 0.289), box(-0.637, 0.91, -0.297, 0.637, 1.375, 0.297)],
    desc: 'Three stencilled wooden military crates, stacked, kneel-hide height.',
  },
  {
    id: 'kit_long_crates', kit: 'bluestone', name: 'Long Crates', category: 'crate', size: [1.83, 0.91, 1.02], surface: 'wood_crate', pen: 0.35,
    boxes: [box(-0.913, 0, -0.495, 0.912, 0.3, 0.491), box(-0.913, 0.3, -0.507, 0.913, 0.6, 0.507), box(-0.913, 0.6, -0.489, 0.913, 0.901, 0.493)],
    desc: 'Three flat olive military crates, stacked, kneel shoot-over height.',
  },
  {
    id: 'kit_quarry_barrier', kit: 'bluestone', name: 'Haul Road Barrier', category: 'barrier', size: [1.56, 0.84, 0.65], surface: 'concrete',
    boxes: [box(-0.778, 0, -0.324, 0.778, 0.3, 0.324), box(-0.775, 0.3, -0.176, 0.776, 0.55, 0.184), box(-0.775, 0.55, -0.13, 0.773, 0.831, 0.108)],
    desc: 'Precast concrete barrier on the haul road, kneel shoot-over height.',
  },
  {
    id: 'kit_boulder', kit: 'bluestone', name: 'Boulder', category: 'nature', size: [1.29, 1.01, 1.84], surface: 'concrete',
    boxes: [box(-0.631, 0, -0.92, 0.641, 0.5, 0.912), box(-0.641, 0.5, -0.718, 0.502, 1.004, 0.92)],
    desc: 'A weathered boulder knocked off the face, kneel shoot-over height.',
  },
  // Scanned rock skins over Bluestone's quarry faces (the face behind is the collision), talus and rubble, the work sites' stores.
  { id: 'kit_cliff_big', kit: 'bluestone', name: 'Cliff Face (wide)', category: 'nature', size: [10.12, 5.39, 1.66], surface: 'concrete', collide: false, bulletPass: true, anyYaw: true, desc: 'Scanned cliff face, graded to the grey of the quarry, skinning a tall face.' },
  { id: 'kit_cliff', kit: 'bluestone', name: 'Cliff Face', category: 'nature', size: [7.46, 4.47, 1.33], surface: 'concrete', collide: false, bulletPass: true, anyYaw: true, desc: 'Scanned boulder cliff, graded grey, skinning a quarry face.' },
  { id: 'kit_rockface', kit: 'bluestone', name: 'Rock Face', category: 'nature', size: [4.97, 3.21, 1.16], surface: 'concrete', collide: false, bulletPass: true, anyYaw: true, desc: 'Scanned rock face, graded grey, skinning a bench face.' },
  { id: 'kit_rockface_small', kit: 'bluestone', name: 'Rock Face (small)', category: 'nature', size: [3.27, 2.48, 0.76], surface: 'concrete', collide: false, bulletPass: true, anyYaw: true, desc: 'Small scanned rock face, graded grey, for a low face or a gap.' },
  { id: 'kit_talus', kit: 'bluestone', name: 'Talus', category: 'nature', size: [6.4, 0.47, 1.76], surface: 'concrete', collide: false, bulletPass: true, anyYaw: true, desc: 'A low line of scanned rubble at the foot of a quarry face.' },
  { id: 'kit_rubble', kit: 'bluestone', name: 'Rubble', category: 'nature', size: [3.7, 0.22, 2.13], surface: 'concrete', collide: false, bulletPass: true, anyYaw: true, desc: 'Broken stone scattered on the floor, ankle high.' },
  { id: 'kit_cement_bags', kit: 'bluestone', name: 'Cement Bags', category: 'industrial', size: [1.43, 0.36, 0.73], surface: 'fabric', collide: false, bulletPass: true, anyYaw: true, desc: 'Five paper sacks of cement, two layers on the ground.' },
  { id: 'kit_wood_crates', kit: 'bluestone', name: 'Wooden Crates', category: 'crate', size: [1.73, 0.35, 0.49], surface: 'wood_planks', collide: false, bulletPass: true, anyYaw: true, desc: 'Two small wooden tool crates on the ground.' },
  { id: 'kit_power_box', kit: 'bluestone', name: 'Power Box', category: 'industrial', size: [0.47, 0.51, 0.41], surface: 'metal_plate', collide: false, bulletPass: true, desc: 'A site distribution box on a wall, its door ajar.' },
  { id: 'kit_pipes', kit: 'bluestone', name: 'Pipe Run', category: 'industrial', size: [1.42, 1.96, 0.32], surface: 'metal_plate', collide: false, bulletPass: true, desc: 'Flanged steel pipes and a valve on a plant wall.' },
  {
    id: 'kit_rack', kit: 'bluestone', name: 'Steel Rack', category: 'industrial', size: [0.93, 1.9, 0.62], surface: 'metal_plate', bulletPass: true,
    boxes: [box(-0.463, 0, -0.305, 0.463, 1.9, 0.305)],
    desc: 'A worn steel shelving rack against a wall: it stops a player, not a bullet or the eye.',
  },
  { id: 'kit_crane_winch', kit: 'bluestone', name: 'Crane Hoist', category: 'industrial', size: [4.59, 4.54, 1.23], surface: 'painted_metal', collide: false, bulletPass: true, desc: 'The hoist trolley of an overhead crane, its hook hanging below; origin at the underside of the girder it rides.' },
];

function freezeBox(b, def) {
  const clip = b.clip === true;
  return Object.freeze({
    min: Object.freeze(b.min.slice()),
    max: Object.freeze(b.max.slice()),
    surface: b.surface || def.surface,
    pen: clip ? INF : b.pen !== undefined ? b.pen : def.pen,
    decals: clip ? false : b.decals !== undefined ? b.decals === true : def.decals,
    clip,
  });
}

/** @type {ReadonlyArray<PropDef>} */
export const PROP_LIST = Object.freeze(
  RAW.map((raw, index) => {
    const collide = raw.collide !== false;
    const def = {
      id: raw.id,
      index,
      name: raw.name,
      category: /** @type {PropDef['category']} */ (raw.category),
      size: /** @type {Vec3Tuple} */ (Object.freeze(raw.size.slice())),
      surface: raw.surface,
      collide,
      bulletPass: raw.bulletPass === true,
      pen: raw.pen !== undefined ? raw.pen : INF,
      penetrable: false,
      variants: /** @type {string[]} */ (Object.freeze((raw.variants || ['default']).slice())),
      anyYaw: raw.anyYaw === true,
      emitter: raw.emitter || null,
      light: raw.light ? Object.freeze({ ...raw.light, offset: /** @type {Vec3Tuple} */ (Object.freeze(raw.light.offset.slice())) }) : null,
      sway: raw.sway === true,
      decals: raw.decals === true,
      hp: raw.hp || 0,
      blast: raw.blast !== undefined ? raw.blast : 1,
      desc: raw.desc,
      kit: raw.kit || null,
      boxes: /** @type {any} */ (null),
      sight: /** @type {any} */ (null),
    };
    const rawBoxes = collide ? raw.boxes || [bx(raw.size[0], raw.size[1], raw.size[2])] : [];
    def.boxes = Object.freeze(rawBoxes.map((b) => freezeBox(b, def)));
    def.penetrable = def.boxes.some((b) => Number.isFinite(b.pen));
    def.decals = def.boxes.some((b) => b.decals);
    def.sight = Object.freeze((raw.sight || []).map((b) => Object.freeze({ min: Object.freeze(b.min.slice()), max: Object.freeze(b.max.slice()) })));
    for (const b of def.sight) {
      if (!(b.max[0] > b.min[0] && b.max[1] > b.min[1] && b.max[2] > b.min[2])) throw new Error(`props: ${raw.id} has a degenerate sight box`);
      // Placed at any yaw, the box does not turn with the prop: only a centred square is the same box at every yaw.
      if (def.anyYaw && !(b.min[0] === -b.max[0] && b.min[2] === -b.max[2] && b.max[0] === b.max[2])) {
        throw new Error(`props: ${raw.id} turns freely, so its sight boxes must be centred squares`);
      }
    }
    return Object.freeze(def);
  }),
);
export const PROP_IDS = Object.freeze(PROP_LIST.map((p) => p.id));
/** @type {Readonly<Record<string, PropDef>>} */
export const PROPS = Object.freeze(Object.fromEntries(PROP_LIST.map((p) => [p.id, p])));
export const PROP_CATEGORIES = Object.freeze(['container', 'crate', 'barrier', 'vehicle', 'industrial', 'street', 'furniture', 'nature']);

/** @param {string} id @returns {PropDef|null} */
export function getProp(id) {
  return PROPS[id] || null;
}
export function isPropId(id) {
  return Object.prototype.hasOwnProperty.call(PROPS, id);
}

/**
 * Rotate a local XZ point by `quarter` quarter turns of yaw.
 * yaw = quarter * PI/2, counter-clockwise from above: local -Z (front) turns toward -X.
 * @param {number} x @param {number} z @param {number} quarter integer (any sign)
 * @param {number[]} out receives [x', z']
 */
export function rotateQuarter(x, z, quarter, out) {
  switch (((quarter % 4) + 4) % 4) {
    case 0:
      out[0] = x;
      out[1] = z;
      break;
    case 1:
      out[0] = z;
      out[1] = -x;
      break;
    case 2:
      out[0] = -x;
      out[1] = -z;
      break;
    default:
      out[0] = -z;
      out[1] = x;
  }
  return out;
}

const _a = [0, 0];
const _b = [0, 0];

/**
 * World-space collision boxes of one placed prop.
 * @param {PropDef} def
 * @param {number} x @param {number} y @param {number} z world position of the prop origin
 * @param {number} quarter yaw in quarter turns
 * @returns {Array<{min:Vec3Tuple, max:Vec3Tuple, surface:string, pen:number, decals:boolean, clip:boolean}>} fresh array of fresh boxes
 */
export function propWorldBoxes(def, x, y, z, quarter) {
  /** @type {Array<{min:Vec3Tuple, max:Vec3Tuple, surface:string, pen:number, decals:boolean, clip:boolean}>} */
  const out = [];
  for (const b of def.boxes) {
    rotateQuarter(b.min[0], b.min[2], quarter, _a);
    rotateQuarter(b.max[0], b.max[2], quarter, _b);
    out.push({
      min: [x + Math.min(_a[0], _b[0]), y + b.min[1], z + Math.min(_a[1], _b[1])],
      max: [x + Math.max(_a[0], _b[0]), y + b.max[1], z + Math.max(_a[1], _b[1])],
      surface: b.surface,
      pen: b.pen,
      decals: b.decals,
      clip: b.clip,
    });
  }
  return out;
}

/**
 * World-space sight boxes of one placed prop (PropDef.sight). A prop that turns freely has only
 * centred square sight boxes, which are the same box at every yaw: they are not turned.
 * @param {PropDef} def
 * @param {number} x @param {number} y @param {number} z world position of the prop origin
 * @param {number} yaw radians
 * @returns {Array<{min:Vec3Tuple, max:Vec3Tuple}>} fresh array of fresh boxes
 */
export function propSightBoxes(def, x, y, z, yaw) {
  const quarter = yawToQuarter(yaw);
  if (quarter === null && !def.anyYaw) throw new Error(`propSightBoxes: ${def.id} only turns in quarter turns`);
  const q = quarter === null ? 0 : quarter;
  /** @type {Array<{min:Vec3Tuple, max:Vec3Tuple}>} */
  const out = [];
  for (const b of def.sight) {
    rotateQuarter(b.min[0], b.min[2], q, _a);
    rotateQuarter(b.max[0], b.max[2], q, _b);
    out.push({
      min: [x + Math.min(_a[0], _b[0]), y + b.min[1], z + Math.min(_a[1], _b[1])],
      max: [x + Math.max(_a[0], _b[0]), y + b.max[1], z + Math.max(_a[1], _b[1])],
    });
  }
  return out;
}

/**
 * Convert a yaw in radians to quarter turns, or null if it is not a multiple
 * of 90 degrees (within 0.001 rad).
 * @param {number} yaw @returns {number|null} 0..3
 */
export function yawToQuarter(yaw) {
  const q = yaw / (Math.PI / 2);
  const r = Math.round(q);
  if (Math.abs(q - r) > 0.001) return null;
  return ((r % 4) + 4) % 4;
}
