// Weapon selector, right side (desktop) / bottom centre-left (touch): three large cards,
// primary, secondary and the knife, always on screen. The card in hand (or coming up) is lit
// with the brass chevron and a step larger; the others sit quiet. Each card carries its
// silhouette, name, fire mode, key hint and magazine / reserve counts — the held gun's counts
// are the big numerals. Tapping or clicking a card equips that slot through the input's own
// `setDesiredSlot` (the setter the weapon1/2/3 keys use); on touch the per-card hit areas in
// touchControls.js route through `setTouchButton` instead, over these same cards. Under the
// cards: the LOW / NO AMMO caps for the gun in hand and the grenade counts. Everything is read
// from the predicted PlayerState. With the knife out (slot KNIFE_SLOT) the knife card is lit
// and the gun cards keep their counts, but there is no held magazine to pulse or warn about.

import { WEAPONS, EQUIPMENT, LETHAL_ID, MELEE } from '../../../../shared/weapons.js';
import { h, textCell, intCell, flag, pulse, boundKey } from './util.js';
import { createGlyph, setGlyph } from './glyphs.js';
import { KNIFE_SLOT, PHASE } from '../../../../shared/constants.js';
import { EV } from '../../../../shared/events.js';
import { kitPanelFor } from '../../../../shared/economy.js';

/** A magazine at or below this fraction counts as low. */
export const LOW_AMMO_FRACTION = 0.25;

/**
 * A key cap that follows the bindings. An unbound action ('') shows no cap: it is hidden but keeps
 * its place, so the cards' glyphs line up.
 */
function keyCell(el) {
  const setText = textCell(el);
  const setUnbound = flag(el, 'is-unbound');
  return (label) => {
    setText(label);
    setUnbound(label === '');
  };
}

function equipCell(parent) {
  const el = h('span', 'hud-equip', parent);
  const glyph = createGlyph(LETHAL_ID, 'hud-equip__glyph');
  el.append(glyph);
  const count = h('span', 'hud-equip__count', el);
  const key = h('span', 'hud-key', el);
  return { el, glyph, setCount: intCell(count, 0), setEmpty: flag(el, 'is-empty'), setKey: keyCell(key) };
}

/** The slot labels a card's accessible name carries (its visible name text follows the weapon). */
const SLOT_LABELS = ['Primary weapon', 'Secondary weapon', 'Knife'];

/**
 * One weapon card: chevron, key, silhouette, name over its fire mode, and the magazine counts.
 * A <button> so a free cursor (or the dev viewer) can equip the slot by click; while the pointer
 * is captured the keys do it, and on touch the hit area in touchControls.js does.
 */
function weaponCard(parent, slot, equip) {
  const el = h('button', 'hud-weapon__card', parent);
  el.type = 'button';
  el.setAttribute('data-slot', String(slot));
  el.setAttribute('aria-label', SLOT_LABELS[slot]);
  el.addEventListener('click', () => equip(slot));
  h('span', 'hud-weapon__chev', el);
  const key = h('span', 'hud-key hud-weapon__cardkey', el);
  const glyph = createGlyph('kr7', 'hud-weapon__cardglyph');
  el.append(glyph);
  const nameCol = h('span', 'hud-weapon__cardnamecol', el);
  const name = h('span', 'hud-weapon__cardname', nameCol);
  const mode = h('span', 'hud-tag hud-weapon__mode', nameCol);
  const ammo = h('span', 'hud-weapon__cardammo', el);
  const magEl = h('span', 'hud-weapon__cardmag', ammo);
  const resEl = h('span', 'hud-weapon__cardres', ammo);
  return {
    el,
    id: '',
    ammoKey: -1,
    glyph,
    setKey: keyCell(key),
    setName: textCell(name),
    setMode: textCell(mode),
    setMag: intCell(magEl, -1),
    setRes: intCell(resEl, -1),
    setActive: flag(el, 'is-active'),
    setDry: flag(el, 'is-dry'),
    setLow: flag(el, 'is-low'),
    setEmpty: flag(el, 'is-empty'),
    setResEmpty: flag(resEl, 'is-empty'),
    shotTick: pulse(magEl, [{ transform: 'translate3d(0,2px,0)' }, { transform: 'translate3d(0,0,0)' }], { duration: 90 }),
    refill: pulse(ammo, [{ transform: 'scale(1.08)' }, { transform: 'scale(1)' }], { duration: 200 }),
    swapIn: pulse(el, [{ opacity: 0, transform: 'translate3d(8px,0,0) scale(1.035)' }, { opacity: 1, transform: 'translate3d(0,0,0) scale(1.035)' }], { duration: 180 }),
  };
}

