// Flyovers (client/src/ui/shell/livingPlate.js): a screen's still whose seamless video loop (a
// drone flyover of a map, rendered by tools/flyover) fades in over it once the screen has been
// showing a moment and the video can play through. Players who asked for less motion or less
// data, a refused autoplay and a broken file all keep the still; a hidden tab pauses the video
// and a hidden screen holds none at all. The menu flies a different map each visit, the lobby the
// room's map. The flyovers themselves (client/public/art/flyover) are budgeted here too.

import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createLivingPlate, loopAllowed, LOOP_DELAY_MS, FLYOVERS, FLYOVER_MAX_BYTES, MENU_FLYOVER_MAPS, MENU_FLYOVER_KEY, flyoverFor, menuFlyover, COVERING_PANELS, coversFlyover, FLYOVER_HOLD_MAX_MS, heldByWorld } from '../client/src/ui/shell/livingPlate.js';
import { MAP_IDS, getMapMeta } from '../shared/maps/index.js';
import { installDom } from './support/v3dom.js';
import { EV, createEventBus } from '../shared/events.js';
import { TEAM } from '../shared/constants.js';
import { DEFAULT_LOADOUT } from '../shared/loadouts.js';
import { createSettings } from '../client/src/core/settings.js';
import { PANEL_PLATES } from '../client/src/ui/shell/model.js';
import { parseSheet, computed } from './support/cssCascade.js';

// Declaration pins a built element's cascaded value can judge are driven through the harness
// element + cssCascade (the DS339 hud-widgets pattern): the element must stand in its real
// ancestors and state for the value to read. What stays a pin says so where it stands:
// ::before curtain copy and :has(...) rules (the cascade helper never matches pseudo-elements
// or :has), read off the parsed declarations instead of sheet text.
/** Parsed rules of shell sheets, in the order given (the cascade seam). */
const shellRules = (...names) => names.flatMap((name) => parseSheet(readFileSync(new URL(`../client/src/ui/shell/${name}`, import.meta.url), 'utf8')));

/** Ancestor chain (root first) of a harness node, as cssCascade nodes. */
function chainOf(el) {
  const chain = [];
  for (let n = el; n; n = n.parentElement) chain.unshift({ tag: n.tagName, classes: (n._class || n.className || '').split(/\s+/).filter(Boolean) });
  return chain;
}

/** The cascaded value of `prop` on a harness element, from the real sheets. */
const cssOn = (rules, el, prop) => computed(rules, chainOf(el), prop);

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss
  ? {
      menu: await import('../client/src/ui/shell/screenMenu.js'),
      lobby: await import('../client/src/ui/shell/screenLobby.js'),
      post: await import('../client/src/ui/shell/screenPostmatch.js'),
      profile: await import('../client/src/ui/shell/panelProfile.js'),
      settings: await import('../client/src/ui/shell/panelSettings.js'),
      controls: await import('../client/src/ui/shell/panelControls.js'),
      loadout: await import('../client/src/ui/shell/panelLoadout.js'),
      model: await import('../client/src/ui/shell/model.js'),
      fixtures: await import('../client/src/ui/shell/dev/fixtures.js'),
    }
  : null;

/** What play() rejects with, by `play` option: the DOMException names browsers use. */
const PLAY_ERRORS = { reject: 'NotAllowedError', unsupported: 'NotSupportedError' };

/** A fake document whose <video> elements record play/pause/load, plus hand-driven timers. */
function setup({ play = 'resolve', hidden = false } = {}) {
  const fake = createFakeDom();
  const listeners = {};
  const videos = [];
  const doc = {
    hidden,
    createElement(tag) {
      const el = fake.document.createElement(tag);
      if (tag === 'video') {
        el.calls = [];
        el.play = () => {
          el.calls.push('play');
          if (play === 'resolve') return Promise.resolve();
          const name = typeof play === 'function' ? play(el) : PLAY_ERRORS[play];
          return name ? Promise.reject(Object.assign(new Error(`play() failed: ${name}`), { name })) : Promise.resolve();
        };
        el.pause = () => el.calls.push('pause');
        el.load = () => el.calls.push('load');
        el.removeAttribute = (name) => {
          el.calls.push(`remove:${name}`);
          if (name === 'src') el.src = '';
        };
        videos.push(el);
      }
      return el;
    },
    addEventListener: (type, fn) => (listeners[type] = listeners[type] || []).push(fn),
    removeEventListener: (type, fn) => (listeners[type] = (listeners[type] || []).filter((f) => f !== fn)),
    fire: (type) => (listeners[type] || []).forEach((fn) => fn({ type })),
    listeners,
  };
  const host = fake.document.createElement('div');
  const saved = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const timers = new Map();
  let next = 1;
  globalThis.setTimeout = (fn, ms) => {
    const id = next++;
    timers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearTimeout = (id) => timers.delete(id);
  const env = {
    doc,
    host,
    videos,
    timers,
    /** Runs every pending timer (and any they queue). */
    run() {
      while (timers.size) {
        const [id, t] = timers.entries().next().value;
        timers.delete(id);
        t.fn();
      }
    },
    inHost: () => host.children.filter((c) => c.tagName === 'VIDEO' || c.tagName === 'video'),
    restore() {
      globalThis.setTimeout = saved.setTimeout;
      globalThis.clearTimeout = saved.clearTimeout;
    },
  };
  return env;
}

const OK = { reducedMotion: false, saveData: false, effectiveType: '4g' };
const tick = () => new Promise((r) => saved.setImmediate(r));
const saved = { setImmediate: globalThis.setImmediate };

/**
 * The screens on tests/support/v3dom.js: playable <video> elements are recorded (livingPlate refuses
 * an inert video) and the timers are ours to run and cancel (v3dom's queue cannot cancel a cleared
 * timeout, and has no interval). localStorage is a fresh empty store so Home's visit is the first.
 */
function screenDom() {
  const dom = installDom();
  const savedIntervals = { setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };
  let prevStorage;
  let hadStorage = false;
  try {
    hadStorage = 'localStorage' in globalThis;
    prevStorage = globalThis.localStorage;
  } catch {
    hadStorage = false;
  }
  globalThis.localStorage = { data: {}, getItem(k) { return k in this.data ? this.data[k] : null; }, setItem(k, v) { this.data[k] = String(v); }, removeItem(k) { delete this.data[k]; } };
  let next = 1;
  const timers = new Map();
  const intervals = new Map();
  globalThis.setTimeout = (fn, ms) => {
    const id = next++;
    timers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearTimeout = (id) => timers.delete(id);
  globalThis.setInterval = (fn, ms) => {
    const id = next++;
    intervals.set(id, { fn, ms });
    return id;
  };
  globalThis.clearInterval = (id) => intervals.delete(id);
  const videos = [];
  const create = dom.doc.createElement;
  dom.doc.createElement = (tag) => {
    const el = create(tag);
    if (String(tag).toLowerCase() === 'video') {
      el.calls = [];
      el.play = () => {
        el.calls.push('play');
        return Promise.resolve();
      };
      el.pause = () => el.calls.push('pause');
      el.load = () => el.calls.push('load');
      el.removeAttribute = (name) => {
        el.calls.push(`remove:${name}`);
        if (name === 'src') el.src = '';
      };
      videos.push(el);
    }
    return el;
  };
  return {
    dom,
    videos,
    timers,
    intervals,
    /** Runs every pending timer (and any they queue), as setup() does. */
    run() {
      while (timers.size) {
        const [id, t] = timers.entries().next().value;
        timers.delete(id);
        t.fn();
      }
    },
    restore() {
      dom.restore();
      globalThis.setInterval = savedIntervals.setInterval;
      globalThis.clearInterval = savedIntervals.clearInterval;
      try {
        if (hadStorage) globalThis.localStorage = prevStorage;
        else delete globalThis.localStorage;
      } catch {
        /* nothing to put back */
      }
    },
  };
}

const PROFILE = { kind: 'guest', degraded: false, stats: { matches: 4 }, name: 'Vik', level: 1, xp: 0, challenges: [], equipped: {}, owned: [], streak: { days: 1, bonusXp: 0 } };

/** Home on v3dom: its backdrop world is built by `app` (isBuildingWorld / isLoadingWorld). */
function menuScreen(app = {}) {
  const ctx = {
    events: createEventBus(),
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) },
    params: {},
    net: { getStatus: () => 'open', getPing: () => 20, getWelcome: () => null },
    input: { getBindings: () => [] },
    game: { getProfile: () => PROFILE, getAccountConfig: () => ({ google: '', support: '' }), getAccountStatus: () => ({ status: 'guest' }), getLoadout: () => null },
    app,
  };
  return mod.menu.createMenuScreen(ctx, { sound() {}, toast() {}, openPanel() {}, isJoinDismissed: () => false, getPanel: () => null });
}

