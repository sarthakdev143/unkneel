// Engine harness: the real createEngine() on a mock ctx with a test scene.
//
//   /src/render/dev/harness.html?quality=high&cam=overview&light=default
//
// quality  low | medium | high | ultra | auto          (default high)
// cam      overview | wide | shadow | bias | door | interior | fp | far | sun | x,y,z,yawDeg,pitchDeg
// light    default | golden | overcast | noon
// fx       comma list of effect[:a[:b]]: damage, pulse, desat, flash, shock, blur, suppress
// at       seconds to run after the effects were triggered before freezing (default 0.8)
// fxcam    camera pose to jump to right after the effects fired (flash afterimage against a new view)
// view     0 hides the first-person proxy; debug=ao shows the occlusion term
// preview  1 shows the preview viewport panel; dyn=1 fires a dynamic light; lights=0 drops the static lights
// ctxloss  1 loses and restores the WebGL context before the shot
// dpr      overrides devicePixelRatio; size=WxH calls engine.resize; probe=1 prints calibration pixels
// live     1 runs in real time (WASD + drag to look) instead of freezing for a screenshot

import * as THREE from 'three';
import { createEventBus, EV } from '../../../../shared/events.js';
import { DEFAULT_LIGHTING } from '../../../../shared/maps/builder.js';
import { createEngine, QUALITY } from '../index.js';
import { buildHarnessScene, buildPreviewObject } from './harnessScene.js';

const query = new URLSearchParams(location.search);
const flag = (name) => query.get(name) === '1';
const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('gl'));
const caption = document.getElementById('caption');
const panel = document.getElementById('panel');

const LIGHTS = {
  default: {},
  golden: {
    timeOfDay: 'golden hour', sunDir: [0.74, 0.25, 0.52], sunColor: 0xffc38a, sunIntensity: 3.4, skyTurbidity: 9, skyRayleigh: 2.4, skyMie: 0.012, skyMieG: 0.86,
    skyMeasured: { irradiance: 2.8782147691239377, median: 0.444918155670166, rgb: [2.513, 2.932, 3.422] },
    ambientIntensity: 0.95, fogColor: 0xcfae8c, fogDensity: 0.008, exposure: 1.0, grade: { temperature: 0.15, tint: 0, contrast: 1.08, saturation: 1.0, splitTone: 0.4, vignette: 0.35 },
  },
  overcast: {
    timeOfDay: 'overcast', sunDir: [0.3, 0.85, 0.4], sunColor: 0xeaf0f6, sunIntensity: 0.6, skyTurbidity: 14, skyRayleigh: 0.7, skyMie: 0.02, skyMieG: 0.7,
    skyMeasured: { irradiance: 13.600437113127553, median: 1.1650137901306152, rgb: [11.472, 13.769, 18.202] },
    ambientIntensity: 6.0, fogColor: 0xa7aeb3, fogDensity: 0.012, exposure: 1.7, grade: { temperature: -0.1, tint: 0, contrast: 1.04, saturation: 0.92, splitTone: 0.2, vignette: 0.3 },
  },
  noon: {
    timeOfDay: 'late morning', sunDir: [0.3, 0.9, 0.3], sunColor: 0xfff4e2, sunIntensity: 4.8, skyTurbidity: 4, skyRayleigh: 1.2, skyMie: 0.004, skyMieG: 0.8,
    skyMeasured: { irradiance: 6.516831968974041, median: 1.6954535245895386, rgb: [5.315, 6.592, 9.305] },
    ambientIntensity: 1.0, fogColor: 0xd9cfbb, fogDensity: 0.004, exposure: 0.95, grade: { temperature: 0.1, tint: 0, contrast: 1.06, saturation: 1.0, splitTone: 0.3, vignette: 0.3 },
  },
};

function lighting(name) {
  const over = LIGHTS[name] || {};
  return { ...DEFAULT_LIGHTING, ...over, grade: { ...DEFAULT_LIGHTING.grade, ...(over.grade || {}) } };
}

