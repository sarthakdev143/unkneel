// Flyovers (client/src/ui/shell/livingPlate.js): a screen's still whose seamless video loop (a
// drone flyover of a map, rendered by tools/flyover) fades in over it once the screen has been
// showing a moment and the video can play through. Players who asked for less motion or less
// data, a refused autoplay and a broken file all keep the still; a hidden tab pauses the video
// and a hidden screen holds none at all. The menu flies a different map each visit, the lobby the
// room's map. The flyovers themselves (client/public/art/flyover) are budgeted here too.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createLivingPlate, loopAllowed, LOOP_DELAY_MS, FLYOVERS, FLYOVER_MAX_BYTES, MENU_FLYOVER_MAPS, MENU_FLYOVER_KEY, flyoverFor, menuFlyover, COVERING_PANELS, coversFlyover, FLYOVER_HOLD_MAX_MS, heldByWorld } from '../client/src/ui/shell/livingPlate.js';
import { MAP_IDS, getMapMeta } from '../shared/maps/index.js';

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
  const src = readFileSync(new URL('../client/src/ui/shell/screenMenu.js', import.meta.url), 'utf8');
  const hold = /living\.setHeld\(heldByWorld\(ctx\.app\?\.isBuildingWorld\?\.\(\), performance\.now\(\) - shownAt\)\)/;
  assert.match(src, hold, 'Home holds its flyover while the app builds a world');
  const show = src.slice(src.indexOf('    show() {'), src.indexOf('    hide() {'));
  assert.ok(show.indexOf('holdFlyover()') >= 0 && show.indexOf('holdFlyover()') < show.indexOf('living.setActive(true)'), 'held before the screen asks for its loop');
  const update = src.slice(src.indexOf('    update() {'));
  assert.match(update.slice(0, 200), /holdFlyover\(\)/, 'and every frame after');
});

