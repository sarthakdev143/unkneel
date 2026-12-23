// Compass tape with a bearing readout, under the score header. The tape is
// drawn once into a strip a little over 360 degrees long; a frame is a single
// blit at the offset of the current bearing, and only when the bearing moved.
// Bearing = (-yaw in degrees) mod 360: 0 is north (-Z), 90 east (+X).

import { h, textCell, bearingStr, cssVar, flag, styleCell, translateX } from './util.js';

/** Visible window in px at scale 1 (hud.css .hud-compass), and how many degrees it spans. */
const WIDTH = 320;
const HEIGHT = 24;
const SPAN = 100;
const RAD2DEG = 180 / Math.PI;
const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/**
 * The capitals face and the HUD's ink are read from the style sheets when the tape is baked (a font
 * swap is the token's one line); these are only the fallbacks. The labels are the HUD's label role:
 * Archivo 600 at the condensed width (named by keyword: a canvas ignores a percentage), 12 px at
 * scale 1, which main.js waits for: the tape is baked once, the face must be there.
 */
const FONT = '"Archivo", "Arial Narrow", sans-serif';
const INK = '#eceae6';

export function createCompass(hud) {
  const el = h('div', 'hud-compass', hud.top);
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', 'hud-compass__tape', el));
  const g = canvas.getContext('2d');
  h('i', 'hud-compass__mark', el);
  const read = h('div', 'hud-compass__read', el);
  const setRead = textCell(read, '000');
  // The bomb carrier's tick (Demolition, 6.10): a teammate carrying, at its bearing. One element,
  // moved by transform only; hidden unless that bearing is inside the tape's window.
  const tick = h('div', 'hud-compass__bomb', el);
  const setTick = flag(tick, 'is-on');
  const setTickX = styleCell(tick, 'transform');
  let tickKey = '';
  const strip = document.createElement('canvas');

  let unit = 0;
  let pxPerDeg = 1;
  let lastWhole = -1;
  let lastOffset = -1;

  function bake(S) {
    unit = S.u * S.dpr;
    const font = cssVar(hud.root, '--bl-font-display', FONT);
    const ink = cssVar(hud.root, '--hud-text', INK);
    const w = Math.round(WIDTH * unit);
    const hh = Math.round(HEIGHT * unit);
    canvas.width = w;
    canvas.height = hh;
    pxPerDeg = w / SPAN;
    // 360 degrees plus one window, starting half a window before north.
    strip.width = Math.ceil((360 + SPAN) * pxPerDeg) + 2;
    strip.height = hh;
    const s = strip.getContext('2d');
    s.textAlign = 'center';
    s.textBaseline = 'alphabetic';
    // The HUD's off-white at a few strengths with a tight dark edge, baked once (the edge holds the
    // thin marks on a noon sky); the CSS mask fades the tape at both ends.
    s.shadowColor = 'rgba(0, 0, 0, 0.9)';
    s.shadowBlur = Math.max(1, Math.round(unit));
    s.shadowOffsetY = Math.max(1, Math.round(unit * 0.5));
    s.fillStyle = ink;
    const foot = hh - Math.max(1, Math.round(unit));
    const line = Math.max(1, Math.round(unit));
    // The bearings along the top, the ticks hanging under them: every 5 degrees, taller every 15.
    for (let d = -SPAN / 2 - 5; d <= 360 + SPAN / 2 + 5; d += 5) {
      const deg = ((d % 360) + 360) % 360;
      const x = Math.round((d + SPAN / 2) * pxPerDeg);
      const major = deg % 45 === 0;
      const mid = deg % 15 === 0;
      const tall = Math.round((mid ? 5 : 3) * unit);
      s.globalAlpha = mid ? 0.82 : 0.6;
      s.fillRect(x, foot - tall, line, tall);
      if (!mid) continue;
      // Numbers every 15 degrees; the eight points by name, a strength up (one size: the label).
      s.font = `600 condensed ${Math.round(12 * unit)}px ${font}`;
      s.globalAlpha = major ? 0.9 : 0.66;
      s.fillText(major ? NAMES[deg / 45] : String(deg), x, Math.round(14 * unit));
    }
    s.globalAlpha = 1;
    lastWhole = -1;
    lastOffset = -1;
  }

  return {
    update(S) {
      if (S.u * S.dpr !== unit) bake(S);
      let bearing = (-S.view.yaw * RAD2DEG) % 360;
      if (bearing < 0) bearing += 360;
      // The carrier tick follows the carrier even on a frame the tape itself does not move.
      const bomb = S.game?.getBombState?.() || null;
      let tickDx = null;
      if (bomb && bomb.state === 'carried' && bomb.carrierId && bomb.carrierId !== S.localId && !S.game.isEnemy?.(bomb.carrierId)) {
        const c = S.game.getRemotePlayer?.(bomb.carrierId);
        if (c && c.alive) {
          let cb = (Math.atan2(c.x - S.view.x, -(c.z - S.view.z)) * RAD2DEG) % 360;
          if (cb < 0) cb += 360;
          let rel = cb - bearing;
          if (rel > 180) rel -= 360;
          if (rel < -180) rel += 360;
          // pxPerDeg is in device pixels (the baked tape); the tick's transform is CSS pixels.
          if (Math.abs(rel) <= SPAN / 2) tickDx = rel * pxPerDeg / (S.dpr || 1);
        }
      }
      const tKey = tickDx === null ? 'off' : String(Math.round(tickDx * 3));
      if (tKey !== tickKey) {
        tickKey = tKey;
        setTick(tickDx !== null);
        if (tickDx !== null) setTickX(translateX(Math.round(tickDx * 4)));
      }
      // The readout can change while the tape is still on the same pixel.
      const offset = Math.round(bearing * pxPerDeg);
      if (offset !== lastOffset) {
        lastOffset = offset;
        g.clearRect(0, 0, canvas.width, canvas.height);
        g.drawImage(strip, -offset, 0);
      }
      const whole = Math.round(bearing) % 360;
      if (whole !== lastWhole) {
        lastWhole = whole;
        setRead(bearingStr(whole));
      }
    },
    reset() {
      lastWhole = -1;
      lastOffset = -1;
      tickKey = '';
      setTick(false);
    },
  };
}
