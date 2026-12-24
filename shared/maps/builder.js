// MapBuilder: the DSL every map file uses to produce a validated MapDef.
// All collision is axis-aligned boxes. Authoring conventions:
//   - metres, Y up, -Z is "north", +X is "east";
//   - 2D points are [x, z]; 3D points are [x, y, z];
//   - yaw arguments are DEGREES (converted to radians in the output);
//   - yaw 0 faces -Z (north), +90 faces -X (west), 180 faces +Z, -90 faces +X.
// See docs/CONTRACT.md section 5.6 for the full reference.
// Compound shapes live in shapes.js, validation and hashing in validate.js.

import { SOLID, DECAL_KINDS } from '../constants.js';
import { DEG2RAD, wrapAngle, hash2 } from '../math.js';
import { isSurfaceId, resolveTint, surfaceIndex } from '../materials.js';
import { PROPS, propWorldBoxes, propSightBoxes, yawToQuarter } from '../props.js';
import { buildWall, buildRoom, buildBuilding, buildSteps, r3, CLIPPED_OPENING_FRAME } from './shapes.js';
import { validateMap, computeMapHash, SOLID_KINDS } from './validate.js';

export { validateMap, computeMapHash };

/** @typedef {import('../types.js').MapDef} MapDef */
/** @typedef {import('../types.js').Solid} Solid */
/** @typedef {import('../types.js').SolidKind} SolidKind */
/** @typedef {import('../types.js').LightingPreset} LightingPreset */
/** @typedef {import('../types.js').Vec3Tuple} Vec3Tuple */
/** @typedef {import('../types.js').Vec2Tuple} Vec2Tuple */

/** @type {Readonly<LightingPreset>} neutral overcast-noon defaults; maps override what they need */
export const DEFAULT_LIGHTING = Object.freeze(/** @type {LightingPreset} */ ({
  timeOfDay: 'midday',
  sunDir: /** @type {Vec3Tuple} */ ([0.35, 0.8, 0.45]),
  sunColor: 0xfff1dc,
  sunIntensity: 4.2,
  skyTurbidity: 6,
  skyRayleigh: 1.6,
  skyMie: 0.005,
  skyMieG: 0.8,
  // Baked on a GPU through sky.js's own measurement (DEFAULT_LIGHTING, harness light=default).
  skyMeasured: { irradiance: 8.833901783282545, median: 1.8278415203094482, rgb: [7.292, 8.963, 12.1] },
  skyClouds: 0,
  ambientIntensity: 1.0,
  interiorAmbient: 0,
  groundBounce: Object.freeze({ color: 0x000000, intensity: 0 }),
  fogColor: 0xb9c2c8,
  fogDensity: 0.006,
  exposure: 1.0,
  // A map may author the split-tone pair instead (splitShadow/splitLight: display offsets added
  // in the shadow / light luma bands, look.js); splitTone stays the legacy scalar strength a
  // grade without the pair scales the house pair by. sunGlare is the preset's glare strength
  // (look.js SUN_GLARE when a grade omits it).
  grade: Object.freeze({ temperature: 0, tint: 0, contrast: 1.05, saturation: 1.0, splitTone: 0.25, sunGlare: 0.5, vignette: 0.3 }),
  windDir: /** @type {Vec2Tuple} */ ([1, 0]),
  windStrength: 0.3,
  dust: 0.3,
  ambience: 'range',
  backdrop: 'range',
}));

const FIXTURES = ['none', 'bulb', 'tube', 'flood', 'lantern', 'fire'];

/**
 * One coordinate through the seams of MapBuilder.stretch() (pairs [a, gap]: beyond +a moves +gap,
 * beyond -a moves -gap). Map files export their seams so tests can place plan points in the world.
 * @param {ReadonlyArray<readonly [number, number]>} seams @param {number} v
 */
export function stretchCoord(seams, v) {
  let out = v;
  for (const [a, g] of seams) {
    if (v > a) out += g;
    else if (v < -a) out -= g;
  }
  return out;
}

/**
 * The inverse of stretchCoord: the plan coordinate of a world coordinate. A point inside a seam's
 * new space has no plan coordinate; it maps onto the seam line.
 * @param {ReadonlyArray<readonly [number, number]>} seams @param {number} w
 */
export function unstretchCoord(seams, w) {
  const side = w < 0 ? -1 : 1;
  const a0 = Math.abs(w);
  const sorted = seams.slice().sort((p, q) => p[0] - q[0]);
  let shift = 0;
  for (const [a, g] of sorted) {
    if (a0 <= a + shift) break;
    if (a0 < a + shift + g) return side * a;
    shift += g;
  }
  return side * (a0 - shift);
}

