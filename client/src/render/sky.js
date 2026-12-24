// The sky, twice (CONTRACT 9.4 "the sky as a light source"):
//   - the VISIBLE sky: the three Sky addon in its own colour on a dome that
//     follows the camera, scaled to the same radiance the lighting uses and
//     dissolved into the fog colour at the horizon;
//   - the LIGHTING sky: a second instance without sun disc, desaturated to 30%,
//     captured into a PMREM and used as scene.environment;
//   - the first-person layer's studio (viewProbe.js), levelled from the lighting
//     sky's measured irradiance and hue, its own PMREM: viewScene.environment.
// desaturateSky() and measureSkyIrradiance() are ports of client/dev/stage.js,
// so engine.setLighting(DEFAULT_LIGHTING) lights an asset exactly like the viewer.

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { createViewProbe, viewProbeLevels } from './viewProbe.js';
import { pmremFor, releasePmrem } from './pmrem.js';

/** Clear-sky fill relative to direct sun on a horizontal surface (about 1 : 5 outdoors). */
export const SKY_TO_SUN = 0.19;
/** measureSkyIrradiance() of the lighting sky for DEFAULT_LIGHTING; the fallback when float read-back is unavailable. */
export const SKY_IRRADIANCE_DEFAULT = 8.834;
/** Saturation kept in the lighting copy: moves the addon's 0.19 : 0.47 : 1 irradiance to 0.60 : 0.74 : 1. */
const SKY_FILL_SATURATION = 0.3;
const SKY_OUTPUT = 'gl_FragColor = vec4( texColor, 1.0 );';
const SKY_UNIFORM = 'uniform float showSunDisc;';
/** Radiance ceiling of the sun disc: inside half-float range, and a bounded source for bloom. */
const SKY_MAX_RADIANCE = 48;
/**
 * Soft shoulder on the visible dome (the disc excepted). Around a low sun the
 * addon's aureole runs to hundreds of times the dome's level, which would put
 * a featureless white hole a third of the screen wide into the sky. Above a
 * knee set relative to the dome's median, radiance rolls off toward
 * knee + SKY_SHOULDER and keeps its colour: the glow stays a glow and the
 * disc stays visible inside it.
 */
/** The addon's blue is purer than any real sky; the dome that is looked at keeps this much of its saturation. */
const SKY_VISIBLE_SATURATION = 0.86;
const SKY_KNEE_MEDIANS = 3.5;
const SKY_KNEE_MIN = 0.25;
const SKY_KNEE_MAX = 1.1;
const SKY_SHOULDER = 1.5;
const DOME_SIZE = 4000;
const MEASURE_SIZE = 16;
/**
 * Ceiling of the lighting sky's radiance, as a multiple of the dome's median.
 * A low sun in a hazy sky (golden hour: high turbidity and mie) puts a forward-
 * scattering aureole around the sun that is a thousand times brighter than
 * the rest of the dome. That aureole is sunlight, which the DirectionalLight
 * already delivers; left in, it dominates the measured irradiance, the whole
 * dome is scaled down to compensate and every shaded surface goes black.
 * DEFAULT_LIGHTING peaks at 21x its median, so the pinned stage is unchanged.
 */
const LIGHT_CAP_MEDIANS = 24;

function configure(sky, preset, sunDir, sunDisc) {
  const u = sky.material.uniforms;
  u.turbidity.value = preset.skyTurbidity;
  u.rayleigh.value = preset.skyRayleigh;
  u.mieCoefficient.value = preset.skyMie;
  u.mieDirectionalG.value = preset.skyMieG;
  u.sunPosition.value.copy(sunDir);
  // r187 draws clouds by default: the visible sky takes the preset's cover (skyClouds, an overcast);
  // the lighting sky none (it is desaturated and measured; a cloud deck would only move its level).
  if (u.cloudCoverage) u.cloudCoverage.value = sunDisc ? Number(preset.skyClouds) || 0 : 0;
  if (u.showSunDisc) u.showSunDisc.value = sunDisc ? 1 : 0;
}

/** Identifiers of the addon's fragment shader that the two patches below build on. */
const SKY_SYMBOLS = ['texColor', 'sundiscColor', 'cosTheta', 'direction', 'vSunDirection'];

/**
 * True when a Sky addon fragment shader still has the lines and names the
 * patches rely on (a test runs this against the installed three).
 * @param {string} fragmentShader
 */
