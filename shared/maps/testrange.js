// Proving Ground: a compact (44 x 32 m) but complete test map. It exercises
// every MapBuilder feature and gameplay mechanic the real maps rely on:
// jumpable crates, a two-storey building with stairs and windows, a raised
// platform with a ramp and steps, penetration test walls, props from every
// category, spawns for both teams and FFA, lights, decals and a lighting preset.
// Dev-only: offered in the lobby only while no real map is available.

import { MapBuilder } from './builder.js';

/** @returns {import('../types.js').MapDef} */
export function build() {
  const b = new MapBuilder({
    id: 'testrange',
    name: 'Proving Ground',
    blurb: 'Compact training yard with a two-storey office, cover lanes and a vehicle ramp.',
  });

  b.bounds([-22, -0.5, -16], [22, 14, 16]);
  b.lighting({
    timeOfDay: 'late afternoon',
    skyMeasured: { irradiance: 5.271348723599174, median: 0.9577181935310364, rgb: [4.372, 5.35, 7.143] },
    sunDir: [-0.55, 0.62, 0.56],
    sunColor: 0xffe0b8,
    sunIntensity: 4.6,
    skyTurbidity: 5,
    skyRayleigh: 1.4,
    // firstmin-2, the world's look: deeper shade (less sky fill), haze you can see at fighting range, a filmic grade.
    ambientIntensity: 0.85,
    fogColor: 0xc8c2b2,
    fogDensity: 0.0069,
    exposure: 1.0,
    grade: { temperature: 0.2, contrast: 1.15, saturation: 0.9, splitTone: 0.58, vignette: 0.36 },
    windDir: [0.8, 0.6],
    windStrength: 0.35,
    dust: 0.4,
    ambience: 'range',
    backdrop: 'range',
  });

  // ---- ground and boundary -------------------------------------------------
  b.ground('asphalt');
  b.floor([-6, -6], [6, 6], 0.02, 'concrete', { thickness: 0.02, tint: 2 }); // central apron
  b.floor([2, -15.9], [7.5, -9], 0.02, 'gravel', { thickness: 0.02 }); // service bay
  b.perimeter({ height: 5, thickness: 0.6, surface: 'concrete', tint: 1 });

  // ---- two-storey office (north-east) ---------------------------------------
  const office = b.building([8, -13], [18, -5], {
    storeys: 2,
    storeyHeight: 3.2,
    thickness: 0.25,
    wall: 'plaster',
    wallTint: 0,
    floor: 'tile',
    slab: 'concrete',
    roof: 'concrete_dark',
    parapet: 0.9,
    stairHole: { min: [9.5, -12.75], max: [13.9, -11.1] },
    openings: [
      {
        // Ground-floor windows are firing slits: explicit sill+head keep them 1.1 m clear —
        // tighter than the 1.2 m crouch hull, so nobody exits through them; left unclipped on
        // purpose. (The builder default is now crouch-clear, sill + HULL_CROUCH; these two
        // openings opt out explicitly so the slits stay slits.)
        s: [{ at: 2.0, width: 1.2 }, { at: 6.5, width: 1.6, sill: 1.0, head: 2.1 }],
        w: [{ at: 2.0, width: 1.2, sill: 1.0, head: 2.1 }, { at: 5.5, width: 1.2 }],
      },
      {
        s: [{ at: 2.5, width: 1.6, sill: 0.9, clip: true }, { at: 7.0, width: 1.6, sill: 0.9, clip: true }],
        w: [{ at: 4.5, width: 1.8, sill: 0.9, clip: true }],
      },
    ],
  });
  const f0 = office.floors[0]; // 0.08
  const f1 = office.floors[1]; // 3.2
  b.stairs({ at: [9.5, f0, -12.1], dir: '+x', rise: f1 - f0, run: 4.4, width: 1.2, surface: 'concrete', tint: 1 });
  b.prop('railing', 10.5, f1, -11.07);
  b.prop('railing', 12.5, f1, -11.07);
  b.prop('table', 15, f0, -8);
  b.prop('desk', 16.5, f0, -11.5);
  b.prop('locker_row', 16.6, f0, -5.55, 180);
  b.prop('desk', 16, f1, -7, 90);
  b.prop('cardboard_boxes', 9.2, f1, -6.2);
  b.prop('ammo_crate', 12, f1, -6, 0, { variant: 'olive' });
  b.prop('ac_unit', 10, office.roofY, -7);
  b.prop('antenna', 16.5, office.roofY, -11.5);
  b.prop('awning', 10, 2.4, -5, 180, { variant: 'canvas' });
  b.prop('pipe_run', 8, 2.6, -9, 90);
  b.prop('bench', 13, 0, -4.4);
  b.light([13, 2.55, -8.5], { color: 0xffd9a8, intensity: 45, range: 9, fixture: 'bulb' });
  b.light([13, 5.75, -8], { color: 0xe8f0ff, intensity: 40, range: 9, fixture: 'tube', flicker: 0.15 });

  // ---- raised platform with ramp and steps (south-east) ---------------------
  b.box([12, 0, 8], [20, 1.5, 15], 'concrete_dark', { kind: 'block' });
  b.ramp({ at: [7.5, 0, 13.5], dir: '+x', rise: 1.5, run: 4.5, width: 2, surface: 'concrete' });
  b.stairs({ at: [16, 0, 5.6], dir: '+z', rise: 1.5, run: 2.4, width: 1.2, surface: 'concrete' });
  b.prop('railing', 12.03, 1.5, 10.2, 90);
  b.prop('water_tank', 18.8, 1.5, 13.8);
  b.prop('generator', 18.5, 1.5, 9);
  b.light([16, 5.2, 11.5], { kind: 'spot', color: 0xfff2d8, intensity: 120, range: 14, dir: [0, -1, 0], angle: 0.9, fixture: 'flood' });

  // ---- penetration test walls (south-west) ----------------------------------
  // 2.7 m and capped by a clip: from cover a mantle reaches (1.55 m) or a parked pickup's cab no
  // jump gets onto them (tests/shared-reach).
  b.wall([-14, 4], [-8, 4], { height: 2.7, topClip: 1.0, thickness: 0.1, surface: 'wood_planks' }); // every weapon passes
  b.wall([-14, 8], [-8, 8], { height: 2.7, topClip: 1.0, thickness: 0.05, surface: 'metal_corrugated' }); // sheet metal
  // Firing slit, not an exit: explicit 2.1 m head keeps it 1.1 m clear — tighter than the 1.2 m
  // crouch hull (the builder default is now crouch-clear; this opening opts out), left unclipped.
  b.wall([-14, 12], [-8, 12], { height: 2.7, topClip: 1.0, thickness: 0.2, surface: 'plaster', tint: 1, openings: [{ at: 3, width: 1.4, sill: 1.0, head: 2.1 }] });
  b.wall([-6, 10], [-1, 10], { height: 2.7, topClip: 1.0, thickness: 0.4, surface: 'concrete' }); // nothing passes

  // ---- central cover ---------------------------------------------------------
  const A = 0.02; // apron top
  b.prop('crate_wood_m', -1.5, A, -1);
  b.prop('crate_wood_m', 0, A, 0.4);
  b.prop('crate_wood_s', 0, A + 1.0, 0.4);
  b.prop('crate_wood_l', 3, A, -2.5);
  b.prop('crate_wood_s', -3, A, 2.5);
  b.prop('pallet_stack', 4, A, 3);
  b.prop('pallet', -4.5, A, -3.5);
  b.prop('barrel', 1.6, A, 2.6, 0, { variant: 'blue' });
  b.prop('barrel', 2.3, A, 2.9, 0, { variant: 'rust' });
  b.prop('barrel', 1.9, A, 3.5, 0, { variant: 'red' });
  b.prop('ammo_crate', -2.6, A, -2.8, 90, { variant: 'tan' });
  b.prop('tyre_stack', 5, A, -5);
  b.prop('cable_spool', -5, A, 5);
  b.prop('sack_pile', 0, 0, 7.5);
  b.prop('jersey_barrier', -9, 0, -3);
  b.prop('jersey_barrier', -9, 0, 0.5, 90);
  b.prop('sandbag_wall', 7, 0, 1, 90);
  b.prop('hesco', 7, 0, -3);
  b.prop('hesco_row', 0, 0, -8.5);
  b.prop('concrete_block', -13, 0, -3);
  b.prop('bollard', 6.5, 0, 6.5);
  b.prop('bollard', -6.5, 0, 6.5);
  b.prop('fence_chainlink', -20, 0, 5);
  b.prop('fence_chainlink', -17, 0, 5);
  b.prop('fence_metal', -11, 0, 0, 90);

  // ---- containers, vehicles, industrial -------------------------------------
  b.prop('container_20', -14, 0, -9, 0, { variant: 'blue' });
  b.prop('container_20_open', -4, 0, -11.5, 270, { variant: 'red' });
  b.prop('shelf_rack', -8.5, 0, -14.8);
  b.prop('dumpster', 6.5, A, -14, 0, { variant: 'green' });
  b.prop('tarp', 4, A, -12, 0, { variant: 'olive' });
  b.prop('cargo_truck', -19, 0, 0, 0, { variant: 'olive' });
  b.prop('sedan', 2.5, 0, 12.5, 90, { variant: 'grey' });
  b.prop('pickup', -17.5, 0, 11.5, 0, { variant: 'tan' });
  b.prop('forklift', 10, 0, 4, 180);
  b.prop('market_stall', -8, 0, -5, 0, { variant: 'blue' });
  b.prop('rubble_pile', 9, 0, 9);
  b.prop('burning_barrel', -12, 0, 14.2);

  // ---- street furniture and nature ------------------------------------------
  b.prop('street_light', -7, 0, -15.5, 180);
  b.prop('street_light', 7.5, 0, 15.5);
  b.prop('power_pole', -21.5, 0, -15.5);
  b.prop('power_pole', -21.5, 0, 15.5);
  b.prop('power_pole', 21.5, 0, 15.5);
  b.cable([-21.5, 8.2, -15.5], [-21.5, 8.2, 15.5], { sag: 1.1 });
  b.cable([-21.5, 8.2, 15.5], [21.5, 8.2, 15.5], { sag: 1.4 });
  b.prop('traffic_cone', 7, 0, 12.2, 20);
  b.prop('traffic_cone', 7, 0, 14.8, 75);
  b.prop('traffic_cone', 9, 0, 12.2, 140);
  b.prop('sign_board', -2, 0, -15.3, 180, { text: 'PROVING GROUND' });
  b.prop('flag_pole', 19, 0, -3.5);
  b.prop('bush', 20.9, 0, 6.8, 30);
  b.prop('bush', -21, 0, -9.5, 110);
  b.prop('palm_tree', 19, 0, -15.2);
  b.prop('dead_tree', -21, 0, 3.5);

  // ---- decals -----------------------------------------------------------------
  b.decal('road_dash', [-14, 0, 1.5], { size: [10, 0.15], color: 0xd8d4c4 });
  b.decal('hazard_stripes', [7.2, 0, 13.5], { size: [0.5, 2] });
  b.decal('oil_stain', [-17.0, 0, 1], { size: [1.6, 1.2], rot: 25 });
  b.decal('crack', [3, A, 4.5], { size: [2.5, 1.5], rot: 40 });
  b.decal('tyre_marks', [5, 0, 13.5], { size: [4, 1.6] });
  b.decal('manhole', [-7, 0, -12], { size: [0.8, 0.8] });
  b.decal('scorch', [-12, 0, 14.2], { size: [1.6, 1.6] });
  b.decal('sand_drift', [20.5, 0, 6.5], { size: [2.5, 2] });
  b.decal('stencil_text', [-11, 1.6, 3.95], { normal: [0, 0, -1], size: [2.4, 0.4], text: 'WOOD 100 MM', color: 0x1c1c1c });
  b.decal('stencil_text', [-11, 1.6, 7.975], { normal: [0, 0, -1], size: [2.4, 0.4], text: 'STEEL SHEET', color: 0xe6e2d6 });
  b.decal('stencil_text', [-12.6, 1.9, 11.9], { normal: [0, 0, -1], size: [2.0, 0.35], text: 'PLASTER 200 MM', color: 0x1c1c1c });
  b.decal('stencil_text', [-3.5, 1.6, 9.8], { normal: [0, 0, -1], size: [2.4, 0.4], text: 'CONCRETE', color: 0x1c1c1c });
  b.decal('grime', [13, 0.4, -5], { normal: [0, 0, 1], size: [9.5, 0.8], opacity: 0.7 });
  b.decal('poster', [8, 1.6, -6], { normal: [-1, 0, 0], size: [0.6, 0.85], text: 'RANGE RULES' });
  b.decal('water_stain', [18, 4.2, -9], { normal: [1, 0, 0], size: [1.2, 2.4], opacity: 0.6 });

  // ---- spawns -----------------------------------------------------------------
  // ALPHA holds the west edge facing east, BRAVO the east edge facing west.
  const E = -90;
  const W = 90;
  b.spawn('alpha', -20.5, 0, -14.5, E);
  b.spawn('alpha', -18.5, 0, -14.5, E);
  b.spawn('alpha', -20.5, 0, -12, E);
  b.spawn('alpha', -20.5, 0, -6.5, E);
  b.spawn('alpha', -20.5, 0, 6.5, E);
  b.spawn('alpha', -20.5, 0, 9, E);
  b.spawn('alpha', -20.5, 0, 12, E);
  b.spawn('alpha', -20.5, 0, 14.8, E);
  b.spawn('bravo', 20.5, 0, -14.5, W);
  b.spawn('bravo', 20.5, 0, -11, 165); // past the office's wall, down the east lane
  b.spawn('bravo', 20.5, 0, -7.5, 140); // past the office, into the yard
  b.spawn('bravo', 20.5, 0, -4.5, W);
  b.spawn('bravo', 20.5, 0, -1, W);
  b.spawn('bravo', 20.5, 0, 2, W);
  b.spawn('bravo', 20.5, 0, 4.8, W);
  b.spawn('bravo', 18, 0, 3, W);
  b.spawn('ffa', -20.5, 0, -14.5, -135);
  b.spawn('ffa', 20.5, 0, -14.5, 165);
  b.spawn('ffa', -20.5, 0, 14.8, -45);
  b.spawn('ffa', 20.5, 0, 5, 45);
  b.spawn('ffa', 0.5, 0, -14.5, 180);
  b.spawn('ffa', -1, 0, 14.5, 0);
  b.spawn('ffa', -10, 0, 2, E);
  b.spawn('ffa', 8.5, 0, -2, W);
  b.spawn('ffa', 13, f0, -8, 105); // the office's door
  b.spawn('ffa', 10, f1, -7.5, E);
  b.spawn('ffa', 16, 1.5, 12, W);
  b.spawn('ffa', -11, 0, 6, E);
  b.spawn('ffa', -11, 0, 10, E);
  b.spawn('ffa', -3.5, 0, 8.5, 0);
  b.spawn('ffa', -16, 0, -5.5, E);
  b.spawn('ffa', 12, 0, 2, W);

  // ---- zones (a clean partition of the yard) ----------------------------------
  b.zone('west', 'WEST YARD', [-22, -16], [-7, 3]);
  b.zone('walls', 'TEST WALLS', [-22, 3], [-7, 16]);
  b.zone('north', 'NORTH LANE', [-7, -16], [7, -7]);
  b.zone('apron', 'APRON', [-7, -7], [7, 7]);
  b.zone('south', 'SOUTH LANE', [-7, 7], [7, 16]);
  b.zone('office', 'OFFICE', [7, -16], [22, -4]);
  b.zone('east', 'EAST YARD', [7, -4], [22, 7]);
  b.zone('platform', 'PLATFORM', [7, 7], [22, 16]);
  b.siteOf('apron');
  b.siteOf('north'); // Demolition site B (Tier 2.1)
  // Stronghold hardpoints (6.11): north lane, apron, south lane, east yard.
  b.hardpointOf('north').hardpointOf('apron').hardpointOf('south').hardpointOf('east');

  b.cinematic([
    { pos: [-19, 6.5, 13], look: [0, 1.2, 0] },
    { pos: [-6, 3.2, -13], look: [12, 2.5, -7] },
    { pos: [19, 7.5, 3], look: [2, 1, 2] },
    { pos: [4, 2.2, 14.5], look: [-11, 1.4, 6] },
  ]);

  return b.finish();
}
