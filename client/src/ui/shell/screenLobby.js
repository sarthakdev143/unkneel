// Lobby (CONTRACT 9.12), cinematic: the map's key art fills the screen. Top left the room code
// and the mode in thin large type over the match's terms; under them the match setup as a column
// of setting rows (editable by the host, read-only for everyone else) and the player's loadout;
// on the right the teams as thin rows with invite places; START (or READY) bottom right; the
// way out, the panels and a quiet chat strip bottom left. No panels: type on shaded art.

import './lobby.css';
import { EV } from '../../../../shared/events.js';
import { MODE_IDS, SCORE_LIMITS, TIME_LIMITS, MAX_BOTS, BOT_DIFFICULTIES, CHAT_MAX } from '../../../../shared/constants.js';
import { inviteUrl, sanitizeChat } from '../../../../shared/protocol.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, icon, setText, setClass } from './dom.js';
import { button, textField, segmented, stepper, select } from './controls.js';
import { kicker, hint } from './frame.js';
import { createRoster } from './lobbyRoster.js';
import { keyArtUrl } from './keyart.js';
import { createLivingPlate, PLATE_LOOPS } from './livingPlate.js';
import { modeName, modeBrief, matchTerms, plural, inviteTarget, isLoopbackHost, readySummary } from './model.js';
import { INVITE_NOTES } from './copy.js';

const MODE_SHORT = { tdm: 'Team Deathmatch', ffa: 'Free-For-All', gungame: 'Gun Game', killconfirmed: 'Kill Confirmed' };
const CHAT_KEEP = 80;
const HOLD_MS = 1500;
// The public folder sits at the app's base, wherever the page itself is (the dev viewer lives
// under /dev/). Outside Vite (Node tests) there is no base and the path stays relative.
const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';
/** The lobby's key-art plate (client/public). */
const LOBBY_PLATE = 'art/lobby.webp';

/** A setting row: the label, a dotted leader, the control on the right. */
function field(label, control) {
  return h('div.sh-field', null, [h('span.sh-field__label', { text: label }), h('span.sh-field__leader', { 'aria-hidden': 'true' }), h('div.sh-field__control', null, [control])]);
}

