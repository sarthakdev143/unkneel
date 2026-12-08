// Weapon cluster, bottom right: silhouette, name, fire mode, magazine and
// reserve counts with a magazine gauge, the other carried weapon, and the
// lethal / tactical counts. Everything is read from the predicted PlayerState.
// With the knife out (S.knife; S.def is null) there is no magazine: the counts
// and their warnings are left out, the carried guns and the grenades stay.

import { WEAPONS, EQUIPMENT, LETHAL_ID, MELEE } from '../../../../shared/weapons.js';
import { h, textCell, intCell, flag, scaleCell, pulse, strCache, boundKey } from './util.js';
import { createGlyph, setGlyph } from './glyphs.js';
import { KNIFE_SLOT, PHASE } from '../../../../shared/constants.js';
import { EV } from '../../../../shared/events.js';
import { kitPanelFor } from '../../../../shared/economy.js';

/** A magazine at or below this fraction counts as low. */
export const LOW_AMMO_FRACTION = 0.25;
/** Gauge divisions tried for a large magazine, best first: each division is a whole number of rounds. */
const GAUGE_DIVISIONS = [10, 8, 15, 12, 6, 5];

/** How many cells the magazine gauge shows: one per round for small magazines, else an even split. */
export function gaugeCells(magSize) {
  if (magSize <= 16) return Math.max(1, magSize);
  for (const n of GAUGE_DIVISIONS) if (magSize % n === 0) return n;
  return 10;
}
const cellStr = strCache((n) => `${100 / n}%`);

/** The inventory strip stays bright this long after a weapon change, then settles. */
const INV_HOT_MS = 1800;

/**
 * A key cap that follows the bindings. An unbound action ('') shows no cap: it is hidden but keeps
 * its place, so the inventory rows (each its own grid) keep their glyphs lined up.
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

/** One carried weapon in the inventory strip: key, silhouette, name, magazine / reserve. */
function invRow(parent) {
  const row = h('div', 'hud-inv__row', parent);
  const key = h('span', 'hud-key hud-inv__key', row);
  const glyph = createGlyph('kr7', 'hud-inv__glyph');
  row.append(glyph);
  const name = h('span', 'hud-inv__name', row);
  const ammo = h('span', 'hud-inv__ammo', row);
  return {
    id: '',
    ammoKey: -1,
    glyph,
    setKey: keyCell(key),
    setName: textCell(name),
    setAmmo: textCell(ammo),
    setActive: flag(row, 'is-active'),
    setDry: flag(row, 'is-dry'),
  };
}