export function createWeapon(hud) {
  const el = h('div', 'hud-weapon hud-plate is-hidden', hud.fade);
  // The spawn swap prompt (CONTRACT 9.13): the first seconds of a life, while a loadout change still
  // applies at once, "[L] CHANGE LOADOUT · 5", counting down; gone on the first shot or damage. It
  // stands over the cards.
  const swapLine = h('div', 'hud-weapon__swap', el);
  const swapKey = h('span', 'hud-key', swapLine);
  const setSwapKey = keyCell(swapKey);
  const setSwapText = textCell(h('span', null, swapLine), 'Change loadout');
  const setSwapCount = intCell(h('span', 'hud-weapon__swapn', swapLine), 0);
  const setSwapOn = flag(swapLine, 'is-on');
  // LOW AMMO / NO AMMO for the gun in hand: created with the other hints, anchored at the head of
  // the stack, over the cards.
  const warn = h('div', 'hud-weapon__warn', el);
  const lowHint = hud.fade.querySelector('.hud-hint--low');
  const emptyHint = hud.fade.querySelector('.hud-hint--empty');
  if (lowHint) warn.append(lowHint);
  if (emptyHint) warn.append(emptyHint);
  // The selector: both guns and the knife, always on screen, the one in hand (or coming up) lit.
  // Clicking a card equips its slot through the input's own setter — the same `setSlot` the
  // weapon1/2/3 keys reach (core/input.js `setDesiredSlot`); there is no other equip protocol.
  const cardsWrap = h('div', 'hud-weapon__cards', el);
  const equip = (slot) => hud.ctx.input?.setDesiredSlot?.(slot);
  const cards = [weaponCard(cardsWrap, 0, equip), weaponCard(cardsWrap, 1, equip), weaponCard(cardsWrap, KNIFE_SLOT, equip)];
  const kit = h('div', 'hud-weapon__kit', el);
  const lethal = equipCell(kit);
  const tactical = equipCell(kit);
  /**
   * Key labels follow the player's bindings: '' (no cap) for an action with no key. The default key
   * is shown only where there are no bindings to ask (previews and mocks without keyFor).
   */
  const keyOf = (action, fallback) => boundKey(hud.ctx, action, fallback);

  const setHidden = flag(el, 'is-hidden', true);
  const setLow = flag(el, 'is-low');
  const setEmpty = flag(el, 'is-empty');
  const setSwitching = flag(el, 'is-switching');
  const setMelee = flag(el, 'is-melee');
  // A kill's ammo box topped this player up: the held card's counter pulses once, as a reload's refill does.
  let heldSlot = 0;
  hud.on(EV.RESUPPLY, () => {
    if (heldSlot !== KNIFE_SLOT) cards[heldSlot]?.refill.play();
  });

  let tacticalId = '';
  let lastMag = -1;
  let lastWanted = -1;

  return {
    update(S) {
      const s = S.state;
      const show = S.alive && !!s && (!!S.def || S.knife);
      setHidden(!show);
      if (!show) return;
      const swapLeft = S.phase === PHASE.LIVE ? S.game?.getSpawnSwap?.() || 0 : 0;
      if (setSwapOn(swapLeft > 0)) {
        // Read when it appears (bindings, the device), not every frame. A finger or a pad has no
        // L key: only the keyboard's gets the key cap, the rest read the pause-menu words (CRITIQUE 10.9).
        const key = S.device === 'kbm' ? keyOf('loadout', 'L') : '';
        setSwapKey(key);
        // The economy (6.9): the window is a quick buy - the kit is bought, not chosen. The rule is
        // the shared one, and it knows an offline session: Training has no economy, its kit is the
        // Arsenal's, and its L key says so.
        const buy = kitPanelFor(S.game?.getMatch?.()?.mode, hud.ctx.session?.offline) === 'buy';
        setSwapText(key === ''
          ? (buy ? 'Buy from the pause menu' : 'Change loadout from the pause menu')
          : buy ? 'Buy' : 'Change loadout');
      }
      if (swapLeft > 0) setSwapCount(Math.ceil(swapLeft / 1000));
      /** The gun in the hands; null with the knife out (index.js derives both from the predicted state). */
      const def = S.def;
      heldSlot = s.slot;
      setMelee(!def);
      setSwitching(s.nextSlot >= 0);

      // Cards: the weapon coming up is lit as soon as the switch starts.
      const wanted = s.nextSlot >= 0 ? s.nextSlot : s.slot;
      if (wanted !== lastWanted) {
        if (lastWanted >= 0) cards[wanted]?.swapIn.play();
        lastWanted = wanted;
      }
      for (let i = 0; i < 3; i++) {
        const c = cards[i];
        if (i === KNIFE_SLOT) {
          // The knife: always carried, no magazine, so no counts and never dry.
          if (c.id !== MELEE.id) {
            c.id = MELEE.id;
            setGlyph(c.glyph, MELEE.id);
            c.setName(MELEE.name);
            c.setMode('');
          }
          c.setKey(keyOf('weapon3', '3'));
          c.setMag(-1);
          c.setRes(-1);
          c.setResEmpty(false);
          c.setLow(false);
          c.setEmpty(false);
          c.setDry(false);
          c.setActive(i === wanted);
          continue;
        }
        const id = s.weapons[i];
        const wdef = WEAPONS[id];
        if (id !== c.id) {
          c.id = id;
          setGlyph(c.glyph, id);
          c.setName(wdef ? wdef.name : '');
          c.setMode(wdef ? wdef.fireModeLabel : '');
          c.ammoKey = -1;
        }
        c.setKey(keyOf(i === 0 ? 'weapon1' : 'weapon2', String(i + 1)));
        const ammoKey = s.ammo[i] * 100000 + s.reserve[i];
        if (ammoKey !== c.ammoKey) {
          c.ammoKey = ammoKey;
          c.setMag(s.ammo[i]);
          c.setRes(s.reserve[i]);
        }
        c.setActive(i === wanted);
        c.setDry(s.ammo[i] === 0 && s.reserve[i] === 0);
        c.setResEmpty(s.reserve[i] === 0);
        c.setEmpty(s.ammo[i] === 0);
        c.setLow(!!wdef && s.ammo[i] > 0 && s.ammo[i] <= Math.ceil(wdef.magSize * LOW_AMMO_FRACTION));
      }

      // The held gun drives the corner's low/empty flags and the counter pulses (the knife has none).
      if (def) {
        const mag = s.ammo[s.slot] === undefined ? -1 : s.ammo[s.slot];
        const card = cards[s.slot];
        if (mag !== lastMag) {
          if (lastMag >= 0 && mag < lastMag) card?.shotTick.play();
          else if (lastMag >= 0 && mag > lastMag) card?.refill.play();
          lastMag = mag;
        }
        setEmpty(mag === 0);
        const low = mag > 0 && mag <= Math.ceil(def.magSize * LOW_AMMO_FRACTION);
        // Low turning on replays the refill pulse once (polish 3).
        if (setLow(low) && low) card?.refill.play();
      } else {
        setEmpty(false);
        setLow(false);
        lastMag = -1;
      }

      lethal.setKey(keyOf('lethal', 'G'));
      tactical.setKey(keyOf('tactical', 'F'));
      lethal.setCount(s.lethalCount);
      lethal.setEmpty(s.lethalCount === 0);
      if (s.tactical !== tacticalId) {
        tacticalId = s.tactical;
        setGlyph(tactical.glyph, EQUIPMENT[tacticalId] ? tacticalId : 'flash');
      }
      tactical.setCount(s.tacticalCount);
      tactical.setEmpty(s.tacticalCount === 0);
    },
    reset() {
      lastMag = -1;
      lastWanted = -1;
    },
  };
}
