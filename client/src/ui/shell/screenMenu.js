// Home (CONTRACT 9.12): the wordmark, the player's card (callsign edited in
// place, level, XP, streak), one dominant PLAY with the ways into a private
// room and the practice range under it, today's challenges, the guest sign-in
// banner and the support card, over the live 3D backdrop. Everything that
// needs the server is disabled until it answers.

import './menu.css';
import './menuStage.css';
import { EV } from '../../../../shared/events.js';
import { GAME_VERSION, GAME_NAME, GAME_NAME_PARTS, NAME_MAX, ROOM_CODE_LENGTH } from '../../../../shared/constants.js';
import { sanitizeName, normalizeRoomCode } from '../../../../shared/protocol.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { h, icon, setText, setClass, focusEl } from './dom.js';
import { button, textField } from './controls.js';
import { kicker, hint } from './frame.js';
import { cleanRoomCode, netStatusView, refreshHintDue, practiceUrl, homeView, defaultCallsign, accessLine, timeLeftLabel, nextUnlock } from './model.js';
import { CALLSIGN_HELP, REFRESH_HINT } from './copy.js';
import { playerCard, challengeCard, nextChip } from './progressKit.js';
import { mountGoogleButton } from './googleButton.js';

const PENDING_MS = 2500;
/** A still of the menu backdrop (client/public), shown while the live one is being built. */
const KEY_ART_URL = 'keyart.webp';
/** The 40 Hz screen check (model.refreshCap): frames sampled, when, and how often the hint may repeat. */
const REFRESH_SAMPLES = 90;
const REFRESH_DELAY_MS = 6000;
const REFRESH_HINT_KEY = 'bl.refreshHintShown';
const CALLSIGN_HINT = 'Shown to every player';
const PLAY_SUB = 'Quick match: join a public match, or start one against bots.';
const BANNER_LEAD = 'Sign in with Google';
const BANNER_REST = 'Keep your progress, unlock peek & fire for 30 days';
const SUPPORT_TEXT = 'Keep the servers running. Supporters get a badge and 30 days of peek & fire.';
/** Width of Google's button in the banner (CSS px; Google draws it, the shell does not scale it). */
const GOOGLE_BUTTON_W = 240;

/** The wordmark (GAME_NAME_PARTS, the second half in the accent): a hairline cuts through the letters and runs on past them. */
export function wordmark(cls = '') {
  return h(`div.sh-wordmark${cls ? `.${cls}` : ''}`, { role: 'img', 'aria-label': GAME_NAME }, [
    h('div.sh-wordmark__type', { 'aria-hidden': 'true' }, [h('span', { text: GAME_NAME_PARTS[0] }), h('span.sh-wordmark__line-word', { text: GAME_NAME_PARTS[1] })]),
    h('div.sh-wordmark__rule', { 'aria-hidden': 'true' }),
  ]);
}

function actionButton(label, sub, opts) {
  const subEl = h('span.sh-action__sub', { text: sub });
  const el = h(`button.sh-action${opts.cls ? `.${opts.cls}` : ''}`, { type: 'button', onclick: opts.onClick, data: { sound: 'confirm' }, title: opts.title }, [
    h('span.sh-action__text', null, [h('span.sh-action__label', { text: label }), subEl]),
    icon(opts.icon || 'arrow', 'sh-action__arrow'),
  ]);
  el.subEl = subEl;
  return el;
}

/** The equipped title's name ('' for guests and for none). */
const titleOf = (p) => (p && p.kind === 'account' && p.equipped && p.equipped.title ? UNLOCK_BY_ID[p.equipped.title]?.name || '' : '');

