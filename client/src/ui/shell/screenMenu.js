// Main menu (CONTRACT 9.12): the wordmark, callsign, the three ways into a
// room, and the doors to loadout, settings and controls, over the live 3D
// backdrop. Everything that needs the server is disabled until it answers.

import './menu.css';
import { EV } from '../../../../shared/events.js';
import { GAME_VERSION, NAME_MAX, ROOM_CODE_LENGTH } from '../../../../shared/constants.js';
import { sanitizeName, normalizeRoomCode } from '../../../../shared/protocol.js';
import { loadoutLabel } from '../../../../shared/loadouts.js';
import { h, icon, setText, setClass, focusEl, pad2 } from './dom.js';
import { button, textField } from './controls.js';
import { kicker, hint } from './frame.js';
import { cleanRoomCode, netStatusView } from './model.js';
import { CALLSIGN_HELP } from './copy.js';

const PENDING_MS = 2500;
const CALLSIGN_HINT = 'Shown to every player';

/** The BREACHLINE wordmark: a hairline cuts through the letters and runs on past them. */
export function wordmark(cls = '') {
  return h(`div.sh-wordmark${cls ? `.${cls}` : ''}`, { role: 'img', 'aria-label': 'BREACHLINE' }, [
    h('div.sh-wordmark__type', { 'aria-hidden': 'true' }, [h('span', { text: 'BREACH' }), h('span.sh-wordmark__line-word', { text: 'LINE' })]),
    h('div.sh-wordmark__rule', { 'aria-hidden': 'true' }),
  ]);
}

function actionButton(label, sub, opts) {
  return h(`button.sh-action${opts.primary ? '.sh-action--primary' : ''}`, { type: 'button', onclick: opts.onClick, data: { sound: 'confirm' } }, [
    h('span.sh-action__text', null, [h('span.sh-action__label', { text: label }), h('span.sh-action__sub', { text: sub })]),
    icon('arrow', 'sh-action__arrow'),
  ]);
}

