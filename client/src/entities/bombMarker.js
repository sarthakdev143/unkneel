// Demolition legibility in the world (6.10): SITE A's beacon ring and floating letter for every
// player, and the planted bomb itself — a small case with a blinking light — where it was planted.
// A chunk of its own (entities/index.js loads it with a Demolition match). One ring, one sprite
// and three boxes: nothing that costs an HD 4000 anything when the round is not in Demolition.
// The bomb's state is the server's every tick (game.getBombState); this only draws it.

import * as THREE from 'three';
import { RENDER_ORDER } from '../../../shared/constants.js';
import { siteFloor, letterTexture } from './siteBeacon.js';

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
  const tex = letterTexture('A', ctx.engine?.renderer);
  const spriteMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false, opacity: 0.95 });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.name = 'bomb-site-letter';
  sprite.renderOrder = RENDER_ORDER.NAME_TAG;
  sprite.scale.set(2.2, 2.2, 1);
  sprite.visible = !!tex;
  group.add(sprite);
  // The planted spike/bomb: Valorant-inspired tactical core with unfolding stabilizers, rotating energy ring and accelerating beacon.
  const bombGroup = new THREE.Group();
  bombGroup.name = 'bomb-planted';
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.45, metalness: 0.72 });
  const accentMat = new THREE.MeshBasicMaterial({ color: 0xc9a66b, toneMapped: false });
  const coreMat = new THREE.MeshBasicMaterial({ color: 0x5cc8ff, transparent: true, opacity: 0.9, toneMapped: false });
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 1, toneMapped: false });

  const baseMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, 0.08, 12), bodyMat);
  baseMesh.position.y = 0.04;
  bombGroup.add(baseMesh);

  const coreSpire = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 0.46, 10), bodyMat);
  coreSpire.position.y = 0.31;
  bombGroup.add(coreSpire);

  const energyRing = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.022, 8, 20), coreMat);
  energyRing.rotation.x = Math.PI / 2;
  energyRing.position.y = 0.28;
  bombGroup.add(energyRing);

  const finGeo = new THREE.BoxGeometry(0.05, 0.26, 0.14);
  const fins = [];
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    const fin = new THREE.Mesh(finGeo, bodyMat);
    fin.position.set(Math.cos(a) * 0.19, 0.18, Math.sin(a) * 0.19);
    fin.rotation.y = -a;
    fin.rotation.z = -0.22;
    bombGroup.add(fin);
    fins.push(fin);
  }

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 12), accentMat);
  collar.position.y = 0.48;
  bombGroup.add(collar);

  const light = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), lightMat);
  light.position.set(0, 0.57, 0);
  bombGroup.add(light);
  bombGroup.visible = false;
  group.add(bombGroup);
  group.visible = false;
  ctx.engine?.scene?.add(group);
  ctx.engine?.precompile?.(group);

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
      const groundY = siteFloor(mapDef, centre.x, centre.z);
      ring.position.set(centre.x, groundY + 0.06, centre.z);
      sprite.position.set(centre.x, groundY + 4.2, centre.z);
      const at = plantedAt(bomb);
      bombGroup.visible = !!at;
      if (at) {
        bombGroup.position.set(at.x, at.y + 0.02, at.z);
        // Accelerate pulse as detonation nears (2 Hz normal -> 6 Hz last 10s -> 12 Hz last 3s).
        const now = ctx.game.getServerTime?.() || 0;
        const leftMs = bomb.endsAt > 0 ? Math.max(0, bomb.endsAt - now) : 40000;
        const period = leftMs <= 3000 ? 85 : leftMs <= 10000 ? 170 : 500;
        const on = Math.floor(now / period) % 2 === 0;
        lightMat.opacity = on ? 1 : 0.14;
        coreMat.opacity = bomb.defuseBy ? 1 : (on ? 0.92 : 0.45);
        energyRing.rotation.z += (dt || 0.016) * (leftMs <= 10000 ? 4.2 : 1.8);
      }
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
      finGeo.dispose();
      bodyMat.dispose();
      accentMat.dispose();
      coreMat.dispose();
      lightMat.dispose();
      for (const mesh of [baseMesh, coreSpire, energyRing, collar, light]) {
        mesh.geometry.dispose();
      }
    },
  };
}
