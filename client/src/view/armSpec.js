// What the pieces of the first-person arm mesh share: the bone slots, the
// segment lengths, the colour slots and the two helpers every loft uses.

/** Bone slots of one arm (the left arm's are offset by BONES_PER_ARM). */
export const BONE = Object.freeze({ UPPER: 0, FORE: 1, HAND: 2, T1: 3, T2: 4, T3: 5, I1: 6, M1: 9, R1: 12, P1: 15 });
export const BONES_PER_ARM = 18;
/** Wrist to elbow, and the bind length of the upper-arm segment. */
export const FORE_LEN = 0.262;
export const UPPER_LEN = 0.3;

/** Colour slots (resolved against the team kit when the mesh is tinted). */
export const SLOT = Object.freeze({ SLEEVE: 0, HEM: 1, ARMBAND: 2, GLOVE: 3, RUBBER: 4, CUFF: 5, STRAP: 6 });

/** A loft ring: centre, axes, half extents, superellipse power, bone weights, baked shade. */
export function ring(c, axes, rx, ry, n, b, shade) {
  return { c, u: axes.u, v: axes.v, rx, ry, n, b, shade };
}
export function gauss(x, w) {
  return Math.exp(-(x * x) / (w * w));
}
export function smoothstep01(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}
