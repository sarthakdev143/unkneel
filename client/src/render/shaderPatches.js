// Small, guarded edits to three's shared shader chunks. They apply to every
// lit material compiled after engine.init (the engine is the second subsystem
// to initialise, before anything creates a mesh) and are undone on dispose.
// Each patch is a no-op when the chunk no longer contains the expected text
// (after a three upgrade): the result is then stock three behaviour, never a
// broken shader.

import { ShaderChunk } from 'three';

const RE_DIRECT = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
const SPOT_BEGIN = '#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )';
const LOOP_END = '#pragma unroll_loop_end';
const SHADOW_RETURN = 'return mix( 1.0, shadow, shadowIntensity );';

/** @type {Map<string, string>} chunk name -> original source */
const originals = new Map();

function replaceChunk(name, next) {
  if (!originals.has(name)) originals.set(name, ShaderChunk[name]);
  ShaderChunk[name] = next;
}

/**
 * The light pool keeps nine spot lights in the scene at all times, most of
 * them at intensity 0 or out of range of a given pixel. Stock three evaluates
 * the full BRDF for each regardless; skipping lights that contribute nothing
 * removes most of that per-pixel cost and changes no pixel.
 */
function skipDarkSpotLights() {
  const src = ShaderChunk.lights_fragment_begin;
  const start = src.indexOf(SPOT_BEGIN);
  if (start < 0) return false;
  const end = src.indexOf(LOOP_END, start);
  const at = src.indexOf(RE_DIRECT, start);
  if (end < 0 || at < 0 || at > end) return false;
  replaceChunk('lights_fragment_begin', `${src.slice(0, at)}if ( directLight.visible ) ${src.slice(at)}`);
  return true;
}

/**
 * The sun shadow map covers a box around the camera. Stock three cuts the
 * shadow off at the edge of that box with a hard line; this fades it out over
 * the last 7% instead.
 */
function fadeShadowEdge() {
  const src = ShaderChunk.shadowmap_pars_fragment;
  // The first getShadow() in the chunk is the PCF variant, the only filter the engine uses.
  const at = src.indexOf(SHADOW_RETURN);
  if (at < 0 || !src.slice(0, at).includes('SHADOWMAP_TYPE_PCF')) return false;
  const fade = `vec2 engineShadowEdge = min( shadowCoord.xy, 1.0 - shadowCoord.xy );
			shadow = mix( 1.0, shadow, smoothstep( 0.0, 0.07, min( engineShadowEdge.x, engineShadowEdge.y ) ) );
			`;
  replaceChunk('shadowmap_pars_fragment', src.slice(0, at) + fade + src.slice(at));
  return true;
}

/**
 * The lite path for weak GPUs. The low preset keeps at most three spot lights
 * in a scene (lightPool.setLimits), and three writes the light count into
 * every lit shader as a literal number, so "NUM_SPOT_LIGHTS < 4" is a
 * compile-time switch that needs no extra define on any material: the sun
 * shadow is then one hardware-filtered tap instead of five rotated ones.
 */
function liteShadowTaps() {
  const src = ShaderChunk.shadowmap_pars_fragment;
  const begin = src.indexOf('shadow = (');
  if (begin < 0) return false;
  const endMark = ') * 0.2;';
  const end = src.indexOf(endMark, begin);
  if (end < 0 || !src.slice(0, begin).includes('SHADOWMAP_TYPE_PCF')) return false;
  const stop = end + endMark.length;
  const full = src.slice(begin, stop);
  const lite = `#if NUM_SPOT_LIGHTS < 4
				shadow = texture( shadowMap, shadowCoord.xyz );
				#else
				${full}
				#endif`;
  replaceChunk('shadowmap_pars_fragment', src.slice(0, begin) + lite + src.slice(stop));
  return true;
}

/**
 * @returns {string[]} names of the patches that could not be applied
 */
export function applyShaderPatches() {
  if (originals.size > 0) return [];
  const failed = [];
  if (!skipDarkSpotLights()) failed.push('skipDarkSpotLights');
  if (!fadeShadowEdge()) failed.push('fadeShadowEdge');
  if (!liteShadowTaps()) failed.push('liteShadowTaps');
  return failed;
}

export function restoreShaderPatches() {
  for (const [name, source] of originals) ShaderChunk[name] = source;
  originals.clear();
}
