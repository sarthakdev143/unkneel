// The world beyond the playable area (CONTRACT 9.7 step 6), so that no void is
// visible from any reachable point: a terrain skirt that starts under the edge
// of the map and runs out past the fog, the structures of the map's theme on
// it (backdropSets.js places them, backdropParts.js builds them from the
// map's own world surfaces: one mesh per surface), painted trees
// (backdropCards.js), and slow smoke plumes on the horizon. Built from the
// map's own lighting preset: theme, fog colour and wind.

import * as THREE from 'three';
import { SOLID } from '../../../shared/constants.js';
import { MeshBuilder } from './meshBuilder.js';
import { createRng, fbm, hexToLinear, mixHex, smoothstep } from './util.js';
import { SET_CARDS, SET_SURFACES, buildSet } from './backdropSets.js';
import { createSetWriter } from './backdropParts.js';
import { addCard, createCardAtlas } from './backdropCards.js';

/**
 * Render order of the opaque backdrop (terrain, structures, tree cards): after every other opaque
 * object (default 0) and before the engine's sky dome (1e6), so the depth test rejects whatever
 * the map's walls hide before it is shaded, as it does for the sky. Measured on an HD 4000 at
 * 1366x768 (docs/PERF-GPU.md): 1.4 ms of a 17 ms frame on drydock. The smoke plumes are
 * transparent and keep their place in the transparent list.
 */
export const BACKDROP_RENDER_ORDER = 1000;

/** Ring distances beyond the map edge, metres. The last one is past any fog the presets use. */
const RINGS = [0, 3, 8, 16, 28, 44, 64, 90, 125, 170, 230, 310, 420, 560, 760];
const SECTORS = 112;

const THEMES = {
  harbour: { near: 0x6f6e68, far: 0x5c5f58, relief: 0.6, hills: 10, berm: 0, seabed: 0x1c2a2c, foliage: 0xc4c8b4 },
  desert: { near: 0xb9a47c, far: 0xc4ac82, relief: 3.2, hills: 46, berm: 0, seabed: 0x6a5c44, foliage: 0xd6d0b0 },
  range: { near: 0x5c5546, far: 0x4c5038, relief: 2.0, hills: 22, berm: 3.6, seabed: 0x2a3028, foliage: 0xc8ccb8 },
  // Cordon (maps 2026-11-30): the rest of a cold city, flat streets of photo asphalt out to the haze.
  city: { near: 0x6a6a68, far: 0x5e6064, relief: 0.15, hills: 4, berm: 0, seabed: 0x2a2c30, foliage: 0xb8bcb4 },
  // Bluestone (maps 2026-11-30): highland round a granite quarry, grey ground and dark conifers up the hills.
  quarry: { near: 0x66645e, far: 0x4e544c, relief: 3.4, hills: 38, berm: 2.4, seabed: 0x2a3028, foliage: 0xbcc2b6 },
};

const themeOf = (mapDef) => (THEMES[mapDef.lighting?.backdrop] ? mapDef.lighting.backdrop : 'range');
const terrainSurface = (themeId) => (themeId === 'desert' ? 'sand' : themeId === 'harbour' ? 'concrete' : themeId === 'city' ? 'city_asphalt' : themeId === 'quarry' ? 'quarry_ground' : 'dirt');

/**
 * Surface ids the backdrop of a map draws with, so the build can warm them up
 * together with the map's own (CONTRACT 9.5: an unwarmed surface is generated
 * on first use, a hitch of up to 120 ms).
 * @param {import('../../../shared/types.js').MapDef} mapDef
 * @returns {string[]}
 */
export function backdropSurfaces(mapDef) {
  const themeId = themeOf(mapDef);
  return [terrainSurface(themeId), ...SET_SURFACES[themeId]];
}

/**
 * Tiny value-noise smoke column: a camera-facing-enough quad with scrolling
 * noise, drifting with the wind as it rises, dissolving into the scene fog.
 */
