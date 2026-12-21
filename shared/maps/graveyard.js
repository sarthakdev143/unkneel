// Graveyard: the co-op zombie map (playbook M9), REBUILT from scratch per
// docs/GRAVEYARD-REBUILD.md (the previous 88-solid layout is gone, not patched).
// A 64x64 m cemetery at midnight: gate and courtyard south, chapel centre,
// tombstone field west, crypts east, mausoleum + bell terrace north, keeper's
// hut north-east. BRAVO spawns are the director's anchors (2 per zone, from
// map data — server/modes/zombies.js reads them dynamically).
//
// Phase (a) blockout: structures, zones, spawns, vending cabinets, 12
// fixture-backed lights. Dressing density (phase b) follows the brief §6.

import { MapBuilder } from './builder.js';

/** @returns {import('../types.js').MapDef} */
export function build() {
  const b = new MapBuilder({
    id: 'graveyard',
    name: 'Graveyard',
    blurb: 'Sealed cemetery at night. Waves scale to the party; solo is the hardest way through it.',
  });

  b.bounds([-32, -0.5, -32], [32, 14, 32]);
  b.ground('gravel');
  b.perimeter({ height: 4.5, thickness: 0.6, surface: 'granite_block' });
  b.lighting({
    ambience: 'graveyard',
    timeOfDay: 'midnight', sunDir: [-0.36, 0.65, -0.67], sunColor: 0x8098b8,
    skyMeasured: { irradiance: 0.010030076933487016, median: 0.0031666294671595097, rgb: [0.01, 0.01, 0.01] },
    sunIntensity: 2.0, ambientIntensity: 0.7, interiorAmbient: 0.3,
    fogColor: 0x111b2c, fogDensity: 0.009, exposure: 1.3, dust: 0.08,
    grade: { temperature: -0.2, tint: 0, contrast: 1.2, saturation: 0.9, splitShadow: [-0.025, -0.005, 0.05], splitLight: [0.04, 0.012, -0.035], sunGlare: 0.25, vignette: 0.34 },
  });

  const STONE = 'granite_block';

  // ---- Chapel (x -9..9, z -13..7): hero interior, 3-door loop, north solid ----
  b.wall([-9, -13], [9, -13], { height: 5.2, surface: STONE });
  b.wall([-9, 7], [9, 7], { height: 5.2, surface: STONE, openings: [{ at: 9, width: 2.8, head: 2.6, kind: 'door' }] });
  /** @type {{height:number, surface:string, openings: Array<{at:number, width:number, sill?:number, head?:number, kind?:'door'|'window', frame?:string, clip?:boolean}>}} */
  const chapelSide = { height: 5.2, surface: STONE, openings: [
    { at: 10, width: 1.8, head: 2.5, kind: 'door' },
    { at: 15, width: 1.6, sill: 1.4, head: 3.0, kind: 'window', frame: 'metal_plate', clip: true },
  ] };
  b.wall([-9, -13], [-9, 7], chapelSide);
  b.wall([9, -13], [9, 7], chapelSide);
  b.roof([-9, -13], [9, 7], 5.2, STONE);
  b.box([-9, 4.7, -3.2], [9, 4.9, -2.8], STONE); // lantern beam the hero light hangs from
  for (const px of [-4.5, 4.5]) {
    for (const pz of [-6, 0]) {
      b.box([px - 1.5, 0, pz - 0.225], [px + 1.5, 0.95, pz + 0.225], 'wood_planks');
    }
  }
  b.box([-0.65, 0, -11.65], [0.65, 1.3, -10.35], STONE); // altar block, mantle-only
  b.light([0, 3.4, -3], { color: 0xffc48a, intensity: 150, range: 17, fixture: 'lantern' });

  // ---- Mausoleum (x -29..-17, z -29..-19): crypt interior, doors south+east ----
  b.wall([-29, -29], [-17, -29], { height: 3.4, surface: STONE });
  b.wall([-29, -19], [-17, -19], { height: 3.4, surface: STONE, openings: [{ at: 6, width: 2.2, head: 2.6, kind: 'door' }] });
  b.wall([-29, -29], [-29, -19], { height: 3.4, surface: STONE });
  b.wall([-17, -29], [-17, -19], { height: 3.4, surface: STONE, openings: [{ at: 5, width: 2.2, head: 2.6, kind: 'door' }] });
  b.roof([-29, -29], [-17, -19], 3.4, STONE);
  for (const [cx, cz] of [[-26, -26.45], [-20.5, -21]]) {
    b.box([cx - 1.1, 0, cz - 0.45], [cx + 1.1, 1.0, cz + 0.45], STONE);
  }
  b.prop('shelf_rack', -26, 0, -28.1, 0);
  b.prop('shelf_rack', -21, 0, -28.1, 0);
  b.light([-23, 2.8, -24], { color: 0xf4d7a2, intensity: 105, range: 14, fixture: 'lantern' });

  // ---- Crypts (x 14..29, z -13..7): twin halls, figure-of-eight loop ----
  /** @returns {{at:number, width:number, head:number, kind:'door'}} */
  const cryptDoor = (at, width) => ({ at, width, head: 2.6, kind: 'door' });
  b.wall([14, -13], [29, -13], { height: 3.4, surface: STONE });
  b.wall([14, 7], [29, 7], { height: 3.4, surface: STONE, openings: [cryptDoor(3.75, 2.0), cryptDoor(11.25, 2.0)] });
  b.wall([14, -13], [14, 7], { height: 3.4, surface: STONE, openings: [cryptDoor(10, 2.2), cryptDoor(16, 2.2)] });
  b.wall([29, -13], [29, 7], { height: 3.4, surface: STONE, openings: [cryptDoor(10, 2.2), cryptDoor(16, 2.2)] });
  b.wall([21.5, -13], [21.5, 7], { height: 3.4, surface: STONE, openings: [cryptDoor(10, 2.2)] });
  b.roof([14, -13], [29, 7], 3.4, STONE);
  for (const [cx, cz] of [[17, -8], [17, 2], [25, -8], [25, 2]]) {
    b.box([cx - 1.0, 0, cz - 0.4], [cx + 1.0, 0.9, cz + 0.4], STONE);
  }
  b.prop('locker_row', 17, 0, -12.2, 0);
  b.prop('locker_row', 25, 0, -12.2, 0);
  b.light([20.8, 2.8, -3], { color: 0xf4d7a2, intensity: 95, range: 14, fixture: 'bulb' });
  b.light([15, 2.8, -11], { color: 0xf4d7a2, intensity: 85, range: 13, fixture: 'lantern' });
  b.light([28, 2.8, 5], { color: 0xf4d7a2, intensity: 85, range: 13, fixture: 'lantern' });

  // ---- Keeper's hut (x 18..28, z -27..-19): wood, front/back rooms ----
  /** @returns {{at:number, width:number, head:number, kind:'door'}} */
  const hutDoor = (at) => ({ at, width: 1.8, head: 2.5, kind: 'door' });
  b.wall([18, -27], [28, -27], { height: 3.0, surface: 'wood_planks' });
  b.wall([18, -19], [28, -19], { height: 3.0, surface: 'wood_planks', openings: [hutDoor(5)] });
  b.wall([18, -27], [18, -19], { height: 3.0, surface: 'wood_planks', openings: [hutDoor(4)] });
  b.wall([28, -27], [28, -19], { height: 3.0, surface: 'wood_planks' });
  b.wall([18, -23], [28, -23], { height: 3.0, surface: 'wood_planks', openings: [hutDoor(5)] });
  b.roof([18, -27], [28, -19], 3.0, 'wood_planks');
  b.prop('desk', 20, 0, -25.5);
  b.prop('table', 24, 0, -24.5);
  b.prop('locker_row', 27, 0, -20.5, 90);
  b.light([23, 2.3, -21], { color: 0xffe2b8, intensity: 85, range: 13, fixture: 'bulb' });
  // Shed (x 29..31.5, z -24..-20): open east, roof at 2.6
  b.wall([29, -24], [29, -20], { height: 2.6, surface: 'wood_planks' });
  b.wall([29, -24], [31.5, -24], { height: 2.6, surface: 'wood_planks' });
  b.wall([29, -20], [31.5, -20], { height: 2.6, surface: 'wood_planks' });
  b.roof([29, -24], [31.5, -20], 2.6, 'wood_planks');
  b.prop('dumpster', 30.2, 0, -21, 90);
  b.prop('generator', 30.2, 0, -23, 90);
  b.prop('sandbag_wall', 20, 0, -17.5);
  b.prop('sandbag_wall', 26, 0, -17.5);
  b.prop('crate_wood_m', 29, 0, -17);

  // ---- Bell terrace (x -10..10, z -28..-18): solid mound top y=2, boss arena ----
  b.box([-10, 0, -28], [10, 2, -18], STONE);
  b.ramp({ at: [-17, 0, -23], dir: '+x', rise: 2, run: 7, width: 3.2, surface: STONE });
  b.ramp({ at: [17, 0, -23], dir: '-x', rise: 2, run: 7, width: 3.2, surface: STONE });
  for (const [px, pz] of [[-6, -24], [-6, -20], [6, -24], [6, -20]]) {
    b.box([px - 0.4, 2, pz - 0.4], [px + 0.4, 4.6, pz + 0.4], STONE);
  }
  b.prop('dead_tree', -8, 2, -26);
  b.prop('dead_tree', 8, 2, -21);
  b.prop('rubble_pile', -4, 2, -19);
  b.prop('rubble_pile', 5, 2, -27);
  b.box([8.75, 2, -26.75], [9.25, 2.9, -26.25], 'metal_plate'); // fire barrel body
  b.light([9, 3.05, -26.5], { color: 0xffb36b, intensity: 95, range: 14, fixture: 'lantern' });

  // ---- Tombstone field (x -30..-13, z -13..8): rows with >=1.6 m in-row gaps ----
  for (let row = 0; row < 4; row++) {
    const z = [-9, -3, 3, 7][row];
    for (let i = 0, x = -29.5 + (row % 2) * 1.35; x <= -13.5; x += 2.7, i++) {
      const h = 0.75 + ((i * 37 + row * 11) % 5) * 0.14;
      b.box([x - 0.45, 0, z - 0.09], [x + 0.45, h, z + 0.09], 'granite');
    }
  }
  for (const [cx, cz] of [[-24, -4], [-17, 5]]) {
    b.box([cx - 0.125, 0, cz - 0.09], [cx + 0.125, 1.4, cz + 0.09], 'granite');
    b.box([cx - 0.45, 0.95, cz - 0.07], [cx + 0.45, 1.15, cz + 0.07], 'granite');
  }
  b.prop('dead_tree', -27, 0, -11);
  b.prop('dead_tree', -19, 0, 4);
  b.prop('dead_tree', -26, 0, 7);
  for (const [x, z, yaw] of [[-30, -14, 20], [-14, -14, 140], [-30, 9, 300], [-13, 9, 80], [-22, -12, 45], [-18, 0, 200], [-27, 9, 110], [-15, -11, 260], [-24, 9, 330], [-16, 6, 60]]) {
    b.prop('bush', x, 0, z, yaw);
  }
  b.box([-20.07, 0, -0.07], [-19.93, 2.4, 0.07], 'metal_plate'); // tomb post the light tops
  b.light([-20, 2.55, 0], { color: 0xc8d4e8, intensity: 75, range: 15, fixture: 'bulb' });

  // ---- Courtyard (z 10..22): fountain, cover stacks, vending pads ----
  b.prop('fountain', 0, 0, 16);
  b.prop('crate_wood_l', -12, 0, 14);
  b.prop('crate_wood_l', -12, 1.5, 14);
  b.prop('sandbag_wall', 10, 0, 14, 90);
  b.prop('sandbag_wall', 10, 0, 18, 90);
  b.prop('jersey_barrier', 14, 0, 20);
  b.prop('bench', -6, 0, 21, 180);
  b.prop('bench', 6, 0, 21, 180);
  b.box([2.28, 0, 15.83], [2.42, 2.6, 15.97], 'metal_plate'); // courtyard lantern post
  b.light([2.35, 2.75, 15.9], { color: 0xffc48a, intensity: 70, range: 12, fixture: 'lantern' });

  // ---- Gate (z 22..32): pillars, closed fence span, stubs ----
  b.box([-3.7, 0, 29.5], [-2.7, 4.5, 30.5], STONE);
  b.box([2.7, 0, 29.5], [3.7, 4.5, 30.5], STONE);
  b.box([-2.7, 0, 29.85], [2.7, 2.0, 30.15], 'metal_plate');
  b.box([5, 0, 29.85], [8, 1.2, 30.15], 'metal_plate');
  b.box([-8, 0, 29.85], [-5, 1.2, 30.15], 'metal_plate');
  b.prop('power_pole', -14, 0, 24);
  b.box([-0.09, 0, 25.92], [0.09, 3.2, 26.08], 'metal_plate'); // gate lamp post
  b.light([0, 3.35, 26], { color: 0xffc48a, intensity: 90, range: 14, fixture: 'lantern' });

  // ---- Dressing (phase b, brief §3.5): deterministic scatter, both builds agree ----
  const hash01 = (n) => { let x = (n * 2654435761) >>> 0; x ^= x >>> 15; x = (x * 2246822519) >>> 0; x ^= x >>> 13; return (x >>> 0) / 4294967296; };
  const roofed = [[-9, -13, 9, 7], [-29, -29, -17, -19], [14, -13, 29, 7], [18, -27, 28, -19], [29, -24, 31.5, -20], [-10, -28, 10, -18]];
  const inRoofed = (x, z) => roofed.some(([a, b2, c, d]) => x >= a && x <= c && z >= b2 && z <= d);
  let bushN = 0;
  for (let i = 0; bushN < 105 && i < 700; i++) {
    const x = -30 + hash01(i * 3 + 1) * 60;
    const z = -30 + hash01(i * 3 + 2) * 60;
    if (inRoofed(x, z)) continue;
    b.prop('bush', x, 0, z, Math.floor(hash01(i * 3 + 3) * 360));
    bushN++;
  }
  for (let i = 0; i < 18; i++) {
    b.prop('traffic_cone', -2.9, 0, 11 + i * 0.95, Math.floor(hash01(i * 5 + 31) * 360));
    b.prop('traffic_cone', 2.9, 0, 11.47 + i * 0.95, Math.floor(hash01(i * 5 + 37) * 360));
  }
  for (let i = 0; i < 6; i++) {
    const z = -16 + i * 8 + (hash01(i * 7 + 41) - 0.5) * 2;
    b.prop('rubble_pile', -30.2, 0, z, Math.floor(hash01(i * 7 + 43) * 4) * 90);
    b.prop('rubble_pile', 30.2, 0, z + 4, Math.floor(hash01(i * 7 + 47) * 4) * 90);
    b.prop('rubble_pile', -24 + i * 9.6, 0, -30.2, Math.floor(hash01(i * 7 + 53) * 4) * 90);
  }
  for (const [x, z, yaw] of [[-27, -11, 0], [-19, 4, 90], [-26, 7, 0], [-14, -14, 180], [-30, 2, 90], [-15, -11, 0]]) b.prop('dead_tree', x, 0, z, yaw);
  // Corner stacks and clusters (cover at lane edges, never narrowing a passage).
  b.prop('crate_wood_l', -8.2, 0, -12); b.prop('crate_wood_l', 7.8, 0, -11.8);
  b.prop('barrel', -8, 0, 5.8, 0, { variant: 'rust' }); b.prop('barrel', 8, 0, 5.8, 0, { variant: 'blue' });
  b.prop('crate_wood_l', -28.2, 0, -20.2); b.prop('barrel', -18.2, 0, -28.2, 0, { variant: 'olive' });
  b.prop('crate_wood_l', 14.9, 0, -6.5); b.prop('crate_wood_l', 28, 0, 2);
  b.prop('barrel', 20.5, 0, 6, 0, { variant: 'rust' }); b.prop('barrel', 22.5, 0, -12, 0, { variant: 'blue' });
  b.prop('barrel', 29.5, 0, -17.5, 0, { variant: 'olive' }); b.prop('barrel', 17.5, 0, -17, 0, { variant: 'red' });
  b.prop('crate_wood_m', 12, 0, 12); b.prop('crate_wood_m', -14, 0, 20);
  b.prop('barrel', 13, 0, 17, 0, { variant: 'rust' }); b.prop('barrel', -13, 0, 17, 0, { variant: 'blue' });
  b.prop('crate_wood_m', -9, 2, -19); b.prop('crate_wood_m', 9, 2, -19);
  b.prop('barrel', 9, 2, -21, 0, { variant: 'rust' });
  b.prop('barrel', -4.6, 0, 28, 0, { variant: 'rust' }); b.prop('barrel', 4.6, 0, 28, 0, { variant: 'olive' });
  b.prop('crate_wood_m', -13, 0, -12); b.prop('crate_wood_m', -29, 0, 8);
  // Ground wear across the lot (terrace top gets its own few at y=2); wall pieces last.
  const GROUND_DECALS = ['oil_stain', 'crack', 'tyre_marks', 'puddle', 'patch', 'scorch', 'sand_drift', 'photo_patch'];
  let dn = 0;
  for (let gx = -30; gx <= 30; gx += 3) {
    for (let gz = -30; gz <= 30; gz += 3) {
      const h1 = hash01(dn * 7 + 11);
      dn++;
      if (h1 < 0.42) continue;
      const x = gx + (hash01(dn * 13 + 5) - 0.5) * 1.6;
      const z = gz + (hash01(dn * 17 + 3) - 0.5) * 1.6;
      if (x > -10.5 && x < 10.5 && z > -28.5 && z < -17.5) continue; // terrace solid footprint
      b.decal(GROUND_DECALS[dn % GROUND_DECALS.length], [x, 0.02, z], { size: [1.1 + hash01(dn * 19 + 7) * 1.6, 1.1 + hash01(dn * 23 + 13) * 1.4], rot: Math.floor(hash01(dn * 29 + 17) * 360) });
    }
  }
  for (let i = 0; i < 10; i++) {
    b.decal(GROUND_DECALS[i % GROUND_DECALS.length], [-8 + i * 1.8 + (hash01(i * 7 + 61) - 0.5), 2.02, -26 + hash01(i * 11 + 67) * 6], { size: [1.4, 1.2], rot: Math.floor(hash01(i * 13 + 71) * 360) });
  }
  b.decal('stencil_text', [0, 2.1, 6.84], { normal: [0, 0, -1], size: [4, 1.2], text: 'CHAPEL' });
  b.decal('stencil_text', [0, 0.03, 24], { size: [4, 1.5], text: 'GATE' });
  b.decal('stencil_text', [23, 0.03, -16], { size: [4, 1.2], text: 'KEEPER' });
  b.decal('poster', [13.84, 1.8, -6], { normal: [-1, 0, 0], size: [3, 1.8], text: 'CRYPTS' });
  b.decal('graffiti', [23, 1.6, -18.84], { normal: [0, 0, 1], size: [3, 1.5] });
  b.decal('water_stain', [-8.84, 2, -8], { normal: [1, 0, 0], size: [1, 2.2] });
  b.decal('water_stain', [-8.84, 2, 3], { normal: [1, 0, 0], size: [1, 2.2] });
  b.decal('rust_streak', [21.34, 1.8, 2], { normal: [-1, 0, 0], size: [1, 2.4] });

  // ---- Vending cabinets (anchors are the shared VENDING_MACHINES table) ----
  b.box([8.3, 0, 9.95], [9.4, 2.1, 11.05], 'metal_plate'); // perks (7.5,0,10.5)
  b.box([-9.4, 0, 18.95], [-8.3, 2.1, 20.05], 'metal_plate'); // arsenal (-7.5,0,19.5)
  b.box([20.8, 0, -0.55], [21.9, 2.1, 0.55], 'metal_plate'); // utility (20,0,0)
  b.box([-0.55, 2, -27.1], [0.55, 4.1, -25.9], 'metal_plate'); // nuke (0,2,-24), cabinet behind the anchor
  b.light([7.5, 2.2, 10.5], { color: 0xf0af6c, intensity: 75, range: 10, fixture: 'lantern' });
  b.light([-7.5, 2.2, 19.5], { color: 0xf0af6c, intensity: 75, range: 10, fixture: 'lantern' });

  // ---- spawns -------------------------------------------------------------------
  // Survivors in the gate band (rows staggered so no spawn faces another within 10°);
  // director anchors 2 per zone, each facing its zone's open ground (brief §2.3).
  for (const [x, yaw] of [[-6, 35], [-2, 12], [2, -12], [6, -35]]) b.spawn('alpha', x, 0, 29, yaw);
  for (const [x, yaw] of [[-6, -20], [-2, -7], [2, 7], [6, 20]]) b.spawn('alpha', x, 0, 22, yaw);
  const anchors = [
    [-23, 0, -24, -90], [-23, 0, -21, 180], // mausoleum (centre, facing the doors out)
    [-8, 2, -20, 180], [8, 2, -26, -90], // bell terrace (on the mound)
    [20, 0, -29, -90], [16, 0, -17, 90], // keeper (second anchor west of the hut, facing the field)
    [-30, 0, -6, -90], [-15, 0, 6, -90], // tombs (west edge, along the lane east)
    [-7, 0, -11, -90], [0, 0, -8, 180], // chapel (second anchor mid-aisle, facing the south door)
    [16, 0, -11, 180], [27, 0, 5, 90], // crypts
    [-26, 0, 12, -90], [26, 0, 20, 180], // courtyard
    [-28, 0, 29, 35], [28, 0, 29, -35], // gate (outward along the perimeter)
  ];
  for (const [x, y, z, yaw] of anchors) b.spawn('bravo', x, y, z, yaw);
  for (const [x, yaw] of [[-6, 35], [-2, 12], [2, -12], [6, -35]]) b.spawn('ffa', x, 0, 29, yaw);
  for (const [x, yaw] of [[-6, -20], [-2, -7], [2, 7], [6, 20]]) b.spawn('ffa', x, 0, 22, yaw);
  for (const [x, y, z, yaw] of anchors.slice(0, 8)) b.spawn('ffa', x, y, z, yaw);

  // ---- zones (tile the bounds, brief §2) -----------------------------------------
  b.zone('mausoleum', 'MAUSOLEUM', [-32, -32], [-14, -16]);
  b.zone('bell', 'BELL RUINS', [-14, -32], [14, -16]);
  b.zone('keeper', "KEEPER'S HUT", [14, -32], [32, -16]);
  b.zone('tombs', 'TOMBSTONE FIELD', [-32, -16], [-12, 10]);
  b.zone('chapel', 'CHAPEL', [-12, -16], [12, 10]);
  b.zone('crypts', 'CRYPTS', [12, -16], [32, 10]);
  b.zone('courtyard', 'COURTYARD', [-32, 10], [32, 22]);
  b.zone('gate', 'GATE', [-32, 22], [32, 32]);
  b.siteOf('courtyard');
  b.siteOf('chapel'); // Demolition site B (Tier 2.1)
  b.hardpointOf('crypts').hardpointOf('bell').hardpointOf('chapel');

  b.cinematic([
    { pos: [-7, 3, 17], look: [0, 1, 5] },
    { pos: [5, 4, -22], look: [0, 1, -10] },
    { pos: [0, 2.5, 24], look: [0, 1.5, 0] },
  ]);

  return b.finish();
}
