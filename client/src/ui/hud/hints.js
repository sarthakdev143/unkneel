// Contextual line under the crosshair. One slot, one message at a time, by
// priority: grenade cook meter, locked peek & fire, spawn protection, reload
// progress, RELOAD / NO AMMO / LOW AMMO. All derived from the predicted
// PlayerState each frame, except the lean line, which follows EV.LEAN_LOCKED.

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
const LEAN_LOCKED = 7;
/** How long the peek & fire lock card stays after the last locked press (long enough to read its second line). */
export const LEAN_LOCKED_MS = 3500;
export const LEAN_LOCKED_TEXT = 'Peek & fire is locked';
/**
 * The shortest truthful way to unlock it. Plain text: a link cannot be clicked under pointer lock.
 * @param {{kind?: string}|null|undefined} profile
 * @param {{google?: string}|null} [config] omitted, or Google configured: the sign-in line. `google === ''`: local progress.
 */
export function leanUnlockLine(profile, config) {
  if (profile && profile.kind === 'account') return 'Unlock it from the pause menu: invite friends, watch ads or support the game';
  if (config && config.google === '') return 'Progress is kept on this browser';
  return 'Sign in with Google for 30 days free';
}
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
  /** The key chips follow the player's bindings (read when a hint appears, not every frame). */
  const syncKeys = () => {
    const input = hud.ctx?.input;
    if (!input?.keyFor) return;
    reloadKey.textContent = input.keyFor('reload') || '—';
    swapKey.textContent = input.keyFor('swap') || input.keyFor('weapon2') || '—';
  };

  const low = row(el, 'low');
  h('span', 'hud-hint__text', low.el, 'Low ammo');

  // Peek & fire locked: shown once per press, never a panel, never the pointer lock.
  const leanLocked = row(el, 'leanlocked');
  leanLocked.el.append(createGlyph('lock', 'hud-hint__glyph'));
  h('span', 'hud-hint__text', leanLocked.el, LEAN_LOCKED_TEXT);
  const leanLine = h('span', 'hud-hint__sub hud-hint__unlock', leanLocked.el, '');

  const rows = [null, cook, protect, reloading, reload, empty, low, leanLocked];
  const nudge = pulse(el, [{ transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 160 });
  const nudgeEmpty = pulse(empty.el, [{ transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 160 });
  let active = NONE;
  /** Set once the ammo hints have been moved onto the weapon cluster. */
  let setWarnOn = null;
  /** A locked lean press (core/input): shown from the next frame for LEAN_LOCKED_MS; each press restarts it. */
  let leanPressed = false;
  let leanUntil = -Infinity;
  hud.on(EV.LEAN_LOCKED, () => {
    leanPressed = true;
  });

  // A dry trigger pull makes the reload / no-ammo line jump once.
  hud.on(EV.LOCAL_DRY_FIRE, () => {
    if (active === RELOAD_HINT) nudge.play();
    else if (active === NO_AMMO) nudgeEmpty.play();
  });

  function pick(S) {
    const s = S.state;
    // Only in a live round: before it, the countdown has this place and no weapon works anyway.
    if (!S.alive || !s || S.phase !== PHASE.LIVE) return NONE;
    if (s.equipPhase === EQUIP_PHASE.COOK && s.equipKind === EQUIP_KIND.LETHAL) return COOK;
    if (S.now < leanUntil) return LEAN_LOCKED;
    if (s.spawnProt > 0) return PROTECT;
    // The rest is about the magazine of the gun in the hands: none with the knife out (S.def null).
    if (!S.def) return NONE;
    if (s.reloadPhase !== RELOAD.NONE) return RELOADING;
    if (s.nextSlot >= 0 || s.switchTimer > 0) return NONE;
    const mag = s.ammo[s.slot];
    if (mag === 0) return s.reserve[s.slot] > 0 ? RELOAD_HINT : NO_AMMO;
    if (mag <= Math.ceil(S.def.magSize * LOW_AMMO_FRACTION) && s.reserve[s.slot] > 0) return LOW_AMMO;
    return NONE;
  }

  return {
    update(S) {
      if (leanPressed) {
        leanPressed = false;
        leanUntil = S.now + LEAN_LOCKED_MS;
        const line = leanUnlockLine(hud.ctx?.game?.getProfile?.(), hud.ctx?.game?.getAccountConfig?.());
        if (leanLine.textContent !== line) leanLine.textContent = line;
      }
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
