// Home (CONTRACT 9.12), console premium: a full-bleed key-art plate with the wordmark, Settings,
// Controls and the player's chip along the top (the callsign is edited in place; the chip opens
// the profile), today's challenges on a plate at the top left, a row of art cards (PLAY, Private
// room, Join with code with its code boxes, Practice, Loadout with the kit in use), the level
// track with the next unlocks, and the footer with the connection and the key hints. Everything
// that needs the server is disabled until it answers. One selection: the pointer and the keys
// move the same white ring.

import './menu.css';
import { EV } from '../../../../shared/events.js';
import { GAME_VERSION, GAME_NAME, NAME_MAX, ROOM_CODE_LENGTH } from '../../../../shared/constants.js';
import { sanitizeName, normalizeRoomCode } from '../../../../shared/protocol.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { sanitizeLoadout, matchPreset } from '../../../../shared/loadouts.js';
import { h, icon, setText, setClass, focusEl } from './dom.js';
import { textField } from './controls.js';
import { hint } from './frame.js';
import { leanKeysLabel, cleanRoomCode, netStatusView, refreshHintDue, practiceUrl, homeView, defaultCallsign, accessLine, timeLeftLabel, callsignForRoom, callsignEditInvalid, levelTrack, TRACK_STOPS, formatXp } from './model.js';
import { armClick, createSelection } from './menuNav.js';
import { createLivingPlate, menuFlyover } from './livingPlate.js';
import { createMenuJoinFeedback } from './menuJoin.js';
import { CALLSIGN_HELP, REFRESH_HINT } from './copy.js';
import { streakFlame } from './progressKit.js';
import { mountGoogleButton } from './googleButton.js';

const PENDING_MS = 2500;
// At the app's base (as keyart.js does), so the dev viewer under /dev/ finds it too.
const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';
/** The menu's key-art plate (client/public). */
const PLATE_URL = `${BASE}art/menu.webp`;
/** Each card's art (client/public) and where its subject sits in the frame. */
const CARD_ART = {
  play: { url: 'keyart/drydock.webp', pos: '62% 40%' },
  private: { url: 'art/lobby.webp', pos: '82% 40%' },
  practice: { url: 'keyart/testrange.webp', pos: '50% 40%' },
  loadout: { url: 'art/loadout.webp', pos: '88% 40%' },
};
/** The 40 Hz screen check (model.refreshCap): frames sampled, when, and how often the hint may repeat. */
const REFRESH_SAMPLES = 90;
const REFRESH_DELAY_MS = 6000;
const REFRESH_HINT_KEY = 'bl.refreshHintShown';
const CALLSIGN_HINT = 'Shown to every player';
const PLAY_SUB = 'Join a public match, or start one against bots.';
const BANNER_LEAD = 'Sign in with Google';
const BANNER_REST = 'Keep your progress and unlock peek & fire for 30 days.';
const SUPPORT_TEXT = 'Support the game';
const GUEST_LINE = 'Playing as a guest. Progress is saved on this device.';
/** Width of Google's button (CSS px; Google draws it, the shell does not scale it). */
const GOOGLE_BUTTON_W = 220;
/** Embers drifting up the plate: few, small, transform and opacity only. */
const EMBERS = 14;

/** The wordmark: the name in bold, widely tracked capitals. */
export function wordmark(cls = '') {
  return h(`div.sh-wordmark${cls ? `.${cls}` : ''}`, { role: 'img', 'aria-label': GAME_NAME }, [h('span.sh-wordmark__type', { 'aria-hidden': 'true', text: GAME_NAME })]);
}

/** A card's art layer: the plate fades in once it has loaded (the tile stands in until then). */
function cardArt(id) {
  const spec = CARD_ART[id];
  const art = h('span.bl-card__art', { 'aria-hidden': 'true', data: { art: spec.url } });
  art.style.backgroundPosition = spec.pos;
  if (typeof Image === 'function') {
    const still = new Image();
    still.decoding = 'async';
    still.onload = () => {
      art.style.backgroundImage = `url("${still.src}")`;
      art.classList.add('is-ready');
    };
    still.src = BASE + spec.url;
  }
  return art;
}

