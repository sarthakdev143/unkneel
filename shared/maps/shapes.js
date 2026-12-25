// Compound shapes of the MapBuilder DSL: walls with openings, rooms,
// multi-storey buildings, stairs and ramps. Each function receives the
// builder `b` and emits primitives through it, so mirror transforms and
// validation stay in one place (builder.js). Documented on the MapBuilder
// methods that delegate here.

import { SOLID, MOVE } from '../constants.js';
import { resolveTint } from '../materials.js';

const DIRS = ['+x', '-x', '+z', '-z'];
const EPS = 1e-6;

/** Builder-default frame for a clipped opening (worldTrim draws its bars in the frame surface): the barred metal grille, distinct from a plain opening's frame. An explicit frame always wins. */
export const CLIPPED_OPENING_FRAME = 'metal_plate';

/** Kill float noise such as 2.9999999996 so maps hash identically everywhere. */
export function r3(v) {
  return Math.round(v * 10000) / 10000;
}

/** @param {import('./builder.js').MapBuilder} b */
export function buildWall(b, from, to, opts) {
  const y = opts.y || 0;
  const height = opts.height !== undefined ? opts.height : 3;
  const thickness = opts.thickness !== undefined ? opts.thickness : 0.2;
  const surface = opts.surface || 'concrete';
  const alongX = Math.abs(from[1] - to[1]) < EPS;
  const alongZ = Math.abs(from[0] - to[0]) < EPS;
  if (alongX === alongZ) throw new Error(`MapBuilder.wall: wall must be axis-aligned and non-zero: ${JSON.stringify(from)} -> ${JSON.stringify(to)}`);
  const a0 = alongX ? from[0] : from[1];
  const a1 = alongX ? to[0] : to[1];
  const sgn = a1 >= a0 ? 1 : -1;
  const len = Math.abs(a1 - a0);
  const c = alongX ? from[1] : from[0];
  const h = thickness / 2;
  const boxOpts = { tint: opts.tint, kind: 'wall', pen: opts.pen };
  const emit = (s0, s1, y0, y1) => {
    if (s1 - s0 < 0.001 || y1 - y0 < 0.001) return;
    const p0 = a0 + sgn * s0;
    const p1 = a0 + sgn * s1;
    const lo = Math.min(p0, p1);
    const hi = Math.max(p0, p1);
    if (alongX) b.box([lo, y0, c - h], [hi, y1, c + h], surface, boxOpts);
    else b.box([c - h, y0, lo], [c + h, y1, hi], surface, boxOpts);
  };
  const emitClip = (s0, s1, y0, y1) => {
    const lo = Math.min(a0 + sgn * s0, a0 + sgn * s1);
    const hi = Math.max(a0 + sgn * s0, a0 + sgn * s1);
    if (alongX) b.clip([lo, y0, c - h], [hi, y1, c + h]);
    else b.clip([c - h, y0, lo], [c + h, y1, hi]);
  };
  const list = (opts.openings || []).slice().sort((p, q) => p.at - q.at);
  let cursor = 0;
  for (const o of list) {
    const s0 = o.at - o.width / 2;
    const s1 = o.at + o.width / 2;
    if (s0 < cursor - EPS || s1 > len + EPS) throw new Error(`MapBuilder.wall: opening at ${o.at} (width ${o.width}) overlaps another or leaves the wall (length ${len})`);
    const sill = o.sill || 0;
    // A window's default head clears a crouching hull (MOVE.HULL_CROUCH), never the old 1.1 m
    // that a crouched player could not climb through (Tier 1.4 latent): a wall that forgets its
    // head gets a crouch-clear window, not a decorative slit.
    const head = Math.min(height, o.head !== undefined ? o.head : sill > 0 ? sill + MOVE.HULL_CROUCH : 2.1);
    if (head - sill < 0.2) throw new Error('MapBuilder.wall: opening has no height');
    emit(cursor, s0, y, y + height);
    emit(s0, s1, y, y + sill);
    emit(s0, s1, y + head, y + height);
    if (o.clip) emitClip(s0, s1, y + sill, y + head);
    cursor = s1;
    const centre = a0 + sgn * o.at;
    const kind = o.kind || (sill > 0 ? 'window' : 'door');
    // a stretch seam through an opening would widen the door or window by the gap
    const e0 = a0 + sgn * s0;
    const e1 = a0 + sgn * s1;
    if (alongX) b._assertNoSeam(b._mx(e0), b._mx(e1), b._mz(c), b._mz(c), `a ${kind}`);
    else b._assertNoSeam(b._mx(c), b._mx(c), b._mz(e0), b._mz(e1), `a ${kind}`);
    b._openings.push({
      kind,
      axis: alongX ? 'x' : 'z',
      x: r3(b._tx(alongX ? centre : c)),
      y: r3(y + (sill + head) / 2),
      z: r3(b._tz(alongX ? c : centre)),
      width: o.width,
      height: r3(head - sill),
      thickness,
      surface,
      frame: o.frame !== undefined ? o.frame : o.clip ? CLIPPED_OPENING_FRAME : 'wood_planks',
      clip: !!o.clip,
    });
  }
  emit(cursor, len, y, y + height);
  if (opts.topClip > 0) emitClip(0, len, y + height, y + height + opts.topClip);
  return b;
}

