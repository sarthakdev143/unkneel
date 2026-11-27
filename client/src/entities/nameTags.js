// Name tags (CONTRACT 9.9): one sprite per soldier in the world scene.
// Teammates always carry theirs (name over a small friendly-blue marker, drawn
// through walls, fading with distance); an enemy's shows only while it is the
// crosshair target, depth-tested. Text is rasterised once per name.
// On screen (polish 2, tagLayout.js): a teammate out of sight is named smaller and fainter, gone
// beyond OCCLUDED_FADE_TO; the manager hides a tag that would overlap a nearer one (`hidden`) and
// fades one near the crosshair (`clear`).

import * as THREE from 'three';
import { RENDER_ORDER } from '../../../shared/constants.js';
import { OCCLUDED_SCALE } from './tagLayout.js';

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
/** A teammate out of sight: its tag at most this opaque... */
export const OCCLUDED_ALPHA = 0.55;
/** ...fading out from this many metres to this many (a wall between: the minimap places the far ones). */
export const OCCLUDED_FADE_FROM = 25;
export const OCCLUDED_FADE_TO = 55;
/** The letters' share of the canvas width when nothing measured them (no DOM). */
const TEXT_SHARE_DEFAULT = 0.6;
/** Training (polish 5): a practice tag keeps its on-screen size down to this distance, never growing near. */
export const PRACTICE_NEAR = 0.5;
/**
 * The tags' looks: the letters (px of the 128 px canvas), their tracking (px), fill and dark edge (px). A
 * practice tag (Training) is the HUD's small tracked caps in a muted grey with a thin edge, whatever its side.
 */
export const TAG_STYLES = Object.freeze({
  friendly: Object.freeze({ textPx: TEXT_PX, track: 4, fill: '#dcecf9', edge: 7 }),
  hostile: Object.freeze({ textPx: TEXT_PX, track: 4, fill: HOSTILE, edge: 7 }),
  practice: Object.freeze({ textPx: 44, track: 6, fill: '#c9c6c0', edge: 4 }),
});

/** The world height of a tag at full size: its angle over its distance held to near..FAR, out of a lens's zoom. */
function worldHeight(angle, dist, zoom, near = NEAR) {
  const d = dist > FAR ? FAR : dist < near ? near : dist;
  return (angle * d) / (zoom > 1 ? zoom : 1);
}
/** How much of a teammate's tag shows for its distance and how far out of sight it is (0..1), before the layout. */
function friendlyWant(dist, occl) {
  const far = (dist - FADE_FROM) / (FADE_TO - FADE_FROM);
  let want = 1 - 0.6 * (far < 0 ? 0 : far > 1 ? 1 : far);
  if (occl > 0) {
    const f = (dist - OCCLUDED_FADE_FROM) / (OCCLUDED_FADE_TO - OCCLUDED_FADE_FROM);
    want *= 1 - occl + occl * OCCLUDED_ALPHA * (1 - (f < 0 ? 0 : f > 1 ? 1 : f));
  }
  return want;
}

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

