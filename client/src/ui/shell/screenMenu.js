// Home (CONTRACT 9.12), cinematic: a full-bleed key-art plate, the wordmark,
// one vertical list of what to do (PLAY first, then the ways into a private
// room and the range, then the doors to the panels), the player's chip at the
// top right (callsign edited in place, level, XP), today's challenges and the
// sign-in line at the bottom right. Thin type on the art, no panels. Everything
// that needs the server is disabled until it answers.

import './menu.css';
import { EV } from '../../../../shared/events.js';
import { GAME_VERSION, GAME_NAME, NAME_MAX, ROOM_CODE_LENGTH } from '../../../../shared/constants.js';
import { sanitizeName, normalizeRoomCode } from '../../../../shared/protocol.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { h, icon, setText, setClass, focusEl } from './dom.js';
import { textField } from './controls.js';
import { hint } from './frame.js';
import { cleanRoomCode, netStatusView, refreshHintDue, practiceUrl, homeView, defaultCallsign, accessLine, timeLeftLabel, nextUnlock, callsignForRoom, callsignEditInvalid } from './model.js';
import { armClick } from './menuNav.js';
import { createLivingPlate, PLATE_LOOPS } from './livingPlate.js';
import { createMenuJoinFeedback } from './menuJoin.js';
import { CALLSIGN_HELP, REFRESH_HINT } from './copy.js';
import { challengeCard, nextChip, xpBar, streakFlame } from './progressKit.js';
import { mountGoogleButton } from './googleButton.js';

const PENDING_MS = 2500;
/** The menu's key-art plate (client/public). */
// At the app's base (as keyart.js does), so the dev viewer under /dev/ finds it too.
const PLATE_URL = `${(import.meta.env && import.meta.env.BASE_URL) || './'}art/menu.webp`;
/** The 40 Hz screen check (model.refreshCap): frames sampled, when, and how often the hint may repeat. */
const REFRESH_SAMPLES = 90;
const REFRESH_DELAY_MS = 6000;
const REFRESH_HINT_KEY = 'bl.refreshHintShown';
const CALLSIGN_HINT = 'Shown to every player';
const PLAY_SUB = 'Quick match. Join a public match, or start one against bots.';
const BANNER_LEAD = 'Sign in with Google';
const BANNER_REST = 'Keep your progress and unlock peek & fire for 30 days.';
const SUPPORT_TEXT = 'Support the game';
/** Width of Google's button (CSS px; Google draws it, the shell does not scale it). */
const GOOGLE_BUTTON_W = 220;
/** Embers drifting up the plate: few, small, transform and opacity only. */
const EMBERS = 14;

/** The wordmark: the name in thin, widely tracked capitals, a tagline under it. */
export function wordmark(cls = '') {
  return h(`div.sh-wordmark${cls ? `.${cls}` : ''}`, { role: 'img', 'aria-label': GAME_NAME }, [
    h('div.sh-wordmark__type', { 'aria-hidden': 'true', text: GAME_NAME }),
    h('div.sh-wordmark__tag', { 'aria-hidden': 'true' }, [h('span', { text: 'Tactical shooter' }), h('i'), h('span.sh-num', { text: `v${GAME_VERSION}` })]),
  ]);
}

