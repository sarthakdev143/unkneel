// Compass tape with a bearing readout, under the score header. The tape is
// drawn once into a strip a little over 360 degrees long; a frame is a single
// blit at the offset of the current bearing, and only when the bearing moved.
// Bearing = (-yaw in degrees) mod 360: 0 is north (-Z), 90 east (+X).

import { h, textCell, bearingStr } from './util.js';

/** Visible window in px at scale 1, and how many degrees it spans. */
const WIDTH = 340;
const HEIGHT = 26;
const SPAN = 130;
const RAD2DEG = 180 / Math.PI;
const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

export function createCompass(hud) {
  const el = h('div', 'hud-compass', hud.top);
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', 'hud-compass__tape', el));
  const g = canvas.getContext('2d');
  h('i', 'hud-compass__mark', el);
  const read = h('div', 'hud-compass__read', el);
  const setRead = textCell(read, '000');
  const strip = document.createElement('canvas');

  let unit = 0;
  let pxPerDeg = 1;
  let lastKey = -1;

  function bake(S) {
    unit = S.k * S.dpr;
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
    // No band behind the scale: every tick and label carries its own soft shadow (the CSS mask
    // fades the tape out at both ends).
    s.shadowColor = 'rgba(0, 0, 0, 0.85)';
    s.shadowBlur = 4 * unit;
    s.shadowOffsetY = Math.max(1, Math.round(unit));
    const base = hh - Math.round(2 * unit);
    const line = Math.max(1, Math.round(unit));
    for (let d = -SPAN / 2 - 5; d <= 360 + SPAN / 2 + 5; d += 5) {
      const deg = ((d % 360) + 360) % 360;
      const x = Math.round((d + SPAN / 2) * pxPerDeg);
      const major = deg % 45 === 0;
      const mid = deg % 15 === 0;
      const tall = (major ? 8 : mid ? 6 : 3.5) * unit;
      s.fillStyle = major ? '#f2f3f5' : mid ? 'rgba(242, 243, 245, 0.88)' : 'rgba(242, 243, 245, 0.62)';
      s.fillRect(x, base - tall, line, tall);
      if (!mid) continue;
      const name = major ? NAMES[deg / 45] : String(deg);
      const cardinal = major && deg % 90 === 0;
      s.font = `${cardinal ? 700 : 600} ${Math.round((cardinal ? 14 : major ? 12 : 11) * unit)}px ${FONT}`;
      const y = base - 10.5 * unit;
      s.fillStyle = deg === 0 ? '#f2b84b' : cardinal ? '#f2f3f5' : major ? 'rgba(242, 243, 245, 0.94)' : 'rgba(242, 243, 245, 0.84)';
      s.fillText(name, x, y);
    }
    lastKey = -1;
  }

  return {
    update(S) {
      if (S.k * S.dpr !== unit) bake(S);
      let bearing = (-S.view.yaw * RAD2DEG) % 360;
      if (bearing < 0) bearing += 360;
      // Quantise to a third of a device pixel: finer steps cannot be seen.
      const key = Math.round(bearing * pxPerDeg * 3);
      if (key === lastKey) return;
      lastKey = key;
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.drawImage(strip, -Math.round(bearing * pxPerDeg), 0);
      const whole = Math.round(bearing) % 360;
      setRead(bearingStr(whole));
    },
    reset() {
      lastKey = -1;
    },
  };
}
