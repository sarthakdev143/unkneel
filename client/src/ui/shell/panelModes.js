// Game mode (CONTRACT 9.12): the mode switcher. PLAY's card names the mode it plays; a press on that
// name opens this picker - the big cards, one per mode, the chosen one lit - and the foot's PLAY starts
// a Quick match in the chosen mode.
//
// A card chooses (the browser remembers the choice for the next Home, and PLAY's card behind follows it
// at once); the foot's PLAY plays it. So the player never has to go back to Home and press PLAY again,
// and a mistyped mode is one press away from being undone.
//
// Keys and a pad: Up and Down walk the cards (the radio pattern: the focus moves and the choice follows
// it), Enter or A chooses, Esc (pad B) closes.

import './modes.css';
import { EV } from '../../../../shared/events.js';
import { MODE_NAMES, DEFAULT_SCORE_LIMIT, DEFAULT_TIME_LIMIT } from '../../../../shared/constants.js';
import { h, setClass, setText, focusEl } from './dom.js';
import { dialog } from './frame.js';
import { modeBrief, rulesLine } from './model.js';
import { armClick } from './menuNav.js';
import { claimCallsign } from './callsign.js';
import { HOME_MODES, readHomeMode, writeHomeMode, modeGlyph } from './homeMode.js';

export function createModesPanel(ctx, shell) {
  /** The mode the picker shows chosen (the browser's own, until the player chooses another). */
  let chosen = readHomeMode();
  /** @type {Map<string, any>} */
  const cards = new Map();

  const list = h('div.sh-mode__list', { role: 'radiogroup', 'aria-label': 'Game mode' });
  for (const id of HOME_MODES) {
    const card = h('button.sh-tile.sh-mode__card', {
      type: 'button',
      role: 'radio',
      'aria-checked': 'false',
      data: { id: `mode-${id}`, sound: 'click' },
    }, [
      h('span.sh-mode__icon', { 'aria-hidden': 'true' }, [modeGlyph(id, 'sh-mode__glyph')]),
      h('span.sh-mode__text', null, [
        h('span.sh-mode__name', { text: MODE_NAMES[id] }),
        h('span.sh-mode__facts', { text: rulesLine(id, DEFAULT_SCORE_LIMIT[id], DEFAULT_TIME_LIMIT) }),
        h('span.sh-mode__rule', { text: modeBrief(id) }),
      ]),
    ]);
    armClick(card, () => choose(id));
    cards.set(id, card);
    list.append(card);
  }

  const note = h('p.sh-mode__note', { role: 'status' });
  const playBtn = h('button.sh-fill.sh-mode__play', { type: 'button', data: { id: 'play-mode', sound: 'confirm' } }, [
    h('span.sh-fill__label', { text: 'Play' }),
  ]);
  armClick(playBtn, () => start());

  const view = dialog({
    name: 'modes',
    kicker: 'Game mode',
    title: 'Choose your mode',
    width: 560,
    body: [list],
    footNote: note,
    foot: [playBtn],
    onClose: () => shell.closePanel(true),
  });

  /** The chosen card is lit; the note says what PLAY will play. */
  function paint() {
    for (const [id, card] of cards) {
      const on = id === chosen;
      setClass(card, 'is-sel', on);
      card.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    setText(note, `A quick match in ${MODE_NAMES[chosen]}.`);
  }

  /**
   * Choose a mode: the browser remembers it (the next Home opens on it) and PLAY's card behind the
   * picker follows at once.
   * @param {string} id
   */
  function choose(id) {
    if (!HOME_MODES.includes(id)) return;
    chosen = id;
    writeHomeMode(id);
    paint();
  }

  /** The Quick match: the picker closes, and Home shows the search. */
  function start() {
    if (playBtn.disabled) return;
    const name = claimCallsign(ctx);
    const mode = chosen;
    shell.closePanel(true);
    ctx.events.emit(EV.UI_QUICK_PLAY, { name, mode });
  }

  // Up and Down walk the cards: the focus moves and the choice follows it (the radio pattern).
  view.box.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const at = HOME_MODES.findIndex((id) => cards.get(id) === e.target);
    if (at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.key === 'ArrowDown' ? 1 : HOME_MODES.length - 1;
    const next = HOME_MODES[(at + step) % HOME_MODES.length];
    focusEl(cards.get(next));
    choose(next);
    shell.sound?.('hover');
  }, true);

  /** The server has to be there: without one there is no match to find. */
  let stateKey = '';
  function sync() {
    const online = !ctx.session?.offline && ctx.net?.getStatus?.() === 'open';
    const key = online ? 'on' : 'off';
    if (key === stateKey) return;
    stateKey = key;
    playBtn.disabled = !online;
  }

  return {
    el: view.el,
    focusTarget: () => cards.get(chosen) || view.close || view.box,
    show() {
      chosen = readHomeMode();
      paint();
      sync();
    },
    hide() {},
    update: () => sync(),
    dispose() {},
  };
}