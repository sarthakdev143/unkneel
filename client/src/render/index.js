// ctx.engine (CONTRACT 9.4): the renderer, both scenes and cameras, sky / sun /
// fog / image-based light, the sun shadow rig, the fixed light pools, the post
// chain with its screen effects, quality presets with the adaptive pixel-ratio
// governor, resize, context loss and the preview viewport.
//
// Frame: [sun shadow map] -> world -> first-person layer (own FOV, front 10%
// of the depth range) into one HDR target -> [scope lens: the world again at
// the lens FOV, composited as a circle (scopeLens.js)] -> post chain (post.js)
// -> canvas -> preview viewport on top.

import * as THREE from 'three';
import { EV } from '../../../shared/events.js';
import { DEFAULT_LIGHTING } from '../../../shared/maps/builder.js';
import { QUALITY, DETAIL, QUALITY_PRESETS, SHADOW, classifyGpu, createGovernor, createShadowClock, lensDepthFirst, lensDepthFirstCandidate, pixelRatioCap, provesFillBound, sharpenFor } from './quality.js';
import { createSky } from './sky.js';
import { lockToCamera } from './viewProbe.js';
import { createShadowRig } from './shadowRig.js';
import { createLightPool } from './lightPool.js';
import { createPost } from './post.js';
import { createLensArm, createScopeLens, lensRadius } from './scopeLens.js';
import { createScreenFx } from './screenFx.js';
import { createLook } from './look.js';
import { createPreviewStage } from './previewStage.js';
import { createFullscreen } from './fullscreen.js';
import { applyShaderPatches, restoreShaderPatches } from './shaderPatches.js';
import { VIEW_DEPTH_RANGE } from './postShaders.js';
import { registerEngineCommands } from './commands.js';
import { createGpuTimer } from './gpuTimer.js';
import { createWorldGate } from './worldGate.js';
import { createProgramQueue, compileAside, LINKS_IN_FLIGHT, COMPILE_BUDGET_MS, LOADING_BUDGET_MS } from './programQueue.js';
import { createPresetSwitch, canStage } from './presetSwitch.js';
import { drawAhead, uploadAhead } from './warmDraw.js';

export { QUALITY };

const noop = () => {};
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
/** Frames of a fresh world or preset say nothing about steady load: the governor waits this long. */
const GOVERNOR_GRACE_SECONDS = 3;
const DPR_POLL_SECONDS = 1;
/** Auto quality: a preset whose frames stay above this at the lowest pixel ratio for PRESET_STEP_SECONDS steps down. */
const PRESET_STEP_MS = 24;
const PRESET_STEP_SECONDS = 4;
/** Steps of the program queue that run no unit after a preset goes in (its first frames). */
const SWITCH_HOLD_STEPS = 30;
/** Without a frame for this long, a timer steps the program queue (pump). */
const PUMP_AFTER_MS = 1000;
/**
 * Fraction of direct sun that reaches shadowed surfaces: a stand-in for the
 * first bounce off sunlit ground and walls. It warms the sky-blue fill toward
 * neutral and keeps open shade from sinking into the tone curve's toe.
 */
const SUN_BOUNCE = 0.07;

/** WebGLShadowMap's depth-pass side per material side (three r187, PCF): what its programs are keyed on. */
const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };

/**
 * A scene that holds only stand-ins for `source`'s lights as a preset will show them (`shown`: the
 * light pool's slots; every other light as it is), with its fog and environment: what three keys a
 * lit program on, so the programs compiled against it are the ones the preset will draw with.
 * @param {THREE.Scene} source
 * @param {Map<THREE.Object3D, boolean>} shown
 */
