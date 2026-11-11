// Tubular steel guard rail panel (2.0 x 1.05 x 0.06 m): two stanchions and the
// hand rail bent from one 42 mm tube, a mid rail welded between them, a 100 mm
// kick plate and bolted foot plates, painted safety yellow. One of the most
// repeated props on the docks, so it is kept to about 150 triangles.

export const meta = { shading: { ao: 0.4, radius: 0.09, ground: 0.4, groundHeight: 0.16, mottle: 0.07 } };

const YELLOW = 0xa2802c;
const R = 0.021;
const X = 0.93;
const TOP = 1.05 - R;
const BEND = 0.075;

export function build(kit) {
  const paint = kit.surface('painted_metal');
  const tone = kit.vary(YELLOW, 0.04);

  // Stanchion, bend, hand rail, bend, stanchion: one tube.
  const path = [[-X, 0.008, 0], [-X, TOP - BEND, 0]];
  for (const deg of [150, 120, 90]) path.push([-X + BEND + BEND * Math.cos((deg * Math.PI) / 180), TOP - BEND + BEND * Math.sin((deg * Math.PI) / 180), 0]);
  for (const deg of [90, 60, 30, 0]) path.push([X - BEND + BEND * Math.cos((deg * Math.PI) / 180), TOP - BEND + BEND * Math.sin((deg * Math.PI) / 180), 0]);
  path.push([X, 0.008, 0]);
  kit.tube(paint, path, R, { segs: 5, caps: false, color: tone });
  // Mid rail, coped into the stanchions.
  kit.tube(paint, [[-X, 0.55, 0], [X, 0.55, 0]], 0.017, { segs: 5, caps: false, color: kit.scale(tone, 0.97) });
  // Kick plate: 6 mm flat, a finger above the deck.
  kit.box(paint, [0, 0.065, 0], [X * 2 - R * 2, 0.1, 0.006], { faces: 'pz nz py', color: kit.scale(tone, 0.94) });
  // Foot plates.
  for (const s of [-1, 1]) kit.box(paint, [s * X, 0.004, 0], [0.12, 0.008, 0.06], { faces: 'py px nx pz nz', color: kit.scale(tone, 0.8) });
  // Rust weeping from the kick plate's lower edge on the weather side.
  kit.mark('rust_streak', { at: [kit.rng.range(-0.6, 0.6), 0.058, 0.0035], normal: [0, 0, 1], size: [0.07, 0.08], opacity: 0.5 });
}
