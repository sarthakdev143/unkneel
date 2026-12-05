// hitbox-sync stills: one remote soldier (the scan, the game's animator) through stand -> crouch -> stand ->
// down -> rise, the server's head hit sphere drawn where the hit test has it (HITBOX r 0.16 at
// headHeight(crouchT), crouchT as movement.js moves it), the drawn head anchor marked. Two views: side and front.
// ?mode=v2: the look of a still crouch and a crouch-walk (1.0 and 2.4 m/s), no markers, side-on and head-on from
// about 10 m at a standing player's eye height, the cameras following the soldier. ?mode=v3: a still crouch, a
// crouch-walk and its stop, a down and the rise, the same way.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { PFLAG, MOVE, TEAM, HITBOX } from '../../../shared/constants.js';
import { headHeight } from '../../../shared/pose.js';
import { createSoldier } from '../../../client/src/models/character/soldier.js';
import { loadScanSoldier, prepareScanTextures } from '../../../client/src/models/character/scanSoldier.js';
import { createKitMaterials } from '../../../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../../../client/src/models/character/weaponRack.js';
import { createWeaponModels } from '../../../client/src/models/weapons/index.js';

const W = 1280;
const H = 720;
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9aa6b2);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
scene.add(new THREE.HemisphereLight(0xdfe8f0, 0x5a5048, 0.7));
const sun = new THREE.DirectionalLight(0xfff1dd, 2.2);
sun.position.set(3, 8, 2);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x7b7d7e, roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground, new THREE.GridHelper(40, 160, 0x333333, 0x555555));

const ok = await loadScanSoldier({ base: '/models/soldier/' });
if (ok) prepareScanTextures(8, renderer);
const ctx = {};
try {
  const wm = createWeaponModels({ localFinishes: true, prewarm: false });
  await wm.init(ctx);
  ctx.weaponModels = wm;
} catch (e) {
  console.warn('weapon models unavailable', e);
}
const env = { ctx, materials: createKitMaterials(ctx), weapons: createWeaponRack(ctx) };
await env.materials.warmup?.();
const soldier = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
scene.add(soldier.object);

const sphere = new THREE.Mesh(new THREE.SphereGeometry(HITBOX.HEAD_RADIUS, 24, 16), new THREE.MeshBasicMaterial({ color: 0xff2a2a, wireframe: true, transparent: true, opacity: 0.85, depthTest: false }));
sphere.renderOrder = 10;
const dot = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 8), new THREE.MeshBasicMaterial({ color: 0x23ff4a, depthTest: false }));
dot.renderOrder = 11;
scene.add(sphere, dot);

const MODE = new URLSearchParams(location.search).get('mode');
const V2 = MODE === 'v2' || MODE === 'v3';
const camSide = new THREE.PerspectiveCamera(V2 ? 12 : 30, 640 / 720, 0.1, 100);
camSide.position.set(3.4, 1.25, 0.2);
camSide.lookAt(0, 0.95, 0);
const camFront = new THREE.PerspectiveCamera(V2 ? 12 : 30, 640 / 720, 0.1, 100);
camFront.position.set(0.4, 1.3, -3.6);
camFront.lookAt(0, 0.95, 0);
/** v2: side-on 10 m to the soldier's right, head-on 10 m in front (it faces and walks -z), at 1.6 m. */
function follow() {
  if (!V2) return;
  camSide.position.set(view.x + 10, 1.6, view.z);
  camSide.lookAt(view.x, 0.75, view.z);
  camFront.position.set(view.x + 0.6, 1.6, view.z - 10);
  camFront.lookAt(view.x, 0.75, view.z);
  sphere.visible = false;
  dot.visible = false;
}

