// The prop authoring toolkit. ONE FILE PER PROP: client/src/world/props/<propId>.js
// (the id of shared/props.js). The registry finds the file through a lazy glob;
// nothing else has to be edited. A prop without a file gets a textured stand-in.
//
// ---------------------------------------------------------------- contract ----
//   export function build(kit, opts) { ... }      // required
//   export const meta = { ... };                   // optional
//
//   opts = { def, variant, text, seed, shape }
//     def      the PropDef (size, boxes, variants, desc, ...); also kit.def, kit.size = def.size
//     variant  one of def.variants;  text  the instance text ('' if none)
//     seed     uint32;  shape  0 .. meta.shapes - 1.  kit.rng is seeded from the prop id and `shape`.
//
//   meta.shapes        N geometry variations (default 1). Instances pick one by seed, so keep it
//                      small: every shape is its own set of draw calls.
//   meta.variantTint   { [variant]: 0xRRGGBB }. When present ALL variants share one model: slots
//                      created with { tinted: true } are multiplied by this colour per instance
//                      (author their geometry in white / greys). Without it build() runs once per
//                      variant and colours things itself from opts.variant.
//   meta.shading       overrides for the automatic weathering pass, see kit.shading().
//   meta.onGround      false for wall- or line-mounted props (awning, pipe_run, clothesline):
//                      no ground dirt, no ground occlusion.
//
// build() adds geometry to MATERIAL SLOTS. Every slot is one draw call per prop type, so reuse
// slots and prefer the vertex-coloured ones (any number of colours, one material):
//   kit.surface(id, { tinted?, sway?, shadow?, doubleSided? })   world surface of 13.4 with its real PBR
//                      texture at world texel density, tinted by the vertex colour. UVs are made for you.
//   kit.finish(id, { tint?, wear?, roughness?, tinted?, sway?, shadow? })   shared finish of 9.5
//                      ('paint', 'steel_worn', 'rubber', 'plastic', 'fabric', ...). Without `tint`
//                      the vertex colour is the tint (one material for all colours). 'foliage' is the
//                      alpha-tested leaf card: build it from kit.quad (0..1 UVs), { sway, shadow: false }.
//   kit.emissive(hex, intensity?)      glowing parts (lenses, embers); never shaded
//   kit.glass()                        the glass surface (transparent)
//   kit.custom(material, key)          your own THREE.Material (the environment disposes it)
// { shadow: false } for alpha cards, cloth with sway and anything tiny (CONTRACT 9.4 shadow table).
//
// Shapes (metres, prop space: origin = centre of the footprint on the ground, +Y up; static props
// run along X, vehicles along Z with the front toward -Z). Every call takes a slot first and an
// options object last: { color: 0xRRGGBB (sRGB), rot: [rx, ry, rz] radians applied X then Y then Z
// about the shape's own centre, sway: weight or (x, y, z) => weight, grain: 'x'|'y'|'z' (which
// local axis the texture's boards / ribs run along), uvShift: [u, v] metres (default random per
// part, so two planks never show the same grain), occlude: false to keep the shape out of the AO }.
//   kit.box(slot, centre, size, { bevel, faces })      bevel in metres: chamfered, soft-shaded edges.
//                                                      faces: subset of 'px nx py ny pz nz'
//   kit.span(slot, min, max, opts)                     the same from two corners
//   kit.cylinder(slot, base, radius, height, { axis, r2, segs, bevel, caps })   base = centre of the start cap
//   kit.lathe(slot, base, [[radius, y], ...], { axis, segs, crease, capTop, capBottom })
//   kit.extrude(slot, centre, [[a, b], ...], depth, { axis, crease, caps })   outline counter-clockwise;
//                      axis 'z' (default): (a, b) = (x, y);  axis 'x': (a, b) = (-z, y);  axis 'y': (a, b) = (x, -z)
//   kit.tube(slot, [[x, y, z], ...], radius, { segs, closed, caps })
//   kit.pillow(slot, centre, size, { segs, rings, power, deform })   sacks, cushions, rounded lumps
//   kit.sheet(slot, nu, nv, (u, v) => [x, y, z], { doubleSided, sway: (u, v) => weight, uv: (u, v) => [U, V] })
//                      front = du x dv. `uv` (in texture repeats) replaces the automatic metric mapping,
//                      e.g. to keep a panel inside one sheet of a corrugated or boarded texture
//   kit.quad(slot, p0, p1, p2, p3, { doubleSided, uv: [u0, v0, u1, v1] })    counter-clockwise from the front
//   kit.mesh(slot, bufferGeometry, opts)               any three.js geometry
// Transform stack for sub-assemblies: kit.push(at, rot?, scale?) ... kit.pop().
// kit.nonSolid(() => { ... }) (or { solid: false } on one shape) declares what is built inside as
// not part of the solid, see the fit rule below.
//
// DEFERRED GEOMETRY. A shape call only RECORDS the shape (with the transform and the non-solid
// state of that moment); the vertices are generated after build() has returned, one shape per
// step, so a map build can yield between them (CONTRACT 9.7: never 12 ms without yielding).
// Consequences for a builder: do not change an array or geometry after handing it to a shape;
// a slot's mesh is still empty while build() runs, so code that edits vertices goes through
// kit.defer(() => { ... }) (it runs in order with the shapes; lib/machine.js recolor() and
// marker() do this for you); and anything slow that is not a shape (painting a texture) belongs
// in `export function* prepare()`, a generator the registry runs in steps before build().
//
// Lettering and stains (drawn in the map's shared decal atlas: no draw call of their own):
//   kit.label(text | (inst) => text, { at, normal, up, height, maxWidth, color, opacity, font })
//                      stencilled FICTIONAL lettering; inst = { seed, variant, text, rng }. `color` may be
//                      a function of inst too (ink that reads on every variant's paint).
//   kit.mark(kind, { at, normal, up, size: [w, h], color, opacity })   any DECAL_KINDS entry
//                      ('rust_streak', 'grime', 'hazard_stripes', 'water_stain', 'oil_stain', ...)
//
// Colour helpers: kit.tintOf(surfaceId, paletteIndex), kit.vary(hex, amount), kit.mix(a, b, t),
// kit.scale(hex, k). Randomness: kit.rng(), kit.rng.range(a, b), .int(a, b), .pick(list), .chance(p).
//
// Automatic finishing (do not do these by hand): per-vertex ambient occlusion between your
// shapes and against the ground, dirt near the ground, sun-bleach on top faces and tone mottling
// are baked into the vertex colours after build() returns. Tune with kit.shading({ ao, radius,
// ground, groundHeight, bleach, mottle }) or meta.shading.
//
// ------------------------------------------------------------------- rules ----
// * FIT THE COLLISION (CONTRACT 9.7 step 3). For boxes with decals: true the visible faces must
//   lie within 2 cm of the collision box: propFit.js shoots a 6 x 6 grid of rays at every such
//   face and each must meet a surface within 2 cm (no recessed lids, no gaps between slats, no
//   air). Every colliding prop must keep its solid vertices within 3 cm of its boxes and fill
//   them as far as its silhouette allows. Geometry that by the catalogue does not collide (the
//   crown of a tree, a crane's girders, a canopy) or is small dressing (a mug) goes inside
//   kit.nonSolid(). A mismatch is reported: window.__unkneel.exec('environment.fit') in the app, the
//   note the viewer logs, and tests/environment-props.test.js.
// * Nothing is a plain box: bevel the edges that catch light (5 - 15 mm reads well), build boards
//   as boards, add the bolts, bands, hinges and handles a real one has.
// * Triangle budget: the whole environment has 450k triangles and Drydock alone places 444 props,
//   so a prop's budget is its triangles TIMES how often the maps use it. Per instance: small and
//   frequent props (cone, bollard, railing, crate, barrel, sack pile, bench) <= 600; furniture,
//   barriers, racks and machines <= 1 200; vehicles <= 4 000; gantry crane <= 7 000. Rarely placed
//   organic shapes may go to twice their class (the sandbag wall is 2 150, eleven instances in all).
//   Heavy hitters to keep lean: container_20 / _40 (72 on Drydock), pallet_stack (40), railing
//   (35), shelf_rack (29), barrel (36 on Sandhaven), bush (35), awning (26), sack_pile (23). Use
//   `faces` to leave out what can never be seen (undersides on the ground, backs against each
//   other, the far side of door hardware), bevel only edges that catch light, and prefer a
//   surface's own normal map to modelled ribs, boards or weave. The reference props are
//   container_20 (680 triangles, 2 slots), crate_wood_m (440, 1), barrel (460, 1), pallet (280, 1).
//   buildMap reports a map over the budget, and tests/environment-budget.test.js builds every map.
// * At most 3 slots for small props, 5 for vehicles: a repeated prop costs one draw call per slot
//   (all props together have about 90), and a prop the budget cannot instance is merged per material
//   instead. No per-frame code: animation is `sway` or kit.uniforms.time in a custom material.
// * Check your work in the viewer under the pinned stage light:
//     /dev/viewer.html?asset=prop:<id>[:<variant>]&ruler=1        (logs `PROP <id> source= tris= fit=`)
//   and for many angles in one go: node client/src/world/dev/shots.mjs --props=<id>,<id> --angles=35,215
// * Original, fictional markings only. No real brands, flags or emblems.

