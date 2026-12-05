// The kit geometry container (maps 2026-11-30, CONTRACT 9.7 "Kit packs"): every prop of a map's kit
// at one LOD, written by tools/assets/kit/build.mjs and read by kits/pack.js. Gzipped on disk
// (`.gzbin`, as the world assets): the browser undoes it with DecompressionStream.
//
// Layout: 'BLKT', format, JSON length, the JSON header, then per prop four arrays, each 4-byte aligned:
//   position  uint16 x 3, quantised over the prop's bounds (min + q / 65535 * (max - min))
//   normal    int8 x 3 (+1 byte padding per vertex: x, y, z, 0), divided by 127
//   uv        uint16 x 2 over 0..1 (the kit atlas; v = 0 is the atlas's first row)
//   index     uint16 x 3 per triangle
// Filters (lossless), then gzip: positions and UVs are stored as differences from the vertex before
// (per component, modulo 65536; the tool orders vertices for locality), indices as the distance below
// the next new vertex (0 = a new one), and every uint16 stream as two byte planes (low bytes, then
// high). Decoding gives back exactly the quantised values the tool wrote.

const MAGIC = 0x544b4c42; // 'BLKT'
export const KIT_FORMAT = 1;

const align4 = (n) => (n + 3) & ~3;

function planes16(src) {
  const n = src.length;
  const out = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[i] = src[i] & 0xff;
    out[n + i] = src[i] >>> 8;
  }
  return out;
}

/** Each value minus the one `stride` before it, modulo 65536 (and back). */
function delta16(src, stride) {
  const out = new Uint16Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = (src[i] - (i >= stride ? src[i - stride] : 0)) & 0xffff;
  return out;
}
function undelta16(d, stride) {
  for (let i = stride; i < d.length; i++) d[i] = (d[i] + d[i - stride]) & 0xffff;
  return d;
}
/** Indices as the distance below the next vertex not yet used: small numbers in a cache-ordered mesh. */
function encodeIndex(index) {
  const out = new Uint16Array(index.length);
  let next = 0;
  for (let i = 0; i < index.length; i++) {
    out[i] = next - index[i];
    if (index[i] === next) next++;
    else if (index[i] > next) throw new Error('kit geometry: indices must introduce vertices in order (reorder the mesh first)');
  }
  return out;
}
function decodeIndex(code) {
  let next = 0;
  for (let i = 0; i < code.length; i++) {
    const v = next - code[i];
    if (code[i] === 0) next++;
    code[i] = v;
  }
  return code;
}

function unplanes16(bytes, offset, n) {
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i++) out[i] = bytes[offset + i] | (bytes[offset + n + i] << 8);
  return out;
}

/**
 * @param {{kit: string, lod: number, atlas: {width: number, height: number}, props: Array<{id: string, position: ArrayLike<number>, normal: ArrayLike<number>, uv: ArrayLike<number>, index: ArrayLike<number>}>}} pack
 * @returns {Uint8Array} the container (not yet gzipped)
 */
