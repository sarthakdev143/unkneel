// Private dev harness (never referenced by production code): compiles every
// shader-feature combination of the material library on real geometry and
// reports GLSL errors. Run it after touching shader.js or upgrading three:
//   /src/materials/dev/harness.html   ->  window.__harness = { done, errors, programs }
// It renders one frame of a row of test meshes; the lighting is NOT the pinned
// stage (use the viewer to judge looks), this page only proves the programs link.

import * as THREE from 'three';
import { createMaterials } from '../index.js';

const log = document.getElementById('log');
const say = (text) => {
  log.textContent += `${text}\n`;
  console.log(text);
};
const harness = { done: false, errors: [], programs: 0 };
window.__harness = harness;

async function main() {
  const canvas = document.getElementById('gl');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.debug.onShaderError = (gl, program, vs, fs) => {
    const info = `${gl.getProgramInfoLog(program) || ''}\n${gl.getShaderInfoLog(vs) || ''}\n${gl.getShaderInfoLog(fs) || ''}`.trim();
    harness.errors.push(info);
    say(`SHADER ERROR ${info}`);
  };
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xcfd8e0, 0x4a4640, 1.2));
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.5);
  sun.position.set(0.35, 0.8, 0.45);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(40, canvas.clientWidth / canvas.clientHeight, 0.05, 100);
  camera.position.set(0, 1.2, 9);
  camera.lookAt(0, 0.6, 0);

  const uniforms = { time: { value: 1.7 }, windDir: { value: new THREE.Vector2(1, 0) }, windStrength: { value: 0.3 } };
  const materials = createMaterials({ textureSize: 256 });
  await materials.init({ engine: { renderer, uniforms, getQuality: () => ({ params: { textureSize: 256, anisotropy: 4 } }), getMaxAnisotropy: () => renderer.capabilities.getMaxAnisotropy() } });

  /** Geometry with every attribute any feature reads. */
  const box = () => {
    const g = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
    const n = g.attributes.position.count;
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.4), 3));
    const bake = new Float32Array(n * 2);
    const sway = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      bake[i * 2] = 0.8;
      bake[i * 2 + 1] = g.attributes.position.getY(i) + 0.5;
      sway[i] = Math.max(0, g.attributes.position.getY(i));
    }
    g.setAttribute('bake', new THREE.BufferAttribute(bake, 2));
    g.setAttribute('sway', new THREE.BufferAttribute(sway, 1));
    return g;
  };
  const noUv = box();
  noUv.deleteAttribute('uv');

  const cases = [];
  for (const world of [false, true]) {
    for (const sway of [false, true]) {
      for (const id of ['concrete', 'metal_corrugated']) {
        cases.push([`surface ${id} world=${world} sway=${sway}`, materials.getMaterial(id, { vertexColors: world, world, sway }), box()]);
      }
    }
  }
  cases.push(['surface without uv attribute', materials.getMaterial('brick'), noUv]);
  cases.push(['surface double sided', materials.getMaterial('fabric', { side: THREE.DoubleSide, tint: 2 }), box()]);
  for (const id of materials.listFinishes()) cases.push([`finish ${id}`, materials.getFinish(id), box()]);
  cases.push(['finish fabric sway', materials.getFinish('fabric', { sway: true }), box()]);
  cases.push(['finish emissive sway', materials.getFinish('emissive', { sway: true }), box()]);
  cases.push(['finish clone transparent', Object.assign(materials.getFinish('gunmetal').clone(), { transparent: true, opacity: 0.5 }), box()]);

  // A skinned and an instanced mesh: the finish projection must survive both.
  const skinGeo = box();
  const count = skinGeo.attributes.position.count;
  skinGeo.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(count * 4), 4));
  const weights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) weights[i * 4] = 1;
  skinGeo.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));
  const bone = new THREE.Bone();
  const skinned = new THREE.SkinnedMesh(skinGeo, materials.getFinish('fabric', { tint: 0x4f5a3c }));
  skinned.add(bone);
  skinned.bind(new THREE.Skeleton([bone]));
  const instanced = new THREE.InstancedMesh(box(), materials.getFinish('polymer'), 2);
  instanced.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, 0));
  instanced.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 1.2, 0));

  const cols = 8;
  cases.forEach(([name, material, geometry], i) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(((i % cols) - (cols - 1) / 2) * 1.3, 2.6 - Math.floor(i / cols) * 1.3, 0);
    mesh.rotation.set(0.4, 0.6, 0);
    mesh.name = name;
    scene.add(mesh);
  });
  skinned.position.set(-5.5, -1.6, 0);
  instanced.position.set(5.5, -2, 0);
  scene.add(skinned, instanced);

  renderer.render(scene, camera);
  renderer.render(scene, camera);
  harness.programs = renderer.info.programs.length;
  say(`${cases.length + 2} meshes, ${harness.programs} programs, ${harness.errors.length} shader errors`);
  say(harness.errors.length ? 'HARNESS FAILED' : 'HARNESS OK');
  harness.done = true;
}

main().catch((err) => {
  harness.errors.push(String(err && err.stack ? err.stack : err));
  say(`HARNESS FAILED ${err && err.message}`);
  harness.done = true;
});
