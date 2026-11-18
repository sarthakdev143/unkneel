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
import { QUALITY, DETAIL, QUALITY_PRESETS, SHADOW, classifyGpu, createShadowClock, lensDepthFirst, lensDepthFirstCandidate, pixelRatioCap, provesFillBound, sharpenFor } from './quality.js';
import { createSky } from './sky.js';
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
import { createAutoQuality, AUTO_GRACE_SECONDS } from './autoQuality.js';

export { QUALITY };

const noop = () => {};
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
/** Frames of a fresh world or preset say nothing about steady load: the governor waits this long. */
const GOVERNOR_GRACE_SECONDS = AUTO_GRACE_SECONDS;
const DPR_POLL_SECONDS = 1;
/**
 * Auto quality's evidence of headroom for a preset climb (createPresetLadder): frames on time at
 * full scale with the GPU (timer queries, read without waiting) and engine.render's CPU time both
 * well under the 16.7 ms of a 60 Hz frame.
 */
const ROOMY_GPU_MS = 9;
const ROOMY_CPU_MS = 8;
/**
 * Fraction of direct sun that reaches shadowed surfaces: a stand-in for the
 * first bounce off sunlit ground and walls. It warms the sky-blue fill toward
 * neutral and keeps open shade from sinking into the tone curve's toe.
 */
const SUN_BOUNCE = 0.07;

/**
 * Opaque order of DETAIL.frontToBack: render order first (the pass probe, the backdrop and the sky
 * dome keep their places), then nearest first, regardless of material.
 */
