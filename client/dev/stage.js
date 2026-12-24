// The pinned viewer stage (CONTRACT 11.3): every owner tunes models and
// materials under exactly this light. Also provides the engine shim that
// previews receive as ctx.engine.

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DEFAULT_LIGHTING } from '../../shared/maps/builder.js';
import { applyShaderPatches } from '../src/render/shaderPatches.js';
import { createPost } from '../src/render/post.js';
import { createLensArm, createScopeLens, lensRadius } from '../src/render/scopeLens.js';

const BACKGROUNDS = { studio: 0x2a2d30, dark: 0x0b0d0f };
const GROUND_ALBEDO = 0.18;
const FLASH_LIGHTS = 3;
/** Clear-sky fill relative to direct sun on a horizontal surface (about 1 : 5 outdoors). */
const SKY_TO_SUN = 0.19;
/**
 * Irradiance of the unscaled three r187 Sky addon on an upward surface for
 * DEFAULT_LIGHTING, as measureSkyIrradiance() reports it. The stage is pinned,
 * so this is a constant; after a three upgrade re-measure with `?measure=1`.
 */
const SKY_IRRADIANCE = 8.834;
/**
 * Saturation kept in the LIGHTING copy of the sky (1 = the addon's own colour).
 * The addon's blue is far purer than real skylight: its irradiance is about
 * 0.19 : 0.47 : 1 in linear RGB where a clear sky is nearer 0.6 : 0.75 : 1, and
 * unchanged it turns every shadow navy. Mixing 70% of the way to the
 * luminance gives 0.60 : 0.74 : 1 and leaves the luminance (so SKY_IRRADIANCE
 * and the sky : sun ratio) exactly as it was.
 */
const SKY_FILL_SATURATION = 0.3;
const SKY_OUTPUT = 'gl_FragColor = vec4( texColor, 1.0 );';
const SKY_UNIFORM = 'uniform float showSunDisc;';

/**
 * Turn a Sky addon instance into the lighting sky: its colour is pulled toward
 * its own luminance by SKY_FILL_SATURATION. Only the copy captured into the
 * PMREM is patched; a sky that is looked at keeps the addon's colour.
 * @returns {boolean} false when the addon's shader no longer has the expected lines (after a three upgrade)
 */
function desaturateSky(sky) {
  const material = sky.material;
  if (!material.fragmentShader.includes(SKY_OUTPUT) || !material.fragmentShader.includes(SKY_UNIFORM)) return false;
  material.uniforms.fillSaturation = { value: SKY_FILL_SATURATION };
  material.fragmentShader = material.fragmentShader
    .replace(SKY_UNIFORM, `${SKY_UNIFORM}\n\t\tuniform float fillSaturation;`)
    .replace(SKY_OUTPUT, 'gl_FragColor = vec4( mix( vec3( dot( texColor, vec3( 0.2126, 0.7152, 0.0722 ) ) ), texColor, fillSaturation ), 1.0 );');
  material.needsUpdate = true;
  return true;
}

/**
 * Cosine-weighted irradiance of the sky on an upward-facing surface, measured
 * by rendering it to a small float target: once straight up and four times
 * toward the horizon. Returns 0 when float render targets cannot be read.
 */
