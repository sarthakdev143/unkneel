// Lobby (CONTRACT 9.12), console premium: over the map's key art, deeply shaded. The header: leave
// the room, the room's kind, who hosts, the room code on a plate with its invite link. Left: the
// map card (the chosen map's art and name, the mode, its limit and time as chips, the mode in a
// sentence, the Map and Mode pickers), the settings as tiles with ‹ › (read-only for everyone
// but the host), and the chat plate. Right: the teams as columns of rich rows with dashed invite
// slots, then the ready summary and the white START MATCH (READY UP for everyone else).

import './lobby.css';
import { EV } from '../../../../shared/events.js';
import { MODE_IDS, SCORE_LIMITS, TIME_LIMITS, MAX_BOTS, BOT_DIFFICULTIES, CHAT_MAX } from '../../../../shared/constants.js';
import { inviteUrl, sanitizeChat } from '../../../../shared/protocol.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { sanitizeLoadout } from '../../../../shared/loadouts.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, icon, setText, setClass } from './dom.js';
import { textField, cycler, select } from './controls.js';
import { hint } from './frame.js';
import { createRoster } from './lobbyRoster.js';
import { createKeyArt, keyArtUrl } from './keyart.js';
import { createLivingPlate, flyoverFor, coversFlyover } from './livingPlate.js';
import { modeName, modeBrief, matchChips, plural, inviteTarget, isLoopbackHost, readySummary } from './model.js';
import { INVITE_NOTES } from './copy.js';

const MODE_SHORT = { tdm: 'Team Deathmatch', ffa: 'Free-For-All', gungame: 'Gun Game', killconfirmed: 'Kill Confirmed' };
const SKILL_LABEL = { recruit: 'Recruit', regular: 'Regular', veteran: 'Veteran' };
const CHAT_KEEP = 80;
const HOLD_MS = 1500;
// The public folder sits at the app's base, wherever the page itself is (the dev viewer lives
// under /dev/). Outside Vite (Node tests) there is no base and the path stays relative.
const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';

