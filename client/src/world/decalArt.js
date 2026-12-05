// Canvas painters for the static decal kinds (DECAL_KINDS in
// shared/constants.js). Each paints one atlas cell of w x h pixels at the
// origin. Two families:
//   paint   lettering, lines, arrows, graffiti: drawn WHITE, coloured per decal
//           through the vertex colour;
//   own     stains, iron covers, posters: drawn in their final colours.
// Everything is procedural and fictional; nothing is copied from a real sign.

const TAU = Math.PI * 2;

function blot(g, x, y, r, rgb, alpha) {
  const grad = g.createRadialGradient(x, y, 0, x, y, r);
  grad.addColorStop(0, `rgba(${rgb},${alpha})`);
  grad.addColorStop(0.6, `rgba(${rgb},${alpha * 0.55})`);
  grad.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grad;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Knock chips and scuffs out of whatever is painted (worn paint). */
function wear(g, w, h, rng, amount) {
  g.save();
  g.globalCompositeOperation = 'destination-out';
  const chips = Math.round((w * h * amount) / 60);
  for (let i = 0; i < chips; i++) {
    const r = 0.6 + rng() * rng() * 4;
    g.globalAlpha = 0.35 + rng() * 0.65;
    g.beginPath();
    g.ellipse(rng() * w, rng() * h, r * (1 + rng() * 2), r, rng() * Math.PI, 0, TAU);
    g.fill();
  }
  // Long drag marks.
  g.lineCap = 'round';
  for (let i = 0; i < chips / 14; i++) {
    g.globalAlpha = 0.15 + rng() * 0.3;
    g.lineWidth = 0.5 + rng() * 1.5;
    const x = rng() * w;
    const y = rng() * h;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (rng() - 0.5) * w * 0.5, y + (rng() - 0.5) * h * 0.3);
    g.stroke();
  }
  g.restore();
}

/** Fade the cell to nothing toward its border so no decal ends in a hard rectangle. */
function feather(g, w, h, margin) {
  g.save();
  g.globalCompositeOperation = 'destination-out';
  for (const [x0, y0, x1, y1] of [[0, 0, margin, 0], [w, 0, w - margin, 0], [0, 0, 0, margin], [0, h, 0, h - margin]]) {
    const grad = g.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  }
  g.restore();
}

function irregularBlob(g, w, h, rng, rgb, alpha, lobes) {
  for (let i = 0; i < lobes; i++) {
    const a = rng() * TAU;
    const d = rng() * 0.24;
    const r = (0.16 + rng() * 0.2) * Math.min(w, h);
    blot(g, w / 2 + Math.cos(a) * d * w, h / 2 + Math.sin(a) * d * h, r, rgb, alpha);
  }
}

