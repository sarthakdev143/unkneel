// The soldier's material. One draw call covers cloth, nylon, leather, rubber,
// polymer and the goggle lens: the base is the shared `fabric` finish of
// ctx.materials (object-space weave that sticks to the skinned cloth), and a
// per-vertex `surf` attribute tells the shader how rough each part is, how much
// weave it shows, where the cloth folds and where the camouflage print goes.
// Without ctx.materials the same shader runs on a plain standard material.

import * as THREE from 'three';

const VERT_PARS = /* glsl */ `
attribute vec4 surf;
varying vec4 vSurf;
varying vec3 vKitPos;
`;

const VERT_MAIN = /* glsl */ `
vSurf = surf;
vKitPos = position;
`;

const FRAG_PARS = /* glsl */ `
varying vec4 vSurf;
varying vec3 vKitPos;
uniform float kitFade;
uniform vec4 kitRim;
float kitHash( vec3 p ) {
	p = fract( p * 0.3183099 + 0.1 );
	p *= 17.0;
	return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float kitNoise( vec3 x ) {
	vec3 i = floor( x );
	vec3 f = fract( x );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix(
		mix( mix( kitHash( i ), kitHash( i + vec3( 1.0, 0.0, 0.0 ) ), f.x ), mix( kitHash( i + vec3( 0.0, 1.0, 0.0 ) ), kitHash( i + vec3( 1.0, 1.0, 0.0 ) ), f.x ), f.y ),
		mix( mix( kitHash( i + vec3( 0.0, 0.0, 1.0 ) ), kitHash( i + vec3( 1.0, 0.0, 1.0 ) ), f.x ), mix( kitHash( i + vec3( 0.0, 1.0, 1.0 ) ), kitHash( i + vec3( 1.0, 1.0, 1.0 ) ), f.x ), f.y ),
		f.z );
}
`;

/** Runs after the standard roughness / metalness / normal chunks and before lighting. */
const FRAG_MAIN = /* glsl */ `
{
	// Corpses dissolve through a fine screen-space grain: no blending, no sorting, same program.
	if ( kitFade < 0.999 ) {
		vec2 kitCell = floor( gl_FragCoord.xy );
		float kitDither = fract( sin( dot( kitCell, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
		if ( kitDither > kitFade ) discard;
	}
	// Hard parts keep the cloth shader but lose the weave.
	normal = normalize( mix( nonPerturbedNormal, normal, vSurf.y ) );
	roughnessFactor = clamp( roughnessFactor * vSurf.x, 0.045, 1.0 );

	// Camouflage: two extra tones of the kit colour in soft blotches. It lives in
	// bind-pose space, so the print moves with the cloth.
	if ( vSurf.w > 0.01 ) {
		vec3 kq = vKitPos * vec3( 13.0, 9.0, 13.0 );
		float kWarp = kitNoise( kq * 2.3 + 4.1 );
		float k1 = kitNoise( kq + kWarp * 0.9 );
		float k2 = kitNoise( kq * 1.9 + 17.3 - kWarp * 0.6 );
		float kw1 = max( 0.025, fwidth( k1 ) * 1.5 );
		float kw2 = max( 0.025, fwidth( k2 ) * 1.5 );
		float kDark = smoothstep( 0.56 - kw1, 0.56 + kw1, k1 );
		float kLight = smoothstep( 0.62 - kw2, 0.62 + kw2, k2 ) * ( 1.0 - kDark );
		vec3 kTone = mix( vec3( 1.0 ), vec3( 0.68, 0.7, 0.66 ), kDark * vSurf.w );
		kTone = mix( kTone, vec3( 1.2, 1.18, 1.1 ), kLight * vSurf.w );
		diffuseColor.rgb *= kTone;
	}

	// Soft folds: a warped pair of oblique ripples in bind-pose space, strongest
	// where the vertex data says the cloth bunches (joints, blouse, crotch).
	if ( vSurf.z > 0.01 ) {
		float kPhase = kitNoise( vKitPos * 8.0 ) * 6.2832;
		float kAmp = 0.5 + kitNoise( vKitPos * 5.0 + 9.7 );
		vec3 kd1 = vec3( 0.4, 1.0, 0.25 ) * 58.0;
		vec3 kd2 = vec3( -0.5, 1.0, -0.35 ) * 93.0;
		float ka1 = dot( vKitPos, kd1 ) + kPhase;
		float ka2 = dot( vKitPos, kd2 ) + kPhase * 1.7 + 2.0;
		float kh = sin( ka1 ) * 0.62 + sin( ka2 ) * 0.38;
		vec3 kTilt = - ( kd1 * cos( ka1 ) * 0.62 + kd2 * cos( ka2 ) * 0.38 ) * ( 0.0052 * vSurf.z * kAmp );
		vec3 kDpx = dFdx( vKitPos );
		vec3 kDpy = dFdy( vKitPos );
		float kE = dot( kDpx, kDpx );
		float kG = dot( kDpy, kDpy );
		float kF = dot( kDpx, kDpy );
		float kDet = kE * kG - kF * kF;
		if ( kDet > 1e-26 ) {
			// Tilt in the surface basis of the bind pose, rebuilt from the same basis
			// in view space: correct on every bone without tangents.
			float kTa = dot( kTilt, kDpx );
			float kTb = dot( kTilt, kDpy );
			vec2 kAb = vec2( kG * kTa - kF * kTb, kE * kTb - kF * kTa ) / kDet;
			vec3 kVx = dFdx( vViewPosition );
			vec3 kVy = dFdy( vViewPosition );
			float kS2 = ( dot( kVx, kVx ) + dot( kVy, kVy ) ) / max( kE + kG, 1e-14 );
			// Past a few metres the ripples are smaller than a pixel: fade them out instead of letting them sparkle.
			float kNear = 1.0 - smoothstep( 1e-4, 1e-3, kE + kG );
			normal = normalize( normal - ( kAb.x * kVx + kAb.y * kVy ) * inversesqrt( max( kS2, 1e-12 ) ) * kNear );
			diffuseColor.rgb *= 1.0 - 0.26 * vSurf.z * kAmp * ( 0.5 - 0.5 * kh ) * kNear;
		}
	}
}
`;

