// The material class of the library and its shader extensions. Everything is a
// MeshStandardMaterial with the standard texture slots (map, normalMap,
// roughnessMap, …), so any consumer can treat it as one; onBeforeCompile only
// changes HOW the slots are read:
//
//   surface   albedo alpha is a tint mask: tinted texels show `tint × texture`
//             (normalised so the surface averages its tint), untinted texels
//             (mortar, rust, bare steel, nail heads) keep their own colour.
//   world     + world-space macro variation, grime near floors, crease dirt
//             and the baked sky visibility of the static world (CONTRACT 9.5).
//   detail    surface: a photographed micro surface (relief, tone, roughness)
//             tiled finer than the surface and faded out with distance
//             (detail.js). Never on the lite path; its code is only added to
//             a surface that has one.
//   finish    object-space triplanar detail (no UVs needed, real-world texel
//             density on any mesh), curvature-driven edge wear and cavity dirt.
//   sway      wind displacement by the `sway` vertex attribute.
//   camo      finish: a procedural camo pattern in place of the finish colour
//             (camo.js), one program per pattern kind. On the low preset
//             (`camoLite`) every kind shares one program that samples a baked
//             texture instead. Its code is only added to a camo material: a
//             finish without it compiles exactly as before.
//
// A clone keeps its extensions (copy() carries them).

import * as THREE from 'three';
import { CAMO_FRAG_PARS, CAMO_FRAG_PARS_LOW, CAMO_FRAG_APPLY, CAMO_FRAG_APPLY_LOW, CAMO_FRAG_ROUGH, CAMO_FRAG_METAL } from './camo.js';

/**
 * @typedef {object} ShaderFeatures
 * @property {'surface' | 'finish' | 'plain'} kind
 * @property {boolean} [world]
 * @property {boolean} [sway]
 * @property {boolean} [coatMetal] surface: grey tints read as bare metal (uniform blCoatMetal)
 * @property {boolean} [detail] surface: the close-range detail layer (detail.js; uniforms blDetailMap, blSurfDetail)
 * @property {boolean} [triplanar] finish: detail maps are projected in object space
 * @property {number} [camo] finish: the camo pattern kind drawn (1..5, camo.js; uniforms blCamo*); needs triplanar
 * @property {boolean} [camoLite] finish: low preset, sample the baked pattern (one shared program) instead of the procedural one
 */

const VERT_PARS = /* glsl */ `
#ifdef BL_WORLD
	attribute vec2 bake;
	varying vec3 vBlWorld;
	varying vec3 vBlWNormal;
	varying vec2 vBlBake;
#endif
#ifdef BL_SWAY
	attribute float sway;
	uniform float blTime;
	uniform vec2 blWindDir;
	uniform float blWindStrength;
#endif
#if defined( BL_TRIPLANAR ) || defined( BL_SURFACE )
	varying vec3 vBlObjPos;
	varying vec3 vBlObjNormal;
#endif
// Rotation and uniform scale: divide by the squared column lengths, then multiply.
vec3 blInvScale( mat3 m, vec3 v ) {
	return m * ( v / vec3( max( dot( m[ 0 ], m[ 0 ] ), 1e-8 ), max( dot( m[ 1 ], m[ 1 ] ), 1e-8 ), max( dot( m[ 2 ], m[ 2 ] ), 1e-8 ) ) );
}
`;

const VERT_BEGIN = /* glsl */ `
#if defined( BL_TRIPLANAR ) || defined( BL_SURFACE )
	{
		// Object space in real metres: the node's own scale is folded in, so a
		// scaled block-out still gets the right texel density.
		vec3 blScale = vec3( length( modelMatrix[ 0 ].xyz ), length( modelMatrix[ 1 ].xyz ), length( modelMatrix[ 2 ].xyz ) );
		#ifdef USE_INSTANCING
			blScale *= vec3( length( instanceMatrix[ 0 ].xyz ), length( instanceMatrix[ 1 ].xyz ), length( instanceMatrix[ 2 ].xyz ) );
		#endif
		vBlObjPos = position * blScale;
		vBlObjNormal = normal;
	}
#endif
#ifdef BL_SWAY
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
		// World-space push back into object space: the inverse of model * instance, applied model first.
		vec3 blBack = blInvScale( transpose( mat3( modelMatrix ) ), blPush );
		#ifdef USE_INSTANCING
			blBack = blInvScale( transpose( mat3( instanceMatrix ) ), blBack );
		#endif
		transformed += blBack;
	}
#endif
`;