/** Settings / Controls' ctx: the user settings, the app state (and its build) and an empty binding list. */
function uiCtx(state = 'menu', app = {}) {
  const events = createEventBus();
  const defaults = createSettings({}).defaults;
  const values = {
    quality: 'auto', fov: 103, volMaster: 0.8, sensitivity: 1, adsSensitivity: 1, invertY: false, gamepadSensitivity: 1, touchSensitivity: 1,
    crosshairStyle: 'auto', crosshairColor: 'white', crosshairOutline: true, crosshairDot: false, hudSize: 'medium', adsToggle: false,
    crouchToggle: false, leanToggle: false, sprintToggle: true, loadout: { primary: 'kr7' },
  };
  events.on(EV.UI_SET_SETTING, (p) => {
    values[p.key] = p.value;
    events.emit(EV.SETTINGS_CHANGED, { key: p.key, value: p.value });
  });
  return {
    events,
    settings: { get: (k) => (k in values ? values[k] : defaults[k]), defaults },
    app: { getState: () => state, ...app },
    game: { getLoadout: () => ({ primary: 'kr7' }), getMatch: () => null, getLocalView: () => null },
    input: { isTouchEnabled: () => false, getDevice: () => 'kbm', getBindings: () => [], keyFor: () => 'G', isBindableCode: () => true, keyLabel: (c) => c },
    audio: { play() {} },
    portal: null,
  };
}

test('living plate: motion and data preferences decide whether a loop may play', () => {
  assert.equal(loopAllowed(OK), true);
  assert.equal(loopAllowed({ ...OK, effectiveType: '' }), true, 'an unknown connection plays');
  assert.equal(loopAllowed({ ...OK, reducedMotion: true }), false, 'prefers-reduced-motion keeps the still');
  assert.equal(loopAllowed({ ...OK, saveData: true }), false, 'Save-Data keeps the still');
  assert.equal(loopAllowed({ ...OK, effectiveType: '2g' }), false);
  assert.equal(loopAllowed({ ...OK, effectiveType: 'slow-2g' }), false);
  assert.equal(loopAllowed(null), false);
});

test('living plate: nothing loads until the screen is showing and has held its still a moment', async () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    assert.equal(e.videos.length, 0, 'not while the screen is not showing');
    lp.setActive(true);
    assert.equal(e.videos.length, 0, 'not at once: the still shows first');
    const [timer] = [...e.timers.values()];
    assert.equal(timer.ms, LOOP_DELAY_MS);
    e.run();
    assert.equal(e.videos.length, 1);
    const v = e.videos[0];
    assert.match(v.src, /art\/flyover\/drydock\.mp4$/);
    assert.ok(e.inHost().includes(v), 'the video goes into the plate');
    for (const a of ['muted', 'loop', 'playsinline']) assert.ok(a in v.attributes, `${a} is set`);
    assert.equal(v.attributes['aria-hidden'], 'true');
    assert.deepEqual(v.calls, ['play']);
    await tick();
    assert.equal(v.classList.contains('is-on'), false, 'playing is not enough: it shows once it can play through');
    assert.equal(e.host.classList.contains('is-on'), false);
    v.fire('canplaythrough');
    assert.equal(v.classList.contains('is-on'), true, 'it fades in on canplaythrough');
    assert.equal(e.host.classList.contains('is-on'), true, 'the layer says a flyover covers the still (the CSS rests the still under it)');
    v.fire('canplaythrough');
    assert.equal(v.calls.filter((c) => c === 'play').length, 1, 'a second canplaythrough changes nothing');
  } finally {
    e.restore();
  }
});

