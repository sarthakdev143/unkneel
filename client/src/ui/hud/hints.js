// Contextual line under the crosshair. One slot, one message at a time, by
// priority: grenade cook meter, spawn protection, reload progress, RELOAD /
// NO AMMO / LOW AMMO. All derived from the predicted PlayerState each frame.

import { EV } from '../../../../shared/events.js';
import { RELOAD, EQUIP_PHASE, EQUIP_KIND, SPAWN_PROTECTION, PHASE } from '../../../../shared/constants.js';
import { EQUIPMENT, LETHAL_ID } from '../../../../shared/weapons.js';
import { h, flag, scaleCell, pulse } from './util.js';
import { createGlyph } from './glyphs.js';
import { LOW_AMMO_FRACTION } from './weapon.js';

const NONE = 0;
const COOK = 1;
const PROTECT = 2;
const RELOADING = 3;
const RELOAD_HINT = 4;
const NO_AMMO = 5;
const LOW_AMMO = 6;
/** The cook meter turns to its warning colour for the last part of the fuse. */
const COOK_DANGER = 0.68;

function row(parent, modifier) {
  const el = h('div', `hud-hint hud-hint--${modifier}`, parent);
  return { el, show: flag(el, 'is-active') };
}

function meter(parent) {
  const bar = h('div', 'hud-bar hud-hint__bar', parent);
  return scaleCell(h('i', null, bar));
}

export function createHints(hud) {
  const el = h('div', 'hud-hints', hud.fade);

  const cook = row(el, 'cook');
  cook.el.append(createGlyph(LETHAL_ID, 'hud-hint__glyph'));
  h('span', 'hud-hint__text', cook.el, 'Cooking');
  const setCook = meter(cook.el);
  const setCookDanger = flag(cook.el, 'is-danger');

  const protect = row(el, 'protect');
  protect.el.append(createGlyph('shield', 'hud-hint__glyph'));
  h('span', 'hud-hint__text', protect.el, 'Spawn protection');
  const setProtect = meter(protect.el);

  const reloading = row(el, 'reloading');
  h('span', 'hud-hint__text', reloading.el, 'Reloading');
  const setReloading = meter(reloading.el);

  const reload = row(el, 'reload');
  const reloadKey = h('span', 'hud-key', reload.el, 'R');
  h('span', 'hud-hint__text', reload.el, 'Reload');

  const empty = row(el, 'empty');
  h('span', 'hud-hint__text', empty.el, 'No ammo');
  const swapKey = h('span', 'hud-key', empty.el, 'X');
  h('span', 'hud-hint__sub', empty.el, 'Swap weapon');
  const setReloadUnbound = flag(reloadKey, 'is-unbound');
  const setSwapUnbound = flag(swapKey, 'is-unbound');
  /**
   * The key chips follow the player's bindings (read when a hint appears, not every frame). A key
   * removed in Controls: no cap at all (never "[—]"), the line says the action alone.
   */
  const syncKeys = () => {
    const input = hud.ctx?.input;
    if (!input?.keyFor) return;
    const reloadName = input.keyFor('reload') || '';
    const swapName = input.keyFor('swap') || input.keyFor('weapon2') || '';
    reloadKey.textContent = reloadName;
    swapKey.textContent = swapName;
    setReloadUnbound(reloadName === '');
    setSwapUnbound(swapName === '');
  };

  const low = row(el, 'low');
  h('span', 'hud-hint__text', low.el, 'Low ammo');

  const rows = [null, cook, protect, reloading, reload, empty, low];
  const nudge = pulse(el, [{ transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 160 });
  const nudgeEmpty = pulse(empty.el, [{ transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 160 });
  let active = NONE;
  /** Set once the ammo hints have been moved onto the weapon cluster. */
  let setWarnOn = null;
  // A dry trigger pull makes the reload / no-ammo line jump once.
  hud.on(EV.LOCAL_DRY_FIRE, () => {
    if (active === RELOAD_HINT) nudge.play();
    else if (active === NO_AMMO) nudgeEmpty.play();
  });

  function pick(S) {
    const s = S.state;
    // Only in a live round: before it, the countdown has this place and no weapon works anyway. Nor
    // while CLICK TO PLAY is up: it stands on this spot, and nothing can be done before the click.
    if (!S.alive || !s || S.phase !== PHASE.LIVE || S.resume) return NONE;
    if (s.equipPhase === EQUIP_PHASE.COOK && s.equipKind === EQUIP_KIND.LETHAL) return COOK;
    // The magazine of the gun in the hands (none with the knife out: S.def null). An empty one comes
    // before the protection: a gun that comes up empty (a rise draws the primary as it was, 6.4)
    // reloads by itself once up and says so from the first frame; one with no rounds left says NO AMMO.
    const mag = S.def && s.nextSlot < 0 ? s.ammo[s.slot] : -1;
    if (mag >= 0 && s.reloadPhase !== RELOAD.NONE) {
      if (s.reloadEmpty || s.spawnProt <= 0) return RELOADING;
    } else if (mag === 0) return s.reserve[s.slot] === 0 ? NO_AMMO : s.switchTimer > 0 ? RELOADING : RELOAD_HINT;
    if (s.spawnProt > 0) return PROTECT;
    if (mag < 0 || s.switchTimer > 0) return NONE;
    if (mag <= Math.ceil(S.def.magSize * LOW_AMMO_FRACTION) && s.reserve[s.slot] > 0) return LOW_AMMO;
    return NONE;
  }

  return {
    update(S) {
      const next = pick(S);
      if (next !== active) {
        if (next === RELOAD_HINT || next === NO_AMMO) syncKeys();
        if (rows[active]) rows[active].show(false);
        if (rows[next]) rows[next].show(true);
        active = next;
        const host = low.el.parentElement;
        if (host && host.classList.contains('hud-weapon__warn')) {
          if (!setWarnOn) setWarnOn = flag(host, 'is-on');
          setWarnOn(next === LOW_AMMO || next === NO_AMMO);
        }
      }
      if (active === NONE) return;
      const s = S.state;
      if (active === COOK) {
        const f = s.cookTimer / EQUIPMENT[LETHAL_ID].fuse;
        setCook(1 - f);
        setCookDanger(f >= COOK_DANGER);
      } else if (active === PROTECT) {
        setProtect(s.spawnProt / SPAWN_PROTECTION);
      } else if (active === RELOADING) {
        const def = S.def;
        // Magazine reloads run on a clock; shell reloads fill the tube one round at a time.
        const f = def.reloadType === 'shell' ? s.ammo[s.slot] / def.magSize : s.reloadTimer / (s.reloadEmpty ? def.reloadEmptyTime : def.reloadTime);
        setReloading(f);
      }
    },
    reset() {},
  };
}
