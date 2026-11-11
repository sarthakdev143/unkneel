#!/usr/bin/env node
// Private dev tool (never referenced by production code): generate one surface
// or finish pack under Node and write a contact sheet PNG, so a generator can
// be judged in seconds without a browser.
//
//   node client/src/materials/dev/dump.mjs brick                 -> .shots/materials/dump-brick.png
//   node client/src/materials/dev/dump.mjs metal_corrugated --tint=2 --size=512
//   node client/src/materials/dev/dump.mjs pack:weave
//
// Sheet (each panel 512 px):   albedo with tint | lit, 2 x 2 repeats | normal
//                              lit, 1:1 crop    | albedo, 1:1 crop   | roughness (green) / AO (red) / metal (blue)
// The lit panels use one hard light from the upper left and a little sky, in
// linear light with a filmic curve: a sanity check, not the game's renderer.
// The final word is the viewer: /dev/viewer.html?asset=material:<id>.

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createMaterials } from '../index.js';
import { resolveTint, isSurfaceId } from '../../../../shared/materials.js';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--'));
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
if (!target) {
  console.error('usage: node client/src/materials/dev/dump.mjs <surfaceId | pack:<name>> [--size=1024] [--tint=<index|hex>] [--out=dir]');
  process.exit(2);
}
const size = Number(flag('size', 1024));
const outDir = resolve(flag('out', '.shots/materials'));
const P = 512;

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
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  let c = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8);
  out.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + data.length);
  return out;
}
/** RGB8 image (row 0 at the top) to PNG. */
function png(rgb, w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const LIN = Float32Array.from({ length: 256 }, (_, i) => toLin(i / 255));
/** A filmic curve close to the game's ACES tone mapping. */
const film = (x) => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));

const loaders = {};
const pack = target.startsWith('pack:') ? target.slice(5) : null;
if (!pack) {
  if (!isSurfaceId(target)) {
    console.error(`unknown surface "${target}"`);
    process.exit(2);
  }
  const file = resolve(here, `../surfaces/${target}.js`);
  if (existsSync(file)) loaders[`./surfaces/${target}.js`] = () => import(`${pathToFileURL(file).href}?t=${Date.now()}`);
}
const materials = createMaterials({ loaders, textureSize: size });
await materials.init({ debug: { reportError: (source, err) => console.error('ERROR', source, err) } });

/** @type {{S: number, albedo: (x: number, y: number) => number[], normal: (x: number, y: number) => number[], orm: (x: number, y: number) => number[]}} */
let maps;
let label = target;
if (pack) {
  const rec = materials.dev.pack(pack);
  const t = rec.textures;
  const S = rec.size;
  if (t.map) {
    const a = t.map.image.data;
    maps = { S, albedo: (x, y) => { const o = (y * S + x) * 4; const k = a[o + 3] / 255; return [LIN[a[o]] * 0.2 * k + 0.01, LIN[a[o + 1]] * 0.4 * k + 0.01, LIN[a[o + 2]] * 0.12 * k + 0.01]; }, normal: () => [0, 0, 1], orm: () => [1, 0.7, 0] };
  } else {
    const n = t.normal.image.data;
    const m = t.mask.image.data;
    const base = [0.25, 0.26, 0.28];
    maps = {
      S,
      albedo: (x, y) => { const v = 1 + (m[(y * S + x) * 4] / 255 - 0.75) * 1.3333; return base.map((c) => c * v); },
      normal: (x, y) => { const o = (y * S + x) * 2; const nx = n[o] / 127.5 - 1; const ny = n[o + 1] / 127.5 - 1; return [nx, ny, Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny))]; },
      orm: (x, y) => { const o = (y * S + x) * 4; return [m[o + 2] / 255, (m[o + 1] / 255) * 0.6, 0]; },
    };
  }
  console.log(`pack ${pack}: ${S}px, ${rec.genMs.toFixed(0)} ms`);
} else {
  const rec = materials.dev.surface(target);
  const S = rec.size;
  const a = rec.textures.map.image.data;
  const n = rec.textures.normal.image.data;
  const o8 = rec.textures.orm.image.data;
  const R = rec.textures.orm.image.width;
  const ch = o8.length / (R * R);
  const tintArg = flag('tint', '0');
  const tintHex = resolveTint(target, tintArg.startsWith('0x') || tintArg.startsWith('#') ? parseInt(tintArg.replace('#', '0x'), 16) : Number(tintArg));
  const tint = [LIN[(tintHex >> 16) & 255], LIN[(tintHex >> 8) & 255], LIN[tintHex & 255]];
  const gain = rec.uniforms.blGain.value;
  maps = {
    S,
    albedo: (x, y) => {
      const o = (y * S + x) * 4;
      const k = a[o + 3] / 255;
      return [0, 1, 2].map((c) => { const t = LIN[a[o + c]]; return t + (t * tint[c] * gain - t) * k; });
    },
    normal: (x, y) => { const o = (y * S + x) * 2; const nx = n[o] / 127.5 - 1; const ny = n[o + 1] / 127.5 - 1; return [nx, ny, Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny))]; },
    orm: (x, y) => { const o = (((y * R) / S) | 0) * R * ch + (((x * R) / S) | 0) * ch; return [o8[o] / 255, o8[o + 1] / 255, ch === 4 ? o8[o + 2] / 255 : 0]; },
  };
  label = `${target} tint ${tintArg}`;
  console.log(`${target}: ${S}px, source ${materials.dev.source(target)}, ${rec.genMs.toFixed(0)} ms (longest step ${rec.longestStep.toFixed(1)} ms), mean luminance ${rec.mean.toFixed(3)}, gain ${gain.toFixed(3)}, tile ${materials.getTileSize(target)} m, ${(rec.bytes / 1048576).toFixed(1)} MB`);
}

