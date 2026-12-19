// Home (CONTRACT 9.12), v4 "clean": nine things over the drone flyover, each a real button.
//   - top left, the logo (the logo-mark and wordmark slots, client/public/brand/);
//   - top right, the profile chip (the card with the initial, the name, the level emblem: Profile)
//     and a gear (Settings; Controls and About live there);
//   - lower left, PLAY: the one filled button, the mode's own name and "Quick match" inside it. A press
//     goes straight into a match: PLAY itself reads "FINDING MATCH · 0:07"
//     on one line in its title's row, and a small ✕ at the card's right, on that line, cancels. Its
//     corner carries the mode it plays, and a press on that opens the mode picker (the big cards, one per
//     mode, the chosen one lit): a card chooses, the picker's PLAY plays (2026-12-06, 2026-12-07);
//   - under PLAY a 2 x 2 grid of tiles: LOADOUT (the primary's engine render and name), CHALLENGES
//     (today's three as bars and "2 left · 9h 12m", the time to the 00:00 UTC reset; progression),
//     PRIVATE ROOM (create, or join with a code, in one panel) and TRAINING (the firing range);
//   - under the profile chip, one quiet line: the next unlock, "1,240 XP to Crimson camo", on a small
//     bar (progression: the "one more match" pull);
//   - a guest that has played (any match, XP or held XP) gets one quiet line under the grid: where
//     a guest's progress lives, and to sign in to keep it everywhere when Google sign-in is set up
//     (guest prune honesty; it reads only ProfileView fields, no wire change);
//   - a status line, only when something is wrong (no server, reconnecting, offline);
//   - "Update available · Refresh" under it, only when the server serves a newer client than this
//     tab runs (updateLine.js);
//   - the first session (ui/onboarding.js): PLAY pulses once, the first time Home shows to a browser
//     that has never loaded a match; after a rough first match, one quiet line under the grid
//     suggests Training, once (never a modal).
// Nothing else: no kicker, no sentences, no key hints, no ping, no version.
//
// Keys and a pad (the d-pad arrives as the arrows, B as Esc, A clicks): the arrows walk the
// screen as it is drawn (PLAY, the grid under it, the chip and the gear above); Esc cancels a
// search. The screen opens on PLAY.

import './brand.css';
import './menu.css';
import { EV } from '../../../../shared/events.js';
import { GAME_NAME, MODE_NAMES } from '../../../../shared/constants.js';
import { sanitizeName, squadUrl } from '../../../../shared/protocol.js';
import { ensureSquadCode } from '../../core/squad.js';
import { WEAPONS } from '../../../../shared/weapons.js';
import { sanitizeLoadout } from '../../../../shared/loadouts.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { uiIcon, avatarMark } from './phosphor.js';
import { netStatusView, refreshHintDue, levelTrack, homeStatus, dailyTile, unlockPull, formatClock, inviteTarget, isLoopbackHost } from './model.js';
import { playerCallsign, claimCallsign } from './callsign.js';
import { armClick } from './menuNav.js';
import { createLivingPlate, menuFlyover, coversFlyover, heldByWorld } from './livingPlate.js';
import { REFRESH_HINT } from './copy.js';
import { matchCount } from '../matchCount.js';
import { takePlayPulse, takeTrainingHint, TRAINING_LINE } from '../onboarding.js';
import { createUpdateLine, pollClientUpdate } from './updateLine.js';
import { HOME_MODES, readHomeMode, onHomeMode, modeGlyph } from './homeMode.js';
import { ROOM_REFUSALS } from '../../game/session.js';

const PENDING_MS = 2500;
/** A search at least this long that ends in a match says so with the UI "complete" (polish 3). */
const FOUND_MS = 1000;
// At the app's base (as keyart.js does), so the dev viewer under /dev/ finds it too.
const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';
/** The menu's still, under the flyover until the loop can play (and for reduced motion). */
const PLATE_URL = `${BASE}art/menu.webp`;
/** The identity slots (tools/brandSlots.mjs): the same files boot inlines and the favicon copies. */
export const LOGO_MARK_URL = `${BASE}brand/logo-mark.svg`;
export const WORDMARK_URL = `${BASE}brand/wordmark.svg`;
/** The 40 Hz screen check (model.refreshCap): frames sampled, when, and how often the hint may repeat. */
const REFRESH_SAMPLES = 90;
const REFRESH_DELAY_MS = 6000;
const REFRESH_HINT_KEY = 'bl.refreshHintShown';
/** The last skill tier Home saw (the same browser store style), so a promotion is said once. */
const TIER_KEY = 'bl.lastTier';
/** The server's tier order (`SKILL_TIERS`, server/accounts/rating.js); the label itself comes from the profile. */
const TIER_ORDER = ['Recruit', 'Rising', 'Regular', 'Veteran', 'Apex'];
/**
 * What PLAY does, in one line inside it, under its mode's tag (the card's corner): PLAY is the mode the
 * player chose (CONTRACT 6.4, 9.12; the server's PLAY pool). The corner names PLAY's own mode.
 */
