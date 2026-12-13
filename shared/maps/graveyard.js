// Graveyard: the co-op zombie map (playbook M9). A 64x64 m cemetery at midnight:
// chapel, courtyard, tombstone yard, crypts and bell ruins, sealed by a granite
// perimeter. BRAVO spawns are the director's perimeter anchors (M10), never a
// second team's field positions.

import { MapBuilder } from './builder.js';

/** @returns {import('../types.js').MapDef} */
export function build() {
  const b = new MapBuilder({
    id: 'graveyard',
    name: 'Graveyard',
    blurb: 'Survive the night together.',
  });

  b.bounds([-32, -0.5, -32], [32, 14, 32]);
  b.ground('gravel');
  b.perimeter({ height: 4, thickness: 0.6, surface: 'granite_block' });
  b.lighting({
    ambience: 'graveyard',
    timeOfDay: 'midnight', sunDir: [-0.36, 0.65, -0.67], sunColor: 0x8098b8,
    sunIntensity: 1.05, ambientIntensity: 0.3, interiorAmbient: 0,
    fogColor: 0x030508, fogDensity: 0.085, exposure: 1, dust: 0.08,
  });

  // ---- Chapel (x -8..8, z -10..6): 3.6 m walls, arch south, windows east/west ----
  b.wall([-8, -10], [8, -10], { height: 3.6, surface: 'granite_block' });
  b.wall([-8, 6], [8, 6], { height: 3.6, surface: 'granite_block', openings: [{ at: 8, width: 2.8, head: 2.6, kind: 'door' }] });
  b.wall([-8, -10], [-8, 6], { height: 3.6, surface: 'granite_block', openings: [{ at: 8, width: 2.4, sill: 1.0, head: 3.6, kind: 'window' }] });
  b.wall([8, -10], [8, 6], { height: 3.6, surface: 'granite_block', openings: [{ at: 8, width: 2.4, sill: 1.0, head: 3.6, kind: 'window' }] });
  b.roof([-8, -10], [8, 6], 3.6, 'wood_planks');
  for (const px of [-4, 4]) {
    for (const pz of [-5, 1]) b.box([px - 1.5, 0, pz - 0.225], [px + 1.5, 0.95, pz + 0.225], 'wood_planks');
  }

  // ---- Courtyard (x -10..10, z 8..22): fountain at the centre ----
  // The centre block (1.3 m) is mantle-only cover: a jump tops out at ~1.03 m and the
  // basin rim (0.2 m) is no staging ledge for it.
  b.box([-2.2, 0, 12.8], [2.2, 0.2, 17.2], 'granite_block');
  b.box([-1.1, 0, 13.9], [1.1, 1.3, 16.1], 'granite_block');
  b.prop('crate_wood_m', -9, 0, 9);
  b.prop('crate_wood_m', 9, 0, 21);

  // ---- Tombstone yard (x -28..-10, z -18..20) ----
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      const cx = -26 + 4 * col;
      const cz = -14 + 9 * row + 2 * (col % 2);
      b.box([cx - 0.45, 0, cz - 0.175], [cx + 0.45, 0.95, cz + 0.175], 'granite');
    }
  }
  b.box([-26.4, 0, 17.6], [-25.6, 3, 18.4], 'granite_block');
  b.box([-14.4, 0, 17.6], [-13.6, 3, 18.4], 'granite_block');

  // ---- Crypts (x 10..28, z -18..18): two roofed halls, loops west and east ----
  b.wall([10, -18], [10, 18], { height: 3.2, surface: 'granite_block', openings: [{ at: 8, width: 2.8, head: 2.6, kind: 'door' }, { at: 28, width: 2.8, head: 2.6, kind: 'door' }] });
  b.wall([19, -18], [19, 18], { height: 3.2, surface: 'granite_block', openings: [{ at: 18, width: 2.8, head: 2.6, kind: 'door' }] });
  b.wall([28, -18], [28, 18], { height: 3.2, surface: 'granite_block', openings: [{ at: 8, width: 2.8, head: 2.6, kind: 'door' }, { at: 28, width: 2.8, head: 2.6, kind: 'door' }] });
  b.wall([10, -18], [28, -18], { height: 3.2, surface: 'granite_block' });
  b.wall([10, 18], [28, 18], { height: 3.2, surface: 'granite_block' });
  b.roof([10, -18], [28, -2], 3.2, 'granite_block');
  b.roof([10, 2], [28, 18], 3.2, 'granite_block');

  // ---- Bell ruins (x -10..10, z -28..-12): ramp to a platform at y=2, crate climb east ----
  b.ramp({ at: [0, 0, -13], dir: '-z', rise: 2, run: 7, width: 3.2, surface: 'granite' });
  b.floor([-6, -27], [6, -20], 2, 'granite_block');
  b.box([7.5, 0, -24], [8.7, 1.0, -22.8], 'wood_crate');
  b.box([6.2, 0, -23.4], [7.4, 0.6, -22.6], 'wood_crate');

  // ---- Vending cabinets (anchors are the shared VENDING_MACHINES table) ----
  b.box([7.75, 0, 9.95], [8.85, 2.1, 11.05], 'metal_plate'); // perks (7.5,0,10.5)
  b.box([-8.85, 0, 18.95], [-7.75, 2.1, 20.05], 'metal_plate'); // arsenal (-7.5,0,19.5)
  b.box([20.25, 0, -0.55], [21.35, 2.1, 0.55], 'metal_plate'); // utility (20,0,0)
  b.box([-0.55, 2, -25.15], [0.55, 4.1, -24.05], 'metal_plate'); // nuke (0,2,-24)

  // ---- spawns -------------------------------------------------------------------
  // Courtyard rows face outward (north row to the chapel, south row to the perimeter):
  // facing across the fountain would put rival spawns in each other's sights. The north
  // row stands at z=12, far enough from the chapel wall for a clear view.
  for (const x of [-6, -2, 2, 6]) b.spawn('alpha', x, 0, 12, 0);
  for (const x of [-6, -2, 2, 6]) b.spawn('alpha', x, 0, 21, 180);
  const anchors = [
    [-29, -22, -90], [29, -22, 90], [-29, 0, -90], [29, 0, 15], [-29, 22, 180],
    [29, 22, 180], [-16, -29, 180], [16, -29, 180], [-16, 29, 0], [16, 29, 0],
  ];
  for (const [x, z, yaw] of anchors) b.spawn('bravo', x, 0, z, yaw);
  for (const x of [-6, -2, 2, 6]) b.spawn('ffa', x, 0, 12, 0);
  for (const x of [-6, -2, 2, 6]) b.spawn('ffa', x, 0, 21, 180);
  for (const [x, z, yaw] of anchors.slice(0, 8)) b.spawn('ffa', x, 0, z, yaw);

  // ---- zones --------------------------------------------------------------------
  b.zone('chapel', 'CHAPEL', [-8, -10], [8, 6]);
  b.zone('yard', 'COURTYARD', [-10, 8], [10, 22]);
  b.zone('tombs', 'TOMBSTONES', [-28, -18], [-10, 20]);
  b.zone('crypts', 'CRYPTS', [10, -18], [28, 18]);
  b.zone('bell', 'BELL RUINS', [-10, -28], [10, -12]);
  b.siteOf('yard');
  b.hardpointOf('yard').hardpointOf('crypts').hardpointOf('bell');

  b.cinematic([
    { pos: [-7, 3, 17], look: [0, 1, 5] },
    { pos: [5, 4, -22], look: [0, 1, -10] },
  ]);

  return b.finish();
}