import * as THREE from 'three';
import { resolveTint } from '../../../../shared/materials.js';
import { MeshBuilder } from '../meshBuilder.js';
import { createRng, hashInts, hashString, hexToLinear, mixHex, scaleHex } from '../util.js';
import { boxShape, extrudeShape, gridShape, latheShape, pillowShape, tubeShape } from './lib/shapes.js';
import { shadePropSteps } from './lib/shade.js';

/** Default colours of the vertex-coloured finishes (the same values the materials module uses). */
const FINISH_COLORS = {
  gunmetal: 0x3d4045, steel_worn: 0x70747a, steel_bright: 0xc2c6ca, anodized: 0x2b2d32, polymer: 0x202123, rubber: 0x161616,
  brass: 0xb5924c, wood_stock: 0x6a4428, fabric: 0x6b6a58, webbing: 0x4a4a40, leather: 0x3a2c20, paint: 0x7a7f84, plastic: 0x3a3d40, foliage: 0x4f6a36,
};
const AXIS_ROT = {
  // Rotations that take a shape authored along +Y (cylinder, lathe) onto another axis.
  y: null,
  x: new THREE.Matrix4().makeRotationZ(-Math.PI / 2),
  z: new THREE.Matrix4().makeRotationX(Math.PI / 2),
};
const EXTRUDE_ROT = {
  // Rotations that take the extrusion axis (+Z) onto another axis.
  z: null,
  x: new THREE.Matrix4().makeRotationY(Math.PI / 2),
  y: new THREE.Matrix4().makeRotationX(-Math.PI / 2),
};
const GRAIN = { x: 0, y: 1, z: 2 };
const DEFAULT_SHADING = { ao: 0.55, radius: 0, ground: 0.3, groundHeight: 0, bleach: 0.04, mottle: 0.05 };
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _n3 = new THREE.Matrix3();
const _lin = [0, 0, 0];