/** A setting tile: the label in small capitals over its control. */
function tile(label, control, cls = '') {
  return h(`div.sh-field.sh-tile${cls ? `.${cls}` : ''}`, null, [h('span.sh-tile__label', { text: label }), control]);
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
  const leave = h('button.sh-lobby__leave', { type: 'button', data: { sound: 'back' }, onclick: () => emit(EV.UI_LEAVE_ROOM, {}) }, [icon('chevronLeft'), h('span', { text: 'Leave room' })]);
  const title = h('h1.sh-lobby__title');
  const hostChip = h('span.bl-chip.sh-lobby__hostchip');
  const doorBtn = (label, iconName, panel) => h('button.sh-lobby__door', { type: 'button', title: label, 'aria-label': label, data: { sound: 'click' }, onclick: () => shell.openPanel(panel) }, [icon(iconName)]);
  const code = h('span.sh-lobby__code.sh-num', { 'aria-label': 'Room code' });
  const copyLabel = h('span', { text: 'Copy invite link' });
  // The room opens on the invite link (the first arrow press or Tab lands there, as before the
  // redesign), never on Leave room, which comes first in the document; the header is one Left /
  // Right row, so Leave stays reachable by the d-pad.
  const copyBtn = h('button.sh-lobby__copy', { type: 'button', data: { sound: 'confirm', navFirst: '' }, onclick: copyInvite }, [icon('link'), copyLabel]);
  const head = h('header.sh-lobby__head.sh-block', { style: '--sh-i: 0', data: { nav: 'h' } }, [
    leave,
    title,
    hostChip,
    h('span.sh-lobby__grow'),
    h('nav.sh-lobby__doors', { 'aria-label': 'Options', data: { nav: 'h' } }, [doorBtn('Settings', 'gear', 'settings'), doorBtn('Controls', 'keyboard', 'controls')]),
    h('div.sh-lobby__room', null, [h('span.sh-lobby__codewrap', null, [h('span.bl-cap.sh-lobby__codelabel', { text: 'Room code' }), code]), copyBtn]),
  ]);
  // The room's backdrop: the chosen map's still, drifting slowly under a deep shade.
  const art = createKeyArt({ drift: true });
  // Over it, that map's drone flyover fades in once the lobby has shown the still a moment and
  // replaces it (livingPlate.js; lobby.css rests the still under it). The map card keeps the still.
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

  // ------------------------------------------------------------ map card ---
  const controls = {
    // The pickers name what they pick; the card shows the choice in full.
    mapId: select({ label: 'Map', face: 'Map', options: [], value: '', onChange: (v) => patch({ mapId: v }) }),
    // Every mode the game has, from the shared list: a new mode needs no change here.
    mode: select({ label: 'Mode', face: 'Mode', options: MODE_IDS.map((id) => ({ value: id, label: MODE_SHORT[id] || modeName(id) })), value: 'tdm', onChange: (v) => patch({ mode: v }) }),
    scoreLimit: cycler({ label: 'Score limit', options: [], value: 0, onChange: (v) => patch({ scoreLimit: v }) }),
    timeLimit: cycler({ label: 'Time limit', options: TIME_LIMITS.map((n) => ({ value: n, label: String(n), unit: 'min' })), value: 10, onChange: (v) => patch({ timeLimit: v }) }),
    botCount: cycler({ label: 'Bots', count: true, options: Array.from({ length: MAX_BOTS + 1 }, (_, n) => ({ value: n, label: String(n) })), value: 0, onChange: (v) => patch({ botCount: v }) }),
    botDifficulty: cycler({ label: 'Bot skill', options: BOT_DIFFICULTIES.map((d) => ({ value: d, label: SKILL_LABEL[d] || d })), value: 'regular', onChange: (v) => patch({ botDifficulty: v }) }),
    isPublic: cycler({ label: 'Visibility', options: [{ value: false, label: 'Private' }, { value: true, label: 'Public' }], value: false, onChange: (v) => patch({ isPublic: v }) }),
  };
  const heroArt = h('span.bl-card__art.sh-lobby__heroart', { 'aria-hidden': 'true' });
  let heroFor = '';
  function paintHeroArt(mapId) {
    const url = keyArtUrl(mapId) || '';
    if (url === heroFor) return;
    heroFor = url;
    heroArt.classList.remove('is-ready');
    heroArt.dataset.art = url;
    if (!url || typeof Image !== 'function') return;
    const still = new Image();
    still.decoding = 'async';
    still.onload = () => {
      if (heroFor !== url) return;
      heroArt.style.backgroundImage = `url("${still.src}")`;
      heroArt.classList.add('is-ready');
    };
    still.src = BASE + url;
  }
  const chips = [h('span.bl-chip.bl-chip--dark'), h('span.bl-chip.bl-chip--dark'), h('span.bl-chip.bl-chip--dark')];
  const mapName = h('h2.sh-lobby__map');
  const brief = h('p.sh-lobby__brief');
  // The Mode picker carries the setting-row class the tests and the keyboard walk know it by.
  const picks = h('div.sh-lobby__picks', { data: { nav: 'h' } }, [h('div.sh-field.sh-lobby__pick', null, [controls.mapId.el]), h('div.sh-field.sh-lobby__pick', null, [controls.mode.el])]);
  const hero = h('div.bl-card.sh-lobby__hero', null, [
    heroArt,
    h('div.sh-lobby__chips', null, chips),
    h('div.sh-lobby__herobody', null, [h('div.sh-lobby__herotext', null, [mapName, brief]), picks]),
  ]);

  // -------------------------------------------------------------- tiles ---
  const scoreField = tile('Score limit', controls.scoreLimit.el);
  // The player's own kit, as one more tile: what they carry, and the way to change it.
  const kitValue = h('span.sh-lobby__kitvalue');
  const kitCamo = h('span.sh-lobby__kitcamo');
  const kitTile = h('button.sh-field.sh-tile.sh-lobby__kit', { type: 'button', data: { sound: 'confirm' }, onclick: () => shell.openPanel('loadout'), title: 'Change your loadout' }, [
    h('span.sh-tile__label', { text: 'Your loadout' }),
    h('span.sh-lobby__kitrow', null, [h('span.sh-lobby__kittext', null, [kitValue, kitCamo]), h('span.bl-cycler__btn.sh-lobby__kitgo', { 'aria-hidden': 'true' }, [icon('chevron')])]),
  ]);
  const fields = h('div.sh-lobby__fields', { data: { nav: 'v' } }, [
    scoreField,
    tile('Time limit', controls.timeLimit.el),
    tile('Bots', controls.botCount.el),
    tile('Bot skill', controls.botDifficulty.el),
    tile('Visibility', controls.isPublic.el),
    kitTile,
  ]);
  const endingTitle = h('div.sh-lobby__endingtitle', { text: 'Match ending' });
  const endingNote = h('p.sh-lobby__endingnote', { text: 'The last match is wrapping up. This lobby opens for everyone as soon as it does.' });
  const ending = h('div.sh-lobby__ending.bl-plate', null, [endingTitle, endingNote, h('div.sh-lobby__endingbar', null, [h('span')])]);
  const setup = h('section.sh-lobby__setup.sh-block', { style: '--sh-i: 1', 'aria-label': 'Match setup' }, [hero, fields, ending]);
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
    setClass(setup, 'is-readonly', !host);
    setClass(setup, 'is-ending', isEnding);
  }

  function paintKit() {
    const l = sanitizeLoadout(ctx.game?.getLoadout?.() || ctx.settings.get('loadout'));
    setText(kitValue, [WEAPONS[l.primary]?.name, WEAPONS[l.secondary]?.name].filter(Boolean).join(' · '));
    const profile = ctx.game?.getProfile?.();
    const camo = profile && profile.kind === 'account' ? profile.equipped?.camo : 'stock';
    setText(kitCamo, `${EQUIPMENT[l.tactical]?.name || ''} · ${UNLOCK_BY_ID[camo]?.name || 'Stock'}`);
  }

  // ---------------------------------------------------------------- chat ---
  const chatEmpty = h('p.sh-chat__empty', { text: 'Everyone in the room reads what you type here.' });
  const chatLog = h('div.sh-chat__log', { role: 'log', 'aria-live': 'polite', tabindex: 0, 'aria-label': 'Chat messages' }, [chatEmpty]);
  const send = () => {
    const text = sanitizeChat(chatField.value);
    if (!text) return;
    emit(EV.UI_CHAT_SEND, { text, team: false });
    chatField.value = '';
  };
  const chatField = textField({ maxLength: CHAT_MAX, placeholder: 'Message the room', label: 'Chat message', onEnter: send });
  const chat = h('section.sh-lobby__chat.bl-plate.sh-block', { style: '--sh-i: 3', 'aria-label': 'Room chat' }, [
    chatLog,
    h('div.sh-chat__entry', null, [chatField, h('button.bl-kbd.sh-chat__send', { type: 'button', title: 'Send message', 'aria-label': 'Send message', onclick: send, text: 'Enter' })]),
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
  // The ready summary: what the room is waiting for, who is in it, and a dot a seat.
  const statusLine = h('div.sh-lobby__status');
  const readySub = h('div.sh-lobby__readysub.sh-num');
  const dots = h('div.sh-lobby__dots', { 'aria-hidden': 'true' });
  const readyPlate = h('div.sh-lobby__ready.bl-plate', null, [statusLine, readySub, dots]);
  /** The white action: a kicker, a large title and a key cap that shows when it has the focus. */
  const cta = (cls, kicker, label, onClick, sound = 'confirm') => {
    const k = h('span.bl-cta__kicker', { text: kicker });
    const t = h('span.bl-cta__title', { text: label });
    const el = h(`button.bl-cta.sh-lobby__cta.${cls}`, { type: 'button', data: { sound }, onclick: onClick }, [k, t, h('span.bl-kbd.bl-kbd--ink', { 'aria-hidden': 'true', text: 'Enter' })]);
    return { el, kicker: k, title: t };
  };
  const start = cta('sh-lobby__start', 'Host', 'Start match', () => emit(EV.UI_START_MATCH, {})).el;
  // Sitting the room's match out (the public requeue was cancelled, I5): join it whenever.
  const join = cta('sh-lobby__join', 'Match in progress', 'Join match', () => emit(EV.UI_PLAY_AGAIN, { name: ctx.settings.get('callsign') || ctx.game.getPlayerName(ctx.game.getLocalId()) || '' })).el;
  // Not the host: READY in START's place (a toggle; the host sees how many are ready).
  const ready = cta('sh-lobby__readybtn', 'Not ready', 'Ready up', () => emit(EV.UI_SET_READY, { ready: !meReady }), 'toggle');
  const readyBtn = ready.el;
  let meReady = false;
  const go = h('div.sh-lobby__go.sh-block', { style: '--sh-i: 4' }, [readyPlate, readyBtn, start, join]);

  // ------------------------------------------------------------------ foot ---
  const foot = h('footer.sh-lobby__foot', null, [h('div.sh-hints.sh-hints--plate', null, [hint('Tab', 'Next'), hint('↑↓', 'Navigate'), hint('Enter', 'Select')])]);

  let dotKey = '';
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
    setText(title, s.isPublic ? 'Public room' : 'Private room');
    const hostName = ctx.game.getPlayerName(room.hostId) || 'the host';
    setText(hostChip, host ? 'You are the host' : `Host: ${hostName}`);
    setClass(hostChip, 'bl-chip--accent', host);
    setText(mapName, getMapMeta(s.mapId)?.name || s.mapId);
    paintHeroArt(s.mapId);
    const terms = matchChips(MODE_SHORT[s.mode] || modeName(s.mode), s.mode, s.scoreLimit, s.timeLimit);
    chips.forEach((c, i) => setText(c, terms[i] || ''));
    setText(brief, modeBrief(s.mode));
    art.set(s.mapId);
    living.set(flyoverFor(s.mapId));
    roster.render(room, { you, host, canSwitch: !isEnding });
    syncSetup(room, host, isEnding);
    const humans = room.players.filter((p) => !p.isBot).length;
    const bots = room.players.length - humans;
    const summary = readySummary(room.players, room.hostId);
    const others = room.players.filter((p) => !p.isBot && p.id !== room.hostId);
    const allReady = others.length > 0 && others.every((p) => p.ready);
    meReady = !!room.players.find((p) => p.id === you)?.ready;
    setText(
      statusLine,
      sittingOut
        ? 'Sitting this match out'
        : isEnding
          ? 'Waiting for the last match to finish'
          : host
            ? allReady
              ? 'Everyone is ready'
              : summary || 'Ready when you are'
            : meReady
              ? `Ready, waiting for ${hostName}`
              : `Waiting for ${hostName} to start`,
    );
    setText(readySub, `${plural(humans, 'player', 'players')} and ${plural(bots, 'bot', 'bots')} · ${room.players.length} of ${room.maxPlayers}`);
    // A dot a seat: the ready ones (and the host) in the accent, bots in graphite, the rest open.
    const key = room.players.map((p) => (p.isBot ? 'b' : p.ready || p.id === room.hostId ? 'r' : 'w')).join('');
    if (key !== dotKey) {
      dotKey = key;
      dots.replaceChildren(...[...key].map((k) => h(`i.sh-lobby__dot${k === 'b' ? '.is-bot' : k === 'r' ? '.is-ready' : ''}`)));
    }
    setClass(start, 'is-hidden', !host || isEnding);
    start.disabled = !host || isEnding;
    setClass(readyBtn, 'is-hidden', host || isEnding);
    setClass(join, 'is-hidden', !sittingOut);
    join.disabled = !sittingOut;
    setClass(readyBtn, 'is-ready', meReady);
    setText(ready.kicker, meReady ? 'You are ready' : 'Not ready');
    setText(ready.title, meReady ? 'Ready' : 'Ready up');
  }

  const el = h('div.sh-screen.sh-lobby', null, [h('div.sh-lobby__backdrop', { 'aria-hidden': 'true' }, [art.el, flyover, h('div.sh-lobby__shade')]), head, setup, roster.el, chat, go, foot]);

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
    ctx.events.on(EV.CHAT, addChat),
    ctx.events.on(EV.ROOM_LEFT, () => chatLog.replaceChildren(chatEmpty)),
  ];

  return {
    el,
    show() {
      living.setCovered(coversFlyover(shell.getPanel?.()));
      living.setActive(true);
      roster.reset();
      held.clear();
      dotKey = '';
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
