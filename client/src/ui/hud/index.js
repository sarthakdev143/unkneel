// ctx.hud (CONTRACT 9.13): everything in #layer-hud during a match. This file
// owns the root element, the per-frame sample every widget reads, visibility
// and scaling; each widget lives in its own file and writes to the DOM only
// when the value it shows has changed.

import './hud.css';
import './hudVitals.css';
import './hudCombat.css';
import './hudStatus.css';
import './hudPanels.css';
import './hudBoard.css';
import './hudTouch.css';
import { EV } from '../../../../shared/events.js';
import { kitPanelFor } from '../../../../shared/economy.js';
import { PHASE, TEAM, KNIFE_SLOT, MODE } from '../../../../shared/constants.js';
import { WEAPONS, MELEE } from '../../../../shared/weapons.js';
import { heldGunDef } from '../../../../shared/playerState.js';
import { hudSizeScale, hudScaleFor, HUD_TOUCH_MIN_SCALE } from '../../../../shared/hudSize.js';
import { aimFeel, scopeAlpha } from '../../../../shared/aimFeel.js';
import { h, flag, opacityCell, pulse, textCell, scaleCell, boundKey } from './util.js';
import { createScope } from './scope.js';
import { createDamage } from './damage.js';
import { createCrosshair } from './crosshair.js';
import { createHints } from './hints.js';
import { createPopups } from './popups.js';
import { createStatus } from './status.js';
import { createHeader } from './header.js';
import { createCompass } from './compass.js';
import { createMinimap } from './minimap.js';
import { createPing } from './ping.js';
import { createFeed } from './feed.js';
import { createNetstat } from './netstat.js';
import { createPractice } from './practice.js';
import { createVitals } from './vitals.js';
import { createWeapon } from './weapon.js';
import { createChat } from './chat.js';
import { createDeathCard } from './deathCard.js';
import { createSpectate } from './spectate.js';
import { createScoreboard } from './scoreboard.js';
import { createControlsCard } from './controlsCard.js';
import { createGuidePrompt } from './guide.js';
import { registerHudCommands } from './commands.js';
import { createTouchControls } from '../../input/touchControls.js';

const DEG2RAD = Math.PI / 180;
/** The HUD scale for a canvas of w x h CSS pixels (shared/hudSize.js: the name tags read it too). */
export { hudScaleFor };
/** A flashbang takes the HUD with it: this much of the HUD is gone at full intensity. */
const FLASH_HIDE = 0.94;
const ERROR_GAP_MS = 2000;

const isDead = (S) => S.view.active && !S.view.alive;

