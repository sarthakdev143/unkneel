// Camo patterns (shared/progression.js camos), drawn by the finish shader in
// place of the finish's own colour. Procedural and solid: the pattern is a
// function of the object-space position in metres (vBlObjPos), so it never
// stretches with the UVs (finishes have none), wraps every face the same way
// and moves with the part it is on. Medium and above compute it in the fragment
// shader (no textures). The low preset samples a 64² bake instead: the noise
// is what costs the weak GPUs, and one repeating texture still reads as camo
// at gameplay distance.
//
// One program per pattern kind on medium and above (getFinish's `camo` option, the
// `camo` shader feature = BL_CAMO_KIND): only that pattern's code, shared by every
// camo of the kind and both finishes; palette, scale and seed are uniforms. Low
// shares a single program across kinds (BL_CAMO_BAKE) and differs by the bake texture.
// A stock gun gets
// no camo code at all (its programs are exactly those of a gun before camos),
// so the camo programs are precompiled apart: the view and the characters
// compile one gun per kind (CAMO_WARMUP) with their first, and a camo equipped
// or seen mid-match compiles nothing.
//
// Stability: the colour edges are smoothed over the pixel's footprint
// (computed once outside the pattern code, at the call site) and
// the whole pattern fades to the camo's mean colour (the material's colour,
// `camoMean`) as a blotch shrinks toward two pixels: a distant gun shows its
// average, never sparkle.

import * as THREE from 'three';
import { CAMO_PATTERN_KINDS, camoSpec } from '../../../shared/progression.js';
import { makeDataTexture } from './library.js';

/**
 * Per pattern kind: `size` = metres one pattern unit spans on a gun (a blotch is about one unit, so
 * 2-6 cm), and for the premium `metal` kind the clean, polished surface it puts on (`premium`).
 */
export const CAMO_KINDS = Object.freeze({
  woodland: Object.freeze({ size: 0.042 }),
  digital: Object.freeze({ size: 0.04 }),
  tiger: Object.freeze({ size: 0.045 }),
  splinter: Object.freeze({ size: 0.05 }),
  metal: Object.freeze({ size: 0.07, premium: true }),
});

/** Linear luminance of a THREE.Color. */
const luminance = (c) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;

/**
 * The surface a premium (metal kind) camo puts on. A light first colour is plating: fully metallic,
 * it reflects in its own colour (gold). A dark one is deep gloss lacquer (metalness 0): a near-black
 * METAL would reflect almost nothing and read flat, while lacquer keeps sharp white reflections.
 * Either way the veins are polished metal (per pixel, blCamoVein) and the edges wear to the
 * palette's brightest colour.
 */
function premiumSurface(uniforms) {
  const colors = ['blCamoC0', 'blCamoC1', 'blCamoC2'].map((n) => uniforms[n].value);
  const plated = luminance(colors[0]) > 0.1;
  const edge = colors.reduce((a, b) => (luminance(b) > luminance(a) ? b : a));
  return { metalness: plated ? 1 : 0, roughness: plated ? 0.24 : 0.13, wear: 0.12, wearRough: 0.16, wearColor: edge.clone() };
}

/** The shader's kind number: 0 = no camo, then CAMO_PATTERN_KINDS order from 1. @param {string|null} pattern */
export function camoKindIndex(pattern) {
  return CAMO_PATTERN_KINDS.indexOf(pattern) + 1;
}

/** A small, stable offset per camo id, so two camos of one kind never share their blotches. */
function seedOf(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  return [(h & 1023) / 1023 * 37 + 3, ((h >>> 10) & 1023) / 1023 * 37 + 3];
}

/**
 * What a camo id puts on a finish: the uniforms its pattern reads (fresh objects), the
 * mean colour (linear, the material colour), and for the metal kind the surface it overrides.
 * Stock, an unknown id or null gives kind 0: the plain finish (getFinish builds no camo code for it).
 * @param {string|null|undefined} id
 * @returns {{id: string, kind: number, pattern: string|null, uniforms: Record<string, {value: any}>, mean: THREE.Color|null, surface: object|null}}
 */
