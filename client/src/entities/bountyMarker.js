// The MOST WANTED marker (CONTRACT 6.4 "Bounty", 9.9 "Bounty marker"): one sprite in the world scene, a small
// brass diamond over the head of the bounty's holder, seen by its enemies only. A chunk of its own (index.js
// loads it with the first online match). It is not a beacon:
// - depth-tested, and shown only while the holder's head is in sight from the camera (a sight line a few times
//   a second, as a teammate's tag checks its own), fading in and out: no wall gives it away;
// - its size is its name tag's (nameTags.js: one readable angle on any screen, the lens's zoom divided out), a
//   third of a tag's height; it stands just over the helmet, and over the name when the enemy's tag shows
//   (under the crosshair), so the two never overlap;
// - a downed holder keeps it (RISE: the bounty is there to finish; its minimap ping pauses, hud/bounty.js).
// One draw call, the name tags' sprite program (warmed with them at a match's load).

import * as THREE from 'three';
import { RENDER_ORDER } from '../../../shared/constants.js';

/** The marker's height as a share of its tag's full height (the tag's letters are about a third of it). */
export const MARKER_SHARE = 0.34;
/** Where it stands over the tag's anchor, in tag heights: the helmet's top alone, or over the enemy's name. */
export const MARKER_LOW = 0.12;
export const MARKER_HIGH = 0.72;
/** The brass (the HUD's accent, --hud-accent) and its dark keyline. */
export const MARKER_FILL = '#c9a66b';
const MARKER_EDGE = 'rgba(6, 8, 10, 0.85)';
const SIZE = 64;
/** The head is checked for a wall in between once every this many frames. */
const SIGHT_EVERY = 4;
/** The head below the tag's anchor (remotePlayers.js HEAD_BELOW_TAG). */
const HEAD_BELOW = 0.28;
const FADE_IN = 12;
const FADE_OUT = 9;

function drawMarker() {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const c = SIZE / 2;
  const r = SIZE * 0.36;
  g.beginPath();
  g.moveTo(c, c - r);
  g.lineTo(c + r, c);
  g.lineTo(c, c + r);
  g.lineTo(c - r, c);
  g.closePath();
  g.lineJoin = 'round';
  g.lineWidth = 7;
  g.strokeStyle = MARKER_EDGE;
  g.stroke();
  g.fillStyle = MARKER_FILL;
  g.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

/**
 * @param {any} ctx the app context (engine.scene, engine.camera, world, game)
 * @param {{map?: THREE.Texture}} [opts] tests: the texture (without a document there is none to draw)
 */
export function createBountyMarker(ctx, opts = {}) {
  const map = opts.map || (typeof document !== 'undefined' ? drawMarker() : null);
  const material = new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, depthTest: true, fog: false, toneMapped: false, opacity: 0 });
  const sprite = new THREE.Sprite(material);
  sprite.name = 'bounty-marker';
  sprite.renderOrder = RENDER_ORDER.NAME_TAG;
  sprite.center.set(0.5, 0);
  sprite.visible = false;
  ctx.engine?.scene?.add(sprite);
  try {
    if (map) ctx.engine?.renderer?.initTexture?.(map);
  } catch {
    // uploaded at first sight instead
  }
  // Fade state in an object (a float in a closure slot is boxed on every write).
  const st = { shown: 0, lift: 0, holder: 0, frame: 0, sightAt: 0, inSight: false };

  function hide() {
    st.shown = 0;
    st.sightAt = 0;
    sprite.visible = false;
    material.opacity = 0;
  }

  return {
    sprite,
    /**
     * @param {number} dt
     * @param {{placedTag: (id: number) => any}} players remotePlayers.js
     * @param {number} holder the bounty's holder (game.getMostWanted), 0 = nobody
     */
    update(dt, players, holder) {
      st.frame++;
      if (holder !== st.holder) {
        st.holder = holder;
        hide();
      }
      const tag = holder ? players.placedTag(holder) : null;
      // Enemies only (a teammate's tag is the friendly one), drawn this frame, its tag over the helmet.
      if (!tag || tag.friendly || !map) {
        if (st.shown > 0) hide();
        return;
      }
      const cam = ctx.engine?.camera?.position;
      const world = ctx.world;
      if (cam && world && (st.sightAt === 0 || st.frame - st.sightAt >= SIGHT_EVERY)) {
        st.sightAt = st.frame;
        st.inSight = world.sightLine(cam.x, cam.y, cam.z, tag.x, tag.y - HEAD_BELOW, tag.z);
      }
      const want = st.inSight ? 1 : 0;
      const rate = dt * (want > st.shown ? FADE_IN : FADE_OUT);
      st.shown += (want - st.shown) * (rate > 1 ? 1 : rate);
      // Over the name while the enemy's tag shows (its sprite's own fade), else just over the helmet.
      const named = tag.sprite.visible ? tag.sprite.material.opacity : 0;
      const k = dt * 14;
      st.lift += (named - st.lift) * (k > 1 ? 1 : k);
      if (st.shown < 0.02) {
        sprite.visible = false;
        return;
      }
      tag.measure();
      const h = tag.wh * MARKER_SHARE;
      sprite.visible = true;
      sprite.scale.set(h, h, 1);
      sprite.position.set(tag.x, tag.wy + tag.wh * (MARKER_LOW + (MARKER_HIGH - MARKER_LOW) * st.lift), tag.z);
      material.opacity = st.shown;
    },
    hide,
    /** Dev and checks: what it shows now. */
    state: () => ({ holder: st.holder, shown: st.shown, inSight: st.inSight, visible: sprite.visible }),
    dispose() {
      sprite.removeFromParent();
      material.dispose();
      map?.dispose();
    },
  };
}
