// What a soldier's hands hold (animator.js, CONTRACT 9.9): the built weapon record and its
// reload-split bookkeeping, the one-shot attachments (knife, grenade, speed loader) and the moving
// parts (mag, pump, bolt) the gestures drive. The animator passes the anchors and env it already
// holds, the gestures object whose fields the parts read every frame, and the dropped-gun record
// a weapon swap clears; this module owns the held state and nothing else. The animator reads the
// held weapon back through the getters.

import { WEAPONS, MELEE } from '../../../../shared/weapons.js';

/**
 * Seconds a soldier keeps its weapon's reload split (lod 1's magazine as a mesh of its own,
 * weaponRack.js) after a reload ends: a reload straight after does not swap the meshes back and
 * forth. The swap itself is invisible (the magazine is seated at both ends).
 */
export const RELOAD_SPLIT_HOLD = 0.5;

/**
 * @param {{anchors: any, env: any, g: any, drop: any}} deps the soldier's anchors and env, the gestures (its mag/cycle/attachment fields drive the parts) and the dropped-gun record
 */
export function createHeldWeapon(deps) {
  const { anchors, env, g, drop } = deps;
  /** @type {any} weapon record of weaponRack.buildWeapon */
  let weapon = null;
  let weaponId = '';
  /** The equipped camo of whoever this soldier is (setCamo). */
  let camo = 'stock';
  let knife = null;
  let grenade = null;
  let loader = null;
  let grenadeKind = '';
  let partsDirty = false;
  /** The reload split is shown (RELOAD_SPLIT_HOLD); `splitHold` counts down after a reload. */
  let splitOn = false;
  let splitHold = 0;

  function freeze(node) {
    node.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
  }

  function restoreParts() {
    if (!weapon || !partsDirty) return;
    for (const name in weapon.rest) {
      const part = weapon.parts[name];
      part.position.copy(weapon.rest[name]);
      part.visible = true;
      part.updateMatrix();
    }
    partsDirty = false;
  }

  /**
   * What the hands hold: a gun, the knife ('knife'), or nothing (anything else, '' included:
   * never whatever was held before, which matters to a soldier reused from the pool).
   */
  function setWeapon(id) {
    const next = id === MELEE.id || WEAPONS[id] ? id : '';
    if (next === weaponId) return;
    weaponId = next;
    if (weapon) weapon.object.removeFromParent();
    weapon = next ? env.weapons.buildWeapon(next, camo) : null;
    partsDirty = false;
    // A new weapon is built whole.
    splitOn = false;
    splitHold = 0;
    drop.active = false;
    if (!weapon) return;
    weapon.rest = {};
    for (const name of ['mag', 'pump', 'bolt']) if (weapon.parts[name]) weapon.rest[name] = weapon.parts[name].position.clone();
    freeze(weapon.object);
    anchors.handR.add(weapon.object);
  }

  /** The owner's camo (read at its spawn): a gun in the hands is rebuilt in it. @param {string} next */
  function setCamo(next) {
    const c = next || 'stock';
    if (c === camo) return;
    camo = c;
    if (!weaponId) return;
    const held = weaponId;
    weaponId = '';
    setWeapon(held);
  }

  function attachment(kind) {
    const model = env.weapons.buildEquipment(kind);
    freeze(model);
    model.visible = false;
    anchors.handL.add(model);
    return model;
  }

  function applyParts() {
    if (!weapon) return;
    const mag = weapon.parts.mag;
    if (mag && weapon.rest.mag) {
      if (g.magW > 0 || partsDirty) {
        mag.position.copy(g.magPos).multiplyScalar(g.magW).add(weapon.rest.mag);
        mag.visible = !g.magHidden;
        mag.updateMatrix();
        partsDirty = true;
      }
    }
    const moving = g.cycleKind === 'pump' ? weapon.parts.pump : weapon.parts.bolt;
    const rest = g.cycleKind === 'pump' ? weapon.rest.pump : weapon.rest.bolt;
    if (moving && rest && (g.partTravel !== 0 || partsDirty)) {
      moving.position.copy(rest);
      moving.position.z += g.partTravel;
      moving.updateMatrix();
      partsDirty = true;
    }
    if (g.magW <= 0 && g.partTravel === 0 && g.reloadT < 0 && g.cycleT < 0 && partsDirty) restoreParts();
  }

  /** Show the weapon's reload split (lod 1: the magazine a mesh of its own, one draw call more) or the whole model. */
  function showSplit(on) {
    if (on === splitOn) return;
    splitOn = on;
    const split = weapon?.split;
    if (!split) return;
    for (let i = 0; i < split.whole.length; i++) split.whole[i].visible = !on;
    for (let i = 0; i < split.split.length; i++) split.split[i].visible = on;
  }

  /** While a reload runs and RELOAD_SPLIT_HOLD after it, the magazine can leave the gun. */
  function updateSplit(dt) {
    if (g.reloadT >= 0) splitHold = RELOAD_SPLIT_HOLD;
    else if (splitHold > 0) splitHold -= dt;
    showSplit(splitHold > 0);
  }

  function applyAttachments() {
    if (g.showKnife && !knife) knife = attachment('knife');
    if (knife) knife.visible = g.showKnife;
    if (g.showGrenade && (!grenade || grenadeKind !== g.equipKind)) {
      grenade?.removeFromParent();
      grenadeKind = g.equipKind;
      grenade = attachment(grenadeKind);
    }
    if (grenade) grenade.visible = g.showGrenade;
    // A revolver's speed loader, from the belt into the cylinder: made the first time it is needed.
    // A hand-sized prop for about 0.6 s: it casts no shadow, so it adds no shadow-pass draw calls.
    if (g.showLoader && !loader) {
      loader = attachment('speedloader_44');
      loader.traverse((o) => {
        o.castShadow = false;
      });
    }
    if (loader) loader.visible = g.showLoader;
  }

  /** The dropped gun is the whole model, and a respawn goes back to a living hold: the reload split's hold ends at once. */
  function clearSplit() {
    splitHold = 0;
    showSplit(false);
  }

  return {
    setWeapon, setCamo, applyParts, updateSplit, applyAttachments, restoreParts, showSplit, clearSplit,
    /** The soldier is gone: every held model leaves its parent and the gun record is dropped. */
    dispose() {
      weapon?.object.removeFromParent();
      knife?.removeFromParent();
      grenade?.removeFromParent();
      loader?.removeFromParent();
      weapon = null;
    },
    /** Detach the dropped weapon of a corpse (the manager caps how many lie around). */
    removeWeapon() {
      weapon?.object.removeFromParent();
      weapon = null;
      weaponId = '';
      drop.active = false;
    },
    get weapon() { return weapon; },
    get weaponId() { return weaponId; },
    get knife() { return knife; },
    get grenade() { return grenade; },
  };
}
