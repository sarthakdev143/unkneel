// Rotating minimap, top left: a small dark square. The map itself (zones,
// floors, cover, walls) is baked once per world into an off-screen canvas; each
// frame is one rotated blit plus a handful of blips, and nothing is redrawn
// while nothing moved.
// Teammates are always shown; enemies for MINIMAP_FIRE_PING seconds at the
// spot they fired from, or live while a Recon Sweep reveals them. The MOST WANTED
// enemy (6.4 "Bounty") is a brass diamond, a little larger, pinged where it stands every
// BOUNTY.PING_EVERY seconds of server time (the same instant on every screen; a new holder at once;
// never on its knees), its ping a double ring. The ping is set in the frame that draws it, so a
// frame slower than the ping (a software renderer) never loses it.

import { EV } from '../../../../shared/events.js';
import { MINIMAP_FIRE_PING, BOUNTY, PFLAG, PING_MINIMAP_S, demolitionSiteIndex } from '../../../../shared/constants.js';
import { h, textCell, flag, cssVar } from './util.js';
import { bakeMap } from './minimapBake.js';

/** Side in px at scale 1 (hud.css .hud-map), and the world radius the dial's circle shows. */
const SIZE = 140;
const RANGE_M = 30;
/**
 * The foot of the square (hud.css .hud-map__label, px at scale 1) where the zone is named. The dial's
 * circle (you, the range ring, the blips, the north badge) stands above it, so nothing live sits under
 * the name; the map itself runs on under the foot's shade.
 */
const FOOT = 22;
const TAU = Math.PI * 2;
const PING_MS = MINIMAP_FIRE_PING * 1000;
const CONTEXT_PING_MS = PING_MINIMAP_S * 1000;
const WANTED_EVERY_MS = BOUNTY.PING_EVERY * 1000;
/** The dial is redrawn at most this often (ms): a turn at 144 Hz does not need 144 blits. */
const MIN_REDRAW_MS = 14;
/** Fallbacks only: the colours and the face are read from the HUD's style sheet when the dial is sized. */
const COLORS = { friendly: '#9fb6cc', hostile: '#d8574a', wanted: '#c9a66b', text: '#eceae6', font: '"Archivo", "Arial Narrow", sans-serif' };
const INK = 'rgba(6, 8, 10, 0.85)';

/**
 * Where the bomb blip goes, or null to draw none (Demolition, 6.10): attackers see their carrier
 * (its remote position, or the local player's own), defenders see only a dropped or planted bomb.
 * @param {any} bomb the bomb's state (game.getBombState) @param {any} opts {carrierX, carrierZ, carrierEnemy, localX, localZ, localIsCarrier}
 * @returns {{x:number, z:number, kind:string}|null}
 */
export function bombMinimapMarker(bomb, opts = {}) {
  if (!bomb || !bomb.state || bomb.state === 'idle') return null;
  if (bomb.state === 'carried') {
    if (opts.localIsCarrier) return { x: opts.localX, z: opts.localZ, kind: 'carried' };
    if (opts.carrierEnemy) return null;
    return { x: opts.carrierX, z: opts.carrierZ, kind: 'carried' };
  }
  if (bomb.state === 'dropped' || bomb.state === 'planted') return { x: bomb.x, z: bomb.z, kind: bomb.state };
  return null;
}

