// Byte codec of the binary snapshot (CONTRACT 4.5): a growable writer and a bounds-checked reader
// with LEB128 varints (unsigned `uv`, zigzag `sv`), little-endian float64 and `num`, an exact
// encoding of any double that keeps the common ones short. No imports: shared/protocol.js builds
// the snapshot frame on top of this.

/** Largest magnitude `num` sends as an integer (zigzag × 4 + tag stays below 2^53). */
const NUM_INT_LIMIT = 2 ** 48;
const TWO_31 = 0x80000000;
const TRUNCATED = 'snapshot frame truncated';

/** Zigzag: 0, -1, 1, -2, ... -> 0, 1, 2, 3, ... (arithmetic: exact up to 2^52). */
const zigzag = (v) => (v >= 0 ? v * 2 : -v * 2 - 1);

export class ByteWriter {
  /** @param {number} [size] initial capacity in bytes */
  constructor(size = 1024) {
    this.buf = new Uint8Array(Math.max(16, size));
    this.view = new DataView(this.buf.buffer);
    /** Bytes written so far. */
    this.len = 0;
  }

  reset() {
    this.len = 0;
  }

  /** Make room for `n` more bytes. */
  room(n) {
    if (this.len + n <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.len + n));
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  /** @param {number} v 0..255 */
  u8(v) {
    this.room(1);
    this.buf[this.len++] = v;
  }

  /** Unsigned varint. @param {number} v an integer 0 .. 2^53 - 1 */
  uv(v) {
    this.room(10);
    const buf = this.buf;
    let n = this.len;
    if (v < TWO_31) {
      while (v >= 0x80) {
        buf[n++] = (v & 0x7f) | 0x80;
        v >>>= 7;
      }
    } else {
      // Callers pass integers up to 2^53 - 1; anything else (never sent) must not spin forever.
      if (!(v <= Number.MAX_SAFE_INTEGER)) v = 0;
      while (v >= 0x80) {
        buf[n++] = (v % 0x80) + 0x80;
        v = Math.floor(v / 0x80);
      }
    }
    buf[n++] = v;
    this.len = n;
  }

  /** Signed (zigzag) varint. @param {number} v an integer, |v| < 2^52 */
  sv(v) {
    this.uv(zigzag(v));
  }

  /** @param {number} v */
  f64(v) {
    this.room(8);
    this.view.setFloat64(this.len, v, true);
    this.len += 8;
  }

  /**
   * Any double, exactly (-0 travels as 0, like JSON). One varint whose low two bits say what it
   * holds: 0 an integer, 1 a whole number of hundredths, 2 a whole number of 1e-5 (the client's
   * rounded angles), each only when dividing it back gives the very same double; 3 alone means a
   * raw float64 follows (9 bytes in all).
   * @param {number} v
   */
  num(v) {
    if (Number.isInteger(v)) {
      if (v <= NUM_INT_LIMIT && v >= -NUM_INT_LIMIT) {
        this.uv(zigzag(v) * 4);
        return;
      }
    } else if (v === v && v !== Infinity && v !== -Infinity) {
      let n = Math.round(v * 100);
      if (n / 100 === v && n <= NUM_INT_LIMIT && n >= -NUM_INT_LIMIT) {
        this.uv(zigzag(n) * 4 + 1);
        return;
      }
      n = Math.round(v * 1e5);
      if (n / 1e5 === v && n <= NUM_INT_LIMIT && n >= -NUM_INT_LIMIT) {
        this.uv(zigzag(n) * 4 + 2);
        return;
      }
    }
    this.u8(3);
    this.f64(v);
  }

  /** @param {Uint8Array} bytes appended as they are */
  bytes(bytes) {
    this.room(bytes.length);
    this.buf.set(bytes, this.len);
    this.len += bytes.length;
  }

  /** A copy of what was written: safe to hand to a socket while this writer is reused. */
  toBytes() {
    return this.buf.slice(0, this.len);
  }
}

export class ByteReader {
  /** @param {Uint8Array} bytes */
  constructor(bytes) {
    this.buf = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = 0;
  }

  /** True when every byte has been read. */
  get done() {
    return this.pos >= this.buf.length;
  }

  u8() {
    if (this.pos >= this.buf.length) throw new RangeError(TRUNCATED);
    return this.buf[this.pos++];
  }

  uv() {
    let out = 0;
    let scale = 1;
    for (let i = 0; i < 8; i++) {
      const b = this.u8();
      out += (b & 0x7f) * scale;
      if (b < 0x80) return out;
      scale *= 0x80;
    }
    throw new RangeError('varint too long');
  }

  sv() {
    const u = this.uv();
    return u % 2 === 0 ? u / 2 : -(u + 1) / 2;
  }

  f64() {
    if (this.pos + 8 > this.buf.length) throw new RangeError(TRUNCATED);
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }

  num() {
    const u = this.uv();
    const tag = u % 4;
    if (tag === 3) return this.f64();
    const z = (u - tag) / 4;
    const n = z % 2 === 0 ? z / 2 : -(z + 1) / 2;
    return tag === 0 ? n : tag === 1 ? n / 100 : n / 1e5;
  }
}