const DT = 1 / 60;
const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
// [label, seconds, crouched, downed, forward speed m/s]
const PHASES = MODE === 'v3'
  ? [
      ['stand', 0.4, false, false, 0],
      ['still crouch', 1.2, true, false, 0],
      ['crouch-walk 2.4 m/s', 1.4, true, false, MOVE.CROUCH_SPEED],
      ['crouch-walk stops', 0.8, true, false, 0],
      ['stand', 0.4, false, false, 0],
      ['down', 1.2, true, true, 0],
      ['rise', 0.6, false, false, 0],
    ]
  : V2
  ? [
      ['stand', 0.4, false, false, 0],
      ['still crouch', 1.2, true, false, 0],
      ['crouch-walk 1.0 m/s', 1.4, true, false, 1.0],
      ['crouch-walk 2.4 m/s', 1.4, true, false, MOVE.CROUCH_SPEED],
    ]
  : [
      ['stand', 0.5, false, false, 0],
      ['crouch', 0.7, true, false, 0],
      ['stand up', 0.7, false, false, 0],
      ['down', 0.8, true, true, 0],
      ['rise', 0.7, false, false, 0],
    ];
const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE, weaponId: 'kr7', lean: 0 };
let crouchT = 0;
let step = 0;
const plan = [];
let acc = 0;
for (const [label, secs, crouched, downed, speed] of PHASES) {
  const n = Math.round(secs / DT);
  for (let k = 0; k < n; k++) plan.push({ label, k, t0: acc, crouched, downed, speed });
  acc += secs;
}
const head = new THREE.Vector3();
let last = { label: '', k: 0, d: 0 };
function substep() {
  const p = plan[Math.min(step, plan.length - 1)];
  step++;
  view.flags = BASE | (p.crouched ? PFLAG.CROUCHED : 0) | (p.downed ? PFLAG.DOWNED : 0);
  view.weaponId = p.downed ? 'p9' : 'kr7';
  view.vz = -p.speed;
  view.z += view.vz * DT;
  crouchT = p.crouched ? Math.min(1, crouchT + DT / MOVE.CROUCH_TIME) : Math.max(0, crouchT - DT / MOVE.CROUCH_TIME);
  soldier.animator.setPose(view);
  soldier.animator.update(DT);
  soldier.object.updateMatrixWorld(true);
  soldier.anchors.head.getWorldPosition(head);
  sphere.position.set(view.x, view.y + headHeight(crouchT), view.z);
  dot.position.copy(head);
  last = { label: p.label, k: p.k, d: head.distanceTo(sphere.position), crouchT };
  follow();
}
function render() {
  renderer.setScissorTest(true);
  for (const [x, cam] of [
    [0, camSide],
    [640, camFront],
  ]) {
    renderer.setViewport(x, 0, 640, 720);
    renderer.setScissor(x, 0, 640, 720);
    renderer.render(scene, cam);
  }
}
const grabCanvas = document.createElement('canvas');
grabCanvas.width = W;
grabCanvas.height = H;
window.stepFrame = (sub = 2) => {
  for (let k = 0; k < sub; k++) substep();
  render();
  return last;
};
window.grab = (title) => {
  const g = grabCanvas.getContext('2d');
  g.drawImage(canvas, 0, 0);
  g.fillStyle = '#000';
  g.fillRect(639, 0, 2, H);
  const text = (t, x, y, size, color = '#fff') => {
    g.font = `600 ${size}px "DejaVu Sans", Arial, sans-serif`;
    g.lineWidth = 4;
    g.strokeStyle = 'rgba(0,0,0,0.85)';
    g.strokeText(t, x, y);
    g.fillStyle = color;
    g.fillText(t, x, y);
  };
  text(title, 14, 30, 22);
  text(`${last.label}  +${((last.k + 1) * DT).toFixed(3)} s  crouchT ${last.crouchT.toFixed(2)}`, 14, 60, 18);
  text(`drawn head to hit sphere: ${(last.d * 100).toFixed(1)} cm`, 14, 88, 18, last.d > 0.08 ? '#ff6a6a' : '#7dff8f');
  text(V2 ? 'side-on and head-on from 10 m, eye height 1.6 m' : 'red: server head sphere   green: drawn head', 14, 700, 15);
  return grabCanvas.toDataURL('image/png');
};
window.FRAMES = plan.length;
window.ready = true;
