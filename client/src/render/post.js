// The post chain (CONTRACT 9.4). Passes per preset, in order:
//
//   low     scene -> [final + FXAA]                                   1 full-screen pass
//   medium  scene -> bloom pyramid (4 levels, from half res)
//                 -> [final + FXAA + bloom + grain + aberration]      1 full-screen pass
//   high    scene -> GTAO 2x4 at half res -> 2 AO blurs at half res
//                 -> bloom pyramid (5 levels)
//                 -> [final + AO + bloom + grain + aberration] -> SMAA (3 passes)
//   ultra   as high with GTAO 3x5 and 6 bloom levels
//
// "final" is always ONE shader doing resolve, exposure, ACES, grade, vignette,
// grain, aberration and every screen effect. The pause blur and the flash
// afterimage add three small downsamples (1/2, 1/4, 1/8) only while they are
// on screen.
//
// The stage's depth of field (setFocus) adds a background-only blur chain of
// its own (1/2 weighted by the circle of confusion, then 1/4 and 1/8) and
// swaps the final pass for a variant compiled at init (FINAL_DOF_FRAGMENT).
// Off, none of it runs and the final pass is the program it always was; its
// three small targets are freed.
//
// Cost in texture taps per output pixel (the unit that scales with fill rate):
//   low     5 on flat areas, 9 on edges (FXAA)                               one pass
//   medium  the same + 2 aberration + 1 bloom tap, and the bloom pyramid
//           (13-tap downs and 9-tap ups on 1/4, 1/16, ... of the pixels: ~7.5)  ~19
//   high    final 9 (scene 1 + aberration 2 + depth 1 + AO upsample 4 + bloom 1),
//           GTAO 21 taps on a quarter of the pixels (5.3), two AO blurs (2.5),
//           bloom ~7.7, then SMAA's three passes                              ~25 + SMAA
//   ultra   as high with GTAO 35 taps on a quarter of the pixels (8.8)        ~28 + SMAA
// On a mid-range discrete GPU at 1080p the high chain is well inside the 4 ms
// post budget; on integrated graphics the low chain is a single cheap pass.
// Targets: the scene is RGBA16F + 24-bit depth at full size; AO is RG16F at
// half size; bloom levels are RGBA16F from half size down.