export function createWeapon(hud) {
  const el = h('div', 'hud-weapon hud-plate is-hidden', hud.fade);
  // Inventory: both weapons, always on screen, the one in hand (or coming up) lit.
  const inv = h('div', 'hud-inv', el);
  const rows = [invRow(inv), invRow(inv), invRow(inv)];
  const setInvHot = flag(inv, 'is-hot');
  // The spawn swap prompt (CONTRACT 9.13): the first seconds of a life, while a loadout change still
  // applies at once, "[L] CHANGE LOADOUT · 5", counting down; gone on the first shot or damage. Right over the
  // name line, under the inventory strip (which shows only after a change of weapon).
  const swapLine = h('div', 'hud-weapon__swap', el);
  const swapKey = h('span', 'hud-key', swapLine);
  const setSwapKey = keyCell(swapKey);
  const setSwapText = textCell(h('span', null, swapLine), 'Change loadout');
  const setSwapCount = intCell(h('span', 'hud-weapon__swapn', swapLine), 0);
  const setSwapOn = flag(swapLine, 'is-on');
  // The name line: the gun's silhouette, its name, its fire mode ("[KR-7] KR-7 AUTO").
  const title = h('div', 'hud-weapon__title', el);
  const glyph = createGlyph('kr7', 'hud-weapon__glyph');
  title.append(glyph);
  const nameEl = h('span', 'hud-weapon__name', title);
  const modeEl = h('span', 'hud-tag hud-weapon__mode', title);
  const main = h('div', 'hud-weapon__main', el);
  const stack = h('div', 'hud-weapon__stack', main);
  // Low / no ammo are created with the other hints, then anchored here, above the counter.
  const warn = h('div', 'hud-weapon__warn', stack);
  const lowHint = hud.fade.querySelector('.hud-hint--low');
  const emptyHint = hud.fade.querySelector('.hud-hint--empty');
  if (lowHint) warn.append(lowHint);
  if (emptyHint) warn.append(emptyHint);
  const ammo = h('div', 'hud-weapon__ammo', stack);
  const magEl = h('span', 'hud-weapon__mag', ammo);
  h('i', 'hud-weapon__slash', ammo);
  const resEl = h('span', 'hud-weapon__res', ammo);
  const gauge = h('div', 'hud-bar hud-weapon__gauge', el);
  const gaugeFill = h('i', 'hud-weapon__gaugefill', gauge);
  h('b', 'hud-weapon__gaugecuts', gauge);
  const kit = h('div', 'hud-weapon__kit', el);
  const lethal = equipCell(kit);
  const tactical = equipCell(kit);
  /**
   * Key labels follow the player's bindings: '' (no cap) for an action with no key. The default key
   * is shown only where there are no bindings to ask (previews and mocks without keyFor).
   */
  const keyOf = (action, fallback) => boundKey(hud.ctx, action, fallback);

  const setHidden = flag(el, 'is-hidden', true);
  const setName = textCell(nameEl);
  const setMode = textCell(modeEl);
  const setMag = intCell(magEl, 0);
  const setRes = intCell(resEl, 0);
  const setLow = flag(el, 'is-low');
  const setEmpty = flag(el, 'is-empty');
  const setDry = flag(resEl, 'is-empty');
  const setSwitching = flag(el, 'is-switching');
  const setMelee = flag(el, 'is-melee');
  const setGauge = scaleCell(gaugeFill);
  const shotTick = pulse(magEl, [{ transform: 'translate3d(0,2px,0)' }, { transform: 'translate3d(0,0,0)' }], { duration: 90 });
  const refill = pulse(ammo, [{ transform: 'scale(1.08)' }, { transform: 'scale(1)' }], { duration: 200 });
  // A kill's ammo box topped this player up: the counter pulses once, as a reload's refill does.
  hud.on(EV.RESUPPLY, () => refill.play());
  const swap = pulse(title, [{ opacity: 0, transform: 'translate3d(8px,0,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }], { duration: 180 });

  let weaponId = '';
  let tacticalId = '';
  let lastMag = -1;
  let lastWanted = -1;
  let hotUntil = 0;

  return {
    update(S) {
      const s = S.state;
      const show = S.alive && !!s && (!!S.def || S.knife);
      setHidden(!show);
      if (!show) return;
      const swapLeft = S.phase === PHASE.LIVE ? S.game?.getSpawnSwap?.() || 0 : 0;
      if (setSwapOn(swapLeft > 0)) {
        // Read when it appears (bindings, the device), not every frame. A finger has no L key.
        const key = S.device === 'touch' ? '' : keyOf('loadout', 'L');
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
      const id = def ? def.id : MELEE.id;
      if (id !== weaponId) {
        weaponId = id;
        setName(def ? def.name : MELEE.name);
        setMode(def ? def.fireModeLabel : '');
        setGlyph(glyph, id);
        if (def) gauge.style.setProperty('--hud-cell', cellStr(gaugeCells(def.magSize)));
        lastMag = -1;
        swap.play();
      }
      setMelee(!def);
      setSwitching(s.nextSlot >= 0);

      // Inventory strip: the weapon coming up is lit as soon as the switch starts.
      const wanted = s.nextSlot >= 0 ? s.nextSlot : s.slot;
      const now = S.now; // the frame clock: a steady HUD stays steady under load
      if (wanted !== lastWanted) {
        if (lastWanted >= 0) hotUntil = now + INV_HOT_MS;
        lastWanted = wanted;
      }
      setInvHot(now < hotUntil);
      for (let i = 0; i < 3; i++) {
        const r = rows[i];
        if (i === KNIFE_SLOT) {
          // The knife: always carried, no magazine, so no counts and never dry.
          if (r.id !== MELEE.id) {
            r.id = MELEE.id;
            setGlyph(r.glyph, MELEE.id);
            r.setName(MELEE.name);
          }
          r.setKey(keyOf('weapon3', '3'));
          r.setActive(i === wanted);
          continue;
        }
        const id = s.weapons[i];
        if (id !== r.id) {
          r.id = id;
          setGlyph(r.glyph, id);
          r.setName(WEAPONS[id] ? WEAPONS[id].name : '');
        }
        r.setKey(keyOf(i === 0 ? 'weapon1' : 'weapon2', String(i + 1)));
        const ammoKey = s.ammo[i] * 100000 + s.reserve[i];
        if (ammoKey !== r.ammoKey) {
          r.ammoKey = ammoKey;
          r.setAmmo(`${s.ammo[i]} / ${s.reserve[i]}`);
        }
        r.setActive(i === wanted);
        r.setDry(s.ammo[i] === 0 && s.reserve[i] === 0);
      }
      lethal.setKey(keyOf('lethal', 'G'));
      tactical.setKey(keyOf('tactical', 'F'));

      if (def) {
        const mag = s.ammo[s.slot];
        const reserve = s.reserve[s.slot];
        setMag(mag);
        if (mag !== lastMag) {
          if (lastMag >= 0 && mag < lastMag) shotTick.play();
          else if (lastMag >= 0 && mag > lastMag) refill.play();
          lastMag = mag;
        }
        // Cached setters: these only touch the DOM when the magazine or the weapon changed.
        setGauge(mag / def.magSize);
        setEmpty(mag === 0);
        const low = mag > 0 && mag <= Math.ceil(def.magSize * LOW_AMMO_FRACTION);
        // Low turning on replays the refill pulse once (polish 3).
        if (setLow(low) && low) refill.play();
        setRes(reserve);
        setDry(reserve === 0);
      } else {
        // The knife: no magazine, so no counts and no magazine warnings (a negative count is blank).
        setMag(-1);
        setRes(-1);
        setEmpty(false);
        setLow(false);
        setDry(false);
        lastMag = -1;
      }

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
      weaponId = '';
      lastMag = -1;
      lastWanted = -1;
      hotUntil = 0;
    },
  };
}
