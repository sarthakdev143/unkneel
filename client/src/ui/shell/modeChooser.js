// The mode strip (CONTRACT 4.2): the modes as one press each. The private room's panel and the lobby
// show it, so the mode is chosen where the room is made - never behind a stepper that has to be walked,
// and never a fixed mode whatever the player chose.
//
// The order is the picker's (HOME_MODES, core/homeMode.js): one list, one order, everywhere. Each plate
// is a real button with the mode's own glyph and its name for the screen reader; the chosen one is lit.

import './modeChooser.css';
import { MODE_NAMES } from '../../../../shared/constants.js';
import { h, setClass, setText } from './dom.js';
import { modeGlyph } from './homeMode.js';
import { modeBrief } from './model.js';
import { armClick } from './menuNav.js';
import { HOME_MODES } from '../../core/homeMode.js';

/**
 * The strip: a label, a row of mode plates (the chosen one lit) and, with `rule`, the chosen mode's
 * line under it.
 *
 * @param {{value: string, onChange?: (id: string) => void, cls?: string, label?: boolean, rule?: boolean, modes?: string[]}} opts
 *   `modes` defaults to HOME_MODES; Graveyard passes [...HOME_MODES, 'zombies'] only when the
 *   server's welcome carries the graveyard flag (never persisted as the Home mode).
 * @returns {{el: HTMLElement, value: string, setValue: (id: string) => void, plates: () => any[]}}
 */
export function createModeChooser({ value, onChange, cls = '', label = true, rule = true, modes = HOME_MODES }) {
  const list2 = modes && modes.length ? modes : HOME_MODES;
  let chosen = list2.includes(value) ? value : list2[0];
  /** @type {Map<string, any>} */
  const plates = new Map();
  const list = h('div.sh-modesel__list', { role: 'radiogroup', 'aria-label': 'Game mode' });
  for (const id of list2) {
    const plate = h('button.sh-modesel__plate', {
      type: 'button',
      role: 'radio',
      'aria-checked': 'false',
      title: MODE_NAMES[id],
      'aria-label': MODE_NAMES[id],
      data: { id: `mode-${id}`, sound: 'click' },
    }, [modeGlyph(id, 'sh-modesel__glyph')]);
    armClick(plate, () => choose(id));
    plates.set(id, plate);
    list.append(plate);
  }
  const labelEl = h('span.sh-modesel__label', { text: 'Game mode' });
  const nameEl = h('span.sh-modesel__name');
  const headEl = h('div.sh-modesel__head', null, [labelEl, nameEl]);
  const ruleEl = h('p.sh-modesel__rule', { role: 'status' });
  const el = h('div.sh-modesel', { class: cls }, [headEl, list, ruleEl]);
  if (!label) headEl.remove();

  function paint() {
    for (const [id, plate] of plates) {
      const on = id === chosen;
      setClass(plate, 'is-sel', on);
      plate.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    // The chosen mode says its name: a glyph alone says nothing to a player who does not know it.
    setText(nameEl, MODE_NAMES[chosen]);
    setText(ruleEl, rule ? modeBrief(chosen) : '');
  }

  /**
   * Choose a mode: the strip lights it and the caller is told. The same mode again says nothing.
   * @param {string} id
   */
  function choose(id) {
    if (!list2.includes(id)) return;
    if (id === chosen) {
      paint();
      return;
    }
    chosen = id;
    paint();
    onChange?.(id);
  }

  paint();
  return {
    el,
    get value() {
      return chosen;
    },
    /** The mode the room now plays: the strip follows the server without telling the caller back. */
    setValue(id) {
      if (!list2.includes(id)) return;
      chosen = id;
      paint();
    },
    /** The plates in the picker's order (a panel's d-pad walk). */
    plates: () => [...plates.values()],
  };
}