/** @param {import('./builder.js').MapBuilder} b */
export function buildRoom(b, min, max, opts) {
  const y = opts.y || 0;
  const height = opts.height !== undefined ? opts.height : 3;
  const t = opts.thickness !== undefined ? opts.thickness : 0.2;
  const sides = opts.sides || 'nsew';
  const openings = opts.openings || {};
  const [x0, z0] = min;
  const [x1, z1] = max;
  const w = { y, height, thickness: t, surface: opts.wall || 'plaster', tint: opts.wallTint };
  const hasN = sides.includes('n');
  const hasS = sides.includes('s');
  if (hasN) b.wall([x0, z0 + t / 2], [x1, z0 + t / 2], { ...w, openings: openings.n });
  if (hasS) b.wall([x0, z1 - t / 2], [x1, z1 - t / 2], { ...w, openings: openings.s });
  // East / west walls fit between the north and south walls so corners never overlap.
  const zs = hasN ? z0 + t : z0;
  const ze = hasS ? z1 - t : z1;
  const shift = (list) => (list || []).map((o) => ({ ...o, at: o.at - (zs - z0) }));
  if (sides.includes('w')) b.wall([x0 + t / 2, zs], [x0 + t / 2, ze], { ...w, openings: shift(openings.w) });
  if (sides.includes('e')) b.wall([x1 - t / 2, zs], [x1 - t / 2, ze], { ...w, openings: shift(openings.e) });
  const ft = opts.floorThickness !== undefined ? opts.floorThickness : 0.08;
  const ct = opts.ceilingThickness !== undefined ? opts.ceilingThickness : 0.2;
  if (opts.floor) b._slab(min, max, y, y + ft, opts.floor, opts.floorTint, 'floor', opts.floorHole || null);
  if (opts.ceiling) b._slab(min, max, y + height, y + height + ct, opts.ceiling, opts.ceilingTint, 'roof', opts.ceilingHole || null);
  return { floorY: opts.floor ? y + ft : y, topY: y + height + (opts.ceiling ? ct : 0) };
}