test('flyover: Settings, Controls, Profile and Loadout cover it (full-screen, on their own plate); dialogs and none do not', () => {
  assert.deepEqual([...COVERING_PANELS].sort(), ['controls', 'loadout', 'profile', 'settings']);
  for (const p of COVERING_PANELS) assert.equal(coversFlyover(p), true, p);
  for (const p of ['join', 'signin', 'pause', null, undefined, '']) assert.equal(coversFlyover(p), false, String(p));
  const src = (p) => readFileSync(new URL(`../client/src/ui/shell/${p}`, import.meta.url), 'utf8');
  assert.ok(src('panelProfile.js').includes('ground({ plate: PANEL_PLATES.settings'), 'Profile is a full-screen page on its own plate');
  // Settings and Controls (v3) stand on their own ground: the same map's still and flyover.
  for (const f of ['panelSettings.js', 'panelControls.js']) assert.match(src(f), /createGentlePage\(/, `${f} is a gentle page`);
  assert.match(src('gentle.js'), /createLivingPlate\(/, 'the gentle ground flies the screen\'s map');
  assert.match(src('panelLoadout.js'), /ground\(\{[^}]*always: true/, 'Loadout always stands on its own plate');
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

test('living plate: the menu and the lobby fly over a map; victory and defeat keep their stills; no filter on a playing loop', () => {
  const src = (p) => readFileSync(new URL(`../client/src/ui/shell/${p}`, import.meta.url), 'utf8');
  assert.match(src('screenMenu.js'), /createLivingPlate\(/);
  assert.match(src('screenMenu.js'), /\.set\(menuFlyover\(\)\)/);
  assert.match(src('screenLobby.js'), /createLivingPlate\(/);
  assert.match(src('screenLobby.js'), /\.set\(flyoverFor\(/);
  assert.doesNotMatch(src('screenPostmatch.js'), /livingPlate|createLivingPlate/, 'the outcome plates are stills');
  const css = src('shell.css') + src('menu.css') + src('lobby.css') + src('postmatch.css');
  assert.doesNotMatch(css, /\.sh-living[^{]*\{[^}]*(filter|backdrop-filter)\s*:/, 'no per-frame filter on the video');
  assert.doesNotMatch(css, /\.sh-flyover[^{]*\{[^}]*(animation|filter)\s*:/, 'the flyover does not drift (the drone moves) and is never filtered');
});

/** The declarations of every rule whose selector names all of `parts` (a flat sheet: no nesting). */
function rulesFor(css, parts) {
  const out = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sel = m[1].trim();
    if (parts.every((p) => sel.includes(p))) out.push(m[2]);
  }
  return out.join(';');
}

test('flyover: once a flyover covers it, the still under it stops drifting and is not drawn (no hidden layers to composite)', () => {
  const src = (p) => readFileSync(new URL(`../client/src/ui/shell/${p}`, import.meta.url), 'utf8');
  const css = src('shell.css') + src('menu.css') + src('lobby.css');
  const on = '.sh-flyover.is-on';
  for (const [what, parts] of [
    ['menu plate', ['.sh-menu__backdrop', on, '.sh-menu__art']],
    ['lobby still', ['.sh-lobby__backdrop', on, '.sh-art']],
  ]) {
    const body = rulesFor(css, parts);
    assert.match(body, /visibility\s*:\s*hidden/, `${what}: not drawn under the flyover`);
    // Hidden only after the flyover's 900 ms fade, so the fade runs from the still, not the ground;
    // shown again at once (the default rule has no visibility delay) under a fading-out flyover.
    assert.match(body, /transition\s*:[^;]*visibility\s+0s\s+(linear\s+)?(900ms|0?\.9s|1s|1000ms)/, `${what}: hides after the fade`);
  }
  for (const [what, parts] of [
    ['menu plate', ['.sh-menu__backdrop', on, '.sh-menu__art']],
    ['lobby still', ['.sh-lobby__backdrop', on, '.sh-art__img']],
  ]) {
    assert.match(rulesFor(css, parts), /animation-play-state\s*:\s*paused/, `${what}: its animation rests`);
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

test('flyover: the still and the video are never blended: the change dips through the dark ground (polish 5)', () => {
  const src = (p) => readFileSync(new URL(`../client/src/ui/shell/${p}`, import.meta.url), 'utf8');
  const css = src('shell.css');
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
  const videoIn = opacityTransition(ruleExactly(css, '.sh-living.is-on'));
  const videoOut = opacityTransition(ruleExactly(css, '.sh-living'));
  const lift = opacityTransition(curtain);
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
  const gentle = src('shell.css');
  const held = '.sh-gentle__ground:has(> .sh-gentle__hold:not([hidden])) > .sh-flyover';
  assert.match(ruleExactly(gentle, `${held}::before`), /content\s*:\s*none/, 'no curtain over a held frame');
  const cross = opacityTransition(ruleExactly(gentle, `${held} > .sh-living.is-on`));
  assert.ok(cross && cross.delay === 0 && cross.dur === 900, 'a plain 900 ms crossfade from the held frame');
});

test('flyover hold (review of polish 5): Home and the Settings / Controls ground wait for a world being built, never for a built one only held for its match', () => {
  const read = (p) => readFileSync(new URL(`../client/src/ui/shell/${p}`, import.meta.url), 'utf8');
  // A CrazyGames early world, built and held unannounced, keeps isLoadingWorld() true: the hold reads
  // isBuildingWorld() (core/worldLoader isBuilding) so a Home shown before the first match is not held.
  for (const f of ['screenMenu.js', 'gentle.js']) {
    assert.doesNotMatch(read(f), /isLoadingWorld/, `${f}: not the held early world`);
    assert.match(read(f), /heldByWorld\([\w?.]+\.app\?\.isBuildingWorld\?\.\(\)/, `${f}: waits for a build`);
  }
  const ground = read('gentle.js');
  const show = ground.slice(ground.indexOf('    show(ctx) {'), ground.indexOf('    hide() {'));
  assert.ok(show.indexOf('holdNow()') >= 0 && show.indexOf('holdNow()') < show.indexOf('living.setActive('), 'the ground is held before it asks for its loop');
  assert.match(show, /setInterval\(/, 'and looks again while it shows (Controls has no per-frame update)');
  const hide = ground.slice(ground.indexOf('    hide() {'), ground.indexOf('    dispose() {'));
  assert.match(hide, /clearInterval\(/);
});
