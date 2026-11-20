// Stick figures of a soldier's pose as PNG (dev only, no dependencies): the joints of a Pose
// drawn from the front, the side and above, left limbs blue, right limbs red, spine black, so a
// pose a probe flags can be looked at without a browser. Writes a plain RGB PNG through zlib.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const BONES = [
  // [from, to, colour]
  [0, 1, 0], [1, 2, 0], [2, 3, 0], [3, 4, 0], [4, 5, 0],
  [3, 6, 1], [6, 7, 1], [7, 9, 1], [9, 10, 1],
  [3, 11, 2], [11, 12, 2], [12, 14, 2], [14, 15, 2],
  [0, 16, 1], [16, 18, 1], [18, 19, 1],
  [0, 20, 2], [20, 22, 2], [22, 23, 2],
];
const COLOURS = [
  [20, 20, 20],
  [30, 90, 230],
  [220, 40, 40],
];

function crcTable() {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
}
const CRC = crcTable();
function crc(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}

export function createCanvas(w, h) {
  const px = new Uint8Array(w * h * 3).fill(255);
  const c = {
    w,
    h,
    px,
    dot(x, y, col, r = 1) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const X = Math.round(x + dx);
          const Y = Math.round(y + dy);
          if (X < 0 || Y < 0 || X >= w || Y >= h || dx * dx + dy * dy > r * r + r) continue;
          const i = (Y * w + X) * 3;
          px[i] = col[0];
          px[i + 1] = col[1];
          px[i + 2] = col[2];
        }
      }
    },
    line(x0, y0, x1, y1, col, r = 2) {
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
      for (let i = 0; i <= n; i++) c.dot(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, col, r);
    },
    png(file) {
      const raw = Buffer.alloc((w * 3 + 1) * h);
      for (let y = 0; y < h; y++) {
        raw[y * (w * 3 + 1)] = 0;
        Buffer.from(px.buffer, y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
      }
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(w, 0);
      ihdr.writeUInt32BE(h, 4);
      ihdr[8] = 8;
      ihdr[9] = 2;
      writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
    },
  };
  return c;
}

/**
 * Draw one pose (24 joints as [x, y, z] in the soldier's frame: +X right, +Y up, -Z forward) into
 * three panels at column `col` of a canvas: front (looking at the soldier), side (from its right),
 * top (from above, forward up).
 * @param {ReturnType<typeof createCanvas>} cv @param {number[][]} J @param {number} ox left edge of the panel
 * @param {number} [size] panel height in pixels for 2 m
 */
export function drawPose(cv, J, ox, size = 220) {
  const s = size / 2.1;
  const views = [
    // front: screen x = -model x (we face it), screen y = up
    (p) => [ox + size / 2 - p[0] * s, size - 10 - p[1] * s],
    // side, from the soldier's right: screen x = -z (forward to the right of the panel)
    (p) => [ox + size / 2 - p[2] * s, 2 * size - 10 - p[1] * s],
    // top: screen x = -x... from above, forward (-z) up the panel, right (+x) to the right
    (p) => [ox + size / 2 + p[0] * s, 3 * size - size / 2 + p[2] * s],
  ];
  for (let v = 0; v < views.length; v++) {
    const P = views[v];
    // ground line (front and side)
    if (v < 2) {
      const g = P([0, 0, 0]);
      cv.line(ox + 6, g[1], ox + size - 6, g[1], [200, 200, 200], 0);
    }
    for (const [a, b, c] of BONES) {
      const A = P(J[a]);
      const Bp = P(J[b]);
      cv.line(A[0], A[1], Bp[0], Bp[1], COLOURS[c], 2);
    }
    for (const j of [10, 15]) {
      const H = P(J[j]);
      cv.dot(H[0], H[1], [0, 160, 0], 3);
    }
    const head = P(J[5]);
    cv.dot(head[0], head[1], [20, 20, 20], 5);
  }
  // panel borders
  for (let y = 0; y < size * 3; y++) cv.dot(ox, y, [230, 230, 230], 0);
}

/** One PNG of up to N poses side by side. @param {number[][][]} poses */
export function posesPng(file, poses, size = 220) {
  const cv = createCanvas(size * poses.length, size * 3);
  poses.forEach((J, i) => drawPose(cv, J, i * size, size));
  cv.png(file);
}

/** The joints of a Pose as plain arrays (model space). */
export function jointsOf(pose) {
  return pose.mp.map((p) => [p.x, p.y, p.z]);
}
