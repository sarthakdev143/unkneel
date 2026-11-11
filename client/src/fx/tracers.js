// Tracer rounds: a short bright streak that races from the muzzle to where the
// round ended. Pooled, one unsorted additive batch (streak sprites never need
// ordering among themselves).

import { CELL } from './atlas.js';
import { STRIDE } from './spriteBatch.js';

const REC = 10;
/** Drawn speed. Real rounds are three times faster and would be a single frame. */
const SPEED = 270;
/** Width of the quad; the lit core is about a third of it. */
const WIDTH = 0.05;
const MIN_DISTANCE = 3.5;

/**
 * @param {ReturnType<import('./spriteBatch.js').createSpriteBatch>} batch unsorted
 * @param {number} capacity
 */
export function createTracers(batch, capacity) {
  // ax ay az, dx dy dz, distance, head (metres travelled), streak length, heat
  const T = new Float32Array(capacity * REC);
  let count = 0;

  return {
    get count() {
      return count;
    },

    /** @param {number} heat brightness / colour of the streak (1.1 = pale yellow) */
    spawn(ax, ay, az, bx, by, bz, heat) {
      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < MIN_DISTANCE) return;
      // A full pool drops the tracer that is furthest along.
      let i = count;
      if (count >= capacity) {
        i = 0;
        let best = -1;
        for (let k = 0; k < count; k++) {
          const done = T[k * REC + 7] / T[k * REC + 6];
          if (done > best) {
            best = done;
            i = k;
          }
        }
      } else {
        count++;
      }
      const o = i * REC;
      const inv = 1 / dist;
      T[o] = ax;
      T[o + 1] = ay;
      T[o + 2] = az;
      T[o + 3] = dx * inv;
      T[o + 4] = dy * inv;
      T[o + 5] = dz * inv;
      T[o + 6] = dist;
      // The streak appears a little way out, never glued to the muzzle.
      T[o + 7] = Math.min(dist * 0.25, 2.2);
      T[o + 8] = Math.min(Math.max(dist * 0.32, 1.6), 11);
      T[o + 9] = heat;
    },

    update(dt) {
      const S = batch.stage;
      let i = 0;
      while (i < count) {
        const o = i * REC;
        const dist = T[o + 6];
        const head = T[o + 7] + SPEED * dt;
        const len = T[o + 8];
        const tail = head - len > 0 ? head - len : 0;
        if (tail >= dist) {
          count--;
          if (i !== count) for (let k = 0; k < REC; k++) T[o + k] = T[count * REC + k];
          continue;
        }
        T[o + 7] = head;
        const front = head < dist ? head : dist;
        const mid = (front + tail) * 0.5;
        const span = front - tail;
        const w = i * STRIDE;
        S[w] = T[o] + T[o + 3] * mid;
        S[w + 1] = T[o + 1] + T[o + 4] * mid;
        S[w + 2] = T[o + 2] + T[o + 5] * mid;
        S[w + 3] = WIDTH;
        S[w + 4] = 1;
        S[w + 5] = 1;
        S[w + 6] = 1;
        // The streak shortens into the wall and dims as it does.
        S[w + 7] = 0.35 + 0.65 * Math.min(1, span / len);
        S[w + 8] = 0;
        S[w + 9] = CELL.TRACER;
        S[w + 10] = T[o + 9];
        S[w + 11] = 0;
        S[w + 12] = T[o + 3] * span;
        S[w + 13] = T[o + 4] * span;
        S[w + 14] = T[o + 5] * span;
        S[w + 15] = -1;
        S[w + 16] = 1;
        S[w + 17] = 1;
        S[w + 18] = -1e4;
        S[w + 19] = 0;
        i++;
      }
      batch.commit(count);
    },

    clear() {
      count = 0;
      batch.commit(0);
    },
  };
}
