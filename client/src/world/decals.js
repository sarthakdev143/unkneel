// Static decals (CONTRACT 9.7 step 4): everything flat that is drawn on top of
// the world. Map decals, the lettering and stains of props and the contact
// shadows under props are collected first, then drawn from ONE atlas texture in
// (at most) two merged meshes: matte, and wet for puddles.
//
// Basis of a map decal (Decal typedef): v = +Y on walls, -Z on floors and
// ceilings; u = cross(v, normal); `rot` turns (u, v) counter-clockwise seen
// from the side the normal points to. Every decal floats DECAL_OFFSET.STATIC
// off its surface, uses polygonOffset(-1, -1), writes no depth and renders at
// RENDER_ORDER.STATIC_DECAL.

import * as THREE from 'three';
import { DECAL_OFFSET, RENDER_ORDER } from '../../../shared/constants.js';
import { MeshBuilder } from './meshBuilder.js';
import { hexToLinear } from './util.js';
import { withBakedAmbient } from './materialAccess.js';
import { canPaint, createDecalAtlas, loadDecalFont } from './decalAtlas.js';
import { DECAL_ART, GRAFFITI_COLORS } from './decalArt.js';

const STENCIL_DEFAULT = 0xe6e2d6;
const _lin = [0, 0, 0];

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function normalize(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * How a repeating decal (hazard stripes, grime, a road line, dashes) is laid out along its long
 * side: the cell is repeated at its own proportions; `count` is the number of quads that makes.
 */
function tiling(r) {
  const alongU = r.mode !== 'tile' || r.w >= r.h;
  const long = alongU ? r.w : r.h;
  const short = alongU ? r.h : r.w;
  const seg = r.mode === 'dash' ? 1.5 : r.mode === 'tile' ? short : short * r.aspect;
  const gap = r.mode === 'dash' ? 1.5 : 0;
  let count = 0;
  for (let s0 = -long / 2; s0 < long / 2 - 0.01; s0 += seg + gap) count++;
  return { alongU, long, seg, gap, count };
}

/**
 * @param {object} opts
 * @param {number} opts.textureSize QualityParams.textureSize (512 or 1024): the atlas is twice that
 * @param {number} opts.anisotropy
 * @param {any} opts.baker lightBake's createBaker() or null: decals take the baked ambient of the surface under them
 * @param {any} [opts.world] the collision world: contact shadows are not drawn out over an edge
 * @param {(source: string, err: unknown) => void} opts.report
 * @param {boolean|(() => boolean)} [opts.worker] the atlas may be painted off the thread (decalAtlas.js; false: on the page)
 */
export function createDecalLayer(opts) {
  const atlas = createDecalAtlas({ size: opts.textureSize >= 1024 ? 2048 : 1024, anisotropy: opts.anisotropy, worker: opts.worker });
  /** @type {Array<object>} */
  const requests = [];
  const contacts = [];
  const unknown = new Set();

  /** Cell + colour of a decal kind. */
  function resolveArt(kind, text, colorHex, seed) {
    if (kind === 'stencil_text') return null;
    const art = DECAL_ART[kind];
    if (!art) {
      if (!unknown.has(kind)) {
        unknown.add(kind);
        opts.report('environment', new Error(`unknown decal kind "${kind}"`));
      }
      return null;
    }
    const variant = seed % art.variants;
    const name = art.alias || kind;
    const cell = atlas.cell(`${name}:${variant}`, art.w, art.h, { k: 'art', kind }, (variant + 1) * 7919 + name.length * 131);
    let color = colorHex >= 0 ? colorHex : art.tinted ? art.color : 0xffffff;
    if (kind === 'graffiti' && colorHex < 0) color = GRAFFITI_COLORS[(seed >>> 3) % GRAFFITI_COLORS.length];
    return { art, cell, color };
  }

  function push(kind, pos, n, u, v, size, colorHex, opacity, text, seed) {
    const w = size[0];
    const h = size[1];
    if (!(w > 0.005 && h > 0.005)) return;
    if (kind === 'stencil_text') {
      if (!text) return;
      requests.push({ cell: atlas.text(String(text).toUpperCase(), 'stencil', w / h, h), pos, n, u, v, w, h, color: colorHex >= 0 ? colorHex : STENCIL_DEFAULT, alpha: opacity, mode: 'one' });
      return;
    }
    if (kind === 'poster') {
      requests.push({ cell: atlas.poster(text || 'NOTICE', seed), pos, n, u, v, w, h, color: colorHex >= 0 ? colorHex : 0xffffff, alpha: opacity, mode: 'one' });
      return;
    }
    if (kind === 'graffiti' && text) {
      requests.push({ cell: atlas.text(String(text).toUpperCase(), 'spray', w / h, h), pos, n, u, v, w, h, color: colorHex >= 0 ? colorHex : GRAFFITI_COLORS[(seed >>> 3) % GRAFFITI_COLORS.length], alpha: opacity, mode: 'one' });
      return;
    }
    const r = resolveArt(kind, text, colorHex, seed);
    if (!r) return;
    let mode = 'one';
    if (kind === 'road_dash') mode = 'dash';
    else if (r.art.tile) mode = 'tile';
    else if (r.art.tileU) mode = 'tileU';
    requests.push({ cell: r.cell, pos, n, u, v, w, h, color: r.color, alpha: opacity, mode, wet: !!r.art.wet, aspect: r.art.w / r.art.h });
  }

  const layer = {
    /**
     * Collect the map's own decals: a generator that yields every eight (measuring lettering
     * on a canvas is not free), for a time-sliced caller.
     * @param {import('../../../shared/types.js').Decal[]} list
     */
    *addMapDecalsSteps(list) {
      let seen = 0;
      for (const d of list) {
        if ((++seen & 7) === 0) yield;
        const n = d.normal;
        const v0 = Math.abs(n[1]) > 0.5 ? [0, 0, -1] : [0, 1, 0];
        const u0 = cross(v0, n);
        const c = Math.cos(d.rot || 0);
        const s = Math.sin(d.rot || 0);
        const u = [u0[0] * c + v0[0] * s, u0[1] * c + v0[1] * s, u0[2] * c + v0[2] * s];
        const v = [-u0[0] * s + v0[0] * c, -u0[1] * s + v0[1] * c, -u0[2] * s + v0[2] * c];
        push(d.kind, d.pos, n, u, v, d.size, d.color, d.opacity ?? 1, d.text, d.seed >>> 0);
      }
    },
    /** The same in one go. @param {import('../../../shared/types.js').Decal[]} list */
    addMapDecals(list) {
      const steps = layer.addMapDecalsSteps(list);
      while (!steps.next().done);
    },
    /** Triangles assembleSteps() will make of what was collected so far (needs no atlas, so it works without a DOM). */
    countTriangles() {
      let quads = 0;
      for (const r of requests) quads += r.mode === 'one' ? 1 : tiling(r).count;
      for (const c of contacts) quads += c.filled ? 4 : 5;
      return quads * 2;
    },
    /** Lettering on a prop: `height` is the cap height; the width follows the text unless maxWidth squeezes it. */
    addLabel(l) {
      const style = l.font === 'plain' ? 'plain' : l.font === 'spray' ? 'spray' : 'stencil';
      const text = String(l.text);
      let w = l.height * atlas.textAspect(text, style);
      if (l.maxWidth > 0 && w > l.maxWidth) w = l.maxWidth;
      const n = normalize(l.normal);
      const u = normalize(cross(l.up, n));
      const v = cross(n, u);
      requests.push({ cell: atlas.text(text, style, w / l.height, l.height), pos: l.pos, n, u, v, w, h: l.height, color: l.color, alpha: l.opacity, mode: 'one' });
    },
    /** Any decal kind on a prop, placed by an explicit up vector instead of the map convention. */
    addMark(m) {
      const n = normalize(m.normal);
      const u = normalize(cross(m.up, n));
      const v = cross(n, u);
      push(m.kind, m.pos, n, u, v, m.size, m.color ?? -1, m.opacity ?? 1, m.text || '', m.seed >>> 0);
    },
    /** Soft dark edge on the ground round (and, unless `filled`, under) a prop's collision box. */
    addContact(c) {
      contacts.push(c);
    },
    get empty() {
      return requests.length === 0 && contacts.length === 0;
    },

    /**
     * Geometry from the collected requests, given the rendered atlas. A
     * generator (every decal samples the baked light under it): yields every
     * few dozen decals; its return value is the finished part.
     */
    *assembleSteps(texture) {
      const matte = new MeshBuilder({ uv: true, color: 4, bake: true }, 1024);
      const wet = new MeshBuilder({ uv: true, color: 4, bake: true }, 64);
      const baker = opts.baker;
      const emit = (mb, pos, n, u, v, w, h, uv, alpha, lift) => {
        const ox = pos[0] + n[0] * lift;
        const oy = pos[1] + n[1] * lift;
        const oz = pos[2] + n[2] * lift;
        const amb = baker ? baker.point(pos[0], pos[1], pos[2], n[0], n[1], n[2]) || 0.06 : 1;
        const corner = (su, sv, tu, tv) => {
          const i = mb.vertex(ox + u[0] * su * w * 0.5 + v[0] * sv * h * 0.5, oy + u[1] * su * w * 0.5 + v[1] * sv * h * 0.5, oz + u[2] * su * w * 0.5 + v[2] * sv * h * 0.5, n[0], n[1], n[2]);
          mb.setColor(i, _lin[0], _lin[1], _lin[2], alpha);
          mb.setUv(i, tu, tv);
          mb.setBake(i, amb, 4);
          return i;
        };
        // uv = [u0, vTop, u1, vBottom]
        const a = corner(-1, -1, uv[0], uv[3]);
        const b = corner(1, -1, uv[2], uv[3]);
        const c = corner(1, 1, uv[2], uv[1]);
        const d = corner(-1, 1, uv[0], uv[1]);
        mb.quad(a, b, c, d);
      };
      const at = (pos, dir, t) => [pos[0] + dir[0] * t, pos[1] + dir[1] * t, pos[2] + dir[2] * t];
      let step = 0;
      for (const r of requests) {
        if ((++step & 31) === 0) yield;
        const mb = r.wet ? wet : matte;
        const uv = atlas.uv(r.cell);
        hexToLinear(r.color, _lin);
        const lift = DECAL_OFFSET.STATIC;
        if (r.mode === 'one') {
          emit(mb, r.pos, r.n, r.u, r.v, r.w, r.h, uv, r.alpha, lift);
          continue;
        }
        // Repeat the cell along the long direction at its own proportions.
        const { alongU, long, seg, gap } = tiling(r);
        const dir = alongU ? r.u : r.v;
        for (let s0 = -long / 2; s0 < long / 2 - 0.01; s0 += seg + gap) {
          const s1 = Math.min(s0 + seg, long / 2);
          const frac = (s1 - s0) / seg;
          const part = alongU ? [uv[0], uv[1], uv[0] + (uv[2] - uv[0]) * frac, uv[3]] : [uv[0], uv[3] - (uv[3] - uv[1]) * frac, uv[2], uv[3]];
          emit(mb, at(r.pos, dir, (s0 + s1) / 2), r.n, r.u, r.v, alongU ? s1 - s0 : r.w, alongU ? r.h : s1 - s0, part, r.alpha, lift);
        }
      }
      // Contact shadows: black, fading out over `spread`.
      if (contacts.length > 0) {
        const white = atlas.uv(atlas.white(), 3);
        const tu = (white[0] + white[2]) / 2;
        const tv = (white[1] + white[3]) / 2;
        const vert = (x, y, z, alpha) => {
          const i = matte.vertex(x, y, z, 0, 1, 0);
          matte.setColor(i, 0, 0, 0, alpha);
          matte.setUv(i, tu, tv);
          matte.setBake(i, 1, 4);
          return i;
        };
        const world = opts.world;
        const hit = { t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, solid: -1, surface: 0 };
        /** Is there floor at this height under the point? (A prop near a platform edge must not shade thin air.) */
        const floorAt = (x, y, z) => !world || (world.groundAt(x, y + 0.25, z, 0.6, hit) && Math.abs(hit.y - y) < 0.05);
        let done = 0;
        for (const c of contacts) {
          // Up to eight floor probes each.
          if ((++done & 7) === 0) yield;
          const y = c.y + DECAL_OFFSET.STATIC * 0.6;
          const s = c.spread;
          const inner = [vert(c.minX, y, c.maxZ, c.strength), vert(c.maxX, y, c.maxZ, c.strength), vert(c.maxX, y, c.minZ, c.strength), vert(c.minX, y, c.minZ, c.strength)];
          const corners = [[c.minX, c.maxZ, -1, 1], [c.maxX, c.maxZ, 1, 1], [c.maxX, c.minZ, 1, -1], [c.minX, c.minZ, -1, -1]];
          const outer = corners.map(([x, z, sx, sz]) => {
            // Pull the soft edge in wherever it would hang over a drop or run into a step.
            const ox = floorAt(x + sx * s, c.y, z) ? x + sx * s : x;
            const oz = floorAt(ox, c.y, z + sz * s) ? z + sz * s : z;
            return vert(ox, y, oz, 0);
          });
          for (let k = 0; k < 4; k++) {
            const j = (k + 1) % 4;
            matte.quad(outer[k], outer[j], inner[j], inner[k]);
          }
          if (!c.filled) matte.quad(inner[0], inner[1], inner[2], inner[3]);
        }
      }
      const objects = [];
      const geometries = [];
      const materials = [];
      for (const [mb, roughness, name] of [[matte, 0.92, 'matte'], [wet, 0.07, 'wet']]) {
        yield;
        const geometry = mb.build();
        if (!geometry) continue;
        const material = withBakedAmbient(
          new THREE.MeshStandardMaterial({ map: texture, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, roughness, metalness: 0 }),
        );
        material.name = `environment:decals:${name}`;
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = `decals:${name}`;
        mesh.renderOrder = RENDER_ORDER.STATIC_DECAL;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        objects.push(mesh);
        geometries.push(geometry);
        materials.push(material);
      }
      return {
        objects,
        geometries,
        materials,
        textures: [texture],
        stats: { decals: requests.length, contacts: contacts.length, cells: atlas.count, triangles: matte.triangles + wet.triangles, paint: atlas.paintInfo },
        dispose() {
          for (const g of geometries) g.dispose();
          for (const m of materials) m.dispose();
          texture.dispose();
        },
      };
    },

    /** Spawn the atlas's paint worker ahead (the build starts placing props): decalAtlas.js prewarm. */
    prewarm: () => atlas.prewarm(),
    /** Let a worker spawned ahead go (the build went without its decals). */
    release: () => atlas.release(),
    /**
     * Pack the atlas, start its painting (off the thread where it can be) and build the meshes; the
     * part's settle(slicer) puts the pixels in (or paints them on the page, time-sliced) before the build returns.
     * @param {ReturnType<import('./util.js').createSlicer>} slicer
     * @param {() => boolean} [isCancelled] the build is gone (the atlas's paint worker is stopped)
     * @returns {Promise<any>} null when there is nothing to draw, no DOM, or the build was cancelled
     */
    async build(slicer, isCancelled) {
      if (layer.empty || !canPaint()) return null;
      if (contacts.length > 0) atlas.white();
      slicer.suspend();
      await loadDecalFont();
      slicer.resume();
      if (await slicer.pause()) return null;
      // Packed now and painted off the thread (decalAtlas.js start): the meshes are made from the cells'
      // places and the build goes on; settle() puts the pixels in before it returns.
      const started = atlas.start(isCancelled);
      if (!started) return null;
      const { texture } = started;
      // No worker for it (off Home, or a Home build a match load took over): painted here, before the meshes,
      // where the build always painted it. Painted later, behind the build's last steps, its slices made a
      // match load's build 0.3-0.5 s longer (PLAY at the build's start, home-salvage).
      if (!started.offThread && !(await started.settle(slicer))) {
        texture.dispose();
        return null;
      }
      if (await slicer.pause()) {
        texture.dispose();
        return null;
      }
      const steps = layer.assembleSteps(texture);
      let r = steps.next();
      while (!r.done) {
        if (slicer.due() && (await slicer.pause())) {
          texture.dispose();
          return null;
        }
        r = steps.next();
      }
      const part = r.value;
      if (!part) {
        texture.dispose();
        return null;
      }
      /** Wait for the atlas's pixels (or paint them here, in slices): false when the build is gone. */
      part.settle = async (s) => {
        const ok = await started.settle(s);
        part.stats.paint = atlas.paintInfo;
        return ok;
      };
      return part;
    },
    /** The same in one go (a single prop's markings). */
    buildNow() {
      if (layer.empty || !canPaint()) return null;
      if (contacts.length > 0) atlas.white();
      const texture = /** @type {THREE.Texture|null} */ (atlas.render());
      if (!texture) return null;
      const steps = layer.assembleSteps(texture);
      let r = steps.next();
      while (!r.done) r = steps.next();
      return r.value;
    },
  };
  return layer;
}

