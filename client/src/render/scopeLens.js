// The scope lens pass (CONTRACT 9.4). On a scopeOverlay gun the world camera
// stays at the hip FOV; the zoomed picture is a second render of the world
// scene (never the first-person layer) into a square target the size of the
// lens, from the world camera's pose at the lens FOV, composited as a circle
// at the canvas centre onto the scene target before the post chain.
//
// The picture sits on the buffer's pixel grid: it spans an even number of
// buffer pixels (`lensSpan`) around the integer pixel corner nearest the
// centre, and at full resolution every buffer pixel samples one texel centre.
// Presets below high draw it at a fraction of that resolution (lensScale).
//
// At 8x through a busy range most lens pixels are covered several times over, and every covering
// fragment is shaded at full cost (finer mips than the hip view samples, all lights, shadows, IBL).
// Where that fill dominates (quality.js lensDepthFirst: full-resolution presets, on GPUs not rated
// 'high' or proven fill-bound, never tile-based ones) the lens draws its occluders depth-only first
// (isLensOccluder): the picture pass then shades each pixel about once.
// Measured on an Intel HD 4000 at 1366x657, high: the lens's GPU time 9.3 -> 4.6 ms.
//
// Both masks and the composite are a quad at window depth 0:
// - the hole keeps the hip world out of a fully raised lens (no fill spent on
//   what the lens covers);
// - the edge mask keeps the lens world out of the target's corners;
// - the composite leaves depth 0 under the lens, below VIEW_DEPTH_RANGE, so
//   the GTAO passes skip it and the hip scene's occlusion never prints over it.
// The hole and the composite cover only the disc's bounding square.
//
// Scope-in (shared/scope.js): the picture opens like an eyepiece coming to the eye. Its circle is
// `aperture` of the lens's radius (the picture keeps its size: a pupil shows less of it, not a smaller
// copy), and `housing` paints the rest of the screen black (the inside of the tube). With the housing
// up, the composite covers the screen; with it fully closed, the hole does too, so the world behind
// the black is never shaded.

import * as THREE from 'three';
import { SCOPE_LENS } from '../../../shared/scope.js';
import { createFullscreen, passMaterial } from './fullscreen.js';

const DEG = Math.PI / 180;
/** Texels of lens world kept beyond the disc: the composite's samples reach about 2.2 past it. */
const EDGE_MARGIN = 3;
/** Buffer pixels the hole and composite quads reach past the circle. */
const QUAD_MARGIN = 2;

/** Lens radius in CSS pixels for a canvas `heightCss` tall: the HUD's own formula. */
export function lensRadius(heightCss) {
  return Math.round(heightCss * SCOPE_LENS);
}

/**
 * Vertical FOV (degrees) of the lens camera. Its square picture fills the lens, 2 x radius
 * across, not the canvas height: tan(phi / 2) = (2 radius / height) tan(scopeFov / 2) keeps
 * scopeFov's focal on screen, so the zoom inside the lens is exact. Any unit, as long as the
 * radius and the height share it (the engine passes buffer pixels).
 */
export function lensCameraFov(scopeFovDeg, radiusCss, heightCss) {
  return (2 * Math.atan(((2 * radiusCss) / heightCss) * Math.tan((scopeFovDeg * DEG) / 2))) / DEG;
}

/**
 * Buffer pixels the lens picture spans: the lens diameter rounded up to an even number, so its
 * centre is a pixel corner and it covers the whole circle.
 */
export function lensSpan(radiusCss, pixelRatio) {
  return 2 * Math.max(1, Math.ceil(radiusCss * pixelRatio));
}

/**
 * Side of the square lens target in texels: the span times `scale` (the preset's lens
 * resolution), even, at least 16, at most the GPU limit. At scale 1 it is the span itself.
 */
export function lensTargetSize(radiusCss, pixelRatio, maxSize, scale = 1) {
  return Math.min(2 * Math.floor(maxSize / 2), 2 * Math.max(8, Math.ceil(radiusCss * pixelRatio * scale)));
}