function drawTag(name, friendly, practice = false) {
  const style = practice ? TAG_STYLES.practice : friendly ? TAG_STYLES.friendly : TAG_STYLES.hostile;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.clearRect(0, 0, W, H);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if ('letterSpacing' in g) g.letterSpacing = `${style.track}px`;
  const text = fit(g, name.toUpperCase(), W - 36, style.textPx);
  const textW = g.measureText(text).width;
  const y = friendly && !practice ? 46 : 64;
  // A soft dark plate under the letters keeps them legible on sky and sand alike.
  g.shadowColor = 'rgba(4, 6, 8, 0.9)';
  g.shadowBlur = practice ? 4 : 10;
  g.lineJoin = 'round';
  g.lineWidth = style.edge;
  g.strokeStyle = 'rgba(6, 8, 10, 0.82)';
  g.strokeText(text, W / 2, y);
  g.shadowBlur = 0;
  g.fillStyle = style.fill;
  g.fillText(text, W / 2, y);
  if (friendly && !practice) {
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
  // The letters' share of the width (the stroke and the marker's 32 px included): the layout's box.
  texture.userData.textShare = Math.min(1, Math.max(textW + 14, friendly ? 40 : 0) / W);
  return texture;
}

/** @param {{practice?: boolean}} [opts] practice: Training's tags (small, calm, never growing near) */
export function createNameTags(opts = {}) {
  let practice = !!opts.practice;
  let near = practice ? PRACTICE_NEAR : NEAR;
  /** @type {Map<string, THREE.Texture>} */
  const textures = new Map();
  const canDraw = typeof document !== 'undefined';

  function texture(name, friendly) {
    const key = `${friendly ? 'f' : 'h'}:${name}`;
    let t = textures.get(key);
    if (t === undefined) {
      t = canDraw ? drawTag(name, friendly, practice) : null;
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
      /** A teammate's tag (read by the layout). */
      friendly: true,
      /** How far out of sight its soldier is, 0 (seen) to 1 (behind a wall): set by the manager, smoothed. */
      occl: 0,
      /** The crosshair's fade (tagLayout.js): 1 away from it, 0 over it. */
      clear: 1,
      /** It would overlap a nearer tag (tagLayout.js): not drawn. */
      hidden: false,
      /** World height of the anchor (the sprite's bottom) and of the tag at full size: measure(). */
      wy: 0,
      wh: 0,
      // The layout's fields (tagLayout.js), here so every tag has the same shape from the start.
      sx: 0,
      sy: 0,
      depth: 0,
      hpx: 0,
      textW: TEXT_SHARE_DEFAULT,
      onScreen: false,
      lensed: false,
      x0: 0,
      x1: 0,
      y0: 0,
      y1: 0,
      /** Where the sprite will stand and how tall, from x, y, z, dist, angle and zoom. */
      measure() {
        const d = this.dist > FAR ? FAR : this.dist < near ? near : this.dist;
        this.wy = this.y + 0.1 + d * 0.004;
        this.wh = worldHeight(this.angle, this.dist, this.zoom, near);
        this.textW = material.map?.userData?.textShare || TEXT_SHARE_DEFAULT;
      },
      /**
       * How much of it would show before the layout: a teammate's by distance and sight, an enemy's 1
       * while it is (or was a moment ago) under the crosshair. 0 takes it out of the layout.
       * @param {boolean} targeted
       */
      visibility(targeted) {
        if (!material.map) return 0;
        if (friendly) return friendlyWant(this.dist, this.occl);
        return targeted || fade.linger > 0 ? 1 : 0;
      },
      /** @param {string} nextName @param {boolean} nextFriendly */
      set(nextName, nextFriendly) {
        if (assigned && nextName === name && nextFriendly === friendly) return;
        assigned = true;
        name = nextName;
        friendly = nextFriendly;
        this.friendly = nextFriendly;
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
          // Faded by distance and by a wall between; by the crosshair (clear) and by a nearer tag (hidden).
          want = friendlyWant(dist, this.occl) * this.clear;
        } else {
          const left = fade.linger - dt;
          fade.linger = targeted ? ENEMY_LINGER : left > 0 ? left : 0;
          want = fade.linger > 0 ? 1 : 0;
        }
        if (this.hidden) want = 0;
        const rate = dt * (want > fade.shown ? 14 : 9);
        const shown = fade.shown + (want - fade.shown) * (rate > 1 ? 1 : rate);
        fade.shown = shown;
        if (shown < 0.02) {
          sprite.visible = false;
          return;
        }
        this.measure();
        // Out of sight: smaller as well as fainter.
        const h = this.wh * (1 - (1 - OCCLUDED_SCALE) * this.occl);
        sprite.visible = true;
        sprite.scale.x = (h * W) / H;
        sprite.scale.y = h;
        sprite.position.x = this.x;
        sprite.position.y = this.wy;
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

  function dispose() {
    for (const t of textures.values()) t?.dispose();
    textures.clear();
  }

  return {
    create,
    /** Training or not (a match's start, after its soldiers are cleared): the other style's drawn tags go. */
    setPractice(on) {
      if (!!on === practice) return;
      practice = !!on;
      near = practice ? PRACTICE_NEAR : NEAR;
      dispose();
    },
    dispose,
  };
}
