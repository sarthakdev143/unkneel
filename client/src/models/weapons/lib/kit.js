// The assembly kit a model builder draws with. It collects geometry into one
// bucket per (node, finish), so a finished weapon is a handful of draw calls,
// keeps the animatable parts as separate named nodes, and applies the LOD
// rules so one builder yields both the first-person and the world model.

import * as THREE from 'three';
import { Geo, box, placement } from './geo.js';
import { extrudeX, extrudeY, extrudeZ, latheAxis } from './solids.js';
import { roundPoly } from './profile.js';

/** Default chamfer of every box and extrusion at LOD 0, metres. */
export const EDGE = 0.0007;
/** Triangle and draw-call budgets per LOD (CONTRACT 9.6; LOD 0 calls leave room for the arms, 9.8). */
export const BUDGET = Object.freeze([
  { triangles: 14000, drawCalls: 10 },
  { triangles: 1800, drawCalls: 2 },
]);

/**
 * Named finish presets, usable wherever a finish id is: `kit.pen('alloy')`,
 * `receiver(kit, { finish: 'alloy' })`. A preset is a `getFinish` id plus
 * options, shared by every weapon so the armoury looks like one family.
 *
 *   alloy      hard-anodised / coated alloy and steel bodies: receivers,
 *              handguards, slides, rails, optic housings. A dark, satin,
 *              non-metallic coat (so flat sides shade instead of mirroring a
 *              dark sky) that wears through to bare metal on its edges.
 *   steel      thin stamped or folded steel (magazine bodies, covers): the
 *              gunmetal finish with less edge wear, so a small part that is
 *              all edges does not turn into a bright outline.
 *   sight_dot  the white dots of iron sights.
 */
export const FINISH = Object.freeze({
  alloy: Object.freeze({ id: 'paint', opts: Object.freeze({ tint: 0x2f3236, wear: 0.22, roughness: 0.58 }), lod: 'metal' }),
  steel: Object.freeze({ id: 'gunmetal', opts: Object.freeze({ wear: 0.12 }), lod: 'metal' }),
  sight_dot: Object.freeze({ id: 'paint', opts: Object.freeze({ tint: 0xe6e8e0, wear: 0.1 }), lod: 'metal' }),
});

/** The part lod 1 draws in one finish (its first pen's), so the reload split never changes its colour. */
const ONE_FINISH_PART = 'mag';
const LOD1_BODY = new Set(['polymer', 'rubber', 'plastic', 'wood_stock', 'fabric', 'webbing', 'leather', 'paint']);

/**
 * How far a camo pulls each finish from its own colour toward the camo's (B8): the alloy coat
 * (receivers, handguards, optic housings) less than the polymer furniture, so a camo gun reads
 * two-tone, and the finish's grain, wear and roughness stay its own.
 */
export const CAMO_MIX = Object.freeze({ alloy: 0.45, polymer: 0.7 });
/**
 * No camo finish is lighter than this (its brightest channel, 0..1): a white camo would blow out
 * in the sun. The mix keeps every camo under it, even pure white (tests/weaponmodels-models).
 */
export const CAMO_MAX_VALUE = 0.75;
/** The finishes' own colours the camo is blended from (the alloy preset, the polymer finish). */
const CAMO_BASE = Object.freeze({ alloy: FINISH.alloy.opts.tint, polymer: 0x1f2022 });

/**
 * The colour a camo gives one finish: a lerp from the finish's own dark colour toward the camo's.
 * @param {'alloy'|'polymer'} finish @param {number} camo 0xRRGGBB (CAMO_TINTS)
 * @returns {number} 0xRRGGBB
 */