const VERT_END = /* glsl */ `
#ifdef BL_WORLD
	{
		vec4 blWp = vec4( transformed, 1.0 );
		#ifdef USE_INSTANCING
			blWp = instanceMatrix * blWp;
		#endif
		blWp = modelMatrix * blWp;
		vBlWorld = blWp.xyz;
		vec3 blN = objectNormal;
		#ifdef USE_INSTANCING
			blN = blInvScale( mat3( instanceMatrix ), blN );
		#endif
		vBlWNormal = blInvScale( mat3( modelMatrix ), blN );
		vBlBake = bake;
	}
#endif
`;

const FRAG_PARS = /* glsl */ `
// Lite path for weak GPUs: the low preset leaves at most three spot lights in
// a scene, and three writes that count into the source as a literal.
#if NUM_SPOT_LIGHTS < 4
	#define BL_LITE
#endif
#ifdef BL_SURFACE
	uniform float blGain;
	uniform float blCoatMetal;
	uniform float blTileInv;
	varying vec3 vBlObjPos;
	varying vec3 vBlObjNormal;
#endif
#ifdef BL_WORLD
	uniform sampler2D blMacro;
	varying vec3 vBlWorld;
	varying vec3 vBlWNormal;
	varying vec2 vBlBake;
#endif
#ifdef BL_TRIPLANAR
	uniform vec4 blDetail;     // x repeats per metre, y albedo variation, z cavity dirt, w unused
	uniform vec4 blWear;       // x amount, y unused, z worn roughness, w worn metalness
	uniform vec4 blWearColor;  // rgb colour (linear), a = 1 when rgb multiplies the base colour instead
	varying vec3 vBlObjPos;
	varying vec3 vBlObjNormal;
#endif
`;

/** Replaces map_fragment + color_fragment for surfaces: the tint mask. */
const FRAG_SURFACE_COLOR = /* glsl */ `
#ifdef USE_MAP
	// Geometry without usable UVs (no uv attribute: every vertex reads 0, 0) is
	// box-projected in object space with the axis rule and texel density of
	// CONTRACT 9.5, so it still shows the surface instead of one flat texel.
	vec2 blUv = vMapUv;
	{
		vec2 blUvW = fwidth( vMapUv );
		if ( blUvW.x + blUvW.y < 1e-9 ) {
			vec3 blAn = abs( vBlObjNormal );
			blUv = ( blAn.y >= blAn.x && blAn.y >= blAn.z ? vBlObjPos.xz : ( blAn.x >= blAn.z ? vBlObjPos.zy : vBlObjPos.xy ) ) * blTileInv;
		}
	}
	// Every later chunk of the standard shader samples with the same coordinates.
	#define vNormalMapUv blUv
	#define vRoughnessMapUv blUv
	#define vMetalnessMapUv blUv
	#define vAoMapUv blUv
	vec4 blTexel = texture2D( map, blUv );
#else
	vec4 blTexel = vec4( 0.75, 0.75, 0.75, 1.0 );
#endif
vec3 blTint = diffuseColor.rgb;
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	blTint *= vColor.rgb;
#endif
#ifdef USE_COLOR_ALPHA
	diffuseColor.a *= vColor.a;
#endif
diffuseColor.rgb = mix( blTexel.rgb, blTexel.rgb * blTint * blGain, blTexel.a );
`;

