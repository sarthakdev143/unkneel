// Private room (CONTRACT 9.12): Home's PRIVATE ROOM tile opens this small dialog, the two ways into
// a room in one place. Over CREATE ROOM (the dialog's one filled button) sits the mode the new room
// will play (CONTRACT 4.2): the mode this browser plays, changeable in one press. Under the button a
// code field (five characters) and JOIN. A refusal shows on the field and as a toast
// (menuJoin.js, joinFieldError). Both wait for the server and for an answer to the last request.
// Keys and a pad: Up / Down walk the three controls (also out of the field); Enter in the field
// joins; Esc (pad B) closes.

import './challenges.css';
import { EV } from '../../../../shared/events.js';
import { ROOM_CODE_LENGTH } from '../../../../shared/constants.js';
import { normalizeRoomCode } from '../../../../shared/protocol.js';
import { h, setClass, focusEl } from './dom.js';
import { textField } from './controls.js';
import { dialog } from './frame.js';
import { uiIcon } from './phosphor.js';
import { cleanRoomCode } from './model.js';
import { claimCallsign } from './callsign.js';
import { armClick } from './menuNav.js';
import { createMenuJoinFeedback } from './menuJoin.js';
import { createModeChooser } from './modeChooser.js';
import { readHomeMode, writeHomeMode, HOME_MODES } from './homeMode.js';

const PENDING_MS = 3000;

export function createRoomPanel(ctx, shell) {
  let pendingUntil = 0;
  let stateKey = '';

  /** The name a room request goes out with (callsign.js): the one Home's chip shows, saved. */
  const name = () => claimCallsign(ctx);

  // The mode the new room will play (CONTRACT 4.2): the one this browser plays, and the player may
  // change it here - one press, in the picker's order. The browser remembers the change, so the next
  // room and Home's PLAY are the same mode: a room never plays a mode the player did not choose.
  let mode = readHomeMode();
  const modeChooser = createModeChooser({
    value: mode,
    // Graveyard only when this server offers it (welcome flag): never Quick Play, never the persisted Home mode.
    modes: ctx.net?.getWelcome?.()?.graveyard ? [...HOME_MODES, 'zombies'] : HOME_MODES,
    onChange: (id) => {
      mode = id;
      writeHomeMode(id); // validates against HOME_MODES: 'zombies' is never persisted
    },
  });
  const create = h('button.sh-fill.sh-room__create', { type: 'button', data: { id: 'create', sound: 'confirm' } }, [h('span.sh-fill__label', { text: 'Create room' })]);
  armClick(create, () => {
    if (create.disabled) return;
    pendingUntil = performance.now() + PENDING_MS;
    if (mode === 'zombies') {
      // No mapId: the server fills the one Graveyard map (applyRoomSettings). A competitive
      // map sent with this mode is rejected server-side, never silently swapped.
      ctx.events.emit(EV.UI_CREATE_ROOM, { name: name(), settings: { mode } });
      sync(true);
      return;
    }
    const maps = ctx.game?.getSelectableMaps?.() || [];
    const mapId = maps.length ? maps[Math.floor(Math.random() * maps.length)].id : undefined;
    ctx.events.emit(EV.UI_CREATE_ROOM, { name: name(), settings: mapId ? { mode, mapId } : { mode } });
    sync(true);
  });
  const note = h('p.sh-room__note', { role: 'status' });
  const code = textField({
    cls: 'sh-room__code',
    maxLength: ROOM_CODE_LENGTH,
    placeholder: 'Code',
    label: 'Room code',
    filter: cleanRoomCode,
    onInput: () => {
      note.textContent = '';
      note.classList.remove('is-invalid');
      sync(true);
    },
    onEnter: () => join(),
  });
  const joinBtn = h('button.sh-tile.sh-room__join', { type: 'button', data: { id: 'join', sound: 'confirm' }, 'aria-label': 'Join room' }, [h('span.sh-tile__label', { text: 'Join' }), uiIcon('chevron')]);
  armClick(joinBtn, () => join());
  function join() {
    const room = normalizeRoomCode(code.value);
    if (!room) {
      code.classList.add('is-invalid');
      note.classList.add('is-invalid');
      note.textContent = `Room codes are ${ROOM_CODE_LENGTH} characters.`;
      shell.sound('error');
      focusEl(code);
      return;
    }
    if (joinBtn.disabled) return;
    pendingUntil = performance.now() + PENDING_MS;
    ctx.events.emit(EV.UI_JOIN_ROOM, { code: room, name: name() });
    sync(true);
  }

  const view = dialog({
    name: 'room',
    kicker: 'Play with friends',
    title: 'Private room',
    width: 440,
    body: [
      modeChooser.el,
      create,
      h('div.sh-room__or', null, [h('span', { text: 'Or join with a code' })]),
      h('div.sh-room__joinrow', { role: 'group', 'aria-label': 'Join with a code' }, [code, joinBtn]),
      note,
    ],
    onClose: () => shell.closePanel(true),
  });

  // Up / Down walk the mode's plates, create, the field and join (the field keeps Left / Right for its caret).
  const stops = [...modeChooser.plates(), create, code, joinBtn];
  view.box.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const at = stops.indexOf(/** @type {any} */ (e.target));
    if (at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    let i = at;
    do i += e.key === 'ArrowDown' ? 1 : -1;
    while (stops[i] && stops[i].disabled);
    if (stops[i]) {
      focusEl(stops[i]);
      shell.sound('hover');
    }
  }, true);

  function sync(force) {
    const online = !ctx.session?.offline && ctx.net?.getStatus?.() === 'open';
    const pending = performance.now() < pendingUntil;
    const whole = cleanRoomCode(code.value).length === ROOM_CODE_LENGTH;
    const key = `${online}|${pending}|${whole}`;
    if (key === stateKey && !force) return;
    stateKey = key;
    create.disabled = !online || pending;
    setClass(create, 'is-waiting', !online);
    // On its way: busy, its colour kept (brand.css), never the grey of "Waiting for the server".
    setClass(create, 'is-busy', online && pending);
    code.disabled = !online;
    joinBtn.disabled = !online || pending || !whole;
    if (!online && !note.classList.contains('is-invalid')) note.textContent = ctx.session?.offline ? 'Rooms need a server.' : 'Waiting for the server.';
    else if (online && note.textContent === 'Waiting for the server.') note.textContent = '';
  }

  const off = createMenuJoinFeedback(ctx.events, {
    code,
    note,
    toast: (text, kind) => {
      pendingUntil = 0;
      shell.toast(text, kind);
      sync(true);
    },
  });
  const offErr = ctx.events.on(EV.NET_ERROR, () => {
    pendingUntil = 0;
    sync(true);
  });

  return {
    el: view.el,
    focusTarget: () => (create.disabled ? view.close || view.box : create),
    show() {
      pendingUntil = 0;
      // The panel opens on the mode this browser plays (the panel's own choice was remembered too).
      mode = readHomeMode();
      modeChooser.setValue(mode);
      code.value = '';
      code.classList.remove('is-invalid');
      note.classList.remove('is-invalid');
      note.textContent = '';
      sync(true);
    },
    hide() {},
    update: () => sync(false),
    dispose() {
      off();
      offErr();
    },
  };
}