export function camoLook(id) {
  const spec = camoSpec(id);
  const uniforms = {
    blCamo: { value: new THREE.Vector4(0, 1, 0, 0) },
    blCamoC0: { value: new THREE.Color(0, 0, 0) },
    blCamoC1: { value: new THREE.Color(0, 0, 0) },
    blCamoC2: { value: new THREE.Color(0, 0, 0) },
    blCamoC3: { value: new THREE.Color(0, 0, 0) },
  };
  if (!spec) return { id: 'stock', kind: 0, pattern: null, uniforms, mean: null, surface: null };
  const kindDef = CAMO_KINDS[spec.pattern];
  const kind = camoKindIndex(spec.pattern);
  const [sx, sy] = seedOf(spec.id);
  uniforms.blCamo.value.set(kind, 1 / kindDef.size, sx, sy);
  const pal = spec.palette;
  ['blCamoC0', 'blCamoC1', 'blCamoC2', 'blCamoC3'].forEach((name, i) => uniforms[name].value.setHex(pal[Math.min(i, pal.length - 1)]));
  const surface = kindDef.premium ? premiumSurface(uniforms) : null;
  return { id: spec.id, kind, pattern: spec.pattern, uniforms, mean: new THREE.Color().setHex(spec.tint), surface };
}

/**
 * Uniforms and functions (fragment, under BL_CAMO; needs the finish's vBlObjPos).
 * blCamo: x kind (0 none), y pattern units per metre, zw seed.
 * blCamoVein: how much of the pixel is a premium vein (polished metal), for the later chunks.
 */