export function camoTint(finish, camo) {
  const base = CAMO_BASE[finish] ?? CAMO_BASE.polymer;
  const k = CAMO_MIX[finish] ?? CAMO_MIX.polymer;
  return [16, 8, 0].reduce((hex, s) => (hex << 8) | Math.round(((base >> s) & 255) + k * (((camo >> s) & 255) - ((base >> s) & 255))), 0);
}
const DEFAULT_MOTION = {
  mag: { drop: [0, -1, 0] },
  bolt: { travel: 0.06 },
  slide: { travel: 0.04 },
  pump: { travel: 0.09 },
  cylinder: { swing: [-0.035, -0.012, 0] },
  hammer: { cock: 0.6 },
  trigger: { pull: 0.3 },
};
const M = new THREE.Matrix4();
const MIRROR_X = new THREE.Matrix4().makeScale(-1, 1, 1);

/** Draws solids into one bucket. Every method returns the pen, so calls chain. */
export class Pen {
  /** @param {Kit} kit @param {Geo|null} bucket null = this finish is not drawn at this LOD */
  constructor(kit, bucket) {
    this.kit = kit;
    this.bucket = bucket;
  }

  skip(o) {
    return !this.bucket || (!!o && !!o.fine && this.kit.lod > 0);
  }

  /**
   * Add any `Geo` (it is consumed). `o` is the placement every pen method
   * takes: `{ at, rot, scale, mirrorX, fine }` — `mirrorX` also adds the copy
   * mirrored through the weapon's centre plane, `fine` drops it at LOD 1.
   */
  add(geo, o) {
    if (this.skip(o) || !geo) return this;
    if (o && (o.at || o.rot || o.scale !== undefined)) geo.transform(placement(o, M));
    this.bucket.append(geo);
    if (o && o.mirrorX) this.bucket.append(geo, MIRROR_X);
    return this;
  }

  bevel(o, smallest) {
    if (this.kit.lod > 0) return 0;
    return Math.min(o?.bevel ?? EDGE, smallest * 0.3);
  }

  /** A chamfered block centred on `o.at`: `w` across (X), `h` up (Y), `d` along the barrel (Z). */
  box(w, h, d, o) {
    if (this.skip(o)) return this;
    return this.add(box(w, h, d, { bevel: this.bevel(o, Math.min(w, h, d)) }), o);
  }

  /** A chamfered block given by its two corners in weapon space. */
  block(x0, y0, z0, x1, y1, z1, o) {
    if (this.skip(o)) return this;
    const w = Math.abs(x1 - x0);
    const h = Math.abs(y1 - y0);
    const d = Math.abs(z1 - z0);
    const geo = box(w, h, d, { bevel: this.bevel(o, Math.min(w, h, d)) }).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    return this.add(geo, o);
  }

  extrudeOpts(o, depth) {
    const lod = this.kit.lod > 0;
    return {
      holes: o?.holes,
      bevel: lod ? 0 : Math.min(o?.bevel ?? EDGE, depth * 0.3),
      bevel0: lod ? 0 : o?.bevel0,
      bevel1: lod ? 0 : o?.bevel1,
      bevelHoles: o?.bevelHoles,
      holeBevel: o?.holeBevel,
      cap0: o?.cap0,
      cap1: o?.cap1,
      smooth: o?.smooth,
    };
  }

  /** Side profile of `[z, y]` points extruded across the weapon from `x0` to `x1`. */
  extrudeX(profileZY, x0, x1, o) {
    if (this.skip(o)) return this;
    return this.add(extrudeX(profileZY, x0, x1, this.extrudeOpts(o, Math.abs(x1 - x0))), o);
  }

  /** Plan profile of `[x, z]` points extruded upward from `y0` to `y1`. */
  extrudeY(profileXZ, y0, y1, o) {
    if (this.skip(o)) return this;
    return this.add(extrudeY(profileXZ, y0, y1, this.extrudeOpts(o, Math.abs(y1 - y0))), o);
  }

  /** Cross-section of `[x, y]` points extruded along the barrel axis from `z0` to `z1`. */
  extrudeZ(profileXY, z0, z1, o) {
    if (this.skip(o)) return this;
    return this.add(extrudeZ(profileXY, z0, z1, this.extrudeOpts(o, Math.abs(z1 - z0))), o);
  }

