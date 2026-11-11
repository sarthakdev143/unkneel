// Ambient life: dust motes drifting around the camera (one GPU-animated point
// cloud, no per-frame CPU) and the fires of the map (flame, embers, heat haze
// and a thin smoke trail above every prop with `emitter: 'fire'`).

import * as THREE from 'three';
import { RENDER_ORDER } from '../../../shared/constants.js';
import { PROPS } from '../../../shared/props.js';
import { mulberry32 } from '../../../shared/math.js';
import { KIND } from './kinds.js';
import { rand, randRange, randSigned } from './rng.js';

const MOTE_MAX = 1000;
const MOTE_BOX = 7;
const FIRE_RANGE = 45;
const MAX_FIRES = 8;

const MOTE_VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uEye;
uniform vec3 uDrift;
uniform float uTime;
uniform float uPx;
uniform float uAmount;
varying float vAlpha;
varying float vDepth;
void main() {
  float s = aSeed.w;
  vec3 wander = vec3(sin(uTime * 0.31 + s * 40.0), sin(uTime * 0.23 + s * 17.0) * 0.6, cos(uTime * 0.27 + s * 29.0)) * 0.4;
  vec3 p = aSeed.xyz * ${MOTE_BOX.toFixed(1)} + uDrift + wander;
  // Wrap into a box centred on the eye: the cloud follows the camera without moving with it.
  p = mod(p - uEye + ${(MOTE_BOX / 2).toFixed(2)}, ${MOTE_BOX.toFixed(1)}) - ${(MOTE_BOX / 2).toFixed(2)} + uEye;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vDepth = -mv.z;
  float size = mix(0.005, 0.012, fract(s * 7.3));
  float px = size * uPx / max(vDepth, 0.2);
  gl_PointSize = clamp(px, 1.0, 7.0);
  float edge = 1.0 - smoothstep(${(MOTE_BOX * 0.3).toFixed(2)}, ${(MOTE_BOX * 0.48).toFixed(2)}, length(p - uEye));
  float near = smoothstep(0.35, 1.3, vDepth);
  // A mote turns as it drifts: it catches the light, then loses it.
  float glint = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * (0.7 + s * 1.9) + s * 50.0), 2.0);
  // Sub-pixel motes would be drawn at the 1 px floor as hard specks (stars in the sky,
  // sparkles on dark walls): only motes big enough to read as soft dust are shown.
  vAlpha = uAmount * edge * near * glint * smoothstep(0.7, 1.8, px);
  gl_Position = projectionMatrix * mv;
}
`;

const MOTE_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform vec3 fogColor;
uniform float fogDensity;
varying float vAlpha;
varying float vDepth;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a = vAlpha * (1.0 - smoothstep(0.1, 0.5, length(c)));
  if (a < 0.004) discard;
  float fog = 1.0 - exp(-fogDensity * fogDensity * vDepth * vDepth);
  gl_FragColor = vec4(mix(uColor, fogColor, fog), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a);
}
`;

/**
 * @param {any} ctx
 * @param {ReturnType<import('./peers.js').createPeers>} peers
 * @param {ReturnType<import('./particles.js').createParticles>} P
 * @param {ReturnType<import('./env.js').createEnv>} env
 * @param {() => number} getScale QualityParams.particleScale
 */