const own = {
  oil_stain(g, w, h, rng) {
    irregularBlob(g, w, h, rng, '14,12,10', 0.5, 9);
    irregularBlob(g, w, h, rng, '6,6,8', 0.6, 4);
    for (let i = 0; i < 14; i++) blot(g, rng() * w, rng() * h, 2 + rng() * 5, '10,9,8', 0.5);
    feather(g, w, h, Math.min(w, h) * 0.12);
  },
  crack(g, w, h, rng) {
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const branch = (x, y, angle, length, width, depth) => {
      const steps = Math.max(3, Math.round(length / 9));
      g.beginPath();
      g.moveTo(x, y);
      for (let i = 0; i < steps; i++) {
        angle += (rng() - 0.5) * 0.9;
        x += Math.cos(angle) * (length / steps);
        y += Math.sin(angle) * (length / steps);
        g.lineTo(x, y);
        if (depth < 3 && rng() < 0.22) {
          g.stroke();
          branch(x, y, angle + (rng() < 0.5 ? 1 : -1) * (0.5 + rng() * 0.7), length * (0.3 + rng() * 0.3), width * 0.65, depth + 1);
          g.beginPath();
          g.moveTo(x, y);
        }
      }
      g.strokeStyle = `rgba(18,16,14,${0.75 - depth * 0.12})`;
      g.lineWidth = width;
      g.stroke();
    };
    const a0 = (rng() - 0.5) * 0.5;
    branch(w * 0.06, h * (0.3 + rng() * 0.4), a0, w * 0.9, 2.6, 0);
    branch(w * 0.5, h * 0.5, a0 + 1.4 + rng(), h * 0.5, 1.8, 1);
    feather(g, w, h, 6);
  },
  tyre_marks(g, w, h, rng) {
    for (const cy of [h * 0.27, h * 0.73]) {
      const band = h * 0.2;
      for (let i = 0; i < 26; i++) {
        const y = cy + (rng() - 0.5) * band;
        const x0 = rng() * w * 0.25;
        const x1 = w - rng() * w * 0.25;
        const grad = g.createLinearGradient(x0, 0, x1, 0);
        const a = 0.1 + rng() * 0.22;
        grad.addColorStop(0, 'rgba(12,12,12,0)');
        grad.addColorStop(0.2 + rng() * 0.2, `rgba(12,12,12,${a})`);
        grad.addColorStop(0.7 + rng() * 0.2, `rgba(12,12,12,${a * 0.8})`);
        grad.addColorStop(1, 'rgba(12,12,12,0)');
        g.fillStyle = grad;
        g.fillRect(x0, y, x1 - x0, 1 + rng() * 2.5);
      }
    }
  },
  hazard_stripes(g, w, h, rng) {
    g.fillStyle = 'rgb(196,158,38)';
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgb(24,24,24)';
    const period = w / 2;
    for (let k = -2; k < 4; k++) {
      g.beginPath();
      g.moveTo(k * period, h);
      g.lineTo(k * period + period / 2, h);
      g.lineTo(k * period + period / 2 + h, 0);
      g.lineTo(k * period + h, 0);
      g.fill();
    }
    wear(g, w, h, rng, 0.2);
  },
  water_stain(g, w, h, rng) {
    for (let i = 0; i < 9; i++) {
      const x = w * (0.15 + rng() * 0.7);
      const width = 3 + rng() * w * 0.14;
      const len = h * (0.45 + rng() * 0.55);
      const grad = g.createLinearGradient(0, 0, 0, len);
      const a = 0.16 + rng() * 0.2;
      const tone = rng() < 0.5 ? '52,44,34' : '38,42,36';
      grad.addColorStop(0, `rgba(${tone},${a})`);
      grad.addColorStop(0.5, `rgba(${tone},${a * 0.6})`);
      grad.addColorStop(1, `rgba(${tone},0)`);
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(x - width, 0);
      g.lineTo(x + width, 0);
      g.lineTo(x + width * 0.3 + (rng() - 0.5) * 4, len);
      g.lineTo(x - width * 0.3 + (rng() - 0.5) * 4, len);
      g.fill();
    }
    feather(g, w, h, w * 0.1);
  },
  grime(g, w, h, rng) {
    const grad = g.createLinearGradient(0, h, 0, 0);
    grad.addColorStop(0, 'rgba(34,29,22,0.62)');
    grad.addColorStop(0.35, 'rgba(34,29,22,0.3)');
    grad.addColorStop(1, 'rgba(34,29,22,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) blot(g, rng() * w, h * (0.55 + rng() * 0.45), 5 + rng() * 16, '26,22,17', 0.16);
    g.save();
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 26; i++) blot(g, rng() * w, h * rng() * 0.75, 6 + rng() * 14, '0,0,0', 0.3);
    g.restore();
  },
  rust_streak(g, w, h, rng) {
    blot(g, w / 2, h * 0.06, w * 0.34, '96,52,26', 0.75);
    for (let i = 0; i < 7; i++) {
      const x = w * (0.3 + rng() * 0.4);
      const width = 1.5 + rng() * w * 0.12;
      const len = h * (0.4 + rng() * 0.6);
      const grad = g.createLinearGradient(0, 0, 0, len);
      const a = 0.3 + rng() * 0.3;
      grad.addColorStop(0, `rgba(122,66,30,${a})`);
      grad.addColorStop(0.6, `rgba(140,84,40,${a * 0.5})`);
      grad.addColorStop(1, 'rgba(140,84,40,0)');
      g.fillStyle = grad;
      g.fillRect(x - width, h * 0.03, width * 2, len);
    }
    feather(g, w, h, w * 0.08);
  },
  scorch(g, w, h, rng) {
    blot(g, w / 2, h / 2, Math.min(w, h) * 0.5, '8,7,6', 0.9);
    for (let i = 0; i < 26; i++) {
      const a = rng() * TAU;
      const d = (0.18 + rng() * 0.24) * Math.min(w, h);
      blot(g, w / 2 + Math.cos(a) * d, h / 2 + Math.sin(a) * d, 8 + rng() * 20, '12,10,8', 0.4);
    }
    blot(g, w / 2, h / 2, Math.min(w, h) * 0.16, '60,54,48', 0.35);
  },
  manhole(g, w, h, rng) {
    const r = Math.min(w, h) / 2 - 2;
    const cx = w / 2;
    const cy = h / 2;
    g.fillStyle = 'rgb(46,45,44)';
    g.beginPath();
    g.arc(cx, cy, r, 0, TAU);
    g.fill();
    g.strokeStyle = 'rgb(24,23,22)';
    g.lineWidth = r * 0.07;
    g.beginPath();
    g.arc(cx, cy, r * 0.9, 0, TAU);
    g.stroke();
    g.fillStyle = 'rgb(62,60,58)';
    g.beginPath();
    g.arc(cx, cy, r * 0.84, 0, TAU);
    g.fill();
    // Cast grip pattern: short alternating bars.
    g.save();
    g.beginPath();
    g.arc(cx, cy, r * 0.8, 0, TAU);
    g.clip();
    const pitch = r / 5.5;
    for (let j = -8; j <= 8; j++) {
      for (let i = -8; i <= 8; i++) {
        const horizontal = (i + j) % 2 === 0;
        g.fillStyle = 'rgb(34,33,32)';
        g.fillRect(cx + i * pitch - (horizontal ? pitch * 0.36 : pitch * 0.1), cy + j * pitch - (horizontal ? pitch * 0.1 : pitch * 0.36), horizontal ? pitch * 0.72 : pitch * 0.2, horizontal ? pitch * 0.2 : pitch * 0.72);
        g.fillStyle = 'rgba(120,116,110,0.35)';
        g.fillRect(cx + i * pitch - (horizontal ? pitch * 0.36 : pitch * 0.1), cy + j * pitch - (horizontal ? pitch * 0.1 : pitch * 0.36) - 1, horizontal ? pitch * 0.72 : pitch * 0.2, 1);
      }
    }
    g.restore();
    g.fillStyle = 'rgb(14,14,14)';
    for (const a of [0.6, 0.6 + Math.PI]) {
      g.beginPath();
      g.ellipse(cx + Math.cos(a) * r * 0.62, cy + Math.sin(a) * r * 0.62, r * 0.07, r * 0.04, a, 0, TAU);
      g.fill();
    }
    for (let i = 0; i < 20; i++) blot(g, rng() * w, rng() * h, 4 + rng() * 10, '100,66,38', 0.12);
  },
  drain(g, w, h, rng) {
    g.fillStyle = 'rgb(40,40,40)';
    g.fillRect(1, 1, w - 2, h - 2);
    g.fillStyle = 'rgb(66,64,62)';
    g.fillRect(w * 0.04, h * 0.08, w * 0.92, h * 0.84);
    const slots = 9;
    for (let i = 0; i < slots; i++) {
      const x = w * 0.08 + (i * w * 0.84) / slots;
      g.fillStyle = 'rgb(6,6,6)';
      g.fillRect(x, h * 0.16, (w * 0.84) / slots - w * 0.035, h * 0.68);
      g.fillStyle = 'rgba(130,126,120,0.4)';
      g.fillRect(x - 1, h * 0.16, 1, h * 0.68);
    }
    g.fillStyle = 'rgb(58,56,54)';
    g.fillRect(w * 0.04, h * 0.47, w * 0.92, h * 0.06);
    for (let i = 0; i < 12; i++) blot(g, rng() * w, rng() * h, 3 + rng() * 8, '96,62,36', 0.14);
  },
  sand_drift(g, w, h, rng) {
    irregularBlob(g, w, h, rng, '196,174,130', 0.55, 12);
    for (let i = 0; i < 30; i++) {
      const y = h * (0.2 + rng() * 0.6);
      const x = w * rng() * 0.6;
      const grad = g.createLinearGradient(x, 0, x + w * 0.4, 0);
      grad.addColorStop(0, 'rgba(214,194,152,0)');
      grad.addColorStop(0.5, `rgba(214,194,152,${0.1 + rng() * 0.16})`);
      grad.addColorStop(1, 'rgba(214,194,152,0)');
      g.fillStyle = grad;
      g.fillRect(x, y, w * 0.4, 1 + rng() * 2);
    }
    feather(g, w, h, Math.min(w, h) * 0.14);
  },
  patch(g, w, h, rng) {
    const m = 5;
    g.fillStyle = 'rgba(30,30,32,0.82)';
    g.beginPath();
    g.moveTo(m + rng() * 4, m + rng() * 4);
    g.lineTo(w - m - rng() * 4, m + rng() * 5);
    g.lineTo(w - m - rng() * 5, h - m - rng() * 4);
    g.lineTo(m + rng() * 5, h - m - rng() * 5);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(8,8,8,0.9)';
    g.lineWidth = 3;
    g.stroke();
    for (let i = 0; i < 60; i++) blot(g, m + rng() * (w - m * 2), m + rng() * (h - m * 2), 2 + rng() * 5, rng() < 0.5 ? '52,52,54' : '14,14,15', 0.25);
  },
  puddle(g, w, h, rng) {
    irregularBlob(g, w, h, rng, '16,20,24', 0.85, 10);
    irregularBlob(g, w, h, rng, '10,14,18', 0.9, 5);
    feather(g, w, h, Math.min(w, h) * 0.1);
  },
};

