// Dry scrub bush (1.4 x 1.1 x 1.4 m, decorative: it hides, it stops nothing).
// Some thirty leaf cards radiating from one root crown and filling a lumpy
// dome: upright sprays over the top, longer ones leaning out and arching over
// round the sides, a low skirt lying out over the ground. Shaded as one
// rounded mass, dark and green in the heart and low down, dusty and
// sun-yellowed at the tips, with a few bare woody stems showing through.
// Everything sways, the tips most. Three shapes; one draw call.

import { rawMesh, ramp, taperTube } from './lib/townMesh.js';
import { leafCard } from './lib/townPlants.js';

export const meta = { shapes: 3, shading: { ao: 0, ground: 0.4, groundHeight: 0.5, bleach: 0, mottle: 0.1 } };

const HEIGHT = 1.07;
const REACH = 0.69;
const CENTRE = [0, 0.3, 0];
/** Leaf tones from the shaded heart of the bush to its sunlit tips. */
const TONES = [0x3d482b, 0x525e38, 0x687444, 0x7f8550, 0x93905a];
/** An opaque texel of the leaf card (the dense middle of the spray), for the woody stems. */
const WOOD_UV = [0.5, 0.36];
const GOLDEN = 2.39996;

export function build(kit) {
  const rng = kit.rng;
  const leaves = kit.finish('foliage', { sway: true, shadow: false });
  const raw = rawMesh();
  /** Per vertex: how sunlit it is (0 heart .. 1 tip), filled as the cards are added. */
  const light = [];
  const dry = rng.range(-0.06, 0.12);
  // No two alike: each shape is lower or taller, and bulges on its own sides.
  const tall = [1, 0.84, 0.93][kit.shape] * rng.range(0.95, 1);
  const l1 = rng.range(0, 6);
  const l2 = rng.range(0, 6);
  /** How far the foliage reaches in a direction: a lumpy half-ellipsoid inside the catalogue size. */
  const shell = (az, el) => {
    const lump = 0.84 + 0.16 * Math.sin(az * 2 + l1) * Math.cos(el * 2) + 0.07 * Math.sin(az * 5 + l2);
    return lump / Math.hypot(Math.cos(el) / REACH, Math.sin(el) / (HEIGHT * tall));
  };

  const cards = 29 + (kit.shape === 1 ? 2 : 0);
  const turn = rng.range(0, 6);
  for (let i = 0; i < cards; i++) {
    // A spiral over the dome: the first cards lie out low, the last stand at the top.
    const f = (i + 0.5) / cards;
    const az = turn + i * GOLDEN + rng.range(-0.25, 0.25);
    const el = Math.min(1.5, 0.06 + 1.5 * Math.pow(f, 0.8) + rng.range(-0.1, 0.1));
    const ca = Math.cos(az);
    const sa = Math.sin(az);
    // Cards spring from the root crown, the upper ones from a little way up the stems.
    const off = rng.range(0.02, 0.16) * Math.cos(el);
    const root = [ca * off, 0.02 + rng.range(0, 0.1) + 0.22 * f * f, sa * off];
    const reach = shell(az, el) * rng.range(0.9, 1);
    const tip = [ca * Math.cos(el) * reach, Math.max(0.12, Math.sin(el) * reach), sa * Math.cos(el) * reach];
    // Arching over: the card starts steeper than the line to its tip and droops into it.
    const droop = rng.range(0.1, 0.24) * Math.cos(el);
    const aim = [tip[0] - root[0], tip[1] + droop - root[1], tip[2] - root[2]];
    const length = Math.hypot(aim[0], aim[1], aim[2]);
    const dir = [aim[0] / length, aim[1] / length, aim[2] / length];
    // Across the card: level, square to the way it leans, rolled about its own axis.
    const roll = rng.range(-0.8, 0.8);
    const flat = [-sa, 0, ca];
    const up = [flat[1] * dir[2] - flat[2] * dir[1], flat[2] * dir[0] - flat[0] * dir[2], flat[0] * dir[1] - flat[1] * dir[0]];
    const side = [flat[0] * Math.cos(roll) + up[0] * Math.sin(roll), flat[1] * Math.cos(roll) + up[1] * Math.sin(roll), flat[2] * Math.cos(roll) + up[2] * Math.sin(roll)];
    const before = raw.count;
    leafCard(raw, { root, dir, side, length, width: rng.range(0.55, 0.8) * (0.8 + 0.2 * Math.cos(el)), bend: [0, -droop, 0], centre: CENTRE, round: 0.75 });
    // Sunlit on top, shaded underneath and inside; every card paler toward its tip.
    const tone = 0.1 + 0.42 * f + rng.range(0, 0.25) + dry;
    for (let k = before; k < raw.count; k++) light.push(tone + (Math.floor((k - before) / 2) / 2) * 0.45 - 0.15);
  }

  // Woody stems: a few bare ones reaching just clear of the leaves.
  for (let i = 0; i < 4; i++) {
    const az = turn + 1 + (i / 4) * Math.PI * 2 + rng.range(-0.4, 0.4);
    const el = rng.range(0.5, 1.25);
    const len = shell(az, el) * rng.range(0.7, 1.04);
    const d = [Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)];
    const kink = [rng.range(-0.08, 0.08), rng.range(-0.02, 0.05), rng.range(-0.08, 0.08)];
    const path = [0, 0.5, 1].map((t) => [d[0] * len * t + kink[0] * Math.sin(Math.PI * t), Math.min(HEIGHT, d[1] * len * t + kink[1] * Math.sin(Math.PI * t)), d[2] * len * t + kink[2] * Math.sin(Math.PI * t)]);
    const start = raw.count;
    taperTube(raw, path, [0.016, 0.01, 0.005], { segs: 3, fixedUv: WOOD_UV });
    for (let k = start; k < raw.count; k++) light.push(-1);
  }
  raw.emit(kit, leaves, {
    sway: (x, y) => (y < 0.03 ? 0 : Math.min(1, 0.1 + 0.85 * Math.pow(y / HEIGHT, 1.25))),
    tint: (p, i) => (light[i] < 0 ? 0x5e5140 : ramp(TONES, light[i])),
  });
  // Cards cast no shadow: a soft dark patch keeps the bush on the ground.
  kit.mark('scorch', { at: [0, 0.004, 0], normal: [0, 1, 0], up: [0, 0, -1], size: [1.3, 1.3], opacity: 0.4 });
}