  /**
   * Outline of `[along, radius]` points spun around `o.axis` ('z' default,
   * 'x' or 'y') through `o.at`. Options of `lathe` (`seg`, `cap0`, `cap1`,
   * `flat`, `phase`, `smooth`, `inside`) pass through; LOD 1 halves the segments.
   */
  lathe(outline, o) {
    if (this.skip(o)) return this;
    const seg = this.kit.seg(o?.seg ?? 16);
    return this.add(latheAxis(outline, o?.axis || 'z', { seg, cap0: o?.cap0, cap1: o?.cap1, flat: o?.flat, phase: o?.phase, smooth: o?.smooth, inside: o?.inside }), o);
  }

  /**
   * A cylinder of radius `r` and length `len` centred on `o.at`, its rims
   * rolled by `o.bevel`. `o.bore` drills it through (a tube / ring).
   */
  cyl(r, len, o) {
    if (this.skip(o)) return this;
    const b = this.kit.lod > 0 ? 0 : Math.min(o?.bevel ?? EDGE, r * 0.4, len * 0.3);
    const h = len / 2;
    const bore = o?.bore || 0;
    const outline = [];
    if (bore > 0) outline.push([-h, bore]);
    if (b > 0) outline.push([-h, r - b], [-h + b, r], [h - b, r], [h, r - b]);
    else outline.push([-h, r], [h, r]);
    if (bore > 0) outline.push([h, bore], [-h, bore]);
    return this.lathe(outline, bore > 0 ? { ...o, cap0: false, cap1: false } : o);
  }
}

/** The weapon root or one animatable part: the thing pens draw into. */
export class NodeHandle {
  /** @param {Kit} kit @param {string|null} name @param {number[]} at */
  constructor(kit, name, at, data) {
    this.kit = kit;
    this.name = name;
    this.at = at;
    this.data = data || null;
  }

  get lod() {
    return this.kit.lod;
  }

  get detail() {
    return this.kit.lod === 0;
  }

  /**
   * The pen for a finish on this node: a finish id of CONTRACT 9.5 or a
   * preset name of `FINISH` ('alloy'). `opts` are the `getFinish` options
   * (`tint`, `wear`, `roughness`); each distinct (finish, opts) pair is one
   * draw call per node.
   * @param {string} finishId @param {object} [opts] @returns {Pen}
   */
  pen(finishId, opts) {
    return this.kit.penFor(this, finishId, opts);
  }

  /** Pen for the see-through sight glass (not drawn at LOD 1). */
  lens() {
    return this.kit.penFor(this, '@lens');
  }

  /** Pen for small hardware (screws, pins, clamp bolts, levers): the finish named by `kit.hardwareFinish`. */
  hardware() {
    return this.kit.penFor(this, this.kit.hardwareFinish);
  }
}

export class Kit {
  /**
   * @param {{id: string, kind: 'weapon'|'equipment', lod: 0|1, def?: object|null, finishes: {get: Function, lens: Function, reticle: Function}, keepPart?: string}} cfg
   *   A kit always builds the model's own colours; a camo is the built model with its `alloy` and
   *   `polymer` finishes swapped (assemble's `camo`, models/weapons/index.js).
   */
  constructor(cfg) {
    this.id = cfg.id;
    this.kind = cfg.kind;
    /** @type {0|1} */ this.lod = cfg.lod === 1 ? 1 : 0;
    /** True at LOD 0: build the fine detail. */
    this.detail = this.lod === 0;
    /** The `WeaponDef` (weapons only). */
    this.def = cfg.def || null;
    this.finishes = cfg.finishes;
    this.root = new NodeHandle(this, null, [0, 0, 0]);
    /** LOD 1 draws with exactly two finishes: every metal becomes `metal`, everything else `body`. */
    this.lodFinishes = { metal: 'alloy', metalOpts: undefined, body: 'polymer', bodyOpts: undefined };
    /** @type {Map<string, {node: NodeHandle, finishId: string, opts: object|undefined, geo: Geo}>} */
    this.buckets = new Map();
    /** @type {Map<string, Pen>} */ this.pens = new Map();
    /** @type {Map<string, NodeHandle>} */ this.parts = new Map();
    /** @type {Map<string, {at: number[], rot: number[]|undefined}>} */ this.anchors = new Map();
    this.reticleSpec = null;
    /**
     * Finish of the small hardware the library adds by itself (screws, pins,
     * clamp bolts, levers). 'gunmetal' keeps it in the main steel draw call;
     * 'steel_worn' makes it stand out at the price of one more.
     */
    this.hardwareFinish = 'gunmetal';
    this.nullPen = new Pen(this, null);
    /** LOD 1 only: the part drawn on its own node in one finish instead of merged (the reload split). */
    this.keepPart = cfg.keepPart || null;
    this.keepFinish = null;
  }

