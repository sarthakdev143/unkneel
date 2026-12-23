// Lobby (CONTRACT 9.12), v3 "gentle" (approved 2026-11-20): the room's map flies behind (its drone
// flyover over its still). On the left, the Pause's column: the room's kind and who hosts, the map
// in large type, the rules in one line, the mode in a sentence, the room code with its invite link,
// then a short menu with START MATCH on top (READY for everyone else, JOIN MATCH for a player sitting
// a match out), the room's readiness under it, Match setup (the host's), Loadout, and quieter,
// Settings, Controls and Leave room. The host's match setup opens in place of that menu (Esc / pad B
// or Done closes it). On the right, the teams as hairline lists, and under them the chat's last four
// lines over its field.
//
// Keys and the d-pad: Up / Down walk the column (the room code's invite link, then the menu), Right
// goes over to the teams and Left comes back; Down from the last team row reaches the chat field
// (Up, Down or Esc leave it). The room opens on its main action. A setting row steps with Left /
// Right, and Enter (pad A) steps it on.

import './lobby.css';
import { EV } from '../../../../shared/events.js';
import { SCORE_LIMITS, TIME_LIMITS, MAX_BOTS, BOT_DIFFICULTIES, CHAT_MAX, DEMOLITION_ROUNDS, DEFAULT_DEMOLITION_ROUNDS, isRoundMode } from '../../../../shared/constants.js';
import { inviteUrl, sanitizeChat } from '../../../../shared/protocol.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { sanitizeLoadout } from '../../../../shared/loadouts.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { createLeaveConfirm, LEAVE_ROOM_ASK } from './leaveConfirm.js';
import { createModeChooser } from './modeChooser.js';
import { readHomeMode, roomModes } from './homeMode.js';
import { h, setText, setClass, focusEl, focusables } from './dom.js';
import { textField, requestSound } from './controls.js';
import { hint } from './frame.js';
import { createRoster } from './lobbyRoster.js';
import { createKeyArt } from './keyart.js';
import { createLivingPlate, flyoverFor, coversFlyover } from './livingPlate.js';
import { modeName, modeBrief, plural, inviteTarget, isLoopbackHost, readySummary } from './model.js';
import { goalLine, scoreUnit } from '../modeGoal.js';
import { INVITE_NOTES } from './copy.js';

const SKILL_LABEL = { recruit: 'Recruit', regular: 'Regular', veteran: 'Veteran' };
const CHAT_KEEP = 80;
const HOLD_MS = 1500;
const ENDING_NOTE = 'Your room is playing. You join its match in a moment.';

/**
 * A line of the column: a real button (Enter, a click and pad A press it) that takes the focus when
 * the pointer moves over it, so the brass tick marks one line for the mouse and the keys alike; a
 * player typing in a field keeps the focus.
 */
function item(label, onClick, opts = {}) {
  const value = opts.value ? h('span.sh-lobby__value') : null;
  const text = h('span.sh-lobby__label', { text: label });
  const el = h(`button.sh-lobby__item${opts.cls ? `.${opts.cls}` : ''}`, { type: 'button', title: opts.title, onclick: onClick, data: { sound: opts.sound || 'click' } }, [text, value]);
  takeFocusOnHover(el);
  return { el, text, value };
}

/** Whether `el` or a parent of it is hidden by the screen (is-hidden). */
function hidden(el) {
  for (let n = el; n; n = n.parentElement) if (n.classList?.contains('is-hidden')) return true;
  return false;
}

/** The pointer moves the focus (and with it the one tick) onto `el`, unless someone is typing. */
function takeFocusOnHover(el) {
  el.addEventListener('pointermove', () => {
    const at = document.activeElement;
    if (at === el || el.disabled) return;
    if (at && (at.tagName === 'INPUT' || at.tagName === 'TEXTAREA' || at.isContentEditable)) return;
    focusEl(el);
  });
}

/**
 * One setting of the host's match setup, in place of the menu: the label and its value, a button.
 * Left / Right step it (it stops at both ends); Enter, a click and pad A step it on (from the last
 * value back to the first); a press on ‹ or › steps that way. The marks show on the selected row.
 * @param {string} key @param {string} label @param {(value: any) => void} onChange
 */