export const CAMO_FRAG_PARS = /* glsl */ `
#ifdef BL_CAMO
	float blCamoVein;
	uniform vec4 blCamo;
	uniform vec3 blCamoC0;
	uniform vec3 blCamoC1;
	uniform vec3 blCamoC2;
	uniform vec3 blCamoC3;
	// Three decorrelated hashes of a lattice point (no sin: stable on every GPU).
	vec3 blCamoHash( vec3 p ) {
		p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
		p += dot( p, p.yxz + 33.33 );
		return fract( ( p.xxy + p.yxx ) * p.zyx );
	}
	// Smooth value noise, three channels at once, 0..1.
	vec3 blCamoNoise( vec3 p ) {
		vec3 i = floor( p );
		vec3 f = p - i;
		vec3 u = f * f * ( 3.0 - 2.0 * f );
		vec3 a = mix( blCamoHash( i ), blCamoHash( i + vec3( 1.0, 0.0, 0.0 ) ), u.x );
		vec3 b = mix( blCamoHash( i + vec3( 0.0, 1.0, 0.0 ) ), blCamoHash( i + vec3( 1.0, 1.0, 0.0 ) ), u.x );
		vec3 c = mix( blCamoHash( i + vec3( 0.0, 0.0, 1.0 ) ), blCamoHash( i + vec3( 1.0, 0.0, 1.0 ) ), u.x );
		vec3 d = mix( blCamoHash( i + vec3( 0.0, 1.0, 1.0 ) ), blCamoHash( i + 1.0 ), u.x );
		return mix( mix( a, b, u.y ), mix( c, d, u.y ), u.z );
	}
	// Piecewise-linear noise over the six tetrahedra of each lattice cube: its level lines are
	// straight within a tetrahedron, so thresholds cut angular shards.
	vec3 blCamoShard( vec3 p ) {
		vec3 i = floor( p );
		vec3 f = p - i;
		vec3 e = step( f.yzx, f );
		vec3 i1 = e * ( 1.0 - e.zxy );
		vec3 i2 = 1.0 - e.zxy * ( 1.0 - e );
		float hi = dot( f, i1 );
		float lo = min( f.x, min( f.y, f.z ) );
		float mid = f.x + f.y + f.z - hi - lo;
		return blCamoHash( i ) * ( 1.0 - hi ) + blCamoHash( i + i1 ) * ( hi - mid ) + blCamoHash( i + i2 ) * ( mid - lo ) + blCamoHash( i + 1.0 ) * lo;
	}
	float blCamoStep( float edge, float v, float aa ) {
		return smoothstep( edge - aa, edge + aa, v );
	}
	// The camo colour at an object-space point (metres). foot = the pixel's footprint in metres.
	vec3 blCamoColor( vec3 mean, vec3 pos, float foot ) {
		blCamoVein = 0.0;
		vec3 p = pos * blCamo.y + vec3( blCamo.z, blCamo.w, blCamo.z * 0.61 + blCamo.w * 0.37 );
		// The footprint in pattern units: edges soften over it, and the pattern fades out as a
		// blotch nears two pixels.
		float fp = foot * blCamo.y;
		float fade = smoothstep( 0.3, 0.85, fp );
		if ( fade > 0.999 ) return mean;
		float aa = clamp( fp * 0.9, 0.006, 0.5 );
		vec3 col = blCamoC0;
		// One pattern per program (BL_CAMO_KIND, the CAMO_PATTERN_KINDS order from 1): no branch, and
		// the smallest shader each pattern can have.
	#if BL_CAMO_KIND == 1
		{
			// Woodland: soft-edged organic blotches; the darkest colour in small sharp ones.
			vec3 q = p + 0.32 * sin( p.yzx * 1.31 + p.zxy * 0.73 );
			vec3 o1 = blCamoNoise( q );
			vec3 o2 = blCamoNoise( q * 2.07 + 11.3 );
			col = mix( col, blCamoC1, blCamoStep( 0.53, o1.x * 0.66 + o2.x * 0.34, aa ) );
			col = mix( col, blCamoC2, blCamoStep( 0.585, o1.y * 0.6 + o2.y * 0.4, aa ) );
			col = mix( col, blCamoC3, blCamoStep( 0.648, o2.z * 0.62 + o1.z * 0.38, aa * 1.4 ) );
		}
	#elif BL_CAMO_KIND == 2
		{
			// Digital: blotches built of square pixels (8 to a pattern unit). As those pixels shrink
			// from about four screen pixels to under two they melt into the smooth blotches they are
			// cut from (the same field), whose edges soften over the footprint: pixel edges that small
			// cannot be seen, only crawl as the gun moves.
			float melt = smoothstep( 0.05, 0.11, fp );
			vec3 q = mix( ( floor( p * 8.0 ) + 0.5 ) * 0.125, p, melt );
			float da = max( aa * 1.8 * melt, 1e-4 );
			vec3 o1 = blCamoNoise( q );
			vec3 o2 = blCamoNoise( q * 2.31 + 5.7 );
			col = mix( col, blCamoC1, blCamoStep( 0.525, o1.x * 0.6 + o2.x * 0.4, da ) );
			col = mix( col, blCamoC2, blCamoStep( 0.58, o1.y * 0.55 + o2.y * 0.45, da ) );
			col = mix( col, blCamoC3, blCamoStep( 0.642, o2.z * 0.6 + o1.z * 0.4, da ) );
		}
	#elif BL_CAMO_KIND == 3
		{
			// Tiger: broad soft patches of the second colour, and over them narrow dark strokes that
			// run along the barrel (object Z) on every face and taper at both ends, with brushed,
			// ragged edges: the fields are stretched along Z only.
			float bend = 0.5 * sin( p.z * 0.45 + p.x * 0.6 ) + 0.22 * sin( p.z * 1.31 + 1.7 );
			vec3 o1 = blCamoNoise( p * vec3( 1.1, 1.25, 0.3 ) + vec3( bend * 0.6, bend, 0.0 ) );
			vec3 qs = p * vec3( 2.4, 2.6, 0.32 ) + vec3( bend * 1.6, bend * 2.6, 0.0 );
			vec3 o2 = blCamoNoise( qs );
			// The third field only adds 0.2-0.22 of a 0..1 value to each threshold's field: where none
			// of the three can reach its threshold's band whatever that value is (a stroke or patch
			// interior, or open ground), it cannot change the pixel and is not computed.
			float a1 = aa * 1.3;
			float a2 = aa * 2.6;
			float v1 = o1.x * 0.8;
			float v2 = o2.x * 0.78;
			float v3 = o2.y * 0.78;
			bool settled = ( v1 + 0.2 <= 0.55 - a1 || v1 >= 0.55 + a1 )
				&& ( v2 + 0.22 <= 0.615 - a2 || v2 >= 0.615 + a2 )
				&& ( o1.z <= 0.5 - aa || v3 + 0.22 <= 0.625 - a2 || v3 >= 0.625 + a2 );
			vec3 o3 = vec3( 0.5 );
			if ( ! settled ) o3 = blCamoNoise( qs * vec3( 2.4, 2.2, 3.7 ) + 7.1 );
			col = mix( col, blCamoC1, blCamoStep( 0.55, v1 + o3.x * 0.2, a1 ) );
			col = mix( col, blCamoC2, blCamoStep( 0.615, v2 + o3.y * 0.22, a2 ) );
			col = mix( col, blCamoC3, blCamoStep( 0.625, v3 + o3.z * 0.22, a2 ) * blCamoStep( 0.5, o1.z, aa ) );
		}
	#elif BL_CAMO_KIND == 4
		{
			// Splinter: angular shards at two sizes, the domain turned off the gun's axes.
			vec3 q = mat3( 0.82, 0.31, -0.48, -0.17, 0.93, 0.33, 0.55, -0.2, 0.81 ) * p;
			vec3 o1 = blCamoShard( q );
			vec3 o2 = blCamoShard( q * 2.13 + 3.3 );
			col = mix( col, blCamoC1, blCamoStep( 0.52, o1.x * 0.7 + o2.x * 0.3, aa * 1.3 ) );
			col = mix( col, blCamoC2, blCamoStep( 0.585, o1.y * 0.45 + o2.y * 0.55, aa * 1.3 ) );
			col = mix( col, blCamoC3, blCamoStep( 0.642, o2.z * 0.7 + o1.z * 0.3, aa * 1.3 ) );
		}
	#else
		{
			// Metal: a broad soft flow of the second colour, and cracks of the third: the level lines of
			// the piecewise-linear field are polylines, so they kink like a real fracture, and they swell,
			// thin out and vanish along their length (kintsugi), never an even contour line.
			vec3 q = p + 0.35 * sin( p.yzx * 0.7 + p.zxy * 0.45 );
			vec3 o1 = blCamoNoise( q );
			vec3 s1 = blCamoShard( q * 1.35 + 4.1 );
			col = mix( col, blCamoC1, smoothstep( 0.34, 0.8, o1.x ) );
			// A crack is never drawn thinner than about a pixel (fp spans two to three: the footprint adds both
			// screen axes; the crack field changes about 1.6 per pattern unit), only fainter in
			// proportion: it keeps its average and never breaks into crawling dots at range.
			float fpv = max( fp * 0.6, 0.002 );
			// The second crack field adds 0.28 of a 0..1 value to the ridge and 0.25 to the width
			// field: where even its extremes leave the ridge beyond the widest crack that could be
			// there, no crack shows, and it is not computed.
			float lo = s1.y * 0.72 - 0.5;
			float ridgeMin = max( 0.0, max( lo, - ( lo + 0.28 ) ) );
			float widthMax = 0.036 * smoothstep( 0.42, 0.74, o1.z * 0.75 + 0.25 );
			if ( ridgeMin < max( widthMax, fpv ) + fpv * 0.25 ) {
				vec3 s2 = blCamoShard( q * 3.1 + 9.7 );
				float ridge = abs( s1.y * 0.72 + s2.y * 0.28 - 0.5 );
				float width = 0.036 * smoothstep( 0.42, 0.74, o1.z * 0.75 + s2.z * 0.25 );
				float drawn = max( width, fpv );
				blCamoVein = clamp( ( drawn - ridge ) / ( fpv * 0.5 ) + 0.5, 0.0, 1.0 ) * ( width / drawn ) * ( 1.0 - fade );
				col = mix( col, blCamoC2, blCamoVein );
			}
		}
	#endif
		return mix( col, mean, fade );
	}
#endif
`;