  /** Segment count for round things: as given at LOD 0, about half at LOD 1. */
  seg(n) {
    return this.lod > 0 ? Math.max(5, Math.round(n * 0.45)) : n;
  }

  /** `roundPoly` with LOD-appropriate smoothness (fillets become single chamfers at LOD 1). */
  round(pts, seg = 3) {
    return roundPoly(pts, this.lod > 0 ? 1 : seg);
  }

  /** Root pen for a finish. */
  pen(finishId, opts) {
    return this.penFor(this.root, finishId, opts);
  }

  /** Root pen for see-through sight glass. */
  lens() {
    return this.penFor(this.root, '@lens');
  }

  /** Root pen for small hardware (see `hardwareFinish`). */
  hardware() {
    return this.penFor(this.root, this.hardwareFinish);
  }

  penFor(node, finishId, opts) {
    let target = node;
    let id = finishId;
    let o = opts;
    let preset = FINISH[id];
    if (this.lod > 0) {
      if (finishId === '@lens') return this.nullPen;
      const body = preset ? preset.lod === 'body' : LOD1_BODY.has(finishId);
      id = body ? this.lodFinishes.body : this.lodFinishes.metal;
      o = body ? this.lodFinishes.bodyOpts : this.lodFinishes.metalOpts;
      const keep = !!this.keepPart && node.name === this.keepPart;
      if (keep || node.name === ONE_FINISH_PART) {
        // The magazine is drawn in one finish, its first pen's (every model draws the magazine
        // body first), merged or not: the reload split (models/weapons/index.js) keeps it on its
        // own node as one more draw call that can move, and swapping to it changes no colour.
        if (!this.keepFinish) this.keepFinish = { id, o };
        id = this.keepFinish.id;
        o = this.keepFinish.o;
      }
      if (!keep) target = this.root;
      preset = FINISH[id];
    }
    // A camo takes the coated bodies (alloy) and the polymer furniture; bare steel stays steel.
    const camo = id === 'alloy' || id === 'polymer' ? id : null;
    if (preset) {
      id = preset.id;
      o = o ? { ...preset.opts, ...o } : preset.opts;
    }
    const key = `${target.name || ''}|${id}|${o ? JSON.stringify(o) : ''}`;
    let pen = this.pens.get(key);
    if (!pen) {
      const bucket = { node: target, finishId: id, opts: o, geo: new Geo(), camo };
      this.buckets.set(key, bucket);
      pen = new Pen(this, bucket.geo);
      this.pens.set(key, pen);
    }
    return pen;
  }

  /**
   * Declare an animatable part (CONTRACT 9.6). `at` is its origin and `grab`
   * the hand point, BOTH in weapon space (the kit converts `grab` to the
   * part's own space); the remaining fields are the motion data of the
   * contract table (`drop`, `travel`, `lift`, `swing`, `cock`, `pull`).
   * Geometry drawn through the returned handle moves with the part.
   * @param {string} name
   * @param {{at: number[], grab: number[], [motion: string]: any}} spec
   * @returns {NodeHandle}
   */
  part(name, spec) {
    let node = this.parts.get(name);
    if (!node) {
      const { at, grab, ...motion } = spec;
      const origin = at || [0, 0, 0];
      const hold = grab || origin;
      node = new NodeHandle(this, name, origin, { grab: [hold[0] - origin[0], hold[1] - origin[1], hold[2] - origin[2]], ...motion });
      this.parts.set(name, node);
    }
    return node;
  }

