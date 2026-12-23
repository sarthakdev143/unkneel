// The post chain (CONTRACT 9.4). Passes per preset, in order:
//
//   low     scene -> bloom pyramid (2 levels, from quarter res) -> [final + FXAA + bloom + grain (hash only, no CA taps)]
//   medium  scene -> bloom pyramid (4 levels, from half res)
//                 -> [final + FXAA + bloom + grain + aberration]      1 full-screen pass
//   high    scene -> GTAO 2x4 at half res -> 2 AO blurs at half res
//                 -> bloom pyramid (5 levels)
//                 -> [final + AO + bloom + grain + aberration] -> SMAA (3 passes)
//   ultra   as high with GTAO 3x5 and 6 bloom levels
//
// "final" is always ONE shader doing resolve, exposure, ACES, grade, vignette,
// grain, aberration and every screen effect. The pause blur and the flash
// afterimage add two small downsamples (1/2, 1/4) only while they are on
// screen; the blur taps the 1/4 target (CRITIQUE 7.12: at 1/8 its 5 taps
// broke into visible blocks, at 1/4 the same taps at twice the texel step
// keep the radius and read smooth).
//
// Cost in texture taps per output pixel (the unit that scales with fill rate):
//   low     5 on flat areas, 9 on edges (FXAA) + 1 bloom tap; the grain is hash arithmetic, no taps.
//           Bloom-lite adds 13 taps at 1/16 and 1/64 area and 9 at 1/16 (~1.58 taps per pixel).
//   medium  the same + 2 aberration + 1 bloom tap, and the bloom pyramid
//           (13-tap downs and 9-tap ups on 1/4, 1/16, ... of the pixels: ~7.5)  ~19
//   high    final 9 (scene 1 + aberration 2 + depth 1 + AO upsample 4 + bloom 1),
//           GTAO 21 taps on a quarter of the pixels (5.3), two AO blurs (2.5),
//           bloom ~7.7, then SMAA's three passes                              ~25 + SMAA
//   ultra   as high with GTAO 35 taps on a quarter of the pixels (8.8)        ~28 + SMAA
// On a mid-range discrete GPU at 1080p the high chain is well inside the 4 ms
// post budget; on integrated graphics low draws just one full-size pass.
// Targets: the scene is RGBA16F + 24-bit depth at full size; AO is RG16F at
// half size; bloom levels are RGBA16F from half size down.

import * as THREE from 'three';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { createFullscreen, passMaterial } from './fullscreen.js';
import { AO_FRAGMENT, AO_BLUR_FRAGMENT, DOWNSAMPLE_FRAGMENT, UPSAMPLE_FRAGMENT, FINAL_FRAGMENT } from './postShaders.js';

/** Bloom starts above this exposed scene value: a white wall in full sun (about 0.7 after exposure) stays far below it. */
const BLOOM_THRESHOLD = 1.25;
const BLOOM_KNEE = 0.35;
/** Input ceiling of the bloom prefilter, in exposed scene units: bounds what the sun disc can add. */
const BLOOM_CLAMP = 14;
const BLOOM_STRENGTH = 0.3;
const AO_RADIUS = 0.8;
const AO_THICKNESS = 1.0;
const AO_POWER = 1.7;
const AO_FAR = 60;
const AO_STRENGTH = 0.85;
const GRAIN_AMOUNT = 0.02;
/** Red / blue radial offset at the frame corners, in screen heights: about 1.5 px at 1080p, nothing at the centre. */
const ABERRATION = 0.0007;
const MAX_BLOOM_MIPS = 6;

function colorTarget(type, colorSpace, opts = {}) {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type,
    format: opts.format || THREE.RGBAFormat,
    colorSpace,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  target.texture.name = opts.name || 'engine-target';
  return target;
}