export function createHud() {
  /** @type {any} */
  let ctx = null;
  /** @type {HTMLElement|null} */
  let root = null;
  /** Set by dispose(): a lazy chunk that lands afterwards must add nothing. */
  let disposed = false;
  /**
   * Bumped by dispose(): a lazy chunk continuation captures the generation it was asked for in, so one
   * that lands across a dispose→init reuse (tests reuse a hud instance this way) adds nothing to the
   * new incarnation even though init() cleared `disposed`.
   */
  let generation = 0;
  let allowed = true;
  let shown = false;
  let setHidden = null;
  let setFade = null;
  let setTopFade = null;
  let setDead = null;
  let setBehind = null;
  /** The player's HUD size (Settings, `hudSize`): multiplies the canvas scale for everything but the aim point. */
  let size = 1;
  let observer = null;
  let sizeDirty = true;
  let flashUntil = 0;
  let flashFrom = 0;
  let flashLevel = 0;
  /** This match has been paused, or a held lock lost: the lock prompt says resume, not play (A3). */
  let engaged = false;
  /** A LOCAL_DIED since the last spawn: the next LOCAL_SPAWNED is a respawn, and the veil lifts on it. */
  let died = false;
  let veilIn = null;
  const offs = [];
  /** @type {Array<{name: string, widget: any, failedAt: number}>} */
  const widgets = [];
  const named = {};
  /**
   * Each lazy chunk's add() once its module has landed, keyed by chunk: a settled import
   * never runs its continuation again, so init() runs these after a dispose→init reuse
   * (the A5 pattern in tests/hud-widgets.test.js) or the chunk would never build again.
   * @type {Map<string, () => void>}
   */
  const landed = new Map();
  /** The generation each landed key was last built in: a chunk lands once per incarnation. */
  const landedGen = new Map();
  function adopt(key, addNow) {
    landed.set(key, addNow);
    if (landedGen.get(key) === generation) return; // already built this incarnation (init replayed it)
    landedGen.set(key, generation);
    addNow();
  }

  /**
   * The progression lane (lane.js: the challenge toast and the level stamp): a chunk of its own, loaded with
   * the first CHALLENGE_TICK or LEVEL_UP (progression); what came meanwhile waits in hud.ticksDue / hud.levelDue.
   */
  let laneLoad = null;
  function loadLane() {
    const gen = generation;
    laneLoad ||= import('./lane.js').then(
      (m) => {
        if (gen !== generation) return; // an older incarnation's ask: its widgets belong to it
        const kit = { h, flag, scaleCell, textCell, pulse };
        // The stamp first: on a frame that brings both a level and a tick, it takes the lane before the toast
        // would show (the toast then waits, its sound with it).
        adopt('lane', () => {
          add('level', (hh) => m.createLevelStamp(hh, kit));
          add('progressToast', (hh) => m.createProgressToast(hh, kit));
        });
      },
      (err) => {
        laneLoad = null;
        ctx.debug?.reportError('hud.lane', err);
      },
    );
    return laneLoad;
  }

  /** The killcam's frame (7.5): a chunk of its own, asked for with the first online match. */
  let killcamLoad = null;
  function loadKillcam() {
    const gen = generation;
    killcamLoad ||= import('./killcam.js').then(
      (m) => {
        if (gen !== generation) return;
        adopt('killcam', () => add('killcam', (host) => m.createKillcam(host, { h, flag, textCell, scaleCell, pulse, boundKey })));
      },
      (err) => ctx.debug?.reportError('hud.killcam', err),
    );
  }

  /** MOST WANTED (6.4 "Bounty"): its HUD is a chunk too, loaded with the first online match (Training has no bounty). */
  let bountyLoad = null;
  function loadBounty() {
    const gen = generation;
    bountyLoad ||= import('./bounty.js').then(
      (m) => {
        if (gen !== generation) return;
        adopt('bounty', () => add('bounty', (h) => m.createBounty(h, named.feed, named.minimap)));
      },
      (err) => ctx.debug?.reportError('hud.bounty', err),
    );
    return bountyLoad;
  }

  /** The medal stamp and the killfeed's medal words (6.4 Medals): a chunk of their own, loaded with the first match of any mode. */
  let medalsLoad = null;
  function loadMedals() {
    const gen = generation;
    medalsLoad ||= import('./medals.js').then(
      (m) => {
        if (gen !== generation) return;
        adopt('medals', () => add('medals', (h) => m.createMedals(h, named.feed)));
      },
      (err) => ctx.debug?.reportError('hud.medals', err),
    );
    return medalsLoad;
  }

  /** The bomb (Demolition, 6.10): its line is a chunk of its own, asked for with a Demolition match only. */
  let bombLoad = null;
  function loadBomb() {
    const gen = generation;
    bombLoad ||= import('./bomb.js').then(
      (m) => {
        if (gen !== generation) return;
        adopt('bomb', () => add('bomb', (h) => m.createBomb(h)));
      },
      (err) => ctx.debug?.reportError('hud.bomb', err),
    );
    return bombLoad;
  }

  /** Stronghold's hill (6.11): its line is a chunk of its own, asked for with a Stronghold match only. */
  let siteLoad = null;
  function loadSite() {
    const gen = generation;
    siteLoad ||= import('./site.js').then(
      (m) => {
        if (gen !== generation) return;
        adopt('site', () => add('site', (h) => m.createSite(h)));
      },
      (err) => ctx.debug?.reportError('hud.site', err),
    );
    return siteLoad;
  }

  /** Teammate revive (6.4): its panel is a chunk of its own, asked for with a revive-mode match only (never Deathmatch). */
  let reviveLoad = null;
  function loadRevive() {
    const gen = generation;
    reviveLoad ||= import('./revive.js').then(
      (m) => {
        if (gen !== generation) return;
        adopt('revive', () => add('revive', (h) => m.createRevive(h)));
      },
      (err) => ctx.debug?.reportError('hud.revive', err),
    );
    return reviveLoad;
  }
  const hasRevive = (mode) => mode === MODE.CLASSIC || mode === MODE.DEMOLITION || mode === MODE.STRONGHOLD || mode === MODE.ZOMBIES;


  /** The per-frame sample: filled once in update(), read by every widget. */
  const S = {
    /** k: the canvas scale (crosshair, hit marker, damage arcs, scope); u: k times the HUD size (everything else). */
    now: 0, dt: 0, k: 1, u: 1, dpr: 1, w: 1280, h: 720,
    /** @type {any} */ game: null,
    /** @type {any} */ view: null,
    /** @type {any} */ state: null,
    /** The gun in the hands (WeaponDef); null with the knife out. @type {any} */ def: null,
    /** The knife is in the hands (slot KNIFE_SLOT): there is no gun and no magazine. */
    knife: false,
    alive: false, phase: -1, mode: 'ui', localId: 0, team: TEAM.NONE,
    /** ctx.input.getDevice(): 'kbm' | 'touch' | 'gamepad' (CONTRACT 7.7). */
    device: 'kbm',
    /** Paused or unlocked since this match began: "Click to resume", else "Click to play". */
    engaged: false,
    /** The click-to-play prompt is up (status.js); nothing else stands on its spot (hints.js, firstrun-2). */
    resume: false,
    sinYaw: 0, cosYaw: 1, tanHalfFov: 0.57, focal: 600, scope: 0, chatOpen: false,
    /** The player's aim feel (shared/aimFeel.js), and how strongly the scope is drawn under it (the scope body, the top's fade). */
    feel: aimFeel(), lens: 0,
  };

  const hud = {
    /** @type {any} */ ctx: null,
    S,
    /** @type {HTMLElement} */ root: /** @type {any} */ (null),
    /** @type {HTMLElement} */ fade: /** @type {any} */ (null),
    /** @type {HTMLElement} */ top: /** @type {any} */ (null),
    on(name, fn) {
      offs.push(ctx.events.on(name, fn));
    },
    emit(name, payload) {
      ctx.events.emit(name, payload);
    },
    isShown: () => shown,
    /** Register a mode widget from inside a lazy HUD chunk. */
    addWidget: add,
    /** Frame time for event handlers: events arrive during game.update, before this frame's hud.update. */
    now: () => (ctx.debug && ctx.debug.frame && ctx.debug.frame.now) || performance.now(),
    /** The level stamp holds the progression lane until then (frame time): the challenge toast waits. */
    laneUntil: 0,
    /** A level told (LEVEL_UP) that the level stamp has not shown yet: it may come before its chunk. */
    levelDue: 0,
    /** Challenge ticks (CHALLENGE_TICK) the toast has not taken yet: they may come before its chunk. */
    ticksDue: [],
  };

  function add(name, factory) {
    if (disposed) return;
    try {
      const widget = factory(hud);
      widgets.push({ name, widget, failedAt: -Infinity });
      named[name] = widget;
    } catch (err) {
      // One broken widget must not take the rest of the HUD with it.
      ctx.debug?.reportError(`hud.${name}`, err);
    }
  }

  function measure() {
    sizeDirty = false;
    const canvas = ctx.dom.canvas;
    const w = (canvas && canvas.clientWidth) || window.innerWidth || 1280;
    const hh = (canvas && canvas.clientHeight) || window.innerHeight || 720;
    // A coarse pointer (a landscape phone) gets the higher touch floor, so its labels stay
    // readable; a keyboard/mouse canvas keeps the desktop floor (shared/hudSize.js).
    const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const rounded = Math.round(hudScaleFor(w, hh, coarse ? HUD_TOUCH_MIN_SCALE : undefined) * 100) / 100;
    S.w = w;
    S.h = hh;
    S.dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    if (rounded !== S.k || !root.style.getPropertyValue('--hud-k')) {
      S.k = rounded;
      root.style.setProperty('--hud-k', String(rounded));
      // Thin marks keep an even pixel weight: 2 px up to 1440p, 4 px at 4K; hairlines 1 px, then 2.
      root.style.setProperty('--hud-line', rounded >= 2 ? '4px' : '2px');
      root.style.setProperty('--hud-hair', rounded >= 2 ? '2px' : '1px');
    }
    S.u = Math.round(S.k * size * 100) / 100;
  }

  /** The HUD size from the settings: one write of `--hud-size`; the CSS does the rest, the canvases rebake. */
  function applySize(value) {
    const next = hudSizeScale(value);
    if (next === size && root.style.getPropertyValue('--hud-size')) return;
    size = next;
    root.style.setProperty('--hud-size', String(next));
    sizeDirty = true;
  }

  function resetAll() {
    hud.ticksDue.length = 0;
    hud.levelDue = 0;
    for (const entry of widgets) {
      try {
        entry.widget.reset?.();
      } catch (err) {
        ctx.debug?.reportError(`hud.${entry.name}`, err);
      }
    }
    flashUntil = 0;
  }

  function sample(dt, frame) {
    const game = ctx.game;
    const view = game.getLocalView();
    const state = game.getLocalState();
    S.now = frame && frame.now ? frame.now : performance.now();
    S.dt = dt > 0 ? dt : 0;
    S.game = game;
    S.view = view;
    S.state = state;
    S.alive = view.active && view.alive;
    S.knife = state ? state.slot === KNIFE_SLOT : view.weaponId === MELEE.id;
    S.def = S.knife ? null : (state && heldGunDef(state)) || WEAPONS[view.weaponId] || null;
    S.phase = game.getPhase();
    S.mode = ctx.input ? ctx.input.getMode() : 'game';
    S.device = ctx.input && typeof ctx.input.getDevice === 'function' ? ctx.input.getDevice() : 'kbm';
    S.engaged = engaged;
    S.localId = game.getLocalId();
    S.team = game.getTeamOf(S.localId);
    S.sinYaw = Math.sin(view.yaw);
    S.cosYaw = Math.cos(view.yaw);
    S.tanHalfFov = Math.tan((view.fov || 60) * 0.5 * DEG2RAD);
    S.focal = S.h / 2 / S.tanHalfFov;
    // The killcam's subject through its scope too (7.5): getScopeOverlay answers for it while the replay plays.
    S.scope = S.alive || game.getReplay?.() ? game.getScopeOverlay() : 0;
    S.lens = scopeAlpha(S.scope, S.feel);
    S.chatOpen = !!named.chat && named.chat.isOpen();
    // Unlocked, no panel, alive: one click plays (CONTRACT 7.7). Only for keyboard and mouse: touch and a
    // gamepad never take a lock (A1). Not while dead: the death card owns the screen (it says it itself).
    S.resume = S.mode === 'ui' && S.device === 'kbm' && S.alive && ctx.shell?.getPanel?.() == null && !S.chatOpen;
  }

  function update(dt, frame) {
    if (!root) return;
    const state = ctx.app.getState();
    const game = ctx.game;
    const show = allowed && !!game && (state === 'preround' || state === 'live');
    if (show !== shown) {
      shown = show;
      setHidden(!show);
      // Leaving the match (the end banner belongs to the shell): let go of everything modal.
      if (!show) {
        for (const entry of widgets) {
          try {
            entry.widget.hidden?.();
          } catch (err) {
            ctx.debug?.reportError(`hud.${entry.name}`, err);
          }
        }
      }
    }
    if (!show) return;
    if (sizeDirty) measure();
    sample(dt, frame);
    // Flashbang: the HUD goes with the player's sight and returns as it clears.
    if (flashUntil !== 0) {
      const span = flashUntil - flashFrom;
      const t = span > 0 ? (S.now - flashFrom) / span : 1;
      if (t >= 1) {
        flashUntil = 0;
        setFade(1);
      } else {
        // Hold for the first 40%, then ease back.
        const u = t < 0.4 ? 0 : (t - 0.4) / 0.6;
        setFade(1 - flashLevel * FLASH_HIDE * (1 - u * u * (3 - 2 * u)));
      }
    }

    // Through the scope the top of the lens is clear glass: the header and compass step aside.
    setTopFade(1 - S.lens);
    // Dead: the score popups move up into the space the crosshair left (the death card has theirs).
    setDead(isDead(S));

    for (let i = 0; i < widgets.length; i++) {
      const entry = widgets[i];
      try {
        entry.widget.update(S);
      } catch (err) {
        if (S.now - entry.failedAt > ERROR_GAP_MS) {
          entry.failedAt = S.now;
          ctx.debug?.reportError(`hud.${entry.name}`, err);
        }
      }
    }
  }

  return {
    init(context) {
      ctx = context;
      hud.ctx = ctx;
      disposed = false;
      root = h('div', 'hud-root is-hidden');
      hud.root = root;
      // The respawn veil (polish 3): black over the world, under every widget, lifting in 160 ms.
      veilIn = pulse(h('div', 'hud-veil', root), [{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'linear' });
      hud.fade = h('div', 'hud-fade', root);
      // The corner shading the clusters stand on (hud.css): static, under everything else.
      for (const corner of ['tl', 'tr', 'bl', 'br']) h('div', `hud-scrim hud-scrim--${corner}`, hud.fade);
      hud.top = h('div', 'hud-top', hud.fade);
      setHidden = flag(root, 'is-hidden', true);
      setFade = opacityCell(hud.fade, 1);
      setTopFade = opacityCell(hud.top, 1);
      setDead = flag(root, 'is-dead');
      setBehind = flag(root, 'is-behind');
      applySize(ctx.settings?.get?.('hudSize'));
      ctx.dom.hud.append(root);

      add('scope', createScope);
      add('damage', createDamage);
      add('crosshair', createCrosshair);
      add('hints', createHints);
      add('popups', createPopups);
      add('status', createStatus);
      add('header', createHeader);
      add('compass', createCompass);
      add('minimap', createMinimap);
      add('ping', createPing);
      add('feed', createFeed);
      add('netstat', createNetstat);
      add('practice', createPractice);
      add('vitals', createVitals);
      add('weapon', createWeapon);
      add('chat', createChat);
      add('deathCard', createDeathCard);
      add('spectate', createSpectate);
      add('scoreboard', createScoreboard);
      add('controlsCard', createControlsCard);
      add('guide', createGuidePrompt);
      add('touchControls', createTouchControls);
      // A dispose→init reuse (the A5 pattern): a chunk that landed before the dispose
      // builds again here — its settled import will never re-run the continuation. A chunk
      // that landed in THIS incarnation already built once (adopt), so skip it.
      for (const [key, addNow] of landed) if (landedGen.get(key) !== generation) { landedGen.set(key, generation); addNow(); }

      hud.on(EV.RESIZE, () => {
        sizeDirty = true;
      });
      if (typeof ResizeObserver === 'function') {
        observer = new ResizeObserver(() => {
          sizeDirty = true;
        });
        observer.observe(root);
      }
      hud.on(EV.FLASHED, (p) => {
        flashLevel = Math.max(0, Math.min(1, p.intensity || 0));
        flashFrom = hud.now();
        flashUntil = flashFrom + Math.max(0.2, p.duration || 0) * 1000;
      });
      hud.on(EV.LOCAL_DIED, () => {
        died = true;
      });
      hud.on(EV.LOCAL_SPAWNED, () => {
        flashUntil = 0;
        setFade(1);
        if (died) veilIn.play();
        died = false;
      });
      hud.on(EV.QUALITY_CHANGED, (p) => {
        // Backdrop blur re-samples the 3D frame every frame: the low preset does without it.
        root.classList.toggle('is-lite', !!p && p.preset === 'low');
      });
      // The HUD is the single owner of the loadout key (CONTRACT 9.13).
      hud.on(EV.INPUT_ACTION, (p) => {
        if (p.action !== 'loadout' || !p.down || !shown) return;
        const game = ctx.game;
        if (!game) return;
        const phase = game.getPhase();
        const view = game.getLocalView();
        const dead = view.active && !view.alive;
        // The economy (6.9): in an economy match the kit is bought, not chosen - the key opens the buy
        // board, and the Arsenal is not opened in a match at all.
        const panel = kitPanelFor(game.getMatch()?.mode, ctx.session?.offline);
        // Play of the Match (7.5): the match is over, its Debrief comes next.
        if (game.getReplay?.()?.kind === 'potm') return;
        // Alive in the live round only in the spawn swap window (4.3), while a change still applies at once.
        const swap = view.active && view.alive && (game.getSpawnSwap?.() || 0) > 0;
        if (dead || swap || phase === PHASE.LOADING || phase === PHASE.PREROUND) ctx.events.emit(EV.UI_OPEN_PANEL, { panel });
      });
      hud.on(EV.MATCH_END, () => {
        named.chat?.close();
      });
      hud.on(EV.MATCH_INCOMING, (p) => {
        if (!ctx.session?.offline) loadKillcam();
        if (p?.match && !ctx.session?.offline) loadBounty();
        // The bomb's line comes with the match that has a bomb (Demolition): it is fetched behind the
        // loading screen, so it is there when the round opens.
        if (p?.match?.mode === MODE.DEMOLITION) loadBomb();
        if (p?.match?.mode === MODE.STRONGHOLD) loadSite();
        if (hasRevive(p?.match?.mode)) loadRevive();
        loadMedals();
      });
      // The live level (6.7): the stamp's chunk comes with the first one; the level waits for it.
      hud.on(EV.LEVEL_UP, (p) => {
        hud.levelDue = Math.max(hud.levelDue, p.level);
        loadLane();
      });
      hud.on(EV.CHALLENGE_TICK, (p) => {
        if (!p || (!p.tick && !p.setComplete)) return;
        // The set beat is the server's (setComplete): the toast queues it after the tick that finished it.
        hud.ticksDue.push(p.tick ? { ...p.tick } : { id: '__set', label: '', progress: 1, target: 1, done: true, set: true });
        loadLane();
      });
      hud.on(EV.POINTER_LOCK, (p) => {
        if (p && !p.locked) engaged = true;
      });
      hud.on(EV.UI_PANEL_CHANGED, (p) => {
        if (p && p.panel === 'pause') engaged = true;
        // A panel over the match (the pause, or a page opened from it): the HUD steps back, so the
        // menu sits on the match itself.
        setBehind(!!(p && p.panel));
      });
      S.feel = aimFeel(ctx.settings?.get?.('aimFeel'));
      hud.on(EV.SETTINGS_CHANGED, (p) => {
        if (p && p.key === 'hudSize') applySize(p.value);
        if (p && p.key === 'aimFeel') S.feel = aimFeel(ctx.settings?.get?.('aimFeel'));
      });

      try {
        root.classList.toggle('is-lite', ctx.engine?.getQuality?.()?.preset === 'low' || ctx.params?.quality === 'low');
      } catch {
        // A peer without getQuality: keep the default look.
      }
      registerHudCommands(hud, named);
      if (ctx.params?.nohud) allowed = false;
    },
    onMatchStart(match) {
      if (match && !ctx.session?.offline) loadBounty();
      if (match?.mode === MODE.DEMOLITION) loadBomb();
      if (match?.mode === MODE.STRONGHOLD) loadSite();
      if (hasRevive(match?.mode)) loadRevive();
      if (match) loadMedals();
      engaged = false;
      died = false;
      setBehind(false);
      resetAll();
      sizeDirty = true;
      // Behind the loading screen: the first hold of the scoreboard key only shows it.
      named.scoreboard?.warm?.();
    },
    update,
    onMatchEnd() {
      named.chat?.close();
      resetAll();
    },
    /** Private (tests, dev): the progression lane (the toast and the level stamp), loaded now; resolves once it is in. */
    loadLane,
    /** Private (tests, dev): the MOST WANTED HUD, loaded now; resolves once it is in. */
    loadBounty,
    /** Private (tests, dev): the medal stamp, loaded now; resolves once it is in. */
    loadMedals,
    setVisible(visible) {
      allowed = !!visible;
    },
    dispose() {
      // A new incarnation starts with `disposed` clear (init()), so the guard against a chunk still
      // in flight is the generation; the loader promises go too — they outlive init() as they are,
      // and a re-init would then get an already-run continuation and never add its widgets.
      // init() replays `landed` for what already built; adopt()'s generation dedupe keeps a
      // chunk that lands after that replay from building twice.
      generation++;
      disposed = true;
      laneLoad = null;
      killcamLoad = null;
      bountyLoad = null;
      medalsLoad = null;
      bombLoad = null;
      siteLoad = null;
      reviveLoad = null;
      for (const entry of widgets) {
        try {
          entry.widget.dispose?.();
        } catch (err) {
          ctx.debug?.reportError(`hud.${entry.name}`, err);
        }
      }
      widgets.length = 0;
      for (const off of offs) off();
      offs.length = 0;
      observer?.disconnect();
      observer = null;
      root?.remove();
      root = null;
      shown = false;
    },
  };
}
