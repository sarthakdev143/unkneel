// Dev only: 16-bit PCM WAV writer for rendered sounds (Node).

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * @param {string} path
 * @param {Float32Array[]} channels equal lengths
 * @param {number} sampleRate
 * @param {number} [padSeconds] trailing silence (analysis tools like a little room)
 */
export function writeWav(path, channels, sampleRate, padSeconds = 0) {
  const nch = channels.length;
  const frames = channels[0].length + Math.round(padSeconds * sampleRate);
  const data = Buffer.alloc(44 + frames * nch * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + frames * nch * 2, 4);
  data.write('WAVE', 8);
  data.write('fmt ', 12);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(nch, 22);
  data.writeUInt32LE(sampleRate, 24);
  data.writeUInt32LE(sampleRate * nch * 2, 28);
  data.writeUInt16LE(nch * 2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(frames * nch * 2, 40);
  let o = 44;
  for (let i = 0; i < channels[0].length; i++) {
    for (let c = 0; c < nch; c++) {
      const v = Math.max(-1, Math.min(1, channels[c][i]));
      data.writeInt16LE(Math.round(v * 32767), o);
      o += 2;
    }
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

/** File-system safe name for a sound id. */
export const fileName = (id) => id.replace(/[^a-z0-9_]+/gi, '_');