export function skyShaderPatchable(fragmentShader) {
  return fragmentShader.includes(SKY_OUTPUT) && fragmentShader.includes(SKY_UNIFORM) && SKY_SYMBOLS.every((name) => fragmentShader.includes(name));
}

function patchable(material) {
  return skyShaderPatchable(material.fragmentShader);
}

/**
 * The lighting sky: colour pulled toward its own luminance (luminance unchanged).
 * @returns {boolean} false when the addon's shader no longer has the expected lines
 */
function desaturateSky(sky) {
  const material = sky.material;
  material.uniforms.fillSaturation = { value: SKY_FILL_SATURATION };
  material.uniforms.lightCap = { value: 1e9 };
  if (!patchable(material)) return false;
  material.fragmentShader = material.fragmentShader
    .replace(SKY_UNIFORM, `${SKY_UNIFORM}\n\t\tuniform float fillSaturation;\n\t\tuniform float lightCap;`)
    .replace(
      SKY_OUTPUT,
      `float fillLuminance = dot( texColor, vec3( 0.2126, 0.7152, 0.0722 ) );
			float fillLimit = min( 1.0, lightCap / max( fillLuminance, 1e-6 ) );
			gl_FragColor = vec4( mix( vec3( fillLuminance ), texColor, fillSaturation ) * fillLimit, 1.0 );`,
    );
  material.needsUpdate = true;
  return true;
}

/**
 * The visible sky: scaled to scene radiance, hazed into the fog colour toward
 * the horizon (less so around the sun, whose glow belongs to the sky), clamped.
 */
function hazeSky(sky) {
  const material = sky.material;
  const u = material.uniforms;
  u.skyScale = { value: 0.09 };
  u.hazeColor = { value: new THREE.Color(0.5, 0.55, 0.6) };
  u.hazeFalloff = { value: 10 };
  u.hazeAmount = { value: 1 };
  u.skyKnee = { value: SKY_KNEE_MAX };
  if (!patchable(material)) return false;
  material.fragmentShader = material.fragmentShader
    .replace(SKY_UNIFORM, `${SKY_UNIFORM}\n\t\tuniform float skyScale;\n\t\tuniform vec3 hazeColor;\n\t\tuniform float hazeFalloff;\n\t\tuniform float hazeAmount;\n\t\tuniform float skyKnee;`)
    .replace(
      SKY_OUTPUT,
      `vec3 skyDome = ( texColor - sundiscColor ) * skyScale;
			float domeLuminance = dot( skyDome, vec3( 0.2126, 0.7152, 0.0722 ) );
			float domeOver = max( domeLuminance - skyKnee, 0.0 );
			float domeShaped = min( domeLuminance, skyKnee ) + domeOver / ( 1.0 + domeOver / ${SKY_SHOULDER.toFixed(2)} );
			skyDome = mix( vec3( domeLuminance ), skyDome, ${SKY_VISIBLE_SATURATION.toFixed(2)} ) * ( domeShaped / max( domeLuminance, 1e-6 ) );
			vec3 skyRadiance = skyDome + min( sundiscColor * skyScale, vec3( ${SKY_MAX_RADIANCE.toFixed(1)} ) );
			float hazeHeight = max( direction.y, 0.0 );
			float haze = hazeAmount * exp( - hazeHeight * hazeFalloff );
			haze *= 1.0 - 0.75 * smoothstep( 0.55, 1.0, cosTheta ) * step( 0.0, vSunDirection.y + 0.05 );
			skyRadiance = mix( skyRadiance, hazeColor, clamp( haze, 0.0, 1.0 ) );
			gl_FragColor = vec4( skyRadiance, 1.0 );`,
    );
  material.needsUpdate = true;
  return true;
}

const measuredRgb = [0, 0, 0];
/** Luminance of every upper-hemisphere texel of the last measurement (for the median). */
const measuredLum = new Float32Array(MEASURE_SIZE * MEASURE_SIZE * 5);
let measuredCount = 0;

function medianLuminance() {
  if (measuredCount === 0) return 0;
  const sorted = measuredLum.slice(0, measuredCount).sort();
  return sorted[measuredCount >> 1];
}

