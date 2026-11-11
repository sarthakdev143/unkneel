// Test content for the engine harness: calibration targets, shadow-bias
// walls, a roofed room, material probes, distant towers and a first-person
// proxy. Nothing here ships; it exists to look at the renderer.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** Tileable value-noise canvas: breaks up flat albedo and roughness so surfaces read as surfaces. */
function noiseTexture(size, contrast, seed, colorSpace) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  const img = g.createImageData(size, size);
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const octaves = [3, 7, 19, 64, 160].map((cells) => {
    const lattice = new Float32Array(cells * cells);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rnd();
    return { cells, lattice };
  });
  const smooth = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      let amp = 0.5;
      for (const { cells, lattice } of octaves) {
        const fx = (x / size) * cells;
        const fy = (y / size) * cells;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = smooth(fx - x0);
        const ty = smooth(fy - y0);
        const at = (ix, iy) => lattice[(iy % cells) * cells + (ix % cells)];
        const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
        const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
        v += (top * (1 - ty) + bottom * ty) * amp;
        amp *= 0.5;
      }
      const c = Math.max(0, Math.min(255, Math.round((1 - contrast + v * contrast * 2.1) * 255)));
      const o = (y * size + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = c;
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = colorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * @param {any} engine ctx.engine
 * @returns {{group: THREE.Group, viewRig: THREE.Group, probes: Record<string, THREE.Vector3>, lightDefs: any[], dispose(): void}}
 */
export function buildHarnessScene(engine, sunDirTuple) {
  const group = new THREE.Group();
  group.name = 'harness';
  const disposables = [];
  const grime = noiseTexture(512, 0.07, 11, THREE.SRGBColorSpace);
  const rough = noiseTexture(512, 0.22, 29, THREE.NoColorSpace);
  disposables.push(grime, rough);

  const sunDir = new THREE.Vector3(...sunDirTuple).normalize();

  /** A matte or metallic test material; `tile` metres per texture repeat. */
  function mat(color, roughness, metalness = 0, opts = {}) {
    const { flat, ...rest } = opts;
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness, ...rest });
    if (!flat) {
      m.map = grime;
      m.roughnessMap = rough;
    }
    disposables.push(m);
    return m;
  }
  function add(geometry, material, x, y, z, cast = true, receive = true) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    group.add(mesh);
    disposables.push(geometry);
    return mesh;
  }
  /** Box with world-scaled UVs (one repeat per 2 m). */
  function box(w, h, d, material, x, y, z) {
    const geometry = new THREE.BoxGeometry(w, h, d);
    const uv = geometry.attributes.uv;
    const pos = geometry.attributes.position;
    const nrm = geometry.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      const ax = Math.abs(nrm.getX(i));
      const ay = Math.abs(nrm.getY(i));
      const u = ax > 0.5 ? pos.getZ(i) : pos.getX(i);
      const vv = ay > 0.5 ? pos.getZ(i) : pos.getY(i);
      uv.setXY(i, (u + x * 0.37) / 5.3, (vv + y * 0.61) / 5.3);
    }
    return add(geometry, material, x, y, z);
  }

  /** A neutral of the given LINEAR albedo (0.18 = the photographic grey card). */
  const grey = (v) => new THREE.Color().setRGB(v, v, v, THREE.LinearSRGBColorSpace);

  // Ground: mid-albedo concrete, 240 m across.
  const groundGeo = new THREE.PlaneGeometry(240, 240, 1, 1);
  groundGeo.rotateX(-Math.PI / 2);
  const groundUv = groundGeo.attributes.uv;
  for (let i = 0; i < groundUv.count; i++) groundUv.setXY(i, groundUv.getX(i) * 31, groundUv.getY(i) * 31);
  const ground = add(groundGeo, mat(grey(0.3), 0.92), 0, 0, 0, false, true);
  ground.name = 'ground';

  // --- calibration: 18% grey card facing the sun, white wall, white slab top
  const cardMat = mat(grey(0.18), 1, 0, { flat: true, side: THREE.DoubleSide });
  const card = add(new THREE.PlaneGeometry(1.0, 1.0), cardMat, 0, 1.25, -5, false, true);
  card.lookAt(card.position.clone().add(sunDir));
  const cardPost = add(new THREE.CylinderGeometry(0.02, 0.02, 1.3, 8), mat(grey(0.05), 0.6, 0, { flat: true }), 0, 0.6, -5.06);
  cardPost.castShadow = true;
  const whiteMat = mat(grey(0.8), 0.85);
  const wallYaw = Math.atan2(sunDir.x, sunDir.z);
  const whiteWall = box(4, 3, 0.25, whiteMat, -4.5, 1.5, -8);
  whiteWall.rotation.y = wallYaw;
  const whiteSlab = box(2.2, 1.0, 2.2, whiteMat, 3.4, 0.5, -7.5);

  // --- shadow bias: thin free-standing walls across and along the light
  const wallMat = mat(grey(0.42), 0.9);
  const thin10 = box(3.2, 2.4, 0.1, wallMat, 8, 1.2, -6);
  const thin25 = box(0.25, 2.4, 3.2, wallMat, 11.5, 1.2, -6.5);
  const thinTilt = box(3.0, 2.0, 0.1, wallMat, 9.5, 1.0, -10.5);
  thinTilt.rotation.y = 0.6;
  // a 15 cm kerb and a 1 m cover block: the heights players actually stand next to
  box(4, 0.15, 0.3, wallMat, 8, 0.075, -3.2);
  box(1.6, 1.0, 0.25, wallMat, 5.6, 0.5, -11);

  // --- roofed room (low sky visibility): 6 x 5 x 3 m, 0.25 m walls, a door and a window
  // The world material scales ambient light by baked sky visibility; the room
  // stands in for that with a constant occlusion term on everything inside it
  // (a black aoMap at intensity 1 - visibility scales indirect light exactly as the bake does).
  const roomVis = 0.14;
  const occluder = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  occluder.needsUpdate = true;
  disposables.push(occluder);
  const inner = (color, r) => mat(color, r, 0, { aoMap: occluder, aoMapIntensity: 1 - roomVis });
  const plaster = inner(grey(0.55), 0.92);
  const floorMat = inner(grey(0.24), 0.8);
  const rx = -9;
  const rz = -14;
  box(6.5, 0.25, 5.5, mat(grey(0.36), 0.9), rx, 3.125, rz); // roof
  box(6, 0.04, 5, floorMat, rx, 0.02, rz); // floor
  box(6.5, 3, 0.25, plaster, rx, 1.5, rz - 2.625); // back
  box(0.25, 3, 5, plaster, rx - 3.125, 1.5, rz); // left
  // right wall with a window (1.4 x 1.1 at 1.0 m)
  box(0.25, 1.0, 5, plaster, rx + 3.125, 0.5, rz);
  box(0.25, 0.9, 5, plaster, rx + 3.125, 2.55, rz);
  box(0.25, 1.1, 1.8, plaster, rx + 3.125, 1.55, rz - 1.6);
  box(0.25, 1.1, 1.8, plaster, rx + 3.125, 1.55, rz + 1.6);
  // front wall with a door (1.2 x 2.1)
  box(2.65, 3, 0.25, plaster, rx - 1.925, 1.5, rz + 2.625);
  box(2.65, 3, 0.25, plaster, rx + 1.925, 1.5, rz + 2.625);
  box(1.2, 0.9, 0.25, plaster, rx, 2.55, rz + 2.625);
  // furniture: a table and two crates inside
  box(1.4, 0.06, 0.8, inner(new THREE.Color(0x6b4a2e), 0.6), rx - 1.6, 0.76, rz - 1.4);
  for (const [lx, lz] of [[-0.6, -0.3], [0.6, -0.3], [-0.6, 0.3], [0.6, 0.3]]) box(0.06, 0.74, 0.06, inner(new THREE.Color(0x3a2a1c), 0.7), rx - 1.6 + lx, 0.37, rz - 1.4 + lz);
  const crateGeo = new RoundedBoxGeometry(0.8, 0.8, 0.8, 3, 0.03);
  add(crateGeo, inner(new THREE.Color(0x7a6444), 0.75), rx + 1.6, 0.42, rz - 1.5);
  // ceiling lamp: an emissive fitting; the light itself comes from the static pool
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, emissive: new THREE.Color(0xffd9a8), emissiveIntensity: 14, roughness: 0.4 });
  disposables.push(lampMat);
  add(new THREE.SphereGeometry(0.07, 16, 12), lampMat, rx, 2.72, rz, false, false);
  add(new THREE.CylinderGeometry(0.008, 0.008, 0.28, 6), mat(grey(0.03), 0.6, 0, { flat: true }), rx, 2.87, rz, false, false);

  // --- material probes: spheres from mirror to rubber, a colour board, crates, a 1.8 m figure
  const sphereGeo = new THREE.SphereGeometry(0.42, 48, 32);
  const probesRow = [
    mat(grey(0.9), 0.06, 1, { flat: true }), // chrome
    mat(new THREE.Color(0x3a3d42), 0.42, 1, { flat: true }), // gunmetal
    mat(new THREE.Color(0xb08a3c), 0.3, 1, { flat: true }), // brass
    mat(new THREE.Color(0x8e1f17), 0.35, 0, { flat: true }), // painted
    mat(grey(0.8), 0.9, 0, { flat: true }), // chalk
    mat(grey(0.03), 0.7, 0, { flat: true }), // rubber
  ];
  probesRow.forEach((m, i) => add(sphereGeo.clone(), m, -2.6 + i * 1.05, 0.42, -2.6));
  const board = new THREE.Group();
  const patch = new THREE.PlaneGeometry(0.36, 0.36);
  disposables.push(patch);
  const chart = [0x735244, 0xc29682, 0x627a9d, 0x576c43, 0x8580b1, 0x67bdaa, 0xd67e2c, 0x505ba6, 0xc15a63, 0x5e3c6c, 0x9dbc40, 0xe0a32e, 0xf3f3f2, 0xc8c8c8, 0xa0a0a0, 0x7a7a79, 0x555555, 0x343434];
  chart.forEach((hex, i) => {
    const m = new THREE.MeshStandardMaterial({ color: hex, roughness: 1 });
    disposables.push(m);
    const p = new THREE.Mesh(patch, m);
    p.position.set((i % 6) * 0.4 - 1.0, 0.4 - Math.floor(i / 6) * 0.4, 0.012);
    p.receiveShadow = true;
    board.add(p);
  });
  const boardBack = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.4, 0.02), mat(grey(0.02), 0.9, 0, { flat: true }));
  boardBack.castShadow = true;
  board.add(boardBack);
  board.position.set(-3.2, 1.3, -4.6);
  board.lookAt(board.position.clone().add(new THREE.Vector3(sunDir.x, 0.25, sunDir.z)));
  group.add(board);

  const woodA = mat(new THREE.Color(0x8a6f48), 0.78);
  const woodB = mat(new THREE.Color(0x6f5a3c), 0.8);
  const crateL = new RoundedBoxGeometry(1.0, 1.0, 1.0, 3, 0.035);
  add(crateL, woodA, 3.4, 0.5, -4.2);
  add(crateL.clone(), woodB, 4.5, 0.5, -4.4).rotation.y = 0.3;
  add(new RoundedBoxGeometry(0.7, 0.7, 0.7, 3, 0.03), woodA, 3.8, 1.35, -4.3).rotation.y = -0.4;
  const figure = add(new THREE.CapsuleGeometry(0.24, 1.32, 8, 20), mat(new THREE.Color(0x4a5139), 0.85, 0, { flat: true }), 1.6, 0.9, -5.6);
  figure.name = 'figure';
  // barrel: rounded metal, catches the sun on its rim
  add(new THREE.CylinderGeometry(0.29, 0.29, 0.88, 28), mat(new THREE.Color(0x2d4a63), 0.5, 0.6), 5.9, 0.44, -5.4);

  // --- outdoor lamp post with an emissive head (bloom and the flicker path)
  add(new THREE.CylinderGeometry(0.05, 0.07, 4.2, 10), mat(grey(0.05), 0.5, 0.8, { flat: true }), -1.5, 2.1, -11.5);
  const headMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: new THREE.Color(0xe8f0ff), emissiveIntensity: 10, roughness: 0.5 });
  disposables.push(headMat);
  add(new THREE.BoxGeometry(0.5, 0.06, 0.2), headMat, -1.5, 4.18, -11.3, false, false);

  // --- distance: towers out to 220 m for fog, haze and the shadow edge
  const towerMat = mat(grey(0.33), 0.9);
  const towers = [[-14, 16, -45], [10, 22, -70], [-30, 30, -100], [28, 18, -110], [-6, 40, -150], [45, 34, -190], [-60, 26, -210]];
  for (const [tx, th, tz] of towers) box(9, th, 9, towerMat, tx, th / 2, tz);
  for (let i = 0; i < 9; i++) box(2.4, 2.6, 6, i % 2 ? woodB : wallMat, 14 + (i % 3) * 3.2, 1.3, -22 - i * 9);

  // --- first-person proxy: a dark rifle-sized shape on the view camera
  const viewRig = new THREE.Group();
  viewRig.name = 'harness-view-rig';
  const gun = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.45, metalness: 0.9 });
  const poly = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.7, metalness: 0 });
  disposables.push(gun, poly);
  const part = (geometry, material, x, y, z) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);
    viewRig.add(m);
    disposables.push(geometry);
    return m;
  };
  part(new RoundedBoxGeometry(0.05, 0.07, 0.34, 2, 0.008), gun, 0, 0, -0.1);
  part(new RoundedBoxGeometry(0.046, 0.05, 0.3, 2, 0.008), poly, 0, 0.004, -0.42);
  const barrel = part(new THREE.CylinderGeometry(0.011, 0.011, 0.26, 12), gun, 0, 0.01, -0.69);
  barrel.rotation.x = Math.PI / 2;
  part(new RoundedBoxGeometry(0.03, 0.035, 0.07, 2, 0.006), gun, 0, 0.055, -0.08);
  part(new RoundedBoxGeometry(0.034, 0.12, 0.05, 2, 0.008), poly, 0, -0.09, -0.02).rotation.x = 0.3;
  part(new RoundedBoxGeometry(0.03, 0.16, 0.06, 2, 0.006), poly, 0, -0.1, -0.2).rotation.x = -0.12;
  viewRig.position.set(0.17, -0.16, -0.22);
  viewRig.rotation.set(0.02, 0.06, 0);

  /** @type {any[]} static lights: one in the room, one outdoors under the lamp post, one flickering fire far left */
  const lightDefs = [
    { kind: 'point', pos: [rx, 2.6, rz], color: 0xffd9a8, intensity: 42, range: 9, dir: [0, -1, 0], angle: 0.7, flicker: 0, fixture: 'bulb' },
    { kind: 'spot', pos: [-1.5, 4.1, -11.3], color: 0xe8f0ff, intensity: 110, range: 13, dir: [0, -1, 0], angle: 0.9, flicker: 0.15, fixture: 'flood' },
    { kind: 'point', pos: [14, 1.2, -16], color: 0xff9a4a, intensity: 14, range: 9, dir: [0, -1, 0], angle: 0.7, flicker: 0.6, fixture: 'fire' },
  ];

  const wallNormal = new THREE.Vector3(Math.sin(wallYaw), 0, Math.cos(wallYaw));
  const wallRight = new THREE.Vector3(Math.cos(wallYaw), 0, -Math.sin(wallYaw));
  const sunFlat = new THREE.Vector3(sunDir.x, 0, sunDir.z).normalize();
  const probes = {
    greyCard: card.position.clone(),
    whiteWallSun: new THREE.Vector3(-4.5, 2.5, -8).addScaledVector(wallNormal, 0.13).addScaledVector(wallRight, 1.5),
    whiteWallShade: new THREE.Vector3(-4.5, 1.6, -8).addScaledVector(wallNormal, -0.13),
    whiteSlabTop: new THREE.Vector3(3.4, 1.005, -7.5),
    groundSun: new THREE.Vector3(0.4, 0.005, -1.2),
    groundShade: new THREE.Vector3(3.4, 0.005, -7.5).addScaledVector(sunFlat, -1.45),
    roomFloor: new THREE.Vector3(rx + 1.2, 0.045, rz + 0.8),
    roomWall: new THREE.Vector3(rx - 1.0, 1.9, rz - 2.49),
  };

  engine.scene.add(group);
  engine.viewCamera.add(viewRig);

  return {
    group,
    viewRig,
    probes,
    lightDefs,
    walls: { thin10, thin25, thinTilt, whiteWall, whiteSlab },
    dispose() {
      engine.scene.remove(group);
      engine.viewCamera.remove(viewRig);
      for (const d of disposables) d.dispose?.();
    },
  };
}

