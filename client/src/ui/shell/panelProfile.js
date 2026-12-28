// Profile, v3 "gentle" (CONTRACT 9.12, owner-approved 2026-11-20): the callsign is the title, Career
// shows first. The column on the left holds "Profile", the callsign at title size with the equipped
// card beside it, the level, title and streak, the level's XP on one hairline, and a short menu
// (Career, Unlocks, Invite; Sign out or Sign in). The page on the right is the one the menu has
// selected: Career (six figures and this week's two challenges), Unlocks (one kind at a time, and
// the next levels: the level road; an owned camo, card or title equips with a press) and Invite (a
// link that shares the game, Copy, WhatsApp, X; it earns nothing). The support link is a quiet line
// in the foot.

// Profile's sheet and the shared column both ride gentle.css's tail (Tier 5.5 merges;
// gentle loads with the shell entry).
import { EV } from '../../../../shared/events.js';
import { NAME_MAX } from '../../../../shared/constants.js';
import { sanitizeName } from '../../../../shared/protocol.js';
import { UNLOCKS, UNLOCK_BY_ID, totalXpFor, LEVEL_MAX } from '../../../../shared/progression.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { requestSound, textField } from './controls.js';
import { ground } from './frame.js';
import { careerRows, unlockState, inviteView, inviteTarget, shareLinks, levelTrack, formatXp, callsignEditInvalid, PANEL_PLATES } from './model.js';
import { avatarMark } from './phosphor.js';
import { playerCallsign } from './callsign.js';
import { challengeCard, unlockTile } from './progressKit.js';
import { SUPPORT_LINK, SUPPORT_NOTE, supportLine, CALLSIGN_HELP } from './copy.js';

// The column's pieces (gentle.css tail, CONTRACT 9.12): Profile's own copies. The sheet loads
// with the shell entry (index.js); a line is a real button, so Enter, a click and a pad's A all press it,
// and it takes the focus when the pointer moves over it, so the one brass tick marks one line for
// the mouse and the keys alike.

/**
 * A line of the menu.
 * @param {string} label @param {(e: Event) => void} onClick
 * @param {{cls?: string, sound?: string, quiet?: boolean, data?: Record<string, string>}} [opts]
 * @returns {HTMLButtonElement}
 */
function line(label, onClick, opts = {}) {
  const data = { ...(opts.data || {}) };
  if (opts.sound) data.sound = opts.sound;
  const el = h(`button.sh-vi${opts.quiet ? '.sh-vi--quiet' : ''}${opts.cls ? `.${opts.cls}` : ''}`, { type: 'button', data, onclick: onClick }, [h('span.sh-vi__label', { text: label })]);
  el.addEventListener('pointermove', () => {
    if (!el.disabled && document.activeElement !== el) focusEl(el);
  });
  return el;
}

/** "[Esc] Back" at the foot of the page: a button, so a click (or a finger: "‹ Back") does it too. */
function foot(word, onClick) {
  return h('button.sh-v3__foot', { type: 'button', data: { sound: 'back' }, onclick: onClick }, [h('b', { text: '[Esc]' }), h('i.sh-v3__chev', { 'aria-hidden': 'true' }), h('span', { text: word })]);
}

/**
 * A hairline bar with a 2 px fill (transform only). Returns the element and a setter (0..1).
 * @param {string} [cls]
 */
export function bar(cls = '') {
  const fill = h('i');
  const el = h(`span.sh-v3__bar${cls ? `.${cls}` : ''}`, { 'aria-hidden': 'true' }, [fill]);
  let shown = -1;
  return {
    el,
    /** @param {number} f */
    set(f) {
      const v = Math.min(1, Math.max(0, Number(f) || 0));
      if (Math.abs(v - shown) < 0.0005) return;
      shown = v;
      fill.style.transform = `scaleX(${v.toFixed(4)})`;
    },
  };
}

/**
 * Scrolls the screen's own column so `target` stands inside it (the focus moves without scrolling,
 * and scrollIntoView could move the page layers too). Nothing happens where the screen does not
 * scroll on its own (a laptop: everything is on the screen).
 * @param {HTMLElement} scroller @param {Element} target
 */
function reveal(scroller, target) {
  if (!target || !(scroller.scrollHeight > scroller.clientHeight + 2)) return;
  const y = typeof getComputedStyle === 'function' ? getComputedStyle(scroller).overflowY : '';
  if (y !== 'auto' && y !== 'scroll') return;
  const box = scroller.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  const pad = Math.min(48, box.height / 6);
  if (r.top < box.top + pad) scroller.scrollTop += r.top - (box.top + pad);
  else if (r.bottom > box.bottom - pad) scroller.scrollTop += Math.min(r.bottom - (box.bottom - pad), r.top - (box.top + pad));
}