/** Replaces metalnessmap_fragment for surfaces, then applies the world-space layer. */
const FRAG_SURFACE_METAL = /* glsl */ `
float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
	metalnessFactor *= texture2D( metalnessMap, vMetalnessMapUv ).b;
#endif
#ifdef BL_COAT_METAL
	{
		// An unpainted (grey) coat is bare galvanised metal; a coloured one is paint.
		float blHi = max( blTint.r, max( blTint.g, blTint.b ) );
		float blLo = min( blTint.r, min( blTint.g, blTint.b ) );
		float blSat = ( blHi - blLo ) / max( blHi, 1e-4 );
		metalnessFactor = max( metalnessFactor, blCoatMetal * blTexel.a * ( 1.0 - smoothstep( 0.28, 0.5, blSat ) ) );
	}
#endif
#if defined( BL_WORLD ) && defined( BL_LITE )
	{
		// Lite: only the baked crease dirt (no macro texture fetches).
		float blDirt = 1.0 - smoothstep( 0.2, 0.75, vBlBake.x );
		diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.8, 0.785, 0.77 ), blDirt );
		roughnessFactor = mix( roughnessFactor, max( roughnessFactor, 0.9 ), blDirt * 0.5 );
	}
#elif defined( BL_WORLD )
	{
		vec3 blWn = normalize( vBlWNormal );
		float blUp = abs( blWn.y );
		vec2 blMuv = blUp > 0.5 ? vBlWorld.xz : vec2( vBlWorld.x + vBlWorld.z, vBlWorld.y );
		vec4 blM1 = texture2D( blMacro, blMuv * 0.043 );
		vec4 blM2 = texture2D( blMacro, blMuv * 0.19 + vec2( 0.37, 0.61 ) );
		// Large-scale tone and a slight warm / cool drift break the repeat. Amplitudes raised
		// 0.24/0.12 -> 0.30/0.16 (wave21 stills: ground repeat readable at grazing on drydock);
		// still the same two taps, and medium+ already runs this path (lite is <4 spot lights).
		diffuseColor.rgb *= 1.0 + ( blM1.r - 0.5 ) * 0.30 + ( blM2.g - 0.5 ) * 0.16;
		diffuseColor.rgb *= mix( vec3( 1.035, 1.0, 0.955 ), vec3( 0.965, 1.0, 1.04 ), blM1.b );
		roughnessFactor = clamp( roughnessFactor + ( blM2.a - 0.5 ) * 0.22 + ( blM1.g - 0.5 ) * 0.1, 0.05, 1.0 );
		// Grime climbs walls from the floor (bake.y = metres above the ground) ...
		float blWall = 1.0 - smoothstep( 0.35, 0.75, blUp );
		float blGrime = blWall * ( 1.0 - smoothstep( 0.0, 0.1 + 0.55 * blM2.r, vBlBake.y ) ) * ( 0.5 + 0.5 * blM1.a );
		// ... and dirt settles where the sky is occluded (bake.x), strongest in creases.
		float blDirt = ( 1.0 - smoothstep( 0.2, 0.75, vBlBake.x ) ) * ( 0.3 + 0.7 * blM2.b );
		// Splash-back and dust are earth coloured; crease dirt only darkens (at most 25%).
		diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.66, 0.6, 0.52 ) + vec3( 0.022, 0.018, 0.013 ), blGrime * 0.85 );
		diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.78, 0.765, 0.75 ), blDirt );
		float blDark = clamp( blGrime + blDirt * 0.6, 0.0, 1.0 );
		roughnessFactor = mix( roughnessFactor, max( roughnessFactor, 0.9 ), blDark * 0.85 );
		metalnessFactor *= 1.0 - blDark * 0.7;
		// Fully exposed faces bleach a little.
		diffuseColor.rgb *= 1.0 + 0.05 * smoothstep( 0.75, 1.0, vBlBake.x ) * ( 1.0 - blGrime ) * blM2.g;
	}
#endif
`;

/** Appended to aomap_fragment for world materials: baked sky visibility as ambient occlusion. */
const FRAG_WORLD_AO = /* glsl */ `
#ifdef BL_WORLD
	{
		float blAo = clamp( vBlBake.x, 0.0, 1.0 );
		reflectedLight.indirectDiffuse *= blAo;
		#if defined( USE_ENVMAP ) && defined( STANDARD )
			reflectedLight.indirectSpecular *= computeSpecularOcclusion( saturate( dot( geometryNormal, geometryViewDir ) ), blAo, material.roughness );
		#endif
	}
#endif
`;