function plumeMaterial(uniforms, color) {
  return new THREE.ShaderMaterial({
    name: 'environment:plume',
    transparent: true,
    depthWrite: false,
    fog: true,
    side: THREE.DoubleSide,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { plumeColor: { value: new THREE.Color(color) } }]),
    vertexShader: /* glsl */ `
      attribute vec3 plume; // x: phase, y: 0 bottom .. 1 top, z: -1 .. 1 across
      uniform float plumeTime;
      uniform vec2 plumeWind;
      varying vec3 vPlume;
      #include <common>
      #include <fog_pars_vertex>
      void main() {
        vPlume = plume;
        vec3 p = position;
        // The column leans and wanders more the higher it gets.
        float rise = plume.y * plume.y;
        p.xz += plumeWind * rise * 46.0;
        p.x += sin( plumeTime * 0.11 + plume.x + plume.y * 3.0 ) * rise * 5.0;
        vec4 mvPosition = modelViewMatrix * vec4( p, 1.0 );
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 plumeColor;
      uniform float plumeTime;
      varying vec3 vPlume;
      #include <common>
      #include <fog_pars_fragment>
      float hash21( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
      float noise( vec2 p ) {
        vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
        return mix( mix( hash21( i ), hash21( i + vec2( 1.0, 0.0 ) ), f.x ), mix( hash21( i + vec2( 0.0, 1.0 ) ), hash21( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
      }
      void main() {
        vec2 uv = vec2( vPlume.z * 1.6, vPlume.y * 5.0 - plumeTime * 0.035 ) + vPlume.x;
        float n = noise( uv * 2.0 ) * 0.55 + noise( uv * 4.3 + 7.0 ) * 0.3 + noise( uv * 9.1 + 3.0 ) * 0.15;
        // Narrow and dense at the stack, wide and thin at the top.
        float width = mix( 0.25, 1.0, vPlume.y );
        float across = 1.0 - smoothstep( width * 0.35, width, abs( vPlume.z ) + ( n - 0.5 ) * 0.5 );
        float along = smoothstep( 0.0, 0.06, vPlume.y ) * ( 1.0 - smoothstep( 0.45, 1.0, vPlume.y ) );
        float alpha = across * along * ( 0.35 + 0.65 * n ) * 0.62;
        gl_FragColor = vec4( plumeColor * ( 0.75 + 0.5 * n ), alpha );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

/**
 * @param {import('../../../shared/types.js').MapDef} mapDef
 * @param {{uniforms: {time: {value: number}}, slicer: ReturnType<import('./util.js').createSlicer>, access?: any}} env
 * @returns {Promise<null | {objects: THREE.Object3D[], geometries: THREE.BufferGeometry[], materials: THREE.Material[], textures: THREE.Texture[]}>}
 */
export async function buildBackdrop(mapDef, env) {
  const lighting = mapDef.lighting || {};
  const themeId = themeOf(mapDef);
  const theme = THEMES[themeId];
  const rng = createRng((mapDef.hash >>> 0) ^ 0xbac0d);
  const seed = (mapDef.hash >>> 0) % 9973;
  const b = mapDef.bounds;

  // The rectangle the skirt starts under: the drawn ground, a little inside its edge.
  let x0 = b.min[0];
  let x1 = b.max[0];
  let z0 = b.min[2];
  let z1 = b.max[2];
  let groundY = 0;
  let largest = 0;
  let groundTint = theme.near;
  for (const s of mapDef.solids) {
    if (s.flags & SOLID.NO_RENDER || s.kind !== 'floor') continue;
    const area = (s.max[0] - s.min[0]) * (s.max[2] - s.min[2]);
    if (area > largest) {
      largest = area;
      groundY = s.max[1];
      groundTint = s.tint;
      x0 = Math.min(b.min[0], s.min[0]);
      x1 = Math.max(b.max[0], s.max[0]);
      z0 = Math.min(b.min[2], s.min[2]);
      z1 = Math.max(b.max[2], s.max[2]);
    }
  }
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const hx = (x1 - x0) / 2 - 0.8;
  const hz = (z1 - z0) / 2 - 0.8;
  const water = mapDef.water;
  const isWet = (x, z) => !!water && x > water.min[0] && x < water.max[0] && z > water.min[1] && z < water.max[1];

  // Directions: evenly spaced, plus the four corners so the inner ring follows the rectangle exactly.
  const angles = [];
  for (let i = 0; i < SECTORS; i++) angles.push((i / SECTORS) * Math.PI * 2);
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) angles.push((Math.atan2(sz * hz, sx * hx) + Math.PI * 2) % (Math.PI * 2));
  angles.sort((p, q) => p - q);
  const edge = (a) => Math.min(hx / Math.max(1e-6, Math.abs(Math.cos(a))), hz / Math.max(1e-6, Math.abs(Math.sin(a))));

  /** Terrain height at distance d beyond the edge in direction a (world x, z given for the noise). */
  function height(x, z, d) {
    if (isWet(x, z)) return /** @type {any} */ (water).y - 3.5;
    // Shore: fall away toward the water within a few metres of it.
    let shore = 1;
    if (water) {
      const dx = Math.max(water.min[0] - x, 0, x - water.max[0]);
      const dz = Math.max(water.min[1] - z, 0, z - water.max[1]);
      shore = smoothstep(0, 6, Math.hypot(dx, dz));
    }
    const rolling = (fbm(x * 0.012 + seed, z * 0.012, 4, seed) - 0.5) * 2 * theme.relief * smoothstep(6, 60, d);
    const dunes = (fbm(x * 0.035, z * 0.035 + seed, 3, seed + 5) - 0.45) * theme.relief * 0.8 * smoothstep(10, 40, d);
    const ridge = Math.pow(fbm(x * 0.0035 + 11, z * 0.0035 + seed, 4, seed + 9), 2.2) * theme.hills * 2.6 * smoothstep(150, 520, d);
    // Range backstop: an earth bank a short way outside the wall.
    const berm = theme.berm * Math.exp(-Math.pow((d - 15) / 6.5, 2)) * (0.75 + 0.5 * fbm(x * 0.06, z * 0.06, 2, seed + 3));
    const land = groundY - 0.04 + rolling + dunes + ridge + berm;
    return /** @type {any} */ (water ? (water.y - 3.5) * (1 - shore) + land * shore : land);
  }

  // ---- terrain skirt ---------------------------------------------------------
  env.slicer.stage = 'backdrop: terrain';
  const surface = terrainSurface(themeId);
  // Seen from far and at grazing angles: stretch the texture so its repeat does not read as a grid.
  const tile = 1 / ((env.access?.tileSize(surface) ?? 2) * 3.5);
  const terrain = new MeshBuilder({ uv: true, color: 3, bake: true }, angles.length * RINGS.length + 8);
  const nearLin = hexToLinear(mixHex(groundTint, theme.near, 0.7), [0, 0, 0]);
  const farLin = hexToLinear(theme.far, [0, 0, 0]);
  const bedLin = hexToLinear(theme.seabed, [0, 0, 0]);
  const grid = [];
  const pts = [];
  for (let r = 0; r < RINGS.length; r++) {
    const row = [];
    for (let j = 0; j < angles.length; j++) {
      const a = angles[j];
      const t = edge(a) + RINGS[r];
      const x = cx + Math.cos(a) * t;
      const z = cz + Math.sin(a) * t;
      row.push([x, height(x, z, RINGS[r]), z]);
    }
    pts.push(row);
    if (env.slicer.due() && (await env.slicer.pause())) return null;
  }
  for (let r = 0; r < RINGS.length; r++) {
    const row = [];
    for (let j = 0; j < angles.length; j++) {
      const p = pts[r][j];
      const ja = pts[r][(j + 1) % angles.length];
      const jb = pts[r][(j + angles.length - 1) % angles.length];
      const ra = pts[Math.min(RINGS.length - 1, r + 1)][j];
      const rb = pts[Math.max(0, r - 1)][j];
      // Normal = d(ring) x d(angle), flipped to face up.
      let nx = (ra[1] - rb[1]) * (ja[2] - jb[2]) - (ra[2] - rb[2]) * (ja[1] - jb[1]);
      let ny = (ra[2] - rb[2]) * (ja[0] - jb[0]) - (ra[0] - rb[0]) * (ja[2] - jb[2]);
      let nz = (ra[0] - rb[0]) * (ja[1] - jb[1]) - (ra[1] - rb[1]) * (ja[0] - jb[0]);
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      const i = terrain.vertex(p[0], p[1], p[2], nx / l, ny / l, nz / l);
      const k = smoothstep(4, 70, RINGS[r]);
      const tone = 0.9 + 0.2 * fbm(p[0] * 0.05, p[2] * 0.05, 3, seed + 21);
      const wet = isWet(p[0], p[2]);
      const c = wet ? bedLin : [nearLin[0] + (farLin[0] - nearLin[0]) * k, nearLin[1] + (farLin[1] - nearLin[1]) * k, nearLin[2] + (farLin[2] - nearLin[2]) * k];
      terrain.setColor(i, c[0] * tone, c[1] * tone, c[2] * tone);
      terrain.setUv(i, p[0] * tile, p[2] * tile);
      terrain.setBake(i, 1, 0);
      row.push(i);
    }
    grid.push(row);
    if (env.slicer.due() && (await env.slicer.pause())) return null;
  }
  for (let r = 0; r < RINGS.length - 1; r++) {
    for (let j = 0; j < angles.length; j++) {
      const k = (j + 1) % angles.length;
      // Angles increase from +X toward +Z, so (ring, angle) is clockwise seen from above: wind the other way.
      terrain.quad(grid[r][j], grid[r][k], grid[r + 1][k], grid[r + 1][j]);
    }
  }

  // ---- structures --------------------------------------------------------------
  env.slicer.stage = 'backdrop: trees';
  if (await env.slicer.pause()) return null;
  /** @type {Map<string, {mesh: MeshBuilder, tile: number}>} one mesh per surface */
  const batches = new Map();
  const batchFor = (id) => {
    let batch = batches.get(id);
    if (!batch) batches.set(id, (batch = { mesh: new MeshBuilder({ uv: true, color: 3, bake: true }, 2048), tile: 1 / (env.access?.tileSize(id) ?? 2) }));
    return batch;
  };
  const writer = createSetWriter(batchFor, rng);
  const atlas = await createCardAtlas(seed, env.slicer, SET_CARDS[themeId]);
  if (env.slicer.cancelled) return null;
  const cards = new MeshBuilder({ uv: true, color: 3 }, 2048);
  const foliageLin = hexToLinear(theme.foliage, [0, 0, 0]);
  const hazeLin = hexToLinear(lighting.fogColor ?? 0xb8b8b0, [0, 0, 0]);
  env.slicer.stage = 'backdrop: set';
  const built = await buildSet({
    theme: themeId,
    rng,
    slicer: env.slicer,
    at(angle, distance) {
      const t = edge(angle) + distance;
      const x = cx + Math.cos(angle) * t;
      const z = cz + Math.sin(angle) * t;
      const wet = isWet(x, z);
      return { x, z, y: wet ? /** @type {any} */ (water).y : height(x, z, distance), wet };
    },
    // Local -Z toward the map centre: yaw such that (-sin yaw, -cos yaw) = -(cos a, sin a).
    facing: (angle) => Math.atan2(Math.cos(angle), Math.sin(angle)),
    frame: (p, yaw) => writer.frame(p.x, p.y, p.z, yaw, [cx, cz]),
    card: atlas
      ? (kind, x, y, z, width, height, tone, crossed) => {
          const list = atlas.cells[kind] || atlas.cells.broadleaf;
          // Across the line of sight from the middle of the map, give or take a few degrees.
          const across = Math.atan2(z - cz, x - cx) + Math.PI / 2 + (rng() - 0.5) * 0.4;
          const away = Math.hypot(x - cx, z - cz) || 1;
          // Aerial perspective painted in: the farther a tree stands, the more of the haze it takes
          // (the scene fog alone is too thin at 100 m to separate the belts of a wood).
          const haze = 0.5 * smoothstep(70, 330, away);
          const tint = [0, 0, 0];
          for (let k = 0; k < 3; k++) tint[k] = foliageLin[k] * tone * (1 - haze) + hazeLin[k] * 1.15 * haze;
          addCard(cards, x, y, z, width, height, list[Math.floor(rng() * list.length) % list.length], tint, across, [(cx - x) / away, (cz - z) / away], crossed);
        }
      : null,
  });
  if (!built || (await env.slicer.pause())) {
    atlas?.texture.dispose();
    return null;
  }

  env.slicer.stage = 'backdrop: meshes';
  const objects = [];
  const geometries = [];
  const materials = [];
  const terrainGeometry = terrain.build();
  if (terrainGeometry) {
    const material = env.access ? env.access.surface(surface, {}) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
    if (!env.access) materials.push(material);
    const mesh = new THREE.Mesh(terrainGeometry, material);
    mesh.name = 'backdrop:terrain';
    objects.push(mesh);
    geometries.push(terrainGeometry);
  }
  for (const [id, batch] of batches) {
    const geometry = batch.mesh.build();
    if (!geometry) continue;
    const material = env.access ? env.access.surface(id, {}) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    if (!env.access) materials.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `backdrop:set:${id}`;
    objects.push(mesh);
    geometries.push(geometry);
    if (env.slicer.due() && (await env.slicer.pause())) {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      atlas?.texture.dispose();
      return null;
    }
  }

  const textures = [];
  const cardGeometry = cards.build();
  if (cardGeometry && atlas) {
    // Alpha-tested, lit from the sky side only; a little of the texture glows on its own so a wood
    // against a low sun is a dark mass with detail in it and not a black cut-out.
    const floor = 0.035 * (lighting.sunIntensity ?? 3) * (lighting.exposure ?? 1);
    const material = new THREE.MeshStandardMaterial({ map: atlas.texture, emissiveMap: atlas.texture, emissive: new THREE.Color(floor, floor, floor * 0.9), vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 1, metalness: 0 });
    material.name = 'environment:backdrop-cards';
    materials.push(material);
    textures.push(atlas.texture);
    const mesh = new THREE.Mesh(cardGeometry, material);
    mesh.name = 'backdrop:cards';
    objects.push(mesh);
    geometries.push(cardGeometry);
  } else atlas?.texture.dispose();

  // ---- smoke on the horizon ------------------------------------------------------
  const plumeCount = themeId === 'harbour' ? 4 : themeId === 'city' ? 3 : 2;
  const plumes = new MeshBuilder({ color: 0 }, 256);
  const plumeAttr = [];
  for (let n = 0; n < plumeCount; n++) {
    const angle = rng() * Math.PI * 2;
    const dist = 170 + rng() * 240;
    const t = edge(angle) + dist;
    const px = cx + Math.cos(angle) * t;
    const pz = cz + Math.sin(angle) * t;
    if (isWet(px, pz) && themeId !== 'harbour') continue;
    const base = isWet(px, pz) ? /** @type {any} */ (water).y + 20 : height(px, pz, dist) + 12 + rng() * 14;
    const tall = 110 + rng() * 70;
    const wide = 16 + rng() * 10;
    // Across = perpendicular to the direction from the map.
    const ax = -Math.sin(angle);
    const az = Math.cos(angle);
    const rows = 10;
    const phase = rng() * 20;
    let prev = null;
    for (let i = 0; i <= rows; i++) {
      const v = i / rows;
      const half = wide * (0.25 + 0.75 * v) * 1.4;
      const y = base + tall * v;
      const l = plumes.vertex(px - ax * half, y, pz - az * half, 0, 0, 1);
      const r = plumes.vertex(px + ax * half, y, pz + az * half, 0, 0, 1);
      plumeAttr.push(phase, v, -1, phase, v, 1);
      if (prev) plumes.quad(prev[0], prev[1], r, l);
      prev = [l, r];
    }
  }
  const plumeGeometry = plumes.build();
  if (plumeGeometry) {
    plumeGeometry.setAttribute('plume', new THREE.BufferAttribute(new Float32Array(plumeAttr), 3));
    const smoke = mixHex(lighting.fogColor ?? 0xb0b0b0, themeId === 'desert' ? 0x8a7a66 : 0x3a3c40, 0.55);
    const material = plumeMaterial(env.uniforms, smoke);
    material.uniforms.plumeTime = env.uniforms.time;
    const wind = lighting.windDir || [1, 0];
    material.uniforms.plumeWind = { value: new THREE.Vector2(wind[0], wind[1]).multiplyScalar(0.5 + (lighting.windStrength ?? 0.3)) };
    materials.push(material);
    const mesh = new THREE.Mesh(plumeGeometry, material);
    mesh.name = 'backdrop:plumes';
    mesh.frustumCulled = false;
    objects.push(mesh);
    geometries.push(plumeGeometry);
  }
  for (const mesh of objects) {
    /** @type {any} */ (mesh).castShadow = false;
    /** @type {any} */ (mesh).receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    if (!(/** @type {any} */ (mesh).material?.transparent)) mesh.renderOrder = BACKDROP_RENDER_ORDER;
  }
  return { objects, geometries, materials, textures };
}