test('living plate: a video that can play through fades in only once its play() is granted', async () => {
  const e = setup();
  try {
    let grant = null;
    const doc = {
      ...e.doc,
      createElement: (tag) => {
        const el = e.doc.createElement(tag);
        if (tag === 'video') {
          el.play = () => {
            el.calls.push('play');
            return new Promise((r) => (grant = r));
          };
        }
        return el;
      },
    };
    const lp = createLivingPlate(e.host, { env: OK, doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    const v = e.videos[0];
    v.fire('canplaythrough');
    await tick();
    assert.equal(v.classList.contains('is-on'), false, 'not before play() is granted');
    grant();
    await tick();
    assert.equal(v.classList.contains('is-on'), true, 'granted after canplaythrough: it fades in then');
  } finally {
    e.restore();
  }
});

test('living plate: reduced motion or Save-Data never creates a video', () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: { ...OK, reducedMotion: true }, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 0);
    const lp2 = createLivingPlate(e.host, { env: { ...OK, saveData: true }, doc: e.doc });
    lp2.set('art/flyover/drydock.mp4');
    lp2.setActive(true);
    e.run();
    assert.equal(e.videos.length, 0);
  } finally {
    e.restore();
  }
});

test('living plate: leaving the screen frees the video (no decoder held through a match)', async () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    const v = e.videos[0];
    v.fire('canplaythrough');
    await tick();
    assert.equal(e.host.classList.contains('is-on'), true);
    lp.setActive(false);
    assert.equal(v.classList.contains('is-on'), false, 'it fades out at once');
    assert.equal(e.host.classList.contains('is-on'), false, 'and the still under it comes back');
    assert.ok(v.calls.includes('pause'));
    e.run();
    assert.ok(v.calls.includes('remove:src'), 'its source is dropped');
    assert.ok(v.calls.includes('load'), 'and the decoder released');
    assert.equal(e.inHost().length, 0, 'and the element is gone');
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 2, 'coming back loads it again (from the cache)');
  } finally {
    e.restore();
  }
});

test('living plate: leaving before the delay is up never creates the video', () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    lp.setActive(false);
    e.run();
    assert.equal(e.videos.length, 0);
  } finally {
    e.restore();
  }
});

test('living plate: a refused autoplay keeps the still, and is not retried', async () => {
  const e = setup({ play: 'reject' });
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    await tick();
    e.run();
    assert.equal(e.inHost().length, 0, 'the refused video is dropped');
    lp.setActive(false);
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 1, 'no second attempt this session');
    lp.set('art/flyover/railyard.mp4');
    e.run();
    assert.equal(e.videos.length, 1, 'nor for another map: the browser refuses autoplay, not the file');
  } finally {
    e.restore();
  }
});

test('living plate: a file that cannot play (NotSupportedError) is dropped for good; the other maps still fly', async () => {
  // A 404 or an unplayable codec: the video fires `error` and its play() rejects NotSupportedError.
  const e = setup({ play: (v) => (/railyard/.test(v.src) ? 'NotSupportedError' : null) });
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.setActive(true);
    lp.set('art/flyover/railyard.mp4');
    e.run();
    await tick();
    e.run();
    assert.equal(e.inHost().length, 0, 'the broken file is dropped');
    lp.set('art/flyover/drydock.mp4');
    e.run();
    assert.equal(e.videos.length, 2, 'Drydock still gets its flyover');
    assert.match(e.videos[1].src, /drydock\.mp4$/);
    lp.set('art/flyover/railyard.mp4');
    e.run();
    assert.equal(e.videos.length, 2, 'the broken file is not tried again');
  } finally {
    e.restore();
  }
});

test('living plate: a full-screen panel over the screen pauses the flyover where it is; closing it plays on', async () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    // Covered before the delay is up: nothing loads under the panel.
    lp.setCovered(true);
    e.run();
    assert.equal(e.videos.length, 0, 'nothing loads under a full-screen panel');
    lp.setCovered(false);
    e.run();
    assert.equal(e.videos.length, 1, 'it loads once the panel closes');
    const v = e.videos[0];
    v.fire('canplaythrough');
    await tick();
    lp.setCovered(true);
    e.run();
    assert.deepEqual(v.calls, ['play', 'pause'], 'paused under the panel, its source kept');
    assert.ok(e.inHost().includes(v));
    lp.setCovered(false);
    await tick();
    assert.deepEqual(v.calls, ['play', 'pause', 'play'], 'plays on, no reload');
    assert.equal(v.classList.contains('is-on'), true, 'no second fade');
    lp.dispose();
  } finally {
    e.restore();
  }
});

test('living plate: held while a world is built behind Home, no flyover starts; released, it loads after its delay; a playing one plays on (polish 5)', async () => {
  // Home's backdrop world (7.1 step 4) builds in slices; a video's decoder start and first frame on top
  // of them made the longest frames on Home (1.1-1.5 s, cold). The still holds until the build is done.
  assert.equal(FLYOVER_HOLD_MAX_MS, 10000);
  assert.equal(heldByWorld(true, 0), true, 'a world building: held');
  assert.equal(heldByWorld(true, FLYOVER_HOLD_MAX_MS - 1), true);
  assert.equal(heldByWorld(true, FLYOVER_HOLD_MAX_MS), false, 'never longer than the cap (a build that never ends, a held early world)');
  assert.equal(heldByWorld(false, 0), false, 'no build: not held');
  assert.equal(heldByWorld(undefined, 0), false, 'no app: not held');
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setHeld(true);
    lp.setActive(true);
    assert.equal(e.timers.size, 0, 'no load is scheduled while held');
    e.run();
    assert.equal(e.videos.length, 0, 'nothing loads while held');
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 0, 'still nothing while held');
    lp.setHeld(false);
    const [timer] = [...e.timers.values()];
    assert.equal(timer?.ms, LOOP_DELAY_MS, 'released: it loads after its delay, as when a screen shows');
    e.run();
    assert.equal(e.videos.length, 1);
    const v = e.videos[0];
    v.fire('canplaythrough');
    await tick();
    assert.equal(v.classList.contains('is-on'), true);
    lp.setHeld(true);
    e.run();
    assert.deepEqual(v.calls, ['play'], 'a flyover already playing is not paused by a hold');
    assert.equal(v.classList.contains('is-on'), true);
    // Held while its delay runs: the pending load is cancelled, then comes back on release.
    lp.setHeld(false);
    lp.set('art/flyover/railyard.mp4');
    lp.setHeld(true);
    e.run();
    assert.equal(e.videos.length, 1, 'no second video while held');
    lp.setHeld(false);
    e.run();
    assert.equal(e.videos.length, 2);
    lp.dispose();
  } finally {
    e.restore();
  }
});