  /**
   * Place an anchor (CONTRACT 2.4). `rot` is an XYZ rotation in radians for
   * the few anchors that do not look down -Z with +Y up.
   */
  anchor(name, at, rot) {
    this.anchors.set(name, { at: [at[0], at[1], at[2]], rot });
    return this;
  }

  /**
   * The emissive reticle of a red-dot, holographic or 3x optic: a pane at
   * `at` (centre, on the sight axis) facing the shooter. Give `r` for a
   * round window or `w` and `h` for a rectangular one; `size` is in
   * milliradians (dot radius, ring radius, chevron height).
   * @param {{at: number[], kind: 'dot'|'holo'|'chevron', r?: number, w?: number, h?: number, size?: number, color?: number, intensity?: number}} spec
   */
  reticle(spec) {
    this.reticleSpec = spec;
    return this;
  }

  /** Axis-aligned bounds of everything drawn so far, weapon space: `{ min: [x, y, z], max: [x, y, z] }`. */
  bounds() {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const bucket of this.buckets.values()) {
      const p = bucket.geo.p;
      for (let k = 0; k < p.length; k++) {
        const a = k % 3;
        if (p[k] < min[a]) min[a] = p[k];
        if (p[k] > max[a]) max[a] = p[k];
      }
    }
    return { min, max };
  }

  /**
   * Fill in whatever the contract requires and the builder left out, so a
   * half-finished model can never break the viewmodel: missing anchors land
   * on the bounds, missing parts become empty nodes with default motion.
   * @returns {string[]} what was missing
   */
  ensureContract() {
    const missing = [];
    const def = this.def;
    if (!def) return missing;
    const { min, max } = this.bounds();
    const ok = Number.isFinite(min[2]);
    const front = ok ? min[2] : -def.length * 0.7;
    const top = ok ? max[1] : 0.1;
    const guess = {
      muzzle: [0, top * 0.6, front],
      ejection: [0.02, top * 0.6, -0.06],
      sight: [0, top + 0.01, 0.08],
      gripR: [0, 0, 0],
      gripL: [0, top * 0.25, front * 0.45],
      port: [0, 0.02, -0.1],
      load: [-0.04, top * 0.5, -0.03],
    };
    for (const name of def.anchors) {
      if (this.anchors.has(name)) continue;
      missing.push(`anchor ${name}`);
      this.anchor(name, guess[name] || [0, 0, 0]);
    }
    for (const name of def.parts) {
      if (this.parts.has(name)) continue;
      missing.push(`part ${name}`);
      const motion = { ...(DEFAULT_MOTION[name] || {}) };
      if (name === 'bolt' && def.action === 'bolt_manual') motion.lift = 1;
      this.part(name, { at: [0, top * 0.6, -0.03], grab: [0.03, top * 0.6, -0.03], ...motion });
    }
    return missing;
  }

  /**
   * Turn the buckets into the template object. Called by the registry, not by model builders.
   * @returns {{object: THREE.Group, triangles: number, drawCalls: number, geometries: THREE.BufferGeometry[], missing: string[]}}
   */
  assemble() {
    const missing = this.ensureContract();
    const group = new THREE.Group();
    group.name = `${this.kind}:${this.id}`;
    const nodes = new Map();
    const parts = {};
    for (const [name, handle] of this.parts) {
      const o = new THREE.Object3D();
      o.name = name;
      o.position.set(handle.at[0], handle.at[1], handle.at[2]);
      o.userData = handle.data;
      group.add(o);
      nodes.set(name, o);
      parts[name] = o;
    }
    const anchors = {};
    for (const [name, a] of this.anchors) {
      const o = new THREE.Object3D();
      o.name = name;
      o.position.set(a.at[0], a.at[1], a.at[2]);
      if (a.rot) o.rotation.set(a.rot[0], a.rot[1], a.rot[2]);
      group.add(o);
      anchors[name] = o;
    }
    let triangles = 0;
    let drawCalls = 0;
    const geometries = [];
    /** @type {Map<THREE.Material, {finishId: string, opts: object|undefined, source: 'alloy'|'polymer'}>} the finishes a camo swaps */
    const camo = new Map();
    for (const bucket of this.buckets.values()) {
      const geo = bucket.geo;
      if (geo.triangleCount === 0) continue;
      const node = bucket.node;
      if (node.name) geo.translate(-node.at[0], -node.at[1], -node.at[2]);
      const geometry = geo.toBufferGeometry();
      const lens = bucket.finishId === '@lens';
      const material = lens ? this.finishes.lens() : this.finishes.get(bucket.finishId, bucket.opts);
      const mesh = new THREE.Mesh(geometry, material);
      if (bucket.camo && !camo.has(material)) camo.set(material, { finishId: bucket.finishId, opts: bucket.opts, source: bucket.camo });
      mesh.name = `${node.name || 'body'}:${lens ? 'sight_glass' : bucket.finishId}`;
      if (lens) mesh.renderOrder = 1;
      (node.name ? nodes.get(node.name) : group).add(mesh);
      geometries.push(geometry);
      triangles += geo.triangleCount;
      drawCalls++;
    }
    const spec = this.reticleSpec;
    if (spec) {
      let reticle;
      if (this.lod === 0) {
        const geometry = spec.r ? new THREE.CircleGeometry(spec.r, 20) : new THREE.PlaneGeometry(spec.w, spec.h);
        reticle = new THREE.Mesh(geometry, this.finishes.reticle(spec.kind, spec));
        reticle.renderOrder = 2;
        geometries.push(geometry);
        triangles += spec.r ? 20 : 2;
        drawCalls++;
      } else {
        reticle = new THREE.Object3D();
      }
      reticle.name = 'reticle';
      reticle.position.set(spec.at[0], spec.at[1], spec.at[2]);
      group.add(reticle);
    }
    group.userData = this.kind === 'weapon'
      ? { weaponId: this.id, lod: this.lod, length: this.def ? this.def.length : 0, anchors, parts }
      : { equipmentId: this.id, lod: this.lod };
    return { object: group, triangles, drawCalls, geometries, missing, camo };
  }
}

