// Main menu (CONTRACT 9.12): the wordmark, callsign, the three ways into a
// room, and the doors to loadout, settings and controls, over the live 3D
// backdrop. Everything that needs the server is disabled until it answers.

import './menu.css';
import { EV } from '../../../../shared/events.js';
import { GAME_VERSION, GAME_NAME, GAME_NAME_PARTS, NAME_MAX, ROOM_CODE_LENGTH } from '../../../../shared/constants.js';
import { sanitizeName, normalizeRoomCode } from '../../../../shared/protocol.js';
import { loadoutLabel } from '../../../../shared/loadouts.js';
import { h, icon, setText, setClass, focusEl } from './dom.js';
import { button, textField } from './controls.js';
import { kicker, hint } from './frame.js';
import { cleanRoomCode, netStatusView, refreshHintDue, practiceUrl } from './model.js';
import { CALLSIGN_HELP, REFRESH_HINT } from './copy.js';

const PENDING_MS = 2500;
/** A still of the menu backdrop (client/public), shown while the live one is being built. */
const KEY_ART_URL = 'keyart.webp';
/** The 40 Hz screen check (model.refreshCap): frames sampled, when, and how often the hint may repeat. */
const REFRESH_SAMPLES = 90;
const REFRESH_DELAY_MS = 6000;
const REFRESH_HINT_KEY = 'bl.refreshHintShown';
const CALLSIGN_HINT = 'Shown to every player';

/** The wordmark (GAME_NAME_PARTS, the second half in the accent): a hairline cuts through the letters and runs on past them. */
export function wordmark(cls = '') {
  return h(`div.sh-wordmark${cls ? `.${cls}` : ''}`, { role: 'img', 'aria-label': GAME_NAME }, [
    h('div.sh-wordmark__type', { 'aria-hidden': 'true' }, [h('span', { text: GAME_NAME_PARTS[0] }), h('span.sh-wordmark__line-word', { text: GAME_NAME_PARTS[1] })]),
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
  const create = actionButton('Create Room', 'A private lobby for your squad.', { onClick: () => go(EV.UI_CREATE_ROOM, {}) });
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
  const loadoutValue = h('span.sh-menu__kitvalue');
  function tab(label, panel) {
    return h('button.sh-tab', { type: 'button', onclick: () => shell.openPanel(panel) }, [h('span.sh-tab__label', { text: label })]);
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
  // a veil covers it and lifts once the world is there. On a slow machine that takes seconds, so
  // the veil shows a still of the backdrop (key art rendered from the game) as soon as it loads.
  const art = h('div.sh-menu__art');
  const veil = h('div.sh-menu__veil', { 'aria-hidden': 'true' }, [art]);
  if (typeof Image === 'function') {
    const still = new Image();
    still.decoding = 'async';
    still.onload = () => {
      art.style.backgroundImage = `url("${still.src}")`;
      art.classList.add('is-ready');
    };
    still.src = KEY_ART_URL;
  }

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

  // One primary action, big, where the eye lands last (bottom left, as in most shooters); the ways
  // into a private room under it. First in the document, so Tab starts at QUICK PLAY.
  const play = h('section.sh-menu__play.sh-block', { style: '--sh-i: 2', 'aria-label': 'Play', data: { nav: 'v' } }, [
    quick,
    h('div.sh-menu__rooms', null, [
      create,
      h('div.sh-menu__join', { role: 'group', 'aria-label': 'Join with code' }, [
        h('span.sh-menu__joinlabel', { text: 'Join with code', 'aria-hidden': 'true' }),
        h('div.sh-menu__joinrow', null, [code, joinBtn]),
      ]),
    ]),
    playNote,
  ]);
  // The top bar: the wordmark, the doors to the panels, and the player's card (callsign and kit).
  const card = h('div.sh-menu__card', null, [
    h('div.sh-menu__cardhead', null, [h('span.sh-menu__cardlabel', { text: 'Callsign', 'aria-hidden': 'true' }), nameHint]),
    h('div.sh-menu__name', null, [callsign, icon('edit', 'sh-menu__nameicon')]),
    h('button.sh-menu__kit', { type: 'button', title: 'Change loadout', onclick: () => shell.openPanel('loadout') }, [
      h('span.sh-menu__kitlabel', { text: 'Loadout' }),
      loadoutValue,
    ]),
  ]);
  const top = h('header.sh-menu__top.sh-block', { style: '--sh-i: 0' }, [
    h('div.sh-menu__brand', null, [wordmark('sh-wordmark--bar')]),
    h('nav.sh-menu__tabs', { 'aria-label': 'Options', data: { nav: 'h' } }, [
      // The practice range needs no server: weapons, recoil, mantle and tactical sprint against targets.
      h('button.sh-tab', { type: 'button', title: 'Try weapons and movement against targets, no server needed', onclick: () => location.assign(practiceUrl(location.pathname)) }, [
        h('span.sh-tab__label', { text: 'Practice' }),
      ]),
      tab('Loadout', 'loadout'),
      tab('Settings', 'settings'),
      tab('Controls', 'controls'),
    ]),
    card,
  ]);
  const el = h('div.sh-screen.sh-menu', null, [
    veil,
    h('div.sh-menu__shade.sh-block'),
    play,
    top,
    place,
    h('footer.sh-menu__foot.sh-block', { style: '--sh-i: 3' }, [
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

  // A laptop screen left in a 40 Hz power-saving mode caps the game at 40 fps without anyone
  // knowing: measure the frame clock once, while the menu is up, and say so (once a week at most).
  let refreshChecked = false;
  let menuShown = false;
  function checkRefresh() {
    if (refreshChecked || typeof requestAnimationFrame !== 'function') return;
    refreshChecked = true;
    let last = 0;
    const intervals = [];
    const step = (t) => {
      if (last) intervals.push(t - last);
      last = t;
      if (intervals.length < REFRESH_SAMPLES) {
        requestAnimationFrame(step);
        return;
      }
      let lastShown = 0;
      try {
        lastShown = Number(localStorage.getItem(REFRESH_HINT_KEY)) || 0;
      } catch {
        // No storage: show it this once anyway.
      }
      const now = Date.now();
      if (!refreshHintDue({ intervals, hidden: document.hidden, onMenu: menuShown, lastShown, now })) return;
      try {
        localStorage.setItem(REFRESH_HINT_KEY, String(now));
      } catch {
        // As above.
      }
      shell.toast(REFRESH_HINT, 'info', 15000);
    };
    // Give the backdrop a few seconds to settle before trusting the clock.
    setTimeout(() => requestAnimationFrame(step), REFRESH_DELAY_MS);
  }

  return {
    el,
    show() {
      menuShown = true;
      checkRefresh();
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
    hide() {
      menuShown = false;
    },
    update() {
      syncEnabled(false);
    },
    dispose() {
      for (const off of offs) off();
    },
  };
}