function measureSkyIrradiance(renderer, skyScene) {
  const N = 16;
  try {
    if (!renderer.extensions.has('EXT_color_buffer_float')) return 0;
    const target = new THREE.WebGLRenderTarget(N, N, { type: THREE.FloatType, depthBuffer: false });
    const cam = new THREE.PerspectiveCamera(90, 1, 1, 6000);
    const buf = new Float32Array(N * N * 4);
    const looks = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
    let total = 0;
    const rgb = [0, 0, 0];
    for (let k = 0; k < looks.length; k++) {
      cam.up.set(0, k === 0 ? 0 : 1, k === 0 ? -1 : 0);
      cam.lookAt(looks[k][0], looks[k][1], looks[k][2]);
      cam.updateMatrixWorld();
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(skyScene, cam);
      renderer.readRenderTargetPixels(target, 0, 0, N, N, buf);
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const a = ((i + 0.5) / N) * 2 - 1;
          const b = ((j + 0.5) / N) * 2 - 1; // +1 = the top row of the image
          const len = Math.sqrt(1 + a * a + b * b);
          // Height of this texel's direction: the view axis for the zenith shot, the image row otherwise.
          const cos = (k === 0 ? 1 : b) / len;
          if (cos <= 0) continue;
          const solidAngle = 4 / (N * N) / (len * len * len);
          const o = (j * N + i) * 4;
          const lum = 0.2126 * buf[o] + 0.7152 * buf[o + 1] + 0.0722 * buf[o + 2];
          if (!Number.isFinite(lum)) continue;
          total += lum * cos * solidAngle;
          for (let c = 0; c < 3; c++) rgb[c] += buf[o + c] * cos * solidAngle;
        }
      }
    }
    renderer.setRenderTarget(null);
    target.dispose();
    measureSkyIrradiance.rgb = rgb;
    return total;
  } catch {
    renderer.setRenderTarget(null);
    return 0;
  }
}
/** Linear RGB irradiance of the last measurement (its hue is the colour of every shadow on the stage). */
measureSkyIrradiance.rgb = [0, 0, 0];

/**
 * The game's spot-light pools, all dark (render/lightPool.js): the first-person scene always holds 5,
 * the world holds its preset's static + dynamic lights. Three compiles the light count into every
 * lit shader, and the finishes take their lite path below 4 (render/shaderPatches.js), so only with
 * these does the viewer draw finishes the way the game does at that preset.
 */
const GAME_VIEW_SPOTS = 5;
function addDarkSpots(scene, count) {
  for (let i = 0; i < count; i++) {
    const light = new THREE.SpotLight(0xffffff, 0, 10, Math.PI, 0.02, 2);
    light.position.set(0, -50 - i, 0);
    scene.add(light, light.target);
  }
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{bg: string, ruler: boolean, quality: string, qualityParams: object, measure?: boolean, gameLights?: boolean}} opts
 *   gameLights (&lights=game): the game's dark spot-light pools and shader patches, so finishes take the game's lite / full path
 */