test('flyover hold: Home waits for a world being built on show and every frame after; a world only held for its match (isLoadingWorld) is no build', opts, () => {
  const e = screenDom();
  try {
    let building = true;
    const screen = menuScreen({ isBuildingWorld: () => building, isLoadingWorld: () => true });
    e.dom.doc.body.append(screen.el);
    screen.show();
    e.run();
    assert.equal(e.videos.length, 0, 'a world building: no flyover starts on show');
    const loopTimers = () => [...e.timers.values()].filter((t) => t.ms === LOOP_DELAY_MS);
    assert.equal(loopTimers().length, 0, 'no load is even scheduled');
    // The build ends between frames: Home's own update releases it and the loop loads after its delay.
    building = false;
    screen.update();
    assert.equal(e.videos.length, 0, 'not at once: after the loop delay');
    assert.equal(loopTimers().length, 1, 'the load is scheduled for the loop delay');
    e.run();
    assert.equal(e.videos.length, 1, 'released: it loads');
    assert.match(e.videos[0].src, /art\/flyover\/drydock\.mp4$/);
    screen.dispose();
    // A world already built and held for its match (isLoadingWorld true) is no build: not held on show,
    // and while its delay runs a build starting holds the frame's own check, then its end releases it.
    e.timers.clear();
    building = false;
    const next2 = menuScreen({ isBuildingWorld: () => building, isLoadingWorld: () => true });
    e.dom.doc.body.append(next2.el);
    next2.show();
    assert.equal(loopTimers().length, 1, 'not held for isLoadingWorld: the load is scheduled on show');
    building = true;
    next2.update();
    assert.equal(loopTimers().length, 0, 'a frame while the world builds cancels the pending load');
    e.run();
    assert.equal(e.videos.length, 1, 'nothing starts while held');
    building = false;
    next2.update();
    e.run();
    assert.equal(e.videos.length, 2, 'and the build ending on a frame releases it');
    next2.dispose();
  } finally {
    e.restore();
  }
});

test('flyover: Settings, Controls, Profile and Loadout cover it (full-screen, on their own plate); dialogs and none do not', opts, () => {
  assert.deepEqual([...COVERING_PANELS].sort(), ['controls', 'loadout', 'profile', 'settings']);
  for (const p of COVERING_PANELS) assert.equal(coversFlyover(p), true, p);
  for (const p of ['join', 'signin', 'pause', null, undefined, '']) assert.equal(coversFlyover(p), false, String(p));
  const e = screenDom();
  const plates = [];
  globalThis.Image = class {
    set src(v) {
      plates.push(v);
    }
  };
  try {
    // Settings and Controls are gentle pages: their own ground carries a living plate that flies the map.
    for (const [name, make] of [['Settings', mod.settings.createSettingsPanel], ['Controls', mod.controls.createControlsPanel]]) {
      const panel = make(uiCtx('menu'), { closePanel() {}, toast() {} });
      try {
        assert.ok(panel.el.querySelector('.sh-gentle'), `${name} is a gentle page`);
        assert.ok(panel.el.querySelector('.sh-gentle__ground .sh-flyover'), `${name} stands on its own ground with a flyover`);
        const before = e.videos.length;
        panel.show();
        e.run();
        assert.equal(e.videos.length, before + 1, `${name}'s ground flies the screen's map`);
        assert.match(e.videos.at(-1).src, /art\/flyover\/drydock\.mp4$/);
      } finally {
        panel.dispose();
      }
    }
    // Profile is a full-screen page on the Settings plate (the map art, never blank).
    const prof = mod.fixtures.makeProfile({});
    const profile = mod.profile.createProfilePanel(
      { events: createEventBus(), portal: null, settings: { get: () => 'Vik' }, game: { getProfile: () => prof, getAccountConfig: () => ({ google: '', support: '' }) } },
      { closePanel() {}, openPanel() {}, toast() {} },
    );
    assert.ok(profile.el.querySelector('.sh-ground__plate'), 'Profile stands on its own plate');
    assert.ok(plates.some((s) => s.endsWith(PANEL_PLATES.settings)), 'the Settings plate under it');
    profile.dispose();
    // Loadout always stands on its own plate, even over a match.
    const slots = mod.model.createSlotModel();
    slots.sync(mod.fixtures.makeProfile({ kind: 'guest', level: 1 }), { ...DEFAULT_LOADOUT });
    const loadout = mod.loadout.createLoadoutPanel(
      {
        events: createEventBus(),
        settings: { get: () => undefined },
        game: { getLoadout: () => ({ ...DEFAULT_LOADOUT }), getProfile: () => null, getAccountConfig: () => ({ google: '', support: '' }), getLocalView: () => ({ active: false, alive: true }), getPhase: () => -1, getSpawnSwap: () => 0 },
        session: { offline: false },
        app: { isInMatch: () => false, getState: () => 'menu' },
        engine: { getQuality: () => null },
        weaponModels: null,
        debug: { reportError() {} },
      },
      { closePanel() {}, closeAll() {}, loadoutSlots: slots },
    );
    assert.ok(loadout.el.querySelector('.sh-ground.sh-ground--always'), 'Loadout always stands on its own plate');
    assert.ok(plates.some((s) => s.endsWith(PANEL_PLATES.loadout)), 'the armoury plate under it');
    loadout.dispose();
  } finally {
    e.restore();
  }
});