/** The three.js layer the engine keeps for the scope lens's occluders (CONTRACT 9.4: no other module uses layers). */
export const LENS_OCCLUDER_LAYER = 31;

/**
 * Whether the lens may draw `object` depth-only ahead of its picture (CONTRACT 9.4): a mesh whose
 * material declares `userData.lensOccluder` (its vertices are where three puts them and it never
 * discards; the material library sets it) and that is drawn opaque, front faces up, testing and
 * writing depth with a less (or equal) test, with nothing that moves its surface or drops its pixels.
 * The depth pass replaces the material, so nothing it would lose may matter: a polygon offset pushing
 * it back, clipping planes, stencil writes. Skinned meshes never are (the soldiers dissolve).
 * @param {THREE.Object3D|null|undefined} object
 */
export function isLensOccluder(object) {
  if (!object || !object.isMesh || object.isSkinnedMesh) return false;
  const m = object.material;
  if (!m || Array.isArray(m) || m.userData?.lensOccluder !== true) return false;
  return (
    !m.transparent &&
    m.blending === THREE.NormalBlending &&
    !(m.alphaTest > 0) &&
    !m.alphaHash &&
    m.depthTest &&
    m.depthWrite &&
    (m.depthFunc === THREE.LessEqualDepth || m.depthFunc === THREE.LessDepth) &&
    !(m.polygonOffset && (m.polygonOffsetFactor > 0 || m.polygonOffsetUnits > 0)) &&
    !m.clippingPlanes?.length &&
    !m.stencilWrite &&
    m.colorWrite &&
    m.side !== THREE.BackSide &&
    !m.wireframe &&
    !m.displacementMap &&
    m.allowOverride !== false
  );
}

/** The kind of mesh three keys the depth program on: plain, instanced, instanced with colours. */
const meshKind = (it) => (it.object.isInstancedMesh ? (it.object.instanceColor ? 2 : 1) : 0);
/**
 * The depth pass's order: by mesh kind (the one override material changes program once per kind, not
 * at every alternation), then front to back (the depth pass's own early-z), then three's id.
 */
const depthFirstSort = (a, b) => meshKind(a) - meshKind(b) || a.z - b.z || a.id - b.id;

/**
 * The lens armed for the next render: `arm` (engine.setScopeLens) replaces whatever was armed,
 * `take` (engine.render) hands it over once, `peek` only looks. No lens for an amount that is not a positive number
 * or a FOV that is not finite. Allocates nothing: `take` returns the same object every time.
 */
export function createLensArm() {
  const lens = { amount: 0, fov: 0, aperture: 1, housing: 0 };
  let armed = false;
  const unit = (v, fallback) => (Number.isFinite(v) ? (v < 0 ? 0 : v > 1 ? 1 : v) : fallback);
  return {
    /**
     * @param {number} amount 0..1 the picture's alpha @param {number} fovDeg its vertical FOV
     * @param {number} [aperture] 0..1 of the lens radius the picture fills (default 1)
     * @param {number} [housing] 0..1 black over the screen outside that circle (default 0)
     */
    arm(amount, fovDeg, aperture = 1, housing = 0) {
      armed = Number.isFinite(amount) && amount > 0 && Number.isFinite(fovDeg) && fovDeg > 0 && fovDeg < 180;
      if (!armed) return;
      lens.amount = Math.min(1, amount);
      lens.fov = fovDeg;
      lens.aperture = unit(aperture, 1) || 1;
      lens.housing = Number.isFinite(housing) && housing > 0 ? Math.min(1, housing) : 0;
    },
    take() {
      if (!armed) return null;
      armed = false;
      return lens;
    },
    /** The lens armed for the coming render, without taking it (engine.update's shadow clock). */
    peek: () => (armed ? lens : null),
  };
}