const paint = {
  /** Worn painted strip, tileable along u. */
  road_line(g, w, h, rng) {
    g.fillStyle = '#fff';
    g.fillRect(0, h * 0.06, w, h * 0.88);
    wear(g, w, h, rng, 0.28);
  },
  arrow(g, w, h, rng) {
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(w * 0.04, h * 0.36);
    g.lineTo(w * 0.58, h * 0.36);
    g.lineTo(w * 0.58, h * 0.08);
    g.lineTo(w * 0.97, h * 0.5);
    g.lineTo(w * 0.58, h * 0.92);
    g.lineTo(w * 0.58, h * 0.64);
    g.lineTo(w * 0.04, h * 0.64);
    g.closePath();
    g.fill();
    wear(g, w, h, rng, 0.22);
  },
  /** Abstract sprayed tag: loops, a zig-zag and drips. No letters, no symbols. */
  graffiti(g, w, h, rng) {
    g.strokeStyle = '#fff';
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.shadowColor = 'rgba(255,255,255,0.5)';
    g.shadowBlur = 3;
    g.lineWidth = h * 0.045;
    let x = w * 0.08;
    const base = h * 0.62;
    g.beginPath();
    g.moveTo(x, base);
    const strokes = 5 + Math.floor(rng() * 3);
    for (let i = 0; i < strokes; i++) {
      const step = (w * 0.84) / strokes;
      const top = h * (0.15 + rng() * 0.2);
      if (rng() < 0.5) {
        g.bezierCurveTo(x + step * 0.1, top, x + step * 0.9, top, x + step * 0.5, base + h * 0.1);
        g.bezierCurveTo(x + step * 0.3, base + h * 0.25, x + step * 0.9, base + h * 0.1, x + step, base);
      } else {
        g.lineTo(x + step * 0.3, top);
        g.lineTo(x + step * 0.55, base + h * 0.12);
        g.lineTo(x + step * 0.8, top + h * 0.1);
        g.lineTo(x + step, base);
      }
      x += step;
    }
    g.stroke();
    g.lineWidth = h * 0.03;
    g.beginPath();
    g.moveTo(w * 0.1, h * 0.84);
    g.quadraticCurveTo(w * 0.5, h * (0.74 + rng() * 0.16), w * 0.92, h * 0.8);
    g.stroke();
    g.shadowBlur = 0;
    g.lineWidth = h * 0.014;
    for (let i = 0; i < 5; i++) {
      const dx = w * (0.12 + rng() * 0.76);
      g.beginPath();
      g.moveTo(dx, base);
      g.lineTo(dx, base + h * (0.08 + rng() * 0.22));
      g.stroke();
    }
    for (let i = 0; i < 90; i++) {
      g.globalAlpha = rng() * 0.5;
      g.fillStyle = '#fff';
      g.fillRect(rng() * w, rng() * h, 1.2, 1.2);
    }
    g.globalAlpha = 1;
  },
};