/** @param {number[]} v @returns {Vec3Tuple} */
function normalize3(v) {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1; // sqrt, not hypot: identical on every engine
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * A prop clip box cut along the footprints of the authored solids that reach into it, each piece
 * ending under the solids over that piece (pieces with no room left are dropped).
 * @returns {{min: number[], max: number[]}[]}
 */
function clipCells(solids, count, box) {
  const xs = [box.min[0], box.max[0]];
  const zs = [box.min[2], box.max[2]];
  for (let i = 0; i < count; i++) {
    const s = solids[i];
    if (s.flags & (SOLID.PLAYER_PASS | SOLID.CLIP)) continue;
    if (s.max[1] <= box.min[1] + 0.01 || s.min[1] >= box.max[1]) continue;
    if (s.max[0] <= box.min[0] || s.min[0] >= box.max[0] || s.max[2] <= box.min[2] || s.min[2] >= box.max[2]) continue;
    for (const v of [s.min[0], s.max[0]]) if (v > box.min[0] && v < box.max[0]) xs.push(v);
    for (const v of [s.min[2], s.max[2]]) if (v > box.min[2] && v < box.max[2]) zs.push(v);
  }
  const uniq = (list) => [...new Set(list)].sort((a, b) => a - b);
  const ux = uniq(xs);
  const uz = uniq(zs);
  const out = [];
  for (let a = 0; a + 1 < ux.length; a++) {
    for (let c = 0; c + 1 < uz.length; c++) {
      const cell = { min: [ux[a], box.min[1], uz[c]], max: [ux[a + 1], box.max[1], uz[c + 1]] };
      cell.max[1] = clipCeiling(solids, count, cell);
      if (cell.max[1] - cell.min[1] >= 0.05 && cell.max[0] - cell.min[0] > 0.001 && cell.max[2] - cell.min[2] > 0.001) out.push(cell);
    }
  }
  return out;
}

/**
 * Top of a prop clip box: its own top, or the bottom of the lowest authored solid that overlaps it
 * (at its own bottom when that solid already reaches into the clip from below: no room for one).
 * Movement-blocking solids only; trims and clips do not count.
 */
function clipCeiling(solids, count, box) {
  let top = box.max[1];
  for (let i = 0; i < count; i++) {
    const s = solids[i];
    if (s.flags & (SOLID.PLAYER_PASS | SOLID.CLIP)) continue;
    if (s.max[1] <= box.min[1] + 0.01 || s.min[1] >= top) continue;
    if (s.max[0] <= box.min[0] || s.min[0] >= box.max[0] || s.max[2] <= box.min[2] || s.min[2] >= box.max[2]) continue;
    top = s.min[1] > box.min[1] ? s.min[1] : box.min[1];
  }
  return top;
}

export class MapBuilder {
  /**
   * @param {{id: string, name: string, blurb?: string}} info
   */
  constructor(info) {
    this.id = info.id;
    this.name = info.name;
    this.blurb = info.blurb || '';
    /** @type {Solid[]} */
    this._solids = [];
    this._props = [];
    this._decals = [];
    this._lights = [];
    this._spawns = { alpha: [], bravo: [], ffa: [] };
    this._zones = [];
    this._sites = [];
    this._hardpoints = [];
    this._openings = [];
    this._ramps = [];
    this._cables = [];
    /** Visual cylinders (wheels, tanks). Not collision; the client meshes them. */
    this._rounds = [];
    /** Indices into _solids of the trims that also stop the eye (trim(..., {sight: true})). */
    this._sightTrims = [];
    this._cinematic = [];
    this._bounds = /** @type {{min: [number, number, number], max: [number, number, number]}|null} */ (null);
    this._minimap = null;
    /** @type {{y:number, min: [number, number], max: [number, number]}|null} */
    this._water = null;
    this._lighting = { ...DEFAULT_LIGHTING, grade: { ...DEFAULT_LIGHTING.grade } };
    /** @type {{mode:'x'|'z'|'point', cx:number, cz:number, swapTeams:boolean}|null} */
    this._mirror = null;
    /** @type {{x: Array<[number, number]>, z: Array<[number, number]>}|null} seams of stretch() */
    this._stretch = null;
    /** True while emitting geometry from coordinates that are already stretched (bounds-derived). */
    this._raw = false;
    this._finished = false;
  }

  // ------------------------------------------------------------ stretch ----
  /**
   * Open the map up along seam lines without moving anything by hand: every
   * coordinate beyond x = +a moves +gap in x, beyond x = -a moves -gap (same
   * for z). Boxes that straddle a seam (ground, long walls, roofs, slabs)
   * stretch across the new space; props, lights, spawns, decals, cables and
   * openings move whole, so nothing changes size or shape. Symmetric about the
   * origin, so a mirrored map stays fair. Stairs and ramps must not cross a
   * seam (they would tear); the builder throws when one does. Applied after
   * mirror(), to final world coordinates. Call it before bounds() and any geometry.
   * @param {{x?: ReadonlyArray<readonly [number, number]>, z?: ReadonlyArray<readonly [number, number]>}} spec [seam distance a > 0, gap >= 0] pairs
   */
  stretch(spec) {
    if (this._bounds || this._solids.length || this._props.length || this._spawns.alpha.length) {
      throw new Error('MapBuilder.stretch: call it before bounds() and any geometry');
    }
    const norm = (list, axis) => (list || []).map(([a, g]) => {
      if (!(a > 0) || !(g >= 0)) throw new Error(`MapBuilder.stretch: bad ${axis} seam [${a}, ${g}]`);
      return /** @type {[number, number]} */ ([a, g]);
    }).sort((p, q) => p[0] - q[0]);
    this._stretch = { x: norm(spec.x, 'x'), z: norm(spec.z, 'z') };
    return this;
  }

  /**
   * Run `fn` with its coordinates taken as world coordinates (already stretched); mirroring still
   * applies. For the few things that must fill a seam's new space, such as a rail along a gallery.
   * @param {(b: MapBuilder) => void} fn
   */
  world(fn) {
    const raw = this._raw;
    this._raw = true;
    try {
      fn(this);
    } finally {
      this._raw = raw;
    }
    return this;
  }

  /** Stretch one world coordinate along `axis` ('x' | 'z'). */
  _st(v, axis) {
    const s = this._stretch;
    if (!s || this._raw) return v;
    return stretchCoord(s[axis], v);
  }

  /**
   * Throw when the world-space rectangle (after mirroring, before stretching)
   * straddles a seam: used by stairs and ramps, which cannot be stretched.
   */
  _assertNoSeam(x0, x1, z0, z1, what) {
    const s = this._stretch;
    if (!s || this._raw) return;
    const lo = (p, q) => Math.min(p, q);
    const hi = (p, q) => Math.max(p, q);
    for (const [a] of s.x) {
      for (const at of [a, -a]) if (lo(x0, x1) < at - 1e-6 && hi(x0, x1) > at + 1e-6) throw new Error(`MapBuilder.stretch: ${what} crosses the seam x = ${at}`);
    }
    for (const [a] of s.z) {
      for (const at of [a, -a]) if (lo(z0, z1) < at - 1e-6 && hi(z0, z1) > at + 1e-6) throw new Error(`MapBuilder.stretch: ${what} crosses the seam z = ${at}`);
    }
  }

  /** True while the second (mirrored) pass of mirror() is running. */
  get isMirrored() {
    return this._mirror !== null;
  }

  // ------------------------------------------------- mirror transforms ----
  _fx() {
    const m = this._mirror;
    return !!m && (m.mode === 'x' || m.mode === 'point');
  }
  _fz() {
    const m = this._mirror;
    return !!m && (m.mode === 'z' || m.mode === 'point');
  }
  /** Mirror only (no stretch): where an authored x lands before the seams act. */
  _mx(x) {
    return this._fx() ? 2 * this._mirror.cx - x : x;
  }
  _mz(z) {
    return this._fz() ? 2 * this._mirror.cz - z : z;
  }
  _tx(x) {
    return this._st(this._mx(x), 'x');
  }
  _tz(z) {
    return this._st(this._mz(z), 'z');
  }
  _tyaw(yaw) {
    const m = this._mirror;
    if (!m) return yaw;
    if (m.mode === 'point') return wrapAngle(yaw + Math.PI);
    if (m.mode === 'x') return wrapAngle(-yaw);
    return wrapAngle(Math.PI - yaw);
  }
  _tdir(dir) {
    if (this._fx() && dir[1] === 'x') return (dir[0] === '+' ? '-' : '+') + 'x';
    if (this._fz() && dir[1] === 'z') return (dir[0] === '+' ? '-' : '+') + 'z';
    return dir;
  }
  _tvec(v) {
    return [this._fx() ? -v[0] : v[0], v[1], this._fz() ? -v[2] : v[2]];
  }
  _tpos(p) {
    return [r3(this._tx(p[0])), r3(p[1]), r3(this._tz(p[2]))];
  }
  /**
   * @param {number[]} min @param {number[]} max
   * @returns {{min: Vec3Tuple, max: Vec3Tuple}}
   */
  _tbox(min, max) {
    const ax = this._tx(min[0]);
    const bxx = this._tx(max[0]);
    const az = this._tz(min[2]);
    const bz = this._tz(max[2]);
    return {
      min: [r3(Math.min(ax, bxx)), r3(Math.min(min[1], max[1])), r3(Math.min(az, bz))],
      max: [r3(Math.max(ax, bxx)), r3(Math.max(min[1], max[1])), r3(Math.max(az, bz))],
    };
  }

  /**
   * Run `fn` twice: once as written and once mirrored, so one half of a
   * symmetric map is authored once. Inside the mirrored pass every position,
   * box, yaw, direction and normal is reflected and alpha/bravo spawns swap.
   *   'point' = 180 degree rotation about (cx, cz): exact for every prop. Prefer it.
   *   'x'     = reflect across the plane x = cx;  'z' = reflect across z = cz.
   *             Axis mirrors keep a prop's front by reflecting its yaw, which is
   *             only exact for props that are symmetric left-to-right.
   * @param {'x'|'z'|'point'} mode
   * @param {(b: MapBuilder, mirrored: boolean) => void} fn
   * @param {{cx?: number, cz?: number, swapTeams?: boolean}} [opts]
   */
  mirror(mode, fn, opts = {}) {
    if (this._mirror) throw new Error('MapBuilder.mirror: nesting is not supported');
    if (mode !== 'x' && mode !== 'z' && mode !== 'point') throw new Error(`MapBuilder.mirror: bad mode ${mode}`);
    fn(this, false);
    this._mirror = { mode, cx: opts.cx || 0, cz: opts.cz || 0, swapTeams: opts.swapTeams !== false };
    try {
      fn(this, true);
    } finally {
      this._mirror = null;
    }
    return this;
  }

  // -------------------------------------------------------- primitives ----
  /**
   * Add one solid box.
   * @param {number[]} min [x, y, z]
   * @param {number[]} max [x, y, z]
   * @param {string} surface surface id
   * @param {{tint?: number, flags?: number, kind?: string, pen?: number, bevel?: number}} [opts]
   *   tint: palette index 0..15 or 0xRRGGBB; pen: fixed penetration cost (default -1 = from surface and thickness);
   *   bevel: metres the drawn edges are rounded off (a cut block; collision stays the box)
   * @returns {number} solid index
   */
  box(min, max, surface, opts = {}) {
    if (!isSurfaceId(surface)) throw new Error(`MapBuilder.box: unknown surface "${surface}"`);
    const kind = /** @type {SolidKind} */ (opts.kind || 'block');
    if (!SOLID_KINDS.includes(kind)) throw new Error(`MapBuilder.box: unknown kind "${kind}"`);
    const b = this._tbox(min, max);
    for (let i = 0; i < 3; i++) {
      if (!(b.max[i] - b.min[i] > 0.001)) throw new Error(`MapBuilder.box: degenerate box ${JSON.stringify(min)} .. ${JSON.stringify(max)}`);
    }
    this._solids.push({
      min: b.min,
      max: b.max,
      surface,
      surfaceIndex: surfaceIndex(surface),
      tint: resolveTint(surface, opts.tint),
      flags: opts.flags || 0,
      pen: opts.pen !== undefined ? opts.pen : -1,
      kind,
      prop: -1,
      ...(opts.bevel > 0 ? { bevel: opts.bevel } : {}),
    });
    return this._solids.length - 1;
  }

  /** Invisible wall: blocks players and grenades, not bullets or sight. */
  barrier(min, max) {
    return this.box(min, max, 'concrete', { flags: SOLID.NO_RENDER | SOLID.BULLET_PASS | SOLID.NO_DECAL, kind: 'barrier' });
  }

  /**
   * Player clip: an invisible box only the movement of players and bots collides with (grenades,
   * bullets, sight, bodies and the camera pass it). Keeps players off wall tops and out of windows.
   */
  clip(min, max) {
    return this.box(min, max, 'concrete', { flags: SOLID.NO_RENDER | SOLID.BULLET_PASS | SOLID.NO_DECAL | SOLID.CLIP, kind: 'barrier' });
  }

  /**
   * Register a hand-carved hole (a carve() void + clip, never a wall opening) in MapDef.openings,
   * so the client trim draws the same frame and bars round it that wall windows get. `at` is the
   * hole centre [x, y, z]; axis is the axis the wall runs along. Default frame: 'city_concrete',
   * or CLIPPED_OPENING_FRAME when clip (as wall()); an explicit frame always wins.
   */
  opening({ at, axis, width, sill, head, thickness, surface, frame, clip = false, kind = 'window' }) {
    this._openings.push({
      kind,
      axis,
      x: r3(this._tx(at[0])),
      y: r3(at[1]),
      z: r3(this._tz(at[2])),
      width,
      height: r3(head - sill),
      thickness,
      surface,
      frame: frame !== undefined ? frame : clip ? CLIPPED_OPENING_FRAME : 'city_concrete',
      clip: !!clip,
    });
    return this;
  }

  /**
   * Decorative detail: drawn, but neither players nor bullets collide with it.
   * `sight: true` for a trim a player cannot see through (a canopy, a sheet, a load under a
   * tarp): finish() then adds a sight blocker of the same box (MapDef.sightBlockers), which
   * stops the eye of a bot and nothing else.
   * @param {{tint?: number, sight?: boolean}} [opts]
   */
  trim(min, max, surface, opts = {}) {
    const i = this.box(min, max, surface, { ...opts, flags: SOLID.PLAYER_PASS | SOLID.BULLET_PASS, kind: 'trim' });
    if (opts.sight) this._sightTrims.push(i);
    return i;
  }

  /**
   * Visual cylinder from `a` to `b`. Not collision: the client meshes it into
   * the surface batch. `segs` is the quad count around the visible arc (4..24).
   * `omit` radians, centred on world down, are left open (0 = a full tube).
   * `caps` defaults on for a full tube and off when a wedge is omitted.
   * Endpoints only — the ring is built on the client, so this stays deterministic.
   * @param {number[]} a @param {number[]} b @param {number} radius
   * @param {string} surface
   * @param {{tint?: number, segs?: number, caps?: boolean, omit?: number}} [opts]
   */
  cylinder(a, b, radius, surface, opts = {}) {
    if (!isSurfaceId(surface)) throw new Error(`MapBuilder.cylinder: unknown surface "${surface}"`);
    if (!(radius > 0)) throw new Error('MapBuilder.cylinder: radius must be positive');
    const segs = Math.max(4, Math.min(24, opts.segs || 8));
    const omit = opts.omit > 0 ? opts.omit : 0;
    this._rounds.push({
      a: this._tpos(a),
      b: this._tpos(b),
      radius,
      surface,
      tint: resolveTint(surface, opts.tint),
      segs,
      caps: opts.caps !== undefined ? !!opts.caps : omit <= 0,
      omit,
    });
    return this;
  }

  /**
   * Horizontal slab whose TOP face is at `y` (something to stand on).
   * @param {number[]} min [x, z] @param {number[]} max [x, z] @param {number} y
   * @param {string} surface
   * @param {{thickness?: number, tint?: number, hole?: {min:number[], max:number[]}}} [opts] thickness default 0.3
   */
  floor(min, max, y, surface, opts = {}) {
    const t = opts.thickness !== undefined ? opts.thickness : 0.3;
    this._slab(min, max, y - t, y, surface, opts.tint, 'floor', opts.hole || null);
    return this;
  }

  /**
   * Horizontal slab whose BOTTOM face is at `y` (a ceiling / roof).
   * @param {{thickness?: number, tint?: number, hole?: {min:number[], max:number[]}}} [opts] thickness default 0.25
   */
  roof(min, max, y, surface, opts = {}) {
    const t = opts.thickness !== undefined ? opts.thickness : 0.25;
    this._slab(min, max, y, y + t, surface, opts.tint, 'roof', opts.hole || null);
    return this;
  }

  _slab(min, max, y0, y1, surface, tint, kind, hole) {
    const [x0, z0] = min;
    const [x1, z1] = max;
    const o = { tint, kind };
    if (!hole) {
      this.box([x0, y0, z0], [x1, y1, z1], surface, o);
      return;
    }
    const hx0 = Math.max(x0, hole.min[0]);
    const hz0 = Math.max(z0, hole.min[1]);
    const hx1 = Math.min(x1, hole.max[0]);
    const hz1 = Math.min(z1, hole.max[1]);
    if (hx0 - x0 > 0.001) this.box([x0, y0, z0], [hx0, y1, z1], surface, o);
    if (x1 - hx1 > 0.001) this.box([hx1, y0, z0], [x1, y1, z1], surface, o);
    if (hz0 - z0 > 0.001) this.box([hx0, y0, z0], [hx1, y1, hz0], surface, o);
    if (z1 - hz1 > 0.001) this.box([hx0, y0, hz1], [hx1, y1, z1], surface, o);
  }

  /**
   * Ground slab under the whole map: from 1 m below bounds.min.y up to `y`,
   * extending 2 m past the bounds on every side. Requires bounds().
   * @param {string} surface @param {{y?: number, tint?: number}} [opts]
   */
  ground(surface, opts = {}) {
    const b = this._needBounds('ground');
    const y = opts.y !== undefined ? opts.y : 0;
    const save = this._mirror;
    const raw = this._raw;
    this._mirror = null;
    this._raw = true; // the bounds are stretched already
    try {
      this.box([b.min[0] - 2, b.min[1] - 1, b.min[2] - 2], [b.max[0] + 2, y, b.max[2] + 2], surface, { tint: opts.tint, kind: 'floor' });
    } finally {
      this._mirror = save;
      this._raw = raw;
    }
    return this;
  }

  /**
   * Axis-aligned wall between two [x, z] points, centred on that line, with
   * rectangular openings.
   * @param {number[]} from [x, z] @param {number[]} to [x, z] (must share x or z)
   * @param {Object} [opts]
   * @param {number} [opts.y] base height, default 0
   * @param {number} [opts.height] default 3
   * @param {number} [opts.thickness] default 0.2
   * @param {string} [opts.surface] default 'concrete'
   * @param {number} [opts.tint]
   * @param {number} [opts.pen] fixed penetration cost override
   * @param {Array<{at:number, width:number, sill?:number, head?:number, kind?:'door'|'window', frame?:string, clip?:boolean}>} [opts.openings]
   *   at = distance from `from` to the CENTRE of the opening; sill / head = bottom / top of the hole above the wall base
   *   (defaults: door sill 0 head 2.1; window head = sill + 1.1); frame = frame surface id ('' for none, default 'wood_planks', or 'metal_plate' for a clip opening's barred grille);
   *   clip: fill the hole with a player clip (shots pass, players do not)
   * @param {number} [opts.topClip] a player clip this tall over the whole top of the wall (nobody walks along it)
   */
  wall(from, to, opts = {}) {
    return buildWall(this, from, to, opts);
  }

  /**
   * Four walls (+ optional floor and ceiling) around the rectangle min..max.
   * Outer wall faces lie exactly on the rectangle. Sides: n = -Z edge,
   * s = +Z edge, w = -X edge, e = +X edge. Opening `at` is measured from the
   * WEST end for n / s walls and from the NORTH end for w / e walls, along
   * the outer rectangle.
   * @param {number[]} min [x, z] @param {number[]} max [x, z]
   * @param {Object} [opts]
   * @param {number} [opts.y] base, default 0
   * @param {number} [opts.height] wall height, default 3
   * @param {number} [opts.thickness] default 0.2
   * @param {string} [opts.wall] wall surface, default 'plaster'
   * @param {number} [opts.wallTint]
   * @param {string} [opts.sides] which walls to build, default 'nsew'
   * @param {string|null} [opts.floor] floor surface: a thin raised slab from y to y + floorThickness (default none)
   * @param {number} [opts.floorTint]
   * @param {number} [opts.floorThickness] default 0.08
   * @param {string|null} [opts.ceiling] ceiling surface: slab from y + height up (default none)
   * @param {number} [opts.ceilingTint]
   * @param {number} [opts.ceilingThickness] default 0.2
   * @param {{min:number[], max:number[]}} [opts.floorHole] [x,z] rectangle left open in the floor
   * @param {{min:number[], max:number[]}} [opts.ceilingHole]
   * @param {{n?:any[], s?:any[], w?:any[], e?:any[]}} [opts.openings] per-side opening lists (see wall())
   * @returns {{floorY: number, topY: number}} walkable floor height and the top of the ceiling slab
   */
  room(min, max, opts = {}) {
    return buildRoom(this, min, max, opts);
  }

  /**
   * Multi-storey building: stacked rooms sharing slabs, flat roof, parapet.
   * Storey i stands on height y + i * storeyHeight (storey 0 on y + floorLift
   * when it has a floor). Connect storeys with stairs() through `stairHole`.
   * @param {number[]} min [x, z] @param {number[]} max [x, z]
   * @param {Object} [opts]
   * @param {number} [opts.y] default 0
   * @param {number} [opts.storeys] default 2
   * @param {number} [opts.storeyHeight] floor-to-floor, default 3.2
   * @param {number} [opts.thickness] wall thickness, default 0.25
   * @param {string} [opts.wall] default 'plaster'
   * @param {number} [opts.wallTint]
   * @param {string|null} [opts.floor] ground floor surface, default 'concrete' (null = bare ground)
   * @param {number} [opts.floorTint]
   * @param {number} [opts.floorLift] ground floor slab thickness, default 0.08
   * @param {string} [opts.slab] intermediate floor slab surface, default 'concrete'
   * @param {number} [opts.slabTint]
   * @param {number} [opts.slabThickness] default 0.25
   * @param {string} [opts.roof] roof slab surface, default = slab
   * @param {number} [opts.roofTint]
   * @param {number} [opts.parapet] parapet height on the roof, default 0.9 (0 = none)
   * @param {{min:number[], max:number[]}} [opts.stairHole] opening left in every intermediate slab
   * @param {{min:number[], max:number[]}} [opts.roofHole] opening left in the roof slab (roof access)
   * @param {Array<{n?:any[], s?:any[], w?:any[], e?:any[]}>} [opts.openings] one entry per storey
   * @returns {{floors: number[], roofY: number}} walkable height of each storey and of the roof
   */
  building(min, max, opts = {}) {
    return buildBuilding(this, min, max, opts);
  }

  /**
   * Straight flight of steps.
   * @param {Object} opts
   * @param {number[]} opts.at [x, y, z] centre of the BOTTOM edge (where you step on)
   * @param {'+x'|'-x'|'+z'|'-z'} opts.dir direction of travel going UP
   * @param {number} opts.rise total height
   * @param {number} opts.run total horizontal length
   * @param {number} [opts.width] default 1.2
   * @param {number} [opts.steps] default ceil(rise / 0.2)
   * @param {string} [opts.surface] default 'concrete'
   * @param {number} [opts.tint]
   * @param {boolean} [opts.fill] true (default): solid underneath; false: open treads you can walk under
   * @returns {{topY: number, top: number[]}} height reached and the [x, z] centre of the top edge
   */
  stairs(opts) {
    return this._steps(opts, false);
  }

  /**
   * Smooth-looking ramp: collision is hidden fine steps (<= 0.12 m), the
   * environment draws a wedge from the RampVisual record. Same options as stairs().
   */
  ramp(opts) {
    return this._steps(opts, true);
  }

  _steps(opts, isRamp) {
    return buildSteps(this, opts, isRamp);
  }

  // -------------------------------------------------- props and dressing ---
  /**
   * Place a catalogue prop.
   * @param {string} type prop id (shared/props.js)
   * @param {number} x @param {number} y height of its base @param {number} z
   * @param {number} [yawDeg] default 0; colliding props: multiples of 90 only
   * @param {{variant?: string, text?: string, light?: boolean}} [opts]
   *   variant default: a deterministic pick from PropDef.variants based on position;
   *   light: false suppresses the automatic LightDef of props that carry one
   * @returns {number} prop instance index
   */
  prop(type, x, y, z, yawDeg = 0, opts = {}) {
    const def = PROPS[type];
    if (!def) throw new Error(`MapBuilder.prop: unknown prop "${type}"`);
    const px = r3(this._tx(x));
    const pz = r3(this._tz(z));
    let yaw = this._tyaw(yawDeg * DEG2RAD);
    if (def.collide || !def.anyYaw) {
      const q = yawToQuarter(yaw);
      if (q === null) throw new Error(`MapBuilder.prop: "${type}" only rotates in 90 degree steps (got ${yawDeg})`);
      yaw = q * (Math.PI / 2);
    }
    const seed = hash2(hash2(def.index + 1, Math.round(px * 100)), hash2(Math.round(pz * 100), Math.round(y * 100)));
    let variant = opts.variant;
    if (variant === undefined) variant = def.variants[seed % def.variants.length];
    else if (!def.variants.includes(variant)) throw new Error(`MapBuilder.prop: "${type}" has no variant "${variant}" (${def.variants.join(', ')})`);
    this._props.push({ type, x: px, y: r3(y), z: pz, yaw, variant, text: opts.text || '', seed });
    if (def.light && opts.light !== false) {
      const q = yawToQuarter(yaw) || 0;
      const o = def.light.offset;
      const rx = q === 0 ? o[0] : q === 1 ? o[2] : q === 2 ? -o[0] : -o[2];
      const rz = q === 0 ? o[2] : q === 1 ? -o[0] : q === 2 ? -o[2] : o[0];
      this._lights.push({
        kind: 'point',
        pos: [r3(px + rx), r3(y + o[1]), r3(pz + rz)],
        color: def.light.color,
        intensity: def.light.intensity,
        range: def.light.range,
        dir: [0, -1, 0],
        angle: 0,
        flicker: def.light.flicker,
        fixture: 'fire',
      });
    }
    return this._props.length - 1;
  }

  /**
   * Static decal lying on a surface.
   * @param {string} kind one of DECAL_KINDS
   * @param {number[]} pos [x, y, z] on the surface
   * @param {{normal?: number[], size?: number[], rot?: number, color?: number, text?: string, opacity?: number}} [opts]
   *   normal default [0,1,0] (ground); size [w, h] default [1,1]; rot in DEGREES about the normal.
   *   In-plane basis (the Decal typedef pins it): v (height) = +Y on walls, -Z (north) on floors
   *   and ceilings; u (width) = cross(v, normal), so lettering reads left to right when seen from
   *   the side the normal points to; rot turns counter-clockwise seen from that side.
   */
  decal(kind, pos, opts = {}) {
    if (!DECAL_KINDS.includes(kind)) throw new Error(`MapBuilder.decal: unknown kind "${kind}"`);
    const authored = opts.normal || [0, 1, 0];
    const normal = this._tvec(authored);
    let rot = (opts.rot || 0) * DEG2RAD;
    if (Math.abs(normal[1]) > 0.5) {
      rot = this._tyaw(rot);
    } else if (this._mirror) {
      // A wall: reflect the tilt like the ground rule's letter axis (v' = M v, u' = -M u):
      // rot' = -rot for an axis mirror, unchanged for the point turn (CRITIQUE 3.18 residual).
      if (this._mirror.mode !== 'point') rot = -rot;
    }
    const p = this._tpos(pos);
    this._decals.push({
      kind,
      pos: p,
      normal,
      size: (opts.size || [1, 1]).slice(0, 2),
      rot,
      color: opts.color !== undefined ? opts.color : -1,
      text: opts.text || '',
      opacity: opts.opacity !== undefined ? opts.opacity : 1,
      seed: hash2(hash2(Math.round(p[0] * 100), Math.round(p[2] * 100)), this._decals.length + 1),
    });
    return this;
  }

  /**
   * Static fill light (never casts shadows). At most MAP_MAX_LIGHTS per map.
   * @param {number[]} pos [x, y, z]
   * @param {{kind?: 'point'|'spot', color?: number, intensity?: number, range?: number, dir?: number[], angle?: number, flicker?: number, fixture?: string}} [opts]
   *   defaults: point, 0xffe2b8, intensity 40, range 10, dir straight down, angle 0.7 rad, flicker 0, fixture 'bulb'
   */
  light(pos, opts = {}) {
    const fixture = opts.fixture || 'bulb';
    if (!FIXTURES.includes(fixture)) throw new Error(`MapBuilder.light: unknown fixture "${fixture}"`);
    this._lights.push({
      kind: opts.kind === 'spot' ? 'spot' : 'point',
      pos: this._tpos(pos),
      color: opts.color !== undefined ? opts.color : 0xffe2b8,
      intensity: opts.intensity !== undefined ? opts.intensity : 40,
      range: opts.range !== undefined ? opts.range : 10,
      dir: normalize3(this._tvec(opts.dir || [0, -1, 0])),
      angle: opts.angle !== undefined ? opts.angle : 0.7,
      flicker: opts.flicker || 0,
      fixture,
    });
    return this;
  }

  /** Hanging cable between two [x, y, z] points (visual only). */
  cable(a, b, opts = {}) {
    this._cables.push({ a: this._tpos(a), b: this._tpos(b), sag: opts.sag !== undefined ? opts.sag : 0.5, thickness: opts.thickness || 0.03 });
    return this;
  }

  /** Water plane at height y over the [x, z] rectangle (visual only; block access with solids / barriers). */
  water(y, min, max) {
    const x0 = this._st(min[0], 'x');
    const x1 = this._st(max[0], 'x');
    const z0 = this._st(min[1], 'z');
    const z1 = this._st(max[1], 'z');
    this._water = { y, min: [Math.min(x0, x1), Math.min(z0, z1)], max: [Math.max(x0, x1), Math.max(z0, z1)] };
    return this;
  }

  // ------------------------------------------------------------ gameplay ---
  /**
   * @param {'alpha'|'bravo'|'ffa'} team
   * @param {number} x @param {number} y feet height @param {number} z
   * @param {number} [yawDeg] facing, default 0 (north, -Z)
   * @param {{ffa?: boolean}} [opts] ffa: true also registers a team spawn as an FFA spawn
   */
  spawn(team, x, y, z, yawDeg = 0, opts = {}) {
    if (team !== 'alpha' && team !== 'bravo' && team !== 'ffa') throw new Error(`MapBuilder.spawn: bad team "${team}"`);
    let t = team;
    if (this._mirror && this._mirror.swapTeams && t !== 'ffa') t = t === 'alpha' ? 'bravo' : 'alpha';
    const s = { x: r3(this._tx(x)), y: r3(y), z: r3(this._tz(z)), yaw: this._tyaw(yawDeg * DEG2RAD) };
    this._spawns[t].push(s);
    if (opts.ffa && t !== 'ffa') this._spawns.ffa.push({ ...s });
    return this;
  }

  /**
   * Named area for HUD callouts and the minimap.
   * @param {string} id unique @param {string} name display name @param {number[]} min [x, z] @param {number[]} max [x, z]
   */
  zone(id, name, min, max) {
    const ax = this._tx(min[0]);
    const bxx = this._tx(max[0]);
    const az = this._tz(min[1]);
    const bz = this._tz(max[1]);
    this._zones.push({ id, name, min: [r3(Math.min(ax, bxx)), r3(Math.min(az, bz))], max: [r3(Math.max(ax, bxx)), r3(Math.max(az, bz))] });
    return this;
  }

  /**
   * The map's objective area: Demolition's plant site and Stronghold's hold (6.10, 6.11). A named
   * rectangle like a zone, and the one area the mode rules talk about.
   * @param {string} id unique @param {string} name display name @param {number[]} min [x, z] @param {number[]} max [x, z]
   */
  site(id, name, min, max) {
    const ax = this._tx(min[0]);
    const bxx = this._tx(max[0]);
    const az = this._tz(min[1]);
    const bz = this._tz(max[1]);
    this._sites.push({ id, name, min: [r3(Math.min(ax, bxx)), r3(Math.min(az, bz))], max: [r3(Math.max(ax, bxx)), r3(Math.max(az, bz))] });
    return this;
  }

  /**
   * A site that is one of the map's zones: its area is the zone's, so the two can never drift
   * apart. A map's site is always a zone of that map. `opts.inset` (metres, default 0) shaves
   * that much off every side of the zone rect - a site-sized plant area inside the zone -
   * applied to the stored (already mirrored) rect, so it is mirror-invariant; with no inset
   * the site is the zone rect exactly.
   * @param {string} zoneId
   * @param {{inset?: number}} [opts] inset default 0 (the whole zone)
   */
  siteOf(zoneId, opts = {}) {
    const z = this._zones.find((q) => q.id === zoneId);
    if (!z) throw new Error('siteOf: no zone ' + zoneId);
    const inset = opts.inset !== undefined ? opts.inset : 0;
    if (!Number.isFinite(inset) || inset < 0) throw new Error(`siteOf: bad inset ${inset} for zone ${zoneId}`);
    const min = [r3(z.min[0] + inset), r3(z.min[1] + inset)];
    const max = [r3(z.max[0] - inset), r3(z.max[1] - inset)];
    if (!(max[0] > min[0] && max[1] > min[1])) throw new Error(`siteOf: inset ${inset} collapses zone ${zoneId}`);
    this._sites.push({ id: z.id, name: z.name, min, max });
    return this;
  }

  /**
   * A Stronghold hardpoint that is one of the map's zones (6.11): its area is the zone's, so the
   * two can never drift apart. A shipped map declares 3-4, spread over its contested ground; the
   * active hill rotates through them. sites[0]/sites[1] stay Demolition's two sites (6.10).
   * @param {string} zoneId
   */
  hardpointOf(zoneId) {
    const z = this._zones.find((q) => q.id === zoneId);
    if (!z) throw new Error('hardpointOf: no zone ' + zoneId);
    this._hardpoints.push({ id: z.id, name: z.name, min: [z.min[0], z.min[1]], max: [z.max[0], z.max[1]] });
    return this;
  }

  /**
   * The sealed playable volume. Every face of this box must end up covered by
   * player-blocking solids (see seal() / perimeter()), and nothing a player
   * can reach may lie outside it.
   * @param {number[]} min [x, y, z] @param {number[]} max [x, y, z]
   */
  bounds(min, max) {
    // stored stretched: everything derived from the bounds (ground, seal, perimeter) is already in place
    this._bounds = {
      min: /** @type {Vec3Tuple} */ ([r3(this._st(min[0], 'x')), min[1], r3(this._st(min[2], 'z'))]),
      max: /** @type {Vec3Tuple} */ ([r3(this._st(max[0], 'x')), max[1], r3(this._st(max[2], 'z'))]),
    };
    return this;
  }

  /**
   * Invisible shell just outside all four sides and the top of the bounds, so
   * the map is sealed whatever the visible geometry does. The floor is the
   * author's job (ground()).
   */
  seal() {
    const b = this._needBounds('seal');
    const t = 1;
    const [x0, y0, z0] = b.min;
    const [x1, y1, z1] = b.max;
    const save = this._mirror;
    const raw = this._raw;
    this._mirror = null;
    this._raw = true;
    this.barrier([x0 - t, y0, z0 - t], [x1 + t, y1 + t, z0]);
    this.barrier([x0 - t, y0, z1], [x1 + t, y1 + t, z1 + t]);
    this.barrier([x0 - t, y0, z0], [x0, y1 + t, z1]);
    this.barrier([x1, y0, z0], [x1 + t, y1 + t, z1]);
    this.barrier([x0, y1, z0], [x1, y1 + t, z1]);
    this._mirror = save;
    this._raw = raw;
    return this;
  }

  /**
   * Visible boundary walls whose inner faces lie on the bounds, plus seal().
   * @param {{height?: number, thickness?: number, surface?: string, tint?: number, sides?: string, y?: number}} [opts]
   *   height default 5 (above y, default 0); thickness 0.6; sides default 'nsew'
   */
  perimeter(opts = {}) {
    const b = this._needBounds('perimeter');
    const t = opts.thickness !== undefined ? opts.thickness : 0.6;
    const y = opts.y || 0;
    const top = y + (opts.height !== undefined ? opts.height : 5);
    const surface = opts.surface || 'concrete';
    const sides = opts.sides || 'nsew';
    const o = { tint: opts.tint, kind: 'wall' };
    const [x0, y0, z0] = b.min;
    const [x1, , z1] = b.max;
    const save = this._mirror;
    const raw = this._raw;
    this._mirror = null;
    this._raw = true;
    if (sides.includes('n')) this.box([x0 - t, y0, z0 - t], [x1 + t, top, z0], surface, o);
    if (sides.includes('s')) this.box([x0 - t, y0, z1], [x1 + t, top, z1 + t], surface, o);
    if (sides.includes('w')) this.box([x0 - t, y0, z0], [x0, top, z1], surface, o);
    if (sides.includes('e')) this.box([x1, y0, z0], [x1 + t, top, z1], surface, o);
    this._mirror = save;
    this._raw = raw;
    return this.seal();
  }

  /** Merge fields into the lighting preset (see LightingPreset; unspecified fields keep DEFAULT_LIGHTING). */
  lighting(preset) {
    const grade = { ...this._lighting.grade, ...(preset.grade || {}) };
    this._lighting = { ...this._lighting, ...preset, grade };
    return this;
  }

  /** Minimap extents; defaults to the bounds. */
  minimap(minX, minZ, maxX, maxZ) {
    this._minimap = { minX: this._st(minX, 'x'), minZ: this._st(minZ, 'z'), maxX: this._st(maxX, 'x'), maxZ: this._st(maxZ, 'z') };
    return this;
  }

  /**
   * Camera keys for the menu backdrop / loading fly-through.
   * @param {Array<{pos: number[], look: number[]}>} shots at least 2
   */
  cinematic(shots) {
    const at = (p) => [r3(this._st(p[0], 'x')), p[1], r3(this._st(p[2], 'z'))];
    this._cinematic = shots.map((s) => ({ pos: at(s.pos), look: at(s.look) }));
    return this;
  }

  _needBounds(who) {
    if (!this._bounds) throw new Error(`MapBuilder.${who}: call bounds() first`);
    return this._bounds;
  }

  // -------------------------------------------------------------- finish ---
  /**
   * Validate and return the MapDef. Prop collision boxes are appended to
   * `solids` (flags PROP | NO_RENDER, plus BULLET_PASS for bulletPass props and
   * NO_DECAL unless the box promises `decals`; kind 'prop'). `sightBlockers`
   * gets one box per trim marked `sight` and per sight box of each placed prop
   * (PropDef.sight); they are not solids and not part of the hash. Throws an
   * Error listing every problem when the map is invalid.
   * @param {{minTeamSpawns?: number, minFfaSpawns?: number, sealed?: boolean}} [opts] see validateMap
   * @returns {MapDef}
   */
  finish(opts = {}) {
    if (this._finished) throw new Error('MapBuilder.finish: already finished');
    const b = this._needBounds('finish');
    const solids = this._solids.slice();
    const worldSolidCount = solids.length;
    this._props.forEach((p, i) => {
      const def = PROPS[p.type];
      if (def.boxes.length === 0) return;
      const q = yawToQuarter(p.yaw) || 0;
      const boxes = [];
      for (const wb of propWorldBoxes(def, p.x, p.y, p.z, q)) {
        // A clip ends under the authored solids over it (a ceiling, a canopy over part of it): never
        // a pillar in the room above, nor a thin clip under open sky where a canopy covers only part.
        if (wb.clip) for (const cell of clipCells(solids, worldSolidCount, wb)) boxes.push({ ...wb, min: cell.min, max: cell.max });
        else boxes.push(wb);
      }
      for (const wb of boxes) {
        solids.push({
          min: /** @type {Vec3Tuple} */ (wb.min.map(r3)),
          max: /** @type {Vec3Tuple} */ (wb.max.map(r3)),
          surface: wb.surface,
          surfaceIndex: surfaceIndex(wb.surface),
          tint: resolveTint(wb.surface),
          // A player clip stops movement only: bullets, sight and decals pass it.
          flags: SOLID.PROP | SOLID.NO_RENDER | (def.bulletPass || wb.clip ? SOLID.BULLET_PASS : 0) | (wb.decals ? 0 : SOLID.NO_DECAL) | (wb.clip ? SOLID.CLIP : 0),
          pen: wb.pen,
          kind: 'prop',
          prop: i,
        });
      }
    });
    // Sight blockers: from the same trims and the same prop placements the client draws, so the
    // two can never drift apart. Never solids: nothing but an eye stops at them.
    /** @type {import('../types.js').SightBlocker[]} */
    const sightBlockers = [];
    for (const i of this._sightTrims) {
      const s = solids[i];
      sightBlockers.push({ min: /** @type {Vec3Tuple} */ (s.min.slice()), max: /** @type {Vec3Tuple} */ (s.max.slice()), prop: -1, solid: i });
    }
    this._props.forEach((p, i) => {
      const def = PROPS[p.type];
      if (def.sight.length === 0) return;
      for (const sb of propSightBoxes(def, p.x, p.y, p.z, p.yaw)) sightBlockers.push({ min: /** @type {Vec3Tuple} */ (sb.min.map(r3)), max: /** @type {Vec3Tuple} */ (sb.max.map(r3)), prop: i, solid: -1 });
    });
    const lighting = { ...this._lighting, sunDir: normalize3(this._lighting.sunDir) };
    const wl = Math.sqrt(lighting.windDir[0] * lighting.windDir[0] + lighting.windDir[1] * lighting.windDir[1]) || 1;
    lighting.windDir = [lighting.windDir[0] / wl, lighting.windDir[1] / wl];
    let cinematic = this._cinematic;
    if (cinematic.length < 2) {
      const cx = (b.min[0] + b.max[0]) / 2;
      const cz = (b.min[2] + b.max[2]) / 2;
      const h = Math.min(b.max[1] - 1, 9);
      cinematic = [
        { pos: [b.min[0] + 4, h, b.min[2] + 4], look: [cx, 1.5, cz] },
        { pos: [b.max[0] - 4, h, b.min[2] + 4], look: [cx, 1.5, cz] },
        { pos: [b.max[0] - 4, h, b.max[2] - 4], look: [cx, 1.5, cz] },
        { pos: [b.min[0] + 4, h, b.max[2] - 4], look: [cx, 1.5, cz] },
      ];
    }
    /** @type {MapDef} */
    const def = {
      id: this.id,
      name: this.name,
      blurb: this.blurb,
      bounds: { min: /** @type {Vec3Tuple} */ (b.min.slice()), max: /** @type {Vec3Tuple} */ (b.max.slice()) },
      solids,
      worldSolidCount,
      sightBlockers,
      props: this._props,
      decals: this._decals,
      lights: this._lights,
      spawns: this._spawns,
      zones: this._zones,
      sites: this._sites,
      hardpoints: this._hardpoints,
      lighting,
      minimap: this._minimap || { minX: b.min[0], minZ: b.min[2], maxX: b.max[0], maxZ: b.max[2] },
      openings: this._openings,
      ramps: this._ramps,
      cables: this._cables,
      rounds: this._rounds,
      water: this._water,
      cinematic,
      hash: 0,
    };
    def.hash = computeMapHash(def);
    const problems = validateMap(def, opts);
    if (problems.length > 0) throw new Error(`Map "${this.id}" is invalid:\n - ${problems.join('\n - ')}`);
    this._finished = true;
    return def;
  }
}