function cameraPose(name, sunDir) {
  const yawToSun = Math.atan2(sunDir[0], sunDir[2]);
  const deg = THREE.MathUtils.radToDeg;
  const presets = {
    overview: [0.7, 1.68, 1.9, 2, -5],
    wide: [10, 5.5, 8, 38, -17],
    shadow: [9.2, 1.7, 0.6, 2, -14],
    bias: [9.4, 0.9, -3.4, 6, -12],
    door: [-8.2, 1.65, -6.6, 6, -3],
    interior: [-7.2, 1.62, -12.0, 52, -6],
    fp: [-4.5 + Math.sin(yawToSun) * 0.45, 1.6, -8 + Math.cos(yawToSun) * 0.45, deg(yawToSun), -4],
    far: [0, 1.7, 8, 0, 3],
    sun: [0, 1.7, 2, deg(yawToSun) + 180, 26],
  };
  const custom = String(name).split(',').map(Number);
  const p = custom.length === 5 && custom.every(Number.isFinite) ? custom : presets[name] || presets.overview;
  return { x: p[0], y: p[1], z: p[2], yaw: THREE.MathUtils.degToRad(p[3]), pitch: THREE.MathUtils.degToRad(p[4]) };
}

function applyFx(engine, spec) {
  for (const item of String(spec).split(',').filter(Boolean)) {
    const [name, a, b] = item.split(':');
    const n = (v, d) => (v === undefined || v === '' ? d : Number(v));
    const s = engine.screenFx;
    if (name === 'damage') s.setDamage(n(a, 0.85));
    else if (name === 'pulse') s.pulseDamage(n(a, 1));
    else if (name === 'desat') s.setDesaturation(n(a, 1));
    else if (name === 'flash') s.flash(n(a, 1), n(b, 2.5));
    else if (name === 'shock') s.shock(n(a, 1), n(b, 0.6));
    else if (name === 'blur') s.setBlur(n(a, 1));
    else if (name === 'suppress') s.suppress?.(n(a, 1));
  }
}