/** Keeps the focused control in view while the column scrolls (keys and a pad walk it). */
function keepInView(scroller) {
  scroller.addEventListener('focusin', (e) => {
    if (e.target instanceof Element) reveal(scroller, e.target);
  });
}

const KINDS = [
  ['camo', 'Camos'],
  ['card', 'Player cards'],
  ['title', 'Titles'],
  ['badge', 'Badges'],
  ['slot', 'Loadout slots'],
  ['road', 'Next levels'],
];
const PAGES = ['career', 'unlocks', 'invite'];
const EQUIPPABLE = new Set(['camo', 'card', 'title']);
/** The unlocks stand four to a row (two on a phone): Up and Down move by a row. */
const COLS = 4;
/** Under the invite link: what it is for, and how to play in one match. */
const INVITE_HOW = 'Send this link to a friend. To play in the same match, open a private room and copy its invite link in the lobby.';
/** What a stop of the level road calls each kind. */
const ROAD_KIND = { camo: 'Camo', card: 'Player card', title: 'Title', slot: 'Loadout', badge: 'Badge' };
/** How long "Callsign saved" stays under the title. */
const SAVED_MS = 2400;

/**
 * How much a callsign's title is scaled to stand whole in its column (polish 1: a long one was cut to
 * "OPERATOR-21…"): 1 when it fits or nothing is laid out yet, else the share of its width that fits
 * (a pixel spare, rounded down: an ellipsis shows at the first pixel over), never under 0.4 of the title
 * size (sixteen Ws, the widest name there is, need about half).
 * @param {number} need the title's full width @param {number} room the width it has (px)
 */
export function callsignFit(need, room) {
  if (!(room > 0) || !(need > room + 1)) return 1;
  return Math.max(0.4, Math.floor(((room - 2) / need) * 1000) / 1000);
}

/**
 * The leaderboard rows to show (CONTRACT 6.7 "Leaderboards"): sanitized copies of the API
 * entries, your row marked — by the server's `you` (your session cookie), else your callsign
 * (never the generic `Guest`, which many rows share).
 * @param {any} entries @param {string} [myName]
 */
export function leaderRows(entries, myName = '') {
  if (!Array.isArray(entries)) return [];
  const me = String(myName || '').trim().toLowerCase();
  return entries.filter((e) => e && typeof e === 'object').map((e, i) => {
    const callsign = String(e.callsign || 'Guest');
    return {
      rank: Number(e.rank) || i + 1,
      callsign,
      level: Number(e.level) || 1,
      value: Number(e.value) || 0,
      you: e.you === true || (!!me && callsign !== 'Guest' && callsign.toLowerCase() === me),
    };
  });
}