export function createAmbient(ctx, peers, P, env, getScale) {
  const rng = mulberry32(0x307e5);
  const seeds = new Float32Array(MOTE_MAX * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rng();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MOTE_MAX * 3), 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  const uniforms = {
    uEye: { value: new THREE.Vector3() },
    uDrift: { value: new THREE.Vector3() },
    uTime: { value: 0 },
    uPx: { value: 600 },
    uAmount: { value: 0 },
    uColor: { value: new THREE.Vector3(1, 0.96, 0.88) },
    fogColor: { value: new THREE.Color(0xb9c2c8) },
    fogDensity: { value: 0 },
    fogNear: { value: 1 },
    fogFar: { value: 1000 },
  };
  const material = new THREE.ShaderMaterial({
    name: 'fx-motes',
    uniforms,
    vertexShader: MOTE_VERTEX,
    fragmentShader: MOTE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    fog: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const motes = new THREE.Points(geometry, material);
  motes.name = 'fx-motes';
  motes.frustumCulled = false;
  motes.renderOrder = RENDER_ORDER.PARTICLES;
  motes.visible = false;
  const size = new THREE.Vector2();
  motes.onBeforeRender = (renderer, scene, camera) => {
    const rt = renderer.getRenderTarget();
    const h = rt ? rt.height : renderer.getDrawingBufferSize(size).y;
    uniforms.uPx.value = h * 0.5 * camera.projectionMatrix.elements[5];
  };

  /** @type {Array<{x: number, y: number, z: number, sun: number, sky: number, lamp: number, body: number, flame: number, lick: number, ember: number, haze: number, smoke: number}>} */
  const fires = [];
  for (let i = 0; i < MAX_FIRES; i++) fires.push({ x: 0, y: 0, z: 0, sun: 1, sky: 1, lamp: 0, body: 0, flame: 0, lick: 0, ember: 0, haze: 0, smoke: 0 });
  let fireCount = 0;
  let dust = 0;
  let amount = 0;
  let skyAtEye = 1;
  let skyTimer = 0;
  const drift = uniforms.uDrift.value;

  function emitFire(f, dt, scale) {
    P.setEnv(f.sun, f.sky, P.NO_GROUND, f.lamp + 1.2);
    // A bed of fire in the mouth of the barrel, masses of flame climbing out of it, licks tearing off the top.
    f.body += dt * 8 * scale;
    while (f.body >= 1) {
      f.body -= 1;
      P.emit(KIND.FLAMEBODY, f.x + randSigned() * 0.12, f.y - 0.02 + rand() * 0.08, f.z + randSigned() * 0.12, randSigned() * 0.1, randRange(0.15, 0.4), randSigned() * 0.1,
        randRange(0.28, 0.38), randRange(0.7, 0.9), randRange(0.4, 0.6), 0.05, 0.04, 0.035, 0.9, randRange(0.66, 0.8));
    }
    f.flame += dt * 13 * scale;
    while (f.flame >= 1) {
      f.flame -= 1;
      P.emit(KIND.FLAME, f.x + randSigned() * 0.1, f.y + 0.08 + rand() * 0.1, f.z + randSigned() * 0.1, randSigned() * 0.12, randRange(0.6, 1.05), randSigned() * 0.12,
        randRange(0.24, 0.34), randRange(0.4, 0.6), randRange(0.4, 0.62), 0.05, 0.04, 0.035, 0.92, randRange(0.74, 0.92));
    }
    f.lick += dt * 5 * scale;
    while (f.lick >= 1) {
      f.lick -= 1;
      P.emit(KIND.LICK, f.x + randSigned() * 0.1, f.y + 0.3 + rand() * 0.2, f.z + randSigned() * 0.1, randSigned() * 0.25, randRange(1.1, 1.9), randSigned() * 0.25,
        randRange(0.08, 0.13), randRange(0.5, 0.7), randRange(0.22, 0.36), 0.05, 0.04, 0.035, 0.9, randRange(0.62, 0.8));
    }
    f.ember += dt * 5 * scale;
    while (f.ember >= 1) {
      f.ember -= 1;
      P.emit(KIND.EMBER, f.x + randSigned() * 0.15, f.y + 0.15, f.z + randSigned() * 0.15, randSigned() * 0.35, randRange(1, 2.3), randSigned() * 0.35,
        randRange(0.008, 0.016), 0.6, randRange(1.2, 2.6), 1, 1, 1, 1, randRange(0.8, 1.05));
    }
    f.haze += dt * 4 * scale;
    while (f.haze >= 1) {
      f.haze -= 1;
      P.emit(KIND.SHIMMER, f.x + randSigned() * 0.12, f.y + 0.5, f.z + randSigned() * 0.12, randSigned() * 0.1, randRange(0.6, 1), randSigned() * 0.1,
        randRange(0.45, 0.65), randRange(1.5, 2), randRange(1, 1.6), 0.9, 0.86, 0.8, 0.06, 0);
    }
    f.smoke += dt * 3.2 * scale;
    while (f.smoke >= 1) {
      f.smoke -= 1;
      const tone = randRange(0.04, 0.075);
      P.emit(KIND.SMOKE, f.x + randSigned() * 0.1, f.y + 0.55, f.z + randSigned() * 0.1, randSigned() * 0.15, randRange(0.8, 1.2), randSigned() * 0.15,
        randRange(0.3, 0.42), randRange(3.2, 4.4), randRange(2.8, 4.2), tone, tone, tone, randRange(0.2, 0.3), 0);
    }
  }

  return {
    object: motes,
    get fireCount() {
      return fireCount;
    },

    /** Read the loaded map: its dust level and its fires. Call on WORLD_LOADED (and with null on unload). */
    setMap(mapDef) {
      fireCount = 0;
      dust = Math.max(0, Math.min(1, mapDef?.lighting?.dust ?? 0));
      if (!mapDef) return;
      for (const prop of mapDef.props || []) {
        const def = PROPS[prop.type];
        if (!def || def.emitter !== 'fire' || fireCount >= MAX_FIRES) continue;
        const f = fires[fireCount++];
        f.x = prop.x;
        f.y = prop.y + def.size[1];
        f.z = prop.z;
        const e = env.sample(f.x, f.y + 0.6, f.z, 3);
        f.sun = e.sun;
        f.sky = e.sky;
        f.lamp = e.lamp;
        f.body = f.flame = f.lick = f.ember = f.haze = f.smoke = 0;
      }
    },

    /** A fire that is not a map prop (previews, dev). */
    addFire(x, y, z) {
      if (fireCount >= MAX_FIRES) return;
      const f = fires[fireCount++];
      f.x = x;
      f.y = y;
      f.z = z;
      const e = env.sample(x, y + 0.6, z, 3);
      f.sun = e.sun;
      f.sky = e.sky;
      f.lamp = e.lamp;
      f.body = f.flame = f.lick = f.ember = f.haze = f.smoke = 0;
    },

    /**
     * @param {{x: number, y: number, z: number}} eye
     * @param {number} windX m/s @param {number} windZ m/s
     * @param {THREE.Color} sunColor @param {number} sunIntensity
     */
    update(dt, time, eye, windX, windZ, sunColor, sunIntensity) {
      const scale = getScale();
      for (let i = 0; i < fireCount; i++) {
        const f = fires[i];
        const dx = f.x - eye.x;
        const dz = f.z - eye.z;
        if (dx * dx + dz * dz < FIRE_RANGE * FIRE_RANGE) emitFire(f, dt, scale);
      }

      // Motes show where there is light to catch: fewer and dimmer under a roof.
      skyTimer -= dt;
      if (skyTimer <= 0) {
        skyTimer = 0.25;
        const v = peers.skyVisibility(eye.x, eye.y, eye.z);
        skyAtEye = Number.isFinite(v) ? v : ctx.world?.isCovered?.(eye.x, eye.y, eye.z, 30) ? 0.3 : 1;
      }
      const target = dust * (0.12 + 0.88 * skyAtEye) * Math.min(1, sunIntensity / 3);
      amount += (target - amount) * Math.min(1, dt * 2);
      const n = Math.min(MOTE_MAX, Math.round(MOTE_MAX * Math.min(1, scale / 1.3) * Math.min(1, 0.35 + dust)));
      motes.visible = amount > 0.01 && n > 0;
      if (!motes.visible) return;
      geometry.setDrawRange(0, n);
      drift.x = (drift.x + windX * 0.35 * dt) % MOTE_BOX;
      drift.y = (drift.y - 0.012 * dt) % MOTE_BOX;
      drift.z = (drift.z + windZ * 0.35 * dt) % MOTE_BOX;
      uniforms.uEye.value.set(eye.x, eye.y, eye.z);
      uniforms.uTime.value = time % 3600;
      uniforms.uAmount.value = amount * 0.8;
      const lum = Math.min(1.6, (sunIntensity / Math.PI) * 0.9);
      uniforms.uColor.value.set(sunColor.r * lum, sunColor.g * lum, sunColor.b * lum);
    },

    clear() {
      for (let i = 0; i < fireCount; i++) fires[i].body = fires[i].flame = fires[i].lick = fires[i].ember = fires[i].haze = fires[i].smoke = 0;
    },

    dispose() {
      motes.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
