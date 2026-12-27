// ctx.shell (CONTRACT 9.12): everything the player sees outside a match, and
// the modal panels over it. Exactly one root screen per app state, a stack of
// panels of which the top one is mounted, and the toasts. The shell talks to
// the rest of the game only through UI_* events and the getters of 9.12.

import './shell.css';
import './panels.css';
import './brand.css';
import { EV } from '../../../../shared/events.js';
import { PHASE } from '../../../../shared/constants.js';
import { errorText } from '../../../../shared/errorText.js';
import { worldVisibleUnder } from '../../../../shared/screens.js';
import { h, focusEl } from './dom.js';
import { createSounds } from './sounds.js';
import { createKeys } from './keys.js';
import { createToasts } from './toasts.js';
import { createNoticeGate } from './notices.js';
import { createIdleNotice } from './idleNotice.js';
import { uiScale, ownTeamKey, createSlotModel, panelGround, panelBackdrop, closeScope, closesOnSpawn, closesOnLive, portalOwnsFullscreen } from './model.js';
import { createMenuScreen } from './screenMenu.js';
import { createLobbyScreen } from './screenLobby.js';
import { createLoadingScreen } from './screenLoading.js';
// The shared column rules ride gentle.css's tail (Tier 5.5 merge): Loading still rides their
// tokens, Loadout and Profile still build on their lines, and the sheet still loads after
// loading.css, so the <=700px --sh-v-edge tie keeps today's outcome.
import { createPostmatchScreen } from './screenPostmatch.js';
import { createDisconnectedScreen } from './screenDisconnected.js';
import { createLoadoutPanel } from './panelLoadout.js';
// Settings and Controls are chunks of their own (LAZY_PANELS, slim-boot), but not their sheet: gentle.css is
// imported here, where panelSettings.js was, so the cascade keeps its order, and the fades it holds (the
// Pause's leave question and the lobby use them too) are there from boot.
import './gentle.css';
import './mobile.css';
import { createPausePanel } from './panelPause.js';
import { warmLayout } from './warm.js';
import { createJoinPanel } from './panelJoin.js';
// Profile is a chunk of its own (LAZY_PANELS), but not its sheet: the profile rules ride
// gentle.css's tail (Tier 5.5 merge), and progress.css holds tokens and rules the whole shell
// uses (the card backgrounds on .sh-root, the camo swatches, the Google button). Progress is
// imported here, where panelProfile.js was, so the cascade keeps its order. (The old comment
// claimed Sign in is styled by profile.css — vestigial: .sh-signin__* has no rules anywhere.)

import './progress.css';
// Challenges and the Private room are chunks of their own too (firstrun-2); their one sheet is here.
import './challenges.css';
// The mode picker (2026-12-07) is a chunk of its own too; its sheet is here, like the others'.
import './modes.css';
import { createSigninPanel } from './panelSignin.js';
import { claimCallsign } from './callsign.js';

const SCREEN_FACTORIES = {
  menu: createMenuScreen,
  lobby: createLobbyScreen,
  loading: createLoadingScreen,
  postmatch: createPostmatchScreen,
  disconnected: createDisconnectedScreen,
};
const PANEL_FACTORIES = {
  loadout: createLoadoutPanel,
  pause: createPausePanel,
  join: createJoinPanel,
  signin: createSigninPanel,
};
/**
 * Panels that are chunks of their own (CONTRACT 9.12): boot does not need them, so they are not in the
 * first load. The shell import()s one the first time it is asked for, and while a match loads.
 * (Exported so a test can stand in a loader that fails.)
 */
