// Lobby (CONTRACT 9.12): room code and invite link, the roster, the match
// setup (editable by the host, read-only for everyone else), the player's
// loadout, chat, and the way into the match or out of the room.

import './lobby.css';
import { EV } from '../../../../shared/events.js';
import { MODE_IDS, SCORE_LIMITS, TIME_LIMITS, MAX_BOTS, BOT_DIFFICULTIES, CHAT_MAX } from '../../../../shared/constants.js';
import { inviteUrl, sanitizeChat } from '../../../../shared/protocol.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, icon, setText, setClass } from './dom.js';
import { button, textField, segmented, stepper, select } from './controls.js';
import { kicker } from './frame.js';
import { createRoster } from './lobbyRoster.js';
import { createKeyArt } from './keyart.js';
import { modeName, modeBrief, rulesLine, plural, inviteTarget, isLoopbackHost, readySummary } from './model.js';
import { INVITE_NOTES } from './copy.js';

const MODE_SHORT = { tdm: 'Team Deathmatch', ffa: 'Free-For-All', gungame: 'Gun Game', killconfirmed: 'Kill Confirmed' };
const CHAT_KEEP = 80;
const HOLD_MS = 1500;

function field(label, control, stacked = false) {
  return h(`div.sh-field${stacked ? '.sh-field--stack' : ''}`, null, [h('span.bl-label', { text: label }), control]);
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
  const roster = createRoster(ctx);
  let copiedTimer = null;

  // -------------------------------------------------------------- header ---
  const code = h('span.sh-lobby__code', { 'aria-label': 'Room code' });
  const visibility = h('span.bl-tag');
  const copyLabel = h('span', { text: 'Copy invite link' });
  const copyBtn = h('button.bl-btn.bl-btn--ghost', { type: 'button', data: { sound: 'confirm' }, onclick: copyInvite }, [icon('link'), copyLabel]);
  const nextMap = h('div.sh-lobby__nextmap');
  // The chosen map's still behind the room, held still: the glass panels blur what is under them.
  const art = createKeyArt();
  const nextRules = h('div.sh-lobby__nextrules');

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
  const setupTag = h('span.bl-tag');
  const controls = {
    mapId: select({ label: 'Map', options: [], value: '', onChange: (v) => patch({ mapId: v }) }),
    mode: segmented({ label: 'Mode', options: MODE_IDS.map((id) => ({ value: id, label: MODE_SHORT[id] })), value: 'tdm', onChange: (v) => patch({ mode: v }) }),
    scoreLimit: segmented({ label: 'Score limit', options: [], value: 0, onChange: (v) => patch({ scoreLimit: v }) }),
    timeLimit: segmented({ label: 'Time limit', options: TIME_LIMITS.map((n) => ({ value: n, label: `${n} min` })), value: 10, onChange: (v) => patch({ timeLimit: v }) }),
    botCount: stepper({ label: 'Bots', min: 0, max: MAX_BOTS, value: 0, onChange: (v) => patch({ botCount: v }) }),
    botDifficulty: segmented({ label: 'Bot skill', options: BOT_DIFFICULTIES.map((d) => ({ value: d, label: d })), value: 'regular', onChange: (v) => patch({ botDifficulty: v }) }),
    isPublic: segmented({ label: 'Visibility', options: [{ value: false, label: 'Private' }, { value: true, label: 'Public' }], value: false, onChange: (v) => patch({ isPublic: v }) }),
  };
  const mapBlurb = h('p.sh-note.sh-lobby__blurb');
  const visibilityNote = h('p.sh-note.sh-note--faint.sh-lobby__visnote');
  const scoreField = field('Score limit', controls.scoreLimit.el);
  const fields = h('div.sh-lobby__fields', { data: { nav: 'v' } }, [
    field('Map', controls.mapId.el, true),
    mapBlurb,
    field('Mode', controls.mode.el, true),
    scoreField,
    field('Time limit', controls.timeLimit.el),
    field('Bots', controls.botCount.el),
    field('Bot skill', controls.botDifficulty.el),
    field('Visibility', controls.isPublic.el),
    visibilityNote,
  ]);
  const endingTitle = h('div.sh-lobby__endingtitle', { text: 'Match ending' });
  const endingNote = h('p.sh-note', { text: 'The last match is wrapping up. This lobby opens for everyone as soon as it does.' });
  const ending = h('div.sh-lobby__ending', null, [endingTitle, endingNote, h('div.sh-lobby__endingbar', null, [h('span')])]);
  const briefTitle = h('span.bl-label');
  const briefText = h('p.sh-note');
  const setup = h('section.sh-lobby__setup.bl-panel.bl-panel--ticks.sh-block', { style: '--sh-i: 2', 'aria-label': 'Match setup' }, [
    h('header.sh-panelhead', null, [kicker('Match setup'), setupTag]),
    fields,
    ending,
    h('div.sh-lobby__brief', null, [briefTitle, briefText]),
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
      controls.mapId.setOptions(options.map((m) => ({ value: m.id, label: m.name, hint: m.blurb || '' })), s.mapId);
    } else controls.mapId.set(shownValue('mapId', s.mapId));
    const mode = shownValue('mode', s.mode);
    if (scoreMode !== mode) {
      scoreMode = mode;
      controls.scoreLimit.setOptions(SCORE_LIMITS[mode].map((n) => ({ value: n, label: String(n) })), shownValue('scoreLimit', s.scoreLimit));
    } else controls.scoreLimit.set(shownValue('scoreLimit', s.scoreLimit));
    controls.mode.set(mode);
    controls.timeLimit.set(shownValue('timeLimit', s.timeLimit));
    controls.botCount.set(shownValue('botCount', s.botCount));
    controls.botDifficulty.set(shownValue('botDifficulty', s.botDifficulty));
    controls.isPublic.set(shownValue('isPublic', s.isPublic));
    setClass(scoreField, 'is-hidden', s.mode === 'gungame');
    for (const key of Object.keys(controls)) controls[key].setDisabled(!host);
    setText(mapBlurb, options.find((m) => m.id === s.mapId)?.blurb || '');
    setText(visibilityNote, s.isPublic ? 'Public rooms can be found through Quick Play.' : 'Private rooms are reached by code or invite link only.');
    setText(briefTitle, modeName(s.mode));
    setText(briefText, modeBrief(s.mode));
    setText(setupTag, host ? 'You are host' : 'Host only');
    setClass(setup, 'is-readonly', !host);
    setClass(setup, 'is-ending', isEnding);
  }

  // ----------------------------------------------------------------- kit ---
  const kitRows = { primary: h('span.sh-kit__value'), secondary: h('span.sh-kit__value'), tactical: h('span.sh-kit__value') };
  const kitClass = { primary: h('span.sh-kit__class'), secondary: h('span.sh-kit__class'), tactical: h('span.sh-kit__class') };
  const kitCamo = h('span.sh-kit__value');
  const kit = h('section.sh-lobby__kit.bl-panel.sh-block', { style: '--sh-i: 3', 'aria-label': 'Your loadout' }, [
    h('header.sh-panelhead', null, [kicker('Your loadout'), button('Edit', { variant: 'ghost', size: 'sm', onClick: () => shell.openPanel('loadout') })]),
    h('dl.sh-kit', null, [
      h('div.sh-kit__row', null, [h('dt', { text: 'Primary' }), h('dd', null, [kitRows.primary, kitClass.primary])]),
      h('div.sh-kit__row', null, [h('dt', { text: 'Sidearm' }), h('dd', null, [kitRows.secondary, kitClass.secondary])]),
      h('div.sh-kit__row', null, [h('dt', { text: 'Tactical' }), h('dd', null, [kitRows.tactical, kitClass.tactical])]),
      h('div.sh-kit__row', null, [h('dt', { text: 'Camo' }), h('dd', null, [kitCamo])]),
    ]),
  ]);
  function paintKit() {
    const l = ctx.game?.getLoadout?.() || ctx.settings.get('loadout');
    setText(kitRows.primary, WEAPONS[l.primary]?.name || '');
    setText(kitClass.primary, WEAPONS[l.primary]?.classLabel || '');
    setText(kitRows.secondary, WEAPONS[l.secondary]?.name || '');
    setText(kitClass.secondary, WEAPONS[l.secondary]?.classLabel || '');
    setText(kitRows.tactical, EQUIPMENT[l.tactical]?.name || '');
    setText(kitClass.tactical, `x ${EQUIPMENT[l.tactical]?.count || 0}`);
    const profile = ctx.game?.getProfile?.();
    const camo = profile && profile.kind === 'account' ? profile.equipped?.camo : 'stock';
    setText(kitCamo, UNLOCK_BY_ID[camo]?.name || 'Stock');
  }

  // ---------------------------------------------------------------- chat ---
  const chatEmpty = h('p.sh-chat__empty', { text: 'No messages yet. Everyone in the room reads what you type here.' });
  const chatLog = h('div.sh-chat__log', { role: 'log', 'aria-live': 'polite', tabindex: 0, 'aria-label': 'Chat messages' }, [chatEmpty]);
  const send = () => {
    const text = sanitizeChat(chatField.value);
    if (!text) return;
    emit(EV.UI_CHAT_SEND, { text, team: false });
    chatField.value = '';
  };
  const chatField = textField({ maxLength: CHAT_MAX, placeholder: 'Message the room', label: 'Chat message', onEnter: send });
  const chat = h('section.sh-lobby__chat.bl-panel.sh-block', { style: '--sh-i: 4', 'aria-label': 'Room chat' }, [
    h('header.sh-panelhead', null, [kicker('Room chat')]),
    chatLog,
    h('div.sh-chat__entry', null, [chatField, button('', { variant: 'ghost', icon: 'send', title: 'Send message', onClick: send })]),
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

  // -------------------------------------------------------------- footer ---
  const statusLine = h('div.sh-lobby__status');
  const start = button('Start match', { variant: 'primary', size: 'lg', sound: 'confirm', iconEnd: 'arrow', onClick: () => emit(EV.UI_START_MATCH, {}) });
  // Sitting the room's match out (the public requeue was cancelled, I5): join it whenever.
  const join = button('Join match', {
    variant: 'primary',
    size: 'lg',
    sound: 'confirm',
    iconEnd: 'arrow',
    onClick: () => emit(EV.UI_PLAY_AGAIN, { name: ctx.settings.get('callsign') || ctx.game.getPlayerName(ctx.game.getLocalId()) || '' }),
  });
  // Not the host: READY in START's place (a toggle; the host sees how many are ready).
  const readyLabel = h('span', { text: 'Ready' });
  const readyBtn = h('button.bl-btn.bl-btn--lg.sh-lobby__ready', { type: 'button', data: { sound: 'toggle' }, onclick: () => emit(EV.UI_SET_READY, { ready: !meReady }) }, [icon('check'), readyLabel]);
  let meReady = false;
  const foot = h('footer.sh-lobby__foot.sh-block', { style: '--sh-i: 5' }, [
    h('div.sh-lobby__footleft', { data: { nav: 'h' } }, [
      button('Leave room', { variant: 'danger', icon: 'exit', sound: 'back', onClick: () => emit(EV.UI_LEAVE_ROOM, {}) }),
      button('Settings', { variant: 'ghost', onClick: () => shell.openPanel('settings') }),
      button('Controls', { variant: 'ghost', onClick: () => shell.openPanel('controls') }),
    ]),
    h('div.sh-lobby__footright', null, [statusLine, readyBtn, start, join]),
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
    setText(visibility, s.isPublic ? 'Public' : 'Private');
    setText(nextMap, `${getMapMeta(s.mapId)?.name || s.mapId}  /  ${modeName(s.mode)}`);
    art.set(s.mapId);
    setText(nextRules, rulesLine(s.mode, s.scoreLimit, s.timeLimit));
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
    h('div.sh-lobby__shade.sh-block', null, [art.el, h('div.sh-lobby__veil')]),
    h('header.sh-lobby__head.sh-block', { style: '--sh-i: 0' }, [
      h('div.sh-lobby__id', null, [kicker('Room code'), h('div.sh-lobby__coderow', null, [code, visibility, copyBtn])]),
      h('div.sh-lobby__next', null, [kicker('Next match'), nextMap, nextRules]),
    ]),
    h('div.sh-lobby__grid', null, [roster.el, setup, h('div.sh-lobby__side', null, [kit, chat])]),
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
      roster.reset();
      held.clear();
      render();
      paintKit();
      chatLog.scrollTop = chatLog.scrollHeight;
    },
    hide() {
      controls.mapId.dispose();
      clearTimeout(copiedTimer);
      setText(copyLabel, 'Copy invite link');
    },
    dispose() {
      for (const off of offs) off();
    },
  };
}
