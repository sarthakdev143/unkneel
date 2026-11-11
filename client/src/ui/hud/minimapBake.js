// Bakes a MapDef into a top-down canvas for the minimap (once per world, and
// again when the HUD scale changes): the playable ground, zone hairlines,
// water, building footprints, stairs, cover, vehicles and containers, walls.
// North up, a fixed number of pixels per metre. Thin walls are solid lines;
// anything with real mass (a container, a pier, a building block) is a grey
// footprint inside a bright outline, so a yard of containers reads as a yard
// of containers and not as a white slab.

const MAX_SIDE = 2048;
/** Metres of empty margin baked around the playable area. */
const PAD = 2;
/** Anything thinner than this (metres) is drawn this thick, so walls survive the downscale. */
const MIN_THICK = 0.45;
/** Footprints at least this wide both ways are masses (outlined), not lines. */
const MASS_MIN = 1.1;
/** Outline thickness of a mass, metres. */
const OUTLINE = 0.3;
/** Solids that start above this height belong to an upper storey. */
const UPPER_Y = 2.2;
/** Lower than this is a kerb, not cover; from HEAD_HIGH up it blocks the view. */
const COVER_MIN = 0.5;
const HEAD_HIGH = 1.4;
const INK = '#e6e8ea';
const WATER = '#5aa9e6';

/**
 * @param {import('../../../../shared/types.js').MapDef} mapDef
 * @param {number} wantScale px per metre the caller would like
 * @returns {{canvas: HTMLCanvasElement, x0: number, z0: number, width: number, depth: number, scale: number}}
 *   `x0`, `z0` = world position of the canvas' top-left corner; `width`, `depth` in metres
 */