export function createMenuScreen(ctx, shell) {
  const emit = (name, payload) => ctx.events.emit(name, payload);
  let attempt = 0;
  let pendingUntil = 0;
  let statusKey = '';
  let pingAt = 0;
  let pingShown = 0;
  let clockAt = 0;

  // ------------------------------------------------------------ identity ---
  // The hint under the card turns into the rule when the callsign is not acceptable.
  const nameHint = h('span.sh-menu__fieldhint', { role: 'status', text: CALLSIGN_HINT });
  function markName(invalid) {
    callsign.classList.toggle('is-invalid', invalid);
    setClass(nameHint, 'is-invalid', invalid);
    setText(nameHint, invalid ? CALLSIGN_HELP : CALLSIGN_HINT);
  }
  const callsign = textField({
    cls: 'sh-menu__callsign',
    value: ctx.settings.get('callsign') || '',
    maxLength: NAME_MAX,
    placeholder: 'Enter a callsign',
    label: 'Callsign',
    onEnter: () => focusEl(quick.disabled ? callsign : quick),
    onInput: () => {
      markName(false);
      paintAccount();
    },
    onCommit: (value) => {
      const name = sanitizeName(value);
      if (name && name !== ctx.settings.get('callsign')) emit(EV.UI_SET_SETTING, { key: 'callsign', value: name });
    },
  });
  const card = playerCard({ cls: 'sh-menu__pcard', nameEl: h('div.sh-menu__name', null, [callsign, icon('edit', 'sh-menu__nameicon')]) });
  card.el.title = 'Your profile';
  // The card opens the profile; the callsign field inside it stays a field.
  card.el.addEventListener('click', (e) => {
    if (e.target instanceof Element && e.target.closest('input')) return;
    shell.sound('click');
    shell.openPanel('profile');
  });
  const access = h('button.sh-menu__access', { type: 'button', onclick: () => shell.openPanel('profile') });
  // B6: the next unlock and the XP to it, under the card (it opens the profile, like the card).
  const next = nextChip('sh-menu__next');
  next.el.addEventListener('click', () => shell.openPanel('profile'));
  const idFoot = h('div.sh-menu__idfoot', null, [next.el, access, nameHint]);
  const identity = h('div.sh-menu__id', null, [card.el, idFoot]);

  /** The callsign, or null after marking the field (and saying why). */
  function readName() {
    const name = sanitizeName(callsign.value);
    if (name) return name;
    markName(true);
    shell.sound('error');
    focusEl(callsign);
    return null;
  }
  function go(event, payload, name) {
    if (!name) return;
    pendingUntil = performance.now() + PENDING_MS;
    emit(event, { name, ...payload });
  }
  /** PLAY never stops for a name: a first-time player gets a generated one (Operator-NNNN). */
  function play() {
    let name = sanitizeName(callsign.value);
    if (!name) {
      name = defaultCallsign();
      callsign.value = name;
      markName(false);
      emit(EV.UI_SET_SETTING, { key: 'callsign', value: name });
    }
    go(EV.UI_QUICK_PLAY, {}, name);
  }

  // ---------------------------------------------------------------- play ---
  const quick = actionButton('Play', PLAY_SUB, { cls: 'sh-action--primary.sh-action--hero', icon: 'play', onClick: play });
  const create = actionButton('Private room', 'Your squad only', { onClick: () => go(EV.UI_CREATE_ROOM, {}, readName()) });
  const practice = actionButton('Practice', 'Solo range', {
    cls: 'sh-action--quiet',
    title: 'Try weapons and movement against targets, no server needed',
    onClick: () => location.assign(practiceUrl(location.pathname)),
  });
  const code = textField({
    cls: 'sh-menu__code',
    maxLength: ROOM_CODE_LENGTH,
    placeholder: 'Code',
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
    go(EV.UI_JOIN_ROOM, { code: room }, readName());
  }

  // ----------------------------------------------------------------- nav ---
  function tab(label, panel) {
    return h('button.sh-tab', { type: 'button', onclick: () => shell.openPanel(panel) }, [h('span.sh-tab__label', { text: label })]);
  }

  // -------------------------------------------------------------- footer ---
  const statusDot = h('span.sh-status__dot');
  const statusText = h('span.sh-status__text');
  const statusDetail = h('span.sh-status__detail.sh-num');
  const status = h('div.sh-status', { role: 'status' }, [statusDot, statusText, statusDetail]);
  const placeName = h('div.sh-menu__place-name');
  const placeBlurb = h('p.sh-menu__place-blurb');
  const place = h('div.sh-menu__place', null, [kicker('On location'), placeName, placeBlurb]);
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
    // PLAY says what it is waiting for in its own second line.
    const note = pending ? 'Contacting the server.' : view.online ? '' : view.tone === 'idle' && ctx.params.offline ? 'Rooms need a server. This session runs offline.' : 'Rooms open as soon as the server answers.';
    setText(quick.subEl, note || PLAY_SUB);
  }

  // ---------------------------------------------------- account: the side ---
  const resets = h('span.sh-home__resets.sh-num');
  const cards = [challengeCard(), challengeCard(), challengeCard()];
  const strip = h('section.sh-home__chal', { 'aria-label': 'Daily challenges' }, [
    h('div.sh-home__chalhead', null, [kicker('Daily challenges'), resets]),
    h('div.sh-home__chalgrid', null, cards.map((c) => c.el)),
  ]);
  const googleSlot = h('div.sh-home__google');
  const bannerText = h('p.sh-home__bannertext', null, [h('strong', { text: BANNER_LEAD }), BANNER_REST]);
  const bannerIcon = h('span.sh-home__bannericon', { 'aria-hidden': 'true' }, [icon('gift')]);
  const banner = h('section.sh-home__banner', { 'aria-label': 'Sign in' }, [bannerIcon, h('div.sh-home__bannerbody', null, [bannerText, googleSlot])]);
  const supportLink = h('a.sh-home__support', { target: '_blank', rel: 'noopener noreferrer' }, [
    h('span.sh-home__supporticon', { 'aria-hidden': 'true' }, [icon('coffee')]),
    h('span.sh-home__supporttext', null, [h('strong', { text: 'Support the game' }), h('span', { text: SUPPORT_TEXT })]),
    icon('arrow', 'sh-home__supportarrow'),
  ]);
  const side = h('aside.sh-home__side', null, [supportLink, banner, strip]);
  let googleFor = '';
  let unmountGoogle = null;

  function setGoogle(clientId) {
    const want = clientId === null ? '' : `id:${clientId}`;
    if (want === googleFor) return;
    googleFor = want;
    unmountGoogle?.();
    unmountGoogle = null;
    if (clientId !== null) unmountGoogle = mountGoogleButton(googleSlot, { clientId, width: GOOGLE_BUTTON_W, onCredential: (credential) => emit(EV.UI_SIGN_IN, { credential }) });
  }

  /** The banner kind last written (M4). */
  let bannerShown = undefined;
  function paintAccount() {
    const game = ctx.game;
    const profile = game?.getProfile?.() || null;
    const config = game?.getAccountConfig?.() || null;
    const st = game?.getAccountStatus?.()?.status || 'offline';
    const view = homeView({ profile, config, status: st, callsign: callsign.value });
    card.update({
      name: callsign.value || 'Operator',
      level: profile ? profile.level : 0,
      into: profile?.into,
      need: profile?.need,
      title: titleOf(profile),
      card: profile?.kind === 'account' ? profile.equipped?.card : 'card_basic',
      supporter: !!profile?.supporter,
      guest: !profile || profile.kind !== 'account',
      streakDays: profile?.streak?.days || 0,
      bonusXp: profile?.streak?.bonusXp || 0,
    });
    next.update(profile ? nextUnlock(profile.xp) : null);
    const now = Date.now();
    // Peek & fire, under the card (the guest banner says it for guests who have used theirs up).
    const line = profile ? accessLine(profile.access, now) : null;
    setClass(access, 'is-hidden', !line || (line.tone === 'locked' && view.banner === 'signin'));
    if (line) {
      setText(access, line.text);
      access.dataset.tone = line.tone;
    }
    setClass(strip, 'is-hidden', !view.strip);
    if (view.strip) {
      const daily = profile.challenges.filter((c) => c.period === 'daily').slice(0, 3);
      cards.forEach((c, i) => {
        setClass(c.el, 'is-hidden', !daily[i]);
        if (daily[i]) c.update(daily[i], now);
      });
      setText(resets, daily[0] ? `Resets in ${timeLeftLabel(daily[0].endsAt - now)}` : '');
    }
    setClass(banner, 'is-hidden', !view.banner);
    setClass(banner, 'is-unset', view.banner === 'unset');
    // M4: the banner's text and icon are written when it changes, not every second.
    if (view.banner !== bannerShown) {
      bannerShown = view.banner;
      if (view.banner === 'unset') {
        bannerText.replaceChildren(h('strong', { text: 'Progress is kept on this browser.' }), ' Sign-in is not set up on this server.');
        bannerIcon.replaceChildren(icon('user'));
      } else if (view.banner === 'signin') {
        bannerText.replaceChildren(h('strong', { text: BANNER_LEAD }), BANNER_REST);
        bannerIcon.replaceChildren(icon('gift'));
      }
    }
    setGoogle(view.banner === 'signin' ? config.google : null);
    setClass(supportLink, 'is-hidden', !view.support);
    if (view.support && supportLink.getAttribute('href') !== config.support) supportLink.setAttribute('href', config.support);
  }

  // One primary action, big, where the eye lands last (bottom left, as in most shooters); the ways
  // into a private room and the range under it. First in the document, so Tab starts at PLAY.
  const playBlock = h('section.sh-menu__play.sh-block', { style: '--sh-i: 2', 'aria-label': 'Play', data: { nav: 'v' } }, [
    place,
    quick,
    h('div.sh-menu__rooms', null, [
      create,
      h('div.sh-menu__join', { role: 'group', 'aria-label': 'Join with code' }, [
        h('span.sh-menu__joinlabel', { text: 'Join with code', 'aria-hidden': 'true' }),
        h('div.sh-menu__joinrow', null, [code, joinBtn]),
      ]),
      practice,
    ]),
  ]);
  const top = h('header.sh-menu__top.sh-block', { style: '--sh-i: 0' }, [
    h('div.sh-menu__brand', null, [wordmark('sh-wordmark--bar')]),
    h('nav.sh-menu__tabs', { 'aria-label': 'Options', data: { nav: 'h' } }, [tab('Profile', 'profile'), tab('Loadout', 'loadout'), tab('Settings', 'settings'), tab('Controls', 'controls')]),
    identity,
  ]);
  const el = h('div.sh-screen.sh-menu', null, [
    veil,
    h('div.sh-menu__shade.sh-block'),
    playBlock,
    h('div.sh-home__sidewrap.sh-block', { style: '--sh-i: 3' }, [side]),
    top,
    h('footer.sh-menu__foot.sh-block', { style: '--sh-i: 4' }, [
      h('div.sh-menu__footleft', null, [status, h('span.sh-menu__version.sh-num', { text: `Version ${GAME_VERSION}` })]),
      h('div.sh-hints', null, [hint('Tab', 'Navigate'), hint('Enter', 'Select'), hint('Esc', 'Back')]),
    ]),
  ]);

  const offs = [
    ctx.events.on(EV.NET_STATUS, (p) => {
      attempt = p.attempt || 0;
      syncEnabled(true);
      paintAccount();
    }),
    ctx.events.on(EV.NET_ERROR, () => {
      pendingUntil = 0;
    }),
    ctx.events.on(EV.PROFILE, (p) => {
      // A player without a callsign on this browser plays under the name their profile has.
      const known = sanitizeName(p.profile?.name || '');
      // (An empty field is filled even while it has the focus: nothing was typed into it.)
      if (known && !callsign.value.trim()) {
        callsign.value = known;
        emit(EV.UI_SET_SETTING, { key: 'callsign', value: known });
      }
      paintAccount();
    }),
    ctx.events.on(EV.ACCOUNT_STATUS, () => paintAccount()),
    ctx.events.on(EV.WORLD_LOADED, (p) => paintPlace(p.mapDef)),
    ctx.events.on(EV.WORLD_UNLOADED, () => paintPlace(null)),
    ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
      if (p.key === 'callsign' && document.activeElement !== callsign) {
        callsign.value = p.value || '';
        paintAccount();
      }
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
      paintPlace();
      syncEnabled(true);
      paintAccount();
      // A share link opens its join prompt; otherwise PLAY has the focus (Enter plays, even without a callsign).
      if (ctx.params.room && !shell.isJoinDismissed(ctx.params.room)) shell.openPanel('join');
      else focusEl(quick.disabled ? callsign : quick);
    },
    hide() {
      menuShown = false;
    },
    update() {
      syncEnabled(false);
      // The challenge clocks move once a second.
      const now = performance.now();
      if (now - clockAt > 1000) {
        clockAt = now;
        paintAccount();
      }
    },
    dispose() {
      for (const off of offs) off();
      unmountGoogle?.();
    },
  };
}