/** Replaces roughnessmap_fragment for finishes: triplanar mask, curvature wear, cavity dirt. */
const FRAG_FINISH_ROUGH = /* glsl */ `
#ifdef BL_LITE
float roughnessFactor = roughness;
vec3 blAn = abs( vBlObjNormal );
// Lite: one projection along the dominant axis, no curvature derivatives.
vec2 blUx = ( blAn.x >= blAn.y && blAn.x >= blAn.z ? vBlObjPos.zy : ( blAn.y >= blAn.z ? vBlObjPos.zx : vBlObjPos.xy ) ) * blDetail.x;
vec4 blMask = texture2D( roughnessMap, blUx );
float blCav = 0.0;
float blWorn = clamp( ( blMask.b - 1.0 + blWear.x * 0.3 ) * 5.0, 0.0, 1.0 );
diffuseColor.rgb *= 1.0 + ( blMask.r - 0.75 ) * blDetail.y * 1.3333;
diffuseColor.rgb = mix( diffuseColor.rgb, mix( blWearColor.rgb, diffuseColor.rgb * blWearColor.rgb, blWearColor.a ), blWorn );
roughnessFactor = mix( roughnessFactor, blWear.z, blWorn ) * blMask.g;
#else
float roughnessFactor = roughness;
vec3 blOn = normalize( vBlObjNormal );
vec3 blTw = max( abs( blOn ) - 0.18, 0.0 );
blTw *= blTw;
blTw /= blTw.x + blTw.y + blTw.z + 1e-5;
// u runs along object Z on the two side projections (grain follows the barrel).
vec2 blUx = vBlObjPos.zy * blDetail.x;
vec2 blUy = vBlObjPos.zx * blDetail.x + vec2( 0.31, 0.17 );
vec2 blUz = vBlObjPos.xy * blDetail.x + vec2( 0.67, 0.43 );
vec4 blMask = texture2D( roughnessMap, blUx ) * blTw.x + texture2D( roughnessMap, blUy ) * blTw.y + texture2D( roughnessMap, blUz ) * blTw.z;
vec3 blDpx = dFdx( vBlObjPos );
vec3 blDpy = dFdy( vBlObjPos );
float blE = dot( blDpx, blDpx );
float blG = dot( blDpy, blDpy );
float blF = dot( blDpx, blDpy );
float blFoot = blE + blG;
// Signed curvature in 1 / metres from the change of the normal across the pixel: > 0 on convex edges.
float blCurv = ( dot( dFdx( blOn ), blDpx ) + dot( dFdy( blOn ), blDpy ) ) / max( blFoot, 1e-14 );
float blNear = 1.0 - smoothstep( 4e-6, 6e-5, blFoot );
float blEdge = smoothstep( 30.0, 220.0, blCurv ) * blNear;
float blCav = smoothstep( 30.0, 220.0, - blCurv ) * blNear;
float blWorn = clamp( ( blMask.b - 1.0 + blWear.x * ( 0.3 + 1.5 * blEdge ) ) * 5.0, 0.0, 1.0 );
diffuseColor.rgb *= 1.0 + ( blMask.r - 0.75 ) * blDetail.y * 1.3333;
diffuseColor.rgb *= 1.0 - blCav * blDetail.z;
diffuseColor.rgb = mix( diffuseColor.rgb, mix( blWearColor.rgb, diffuseColor.rgb * blWearColor.rgb, blWearColor.a ), blWorn );
roughnessFactor = mix( roughnessFactor, blWear.z, blWorn ) * blMask.g;
roughnessFactor = min( 1.0, roughnessFactor + blCav * 0.25 );
#endif
`;

const FRAG_FINISH_METAL = /* glsl */ `
metalnessFactor = mix( metalnessFactor, blWear.w, blWorn ) * ( 1.0 - blCav * 0.5 );
`;

/** Replaces normal_fragment_maps for finishes: triplanar normal, carried to view space through the pixel's own derivatives. */
const FRAG_FINISH_NORMAL = /* glsl */ `
#ifndef BL_LITE
{
	vec2 blNx = texture2D( normalMap, blUx ).xy * 2.0 - 1.0;
	vec2 blNy = texture2D( normalMap, blUy ).xy * 2.0 - 1.0;
	vec2 blNz = texture2D( normalMap, blUz ).xy * 2.0 - 1.0;
	// Object-space tilt: each projection's tangent axes are object axes.
	vec3 blTilt = ( vec3( 0.0, blNx.y, blNx.x ) * blTw.x + vec3( blNy.y, 0.0, blNy.x ) * blTw.y + vec3( blNz.x, blNz.y, 0.0 ) * blTw.z ) * normalScale.x;
	float blDet = blE * blG - blF * blF;
	if ( blDet > 1e-26 ) {
		// Express the tilt in the surface basis (dP/dx, dP/dy) and rebuild it from
		// the same basis in view space: exact under skinning and instancing.
		float blTa = dot( blTilt, blDpx );
		float blTb = dot( blTilt, blDpy );
		vec2 blAb = vec2( blG * blTa - blF * blTb, blE * blTb - blF * blTa ) / blDet;
		vec3 blVx = dFdx( vViewPosition );
		vec3 blVy = dFdy( vViewPosition );
		vec3 blTiltView = - ( blAb.x * blVx + blAb.y * blVy );
		float blS2 = ( dot( blVx, blVx ) + dot( blVy, blVy ) ) / max( blFoot, 1e-14 );
		normal = normalize( normal + blTiltView * inversesqrt( max( blS2, 1e-12 ) ) );
	}
}
#endif
`;

