// Plants of the desert town: leaf cards with rounded shading for scrub, and
// the palm frond, a procedural alpha-tested card of its own (a midrib with
// rows of narrow leaflets swept toward the tip) drawn with a small material
// that sways in the shared wind exactly like the library's foliage.

import { DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three';
import { withBakedAmbient } from '../../materialAccess.js';

// ------------------------------------------------------------------- leaf cards ----

/**
 * One leaf card of the library's `foliage` finish (its spray of leaves grows
 * from the middle of the card's bottom edge): three rows of points so the
 * card can arch over. Normals lean toward `centre -> point`, which shades a
 * mass of crossed cards as one rounded shrub instead of a pile of flat panes;
 * the card is wound so its front looks away from `centre`.
 * @param {ReturnType<import('./townMesh.js').rawMesh>} raw
 * @param {object} o
 * @param {number[]} o.root   bottom-centre of the card
 * @param {number[]} o.dir    unit vector the card grows along
 * @param {number[]} o.side   unit vector across the card
 * @param {number} o.length @param {number} o.width
 * @param {number[]} [o.bend]   offset of the tip (metres), applied with t squared: the arch
 * @param {number[]} o.centre  middle of the plant, for the rounded normals
 * @param {number} [o.round]   0 flat .. 1 fully rounded normals (default 0.7)
 * @param {number[]} [o.uv]    [u0, v0, u1, v1] part of the card texture (default all of it)
 */
export function leafCard(raw, o) {
  const bend = o.bend || [0, 0, 0];
  const uv = o.uv || [0, 0, 1, 1];
  const round = o.round ?? 0.7;
  const pts = [];
  for (let j = 0; j <= 2; j++) {
    const t = j / 2;
    for (const s of [-0.5, 0.5]) {
      pts.push([
        o.root[0] + o.dir[0] * o.length * t + bend[0] * t * t + o.side[0] * o.width * s,
        o.root[1] + o.dir[1] * o.length * t + bend[1] * t * t + o.side[1] * o.width * s,
        o.root[2] + o.dir[2] * o.length * t + bend[2] * t * t + o.side[2] * o.width * s,
      ]);
    }
  }
  // Face normal of the card (side x dir), turned to look away from the centre.
  let fx = o.side[1] * o.dir[2] - o.side[2] * o.dir[1];
  let fy = o.side[2] * o.dir[0] - o.side[0] * o.dir[2];
  let fz = o.side[0] * o.dir[1] - o.side[1] * o.dir[0];
  const mid = pts[2];
  const outward = fx * (mid[0] - o.centre[0]) + fy * (mid[1] - o.centre[1]) + fz * (mid[2] - o.centre[2]) >= 0;
  if (!outward) {
    fx = -fx;
    fy = -fy;
    fz = -fz;
  }
  const idx = pts.map((p, k) => {
    let nx = p[0] - o.centre[0];
    let ny = p[1] - o.centre[1];
    let nz = p[2] - o.centre[2];
    const l = Math.hypot(nx, ny, nz) || 1;
    nx = fx * (1 - round) + (nx / l) * round;
    ny = fy * (1 - round) + (ny / l) * round + 0.15;
    nz = fz * (1 - round) + (nz / l) * round;
    const m = Math.hypot(nx, ny, nz) || 1;
    return raw.v(p[0], p[1], p[2], nx / m, ny / m, nz / m, k % 2 ? uv[2] : uv[0], uv[1] + (uv[3] - uv[1]) * (Math.floor(k / 2) / 2));
  });
  for (let j = 0; j < 2; j++) {
    const a = idx[j * 2];
    const b = idx[j * 2 + 1];
    const c = idx[j * 2 + 3];
    const d = idx[j * 2 + 2];
    if (outward) raw.quad(a, b, c, d);
    else raw.quad(a, d, c, b);
  }
}

// ------------------------------------------------------------------- palm frond ----

const FROND_W = 128;
const FROND_H = 512;
/** Leaflets on each side of the midrib. */
const LEAFLETS = 36;

const hash = (n) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * The frond card: u across (0.5 = midrib), v from the leaf base (0) to the
 * tip (1). The first tenth is bare stalk; the leaflets lengthen quickly,
 * hold their length and shorten to a point, each swept toward the tip.
 * Albedo is tint-ready (near neutral), alpha is cut out.
 *
 * Painted a few rows per step: prepareFrond() is the `prepare` hook of the
 * prop files that use the frond material, so a time-sliced map build spreads
 * the texture over several slices; frondPixels() finishes whatever is left.
 */
let frondData = null;
let frondRows = 0;
let frondReady = false;

export function* prepareFrond() {
  if (frondReady) return;
  if (!frondData) frondData = new Uint8Array(FROND_W * FROND_H * 4);
  while (frondRows < FROND_H) {
    frondRow(frondData, frondRows++);
    if ((frondRows & 7) === 0) yield;
  }
  frondBleed(frondData);
  frondReady = true;
}

function frondPixels() {
  const steps = prepareFrond();
  while (!steps.next().done);
  return /** @type {Uint8Array} */ (frondData);
}

function frondRow(data, y) {
  {
    const v = (y + 0.5) / FROND_H;
    for (let x = 0; x < FROND_W; x++) {
      const u = (x + 0.5) / FROND_W;
      const side = u < 0.5 ? 0 : 1;
      const a = Math.abs(u - 0.5) * 2;
      const o = (y * FROND_W + x) * 4;
      // Midrib: stout at the base, a thread at the tip.
      const rib = 0.03 + 0.075 * (1 - v) * (1 - v);
      let alpha = 0;
      let tone = 0.8;
      let warm = 0.12;
      if (a < rib) {
        alpha = 1;
        tone = 0.9 - 0.25 * (a / rib) * (a / rib);
        warm = 0.3;
      } else {
        // The leaflet this texel would belong to: they leave the rib at a slant toward the tip.
        const w = v - a * 0.085;
        const k = Math.floor(w * LEAFLETS + side * 0.5);
        const base = (k + 0.5 - side * 0.5) / LEAFLETS;
        const f = Math.abs(w * LEAFLETS + side * 0.5 - k - 0.5);
        const grow = Math.min(1, Math.max(0, (base - 0.1) / 0.2));
        const taper = base > 0.78 ? 1 - 0.72 * ((base - 0.78) / 0.22) : 1;
        const reach = (0.25 + 0.75 * Math.sqrt(grow)) * taper * (0.88 + 0.12 * hash(k * 2 + side));
        if (base > 0.085 && base < 0.995 && a < reach) {
          const along = a / reach;
          // Lance-shaped: widest a third of the way out, drawn to a point.
          const half = 0.4 * Math.pow(1 - Math.pow(along, 1.7), 0.75) * (0.75 + 0.25 * Math.min(1, along * 4));
          if (f < half) {
            alpha = 1;
            const fold = f / half;
            tone = (0.62 + 0.3 * hash(k * 7 + side * 3)) * (0.82 + 0.18 * fold) * (0.86 + 0.14 * along);
            warm = 0.1 + 0.12 * along;
          }
        }
      }
      data[o] = Math.round(255 * Math.min(1, tone * (0.94 + warm * 0.2)));
      data[o + 1] = Math.round(255 * Math.min(1, tone));
      data[o + 2] = Math.round(255 * Math.min(1, tone * (0.86 - warm * 0.5)));
      data[o + 3] = alpha ? 255 : 0;
    }
  }
}

/** Bleed the colour of the leaflets one texel into the cut-out, so filtering does not pull in black at their edges. */
function frondBleed(data) {
  const edge = [];
  for (let y = 0; y < FROND_H; y++) {
    for (let x = 0; x < FROND_W; x++) {
      const o = (y * FROND_W + x) * 4;
      if (data[o + 3] !== 0) continue;
      const q = x > 0 && data[o - 1] === 255 ? o - 4 : x < FROND_W - 1 && data[o + 7] === 255 ? o + 4 : y > 0 && data[o - FROND_W * 4 + 3] === 255 ? o - FROND_W * 4 : y < FROND_H - 1 && data[o + FROND_W * 4 + 3] === 255 ? o + FROND_W * 4 : -1;
      if (q >= 0) edge.push(o, q);
    }
  }
  for (let i = 0; i < edge.length; i += 2) {
    data[edge[i]] = data[edge[i + 1]];
    data[edge[i] + 1] = data[edge[i + 1] + 1];
    data[edge[i] + 2] = data[edge[i + 1] + 2];
  }
}

const SWAY_PARS = /* glsl */ `
attribute float sway;
uniform float blTime;
uniform vec2 blWindDir;
uniform float blWindStrength;
`;
// The same motion as the library's sway (materials/shader.js), so palms move with the awnings.
const SWAY_VERTEX = /* glsl */ `
{
	vec4 blSp = vec4( transformed, 1.0 );
	#ifdef USE_INSTANCING
		blSp = instanceMatrix * blSp;
	#endif
	blSp = modelMatrix * blSp;
	float blPhase = dot( blSp.xz, blWindDir ) * 0.55 + blTime * ( 1.0 + blWindStrength * 2.4 );
	float blGust = sin( blPhase ) * 0.55 + sin( blPhase * 2.7 + blSp.y * 1.3 ) * 0.25 + sin( blPhase * 0.31 + 1.7 ) * 0.35;
	float blAmp = sway * ( 0.015 + 0.2 * blWindStrength );
	vec3 blPush = vec3( blWindDir.x, 0.0, blWindDir.y ) * ( blGust + 0.55 ) * blAmp;
	blPush.y = ( sin( blPhase * 3.3 + blSp.x * 2.1 + blSp.z * 1.7 ) * 0.3 - 0.2 * abs( blGust ) ) * blAmp;
	transformed += ( blPush * mat3( modelMatrix ) ) / max( dot( modelMatrix[ 0 ].xyz, modelMatrix[ 0 ].xyz ), 1e-8 );
}
`;

/** @type {WeakMap<object, MeshStandardMaterial>} one frond material per set of wind uniforms */
const frondMaterials = new WeakMap();

/**
 * The frond material for kit.custom (slot options: { sway: true, shadow:
 * false }). Vertex colours tint it; UV (0.5, v) is always opaque midrib, so
 * solid parts (the crown of leaf bases, fruit stalks) can share the slot.
 * @param {{time: {value: number}, windDir: {value: any}, windStrength: {value: number}}} uniforms kit.uniforms
 */
export function frondMaterial(uniforms) {
  let material = frondMaterials.get(uniforms);
  if (material) return material;
  const map = new DataTexture(frondPixels(), FROND_W, FROND_H, RGBAFormat, UnsignedByteType);
  map.colorSpace = SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  map.name = 'palm-frond';
  material = new MeshStandardMaterial({ map, alphaTest: 0.3, side: DoubleSide, vertexColors: true, roughness: 0.86, metalness: 0 });
  material.name = 'palm-frond';
  material.onBeforeCompile = (shader) => {
    if (!shader.vertexShader.includes('#include <begin_vertex>')) return;
    shader.uniforms.blTime = uniforms.time;
    shader.uniforms.blWindDir = uniforms.windDir;
    shader.uniforms.blWindStrength = uniforms.windStrength;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${SWAY_PARS}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${SWAY_VERTEX}`);
  };
  material.customProgramCacheKey = () => 'town-palm-frond';
  withBakedAmbient(material);
  // The environment disposes custom materials with the map it built; the texture goes with it
  // and both are simply uploaded again if the model is used after that.
  material.addEventListener('dispose', () => map.dispose());
  frondMaterials.set(uniforms, material);
  return material;
}

/**
 * One frond as a V of two strips along a drooping midrib.
 * @param {ReturnType<import('./townMesh.js').rawMesh>} raw
 * @param {object} o
 * @param {number[]} o.from       where the stalk leaves the crown
 * @param {number} o.azimuth      radians round the trunk
 * @param {number} o.rise         elevation of the stalk at its base, radians (negative hangs down)
 * @param {number} o.droop        how far the elevation falls from base to tip, radians
 * @param {number} o.length @param {number} o.width   full width of the card, metres
 * @param {number} [o.keel]       angle the two halves are raised from flat, radians
 * @param {number} [o.twist]      roll about the midrib, radians
 * @param {number} [o.segs]
 * @returns {{first: number, count: number, rows: number}} the vertices added: `rows` rows of 4 (rib, edge, rib, edge), base to tip
 */
export function frond(raw, o) {
  const segs = o.segs || 5;
  const first = raw.count;
  const ca = Math.cos(o.azimuth);
  const sa = Math.sin(o.azimuth);
  const keel = o.keel ?? 0.45;
  let p = o.from.slice();
  const step = o.length / segs;
  for (let j = 0; j <= segs; j++) {
    const t = j / segs;
    const el = o.rise - o.droop * Math.pow(t, 1.35);
    const T = [ca * Math.cos(el), Math.sin(el), sa * Math.cos(el)];
    // Across the frond (level) and its upper side.
    let S = [-sa, 0, ca];
    let N = [S[1] * T[2] - S[2] * T[1], S[2] * T[0] - S[0] * T[2], S[0] * T[1] - S[1] * T[0]];
    if (o.twist) {
      const c = Math.cos(o.twist);
      const s = Math.sin(o.twist);
      const S2 = [S[0] * c + N[0] * s, S[1] * c + N[1] * s, S[2] * c + N[2] * s];
      N = [N[0] * c - S[0] * s, N[1] * c - S[1] * s, N[2] * c - S[2] * s];
      S = S2;
    }
    // The leaflets stand up in a V near the base and flatten, then hang, toward the tip.
    const k = keel * (1 - 1.25 * t);
    const half = o.width / 2;
    for (const side of [-1, 1]) {
      const D = [S[0] * side * Math.cos(k) + N[0] * Math.sin(k), S[1] * side * Math.cos(k) + N[1] * Math.sin(k), S[2] * side * Math.cos(k) + N[2] * Math.sin(k)];
      // Upper side of this half: (D x T) for the right half, (T x D) for the left.
      let n = [D[1] * T[2] - D[2] * T[1], D[2] * T[0] - D[0] * T[2], D[0] * T[1] - D[1] * T[0]];
      if (n[0] * N[0] + n[1] * N[1] + n[2] * N[2] < 0) n = [-n[0], -n[1], -n[2]];
      // Lean the normals toward the frond's own upper side for a softer fold.
      n = [n[0] * 0.6 + N[0] * 0.4, n[1] * 0.6 + N[1] * 0.4, n[2] * 0.6 + N[2] * 0.4];
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      raw.v(p[0], p[1], p[2], n[0] / l, n[1] / l, n[2] / l, 0.5, t);
      raw.v(p[0] + D[0] * half, p[1] + D[1] * half, p[2] + D[2] * half, n[0] / l, n[1] / l, n[2] / l, side < 0 ? 0 : 1, t);
    }
    p = [p[0] + T[0] * step, p[1] + T[1] * step, p[2] + T[2] * step];
  }
  for (let j = 0; j < segs; j++) {
    const a = first + j * 4;
    const b = a + 4;
    // Left half (rib, edge), right half (rib, edge).
    raw.quad(a, b, b + 1, a + 1);
    raw.quad(a + 2, a + 3, b + 3, b + 2);
  }
  return { first, count: raw.count - first, rows: segs + 1 };
}