/** A fictional notice: paper, a heading, ruled body text, a stamp and weathering. */
export function paintPoster(g, w, h, rng, text, font) {
  const paper = rng.pick(['222,214,192', '206,198,176', '214,206,196']);
  g.fillStyle = `rgb(${paper})`;
  g.beginPath();
  g.moveTo(2, 3 + rng() * 3);
  g.lineTo(w - 3, 2);
  g.lineTo(w - 2 - rng() * 3, h - 3);
  g.lineTo(3 + rng() * 2, h - 2 - rng() * 3);
  g.closePath();
  g.fill();
  const band = rng.pick(['126,44,36', '40,62,84', '52,58,48', '150,112,36']);
  g.fillStyle = `rgb(${band})`;
  g.fillRect(w * 0.08, h * 0.07, w * 0.84, h * 0.2);
  g.fillStyle = `rgb(${paper})`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const words = String(text || 'NOTICE').toUpperCase().split(/\s+/);
  const lines = words.length > 2 ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : [words.join(' ')];
  let px = h * (lines.length > 1 ? 0.075 : 0.11);
  g.font = `700 ${px}px ${font}`;
  const widest = Math.max(...lines.map((l) => g.measureText(l).width));
  if (widest > w * 0.76) {
    px *= (w * 0.76) / widest;
    g.font = `700 ${px}px ${font}`;
  }
  lines.forEach((line, i) => g.fillText(line, w / 2, h * 0.17 + (i - (lines.length - 1) / 2) * px * 1.05));
  g.fillStyle = 'rgba(40,38,34,0.72)';
  for (let i = 0; i < 9; i++) {
    const y = h * (0.34 + i * 0.055);
    g.fillRect(w * 0.12, y, w * (0.5 + rng() * 0.26), Math.max(1, h * 0.012));
  }
  g.strokeStyle = `rgba(${band},0.7)`;
  g.lineWidth = Math.max(1.5, w * 0.02);
  g.beginPath();
  g.arc(w * 0.7, h * 0.86, w * 0.1, 0, TAU);
  g.stroke();
  g.fillStyle = 'rgba(40,38,34,0.72)';
  g.fillRect(w * 0.12, h * 0.9, w * 0.3, Math.max(1, h * 0.012));
  for (let i = 0; i < 16; i++) blot(g, rng() * w, rng() * h, 5 + rng() * 18, '120,100,70', 0.1);
  wear(g, w, h, rng, 0.05);
}