export const LAZY_PANELS = {
  profile: () => import('./panelProfile.js').then((m) => m.createProfilePanel),
  challenges: () => import('./panelChallenges.js').then((m) => m.createChallengesPanel),
  room: () => import('./panelRoom.js').then((m) => m.createRoomPanel),
  // The mode picker (2026-12-07): the mode switcher, a chunk of its own like the other Home panels.
  modes: () => import('./panelModes.js').then((m) => m.createModesPanel),
  // The buy board (6.9): the kit a player buys in the buy phase. A chunk of its own like the other
  // panels: boot does not need it, and a match without an economy never asks for it.
  buy: () => import('./panelBuy.js').then((m) => m.createBuyPanel),
  // Graveyard vending (M14): loaded only when a survivor first opens a machine.
  vending: () => import('./panelVending.js').then((m) => m.createVendingPanel),
  // slim-boot: with gentle.js, settingsModel.js and what only they use (Controls' key list is Settings' too).
  settings: () => import('./panelSettings.js').then((m) => m.createSettingsPanel),
  controls: () => import('./panelControls.js').then((m) => m.createControlsPanel),
};
/** What a lazy panel that would not load says; the next press asks for it again. */
export const PANEL_LOAD_FAILED = "Couldn't open that page. Try again.";
/** App states in which each panel may open. */
const PANEL_STATES = {
  loadout: ['menu', 'lobby', 'preround', 'live'],
  // The buy board (6.9): in a match only - the lobby's kit is the Arsenal's.
  buy: ['preround', 'live'],
  vending: ['live'],
  settings: ['menu', 'lobby', 'preround', 'live'],
  controls: ['menu', 'lobby', 'preround', 'live'],
  pause: ['preround', 'live'],
  join: ['menu'],
  profile: ['menu', 'lobby', 'postmatch'],
  signin: ['menu', 'lobby', 'postmatch'],
  challenges: ['menu'],
  room: ['menu'],
  modes: ['menu'],
};
const PAUSE_ESC_GUARD_MS = 150;
/** Home fetches the lazy panels this long after it shows, then when the browser is idle (firstrun-2 review). */
const HOME_WARM_MS = 2000;
/** --bl-dur-base: a hidden view leaves the DOM this long after `hide` (CONTRACT 10.4). */
const LEAVE_MS = 180;

/**
 * Esc over an open panel (CONTRACT 9.12): the panel takes it first when it is in the middle of
 * something (a page, a field being edited, Controls waiting for a key); a held Esc's auto-repeat is
 * swallowed; else the panel closes. @returns {boolean} consumed
 */
export function escapePanel(panel, e, close) {
  if (panel?.onEscape?.()) return true;
  if (e && e.repeat) return true;
  close();
  return true;
}

