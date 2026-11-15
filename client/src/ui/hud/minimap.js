// Rotating minimap, top left. The map itself (zones, floors, cover, walls) is
// baked once per world into an off-screen canvas; each frame is one rotated
// blit plus a handful of blips, and nothing is redrawn while nothing moved.
// Teammates are always shown; enemies for MINIMAP_FIRE_PING seconds at the
// spot they fired from, or live while a Recon Sweep reveals them. The canvas
// overhangs the dial by MARGIN on every side, so the amber N can ride the
// frame ring itself; the map and the blips are clipped to the disc.

import { EV } from '../../../../shared/events.js';
import { MINIMAP_FIRE_PING } from '../../../../shared/constants.js';
import { h, textCell, flag } from './util.js';
import { bakeMap } from './minimapBake.js';

/** Diameter in px at scale 1, and the world radius it shows. */
const SIZE = 176;
const RANGE_M = 34;
/** The canvas overhang around the dial (px at scale 1): room for the N badge centred on the ring. */
const MARGIN = 10;
const TAU = Math.PI * 2;
const PING_MS = MINIMAP_FIRE_PING * 1000;
/** The dial is redrawn at most this often (ms): a turn at 144 Hz does not need 144 blits. */
const MIN_REDRAW_MS = 14;
const FRIENDLY = '#4fa8ff'; // --bl-color-friendly
const HOSTILE = '#ff5a4e'; // --bl-color-hostile
const TEXT = '#e6e8ea';
const INK = 'rgba(6, 8, 10, 0.85)';

