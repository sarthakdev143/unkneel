// The MOST WANTED marker (CONTRACT 6.4 "Bounty", 9.9 "Bounty marker"): one sprite in the world scene, a small
// brass diamond over the head of the bounty's holder, seen by its enemies only. A chunk of its own (index.js
// loads it with the first online match). It is not a beacon:
// - depth-tested, and shown only while the holder's head is in sight from the camera (a sight line a few times
//   a second, as a teammate's tag checks its own, and the one smoke test the crosshair and the bots use), fading
//   in and out: no wall and no smoke cloud gives it away;
// - its size follows its name tag's (nameTags.js: one readable angle on any screen, the lens's zoom divided out),
//   MARKER_SHARE of a tag's height (a diamond about 14 px tall at 1280 x 720: the first stills' third of a tag
//   was a 7 px dot nobody would read); it sits just on the helmet, and over the name when the enemy's tag shows
//   (under the crosshair), so the two never overlap;
// - a downed holder keeps it (RISE: the bounty is there to finish; its minimap ping pauses, hud/bounty.js).
// One draw call, the name tags' sprite program (warmed with them at a match's load).

import * as THREE from 'three';
import { RENDER_ORDER } from '../../../shared/constants.js';
import { segmentBlockedBySmoke } from '../../../shared/ballistics.js';

/** The marker's height as a share of its tag's full height (the diamond is about 0.74 of the sprite). */
export const MARKER_SHARE = 0.6;
/**
 * Alone its foot stands this far (metres) from the tag's `y`, which is about 16 cm over the helmet (remotePlayers.js:
 * the head's centre 28 cm under it): so the diamond sits a few pixels over the helmet (the stills: +4 cm floated 18 px)...
 */
export const MARKER_GAP = -0.1;
/** ...and over the enemy's name while it shows: this share of a tag's height over the tag's anchor (the letters' top). */
export const MARKER_HIGH = 0.72;
/** The brass (the HUD's accent, --hud-accent), its dark keyline (light ground) and a light inner edge (dark ground). */
export const MARKER_FILL = '#c9a66b';
const MARKER_EDGE = 'rgba(6, 8, 10, 0.9)';
const MARKER_LIGHT = 'rgba(255, 240, 214, 0.55)';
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
  g.lineWidth = 8;
  g.strokeStyle = MARKER_EDGE;
  g.stroke();
  g.fillStyle = MARKER_FILL;
  g.fill();
  // A thin light edge just inside the keyline: on a dark wall the brass still has a rim.
  const k = r - 5;
  g.beginPath();
  g.moveTo(c, c - k);
  g.lineTo(c + k, c);
  g.lineTo(c, c + k);
  g.lineTo(c - k, c);
  g.closePath();
  g.lineWidth = 2;
  g.strokeStyle = MARKER_LIGHT;
  g.stroke();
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
        const hy = tag.y - HEAD_BELOW;
        const smokes = ctx.game?.getSmokes?.();
        st.inSight = world.sightLine(cam.x, cam.y, cam.z, tag.x, hy, tag.z) &&
          !(smokes && smokes.length > 0 && segmentBlockedBySmoke(cam.x, cam.y, cam.z, tag.x, hy, tag.z, smokes, ctx.game.getServerTime?.() || 0));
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
      const low = tag.y + MARKER_GAP;
      const high = tag.wy + tag.wh * MARKER_HIGH;
      sprite.position.set(tag.x, low + (high - low) * st.lift, tag.z);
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
