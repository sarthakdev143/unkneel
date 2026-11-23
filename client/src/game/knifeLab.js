// Training's knife lab (CONTRACT 9.3 "Knife style"): K flips the knife's animation between New (the
// knife everyone plays) and Old (the knife before 2026-11-23), so the owner can compare the two by
// feel, with the knife's targets close in front of the spawn and its hits and kills in the practice
// tally. A chunk of its own: the offline authority (offline.js) imports it when Training starts, so
// no online player ever downloads it, and online nothing listens for K and the knife is always New.
// Display only: the knife's damage, reach, timings and every hit are the same either way; the style
// on goes into the small registry (core/knifeStyle.js) that the first-person view, the camera and
// the HUD read.
//
// A press while a swing runs waits for it to end (a swing never changes its look half way), and
// disposing the lab puts New back on.

import { KNIFE_NEW, KNIFE_OLD, knifeStyle, setKnifeStyle, setOldKnife } from '../core/knifeStyle.js';
// The Old knife's first-person code comes with the lab (this chunk), never with an online match.
import { createOldKnife } from '../view/knifeOld.js';

/**
 * &knife: the knife lab's targets, about the local player's spawn (metres ahead along its facing,
 * metres to its right), each facing the player ('face'), turned away ('back') or side on ('side');
 * `walk`: to and fro across the way it faces, this far either side (slow: offline.js WALK_PERIOD).
 * The first stands inside the knife's reach (2 m) straight ahead.
 */
export const KNIFE_PIT = Object.freeze([
  Object.freeze({ ahead: 1.6, side: 0, face: 'face', walk: 0 }),
  Object.freeze({ ahead: 3.4, side: -2.2, face: 'back', walk: 0 }),
  Object.freeze({ ahead: 3.4, side: 2.2, face: 'side', walk: 0 }),
  Object.freeze({ ahead: 5.6, side: 0, face: 'face', walk: 1.4 }),
]);
/** Where KNIFE_PIT puts its targets in front of a spawn: {x, z, yaw, walk, name} each. */
export function knifePit(own) {
  const fx = -Math.sin(own.yaw);
  const fz = -Math.cos(own.yaw);
  return KNIFE_PIT.map((p, i) => ({
    x: own.x + fx * p.ahead - fz * p.side,
    z: own.z + fz * p.ahead + fx * p.side,
    yaw: p.face === 'face' ? own.yaw + Math.PI : p.face === 'back' ? own.yaw : own.yaw + Math.PI / 2,
    walk: p.walk,
    name: `Knife ${i + 1}`,
  }));
}

/** Typing in a field (the chat) is never a K press. */
function typing(e) {
  const t = e && e.target;
  if (!t) return false;
  const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable === true;
}

/**
 * @param {{addEventListener: Function, removeEventListener: Function}|null} target where the keys arrive (window), null: none
 */
export function createKnifeLab(target) {
  /** The style a K press asked for, '': none waiting. */
  let pending = '';
  setOldKnife(createOldKnife);

  /** One flip of New / Old from what is on (or already asked for). */
  function toggle() {
    const from = pending || knifeStyle();
    pending = from === KNIFE_OLD ? KNIFE_NEW : KNIFE_OLD;
  }
  function onKey(e) {
    if (!e || e.code !== 'KeyK' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    toggle();
  }
  target?.addEventListener('keydown', onKey);

  return {
    onKey,
    toggle,
    /** The style waiting for the swing to end, '': none. */
    pending: () => pending,
    /**
     * Each tick, after the local player's step: a waiting style goes on once no swing runs.
     * @param {{meleeTimer: number}} state
     */
    step(state) {
      if (!pending || state.meleeTimer > 0) return;
      setKnifeStyle(pending);
      pending = '';
    },
    pit: knifePit,
    dispose() {
      target?.removeEventListener('keydown', onKey);
      pending = '';
      setKnifeStyle(KNIFE_NEW);
      setOldKnife(null);
    },
  };
}