/**
 * Luminance-weighted, cosine-weighted irradiance of a sky scene on an
 * upward-facing surface: rendered once straight up and four times toward the
 * horizon, read back once (§7.8: was five sync reads per measurement, twice).
 * The five faces go side by side into one atlas target (each bound through the
 * target's own viewport/scissor, so the renderer's viewport is untouched) and a
 * single readRenderTargetPixels takes all of them: same texels, same centres,
 * one pipeline flush. The aureole cap is then applied to those pixels with the
 * desaturating shader's own scale — min(1, cap / lum) multiplies rgb and lum
 * alike — so the capped total and rgb are what a second, capped render would
 * read, without rendering or reading again. `capped` says the cap applied (the
 * caller sets the same cap on the shader for the PMREM capture).
 * Returns zeros when float targets cannot be read.
 */
function measureSkyIrradiance(renderer, skyScene) {
  const N = MEASURE_SIZE;
  const faces = 5;
  let target = null;
  try {
    if (!renderer.extensions.has('EXT_color_buffer_float')) return { irradiance: 0, median: 0, capped: false };
    target = new THREE.WebGLRenderTarget(N * faces, N, { type: THREE.FloatType, depthBuffer: false });
    const cam = new THREE.PerspectiveCamera(90, 1, 1, DOME_SIZE * 2);
    const buf = new Float32Array(N * faces * N * 4);
    const looks = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
    measuredRgb[0] = measuredRgb[1] = measuredRgb[2] = 0;
    measuredCount = 0;
    for (let k = 0; k < looks.length; k++) {
      cam.up.set(0, k === 0 ? 0 : 1, k === 0 ? -1 : 0);
      cam.lookAt(looks[k][0], looks[k][1], looks[k][2]);
      cam.updateMatrixWorld();
      target.viewport.set(k * N, 0, N, N);
      target.scissor.set(k * N, 0, N, N);
      target.scissorTest = true;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(skyScene, cam);
    }
    renderer.readRenderTargetPixels(target, 0, 0, N * faces, N, buf);
    // Every texel the old per-face reads summed, in the same order.
    const walk = (visit) => {
      for (let k = 0; k < faces; k++) {
        for (let j = 0; j < N; j++) {
          for (let i = 0; i < N; i++) {
            const a = ((i + 0.5) / N) * 2 - 1;
            const b = ((j + 0.5) / N) * 2 - 1; // +1 = the top row of the image
            const len = Math.sqrt(1 + a * a + b * b);
            // Height of this texel's direction: the view axis for the zenith shot, the image row otherwise.
            const cos = (k === 0 ? 1 : b) / len;
            if (cos <= 0) continue;
            const solidAngle = 4 / (N * N) / (len * len * len);
            const o = (j * N * faces + k * N + i) * 4;
            const lum = 0.2126 * buf[o] + 0.7152 * buf[o + 1] + 0.0722 * buf[o + 2];
            if (!Number.isFinite(lum)) continue;
            visit(o, cos * solidAngle, lum);
          }
        }
      }
    };
    let uncapped = 0;
    walk((o, w, lum) => {
      measuredLum[measuredCount++] = lum;
      uncapped += lum * w;
    });
    const median = medianLuminance();
    const capped = uncapped > 1e-3 && median > 1e-6;
    const cap = capped ? median * LIGHT_CAP_MEDIANS : Infinity;
    let total = 0;
    walk((o, w, lum) => {
      const scale = cap === Infinity ? 1 : Math.min(1, cap / Math.max(lum, 1e-6));
      total += lum * scale * w;
      for (let c = 0; c < 3; c++) measuredRgb[c] += buf[o + c] * scale * w;
    });
    return { irradiance: total, median, capped };
  } catch {
    return { irradiance: 0, median: 0, capped: false };
  } finally {
    renderer.setRenderTarget(null);
    target?.dispose();
  }
}

/**
 * @param {THREE.WebGLRenderer} renderer
 */