/**
 * Kind tables: pixel size of a cell at the reference resolution, how many
 * variations to paint, and whether the kind is coloured by the decal.
 */
export const DECAL_ART = {
  oil_stain: { w: 160, h: 128, variants: 3, paint: own.oil_stain },
  crack: { w: 256, h: 160, variants: 3, paint: own.crack },
  tyre_marks: { w: 320, h: 112, variants: 2, paint: own.tyre_marks },
  hazard_stripes: { w: 128, h: 128, variants: 1, paint: own.hazard_stripes, tile: true },
  water_stain: { w: 96, h: 192, variants: 3, paint: own.water_stain },
  grime: { w: 256, h: 96, variants: 2, paint: own.grime, tileU: true },
  rust_streak: { w: 64, h: 192, variants: 3, paint: own.rust_streak },
  scorch: { w: 160, h: 160, variants: 2, paint: own.scorch },
  manhole: { w: 192, h: 192, variants: 1, paint: own.manhole },
  drain: { w: 192, h: 96, variants: 1, paint: own.drain },
  sand_drift: { w: 224, h: 176, variants: 2, paint: own.sand_drift },
  patch: { w: 160, h: 160, variants: 2, paint: own.patch },
  puddle: { w: 192, h: 160, variants: 2, paint: own.puddle, wet: true },
  road_line: { w: 192, h: 24, variants: 2, paint: paint.road_line, tinted: true, tileU: true, color: 0xd8d4c4 },
  road_dash: { w: 192, h: 24, variants: 2, paint: paint.road_line, tinted: true, color: 0xd8d4c4, alias: 'road_line' },
  arrow: { w: 256, h: 128, variants: 1, paint: paint.arrow, tinted: true, color: 0xd8d4c4 },
  graffiti: { w: 352, h: 176, variants: 3, paint: paint.graffiti, tinted: true, color: 0xd8d4c4 },
  // Photo kinds (decalPhotos.js): the cell is the photo, untinted; `variants` is how many photos the kind has.
  photo_streaks: { w: 256, h: 128, variants: 3, photo: true },
  photo_streak: { w: 64, h: 256, variants: 1, photo: true },
  photo_patch: { w: 256, h: 256, variants: 1, photo: true },
  photo_line: { w: 256, h: 32, variants: 1, photo: true, tileU: true },
  photo_dash: { w: 256, h: 32, variants: 1, photo: true, alias: 'photo_line' },
};
export const GRAFFITI_COLORS = [0xd8d4c4, 0x8a2f28, 0x1c1c1c, 0x2e4a66, 0x3f6b4a];