function frontToBack(a, b) {
  return a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id;
}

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
  /** The preset auto started from (classifyGpu): the ladder never climbs above it. */
  let autoCeiling = 'low';
  /** The GPU timer was switched on by auto quality (for headroom evidence), not by a dev command. */
  let timerByLadder = false;
  /** engine.render's CPU time, smoothed (ms). */
  let renderMs = 0;
  /** Programs the renderer held when the neighbours were last compiled; more since then = new materials to compile ahead. */
  let programsSeen = 0;
  let neighboursIn = -1;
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
  /**
   * Auto quality: the pixel-ratio governor and the preset steps (down when the governor is stuck, up on
   * proven headroom), judged at one scale (autoQuality.js). The engine carries out what it decides.
   */
  const autoq = createAutoQuality({ presets: QUALITY_PRESETS, capFor: (name) => pixelRatioCap(globalThis.devicePixelRatio || 1, QUALITY[name].pixelRatioMax, width, height, renderer?.capabilities.maxTextureSize || 8192) });
  const governor = autoq.governor;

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

  /** fresh: start the governor over at full scale (a preset chosen, auto switched on); a step of auto's own set it already. */
  function applyQuality(emit, fresh = true) {
    const params = QUALITY[presetName];
    detail = detailNow();
    // Headroom measured on the previous preset says nothing about this one.
    if (timerByLadder) gpuTimer?.reset();
    if (fresh) {
      governor.reset(pixelRatioCap(globalThis.devicePixelRatio || 1, params.pixelRatioMax, width, height));
      governor.pause(GOVERNOR_GRACE_SECONDS);
    }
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

  /** Dev / benchmark (`engine.autoFrom <preset>`): auto quality as if the GPU had rated `preset`. */
  function autoFrom(preset) {
    if (!QUALITY_PRESETS.includes(preset)) return null;
    auto = true;
    presetName = preset;
    autoCeiling = preset;
    autoq.start(presetName, autoCeiling);
    applyQuality(true);
    precompileNeighbours();
    return engine.getQuality();
  }

  function setQuality(next) {
    auto = !QUALITY_PRESETS.includes(next);
    presetName = auto ? classifyGpu(gpuName) : next;
    autoCeiling = presetName;
    autoq.start(presetName, autoCeiling);
    applyQuality(true);
    precompileNeighbours();
  }

  /**
   * Compile the world's and the first-person layer's programs for another preset now, off the
   * critical path (KHR_parallel_shader_compile where the browser has it): what three keys them on
   * that differs between presets is the light count of each scene (lightPool.compileAs). Nothing
   * visible changes; the light state is put back before returning.
   */
  function precompilePreset(name) {
    if (!renderer || contextLost || !post || !QUALITY[name]) return;
    const q = QUALITY[name];
    const d = { ...DETAIL[name], ...tune };
    const target = renderer.getRenderTarget();
    lights.compileAs(d.staticLights ?? q.staticLights, d.dynamicLights ?? q.dynamicLights, !!d.viewLite, () => {
      try {
        renderer.setRenderTarget(post.sceneTarget);
        renderer.compileAsync(scene, camera).catch(noop);
        renderer.compileAsync(viewScene, viewCamera).catch(noop);
      } catch (err) {
        ctx?.debug?.reportError?.('engine.precompilePreset', err);
      } finally {
        renderer.setRenderTarget(target);
      }
    });
  }

  /**
   * Auto quality may step to the preset below (down to low) or back up to the one it started from:
   * compile both neighbours now, so no step ever compiles in a frame (CONTRACT 9.4).
   */
  function precompileNeighbours() {
    if (!auto || !renderer) return;
    const at = QUALITY_PRESETS.indexOf(presetName);
    const ceiling = QUALITY_PRESETS.indexOf(autoCeiling);
    if (at > 0) precompilePreset(QUALITY_PRESETS[at - 1]);
    if (at < ceiling) precompilePreset(QUALITY_PRESETS[at + 1]);
    programsSeen = renderer.info.programs ? renderer.info.programs.length : 0;
  }

  /**
   * The engine's half of the headroom a climb needs: GPU time (timer queries, read without waiting) and
   * render() CPU time well under a 60 Hz frame. The GPU timer runs only while a climb is possible
   * (autoQuality.js adds full scale and frames on time).
   */
  function headroom(want) {
    if (want && gpuTimer && !gpuTimer.enabled) {
      gpuTimer.enable(true);
      timerByLadder = true;
    } else if (!want && timerByLadder && gpuTimer) {
      gpuTimer.enable(false);
      timerByLadder = false;
    }
    if (!want || !gpuTimer?.enabled) return false;
    const recent = gpuTimer.recent;
    return recent > 0 && recent <= ROOMY_GPU_MS && renderMs <= ROOMY_CPU_MS;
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
      const env = sky.apply(p, fogColor);
      scene.environment = env.texture;
      scene.environmentIntensity = env.intensity;
      viewScene.environment = env.texture;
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
      // A world built behind an opaque screen uploads its textures and buffers there, not in the match's first frame.
      // ... and auto quality compiles the presets it may step to for the new world's materials.
      offs.push(
        ctx.events.on(EV.WORLD_LOADED, () => {
          worldGate.warm();
          precompileNeighbours();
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
      registerEngineCommands(ctx, { engine, fx, lights, shadowRig, getPost: () => post, getSky: () => sky, getGpu: () => gpuName, getLook: () => look.values, getGovernor: () => governor, getGpuTimer: () => gpuTimer, pinPixelRatio, tuneDetail, autoFrom });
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
    getQuality: () => ({ preset: presetName, auto, pixelRatio, params: QUALITY[presetName] }),
    resize,

    update(dt, frame) {
      if (!renderer) return;
      const time = frame ? frame.time : 0;
      uniforms.time.value = time;
      if (restorePending && !contextLost) restoreContext();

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
        // The scale cannot help (at its floor, or fewer pixels bought nothing): a cheaper preset.
        // Proven headroom at full scale: back up toward the preset auto started from.
        const out = autoq.update(dt, { counted: !building, headroom: headroom(!building && autoq.canUp) });
        if (out.preset) {
          // autoQuality set the governor's ratio for it (the same scale, or the exact one an undo returns to).
          presetName = out.preset;
          applyQuality(true, false);
          // Its neighbours, compiled before the next step can need them.
          precompileNeighbours();
        } else if (out.ratio) {
          applyPixelRatio();
        }
        if (!building && !fillBound && provesFillBound(auto, governor.ratio, pixelCap, governor.trial)) fillBound = true;
      } else {
        headroom(false);
      }

      // Materials that came after the last neighbour compile (soldiers, a new weapon, effects):
      // compile them for the presets auto may step to as well, a moment later.
      if (auto && renderer.info.programs && renderer.info.programs.length !== programsSeen) {
        programsSeen = renderer.info.programs.length;
        if (neighboursIn <= 0) neighboursIn = 1;
      }
      if (neighboursIn > 0) {
        neighboursIn -= dt;
        if (neighboursIn <= 0) precompileNeighbours();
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
      const renderStart = performance.now();
      const info = renderer.info;
      info.reset();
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
      renderMs += (performance.now() - renderStart - renderMs) * 0.1;
    },

    /**
     * Compile an object's shaders for the scene it will be drawn in, off the
     * critical path. An object that already sits under viewScene is compiled
     * for the first-person layer; anything else for the world.
     */
    precompile(object3d) {
      if (!renderer || !object3d || contextLost) return Promise.resolve();
      const first = inScene(object3d, viewScene);
      const previous = renderer.getRenderTarget();
      let pending;
      try {
        // The program depends on the output: compile for the HDR target, not the canvas.
        renderer.setRenderTarget(post.sceneTarget);
        pending = renderer.compileAsync(object3d, first ? viewCamera : camera, first ? viewScene : scene);
      } catch (err) {
        pending = Promise.reject(err);
      }
      renderer.setRenderTarget(previous);
      return pending.then(noop, (err) => {
        ctx?.debug?.reportError?.('engine.precompile', err);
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
    setWorldVisible(visible) {
      const was = worldGate.visible;
      worldGate.setVisible(visible);
      // The first frames back pay for whatever uploads: the governor does not count them.
      if (!was && worldGate.visible) governor.pause(GOVERNOR_GRACE_SECONDS);
    },

    setPreview(opts) {
      preview?.set(opts || null);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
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