/**
 * The close-range detail layer of a surface (feature `detail`, detail.js): only added to a surface
 * that has a detail class, so every other program compiles exactly as before. Left out on the lite
 * path (low). R, G relief and B tone are centred on 0.5; full strength within 1.5 m, gone by 4 m.
 */
const DETAIL_PARS = /* glsl */ `
#if defined( BL_DETAIL ) && !defined( BL_LITE )
	#define BL_DETAIL_ON
	uniform sampler2D blDetailMap;
	uniform vec4 blSurfDetail; // x detail repeats per surface repeat, y relief, z tone, w roughness
#endif
`;
const DETAIL_DECLARE = /* glsl */ `
#ifdef BL_DETAIL_ON
	vec3 blDet = vec3( 0.0 );
#endif
`;
const SURFACE_TEXEL = '	vec4 blTexel = texture2D( map, blUv );\n';
const DETAIL_FETCH = /* glsl */ `	#ifdef BL_DETAIL_ON
		blDet = ( texture2D( blDetailMap, blUv * blSurfDetail.x ).xyz - 0.5 ) * ( 1.0 - smoothstep( 1.5, 4.0, length( vViewPosition ) ) );
	#endif
`;
const DETAIL_TONE = /* glsl */ `#ifdef BL_DETAIL_ON
	diffuseColor.rgb *= 1.0 + blDet.z * 2.0 * blSurfDetail.z;
#endif
`;
const DETAIL_ROUGH = /* glsl */ `#ifdef BL_DETAIL_ON
	// Pits and grit are rougher than the surface around them.
	roughnessFactor = clamp( roughnessFactor * ( 1.0 - blDet.z * 2.0 * blSurfDetail.w ), 0.04, 1.0 );
#endif
`;

/** The surface colour chunk, with the detail layer's fetch and tone when `detail`. */
function surfaceColorChunk(detail) {
  if (!detail) return FRAG_SURFACE_COLOR;
  if (!FRAG_SURFACE_COLOR.includes(SURFACE_TEXEL)) throw new Error('materials: the surface colour chunk no longer samples blTexel');
  return `${DETAIL_DECLARE}${FRAG_SURFACE_COLOR.replace(SURFACE_TEXEL, SURFACE_TEXEL + DETAIL_FETCH)}${DETAIL_TONE}`;
}

/** three's normal_fragment_maps with the detail relief added to the surface's own (tangent space, same UV frame). */
function detailNormalChunk() {
  const chunk = THREE.ShaderChunk.normal_fragment_maps;
  const needle = 'mapN.xy *= normalScale;';
  if (!chunk.includes(needle)) throw new Error('materials: three shader chunk normal_fragment_maps no longer scales mapN.xy');
  return chunk.replace(needle, `${needle}\n\t#ifdef BL_DETAIL_ON\n\t\tmapN.xy += blDet.xy * 2.0 * blSurfDetail.y;\n\t#endif`);
}

function replaceOnce(source, needle, replacement, where) {
  if (!source.includes(needle)) throw new Error(`materials: three shader chunk "${needle}" not found in the ${where} shader`);
  return source.replace(needle, replacement);
}

/**
 * Apply the extensions to a shader about to be compiled.
 * @param {{uniforms: object, vertexShader: string, fragmentShader: string}} shader
 * @param {ShaderFeatures} features
 * @param {Record<string, {value: unknown}>} uniforms shared uniform objects, merged in by reference
 */
