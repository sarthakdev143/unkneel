// The one knife (CONTRACT 9.8 "The knife's motion"): the New knife (view/knifeArc.js, a chunk
// the viewmodel imports after boot and the match load waits for). Until its chunk is in, the
// knife slot draws nothing. Display only: the sim, the server, the wire, damage, reach and
// timings never read it. (The Old knife was deleted in the Tier 5 pass: it existed only as a
// fallback while the New chunk loaded, and as a style only tests could set.)

export const KNIFE_NEW = 'new';

/** The New knife's first-person code (view/knifeArc.js), null until its chunk is in. */
let newImpl = null;

/** The knife animation on: always the New knife. */
export function knifeStyle() {
  return KNIFE_NEW;
}

/** The viewmodel (view/index.js), once the New knife's chunk is in: view/knifeArc.js. */
export function setNewKnife(mod) {
  newImpl = mod || null;
}

/** The New knife's first-person code, null until its chunk is in. */
export function newKnife() {
  return newImpl;
}