async function main() {
  if (query.has('dpr')) Object.defineProperty(window, 'devicePixelRatio', { value: Number(query.get('dpr')) || 1, configurable: true });
  const quality = query.get('quality') || 'high';
  const lightName = query.get('light') || 'default';
  const preset = lighting(lightName);
  const live = flag('live');

  const events = createEventBus();
  const commands = new Map();
  const errors = [];
  const frame = { now: 0, dt: 0, time: 0, frame: 0, alpha: 0, serverTime: 0, renderTime: 0, state: 'live' };
  const ctx = {
    events,
    settings: { get: (key) => (key === 'quality' ? quality : undefined) },
    dom: { app: document.getElementById('app'), canvas, hud: null, shell: null, overlay: null, dev: null },
    debug: {
      errors,
      frame,
      registerCommand: (name, fn) => commands.set(name, fn),
      reportError: (source, err) => {
        errors.push({ source, message: String(err?.message || err) });
        console.error(`[${source}]`, err);
      },
      log: (...args) => console.log('[engine]', ...args),
    },
    params: { quality, debug: false },
    mapDef: null,
    world: null,
    // Stand-in for the baked sky visibility of the real environment: low inside the test room.
    environment: {
      getSkyVisibility: (x, y, z) => (x > -12 && x < -6 && z > -16.5 && z < -11.5 && y < 3 ? 0.14 : 1),
    },
  };
  const exec = (name, ...args) => commands.get(name)?.(...args);

  let qualityEvents = 0;
  events.on(EV.QUALITY_CHANGED, () => {
    qualityEvents += 1;
  });

  const engine = createEngine();
  engine.init(ctx);
  ctx.engine = engine;
  events.emit(EV.RESIZE, { width: canvas.clientWidth, height: canvas.clientHeight });
  window.addEventListener('resize', () => events.emit(EV.RESIZE, { width: canvas.clientWidth, height: canvas.clientHeight }));
  if (query.has('size')) {
    const [w, h] = query.get('size').split('x').map(Number);
    if (w > 0 && h > 0) engine.resize(w, h);
  }

  engine.setLighting(preset);
  const content = buildHarnessScene(engine, preset.sunDir);
  engine.setStaticLights(query.get('lights') === '0' ? [] : content.lightDefs);
  content.viewRig.visible = query.get('view') !== '0';
  if (query.has('fov')) {
    engine.viewCamera.fov = Number(query.get('fov')) || 55;
    engine.viewCamera.updateProjectionMatrix();
  }
  if (query.get('debug') === 'ao') exec('engine.view', 'ao');

  const pose = cameraPose(query.get('cam') || 'overview', preset.sunDir);
  const camera = engine.camera;
  camera.fov = Number(query.get('wfov')) || 68;
  camera.updateProjectionMatrix();
  const placeCamera = () => {
    camera.position.set(pose.x, pose.y, pose.z);
    camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
  };
  placeCamera();

  if (flag('preview')) {
    panel.style.display = 'block';
    engine.setPreview({ object: buildPreviewObject(), element: panel, spin: live ? 0.5 : 0, fov: 30 });
    engine.screenFx.setBlur(1);
  }
  await engine.precompile(content.group);
  await engine.precompile(content.viewRig);

  // ---- live mode: fly around
  const keys = new Set();
  if (live) {
    window.addEventListener('keydown', (e) => keys.add(e.code));
    window.addEventListener('keyup', (e) => keys.delete(e.code));
    canvas.addEventListener('mousemove', (e) => {
      if (e.buttons !== 1) return;
      pose.yaw -= e.movementX * 0.0032;
      pose.pitch = Math.max(-1.5, Math.min(1.5, pose.pitch - e.movementY * 0.0032));
    });
  }

  const pinnedTime = query.has('time') ? Number(query.get('time')) : live ? null : 1.0;
  const WARM_FRAMES = 14;
  const STEP = 0.1;
  const holdAfter = query.has('at') ? Math.max(0, Number(query.get('at'))) : 0.8;
  let phase = live ? 'live' : 'warm';
  let frames = 0;
  let advanced = 0;
  let held = 0;
  let last = performance.now();
  let lossDone = !flag('ctxloss');
  let fxCamera = null;
  let fxCameraIn = 2;
  let clock = 0;
  const harness = { ready: false, engine, ctx, exec, content, errors, info: () => exec('engine.info'), probes: null, qualityEvents: () => qualityEvents };
  window.__harness = harness;

  const gl = engine.renderer.getContext();
  const out = { x: 0, y: 0, behind: false };
  const px = new Uint8Array(4 * 25);
  /** Mean sRGB of a 5 x 5 block of the canvas at a world point (must run right after render). */
  function readProbe(point) {
    engine.project(point.x, point.y, point.z, out);
    const q = engine.getQuality().pixelRatio;
    const x = Math.round(out.x * q) - 2;
    const y = Math.round((canvas.clientHeight - out.y) * q) - 2;
    engine.renderer.setRenderTarget(null);
    gl.readPixels(x, y, 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const sum = [0, 0, 0];
    for (let i = 0; i < 25; i++) for (let c = 0; c < 3; c++) sum[c] += px[i * 4 + c];
    return sum.map((v) => Math.round(v / 25));
  }

  function tick(now) {
    const real = Math.min(Math.max(now - last, 0) / 1000, 0.1);
    last = now;
    let dt = real;
    if (phase === 'warm') dt = STEP;
    else if (phase === 'advance') dt = Math.min(STEP, Math.max(holdAfter - advanced, 0.0001));
    else if (phase === 'hold') dt = 0;
    clock += dt;
    frame.now = now;
    frame.dt = dt;
    frame.time = pinnedTime !== null ? pinnedTime : clock;
    frame.frame += 1;

    if (live) {
      const speed = (keys.has('ShiftLeft') ? 9 : 3.5) * dt;
      const f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
      const r = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
      pose.x += (-Math.sin(pose.yaw) * f + Math.cos(pose.yaw) * r) * speed;
      pose.z += (-Math.cos(pose.yaw) * f - Math.sin(pose.yaw) * r) * speed;
      pose.y += ((keys.has('Space') ? 1 : 0) - (keys.has('KeyC') ? 1 : 0)) * speed;
    }
    // The frame after a flash captured its afterimage, the view jumps to fxcam.
    if (fxCamera && --fxCameraIn === 0) Object.assign(pose, fxCamera);
    placeCamera();
    engine.setViewLight(1, 1);
    try {
      engine.update(dt, frame);
      engine.render(dt, frame);
    } catch (err) {
      ctx.debug.reportError('harness.frame', err);
    }
    frames += 1;

    if (phase === 'warm' && frames >= WARM_FRAMES) {
      if (!lossDone) {
        // Lose the context, come back, and warm up again: the picture must match a clean run.
        lossDone = true;
        const ext = gl.getExtension('WEBGL_lose_context');
        if (ext) {
          ext.loseContext();
          setTimeout(() => ext.restoreContext(), 250);
          console.log('HARNESS NOTE context lost, restoring');
        } else {
          console.log('HARNESS NOTE WEBGL_lose_context unavailable');
        }
        frames = -30;
      } else {
        applyFx(engine, query.get('fx') || '');
        // fxcam: move the camera after the effects fire (shows a flash afterimage against a new view).
        if (query.has('fxcam')) fxCamera = cameraPose(query.get('fxcam'), preset.sunDir);
        if (flag('dyn')) engine.flashLight(pose.x - Math.sin(pose.yaw) * 4, 1.4, pose.z - Math.cos(pose.yaw) * 4, 0xffb060, 160, 14, 60);
        phase = 'advance';
      }
    } else if (phase === 'advance') {
      advanced += dt;
      if (advanced >= holdAfter - 1e-6) phase = 'hold';
    } else if (phase === 'hold') {
      held += 1;
      if (held >= 3 && !harness.ready) {
        if (flag('probe')) {
          const probes = {};
          for (const [name, point] of Object.entries(content.probes)) probes[name] = readProbe(point);
          harness.probes = probes;
          console.log(`HARNESS PROBE ${JSON.stringify(probes)}`);
        }
        const info = exec('engine.info');
        harness.ready = true;
        console.log(`HARNESS READY quality=${info.preset} auto=${info.auto} pixelRatio=${info.pixelRatio.toFixed(2)} calls=${info.stats.drawCalls} tris=${info.stats.triangles} shadowCalls=${info.stats.shadowCalls} shadowTris=${info.stats.shadowTriangles} programs=${info.stats.programs} passes=[${info.post.passes.join(' | ')}] skyE=${info.sky.irradiance?.toFixed(3)} skyCap=${info.sky.cap?.toFixed(2)} env=${info.environmentIntensity.toFixed(4)} errors=${errors.length}`);
      }
    }

    if (caption && query.get('ui') !== '0' && frames % 5 === 0) {
      const info = exec('engine.info');
      if (info) {
        caption.textContent =
          `${info.preset.toUpperCase()}${info.auto ? ' (AUTO)' : ''}  ${info.post.width}x${info.post.height} @${info.pixelRatio.toFixed(2)}  light: ${lightName}\n` +
          `${info.post.passes.join('  >  ')}\n` +
          `main ${info.stats.drawCalls} calls ${info.stats.triangles} tris   shadow ${info.shadow.mapSize}px ${info.stats.shadowCalls} calls   lights ${info.lights.live.length}/${info.lights.defs}`;
      }
    } else if (caption && query.get('ui') === '0') {
      caption.style.display = 'none';
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  console.log(`HARNESS START quality=${quality} presets=${Object.keys(QUALITY).join('/')}`);
}

main().catch((err) => {
  console.error(err);
  window.__harness = { ready: false, error: String(err?.stack || err) };
  console.log(`HARNESS ERROR ${err?.message || err}`);
});