export function createLobbyScreen(ctx, shell) {
  const emit = (name, payload) => ctx.events.emit(name, payload);
  // A host edit is shown at once and holds until the server echoes it: a
  // roomState that was already on its way must not roll the control back under
  // the host's hand (two quick presses on the bot stepper would count as one).
  /** @type {Map<string, {value: any, until: number}>} */
  const held = new Map();
  const patch = (settings) => {
    const until = performance.now() + HOLD_MS;
    for (const key of Object.keys(settings)) held.set(key, { value: settings[key], until });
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
  const roster = createRoster(ctx, { onInvite: copyInvite });
  let copiedTimer = null;

  // -------------------------------------------------------------- header ---
  const code = h('span.sh-lobby__code', { 'aria-label': 'Room code' });
  const visibility = h('span.sh-lobby__vis');
  const copyLabel = h('span', { text: 'Copy invite link' });
  const copyBtn = h('button.sh-lobby__copy', { type: 'button', data: { sound: 'confirm' }, onclick: copyInvite }, [icon('link'), copyLabel]);
  const modeTitle = h('h1.sh-lobby__mode');
  const terms = h('div.sh-lobby__terms');
  const brief = h('p.sh-lobby__brief');
  // The lobby plate behind the room, alive: its loop fades in over the still (livingPlate.js).
  // The chosen map shows as the thumbnail in the map row.
  const plate = h('div.sh-lobby__plate');
  if (typeof Image === 'function') {
    const still = new Image();
    still.decoding = 'async';
    still.onload = () => {
      plate.style.backgroundImage = `url("${still.src}")`;
      plate.classList.add('is-ready');
    };
    still.src = BASE + LOBBY_PLATE;
  }
  const living = createLivingPlate(plate);
  living.set(PLATE_LOOPS[LOBBY_PLATE]);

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

  function copyInvite() {
    const room = ctx.game?.getRoom?.();
    if (!room) return;
    const target = inviteTarget(location.origin, location.hostname, lanLinks);
    const url = ctx.portal?.inviteLink?.(room.code) || inviteUrl(target.origin, room.code, ctx.portal?.name);
    const wide = target.reach === 'anyone';
    const done = () => {
      setText(copyLabel, 'Link copied');
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setText(copyLabel, 'Copy invite link'), 1800);
      shell.toast(INVITE_NOTES[target.reach], target.reach === 'machine' ? 'warn' : 'info', wide ? undefined : 10000);
    };
    const manual = () => shell.toast(`Share this link: ${url}${wide ? '' : ` (${INVITE_NOTES[target.reach]})`}`, 'info', 12000);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, manual);
    else manual();
  }

  // --------------------------------------------------------------- setup ---
  const setupTag = h('span.sh-lobby__hosttag');
  const controls = {
    mapId: select({ label: 'Map', options: [], value: '', onChange: (v) => patch({ mapId: v }) }),
    // Every mode the game has, from the shared list: a new mode needs no change here.
    mode: select({ label: 'Mode', options: MODE_IDS.map((id) => ({ value: id, label: MODE_SHORT[id] || modeName(id) })), value: 'tdm', onChange: (v) => patch({ mode: v }) }),
    scoreLimit: segmented({ label: 'Score limit', options: [], value: 0, onChange: (v) => patch({ scoreLimit: v }) }),
    timeLimit: segmented({ label: 'Time limit', options: TIME_LIMITS.map((n) => ({ value: n, label: `${n} min` })), value: 10, onChange: (v) => patch({ timeLimit: v }) }),
    botCount: stepper({ label: 'Bots', min: 0, max: MAX_BOTS, value: 0, onChange: (v) => patch({ botCount: v }) }),
    botDifficulty: segmented({ label: 'Bot skill', options: BOT_DIFFICULTIES.map((d) => ({ value: d, label: d })), value: 'regular', onChange: (v) => patch({ botDifficulty: v }) }),
    isPublic: segmented({ label: 'Visibility', options: [{ value: false, label: 'Private' }, { value: true, label: 'Public' }], value: false, onChange: (v) => patch({ isPublic: v }) }),
  };
  const scoreField = field('Score limit', controls.scoreLimit.el);
  // The player's own kit, as one more row: what they carry, and the way to change it.
  const kitValue = h('span.sh-lobby__kitvalue');
  const kitCamo = h('span.sh-lobby__kitcamo');
  const kitRow = h('button.sh-field.sh-lobby__kit', { type: 'button', data: { sound: 'confirm' }, onclick: () => shell.openPanel('loadout'), title: 'Change your loadout' }, [
    h('span.sh-field__label', { text: 'Loadout' }),
    h('span.sh-field__leader', { 'aria-hidden': 'true' }),
    h('span.sh-field__control', null, [kitValue, kitCamo, icon('chevron', 'sh-lobby__kitchev')]),
  ]);
  const fields = h('div.sh-lobby__fields', { data: { nav: 'v' } }, [
    field('Map', controls.mapId.el),
    field('Mode', controls.mode.el),
    // The mode in a sentence, under its control: for everyone, at every height (UI review §2).
    brief,
    scoreField,
    field('Time limit', controls.timeLimit.el),
    field('Bots', controls.botCount.el),
    field('Bot skill', controls.botDifficulty.el),
    field('Visibility', controls.isPublic.el),
    kitRow,
  ]);
  const endingTitle = h('div.sh-lobby__endingtitle', { text: 'Match ending' });
  const endingNote = h('p.sh-lobby__endingnote', { text: 'The last match is wrapping up. This lobby opens for everyone as soon as it does.' });
  const ending = h('div.sh-lobby__ending', null, [endingTitle, endingNote, h('div.sh-lobby__endingbar', null, [h('span')])]);
  const setup = h('section.sh-lobby__setup.sh-block', { style: '--sh-i: 1', 'aria-label': 'Match setup' }, [
    h('header.sh-lobby__setuphead', null, [kicker('Match settings'), setupTag]),
    fields,
    ending,
  ]);
  let mapSig = '';
  let scoreMode = '';

  function syncSetup(room, host, isEnding) {
    const s = room.settings;
    const maps = ctx.game.getSelectableMaps?.() || [];
    const options = maps.some((m) => m.id === s.mapId) ? maps : [...maps, { id: s.mapId, name: getMapMeta(s.mapId)?.name || s.mapId, blurb: getMapMeta(s.mapId)?.blurb || '' }];
    const sig = options.map((m) => m.id).join(',');
    if (sig !== mapSig) {
      mapSig = sig;
      controls.mapId.setOptions(options.map((m) => ({ value: m.id, label: m.name, hint: m.blurb || '', thumb: keyArtUrl(m.id) ? BASE + keyArtUrl(m.id) : '' })), s.mapId);
    } else controls.mapId.set(shownValue('mapId', s.mapId));
    const mode = shownValue('mode', s.mode);
    if (scoreMode !== mode) {
      scoreMode = mode;
      controls.scoreLimit.setOptions((SCORE_LIMITS[mode] || []).map((n) => ({ value: n, label: String(n) })), shownValue('scoreLimit', s.scoreLimit));
    } else controls.scoreLimit.set(shownValue('scoreLimit', s.scoreLimit));
    controls.mode.set(mode);
    controls.timeLimit.set(shownValue('timeLimit', s.timeLimit));
    controls.botCount.set(shownValue('botCount', s.botCount));
    controls.botDifficulty.set(shownValue('botDifficulty', s.botDifficulty));
    controls.isPublic.set(shownValue('isPublic', s.isPublic));
    setClass(scoreField, 'is-hidden', s.mode === 'gungame');
    for (const key of Object.keys(controls)) controls[key].setDisabled(!host);
    setText(setupTag, host ? 'You are host' : 'Set by the host');
    setClass(setup, 'is-readonly', !host);
    setClass(setup, 'is-ending', isEnding);
  }

  function paintKit() {
    const l = ctx.game?.getLoadout?.() || ctx.settings.get('loadout');
    const primary = WEAPONS[l.primary]?.name || '';
    const secondary = WEAPONS[l.secondary]?.name || '';
    const tactical = EQUIPMENT[l.tactical]?.name || '';
    setText(kitValue, [primary, secondary, tactical].filter(Boolean).join(' · '));
    const profile = ctx.game?.getProfile?.();
    const camo = profile && profile.kind === 'account' ? profile.equipped?.camo : 'stock';
    setText(kitCamo, UNLOCK_BY_ID[camo]?.name || 'Stock');
  }

  // ---------------------------------------------------------------- chat ---
  // A quiet strip: the last lines over a hairline to write on.
  const chatEmpty = h('p.sh-chat__empty', { text: 'Everyone in the room reads what you type here.' });
  const chatLog = h('div.sh-chat__log', { role: 'log', 'aria-live': 'polite', tabindex: 0, 'aria-label': 'Chat messages' }, [chatEmpty]);
  const send = () => {
    const text = sanitizeChat(chatField.value);
    if (!text) return;
    emit(EV.UI_CHAT_SEND, { text, team: false });
    chatField.value = '';
  };
  const chatField = textField({ maxLength: CHAT_MAX, placeholder: 'Message the room', label: 'Chat message', onEnter: send });
  const chat = h('section.sh-lobby__chat.sh-block', { style: '--sh-i: 3', 'aria-label': 'Room chat' }, [
    chatLog,
    h('div.sh-chat__entry', null, [h('span.sh-chat__say', { text: 'Say', 'aria-hidden': 'true' }), chatField, button('', { variant: 'ghost', icon: 'send', title: 'Send message', onClick: send })]),
  ]);
  function addChat(p) {
    chatEmpty.remove();
    const stick = chatLog.scrollTop + chatLog.clientHeight >= chatLog.scrollHeight - 8;
    const line =
      p.relation === 'system'
        ? h('div.sh-chat__line.sh-chat__line--system', { text: p.text })
        : h(`div.sh-chat__line.sh-chat__line--${p.relation === 'self' ? 'self' : p.relation === 'hostile' ? 'hostile' : 'friendly'}`, null, [h('span.sh-chat__name', { text: p.name }), h('span.sh-chat__text', { text: p.text })]);
    chatLog.append(line);
    while (chatLog.childElementCount > CHAT_KEEP) chatLog.firstElementChild.remove();
    if (stick) chatLog.scrollTop = chatLog.scrollHeight;
  }

  // ------------------------------------------------------------- the way in ---
  const statusLine = h('div.sh-lobby__status');
  const start = button('Start match', { variant: 'primary', size: 'lg', sound: 'confirm', iconEnd: 'arrow', cls: 'sh-lobby__start', onClick: () => emit(EV.UI_START_MATCH, {}) });
  // Sitting the room's match out (the public requeue was cancelled, I5): join it whenever.
  const join = button('Join match', {
    variant: 'primary',
    size: 'lg',
    sound: 'confirm',
    iconEnd: 'arrow',
    cls: 'sh-lobby__start',
    onClick: () => emit(EV.UI_PLAY_AGAIN, { name: ctx.settings.get('callsign') || ctx.game.getPlayerName(ctx.game.getLocalId()) || '' }),
  });
  // Not the host: READY in START's place (a toggle; the host sees how many are ready).
  const readyLabel = h('span', { text: 'Ready' });
  const readyBtn = h('button.bl-btn.bl-btn--primary.bl-btn--lg.sh-lobby__start.sh-lobby__ready', { type: 'button', data: { sound: 'toggle' }, onclick: () => emit(EV.UI_SET_READY, { ready: !meReady }) }, [icon('check'), readyLabel]);
  let meReady = false;
  const go = h('div.sh-lobby__go.sh-block', { style: '--sh-i: 4' }, [statusLine, readyBtn, start, join]);

  // ------------------------------------------------------------------ foot ---
  const door = (label, onClick, opts = {}) => h(`button.sh-lobby__door${opts.cls ? `.${opts.cls}` : ''}`, { type: 'button', data: { sound: opts.sound || 'click' }, onclick: onClick }, [opts.icon ? icon(opts.icon) : null, h('span', { text: label })]);
  const foot = h('footer.sh-lobby__foot.sh-block', { style: '--sh-i: 5' }, [
    h('nav.sh-lobby__doors', { data: { nav: 'h' }, 'aria-label': 'Room' }, [
      door('Leave room', () => emit(EV.UI_LEAVE_ROOM, {}), { cls: 'sh-lobby__door--leave', icon: 'exit', sound: 'back' }),
      door('Settings', () => shell.openPanel('settings')),
      door('Controls', () => shell.openPanel('controls')),
    ]),
    h('div.sh-hints', null, [hint('Tab', 'Next'), hint('↑↓', 'Navigate'), hint('Enter', 'Select')]),
  ]);

  function render() {
    const room = ctx.game?.getRoom?.();
    if (!room) return;
    const you = ctx.game.getLocalId();
    const host = !!ctx.game.isHost();
    const isEnding = room.phase === 'match' && !ctx.game.getMatch();
    const sittingOut = isEnding && !!room.players.find((p) => p.id === you)?.sittingOut;
    setText(endingTitle, sittingOut ? 'Match in progress' : 'Match ending');
    setText(endingNote, sittingOut ? 'You are sitting this one out. Join it whenever you like, or wait here for the next one.' : 'The last match is wrapping up. This lobby opens for everyone as soon as it does.');
    const s = room.settings;
    setText(code, room.code);
    setText(visibility, s.isPublic ? 'Public room' : 'Private room');
    setText(modeTitle, modeName(s.mode));
    setText(terms, matchTerms(getMapMeta(s.mapId)?.name || s.mapId, s.mode, s.scoreLimit, s.timeLimit));
    setText(brief, modeBrief(s.mode));
    roster.render(room, { you, host, canSwitch: !isEnding });
    syncSetup(room, host, isEnding);
    const hostName = ctx.game.getPlayerName(room.hostId) || 'the host';
    const humans = room.players.filter((p) => !p.isBot).length;
    const summary = readySummary(room.players, room.hostId);
    meReady = !!room.players.find((p) => p.id === you)?.ready;
    setText(statusLine, sittingOut ? 'Sitting this match out' : isEnding ? 'Waiting for the last match to finish' : host ? summary || `${plural(humans, 'player', 'players')} and ${plural(room.players.length - humans, 'bot', 'bots')} in the room` : meReady ? `Ready, waiting for ${hostName} to start` : `Waiting for ${hostName} to start`);
    setClass(start, 'is-hidden', !host || isEnding);
    start.disabled = !host || isEnding;
    setClass(readyBtn, 'is-hidden', host || isEnding);
    setClass(join, 'is-hidden', !sittingOut);
    join.disabled = !sittingOut;
    setClass(readyBtn, 'is-ready', meReady);
    setText(readyLabel, meReady ? 'Ready' : 'Ready up');
  }

  const el = h('div.sh-screen.sh-lobby', null, [
    h('div.sh-lobby__backdrop', { 'aria-hidden': 'true' }, [plate, h('div.sh-lobby__shade')]),
    h('header.sh-lobby__head.sh-block', { style: '--sh-i: 0' }, [
      h('div.sh-lobby__room', null, [h('span.sh-lobby__roomlabel', { text: 'Room' }), code, visibility, copyBtn]),
      modeTitle,
      terms,
    ]),
    setup,
    roster.el,
    chat,
    go,
    foot,
  ]);

  const offs = [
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
    ctx.events.on(EV.CHAT, addChat),
    ctx.events.on(EV.ROOM_LEFT, () => chatLog.replaceChildren(chatEmpty)),
  ];

  return {
    el,
    show() {
      living.setActive(true);
      roster.reset();
      held.clear();
      render();
      paintKit();
      chatLog.scrollTop = chatLog.scrollHeight;
    },
    hide() {
      living.setActive(false);
      controls.mapId.dispose();
      controls.mode.dispose();
      clearTimeout(copiedTimer);
      setText(copyLabel, 'Copy invite link');
    },
    dispose() {
      for (const off of offs) off();
      living.dispose();
    },
  };
}
