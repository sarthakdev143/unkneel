// Compass tape with a bearing readout, under the score header. The tape is
// drawn once into a strip a little over 360 degrees long; a frame is a single
// blit at the offset of the current bearing, and only when the bearing moved.
// Bearing = (-yaw in degrees) mod 360: 0 is north (-Z), 90 east (+X).
// The scale reads at a glance: bold cardinal letters (N in amber), smaller
// intercardinals, and a quiet degree number every 30 degrees; nothing else.

import { h, textCell, bearingStr } from './util.js';

/** Visible window in px at scale 1, and how many degrees it spans. */
const WIDTH = 340;
const HEIGHT = 28;
const SPAN = 130;
const RAD2DEG = 180 / Math.PI;
const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

/** What a bearing carries on the tape. */
export const MARK = Object.freeze({ CARDINAL: 'cardinal', INTER: 'inter', DEGREE: 'degree' });

/**
 * The label at a whole-degree bearing (any integer; it wraps), or null for none: a cardinal letter
 * every 90 degrees, an intercardinal between them, a degree number every 30 otherwise.
 * @param {number} d
 * @returns {{kind: string, text: string}|null}
 */
export function compassLabel(d) {
  const deg = ((Math.round(d) % 360) + 360) % 360;
  if (deg % 90 === 0) return { kind: MARK.CARDINAL, text: NAMES[deg / 45] };
  if (deg % 45 === 0) return { kind: MARK.INTER, text: NAMES[deg / 45] };
  if (deg % 30 === 0) return { kind: MARK.DEGREE, text: String(deg) };
  return null;
}

/** Type for each kind of label: [weight, size at scale 1, colour]. */
const LABEL_STYLE = {
  [MARK.CARDINAL]: [700, 13, '#f2f3f5'],
  [MARK.INTER]: [600, 10, 'rgba(242, 243, 245, 0.92)'],
  [MARK.DEGREE]: [600, 9, 'rgba(242, 243, 245, 0.5)'],
};
const NORTH = '#f2b84b';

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
    // Every tick and label carries its own tight shadow over the glass strip behind the tape
    // (hud.css); the CSS mask fades the tape out at both ends.
    s.shadowColor = 'rgba(0, 0, 0, 0.9)';
    s.shadowBlur = 3 * unit;
    s.shadowOffsetY = Math.max(1, Math.round(unit));
    const base = hh - Math.round(3 * unit);
    const line = Math.max(1, Math.round(unit));
    // Whole multiples of 15 degrees from just before the window's left edge at north.
    for (let d = Math.floor((-SPAN / 2 - 15) / 15) * 15; d <= 360 + SPAN / 2 + 15; d += 15) {
      const deg = ((d % 360) + 360) % 360;
      const x = Math.round((d + SPAN / 2) * pxPerDeg);
      const mark = compassLabel(deg);
      const major = deg % 45 === 0;
      const tall = (major ? 6 : 3.5) * unit;
      s.fillStyle = deg === 0 ? NORTH : major ? 'rgba(242, 243, 245, 0.9)' : 'rgba(242, 243, 245, 0.5)';
      s.fillRect(x - (line >> 1), base - tall, line, tall);
      if (!mark) continue;
      const [weight, size, colour] = LABEL_STYLE[mark.kind];
      s.font = `${weight} ${Math.round(size * unit)}px ${FONT}`;
      s.fillStyle = deg === 0 ? NORTH : colour;
      s.fillText(mark.text, x, base - 8.5 * unit);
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
