// Home (CONTRACT 9.12), v3 "gentle" (approved 2026-11-20): the drone flyover is the picture. On the
// left, the Pause's column: PLAY alone at title size, then the other doors as a short text list
// (Private room, Join with code, Practice, Loadout, then Settings and Controls, quieter). Top
// right, who you are: the callsign (edited in place), the level, title and streak, one hairline of
// XP and the next unlock, beside the card (a press opens the profile). Bottom right, today's
// challenges as a quiet corner. Bottom left, the key hint and the connection. What is not needed
// stays hidden until asked for: the code boxes open only once Join with code is pressed.
//
// One selection (B2): the pointer and the keys move the same brass tick. Up / Down walk the list
// (the open code field is a stop of its own, so a pad leaves it like any row), Right goes to the
// player's corner and Left (or Esc / pad B) back; Esc in the code field closes it.

import './menu.css';
import { EV } from '../../../../shared/events.js';
import { GAME_VERSION, GAME_NAME, NAME_MAX, ROOM_CODE_LENGTH } from '../../../../shared/constants.js';
import { sanitizeName, normalizeRoomCode } from '../../../../shared/protocol.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { sanitizeLoadout, primaryRole } from '../../../../shared/loadouts.js';
import { h, icon, setText, setClass, focusEl } from './dom.js';
import { textField } from './controls.js';
import { hint } from './frame.js';
import { cleanRoomCode, netStatusView, refreshHintDue, practiceUrl, homeView, defaultCallsign, timeLeftLabel, callsignForRoom, callsignEditInvalid, levelTrack, nextUnlock, formatXp } from './model.js';
import { armClick, createSelection } from './menuNav.js';
import { createLivingPlate, menuFlyover, coversFlyover } from './livingPlate.js';
import { createMenuJoinFeedback } from './menuJoin.js';
import { CALLSIGN_HELP, REFRESH_HINT } from './copy.js';

const PENDING_MS = 2500;
// At the app's base (as keyart.js does), so the dev viewer under /dev/ finds it too.
const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';
/** The menu's still, under the flyover until the loop can play (and for reduced motion). */
const PLATE_URL = `${BASE}art/menu.webp`;
/** The 40 Hz screen check (model.refreshCap): frames sampled, when, and how often the hint may repeat. */
const REFRESH_SAMPLES = 90;
const REFRESH_DELAY_MS = 6000;
const REFRESH_HINT_KEY = 'bl.refreshHintShown';
const CALLSIGN_HINT = 'Shown to every player';
const PLAY_KICKER = 'Quick match · up to 12 players';
const PLAY_SUB = 'Join a public match, or start one against bots.';
const FINDING_SUB = 'Looking for a public match with a free seat.';
const SIGNIN_LEAD = 'Sign in with Google';
const SIGNIN_REST = 'Keep your progress on any device.';
const GUEST_LINE = 'Playing as a guest. Progress is saved on this device.';
const PROFILE_CAPTION = 'Your level, unlocks, challenges and card.';

const ARROW_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** The wordmark: the name in bold, widely tracked capitals. */
export function wordmark(cls = '') {
  return h(`div.sh-wordmark${cls ? `.${cls}` : ''}`, { role: 'img', 'aria-label': GAME_NAME }, [h('span.sh-wordmark__type', { 'aria-hidden': 'true', text: GAME_NAME })]);
}

/** The equipped title's name ('' for guests and for none). */
const titleOf = (p) => (p && p.kind === 'account' && p.equipped && p.equipped.title ? UNLOCK_BY_ID[p.equipped.title]?.name || '' : '');

/**
 * One of today's challenges in the corner: the label, "N of M", the XP, and a hairline along the
 * row's foot that is its progress. Written on a change only.
 */
