// Weapon cluster, bottom right: silhouette, name, fire mode, magazine and
// reserve counts with a magazine gauge, the other carried weapon, and the
// lethal / tactical counts. Everything is read from the predicted PlayerState.

import { WEAPONS, EQUIPMENT, LETHAL_ID } from '../../../../shared/weapons.js';
import { h, textCell, intCell, flag, scaleCell, pulse, strCache } from './util.js';
import { createGlyph, setGlyph } from './glyphs.js';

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

function equipCell(parent, key) {
  const el = h('span', 'hud-equip', parent);
  const glyph = createGlyph(LETHAL_ID, 'hud-equip__glyph');
  el.append(glyph);
  const count = h('span', 'hud-equip__count', el);
  h('span', 'hud-key', el, key);
  return { el, glyph, setCount: intCell(count, 0), setEmpty: flag(el, 'is-empty') };
}

export function createWeapon(hud) {
  const el = h('div', 'hud-weapon hud-plate is-hidden', hud.fade);
  const title = h('div', 'hud-weapon__title', el);
  const nameEl = h('span', 'hud-weapon__name', title);
  const modeEl = h('span', 'hud-tag hud-weapon__mode', title);
  const main = h('div', 'hud-weapon__main', el);
  const glyph = createGlyph('kr7', 'hud-weapon__glyph');
  main.append(glyph);
  const ammo = h('div', 'hud-weapon__ammo', main);
  const magEl = h('span', 'hud-weapon__mag', ammo);
  h('i', 'hud-weapon__slash', ammo);
  const resEl = h('span', 'hud-weapon__res', ammo);
  const gauge = h('div', 'hud-bar hud-weapon__gauge', el);
  const gaugeFill = h('i', 'hud-weapon__gaugefill', gauge);
  h('b', 'hud-weapon__gaugecuts', gauge);
  const kit = h('div', 'hud-weapon__kit', el);
  const lethal = equipCell(kit, 'G');
  const tactical = equipCell(kit, 'F');
  const alt = h('span', 'hud-weapon__alt', kit);
  const altKey = h('span', 'hud-key', alt);
  const altGlyph = createGlyph('p9', 'hud-weapon__altglyph');
  alt.append(altGlyph);
  const altName = h('span', 'hud-weapon__altname', alt);

  const setHidden = flag(el, 'is-hidden', true);
  const setName = textCell(nameEl);
  const setMode = textCell(modeEl);
  const setMag = intCell(magEl, 0);
  const setRes = intCell(resEl, 0);
  const setLow = flag(el, 'is-low');
  const setEmpty = flag(el, 'is-empty');
  const setDry = flag(resEl, 'is-empty');
  const setSwitching = flag(el, 'is-switching');
  const setGauge = scaleCell(gaugeFill);
  const setAltKey = textCell(altKey);
  const setAltName = textCell(altName);
  const shotTick = pulse(magEl, [{ transform: 'translate3d(0,2px,0)' }, { transform: 'translate3d(0,0,0)' }], { duration: 90 });
  const refill = pulse(ammo, [{ transform: 'scale(1.08)' }, { transform: 'scale(1)' }], { duration: 200 });
  const swap = pulse(title, [{ opacity: 0, transform: 'translate3d(8px,0,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }], { duration: 180 });

  let weaponId = '';
  let altId = '';
  let tacticalId = '';
  let lastMag = -1;

  return {
    update(S) {
      const s = S.state;
      const show = S.alive && !!s && !!S.def;
      setHidden(!show);
      if (!show) return;
      const def = S.def;
      if (def.id !== weaponId) {
        weaponId = def.id;
        setName(def.name);
        setMode(def.fireModeLabel);
        setGlyph(glyph, def.id);
        gauge.style.setProperty('--hud-cell', cellStr(gaugeCells(def.magSize)));
        lastMag = -1;
        swap.play();
      }
      const other = s.weapons[s.slot === 0 ? 1 : 0];
      if (other !== altId) {
        altId = other;
        setGlyph(altGlyph, other);
        setAltName(WEAPONS[other] ? WEAPONS[other].name : '');
      }
      setAltKey(s.slot === 0 ? '2' : '1');
      setSwitching(s.nextSlot >= 0);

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
      setLow(mag > 0 && mag <= Math.ceil(def.magSize * LOW_AMMO_FRACTION));
      setRes(reserve);
      setDry(reserve === 0);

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
    },
  };
}
