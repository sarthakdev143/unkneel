// The light-bake samples of the static world: one per distinct (position to
// 2 mm, face normal), shared by every vertex of neighbouring quads that sits
// there. The mesher asks for a sample once per vertex, hundreds of thousands
// of times a map, so the lookup is an open-addressing table on typed arrays:
// it makes no garbage (string keys did, and the collector's pauses showed up
// as slices of the build that ran too long).

/**
 * @returns {{add: (x: number, y: number, z: number, nx: number, ny: number, nz: number, flat?: number) => number,
 *   reserve: (n: number) => void, readonly count: number, readonly position: Float32Array, readonly normal: Float32Array, readonly flat: Uint8Array}}
 */
export function createSampleTable() {
  let count = 0;
  let position = new Float32Array(3 * 4096);
  let normal = new Float32Array(3 * 4096);
  let flatFlags = new Uint8Array(4096);
  let size = 1 << 14;
  let keys = new Int32Array(size * 4);
  let values = new Int32Array(size).fill(-1);

  /** The slot holding this key, or the empty one where it belongs. */
  function slotOf(qx, qy, qz, qn) {
    const mask = size - 1;
    let i = ((Math.imul(qx, 73856093) ^ Math.imul(qy, 19349663) ^ Math.imul(qz, 83492791) ^ Math.imul(qn, 0x9e3779b1)) >>> 0) & mask;
    for (;;) {
      if (values[i] < 0) return i;
      const o = i * 4;
      if (keys[o] === qx && keys[o + 1] === qy && keys[o + 2] === qz && keys[o + 3] === qn) return i;
      i = (i + 1) & mask;
    }
  }

  function grow(to = size * 2) {
    const oldKeys = keys;
    const oldValues = values;
    const old = size;
    size = to;
    keys = new Int32Array(size * 4);
    values = new Int32Array(size).fill(-1);
    for (let i = 0; i < old; i++) {
      if (oldValues[i] < 0) continue;
      const o = i * 4;
      const j = slotOf(oldKeys[o], oldKeys[o + 1], oldKeys[o + 2], oldKeys[o + 3]);
      keys.set(oldKeys.subarray(o, o + 4), j * 4);
      values[j] = oldValues[i];
    }
  }

  return {
    /**
     * Make room for about `n` samples in one step (the mesher knows how many vertices are coming):
     * rebuilding the table and outgrowing the arrays one doubling at a time are each a pause.
     */
    reserve(n) {
      let want = size;
      while (want < n * 2) want *= 2;
      if (want > size) grow(want);
      if (n * 3 > position.length) {
        const p = new Float32Array(n * 3);
        p.set(position.subarray(0, count * 3));
        position = p;
        const nn = new Float32Array(n * 3);
        nn.set(normal.subarray(0, count * 3));
        normal = nn;
        const f = new Uint8Array(n);
        f.set(flatFlags.subarray(0, count));
        flatFlags = f;
      }
    },
    /**
     * @param {number} [flat] 1 = a face too small to shade per vertex: sampled once at its centre
     * @returns {number} sample index (shared by every vertex at this point with this normal)
     */
    add(x, y, z, nx, ny, nz, flat = 0) {
      const qx = Math.round(x * 500);
      const qy = Math.round(y * 500);
      const qz = Math.round(z * 500);
      const qn = (Math.round(nx * 4) + 4) * 81 + (Math.round(ny * 4) + 4) * 9 + Math.round(nz * 4) + 4;
      let slot = slotOf(qx, qy, qz, qn);
      if (values[slot] >= 0) return values[slot];
      const i = count++;
      if (i * 3 + 3 > position.length) {
        const p = new Float32Array(position.length * 2);
        p.set(position);
        position = p;
        const n = new Float32Array(normal.length * 2);
        n.set(normal);
        normal = n;
        const f = new Uint8Array(flatFlags.length * 2);
        f.set(flatFlags);
        flatFlags = f;
      }
      position[i * 3] = x;
      position[i * 3 + 1] = y;
      position[i * 3 + 2] = z;
      normal[i * 3] = nx;
      normal[i * 3 + 1] = ny;
      normal[i * 3 + 2] = nz;
      flatFlags[i] = flat;
      // Half full: double, and find this key's slot in the new table.
      if (count * 2 > size) {
        grow();
        slot = slotOf(qx, qy, qz, qn);
      }
      const o = slot * 4;
      keys[o] = qx;
      keys[o + 1] = qy;
      keys[o + 2] = qz;
      keys[o + 3] = qn;
      values[slot] = i;
      return i;
    },
    get count() {
      return count;
    },
    get position() {
      return position;
    },
    get normal() {
      return normal;
    },
    get flat() {
      return flatFlags;
    },
  };
}