export function createMinimap(hud) {
  const el = h('div', 'hud-map', hud.fade);
  const dial = h('div', 'hud-map__dial', el);
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', 'hud-map__canvas', dial));
  const g = canvas.getContext('2d');
  const zoneEl = h('span', 'hud-map__zone', h('div', 'hud-map__label', el));
  const setZone = textCell(zoneEl);
  const setSweep = flag(el, 'is-sweep');
  const north = document.createElement('canvas');
  // --hud-friend, --hud-foe-hit, --hud-text and the capitals face (hud.css), read once per resize.
  let friendly = COLORS.friendly;
  let hostile = COLORS.hostile;
  let wantedInk = COLORS.wanted;
  let text = COLORS.text;
  let font = COLORS.font;

  /** @type {ReturnType<typeof bakeMap>|null} */
  let baked = null;
  let mapDef = null;
  let px = 0;
  let unit = 1;
  let lastSig = NaN;
  let lastDrawAt = 0;
  let zoneCheck = 0;
  // Last firing position of every player id, and when its ping runs out (frame ms).
  const pingUntil = new Float64Array(256);
  const pingX = new Float32Array(256);
  const pingZ = new Float32Array(256);
  /** MOST WANTED: the holder the ping slots are of, and the server-time slot of its last ping. */
  let wantedOf = 0;
  let wantedSlot = -1;
  let wantedPings = 0;

  function drawNorth() {
    const r = Math.round(7 * unit);
    north.width = north.height = r * 2;
    const n = north.getContext('2d');
    n.fillStyle = INK;
    n.beginPath();
    n.arc(r, r, r, 0, TAU);
    n.fill();
    n.fillStyle = text;
    n.font = `600 condensed ${Math.round(12 * unit)}px ${font}`;
    n.textAlign = 'center';
    n.textBaseline = 'middle';
    n.fillText('N', r, r + 0.5 * unit);
  }

  function resize(S) {
    const want = Math.round(SIZE * S.u * S.dpr);
    if (want === px) return;
    px = want;
    unit = S.u * S.dpr;
    friendly = cssVar(hud.root, '--hud-friend', COLORS.friendly);
    hostile = cssVar(hud.root, '--hud-foe-hit', COLORS.hostile);
    wantedInk = cssVar(hud.root, '--hud-accent', COLORS.wanted);
    text = cssVar(hud.root, '--hud-text', COLORS.text);
    font = cssVar(hud.root, '--bl-font-display', COLORS.font);
    canvas.width = canvas.height = px;
    drawNorth();
    rebake();
    lastSig = NaN;
  }

  function rebake() {
    baked = null;
    if (!mapDef || px === 0) return;
    try {
      baked = bakeMap(mapDef, (px / 2 / RANGE_M) * 1.5);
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

  function draw(S, remotes, sweep, wanted, bomb, hill, pings) {
    // The circle's centre: the middle of the square above the foot.
    const c = px / 2;
    const cy = (px - FOOT * unit) / 2;
    const radius = cy - unit;
    const ppm = radius / RANGE_M;
    const view = S.view;
    const sin = S.sinYaw;
    const cos = S.cosYaw;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.clearRect(0, 0, px, px);

    if (baked) {
      // World (x, z) -> screen: rotate clockwise by the view yaw so that "ahead" is up.
      g.setTransform(cos * ppm, sin * ppm, -sin * ppm, cos * ppm, c, cy);
      g.drawImage(baked.canvas, baked.x0 - view.x, baked.z0 - view.z, baked.width, baked.depth);
      g.setTransform(1, 0, 0, 1, 0, 0);
    }

    // Half-range ring: a quick read of distance (the rim is RANGE_M away).
    g.beginPath();
    g.arc(c, cy, radius * 0.5, 0, TAU);
    g.strokeStyle = 'rgba(230, 232, 234, 0.1)';
    g.lineWidth = Math.max(1, unit);
    g.stroke();

    // Field of view wedge.
    const half = Math.atan(S.tanHalfFov * (S.w / S.h));
    g.beginPath();
    g.moveTo(c, cy);
    g.arc(c, cy, radius, -Math.PI / 2 - half, -Math.PI / 2 + half);
    g.closePath();
    g.fillStyle = 'rgba(230, 232, 234, 0.07)';
    g.fill();

    if (sweep) {
      // Radar hand: a bright edge with a short trailing fan.
      const a = ((S.now % 2600) / 2600) * TAU;
      for (let i = 0; i < 6; i++) {
        g.beginPath();
        g.moveTo(c, cy);
        g.arc(c, cy, radius, a - (i + 1) * 0.09, a - i * 0.09);
        g.closePath();
        g.fillStyle = friendly;
        g.globalAlpha = 0.16 * (1 - i / 6);
        g.fill();
      }
      g.globalAlpha = 1;
    }

    // World -> screen under the dial's rotation (shared by the objective rects below).
    const proj = (wx, wz) => {
      const dx = wx - view.x;
      const dz = wz - view.z;
      return [c + (dx * cos - dz * sin) * ppm, cy + (dx * sin + dz * cos) * ppm];
    };
    const drawRect = (min, max, letter, dashed) => {
      const [sx0, sz0] = proj(min[0], min[1]);
      const [sx1, sz1] = proj(max[0], max[1]);
      const scx = (sx0 + sx1) / 2;
      const scy = (sz0 + sz1) / 2;
      if (Math.abs(scx - c) >= radius * 1.6 || Math.abs(scy - cy) >= radius * 1.6) return;
      const x = Math.min(sx0, sx1);
      const y = Math.min(sz0, sz1);
      const w = Math.abs(sx1 - sx0);
      const hgt = Math.abs(sz1 - sz0);
      g.globalAlpha = dashed ? 0.06 : 0.16;
      g.fillStyle = wantedInk;
      g.fillRect(x, y, w, hgt);
      g.globalAlpha = dashed ? 0.55 : 0.9;
      g.strokeStyle = wantedInk;
      g.lineWidth = Math.max(1, unit);
      if (dashed) g.setLineDash([4 * unit, 3 * unit]);
      g.strokeRect(x, y, w, hgt);
      g.setLineDash([]);
      g.globalAlpha = 1;
      g.fillStyle = wantedInk;
      g.font = `600 condensed ${Math.round(13 * unit)}px ${font}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(letter, scx, scy);
    };

    // Demolition's assigned site (6.10 Tier 2.1): the objective rect and its letter, whenever it
    // is in range, so nobody has to guess where to plant. Drawn under the blips.
    const siteIdx = demolitionSiteIndex(S.game.getRound?.() || 1, mapDef?.sites?.length || 0);
    const site = mapDef && mapDef.sites && mapDef.sites[siteIdx];
    if (bomb && site) drawRect(site.min, site.max, 'AB'[siteIdx] || 'A', false);

    // Stronghold's hill (6.11): the active rect and its letter for both sides, always; in the
    // relocation warning the next hill is outlined dashed and labelled NEXT.
    if (hill) {
      drawRect(hill.min, hill.max, 'ABCD'[hill.index] || '?', false);
      if (hill.inRelocation) drawRect(hill.nextMin, hill.nextMax, 'NEXT', true);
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
      const y = cy + v;
      if (r.enemy) {
        const most = r.id === wanted;
        const ink = most ? wantedInk : hostile;
        diamond(x, y, (far ? 2.6 : 3.6) * unit * (most ? 1.2 : 1), ink, alpha);
        if (fresh > 0) {
          g.globalAlpha = fresh * 0.8;
          g.strokeStyle = ink;
          g.lineWidth = 1.2 * unit;
          // The bounty's ping: a second ring inside the first, so it never reads as a shot.
          for (let ring = most ? 2 : 1; ring > 0; ring--) {
            g.beginPath();
            g.arc(x, y, (4 + (1 - fresh) * 9 * (ring === 2 ? 1 : most ? 0.55 : 1)) * unit, 0, TAU);
            g.stroke();
          }
        }
      } else {
        dot(x, y, (far ? 2.2 : 3.2) * unit, friendly, far ? 0.75 : 1);
        // Teammate revive (6.4): a downed ally pulses a cross over their dot, so it can be found.
        if ((r.flags & PFLAG.DOWNED) !== 0) {
          const pulse = 0.5 + 0.5 * Math.sin(S.now * 0.01);
          const s = (4.5 + pulse * 2.5) * unit;
          g.globalAlpha = 0.45 + pulse * 0.55;
          g.strokeStyle = friendly;
          g.lineWidth = 1.6 * unit;
          g.beginPath();
          g.moveTo(x - s, y);
          g.lineTo(x + s, y);
          g.moveTo(x, y - s);
          g.lineTo(x, y + s);
          g.stroke();
          g.globalAlpha = alpha;
        }
        if (!far) {
          // Heading tick: the teammate's forward (-sin yaw, -cos yaw) in the rotated frame.
          const fx = -Math.sin(r.yaw);
          const fz = -Math.cos(r.yaw);
          const hx = fx * cos - fz * sin;
          const hy = fx * sin + fz * cos;
          g.beginPath();
          g.moveTo(x + hx * 3.4 * unit, y + hy * 3.4 * unit);
          g.lineTo(x + hx * 7 * unit, y + hy * 7 * unit);
          g.strokeStyle = friendly;
          g.lineWidth = 1.6 * unit;
          g.stroke();
        }
      }
    }
    // The bomb blip (6.10): the carrier for the attackers (never an enemy carrier for a defender),
    // the dropped/planted bomb for everyone. A brass square ring so it never reads as a player dot.
    if (bomb) {
      const carrier = bomb.carrierId ? remotes.find((r) => r.id === bomb.carrierId) : null;
      const mine = bomb.state === 'carried' && bomb.carrierId === S.game.getLocalId?.();
      const mark = bombMinimapMarker(bomb, {
        carrierX: carrier ? carrier.x : bomb.x, carrierZ: carrier ? carrier.z : bomb.z,
        carrierEnemy: !!(carrier && carrier.enemy), localX: view.x, localZ: view.z, localIsCarrier: mine,
      });
      if (mark) {
        const dx = mark.x - view.x;
        const dz = mark.z - view.z;
        let u = (dx * cos - dz * sin) * ppm;
        let v = (dx * sin + dz * cos) * ppm;
        const d = Math.sqrt(u * u + v * v);
        const far = d > edge;
        if (far && d > 0) { u *= edge / d; v *= edge / d; }
        diamond(c + u, cy + v, 4.2 * unit, wantedInk, 1);
      }
    }
    // The contextual pings (4.5 `contextPing`): a pulsing diamond at each fresh point, brass for
    // an enemy ping and friendly ink for a plain point, clamped to the rim like every blip.
    if (pings) {
      for (let i = 0; i < pings.length; i++) {
        const ping = pings[i];
        const age = S.now - ping.at;
        if (!(age >= 0 && age < CONTEXT_PING_MS)) continue;
        const ink = ping.kind === 'enemy' ? wantedInk : friendly;
        const [sx, sy] = proj(ping.x, ping.z);
        let dx = sx - c;
        let dy = sy - cy;
        const d = Math.hypot(dx, dy);
        if (d > edge && d > 0) {
          dx *= edge / d;
          dy *= edge / d;
        }
        const x = c + dx;
        const y = cy + dy;
        diamond(x, y, 4.2 * unit, ink, 1);
        const frac = age / CONTEXT_PING_MS;
        g.globalAlpha = (1 - frac) * 0.85;
        g.strokeStyle = ink;
        g.lineWidth = 1.4 * unit;
        g.beginPath();
        g.arc(x, y, (5 + frac * 11) * unit, 0, TAU);
        g.stroke();
      }
    }
    g.globalAlpha = 1;

    // The local player: a chevron that always points up.
    const a = unit;
    for (let pass = 0; pass < 2; pass++) {
      const grow = pass === 0 ? 1.5 * a : 0;
      g.beginPath();
      g.moveTo(c, cy - 6.5 * a - grow);
      g.lineTo(c + 4.8 * a + grow, cy + 5 * a + grow);
      g.lineTo(c, cy + 2.4 * a + grow * 0.4);
      g.lineTo(c - 4.8 * a - grow, cy + 5 * a + grow);
      g.closePath();
      g.fillStyle = pass === 0 ? INK : S.alive ? text : '#9aa1a7';
      g.fill();
    }

    // North badge riding just inside the rim: north (0, -1) rotated by the yaw is (sin, -cos).
    const nr = radius - 9 * unit;
    g.drawImage(north, c + sin * nr - north.width / 2, cy - cos * nr - north.height / 2);
  }

  return {
    update(S) {
      resize(S);
      const view = S.view;
      const remotes = S.game.getRemotePlayers();
      const sweep = S.game.isSweepActive();
      setSweep(sweep);
      const wanted = S.game.getMostWanted?.() || 0;
      const bomb = S.game.getBombState?.() || null;
      const hill = S.game.getSiteState?.() || null;
      if (wanted !== wantedOf) {
        wantedOf = wanted;
        wantedSlot = -1;
      }
      // An enemy holder, every WANTED_EVERY_MS of server time (a new one at once).
      if (wanted !== 0 && S.game.isEnemy?.(wanted)) {
        const slot = Math.floor((S.game.getServerTime?.() || 0) / WANTED_EVERY_MS);
        if (slot !== wantedSlot) {
          wantedSlot = slot;
          const v = S.game.getRemotePlayer?.(wanted);
          if (v && v.alive) {
            pingUntil[wanted & 255] = S.now + PING_MS;
            pingX[wanted & 255] = v.x;
            pingZ[wanted & 255] = v.z;
            wantedPings++;
          }
        }
      }

      // Redraw only when something on the dial can have changed.
      let sig = Math.imul(Math.round(view.x * 16), 73856093) ^ Math.imul(Math.round(view.z * 16), 19349663) ^ Math.imul(Math.round(view.yaw * 400), 83492791);
      sig ^= S.alive ? 0 : 1;
      sig = (Math.imul(sig, 31) + wanted) | 0;
      if (bomb) {
        sig = (Math.imul(sig, 31) + (bomb.carrierId | 0)) | 0;
        sig = (Math.imul(sig, 31) + Math.round((bomb.x || 0) * 16)) | 0;
        sig = (Math.imul(sig, 31) + Math.round((bomb.z || 0) * 16)) | 0;
        sig = (Math.imul(sig, 31) + (bomb.state ? bomb.state.length : 0)) | 0;
      }
      if (hill) {
        sig = (Math.imul(sig, 31) + (hill.index | 0) * 4 + (hill.nextIndex | 0)) | 0;
        sig = (Math.imul(sig, 31) + (hill.inRelocation ? 1 : 0)) | 0;
      }
      let animating = sweep;
      // The contextual pings relayed to this client: while any is fresh the dial keeps drawing.
      const contextPings = S.game.getContextPings?.() || [];
      for (let i = 0; i < contextPings.length; i++) {
        const age = S.now - contextPings[i].at;
        if (age >= 0 && age < CONTEXT_PING_MS) animating = true;
      }
      for (let i = 0; i < remotes.length; i++) {
        const r = remotes[i];
        if (!r.alive) continue;
        if (r.enemy && !sweep) {
          if (pingUntil[r.id & 255] > S.now) animating = true;
          continue;
        }
        // A downed ally's cross pulses: the dial keeps drawing while one is down.
        if (!r.enemy && (r.flags & PFLAG.DOWNED) !== 0) animating = true;
        sig = (Math.imul(sig, 31) + Math.round(r.x * 16)) | 0;
        sig = (Math.imul(sig, 31) + Math.round(r.z * 16)) | 0;
        sig = (Math.imul(sig, 31) + Math.round(r.yaw * 40)) | 0;
      }
      if ((animating || sig !== lastSig) && S.now - lastDrawAt >= MIN_REDRAW_MS) {
        lastDrawAt = S.now;
        draw(S, remotes, sweep, wanted, bomb, hill, contextPings);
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
      wantedOf = 0;
      wantedSlot = -1;
      lastSig = NaN;
      lastDrawAt = 0;
    },
    /** Dev (hud.bounty): the MOST WANTED pings drawn so far. */
    wantedPings: () => wantedPings,
    /** Dev: drop a firing ping for player `id` at (x, z). */
    ping(id, x, z) {
      pingUntil[id & 255] = hud.now() + PING_MS;
      pingX[id & 255] = x;
      pingZ[id & 255] = z;
    },
  };
}
