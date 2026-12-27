// A WebGLRenderer stand-in as far as the sky/PMREM/studio paths touch it (Tier 5.4
// consolidation: was five local copies — render-pmrem, render-previewstage, render-sky-baked,
// render-sky-standin, render-viewprobe — near-identical PMREM plumbing with divergent
// extras). One factory, opt-in extras:
// - floatReadback/hot: the sky measurement's read-back fill (0.4:0.5:0.6, hot zenith texel)
//   and its EXT_color_buffer_float gate; readbacks counts the calls.
// - studio: render() traverses for the studio sphere (uZenith) and counts its draws.
// - scenes: an array render() pushes every scene into (preview-stage capture).
// - renderThrows: the warm-up tripwire (drawing during warmCapture is a failure).
// Targets are a Set (dedup is asserted by viewprobe); compiled records compileAsync calls.
// engine-render's lens recorder stays local on purpose: it is a cost-accounting instrument
// (world-sentinel info.render costs, uniform snapshotting), not a renderer stub.
import * as THREE from 'three';

export function createFakeRenderer({ floatReadback = true, hot = false, studio = false, scenes = null, renderThrows = false, maxTextureSize = 8192 } = {}) {
  let target = null;
  let readbacks = 0;
  const targets = new Set();
  const compiled = [];
  const r = {
    coordinateSystem: THREE.WebGLCoordinateSystem,
    reversedDepthBuffer: false,
    isWebGLRenderer: false,
    xr: { enabled: true },
    autoClear: false,
    autoClearColor: false,
    autoClearDepth: false,
    autoClearStencil: false,
    capabilities: { maxTextureSize },
    outputColorSpace: THREE.SRGBColorSpace,
    extensions: { has: (name) => floatReadback && name === 'EXT_color_buffer_float' },
    get readbacks() {
      return readbacks;
    },
    targets,
    compiled,
    getRenderTarget: () => target,
    setRenderTarget(t) {
      target = t;
      if (t) targets.add(t);
    },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (c) => c,
    getClearAlpha: () => 1,
    setClearColor() {},
    setViewport() {},
    setScissor() {},
    setScissorTest() {},
    clear() {},
    compileAsync(object, camera) {
      compiled.push({ object, camera, target });
      return Promise.resolve();
    },
    render(scene) {
      if (renderThrows) throw new Error('the warm-up draws nothing');
      if (scenes) scenes.push(scene);
      if (studio) {
        scene.traverse((o) => {
          if (!o.isMesh || !o.material?.uniforms?.uZenith) return;
          r.studio.renders++;
          r.studio.material = o.material;
          r.studio.target = target;
        });
      }
    },
    readRenderTargetPixels(t, x, y, w, h, buf) {
      readbacks++;
      // A sky of one hue, 0.4 : 0.5 : 0.6. `hot` makes the first (zenith) texel ~1000x the dome: the aureole.
      for (let i = 0; i < buf.length; i += 4) {
        if (hot && i === 0) {
          buf[i] = 480;
          buf[i + 1] = 470;
          buf[i + 2] = 460;
        } else {
          buf[i] = 0.4;
          buf[i + 1] = 0.5;
          buf[i + 2] = 0.6;
        }
      }
    },
  };
  if (studio) r.studio = { renders: 0, material: null, target: null };
  return r;
}
