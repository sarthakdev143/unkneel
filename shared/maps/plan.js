// Plan-view drawing of a MapDef as an SVG string: the map author's eyes while
// the 3D pipeline (viewer, environment, materials) is still being built.
// North (-Z) is up, east (+X) is right. Everything is classified by its height
// above the slice floor so lanes, cover spacing and sight lines read at a
// glance. Pure string building: no DOM, no Node APIs (write the result with
// fs in a one-liner, see CONTRACT section 12, recipe P).

import { SOLID } from '../constants.js';
import { PROPS } from '../props.js';

/** @typedef {import('../types.js').MapDef} MapDef */

const hex = (c) => `#${(c >>> 0).toString(16).padStart(6, '0').slice(-6)}`;
const f = (v) => (Math.round(v * 100) / 100).toString();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const STYLE = `
text{font-family:Arial,Helvetica,sans-serif;fill:#dfe3e6}
.floor{stroke:#0006;stroke-width:.5}
.low{fill:#b9a25a;stroke:#3a3320;stroke-width:1}
.half{fill:#d98a3a;stroke:#3a2410;stroke-width:1}
.full{fill:#3b4046;stroke:#0b0d0f;stroke-width:1}
.step{fill:#4f8f8a;stroke:#12302e;stroke-width:.6}
.prop{stroke:#e8a33d;stroke-width:1.4}
.pass{fill:none;stroke:#7fd0ff;stroke-width:1.4;stroke-dasharray:4 3}
.barrier{fill:none;stroke:#e5533c;stroke-width:1;stroke-dasharray:2 3}
.over{fill:#b48cff14;stroke:#b48cff;stroke-width:1;stroke-dasharray:6 4}
.zone{fill:none;stroke:#ffffff55;stroke-width:1;stroke-dasharray:10 6}
.zonet{fill:#ffffff66;font-size:15px;font-weight:700;letter-spacing:2px}
.grid{stroke:#ffffff14;stroke-width:1}
.axis{font-size:10px;fill:#8d959b}
.lbl{font-size:8.5px;fill:#f2f4f5;paint-order:stroke;stroke:#000a;stroke-width:2.2px}
.door{stroke:#7fe08a;stroke-width:3}
.window{stroke:#62c8ff;stroke-width:3}
.light{fill:#ffe27a;stroke:#5a4a00;stroke-width:.8}
.alpha{fill:#b7a66a;stroke:#000;stroke-width:1}
.bravo{fill:#6f86a8;stroke:#000;stroke-width:1}
.ffa{fill:#f2f4f5;stroke:#000;stroke-width:1}
.deco{fill:none;stroke:#9aa1a7;stroke-width:.8}
`;

/**
 * Draw a plan of the map, or of one storey of it.
 * @param {MapDef} mapDef
 * @param {Object} [opts]
 * @param {number} [opts.y] height of the floor this plan is drawn for (default 0). Solids are
 *   classed by how far their top rises above it: floor (<= 0.3 m), low (<= 0.6, steps over),
 *   half cover (<= 1.3, jumpable / crouch cover), full cover (taller). Anything that starts
 *   1.9 m or more above it is drawn as a dashed "overhead" outline; anything whose top is more
 *   than 0.5 m below it is skipped unless nothing else covers the ground.
 * @param {number} [opts.height] thickness of the slice above `y` that is considered (default 3)
 * @param {number} [opts.scale] pixels per metre (default 14)
 * @param {number} [opts.grid] grid spacing in metres (default 5)
 * @param {boolean} [opts.labels] prop / height labels (default true)
 * @param {string} [opts.title]
 * @returns {string} a complete standalone SVG document
 */
