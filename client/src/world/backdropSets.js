// What stands beyond the walls, per backdrop theme (LightingPreset.backdrop),
// and where: rings of structures (backdropParts.js) and painted trees
// (backdropCards.js) scattered round the map from just outside it to the haze.
//
//   harbour  container stacks, sheds, ship-to-shore cranes, a moored freighter,
//            light masts, tank farms, a far-shore skyline
//   desert   the rest of the town (plastered houses with shuttered windows, a
//            few towers), palms and scrub, water towers, masts
//   range    woodland (single trees in front of three belts of tree line),
//            sheds, a range tower, a water tower, lattice masts
//   quarry   highland round Bluestone: conifer plantation up the hills, scrub, no buildings
//   city     the rest of a cold city round Cordon: brick tenements and concrete
//            blocks on photo surfaces, rooftop tanks, masts, a high-rise skyline

import { cityBlock, containerBlock, freighter, latticeMast, quayCrane, rangeTower, shed, skyline, tankFarm, townBlock, townTower, waterTower } from './backdropParts.js';

/** World surfaces the structures of a theme are built from: at most three, one draw call each. */
export const SET_SURFACES = Object.freeze({
  harbour: ['metal_corrugated', 'painted_metal', 'concrete'],
  desert: ['plaster', 'wood_planks', 'painted_metal'],
  range: ['metal_corrugated', 'painted_metal', 'concrete'],
  city: ['city_brick', 'city_concrete', 'painted_metal'],
  quarry: [],
});

/** Tree portraits a theme plants (backdropCards.js paints only these). */
export const SET_CARDS = Object.freeze({
  harbour: [],
  desert: ['palm', 'scrub', 'dead'],
  range: ['conifer', 'broadleaf', 'dead', 'scrub', 'treeline'],
  city: [],
  quarry: ['conifer', 'dead', 'scrub', 'treeline'],
});

/**
 * @typedef {object} Site
 * @property {string} theme
 * @property {ReturnType<import('./util.js').createRng>} rng
 * @property {(angle: number, distance: number) => {x: number, z: number, y: number, wet: boolean}} at
 *   a point `distance` metres beyond the map edge in direction `angle`, with the terrain height there and whether it is water
 * @property {(angle: number) => number} facing yaw that turns a structure's local -Z toward the map
 * @property {(p: {x: number, y: number, z: number}, yaw: number) => any} frame a writer frame standing at p (backdropParts.js)
 * @property {null | ((kind: string, x: number, y: number, z: number, width: number, height: number, tone: number, crossed?: boolean) => void)} card
 *   plants a painted tree (null without a DOM: there are no trees then)
 * @property {ReturnType<import('./util.js').createSlicer>} slicer
 */

/** One painted tree of the woodland, sized by `scale`. */
function tree(site, p, scale, crossed, broadleaf = 0.44) {
  const { rng } = site;
  if (!site.card) return;
  const h = (8 + rng() * 7) * scale;
  const roll = rng();
  const kind = roll < 0.9 - broadleaf ? 'conifer' : roll < 0.9 ? 'broadleaf' : 'dead';
  const tall = kind === 'conifer' ? h * 1.2 : kind === 'dead' ? h * 0.7 : h;
  // The cells are square: a conifer is drawn slim inside its cell, a broadleaf fills it.
  site.card(kind, p.x, p.y - 0.3, p.z, tall * (kind === 'conifer' ? 0.62 : 0.98), tall, 0.82 + rng() * 0.36, crossed);
}

/**
 * Place the structures and trees of the site's theme.
 * @param {Site} site
 * @returns {Promise<boolean>} false when the build was cancelled
 */