/** One entry of the list: a chevron that slides in on focus, the label. The first press activates. */
function item(label, opts) {
  const el = h(`button.sh-mi${opts.cls ? `.${opts.cls}` : ''}`, { type: 'button', data: { sound: opts.sound || 'confirm', caption: opts.caption || '' }, title: opts.title }, [
    h('span.sh-mi__chev', { 'aria-hidden': 'true' }),
    h('span.sh-mi__label', { text: label }),
  ]);
  armClick(el, opts.onClick);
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
  // True when show() had to park the focus in the callsign because the server had not answered yet.
  let focusFallback = false;

  // ------------------------------------------------------------ identity ---
  // The hint under the chip turns into the rule when the callsign is not acceptable.
  const nameHint = h('span.sh-mid__hint', { role: 'status', text: CALLSIGN_HINT });
  function markName(invalid) {
    callsign.classList.toggle('is-invalid', invalid);
    setClass(nameHint, 'is-invalid', invalid);
    setText(nameHint, invalid ? CALLSIGN_HELP : CALLSIGN_HINT);
  }
  const callsign = textField({
    cls: 'sh-mid__callsign',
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
      if (callsignEditInvalid(value)) {
        markName(true);
        return;
      }
      markName(false);
      const name = sanitizeName(value);
      if (name && name !== ctx.settings.get('callsign')) emit(EV.UI_SET_SETTING, { key: 'callsign', value: name });
    },
  });
  const initial = h('span.sh-mid__initial');
  const avatar = h('span.sh-mid__avatar.sh-card--card_basic', { 'aria-hidden': 'true' }, [initial]);
  // A player who starts typing owns the focus: the fallback must never yank it away.
  callsign.addEventListener('pointerdown', () => { focusFallback = false; });
  callsign.addEventListener('keydown', () => { focusFallback = false; });
  const level = h('span.sh-mid__level.sh-num');
  const title = h('span.sh-mid__title');
  const supporter = h('span.sh-mid__supporter', { title: 'Supports the game' }, [icon('coffee')]);
  const flame = streakFlame();
  const bar = xpBar('sh-mid__bar');
  const xpText = h('span.sh-mid__xp.sh-num');
  const chip = h('div.sh-mid__chip', { title: 'Your profile' }, [
    avatar,
    h('div.sh-mid__body', null, [
      h('div.sh-mid__name', null, [callsign, icon('edit', 'sh-mid__editicon')]),
      h('div.sh-mid__meta', null, [level, title, supporter, flame.el]),
      h('div.sh-mid__xprow', null, [bar.el, xpText]),
    ]),
  ]);
  // The chip opens the profile; the callsign field inside it stays a field.
  chip.addEventListener('click', (e) => {
    if (e.target instanceof Element && e.target.closest('input')) return;
    shell.sound('click');
    shell.openPanel('profile');
  });
  const access = h('button.sh-mid__access', { type: 'button', onclick: () => shell.openPanel('profile') });
  // B6: the next unlock and the XP to it, under the chip (it opens the profile, like the chip).
  const next = nextChip('sh-mid__next');
  next.el.addEventListener('click', () => shell.openPanel('profile'));
  const identity = h('div.sh-mid.sh-block', { style: '--sh-i: 1' }, [chip, h('div.sh-mid__foot', null, [nameHint, next.el, access])]);
  let cardId = 'card_basic';
  let chipKey = '';

  /**
   * A callsign for PRIVATE ROOM and JOIN. Empty becomes Operator-NNNN, the way PLAY does.
   * A name the player typed that cannot be used is the only red helper, and only here (submit)
   * or when the field is committed.
   */
  function nameForRoom() {
    if (callsignEditInvalid(callsign.value)) {
      markName(true);
      shell.sound('error');
      focusEl(callsign);
      return null;
    }
    const name = callsignForRoom(callsign.value);
    if (!sanitizeName(callsign.value)) {
      callsign.value = name;
      markName(false);
      emit(EV.UI_SET_SETTING, { key: 'callsign', value: name });
    }
    return name;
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

  // ---------------------------------------------------------------- list ---
  const quick = item('Play', { cls: 'sh-mi--play', caption: PLAY_SUB, onClick: play });
  const create = item('Private room', { caption: 'Open a room for your squad and share its code.', onClick: () => go(EV.UI_CREATE_ROOM, {}, nameForRoom()) });
  const joinItem = item('Join with code', { sound: 'click', caption: `Enter the ${ROOM_CODE_LENGTH}-character code a friend sent you.`, onClick: () => toggleJoin() });
  const practice = item('Practice', {
    caption: 'Weapons and movement against targets. No server needed.',
    onClick: () => location.assign(practiceUrl(location.pathname)),
  });
  const joinNote = h('p.sh-menu__joinnote', { role: 'status' });
  const code = textField({
    cls: 'sh-menu__code',
    maxLength: ROOM_CODE_LENGTH,
    placeholder: 'Room code',
    label: 'Room code',
    filter: cleanRoomCode,
    onInput: () => {
      joinNote.textContent = '';
      joinNote.classList.remove('is-invalid');
      syncEnabled(true);
    },
    onEnter: () => join(),
  });
  const joinBtn = h('button.sh-menu__joinbtn', { type: 'button', onclick: () => join(), data: { sound: 'confirm' } }, [h('span', { text: 'Join' }), icon('arrow')]);
  const joinRow = h('div.sh-menu__joinrow', { role: 'group', 'aria-label': 'Join with code' }, [code, joinBtn, joinNote]);
  function toggleJoin(open = !joinRow.classList.contains('is-open')) {
    setClass(joinRow, 'is-open', open);
    setClass(joinItem, 'is-open', open);
    if (open) focusEl(code);
  }
  function join() {
    const room = normalizeRoomCode(code.value);
    if (!room) {
      code.classList.add('is-invalid');
      shell.sound('error');
      shell.toast(`Room codes are ${ROOM_CODE_LENGTH} characters.`, 'warn');
      focusEl(code);
      return;
    }
    go(EV.UI_JOIN_ROOM, { code: room }, nameForRoom());
  }
  const door = (label, panel, caption) => item(label, { cls: 'sh-mi--door', sound: 'click', caption, onClick: () => shell.openPanel(panel) });
  const doors = [
    door('Loadout', 'loadout', 'Your guns, camos and attachments.'),
    door('Profile', 'profile', 'Level, unlocks, challenges and your card.'),
    door('Settings', 'settings', 'Video, audio, crosshair and account.'),
    door('Controls', 'controls', 'Key bindings and sensitivity.'),
  ];

  // The caption under the list says what the item under the pointer or the focus does.
  const caption = h('p.sh-menu__caption');
  let captionFor = quick;
  function showCaption(el) {
    captionFor = el;
    setText(caption, el.dataset.caption || '');
  }
  const list = h('nav.sh-menu__list', { 'aria-label': 'Main menu', data: { nav: 'v' } }, [
    h('div.sh-menu__group.sh-block', { style: '--sh-i: 2' }, [quick, create, joinItem, joinRow, practice]),
    h('div.sh-menu__group.sh-menu__group--doors.sh-block', { style: '--sh-i: 3' }, doors),
  ]);
  for (const el of [quick, create, joinItem, practice, ...doors]) {
    el.addEventListener('pointerenter', () => showCaption(el));
    el.addEventListener('focus', () => showCaption(el));
  }

  // -------------------------------------------------------------- footer ---
  const statusDot = h('span.sh-status__dot');
  const statusText = h('span.sh-status__text');
  const statusDetail = h('span.sh-status__detail.sh-num');
  const status = h('div.sh-status', { role: 'status' }, [statusDot, statusText, statusDetail]);

  // ------------------------------------------------------------ backdrop ---
  // The plate fades in once it has loaded (the dark ground stands in until then) and drifts.
  const art = h('div.sh-menu__art');
  if (typeof Image === 'function') {
    const still = new Image();
    still.decoding = 'async';
    still.onload = () => {
      art.style.backgroundImage = `url("${still.src}")`;
      art.classList.add('is-ready');
    };
    still.src = PLATE_URL;
  }
  const embers = h(
    'div.sh-embers',
    { 'aria-hidden': 'true' },
    Array.from({ length: EMBERS }, (_, i) => {
      // A fixed scatter (no randomness): spread across the right two thirds, staggered.
      const x = 34 + ((i * 47) % 64);
      const dur = 9 + ((i * 7) % 8);
      const delay = -((i * 3.7) % dur);
      const size = 1.5 + ((i * 5) % 3) * 0.6;
      return h('i', { style: `--x: ${x}%; --d: ${dur}s; --t: ${delay.toFixed(1)}s; --s: ${size.toFixed(1)}` });
    }),
  );
  const backdrop = h('div.sh-menu__backdrop', { 'aria-hidden': 'true' }, [art, embers, h('div.sh-menu__shade')]);
  // The plate comes alive: its loop fades in over the still while the menu shows (livingPlate.js).
  const living = createLivingPlate(art);
  living.set(PLATE_LOOPS['art/menu.webp']);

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
    joinItem.disabled = !view.online;
    code.disabled = !view.online;
    joinBtn.disabled = !ready || cleanRoomCode(code.value).length !== ROOM_CODE_LENGTH;
    // The server answered: give the focus back to PLAY if it was only parked in the callsign.
    if (ready && focusFallback) {
      if (document.activeElement === callsign) focusEl(quick);
      focusFallback = false;
    }
    if (!view.online) toggleJoin(false);
    // PLAY says what it is waiting for in the caption.
    const note = pending ? 'Contacting the server.' : view.online ? '' : view.tone === 'idle' && ctx.params.offline ? 'Rooms need a server. This session runs offline.' : 'Rooms open as soon as the server answers.';
    quick.dataset.caption = note || PLAY_SUB;
    if (captionFor === quick) showCaption(quick);
  }

  // ---------------------------------------------------- account: the side ---
  const resets = h('span.sh-side__resets.sh-num');
  const cards = [challengeCard(), challengeCard(), challengeCard()];
  const strip = h('section.sh-side__chal', { 'aria-label': 'Daily challenges' }, [
    h('div.sh-side__head', null, [h('span.sh-side__kicker', { text: 'Daily challenges' }), resets]),
    h('div.sh-side__list', null, cards.map((c) => c.el)),
  ]);
  const googleSlot = h('div.sh-side__google');
  const bannerText = h('p.sh-side__bannertext', null, [h('strong', { text: BANNER_LEAD }), ' ', BANNER_REST]);
  const banner = h('section.sh-side__banner', { 'aria-label': 'Sign in' }, [bannerText, googleSlot]);
  const supportLink = h('a.sh-side__support', { target: '_blank', rel: 'noopener noreferrer' }, [icon('coffee', 'sh-side__supporticon'), h('span', { text: SUPPORT_TEXT }), icon('arrow', 'sh-side__supportarrow')]);
  const side = h('aside.sh-side.sh-block', { style: '--sh-i: 4' }, [strip, banner, supportLink]);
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

  function paintChip(profile) {
    const name = callsign.value || 'Operator';
    const lvl = profile ? Math.max(0, Math.floor(Number(profile.level) || 0)) : 0;
    const card = profile?.kind === 'account' ? profile.equipped?.card || 'card_basic' : 'card_basic';
    const guest = !profile || profile.kind !== 'account';
    const t = titleOf(profile) || (guest ? 'Guest' : 'Operator');
    const into = Number(profile?.into) || 0;
    const need = Number(profile?.need) || 0;
    const days = Math.floor(Number(profile?.streak?.days) || 0);
    const k = [name, lvl, card, t, into, need, !!profile?.supporter, days].join('|');
    if (k === chipKey) return;
    chipKey = k;
    if (card !== cardId) {
      avatar.classList.remove(`sh-card--${cardId}`);
      avatar.classList.add(`sh-card--${card}`);
      cardId = card;
    }
    setText(initial, (name.trim()[0] || '?').toUpperCase());
    setClass(chip, 'is-bare', lvl <= 0);
    setText(level, `LVL ${lvl}`);
    setText(title, t);
    setClass(supporter, 'is-hidden', !profile?.supporter);
    setClass(flame.el, 'is-hidden', days < 2);
    flame.update(days, profile?.streak?.bonusXp || 0);
    bar.update(into, need);
    setText(xpText, need > 0 ? `${into.toLocaleString('en-US')} / ${need.toLocaleString('en-US')} XP` : 'Max level');
  }

  /** The banner kind last written (M4). */
  let bannerShown = undefined;
  function paintAccount() {
    const game = ctx.game;
    const profile = game?.getProfile?.() || null;
    const config = game?.getAccountConfig?.() || null;
    const st = game?.getAccountStatus?.()?.status || 'offline';
    const view = homeView({ profile, config, status: st, callsign: callsign.value });
    paintChip(profile);
    next.update(profile ? nextUnlock(profile.xp) : null);
    const now = Date.now();
    // Peek & fire, under the chip (the sign-in line says it for guests who have used theirs up).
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
    // M4: the banner's text is written when it changes, not every second.
    if (view.banner !== bannerShown) {
      bannerShown = view.banner;
      if (view.banner === 'unset') bannerText.replaceChildren(h('strong', { text: 'Progress is kept on this browser.' }), ' Sign-in is not set up on this server.');
      else if (view.banner === 'signin') bannerText.replaceChildren(h('strong', { text: BANNER_LEAD }), ' ', BANNER_REST);
    }
    setGoogle(view.banner === 'signin' ? config.google : null);
    setClass(supportLink, 'is-hidden', !view.support);
    if (view.support && supportLink.getAttribute('href') !== config.support) supportLink.setAttribute('href', config.support);
  }

  // PLAY first in the document, so Tab starts there.
  const el = h('div.sh-screen.sh-menu', null, [
    backdrop,
    h('header.sh-menu__brand.sh-block', { style: '--sh-i: 0' }, [wordmark()]),
    identity,
    h('div.sh-menu__main', null, [list, h('div.sh-menu__captionwrap.sh-block', { style: '--sh-i: 3' }, [caption])]),
    side,
    h('footer.sh-menu__foot.sh-block', { style: '--sh-i: 5' }, [h('div.sh-menu__footleft', null, [status]), h('div.sh-hints', null, [hint('↑↓', 'Navigate'), hint('Enter', 'Select'), hint('Esc', 'Back')])]),
  ]);
  showCaption(quick);

  const offs = [
    ctx.events.on(EV.NET_STATUS, (p) => {
      attempt = p.attempt || 0;
      syncEnabled(true);
      paintAccount();
    }),
    ctx.events.on(EV.NET_ERROR, () => {
      pendingUntil = 0;
      syncEnabled(true);
    }),
    createMenuJoinFeedback(ctx.events, { code, note: joinNote, toast: (text, kind) => shell.toast(text, kind) }),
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
    // Give the screen a few seconds to settle before trusting the clock.
    setTimeout(() => requestAnimationFrame(step), REFRESH_DELAY_MS);
  }

  return {
    el,
    show() {
      menuShown = true;
      living.setActive(true);
      checkRefresh();
      pendingUntil = 0;
      const saved = ctx.settings.get('callsign') || '';
      if (saved && !sanitizeName(callsign.value)) callsign.value = saved;
      markName(false);
      syncEnabled(true);
      paintAccount();
      showCaption(quick);
      // A share link opens its join prompt; otherwise PLAY has the focus (Enter plays, even without a callsign).
      if (ctx.params.room && !shell.isJoinDismissed(ctx.params.room)) shell.openPanel('join');
      else {
        focusFallback = quick.disabled;
        focusEl(quick.disabled ? callsign : quick);
      }
    },
    hide() {
      menuShown = false;
      living.setActive(false);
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
      living.dispose();
      unmountGoogle?.();
    },
  };
}