export function mapPlanSvg(mapDef, opts = {}) {
  const base = opts.y !== undefined ? opts.y : 0;
  const sliceTop = base + (opts.height !== undefined ? opts.height : 3);
  const S = opts.scale || 14;
  const gridStep = opts.grid || 5;
  const labels = opts.labels !== false;
  const b = mapDef.bounds;
  const pad = 2.5;
  const minX = b.min[0] - pad;
  const minZ = b.min[2] - pad;
  const W = (b.max[0] - b.min[0] + pad * 2) * S;
  const H = (b.max[2] - b.min[2] + pad * 2) * S;
  const HEAD = 34;
  const FOOT = 46;
  const X = (x) => f((x - minX) * S);
  const Z = (z) => f((z - minZ) * S + HEAD);
  const rect = (s, cls, extra = '') =>
    `<rect class="${cls}" x="${X(s.min[0])}" y="${Z(s.min[2])}" width="${f((s.max[0] - s.min[0]) * S)}" height="${f((s.max[2] - s.min[2]) * S)}"${extra}/>`;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${f(W)}" height="${f(H + HEAD + FOOT)}" viewBox="0 0 ${f(W)} ${f(H + HEAD + FOOT)}">`);
  out.push(`<style>${STYLE}</style>`);
  out.push(`<rect width="100%" height="100%" fill="#15191c"/>`);

  // ---- solids ---------------------------------------------------------------
  const floors = [];
  const bodies = [];
  const overhead = [];
  const outlines = [];
  mapDef.solids.forEach((s, i) => {
    if (s.max[0] < minX || s.min[0] > b.max[0] + pad || s.max[2] < minZ || s.min[2] > b.max[2] + pad) return;
    const playerPass = (s.flags & SOLID.PLAYER_PASS) !== 0;
    const bulletPass = (s.flags & SOLID.BULLET_PASS) !== 0;
    if (playerPass) return; // trim: nothing collides with it
    if (s.flags & SOLID.CLIP) return; // player clip: over wall tops and in windows, not a wall of its own
    if (s.kind === 'barrier') {
      if (s.min[1] < sliceTop && s.max[1] > base && s.min[0] >= b.min[0] - 0.01 && s.max[0] <= b.max[0] + 0.01 && s.min[2] >= b.min[2] - 0.01 && s.max[2] <= b.max[2] + 0.01) outlines.push(rect(s, 'barrier'));
      return;
    }
    if (s.min[1] >= sliceTop || s.max[1] < base - 0.5) {
      if (s.max[1] < base - 0.5 && base <= 0.5) floors.push({ s, i });
      return;
    }
    if (s.min[1] >= base + 1.9) {
      overhead.push(rect(s, 'over'));
      return;
    }
    const h = s.max[1] - base;
    if (h <= 0.3) floors.push({ s, i });
    else bodies.push({ s, i, h, bulletPass });
  });
  floors.sort((p, q) => p.s.max[1] - q.s.max[1]);
  for (const { s } of floors) out.push(rect(s, 'floor', ` fill="${hex(s.tint)}" fill-opacity=".55"`));
  // grid over the floors, under the obstacles
  for (let x = Math.ceil(b.min[0] / gridStep) * gridStep; x <= b.max[0]; x += gridStep) {
    out.push(`<line class="grid" x1="${X(x)}" y1="${Z(b.min[2])}" x2="${X(x)}" y2="${Z(b.max[2])}"/><text class="axis" x="${X(x)}" y="${f(HEAD + 12)}" text-anchor="middle">${x}</text>`);
  }
  for (let z = Math.ceil(b.min[2] / gridStep) * gridStep; z <= b.max[2]; z += gridStep) {
    out.push(`<line class="grid" x1="${X(b.min[0])}" y1="${Z(z)}" x2="${X(b.max[0])}" y2="${Z(z)}"/><text class="axis" x="4" y="${f(+Z(z) + 3)}">${z}</text>`);
  }
  for (const z of mapDef.zones) {
    out.push(`<rect class="zone" x="${X(z.min[0])}" y="${Z(z.min[1])}" width="${f((z.max[0] - z.min[0]) * S)}" height="${f((z.max[1] - z.min[1]) * S)}"/>`);
    out.push(`<text class="zonet" x="${X((z.min[0] + z.max[0]) / 2)}" y="${Z((z.min[1] + z.max[1]) / 2)}" text-anchor="middle">${esc(z.name)}</text>`);
  }
  bodies.sort((p, q) => p.h - q.h);
  for (const { s, h, bulletPass } of bodies) {
    const isProp = (s.flags & SOLID.PROP) !== 0;
    let cls = (s.flags & SOLID.STEP) !== 0 ? 'step' : h <= 0.6 ? 'low' : h <= 1.3 ? 'half' : 'full';
    if (bulletPass) cls = 'pass';
    else if (isProp) cls += ' prop';
    out.push(rect(s, cls));
    if (labels && !isProp && cls !== 'step' && cls !== 'full' && (s.max[0] - s.min[0]) * S > 22) {
      out.push(`<text class="lbl" x="${X((s.min[0] + s.max[0]) / 2)}" y="${f(+Z((s.min[2] + s.max[2]) / 2) + 3)}" text-anchor="middle">${f(h)}</text>`);
    }
  }
  out.push(...outlines, ...overhead);

  // ---- openings, ramps ------------------------------------------------------
  for (const o of mapDef.openings) {
    const bottom = o.y - o.height / 2;
    if (bottom >= sliceTop || o.y + o.height / 2 <= base) continue;
    const hw = o.width / 2;
    const [x1, z1, x2, z2] = o.axis === 'x' ? [o.x - hw, o.z, o.x + hw, o.z] : [o.x, o.z - hw, o.x, o.z + hw];
    out.push(`<line class="${o.kind === 'door' ? 'door' : 'window'}" x1="${X(x1)}" y1="${Z(z1)}" x2="${X(x2)}" y2="${Z(z2)}"/>`);
  }
  for (const r of mapDef.ramps) {
    if (r.min[1] >= sliceTop || r.max[1] < base) continue;
    const cx = (r.min[0] + r.max[0]) / 2;
    const cz = (r.min[2] + r.max[2]) / 2;
    const dx = r.dir === '+x' ? 1 : r.dir === '-x' ? -1 : 0;
    const dz = r.dir === '+z' ? 1 : r.dir === '-z' ? -1 : 0;
    const len = (dx !== 0 ? r.max[0] - r.min[0] : r.max[2] - r.min[2]) * 0.4;
    out.push(`<line x1="${X(cx - dx * len)}" y1="${Z(cz - dz * len)}" x2="${X(cx + dx * len)}" y2="${Z(cz + dz * len)}" stroke="#e6fffb" stroke-width="2" marker-end="url(#up)"/>`);
  }
  out.push(`<defs><marker id="up" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#e6fffb"/></marker></defs>`);

  // ---- props ----------------------------------------------------------------
  mapDef.props.forEach((p) => {
    const def = PROPS[p.type];
    if (!def || p.y >= sliceTop || p.y + def.size[1] < base) return;
    if (!def.collide) out.push(`<circle class="deco" cx="${X(p.x)}" cy="${Z(p.z)}" r="${f(Math.max(2.5, Math.min(def.size[0], def.size[2]) * S * 0.5))}"/>`);
    if (labels) out.push(`<text class="lbl" x="${X(p.x)}" y="${f(+Z(p.z) + 3)}" text-anchor="middle">${esc(p.type)}</text>`);
  });

  // ---- lights, spawns ---------------------------------------------------------
  for (const l of mapDef.lights) {
    if (l.pos[1] < base || l.pos[1] >= base + 8) continue;
    out.push(`<circle class="light" cx="${X(l.pos[0])}" cy="${Z(l.pos[2])}" r="4"/>`);
  }
  for (const key of ['ffa', 'alpha', 'bravo']) {
    mapDef.spawns[key].forEach((sp, i) => {
      if (sp.y < base - 0.3 || sp.y >= sliceTop) return;
      const deg = (-sp.yaw * 180) / Math.PI; // yaw 0 faces north (up); positive yaw turns left
      out.push(`<g transform="translate(${X(sp.x)},${Z(sp.z)}) rotate(${f(deg)})"><path class="${key}" d="M0,-9 L6,6 L0,3 L-6,6 z"/></g>`);
      if (labels) out.push(`<text class="lbl" x="${f(+X(sp.x) + 8)}" y="${f(+Z(sp.z) - 6)}">${key[0].toUpperCase()}${i}</text>`);
    });
  }
  out.push(`<rect x="${X(b.min[0])}" y="${Z(b.min[2])}" width="${f((b.max[0] - b.min[0]) * S)}" height="${f((b.max[2] - b.min[2]) * S)}" fill="none" stroke="#e6e8ea" stroke-width="1.5"/>`);

  // ---- title, legend --------------------------------------------------------
  const title = opts.title || `${mapDef.name} (${mapDef.id})  floor y = ${f(base)} m  ${f(b.max[0] - b.min[0])} x ${f(b.max[2] - b.min[2])} m  solids ${mapDef.solids.length}  props ${mapDef.props.length}`;
  out.push(`<text x="8" y="20" font-size="15" font-weight="700">${esc(title)}</text>`);
  out.push(`<text x="${f(W - 8)}" y="20" font-size="13" text-anchor="end">N is up (-Z)   +X is right</text>`);
  const ly = H + HEAD + 16;
  const legend = [
    ['low', 'low <= 0.6'], ['half', 'half cover <= 1.3'], ['full', 'full cover'], ['step', 'steps / ramp'], ['half prop', 'prop (amber edge)'],
    ['pass', 'bullets pass'], ['barrier', 'invisible barrier'], ['over', 'overhead'],
  ];
  let lx = 8;
  for (const [cls, text] of legend) {
    out.push(`<rect class="${cls}" x="${lx}" y="${f(ly - 10)}" width="16" height="12"/><text x="${lx + 21}" y="${f(ly)}" font-size="11">${esc(text)}</text>`);
    lx += 34 + text.length * 6;
  }
  out.push(`<text x="8" y="${f(ly + 20)}" font-size="11">door green, window blue, light yellow dot, spawns: alpha tan, bravo blue, ffa white (arrow = facing). 1 grid square = ${gridStep} m. Numbers on cover = height in metres.</text>`);
  out.push('</svg>');
  return out.join('\n');
}
