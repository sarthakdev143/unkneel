// Stronghold's hill in the world (6.11): a beacon ring and floating letter at the ACTIVE hill
// for every player, both sides, and a dimmer ring at the next hill through the relocation
// warning. A chunk of its own (entities/index.js loads it with a Stronghold match). The state
// is the server's (game.getSiteState); this only draws it.

import * as THREE from 'three';
import { RENDER_ORDER } from '../../../shared/constants.js';

const LETTERS = 'ABCD';

/**
 * Where a hill's marker stands, or null with no hill.
 * @param {any} site @returns {{x:number, z:number, letter:string, showNext:boolean, nextX:number, nextZ:number}|null}
 */
export function siteMarkerPlan(site) {
  if (!site || !Array.isArray(site.min) || !Array.isArray(site.max)) return null;
  return {
    x: (site.min[0] + site.max[0]) / 2,
    z: (site.min[1] + site.max[1]) / 2,
    letter: LETTERS[site.index] || '?',
    showNext: !!site.inRelocation && Array.isArray(site.nextMin) && Array.isArray(site.nextMax),
    nextX: (site.nextMin[0] + site.nextMax[0]) / 2,
    nextZ: (site.nextMin[1] + site.nextMax[1]) / 2,
  };
}

/** The highest solid top under/overlapping a rect, else 0 (bombMarker's site floor, per rect). */
function rectFloorY(mapDef, min, max) {
  let y = 0;
  for (const s of mapDef.solids || []) {
    if (s.min[0] <= max[0] && s.max[0] >= min[0] && s.min[2] <= max[1] && s.max[2] >= min[1]) {
      if (s.max[1] > y) y = s.max[1];
    }
  }
  return y;
}

function letterTexture(letter) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.font = '700 96px "Archivo", "Arial Narrow", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 10;
  g.strokeStyle = 'rgba(6, 8, 10, 0.9)';
  g.strokeText(letter, 64, 68);
  g.fillStyle = '#c9a66b';
  g.fillText(letter, 64, 68);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

/**
 * @param {any} ctx the app context (engine.scene, game)
 * @param {() => any} getMapDef the loaded world def (set by entities/index.js on WORLD_LOADED)
 */
export function createSiteMarker(ctx, getMapDef) {
  const group = new THREE.Group();
  group.name = 'stronghold-site';
  const ringGeo = new THREE.RingGeometry(2.6, 3.0, 40);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xc9a66b, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.name = 'stronghold-site-ring';
  ring.renderOrder = RENDER_ORDER.NAME_TAG;
  group.add(ring);
  const nextMat = new THREE.MeshBasicMaterial({ color: 0xc9a66b, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const nextRing = new THREE.Mesh(ringGeo, nextMat);
  nextRing.name = 'stronghold-site-next-ring';
  nextRing.renderOrder = RENDER_ORDER.NAME_TAG;
  nextRing.visible = false;
  group.add(nextRing);

  const texByLetter = new Map();
  const texFor = (letter) => {
    let tex = texByLetter.get(letter);
    if (!tex && typeof document !== 'undefined') {
      tex = letterTexture(letter);
      if (tex) texByLetter.set(letter, tex);
    }
    return tex || null;
  };
  const spriteMat = new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false, opacity: 0.95 });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.name = 'stronghold-site-letter';
  sprite.renderOrder = RENDER_ORDER.NAME_TAG;
  sprite.scale.set(2.2, 2.2, 1);
  group.add(sprite);
  group.visible = false;
  ctx.engine?.scene?.add(group);

  let shownLetter = '';
  return {
    group,
    update() {
      const plan = siteMarkerPlan(ctx.game?.getSiteState?.() || null);
      const mapDef = getMapDef ? getMapDef() : null;
      group.visible = !!plan && !!mapDef;
      if (!plan || !mapDef) {
        shownLetter = '';
        return;
      }
      const site = ctx.game.getSiteState();
      const y = rectFloorY(mapDef, site.min, site.max);
      const w = Math.abs(site.max[0] - site.min[0]);
      const d = Math.abs(site.max[1] - site.min[1]);
      const k = Math.max(1, Math.min(2.2, Math.min(w, d) / 5.2));
      ring.position.set(plan.x, y + 0.06, plan.z);
      ring.scale.set(k, 1, k);
      sprite.position.set(plan.x, y + 4.2, plan.z);
      if (plan.letter !== shownLetter) {
        shownLetter = plan.letter;
        const tex = texFor(plan.letter);
        spriteMat.map?.dispose();
        spriteMat.map = tex;
        spriteMat.needsUpdate = true;
        try {
          if (tex) ctx.engine?.renderer?.initTexture?.(tex);
        } catch {
          // Uploaded at first sight instead.
        }
      }
      nextRing.visible = plan.showNext;
      if (plan.showNext) {
        const ny = rectFloorY(mapDef, site.nextMin, site.nextMax);
        nextRing.position.set(plan.nextX, ny + 0.06, plan.nextZ);
        nextRing.scale.set(k, 1, k);
      }
    },
    hide() {
      group.visible = false;
      nextRing.visible = false;
      shownLetter = '';
    },
    state: () => ({ visible: group.visible, shown: shownLetter !== '', next: nextRing.visible }),
    dispose() {
      group.removeFromParent();
      ringGeo.dispose();
      ringMat.dispose();
      nextMat.dispose();
      for (const tex of texByLetter.values()) tex.dispose();
      spriteMat.dispose();
    },
  };
}