export async function buildSet(site) {
  const { rng, at, theme, slicer } = site;
  /** Place `count` things round the map between two distances; false when the build was cancelled meanwhile. */
  const scatter = async (count, d0, d1, fn, opts = {}) => {
    for (let i = 0; i < count; i++) {
      const angle = ((i + rng() * 0.8) / count) * Math.PI * 2 + (opts.phase || 0);
      const p = at(angle, d0 + rng() * (d1 - d0));
      if (p.wet !== !!opts.onWater) continue;
      fn(p, angle);
      if (slicer.due() && (await slicer.pause())) return false;
    }
    return !slicer.cancelled;
  };
  const turn = (a, spread) => site.facing(a) + (rng() - 0.5) * spread;
  /** @type {Array<[number, number, number, Function, object?]>} */
  let plan;
  if (theme === 'harbour') {
    plan = [
      [14, 22, 70, (p, a) => containerBlock(site.frame(p, site.facing(a) + (rng() < 0.5 ? 0 : Math.PI / 2)), rng)],
      [10, 70, 170, (p, a) => shed(site.frame(p, turn(a, 0.5) + (rng() < 0.3 ? Math.PI / 2 : 0)), rng, 1.2)],
      [9, 60, 200, (p, a) => containerBlock(site.frame(p, site.facing(a)), rng), { phase: 0.3 }],
      [7, 55, 150, (p, a) => quayCrane(site.frame(p, turn(a, 0.3)), rng), { phase: 0.45 }],
      [6, 40, 140, (p) => latticeMast(site.frame(p, rng() * 1.5), 30 + rng() * 14), { phase: 0.2 }],
      [5, 90, 220, (p, a) => tankFarm(site.frame(p, turn(a, 1.2)), rng), { phase: 0.9 }],
      [3, 130, 260, (p, a) => freighter(site.frame(p, turn(a, 0.5) + Math.PI / 2), rng), { onWater: true, phase: 0.35 }],
      [16, 250, 420, (p) => skyline(site.frame({ x: p.x, y: 0, z: p.z }, 0), rng), { phase: 0.1 }],
      [5, 240, 380, (p, a) => quayCrane(site.frame(p, turn(a, 0.6)), rng), { phase: 0.7 }],
    ];
  } else if (theme === 'desert') {
    plan = [
      [34, 6, 46, (p, a) => townBlock(site.frame(p, turn(a, 0.4)), rng, true)],
      [30, 40, 130, (p, a) => townBlock(site.frame(p, turn(a, 1.3)), rng, false), { phase: 0.4 }],
      [26, 8, 90, (p) => site.card && site.card('palm', p.x, p.y - 0.2, p.z, (6 + rng() * 4) * 0.95, (6 + rng() * 4) * 1.15, 0.85 + rng() * 0.3), { phase: 0.2 }],
      [16, 12, 120, (p) => site.card && site.card(rng() < 0.7 ? 'scrub' : 'dead', p.x, p.y - 0.15, p.z, 3.5 + rng() * 2, rng() < 0.7 ? 1.6 + rng() : 4 + rng() * 2, 0.9 + rng() * 0.3), { phase: 1.7 }],
      [5, 30, 110, (p) => waterTower(site.frame(p, rng() * 1.5), rng), { phase: 0.6 }],
      [6, 25, 120, (p, a) => townTower(site.frame(p, turn(a, 0.8)), rng), { phase: 0.8 }],
      [7, 60, 200, (p) => latticeMast(site.frame(p, rng() * 1.5), 22 + rng() * 10, 0x9a9488), { phase: 1.1 }],
    ];
  } else if (theme === 'city') {
    // Blocks of five to nine storeys hard against the cordon, taller and plainer further out, a
    // high-rise skyline in the haze. Nothing nearer than 8 m: the map's own facades are the near wall.
    plan = [
      [26, 8, 40, (p, a) => cityBlock(site.frame(p, site.facing(a)), rng, true)],
      [30, 40, 120, (p, a) => cityBlock(site.frame(p, turn(a, 0.3)), rng, false), { phase: 0.35 }],
      [16, 220, 400, (p) => skyline(site.frame({ x: p.x, y: 0, z: p.z }, 0), rng, 'city_concrete'), { phase: 0.1 }],
      [4, 50, 160, (p) => latticeMast(site.frame(p, rng() * 1.5), 26 + rng() * 12, 0x8a8c8e), { phase: 0.8 }],
      [3, 30, 90, (p) => waterTower(site.frame(p, rng() * 1.5), rng), { phase: 1.9 }],
    ];
  } else if (theme === 'quarry') {
    // Highland round the quarry (Bluestone): no buildings, conifer plantation up the hills behind the
    // faces, scrub on the spoil. Nothing nearer than 30 m to the wall, as for the range's woodland.
    plan = [
      [34, 190, 235, (p) => site.card && site.card('treeline', p.x, p.y - 1.5, p.z, 52, 21 + rng() * 5, 0.8 + rng() * 0.2), { phase: 0.4 }],
      [28, 118, 140, (p) => site.card && site.card('treeline', p.x, p.y - 1.2, p.z, 40, 17 + rng() * 4, 0.8 + rng() * 0.2), { phase: 0.15 }],
      [24, 64, 80, (p) => site.card && site.card('treeline', p.x, p.y - 1.0, p.z, 30, 13 + rng() * 3, 0.82 + rng() * 0.2)],
      [150, 100, 230, (p) => tree(site, p, 1.2 + rng() * 0.8, false, 0), { phase: 0.9 }],
      [110, 45, 110, (p) => tree(site, p, 1.0 + rng() * 0.6, false, 0), { phase: 0.3 }],
      [48, 30, 66, (p) => tree(site, p, 0.85 + rng() * 0.5, false, 0)],
      [64, 9, 40, (p) => site.card && site.card('scrub', p.x, p.y - 0.15, p.z, 3 + rng() * 2.5, 1.0 + rng() * 1.0, 0.8 + rng() * 0.3), { phase: 0.7 }],
    ];
  } else {
    plan = [
      // Woodland: belts of continuous tree line, nearest last so it draws over the farther ones
      // where alpha-tested edges meet; single trees stand in front of and between them. No tree
      // stands nearer than 30 m to the wall: a portrait is 256 px tall, and from a rooftop a
      // tree closer than that is magnified until its brushwork shows. Scrub fills the strip.
      [34, 190, 235, (p) => site.card && site.card('treeline', p.x, p.y - 1.5, p.z, 52, 23 + rng() * 5, 0.84 + rng() * 0.2), { phase: 0.4 }],
      [28, 118, 140, (p) => site.card && site.card('treeline', p.x, p.y - 1.2, p.z, 40, 18 + rng() * 4, 0.84 + rng() * 0.22), { phase: 0.15 }],
      [24, 64, 80, (p) => site.card && site.card('treeline', p.x, p.y - 1.0, p.z, 30, 13.5 + rng() * 3, 0.86 + rng() * 0.22)],
      [150, 100, 230, (p) => tree(site, p, 1.25 + rng() * 0.8, false), { phase: 0.9 }],
      [130, 45, 110, (p) => tree(site, p, 1.05 + rng() * 0.6, false), { phase: 0.3 }],
      [64, 30, 66, (p) => tree(site, p, 0.85 + rng() * 0.5, false)],
      [64, 9, 40, (p) => site.card && site.card('scrub', p.x, p.y - 0.15, p.z, 3 + rng() * 2.5, 1.2 + rng() * 1.2, 0.85 + rng() * 0.3), { phase: 0.7 }],
      [6, 38, 120, (p, a) => shed(site.frame(p, turn(a, 0.5) + (rng() < 0.3 ? Math.PI / 2 : 0)), rng, 0.8), { phase: 0.5 }],
      [3, 30, 90, (p) => latticeMast(site.frame(p, rng() * 1.5), 26 + rng() * 12), { phase: 1.3 }],
      [2, 26, 60, (p) => waterTower(site.frame(p, rng() * 1.5), rng), { phase: 2.2 }],
      [2, 14, 26, (p, a) => rangeTower(site.frame(p, site.facing(a)), rng), { phase: 0.9 }],
    ];
  }
  for (const [count, d0, d1, fn, opts] of plan) if (!(await scatter(count, d0, d1, fn, opts))) return false;
  return true;
}