function challengeRow() {
  const label = h('span.sh-daily__name');
  const count = h('span.sh-daily__n.sh-num');
  const xp = h('span.sh-daily__xp.sh-num');
  const fill = h('i.sh-daily__fill', { 'aria-hidden': 'true' });
  const el = h('div.sh-daily__row', null, [label, count, xp, fill]);
  let key = '';
  return {
    el,
    /** @param {import('../../../../shared/types.js').ChallengeView} view */
    update(view) {
      const progress = Math.max(0, Math.min(view.progress, view.target));
      const frac = view.target > 0 ? progress / view.target : 0;
      const next = `${view.id}|${view.label}|${progress}|${view.target}|${view.xp}|${view.done}`;
      if (next === key) return;
      key = next;
      setText(label, view.label);
      label.title = view.label;
      setText(count, view.done ? 'Complete' : `${progress} of ${view.target}`);
      setText(xp, `+${formatXp(view.xp)} XP`);
      fill.style.transform = `scaleX(${frac.toFixed(3)})`;
      setClass(el, 'is-done', !!view.done);
    },
  };
}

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
  // The line under the name says what the name is for while it is edited, and turns into the rule
  // when the callsign is not acceptable.
  const nameHint = h('p.sh-me__hint', { role: 'status', text: CALLSIGN_HINT });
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
  callsign.title = 'Your callsign: press to change it';
  // A player who starts typing owns the focus: the fallback must never yank it away.
  callsign.addEventListener('pointerdown', () => { focusFallback = false; });
  callsign.addEventListener('keydown', () => { focusFallback = false; });
  const level = h('span.sh-me__level.sh-num');
  const title = h('span.sh-me__title');
  const streak = h('span.sh-me__streak.sh-num');
  const supporter = h('span.sh-me__supporter', { title: 'Supports the game', 'aria-label': 'Supporter' }, [icon('coffee')]);
  const line = h('div.sh-me__line', null, [level, title, streak, supporter]);
  const fill = h('i.sh-me__fill', { 'aria-hidden': 'true' });
  const bar = h('div.sh-me__bar', { 'aria-hidden': 'true' }, [fill]);
  const xpInto = h('span.sh-me__into.sh-num');
  const nextName = h('b.sh-me__nextname');
  const nextXp = h('em.sh-me__nextxp.sh-num');
  const nextLine = h('span.sh-me__next', null, [h('span', { text: 'Next' }), nextName, nextXp]);
  const xpRow = h('div.sh-me__xp', null, [xpInto, nextLine]);
  const guestLine = h('p.sh-side__guestline.is-hidden', { text: GUEST_LINE });
  // A guest where Google sign-in is set up: one quiet door to the sign-in page (Google's own button
  // lives there, never on this screen).
  const signin = h('button.sh-mi.sh-me__signin.is-hidden', { type: 'button', data: { id: 'signin', sound: 'click', caption: `${SIGNIN_LEAD}. ${SIGNIN_REST}` }, title: `${SIGNIN_LEAD}. ${SIGNIN_REST}` }, [
    h('span.sh-me__signinlead', { text: SIGNIN_LEAD }),
    h('span.sh-me__signinrest', { text: SIGNIN_REST }),
  ]);
  armClick(signin, () => shell.openPanel('signin'));
  const initial = h('span.sh-me__initial');
  // The card: the equipped player card behind the initial. It is the corner's button: Profile.
  const profileBtn = h('button.sh-mi.sh-me__card.sh-card--card_basic', { type: 'button', 'aria-label': 'Profile', title: PROFILE_CAPTION, data: { id: 'profile', sound: 'click', caption: PROFILE_CAPTION } }, [initial]);
  armClick(profileBtn, () => shell.openPanel('profile'));
  // In reading order (and Tab order): the name, the card beside it, then what is under the name.
  // The screen walks it with the arrows itself (below): the callsign is its first stop, and Up from
  // it must leave too, which a keys.js group cannot do for its first control.
  const me = h('section.sh-menu__me.sh-block', { style: '--sh-i: 1', 'aria-label': 'Your profile' }, [
    h('div.sh-me__name', null, [callsign]),
    profileBtn,
    h('div.sh-me__txt', null, [line, bar, xpRow, nameHint, guestLine, signin]),
  ]);
  // The name block opens the profile, as the card does; the callsign and the sign-in door stay theirs.
  me.addEventListener('click', (e) => {
    if (e.target instanceof Element && (e.target.closest('input') || e.target.closest('button'))) return;
    shell.sound('click');
    shell.openPanel('profile');
  });
  // While the name is edited the line under it says what it is for.
  callsign.addEventListener('focus', () => setClass(me, 'is-editing', true));
  callsign.addEventListener('blur', () => setClass(me, 'is-editing', false));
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
  /**
   * PLAY never stops for a name: a first-time player gets a generated one (Operator-NNNN). It goes
   * straight into a match: Home says "Finding match" (with a Cancel) until the match's loading
   * screen takes over; a refusal ends it.
   */
  function play() {
    let name = sanitizeName(callsign.value);
    if (!name) {
      name = defaultCallsign();
      callsign.value = name;
      markName(false);
      emit(EV.UI_SET_SETTING, { key: 'callsign', value: name });
    }
    setFinding(true);
    emit(EV.UI_QUICK_PLAY, { name });
  }

  // "Finding match": a calm state of PLAY itself, and a CANCEL under it (the Home redesign styles it:
  // `data-finding` on the screen). Never a lobby.
  let finding = false;
  function setFinding(on) {
    if (finding === on) return;
    finding = on;
    if (on) el.dataset.finding = '';
    else delete el.dataset.finding;
    setText(quickLabel, on ? 'Finding match' : 'Play');
    setClass(cancelFind, 'is-hidden', !on);
    syncEnabled(true);
    if (on) focusEl(cancelFind);
    else if (document.activeElement === cancelFind || document.activeElement === document.body) focusEl(quick.disabled ? callsign : quick);
  }
  function cancelFinding() {
    if (!finding) return;
    emit(EV.UI_CANCEL_QUICK_PLAY, {});
    setFinding(false);
  }

  // ---------------------------------------------------------------- list ---
  /** A line of the list: a real button (Enter, a click and pad A all press it). */
  function item(id, label, opts, children = []) {
    const el = h(`button.sh-mi${opts.cls ? `.${opts.cls}` : ''}`, { type: 'button', title: opts.caption, data: { id, sound: opts.sound || 'confirm', caption: opts.caption } }, [h('span.sh-mi__label', { text: label }), ...children]);
    armClick(el, opts.onClick);
    return el;
  }
  const playSub = h('p.sh-menu__playsub', { text: PLAY_SUB });
  const quick = item('play', 'Play', { cls: 'sh-menu__play', caption: PLAY_SUB, onClick: play });
  const quickLabel = quick.querySelector('.sh-mi__label');
  const cancelFind = item('cancel', 'Cancel', { cls: 'sh-menu__cancel.is-hidden', sound: 'back', caption: 'Stop looking for a match.', onClick: () => cancelFinding() });
  // PLAY and CANCEL take a fresh press only: a held Enter or Space (its auto-repeat) is swallowed, so
  // a key held on PLAY never flips it to CANCEL and back (each flip would be a room request). A pad's A
  // clicks on its press edge only (core/input.js), so it never repeats.
  let swallowSpace = false;
  for (const b of [quick, cancelFind]) {
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.key === ' ') swallowSpace = !!e.repeat;
      if (e.repeat) e.preventDefault();
    });
    b.addEventListener('keyup', (e) => {
      if (e.key !== ' ' || !swallowSpace) return;
      swallowSpace = false;
      e.preventDefault();
    });
  }
  const create = item('private', 'Private room', { caption: 'Open a room for your squad and share its code.', onClick: () => go(EV.UI_CREATE_ROOM, {}, nameForRoom()) });

  // Join with code: the row opens into five boxes (one real field) only once it is pressed. While
  // open the field is a stop of the list like any row, so Up / Down (a pad's d-pad) leave it; Left /
  // Right are its caret; Esc (pad B) closes it and gives the selection back to the row.
  const joinNote = h('p.sh-menu__joinnote', { role: 'status' });
  const boxes = Array.from({ length: ROOM_CODE_LENGTH }, () => h('span.sh-menu__box'));
  const code = textField({
    cls: 'sh-menu__code',
    maxLength: ROOM_CODE_LENGTH,
    placeholder: '',
    label: 'Room code',
    filter: cleanRoomCode,
    onInput: () => {
      joinNote.textContent = '';
      joinNote.classList.remove('is-invalid');
      paintBoxes();
      syncEnabled(true);
    },
    onEnter: () => join(),
  });
  function paintBoxes() {
    const value = code.value || '';
    boxes.forEach((box, i) => {
      setText(box, value[i] || '');
      setClass(box, 'is-cur', i === Math.min(value.length, ROOM_CODE_LENGTH - 1));
    });
  }
  const joinBtn = h('button.sh-menu__joinbtn', { type: 'button', 'aria-label': 'Join room', title: 'Join room', onclick: () => join(), data: { sound: 'confirm' } }, [icon('arrow')]);
  const joinRow = h('div.sh-menu__joinrow', { role: 'group', 'aria-label': 'Room code' }, [h('label.sh-menu__boxes', null, [...boxes, code]), joinBtn]);
  const joinItem = item('join', 'Join with code', { sound: 'click', caption: `Enter the ${ROOM_CODE_LENGTH}-character code a friend sent you.`, onClick: () => toggleJoin(true) });
  const joinWrap = h('div.sh-menu__join', null, [joinItem, joinRow]);
  function toggleJoin(open = true) {
    setClass(joinWrap, 'is-open', open);
    if (open) {
      selection.select(joinItem);
      paintBoxes();
      focusEl(code);
    }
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
  code.addEventListener('focus', () => setClass(joinWrap, 'is-typing', true));
  code.addEventListener('blur', () => {
    setClass(joinWrap, 'is-typing', false);
    // Left with nothing typed, the boxes fold away again (a press on the row brings them back).
    setTimeout(() => {
      const at = document.activeElement;
      if (!code.value && at !== code && at !== joinBtn && at !== joinItem) toggleJoin(false);
    }, 0);
  });

  const practice = item('practice', 'Practice', { caption: 'Weapons and movement against targets. No server needed.', onClick: () => location.assign(practiceUrl(location.pathname)) });
  const kit = h('span.sh-menu__kit');
  const loadout = item('loadout', 'Loadout', { sound: 'click', caption: 'Your weapons and finish.', onClick: () => shell.openPanel('loadout') }, [kit]);
  function paintKit() {
    const l = sanitizeLoadout(ctx.game?.getLoadout?.() || ctx.settings.get('loadout'));
    // The role of the primary, as the loadout's cards name it ("Recon" for the Longbow), then the kit.
    setText(kit, [primaryRole(l.primary), WEAPONS[l.primary]?.name, WEAPONS[l.secondary]?.name, EQUIPMENT[l.tactical]?.name].filter(Boolean).join(' · '));
  }
  const settingsBtn = item('settings', 'Settings', { cls: 'sh-mi--quiet', sound: 'click', caption: 'Video, audio, crosshair and account.', onClick: () => shell.openPanel('settings') });
  const controlsBtn = item('controls', 'Controls', { cls: 'sh-mi--quiet', sound: 'click', caption: 'Key bindings: move, aim, shoot and more.', onClick: () => shell.openPanel('controls') });

  const list = h('nav.sh-menu__list', { 'aria-label': 'Main menu', data: { nav: 'v' } }, [
    quick,
    playSub,
    cancelFind,
    h('hr.sh-menu__rule'),
    create,
    joinWrap,
    joinNote,
    practice,
    loadout,
    h('hr.sh-menu__rule'),
    settingsBtn,
    controlsBtn,
  ]);
  const listItems = [quick, cancelFind, create, joinItem, practice, loadout, settingsBtn, controlsBtn];
  const cornerItems = [profileBtn, signin];
  // One selection (B2): the pointer and the focus move the same tick. The list remembers the line
  // it had, so Left from the corner (or Esc) comes back to it.
  let lastItem = quick;
  const selection = createSelection([...listItems, ...cornerItems], (el) => {
    if (listItems.includes(el)) lastItem = el;
    setClass(me, 'is-sel', el === profileBtn);
  });
  const column = h('section.sh-menu__col.sh-block', { style: '--sh-i: 2' }, [h('div.sh-menu__kicker', { text: PLAY_KICKER }), list]);
  /** The list line to come back to: the last one selected, else the first that can be pressed. */
  const backToList = () => (!lastItem.disabled ? lastItem : listItems.find((c) => !c.disabled) || null);

  // ---------------------------------------------------- daily challenges ---
  const resets = h('span.sh-daily__resets.sh-num');
  const rows = [challengeRow(), challengeRow(), challengeRow()];
  const daily = h('aside.sh-menu__daily.sh-block', { style: '--sh-i: 3', 'aria-label': 'Daily challenges' }, [
    h('div.sh-daily__head', null, [h('span', { text: 'Daily challenges' }), resets]),
    h('div.sh-daily__list', null, rows.map((r) => r.el)),
  ]);

  // -------------------------------------------------------------- footer ---
  const statusDot = h('i.sh-status__dot', { 'aria-hidden': 'true' });
  const statusText = h('span.sh-status__text');
  const statusDetail = h('span.sh-status__detail.sh-num');
  const status = h('div.sh-status', { role: 'status' }, [statusDot, statusText, statusDetail]);
  const foot = h('footer.sh-menu__foot.sh-block', { style: '--sh-i: 4' }, [
    h('div.sh-hints.sh-menu__hints', null, [hint('Enter', 'Select')]),
    status,
    h('span.sh-menu__version.sh-num', { text: `v${GAME_VERSION}` }),
  ]);

  // ------------------------------------------------------------ backdrop ---
  // The still fades in once it has loaded (the dark ground stands in until then) and drifts.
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
  // Over the still, a drone flyover of a map (a different one each visit) fades in while the menu
  // shows (livingPlate.js); it does not drift (the drone moves), and once it covers the still, the
  // still rests and is not drawn (menu.css). The veil darkens the left third, where the list stands.
  const flyover = h('div.sh-flyover');
  const backdrop = h('div.sh-menu__backdrop', { 'aria-hidden': 'true' }, [art, flyover, h('div.sh-menu__shade')]);
  const living = createLivingPlate(flyover);
  living.set(menuFlyover());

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
    // One room request at a time: while a match is being found the other doors wait too.
    quick.disabled = !ready || finding;
    create.disabled = !ready || finding;
    joinItem.disabled = !view.online || finding;
    code.disabled = !view.online || finding;
    joinBtn.disabled = !ready || finding || cleanRoomCode(code.value).length !== ROOM_CODE_LENGTH;
    // The server answered: give the focus back to PLAY if it was only parked in the callsign.
    if (ready && focusFallback) {
      if (document.activeElement === callsign) focusEl(quick);
      focusFallback = false;
    }
    if (!view.online || finding) toggleJoin(false);
    // PLAY says what it is waiting for, under it and in its tooltip.
    const note = finding ? FINDING_SUB : pending ? 'Contacting the server.' : view.online ? '' : view.tone === 'idle' && ctx.params.offline ? 'Rooms need a server. This session runs offline.' : 'Rooms open as soon as the server answers.';
    quick.dataset.caption = note || PLAY_SUB;
    quick.title = note || PLAY_SUB;
    setText(playSub, note || PLAY_SUB);
    // Why PLAY waits stays on screen at every height (a finger has no tooltip).
    setClass(playSub, 'is-waiting', !!note && !finding);
    if (finding && !view.online) setFinding(false);
  }

  function paintMe(profile) {
    const name = callsign.value || 'Operator';
    const card = profile?.kind === 'account' ? profile.equipped?.card || 'card_basic' : 'card_basic';
    const guest = !profile || profile.kind !== 'account';
    const t = titleOf(profile) || (guest ? 'Guest' : 'Operator');
    const days = Math.floor(Number(profile?.streak?.days) || 0);
    const track = profile ? levelTrack(profile.xp) : null;
    const next = profile ? nextUnlock(profile.xp) : null;
    const k = [name, card, t, !!profile?.supporter, days, profile ? profile.xp : -1, profile?.streak?.bonusXp || 0].join('|');
    if (k === chipKey) return;
    chipKey = k;
    if (card !== cardId) {
      profileBtn.classList.remove(`sh-card--${cardId}`);
      profileBtn.classList.add(`sh-card--${card}`);
      cardId = card;
    }
    setText(initial, (name.trim()[0] || '?').toUpperCase());
    // Without a profile (offline, connecting) the corner is the callsign and the card alone.
    setClass(me, 'is-bare', !profile);
    setText(level, track ? `Level ${track.level}` : '');
    setText(title, t);
    setText(streak, days >= 2 ? `Day ${days} streak` : '');
    setClass(streak, 'is-hidden', days < 2);
    streak.title = days >= 2 && profile?.streak?.bonusXp > 0 ? `Day ${days} streak: +${formatXp(profile.streak.bonusXp)} XP on your first match today` : '';
    setClass(supporter, 'is-hidden', !profile?.supporter);
    if (!track) return;
    fill.style.transform = `scaleX(${(track.max ? 1 : track.need > 0 ? Math.min(1, track.into / track.need) : 0).toFixed(4)})`;
    setText(xpInto, track.max ? 'Max level' : `${formatXp(track.into)} / ${formatXp(track.need)} XP`);
    setClass(nextLine, 'is-max', !next);
    setText(nextName, next ? next.label : 'Every unlock is yours');
    setText(nextXp, next ? `${formatXp(next.xp)} XP` : '');
  }

  function paintAccount() {
    const game = ctx.game;
    const profile = game?.getProfile?.() || null;
    const config = game?.getAccountConfig?.() || null;
    const st = game?.getAccountStatus?.()?.status || 'offline';
    const view = homeView({ profile, config, status: st, callsign: callsign.value });
    paintMe(profile);
    const now = Date.now();
    setClass(daily, 'is-hidden', !view.strip);
    if (view.strip) {
      const today = profile.challenges.filter((c) => c.period === 'daily').slice(0, 3);
      rows.forEach((r, i) => {
        setClass(r.el, 'is-hidden', !today[i]);
        if (today[i]) r.update(today[i]);
      });
      setText(resets, today[0] ? `Resets in ${timeLeftLabel(today[0].endsAt - now)}` : '');
    }
    // B3: with no sign-in configured there is nothing to offer, and nothing about the server to say.
    setClass(guestLine, 'is-hidden', !view.guestLine);
    setClass(signin, 'is-hidden', view.banner !== 'signin');
  }

  // The list comes first in the document, so Tab starts at PLAY and goes on to the corner.
  const el = h('div.sh-screen.sh-menu', null, [backdrop, wordmark('sh-menu__mark sh-block'), column, me, daily, foot]);
  selection.select(quick);

  // Right from the list goes to the player's corner (its card, Profile), Left from the corner's
  // buttons back to the line the list had. keys.js leaves Left / Right alone here (no row of
  // its own); a gamepad's d-pad arrives as the same keys. The callsign keeps Left / Right for
  // its caret. Up / Down walk the corner (the callsign, the card, the sign-in door), and both
  // leave the callsign: Down to the card, Up back to the list (nothing is above it).
  el.addEventListener('keydown', (e) => {
    if (!ARROW_KEYS.has(e.key) || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target;
    if (!target) return;
    let next = null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (!me.contains(target)) return;
      const stops = [callsign, profileBtn, signin].filter((b) => !b.disabled && !b.classList.contains('is-hidden'));
      const at = stops.indexOf(target);
      if (at < 0) return;
      next = e.key === 'ArrowDown' ? stops[at + 1] || null : at > 0 ? stops[at - 1] : backToList();
      if (!next) {
        e.preventDefault();
        return;
      }
    } else {
      if (target.tagName === 'INPUT') return;
      if (e.key === 'ArrowRight' && list.contains(target)) next = profileBtn;
      else if (e.key === 'ArrowLeft' && me.contains(target)) next = backToList();
    }
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    focusEl(next);
    shell.sound('hover');
    // Capture phase: the callsign keeps its keys from bubbling (CONTRACT 10.4), and Up / Down must
    // still leave it.
  }, true);

  const offs = [
    // Settings, Controls, Profile or Loadout over the menu: its flyover pauses under them.
    ctx.events.on(EV.UI_PANEL_CHANGED, (p) => living.setCovered(coversFlyover(p?.panel))),
    ctx.events.on(EV.NET_STATUS, (p) => {
      attempt = p.attempt || 0;
      syncEnabled(true);
      paintAccount();
    }),
    ctx.events.on(EV.NET_ERROR, () => {
      pendingUntil = 0;
      // A refused Quick Play (the server is full, too many tries): PLAY is back.
      setFinding(false);
      syncEnabled(true);
    }),
    createMenuJoinFeedback(ctx.events, {
      code,
      note: joinNote,
      toast: (text, kind) => {
        // A refusal shows over the code that was refused: the boxes are open for the next try.
        setClass(joinWrap, 'is-open', true);
        shell.toast(text, kind);
      },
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
      paintKit();
    }),
    ctx.events.on(EV.ACCOUNT_STATUS, () => paintAccount()),
    ctx.events.on(EV.LOADOUT_CHANGED, paintKit),
    ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
      if (p.key === 'callsign' && document.activeElement !== callsign) {
        callsign.value = p.value || '';
        paintAccount();
      }
      if (p.key === 'loadout') paintKit();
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
      living.setCovered(coversFlyover(shell.getPanel?.()));
      living.setActive(true);
      checkRefresh();
      pendingUntil = 0;
      setFinding(false);
      const saved = ctx.settings.get('callsign') || '';
      if (saved && !sanitizeName(callsign.value)) callsign.value = saved;
      markName(false);
      setClass(joinWrap, 'is-open', false);
      syncEnabled(true);
      paintAccount();
      paintKit();
      paintBoxes();
      selection.select(quick);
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
    /**
     * Esc (a pad's B): in the code field it closes the boxes and selects their row; anywhere in the
     * player's corner it goes back to the list.
     */
    onEscape() {
      const at = document.activeElement;
      if (at === code) {
        toggleJoin(false);
        focusEl(joinItem);
        return true;
      }
      if (at && me.contains(at)) {
        focusEl(backToList());
        return true;
      }
      // Esc (pad B) while a match is being found: the Cancel.
      if (finding) {
        cancelFinding();
        return true;
      }
      return false;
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
    },
  };
}
