// Demolition legibility in the world (6.10): SITE A's beacon ring and floating letter for every
// player, and the planted bomb itself — a small case with a blinking light — where it was planted.
// A chunk of its own (entities/index.js loads it with a Demolition match). One ring, one sprite
// and three boxes: nothing that costs an HD 4000 anything when the round is not in Demolition.
// The bomb's state is the server's every tick (game.getBombState); this only draws it.

import * as THREE from 'three';
import { RENDER_ORDER } from '../../../shared/constants.js';

/**
 * The site's centre (mapDef.sites[0]), or null when the map has no site.
 * @param {any} mapDef @returns {{x:number, z:number}|null}
 */
export function siteCentre(mapDef) {
  const site = mapDef && mapDef.sites && mapDef.sites[0];
  if (!site) return null;
  return { x: (site.min[0] + site.max[0]) / 2, z: (site.min[1] + site.max[1]) / 2 };
}

/**
 * Where the planted bomb model stands, or null when the bomb is not planted.
 * @param {any} bomb @returns {{x:number, y:number, z:number}|null}
 */
export function plantedAt(bomb) {
  if (!bomb || bomb.state !== 'planted') return null;
  return { x: bomb.x, y: bomb.y, z: bomb.z };
}

function letterTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.font = '700 96px "Archivo", "Arial Narrow", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 10;
  g.strokeStyle = 'rgba(6, 8, 10, 0.9)';
  g.strokeText('A', 64, 68);
  g.fillStyle = '#c9a66b';
  g.fillText('A', 64, 68);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

/**
 * @param {any} ctx the app context (engine.scene, game)
 * @param {() => any} getMapDef the loaded world def (set by entities/index.js on WORLD_LOADED)
 */
export function createBombMarker(ctx, getMapDef) {
  const group = new THREE.Group();
  group.name = 'bomb-site';
  // The beacon ring at the site centre.
  const ringGeo = new THREE.RingGeometry(2.6, 3.0, 40);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xc9a66b, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.name = 'bomb-site-ring';
  ring.renderOrder = RENDER_ORDER.NAME_TAG;
  group.add(ring);
  // The floating letter over the site.
  const tex = typeof document !== 'undefined' ? letterTexture() : null;
  const spriteMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false, opacity: 0.95 });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.name = 'bomb-site-letter';
  sprite.renderOrder = RENDER_ORDER.NAME_TAG;
  sprite.scale.set(2.2, 2.2, 1);
  group.add(sprite);
  // The planted bomb: a case, a lid stripe and the blinking light (emissive only, no extra light).
  const bombGroup = new THREE.Group();
  bombGroup.name = 'bomb-planted';
  const caseMat = new THREE.MeshStandardMaterial({ color: 0x3a3f35, roughness: 0.7, metalness: 0.3 });
  const caseMesh = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.28, 0.4), caseMat);
  caseMesh.position.y = 0.14;
  bombGroup.add(caseMesh);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.57, 0.06, 0.42), new THREE.MeshBasicMaterial({ color: 0xc9a66b, toneMapped: false }));
  stripe.position.y = 0.3;
  bombGroup.add(stripe);
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 1, toneMapped: false });
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), lightMat);
  light.position.set(0.15, 0.36, 0);
  bombGroup.add(light);
  bombGroup.visible = false;
  group.add(bombGroup);
  group.visible = false;
  ctx.engine?.scene?.add(group);
  try {
    if (tex) ctx.engine?.renderer?.initTexture?.(tex);
    ctx.engine?.precompile?.(bombGroup);
  } catch {
    // Uploaded at first sight instead.
  }

  let shown = false;
  return {
    group,
    /** @param {number} dt seconds */
    update(dt) {
      const bomb = ctx.game?.getBombState?.() || null;
      const mapDef = getMapDef ? getMapDef() : null;
      const centre = bomb ? siteCentre(mapDef) : null;
      const showSite = !!bomb && !!centre && bomb.state !== 'defused' && bomb.state !== 'exploded';
      group.visible = showSite;
      if (!showSite) {
        shown = false;
        return;
      }
      shown = true;
      const site = mapDef.sites[0];
      const groundY = bomb.state === 'planted' ? bomb.y : siteFloorY(mapDef);
      ring.position.set(centre.x, groundY + 0.06, centre.z);
      sprite.position.set(centre.x, groundY + 4.2, centre.z);
      const at = plantedAt(bomb);
      bombGroup.visible = !!at;
      if (at) {
        bombGroup.position.set(at.x, at.y + 0.02, at.z);
        // Blink on the server's clock: a hard blink, no per-frame allocation.
        const now = ctx.game.getServerTime?.() || 0;
        lightMat.opacity = Math.floor(now / 500) % 2 === 0 ? 1 : 0.12;
      }
      void dt;
    },
    hide() {
      group.visible = false;
      bombGroup.visible = false;
      shown = false;
    },
    state: () => ({ visible: group.visible, shown, planted: bombGroup.visible }),
    dispose() {
      group.removeFromParent();
      ringGeo.dispose();
      ringMat.dispose();
      spriteMat.map?.dispose();
      spriteMat.dispose();
      caseMat.dispose();
      lightMat.dispose();
    },
  };
}

/** The site floor's height: the highest solid top under/overlapping the site rect, else 0. */
function siteFloorY(mapDef) {
  const site = mapDef.sites[0];
  let y = 0;
  for (const s of mapDef.solids || []) {
    if (s.min[0] <= site.max[0] && s.max[0] >= site.min[0] && s.min[2] <= site.max[1] && s.max[2] >= site.min[1]) {
      if (s.max[1] > y) y = s.max[1];
    }
  }
  return y;
}