export function createSky(renderer) {
  const dome = new Sky();
  dome.name = 'engine-sky';
  dome.scale.setScalar(DOME_SIZE);
  dome.frustumCulled = false;
  dome.matrixAutoUpdate = false;
  // Last of the opaque list: only pixels nothing else covered run the scattering shader.
  dome.renderOrder = 1e6;
  dome.castShadow = false;
  dome.receiveShadow = false;
  dome.material.fog = false;
  const hazed = hazeSky(dome);

  const lightSky = new Sky();
  lightSky.scale.setScalar(DOME_SIZE);
  const desaturated = desaturateSky(lightSky);
  const lightScene = new THREE.Scene();
  lightScene.add(lightSky);

  const sunDir = new THREE.Vector3(0, 1, 0);
  let envTarget = null;
  const viewProbe = createViewProbe(renderer);
  const notes = [];
  if (!hazed || !desaturated) notes.push('the Sky addon shader changed: sky scaling / desaturation is off');

  /** Numbers of the last apply(), for engine.info. */
  const last = { irradiance: SKY_IRRADIANCE_DEFAULT, median: 0, cap: 0, measured: false, skyScale: 0 };
  /** The stand-in environment (standIn) and the captures' programs asked for ahead (warmCapture). */
  let standInTarget = null;
  let warming = null;

  /**
   * Compile every program a capture draws with (the lighting sky into a float target, the PMREM's GGX and
   * integration passes, the studio), without waiting for one link (coldstart): with KHR_parallel_shader_compile
   * they link on the GPU process while the boot goes on, and the first capture's draws find them ready. The boot's
   * capture linked them in its draws instead, the main thread waiting about 1.2 s on the HD 4000 laptop.
   * The PMREM's two materials are made through its private steps (three r187, tests/render-sky-standin pins them).
   */
  function warmCapture() {
    if (warming) return warming;
    const jobs = [];
    const previous = renderer.getRenderTarget();
    const pmrem = pmremFor(renderer);
    const target = standIn().target;
    try {
      // Any render target: the programs a capture draws with are for one (linear output, no tone mapping).
      renderer.setRenderTarget(target);
      jobs.push(renderer.compileAsync(lightScene, new THREE.PerspectiveCamera(90, 1, 1, DOME_SIZE * 2)));
      jobs.push(viewProbe.compile());
      pmrem._setSize(256);
      pmrem._getSourceTarget(true);
      if (!pmrem._ggxMaterial) {
        const renderCube = pmrem._renderCube;
        pmrem._renderCube = () => {};
        try {
          pmrem._applyPMREM(target);
        } finally {
          pmrem._renderCube = renderCube;
        }
      }
      const camera = pmrem._cubeCamera.children[0];
      for (const material of [pmrem._ggxMaterial, pmrem._integrationMaterial]) {
        if (material) jobs.push(renderer.compileAsync(new THREE.Mesh(pmrem._boxMesh.geometry, material), camera));
      }
    } catch (err) {
      jobs.push(Promise.reject(err));
    } finally {
      renderer.setRenderTarget(previous);
    }
    warming = Promise.all(jobs.map((job) => Promise.resolve(job).catch(() => undefined)));
    return warming;
  }

  /**
   * What a capture returns, before any (engine init: the boot's capture put off, coldstart). Its texture is a
   * PMREM target of the capture's own shape (the generator's own allocation: same size, mip levels and mapping),
   * never drawn into, so every program compiled against it is the one the captured environment uses.
   * @param {import('../../../shared/types.js').LightingPreset} preset
   */
  function standIn(preset) {
    if (!standInTarget) {
      const pmrem = pmremFor(renderer);
      pmrem._setSize(256);
      standInTarget = pmrem._allocateTarget();
    }
    const intensity = preset ? (preset.ambientIntensity * SKY_TO_SUN * preset.sunIntensity) / SKY_IRRADIANCE_DEFAULT : 0;
    return { target: standInTarget, texture: standInTarget.texture, viewTexture: standInTarget.texture, intensity, irradiance: SKY_IRRADIANCE_DEFAULT, measured: false };
  }

  return {
    dome,
    notes,
    last,
    /** Linear RGB irradiance of the last measured lighting sky (the hue of every shadow). */
    irradianceRgb: measuredRgb,

    /**
     * Rebuild both skies for a lighting preset.
     * @param {import('../../../shared/types.js').LightingPreset} preset
     * @param {THREE.Color} fogColor linear fog colour (the horizon the dome dissolves into)
     * @param {THREE.Color} [sunColor] the sun's linear colour (tints the first-person studio's key and ground)
     * @returns {{texture: THREE.Texture, viewTexture: THREE.Texture, intensity: number, irradiance: number, measured: boolean}}
     */
    apply(preset, fogColor, sunColor) {
      sunDir.set(preset.sunDir[0], preset.sunDir[1], preset.sunDir[2]).normalize();
      // Graveyard night (playbook M13): no sun disc, the sun below the horizon, so both the dome and
      // the captured environment fall to the fog horizon (#030508 on the map preset) with only the
      // preset's dim ambient (0.22) left. Day presets are untouched.
      const night = preset.timeOfDay === 'midnight';
      if (night) sunDir.y = -0.35;
      sunDir.normalize();
      configure(lightSky, preset, sunDir, false);
      configure(dome, preset, sunDir, !night);

      // Measure the dome as the addon draws it (uncapped) and cap the aureole
      // relative to the dome's median: one atlas read-back, the cap applied to
      // those pixels in measureSkyIrradiance, then the PMREM captures the sky
      // capped by the same value. A preset's baked skyMeasured (measured on
      // this path) skips the read-back entirely.
      const capUniform = lightSky.material.uniforms.lightCap;
      let measured, median;
      if (preset.skyMeasured) {
        const baked = preset.skyMeasured;
        measured = baked.irradiance;
        median = baked.median;
        measuredRgb[0] = baked.rgb[0];
        measuredRgb[1] = baked.rgb[1];
        measuredRgb[2] = baked.rgb[2];
        capUniform.value = median * LIGHT_CAP_MEDIANS;
      } else {
        capUniform.value = 1e9;
        const sample = measureSkyIrradiance(renderer, lightScene);
        measured = sample.irradiance;
        median = sample.median;
        if (sample.capped) capUniform.value = median * LIGHT_CAP_MEDIANS;
      }
      // The renderer's one generator (pmrem.js): its programs stay linked from one capture to the next.
      const next = pmremFor(renderer).fromScene(lightScene, 0, 1, DOME_SIZE * 2);
      const irradiance = measured > 1e-3 ? measured : SKY_IRRADIANCE_DEFAULT;
      // With ambientIntensity 1 the sky lights an upward surface with 19% of the sun's irradiance.
      const physical = (SKY_TO_SUN * preset.sunIntensity) / irradiance;
      const intensity = preset.ambientIntensity * physical;

      const u = dome.material.uniforms;
      // The sky that is looked at is as bright as the light it gives (within
      // reason: a map that all but switches its ambient off still has a sky).
      u.skyScale.value = physical * Math.min(6, Math.max(0.35, preset.ambientIntensity));
      u.skyKnee.value = Math.min(SKY_KNEE_MAX, Math.max(SKY_KNEE_MIN, SKY_KNEE_MEDIANS * median * u.skyScale.value));
      u.hazeColor.value.copy(fogColor);
      // Denser fog stands taller on the horizon.
      u.hazeFalloff.value = Math.min(22, Math.max(4.5, 0.06 / Math.max(preset.fogDensity, 1e-4)));
      u.hazeAmount.value = preset.fogDensity > 0 ? 1 : 0;

      envTarget?.dispose();
      envTarget = next;
      last.irradiance = irradiance;
      last.median = median;
      last.cap = capUniform.value;
      last.measured = measured > 1e-3;
      last.skyScale = u.skyScale.value;
      const sun = sunColor ? [sunColor.r, sunColor.g, sunColor.b] : [1, 1, 1];
      const viewTexture = viewProbe.apply(viewProbeLevels(irradiance, last.measured ? measuredRgb : [0.6, 0.74, 1], sun));
      return { texture: next.texture, viewTexture, intensity, irradiance, measured: last.measured };
    },

    standIn,
    warmCapture,

    /** After a context loss the captured environment no longer exists on the GPU: drop it without deleting. */
    forget() {
      envTarget = null;
      standInTarget = null;
      warming = null;
      viewProbe.forget();
      releasePmrem(renderer);
    },

    /** Keep the dome centred on the eye (its shader pins depth to the far plane). */
    follow(camera) {
      dome.position.copy(camera.position);
      dome.updateMatrix();
      dome.updateMatrixWorld(true);
    },

    dispose() {
      envTarget?.dispose();
      envTarget = null;
      viewProbe.dispose();
      standInTarget?.dispose();
      standInTarget = null;
      releasePmrem(renderer, true);
      dome.geometry.dispose();
      dome.material.dispose();
      lightSky.geometry.dispose();
      lightSky.material.dispose();
    },
  };
}