export function bakeMap(mapDef, wantScale) {
  const b = mapDef.bounds;
  const mm = mapDef.minimap || { minX: b.min[0], minZ: b.min[2], maxX: b.max[0], maxZ: b.max[2] };
  const x0 = mm.minX - PAD;
  const z0 = mm.minZ - PAD;
  const width = mm.maxX - mm.minX + PAD * 2;
  const depth = mm.maxZ - mm.minZ + PAD * 2;
  const scale = Math.max(2, Math.min(wantScale, 12, MAX_SIDE / Math.max(width, depth)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(depth * scale));
  const out = canvas.getContext('2d');
  // Each tone is drawn opaque on a scratch layer and composited once, so
  // overlapping boxes (wall corners, stacked crates) do not add up to a brighter patch.
  const scratch = document.createElement('canvas');
  scratch.width = canvas.width;
  scratch.height = canvas.height;
  const g = scratch.getContext('2d');

  /** Fill a footprint, grown by `grow` metres on every side and never thinner than `minThick`. */
  const rect = (minX, minZ, maxX, maxZ, grow, minThick) => {
    let x = minX - grow;
    let z = minZ - grow;
    let w = maxX - minX + grow * 2;
    let d = maxZ - minZ + grow * 2;
    if (w < minThick) {
      x -= (minThick - w) / 2;
      w = minThick;
    }
    if (d < minThick) {
      z -= (minThick - d) / 2;
      d = minThick;
    }
    g.fillRect(x, z, w, d);
  };
  const begin = (color) => {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, scratch.width, scratch.height);
    g.setTransform(scale, 0, 0, scale, -x0 * scale, -z0 * scale);
    g.fillStyle = color;
    g.strokeStyle = color;
    g.lineWidth = Math.max(1 / scale, 0.12);
  };
  const commit = (alpha) => {
    out.globalAlpha = alpha;
    out.drawImage(scratch, 0, 0);
  };
  const layer = (alpha, color, draw) => {
    begin(color);
    draw();
    commit(alpha);
  };

  const zones = mapDef.zones || [];
  const solids = mapDef.solids || [];
  const height = (s) => s.max[1] - Math.max(s.min[1], 0);
  const thin = (s) => Math.min(s.max[0] - s.min[0], s.max[2] - s.min[2]) < MASS_MIN;
  const ground = (s) => s.min[1] < UPPER_Y;
  const pick = (test) => {
    const list = [];
    for (let i = 0; i < solids.length; i++) if (test(solids[i])) list.push(solids[i]);
    return list;
  };
  const fill = (list, grow = 0, minThick = MIN_THICK) => {
    for (let i = 0; i < list.length; i++) rect(list[i].min[0], list[i].min[2], list[i].max[0], list[i].max[2], grow, minThick);
  };
  /** A grey footprint for the union of `list`, then one outline around that union (no seams between abutting boxes). */
  const masses = (list, fillAlpha, lineAlpha) => {
    if (list.length === 0) return;
    layer(fillAlpha, INK, () => fill(list, 0, 0));
    begin(INK);
    fill(list, 0, 0);
    g.globalCompositeOperation = 'destination-out';
    fill(list, -OUTLINE, 0);
    commit(lineAlpha);
  };

  // Ground of the playable area, a faint tint on every other zone, hairlines between zones.
  layer(0.075, INK, () => g.fillRect(mm.minX, mm.minZ, mm.maxX - mm.minX, mm.maxZ - mm.minZ));
  layer(0.03, INK, () => {
    for (let i = 0; i < zones.length; i += 2) g.fillRect(zones[i].min[0], zones[i].min[1], zones[i].max[0] - zones[i].min[0], zones[i].max[1] - zones[i].min[1]);
  });
  layer(0.08, INK, () => {
    for (const zn of zones) g.strokeRect(zn.min[0], zn.min[1], zn.max[0] - zn.min[0], zn.max[1] - zn.min[1]);
  });
  if (mapDef.water) {
    const w = mapDef.water;
    layer(0.24, WATER, () => g.fillRect(w.min[0], w.min[1], w.max[0] - w.min[0], w.max[1] - w.min[1]));
  }
  // Roofs and upper floors mark building footprints; stairs and ramps are a step lighter.
  layer(0.07, INK, () => fill(pick((s) => s.kind === 'roof' || (s.kind === 'floor' && s.max[1] > 1)), 0, 0));
  layer(0.11, INK, () => {
    fill(pick((s) => s.kind === 'step' && ground(s)), 0, 0);
    for (const ramp of mapDef.ramps || []) g.fillRect(ramp.min[0], ramp.min[2], ramp.max[0] - ramp.min[0], ramp.max[2] - ramp.min[2]);
  });

  // Things standing on the ground. `barrier` solids are invisible fences and never drawn;
  // prop boxes are the collision of containers, vehicles, crates and the like.
  const body = (s) => (s.kind === 'prop' || s.kind === 'block') && ground(s) && height(s) >= COVER_MIN;
  const wall = (s) => s.kind === 'wall' && ground(s) && height(s) >= COVER_MIN;
  layer(0.17, INK, () => fill(pick((s) => s.kind === 'wall' && !ground(s))));
  layer(0.3, INK, () => fill(pick((s) => body(s) && height(s) < HEAD_HIGH)));
  layer(0.46, INK, () => fill(pick((s) => (body(s) && height(s) >= HEAD_HIGH && thin(s)) || (wall(s) && height(s) < HEAD_HIGH && thin(s)))));
  masses(pick((s) => wall(s) && height(s) < HEAD_HIGH && !thin(s)), 0.2, 0.5);
  masses(pick((s) => body(s) && height(s) >= HEAD_HIGH && !thin(s)), 0.2, 0.62);
  masses(pick((s) => wall(s) && height(s) >= HEAD_HIGH && !thin(s)), 0.26, 0.86);
  layer(0.86, INK, () => fill(pick((s) => wall(s) && height(s) >= HEAD_HIGH && thin(s))));

  out.globalAlpha = 1;
  scratch.width = scratch.height = 0;
  return { canvas, x0, z0, width, depth, scale };
}
