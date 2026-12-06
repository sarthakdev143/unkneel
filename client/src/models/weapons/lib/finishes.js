// Finish resolution for weapon models: `ctx.materials.getFinish` when the
// materials module is there, a local stand-in library when it is not
// (CONTRACT 9.5: peers MUST fall back). Also owns the two materials no shared
// finish can provide: the see-through sight glass and the collimated reticle.

import * as THREE from 'three';
import { camoSpec } from '../../../../../shared/progression.js';

/** Finishes a weapon model normally uses; warmed up in `init`. */
export const WEAPON_FINISHES = Object.freeze(['gunmetal', 'steel_worn', 'steel_bright', 'anodized', 'polymer', 'rubber', 'brass', 'wood_stock', 'glass_lens', 'paint']);

// Dark, restrained, never glossy: parkerised steel, hard-anodised alloy, glass-filled polymer.
const LOCAL = {
  gunmetal: { color: 0x34373b, roughness: 0.5, metalness: 0.6 },
  steel_worn: { color: 0x62666a, roughness: 0.44, metalness: 0.9 },
  steel_bright: { color: 0xb2b6ba, roughness: 0.3, metalness: 1 },
  anodized: { color: 0x26282c, roughness: 0.48, metalness: 0.45 },
  polymer: { color: 0x1f2022, roughness: 0.72, metalness: 0, bump: 0.1 },
  rubber: { color: 0x151515, roughness: 0.92, metalness: 0, bump: 0.16 },
  brass: { color: 0xb38a3e, roughness: 0.34, metalness: 1 },
  wood_stock: { color: 0x5a3c22, roughness: 0.62, metalness: 0 },
  glass_lens: { color: 0x0a161d, roughness: 0.06, metalness: 0.7 },
  emissive: { color: 0x000000, roughness: 1, metalness: 0, emissive: 0xff4a2a },
  paint: { color: 0x7a7f84, roughness: 0.5, metalness: 0 },
  plastic: { color: 0x2c2e31, roughness: 0.6, metalness: 0 },
  fabric: { color: 0x5b5a4b, roughness: 0.95, metalness: 0 },
  webbing: { color: 0x3d3d35, roughness: 0.9, metalness: 0 },
  leather: { color: 0x3a2c20, roughness: 0.7, metalness: 0 },
  skin: { color: 0xb98a6c, roughness: 0.65, metalness: 0 },
  foliage: { color: 0x4f6a36, roughness: 0.9, metalness: 0 },
};

const RETICLE_KINDS = { dot: 0, holo: 1, chevron: 2, mil: 3 };

const RETICLE_VERT = /* glsl */ `
varying vec3 vView;
varying vec3 vAx;
varying vec3 vAy;
varying vec3 vAz;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  mat3 basis = mat3(modelViewMatrix);
  vView = mv.xyz;
  vAx = normalize(basis * vec3(1.0, 0.0, 0.0));
  vAy = normalize(basis * vec3(0.0, 1.0, 0.0));
  vAz = normalize(basis * vec3(0.0, 0.0, -1.0));
  gl_Position = projectionMatrix * mv;
}`;

