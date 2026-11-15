// Lobby (CONTRACT 9.12), staged in the map: your side stands in the world as a squad lineup
// (ctx.game.stage, 'lobby') with a nameplate over each soldier, and the screen around it is a
// thin layer: the mode as a title, the room code and invite, the other side on a slim strip,
// the room chat as a ticker, your kit, and one call to action. The host's match setup lives in
// a drawer (GAME SETUP), read-only for everyone else.

import './stageKit.css';
import './lobby.css';
import { EV } from '../../../../shared/events.js';
import { MODE_IDS, SCORE_LIMITS, TIME_LIMITS, MAX_BOTS, BOT_DIFFICULTIES, CHAT_MAX, TEAM } from '../../../../shared/constants.js';
import { inviteUrl, sanitizeChat } from '../../../../shared/protocol.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, icon, setText, setClass, focusEl, focusables } from './dom.js';
import { segmented, stepper, select } from './controls.js';
import { weaponGlyph } from './glyphs.js';
import { paintCamoSwatch } from './camoSwatch.js';
import { levelBadge } from './progressKit.js';
import { createStagePlates } from './stagePlates.js';
import { modeName, modeBrief, plural, inviteTarget, isLoopbackHost, readySummary, lobbySides, sideStrip, sideRow, lineupPlate, plateKick, lobbySetup } from './model.js';
import { INVITE_NOTES } from './copy.js';

const MODE_SHORT = { tdm: 'Team Deathmatch', ffa: 'Free-For-All' };
const CHAT_KEEP = 6;
const CHAT_FADE_MS = 14000;
const HOLD_MS = 1500;

function field(label, control) {
  return h('div.st-field', null, [h('span.st-field__label', { text: label }), control]);
}

