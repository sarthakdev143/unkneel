// Stronghold's hill in the world (6.11): a beacon ring and floating letter at the ACTIVE hill
// for every player, both sides, and a dimmer ring at the next hill through the relocation
// warning. A chunk of its own (entities/index.js loads it with a Stronghold match). The state
// is the server's (game.getSiteState); this only draws it.

import * as THREE from 'three';
import { RENDER_ORDER } from '../../../shared/constants.js';
import { siteFloor, letterTexture } from './siteBeacon.js';

const LETTERS = 'ABCD';

/**
 * Where a hill's marker stands, or null with no hill.
 * @param {any} site @returns {{x:number, z:number, letter:string, showNext:boolean, nextX:number, nextZ:number}|null}
 */
export function siteMarkerPlan(site) {
  if (!site || !Array.isArray(site.min) || !Array.isArray(site.max)) return null;
  const showNext = !!site.inRelocation && Array.isArray(site.nextMin) && Array.isArray(site.nextMax);
  return {
    x: (site.min[0] + site.max[0]) / 2,
    z: (site.min[1] + site.max[1]) / 2,
    letter: LETTERS[site.index] || '?',
    showNext,
    nextX: showNext ? (site.nextMin[0] + site.nextMax[0]) / 2 : 0,
    nextZ: showNext ? (site.nextMin[1] + site.nextMax[1]) / 2 : 0,
  };
}

function ringScale(min, max) {
  const span = Math.min(Math.abs(max[0] - min[0]), Math.abs(max[1] - min[1]));
  return Math.max(1, Math.min(2.2, span / 5.2));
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

  // Keep the mapped sprite shader from warmup through every rotation.
  const textures = Array.from(LETTERS, (letter) => letterTexture(letter, ctx.engine?.renderer));
  const spriteMat = new THREE.SpriteMaterial({ map: textures[0], transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false, opacity: 0.95 });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.name = 'stronghold-site-letter';
  sprite.renderOrder = RENDER_ORDER.NAME_TAG;
  sprite.scale.set(2.2, 2.2, 1);
  sprite.visible = false;
  group.add(sprite);
  group.visible = false;
  ctx.engine?.scene?.add(group);

  ctx.engine?.precompile?.(group);
  let shownLetter = '';
  return {
    group,
    update() {
      const site = ctx.game?.getSiteState?.();
      const plan = siteMarkerPlan(site);
      const mapDef = getMapDef ? getMapDef() : null;
      group.visible = !!plan && !!mapDef;
      if (!plan || !mapDef) {
        shownLetter = '';
        return;
      }
      const y = siteFloor(mapDef, plan.x, plan.z);
      const k = ringScale(site.min, site.max);
      ring.position.set(plan.x, y + 0.06, plan.z);
      ring.scale.set(k, 1, k);
      sprite.position.set(plan.x, y + 4.2, plan.z);
      if (plan.letter !== shownLetter) {
        shownLetter = plan.letter;
        spriteMat.map = textures[site.index] || null;
        sprite.visible = !!spriteMat.map;
      }
      nextRing.visible = plan.showNext;
      if (plan.showNext) {
        const ny = siteFloor(mapDef, plan.nextX, plan.nextZ);
        const scale = ringScale(site.nextMin, site.nextMax);
        nextRing.position.set(plan.nextX, ny + 0.06, plan.nextZ);
        nextRing.scale.set(scale, 1, scale);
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
      for (const tex of textures) tex?.dispose();
      spriteMat.dispose();
    },
  };
}