/** Appended to the finish's roughness chunk: premium veins are polished. */
export const CAMO_FRAG_ROUGH = /* glsl */ `
#ifdef BL_CAMO
	roughnessFactor = mix( roughnessFactor, 0.2, blCamoVein );
#endif
`;

/** Put before the finish's metalness wear: premium veins are metal, whatever the base. */
export const CAMO_FRAG_METAL = /* glsl */ `
#ifdef BL_CAMO
	metalnessFactor = mix( metalnessFactor, 1.0, blCamoVein );
#endif
`;

/**
 * Applied first in the finish's roughness chunk, before its tone, cavity and wear: those still
 * work on the camo colour (a camo'd coat still wears through to metal on its edges). The
 * footprint is taken here, outside any branch.
 */
export const CAMO_FRAG_APPLY = /* glsl */ `
#ifdef BL_CAMO
	{
		vec3 blCamoFw = fwidth( vBlObjPos );
		diffuseColor.rgb = blCamoColor( diffuseColor.rgb, vBlObjPos, max( blCamoFw.x, max( blCamoFw.y, blCamoFw.z ) ) * 1.2 );
	}
#endif
`;

/**
 * Low preset only. The pattern is baked once per kind (camoBake) and sampled three times in object
 * space. Palette, scale and seed stay uniforms, so every kind shares this one program. CAMO_FRAG_PARS
 * is untouched: medium and high keep the measured procedural pattern.
 */