function grow(array, needed) {
  if (needed <= array.length) return array;
  const next = new /** @type {any} */ (array.constructor)(Math.max(needed, array.length * 2));
  next.set(array);
  return next;
}

/**
 * @typedef {object} PropModel  what a builder produced, in prop space
 * @property {Array<{key: string, desc: object, mesh: MeshBuilder, tinted: boolean, shadow: boolean, loose: Uint8Array|null}>} parts
 *           loose: 1 per vertex declared non-solid (kit.nonSolid), or null
 * @property {Array<object>} labels   lettering templates
 * @property {Array<object>} marks    decal templates
 * @property {{min: number[], max: number[]}} bounds  of the solid geometry (cards and cloth excluded)
 * @property {number} triangles
 */

/**
 * @param {object} args
 * @param {import('../../../../shared/types.js').PropDef} args.def
 * @param {string} args.variant @param {string} args.text @param {number} args.seed @param {number} args.shape
 * @param {{time: {value: number}, windDir: {value: any}, windStrength: {value: number}}} args.uniforms
 * @param {object} [args.meta]
 * @param {boolean} [args.immediate] generate every shape as it is called instead of recording it (tests compare the two)
 */
export function createPropKit(args) {
  const { def } = args;
  /** @type {Map<string, any>} */
  const slots = new Map();
  const stack = [new THREE.Matrix4()];
  const labels = [];
  const marks = [];
  /** @type {import('./lib/shade.js').Occluder[]} */
  const occluders = [];
  let primId = 0;
  /** Depth of kit.nonSolid() blocks being built. */
  let nonSolid = 0;
  /** Recorded shapes: { fn, m: transform at record time, loose: inside kit.nonSolid() }. */
  const queue = [];
  /** True while build() runs (shapes are queued); false while the queue is generated. */
  let recording = !args.immediate;

  /** Queue `fn` with the current transform and non-solid state, or run it now when generating. */
  function defer(fn) {
    if (!recording) fn();
    else queue.push({ fn, m: current(), loose: nonSolid > 0 });
  }
  function run(cmd) {
    stack.push(cmd.m);
    if (cmd.loose) nonSolid++;
    try {
      cmd.fn();
    } finally {
      if (cmd.loose) nonSolid--;
      stack.pop();
    }
  }
  let shading = { ...DEFAULT_SHADING, ...(args.meta?.shading || {}) };
  const rng = createRng(hashInts(hashString(def.id), (args.shape || 0) + 1));
  const uvRng = createRng(hashInts(hashString(def.id), 0x51ed + (args.shape || 0)));

  function slot(key, desc, o, defaultColor) {
    const full = `${key}|${o.tinted ? 't' : ''}${o.sway ? 's' : ''}${o.shadow === false ? 'n' : ''}${o.doubleSided ? 'd' : ''}`;
    let s = slots.get(full);
    if (!s) {
      s = {
        key: full,
        desc: { ...desc, sway: !!o.sway, doubleSided: !!o.doubleSided },
        mesh: new MeshBuilder({ uv: desc.kind === 'surface' || desc.kind === 'glass' || desc.uv === true, color: 3, sway: !!o.sway }, 256),
        prim: new Int32Array(256),
        /** 1 per vertex that was declared non-solid (kit.nonSolid); null until the first one. */
        loose: null,
        tinted: !!o.tinted,
        shadow: o.shadow !== false,
        shade: desc.kind !== 'emissive' && desc.kind !== 'custom',
        tile: desc.tile || 1,
        defaultColor: o.tinted ? 0xffffff : defaultColor,
        /** For helpers that edit this slot's vertices (lib/machine.js): run with the shapes. */
        defer,
      };
      slots.set(full, s);
    }
    return s;
  }

  const current = () => stack[stack.length - 1];

  /** Open a primitive: returns the emit interface the shape generators write through. */
  function begin(s, o, local) {
    const id = ++primId;
    const mat = new THREE.Matrix4().copy(current());
    if (local) mat.multiply(local);
    const e = mat.elements;
    _n3.getNormalMatrix(mat);
    const ne = _n3.elements.slice();
    hexToLinear(o.color ?? s.defaultColor, _lin);
    const [cr, cg, cb] = _lin;
    const mesh = s.mesh;
    const tile = 1 / s.tile;
    const shift = o.uvShift || [uvRng.range(0, 8), uvRng.range(0, 8)];
    const sway = o.sway;
    const loose = nonSolid > 0 || o.solid === false;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const emit = {
      v(x, y, z, nx, ny, nz, u, v) {
        if (x < lo[0]) lo[0] = x;
        if (y < lo[1]) lo[1] = y;
        if (z < lo[2]) lo[2] = z;
        if (x > hi[0]) hi[0] = x;
        if (y > hi[1]) hi[1] = y;
        if (z > hi[2]) hi[2] = z;
        const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
        const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
        const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
        let ax = ne[0] * nx + ne[3] * ny + ne[6] * nz;
        let ay = ne[1] * nx + ne[4] * ny + ne[7] * nz;
        let az = ne[2] * nx + ne[5] * ny + ne[8] * nz;
        const l = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
        ax /= l;
        ay /= l;
        az /= l;
        const i = mesh.vertex(wx, wy, wz, ax, ay, az);
        mesh.setColor(i, cr, cg, cb);
        if (mesh.uv) mesh.setUv(i, (u + shift[0]) * tile, (v + shift[1]) * tile);
        if (mesh.sway) mesh.setSway(i, typeof sway === 'function' ? sway(wx, wy, wz) : sway || 0);
        s.prim = grow(s.prim, i + 1);
        s.prim[i] = id;
        if (loose) {
          s.loose = grow(s.loose || new Uint8Array(s.prim.length), i + 1);
          s.loose[i] = 1;
        }
        return i;
      },
      tri: (a, b, c) => mesh.tri(a, b, c),
      quad: (a, b, c, d) => mesh.quad(a, b, c, d),
      /** Close the primitive: register its oriented bounds as an occluder. */
      end() {
        if (o.occlude === false || s.desc.kind === 'emissive' || !(hi[0] >= lo[0])) return;
        const hx = Math.max((hi[0] - lo[0]) / 2, 0.002);
        const hy = Math.max((hi[1] - lo[1]) / 2, 0.002);
        const hz = Math.max((hi[2] - lo[2]) / 2, 0.002);
        const centre = new THREE.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
        // prop space -> box space = inverse(mat * translate(centre))
        const inv = new THREE.Matrix4().copy(mat).multiply(_m.makeTranslation(centre.x, centre.y, centre.z)).invert().elements;
        const world = centre.applyMatrix4(mat);
        const scale = Math.max(_v.setFromMatrixColumn(mat, 0).length(), _v.setFromMatrixColumn(mat, 1).length(), _v.setFromMatrixColumn(mat, 2).length());
        occluders.push({
          id,
          m: new Float64Array([inv[0], inv[4], inv[8], inv[12], inv[1], inv[5], inv[9], inv[13], inv[2], inv[6], inv[10], inv[14]]),
          hx,
          hy,
          hz,
          cx: world.x,
          cy: world.y,
          cz: world.z,
          radius: Math.sqrt(hx * hx + hy * hy + hz * hz) * scale,
        });
      },
    };
    return emit;
  }

  /** Local matrix of a shape: translate, then the optional rotation about its own centre, then an axis re-map. */
  function place(at, rot, axisMatrix) {
    const local = new THREE.Matrix4();
    if (rot) local.makeRotationFromEuler(_e.set(rot[0], rot[1], rot[2], 'ZYX'));
    local.setPosition(at[0], at[1], at[2]);
    if (axisMatrix) local.multiply(axisMatrix);
    return local;
  }

  function transformPoint(p) {
    return _v.set(p[0], p[1], p[2]).applyMatrix4(current()).toArray();
  }
  function transformDir(d) {
    return _v.set(d[0], d[1], d[2]).transformDirection(current()).toArray();
  }

  const kit = {
    def,
    size: def.size,
    variant: args.variant,
    text: args.text,
    seed: args.seed >>> 0,
    shape: args.shape || 0,
    rng,
    uniforms: args.uniforms,

    // ---------------------------------------------------------------- slots ----
    surface(id, o = {}) {
      return slot(`surface:${id}`, { kind: 'surface', id, tile: args.tileSize ? args.tileSize(id) : 2 }, o, resolveTint(id));
    },
    finish(id, o = {}) {
      const fixed = o.tint !== undefined && !o.tinted;
      const key = `finish:${id}:${fixed ? o.tint : 'vc'}:${o.wear ?? ''}:${o.roughness ?? ''}`;
      // Finishes are projected in object space and need no UVs, except the leaf cards of `foliage`.
      return slot(key, { kind: 'finish', id, tint: fixed ? o.tint : null, wear: o.wear, roughness: o.roughness, uv: id === 'foliage' }, o, fixed ? 0xffffff : FINISH_COLORS[id] ?? 0x808080);
    },
    emissive(hex, intensity = 2) {
      return slot(`emissive:${hex}:${intensity}`, { kind: 'emissive', color: hex, intensity }, { shadow: false }, 0xffffff);
    },
    glass(o = {}) {
      return slot('glass', { kind: 'glass', tile: args.tileSize ? args.tileSize('glass') : 2 }, { ...o, shadow: false }, resolveTint('glass'));
    },
    custom(material, key, o = {}) {
      return slot(`custom:${key}`, { kind: 'custom', material, uv: true }, o, 0xffffff);
    },

    // ----------------------------------------------------------- transforms ----
    push(at = [0, 0, 0], rot = null, scale = 1) {
      const m = new THREE.Matrix4();
      _q.setFromEuler(_e.set(rot ? rot[0] : 0, rot ? rot[1] : 0, rot ? rot[2] : 0, 'ZYX'));
      if (typeof scale === 'number') _s.set(scale, scale, scale);
      else _s.set(scale[0], scale[1], scale[2]);
      m.compose(_v.set(at[0], at[1], at[2]), _q, _s);
      stack.push(new THREE.Matrix4().multiplyMatrices(current(), m));
      return kit;
    },
    pop() {
      if (stack.length > 1) stack.pop();
      return kit;
    },
    /**
     * Everything `fn` builds is declared NOT part of the solid: the collision fit check leaves it
     * out. Only for what the catalogue says does not collide (a crane's girders, a tree's crown,
     * a stall's canopy) and for small dressing on top of a prop (a mug, a monitor). A single
     * shape can say the same with { solid: false }.
     */
    nonSolid(fn) {
      nonSolid++;
      try {
        fn();
      } finally {
        nonSolid--;
      }
      return kit;
    },
    /**
     * Run `fn` in order with the recorded shapes, when the vertices exist: for code that reads or
     * edits what earlier shapes generated (slot.mesh). Shape calls inside it generate at once.
     */
    defer(fn) {
      defer(fn);
      return kit;
    },

    // --------------------------------------------------------------- shapes ----
    box(s, centre, size, o = {}) {
      defer(() => {
        const emit = begin(s, o, place(centre, o.rot, null));
        boxShape(emit, size[0] / 2, size[1] / 2, size[2] / 2, { bevel: o.bevel, faces: o.faces, grain: o.grain ? GRAIN[o.grain] : undefined });
        emit.end();
      });
      return kit;
    },
    span(s, min, max, o = {}) {
      return kit.box(s, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], [max[0] - min[0], max[1] - min[1], max[2] - min[2]], o);
    },
    cylinder(s, base, radius, height, o = {}) {
      const r2 = o.r2 ?? radius;
      const b = Math.max(0, Math.min(o.bevel || 0, radius * 0.5, height * 0.5));
      const profile = b > 0 ? [[radius - b, 0], [radius, b], [r2, height - b], [r2 - b, height]] : [[radius, 0], [r2, height]];
      return kit.lathe(s, base, profile, { ...o, crease: o.crease ?? (b > 0 ? 60 : 35), capTop: o.caps !== 'none' && o.caps !== 'bottom', capBottom: o.caps !== 'none' && o.caps !== 'top' });
    },
    lathe(s, base, profile, o = {}) {
      defer(() => {
        const emit = begin(s, o, place(base, o.rot, AXIS_ROT[o.axis || 'y']));
        latheShape(emit, profile, { segs: o.segs, crease: o.crease, capTop: o.capTop, capBottom: o.capBottom, arc: o.arc });
        emit.end();
      });
      return kit;
    },
    extrude(s, centre, outline, depth, o = {}) {
      defer(() => {
        const emit = begin(s, o, place(centre, o.rot, EXTRUDE_ROT[o.axis || 'z']));
        extrudeShape(emit, outline, depth, { crease: o.crease, caps: o.caps });
        emit.end();
      });
      return kit;
    },
    tube(s, path, radius, o = {}) {
      defer(() => {
        const emit = begin(s, o, null);
        tubeShape(emit, path, radius, { segs: o.segs, closed: o.closed, caps: o.caps });
        emit.end();
      });
      return kit;
    },
    pillow(s, centre, size, o = {}) {
      defer(() => {
        const emit = begin(s, o, place(centre, o.rot, null));
        pillowShape(emit, size[0] / 2, size[1] / 2, size[2] / 2, { segs: o.segs, rings: o.rings, power: o.power, deform: o.deform });
        emit.end();
      });
      return kit;
    },
    sheet(s, nu, nv, fn, o = {}) {
      defer(() => {
        const weight = typeof o.sway === 'function' ? o.sway : null;
        for (const flip of o.doubleSided ? [false, true] : [false]) {
          const emit = begin(s, { ...o, sway: weight ? 0 : o.sway, occlude: o.occlude ?? false }, o.rot || o.at ? place(o.at || [0, 0, 0], o.rot, null) : null);
          const idx = gridShape(emit, nu, nv, fn, { flip });
          if (weight && s.mesh.sway) for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) s.mesh.setSway(idx[j][i], weight(i / nu, j / nv));
          if (o.uv && s.mesh.uv) {
            for (let j = 0; j <= nv; j++) {
              for (let i = 0; i <= nu; i++) {
                const t = o.uv(i / nu, j / nv);
                s.mesh.setUv(idx[j][i], t[0], t[1]);
              }
            }
          }
          emit.end();
        }
      });
      return kit;
    },
    quad(s, p0, p1, p2, p3, o = {}) {
      defer(() => {
        const uv = o.uv || [0, 0, 1, 1];
        const emit = begin(s, { ...o, uvShift: o.uvShift || [0, 0], occlude: o.occlude ?? false }, null);
        const ex = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
        const fx = [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]];
        const n = [ex[1] * fx[2] - ex[2] * fx[1], ex[2] * fx[0] - ex[0] * fx[2], ex[0] * fx[1] - ex[1] * fx[0]];
        const l = Math.hypot(n[0], n[1], n[2]) || 1;
        const k = s.tile; // quads carry explicit 0..1 UVs: undo the metre scaling
        for (const side of o.doubleSided ? [1, -1] : [1]) {
          const a = emit.v(p0[0], p0[1], p0[2], (side * n[0]) / l, (side * n[1]) / l, (side * n[2]) / l, uv[0] * k, uv[1] * k);
          const b = emit.v(p1[0], p1[1], p1[2], (side * n[0]) / l, (side * n[1]) / l, (side * n[2]) / l, uv[2] * k, uv[1] * k);
          const c = emit.v(p2[0], p2[1], p2[2], (side * n[0]) / l, (side * n[1]) / l, (side * n[2]) / l, uv[2] * k, uv[3] * k);
          const d = emit.v(p3[0], p3[1], p3[2], (side * n[0]) / l, (side * n[1]) / l, (side * n[2]) / l, uv[0] * k, uv[3] * k);
          if (side > 0) emit.quad(a, b, c, d);
          else emit.quad(a, d, c, b);
        }
        emit.end();
      });
      return kit;
    },
    mesh(s, geometry, o = {}) {
      defer(() => {
        const emit = begin(s, o, o.at || o.rot ? place(o.at || [0, 0, 0], o.rot, null) : null);
        const pos = geometry.getAttribute('position');
        const nor = geometry.getAttribute('normal');
        const uv = geometry.getAttribute('uv');
        const map = new Int32Array(pos.count);
        for (let i = 0; i < pos.count; i++) {
          map[i] = emit.v(pos.getX(i), pos.getY(i), pos.getZ(i), nor ? nor.getX(i) : 0, nor ? nor.getY(i) : 1, nor ? nor.getZ(i) : 0, uv ? uv.getX(i) * s.tile : 0, uv ? uv.getY(i) * s.tile : 0);
        }
        const index = geometry.getIndex();
        const count = index ? index.count : pos.count;
        for (let i = 0; i < count; i += 3) emit.tri(map[index ? index.getX(i) : i], map[index ? index.getX(i + 1) : i + 1], map[index ? index.getX(i + 2) : i + 2]);
        emit.end();
      });
      return kit;
    },

    // ------------------------------------------------------ lettering, marks ----
    label(text, o = {}) {
      labels.push({
        text,
        at: transformPoint(o.at || [0, 0, 0]),
        normal: transformDir(o.normal || [0, 0, 1]),
        up: transformDir(o.up || [0, 1, 0]),
        height: o.height ?? 0.12,
        maxWidth: o.maxWidth ?? 0,
        color: o.color ?? 0xe8e4d8,
        opacity: o.opacity ?? 0.85,
        font: o.font || 'stencil',
      });
      return kit;
    },
    mark(kind, o = {}) {
      marks.push({
        kind,
        at: transformPoint(o.at || [0, 0, 0]),
        normal: transformDir(o.normal || [0, 0, 1]),
        up: transformDir(o.up || [0, 1, 0]),
        size: o.size || [0.5, 0.5],
        color: o.color ?? -1,
        opacity: o.opacity ?? 0.8,
        seed: o.seed ?? Math.floor(rng() * 4294967296),
      });
      return kit;
    },

    // ------------------------------------------------------------- helpers ----
    tintOf: (surfaceId, index) => resolveTint(surfaceId, index),
    vary: (hex, amount = 0.08) => scaleHex(hex, 1 + (rng() * 2 - 1) * amount),
    mix: mixHex,
    scale: scaleHex,
    shading(overrides) {
      shading = { ...shading, ...overrides };
      return kit;
    },

    /**
     * Called by the registry after build(): generate the recorded shapes, bake
     * the weathering and hand the model over. A generator that yields after
     * every shape and every few dozen shaded vertices, so a time-sliced caller
     * can spread a model over as many slices as it needs; its return value is
     * the PropModel.
     * @returns {Generator<void, PropModel, void>}
     */
    *finalizeSteps() {
      recording = false;
      for (let i = 0; i < queue.length; i++) {
        run(queue[i]);
        yield;
      }
      queue.length = 0;
      const parts = [...slots.values()].filter((s) => s.mesh.indexCount > 0);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      let triangles = 0;
      for (const s of parts) {
        triangles += s.mesh.triangles;
        // Cloth, cards and glow do not count toward the collision fit.
        if (s.desc.sway || s.desc.kind === 'emissive') continue;
        const b = s.mesh.bounds();
        for (let k = 0; k < 3; k++) {
          if (b.min[k] < min[k]) min[k] = b.min[k];
          if (b.max[k] > max[k]) max[k] = b.max[k];
        }
      }
      const biggest = Math.max(def.size[0], def.size[1], def.size[2]);
      yield* shadePropSteps(parts, occluders, {
        radius: shading.radius || Math.max(0.22, Math.min(0.55, biggest * 0.3)),
        strength: shading.ao,
        ground: shading.ground,
        groundHeight: shading.groundHeight || Math.max(0.12, Math.min(0.45, def.size[1] * 0.28)),
        bleach: shading.bleach,
        mottle: shading.mottle,
        seed: hashString(def.id),
        onGround: args.meta?.onGround !== false,
      });
      return {
        parts: parts.map((s) => ({ key: s.key, desc: s.desc, mesh: s.mesh, tinted: s.tinted, shadow: s.shadow, loose: s.loose })),
        labels,
        marks,
        bounds: { min, max },
        triangles,
      };
    },
    /** finalizeSteps() run to the end in one go. @returns {PropModel} */
    finalize() {
      const steps = kit.finalizeSteps();
      let r = steps.next();
      while (!r.done) r = steps.next();
      return r.value;
    },
  };
  return kit;
}