test('living plate: turning reduced motion on drops the flyover; turning it off brings it back', async () => {
  const e = setup();
  try {
    const mq = { matches: false, listeners: [], addEventListener: (t, fn) => mq.listeners.push(fn), removeEventListener: (t, fn) => (mq.listeners = mq.listeners.filter((f) => f !== fn)) };
    const win = { matchMedia: (q) => (q.includes('reduced-motion') ? mq : null), navigator: {} };
    const lp = createLivingPlate(e.host, { win, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    assert.equal(e.inHost().length, 1);
    mq.matches = true;
    mq.listeners.forEach((fn) => fn({ matches: true }));
    e.run();
    assert.equal(e.inHost().length, 0, 'reduced motion: back to the still at once');
    mq.matches = false;
    mq.listeners.forEach((fn) => fn({ matches: false }));
    e.run();
    assert.equal(e.inHost().length, 1, 'motion allowed again: the flyover returns');
    lp.dispose();
    assert.equal(mq.listeners.length, 0, 'dispose stops listening');
  } finally {
    e.restore();
  }
});

/**
 * A document whose videos behave as browsers do while loading: play() stays pending until
 * `grant()`, and pause() rejects a pending play() with an AbortError. `doc.hidden` is its own.
 */
function loadingDoc(e) {
  return {
    ...e.doc,
    createElement: (tag) => {
      const el = e.doc.createElement(tag);
      if (tag === 'video') {
        let abort = null;
        el.play = () => {
          el.calls.push('play');
          return new Promise((resolve, reject) => {
            el.grant = resolve;
            abort = reject;
          });
        };
        el.pause = () => {
          el.calls.push('pause');
          if (!abort) return;
          const err = new Error('The play() request was interrupted by a call to pause().');
          err.name = 'AbortError';
          abort(err);
          abort = null;
        };
      }
      return el;
    },
  };
}

test('living plate: a map change or a screen left while a flyover loads is not a refusal: the next one flies', async () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: loadingDoc(e) });
    lp.setActive(true);
    lp.set('art/flyover/drydock.mp4');
    e.run();
    assert.equal(e.videos.length, 1);
    // The host picks another map before Drydock's loop could play: its play() is aborted.
    lp.set('art/flyover/railyard.mp4');
    await tick();
    e.run();
    assert.equal(e.videos.length, 2, 'the next map still gets its flyover');
    // The player leaves (Play) and comes back before that one could play.
    lp.setActive(false);
    await tick();
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 3, 'and so does the screen shown again');
    const v = e.videos[2];
    v.grant();
    v.fire('canplaythrough');
    await tick();
    assert.equal(v.classList.contains('is-on'), true);
  } finally {
    e.restore();
  }
});

test('living plate: a tab hidden while the flyover loads plays it on when shown, and it fades in then', async () => {
  const e = setup();
  try {
    const doc = loadingDoc(e);
    const lp = createLivingPlate(e.host, { env: OK, doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    const v = e.videos[0];
    doc.hidden = true;
    e.doc.fire('visibilitychange');
    await tick();
    assert.ok(e.inHost().includes(v), 'paused, kept: the aborted play() is no refusal');
    doc.hidden = false;
    e.doc.fire('visibilitychange');
    assert.deepEqual(v.calls, ['play', 'pause', 'play']);
    v.grant();
    v.fire('canplaythrough');
    await tick();
    assert.equal(v.classList.contains('is-on'), true, 'the play() granted on return reveals it');
  } finally {
    e.restore();
  }
});

test('living plate: a browser without media playback keeps the still, and nothing throws', () => {
  const e = setup();
  try {
    const doc = { ...e.doc, createElement: (tag) => createFakeDom().document.createElement(tag) };
    const lp = createLivingPlate(e.host, { env: OK, doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    assert.doesNotThrow(() => e.run());
    assert.equal(e.inHost().length, 0, 'no inert video left in the plate');
    lp.setActive(false);
    assert.doesNotThrow(() => e.run());
  } finally {
    e.restore();
  }
});

test('living plate: a broken file keeps the still', () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    e.videos[0].fire('error');
    e.run();
    assert.equal(e.inHost().length, 0);
    lp.setActive(false);
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 1, 'that file is not tried again');
  } finally {
    e.restore();
  }
});

test('living plate: a tab opened hidden stays on its still; it starts when the tab comes back', () => {
  const e = setup({ hidden: true });
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 0, 'not in a background tab');
    e.doc.hidden = false;
    e.doc.fire('visibilitychange');
    e.run();
    assert.equal(e.videos.length, 1);
    lp.dispose();
    assert.equal((e.doc.listeners.visibilitychange || []).length, 0, 'dispose drops the listener');
  } finally {
    e.restore();
  }
});

test('living plate: a tab hidden while the delay runs loads nothing until it comes back', () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.doc.hidden = true;
    e.doc.fire('visibilitychange');
    e.run();
    assert.equal(e.videos.length, 0);
    e.doc.hidden = false;
    e.doc.fire('visibilitychange');
    e.run();
    assert.equal(e.videos.length, 1);
    lp.dispose();
  } finally {
    e.restore();
  }
});

test('living plate: hiding the tab pauses the flyover; showing it again plays on (no reload, no second fade)', async () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    const v = e.videos[0];
    v.fire('canplaythrough');
    await tick();
    assert.equal(v.classList.contains('is-on'), true);
    e.doc.hidden = true;
    e.doc.fire('visibilitychange');
    e.run();
    assert.deepEqual(v.calls, ['play', 'pause'], 'paused, its source kept');
    assert.ok(e.inHost().includes(v), 'the element stays');
    e.doc.hidden = false;
    e.doc.fire('visibilitychange');
    e.run();
    await tick();
    assert.deepEqual(v.calls, ['play', 'pause', 'play'], 'plays on');
    assert.equal(e.videos.length, 1, 'the same video');
    assert.equal(v.classList.contains('is-on'), true);
    // Hidden, then the screen left (a match started meanwhile): the paused video is freed.
    e.doc.hidden = true;
    e.doc.fire('visibilitychange');
    lp.setActive(false);
    e.run();
    assert.equal(e.inHost().length, 0);
    e.doc.hidden = false;
    e.doc.fire('visibilitychange');
    e.run();
    assert.equal(e.videos.length, 1, 'nothing comes back for a screen that is not showing');
    lp.dispose();
    assert.equal((e.doc.listeners.visibilitychange || []).length, 0, 'dispose drops the listener');
  } finally {
    e.restore();
  }
});