export const CAMO_BAKE_SIZE = 64;
/** Pattern units across one tile of the bake. The shader's uv scale is 1 / this. */
export const CAMO_BAKE_SPAN = 4;
const CAMO_BAKE_UV = (1 / CAMO_BAKE_SPAN).toFixed(2);

export const CAMO_FRAG_PARS_LOW = /* glsl */ `
#ifdef BL_CAMO
	float blCamoVein;
	uniform vec4 blCamo;
	uniform vec3 blCamoC0;
	uniform vec3 blCamoC1;
	uniform vec3 blCamoC2;
	uniform vec3 blCamoC3;
	uniform sampler2D blCamoMap;
#endif
`;

export const CAMO_FRAG_APPLY_LOW = /* glsl */ `
#ifdef BL_CAMO
	{
		vec3 blCamoFw = fwidth( vBlObjPos );
		float blCamoFade = smoothstep( 0.3, 0.85, max( blCamoFw.x, max( blCamoFw.y, blCamoFw.z ) ) * 1.2 * blCamo.y );
		vec3 blCamoP = vBlObjPos * blCamo.y + vec3( blCamo.z, blCamo.w, blCamo.z * 0.61 + blCamo.w * 0.37 );
		vec3 blCamoN = abs( cross( dFdx( vBlObjPos ), dFdy( vBlObjPos ) ) );
		float blCamoNs = blCamoN.x + blCamoN.y + blCamoN.z;
		blCamoN = blCamoNs > 1e-8 ? blCamoN / blCamoNs : vec3( 0.0, 1.0, 0.0 );
		vec4 blCamoX = texture2D( blCamoMap, blCamoP.yz * ${CAMO_BAKE_UV} );
		vec4 blCamoY = texture2D( blCamoMap, blCamoP.zx * ${CAMO_BAKE_UV} );
		vec4 blCamoZ = texture2D( blCamoMap, blCamoP.xy * ${CAMO_BAKE_UV} );
		vec4 blCamoW = blCamoX * blCamoN.x + blCamoY * blCamoN.y + blCamoZ * blCamoN.z;
		vec3 blCamoCol = mix( blCamoC0, blCamoC1, blCamoW.r );
		blCamoCol = mix( blCamoCol, blCamoC2, blCamoW.g );
		blCamoCol = mix( blCamoCol, blCamoC3, blCamoW.b );
		blCamoVein = blCamoW.a * ( 1.0 - blCamoFade );
		diffuseColor.rgb = mix( blCamoCol, diffuseColor.rgb, blCamoFade );
	}
#endif
`;

const fract = (x) => x - Math.floor(x);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0 || 1));
  return t * t * (3 - 2 * t);
};
const stepAA = (edge, v, aa) => smooth(edge - aa, edge + aa, v);

/** The shader's blCamoHash, three channels. */
function hashAt(px, py, pz) {
  let x = fract(px * 0.1031);
  let y = fract(py * 0.1030);
  let z = fract(pz * 0.0973);
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d;
  y += d;
  z += d;
  return [fract((x + y) * z), fract(2 * x * y), fract((x + y) * x)];
}

/** Lattice index wrapped onto one tile. The bake repeats every CAMO_BAKE_SPAN units. */
function imod(i, m) {
  const r = i % m;
  return r < 0 ? r + m : r;
}

function noiseAt(px, py, pz) {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);
  const fx = px - ix;
  const fy = py - iy;
  const fz = pz - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const h = (x, y, z) => hashAt(imod(ix + x, CAMO_BAKE_SPAN), imod(iy + y, CAMO_BAKE_SPAN), imod(iz + z, CAMO_BAKE_SPAN));
  const m3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
  const a = m3(h(0, 0, 0), h(1, 0, 0), ux);
  const b = m3(h(0, 1, 0), h(1, 1, 0), ux);
  const c = m3(h(0, 0, 1), h(1, 0, 1), ux);
  const d = m3(h(0, 1, 1), h(1, 1, 1), ux);
  return m3(m3(a, b, uy), m3(c, d, uy), uz);
}