const S = maps.S;
const mask = S - 1;
const L = (() => { const v = [-0.5, 0.55, 0.67]; const l = Math.hypot(...v); return v.map((c) => c / l); })();
const H = (() => { const v = [L[0], L[1], L[2] + 1]; const l = Math.hypot(...v); return v.map((c) => c / l); })();

function lit(x, y) {
  const al = maps.albedo(x, y);
  const nn = maps.normal(x, y);
  const [ao, rough, metal] = maps.orm(x, y);
  const ndl = Math.max(0, nn[0] * L[0] + nn[1] * L[1] + nn[2] * L[2]);
  const ndh = Math.max(0, nn[0] * H[0] + nn[1] * H[1] + nn[2] * H[2]);
  const alpha = Math.max(0.02, rough * rough);
  const d = ndh * ndh * (alpha * alpha - 1) + 1;
  const spec = ((alpha * alpha) / (Math.PI * d * d)) * 0.25 * ndl;
  const sun = 3.6;
  const sky = [0.52, 0.6, 0.72];
  return [0, 1, 2].map((c) => {
    const f0 = 0.04 + (al[c] - 0.04) * metal;
    const diffuse = al[c] * (1 - metal) * (ndl * sun * 0.318 + sky[c] * 0.55 * ao);
    return film(diffuse + f0 * spec * sun + f0 * sky[c] * 0.25 * ao * (1 - rough));
  });
}

const sheet = Buffer.alloc(P * 3 * P * 2 * 3, 20);
function panel(col, row, fn) {
  for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
      const c = fn(x, P - 1 - y);
      const o = ((row * P + y) * P * 3 + col * P + x) * 3;
      for (let k = 0; k < 3; k++) sheet[o + k] = Math.round(255 * Math.min(1, Math.max(0, c[k])));
    }
  }
}
const whole = (x, y) => [Math.floor((x * S) / P), Math.floor((y * S) / P)];
const crop = (x, y) => [(x + ((S - P) >> 1)) & mask, (y + ((S - P) >> 1)) & mask];
panel(0, 0, (x, y) => maps.albedo(...whole(x, y)).map(toSrgb));
panel(1, 0, (x, y) => lit(Math.floor((x * 2 * S) / P) & mask, Math.floor((y * 2 * S) / P) & mask).map(toSrgb));
panel(2, 0, (x, y) => maps.normal(...whole(x, y)).map((c) => c * 0.5 + 0.5));
panel(0, 1, (x, y) => lit(...crop(x, y)).map(toSrgb));
panel(1, 1, (x, y) => maps.albedo(...crop(x, y)).map(toSrgb));
panel(2, 1, (x, y) => { const [ao, r, m] = maps.orm(...whole(x, y)); return [ao, r, m]; });

mkdirSync(outDir, { recursive: true });
const file = resolve(outDir, `dump-${label.replace(/[^a-z0-9_]+/gi, '-')}.png`);
writeFileSync(file, png(sheet, P * 3, P * 2));
console.log(`wrote ${file}`);
materials.dispose();