export function createLobbyScreen(ctx, shell) {
  const emit = (name, payload) => ctx.events.emit(name, payload);
  // A host edit is shown at once and holds until the server echoes it: a roomState already on
  // its way must not roll the control back under the host's hand.
  /** @type {Map<string, {value: any, until: number}>} */
  const held = new Map();
  const patch = (settings) => {
    const until = performance.now() + HOLD_MS;
    for (const key of Object.keys(settings)) held.set(key, { value: settings[key], until });
    emit(EV.UI_UPDATE_ROOM_SETTINGS, { settings });
  };
  function shownValue(key, serverValue) {
    const edit = held.get(key);
    if (!edit) return serverValue;
    if (edit.value === serverValue || performance.now() > edit.until) {
      held.delete(key);
      return serverValue;
    }
    return edit.value;
  }
  let copiedTimer = null;
  let shown = false;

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

  // ---------------------------------------------------------------- title ---
  const vis = h('span.st-chip');
  const code = h('span.st-code', { 'aria-label': 'Room code' });
  const copyLabel = h('span', { text: 'Copy invite' });
  const copyBtn = h('button.st-link', { type: 'button', data: { sound: 'confirm' }, onclick: copyInvite }, [icon('link'), copyLabel]);
  const title = h('h1.st-title');
  const mapName = h('b');
  const rules = h('span');
  const head = h('header.st-head', null, [
    h('div.st-kick', null, [vis, h('span.st-kick__label', { text: 'Room' }), code, copyBtn]),
    title,
    h('div.st-sub', null, [mapName, h('i.st-dot'), rules]),
  ]);

  function copyInvite() {
    const room = ctx.game?.getRoom?.();
    if (!room) return;
    const target = inviteTarget(location.origin, location.hostname, lanLinks);
    const url = inviteUrl(target.origin, room.code);
    const wide = target.reach === 'anyone';
    const done = () => {
      setText(copyLabel, 'Link copied');
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setText(copyLabel, 'Copy invite'), 1800);
      shell.toast(INVITE_NOTES[target.reach], target.reach === 'machine' ? 'warn' : 'info', wide ? undefined : 10000);
    };
    const manual = () => shell.toast(`Share this link: ${url}${wide ? '' : ` (${INVITE_NOTES[target.reach]})`}`, 'info', 12000);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, manual);
    else manual();
  }

  // ------------------------------------------------------------------ nav ---
  const navBtn = (label, glyph, onClick, cls = '', sound = 'confirm') => h(`button.st-nav__btn${cls}`, { type: 'button', data: { sound }, onclick: onClick }, [icon(glyph), h('span', { text: label })]);
  const nav = h('nav.st-nav', { 'aria-label': 'Lobby menu', data: { nav: 'h' } }, [
    navBtn('Loadout', 'grid', () => shell.openPanel('loadout')),
    navBtn('Settings', 'gear', () => shell.openPanel('settings')),
    navBtn('Controls', 'mouse', () => shell.openPanel('controls')),
    navBtn('Leave', 'exit', () => emit(EV.UI_LEAVE_ROOM, {}), '.st-nav__btn--leave', 'back'),
  ]);

  // --------------------------------------------------------------- plates ---
  const plates = createStagePlates(ctx, {
    onKick: (id) => emit(EV.UI_KICK, { id }),
    onInvite: copyInvite,
    canKick: (info) => plateKick(info, !!ctx.game?.isHost?.()),
  });

  // ------------------------------------------------------- the other side ---
  const sideVs = h('span.st-side__vs', { text: 'VS' });
  const sideName = h('span.st-side__name');
  const sideCount = h('span.st-side__count');
  const sideList = h('ol.st-side__list', { data: { nav: 'v' } });
  const switchLabel = h('span');
  const switchBtn = h('button.st-side__switch', { type: 'button', data: { sound: 'toggle' }, onclick: () => emit(EV.UI_SET_TEAM, { team: switchTeam }) }, [icon('swap'), switchLabel]);
  let switchTeam = TEAM.NONE;
  // Your teammates the lineup has no room for (a TDM team can outgrow the stage's six).
  const matesCount = h('span.st-side__count');
  const matesList = h('ol.st-side__list', { data: { nav: 'v' } });
  const mates = h('section.st-side__mates', { 'aria-label': 'Your team' }, [h('header.st-side__head', null, [h('span.st-side__name', { text: 'Your team' }), matesCount]), matesList]);
  const side = h('aside.st-side.st-glass', { 'aria-label': 'Other players' }, [mates, h('header.st-side__head', null, [sideVs, sideName, sideCount]), sideList, switchBtn]);
  let sideSig = '';

  /** The ping bars of the rows on the strip, by player id: patched in place (pings refresh every 2 s). */
  const pingEls = new Map();
  const pingTitle = (p) => (p.ping > 0 ? `${Math.round(p.ping)} ms` : '');
  /** @param {ReturnType<typeof sideRow>} r @param {any} p */
  function sideRowEl(r, p) {
    const badge = levelBadge();
    badge.update(r.level);
    badge.el.classList.add('st-side__badge');
    const bars = r.bars === null ? null : h('span.st-ping', { data: { level: String(r.bars) }, title: pingTitle(p) }, [h('i'), h('i'), h('i'), h('i')]);
    if (bars) pingEls.set(r.id, bars);
    const kick = r.kick ? h('button.st-side__kick', { type: 'button', title: `Remove ${r.name}`, 'aria-label': `Remove ${r.name}`, data: { sound: 'back' }, onclick: () => emit(EV.UI_KICK, { id: r.id }) }, [icon('close')]) : null;
    return h(`li.st-side__row${r.bot ? '.is-bot' : ''}`, null, [
      r.bot ? h('span.st-side__bot', { text: 'Bot' }) : badge.el,
      h('span.st-side__nm', { text: r.name }),
      r.host ? h('span.st-side__host', { title: 'Host' }, [icon('host')]) : null,
      r.ready !== null ? h(`span.st-side__ready${r.ready ? '.is-ready' : ''}`, { title: r.ready ? 'Ready' : 'Not ready' }, [icon('check')]) : null,
      bars,
      kick,
    ]);
  }

  // ------------------------------------------------------------- banner ---
  const bannerTitle = h('b');
  const bannerNote = h('span');
  const banner = h('div.st-banner', { role: 'status' }, [h('i.st-banner__pulse'), h('div', null, [bannerTitle, bannerNote])]);

  // ---------------------------------------------------------------- kit ---
  const kitGun = h('span.st-kit__glyph');
  const kitPrimary = h('b');
  const kitRest = h('span.st-kit__rest');
  const kitCamo = h('span.st-kit__camo');
  const kitCamoName = h('span');
  const kit = h('button.st-kit', { type: 'button', data: { sound: 'confirm' }, title: 'Edit loadout', onclick: () => shell.openPanel('loadout') }, [
    kitGun,
    h('span.st-kit__text', null, [h('span.st-kit__label', { text: 'Loadout' }), h('span.st-kit__line', null, [kitPrimary, kitRest])]),
    h('span.st-kit__camowrap', null, [kitCamo, kitCamoName]),
    h('span.st-kit__edit', null, [icon('edit')]),
  ]);
  let kitWeapon = '';
  function paintKit() {
    const l = ctx.game?.getLoadout?.() || ctx.settings.get('loadout');
    if (l.primary !== kitWeapon) {
      kitWeapon = l.primary;
      kitGun.replaceChildren(weaponGlyph(l.primary, 'st-kit__svg'));
    }
    setText(kitPrimary, WEAPONS[l.primary]?.name || '');
    setText(kitRest, `${WEAPONS[l.secondary]?.name || ''}  /  ${EQUIPMENT[l.tactical]?.name || ''}`);
    const camo = equippedCamo();
    paintCamoSwatch(kitCamo, camo);
    setText(kitCamoName, UNLOCK_BY_ID[camo]?.name || 'Stock');
  }
  function equippedCamo() {
    const profile = ctx.game?.getProfile?.();
    return profile && profile.kind === 'account' ? profile.equipped?.camo || 'stock' : 'stock';
  }

  // ---------------------------------------------------------------- chat ---
  const chatLog = h('div.st-chat__log', { role: 'log', 'aria-live': 'polite', 'aria-label': 'Room chat' });
  const send = () => {
    const text = sanitizeChat(chatInput.value);
    if (text) emit(EV.UI_CHAT_SEND, { text, team: false });
    chatInput.value = '';
    chatInput.blur();
  };
  const chatInput = h('input.st-chat__input', {
    type: 'text',
    maxLength: CHAT_MAX,
    placeholder: 'Say something to the room',
    'aria-label': 'Chat message',
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        send();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        chatInput.value = '';
        chatInput.blur();
      }
    },
  });
  const chatHint = h('button.st-chat__hint', { type: 'button', onclick: () => chatInput.focus() }, [h('kbd', { text: 'Enter' }), h('span', { text: 'Chat' })]);
  const chat = h('section.st-chat', { 'aria-label': 'Room chat' }, [chatLog, h('div.st-chat__entry', null, [chatHint, chatInput])]);
  function addChat(p) {
    const line =
      p.relation === 'system'
        ? h('p.st-chat__line.st-chat__line--system', { text: p.text })
        : h(`p.st-chat__line.st-chat__line--${p.relation === 'self' ? 'self' : p.relation === 'hostile' ? 'hostile' : 'friendly'}`, null, [h('b', { text: p.name }), h('span', { text: p.text })]);
    chatLog.append(line);
    while (chatLog.childElementCount > CHAT_KEEP) chatLog.firstElementChild.remove();
    setTimeout(() => line.classList.add('is-old'), CHAT_FADE_MS);
  }

  // ----------------------------------------------------------------- cta ---
  const meter = h('span.st-meter', { 'aria-hidden': 'true' });
  let meterSig = null;
  const status = h('span.st-cta__status');
  const setupLabel = h('span');
  const setupBtn = h('button.st-btn.st-btn--ghost', { type: 'button', data: { sound: 'confirm' }, onclick: () => toggleDrawer() }, [icon('gear'), setupLabel]);
  const primaryLabel = h('span');
  const primaryGo = icon('arrow', 'st-btn__go');
  const primaryDone = icon('check', 'st-btn__done');
  // (No autofocus: Enter in the lobby opens the chat, never START.)
  const primary = h('button.st-btn.st-btn--primary', { type: 'button', data: { sound: 'confirm' }, onclick: () => primaryAction() }, [primaryLabel, primaryGo, primaryDone]);
  const cta = h('footer.st-cta', null, [h('div.st-cta__ready', null, [meter, status]), h('div.st-cta__row', { data: { nav: 'h' } }, [setupBtn, primary])]);
  let primaryAction = () => {};
  let meReady = false;

  // --------------------------------------------------------- setup drawer ---
  const controls = {
    mapId: select({ label: 'Map', options: [], value: '', onChange: (v) => patch({ mapId: v }) }),
    mode: segmented({ label: 'Mode', options: MODE_IDS.map((id) => ({ value: id, label: MODE_SHORT[id] })), value: 'tdm', onChange: (v) => patch({ mode: v }) }),
    scoreLimit: segmented({ label: 'Score limit', options: [], value: 0, onChange: (v) => patch({ scoreLimit: v }) }),
    timeLimit: segmented({ label: 'Time limit', options: TIME_LIMITS.map((n) => ({ value: n, label: `${n} min` })), value: 10, onChange: (v) => patch({ timeLimit: v }) }),
    botCount: stepper({ label: 'Bots', min: 0, max: MAX_BOTS, value: 0, onChange: (v) => patch({ botCount: v }) }),
    botDifficulty: segmented({ label: 'Bot skill', options: BOT_DIFFICULTIES.map((d) => ({ value: d, label: d })), value: 'regular', onChange: (v) => patch({ botDifficulty: v }) }),
    isPublic: segmented({ label: 'Visibility', options: [{ value: false, label: 'Private' }, { value: true, label: 'Public' }], value: false, onChange: (v) => patch({ isPublic: v }) }),
  };
  const drawerTag = h('span.st-chip');
  const drawerBrief = h('p.st-drawer__brief');
  const mapBlurb = h('p.st-drawer__blurb');
  const visNote = h('p.st-drawer__note');
  const drawerClose = h('button.st-drawer__close', { type: 'button', 'aria-label': 'Close match setup', data: { sound: 'back' }, onclick: () => toggleDrawer(false) }, [icon('close')]);
  // While the room ends a match the setup is locked: the drawer says why (the screen's banner).
  const endTitle = h('b');
  const endNote = h('span');
  const drawerBody = h('div.st-drawer__body', { data: { nav: 'v' } }, [
    h('div.st-drawer__ending', { role: 'status' }, [endTitle, endNote]),
    field('Map', controls.mapId.el),
    mapBlurb,
    field('Mode', controls.mode.el),
    drawerBrief,
    field('Score limit', controls.scoreLimit.el),
    field('Time limit', controls.timeLimit.el),
    field('Bots', controls.botCount.el),
    field('Bot skill', controls.botDifficulty.el),
    field('Visibility', controls.isPublic.el),
    visNote,
  ]);
  const drawer = h('section.st-drawer.st-glass', { 'aria-label': 'Match setup' }, [h('header.st-drawer__head', null, [h('h2', { text: 'Match setup' }), drawerTag, drawerClose]), drawerBody]);
  drawer.inert = true;
  let drawerOpen = false;
  /**
   * Opens or closes the setup drawer. Only what can be seen takes the focus: the closed drawer
   * (off screen by a transform) is inert, and so are the strip and the menu it covers. A real
   * change moves the focus in (the first control, or Close when none is enabled) and back out to
   * GAME SETUP; `moveFocus` false resets quietly (the screen showing).
   */
  function toggleDrawer(force, moveFocus = true) {
    const next = typeof force === 'boolean' ? force : !drawerOpen;
    const changed = next !== drawerOpen;
    drawerOpen = next;
    setClass(el, 'is-setup', drawerOpen);
    drawer.inert = !drawerOpen;
    side.inert = drawerOpen;
    nav.inert = drawerOpen;
    if (changed && moveFocus) focusEl(drawerOpen ? focusables(drawerBody)[0] || drawerClose : setupBtn);
  }
  let mapSig = '';
  let scoreMode = '';
  /** @param {any} room @param {ReturnType<typeof lobbySetup>} setup */
  function syncSetup(room, setup) {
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
    for (const key of Object.keys(controls)) controls[key].setDisabled(!setup.editable);
    setText(mapBlurb, options.find((m) => m.id === s.mapId)?.blurb || '');
    setText(drawerBrief, modeBrief(s.mode));
    setText(visNote, s.isPublic ? 'Public rooms can be found through Quick Play.' : 'Private rooms are reached by code or invite link only.');
    setText(drawerTag, setup.tag);
    setText(setupLabel, setup.label);
    setText(endTitle, setup.bannerTitle);
    setText(endNote, setup.bannerNote);
  }

  // --------------------------------------------------------------- stage ---
  let stageSig = '';
  function syncStage(room, you, lineup) {
    const stage = ctx.game?.stage;
    // Only the lobby on screen stands its lineup: room updates reach this screen while the end
    // screen shows, and the podium is that screen's.
    if (!shown || !stage?.show) return;
    const camoOf = (p) => (p.id === you ? equippedCamo() : p.camo || 'stock');
    const roster = lineup.map((p) => ({ id: p.id, name: p.name, team: p.team, weaponId: p.loadout?.primary || 'kr7', camo: camoOf(p), you: p.id === you, bot: !!p.isBot }));
    const sig = `${room.settings.mapId}|${roster.map((r) => `${r.id}:${r.team}:${r.weaponId}:${r.camo}`).join(',')}`;
    if (sig === stageSig) return;
    stageSig = sig;
    stage.show('lobby', roster);
  }

  // -------------------------------------------------------------- render ---
  function render() {
    const room = ctx.game?.getRoom?.();
    if (!room) return;
    const you = ctx.game.getLocalId();
    const host = !!ctx.game.isHost();
    const isEnding = room.phase === 'match' && !ctx.game.getMatch();
    const me = room.players.find((p) => p.id === you);
    const sittingOut = isEnding && !!me?.sittingOut;
    const s = room.settings;
    const tdm = s.mode === 'tdm';

    setText(vis, s.isPublic ? 'Public match' : 'Private match');
    setClass(vis, 'st-chip--public', s.isPublic);
    setText(code, room.code);
    setText(title, modeName(s.mode));
    setText(mapName, getMapMeta(s.mapId)?.name || s.mapId);
    setText(rules, `First to ${s.scoreLimit}  /  ${s.timeLimit} min`);

    // the lineup and its plates
    const sides = lobbySides(room, you);
    const { lineup, extra, others } = sides;
    syncStage(room, you, lineup);
    plates.set(lineup.map((p) => lineupPlate(p, you, tdm)));

    // your team's overflow, then the other side
    const strip = sideStrip(room, sides);
    setClass(mates, 'is-hidden', !strip.mates);
    setText(matesCount, strip.matesCount);
    setText(sideName, strip.name);
    setClass(side, 'st-side--enemy', true);
    setText(sideVs, strip.vs);
    setText(sideCount, strip.count);
    setClass(side, 'is-empty', strip.empty);
    const mateRows = extra.map((p) => sideRow(p, { you, host }));
    const rows = others.map((p) => sideRow(p, { you, host }));
    // Rows rebuild only when something but the ping changed (a rebuild drops a kick button's focus
    // and hover); the ping bars are patched in place.
    const rowSig = (r) => `${r.id}:${r.name}:${r.host ? 1 : 0}:${r.bot ? 1 : 0}:${r.level}:${r.ready ? 1 : 0}:${r.bars === null ? '-' : '+'}:${r.kick ? 1 : 0}`;
    const sig = `${strip.open}|${mateRows.map(rowSig).join(',')}|${rows.map(rowSig).join(',')}`;
    if (sig !== sideSig) {
      sideSig = sig;
      pingEls.clear();
      matesList.replaceChildren(...mateRows.map((r, i) => sideRowEl(r, extra[i])));
      sideList.replaceChildren(...rows.map((r, i) => sideRowEl(r, others[i])));
      for (let i = 0; i < strip.open; i++) sideList.append(h('li.st-side__row.is-open', null, [h('span.st-side__open', { text: 'Open slot' })]));
    }
    const patchPing = (r, p) => {
      const bars = pingEls.get(r.id);
      if (!bars) return;
      const level = String(r.bars);
      if (bars.dataset.level !== level) bars.dataset.level = level;
      const title = pingTitle(p);
      if (bars.title !== title) bars.title = title;
    };
    mateRows.forEach((r, i) => patchPing(r, extra[i]));
    rows.forEach((r, i) => patchPing(r, others[i]));
    switchTeam = strip.switchTeam;
    setText(switchLabel, strip.switchLabel);
    setClass(switchBtn, 'is-hidden', !strip.canSwitch);

    // readiness
    const humans = room.players.filter((p) => !p.isBot && !p.isHost);
    const readyCount = humans.filter((p) => p.ready).length;
    const meterNow = humans.map((p) => (p.ready ? 1 : 0)).join('');
    if (meterNow !== meterSig) {
      meterSig = meterNow;
      meter.replaceChildren(...humans.map((p) => h(`i${p.ready ? '.on' : ''}`)));
    }
    setClass(meter, 'is-hidden', humans.length === 0);
    meReady = !!me?.ready;
    const hostName = ctx.game.getPlayerName(room.hostId) || 'the host';
    const summary = readySummary(room.players, room.hostId);
    setText(
      status,
      sittingOut
        ? 'Sitting this match out'
        : isEnding
          ? 'Waiting for the last match to end'
          : host
            ? humans.length
              ? `${readyCount} of ${humans.length} ready`
              : summary || `${plural(room.players.length - 1, 'bot', 'bots')} in the room`
            : meReady
              ? `Ready. Waiting for ${hostName}`
              : `${hostName} starts the match`,
    );

    // the call to action
    if (sittingOut) {
      setText(primaryLabel, 'Join match');
      primaryAction = () => emit(EV.UI_PLAY_AGAIN, { name: ctx.settings.get('callsign') || ctx.game.getPlayerName(you) || '' });
    } else if (host) {
      setText(primaryLabel, 'Start match');
      primaryAction = () => emit(EV.UI_START_MATCH, {});
    } else {
      setText(primaryLabel, meReady ? 'Ready' : 'Ready up');
      primaryAction = () => emit(EV.UI_SET_READY, { ready: !meReady });
    }
    primary.disabled = isEnding && !sittingOut;
    setClass(primary, 'is-ready', !host && !sittingOut && meReady);
    setClass(primary, 'is-go', host && !isEnding && humans.length > 0 && readyCount === humans.length);

    // banner (on the screen and in the setup drawer)
    const setup = lobbySetup({ host, isEnding, sittingOut });
    setClass(el, 'is-ending', isEnding);
    setText(bannerTitle, setup.bannerTitle);
    setText(bannerNote, setup.bannerNote);

    syncSetup(room, setup);
  }

  const el = h('div.sh-screen.st-screen.st-lobby', null, [
    h('div.st-shade.st-shade--top'),
    h('div.st-shade.st-shade--bottom'),
    h('div.st-shade.st-shade--side'),
    plates.el,
    head,
    nav,
    banner,
    side,
    h('div.st-dock', null, [kit, chat]),
    cta,
    drawer,
  ]);

  function onKey(e) {
    if (!shown || e.defaultPrevented) return;
    if (e.key === 'Escape' && drawerOpen) {
      e.preventDefault();
      e.stopPropagation();
      toggleDrawer(false);
      return;
    }
    const typing = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (e.key === 'Enter' && !typing && (document.activeElement === document.body || !document.activeElement)) {
      e.preventDefault();
      chatInput.focus();
    }
  }

  const offs = [
    ctx.events.on(EV.ROOM_STATE, render),
    ctx.events.on(EV.ROOM_JOINED, render),
    ctx.events.on(EV.HOST_CHANGED, render),
    ctx.events.on(EV.NET_ERROR, () => {
      held.clear();
      render();
    }),
    ctx.events.on(EV.LOADOUT_CHANGED, () => {
      paintKit();
      stageSig = '';
      render();
    }),
    ctx.events.on(EV.PROFILE, () => {
      paintKit();
      stageSig = '';
      render();
    }),
    ctx.events.on(EV.CHAT, addChat),
    ctx.events.on(EV.ROOM_LEFT, () => chatLog.replaceChildren()),
  ];

  return {
    el,
    show() {
      shown = true;
      held.clear();
      stageSig = '';
      sideSig = '';
      toggleDrawer(false, false);
      window.addEventListener('keydown', onKey, true);
      render();
      paintKit();
    },
    update() {
      if (shown) plates.update();
    },
    hide() {
      shown = false;
      window.removeEventListener('keydown', onKey, true);
      controls.mapId.dispose();
      clearTimeout(copiedTimer);
      setText(copyLabel, 'Copy invite');
      plates.clear();
      ctx.game?.stage?.hide?.();
      stageSig = '';
    },
    dispose() {
      window.removeEventListener('keydown', onKey, true);
      for (const off of offs) off();
    },
  };
}