function shardAt(px, py, pz) {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);
  const fx = px - ix;
  const fy = py - iy;
  const fz = pz - iz;
  const ex = fy <= fx ? 1 : 0;
  const ey = fz <= fy ? 1 : 0;
  const ez = fx <= fz ? 1 : 0;
  const i1x = ex * (1 - ez);
  const i1y = ey * (1 - ex);
  const i1z = ez * (1 - ey);
  const i2x = 1 - ez * (1 - ex);
  const i2y = 1 - ex * (1 - ey);
  const i2z = 1 - ey * (1 - ez);
  const hi = fx * i1x + fy * i1y + fz * i1z;
  const lo = Math.min(fx, fy, fz);
  const mid = fx + fy + fz - hi - lo;
  const h = (x, y, z) => hashAt(imod(ix + x, CAMO_BAKE_SPAN), imod(iy + y, CAMO_BAKE_SPAN), imod(iz + z, CAMO_BAKE_SPAN));
  const a = h(0, 0, 0);
  const b = h(i1x, i1y, i1z);
  const c = h(i2x, i2y, i2z);
  const d = h(1, 1, 1);
  const w = (i) => a[i] * (1 - hi) + b[i] * (hi - mid) + c[i] * (mid - lo) + d[i] * lo;
  return [w(0), w(1), w(2)];
}

/**
 * One sine cycle per tile, so a warp of x lines up with x + CAMO_BAKE_SPAN.
 * Scales below are integers: an integer multiple of the tile lands on the same lattice point.
 */
const TILE_TURN = (Math.PI * 2) / CAMO_BAKE_SPAN;

/** Mix weights (C1, C2, C3) and the premium vein, the channels the low shader samples. */
const BAKERS = {
  woodland(x, y, z, aa) {
    const qx = x + 0.32 * Math.sin(y * TILE_TURN + z * TILE_TURN);
    const qy = y + 0.32 * Math.sin(z * TILE_TURN + x * TILE_TURN);
    const qz = z + 0.32 * Math.sin(x * TILE_TURN + y * TILE_TURN);
    const o1 = noiseAt(qx, qy, qz);
    const o2 = noiseAt(qx * 2 + 11.3, qy * 2 + 11.3, qz * 2 + 11.3);
    return [stepAA(0.53, o1[0] * 0.66 + o2[0] * 0.34, aa), stepAA(0.585, o1[1] * 0.6 + o2[1] * 0.4, aa), stepAA(0.648, o2[2] * 0.62 + o1[2] * 0.38, aa * 1.4), 0];
  },
  digital(x, y, z, aa) {
    const qx = (Math.floor(x * 8) + 0.5) * 0.125;
    const qy = (Math.floor(y * 8) + 0.5) * 0.125;
    const qz = (Math.floor(z * 8) + 0.5) * 0.125;
    const da = Math.max(aa * 1e-4, 1e-4);
    const o1 = noiseAt(qx, qy, qz);
    const o2 = noiseAt(qx * 2 + 5.7, qy * 2 + 5.7, qz * 2 + 5.7);
    return [stepAA(0.525, o1[0] * 0.6 + o2[0] * 0.4, da), stepAA(0.58, o1[1] * 0.55 + o2[1] * 0.45, da), stepAA(0.642, o2[2] * 0.6 + o1[2] * 0.4, da), 0];
  },
  tiger(x, y, z, aa) {
    const bend = 0.5 * Math.sin(z * TILE_TURN + x * TILE_TURN) + 0.22 * Math.sin(z * TILE_TURN * 2 + 1.7);
    const o1 = noiseAt(x * 2 + bend * 0.6, y * 2 + bend, z);
    const sx = x * 4 + bend * 1.6;
    const sy = y * 4 + bend * 2.6;
    const sz = z;
    const o2 = noiseAt(sx, sy, sz);
    const o3 = noiseAt(sx * 2 + 7.1, sy * 2 + 7.1, sz * 2 + 7.1);
    const a1 = aa * 1.3;
    const a2 = aa * 2.6;
    return [
      stepAA(0.55, o1[0] * 0.8 + o3[0] * 0.2, a1),
      stepAA(0.615, o2[0] * 0.78 + o3[1] * 0.22, a2),
      stepAA(0.625, o2[1] * 0.78 + o3[2] * 0.22, a2) * stepAA(0.5, o1[2], aa),
      0,
    ];
  },
  splinter(x, y, z, aa) {
    // Integer shear: the tile's lattice maps onto itself, so the shards still turn off the axes
    // and the bake meets at the wrap. A free rotation does not.
    const qx = x + z;
    const qy = y + x;
    const qz = z + y - x;
    const o1 = shardAt(qx, qy, qz);
    const o2 = shardAt(qx * 2 + 3.3, qy * 2 + 3.3, qz * 2 + 3.3);
    const a = aa * 1.3;
    return [stepAA(0.52, o1[0] * 0.7 + o2[0] * 0.3, a), stepAA(0.585, o1[1] * 0.45 + o2[1] * 0.55, a), stepAA(0.642, o2[2] * 0.7 + o1[2] * 0.3, a), 0];
  },
  metal(x, y, z) {
    const qx = x + 0.35 * Math.sin(y * TILE_TURN + z * TILE_TURN);
    const qy = y + 0.35 * Math.sin(z * TILE_TURN + x * TILE_TURN);
    const qz = z + 0.35 * Math.sin(x * TILE_TURN + y * TILE_TURN);
    const o1 = noiseAt(qx, qy, qz);
    const s1 = shardAt(qx * 2 + 4.1, qy * 2 + 4.1, qz * 2 + 4.1);
    const s2 = shardAt(qx * 3 + 9.7, qy * 3 + 9.7, qz * 3 + 9.7);
    const ridge = Math.abs(s1[1] * 0.72 + s2[1] * 0.28 - 0.5);
    const width = 0.036 * smooth(0.42, 0.74, o1[2] * 0.75 + s2[2] * 0.25);
    const fpv = 0.012;
    const drawn = Math.max(width, fpv);
    const vein = clamp01((drawn - ridge) / (fpv * 0.5) + 0.5) * (width / drawn);
    return [smooth(0.34, 0.8, o1[0]), vein, 0, vein];
  },
};