import * as THREE from 'three';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { createFullscreen, passMaterial } from './fullscreen.js';
import { AO_FRAGMENT, AO_BLUR_FRAGMENT, DOWNSAMPLE_FRAGMENT, UPSAMPLE_FRAGMENT, FINAL_FRAGMENT, FINAL_DOF_FRAGMENT, DOF_DOWN_FRAGMENT } from './postShaders.js';
import { QUALITY, DETAIL, QUALITY_PRESETS } from './quality.js';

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
  // The depth of field's own chain: the pause blur keeps soft[] (both can be on after a match).
  const dof = [0, 1, 2].map((i) => colorTarget(hdrType, hdrSpace, { name: `engine-dof-${i}` }));
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  black.needsUpdate = true;

  const size = new THREE.Vector2(1, 1);
  const u = {
    tScene: { value: scene.texture },
    tDepth: { value: scene.depthTexture },
    tAo: { value: ao.texture },
    tBloom: { value: black },
    tBlur: { value: soft[2].texture },
    tAfter: { value: after.texture },
    uTexel: { value: new THREE.Vector2(1, 1) },
    uAoTexel: { value: new THREE.Vector2(1, 1) },
    uBlurTexel: { value: new THREE.Vector2(1, 1) },
    uNearFar: { value: new THREE.Vector2(0.05, 800) },
    uExposure: { value: 1 },
    uBalance: { value: new THREE.Vector3(1, 1, 1) },
    uGrade: { value: new THREE.Vector4(0.1, 1, 0.25, 0.3) },
    uNoise: { value: new THREE.Vector4(0, 0, GRAIN_AMOUNT, ABERRATION) },
    uBloom: { value: 0 },
    uAo: { value: 0 },
    uFxA: { value: new THREE.Vector4(0, 0, 0, 0) },
    uFxB: { value: new THREE.Vector4(0, 0, 0, 0) },
    uSharpen: { value: 0 },
    // Read by the depth-of-field variant only (FINAL_DOF_FRAGMENT).
    tDof: { value: dof[2].texture },
    tDofMid: { value: dof[1].texture },
    uDofTexel: { value: new THREE.Vector2(1, 1) },
    uFocus: { value: new THREE.Vector3(5, 5, 0) },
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
  const dofPreUniforms = { tSrc: { value: scene.texture }, uSrcTexel: u.uTexel, tDepth: u.tDepth, uNearFar: u.uNearFar, uFocus: u.uFocus };
  const dofPreMaterial = passMaterial(DOF_DOWN_FRAGMENT, dofPreUniforms, { defines: { DOF_PREFILTER: '' }, name: 'engine-dof-prefilter' });
  const dofDownUniforms = { tSrc: { value: null }, uSrcTexel: { value: new THREE.Vector2() }, tDepth: u.tDepth, uNearFar: u.uNearFar, uFocus: u.uFocus };
  const dofDownMaterial = passMaterial(DOF_DOWN_FRAGMENT, dofDownUniforms, { name: 'engine-dof-down' });

  /** @type {Map<string, THREE.ShaderMaterial>} */
  const aoMaterials = new Map();
  /** @type {Map<string, THREE.ShaderMaterial>} */
  const finalMaterials = new Map();
  let smaa = null;
  let cfg = { ao: false, bloom: false, smaa: false, grain: false, bloomMips: 0, aoSlices: 2, aoSteps: 4 };
  let finalMaterial = null;
  let finalDofMaterial = null;
  let aoMaterial = null;
  let debugView = 0;
  /** The depth of field to draw this frame (setFocus), and whether its targets hold memory. */
  const focus = { on: false, distance: 0, range: 0, strength: 0 };
  let dofLive = false;

  /** What a preset runs on this GPU (configure; precompile walks every preset with it). */
  function configFor(params, detail) {
    return {
      ao: hdr && !!params.ao && detail.aoSlices > 0,
      bloom: hdr && !!params.bloom && detail.bloomMips > 0,
      smaa: params.aa === 'smaa',
      grain: !!params.grain,
      bloomMips: Math.min(MAX_BLOOM_MIPS, Math.max(2, detail.bloomMips | 0)),
      aoSlices: Math.max(1, detail.aoSlices | 0),
      aoSteps: Math.max(2, detail.aoSteps | 0),
    };
  }

  function getAoMaterial(slices, steps) {
    const key = `${slices}x${steps}`;
    let m = aoMaterials.get(key);
    if (!m) {
      m = passMaterial(AO_FRAGMENT, aoUniforms, { defines: { SLICES: slices, STEPS: steps }, name: `engine-gtao-${key}` });
      aoMaterials.set(key, m);
    }
    return m;
  }

  /** The final pass for a configuration; `dof` picks the depth-of-field variant (same defines, its own source). */
  function getFinalMaterial(c, dof = false) {
    const key = `${c.smaa ? 's' : 'f'}${c.ao ? 'a' : '-'}${c.bloom ? 'b' : '-'}${c.grain ? 'g' : '-'}${dof ? 'd' : ''}`;
    let m = finalMaterials.get(key);
    if (!m) {
      const defines = {};
      if (!c.smaa) defines.AA_FXAA = '';
      if (c.ao) defines.USE_AO = '';
      if (c.bloom) defines.USE_BLOOM = '';
      if (c.grain) defines.USE_GRAIN = '';
      m = passMaterial(dof ? FINAL_DOF_FRAGMENT : FINAL_FRAGMENT, u, { defines, name: `engine-final-${key}` });
      finalMaterials.set(key, m);
    }
    return m;
  }

  /** The background-only blur chain of the depth of field (postShaders.js DOF_DOWN_FRAGMENT). */
  function runDofChain() {
    u.uFocus.value.set(focus.distance, focus.range, focus.strength);
    fullscreen.draw(dofPreMaterial, dof[0]);
    for (let i = 1; i < dof.length; i++) {
      dofDownUniforms.tSrc.value = dof[i - 1].texture;
      dofDownUniforms.uSrcTexel.value.set(1 / dof[i - 1].width, 1 / dof[i - 1].height);
      fullscreen.draw(dofDownMaterial, dof[i]);
    }
    u.uDofTexel.value.set(1 / dof[2].width, 1 / dof[2].height);
    dofLive = true;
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
    for (let i = 0; i < soft.length; i++) soft[i].setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)));
    for (let i = 0; i < dof.length; i++) dof[i].setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)));
    after.setSize(soft[2].width, soft[2].height);
    smaa?.setSize(w, h);
    u.uTexel.value.set(1 / w, 1 / h);
    u.uAoTexel.value.set(1 / hw, 1 / hh);
    u.uBlurTexel.value.set(1 / soft[2].width, 1 / soft[2].height);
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
     * @param {{bloomMips: number, aoSlices: number, aoSteps: number}} detail
     */
    configure(params, detail) {
      const next = configFor(params, detail);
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
      finalDofMaterial = getFinalMaterial(cfg, true);
      aoMaterial = cfg.ao ? getAoMaterial(cfg.aoSlices, cfg.aoSteps) : null;
    },

    /**
     * The stage's depth of field for the next frames (the engine's eased focus, focus.js), or
     * null: off. A strength that is not above 0, or a distance or range that is not a positive
     * number, is off. Allocates nothing.
     * @param {{distance: number, range: number, strength: number}|null} next
     */
    setFocus(next) {
      const ok = !!next && next.strength > 0 && next.distance > 0 && next.range > 0 && Number.isFinite(next.distance + next.range + next.strength);
      focus.on = ok;
      if (!ok) return;
      focus.distance = next.distance;
      focus.range = next.range;
      focus.strength = Math.min(1, next.strength);
    },

    /**
     * Compile every pass of the standard presets ahead of use, so switching
     * quality (or the first blur / shock / flash) never compiles in a frame.
     * @returns {Promise<void>}
     */
    precompile() {
      const toTarget = [aoBlurMaterial, downMaterial, upMaterial, dofPreMaterial, dofDownMaterial];
      const toScreen = [getFinalMaterial({ smaa: false, ao: false, bloom: false, grain: false }), getFinalMaterial({ smaa: false, ao: false, bloom: true, grain: true })];
      if (hdr) {
        toTarget.push(getAoMaterial(2, 4), getAoMaterial(3, 5), getFinalMaterial({ smaa: true, ao: true, bloom: true, grain: true }));
      }
      // Every preset's final pass as this GPU runs it, with and without the depth of field, for
      // the output it draws to (SMAA's input target, else the canvas): the stage can turn the
      // focus on, and auto quality can change the preset under it, without a compile in a frame.
      // With float targets soft[2] has the SMAA input's output (no colour space), so the SMAA
      // passes compile against it, as they always did; the 8-bit path has to bind the SMAA input
      // itself, which is freed again unless this preset draws into it.
      const toLdr = [];
      for (const name of QUALITY_PRESETS) {
        const c = configFor(QUALITY[name], DETAIL[name]);
        for (const m of [getFinalMaterial(c), getFinalMaterial(c, true)]) {
          const list = c.smaa ? (hdr ? toTarget : toLdr) : toScreen;
          if (!list.includes(m)) list.push(m);
        }
      }
      const jobs = [fullscreen.compile(toTarget, soft[2]), fullscreen.compile(toScreen, null)];
      if (toLdr.length > 0) {
        jobs.push(
          fullscreen.compile(toLdr, ldr).then(() => {
            if (!cfg.smaa) ldr.dispose();
          }),
        );
      }
      return Promise.all(jobs).then(() => {});
    },

    /**
     * Run the chain from the rendered scene target to the canvas.
     * @param {THREE.PerspectiveCamera} camera the world camera (depth reconstruction)
     * @param {{exposure:number, balance:THREE.Vector3, contrast:number, saturation:number, splitTone:number, vignette:number}} look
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
        const n = cfg.bloomMips;
        downsample(scene, bloomMips[0], BLOOM_THRESHOLD, look.exposure);
        for (let i = 1; i < n; i++) downsample(bloomMips[i - 1], bloomMips[i], 0, 1);
        for (let i = n - 1; i > 0; i--) {
          upUniforms.tSrc.value = bloomMips[i].texture;
          upUniforms.uSrcTexel.value.set(1 / bloomMips[i].width, 1 / bloomMips[i].height);
          fullscreen.draw(upMaterial, bloomMips[i - 1]);
        }
        u.tBloom.value = bloomMips[0].texture;
        u.uBloom.value = BLOOM_STRENGTH / n;
      } else {
        u.tBloom.value = black;
        u.uBloom.value = 0;
      }

      if (focus.on) {
        runDofChain();
      } else if (dofLive) {
        // Off: its targets go back (they reallocate on the next use).
        for (const target of dof) target.dispose();
        dofLive = false;
      }

      const blurring = fx.blur > 0.002;
      if (blurring || fx.capture) {
        runSoftChain();
        if (blurring) downsample(soft[1], soft[2], 0, 1);
        if (fx.capture) downsample(soft[1], after, 0, 1);
      }

      u.uExposure.value = look.exposure;
      u.uBalance.value.copy(look.balance);
      u.uGrade.value.set((look.contrast - 1) * 2, look.saturation, look.splitTone, look.vignette);
      // Two decorrelated offsets per frame; a pinned ?time= freezes the grain for reproducible shots.
      const t = time * 59.0;
      u.uNoise.value.x = (t * 12.9898) % 289;
      u.uNoise.value.y = (t * 78.233) % 311;
      u.uFxA.value.set(fx.damage, fx.desaturation, fx.flash, fx.afterimage);
      u.uFxB.value.set(fx.shock, fx.blur, fx.suppression, debugView);

      const final = focus.on ? finalDofMaterial : finalMaterial;
      if (cfg.smaa && smaa) {
        fullscreen.draw(final, ldr);
        smaa.render(renderer, null, ldr);
      } else {
        fullscreen.draw(final, null);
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
      if (cfg.bloom) passes.push(`bloom ${cfg.bloomMips} down + ${cfg.bloomMips - 1} up`);
      if (focus.on) passes.push(`dof 1/2 + 1/4 + 1/8 (focus ${focus.distance.toFixed(1)} m +${focus.range.toFixed(1)}, ${focus.strength.toFixed(2)})`);
      const sharp = u.uSharpen.value;
      passes.push(`final${cfg.smaa ? '' : '+fxaa'}${sharp > 0 ? '+sharpen' : ''}${cfg.ao ? '+ao' : ''}${cfg.bloom ? '+bloom' : ''}${cfg.grain ? '+grain+ca' : ''}${focus.on ? '+dof' : ''}`);
      if (cfg.smaa) passes.push('smaa x3');
      return { hdr, width: size.x, height: size.y, passes, sharpen: Math.round(sharp * 100) / 100 };
    },

    dispose() {
      for (const target of [scene, ldr, ao, aoBlur, after, ...bloomMips, ...soft, ...dof]) target.dispose();
      scene.depthTexture?.dispose();
      black.dispose();
      for (const m of [...aoMaterials.values(), ...finalMaterials.values(), aoBlurMaterial, downMaterial, upMaterial, dofPreMaterial, dofDownMaterial]) m.dispose();
      smaa?.dispose();
      fullscreen.dispose();
    },
  };
}