/** A weapon-sized stand-in for the preview viewport test. */
export function buildPreviewObject() {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x34373c, roughness: 0.38, metalness: 1 });
  const polymer = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.72 });
  const tan = new THREE.MeshStandardMaterial({ color: 0x7d6a4c, roughness: 0.8 });
  const p = (geo, m, x, y, z, rx = 0) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.rotation.x = rx;
    g.add(mesh);
  };
  p(new RoundedBoxGeometry(0.05, 0.075, 0.3, 3, 0.008), metal, 0, 0.06, -0.08);
  p(new RoundedBoxGeometry(0.048, 0.055, 0.3, 3, 0.01), tan, 0, 0.062, -0.38);
  p(new THREE.CylinderGeometry(0.0095, 0.0095, 0.2, 14), metal, 0, 0.066, -0.62, Math.PI / 2);
  p(new THREE.CylinderGeometry(0.014, 0.014, 0.06, 14), metal, 0, 0.066, -0.74, Math.PI / 2);
  p(new RoundedBoxGeometry(0.036, 0.13, 0.05, 3, 0.01), polymer, 0, -0.04, 0.0, 0.32);
  p(new RoundedBoxGeometry(0.03, 0.2, 0.065, 3, 0.008), metal, 0, -0.07, -0.16, -0.14);
  p(new RoundedBoxGeometry(0.042, 0.1, 0.24, 3, 0.012), tan, 0, 0.03, 0.2);
  p(new RoundedBoxGeometry(0.036, 0.045, 0.09, 3, 0.008), metal, 0, 0.125, -0.1);
  p(new THREE.CylinderGeometry(0.019, 0.019, 0.085, 20), polymer, 0, 0.13, -0.1, Math.PI / 2);
  return g;
}
