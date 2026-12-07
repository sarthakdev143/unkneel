// The game's sonic DNA (tools/sfx): the piece the recorded stings are built from, so the family
// reads as one voice wherever it is made (the stings of the match flow, the medals).
//
// What is left of it is a room: a filter on a recording, never a generator. The glockenspiel that
// used to carry the family (the bells in D under the victory, the defeat, the rise and every medal)
// left the game in wave 14 - the owner heard it as "vibes as if it is a ninja name" - and the
// family's voice is now the struck metal of the impact pack. The one thing the house still allows
// under a recorded hit is a pad (a chord's body), and only where the house already uses one (the
// match's own stings).

import { reverb } from '../../client/src/audio/synth/dsp.js';

/**
 * Stereo from mono with a little baked room: dry centre, decorrelated reverb either side.
 * @param {any} h @param {Float32Array} x @param {number} wet @param {number} size @param {number} seed
 */
export function room(h, x, wet, size, seed) {
  const l = Float32Array.from(x);
  const r = Float32Array.from(x);
  h.mixInPlace(l, reverb(x, { size, decay: 0.8, damp: 0.45, seed }), wet);
  h.mixInPlace(r, reverb(x, { size: size * 1.07, decay: 0.8, damp: 0.45, seed: seed + 9 }), wet);
  return [l, r];
}