/** @param {import('./builder.js').MapBuilder} b */
export function buildBuilding(b, min, max, opts) {
  const y = opts.y || 0;
  const storeys = opts.storeys || 2;
  const sh = opts.storeyHeight !== undefined ? opts.storeyHeight : 3.2;
  const t = opts.thickness !== undefined ? opts.thickness : 0.25;
  const st = opts.slabThickness !== undefined ? opts.slabThickness : 0.25;
  const lift = opts.floorLift !== undefined ? opts.floorLift : 0.08;
  const floorSurf = opts.floor === undefined ? 'concrete' : opts.floor;
  const slab = opts.slab || 'concrete';
  const wall = opts.wall || 'plaster';
  const floors = [];
  for (let i = 0; i < storeys; i++) {
    const base = y + i * sh;
    const top = i === storeys - 1;
    b.room(min, max, {
      y: base,
      height: sh - st,
      thickness: t,
      wall,
      wallTint: opts.wallTint,
      floor: i === 0 ? floorSurf : null,
      floorTint: opts.floorTint,
      floorThickness: lift,
      ceiling: top ? opts.roof || slab : slab,
      ceilingTint: top ? (opts.roofTint !== undefined ? opts.roofTint : opts.slabTint) : opts.slabTint,
      ceilingThickness: st,
      ceilingHole: top ? opts.roofHole : opts.stairHole,
      openings: (opts.openings && opts.openings[i]) || {},
    });
    floors.push(i === 0 && floorSurf ? base + lift : base);
  }
  const roofY = y + storeys * sh;
  const parapet = opts.parapet !== undefined ? opts.parapet : 0.9;
  if (parapet > 0) b.room(min, max, { y: roofY, height: parapet, thickness: t, wall, wallTint: opts.wallTint });
  return { floors, roofY };
}

/** @param {import('./builder.js').MapBuilder} b */
export function buildSteps(b, opts, isRamp) {
  const { at, dir, rise, run } = opts;
  if (!DIRS.includes(dir)) throw new Error(`MapBuilder.stairs: bad dir "${dir}"`);
  if (!(rise > 0) || !(run > 0)) throw new Error('MapBuilder.stairs: rise and run must be positive');
  const width = opts.width !== undefined ? opts.width : 1.2;
  const surface = opts.surface || 'concrete';
  const n = opts.steps || Math.max(1, Math.ceil(rise / (isRamp ? 0.12 : 0.2) - 1e-9));
  const sr = rise / n;
  const sl = run / n;
  if (sr > MOVE.STEP_UP - 0.05) throw new Error(`MapBuilder.stairs: step rise ${sr.toFixed(3)} m is too tall to walk up`);
  const fill = isRamp ? true : opts.fill !== false;
  const [ax, ay, az] = at;
  const hw = width / 2;
  const sx = dir === '+x' ? 1 : dir === '-x' ? -1 : 0;
  const sz = dir === '+z' ? 1 : dir === '-z' ? -1 : 0;
  // Hidden ramp steps sit up to one step height off the drawn wedge: no bullet holes on them.
  const flags = SOLID.STEP | (isRamp ? SOLID.NO_RENDER | SOLID.NO_DECAL : 0);
  const span = (d0, d1) => {
    if (sx !== 0) return { min: [Math.min(ax + sx * d0, ax + sx * d1), 0, az - hw], max: [Math.max(ax + sx * d0, ax + sx * d1), 0, az + hw] };
    return { min: [ax - hw, 0, Math.min(az + sz * d0, az + sz * d1)], max: [ax + hw, 0, Math.max(az + sz * d0, az + sz * d1)] };
  };
  const whole = span(0, run);
  b._assertNoSeam(b._mx(whole.min[0]), b._mx(whole.max[0]), b._mz(whole.min[2]), b._mz(whole.max[2]), isRamp ? 'a ramp' : 'a flight of stairs');
  for (let i = 0; i < n; i++) {
    const top = ay + (i + 1) * sr;
    const bottom = fill ? ay : top - Math.max(sr, 0.1);
    const s = span(i * sl, (i + 1) * sl);
    s.min[1] = bottom;
    s.max[1] = top;
    b.box(s.min, s.max, surface, { tint: opts.tint, flags, kind: 'step' });
  }
  if (isRamp) {
    const s = span(0, run);
    const wedge = b._tbox([s.min[0], ay, s.min[2]], [s.max[0], ay + rise, s.max[2]]);
    b._ramps.push({ min: wedge.min, max: wedge.max, dir: b._tdir(dir), surface, tint: resolveTint(surface, opts.tint) });
  }
  return { topY: ay + rise, top: [ax + sx * run, az + sz * run] };
}