// A quad at NDC z = -1, which is window depth 0 (the engine's depth range is 0..1 outside the
// first-person layer). uQuad: its centre (xy) and half size (zw) in NDC.
const LENS_VERTEX = /* glsl */ `
uniform vec4 uQuad;
void main() {
  gl_Position = vec4( uQuad.xy + position.xy * uQuad.zw, -1.0, 1.0 );
}
`;

// uSide -1 keeps the inside of the disc (the hole), +1 the outside (the edge mask).
const MASK_FRAGMENT = /* glsl */ `
uniform vec2 uCentre;
uniform float uRadius;
uniform float uSide;
void main() {
  if ( ( length( gl_FragCoord.xy - uCentre ) - uRadius ) * uSide < 0.0 ) discard;
  gl_FragColor = vec4( 0.0 );
}
`;

// The circle (uCentre, uRadius) is the HUD's; the picture is laid on the pixel grid around uOrigin.
const COMPOSITE_FRAGMENT = /* glsl */ `
uniform sampler2D tLens;
uniform vec2 uCentre;
uniform float uRadius;
uniform vec2 uOrigin;
uniform float uSpan;
uniform float uAmount;
uniform float uHousing;
void main() {
  float cover = clamp( uRadius - length( gl_FragCoord.xy - uCentre ) + 0.5, 0.0, 1.0 );
  // Outside the circle: the black of the housing (premultiplied: black at its alpha), else nothing.
  if ( cover <= 0.0 ) {
    if ( uHousing <= 0.0 ) discard;
    gl_FragColor = vec4( 0.0, 0.0, 0.0, uHousing );
    return;
  }
  vec4 c = texture2D( tLens, ( gl_FragCoord.xy - uOrigin ) / uSpan + 0.5 );
  float a = cover * uAmount;
  gl_FragColor = vec4( c.rgb * a, a + ( 1.0 - cover ) * uHousing );
}
`;

/** A quad pass at window depth 0 that always passes and writes depth (GL writes none while the test is off). */
function lensMaterial(fragmentShader, uniforms, opts) {
  const material = passMaterial(fragmentShader, { ...uniforms, uQuad: { value: new THREE.Vector4(0, 0, 1, 1) } }, opts);
  material.vertexShader = LENS_VERTEX;
  material.depthTest = true;
  material.depthFunc = THREE.AlwaysDepth;
  material.depthWrite = true;
  return material;
}

function maskMaterial(side, name) {
  const material = lensMaterial(MASK_FRAGMENT, { uCentre: { value: new THREE.Vector2() }, uRadius: { value: 0 }, uSide: { value: side } }, { name });
  material.colorWrite = false;
  return material;
}

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {THREE.WebGLRenderTarget} sceneTarget the post chain's scene target: the lens takes its format
 */
