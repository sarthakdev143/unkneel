// Game mode (CONTRACT 9.12): the mode switcher. PLAY's card names the mode it plays; a press on that
// name opens this picker - every match type the server offers as a plate (Graveyard only where the
// server enables it), the chosen one lit - and the foot's PLAY starts a Quick match in the chosen mode.
//
// A plate says what the mode IS, not only what it is called: the shape of the match (six a side,
// twelve alone, five a side), what it is won by (the first to fifty kills, plant or defuse, hold the
// site) and how long it runs. The two sides' own colours sit on the plate's bar, so the sides of a
// match are known before it starts.
//
// A card chooses (the browser remembers the choice for the next Home, and PLAY's card behind follows it
// at once); the foot's PLAY plays it. So the player never has to go back to Home and press PLAY again,
// and a mistyped mode is one press away from being undone.
//
// Keys and a pad: the arrows walk the plates (the radio pattern: the focus moves and the choice
// follows it), Enter or A chooses, Esc (pad B) closes.

import './modes.css';
import { EV } from '../../../../shared/events.js';
import { MODE_NAMES } from '../../../../shared/constants.js';
import { h, setClass, setText, focusEl } from './dom.js';
import { dialog } from './frame.js';
import { modeTagline, modeFacts } from './model.js';
import { armClick } from './menuNav.js';
import { claimCallsign } from './callsign.js';
import { roomModes, readHomeMode, writeHomeMode, modeGlyph } from './homeMode.js';

export function createModesPanel(ctx, shell) {
  /** The modes this server offers (Graveyard only where enabled — never plate an unplayable mode). */
  const modes = roomModes(ctx.net);
  /** The mode the picker shows chosen (the browser's own, until the player chooses another). */
  let chosen = readHomeMode();
  if (!modes.includes(chosen)) chosen = modes[0];
  /** @type {Map<string, any>} */
  const cards = new Map();

  const list = h('div.sh-mode__grid', { role: 'radiogroup', 'aria-label': 'Game mode' });
  for (const id of modes) {
    const facts = modeFacts(id);
    const card = h('button.sh-tile.sh-mode__card', {
      type: 'button',
      role: 'radio',
      'aria-checked': 'false',
      data: { id: `mode-${id}`, sound: 'click', sides: facts.shape.includes('SOLO') ? '1' : '2' },
    }, [
      h('span.sh-mode__icon', { 'aria-hidden': 'true' }, [modeGlyph(id, 'sh-mode__glyph')]),
      h('span.sh-mode__head', null, [
        h('span.sh-mode__name', { text: MODE_NAMES[id] }),
        h('span.sh-mode__shape', { text: facts.shape }),
      ]),
      h('span.sh-mode__facts', null, [
        h('span.sh-mode__condition', { text: facts.condition }),
        h('span.sh-mode__length', { text: facts.length }),
      ]),
      h('span.sh-mode__rule', { text: modeTagline(id) }),
      h('span.sh-mode__sides', { 'aria-hidden': 'true' }, [h('i'), h('i')]),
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
    width: 720,
    body: [list],
    footNote: note,
    foot: [playBtn],
    onClose: () => shell.closePanel(true),
  });

  /** The server has to be there: without one there is no match to find (9.12; CRITIQUE 1.10). */
  const isOnline = () => !ctx.session?.offline && ctx.net?.getStatus?.() === 'open';

  /** The chosen plate is lit; the note says what PLAY will play — or, with no server, why it cannot. */
  function paint() {
    for (const [id, card] of cards) {
      const on = id === chosen;
      setClass(card, 'is-sel', on);
      card.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    setText(note, isOnline() ? `A quick match in ${MODE_NAMES[chosen]}.`
      : ctx.session?.offline ? 'Quick match needs a server — Training plays offline.'
      : 'Waiting for the server — Quick match needs one.');
  }

  /**
   * Choose a mode: the browser remembers it (the next Home opens on it) and PLAY's card behind the
   * picker follows at once.
   * @param {string} id
   */
  function choose(id) {
    if (!modes.includes(id)) return;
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

  // The arrows walk the plates: the focus moves and the choice follows it (the radio pattern). Left
  // and right are one plate, and up and down step a visual row.
  // Measured from the laid-out plates, not copied breakpoints: the DOM cannot drift from modes.css.
  /** Plates to a row as laid out; the fallback (nothing laid out yet) mirrors the desktop count. */
  function rowLength() {
    const els = modes.map((id) => cards.get(id));
    if (typeof els[0]?.offsetTop !== 'number') return modes.length >= 5 ? 3 : 2;
    for (let c = 1; c < els.length; c++) if (els[c].offsetTop !== els[0].offsetTop) return c;
    return Math.max(1, els.length);
  }

  view.box.addEventListener('keydown', (e) => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const at = modes.findIndex((id) => cards.get(id) === e.target);
    if (at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const row = rowLength();
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -row : row;
    const next = modes[(at + step + modes.length * 2) % modes.length];
    focusEl(cards.get(next));
    choose(next);
    shell.sound?.('hover');
  }, true);

  let stateKey = '';
  function sync() {
    const online = isOnline();
    const key = online ? 'on' : 'off';
    if (key === stateKey) return;
    stateKey = key;
    playBtn.disabled = !online;
    // The note tells the player why PLAY is dead, so it follows the connection too (CRITIQUE 1.10).
    paint();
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
