// The verdict on a spawn swap's picture (tools/spawn-swap-check.mjs, CONTRACT 9.8), by time, not by frame
// count: each frame the page drew is judged against what the swap blend prescribes for that moment of the
// new gun's draw, read from the simulation's own draw timer (the progress v of what was left of the draw
// when the re-equip landed). So it holds at any frame rate: a frame that falls in the old gun's short
// holster is checked as one, a frame that does not is not needed.
//   before SWAP_SPLIT (less a tolerance): the old gun is drawn, and past a little of it, below its rest height;
//   after it (plus the tolerance):        the new gun is drawn;
//   the new gun early in its draw (v < SWAP_SPLIT + 0.15): below its rest height (coming up, never popped in at rest).
// A frame is [ms, gun drawn ('' none), its height in view space, the simulation's primary, its switchTimer s].

import { SWAP_SPLIT } from '../client/src/view/swapBlend.js';

/**
 * @param {Array<[number, string, number, string, number]>} frames in drawing order
 * @param {{from: string, to: string, drawTime: number, split?: number, tol?: number}} o
 * @returns {{ok: boolean, why: string, during: number, bad: Array<[string, any]>, rest: number}}
 */
export function swapBlendVerdict(frames, { from, to, drawTime, split = SWAP_SPLIT, tol = 0.12 }) {
  const land = frames.findIndex((f) => f[3] === to);
  if (land < 1) return { ok: false, why: land < 0 ? 'the re-equip never landed' : 'no frame before it', during: 0, bad: [], rest: 0 };
  const before = frames.slice(0, land).filter((f) => f[1] === from);
  if (before.length === 0) return { ok: false, why: `the old gun (${from}) was not in the hands before`, during: 0, bad: [], rest: 0 };
  // The old gun's rest height: the last frame before the re-equip landed. The new gun's own rest, which
  // can sit a few cm off the old gun's (tuning.js): its height once its draw is over, when the samples
  // run past the draw; the old gun's stands in when they stop inside it.
  const rest = before[before.length - 1][2];
  const settled = frames.slice(land).find((f) => f[3] === to && !(f[4] > 0) && f[1] === to);
  const restTo = settled ? settled[2] : rest;
  const u = (f) => 1 - Math.max(0, f[4]) / drawTime;
  const u0 = u(frames[land]);
  const bad = [];
  let during = 0;
  for (let i = land; i < frames.length; i++) {
    const f = frames[i];
    if (f[3] !== to || !(f[4] > 0)) break;
    during++;
    const v = u0 < 1 ? (u(f) - u0) / (1 - u0) : 1;
    if (v < split - tol && f[1] !== from) bad.push(['the new gun is drawn before the old one has gone down', f]);
    if (v > split + tol && f[1] !== to) bad.push(['the old gun is still drawn', f]);
    if (v >= split - tol && v <= split + tol && f[1] !== from && f[1] !== to) bad.push(['neither gun is drawn at the handover', f]);
    if (f[1] === from && v > 0.6 * split && f[2] > rest - 0.02) bad.push(['the old gun is not going down', f]);
    if (f[1] === to && v < split + 0.15 && f[2] > restTo - 0.03) bad.push(['the new gun at rest in its draw (a pop)', f]);
  }
  if (during === 0) return { ok: false, why: 'no frame was drawn during the draw', during, bad, rest };
  return { ok: bad.length === 0, why: bad.length ? bad[0][0] : '', during, bad, rest };
}
