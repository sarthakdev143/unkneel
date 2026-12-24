// The loose props of the action (grenades, the knife, reload loose ends): each equipment model
// is built once via ctx.weaponModels, hidden in the rig and its programs compiled as soon as it
// is made, then placed rigid in the hand that holds it whenever the action shows it. Kept as it
// was inline in createViewmodel: the place takes the frame's action pose and the dev overrides
// per call, and the ctx (assigned at init) is read through a getter.

import { frameMul } from './mathx.js';

const PROP_IDS = ['frag', 'flash', 'smoke', 'knife', 'shell_12g', 'speedloader_44'];

/**
 * @param {{getCtx: () => any, rig: any}} deps the rig group the props are added to, and the viewmodel's ctx (read at each call)
 */
export function createPropCache(deps) {
  const rig = deps.rig;
  /** @type {Map<string, any>} */
  const props = new Map();
  /** Each prop's own compile: the promise that settles when its programs are linked. */
  /** @type {Map<string, Promise<void>>} */
  const propReady = new Map();

  function prop(id) {
    const ctx = deps.getCtx();
    if (props.has(id)) return props.get(id);
    let model = null;
    try {
      model = ctx.weaponModels?.buildEquipmentModel?.(id, { lod: 0 }) || null;
    } catch (err) {
      ctx.debug?.reportError?.('viewmodel', err);
    }
    if (model) {
      model.visible = false;
      model.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = false;
          o.receiveShadow = false;
        }
      });
      rig.add(model);
      // Its programs are compiled as soon as it is made (the queue, a few a frame): a prop first
      // drawn in a replay must never link a program on a frame of it.
      const pending = ctx.engine?.precompile?.(model);
      if (pending && typeof pending.then === 'function') propReady.set(id, Promise.resolve(pending).catch(() => {}));
    }
    props.set(id, model);
    return model;
  }

  /** The loose prop of the action: rigid in the hand that holds it, wherever the fade has that hand. */
  function placeProp(ap, dev, gunShown) {
    const held = ap.prop;
    if (held.visible && held.hand >= 0) frameMul(held.frame, ap.hands[held.hand], held.local);
    for (const id of PROP_IDS) {
      const want = held.visible && held.id === id && (dev.noCull || !held.solo || !gunShown);
      const model = want ? prop(id) : props.get(id);
      if (!model) continue;
      model.visible = want;
      if (!want) continue;
      model.position.copy(held.frame.p);
      model.quaternion.copy(held.frame.q);
      if (id === 'speedloader_44') {
        // Once the rounds are in the cylinder only the empty loader comes away.
        for (const child of model.children) if (child.name.includes('brass')) child.visible = !ap.prop.bare;
      }
    }
  }

  return {
    /** The built model for `id` (built and compiled hidden the first time), or null. */
    prop,
    placeProp,
    /** The promise settling when `id`'s programs are linked, or undefined when it made none. */
    ready: (id) => propReady.get(id),
    /** Every built prop out of the rig (the viewmodel disposed). */
    dispose() {
      for (const model of props.values()) model?.removeFromParent();
      props.clear();
    },
  };
}
