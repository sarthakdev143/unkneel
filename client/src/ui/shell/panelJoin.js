// Join prompt (CONTRACT 9.12, 14 c): shown on the menu when the page was opened
// through a share link (/?room=CODE). A callsign is all that is asked.

import { EV } from '../../../../shared/events.js';
import { NAME_MAX } from '../../../../shared/constants.js';
import { sanitizeName } from '../../../../shared/protocol.js';
import { joinFieldError } from './model.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { button, textField } from './controls.js';
import { dialog } from './frame.js';
import { CALLSIGN_HELP } from './copy.js';

const PENDING_MS = 3000;

export function createJoinPanel(ctx, shell) {
  let pendingUntil = 0;
  let stateKey = '';
  let invalid = false;
  let refusal = '';
  const code = h('div.sh-join__code', { 'aria-label': 'Room code' });
  // One line under the field: what happens next, or what is wrong with the callsign.
  const note = h('p.sh-note.sh-join__note', { role: 'status' });
  const field = textField({
    maxLength: NAME_MAX,
    placeholder: 'Enter a callsign',
    label: 'Callsign',
    onEnter: () => join(),
    onInput: () => markName(false),
  });
  function markName(on) {
    invalid = on;
    field.classList.toggle('is-invalid', on);
    sync();
  }
  // Its sound is read once this returns: a refused callsign says error alone, never confirm with it.
  const joinBtn = button('Join room', { variant: 'primary', sound: 'confirm', iconEnd: 'arrow', onClick: () => (joinBtn.dataset.sound = join(true) === false ? 'error' : 'confirm') });

  function cancel() {
    shell.closePanel(true);
  }
  /** @param {boolean} [pressed] the button's press (it says its own sound) @returns {false|undefined} false: no callsign */
  function join(pressed) {
    const room = ctx.params.room;
    if (!room) return cancel();
    if (joinBtn.disabled) return undefined;
    refusal = '';
    const name = sanitizeName(field.value);
    if (!name) {
      markName(true);
      if (!pressed) shell.sound('error');
      focusEl(field);
      return false;
    }
    pendingUntil = performance.now() + PENDING_MS;
    ctx.events.emit(EV.UI_JOIN_ROOM, { name, code: room, spectator: !!ctx.params.spectate });
    return sync();
  }
  function sync() {
    const online = ctx.session?.offline ? false : ctx.net?.getStatus?.() === 'open';
    const pending = performance.now() < pendingUntil;
    const key = `${online}|${pending}|${invalid}|${refusal}`;
    if (key === stateKey) return;
    stateKey = key;
    joinBtn.disabled = !online || pending;
    setClass(note, 'is-invalid', invalid || !!refusal);
    setClass(code, 'is-invalid', !!refusal);
    setText(note, refusal ? refusal : invalid ? `A callsign is ${CALLSIGN_HELP}.` : pending ? 'Asking the room to let you in.' : online ? (ctx.params.spectate ? 'You join as a spectator and watch the match.' : 'You join the room as soon as you confirm. If a match is running you drop straight into it.') : 'Waiting for the server connection.');
  }

  const view = dialog({
    name: 'join',
    kicker: 'Invitation',
    title: 'Join room',
    width: 460,
    body: [
      h('div.sh-join__room', null, [h('span.bl-label', { text: 'Room code' }), code]),
      h('div.sh-join__field', null, [h('label.bl-label', { text: 'Callsign' }), field]),
      note,
    ],
    foot: [button('Not now', { variant: 'ghost', sound: 'back', onClick: cancel }), joinBtn],
    onClose: cancel,
  });

  const off = ctx.events.on(EV.NET_ERROR, (error) => {
    pendingUntil = 0;
    const message = joinFieldError(error);
    if (message) {
      refusal = message;
      shell.toast(message, 'error');
    }
    stateKey = '';
    sync();
  });

  return {
    el: view.el,
    focusTarget: () => field,
    show() {
      pendingUntil = 0;
      stateKey = '';
      setText(code, ctx.params.room || '');
      field.value = ctx.settings.get('callsign') || '';
      invalid = false;
      refusal = '';
      field.classList.remove('is-invalid');
      code.classList.remove('is-invalid');
      sync();
    },
    hide() {
      // Joined or declined: either way the menu does not ask again for this code.
      shell.dismissJoin(ctx.params.room);
    },
    update: sync,
    dispose: off,
  };
}