export function createShell() {
  let ctx = null;
  const screens = {};
  const panels = {};
  /** @type {string[]} open panels, top last; only the top one is mounted */
  const stack = [];
  let screen = null;
  let root = null;
  let overlayRoot = null;
  let screenHost = null;
  let panelHost = null;
  let scrim = null;
  let toasts = null;
  /** Every toast goes through here: a screen change clears the last screen's (notices.js). */
  let notices = null;
  /** The idle kick's countdown (idleNotice.js), over every panel. */
  let idle = null;
  let sounds = null;
  let keys = null;
  let resizeObserver = null;
  let chatOpen = false;
  let pauseOpenedAt = -Infinity;
  /** A LOCAL_DIED since the last spawn: the next LOCAL_SPAWNED is a respawn, not a pre-round re-equip. */
  let deathSeen = false;
  /** The loadout board has been up in the live round's spawn swap window (latched at its open, then every frame): it closes with the window (syncSwapBoard). */
  let boardInWindow = false;
  /** The board has been up while the local player was dead (observed state): its respawn closes it (syncSwapBoard). */
  let boardDead = false;
  let blurOn = false;
  let returnFocus = null;
  let dismissedJoin = null;
  /** A lazy panel asked for while its chunk is on its way: it opens when the chunk comes, unless something else was asked for meanwhile. */
  let pendingPanel = null;
  /** Home's settled warm-up of the lazy panels, while it is queued. */
  let homeWarm = 0;
  /** Lazy panel name -> its load; a failed one is forgotten, so the next ask tries again. */
  const panelLoads = {};
  /** Lazy panel name -> its factory, once its chunk is in. */
  const lazyFactories = {};
  const leaving = new Map();
  const offs = [];

  const state = () => ctx.app.getState();
  const inMatch = () => {
    const s = state();
    return s === 'preround' || s === 'live';
  };
  const top = () => (stack.length > 0 ? stack[stack.length - 1] : null);
  const report = (source, err) => ctx.debug?.reportError?.(`shell:${source}`, err);

  // ------------------------------------------------------------ mounting ---
  function mount(view, host, params) {
    const pending = leaving.get(view);
    if (pending) {
      clearTimeout(pending.timer);
      leaving.delete(view);
    }
    view.el.inert = false;
    view.el.classList.remove('is-leaving');
    view.el.classList.add('is-entering');
    // What a full-screen panel stands on (frame.js ground): a plate, or the match behind a scrim.
    // Stamped on the panel itself when it mounts, so one still fading out keeps its own ground
    // when the state changes under it (a match ending closes every panel).
    if (host === panelHost) view.el.dataset.ground = panelGround(state());
    host.append(view.el);
    try {
      view.show(params);
    } catch (err) {
      report('show', err);
    }
    // Commit the entering style, then release it: that is what starts the transition.
    void view.el.offsetWidth;
    view.el.classList.remove('is-entering');
  }

  /**
   * A view leaves: it fades (its blocks) and is taken out after LEAVE_MS, but never while `cover`, the
   * ground of the view that came over it, is still fading in (polish 3 review): a long frame between
   * the two (PLAY AGAIN loads the match in the same task) would let it go under a half-clear screen and
   * show the stale canvas. getAnimations() flushes style, so a fade a long frame held back starts then
   * and is waited for. Gone, the view hears `removed()` (Home's flyover plays until then).
   * @param {any} view @param {Element|null} [cover]
   */
  function unmount(view, cover) {
    if (!view.el.isConnected || leaving.has(view)) return;
    try {
      view.hide();
    } catch (err) {
      report('hide', err);
    }
    view.el.inert = true;
    view.el.classList.add('is-leaving');
    const entry = {};
    const remove = () => {
      if (leaving.get(view) !== entry) return;
      leaving.delete(view);
      view.el.remove();
      view.el.classList.remove('is-leaving');
      try {
        view.removed?.();
      } catch (err) {
        report('removed', err);
      }
    };
    entry.timer = setTimeout(() => {
      const fades = cover?.isConnected && cover.getAnimations ? cover.getAnimations() : [];
      if (fades.length) Promise.allSettled(fades.map((a) => a.finished)).then(remove);
      else remove();
    }, LEAVE_MS);
    leaving.set(view, entry);
  }

  function getScreen(name) {
    if (!SCREEN_FACTORIES[name]) return null;
    if (!screens[name]) screens[name] = SCREEN_FACTORIES[name](ctx, api);
    return screens[name];
  }
  function getPanelView(name) {
    if (!panels[name]) panels[name] = factoryOf(name)(ctx, api);
    return panels[name];
  }

  /** A panel's factory: always for an eager one, once its chunk is in for a lazy one (else null). */
  const factoryOf = (name) => PANEL_FACTORIES[name] || lazyFactories[name] || null;

  /** The chunk of lazy panel `name` (the same load for every ask while it is on its way). @returns {Promise<Function>} its factory */
  function loadPanel(name) {
    if (lazyFactories[name]) return Promise.resolve(lazyFactories[name]);
    if (!panelLoads[name]) {
      const load = Promise.resolve()
        .then(LAZY_PANELS[name])
        .then((factory) => {
          if (typeof factory !== 'function') throw new Error(`${name}: the chunk has no panel factory`);
          lazyFactories[name] = factory;
          return factory;
        });
      panelLoads[name] = load;
      load.catch(() => {
        if (panelLoads[name] === load) delete panelLoads[name];
      });
    }
    return panelLoads[name];
  }

  /**
   * Lazy panel `name` was asked for before its chunk came: it opens when the chunk comes, checked
   * again then (the state, the stack), unless another panel, a close, Esc or a state change came
   * first. A chunk that does not come (offline, a tab open across a server rebuild) says so; the
   * button stays live and the next press asks again.
   */
  function openWhenLoaded(name) {
    pendingPanel = name;
    loadPanel(name).then(
      () => {
        if (pendingPanel !== name || !ctx) return;
        pendingPanel = null;
        openPanel(name);
      },
      (err) => {
        if (pendingPanel !== name || !ctx) return;
        pendingPanel = null;
        report(`panel:${name}`, err);
        notices?.push(PANEL_LOAD_FAILED, 'error');
      },
    );
  }

  /** Fetch the lazy panels' chunks ahead of their first ask (a match loading); a failure is retried on the ask. */
  function warmLazyPanels() {
    for (const name of Object.keys(LAZY_PANELS)) loadPanel(name).catch(() => {});
  }

  /** Home has settled: its own panels' chunks come before a press asks for them (Challenges, Private room). */
  function warmHome() {
    if (homeWarm || Object.keys(LAZY_PANELS).every((n) => lazyFactories[n])) return;
    homeWarm = setTimeout(() => {
      homeWarm = 0;
      const run = () => ctx && warmLazyPanels();
      if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 3000 });
      else run();
    }, HOME_WARM_MS);
  }

  function showScreen(name) {
    if (name === 'menu') warmHome();
    let next = null;
    try {
      next = getScreen(name);
    } catch (err) {
      report(`screen:${name}`, err);
    }
    if (next === screen) return;
    notices.screenChanged();
    if (screen) unmount(screen, next?.ground);
    screen = next;
    if (screen) mount(screen, name === 'disconnected' ? overlayRoot : screenHost);
    // An opaque screen covers the canvas: the engine stops drawing the world under it (CONTRACT 9.4).
    ctx.engine?.setWorldVisible?.(worldVisibleUnder(screen ? name : null));
    syncKeys();
  }

  /**
   * The engine's backdrop blur (soft blur + dim of the world, CONTRACT 9.4) is
   * on while the player reads something that is not the world: an open panel
   * other than the pause menu (which shows the match itself), the end-of-match
   * screen and the disconnected overlay. The shell is its only user, so it also
   * always switches it off again.
   */
  function syncBlur() {
    const s = state();
    const want = panelBackdrop(top()).blur || s === 'postmatch' || s === 'disconnected';
    if (want === blurOn) return;
    blurOn = want;
    ctx.engine?.screenFx?.setBlur?.(want ? 1 : 0);
  }

  // -------------------------------------------------------------- panels ---
  /** Everything that depends on which panel is on top. */
  function announce() {
    const name = top();
    const open = name !== null;
    scrim.classList.toggle('is-active', panelBackdrop(name).scrim);
    screenHost.classList.toggle('is-covered', open);
    screenHost.inert = open;
    syncBlur();
    syncKeys();
    ctx.events.emit(EV.UI_PANEL_CHANGED, { panel: name, blocking: open });
  }

  function openPanel(name) {
    if (name === null || name === undefined) return closeAll();
    if ((!PANEL_FACTORIES[name] && !LAZY_PANELS[name]) || !ctx) return undefined;
    if (!PANEL_STATES[name].includes(state())) return undefined;
    if (ctx.params.nohud && ctx.app.isInMatch()) return undefined;
    if (top() === name) return undefined;
    pendingPanel = null;
    // The window is sampled at the open, not first on the next frame: a hit on the opening frame (or a
    // slow one) shuts it before a frame samples it, and the board would stay up past the window.
    if (name === 'loadout' || name === 'buy') {
      boardInWindow = inMatch() && ctx.game?.getPhase?.() === PHASE.LIVE && (ctx.game?.getSpawnSwap?.() || 0) > 0;
      boardDead = false;
    }
    if (!factoryOf(name)) return openWhenLoaded(name);
    let view = null;
    try {
      view = getPanelView(name);
    } catch (err) {
      report(`panel:${name}`, err);
      return undefined;
    }
    const current = top();
    if (current) unmount(panels[current]);
    else returnFocus = root.contains(document.activeElement) ? document.activeElement : null;
    // Re-opening a panel that is lower in the stack returns to it.
    const at = stack.indexOf(name);
    if (at >= 0) stack.length = at;
    stack.push(name);
    mount(view, panelHost);
    announce();
    focusEl(view.focusTarget?.() || view.el.querySelector('[data-autofocus]') || view.el.querySelector('.sh-dialog') || view.el);
    return undefined;
  }

  /** The RESUME press whose pointer lock core is asking for (resumeWithLock), or null. */
  let resuming = null;

  /**
   * RESUME (a click, Enter, or Esc) on the pause, the last panel, with keyboard and mouse driving and
   * the pointer free (CONTRACT 7.7, 9.12). The pause stays up, RESUME reading "Resuming…", while core
   * asks for the lock (inside Chrome's exit cooldown after the player's Esc it sends nothing until the
   * cooldown ends, then asks once); it closes when the lock is held, so "CLICK TO RESUME" never shows
   * over it. Refused (or dropped: a page opened meanwhile), it stays with RESUME ready: never an
   * unlocked match with no menu. Touch, a pad, autoplay or a lock already held close it at once.
   * @returns {boolean} the close was taken over
   */
  function resumeWithLock() {
    if (!resumeNeedsLock()) return false;
    const input = ctx.input;
    // One press, one request: a second press while core still waits asks nothing more.
    if (resuming && input.isLockPending()) return true;
    const press = {};
    resuming = press;
    panels.pause?.setResuming?.(true);
    let answer;
    try {
      answer = input.requestPointerLock();
    } catch (err) {
      report('resume', err);
      answer = false;
    }
    Promise.resolve(answer).then((ok) => {
      if (resuming !== press) return;
      resuming = null;
      const up = top() === 'pause' && stack.length === 1;
      // Held: the pause goes (fading out still reading "Resuming…"), and its closing asks for nothing more.
      if (ok === true && up) return closePanel(false);
      // Refused or dropped: RESUME ready, focused.
      panels.pause?.setResuming?.(false);
      if (up) focusEl(panels.pause.focusTarget?.() || panels.pause.el);
    });
    return true;
  }

  /** The pause is the last panel of a running match, keyboard and mouse drive and the pointer is free: closing it needs the lock. */
  function resumeNeedsLock() {
    if (top() !== 'pause' || stack.length !== 1 || !inMatch() || ctx.params.autoplay) return false;
    const input = ctx.input;
    return !!input && typeof input.isLockPending === 'function' && input.getDevice?.() === 'kbm' && !input.isPointerLocked?.();
  }

  /**
   * Esc on such a pause (CONTRACT 9.12): Esc is no user activation, so a lock asked for from it could
   * be refused and leave RESUME stuck on "Resuming…". It asks nothing: the pause stays, RESUME takes
   * the focus and says "Click to resume" (Enter or Space on it are activations, and resume).
   */
  function escapeToClick() {
    if (!resumeNeedsLock()) return false;
    if (!resuming) {
      panels.pause?.askForClick?.();
      focusEl(panels.pause?.focusTarget?.() || panels.pause?.el);
    }
    return true;
  }

  /** @param {boolean} byUser the close came from a click or key press */
  function closePanel(byUser) {
    pendingPanel = null;
    if (byUser && resumeWithLock()) return;
    // The board closed while dead: straight back to the death card (and the held respawn), never the Pause.
    if (closeScope(top(), { inMatch: inMatch(), dead: ctx?.game?.getLocalView?.()?.alive === false }) === 'all') return closeEvery(byUser);
    const name = stack.pop();
    if (!name) return;
    unmount(panels[name]);
    const below = top();
    if (below) {
      mount(panels[below], panelHost);
      announce();
      focusEl(panels[below].focusTarget?.() || panels[below].el.querySelector('.sh-dialog') || panels[below].el);
      return;
    }
    announce();
    afterLastPanel(byUser);
  }

  /** @param {boolean} [byUser] a pick that closes the board (the spawn swap, 9.12): the click takes the mouse back */
  /**
   * The board taken up in the spawn swap window (CONTRACT 9.12) is opaque, over a living player whose spawn
   * protection is soon gone: it lasts only as long as the window. The moment the window closes for any
   * reason (damage taken or dealt, the end of SPAWN_SWAP_MS, the life ending) every panel closes and the
   * pointer is asked back (where the browser refuses, the HUD's CLICK TO RESUME). Read every frame while
   * the board is up; the pre-round's board keeps its own rule (closesOnLive).
   */
  function syncSwapBoard() {
    if (!(stack.includes('loadout') || stack.includes('buy')) || !inMatch()) {
      boardInWindow = false;
      boardDead = false;
      return;
    }
    const game = ctx.game;
    if (game?.getPhase?.() !== PHASE.LIVE) return;
    // The respawn observed, not only heard: LOCAL_DIED/LOCAL_SPAWNED ride snapshots, and the net
    // queue drops the oldest past 2 s of backlog (net/index.js), so the pair can be lost whole —
    // deathSeen then never fires (or stays stale) and the board latches over a living player until
    // the window ends, when the expiry close asks for the lock. Alive-after-dead behind the board
    // closes it here on state every snapshot carries (spawnSwap.js carries the same guard).
    const view = game.getLocalView?.();
    if (view?.active && !view.alive) boardDead = true;
    else if (view?.alive && boardDead) {
      boardDead = false;
      deathSeen = false;
      if (closesOnSpawn(stack, { inMatch: inMatch(), afterDeath: true })) closeAll();
      return;
    }
    if ((game.getSpawnSwap?.() || 0) > 0) boardInWindow = true;
    else if (boardInWindow) {
      boardInWindow = false;
      closeEvery(true);
    }
  }

  function closeAll(byUser = false) {
    closeEvery(byUser === true);
  }

  /** @param {boolean} byUser */
  function closeEvery(byUser) {
    pendingPanel = null;
    if (stack.length === 0) return;
    unmount(panels[top()]);
    stack.length = 0;
    announce();
    afterLastPanel(byUser);
  }

  function afterLastPanel(byUser) {
    if (inMatch()) {
      // Nothing of the shell may keep the keyboard during play.
      if (root.contains(document.activeElement)) document.activeElement.blur();
      if (byUser) ctx.events.emit(EV.UI_REQUEST_POINTER_LOCK, {});
    } else if (returnFocus && returnFocus.isConnected) {
      focusEl(returnFocus);
    }
    returnFocus = null;
  }

  /**
   * The Pause and the Loadout board are built, styled and laid out once, hidden, behind the first
   * match's loading screen (CONTRACT 9.12, warm.js): built on the press, the first Esc of a session
   * cost a 70-85 ms frame on an Intel HD 4000, the first board in a match 84 ms. Kept like every
   * panel, they then only have to be shown (the board still fills itself on show).
   */
  let pauseWarm = false;
  function prewarmPause() {
    if (pauseWarm || !panelHost) return;
    pauseWarm = true;
    for (const name of ['pause', 'loadout']) {
      try {
        warmLayout(getPanelView(name).el, panelHost);
      } catch (err) {
        report(`panel:${name}`, err);
      }
    }
  }

  function openPause(fromPointerLock) {
    if (!inMatch() || stack.length > 0 || chatOpen || ctx.params.nohud) return;
    if (fromPointerLock) {
      if (ctx.params.autoplay) return;
      pauseOpenedAt = performance.now();
    }
    openPanel('pause');
    // The match opened it: a quiet toggle (polish 4), never on the way back from a page.
    if (top() === 'pause') sounds.play('toggle');
  }

  // ---------------------------------------------------------------- keys ---
  function syncKeys() {
    keys?.setActive(!!screen || stack.length > 0);
  }

  /** Esc: close the top panel, else let the screen decide. @param {KeyboardEvent} [e] @returns {boolean} consumed */
  function onEscape(e) {
    pendingPanel = null;
    if (stack.length > 0) {
      // Some browsers also deliver the Esc that released the pointer lock (CONTRACT 9.12).
      if (top() === 'pause' && performance.now() - pauseOpenedAt < PAUSE_ESC_GUARD_MS) return true;
      // A held Esc: its first press opened (or closed) a panel; the auto-repeat must not close the next one.
      return escapePanel(panels[top()], e, () => {
        if (escapeToClick()) return;
        sounds.play('back');
        closePanel(true);
      });
    }
    return !!screen?.onEscape?.();
  }

  // --------------------------------------------------------------- scale ---
  function applyScale(width, height) {
    if (!(width > 0) || !(height > 0)) return;
    const k = uiScale(width, height);
    const rule = `${Math.max(1, Math.round(k * 0.75))}px`;
    for (const el of [root, overlayRoot]) {
      el.style.setProperty('--sh-k', String(k));
      el.style.setProperty('--sh-rule', rule);
    }
  }

  /** Names the local player's team on the document root, or clears it. @param {'alpha'|'bravo'|null} key */
  function setOwnTeam(key) {
    const docRoot = typeof document !== 'undefined' ? document.documentElement : null;
    if (!docRoot?.dataset) return;
    if (key) docRoot.dataset.ownTeam = key;
    else delete docRoot.dataset.ownTeam;
  }

  // ------------------------------------------------------------- the API ---
  /** An account's loadout slot (I2): picked once per account, shared with the loadout panel. */
  const loadoutSlots = createSlotModel();

  const api = {
    init(context) {
      ctx = context;
      // A portal that provides fullscreen itself (9.14): the game never asks the browser for the
      // whole screen there. The feature's own switch says so for this session only (never saved):
      // the portal's frame keeps the size the platform gave it, and with it the shell's compact
      // layout (the mode tag's 44 px thumb target, portal-qa's check). Elsewhere the ask stands.
      const portalFullscreen = portalOwnsFullscreen(ctx.portal);
      if (portalFullscreen) ctx.settings?.override?.('fullscreen', false);
      screenHost = h('div.sh-screens');
      scrim = h('div.sh-scrim');
      panelHost = h('div.sh-panels');
      root = h('div.sh-root', null, [screenHost, scrim, panelHost]);
      overlayRoot = h('div.sh-root.sh-root--overlay');
      ctx.dom.shell.append(root);
      ctx.dom.overlay.append(overlayRoot);
      toasts = createToasts(overlayRoot);
      notices = createNoticeGate(toasts);
      // No key of the game's is the platform's here (9.14): the core never asks for the whole screen
      // in such a portal, and a press of the player's own bound Fullscreen action says so instead
      // (the INPUT_ACTION handler below; F itself is tactical and travels untouched).
      idle = createIdleNotice(overlayRoot);
      sounds = createSounds(ctx, [root, overlayRoot]);
      keys = createKeys({
        roots: [root, overlayRoot],
        scope: () => (stack.length > 0 ? panels[top()].el : screen ? screen.el : null),
        onEscape,
        onMove: () => sounds.play('hover'),
      });

      applyScale(root.clientWidth || window.innerWidth, root.clientHeight || window.innerHeight);
      if (typeof ResizeObserver === 'function') {
        resizeObserver = new ResizeObserver(() => applyScale(root.clientWidth, root.clientHeight));
        resizeObserver.observe(root);
      }

      const on = (name, fn) => offs.push(ctx.events.on(name, fn));
      on(EV.RESIZE, (p) => applyScale(p.width, p.height));
      on(EV.APP_STATE, (p) => {
        // Panels belong to the screen they were opened over; only a running match keeps them, and a
        // page on its way with them (slim-boot: Settings asked for over the pre-round's Pause).
        const stays = (p.state === 'preround' || p.state === 'live') && (p.prev === 'preround' || p.prev === 'live');
        if (!stays) pendingPanel = null;
        if (stack.length > 0 && !stays) closeAll();
        // The board taken into the pre-round closes when the round goes live (CONTRACT 9.12).
        if (closesOnLive(p.prev, p.state, stack)) closeAll();
        if (!stays) deathSeen = false;
        // The idle warning belongs to the running match.
        if (p.state !== 'preround' && p.state !== 'live') idle.clear();
        // The room as it stands now, not only as the last ROOM_STATE said (a screen can come up
        // on a room this shell never heard announced).
        setOwnTeam(p.state === 'menu' ? null : ownTeamKey(ctx.game?.getRoom?.(), ctx.game?.getLocalId?.()));
        showScreen(p.state);
        syncBlur();
        if (p.state === 'loading' || p.state === 'preround') prewarmPause();
        // The post-match Match report is a chunk of its own (screenPostmatch import()s it): fetched
        // while the match loads, so it is on the screen from its first frame. A failure is retried there.
        if (p.state === 'loading' || p.state === 'preround') import('./matchReport.js').catch(() => {});
        // So are the lazy panels (Profile opens from the Debrief).
        if (p.state === 'loading' || p.state === 'preround') warmLazyPanels();
      });
      on(EV.POINTER_LOCK, (p) => {
        // core emits this only for a real change, so locked:false is a lost lock (CONTRACT 7.7).
        if (!p.locked) openPause(true);
      });
      on(EV.INPUT_ACTION, (p) => {
        if (p.action === 'pause' && p.down) {
          if (top() === 'pause') closePanel(false);
          else openPause(false);
        }
        if (portalFullscreen && p.action === 'fullscreen' && p.down) notices.push('The platform provides fullscreen here.', 'info');
      });
      on(EV.UI_OPEN_PANEL, (p) => openPanel(p ? p.panel : null));
      on(EV.UI_CHAT_OPEN, (p) => {
        chatOpen = !!p.open;
      });
      // A respawn after a death closes the board wherever it is in the stack (the server held the
      // respawn while it was up, CONTRACT 9.12): a player is never alive behind it.
      on(EV.LOCAL_DIED, () => {
        deathSeen = true;
      });
      on(EV.LOCAL_SPAWNED, () => {
        const afterDeath = deathSeen;
        deathSeen = false;
        if (closesOnSpawn(stack, { inMatch: inMatch(), afterDeath })) closeAll();
      });
      on(EV.TOAST, (p) => {
        // In a portal that provides fullscreen the core's fullscreen hint is wrong: the game never
        // asks there, and a bound Fullscreen press says so instead (above).
        if (portalFullscreen && /fullscreen/i.test(p?.text || '')) return;
        notices.push(p.text, p.kind, p.ms);
      });
      // The server's idle warning: over any panel, counting down; a move lifts it (ms 0).
      on(EV.IDLE_WARNING, (p) => idle.warn(p.ms));
      // The first PROFILE of an account: its saved slot goes in use when this browser's kit is none of them.
      on(EV.PROFILE, (p) => {
        const apply = loadoutSlots.sync(p.profile, ctx.settings?.get?.('loadout'));
        if (apply) ctx.events.emit(EV.UI_SET_LOADOUT, { loadout: apply });
      });
      on(EV.NET_ERROR, (p) => {
        // A version mismatch, and a match whose world could not load, get the full-screen overlay instead of a toast.
        if (p.code !== 'VERSION' && p.code !== 'LOAD_FAILED') notices.push(errorText(p.code, p.message), 'error');
        if (p.code === 'NAME_INVALID' || p.code === 'ROOM_NOT_FOUND' || p.code === 'ROOM_FULL') sounds.play('error');
      });
      on(EV.HOST_CHANGED, (p) => {
        if (p.isYou) notices.push('You are now the host of this room.', 'info');
      });
      // Team colours by relationship (base.css): the room says which team is ours.
      on(EV.ROOM_STATE, (p) => setOwnTeam(ownTeamKey(p.room, p.you)));
      on(EV.ROOM_LEFT, (p) => {
        setOwnTeam(null);
        idle.clear();
        if (p.reason !== 'kicked') return;
        // The summary's safety cap is no punishment: a quiet word, not a warning.
        if (p.kick === 'summary') notices.push('Back at the menu after ten minutes on the results.', 'info');
        else if (p.kick === 'server') notices.push('The server stopped that match. Press Play for another.', 'warn');
        // Idle: no input for IDLE_KICK_MS of live play (warned first), or a lobby nobody touched.
        else if (p.kick === 'idle') notices.push('Removed for inactivity.', 'warn');
        else notices.push('You were removed from the room.', 'warn');
      });
      on(EV.APP_ERROR, (p) => {
        if (ctx.params.debug) notices.push(`${p.source}: ${p.message}`, 'error', 8000);
      });
      // The disconnected overlay listens for the version error from the start (it
      // usually arrives in the same breath as the state change that shows it).
      try {
        getScreen('disconnected');
      } catch (err) {
        report('screen:disconnected', err);
      }
      ctx.debug?.registerCommand?.('shell.toast', (text = 'Test notification', kind = 'info') => notices.push(String(text), kind));
      ctx.debug?.registerCommand?.('shell.panel', (name = null) => openPanel(name || null));
      showScreen(state());
    },

    update(dt, frame) {
      idle?.update();
      if (!screen && stack.length === 0) return;
      syncSwapBoard();
      screen?.update?.(dt, frame);
      const name = top();
      if (name) panels[name].update?.(dt, frame);
    },

    onMatchEnd() {
      try {
        panels.loadout?.release?.();
      } catch (err) {
        report('release', err);
      }
    },

    openPanel,
    getPanel: top,
    /** Resolves once panel `name`'s code is in (at once for a panel in the first load); for tests and tools. */
    panelReady: (name) => (LAZY_PANELS[name] ? loadPanel(name).then(() => undefined) : Promise.resolve()),
    isBlocking: () => stack.length > 0,
    toast: (text, kind = 'info', ms = 4000) => notices?.push(text, kind, ms),
    /** The name a room request goes under, saved (callsign.js): the one Home's chip shows. */
    claimCallsign: () => claimCallsign(ctx),

    // Private to the shell's own screens and panels (CONTRACT 9, intro).
    closePanel,
    closeAll,
    sound: (id) => sounds?.play(id),
    loadoutSlots,
    /** The join prompt for a share link is offered once per code. */
    dismissJoin(code) {
      dismissedJoin = code || null;
    },
    isJoinDismissed: (code) => !!code && code === dismissedJoin,

    dispose() {
      if (!ctx) return;
      for (const off of offs) off();
      offs.length = 0;
      stack.length = 0;
      if (blurOn) ctx.engine?.screenFx?.setBlur?.(0);
      blurOn = false;
      ctx.engine?.setWorldVisible?.(true);
      setOwnTeam(null);
      for (const entry of leaving.values()) clearTimeout(entry.timer);
      leaving.clear();
      clearTimeout(homeWarm);
      homeWarm = 0;
      for (const view of [...Object.values(screens), ...Object.values(panels)]) {
        try {
          if (view.el.isConnected) view.hide();
          view.dispose?.();
        } catch (err) {
          report('dispose', err);
        }
      }
      screen = null;
      resizeObserver?.disconnect();
      keys?.dispose();
      sounds?.dispose();
      toasts?.dispose();
      idle?.dispose();
      root?.remove();
      overlayRoot?.remove();
      ctx = null;
    },
  };
  return api;
}
