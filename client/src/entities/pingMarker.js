// The contextual ping's world marker (CONTRACT 4.5 `contextPing`, 9.9 "Ping marker"): a diamond
// and its label (`NAME — ENEMY HERE` / `NAME pinged`) at the pinged point for PING_LIFE_S seconds,
// drawn through walls at reduced strength. Unlike the bounty marker it is not depth-tested (a ping
// behind a wall must still read) and never hides: a clear line of sight is full strength, anything
// else steps down to pingOpacity(false). A chunk of its own (index.js loads it with the first online
// match); it polls game.getContextPings(), so a ping that lands while it loads is still drawn.

import * as THREE from 'three';
import { RENDER_ORDER, PING_LIFE_S } from '../../../shared/constants.js';
import { pingLabel, pingOpacity } from '../../../shared/ping.js';

const SIZE = 64;
const SIGHT_EVERY = 4;
/** The diamond's height as a share of its distance from the camera (a readable angle at any range). */
const ANGULAR = 0.028;
const MIN_H = 0.45;
const MAX_H = 3.2;
/** Enemy pings take the HUD's hostile red; a plain point takes the accent brass (bountyMarker.js). */
export const PING_FILL_ENEMY = '#d8574a';
export const PING_FILL_POINT = '#c9a66b';
const EDGE = 'rgba(6, 8, 10, 0.9)';
const LIGHT = 'rgba(255, 240, 214, 0.55)';
const LABEL_W = 512;
const LABEL_H = 96;