test('living plate: the next map replaces the flyover; none leaves the still', () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.setActive(true);
    lp.set('art/flyover/drydock.mp4');
    e.run();
    assert.match(e.videos[0].src, /drydock\.mp4$/);
    lp.set('art/flyover/railyard.mp4');
    e.run();
    assert.equal(e.inHost().length, 1);
    assert.match(e.inHost()[0].src, /railyard\.mp4$/);
    lp.set(null);
    e.run();
    assert.equal(e.inHost().length, 0);
  } finally {
    e.restore();
  }
});

test('flyover: Drydock and Railyard have one, each a small H.264 MP4 under its budget; the other maps keep their still', () => {
  // Sandhaven's and Test Range's menu flights still lift over props and graze walls (netplay-camera
  // prints their lifts): tools/flyover renders them once their shots are clean.
  assert.deepEqual(Object.keys(FLYOVERS), ['drydock', 'railyard']);
  assert.equal(flyoverFor('sandhaven'), null);
  assert.equal(flyoverFor('testrange'), null);
  const selectable = MAP_IDS.filter((id) => !getMapMeta(id).devOnly);
  for (const [id, loop] of Object.entries(FLYOVERS)) {
    assert.ok(selectable.includes(id), `${id} is a map players can pick`);
    assert.ok(existsSync(new URL(`../client/public/${loop}`, import.meta.url)), `${loop} is there (no request for a missing file)`);
    assert.equal(loop, `art/flyover/${id}.mp4`);
    const file = new URL(`../client/public/${loop}`, import.meta.url);
    const size = statSync(file).size;
    assert.ok(size <= FLYOVER_MAX_BYTES, `${loop} is ${size} bytes; the budget is ${FLYOVER_MAX_BYTES}`);
    const bytes = readFileSync(file);
    assert.equal(bytes.subarray(4, 8).toString('latin1'), 'ftyp', `${loop} is an MP4`);
    const all = bytes.toString('latin1');
    assert.ok(all.includes('avc1'), `${loop} is H.264 (plays everywhere)`);
    assert.ok(all.indexOf('moov') < all.indexOf('mdat'), `${loop} is faststart (moov before mdat)`);
  }
  assert.ok(FLYOVER_MAX_BYTES <= 8 * 1024 * 1024, 'about 8 MB at most');
  // The key-art loops they replace are gone.
  assert.equal(existsSync(new URL('../client/public/art/loops', import.meta.url)), false, 'no art/loops left to ship');
});

test('flyover: a map without one (or none) leaves the still', () => {
  assert.equal(flyoverFor('drydock'), 'art/flyover/drydock.mp4');
  assert.equal(flyoverFor('nowhere'), null);
  assert.equal(flyoverFor('toString'), null, 'not an inherited key');
  assert.equal(flyoverFor(null), null);
  assert.equal(flyoverFor(undefined), null);
});

/** A storage that keeps strings, like localStorage. */
function memoryStorage(init = {}) {
  const data = { ...init };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
}

test('flyover: the menu flies a different map each visit, in turn, over the maps that have one', () => {
  assert.deepEqual([...MENU_FLYOVER_MAPS], Object.keys(FLYOVERS));
  const store = memoryStorage();
  const seen = [];
  for (let i = 0; i < MENU_FLYOVER_MAPS.length * 2; i++) seen.push(menuFlyover(store));
  const order = MENU_FLYOVER_MAPS.map((id) => FLYOVERS[id]);
  assert.deepEqual(seen, [...order, ...order], 'each visit the next map, round and round');
  assert.equal(store.data[MENU_FLYOVER_KEY], String(MENU_FLYOVER_MAPS.length - 1));
  // Storage from another build, or junk: a valid map, never a throw.
  for (const raw of ['7', '-1', 'x', '1.5', '']) assert.ok(order.includes(menuFlyover(memoryStorage({ [MENU_FLYOVER_KEY]: raw }))), `from ${JSON.stringify(raw)}`);
  const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
  assert.equal(menuFlyover(blocked), order[0], 'blocked storage: the first map');
  assert.equal(menuFlyover(null), order[0]);
});