export function applyShaderFeatures(shader, features, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  const defines = [];
  if (features.kind === 'surface') defines.push('#define BL_SURFACE');
  if (features.world) defines.push('#define BL_WORLD');
  if (features.sway) defines.push('#define BL_SWAY');
  if (features.coatMetal) defines.push('#define BL_COAT_METAL');
  const detail = !!features.detail && features.kind === 'surface';
  if (detail) defines.push('#define BL_DETAIL');
  if (features.triplanar) defines.push('#define BL_TRIPLANAR');
  const camo = features.camo && features.triplanar ? features.camo : 0;
  // Low samples a bake (BL_CAMO_BAKE) and does not define BL_CAMO_KIND: one program for every kind.
  const camoLow = !!(camo && features.camoLite);
  if (camo) defines.push('#define BL_CAMO', camoLow ? '#define BL_CAMO_BAKE' : `#define BL_CAMO_KIND ${camo}`);
  const head = `${defines.join('\n')}\n`;

  let vs = shader.vertexShader;
  vs = replaceOnce(vs, '#include <common>', `${head}#include <common>\n${VERT_PARS}`, 'vertex');
  vs = replaceOnce(vs, '#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BEGIN}`, 'vertex');
  vs = replaceOnce(vs, '#include <project_vertex>', `#include <project_vertex>\n${VERT_END}`, 'vertex');
  shader.vertexShader = vs;

  let fs = shader.fragmentShader;
  fs = replaceOnce(fs, '#include <common>', `${head}#include <common>\n${FRAG_PARS}${detail ? DETAIL_PARS : ''}${camo ? (camoLow ? CAMO_FRAG_PARS_LOW : CAMO_FRAG_PARS) : ''}`, 'fragment');
  if (features.kind === 'surface') {
    fs = replaceOnce(fs, '#include <map_fragment>', surfaceColorChunk(detail), 'fragment');
    fs = replaceOnce(fs, '#include <color_fragment>', '', 'fragment');
    fs = replaceOnce(fs, '#include <metalnessmap_fragment>', detail ? DETAIL_ROUGH + FRAG_SURFACE_METAL : FRAG_SURFACE_METAL, 'fragment');
    fs = replaceOnce(fs, '#include <aomap_fragment>', `#include <aomap_fragment>\n${FRAG_WORLD_AO}`, 'fragment');
    if (detail) fs = replaceOnce(fs, '#include <normal_fragment_maps>', detailNormalChunk(), 'fragment');
  }
  if (features.triplanar) {
    // The camo pattern comes first (both paths: the loadout preview stage is always lite), so the
    // finish's tone, cavity and wear act on it; a finish without a camo gets none of its code.
    fs = replaceOnce(fs, '#include <roughnessmap_fragment>', camo ? `${camoLow ? CAMO_FRAG_APPLY_LOW : CAMO_FRAG_APPLY}${FRAG_FINISH_ROUGH}${CAMO_FRAG_ROUGH}` : FRAG_FINISH_ROUGH, 'fragment');
    fs = replaceOnce(fs, '#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${camo ? CAMO_FRAG_METAL : ''}${FRAG_FINISH_METAL}`, 'fragment');
    fs = replaceOnce(fs, '#include <normal_fragment_maps>', FRAG_FINISH_NORMAL, 'fragment');
  }
  shader.fragmentShader = fs;
}

/** @param {ShaderFeatures} f */
function featureKey(f) {
  // kL is the shared low program. A kind number is the procedural program (medium and above).
  const camo = f.camo && f.triplanar ? (f.camoLite ? 'kL' : `k${f.camo}`) : '';
  return `bl:${f.kind}:${f.world ? 'w' : ''}${f.sway ? 's' : ''}${f.coatMetal ? 'c' : ''}${f.detail ? 'd' : ''}${f.triplanar ? 't' : ''}${camo}`;
}

/**
 * MeshStandardMaterial plus the library's shader features. `type` stays
 * 'MeshStandardMaterial', so three picks its standard shader and every
 * renderer feature (lights, fog, shadows, skinning, instancing) still applies.
 */
export class LibraryMaterial extends THREE.MeshStandardMaterial {
  /**
   * @param {THREE.MeshStandardMaterialParameters} [params]
   * @param {ShaderFeatures} [features]
   * @param {Record<string, {value: unknown}>} [uniforms]
   */
  constructor(params, features, uniforms) {
    super(params);
    /** @type {ShaderFeatures} */
    this.blFeatures = features || { kind: 'plain' };
    /** @type {Record<string, {value: unknown}>} */
    this.blUniforms = uniforms || {};
    // CONTRACT 9.5: the scope lens may draw this material's meshes depth-first. True while the
    // library's own shader is the whole story: no sway (it moves vertices) and no hook of the
    // caller's (glass). The engine checks the rest (opacity, alpha test, depth flags) at draw time;
    // whoever patches a clone to move vertices or discard sets it false (or replaces userData).
    this.userData.lensOccluder = !this.blFeatures.sway && !Object.prototype.hasOwnProperty.call(this, 'onBeforeCompile');
  }

  onBeforeCompile(shader) {
    const f = this.blFeatures;
    if (f.kind === 'plain' && !f.sway) return;
    applyShaderFeatures(shader, f, this.blUniforms);
  }

  customProgramCacheKey() {
    return featureKey(this.blFeatures);
  }

  copy(source) {
    super.copy(source);
    if (source.blFeatures) {
      this.blFeatures = source.blFeatures;
      this.blUniforms = source.blUniforms;
    }
    return this;
  }
}