export function createStage(canvas, opts) {
  if (opts.gameLights) applyShaderPatches();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  // three r187 folded the soft filter into PCFShadowMap (PCFSoftShadowMap is gone).
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.autoClear = false;
  renderer.info.autoReset = false;

  const scene = new THREE.Scene();
  const viewScene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.05, 800);
  camera.rotation.order = 'YXZ';
  const viewCamera = new THREE.PerspectiveCamera(55, 16 / 9, 0.01, 10);
  viewScene.add(viewCamera);

  // Image-based light: PMREM of the Sky addon set up from DEFAULT_LIGHTING.
  const sunDir = new THREE.Vector3(...DEFAULT_LIGHTING.sunDir).normalize();
  const makeSky = () => {
    const sky = new Sky();
    sky.scale.setScalar(4000);
    const u = sky.material.uniforms;
    u.turbidity.value = DEFAULT_LIGHTING.skyTurbidity;
    u.rayleigh.value = DEFAULT_LIGHTING.skyRayleigh;
    u.mieCoefficient.value = DEFAULT_LIGHTING.skyMie;
    u.mieDirectionalG.value = DEFAULT_LIGHTING.skyMieG;
    u.sunPosition.value.copy(sunDir);
    // Newer Sky addons draw clouds by default; the pinned stage is a clear sky.
    if (u.cloudCoverage) u.cloudCoverage.value = 0;
    // The DirectionalLight is the sun: the disc is left out of the environment
    // map so its energy is not counted twice (the Sky addon's own advice).
    if (u.showSunDisc) u.showSunDisc.value = 0;
    return sky;
  };
  const lightSky = makeSky();
  if (!desaturateSky(lightSky)) console.log('VIEWER NOTE the Sky addon shader changed: the lighting sky is not desaturated');
  const skyScene = new THREE.Scene();
  skyScene.add(lightSky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(skyScene, 0, 1, 5000);
  // The addon's radiance is unscaled HDR (far above 1). Scale the environment so
  // the sky lights an upward surface with SKY_TO_SUN of the sun's irradiance.
  const measured = opts.measure ? measureSkyIrradiance(renderer, skyScene) : 0;
  if (opts.measure) {
    const rgb = measureSkyIrradiance.rgb.map((c) => c.toFixed(3)).join(', ');
    console.log(`VIEWER NOTE sky irradiance = ${measured.toFixed(3)} (stage constant ${SKY_IRRADIANCE}), linear rgb = ${rgb}`);
  }
  const envIntensity = (SKY_TO_SUN * DEFAULT_LIGHTING.sunIntensity) / (measured > 1e-3 ? measured : SKY_IRRADIANCE);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = envIntensity;
  viewScene.environment = envTarget.texture;
  viewScene.environmentIntensity = envIntensity;
  if (opts.bg === 'sky') {
    // The sky that is looked at keeps the addon's own colour.
    const viewSkyScene = new THREE.Scene();
    viewSkyScene.add(makeSky());
    scene.background = pmrem.fromScene(viewSkyScene, 0, 1, 5000).texture;
    scene.backgroundIntensity = envIntensity;
  } else {
    scene.background = new THREE.Color(BACKGROUNDS[opts.bg] ?? BACKGROUNDS.studio);
  }
  pmrem.dispose();

  const sun = new THREE.DirectionalLight(DEFAULT_LIGHTING.sunColor, DEFAULT_LIGHTING.sunIntensity);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  scene.add(sun, sun.target);
  const viewSun = new THREE.DirectionalLight(DEFAULT_LIGHTING.sunColor, DEFAULT_LIGHTING.sunIntensity);
  viewSun.position.copy(sunDir);
  viewScene.add(viewSun);
  if (opts.gameLights) {
    const q = opts.qualityParams || {};
    addDarkSpots(scene, (q.staticLights ?? 6) + (q.dynamicLights ?? 3));
    addDarkSpots(viewScene, GAME_VIEW_SPOTS);
  }

  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(1, 96),
    new THREE.MeshStandardMaterial({ color: new THREE.Color(GROUND_ALBEDO, GROUND_ALBEDO, GROUND_ALBEDO), roughness: 1, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  ground.name = 'stage-ground';
  scene.add(ground);

  const flashLights = [];
  for (let i = 0; i < FLASH_LIGHTS; i++) {
    const light = new THREE.PointLight(0xffffff, 0, 10, 2);
    light.userData = { peak: 0, duration: 1, age: 1 };
    scene.add(light);
    flashLights.push(light);
  }
  let flashCursor = 0;

  // The scope lens, lazily: the engine's own pass (scopeLens.js) over a neutral post chain, built only
  // when a preview arms it (hud:scope) or a tool asks for the post-only reference frame. A neutral grade
  // reproduces this stage's direct canvas picture (postShaders.js), so a lens frame and a plain frame
  // are the same picture through different paths — the lens is the only difference left to measure.
  let post = null;
  let lensPass = null;
  const lensArm = createLensArm();
  let postOnly = false;
  const NEUTRAL_LOOK = { exposure: 1, balance: new THREE.Vector3(1, 1, 1), contrast: 1, saturation: 1, splitTone: 0, vignette: 0 };
  const NO_FX = { damage: 0, desaturation: 0, flash: 0, afterimage: 0, shock: 0, blur: 0, suppression: 0, capture: false };
  function ensureLensPost() {
    if (post) return;
    renderer.setClearColor(0x000000, 1);
    post = createPost(renderer);
    post.configure({ ao: false, bloom: false, aa: 'none', grain: false }, {});
    lensPass = createScopeLens(renderer, post.sceneTarget);
    lensPass.precompile(scene);
  }

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false;
  const uniforms = { time: { value: 0 }, windDir: { value: new THREE.Vector2(...DEFAULT_LIGHTING.windDir) }, windStrength: { value: DEFAULT_LIGHTING.windStrength } };
  const stats = { drawCalls: 0, triangles: 0, shadowCalls: 0, shadowTriangles: 0, lensCalls: 0, lensTriangles: 0, textures: 0, geometries: 0, programs: 0, pixelRatio: 1 };
  const box = new THREE.Box3();
  const sphere = new THREE.Sphere();
  const v = new THREE.Vector3();
  let width = 1;
  let height = 1;

  /** Fit the sun shadow frustum and the ground disc to a bounding sphere. */
  function fitTo(centre, radius) {
    const r = Math.max(radius, 0.25);
    sun.target.position.copy(centre);
    sun.position.copy(centre).addScaledVector(sunDir, r * 4);
    const cam = sun.shadow.camera;
    cam.left = -r * 1.6;
    cam.right = r * 1.6;
    cam.top = r * 1.6;
    cam.bottom = -r * 1.6;
    cam.near = 0.1;
    cam.far = r * 8;
    cam.updateProjectionMatrix();
    // Bias follows the shadow texel size, so a 40 m map and a 20 cm pistol are both clean.
    const texel = (r * 3.2) / sun.shadow.mapSize.x;
    sun.shadow.normalBias = texel * 2;
    sun.shadow.bias = -Math.min(0.0005, texel * 0.02);
    ground.scale.setScalar(Math.max(4, r * 6));
    ground.position.set(centre.x, 0, centre.z);
  }

  function setCamera(pos, target) {
    camera.position.set(pos[0], pos[1], pos[2]);
    controls.target.set(target[0], target[1], target[2]);
    camera.lookAt(controls.target);
    controls.update();
  }

  /** Frame an object from a three-quarter angle and fit the light to it. @returns {boolean} false when it has no geometry */
  function frameObject(object, keepCamera) {
    object.updateWorldMatrix(true, true);
    box.setFromObject(object);
    if (box.isEmpty()) return false;
    box.getBoundingSphere(sphere);
    fitTo(sphere.center, sphere.radius);
    if (!keepCamera) {
      const dist = (sphere.radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.15;
      v.set(0.62, 0.42, 0.66).normalize().multiplyScalar(dist).add(sphere.center);
      setCamera([v.x, v.y, v.z], [sphere.center.x, sphere.center.y, sphere.center.z]);
    }
    return true;
  }

  function addRuler() {
    const grid = new THREE.GridHelper(20, 20, 0x9aa1a7, 0x4a4f54);
    grid.position.y = 0.002;
    scene.add(grid);
    // A 1.8 m figure for scale: body 1.56 m plus a 0.24 m head.
    const mat = new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.9 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.56, 0.25), mat);
    body.position.set(-1.2, 0.78, 0);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.24, 0.22), mat);
    head.position.set(-1.2, 1.68, 0);
    body.castShadow = head.castShadow = true;
    scene.add(body, head);
  }
  if (opts.ruler) addRuler();

  function resize(w, h) {
    width = Math.max(1, Math.floor(w));
    height = Math.max(1, Math.floor(h));
    renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    viewCamera.aspect = width / height;
    viewCamera.updateProjectionMatrix();
  }

  function update(dt, time) {
    uniforms.time.value = time;
    for (const light of flashLights) {
      const d = light.userData;
      if (d.age >= d.duration) continue;
      d.age += dt;
      light.intensity = d.age >= d.duration ? 0 : d.peak * (1 - d.age / d.duration);
    }
  }

  function render() {
    viewCamera.position.copy(camera.position);
    viewCamera.quaternion.copy(camera.quaternion);
    viewCamera.updateMatrixWorld();
    // Armed (engine.setScopeLens) or post-only (a tool's reference): the engine's sequence
    // (render/index.js) — hole, world, first-person layer, lens, neutral post to the canvas.
    const armed = lensArm.take();
    if (armed || postOnly) {
      ensureLensPost();
      const pr = renderer.getPixelRatio();
      post.setSize(Math.floor(width * pr), Math.floor(height * pr));
      const radius = armed ? lensRadius(height) : 0;
      const lens = armed && radius >= 1 ? { amount: armed.amount, fov: armed.fov, radius } : null;
      const view = { heightCss: height, pixelRatio: pr, bufferWidth: post.sceneTarget.width, bufferHeight: post.sceneTarget.height, scale: 1, depthFirst: false };
      renderer.info.reset();
      renderer.setRenderTarget(post.sceneTarget);
      renderer.clear(true, true, false);
      if (lens && lens.amount >= 1) lensPass.hole(post.sceneTarget, lens, view);
      renderer.render(scene, camera);
      renderer.clearDepth();
      renderer.render(viewScene, viewCamera);
      stats.lensCalls = 0;
      stats.lensTriangles = 0;
      if (lens) {
        const drawn = lensPass.render(scene, camera, lens, view);
        stats.lensCalls = drawn.calls;
        stats.lensTriangles = drawn.triangles;
        lensPass.composite(post.sceneTarget, lens, view);
      }
      stats.drawCalls = renderer.info.render.calls;
      stats.triangles = renderer.info.render.triangles;
      stats.textures = renderer.info.memory.textures;
      stats.geometries = renderer.info.memory.geometries;
      stats.programs = renderer.info.programs ? renderer.info.programs.length : 0;
      stats.pixelRatio = pr;
      post.render(camera, NEUTRAL_LOOK, NO_FX, uniforms.time.value);
      return;
    }
    renderer.info.reset();
    renderer.clear();
    renderer.render(scene, camera);
    renderer.clearDepth();
    renderer.render(viewScene, viewCamera);
    stats.drawCalls = renderer.info.render.calls;
    stats.triangles = renderer.info.render.triangles;
    stats.lensCalls = 0;
    stats.lensTriangles = 0;
    stats.textures = renderer.info.memory.textures;
    stats.geometries = renderer.info.memory.geometries;
    stats.programs = renderer.info.programs ? renderer.info.programs.length : 0;
    stats.pixelRatio = renderer.getPixelRatio();
  }

  const noop = () => {};
  function precompile(object3d) {
    let first = false;
    for (let o = object3d; o; o = o.parent) if (o === viewScene) first = true;
    try {
      return renderer.compileAsync(object3d, first ? viewCamera : camera, first ? viewScene : scene).then(noop, noop);
    } catch {
      return Promise.resolve();
    }
  }
  /** What previews see as ctx.engine: the real objects, a working flash light, inert screen effects. */
  const engine = {
    renderer,
    scene,
    camera,
    viewScene,
    viewCamera,
    sun,
    uniforms,
    setLighting: noop,
    setStaticLights: noop,
    flashLight(x, y, z, colorHex, intensity, range, duration) {
      const light = flashLights[flashCursor];
      flashCursor = (flashCursor + 1) % flashLights.length;
      light.position.set(x, y, z);
      light.color.setHex(colorHex);
      light.distance = range;
      light.intensity = intensity;
      light.userData.peak = intensity;
      light.userData.duration = Math.max(duration, 0.001);
      light.userData.age = 0;
    },
    setViewLight(sunAmount, skyAmount) {
      viewSun.intensity = DEFAULT_LIGHTING.sunIntensity * sunAmount;
      viewScene.environmentIntensity = envIntensity * skyAmount;
    },
    /** Arm the real scope lens for the next render (the engine's seam, same signature). */
    setScopeLens(amount, fovDeg) {
      lensArm.arm(amount, fovDeg);
    },
    /** Dev seam: draw through the neutral post chain without a lens (scope-check's zoomed reference). */
    setPostOnly(on) {
      postOnly = !!on;
    },
    screenFx: { pulseDamage: noop, setDamage: noop, setDesaturation: noop, flash: noop, shock: noop, setBlur: noop, reset: noop },
    setQuality: noop,
    getQuality: () => ({ preset: opts.quality || 'high', auto: false, pixelRatio: renderer.getPixelRatio(), params: opts.qualityParams }),
    resize,
    // With &lights=game, as the engine's: compile an object's programs ahead, for the first-person
    // scene when it sits under it, else the world (the camo warm-up is measured this way).
    precompile: opts.gameLights ? precompile : () => Promise.resolve(),
    getStats: () => stats,
    getMaxAnisotropy: () => renderer.capabilities.getMaxAnisotropy(),
    project(x, y, z, out) {
      v.set(x, y, z).project(camera);
      out.x = (v.x * 0.5 + 0.5) * width;
      out.y = (-v.y * 0.5 + 0.5) * height;
      out.behind = v.z > 1;
      return out;
    },
    setPreview: noop,
  };

  fitTo(new THREE.Vector3(0, 0.5, 0), 1.5);
  setCamera([2.2, 1.6, 2.6], [0, 0.5, 0]);
  return { THREE, renderer, scene, camera, viewScene, viewCamera, controls, engine, ground, stats, envIntensity, resize, update, render, frameObject, setCamera, fitTo };
}
