// Dev tool: /dev/camoCover.html measures how much of a surface each palette slot of every camo
// pattern kind covers, on the real shader code (client/src/materials/camo.js), for
// CAMO_PATTERNS.cover in shared/progression.js (the weights of the mean a distant gun fades to).
//
// Each kind is drawn with the palette set to the basis (slot 0 red, 1 green, 2 blue, 3 black), so
// any pixel, blended edges included, decomposes exactly into slot weights. Three planes (facing X, Y
// and Z) of 3 m each, 1024 px, at a footprint far below any fade. The result is printed and set on
// window.__cover.

import * as THREE from 'three';
import { CAMO_FRAG_PARS } from '../src/materials/camo.js';
import { CAMO_KINDS, camoKindIndex } from '../src/materials/camo.js';
import { CAMO_PATTERN_KINDS, CAMO_PATTERNS, CAMO_COVER_SHADER } from '../../shared/progression.js';

const SIZE = 1024;
const SPAN = 3;

const vertexShader = /* glsl */ `
uniform int uAxis;
varying vec3 vBlObjPos;
void main() {
  vec2 s = position.xy * ${SPAN.toFixed(1)} * 0.5 + 7.3;
  vBlObjPos = uAxis == 0 ? vec3( 0.013, s.x, s.y ) : uAxis == 1 ? vec3( s.x, 0.017, s.y ) : vec3( s.x, s.y, 0.011 );
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;

// One program per pattern kind (BL_CAMO_KIND), as the finishes compile them.
const fragmentShader = /* glsl */ `
#define BL_CAMO
${CAMO_FRAG_PARS}
varying vec3 vBlObjPos;
void main() {
  gl_FragColor = vec4( blCamoColor( vec3( 0.5 ), vBlObjPos, 1e-6 ), 1.0 );
}`;

const renderer = new THREE.WebGLRenderer();
renderer.setSize(SIZE, SIZE, false);
const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.FloatType });
const uniforms = {
    uAxis: { value: 0 },
    blCamo: { value: new THREE.Vector4() },
    blCamoC0: { value: new THREE.Vector3(1, 0, 0) },
    blCamoC1: { value: new THREE.Vector3(0, 1, 0) },
    blCamoC2: { value: new THREE.Vector3(0, 0, 1) },
    blCamoC3: { value: new THREE.Vector3(0, 0, 0) },
};
const materials = Object.fromEntries(CAMO_PATTERN_KINDS.map((kind) => [kind, new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, defines: { BL_CAMO_KIND: camoKindIndex(kind) } })]));
const scene = new THREE.Scene();
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), materials.woodland);
quad.frustumCulled = false;
scene.add(quad);
const camera = new THREE.Camera();
const pixels = new Float32Array(SIZE * SIZE * 4);

const result = {};
const lines = [];
for (const kind of CAMO_PATTERN_KINDS) {
  const w = [0, 0, 0, 0];
  quad.material = materials[kind];
  for (let axis = 0; axis < 3; axis++) {
    uniforms.uAxis.value = axis;
    uniforms.blCamo.value.set(camoKindIndex(kind), 1 / CAMO_KINDS[kind].size, 11.7, 23.1);
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels);
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      w[0] += r;
      w[1] += g;
      w[2] += b;
      w[3] += Math.max(0, 1 - r - g - b);
    }
  }
  const total = w.reduce((a, b) => a + b, 0);
  const cover = w.map((x) => Math.round((x / total) * 1000) / 1000);
  result[kind] = cover;
  lines.push(`${kind.padEnd(9)} measured [${cover.map((c) => c.toFixed(3)).join(', ')}]   table [${CAMO_PATTERNS[kind].cover.join(', ')}]`);
}
renderer.setRenderTarget(null);
let hash = 2166136261;
for (let i = 0; i < CAMO_FRAG_PARS.length; i++) hash = Math.imul(hash ^ CAMO_FRAG_PARS.charCodeAt(i), 16777619) >>> 0;
lines.push(`pattern source ${hash.toString(16).padStart(8, '0')}   CAMO_COVER_SHADER ${CAMO_COVER_SHADER}`);
document.getElementById('out').textContent = lines.join('\n');
console.log(`CAMO COVER ${JSON.stringify(result)}`);
window.__cover = result;
