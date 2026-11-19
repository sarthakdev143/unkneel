// The scan soldier's material: the baked colour, normal and roughness/metal atlas on the standard
// shader, plus what the procedural soldier's material does for gameplay (kitMaterial.js): the
// screen-space dissolve of corpses (kitFade) and the enemy highlight (kitRim, kitRimFar: the edge
// glow and the lift out of the shade). kitTeam = 1 turns the woodland print desert tan for Bravo
// (DESERT): only real colours where green leads, never a grey (metal, grey straps and webbing,
// soles) nor the red-led skin.

import * as THREE from 'three';
import { KIT_RIM_GLSL, KIT_LIFT_GLSL, ANCHOR_LIFT } from './kitMaterial.js';

const FRAG_PARS = /* glsl */ `
uniform float kitFade;
uniform vec4 kitRim;
uniform float kitRimFar;
uniform float kitTeam;
`;

const FRAG_FADE = /* glsl */ `
if ( kitFade < 0.999 ) {
	vec2 kitCell = floor( gl_FragCoord.xy );
	float kitDither = fract( sin( dot( kitCell, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
	if ( kitDither > kitFade ) discard;
}
`;

/**
 * Team BRAVO's desert tint of the woodland print (linear colour): where green leads (`lead`: the
 * green channel within 6 % of the top, by `leadRamp`) and the colour is a colour at all (`sat`:
 * chroma over brightness, measured on square roots of the linear channels, near the sRGB values,
 * so a dark grey does not pass for a colour), it becomes a tan of the same luminance (`tan`). The
 * saturation gate keeps the gear's greys as they are: metal, grey straps and webbing, soles (the
 * green lead alone let a grey through whenever its green was a hair the highest). A pale grey is
 * the print's pale patch, uniform fabric, and is tinted (`bright`: linear luminance): on the scan's
 * atlas every grey of the gear is darker than 0.15, the print's pale patches run to 0.3.
 */
export const DESERT = Object.freeze({ lead: 0.94, leadRamp: 0.02, sat: Object.freeze([0.07, 0.13]), bright: Object.freeze([0.15, 0.2]), tan: Object.freeze([1.32, 1.06, 0.7]) });

const smooth = (a, b, t) => {
  const u = b > a ? Math.max(0, Math.min(1, (t - a) / (b - a))) : t >= a ? 1 : 0;
  return u * u * (3 - 2 * u);
};

/** DESERT on one linear colour, as the shader does it (tests, tools). @param {number[]} out */
export function desertShift(r, g, b, out) {
  const green = g - Math.max(r, b) * DESERT.lead;
  const top = Math.sqrt(Math.max(r, g, b));
  const sat = (top - Math.sqrt(Math.min(r, g, b))) / Math.max(top, 1e-4);
  const L = r * 0.299 + g * 0.587 + b * 0.114;
  const k = smooth(0, DESERT.leadRamp, green) * Math.max(smooth(DESERT.sat[0], DESERT.sat[1], sat), smooth(DESERT.bright[0], DESERT.bright[1], L));
  out[0] = r + (L * DESERT.tan[0] - r) * k;
  out[1] = g + (L * DESERT.tan[1] - g) * k;
  out[2] = b + (L * DESERT.tan[2] - b) * k;
  return out;
}

const f = (n) => (Number.isInteger(n) ? `${n}.0` : `${n}`);
const FRAG_TEAM = /* glsl */ `
if ( kitTeam > 0.5 ) {
	vec3 kc = diffuseColor.rgb;
	float kGreen = kc.g - max( kc.r, kc.b ) * ${f(DESERT.lead)};
	vec3 kq = sqrt( max( kc, vec3( 0.0 ) ) );
	float kTop = max( kq.r, max( kq.g, kq.b ) );
	float kSat = ( kTop - min( kq.r, min( kq.g, kq.b ) ) ) / max( kTop, 1e-4 );
	float kL = dot( kc, vec3( 0.299, 0.587, 0.114 ) );
	float kMask = smoothstep( 0.0, ${f(DESERT.leadRamp)}, kGreen ) * max( smoothstep( ${f(DESERT.sat[0])}, ${f(DESERT.sat[1])}, kSat ), smoothstep( ${f(DESERT.bright[0])}, ${f(DESERT.bright[1])}, kL ) );
	diffuseColor.rgb = mix( kc, vec3( kL * ${f(DESERT.tan[0])}, kL * ${f(DESERT.tan[1])}, kL * ${f(DESERT.tan[2])} ), kMask );
}
`;

const ANCHOR_PARS = '#include <common>';
const ANCHOR_MAP = '#include <map_fragment>';
const ANCHOR_EMISSIVE = '#include <emissivemap_fragment>';

function patch(shader, material) {
  const fs = shader.fragmentShader;
  if (!fs.includes(ANCHOR_PARS) || !fs.includes(ANCHOR_MAP) || !fs.includes(ANCHOR_EMISSIVE) || !fs.includes(ANCHOR_LIFT)) {
    throw new Error('characters: the standard shader no longer has the chunks the scan material extends');
  }
  shader.uniforms.kitFade = material.userData.kitFade;
  shader.uniforms.kitRim = material.userData.kitRim;
  shader.uniforms.kitRimFar = material.userData.kitRimFar;
  shader.uniforms.kitTeam = material.userData.kitTeam;
  shader.fragmentShader = fs
    .replace(ANCHOR_PARS, `${ANCHOR_PARS}\n${FRAG_PARS}`)
    .replace(ANCHOR_MAP, `${FRAG_FADE}\n${ANCHOR_MAP}\n${FRAG_TEAM}`)
    .replace(ANCHOR_EMISSIVE, `${ANCHOR_EMISSIVE}\n${KIT_RIM_GLSL}`)
    .replace(ANCHOR_LIFT, `${KIT_LIFT_GLSL}\n${ANCHOR_LIFT}`);
}

/**
 * @param {{color: THREE.Texture, normal: THREE.Texture, orm: THREE.Texture}} textures the atlas of one LOD
 * @param {0|1|2} team
 */
export function createScanMaterial(textures, team) {
  /** @type {any} */
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1 });
  mat.name = 'soldier-scan';
  setScanTextures(mat, textures);
  mat.userData = {
    kitFade: { value: 1 },
    kitRim: { value: new THREE.Vector4(0, 0, 0, 0) },
    kitRimFar: { value: 0 },
    kitTeam: { value: team === 2 ? 1 : 0 },
    scan: true,
  };
  mat.onBeforeCompile = function onBeforeCompile(shader) {
    patch(shader, this);
  };
  mat.customProgramCacheKey = () => 'soldier-scan';
  return mat;
}

/** Swap in another LOD's atlas (same maps present, so the program stays). */
export function setScanTextures(mat, textures) {
  mat.map = textures.color;
  mat.normalMap = textures.normal;
  mat.roughnessMap = textures.orm; // glTF: roughness in G
  mat.metalnessMap = textures.orm; // metal in B
}

/** @param {any} mat @param {0|1|2} team */
export function setScanTeam(mat, team) {
  mat.userData.kitTeam.value = team === 2 ? 1 : 0;
}