/** @type {Map<string, THREE.DataTexture>} */
const bakes = new Map();
/** Live materials modules. The bakes are process-wide, so the last dispose is the one that frees them. */
let bakeUsers = 0;

/** A materials module is up. Paired with releaseCamoBakes on dispose. */
export function retainCamoBakes() {
  bakeUsers += 1;
}

/**
 * The low-preset pattern texture for one kind: RGB mix weights and the premium vein in A.
 * Built once, shared by every camo of that kind. 64², repeating, linear weights (not sRGB).
 * @param {string} pattern a CAMO_PATTERN_KINDS name
 * @returns {THREE.DataTexture}
 */
export function camoBake(pattern) {
  const cached = bakes.get(pattern);
  if (cached) return cached;
  const bake = BAKERS[pattern] || BAKERS.woodland;
  const aa = 0.03;
  const data = new Uint8Array(CAMO_BAKE_SIZE * CAMO_BAKE_SIZE * 4);
  for (let y = 0; y < CAMO_BAKE_SIZE; y++) {
    const v = ((y + 0.5) / CAMO_BAKE_SIZE) * CAMO_BAKE_SPAN;
    for (let x = 0; x < CAMO_BAKE_SIZE; x++) {
      const u = ((x + 0.5) / CAMO_BAKE_SIZE) * CAMO_BAKE_SPAN;
      // z tracks u. A fractional slice (u * 0.37) shifts by a partial cell at the wrap and seams.
      const w = bake(u, v, u, aa);
      const o = (y * CAMO_BAKE_SIZE + x) * 4;
      data[o] = Math.round(clamp01(w[0]) * 255);
      data[o + 1] = Math.round(clamp01(w[1]) * 255);
      data[o + 2] = Math.round(clamp01(w[2]) * 255);
      data[o + 3] = Math.round(clamp01(w[3]) * 255);
    }
  }
  const tex = makeDataTexture(data, CAMO_BAKE_SIZE, 4, false, 2, `camo:${pattern}`);
  bakes.set(pattern, tex);
  return tex;
}

/** Drop this module's claim. The textures go away when nothing is using them. */
export function releaseCamoBakes() {
  bakeUsers = Math.max(0, bakeUsers - 1);
  if (bakeUsers > 0) return;
  for (const tex of bakes.values()) tex.dispose();
  bakes.clear();
}
