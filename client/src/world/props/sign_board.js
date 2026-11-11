// Freestanding sign (1.8 x 2.4 x 0.12 m): a 1.8 x 0.9 m tray panel, 1.5 to
// 2.4 m up and facing -Z, clamped by its two back rails to a pair of 60 mm
// galvanised posts on bolted feet. The face is a painted border, a pale field
// and a dark header strip; the instance text is lettered on the field in the
// world's utility face, laid out on one or two lines (a double space in the
// text forces the break), with a zone and reference line in the header.
// Decorative: no collision, any yaw.

import { STEEL, STENCIL } from './lib/palette.js';

export const meta = { shading: { ao: 0.45, radius: 0.12, ground: 0.4, groundHeight: 0.3, mottle: 0.06 } };

const W = 1.8;
const Y0 = 1.5;
const Y1 = 2.4;
const FACE = -0.055;
const BORDER = 0x26465a;
const FIELD = 0xd6d2c4;
const INK = 0x1b1d1f;

/** The instance text as one or two lines: a double space forces the break, long texts break at the most even word gap. */
function layout(text) {
  const t = String(text || '').trim() || 'KEEP CLEAR';
  const forced = t.split(/\s{2,}/);
  if (forced.length > 1) return [forced[0], forced.slice(1).join(' ')];
  if (t.length <= 15 || !t.includes(' ')) return [t];
  const words = t.split(' ');
  let best = 1;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const diff = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
}

export function build(kit) {
  const rng = kit.rng;
  const panel = kit.surface('painted_metal');
  const steel = kit.finish('steel_worn');
  const galv = () => kit.vary(STEEL.galvanised, 0.06);
  const cy = (Y0 + Y1) / 2;

  // Tray panel: painted border and returns, bare back; the field and the header are a hair proud.
  kit.box(panel, [0, cy, FACE + 0.011], [W, Y1 - Y0, 0.022], { bevel: 0.004, faces: 'nz px nx py ny', color: BORDER });
  kit.box(panel, [0, cy, FACE + 0.0215], [W - 0.01, Y1 - Y0 - 0.01, 0.001], { faces: 'pz', color: 0x8b9093 });
  const header = 0.15;
  kit.box(panel, [0, cy - header / 2, FACE - 0.0008], [W - 0.07, Y1 - Y0 - 0.07 - header, 0.0016], { faces: 'nz', color: kit.vary(FIELD, 0.03), occlude: false });
  // Fixings showing on the face: two rows of dome-head bolts on the rail lines.
  const rails = [Y0 + 0.2, Y1 - 0.2];
  for (const y of rails) {
    for (const x of [-0.6, 0.6]) kit.cylinder(panel, [x, y, FACE - 0.0055], 0.011, 0.004, { axis: 'z', segs: 5, color: 0x8b9093, caps: 'bottom' });
  }

  // Back rails and the clamps that hold them to the posts.
  for (const y of rails) {
    kit.box(steel, [0, y, FACE + 0.037], [W - 0.16, 0.05, 0.03], { faces: 'pz px nx py ny', color: galv() });
    for (const x of [-0.6, 0.6]) kit.box(steel, [x, y, FACE + 0.083], [0.085, 0.045, 0.066], { faces: 'pz px nx py ny', color: kit.scale(STEEL.galvanised, 0.82) });
  }
  // Posts with caps, on bolted feet.
  const pz = FACE + 0.082;
  for (const x of [-0.6, 0.6]) {
    kit.lathe(steel, [x, 0, pz], [[0.03, 0.01], [0.03, 1.2], [0.03, Y1 + 0.014], [0.0005, Y1 + 0.024]], { segs: 6, crease: 40, color: galv(), capBottom: false, capTop: false });
    kit.box(steel, [x, 0.005, pz], [0.14, 0.01, 0.11], { faces: 'py px nx pz nz', color: kit.scale(STEEL.galvanised, 0.78) });
    for (const s of [-1, 1]) kit.cylinder(steel, [x + s * 0.05, 0.01, pz], 0.009, 0.01, { segs: 5, color: 0x6a4a36, caps: 'top' });
  }

  // Lettering. One label per possible line; a label whose text comes back empty is not drawn.
  const front = FACE - 0.0018;
  const field = cy - header / 2;
  const width = W - 0.24;
  const ink = { normal: [0, 0, -1], color: INK, opacity: 0.92, font: 'plain', maxWidth: width };
  kit.label((inst) => {
    const l = layout(inst.text);
    return l.length === 1 ? l[0] : '';
  }, { ...ink, at: [0, field, front], height: 0.3 });
  kit.label((inst) => {
    const l = layout(inst.text);
    return l.length === 2 ? l[0] : '';
  }, { ...ink, at: [0, field + 0.14, front], height: 0.25 });
  kit.label((inst) => {
    const l = layout(inst.text);
    return l.length === 2 ? l[1] : '';
  }, { ...ink, at: [0, field - 0.15, front], height: 0.21 });
  // Header strip: zone and reference, pale on the border colour.
  kit.label((inst) => `ZONE ${1 + (inst.seed % 9)}  /  REF ${1000 + ((inst.seed >>> 4) % 8999)}`, { at: [0, Y1 - 0.035 - header / 2, front], normal: [0, 0, -1], height: 0.085, maxWidth: width, color: STENCIL.white, opacity: 0.85, font: 'plain' });

  // Weather: rust from the bolt heads, dirt washed down to the bottom edge.
  for (const x of [-0.6, 0.6]) kit.mark('rust_streak', { at: [x + rng.range(-0.01, 0.01), rails[1] - 0.17, front], normal: [0, 0, -1], size: [0.05, 0.3], opacity: 0.5 });
  kit.mark('rust_streak', { at: [rng.pick([-0.6, 0.6]), rails[0] - 0.1, front], normal: [0, 0, -1], size: [0.045, 0.18], opacity: 0.5 });
  kit.mark('grime', { at: [0, Y0 + 0.09, front], normal: [0, 0, -1], size: [W - 0.08, 0.14], opacity: 0.45 });
}
