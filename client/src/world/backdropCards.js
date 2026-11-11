// Painted trees for the backdrop: a canvas atlas of tree portraits and upright
// alpha-tested cards. They only ever stand beyond the walls (16 m and more
// away), where a painted crown built from thousands of leaf-sized dabs, with
// sky showing through it, reads as a tree; a handful of polygons does not.
//
// Atlas, 1024 x 1024, cells of 256:
//   row 0  spruce, spruce, broadleaf, broadleaf
//   row 1  scrub, palm, palm, dead tree
//   row 2  two tree lines (512 wide), composed from the portraits of rows 0 and 3
//   row 3  pine, pine, broadleaf, broadleaf
// Painters are generators (they yield every few hundred dabs) so the map build
// can spread the painting over time slices.

import * as THREE from 'three';
import { createRng } from './util.js';

const CELL = 256;
const SIZE = 1024;
/** kind, column, row, width in cells */
const LAYOUT = [
  ['conifer', 0, 0, 1, 'spruce'], ['conifer', 1, 0, 1, 'spruce'], ['broadleaf', 2, 0, 1, 'broadleaf'], ['broadleaf', 3, 0, 1, 'broadleaf'],
  ['scrub', 0, 1, 1, 'scrub'], ['palm', 1, 1, 1, 'palm'], ['palm', 2, 1, 1, 'palm'], ['dead', 3, 1, 1, 'dead'],
  ['conifer', 0, 3, 1, 'pine'], ['conifer', 1, 3, 1, 'pine'], ['broadleaf', 2, 3, 1, 'broadleaf'], ['broadleaf', 3, 3, 1, 'broadleaf'],
  ['treeline', 0, 2, 2, 'treeline'], ['treeline', 2, 2, 2, 'treeline'],
];
/** Cells a tree line is composed from: [column, row] of the single-tree portraits. */
const LINE_TREES = [[0, 0], [1, 0], [2, 0], [3, 0], [0, 3], [1, 3], [2, 3], [3, 3]];

const rgba = (r, g, b, a = 1) => `rgba(${Math.max(0, Math.min(255, Math.round(r)))},${Math.max(0, Math.min(255, Math.round(g)))},${Math.max(0, Math.min(255, Math.round(b)))},${a})`;

function trunk(g, rng, x, y0, y1, w0, w1, tone, lean = (rng() - 0.5) * 14) {
  g.beginPath();
  g.moveTo(x - w0, y0);
  g.quadraticCurveTo(x - w0 * 0.7 + lean * 0.5, (y0 + y1) / 2, x - w1 + lean, y1);
  g.lineTo(x + w1 + lean, y1);
  g.quadraticCurveTo(x + w0 * 0.7 + lean * 0.5, (y0 + y1) / 2, x + w0, y0);
  g.closePath();
  g.fillStyle = rgba(tone[0], tone[1], tone[2]);
  g.fill();
  // Lit edge.
  g.strokeStyle = rgba(tone[0] * 1.45, tone[1] * 1.4, tone[2] * 1.35, 0.5);
  g.lineWidth = 1.1;
  g.beginPath();
  g.moveTo(x - w0 * 0.5, y0);
  g.quadraticCurveTo(x - w0 * 0.3 + lean * 0.5, (y0 + y1) / 2, x - w1 * 0.4 + lean, y1);
  g.stroke();
  return lean;
}

/**
 * One mass of leaves: `count` leaf-sized dabs spread over an ellipse, thinning
 * toward its edge so the outline is ragged and sky shows through. Shadow dabs
 * first, then the lit ones: light comes from the upper left and each dab takes
 * the tone of the part of the mass it sits on. A generator: yields every 64
 * dabs.
 */