function settingRow(key, label, onChange) {
  /** @type {Array<{value: any, label: string}>} */
  let options = [];
  let current;
  const valueEl = h('b.sh-set__value.sh-num');
  const prev = h('span.sh-set__step.sh-set__step--prev', { 'aria-hidden': 'true', text: '‹' });
  const next = h('span.sh-set__step.sh-set__step--next', { 'aria-hidden': 'true', text: '›' });
  const labelEl = h('span.sh-set__label', { text: label });
  const el = h('button.sh-set', { type: 'button', data: { key, sound: 'tick' } }, [labelEl, h('span.sh-set__ctl', null, [prev, valueEl, next])]);
  takeFocusOnHover(el);
  const at = () => options.findIndex((o) => o.value === current);
  function sync() {
    const i = at();
    const shown = i >= 0 ? options[i].label : '';
    setText(valueEl, shown);
    el.setAttribute('aria-label', `${label}: ${shown}`);
    setClass(prev, 'is-end', i <= 0);
    setClass(next, 'is-end', i < 0 || i >= options.length - 1);
  }
  /** @param {number} dir @param {boolean} wrap */
  function step(dir, wrap) {
    const n = options.length;
    if (!n) return false;
    const i = at();
    let to = (i < 0 ? 0 : i) + dir;
    if (wrap) to = (to + n) % n;
    else to = Math.min(n - 1, Math.max(0, to));
    if (to === i) return false;
    current = options[to].value;
    sync();
    onChange(current);
    return true;
  }
  el.addEventListener('click', (e) => {
    const t = e.target;
    if (t === prev) step(-1, false);
    else if (t === next) step(1, false);
    else step(1, true);
  });
  el.addEventListener('keydown', (e) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    if (step(dir, false)) {
      try {
        requestSound(el, 'tick');
      } catch {
        // No sound outside a browser.
      }
    }
  });
  sync();
  return {
    el,
    get value() {
      return current;
    },
    set(v) {
      if (v === current) return;
      // A value the row's list does not have (a score limit of another mode) never leaves the row
      // empty: the first of the list stands in until the server says otherwise.
      current = options.some((o) => o.value === v) ? v : options[0]?.value;
      sync();
    },
    setOptions(list, v) {
      options = list;
      current = list.some((o) => o.value === v) ? v : list[0]?.value;
      sync();
    },
    /** The row says what it counts (a mode's limit counts rounds or kills). */
    setLabel(text) {
      setText(labelEl, text);
    },
    /** Test and script hook: one step as a key would (no wrap). */
    step: (dir) => step(dir, false),
  };
}

