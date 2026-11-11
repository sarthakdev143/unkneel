// Timber helpers shared by the wooden props: lining a part up with the boards
// of a board texture, and the pallet both pallet props are made of.

import { WOOD } from './palette.js';

/** Board pitch of the board textures, metres (wood_crate: 16 boards over 2 m; wood_planks: 20 over 3 m). */
export const BOARD = Object.freeze({ wood_crate: 0.125, wood_planks: 0.15 });

/**
 * uvShift for a strip centred on its own axis so that it shows the middle of
 * ONE board of the texture instead of straddling a joint.
 * @param {any} rng @param {number} pitch
 */
export function oneBoard(rng, pitch) {
  return [rng.range(0, 6), pitch * (0.5 + rng.int(0, 15))];
}

/**
 * uvShift for a panel `height` tall (across the boards) so that a board joint
 * falls exactly on its lower edge.
 */
export function boardPanel(rng, pitch, height) {
  return [rng.range(0, 6), height / 2 + pitch * rng.int(0, 15)];
}

/**
 * A two-way block pallet (top deck, stringer boards, nine blocks, three bottom
 * boards) with its footprint centred on the current origin and its underside
 * at y = 0. `detail: 'stacked'` leaves out everything a pallet lying on top
 * hides (its deck is reduced to the board ends and edges that show between two
 * pallets); `detail: 'top'` is the pallet that lies on a stack: the same
 * outward-only frame under a complete deck.
 * @param {ReturnType<import('../toolkit.js').createPropKit>} kit
 * @param {any} wood slot (wood_planks)
 * @param {{length?: number, width?: number, detail?: 'full'|'stacked'|'top', missing?: number, tone?: number}} [o]
 */
export function addPallet(kit, wood, o = {}) {
  const rng = kit.rng;
  const L = o.length ?? 1.19;
  const W = o.width ?? 0.99;
  const full = o.detail !== 'stacked' && o.detail !== 'top';
  const top = o.detail === 'top';
  const tone = o.tone ?? 1;
  const shade = () => kit.scale(kit.mix(WOOD.pallet, WOOD.palletGrey, rng()), tone * rng.range(0.82, 1.08));
  const pitch = BOARD.wood_planks;
  // Bottom boards (along X).
  const zs = [-(W / 2 - 0.05), 0, W / 2 - 0.05];
  zs.forEach((z, i) => {
    const faces = full ? 'px nx pz nz py' : `px nx${i === 0 ? ' nz' : ''}${i === 2 ? ' pz' : ''}`;
    kit.box(wood, [0, 0.012, z], [L, 0.024, 0.1], { faces, color: shade(), grain: 'x', uvShift: oneBoard(rng, pitch) });
  });
  // Blocks.
  const xs = [-(L / 2 - 0.0725), 0, L / 2 - 0.0725];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      // Under another pallet only the outward faces of the outer blocks can be seen.
      if (!full && i === 1 && j === 1) continue;
      const faces = full ? 'px nx pz nz' : `${i === 0 ? 'nx' : i === 2 ? 'px' : 'px nx'} ${j === 0 ? 'nz' : j === 2 ? 'pz' : 'pz nz'}`;
      kit.box(wood, [xs[i], 0.064, zs[j]], [0.145, 0.08, 0.1], { faces, color: shade(), grain: 'x', uvShift: oneBoard(rng, pitch) });
    }
  }
  // Stringer boards (along Z).
  xs.forEach((x, i) => {
    const faces = full ? 'px nx pz nz ny' : `pz nz${i === 0 ? ' nx' : ''}${i === 2 ? ' px' : ''}`;
    kit.box(wood, [x, 0.115, 0], [0.145, 0.022, W], { faces, color: shade(), grain: 'z', uvShift: oneBoard(rng, pitch) });
  });
  // Top deck (along X): wide, narrow, wide, narrow, wide.
  const widths = [0.145, 0.1, 0.145, 0.1, 0.145];
  const centres = [-(W / 2 - 0.0725), -(W / 4 - 0.012), 0, W / 4 - 0.012, W / 2 - 0.0725];
  for (let i = 0; i < 5; i++) {
    if (o.missing === i) continue;
    const skew = full ? rng.range(-0.004, 0.004) : 0;
    if (full) kit.box(wood, [skew, 0.138, centres[i]], [L, 0.024, widths[i]], { bevel: 0.004, faces: 'py px nx pz nz', color: shade(), grain: 'x', uvShift: oneBoard(rng, pitch) });
    // On a stack: square-sawn boards (the 4 mm arris is not worth 30 triangles a board up there).
    else if (top) kit.box(wood, [rng.range(-0.004, 0.004), 0.138, centres[i]], [L, 0.024, widths[i]], { faces: 'py px nx pz nz', color: shade(), grain: 'x', uvShift: oneBoard(rng, pitch) });
    // Under another pallet only the board ends and the two outer edges show.
    else kit.box(wood, [0, 0.138, centres[i]], [L, 0.024, widths[i]], { faces: `px nx${i === 0 ? ' nz' : ''}${i === 4 ? ' pz' : ''}`, color: shade(), grain: 'x', uvShift: oneBoard(rng, pitch) });
  }
}