export function encodeKitGeo(pack) {
  const blobs = [];
  const header = { kit: pack.kit, lod: pack.lod, atlas: pack.atlas, props: [] };
  let offset = 0;
  const put = (bytes) => {
    const at = offset;
    blobs.push({ at, bytes });
    offset = align4(offset + bytes.length);
    return at;
  };
  for (const p of pack.props) {
    const vertices = p.position.length / 3;
    const triangles = p.index.length / 3;
    if (vertices > 65535) throw new Error(`${p.id}: ${vertices} vertices (the container holds 65,535 per prop)`);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.position.length; i++) {
      const k = i % 3;
      if (p.position[i] < min[k]) min[k] = p.position[i];
      if (p.position[i] > max[k]) max[k] = p.position[i];
    }
    // Bounds as the header stores them (micrometres), widened so every vertex lies inside.
    for (let k = 0; k < 3; k++) {
      min[k] = Math.floor(min[k] * 1e6) / 1e6;
      max[k] = Math.ceil(max[k] * 1e6) / 1e6;
    }
    const q = new Uint16Array(vertices * 3);
    for (let i = 0; i < q.length; i++) {
      const k = i % 3;
      const span = max[k] - min[k];
      q[i] = span > 0 ? Math.max(0, Math.min(65535, Math.round(((p.position[i] - min[k]) / span) * 65535))) : 0;
    }
    const n = new Int8Array(vertices * 4);
    for (let v = 0; v < vertices; v++) {
      for (let k = 0; k < 3; k++) n[v * 4 + k] = Math.max(-127, Math.min(127, Math.round(p.normal[v * 3 + k] * 127)));
    }
    const uv = new Uint16Array(vertices * 2);
    for (let i = 0; i < uv.length; i++) uv[i] = Math.max(0, Math.min(65535, Math.round(p.uv[i] * 65535)));
    const index = new Uint16Array(p.index);
    header.props.push({
      id: p.id,
      vertices,
      triangles,
      min,
      max,
      position: put(planes16(delta16(q, 3))),
      normal: put(new Uint8Array(n.buffer)),
      uv: put(planes16(delta16(uv, 2))),
      index: put(planes16(encodeIndex(index))),
    });
  }
  const json = new TextEncoder().encode(JSON.stringify(header));
  const base = align4(12 + json.length);
  const out = new Uint8Array(base + offset);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, KIT_FORMAT, true);
  view.setUint32(8, json.length, true);
  out.set(json, 12);
  for (const b of blobs) out.set(b.bytes, base + b.at);
  return out;
}

/**
 * @param {Uint8Array} bytes the container, gunzipped
 * @returns {{kit: string, lod: number, atlas: {width: number, height: number}, props: Map<string, {id: string, vertices: number, triangles: number, min: number[], max: number[], position: Float32Array, normal: Float32Array, uv: Float32Array, index: Uint16Array}>}}
 */
export function decodeKitGeo(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 12 || view.getUint32(0, true) !== MAGIC) throw new Error('kit geometry: not a kit container');
  if (view.getUint32(4, true) !== KIT_FORMAT) throw new Error(`kit geometry: format ${view.getUint32(4, true)}, this build reads ${KIT_FORMAT}`);
  const length = view.getUint32(8, true);
  if (12 + length > bytes.byteLength) throw new Error('kit geometry: header runs past the end');
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + length)));
  const base = align4(12 + length);
  const props = new Map();
  for (const h of header.props) {
    const v = h.vertices;
    const end = base + Math.max(h.position + v * 6, h.normal + v * 4, h.uv + v * 4, h.index + h.triangles * 6);
    if (end > bytes.byteLength) throw new Error(`kit geometry: ${h.id} runs past the end`);
    const q = undelta16(unplanes16(bytes, base + h.position, v * 3), 3);
    const position = new Float32Array(v * 3);
    for (let i = 0; i < q.length; i++) {
      const k = i % 3;
      position[i] = h.min[k] + (q[i] / 65535) * (h.max[k] - h.min[k]);
    }
    const n8 = new Int8Array(bytes.buffer, bytes.byteOffset + base + h.normal, v * 4);
    const normal = new Float32Array(v * 3);
    for (let i = 0; i < v; i++) {
      const x = n8[i * 4] / 127;
      const y = n8[i * 4 + 1] / 127;
      const z = n8[i * 4 + 2] / 127;
      const l = Math.sqrt(x * x + y * y + z * z) || 1;
      normal[i * 3] = x / l;
      normal[i * 3 + 1] = y / l;
      normal[i * 3 + 2] = z / l;
    }
    const uq = undelta16(unplanes16(bytes, base + h.uv, v * 2), 2);
    const uv = new Float32Array(v * 2);
    for (let i = 0; i < uq.length; i++) uv[i] = uq[i] / 65535;
    const index = decodeIndex(unplanes16(bytes, base + h.index, h.triangles * 3));
    for (let i = 0; i < index.length; i++) if (index[i] >= v) throw new Error(`kit geometry: ${h.id} has a triangle past its last vertex`);
    props.set(h.id, { id: h.id, vertices: v, triangles: h.triangles, min: h.min, max: h.max, position, normal, uv, index });
  }
  return { kit: header.kit, lod: header.lod, atlas: header.atlas, props };
}