export function createMinimap(hud) {
  const el = h('div', 'hud-map', hud.fade);
  const dial = h('div', 'hud-map__dial', el);
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', 'hud-map__canvas', dial));
  const g = canvas.getContext('2d');
  const zoneEl = h('span', 'hud-map__zone', h('div', 'hud-map__label', el));
  const setZone = textCell(zoneEl);
  const setSweep = flag(el, 'is-sweep');
  const north = document.createElement('canvas');

  /** @type {ReturnType<typeof bakeMap>|null} */
  let baked = null;
  let mapDef = null;
  /** Canvas side and the dial's diameter within it, in device px. */
  let px = 0;
  let dialPx = 0;
  let unit = 1;
  let lastSig = NaN;
  let lastDrawAt = 0;
  let zoneCheck = 0;
  // Last firing position of every player id, and when its ping runs out (frame ms).
  const pingUntil = new Float64Array(256);
  const pingX = new Float32Array(256);
  const pingZ = new Float32Array(256);

  function drawNorth() {
    const r = Math.round(7 * unit);
    north.width = north.height = r * 2;
    const n = north.getContext('2d');
    n.fillStyle = INK;
    n.beginPath();
    n.arc(r, r, r, 0, TAU);
    n.fill();
    n.fillStyle = '#f2b84b';
    n.font = `700 ${Math.round(10.5 * unit)}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    n.textAlign = 'center';
    n.textBaseline = 'middle';
    n.fillText('N', r, r + 0.5 * unit);
  }

  function resize(S) {
    const dial = Math.round(SIZE * S.k * S.dpr);
    const want = dial + 2 * Math.round(MARGIN * S.k * S.dpr);
    if (want === px && dial === dialPx) return;
    px = want;
    dialPx = dial;
    unit = S.k * S.dpr;
    canvas.width = canvas.height = px;
    drawNorth();
    rebake();
    lastSig = NaN;
  }

  function rebake() {
    baked = null;
    if (!mapDef || px === 0) return;
    try {
      baked = bakeMap(mapDef, (dialPx / 2 / RANGE_M) * 1.5);
    } catch (err) {
      hud.ctx.debug?.reportError('hud.minimap', err);
    }
    lastSig = NaN;
  }

  function setMap(def) {
    mapDef = def || null;
    pingUntil.fill(0);
    rebake();
    setZone(mapDef ? mapDef.name : '');
  }

  function zoneAt(x, z) {
    const zones = mapDef ? mapDef.zones : null;
    if (zones) {
      for (let i = 0; i < zones.length; i++) {
        const zn = zones[i];
        if (x >= zn.min[0] && x <= zn.max[0] && z >= zn.min[1] && z <= zn.max[1]) return zn.name;
      }
    }
    return mapDef ? mapDef.name : '';
  }

  hud.on(EV.WORLD_LOADED, (p) => setMap(p && p.mapDef));
  hud.on(EV.WORLD_UNLOADED, () => setMap(null));
  // Hot event: three typed-array writes, nothing allocated.
  hud.on(EV.REMOTE_FIRE, (p) => {
    const id = p.playerId & 255;
    if (!hud.ctx.game?.isEnemy(id)) return;
    pingUntil[id] = hud.now() + PING_MS;
    pingX[id] = p.ox;
    pingZ[id] = p.oz;
  });
  if (hud.ctx.mapDef) setMap(hud.ctx.mapDef);

  function dot(x, y, r, color, alpha) {
    g.globalAlpha = alpha;
    g.beginPath();
    g.arc(x, y, r + unit, 0, TAU);
    g.fillStyle = INK;
    g.fill();
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fillStyle = color;
    g.fill();
  }

  function diamond(x, y, r, color, alpha) {
    g.globalAlpha = alpha;
    for (let pass = 0; pass < 2; pass++) {
      const q = pass === 0 ? r + 1.4 * unit : r;
      g.beginPath();
      g.moveTo(x, y - q);
      g.lineTo(x + q, y);
      g.lineTo(x, y + q);
      g.lineTo(x - q, y);
      g.closePath();
      g.fillStyle = pass === 0 ? INK : color;
      g.fill();
    }
  }

  function draw(S, remotes, sweep) {
    const c = px / 2;
    const rim = dialPx / 2;
    const radius = rim - unit;
    const ppm = radius / RANGE_M;
    const view = S.view;
    const sin = S.sinYaw;
    const cos = S.cosYaw;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.clearRect(0, 0, px, px);
    // Everything but the N badge stays inside the disc.
    g.save();
    g.beginPath();
    g.arc(c, c, rim, 0, TAU);
    g.clip();

    if (baked) {
      // World (x, z) -> screen: rotate clockwise by the view yaw so that "ahead" is up.
      g.setTransform(cos * ppm, sin * ppm, -sin * ppm, cos * ppm, c, c);
      g.drawImage(baked.canvas, baked.x0 - view.x, baked.z0 - view.z, baked.width, baked.depth);
      g.setTransform(1, 0, 0, 1, 0, 0);
    }

    // Half-range ring: a quick read of distance (the rim is RANGE_M away).
    g.beginPath();
    g.arc(c, c, radius * 0.5, 0, TAU);
    g.strokeStyle = 'rgba(230, 232, 234, 0.1)';
    g.lineWidth = Math.max(1, unit);
    g.stroke();

    // Field of view wedge.
    const half = Math.atan(S.tanHalfFov * (S.w / S.h));
    g.beginPath();
    g.moveTo(c, c);
    g.arc(c, c, radius, -Math.PI / 2 - half, -Math.PI / 2 + half);
    g.closePath();
    g.fillStyle = 'rgba(230, 232, 234, 0.07)';
    g.fill();

    if (sweep) {
      // Radar hand: a bright edge with a short trailing fan.
      const a = ((S.now % 2600) / 2600) * TAU;
      for (let i = 0; i < 6; i++) {
        g.beginPath();
        g.moveTo(c, c);
        g.arc(c, c, radius, a - (i + 1) * 0.09, a - i * 0.09);
        g.closePath();
        g.fillStyle = FRIENDLY;
        g.globalAlpha = 0.16 * (1 - i / 6);
        g.fill();
      }
      g.globalAlpha = 1;
    }

    const edge = radius - 6 * unit;
    for (let i = 0; i < remotes.length; i++) {
      const r = remotes[i];
      if (!r.alive) continue;
      let wx = r.x;
      let wz = r.z;
      let alpha = 1;
      let fresh = 0;
      if (r.enemy) {
        if (!sweep) {
          const left = pingUntil[r.id & 255] - S.now;
          if (left <= 0) continue;
          wx = pingX[r.id & 255];
          wz = pingZ[r.id & 255];
          alpha = left > PING_MS * 0.5 ? 1 : left / (PING_MS * 0.5);
          fresh = left > PING_MS - 300 ? (left - (PING_MS - 300)) / 300 : 0;
        }
      }
      const dx = wx - view.x;
      const dz = wz - view.z;
      let u = (dx * cos - dz * sin) * ppm;
      let v = (dx * sin + dz * cos) * ppm;
      const d = Math.sqrt(u * u + v * v);
      const far = d > edge;
      if (far) {
        u *= edge / d;
        v *= edge / d;
      }
      const x = c + u;
      const y = c + v;
      if (r.enemy) {
        diamond(x, y, (far ? 2.6 : 3.6) * unit, HOSTILE, alpha);
        if (fresh > 0) {
          g.globalAlpha = fresh * 0.8;
          g.beginPath();
          g.arc(x, y, (4 + (1 - fresh) * 9) * unit, 0, TAU);
          g.strokeStyle = HOSTILE;
          g.lineWidth = 1.2 * unit;
          g.stroke();
        }
      } else {
        dot(x, y, (far ? 2.2 : 3.2) * unit, FRIENDLY, far ? 0.75 : 1);
        if (!far) {
          // Heading tick: the teammate's forward (-sin yaw, -cos yaw) in the rotated frame.
          const fx = -Math.sin(r.yaw);
          const fz = -Math.cos(r.yaw);
          const hx = fx * cos - fz * sin;
          const hy = fx * sin + fz * cos;
          g.beginPath();
          g.moveTo(x + hx * 3.4 * unit, y + hy * 3.4 * unit);
          g.lineTo(x + hx * 7 * unit, y + hy * 7 * unit);
          g.strokeStyle = FRIENDLY;
          g.lineWidth = 1.6 * unit;
          g.stroke();
        }
      }
    }
    g.globalAlpha = 1;

    // The local player: a chevron that always points up.
    const a = unit;
    for (let pass = 0; pass < 2; pass++) {
      const grow = pass === 0 ? 1.5 * a : 0;
      g.beginPath();
      g.moveTo(c, c - 6.5 * a - grow);
      g.lineTo(c + 4.8 * a + grow, c + 5 * a + grow);
      g.lineTo(c, c + 2.4 * a + grow * 0.4);
      g.lineTo(c - 4.8 * a - grow, c + 5 * a + grow);
      g.closePath();
      g.fillStyle = pass === 0 ? INK : S.alive ? TEXT : '#9aa1a7';
      g.fill();
    }

    g.restore();

    // North badge riding the frame ring: north (0, -1) rotated by the yaw is (sin, -cos).
    g.drawImage(north, c + sin * rim - north.width / 2, c - cos * rim - north.height / 2);
  }

  return {
    update(S) {
      resize(S);
      const view = S.view;
      const remotes = S.game.getRemotePlayers();
      const sweep = S.game.isSweepActive();
      setSweep(sweep);

      // Redraw only when something on the dial can have changed.
      let sig = Math.imul(Math.round(view.x * 16), 73856093) ^ Math.imul(Math.round(view.z * 16), 19349663) ^ Math.imul(Math.round(view.yaw * 400), 83492791);
      sig ^= S.alive ? 0 : 1;
      let animating = sweep;
      for (let i = 0; i < remotes.length; i++) {
        const r = remotes[i];
        if (!r.alive) continue;
        if (r.enemy && !sweep) {
          if (pingUntil[r.id & 255] > S.now) animating = true;
          continue;
        }
        sig = (Math.imul(sig, 31) + Math.round(r.x * 16)) | 0;
        sig = (Math.imul(sig, 31) + Math.round(r.z * 16)) | 0;
        sig = (Math.imul(sig, 31) + Math.round(r.yaw * 40)) | 0;
      }
      if ((animating || sig !== lastSig) && S.now - lastDrawAt >= MIN_REDRAW_MS) {
        lastDrawAt = S.now;
        draw(S, remotes, sweep);
        // One more frame after the last animated one clears a faded ping.
        lastSig = animating ? NaN : sig;
      }

      if (--zoneCheck <= 0) {
        zoneCheck = 12;
        setZone(zoneAt(view.x, view.z));
      }
    },
    reset() {
      pingUntil.fill(0);
      lastSig = NaN;
      lastDrawAt = 0;
    },
    /** Dev: drop a firing ping for player `id` at (x, z). */
    ping(id, x, z) {
      pingUntil[id & 255] = hud.now() + PING_MS;
      pingX[id & 255] = x;
      pingZ[id & 255] = z;
    },
  };
}