// The pattern is drawn in ANGLE off the sight axis (milliradians), not in
// position on the glass: like a real collimated sight the dot sits on the
// point of aim wherever the eye is, and slides off the window when the eye
// leaves the eye box.
const RETICLE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
uniform float uKind;
uniform float uSize;
varying vec3 vView;
varying vec3 vAx;
varying vec3 vAy;
varying vec3 vAz;
float band(float d, float halfWidth, float aa) {
  return 1.0 - smoothstep(halfWidth - aa, halfWidth + aa, abs(d));
}
float within(float lo, float hi, float v, float aa) {
  return smoothstep(lo - aa, lo + aa, v) * (1.0 - smoothstep(hi - aa, hi + aa, v));
}
void main() {
  vec3 d = normalize(vView);
  float fz = dot(d, vAz);
  if (fz < 0.3) discard;
  vec2 th = vec2(dot(d, vAx), dot(d, vAy)) / fz * 1000.0;
  float aa = length(fwidth(th)) * 0.7 + 1e-4;
  float r = length(th);
  float m = 0.0;
  if (uKind < 0.5) {
    m = 1.0 - smoothstep(uSize - aa, uSize + aa, r);
    m += 0.16 * exp(-r * r / (uSize * uSize * 7.0));
  } else if (uKind < 1.5) {
    vec2 a = abs(th);
    float ring = band(r - uSize, 0.75, aa);
    float centre = 1.0 - smoothstep(1.1 - aa, 1.1 + aa, r);
    float tick = band(min(a.x, a.y), 0.65, aa) * within(uSize, uSize + 3.6, max(a.x, a.y), aa);
    m = max(max(ring, centre), tick);
  } else if (uKind < 2.5) {
    float y = -th.y;
    float chevron = band(abs(th.x) - y * 0.62, 0.5, aa) * within(0.0, uSize, y, aa);
    float post = band(th.x, 0.45, aa) * within(uSize * 1.6, uSize * 7.0, y, aa);
    float bars = band(th.y, 0.45, aa) * within(uSize * 1.8, uSize * 8.0, abs(th.x), aa);
    m = max(chevron, max(post, bars));
  } else {
    // A scope's own reticle: a fine cross with a centre dot, both in milliradians.
    vec2 a = abs(th);
    float arms = band(min(a.x, a.y), 0.3, aa) * within(uSize * 0.12, uSize, max(a.x, a.y), aa);
    float centre = 1.0 - smoothstep(0.75 - aa, 0.75 + aa, r);
    m = max(arms, centre);
  }
  if (m < 0.002) discard;
  gl_FragColor = vec4(uColor * (uIntensity * m), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Tileable value noise, 0..1, `period` cells across the texture. */
function tileNoise(size, period, seed) {
  const lattice = new Float32Array(period * period);
  let s = seed >>> 0;
  for (let k = 0; k < lattice.length; k++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    lattice[k] = s / 4294967296;
  }
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * period;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    const sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * period;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const sx = tx * tx * (3 - 2 * tx);
      const a = lattice[(y0 % period) * period + (x0 % period)];
      const b = lattice[(y0 % period) * period + ((x0 + 1) % period)];
      const c = lattice[((y0 + 1) % period) * period + (x0 % period)];
      const d = lattice[((y0 + 1) % period) * period + ((x0 + 1) % period)];
      out[y * size + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    }
  }
  return out;
}

/** R = fine grain (bump), G = roughness variation, both tileable; works without a DOM. */
function makeGrainTexture() {
  const size = 128;
  const blotch = tileNoise(size, 6, 11);
  const mid = tileNoise(size, 24, 23);
  const fine = tileNoise(size, 64, 37);
  const data = new Uint8Array(size * size * 4);
  for (let k = 0; k < size * size; k++) {
    const grain = fine[k] * 0.7 + mid[k] * 0.3;
    const rough = 0.8 + 0.2 * (blotch[k] * 0.6 + mid[k] * 0.4);
    data[k * 4] = Math.round(grain * 255);
    data[k * 4 + 1] = Math.round(rough * 255);
    data[k * 4 + 2] = 255;
    data[k * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** @returns the finish resolver used by every weapon model builder */
export function createFinishes() {
  let ctx = null;
  let forceLocal = false;
  /** @type {Map<string, THREE.Material>} */
  const local = new Map();
  const reported = new Set();
  let grain = null;

  /**
   * The stand-in material. It cannot draw a camo pattern: a camo (getFinish `camo`) is its mean
   * colour; a premium (metal kind) one on a light base is metallic plating.
   */
  function localFinish(id, opts) {
    const camo = camoSpec(opts?.camo);
    const key = `${id}:${opts?.tint ?? ''}:${opts?.roughness ?? ''}:${opts?.intensity ?? ''}:${camo ? camo.id : ''}`;
    let mat = local.get(key);
    if (mat) return mat;
    const f = LOCAL[id] || LOCAL.paint;
    if (!grain) grain = makeGrainTexture();
    const metal = camo?.pattern === 'metal' && Math.max((camo.palette[0] >> 16) & 255, (camo.palette[0] >> 8) & 255) > 0x60;
    mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setHex(camo ? camo.tint : opts?.tint ?? f.color),
      roughness: metal ? 0.3 : opts?.roughness ?? f.roughness,
      metalness: metal ? 1 : f.metalness,
    });
    if (f.emissive !== undefined) {
      mat.emissive.setHex(opts?.tint ?? f.emissive);
      mat.emissiveIntensity = opts?.intensity ?? 2;
    } else if (id !== 'glass_lens') {
      mat.roughnessMap = grain;
      if (f.bump) {
        mat.bumpMap = grain;
        mat.bumpScale = f.bump;
      }
    }
    mat.name = `weaponfinish:${id}`;
    local.set(key, mat);
    return mat;
  }

  /**
   * @param {string} id a finish id of CONTRACT 9.5
   * @param {{tint?: number, wear?: number, roughness?: number, intensity?: number, camo?: string}} [opts]
   *   camo: a camo id; the materials module draws its pattern, the stand-in its mean colour
   * @returns {THREE.Material}
   */
  function get(id, opts) {
    const materials = forceLocal ? null : ctx?.materials;
    if (materials && typeof materials.getFinish === 'function') {
      try {
        const mat = opts ? materials.getFinish(id, opts) : materials.getFinish(id);
        if (mat) return mat;
      } catch (err) {
        if (!reported.has(id)) {
          reported.add(id);
          ctx?.debug?.reportError?.('weaponModels', err);
        }
      }
    }
    return localFinish(id, opts);
  }

  /** Thin coated glass you can aim through: sight windows and the ocular of a 3x optic. */
  function lens() {
    let mat = local.get('lens');
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ color: 0x86a3ad, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.085, depthWrite: false });
      mat.name = 'weaponfinish:sight_glass';
      local.set('lens', mat);
    }
    return mat;
  }

  /**
   * The emissive, additive, collimated reticle material.
   * @param {'dot'|'holo'|'chevron'|'mil'} kind
   * @param {{color?: number, size?: number, intensity?: number}} [opts] size in milliradians (dot radius, ring radius, chevron height)
   */
  function reticle(kind, opts = {}) {
    const color = opts.color ?? 0xff2a14;
    const size = opts.size ?? (kind === 'dot' ? 1.7 : kind === 'holo' ? 14 : kind === 'mil' ? 9 : 5);
    const intensity = opts.intensity ?? 2.6;
    const key = `reticle:${kind}:${color}:${size}:${intensity}`;
    let mat = local.get(key);
    if (!mat) {
      mat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color().setHex(color) },
          uIntensity: { value: intensity },
          uKind: { value: RETICLE_KINDS[kind] ?? 0 },
          uSize: { value: size },
        },
        vertexShader: RETICLE_VERT,
        fragmentShader: RETICLE_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide,
      });
      mat.name = `weaponfinish:reticle_${kind}`;
      local.set(key, mat);
    }
    return mat;
  }

  return {
    setContext(context, opts = {}) {
      ctx = context;
      forceLocal = !!opts.forceLocal;
    },
    get,
    lens,
    reticle,
    dispose() {
      for (const mat of local.values()) mat.dispose();
      local.clear();
      grain?.dispose();
      grain = null;
    },
  };
}