function drawDiamond(fill) {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const c = SIZE / 2;
  const r = SIZE * 0.36;
  const diamond = (k) => {
    g.beginPath();
    g.moveTo(c, c - k);
    g.lineTo(c + k, c);
    g.lineTo(c, c + k);
    g.lineTo(c - k, c);
    g.closePath();
  };
  g.lineJoin = 'round';
  g.lineWidth = 8;
  g.strokeStyle = EDGE;
  diamond(r);
  g.stroke();
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = LIGHT;
  diamond(r - 5);
  g.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

/** The label's texture for one ping (rasterised once, when its marker takes the ping). */
function drawLabel(text) {
  const canvas = document.createElement('canvas');
  canvas.width = LABEL_W;
  canvas.height = LABEL_H;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const label = text.toUpperCase();
  let px = 46;
  g.font = `600 condensed ${px}px "Archivo", "Arial Narrow", sans-serif`;
  while (g.measureText(label).width > LABEL_W - 24 && px > 18) {
    px -= 2;
    g.font = `600 condensed ${px}px "Archivo", "Arial Narrow", sans-serif`;
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 7;
  g.strokeStyle = 'rgba(6, 8, 10, 0.92)';
  g.strokeText(label, LABEL_W / 2, LABEL_H / 2);
  g.fillStyle = '#eceae6';
  g.fillText(label, LABEL_W / 2, LABEL_H / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

/**
 * @param {any} ctx the app context (engine.scene, engine.camera, world)
 * @param {{enemyMap?: THREE.Texture, pointMap?: THREE.Texture, labelMap?: THREE.Texture}} [opts]
 *   tests: the textures (without a document there is nothing to draw)
 */
export function createPingMarker(ctx, opts = {}) {
  const hasDoc = typeof document !== 'undefined';
  const enemyMap = opts.enemyMap || (hasDoc ? drawDiamond(PING_FILL_ENEMY) : null);
  const pointMap = opts.pointMap || (hasDoc ? drawDiamond(PING_FILL_POINT) : null);
  const scene = ctx.engine?.scene || null;
  /** @type {Array<{ping:any, age:number, frame:number, clear:boolean, diamond:THREE.Sprite, label:THREE.Sprite, labelMap:any}>} */
  const entries = [];

  function makeEntry() {
    const dm = new THREE.SpriteMaterial({ map: pointMap, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false, opacity: 0 });
    const diamond = new THREE.Sprite(dm);
    diamond.name = 'ping-marker';
    diamond.renderOrder = RENDER_ORDER.NAME_TAG;
    diamond.visible = false;
    const lm = new THREE.SpriteMaterial({ map: opts.labelMap || null, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false, opacity: 0 });
    const label = new THREE.Sprite(lm);
    label.name = 'ping-marker-label';
    label.renderOrder = RENDER_ORDER.NAME_TAG;
    label.visible = false;
    scene?.add(diamond, label);
    const entry = { ping: null, age: PING_LIFE_S + 1, frame: 0, clear: true, diamond, label, labelMap: null };
    entries.push(entry);
    return entry;
  }

  /** Pings a marker has taken (identity): an expired one is never taken again from the list. */
  const taken = new WeakSet();

  function assign(entry, ping) {
    taken.add(ping);
    entry.ping = ping;
    entry.age = 0;
    entry.clear = true;
    entry.frame = 0;
    entry.diamond.material.map = ping.kind === 'enemy' ? enemyMap : pointMap;
    entry.diamond.material.needsUpdate = true;
    entry.diamond.position.set(ping.x, ping.y, ping.z);
    entry.label.position.set(ping.x, ping.y, ping.z);
    if (!opts.labelMap && typeof document !== 'undefined') {
      entry.labelMap?.dispose();
      entry.labelMap = drawLabel(pingLabel(ping.kind, ping.name));
      entry.label.material.map = entry.labelMap;
      entry.label.material.needsUpdate = true;
    }
  }

  function hide() {
    for (const e of entries) {
      e.ping = null;
      e.age = PING_LIFE_S + 1;
      e.diamond.visible = false;
      e.label.visible = false;
    }
  }

  return {
    /**
     * @param {number} dt seconds
     * @param {Array<{by:number,name:string,x:number,y:number,z:number,kind:string}>} pings
     *   game.getContextPings(), newest last
     */
    update(dt, pings) {
      const cam = ctx.engine?.camera?.position;
      // Take every ping no live marker holds yet (identity: the session's list objects are stable:
      // a ping that arrived while this chunk loaded is taken on the first frame that sees it).
      if (pings) {
        for (let i = 0; i < pings.length; i++) {
          const ping = pings[i];
          if (!ping || taken.has(ping)) continue;
          const entry = entries.find((e) => !e.ping) || (entries.length < 16 ? makeEntry() : null);
          if (entry) assign(entry, ping);
        }
      }
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (!e.ping) continue;
        e.age += dt;
        if (e.age >= PING_LIFE_S) {
          e.ping = null;
          e.diamond.visible = false;
          e.label.visible = false;
          continue;
        }
        // The line of sight a few times a second, staggered per marker (bountyMarker.js).
        e.frame++;
        if (cam && ctx.world && (e.frame + i) % SIGHT_EVERY === 0) {
          e.clear = ctx.world.sightLine(cam.x, cam.y, cam.z, e.ping.x, e.ping.y, e.ping.z);
        }
        const fade = Math.min(1, e.age * 4, Math.max(0, (PING_LIFE_S - e.age) * 2));
        const opacity = pingOpacity(e.clear) * fade;
        if (opacity < 0.02 || !cam) {
          e.diamond.visible = false;
          e.label.visible = false;
          continue;
        }
        const p = e.ping;
        const d = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
        const h = Math.max(MIN_H, Math.min(MAX_H, d * ANGULAR));
        e.diamond.visible = true;
        e.diamond.scale.set(h, h, 1);
        e.diamond.material.opacity = opacity;
        e.label.visible = true;
        e.label.scale.set(h * 3.4, h * 3.4 * (LABEL_H / LABEL_W), 1);
        e.label.position.set(p.x, p.y + h * 1.05, p.z);
        e.label.material.opacity = opacity;
      }
    },
    hide,
    /** Dev and checks: the markers it holds now. */
    state: () => entries.filter((e) => e.ping).map((e) => ({ by: e.ping.by, kind: e.ping.kind, age: e.age, clear: e.clear, opacity: e.diamond.material.opacity })),
    dispose() {
      for (const e of entries) {
        e.diamond.removeFromParent();
        e.label.removeFromParent();
        e.diamond.material.dispose();
        e.label.material.dispose();
        e.labelMap?.dispose();
      }
      entries.length = 0;
      enemyMap?.dispose();
      pointMap?.dispose();
    },
  };
}
