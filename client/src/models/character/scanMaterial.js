// The scan soldier's material: the baked colour, normal and roughness/metal atlas on the standard
// shader, plus what the procedural soldier's material does for gameplay (kitMaterial.js): the
// screen-space dissolve of corpses (kitFade) and the enemy edge glow (kitRim). kitTeam = 1 turns the
// woodland print desert tan for Bravo: only colours where green leads (cloth, webbing, helmet,
// boots), never the red-led skin.

import * as THREE from 'three';
import { KIT_RIM_GLSL } from './kitMaterial.js';

const FRAG_PARS = /* glsl */ `
uniform float kitFade;
uniform vec4 kitRim;
uniform float kitTeam;
`;

const FRAG_FADE = /* glsl */ `
if ( kitFade < 0.999 ) {
	vec2 kitCell = floor( gl_FragCoord.xy );
	float kitDither = fract( sin( dot( kitCell, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
	if ( kitDither > kitFade ) discard;
}
`;

const FRAG_TEAM = /* glsl */ `
if ( kitTeam > 0.5 ) {
	vec3 kc = diffuseColor.rgb;
	float kGreen = kc.g - max( kc.r, kc.b ) * 0.94;
	float kMask = smoothstep( 0.0, 0.02, kGreen );
	float kL = dot( kc, vec3( 0.299, 0.587, 0.114 ) );
	diffuseColor.rgb = mix( kc, vec3( kL * 1.32, kL * 1.06, kL * 0.7 ), kMask );
}
`;

const ANCHOR_PARS = '#include <common>';
const ANCHOR_MAP = '#include <map_fragment>';
const ANCHOR_EMISSIVE = '#include <emissivemap_fragment>';

function patch(shader, material) {
  const fs = shader.fragmentShader;
  if (!fs.includes(ANCHOR_PARS) || !fs.includes(ANCHOR_MAP) || !fs.includes(ANCHOR_EMISSIVE)) {
    throw new Error('characters: the standard shader no longer has the chunks the scan material extends');
  }
  shader.uniforms.kitFade = material.userData.kitFade;
  shader.uniforms.kitRim = material.userData.kitRim;
  shader.uniforms.kitTeam = material.userData.kitTeam;
  shader.fragmentShader = fs
    .replace(ANCHOR_PARS, `${ANCHOR_PARS}\n${FRAG_PARS}`)
    .replace(ANCHOR_MAP, `${FRAG_FADE}\n${ANCHOR_MAP}\n${FRAG_TEAM}`)
    .replace(ANCHOR_EMISSIVE, `${ANCHOR_EMISSIVE}\n${KIT_RIM_GLSL}`);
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
