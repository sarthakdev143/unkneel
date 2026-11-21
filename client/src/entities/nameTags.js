// Name tags (CONTRACT 9.9): one sprite per soldier in the world scene.
// Teammates always carry theirs (name over a small friendly-blue marker, drawn
// through walls, fading with distance); an enemy's shows only while it is the
// crosshair target, depth-tested. Text is rasterised once per name.

import * as THREE from 'three';
import { RENDER_ORDER } from '../../../shared/constants.js';

const FRIENDLY = '#4fa8ff'; // --bl-color-friendly
const HOSTILE = '#ff5a4e'; // --bl-color-hostile
const W = 512;
const H = 128;
/** The letters' size in the canvas: the tag's text is this share of its height (about a third in capitals). */
const TEXT_PX = 56;
export const TAG_TEXT_SHARE = TEXT_PX / H;
/** Angular height of a tag (radians) between the near and far clamps, until its owner sets `angle` (shared/hudSize nameTagAngle). */
const ANGULAR = 0.03;
const NEAR = 3.5;
const FAR = 55;
const FADE_FROM = 22;
const FADE_TO = 75;
const ENEMY_LINGER = 0.4;

/**
 * Fit `text` into `max` pixels by shrinking the font, then by trimming. The face is Archivo in the
 * item role (600, condensed: the width is a keyword, a canvas ignores a percentage); main.js has
 * waited for it, so the tag never bakes a fallback.
 */
function fit(g, text, max, size) {
  let px = size;
  g.font = `600 condensed ${px}px "Archivo", "Arial Narrow", sans-serif`;
  while (g.measureText(text).width > max && px > size * 0.7) {
    px -= 2;
    g.font = `600 condensed ${px}px "Archivo", "Arial Narrow", sans-serif`;
  }
  let out = text;
  while (g.measureText(out).width > max && out.length > 4) out = `${out.slice(0, -2).trimEnd()}.`;
  return out;
}

function drawTag(name, friendly) {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.clearRect(0, 0, W, H);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if ('letterSpacing' in g) g.letterSpacing = '4px';
  const text = fit(g, name.toUpperCase(), W - 36, TEXT_PX);
  const y = friendly ? 46 : 64;
  // A soft dark plate under the letters keeps them legible on sky and sand alike.
  g.shadowColor = 'rgba(4, 6, 8, 0.9)';
  g.shadowBlur = 10;
  g.lineJoin = 'round';
  g.lineWidth = 7;
  g.strokeStyle = 'rgba(6, 8, 10, 0.82)';
  g.strokeText(text, W / 2, y);
  g.shadowBlur = 0;
  g.fillStyle = friendly ? '#dcecf9' : HOSTILE;
  g.fillText(text, W / 2, y);
  if (friendly) {
    // The marker: a small blue chevron pointing at the head.
    g.beginPath();
    g.moveTo(W / 2 - 16, 86);
    g.lineTo(W / 2 + 16, 86);
    g.lineTo(W / 2, 108);
    g.closePath();
    g.lineWidth = 5;
    g.strokeStyle = 'rgba(6, 8, 10, 0.8)';
    g.stroke();
    g.fillStyle = FRIENDLY;
    g.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  return texture;
}

export function createNameTags() {
  /** @type {Map<string, THREE.Texture>} */
  const textures = new Map();
  const canDraw = typeof document !== 'undefined';

  function texture(name, friendly) {
    const key = `${friendly ? 'f' : 'h'}:${name}`;
    let t = textures.get(key);
    if (t === undefined) {
      t = canDraw ? drawTag(name, friendly) : null;
      textures.set(key, t);
    }
    return t;
  }

  /** A tag for one soldier; `set()` picks the text, `update()` places it each frame. */
  function create() {
    const material = new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false, opacity: 0 });
    const sprite = new THREE.Sprite(material);
    sprite.name = 'name-tag';
    sprite.renderOrder = RENDER_ORDER.NAME_TAG;
    sprite.visible = false;
    sprite.center.set(0.5, 0);
    let name = '';
    let friendly = true;
    let assigned = false;
    // Fade state lives in an object, not in closure variables: a float written to a closure slot
    // is boxed on every write, a float in an object field is updated in place.
    const fade = { shown: 0.5, linger: 0.5 };
    fade.shown = 0;
    fade.linger = 0;
    return {
      sprite,
      /**
       * World position of the top of the head and metres from the camera: written by the owner before
       * update() (as fields, because float arguments to a function that is not inlined are boxed).
       */
      x: 0,
      y: 0,
      z: 0,
      dist: 0,
      /**
       * How much the picture the tag is seen in is magnified (a raised scope lens: the lens FOV against
       * the world's, by how far it is up; 1 otherwise). The tag's angular size is divided by it, so in
       * an 8x lens a tag is its usual size, not eight times over the soldier it names.
       */
      zoom: 1,
      /**
       * The angle the tag spans (radians) between the near and far clamps: set each frame by its owner
       * from the view's height, the camera's FOV and the HUD size (nameTagAngle), so the tag is the same
       * readable size on any screen and grows with the HUD; ANGULAR until then.
       */
      angle: ANGULAR,
      /** @param {string} nextName @param {boolean} nextFriendly */
      set(nextName, nextFriendly) {
        if (assigned && nextName === name && nextFriendly === friendly) return;
        assigned = true;
        name = nextName;
        friendly = nextFriendly;
        material.map = name ? texture(name, friendly) : null;
        material.depthTest = !friendly;
        material.needsUpdate = true;
        // A new identity never inherits the previous one's visibility.
        fade.shown = 0;
        fade.linger = 0;
      },
      /**
       * @param {number} dt
       * @param {boolean} targeted this soldier is under the local crosshair
       * @param {boolean} alive
       */
      update(dt, targeted, alive) {
        const dist = this.dist;
        if (!material.map || !alive) {
          fade.shown = 0;
          fade.linger = 0;
          sprite.visible = false;
          return;
        }
        let want = 1;
        if (friendly) {
          const far = (dist - FADE_FROM) / (FADE_TO - FADE_FROM);
          want = 1 - 0.6 * (far < 0 ? 0 : far > 1 ? 1 : far);
        } else {
          const left = fade.linger - dt;
          fade.linger = targeted ? ENEMY_LINGER : left > 0 ? left : 0;
          want = fade.linger > 0 ? 1 : 0;
        }
        const rate = dt * (want > fade.shown ? 14 : 9);
        const shown = fade.shown + (want - fade.shown) * (rate > 1 ? 1 : rate);
        fade.shown = shown;
        if (shown < 0.02) {
          sprite.visible = false;
          return;
        }
        const d = dist > FAR ? FAR : dist < NEAR ? NEAR : dist;
        const h = (this.angle * d) / (this.zoom > 1 ? this.zoom : 1);
        sprite.visible = true;
        sprite.scale.x = (h * W) / H;
        sprite.scale.y = h;
        sprite.position.x = this.x;
        sprite.position.y = this.y + 0.1 + d * 0.004;
        sprite.position.z = this.z;
        material.opacity = shown;
      },
      hide() {
        fade.shown = 0;
        fade.linger = 0;
        sprite.visible = false;
      },
      dispose() {
        sprite.removeFromParent();
        material.dispose();
      },
    };
  }

  return {
    create,
    dispose() {
      for (const t of textures.values()) t?.dispose();
      textures.clear();
    },
  };
}