export function createMenuScreen(ctx, shell) {
  const emit = (name, payload) => ctx.events.emit(name, payload);
  let attempt = 0;
  let pendingUntil = 0;
  let statusKey = '';
  let pingAt = 0;
  let pingShown = 0;

  // ------------------------------------------------------------ identity ---
  // The hint beside the label turns into the rule when the callsign is not acceptable.
  const nameHint = h('span.sh-menu__fieldhint', { role: 'status', text: CALLSIGN_HINT });
  function markName(invalid) {
    callsign.classList.toggle('is-invalid', invalid);
    setClass(nameHint, 'is-invalid', invalid);
    setText(nameHint, invalid ? CALLSIGN_HELP : CALLSIGN_HINT);
  }
  const callsign = textField({
    value: ctx.settings.get('callsign') || '',
    maxLength: NAME_MAX,
    placeholder: 'Enter a callsign',
    label: 'Callsign',
    onEnter: () => focusEl(quick.disabled ? callsign : quick),
    onInput: () => markName(false),
    onCommit: (value) => {
      const name = sanitizeName(value);
      if (name && name !== ctx.settings.get('callsign')) emit(EV.UI_SET_SETTING, { key: 'callsign', value: name });
    },
  });

  /** The callsign, or null after marking the field (and saying why). */
  function readName() {
    const name = sanitizeName(callsign.value);
    if (name) return name;
    markName(true);
    shell.sound('error');
    focusEl(callsign);
    return null;
  }
  function go(event, payload) {
    const name = readName();
    if (!name) return;
    pendingUntil = performance.now() + PENDING_MS;
    emit(event, { name, ...payload });
  }

  // ---------------------------------------------------------------- play ---
  const quick = actionButton('Quick Play', 'Join a public match, or start one against bots.', { primary: true, onClick: () => go(EV.UI_QUICK_PLAY, {}) });
  const create = actionButton('Create Room', 'Host a private lobby and invite your squad.', { onClick: () => go(EV.UI_CREATE_ROOM, {}) });
  const code = textField({
    cls: 'sh-menu__code',
    maxLength: ROOM_CODE_LENGTH,
    placeholder: 'Room code',
    label: 'Room code',
    filter: cleanRoomCode,
    onInput: () => syncEnabled(true),
    onEnter: () => join(),
  });
  const joinBtn = button('Join', { sound: 'confirm', iconEnd: 'arrow', onClick: () => join() });
  function join() {
    const room = normalizeRoomCode(code.value);
    if (!room) {
      code.classList.add('is-invalid');
      shell.sound('error');
      shell.toast(`Room codes are ${ROOM_CODE_LENGTH} characters.`, 'warn');
      focusEl(code);
      return;
    }
    go(EV.UI_JOIN_ROOM, { code: room });
  }
  const playNote = h('p.sh-note.sh-menu__note');

  // ----------------------------------------------------------------- nav ---
  const loadoutValue = h('span.sh-navrow__value');
  function navRow(index, label, panel, value) {
    return h('button.sh-navrow', { type: 'button', onclick: () => shell.openPanel(panel) }, [
      h('span.sh-navrow__index.sh-num', { text: pad2(index) }),
      h('span.sh-navrow__label', { text: label }),
      value || null,
      icon('chevron', 'sh-navrow__chevron'),
    ]);
  }
  function paintLoadout() {
    setText(loadoutValue, loadoutLabel(ctx.game?.getLoadout?.() || ctx.settings.get('loadout')));
  }

  // -------------------------------------------------------------- footer ---
  const statusDot = h('span.sh-status__dot');
  const statusText = h('span.sh-status__text');
  const statusDetail = h('span.sh-status__detail.sh-num');
  const status = h('div.sh-status', { role: 'status' }, [statusDot, statusText, statusDetail]);
  const placeName = h('div.sh-menu__place-name');
  const placeBlurb = h('p.sh-menu__place-blurb');
  const place = h('div.sh-menu__place.sh-block', { style: '--sh-i: 5' }, [kicker('On location'), placeName, placeBlurb]);
  // Until the backdrop map is built the engine draws only its sky, a bright smear behind the menu:
  // a dark veil covers it and lifts once the world is there.
  const veil = h('div.sh-menu__veil', { 'aria-hidden': 'true' });

  function paintPlace(mapDef) {
    const def = mapDef === undefined ? ctx.mapDef : mapDef;
    setClass(place, 'is-hidden', !def);
    setClass(veil, 'is-lifted', !!def);
    if (!def) return;
    setText(placeName, def.name || '');
    setText(placeBlurb, def.blurb || '');
  }

  function netView() {
    const net = ctx.net;
    return netStatusView({
      status: net ? net.getStatus() : 'idle',
      attempt,
      offline: !!ctx.params.offline,
      available: !!net || !!ctx.params.offline,
      ping: pingShown,
    });
  }

  function syncEnabled(force) {
    const now = performance.now();
    const net = ctx.net;
    if (net && now - pingAt > 500) {
      pingAt = now;
      pingShown = net.getPing?.() || 0;
    }
    const view = netView();
    const pending = now < pendingUntil;
    const key = `${view.text}|${view.detail}|${view.tone}|${pending}`;
    if (key === statusKey && !force) return;
    statusKey = key;
    setText(statusText, view.text);
    setText(statusDetail, view.detail);
    status.dataset.tone = view.tone;
    const ready = view.online && !pending;
    quick.disabled = !ready;
    create.disabled = !ready;
    code.disabled = !view.online;
    joinBtn.disabled = !ready || cleanRoomCode(code.value).length !== ROOM_CODE_LENGTH;
    setText(playNote, pending ? 'Contacting the server.' : view.online ? '' : view.tone === 'idle' && ctx.params.offline ? 'Rooms need a server. This session runs offline.' : 'Rooms open as soon as the server answers.');
  }

  const column = h('div.sh-menu__col', { data: { nav: 'v' } }, [
    h('div.sh-menu__brand.sh-block', { style: '--sh-i: 0' }, [wordmark(), h('div.sh-menu__tagline', { text: 'Multiplayer tactical shooter' })]),
    h('div.sh-menu__identity.sh-block', { style: '--sh-i: 1' }, [
      h('div.sh-menu__fieldhead', null, [h('label.bl-label', { text: 'Callsign' }), nameHint]),
      callsign,
    ]),
    h('div.sh-menu__play.sh-block', { style: '--sh-i: 2' }, [
      quick,
      create,
      h('div.sh-menu__join', null, [h('span.bl-label', { text: 'Join with code' }), h('div.sh-menu__joinrow', null, [code, joinBtn])]),
      playNote,
    ]),
    h('nav.sh-menu__nav.sh-block', { style: '--sh-i: 3', 'aria-label': 'Options' }, [
      navRow(1, 'Loadout', 'loadout', loadoutValue),
      navRow(2, 'Settings', 'settings'),
      navRow(3, 'Controls', 'controls'),
    ]),
  ]);
  const el = h('div.sh-screen.sh-menu', null, [
    veil,
    h('div.sh-menu__shade.sh-block'),
    column,
    place,
    h('footer.sh-menu__foot.sh-block', { style: '--sh-i: 4' }, [
      h('div.sh-menu__footleft', null, [status, h('span.sh-menu__version.sh-num', { text: `Version ${GAME_VERSION}` })]),
      h('div.sh-hints', null, [hint('Tab', 'Navigate'), hint('Enter', 'Select'), hint('Esc', 'Back')]),
    ]),
  ]);

  const offs = [
    ctx.events.on(EV.NET_STATUS, (p) => {
      attempt = p.attempt || 0;
      syncEnabled(true);
    }),
    ctx.events.on(EV.NET_ERROR, () => {
      pendingUntil = 0;
    }),
    ctx.events.on(EV.LOADOUT_CHANGED, paintLoadout),
    ctx.events.on(EV.WORLD_LOADED, (p) => paintPlace(p.mapDef)),
    ctx.events.on(EV.WORLD_UNLOADED, () => paintPlace(null)),
    ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
      if (p.key === 'callsign' && document.activeElement !== callsign) callsign.value = p.value || '';
      if (p.key === 'loadout') paintLoadout();
    }),
  ];

  return {
    el,
    show() {
      pendingUntil = 0;
      const saved = ctx.settings.get('callsign') || '';
      if (saved && !sanitizeName(callsign.value)) callsign.value = saved;
      markName(false);
      paintLoadout();
      paintPlace();
      syncEnabled(true);
      if (ctx.params.room && !shell.isJoinDismissed(ctx.params.room)) shell.openPanel('join');
      else if (!sanitizeName(callsign.value)) focusEl(callsign);
    },
    hide() {},
    update() {
      syncEnabled(false);
    },
    dispose() {
      for (const off of offs) off();
    },
  };
}