/** The type at the foot of a card. */
function cardBody(kicker, title, sub, extra) {
  return h('span.bl-card__body', null, [
    kicker ? h('span.bl-card__kicker', { text: kicker }) : null,
    h('span.bl-card__title', { text: title }),
    sub || null,
    extra || null,
  ]);
}

/** The equipped title's name ('' for guests and for none). */
const titleOf = (p) => (p && p.kind === 'account' && p.equipped && p.equipped.title ? UNLOCK_BY_ID[p.equipped.title]?.name || '' : '');

/**
 * One of today's challenges on the home plate: a ring with the percentage, the label, "N of M"
 * and the XP. Written on a change only.
 */
function challengeRow() {
  const pct = h('span.sh-task__pct.sh-num');
  const ring = h('span.sh-task__ring', { 'aria-hidden': 'true' }, [pct]);
  const label = h('span.sh-task__name');
  const count = h('span.sh-task__n.sh-num');
  const xp = h('span.sh-task__xp.sh-num');
  const el = h('div.sh-task', null, [ring, h('span.sh-task__body', null, [label, count]), xp]);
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
      setText(count, view.done ? 'Complete' : `${progress} of ${view.target}`);
      setText(xp, `+${formatXp(view.xp)} XP`);
      setText(pct, `${Math.floor(frac * 100)}%`);
      ring.style.setProperty('--sh-p', frac.toFixed(3));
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
  // The hint under the chip says what the name is for while it is edited, and turns into the
  // rule when the callsign is not acceptable.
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
  const profileBtn = h('button.sh-mi.sh-mid__profile', { type: 'button', data: { id: 'profile', sound: 'click', caption: 'Your level, unlocks, challenges and card.' } }, [h('span', { text: 'Profile' })]);
  armClick(profileBtn, () => shell.openPanel('profile'));
  const chip = h('div.sh-mid__chip', { title: 'Your profile' }, [
    avatar,
    h('div.sh-mid__body', null, [
      h('div.sh-mid__name', null, [callsign, icon('edit', 'sh-mid__editicon')]),
      h('div.sh-mid__meta', null, [level, title, supporter, flame.el, profileBtn]),
    ]),
    icon('chevron', 'sh-mid__chev'),
  ]);
  // The chip opens the profile; the callsign field inside it stays a field.
  chip.addEventListener('click', (e) => {
    if (e.target instanceof Element && (e.target.closest('input') || e.target.closest('button'))) return;
    shell.sound('click');
    shell.openPanel('profile');
  });
  const access = h('button.sh-mid__access', { type: 'button', onclick: () => shell.openPanel('profile') });

  // ------------------------------------------------------- sign-in, guests ---
  const googleSlot = h('div.sh-side__google');
  const bannerText = h('p.sh-side__bannertext', null, [h('strong', { text: BANNER_LEAD }), ' ', BANNER_REST]);
  const banner = h('section.sh-side__banner', { 'aria-label': 'Sign in' }, [bannerText, googleSlot]);
  const guestLine = h('p.sh-side__guestline.is-hidden', { text: GUEST_LINE });
  const identity = h('div.sh-mid', null, [chip, h('div.sh-mid__foot', null, [nameHint, access, banner, guestLine])]);
  // While the name is edited the hint under the chip says what it is for.
  callsign.addEventListener('focus', () => setClass(identity, 'is-editing', true));
  callsign.addEventListener('blur', () => setClass(identity, 'is-editing', false));
  let cardId = 'card_basic';
  let chipKey = '';
  let googleFor = '';
  let unmountGoogle = null;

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

  // --------------------------------------------------------------- cards ---
  /** A card that is one button: the art, the type, a press does `onClick`. */
  function card(id, opts, children) {
    const el = h(`button.sh-mi.bl-card.sh-mcard.sh-mcard--${id}`, { type: 'button', data: { id, sound: opts.sound || 'confirm', caption: opts.caption } }, children);
    armClick(el, opts.onClick);
    return el;
  }
  const playSub = h('span.bl-card__sub.sh-mcard__playsub', { text: PLAY_SUB });
  const quick = card('play', { caption: PLAY_SUB, onClick: play }, [
    cardArt('play'),
    cardBody('Quick match · up to 12 players', 'Play', playSub),
    h('span.bl-kbd.bl-kbd--solid.sh-mcard__key', { 'aria-hidden': 'true', text: 'Enter' }),
  ]);
  const create = card('private', { caption: 'Open a room for your squad and share its code.', onClick: () => go(EV.UI_CREATE_ROOM, {}, nameForRoom()) }, [
    cardArt('private'),
    cardBody('Your squad', 'Private room', h('span.bl-card__sub', { text: 'Share a code, pick the rules.' })),
  ]);

  // Join with code: one real field drawn as five boxes, inside a card whose press puts the
  // focus in it. The field is out of the arrow walk (Left / Right are its caret), so a pad
  // never gets stuck in it: Up / Down or Tab leave it.
  const joinNote = h('p.sh-menu__joinnote', { role: 'status' });
  const boxes = Array.from({ length: ROOM_CODE_LENGTH }, () => h('span.sh-code__box'));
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
  code.tabIndex = -1;
  function paintBoxes() {
    const value = code.value || '';
    boxes.forEach((box, i) => {
      setText(box, value[i] || '');
      setClass(box, 'is-cur', i === Math.min(value.length, ROOM_CODE_LENGTH - 1));
    });
  }
  const joinBtn = h('button.sh-menu__joinbtn', { type: 'button', 'aria-label': 'Join room', onclick: () => join(), data: { sound: 'confirm' } }, [icon('arrow')]);
  const joinRow = h('div.sh-menu__joinrow', { role: 'group', 'aria-label': 'Join with code' }, [h('label.sh-code', null, [...boxes, code]), joinBtn]);
  const joinItem = h('button.sh-mi.sh-mcard__hit', { type: 'button', 'aria-label': 'Join with code', data: { id: 'join', sound: 'click', caption: `Enter the ${ROOM_CODE_LENGTH}-character code a friend sent you.` } });
  armClick(joinItem, () => toggleJoin(true));
  const joinCard = h('div.bl-card.sh-mcard.sh-mcard--join', null, [
    joinItem,
    h('span.sh-mcard__icon', { 'aria-hidden': 'true' }, [icon('link')]),
    cardBody('Invited?', 'Join with code', null, h('span.sh-mcard__joinwrap', null, [joinRow, joinNote])),
  ]);
  /** The join card wears the selection of its button (the card is not itself a button). */
  function toggleJoin(open = true) {
    setClass(joinRow, 'is-open', open);
    if (open) {
      focusEl(code);
      paintBoxes();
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
  code.addEventListener('focus', () => setClass(joinCard, 'is-typing', true));
  code.addEventListener('blur', () => setClass(joinCard, 'is-typing', false));

  const practice = card('practice', { caption: 'Weapons and movement against targets. No server needed.', onClick: () => location.assign(practiceUrl(location.pathname)) }, [
    cardArt('practice'),
    cardBody('Solo · no server', 'Practice', h('span.bl-card__sub', { text: 'Targets and movement.' })),
  ]);
  const kitKicker = h('span.bl-card__kicker');
  const kitSub = h('span.bl-card__sub');
  const loadout = card('loadout', { sound: 'click', caption: 'Your guns, camos and attachments.', onClick: () => shell.openPanel('loadout') }, [
    cardArt('loadout'),
    h('span.bl-card__body', null, [kitKicker, h('span.bl-card__title', { text: 'Loadout' }), kitSub]),
  ]);
  function paintKit() {
    const l = sanitizeLoadout(ctx.game?.getLoadout?.() || ctx.settings.get('loadout'));
    setText(kitKicker, matchPreset(l)?.name || 'Custom');
    setText(kitSub, [WEAPONS[l.primary]?.name, WEAPONS[l.secondary]?.name, EQUIPMENT[l.tactical]?.name].filter(Boolean).join(' · '));
  }

  // The top bar's doors: Settings and Controls (Profile is the chip's).
  const util = (id, label, iconName, panel, caption) => {
    const el = h(`button.sh-mi.sh-util`, { type: 'button', data: { id, sound: 'click', caption } }, [icon(iconName), h('span', { text: label })]);
    armClick(el, () => shell.openPanel(panel));
    return el;
  };
  const settingsBtn = util('settings', 'Settings', 'gear', 'settings', 'Video, audio, crosshair and account.');
  const controlsBtn = util('controls', 'Controls', 'keyboard', 'controls', 'Key bindings and sensitivity.');

  // The caption in the footer says what the item under the pointer or the focus does.
  const caption = h('p.sh-menu__caption');
  let captionFor = quick;
  function showCaption(el) {
    captionFor = el;
    setText(caption, el.dataset.caption || '');
  }
  const cards = h('nav.sh-menu__cards', { 'aria-label': 'Main menu', data: { nav: 'h' } }, [quick, create, joinCard, practice, loadout]);
  const cardItems = [quick, create, joinItem, practice, loadout];
  const topItems = [settingsBtn, controlsBtn, profileBtn];
  // One selection (B2): the pointer and the focus move the same ring and caption.
  // The card Down from the top bar comes back to: the last one selected (the top bar's own
  // buttons take the selection while they have the focus).
  let lastCard = quick;
  const selection = createSelection([...cardItems, ...topItems], (el) => {
    if (cardItems.includes(el)) lastCard = el;
    setClass(joinCard, 'is-sel', el === joinItem);
    setClass(chip, 'is-sel', el === profileBtn);
    showCaption(el);
  });

  // -------------------------------------------------------- the level track ---
  const badge = h('span.sh-track__badge.sh-num');
  const levelName = h('b.sh-track__level');
  const levelXp = h('span.sh-track__xp.sh-num');
  const fill = h('i.sh-track__fill');
  const stops = Array.from({ length: TRACK_STOPS }, () => {
    const dot = h('span.sh-stop__dot.sh-num');
    const name = h('span.sh-stop__name');
    const kind = h('span.sh-stop__kind');
    return { el: h('div.sh-stop', null, [dot, name, kind]), dot, name, kind };
  });
  const maxNote = h('span.sh-track__max', { text: 'Every unlock is yours' });
  const track = h('section.sh-menu__track.bl-plate.sh-block', { style: '--sh-i: 3', 'aria-label': 'Level progress' }, [
    badge,
    h('div.sh-track__lvl', null, [levelName, levelXp]),
    h('div.sh-track__road', null, [h('div.sh-track__line', null, [fill]), ...stops.map((s) => s.el), maxNote]),
  ]);
  let trackKey = '';
  function paintTrack(profile) {
    setClass(track, 'is-hidden', !profile);
    if (!profile) return;
    const t = levelTrack(profile.xp);
    const key = `${profile.xp}`;
    if (key === trackKey) return;
    trackKey = key;
    setText(badge, String(t.level));
    setText(levelName, `Level ${t.level}`);
    setText(levelXp, t.max ? 'Max level' : `${formatXp(t.into)} / ${formatXp(t.need)} XP`);
    fill.style.transform = `scaleX(${t.fill.toFixed(4)})`;
    stops.forEach((s, i) => {
      const stop = t.stops[i];
      setClass(s.el, 'is-hidden', !stop);
      setClass(s.el, 'is-next', i === 0);
      if (!stop) return;
      s.el.style.left = `${(stop.at * 100).toFixed(2)}%`;
      setText(s.dot, String(stop.level));
      setText(s.name, stop.name);
      setText(s.kind, stop.kind);
    });
    setClass(maxNote, 'is-hidden', !t.max);
  }

  // ---------------------------------------------------- daily challenges ---
  const resets = h('span.bl-chip.sh-side__resets.sh-num');
  const rows = [challengeRow(), challengeRow(), challengeRow()];
  const strip = h('section.sh-side__chal.bl-plate', { 'aria-label': 'Daily challenges' }, [
    h('div.bl-heading.sh-side__head', null, [h('span', { text: 'Daily challenges' }), resets]),
    h('div.sh-side__list', null, rows.map((r) => r.el)),
  ]);
  const side = h('aside.sh-side.sh-block', { style: '--sh-i: 1' }, [strip]);

  // -------------------------------------------------------------- footer ---
  const statusDot = h('span.sh-status__dot');
  const statusText = h('span.sh-status__text');
  const statusDetail = h('span.sh-status__detail.sh-num');
  const status = h('div.sh-status', { role: 'status' }, [statusDot, statusText, statusDetail]);
  const supportLink = h('a.sh-side__support', { target: '_blank', rel: 'noopener noreferrer' }, [icon('coffee', 'sh-side__supporticon'), h('span', { text: SUPPORT_TEXT })]);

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
      // A fixed scatter (no randomness): spread across the right half, staggered.
      const x = 46 + ((i * 47) % 52);
      const dur = 9 + ((i * 7) % 8);
      const delay = -((i * 3.7) % dur);
      const size = 1.5 + ((i * 5) % 3) * 0.6;
      return h('i', { style: `--x: ${x}%; --d: ${dur}s; --t: ${delay.toFixed(1)}s; --s: ${size.toFixed(1)}` });
    }),
  );
  // Over the plate, a drone flyover of a map (a different one each visit) fades in while the menu
  // shows (livingPlate.js); it does not drift with the plate (the drone moves), and once it covers
  // the plate, the plate and the embers rest (menu.css).
  const flyover = h('div.sh-flyover');
  const backdrop = h('div.sh-menu__backdrop', { 'aria-hidden': 'true' }, [art, flyover, embers, h('div.sh-menu__shade')]);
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
    quick.disabled = !ready;
    create.disabled = !ready;
    joinItem.disabled = !view.online;
    code.disabled = !view.online;
    setClass(joinCard, 'is-disabled', !view.online);
    joinBtn.disabled = !ready || cleanRoomCode(code.value).length !== ROOM_CODE_LENGTH;
    // The server answered: give the focus back to PLAY if it was only parked in the callsign.
    if (ready && focusFallback) {
      if (document.activeElement === callsign) focusEl(quick);
      focusFallback = false;
    }
    if (!view.online) toggleJoin(false);
    // PLAY says what it is waiting for, on the card and in the caption.
    const note = pending ? 'Contacting the server.' : view.online ? '' : view.tone === 'idle' && ctx.params.offline ? 'Rooms need a server. This session runs offline.' : 'Rooms open as soon as the server answers.';
    quick.dataset.caption = note || PLAY_SUB;
    setText(playSub, note || PLAY_SUB);
    if (captionFor === quick) showCaption(quick);
  }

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
    const days = Math.floor(Number(profile?.streak?.days) || 0);
    const k = [name, lvl, card, t, !!profile?.supporter, days].join('|');
    if (k === chipKey) return;
    chipKey = k;
    if (card !== cardId) {
      avatar.classList.remove(`sh-card--${cardId}`);
      avatar.classList.add(`sh-card--${card}`);
      cardId = card;
    }
    setText(initial, (name.trim()[0] || '?').toUpperCase());
    setClass(chip, 'is-bare', lvl <= 0);
    setText(level, `Level ${lvl}`);
    setText(title, t);
    setClass(supporter, 'is-hidden', !profile?.supporter);
    setClass(flame.el, 'is-hidden', days < 2);
    flame.update(days, profile?.streak?.bonusXp || 0);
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
    paintTrack(profile);
    const now = Date.now();
    // Peek & fire, under the chip (the sign-in line says it for guests who have used theirs up).
    const line = profile ? accessLine(profile.access, now, leanKeysLabel(ctx.input?.getBindings?.())) : null;
    setClass(access, 'is-hidden', !line || (line.tone === 'locked' && view.banner === 'signin'));
    if (line) {
      setText(access, line.text);
      access.dataset.tone = line.tone;
    }
    setClass(side, 'is-empty', !view.strip);
    setClass(strip, 'is-hidden', !view.strip);
    if (view.strip) {
      const daily = profile.challenges.filter((c) => c.period === 'daily').slice(0, 3);
      rows.forEach((r, i) => {
        setClass(r.el, 'is-hidden', !daily[i]);
        if (daily[i]) r.update(daily[i]);
      });
      setText(resets, daily[0] ? `Resets in ${timeLeftLabel(daily[0].endsAt - now)}` : '');
    }
    setClass(banner, 'is-hidden', !view.banner);
    // B3: with no sign-in configured there is nothing to offer, and nothing about the server to say.
    setClass(guestLine, 'is-hidden', !view.guestLine);
    // M4: the banner's text is written when it changes, not every second.
    if (view.banner !== bannerShown) {
      bannerShown = view.banner;
      if (view.banner === 'signin') bannerText.replaceChildren(h('strong', { text: BANNER_LEAD }), ' ', BANNER_REST);
    }
    setGoogle(view.banner === 'signin' ? config.google : null);
    setClass(supportLink, 'is-hidden', !view.support);
    if (view.support && supportLink.getAttribute('href') !== config.support) supportLink.setAttribute('href', config.support);
  }

  // The top bar is one Left / Right row: Settings, Controls, then the chip's Profile and whatever
  // the identity column shows (keys.js steps past the callsign field, whose caret owns the arrows).
  const topBar = h('header.sh-menu__top.sh-block', { style: '--sh-i: 0', data: { nav: 'h' } }, [
    wordmark(),
    h('nav.sh-menu__utils', { 'aria-label': 'Options', data: { nav: 'h' } }, [settingsBtn, controlsBtn]),
    identity,
  ]);
  // The cards come first in the document, so Tab starts at PLAY; the grid puts the top bar on top.
  const el = h('div.sh-screen.sh-menu', null, [
    backdrop,
    h('main.sh-menu__main.sh-block', { style: '--sh-i: 2' }, [cards]),
    topBar,
    side,
    track,
    h('footer.sh-menu__foot.sh-block', { style: '--sh-i: 4' }, [
      h('div.sh-menu__footleft', null, [status, supportLink, h('span.sh-menu__version.sh-num', { text: `v${GAME_VERSION}` })]),
      caption,
      h('div.sh-hints.sh-hints--plate', null, [hint('Enter', 'Select'), hint('←→', 'Move')]),
    ]),
  ]);
  selection.select(quick);

  // Up and Down move between the card row and the top bar (keys.js walks each row with Left /
  // Right); a gamepad's d-pad arrives as the same keys. Capture phase: the callsign and code fields
  // keep their keys from bubbling (CONTRACT 10.4), and a pad must still be able to leave them.
  el.addEventListener('keydown', (e) => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target;
    if (!target) return;
    let next = null;
    if (cards.contains(target) && e.key === 'ArrowUp') next = settingsBtn;
    else if (topBar.contains(target) && e.key === 'ArrowDown') next = !lastCard.disabled ? lastCard : cardItems.find((c) => !c.disabled) || null;
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    focusEl(next);
  }, true);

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
      living.setActive(true);
      checkRefresh();
      pendingUntil = 0;
      const saved = ctx.settings.get('callsign') || '';
      if (saved && !sanitizeName(callsign.value)) callsign.value = saved;
      markName(false);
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
    /** Esc (a pad's B) in the code field closes it and gives the selection back to its card. */
    onEscape() {
      if (document.activeElement !== code) return false;
      toggleJoin(false);
      focusEl(joinItem);
      return true;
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