function lightStandIn(source, shown) {
  const proxy = new THREE.Scene();
  proxy.fog = source.fog;
  proxy.environment = source.environment;
  proxy.environmentIntensity = source.environmentIntensity;
  proxy.environmentRotation.copy(source.environmentRotation);
  const visible = (o) => {
    for (let p = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  };
  source.traverse((o) => {
    if (!o.isLight) return;
    if (!(shown.has(o) ? shown.get(o) : visible(o))) return;
    const copy = o.clone(false);
    copy.visible = true;
    proxy.add(copy);
  });
  return proxy;
}

/** What three keys an object's programs on, besides its material: one compile unit per distinct value. */
function programHint(o, material) {
  const g = o.geometry;
  const a = g?.attributes || {};
  return `${material.id}|${o.isInstancedMesh ? 1 : 0}${o.instanceColor ? 1 : 0}${o.isSkinnedMesh ? 1 : 0}${o.isBatchedMesh ? 1 : 0}${o.receiveShadow ? 1 : 0}${o.isPoints ? 1 : 0}${o.isLine ? 1 : 0}${o.isSprite ? 1 : 0}|${a.tangent ? 1 : 0}${a.color?.itemSize || 0}${a.uv1 ? 1 : 0}${a.uv2 ? 1 : 0}${a.uv3 ? 1 : 0}${Object.keys(g?.morphAttributes || {}).length}`;
}

/**
 * Opaque order of DETAIL.frontToBack: render order first (the pass probe, the backdrop and the sky
 * dome keep their places), then nearest first, regardless of material.
 */
function frontToBack(a, b) {
  return a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id;
}

/** Vertex data prepareWorld uploads in one unit of the program queue, at most (one larger object goes alone). */
const UPLOAD_UNIT_BYTES = 2 * 1024 * 1024;

export function createEngine() {
  let ctx = null;
  /** @type {THREE.WebGLRenderer|null} */
  let renderer = null;
  let gl = null;
  let sky = null;
  let post = null;
  let lensPass = null;
  let preview = null;
  let previewQuad = null;
  let presetName = 'low';
  let auto = true;
  let pixelRatio = 1;
  let width = 1;
  let height = 1;
  let contextLost = false;
  let restorePending = false;
  const shadowClock = createShadowClock();
  let shadowThisFrame = true;
  /** This frame's shadow refresh was due but held back by a fully raised scope lens: its stats read 0. */
  let shadowHeld = false;
  let dprPoll = 0;
  let lastDpr = 1;
  let gpuName = '';
  let disposed = false;
  /** Seconds spent at the pixel-ratio floor while still over budget (auto preset step-down). */
  let overBudget = 0;
  /** The pixel-ratio cap applyPixelRatio last computed (the governor's ceiling). */
  let pixelCap = 1;
  /**
   * Latched once the auto governor holds the ratio below its cap with nothing on trial: frames are
   * limited by pixels, so a discrete GPU draws the scope lens depth-first too. Reset by a preset change.
   */
  let fillBound = false;
  /** GPU time per pass (dev / benchmark: `engine.gpu on`); issues no query until switched on. */
  let gpuTimer = null;
  /** A pixel ratio pinned by the `engine.scale` dev command (benchmarks); 0 = none. */
  let pinnedRatio = 0;
  /** Dev overrides of the preset's DETAIL (`engine.tune key value`): A/B one switch at a time. */
  const tune = {};
  /** Frames drawn with the world: before the first, a preset goes in at once (nothing is compiled yet). */
  let framesDrawn = 0;
  /** The app state of the last frame (update): a match load holds a preparation (WORLD_LOADED). */
  let frameState = null;
  /** A world has been built (WORLD_LOADED): until then engine.precompile submits at once (boot). */
  let worldSeen = false;
  /** What prepareWorld has planned already, for the preset it planned under: a world built in parts plans each program once. */
  let worldPlanned = { preset: null, keys: new Set() };
  /** prepareWorld batches still running: the world gate holds the warm frames until none is. */
  let worldPreparing = 0;
  /** Their runs in the program queue: a match load cancels them (prepareScenes prepares the match's world). */
  const worldRuns = new Set();
  /** Objects whose buffers and textures prepareWorld has put on the GPU already. */
  let worldUploaded = new WeakSet();
  /** KHR_parallel_shader_compile: without it a program cannot be compiled behind the frame. */
  let parallelCompile = false;
  /** The shadow pass's depth material, stood in for while a preset prepares (shadowUnit). */
  let depthTwin = null;
  /** Hooks around the compiles of a preset being prepared (addPresetHook). */
  const presetHooks = new Set();
  /**
   * Every compile behind the frame: engine.precompile and the preset being prepared. One program
   * links at a time while the game is on screen, any number behind the loading screen (update).
   */
  const programs = createProgramQueue({
    alive: (p) => !!renderer && renderer.info.programs.includes(p),
    report: (err) => ctx?.debug?.reportError?.('engine.precompile', err),
    // A program's first use (three reads its logs and uniform table) as soon as it has linked, so
    // the frame that switches presets makes no synchronous call into a busy GPU process.
    warm: (p) => {
      p.getUniforms?.();
      p.getAttributes?.();
    },
  });
  /** When a frame last stepped the queue (update). */
  let lastStep = -Infinity;
  let pumping = false;
  /**
   * Frames step the queue (update); without them for a second (boot awaits precompiles before the loop
   * starts, a hidden tab) a timer does, with no link limit: there is no frame to keep smooth. Not
   * sooner: a slow frame (Ultra on an Intel HD 4000 draws at 90-140 ms) is still a frame to protect.
   */
  function pump() {
    if (pumping) return;
    pumping = true;
    const tick = () => {
      if (disposed || !programs.busy()) {
        pumping = false;
        return;
      }
      if (performance.now() - lastStep > PUMP_AFTER_MS && !contextLost) {
        programs.setLimit(Infinity, LOADING_BUDGET_MS);
        programs.step();
      }
      setTimeout(tick, 16);
    };
    setTimeout(tick, 16);
  }
  /** The preset's engine detail with any dev overrides (set by applyQuality). */
  let detail = DETAIL[presetName];
  const detailNow = () => Object.freeze({ ...DETAIL[presetName], ...tune });

  const scene = new THREE.Scene();
  scene.name = 'world';
  const viewScene = new THREE.Scene();
  viewScene.name = 'first-person';
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 800);
  camera.rotation.order = 'YXZ';
  const viewCamera = new THREE.PerspectiveCamera(55, 16 / 9, 0.01, 10);
  viewScene.add(viewCamera);
  scene.fog = new THREE.FogExp2(0xb9c2c8, 0.006);

  const shadowRig = createShadowRig();
  const sun = shadowRig.sun;
  sun.shadow.intensity = 1 - SUN_BOUNCE;
  scene.add(sun, sun.target);
  const viewSun = new THREE.DirectionalLight(0xfff1dc, 4.2);
  viewSun.name = 'engine-view-sun';
  viewSun.castShadow = false;
  viewScene.add(viewSun, viewSun.target);
  const lights = createLightPool(scene, viewScene);
  const fx = createScreenFx();
  const governor = createGovernor();

  const uniforms = { time: { value: 0 }, windDir: { value: new THREE.Vector2(1, 0) }, windStrength: { value: 0.3 } };
  const stats = { drawCalls: 0, triangles: 0, shadowCalls: 0, shadowTriangles: 0, textures: 0, geometries: 0, programs: 0, pixelRatio: 1, lensCalls: 0, lensTriangles: 0 };
  /** The scope lens: armed by the camera rig each frame (setScopeLens), drawn by the next render only. */
  const lensArm = createLensArm();
  /** Behind an opaque shell screen the world is not drawn (setWorldVisible, worldGate.js). */
  const worldGate = createWorldGate();
  /** This frame's verdict of the gate (taken in update, read by render). */
  let drawWorld = true;
  const lens = { amount: 0, fov: 0, radius: 0 };
  const lensView = { heightCss: 1, pixelRatio: 1, bufferWidth: 1, bufferHeight: 1, scale: 1, depthFirst: false };
  const look = createLook();
  let lighting = DEFAULT_LIGHTING;
  let sunBase = 4.2;
  let envBase = 0.09;
  let viewSunAmount = 1;
  let viewSkyAmount = 1;
  const fogColor = new THREE.Color();
  const v = new THREE.Vector3();
  const bufferSize = new THREE.Vector2();
  const offs = [];

  // Draws nothing (empty draw range). As the first object of the world's
  // opaque list its onBeforeRender runs right after the shadow pass, which is
  // the only place the two passes can be told apart in renderer.info.
  const probe = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false, fog: false }));
  probe.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  probe.geometry.setDrawRange(0, -1);
  probe.name = 'engine-pass-probe';
  probe.frustumCulled = false;
  probe.renderOrder = -1e9;
  let probed = false;
  let probeCalls = 0;
  let probeTriangles = 0;
  probe.onBeforeRender = () => {
    if (probed || !renderer) return;
    probed = true;
    // The shadow pass is over: the rest of renderer.render(scene) is the world's colour pass.
    gpuTimer?.mark('world');
    probeCalls = renderer.info.render.calls;
    probeTriangles = renderer.info.render.triangles;
  };
  scene.add(probe);

  function applyViewLight() {
    viewSun.intensity = sunBase * viewSunAmount;
    viewScene.environmentIntensity = envBase * viewSkyAmount;
  }

  function applyPixelRatio() {
    if (!renderer) return;
    lastDpr = globalThis.devicePixelRatio || 1;
    const cap = pixelRatioCap(lastDpr, QUALITY[presetName].pixelRatioMax, width, height, renderer.capabilities.maxTextureSize || 8192);
    governor.setCap(cap);
    pixelCap = cap;
    pixelRatio = pinnedRatio > 0 ? pinnedRatio : auto ? governor.ratio : cap;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    renderer.getDrawingBufferSize(bufferSize);
    post?.setSize(bufferSize.x, bufferSize.y);
    post?.setSharpen(sharpenFor(pixelRatio / lastDpr));
    stats.pixelRatio = pixelRatio;
  }

  /**
   * Dev / benchmark: override one DETAIL switch of the running preset (`engine.tune key value`;
   * no value clears it, no key clears all), then re-apply the preset. Returns the detail in force.
   */
  function tuneDetail(key, value) {
    if (key === undefined || key === null || key === '') {
      for (const k of Object.keys(tune)) delete tune[k];
    } else if (value === undefined || value === null || value === '') {
      delete tune[key];
    } else {
      const n = Number(value);
      tune[key] = value === 'true' ? true : value === 'false' ? false : Number.isFinite(n) && String(value).trim() !== '' ? n : value;
    }
    applyQuality(true);
    return detail;
  }

  /** Dev / benchmark: render at a fixed pixel ratio (0 or less hands it back to the preset and governor). */
  function pinPixelRatio(ratio) {
    const r = Number(ratio);
    pinnedRatio = Number.isFinite(r) && r > 0 ? clamp(r, 0.25, 4) : 0;
    applyPixelRatio();
    governor.pause(GOVERNOR_GRACE_SECONDS);
    return pixelRatio;
  }

  function resize(w, h) {
    width = Math.max(1, Math.floor(w));
    height = Math.max(1, Math.floor(h));
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    viewCamera.aspect = width / height;
    viewCamera.updateProjectionMatrix();
    applyPixelRatio();
  }

  /**
   * The lens's composite and masks, and its depth-first pass wherever the preset could use it on this
   * GPU (lensDepthFirstCandidate: whatever the fill-bound latch says later, so a latch that flips
   * mid-match finds its programs compiled). Nothing on a lost context: the restore compiles again.
   */
  function precompileLens() {
    if (!lensPass || contextLost) return;
    lensPass.precompile(lensDepthFirstCandidate(presetName, gpuName) ? scene : undefined);
  }

  function applyQuality(emit) {
    const params = QUALITY[presetName];
    detail = detailNow();
    governor.reset(pixelRatioCap(globalThis.devicePixelRatio || 1, params.pixelRatioMax, width, height));
    governor.pause(GOVERNOR_GRACE_SECONDS);
    applyPixelRatio();
    shadowRig.setQuality(params.shadowMapSize, detail.shadowSoftness);
    worldGate.warm();
    lights.setLimits(detail.staticLights ?? params.staticLights, detail.dynamicLights ?? params.dynamicLights, !!detail.viewLite);
    fillBound = false;
    // The preset sets how many lights the world has, and three keys every program on that count:
    // compile the lens's depth-first pass for the new count now, not at the first scope-in.
    precompileLens();
    post?.configure(params, detail);
    // Nearest first where the GPU is fill-bound (DETAIL.frontToBack); three's material grouping elsewhere.
    renderer?.setOpaqueSort(detail.frontToBack ? frontToBack : null);
    if (renderer) renderer.shadowMap.needsUpdate = true;
    if (emit) ctx?.events.emit(EV.QUALITY_CHANGED, { preset: presetName, auto, params });
  }

  /**
   * A preset change (CONTRACT 9.4): the old preset stays in force, and on screen, while the new one's
   * programs compile behind it (presetSwitch.js); it goes in, with QUALITY_CHANGED, on the frame
   * after the last one links. At once where nothing can be prepared, or when it is the one in force.
   */
  const presets = createPresetSwitch({
    queue: programs,
    plan: planPreset,
    staged: (name) => canStage({ preset: name, inForce: presetName, renderer: !!renderer, contextLost, parallel: parallelCompile, framesDrawn }),
    commit: (name, isAuto) => {
      presetName = name;
      auto = isAuto;
      applyQuality(true);
      // Whatever was made ahead for another preset (one picked and replaced on the way) goes.
      dropStaged();
      // The warm-ups QUALITY_CHANGED queues (camo, the soldier) wait out the switch's first frames:
      // a link starting now would stall the GPU process those frames need.
      programs.hold(SWITCH_HOLD_STEPS);
    },
    // A preparation dropped: the shadow map and post targets it allocated ahead are freed (a 4096
    // map alone is 64 MB on an Intel HD 4000).
    discard: () => dropStaged(),
    report: (err) => ctx?.debug?.reportError?.('engine.setQuality', err),
  });

  /** Free the resources staged for a preset that is not in force (shadowRig.discardPrepared, post.trim). */
  function dropStaged() {
    shadowRig.discardPrepared();
    post?.trim();
  }

  function setQuality(next) {
    const wantAuto = !QUALITY_PRESETS.includes(next);
    presets.request(wantAuto ? classifyGpu(gpuName) : next, wantAuto);
    if (presets.pending() !== null) pump();
  }

  /** Run `fn` with the scene target bound: both layers draw into it, and three keys programs on the output. */
  function withSceneTarget(fn) {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(post.sceneTarget);
    try {
      return fn();
    } finally {
      renderer.setRenderTarget(previous);
    }
  }

  /** Compile `root` against `lightScene`'s lights into the scene target; not waited for. */
  function compileInto(root, cam, lightScene) {
    withSceneTarget(() => renderer.compile(root, cam, lightScene));
  }

  /** compileAside (programQueue.js) on this renderer's material state. */
  const keepPrograms = (root, compile) => compileAside(renderer.properties, root, compile);

  /** A unit of the program queue: `compile` under the hooks of `preset` (null: the one in force); the programs it made. */
  function unit(preset, compile, after = null, root = null) {
    const withHooks = (fn) => {
      const hooks = preset ? [...presetHooks] : [];
      for (const h of hooks) h.enter?.(preset);
      try {
        fn();
      } finally {
        for (const h of hooks) h.exit?.();
      }
    };
    return () => {
      if (!renderer || contextLost) return [];
      const list = renderer.info.programs;
      const before = list.length;
      // For the preset in force (the match warm-up) an object whose materials were all drawn or compiled
      // before and that makes no program is drawn ahead already: no warm draw, so a match on the world
      // Home already showed loads in a few frames.
      const known = preset === presetName && root ? allKnown(root) : false;
      withHooks(compile);
      const made = list.slice(before);
      // Once linked: the warm draw, under the same hooks (the program key must be the same).
      if (after && !(known && made.length === 0)) made.after = () => renderer && !contextLost && withHooks(after);
      return made;
    };
  }

  /** Every material of `o` already has a program (it was drawn or compiled before). */
  function allKnown(o) {
    const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    return list.length > 0 && list.every((m) => !!renderer.properties.get(m).currentProgram);
  }

  /** Tiny targets in the formats the frame draws into: the scene target's, and the shadow map's. */
  let warmTargets = null;
  function warmTarget(kind) {
    if (!warmTargets) {
      const sceneT = post.sceneTarget;
      const scenes = new THREE.WebGLRenderTarget(4, 4, { type: sceneT.texture.type, colorSpace: sceneT.texture.colorSpace, depthBuffer: true, stencilBuffer: false, generateMipmaps: false });
      scenes.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
      const shadows = new THREE.WebGLRenderTarget(4, 4);
      shadows.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
      shadows.depthTexture.format = THREE.DepthFormat;
      shadows.depthTexture.compareFunction = THREE.LessEqualCompare;
      warmTargets = { scene: scenes, shadow: shadows };
    }
    return warmTargets[kind];
  }

  /**
   * Draw `o` once with `material` into a tiny target of the frame's format, under `lightScene`'s
   * lights. A linked program is not yet everything a draw needs: the GPU process builds more on the
   * first draw of a program with a vertex layout and an output format (ANGLE's D3D11 shader variants
   * on an Intel HD 4000), and the frame that switched presets spent 0.6-1.7 s there with the main
   * thread idle. Drawn here, ahead, one a frame, the switch draws nothing for the first time.
   * Through drawAhead (warmDraw.js): its buffers go up first, or the object, and every object sharing
   * its geometry, would draw nothing from then on.
   */
  function warmDraw(o, material, lightScene, cam, kind) {
    if (!renderer || contextLost || !o.geometry || !material) return;
    const previous = renderer.getRenderTarget();
    const shadowDue = renderer.shadowMap.needsUpdate;
    renderer.shadowMap.needsUpdate = false;
    try {
      renderer.setRenderTarget(warmTarget(kind));
      drawAhead(renderer, o, material, lightScene, cam);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.shadowMap.needsUpdate = shadowDue;
    }
  }

  /** Dress the shadow pass's depth material for `material` (WebGLShadowMap's getDepthMaterial). */
  function dressTwin(o, material) {
    if (!depthTwin) depthTwin = new THREE.MeshDepthMaterial();
    const twin = o.customDepthMaterial || depthTwin;
    twin.side = material.shadowSide ?? SHADOW_SIDE[material.side] ?? THREE.BackSide;
    twin.alphaMap = material.alphaMap;
    twin.alphaTest = material.alphaToCoverage === true ? 0.5 : material.alphaTest;
    twin.map = material.map;
    twin.displacementMap = material.displacementMap;
    twin.displacementScale = material.displacementScale;
    twin.displacementBias = material.displacementBias;
    twin.clipShadows = material.clipShadows;
    twin.clippingPlanes = material.clippingPlanes;
    twin.clipIntersection = material.clipIntersection;
    twin.wireframe = material.wireframe;
    return twin;
  }

  /**
   * The shadow pass draws each caster with a depth material of its own (WebGLShadowMap's
   * getDepthMaterial): a stand-in dressed the same way, compiled on the caster, makes the program the
   * pass will find (three shares programs by key). Kept for the engine's life: what it holds is what
   * the pass will use.
   */
  function shadowUnit(preset, o, material, cam, lightScene, root) {
    const withTwin = (fn) => {
      const twin = dressTwin(o, material);
      const own = o.material;
      o.material = twin;
      try {
        keepPrograms(o, () => fn(twin));
      } finally {
        o.material = own;
      }
    };
    return unit(
      preset,
      () => {
        // Gone from the scene since the pass was planned (a corpse, an effect): its material may be disposed.
        if (preset && !inScene(o, root)) return;
        withTwin(() => compileInto(o, cam, lightScene));
      },
      () => {
        if (inScene(o, root)) withTwin((twin) => warmDraw(o, twin, lightScene, cam, 'shadow'));
      },
    );
  }

  /**
   * One unit per distinct program an object under `root` will be drawn with (and cast its shadow with). A
   * preset's units skip an object that has left `root` by the time they run: compiling a disposed
   * material would make programs nothing ever releases.
   */
  function addUnits(root, cam, lightScene, preset, list, seen, shadowScene = null, done = null) {
    root.traverse((o) => {
      if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite) || !o.material) return;
      const materials = Array.isArray(o.material) ? o.material : [o.material];
      const key = materials.map((m) => programHint(o, m)).join('+');
      // done: what an earlier pass of the same preparation already compiled and drew (marked when
      // its unit ran, so a pass dropped by a rescan leaves nothing marked that never ran).
      if (!seen.has(key) && !done?.has(key)) {
        seen.add(key);
        list.push(
          unit(
            preset,
            () => {
              done?.add(key);
              if (!preset) compileInto(o, cam, lightScene);
              else if (inScene(o, root)) keepPrograms(o, () => compileInto(o, cam, lightScene));
            },
            // A preset's (or a match's) program is also drawn once ahead (warmDraw).
            preset
              ? () => {
                  if (inScene(o, root)) keepPrograms(o, () => materials.forEach((m) => warmDraw(o, m, lightScene, cam, 'scene')));
                }
              : null,
            o,
          ),
        );
      }
      // The shadow pass's programs, for a preset being prepared: only the world casts (the sun; the
      // first-person layer has no shadow pass), and that pass draws without fog or environment.
      if (!shadowScene || !o.castShadow || o.isSprite || !renderer.shadowMap.enabled) return;
      for (const m of materials) {
        const shadowKey = `d:${o.customDepthMaterial ? o.customDepthMaterial.id : ''}:${m.shadowSide ?? m.side}:${m.map && m.alphaTest > 0 ? 1 : 0}${m.alphaMap && m.alphaTest > 0 ? 1 : 0}${m.displacementMap ? 1 : 0}|${programHint(o, { id: 0 })}`;
        if (seen.has(shadowKey) || done?.has(shadowKey)) continue;
        seen.add(shadowKey);
        const shadow = shadowUnit(preset, o, m, cam, shadowScene, root);
        list.push(() => {
          done?.add(shadowKey);
          return shadow();
        });
      }
    });
  }

  /**
   * The compile units of `name`: every object of both scenes against the light set the preset will
   * show, the shadow pass's depth programs, the scope lens's depth-first pass and the post passes it
   * adds. Built from the scenes as they stand (one call a pass: presetSwitch.js).
   */
  function planPreset(name, memo = {}) {
    if (!renderer || contextLost) return [];
    memo.world = memo.world || new Set();
    memo.view = memo.view || new Set();
    const params = QUALITY[name];
    const d = { ...DETAIL[name], ...tune };
    const shown = lights.visibilityFor(d.staticLights ?? params.staticLights, d.dynamicLights ?? params.dynamicLights, !!d.viewLite);
    const world = lightStandIn(scene, shown);
    const view = lightStandIn(viewScene, shown);
    const list = [];
    // A material both scenes draw is two programs (each scene's own light set): one dedup set each.
    // WebGLShadowMap draws its casters with an empty scene: no fog, no environment, the world's lights.
    const shadowWorld = lightStandIn(scene, shown);
    shadowWorld.fog = null;
    shadowWorld.environment = null;
    addUnits(scene, camera, world, name, list, new Set(), shadowWorld, memo.world);
    addUnits(viewScene, viewCamera, view, name, list, new Set(), null, memo.view);
    // What does not depend on the scenes (the lens, the post chain, the targets): once a preparation.
    if (memo.extras) return list;
    if (lensPass && lensDepthFirstCandidate(name, gpuName)) list.push(unit(name, () => keepPrograms(lensPass.depthKinds, () => lensPass.compileDepth(world))));
    for (const pass of post.prepare(params)) list.push(unit(name, () => post.compileNow(pass.materials, pass.target)));
    // The post passes the preset draws, drawn once (their first-draw variants), after the SMAA compile above has linked.
    list.push(
      unit(name, noop, () => {
        memo.extras = true;
        const previous = renderer.getRenderTarget();
        try {
          post.warmPasses(params, d, warmTarget('scene'));
        } finally {
          renderer.setRenderTarget(previous);
        }
      }),
    );
    // What the preset draws into, allocated now, one target a unit: the switch frame allocates nothing.
    // Allocated and cleared once (the driver commits memory on first use, not on allocation).
    const touch = (target) => {
      if (!target || !renderer || contextLost) return;
      const previous = renderer.getRenderTarget();
      renderer.initRenderTarget(target);
      renderer.setRenderTarget(target);
      renderer.clear(true, true, false);
      renderer.setRenderTarget(previous);
    };
    list.push(() => {
      if (renderer && !contextLost) touch(shadowRig.prepare(params.shadowMapSize, renderer));
      return [];
    });
    const { targets, textures } = post.prepareTargets(params, d);
    for (const target of targets) list.push(() => (touch(target), []));
    for (const tex of textures) list.push(() => (renderer && !contextLost && renderer.initTexture(tex), []));
    return list;
  }

  /** @param {import('../../../shared/types.js').LightingPreset} preset */
  function setLighting(preset) {
    const p = preset || DEFAULT_LIGHTING;
    lighting = p;
    fogColor.setHex(p.fogColor);
    scene.fog.color.copy(fogColor);
    scene.fog.density = Math.max(0, p.fogDensity);
    shadowRig.setSun(p.sunDir, p.sunColor, p.sunIntensity);
    shadowRig.setBounds(ctx?.mapDef?.bounds);
    sunBase = p.sunIntensity;
    viewSun.color.copy(sun.color);
    viewSun.position.copy(shadowRig.direction);
    viewSun.target.position.set(0, 0, 0);
    viewSun.target.updateMatrixWorld();

    look.setPreset(p);
    uniforms.windDir.value.set(p.windDir[0], p.windDir[1]);
    uniforms.windStrength.value = p.windStrength;

    if (renderer && sky && !contextLost) {
      renderer.toneMappingExposure = look.values.exposure;
      const env = sky.apply(p, fogColor, sun.color);
      scene.environment = env.texture;
      scene.environmentIntensity = env.intensity;
      // The first-person layer's own studio, levelled from the same sky (viewProbe.js).
      viewScene.environment = env.viewTexture || env.texture;
      envBase = env.intensity;
      renderer.shadowMap.needsUpdate = true;
    }
    applyViewLight();
    governor.pause(GOVERNOR_GRACE_SECONDS);
  }

  /** Baked sky visibility at the camera: 1 outdoors, and whenever no map can say otherwise. */
  function skyVisibility() {
    try {
      const p = camera.position;
      const value = ctx?.environment?.getSkyVisibility?.(p.x, p.y, p.z);
      return Number.isFinite(value) ? value : 1;
    } catch {
      return 1;
    }
  }

  function readGpuName() {
    try {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return String((info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
    } catch {
      return '';
    }
  }

  /** Everything that lived only on the GPU is rebuilt; three re-uploads the rest by itself. */
  function restoreContext() {
    restorePending = false;
    // What prepareWorld put on the GPU went with the context.
    worldUploaded = new WeakSet();
    // Every program is compiled again after a loss: a preset still preparing goes in now.
    programs.reset();
    presets.flush();
    sky?.forget();
    preview?.onContextRestored();
    setLighting(lighting);
    renderer.shadowMap.needsUpdate = true;
    post?.precompile();
    precompileLens();
    worldGate.warm();
  }

  function inScene(object, root) {
    for (let o = object; o; o = o.parent) if (o === root) return true;
    return false;
  }

  const engine = {
    get renderer() {
      return renderer;
    },
    scene,
    camera,
    viewScene,
    viewCamera,
    sun,
    uniforms,

    init(context) {
      ctx = context;
      disposed = false;
      const canvas = ctx.dom.canvas;
      renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
      gl = renderer.getContext();
      gpuName = readGpuName();
      parallelCompile = !!renderer.extensions.has('KHR_parallel_shader_compile');
      gpuTimer = createGpuTimer(gl);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      // The post chain tone-maps; these only govern what is ever drawn straight to the canvas.
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1;
      renderer.shadowMap.enabled = true;
      // three r187 folded the soft filter into PCFShadowMap.
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.autoClear = false;
      renderer.info.autoReset = false;
      renderer.setClearColor(0x000000, 1);

      const failed = applyShaderPatches();
      if (failed.length > 0) ctx.debug?.log?.(`engine: shader patches not applied (${failed.join(', ')})`);

      sky = createSky(renderer);
      for (const note of sky.notes) ctx.debug?.log?.(`engine: ${note}`);
      scene.add(sky.dome);
      post = createPost(renderer);
      lensPass = createScopeLens(renderer, post.sceneTarget);
      previewQuad = createFullscreen(renderer);
      preview = createPreviewStage(renderer, previewQuad);

      const onLost = () => {
        contextLost = true;
      };
      const onRestored = () => {
        contextLost = false;
        restorePending = true;
      };
      canvas.addEventListener('webglcontextlost', onLost);
      canvas.addEventListener('webglcontextrestored', onRestored);
      offs.push(() => {
        canvas.removeEventListener('webglcontextlost', onLost);
        canvas.removeEventListener('webglcontextrestored', onRestored);
      });
      offs.push(ctx.events.on(EV.RESIZE, (p) => resize(p.width, p.height)));
      // A world built behind an opaque screen uploads its textures and buffers there (the menu backdrop; a match load
      // leaves the loading state in the same task, so its first frames pay for them: CONTRACT 9.4 setWorldVisible).
      offs.push(
        ctx.events.on(EV.WORLD_LOADED, () => {
          worldSeen = true;
          // (Not during a match load: prepareScenes draws it there, with nothing left to link in a frame.)
          worldGate.loaded(ctx.app?.getState?.() === 'loading');
          // A preparation planned on the last world would go in on this one uncompiled: replan it, or,
          // when a match is loading, hold it until the match's own warm-up is done (prepareScenes).
          if (frameState === 'loading') presets.pause();
          else presets.rescan();
        }),
      );
      offs.push(
        ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
          if (p.key === 'quality') setQuality(p.value);
        }),
      );

      // A canvas read before layout is 300 x 150; RESIZE follows at the end of boot.
      width = Math.max(1, canvas.clientWidth || canvas.width || 1);
      height = Math.max(1, canvas.clientHeight || canvas.height || 1);
      camera.aspect = viewCamera.aspect = width / height;
      camera.updateProjectionMatrix();
      viewCamera.updateProjectionMatrix();

      setQuality(ctx.settings?.get?.('quality') ?? 'auto');
      // An environment map and a fog exist from the first frame on, so no
      // material ever compiles for a state the match will not use.
      setLighting(DEFAULT_LIGHTING);
      // (The lens compiled with the preset, in setQuality above.)
      post.precompile();
      registerEngineCommands(ctx, { engine, fx, lights, shadowRig, getPost: () => post, getSky: () => sky, getGpu: () => gpuName, getLook: () => look.values, getGovernor: () => governor, getGpuTimer: () => gpuTimer, pinPixelRatio, tuneDetail });
    },

    setLighting,
    setStaticLights(list) {
      lights.setStaticLights(list);
    },
    flashLight(x, y, z, colorHex, intensity, range, duration) {
      lights.flash(x, y, z, colorHex, intensity, range, duration);
    },
    setViewLight(sunAmount, skyAmount) {
      // A value that is not a number leaves the layer fully lit rather than black.
      viewSunAmount = Number.isFinite(sunAmount) ? clamp(sunAmount, 0, 1) : 1;
      viewSkyAmount = Number.isFinite(skyAmount) ? clamp(skyAmount, 0, 1) : 1;
      applyViewLight();
    },
    /**
     * Arm the scope lens for the next render() only (the camera rig calls it every frame it is up):
     * `amount` 0..1 fades it in, `fovDeg` is the vertical FOV it shows (LocalView.scopeFov). An
     * amount that is not a positive number, or a FOV that is not finite and within 0..180, means
     * no lens. Never throws, before init included.
     */
    setScopeLens(amount, fovDeg) {
      lensArm.arm(amount, fovDeg);
    },
    screenFx: fx.api,
    setQuality,
    getQuality: () => ({ preset: presetName, auto, pixelRatio, params: QUALITY[presetName], pending: presets.pending(), progress: presets.progress() }),
    /**
     * Run `hook.enter(preset)` before and `hook.exit()` after each compile of a preset being prepared
     * (CONTRACT 9.4): a module whose materials the preset changes (the camo shader on low) shows them
     * as that preset will. Returns the function that removes it.
     * @param {{enter?: (preset: string) => void, exit?: () => void}} hook
     */
    /**
     * Compile, link and draw once every program both scenes draw with under the preset in force,
     * through the program queue (any number linking behind the loading screen). The app awaits it
     * behind the loading screen before MATCH_READY (CONTRACT 7.1), so the match's first frame links
     * and builds nothing. Resolves when done (false if the queue was reset: a lost context).
     * @returns {Promise<boolean>}
     */
    prepareScenes(onProgress) {
      if (!renderer || contextLost) return Promise.resolve(false);
      // A preparation still running for another preset waits: its links would hold up this warm-up and
      // the match's first frames. It takes up again, replanned on the finished scene, when this is done.
      presets.pause();
      const units = planPreset(presetName);
      let ran = 0;
      const tell = () => {
        try {
          onProgress?.(units.length > 0 ? ran / units.length : 1);
        } catch {
          // a progress callback that throws changes nothing
        }
      };
      const done = programs.run(
        units.map((u) => () => {
          ran += 1;
          tell();
          return u();
        }),
        // Ahead of everything queued: the match waits on it.
        { first: true },
      );
      pump();
      return done.then((ok) => {
        presets.rescan();
        return ok;
      });
    },
    addPresetHook(hook) {
      if (!hook) return noop;
      presetHooks.add(hook);
      return () => presetHooks.delete(hook);
    },
    resize,

    update(dt, frame) {
      if (!renderer) return;
      const time = frame ? frame.time : 0;
      uniforms.time.value = time;
      if (restorePending && !contextLost) restoreContext();
      frameState = frame?.state ?? null;
      // A match load takes the world's preparation over (prepareScenes, behind the loading screen): nothing waits on Home's.
      if (frame?.state === 'loading') {
        worldGate.hold(false);
        // ...and what it had queued is dropped, replanned if Home prepares a world again.
        for (const run of worldRuns) {
          run.cancel();
          worldPlanned.preset = null;
        }
      }
      // A preparation held for a match load that did not end in prepareScenes (cancelled): take it up.
      if (frameState !== 'loading' && presets.paused()) presets.rescan();
      // Behind the loading screen every program may link at once; on screen, one at a time.
      programs.setLimit(frame?.state === 'loading' ? Infinity : LINKS_IN_FLIGHT, frame?.state === 'loading' ? LOADING_BUDGET_MS : COMPILE_BUDGET_MS);
      if (!contextLost) {
        lastStep = performance.now();
        programs.step();
      }

      dprPoll -= dt;
      if (dprPoll <= 0) {
        dprPoll = DPR_POLL_SECONDS;
        // Dragging the window to another monitor or zooming changes this without a resize.
        if ((globalThis.devicePixelRatio || 1) !== lastDpr) applyPixelRatio();
      }
      if (auto && !(pinnedRatio > 0)) {
        // While a world is building (the loading screen, or the menu backdrop)
        // frames are slow for reasons the pixel ratio cannot fix: do not count them.
        // Behind an opaque screen nothing of the world is drawn: those frames say nothing either.
        const building = frame?.state === 'loading' || ctx.app?.getLoadedMapId?.() === null || !worldGate.visible;
        if (building) {
          governor.pause(GOVERNOR_GRACE_SECONDS);
          overBudget = 0;
        } else {
          if (governor.update(dt)) applyPixelRatio();
          if (!fillBound && provesFillBound(auto, governor.ratio, pixelCap, governor.trial)) fillBound = true;
          // The pixel ratio is at its floor and frames are still slow: only a
          // cheaper preset helps. Step down one level (auto only, never up).
          overBudget = governor.atFloor && governor.frameMs > PRESET_STEP_MS ? overBudget + dt : 0;
          if (overBudget >= PRESET_STEP_SECONDS && presetName !== QUALITY_PRESETS[0] && presets.pending() === null) {
            overBudget = 0;
            presets.request(QUALITY_PRESETS[Math.max(0, QUALITY_PRESETS.indexOf(presetName) - 1)], true);
          }
        }
      }

      drawWorld = worldGate.frame();

      // The camera rig has written the world camera (frame step 3): everything
      // below, and project() until the end of the frame, sees this frame's pose.
      camera.updateMatrixWorld();
      sky.follow(camera);
      // The rig armed this frame's lens in step 3. Fully raised, it costs a second world pass, and
      // the sun shadows refresh at half rate until it drops below 1.
      const coming = lensArm.peek();
      const shadow = shadowClock.tick(detail.shadowEvery, coming ? coming.amount : 0);
      shadowThisFrame = shadow === SHADOW.REFRESH || renderer.shadowMap.needsUpdate;
      shadowHeld = shadow === SHADOW.HELD && !shadowThisFrame;
      if (shadowThisFrame) {
        shadowRig.follow(camera);
        renderer.shadowMap.needsUpdate = true;
      }
      lights.update(dt, time, camera);
      look.update(dt, skyVisibility());
      fx.update(dt);
      preview.update(dt);

      // The first-person layer shares the world camera's pose (CONTRACT 7.6).
      viewCamera.position.copy(camera.position);
      viewCamera.quaternion.copy(camera.quaternion);
      viewCamera.updateMatrixWorld();
      // Its studio light turns with the eye (viewProbe.js).
      lockToCamera(camera.quaternion, viewScene.environmentRotation);
    },

    render(dt, frame) {
      // Taken by every render, drawn or not: a lens armed before a lost frame is never drawn late.
      const armed = lensArm.take();
      if (!renderer || contextLost || gl.isContextLost()) return;
      if (!drawWorld) {
        // Covered by an opaque screen: no shadow map, world, first-person layer, lens or post.
        // The canvas keeps its last picture under the screen (it is not presented again).
        stats.drawCalls = stats.triangles = stats.shadowCalls = stats.shadowTriangles = stats.lensCalls = stats.lensTriangles = 0;
        preview.render(ctx.dom.canvas, width, height, pixelRatio, frame ? frame.time : 0);
        return;
      }
      const info = renderer.info;
      info.reset();
      framesDrawn += 1;
      probed = false;
      gpuTimer?.beginFrame();
      gpuTimer?.mark('world');
      const shadowPass = renderer.shadowMap.needsUpdate;
      let scoped = false;
      if (armed) {
        lens.amount = armed.amount;
        lens.fov = armed.fov;
        lens.radius = lensRadius(height);
        lensView.heightCss = height;
        lensView.pixelRatio = pixelRatio;
        lensView.bufferWidth = post.sceneTarget.width;
        lensView.bufferHeight = post.sceneTarget.height;
        // The preset's lens resolution, on top of the pixel ratio (which carries the governor's scale).
        lensView.scale = detail.lensScale;
        // Where the lens fill dominates, its occluders are drawn depth-only first (scopeLens.js).
        lensView.depthFirst = lensDepthFirst(presetName, gpuName, fillBound);
        scoped = lens.radius >= 1;
      }

      renderer.setRenderTarget(post.sceneTarget);
      renderer.clear(true, true, false);
      // A fully raised lens hides the hip world under it: close that disc at depth 0 so none of
      // it is shaded. While the lens fades in, the world must still show through.
      let maskCalls = 0;
      let maskTriangles = 0;
      if (scoped && lens.amount >= 1) {
        lensPass.hole(post.sceneTarget, lens, lensView);
        // info was reset above: all it has counted so far is the hole.
        maskCalls = info.render.calls;
        maskTriangles = info.render.triangles;
      }
      // Up to the probe (first in the opaque list), renderer.render(scene) draws the sun's shadow map.
      gpuTimer?.mark('shadow');
      renderer.render(scene, camera);
      gpuTimer?.mark('view');
      // The first-person layer owns the front slice of the depth range: it can
      // never sink into a wall, and the world's depth survives for the post chain.
      gl.depthRange(0, VIEW_DEPTH_RANGE);
      try {
        renderer.render(viewScene, viewCamera);
      } finally {
        // three never touches the depth range: a throw here must not leave the world squeezed into the front slice.
        gl.depthRange(0, 1);
      }

      // The probe saw everything before the world's colour pass: the hole, then the shadow pass.
      if (!probed) {
        probeCalls = maskCalls;
        probeTriangles = maskTriangles;
      }
      if (shadowPass) {
        stats.shadowCalls = probeCalls - maskCalls;
        stats.shadowTriangles = probeTriangles - maskTriangles;
      } else if (shadowHeld) {
        // Held back by the scope lens: no shadow pass was drawn this frame, and the stats say so.
        stats.shadowCalls = 0;
        stats.shadowTriangles = 0;
      }
      stats.drawCalls = info.render.calls - probeCalls;
      stats.triangles = info.render.triangles - probeTriangles;

      // After the first-person layer, so the lens covers the rifle; before the post chain, so it is graded with the rest.
      stats.lensCalls = 0;
      stats.lensTriangles = 0;
      if (scoped) {
        gpuTimer?.mark('lens');
        const drawn = lensPass.render(scene, camera, lens, lensView);
        stats.lensCalls = drawn.calls;
        stats.lensTriangles = drawn.triangles;
        lensPass.composite(post.sceneTarget, lens, lensView);
      }

      gpuTimer?.mark('post');
      post.render(camera, look.values, fx.out, frame ? frame.time : 0);
      gpuTimer?.mark('other');
      preview.render(ctx.dom.canvas, width, height, pixelRatio, frame ? frame.time : 0);
      gpuTimer?.endFrame();

      stats.textures = info.memory.textures;
      stats.geometries = info.memory.geometries;
      stats.programs = info.programs ? info.programs.length : 0;
      stats.pixelRatio = pixelRatio;
    },

    /**
     * Compile an object's shaders for the scene it will be drawn in, off the
     * critical path. An object that already sits under viewScene is compiled
     * for the first-person layer; anything else for the world.
     */
    precompile(object3d) {
      if (!renderer || !object3d || contextLost) return Promise.resolve();
      const first = inScene(object3d, viewScene);
      const cam = first ? viewCamera : camera;
      const lightScene = first ? viewScene : scene;
      if (!worldSeen) {
        // Boot, before the first world is built: every program at once (three's compileAsync), as the
        // warm-ups always were. The menu's world reuses what they make when it is first drawn, and
        // its first frame would wait for anything still trickling through the queue.
        let pending;
        try {
          pending = withSceneTarget(() => renderer.compileAsync(object3d, cam, lightScene));
        } catch (err) {
          pending = Promise.reject(err);
        }
        return pending.then(noop, (err) => {
          ctx?.debug?.reportError?.('engine.precompile', err);
        });
      }
      // Then through the program queue: a few units a frame, one program linking at a time while the
      // game is on screen (a burst of links starves a weak laptop's frames), all at once behind the
      // loading screen. The program depends on the output: compiled for the HDR target, not the canvas.
      const list = [];
      addUnits(object3d, cam, lightScene, null, list, new Set());
      const done = programs.run(list).then(noop);
      pump();
      return done;
    },

    /**
     * Prepare what a world under `root` (a map's group, whole or in part) is drawn with, under the preset
     * in force, through the program queue: every distinct program compiled, linked, first-used and drawn
     * once ahead (drawAhead), the shadow pass's depth programs too, as prepareScenes does for a match.
     * On Home a backdrop's first warm frame did all of that in the frame (home-smooth: 300-400 ms, the
     * shadow pass's programs never compiled and the rest never used); its warm frames now wait for this
     * (the world gate's hold). Called again on a grown group, it plans only what it has not yet.
     * Resolves when done (false if the queue was reset: a lost context).
     * @param {THREE.Object3D} root @returns {Promise<boolean>}
     */
    prepareWorld(root) {
      if (!renderer || !root || contextLost) return Promise.resolve(false);
      // Home's preparation: behind a match's loading screen prepareScenes prepares the world, and units
      // of this one ahead of or beside it (Home's variants, its uploads) held its warm-up back 250-300 ms.
      // (One asked for between the state's change and the next frame is cancelled by that frame.)
      if (frameState === 'loading') return Promise.resolve(true);
      if (worldPlanned.preset !== presetName) worldPlanned = { preset: presetName, keys: new Set() };
      const params = QUALITY[presetName];
      const shown = lights.visibilityFor(detail.staticLights ?? params.staticLights, detail.dynamicLights ?? params.dynamicLights, !!detail.viewLite);
      const world = lightStandIn(scene, shown);
      // WebGLShadowMap draws its casters with an empty scene: no fog, no environment, the world's lights.
      const shadowWorld = lightStandIn(scene, shown);
      shadowWorld.fog = null;
      shadowWorld.environment = null;
      const list = [];
      addUnits(root, camera, world, presetName, list, new Set(), shadowWorld, worldPlanned.keys);
      // Then every object's buffers and textures, a few at a time (UPLOAD_UNIT_BYTES of vertex data a unit,
      // the queue's few milliseconds a frame): the warm frame that first draws the world uploads nothing.
      let chunk = [];
      let bytes = 0;
      const flush = () => {
        if (chunk.length === 0) return;
        const objects = chunk;
        chunk = [];
        bytes = 0;
        list.push(() => {
          if (!renderer || contextLost) return [];
          const live = objects.filter((o) => inScene(o, root));
          if (live.length > 0) {
            const previous = renderer.getRenderTarget();
            const shadowDue = renderer.shadowMap.needsUpdate;
            renderer.shadowMap.needsUpdate = false;
            try {
              renderer.setRenderTarget(warmTarget('scene'));
              uploadAhead(renderer, live, world, camera);
            } finally {
              renderer.setRenderTarget(previous);
              renderer.shadowMap.needsUpdate = shadowDue;
            }
          }
          for (const o of live) worldUploaded.add(o);
          return [];
        });
      };
      root.traverse((o) => {
        if (!(o.isMesh || o.isPoints || o.isLine) || !o.geometry || worldUploaded.has(o)) return;
        let size = o.geometry.index?.array?.byteLength || 0;
        for (const a of Object.values(o.geometry.attributes)) size += a.array?.byteLength || 0;
        if (o.isInstancedMesh) size += o.instanceMatrix.array.byteLength;
        if (chunk.length > 0 && bytes + size > UPLOAD_UNIT_BYTES) flush();
        chunk.push(o);
        bytes += size;
      });
      flush();
      // Last, every program the renderer has, handed to the queue as in flight so each is first used at a
      // step's start, with nothing queued in front of it: boot's compileAsync programs (fx's motes) were
      // linked long ago but first used only in the world's first frame, where three's first read of their
      // logs waited 91-102 ms behind that frame's own draws (home-smooth).
      if (list.length > 0) list.push(() => (renderer && !contextLost ? renderer.info.programs.slice() : []));
      if (list.length === 0) return Promise.resolve(true);
      worldPreparing += 1;
      worldGate.hold(true);
      const done = programs.run(list);
      worldRuns.add(done);
      pump();
      return done.then(
        (ok) => ok,
        () => false,
      ).finally(() => {
        worldRuns.delete(done);
        worldPreparing -= 1;
        if (worldPreparing === 0) worldGate.hold(false);
      });
    },

    getStats: () => stats,
    getMaxAnisotropy: () => (renderer ? renderer.capabilities.getMaxAnisotropy() : 1),

    /** World point -> CSS pixels of the canvas. `behind` is true for points behind the eye plane. */
    project(x, y, z, out) {
      v.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
      out.behind = v.z > -1e-4;
      v.applyMatrix4(camera.projectionMatrix);
      out.x = (v.x * 0.5 + 0.5) * width;
      out.y = (-v.y * 0.5 + 0.5) * height;
      return out;
    },

    /**
     * Whether the world is drawn (CONTRACT 9.4): false while an opaque shell screen covers the
     * canvas (shared/screens.js). The sim, the net and every update keep running; only the GPU
     * passes stop, after a couple of warm-up frames. Anything but `false` shows it.
     */
    /**
     * Draw `n` frames of the world (behind the loading screen when it is up) and resolve once they are
     * drawn: false at once without a renderer or with the context lost (CONTRACT 9.4).
     * @param {number} [n] @returns {Promise<boolean>}
     */
    warmFrames(n) {
      if (!renderer || contextLost) return Promise.resolve(false);
      return worldGate.warmFrames(n);
    },

    setWorldVisible(visible) {
      const was = worldGate.visible;
      // (A world being built and none in yet: CrazyGames' early world, no warm frames on hiding.)
      worldGate.setVisible(visible, !!ctx.app?.isLoadingWorld?.());
      // The first frames back pay for whatever uploads: the governor does not count them.
      if (!was && worldGate.visible) governor.pause(GOVERNOR_GRACE_SECONDS);
    },

    setPreview(opts) {
      preview?.set(opts || null);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      presets.cancel();
      programs.reset();
      depthTwin?.dispose();
      depthTwin = null;
      if (warmTargets) for (const t of Object.values(warmTargets)) t.dispose();
      warmTargets = null;
      for (const off of offs) off();
      offs.length = 0;
      preview?.dispose();
      previewQuad?.dispose();
      lensPass?.dispose();
      post?.dispose();
      if (sky) {
        scene.remove(sky.dome);
        sky.dispose();
      }
      scene.environment = null;
      viewScene.environment = null;
      lights.dispose();
      scene.remove(sun, sun.target, probe);
      shadowRig.dispose();
      probe.geometry.dispose();
      probe.material.dispose();
      viewScene.remove(viewSun, viewSun.target);
      viewSun.dispose();
      restoreShaderPatches();
      gpuTimer?.dispose();
      gpuTimer = null;
      renderer?.dispose();
      renderer = null;
      sky = post = lensPass = preview = previewQuad = null;
    },
  };
  return engine;
}