test('living plate: the menu and the lobby fly over a map; victory and defeat keep their stills; no filter on a playing loop', opts, () => {
  const e = screenDom();
  try {
    const menu = menuScreen();
    e.dom.doc.body.append(menu.el);
    menu.show();
    e.run();
    assert.equal(e.videos.length, 1, 'the menu flies over a map');
    assert.match(e.videos[0].src, /art\/flyover\/drydock\.mp4$/, 'the first menu map');
    // Behavioural (DS344): the built video and its layer, judged through the cascade of the
    // four sheets that style the plates. The position/pointer-events reads are positive
    // controls, so the empty filter/animation reads below cannot pass vacuously.
    const video = e.videos[0];
    const layer = video.parentElement;
    assert.ok(video.classList.contains('sh-living') && layer?.classList.contains('sh-flyover'), 'the menu builds the flyover layer and its video');
    const plateRules = shellRules('shell.css', 'menu.css', 'lobby.css', 'postmatch.css');
    assert.equal(cssOn(plateRules, video, 'position'), 'absolute', 'the sheets really reach the built video');
    assert.equal(cssOn(plateRules, layer, 'pointer-events'), 'none', 'and its layer');
    assert.equal(cssOn(plateRules, video, 'filter'), '', 'no per-frame filter on the video');
    assert.equal(cssOn(plateRules, video, 'backdrop-filter'), '', 'and no glass behind it');
    assert.equal(cssOn(plateRules, layer, 'animation'), '', 'the flyover does not drift (the drone moves)');
    assert.equal(cssOn(plateRules, layer, 'filter'), '', 'and the layer is never filtered');
    menu.dispose();
    // The lobby flies the room's own map: Railyard, not the menu's first.
    const room = {
      code: 'K7M2Q', hostId: 1, phase: 'lobby', maxPlayers: 12,
      settings: { mapId: 'railyard', mode: 'tdm', scoreLimit: 50, timeLimit: 10, botCount: 0, botDifficulty: 'regular', isPublic: false },
      players: [{ id: 1, name: 'Vik', team: TEAM.ALPHA, isBot: false, isHost: true, ping: 24, loaded: true, ready: false, level: 14, title: 'Marksman', card: 'card_dusk', supporter: false, loadout: DEFAULT_LOADOUT }],
    };
    const game = {
      room, getRoom: () => room, getLocalId: () => 1, getPlayerName: () => 'Vik', isHost: () => true, getMatch: () => null,
      getLoadout: () => DEFAULT_LOADOUT, getProfile: () => null,
      getSelectableMaps: () => [{ id: 'drydock', name: 'Drydock', blurb: '' }, { id: 'railyard', name: 'Railyard', blurb: '' }],
    };
    const lobby = mod.lobby.createLobbyScreen(
      { events: createEventBus(), game, net: { getWelcome: () => null }, settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) }, portal: null },
      { toast() {}, sound() {}, openPanel() {}, getPanel: () => null },
    );
    lobby.show();
    e.run();
    assert.equal(e.videos.length, 2, 'the lobby flies over the room\'s map');
    assert.match(e.videos[1].src, /art\/flyover\/railyard\.mp4$/);
    lobby.dispose();
    // The Debrief keeps its still: no flyover element is built at all.
    const rows = [
      { id: 1, name: 'Vik', team: TEAM.ALPHA, kills: 5, deaths: 6, assists: 1, headshots: 0, score: 500, bestStreak: 1 },
      { id: 2, name: 'Rook', team: TEAM.BRAVO, kills: 7, deaths: 5, assists: 0, headshots: 0, score: 700, bestStreak: 2, isBot: true },
    ];
    const result = { matchId: 1, mode: 'tdm', mapId: 'drydock', reason: 'time', durationMs: 600000, teamScores: [30, 41], mvpId: 2, winnerTeam: TEAM.BRAVO, winnerId: 2, draw: false, rows };
    const post = mod.post.createPostmatchScreen(
      {
        events: createEventBus(),
        settings: { get: () => 'Vik' },
        params: { uiSeek: null },
        net: { getStatus: () => 'open', getWelcome: () => null },
        input: { getBindings: () => [] },
        game: {
          getResult: () => result, getLocalId: () => 1, getPlayer: () => null, getPlayerName: () => 'Vik',
          getRoom: () => ({ settings: { isPublic: true }, phase: 'match', players: [{ id: 1, onSummary: true }] }),
          getProgress: () => mod.fixtures.makeProgress({ counted: true }), getProfile: () => PROFILE, getAccountConfig: () => ({ google: '', support: '' }),
        },
        portal: null,
      },
      { sound() {}, openPanel() {} },
    );
    post.show();
    e.run();
    assert.equal(e.videos.length, 2, 'the outcome plates are stills: no flyover');
    assert.equal(post.el.querySelector('.sh-flyover'), null);
    post.dispose();
  } finally {
    e.restore();
  }
});

test('flyover: once a flyover covers it, the still under it stops drifting and is not drawn (no hidden layers to composite)', () => {
  // Kept as a pin (DS344): these rules hang on `.sh-…__backdrop:has(> .sh-flyover.is-on)` —
  // :has() over a sibling subtree the ancestor chain cssCascade walks cannot carry, and the
  // helper never matches :has. Read off the parsed declarations (the DS339 kept-pin shape).
  const rules = shellRules('shell.css', 'menu.css', 'lobby.css');
  const declsFor = (parts) => rules
    .filter((r) => r.selectors.some((sel) => parts.every((p) => sel.includes(p))))
    .flatMap((r) => [...r.decls].map(([prop, d]) => `${prop}:${d.value}`))
    .join(';');
  const on = '.sh-flyover.is-on';
  for (const [what, parts] of [
    ['menu plate', ['.sh-menu__backdrop', on, '.sh-menu__art']],
    ['lobby still', ['.sh-lobby__backdrop', on, '.sh-art']],
  ]) {
    const body = declsFor(parts);
    assert.match(body, /visibility\s*:\s*hidden/, `${what}: not drawn under the flyover`);
    // Hidden only after the flyover's 900 ms fade, so the fade runs from the still, not the ground;
    // shown again at once (the default rule has no visibility delay) under a fading-out flyover.
    assert.match(body, /transition\s*:[^;]*visibility\s+0s\s+(linear\s+)?(900ms|0?\.9s|1s|1000ms)/, `${what}: hides after the fade`);
  }
  for (const [what, parts] of [
    ['menu plate', ['.sh-menu__backdrop', on, '.sh-menu__art']],
    ['lobby still', ['.sh-lobby__backdrop', on, '.sh-art__img']],
  ]) {
    assert.match(declsFor(parts), /animation-play-state\s*:\s*paused/, `${what}: its animation rests`);
  }
});

/** The declarations of the one rule whose selector is exactly `selector` (comments dropped). */
function ruleExactly(css, selector) {
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (m[1].trim().split(/\s*,\s*/).includes(selector)) return m[2];
  }
  return '';
}

/** `opacity <duration> [easing] [delay]` of a rule's transition, in ms: {dur, delay}, or null. */
function opacityTransition(body) {
  const t = /transition\s*:([^;]*)/.exec(body);
  if (!t) return null;
  const part = t[1].split(',').map((s) => s.trim()).find((s) => s.startsWith('opacity'));
  if (!part) return null;
  const times = [...part.matchAll(/(\d*\.?\d+)(ms|s)\b/g)].map(([, n, u]) => Number(n) * (u === 's' ? 1000 : 1));
  return { dur: times[0] ?? 0, delay: times[1] ?? 0 };
}