/**
 * Enemy highlight: an edge glow (view-angle rim) added to the emitted light, so an enemy's
 * silhouette reads against a busy or shaded background at any resolution. kitRim = (rgb, strength);
 * a strength of 0 (team mates, the setting off) costs one branch.
 */
const FRAG_RIM = /* glsl */ `
if ( kitRim.a > 0.0 ) {
	float kitFacing = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
	float kitEdge = pow( 1.0 - kitFacing, 3.5 );
	// a whisper of fill so a soldier facing you still reads, the rest on the silhouette edge
	totalEmissiveRadiance += kitRim.rgb * ( kitRim.a * ( 0.035 + 1.6 * kitEdge ) );
}
`;

/** The rim, shared with the scan soldier's material (scanMaterial.js). */
export const KIT_RIM_GLSL = FRAG_RIM;

const ANCHOR_VERT_PARS = '#include <common>';
const ANCHOR_VERT_MAIN = '#include <begin_vertex>';
const ANCHOR_FRAG_MAIN = '#include <clearcoat_normal_fragment_begin>';
const ANCHOR_FRAG_EMISSIVE = '#include <emissivemap_fragment>';

function patch(shader, material) {
  const { vertexShader: vs, fragmentShader: fs } = shader;
  if (!vs.includes(ANCHOR_VERT_PARS) || !vs.includes(ANCHOR_VERT_MAIN) || !fs.includes(ANCHOR_VERT_PARS) || !fs.includes(ANCHOR_FRAG_MAIN) || !fs.includes(ANCHOR_FRAG_EMISSIVE)) {
    throw new Error('characters: the standard shader no longer has the chunks the soldier material extends');
  }
  shader.uniforms.kitFade = material.userData.kitFade;
  shader.uniforms.kitRim = material.userData.kitRim;
  shader.vertexShader = vs.replace(ANCHOR_VERT_PARS, `${ANCHOR_VERT_PARS}\n${VERT_PARS}`).replace(ANCHOR_VERT_MAIN, `${ANCHOR_VERT_MAIN}\n${VERT_MAIN}`);
  shader.fragmentShader = fs
    .replace(ANCHOR_VERT_PARS, `${ANCHOR_VERT_PARS}\n${FRAG_PARS}`)
    .replace(ANCHOR_FRAG_MAIN, `${FRAG_MAIN}\n${ANCHOR_FRAG_MAIN}`)
    .replace(ANCHOR_FRAG_EMISSIVE, `${ANCHOR_FRAG_EMISSIVE}\n${FRAG_RIM}`);
}

/**
 * @param {any} ctx
 * @returns {{create: () => THREE.MeshStandardMaterial, sync: () => void, warmup: () => Promise<void>, dispose: () => void, usesFinish: () => boolean}}
 */
export function createKitMaterials(ctx) {
  /** @type {Set<THREE.MeshStandardMaterial>} */
  const live = new Set();
  /** @type {THREE.MeshStandardMaterial|null} */
  let finish = null;
  let finishTried = false;

  function source() {
    if (finishTried) return finish;
    finishTried = true;
    try {
      // A white tint: the kit colour comes from the vertex colours.
      finish = ctx?.materials?.getFinish?.('fabric', { tint: 0xffffff, wear: 0.34 }) || null;
    } catch (err) {
      ctx?.debug?.reportError?.('characters', err);
      finish = null;
    }
    return finish;
  }

  function create() {
    const src = source();
    /** @type {any} */
    const mat = src ? src.clone() : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
    mat.name = 'soldier';
    mat.vertexColors = true;
    mat.userData = { kitFade: { value: 1 }, kitRim: { value: new THREE.Vector4(0, 0, 0, 0) }, fromFinish: !!src };
    const baseCompile = mat.onBeforeCompile;
    const baseKey = mat.customProgramCacheKey;
    mat.onBeforeCompile = function onBeforeCompile(shader, renderer) {
      baseCompile.call(this, shader, renderer);
      patch(shader, this);
    };
    mat.customProgramCacheKey = function customProgramCacheKey() {
      return `${baseKey.call(this)}|soldier`;
    };
    live.add(mat);
    return mat;
  }

  /** The library swaps regenerated textures into its own materials; carry them over to the clones. */
  function sync() {
    if (!finish) return;
    for (const mat of live) {
      if (mat.normalMap === finish.normalMap && mat.roughnessMap === finish.roughnessMap && mat.map === finish.map) continue;
      const shape = !!mat.normalMap !== !!finish.normalMap || !!mat.roughnessMap !== !!finish.roughnessMap || !!mat.map !== !!finish.map;
      mat.normalMap = finish.normalMap;
      mat.roughnessMap = finish.roughnessMap;
      mat.map = finish.map;
      if (shape) mat.needsUpdate = true;
    }
  }

  return {
    create,
    sync,
    usesFinish: () => !!source(),
    async warmup() {
      try {
        await ctx?.materials?.warmup?.(['finish:fabric']);
      } catch (err) {
        ctx?.debug?.reportError?.('characters', err);
      }
      sync();
    },
    release(mat) {
      live.delete(mat);
      mat.dispose();
    },
    dispose() {
      for (const mat of live) mat.dispose();
      live.clear();
    },
  };
}