/** Opens a share or support link in a new tab (CONTRACT 10.4: the shell's one way out to another site). */
function openLink(url) {
  if (!url) return;
  try {
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch {
    // A blocked popup: nothing to do.
  }
}

export function createProfilePanel(ctx, shell) {
  const emit = (name, payload) => ctx.events.emit(name, payload);
  /** The page on show (the menu's selection), and the kind of unlock on show. */
  let page = 'career';
  let kind = 'camo';

  // --------------------------------------------------------------- column ---
  const callsign = h('h2.sh-v3__title.sh-prof__callsign');
  // The profile glyph on the card, never a letter (avatarMark, as Home and the lobby; firstrun-2).
  const card = h('span.sh-prof__card.sh-card--card_basic', { 'aria-hidden': 'true' }, [avatarMark('sh-prof__glyph')]);
  let cardId = 'card_basic';
  const who = h('div.sh-v3__kicker.sh-prof__who');
  const xpBar = bar('sh-prof__bar');
  const xpText = h('div.sh-v3__note.sh-prof__xp.sh-num');
  const nextReward = h('button.sh-prof__nextreward', {
    type: 'button',
    onclick: () => {
      showPage('unlocks');
      showKind('road');
    },
  });
  nextReward.hidden = true;
  const pageLines = {};
  for (const [id, label] of [['career', 'Career'], ['unlocks', 'Unlocks'], ['invite', 'Invite']]) {
    const item = line(label, () => enterPage(id), { cls: 'sh-prof__item', data: { page: id } });
    item.addEventListener('focus', () => showPage(id));
    pageLines[id] = item;
  }
  // CrazyGames allows no link that leads off the platform to a playable copy (9.14): no Invite page.
  if (ctx.portal?.name === 'crazygames') pageLines.invite.hidden = true;
  // The callsign is edited here (v4: Home shows it in the chip and has no field). CHANGE CALLSIGN
  // turns the title into a field: Enter saves (UI_SET_SETTING callsign, the name every room request
  // carries) and says so quietly under the title ("Callsign saved", gone after SAVED_MS), Esc or
  // leaving it unchanged keeps the old one; a name sanitizeName refuses says the rule.
  const nameField = textField({ cls: 'sh-prof__namefield', maxLength: NAME_MAX, label: 'Callsign', onEnter: () => commitName(false), onInput: () => markName(false) });
  nameField.hidden = true;
  const nameNote = h('p.sh-v3__note.sh-prof__namenote', { role: 'status' });
  nameNote.hidden = true;
  let editing = false;
  let savedTimer = 0;
  function markName(bad) {
    clearTimeout(savedTimer);
    nameField.classList.toggle('is-invalid', bad);
    nameNote.classList.remove('is-saved');
    nameNote.hidden = !bad;
    setText(nameNote, bad ? `A callsign is ${CALLSIGN_HELP}.` : '');
  }
  /** Enter saved the name: one quiet line under the title, gone after a moment. */
  function markSaved() {
    clearTimeout(savedTimer);
    nameNote.classList.add('is-saved');
    nameNote.hidden = false;
    setText(nameNote, 'Callsign saved');
    savedTimer = setTimeout(() => {
      nameNote.hidden = true;
      nameNote.classList.remove('is-saved');
      setText(nameNote, '');
    }, SAVED_MS);
  }
  function startEdit() {
    editing = true;
    nameField.value = shownName();
    callsign.hidden = true;
    nameField.hidden = false;
    markName(false);
    focusEl(nameField);
    nameField.select?.();
  }
  function endEdit(focusLine = true) {
    editing = false;
    nameField.hidden = true;
    callsign.hidden = false;
    markName(false);
    paint(true);
    if (focusLine) focusEl(rename);
  }
  function commitName(fromBlur) {
    if (!editing) return;
    const value = nameField.value;
    if (callsignEditInvalid(value) || !sanitizeName(value)) {
      if (fromBlur) {
        // Leaving the field with a typed name the rules refuse says the rule instead of dropping the edit in silence (CRITIQUE 13.10); a cleared field just reverts.
        const bad = callsignEditInvalid(value);
        endEdit(false);
        if (bad) markName(true);
        return undefined;
      }
      markName(true);
      requestSound(el, 'error');
      return undefined;
    }
    const name = sanitizeName(value);
    if (name !== ctx.settings.get('callsign')) emit(EV.UI_SET_SETTING, { key: 'callsign', value: name });
    endEdit(!fromBlur);
    if (!fromBlur) markSaved();
    return undefined;
  }
  nameField.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    endEdit();
  });
  nameField.addEventListener('blur', () => commitName(true));
  const rename = line('Change callsign', () => startEdit(), { quiet: true, cls: 'sh-prof__rename' });
  // Prestige (6.7): opt-in at level 100 only (paint hides the line below it; the server's 409 is the
  // authority). The profile the prestige POST answers with, until the next PROFILE push supersedes it:
  // the HTTP route does not push over the socket, and paint reads getProfile(), which only account.js
  // sets. A plain press: nothing is lost (XP, level and unlocks all stay), so no confirm step.
  const prestigeBtn = line('Prestige', () => prestige(), { quiet: true, cls: 'sh-prof__prestige' });
  prestigeBtn.hidden = true;
  const prestigeLabel = prestigeBtn.querySelector('.sh-vi__label');
  /** @type {any} the server's profile from the last prestige answer, or null */
  let prestigeView = null;
  let prestiging = false;
  const signOut = line('Sign out', () => emit(EV.UI_SIGN_OUT, {}), { quiet: true, sound: 'back', cls: 'sh-prof__signout' });
  const signIn = line('Sign in', () => shell.openPanel('signin'), { quiet: true, cls: 'sh-prof__signin' });
  const menu = h('nav.sh-v3__menu.sh-prof__menu', { 'aria-label': 'Profile' }, [pageLines.career, pageLines.unlocks, pageLines.invite, h('hr.sh-v3__rule'), rename, prestigeBtn, signOut, signIn]);
  const column = h('section.sh-prof__col.sh-block', { style: '--sh-i: 0' }, [
    h('div.sh-v3__kicker', { text: 'Profile' }),
    h('div.sh-prof__name', null, [callsign, nameField, card]),
    nameNote,
    who,
    xpBar.el,
    xpText,
    nextReward,
    menu,
  ]);

  // --------------------------------------------------------------- career ---
  const stats = h('div.sh-prof__stats');
  // Leaderboards (CONTRACT 6.7): the Top rated ten under the figures it is chased by; one
  // fetch for the panel's lifetime at a time from the public board (your row marked server-side).
  const boardHead = h('div.sh-v3__kicker.sh-prof__boardhead', { text: 'Leaderboards' });
  const board = h('div.sh-prof__board', { 'aria-label': 'Top rated' });
  const boardNote = h('p.sh-v3__note.sh-prof__boardnote', { text: 'Be the first legend' });
  boardNote.hidden = true;
  // This week's board (the `weekly` board): one line, the week's top earner, in the same row as the level board.
  const weekBoard = h('div.sh-prof__board.sh-prof__weekboard', { 'aria-label': 'Top this week' });
  weekBoard.hidden = true;
  /** @type {any[]|null} the fetched entries; null until the first answer lands */
  let boardEntries = null;
  /** @type {any[]|null} the weekly board's entries (one line: the top earner) */
  let weekEntries = null;
  let boardPromise = null;
  const boardLine = (r) =>
    h(`div.sh-prof__brow${r.you ? '.is-you' : ''}`, null, [
      h('span.sh-prof__brank.sh-num', { text: String(r.rank) }),
      h('span.sh-prof__bname', { text: r.callsign }),
      h('span.sh-prof__blevel', { text: `Level ${r.level}` }),
      h('span.sh-prof__bvalue.sh-num', { text: formatXp(r.value) }),
    ]);
  function renderBoard() {
    const profile = ctx.game?.getProfile?.() || null;
    const rows = leaderRows(boardEntries, profile?.name || shownName());
    board.replaceChildren(...rows.map(boardLine));
    const top = leaderRows(weekEntries, profile?.name || shownName()).slice(0, 1);
    weekBoard.replaceChildren(...top.map(boardLine));
    weekBoard.hidden = top.length === 0;
    const few = boardEntries !== null && rows.length < 10;
    boardNote.hidden = !few;
    setText(boardNote, few ? 'Be the first legend' : '');
  }
  function loadBoard() {
    if (boardPromise) return;
    boardPromise = (async () => {
      try {
        if (typeof fetch !== 'function') throw new Error('no fetch');
        const [res, weekRes] = await Promise.all([
          fetch('/api/leaderboard?board=level&n=10', { credentials: 'same-origin' }),
          fetch('/api/leaderboard?board=weekly&n=1', { credentials: 'same-origin' }),
        ]);
        const body = res.ok ? await res.json() : null;
        const weekBody = weekRes.ok ? await weekRes.json() : null;
        boardEntries = Array.isArray(body?.entries) ? body.entries : [];
        weekEntries = Array.isArray(weekBody?.entries) ? weekBody.entries : [];
      } catch {
        boardEntries = [];
        weekEntries = [];
      }
      boardPromise = null;
      renderBoard();
    })();
  }
  const weekly = [challengeCard(), challengeCard()];
  const weekHead = h('div.sh-v3__kicker.sh-prof__weekhead', { text: 'This week' });
  const week = h('div.sh-prof__week', null, weekly.map((c) => c.el));
  const career = h('section.sh-prof__page', { data: { page: 'career' }, 'aria-label': 'Career' }, [stats, boardHead, board, boardNote, weekHead, week, weekBoard]);

  // -------------------------------------------------------------- unlocks ---
  const kindTabs = KINDS.map(([id, label]) => {
    const b = h('button.sh-prof__kind', { type: 'button', role: 'tab', data: { kind: id, sound: 'toggle' }, onclick: () => showKind(id) }, [h('span', { text: label })]);
    b.addEventListener('focus', () => showKind(id));
    return b;
  });
  const unlockNote = h('span.sh-prof__unlocknote');
  const tiles = [];
  const grids = {};
  for (const [k] of KINDS) {
    if (k === 'road') continue;
    const grid = h('div.sh-prof__grid', { data: { kind: k } });
    for (const u of UNLOCKS.filter((x) => x.kind === k)) {
      const tile = unlockTile({
        button: true,
        focusable: true,
        onClick: () => {
          const state = unlockState(u.id, ctx.game?.getProfile?.());
          const equip = EQUIPPABLE.has(u.kind) && state === 'owned';
          // The shell reads data-sound once this returns (polish 4): an equip confirms, a locked or held tile refuses.
          tile.el.dataset.sound = equip ? 'confirm' : state === 'locked' || state === 'held' ? 'error' : 'click';
          if (equip) emit(EV.UI_EQUIP, { kind: u.kind, id: u.id });
        },
      });
      tiles.push({ u, tile });
      grid.append(tile.el);
    }
    grid.hidden = true;
    grids[k] = grid;
  }
  // The level road: the next levels that bring something, what each brings and the XP to it.
  const road = h('div.sh-prof__road', { data: { kind: 'road' } });
  road.hidden = true;
  const unlocks = h('section.sh-prof__page', { data: { page: 'unlocks' }, 'aria-label': 'Unlocks' }, [
    h('div.sh-prof__kinds', null, [h('div.sh-prof__kindtabs', { role: 'tablist', 'aria-label': 'Kinds of unlock' }, kindTabs), unlockNote]),
    ...Object.values(grids),
    road,
  ]);

  // --------------------------------------------------------------- invite ---
  const linkText = h('span.sh-prof__url.sh-num');
  const copyLabel = h('span', { text: 'Copy' });
  let copiedTimer = 0;
  let inviteUrl = '';
  let links = { whatsapp: '', x: '' };
  const copyBtn = h('button.sh-prof__act.sh-prof__copy', { type: 'button', data: { sound: 'confirm' }, onclick: () => copyLink() }, [copyLabel]);
  const whatsapp = h('button.sh-prof__act.sh-prof__share', { type: 'button', onclick: () => openLink(links.whatsapp) }, [h('span', { text: 'WhatsApp' })]);
  const xLink = h('button.sh-prof__act.sh-prof__share', { type: 'button', onclick: () => openLink(links.x) }, [h('span', { text: 'X' })]);
  const invite = h('section.sh-prof__page', { data: { page: 'invite' }, 'aria-label': 'Invite' }, [
    h('div.sh-v3__kicker', { text: 'Your invite link' }),
    h('div.sh-prof__link', null, [linkText, copyBtn]),
    h('div.sh-prof__sharerow', null, [whatsapp, xLink]),
    h('p.sh-v3__sub.sh-prof__how', { text: INVITE_HOW }),
  ]);
  const pages = { career, unlocks, invite };
  const pageBox = h('div.sh-prof__pages.sh-block', { style: '--sh-i: 1' }, [career, unlocks, invite]);

  // ----------------------------------------------------------------- foot ---
  const footText = h('span.sh-prof__signed');
  // An optional donation, said plainly; hidden while the server has no support page.
  const support = h('button.sh-prof__support', { type: 'button', title: supportLine(), 'aria-label': supportLine(), onclick: () => openLink(supportUrl) }, [
    h('span.sh-prof__supportlabel', { text: `${SUPPORT_LINK}:` }),
    h('span.sh-prof__supportnote', { text: ` ${SUPPORT_NOTE}` }),
  ]);
  let supportUrl = '';
  const footRight = h('div.sh-prof__foot.sh-block', { style: '--sh-i: 2' }, [footText, support]);
  const back = foot('Back', () => shell.closePanel(true));

  const el = h('div.sh-modal.sh-modal--profile.sh-prof.sh-v3', { data: { page: 'career' } }, [
    ground({ plate: PANEL_PLATES.settings, cls: 'sh-prof__ground' }),
    h('div.sh-prof__veil', { 'aria-hidden': 'true' }),
    column,
    pageBox,
    back,
    footRight,
  ]);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Profile');
  // Below 1000 px wide the page is one scrolling column: the focused control stays in view.
  keepInView(el);

  // ---------------------------------------------------------------- pages ---
  function showPage(id) {
    if (!PAGES.includes(id)) return;
    page = id;
    el.dataset.page = id;
    for (const [key, node] of Object.entries(pages)) node.hidden = key !== id;
    for (const [key, node] of Object.entries(pageLines)) setClass(node, 'is-open', key === id);
  }
  /** Enter (pad A, Right) on a menu line: into its page, onto its first control. */
  function enterPage(id) {
    showPage(id);
    if (id === 'unlocks') focusEl(kindTabs[KINDS.findIndex(([k]) => k === kind)]);
    else if (id === 'invite') focusEl(copyBtn);
  }
  function showKind(id) {
    kind = id;
    for (const b of kindTabs) {
      const on = b.dataset.kind === id;
      setClass(b, 'is-active', on);
      b.setAttribute('aria-selected', String(on));
    }
    for (const [k, grid] of Object.entries(grids)) grid.hidden = k !== id;
    road.hidden = id !== 'road';
    // The note is about the tiles: the road has none.
    unlockNote.hidden = id === 'road';
  }
  /** The tiles of the kind on show, in order. */
  const shownTiles = () => (grids[kind] ? [...grids[kind].children] : []);

  function copyLink() {
    const url = inviteUrl;
    if (!url) return;
    const done = () => {
      setText(copyLabel, 'Link copied');
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setText(copyLabel, 'Copy'), 1800);
    };
    const manual = () => shell.toast(`Share this link: ${url}`, 'info', 12000);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, manual);
    else manual();
  }

  // Prestige (6.7): POST /api/auth/prestige shaped as account.js's post() (game/account.js:87) — same
  // method, JSON headers, same-origin credentials and guest token in the body, never throws: the
  // answer's status and body decide. 200 re-renders from the returned profile (the server's count,
  // never a local increment); 409/429/401 say the server's message through shell.toast, the panel's
  // one notice path. The post() abort deadline is not mirrored: this panel's own fetch (loadBoard)
  // has none, and its timers are the fake DOM's in tests.
  async function prestige() {
    if (prestiging) return;
    prestiging = true;
    prestigeBtn.disabled = true;
    try {
      if (typeof fetch !== 'function') throw new Error('no fetch');
      const res = await fetch('/api/auth/prestige', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ guest: ctx.net?.getGuestToken?.() || undefined }),
      });
      /** @type {any} */
      let body = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (res.status === 200 && body?.profile) {
        prestigeView = body.profile;
        paint(true);
        shell.toast('Prestige done.', 'info');
        return;
      }
      const message = body && typeof body.message === 'string' && body.message ? body.message : res.status === 401 ? 'Sign in again to prestige.' : 'Prestige failed. Try again.';
      shell.toast(message, 'error');
    } catch {
      shell.toast('Prestige failed. Try again.', 'error');
    } finally {
      prestiging = false;
      prestigeBtn.disabled = false;
    }
  }

  // ---------------------------------------------------------------- paint ---
  // M5: the panel is repainted for a new profile (every PROFILE is a new object) or a new minute (the
  // weekly clocks), not every frame.
  let paintedFor = undefined;
  let paintedMinute = -1;
  function paint(force) {
    const game = ctx.game;
    const profile = prestigeView || game?.getProfile?.() || null;
    const config = game?.getAccountConfig?.() || null;
    const now = Date.now();
    const minute = Math.floor(now / 60000);
    if (!force && profile === paintedFor && minute === paintedMinute) return;
    paintedFor = profile;
    paintedMinute = minute;
    const account = profile?.kind === 'account';
    const unset = !!(config && config.google === '');
    const name = shownName();
    if (callsign.__text !== String(name)) {
      setText(callsign, name);
      fitName();
    }
    const cid = profile?.equipped?.card || 'card_basic';
    if (cid !== cardId) {
      card.classList.remove(`sh-card--${cardId}`);
      card.classList.add(`sh-card--${cid}`);
      cardId = cid;
    }
    // Who you are: the level, the title and the streak (from day 2), the Supporter mark; one hairline.
    const parts = [];
    if (profile) parts.push(`Level ${profile.level}`);
    if ((profile?.prestige || 0) > 0) parts.push(`Prestige ${profile.prestige}`);
    if (profile && typeof profile.tier === 'string' && profile.tier) parts.push(`${profile.tier} tier`);
    // A guest wears a title as an account does (its title, else Guest).
    const title = profile?.equipped?.title ? UNLOCK_BY_ID[profile.equipped.title]?.name || '' : '';
    if (title) parts.push(title);
    else if (profile && !account) parts.push('Guest');
    if ((profile?.streak?.days || 0) >= 2) parts.push(`Day ${profile.streak.days} streak (log in daily; two missed days reset it)`);
    if (profile?.supporter) parts.push('Supporter');
    setText(who, parts.join(' · '));
    who.hidden = parts.length === 0;
    const need = Number(profile?.need) || 0;
    const into = Number(profile?.into) || 0;
    xpBar.set(need > 0 ? into / need : 1);
    xpBar.el.hidden = !profile;
    // The streak's daily-login rule and bonus, in words on the hairline and XP line (a finger and a
    // pad have no tooltip) and, as on Home, in the tooltip of who you are.
    const days = Math.floor(Number(profile?.streak?.days) || 0);
    const bonus = days >= 2 ? Number(profile?.streak?.bonusXp) || 0 : 0;
    who.title = bonus > 0 ? `Day ${days} streak: log in daily to keep it (one missed day keeps it, two in a row reset it to day 1) · +${formatXp(bonus)} XP on your first match today` : '';
    const xpLine = need > 0 ? `${formatXp(into)} / ${formatXp(need)} XP` : 'Max level';
    setText(xpText, bonus > 0 ? `${xpLine} · +${formatXp(bonus)} XP streak bonus today` : xpLine);
    xpText.hidden = !profile;
    const nextUnlock = profile ? UNLOCKS.find((u) => u.level > profile.level) : null;
    if (nextUnlock && profile) {
      const xpLeft = Math.max(0, totalXpFor(nextUnlock.level) - (Number(profile.xp) || 0));
      const kindName = ROAD_KIND[nextUnlock.kind] || nextUnlock.kind;
      setText(nextReward, `Next unlock · Lv ${nextUnlock.level}: ${nextUnlock.name} (${kindName}) · ${formatXp(xpLeft)} XP to go`);
      nextReward.hidden = false;
    } else {
      nextReward.hidden = true;
    }

    // Career: six figures (a share in parentheses, smaller), this week's two challenges.
    const rows = careerRows(profile?.stats);
    for (const m of profile?.mastery || []) {
      if (m.tier > 0) rows.push([`${m.weapon.toUpperCase()} mastery`, `${['', 'Bronze', 'Silver', 'Gold'][m.tier]} · ${m.kills}`]);
    }
    stats.replaceChildren(
      ...rows.map(([label, value]) => {
        const m = /^(.*?) \((.*)\)$/.exec(value);
        return h('div.sh-prof__stat', null, [
          h('b.sh-prof__statvalue.sh-num', null, m ? [m[1], h('small', { text: ` (${m[2]})` })] : [value]),
          h('span.sh-prof__statlabel', { text: label }),
        ]);
      }),
    );
    renderBoard();
    const weekList = (profile?.challenges || []).filter((c) => c.period === 'weekly').slice(0, 2);
    weekly.forEach((c, i) => {
      c.el.hidden = !weekList[i];
      if (weekList[i]) c.update(weekList[i], now);
    });
    weekHead.hidden = weekList.length === 0;
    week.hidden = weekList.length === 0;

    // Unlocks: every tile's state; the note on the right of the kinds; the level road.
    for (const { u, tile } of tiles) tile.update(u, unlockState(u.id, profile), config);
    setText(unlockNote, !profile ? 'Your unlocks show once the server answers.' : account || unset ? 'Press an unlocked camo, card or title to equip it.' : 'Press an unlocked camo, card or title to equip it. Sign in to keep your progress on any device.');
    const track = profile ? levelTrack(profile.xp) : null;
    road.replaceChildren(
      ...(track && track.stops.length
        ? track.stops.map((stop) =>
            h('div.sh-prof__stop', null, [
              h('span.sh-prof__stoplevel', { text: `Level ${stop.level}` }),
              h('span.sh-prof__stopname', { text: stop.name }),
              h('span.sh-prof__stopkind', { text: ROAD_KIND[UNLOCKS.find((u) => u.level === stop.level && u.name === stop.name)?.kind] || stop.kind }),
              h('span.sh-prof__stopxp.sh-num', { text: `${formatXp(Math.max(0, totalXpFor(stop.level) - profile.xp))} XP` }),
            ]),
          )
        : [h('p.sh-v3__note', { text: profile ? 'Every unlock is yours.' : 'Your level road shows once the server answers.' })]),
    );

    // Invite: the account's link, else the game's address.
    const target = inviteTarget(location.origin, location.hostname, null);
    const inv = inviteView(account ? profile.referral : null, target.origin);
    if (inviteUrl !== inv.url) {
      inviteUrl = inv.url;
      setText(linkText, inv.url);
      links = shareLinks(inv.url, inv.text);
    }

    // Foot and the sign line.
    const atMax = !!profile && profile.level === LEVEL_MAX;
    prestigeBtn.hidden = !atMax;
    if (atMax && prestigeLabel) setText(prestigeLabel, (profile.prestige || 0) > 0 ? `Prestige ${profile.prestige}` : 'Prestige');
    signOut.hidden = !account;
    signIn.hidden = account || !profile || !config || unset;
    setText(footText, account ? 'Signed in with Google' : profile ? 'Playing as a guest: progress is kept on this browser' : '');
    supportUrl = config && config.support ? config.support : '';
    support.hidden = !supportUrl;
  }

  /**
   * The callsign whole in its column: measured once per name (and when the page shows), at the title
   * size, then scaled as a whole (`zoom` from --sh-name-fit, no other type size).
   */
  function fitName() {
    if (!callsign.isConnected || callsign.hidden) return;
    callsign.style.removeProperty('--sh-name-fit');
    const k = callsignFit(callsign.scrollWidth, callsign.clientWidth);
    if (k < 1) callsign.style.setProperty('--sh-name-fit', String(k));
  }

  // ----------------------------------------------------------------- keys ---
  // The page takes its own arrows (no line sits in a keys.js data-nav group). Up / Down walk the menu
  // (a line selects its page, as the Pause's), Down from its last line reaches the support link;
  // Right or Enter on Unlocks or Invite goes into the page; in Unlocks Left / Right walk the kinds
  // and Down goes into the tiles, four to a row; in Invite the arrows move between Copy and the share
  // buttons; Left at a page's left edge, Up from the kinds and Esc (a pad's B) come back to the line.
  /** The name the game plays under (callsign.js): the saved callsign, the profile's, else the visit's. */
  function shownName() {
    return playerCallsign(ctx);
  }
  function menuLines() {
    return [...menu.querySelectorAll('button')].filter((b) => !b.hidden && !b.disabled);
  }
  function move(target) {
    if (!target) return false;
    focusEl(target);
    requestSound(target, 'hover');
    return true;
  }
  const backToLine = () => move(pageLines[page]);
  /** As many tiles to a row as the layout puts there (four; two on a phone). */
  function rowLength(tl) {
    if (typeof tl[0]?.offsetTop !== 'number') return COLS;
    for (let c = 1; c < tl.length; c++) if (tl[c].offsetTop !== tl[0].offsetTop) return c;
    return Math.max(1, tl.length);
  }
  function onKey(e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k !== 'ArrowUp' && k !== 'ArrowDown' && k !== 'ArrowLeft' && k !== 'ArrowRight') return;
    const at = document.activeElement;
    e.preventDefault();
    e.stopPropagation();
    const lines = menuLines();
    const i = lines.indexOf(at);
    if (i >= 0) {
      if (k === 'ArrowDown') move(lines[i + 1] || (!support.hidden ? support : null));
      else if (k === 'ArrowUp') move(lines[i - 1]);
      else if (k === 'ArrowRight' && at.dataset.page && at.dataset.page !== 'career') enterPage(at.dataset.page);
      return;
    }
    if (at === support) {
      if (k === 'ArrowUp' || k === 'ArrowLeft') move(lines[lines.length - 1]);
      return;
    }
    const kt = kindTabs.indexOf(at);
    if (kt >= 0) {
      if (k === 'ArrowRight') move(kindTabs[kt + 1]);
      else if (k === 'ArrowLeft') move(kindTabs[kt - 1]) || backToLine();
      else if (k === 'ArrowDown') move(shownTiles()[0]);
      else if (k === 'ArrowUp') backToLine();
      return;
    }
    const tl = shownTiles();
    const ti = tl.indexOf(at);
    if (ti >= 0) {
      const cols = rowLength(tl);
      if (k === 'ArrowRight') move(ti % cols < cols - 1 ? tl[ti + 1] : null);
      else if (k === 'ArrowLeft') {
        if (ti % cols === 0) backToLine();
        else move(tl[ti - 1]);
      } else if (k === 'ArrowDown') move(tl[ti + cols] || (Math.floor(ti / cols) < Math.floor((tl.length - 1) / cols) ? tl[tl.length - 1] : null));
      else if (k === 'ArrowUp') move(ti >= cols ? tl[ti - cols] : kindTabs[KINDS.findIndex(([id]) => id === kind)]);
      return;
    }
    if (at === copyBtn) {
      if (k === 'ArrowDown') move(whatsapp);
      else if (k === 'ArrowLeft' || k === 'ArrowUp') backToLine();
      return;
    }
    if (at === whatsapp || at === xLink) {
      if (k === 'ArrowUp') move(copyBtn);
      else if (k === 'ArrowRight') move(at === whatsapp ? xLink : null);
      else if (k === 'ArrowLeft') move(at === xLink ? whatsapp : null) || backToLine();
      return;
    }
    // Nothing of the page has the focus: the first arrow lands on the line of the page on show.
    backToLine();
  }
  el.addEventListener('keydown', onKey);

  const offs = [
    ctx.events.on(EV.PROFILE, () => {
      prestigeView = null; // a server push supersedes the prestige answer's profile
      paint(true);
    }),
    ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
      if (p.key === 'callsign' && !editing) paint(true);
    }),
    // The window changed size: the callsign is fitted to its column again (once per resize, not per frame).
    ctx.events.on(EV.RESIZE, () => {
      if (el.isConnected) fitName();
    }),
  ];
  showPage('career');
  showKind('camo');

  return {
    el,
    focusTarget: () => pageLines[page] || pageLines.career,
    show() {
      if (editing) endEdit(false);
      showPage('career');
      loadBoard();
      paint(true);
      // Laid out now (mounted): the title's width can be measured.
      fitName();
    },
    hide() {
      // A Profile closed under an edit drops it: only Enter (or leaving the field) saves a name.
      if (editing) endEdit(false);
    },
    update() {
      paint(false);
    },
    /** Esc (a pad's B) in the callsign field drops the edit (the old name stays); inside a page it comes
     * back to its line; on the menu the shell closes the page. */
    onEscape() {
      if (editing) {
        requestSound(el, 'back');
        endEdit();
        return true;
      }
      const at = document.activeElement;
      if (!at || !pageBox.contains(at)) return false;
      requestSound(el, 'back');
      backToLine();
      return true;
    },
    /** The viewer opens a given page. */
    showTab(id) {
      showPage(id);
      focusEl(pageLines[id]);
    },
    dispose() {
      for (const off of offs) off();
      clearTimeout(copiedTimer);
      clearTimeout(savedTimer);
    },
  };
}
