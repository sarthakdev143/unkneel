// A top-down plan of a map drawn from its collision solids: the briefing
// graphic of the loading screen. North (-Z) is up. Drawn once per map and
// size on a 2D canvas; nothing here runs per frame.

import { TEAM } from '../../../../shared/constants.js';

const SLICE_LOW = 0.35;
const SLICE_HIGH = 2.4;
const GRID_M = 10;

function niceScale(maxMetres) {
  for (const m of [50, 25, 20, 10, 5]) if (m <= maxMetres) return m;
  return 5;
}

function centroid(spawns) {
  if (!spawns || spawns.length === 0) return null;
  let x = 0;
  let z = 0;
  for (const s of spawns) {
    x += s.x;
    z += s.z;
  }
  return { x: x / spawns.length, z: z / spawns.length };
}

/**
 * @param {HTMLCanvasElement} canvas sized by CSS; its backing store is set here
 * @param {import('../../../../shared/types.js').MapDef} mapDef
 * @param {{mode?: string, scale?: number}} [opts] scale = the shell's UI scale (font sizes)
 */
export function drawBlueprint(canvas, mapDef, opts = {}) {
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (cssW < 40 || cssH < 40 || !mapDef || !mapDef.bounds) return false;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const g = canvas.getContext('2d');
  if (!g) return false;
  const k = opts.scale || 1;
  const style = getComputedStyle(canvas);
  const token = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  const text = token('--bl-color-text', '#e6e8ea');
  const dim = token('--bl-color-text-dim', '#9aa1a7');
  const teamColor = { [TEAM.ALPHA]: token('--bl-color-alpha', '#b7a66a'), [TEAM.BRAVO]: token('--bl-color-bravo', '#6f86a8') };
  const display = token('--bl-font-display', 'sans-serif');

  const b = mapDef.bounds;
  const spanX = b.max[0] - b.min[0];
  const spanZ = b.max[2] - b.min[2];
  if (!(spanX > 0) || !(spanZ > 0)) return false;
  const pad = 28 * k;
  const s = Math.min((cssW - pad * 2) / spanX, (cssH - pad * 2) / spanZ);
  const ox = (cssW - spanX * s) / 2 - b.min[0] * s;
  const oz = (cssH - spanZ * s) / 2 - b.min[2] * s;
  const X = (x) => x * s + ox;
  const Z = (z) => z * s + oz;
  const px = (v) => Math.round(v) + 0.5;

  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, cssW, cssH);
  g.lineWidth = 1;

  // Survey grid and the boundary of the playable area.
  g.strokeStyle = text;
  g.globalAlpha = 0.05;
  g.beginPath();
  for (let x = Math.ceil(b.min[0] / GRID_M) * GRID_M; x <= b.max[0]; x += GRID_M) {
    g.moveTo(px(X(x)), Z(b.min[2]));
    g.lineTo(px(X(x)), Z(b.max[2]));
  }
  for (let z = Math.ceil(b.min[2] / GRID_M) * GRID_M; z <= b.max[2]; z += GRID_M) {
    g.moveTo(X(b.min[0]), px(Z(z)));
    g.lineTo(X(b.max[0]), px(Z(z)));
  }
  g.stroke();
  g.globalAlpha = 0.3;
  g.strokeRect(px(X(b.min[0])), px(Z(b.min[2])), Math.round(spanX * s), Math.round(spanZ * s));

  // Solids cut at chest height: structure first, then props as outlines.
  const base = b.min[1] > -2 ? Math.max(0, b.min[1]) : 0;
  const lo = base + SLICE_LOW;
  const hi = base + SLICE_HIGH;
  const structural = [];
  const props = [];
  for (const solid of mapDef.solids || []) {
    if (solid.kind === 'floor' || solid.kind === 'roof' || solid.kind === 'barrier' || solid.kind === 'trim') continue;
    if (solid.max[1] < lo || solid.min[1] > hi) continue;
    if (solid.max[0] < b.min[0] || solid.min[0] > b.max[0] || solid.max[2] < b.min[2] || solid.min[2] > b.max[2]) continue;
    (solid.kind === 'prop' ? props : structural).push(solid);
  }
  const rect = (solid) => [X(solid.min[0]), Z(solid.min[2]), Math.max(1, (solid.max[0] - solid.min[0]) * s), Math.max(1, (solid.max[2] - solid.min[2]) * s)];
  // Nothing is drawn past the boundary: perimeter walls and towers end at the frame.
  g.save();
  g.beginPath();
  g.rect(Math.round(X(b.min[0])), Math.round(Z(b.min[2])), Math.round(spanX * s) + 1, Math.round(spanZ * s) + 1);
  g.clip();
  g.fillStyle = text;
  g.globalAlpha = 0.2;
  for (const solid of structural) g.fillRect(...rect(solid));
  g.globalAlpha = 0.34;
  g.strokeStyle = text;
  for (const solid of structural) {
    const [x, y, w, h] = rect(solid);
    if (w > 3 && h > 3) g.strokeRect(px(x), px(y), Math.round(w), Math.round(h));
  }
  g.globalAlpha = 0.11;
  for (const solid of props) g.fillRect(...rect(solid));
  g.restore();

  // Call-outs never overlap: each label claims a rectangle, and a later one that
  // collides is nudged a line up or down, or left out when nothing is free.
  const fontPx = Math.round(12 * k);
  const lineH = fontPx + 5 * k;
  /** @type {Array<[number, number, number, number]>} claimed rectangles: left, top, right, bottom */
  const claimed = [];
  const free = (l, t, r, bt) => l >= 2 && r <= cssW - 2 && t >= 2 && bt <= cssH - 2 && !claimed.some((c) => l < c[2] && r > c[0] && t < c[3] && bt > c[1]);
  /** Draws `label` centred on (cx, cy) or the nearest free line; returns false when it had to be dropped. */
  function callout(label, cx, cy, steps) {
    const half = g.measureText(label).width / 2 + 5 * k;
    // Keep the label inside the canvas before looking for a free line.
    const x = Math.min(cssW - half - 2, Math.max(half + 2, cx));
    for (const step of steps) {
      const y = cy + step * lineH;
      if (!free(x - half, y - lineH / 2, x + half, y + lineH / 2)) continue;
      claimed.push([x - half, y - lineH / 2, x + half, y + lineH / 2]);
      g.fillText(label, x, y);
      return true;
    }
    return false;
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if ('letterSpacing' in g) g.letterSpacing = `${(1.6 * k).toFixed(1)}px`;

  // Team staging areas first (TDM only): they are what the player looks for.
  if (opts.mode !== 'ffa' && opts.mode !== 'gungame' && opts.mode !== 'laststanding' && opts.mode !== 'chamber' && mapDef.spawns) {
    g.font = `600 condensed ${fontPx}px ${display}`;
    for (const [team, list, label] of [[TEAM.ALPHA, mapDef.spawns.alpha, 'ALPHA'], [TEAM.BRAVO, mapDef.spawns.bravo, 'BRAVO']]) {
      const c = centroid(list);
      if (!c) continue;
      const cx = X(c.x);
      const cz = Z(c.z);
      const r = 5 * k;
      g.globalAlpha = 1;
      g.strokeStyle = teamColor[team];
      g.fillStyle = teamColor[team];
      g.strokeRect(px(cx - r), px(cz - r), Math.round(r * 2), Math.round(r * 2));
      g.fillRect(Math.round(cx - 1.5 * k), Math.round(cz - 1.5 * k), Math.round(3 * k), Math.round(3 * k));
      claimed.push([cx - r - 3 * k, cz - r - 3 * k, cx + r + 3 * k, cz + r + 3 * k]);
      callout(label, cx, cz + r + lineH / 2 + 3 * k, [0, 1, -2.4]);
    }
  }

  // Zone call-outs, the largest areas first.
  g.font = `600 condensed ${fontPx}px ${display}`;
  g.fillStyle = dim;
  g.globalAlpha = 0.95;
  const zones = (mapDef.zones || [])
    .filter((zone) => zone && zone.name && zone.min && zone.max)
    .map((zone) => ({ zone, area: (zone.max[0] - zone.min[0]) * (zone.max[1] - zone.min[1]) }))
    .sort((a, b) => b.area - a.area);
  for (const { zone } of zones) {
    const cx = X((zone.min[0] + zone.max[0]) / 2);
    const cz = Z((zone.min[1] + zone.max[1]) / 2);
    callout(String(zone.name).toUpperCase(), cx, cz, [0, -1, 1, -2, 2]);
  }

  // In the margin around the frame: a caption and the north mark above, the scale bar below.
  const left = Math.round(X(b.min[0]));
  const right = Math.round(X(b.max[0]));
  const top = Math.round(Z(b.min[2]));
  const bottom = Math.round(Z(b.max[2]));
  g.globalAlpha = 0.8;
  g.strokeStyle = dim;
  g.fillStyle = dim;
  g.font = `600 condensed ${fontPx}px ${display}`;
  g.textAlign = 'left';
  g.fillText(`SITE PLAN  /  ${Math.round(spanX)} X ${Math.round(spanZ)} M`, left, top - 13 * k);
  g.textAlign = 'right';
  g.fillText('N', right - 14 * k, top - 13 * k);
  g.beginPath();
  g.moveTo(right - 4 * k, top - 19 * k);
  g.lineTo(right - 8 * k, top - 9 * k);
  g.lineTo(right, top - 9 * k);
  g.closePath();
  g.fill();
  const metres = niceScale((cssW * 0.25) / s);
  const barW = Math.round(metres * s);
  const by = bottom + 16 * k;
  g.beginPath();
  g.moveTo(px(left), by - 4 * k);
  g.lineTo(px(left), px(by));
  g.lineTo(px(left + barW), px(by));
  g.lineTo(px(left + barW), by - 4 * k);
  g.stroke();
  g.textAlign = 'left';
  g.fillText(`${metres} M`, left + barW + 8 * k, by - 2 * k);
  g.globalAlpha = 1;
  return true;
}
