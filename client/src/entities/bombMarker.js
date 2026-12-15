// Demolition legibility in the world (6.10): the assigned site's beacon ring and floating letter
// (A in rounds 1-2, B in 3-4, Tier 2.1) for every player, and the planted bomb itself — a small
// case with a blinking light — where it was planted.
// A chunk of its own (entities/index.js loads it with a Demolition match). One ring, one sprite
// and three boxes: nothing that costs an HD 4000 anything when the round is not in Demolition.
// The bomb's state is the server's every tick (game.getBombState); this only draws it.

import * as THREE from 'three';
import { RENDER_ORDER, demolitionSite, demolitionSiteIndex } from '../../../shared/constants.js';
import { siteFloor, letterTexture } from './siteBeacon.js';

/**
 * The assigned site's centre for a round (6.10 Tier 2.1), or null when the map has no site.
 * @param {any} mapDef @param {number} [round] the round in play (defaults to site A)
 * @returns {{x:number, z:number}|null}
 */
export function siteCentre(mapDef, round) {
  const site = demolitionSite(mapDef, round || 1);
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
  // Site A plant-zone corner pylons so the plantable perimeter is unmistakable.
  const sitePylonGeo = new THREE.CylinderGeometry(0.05, 0.08, 1.15, 8);
  const sitePylonMat = new THREE.MeshBasicMaterial({ color: 0xc9a66b, transparent: true, opacity: 0.65, depthWrite: false, toneMapped: false });
  const sitePylons = Array.from({ length: 4 }, (_, i) => {
    const p = new THREE.Mesh(sitePylonGeo, sitePylonMat);
    p.name = `bomb-site-pylon-${i}`;
    p.renderOrder = RENDER_ORDER.NAME_TAG;
    group.add(p);
    return p;
  });
  const siteWallGeo = new THREE.PlaneGeometry(1, 0.48);
  const siteWallMat = new THREE.MeshBasicMaterial({ color: 0xc9a66b, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const siteWalls = Array.from({ length: 4 }, (_, i) => {
    const w = new THREE.Mesh(siteWallGeo, siteWallMat);
    w.name = `bomb-site-wall-${i}`;
    w.renderOrder = RENDER_ORDER.NAME_TAG;
    group.add(w);
    return w;
  });
  // The floating letter over the site: both letters are made once, swapped by assigned round.
  const texA = letterTexture('A', ctx.engine?.renderer);
  const texB = letterTexture('B', ctx.engine?.renderer);
  const spriteMat = new THREE.SpriteMaterial({ map: texA, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false, opacity: 0.95 });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.name = 'bomb-site-letter';
  sprite.renderOrder = RENDER_ORDER.NAME_TAG;
  sprite.scale.set(2.2, 2.2, 1);
  sprite.visible = !!texA;
  group.add(sprite);
  let letterIdx = 0;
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

  // Valorant-style Spike detonation shockwave (dome + energy pillar + ground sweep).
  const blastGroup = new THREE.Group();
  blastGroup.name = 'bomb-blast';
  const blastDomeGeo = new THREE.SphereGeometry(1, 20, 14);
  const blastDomeMat = new THREE.MeshBasicMaterial({ color: 0x7ad7ff, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const blastDome = new THREE.Mesh(blastDomeGeo, blastDomeMat);
  blastDome.renderOrder = RENDER_ORDER.NAME_TAG;
  blastGroup.add(blastDome);

  const blastPillarGeo = new THREE.CylinderGeometry(0.5, 1.8, 20, 14, 1, true);
  const blastPillarMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const blastPillar = new THREE.Mesh(blastPillarGeo, blastPillarMat);
  blastPillar.position.y = 10;
  blastPillar.renderOrder = RENDER_ORDER.NAME_TAG;
  blastGroup.add(blastPillar);

  const blastRingGeo = new THREE.RingGeometry(0.78, 1.0, 32);
  blastRingGeo.rotateX(-Math.PI / 2);
  const blastRingMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const blastRing = new THREE.Mesh(blastRingGeo, blastRingMat);
  blastRing.position.y = 0.08;
  blastRing.renderOrder = RENDER_ORDER.NAME_TAG;
  blastGroup.add(blastRing);

  blastGroup.visible = false;
  group.add(blastGroup);

  group.visible = false;
  ctx.engine?.scene?.add(group);
  ctx.engine?.precompile?.(group);

  let shown = false;
  let blastT = -1;
  let lastDefuseMs = -1;
  let lastSparkAt = 0;
  return {
    group,
    /** @param {number} dt seconds */
    update(dt) {
      const bomb = ctx.game?.getBombState?.() || null;
      const mapDef = getMapDef ? getMapDef() : null;
      const round = ctx.game?.getRound?.() || 1;
      const centre = bomb ? siteCentre(mapDef, round) : null;
      const exploded = !!bomb && bomb.state === 'exploded';
      const showSite = !!bomb && !!centre && bomb.state !== 'defused' && !exploded;

      if (exploded) {
        if (blastT < 0) blastT = 0;
        else blastT += dt || 0.016;
        const activeBlast = blastT < 1.8;
        group.visible = activeBlast;
        ring.visible = false;
        sprite.visible = false;
        bombGroup.visible = false;
        for (const p of sitePylons) p.visible = false;
        for (const w of siteWalls) w.visible = false;
        blastGroup.visible = activeBlast;
        if (activeBlast) {
          const bx = bomb.x ?? centre?.x ?? 0;
          const by = bomb.y ?? (centre ? siteFloor(mapDef, centre.x, centre.z) : 0);
          const bz = bomb.z ?? centre?.z ?? 0;
          blastGroup.position.set(bx, by, bz);
          const p = Math.min(1, blastT / 1.8);
          const ease = 1 - Math.pow(1 - p, 3);
          const radius = 0.6 + ease * 19;
          blastDome.scale.set(radius, radius, radius);
          blastRing.scale.set(radius * 1.15, 1, radius * 1.15);
          blastPillar.scale.set(0.6 + ease * 2.2, 1, 0.6 + ease * 2.2);
          const fade = Math.max(0, 1 - p);
          blastDomeMat.opacity = 0.72 * fade;
          blastPillarMat.opacity = 0.85 * fade;
          blastRingMat.opacity = 0.9 * fade;
        }
        shown = false;
        return;
      }

      blastT = -1;
      blastGroup.visible = false;
      group.visible = showSite;
      if (!showSite) {
        shown = false;
        return;
      }
      shown = true;
      ring.visible = true;
      const idx = demolitionSiteIndex(round, mapDef?.sites?.length || 0);
      if (idx !== letterIdx) {
        letterIdx = idx;
        spriteMat.map = idx === 1 ? texB : texA;
        spriteMat.needsUpdate = true;
      }
      sprite.visible = !!spriteMat.map;
      const groundY = siteFloor(mapDef, centre.x, centre.z);
      ring.position.set(centre.x, groundY + 0.06, centre.z);
      sprite.position.set(centre.x, groundY + 4.2, centre.z);
      const site = demolitionSite(mapDef, round);
      if (site && Array.isArray(site.min) && Array.isArray(site.max)) {
        const x0 = Math.min(site.min[0], site.max[0]);
        const x1 = Math.max(site.min[0], site.max[0]);
        const z0 = Math.min(site.min[1], site.max[1]);
        const z1 = Math.max(site.min[1], site.max[1]);
        sitePylons[0].position.set(x0, groundY + 0.58, z0);
        sitePylons[1].position.set(x1, groundY + 0.58, z0);
        sitePylons[2].position.set(x1, groundY + 0.58, z1);
        sitePylons[3].position.set(x0, groundY + 0.58, z1);
        for (const p of sitePylons) p.visible = true;
        const sx = Math.max(0.5, x1 - x0);
        const sz = Math.max(0.5, z1 - z0);
        siteWalls[0].position.set(centre.x, groundY + 0.24, z0); siteWalls[0].rotation.y = 0; siteWalls[0].scale.set(sx, 1, 1);
        siteWalls[1].position.set(centre.x, groundY + 0.24, z1); siteWalls[1].rotation.y = 0; siteWalls[1].scale.set(sx, 1, 1);
        siteWalls[2].position.set(x0, groundY + 0.24, centre.z); siteWalls[2].rotation.y = Math.PI / 2; siteWalls[2].scale.set(sz, 1, 1);
        siteWalls[3].position.set(x1, groundY + 0.24, centre.z); siteWalls[3].rotation.y = Math.PI / 2; siteWalls[3].scale.set(sz, 1, 1);
        for (const w of siteWalls) w.visible = true;
      } else {
        for (const p of sitePylons) p.visible = false;
        for (const w of siteWalls) w.visible = false;
      }
      let at = plantedAt(bomb);
      // Planting (local carrier, server progress): the spike unfolds at the carrier's feet.
      const planting = !at && bomb.state === 'carried' && bomb.plantMs > 0 && bomb.carrierId === ctx.game?.getLocalId?.();
      if (planting) {
        const s = ctx.game.getLocalState?.();
        if (s) at = { x: s.x, y: s.y, z: s.z };
      }
      bombGroup.visible = !!at;
      if (at) {
        bombGroup.position.set(at.x, at.y + 0.02, at.z);
        // Accelerate pulse as detonation nears (2 Hz normal -> 6 Hz last 10s -> 12 Hz last 3s).
        const now = ctx.game.getServerTime?.() || 0;
        const leftMs = bomb.endsAt > 0 ? Math.max(0, bomb.endsAt - now) : 40000;
        const period = leftMs <= 3000 ? 85 : leftMs <= 10000 ? 170 : 500;
        const on = Math.floor(now / period) % 2 === 0;
        lightMat.opacity = on ? 1 : 0.14;
        coreMat.opacity = bomb.defuseBy ? (Math.floor(now / 70) % 2 === 0 ? 1 : 0.3) : (on ? 0.92 : 0.45);
        energyRing.rotation.z += (dt || 0.016) * (bomb.defuseBy ? 8.5 : leftMs <= 10000 ? 4.2 : 1.8);
        const pulse = Math.sin(now * 0.008);
        if (planting) {
          const p = Math.min(1, (bomb.plantMs || 0) / Math.max(1, bomb.plantMaxMs || 1));
          const unfold = p * p * (3 - 2 * p);
          for (const fin of fins) fin.rotation.z = -0.05 - unfold * 0.8;
          coreSpire.position.y = 0.12 + Math.max(0, (p - 0.35) / 0.65) * 0.19 + pulse * 0.01;
        } else {
          coreSpire.position.y = 0.31 + pulse * 0.025;
          for (const fin of fins) fin.rotation.z = -0.85 - pulse * 0.06;
        }
        // Defuse sparks while the channel advances (never on a stalled one).
        if (!planting && bomb.defuseBy && bomb.defuseMs > lastDefuseMs && now - lastSparkAt >= 100) {
          lastSparkAt = now;
          ctx.fx?.sparks?.(at.x, at.y + 0.3, at.z);
        }
        lastDefuseMs = bomb.defuseMs || -1;
      }
    },
    hide() {
      group.visible = false;
      bombGroup.visible = false;
      blastGroup.visible = false;
      blastT = -1;
      shown = false;
    },
    state: () => ({ visible: group.visible, shown, planted: bombGroup.visible }),
    dispose() {
      group.removeFromParent();
      ringGeo.dispose();
      ringMat.dispose();
      sitePylonGeo.dispose();
      sitePylonMat.dispose();
      siteWallGeo.dispose();
      siteWallMat.dispose();
      blastDomeGeo.dispose();
      blastDomeMat.dispose();
      blastPillarGeo.dispose();
      blastPillarMat.dispose();
      blastRingGeo.dispose();
      blastRingMat.dispose();
      texA?.dispose();
      texB?.dispose();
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