export function createLobbyScreen(ctx, shell) {
  const emit = (name, payload) => ctx.events.emit(name, payload);
  // A host edit is shown at once and holds until the server echoes it: a
  // roomState that was already on its way must not roll the control back under
  // the host's hand (two quick presses on the bot count would count as one).
  /** @type {Map<string, {value: any, until: number}>} */
  const held = new Map();
  const patch = (settings) => {
    const until = performance.now() + HOLD_MS;
    for (const key of Object.keys(settings)) held.set(key, { value: settings[key], until });
    // Another mode has other score limits, and other rounds: the held ones belong to the old mode
    // and are dropped, so the rows show the new mode's own numbers and never a value of the old one.
    if (settings.mode !== undefined) {
      held.delete('scoreLimit');
      held.delete('rounds');
    }
    emit(EV.UI_UPDATE_ROOM_SETTINGS, { settings });
  };
  /** The value a control shows: the held local edit, or the server's once it caught up. */
  function shownValue(key, serverValue) {
    const edit = held.get(key);
    if (!edit) return serverValue;
    if (edit.value === serverValue || performance.now() > edit.until) {
      held.delete(key);
      return serverValue;
    }
    return edit.value;
  }
  // The mode the room plays (CONTRACT 4.2): the host picks it in one press, in the picker's order,
  // and the strip is where it is seen - never a stepper inside a panel that is closed by default.
  const modeChooser = createModeChooser({
    value: readHomeMode(),
    modes: roomModes(ctx.net),
    rule: false,
    onChange: (id) => {
      // The room's mode is the room's business: the browser's own mode (what Home's PLAY plays) is
      // not touched by it, so a host can put the room in another mode and keep their own.
      patch({ mode: id });
    },
  });
  const modeBlock = h('div.sh-lobby__modeblock', null, [modeChooser.el]);
  const roster = createRoster(ctx, { onInvite: copyInvite });
  let copiedTimer = null;

  // ------------------------------------------------------------ backdrop ---
  // The room's still, drifting slowly; over it that map's drone flyover fades in once the lobby has
  // shown the still a moment, and replaces it (livingPlate.js; lobby.css rests the still under it).
  const art = createKeyArt({ drift: true });
  const flyover = h('div.sh-flyover');
  const living = createLivingPlate(flyover);

  // Opened at localhost, the page's own address is no use to anyone else: ask the server (once,
  // ahead of the click, so copying stays inside the click) where the network can reach it.
  /** @type {string[]|null} */
  let lanLinks = null;
  if (isLoopbackHost(location.hostname) && typeof fetch === 'function') {
    fetch('/lan.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        lanLinks = Array.isArray(body?.lan) ? body.lan.filter((s) => typeof s === 'string') : [];
      })
      .catch(() => {
        lanLinks = [];
      });
  }

  function copyInvite(spectate = false) {
    const room = ctx.game?.getRoom?.();
    if (!room) return;
    const target = inviteTarget(location.origin, location.hostname, lanLinks);
    const portalUrl = ctx.portal?.inviteLink?.(room.code) || null;
    // CrazyGames allows no link off the platform (9.14): without its SDK's link, the room code is said.
    if (!portalUrl && ctx.portal?.name === 'crazygames') {
      shell.toast(`Room code ${room.code}: friends join it from their invite on CrazyGames.`, 'info', 10000);
      return;
    }
    const baseUrl = portalUrl || inviteUrl(target.origin, room.code, ctx.portal?.name);
    const url = spectate ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}spectate=1` : baseUrl;
    const wide = target.reach === 'anyone';
    const done = () => {
      const lbl = spectate ? specLabel : copyLabel;
      const resetTxt = spectate ? 'Copy spectator link' : 'Copy invite link';
      setText(lbl, 'Link copied');
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setText(lbl, resetTxt), 1800);
      shell.toast(INVITE_NOTES[target.reach], target.reach === 'machine' ? 'warn' : 'info', wide ? undefined : 10000);
    };
    const manual = () => shell.toast(`Share this link: ${url}${wide ? '' : ` (${INVITE_NOTES[target.reach]})`}`, 'info', 12000);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, manual);
    else manual();
  }

  // ---------------------------------------------------------- the room ---
  const kind = h('span.sh-lobby__title');
  const hostChip = h('span.sh-lobby__hostchip');
  const mapName = h('h1.sh-lobby__map');
  const terms = h('span.sh-lobby__terms');
  const extra = h('span.sh-lobby__extra');
  const brief = h('p.sh-lobby__brief');
  const code = h('span.sh-lobby__code.sh-num', { 'aria-label': 'Room code' });
  const copyLabel = h('span', { text: 'Copy invite link' });
  const copyBtn = h('button.sh-lobby__copy', { type: 'button', data: { sound: 'confirm' }, onclick: () => copyInvite(false) }, [copyLabel]);
  const specLabel = h('span', { text: 'Copy spectator link' });
  const specBtn = h('button.sh-lobby__copy', { type: 'button', data: { sound: 'confirm' }, onclick: () => copyInvite(true) }, [specLabel]);
  takeFocusOnHover(copyBtn);
  takeFocusOnHover(specBtn);
  const head = h('header.sh-lobby__head', null, [
    h('div.sh-lobby__kicker', null, [kind, h('i.sh-lobby__dot', { 'aria-hidden': 'true', text: '·' }), hostChip]),
    mapName,
    h('p.sh-lobby__rules', null, [terms, extra]),
    brief,
  ]);
  const roomRow = h('div.sh-lobby__room', null, [h('span.sh-lobby__codelabel', { text: 'Room code' }), code, copyBtn, specBtn]);
  const voiceScopeBtn = h('button.sh-lobby__voicebtn', {
    type: 'button',
    data: { sound: 'toggle' },
    onclick: () => {
      const cur = ctx.game?.getVoiceScope?.() === 'room' ? 'room' : 'team';
      ctx.game?.setVoiceScope?.(cur === 'room' ? 'team' : 'room');
      paintVoice();
    },
  });
  const micBtn = h('button.sh-lobby__voicebtn.sh-lobby__micbtn', {
    type: 'button',
    data: { sound: 'toggle' },
    onclick: () => {
      const on = ctx.settings.get('voice') === true;
      ctx.settings.set('voice', !on);
      if (!on) ctx.settings.set('voiceOpenMic', true);
      paintVoice();
    },
  });
  takeFocusOnHover(voiceScopeBtn);
  takeFocusOnHover(micBtn);
  const voiceRow = h('div.sh-lobby__voice', null, [
    h('span.sh-lobby__codelabel', { text: 'Voice' }),
    voiceScopeBtn,
    micBtn,
  ]);
  // The host-pasted external voice link (CONTRACT 4.2): private rooms only, never on a framed
  // portal page. The host edits it in place; everyone else gets a new-tab join and a copy. No
  // link set means no row at all for a guest, so an empty link changes nothing.
  const voiceLinkField = textField({
    cls: 'sh-lobby__voicelinkfield',
    maxLength: 512,
    placeholder: 'Voice link (optional)',
    label: 'Voice link (optional)',
    onEnter: (value) => submitVoiceLink(value),
    onCommit: (value) => submitVoiceLink(value),
  });
  const voiceJoin = h('a.sh-lobby__voicebtn.sh-lobby__voicejoin', { target: '_blank', rel: 'noopener noreferrer', tabindex: 0, text: 'Join voice call' });
  const voiceCopyLabel = h('span', { text: 'Copy voice link' });
  const voiceCopy = h('button.sh-lobby__voicebtn.sh-lobby__voicecopy', { type: 'button', data: { sound: 'confirm' }, onclick: () => copyVoiceLink() }, [voiceCopyLabel]);
  takeFocusOnHover(voiceCopy);
  const voiceLinkRow = h('div.sh-lobby__voicelink', null, [voiceLinkField, voiceJoin, voiceCopy]);
  let voiceCopiedTimer = null;
  /** The host's pasted link goes out as a settings patch (Enter in the field, or leaving it). */
  function submitVoiceLink(value) {
    const link = typeof value === 'string' ? value.trim() : '';
    const current = ctx.game?.getRoom?.()?.settings?.voiceLink || '';
    if (link === shownValue('voiceLink', current)) return;
    patch({ voiceLink: link });
  }
  function copyVoiceLink() {
    const link = ctx.game?.getRoom?.()?.settings?.voiceLink || '';
    if (!link) return;
    const done = () => {
      setText(voiceCopyLabel, 'Link copied');
      clearTimeout(voiceCopiedTimer);
      voiceCopiedTimer = setTimeout(() => setText(voiceCopyLabel, 'Copy voice link'), 1800);
    };
    const manual = () => shell.toast(`Voice link: ${link}`, 'info', 12000);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link).then(done, manual);
    else manual();
  }
  /** The last voice state (EV.VOICE_STATE, the one the HUD's mic dot reads), kept for repaints. */
  let voiceState = null;
  function paintVoice(v) {
    if (v) voiceState = v;
    const st = voiceState;
    const isPrivate = ctx.game?.getRoom?.()?.settings?.isPublic === false;
    const scope = st?.scope || ctx.game?.getVoiceScope?.() || 'team';
    // The setting is what the player asked for; the voice module says whether the mic opened.
    const want = ctx.settings.get('voice') === true;
    const blocked = want && !!st?.error;
    const micOn = want && !blocked && st?.enabled !== false;
    const live = st ? !!st.micLive : micOn;
    voiceScopeBtn.hidden = !isPrivate;
    setText(voiceScopeBtn, scope === 'room' ? 'Room voice' : 'Team voice');
    setClass(voiceScopeBtn, 'is-on', scope === 'room');
    // Asked for but refused, or asked for and not open yet: never "OFF" while the setting is on.
    setText(micBtn, !want ? 'Mic: OFF' : blocked ? 'Mic: Unavailable' : st?.tooMany ? 'Too many speakers' : !micOn ? 'Mic: OFF' : live ? 'Mic: ON' : 'Mic: PTT');
    setClass(micBtn, 'is-on', micOn);
    micBtn.title = blocked ? st.error : '';
    // The external voice link row: the host's field, or a guest's join + copy. Private rooms
    // only (the same predicate as the scope button above), and hidden entirely on a framed
    // portal page, where voice is off and no link leaves the platform.
    const link = typeof ctx.game?.getRoom?.()?.settings?.voiceLink === 'string' ? ctx.game.getRoom().settings.voiceLink : '';
    const framed = ctx.portal?.framed === true;
    const isHostRoom = ctx.game?.isHost?.() === true;
    const showField = isPrivate && !framed && isHostRoom;
    voiceLinkField.hidden = !showField;
    if (showField && document.activeElement !== voiceLinkField) voiceLinkField.value = shownValue('voiceLink', link);
    const showJoin = isPrivate && !framed && !isHostRoom && link.startsWith('https://');
    voiceJoin.hidden = !showJoin;
    if (showJoin && voiceJoin.href !== link) voiceJoin.href = link;
    voiceCopy.hidden = !showJoin;
    voiceLinkRow.hidden = !showField && !showJoin;
  }

  // ------------------------------------------------------------- the menu ---
  const start = item('Start match', () => emit(EV.UI_START_MATCH, {}), { cls: 'sh-lobby__start', sound: 'confirm' }).el;
  // Not the host: READY in START's place (a toggle; the host sees how many are ready).
  const ready = item('Ready up', () => emit(EV.UI_SET_READY, { ready: !meReady }), { cls: 'sh-lobby__readybtn', sound: 'toggle', value: true });
  const readyBtn = ready.el;
  let meReady = false;
  // The room opens with the focus on its action, so an Enter held on Home's Private room through
  // the round trip would auto-repeat into START and begin an empty match: on these two a key
  // counts only as a fresh press (a repeat is swallowed, Space too, on its keyup). A pad's A clicks
  // on its press edge only (core/input.js), so it never repeats.
  let swallowSpace = false;
  for (const b of [start, readyBtn]) {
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
  // The room's readiness, under its action: the line, a tick a seat, the count.
  const statusLine = h('div.sh-lobby__status');
  const seats = h('span.sh-lobby__seats', { 'aria-hidden': 'true' });
  const readyCount = h('span.sh-lobby__readysub.sh-num');
  const readyBlock = h('div.sh-lobby__ready', null, [statusLine, h('div.sh-lobby__readyrow', null, [seats, readyCount])]);
  // While the room plays a match this player is not in: what it is waiting for, in place of START.
  const endingTitle = h('div.sh-lobby__endingtitle', { text: 'Match in progress' });
  const endingNote = h('p.sh-lobby__endingnote', { text: ENDING_NOTE });
  const ending = h('div.sh-lobby__ending', null, [endingTitle, endingNote]);
  const setupBtn = item('Match setup', () => openSetup(), { cls: 'sh-lobby__setupbtn' }).el;
  const kit = item('Loadout', () => shell.openPanel('loadout'), { cls: 'sh-lobby__kit', value: true, title: 'Change your loadout' });
  const quiet = (label, onClick, sound = 'click') => item(label, onClick, { cls: 'sh-lobby__item--quiet', sound }).el;
  // LEAVE ROOM asks once, in the line (v4): "Leave the room?" LEAVE / STAY.
  const leave = quiet('Leave room', () => leaveAsk.ask(), 'click');
  leave.classList.add('sh-lobby__leave');
  const leaveAsk = createLeaveConfirm({ trigger: leave, question: LEAVE_ROOM_ASK, cls: 'sh-lobby__confirm', onLeave: () => emit(EV.UI_LEAVE_ROOM, {}) });
  const menu = h('nav.sh-lobby__menu', { 'aria-label': 'Room' }, [
    start,
    readyBtn,
    readyBlock,
    ending,
    setupBtn,
    kit.el,
    h('hr.sh-lobby__rule'),
    quiet('Settings', () => shell.openPanel('settings')),
    quiet('Controls', () => shell.openPanel('controls')),
    leave,
    leaveAsk.el,
  ]);

  // -------------------------------------------------------- match setup ---
  // The host's settings, opened in place of the menu: a label and its value a row.
  const rows = {
    mapId: settingRow('mapId', 'Map', (v) => patch({ mapId: v })),
    scoreLimit: settingRow('scoreLimit', 'Score limit', (v) => patch({ scoreLimit: v })),
    rounds: settingRow('rounds', 'Rounds', (v) => patch({ rounds: v })),
    timeLimit: settingRow('timeLimit', 'Time limit', (v) => patch({ timeLimit: v })),
    botCount: settingRow('botCount', 'Bots', (v) => patch({ botCount: v })),
    botDifficulty: settingRow('botDifficulty', 'Bot skill', (v) => patch({ botDifficulty: v })),
    isPublic: settingRow('isPublic', 'Visibility', (v) => patch({ isPublic: v })),
  };
  rows.rounds.setOptions(DEMOLITION_ROUNDS.map((n) => ({ value: n, label: String(n) })), DEFAULT_DEMOLITION_ROUNDS);
  rows.timeLimit.setOptions(TIME_LIMITS.map((n) => ({ value: n, label: `${n} min` })), 10);
  rows.botCount.setOptions(Array.from({ length: MAX_BOTS + 1 }, (_, n) => ({ value: n, label: String(n) })), 0);
  rows.botDifficulty.setOptions(BOT_DIFFICULTIES.map((d) => ({ value: d, label: SKILL_LABEL[d] || d })), 'regular');
  rows.isPublic.setOptions([{ value: false, label: 'Private' }, { value: true, label: 'Public' }], false);
  const done = item('Done', () => closeSetup(), { cls: 'sh-lobby__item--quiet.sh-lobby__done', sound: 'back' }).el;
  const setup = h('nav.sh-lobby__setup', { 'aria-label': 'Match setup' }, [...Object.values(rows).map((r) => r.el), h('hr.sh-lobby__rule'), done]);
  let setupOpen = false;
  function openSetup() {
    if (setupOpen || !ctx.game?.isHost?.()) return;
    setupOpen = true;
    setClass(column, 'is-setup', true);
    paintHints();
    focusEl([...Object.values(rows).map((r) => r.el), done].find((b) => !b.classList.contains('is-hidden')));
  }
  /** @param {boolean} [refocus] give the focus back to MATCH SETUP (or the room's action) */
  function closeSetup(refocus = true) {
    if (!setupOpen) return;
    setupOpen = false;
    setClass(column, 'is-setup', false);
    paintHints();
    if (refocus) focusEl(!setupBtn.classList.contains('is-hidden') ? setupBtn : primary());
  }
  let mapSig = '';
  let scoreMode = '';
  function syncSetup(room) {
    const s = room.settings;
    const maps = ctx.game.getSelectableMaps?.() || [];
    const options = maps.some((m) => m.id === s.mapId) ? maps : [...maps, { id: s.mapId, name: getMapMeta(s.mapId)?.name || s.mapId }];
    const sig = options.map((m) => m.id).join(',');
    if (sig !== mapSig) {
      mapSig = sig;
      rows.mapId.setOptions(options.map((m) => ({ value: m.id, label: m.name })), shownValue('mapId', s.mapId));
    } else rows.mapId.set(shownValue('mapId', s.mapId));
    const mode = shownValue('mode', s.mode);
    // The strip follows the room: the host's own press (held) or the server's echo of it.
    modeChooser.setValue(mode);
    // The limit counts what the mode's score counts: the kills (Classic, Deathmatch), the points
    // (Stronghold). Demolition (6.10) counts the rounds won, and the rounds are the room's own
    // setting: the limit is derived from them, so it is not a row of its own.
    rows.scoreLimit.setLabel(scoreUnit(mode) === 'points' ? 'Points to win' : 'Kills to win');
    rows.rounds.setLabel('Rounds');
    if (scoreMode !== mode) {
      scoreMode = mode;
      rows.scoreLimit.setOptions((SCORE_LIMITS[mode] || []).map((n) => ({ value: n, label: String(n) })), shownValue('scoreLimit', s.scoreLimit));
    } else rows.scoreLimit.set(shownValue('scoreLimit', s.scoreLimit));
    rows.rounds.set(shownValue('rounds', s.rounds));
    rows.timeLimit.set(shownValue('timeLimit', s.timeLimit));
    rows.botCount.set(shownValue('botCount', s.botCount));
    rows.botDifficulty.set(shownValue('botDifficulty', s.botDifficulty));
    rows.isPublic.set(shownValue('isPublic', s.isPublic));
    // A public room has no BACK TO ROOM: its kind stays while anyone is still on the results (4.2).
    const locked = room.players.some((p) => !p.isBot && p.onSummary);
    rows.isPublic.el.disabled = locked;
    rows.isPublic.el.title = locked ? 'Visibility can change once everyone is back from the results.' : '';
    // Graveyard fixes its map, limit, clock, privacy and bot roster (6.12): offering those rows
    // would only earn a refusal or a reset to the fixed value.
    const zombies = mode === 'zombies';
    // Demolition's rows are its own: the rounds it is played over, not the limit they decide.
    setClass(rows.scoreLimit.el, 'is-hidden', isRoundMode(mode) || zombies);
    setClass(rows.rounds.el, 'is-hidden', !isRoundMode(mode));
    setClass(rows.mapId.el, 'is-hidden', zombies);
    setClass(rows.timeLimit.el, 'is-hidden', zombies);
    setClass(rows.isPublic.el, 'is-hidden', zombies);
    setClass(rows.botCount.el, 'is-hidden', zombies);
    setClass(rows.botDifficulty.el, 'is-hidden', zombies);
  }

  const column = h('section.sh-lobby__col.sh-block', { style: '--sh-i: 0', 'aria-label': 'Room', data: { nav: 'v' } }, [head, modeBlock, roomRow, voiceRow, voiceLinkRow, menu, setup]);

  function paintKit() {
    const l = sanitizeLoadout(ctx.game?.getLoadout?.() || ctx.settings.get('loadout'));
    const profile = ctx.game?.getProfile?.();
    const camo = (profile && profile.equipped && profile.equipped.camo) || 'stock';
    setText(kit.value, [WEAPONS[l.primary]?.name, WEAPONS[l.secondary]?.name, EQUIPMENT[l.tactical]?.name, UNLOCK_BY_ID[camo]?.name || 'Stock'].filter(Boolean).join(' · '));
  }

  // ---------------------------------------------------------------- chat ---
  const chatEmpty = h('div.sh-chat__line.sh-chat__line--system.sh-chat__empty', { text: 'Everyone in the room reads what you type here.' });
  const chatLog = h('div.sh-chat__log', { role: 'log', 'aria-live': 'polite', 'aria-label': 'Chat messages' }, [chatEmpty]);
  /** @returns {boolean} a line went out */
  const send = () => {
    const text = sanitizeChat(chatField.value);
    if (!text) return false;
    emit(EV.UI_CHAT_SEND, { text, team: false });
    chatField.value = '';
    return true;
  };
  // A line sent says confirm, as the match's chat does (polish 4).
  const chatField = textField({ cls: 'sh-chat__field', maxLength: CHAT_MAX, placeholder: 'Message the room', label: 'Chat message', onEnter: () => send() && shell.sound?.('confirm') });
  // The send button (a finger or the pad presses it; Enter in the field also sends); it is the stop
  // Down leaves the field for, so the d-pad leaves the field both ways. It says what it does, not a
  // key that does not exist where a finger drives (CRITIQUE 1.11).
  const sendBtn = h('button.sh-chat__send', { type: 'button', title: 'Send message', 'aria-label': 'Send message', onclick: () => (sendBtn.dataset.sound = send() ? 'confirm' : 'click'), text: 'Send' });
  const chat = h('section.sh-lobby__chat', { 'aria-label': 'Room chat' }, [chatLog, h('div.sh-chat__entry', null, [chatField, sendBtn])]);
  /** A portal page whose chat is off (CrazyGames' disableChat, 9.14) shows no room chat. */
  function paintChat() {
    const off = ctx.portal?.chatEnabled?.() === false;
    if (chat.hidden !== off) chat.hidden = off;
  }
  function addChat(p) {
    chatEmpty.remove();
    const stick = chatLog.scrollTop + chatLog.clientHeight >= chatLog.scrollHeight - 8;
    const line =
      p.relation === 'system'
        ? h('div.sh-chat__line.sh-chat__line--system', { text: p.text })
        : h(`div.sh-chat__line.sh-chat__line--${p.relation === 'self' ? 'self' : p.relation === 'hostile' ? 'hostile' : 'friendly'}`, null, [h('span.sh-chat__name', { text: p.name }), h('span.sh-chat__text', { text: p.text })]);
    line.classList.add('is-new');
    chatLog.append(line);
    while (chatLog.childElementCount > CHAT_KEEP) chatLog.firstElementChild.remove();
    if (stick) chatLog.scrollTop = chatLog.scrollHeight;
  }
  // The teams and the chat are one Up / Down walk: Down from the last team row reaches the field.
  const side = h('div.sh-lobby__side.sh-block', { style: '--sh-i: 2', data: { nav: 'v' } }, [roster.el, chat]);

  // ---------------------------------------------------------------- foot ---
  const hintsRest = h('div.sh-hints.sh-lobby__hints', null, [hint('Enter', 'Select'), hint('Tab', 'Next')]);
  const hintsSetup = h('div.sh-hints.sh-lobby__hints.is-hidden', null, [hint('Enter', 'Select'), hint('Esc', 'Back')]);
  const foot = h('footer.sh-lobby__foot.sh-block', { style: '--sh-i: 3' }, [hintsRest, hintsSetup]);
  function paintHints() {
    setClass(hintsRest, 'is-hidden', setupOpen);
    setClass(hintsSetup, 'is-hidden', !setupOpen);
  }

  /** The room's main action as it stands: START or READY, else Loadout. */
  function primary() {
    for (const b of [start, readyBtn]) if (!b.classList.contains('is-hidden') && !b.disabled) return b;
    return kit.el;
  }

  let seatKey = '';
  function render() {
    const room = ctx.game?.getRoom?.();
    if (!room) return;
    const had = document.activeElement;
    const you = ctx.game.getLocalId();
    const host = !!ctx.game.isHost();
    // A match this client is not in yet (its matchStart is on the way).
    const isEnding = room.phase === 'match' && !ctx.game.getMatch();
    const s = room.settings;
    setText(code, room.code);
    setText(kind, s.isPublic ? 'Public room' : 'Private room');
    const hostName = ctx.game.getPlayerName(room.hostId) || 'the host';
    setText(hostChip, host ? 'You are the host' : `Host: ${hostName}`);
    setClass(hostChip, 'is-you', host);
    setText(mapName, getMapMeta(s.mapId)?.name || s.mapId);
    setText(terms, [modeName(s.mode), goalLine(s.mode, s.scoreLimit), `${s.timeLimit} min`].join(' · '));
    const skill = SKILL_LABEL[s.botDifficulty] || s.botDifficulty;
    // While the match's nav grid warms up its bots hold at spawn: the bots line says so (critic 3.5).
    setText(extra, [s.botCount > 0 ? `${plural(s.botCount, 'bot', 'bots')} · ${skill}` : 'No bots', s.isPublic ? 'Public' : 'Private', ...(room.botsJoining ? ['Bots joining…'] : [])].join(' · '));
    setText(brief, modeBrief(s.mode));
    art.set(s.mapId);
    living.set(flyoverFor(s.mapId));
    roster.render(room, { you, host, canSwitch: !isEnding });
    syncSetup(room);
    paintVoice();
    const watching = room.players.filter((p) => p.spectator).length;
    const humans = room.players.filter((p) => !p.isBot && !p.spectator).length;
    const bots = room.players.filter((p) => p.isBot).length;
    // Players still on the results of the last match are not back yet: they are not asked for READY.
    const back = room.players.filter((p) => !p.onSummary);
    const away = room.players.length - back.length;
    const summary = readySummary(back, room.hostId);
    const others = back.filter((p) => !p.isBot && !p.spectator && p.id !== room.hostId);
    const allReady = others.length > 0 && others.every((p) => p.ready);
    const awayNote = away > 0 ? ` · ${away} on results` : '';
    meReady = !!room.players.find((p) => p.id === you)?.ready;
    setText(
      statusLine,
      isEnding
        ? 'Joining the match'
        : host
          ? `${allReady ? 'Everyone is ready' : summary || 'Ready when you are'}${awayNote}`
          : meReady
            ? `Ready, waiting for ${hostName}`
            : `Waiting for ${hostName} to start`,
    );
    setText(readyCount, `${plural(humans, 'player', 'players')} and ${plural(bots, 'bot', 'bots')}${watching > 0 ? ` · ${plural(watching, 'watching', 'watching')}` : ''} · ${humans + bots} of ${room.maxPlayers}`);
    // A tick a seat: the ready players and the host bright, bots dim, the rest open.
    const key = room.players.filter((p) => !p.spectator).map((p) => (p.isBot ? 'b' : p.ready || p.id === room.hostId ? 'r' : 'w')).join('').padEnd(room.maxPlayers, 'o');
    if (key !== seatKey) {
      seatKey = key;
      seats.replaceChildren(...[...key].map((k) => h(`i.sh-lobby__seat.is-${k === 'r' ? 'ready' : k === 'b' ? 'bot' : k === 'w' ? 'waiting' : 'open'}`)));
    }
    // While the room plays a match this client is not in yet, the column says so in place of START.
    setClass(ending, 'is-hidden', !isEnding);
    setClass(readyBlock, 'is-hidden', isEnding);
    setClass(start, 'is-hidden', !host || isEnding);
    start.disabled = !host || isEnding;
    setClass(readyBtn, 'is-hidden', host || isEnding);
    setClass(setupBtn, 'is-hidden', !host || isEnding);
    // The mode's plates are the host's: a player who cannot change the mode does not see them.
    setClass(modeBlock, 'is-hidden', !host || isEnding);
    setClass(readyBtn, 'is-ready', meReady);
    setText(ready.text, meReady ? 'Ready' : 'Ready up');
    setText(ready.value, meReady ? 'You are ready' : 'Not ready');
    setClass(column, 'is-ending', isEnding);
    // The room opens on its main action: the first arrow press or Tab lands there, never LEAVE ROOM.
    const main = primary();
    for (const b of [start, readyBtn, kit.el]) {
      if (b === main) b.dataset.navFirst = '';
      else delete b.dataset.navFirst;
    }
    // The setup is the host's, and only while the room is in its lobby.
    if (setupOpen && (!host || isEnding)) closeSetup(false);
    // The control under the focus went (START for READY on a host change, a setting row with its
    // setup): the room's main action takes it.
    if (had && column.contains(had) && (had.disabled || hidden(had) || (!setupOpen && setup.contains(had)))) focusEl(main);
  }

  const el = h('div.sh-screen.sh-lobby', null, [h('div.sh-lobby__backdrop', { 'aria-hidden': 'true' }, [art.el, flyover, h('div.sh-lobby__shade')]), column, side, foot]);

  /** Where a step over to a list lands: its first control that is not a remove (×), so a pad's
   * Right then A never removes a player by habit. */
  const landing = (list) => list.find((b) => !b.classList.contains('sh-roster__kick')) || list[0] || null;
  /** The controls of each team's list (Left / Right between them). */
  const teamStops = () => [...roster.el.querySelectorAll('.sh-roster__group')].map((g) => focusables(g));
  let lastInColumn = null;
  column.addEventListener('focusin', (e) => {
    if (e.target?.tagName === 'BUTTON') lastInColumn = e.target;
  });
  const backToColumn = () => (lastInColumn && column.contains(lastInColumn) && !lastInColumn.disabled && !hidden(lastInColumn) ? lastInColumn : primary());

  // Right from the column goes over to the teams (the chat field when no team row can take the
  // focus), Right / Left step between the teams, and Left from the first team comes back to the
  // column. keys.js leaves Left / Right alone here (no row of its own); a setting row and a text
  // field keep them.
  el.addEventListener('keydown', (e) => {
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target;
    if (!target || typeof target.closest !== 'function' || target.tagName === 'INPUT' || target.closest('.sh-set')) return;
    const right = e.key === 'ArrowRight';
    let next = null;
    if (column.contains(target)) {
      if (right) next = landing(focusables(side));
    } else if (side.contains(target)) {
      const groups = teamStops().filter((list) => list.length > 0);
      const at = groups.findIndex((list) => list.includes(target));
      if (at < 0) next = right ? null : backToColumn();
      else if (right) next = groups[at + 1] ? landing(groups[at + 1]) : null;
      else next = at > 0 ? landing(groups[at - 1]) : backToColumn();
    }
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    focusEl(next);
    shell.sound('hover');
  });

  const offs = [
    // Settings, Controls, Profile or Loadout over the room: its flyover pauses under them.
    ctx.events.on(EV.UI_PANEL_CHANGED, (p) => living.setCovered(coversFlyover(p?.panel))),
    ctx.events.on(EV.ROOM_STATE, render),
    ctx.events.on(EV.ROOM_JOINED, render),
    ctx.events.on(EV.HOST_CHANGED, render),
    ctx.events.on(EV.NET_ERROR, () => {
      // The server refused something: show its truth again.
      held.clear();
      render();
    }),
    ctx.events.on(EV.LOADOUT_CHANGED, paintKit),
    ctx.events.on(EV.PROFILE, paintKit),
    ctx.events.on(EV.VOICE_STATE, (v) => paintVoice(v)),
    ctx.events.on(EV.SETTINGS_CHANGED, (p) => { if (p?.key === 'voice' || p?.key === 'voiceOpenMic') paintVoice(); }),
    ctx.events.on(EV.CHAT, addChat),
    ctx.events.on(EV.ROOM_LEFT, () => chatLog.replaceChildren(chatEmpty)),
  ];
  const offPortal = ctx.portal?.onSettingsChange?.(paintChat);
  if (typeof offPortal === 'function') offs.push(offPortal);

  return {
    el,
    show() {
      living.setCovered(coversFlyover(shell.getPanel?.()));
      living.setActive(true);
      roster.reset();
      held.clear();
      seatKey = '';
      setupOpen = false;
      setClass(column, 'is-setup', false);
      paintHints();
      render();
      paintKit();
      paintChat();
      // The screen comes back into the page: its lines stand, none fades in again.
      for (const l of chatLog.querySelectorAll('.is-new')) l.classList.remove('is-new');
      chatLog.scrollTop = chatLog.scrollHeight;
      // The room opens on its action, unless a panel is still open over it (Profile from the end
      // screen): Enter there must never press START behind the panel.
      if (!shell.getPanel?.()) focusEl(primary());
    },
    hide() {
      living.setActive(false);
      clearTimeout(copiedTimer);
      clearTimeout(voiceCopiedTimer);
      setText(voiceCopyLabel, 'Copy voice link');
      setText(copyLabel, 'Copy invite link');
    setText(specLabel, 'Copy spectator link');
    },
    /**
     * Esc (a pad's B): closes the host's match setup; from the chat field or the teams it comes
     * back to the column. Nothing else: Esc never leaves the room.
     */
    onEscape() {
      const at = document.activeElement;
      // LEAVE ROOM asking: Esc (pad B) is STAY.
      if (leaveAsk.isOpen()) {
        leaveAsk.close(true);
        shell.sound?.('back');
        return true;
      }
      if (setupOpen) {
        closeSetup(true);
        shell.sound?.('back');
        return true;
      }
      if (at && side.contains(at)) {
        focusEl(backToColumn());
        return true;
      }
      return false;
    },
    dispose() {
      for (const off of offs) off();
      living.dispose();
    },
  };
}