export const PLAY_LINE = 'Quick match';

const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** The logo: the mark and the wordmark, as one image for a screen reader. */
export function logo(cls = '') {
  return h(`div.sh-logo${cls ? `.${cls}` : ''}`, { role: 'img', 'aria-label': GAME_NAME }, [
    h('img.sh-logo__mark', { src: LOGO_MARK_URL, alt: '', draggable: false, decoding: 'async' }),
    h('img.sh-logo__word', { src: WORDMARK_URL, alt: '', draggable: false, decoding: 'async' }),
  ]);
}

export function createMenuScreen(ctx, shell) {
  const emit = (name, payload) => ctx.events.emit(name, payload);
  let attempt = 0;
  let pendingUntil = 0;
  let statusKey = '';
  let clockAt = 0;
  let shownAt = 0;
  /** When Training began opening with Home up (the session offline), 0 otherwise. */
  let openedAt = 0;
  /** True while show() parked the focus on a tile because PLAY waited for the server. */
  let focusFallback = false;

  /** The callsign the game uses (callsign.js): the saved one, the profile's, else this visit's one. */
  const currentName = () => playerCallsign(ctx);
  /** A room request needs a saved name: a nameless player keeps the one the chip showed. */
  const nameToUse = () => claimCallsign(ctx);

  // -------------------------------------------------------------- PLAY ---
  const playLabel = h('span.sh-fill__label', { text: 'Play' });
  const playClock = h('span.sh-home__clock.sh-num');
  const playSub = h('span.sh-fill__sub', { text: PLAY_LINE });
  // The mode PLAY plays (homeMode.js): the browser's own choice, and whoever shows it is told. The
  // picker (panelModes.js) is where it is chosen; PLAY's corner tag shows it and opens the picker.
  let mode = readHomeMode();
  // The mode PLAY plays, in its card's corner (menu.css): the mode's own glyph and its name. A button of
  // its own (it cannot live inside PLAY, a button in a button): a press on it opens the mode picker, where
  // the modes are big cards and the chosen one is lit.
  const modeTagIcon = h('span.sh-home__modeicon', { 'aria-hidden': 'true' });
  const modeTagWord = h('span.sh-home__modeword', { text: MODE_NAMES[mode] });
  const modeTag = h('button.sh-home__mode', { type: 'button', data: { id: 'modes', sound: 'click' } }, [modeTagIcon, modeTagWord, uiIcon('dropdown')]);
  armClick(modeTag, () => shell.openPanel('modes'));
  const quick = h('button.sh-fill.sh-home__play.sh-menu__play', { type: 'button', data: { id: 'play', sound: 'confirm' } }, [h('span.sh-home__playline', null, [playLabel, playClock]), playSub]);
  armClick(quick, () => play());
  // The ✕ sits at PLAY's right, on its line, while a match is being found (a button of its own, never
  // inside PLAY).
  const cancelFind = h('button.sh-home__cancel.is-hidden', { type: 'button', 'aria-label': 'Cancel', title: 'Stop looking for a match', data: { id: 'cancel', sound: 'back' } }, [uiIcon('close')]);
  armClick(cancelFind, () => cancelFinding());

  /** The tag in PLAY's corner: the mode's glyph, its name, and the caret that says it opens. */
  function paintMode() {
    setText(modeTagWord, MODE_NAMES[mode]);
    modeTagIcon.replaceChildren(modeGlyph(mode, 'sh-home__modeglyph'));
    modeTag.setAttribute('aria-label', `Game mode: ${MODE_NAMES[mode]}`);
  }
  paintMode();
  // PLAY and CANCEL take a fresh press only: a held Enter or Space (its auto-repeat) is swallowed, so
  // a key held on PLAY never flips it to CANCEL and back (each flip would be a room request). A pad's A
  // clicks on its press edge only (core/input.js), so it never repeats.
  let swallowSpace = false;
  for (const b of [quick, cancelFind, modeTag]) {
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
  // The first session's one soft glow behind PLAY (a class for one animation, never a loop).
  const pulse = h('span.sh-home__pulse', { 'aria-hidden': 'true' });
  pulse.addEventListener('animationend', () => setClass(pulse, 'is-on', false));
  const playWrap = h('div.sh-home__playwrap', null, [pulse, quick, cancelFind, modeTag]);

  /**
   * PLAY never stops for a name: a nameless player plays under the one the chip shows.
   * @param {Element|null} [from] the button that started it
   */
  function play(from) {
    if (quick.disabled) return;
    // A panel still on its way (a lazy chunk: the Private room) must not open over the search (firstrun-2 review).
    shell.closeAll?.();
    const name = nameToUse();
    setFinding(true, mode, from);
    emit(EV.UI_QUICK_PLAY, { name, mode });
  }
  // "Finding match": a state of PLAY itself (`data-finding` on the screen), with the time it has
  // taken; never a lobby. CANCEL, Esc or pad B, and a refusal bring PLAY back.
  let finding = false;
  let findingSince = 0;
  /** The button that started the search (PLAY, or the picker's PLAY, which is gone by now): the focus goes back to it. */
  let startedBy = quick;
  /** @param {boolean} on @param {string} [which] the mode being found @param {Element|null} [from] the button that started it */
  function setFinding(on, which, from) {
    if (finding === on) return;
    finding = on;
    findingSince = performance.now();
    if (on) el.dataset.finding = '';
    else delete el.dataset.finding;
    setText(playLabel, on ? 'Finding match' : 'Play');
    setText(playClock, on ? '0:00' : '');
    // PLAY's line names the match being found (the tag, in the ✕'s corner, steps aside meanwhile).
    const named = MODE_NAMES[which];
    setText(playSub, on ? (named ? `${named} · Quick match` : PLAY_LINE) : PLAY_LINE);
    setClass(quick, 'is-busy', on);
    syncEnabled(true);
    if (on) {
      startedBy = from || quick;
      focusEl(cancelFind);
    } else if (document.activeElement === cancelFind || document.activeElement === document.body) {
      // Back where the search began, so Enter, Enter, Enter is never the mode row, cancel, PLAY.
      focusEl(!startedBy.disabled ? startedBy : quick.disabled ? firstTile() : quick);
    }
  }
  function cancelFinding() {
    // Training opening (the session offline, Home still up): the ✕ and Esc step back out of it (7.1).
    if (ctx.session?.offline) return emit(EV.UI_LEAVE_ROOM, {});
    if (!finding) return;
    emit(EV.UI_CANCEL_QUICK_PLAY, {});
    setFinding(false);
  }

  // ------------------------------------------------------------- tiles ---
  /** A tile: an icon, a label, and what else it shows. */
  function tile(id, label, iconName, extra = [], onClick) {
    const b = h(`button.sh-tile.sh-home__tile.sh-home__tile--${id}`, { type: 'button', data: { id, sound: 'click' } }, [
      uiIcon(iconName, 'sh-home__icon'),
      h('span.sh-tile__label.sh-home__label', { text: label }),
      ...extra,
    ]);
    armClick(b, onClick);
    return b;
  }
  const gunName = h('span.sh-home__gun');
  const gunArt = h('span.sh-home__art', { 'aria-hidden': 'true' });
  let gunId = '';
  const loadout = tile('loadout', 'Loadout', 'loadout', [gunArt, gunName], () => shell.openPanel('loadout'));
  // Today's three as bars (each its progress, brass when done) and "2 left · 9h 12m" (progression).
  const dayBars = [0, 1, 2].map(() => h('i.sh-home__day', null, [h('b.sh-home__dayfill')]));
  const days = h('span.sh-home__days.is-hidden', { 'aria-hidden': 'true' }, dayBars);
  const dayLine = h('span.sh-home__dayline.is-hidden', { 'aria-hidden': 'true' });
  let dayKey = '';
  const challenges = tile('challenges', 'Challenges', 'challenges', [days, dayLine], () => shell.openPanel('challenges'));
  const room = tile('private', 'Private room', 'room', [], () => shell.openPanel('room'));
  // Training opens in the page (CONTRACT 7.1 UI_TRAINING): no reload, no debug address.
  const training = tile('training', 'Training', 'training', [], () => emit(EV.UI_TRAINING, {}));
  const grid = [
    [loadout, challenges],
    [room, training],
  ];
  const tiles = h('div.sh-home__tiles', { role: 'group', 'aria-label': 'More' }, grid.flat());

  // The squad (6.1): this browser's code, minted once and kept (core/squad.js). A press copies the
  // `?squad=` link a friend opens to join it; Quick Play carries the code itself (session.js), so
  // the group is seated together match after match. One quiet line under the grid, never a panel.
  const squadLabel = h('span.sh-home__squadlabel', { text: 'Squad' });
  let squadCopiedTimer = null;
  // Opened at localhost, the page's own address is no use to anyone else: ask the server (once,
  // ahead of the click, so copying stays inside the click) where the network can reach it
  // (screenLobby.js does the same for its invite links).
  /** @type {string[]|null} */
  let lanLinks = null;
  if (typeof location !== 'undefined' && isLoopbackHost(location.hostname) && typeof fetch === 'function') {
    fetch('/lan.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        lanLinks = Array.isArray(body?.lan) ? body.lan.filter((s) => typeof s === 'string') : [];
      })
      .catch(() => {
        lanLinks = [];
      });
  }
  const squadChip = h('button.sh-home__squad', { type: 'button', data: { id: 'squad', sound: 'click' }, title: 'Copy your squad link: friends opening it stay in your matches' }, [squadLabel]);
  function paintSquad() {
    const code = ensureSquadCode();
    setText(squadLabel, `Squad ${code}`);
    squadChip.setAttribute('aria-label', `Squad ${code}: copy the squad link`);
    return code;
  }
  armClick(squadChip, () => {
    const code = paintSquad();
    const done = () => {
      setText(squadLabel, 'Squad link copied');
      if (squadCopiedTimer) clearTimeout(squadCopiedTimer);
      squadCopiedTimer = setTimeout(() => paintSquad(), 1800);
    };
    const target = inviteTarget(location.origin, location.hostname, lanLinks);
    const url = squadUrl(target.origin, code);
    const manual = () => shell.toast(`Share this link: ${url}`, 'info', 12000);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, manual);
    else manual();
  });
  const firstTile = () => grid.flat().find((b) => !b.disabled) || null;

  function paintKit() {
    const l = sanitizeLoadout(ctx.game?.getLoadout?.() || ctx.settings.get('loadout'));
    setText(gunName, WEAPONS[l.primary]?.name || '');
    if (l.primary !== gunId) {
      gunId = l.primary;
      // The engine's render of the gun (the loadout's art/arsenal set), never an icon.
      gunArt.replaceChildren(h('img.sh-home__render', { src: `${BASE}art/arsenal/${gunId}.webp`, alt: '', draggable: false, decoding: 'async' }));
    }
    loadout.setAttribute('aria-label', `Loadout: ${WEAPONS[l.primary]?.name || ''}`);
  }

  // ---------------------------------------------------- status (only when wrong) ---
  const status = h('p.sh-home__status.is-hidden', { role: 'status' });
  // A newer client on the server (a tab left open across a ship): a press reloads.
  const updateLine = createUpdateLine(ctx, 'sh-home__update');
  // After a rough first match: one quiet line under the grid, once (onboarding.js).
  const trainingHint = h('p.sh-home__hint.is-hidden', { text: TRAINING_LINE });
  // A guest whose play is worth keeping: where it lives, and to sign in to keep it everywhere
  // (guest prune honesty; ProfileView already says kind, xp, heldXp and stats.matches).
  const guestNote = h('p.sh-home__hint.sh-home__guest.is-hidden');

  const main = h('section.sh-home__main.sh-block', { style: '--sh-i: 1', 'aria-label': 'Main menu' }, [status, updateLine.el, playWrap, tiles, squadChip, trainingHint, guestNote]);

  // ------------------------------------------------------ the corner ---
  // The avatar: the profile glyph (avatarMark, as Profile and the lobby: never a letter, firstrun-2) on the
  // equipped player card, a guest's as an account's (guests equip cards); an account without one wears the
  // basic card; a guest who wears none, or no profile yet, the glyph alone.
  const avatar = h('span.sh-home__avatar.sh-card--card_basic', { 'aria-hidden': 'true' }, [avatarMark('sh-home__who')]);
  const chipName = h('span.sh-home__name');
  // The visible skill tier (a label the server derives from the hidden rating; never a number).
  const chipTier = h('span.sh-home__tier.is-hidden');
  const emblemN = h('b.sh-emblem__n');
  // "LV 2": a bare figure in a box said nothing (firstrun-2).
  const emblem = h('span.sh-emblem.sh-home__emblem.is-hidden', { title: '' }, [h('span.sh-home__lv', { text: 'LV' }), emblemN]);
  const profileBtn = h('button.sh-tile.sh-tile--s.sh-home__chip', { type: 'button', data: { id: 'profile', sound: 'click' } }, [avatar, chipName, chipTier, emblem]);
  armClick(profileBtn, () => shell.openPanel('profile'));
  const gear = h('button.sh-tile.sh-tile--s.sh-home__gear', { type: 'button', 'aria-label': 'Settings', title: 'Settings', data: { id: 'settings', sound: 'click' } }, [uiIcon('settings')]);
  armClick(gear, () => shell.openPanel('settings'));
  // A 40 Hz screen's one line (checkRefresh), under the chip: it covers nothing (firstrun-1: a toast sat on Training).
  const screenNote = h('p.sh-home__screen', { role: 'status', text: REFRESH_HINT });
  screenNote.hidden = true;
  // A tier crossed since Home last saw the profile: one line by the pull line (localStorage TIER_KEY).
  const promoteLine = h('p.sh-home__screen.sh-home__promote.is-hidden', { role: 'status' });
  // The next unlock (progression): "1,240 XP to Crimson camo" on a small bar, under the chip.
  const pullText = h('span.sh-home__pulltext');
  const pullFill = h('i.sh-home__pullfill');
  const pullBar = h('span.sh-home__pullbar', { 'aria-hidden': 'true' }, [pullFill]);
  const pull = h('p.sh-home__pull.is-hidden', null, [pullText, pullBar]);
  let pullKey = '';
  let guestKey = '';
  const corner = h('div.sh-home__corner.sh-block', { style: '--sh-i: 0' }, [profileBtn, gear, pull, screenNote, promoteLine]);
  let cardId = 'card_basic';
  let chipKey = '';

  function noteTier(profile) {
    const tier = profile && !profile.degraded && typeof profile.tier === 'string' ? profile.tier : '';
    if (!tier) return;
    let seen = '';
    try {
      seen = localStorage.getItem(TIER_KEY) || '';
    } catch {
      // No storage: every profile reads as first sight, so nothing is announced.
    }
    if (seen === tier) return;
    try {
      localStorage.setItem(TIER_KEY, tier);
    } catch {
      // As above: the line still shows this visit when a previous tier was remembered.
    }
    const before = TIER_ORDER.indexOf(seen);
    const after = TIER_ORDER.indexOf(tier);
    if (before >= 0 && after > before) {
      setText(promoteLine, `Promoted: ${tier}`);
      setClass(promoteLine, 'is-hidden', false);
    } else {
      setClass(promoteLine, 'is-hidden', true);
    }
  }

  function paintChip(profile) {
    const name = currentName();
    const worn = profile?.equipped?.card || '';
    const carded = !!profile && (profile.kind === 'account' || !!worn);
    const card = carded ? worn || 'card_basic' : 'card_basic';
    const level = !profile ? 0 : Number.isFinite(profile.level) ? profile.level : levelTrack(profile.xp).level;
    const tier = profile && typeof profile.tier === 'string' ? profile.tier : '';
    const k = `${name}|${card}|${level}|${carded}|${tier}`;
    if (k === chipKey) return;
    chipKey = k;
    if (card !== cardId) {
      avatar.classList.remove(`sh-card--${cardId}`);
      avatar.classList.add(`sh-card--${card}`);
      cardId = card;
    }
    setClass(avatar, 'is-guest', !carded);
    setText(chipName, name);
    setText(chipTier, tier);
    setClass(chipTier, 'is-hidden', !tier);
    setText(emblemN, level ? String(level) : '');
    setClass(emblem, 'is-hidden', !level);
    emblem.title = level ? `Level ${level}` : '';
    profileBtn.setAttribute('aria-label', `Profile: ${name}${level ? `, level ${level}` : ''}${tier ? `, ${tier} tier` : ''}`);
  }

  // ------------------------------------------------------------ backdrop ---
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
  const flyover = h('div.sh-flyover');
  const backdrop = h('div.sh-menu__backdrop', { 'aria-hidden': 'true' }, [art, flyover, h('div.sh-menu__shade')]);
  const living = createLivingPlate(flyover);
  living.set(menuFlyover());
  // While the backdrop world builds behind Home the still holds (polish 5: the video's start on top of
  // the build's slices made Home's longest frames).
  const holdFlyover = () => living.setHeld(heldByWorld(ctx.app?.isBuildingWorld?.(), performance.now() - shownAt));

  const mark = logo('sh-home__logo sh-menu__mark sh-block');
  mark.style.setProperty('--sh-i', '0');
  // The main column comes first in the document, so Tab starts at PLAY, then the corner.
  const el = h('div.sh-screen.sh-menu.sh-home', null, [backdrop, mark, main, corner]);

  // ------------------------------------------------------------ state ---
  function netView() {
    const net = ctx.net;
    const offline = !!ctx.session?.offline;
    return netStatusView({ status: net ? net.getStatus() : 'idle', attempt, offline, available: !!net || offline, ping: 0 });
  }

  function syncEnabled(force) {
    const now = performance.now();
    const view = netView();
    const pending = now < pendingUntil;
    const account = ctx.game?.getAccountStatus?.()?.status || '';
    const offline = !!ctx.session?.offline;
    // Opening Training is timed from the press (the session going offline), never from Home's show.
    if (!offline) openedAt = 0;
    else if (!openedAt) openedAt = now;
    const line = homeStatus({ view, offline, account, sinceShow: now - (offline ? openedAt : shownAt) });
    const key = `${line}|${view.online}|${pending}|${finding}|${offline}`;
    if (key === statusKey && !force) return;
    statusKey = key;
    setText(status, line);
    setClass(status, 'is-hidden', !line);
    const ready = view.online && !pending;
    // One room request at a time: while a match is being found PLAY waits (the ✕ cancels).
    quick.disabled = !ready || finding;
    modeTag.disabled = !ready || finding;
    room.disabled = finding;
    squadChip.disabled = finding;
    // One range at a time: never while a match is found or while Training opens.
    training.disabled = finding || offline;
    setClass(cancelFind, 'is-hidden', !finding && !offline);
    setClass(quick, 'is-waiting', !view.online && !finding);
    // The server answered: give the focus back to PLAY if it was only parked on a tile.
    if (ready && !finding && focusFallback) {
      const at = document.activeElement;
      if (!at || at === document.body || at === firstTile()) focusEl(quick);
      focusFallback = false;
    }
    if (finding && !view.online) setFinding(false);
  }

  function paintAccount() {
    const profile = ctx.game?.getProfile?.() || null;
    paintChip(profile);
    noteTier(profile);
    const t = dailyTile(profile, Date.now());
    const dk = t ? `${t.fills.map((f) => f.toFixed(3)).join(',')}|${t.done.join(',')}|${t.line}` : '';
    if (dk !== dayKey) {
      dayKey = dk;
      setClass(days, 'is-hidden', !t);
      setClass(dayLine, 'is-hidden', !t);
      dayBars.forEach((bar, i) => {
        setClass(bar, 'is-hidden', !t || i >= t.fills.length);
        if (!t || i >= t.fills.length) return;
        setClass(bar, 'is-done', t.done[i]);
        bar.firstChild.style.transform = `scaleX(${t.fills[i].toFixed(3)})`;
      });
      if (t) setText(dayLine, t.line);
      challenges.setAttribute('aria-label', t ? t.aria : 'Challenges');
    }
    const p = profile ? unlockPull(profile.xp) : null;
    // The next unlock and the next skill tier share the one pull line ("Rising next").
    const nextTier = profile && typeof profile.nextTier === 'string' && profile.nextTier ? profile.nextTier : '';
    const pullLine = [p ? p.text : '', nextTier ? `${nextTier} next` : ''].filter(Boolean).join(' · ');
    const pk = `${pullLine}|${p ? p.fraction.toFixed(3) : ''}`;
    if (pk !== pullKey) {
      pullKey = pk;
      setClass(pull, 'is-hidden', !pullLine);
      setClass(corner, 'has-pull', !!p);
      setClass(pullBar, 'is-hidden', !p);
      if (pullLine) setText(pullText, pullLine);
      if (p) pullFill.style.transform = `scaleX(${p.fraction.toFixed(3)})`;
    }
    // A guest's play lives on this device only until sign-in: say so once it has earned something
    // (a match, XP or held XP), and tell it to sign in only where sign-in is set up.
    const keep = !!profile && profile.kind === 'guest' && !profile.degraded && ((profile.xp || 0) > 0 || (profile.heldXp || 0) > 0 || (profile.stats?.matches || 0) > 0);
    const signin = !!(ctx.game?.getAccountConfig?.()?.google);
    // A degraded store (7.3): say progress is not being saved in the same slot, never a silent reset to a fresh guest.
    const guestLine = profile?.degraded ? 'Progress is not being saved right now.' : keep ? (signin ? 'Guest progress lives on this device — sign in to keep it everywhere' : 'Guest progress lives on this device') : '';
    if (guestLine !== guestKey) {
      guestKey = guestLine;
      setClass(guestNote, 'is-hidden', !guestLine);
      if (guestLine) setText(guestNote, guestLine);
    }
  }

  // ------------------------------------------------------------ keys ---
  // The arrows walk the screen as drawn: PLAY over the grid; the chip and the gear above both.
  function neighbour(from, key) {
    const at = (b) => grid.findIndex((row) => row.includes(b));
    const shown = (b) => b && !b.disabled && !b.classList.contains('is-hidden');
    const top = shown(quick) ? quick : shown(cancelFind) ? cancelFind : null;
    if (from === quick || from === cancelFind || from === modeTag) {
      // PLAY's corner carries the mode tag (menu.css): Right from PLAY reaches it, Left comes back; the
      // grid is under both and the chip above.
      if (from === modeTag) {
        if (key === 'ArrowLeft') return shown(quick) ? quick : null;
        if (key === 'ArrowUp') return profileBtn;
        if (key === 'ArrowDown') return grid[0][0];
        return null;
      }
      if (key === 'ArrowDown') return grid[0][0];
      if (key === 'ArrowUp') return profileBtn;
      if (key === 'ArrowRight' && from === quick) return shown(modeTag) ? modeTag : shown(cancelFind) ? cancelFind : null;
      if (key === 'ArrowLeft' && from === cancelFind && shown(quick)) return quick;
      return null;
    }
    const r = at(from);
    if (r >= 0) {
      const c = grid[r].indexOf(from);
      if (key === 'ArrowLeft') return grid[r][c - 1] || null;
      if (key === 'ArrowRight') return grid[r][c + 1] || null;
      if (key === 'ArrowDown') return grid[r + 1]?.[c] || null;
      if (key === 'ArrowUp') return r > 0 ? grid[r - 1][c] : shown(quick) ? quick : top || profileBtn;
    }
    if (from === profileBtn) {
      if (key === 'ArrowRight') return gear;
      if (key === 'ArrowDown') return top || grid[0][0];
    }
    if (from === gear) {
      if (key === 'ArrowLeft') return profileBtn;
      if (key === 'ArrowDown') return top || grid[0][0];
    }
    // The squad chip is off the arrow walk (a press target under the grid, never reached by arrows);
    // the arrows only leave it upward into the grid, and hold on the screen's bottom edge.
    if (from === squadChip) {
      if (key === 'ArrowUp') return grid[1][0];
      return null;
    }
    return null;
  }
  el.addEventListener('keydown', (e) => {
    if (!ARROWS.has(e.key) || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!e.target || typeof e.target.tagName !== 'string' || e.target.tagName === 'INPUT') return;
    let next = neighbour(e.target, e.key);
    while (next && next.disabled) next = neighbour(next, e.key);
    e.preventDefault();
    e.stopPropagation();
    if (!next) return;
    focusFallback = false;
    focusEl(next);
    shell.sound('hover');
  }, true);
  for (const b of [quick, cancelFind, modeTag, ...grid.flat(), squadChip, profileBtn, gear]) {
    // The pointer and the keys move one selection: hovering a control focuses it.
    b.addEventListener('pointerenter', () => {
      if (b.disabled) return;
      focusFallback = false;
      focusEl(b);
    });
  }

  const offs = [
    // Settings, Controls, Profile or Loadout over the menu: its flyover pauses under them.
    ctx.events.on(EV.UI_PANEL_CHANGED, (p) => living.setCovered(coversFlyover(p?.panel))),
    ctx.events.on(EV.NET_STATUS, (p) => {
      attempt = p.attempt || 0;
      syncEnabled(true);
      paintAccount();
    }),
    ctx.events.on(EV.NET_ERROR, (p) => {
      // Only a refused room request ends a search or the room-request hold: an unsolicited error
      // (the store-outage notice SAVE_DOWN) is no answer to it, and finding must survive it (LOW-3).
      if (!ROOM_REFUSALS.has(p?.code)) return;
      pendingUntil = 0;
      // A refused Quick Play (the server is full, too many tries): PLAY is back.
      setFinding(false);
      syncEnabled(true);
    }),
    ctx.events.on(EV.PROFILE, (p) => {
      // A player without a saved callsign takes the one their profile has (never a generated one).
      const known = sanitizeName(p.profile?.name || '');
      if (known && !sanitizeName(ctx.settings.get('callsign') || '')) emit(EV.UI_SET_SETTING, { key: 'callsign', value: known });
      paintAccount();
      paintKit();
    }),
    ctx.events.on(EV.ACCOUNT_STATUS, () => {
      syncEnabled(true);
      paintAccount();
    }),
    ctx.events.on(EV.LOADOUT_CHANGED, paintKit),
    ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
      if (p.key === 'callsign') paintAccount();
      if (p.key === 'loadout') paintKit();
    }),
    // The mode picker (panelModes.js): its PLAY asks for the match, so Home shows the search as its own
    // PLAY does; the mode it chose is told to the card's corner at once.
    ctx.events.on(EV.UI_QUICK_PLAY, (p) => {
      if (finding || !p?.mode || !HOME_MODES.includes(p.mode)) return;
      setFinding(true, p.mode, null);
    }),
    onHomeMode((id) => {
      mode = id;
      paintMode();
    }),
    // A room request from a panel (Private room) holds PLAY for a moment too.
    ctx.events.on(EV.UI_CREATE_ROOM, () => {
      pendingUntil = performance.now() + PENDING_MS;
    }),
    ctx.events.on(EV.UI_JOIN_ROOM, () => {
      pendingUntil = performance.now() + PENDING_MS;
    }),
  ];

  // A laptop screen left in a 40 Hz power-saving mode caps the game at 40 fps without anyone
  // knowing: measure the frame clock once, while the menu is up, and say so (once ever).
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
      screenNote.hidden = false;
      setTimeout(() => (screenNote.hidden = true), 15000);
    };
    // Give the screen a few seconds to settle before trusting the clock.
    setTimeout(() => requestAnimationFrame(step), REFRESH_DELAY_MS);
  }

  return {
    el,
    /** The logo's place, for the boot's glide (app.js): the mark the splash lands on. */
    logoMark: () => mark.querySelector('.sh-logo__mark'),
    show() {
      menuShown = true;
      shownAt = performance.now();
      living.setCovered(coversFlyover(shell.getPanel?.()));
      holdFlyover();
      living.setActive(true);
      checkRefresh();
      pendingUntil = 0;
      setFinding(false);
      syncEnabled(true);
      paintAccount();
      paintKit();
      paintSquad();
      updateLine.sync();
      // The first session: PLAY's one glow, and the Training line after a rough first match (each once).
      if (takePlayPulse(matchCount())) setClass(pulse, 'is-on', true);
      setClass(trainingHint, 'is-hidden', !takeTrainingHint());
      // A share link opens its join prompt; otherwise PLAY has the focus (a tile while PLAY waits).
      if (ctx.params.room && !shell.isJoinDismissed(ctx.params.room)) shell.openPanel('join');
      else {
        focusFallback = quick.disabled;
        focusEl(quick.disabled ? firstTile() : quick);
      }
    },
    hide() {
      // A match found after a real search (Home gives way to its loading screen): "complete".
      if (finding && performance.now() - findingSince >= FOUND_MS && ctx.app?.getState?.() === 'loading') shell.sound('complete');
      menuShown = false;
      // Its flyover plays on under the next screen's fade in, and goes with the menu (removed).
      living.hold();
    },
    /** Out of the page (the shell, once what came over it has faded in): the flyover is freed. */
    removed() {
      if (!menuShown) living.setActive(false);
    },
    /** Esc (a pad's B) while a match is being found: the cancel. Nothing else to step back from. */
    onEscape() {
      if (finding || ctx.session?.offline) {
        shell.sound('back');
        cancelFinding();
        return true;
      }
      return false;
    },
    update() {
      holdFlyover();
      syncEnabled(false);
      const now = performance.now();
      if (finding) setText(playClock, formatClock(now - findingSince));
      // The badge and the chip follow the profile; a second is plenty.
      if (now - clockAt > 1000) {
        clockAt = now;
        paintAccount();
        // A reconnect's welcome may name a newer client while Home shows, and the page asks what a
        // refresh would load once a minute (a tab left open across a ship).
        pollClientUpdate();
        updateLine.sync();
      }
    },
    dispose() {
      for (const off of offs) off();
      living.dispose();
    },
  };
}