export function createScopeLens(renderer, sceneTarget) {
  const fullscreen = createFullscreen(renderer);
  const quadGeometry = new THREE.BufferGeometry();
  quadGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  const quad = new THREE.Mesh(quadGeometry, null);
  quad.frustumCulled = false;
  // The scene target's type and colour space (the 8-bit sRGB fallback included), so the world's
  // programs serve this pass as they are and the composite needs no conversion.
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: sceneTarget.texture.type,
    colorSpace: sceneTarget.texture.colorSpace,
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  target.texture.name = 'engine-scope-lens';
  const camera = new THREE.PerspectiveCamera(10, 1, 0.05, 800);
  camera.name = 'engine-scope-lens';
  const hole = maskMaterial(-1, 'engine-lens-hole');
  const edge = maskMaterial(1, 'engine-lens-edge');
  const composite = lensMaterial(
    COMPOSITE_FRAGMENT,
    { tLens: { value: target.texture }, uCentre: { value: new THREE.Vector2() }, uRadius: { value: 0 }, uOrigin: { value: new THREE.Vector2() }, uSpan: { value: 1 }, uAmount: { value: 0 }, uHousing: { value: 0 } },
    { premultiplied: true, name: 'engine-lens-composite' },
  );
  // Depth first: the occluders' depth, pushed back a few depth steps so each shaded surface still
  // passes against its own (nothing declares gl_Position invariant: the two programs may round apart
  // by an ulp or two); everything behind it is then never shaded. At 100 m, 4 steps are about 5 cm.
  const depthMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 });
  depthMaterial.name = 'engine-lens-depth';
  // One of each kind of occluder mesh, to compile the depth pass ahead of the first scope-in: plain,
  // instanced and instanced with colours, each with and without normals (three keys programs on that too).
  const normalGeometry = quadGeometry.clone();
  normalGeometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(18).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  const depthKinds = new THREE.Group();
  for (const geometry of [quadGeometry, normalGeometry]) {
    const tinted = new THREE.InstancedMesh(geometry, depthMaterial, 1);
    tinted.setColorAt(0, new THREE.Color(1, 1, 1));
    depthKinds.add(new THREE.Mesh(geometry, depthMaterial), new THREE.InstancedMesh(geometry, depthMaterial, 1), tinted);
  }
  for (const o of depthKinds.children) o.frustumCulled = false;
  // Only what the picture camera sees takes the layer: an occluder it never draws must not occlude the
  // lens. The lights take it too, the same ones the picture counts: the depth pass then sees the scene's
  // own light set, and three does not rebuild every lit material's program state each time the light
  // set of a pass changes.
  const occluderBit = (1 << LENS_OCCLUDER_LAYER) >>> 0;
  let pictureMask = 1;
  const markOccluder = (o) => {
    const seen = (o.layers.mask & pictureMask & ~occluderBit) !== 0;
    if (seen && (o.isLight || isLensOccluder(o))) o.layers.enable(LENS_OCCLUDER_LAYER);
    else if (o.layers.isEnabled(LENS_OCCLUDER_LAYER)) o.layers.disable(LENS_OCCLUDER_LAYER);
  };
  const drawn = { calls: 0, triangles: 0 };

  /** The occluders (marked afresh: a fade can turn one transparent), depth only, from the lens camera. */
  function drawOccluderDepth(scene) {
    const mask = camera.layers.mask;
    pictureMask = mask;
    scene.traverse(markOccluder);
    const override = scene.overrideMaterial;
    camera.layers.set(LENS_OCCLUDER_LAYER);
    scene.overrideMaterial = depthMaterial;
    renderer.setOpaqueSort(depthFirstSort);
    try {
      renderer.render(scene, camera);
    } finally {
      renderer.setOpaqueSort(null);
      scene.overrideMaterial = override;
      camera.layers.mask = mask;
    }
  }

  function draw(material, dest) {
    quad.material = material;
    renderer.setRenderTarget(dest);
    renderer.render(quad, fullscreen.camera);
  }

  /**
   * The open circle of `lens` (its aperture of the lens radius) in `view`'s buffer pixels, and a quad on
   * its bounding square, or on the whole screen when `whole`.
   */
  function circle(material, lens, view, inset, whole) {
    const u = material.uniforms;
    const radius = lens.radius * (lens.aperture ?? 1) * view.pixelRatio;
    u.uCentre.value.set(view.bufferWidth / 2, view.bufferHeight / 2);
    u.uRadius.value = radius - inset;
    if (whole) u.uQuad.value.set(0, 0, 1, 1);
    else u.uQuad.value.set(0, 0, (2 * (radius + QUAD_MARGIN)) / view.bufferWidth, (2 * (radius + QUAD_MARGIN)) / view.bufferHeight);
  }

  return {
    /**
     * Draw the world into the lens target from `worldCamera`'s pose at the lens FOV.
     * @param {THREE.Scene} scene the world (never the first-person layer); drawn just before, so its matrices are current
     * @param {THREE.PerspectiveCamera} worldCamera
     * @param {{amount: number, fov: number, radius: number}} lens radius in CSS pixels
     * @param {{heightCss: number, pixelRatio: number, bufferWidth: number, bufferHeight: number, scale: number, depthFirst?: boolean}} view
     *   depthFirst: draw the occluders depth-only first (the preset's DETAIL.lensDepthFirst)
     * @returns {{calls: number, triangles: number}} what the world passes alone cost (reused object)
     */
    render(scene, worldCamera, lens, view) {
      const size = lensTargetSize(lens.radius, view.pixelRatio, renderer.capabilities.maxTextureSize || 8192, view.scale);
      if (size !== target.width) target.setSize(size, size);
      camera.position.copy(worldCamera.position);
      camera.quaternion.copy(worldCamera.quaternion);
      camera.near = worldCamera.near;
      camera.far = worldCamera.far;
      camera.layers.mask = worldCamera.layers.mask;
      // For the span actually sampled, in buffer pixels: the focal on screen is scopeFov's exactly.
      camera.fov = lensCameraFov(lens.fov, lensSpan(lens.radius, view.pixelRatio) / 2, view.bufferHeight);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();

      renderer.setRenderTarget(target);
      renderer.clear(true, true, false);
      edge.uniforms.uCentre.value.set(size / 2, size / 2);
      edge.uniforms.uRadius.value = size / 2 + EDGE_MARGIN;
      draw(edge, target);

      const info = renderer.info.render;
      const calls = info.calls;
      const triangles = info.triangles;
      // The world was drawn a moment ago: its matrices are current, so skip the graph walk.
      const autoUpdate = scene.matrixWorldAutoUpdate;
      scene.matrixWorldAutoUpdate = false;
      try {
        if (view.depthFirst) drawOccluderDepth(scene);
        renderer.render(scene, camera);
      } finally {
        scene.matrixWorldAutoUpdate = autoUpdate;
      }
      drawn.calls = info.calls - calls;
      drawn.triangles = info.triangles - triangles;
      return drawn;
    },

    /**
     * Lay the lens over `dest` as a circle at its centre, faded by `lens.amount`, its housing (black at
     * `lens.housing`) over the rest of the screen.
     */
    composite(dest, lens, view) {
      const u = composite.uniforms;
      const housing = lens.housing > 0 ? lens.housing : 0;
      circle(composite, lens, view, 0, housing > 0);
      u.uHousing.value = housing;
      u.uOrigin.value.set(Math.floor(view.bufferWidth / 2), Math.floor(view.bufferHeight / 2));
      u.uSpan.value = lensSpan(lens.radius, view.pixelRatio);
      u.uAmount.value = lens.amount;
      draw(composite, dest);
    },

    /**
     * Close the inside of the lens (less a pixel for its soft edge) at depth 0 in `dest`, before the world is
     * drawn; the whole screen while the housing is fully closed over the rest of it.
     */
    hole(dest, lens, view) {
      if (lens.housing >= 1) {
        circle(hole, lens, view, 1, true);
        hole.uniforms.uRadius.value = view.bufferWidth + view.bufferHeight;
      } else circle(hole, lens, view, 1, false);
      draw(hole, dest);
    },

    /**
     * Compile the composite and both masks for the scene target, and the depth-first pass for `scene`'s
     * lights on each kind of occluder mesh, so the first scope-in compiles nothing.
     * @param {THREE.Scene} [scene] the world
     */
    precompile(scene) {
      const passes = fullscreen.compile([composite, hole, edge], sceneTarget);
      if (!scene) return passes;
      const previous = renderer.getRenderTarget();
      let depth;
      try {
        // The lens target has the scene target's format, so a program for one serves the other.
        renderer.setRenderTarget(sceneTarget);
        depth = renderer.compileAsync(depthKinds, camera, scene);
      } catch (err) {
        depth = Promise.reject(err);
      }
      renderer.setRenderTarget(previous);
      return Promise.all([passes, depth.then(() => {}, () => {})]).then(() => {});
    },

    dispose() {
      target.dispose();
      for (const material of [composite, hole, edge, depthMaterial]) material.dispose();
      for (const o of depthKinds.children) if (o.isInstancedMesh) o.dispose();
      normalGeometry.dispose();
      quadGeometry.dispose();
      fullscreen.dispose();
    },
  };
}
