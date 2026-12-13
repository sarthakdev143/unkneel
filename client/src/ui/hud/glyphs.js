// Inline SVG silhouettes for the killfeed, the weapon panel and the death card:
// one per kill cause (CAUSE_IDS), the three grenades and a few HUD pictograms.
// Every glyph is a side view with the muzzle to the right, drawn in a 32 unit
// tall box so all of them share one baseline and scale by height alone.

import { svg } from './util.js';

/** Clockwise rectangle (filled). */
const R = (x, y, w, hh) => `M${x} ${y}h${w}v${hh}h${-w}z`;
/** Counter-clockwise rectangle: a hole under the non-zero fill rule. */
const H = (x, y, w, hh) => `M${x} ${y}v${hh}h${w}v${-hh}z`;
/** Closed polygon from a flat coordinate list (wind it clockwise). */
const P = (...c) => {
  let d = `M${c[0]} ${c[1]}`;
  for (let i = 2; i < c.length; i += 2) d += `L${c[i]} ${c[i + 1]}`;
  return `${d}z`;
};
/** Clockwise disc, and its counter-clockwise twin for holes. */
const C = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0z`;
const CH = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
/** A trigger guard: thin loop hanging under the receiver from x to x + w. */
const GUARD = (x, y, w) => `${R(x, y + 3.2, w, 1.3)}${R(x + w - 1.3, y, 1.3, 3.2)}`;

/** @type {Record<string, {w: number, d: string}>} */
export const GLYPHS = Object.freeze({
  // Assault rifle: collapsible stock, curved magazine, vented handguard, red dot.
  kr7: {
    w: 96,
    d:
      P(2.5, 10, 14.5, 10, 16, 11.2, 16, 15.4, 13.6, 16.6, 9.6, 22.2, 2.5, 22.2) + R(16, 11.4, 9, 3.2) +
      P(24.6, 9, 54, 9, 54, 17.6, 27, 17.6, 24.6, 15.4) + P(30, 17.6, 37, 17.6, 33.8, 28.6, 26.6, 28.6) + GUARD(37, 17.6, 8.4) +
      P(45.4, 17.6, 53.4, 17.6, 55, 23.4, 57.8, 29.6, 50.6, 31.2, 47.6, 24.4) +
      P(54, 9.4, 77, 9.4, 77, 15.2, 75.2, 16.6, 54, 16.6) + H(58, 12.1, 4.2, 1.7) + H(64.2, 12.1, 4.2, 1.7) + H(70.4, 12.1, 4.2, 1.7) +
      R(77, 11.4, 12, 2.8) + P(79, 6.8, 81.4, 6.8, 82.4, 11.4, 78.2, 11.4) +
      R(88.4, 10.4, 6.2, 4.8) + H(90, 11.8, 1.2, 2) + H(92.2, 11.8, 1.2, 2) +
      P(31, 3.2, 40.4, 3.2, 41.6, 4.4, 41.6, 7.4, 31, 7.4) + R(33.2, 7.4, 6.2, 1.6) + R(26, 7.4, 2.8, 1.6),
  },
  // Battle rifle: fixed stock, straight 20 round magazine, long barrel, 3x optic.
  warden: {
    w: 106,
    d:
      P(2, 10.6, 12, 9.8, 22, 9.4, 22, 17.6, 19, 17.6, 9.5, 23, 2, 23) + H(7.4, 13.8, 8.6, 3) +
      P(22, 9, 57, 9, 57, 17.8, 24, 17.8, 22, 16) + P(31, 17.8, 38.2, 17.8, 35.2, 28.4, 28, 28.4) + GUARD(38.2, 17.8, 8.4) +
      P(46.8, 17.8, 55, 17.8, 56.4, 27.6, 47.8, 27.6) +
      P(57, 9.6, 81, 9.6, 81, 15, 79.4, 16.4, 57, 16.4) + H(61, 12.2, 5, 1.6) + H(68, 12.2, 5, 1.6) +
      R(81, 11.4, 17, 2.8) + R(97, 10.2, 7, 5.2) + H(99, 11.7, 3, 2.2) + P(84, 7.4, 86.2, 7.4, 87, 11.4, 83.2, 11.4) +
      R(30, 2.4, 22, 4.2) + P(51, 2.4, 53, 1.2, 58, 1.2, 58, 7.8, 53, 7.8, 51, 6.6) + P(26, 1.8, 29, 1.8, 30, 2.4, 30, 6.6, 29, 7.2, 26, 7.2) +
      R(40, 0.4, 3.4, 2.2) + R(34, 6.6, 3.2, 2.4) + R(46, 6.6, 3.2, 2.4),
  },
  // Submachine gun: wire stock, long straight magazine, stubby barrel, boxy holographic sight.
  vesper: {
    w: 74,
    d:
      P(2, 9.6, 19, 9.6, 19, 12, 5.2, 12, 5.2, 19.5, 2, 19.5) +
      R(19, 8.6, 30, 9.2) + P(25, 17.8, 32.2, 17.8, 29.8, 28, 22.8, 28) + GUARD(32.2, 17.8, 7.6) +
      P(40.2, 17.8, 47, 17.8, 48, 31, 41, 31) +
      R(49, 9.6, 12.5, 7) + H(52, 12.2, 6.5, 1.7) + R(61.5, 11.3, 9.5, 2.8) + R(57.5, 6.4, 2.2, 3.2) +
      R(27, 2.6, 9.5, 6) + H(29, 4, 5.5, 2.6),
  },
  // Pump shotgun: wooden stock, tube magazine under a long barrel, ribbed fore-end.
  hammer: {
    w: 102,
    d:
      P(2, 11.4, 20, 9.4, 27, 9.4, 27, 16.6, 24.5, 16.6, 21, 24.4, 15, 24.4, 17, 17.6, 9, 22.6, 2, 22.6) +
      R(27, 9, 24, 8.4) + GUARD(33, 17.4, 8.6) +
      R(51, 9.4, 48, 2.5) + R(51, 13.1, 39, 2.9) + R(56.5, 12.2, 18, 5.6) +
      H(60, 14.2, 1.4, 1.8) + H(64, 14.2, 1.4, 1.8) + H(68, 14.2, 1.4, 1.8) +
      R(87, 9.4, 1.8, 6.6) + R(96, 7.6, 1.8, 1.8),
  },
  // Semi-automatic shotgun: a wooden stock with a pistol-grip wrist, a long
  // receiver with its ejection port open, a tube under the barrel and a fixed
  // ribbed fore-end.
  cinder: {
    w: 102,
    d:
      P(2, 11.4, 20, 9.4, 27, 9.4, 27, 17, 24.6, 17, 21.4, 24.6, 16.4, 24.6, 17.4, 17.6, 9, 22.8, 2, 22.8) +
      R(27, 9, 28, 8.4) + H(33, 10.4, 9.4, 4.6) + GUARD(33, 17.4, 8.6) +
      R(55, 9.4, 44, 2.5) + R(55, 13.1, 35, 2.9) + R(60, 12.2, 17, 5.6) +
      H(63, 14.2, 1.4, 1.8) + H(67, 14.2, 1.4, 1.8) + H(71, 14.2, 1.4, 1.8) +
      R(96, 7.6, 1.8, 1.8),
  },
  // Bolt-action sniper: chassis stock with a cheek riser, short box magazine, long scope, bipod.
  longbow: {
    w: 120,
    d:
      P(2, 10.4, 11, 10.4, 11, 8.2, 24, 8.2, 24, 10.4, 28, 10.4, 28, 17.4, 24, 17.4, 13, 23.4, 2, 23.4) +
      H(8, 13.6, 8, 3.2) +
      R(28, 9.6, 31, 7.8) + P(30.5, 17.4, 37.4, 17.4, 34.6, 27.6, 27.6, 27.6) + GUARD(37.4, 17.4, 8) +
      R(46.4, 17.4, 8.4, 5.6) + P(49, 11.4, 51.4, 11.4, 54.6, 16.8, 52.2, 16.8) +
      R(59, 10.6, 21, 5.6) + R(80, 11.4, 31, 2.6) + R(110, 10.2, 8, 5) + H(112.4, 11.6, 3.4, 2.2) +
      R(32, 2.4, 30, 3.8) + R(59, 0.8, 9.5, 7) + R(27, 1.4, 6, 5.8) + R(44, 0, 4.2, 2.6) +
      R(37, 6, 3.2, 3.6) + R(52, 6, 3.2, 3.6) +
      P(72, 16.2, 74.6, 16.2, 81.6, 27.6, 79, 27.6),
  },
  // Light machine gun: solid stock, tall receiver, belt box, carry handle, heavy barrel, bipod.
  bulwark: {
    w: 114,
    d:
      P(2, 9, 22, 9, 22, 18.6, 14, 18.6, 8.5, 23.6, 2, 23.6) +
      R(22, 8, 35, 10.8) + P(27, 18.8, 34.2, 18.8, 31.6, 28.4, 24.6, 28.4) + GUARD(34.2, 18.8, 7.6) +
      R(43, 18.8, 15.5, 11.4) + H(45.4, 21.4, 10.7, 1.5) +
      R(29, 6.2, 21, 1.8) + P(51, 3.6, 66, 4.6, 68.4, 9.6, 66, 9.6, 64.6, 6.4, 53.2, 5.6, 53.2, 8, 51, 8) +
      R(57, 9.6, 21, 7) + H(61, 12.2, 4, 1.7) + H(67, 12.2, 4, 1.7) + H(73, 12.2, 2.5, 1.7) +
      R(78, 10.6, 27, 3.4) + R(78, 14.8, 15, 1.7) + R(103, 9.8, 8, 5) +
      P(89.5, 16.5, 92, 16.5, 97.4, 28, 94.8, 28) + P(86.4, 16.5, 88.9, 16.5, 84.2, 28, 81.6, 28) +
      R(33, 2.2, 8, 4),
  },
  // Marksman rifle: a skeleton chassis stock, a straight ten round box, a compact 4x scope,
  // a heavy free-floated barrel and a muzzle brake.
  meridian: {
    w: 114,
    d:
      P(2, 10.6, 10.5, 10.6, 10.5, 8.6, 23, 8.6, 23, 10.6, 27, 10.6, 27, 17.6, 23.4, 17.6, 12.4, 23.4, 2, 23.4) +
      H(7.4, 14, 7.6, 3) +
      R(27, 9.6, 29, 8.2) +
      P(33, 17.8, 39.6, 17.8, 37.4, 28.2, 31.2, 28.2) + GUARD(39.6, 17.8, 8) +
      P(47.6, 17.8, 55.6, 17.8, 57, 27.8, 48.4, 27.8) +
      R(56, 10.2, 22, 6) + H(59, 12.2, 4.6, 1.6) + H(65.4, 12.2, 4.6, 1.6) +
      R(78, 11.2, 20, 2.6) +
      R(98, 9.8, 7, 5.2) + H(100.2, 11.6, 2.8, 1.8) +
      R(28, 3, 3.4, 5.2) + R(30, 3.4, 32, 4.4) + R(60, 2.6, 4, 5.8) +
      P(42, 1, 45, 1, 45, 3.4, 42, 3.4) +
      R(34, 7.8, 3, 1.4) + R(53, 7.8, 3, 1.4),
  },
  // Service pistol.
  p9: {
    w: 44,
    d:
      P(3.6, 7, 37.6, 7, 39, 8.2, 39, 13.6, 3.6, 13.6) + H(6, 8.6, 1.1, 3.4) + H(8.3, 8.6, 1.1, 3.4) + H(10.6, 8.6, 1.1, 3.4) +
      R(4.6, 5.7, 2.8, 1.3) + R(35, 5.7, 2.2, 1.3) + R(39, 9, 1.6, 2.8) +
      P(2, 12, 5, 12.6, 5, 15.2, 3, 14.6) + R(19.5, 13.6, 18.5, 3) +
      P(5, 13.6, 19.5, 13.6, 19.5, 16.8, 14.6, 29.4, 2.8, 29.4) +
      `${R(19, 20.8, 10.4, 1.3)}${P(28.1, 16.6, 29.4, 16.6, 29.4, 22.1, 28.1, 22.1)}` + P(22.4, 16.6, 24, 16.6, 23.2, 19.8, 22.2, 19.8),
  },
  // Heavy revolver: fluted cylinder, ribbed barrel with an underlug, bird's-head grip.
  judge: {
    w: 56,
    d:
      R(27, 7, 24.5, 4.6) + R(27, 5.6, 22, 1.4) + P(47.6, 3.4, 50, 5.6, 46.4, 5.6) + P(27, 11.6, 47.4, 11.6, 45.2, 14.4, 27, 14.4) +
      R(11, 6, 16, 2) + P(8.6, 8, 13.4, 8, 13.4, 19.6, 10.2, 19.6) + R(10.2, 19.4, 17.4, 2.2) +
      `M13.4 7.4h13.4q1 0 1 1v10.4q0 1-1 1H13.4z` + H(15.4, 9.8, 9.6, 1.2) + H(15.4, 13.4, 9.6, 1.2) + H(15.4, 17, 9.6, 1.2) +
      P(5.4, 4.6, 9.8, 6.2, 9.8, 9.4, 6.6, 9.4) +
      `M5.2 11.8L10.6 10.6Q13.8 17.6 12.8 22.4L13.2 30H3.4Q1.2 25.4 4 19.2z` +
      `${R(15, 24.6, 10.2, 1.3)}${R(23.9, 21.6, 1.3, 3)}` + P(18, 21.6, 19.6, 21.6, 19, 24.2, 17.8, 24.2),
  },
  // Machine pistol: a folded wire stock behind the grip, a long slide, a long magazine
  // ahead of the grip and a vertical foregrip - the silhouette of a gun that fires as fast
  // as it can, and longer than either other side arm.
  mantis: {
    w: 58,
    d:
      R(2, 7.2, 12.4, 3.4) + R(9.6, 10.6, 3.6, 2.8) +
      P(14, 6.6, 50, 6.6, 51.6, 7.8, 51.6, 13.2, 14, 13.2) +
      H(16.4, 8.2, 1.1, 3.4) + H(18.7, 8.2, 1.1, 3.4) + H(21, 8.2, 1.1, 3.4) +
      R(15, 5.3, 2.8, 1.3) + R(47.6, 5.3, 2.2, 1.3) + R(51.6, 8.6, 1.6, 2.8) +
      R(14, 13.2, 29, 3) +
      P(6.4, 13.4, 21, 13.4, 21, 16.8, 15.6, 29.4, 3.8, 29.4) +
      R(23.4, 16.2, 5.6, 13.8) + H(24.6, 19.4, 3.2, 1.2) + H(24.6, 23.4, 3.2, 1.2) +
      GUARD(29.4, 16.2, 6.2) + P(31.4, 16.2, 33, 16.2, 32.2, 19.4, 31.2, 19.4) +
      P(36.6, 16.2, 41.4, 16.2, 40.4, 27.4, 37.6, 27.4),
  },
  // Hydra RPG: the fat quiet tube, its stubby magazine, grip and stock.
  hydra: {
    w: 56,
    d:
      R(4, 10.5, 46, 5.2) + R(50, 11.4, 6, 3.4) + H(52, 12.2, 1.4, 1.8) + H(54.4, 12.2, 1.4, 1.8) +
      R(10, 15.2, 30, 2.6) + R(12, 17.8, 7, 7.2) + H(13.4, 19.4, 4.2, 1.3) +
      GUARD(20.5, 17.8, 5.4) + P(22.4, 17.8, 23.8, 17.8, 23, 20.4, 22.2, 20.4) +
      P(27, 17.8, 33, 17.8, 32.4, 24.6, 29.4, 24.6) + R(33, 13.5, 8, 4.3) + R(41, 14.8, 9, 3.4),
  },
  // The infected (cause): a rounded tombstone.
  zombie: {
    w: 28,
    d: `M6 28.6V13.4a8 8 0 0 1 16 0v15.2h3v2.4H3v-2.4z` + H(11.2, 12.4, 2.2, 8.4) + H(8, 15.4, 8.6, 2.2),
  },
  // Combat knife: clip point blade, cross guard, ribbed handle.
  knife: {
    w: 66,
    d:
      P(25, 12.2, 50, 12.2, 63.5, 16.2, 57, 19.8, 25, 19.8) +
      R(21.6, 9.4, 3.4, 13.2) +
      `M6 12.4h15.6v7.2H6q-3.4-3.6 0-7.2z` + H(9, 13.8, 1.3, 4.4) + H(12.6, 13.8, 1.3, 4.4) + H(16.2, 13.8, 1.3, 4.4),
  },
  // Fragmentation grenade: segmented body, fuse, spoon and pull ring.
  frag: {
    w: 28,
    d:
      `M14 9.2c5.6 0 9.6 4.4 9.6 10.2s-4 10.4-9.6 10.4S4.4 25.2 4.4 19.4 8.4 9.2 14 9.2z` +
      H(4.4, 18.6, 19.2, 1.3) + H(13.35, 9.2, 1.3, 20.6) +
      R(10.4, 5.2, 7.2, 4) + P(15, 2.2, 23, 2.2, 25.4, 15, 23.2, 15.4, 21.2, 4.4, 15, 4.4) +
      C(6.2, 5.6, 3.6) + CH(6.2, 5.6, 2),
  },
  // Flashbang: perforated cylinder.
  flash: {
    w: 26,
    d:
      R(5.4, 9, 15.2, 2.6) + R(6.6, 11.6, 12.8, 14.8) + R(5.4, 26.4, 15.2, 3) +
      H(9, 13.6, 2.6, 2.6) + H(14.4, 13.6, 2.6, 2.6) + H(9, 18, 2.6, 2.6) + H(14.4, 18, 2.6, 2.6) + H(9, 22.4, 2.6, 2.6) + H(14.4, 22.4, 2.6, 2.6) +
      R(9.6, 5, 6.8, 4) + P(14.4, 2.2, 21.6, 2.2, 23.4, 14, 21.2, 14.3, 19.8, 4.4, 14.4, 4.4) +
      C(5.6, 5.4, 3.4) + CH(5.6, 5.4, 1.9),
  },
  // Smoke grenade: tall canister with a marking band.
  smoke: {
    w: 26,
    d:
      `M6.4 10.4q0-1.6 1.6-1.6h10q1.6 0 1.6 1.6v17.4q0 1.6-1.6 1.6H8q-1.6 0-1.6-1.6z` +
      H(6.4, 14, 13.2, 1.4) + H(6.4, 17.4, 13.2, 3.4) + H(6.4, 22.8, 13.2, 1.4) +
      R(9.6, 4.8, 6.8, 4) + P(14.4, 2.2, 21.6, 2.2, 23.4, 14, 21.2, 14.3, 19.8, 4.4, 14.4, 4.4) +
      C(5.6, 5.4, 3.4) + CH(5.6, 5.4, 1.9),
  },
  // Fall: an arrow driven into the ground line.
  fall: {
    w: 28,
    d: P(12.3, 3, 15.7, 3, 15.7, 15.4, 21.4, 15.4, 14, 24.6, 6.6, 15.4, 12.3, 15.4) + R(3.4, 26.6, 21.2, 2.6),
  },
  // A prop that went up (the cause "Explosion"): a burst.
  prop: {
    w: 30,
    d:
      P(15, 2.8, 17, 9.7, 22.8, 5.3, 20.3, 12.1, 27.6, 11.9, 21.6, 16, 27.6, 20.1, 20.3, 19.9, 22.8, 26.7, 17, 22.3, 15, 29.2, 13, 22.3, 7.2, 26.7, 9.7, 19.9, 2.4, 20.1, 8.4, 16, 2.4, 11.9, 9.7, 12.1, 7.2, 5.3, 13, 9.7) +
      CH(15, 16, 3.4),
    rule: 'evenodd',
  },
  // The bomb (the cause "Bomb", Demolition, 6.10): a round body, a fuse and its spark.
  bomb: {
    w: 32,
    d:
      C(12.5, 19, 8.6) + CH(10, 16.4, 2.4) +
      R(19, 12.6, 4.4, 3.8) +
      P(22.4, 13, 26.4, 8.4, 28.8, 10.2, 24.6, 14.6) +
      C(27.4, 7.8, 2.1),
  },
  // Out of bounds: a barred circle.
  world: {
    w: 30,
    d: C(15, 16, 12) + CH(15, 16, 9.2) + P(7.6, 21.6, 20.6, 8.6, 22.4, 10.4, 9.4, 23.4),
  },
  // Headshot tag for the killfeed: a head in a reticle.
  headshot: {
    w: 30,
    d:
      C(15, 16, 6.2) + CH(15, 16, 3.6) + C(15, 16, 1.5) +
      R(14, 2.6, 2, 5.6) + R(14, 23.8, 2, 5.6) + R(1.6, 15, 5.6, 2) + R(22.8, 15, 5.6, 2),
  },
  // Mouse with the left button marked (click to resume).
  mouse: {
    w: 22,
    d:
      `M11 3c4.4 0 7.4 3 7.4 7.4v11.2c0 4.4-3 7.4-7.4 7.4s-7.4-3-7.4-7.4V10.4C3.6 6 6.6 3 11 3z` +
      // Same winding as the body: the even-odd rule of this glyph cuts it out, leaving the left button solid.
      `M11 4.8c3.4 0 5.6 2.2 5.6 5.6v11.2c0 3.4-2.2 5.6-5.6 5.6s-5.6-2.2-5.6-5.6V14h4.7V4.9c.3-.1.6-.1.9-.1z`,
    rule: 'evenodd',
  },
  // Health cross.
  cross: {
    w: 32,
    d: P(12.4, 4, 19.6, 4, 19.6, 12.4, 28, 12.4, 28, 19.6, 19.6, 19.6, 19.6, 28, 12.4, 28, 12.4, 19.6, 4, 19.6, 4, 12.4, 12.4, 12.4),
  },
  // Spawn protection shield.
  shield: {
    w: 28,
    d: `M14 3l10 3.6v8.6c0 6.4-4.2 11-10 13.8C8.2 26.2 4 21.6 4 15.2V6.6z` + `M14 6.2v19.4c-4.4-2.4-7.2-5.8-7.2-10.6V8.8z`,
    rule: 'evenodd',
  },
});

export const GLYPH_IDS = Object.freeze(Object.keys(GLYPHS));

/**
 * Create an inline `<svg class="hud-glyph">` showing glyph `id`.
 * @param {string} id a key of GLYPHS @param {string} [className] extra classes
 * @returns {SVGElement}
 */
export function createGlyph(id, className) {
  const node = svg('svg', { class: className ? `hud-glyph ${className}` : 'hud-glyph', 'aria-hidden': 'true', focusable: 'false' });
  svg('path', null, node);
  setGlyph(node, id);
  return node;
}

/** Point an existing glyph element at another silhouette (two attribute writes; no allocation). */
export function setGlyph(node, id) {
  const g = GLYPHS[id] || GLYPHS.world;
  if (node.__glyph === g) return;
  node.__glyph = g;
  node.setAttribute('viewBox', VIEWBOX[g.w] || (VIEWBOX[g.w] = `0 0 ${g.w} 32`));
  node.style.setProperty('--hud-glyph-ar', RATIO[g.w] || (RATIO[g.w] = String(g.w / 32)));
  const path = node.firstChild;
  path.setAttribute('d', g.d);
  path.setAttribute('fill-rule', g.rule || 'nonzero');
}

const VIEWBOX = {};
const RATIO = {};
