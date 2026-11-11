// Road cone (0.36 x 0.7 x 0.36 m): a moulded PVC cone on a square recycled-
// rubber foot with clipped corners, a retro-reflective collar that has seen a
// few seasons of road dirt, a rolled top with the stacking hole. Decorative:
// no collision, any yaw.

export const meta = { shading: { ao: 0.5, radius: 0.1, ground: 0.5, groundHeight: 0.24, mottle: 0.1, bleach: 0.06 } };

const ORANGE = 0xc25a1e;
const FOOT = 0.028;
/** Radius of the cone wall at height y: 126 mm above the skirt, 31 mm at the top. */
const wall = (y) => 0.126 - ((y - 0.052) * 0.095) / 0.638;

export function build(kit) {
  const rng = kit.rng;
  const pvc = kit.finish('plastic', { roughness: 0.6 });
  const orange = () => kit.vary(ORANGE, 0.05);

  // Foot: 360 mm square with the corners clipped, scuffed black rubber.
  const h = 0.18;
  const c = 0.045;
  const outline = [[-h + c, -h], [h - c, -h], [h, -h + c], [h, h - c], [h - c, h], [-h + c, h], [-h, h - c], [-h, -h + c]];
  kit.extrude(pvc, [0, FOOT / 2, 0], outline, FOOT, { axis: 'y', crease: 20, color: 0x26241f });
  // The cone is welded to the foot through a raised skirt.
  kit.lathe(pvc, [0, 0, 0], [[0.15, FOOT], [0.144, 0.042], [wall(0.052), 0.052]], { segs: 10, crease: 50, color: 0x9a431f, capTop: false, capBottom: false });

  // Wall in three lengths: orange, collar, orange. The collar is a sleeve a millimetre proud.
  const c0 = 0.385;
  const c1 = 0.53;
  kit.lathe(pvc, [0, 0, 0], [[wall(0.052), 0.052], [wall(0.16), 0.16], [wall(c0), c0]], { segs: 10, color: orange(), capTop: false, capBottom: false });
  const grubby = kit.mix(0xc4c0b1, 0x8d8676, rng.range(0.25, 0.5));
  kit.lathe(pvc, [0, 0, 0], [[wall(c0) + 0.0015, c0], [wall(c1) + 0.0015, c1]], { segs: 10, color: grubby, capTop: false, capBottom: false });
  kit.lathe(pvc, [0, 0, 0], [[wall(c1), c1], [wall(0.688), 0.688], [wall(0.69), 0.7], [0.019, 0.7]], { segs: 10, crease: 50, color: kit.scale(orange(), 1.06), capTop: false, capBottom: false });
  // Down the stacking hole: dark.
  kit.lathe(pvc, [0, 0, 0], [[0.019, 0.697], [0.0005, 0.697]], { segs: 10, color: 0x1a1612, capTop: false, capBottom: false, occlude: false });
}