/** @param {THREE.WebGLRenderer} renderer */
export function createPost(renderer) {
  const fullscreen = createFullscreen(renderer);
  // Without float colour buffers the chain still runs, in 8-bit sRGB: highlights
  // clip before tone mapping and AO / bloom are off.
  const hdr = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const hdrType = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const hdrSpace = hdr ? THREE.NoColorSpace : THREE.SRGBColorSpace;

  const scene = new THREE.WebGLRenderTarget(1, 1, {
    type: hdrType,
    colorSpace: hdrSpace,
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
  });
  scene.texture.name = 'engine-scene';
  const ldr = colorTarget(THREE.UnsignedByteType, THREE.NoColorSpace, { name: 'engine-ldr' });
  const ao = colorTarget(THREE.HalfFloatType, THREE.NoColorSpace, { format: THREE.RGFormat, name: 'engine-ao' });
  const aoBlur = colorTarget(THREE.HalfFloatType, THREE.NoColorSpace, { format: THREE.RGFormat, name: 'engine-ao-blur' });
  const bloomMips = [];
  for (let i = 0; i < MAX_BLOOM_MIPS; i++) bloomMips.push(colorTarget(hdrType, hdrSpace, { name: `engine-bloom-${i}` }));
  const soft = [0, 1, 2].map((i) => colorTarget(hdrType, hdrSpace, { name: `engine-soft-${i}` }));
  const after = colorTarget(hdrType, hdrSpace, { name: 'engine-afterimage' });
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  black.needsUpdate = true;

  const size = new THREE.Vector2(1, 1);
  const u = {
    tScene: { value: scene.texture },
    tDepth: { value: scene.depthTexture },
    tAo: { value: ao.texture },
    tBloom: { value: black },
    tBlur: { value: soft[1].texture },
    tAfter: { value: after.texture },
    uTexel: { value: new THREE.Vector2(1, 1) },
    uAoTexel: { value: new THREE.Vector2(1, 1) },
    uBlurTexel: { value: new THREE.Vector2(1, 1) },
    uNearFar: { value: new THREE.Vector2(0.05, 800) },
    uExposure: { value: 1 },
    uBalance: { value: new THREE.Vector3(1, 1, 1) },
    uGrade: { value: new THREE.Vector4(0.1, 1, 0.25, 0.3) },
    uSplitShadow: { value: new THREE.Vector3(-0.0075, 0.001, 0.0085) },
    uSplitLight: { value: new THREE.Vector3(0.0085, 0.002, -0.009) },
    uNoise: { value: new THREE.Vector4(0, 0, GRAIN_AMOUNT, ABERRATION) },
    uBloom: { value: 0 },
    uAo: { value: 0 },
    uFxA: { value: new THREE.Vector4(0, 0, 0, 0) },
    uFxB: { value: new THREE.Vector4(0, 0, 0, 0) },
    uSharpen: { value: 0 },
    uSun: { value: new THREE.Vector4(0.5, 0.5, 0, 1) },
    uSunTint: { value: new THREE.Vector3(1, 1, 1) },
  };
  const aoUniforms = {
    tDepth: u.tDepth,
    uNearFar: u.uNearFar,
    uTexel: u.uTexel,
    uProj: { value: new THREE.Vector4(1, 1, 1, 1) },
    uAoParams: { value: new THREE.Vector4(AO_RADIUS, AO_THICKNESS, AO_POWER, AO_FAR) },
  };
  const aoBlurUniforms = { tAo: { value: ao.texture }, uAoTexel: u.uAoTexel, uSpin: { value: 1 } };
  const aoBlurMaterial = passMaterial(AO_BLUR_FRAGMENT, aoBlurUniforms, { name: 'engine-ao-blur' });
  const downUniforms = { tSrc: { value: null }, uSrcTexel: { value: new THREE.Vector2() }, uPrefilter: { value: new THREE.Vector4(0, 0, 1, 1e4) } };
  const downMaterial = passMaterial(DOWNSAMPLE_FRAGMENT, downUniforms, { name: 'engine-downsample' });
  const upUniforms = { tSrc: { value: null }, uSrcTexel: { value: new THREE.Vector2() }, uWeight: { value: 1 } };
  const upMaterial = passMaterial(UPSAMPLE_FRAGMENT, upUniforms, { additive: true, name: 'engine-upsample' });

  /** @type {Map<string, THREE.ShaderMaterial>} */
  const aoMaterials = new Map();
  /** @type {Map<string, THREE.ShaderMaterial>} */
  const finalMaterials = new Map();
  let smaa = null;
  let cfg = { ao: false, bloom: false, smaa: false, fxaa: true, grain: false, ca: false, levels: [], aoSlices: 2, aoSteps: 4 };
  let finalMaterial = null;
  let aoMaterial = null;
  let debugView = 0;

  function getAoMaterial(slices, steps) {
    const key = `${slices}x${steps}`;
    let m = aoMaterials.get(key);
    if (!m) {
      m = passMaterial(AO_FRAGMENT, aoUniforms, { defines: { SLICES: slices, STEPS: steps }, name: `engine-gtao-${key}` });
      aoMaterials.set(key, m);
    }
    return m;
  }

  // Share the same target objects across presets. Preparing a switch must not resize or
  // release anything still used by the current frame.
  function bloomTargets(params, detail) {
    if (!hdr || !params.bloom || !(detail.bloomMips > 0)) return [];
    const first = detail.bloomStart === 1 ? 1 : 0;
    return bloomMips.slice(first, first + Math.max(2, detail.bloomMips | 0));
  }

  /** The chain a preset and its detail draw. */
  function cfgOf(params, detail) {
    const levels = bloomTargets(params, detail);
    return {
      ao: hdr && !!params.ao && detail.aoSlices > 0,
      bloom: levels.length > 0,
      smaa: params.aa === 'smaa',
      fxaa: params.aa === 'fxaa' && detail.fxaa !== false,
      grain: !!params.grain,
      // Chromatic aberration rides on the grain flag unless the preset's detail turns it off
      // (DETAIL.low.ca false): low draws the hash grain with no CA scene taps.
      ca: !!params.grain && detail.ca !== false,
      levels,
      aoSlices: Math.max(1, detail.aoSlices | 0),
      aoSteps: Math.max(2, detail.aoSteps | 0),
    };
  }

  function getFinalMaterial(c) {
    // FXAA unless SMAA runs after this pass or the preset turns it off (DETAIL.fxaa false).
    const fxaa = !c.smaa && c.fxaa !== false;
    const key = `${c.smaa ? 's' : fxaa ? 'f' : 'n'}${c.ao ? 'a' : '-'}${c.bloom ? 'b' : '-'}${c.grain ? 'g' : '-'}${c.ca ? 'c' : '-'}`;
    let m = finalMaterials.get(key);
    if (!m) {
      const defines = {};
      if (fxaa) defines.AA_FXAA = '';
      if (c.ao) defines.USE_AO = '';
      if (c.bloom) defines.USE_BLOOM = '';
      if (c.grain) defines.USE_GRAIN = '';
      if (c.ca) defines.USE_CA = '';
      m = passMaterial(FINAL_FRAGMENT, u, { defines, name: `engine-final-${key}` });
      finalMaterials.set(key, m);
    }
    return m;
  }

  function resizeTargets() {
    const w = size.x;
    const h = size.y;
    scene.setSize(w, h);
    ldr.setSize(w, h);
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);
    ao.setSize(hw, hh);
    aoBlur.setSize(hw, hh);
    for (let i = 0; i < bloomMips.length; i++) bloomMips[i].setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)));
    // soft[2] is no longer drawn into (the blur reads soft[1]); it only sizes `after` below.
    for (let i = 0; i < soft.length; i++) soft[i].setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)));
    after.setSize(soft[2].width, soft[2].height);
    smaa?.setSize(w, h);
    u.uTexel.value.set(1 / w, 1 / h);
    u.uAoTexel.value.set(1 / hw, 1 / hh);
    // The blur's tap step: 2 texels of soft[1] (1/4 res) is the old 1 texel of soft[2] on screen.
    u.uBlurTexel.value.set(2 / soft[1].width, 2 / soft[1].height);
  }

  function downsample(source, target, threshold, exposure) {
    downUniforms.tSrc.value = source.texture;
    downUniforms.uSrcTexel.value.set(1 / source.width, 1 / source.height);
    if (threshold > 0) downUniforms.uPrefilter.value.set(threshold, BLOOM_KNEE, exposure, BLOOM_CLAMP / Math.max(exposure, 1e-3));
    else downUniforms.uPrefilter.value.set(0, 0, 1, 1e4);
    fullscreen.draw(downMaterial, target);
  }

  function runSoftChain() {
    downsample(scene, soft[0], 0, 1);
    downsample(soft[0], soft[1], 0, 1);
  }

  return {
    /** World and first-person layers render into this (colour + depth texture). */
    sceneTarget: scene,
    hdr,

    /** Edge restoration before the browser's upscale: 0 at full resolution (see sharpenFor). */
    setSharpen(amount) {
      u.uSharpen.value = Math.max(0, Math.min(1, Number(amount) || 0));
    },

    setSize(width, height) {
      const w = Math.max(1, Math.floor(width));
      const h = Math.max(1, Math.floor(height));
      if (w === size.x && h === size.y) return;
      size.set(w, h);
      resizeTargets();
    },

    /**
     * @param {import('../../../shared/types.js').QualityParams} params
     * @param {{bloomMips: number, bloomStart?: number, aoSlices: number, aoSteps: number, grainAmount?: number}} detail
     *   grainAmount: a dev override of the grain's strength (`engine.tune grainAmount 0`: offline
     *   renders, where per-frame noise costs a video encoder its bitrate); the lens fringe stays
     */
    configure(params, detail) {
      u.uNoise.value.z = Number.isFinite(detail.grainAmount) ? Math.max(0, detail.grainAmount) : GRAIN_AMOUNT;
      const next = cfgOf(params, detail);
      // Free what the new preset no longer draws into (targets re-allocate on first use).
      if (cfg.ao && !next.ao) {
        ao.dispose();
        aoBlur.dispose();
      }
      if (cfg.bloom && !next.bloom) for (const mip of bloomMips) mip.dispose();
      if (cfg.smaa && !next.smaa) ldr.dispose();
      cfg = next;
      if (cfg.smaa && !smaa) {
        smaa = new SMAAPass();
        smaa.renderToScreen = true;
        smaa.setSize(size.x, size.y);
      }
      finalMaterial = getFinalMaterial(cfg);
      aoMaterial = cfg.ao ? getAoMaterial(cfg.aoSlices, cfg.aoSteps) : null;
    },

    /**
     * The passes `params` will draw that may have no program yet: SMAA's three, made on the first
     * preset that asks for them. Material lists and the target each is drawn to, for the engine to
     * compile ahead of a preset change (CONTRACT 9.4); every other pass is precompiled at init.
     * @param {import('../../../shared/types.js').QualityParams} params
     * @returns {Array<{materials: THREE.Material[], target: THREE.WebGLRenderTarget|null}>}
     */
    prepare(params) {
      if (params.aa !== 'smaa') return [];
      if (!smaa) {
        smaa = new SMAAPass();
        smaa.renderToScreen = true;
        smaa.setSize(size.x, size.y);
      }
      return [
        { materials: [smaa._materialEdges, smaa._materialWeights], target: smaa._edgesRT },
        { materials: [smaa._materialBlend], target: null },
      ];
    },

    /**
     * The render targets and textures `params` will draw into that may not be allocated yet (three
     * allocates on first use, in the frame that switches): GTAO's two, the bloom levels, the SMAA
     * input and SMAA's own targets and lookup textures. For the engine to allocate ahead of a preset
     * change (CONTRACT 9.4); call after prepare() (it makes the SMAA pass).
     * @param {import('../../../shared/types.js').QualityParams} params
     * @param {{bloomMips: number, bloomStart?: number, aoSlices: number}} detail
     * @returns {{targets: THREE.WebGLRenderTarget[], textures: THREE.Texture[]}}
     */
    prepareTargets(params, detail) {
      const targets = [];
      const textures = [];
      if (hdr && params.ao && detail.aoSlices > 0) targets.push(ao, aoBlur);
      targets.push(...bloomTargets(params, detail));
      if (params.aa === 'smaa') {
        targets.push(ldr);
        if (smaa) {
          targets.push(smaa._edgesRT, smaa._weightsRT);
          for (const tex of [smaa._areaTexture, smaa._searchTexture]) if (tex?.image?.complete) textures.push(tex);
        }
      }
      return { targets, textures };
    },

    /**
     * Draw each pass `params` will draw once into `target` (a tiny target of a float format), ahead
     * of a preset change: the GPU process builds a program's first-draw variants there, not in the
     * frame that switches (the passes are compiled at init but a preset's own are first drawn then).
     * @returns {number} passes drawn
     */
    warmPasses(params, detail, target) {
      const c = cfgOf(params, detail);
      // The final pass goes to the canvas unless SMAA follows it: drawn into `target` it would be another
      // program (three's output differs), one no frame draws, linked here in the warm-up (load-2: 455 ms on
      // the HD 4000). Its canvas program is compiled at init (precompile).
      const list = c.smaa ? [getFinalMaterial(c)] : [];
      if (c.ao) list.push(getAoMaterial(c.aoSlices, c.aoSteps), aoBlurMaterial);
      if (c.bloom) list.push(downMaterial, upMaterial);
      for (const m of list) fullscreen.draw(m, target);
      if (c.smaa && smaa) {
        const quad = smaa._fsQuad;
        const own = quad.material;
        renderer.setRenderTarget(target);
        for (const m of [smaa._materialEdges, smaa._materialWeights, smaa._materialBlend]) {
          quad.material = m;
          quad.render(renderer);
        }
        quad.material = own;
      }
      return list.length;
    },

    /**
     * Free every target (and the SMAA pass) the preset in force does not draw into: what a preparation
     * allocated ahead for a preset that did not go in (dropped, or replaced on the way), and what an
     * earlier preset left. Targets re-allocate on their next use.
     */
    trim() {
      if (!cfg.ao) {
        ao.dispose();
        aoBlur.dispose();
      }
      for (const mip of bloomMips) if (!cfg.levels.includes(mip)) mip.dispose();
      if (!cfg.smaa) {
        ldr.dispose();
        if (smaa) {
          smaa.dispose();
          smaa = null;
        }
      }
    },

    /** Compile `materials` for `target` now, not waited for (a unit of the engine's program queue). */
    compileNow(materials, target) {
      fullscreen.compileNow(materials, target);
    },

    /**
     * Compile every pass of the standard presets ahead of use, so switching
     * quality (or the first blur / shock / flash) never compiles in a frame.
     * @returns {Promise<void>}
     */
    precompile() {
      const toTarget = [aoBlurMaterial, downMaterial, upMaterial];
      const toScreen = [
        getFinalMaterial({ smaa: false, ao: false, bloom: false, grain: false }),
        getFinalMaterial({ smaa: false, fxaa: false, ao: false, bloom: false, grain: false }),
        getFinalMaterial({ smaa: false, ao: false, bloom: true, grain: true, ca: true }),
        // Low's grain-only final (USE_GRAIN without USE_CA), compiled here so the low switch links nothing.
        getFinalMaterial({ smaa: false, ao: false, bloom: false, grain: true, ca: false }),
        // Low's bloom-lite final (USE_BLOOM + USE_GRAIN without USE_CA): the audit's 2-mip low bloom.
        getFinalMaterial({ smaa: false, ao: false, bloom: true, grain: true, ca: false }),
      ];
      if (hdr) {
        toTarget.push(getAoMaterial(2, 4), getAoMaterial(3, 5), getFinalMaterial({ smaa: true, ao: true, bloom: true, grain: true, ca: true }));
      }
      return Promise.all([fullscreen.compile(toTarget, soft[2]), fullscreen.compile(toScreen, null)]).then(() => {});
    },

    /**
     * Run the chain from the rendered scene target to the canvas.
     * @param {THREE.PerspectiveCamera} camera the world camera (depth reconstruction)
     * @param {{exposure:number, balance:THREE.Vector3, contrast:number, saturation:number, splitTone:number, splitShadow?:THREE.Vector3, splitLight?:THREE.Vector3, vignette:number}} look
     * @param {{damage:number, desaturation:number, flash:number, afterimage:number, shock:number, blur:number, suppression:number, capture:boolean}} fx
     * @param {number} time animation time, seconds (grain seed)
     */
    render(camera, look, fx, time) {
      const e = camera.projectionMatrix.elements;
      aoUniforms.uProj.value.set(1 / e[0], 1 / e[5], e[0], e[5]);
      u.uNearFar.value.set(camera.near, camera.far);

      if (cfg.ao) {
        fullscreen.draw(aoMaterial, ao);
        aoBlurUniforms.tAo.value = ao.texture;
        aoBlurUniforms.uSpin.value = 1;
        fullscreen.draw(aoBlurMaterial, aoBlur);
        aoBlurUniforms.tAo.value = aoBlur.texture;
        aoBlurUniforms.uSpin.value = -1;
        fullscreen.draw(aoBlurMaterial, ao);
        u.uAo.value = AO_STRENGTH;
      } else {
        u.uAo.value = 0;
      }

      if (cfg.bloom) {
        const { levels } = cfg;
        const n = levels.length;
        downsample(scene, levels[0], BLOOM_THRESHOLD, look.exposure);
        for (let i = 1; i < n; i++) downsample(levels[i - 1], levels[i], 0, 1);
        for (let i = n - 1; i > 0; i--) {
          upUniforms.tSrc.value = levels[i].texture;
          upUniforms.uSrcTexel.value.set(1 / levels[i].width, 1 / levels[i].height);
          fullscreen.draw(upMaterial, levels[i - 1]);
        }
        u.tBloom.value = levels[0].texture;
        u.uBloom.value = BLOOM_STRENGTH / n;
      } else {
        u.tBloom.value = black;
        u.uBloom.value = 0;
      }

      const blurring = fx.blur > 0.002;
      if (blurring || fx.capture) {
        // The blur taps soft[1] itself, so blurring needs no further downsample.
        runSoftChain();
        if (fx.capture) downsample(soft[1], after, 0, 1);
      }

      u.uExposure.value = look.exposure;
      u.uBalance.value.copy(look.balance);
      u.uGrade.value.set((look.contrast - 1) * 2, look.saturation, look.splitTone, look.vignette);
      // The split-tone pair (zero taps): the look's vectors, or the house pair at its scalar strength.
      if (look.splitShadow) u.uSplitShadow.value.copy(look.splitShadow);
      else u.uSplitShadow.value.set(-0.03 * look.splitTone, 0.004 * look.splitTone, 0.034 * look.splitTone);
      if (look.splitLight) u.uSplitLight.value.copy(look.splitLight);
      else u.uSplitLight.value.set(0.034 * look.splitTone, 0.008 * look.splitTone, -0.036 * look.splitTone);
      if (look.sun) u.uSun.value.copy(look.sun);
      else u.uSun.value.z = 0;
      if (look.sunTint) u.uSunTint.value.copy(look.sunTint);
      // Two decorrelated offsets per frame; a pinned ?time= freezes the grain for reproducible shots.
      const t = time * 59.0;
      u.uNoise.value.x = (t * 12.9898) % 289;
      u.uNoise.value.y = (t * 78.233) % 311;
      u.uFxA.value.set(fx.damage, fx.desaturation, fx.flash, fx.afterimage);
      u.uFxB.value.set(fx.shock, fx.blur, fx.suppression, debugView);

      if (cfg.smaa && smaa) {
        fullscreen.draw(finalMaterial, ldr);
        smaa.render(renderer, null, ldr);
      } else {
        fullscreen.draw(finalMaterial, null);
      }
      renderer.setRenderTarget(null);
    },

    /** Dev view: 0 = the game image, 1 = the raw occlusion term (presets with AO only). */
    setDebugView(mode) {
      debugView = mode | 0;
    },

    /** What runs for the current configuration (harness / debug command). */
    describe() {
      const passes = [];
      if (cfg.ao) passes.push(`gtao ${cfg.aoSlices}x${cfg.aoSteps} @1/2`, 'ao-blur x2 @1/2');
      if (cfg.bloom) passes.push(`bloom ${cfg.levels.length} down + ${cfg.levels.length - 1} up`);
      const sharp = u.uSharpen.value;
      passes.push(`final${cfg.fxaa ? '+fxaa' : ''}${sharp > 0 ? '+sharpen' : ''}${cfg.ao ? '+ao' : ''}${cfg.bloom ? '+bloom' : ''}${cfg.grain ? '+grain' : ''}${cfg.ca ? '+ca' : ''}`);
      if (cfg.smaa) passes.push('smaa x3');
      return { hdr, width: size.x, height: size.y, passes, sharpen: Math.round(sharp * 100) / 100, grain: cfg.grain ? u.uNoise.value.z : 0, blurWidth: u.tBlur.value.width, blurHeight: u.tBlur.value.height, blurTexel: [u.uBlurTexel.value.x, u.uBlurTexel.value.y] };
    },

    dispose() {
      for (const target of [scene, ldr, ao, aoBlur, after, ...bloomMips, ...soft]) target.dispose();
      scene.depthTexture?.dispose();
      black.dispose();
      for (const m of [...aoMaterials.values(), ...finalMaterials.values(), aoBlurMaterial, downMaterial, upMaterial]) m.dispose();
      smaa?.dispose();
      fullscreen.dispose();
    },
  };
}
