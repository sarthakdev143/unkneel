// Dev commands for manual checks (CONTRACT 11.2: `window.__unkneel.exec(name, ...args)`).

import { Vector3 } from 'three';

/**
 * @param {any} ctx
 * @param {{engine: any, fx: any, lights: any, shadowRig: any, getPost: () => any, getSky: () => any, getGpu: () => string, getLook: () => any, getGovernor: () => any, getGpuTimer?: () => any, pinPixelRatio?: (ratio: number) => number, tuneDetail?: (key?: string, value?: any) => any}} parts
 */
export function registerEngineCommands(ctx, parts) {
  const register = ctx?.debug?.registerCommand;
  if (typeof register !== 'function') return;
  const { engine, fx, lights, shadowRig } = parts;
  const num = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

  // engine.info -> renderer, quality, passes, shadow and light state in one object
  register('engine.info', () => {
    const quality = engine.getQuality();
    const governor = parts.getGovernor();
    return {
      gpu: parts.getGpu(),
      preset: quality.preset,
      auto: quality.auto,
      pixelRatio: quality.pixelRatio,
      frameMs: Math.round(governor.frameMs * 10) / 10,
      trial: governor.trial,
      post: parts.getPost()?.describe() ?? null,
      shadow: shadowRig.info(),
      lights: lights.info(),
      stats: { ...engine.getStats() },
      look: { ...parts.getLook(), balance: parts.getLook().balance.toArray() },
      environmentIntensity: engine.scene.environmentIntensity,
      sky: { ...(parts.getSky?.()?.last ?? {}) },
      skyIrradianceRgb: parts.getSky?.()?.irradianceRgb?.map((c) => Math.round(c * 1000) / 1000) ?? null,
    };
  });

  // engine.fx <effect> [a] [b]: damage 0.8 | pulse 1 | desat 1 | flash 1 2.5 | shock 1 0.5 | blur 1 | suppress 1 | reset
  register('engine.fx', (effect, a, b) => {
    const s = engine.screenFx;
    switch (String(effect)) {
      case 'damage':
        s.setDamage(num(a, 1));
        break;
      case 'pulse':
        s.pulseDamage(num(a, 1));
        break;
      case 'desat':
        s.setDesaturation(num(a, 1));
        break;
      case 'flash':
        s.flash(num(a, 1), num(b, 2.5));
        break;
      case 'shock':
        s.shock(num(a, 1), num(b, 0.5));
        break;
      case 'blur':
        s.setBlur(num(a, 1));
        break;
      case 'suppress':
        s.suppress(num(a, 1));
        break;
      case 'reset':
        s.reset();
        s.setBlur(0);
        break;
      default:
        throw new Error('engine.fx: damage | pulse | desat | flash | shock | blur | suppress | reset');
    }
    return { ...fx.out };
  });

  // engine.light [x y z] [hex] [intensity] [range] [duration]: a dynamic light, by default 3 m ahead of the camera
  register('engine.light', (x, y, z, hex, intensity, range, duration) => {
    const cam = engine.camera;
    const ahead = cam.getWorldDirection(new Vector3()).multiplyScalar(3).add(cam.position);
    engine.flashLight(num(x, ahead.x), num(y, ahead.y), num(z, ahead.z), num(hex, 0xffb060), num(intensity, 60), num(range, 12), num(duration, 1.5));
    return lights.info();
  });

  // engine.view ao | off: show the raw ambient-occlusion term (high / ultra)
  register('engine.view', (mode) => {
    parts.getPost()?.setDebugView(mode === 'ao' ? 1 : 0);
    return mode === 'ao' ? 'ao' : 'off';
  });

  // engine.sharpen [amount] -> override the upscale sharpening (A/B checks); no argument reads it
  register('engine.sharpen', (amount) => {
    const post = parts.getPost();
    if (post && amount !== undefined) post.setSharpen(num(amount, 0));
    return post?.describe?.().sharpen ?? null;
  });

  // engine.gpu on | off | reset | trace | (nothing: read) -> GPU ms per pass (gpuTimer.js; tools/bench-gpu.mjs); trace adds every frame's total
  /** A `trace` asked for before the timer loaded: the next read answers it. */
  let traceNext = false;
  register('engine.gpu', (cmd) => {
    const timer = parts.getGpuTimer?.();
    if (!timer) {
      if (cmd === undefined) return null;
      // The first command loads the timer's chunk, then applies itself (one-shot semantics).
      parts.loadGpuTimer?.()?.then((loaded) => {
        if (!loaded) return;
        if (cmd === 'on' || cmd === 'off') loaded.enable(cmd === 'on');
        else if (cmd === 'reset') loaded.reset();
        else if (cmd === 'trace') {
          loaded.enable(true);
          traceNext = true;
        }
      });
      return { pending: true };
    }
    if (cmd === 'on' || cmd === 'off') timer.enable(cmd === 'on');
    else if (cmd === 'reset') timer.reset();
    const trace = cmd === 'trace' || traceNext;
    traceNext = false;
    return { supported: timer.supported, enabled: timer.enabled, ...timer.read({ trace }) };
  });

  // engine.scale <ratio> | off -> pin the pixel ratio (benchmarks: render scale without resizing the window)
  register('engine.scale', (ratio) => parts.pinPixelRatio?.(ratio === 'off' ? 0 : ratio) ?? null);

  // engine.tune <key> <value> | <key> | (nothing) -> override / clear one switch of the preset's engine detail (A/B checks)
  register('engine.tune', (key, value) => parts.tuneDetail?.(key, value) ?? null);

  register('engine.quality', (preset) => {
    if (preset !== undefined) engine.setQuality(String(preset));
    return engine.getQuality();
  });
}