/** `opacity <duration> …` of a cascaded transition value, in ms: {dur, delay}, or null. */
function opacityTiming(value) {
  const part = value.split(',').map((s) => s.trim()).find((s) => s.startsWith('opacity'));
  if (!part) return null;
  const times = [...part.matchAll(/(\d*\.?\d+)(ms|s)\b/g)].map(([, n, u]) => Number(n) * (u === 's' ? 1000 : 1));
  return { dur: times[0] ?? 0, delay: times[1] ?? 0 };
}

test('flyover: the still and the video are never blended: the change dips through the dark ground (polish 5)', async () => {
  const src = (p) => readFileSync(new URL(`../client/src/ui/shell/${p}`, import.meta.url), 'utf8');
  const css = src('shell.css');
  // Kept as pins below: the curtain is a ::before pseudo-element and the held-frame rules hang
  // on :has(...); cssCascade never matches either (the DS339 kept-pin categories).
  // The layer's curtain: the dark ground, over the still and under the video.
  const curtain = ruleExactly(css, '.sh-flyover::before');
  assert.match(curtain, /content\s*:\s*''/, 'the layer carries a curtain');
  assert.match(curtain, /position\s*:\s*absolute/);
  assert.match(curtain, /inset\s*:\s*0/);
  assert.match(curtain, /background\s*:\s*var\(--bl-color-bg\)/, 'the dark ground');
  assert.match(curtain, /opacity\s*:\s*0\b/, 'up only while a flyover is on');
  const curtainOn = ruleExactly(css, '.sh-flyover.is-on::before');
  assert.match(curtainOn, /opacity\s*:\s*1\b/);
  const down = opacityTransition(curtainOn);
  const lift = opacityTransition(curtain);
  // The video's own steps are behavioural (DS344): the plate the module built, read in its
  // not-yet-through and covering states (the opacity reads prove the sheet reaches it).
  const e = setup();
  let videoIn = null;
  let videoOut = null;
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    const rules = shellRules('shell.css');
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    const v = e.videos[0];
    assert.ok(v?.classList.contains('sh-living'), 'the plate builds its video');
    await tick();
    assert.equal(cssOn(rules, v, 'opacity'), '0', 'before it plays through the video is transparent');
    videoOut = opacityTiming(cssOn(rules, v, 'transition'));
    v.fire('canplaythrough');
    assert.ok(v.classList.contains('is-on'), 'through: the video covers the still');
    assert.equal(cssOn(rules, v, 'opacity'), '1', 'and is the picture');
    videoIn = opacityTiming(cssOn(rules, v, 'transition'));
  } finally {
    e.restore();
  }
  assert.ok(down && videoIn && videoOut && lift, 'each step has its opacity transition');
  // In: the curtain covers the still first, and only then does the video fade in over it.
  assert.equal(down.delay, 0, 'the curtain starts at once');
  assert.ok(down.dur > 0 && down.dur <= 300, `the curtain covers the still within 300 ms (${down.dur})`);
  assert.ok(videoIn.delay >= down.dur, `the video waits for the curtain (${videoIn.delay} >= ${down.dur})`);
  // The still is put away at 900 ms (the rule above): by then the video is fully in.
  assert.ok(videoIn.delay + videoIn.dur <= 900, `in within 900 ms (${videoIn.delay} + ${videoIn.dur})`);
  // Out: the video goes over the curtain first, then the curtain lifts off the still.
  assert.equal(videoOut.delay, 0);
  assert.ok(lift.delay >= videoOut.dur, `the curtain lifts after the video is gone (${lift.delay} >= ${videoOut.dur})`);
  assert.ok(videoOut.dur <= 900, 'gone before its element is removed (FADE_MS)');
  // The curtain is not composited once the video covers it, and is back at once when it goes.
  assert.match(curtainOn, /visibility\s*:\s*hidden/);
  assert.match(curtainOn, /transition\s*:[^;]*visibility\s+0s\s+(linear\s+)?(900ms|0?\.9s)/);
  assert.doesNotMatch(curtain, /visibility\s*:\s*hidden/);
  // Settings' ground fading in over its held frame (a frame of the same flight) keeps its crossfade.
  const gentle = css;
  const held = '.sh-gentle__ground:has(> .sh-gentle__hold:not([hidden])) > .sh-flyover';
  assert.match(ruleExactly(gentle, `${held}::before`), /content\s*:\s*none/, 'no curtain over a held frame');
  const cross = opacityTransition(ruleExactly(gentle, `${held} > .sh-living.is-on`));
  assert.ok(cross && cross.delay === 0 && cross.dur === 900, 'a plain 900 ms crossfade from the held frame');
});

test('flyover hold (review of polish 5): the Settings / Controls ground waits for a world being built, keeps looking while it shows, never for a built one only held for its match', opts, () => {
  const e = screenDom();
  try {
    let building = true;
    const panel = mod.settings.createSettingsPanel(uiCtx('menu', { isBuildingWorld: () => building, isLoadingWorld: () => true }), { closePanel() {}, toast() {} });
    panel.show();
    e.run();
    assert.equal(e.videos.length, 0, 'a world building: the ground is held on show');
    assert.equal(e.intervals.size, 1, 'it looks again while it shows (Controls has no per-frame update)');
    const poll = [...e.intervals.values()][0].fn;
    // The build ends between frames: the ground's own look releases it and its loop loads after its delay.
    building = false;
    poll();
    e.run();
    assert.equal(e.videos.length, 1, 'released by its look at the world: the ground flies');
    assert.match(e.videos[0].src, /art\/flyover\/drydock\.mp4$/);
    panel.hide();
    assert.equal(e.intervals.size, 0, 'hidden: it stops looking');
    panel.dispose();
    // A world already built and held for its match (isLoadingWorld true) is no build: the ground flies on show.
    const controls = mod.controls.createControlsPanel(uiCtx('menu', { isBuildingWorld: () => false, isLoadingWorld: () => true }), { closePanel() {}, toast() {} });
    controls.show();
    e.run();
    assert.equal(e.videos.length, 2, 'Controls\' ground flies once the world is built, never held for isLoadingWorld');
    controls.dispose();
  } finally {
    e.restore();
  }
});