function* leafMass(g, rng, cx, cy, rx, ry, base, count, size = 2.6) {
  for (let pass = 0; pass < 2; pass++) {
    const n = Math.round(count * (pass === 0 ? 1 : 0.85));
    for (let i = 0; i < n; i++) {
      if ((i & 63) === 63) yield;
      const a = rng() * Math.PI * 2;
      // Denser in the middle, a loose fringe outside.
      const d = Math.pow(rng(), 0.62) * (pass === 0 ? 1.06 : 0.94);
      const ux = Math.cos(a) * d;
      const uy = Math.sin(a) * d;
      const x = cx + ux * rx;
      const y = cy + uy * ry;
      // Height of the dome over this point, and the light on it.
      const up = Math.sqrt(Math.max(0, 1 - Math.min(1, ux * ux + uy * uy)));
      let light = 0.5 + 0.5 * Math.max(0, -ux * 0.42 - uy * 0.62 + up * 0.5);
      light = pass === 0 ? 0.24 + light * 0.3 : 0.4 + light * 0.66;
      light *= 0.86 + rng() * 0.28;
      // A few leaves have turned: yellower, or brown.
      const turn = rng();
      const r = base[0] * light * (turn > 0.9 ? 1.25 : 1);
      const gg = base[1] * light * (turn > 0.96 ? 0.86 : 1);
      const b = base[2] * light * 0.94;
      const s = size * (0.6 + rng() * 0.9) * (pass === 0 ? 1.25 : 1);
      g.fillStyle = rgba(r, gg, b);
      g.beginPath();
      g.ellipse(x, y, s * (1 + rng() * 0.7), s * 0.72, rng() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
  }
}

/** Holes of sky eaten into what has been painted, so the crown is not a solid shape. */
function skyHoles(g, rng, cx, cy, rx, ry, count) {
  g.save();
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const d = 0.45 + rng() * 0.6;
    g.beginPath();
    g.ellipse(cx + Math.cos(a) * rx * d, cy + Math.sin(a) * ry * d, 1.5 + rng() * 4.5, 1.2 + rng() * 3, rng() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

const PAINTERS = {
  /**
   * Spruce: a dark core round the stem and many irregular boughs of needle dabs, each of its own
   * length and droop, so the outline is ragged and no two whorls line up into tiers.
   */
  *spruce(g, rng) {
    const base = [50 + rng() * 14, 68 + rng() * 14, 48 + rng() * 10];
    const lean = (rng() - 0.5) * 8;
    trunk(g, rng, 128, 254, 30, 4.2, 0.8, [70, 58, 46], lean);
    const top = 12 + rng() * 10;
    const bottom = 216 + rng() * 14;
    const spread = 56 + rng() * 20;
    const half = (t) => 3 + spread * Math.pow(t, 0.8);
    // The shaded inside of the crown.
    g.fillStyle = rgba(base[0] * 0.34, base[1] * 0.36, base[2] * 0.36);
    g.beginPath();
    g.moveTo(128 + lean, top);
    for (let k = 0; k <= 10; k++) g.lineTo(128 + lean * (1 - k / 10) + half(k / 10) * 0.62 * (0.85 + rng() * 0.3), top + ((bottom - top) * k) / 10);
    for (let k = 10; k >= 0; k--) g.lineTo(128 + lean * (1 - k / 10) - half(k / 10) * 0.62 * (0.85 + rng() * 0.3), top + ((bottom - top) * k) / 10);
    g.closePath();
    g.fill();
    yield;
    let y = top + 6;
    let row = 0;
    while (y < bottom) {
      const t = (y - top) / (bottom - top);
      const x0 = 128 + lean * (1 - t);
      for (const side of [-1, 1]) {
        if (rng() < 0.14) continue;
        const len = half(t) * (0.5 + rng() * 0.62);
        const droop = 3 + len * (0.12 + rng() * 0.3);
        const y0 = y + (rng() - 0.5) * 6;
        const steps = Math.max(3, Math.round(len / 3));
        for (let pass = 0; pass < 2; pass++) {
          for (let i = 0; i <= steps; i++) {
            const k = i / steps;
            const bx = x0 + side * len * k;
            const by = y0 + droop * k * k - (pass ? 2 : 0) + (rng() - 0.5) * 3;
            let light = pass === 0 ? 0.4 + rng() * 0.2 : 0.7 + rng() * 0.34 + (side < 0 ? 0.12 : 0);
            light *= 0.9 + 0.2 * (1 - t);
            const s = (3.3 - 1.5 * k) * (0.75 + rng() * 0.55) * (pass ? 0.8 : 1.15);
            g.fillStyle = rgba(base[0] * light, base[1] * light, base[2] * light);
            g.beginPath();
            // Needles hang: the dabs are longer down the bough than across it.
            g.ellipse(bx, by + (pass ? 0 : 2), s * 1.45, s * 0.8, side * (0.2 + 0.6 * k) + (rng() - 0.5) * 0.5, 0, Math.PI * 2);
            g.fill();
            if (pass === 0 && rng() < 0.45) {
              // A hanging spray under the bough.
              g.beginPath();
              g.ellipse(bx + (rng() - 0.5) * 3, by + 4 + rng() * 4, s * 0.7, s * 1.3, 0, 0, Math.PI * 2);
              g.fill();
            }
          }
        }
        // The bough's tip: a few loose needles past its end.
        g.strokeStyle = rgba(base[0] * 0.8, base[1] * 0.8, base[2] * 0.8);
        g.lineWidth = 1;
        for (let n = 0; n < 3; n++) {
          g.beginPath();
          g.moveTo(x0 + side * len, y0 + droop);
          g.lineTo(x0 + side * (len + 2 + rng() * 5), y0 + droop + (rng() - 0.3) * 6);
          g.stroke();
        }
      }
      // Closer together than a bough is thick: the rows overlap instead of stacking.
      y += 3.6 + t * 4.4 + rng() * 2.4;
      row++;
      if ((row & 1) === 0) yield;
    }
    // Leader.
    g.strokeStyle = rgba(base[0] * 0.7, base[1] * 0.7, base[2] * 0.7);
    g.lineWidth = 2;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(128 + lean, top + 12);
    g.lineTo(128 + lean + (rng() - 0.5) * 2, top - 6);
    g.stroke();
  },
  /** Pine: a long bare stem, the crown a stack of overlapping needle masses high on crooked limbs. */
  *pine(g, rng) {
    const base = [64 + rng() * 14, 82 + rng() * 12, 58 + rng() * 10];
    const lean = trunk(g, rng, 128, 254, 44, 5.5, 2.2, [112, 78, 56]);
    g.strokeStyle = rgba(96, 68, 50);
    g.lineCap = 'round';
    const pads = 9 + Math.floor(rng() * 4);
    const low = 132 + rng() * 26;
    for (let i = 0; i < pads; i++) {
      const k = i / (pads - 1);
      const side = i % 2 ? 1 : -1;
      const y = low - k * (low - 34) + (rng() - 0.5) * 10;
      // Widest a third of the way up the crown, drawn in toward the top.
      const reach = (16 + 40 * Math.sin(Math.PI * Math.min(1, 0.25 + k * 0.8))) * (0.5 + rng() * 0.7);
      const x = 128 + lean * (0.55 + 0.45 * k) + side * reach;
      g.lineWidth = 3 - 1.6 * k;
      g.beginPath();
      g.moveTo(128 + lean * (0.5 + 0.4 * k), y + 18 + rng() * 8);
      g.quadraticCurveTo(128 + lean + side * reach * 0.4, y + 12, x, y + 4);
      g.stroke();
      yield* leafMass(g, rng, x, y, 26 + rng() * 14, 13 + rng() * 7, base, 170, 2.3);
      yield;
    }
    yield* leafMass(g, rng, 128 + lean, 30, 26 + rng() * 10, 15, base, 160, 2.3);
    skyHoles(g, rng, 128 + lean, 86, 60, 56, 16);
  },
  /** Broadleaf: a stout stem forking low, boughs carrying a crown of overlapping leaf masses with sky between them. */
  *broadleaf(g, rng) {
    // Green to olive: the red never passes the green, or the tree reads as dead.
    const green = 88 + rng() * 18;
    const base = [green - 8 - rng() * 16, green, 52 + rng() * 12];
    const fork = 176 + rng() * 34;
    const lean = trunk(g, rng, 128, 254, fork, 9 + rng() * 3.5, 5, [84, 70, 56]);
    const crownX = 128 + lean + (rng() - 0.5) * 12;
    const crownY = 100 + rng() * 12;
    const rx = 84 + rng() * 14;
    const ry = 68 + rng() * 10;
    const masses = [];
    const n = 13 + Math.floor(rng() * 5);
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * 0.74;
      // Flatter underneath than on top, like a crown that has been browsed and shaded from below.
      masses.push({ x: crownX + Math.cos(a) * rx * d, y: crownY + Math.sin(a) * ry * d * (Math.sin(a) > 0 ? 0.7 : 1), r: 24 + rng() * 20 });
    }
    // Boughs first: they show in the gaps.
    g.strokeStyle = rgba(74, 62, 50);
    g.lineCap = 'round';
    for (const m of masses) {
      g.lineWidth = 1.6 + rng() * 3.2;
      g.beginPath();
      g.moveTo(128 + lean * 0.8, fork + 8 - rng() * 12);
      g.quadraticCurveTo((128 + lean + m.x) / 2 + (rng() - 0.5) * 20, (fork + m.y) / 2 + 10, m.x, m.y + 4);
      g.stroke();
    }
    yield;
    // Back to front: the lower masses are painted first and lie in the shade of the upper ones.
    masses.sort((p, q) => q.y - p.y);
    for (let i = 0; i < masses.length; i++) {
      const m = masses[i];
      const shade = 0.74 + 0.26 * (i / masses.length);
      yield* leafMass(g, rng, m.x, m.y, m.r * (1.05 + rng() * 0.35), m.r * (0.72 + rng() * 0.2), [base[0] * shade, base[1] * shade, base[2] * shade], 160 + Math.round(m.r * 3.4), 2.4);
      yield;
    }
    skyHoles(g, rng, crownX, crownY, rx, ry, 30);
  },
  /** Scrub: a bank of low bushes standing on the ground, dry stems poking out of the top. */
  *scrub(g, rng) {
    const base = [104 + rng() * 22, 110 + rng() * 16, 72 + rng() * 12];
    g.strokeStyle = rgba(70, 60, 44, 0.9);
    g.lineWidth = 1.2;
    for (let i = 0; i < 26; i++) {
      const x = 24 + rng() * 208;
      g.beginPath();
      g.moveTo(x, 240);
      g.lineTo(x + (rng() - 0.5) * 30, 168 - rng() * 30);
      g.stroke();
    }
    for (let i = 0; i < 6; i++) yield* leafMass(g, rng, 34 + i * 38 + rng() * 12, 228 - rng() * 10, 32 + rng() * 14, 22 + rng() * 14, base, 170, 2.4);
    skyHoles(g, rng, 128, 206, 112, 22, 22);
  },
  *palm(g, rng) {
    const lean = trunk(g, rng, 128, 254, 74, 6, 4, [128, 106, 80]);
    // Trunk rings.
    g.strokeStyle = 'rgba(46,36,26,0.55)';
    g.lineWidth = 1;
    for (let y = 250; y > 80; y -= 7) {
      const t = (254 - y) / 180;
      g.beginPath();
      g.moveTo(128 - 6 + lean * t * t - 1, y);
      g.lineTo(128 + 6 + lean * t * t + 1, y - 2);
      g.stroke();
    }
    const cx = 128 + lean;
    const cy = 74;
    const fronds = 13;
    for (let i = 0; i < fronds; i++) {
      const a = -Math.PI * 0.08 - (i / (fronds - 1)) * Math.PI * 0.84 + (rng() - 0.5) * 0.2;
      const len = 82 + rng() * 34;
      const tipX = cx + Math.cos(a) * len;
      const tipY = cy + Math.sin(a) * len * 0.62 + Math.abs(Math.cos(a)) * 52;
      const midX = cx + Math.cos(a) * len * 0.55;
      const midY = cy + Math.sin(a) * len * 0.75 - 8;
      const light = 0.7 + rng() * 0.45 + (Math.cos(a) < 0 ? 0.12 : 0);
      const col = [92 * light, 112 * light, 62 * light];
      // Leaflets hang from the rib.
      g.strokeStyle = rgba(col[0], col[1], col[2], 0.95);
      g.lineWidth = 1.5;
      for (let k = 2; k <= 24; k++) {
        const t = k / 24;
        const px = (1 - t) * (1 - t) * cx + 2 * (1 - t) * t * midX + t * t * tipX;
        const py = (1 - t) * (1 - t) * cy + 2 * (1 - t) * t * midY + t * t * tipY;
        const drop = (9 + rng() * 9) * Math.sin(Math.PI * Math.min(1, t * 1.15));
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px + (rng() - 0.5) * 5 - Math.cos(a) * 3, py + drop);
        g.moveTo(px, py);
        g.lineTo(px + (rng() - 0.5) * 5 + Math.cos(a) * 2, py - drop * 0.35);
        g.stroke();
      }
      g.strokeStyle = rgba(col[0] * 0.8, col[1] * 0.8, col[2] * 0.7);
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(cx, cy);
      g.quadraticCurveTo(midX, midY, tipX, tipY);
      g.stroke();
      if ((i & 3) === 3) yield;
    }
    g.fillStyle = rgba(86, 66, 40);
    g.beginPath();
    g.ellipse(cx, cy + 4, 9, 7, 0, 0, Math.PI * 2);
    g.fill();
  },
  *dead(g, rng) {
    g.strokeStyle = rgba(118, 106, 92);
    g.lineCap = 'round';
    const branch = (x, y, a, len, w, depth) => {
      const x1 = x + Math.cos(a) * len;
      const y1 = y + Math.sin(a) * len;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo((x + x1) / 2 + (rng() - 0.5) * 12, (y + y1) / 2, x1, y1);
      g.stroke();
      if (depth < 4) {
        const n = 2 + Math.floor(rng() * 2);
        for (let i = 0; i < n; i++) branch(x1, y1, a + (rng() - 0.5) * 1.5, len * (0.55 + rng() * 0.25), w * 0.6, depth + 1);
      }
    };
    branch(128, 254, -Math.PI / 2 + (rng() - 0.5) * 0.2, 80, 7, 0);
  },
  /**
   * The edge of a wood, 512 x 256: a back rank of tall trees pushed into the haze, a front rank
   * in full colour, undergrowth closing the gaps at their feet. Composed from the portraits
   * already painted (`sprites`: a copy of the atlas canvas; drawing a canvas onto itself would
   * make the browser copy all of it for every stamp), which costs next to nothing.
   */
  *treeline(g, rng, sprites) {
    const stamp = (x, scale) => {
      const [col, row] = LINE_TREES[Math.floor(rng() * LINE_TREES.length) % LINE_TREES.length];
      const s = CELL * scale;
      // The portrait cells keep a 2 px margin clear; mirror half of them.
      g.save();
      g.translate(x, 254 - s * (254 / 256));
      if (rng() < 0.5) {
        g.translate(s, 0);
        g.scale(-1, 1);
      }
      g.drawImage(sprites, col * CELL + 2, row * CELL + 2, CELL - 4, CELL - 4, 0, 0, s, s);
      g.restore();
    };
    let stamped = 0;
    for (let x = -60; x < 430; x += 34 + rng() * 26) {
      stamp(x, 0.78 + rng() * 0.2);
      if ((++stamped & 3) === 0) yield;
    }
    // Haze over the back rank (only where something was painted).
    g.save();
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(112,128,118,0.42)';
    g.fillRect(0, 0, 512, 256);
    g.restore();
    yield;
    for (let x = -50; x < 440; x += 44 + rng() * 34) {
      stamp(x, 0.52 + rng() * 0.24);
      if ((++stamped & 3) === 0) yield;
    }
    yield;
    const base = [84 + rng() * 14, 96 + rng() * 12, 60 + rng() * 10];
    for (let x = 0; x < 512; x += 44) yield* leafMass(g, rng, x + rng() * 30, 236 - rng() * 10, 40 + rng() * 14, 15 + rng() * 8, base, 120, 2.4);
  },
};

/**
 * @param {number} seed
 * @param {ReturnType<import('./util.js').createSlicer>} slicer the painting yields between steps
 * @param {readonly string[]} kinds the portraits wanted ('conifer', 'broadleaf', 'scrub', 'palm', 'dead', 'treeline'); the rest stay blank
 * @returns {Promise<{texture: THREE.Texture, cells: Record<string, number[][]>}|null>} uv rects
 *   [u0, vTop, u1, vBottom] per kind; null when nothing is wanted, without a DOM, or when cancelled
 */
export async function createCardAtlas(seed, slicer, kinds) {
  if (kinds.length === 0 || typeof document === 'undefined' || !document.createElement) return null;
  // A tree line is composed from the single-tree portraits: they have to be there.
  const wanted = new Set(kinds);
  if (wanted.has('treeline')) wanted.add('conifer').add('broadleaf');
  if (await slicer.pause()) return null;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  // The first draw allocates the canvas's pixels: a step of its own.
  slicer.stage = 'backdrop: trees (canvas)';
  g.clearRect(0, 0, 4, 4);
  if (await slicer.pause()) return null;
  const rng = createRng(seed ^ 0x7ee5);
  /** @type {Record<string, number[][]>} */
  const cells = {};
  /** The single-tree portraits, copied off the atlas once they are all painted (see `treeline`). */
  let sprites = null;
  for (const [kind, col, row, span, painter] of LAYOUT) {
    if (!wanted.has(kind)) continue;
    if (kind === 'treeline' && !sprites) {
      slicer.stage = 'backdrop: trees (portrait copy)';
      sprites = document.createElement('canvas');
      sprites.width = SIZE;
      sprites.height = SIZE;
      // Software-backed like the atlas canvas: stamping from a GPU canvas into a CPU one reads it back every time.
      const copy = sprites.getContext('2d', { willReadFrequently: true });
      if (!copy) continue;
      copy.drawImage(canvas, 0, 0);
      if (await slicer.pause()) return null;
    }
    slicer.stage = `backdrop: trees (${painter})`;
    const x = col * CELL;
    const y = row * CELL;
    const w = span * CELL;
    g.save();
    g.beginPath();
    g.rect(x + 2, y + 2, w - 4, CELL - 4);
    g.clip();
    g.translate(x, y);
    try {
      for (const step of PAINTERS[painter](g, rng, sprites)) {
        void step;
        if (slicer.due() && (await slicer.pause())) return null;
      }
    } finally {
      g.restore();
    }
    (cells[kind] ||= []).push([(x + 2.5) / SIZE, (y + 2.5) / SIZE, (x + w - 2.5) / SIZE, (y + CELL - 1.5) / SIZE]);
    if (await slicer.pause()) return null;
  }
  // Transparent texels take a foliage colour so alpha-tested edges never fringe dark or light.
  slicer.stage = 'backdrop: trees (read back)';
  const image = g.getImageData(0, 0, SIZE, SIZE);
  if (await slicer.pause()) return null;
  slicer.stage = 'backdrop: trees (fringe)';
  const d = image.data;
  for (let row = 0; row < SIZE; row += 32) {
    for (let o = row * SIZE * 4, end = Math.min(SIZE, row + 32) * SIZE * 4; o < end; o += 4) {
      if (d[o + 3] < 8) {
        d[o] = 74;
        d[o + 1] = 88;
        d[o + 2] = 58;
      }
    }
    if (slicer.due() && (await slicer.pause())) return null;
  }
  slicer.stage = 'backdrop: trees (texture)';
  const texture = new THREE.DataTexture(new Uint8Array(d.buffer), SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.name = 'environment:backdrop-cards';
  texture.needsUpdate = true;
  return { texture, cells };
}

/**
 * One upright quad across the given horizontal direction, or two crossed at
 * right angles (`crossed`: for trees near enough to be seen from the side).
 * Backdrop cards face the map (players only ever see them from inside it).
 * @param {import('./meshBuilder.js').MeshBuilder} mesh layout { uv, color: 3 }
 * @param {number[]} uv [u0, vTop, u1, vBottom]
 * @param {number[]} tint linear RGB
 * @param {number} yaw direction the quad's width runs along, radians from +X toward +Z
 * @param {number[]} toward unit horizontal direction [x, z] from the card to the map: the side that is looked at
 * @param {boolean} [crossed]
 */
export function addCard(mesh, x, y, z, width, height, uv, tint, yaw, toward, crossed = false) {
  // The normal is that of the side the players see, tipped up toward the sky: a tree between
  // the map and a low sun is a dark shape against the glow, one across from it is fully lit.
  const v = (px, py, pz, tu, tv, shade) => {
    const i = mesh.vertex(px, py, pz, toward[0] * 0.66, 0.75, toward[1] * 0.66);
    mesh.setColor(i, tint[0] * shade, tint[1] * shade, tint[2] * shade);
    mesh.setUv(i, tu, tv);
    return i;
  };
  for (let k = 0; k < (crossed ? 2 : 1); k++) {
    const a = yaw + k * (Math.PI / 2);
    const dx = (Math.cos(a) * width) / 2;
    const dz = (Math.sin(a) * width) / 2;
    // The second plane shows the portrait mirrored, so the pair does not read as a symmetric cross.
    const u0 = k ? uv[2] : uv[0];
    const u1 = k ? uv[0] : uv[2];
    const a0 = v(x - dx, y, z - dz, u0, uv[3], 0.66);
    const b0 = v(x + dx, y, z + dz, u1, uv[3], 0.66);
    const c0 = v(x + dx, y + height, z + dz, u1, uv[1], 1.08);
    const d0 = v(x - dx, y + height, z - dz, u0, uv[1], 1.08);
    mesh.quad(a0, b0, c0, d0);
  }
}