/**
 * A fresh instance of an assembled template: new nodes, shared geometry and
 * materials (CONTRACT 9.6). `Object3D.clone` cannot be used: it serialises
 * `userData`, which holds the anchor and part nodes themselves.
 * @param {THREE.Object3D} template
 * @returns {THREE.Group}
 */
export function instantiate(template) {
  const copy = (src, top) => {
    let dst;
    if (src.isMesh) {
      dst = new THREE.Mesh(src.geometry, src.material);
      dst.renderOrder = src.renderOrder;
    } else {
      dst = src.isGroup ? new THREE.Group() : new THREE.Object3D();
    }
    dst.name = src.name;
    // (A template's hidden meshes, lod 1's reload split, stay hidden in every instance.)
    dst.visible = src.visible;
    dst.position.copy(src.position);
    dst.quaternion.copy(src.quaternion);
    dst.scale.copy(src.scale);
    if (!top) {
      const u = src.userData;
      for (const key in u) dst.userData[key] = Array.isArray(u[key]) ? u[key].slice() : u[key];
    }
    for (const child of src.children) dst.add(copy(child, false));
    return dst;
  };
  const root = copy(template, true);
  const t = template.userData;
  if (t.weaponId !== undefined) {
    const anchors = {};
    const parts = {};
    for (const child of root.children) {
      if (t.anchors[child.name]) anchors[child.name] = child;
      else if (t.parts[child.name]) parts[child.name] = child;
    }
    root.userData = { weaponId: t.weaponId, lod: t.lod, length: t.length, anchors, parts };
  } else {
    root.userData = { equipmentId: t.equipmentId, lod: t.lod };
  }
  return root;
}
